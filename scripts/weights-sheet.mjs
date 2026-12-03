// Contact sheet of a weights pilot: node scripts/weights-sheet.mjs <dir> [rowsPerPage]
// One row per font: today's thumbnail, then each weight frame of its strip, then the italic picture.
// Fonts without a strip are listed at the end with the reason. → <dir>/sheet-1.png, sheet-2.png…
import fs from "node:fs"; import path from "node:path"; import sharp from "sharp";
const dir = process.argv[2], per = +(process.argv[3] || 16);
const rep = JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8"));
const NAMES = { 100: "Thin", 200: "ExtraLight", 300: "Light", 350: "Book", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black", 950: "ExtraBlack", 1000: "ExtraBlack" };
const FW = 250, FH = 100, GAP = 8, LABEL = 22, NAMEW = 230, ROWH = FH + LABEL + 18, COLS = 10; // old + 8 weights + italic
const W = NAMEW + COLS * (FW + GAP) + 24;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const txt = (s, w, h, size = 13, weight = 400, fill = "#121214") => Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><text x="0" y="${size + 2}" font-family="DejaVu Sans, Helvetica, Arial" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(s)}</text></svg>`);
const ok = rep.filter(r => !r.why && (r.frames?.length >= 2 || r.italic != null)), bad = rep.filter(r => !ok.includes(r));
ok.sort((a, b) => a.foundry.localeCompare(b.foundry));
const pages = []; for (let i = 0; i < ok.length; i += per) pages.push(ok.slice(i, i + per));
let n = 0;
for (const [pi, rows] of pages.entries()) {
  const last = pi === pages.length - 1;
  const H = 70 + rows.length * ROWH + (last ? 40 + bad.length * 22 : 0) + 20;
  const comps = [{ input: txt(`Weight strips pilot · page ${pi + 1} of ${pages.length} · ${ok.length} of ${rep.length} fonts got pictures`, W, 30, 18, 700), left: 24, top: 20 },
    { input: txt("Today's thumbnail", FW, 18, 11, 400, "#6b6b72"), left: NAMEW, top: 50 },
    { input: txt("Weights, light → heavy (what the hover steps through)", FW * 4, 18, 11, 400, "#6b6b72"), left: NAMEW + FW + GAP, top: 50 }];
  for (const [ri, r] of rows.entries()) {
    const y = 70 + ri * ROWH, base = path.join(dir, r.id);
    comps.push({ input: txt(r.name, NAMEW - 10, 20, 14, 700), left: 24, top: y + 4 });
    comps.push({ input: txt(r.foundry, NAMEW - 10, 18, 11, 400, "#6b6b72"), left: 24, top: y + 24 });
    comps.push({ input: txt(`${r.how || "faces"}${r.dropped?.length ? ` · ${r.dropped.length} dropped` : ""}`, NAMEW - 10, 18, 11, 400, "#6b6b72"), left: 24, top: y + 42 });
    const cell = async (file, col, label, crop) => {
      let img = file && fs.existsSync(file) ? sharp(file) : null;
      if (img && crop != null) img = sharp(await img.extract({ left: crop * 800, top: 0, width: 800, height: 320 }).png().toBuffer());
      const x = NAMEW + col * (FW + GAP);
      if (img) comps.push({ input: await img.resize(FW, FH).png().toBuffer(), left: x, top: y });
      comps.push({ input: Buffer.from(`<svg width="${FW}" height="${FH}"><rect x=".5" y=".5" width="${FW - 1}" height="${FH - 1}" fill="none" stroke="#cfcfcb"/></svg>`), left: x, top: y });
      comps.push({ input: txt(label, FW, 18, 11, 500, "#121214"), left: x + 2, top: y + FH + 3 });
    };
    await cell(base + ".old.thumb.webp", 0, "today");
    const fr = r.frames || [];
    for (let i = 0; i < fr.length; i++) await cell(base + ".weights.webp", 1 + i, `${NAMES[fr[i]] || ""} ${fr[i]}`, i);
    if (r.italic != null) await cell(base + ".italic.thumb.webp", 9, `Italic ${r.italic}`);
    n++;
  }
  if (last) {
    let y = 70 + rows.length * ROWH + 10;
    comps.push({ input: txt(`No strip (${bad.length}) — these keep today's thumbnail:`, W, 24, 15, 700), left: 24, top: y }); y += 30;
    for (const r of bad) { comps.push({ input: txt(`${r.name} (${r.foundry}): ${r.why || "?"}`.slice(0, 190), W - 40, 20, 12), left: 24, top: y }); y += 22; }
  }
  await sharp({ create: { width: W, height: H, channels: 3, background: "#ededea" } }).composite(comps).png().toFile(path.join(dir, `sheet-${pi + 1}.png`));
}
console.log(`${pages.length} page(s), ${n} fonts with pictures, ${bad.length} without`);
