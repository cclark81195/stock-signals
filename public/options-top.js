// "Top 10" tab: screens the S&P 500, checks option chains for the strongest
// candidates and shows the best-matching ideas with the reasoning for each.
export async function scanTop({ maxRisk, shortlist, pickTop, progress }) {
  const get = async (qs) => {
    const r = await fetch(`/api/options-top?${qs}`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
    return j;
  };
  const rows = [];
  let parts = 1, total = 0, skipped = 0;
  for (let part = 1; part <= parts; part++) {
    progress(`Screening the S&P 500: part ${part}${parts > 1 ? ` of ${parts}` : ""}...`);
    const j = await get(`part=${part}`);
    parts = j.parts; total = j.total; skipped += j.failed;
    rows.push(...j.rows);
  }
  const list = shortlist(rows);
  const sector = Object.fromEntries(rows.map((r) => [r.symbol.replace(".", "-"), r.sector]));
  const picks = [];
  let checked = 0, errors = 0;
  for (let i = 0; i < list.length; i += 5) {
    progress(`Checking option prices: ${i} of ${list.length} candidates...`);
    const batch = list.slice(i, i + 5).map((r) => r.symbol);
    const p = new URLSearchParams({ symbols: batch.join(",") });
    if (maxRisk > 0) p.set("maxRisk", maxRisk);
    try {
      const j = await get(p);
      checked += j.checked; errors += j.failed.length;
      picks.push(...j.picks.map((x) => ({ ...x, sector: sector[x.symbol] || "Other" })));
    } catch { errors += batch.length; }
  }
  return { picks: pickTop(picks), qualified: picks.length, screened: rows.length, total, skipped, checked, errors };
}
