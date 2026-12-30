#!/usr/bin/env node
// Foundries crawler.
//   node crawler/crawl.mjs [--homepages] [--discover] [--capture] [--release-check]
//                          [--limit N] [--only id[,id]] [--max-minutes M] [--concurrency 4]
// With no phase flags it runs homepages + discover + capture (the nightly incremental run).
import fs from "node:fs";
import path from "node:path";
import { loadData, saveData, forSave, dump, loadYamlDoc, yamlEntries, merge, clearRescanFlags, slugify, now, ROOT } from "./lib/store.mjs";
import { launch, open, prepare, shoot, writeShot, writeImageShot, removeShot, moveShots, pool } from "./lib/browser.mjs";
import { typeSnippet, qualityCheck, scrollToTypeTester, discoverLinks, pageText, finishAnimations, hideCookieBanners, coverImage } from "./snippets.mjs";
import { categorise, categoriseWithHaiku, CATS } from "./categorise.mjs";
import { googleFamilies, specimenHtml, googleFontRecord, googleSubsets } from "./google-fonts.mjs";
import { fontshareFamilies } from "./fontshare.mjs";
import { ratePersonality, personalityEnabled } from "./personality.mjs";
import { italicEvidence, decideItalics, nameHasItalic } from "./italics.mjs";
import { SAMPLE, detectFace, renderUniform, axesFor, fallbackGlyphs, placeholderFace, repeatedShape, SCRIPT_TESTS, scriptsFromSubsets, wrongFace, faceQuery } from "./uniform.mjs";
import { writeSpecimen, frameSet, writeStrip, frameDiff } from "./lib/specimen-frame.mjs";
import { discoverOne, nameFor, safeDecode, hash } from "./lib/discover.mjs";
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
// pickFonts, nameFor and discoverOne live in lib/discover.mjs (shared with scripts/catalog-audit.mjs)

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
          : await googleFamilies({ limit: f.cfg.limit || 300, newDays: f.cfg.includeNew ? 30 : 0, include: f.cfg.include || [], subsets: f.cfg.includeSubsets || [], subsetsSkip: f.cfg.includeSubsetsSkip || null });
        // drop families that left the catalogue, with their screenshots. A Google family stays once listed, even when
        // it slips out of the top N: dropping it on a popularity reshuffle deleted pictures that open pages still showed.
        const keep = new Set(fams.map(g => g.u));
        if (src === "google-fonts") for (const x of data.fonts) if (x.foundryId === f.id && fams.served.has(x.url) && !f.cfg?.fonts?.[slugify(x.name)]?.skip) keep.add(x.url);
        for (const x of data.fonts.filter(x => x.foundryId === f.id && !keep.has(x.url))) removeShot(x.shotId || `fonts/${x.id}`);
        data.fonts = data.fonts.filter(x => x.foundryId !== f.id || keep.has(x.url));
        const have = new Set(data.fonts.filter(x => x.foundryId === f.id).map(x => x.url));
        let order = Math.max(0, ...data.fonts.filter(x => x.foundryId === f.id).map(x => x.order || 0));
        const wasChecked = !!f.catalogCheckedAt, added = [];
        // Google `limit:` raised in foundries.yaml (top 50 -> top 300): this one check also takes the newly covered
        // popular families. They count as part of the existing list, so they get its date, not a "new" one.
        const limit = f.cfg.limit || 300, grew = src === "google-fonts" && limit > (f.listedLimit || 0);
        for (const g of fams) {
          if (have.has(g.u)) continue;
          // weekly check: only genuinely new families; popularity reshuffles shouldn't keep growing the list
          const widened = grew && g.popular && !g.fresh && !g.picked;
          if (release && wasChecked && !g.fresh && !g.picked && !widened) continue;
          const id = `${f.id}--${slugify(g.family)}`;
          if (f.cfg?.fonts?.[slugify(g.family)]?.skip) continue;
          const rec = googleFontRecord(f, g, id, ++order, release && wasChecked);
          if (widened && wasChecked && f.addedAt) rec.addedAt = f.addedAt; // not new releases: keep them off the top of "Newest"
          data.fonts.push(rec); added.push(rec);
        }
        if (src === "google-fonts") f.listedLimit = limit;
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
      const { url, links, tried } = await discoverOne(page, f, { release, timeUp });
      if (tried.length) log(`  ${f.id}: looked for a fuller list: ${tried.map(t => `${t.u} (${t.error || t.n + " fonts" + (t.ok ? ", used" : "")})`).join("; ")}`);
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
const ovOf = (font, f) => f.cfg?.fonts?.[font.id.split("--").slice(1).join("--")] || {};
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
      dropHebrew(font);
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
/**
 * In the page: a member page one level below the font's own URL (/catalog/graphik -> /catalog/graphik/graphik), taken from
 * links at any depth below it (style links like /catalog/graphik/graphik/thin count too), preferring the member named like
 * the font. Runs in the browser.
 */
function memberPage(base) {
  const b = new URL(base), root = b.origin + b.pathname.replace(/\/$/, "") + "/";
  const norm = s => s.toLowerCase().replace(/[_-]+/g, "");
  const own = norm(b.pathname.replace(/\/$/, "").split("/").pop());
  const segs = [...new Set([...document.querySelectorAll("a[href]")].map(a => { try { const u = new URL(a.href, location.href); return u.origin + u.pathname; } catch (e) { return ""; } })
    .filter(u => u.startsWith(root)).map(u => u.slice(root.length).split("/")[0])
    .filter(s => s && !/trial|licen[cs]e|buy|cart|pdf|download|in-use|specimen/i.test(s)))];
  const pick = segs.find(s => norm(s) === own) || segs.find(s => norm(s) === own + "text") || segs[0]; // Lyon -> Lyon Text
  return pick ? root + pick : null;
}
function testerFor(font, f) {
  const ov = f.cfg?.fonts?.[font.id.split("--").slice(1).join("--")] || {};
  const tpl = ov.testerUrl ?? f.cfg?.testerUrl;
  if (!tpl) return null;
  const name = ov.testerName || font.name;
  return { url: tpl.replace("{name}", encodeURIComponent(name)), name };
}
// A font that draws both Latin and Hebrew has two sets of pictures. The font itself carries the Latin one, which the site
// shows; `font.hebrew` carries the Hebrew one (files "<id>.he.webp", "<id>.he.weights.webp"…, with its own dates and
// weights), shown while the site's language filter is on Hebrew. A Hebrew-only font has one set, its Hebrew.
const SET_FIELDS = ["shotAt", "uniformAt", "uniformHead", "uniformBody", "weights", "weightsAt", "weightsFull", "weightsTry", "weightsFail", "weightsFullTry", "italicShot"];
const isHebrew = k => /^hebrew/.test(k || "");
function dropHebrew(font) { if (font.hebrew) removeShot(font.hebrew.shotId); delete font.hebrew; }
/** `latin: false` on a font in foundries.yaml: its English letters aren't its own (a stock Myriad or Times, or empty boxes), so it is shown in Hebrew. */
const noLatin = x => byId.get(x.foundryId)?.cfg?.fonts?.[x.id.split("--").slice(1).join("--")]?.latin === false;
/** Its picture is a Hebrew specimen though the font has Latin too: due for a Latin one (tried again after 30 days if that fails). */
const owesLatin = x => !noLatin(x) && x.shot === "uniform" && isHebrew(x.uniformScript) && x.uniformAt >= x.shotAt && !!x.scripts?.includes("latin") && olderThan(x.latinTry, UNIFORM_RETRY_DAYS);
/** The font's Hebrew pictures, as they are, become its Hebrew set, which makes room for the Latin ones. */
function moveToHebrew(font) {
  dropHebrew(font);
  const id = `fonts/${font.id}`, set = { shotId: id + ".he" };
  moveShots(id, set.shotId);
  for (const k of SET_FIELDS) { if (font[k] !== undefined) set[k] = font[k]; delete font[k]; }
  font.hebrew = set;
}
/** The other way round: the Hebrew set becomes the font's only one again. */
function backToHebrew(font) {
  const id = `fonts/${font.id}`, { shotId, ...set } = font.hebrew;
  removeShot(id, { keepHebrew: true }); moveShots(shotId, id);
  for (const k of SET_FIELDS) delete font[k];
  Object.assign(font, set, { uniformScript: set.uniformBody === SAMPLE["hebrew-letters"].body ? "hebrew-letters" : "hebrew" }); delete font.hebrew;
}
/** The sample a font is drawn with. `comma: false` on a font in foundries.yaml: it has no comma, so its lines go without. */
const sampleOf = (font, k) => {
  const s = SAMPLE[k];
  return s && ovOf(font, byId.get(font.foundryId) || {}).comma === false ? { ...s, body: s.body.replaceAll(",", "") } : s;
};
/** `face` on a font in foundries.yaml names the webfont to draw with (a type tester listing its Thin first, one half of a
 *  font duo). Waits for the page to offer it and loads it; [] when it doesn't. */
async function pinnedFace(page, name) {
  const there = await page.waitForFunction(async n => {
    const own = [...document.fonts].filter(x => x.family.replace(/^["']|["']$/g, "") === n);
    return own.length > 0 && (await Promise.all(own.map(x => x.load().then(() => true, () => false)))).some(Boolean);
  }, name, { timeout: 20000 }).then(() => true, () => false);
  return there ? [{ fam: name, named: true }] : [];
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
  let found = await page.evaluate(detectFace, tester ? tester.name : faceQuery(font, f, data.fonts));
  // a family overview page (Commercial Type's /catalog/graphik lists Graphik, Graphik Wide, …) often loads no webfont;
  // its members' pages (/catalog/graphik/graphik) do, so try the member named like the family, else the first one
  if (!found.length && !tester && !font.gf) {
    const sub = await page.evaluate(memberPage, font.url).catch(() => null);
    if (sub) {
      await open(page, sub); await prepare(page);
      for (let i = 0; i < 4; i++) { await page.evaluate(() => { document.scrollingElement.scrollTop += innerHeight; }); await sleep(300); }
      await page.evaluate(() => { document.scrollingElement.scrollTop = 0; });
      found = await page.evaluate(detectFace, faceQuery(font, f, data.fonts));
    }
  }
  const pin = ovOf(font, f).face;
  if (pin) found = await pinnedFace(page, pin);
  if (pin && !found.length) return `its face ${pin} wasn't on the page this time`;
  if (!found.length) return "no webfont for this font on its page";
  // never draw with a face that is plainly another design or font (a mono sibling, the site's font, another family);
  // on a type tester only a face named like the font counts (an unknown name shows some other font)
  const cands = found.filter(c => !wrongFace(c.fam, font, f, data.fonts) && (!tester || c.named));
  if (tester && !cands.length) return `the type tester didn't load ${tester.name}`;
  if (!cands.length) return "only wrong faces on its page: " + wrongFace(found[0].fam, font, f, data.fonts);
  // the first candidate that draws a whole sample by itself (Hebrew fonts show Hebrew; Cyrillic only when Latin is missing)
  // a face not named like the font that another font of this foundry already uses is the site's own font, not this one
  const taken = new Set(data.fonts.filter(x => x.foundryId === font.foundryId && x.id !== font.id && x.shot === "uniform").map(x => x.uniformFace));
  // width/rounded siblings of one variable font: draw at the width the name asks for (`axes` in foundries.yaml overrides)
  const ov = f.cfg?.fonts?.[font.id.split("--").slice(1).join("--")] || {};
  const axes = ov.axes ?? axesFor(font.name);
  // draws the sample on the page; true when every letter came from this face
  let placeholder = null;
  const draws = async (c, k) => {
    await page.evaluate(renderUniform, { face: c, sample: sampleOf(font, k), colors: UNIFORM_COLORS });
    if ((await fallbackGlyphs(cdp)) !== 0) return false;
    if (await page.evaluate(placeholderFace, { stack: c.stack || [c.fam], text: sampleOf(font, k).head + sampleOf(font, k).body })) { placeholder = c.fam; return false; }
    if (await page.evaluate(repeatedShape, { stack: c.stack || [c.fam], text: sampleOf(font, k).head + sampleOf(font, k).body })) return false;
    await sleep(250);
    return true;
  };
  // a Hebrew specimen getting its Latin one: only in the face it already shows, and in no other script
  const toLatin = owesLatin(font), own = toLatin ? cands.filter(c => c.fam === font.uniformFace) : cands;
  if (!own.length) return `its face ${font.uniformFace} wasn't on the page this time`;
  for (const c0 of own) for (const k of toLatin ? ["latin"] : noLatin(font) ? ["hebrew", "hebrew-letters"] : ["latin", "hebrew", "cyrillic", "hebrew-letters"]) {
    const c = axes ? { ...c0, axes } : c0;
    if (!c.named && taken.has(c.fam)) break;
    if (k === "hebrew-letters" && !c.named) break;
    if (!(await draws(c, k))) continue;
    const png = await page.screenshot({ type: "png" });
    if (toLatin) moveToHebrew(font); // before the new picture takes the old one's file name
    // keep the previous screenshot when the face isn't named like the font, so a wrong guess can be undone
    if (!c.named) for (const ext of [".webp", ".thumb.webp"]) { const src = path.join(ROOT, "public/shots/fonts", font.id + ext); if (fs.existsSync(src) && font.shot !== "uniform") fs.copyFileSync(src, src.replace(ext, ".pre" + ext)); }
    await writeSpecimen(png, path.join(ROOT, "public/shots/fonts", font.id), { dir: SAMPLE[k].dir });
    // a redraw only because the sample text changed, in the same face: the font's personality rating and its scripts still
    // hold, so they are stamped fresh instead of being worked out again (an LLM call, a page visit)
    const stamp = toLatin ? font.hebrew : font, sameFace = font.uniformFace === c.fam;
    const same = font.shot === "uniform" && sameFace && (font.uniformScript === k || toLatin);
    const keepMood = same && font.moodAt && font.moodAt >= (stamp.shotAt || ""), keepScripts = same && font.scriptsAt && font.scriptsAt >= (stamp.uniformAt || "");
    Object.assign(font, { shotId: `fonts/${font.id}`, shotAt: now(), uniformAt: now(), shot: "uniform", uniformFace: c.fam, uniformScript: k, uniformHead: SAMPLE[k].head, uniformBody: sampleOf(font, k).body, uniformNamed: !!c.named, uniformFrame: 2, ...(axes ? { uniformAxes: axes } : {}) });
    if (!axes) delete font.uniformAxes;
    if (keepMood) font.moodAt = now();
    if (keepScripts) font.scriptsAt = now();
    for (const key of ["quality", "qualityNote", "uniformFail", "sampleTry", "latinTry"]) delete font[key];
    // the Hebrew set: drawn next to a Latin specimen in the same face (one just moved over is already there)
    if (k !== "latin" || !sameFace) dropHebrew(font);
    if (k === "latin" && !toLatin && (c.named || !font.scripts || font.scripts.includes("hebrew"))) for (const h of ["hebrew", "hebrew-letters"]) {
      if (h === "hebrew-letters" && !c.named || !(await draws(c, h))) continue;
      const shotId = `fonts/${font.id}.he`;
      await writeSpecimen(await page.screenshot({ type: "png" }), path.join(ROOT, "public/shots", shotId), { dir: SAMPLE[h].dir });
      font.hebrew = { ...font.hebrew, shotId, shotAt: now(), uniformAt: now(), uniformHead: SAMPLE[h].head, uniformBody: SAMPLE[h].body };
      break;
    }
    return null;
  }
  return placeholder && cands.length === 1 ? `${placeholder} is a placeholder face (every letter the same shape)` : "letters missing in " + cands.map(c => c.fam).join(", ");
}
async function uniform() {
  // a uniform specimen drawn with an older headline or paragraph for its script is redrawn; one that fails to redraw keeps
  // its picture (and its hover strip) and is tried again after UNIFORM_RETRY_DAYS (sampleTry)
  for (const x of data.fonts) if (x.hebrew && noLatin(x)) { backToHebrew(x); log(`  ↩ ${x.id} shows its Hebrew (latin: false)`); }
  const outdated = (set, k) => !!SAMPLE[k] && (set.uniformHead !== SAMPLE[k].head || set.uniformBody !== (set.foundryId ? sampleOf(set, k) : SAMPLE[k]).body);
  const sampleChanged = x => x.shot === "uniform" && (outdated(x, x.uniformScript) || !!x.hebrew && outdated(x.hebrew, "hebrew") && outdated(x.hebrew, "hebrew-letters"));
  const headChanged = x => sampleChanged(x) && olderThan(x.sampleTry, UNIFORM_RETRY_DAYS);
  const ids = new Set(foundries.map(f => f.id));
  const noUniform = x => byId.get(x.foundryId)?.cfg?.fonts?.[x.id.split("--").slice(1).join("--")]?.uniform === false; // `uniform: false` in foundries.yaml
  const due = data.fonts.filter(x => ids.has(x.foundryId) && x.scan === "done" && x.shotId && !noUniform(x) &&
    (x.uniformFail ? olderThan(x.uniformAt, UNIFORM_RETRY_DAYS) && x.uniformAt < x.shotAt || olderThan(x.uniformAt, UNIFORM_RETRY_DAYS) : !x.uniformAt || x.uniformAt < x.shotAt || headChanged(x) || owesLatin(x)))
    // fonts never drawn come before redraws, so new fonts aren't held back by a big redraw
    .sort((a, b) => (!!a.uniformAt - !!b.uniformAt) || (byId.get(a.foundryId).order - byId.get(b.foundryId).order) || (a.order - b.order)).slice(0, LIMIT);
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
        const toLatin = owesLatin(font), redraw = sampleChanged(font) && !font.uniformFail;
        const why = await uniformOne(ctx, page, cdp, font, f);
        if (why && toLatin) { font.latinTry = now(); no++; log(`  · ${font.id} stays in Hebrew, the Latin sample didn't draw (${why.slice(0, 60)})`); }
        else if (why && redraw) { font.sampleTry = now(); no++; log(`  · ${font.id} kept its picture, new sample didn't draw (${why.slice(0, 60)})`); }
        else if (why) { Object.assign(font, { uniformAt: now(), uniformFail: why.slice(0, 120) }); no++; log(`  · ${font.id} kept its screenshot (${why.slice(0, 60)})`); }
        else { ok++; log(`  ✓ uniform ${font.id} (${font.uniformFace}, ${font.uniformScript})`); }
      } catch (e) {
        if (owesLatin(font)) font.latinTry = now();
        else if (sampleChanged(font) && !font.uniformFail) font.sampleTry = now();
        else Object.assign(font, { uniformAt: now(), uniformFail: String(e.message).slice(0, 120) });
        no++; log("  ✗ uniform", font.id, e.message.slice(0, 80));
      } finally { await ctx.close(); save(); }
    }
  });
  // undo: an unnamed face used for 2+ fonts of one foundry is the site's own font → put the earlier screenshots back
  const reused = {};
  for (const x of data.fonts.filter(x => x.shot === "uniform" && x.uniformNamed === false)) (reused[x.foundryId + "|" + x.uniformFace] ||= []).push(x);
  for (const list of Object.values(reused).filter(l => l.length >= 2)) for (const x of list) {
    for (const ext of [".webp", ".thumb.webp"]) { const pre = path.join(ROOT, "public/shots/fonts", x.id + ".pre" + ext); if (fs.existsSync(pre)) fs.renameSync(pre, pre.replace(".pre" + ext, ext)); }
    dropHebrew(x);
    for (const k of ["shot", "uniformFace", "uniformScript", "uniformHead", "uniformBody", "uniformNamed"]) delete x[k];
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
          const cands = await page.evaluate(detectFace, faceQuery(font, byId.get(font.foundryId), data.fonts));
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
          if (fonts.length && fonts.every(f => f.isCustomFont) && !(await page.evaluate(repeatedShape, { stack: face.stack || [face.fam], text: SCRIPT_TESTS[k] }))) found.push(k);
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
/** Visits the font's page once and draws the weights of each picture set in `sets` (setsOf below); returns one report per set. */
async function weightsOne(page, cdp, font, f, outDir, sets) {
  const blank = () => ({ id: font.id, name: font.name, foundry: font.foundryId, face: font.uniformFace, how: "", frames: [], dropped: [], italic: null });
  const none = why => sets.map(() => ({ ...blank(), why }));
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
    const pin = ovOf(font, f).face;
    const found = pin ? await pinnedFace(page, pin) : await page.evaluate(detectFace, tester ? tester.name : faceQuery(font, f, data.fonts));
    face = found.find(c => c.fam === font.uniformFace);
    if (!face) return none(`its face ${font.uniformFace} wasn't on the page this time`);
  }
  const stacks = { [face.fam]: face.stack || [face.fam] };
  const wf = await page.evaluate(weightFaces, { fam: face.fam, stack: face.stack });
  if (wf.upright.length < 2 && !wf.italic) return none("only one weight found on its page");
  const regular = wf.upright.length ? restFrame(wf.upright) : { w: 400, fam: face.fam, css: "400", style: "normal", vf: false };
  const out = [];
  for (const set of sets) out.push(await weightsSet(page, cdp, { ...blank(), how: wf.how }, { wf, regular, stacks, set, outDir, recut: !!font.weightsRedo }));
  return out;
}
async function weightsSet(page, cdp, rep, { wf, regular, stacks, set, outDir, recut }) {
  const t0 = Date.now(), sample = set.at.foundryId ? sampleOf(set.at, set.script) : SAMPLE[set.script];
  const text = sample.head + sample.body;
  await page.evaluate(renderUniform, { face: { fam: regular.fam, stack: stacks[regular.fam] }, sample, colors: UNIFORM_COLORS });
  const ups = wf.upright.length ? wf.upright : [regular];
  const all = [...ups, ...(wf.italic ? [wf.italic] : [])];
  const size = await page.evaluate(sizeForFrames, { frames: all, stacks, text, restAt: all.indexOf(regular) });
  // draw every frame; drop one that misses letters
  const shots = [];
  // the Regular's baseline in each line, which every other weight is lined up to
  const baseline = await page.evaluate(drawFrame, { frame: regular, stackOf: stacks[regular.fam], size, text });
  for (const [i, fr] of all.entries()) {
    if (size.tooWide.includes(i)) { rep.dropped.push(`${fr.style === "italic" ? "italic " : ""}${fr.w}: much wider than the Regular`); continue; }
    await page.evaluate(drawFrame, { frame: fr, stackOf: stacks[fr.fam], size, text, base: Array.isArray(baseline) ? baseline : null });
    await sleep(120);
    const fb = await fallbackGlyphs(cdp);
    if (fb !== 0) { rep.dropped.push(`${fr.style === "italic" ? "italic " : ""}${fr.w}: ${fb} letters missing`); continue; }
    if (await page.evaluate(placeholderFace, { stack: stacks[fr.fam] || [fr.fam], text })) { rep.dropped.push(`${fr.style === "italic" ? "italic " : ""}${fr.w}: a placeholder face`); continue; }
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
  const base = path.join(dir, set.file);
  fs.mkdirSync(dir, { recursive: true });
  if (outDir) { const old = path.join(ROOT, "public/shots/fonts", set.file + ".thumb.webp"); if (fs.existsSync(old)) fs.copyFileSync(old, base + ".old.thumb.webp"); }
  if (picked.length >= 2) {
    rep.bytes = await writeStrip(picked.map(x => x.fm.thumb), base + ".weights.webp");
    rep.frames = picked.map(x => x.s.fr.w);
    // full-size pictures of each weight for the full-screen viewer's weight slider (<id>.w<weight>.webp, 1600 × 640);
    // the Regular is the specimen itself (<id>.webp). Old ones from an earlier run go first, as the weights can change.
    for (const old of fs.readdirSync(dir).filter(n => n.startsWith(set.file + ".w") && /^\.w\d+\.webp$/.test(n.slice(set.file.length)))) fs.unlinkSync(path.join(dir, old));
    for (const x of picked) if (x.fm !== regFramed) { fs.writeFileSync(base + `.w${x.s.fr.w}.webp`, x.fm.full); rep.fullBytes = (rep.fullBytes || 0) + x.fm.full.length; }
    rep.full = true;
    // the resting thumbnail is re-cut from the same run, so the first hover doesn't shift the picture
    fs.writeFileSync(base + ".webp", regFramed.full); fs.writeFileSync(base + ".thumb.webp", regFramed.thumb);
  } else if (recut && !outDir) {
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
/** The font's picture sets: its own (`at` is where its dates and weights are kept) and, beside a Latin one, its Hebrew. */
const setsOf = x => [{ at: x, file: x.id, script: SAMPLE[x.uniformScript] ? x.uniformScript : "latin" },
  ...(x.hebrew ? [{ at: x.hebrew, file: x.id + ".he", script: x.hebrew.uniformHead === SAMPLE.hebrew.head && x.hebrew.uniformBody === SAMPLE.hebrew.body ? "hebrew" : "hebrew-letters" }] : [])];
const stripStale = s => (!s.weightsAt || s.weightsAt < s.uniformAt) && (!s.weightsTry || olderThan(s.weightsTry, WEIGHTS_RETRY_DAYS) || s.weightsTry < s.uniformAt);
const wantsFull = s => s.weights?.length >= 2 && !s.weightsFull && !s.weightsFullTry && s.weightsAt >= (s.uniformAt || "");
async function weights() {
  const ids = new Set(foundries.map(f => f.id));
  const due = PILOT ? pilotPick(PILOT) : data.fonts.filter(x => ids.has(x.foundryId) && x.shot === "uniform" && (x.weightsRedo || setsOf(x).some(s => stripStale(s.at))))
    .sort((a, b) => (byId.get(a.foundryId).order - byId.get(b.foundryId).order) || (a.order - b.order));
  // fonts whose weight strip predates the full-size pictures (the viewer's weight slider): one redo each, after the rest
  if (!PILOT) { const inDue = new Set(due.map(x => x.id));
    due.push(...data.fonts.filter(x => ids.has(x.foundryId) && x.shot === "uniform" && !inDue.has(x.id) && setsOf(x).some(s => wantsFull(s.at)))); }
  due.splice(LIMIT);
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
      let tried = setsOf(font).slice(0, 1);
      try {
        const cdp = await ctx.newCDPSession(page); await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
        const sets = PILOT ? setsOf(font).slice(0, 1) : setsOf(font).filter(s => font.weightsRedo || stripStale(s.at) || wantsFull(s.at));
        tried = sets;
        const res = await weightsOne(page, cdp, font, f, outDir, sets), redo = font.weightsRedo;
        reports.push(...res);
        // `weightsRedo` (set by hand in data.json): a one-off redo; a failed one gets one more night, then it is dropped
        if (redo === true && res.some(r => r.why && !r.recut)) font.weightsRedo = 1; else delete font.weightsRedo;
        res.forEach((r, i) => {
          const s = sets[i].at, name = sets[i].file;
          if (r.why) {
            if (r.recut) { delete s.weights; s.weightsAt = now(); } // the old strip no longer matches the new thumbnail
            if (s.weights && !s.weightsFull) s.weightsFullTry = now(); // a backfill that didn't work: not tried again every night
            Object.assign(s, { weightsTry: now(), weightsFail: r.why.slice(0, 120) }); no++; log(`  · weights ${name}: ${r.why.slice(0, 80)}`); }
          else {
            Object.assign(s, { weightsTry: now(), weightsAt: now() }); delete s.weightsFail;
            if (r.frames.length >= 2) s.weights = r.frames; else delete s.weights;
            if (r.full && s.weights) s.weightsFull = true; else delete s.weightsFull;
            delete s.weightsFullTry;
            if (r.italic != null) { s.italicShot = true; if (font.italics !== true) Object.assign(font, { italics: true, italicsAt: now() }); } else delete s.italicShot;
            ok++; log(`  ✓ weights ${name}: ${r.frames.join(",") || "-"}${r.italic != null ? " + italic" : ""} (${r.how || "faces"})${r.dropped.length ? " · dropped " + r.dropped.length : ""}`);
          }
        });
      } catch (e) {
        reports.push({ id: font.id, name: font.name, foundry: font.foundryId, why: String(e.message).slice(0, 160) });
        if (font.weightsRedo === true) font.weightsRedo = 1; else delete font.weightsRedo;
        for (const { at: s } of tried) { if (s.weights && !s.weightsFull) s.weightsFullTry = now(); Object.assign(s, { weightsTry: now(), weightsFail: String(e.message).slice(0, 120) }); }
        no++; log("  ✗ weights", font.id, e.message.slice(0, 80));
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
