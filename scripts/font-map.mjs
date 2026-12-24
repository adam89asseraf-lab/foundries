// The font map on the Explore tab (site/explore.html): the most ordinary font sits in the centre, the wildest at the edge,
// and the direction says what kind of font it is, from light to heavy inside each kind.
// Distance comes from the rizz score (scripts/rizz.mjs), so the map and the Rizz slider always agree.
// Only the fonts whose uniform specimen draws the Latin headline are on it: their letters are cut from the same words.
// Run by scripts/build-site.mjs, which passes what it has already measured. Writes into the site:
//   data/map.json        { fonts: [in map order], q, words, heads: names of the picture sheets }
//   map/<name>.<hash>.webp  the sheets: every Q, the word "Quirky", and the whole headline, in the same order as `fonts`.
//                           The hash changes with the pictures, so a browser never pairs an old sheet with a new list.
import crypto from "node:crypto"; import fs from "node:fs"; import path from "node:path"; import sharp from "sharp";
import { ROOT } from "../crawler/lib/store.mjs";

const HEADLINE = "Quirky swamp tigers", KINDS = ["Sans", "Display", "Slab", "Serif", "Script", "Mono"];
const FEWEST = 60;                          // below this there is no map to speak of
const STEP = [8, 30], ALIKE = 0.02;         // an arrow leads 8–30 points safer or bolder, to the font that looks most alike
const PAPER = 225, HAIR = 236;              // lighter than these is paper: for finding gaps, and for hairline letters
// the sheets: cell size, cells per row, cells per sheet, room left around the letters. site/explore.html has the same numbers
const SHEETS = { q: { w: 64, h: 64, cols: 48, per: Infinity, pad: 10 }, words: { w: 160, h: 64, cols: 10, per: 750, pad: 6 }, heads: { w: 300, h: 64, cols: 8, per: 304, pad: 6 } };

const rank = v => { const o = v.map((_, i) => i).sort((a, b) => v[a] - v[b] || a - b), out = []; o.forEach((i, n) => out[i] = n / (v.length - 1 || 1)); return out; };
const alike = (a, b) => { let s = 0; for (let i = 0; i < a.s.length; i++) s += a.s[i] * b.s[i]; return s - ALIKE * Math.hypot(a.z[0] - b.z[0], a.z[1] - b.z[1], a.z[2] - b.z[2]); };

/* ---- pictures ---- */
/** A greyscale picture held in memory, w × h, one byte a pixel. */
const cut = (p, x0, y0, x1, y1) => { const w = x1 - x0, h = y1 - y0, px = Buffer.alloc(w * h); for (let y = 0; y < h; y++) p.px.copy(px, y * w, (y + y0) * p.w + x0, (y + y0) * p.w + x1); return { px, w, h }; };
const columns = (p, light) => { const n = new Array(p.w).fill(0); for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) if (p.px[y * p.w + x] < light) n[x]++; return n; };
const rows = (p, light) => { const n = new Array(p.h).fill(0); for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) if (p.px[y * p.w + x] < light) n[y]++; return n; };
const gaps = n => { const out = []; let from = -1; n.forEach((v, i) => { if (!v) { if (from < 0) from = i; } else if (from >= 0) { out.push({ from, to: i, size: i - from }); from = -1; } }); return out; };
const widest = g => g.reduce((a, b) => b.size > a.size ? b : a);
/** Without the empty rows and columns around the letters. */
const trim = (p, light) => { const r = rows(p, light), c = columns(p, light), y0 = r.findIndex(Boolean), x0 = c.findIndex(Boolean); return y0 < 0 ? p : cut(p, x0, y0, c.findLastIndex(Boolean) + 1, r.findLastIndex(Boolean) + 1); };
/** Where the darkest-to-lightest cut between two letters is, looking only at columns a to b. */
const thinnest = (p, a, b) => { const ink = new Array(p.w).fill(0); for (let y = 0; y < p.h; y++) for (let x = a; x < b; x++) ink[x] += 255 - p.px[y * p.w + x]; let best = a; for (let x = a; x < b; x++) if (ink[x] < ink[best]) best = x; return best; };

async function headline(file, [l, t, r, b]) {
  const img = sharp(file), { width, height } = await img.metadata();
  const left = Math.max(0, Math.round(l * width) - 2), top = Math.max(0, Math.round(t * height) - 2);
  const w = Math.min(width, Math.round(r * width) + 2) - left, h = Math.min(height, Math.round(b * height) + 2) - top;
  const { data, info } = await img.extract({ left, top, width: w, height: h }).flatten({ background: "#fff" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  let p = { px: info.channels === 1 ? data : Buffer.from(data.filter((_, i) => i % info.channels === 0)), w, h };
  if (h > w * 0.24) {   // the paragraph under it came along: keep what is above the widest blank band
    const bands = gaps(rows(p, PAPER)).filter(g => g.from > h * 0.25 && g.size > h * 0.02);
    if (bands.length) p = cut(p, 0, 0, w, widest(bands).from);
  }
  return trim(p, HAIR);
}
/** The first word. */
function quirky(p) {
  const near = gaps(columns(p, PAPER)).filter(g => { const mid = (g.from + g.to) / 2; return mid > 0.2 * p.w && mid < 0.46 * p.w; });
  return trim(cut(p, 0, 0, near.length ? widest(near).from : thinnest(p, Math.floor(p.w * 0.2), Math.floor(p.w * 0.46)), p.h), PAPER);
}
/** The first letter. A gap inside a thin or stencil Q would leave half of it, so the piece must have ink on its right side too. */
function bigQ(p) {
  const ink = columns(p, HAIR), lo = Math.floor(p.h * 0.3), hi = Math.min(p.w - 1, Math.floor(p.h * 1.25)), need = Math.max(2, Math.floor(p.h / 50));
  for (let x = lo; x < hi; x++) {
    if (ink.slice(x, x + need).some(Boolean)) continue;
    const last = ink.slice(Math.max(0, x - Math.floor(p.h * 0.22)), x); if (last.filter(Boolean).length <= last.length / 2) continue;
    const c = columns(cut(p, 0, 0, x, p.h), 200), half = Math.floor(x / 2), sum = a => a.reduce((s, v) => s + v, 0);
    if (sum(c.slice(half)) > sum(c.slice(0, half)) * 0.45) return trim(cut(p, 0, 0, x, p.h), HAIR);
  }
  const from = Math.min(p.w - 2, Math.floor(p.h * 0.55));
  return trim(cut(p, 0, 0, Math.max(1, thinnest(p, from, Math.max(hi, from + 2))), p.h), HAIR);
}
async function fitted(p, { w, h, pad }) {
  const s = Math.min((w - pad) / p.w, (h - pad) / p.h), width = Math.max(1, Math.round(p.w * s)), height = Math.max(1, Math.round(p.h * s));
  const { data, info } = await sharp(p.px, { raw: { width: p.w, height: p.h, channels: 1 } }).resize(width, height, { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  return { px: info.channels === 1 ? data : Buffer.from(data.filter((_, i) => i % info.channels === 0)), w: width, h: height };
}
/** Letters drawn as black at eight strengths on nothing, so the page can recolour them, and the file stays small. */
async function sheets(name, cells, dir) {
  const { w, h, cols, per } = SHEETS[name], size = Math.min(per, cells.length), out = [];
  for (let from = 0; from < cells.length; from += size) {
    const some = cells.slice(from, from + size), W = cols * w, H = Math.ceil(some.length / cols) * h, px = Buffer.alloc(W * H * 4);
    some.forEach((c, n) => {
      const x0 = (n % cols) * w + Math.floor((w - c.w) / 2), y0 = Math.floor(n / cols) * h + Math.floor((h - c.h) / 2);
      for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) { const v = c.px[y * c.w + x]; if (v < 237) px[((y0 + y) * W + x0 + x) * 4 + 3] = Math.min(255, Math.round((255 - v) / 36.4) * 36 + 3); }
    });
    const file = await sharp(px, { raw: { width: W, height: H, channels: 4 } }).webp({ quality: 50, effort: 3 }).toBuffer();
    const id = `${name}${out.length}.${crypto.createHash("sha1").update(file).digest("hex").slice(0, 8)}.webp`;
    fs.writeFileSync(path.join(dir, id), file); out.push(id);
  }
  return out;
}

/* ---- places ---- */
/** Rings from the centre out, safest first. Fonts get more room towards the edge, and each ring is turned so its fonts point the way their kind does. */
function place(list) {
  const n = list.length, order = list.map((_, i) => i).sort((a, b) => list[a].rizz - list[b].rizz || list[a].lean - list[b].lean);
  const way = []; let start = 0;
  for (const kind of KINDS) {
    const of = list.map((_, i) => i).filter(i => list[i].kind === kind), share = of.length / n, weight = rank(of.map(i => list[i].weight));
    of.forEach((i, k) => way[i] = start + share * weight[k] * 0.98); start += share;
  }
  for (let k = 0, r = 0.45; k < n;) {
    let gap = 0.6 + 1.9 * (k / n) ** 1.6; r += gap / 2;
    let m = Math.min(n - k, Math.max(1, Math.floor(2 * Math.PI * r / gap)));
    if (n - k - m < m * 0.4) { m = n - k; gap = 2 * Math.PI * r / m; }
    const ring = order.slice(k, k + m).sort((a, b) => way[a] - way[b]); let c = 0, s = 0;
    ring.forEach((i, j) => { const off = 2 * Math.PI * (way[i] - j / m); c += Math.cos(off); s += Math.sin(off); });
    const turn = Math.atan2(s, c) - Math.PI / 2;
    ring.forEach((i, j) => { const t = 2 * Math.PI * j / m + turn; Object.assign(list[i], { x: r * Math.cos(t), y: r * Math.sin(t), size: gap }); });
    k += m; r += gap / 2;
  }
}

/** groups: readScripts().main; rizz: rizzScores(); fixes: the owner's font fixes, or null. Returns how many fonts are on the map (0: no map was written). */
export async function fontMap({ groups, rizz, foundries, fixes, out }) {
  const maker = new Map(foundries.map(f => [f.id, f])), fix = new Map((fixes || []).map(o => [o.font_id, o]));
  const all = (groups.get(HEADLINE) || []).filter(a => rizz[a.f.id] != null && !fix.get(a.f.id)?.hidden), kindOf = a => fix.get(a.f.id)?.category || a.f.category;
  const queue = all.map((a, i) => ({ a, i })), cells = [];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let job; (job = queue.pop());) {
      try {
        const p = await headline(path.join(ROOT, "public/shots", job.a.f.shotId + ".webp"), job.a.box);
        cells[job.i] = { a: job.a, q: await fitted(bigQ(p), SHEETS.q), words: await fitted(quirky(p), SHEETS.words), heads: await fitted(p, SHEETS.heads) };
      } catch (e) { console.warn(`font map: ${job.a.f.id} left out (${e.message})`); }
    }
  }));
  const on = cells.filter(Boolean); if (on.length < FEWEST) return 0;
  const list = on.map(({ a }) => ({ a, rizz: rizz[a.f.id], weight: a.look[0], lean: a.z[0], kind: kindOf(a), near: [[-9, null], [-9, null]], votes: [] }));
  // every pair once: the closest font a step safer and a step bolder, and the nine closest for a font without a kind
  for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) {
    const a = list[i], b = list[j], up = b.rizz - a.rizz, far = Math.abs(up) >= STEP[0] && Math.abs(up) <= STEP[1], vote = !KINDS.includes(a.kind) || !KINDS.includes(b.kind);
    if (!far && !vote) continue;
    const s = alike(a.a, b.a);
    if (far && a.a.f.name !== b.a.f.name) { const d = up > 0 ? 1 : 0; if (s > a.near[d][0]) a.near[d] = [s, j]; if (s > b.near[1 - d][0]) b.near[1 - d] = [s, i]; }
    if (vote) for (const [x, y] of [[a, b], [b, a]]) if (!KINDS.includes(x.kind) && KINDS.includes(y.kind)) x.votes.push([s, y.kind]);
  }
  for (const f of list) if (!KINDS.includes(f.kind)) {
    const count = {}; for (const [, k] of f.votes.sort((a, b) => b[0] - a[0]).slice(0, 9)) count[k] = (count[k] || 0) + 1;
    f.guess = Object.keys(count).sort((a, b) => count[b] - count[a])[0] || "Sans";
  }
  for (const f of list) if (f.guess) f.kind = f.guess;
  place(list);
  const dir = path.join(out, "map"); fs.mkdirSync(dir, { recursive: true });
  const [q, words, heads] = await Promise.all(["q", "words", "heads"].map(name => sheets(name, on.map(c => c[name]), dir)));
  const round = v => Math.round(v * 100) / 100;
  const fonts = list.map(({ a: { f }, ...m }) => {
    const by = maker.get(f.foundryId) || {}, free = !!(f.free === true || f.price?.amount === 0 || (by.tags || []).includes("Free"));
    return { id: f.id, name: fix.get(f.id)?.name || f.name, foundry: by.kind === "Typeface" ? by.by || by.name : by.name || "", kind: m.kind, rizz: m.rizz, x: round(m.x), y: round(m.y), size: round(m.size),
      ...(free ? { free } : f.price?.usd ? { usd: f.price.usd } : {}), safer: m.near[0][1], bolder: m.near[1][1] };
  });
  fs.writeFileSync(path.join(out, "data/map.json"), JSON.stringify({ q: q[0], words, heads, fonts }));
  return fonts.length;
}
