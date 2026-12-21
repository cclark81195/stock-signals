import test from "node:test";
import assert from "node:assert/strict";
import { backtestDaily, makeConfig } from "../lib/swing/engine.js";
import { configFromQuery } from "../lib/swing/params.js";
import { liveSignals, nyClock, sessionFinal } from "../lib/swing/live.js";

// Random daily bars with a gentle upward drift, so the trend filter lets buys through.
function walk(seed0, n = 700) {
  let seed = seed0;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bars = [];
  let c = 50;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = c * (1 + (rnd() - 0.48) * 0.05);
    const t = 1577998800 + i * 86400;
    bars.push({ t, date: new Date(t * 1000).toISOString().slice(0, 10), o, h: Math.max(o, c) * (1 + rnd() * 0.02), l: Math.min(o, c) * (1 - rnd() * 0.02), c, v: 1e6 });
  }
  return bars;
}
const CONFIGS = [{}, { strategy: "breakout" }, { strategy: "bollinger" }, { strategy: "bollinger", bollinger: { entry: "reclaim", exitFrac: 0.5 } }];

test("a live buy signal is the trade the backtest opens at the next day's open", () => {
  let checked = 0;
  for (let s = 1; s <= 30; s++) {
    const bars = walk(s);
    for (const over of CONFIGS) {
      const cfg = makeConfig(over);
      for (let n = 400; n < bars.length - 1; n += 7) {
        const { live } = backtestDaily("X", bars.slice(0, n), cfg);
        if (!live.entry) continue;
        const next = backtestDaily("X", bars.slice(0, n + 1), cfg);
        const opened = next.trades.find((t) => t.date === bars[n].date);
        assert.ok(opened, `trade opens on ${bars[n].date}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 5, `enough buy signals were checked (${checked})`);
});

test("a live sell signal is the exit the backtest takes at the next day's open", () => {
  let checked = 0;
  for (let s = 1; s <= 30; s++) {
    const bars = walk(s);
    for (const over of CONFIGS) {
      const cfg = makeConfig(over);
      for (let n = 400; n < bars.length - 1; n += 5) {
        const now = backtestDaily("X", bars.slice(0, n), cfg);
        const p = now.live.position;
        if (!p) continue;
        // the open trade is the one the backtest marks as still open at the end of the data
        const last = now.trades[now.trades.length - 1];
        assert.equal(last.exitReason, "data-end");
        assert.equal(last.date, p.date);
        if (!p.exitSignal) continue;
        const next = backtestDaily("X", bars.slice(0, n + 1), cfg);
        const t = next.trades.find((x) => x.date === p.date);
        assert.equal(t.exitDate, bars[n].date);
        assert.ok([p.exitSignal, "stop-gap"].includes(t.exitReason));
        checked++;
      }
    }
  }
  assert.ok(checked > 5, `enough sell signals were checked (${checked})`);
});

test("liveSignals turns the live state into buy, sell and holding rows", () => {
  let kinds = new Set();
  for (let s = 1; s <= 30; s++) {
    const bars = walk(s);
    for (let n = 400; n < bars.length; n += 3) {
      const v = liveSignals("X", bars.slice(0, n), makeConfig({}));
      assert.equal(v.date, bars[n - 1].date);
      for (const a of v.alerts) {
        kinds.add(a.kind);
        assert.equal(a.symbol, "X");
        if (a.kind === "buy") assert.ok(a.stop < a.close);
      }
      if (v.holding) assert.ok(!v.alerts.some((a) => a.kind === "sell"));
    }
  }
  assert.ok(kinds.has("buy") && kinds.has("sell"), [...kinds].join(","));
});

test("configFromQuery reads the Swing Lab settings with the backtest's defaults", () => {
  const d = configFromQuery({});
  assert.equal(d.strategy, "meanrev");
  assert.equal(d.meanrev.maxHold, 10);
  assert.equal(d.breakout.maxHold, 0);
  const b = configFromQuery({ strategy: "bollinger", bbLen: "30", bbK: "2.5", bbEntry: "reclaim", bbExit: "half", hold: "15", trend: "0", mkt: "1" });
  assert.deepEqual([b.strategy, b.bollinger.len, b.bollinger.k, b.bollinger.entry, b.bollinger.exitFrac, b.bollinger.maxHold, b.trendFilter, b.marketFilter],
    ["bollinger", 30, 2.5, "reclaim", 0.5, 15, false, true]);
});

test("nyClock and sessionFinal use New York time", () => {
  const t = Date.UTC(2026, 11, 21, 20, 30) / 1000; // 3:30 PM EST
  assert.deepEqual(nyClock(t), { date: "2026-12-21", minutes: 15 * 60 + 30 });
  assert.equal(sessionFinal("2026-12-21", t), false);
  assert.equal(sessionFinal("2026-12-21", t + 3600), true);
  assert.equal(sessionFinal("2026-12-18", t), true);
});
