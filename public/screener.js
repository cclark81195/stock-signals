// S&P 500 screener: every member with Yahoo figures, sortable and filterable by any column.
const BATCH = 40, PARALLEL = 2;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const fixed = (d) => (v) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (v) => "$" + fixed(2)(v);
const signed = (v) => (v > 0 ? "+" : "") + v.toFixed(1) + "%";
const big = (v) => (v >= 1e12 ? (v / 1e12).toFixed(2) + "T" : v >= 1e9 ? (v / 1e9).toFixed(1) + "B" : v >= 1e6 ? (v / 1e6).toFixed(1) + "M" : fixed(0)(v));
const count = fixed(0);
const RATINGS = ["Strong Buy", "Buy", "Hold", "Underperform", "Sell"];

// type: "text" searches, "choice" picks from a list, "num" takes a min and max.
// scale: what one unit typed into a filter is worth (market cap is typed in billions).
const COLS = [
  { key: "symbol", label: "Symbol", type: "text" },
  { key: "company", label: "Company", type: "text" },
  { key: "sector", label: "Sector", type: "choice" },
  { key: "price", label: "Price", type: "num", fmt: money, unit: "$" },
  { key: "dayPct", label: "Day", type: "num", fmt: signed, unit: "%", tone: true },
  { key: "target", label: "1y Target Est", type: "num", fmt: money, unit: "$" },
  { key: "upside", label: "Upside", type: "num", fmt: signed, unit: "%", tone: true, title: "How far the 1-year target is above or below the price" },
  { key: "rating", label: "Recommendation", type: "choice", order: RATINGS },
  { key: "ratingScore", label: "Rating score", type: "num", fmt: fixed(2), title: "Average analyst rating: 1 = strong buy, 5 = sell" },
  { key: "analysts", label: "# Analysts", type: "num", fmt: count },
  { key: "strongBuy", label: "Strong buy", type: "num", fmt: count },
  { key: "buy", label: "Buy", type: "num", fmt: count },
  { key: "hold", label: "Hold", type: "num", fmt: count },
  { key: "sell", label: "Sell", type: "num", fmt: count },
  { key: "strongSell", label: "Strong sell", type: "num", fmt: count },
  { key: "targetLow", label: "Target low", type: "num", fmt: money, unit: "$" },
  { key: "targetHigh", label: "Target high", type: "num", fmt: money, unit: "$" },
  { key: "marketCap", label: "Market cap", type: "num", fmt: big, unit: "$B", scale: 1e9 },
  { key: "pe", label: "P/E", type: "num", fmt: fixed(1) },
  { key: "forwardPE", label: "Forward P/E", type: "num", fmt: fixed(1) },
  { key: "eps", label: "EPS", type: "num", fmt: money, unit: "$" },
  { key: "priceToBook", label: "Price / book", type: "num", fmt: fixed(2) },
  { key: "divYield", label: "Div yield", type: "num", fmt: (v) => v.toFixed(2) + "%", unit: "%" },
  { key: "beta", label: "Beta", type: "num", fmt: fixed(2) },
  { key: "low52", label: "52w low", type: "num", fmt: money, unit: "$" },
  { key: "high52", label: "52w high", type: "num", fmt: money, unit: "$" },
  { key: "fromHigh", label: "From 52w high", type: "num", fmt: signed, unit: "%", tone: true },
  { key: "change52", label: "52w change", type: "num", fmt: signed, unit: "%", tone: true },
  { key: "avg50", label: "50-day avg", type: "num", fmt: money, unit: "$" },
  { key: "avg200", label: "200-day avg", type: "num", fmt: money, unit: "$" },
  { key: "volume", label: "Volume", type: "num", fmt: big, unit: "M", scale: 1e6 },
  { key: "avgVolume", label: "Avg volume (3M)", type: "num", fmt: big, unit: "M", scale: 1e6 },
];

const state = { members: [], data: new Map(), filters: {}, search: "", sort: "marketCap", dir: -1, failed: [], loading: false, at: null };
try {
  const saved = JSON.parse(localStorage.getItem("screener") || "{}");
  if (saved.filters) state.filters = saved.filters;
  if (COLS.some((c) => c.key === saved.sort)) { state.sort = saved.sort; state.dir = saved.dir === 1 ? 1 : -1; }
} catch { /* ignore */ }
const save = () => { try { localStorage.setItem("screener", JSON.stringify({ filters: state.filters, sort: state.sort, dir: state.dir })); } catch { /* ignore */ } };

const allRows = () => state.members.map((m) => ({ ...state.data.get(m.symbol), symbol: m.symbol, company: m.company, sector: m.sector }));

function matches(row) {
  if (state.search && !`${row.symbol} ${row.company}`.toLowerCase().includes(state.search)) return false;
  for (const c of COLS) {
    const f = state.filters[c.key];
    if (!f) continue;
    const v = row[c.key];
    if (c.type === "text") { if (!String(v).toLowerCase().includes(f.toLowerCase())) return false; }
    else if (c.type === "choice") { if (v !== f) return false; }
    else {
      const scale = c.scale || 1;
      // a stock with no figure can't satisfy a range on it
      if (v == null) return false;
      if (f.min !== undefined && v < f.min * scale) return false;
      if (f.max !== undefined && v > f.max * scale) return false;
    }
  }
  return true;
}

function sorted(rows) {
  const col = COLS.find((c) => c.key === state.sort);
  const value = (r) => (col.order ? (r[col.key] == null ? null : col.order.indexOf(r[col.key])) : r[col.key]);
  return rows.sort((a, b) => {
    const x = value(a), y = value(b);
    if (x == null || y == null) return (x == null) - (y == null);   // blanks always last
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * state.dir || a.symbol.localeCompare(b.symbol);
  });
}

function cell(c, row) {
  const v = row[c.key];
  if (c.key === "symbol") return `<td><a href="/#sp500/${esc(v)}" title="Open in the Index Scanner"><strong>${esc(v)}</strong></a></td>`;
  if (c.key === "company") return `<td class="sc-co" title="${esc(v)}">${esc(v)}</td>`;
  if (v == null || v === "") return `<td class="${c.type === "num" ? "num " : ""}sc-none">-</td>`;
  if (c.key === "rating") return `<td><span class="sc-rating r${RATINGS.indexOf(v)}">${esc(v)}</span></td>`;
  if (c.type !== "num") return `<td>${esc(v)}</td>`;
  return `<td class="num${c.tone ? (v > 0 ? " pos" : v < 0 ? " neg" : "") : ""}">${c.fmt(v)}</td>`;
}

function render() {
  $("head").innerHTML = COLS.map((c) => `<th class="sortable${c.type === "num" ? " num" : ""}"${c.title ? ` title="${esc(c.title)}"` : ""}${c.key === state.sort ? ` data-dir="${state.dir > 0 ? "asc" : "desc"}" aria-sort="${state.dir > 0 ? "ascending" : "descending"}"` : ""}><button type="button" data-sort="${c.key}">${esc(c.label)}</button></th>`).join("");
  const rows = sorted(allRows().filter(matches));
  $("rows").innerHTML = rows.map((r) => `<tr>${COLS.map((c) => cell(c, r)).join("")}</tr>`).join("")
    || (state.members.length ? `<tr><td colspan="${COLS.length}" class="sc-empty">No stocks match these filters.</td></tr>` : "");
  const active = Object.keys(state.filters).length;
  $("toggle-filters").textContent = active ? `Filters (${active})` : "Filters";
  $("reset").hidden = !active && !state.search;
  if (!state.loading && state.members.length) {
    const n = state.failed.length;
    $("status").textContent = `Showing ${rows.length} of ${state.members.length} stocks.` + (n ? ` ${n} could not be loaded.` : "");
  }
}

function buildFilters() {
  const options = (c) => (c.order || [...new Set(state.members.map((m) => m[c.key]).filter(Boolean))].sort());
  $("filters").innerHTML = COLS.map((c) => {
    const f = state.filters[c.key];
    const name = esc(c.label) + (c.unit ? ` <span class="hint">(${c.unit})</span>` : "");
    if (c.type === "text") return `<label>${name}<input type="search" data-key="${c.key}" value="${esc(f || "")}" placeholder="Contains..." /></label>`;
    if (c.type === "choice") return `<label>${name}<select data-key="${c.key}"><option value="">Any</option>${options(c).map((o) => `<option${o === f ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`;
    return `<fieldset><legend>${name}</legend>${["min", "max"].map((b) => `<input type="number" step="any" inputmode="decimal" data-key="${c.key}" data-bound="${b}" placeholder="${b === "min" ? "Min" : "Max"}" aria-label="${esc(c.label)} ${b === "min" ? "minimum" : "maximum"}" value="${f?.[b] ?? ""}" />`).join("")}</fieldset>`;
  }).join("");
}

let timer = 0;
const later = () => { clearTimeout(timer); timer = setTimeout(render, 150); };
$("filters").addEventListener("input", (e) => {
  const { key, bound } = e.target.dataset;
  if (!key) return;
  const v = e.target.value.trim();
  if (bound) {
    const range = { ...state.filters[key] };
    if (v === "" || !Number.isFinite(Number(v))) delete range[bound]; else range[bound] = Number(v);
    if (Object.keys(range).length) state.filters[key] = range; else delete state.filters[key];
  } else if (v) state.filters[key] = v; else delete state.filters[key];
  save(); later();
});
$("filters").addEventListener("submit", (e) => e.preventDefault());
$("search").addEventListener("input", (e) => { state.search = e.target.value.trim().toLowerCase(); later(); });
$("toggle-filters").addEventListener("click", () => {
  const open = $("filters").hidden;
  $("filters").hidden = !open;
  $("toggle-filters").setAttribute("aria-expanded", String(open));
});
$("reset").addEventListener("click", () => { state.filters = {}; state.search = ""; $("search").value = ""; buildFilters(); save(); render(); });
$("head").addEventListener("click", (e) => {
  const key = e.target.closest("[data-sort]")?.dataset.sort;
  if (!key) return;
  if (state.sort === key) state.dir = -state.dir;
  else { state.sort = key; state.dir = COLS.find((c) => c.key === key).type === "num" ? -1 : 1; }
  save(); render();
});

$("csv").addEventListener("click", () => {
  const q = (v) => {
    let s = v == null ? "" : String(typeof v === "number" ? Math.round(v * 10000) / 10000 : v);
    if (typeof v === "string" && /^[=+\-@]/.test(s)) s = "'" + s;   // keep spreadsheets from reading text as a formula
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [COLS.map((c) => q(c.label)).join(","), ...sorted(allRows().filter(matches)).map((r) => COLS.map((c) => q(r[c.key])).join(","))];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `sp500-screener-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

async function getJSON(url) {
  const r = await fetch(url);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

async function load(symbols) {
  state.loading = true; state.failed = [];
  $("retry").hidden = true; $("progress").hidden = false; $("status").className = "status";
  const queue = [];
  for (let i = 0; i < symbols.length; i += BATCH) queue.push(symbols.slice(i, i + BATCH));
  let done = 0, lastErr = "";
  const progress = () => { $("progress-bar").style.width = `${(done / symbols.length) * 100}%`; $("status").textContent = `Loading Yahoo data: ${done} of ${symbols.length} stocks...`; };
  progress();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    let batch;
    while ((batch = queue.shift())) {
      try {
        const res = await getJSON(`/api/quotes?view=screener&symbols=${encodeURIComponent(batch.join(","))}`);
        for (const [s, row] of Object.entries(res.rows || {})) state.data.set(s, row);
        state.failed.push(...Object.keys(res.errors || {}));
        // the oldest batch decides how fresh the table is
        if (res.generatedAt) state.at = state.at ? Math.min(state.at, res.generatedAt) : res.generatedAt;
      } catch (e) {
        lastErr = e.message || String(e);
        state.failed.push(...batch);
      }
      done += batch.length;
      progress(); render();
    }
  }));
  state.loading = false;
  $("progress").hidden = true;
  $("retry").hidden = !state.failed.length;
  $("last-updated").textContent = state.at ? `Data as of ${new Date(state.at * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "No data loaded";
  render();
  if (!state.data.size && lastErr) { $("status").className = "status error"; $("status").textContent = `Could not load Yahoo data: ${lastErr}`; }
}

$("retry").addEventListener("click", () => load([...state.failed]));

(async function start() {
  $("status").textContent = "Loading the S&P 500 list...";
  try {
    state.members = (await getJSON("/api/constituents?index=sp500")).members;
  } catch (e) {
    $("status").className = "status error";
    $("status").textContent = `Could not load the S&P 500 list (${e.message}). Reload the page to try again.`;
    $("last-updated").textContent = "No data loaded";
    return;
  }
  buildFilters(); render();
  await load(state.members.map((m) => m.symbol));
})();
