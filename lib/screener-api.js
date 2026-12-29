// GET /api/quotes?view=screener&symbols=AAPL,MSFT,...   (up to 50 symbols)
// Lives in lib/ and is served through api/quotes.js: Vercel's free plan allows 12 functions.
// Quote figures, 1-year analyst target and recommendations for each symbol.
// Cached at Vercel's edge for an hour, so visitors share one set of Yahoo requests.
import { fetchQuotes, fetchSummary, mapLimit } from "./yahoo.js";
import { screenerRow } from "./screener.js";

const MAX_SYMBOLS = 50;

export default async function screenerHandler(req, res) {
  const symbols = String(req.query.symbols || "")
    .split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
    .filter((s) => /^[A-Z0-9^.=-]{1,12}$/.test(s))
    .slice(0, MAX_SYMBOLS);
  if (!symbols.length) {
    res.status(400).json({ error: "No symbols given" });
    return;
  }

  let quotes = {}, quoteError = null;
  try { quotes = await fetchQuotes(symbols); } catch (e) { quoteError = String(e?.message || e); }
  const summaries = await mapLimit(symbols, 6, fetchSummary);

  const rows = {}, errors = {};
  let partial = 0;
  symbols.forEach((s, i) => {
    const sum = summaries[i].ok ? summaries[i].value : null;
    if (!quotes[s] && !sum) { errors[s] = quoteError || summaries[i].error || "No data"; return; }
    if (!quotes[s] || !sum) partial++;
    rows[s] = screenerRow(quotes[s], sum);
  });

  const bad = Object.keys(errors).length + partial;
  res.setHeader("Cache-Control", bad > symbols.length / 5 ? "public, s-maxage=60" : "public, s-maxage=3600, stale-while-revalidate=3600");
  res.status(Object.keys(rows).length ? 200 : 502).json({ rows, errors, partial, generatedAt: Math.floor(Date.now() / 1000) });
}
