// Hearts and tier lists → a popularity snapshot in data/data.json (the nightly crawl runs this after capturing).
// Reads the public views vote_counts and tier_scores, the same ones the Fonts tab reads live, and writes on each font:
//   pop: { v: hearts, tn: tier-list rankings, tt: their total (S=5 … D=1) }   (fields left out when 0)
// and, from the view click_counts (supabase/clicks.sql, last 90 days), on fonts and foundries alike:
//   clk: { l: looks (opened in the viewer), v: visits (clicked out to its site), c: added to compare }   (fields left out when 0)
// Why: the page can then show "Most popular" in its final order from the first paint. Without it, the order
// changed twice while the live counts arrived, and phones downloaded the first pictures twice.
// The live counts still load on the page; they update the heart numbers and count from the next re-sort.
// Supabase unreachable: data.json is left as it is. clicks.sql not run yet: only the clicks are skipped.
//   node crawler/pop-scores.mjs            (SUPABASE_URL / SUPABASE_ANON_KEY optional: defaults to the site's public key)
import { loadData, saveData, forSave } from "./lib/store.mjs";

const SUPA = (process.env.SUPABASE_URL || "https://lulglxebjchreghaexjd.supabase.co").replace(/\/$/, "");
// the public anon key from site/index.html: it can only read the public views
const KEY = process.env.SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx1bGdseGViamNocmVnaGFleGpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU0MjMzNTgsImV4cCI6MjExMDk5OTM1OH0.G7g865fMppnvLe9khxq96f67obFMWCdNqHc8jmFX4w4";
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function fetchAll(view, select, order = "font_id") {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${SUPA}/rest/v1/${view}?select=${select}&order=${order}`, {
      headers: { apikey: KEY, Authorization: "Bearer " + KEY, Range: `${from}-${from + 999}` }, signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw new Error(`${view}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    const page = await r.json(); rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

/** Turns vote_counts and tier_scores rows into { fontId: { v, tn, tt } } (exported for tests). */
export function buildPop(votes, tiers) {
  const out = {};
  const at = id => (out[id] ||= {});
  for (const x of votes) { const v = +x.n || 0; if (x.font_id && v > 0) at(x.font_id).v = v; }
  for (const x of tiers) { const tn = +x.n || 0, tt = +x.total || 0; if (x.font_id && tn > 0) Object.assign(at(x.font_id), { tn, tt }); }
  return out;
}

/** Turns click_counts rows into { item: { l, v } } (exported for tests). Items are font ids and "foundry:<id>". */
export function buildClicks(rows) {
  const out = {};
  for (const x of rows) {
    const l = +x.looks || 0, v = +x.visits || 0, c = +x.compares || 0;
    if (x.item && (l > 0 || v > 0 || c > 0)) out[x.item] = { ...(l ? { l } : {}), ...(v ? { v } : {}), ...(c ? { c } : {}) };
  }
  return out;
}

async function fetchClicks() {
  try { return buildClicks(await fetchAll("click_counts", "item,looks,visits,compares", "item")); }
  catch (e) { log("click counts: skipped,", /HTTP 404/.test(e.message) ? "the click_counts view doesn't exist yet (run supabase/clicks.sql)" : e.message); return null; }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let votes, tiers;
  try { [votes, tiers] = await Promise.all([fetchAll("vote_counts", "font_id,n"), fetchAll("tier_scores", "font_id,n,total")]); }
  catch (e) { log("popularity snapshot: skipped,", e.message); process.exit(0); }   // never fail the nightly run over this
  const pop = buildPop(votes, tiers);
  const clicks = await fetchClicks();
  const data = loadData();
  let set = 0, cleared = 0;
  for (const f of data.fonts) {
    if (pop[f.id]) { f.pop = pop[f.id]; set++; }
    else if (f.pop) { delete f.pop; cleared++; }
  }
  if (clicks) {
    let n = 0;
    for (const f of data.fonts) { if (clicks[f.id]) { f.clk = clicks[f.id]; n++; } else delete f.clk; }
    for (const f of data.foundries) { const c = clicks["foundry:" + f.id]; if (c) { f.clk = c; n++; } else delete f.clk; }
    log(`click counts: ${n} fonts and foundries clicked in the last 90 days`);
  }
  saveData(forSave(data));
  log(`popularity snapshot: ${set} fonts with hearts or tier rankings${cleared ? `, ${cleared} cleared` : ""}`);
}
