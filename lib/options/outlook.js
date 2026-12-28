// The Options page's own view of a stock. It shares nothing with the Index Scanner's
// indicators. Each factor is scored from -1 (bearish) to +1 (bullish); the outlook is
// their weighted average on a -100 to +100 scale, over whichever factors have data.
//   momentum   30  3 and 6 month returns, adjusted for how much the stock swings
//   strength   25  3 month return against the S&P 500
//   trend      20  price and 20-day average against the 50-day average
//   positioning 15 put/call activity and put-versus-call pricing in the option chain
//   analysts   10  Wall Street consensus rating, when Yahoo provides one
export const WEIGHTS = { momentum: 30, strength: 25, trend: 20, positioning: 15, analysts: 10 };

const clamp = (x) => Math.max(-1, Math.min(1, x));
const pc = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
const ret = (c, n) => (c.length > n ? c[c.length - 1] / c[c.length - 1 - n] - 1 : null);
function ema(values, n) {
  let e = values[0];
  for (const v of values) e += (v - e) * (2 / (n + 1));
  return e;
}

/** Totals for one chain: put/call ratios and the price of downside against upside. */
export function positioning(chain) {
  const sum = (rows, k) => rows.reduce((a, c) => a + (c[k] || 0), 0);
  const ratio = (k) => (sum(chain.calls, k) > 100 ? sum(chain.puts, k) / sum(chain.calls, k) : null);
  const near = (rows, delta) => rows.filter((c) => c.iv && c.delta != null)
    .sort((a, b) => Math.abs(Math.abs(a.delta) - delta) - Math.abs(Math.abs(b.delta) - delta))[0];
  const put = near(chain.puts, 0.25), call = near(chain.calls, 0.25);
  return { volume: ratio("volume"), openInterest: ratio("oi"), skew: put && call ? put.iv - call.iv : null };
}

/**
 * close: daily closes, oldest first. market: S&P 500 closes. vol: yearly volatility.
 * chain and rating are optional (the S&P 500 screen runs without them).
 */
export function outlook({ close, market, vol, chain = null, rating = null }) {
  const factors = [];
  const add = (key, value, text) => factors.push({ key, value: clamp(value), text });
  const price = close[close.length - 1];
  const sigma = vol || 0.3;

  const r3 = ret(close, 63), r6 = ret(close, 126);
  if (r3 != null && r6 != null) {
    add("momentum", (r3 / (sigma * 0.5) + r6 / (sigma * Math.SQRT1_2)) / 2,
      `The stock has moved ${pc(r3)} over 3 months and ${pc(r6)} over 6 months.`);
  }
  const m3 = market ? ret(market, 63) : null;
  if (r3 != null && m3 != null) {
    add("strength", (r3 - m3) / (sigma * 0.5),
      `Over 3 months it has ${r3 >= m3 ? "beaten" : "trailed"} the S&P 500 by ${(Math.abs(r3 - m3) * 100).toFixed(1)} points.`);
  }
  if (close.length >= 60) {
    const fast = ema(close, 20), slow = ema(close, 50);
    const above = price >= slow, rising = fast >= slow;
    add("trend", (above ? 0.5 : -0.5) + (rising ? 0.5 : -0.5),
      `The price is ${above ? "above" : "below"} its 50-day average ($${slow.toFixed(2)}), and the 20-day average is ${rising ? "above" : "below"} it.`);
  }
  if (chain) {
    const p = positioning(chain);
    const parts = [], notes = [];
    const pcr = [p.volume, p.openInterest].filter((x) => x != null);
    if (pcr.length) {
      const avg = pcr.reduce((a, b) => a + b, 0) / pcr.length;
      parts.push((0.8 - avg) / 0.5);
      notes.push(`traders hold and trade ${avg.toFixed(2)} puts for each call`);
    }
    if (p.skew != null) {
      parts.push((0.04 - p.skew) / 0.06); // puts normally cost a few points more than calls
      notes.push(`downside protection costs ${Math.abs(p.skew * 100).toFixed(1)} volatility points ${p.skew >= 0 ? "more" : "less"} than upside`);
    }
    if (parts.length) add("positioning", parts.reduce((a, b) => a + b, 0) / parts.length, `In the option chain, ${notes.join(" and ")}.`);
  }
  const m = /^([\d.]+)\s*-\s*(.+)$/.exec(rating || "");
  if (m) add("analysts", 2.5 - Number(m[1]), `Analysts' consensus rating is "${m[2]}" (${m[1]} on a scale where 1 is best).`);

  const weight = factors.reduce((a, f) => a + WEIGHTS[f.key], 0);
  const score = weight ? Math.round((factors.reduce((a, f) => a + f.value * WEIGHTS[f.key], 0) / weight) * 100) : 0;
  return { score, factors };
}
