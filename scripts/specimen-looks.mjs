// How each uniform Latin specimen looks, measured from its picture, so Blind Taste Test can pair fonts that have
// a lot in common (a fair fight: two light condensed sans, not a hairline against a black slab).
// Every uniform specimen sets "Quirky swamp tigers" fitted to the width, in black on white (crawler/uniform.mjs),
// so three numbers from the headline describe the letters:
//   weight  — share of the headline's box that is ink (light → heavy)
//   width   — headline height / width (wide → condensed: a narrow font fitted to the width grows taller)
//   xheight — x-height band / full height (small x-height → large)
// It also records where that headline sits in the picture (left, top, right, bottom as shares of the picture),
// so Pair or Dare can cut it out and use a premium font as its headline without any new images.
// Run by scripts/build-site.mjs (writes data/looks.json into the site). For the local preview:
//   node scripts/specimen-looks.mjs data/looks.json
import fs from "node:fs"; import path from "node:path"; import sharp from "sharp";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

export async function measure(file) {
  const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, ink = i => data[i] < 200;   // hairlines turn grey when scaled down
  const rows = new Array(H).fill(0), dark = new Array(H).fill(0);   // inked pixels per row, and how much ink
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = data[y * W + x]; if (v < 200) rows[y]++; dark[y] += (255 - v) / 255; }
  // blocks of inked rows; gaps of a few rows (the dot of an i) don't split a block
  const blocks = []; let cur = null, blank = 0;
  for (let y = 0; y < H; y++) {
    if (rows[y]) { if (!cur || blank > Math.max(4, (y - cur.top) * 0.12)) blocks.push(cur = { top: y, bottom: y, ink: 0 }); cur.bottom = y; cur.ink += dark[y]; blank = 0; }
    else blank++;
  }
  const head = blocks.sort((a, b) => b.ink - a.ink)[0];
  if (!head || head.bottom - head.top < 10) return null;
  let left = W, right = 0;
  for (let y = head.top; y <= head.bottom; y++) for (let x = 0; x < W; x++) if (ink(y * W + x)) { if (x < left) left = x; if (x > right) right = x; }
  const h = head.bottom - head.top + 1, w = right - left + 1;
  // x-height band: the rows every lowercase letter crosses. Measured against a typical busy row, not the busiest one,
  // because in a hairline font the few rows along the horizontal strokes are far busier than the rest.
  const band = rows.slice(head.top, head.bottom + 1), busy = [...band].sort((p, q) => p - q)[Math.floor(band.length * 0.75)];
  const xh = band.filter(n => n >= busy * 0.5).length;
  const r = n => Math.round(n * 1000) / 1000;
  const f = n => Math.round(n * 10000) / 10000;
  return { weight: r(head.ink / (h * w)), width: r(h / w), xheight: r(xh / h), box: [f(left / W), f(head.top / H), f((right + 1) / W), f((head.bottom + 1) / H)] };
}

/** fonts: data.json fonts. Returns { fontId: [weight, width, xheight, left, top, right, bottom] } for the uniform Latin specimens. */
export async function specimenLooks(fonts) {
  const out = {};
  for (const f of fonts) {
    if (f.shot !== "uniform" || f.uniformScript !== "latin" || !f.shotId) continue;
    const file = path.join(ROOT, "public/shots", f.shotId + ".thumb.webp");
    if (!fs.existsSync(file)) continue;
    try { const m = await measure(file); if (m) out[f.id] = [m.weight, m.width, m.xheight, ...m.box]; } catch (e) {}
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data/data.json"), "utf8"));
  const t = Date.now(), looks = await specimenLooks(data.fonts);
  console.log(`${Object.keys(looks).length} specimens measured in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(looks));
}
