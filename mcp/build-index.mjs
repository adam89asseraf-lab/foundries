// Turns the built site (_site/data) into the small font list the MCP server answers from: mcp/src/index.json.
// Reads the build's output, not data/data.json, so hidden fonts, renames, duplicates, rizz, width and Adobe matches
// are always what the site shows. Run after scripts/build-site.mjs:  node mcp/build-index.mjs
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { readScripts } from "../scripts/fallbacks.mjs";
const HERE = path.dirname(fileURLToPath(import.meta.url)), DATA = path.join(HERE, "../_site/data");
const read = f => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
const site = read("data.json");
const fixes = new Map((site.fixes || []).map(x => [x.font_id, x]));
const star = new Set((site.highlights || []).map(x => x.foundry_id));
const foundries = Object.fromEntries(site.foundries.map(f => [f.id, { name: f.name, url: f.url, tags: f.tags || [], ...(star.has(f.id) && { star: 1 }) }]));

const kept = site.fonts.filter(f => f.scan === "done" && !fixes.get(f.id)?.hidden && foundries[f.foundryId]);
const fonts = kept.map(f => {
  const fix = fixes.get(f.id) || {}, free = f.free === true || f.price?.amount === 0 || (!f.price && foundries[f.foundryId].tags.includes("Free"));
  const scripts = [...new Set([...(f.scripts || []), ...(f.hebrew ? ["hebrew"] : [])])];
  const o = { id: f.id, name: fix.name || f.name, foundry: f.foundryId, url: f.url, category: fix.category || f.category, variable: f.variable,
    italics: f.italics, weights: f.weights, scripts: scripts.length ? scripts : undefined, price: f.price && !free ? f.price : undefined, free: free || undefined,
    // the free copy of a font that is also on Google Fonts or Fontshare
    freeOn: f.gf ? (f.gf.provider === "fontshare" ? "Fontshare" : "Google Fonts") : undefined,
    adobe: f.adobe, rizz: f.rizz, wide: f.wide, shot: f.shot === "uniform" ? f.shotId : undefined, shotHe: f.hebrew?.shotId, votes: f.pop ? 1 : undefined };
  return JSON.parse(JSON.stringify(o));
});

// lookalikes: the same picture comparison as the site's "Possible fallback" (scripts/fallbacks.mjs), but against every
// font, not only the free ones. Per font: the closest 24, plus the closest 8 free ones. [index in fonts, closeness 0-100]
// Noto Sans Thai, IBM Plex Sans KR: their Latin is a copy of the plain family's, so they'd only repeat it
const REGIONAL = /\b(?:KR|SC|TC|JP|HK|Thai|Arabic|Devanagari|Telugu|Khmer|Bengali|Tamil)$/;
const at = new Map(fonts.map((f, i) => [f.id, i]));
// which headline each picture sets is left out of the site's copy, so it comes from the full record
const full = new Map(JSON.parse(fs.readFileSync(path.join(HERE, "../data/data.json"), "utf8")).fonts.map(f => [f.id, f]));
const drawn = site.fonts.map(f => { const r = full.get(f.id) || {}; return { ...f, uniformHead: r.uniformHead, ...(f.hebrew && { hebrew: { ...f.hebrew, uniformHead: r.hebrew?.uniformHead } }) }; });
const scripts = await readScripts(drawn, read("looks.json"));
for (const groups of [scripts.he, scripts.main]) for (const all of groups.values()) {
  const set = all.filter(a => at.has(a.f.id)), len = set[0]?.s.length;
  for (const a of set) {
    const scored = [];
    for (const b of set) { if (b === a || REGIONAL.test(b.f.name)) continue;
      let s = 0; for (let i = 0; i < len; i++) s += a.s[i] * b.s[i];
      s -= 0.04 * Math.hypot(a.z[0] - b.z[0], a.z[1] - b.z[1], a.z[2] - b.z[2]);
      if (a.f.category !== b.f.category) s -= 0.03;
      scored.push([at.get(b.f.id), Math.round(s * 100)]); }
    scored.sort((x, y) => y[1] - x[1]);
    const free = ([i]) => fonts[i].free || fonts[i].freeOn;
    fonts[at.get(a.f.id)].like = [...scored.slice(0, 24), ...scored.slice(24).filter(free).slice(0, 8)];
  }
}
fs.writeFileSync(path.join(HERE, "src/index.json"), JSON.stringify({ updated: site.updatedAt, foundries, fonts }));
console.log(`${fonts.length} fonts, ${fonts.filter(f => f.like).length} with lookalikes, ${(fs.statSync(path.join(HERE, "src/index.json")).size / 1e6).toFixed(1)} MB`);
