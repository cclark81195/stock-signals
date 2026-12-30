// GET /api/quotes?view=paper        the saved paper-trading history
// GET /api/quotes?view=paper-live   the same portfolios at the latest quotes. Read-only: it never changes the history.
// Lives in lib/ and is served through api/quotes.js: Vercel's free plan allows 12 functions.
import { readFileSync } from "node:fs";
import { fetchChart, fetchQuotes, mapLimit } from "../yahoo.js";
import { nyClock } from "../swing/live.js";
import { nextUpdate } from "./schedule.js";
import { heldSymbols, openPositions, lastDay, youssiCash, spyValue } from "./engine.js";

/** What the page shows: the settled history, plus the day that just ended while its figures are still preliminary. */
export function pageState(settled, early) {
  const day = lastDay(settled).date;
  if (early && lastDay(early.state).date > day) return { ...early.state, settled: day, preliminary: lastDay(early.state).date };
  return { ...settled, settled: day, preliminary: null };
}
function loadState() {
  const settled = JSON.parse(readFileSync(new URL("../../data/paper-trading.json", import.meta.url), "utf8"));
  let early = null;
  try { early = JSON.parse(readFileSync(new URL("../../data/paper-trading-preliminary.json", import.meta.url), "utf8")); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  return pageState(settled, early);
}

/**
 * Value the saved holdings at live prices. quotes: { SYMBOL: { price, time, delayed: true | false | null, factor } }, where
 * factor undoes a split that took effect after the last saved day. A strategy with any quote missing gets no value.
 */
export function liveView(state, quotes) {
  const px = (s) => (quotes[s] ? quotes[s].price * (quotes[s].factor || 1) : null);
  const total = (s, cash) => {
    let v = cash;
    for (const p of openPositions(s)) { if (px(p.ticker) == null || v == null) return null; v += p.shares * px(p.ticker); }
    return v;
  };
  const spy = px("SPY"), last = lastDay(state);
  const clarkCash = state.clark.momocash === 0 ? 0 : spy == null ? null : state.clark.momocash * (spy / last.spyclose);
  const list = Object.values(quotes), times = list.map((q) => q.time).filter(Boolean);
  return {
    asOfSaved: last.date,
    updatedAt: state.updatedAt || null,
    youssi: total(state.youssi, youssiCash(state)),
    clark: total(state.clark, clarkCash),
    spy: spy == null ? null : spyValue(spy),
    quotes,
    missing: heldSymbols(state).filter((s) => !quotes[s]),
    quoteTime: times.length ? Math.max(...times) : null,
    delayed: list.some((q) => q.delayed === true) ? true : list.length && list.every((q) => q.delayed === false) ? false : null,
  };
}

/** Yahoo's own word on whether a quote is delayed; null when it doesn't say. */
export function isDelayed(q) {
  if (!q) return null;
  if (q.exchangeDataDelayedBy > 0 || /delayed/i.test(q.quoteSourceName || "")) return true;
  return q.exchangeDataDelayedBy === 0 || /real.?time/i.test(q.quoteSourceName || "") ? false : null;
}

export default async function paperHandler(req, res) {
  const state = loadState();
  if (req.query.view === "paper") {
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=300");
    res.status(200).json({ ...state, nextUpdate: nextUpdate(Date.now() / 1000, { settled: state.settled, shown: lastDay(state).date }) });
    return;
  }
  const symbols = heldSymbols(state), saved = lastDay(state).date;
  const [charts, info] = await Promise.all([
    mapLimit(symbols, 10, (s) => fetchChart(s, "1mo", "1d")),
    fetchQuotes(symbols).catch(() => ({})),   // only used for the delay label and market status
  ]);
  const quotes = {};
  charts.forEach((r, i) => {
    const s = symbols[i], m = r.ok ? r.value.meta : {};
    if (!(m.regularMarketPrice > 0)) return;
    quotes[s] = {
      price: m.regularMarketPrice, time: m.regularMarketTime || null, delayed: isDelayed(info[s]),
      factor: r.value.splits.reduce((f, x) => (nyClock(x.t).date > saved ? f * x.ratio : f), 1),
    };
  });
  const body = liveView(state, quotes);
  res.setHeader("Cache-Control", `public, max-age=0, s-maxage=${body.missing.length ? 15 : 60}`);
  res.status(Object.keys(quotes).length ? 200 : 502).json({ ...body, marketState: info.SPY?.marketState || null, generatedAt: Math.floor(Date.now() / 1000) });
}
