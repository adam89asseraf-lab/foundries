// Which of our fonts are also on Adobe Fonts (Typekit). Pairs data/adobe-fonts.json (crawler/adobe-fonts.mjs) with
// our fonts. Run by scripts/build-site.mjs, so a fix in data/adobe-overrides.json shows up at the next deploy.
//
// Only safe pairs are tagged. Two fonts with the same name are often different designs (Klim's Pitch and Device's
// Pitch), so a name alone is never enough:
//   same      same name, same foundry (our "Rosetta" = Adobe's "Rosetta Type Foundry")
//   family    same foundry, and Adobe's name is ours plus a word like Sans, Text or Display (Covik → Covik Sans)
//   platform  our row is from Google Fonts or Future Fonts, which list other foundries' fonts: same name, and only one
//             foundry on Adobe has a family by that name
//   open      a free font (Fontshare, free typefaces): same name, published on Adobe as open source (Google, Open Source)
// data/adobe-overrides.json fixes the rest: "yes" (font id → Adobe link slug), "no" (font ids), "foundryAliases"
// (our foundry id → its name on Adobe, for foundries that go by another name there).
//
//   node scripts/adobe-match.mjs        list every match by rule, for checking by eye
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ADOBE_FILE = path.join(ROOT, "data/adobe-fonts.json");
export const MATCH_FILE = path.join(ROOT, "data/adobe-matches.json");
export const OVERRIDES_FILE = path.join(ROOT, "data/adobe-overrides.json");

export const loadAdobe = () => fs.existsSync(ADOBE_FILE) ? JSON.parse(fs.readFileSync(ADOBE_FILE, "utf8")) : null;
export const loadOverrides = () => fs.existsSync(OVERRIDES_FILE) ? JSON.parse(fs.readFileSync(OVERRIDES_FILE, "utf8")) : {};

const words = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ").split(/[^a-z0-9]+/).filter(Boolean);
/** "Obviously Variable" → "obviously", "Discórdia" → "discordia", "هاندجت Handjet" → "handjet" */
export function nameKey(s) {
  const w = words(s);
  while (w.length > 1 && /^(variable|vf|var|pe)$/.test(w[w.length - 1])) w.pop();
  return w.join("");
}
/** "Rosetta Type Foundry" → "rosetta", "OH no Type Co." → "ohno" */
export const foundryKey = s => words(s).filter(x => !/^(type|types|typeface|typefaces|foundry|fonts?|studio|co|inc|ltd)$/.test(x)).join("") || words(s).join("");
const FAMILY_WORDS = /^(sans|serif|text|display|monospace|mono|pro|headline|condensed|compressed|extended|wide|narrow|rounded|slab|script|\d+)+$/;
const OPEN = new Set(["google", "opensource"]);
const PLATFORMS = new Set(["google-fonts", "future"]);

/** fonts, foundries: our records; adobe: data/adobe-fonts.json. Returns Map(font id → { slug, name, foundry, rule }). */
export function matchAdobe(fonts, foundries, adobe, overrides = loadOverrides()) {
  const out = new Map();
  if (!adobe?.families?.length) return out;
  const fams = adobe.families, bySlug = new Map(fams.map(a => [a.slug, a]));
  const byKey = new Map(), byFoundry = new Map();
  for (const a of fams) {
    const k = nameKey(a.name), fk = foundryKey(a.foundry);
    if (k) (byKey.get(k) || byKey.set(k, []).get(k)).push(a);
    (byFoundry.get(fk) || byFoundry.set(fk, []).get(fk)).push(a);
  }
  // the plain family before its variable twin, then the shortest name ("Swear Display" before "Swear Text")
  const pick = list => [...list].sort((a, b) => /variable/i.test(a.name) - /variable/i.test(b.name) || a.name.length - b.name.length || a.name.localeCompare(b.name))[0];
  const fd = new Map(foundries.map(f => [f.id, f]));
  const aliases = overrides.foundryAliases || {}, yes = overrides.yes || {}, no = new Set(overrides.no || []);
  const put = (f, a, rule) => out.set(f.id, { slug: a.slug, name: a.name, foundry: a.foundry, rule });
  for (const f of fonts) {
    if (no.has(f.id)) continue;
    if (yes[f.id]) { const a = bySlug.get(yes[f.id]); if (a) put(f, a, "manual"); continue; }
    const k = nameKey(f.name), foundry = fd.get(f.foundryId) || {};
    if (k.length < 2) continue;
    const ours = new Set([foundryKey(foundry.name), aliases[f.foundryId] && foundryKey(aliases[f.foundryId])].filter(Boolean));
    const cands = byKey.get(k) || [];
    const same = cands.filter(a => ours.has(foundryKey(a.foundry)));
    if (same.length) { put(f, pick(same), "same"); continue; }
    if (k.length >= 4) {
      const fam = [...ours].flatMap(o => byFoundry.get(o) || []).filter(a => { const ak = nameKey(a.name); return ak.startsWith(k) && FAMILY_WORDS.test(ak.slice(k.length)); });
      if (fam.length) { put(f, pick(fam), "family"); continue; }
    }
    if (!cands.length || new Set(cands.map(a => foundryKey(a.foundry))).size > 1) continue; // two foundries share the name: can't tell
    const free = f.price?.amount === 0 || f.free === true || (foundry.tags || []).includes("Free");
    if (PLATFORMS.has(f.foundryId)) put(f, pick(cands), "platform");
    else if (free && OPEN.has(foundryKey(cands[0].foundry))) put(f, pick(cands), "open");
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { loadData, loadYamlDoc, yamlEntries, merge } = await import("../crawler/lib/store.mjs");
  const { data } = merge(loadData(), yamlEntries(loadYamlDoc()));
  const adobe = loadAdobe();
  if (!adobe) { console.log("no data/adobe-fonts.json yet: run node crawler/adobe-fonts.mjs"); process.exit(0); }
  const m = matchAdobe(data.fonts, data.foundries, adobe), fd = new Map(data.foundries.map(f => [f.id, f]));
  const ov = loadOverrides(), ids = new Set(data.fonts.map(f => f.id));
  for (const id of [...Object.keys(ov.yes || {}), ...(ov.no || [])]) if (!ids.has(id)) console.log(`! override for ${id}: no such font any more`);
  for (const rule of ["same", "family", "platform", "open", "manual"]) {
    const rows = data.fonts.filter(f => m.get(f.id)?.rule === rule);
    console.log(`\n${rule} (${rows.length})`);
    for (const f of rows) { const x = m.get(f.id); console.log(`  ${f.name} · ${fd.get(f.foundryId)?.name}  →  ${x.name} · ${x.foundry}  fonts.adobe.com/fonts/${x.slug}`); }
  }
  console.log(`\n${m.size} of ${data.fonts.length} fonts on Adobe Fonts (list from ${adobe.updatedAt}, ${adobe.families.length} families)`);
}
