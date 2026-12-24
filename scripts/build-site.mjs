// Assemble the static site for GitHub Pages into _site/ (no bundling: just copies).
// foundries.yaml is merged in here too, so name/tag/note edits show up without waiting for a crawl.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { ROOT, loadData, loadYamlDoc, yamlEntries, merge, forSave, dump } from "../crawler/lib/store.mjs";
import { specimenLooks } from "./specimen-looks.mjs";
import { readScripts, allFallbacks } from "./fallbacks.mjs";
import { rizzScores, widthScores } from "./rizz.mjs";
import { fontMap } from "./font-map.mjs";
import { dedupeFonts } from "./dedupe-fonts.mjs";
import { matchAdobe, loadAdobe } from "./adobe-match.mjs";
import { siteFixes } from "./site-fixes.mjs";
const out = path.join(ROOT, "_site");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "data"), { recursive: true });
// every page and its shared files: index (the index), play (games), admin (owner-only font fixes), explore (the font map),
// rating.js (votes and Elo), games.js/.css (Last Font Standing, Blind Taste Test, Pair or Dare)
for (const f of fs.readdirSync(path.join(ROOT, "site"))) if (/\.(html|js|css)$/.test(f)) fs.copyFileSync(path.join(ROOT, "site", f), path.join(out, f));
// browsers and GitHub Pages keep .js/.css for a while, so a page could run yesterday's game code after a deploy:
// each page asks for its own scripts and styles with a fingerprint of their contents (games.js?v=1a2b3c4d)
const stamp = f => crypto.createHash("sha1").update(fs.readFileSync(path.join(out, f))).digest("hex").slice(0, 8);
for (const page of fs.readdirSync(out).filter(f => f.endsWith(".html")))
  fs.writeFileSync(path.join(out, page), fs.readFileSync(path.join(out, page), "utf8").replace(/(<script[^>]*\ssrc|<link[^>]*\shref)="([\w.-]+\.(?:js|css))"/g,
    (m, attr, f) => fs.existsSync(path.join(out, f)) ? `${attr}="${f}?v=${stamp(f)}"` : m));
const { data } = merge(loadData(), yamlEntries(loadYamlDoc()));
data.repo = process.env.GITHUB_REPOSITORY || data.repo || null;
// a paused foundry (skip: true) keeps its card, but fonts from a bad catalogue scan stay off the site
const paused = new Set(data.foundries.filter(f => f.cfg?.skip).map(f => f.id));
data.fonts = data.fonts.filter(f => !paused.has(f.foundryId));
// the same font listed again by a platform (Fontshare, Future Fonts): show only its source (scripts/dedupe-fonts.mjs)
const deduped = await dedupeFonts(data.fonts); data.fonts = deduped.fonts;
// "Adobe Fonts" tag: the slug of the font's family on fonts.adobe.com, where it is safely the same font (scripts/adobe-match.mjs)
const adobe = matchAdobe(data.fonts, data.foundries, loadAdobe());
for (const f of data.fonts) { delete f.adobe; const m = adobe.get(f.id); if (m) f.adobe = m.slug; }
// how each specimen looks (weight, width, x-height), so Blind Taste Test pairs fonts with a lot in common
const looks = await specimenLooks(data.fonts);
fs.writeFileSync(path.join(out, "data/looks.json"), JSON.stringify(looks));
const scripts = await readScripts(data.fonts, looks);
// "Possible fallback" in the font viewer: the free font that looks closest to each paid one
fs.writeFileSync(path.join(out, "data/fallbacks.json"), JSON.stringify(allFallbacks(scripts, data.foundries)));
// the Rizz and Width sliders: how safe or wild, and how condensed or wide, each font looks, 0-100
const rizz = rizzScores(scripts), wide = widthScores(scripts);
for (const f of data.fonts) { delete f.rizz; delete f.wide; if (rizz[f.id] != null) f.rizz = rizz[f.id]; if (wide[f.id] != null) f.wide = wide[f.id]; }
// crawler bookkeeping (retry times, scan notes, catalogue checks) that no page reads: left out of the visitors' copy
// so the font list downloads faster. The full record stays in data/data.json in the repo.
const CRAWLER_ONLY = ["attemptAt", "uniformHead", "uniformBody", "sampleTry", "uniformNamed", "uniformFrame", "scriptsAt", "weightsTry", "italicsAt", "weightsFail",
  "italicsTry", "weightsFullTry", "listText", "uniformFail", "failReason", "quality", "qualityNote", "scannedAt", "scannedUrl", "catalog", "catalogCheckedAt",
  "catalogUrl", "discoverAttemptAt", "discoverFailed"];
const lean = o => { const c = { ...o }; for (const k of CRAWLER_ONLY) delete c[k]; if (c.hebrew) c.hebrew = lean(c.hebrew); return c; };
const saved = forSave(data);
// font fixes and highlighted foundries from admin.html, so the pages needn't wait for Supabase (scripts/site-fixes.mjs;
// dump() in crawler/lib/store.mjs writes only the fields it knows, so a new top-level field has to be added there too)
const admin = await siteFixes();
// the font map on the Explore tab. Without enough fonts for one, the page says so
const mapped = await fontMap({ groups: scripts.main, rizz, foundries: data.foundries, fixes: admin.fixes, out });
fs.writeFileSync(path.join(out, "data/data.json"), dump({ ...saved, ...admin, fonts: saved.fonts.map(lean), foundries: saved.foundries.map(lean) }));
fs.cpSync(path.join(ROOT, "public/shots"), path.join(out, "shots"), { recursive: true });
fs.writeFileSync(path.join(out, ".nojekyll"), "");
console.log(`built _site/ (${data.foundries.length} foundries, ${data.fonts.length} fonts, ${deduped.dropped.length} platform copies hidden, ${adobe.size} on Adobe Fonts, ${mapped} on the font map, ${admin.fixes ? admin.fixes.length : "no"} font fixes, ${admin.highlights ? admin.highlights.length : "no"} highlights)`);
