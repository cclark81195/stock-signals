// When .github/workflows/paper-trading.yml next has something to do. Keep the times here and there the same.
import { isNyseHoliday, isWeekday } from "./prices.js";

const CLOSE_RUN = "21:30", MORNING_RUNS = ["10:17", "12:17"];   // UTC
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const tradingDay = (d) => isWeekday(d) && !isNyseHoliday(d);

/** Unix time of the next useful run after `now`. settled: the last day saved with official closes; shown: the last day on the page. */
export function nextUpdate(now, { settled, shown }) {
  const start = Date.parse(iso(now * 1000));
  for (let t = start; t < start + 14 * DAY; t += DAY) {
    const today = iso(t), before = iso(t - DAY), runs = [];
    if (tradingDay(before) && settled < before) runs.push(...MORNING_RUNS);
    if (tradingDay(today) && shown < today) runs.push(CLOSE_RUN);
    for (const r of runs) { const at = Date.parse(`${today}T${r}:00Z`) / 1000; if (at > now) return at; }
  }
  return null;
}
