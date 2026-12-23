// "Possible fallback": for every paid font, the one free font in the library that looks closest to it.
// Every uniform specimen of a script sets the same headline fitted to the same width (crawler/uniform.mjs), so two
// headlines can be compared as pictures: which way the strokes run in each small patch, plus the letters' weight,
// width and x-height (scripts/specimen-looks.mjs). A Hebrew headline is only ever compared with a Hebrew one.
// Fonts with nothing close enough get no entry, so the site shows no fallback for them.
// Run by scripts/build-site.mjs (writes data/fallbacks.json into the site). For the local preview:
//   node scripts/fallbacks.mjs data/fallbacks.json
import fs from "node:fs"; import path from "node:path"; import sharp from "sharp";
import { measure, specimenLooks } from "./specimen-looks.mjs";
import { ROOT } from "../crawler/lib/store.mjs";

const W = 320, H = 64, CELL = 8, DIRS = 6;      // the headline is squeezed into W×H and read in CELL×CELL patches
const MIN = 0.85, MIN_HEBREW = 0.82;            // below this the "closest" font no longer looks alike (checked by eye)
const isFree = f => !!(f.free || f.gf);        // gf: the build hid its free copy on Google Fonts or Fontshare (dedupe-fonts.mjs)
const TEXT_KINDS = new Set(["Sans", "Serif", "Slab", "Mono", "Script"]);   // Display can be any of these, so it never clashes
const EXTRA_SCRIPTS = ["hebrew", "arabic", "cyrillic", "greek"];
// Noto Sans KR, IBM Plex Sans Thai…: their Latin is a copy of the plain family's, so they'd repeat it
const REGIONAL = /\b(?:KR|SC|TC|JP|HK|Thai|Arabic|Devanagari|Telugu|Khmer|Bengali|Tamil)$/;

async function strokes(file, [l, t, r, b]) {
  const img = sharp(file), { width, height } = await img.metadata();
  const left = Math.floor(l * width), top = Math.floor(t * height);
  const box = { left, top, width: Math.max(1, Math.min(width, Math.ceil(r * width)) - left), height: Math.max(1, Math.min(height, Math.ceil(b * height)) - top) };
  const px = await img.extract(box).resize(W, H, { fit: "fill" }).greyscale().raw().toBuffer();
  const at = (x, y) => px[Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))];
  const out = new Float32Array((W / CELL) * (H / CELL) * DIRS); let sum = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const gx = at(x + 1, y) - at(x - 1, y), gy = at(x, y + 1) - at(x, y - 1), m = Math.hypot(gx, gy); if (!m) continue;
    const dir = Math.floor(((Math.atan2(gy, gx) + 2 * Math.PI) % Math.PI) / Math.PI * DIRS) % DIRS;
    out[(Math.floor(y / CELL) * (W / CELL) + Math.floor(x / CELL)) * DIRS + dir] += m; sum += m;
  }
  if (!sum) return null;
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(out[i] / sum);
  return out;
}

/** Every uniform headline read as a picture, grouped by its text: { "Quirky swamp tigers": [{ f, s: strokes, box, look: [weight, width, x-height], z: the same as z-scores }] }.
    Shared with the rizz score (scripts/rizz.mjs), so each picture is read once. */
export async function readHeadlines(fonts, looks) {
  const groups = new Map(), queue = fonts.filter(f => f.shot === "uniform" && f.shotId && f.uniformHead);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let f; (f = queue.pop());) {
      const file = path.join(ROOT, "public/shots", f.shotId + ".thumb.webp"); if (!fs.existsSync(file)) continue;
      try {
        let look = looks[f.id]; if (!look) { const m = await measure(file); if (!m) continue; look = [m.weight, m.width, m.xheight, ...m.box]; }
        const box = look.slice(3), s = await strokes(file, box); if (!s) continue;
        if (!groups.has(f.uniformHead)) groups.set(f.uniformHead, []);
        groups.get(f.uniformHead).push({ f, s, box, look: look.slice(0, 3) });
      } catch (e) {}
    }
  }));
  for (const all of groups.values()) {
    all.sort((a, b) => a.f.id < b.f.id ? -1 : 1);   // files finish in any order: keep ties, and so the result, the same every build
    const norm = [0, 1, 2].map(k => { const v = all.map(a => a.look[k]), mean = v.reduce((a, b) => a + b, 0) / v.length;
      return { mean, sd: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) || 1 }; });
    for (const a of all) a.z = a.look.map((v, k) => (v - norm[k].mean) / norm[k].sd);
  }
  return groups;
}

/** One script's fallbacks. groups: readHeadlines(); foundries: from data.json. Returns { of: { paidId: freeId }, box: { freeId: [l, t, r, b] } }. */
function findFallbacks(groups, foundries = []) {
  // already free some other way (a free foundry, or a price of 0): needs no fallback, but isn't offered as one either,
  // because its licence isn't always as open as Google Fonts' and Fontshare's
  const freeFoundry = new Set(foundries.filter(x => (x.tags || []).includes("Free")).map(x => x.id));
  const costs = f => !isFree(f) && !freeFoundry.has(f.foundryId) && f.price?.amount !== 0;
  const of = {}, box = {};
  for (const all of groups.values()) {
    const min = all[0].f.uniformScript === "latin" ? MIN : MIN_HEBREW;
    const free = all.filter(a => isFree(a.f) && !REGIONAL.test(a.f.name) && !(a.f.uniformScript === "latin" && /\bHebrew$/.test(a.f.name)));
    for (const a of all) {
      if (!costs(a.f)) continue;
      const kind = a.f.category, needs = EXTRA_SCRIPTS.filter(s => (a.f.scripts || []).includes(s));
      let best = null, top = min;
      for (const b of free) {
        let score = 0; for (let i = 0; i < a.s.length; i++) score += a.s[i] * b.s[i];
        score -= 0.04 * Math.hypot(a.z[0] - b.z[0], a.z[1] - b.z[1], a.z[2] - b.z[2]);
        if (kind !== b.f.category && TEXT_KINDS.has(kind) && TEXT_KINDS.has(b.f.category)) score -= 0.05;
        score -= 0.01 * needs.filter(s => !(b.f.scripts || []).includes(s)).length;   // a fallback should cover the same languages
        if (score >= top) { best = b; top = score; }
      }
      if (best) { of[a.f.id] = best.f.id; box[best.f.id] = best.box; }
    }
  }
  return { of, box };
}

/** The pictures the site normally shows, and the Hebrew ones: Hebrew-only fonts, and the Hebrew set of fonts that also
 *  draw Latin. Each as readHeadlines() gives them, so every reader below works from the same single read. */
export async function readScripts(fonts, looks) {
  const isHe = f => /^hebrew/.test(f.uniformScript || "");
  const hebrew = fonts.filter(f => f.hebrew || isHe(f)).map(f => f.hebrew ? { ...f, ...f.hebrew, uniformScript: "hebrew" } : f);
  return { main: await readHeadlines(fonts.filter(f => !isHe(f)), looks), he: await readHeadlines(hebrew, {}) };
}

/** What the site reads: { of, box } for the pictures it normally shows, and the same under `he` for the Hebrew ones, matched among themselves. */
export function allFallbacks(scripts, foundries) {
  const main = findFallbacks(scripts.main, foundries), he = findFallbacks(scripts.he, foundries);
  return { of: main.of, box: main.box, he: { of: he.of, box: he.box } };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const { fonts, foundries } = JSON.parse(fs.readFileSync(path.join(ROOT, "data/data.json"), "utf8"));
  const all = allFallbacks(await readScripts(fonts, await specimenLooks(fonts)), foundries);
  const paid = fonts.filter(f => !isFree(f) && f.shot === "uniform").length;
  console.log(`${new Set([...Object.keys(all.of), ...Object.keys(all.he.of)]).size} of ${paid} paid fonts with a uniform specimen have a possible fallback`);
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(all));
}
