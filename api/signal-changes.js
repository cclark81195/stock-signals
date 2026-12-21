// GET /api/signal-changes?index=dow|sp500|nasdaq100[&part=1]
// GET /api/signal-changes?symbols=AAPL,MSFT,...   (up to 60 symbols)
//
// Which stocks' 10-indicator verdict changed in the latest session, for buy /
// sell alerts. Each stock's verdict is worked out for the latest session and
// for the one before it, from the same daily history, so a check needs nothing
// saved from the last check. `alert` is true for a new BUY or a new SELL.
// Big indexes are split into parts of 60 stocks: ask for part=2, 3, ... while
// `nextPart` is set. `final` is false while today's session is still trading,
// because the verdict can still change before the close.
import { fetchChart, mapLimit } from "../lib/yahoo.js";
import { getConstituents } from "../lib/constituents.js";
import { verdictChange, sessionFinal } from "../lib/alerts.js";

const PART_SIZE = 60;
const SYMBOL_RE = /^[A-Z0-9^.=-]{1,12}$/;

export default async function handler(req, res) {
  let members;
  let index = null, part = 1, parts = 1;
  try {
    if (req.query.symbols) {
      members = String(req.query.symbols).split(",").map((s) => s.trim().toUpperCase())
        .filter((s) => SYMBOL_RE.test(s)).slice(0, PART_SIZE).map((symbol) => ({ symbol, company: null }));
    } else {
      const key = String(req.query.index || "dow").toLowerCase();
      const data = await getConstituents(key);
      index = data.index;
      parts = Math.max(1, Math.ceil(data.members.length / PART_SIZE));
      part = Math.min(parts, Math.max(1, parseInt(req.query.part, 10) || 1));
      members = data.members.slice((part - 1) * PART_SIZE, part * PART_SIZE)
        .filter((m) => SYMBOL_RE.test(m.symbol))
        .map((m) => ({ symbol: m.symbol, company: m.company || null }));
    }
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: String(e?.message || e) });
    return;
  }
  if (!members.length) {
    res.status(400).json({ error: "No symbols given" });
    return;
  }

  const results = await mapLimit(members, 8, (m) => fetchChart(m.symbol, "2y", "1d").then(verdictChange));
  const now = Math.floor(Date.now() / 1000);
  const changes = [], errors = {};
  const counts = { BUY: 0, HOLD: 0, SELL: 0 };
  let session = null;
  results.forEach((r, i) => {
    const { symbol, company } = members[i];
    if (!r.ok) { errors[symbol] = r.error; return; }
    if (!r.value) { errors[symbol] = "Not enough history"; return; }
    const v = r.value;
    counts[v.to]++;
    if (!session || v.session > session) session = v.session;
    if (v.changed) changes.push({ symbol, company, ...v });
  });
  // A stock whose latest bar is older than the rest (halted, or bad data) isn't
  // a fresh change: leave it out of the alerts.
  for (const c of changes) if (c.session !== session) c.alert = false;
  changes.sort((a, b) => Number(b.alert) - Number(a.alert) || a.symbol.localeCompare(b.symbol));

  const failed = Object.keys(errors).length;
  res.setHeader(
    "Cache-Control",
    failed > members.length / 5 ? "public, s-maxage=60" : "public, s-maxage=900, stale-while-revalidate=3600",
  );
  res.status(failed === members.length ? 502 : 200).json({
    index, part, parts, nextPart: part < parts ? part + 1 : null,
    checked: members.length - failed,
    session, final: session ? sessionFinal(session, now) : false,
    counts,
    alerts: changes.filter((c) => c.alert),
    changes,
    errors,
    generatedAt: now,
  });
}
