// Leaderboard ("hold the top-ranked stocks") alerts on current prices.
//
// The rotation is replayed with exactly the Swing Lab's rules (public/swing-momentum.js). On a rebalance day
// (the first trading day of a month, for a monthly check) the ranking uses the PREVIOUS close and the trades
// fill at that day's close, so the day's sells and buys are known from the morning on and can be placed
// before the close. Between rebalance days it reports what it holds and a preview of the next ranking.
import { buildRotation, isRebalanceDay } from "../../public/swing-momentum.js";

const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const pct = (x) => (x == null ? null : Math.round(x * 1000) / 10);

/**
 * dates, closes (Map symbol -> closes on dates), spy, opts: as buildRotation. Returns
 * { session, rebalance, sells, buys, stopped, holding, preview, marketOff }.
 */
export function rotationSignals(dates, closes, spy, opts = {}) {
  const rot = buildRotation(dates, closes, spy, opts);
  const L = dates.length;
  const session = L ? dates[L - 1] : null;
  const every = opts.every || "month";
  const rebalance = L > 1 && isRebalanceDay(dates, L - 1, every);
  const last = (sym) => closes.get(sym)?.[L - 1] ?? null;
  const today = rot.trades.filter((t) => t.exitDate === session && t.exitReason !== "data-end");
  const why = { dropped: "Fell out of the top group", trend: "SPY is below its 200-day average, so the strategy sells everything", target: "Back at its 20-day average", stop: "Trailing stop hit" };
  const sells = today.filter((t) => t.exitReason !== "stop").map((t) => ({
    symbol: t.symbol, boughtOn: t.date, entry: r2(t.entry), price: r2(last(t.symbol)), gainPct: pct(t.retPct / 100), reason: why[t.exitReason] || t.exitReason,
  }));
  const stopped = today.filter((t) => t.exitReason === "stop").map((t) => ({
    symbol: t.symbol, boughtOn: t.date, entry: r2(t.entry), price: r2(last(t.symbol)), gainPct: pct(t.retPct / 100), reason: why.stop,
  }));
  // Still held at the end of the data: what the strategy owns after today's trades.
  const open = rot.trades.filter((t) => t.exitReason === "data-end");
  const buys = open.filter((t) => t.date === session).map((t) => ({ symbol: t.symbol, price: r2(last(t.symbol)) }));
  const holding = open.map((t) => ({ symbol: t.symbol, boughtOn: t.date, entry: r2(t.entry), price: r2(last(t.symbol)), gainPct: pct(last(t.symbol) / t.entry - 1) }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  // The ranking as of the latest close: roughly what the next rebalance would hold if prices stayed here.
  const held = new Set(open.map((t) => t.symbol));
  const picks = rot.picks.map((p) => p.symbol);
  const preview = {
    top: rot.picks.map((p) => ({ symbol: p.symbol, score: Math.round(p.score * 1000) / 1000 })),
    wouldBuy: picks.filter((s) => !held.has(s)),
    wouldSell: [...held].filter((s) => !picks.includes(s)).sort(),
  };
  return { session, rebalance, sells, buys, stopped, holding, preview, marketOff: rot.filterOff, rebalances: rot.rebalances };
}
