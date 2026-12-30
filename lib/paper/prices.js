// Official daily closes for the paper-trading updater, from the app's Yahoo chart fetcher.
// Yahoo's "close" is adjusted for later splits (never for dividends), so later splits are undone here to get the
// price that was actually printed that day.
import { nyClock } from "../swing/live.js";

const dayOf = (t) => nyClock(t).date;
const tidy = (x) => (x >= 1 ? Math.round(x * 100) / 100 : Math.round(x * 10000) / 10000);
const OPEN = 9 * 60 + 30;
const GRACE = 15 * 60;   // Yahoo can run 15 minutes behind the exchange

/**
 * One symbol's chart as { closes: Map date -> close or null when Yahoo has the day but no price, splits: Map date -> ratio,
 * last: today's final trade once the session is over, or null }. `last` is only for the preliminary figures.
 * Yahoo first shows the day's last trade, which can differ from the official close by some cents, then blanks the bar, and
 * fills in the official close later. Its provisional bar is stamped with the time of the last trade, a settled one with the
 * session's open. So today only counts once its session is over and its bar is settled.
 */
export function officialCloses(chart, now) {
  const today = dayOf(now);
  const splits = new Map();
  for (const s of chart.splits || []) splits.set(dayOf(s.t), (splits.get(dayOf(s.t)) || 1) * s.ratio);
  const later = (date) => [...splits].reduce((m, [d, r]) => (d > date ? m * r : m), 1);
  const closes = new Map();
  for (const t of chart.missing || []) closes.set(dayOf(t), null);
  chart.t.forEach((t, i) => closes.set(dayOf(t), tidy(chart.close[i] * later(dayOf(t)))));

  const end = sessionEnd(chart.meta, now), { regularMarketTime: at, regularMarketPrice: price } = chart.meta || {};
  const last = now >= end + GRACE && dayOf(at || 0) === today && at >= end - 300 && price > 0 ? tidy(price) : null;
  if (closes.has(today)) {
    if (now < end + GRACE) closes.delete(today);                                   // still trading: not a close yet
    else if (!chart.t.some((t) => dayOf(t) === today && nyClock(t).minutes === OPEN)) closes.set(today, null); // provisional
  }
  return { closes, splits, last };
}

/** The chart with today's final trade added as a bar when Yahoo has none yet, for the preliminary ranking. */
export function withLastTrade(chart, now) {
  const { last } = officialCloses(chart, now);
  if (last == null || chart.t.some((t) => dayOf(t) === dayOf(now))) return chart;
  const add = (k, v) => [...chart[k], v];
  return { ...chart, t: add("t", chart.meta.regularMarketTime), open: add("open", last), high: add("high", last), low: add("low", last), close: add("close", last), volume: add("volume", 0) };
}

/** Unix time today's regular session ends (half days included, when Yahoo says so). */
export function sessionEnd(meta, now) {
  const end = meta?.currentTradingPeriod?.regular?.end;
  if (Number.isFinite(end) && dayOf(end) === dayOf(now)) return end;
  return now + (16 * 60 - nyClock(now).minutes) * 60;
}

/** Is a weekday a regular NYSE holiday? Only used to notice a missing session; it never supplies prices. */
export function isNyseHoliday(date) {
  const [y, m, d] = date.split("-").map(Number);
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const DAY = 86400000;
  const nth = (mo, wd, n) => { const f = Date.UTC(y, mo - 1, 1); return iso(f + (((wd - new Date(f).getUTCDay() + 7) % 7) + (n - 1) * 7) * DAY); };
  const lastMon = () => { const l = Date.UTC(y, 5, 0); return iso(l - ((new Date(l).getUTCDay() + 6) % 7) * DAY); };
  const observed = (mo, dd) => { const t = Date.UTC(y, mo - 1, dd), w = new Date(t).getUTCDay(); return iso(w === 6 ? t - DAY : w === 0 ? t + DAY : t); };
  // Easter (Gregorian), for Good Friday
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30, l = (32 + 2 * e + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const k = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * k + 114;
  const goodFriday = iso(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1) - 2 * DAY);
  // New Year's Day on a Saturday is not observed on the Friday before.
  const newYear = new Date(Date.UTC(y, 0, 1)).getUTCDay() === 6 ? "" : observed(1, 1);
  return [newYear, nth(1, 1, 3), nth(2, 1, 3), goodFriday, lastMon(), observed(6, 19), observed(7, 4), nth(9, 1, 1), nth(11, 4, 4), observed(12, 25)]
    .includes(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
}
export const isWeekday = (date) => { const w = new Date(`${date}T00:00:00Z`).getUTCDay(); return w > 0 && w < 6; };
