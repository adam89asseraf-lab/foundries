// Search and AI-engine files for the built site, run after build-site.mjs: robots.txt, sitemap.xml, llms.txt,
// plus the share image and icons from seo/. Reads the merged data that build-site.mjs wrote to _site/.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../crawler/lib/store.mjs";
import { buildPages } from "./seo-pages.mjs";

const SITE = "https://foundrizz.com";
const out = path.join(ROOT, "_site");
const data = JSON.parse(fs.readFileSync(path.join(out, "data/data.json"), "utf8"));
const day = (data.updatedAt || new Date().toISOString()).slice(0, 10);

// share image, favicon, touch icon
fs.cpSync(path.join(ROOT, "seo"), out, { recursive: true });

// robots.txt: everyone (search engines and AI crawlers alike) may read everything. admin.html is kept out of
// results by its own noindex tag, which crawlers only see if they are allowed to fetch the page.
fs.writeFileSync(path.join(out, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

// static foundry and topic pages
const built = buildPages(data, out);

// sitemap.xml: only real pages (hash views like #foundries are the same page to a crawler); thin pages are left out
const urls = [["/", "daily", "1.0"], ["/play.html", "weekly", "0.6"], ...built.pages.filter(p => p.indexable).map(p => [p.url, "daily", p.url.split("/").length > 3 ? "0.7" : "0.8"])];
fs.writeFileSync(path.join(out, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  urls.map(([u, f, p]) => `  <url><loc>${SITE}${u}</loc><lastmod>${day}</lastmod><changefreq>${f}</changefreq><priority>${p}</priority></url>`).join("\n") +
  `\n</urlset>\n`);

// llms.txt (llmstxt.org): a plain summary an AI assistant can read without running the site's JavaScript
const shown = data.fonts.filter(f => f.shotId);
const count = (arr, key) => arr.reduce((m, x) => (x[key] && m.set(x[key], (m.get(x[key]) || 0) + 1), m), new Map());
const perFoundry = count(shown, "foundryId");
const cats = [...count(shown, "category")].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} (${n})`).join(", ");
const byKind = k => data.foundries.filter(f => f.kind === k).sort((a, b) => a.name.localeCompare(b.name));
const foundries = byKind("Foundry"), libraries = byKind("Library");
const fmt = n => n.toLocaleString("en-US");
const line = f => {
  const n = perFoundry.get(f.id);
  const page = f.kind === "Foundry" ? ` (on Foundrizz: ${SITE}/foundries/${f.id}/)` : "";
  const bits = [n ? `${fmt(n)} font${n === 1 ? "" : "s"} indexed` : null, f.by && f.by !== f.name ? `by ${f.by}` : null, (f.tags || []).length ? `tags: ${f.tags.join(", ")}` : null].filter(Boolean);
  return `- [${f.name}](${f.url})${bits.length ? ": " + bits.join("; ") : ""}${page}`;
};
const llms = `# Foundrizz

> Foundrizz (foundrizz.com, also written "Found rizz") is a free visual index of fonts from independent type foundries. It shows ${fmt(shown.length)} typefaces from ${foundries.length} foundries, each with a uniform specimen picture, so you can compare fonts side by side and then buy or download them from the foundry itself. Foundrizz does not sell fonts.

The index is refreshed by a nightly crawl of each foundry's website. Last update: ${day}.

## What you can do on Foundrizz

- Browse and search fonts by name or foundry: ${SITE}/
- Filter fonts by category (${cats}), number of styles, price per weight, free fonts, variable fonts, italics and supported languages (Latin, Cyrillic, Hebrew, Arabic, Greek and more).
- Compare several fonts side by side.
- Browse foundries: ${SITE}/foundries/ (one page per foundry with its fonts, prices and languages)
- Topic pages with counts and median prices: ${SITE}/fonts/
${built.topics.filter(t => t.n).map(t => `  - ${t.h1}: ${SITE}/fonts/${t.slug}/`).join("\n")}
- Browse free font libraries and type resources: ${SITE}/#libraries
- Play font games (tier lists, blind tests) that feed crowd rankings: ${SITE}/play.html

## Type foundries in the index

${foundries.map(line).join("\n")}

## Font libraries and resources

${libraries.map(line).join("\n")}
`;
fs.writeFileSync(path.join(out, "llms.txt"), llms);

console.log(`seo: ${built.pages.length} static pages, robots.txt, sitemap.xml (${urls.length} urls), llms.txt (${foundries.length} foundries)`);
