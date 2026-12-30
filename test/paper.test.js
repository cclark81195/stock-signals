import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { processDay, youssiCash, openPositions, lastDay, CLARK_QUERY } from "../lib/paper/engine.js";
import { officialCloses, isNyseHoliday } from "../lib/paper/prices.js";
import { update } from "../lib/paper/update.js";
import { liveView, isDelayed } from "../lib/paper/api.js";
import { rotationOptsFromQuery } from "../lib/swing/params.js";

// The brief's starting data, frozen: the real file grows every day.
const SEED = JSON.parse(readFileSync(new URL("./fixtures/paper-seed.json", import.meta.url), "utf8"));
const DAY1 = () => {   // the state after 2026-12-28, before the first update
  const s = structuredClone(SEED);
  s.daily.pop();
  for (const p of [...s.youssi.positions, ...s.clark.positions]) p.latest = p.entry;
  return s;
};
const closesOf = (s) => ({ SPY: lastDay(s).spyclose, ...Object.fromEntries([...s.youssi.positions, ...s.clark.positions].map((p) => [p.ticker, p.latest])) });
const at = (date, hhmm = "16:00") => Date.parse(`${date}T${hhmm}:00-05:00`) / 1000;
const signalFor = (date, symbols, extra = {}) => ({ session: date, rebalance: true, checked: 500, errors: {}, holding: symbols.map((symbol) => ({ symbol })), ...extra });
const clarkNow = SEED.clark.positions.map((p) => p.ticker);

test("processing 2026-12-29 reproduces the brief's figures exactly", () => {
  const out = processDay(DAY1(), "2026-12-29", { closes: closesOf(SEED) });
  assert.deepEqual(out, SEED);
});

test("Youssi sells at the target and at the stop, and the money stays in cash", () => {
  const closes = { ...closesOf(SEED), ARWR: 104.23, BMNR: 10.632, CDE: 9.75 };
  const out = processDay(SEED, "2026-12-30", { closes });
  const sells = out.youssi.trades.filter((t) => t.action === "Sell");
  assert.deepEqual(sells.map((t) => [t.ticker, t.reason]), [["ARWR", "Target reached"], ["BMNR", "Stop hit"]]);
  assert.equal(openPositions(out.youssi).length, 8);
  assert.equal(youssiCash(out), Math.round((sells[0].amount + sells[1].amount) * 100) / 100);
  const worth = openPositions(out.youssi).reduce((v, p) => v + p.shares * p.latest, 0);
  assert.ok(Math.abs(lastDay(out).youssi - worth - youssiCash(out)) < 0.01);
});

test("a split changes shares, entry, target and stop but not the value", () => {
  const closes = { ...closesOf(SEED), MSTR: 31.305 };
  const p = processDay(SEED, "2026-12-30", { closes, splits: { MSTR: 2 } });
  const m = p.youssi.positions.find((x) => x.ticker === "MSTR");
  assert.deepEqual([m.shares, m.entry, m.target, m.stop, m.status], [314.465408, 31.8, 102.335, 25.44, "Open"]);
  assert.equal(lastDay(p).youssi, lastDay(SEED).youssi);
});

test("a missing close saves nothing", () => {
  const closes = closesOf(SEED); delete closes.VICR;
  assert.throws(() => processDay(SEED, "2026-12-30", { closes }), /VICR/);
});

test("Clark swaps only what dropped out, 5% each or an equal share, and leftovers ride with SPY", () => {
  const top = [...clarkNow.filter((s) => s !== "AMD" && s !== "WDC"), "NEW1", "NEW2"];
  const closes = { ...closesOf(SEED), NEW1: 50, NEW2: 20 };
  const jan = processDay(SEED, "2027-01-04", { closes, signal: signalFor("2027-01-04", top), sectors: { NEW1: "Energy" } });
  assert.deepEqual(openPositions(jan.clark).map((p) => p.ticker).sort(), [...top].sort());
  const t = jan.clark.trades.slice(20);
  assert.deepEqual(t.map((x) => x.action), ["Sell", "Sell", "Buy", "Buy"]);
  assert.ok(t[2].amount <= (t[0].amount + t[1].amount) / 2 && t[2].amount === t[3].amount);
  assert.equal(jan.clark.positions.find((p) => p.ticker === "MU").shares, 6.700078);
  assert.ok(Math.abs(lastDay(jan).clark - lastDay(SEED).clark) < 0.02);   // a swap at the close moves no value

  const rich = structuredClone(SEED); rich.clark.momocash = 1000; rich.daily[1].clarkcash = 1000;
  const spy = processDay(rich, "2026-12-30", { closes: { ...closesOf(SEED), SPY: 736.43 * 1.01 } });
  assert.equal(spy.clark.momocash, 1010);
  assert.equal(lastDay(spy).clarkcash, 1010);
});

test("Clark refuses a signal for another day or with failed prices", () => {
  const go = (signal) => () => processDay(SEED, "2027-01-04", { closes: closesOf(SEED), signal });
  assert.throws(go(signalFor("2026-12-31", clarkNow)), /signal is for/);
  assert.throws(go(signalFor("2027-01-04", clarkNow, { errors: { XOM: "Yahoo responded 429" } })), /XOM/);
  assert.throws(go(signalFor("2027-01-04", clarkNow, { errors: { AMD: "Symbol not found" } })), /AMD/);
  assert.throws(go(signalFor("2027-01-04", clarkNow.slice(1))), /19 holdings/);
  assert.throws(go(null), /no signal/);
  assert.doesNotThrow(go(signalFor("2027-01-04", clarkNow, { errors: { ZZZ: "Symbol not found" } })));
});

test("the Clark settings match the brief", () => {
  assert.deepEqual(rotationOptsFromQuery(CLARK_QUERY), {
    score: "momentum", every: "month", topN: 20, lookback: 252, skip: 21, buffer: 0, sectorCap: 0, liquidTop: 0,
    trailStop: 0, volSize: false, spyFilter: false, slipBps: 0, join: false,
  });
});

test("official closes: later splits are undone, today waits for the close, gaps stay gaps", () => {
  const chart = {
    t: [at("2027-01-05", "09:30"), at("2027-01-06", "09:30"), at("2027-01-08", "09:30")], close: [50, 51.004, 52], missing: [at("2027-01-07", "09:30")],
    splits: [{ t: at("2027-01-06", "09:30"), ratio: 2 }], meta: { regularMarketTime: at("2027-01-08", "16:00") },
  };
  const { closes, splits } = officialCloses(chart, at("2027-01-08", "16:30"));
  assert.deepEqual([...closes].sort(), [["2027-01-05", 100], ["2027-01-06", 51], ["2027-01-07", null], ["2027-01-08", 52]]);
  assert.equal(splits.get("2027-01-06"), 2);
  assert.equal(officialCloses(chart, at("2027-01-08", "15:59")).closes.has("2027-01-08"), false);
  chart.t[2] = at("2027-01-08", "16:00");   // Yahoo's provisional bar: the last trade, not the official close
  assert.equal(officialCloses(chart, at("2027-01-08", "16:30")).closes.get("2027-01-08"), null);
});

test("NYSE holidays", () => {
  for (const d of ["2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"]) assert.ok(isNyseHoliday(d), d);
  for (const d of ["2026-12-31", "2027-12-31", "2027-01-04", "2027-07-06"]) assert.ok(!isNyseHoliday(d), d);
});

// A fake Yahoo: every symbol flat at its saved price on `days`, except the overrides { SYM: { date: close | null } }.
function world(days, now, over = {}) {
  const px = closesOf(SEED), saved = [];
  return {
    saved, now,
    getChart: async (s) => {
      const c = { t: [], close: [], missing: [], splits: [], meta: { regularMarketTime: at(days.at(-1)) } };
      for (const d of days) {
        const v = over[s] && d in over[s] ? over[s][d] : px[s] ?? 10;
        if (v === null) c.missing.push(at(d, "09:30")); else if (v !== undefined) { c.t.push(at(d, "09:30")); c.close.push(v); }
      }
      return c;
    },
    getSignal: async (d) => signalFor(d, clarkNow),
    getSectors: async () => new Map(),
    save: (s) => saved.push(lastDay(s).date),
  };
}

test("catches up over several days, skips the holiday, and is a no-op when done", async () => {
  const w = world(["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-04"], at("2027-01-04", "16:30"));
  assert.deepEqual(await update(SEED, w), ["2026-12-30", "2026-12-31", "2027-01-04"]);
  assert.deepEqual(w.saved, ["2026-12-30", "2026-12-31", "2027-01-04"]);
  assert.deepEqual(await update(SEED, world(["2026-12-29"], at("2026-12-29", "20:00"))), []);
  assert.deepEqual(await update({ ...SEED, daily: [...SEED.daily, { ...SEED.daily[1], date: "2026-12-31" }] }, world(["2026-12-31"], at("2027-01-01", "16:30"))), []);
});

test("one stock's missing day stops there, keeping the days before it", async () => {
  const w = world(["2026-12-29", "2026-12-30", "2026-12-31"], at("2026-12-31", "16:30"), { SPY: { "2026-12-31": undefined } });
  await assert.rejects(update(SEED, w), /2026-12-31: no official close for SPY/);
  assert.deepEqual(w.saved, ["2026-12-30"]);
});

test("no bars at all on a trading day is a failure, not a holiday", async () => {
  await assert.rejects(update(SEED, world(["2026-12-29"], at("2026-12-30", "16:30"))), /2026-12-30: no official close/);
});

test("a restated price with no known split stops the update", async () => {
  const w = world(["2026-12-29", "2026-12-30"], at("2026-12-30", "16:30"), { MU: { "2026-12-29": 71.235, "2026-12-30": 71 } });
  await assert.rejects(update(SEED, w), /MU/);
});

test("live view: saved prices give the saved values, a new split changes nothing, a gap gives no value", () => {
  const quotes = Object.fromEntries(Object.entries(closesOf(SEED)).map(([s, price]) => [s, { price, time: 1, delayed: false, factor: 1 }]));
  const v = liveView(SEED, quotes);
  assert.deepEqual([v.youssi, v.clark, v.spy].map((x) => Math.round(x * 100) / 100), [97800.29, 100126.12, 99708.9]);
  assert.equal(v.delayed, false);
  quotes.MU = { ...quotes.MU, price: quotes.MU.price / 10, factor: 10, delayed: true };
  assert.equal(Math.round(liveView(SEED, quotes).clark * 100) / 100, 100126.12);
  assert.equal(liveView(SEED, quotes).delayed, true);
  delete quotes.MU;
  assert.equal(liveView(SEED, quotes).clark, null);
  assert.deepEqual(liveView(SEED, quotes).missing, ["MU"]);
  assert.deepEqual([isDelayed({ exchangeDataDelayedBy: 15 }), isDelayed({ exchangeDataDelayedBy: 0 }), isDelayed({}), isDelayed(null)], [true, false, null, null]);
});
