// GET /api/swing-signals?universe=sp500|nasdaq100|sp400|sp600|dow|russell1000|russell3000|etfs[&part=1]&<Swing Lab settings>
// GET /api/swing-signals?symbols=AAPL,MSFT,...&<Swing Lab settings>     (up to 100 symbols)
//
// Live buy / sell alerts for one Swing Lab strategy, from the latest daily prices. The settings are the
// same as /api/swing's (strategy, stopAtr, trend, mkt, rsiBuy, exitSma, hold, bbLen, bbK, bbEntry, bbExit,
// bbShort, entryLen, exitLen), and the Swing Lab page builds this link for you ("Alerts for these settings").
//   buys     the buy rule fired at the latest close: the strategy buys at the next open (stop shown from the close)
//   sells    the strategy holds the stock and its sell rule or time limit fired at the latest close
//   stopped  the stop was hit during the latest session
//   holding  what the strategy holds now, with each stop
// `final` is false while today's session is still trading: Yahoo's latest daily bar is then today's bar so far,
// so the alerts say what happens if the price closes where it is now. Before the open the latest bar is the
// previous close, `final` is true, and `buys` / `sells` are the trades the strategy makes at today's open.
// Big lists come in parts of 100: ask for part=2, 3, ... while `nextPart` is set.
//
// strategy=momentum (the leaderboard, "hold the top-ranked stocks") takes the leaderboard settings instead:
//   moScore=momentum|dip moEvery=month|week|day moN=20 moLook=12 moSkip=1 moBuf=0 moSec=0 moLiq=0 moStop=0 moVol=0 moJoin=1 mkt=0 slipBps=5
// and ranks the whole stock list in one call (no parts). On a rebalance day `rebalance` is true and `sells` / `buys`
// list the trades the strategy makes at that day's close, decided on the previous close, so they are known from the
// open. `holding` is what it owns after them, and `preview` is the ranking as of the latest close.
// Research only: this places no orders.
import { fetchChart, mapLimit } from "../lib/yahoo.js";
import { toDaily, aboveSma200Map } from "../lib/swing/engine.js";
import { configFromQuery } from "../lib/swing/params.js";
import { liveSignals, sessionFinal } from "../lib/swing/live.js";
import { listMembers, runLeaderboard, SYMBOL_RE, RANGE } from "../lib/swing/leaderboard.js";

const PART_SIZE = 100;

export default async function handler(req, res) {
  const q = req.query || {};
  if (q.strategy === "momentum") return leaderboard(q, res);
  const cfg = configFromQuery(q);
  let symbols, universe = null, part = 1, parts = 1;
  try {
    if (q.symbols) {
      symbols = [...new Set(String(q.symbols).split(",").map((s) => s.trim().toUpperCase()).filter((s) => SYMBOL_RE.test(s)))].slice(0, PART_SIZE);
    } else {
      const key = String(q.universe || "sp500").toLowerCase();
      const list = await listMembers(key);
      universe = list.name;
      const all = list.members.map((m) => m.symbol).filter((s) => SYMBOL_RE.test(s));
      parts = Math.max(1, Math.ceil(all.length / PART_SIZE));
      part = Math.min(parts, Math.max(1, parseInt(q.part, 10) || 1));
      symbols = all.slice((part - 1) * PART_SIZE, part * PART_SIZE);
    }
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: String(e?.message || e) });
    return;
  }
  if (!symbols.length) { res.status(400).json({ error: "No valid symbols" }); return; }

  const warnings = [];
  let marketOk = null;
  if (cfg.marketFilter) {
    try { marketOk = aboveSma200Map(toDaily(await fetchChart("SPY", RANGE, "1d"))); }
    catch { warnings.push("The market filter could not load SPY prices, so it was NOT applied."); }
  }
  const results = await mapLimit(symbols, 10, async (symbol) => {
    const bars = toDaily(await fetchChart(symbol, RANGE, "1d"));
    if (bars.length < 260) throw new Error("Not enough price history");
    return liveSignals(symbol, bars, cfg, marketOk);
  });

  const errors = {}, ok = [];
  results.forEach((r, i) => { if (r.ok) ok.push(r.value); else errors[symbols[i]] = String(r.error?.message || r.error); });
  const session = ok.reduce((m, v) => (v.date > m ? v.date : m), "") || null;
  // A stock whose latest bar is older than the rest (halted, or bad data) gets no alert.
  const fresh = ok.filter((v) => v.date === session);
  const alerts = fresh.flatMap((v) => v.alerts);
  const now = Math.floor(Date.now() / 1000);
  const failed = Object.keys(errors).length;
  res.setHeader("Cache-Control", failed > symbols.length / 5 ? "public, s-maxage=60" : "public, s-maxage=600, stale-while-revalidate=1800");
  res.status(failed === symbols.length ? 502 : 200).json({
    strategy: cfg.strategy, universe, part, parts, nextPart: part < parts ? part + 1 : null,
    checked: ok.length, session, final: session ? sessionFinal(session, now) : false,
    buys: alerts.filter((a) => a.kind === "buy" || a.kind === "short"),
    sells: alerts.filter((a) => a.kind === "sell" || a.kind === "cover"),
    stopped: alerts.filter((a) => a.kind === "stopped"),
    holding: fresh.map((v) => v.holding).filter(Boolean),
    config: cfg, warnings, errors, generatedAt: now,
  });
}

// ---------------------------------------------------------------- the leaderboard
async function leaderboard(q, res) {
  try {
    const { failed, listed, ...body } = await runLeaderboard(q);
    res.setHeader("Cache-Control", failed > listed / 10 ? "public, s-maxage=60" : "public, s-maxage=600, stale-while-revalidate=1800");
    res.status(body.checked ? 200 : 502).json(body);
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: String(e?.message || e) });
  }
}
