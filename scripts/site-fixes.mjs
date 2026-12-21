// The owner's settings from admin.html, copied into the built data.json: font fixes (font_overrides: category, name,
// hide) and highlighted foundries (foundry_highlights). The pages draw from this copy straight away instead of waiting
// for Supabase, then check the live tables in the background, so an admin change still shows without a deploy.
// Supabase unreachable: null, and the build leaves the fields out (the pages then wait for the live answer, 2.5 s at most).
//   (SUPABASE_URL / SUPABASE_ANON_KEY optional: defaults to the site's public key, which can only read public tables)
const SUPA = (process.env.SUPABASE_URL || "https://lulglxebjchreghaexjd.supabase.co").replace(/\/$/, "");
const KEY = process.env.SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx1bGdseGViamNocmVnaGFleGpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU0MjMzNTgsImV4cCI6MjExMDk5OTM1OH0.G7g865fMppnvLe9khxq96f67obFMWCdNqHc8jmFX4w4";

async function readAll(table, select, order) {
  try {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const r = await fetch(`${SUPA}/rest/v1/${table}?select=${select}&order=${order}`, {
        headers: { apikey: KEY, Authorization: "Bearer " + KEY, Range: `${from}-${from + 999}` }, signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const page = await r.json(); rows.push(...page);
      if (page.length < 1000) return rows;
    }
  } catch (e) { console.warn(`${table}: not copied into data.json (${e.message}); the pages will read it live`); return null; }
}

export async function siteFixes() {
  const [fixes, highlights] = await Promise.all([
    readAll("font_overrides", "font_id,category,name,hidden", "font_id"),
    readAll("foundry_highlights", "foundry_id,position", "foundry_id"),
  ]);
  return { ...(fixes && { fixes }), ...(highlights && { highlights }) };
}
