import test from "node:test";
import assert from "node:assert/strict";
import { classify, dropLast, nyClock, sessionFinal, verdictChange } from "../lib/alerts.js";
import { evaluate } from "../lib/indicators.js";

// Daily bars at 4 PM New York (21:00 UTC in winter) from a list of closes.
function bars(closes) {
  const start = Date.UTC(2024, 0, 2, 21, 0) / 1000;
  return {
    meta: {},
    t: closes.map((_, i) => start + i * 86400),
    open: closes.map((c, i) => (i ? closes[i - 1] : c)),
    high: closes.map((c) => c * 1.01),
    low: closes.map((c) => c * 0.99),
    close: closes,
    volume: closes.map(() => 1e6),
  };
}

test("dropLast removes the last sessions from every series and keeps meta", () => {
  const b = bars([1, 2, 3, 4]);
  const d = dropLast(b, 1);
  assert.deepEqual(d.close, [1, 2, 3]);
  assert.equal(d.t.length, 3);
  assert.equal(d.volume.length, 3);
  assert.equal(d.meta, b.meta);
  assert.equal(b.close.length, 4, "the original is untouched");
});

test("nyClock and sessionFinal use New York time", () => {
  const t = Date.UTC(2026, 11, 21, 20, 30) / 1000; // 3:30 PM EST
  assert.deepEqual(nyClock(t), { date: "2026-12-21", minutes: 15 * 60 + 30 });
  assert.equal(sessionFinal("2026-12-21", t), false);
  assert.equal(sessionFinal("2026-12-21", t + 3600), true); // 4:30 PM
  assert.equal(sessionFinal("2026-12-18", t), true);
});

test("classify: only a new BUY or a new SELL is an alert", () => {
  assert.deepEqual(classify("HOLD", "BUY"), { changed: true, alert: true });
  assert.deepEqual(classify("HOLD", "SELL"), { changed: true, alert: true });
  assert.deepEqual(classify("BUY", "SELL"), { changed: true, alert: true });
  assert.deepEqual(classify("BUY", "HOLD"), { changed: true, alert: false });
  assert.deepEqual(classify("SELL", "HOLD"), { changed: true, alert: false });
  assert.deepEqual(classify("BUY", "BUY"), { changed: false, alert: false });
});

test("verdictChange matches the verdict for the latest session and the one before", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const closes = [100];
  for (let i = 1; i < 320; i++) closes.push(closes[i - 1] * (1 + (rnd() - 0.5) * 0.04));
  for (const n of [250, 280, 320]) {
    const b = bars(closes.slice(0, n));
    const v = verdictChange(b);
    const today = evaluate(b), before = evaluate(dropLast(b, 1));
    assert.equal(v.to, today.verdict);
    assert.equal(v.score, today.score);
    assert.equal(v.from, before.verdict);
    assert.equal(v.prevScore, before.score);
    assert.equal(v.price, b.close[n - 1]);
    assert.equal(v.session, nyClock(b.t[n - 1]).date);
    assert.deepEqual({ changed: v.changed, alert: v.alert }, classify(v.from, v.to));
  }
});

test("no change when the verdict stays the same, and null without enough history", () => {
  const flat = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 3));
  const v = verdictChange(bars(flat));
  if (v.from === v.to) assert.equal(v.alert, false);
  assert.equal(verdictChange(bars([1, 2, 3])), null);
});
