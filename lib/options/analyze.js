// Fetches everything for one stock's option analysis. Shared by api/options and api/options-top.
import { fetchChart, fetchEvents, fetchOptions } from "../yahoo.js";
import { outlook } from "./outlook.js";
import { realizedVol } from "../../public/options-math.js";
import { atmIv, enrich, pickExpiry, recommend } from "./engine.js";

const fail = (message) => Object.assign(new Error(message), { notFound: true });

export async function analyzeSymbol(symbol, { maxRisk = 0, ownsShares = false, expiry } = {}) {
  const [bars, market, first, events] = await Promise.all([
    fetchChart(symbol, "1y", "1d"),
    fetchChart("SPY", "1y", "1d").catch(() => null),
    fetchOptions(symbol),
    fetchEvents(symbol).catch(() => null),
  ]);
  if (!first.expirations.length) throw fail(`${symbol} has no listed options`);
  if (bars.close.length < 130) throw fail("Not enough price history (needs about 6 months)");
  const now = Math.floor(Date.now() / 1000);
  const spot = first.quote.regularMarketPrice || bars.close[bars.close.length - 1];
  // Yahoo stamps expirations at 00:00 UTC; options really expire at the 4pm New York close.
  const closeOf = (e) => e + 21 * 3600;

  const listed = first.expirations.filter((e) => closeOf(e) > now);
  const nearE = pickExpiry(listed, 35, 25, 50, now);
  const farE = pickExpiry(listed, 75, 55, 120, now);
  const viewE = listed.includes(Number(expiry)) ? Number(expiry) : nearE;
  const wanted = [...new Set([nearE, farE, viewE])];
  const raw = await Promise.all(wanted.map((e) => (e === first.expiry ? first : fetchOptions(symbol, e))));
  const chains = Object.fromEntries(wanted.map((e, i) => [e, {
    expiry: closeOf(e),
    calls: enrich(raw[i].calls, "call", spot, closeOf(e), now),
    puts: enrich(raw[i].puts, "put", spot, closeOf(e), now),
  }]));

  const iv = atmIv(chains[nearE], spot);
  const hv20 = realizedVol(bars.close, 20), hv60 = realizedVol(bars.close, 60);
  // compare with the larger of the two, so one quiet month doesn't make options look expensive
  const hv = Math.max(hv20 || 0, hv60 || 0) || null;
  const earnings = events?.earningsStart && events.earningsStart > now ? events.earningsStart : null;
  const view = outlook({ close: bars.close, market: market?.close, vol: hv, chain: chains[nearE], rating: first.quote.averageAnalystRating });
  const rec = recommend({
    spot, score: view.score, iv, hv, now, earnings, maxRisk, ownsShares,
    chains: { short: chains[nearE], long: chains[farE] },
  });
  return {
    symbol, name: first.quote.shortName || symbol, spot, generatedAt: now,
    marketState: first.quote.marketState || null,
    score: view.score, factors: view.factors,
    iv, hv20, hv60, hv, expectedMove: iv ? spot * iv * Math.sqrt((closeOf(nearE) - now) / (365 * 86400)) : null,
    expectedMoveBy: closeOf(nearE), earnings, earningsKnown: !!events,
    ...rec,
    expirations: listed, viewExpiry: viewE, view: chains[viewE], chains: [chains[nearE], chains[farE]],
  };
}
