import { test } from "node:test";
import assert from "node:assert/strict";
import { price, greeks, impliedVol, probAbove, payoff } from "../public/options-math.js";
import { analyze } from "../public/options-breakeven.js";
import { shortlist, rank, pickTop } from "../public/options-rank.js";
import { outlook } from "../lib/options/outlook.js";
import { bias, volState, metrics, enrich, recommend } from "../lib/options/engine.js";

const close = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("Black-Scholes matches the textbook value and put-call parity", () => {
  const c = price("call", 100, 100, 1, 0.2, 0.05), p = price("put", 100, 100, 1, 0.2, 0.05);
  close(c, 10.4506, 0.001); close(p, 5.5735, 0.001);
  close(c - p, 100 - 100 * Math.exp(-0.05), 0.001);
  close(greeks("call", 100, 100, 1, 0.2, 0.05).delta, 0.6368, 0.001);
  close(impliedVol("call", c, 100, 100, 1, 0.05), 0.2, 0.0001);
  assert.equal(impliedVol("call", 0, 100, 100, 1), null);
});

test("metrics: bull put spread and long call", () => {
  const spread = metrics([{ type: "put", qty: -1, strike: 95, price: 2 }, { type: "put", qty: 1, strike: 90, price: 0.8 }], 100, 0.1, 0.3);
  assert.deepEqual([spread.cost, spread.maxProfit, spread.maxLoss, spread.breakevens], [-120, 120, 380, [93.8]]);
  close(spread.pop / 100, probAbove(100, 93.8, 0.1, 0.3), 0.01);
  const call = metrics([{ type: "call", qty: 1, strike: 100, price: 5 }], 100, 0.2, 0.3);
  assert.deepEqual([call.maxProfit, call.maxLoss, call.breakevens], [null, 500, [105]]);
  assert.equal(payoff([{ type: "call", qty: 1, strike: 100, price: 5 }], 120), 15);
});

test("direction and volatility rules", () => {
  assert.deepEqual([bias(30), bias(29), bias(-30)], ["bullish", "neutral", "bearish"]);
  assert.deepEqual([volState(0.4, 0.3), volState(0.3, 0.3), volState(0.2, 0.3), volState(null, 0.3)], ["rich", "fair", "cheap", "unknown"]);
});

const now = 1_800_000_000;
function chain(days, v = 0.4) {
  const expiry = now + days * 86400;
  const rows = (type) => Array.from({ length: 21 }, (_, i) => {
    const strike = 70 + i * 3, mid = Math.max(0.05, price(type, 100, strike, days / 365, v));
    return { strike, bid: mid * 0.98, ask: mid * 1.02, lastPrice: mid, openInterest: 500, volume: 10 };
  });
  return { expiry, calls: enrich(rows("call"), "call", 100, expiry, now), puts: enrich(rows("put"), "put", 100, expiry, now) };
}
const chains = { short: chain(35), long: chain(75) };
const run = (over) => recommend({ spot: 100, score: 60, iv: 0.4, hv: 0.25, now, chains, ...over });

test("recommendations follow direction and option price", () => {
  assert.deepEqual(run({}).ideas.map((i) => i.name).sort(), ["Bull put credit spread", "Cash-secured put"]);
  assert.deepEqual(run({ hv: 0.6 }).ideas.map((i) => i.name), ["Buy a call", "Bull call spread"]);
  assert.equal(run({ score: -60 }).ideas[0].name, "Bear call credit spread");
  assert.equal(run({ score: 0 }).ideas[0].name, "Iron condor");
  const none = run({ score: 0, hv: 0.4 });
  assert.equal(none.ideas.length, 0);
  assert.match(none.none, /No trade/);
});

test("risk limit, earnings warning, covered call and illiquid chains", () => {
  const r = run({ maxRisk: 1000, earnings: now + 10 * 86400 });
  assert.equal(r.ideas[0].name, "Bull put credit spread"); // the cash-secured put is over the limit
  assert.equal(r.ideas[1].fits, false);
  assert.match(r.ideas[0].warnings.join(" "), /Earnings/);
  const cc = run({ score: 0, hv: 0.4, ownsShares: true }).ideas[0];
  assert.match(cc.name, /Covered call/);
  assert.ok(cc.maxLoss > 8000 && cc.maxProfit > 0 && cc.cost < 0);
  const thin = (c) => ({ ...c, calls: c.calls.map((x) => ({ ...x, liquid: false })), puts: c.puts.map((x) => ({ ...x, liquid: false })) });
  assert.equal(run({ chains: { short: thin(chains.short), long: thin(chains.long) } }).ideas.length, 0);
});

test("break-even analysis: cost, required move, fees and forecast", () => {
  const a = analyze({ legs: [{ type: "call", qty: 1, strike: 100, price: 5, iv: 0.3, bid: 4.9, ask: 5.1 }], spot: 100, days: 60, vol: 0.3, contracts: 2, fee: 1 });
  assert.deepEqual([a.premium, a.fees, a.total, a.maxLoss, a.maxProfit], [1000, 2, 1002, 1002, null]);
  close(a.natural, 1020);
  close(a.breakevens[0].price, 105.01, 0.001);
  close(a.breakevens[0].pct, 5.01, 0.001);
  assert.equal(a.breakevens[0].cushion, false);
  close(a.targets.find((t) => t.label === "Double your money").price, 110.02, 0.001);
  const flat = a.forecast.find((f) => f.pct === 0);
  assert.ok(flat.today > flat.half && flat.half > flat.expiry); // time decay
  const spread = analyze({ legs: [{ type: "put", qty: -1, strike: 95, price: 2 }, { type: "put", qty: 1, strike: 90, price: 0.8 }], spot: 100, days: 35, vol: 0.3 });
  assert.deepEqual([Math.round(spread.total), Math.round(spread.maxLoss), Math.round(spread.maxProfit)], [-120, 380, 120]);
  assert.equal(spread.breakevens[0].cushion, true);
  assert.equal(spread.breakevens[0].direction, "fall");
  assert.equal(analyze({ legs: [{ type: "call", qty: -1, strike: 105, price: 2 }], spot: 100, days: 30, vol: 0.3 }).maxLoss, null);
});

test("top 10: shortlist, scoring, earnings filter and sector limit", () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ symbol: `S${i}`, score: i < 100 ? 60 : 0, hv: i / 100 }));
  assert.equal(shortlist(rows).length, 60);
  assert.equal(shortlist(rows.filter((r) => r.score === 0)).length, 60);
  const factors = [{ key: "momentum", value: 0.8, text: "Up." }, { key: "analysts", value: -0.5, text: "Analysts doubt it." }];
  const rec = run({});
  const d = { ...rec, spot: 100, score: 60, iv: 0.4, hv: 0.25, factors, earnings: null, earningsKnown: true, chains: [chains.short, chains.long] };
  const p = rank(d);
  assert.equal(p.idea.name, rec.ideas[0].name);
  assert.equal(p.total, Object.values(p.points).reduce((a, b) => a + b, 0));
  assert.ok(p.total > 0 && p.total <= 100);
  assert.match(p.reasons.join(" "), /\+60 on a -100/);
  assert.match(p.risks.join(" "), /Analysts doubt it/);
  const e = rank({ ...d, earnings: now + 5 * 86400 });
  assert.equal(e.total, p.total - 15);
  assert.match(e.risks[0], /Earnings/);
  assert.equal(rank(d, 1), null);
  const picks = Array.from({ length: 20 }, (_, i) => ({ total: 100 - i, sector: i < 10 ? "Tech" : `X${i}` }));
  const top = pickTop(picks);
  assert.equal(top.length, 10);
  assert.equal(top.filter((x) => x.sector === "Tech").length, 3);
});

test("outlook is independent of the scanner and reads trend, strength and positioning", () => {
  const up = Array.from({ length: 200 }, (_, i) => 100 * 1.002 ** i), down = [...up].reverse(), flat = up.map(() => 100);
  const bull = outlook({ close: up, market: flat, vol: 0.3, rating: "1.5 - Buy" });
  assert.ok(bull.score > 60);
  assert.deepEqual(bull.factors.map((f) => f.key), ["momentum", "strength", "trend", "analysts"]);
  assert.ok(outlook({ close: down, market: flat, vol: 0.3 }).score < -60);
  const row = (o) => [{ volume: 500, oi: 500, iv: 0.3, delta: 0.25, ...o }];
  const fear = outlook({ close: flat, market: flat, vol: 0.3, chain: { calls: row({}), puts: row({ volume: 1500, oi: 1500, iv: 0.45, delta: -0.25 }) } });
  assert.equal(fear.factors.find((f) => f.key === "positioning").value, -1);
});
