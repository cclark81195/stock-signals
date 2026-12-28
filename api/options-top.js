// The two halves of the Options page's "Top 10" scan of the S&P 500. Places no orders.
// GET /api/options-top?part=1                        screen 100 stocks on price behavior and volatility
// GET /api/options-top?symbols=AAPL,MSFT[&maxRisk=]  check option chains for up to 5 of them
import { fetchChart, mapLimit } from "../lib/yahoo.js";
import { outlook } from "../lib/options/outlook.js";
import { getConstituents } from "../lib/constituents.js";
import { realizedVol } from "../public/options-math.js";
import { analyzeSymbol } from "../lib/options/analyze.js";
import { rank } from "../public/options-rank.js";

const PART = 100, DEEP_MAX = 5;

export default async function handler(req, res) {
  const q = req.query || {};
  try {
    if (q.symbols) {
      const symbols = String(q.symbols).toUpperCase().split(",").map((s) => s.trim().replace(".", "-"))
        .filter((s) => /^[A-Z0-9-]{1,10}$/.test(s)).slice(0, DEEP_MAX);
      const maxRisk = Math.max(0, Math.min(1e7, Number(q.maxRisk) || 0));
      const results = await mapLimit(symbols, 3, (s) => analyzeSymbol(s, { maxRisk }));
      const picks = [], failed = [];
      results.forEach((r, i) => {
        if (!r.ok) { failed.push(symbols[i]); return; }
        const d = r.value, p = rank(d, maxRisk);
        if (p) picks.push({ symbol: d.symbol, name: d.name, spot: d.spot, score: d.score, bias: d.bias, vol: d.vol, iv: d.iv, marketState: d.marketState, generatedAt: d.generatedAt, ...p });
      });
      res.setHeader("Cache-Control", failed.length ? "no-store" : "public, s-maxage=900");
      res.status(200).json({ picks, failed, checked: symbols.length - failed.length });
      return;
    }
    const members = (await getConstituents("sp500")).members;
    const parts = Math.ceil(members.length / PART);
    const part = Math.min(parts, Math.max(1, parseInt(q.part, 10) || 1));
    const slice = members.slice((part - 1) * PART, part * PART);
    const market = (await fetchChart("SPY", "1y", "1d")).close;
    const results = await mapLimit(slice, 10, async (m) => {
      const { close } = await fetchChart(m.symbol.replace(".", "-"), "1y", "1d");
      if (close.length < 130) return null;
      const hv = Math.max(realizedVol(close, 20) || 0, realizedVol(close, 60) || 0);
      return { symbol: m.symbol, sector: m.sector, score: outlook({ close, market, vol: hv }).score, hv };
    });
    const rows = results.filter((r) => r.ok && r.value).map((r) => r.value);
    const failed = results.filter((r) => !r.ok).length;
    res.setHeader("Cache-Control", failed > 5 ? "no-store" : "public, s-maxage=900, stale-while-revalidate=1800");
    res.status(200).json({ rows, failed, part, parts, total: members.length });
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: String(e?.message || e) });
  }
}
