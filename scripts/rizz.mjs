// "Rizz": how far a font's letters are from the ordinary, 0 (nobody gets fired) to 100 (full rizz).
// Works on the uniform specimens, which all draw the same headline, compared as pictures (scripts/fallbacks.mjs).
// A font is odd when few fonts look like it (its 20 nearest neighbours are far away) and when it is far from the
// average font. That is measured twice, against everything and against its own kind, so a wild serif isn't called safe
// just because the display fonts are wilder. The result is a rank: 50 means half the library is safer.
// widthScores() ranks the same pictures by how wide the letters are, for the Width slider.
// Run by scripts/build-site.mjs, which writes them on each font as `rizz` and `wide`. To print a few scores:
//   node scripts/rizz.mjs
import fs from "node:fs"; import path from "node:path";
import { readScripts } from "./fallbacks.mjs";
import { specimenLooks } from "./specimen-looks.mjs";
import { ROOT } from "../crawler/lib/store.mjs";

const KINDS = ["Sans", "Serif", "Slab", "Display", "Script", "Mono"], NEAR = 20, LOOK = 0.02;
const SMALLEST = 60;      // a script with fewer specimens than this is too small to say what is ordinary
const CAPS = 0.78;        // letters this tall for their headline are all capitals (checked by eye)
const CAPS_FROM = 0.35;   // and the plainest of those start here: a font without small letters is never the safest choice
const SMALL = 0.6;
const OWN_KIND = 20;      // fewer of a kind than this can't say what is ordinary for it
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** 0–1 by rank */
const rank = v => { const o = v.map((_, i) => i).sort((a, b) => v[a] - v[b] || a - b), out = []; o.forEach((i, n) => out[i] = n / (v.length - 1 || 1)); return out; };

function oddness(all, sim, idx) {
  const mean = new Float32Array(all[0].s.length), look = [0, 0, 0];
  for (const i of idx) { const { s, z } = all[i]; for (let k = 0; k < s.length; k++) mean[k] += s[k]; for (let k = 0; k < 3; k++) look[k] += z[k] / idx.length; }
  const len = Math.sqrt(dot(mean, mean)) || 1; for (let k = 0; k < mean.length; k++) mean[k] /= len;
  const lonely = idx.map(i => { const top = [];   // the NEAR closest, highest first
    for (const j of idx) { const v = sim[i][j]; if (j === i || (top.length === NEAR && v <= top[NEAR - 1])) continue;
      let k = top.length; while (k && top[k - 1] < v) k--; top.splice(k, 0, v); if (top.length > NEAR) top.pop(); }
    return -top.reduce((a, b) => a + b, 0) / (top.length || 1); });
  const far = idx.map(i => LOOK * apart(all[i].z, look) - dot(all[i].s, mean));
  const a = rank(lonely), b = rank(far); return rank(a.map((v, i) => v + b[i]));
}

const isCaps = a => a.f.uniformScript === "latin" && a.look[2] >= CAPS;

/** Both scripts' scores in one: a font that draws Latin and Hebrew goes by its Latin, which is what the site shows first. */
const both = score => scripts => ({ ...score(scripts.he), ...score(scripts.main) });
/** scripts: readScripts(). Returns { fontId: 0–100 }. */
export const rizzScores = both(rizzOf), widthScores = both(widthOf);

/** How wide the letters are, 0 (the most condensed) to 100 (the widest), by rank among the fonts that draw the same
 *  headline. look[1] is the headline's height for its width, so tall means condensed; a small x-height makes it tall
 *  too, which SMALL evens out (checked on well-known families, from League Gothic to Unbounded). All-capitals fonts are ranked apart, because their headline is a longer line of taller letters. */
function widthOf(groups) {
  const out = {};
  for (const all of groups.values()) { if (all.length < SMALLEST) continue;
    for (const c of [false, true]) { const set = all.filter(a => isCaps(a) === c); rank(set.map(a => -a.look[1] * a.look[2] ** SMALL)).forEach((r, i) => out[set[i].f.id] = Math.round(r * 100)); } }
  return out;
}

/** groups: readHeadlines(). Returns { fontId: 0–100 }. */
function rizzOf(groups) {
  const out = {};
  for (const all of groups.values()) {
    const n = all.length; if (n < SMALLEST) continue;
    const sim = all.map(() => new Float32Array(n));
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) sim[i][j] = sim[j][i] = dot(all[i].s, all[j].s) - LOOK * apart(all[i].z, all[j].z);
    // a font without a kind takes the most common one among the fonts it looks like
    const kind = all.map((a, i) => { if (KINDS.includes(a.f.category)) return a.f.category;
      const near = all.map((_, j) => j).filter(j => j !== i && KINDS.includes(all[j].f.category)).sort((x, y) => sim[i][y] - sim[i][x]).slice(0, 9), count = {};
      for (const j of near) count[all[j].f.category] = (count[all[j].f.category] || 0) + 1;
      return Object.keys(count).sort((x, y) => count[y] - count[x])[0] || "Sans"; });
    // an all-capitals font draws a different headline, so it is only odd next to other all-capitals fonts
    const caps = all.map(isCaps), score = new Array(n).fill(0);
    for (const c of [false, true]) {
      const idx = all.map((_, i) => i).filter(i => caps[i] === c); if (idx.length < 2) continue;
      const odd = oddness(all, sim, idx); idx.forEach((i, k) => score[i] = odd[k]);
      const own = {}; for (const i of idx) (own[kind[i]] ||= []).push(i);
      for (const [k, ids] of Object.entries(own)) { if (ids.length < OWN_KIND) continue; const w = k === "Display" ? 0.15 : 0.4, o = oddness(all, sim, ids); ids.forEach((i, m) => score[i] = score[i] * (1 - w) + o[m] * w); }
      if (c) for (const i of idx) score[i] = CAPS_FROM + (1 - CAPS_FROM) * score[i];
    }
    rank(score).forEach((r, i) => out[all[i].f.id] = Math.round(r * 100));
  }
  return out;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const { fonts } = JSON.parse(fs.readFileSync(path.join(ROOT, "data/data.json"), "utf8"));
  const scripts = await readScripts(fonts, await specimenLooks(fonts)), t = Date.now(), scores = rizzScores(scripts), widths = widthScores(scripts);
  console.log(`${Object.keys(scores).length} of ${fonts.length} fonts have a rizz score (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  for (const f of fonts) if (/^(Inter|Roboto|Bebas Neue|EB Garamond|Bodoni Moda|JetBrains Mono|Lobster|Bungee)$/.test(f.name)) console.log(f.name, "rizz", scores[f.id] ?? "none", "width", widths[f.id] ?? "none");
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(scores));
}
