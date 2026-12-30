// Adds every finished trading day since the last saved one to data/paper-trading.json. Right after a close, before the
// official closes are out, the day goes to data/paper-trading-preliminary.json instead.
// Run by .github/workflows/paper-trading.yml, or by hand: node scripts/update-paper-trading.js [--dry-run]
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fetchChart } from "../lib/yahoo.js";
import { getConstituents } from "../lib/constituents.js";
import { runLeaderboard, RANGE } from "../lib/swing/leaderboard.js";
import { CLARK_QUERY, lastDay } from "../lib/paper/engine.js";
import { update } from "../lib/paper/update.js";
import { screen, reprice, analystDataFits } from "../lib/paper/screen.js";
import { withLastTrade } from "../lib/paper/prices.js";

const FILE = new URL("../data/paper-trading.json", import.meta.url);
const PRELIMINARY = new URL("../data/paper-trading-preliminary.json", import.meta.url);
const dry = process.argv.includes("--dry-run");

/** Yahoo now and then refuses a request; try again before giving up. */
async function patiently(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (e.final || i >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
    }
  }
}

/** The preliminary figures of the day that just ended, or null. */
const readPreliminary = () => (existsSync(PRELIMINARY) ? JSON.parse(readFileSync(PRELIMINARY, "utf8")) : null);
const write = (file, data) => { if (!dry) writeFileSync(file, JSON.stringify(data, null, 1) + "\n"); };

const now = Math.floor(Date.now() / 1000);
const preliminary = readPreliminary();
try {
  await update(JSON.parse(readFileSync(FILE, "utf8")), {
    now, preliminary,
    getChart: (s) => patiently(() => fetchChart(s, "6mo", "1d")),
    getSignal: (asOf, early) => runLeaderboard(CLARK_QUERY, {
      asOf, fetchBars: async (s) => { const c = await patiently(() => fetchChart(s, RANGE, "1d")); return early ? withLastTrade(c, now) : c; },
    }),
    getSectors: async () => new Map((await getConstituents("sp500")).members.map((m) => [m.symbol, m.sector])),
    getCandidates: async (date, early) => {
      // Buy from the list drawn up at the close, so ratings that changed overnight don't matter.
      if (!early && preliminary?.candidates && lastDay(preliminary.state).date === date) return reprice(preliminary.candidates, date, now, patiently);
      return analystDataFits(date, now) ? screen(date, now, patiently, early) : null;
    },
    save: (state) => {
      write(FILE, state);
      if (!dry && preliminary && lastDay(preliminary.state).date <= lastDay(state).date) rmSync(PRELIMINARY, { force: true });
    },
    savePreliminary: (result) => write(PRELIMINARY, result),
    log: console.log,
  });
} catch (e) {
  console.log(`::error title=Paper trading update failed::${e.message}`);
  process.exitCode = 1;
}
