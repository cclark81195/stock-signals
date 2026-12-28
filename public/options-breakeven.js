// Break-even analysis for one trade: what it costs, how far the stock has to move,
// and what the position is worth at several prices and dates. Pure math, no page code.
// legs: [{ type: "call"|"put"|"stock", qty: +1|-1, strike, price, iv, bid, ask }] (prices per share)
import { price, payoff, probAbove } from "./options-math.js";

/** Model profit / loss per share with `daysLeft` to go (0 = at expiration). IV held unchanged. */
export function valueAt(legs, s, daysLeft, vol) {
  if (daysLeft <= 0) return payoff(legs, s);
  const T = daysLeft / 365;
  return legs.reduce((a, l) => {
    const v = l.type === "stock" ? s : price(l.type, s, l.strike, T, l.iv || vol);
    return a + l.qty * (v - l.price);
  }, 0);
}

/** Stock prices where the expiration profit crosses `target` dollars per share. */
function crossings(legs, spot, target) {
  const ks = legs.filter((l) => l.type !== "stock").map((l) => l.strike);
  const pts = [0, ...new Set(ks), Math.max(spot, ...ks) * 3].sort((a, b) => a - b);
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const a = payoff(legs, pts[i - 1]) - target, b = payoff(legs, pts[i]) - target;
    if (a < 0 !== b < 0) out.push(pts[i - 1] + ((pts[i] - pts[i - 1]) * -a) / (b - a));
  }
  return out;
}

export function analyze({ legs, spot, days, vol, contracts = 1, fee = 0 }) {
  const n = Math.max(1, Math.floor(contracts) || 1), mult = 100 * n;
  const options = legs.filter((l) => l.type !== "stock");
  const sigma = vol || options[0]?.iv || 0.3;
  const fees = Math.max(0, fee || 0) * options.length * n; // to open
  const premium = options.reduce((a, l) => a + l.qty * l.price, 0) * mult; // + paid, - collected
  const shares = legs.filter((l) => l.type === "stock").reduce((a, l) => a + l.qty * l.price, 0) * mult;
  const natural = options.every((l) => l.bid != null && l.ask != null)
    ? options.reduce((a, l) => a + l.qty * (l.qty > 0 ? l.ask : l.bid), 0) * mult : null;

  // worst and best case at expiration
  const ks = options.map((l) => l.strike);
  const far = Math.max(spot, ...ks) * 3;
  const values = [0, ...ks, far].map((s) => payoff(legs, s));
  const slope = payoff(legs, far + 1) - payoff(legs, far);
  const maxLoss = slope < -1e-9 ? null : -Math.min(...values) * mult + fees; // null = no ceiling
  const maxProfit = slope > 1e-9 ? null : Math.max(...values) * mult - fees;

  // fees shift the break-even: the trade has to earn them back
  const feePerShare = fees / mult;
  const profitable = (s) => payoff(legs, s) - feePerShare > 1e-9;
  const move = sigma * spot * Math.sqrt(Math.max(days, 0.5) / 365);
  const breakevens = crossings(legs, spot, feePerShare).map((level) => {
    const change = level - spot;
    return {
      price: level, change, pct: (change / spot) * 100,
      // cushion: already on the winning side, this is how far it can move against you
      cushion: profitable(spot), direction: change >= 0 ? "rise" : "fall",
      ofExpected: Math.abs(change) / move, perDay: Math.abs(change) / Math.max(days, 1),
    };
  });

  let pop = 0;
  const edges = [0, ...breakevens.map((b) => b.price), Infinity];
  for (let i = 1; i < edges.length; i++) {
    const lo = edges[i - 1], hi = edges[i];
    if (profitable(hi === Infinity ? Math.max(lo * 1.5, spot * 3) : (lo + hi) / 2)) {
      pop += probAbove(spot, lo, days / 365, sigma) - (hi === Infinity ? 0 : probAbove(spot, hi, days / 365, sigma));
    }
  }

  // price levels that matter at expiration
  const targets = [];
  const atRisk = maxLoss ?? Math.abs(premium);
  if (maxProfit != null && maxProfit > 0) {
    for (const s of crossings(legs, spot, (maxProfit / 2 + fees) / mult)) targets.push({ label: "Half of max profit", price: s });
  } else if (maxProfit == null && premium > 0) {
    for (const [label, m] of [["+50% on your money", 0.5], ["Double your money", 1]]) {
      for (const s of crossings(legs, spot, (atRisk * m + fees) / mult)) targets.push({ label, price: s });
    }
  }
  for (const t of targets) t.pct = ((t.price - spot) / spot) * 100;

  const half = Math.round(days / 2);
  const forecast = [-2, -1, -0.5, 0, 0.5, 1, 2]
    .map((k) => spot + k * move)
    .concat(breakevens.map((b) => b.price))
    .filter((s) => s > 0)
    .sort((a, b) => a - b)
    .map((s) => ({
      price: s, pct: ((s - spot) / spot) * 100,
      today: valueAt(legs, s, days, sigma) * mult - fees,
      half: valueAt(legs, s, days - half, sigma) * mult - fees,
      expiry: payoff(legs, s) * mult - fees,
      isBreakeven: breakevens.some((b) => b.price === s),
    }));

  return {
    contracts: n, premium, fees, shares, natural, total: shares + premium + fees,
    maxLoss, maxProfit, breakevens, targets, forecast, expectedMove: move,
    halfDays: half, pop: Math.round(Math.min(1, Math.max(0, pop)) * 100),
  };
}
