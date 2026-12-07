// Weight strips: the uniform specimen drawn in every weight the font's own page offers (up to 8), plus one
// Regular Italic picture for the Italics filter. Runs inside the font's page like uniform.mjs: it only draws with the
// webfonts that page declares (asking it to load ones its type tester loads on demand); nothing is downloaded or kept
// except the screenshots.

export const MAX_FRAMES = 8;

/** In page: the faces of `fam`'s family on this page, by weight.
 *  Same family with several weights, a variable weight range, or sibling families named like it with only a weight
 *  word changed ("k-calibre-light" → "k-calibre-bold"). A family with another design word (Condensed, Mono…) or a
 *  name we can't read a weight from is left out. Returns { upright: [{w, fam, css, style, vf}], italic, how }. */
export function weightFaces({ fam, stack }) {
  const unq = s => String(s || "").replace(/^["']|["']$/g, "");
  const W = { hairline: 100, thin: 100, th: 100, extralight: 200, ultralight: 200, xlight: 200, light: 300, lt: 300, book: 350, regular: 400, rg: 400, reg: 400, normal: 400, roman: 400,
    rmn: 400, upright: 400, medium: 500, md: 500, med: 500, semibold: 600, demibold: 600, demi: 600, sb: 600, bold: 700, bd: 700, extrabold: 800, ultrabold: 800, xbold: 800, heavy: 900, black: 900, blk: 900, hv: 900, fat: 900 };
  const ITAL = new Set(["italic", "italics", "oblique", "it", "its", "ital", "obl", "kursiv", "slanted"]);
  const PRE = new Set(["extra", "ultra", "semi", "demi", "x"]);
  const tokens = s => {
    const raw = unq(s).replace(/\.(woff2?|otf|ttf)$/i, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
    const out = [];
    for (let i = 0; i < raw.length; i++) { if (PRE.has(raw[i]) && raw[i + 1] && W[raw[i] + raw[i + 1]]) { out.push(raw[i] + raw[i + 1]); i++; } else out.push(raw[i]); }
    return out;
  };
  const parse = s => {
    const t = tokens(s);
    let w = null, ital = false; const base = [];
    for (const x of t) { if (W[x] != null) w = W[x]; else if (ITAL.has(x)) ital = true; else base.push(x); }
    return { w, ital, base: base.join(" ") };
  };
  const cssW = v => { const n = parseInt(v); return Number.isFinite(n) ? n : 400; };
  const faces = [];
  try { for (const f of document.fonts) faces.push({ fam: unq(f.family), weight: String(f.weight || "normal"), style: String(f.style || "normal") }); } catch {}
  const me = parse(fam);
  const upright = new Map(), italics = [];
  const add = (map, w, fr) => { if (!map.has(w)) map.set(w, fr); };
  let vfRange = null;
  for (const f of faces) {
    const same = f.fam === fam;
    const sib = !same && me.base.length >= 3 && parse(f.fam).base === me.base;
    if (!same && !sib) continue;
    const p = parse(f.fam), isIt = /italic|oblique/.test(f.style) || p.ital;
    const range = /^(\d+)\s+(\d+)$/.exec(f.weight.trim());
    if (range) { // a variable weight axis
      const lo = +range[1], hi = +range[2];
      if (!isIt && same) vfRange = [lo, hi];
      if (isIt) italics.push({ w: Math.min(Math.max(400, lo), hi), fam: f.fam, css: String(Math.min(Math.max(400, lo), hi)), style: /italic|oblique/.test(f.style) ? "italic" : "normal", vf: true });
      else if (!same) for (let w = 100; w <= 900; w += 100) if (w >= lo && w <= hi) add(upright, w, { w, fam: f.fam, css: String(w), style: "normal", vf: true });
      continue;
    }
    const d = cssW(f.weight);
    // the weight: the face's own CSS weight, else the weight word in its name, else (only the font's own family) Regular
    const w = d !== 400 ? d : p.w != null ? p.w : same ? 400 : sib && p.base === me.base && !tokens(f.fam).some(x => W[x] != null) ? 400 : null;
    if (w == null) continue;
    const fr = { w, fam: f.fam, css: String(d), style: /italic|oblique/.test(f.style) ? "italic" : "normal", vf: false };
    if (isIt) italics.push(fr); else add(upright, w, fr);
  }
  let how = upright.size > 1 ? "faces" : "";
  // a variable font whose weights the CSS doesn't spell out: draw 100…900 and let identical frames drop out later.
  // Also when a few static faces sit beside it (some sites load both): whichever gives more weights wins.
  if (upright.size < 9 && !me.ital) { // (never draw the "upright" weights with an italic face)
    let range = vfRange;
    if (!range) {
      try {
        const span = document.createElement("span"); span.textContent = "Hamburgefonstiv";
        span.style.cssText = `position:absolute;left:-9999px;top:0;font-family:${(stack || [fam]).map(f => `"${f}"`).join(",")},monospace;font-size:60px;white-space:nowrap;font-synthesis:none`;
        document.documentElement.append(span);
        const wid = v => { span.style.fontVariationSettings = `"wght" ${v}`; return span.getBoundingClientRect().width; };
        const a = wid(100), b = wid(900); span.remove();
        if (Math.abs(a - b) > 1) range = [100, 900];
      } catch {}
    }
    const vfw = range ? [100, 200, 300, 400, 500, 600, 700, 800, 900].filter(w => w >= range[0] && w <= range[1]) : [];
    if (vfw.length > upright.size) {
      upright.clear();
      for (const w of vfw) upright.set(w, { w, fam, css: String(w), style: "normal", vf: true });
      how = "variable";
    }
  }
  const up = [...upright.values()].sort((a, b) => a.w - b.w);
  const it = italics.sort((a, b) => Math.abs(a.w - 400) - Math.abs(b.w - 400) || a.w - b.w)[0] || null;
  return { upright: up, italic: it, how, faces: faces.length };
}

/** In page: draw one frame on the uniform layer (made by renderUniform) in this face; size: {hs, bs} to use. */
export async function drawFrame({ frame, stackOf, size, text, base }) {
  const fams = (stackOf || [frame.fam]).map(f => `"${f}"`).join(",") + ",serif";
  const els = ["__uni_h", "__uni_b"].map(id => document.getElementById(id));
  if (els.some(el => !el)) return false;
  for (const el of els) {
    el.style.fontFamily = fams; el.style.fontWeight = frame.css; el.style.fontStyle = frame.style;
    el.style.fontVariationSettings = frame.vf ? `"wght" ${frame.w}` : "normal";
    if (size) el.style.fontSize = (el.id === "__uni_h" ? size.hs : size.bs) + "px";
    el.style.transform = "none";
  }
  try { await document.fonts.load(`${frame.style === "italic" ? "italic " : ""}${frame.css} 100px ${fams}`, text); } catch {}
  await document.fonts.ready;
  // Each weight sits on the same baseline. Separate font files per weight can carry different vertical metrics, which
  // would move the line up or down between frames (the words jump while scrubbing): measure where the baseline falls
  // in its line (a zero-size marker sits on it) and shift the line to where the Regular's falls (`base`).
  const at = [];
  for (const el of els) {
    let mk = el.querySelector(":scope > .__bl");
    if (!mk) { mk = document.createElement("span"); mk.className = "__bl"; mk.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline"; el.prepend(mk); }
    at.push(mk.getBoundingClientRect().bottom - el.getBoundingClientRect().top);
  }
  if (base) els.forEach((el, i) => { const d = base[i] - at[i]; if (Math.abs(d) > 0.25) el.style.transform = `translateY(${d.toFixed(2)}px)`; });
  return at;
}

/** In page: one font size for every frame, so the words keep their place: the Regular fit, made smaller only when
 *  a heavier (wider) weight would run past the edge; a weight far wider than that is left out (tooWide). */
export async function sizeForFrames({ frames, stacks, text, restAt = -1 }) {
  const h = document.getElementById("__uni_h"), b = document.getElementById("__uni_b");
  const hs0 = parseFloat(h.style.fontSize), bs0 = parseFloat(b.style.fontSize);
  const room = innerWidth * 0.86; // the same width renderUniform fits the Regular to (7% margins each side)
  const wh = [], wb = []; // how wide each frame's headline and sentence are; 1 = exactly fills the room
  for (const fr of frames) {
    const fams = (stacks[fr.fam] || [fr.fam]).map(f => `"${f}"`).join(",") + ",serif";
    try { await document.fonts.load(`${fr.style === "italic" ? "italic " : ""}${fr.css} 100px ${fams}`, text); } catch {}
    for (const el of [h, b]) { el.style.fontFamily = fams; el.style.fontWeight = fr.css; el.style.fontStyle = fr.style; el.style.fontVariationSettings = fr.vf ? `"wght" ${fr.w}` : "normal"; }
    wh.push(h.scrollWidth / room); wb.push(b.scrollWidth / room);
  }
  // All frames share one size so the words sit still while scrubbing; the headline and the sentence are sized apart,
  // so a sentence that already fills the width (condensed fonts, held back by their height) never shrinks the headline.
  // A weight whose headline is far wider than the Regular's (a family that widens as it gets bolder, or a broken
  // weight) would shrink every frame, the resting picture too, so it is left out instead (tooWide).
  const MIN_FIT = 0.75, MIN_FIT_BODY = 0.5; // in here, not at module level: this function runs inside the page
  const tooWide = [];
  let needH = 1, needB = 1;
  frames.forEach((fr, i) => {
    if (i !== restAt && (wh[i] > 1 / MIN_FIT || wb[i] > 1 / MIN_FIT_BODY)) { tooWide.push(i); return; }
    needH = Math.max(needH, wh[i]); needB = Math.max(needB, wb[i]);
  });
  return { hs: +(hs0 / needH).toFixed(2), bs: +(bs0 / needB).toFixed(2), tooWide };
}

/** Up to 8 frames: keep the lightest and the heaviest, the rest spread evenly between. */
// the least-used weights go first when there are more than 8 (ExtraBold, ExtraLight…); Light, Regular, Medium, Bold stay
const DROP_FIRST = [800, 200, 350, 950, 150, 250, 450, 550, 650, 750, 850, 600, 900, 100, 500, 300, 700, 400];
export function pickFrames(list, n = MAX_FRAMES, wOf = x => x.w ?? x.s?.fr?.w) {
  const out = list.slice();
  while (out.length > n) {
    const inner = out.slice(1, -1); // the lightest and the heaviest always stay
    let i = -1;
    for (const w of DROP_FIRST) { i = inner.findIndex(x => wOf(x) === w); if (i >= 0) break; }
    out.splice((i >= 0 ? i : Math.floor(inner.length / 2)) + 1, 1);
  }
  return out;
}

/** The frame shown at rest: the weight closest to Regular (400). */
export const restFrame = list => list.reduce((a, b) => Math.abs(b.w - 400) < Math.abs(a.w - 400) ? b : a, list[0]);

/** A page that loads a free font (Google Fonts / Fontshare) in all its weights plus its Regular Italic. */
export function weightsHtml(g) {
  const w = g.weights?.length ? g.weights : [400];
  const it = g.italics ? w.reduce((a, b) => Math.abs(b - 400) < Math.abs(a - 400) ? b : a) : null;
  const fam = g.family.replace(/ /g, "+");
  const links = g.provider === "fontshare"
    ? [`https://api.fontshare.com/v2/css?f[]=${g.slug}@${[...w, ...(it ? [it + 1] : [])].join(",")}&display=block`]
    : [`https://fonts.googleapis.com/css2?family=${fam}:wght@${w.join(";")}&display=block`, ...(it ? [`https://fonts.googleapis.com/css2?family=${fam}:ital,wght@1,${it}&display=block`] : [])];
  return `<!doctype html><html><head><meta charset="utf-8">${links.map(l => `<link rel="stylesheet" href="${l}">`).join("")}
<style>html,body{margin:0;background:#fff}</style></head><body><script>
(async () => { const ws = ${JSON.stringify(w)}, it = ${JSON.stringify(it)}, f = ${JSON.stringify(JSON.stringify(g.family))};
  await Promise.all([...ws.map(x => document.fonts.load(x + " 40px " + f, "Quirky")), ...(it ? [document.fonts.load("italic " + it + " 40px " + f, "Quirky")] : [])].map(p => p.catch(() => {})));
  document.body.dataset.ready = "1"; })();
</script></body></html>`;
}
