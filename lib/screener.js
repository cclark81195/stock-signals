// Turns Yahoo's quote and summary records into one flat row for the screener table.

// Yahoo wraps summary numbers as { raw, fmt }; quote numbers are plain.
const num = (x) => {
  const v = x && typeof x === "object" ? x.raw : x;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const positive = (x) => { const v = num(x); return v != null && v > 0 ? v : null; };
const pct = (now, then) => (now != null && then ? (now / then - 1) * 100 : null);

const RATINGS = { strong_buy: "Strong Buy", buy: "Buy", hold: "Hold", underperform: "Underperform", sell: "Sell" };

export function screenerRow(quote = {}, summary = null) {
  const fin = summary?.financialData || {};
  const det = summary?.summaryDetail || {};
  const trend = summary?.recommendationTrend?.trend?.find((t) => t.period === "0m") || null;

  const price = positive(quote.regularMarketPrice) ?? positive(fin.currentPrice);
  const target = positive(fin.targetMeanPrice);
  const high52 = positive(quote.fiftyTwoWeekHigh), low52 = positive(quote.fiftyTwoWeekLow);
  const divYield = num(det.dividendYield) ?? num(quote.trailingAnnualDividendYield);
  // With no analyst data at all, the counts are unknown rather than zero.
  const votes = trend && ["strongBuy", "buy", "hold", "sell", "strongSell"].some((k) => trend[k] > 0) ? trend : null;

  return {
    price,
    dayPct: num(quote.regularMarketChangePercent),
    target,
    upside: pct(target, price),
    targetLow: positive(fin.targetLowPrice),
    targetHigh: positive(fin.targetHighPrice),
    rating: RATINGS[fin.recommendationKey] || null,
    ratingScore: positive(fin.recommendationMean),     // 1 = strong buy, 5 = sell
    analysts: positive(fin.numberOfAnalystOpinions),
    strongBuy: votes ? num(votes.strongBuy) : null,
    buy: votes ? num(votes.buy) : null,
    hold: votes ? num(votes.hold) : null,
    sell: votes ? num(votes.sell) : null,
    strongSell: votes ? num(votes.strongSell) : null,
    marketCap: positive(quote.marketCap),
    pe: positive(quote.trailingPE),
    forwardPE: positive(quote.forwardPE),
    eps: num(quote.epsTrailingTwelveMonths),
    priceToBook: positive(quote.priceToBook),
    divYield: summary || divYield != null ? (divYield ?? 0) * 100 : null,
    beta: num(det.beta),
    low52,
    high52,
    fromHigh: pct(price, high52),
    change52: num(quote.fiftyTwoWeekChangePercent),
    avg50: positive(quote.fiftyDayAverage),
    avg200: positive(quote.twoHundredDayAverage),
    volume: num(quote.regularMarketVolume),
    avgVolume: positive(quote.averageDailyVolume3Month),
  };
}
