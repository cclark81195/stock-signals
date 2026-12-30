# Index Signal Scanner

A website that lets you pick the **Dow 30**, **S&P 500** or **Nasdaq-100**, browse every stock with its price, recent performance and **P/E ratio**, and see a **BUY / SELL / HOLD** verdict based strictly on ten technical indicators. Tap any stock for its trend chart (1D, 1W, 1M, 3M, 1Y, 5Y), its P/E next to its sector's average P/E, and a breakdown of how each indicator voted. Tap an indicator to see its own chart for that stock.

It runs on **Vercel** (free) and needs no installs, no API keys and no coding.

---

**S&P 500 Screener** (`/screener.html`): every member with Yahoo Finance figures, the 1-year analyst target and analyst recommendations, sortable and filterable by any column.

---

## Get a shareable link (about 10 minutes, all in your web browser)

### Part 1 - Put the files on GitHub
1. Unzip `stock-signals-web.zip` on your computer.
2. Go to **github.com** and sign up for a free account (or sign in).
3. Click the **+** in the top-right corner, then **New repository**.
4. Name it `stock-signals`, leave everything else as is, and click **Create repository**.
5. On the next page, click the link **"uploading an existing file"**.
6. Open the unzipped `stock-signals-web` folder, select **everything inside it** (the `api`, `lib` and `public` folders plus the loose files), and drag it all onto the GitHub page.
7. Wait until the file list finishes loading, then click **Commit changes**.
8. Check that the repository now shows the folders `api`, `lib`, `public` and the files `package.json`, `vercel.json` and `README.md` at the top level. (If you instead see a single `stock-signals-web` folder, you dragged the folder itself; that's fine, just remember it for step 13.)

### Part 2 - Publish it on Vercel
9. Go to **vercel.com** and click **Sign Up**. Choose the free **Hobby** plan and **Continue with GitHub**.
10. Allow Vercel to access your GitHub account when asked.
11. On your Vercel dashboard, click **Add New...** then **Project**.
12. Find `stock-signals` in the list and click **Import**. (If it isn't listed, click **Adjust GitHub App Permissions** and give Vercel access to that repository.)
13. Leave **Framework Preset** as **Other**. Only if you saw a `stock-signals-web` folder in step 8: click **Edit** next to **Root Directory** and choose that folder.
14. Click **Deploy** and wait about a minute for the confetti.
15. Click **Continue to Dashboard**. Your link is shown under **Domains**, e.g. `stock-signals-yourname.vercel.app`.

That's your link. The site asks for a password: in Vercel, under **Settings → Environment Variables**, set `SITE_PASSWORD` (and `ALERT_KEY` for scheduled alerts, which add `&key=...` to the `/api/swing-signals` address), then redeploy. Without `SITE_PASSWORD` the site stays locked.

**Link straight to a stock:** the address updates as you click, e.g. `.../#sp500/NVDA` (or `#dow/...`, `#nasdaq100/...`), so you can copy it and send someone a specific stock.

**Add it to your phone's home screen:** open the link in Safari (iPhone) or Chrome (Android), tap Share or the menu, then **Add to Home Screen**. It opens like an app.

---

## Making changes later
Edit or re-upload files in your GitHub repository (**Add file > Upload files** replaces files with the same name). Vercel notices the change and republishes the site within a minute or two, at the same link.

**Changing the indicator rules:** all the numbers (RSI 30/70, the +6/-6 thresholds, etc.) are in the `SETTINGS` block at the top of `lib/indicators.js`. On GitHub, open that file, click the pencil icon, edit the numbers, then **Commit changes**.

**Renaming your link:** in Vercel, open the project, go to **Settings > Domains**, and edit the `.vercel.app` name (or connect a domain you own).

---

## How the verdict works

Each indicator looks at the latest **daily** data and votes **+1 (buy)**, **-1 (sell)** or **0 (neutral)**:

| Indicator | Buy vote | Sell vote |
|---|---|---|
| RSI (14) | below 30 (oversold) | above 70 (overbought) |
| MACD (12, 26, 9) | MACD line above its signal line | MACD line below its signal line |
| 50-day vs 200-day moving average | 50-day above 200-day (uptrend) | 50-day below 200-day (downtrend) |
| Bollinger Bands (20, 2 std dev) | price in the bottom 20% of the bands or below | price in the top 20% or above |
| Stochastic (14, 3) | %K below 20 | %K above 80 |
| ADX (14) with +DI / -DI | ADX above 25 and +DI above -DI (strong uptrend) | ADX above 25 and -DI above +DI (strong downtrend); below 25 it stays neutral |
| CCI (20) | below -100 (stretched low) | above +100 (stretched high) |
| Money Flow Index (14) | below 20 (oversold on heavy selling) | above 80 (overbought on heavy buying) |
| On-Balance Volume | above its 20-day average (volume flowing in) | below its 20-day average (volume flowing out) |
| Rate of Change (12) | price higher than 12 sessions ago | price lower than 12 sessions ago |

Tap any indicator on a stock's page for a chart of that indicator over the last six months (with the buy and sell zones shaded and today marked), a plain-English explanation and an example.

Votes are added up: **+6 or more = BUY**, **-6 or less = SELL**, anything else = **HOLD**. Expect HOLD most of the time: five indicators follow the trend and five look for overbought/oversold conditions, so they often disagree.

## P/E ratios
- **P/E (TTM):** share price divided by the last 12 months of earnings per share. It's blank for companies that lost money.
- **Forward P/E:** the same, using analysts' estimate of the next 12 months' earnings.
- **Sector average P/E:** the plain average P/E of every profitable S&P 500 company in the same sector. The S&P 500 is used as the yardstick for every index, so a Dow or Nasdaq-100 stock is compared against a full sector rather than a handful of companies. It's refreshed every 6 hours.

The list shows each stock's P/E next to its sector's average (on phones, swipe the list sideways to see all columns).

P/E is shown for context only; it doesn't change the BUY / SELL / HOLD verdict.

---

## Good to know
- **Data:** prices come from Yahoo Finance, fetched by the site's own server functions, so no API key is needed. They're usually delayed about 15 minutes.
- **Caching:** results are cached for 15 minutes (charts for 5), so everyone who visits in that window shares one set of Yahoo requests. That keeps the site fast and makes it unlikely Yahoo will throttle it.
- **Cost:** Vercel's Hobby plan is free for personal, non-commercial use. If you ever want to charge for access, you'd move to their Pro plan.
- **If prices stop loading:** Yahoo is either limiting requests (wait a few minutes) or has changed something on its side. The fix is usually a small update to `lib/yahoo.js`.

## Day Trade engine (no page)
The Day Trade Lab page was removed. Its engine in `lib/daytrade/` and `api/daytrade.js` is kept; the Swing Lab shares parts of it. See `docs/DAYTRADE.md`.

## Options
`/options.html` has two tabs. **Guide** explains options from the basics to multi-leg strategies, with a payoff picture for each. **Analyzer** takes up to eight tickers, pulls their option chains from Yahoo, compares implied with realized volatility, and suggests trades from its own outlook score (`lib/options/outlook.js`, separate from the scanner's indicators) (rules in `lib/options/engine.js`). Each idea, and any contract in the chain, has a break-even analysis: cost to open, the move needed, price targets and a profit / loss forecast (`public/options-breakeven.js`). `api/options` serves it. The rules are not backtested and no orders are placed.

The **Top 10** tab screens the S&P 500, checks option chains for up to 60 candidates and ranks the best-matching ideas with reasons (`api/options-top`, `public/options-rank.js`).

## Paper Trading
`/paper.html` tracks two pretend-money strategies against SPY. The history is in `data/paper-trading.json`.
- **Daily update:** the GitHub Action `Paper trading update` runs `scripts/update-paper-trading.js` and commits the result, which republishes the site. To run it by hand: **Actions > Paper trading update > Run workflow**. Missed days are caught up on the next run.
- **Preliminary, then official:** the 21:30 UTC run saves the day at its last trades in `data/paper-trading-preliminary.json`, marked Preliminary on the page. Yahoo publishes official closes overnight, so the 10:17 UTC run (retry at 12:17) works the day out again from the settled history and replaces it. A trade can change if a price was within cents of a target or stop.
- **If it fails:** a needed closing price was missing, not official yet, or looked restated, so that day was not saved. It retries on the next run. A stock that was renamed, acquired or delisted keeps failing until its entry in the data file is corrected by hand.
- **Rules:** `lib/paper/engine.js`. The Clark Strategy uses the same leaderboard code as `api/swing-signals` (`lib/swing/leaderboard.js`). The Youssi Strategy fills a free slot from `lib/paper/screen.js`, which ranks US companies on Yahoo's analyst data. That data is only ever current, so it is read right after the close and reused the next morning; a slot can be filled only for the latest trading day; otherwise it stays in cash until the next update.
- **Refresh prices** calls `/api/quotes?view=paper-live` (cached 60 seconds) and never changes the history.

## Project layout
- `public/` - the website itself (`index.html`, `styles.css`, `app.js`, `nav.js` for the shared menu; shared lab styles: `daytrade.css`)
- `api/` - server functions: `constituents` (index members), `quotes` (prices, P/E + verdicts), `chart` (trend chart data), `indicator-history` (the line behind each indicator's chart), `strategy` (per-stock plain-English strategy, headlines and next earnings date), `sector-pe` (sector average P/E), `daytrade` (Day Trade Lab setups, backtest and the S&P 500 scan), `daytrade-symbols` (the Day Trade Lab symbol picker: SPY, S&P 500, top 5 crypto), `swing` (Swing Lab daily-price backtest), `swing-signals` (live buy / sell alerts for one Swing Lab strategy from the latest prices, including the leaderboard's monthly rebalance)
- `lib/` - shared code: indicator math, Yahoo fetching, index member lists; `lib/daytrade/` holds the day-trading engine, `lib/swing/` the daily-price swing engine
- `test/` - engine tests (`npm test`)

*Signals are mechanical rules applied to past prices, not predictions, and nothing in this site is financial advice.*
