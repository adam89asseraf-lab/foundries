// Adobe Fonts (Typekit) library: every family's name, foundry and link, for the "Adobe Fonts" tag on the site.
// Reads fonts.adobe.com's own browse results (/fonts/search.json, 24 families a page, about 230 pages) inside a real
// browser page, a few pages at a time. Writes data/adobe-fonts.json; scripts/adobe-match.mjs pairs it with our fonts.
//
//   node crawler/adobe-fonts.mjs            fetch and save (keeps the old file if the result looks wrong)
//
// Never fatal: when Adobe can't be reached or the answer looks broken, the old list stays and the run exits 0,
// so the nightly crawl and the deploy carry on.
import fs from "node:fs";
import { now, loadData, loadYamlDoc, yamlEntries, merge } from "./lib/store.mjs";
import { launch } from "./lib/browser.mjs";
import { matchAdobe, loadAdobe, ADOBE_FILE, MATCH_FILE } from "../scripts/adobe-match.mjs";

const log = (...a) => console.log("[adobe]", ...a);
const CANARIES = ["Lato", "Obviously", "Degular"]; // families that have been on Adobe Fonts for years

async function fetchLibrary() {
  const { browser, newContext } = await launch();
  try {
    const ctx = await newContext(); const page = await ctx.newPage();
    await page.goto("https://fonts.adobe.com/fonts", { waitUntil: "domcontentloaded", timeout: 60000 });
    return await page.evaluate(async () => {
      const ent = s => s.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
      const parse = h => h.split("</af-family-card>").map(c => {
        const n = c.match(/data-family-name="([^"]+)"/), s = c.match(/data-slug="([^"]+)"/);
        const f = c.match(/slot="foundry-name">\s*([\s\S]*?)\s*<\/span>/), k = c.match(/slot="font-count">\s*(\d+)/);
        return n && s ? { name: ent(n[1]), slug: s[1], foundry: f ? ent(f[1]) : "", fonts: k ? +k[1] : null } : null;
      }).filter(Boolean);
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const get = async (p, tries = 3) => {
        let why = "";
        for (let i = 0; i < tries; i++) {
          try {
            const r = await fetch("/fonts/search.json?sort=alpha&page=" + p, { headers: { Accept: "application/json" } });
            if (r.ok) return await r.json();
            why = "HTTP " + r.status;
          } catch (e) { why = String(e); }
          await sleep(3000 * (i + 1));
        }
        throw new Error("page " + p + ": " + why);
      };
      const first = await get(1);
      const total = first.totalFamilies, pages = first.totalPages;
      const all = parse(first.content.fontCards), todo = [...Array(pages - 1)].map((_, i) => i + 2);
      // three at a time with a short pause: about a minute for the whole library
      const failed = [];
      await Promise.all([0, 1, 2].map(async () => {
        while (todo.length) { const p = todo.shift(); try { all.push(...parse((await get(p)).content.fontCards)); } catch { failed.push(p); } await sleep(300); }
      }));
      // a page that failed gets another go at the end, one at a time and slower
      const errors = [];
      for (const p of failed) { await sleep(5000); try { all.push(...parse((await get(p, 4)).content.fontCards)); } catch (e) { errors.push(e.message); } }
      return { total, families: all, errors };
    });
  } finally { await browser.close(); }
}

try {
  const { total, families, errors } = await fetchLibrary();
  if (errors.length) log(`${errors.length} pages couldn't be read:`, errors.join("; "));
  const bySlug = new Map(families.map(f => [f.slug, f]));
  const list = [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
  const old = loadAdobe();
  const whole = list.filter(f => f.name && f.slug && f.foundry).length / Math.max(1, list.length);
  const problems = [
    list.length < total * 0.97 && `got ${list.length} of ${total} families`,
    old && list.length < old.families.length * 0.9 && `only ${list.length} families, last time ${old.families.length}`,
    whole < 0.99 && `${Math.round((1 - whole) * 100)}% of cards had no name or foundry (page layout changed?)`,
    ...CANARIES.filter(c => !list.some(f => f.name === c)).map(c => `"${c}" missing`),
  ].filter(Boolean);
  if (problems.length) { log("kept the old list:", problems.join("; ")); process.exit(0); }
  const L = ['{"updatedAt":' + JSON.stringify(now()) + ',"total":' + total + ',"families":['];
  list.forEach((f, i) => L.push(JSON.stringify(f) + (i < list.length - 1 ? "," : "")));
  fs.writeFileSync(ADOBE_FILE, L.join("\n") + "\n]}\n");
  // the matches, written down so each night's git diff shows which tags came and went
  const { data } = merge(loadData(), yamlEntries(loadYamlDoc()));
  const m = matchAdobe(data.fonts, data.foundries, loadAdobe());
  fs.writeFileSync(MATCH_FILE, "{\n" + [...m].sort(([a], [b]) => a.localeCompare(b)).map(([id, x]) => JSON.stringify(id) + ":" + JSON.stringify(x)).join(",\n") + "\n}\n");
  log(`saved ${list.length} families; ${m.size} of our fonts are on Adobe Fonts`);
} catch (e) {
  log("couldn't read Adobe Fonts, kept the old list:", String(e.message || e).slice(0, 200));
}
