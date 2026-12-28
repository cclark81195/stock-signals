// GET /api/options?symbol=AAPL[&expiry=<unix>][&owns=1][&maxRisk=250]
// Option chain analysis for one stock: the ten-indicator verdict, implied vs
// realized volatility, trade ideas, and the chain for one expiration.
// Cached at Vercel's edge for 5 minutes. Places no orders.
import { analyzeSymbol } from "../lib/options/analyze.js";

export default async function handler(req, res) {
  const q = req.query || {};
  const symbol = String(q.symbol || "").toUpperCase().replace(".", "-");
  if (!/^[A-Z0-9^-]{1,10}$/.test(symbol)) { res.status(400).json({ error: "Type a ticker such as AAPL" }); return; }
  const maxRisk = Math.max(0, Math.min(1e7, Number(q.maxRisk) || 0));
  try {
    const { view, chains, indicators, s200, hv, ...d } =
      await analyzeSymbol(symbol, { maxRisk, ownsShares: q.owns === "1", expiry: q.expiry });
    const around = (rows) => rows.filter((c) => c.strike >= d.spot * 0.8 && c.strike <= d.spot * 1.2);
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    res.status(200).json({ ...d, chain: { calls: around(view.calls), puts: around(view.puts) } });
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.status(e.notFound ? 404 : 502).json({ error: String(e?.message || e) });
  }
}
