// The Youssi Strategy's shopping list: US companies ranked by how far analysts' average 1-year target is above the close.
// All of it comes from Yahoo. If any part can't be read in full this throws, and the caller leaves the slot open.
import { fetchChart, fetchSummary, fetchUsStocks, mapLimit } from "../yahoo.js";
import { screenerRow } from "../screener.js";
import { officialCloses, isNyseHoliday, isWeekday } from "./prices.js";
import { nyClock } from "../swing/live.js";

export const MIN_CAP = 5e9, MIN_BUY_PCT = 70;
const SHORTLIST = 80;   // how many of the best get their official close looked up

/** Analyst data is only ever today's, so it can fill a slot at `date`'s close only until the next session opens. */
export function analystDataFits(date, now) {
  const ny = nyClock(now);
  for (let t = Date.parse(date) + 86400000; ; t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (d > ny.date) return true;
    if (isWeekday(d) && !isNyseHoliday(d) && (d < ny.date || ny.minutes >= 9 * 60 + 30)) return false;
  }
}

/** Rows { ticker, sector, country, close, target, buypct, analysts, mktcap (in $ billions) } -> those that qualify, best first. */
export const rank = (rows) => rows
  .filter((r) => r.country === "United States" && r.sector && r.close > 0 && r.target > r.close && r.mktcap >= MIN_CAP / 1e9 && r.buypct >= MIN_BUY_PCT / 100)
  .sort((a, b) => b.target / b.close - a.target / a.close || (a.ticker < b.ticker ? -1 : 1));

/** Price a list at the day's official close (early: at the session's last trade) and rank it. */
export async function reprice(list, date, now, retry = (fn) => fn(), early = false) {
  const charts = await mapLimit(list, 8, (r) => retry(() => fetchChart(r.ticker, "6mo", "1d")));
  return rank(list.map((r, i) => {
    const c = charts[i].ok ? officialCloses(charts[i].value, now) : null;
    const close = c && (c.closes.get(date) ?? (early ? c.last : null));
    if (!(close > 0)) throw new Error(`no ${early ? "closing price" : "official close"} for ${r.ticker} on ${date}`);
    return { ...r, close, mktcap: (r.cap / r.price) * close / 1e9 };
  }));
}

export async function screen(date, now, retry = (fn) => fn(), early = false) {
  const stocks = await retry(() => fetchUsStocks(MIN_CAP * 0.8));   // a margin, as this list uses the latest price, not the close
  const symbols = [...stocks.keys()];
  if (symbols.length < 800) throw new Error(`only ${symbols.length} stocks were listed`);
  const none = { none: true };
  const got = await mapLimit(symbols, 10, (s) => retry(async () => {
    try { return await fetchSummary(s, "financialData,recommendationTrend,assetProfile"); }
    catch (e) { if (/ 404$/.test(e.message)) return none; throw e; }   // no analyst page at all, e.g. preferred shares
  }));
  const failed = symbols.filter((_, i) => !got[i].ok);
  if (failed.length) throw new Error(`analyst data failed for ${failed.length} stocks (${failed.slice(0, 5).join(", ")})`);

  const rows = symbols.map((ticker, i) => {
    const sum = got[i].value, r = screenerRow(stocks.get(ticker), sum);
    return {
      ticker, sector: sum.assetProfile?.sector || "", country: sum.assetProfile?.country || "", price: r.price, target: r.target,
      buypct: r.buyPct == null ? null : r.buyPct / 100, analysts: r.buy == null ? null : r.buy + r.hold + r.sell, cap: r.marketCap,
    };
  });
  const covered = rows.filter((r) => r.target && r.buypct != null).length;
  if (covered < rows.length * 0.7) throw new Error(`only ${covered} of ${rows.length} stocks have analyst data`);

  // Shortlist on the latest price, then rank on the official close.
  const short = rank(rows.map((r) => ({ ...r, close: r.price, mktcap: MIN_CAP / 1e9 }))).slice(0, SHORTLIST);
  return reprice(short, date, now, retry, early);
}
