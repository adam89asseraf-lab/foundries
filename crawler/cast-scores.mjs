// Casting Call → per-font scores in data/data.json (the nightly crawl runs this after capturing).
// Reads the public view cast_scores (supabase/casting.sql): per role and font, how often it was shown,
// picked as the star and picked as the flop. Writes on each font that has been cast:
//   cast: { n: times shown (all roles), s: overall score, roles: [[role, score, shown], …] best first }
// Score = (star − flop) / (shown + 1), the same formula the game's reveal uses, so a font picked once
// can't jump to the top. A role is listed only when the font was shown in it at least MIN_CROWD times
// and the crowd liked it there (score > 0); roles[0] is what the font is "best for".
// No votes yet, or casting.sql not run, or Supabase unreachable: data.json is left as it is.
//   node crawler/cast-scores.mjs            (SUPABASE_URL / SUPABASE_ANON_KEY optional: defaults to the site's public key)
import { loadData, saveData, forSave } from "./lib/store.mjs";

const SUPA = (process.env.SUPABASE_URL || "https://lulglxebjchreghaexjd.supabase.co").replace(/\/$/, "");
// the public anon key from site/index.html: it can only read the public views
const KEY = process.env.SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx1bGdseGViamNocmVnaGFleGpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU0MjMzNTgsImV4cCI6MjExMDk5OTM1OH0.G7g865fMppnvLe9khxq96f67obFMWCdNqHc8jmFX4w4";
const MIN_CROWD = 3;   // same as site/play.html: showings a font needs in a role before the crowd's view counts
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const round = x => Math.round(x * 1000) / 1000;
export const castScore = ({ shown, best, worst }) => (best - worst) / (shown + 1);

/** Turns cast_scores rows into { fontId: cast } (exported for tests). */
export function buildCast(rows) {
  const by = new Map();
  for (const r of rows) {
    const shown = +r.shown || 0, best = +r.best || 0, worst = +r.worst || 0;
    if (!r.font_id || !shown) continue;
    const x = by.get(r.font_id) || { shown: 0, best: 0, worst: 0, roles: [] };
    x.shown += shown; x.best += best; x.worst += worst;
    const s = castScore({ shown, best, worst });
    if (shown >= MIN_CROWD && s > 0) x.roles.push([r.role, round(s), shown]);
    by.set(r.font_id, x);
  }
  const out = {};
  for (const [id, x] of by) {
    x.roles.sort((a, b) => b[1] - a[1] || b[2] - a[2] || a[0].localeCompare(b[0]));
    out[id] = { n: x.shown, s: round(castScore(x)), ...(x.roles.length ? { roles: x.roles } : {}) };
  }
  return out;
}

async function fetchRows() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(SUPA + "/rest/v1/cast_scores?select=role,font_id,shown,best,worst&order=role,font_id", {
      headers: { apikey: KEY, Authorization: "Bearer " + KEY, Range: `${from}-${from + 999}` }, signal: AbortSignal.timeout(30000),
    });
    if (r.status === 404) return null;   // casting.sql hasn't been run yet
    if (!r.ok) throw new Error(`cast_scores: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    const page = await r.json(); rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let rows;
  try { rows = await fetchRows(); }
  catch (e) { log("cast scores: skipped,", e.message); process.exit(0); }   // never fail the nightly run over this
  if (!rows) { log("cast scores: skipped, the cast_scores view doesn't exist yet (run supabase/casting.sql)"); process.exit(0); }
  const cast = buildCast(rows);
  const data = loadData();
  let set = 0, cleared = 0, best = 0;
  for (const f of data.fonts) {
    if (cast[f.id]) { f.cast = cast[f.id]; set++; if (f.cast.roles) best++; }
    else if (f.cast) { delete f.cast; cleared++; }   // its votes are gone (or the font was renamed)
  }
  saveData(forSave(data));
  log(`cast scores: ${rows.length} rows, ${set} fonts scored, ${best} best for a role${cleared ? `, ${cleared} cleared` : ""}`);
}
