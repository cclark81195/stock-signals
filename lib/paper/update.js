// Brings the paper-trading state up to date, one trading day at a time. Network access is passed in, so tests can fake it.
import { processDay, youssiCanBuy, heldSymbols, openPositions, lastDay, isClarkDay } from "./engine.js";
import { officialCloses, sessionEnd, isNyseHoliday, isWeekday } from "./prices.js";
import { nyClock } from "../swing/live.js";

// The index list uses GICS sector names; the saved positions use Yahoo's.
const YAHOO_SECTOR = {
  "Information Technology": "Technology", "Health Care": "Healthcare", "Financials": "Financial Services",
  "Consumer Discretionary": "Consumer Cyclical", "Consumer Staples": "Consumer Defensive", "Materials": "Basic Materials",
};

/**
 * getChart(symbol): daily chart covering the days since the last saved one. getSignal(date): the leaderboard as of that day.
 * getSectors(): Map symbol -> sector. getCandidates(date): the Youssi shopping list, or null when it can't be had for that day. save(state): called after each finished day.
 * Returns the days added. Throws at the first day that can't be completed; days saved before it stay saved.
 */
export async function update(state, { now, getChart, getSignal, getSectors, getCandidates = async () => null, save, log = () => {} }) {
  const cache = new Map();
  const load = async (sym) => {
    if (!cache.has(sym)) {
      const chart = await getChart(sym);
      cache.set(sym, { ...officialCloses(chart, now), meta: chart.meta });
    }
    return cache.get(sym);
  };
  const loadAll = async (syms) => { for (const s of syms) await load(s); };

  const from = lastDay(state).date;
  const today = nyClock(now).date;
  if (Date.parse(today) - Date.parse(from) > 80 * 86400000) throw new Error(`Last saved day is ${from}: too long ago to catch up automatically`);
  await loadAll(heldSymbols(state));

  // A day counts as traded if ANY needed stock has it, so a hole in one stock's data is never mistaken for a holiday.
  const seen = [...new Set([...cache.values()].flatMap((c) => [...c.closes.keys()]))].filter((d) => d > from && d <= today).sort();
  const over = now >= sessionEnd(cache.get("SPY").meta, now) + 15 * 60;
  if (over && today > from && isWeekday(today) && !isNyseHoliday(today) && !seen.includes(today)) seen.push(today);
  if (!seen.length) { log(`Nothing to do: ${from} is the latest finished trading day.`); return []; }

  const added = [];
  for (const date of seen) {
    const prevDate = lastDay(state).date;
    // Yahoo's own figure for the last saved day must still match ours. If not, prices were restated without a split we know of.
    const known = [["SPY", lastDay(state).spyclose], ...[...openPositions(state.youssi), ...openPositions(state.clark)].map((p) => [p.ticker, p.latest])];
    const closes = {}, splits = {}, missing = [];
    const take = async (sym) => {
      const c = await load(sym);
      if (c.closes.get(date) > 0) closes[sym] = c.closes.get(date); else missing.push(sym);
      if (c.splits.has(date)) splits[sym] = c.splits.get(date);
      return c;
    };
    for (const [sym, saved] of known) {
      const c = await take(sym);
      const was = c.closes.get(prevDate);
      if (was > 0 && Math.abs(was / saved - 1) > 0.02) throw new Error(`${date}: Yahoo now gives ${sym} ${was} for ${prevDate}, but ${saved} is saved (possible split or restated price)`);
      if (was > 0 && Math.abs(was - saved) > 0.0051) log(`::warning title=Saved close differs::${sym} on ${prevDate}: ${saved} is saved, Yahoo's settled close is ${was}`);
    }
    let signal = null, sectors = {};
    if (!missing.length && isClarkDay(state, date)) {
      signal = await getSignal(date);
      const held = new Set(openPositions(state.clark).map((p) => p.ticker));
      const list = await getSectors();
      for (const { symbol } of signal.holding || []) {
        if (held.has(symbol)) continue;
        await take(symbol);
        const s = list.get(symbol) || "";
        sectors[symbol] = YAHOO_SECTOR[s] || s;
      }
    }
    if (missing.length) throw new Error(`${date}: no official close for ${[...new Set(missing)].join(", ")}. Nothing was saved for this day.`);
    const trades = state.youssi.trades.length + state.clark.trades.length;
    const inputs = { closes, splits, signal, sectors };
    let next = processDay(state, date, inputs);
    if (youssiCanBuy(next)) {
      // Not having analyst data is no reason to lose the day: the money waits in cash and the next day tries again.
      let candidates = null;
      try { candidates = await getCandidates(date); if (!candidates) log(`${date}: analyst data for this day is no longer available, so the open slot stays open`); }
      catch (e) { log(`::warning title=Youssi slot left open::${date}: ${e.message}`); }
      if (candidates) next = processDay(state, date, { ...inputs, candidates });
    }
    state = next;
    await save(state);
    added.push(date);
    const d = lastDay(state);
    log(`${date}: Youssi ${d.youssi}, Clark ${d.clark}, SPY ${d.spy}, ${state.youssi.trades.length + state.clark.trades.length - trades} trades`);
  }
  return added;
}
