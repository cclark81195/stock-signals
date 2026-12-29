import { test } from "node:test";
import assert from "node:assert/strict";
import { screenerRow } from "../lib/screener.js";

test("screener row combines quote and analyst figures", () => {
  const r = screenerRow(
    { regularMarketPrice: 100, fiftyTwoWeekHigh: 125, marketCap: 5e9 },
    {
      financialData: { targetMeanPrice: { raw: 120 }, recommendationKey: "strong_buy", numberOfAnalystOpinions: { raw: 12 } },
      recommendationTrend: { trend: [{ period: "0m", strongBuy: 5, buy: 4, hold: 3, sell: 0, strongSell: 0 }] },
      summaryDetail: { dividendYield: { raw: 0.025 } },
    },
  );
  assert.equal(r.target, 120);
  assert.ok(Math.abs(r.upside - 20) < 1e-9);
  assert.equal(r.rating, "Buy");
  assert.deepEqual([r.buy, r.hold, r.sell], [9, 3, 0]);
  assert.equal(r.buyPct, 75);
  assert.equal(r.holdPct, 25);
  assert.equal(r.divYield, 2.5);
  assert.ok(Math.abs(r.fromHigh + 20) < 1e-9);
});

test("missing analyst data stays blank rather than zero", () => {
  const r = screenerRow({ regularMarketPrice: 50 }, null);
  assert.equal(r.price, 50);
  for (const k of ["target", "upside", "rating", "analysts", "buy", "hold", "sell", "buyPct", "divYield"]) assert.equal(r[k], null, k);
  const none = screenerRow({}, { recommendationTrend: { trend: [{ period: "0m", strongBuy: 0, buy: 0, hold: 0, sell: 0, strongSell: 0 }] }, financialData: { recommendationKey: "none" } });
  assert.equal(none.buy, null);
  assert.equal(none.rating, null);
});

test("underperform and sell are both counted as sell", () => {
  const r = screenerRow({}, {
    financialData: { recommendationKey: "underperform" },
    recommendationTrend: { trend: [{ period: "0m", strongBuy: 0, buy: 1, hold: 1, sell: 3, strongSell: 5 }] },
  });
  assert.equal(r.rating, "Sell");
  assert.equal(r.sell, 8);
  assert.equal(r.sellPct, 80);
});
