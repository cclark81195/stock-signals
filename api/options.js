// GET /api/options?symbol=AAPL[&expiry=<unix>][&owns=1][&maxRisk=250]
// Option chain analysis for one stock: the ten-indicator verdict, implied vs
// realized volatility, trade ideas, and the chain for one expiration.
// Cached at Vercel's edge for 5 minutes. Places no orders.
import { fetchChart, fetchEvents, fetchOptions } from "../lib/yahoo.js";
import { evaluate, MIN_BARS } from "../lib/indicators.js";
import { realizedVol } from "../public/options-math.js";
import { atmIv, enrich, pickExpiry, recommend } from "../lib/options/engine.js";

export default async function handler(req, res) {
  const q = req.query || {};
  const symbol = String(q.symbol || "").toUpperCase().replace(".", "-");
  if (!/^[A-Z0-9^-]{1,10}$/.test(symbol)) { res.status(400).json({ error: "Type a ticker such as AAPL" }); return; }
  const maxRisk = Math.max(0, Math.min(1e7, Number(q.maxRisk) || 0));
  try {
    const [bars, first, events] = await Promise.all([
      fetchChart(symbol, "2y", "1d"),
      fetchOptions(symbol),
      fetchEvents(symbol).catch(() => null),
    ]);
    if (!first.expirations.length) { res.status(404).json({ error: `${symbol} has no listed options` }); return; }
    const ev = bars.close.length >= MIN_BARS ? evaluate(bars) : null;
    if (!ev) { res.status(404).json({ error: "Not enough price history for the indicators" }); return; }
    const now = Math.floor(Date.now() / 1000);
    const spot = first.quote.regularMarketPrice || bars.close[bars.close.length - 1];
    // Yahoo stamps expirations at 00:00 UTC; options really expire at the 4pm New York close.
    const closeOf = (e) => e + 21 * 3600;

    const listed = first.expirations.filter((e) => closeOf(e) > now);
    const nearE = pickExpiry(listed, 35, 25, 50, now);
    const farE = pickExpiry(listed, 75, 55, 120, now);
    const viewE = listed.includes(Number(q.expiry)) ? Number(q.expiry) : nearE;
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
    const rec = recommend({
      spot, score: ev.score, iv, hv, now, earnings, maxRisk, ownsShares: q.owns === "1",
      chains: { short: chains[nearE], long: chains[farE] },
    });
    const view = chains[viewE];
    const around = (rows) => rows.filter((c) => c.strike >= spot * 0.8 && c.strike <= spot * 1.2);

    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    res.status(200).json({
      symbol, name: first.quote.shortName || symbol, spot, generatedAt: now,
      marketState: first.quote.marketState || null,
      verdict: ev.verdict, score: ev.score,
      iv, hv20, hv60, expectedMove: iv ? spot * iv * Math.sqrt((closeOf(nearE) - now) / (365 * 86400)) : null,
      expectedMoveBy: closeOf(nearE), earnings, earningsKnown: !!events,
      ...rec,
      expirations: listed, viewExpiry: viewE,
      chain: { calls: around(view.calls), puts: around(view.puts) },
    });
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: String(e?.message || e) });
  }
}
