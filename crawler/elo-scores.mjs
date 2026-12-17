// Head-to-head votes → per-font ratings in data/data.json (the nightly crawl runs this after capturing).
// Reads the public view font_elo (supabase/elo.sql): each font's Elo rating and how many matches it has played in
// Last Font Standing and Blind Taste Test. Writes on each font with at least MIN_MATCHES matches:
//   elo: { r: rating (1500 = average), n: matches played }
// The Fonts tab's "Most popular" order reads it (popScore in site/index.html). Fonts with fewer matches get no
// field: a handful of votes says too little to move a font.
// No votes yet, or elo.sql not run, or Supabase unreachable: data.json is left as it is.
//   node crawler/elo-scores.mjs            (SUPABASE_URL / SUPABASE_ANON_KEY optional: defaults to the site's public key)
import { loadData, saveData, forSave } from "./lib/store.mjs";

const SUPA = (process.env.SUPABASE_URL || "https://lulglxebjchreghaexjd.supabase.co").replace(/\/$/, "");
// the public anon key from site/index.html: it can only read the public views
const KEY = process.env.SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx1bGdseGViamNocmVnaGFleGpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU0MjMzNTgsImV4cCI6MjExMDk5OTM1OH0.G7g865fMppnvLe9khxq96f67obFMWCdNqHc8jmFX4w4";
export const MIN_MATCHES = 10;   // same as ELO_MIN in site/index.html
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/** Turns font_elo rows into { fontId: { r, n } } (exported for tests). */
export function buildElo(rows) {
  const out = {};
  for (const x of rows) {
    const r = Math.round(+x.elo_rating), n = +x.matches_played || 0;
    if (x.font_id && Number.isFinite(r) && n >= MIN_MATCHES) out[x.font_id] = { r, n };
  }
  return out;
}

async function fetchRows() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(SUPA + "/rest/v1/font_elo?select=font_id,elo_rating,matches_played&order=font_id", {
      headers: { apikey: KEY, Authorization: "Bearer " + KEY, Range: `${from}-${from + 999}` }, signal: AbortSignal.timeout(30000),
    });
    if (r.status === 404) return null;   // elo.sql hasn't been run yet
    if (!r.ok) throw new Error(`font_elo: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    const page = await r.json(); rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let rows;
  try { rows = await fetchRows(); }
  catch (e) { log("elo scores: skipped,", e.message); process.exit(0); }   // never fail the nightly run over this
  if (!rows) { log("elo scores: skipped, the font_elo view doesn't exist yet (run supabase/elo.sql)"); process.exit(0); }
  const elo = buildElo(rows);
  const data = loadData();
  let set = 0, cleared = 0;
  for (const f of data.fonts) {
    if (elo[f.id]) { f.elo = elo[f.id]; set++; }
    else if (f.elo) { delete f.elo; cleared++; }   // its votes are gone (or the font was renamed)
  }
  saveData(forSave(data));
  log(`elo scores: ${rows.length} fonts have matches, ${set} with ${MIN_MATCHES}+ rated${cleared ? `, ${cleared} cleared` : ""}`);
}
