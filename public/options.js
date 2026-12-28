// Options page: guide payoff pictures, the option chain analyzer and break-even analysis.
import { payoff } from "./options-math.js";
import { analyze, valueAt } from "./options-breakeven.js";
import { scanTop } from "./options-top.js";
import { shortlist, pickTop, explain, POINTS } from "./options-rank.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd = (x, d = 0) => (x == null ? "-" : `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const pct = (x) => (x == null ? "-" : `${Math.round(x * 100)}%`);
const day = (t) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

// ---- payoff picture ------------------------------------------------------------
const value = (legs, s) => payoff(legs, s) * 100;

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

// ---- break-even analysis -------------------------------------------------------
const signed = (x) => `${x > 0 ? "+" : x < 0 ? "-" : ""}${usd(Math.abs(x))}`;
const pc = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(1)}%`;
const tradeOf = (box) => JSON.parse(box.dataset.trade);

const beBox = (trade) => {
  return `<div class="op-be" data-trade="${esc(JSON.stringify(trade))}">
    <div class="op-be-in">
      <label>Contracts<input type="number" class="be-n" min="1" step="1" value="1" inputmode="numeric" /></label>
      <label>Fee per contract ($)<input type="number" class="be-fee" min="0" step="0.01" value="0" inputmode="decimal" /></label>
    </div>
    <div class="be-out"></div>
    <div class="op-be-in">
      <label>What if the stock is at ($)<input type="number" class="be-price" min="0" step="0.5" value="${trade.spot.toFixed(2)}" inputmode="decimal" /></label>
      <label>Days from now<input type="number" class="be-day" min="0" max="${trade.days}" step="1" value="${Math.round(trade.days / 2)}" inputmode="numeric" /></label>
    </div>
    <p class="be-what"></p>
  </div>`;
};

function beText(b, t) {
  const where = b.cushion
    ? `It can ${b.direction} <strong>${usd(Math.abs(b.change), 2)} (${Math.abs(b.pct).toFixed(1)}%)</strong> and you still break even at ${usd(b.price, 2)}.`
    : `The stock must <strong>${b.direction} ${usd(Math.abs(b.change), 2)} (${pc(b.pct)})</strong> to ${usd(b.price, 2)}.`;
  const pace = b.cushion ? "" : ` About ${usd(b.perDay, 2)} a day over ${t.days} days.`;
  return `<li>${where} That distance is ${b.ofExpected.toFixed(2)}x the expected move.${pace}</li>`;
}

function renderBe(box) {
  const t = tradeOf(box);
  const num = (c) => Number(box.querySelector(c).value) || 0;
  const a = analyze({ ...t, contracts: num(".be-n"), fee: num(".be-fee") });
  const lines = t.legs.map((l) => l.type === "stock"
    ? `<tr><td>${100 * a.contracts} shares you own, valued at ${usd(l.price, 2)}</td><td>${usd(l.price * 100 * a.contracts)}</td></tr>`
    : `<tr><td>${l.qty > 0 ? "Buy" : "Sell"} ${a.contracts} x ${l.strike} ${l.type} at ${usd(l.price, 2)}</td><td>${signed(l.qty * l.price * 100 * a.contracts)}</td></tr>`).join("");
  box.querySelector(".be-out").innerHTML = `
    <table class="op-table op-cost">${lines}
      <tr><td>Fees to open</td><td>${usd(a.fees, 2)}</td></tr>
      <tr><th>${a.shares ? "Shares minus premium, plus fees" : a.total >= 0 ? "Total cost to open" : "Net cash you receive"}</th><th>${usd(Math.abs(a.total), 2)}</th></tr>
      <tr><td>Most you can lose</td><td>${a.maxLoss == null ? "No limit" : usd(a.maxLoss)}</td></tr>
      <tr><td>Most you can make</td><td>${a.maxProfit == null ? "No limit" : usd(a.maxProfit)}</td></tr>
      ${a.natural == null ? "" : `<tr><td>Premium if filled at the worst quote (${a.natural >= 0 ? "paid" : "received"})</td><td>${usd(Math.abs(a.natural))}</td></tr>`}
    </table>
    <p><strong>To break even at expiration</strong> (model chance of profit ${a.pop}%):</p>
    <ul class="op-levels">${a.breakevens.map((b) => beText(b, t)).join("") || "<li>No break-even price at these quotes.</li>"}</ul>
    ${a.targets.length ? `<p><strong>Price targets at expiration:</strong> ${a.targets.map((x) => `${x.label}: ${usd(x.price, 2)} (${pc(x.pct)})`).join("; ")}.</p>` : ""}
    <p><strong>Forecast</strong>, profit or loss. Expected move: &plusmn;${usd(a.expectedMove, 2)}.</p>
    <div class="op-scroll"><table class="op-table"><tr><th>Stock price</th><th>Today</th><th>In ${a.halfDays} days</th><th>Expiry</th></tr>${a.forecast.map((f) => `<tr${f.isBreakeven ? ' class="be-row"' : ""}><td>${usd(f.price, 2)} <small>${pc(f.pct)}</small></td>${[f.today, f.half, f.expiry].map((v) => `<td class="${Math.round(v) > 0 ? "pos" : Math.round(v) < 0 ? "neg" : ""}">${signed(Math.round(v))}</td>`).join("")}</tr>`).join("")}</table></div>`;
  renderWhatIf(box);
}

function renderWhatIf(box) {
  const t = tradeOf(box);
  const s = Number(box.querySelector(".be-price").value);
  const d = Math.min(t.days, Math.max(0, Number(box.querySelector(".be-day").value) || 0));
  const n = Math.max(1, Math.floor(Number(box.querySelector(".be-n").value)) || 1);
  const fees = (Number(box.querySelector(".be-fee").value) || 0) * t.legs.filter((l) => l.type !== "stock").length * n;
  const out = box.querySelector(".be-what");
  if (!(s > 0)) { out.textContent = "Type a stock price."; return; }
  const v = Math.round(valueAt(t.legs, s, t.days - d, t.vol) * 100 * n - fees);
  out.innerHTML = `Estimated profit or loss: <strong class="${v > 0 ? "pos" : v < 0 ? "neg" : ""}">${signed(v)}</strong>. Estimates before expiration assume implied volatility stays the same.`;
}

document.addEventListener("input", (e) => {
  const box = e.target.closest(".op-be");
  if (!box) return;
  if (e.target.matches(".be-n, .be-fee")) renderBe(box); else renderWhatIf(box);
});

// "Any contract" calculator: buy or sell one contract from the chain on screen
function customTrade(d) {
  const side = $("c-side").value, type = $("c-type").value, strike = Number($("c-strike").value);
  const c = d.chain[type === "call" ? "calls" : "puts"].find((x) => x.strike === strike);
  const out = $("c-out");
  if (!c || !c.mid) { out.innerHTML = "<p>No price for that contract.</p>"; return; }
  const qty = side === "buy" ? 1 : -1;
  const days = Math.max(1, Math.round((d.viewExpiry + 75600 - d.generatedAt) / 86400));
  out.innerHTML = (qty < 0 && type === "call" ? `<p class="op-warn">Selling a call without owning 100 shares has unlimited risk.</p>` : "") +
    beBox({ spot: d.spot, days, vol: c.iv || d.iv, legs: [{ type, qty, strike, price: c.mid, iv: c.iv || d.iv, bid: c.live ? c.bid : null, ask: c.live ? c.ask : null }] });
  renderBe(out.querySelector(".op-be"));
}

function strikeOptions(d) {
  const rows = d.chain[$("c-type").value === "call" ? "calls" : "puts"].filter((c) => c.mid);
  const near = rows.reduce((a, c) => (!a || Math.abs(c.strike - d.spot) < Math.abs(a.strike - d.spot) ? c : a), null);
  $("c-strike").innerHTML = rows.map((c) => `<option value="${c.strike}"${c === near ? " selected" : ""}>${c.strike} at ${usd(c.mid, 2)}</option>`).join("");
}

// ---- tabs ------------------------------------------------------------------------
const TABS = ["analyze", "top", "guide"];
function show(name) {
  for (const n of TABS) {
    $(`tab-${n}`).setAttribute("aria-selected", String(n === name));
    $(`p-${n}`).hidden = n !== name;
  }
}
for (const n of TABS) $(`tab-${n}`).addEventListener("click", () => { show(n); history.replaceState(null, "", n === "analyze" ? location.pathname : `#${n}`); });
if (TABS.includes(location.hash.slice(1))) show(location.hash.slice(1));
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
        <strong>${esc(d.symbol)}</strong> ${usd(d.spot, 2)} ${lean(d)}
        <span>${d.bias}, options ${VOL[d.vol]}: ${d.ideas[0] ? esc(d.ideas[0].name) + (d.ideas[0].fits ? "" : " (over your limit)") : "no trade"}</span></button>`).join("");
}

const legLine = (l, idea) => `<li><span class="${l.qty > 0 ? "op-buy" : "op-sell"}">${l.qty > 0 ? "BUY" : "SELL"} to open</span> 1 ${usd(l.strike, l.strike % 1 ? 2 : 0)} ${l.type}, ${day(idea.expiry)}, about ${usd(l.price, 2)}</li>`;

const lean = (d) => `<span class="badge ${d.bias === "bullish" ? "BUY" : d.bias === "bearish" ? "SELL" : "HOLD"}">${d.bias.toUpperCase()} ${d.score > 0 ? "+" : ""}${d.score}</span>`;

function reasonsFor(d, idea) {
  const { reasons, against } = explain(d, idea);
  const list = (a) => `<ul class="op-levels">${a.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>`;
  return `<p><strong>Why ${idea.action.toLowerCase()}</strong></p>${list(reasons)}` + (against.length ? `<p><strong>What could go wrong</strong></p>${list(against)}` : "");
}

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
    ${reasonsFor(d, idea)}<p><strong>Exit plan:</strong> ${esc(idea.exit)}</p>
    ${idea.warnings.map((w) => `<p class="op-warn">${esc(w)}</p>`).join("")}
    <details class="op-bewrap"><summary>Break-even analysis and forecast</summary>${beBox({ legs, spot: d.spot, days: idea.days, vol: d.iv })}</details>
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
      <div class="op-row"><h2>${esc(d.symbol)} <span class="op-lvl">${esc(d.name)}</span></h2>${lean(d)}</div>
      <p>Outlook is <strong>${d.bias}</strong> and options are <strong>${VOL[d.vol]}</strong>.</p>
      <ul class="op-levels">${d.factors.map((f) => `<li><span class="${f.value > 0.15 ? "op-buy" : f.value < -0.15 ? "op-sell" : "op-lvl"}">${f.value > 0.15 ? "Bullish" : f.value < -0.15 ? "Bearish" : "Neutral"}</span>: ${esc(f.text)}</li>`).join("")}</ul>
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
      <h3>Break-even for any contract</h3>
      <p class="op-ex">Pick any contract near the price, for the expiration chosen under Option chain.</p>
      <div class="op-be-in">
        <label>Side<select id="c-side"><option value="buy">Buy</option><option value="sell">Sell</option></select></label>
        <label>Type<select id="c-type"><option value="call">Call</option><option value="put">Put</option></select></label>
        <label>Strike<select id="c-strike"></select></label>
      </div>
      <div id="c-out"></div>
    </article>
    <article class="op-card">
      <div class="op-row"><h3>Option chain</h3><select id="f-expiry" aria-label="Expiration">${d.expirations.map((e) => `<option value="${e}"${e === d.viewExpiry ? " selected" : ""}>${day(e + 75600)}</option>`).join("")}</select></div>
      <p><strong>Calls</strong></p>${chainTable(d.chain.calls, "call", d.spot)}
      <p><strong>Puts</strong></p>${chainTable(d.chain.puts, "put", d.spot)}
    </article>`;
  $("op-detail").querySelectorAll(".op-be").forEach(renderBe);
  strikeOptions(d);
  customTrade(d);
  $("c-side").addEventListener("change", () => customTrade(d));
  $("c-type").addEventListener("change", () => { strikeOptions(d); customTrade(d); });
  $("c-strike").addEventListener("change", () => customTrade(d));
  $("f-expiry").addEventListener("change", async (e) => {
    const mine = run, i = selected;
    $("op-status").textContent = "Loading that expiration...";
    try {
      const keep = [$("c-side").value, $("c-type").value];
      const next = await load(d.symbol, e.target.value);
      if (mine !== run) return;
      results[i] = next;
      if (selected === i) {
        renderDetail();
        [$("c-side").value, $("c-type").value] = keep;
        strikeOptions(next);
        customTrade(next);
      }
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

// ---- top 10 -------------------------------------------------------------------------
const LABELS = { direction: "Outlook", price: "Option price", liquidity: "Liquidity", odds: "Odds", earnings: "Earnings penalty" };

function topCard(p, i) {
  const x = p.idea;
  const days = x.days;
  return `<article class="op-card">
    <div class="op-row"><h3>${i + 1}. ${esc(p.symbol)} <span class="op-lvl">${esc(p.name)} &middot; ${esc(p.sector)}</span></h3><span class="badge ${x.action === "BUY" ? "BUY" : "HOLD"}">${p.total}/100</span></div>
    <p><strong><span class="${x.action === "BUY" ? "op-buy" : "op-sell"}">${x.action}</span>: ${esc(x.name)}</strong> &middot; ${days} days &middot; Level ${x.level}. Stock at ${usd(p.spot, 2)}.</p>
    <ul class="op-legs">${x.legs.map((l) => legLine(l, x)).join("")}</ul>
    <dl class="op-stats">
      <div><dt>${x.cost >= 0 ? "You pay" : "You collect"}</dt><dd>${usd(Math.abs(x.cost))}</dd></div>
      <div><dt>Max loss</dt><dd class="neg">${usd(x.maxLoss)}</dd></div>
      <div><dt>Max profit</dt><dd class="pos">${x.maxProfit == null ? "No limit" : usd(x.maxProfit)}</dd></div>
      <div><dt>Model chance of profit</dt><dd>${x.pop}%</dd></div>
      ${x.collateral ? `<div><dt>Cash set aside</dt><dd>${usd(x.collateral)}</dd></div>` : ""}
    </dl>
    <p><strong>Why ${x.action.toLowerCase()}</strong></p><ul class="op-levels">${p.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
    <p><strong>What could go wrong</strong></p><ul class="op-levels">${p.risks.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
    <p class="op-ex">Score: ${Object.entries(p.points).map(([k, v]) => (POINTS[k] ? `${LABELS[k]} ${v}/${POINTS[k]}` : `${LABELS[k]} ${v}`)).join(", ")}.</p>
    <p><strong>Exit plan:</strong> ${esc(x.exit)}</p>
    <details class="op-bewrap"><summary>Break-even analysis and forecast</summary>${beBox({ spot: p.spot, days, vol: p.iv, legs: x.legs })}</details>
  </article>`;
}

$("top-go").addEventListener("click", async () => {
  const btn = $("top-go");
  btn.disabled = true;
  $("top-list").innerHTML = "";
  try {
    const r = await scanTop({ maxRisk: Number($("top-risk").value) || 0, shortlist, pickTop, progress: (t) => { $("top-status").textContent = t; } });
    const when = new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const closed = r.picks.some((p) => p.marketState && p.marketState !== "REGULAR");
    $("top-status").textContent = "";
    $("top-list").innerHTML =
      `<p class="op-intro">Screened ${r.screened} of ${r.total} S&amp;P 500 stocks, checked option prices for ${r.checked}, and ${r.qualified} had a qualifying trade. Scanned ${when}.</p>` +
      (r.errors + r.skipped ? `<p class="op-warn">${r.skipped + r.errors} stock${r.skipped + r.errors === 1 ? "" : "s"} could not be loaded, so the list may be incomplete. Try again in a few minutes.</p>` : "") +
      (closed ? `<p class="op-warn">The market is closed. Run this again after the open before acting.</p>` : "") +
      (r.picks.length < 10 ? `<p class="op-warn">Only ${r.picks.length} trades met the rules${$("top-risk").value ? " and your loss limit" : ""}.</p>` : "") +
      r.picks.map(topCard).join("");
    $("top-list").querySelectorAll(".op-be").forEach(renderBe);
  } catch (e) {
    $("top-status").textContent = `Scan failed: ${e.message}`;
  }
  btn.disabled = false;
});
