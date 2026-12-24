// Search and AI-engine files for the built site, run after build-site.mjs: robots.txt, sitemap.xml, llms.txt,
// plus the share image and icons from seo/. Reads the merged data that build-site.mjs wrote to _site/.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../crawler/lib/store.mjs";

const SITE = "https://foundrizz.com";
const out = path.join(ROOT, "_site");
const data = JSON.parse(fs.readFileSync(path.join(out, "data/data.json"), "utf8"));
const day = (data.updatedAt || new Date().toISOString()).slice(0, 10);

// share image, favicon, touch icon
fs.cpSync(path.join(ROOT, "seo"), out, { recursive: true });

// robots.txt: everyone (search engines and AI crawlers alike) may read everything. admin.html is kept out of
// results by its own noindex tag, which crawlers only see if they are allowed to fetch the page.
fs.writeFileSync(path.join(out, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

// sitemap.xml: only real pages (hash views like #foundries are the same page to a crawler)
const urls = [["/", "daily", "1.0"], ["/explore.html", "daily", "0.6"], ["/play.html", "weekly", "0.6"]];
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
  const bits = [n ? `${fmt(n)} font${n === 1 ? "" : "s"} indexed` : null, f.by && f.by !== f.name ? `by ${f.by}` : null, (f.tags || []).length ? `tags: ${f.tags.join(", ")}` : null].filter(Boolean);
  return `- [${f.name}](${f.url})${bits.length ? ": " + bits.join("; ") : ""}`;
};
const llms = `# Foundrizz

> Foundrizz (foundrizz.com, also written "Found rizz") is a free visual index of fonts from independent type foundries. It shows ${fmt(shown.length)} typefaces from ${foundries.length} foundries, each with a uniform specimen picture, so you can compare fonts side by side and then buy or download them from the foundry itself. Foundrizz does not sell fonts.

The index is refreshed by a nightly crawl of each foundry's website. Last update: ${day}.

## What you can do on Foundrizz

- Browse and search fonts by name or foundry: ${SITE}/
- Filter fonts by category (${cats}), number of styles, price per weight, free fonts, variable fonts, italics and supported languages (Latin, Cyrillic, Hebrew, Arabic, Greek and more).
- Compare several fonts side by side.
- Browse foundries: ${SITE}/#foundries
- Browse free font libraries and type resources: ${SITE}/#libraries
- Explore the font map, which places fonts from the most ordinary to the wildest: ${SITE}/explore.html
- Play font games (tier lists, blind tests) that feed crowd rankings: ${SITE}/play.html

## Type foundries in the index

${foundries.map(line).join("\n")}

## Font libraries and resources

${libraries.map(line).join("\n")}
`;
fs.writeFileSync(path.join(out, "llms.txt"), llms);

console.log(`seo: robots.txt, sitemap.xml (${urls.length} urls), llms.txt (${foundries.length} foundries)`);

// index.html: a plain-HTML summary inside the app's results area. The app replaces it as soon as the data loads, so
// visitors see the normal grid; crawlers that don't run JavaScript (most AI crawlers) read what the index holds.
// Plus an ItemList of foundries in structured data.
{
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const iso = s => "\u2068" + s + "\u2069"; // keeps right-to-left names from scrambling the line
  const WORD = { Sans: "Sans serif", Serif: "Serif", Slab: "Slab serif", Mono: "Monospace", Display: "Display", Script: "Script" };
  const byCat = [...count(shown, "category")].sort((a, b) => b[1] - a[1]);
  const isFree = f => f.free === true || (f.price && f.price.amount === 0);
  const nFree = shown.filter(isFree).length, nVar = shown.filter(f => f.variable).length;
  const namesOf = id => shown.filter(f => f.foundryId === id).map(f => f.name);
  const summary = `<section class="seo-summary" aria-label="About this index">
<h2>Find fonts from independent type foundries</h2>
<p>Foundrizz is a free visual index of ${fmt(shown.length)} fonts from ${foundries.length} independent type foundries and ${libraries.length} free font libraries. Every font is shown with the same specimen so you can compare typefaces side by side, then buy or download them from the foundry. ${fmt(nFree)} fonts are free and ${fmt(nVar)} are variable fonts. Updated ${day}.</p>
<h3>Fonts by style</h3>
<ul>${byCat.map(([c, n]) => `<li>${esc(WORD[c] || c)}: ${fmt(n)} fonts</li>`).join("")}</ul>
<h3>Type foundries and their fonts</h3>
<ul>${foundries.map(f => { const names = namesOf(f.id); return `<li><a href="${esc(f.url)}">${esc(f.name)}</a>${names.length ? ` (${names.length}): ${esc(names.map(iso).join(", "))}` : ""}</li>`; }).join("\n")}</ul>
<h3>Free font libraries</h3>
<ul>${libraries.map(f => `<li><a href="${esc(f.url)}">${esc(f.name)}</a></li>`).join("")}</ul>
</section>`;
  const ld = { "@context": "https://schema.org", "@type": "CollectionPage", "@id": `${SITE}/#index`, url: `${SITE}/`, name: "Foundrizz font index", dateModified: day, isPartOf: { "@id": `${SITE}/#website` },
    mainEntity: { "@type": "ItemList", name: "Type foundries in the Foundrizz index", numberOfItems: foundries.length,
      itemListElement: foundries.map((f, i) => ({ "@type": "ListItem", position: i + 1, item: { "@type": "Organization", name: f.name, url: f.url } })) } };
  const file = path.join(out, "index.html");
  let html = fs.readFileSync(file, "utf8");
  const slot = '<div id="out"></div>';
  if (!html.includes(slot)) throw new Error("build-seo: index.html has no empty #out to fill");
  // keep the counts in the description and share text true as the index grows or shrinks (rounded down: "2,300+")
  const fontsPlus = fmt(Math.floor(shown.length / 100) * 100) + "+", foundriesPlus = Math.floor(foundries.length / 10) * 10 + "+";
  html = html.replace(/\d[\d,]*\+ (typefaces|fonts) from \d+\+ independent/g, `${fontsPlus} $1 from ${foundriesPlus} independent`);
  html = html.replace(slot, `<div id="out">${summary}</div>`)
    .replace("</head>", `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>\n</head>`);
  fs.writeFileSync(file, html);
}
