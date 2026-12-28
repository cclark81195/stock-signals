// Turns an option chain plus the outlook score (lib/options/outlook.js) into concrete trade ideas.
// Everything is rule-based. It does not predict prices.
//
//   direction  from the outlook score: +30 or more bullish, -30 or less bearish, else neutral
//   volatility implied volatility (what options cost) against realized volatility
//              (how much the stock has actually moved): rich, fair or cheap
//   idea       the strategy that fits that pair, built from liquid contracts
import { RATE, greeks, impliedVol, payoff, probAbove } from "../../public/options-math.js";

export const RULES = {
  BIAS_SCORE: 30, RICH: 1.2, CHEAP: 0.95,
  MIN_OI: 100, MAX_SPREAD: 0.15, // fraction of the mid price
};

export const bias = (score) => (score >= RULES.BIAS_SCORE ? "bullish" : score <= -RULES.BIAS_SCORE ? "bearish" : "neutral");
export const volState = (iv, hv) => {
  if (!iv || !hv) return "unknown";
  const r = iv / hv;
  return r >= RULES.RICH ? "rich" : r <= RULES.CHEAP ? "cheap" : "fair";
};

/** Pick the expiration closest to `target` days out, preferring the [min, max] window. */
export function pickExpiry(expirations, target, min, max, now) {
  const days = expirations.map((e) => ({ e, d: (e - now) / 86400 })).filter((x) => x.d >= 1);
  const inside = days.filter((x) => x.d >= min && x.d <= max);
  const pool = inside.length ? inside : days;
  pool.sort((a, b) => Math.abs(a.d - target) - Math.abs(b.d - target));
  return pool[0]?.e ?? null;
}

/** Adds mid price, own implied volatility, greeks and a liquidity flag to raw Yahoo contracts. */
export function enrich(rows, type, spot, expiry, now) {
  const T = Math.max(expiry - now, 3600) / (365 * 86400);
  return (rows || []).map((c) => {
    const bid = c.bid > 0 ? c.bid : 0, ask = c.ask > 0 ? c.ask : 0;
    const live = bid > 0 && ask >= bid;
    const mid = live ? (bid + ask) / 2 : c.lastPrice > 0 ? c.lastPrice : null;
    const iv = mid ? impliedVol(type, mid, spot, c.strike, T) : null;
    const oi = c.openInterest || 0;
    const spread = live ? (ask - bid) / mid : null;
    return {
      type, strike: c.strike, bid, ask, mid, live, last: c.lastPrice ?? null,
      volume: c.volume || 0, oi, spread, iv,
      liquid: oi >= RULES.MIN_OI && (!live || spread <= RULES.MAX_SPREAD),
      ...greeks(type, spot, c.strike, T, iv || 0),
    };
  }).sort((a, b) => a.strike - b.strike);
}

/** Average implied volatility of the calls and puts nearest the stock price. */
export function atmIv(chain, spot) {
  const near = (rows) => rows.filter((c) => c.iv).sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot)).slice(0, 2);
  const all = [...near(chain.calls), ...near(chain.puts)];
  return all.length ? all.reduce((a, c) => a + c.iv, 0) / all.length : null;
}

const byDelta = (rows, target, filter = () => true) =>
  rows.filter((c) => c.liquid && c.mid && c.delta != null && filter(c))
    .sort((a, b) => Math.abs(Math.abs(a.delta) - target) - Math.abs(Math.abs(b.delta) - target))[0] || null;

const leg = (c, qty) => ({ type: c.type, qty, strike: c.strike, price: c.mid, iv: c.iv, bid: c.live ? c.bid : null, ask: c.live ? c.ask : null });

/** Money figures for a set of legs, per ONE contract (100 shares). */
export function metrics(legs, spot, T, vol) {
  const strikes = legs.filter((l) => l.type !== "stock").map((l) => l.strike);
  const points = [0, ...new Set(strikes), Math.max(spot, ...strikes) * 3].sort((a, b) => a - b);
  const values = points.map((p) => payoff(legs, p));
  const top = points[points.length - 1];
  const slope = payoff(legs, top + 1) - payoff(legs, top);
  const breakevens = [];
  for (let i = 1; i < points.length; i++) {
    const a = values[i - 1], b = values[i];
    if (a < 0 !== b < 0) breakevens.push(points[i - 1] + ((points[i] - points[i - 1]) * -a) / (b - a));
  }
  // chance of finishing with a profit: add up the probability of each profitable stretch
  const edges = [0, ...breakevens, Infinity];
  let pop = 0;
  for (let i = 1; i < edges.length; i++) {
    const lo = edges[i - 1], hi = edges[i];
    const test = hi === Infinity ? Math.max(lo * 1.5, spot * 3) : (lo + hi) / 2;
    if (payoff(legs, test) > 0) pop += probAbove(spot, lo, T, vol, RATE) - (hi === Infinity ? 0 : probAbove(spot, hi, T, vol, RATE));
  }
  const net = legs.filter((l) => l.type !== "stock").reduce((a, l) => a + l.qty * l.price, 0);
  return {
    cost: Math.round(net * 100),             // positive = you pay, negative = you collect
    maxProfit: slope > 1e-9 ? null : Math.round(Math.max(...values) * 100), // null = no ceiling
    maxLoss: Math.round(-Math.min(...values) * 100),
    breakevens: breakevens.map((x) => Math.round(x * 100) / 100),
    pop: Math.round(Math.min(1, Math.max(0, pop)) * 100),
  };
}

const EXITS = {
  long: "Take profit at +50% to +100%. Cut the loss at -50%. Close with at least 21 days left so time decay does not eat what is left.",
  debit: "Close at 50-75% of the maximum profit, or cut at half the amount paid. Do not hold into expiration week.",
  credit: "Buy it back once you have kept 50% of the credit. Close or roll at 21 days left, or if the loss reaches 2x the credit.",
  wheel: "Buy it back at 50% of the credit, or accept the shares if it finishes below the strike. Only sell this on a stock you want to own.",
  covered: "Buy it back at 50% of the credit. If the stock ends above the strike your shares are sold at that price.",
};

/**
 * chains: { short: {expiry, calls, puts}, long: {expiry, calls, puts} }  (~35 and ~75 days)
 * Returns a list of ideas, best fit first. An empty trade list carries a reason.
 */
export function recommend({ spot, score, iv, hv, chains, now, earnings = null, ownsShares = false, maxRisk = 0 }) {
  const dir = bias(score), vol = volState(iv, hv);
  const ideas = [], skipped = [];

  const add = (chain, spec) => {
    if (!chain || spec.legs.some((l) => !l)) { skipped.push(`${spec.name}: no liquid contracts at the right strikes`); return; }
    const legs = spec.legs.map(([c, q]) => leg(c, q));
    const T = Math.max(chain.expiry - now, 3600) / (365 * 86400);
    const m = metrics(legs, spot, T, iv || hv || 0.3);
    if (m.maxLoss <= 0 || (m.maxProfit != null && m.maxProfit <= 0)) { skipped.push(`${spec.name}: quoted prices don't make sense (stale quotes)`); return; }
    const days = Math.round((chain.expiry - now) / 86400);
    const warnings = [];
    if (earnings && earnings > now && earnings <= chain.expiry) warnings.push("Earnings land before this expires. The stock can gap past your strikes, and option prices usually collapse right after the report.");
    if (spec.legs.some(([c]) => !c.live)) warnings.push("No live bid/ask right now (market closed or thin). Prices are the last trade, so re-check before ordering.");
    if (maxRisk > 0 && m.maxLoss > maxRisk) warnings.push(`Worst case is $${m.maxLoss.toLocaleString("en-US")}, over your $${maxRisk.toLocaleString("en-US")} limit.`);
    ideas.push({
      name: spec.name, action: spec.action, why: spec.why, exit: EXITS[spec.exit], level: spec.level,
      expiry: chain.expiry, days, legs, ...m, collateral: spec.collateral ?? null, warnings,
      fits: !(maxRisk > 0 && m.maxLoss > maxRisk),
    });
  };
  // a "spec" leg is [contract, qty]; a missing contract becomes null so add() can skip it
  const L = (c, q) => (c ? [c, q] : null);
  const { short: s, long: l } = chains;

  const longSingle = (type) => {
    const c = l && byDelta(type === "call" ? l.calls : l.puts, 0.65);
    add(l, { name: type === "call" ? "Buy a call" : "Buy a put", action: "BUY", level: 2, exit: "long",
      legs: [L(c, 1)],
      why: (vol === "cheap" ? "Buying outright keeps everything the move pays."
        : "Options are fairly priced, so weigh this against a spread, which costs less.") +
        " A delta near 0.65 and more time give the move room to happen." });
  };
  const debit = (type) => {
    const rows = l ? (type === "call" ? l.calls : l.puts) : [];
    const a = byDelta(rows, 0.6);
    const b = a && byDelta(rows, 0.3, (c) => (type === "call" ? c.strike > a.strike : c.strike < a.strike));
    add(l, { name: type === "call" ? "Bull call spread" : "Bear put spread", action: "BUY", level: 3, exit: "debit",
      legs: [L(a, 1), L(b, -1)],
      why: "Selling the further strike pays for part of the one you buy. You give up gains past it in exchange for a lower cost and less time decay." });
  };
  const credit = (type) => {
    const rows = s ? (type === "put" ? s.puts : s.calls) : [];
    const a = byDelta(rows, 0.25);
    const b = a && byDelta(rows, 0.12, (c) => (type === "put" ? c.strike < a.strike : c.strike > a.strike));
    add(s, { name: type === "put" ? "Bull put credit spread" : "Bear call credit spread", action: "SELL", level: 3, exit: "credit",
      legs: [L(a, -1), L(b, 1)],
      why: "Options are expensive compared with the stock's recent movement, so you collect premium. The bought strike caps the loss." });
  };
  const csp = () => {
    const a = s && byDelta(s.puts, 0.25, (c) => c.strike < spot);
    add(s, { name: "Cash-secured put", action: "SELL", level: 2, exit: "wheel", legs: [L(a, -1)],
      collateral: a ? Math.round(a.strike * 100) : null,
      why: "You are paid to agree to buy 100 shares below today's price. Suits a stock you would be happy to own." });
  };
  const condor = () => {
    const sp = s && byDelta(s.puts, 0.18, (c) => c.strike < spot);
    const sc = s && byDelta(s.calls, 0.18, (c) => c.strike > spot);
    const lp = sp && byDelta(s.puts, 0.07, (c) => c.strike < sp.strike);
    const lc = sc && byDelta(s.calls, 0.07, (c) => c.strike > sc.strike);
    add(s, { name: "Iron condor", action: "SELL", level: 3, exit: "credit", legs: [L(lp, 1), L(sp, -1), L(sc, -1), L(lc, 1)],
      why: "No clear direction and options are expensive. You profit if the stock stays between the two strikes you sell." });
  };

  if (dir === "bullish") {
    if (vol === "cheap") { longSingle("call"); debit("call"); }
    else if (vol === "rich") { credit("put"); csp(); }
    else { debit("call"); longSingle("call"); }
  } else if (dir === "bearish") {
    if (vol === "cheap") { longSingle("put"); debit("put"); }
    else if (vol === "rich") { credit("call"); debit("put"); }
    else { debit("put"); longSingle("put"); }
  } else if (vol === "rich") condor();

  if (ownsShares && dir !== "bearish") {
    const c = s && byDelta(s.calls, 0.25, (x) => x.strike > spot);
    if (c) {
      const T = Math.max(s.expiry - now, 3600) / (365 * 86400);
      add(s, { name: "Covered call (on shares you own)", action: "SELL", level: 2, exit: "covered", legs: [[c, -1]],
        why: "Collects income on 100 shares you already hold, in exchange for capping the upside at the strike." });
      const idea = ideas[ideas.length - 1];
      if (idea?.name.startsWith("Covered call")) {
        // figures include the shares, measured from today's price
        const m = metrics([{ type: "stock", qty: 1, price: spot }, leg(c, -1)], spot, T, iv || hv || 0.3);
        Object.assign(idea, m, { legs: idea.legs, cost: idea.cost, fits: true,
          warnings: idea.warnings.filter((w) => !w.startsWith("Worst case")) });
      }
    }
  }
  if (ownsShares && dir === "bearish") {
    const p = s && byDelta(s.puts, 0.3, (x) => x.strike < spot);
    add(s, { name: "Protective put (insure shares you own)", action: "BUY", level: 2, exit: "long", legs: [L(p, 1)],
      why: "Sets a floor under 100 shares you hold while the outlook points down. The premium is the price of that insurance." });
  }

  // ideas inside the risk limit go first, otherwise keep the order above
  ideas.sort((a, b) => Number(b.fits) - Number(a.fits));
  let none = null;
  if (!ideas.length) {
    none = dir === "neutral" && vol !== "rich"
      ? "No trade. The outlook shows no clear direction and options are not expensive enough to be worth selling."
      : `No trade. ${skipped.join(". ") || "Nothing met the liquidity rules"}.`;
  }
  return { bias: dir, vol, ideas, skipped, none };
}
