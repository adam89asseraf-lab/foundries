// The same font is often listed twice: by its own foundry (or Google Fonts) and again by a platform that resells or
// re-hosts it (Fontshare, Future Fonts, Contemporary Type). The site shows only the source. Run by scripts/build-site.mjs on the copy of
// the data it publishes; data/data.json itself is untouched.
//
// A platform copy is dropped when another listing has the same name and is the same design:
//   - both have uniform specimens in the same script and the letters measure the same: weight, width and x-height
//     (scripts/specimen-looks.mjs). Two different fonts that share a name, like Lineto's and Fontshare's Supreme, or a
//     Hebrew and a Latin Karma, are kept apart. Measures, not pixels, because the same font can be captured a
//     little differently on two sites; or
//   - one of them has no uniform specimen to compare (Future Fonts pages are screenshots), unless the source is
//     drawn in another script than Latin.
// When the dropped copy could set live text (a free font, `gf`) and the source can't, the source takes that over.
import fs from "node:fs"; import path from "node:path";
import { measure } from "./specimen-looks.mjs";

export const PLATFORMS = new Set(["fontshare", "future", "contemporary-type"]);   // Google Fonts counts as a source
// Between two platforms, a finished release outranks Future Fonts' in-progress one: a Future Fonts copy is also hidden when
// Contemporary Type sells the same font (checked 2026-12-14: all 13 shared names are by the same foundry on both).
const RANK = { future: 0 }, rank = id => RANK[id] ?? 1;
// Platform fonts that only share a name with another foundry's font and have no uniform specimen to tell them apart:
// Hex's Margo on Future Fonts isn't Jen Wagner's.
const DISTINCT = new Set(["future--margo"]);
const SAME = { weight: 0.03, width: 0.006, xheight: 0.03 };   // largest gap between two captures of one design

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const bare = f => String(f.name || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
const script = f => f.hebrew ? "hebrew" : f.uniformScript || "latin";   // a font drawn in both counts as Hebrew
const uniform = f => f.shot === "uniform" && f.shotId && fs.existsSync(path.join(ROOT, "public/shots", f.shotId + ".thumb.webp"));
const looks = new Map(), look = f => looks.get(f.id) || looks.set(f.id, measure(path.join(ROOT, "public/shots", f.shotId + ".thumb.webp")).catch(() => null)).get(f.id);
async function sameDesign(a, b) {
  if (uniform(a) && uniform(b)) {
    if (script(a) !== script(b)) return false;
    const [p, q] = await Promise.all([look(a), look(b)]);
    return !!(p && q) && Object.keys(SAME).every(k => Math.abs(p[k] - q[k]) <= SAME[k]);
  }
  return [a, b].every(f => !uniform(f) || script(f) === "latin");
}

/** Returns { fonts, dropped: [[platformCopyId, sourceId]] }. */
export async function dedupeFonts(fonts) {
  const byName = new Map();
  for (const f of fonts) { const k = bare(f); if (!k) continue; if (!byName.has(k)) byName.set(k, []); byName.get(k).push(f); }
  const drop = new Map(), gave = new Map();
  for (const group of byName.values()) {
    for (const copy of group.filter(f => PLATFORMS.has(f.foundryId) && !DISTINCT.has(f.id))) {
      // sources first, then platforms that outrank this copy's
      const sources = group.filter(f => !PLATFORMS.has(f.foundryId)).concat(group.filter(f => PLATFORMS.has(f.foundryId) && rank(f.foundryId) > rank(copy.foundryId)));
      for (const src of sources) {
        if (src.foundryId === copy.foundryId || !(await sameDesign(src, copy))) continue;
        drop.set(copy.id, src.id); if (copy.gf && !src.gf && !gave.has(src.id)) gave.set(src.id, copy.gf);
        break;
      }
    }
  }
  return {
    fonts: fonts.filter(f => !drop.has(f.id)).map(f => gave.has(f.id) ? { ...f, gf: gave.get(f.id) } : f),
    dropped: [...drop],
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data/data.json"), "utf8"));
  const { dropped } = await dedupeFonts(data.fonts);
  console.log(`${dropped.length} platform copies hidden:\n` + dropped.map(([a, b]) => `  ${a}  →  ${b}`).join("\n"));
}
