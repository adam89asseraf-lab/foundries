#!/usr/bin/env node
// Foundries crawler.
//   node crawler/crawl.mjs [--homepages] [--discover] [--capture] [--release-check]
//                          [--limit N] [--only id[,id]] [--max-minutes M] [--concurrency 4]
// With no phase flags it runs homepages + discover + capture (the nightly incremental run).
import fs from "node:fs";
import path from "node:path";
import { loadData, saveData, forSave, dump, loadYamlDoc, yamlEntries, merge, clearRescanFlags, slugify, now, ROOT } from "./lib/store.mjs";
import { launch, open, prepare, shoot, writeShot, writeImageShot, removeShot, pool } from "./lib/browser.mjs";
import { typeSnippet, qualityCheck, scrollToTypeTester, discoverLinks, pageText, finishAnimations, hideCookieBanners, coverImage } from "./snippets.mjs";
import { categorise, categoriseWithHaiku, CATS } from "./categorise.mjs";
import { googleFamilies, specimenHtml, googleFontRecord, googleSubsets } from "./google-fonts.mjs";
import { fontshareFamilies } from "./fontshare.mjs";
import { ratePersonality, personalityEnabled } from "./personality.mjs";
import { italicEvidence, decideItalics, nameHasItalic } from "./italics.mjs";
import { SAMPLE, detectFace, renderUniform, fallbackGlyphs, SCRIPT_TESTS, scriptsFromSubsets, wrongFace } from "./uniform.mjs";
import { writeSpecimen, frameSet, writeStrip, frameDiff } from "./lib/specimen-frame.mjs";
import { weightFaces, drawFrame, sizeForFrames, pickFrames, restFrame, weightsHtml } from "./weights.mjs";

/* ---------- args ---------- */
const argv = process.argv.slice(2);
const flag = f => argv.includes(f);
const opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const PHASES = { homepages: flag("--homepages"), discover: flag("--discover"), capture: flag("--capture"), release: flag("--release-check"), personality: flag("--personality"), uniform: flag("--uniform"), scripts: flag("--scripts"), italics: flag("--italics"), weights: flag("--weights") };
if (!Object.values(PHASES).some(Boolean)) PHASES.homepages = PHASES.discover = PHASES.capture = PHASES.uniform = true;
const LIMIT = +opt("--limit", Infinity);
const ONLY = opt("--only", "").split(",").map(s => s.trim()).filter(Boolean);
const DEADLINE = Date.now() + +opt("--max-minutes", 9999) * 60000;
const CONC = +opt("--concurrency", 4);
const RETRY_DAYS = 7;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const timeUp = () => Date.now() > DEADLINE;
const olderThan = (iso, days) => !iso || Date.now() - Date.parse(iso) > days * 864e5;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* ---------- load + merge ---------- */
const data = loadData();
const baseline = dump(forSave({ ...data, updatedAt: null }));
const entries = yamlEntries(loadYamlDoc());
const { rescans, removed, removedFonts } = merge(data, entries);
for (const x of removedFonts) removeShot(x.shotId || `fonts/${x.id}`); // a foundry taken off the list takes its font shots with it
data.repo = process.env.GITHUB_REPOSITORY || data.repo || null;
for (const id of removed) { removeShot(id); log("removed", id); }
for (const id of rescans) {
  for (const f of data.fonts) if (f.foundryId === id) f.scan = "queued";
  const fd = data.foundries.find(x => x.id === id); // rediscover now, even if the last discovery failed
  if (fd) for (const k of ["catalogCheckedAt", "discoverAttemptAt", "discoverFailed"]) delete fd[k];
  log("rescan", id);
}
const matchOnly = id => !ONLY.length || ONLY.some(o => id === o || id.startsWith(o));
const foundries = data.foundries.filter(f => matchOnly(f.id) && !f.cfg?.skip);
const byId = new Map(data.foundries.map(f => [f.id, f]));

// Only write (and bump updatedAt) when something real changed, so idle runs don't commit.
const body = d => dump(forSave({ ...d, updatedAt: null }));
let lastBody = baseline;
let dirty = 0;
const save = (force = false) => {
  if (force || ++dirty % 25 === 0) {
    const b = body(data);
    if (b === lastBody) return;
    lastBody = b;
    data.updatedAt = now();
    if (saveData(forSave(data))) log("saved data.json");
  }
};
save(true);
clearRescanFlags(rescans); // the rescan is now recorded in data.json, so the YAML flag is done

const stats = { homepages: 0, homeFailed: 0, discovered: 0, newFonts: 0, captured: 0, low: 0, fontFailed: 0 };
const { browser, newContext } = await launch();

/* ---------- homepages ---------- */
async function homepages() {
  const due = foundries.filter(f => f.scan === "pending" || f.rescan || (f.scan === "failed" && olderThan(f.attemptAt, RETRY_DAYS))).slice(0, LIMIT);
  log(`homepages: ${due.length} due`);
  await pool(due, CONC, async f => {
    if (timeUp()) return;
    const ctx = await newContext(); const page = await ctx.newPage();
    try {
      await open(page, f.url);
      await prepare(page);
      await page.evaluate(() => { try { window.scrollTo(0, 0); } catch (e) { document.scrollingElement.scrollTop = 0; } });
      await sleep(300);
      await writeShot(await shoot(page), f.id);
      Object.assign(f, { scan: "done", shotId: f.id, shotAt: now(), scannedAt: now(), scannedUrl: f.url, attemptAt: now() });
      delete f.failReason;
      stats.homepages++; log("  ✓ home", f.id);
    } catch (e) {
      Object.assign(f, { scan: "failed", failReason: String(e.message).slice(0, 120), attemptAt: now(), scannedUrl: f.url });
      stats.homeFailed++; log("  ✗ home", f.id, e.message);
    } finally { await ctx.close(); save(); }
  });
}

/* ---------- catalogue discovery ---------- */
const KW = /font|type|famil|product|collection|catalog|retail|fonderie|^l$|(^|\/)(l|shop|store|p)(\/|\*|$)/i;
const EXCL = /trial|licen[cs]e|eula|blog|journal|news|gift|merch|cart|checkout|account|log-?in|sign-?in|about|contact|faq|terms|privacy|shipping|in-use|cookie|support|newsletter|press|jobs|career|imprint|impressum|legal|refund|apparel|t-shirt|tote|poster-shop|specimen-pdf|\.(zip|pdf)$/i;
const BUNDLE = /bundle|collection-pack|complete-family-pack|\bpack\b/i;
// top-level pages that are site sections, not fonts
const NAV = /^(home|index|about|studio|customs?|contact|info|information|shop|shop-new|store|typefaces|fonts|type|trials?|trial-fonts|licen[cs]es?|licensing|eula|faqs?|privacy|privacy-policy|terms.*|cart|basket|bag|account|login|dashboard|checkout|work|projects|services|research|journal|blog|news|editorial|press.*|designers|articles|legal.*|editor|wiki|inuse|fontsinuse|fonts?-in-use|font-in-use|mockups|branding|free-fonts|type-tester|tester|tips|technical-specifications|irregular|disclaimer|imprint|search|newsletter|events|students|hardware|client-work|customize-fonts|collections|pages|products|downloads?|team|people|specimens?|catalogue|catalog|library|retail|[a-z]{2}(-[a-z]{2})?)$/i;

function pickFonts(r, cfg) {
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

const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };
const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; return h.toString(36); };
const CTA = /^(explore|view|buy|shop|more|discover|see|try|details|learn more|read more|open|go|font|fonts|typeface|new)$/i;
function nameFor(text, slug) {
  const words = String(text || "").replace(/[→↗›»]/g, " ").trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && /^\d+$/.test(words[0])) words.shift(); // "6 Cyan Mono", catalogue ids
  slug = slug.replace(/^\d{4,}-/, "");
  // shortest leading run of words whose slug ends with the URL slug ("ABC Areal Explore" + areal -> "ABC Areal")
  for (let k = 1; k <= Math.min(words.length, 8); k++) {
    const s = slugify(words.slice(0, k).join(" "));
    if (s === slug || s.endsWith("-" + slug) || s === slug.replace(/\d+$/, "")) return words.slice(0, k).join(" ");
  }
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

async function discoverOne(page, f) {
  const start = f.cfg?.catalogUrl || f.catalogUrl || f.url;
  // `fontUrls`: a hand-written list for catalogues the crawler can't read (JS-only cards, one-page sites with #anchors)
  if (Array.isArray(f.cfg?.fontUrls) && f.cfg.fontUrls.length)
    return { url: start, links: f.cfg.fontUrls.map(x => typeof x === "string" ? { u: x, t: "" } : { u: x.url, t: x.name || "", name: x.name }).filter(l => l.u) };
  const tryUrl = async url => {
    await open(page, url);
    await page.evaluate(hideCookieBanners).catch(() => {});
    for (let i = 0; i < 8; i++) { await page.evaluate(() => window.scrollBy(0, innerHeight * 2)); await sleep(350); } // lazy lists
    return page.evaluate(discoverLinks);
  };
  let r = await tryUrl(start), url = start;
  let picked = pickFonts(r, f.cfg || {});
  if (!picked.length && !f.cfg?.catalogUrl) {
    const nav = r.nav.find(n => n.u.startsWith(r.origin) && n.u.replace(/\/$/, "") !== start.replace(/\/$/, ""));
    if (nav) { url = nav.u; r = await tryUrl(url); picked = pickFonts(r, f.cfg || {}); }
  }
  if (!picked.length && !f.cfg?.catalogUrl && r.shopify) { url = r.origin + "/collections/all"; r = await tryUrl(url); picked = pickFonts(r, f.cfg || {}); }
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
  return { url, links: picked };
}

/** Add newly seen links as fonts. Returns the new font records. */
function addFonts(f, links, markNew) {
  // URLs already listed under any foundry (e.g. a "Display" sub-shop entry overlapping the main shop) aren't added twice
  const key = u => u.replace(/\/$/, "").toLowerCase();
  const have = new Set(data.fonts.map(x => key(x.url)));
  const ids = new Set(data.fonts.map(x => x.id));
  let order = Math.max(0, ...data.fonts.filter(x => x.foundryId === f.id).map(x => x.order || 0));
  const added = [];
  for (const l of links) {
    const u = l.u.replace(/\/$/, "");
    if (have.has(key(u))) continue;
    // Hebrew/Cyrillic/etc. paths slugify to nothing: fall back to a short stable hash of the URL
    let slug = slugify(safeDecode(u.split("/").pop())) || slugify(l.t);
    if (!slug) slug = "x" + hash(u);
    let id = `${f.id}--${slug}`, n = 2;
    while (ids.has(id)) id = `${f.id}--${slug}-${n++}`;
    const ov = f.cfg?.fonts?.[slug] || {};
    if (ov.skip) continue;
    let name = ov.name || l.name || nameFor(l.t, slug);
    if (f.cfg?.nameStrip) name = name.replace(new RegExp(f.cfg.nameStrip, "i"), "").trim() || name; // e.g. " Font Of The Month"
    const font = { id, foundryId: f.id, name, url: l.u, order: ++order, addedAt: now(), scan: "queued", listText: l.t.slice(0, 120) };
    if (markNew) font.newSince = now();
    data.fonts.push(font); ids.add(id); have.add(key(u)); added.push(font);
  }
  return added;
}

async function discover(release = false) {
  const due = foundries.filter(f => {
    if (f.kind === "Library") return false;
    if (f.kind === "Typeface") return !data.fonts.some(x => x.foundryId === f.id);
    if (release) return !!f.catalogCheckedAt && f.catalog !== "none";
    return !f.catalogCheckedAt && olderThan(f.discoverAttemptAt, f.discoverFailed ? RETRY_DAYS : 0);
  }).slice(0, release ? Infinity : LIMIT);
  log(`${release ? "release check" : "discovery"}: ${due.length} due`);
  const report = [];
  await pool(due, CONC, async f => {
    if (timeUp()) return;
    if (f.kind === "Typeface") {
      const added = addFonts(f, [{ u: f.url, t: f.name }], false);
      added.forEach(x => { x.name = f.name; delete x.listText; });
      f.catalog = "listed"; f.catalogCheckedAt = now(); f.typefaces = [f.name];
      stats.newFonts += added.length; save(); return;
    }
    if (["google-fonts", "fontshare"].includes(f.cfg?.source)) {
      const src = f.cfg.source;
      try {
        // Google: top N by popularity (+ include list; new releases only with includeNew). Fontshare: the whole catalogue.
        const fams = src === "fontshare" ? await fontshareFamilies()
          : await googleFamilies({ limit: f.cfg.limit || 300, newDays: f.cfg.includeNew ? 30 : 0, include: f.cfg.include || [] });
        // drop families that left the catalogue, with their screenshots. A Google family stays once listed, even when
        // it slips out of the top N: dropping it on a popularity reshuffle deleted pictures that open pages still showed.
        const keep = new Set(fams.map(g => g.u));
        if (src === "google-fonts") for (const x of data.fonts) if (x.foundryId === f.id && fams.served.has(x.url) && !f.cfg?.fonts?.[slugify(x.name)]?.skip) keep.add(x.url);
        for (const x of data.fonts.filter(x => x.foundryId === f.id && !keep.has(x.url))) removeShot(x.shotId || `fonts/${x.id}`);
        data.fonts = data.fonts.filter(x => x.foundryId !== f.id || keep.has(x.url));
        const have = new Set(data.fonts.filter(x => x.foundryId === f.id).map(x => x.url));
        let order = Math.max(0, ...data.fonts.filter(x => x.foundryId === f.id).map(x => x.order || 0));
        const wasChecked = !!f.catalogCheckedAt, added = [];
        for (const g of fams) {
          if (have.has(g.u)) continue;
          // weekly check: only genuinely new families; popularity reshuffles shouldn't keep growing the list
          if (release && wasChecked && !g.fresh && !g.picked) continue;
          const id = `${f.id}--${slugify(g.family)}`;
          if (f.cfg?.fonts?.[slugify(g.family)]?.skip) continue;
          const rec = googleFontRecord(f, g, id, ++order, release && wasChecked);
          data.fonts.push(rec); added.push(rec);
        }
        Object.assign(f, { catalog: "listed", catalogUrl: src === "fontshare" ? "https://api.fontshare.com/v2/fonts" : "https://fonts.google.com/metadata/fonts", catalogCheckedAt: now(), discoverAttemptAt: now() });
        f.typefaces = data.fonts.filter(x => x.foundryId === f.id).map(x => x.name);
        const fresh = added.filter(x => x.newSince);
        if (fresh.length) { f.newReleases = fresh.map(x => x.name); f.newSince = now(); report.push({ f, added: fresh }); }
        stats.discovered++; stats.newFonts += added.length;
        log(`  ✓ ${src}: ${fams.length} families, ${added.length} new`);
      } catch (e) { Object.assign(f, { discoverAttemptAt: now(), discoverFailed: String(e.message).slice(0, 120) }); log(`  ✗ ${src}`, e.message); }
      save(); return;
    }
    const ctx = await newContext(); const page = await ctx.newPage();
    try {
      const { url, links } = await discoverOne(page, f);
      const wasChecked = !!f.catalogCheckedAt;
      if (f.rescan && links.length) { // a rescan drops fonts that are no longer in the catalogue
        const keep = new Set(links.map(l => l.u.replace(/\/$/, "")));
        for (const x of data.fonts.filter(x => x.foundryId === f.id && !keep.has(x.url.replace(/\/$/, "")))) removeShot(x.shotId || `fonts/${x.id}`);
        data.fonts = data.fonts.filter(x => x.foundryId !== f.id || keep.has(x.url.replace(/\/$/, "")));
      }
      const added = addFonts(f, links, release && wasChecked);
      Object.assign(f, { catalog: links.length ? "listed" : "none", catalogUrl: links.length ? url : f.catalogUrl, catalogCheckedAt: now(), discoverAttemptAt: now() });
      delete f.discoverFailed;
      f.typefaces = data.fonts.filter(x => x.foundryId === f.id).map(x => x.name);
      if (release && wasChecked && added.length) {
        f.newReleases = added.map(x => x.name); f.newSince = now();
        report.push({ f, added });
      }
      stats.discovered++; stats.newFonts += added.length;
      log(`  ✓ ${release ? "check" : "catalogue"} ${f.id}: ${links.length} fonts${added.length ? `, ${added.length} new` : ""}`);
    } catch (e) {
      Object.assign(f, { discoverAttemptAt: now(), discoverFailed: String(e.message).slice(0, 120) });
      log("  ✗ catalogue", f.id, e.message);
    } finally { await ctx.close(); save(); }
  });
  if (release && report.length) {
    const md = [`New releases found ${new Date().toISOString().slice(0, 10)}:`, ""];
    for (const { f, added } of report) {
      md.push(`### ${f.name}`);
      added.forEach(x => md.push(`- [${x.name}](${x.url})`));
      md.push("");
    }
    fs.writeFileSync(path.join(ROOT, "release-report.md"), md.join("\n"));
    log(`release report: ${report.reduce((n, r) => n + r.added.length, 0)} new fonts`);
  }
}

/* ---------- font capture ---------- */
// Shops where the font only exists as artwork in the product image (live text is the shop's own UI font).
// Per foundry in foundries.yaml: `capture: image` to use the cover image, `capture: page` to force a page shot.
const NOT_FONT = /\b(icons?|icon set|mockups?|templates?|presets?|brush(es)?|textures?|lightroom|procreate|stickers?|illustrations?|ui kit|wallpapers?|logos?|patterns?|luts?|app kit|ui kit|website|landing page)\b/i;
const IMAGE_HOSTS = /(^|\.)gumroad\.com$/i;
const wantsCover = (font, f) => f.cfg?.capture === "image" || (f.cfg?.capture !== "page" && IMAGE_HOSTS.test(new URL(font.url).hostname));

async function captureCover(page, font) {
  const c = await page.evaluate(coverImage).catch(() => null);
  if (!c?.src) return false;
  const res = await page.request.get(c.src, { timeout: 30000 }).catch(() => null);
  if (!res?.ok() || !/^image\//.test(res.headers()["content-type"] || "")) return false;
  await writeImageShot(await res.body(), `fonts/${font.id}`);
  return true;
}

async function captureGoogle(page, font) {
  await page.setContent(specimenHtml(font.gf), { waitUntil: "load", timeout: 45000 });
  await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
  const ok = await page.evaluate(() => document.body.dataset.ready === "1");
  await sleep(300);
  await writeShot(await shoot(page), `fonts/${font.id}`);
  const g = font.gf;
  Object.assign(font, { shotId: `fonts/${font.id}`, shotAt: now(), scan: "done", attemptAt: now(), shot: "specimen", free: true,
    category: f_override(font) || g.category || font.category, styles: g.styles, ...(g.italics != null ? { italics: !!g.italics, italicsAt: now() } : {}), ...(g.variable ? { variable: true } : {}) });
  if (!g.category && !font.category) delete font.category;
  if (ok) { delete font.quality; delete font.qualityNote; } else { font.quality = "low"; font.qualityNote = "webfont did not load"; }
  delete font.failReason;
  return { ok, score: ok ? 9 : 1, reasons: ok ? [] : ["webfont did not load"] };
}
const f_override = font => byId.get(font.foundryId)?.cfg?.fonts?.[font.id.split("--").slice(1).join("--")]?.category;

async function captureOne(page, font, f) {
  if (font.gf) return captureGoogle(page, font);
  await open(page, font.url);
  await prepare(page);
  const anchor = font.url.includes("#") ? safeDecode(font.url.split("#").pop()) : "";
  if (f.cfg?.capture === "top" || anchor && await page.evaluate(id => { const e = document.getElementById(id) || document.querySelector(`[name="${CSS.escape(id)}"]`); if (!e) return false; e.scrollIntoView({ block: "start" }); return true; }, anchor)) {
    // a font section on a one-page site (or `capture: top`): shoot it as it is, don't wander off to other fonts
    await sleep(900); await page.evaluate(finishAnimations).catch(() => {});
    const q = await page.evaluate(qualityCheck);
    await writeShot(await shoot(page), `fonts/${font.id}`);
    return finishFont(page, font, f, q);
  }
  if (wantsCover(font, f) && await captureCover(page, font)) return finishFont(page, font, f, { ok: true, score: 9, reasons: [], cover: true });
  await page.evaluate(typeSnippet);
  await sleep(900);
  await page.evaluate(finishAnimations).catch(() => {});
  let best = null;
  for (let attempt = 0; attempt <= 3; attempt++) {
    const q = await page.evaluate(qualityCheck);
    const png = await shoot(page);
    if (!best || q.score > best.q.score) best = { png, q };
    if (q.ok) break;
    if (attempt < 3) { await page.evaluate(() => window.scrollBy(0, 650)); await sleep(900); await page.evaluate(finishAnimations).catch(() => {}); }
  }
  if (!best.q.ok && await page.evaluate(scrollToTypeTester)) {
    await sleep(900);
    const q = await page.evaluate(qualityCheck);
    const png = await shoot(page);
    if (q.score > best.q.score) best = { png, q };
  }
  await writeShot(best.png, `fonts/${font.id}`);
  return finishFont(page, font, f, best.q);
}

async function finishFont(page, font, f, q) {
  const best = { q };
  const text = await page.evaluate(pageText).catch(() => ({ title: "", h1: "", head: "", body: "" }));
  const slug = font.id.split("--").slice(1).join("--");
  const ov = f.cfg?.fonts?.[slug] || {};
  const h = (text.h1 || "").trim(), hs = slugify(h);
  if (!ov.name && h && h.length <= 48 && (hs === slug || hs.endsWith("-" + slug) || hs === slugify(font.name))) font.name = h; // nicer casing/diacritics/prefix
  if (q.cover) {
    const title = h || text.title.split(/[|–—-]/)[0].trim();
    // shop pages sell more than fonts: a font page talks about fonts (Bueno: "OTF, TTF, WOFF…"), a template page doesn't
    const fonty = /\b(fonts?|typefaces?|glyphs?|otf|ttf|woff2?|opentype|ligatures?)\b/i.test(title + "\n" + text.head + "\n" + text.body);
    if (!fonty || (NOT_FONT.test(title) && !/\b(font|typeface|type family)\b/i.test(title))) {
      removeShot(`fonts/${font.id}`);
      for (const k of ["shotId", "shotAt", "shot", "quality", "qualityNote"]) delete font[k];
      Object.assign(font, { scan: "excluded", failReason: "not a font: " + title.slice(0, 60), attemptAt: now() });
      return { ok: true, score: 0, reasons: [], excluded: true };
    }
    const clean = title.replace(/\s+(typeface|font family|font|type family)\b.*$/i, "").trim();
    // a site-section title ("Notes", "Shop") isn't the font's name
    if (!ov.name && clean && clean.length <= 40 && !/^(notes?|blog|journal|news|shop|store|home|products?|fonts?|typefaces?)$/i.test(clean)) font.name = clean;
  }
  const c = categorise({ ...text, name: font.name, listText: font.listText });
  let category = c.category;
  if (!category) category = await categoriseWithHaiku({ ...text, name: font.name, listText: font.listText });
  Object.assign(font, {
    shotId: `fonts/${font.id}`, shotAt: now(), scan: "done", attemptAt: now(), ...(q.cover ? { shot: "image" } : {}),
    // a recapture keeps the category the font already has (many were set by eye); page-text rules only fill a missing one
    category: ov.category || font.category || category || null,
    styles: ov.styles ?? c.styles ?? font.styles ?? null,
    variable: ov.variable ?? (c.variable || !!font.variable),
    // "free" is never guessed from page text (it matched "download free trial fonts"); it comes from
    // a price of 0 in foundries.yaml, Google Fonts, or an explicit `free: true` override
    free: ov.free ?? null,
  });
  if (best.q.ok) { delete font.quality; delete font.qualityNote; }
  else { font.quality = "low"; font.qualityNote = best.q.reasons.join("; "); }
  for (const k of ["styles", "free", "category"]) if (font[k] == null) delete font[k];
  if (!font.variable) delete font.variable;
  if (!q.cover) delete font.shot;
  delete font.failReason;
  return best.q;
}

async function capture() {
  const ids = new Set(foundries.map(f => f.id));
  const due = data.fonts.filter(x => ids.has(x.foundryId) && (x.scan === "queued" || (x.scan === "failed" && olderThan(x.attemptAt, RETRY_DAYS))))
    .sort((a, b) => (byId.get(a.foundryId).order - byId.get(b.foundryId).order) || (a.order - b.order))
    .slice(0, LIMIT);
  log(`capture: ${due.length} fonts due`);
  const groups = [...due.reduce((m, x) => m.set(x.foundryId, [...(m.get(x.foundryId) || []), x]), new Map()).values()];
  await pool(groups, CONC, async list => {
    const f = byId.get(list[0].foundryId);
    const ctx = await newContext(); const page = await ctx.newPage();
    try {
      for (const font of list) {
        if (timeUp()) return;
        try {
          const q = await captureOne(page, font, f);
          if (q.excluded) { log(`  – ${font.id} skipped (${font.failReason})`); continue; }
          stats.captured++; if (!q.ok) stats.low++;
          log(`  ✓ ${font.id} ${font.category || "?"}${font.styles ? " " + font.styles + "st" : ""}${font.variable ? " VF" : ""}${q.ok ? "" : " [low: " + q.reasons.join(", ") + "]"}`);
        } catch (e) {
          Object.assign(font, { scan: "failed", failReason: String(e.message).slice(0, 120), attemptAt: now() });
          stats.fontFailed++; log("  ✗", font.id, e.message);
          if (e.blocked) { list.filter(x => x.scan === "queued").forEach(x => Object.assign(x, { scan: "failed", failReason: e.message, attemptAt: now() })); return; }
        } finally { save(); }
      }
    } finally { await ctx.close(); }
  });
}

/* ---------- uniform specimens: every font on the same background, in the same ink, showing the same words ---------- */
const UNIFORM_COLORS = { bg: "#ffffff", ink: "#121214" };
const UNIFORM_RETRY_DAYS = 30;
/** A type tester to draw the specimen from, when the font's own page shows it only in pictures (foundries.yaml):
 *  `testerUrl` on the foundry is a template ("…/type-tester?font={name}") or on a font a full URL; `testerName` on a font
 *  is its name in the tester when ours differs; `testerUrl: false` on a font leaves it out. */
function testerFor(font, f) {
  const ov = f.cfg?.fonts?.[font.id.split("--").slice(1).join("--")] || {};
  const tpl = ov.testerUrl ?? f.cfg?.testerUrl;
  if (!tpl) return null;
  const name = ov.testerName || font.name;
  return { url: tpl.replace("{name}", encodeURIComponent(name)), name };
}
async function uniformOne(ctx, page, cdp, font, f) {
  const tester = font.gf ? null : testerFor(font, f);
  if (font.gf) {
    await page.setContent(specimenHtml(font.gf), { waitUntil: "load", timeout: 45000 });
    await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
  } else {
    if (!tester && wantsCover(font, f)) return "image-only font";
    await open(page, tester?.url || font.url); await prepare(page);
    for (let i = 0; i < 4; i++) { await page.evaluate(() => { document.scrollingElement.scrollTop += innerHeight; }); await sleep(300); } // lazy webfonts
    await page.evaluate(() => { document.scrollingElement.scrollTop = 0; });
  }
  const found = await page.evaluate(detectFace, tester?.name || font.name);
  if (!found.length) return "no webfont for this font on its page";
  // never draw with a face that is plainly another design or font (a mono sibling, the site's font, another family);
  // on a type tester only a face named like the font counts (an unknown name shows some other font)
  const cands = found.filter(c => !wrongFace(c.fam, font, f, data.fonts) && (!tester || c.named));
  if (tester && !cands.length) return `the type tester didn't load ${tester.name}`;
  if (!cands.length) return "only wrong faces on its page: " + wrongFace(found[0].fam, font, f, data.fonts);
  // the first candidate that draws a whole sample by itself (Hebrew fonts show Hebrew; Cyrillic only when Latin is missing)
  // a face not named like the font that another font of this foundry already uses is the site's own font, not this one
  const taken = new Set(data.fonts.filter(x => x.foundryId === font.foundryId && x.id !== font.id && x.shot === "uniform").map(x => x.uniformFace));
  for (const c of cands) for (const k of ["hebrew", "latin", "cyrillic"]) {
    if (!c.named && taken.has(c.fam)) break;
    await page.evaluate(renderUniform, { face: c, sample: SAMPLE[k], colors: UNIFORM_COLORS });
    if ((await fallbackGlyphs(cdp)) !== 0) continue;
    await sleep(250);
    // keep the previous screenshot when the face isn't named like the font, so a wrong guess can be undone
    if (!c.named) for (const ext of [".webp", ".thumb.webp"]) { const src = path.join(ROOT, "public/shots/fonts", font.id + ext); if (fs.existsSync(src) && font.shot !== "uniform") fs.copyFileSync(src, src.replace(ext, ".pre" + ext)); }
    await writeSpecimen(await page.screenshot({ type: "png" }), path.join(ROOT, "public/shots/fonts", font.id), { dir: SAMPLE[k].dir });
    Object.assign(font, { shotId: `fonts/${font.id}`, shotAt: now(), uniformAt: now(), shot: "uniform", uniformFace: c.fam, uniformScript: k, uniformHead: SAMPLE[k].head, uniformNamed: !!c.named, uniformFrame: 2 });
    for (const key of ["quality", "qualityNote", "uniformFail"]) delete font[key];
    return null;
  }
  return "letters missing in " + cands.map(c => c.fam).join(", ");
}
async function uniform() {
  // a uniform specimen drawn with an older headline for its script (e.g. the Hebrew one changed) is redrawn
  const headChanged = x => x.shot === "uniform" && !!x.uniformHead && !!SAMPLE[x.uniformScript] && x.uniformHead !== SAMPLE[x.uniformScript].head;
  const ids = new Set(foundries.map(f => f.id));
  const noUniform = x => byId.get(x.foundryId)?.cfg?.fonts?.[x.id.split("--").slice(1).join("--")]?.uniform === false; // `uniform: false` in foundries.yaml
  const due = data.fonts.filter(x => ids.has(x.foundryId) && x.scan === "done" && x.shotId && !noUniform(x) &&
    (x.uniformFail ? olderThan(x.uniformAt, UNIFORM_RETRY_DAYS) && x.uniformAt < x.shotAt || olderThan(x.uniformAt, UNIFORM_RETRY_DAYS) : !x.uniformAt || x.uniformAt < x.shotAt || headChanged(x)))
    .sort((a, b) => (byId.get(a.foundryId).order - byId.get(b.foundryId).order) || (a.order - b.order)).slice(0, LIMIT);
  log(`uniform: ${due.length} fonts due`);
  const groups = [...due.reduce((m, x) => m.set(x.foundryId, [...(m.get(x.foundryId) || []), x]), new Map()).values()];
  let ok = 0, no = 0;
  await pool(groups, CONC, async list => {
    const f = byId.get(list[0].foundryId);
    for (const font of list) {
      if (timeUp()) return;
      const ctx = await newContext(); const page = await ctx.newPage(); // fresh page per font: no leftovers from the last site
      try {
        const cdp = await ctx.newCDPSession(page); await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
        const why = await uniformOne(ctx, page, cdp, font, f);
        if (why) { Object.assign(font, { uniformAt: now(), uniformFail: why.slice(0, 120) }); no++; log(`  · ${font.id} kept its screenshot (${why.slice(0, 60)})`); }
        else { ok++; log(`  ✓ uniform ${font.id} (${font.uniformFace}, ${font.uniformScript})`); }
      } catch (e) {
        Object.assign(font, { uniformAt: now(), uniformFail: String(e.message).slice(0, 120) }); no++; log("  ✗ uniform", font.id, e.message.slice(0, 80));
      } finally { await ctx.close(); save(); }
    }
  });
  // undo: an unnamed face used for 2+ fonts of one foundry is the site's own font → put the earlier screenshots back
  const reused = {};
  for (const x of data.fonts.filter(x => x.shot === "uniform" && x.uniformNamed === false)) (reused[x.foundryId + "|" + x.uniformFace] ||= []).push(x);
  for (const list of Object.values(reused).filter(l => l.length >= 2)) for (const x of list) {
    for (const ext of [".webp", ".thumb.webp"]) { const pre = path.join(ROOT, "public/shots/fonts", x.id + ".pre" + ext); if (fs.existsSync(pre)) fs.renameSync(pre, pre.replace(".pre" + ext, ext)); }
    for (const k of ["shot", "uniformFace", "uniformScript", "uniformHead", "uniformNamed"]) delete x[k];
    Object.assign(x, { uniformAt: now(), uniformFail: "the site's own font, not this font" }); ok--; no++;
    log(`  ↩ ${x.id}: ${list[0].uniformFace} is the site's font; earlier screenshot restored`);
  }
  stats.uniform = ok; stats.uniformKept = no;
}

/* ---------- scripts: which writing systems each font can draw (Latin, Cyrillic, Greek, Hebrew, Arabic…) ---------- */
// Google Fonts: from Google's own subset list. Everything else: the face found for the uniform specimen is asked,
// on its own page, to draw a test string per script; a script counts only when no character falls back.
async function scripts() {
  const ids = new Set(foundries.map(f => f.id));
  const due = data.fonts.filter(x => ids.has(x.foundryId) && x.scan === "done" && (x.gf || x.uniformFace) && (!x.scriptsAt || x.scriptsAt < (x.uniformAt || "")))
    .sort((a, b) => (byId.get(a.foundryId).order - byId.get(b.foundryId).order) || (a.order - b.order)).slice(0, LIMIT);
  log(`scripts: ${due.length} fonts to check`);
  let ok = 0, no = 0;
  const google = due.filter(x => x.gf && x.gf.provider !== "fontshare");
  if (google.length) {
    const subsets = await googleSubsets().catch(e => { log("  ✗ google subsets", e.message); return null; });
    if (subsets) for (const x of google) {
      const s = subsets.get(x.gf.family.toLowerCase());
      if (s) { Object.assign(x, { scripts: scriptsFromSubsets(s), scriptsAt: now() }); ok++; }
    }
    save();
  }
  const rest = due.filter(x => !google.includes(x));
  const groups = [...rest.reduce((m, x) => m.set(x.foundryId, [...(m.get(x.foundryId) || []), x]), new Map()).values()];
  await pool(groups, CONC, async list => {
    for (const font of list) {
      if (timeUp()) return;
      const ctx = await newContext(); const page = await ctx.newPage();
      try {
        let face;
        if (font.gf) { await page.setContent(specimenHtml(font.gf), { waitUntil: "load", timeout: 45000 }); face = { fam: font.gf.family, weight: "400", style: "normal" }; }
        else {
          await open(page, font.url); await prepare(page);
          for (let i = 0; i < 4; i++) { await page.evaluate(() => { document.scrollingElement.scrollTop += innerHeight; }); await sleep(300); }
          const cands = await page.evaluate(detectFace, font.name);
          const c = cands.find(c => c.fam === font.uniformFace);
          face = c ? { fam: c.fam, weight: String(c.weight || 400), style: c.style === "normal" ? "normal" : "italic", stack: c.stack } : { fam: font.uniformFace, weight: "400", style: "normal" };
        }
        // one line per script in this face; Chrome reports which fonts drew each line — only the webfont may appear
        const cdp = await ctx.newCDPSession(page); await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
        await page.evaluate(async ({ face, tests }) => {
          const box = document.createElement("div"); box.id = "__scr";
          box.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;background:#fff;color:#000";
          for (const [k, text] of Object.entries(tests)) {
            const d = document.createElement("div"); d.id = "__scr_" + k.replace(/\W/g, "_"); d.textContent = text;
            d.style.cssText = `font-family:${(face.stack || [face.fam]).map(f => `"${f}"`).join(",")};font-weight:${face.weight};font-style:${face.style};font-size:24px;white-space:nowrap`;
            box.append(d);
          }
          document.documentElement.append(box);
          await Promise.all(Object.values(tests).map(t => document.fonts.load(`${face.style === "italic" ? "italic " : ""}${face.weight} 24px ${(face.stack || [face.fam]).map(f => `"${f}"`).join(",")}`, t).catch(() => {})));
          await document.fonts.ready;
        }, { face, tests: SCRIPT_TESTS });
        await sleep(300);
        const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
        const found = [];
        for (const k of Object.keys(SCRIPT_TESTS)) {
          const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#__scr_" + k.replace(/\W/g, "_") });
          if (!nodeId) continue;
          const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
          if (fonts.length && fonts.every(f => f.isCustomFont)) found.push(k);
        }
        if (!found.length) throw new Error("the face drew none of the test strings");
        Object.assign(font, { scripts: found, scriptsAt: now() }); ok++;
        log(`  ✓ scripts ${font.id}: ${found.join(", ")}`);
      } catch (e) {
        Object.assign(font, { scriptsAt: now() }); delete font.scripts; no++; log("  ✗ scripts", font.id, String(e.message).slice(0, 80));
      } finally { await ctx.close(); save(); }
    }
  });
  stats.scripts = ok; stats.scriptsFailed = no;
}

/* ---------- italics: which fonts come with italic styles ---------- */
// Free fonts get it from their catalogue (see captureGoogle). Foundry fonts: evidence on the font's own page (see italics.mjs).
// true is written on any evidence, false only on positive proof of an upright-only style list, otherwise the font stays
// unchecked and is looked at again after a week. A `false` is looked at again after 60 days.
async function italics() {
  const ids = new Set(foundries.map(f => f.id));
  const day = 864e5, ago = t => Date.now() - Date.parse(t || 0);
  let ok = 0, no = 0;
  for (const x of data.fonts) if (ids.has(x.foundryId) && x.scan === "done" && !x.gf && x.italics == null && nameHasItalic(x.name)) { Object.assign(x, { italics: true, italicsAt: now() }); ok++; }
  const due = data.fonts.filter(x => ids.has(x.foundryId) && x.scan === "done" && !x.gf && !(x.italics === true) &&
      (x.italics === false ? ago(x.italicsAt) > 60 * day : !x.italicsTry || ago(x.italicsTry) > 7 * day))
    .sort((a, b) => (byId.get(a.foundryId).order - byId.get(b.foundryId).order) || (a.order - b.order)).slice(0, LIMIT);
  log(`italics: ${due.length} fonts to check`);
  const groups = [...due.reduce((m, x) => m.set(x.foundryId, [...(m.get(x.foundryId) || []), x]), new Map()).values()];
  await pool(groups, CONC, async list => {
    for (const font of list) {
      if (timeUp()) return;
      const ctx = await newContext(); const page = await ctx.newPage();
      try {
        await open(page, font.url); await prepare(page);
        for (let i = 0; i < 4; i++) { await page.evaluate(() => { document.scrollingElement.scrollTop += innerHeight; }); await sleep(300); }
        const ev = await page.evaluate(italicEvidence, { name: font.name, face: font.uniformFace || "", named: !!font.uniformNamed });
        const v = decideItalics(ev);
        font.italicsTry = now();
        if (v === null) { no++; log(`  ? italics ${font.id}: no proof either way`); }
        else { Object.assign(font, { italics: v, italicsAt: now() }); ok++; log(`  ✓ italics ${font.id}: ${v} (${ev.how.join("+") || "upright list"})`); }
      } catch (e) {
        font.italicsTry = now(); no++; log("  ✗ italics", font.id, String(e.message).slice(0, 80));
      } finally { await ctx.close(); save(); }
    }
  });
  stats.italics = ok; stats.italicsUnknown = no;
}

/* ---------- weight strips: the uniform specimen in each weight (up to 8) + a Regular Italic picture ---------- */
// --weights [--pilot N] [--weights-out dir]. Pilot: one font per foundry plus a few free fonts, pictures written to the
// out dir (with the current thumbnail beside them for comparison) and a report.json; nothing on the site changes.
const WEIGHTS_RETRY_DAYS = 30;
const WEIGHTS_OUT = opt("--weights-out", "");
const PILOT = +opt("--pilot", 0);
async function usedFace(cdp) {
  try {
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#__uni_h" });
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
    const f = fonts.filter(x => x.isCustomFont).sort((a, b) => b.glyphCount - a.glyphCount)[0];
    return f ? f.postScriptName || f.familyName : null;
  } catch { return null; }
}
async function weightsOne(page, cdp, font, f, outDir) {
  const t0 = Date.now();
  const rep = { id: font.id, name: font.name, foundry: font.foundryId, face: font.uniformFace, how: "", frames: [], dropped: [], italic: null };
  const tester = font.gf ? null : testerFor(font, f);
  let face;
  if (font.gf) {
    await page.setContent(weightsHtml(font.gf), { waitUntil: "load", timeout: 45000 });
    await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 20000 }).catch(() => {});
    face = { fam: font.gf.family };
  } else {
    await open(page, tester?.url || font.url); await prepare(page);
    for (let i = 0; i < 4; i++) { await page.evaluate(() => { document.scrollingElement.scrollTop += innerHeight; }); await sleep(300); } // lazy webfonts
    await page.evaluate(() => { document.scrollingElement.scrollTop = 0; });
    const found = await page.evaluate(detectFace, tester?.name || font.name);
    face = found.find(c => c.fam === font.uniformFace);
    if (!face) return { ...rep, why: `its face ${font.uniformFace} wasn't on the page this time` };
  }
  const stacks = { [face.fam]: face.stack || [face.fam] };
  const wf = await page.evaluate(weightFaces, { fam: face.fam, stack: face.stack });
  rep.how = wf.how;
  if (wf.upright.length < 2 && !wf.italic) return { ...rep, why: "only one weight found on its page" };
  const regular = wf.upright.length ? restFrame(wf.upright) : { w: 400, fam: face.fam, css: "400", style: "normal", vf: false };
  const k = font.uniformScript && SAMPLE[font.uniformScript] ? font.uniformScript : "latin", sample = SAMPLE[k];
  const text = sample.head + sample.body;
  await page.evaluate(renderUniform, { face: { fam: regular.fam, stack: stacks[regular.fam] }, sample, colors: UNIFORM_COLORS });
  const ups = wf.upright.length ? wf.upright : [regular];
  const all = [...ups, ...(wf.italic ? [wf.italic] : [])];
  const size = await page.evaluate(sizeForFrames, { frames: all, stacks, text, restAt: all.indexOf(regular) });
  // draw every frame; drop one that misses letters
  const shots = [];
  for (const [i, fr] of all.entries()) {
    if (size.tooWide.includes(i)) { rep.dropped.push(`${fr.style === "italic" ? "italic " : ""}${fr.w}: much wider than the Regular`); continue; }
    await page.evaluate(drawFrame, { frame: fr, stackOf: stacks[fr.fam], size, text });
    await sleep(120);
    const fb = await fallbackGlyphs(cdp);
    if (fb !== 0) { rep.dropped.push(`${fr.style === "italic" ? "italic " : ""}${fr.w}: ${fb} letters missing`); continue; }
    const used = await usedFace(cdp); // for the report; a weight Chrome quietly drew with another face drops out below as a look-alike
    // Playwright waits for every font the page declares; a page with one that never arrives would time out, so ask Chrome directly
    const png = await page.screenshot({ type: "png", timeout: 15000 }).catch(async () => Buffer.from((await cdp.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
    shots.push({ fr, png, used }); rep.faces = [...(rep.faces || []), `${fr === wf.italic ? "i" : ""}${fr.w}=${used}`];
  }
  if (!shots.some(s => s.fr === regular)) return { ...rep, why: "its regular weight didn't draw" };
  const framed = await frameSet(shots.map(s => s.png), { dir: sample.dir });
  const keep = []; let itFramed = null;
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i], fm = framed[i];
    if (s.fr === wf.italic) { itFramed = fm; continue; }
    const prev = keep[keep.length - 1];
    if (prev && await frameDiff(prev.fm.png, fm.png) < 0.6) { // looks the same as the lighter one: a variable font past its range, or a missing weight
      rep.dropped.push(keep.length === 1 ? `${prev.s.fr.w}: looks the same as ${s.fr.w}` : `${s.fr.w}: looks the same as ${prev.s.fr.w}`);
      // at the light end the font starts above 100: name that look by the heavier weight (closer to where it really starts);
      // the Regular keeps its label wherever it falls
      if (keep.length === 1 || s.fr === regular) { prev.s = s; prev.fm = fm; }
      continue;
    }
    keep.push({ s, fm });
  }
  const regFramed = (keep.find(x => x.s.fr === regular) || keep[0]).fm;
  const picked = pickFrames(keep);
  const dir = outDir || path.join(ROOT, "public/shots/fonts");
  const base = path.join(dir, font.id);
  fs.mkdirSync(dir, { recursive: true });
  if (outDir) { const old = path.join(ROOT, "public/shots/fonts", font.id + ".thumb.webp"); if (fs.existsSync(old)) fs.copyFileSync(old, base + ".old.thumb.webp"); }
  if (picked.length >= 2) {
    rep.bytes = await writeStrip(picked.map(x => x.fm.thumb), base + ".weights.webp");
    rep.frames = picked.map(x => x.s.fr.w);
    // the resting thumbnail is re-cut from the same run, so the first hover doesn't shift the picture
    fs.writeFileSync(base + ".webp", regFramed.full); fs.writeFileSync(base + ".thumb.webp", regFramed.thumb);
  } else if (font.weightsRedo && !outDir) {
    // a one-off redo of a thumbnail drawn too small: the Regular alone is still the right picture
    fs.writeFileSync(base + ".webp", regFramed.full); fs.writeFileSync(base + ".thumb.webp", regFramed.thumb); rep.recut = true;
  }
  if (itFramed) {
    if (await frameDiff(itFramed.png, regFramed.png) < 0.6) rep.dropped.push("italic: looks the same as the upright");
    else { fs.writeFileSync(base + ".italic.webp", itFramed.full); fs.writeFileSync(base + ".italic.thumb.webp", itFramed.thumb); rep.italic = wf.italic.w; }
  }
  rep.ms = Date.now() - t0;
  if (rep.frames.length < 2 && rep.italic == null) return { ...rep, why: "no second weight drew (" + rep.dropped.slice(0, 3).join("; ") + ")" };
  return rep;
}
function pilotPick(n) {
  const ids = new Set(foundries.map(f => f.id));
  const paid = data.fonts.filter(x => ids.has(x.foundryId) && x.shot === "uniform" && !x.gf);
  const by = new Map();
  for (const x of paid) (by.get(x.foundryId) || by.set(x.foundryId, []).get(x.foundryId)).push(x);
  const out = [];
  for (const list of by.values()) { list.sort((a, b) => (b.styles || 0) - (a.styles || 0) || (a.order - b.order)); out.push(list[0]); }
  const free = data.fonts.filter(x => ids.has(x.foundryId) && x.gf && x.shot === "uniform").sort((a, b) => (b.gf.weights?.length || 0) - (a.gf.weights?.length || 0) || a.order - b.order);
  const freePick = [...free.filter(x => !x.gf.provider).slice(0, 5), ...free.filter(x => x.gf.provider === "fontshare").slice(0, 3)];
  return [...out.slice(0, Math.max(0, n - freePick.length)), ...freePick];
}
async function weights() {
  const ids = new Set(foundries.map(f => f.id));
  const due = PILOT ? pilotPick(PILOT) : data.fonts.filter(x => ids.has(x.foundryId) && x.shot === "uniform" && x.weightsRedo || ids.has(x.foundryId) && x.shot === "uniform" && (!x.weightsAt || x.weightsAt < x.uniformAt) && (!x.weightsTry || olderThan(x.weightsTry, WEIGHTS_RETRY_DAYS) || x.weightsTry < x.uniformAt))
    .sort((a, b) => (byId.get(a.foundryId).order - byId.get(b.foundryId).order) || (a.order - b.order)).slice(0, LIMIT);
  log(`weights: ${due.length} fonts${PILOT ? " (pilot)" : ""}`);
  const outDir = WEIGHTS_OUT ? path.resolve(WEIGHTS_OUT) : "";
  const reports = [];
  const groups = [...due.reduce((m, x) => m.set(x.foundryId, [...(m.get(x.foundryId) || []), x]), new Map()).values()];
  let ok = 0, no = 0;
  await pool(groups, CONC, async list => {
    const f = byId.get(list[0].foundryId);
    for (const font of list) {
      if (timeUp()) return;
      const ctx = await newContext(); const page = await ctx.newPage();
      try {
        const cdp = await ctx.newCDPSession(page); await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
        const r = await weightsOne(page, cdp, font, f, outDir);
        reports.push(r);
        // `weightsRedo` (set by hand in data.json): a one-off redo; a failed one gets one more night, then it is dropped
        if (r.why) {
          if (r.recut) { delete font.weights; delete font.weightsRedo; font.weightsAt = now(); } // the old strip no longer matches the new thumbnail
          else if (font.weightsRedo === true) font.weightsRedo = 1; else delete font.weightsRedo;
          Object.assign(font, { weightsTry: now(), weightsFail: r.why.slice(0, 120) }); no++; log(`  · weights ${font.id}: ${r.why.slice(0, 80)}`); }
        else {
          Object.assign(font, { weightsTry: now(), weightsAt: now() }); delete font.weightsFail; delete font.weightsRedo;
          if (r.frames.length >= 2) font.weights = r.frames; else delete font.weights;
          if (r.italic != null) { font.italicShot = true; if (font.italics !== true) Object.assign(font, { italics: true, italicsAt: now() }); } else delete font.italicShot;
          ok++; log(`  ✓ weights ${font.id}: ${r.frames.join(",") || "-"}${r.italic != null ? " + italic" : ""} (${r.how || "faces"})${r.dropped.length ? " · dropped " + r.dropped.length : ""}`);
        }
      } catch (e) {
        reports.push({ id: font.id, name: font.name, foundry: font.foundryId, why: String(e.message).slice(0, 160) });
        if (font.weightsRedo === true) font.weightsRedo = 1; else delete font.weightsRedo;
        Object.assign(font, { weightsTry: now(), weightsFail: String(e.message).slice(0, 120) }); no++; log("  ✗ weights", font.id, e.message.slice(0, 80));
      } finally { await ctx.close(); save(); }
    }
  });
  if (outDir) fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(reports, null, 1));
  stats.weights = ok; stats.weightsNone = no;
}

/* ---------- personality (Claude Haiku rates each screenshot once) ---------- */
async function personality() {
  if (!personalityEnabled()) { log("personality: skipped (no ANTHROPIC_API_KEY)"); return; }
  const ids = new Set(foundries.map(f => f.id));
  const noUniform = x => byId.get(x.foundryId)?.cfg?.fonts?.[x.id.split("--").slice(1).join("--")]?.uniform === false; // `uniform: false` in foundries.yaml
  const due = data.fonts.filter(x => ids.has(x.foundryId) && x.scan === "done" && x.shotId && !noUniform(x) && (!x.mood || !x.moodAt || x.moodAt < x.shotAt || !x.category)).slice(0, LIMIT);
  log(`personality: ${due.length} fonts to rate`);
  let done = 0, failed = 0;
  await pool(due, 6, async x => {
    if (timeUp()) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await ratePersonality(x);
        if (r) {
          x.mood = r.mood; x.moodAt = now(); done++;
          // fill a missing category (a manual one in foundries.yaml always wins at merge/capture)
          if (!x.category && r.category) x.category = r.category;
        }
        break;
      } catch (e) {
        if (attempt === 2 || !/429|529|overloaded|rate/i.test(e.message)) { failed++; log("  ✗ mood", x.id, e.message.slice(0, 80)); break; }
        await sleep(5000 * (attempt + 1));
      }
    }
    save();
  });
  log(`personality: rated ${done}${failed ? `, ${failed} failed` : ""}`);
}

/* ---------- run ---------- */
try {
  if (PHASES.release) await discover(true);
  if (PHASES.homepages) await homepages();
  if (PHASES.discover) await discover(false);
  if (PHASES.capture) await capture();
  if (PHASES.uniform) await uniform();
  if (PHASES.scripts) await scripts();
  if (PHASES.italics) await italics();
  if (PHASES.weights) await weights();
  if (PHASES.personality) await personality();
} finally {
  await browser.close();
  save(true);
  const q = data.fonts.filter(x => x.scan === "queued").length;
  log("done", JSON.stringify(stats), `· fonts total ${data.fonts.length}, queued ${q}`, timeUp() ? "· stopped at time budget" : "");
}
