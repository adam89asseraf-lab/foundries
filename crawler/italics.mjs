// Italics: does a font family come with italic (or oblique) styles?
// Free fonts: exact, from the Google Fonts / Fontshare catalogues. Foundry pages: evidence found on the font's own page.
// Result per font: true | false | unknown (not written). `false` is only written with positive proof of an upright-only
// style list, because a page that shows no italic usually just hides it (lazy faces, style dropdowns).

/** Name says it itself: "Ottavio Italic", "Foo Oblique". */
export const nameHasItalic = name => /\b(italics?|oblique|kursiv|slanted)\b/i.test(String(name || ""));

/** In page. Returns { italic: number, upright: number, how: string[] }. */
export function italicEvidence({ name, face, named }) {
  const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "");
  const words = s => String(s || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  const DESIGN = ["mono", "condensed", "cond", "compressed", "narrow", "extended", "expanded", "wide", "stencil", "sans", "serif", "slab", "rounded", "round", "soft", "script", "outline", "inline", "display", "text", "headline", "titling", "poster", "caps", "small", "fine"];
  const bare = String(name || "").replace(/^[A-Z]{2,4}\s+(?=\S)/, "");
  const full = norm(bare), nameWords = new Set(words(bare));
  // a family belongs to this font when it is the detected face, or starts with the font's whole name and adds no other design word (Foo vs Foo Mono)
  const mine = fam => {
    const n = norm(fam);
    if (named && face && fam === face) return true;
    if (full.length < 3 || !n.includes(full)) return false;
    return !words(fam).some(w => DESIGN.includes(w) && !nameWords.has(w));
  };
  const ITAL_NAME = /italic|oblique|kursiv|slanted|[-_ ](it|ital|obl)(?=[-_. ]|$)|(?<=[a-z])(it|ital)(?=\.(woff2?|otf|ttf)|$)/i;
  const hits = [];
  const seen = new Set();
  const add = (fam, style, src) => {
    if (!mine(fam)) return;
    const key = [fam, style, src].join("|"); if (seen.has(key)) return; seen.add(key);
    const file = String(src || "").replace(/[?#].*$/, "").split("/").pop();
    hits.push(/italic|oblique/i.test(style || "") || ITAL_NAME.test(fam) || ITAL_NAME.test(file));
  };
  try { for (const ff of document.fonts) add(String(ff.family).replace(/^["']|["']$/g, ""), ff.style, ""); } catch {}
  const rule = r => { if (r.type === CSSRule.FONT_FACE_RULE) add(r.style.getPropertyValue("font-family").replace(/^["']|["']$/g, ""), r.style.getPropertyValue("font-style"), r.style.getPropertyValue("src"));
                      else if (r.cssRules) for (const c of r.cssRules) rule(c); };
  for (const sh of document.styleSheets) { try { for (const r of sh.cssRules) rule(r); } catch {} }
  // style lists in the page text: whole entries only ("Bold Italic"), never prose
  const body = [...document.querySelectorAll("body *")].filter(e => !e.closest("nav, header, footer, script, style, noscript") && !e.children.length)
    .map(e => e.innerText || e.textContent || "").join("\n");
  const W = "(?:extra|ultra|semi|demi|extra-|ultra-)?[ -]?(?:thin|hairline|light|regular|book|medium|bold|black|heavy|roman|normal|upright)";
  const itRe = new RegExp(`^(?:${W}[ -]?)?(?:italic|oblique|slanted|kursiv|slant)$|^(?:italic|oblique)\\s*(?:${W})?$`, "i");
  const upRe = new RegExp(`^${W}$`, "i");
  const itSet = new Set(), upSet = new Set();
  for (const piece of body.split(/[\n,;·•|/]+/)) { const t = piece.trim().replace(/\s+/g, " "); if (!t || t.length > 30) continue; if (itRe.test(t)) itSet.add(t.toLowerCase()); else if (upRe.test(t)) upSet.add(t.toLowerCase()); }
  return { italic: hits.filter(Boolean).length + itSet.size, upright: hits.filter(x => !x).length + upSet.size, how: [hits.filter(Boolean).length ? "faces" : "", itSet.size ? "list" : ""].filter(Boolean), faces: hits.length, list: itSet.size };
}

/** true / false / null (unknown) from the evidence. */
export function decideItalics(ev) {
  if (ev.italic > 0) return true;
  if (ev.faces >= 3 || ev.upright >= 3) return false; // several named styles seen, none italic
  return null;
}
