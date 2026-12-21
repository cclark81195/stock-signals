// Verdict changes for buy / sell alerts.
//
// For one stock, work out today's 10-indicator verdict and the verdict one
// session earlier, from the same daily history. Comparing the two tells us
// whether the verdict just changed, with nothing stored between checks.
import { evaluate } from "./indicators.js";

const KEYS = ["t", "open", "high", "low", "close", "volume"];

/** The same bars with the last `n` sessions removed. */
export function dropLast(bars, n = 1) {
  const out = { ...bars };
  for (const k of KEYS) if (Array.isArray(bars[k])) out[k] = bars[k].slice(0, bars[k].length - n);
  return out;
}

/** Calendar date (YYYY-MM-DD) and minutes past midnight in New York for a unix time. */
export function nyClock(unixSeconds) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(unixSeconds * 1000)).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * True when the session's daily bar is finished: the session is an earlier day
 * than today in New York, or it is today and the 4 PM close has passed.
 */
export function sessionFinal(sessionDate, nowSeconds) {
  const now = nyClock(nowSeconds);
  return sessionDate < now.date || (sessionDate === now.date && now.minutes >= 16 * 60);
}

/** Whether a move between two verdicts is a change, and whether it is an alert (a new BUY or a new SELL). */
export function classify(from, to) {
  const changed = from !== to;
  return { changed, alert: changed && (to === "BUY" || to === "SELL") };
}

/** Today's and the previous session's verdict for one stock, or null if there isn't enough history. */
export function verdictChange(bars) {
  const today = evaluate(bars);
  const before = evaluate(dropLast(bars, 1));
  if (!today || !before) return null;
  const n = bars.close.length;
  const to = today.verdict, from = before.verdict;
  return {
    session: nyClock(bars.t[n - 1]).date,
    price: bars.close[n - 1],
    dayPct: n > 1 ? (bars.close[n - 1] / bars.close[n - 2] - 1) * 100 : null,
    from, to, score: today.score, prevScore: before.score,
    // A move back to HOLD is reported as a change only, not an alert.
    ...classify(from, to),
  };
}
