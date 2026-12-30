// Paper Trading: the rules, as pure functions on the saved state (data/paper-trading.json). No network here.
// Every trade fills at the day's official close. No fees, no slippage, no dividends.
export const START_CASH = 100000;
export const SPY_BASE = 738.58;   // SPY's close on 2026-12-28, when all three started
export const YOUSSI_SLOTS = 10;
export const STOP_FRACTION = 0.8;
export const YOUSSI_WEIGHT = 0.1;
export const SECTOR_SLOTS = 2;       // at most 2 open positions per sector,
export const SECTOR_LIMIT = 0.2;     // and no purchase may take a sector above 20% of the portfolio
export const REBUY_DAYS = 30;
export const CLARK_WEIGHT = 0.05;
export const CLARK_QUERY = {
  strategy: "momentum", universe: "sp500", moEvery: "month", moN: "20", moLook: "12", moSkip: "1", moBuf: "0",
  moSec: "0", moLiq: "0", moStop: "0", moVol: "0", moJoin: "0", mkt: "0", slipBps: "0",
};

const round = (x, d) => Math.round((x + Number.EPSILON) * 10 ** d) / 10 ** d;
const cents = (x) => round(x, 2);
const isOpen = (p) => p.status === "Open";
export const openPositions = (strategy) => strategy.positions.filter(isOpen);
export const lastDay = (state) => state.daily[state.daily.length - 1];
export const spyValue = (close) => (START_CASH / SPY_BASE) * close;

/** Cash = 100000 - buys + sells. */
export const youssiCash = (state) =>
  cents(state.youssi.trades.reduce((c, t) => c + (t.action === "Sell" ? t.amount : -t.amount), START_CASH));

const worth = (s) => openPositions(s).reduce((v, p) => v + p.shares * p.latest, 0);

/** Does the Youssi Strategy have a free slot and money to fill it? */
export const youssiCanBuy = (state) => openPositions(state.youssi).length < YOUSSI_SLOTS && youssiCash(state) >= 1;

/** Fill free slots from the ranked shopping list (lib/paper/screen.js), best first. Changes `state`. */
function refillYoussi(state, date, candidates) {
  const { youssi } = state;
  const value = worth(youssi) + youssiCash(state);
  const soldAgo = (t) => (Date.parse(date) - Date.parse(t.date)) / 86400000;
  const recent = new Set(youssi.trades.filter((t) => t.action === "Sell" && soldAgo(t) <= REBUY_DAYS).map((t) => t.ticker));
  for (const c of candidates) {
    if (!youssiCanBuy(state)) break;
    const open = openPositions(youssi), peers = open.filter((p) => p.sector === c.sector);
    const amount = Math.floor(Math.min(value * YOUSSI_WEIGHT, youssiCash(state)) * 100 + 1e-6) / 100;
    if (open.some((p) => p.ticker === c.ticker) || recent.has(c.ticker) || peers.length >= SECTOR_SLOTS) continue;
    if (peers.reduce((v, p) => v + p.shares * p.latest, 0) + amount > value * SECTOR_LIMIT + 0.01) continue;
    const shares = round(amount / c.close, 6);
    youssi.positions.push({
      ticker: c.ticker, sector: c.sector, status: "Open", bought: date, entry: c.close, latest: c.close, target: cents(c.target),
      stop: round(c.close * STOP_FRACTION, 4), shares, cost: amount, analysts: c.analysts, buypct: round(c.buypct, 3), mktcap: round(c.mktcap, 3),
    });
    youssi.trades.push({ date, action: "Buy", ticker: c.ticker, price: c.close, shares, amount, reason: "Filled open slot" });
  }
}

/** Every symbol whose close is needed to value the day. */
export const heldSymbols = (state) =>
  [...new Set(["SPY", ...openPositions(state.youssi).map((p) => p.ticker), ...openPositions(state.clark).map((p) => p.ticker)])];

/** Is this the first trading day of a month, i.e. a day the Clark Strategy may trade? */
export const isClarkDay = (state, date) => date.slice(0, 7) !== lastDay(state).date.slice(0, 7);

const UNRANKABLE = /not found|no prices|no data/i;   // Yahoo has no such stock, as opposed to a request that failed

/**
 * Why a leaderboard answer can't be traded on, or null when it can. A failed request makes it incomplete; a handful of
 * index members that Yahoo simply doesn't list (just renamed or just listed) can't be ranked and don't.
 */
export function signalProblem(signal, date, held) {
  if (!signal) return "there is no signal";
  if (signal.session !== date) return `the signal is for ${signal.session}, not ${date}`;
  if (!signal.rebalance) return "the signal does not call this a rebalance day";
  const errors = Object.entries(signal.errors || {});
  const failed = errors.filter(([, why]) => !UNRANKABLE.test(why)).map(([s]) => s);
  if (failed.length) return `prices failed to load for ${failed.slice(0, 8).join(", ")}${failed.length > 8 ? ` and ${failed.length - 8} more` : ""}`;
  const lost = errors.map(([s]) => s).filter((s) => held.includes(s));
  if (lost.length) return `no prices for held ${lost.join(", ")}`;
  if (errors.length > 5) return `${errors.length} index members have no prices`;
  if (signal.checked < 400) return `only ${signal.checked} stocks were ranked`;
  if (signal.holding.length !== Number(CLARK_QUERY.moN)) return `it lists ${signal.holding.length} holdings instead of ${CLARK_QUERY.moN}`;
  return null;
}

function applySplit(p, ratio) {
  p.shares = round(p.shares * ratio, 6);
  for (const k of ["entry", "latest", "target", "stop"]) if (p[k] != null) p[k] = round(p[k] / ratio, 4);
}

function sell(strategy, p, date, price, reason) {
  const amount = cents(p.shares * price);
  Object.assign(p, { status: "Closed", latest: price, sold: date, exit: price });
  strategy.trades.push({ date, action: "Sell", ticker: p.ticker, price, shares: p.shares, amount, reason });
  return amount;
}

/**
 * The state after one more trading day; the input is not changed. Throws, saving nothing, if anything needed is missing.
 *   closes  { SYMBOL: official close that day }     splits { SYMBOL: ratio } taking effect that day (2 = 2-for-1)
 *   signal  the leaderboard's answer, needed on the first trading day of a month
 *   candidates  the Youssi shopping list, best first, or null to leave free slots open
 *   sectors { SYMBOL: sector } for new Clark positions
 */
export function processDay(state, date, { closes, splits = {}, signal = null, sectors = {}, candidates = null }) {
  const prev = lastDay(state);
  if (!(date > prev.date)) throw new Error(`${date} is already saved`);
  const need = (sym) => {
    const c = closes[sym];
    if (!(typeof c === "number" && Number.isFinite(c) && c > 0)) throw new Error(`No official close for ${sym} on ${date}`);
    return c;
  };
  if (splits.SPY) throw new Error("SPY split: the SPY base price in lib/paper/engine.js needs updating first");
  const next = structuredClone(state);
  const { youssi, clark } = next;

  for (const p of [...openPositions(youssi), ...openPositions(clark)]) {
    if (splits[p.ticker]) applySplit(p, splits[p.ticker]);
    p.latest = need(p.ticker);
  }
  const spyClose = need("SPY");

  // Youssi: sell at the locked target or the stop. Then fill free slots.
  for (const p of openPositions(youssi)) {
    if (p.latest >= p.target) sell(youssi, p, date, p.latest, "Target reached");
    else if (p.latest <= p.stop) sell(youssi, p, date, p.latest, "Stop hit");
  }
  if (candidates) refillYoussi(next, date, candidates);

  // Clark: money not in stocks rides along with SPY. Then, once a month, swap what fell out of the top 20.
  let cash = clark.momocash * (spyClose / prev.spyclose);
  if (isClarkDay(state, date)) {
    const held = openPositions(clark);
    const problem = signalProblem(signal, date, held.map((p) => p.ticker));
    if (problem) throw new Error(`Clark Strategy signal is incomplete: ${problem}`);
    const top = signal.holding.map((h) => h.symbol);
    const value = worth(clark) + cash;
    for (const p of held) if (!top.includes(p.ticker)) cash += sell(clark, p, date, p.latest, "Dropped out of top 20");
    const kept = new Set(openPositions(clark).map((p) => p.ticker));
    const buys = top.filter((s) => !kept.has(s));
    const amount = buys.length ? Math.floor(Math.min(value * CLARK_WEIGHT, cash / buys.length) * 100) / 100 : 0;
    for (const ticker of amount > 0 ? buys : []) {
      const price = need(ticker);
      const shares = round(amount / price, 6);
      clark.positions.push({ ticker, sector: sectors[ticker] || "", status: "Open", bought: date, entry: price, latest: price, shares });
      clark.trades.push({ date, action: "Buy", ticker, price, shares, amount, reason: "Entered top 20" });
      cash -= amount;
    }
  }
  clark.momocash = cents(cash);

  next.daily.push({
    date,
    youssi: cents(worth(youssi) + youssiCash(next)),
    clark: cents(worth(clark) + cash),
    clarkcash: clark.momocash,
    spy: cents(spyValue(spyClose)),
    spyclose: spyClose,
  });
  return next;
}
