// Turns Yahoo's quote and summary records into one flat row for the screener table.

// Yahoo wraps summary numbers as { raw, fmt }; quote numbers are plain.
const num = (x) => {
  const v = x && typeof x === "object" ? x.raw : x;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const positive = (x) => { const v = num(x); return v != null && v > 0 ? v : null; };
const pct = (now, then) => (now != null && then ? (now / then - 1) * 100 : null);

// Yahoo's consensus, grouped three ways. In its counts, "sell" is what Yahoo labels
// Underperform and "strongSell" is what it labels Sell.
const RATINGS = { strong_buy: "Buy", buy: "Buy", hold: "Hold", underperform: "Sell", sell: "Sell", strong_sell: "Sell" };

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

  const buy = votes ? (num(votes.strongBuy) ?? 0) + (num(votes.buy) ?? 0) : null;
  const hold = votes ? (num(votes.hold) ?? 0) : null;
  const sell = votes ? (num(votes.sell) ?? 0) + (num(votes.strongSell) ?? 0) : null;
  const share = (n) => (votes ? (n / (buy + hold + sell)) * 100 : null);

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
    buy,
    hold,
    sell,
    buyPct: share(buy),
    holdPct: share(hold),
    sellPct: share(sell),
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
