// Option pricing math shared by the API, the Options page (in the browser) and the tests.
// Black-Scholes (European, no dividends). US stock options are American-style, so
// treat every number here as a close estimate, not an exact value.
export const RATE = 0.04; // assumed risk-free rate; change here if rates move a lot

export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
const pdf = (x) => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
const d1 = (S, K, T, v, r) => (Math.log(S / K) + (r + (v * v) / 2) * T) / (v * Math.sqrt(T));

export function price(type, S, K, T, v, r = RATE) {
  if (T <= 0 || v <= 0) return Math.max(0, type === "call" ? S - K : K - S);
  const a = d1(S, K, T, v, r), b = a - v * Math.sqrt(T), disc = K * Math.exp(-r * T);
  return type === "call" ? S * normCdf(a) - disc * normCdf(b) : disc * normCdf(-b) - S * normCdf(-a);
}

/** delta, gamma, theta (per calendar day) and vega (per 1 point of IV), per share. */
export function greeks(type, S, K, T, v, r = RATE) {
  if (T <= 0 || v <= 0) return { delta: null, gamma: null, theta: null, vega: null };
  const a = d1(S, K, T, v, r), b = a - v * Math.sqrt(T), disc = K * Math.exp(-r * T);
  const decay = -(S * pdf(a) * v) / (2 * Math.sqrt(T));
  return {
    delta: type === "call" ? normCdf(a) : normCdf(a) - 1,
    gamma: pdf(a) / (S * v * Math.sqrt(T)),
    theta: (type === "call" ? decay - r * disc * normCdf(b) : decay + r * disc * normCdf(-b)) / 365,
    vega: (S * pdf(a) * Math.sqrt(T)) / 100,
  };
}

/** Implied volatility from a market price, by bisection. null when the price makes no sense. */
export function impliedVol(type, mkt, S, K, T, r = RATE) {
  if (!(mkt > 0) || !(T > 0)) return null;
  let lo = 0.01, hi = 5;
  if (mkt <= price(type, S, K, T, lo, r) || mkt >= price(type, S, K, T, hi, r)) return null;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (price(type, S, K, T, mid, r) > mkt) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

/** Chance the stock finishes above `level` (lognormal model, using volatility v). */
export function probAbove(S, level, T, v, r = RATE) {
  if (level <= 0) return 1;
  return normCdf((Math.log(S / level) + (r - (v * v) / 2) * T) / (v * Math.sqrt(T)));
}

/** Annualized realized volatility of the last `n` daily returns. */
export function realizedVol(close, n) {
  if (close.length < n + 1) return null;
  const rets = [];
  for (let i = close.length - n; i < close.length; i++) rets.push(Math.log(close[i] / close[i - 1]));
  const m = rets.reduce((a, b) => a + b, 0) / n;
  return Math.sqrt((rets.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)) * 252);
}

/** Profit / loss per share at expiration. legs: [{ type: "call"|"put"|"stock", qty: +1|-1, strike, price }] */
export function payoff(legs, s) {
  return legs.reduce((total, l) => {
    const value = l.type === "stock" ? s : Math.max(0, l.type === "call" ? s - l.strike : l.strike - s);
    return total + l.qty * (value - l.price);
  }, 0);
}
