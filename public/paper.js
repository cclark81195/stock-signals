// Paper Trading: shows the saved history, and on request the same holdings at the latest quotes.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const START = 100000, SLOTS = 10;
const SERIES = [["youssi", "Youssi Strategy"], ["clark", "Clark Strategy"], ["spy", "SPY"]];

const usd = (v, d = 2) => (v < 0 ? "-" : "") + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const signedUsd = (v) => (v > 0 ? "+" : "") + usd(v);
const pct = (v) => (v > 0 ? "+" : "") + (v * 100).toFixed(2) + "%";
const tone = (v) => (v > 0 ? "pos" : v < 0 ? "neg" : "");
const day = (iso, opts = { month: "short", day: "numeric", year: "numeric" }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
const clock = (t) => new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET";
const key = (k) => `<span class="pt-key ${k}"></span>`;

let state = null, live = null;
const early = (date) => (date === state.preliminary ? '<span class="pt-early">Preliminary</span>' : "");

function table(el, heads, rows, empty) {
  el.innerHTML = `<table class="stocks"><thead><tr>${heads.map(([h, num]) => `<th scope="col"${num ? ' class="num"' : ""}>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("") || `<tr><td colspan="${heads.length}">${empty}</td></tr>`}</tbody></table>`;
}
const num = (html, cls = "") => `<td class="num ${cls}">${html}</td>`;

function tiles() {
  const last = state.daily[state.daily.length - 1];
  const val = (k) => (live ? live[k] : last[k]);
  const spy = val("spy");
  $("tiles").innerHTML = SERIES.map(([k, name]) => {
    const v = val(k);
    if (v == null) return `<article class="pt-tile"><h2>${key(k)}${name}</h2><strong>Unavailable</strong><p>A live quote is missing, so no value is shown.</p></article>`;
    const gap = k === "spy" || spy == null ? null : v - spy;
    return `<article class="pt-tile"><h2>${key(k)}${k === "spy" ? "$100,000 in SPY" : name}</h2><strong>${usd(v)}</strong>
      <p><span class="${tone(v - START)}">${pct(v / START - 1)}</span> since the start</p>
      ${gap == null ? "" : `<p><span class="${tone(gap)}">${usd(Math.abs(gap))} (${(Math.abs(gap) / START * 100).toFixed(2)} points) ${gap >= 0 ? "ahead of" : "behind"} SPY</span></p>`}</article>`;
  }).join("");
}

function daily() {
  table($("daily"), [["Date"], ["Youssi", 1], ["Clark", 1], ["SPY", 1], ["Youssi vs SPY", 1], ["Clark vs SPY", 1]],
    state.daily.slice().reverse().map((d) => `<tr><td>${day(d.date)}${early(d.date)}</td>${num(usd(d.youssi))}${num(usd(d.clark))}${num(usd(d.spy))}${num(signedUsd(d.youssi - d.spy), tone(d.youssi - d.spy))}${num(signedUsd(d.clark - d.spy), tone(d.clark - d.spy))}</tr>`));
}

function positions(which, targets) {
  const open = state[which].positions.filter((p) => p.status === "Open");
  const rows = open.map((p) => {
    const q = live?.quotes[p.ticker], f = q?.factor || 1;                    // f undoes a split newer than the saved data
    const latest = live ? q?.price ?? null : p.latest;
    const ret = latest == null ? null : (latest * f) / p.entry - 1;
    return `<tr><td class="sym">${esc(p.ticker)}</td><td>${esc(p.sector)}</td><td>${day(p.bought)}</td>${num(usd(p.entry / f))}${num(latest == null ? "No quote" : usd(latest))}${num(ret == null ? "-" : pct(ret), ret == null ? "" : tone(ret))}`
      + (targets ? num(usd(p.target / f)) + num(usd(p.stop / f)) : "") + num(latest == null ? "-" : usd(p.shares * latest * f)) + "</tr>";
  });
  if (targets) for (let i = open.length; i < SLOTS; i++) rows.push(`<tr class="pt-open"><td>Slot open</td><td colspan="8">Money held in cash</td></tr>`);
  table($(`${which}-pos`), [["Stock"], ["Sector"], ["Bought"], ["Entry", 1], [live ? "Live" : "Latest", 1], ["Return", 1], ...(targets ? [["Target", 1], ["Stop", 1]] : []), ["Value", 1]], rows, "No open positions");
  return open.length;
}

function log(which) {
  table($(`${which}-log`), [["Date"], ["Action"], ["Stock"], ["Price", 1], ["Shares", 1], ["Amount", 1], ["Reason"]],
    state[which].trades.slice().reverse().map((t) => `<tr><td>${day(t.date)}</td><td>${esc(t.action)}</td><td class="sym">${esc(t.ticker)}</td>${num(usd(t.price))}${num(t.shares.toLocaleString("en-US", { maximumFractionDigits: 2 }))}${num(usd(t.amount))}<td>${esc(t.reason)}${early(t.date)}</td></tr>`), "No trades yet");
}

// ---- chart -------------------------------------------------------------------
let picked = null;
function niceTicks(lo, hi, n = 4) {
  const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(v);
  return out;
}
function chart() {
  const box = $("chart"), d = state.daily, W = box.clientWidth, H = box.clientHeight;
  if (!W) return;
  const all = d.flatMap((r) => SERIES.map(([k]) => r[k]));
  let lo = Math.min(...all), hi = Math.max(...all);
  if (hi - lo < 100) { lo -= 50; hi += 50; }
  const ticks = niceTicks(lo, hi); lo = ticks[0]; hi = ticks[ticks.length - 1];
  const step = ticks[1] - ticks[0], L = 64, R = 14, T = 10, B = 26;
  const X = (i) => (d.length === 1 ? (L + W - R) / 2 : L + (i / (d.length - 1)) * (W - L - R));
  const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const every = Math.max(1, Math.ceil(d.length / Math.max(2, Math.floor((W - L) / 90))));
  const long = Date.parse(d[d.length - 1].date) - Date.parse(d[0].date) > 300 * 86400000;
  const label = (r) => day(r.date, long ? { month: "short", year: "numeric" } : { month: "short", day: "numeric" });
  const dots = picked != null ? [picked] : [d.length - 1];
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">
    ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${usd(v, step % 1 ? 2 : 0)}</text>`).join("")}
    ${d.map((r, i) => (i % every ? "" : `<text x="${X(i)}" y="${H - 6}" text-anchor="${i === 0 && d.length > 1 ? "start" : i === d.length - 1 && i ? "end" : "middle"}">${label(r)}</text>`)).join("")}
    ${picked != null ? `<line class="cross" x1="${X(picked)}" x2="${X(picked)}" y1="${T}" y2="${H - B}"/>` : ""}
    ${SERIES.map(([k]) => `<path class="s ${k}" d="${d.map((r, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(r[k]).toFixed(1)}`).join("")}"/>`).join("")}
    ${dots.map((i) => SERIES.map(([k]) => `<circle class="s ${k}" cx="${X(i)}" cy="${Y(d[i][k])}" r="5"/>`).join("")).join("")}
  </svg>${picked != null ? `<div class="pt-tip" role="status"><strong>${day(d[picked].date)}</strong>${SERIES.map(([k, n]) => `<div><span>${key(k)}${n}</span><b>${usd(d[picked][k])}</b></div>`).join("")}</div>` : ""}`;
  const tip = box.querySelector(".pt-tip");
  if (tip) { const x = X(picked), w = tip.offsetWidth; tip.style.left = `${x + 12 + w > W ? Math.max(0, x - 12 - w) : x + 12}px`; }
  box.onpointermove = box.onpointerdown = (e) => {
    const x = e.clientX - box.getBoundingClientRect().left;
    const i = Math.min(d.length - 1, Math.max(0, Math.round(((x - L) / (W - L - R)) * (d.length - 1))));
    if (i !== picked) { picked = i; chart(); }
  };
}
$("chart").addEventListener("pointerleave", () => { picked = null; chart(); });
$("chart").addEventListener("blur", () => { picked = null; chart(); });
$("chart").addEventListener("keydown", (e) => {
  const n = state?.daily.length, move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!n || !move) return;
  e.preventDefault();
  picked = Math.min(n - 1, Math.max(0, (picked ?? (move > 0 ? -1 : n)) + move));
  chart();
});
new ResizeObserver(() => { if (state) chart(); }).observe($("chart"));

// ---- loading -----------------------------------------------------------------
function render() {
  tiles();
  const cash = state.youssi.trades.reduce((c, t) => c + (t.action === "Sell" ? t.amount : -t.amount), START);
  const y = positions("youssi", true), c = positions("clark", false);
  $("youssi-note").textContent = `${y} of ${SLOTS} slots filled. Cash: ${usd(Math.abs(cash) < 0.005 ? 0 : cash)}.`;
  $("clark-note").textContent = `${c} stocks held. Money parked in SPY at the last close: ${usd(state.clark.momocash)}.`;
}
function times() {
  const last = state.daily[state.daily.length - 1].date;
  $("times").innerHTML = `<span>Last updated: <strong>${state.updatedAt ? clock(state.updatedAt) : `${day(last)} close (starting data)`}</strong></span>`
    + (state.nextUpdate ? `<span>Next update: <strong>about ${clock(state.nextUpdate)}</strong></span>` : "");
}
const savedNote = () => {
  const last = day(state.daily[state.daily.length - 1].date);
  return state.preliminary ? `Preliminary values from the last trades on ${last}. Official closing prices replace them the next morning.` : `Values at the ${last} close.`;
};
function setStatus(text, error = false) { $("status").textContent = text; $("status").classList.toggle("error", error); }
const getJson = async (url) => { const r = await fetch(url); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; };

$("refresh").addEventListener("click", async () => {
  const b = $("refresh");
  b.disabled = true; b.textContent = "Refreshing...";
  try {
    const v = await getJson("/api/quotes?view=paper-live");
    const saved = state.daily[state.daily.length - 1].date;
    if (v.asOfSaved !== saved || v.updatedAt !== (state.updatedAt || null)) { state = await getJson("/api/quotes?view=paper"); times(); daily(); log("youssi"); log("clark"); chart(); }   // a new day was saved while the page was open
    live = v;
    render();
    const kind = v.delayed === true ? "Delayed quotes" : v.delayed === false ? "Live quotes" : "Quotes (may be delayed)";
    const closed = v.marketState && v.marketState !== "REGULAR" ? " The market is closed, so these are its last prices." : "";
    $("last-updated").innerHTML = `${kind}, latest from <strong>${v.quoteTime ? clock(v.quoteTime) : "an unknown time"}</strong>`;
    setStatus(`Showing ${kind.toLowerCase()} from ${v.quoteTime ? clock(v.quoteTime) : "an unknown time"}.${closed}${v.missing.length ? ` No quote for ${v.missing.join(", ")}.` : ""}`);
  } catch {
    setStatus(`Prices could not be refreshed. ${live ? "Showing the previous quotes." : "Showing the last saved close."} Try again in a minute.`, true);
  }
  b.disabled = false; b.textContent = "Refresh prices";
});

try {
  state = await getJson("/api/quotes?view=paper");
  $("legend").innerHTML = SERIES.map(([k, n]) => `<span>${key(k)}${n}</span>`).join("");
  times(); render(); daily(); log("youssi"); log("clark"); chart();
  const last = state.daily[state.daily.length - 1].date;
  $("last-updated").innerHTML = `Saved through the <strong>${day(last)}</strong> close`;
  setStatus(savedNote());
  $("refresh").disabled = false;
} catch {
  $("last-updated").textContent = "";
  setStatus("The paper trading data could not be loaded. Reload the page to try again.", true);
}
