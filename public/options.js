// Options page: guide payoff pictures and the option chain analyzer.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd = (x, d = 0) => (x == null ? "-" : `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const pct = (x) => (x == null ? "-" : `${Math.round(x * 100)}%`);
const day = (t) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

// ---- payoff picture ------------------------------------------------------------
const value = (legs, s) => legs.reduce((a, l) => {
  const v = l.type === "stock" ? s : Math.max(0, l.type === "call" ? s - l.strike : l.strike - s);
  return a + l.qty * (v - l.price) * 100;
}, 0);

function payoffSvg(legs, spot) {
  const ks = legs.filter((l) => l.type !== "stock").map((l) => l.strike);
  const lo = Math.min(spot, ...ks) * 0.85, hi = Math.max(spot, ...ks) * 1.15;
  const xs = [lo, ...ks, hi].sort((a, b) => a - b);
  const ys = xs.map((x) => value(legs, x));
  const top = Math.max(...ys, 0), bot = Math.min(...ys, 0), span = top - bot || 1;
  const X = (s) => 8 + ((s - lo) / (hi - lo)) * 344;
  const Y = (v) => 16 + ((top - v) / span) * 98;
  const line = xs.map((x, i) => `${X(x).toFixed(1)},${Y(ys[i]).toFixed(1)}`).join(" ");
  const labels = [...new Set(ks)].map((k) => `<text x="${X(k)}" y="142" text-anchor="middle">${+k.toFixed(2)}</text>`).join("");
  return `<svg viewBox="0 0 360 148" role="img" aria-label="Profit or loss at expiration, from ${usd(bot)} to ${usd(top)} in the range shown">
    <line x1="8" x2="352" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--border)" stroke-width="1.5"/>
    <line x1="${X(spot)}" x2="${X(spot)}" y1="8" y2="130" stroke="var(--muted)" stroke-dasharray="3 3"/>
    <polyline points="${line}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/>
    <text x="8" y="11">${usd(top)}</text><text x="8" y="${Y(bot) + 14}">${usd(bot)}</text>${labels}</svg>`;
}

// ---- tabs ------------------------------------------------------------------------
function show(name) {
  for (const n of ["analyze", "guide"]) {
    $(`tab-${n}`).setAttribute("aria-selected", String(n === name));
    $(`p-${n}`).hidden = n !== name;
  }
}
for (const n of ["analyze", "guide"]) $(`tab-${n}`).addEventListener("click", () => { show(n); history.replaceState(null, "", n === "guide" ? "#guide" : location.pathname); });
if (location.hash === "#guide") show("guide");
document.querySelectorAll(".op-fig").forEach((f) => { f.innerHTML = payoffSvg(JSON.parse(f.dataset.legs), 100); });

// ---- analyzer ----------------------------------------------------------------------
const VOL = { rich: "expensive", fair: "fairly priced", cheap: "cheap", unknown: "unknown" };
let results = [], selected = null, run = 0;

async function load(symbol, expiry) {
  const p = new URLSearchParams({ symbol });
  if (expiry) p.set("expiry", expiry);
  if ($("f-owns").checked) p.set("owns", "1");
  const risk = Number($("f-risk").value);
  if (risk > 0) p.set("maxRisk", risk);
  const r = await fetch(`/api/options?${p}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

function renderCompare() {
  $("op-compare").innerHTML = results.length < 2 ? "" : results.map((d, i) => d.error
    ? `<p class="op-warn"><strong>${esc(d.symbol)}:</strong> ${esc(d.error)}</p>`
    : `<button type="button" class="op-pick" data-i="${i}" aria-pressed="${i === selected}">
        <strong>${esc(d.symbol)}</strong> ${usd(d.spot, 2)} <span class="badge ${d.verdict}">${d.verdict}</span>
        <span>${d.bias}, options ${VOL[d.vol]}: ${d.ideas[0] ? esc(d.ideas[0].name) + (d.ideas[0].fits ? "" : " (over your limit)") : "no trade"}</span></button>`).join("");
}

const legLine = (l, idea) => `<li><span class="${l.qty > 0 ? "op-buy" : "op-sell"}">${l.qty > 0 ? "BUY" : "SELL"} to open</span> 1 ${usd(l.strike, l.strike % 1 ? 2 : 0)} ${l.type}, ${day(idea.expiry)}, about ${usd(l.price, 2)}</li>`;

function ideaCard(idea, d, i) {
  const legs = idea.name.startsWith("Covered call") ? [{ type: "stock", qty: 1, price: d.spot }, ...idea.legs] : idea.legs;
  return `<article class="op-card">
    <h3>${i + 1}. ${esc(idea.name)} <span class="op-lvl">Level ${idea.level} &middot; ${idea.days} days</span></h3>
    <ul class="op-legs">${idea.legs.map((l) => legLine(l, idea)).join("")}</ul>
    <dl class="op-stats">
      <div><dt>${idea.cost >= 0 ? "You pay" : "You collect"}</dt><dd>${usd(Math.abs(idea.cost))}</dd></div>
      <div><dt>Max loss</dt><dd class="neg">${usd(idea.maxLoss)}</dd></div>
      <div><dt>Max profit</dt><dd class="pos">${idea.maxProfit == null ? "No limit" : usd(idea.maxProfit)}</dd></div>
      <div><dt>Breakeven</dt><dd>${idea.breakevens.map((b) => usd(b, 2)).join(", ") || "-"}</dd></div>
      <div><dt>Model chance of profit</dt><dd>${idea.pop}%</dd></div>
      ${idea.collateral ? `<div><dt>Cash set aside</dt><dd>${usd(idea.collateral)}</dd></div>` : ""}
    </dl>
    <div class="op-fig">${payoffSvg(legs, d.spot)}</div>
    <p><strong>Why:</strong> ${esc(idea.why)}</p><p><strong>Exit plan:</strong> ${esc(idea.exit)}</p>
    ${idea.warnings.map((w) => `<p class="op-warn">${esc(w)}</p>`).join("")}
  </article>`;
}

function chainTable(rows, type, spot) {
  if (!rows.length) return "<p>No contracts near the price.</p>";
  return `<div class="op-scroll"><table class="op-table"><tr><th>Strike</th><th>Bid</th><th>Ask</th><th>Last</th><th>IV</th><th>Delta</th><th>Theta</th><th>Volume</th><th>Open int.</th></tr>${rows.map((c) => {
    const itm = type === "call" ? c.strike < spot : c.strike > spot;
    const n = (x, k = 2) => (x == null ? "-" : x.toFixed(k));
    return `<tr><td class="${itm ? "itm" : ""}"><strong>${c.strike}</strong></td><td>${c.live ? n(c.bid) : "-"}</td><td>${c.live ? n(c.ask) : "-"}</td><td>${n(c.last)}</td><td>${pct(c.iv)}</td><td>${n(c.delta)}</td><td>${n(c.theta)}</td><td>${c.volume}</td><td>${c.oi}</td></tr>`;
  }).join("")}</table></div>`;
}

function renderDetail() {
  const d = results[selected];
  if (!d) { $("op-detail").innerHTML = ""; return; }
  if (d.error) { $("op-detail").innerHTML = `<p class="op-warn"><strong>${esc(d.symbol)}:</strong> ${esc(d.error)}</p>`; return; }
  const closed = d.marketState && d.marketState !== "REGULAR";
  $("op-detail").innerHTML = `
    <article class="op-card">
      <div class="op-row"><h2>${esc(d.symbol)} <span class="op-lvl">${esc(d.name)}</span></h2><span class="badge ${d.verdict}">${d.verdict} ${d.score > 0 ? "+" : ""}${d.score}</span></div>
      <p>Direction is <strong>${d.bias}</strong> and options are <strong>${VOL[d.vol]}</strong>.</p>
      <dl class="op-stats">
        <div><dt>Price</dt><dd>${usd(d.spot, 2)}</dd></div>
        <div><dt>Implied volatility</dt><dd>${pct(d.iv)}</dd></div>
        <div><dt>Realized 20 / 60 day</dt><dd>${pct(d.hv20)} / ${pct(d.hv60)}</dd></div>
        <div><dt>Expected move by ${day(d.expectedMoveBy)}</dt><dd>${d.expectedMove == null ? "-" : "&plusmn;" + usd(d.expectedMove, 2)}</dd></div>
        <div><dt>Next earnings</dt><dd>${d.earnings ? day(d.earnings) : d.earningsKnown ? "None listed" : "Unavailable"}</dd></div>
      </dl>
      ${closed ? `<p class="op-warn">The market is closed. Quotes are from the last session and will change at the open.</p>` : ""}
    </article>
    ${d.none ? `<article class="op-card"><h3>${esc(d.none)}</h3></article>` : d.ideas.map((x, i) => ideaCard(x, d, i)).join("")}
    <article class="op-card">
      <div class="op-row"><h3>Option chain</h3><select id="f-expiry" aria-label="Expiration">${d.expirations.map((e) => `<option value="${e}"${e === d.viewExpiry ? " selected" : ""}>${day(e + 75600)}</option>`).join("")}</select></div>
      <p><strong>Calls</strong></p>${chainTable(d.chain.calls, "call", d.spot)}
      <p><strong>Puts</strong></p>${chainTable(d.chain.puts, "put", d.spot)}
    </article>`;
  $("f-expiry").addEventListener("change", async (e) => {
    const mine = run, i = selected;
    $("op-status").textContent = "Loading that expiration...";
    try {
      const next = await load(d.symbol, e.target.value);
      if (mine !== run) return;
      results[i] = next;
      if (selected === i) renderDetail();
      $("op-status").textContent = "";
    } catch (err) { $("op-status").textContent = err.message; }
  });
}

$("op-compare").addEventListener("click", (e) => {
  const b = e.target.closest(".op-pick");
  if (!b) return;
  selected = Number(b.dataset.i);
  renderCompare(); renderDetail();
  $("op-detail").scrollIntoView({ behavior: "smooth" });
});

$("op-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const symbols = [...new Set($("f-symbols").value.toUpperCase().split(/[\s,]+/).filter(Boolean))].slice(0, 8);
  if (!symbols.length) return;
  const mine = ++run, btn = e.target.querySelector(".op-go");
  btn.disabled = true; results = []; selected = null;
  renderCompare(); renderDetail();
  for (const [i, s] of symbols.entries()) {
    $("op-status").textContent = `Analyzing ${s} (${i + 1} of ${symbols.length})...`;
    let d;
    try { d = await load(s); } catch (err) { d = { symbol: s, error: err.message }; }
    if (mine !== run) return;
    results.push(d);
    if (selected == null && !d.error) { selected = i; renderDetail(); }
    renderCompare();
  }
  if (selected == null) { selected = 0; renderDetail(); }
  $("op-status").textContent = "";
  btn.disabled = false;
});
