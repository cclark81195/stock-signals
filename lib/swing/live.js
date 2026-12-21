// Swing Lab alerts: what a strategy says to do as of the latest close.
//
// The backtest is replayed on each stock's daily history up to the latest session, with exactly the
// backtest's rules, and its `live` state is turned into alerts:
//   buy     the buy rule fired at the latest close: the strategy buys at the next open
//   sell    the strategy holds the stock and its sell rule (or time limit) fired at the latest close: it sells at the next open
//   stopped the stop was hit during the latest session, so the strategy is already out
// The "position" is the strategy's own simulated trade, which is what you'd hold if you had followed every alert.
import { backtestDaily } from "./engine.js";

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

/** True when the session's daily bar is finished: an earlier day than today in New York, or today after the 4 PM close. */
export function sessionFinal(sessionDate, nowSeconds) {
  const now = nyClock(nowSeconds);
  return sessionDate < now.date || (sessionDate === now.date && now.minutes >= 16 * 60);
}

const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

/** The alerts for one stock: { date, close, alerts: [...], holding } from its daily bars (toDaily output). */
export function liveSignals(symbol, bars, cfg, marketOk = null) {
  const { live } = backtestDaily(symbol, bars, cfg, marketOk);
  const alerts = [];
  const prev = bars.length > 1 ? bars[bars.length - 2].c : null;
  const base = { symbol, date: live.date, close: r2(live.close), dayPct: prev ? Math.round((live.close / prev - 1) * 10000) / 100 : null };
  if (live.entry) {
    alerts.push({ ...base, kind: live.entry.side === "long" ? "buy" : "short", reason: live.entry.reason, stop: r2(live.entry.stopFromClose) });
  }
  const p = live.position;
  if (p && p.exitSignal) {
    const pnlPct = Math.round(((live.close / p.entry - 1) * (p.side === "long" ? 1 : -1)) * 10000) / 100;
    alerts.push({
      ...base, kind: p.side === "long" ? "sell" : "cover", boughtOn: p.date, entry: r2(p.entry), daysHeld: p.holdBars, pnlPct,
      reason: p.exitSignal === "time" ? `Held ${p.holdBars} days, the time limit` : "The strategy's sell rule fired at this close",
    });
  }
  const x = live.exitedToday;
  if (x && (x.exitReason === "stop" || x.exitReason === "stop-gap")) {
    alerts.push({
      ...base, kind: "stopped", boughtOn: x.date, entry: r2(x.entry), exit: r2(x.exit),
      pnlPct: Math.round(((x.exit / x.entry - 1) * (x.side === "short" ? -1 : 1)) * 10000) / 100,
      reason: x.exitReason === "stop-gap" ? "Opened below the stop, so it sold at the open" : "Traded down through the stop",
    });
  }
  const holding = p && !p.exitSignal
    ? { ...base, side: p.side, boughtOn: p.date, entry: r2(p.entry), stop: r2(p.stop), daysHeld: p.holdBars }
    : null;
  return { date: live.date, close: live.close, alerts, holding };
}
