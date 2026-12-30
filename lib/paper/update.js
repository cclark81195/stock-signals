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
 * Two kinds of result. A SETTLED day uses Yahoo's official closes, which appear overnight. Until then the day that just ended is
 * PRELIMINARY: the same rules at the last trade of the session, saved apart, and worked out again from the settled state
 * once the official closes are in.
 *
 * getChart(symbol): daily chart covering the days since the last saved one. getSignal(date, preliminary): the leaderboard as
 * of that day. getSectors(): Map symbol -> sector. getCandidates(date, preliminary): the Youssi shopping list, or null when it
 * can't be had for that day. save(state): called after each settled day. savePreliminary({ state, candidates }).
 * preliminary: what savePreliminary last stored, if anything; its shopping list is what the settled day buys from too.
 * Returns { settled: [dates], preliminary: date | null }. Throws at the first day that can't be completed; days before it stay saved.
 */
export async function update(state, { now, getChart, getSignal, getSectors, getCandidates = async () => null, save, savePreliminary = () => {}, preliminary = null, log = () => {} }) {
  const cache = new Map();
  const load = async (sym) => {
    if (!cache.has(sym)) {
      const chart = await getChart(sym);
      cache.set(sym, { ...officialCloses(chart, now), meta: chart.meta });
    }
    return cache.get(sym);
  };

  const from = lastDay(state).date;
  const today = nyClock(now).date;
  if (Date.parse(today) - Date.parse(from) > 80 * 86400000) throw new Error(`Last saved day is ${from}: too long ago to catch up automatically`);
  for (const s of heldSymbols(state)) await load(s);

  // A day counts as traded if ANY needed stock has it, so a hole in one stock's data is never mistaken for a holiday.
  const seen = [...new Set([...cache.values()].flatMap((c) => [...c.closes.keys()]))].filter((d) => d > from && d <= today).sort();
  const over = now >= sessionEnd(cache.get("SPY").meta, now) + 15 * 60;
  if (over && today > from && isWeekday(today) && !isNyseHoliday(today) && !seen.includes(today)) seen.push(today);
  const done = { settled: [], preliminary: null };
  if (!seen.length) { log(`Nothing to do: ${from} is the latest finished trading day.`); return done; }

  /** One day from `state`, at official closes or (early) at the session's last trades. */
  async function step(date, early) {
    const prevDate = lastDay(state).date;
    const closes = {}, splits = {}, missing = [];
    const take = async (sym) => {
      const c = await load(sym), price = early ? c.closes.get(date) ?? c.last : c.closes.get(date);
      if (price > 0) closes[sym] = price; else missing.push(sym);
      if (c.splits.has(date)) splits[sym] = c.splits.get(date);
      return c;
    };
    // Yahoo's own figure for the last saved day must still match ours. If not, prices were restated without a split we know of.
    const known = [["SPY", lastDay(state).spyclose], ...[...openPositions(state.youssi), ...openPositions(state.clark)].map((p) => [p.ticker, p.latest])];
    for (const [sym, saved] of known) {
      const was = (await take(sym)).closes.get(prevDate);
      if (was > 0 && Math.abs(was / saved - 1) > 0.02) throw new Error(`${date}: Yahoo now gives ${sym} ${was} for ${prevDate}, but ${saved} is saved (possible split or restated price)`);
      if (was > 0 && Math.abs(was - saved) > 0.0051) log(`::warning title=Saved close differs::${sym} on ${prevDate}: ${saved} is saved, Yahoo's settled close is ${was}`);
    }
    let signal = null, sectors = {};
    if (!missing.length && isClarkDay(state, date)) {
      signal = await getSignal(date, early);
      const held = new Set(openPositions(state.clark).map((p) => p.ticker));
      const list = await getSectors();
      for (const { symbol } of signal.holding || []) {
        if (held.has(symbol)) continue;
        await take(symbol);
        const s = list.get(symbol) || "";
        sectors[symbol] = YAHOO_SECTOR[s] || s;
      }
    }
    if (missing.length) throw new Error(`${date}: no ${early ? "closing price" : "official close"} for ${[...new Set(missing)].join(", ")}. Nothing was saved for this day.`);
    const inputs = { closes, splits, signal, sectors };
    let next = processDay(state, date, inputs), candidates = null;
    if (youssiCanBuy(next)) {
      // Not having analyst data is no reason to lose the day: the money waits in cash and the next day tries again.
      try { candidates = await getCandidates(date, early); if (!candidates) log(`${date}: analyst data for this day is no longer available, so the open slot stays open`); }
      catch (e) { log(`::warning title=Youssi slot left open::${date}: ${e.message}`); }
      if (candidates) next = processDay(state, date, { ...inputs, candidates });
    }
    const d = lastDay(next), count = (s) => s.youssi.trades.length + s.clark.trades.length;
    log(`${date}${early ? " (preliminary)" : ""}: Youssi ${d.youssi}, Clark ${d.clark}, SPY ${d.spy}, ${count(next) - count(state)} trades`);
    next.updatedAt = now;
    return { state: next, candidates };
  }

  for (const date of seen) {
    const official = date < today || heldSymbols(state).every((s) => cache.get(s)?.closes.get(date) > 0);
    if (!official) {
      done.preliminary = date;
      if (preliminary && lastDay(preliminary.state).date === date) { log(`${date}: preliminary figures are already saved; official closes are not out yet.`); break; }
      await savePreliminary(await step(date, true));
      break;
    }
    ({ state } = await step(date, false));
    await save(state);
    done.settled.push(date);
  }
  return done;
}
