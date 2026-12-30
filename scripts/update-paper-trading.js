// Adds every finished trading day since the last saved one to data/paper-trading.json.
// Run by .github/workflows/paper-trading.yml, or by hand: node scripts/update-paper-trading.js [--dry-run]
import { readFileSync, writeFileSync } from "node:fs";
import { fetchChart } from "../lib/yahoo.js";
import { getConstituents } from "../lib/constituents.js";
import { runLeaderboard, RANGE } from "../lib/swing/leaderboard.js";
import { CLARK_QUERY } from "../lib/paper/engine.js";
import { update } from "../lib/paper/update.js";
import { screen, analystDataFits } from "../lib/paper/screen.js";

const FILE = new URL("../data/paper-trading.json", import.meta.url);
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

const now = Math.floor(Date.now() / 1000);
try {
  await update(JSON.parse(readFileSync(FILE, "utf8")), {
    now,
    getChart: (s) => patiently(() => fetchChart(s, "6mo", "1d")),
    getSignal: (asOf) => runLeaderboard(CLARK_QUERY, { asOf, fetchBars: (s) => patiently(() => fetchChart(s, RANGE, "1d")) }),
    getSectors: async () => new Map((await getConstituents("sp500")).members.map((m) => [m.symbol, m.sector])),
    getCandidates: async (date) => (analystDataFits(date, now) ? screen(date, now, patiently) : null),
    save: (state) => { if (!dry) writeFileSync(FILE, JSON.stringify(state, null, 1) + "\n"); },
    log: console.log,
  });
} catch (e) {
  console.log(`::error title=Paper trading update failed::${e.message}`);
  process.exitCode = 1;
}
