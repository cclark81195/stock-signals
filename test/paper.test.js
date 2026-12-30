import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { processDay, youssiCash, openPositions, lastDay, CLARK_QUERY } from "../lib/paper/engine.js";
import { officialCloses, withLastTrade, isNyseHoliday } from "../lib/paper/prices.js";
import { update } from "../lib/paper/update.js";
import { rank, analystDataFits } from "../lib/paper/screen.js";
import { nextUpdate } from "../lib/paper/schedule.js";
import { liveView, pageState, isDelayed } from "../lib/paper/api.js";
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
  assert.deepEqual((await update(SEED, w)).settled, ["2026-12-30", "2026-12-31", "2027-01-04"]);
  assert.deepEqual(w.saved, ["2026-12-30", "2026-12-31", "2027-01-04"]);
  assert.deepEqual(await update(SEED, world(["2026-12-29"], at("2026-12-29", "20:00"))), { settled: [], preliminary: null });
  assert.deepEqual(await update({ ...SEED, daily: [...SEED.daily, { ...SEED.daily[1], date: "2026-12-31" }] }, world(["2026-12-31"], at("2027-01-01", "16:30"))), { settled: [], preliminary: null });
});

test("one stock's missing day stops there, keeping the days before it", async () => {
  const w = world(["2026-12-29", "2026-12-30", "2026-12-31"], at("2026-12-31", "16:30"), { SPY: { "2026-12-31": undefined } });
  await assert.rejects(update(SEED, w), /2026-12-31: no closing price for SPY/);
  assert.deepEqual(w.saved, ["2026-12-30"]);
});

test("no bars at all on a trading day is a failure, not a holiday", async () => {
  await assert.rejects(update(SEED, world(["2026-12-29"], at("2026-12-30", "16:30"))), /2026-12-30: no closing price/);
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

const cand = (ticker, sector, extra = {}) => ({ ticker, sector, country: "United States", close: 50, target: 100, buypct: 0.9, analysts: 10, mktcap: 8, ...extra });
const STOPPED = { ...closesOf(SEED), WULF: 8 };   // WULF (Financial Services) hits its stop; BMNR is the sector's other holding

test("Youssi refills a sold slot with the best stock the rules allow", () => {
  const candidates = [cand("WULF", "Financial Services"), cand("MSTR", "Technology"), cand("TTMI", "Technology"), cand("HUT", "Financial Services"), cand("NEXT", "Energy")];
  const out = processDay(SEED, "2026-12-30", { closes: STOPPED, candidates });
  const p = openPositions(out.youssi).at(-1);
  assert.equal(p.ticker, "HUT");   // WULF was just sold, MSTR is held, and Technology already has two
  assert.equal(openPositions(out.youssi).length, 10);
  assert.deepEqual([p.entry, p.target, p.stop, p.cost], [50, 100, 40, 7393.72]);   // all the cash there is: less than 10%
  assert.equal(youssiCash(out), 0);
  assert.equal(lastDay(out).youssi, lastDay(processDay(SEED, "2026-12-30", { closes: STOPPED })).youssi);
});

test("Youssi buys 10% at most, and no purchase takes a sector above 20% of the portfolio", () => {
  const closes = { ...STOPPED, WULF: 23.2 };   // sold at its target: more cash than one slot needs
  const candidates = [cand("HUT", "Financial Services"), cand("NEXT", "Energy")];
  const out = processDay(SEED, "2026-12-30", { closes, candidates });
  assert.equal(openPositions(out.youssi).at(-1).cost, Math.floor(lastDay(out).youssi * 10) / 100);
  assert.ok(youssiCash(out) > 10000);
  const big = processDay(SEED, "2026-12-30", { closes: { ...closes, BMNR: 20 }, candidates });   // BMNR alone is now well over 10%
  assert.equal(openPositions(big.youssi).at(-1).ticker, "NEXT");
});

test("Youssi may buy a stock back only after 30 days", () => {
  const sold = processDay(SEED, "2026-12-30", { closes: STOPPED });
  const later = (date) => processDay({ ...sold, daily: [...sold.daily, { ...lastDay(sold), date: date.slice(0, 8) + "01" }] }, date, { closes: STOPPED, candidates: [cand("WULF", "Financial Services", { close: 8 })] });
  assert.equal(openPositions(later("2027-01-29").youssi).length, 9);
  assert.equal(openPositions(later("2027-01-30").youssi).length, 10);
});

test("the shopping list keeps US companies over $5B with 70% Buy ratings, best upside first", () => {
  const rows = [cand("B", "Energy"), cand("A", "Energy", { target: 120 }), cand("AU", "Energy", { country: "Australia" }), cand("SM", "Energy", { mktcap: 4.99 }), cand("LO", "Energy", { buypct: 0.69 }), cand("OK", "Energy", { buypct: 0.7, target: 60 }), cand("NO", "Energy", { target: null })];
  assert.deepEqual(rank(rows).map((r) => r.ticker), ["A", "B", "OK"]);
});

test("analyst data fits a day only until the next session opens", () => {
  assert.equal(analystDataFits("2026-12-30", at("2026-12-31", "05:17")), true);
  assert.equal(analystDataFits("2026-12-30", at("2026-12-31", "09:30")), false);
  assert.equal(analystDataFits("2026-12-31", at("2027-01-04", "09:00")), true);    // over New Year's Day and the weekend
  assert.equal(analystDataFits("2026-12-31", at("2027-01-05", "05:00")), false);
});

test("a failed analyst screen leaves the slot open but still saves the day", async () => {
  const days = ["2026-12-29", "2026-12-30"], over = { WULF: { "2026-12-30": 8 } };
  let out; const w = { ...world(days, at("2026-12-31", "05:17"), over), save: (s) => { out = s; } };
  await update(SEED, { ...w, getCandidates: async () => { throw new Error("Yahoo responded 429"); } });
  assert.equal(openPositions(out.youssi).length, 9);
  await update(SEED, { ...w, getCandidates: async () => [cand("HUT", "Financial Services")] });
  assert.equal(openPositions(out.youssi).length, 10);
});

// The evening of the 30th: Yahoo lists the day without a close, and only knows each stock's last trade.
function evening(over = {}) {
  const w = world(["2026-12-29", "2026-12-30"], at("2026-12-30", "16:30"), Object.fromEntries(Object.keys(closesOf(SEED)).map((s) => [s, { "2026-12-30": null }])));
  const px = { ...closesOf(SEED), ...over };
  return { ...w, getChart: async (s) => { const c = await w.getChart(s); return { ...c, meta: { regularMarketTime: at("2026-12-30"), regularMarketPrice: px[s] ?? 50 } }; } };
}

test("after the close the day is saved as preliminary, and the morning redoes it at official closes", async () => {
  let pre = null, settled = null;
  const list = [cand("HUT", "Financial Services")];
  const w = { ...evening({ WULF: 8.65, SPY: 736 }), getCandidates: async () => list, savePreliminary: (r) => { pre = r; }, save: (s) => { settled = s; } };
  assert.deepEqual(await update(SEED, w), { settled: [], preliminary: "2026-12-30" });
  assert.equal(settled, null);
  assert.equal(lastDay(pre.state).spyclose, 736);
  assert.deepEqual([pre.state.youssi.trades.at(-1).ticker, pre.candidates], ["HUT", list]);
  const page = pageState(SEED, pre);
  assert.deepEqual([page.preliminary, page.settled, page.updatedAt], ["2026-12-30", "2026-12-29", w.now]);

  let again = false;
  await update(SEED, { ...w, preliminary: pre, savePreliminary: () => { again = true; } });
  assert.equal(again, false);

  // Officially WULF closed at 8.66, just above its stop: the preliminary sale and purchase never happened.
  const m = { ...world(["2026-12-29", "2026-12-30"], at("2026-12-31", "05:17"), { WULF: { "2026-12-30": 8.66 } }), preliminary: pre, save: (s) => { settled = s; } };
  assert.deepEqual(await update(SEED, m), { settled: ["2026-12-30"], preliminary: null });
  assert.equal(settled.youssi.trades.length, 10);
  assert.equal(lastDay(settled).spyclose, 736.43);
  assert.equal(pageState(settled, pre).preliminary, null);
});

test("a price that isn't from the end of the session is not a closing price", async () => {
  const w = evening();
  const stale = { ...w, getChart: async (s) => { const c = await w.getChart(s); if (s === "MU") c.meta.regularMarketTime = at("2026-12-30", "13:00"); return c; } };
  await assert.rejects(update(SEED, stale), /no closing price for MU/);
});

test("the last trade is added as a bar only when the day has none", async () => {
  const c = { ...(await evening().getChart("MU")), open: [1], high: [1], low: [1], volume: [1] };
  assert.equal(withLastTrade(c, at("2026-12-30", "16:30")).close.at(-1), 712.35);
  assert.equal(withLastTrade(c, at("2026-12-30", "15:30")), c);
});

test("next update: the close, the morning after, then over a holiday weekend", () => {
  const utc = (s) => Date.parse(s + "Z") / 1000, next = (now, settled, shown) => new Date(nextUpdate(utc(now), { settled, shown }) * 1000).toISOString().slice(0, 16);
  assert.equal(next("2026-12-30T01:30:00", "2026-12-29", "2026-12-29"), "2026-12-30T21:30");
  assert.equal(next("2026-12-30T21:40:00", "2026-12-29", "2026-12-30"), "2026-12-31T10:17");
  assert.equal(next("2026-12-31T10:30:00", "2026-12-29", "2026-12-30"), "2026-12-31T12:17");   // the first morning run failed
  assert.equal(next("2026-12-31T10:30:00", "2026-12-30", "2026-12-30"), "2026-12-31T21:30");
  assert.equal(next("2027-01-01T10:30:00", "2026-12-31", "2026-12-31"), "2027-01-04T21:30");
});
