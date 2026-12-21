import test from "node:test";
import assert from "node:assert/strict";
import { buildRotation, isRebalanceDay } from "../public/swing-momentum.js";
import { rotationSignals } from "../lib/swing/rotation-live.js";
import { rotationOptsFromQuery } from "../lib/swing/params.js";

// Weekdays from 2024-01-02, and 40 random-walk stocks with different drifts so the ranking moves around.
function market(n = 620, count = 40, seed0 = 9) {
  let seed = seed0;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const dates = [];
  for (let t = Date.UTC(2024, 0, 2); dates.length < n; t += 86400000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dates.push(d.toISOString().slice(0, 10));
  }
  const closes = new Map();
  for (let k = 0; k < count; k++) {
    const drift = (rnd() - 0.4) * 0.003, s = [50 + k];
    for (let i = 1; i < n; i++) s.push(s[i - 1] * (1 + drift + (rnd() - 0.5) * 0.03));
    closes.set(`S${String(k).padStart(2, "0")}`, s);
  }
  const spy = [400];
  for (let i = 1; i < n; i++) spy.push(spy[i - 1] * (1 + 0.0004 + (rnd() - 0.5) * 0.01));
  return { dates, closes, spy };
}
const cut = (m, n) => ({ dates: m.dates.slice(0, n), closes: new Map([...m.closes].map(([k, v]) => [k, v.slice(0, n)])), spy: m.spy.slice(0, n) });
const OPTS = { topN: 5, lookback: 252, skip: 21, every: "month" };

test("on a rebalance day the alerts are exactly the backtest's trades for that day", () => {
  const m = market();
  let days = 0;
  for (let n = 300; n <= m.dates.length; n++) {
    if (!isRebalanceDay(m.dates, n - 1, "month")) continue;
    const c = cut(m, n);
    const sig = rotationSignals(c.dates, c.closes, c.spy, OPTS);
    assert.equal(sig.rebalance, true);
    const rot = buildRotation(c.dates, c.closes, c.spy, OPTS);
    const day = c.dates[n - 1];
    assert.deepEqual(sig.sells.map((x) => x.symbol).sort(), rot.trades.filter((t) => t.exitDate === day && t.exitReason !== "data-end").map((t) => t.symbol).sort());
    assert.deepEqual(sig.buys.map((x) => x.symbol).sort(), rot.trades.filter((t) => t.date === day).map((t) => t.symbol).sort());
    assert.ok(sig.holding.length <= OPTS.topN);
    // buys are held afterwards, sells are not
    const held = new Set(sig.holding.map((h) => h.symbol));
    for (const b of sig.buys) assert.ok(held.has(b.symbol));
    for (const s of sig.sells) assert.ok(!held.has(s.symbol));
    days++;
  }
  assert.ok(days >= 10, `checked ${days} rebalance days`);
});

test("a rebalance day's trades are decided on the previous close, so today's price doesn't change them", () => {
  const m = market();
  const n = m.dates.findIndex((d, i) => i > 400 && isRebalanceDay(m.dates, i, "month")) + 1;
  const a = cut(m, n), b = cut(m, n);
  for (const [k, v] of b.closes) v[n - 1] = v[n - 1] * (k < "S20" ? 1.5 : 0.6);   // a wild last day
  const sa = rotationSignals(a.dates, a.closes, a.spy, OPTS), sb = rotationSignals(b.dates, b.closes, b.spy, OPTS);
  assert.deepEqual(sb.buys.map((x) => x.symbol), sa.buys.map((x) => x.symbol));
  assert.deepEqual(sb.sells.map((x) => x.symbol), sa.sells.map((x) => x.symbol));
});

test("between rebalance days there are no trades, only holdings and a preview", () => {
  const m = market();
  const n = m.dates.findIndex((d, i) => i > 400 && i > 0 && !isRebalanceDay(m.dates, i, "month")) + 1;
  const c = cut(m, n);
  const sig = rotationSignals(c.dates, c.closes, c.spy, OPTS);
  assert.equal(sig.rebalance, false);
  assert.deepEqual([sig.sells.length, sig.buys.length, sig.stopped.length], [0, 0, 0]);
  assert.equal(sig.holding.length, OPTS.topN);
  assert.equal(sig.preview.top.length, OPTS.topN);
  const held = new Set(sig.holding.map((h) => h.symbol));
  assert.deepEqual(sig.preview.wouldBuy, sig.preview.top.map((p) => p.symbol).filter((s) => !held.has(s)));
});

test("rotationOptsFromQuery matches the Swing Lab form's leaderboard settings", () => {
  const o = rotationOptsFromQuery({ moScore: "momentum", moEvery: "month", moN: "20", moLook: "12", moSkip: "1", moBuf: "0", moSec: "0", moLiq: "0", moStop: "0", moVol: "0", moJoin: "1", mkt: "0", slipBps: "5" });
  assert.deepEqual(o, { score: "momentum", every: "month", topN: 20, lookback: 252, skip: 21, buffer: 0, sectorCap: 0, liquidTop: 0, trailStop: 0, volSize: false, spyFilter: false, slipBps: 5, join: true });
  assert.equal(rotationOptsFromQuery({ moN: "1" }).topN, 3);
});
