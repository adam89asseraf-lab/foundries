// Catalogue discovery: which links on a foundry's site are its font pages.
// Used by crawl.mjs (discover / release check) and scripts/catalog-audit.mjs.
import { slugify } from "./store.mjs";
import { open } from "./browser.mjs";
import { discoverLinks, hideCookieBanners } from "../snippets.mjs";

const sleep = ms => new Promise(r => setTimeout(r, ms));

export const KW = /font|type|famil|product|collection|catalog|retail|fonderie|^l$|(^|\/)(l|shop|store|p)(\/|\*|$)/i;
export const EXCL = /trial|licen[cs]e|eula|blog|journal|news|gift|merch|cart|checkout|account|log-?in|sign-?in|about|contact|faq|terms|privacy|shipping|in-use|cookie|support|newsletter|press|jobs|career|imprint|impressum|legal|refund|apparel|t-shirt|tote|poster-shop|specimen-pdf|\.(zip|pdf)$/i;
export const BUNDLE = /bundle|collection-pack|complete-family-pack|\bpack\b/i;
// top-level pages that are site sections, not fonts
export const NAV = /^(home|index|about|studio|customs?|contact|info|information|shop|shop-new|store|typefaces|fonts|type|trials?|trial-fonts|licen[cs]es?|licensing|eula|faqs?|privacy|privacy-policy|terms.*|cart|basket|bag|account|login|dashboard|checkout|work|projects|services|research|journal|blog|news|editorial|press.*|designers|articles|legal.*|editor|wiki|inuse|fontsinuse|fonts?-in-use|font-in-use|mockups|branding|free-fonts|type-tester|tester|tips|technical-specifications|irregular|disclaimer|imprint|search|newsletter|events|students|hardware|client-work|customize-fonts|collections|pages|products|downloads?|team|people|specimens?|catalogue|catalog|library|retail|[a-z]{2}(-[a-z]{2})?)$/i;

export function pickFonts(r, cfg) {
  const excl = (cfg.exclude || []).map(s => new RegExp(s, "i"));
  const bad = l => { const p = new URL(l.u).pathname; return EXCL.test(p) || EXCL.test(l.t) || excl.some(re => re.test(l.u) || re.test(l.t)); };
  const dedupe = ls => { const seen = new Set(); return ls.filter(l => !seen.has(l.u) && seen.add(l.u)); };
  let links = [];
  if (cfg.fontLinkPattern) {
    const re = new RegExp(cfg.fontLinkPattern, "i");
    links = dedupe(r.all.filter(l => re.test(l.u)));
  } else {
    const kwGroups = r.groups.filter(g => KW.test(g.k) && !EXCL.test(g.k));
    const best = gs => gs.filter(g => g.links.some(l => !bad(l))).sort((a, b) => b.n - a.n)[0];
    // 1) parent-path group with a font-ish name, 2) same for /a/<id>/<slug> prefixes,
    // 3) fonts living at top-level paths (/gela, /sk_saturnika), 4) a lone product page
    const top = dedupe(r.all.filter(l => { const p = new URL(l.u).pathname.split("/").filter(Boolean); return p.length === 1 && !NAV.test(p[0]); }));
    const g = best(kwGroups.filter(g => !g.k.endsWith("/*") && g.n >= 2)) || best(kwGroups.filter(g => g.k.endsWith("/*") && g.n >= 2));
    if (g) links = g.links;
    else if (top.filter(l => !bad(l)).length >= 3) links = top;
    else { const one = best(kwGroups.filter(g => !g.k.endsWith("/*"))); if (one) links = one.links; }
  }
  links = links.filter(l => !bad(l));
  const nonBundle = links.filter(l => !BUNDLE.test(new URL(l.u).pathname) && !BUNDLE.test(l.t));
  return nonBundle.length ? nonBundle : links; // keep bundles only if bundles are all there is
}

export const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };
export const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; return h.toString(36); };
export const CTA = /^(explore|view|buy|shop|more|discover|see|try|details|learn more|read more|open|go|font|fonts|typeface|new)$/i;
// words that buttons put in front of a font name ("Go to Aeonik Soft", "TRY IT FREE Yapari", "Discover Ribes")
const LEAD = /^(go|to|try|it|free|explore|view|buy|shop|more|discover|see|details|open|new|font|update|updated|learn|read|●)$/i;
export function nameFor(text, slug) {
  const words = String(text || "").replace(/[→↗›»]/g, " ").trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && /^\d+$/.test(words[0])) words.shift(); // "6 Cyan Mono", catalogue ids
  slug = slug.replace(/^\d{4,}-/, "");
  // shortest leading run of words whose slug ends with the URL slug ("ABC Areal Explore" + areal -> "ABC Areal").
  // Also tried without button words in front ("Discover Ribes family" -> "Ribes"; "Shop Sans" stays, as nothing is dropped
  // unless the rest still matches the URL) and without list punctuation after ("Graphik Arabic, Armenian" -> "Graphik Arabic").
  const lead = words.findIndex(w => !LEAD.test(w));
  const bare = lead > 0 ? words.slice(lead) : null;
  const runsOf = ws => Array.from({ length: Math.min(ws.length, 8) }, (_, k) => ws.slice(0, k + 1).join(" ").replace(/[,;:]+$/, ""));
  const hit = (ws, test) => ws && runsOf(ws).find(r => { const s = slugify(r), glued = s.replace(/-(\d+)$/, "$1"); return test(s, glued); });
  // a trailing number in the URL is part of the name when the text has it too: "Heaven 09" for /fonts/heaven09, not "Heaven"
  const full = (s, glued) => s === slug || s.endsWith("-" + slug) || glued === slug || glued.endsWith("-" + slug);
  const loose = s => s === slug.replace(/\d+$/, "");
  const exact = hit(bare, full) || hit(words, full) || hit(bare, loose) || hit(words, loose);
  if (exact) return exact;
  const t = words.join(" ");
  // Hebrew/Arabic/Cyrillic names: use the link text when the URL isn't Latin, or when the text also carries
  // a Latin word from the URL ("ראפידה Rapida" for /rapidaheblatar). Skip glyph samples like "א".
  if (t && t.length >= 3 && t.length <= 40 && /[\u0590-\u05FF\u0600-\u06FF\u0400-\u04FF]{2,}/.test(t) && !CTA.test(t)) {
    const latin = (t.match(/[A-Za-z]{3,}/g) || []).map(w => w.toLowerCase());
    if (/^x[0-9a-z]+$/.test(slug) || latin.some(w => slug.replace(/-/g, "").includes(w))) return t;
  }
  const slugIsWordy = /[a-z]{3,}/.test(slug) && !/^x[0-9a-z]+$/.test(slug);
  if (t && t.length <= 32 && /\p{L}/u.test(t) && !CTA.test(t) && !slugIsWordy) return t;
  return slug.replace(/[_-]+/g, " ").replace(/\d+$/, "").trim().split(" ").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

// URL key for comparing catalogue lists: no trailing slash, no #hash, no leading language segment (/en/, /de-ch/)
const sameKey = u => { try { const x = new URL(u); return (x.origin + x.pathname.replace(/\/$/, "").replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/)/i, "")).toLowerCase(); } catch { return String(u).toLowerCase(); } };

/**
 * Index pages that might hold the full catalogue, when the homepage only shows a few featured fonts.
 * 1) the parent page of the group the picks came from (/catalog/schenk -> /catalog), 2) "Fonts"/"Catalog"/… nav links.
 */
export function widerCandidates(r, picked, start) {
  const pk = new Set(picked.map(l => sameKey(l.u)));
  const out = [];
  const add = u => { try { const x = new URL(u); if (x.origin !== r.origin) return; const c = x.origin + x.pathname.replace(/\/$/, ""); if (sameKey(c) === sameKey(start) || c === r.origin || out.some(o => sameKey(o) === sameKey(c))) return; out.push(c); } catch {} };
  const g = r.groups.filter(g => !g.k.endsWith("/*")).map(g => ({ g, hit: g.links.filter(l => pk.has(sameKey(l.u))).length })).sort((a, b) => b.hit - a.hit)[0];
  if (g && g.hit) add(r.origin + "/" + g.g.k);
  for (const n of r.nav) add(n.u.split("#")[0]);
  return out.slice(0, 3);
}

/**
 * Find a foundry's font pages. Returns { url, links, tried }.
 * `release`: weekly new-release check (never widens, so a one-time widening can't flag a whole catalogue as "new").
 */
export async function discoverOne(page, f, { release = false, timeUp = () => false } = {}) {
  const start = f.cfg?.catalogUrl || f.catalogUrl || f.url;
  // `fontUrls`: a hand-written list for catalogues the crawler can't read (JS-only cards, one-page sites with #anchors)
  if (Array.isArray(f.cfg?.fontUrls) && f.cfg.fontUrls.length)
    return { url: start, links: f.cfg.fontUrls.map(x => typeof x === "string" ? { u: x, t: "" } : { u: x.url, t: x.name || "", name: x.name }).filter(l => l.u), tried: [] };
  const tryUrl = async url => {
    await open(page, url);
    await page.evaluate(hideCookieBanners).catch(() => {});
    for (let i = 0; i < 8; i++) { await page.evaluate(() => window.scrollBy(0, innerHeight * 2)); await sleep(350); } // lazy lists
    return page.evaluate(discoverLinks);
  };
  let r = await tryUrl(start), url = start;
  let picked = pickFonts(r, f.cfg || {});
  const tried = [];
  if (!picked.length && !f.cfg?.catalogUrl) {
    const nav = r.nav.find(n => n.u.startsWith(r.origin) && n.u.replace(/\/$/, "") !== start.replace(/\/$/, ""));
    if (nav) { url = nav.u; r = await tryUrl(url); picked = pickFonts(r, f.cfg || {}); }
  }
  if (!picked.length && !f.cfg?.catalogUrl && r.shopify) { url = r.origin + "/collections/all"; r = await tryUrl(url); picked = pickFonts(r, f.cfg || {}); }
  // Homepages often show a few featured fonts that link into a fuller list (/catalog/schenk on a page that also
  // links /catalog). Look at that list too and keep it when it has clearly more fonts and includes the featured ones.
  if (!release && picked.length && !f.cfg?.catalogUrl && !f.cfg?.fontLinkPattern && sameKey(url) === sameKey(f.url)) {
    const home = new Set(picked.map(l => sameKey(l.u)));
    let best = null;
    for (const c of widerCandidates(r, picked, url)) {
      if (timeUp()) break;
      try {
        const more = pickFonts(await tryUrl(c), f.cfg || {});
        const overlap = more.filter(l => home.has(sameKey(l.u))).length;
        const ok = more.length >= picked.length + 2 && overlap >= Math.ceil(home.size / 2);
        tried.push({ u: c, n: more.length, overlap, ok });
        if (ok && (!best || more.length > best.links.length)) best = { url: c, links: more };
      } catch (e) { tried.push({ u: c, error: String(e.message).slice(0, 80) }); }
    }
    if (best) { url = best.url; picked = best.links; }
  }
  // paginated catalogues (`paginate: true`): follow ?page=2, 3, … until a page adds nothing new
  if (f.cfg?.paginate && picked.length) {
    const seen = new Set(picked.map(l => l.u));
    for (let n = 2; n <= 80 && !timeUp(); n++) {
      const pageUrl = url + (url.includes("?") ? "&" : "?") + "page=" + n;
      const more = pickFonts(await tryUrl(pageUrl), f.cfg || {}).filter(l => !seen.has(l.u));
      if (!more.length) break;
      more.forEach(l => { seen.add(l.u); picked.push(l); });
    }
  }
  return { url, links: picked, tried };
}
