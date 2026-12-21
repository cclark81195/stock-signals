// Swing Lab settings from a request's query string. Shared by /api/swing (the backtest) and
// /api/swing-signals (the alerts), so an alert uses exactly the rules the backtest tested.
import { makeConfig } from "./engine.js";

export const clamp = (v, lo, hi) => {
  const x = Number(v);
  return v === undefined || v === "" || !Number.isFinite(x) ? undefined : Math.min(hi, Math.max(lo, x));
};
export const flag = (v) => (v === undefined ? undefined : !(v === "0" || v === "false"));

export function configFromQuery(q = {}) {
  const cfg = makeConfig({
    strategy: q.strategy === "breakout" ? "breakout" : q.strategy === "bollinger" ? "bollinger" : "meanrev",
    dollars: clamp(q.dollars, 1, 1_000_000),
    slippageBps: clamp(q.slipBps, 0, 50),
    stopAtr: clamp(q.stopAtr, 0.5, 10),
    borrowPct: clamp(q.borrow, 0, 50),
    trendFilter: flag(q.trend),
    marketFilter: flag(q.mkt),
    meanrev: { rsiBuy: clamp(q.rsiBuy, 1, 50), exitSma: Math.round(clamp(q.exitSma, 2, 50) ?? 5) || undefined, maxHold: Math.round(clamp(q.hold, 0, 60) ?? 10) },
    bollinger: {
      len: Math.round(clamp(q.bbLen, 5, 100) ?? 20), k: clamp(q.bbK, 0.5, 4) ?? 2,
      entry: q.bbEntry === "reclaim" ? "reclaim" : "below",
      exitFrac: q.bbExit === "upper" ? 1 : q.bbExit === "half" ? 0.5 : 0,
      maxHold: Math.round(clamp(q.hold, 0, 500) ?? 10),
      allowShort: flag(q.bbShort) === true,
    },
    breakout: { entryLen: Math.round(clamp(q.entryLen, 10, 200) ?? 55), exitLen: Math.round(clamp(q.exitLen, 5, 100) ?? 20), maxHold: Math.round(clamp(q.hold, 0, 500) ?? 0) },
  });
  // one "hold" box serves both strategies, with different defaults
  if (q.hold === undefined || q.hold === "") { cfg.meanrev.maxHold = 10; cfg.breakout.maxHold = 0; cfg.bollinger.maxHold = 10; }
  return cfg;
}

const num = (v, d) => (v === undefined || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));
const on = (v, d) => (v === undefined || v === "" ? d : !(v === "0" || v === "false"));

/** The leaderboard options from the query, with the same limits and defaults as the Swing Lab form. */
export function rotationOptsFromQuery(q = {}) {
  return {
    score: q.moScore === "dip" ? "dip" : "momentum",
    every: ["day", "week"].includes(q.moEvery) ? q.moEvery : "month",
    topN: Math.min(100, Math.max(3, Math.round(num(q.moN, 20)))),
    lookback: (num(q.moLook, 12) || 12) * 21,
    skip: num(q.moSkip, 1) * 21,
    buffer: Math.min(50, Math.max(0, Math.round(num(q.moBuf, 0)))),
    sectorCap: Math.min(100, Math.max(0, Math.round(num(q.moSec, 0)))),
    liquidTop: Math.min(5000, Math.max(0, Math.round(num(q.moLiq, 0)))),
    trailStop: Math.min(90, Math.max(0, num(q.moStop, 0))),
    volSize: on(q.moVol, false),
    spyFilter: on(q.mkt, false),
    slipBps: Math.max(0, num(q.slipBps, 5)),
    join: on(q.moJoin, true),
  };
}
