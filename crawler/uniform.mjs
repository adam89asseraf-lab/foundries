// Uniform specimens: every font shown the same way — same background, same ink, same sentence.
// Runs inside the font's own page (its webfont is already loaded there); nothing is downloaded.

// The sentence under the headline is a short paragraph of three lines, broken by hand ("\n") so every font and every
// weight shows the same lines (a line that rewraps between weights would jump while scrubbing).
export const SAMPLE = {
  latin: { head: "Quirky swamp tigers", body: "Jackdaws love my big sphinx of quartz, and five boxing wizards jump quickly\nover the lazy dog as the brown fox vexes 23 owls in June. Pack my box with\nfive dozen liquor jugs, then watch the quick zebra waltz past grumpy elves." },
  // Hebrew headline: short, with the telling letters א פ ש ק ל ט ס ג ו י ע ח ב מ. It is longer than the Latin one, so the
  // sentence under it is scaled up to stay about as big as the Latin sentence.
  hebrew: { head: "ספגטי שום קלוי בעשבים וחמאה", body: "דג סקרן שט בים מאוכזב ולפתע מצא חברה. עטלף אבק נס דרך מזגן שהתפוצץ כי חם,\nוצייר זקן צבע את הגלים בכחול וזהב, בזמן שהילדים בנו ארמון חול גדול על החוף.\nבערב ישבו כולם סביב המדורה, שרו שירים ישנים וחיכו לשקיעה האדומה של הקיץ.", dir: "rtl", bodyScale: 0.28, gap: "4vh" },
  cyrillic: { head: "Шрифтология", body: "Съешь же ещё этих мягких\nфранцузских булок, да выпей\nже чаю 0123." },
};
// letters-only Hebrew fonts (Elad Type's Tetra: 27 letters, no punctuation or digits): the same text without punctuation,
// tried last and only with a face named like the font
SAMPLE["hebrew-letters"] = { ...SAMPLE.hebrew, head: SAMPLE.hebrew.head.replace(/[\p{P}\p{N}]/gu, ""), body: SAMPLE.hebrew.body.replace(/[\p{P}\p{N}]/gu, "") };

/** Test strings per script: a script counts when the face draws every character of its string. */
export const SCRIPT_TESTS = {
  latin: "AaBbCcGgKkQqRrSsWwXxYyZz",
  "latin-ext": "ĄąČčĘęĞğŁłŃńŐőŘřŚśŞşŠšŰűŹźŽžİı",
  cyrillic: "АБВГДЖЗИЙКЛПФЦЧШЩЫЭЮЯабвгджзийклпфцчшщыэюя",
  greek: "ΑΒΓΔΘΛΞΠΣΦΨΩαβγδθλξπσφψω",
  hebrew: "אבגדהוזחטיכלמנסעפצקרשת",
  arabic: "ابتثجحخدذرزسشصضطظعغفقكلمنهوي",
};
/** Google Fonts subsets → the same names (Cyrillic/Greek "-ext" count as the base script). */
export function scriptsFromSubsets(subsets) {
  const out = new Set();
  for (const s of subsets) { if (["menu", "math", "symbols", "emoji", "music"].includes(s)) continue; out.add(s === "cyrillic-ext" ? "cyrillic" : s === "greek-ext" ? "greek" : s); }
  return [...out];
}

/** Node side: what detectFace looks for: the font's name, plus its page's URL slug as another name when the slug is
 *  the font's own (not the foundry's name, not shared with another font of the foundry). */
export function faceQuery(font, foundry, fonts) {
  const flat = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");
  const slugOf = u => { try { return flat(decodeURIComponent(new URL(u).pathname.split("/").filter(Boolean).pop() || "")); } catch { return ""; } };
  const slug = slugOf(font.url);
  if (slug.length < 6) return font.name;
  const fdy = [foundry?.id, foundry?.name].map(flat).filter(Boolean);
  if (fdy.some(x => x.includes(slug) || slug.includes(x))) return font.name;
  if (fonts.some(o => o.foundryId === font.foundryId && o.id !== font.id && slugOf(o.url) === slug)) return font.name;
  return { name: font.name, alts: [slug] };
}

/** In page: candidate faces for the font on this page, best first (a family named like the font, then the
 *  biggest text). The site's own interface fonts (nav, header, links, buttons, body) only count when named. */
export function detectFace(arg) {
  // arg: the font's name, or { name, alts }: alts are other names for it (its page's URL slug), tried only when the name
  // matches no face (HaGilda names its fonts in Hebrew, "אלפא/Bravo מונו", but its webfonts in Latin, "AlfaBravoMono Regular")
  const fontName = typeof arg === "string" ? arg : arg?.name;
  const alts = (typeof arg === "string" ? [] : arg?.alts || []).filter(Boolean);
  const GENERIC = /^(serif|sans-serif|monospace|system-ui|ui-[a-z-]+|-apple-system|blinkmacsystemfont|cursive|fantasy|emoji|math|arial|helvetica( neue)?|times( new roman)?|georgia|verdana|segoe ui|inherit|initial)$/i;
  const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9֐-׿Ѐ-ӿ]+/g, "");
  const bare = String(fontName || "").replace(/^[A-Z]{2,4}\s+(?=\S)/, ""); // "GT Mechanik", "FKT Rhosyn", "SK Volchok" → the name itself
  const want = norm(bare).slice(0, 6);
  const full = norm(bare);
  // a 2-letter name ("Oz") is too short to find inside a family name, so it must be a whole word of it ("FL Oz", "FLOz-Bold")
  const famWords = fam => String(fam || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9֐-׿]+/);
  const byName = fam => full.length === 2 ? (famWords(fam).includes(full) ? 2 : 0)
    : want.length >= 3 && norm(fam).includes(want) ? (norm(fam).includes(full) ? 2 : 1) : 0; // 2 = the whole name
  // an alt only counts when the whole of it is in the family ("editorserifprohlar" ⊂ "EditorSerifProHLAR Medium"):
  // a prefix would mix up siblings (editorserif/editorsans, alfabravo/alfabravomono)
  const altNorm = alts.map(norm).filter(a => a.length >= 6);
  const byAlt = fam => altNorm.some(a => norm(fam).includes(a)) ? 2 : 0;
  const nameHits = [...document.fonts].some(f => byName(f.family.replace(/^["']|["']$/g, ""))) ||
    [...document.querySelectorAll("body *")].slice(0, 3000).some(el => byName(getComputedStyle(el).fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "")));
  const isNamed = fam => nameHits || !altNorm.length ? byName(fam) : byAlt(fam);
  const first = el => getComputedStyle(el).fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "");
  const bodyFam = first(document.body);
  const siteFams = new Set([bodyFam, ...[...document.querySelectorAll("nav *, header *, footer *")].slice(0, 400).map(first)]);
  const seen = new Map();
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("nav, header, footer, [class*=cookie], [id*=cookie]")) continue;
    // type testers keep their text in inputs/textareas, not text nodes
    const txt = (/^(INPUT|TEXTAREA)$/.test(el.tagName) ? el.value || el.placeholder || "" : [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("")).trim();
    if (txt.length < 2) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity === 0) continue;
    const r = el.getBoundingClientRect(); if (r.width < 5 || r.height < 5) continue;
    const fam = cs.fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "");
    if (!fam || GENERIC.test(fam)) continue;
    const fs = parseFloat(cs.fontSize);
    const key = [fam, cs.fontWeight, cs.fontStyle, cs.fontVariationSettings, cs.fontStretch].join("|");
    const score = fs * fs * Math.min(txt.length, 30) * (fam === bodyFam ? 0.05 : 1); // the site's own text face rarely is the product
    const named = isNamed(fam);
    const prev = seen.get(key);
    if (!prev || score > prev.score) seen.set(key, { fam, weight: cs.fontWeight, style: cs.fontStyle, vars: cs.fontVariationSettings, stretch: cs.fontStretch, fs, score, named, text: txt.slice(0, 30) });
  }
  // how far a family is from the font itself: another design (mono, condensed, stencil…) is far, an italic is a little off
  const DESIGN = ["mono", "condensed", "cond", "compressed", "squeezed", "narrow", "extended", "expanded", "wide", "stencil", "sans", "serif", "slab", "rounded", "round", "soft", "script", "cursive", "outline", "inline", "fono", "duplex"];
  const words = s => String(s || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  const nameWords = new Set(words(fontName));
  const inAlt = x => altNorm.some(a => a.includes(x)); // "mono" in the slug "alfabravomono" is the font's own design
  const off = fam => { const w = words(fam); return 10 * DESIGN.filter(x => w.includes(x) && !nameWords.has(x) && !(isNamed(fam) && !nameHits && inAlt(x))).length + ((w.includes("italic") || w.includes("it") || w.includes("obl") || w.includes("oblique")) && !nameWords.has("italic") ? 1 : 0); };
  for (const c of seen.values()) c.off = off(c.fam) + (c.style !== "normal" ? 1 : 0);
  const all = [...seen.values()].filter(c => c.named || !siteFams.has(c.fam)).sort((a, b) => (b.named - a.named) || (a.off - b.off) || (b.score - a.score));
  const out = all.filter(c => c.named);
  // a loaded webfont named like the font (testers often load it without visible text): take its most regular style
  const loaded = [...document.fonts].filter(f => f.status === "loaded" && isNamed(f.family));
  if (loaded.length) {
    const w = f => { const n = parseInt(f.weight) || 400; return Math.abs(n - 500) + (f.style === "normal" ? 0 : 300); };
    for (const f of loaded.sort((a, b) => (isNamed(b.family) - isNamed(a.family)) || w(a) - w(b)).slice(0, 3))
      out.push({ fam: f.family.replace(/^["']|["']$/g, ""), weight: String(parseInt(f.weight) || 400), style: f.style === "normal" ? "normal" : "italic", vars: "normal", stretch: "normal", named: isNamed(f.family), fromFaces: true, off: off(f.family) + (f.style === "normal" ? 0 : 1) });
  }
  // a face named like the font exists: never fall back to some other face on the page (it would be the wrong font)
  if (!out.length) out.push(...all.filter(c => !c.named).slice(0, 3));
  const key = c => [c.fam, c.weight, c.style].join("|");
  out.sort((a, b) => (b.named - a.named) || (a.off - b.off)); // closest to the font first; a sibling design only as a last resort
  // some foundries (Dinamo) split one font over several @font-face families, "Repro-A", "Repro-B"…, each
  // holding part of the letters: draw with all the parts together
  const famsOnPage = [...new Set([...document.fonts].map(f => f.family.replace(/^["']|["']$/g, "")))];
  for (const c of out) {
    const m = /^(.*)-([A-Z])$/.exec(c.fam);
    if (m) { const parts = famsOnPage.filter(f => new RegExp("^" + m[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "-[A-Z]$").test(f)).sort(); if (parts.length > 1) c.stack = parts; }
  }
  return out.filter((c, i) => out.findIndex(d => key(d) === key(c)) === i).slice(0, 8);
}

/** In page: cover the page with the uniform specimen in this face. */
export async function renderUniform({ face, sample, colors }) {
  document.getElementById("__uni")?.remove();
  // first time: empty the page (its fonts stay loaded) and undo smooth-scroll/transform tricks that would move our layer
  if (!document.documentElement.dataset.uni) {
    document.documentElement.dataset.uni = "1";
    // keep the page's font definitions: some sites (Dinamo) put their @font-face <style> tags in <body>
    try { document.querySelectorAll("body style, body link[rel~=stylesheet]").forEach(n => document.head.append(n)); } catch {}
    try { document.body.replaceChildren(); } catch {}
    const reset = `margin:0;padding:0;transform:none;filter:none;contain:none;perspective:none;overflow:hidden;width:100vw;height:100vh;position:static;background:${colors.bg}`;
    for (const el of [document.documentElement, document.body]) for (const decl of reset.split(";")) { const [k, v] = decl.split(":"); el.style.setProperty(k, v, "important"); }
    document.scrollingElement.scrollTop = 0; document.scrollingElement.scrollLeft = 0;
  }
  const box = document.createElement("div"); box.id = "__uni";
  box.style.cssText = `position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;background:${colors.bg};color:${colors.ink};display:flex;flex-direction:column;justify-content:center;gap:${sample.gap || "6vh"};padding:0 7vw;box-sizing:border-box;overflow:hidden`;
  box.dir = sample.dir || "ltr";
  // every font in its regular upright style (the closest real one if it has none; never faked)
  const fams = (face.stack || [face.fam]).map(f => `"${f}"`).join(",");
  const font = `font-family:${fams},serif;font-weight:400;font-style:normal;font-synthesis:none;font-variation-settings:${face.axes || "normal"};font-stretch:normal;font-feature-settings:normal;text-transform:none;letter-spacing:0;word-spacing:normal;margin:0;white-space:nowrap;font-kerning:normal`;
  const fitTo = "align-self:flex-start;width:max-content;max-width:none";
  const head = document.createElement("div"); head.id = "__uni_h"; head.textContent = sample.head; head.style.cssText = font + `;${fitTo};line-height:1.05;font-size:100px`;
  const body = document.createElement("div"); body.id = "__uni_b"; body.textContent = sample.body; body.style.cssText = font + `;${fitTo};line-height:1.3;font-size:40px;white-space:pre`;
  box.append(head, body); document.documentElement.append(box);
  await document.fonts.ready;
  // fit: the big word fills the width (but never taller than ~42% of the screen); the paragraph's longest line fits the width
  const W = innerWidth * 0.86;
  const hs = Math.min(100 * W / head.scrollWidth, innerHeight * 0.5);
  head.style.fontSize = hs + "px";
  const bs = Math.min(hs * (sample.bodyScale || 0.22), 40 * W / body.scrollWidth);
  body.style.fontSize = bs + "px";
  return { hs: Math.round(hs), bs: Math.round(bs) };
}

/** Node side: variable-font axes a font's name asks for, as font-variation-settings ("" = none).
 *  Width siblings ("Zed Display Compressed", "Greta Sans Extended") often share one variable font with their
 *  regular; without this every sibling is drawn at the default width and the cards look identical. A face
 *  without the axis ignores it, and values outside the font's range are clamped to its nearest width. */
export function axesFor(name) {
  const n = " " + String(name || "").toLowerCase().replace(/[-_]+/g, " ") + " ";
  const W = [[/ (extra|ultra) (compressed|condensed) /, 50], [/ compressed /, 62.5], [/ (semi|demi) (condensed|compressed) /, 87.5],
    [/ condensed | cond /, 75], [/ compact /, 81], [/ narrow /, 87.5], [/ (semi|demi) (wide|extended|expanded) /, 112.5],
    [/ (extra|ultra) (wide|extended|expanded) /, 150], [/ wide | extended | expanded /, 125]];
  const out = [];
  const w = W.find(([re]) => re.test(n)); if (w) out.push(`"wdth" ${w[1]}`);
  if (/ round(ed)? /.test(n)) out.push(`"ROND" 100`, `"rond" 100`);
  return out.join(", ");
}

/** In page: is this face a placeholder? Some shops (fontdue) load a "… fallback" face, covering every character, that
 *  draws each one as the same dot until the real font arrives; Chrome counts it as the webfont, so fallbackGlyphs passes.
 *  Draws a few capitals and digits (from `text` when it has them) and a surely-missing character: when most of them
 *  come out with the same ink as each other or as the missing one (.notdef), or with no ink at all, it's a placeholder. */
export async function placeholderFace({ stack, text }) {
  const fams = stack.map(f => `"${f}"`).join(",");
  const pool = [...new Set([...String(text || "")].filter(ch => /[\p{Lu}\p{Nd}\p{Lo}]/u.test(ch)))];
  const chars = (pool.length >= 6 ? pool : [..."AHMORSW0123"]).slice(0, 12);
  try { await document.fonts.load(`400 48px ${fams}`, chars.join("")); } catch {}
  const c = document.createElement("canvas"); c.width = c.height = 80;
  const x = c.getContext("2d", { willReadFrequently: true });
  const ink = ch => {
    x.clearRect(0, 0, 80, 80); x.font = `400 48px ${fams}, serif`; x.fillStyle = "#000"; x.fillText(ch, 12, 60);
    const d = x.getImageData(0, 0, 80, 80).data; let h = 0, n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 127) { n++; h = (Math.imul(h, 31) + i) | 0; }
    return n ? n + ":" + h : "";
  };
  const miss = ink("\u{10FFFD}");
  const got = chars.map(ink);
  const real = got.filter(g => g && g !== miss);
  return real.length === 0 || new Set(real).size < Math.ceil(chars.length / 2);
}

/** In page: does this face draw many different letters of `text` as one and the same shape? Some fonts (Elad Type's Oselka)
 *  carry an empty box for every letter they lack: Chrome counts it as drawn by the webfont, so fallbackGlyphs passes.
 *  Capitals and small letters of one letter count once (they may look alike); I, l and 1 may too, so it takes four. */
export function repeatedShape({ stack, text }) {
  const c = document.createElement("canvas"); c.width = c.height = 80;
  const x = c.getContext("2d", { willReadFrequently: true }), shapes = new Map();
  x.font = `400 48px ${stack.map(f => `"${f}"`).join(",")}, serif`;
  for (const ch of new Set([...text].filter(ch => /\p{L}/u.test(ch)))) {
    x.clearRect(0, 0, 80, 80); x.fillText(ch, 12, 60);
    const d = x.getImageData(0, 0, 80, 80).data; let h = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 127) h = (Math.imul(h, 31) + i) | 0;
    if (!shapes.has(h)) shapes.set(h, new Set());
    shapes.get(h).add(ch.toLowerCase());
  }
  return [...shapes.values()].some(s => s.size >= 4);
}

/** Node side: which fonts Chrome actually used to draw the specimen (from the DevTools protocol).
 *  Returns the number of glyphs drawn by anything other than the page's own webfont (0 = full coverage). */
export async function fallbackGlyphs(cdp) {
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  let n = 0;
  for (const sel of ["#__uni_h", "#__uni_b"]) {
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: sel });
    if (!nodeId) return Infinity;
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
    n += fonts.filter(f => !f.isCustomFont).reduce((a, f) => a + f.glyphCount, 0);
  }
  return n;
}
// A face that is plainly some other design or font: drawing with it would show the wrong font.
const SIBLING = ["mono", "monospace", "monospaced", "stencil", "outline", "inline"]; // a different design of the family
const FILLER = new Set(["type", "types", "typeface", "typefaces", "font", "fonts", "family", "the", "about", "discover", "buy", "variable", "vf", "display",
  "text", "studio", "foundry", "shop", "design", "pro", "prohl", "hlar", "std", "new", "neue", "collection", "classic", "regular", "book", "medium", "bold",
  "light", "thin", "black", "heavy", "extra", "semi", "demi", "italic", "roman", "upright", "grotesk", "grotesque", "sans", "serif", "web", "preview"]);
const wordsOf = s => String(s || "").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()
  .normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
const keyWords = s => wordsOf(s).filter(x => x.length >= 4 && !FILLER.has(x) && !/^\d+$/.test(x));
const hit = (fw, x) => fw === x || (x.length >= 5 && fw.length >= 5 && (fw.startsWith(x) || x.startsWith(fw)));
/** Node side: why `face` can't be this font (another design of the family, the foundry's site font, or another font of the foundry), or null. */
export function wrongFace(face, font, foundry, fonts) {
  const fwords = wordsOf(face);
  const own = [...new Set([...keyWords(font.name), ...keyWords(font.id.split("--").slice(1).join("-"))])];
  const named = own.some(o => fwords.some(fw => hit(fw, o)) || fwords.join("").includes(o));
  const nameAll = new Set([...wordsOf(font.name), ...wordsOf(font.id)]);
  const sib = SIBLING.find(x => fwords.includes(x) && !nameAll.has(x) && !(x.startsWith("mono") && font.category === "Mono"));
  if (sib) return `a ${sib} sibling, not this design`;
  if (named) return null;
  const fdw = [...new Set([...keyWords(foundry.name), ...keyWords(foundry.id)])];
  if (fdw.some(x => fwords.some(fw => hit(fw, x)))) return "named after the foundry (its site font)";
  // a face that IS a font of another foundry or library (Manrope, Inter… from Google Fonts) is the shop's interface font
  const flat = s => wordsOf(s).join("");
  const fflat = fwords.join(""), self = [font.name, font.name.replace(/^[A-Z]{2,4}\s+(?=\S)/, ""), font.id.split("--").slice(1).join("-")].map(flat);
  const other = fflat.length >= 3 && !self.some(s => s.startsWith(fflat) || fflat.startsWith(s)) &&
    fonts.find(o => o.foundryId !== font.foundryId && flat(o.name) === fflat);
  if (other) return `another foundry's font (${other.name}), the site's own font`;
  for (const o of fonts) {
    if (o.foundryId !== font.foundryId || o.id === font.id) continue;
    const x = keyWords(o.id.split("--").slice(1).join("-")).find(x => !fdw.includes(x) && !own.includes(x));
    if (x && fwords.some(fw => hit(fw, x))) return `another font of this foundry (${o.name})`;
  }
  return null;
}
