// Ranks option ideas across many stocks. The score measures how well a trade
// matches the rules, NOT how likely it is to make money.
//   outlook    40  how strong (or, for condors, how absent) the direction is
//   price      25  how far implied volatility favors the side of the trade
//   liquidity  20  tight bid-ask gaps
//   odds       15  model chance of profit
//   minus 15 when earnings land before the option expires (most stocks, in earnings season)
export const POINTS = { direction: 40, price: 25, liquidity: 20, odds: 15 };
export const DEEP = { directional: 40, neutral: 20 }; // how many option chains get checked
export const PER_SECTOR = 3;
export const EARNINGS_PENALTY = 15;

const clamp = (x) => Math.min(1, Math.max(0, x));
const pc = (x) => `${Math.round(x * 100)}%`;

/** Which screened stocks are worth fetching option chains for. rows: [{symbol, score, hv}] */
export function shortlist(rows) {
  const strong = rows.filter((r) => Math.abs(r.score) >= 30)
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score) || (b.hv || 0) - (a.hv || 0))
    .slice(0, DEEP.directional);
  const flat = rows.filter((r) => Math.abs(r.score) < 30)
    .sort((a, b) => (b.hv || 0) - (a.hv || 0))
    .slice(0, DEEP.neutral + (DEEP.directional - strong.length));
  return [...strong, ...flat];
}

const signed = (x) => `${x > 0 ? "+" : ""}${x}`;

/** Plain-English reasons to buy or sell this idea, and the evidence pointing the other way. */
export function explain(d, idea) {
  const side = d.bias === "bearish" ? -1 : 1;
  const reasons = [], against = [];
  if (d.iv && d.hv) {
    const price = `Options are pricing ${pc(d.iv)} yearly volatility against ${pc(d.hv)} the stock has actually shown (${(d.iv / d.hv).toFixed(2)}x)`;
    reasons.push(d.vol === "rich" ? `${price}, so they are expensive. That favors being the seller.`
      : d.vol === "cheap" ? `${price}, so they are cheap. That favors being the buyer.`
      : `${price}, so they are fairly priced. A spread limits what you pay for time.`);
  }
  if (d.bias === "neutral") {
    reasons.push(`The outlook is ${signed(d.score)} on a -100 to +100 scale, with no clear direction.`);
    reasons.push(...d.factors.map((f) => f.text));
  } else {
    reasons.push(`The outlook is ${signed(d.score)} on a -100 to +100 scale (${d.bias}).`);
    for (const f of d.factors) {
      if (f.value * side > 0.15) reasons.push(f.text);
      else if (f.value * side < -0.15) against.push(`Against the trade: ${f.text}`);
    }
  }
  reasons.push(idea.why);
  return { reasons, against };
}

/** The best idea for one analyzed stock, scored and explained. null when it doesn't qualify. */
export function rank(d, maxRisk = 0) {
  const beforeEarnings = (i) => !(d.earnings && d.earnings <= i.expiry);
  const ok = d.ideas.filter((i) => maxRisk <= 0 || i.maxLoss <= maxRisk);
  const idea = ok.find(beforeEarnings) || ok[0]; // prefer one that is done before the report
  if (!idea || !d.iv || !d.hv) return null;
  const chain = d.chains.find((c) => c.expiry === idea.expiry);
  const quotes = idea.legs.map((l) => chain?.[l.type === "call" ? "calls" : "puts"].find((c) => c.strike === l.strike));
  if (quotes.some((q) => !q)) return null;
  const live = quotes.every((q) => q.live);
  const gap = live ? quotes.reduce((a, q) => a + q.spread, 0) / quotes.length : null;
  const ratio = d.iv / d.hv;
  const selling = idea.action === "SELL";
  const parts = {
    direction: d.bias === "neutral" ? clamp((30 - Math.abs(d.score)) / 30) * 0.7 : clamp(Math.abs(d.score) / 100),
    price: selling ? clamp((ratio - 1) / 0.5) : d.vol === "cheap" ? clamp((1 - ratio) / 0.3) : 0.3,
    liquidity: live ? clamp(1 - gap / 0.15) : 0.2,
    odds: idea.pop / 100,
  };
  const points = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * POINTS[k])]));
  if (!beforeEarnings(idea)) points.earnings = -EARNINGS_PENALTY;
  const total = Math.max(0, Object.values(points).reduce((a, b) => a + b, 0));

  const { reasons, against } = explain(d, idea);
  reasons.push(live ? `Quotes are ${gap <= 0.05 ? "tight" : "usable"}: the average bid-ask gap is ${pc(gap)}.` : "There is no live bid-ask right now, so treat the price as approximate.");
  const risks = [];
  if (!beforeEarnings(idea)) risks.push(`Earnings are expected ${new Date(d.earnings * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}, before this expires. The stock can jump past your strikes, and option prices usually drop right after.`);
  risks.push(...against);
  if (!d.earningsKnown) risks.push("The earnings date could not be loaded. Check it before trading.");
  risks.push(`Worst case is losing $${idea.maxLoss.toLocaleString("en-US")} per contract.`);
  return { total, points, reasons, risks, idea };
}

/** Highest total first, with no more than PER_SECTOR from any one sector. */
export function pickTop(picks, n = 10) {
  const out = [], count = {};
  for (const p of [...picks].sort((a, b) => b.total - a.total)) {
    if ((count[p.sector] || 0) >= PER_SECTOR) continue;
    count[p.sector] = (count[p.sector] || 0) + 1;
    out.push(p);
    if (out.length === n) break;
  }
  return out;
}
