// The leaderboard ("hold the top-ranked stocks") on current prices. Shared by /api/swing-signals and the
// paper-trading updater (scripts/update-paper-trading.js), so both follow exactly the same rules.
import { fetchChart, mapLimit } from "../yahoo.js";
import { getConstituents, getMembership } from "../constituents.js";
import { getRussell, RUSSELL_KEYS } from "../russell.js";
import { ETF_UNIVERSE } from "../etf-universe.js";
import { toDaily } from "./engine.js";
import { rotationOptsFromQuery } from "./params.js";
import { nyClock } from "./live.js";
import { rotationSignals } from "./rotation-live.js";
import { align } from "../../public/swing-momentum.js";

export const SYMBOL_RE = /^[A-Z0-9.^-]{1,10}$/;
export const RANGE = "2y"; // enough for the 200-day average and the strategy's open trade
const MEMBERSHIP_LISTS = ["sp500", "sp400", "sp600"];

export async function listMembers(key) {
  if (key === "etfs") return { name: "ETFs", members: ETF_UNIVERSE };
  if (RUSSELL_KEYS.includes(key)) { const r = await getRussell(key); return { name: r.index, members: r.members }; }
  const d = await getConstituents(key);
  return { name: d.index, members: d.members };
}

/**
 * q: the request's settings (strategy=momentum's in api/swing-signals.js).
 * asOf: ignore every price after this date (YYYY-MM-DD), to get the signal of an earlier session.
 * fetchBars: how to fetch one symbol's daily chart (the updater adds retries).
 * Returns the API's response body plus { listed, failed }: how many stocks were asked for and how many failed.
 */
export async function runLeaderboard(q, { asOf = null, fetchBars = (s) => fetchChart(s, RANGE, "1d") } = {}) {
  const o = rotationOptsFromQuery(q);
  const key = String(q.universe || "sp500").toLowerCase();
  const daily = async (symbol) => {
    const bars = toDaily(await fetchBars(symbol));
    return asOf ? bars.filter((b) => b.date <= asOf) : bars;
  };
  let members, former = [], name;
  if (MEMBERSHIP_LISTS.includes(key)) { const m = await getMembership(key); members = m.members; former = m.former || []; name = m.index; }
  else { const l = await listMembers(key); members = l.members; name = l.name; }

  const spyBars = await daily("SPY");
  const dates = spyBars.map((b) => b.date);
  const start = dates[0];
  // Former members only matter if they left during the window (the strategy may have held them).
  const recentFormer = o.join ? former.filter((f) => f.removed && f.removed >= start) : [];
  const list = [...members, ...recentFormer].filter((m) => SYMBOL_RE.test(m.symbol));
  const results = await mapLimit(list.map((m) => m.symbol), 12, async (symbol) => {
    const bars = await daily(symbol);
    if (!bars.length) throw new Error("No prices");
    const from = bars.map((b) => b.date);
    const closes = align(from, bars.map((b) => b.c), dates);
    let dv = null;
    if (o.liquidTop > 0) {
      const at = new Map(dates.map((d, i) => [d, i]));
      const raw = new Array(dates.length).fill(0);
      for (const b of bars) { const i = at.get(b.date); if (i != null) raw[i] = (b.c * (b.v || 0)) / 1e6; }
      dv = new Array(dates.length).fill(null);
      let sum = 0;
      for (let i = 0; i < raw.length; i++) { sum += raw[i]; if (i >= 60) sum -= raw[i - 60]; if (i >= 59) dv[i] = sum / 60; }
    }
    return { closes, dv };
  });
  const closes = new Map(), dvol = new Map(), errors = {};
  results.forEach((r, i) => {
    const sym = list[i].symbol;
    if (!r.ok) { errors[sym] = String(r.error?.message || r.error); return; }
    closes.set(sym, r.value.closes);
    if (r.value.dv) dvol.set(sym, r.value.dv);
  });
  const opts = {
    ...o,
    joined: o.join ? new Map(list.filter((m) => m.added).map((m) => [m.symbol, m.added])) : null,
    removed: o.join ? new Map(recentFormer.map((m) => [m.symbol, m.removed])) : null,
    exclude: !o.join && former.length ? new Set(former.map((f) => f.symbol)) : null,
    sectors: new Map(list.map((m) => [m.symbol, m.sector || ""])),
    dvol: o.liquidTop > 0 ? dvol : null,
  };
  const sig = rotationSignals(dates, closes, spyBars.map((b) => b.c), opts);
  const now = Math.floor(Date.now() / 1000);
  return {
    strategy: "momentum", universe: name, checked: closes.size, ...sig,
    // The trades fill at the session's close, but they were decided on the previous close, so they are settled as soon as
    // the session has opened. `today` (New York) tells a check whether `session` is today or an earlier day.
    today: nyClock(now).date,
    settings: o, errors, generatedAt: now,
    listed: list.length, failed: Object.keys(errors).length,
  };
}
