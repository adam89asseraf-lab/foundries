// Static, crawlable pages built from the index data: one page per foundry (/foundries/<id>/), a list of all
// foundries (/foundries/), and topic pages such as /fonts/free-sans-serif-fonts/. Search engines and AI crawlers
// read these without running JavaScript. Every sentence is generated from the data, never copied from foundry sites.
import fs from "node:fs";
import path from "node:path";

export const SITE = "https://foundrizz.com";
const MIN_INDEX = 3;   // a page with fewer fonts than this is too thin: noindex, and left out of the sitemap
const GRID_MAX = 240;  // topic pages show this many specimens, then point into the app for the rest

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => n.toLocaleString("en-US");
const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;
const iso = s => "\u2068" + s + "\u2069"; // keeps right-to-left names (Hebrew, Arabic) from scrambling the sentence
const list = a => a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const usd = n => "$" + (Number.isInteger(n) ? n : n.toFixed(2));
const shotPath = id => "/shots/" + id.split("/").map(encodeURIComponent).join("/") + ".thumb.webp";

const CAT_WORD = { Sans: "sans serif", Serif: "serif", Slab: "slab serif", Mono: "monospace", Display: "display", Script: "script" };
const SCRIPT_NAME = { cyrillic: "Cyrillic", greek: "Greek", hebrew: "Hebrew", arabic: "Arabic", vietnamese: "Vietnamese", "latin-ext": "Central European (Latin Extended)" };

// topic pages: slug, H1, the question people ask, and which fonts belong
const TOPICS = [
  ["free-fonts", "Free fonts from independent foundries", "Where can I find good free fonts?", f => f.isFree],
  ["free-sans-serif-fonts", "Free sans serif fonts", "What are good free sans serif fonts?", f => f.isFree && f.category === "Sans"],
  ["free-serif-fonts", "Free serif fonts", "What are good free serif fonts?", f => f.isFree && f.category === "Serif"],
  ["free-display-fonts", "Free display fonts", "Where can I find free display fonts for headlines?", f => f.isFree && f.category === "Display"],
  ["sans-serif-fonts", "Sans serif fonts", "What are the best sans serif fonts from independent foundries?", f => f.category === "Sans"],
  ["serif-fonts", "Serif fonts", "What are the best serif fonts from independent foundries?", f => f.category === "Serif"],
  ["monospace-fonts", "Monospace fonts", "What are good monospace fonts for code and design?", f => f.category === "Mono"],
  ["display-fonts", "Display fonts", "What are good display fonts for headlines and logos?", f => f.category === "Display"],
  ["script-fonts", "Script fonts", "Where can I find script and handwritten fonts?", f => f.category === "Script"],
  ["slab-serif-fonts", "Slab serif fonts", "What are good slab serif fonts?", f => f.category === "Slab"],
  ["variable-fonts", "Variable fonts", "Where can I find variable fonts?", f => f.variable],
  ["fonts-with-italics", "Fonts with real italics", "Which fonts come with true italic styles?", f => f.italics === true],
  ["hebrew-fonts", "Hebrew fonts", "Where can I find Hebrew fonts?", f => f.scriptSet.has("hebrew")],
  ["cyrillic-fonts", "Cyrillic fonts", "Where can I find fonts that support Cyrillic?", f => f.scriptSet.has("cyrillic")],
  ["greek-fonts", "Greek fonts", "Where can I find fonts that support Greek?", f => f.scriptSet.has("greek")],
  ["arabic-fonts", "Arabic fonts", "Where can I find Arabic fonts?", f => f.scriptSet.has("arabic")],
  ["vietnamese-fonts", "Fonts that support Vietnamese", "Which fonts support Vietnamese?", f => f.scriptSet.has("vietnamese")],
  ["affordable-fonts", "Affordable fonts, $30 or less per weight", "Where can I buy good fonts for $30 or less?", f => !f.isFree && f.usd != null && f.usd <= 30],
];

const CSS = `:root{--paper:#ededea;--tile:#f7f7f5;--ink:#121214;--muted:#6b6b72;--line:#cfcfcb;--accent:#2b36e8;--display:"Bricolage Grotesque","Helvetica Neue",Arial,sans-serif;--body:"Instrument Sans","Helvetica Neue",Arial,sans-serif;--mono:"DM Mono",ui-monospace,Menlo,monospace;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--paper:#0e0e11;--tile:#16161a;--ink:#ececee;--muted:#8e8e98;--line:#2a2a31;--accent:#8790ff;color-scheme:dark}}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--paper);color:var(--ink);font:16px/1.55 var(--body);-webkit-font-smoothing:antialiased}
a{color:inherit}.wrap{max-width:1360px;margin:0 auto;padding:0 clamp(16px,3vw,40px)}
.top{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:18px 0;border-bottom:1px solid var(--ink);font:500 12px/1 var(--mono);text-transform:uppercase;letter-spacing:.04em}
.top a{text-decoration:none}.top .brand{font:800 22px/1 var(--display);text-transform:none;letter-spacing:-.02em}.top nav{display:flex;gap:18px;flex-wrap:wrap}
.crumbs{font:400 12px/1.4 var(--mono);color:var(--muted);margin:28px 0 8px;text-transform:uppercase;letter-spacing:.04em}.crumbs a{text-decoration:none}
h1{font:800 clamp(40px,7vw,96px)/.92 var(--display);letter-spacing:-.035em;margin:0 0 20px;text-wrap:balance}
h2{font:700 24px/1.2 var(--display);letter-spacing:-.01em;margin:40px 0 12px}
.lede{max-width:760px;font-size:18px}.lede p{margin:0 0 12px}.muted{color:var(--muted)}
.facts{display:grid;grid-template-columns:repeat(var(--n),1fr);gap:1px;background:var(--line);border:1px solid var(--line);margin:24px 0;width:fit-content;max-width:100%}
.facts div{background:var(--paper);padding:12px 18px;font:400 11px/1.3 var(--mono);text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
@media (max-width:640px){.facts{grid-template-columns:1fr 1fr;width:100%}.facts div:last-child:nth-child(odd){grid-column:1/-1}}
.facts b{display:block;font:600 24px/1.1 var(--display);color:var(--ink);text-transform:none;letter-spacing:-.01em;margin-bottom:2px}
.cta{display:inline-block;border:1px solid var(--ink);border-radius:999px;padding:10px 18px;font-weight:600;text-decoration:none;margin:4px 8px 4px 0}.cta.primary{background:var(--ink);color:var(--paper)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;margin:24px 0;padding:0;list-style:none}
.card{background:var(--tile);border:1px solid var(--line);border-radius:12px;overflow:hidden}.card a.shot{display:block;aspect-ratio:5/2;background:#fff;border-bottom:1px solid var(--line)}
.card img{width:100%;height:100%;object-fit:cover;object-position:top center;display:block}.card .meta{padding:10px 12px 12px}
.card .maker{font:400 11px/1.3 var(--mono);text-transform:uppercase;letter-spacing:.02em;color:var(--muted)}.card .name{font:600 17px/1.25 var(--body);margin:2px 0 6px}
.card .tags{font:400 11px/1.3 var(--mono);text-transform:uppercase;color:var(--muted);display:flex;flex-wrap:wrap;gap:4px 10px}.card .tags a{color:var(--ink)}
.links{columns:3 220px;gap:24px;padding:0;list-style:none}.links li{break-inside:avoid;padding:4px 0}
table{border-collapse:collapse;margin:12px 0;font-size:15px}td,th{border-bottom:1px solid var(--line);padding:6px 16px 6px 0;text-align:left}th{font:500 11px/1.3 var(--mono);text-transform:uppercase;color:var(--muted)}
footer{border-top:1px solid var(--line);margin-top:56px;padding:24px 0 40px;font-size:14px;color:var(--muted)}footer a{color:var(--ink)}`;

function page({ url, title, description, h1, crumbs, body, jsonld, noindex, updated }) {
  const canonical = SITE + url;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex, follow">\n' : ""}<link rel="canonical" href="${canonical}">
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Foundrizz">
<meta property="og:url" content="${canonical}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wdth,wght@12..96,75..100,600..800&family=Instrument+Sans:wght@400;600&family=DM+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>${CSS}</style>
<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, "\\u003c")}</script>
</head>
<body>
<div class="wrap">
<header class="top"><a class="brand" href="/">Foundrizz</a><nav><a href="/">All fonts</a><a href="/foundries/">Foundries</a><a href="/fonts/">Font topics</a><a href="/play.html">Play</a></nav></header>
<div class="crumbs">${crumbs.map(([n, u]) => u ? `<a href="${u}">${esc(n)}</a>` : esc(n)).join(" / ")}</div>
<h1>${esc(h1)}</h1>
${body}
<footer>Foundrizz is a free visual index of fonts from independent type foundries. Fonts are sold or given away by their foundries; follow the links to get them. Updated ${esc(updated)} from a nightly crawl. <a href="/">Browse all fonts</a> · <a href="/foundries/">All foundries</a> · <a href="/fonts/">Font topics</a></footer>
</div>
</body>
</html>
`;
}

const breadcrumbLd = crumbs => ({ "@type": "BreadcrumbList", itemListElement: crumbs.map(([name, u], i) => ({ "@type": "ListItem", position: i + 1, name, ...(u ? { item: SITE + u } : {}) })) });

function card(f) {
  const tags = [CAT_WORD[f.category], f.styles ? plural(f.styles, "style") : null, f.variable ? "variable" : null, f.isFree ? "free" : f.usd != null ? usd(f.usd) + "/weight" : null].filter(Boolean);
  const alt = `${f.name} by ${f.foundry.name}${CAT_WORD[f.category] ? `, a ${CAT_WORD[f.category]} font` : ""}: type specimen`;
  return `<li class="card"><a class="shot" href="/#fonts?font=${encodeURIComponent(f.id)}" title="Open ${esc(f.name)} in Foundrizz"><img src="${shotPath(f.shotId)}" alt="${esc(alt)}" width="800" height="320" loading="lazy" decoding="async"></a>`
    + `<div class="meta"><div class="maker">${f.foundry.kind === "Foundry" ? `<a href="/foundries/${f.foundry.id}/">${esc(f.foundry.name)}</a>` : esc(f.foundry.name)}</div><div class="name">${esc(f.name)}</div>`
    + `<div class="tags">${tags.map(esc).map(t => `<span>${t}</span>`).join("")}<a href="${esc(f.url)}" target="_blank" rel="noopener">Foundry page ↗</a></div></div></li>`;
}

const itemListLd = (fonts, name) => ({
  "@type": "ItemList", name, numberOfItems: fonts.length,
  itemListElement: fonts.slice(0, 100).map((f, i) => ({ "@type": "ListItem", position: i + 1, item: { "@type": "CreativeWork", name: f.name, url: f.url, creator: { "@type": "Organization", name: f.foundry.name, url: f.foundry.url }, image: SITE + shotPath(f.shotId) } })),
});

// counts helper: [[key, n], ...] sorted by n desc
const tally = (arr, keyFn) => [...arr.reduce((m, x) => { for (const k of [].concat(keyFn(x) ?? [])) m.set(k, (m.get(k) || 0) + 1); return m; }, new Map())].sort((a, b) => b[1] - a[1]);

export function buildPages(data, out) {
  const updated = (data.updatedAt || new Date().toISOString()).slice(0, 10);
  const foundryById = new Map(data.foundries.map(f => [f.id, f]));
  // one shape for every shown font, with the fields the pages use
  const fonts = data.fonts.filter(f => f.shotId && foundryById.has(f.foundryId)).map(f => {
    const foundry = foundryById.get(f.foundryId), price = f.price || foundry.price || null;
    const isFree = f.free === true || (price && price.amount === 0) || (foundry.tags || []).includes("Free");
    return { ...f, foundry, isFree, usd: price && price.amount > 0 && price.usd != null ? price.usd : null, scriptSet: new Set(f.scripts || []) };
  });
  const pages = []; // { url, indexable }
  const write = (url, html, indexable) => { const dir = path.join(out, url); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "index.html"), html); pages.push({ url, indexable }); };

  // facts shared by foundry and topic pages
  function facts(set) {
    const prices = set.map(f => f.usd).filter(x => x != null), free = set.filter(f => f.isFree).length, variable = set.filter(f => f.variable).length;
    const langs = tally(set, f => [...f.scriptSet].filter(s => SCRIPT_NAME[s] && s !== "latin-ext")).slice(0, 4).map(([s]) => SCRIPT_NAME[s]);
    return { n: set.length, med: median(prices), nPriced: prices.length, free, variable, langs };
  }
  const factBox = (x, extra = []) => {
    const cells = [[fmt(x.n), "fonts"], ...extra, x.med != null ? [usd(Math.round(x.med)), "median price / weight"] : null, [fmt(x.variable), "variable"], x.free ? [fmt(x.free), "free"] : null].filter(Boolean);
    return `<div class="facts" style="--n:${cells.length}">${cells.map(([b, l]) => `<div><b>${esc(b)}</b>${esc(l)}</div>`).join("")}</div>`;
  };

  // ---- foundry pages
  const foundries = data.foundries.filter(f => f.kind === "Foundry").sort((a, b) => a.name.localeCompare(b.name));
  const fontsOf = new Map(foundries.map(f => [f.id, fonts.filter(x => x.foundryId === f.id)]));
  for (const fd of foundries) {
    const all = fontsOf.get(fd.id), set = [...all.filter(f => f.shot === "uniform"), ...all.filter(f => f.shot !== "uniform")], x = facts(set), url = `/foundries/${fd.id}/`;
    const cats = tally(set, f => CAT_WORD[f.category]).map(([c, n]) => `${n} ${c}`);
    const maker = fd.by && fd.by !== fd.name ? ` by ${fd.by}` : "";
    const where = (fd.tags || []).filter(t => ["France", "Italy", "Swiss", "Spain", "Scandinavia"].includes(t));
    const sentences = [
      `${iso(fd.name)} is an independent type foundry${maker}${where.length ? ` (${where.join(", ")})` : ""}. Foundrizz indexes ${plural(x.n, "of its typefaces", "of its typefaces")}${set.length ? `, including ${list(set.slice(0, 6).map(f => iso(f.name)))}` : ""}.`,
      cats.length ? `By style, that is ${list(cats)}.` : "",
      x.med != null ? `One weight typically costs about ${usd(Math.round(x.med))} (median of ${plural(x.nPriced, "listed price")}).` : x.free === x.n && x.n ? "All of them are free to download." : "",
      x.variable ? `${plural(x.variable, "family is", "families are")} available as variable fonts.` : "",
      x.langs.length ? `Besides Latin, its fonts cover ${list(x.langs)}.` : "",
    ].filter(Boolean);
    const related = foundries.filter(o => o.id !== fd.id && (o.tags || []).some(t => (fd.tags || []).includes(t))).slice(0, 12);
    const crumbs = [["Foundrizz", "/"], ["Foundries", "/foundries/"], [fd.name]];
    const body = `<div class="lede"><p>${sentences.map(esc).join(" ")}</p></div>
${x.n ? factBox(x) : ""}
<p><a class="cta primary" href="/#fonts?foundry=${encodeURIComponent(fd.id)}">Compare ${esc(fd.name)} fonts in Foundrizz</a><a class="cta" href="${esc(fd.url)}" target="_blank" rel="noopener">Visit ${esc(fd.name)} ↗</a></p>
${x.n ? `<h2>Typefaces by ${esc(fd.name)}</h2>\n<ul class="grid">${set.map(card).join("\n")}</ul>` : `<p class="muted">We haven't captured this foundry's catalogue yet.</p>`}
${related.length ? `<h2>Similar foundries</h2><ul class="links">${related.map(o => `<li><a href="/foundries/${o.id}/">${esc(o.name)}</a></li>`).join("")}</ul>` : ""}`;
    write(url, page({
      url, updated, crumbs, body, noindex: x.n < MIN_INDEX,
      title: `${fd.name} fonts: ${plural(x.n, "typeface")} compared | Foundrizz`,
      description: `${sentences[0]} ${x.med != null ? `Median price ${usd(Math.round(x.med))} per weight.` : ""} See every specimen side by side.`.replace(/\s+/g, " ").trim().slice(0, 300),
      h1: `${fd.name} fonts`,
      jsonld: { "@context": "https://schema.org", "@graph": [
        { "@type": "CollectionPage", "@id": SITE + url, url: SITE + url, name: `${fd.name} fonts`, dateModified: updated, isPartOf: { "@id": SITE + "/#website" },
          about: { "@type": "Organization", name: fd.name, url: fd.url, ...(fd.by && fd.by !== fd.name ? { founder: { "@type": "Person", name: fd.by } } : {}) },
          mainEntity: itemListLd(set, `Typefaces by ${fd.name}`) },
        breadcrumbLd(crumbs)] },
    }), x.n >= MIN_INDEX);
  }

  // ---- all foundries
  {
    const url = "/foundries/", crumbs = [["Foundrizz", "/"], ["Foundries"]];
    const rows = foundries.map(fd => { const set = fontsOf.get(fd.id), x = facts(set); return { fd, x }; });
    const counted = rows.filter(r => r.x.n);
    const body = `<div class="lede"><p>${esc(`Foundrizz indexes ${plural(foundries.length, "independent type foundry", "independent type foundries")} and ${fmt(counted.reduce((s, r) => s + r.x.n, 0))} of their typefaces, each shown with the same specimen so they can be compared fairly. Pick a foundry to see its whole catalogue, prices and language support.`)}</p></div>
<h2>Every foundry in the index</h2>
<table><thead><tr><th>Foundry</th><th>Fonts</th><th>Median price / weight</th><th>Variable</th></tr></thead><tbody>
${rows.map(({ fd, x }) => `<tr><td><a href="/foundries/${fd.id}/">${esc(fd.name)}</a></td><td>${fmt(x.n)}</td><td>${x.med != null ? usd(Math.round(x.med)) : x.free && x.free === x.n ? "Free" : "—"}</td><td>${fmt(x.variable)}</td></tr>`).join("\n")}
</tbody></table>`;
    write(url, page({ url, updated, crumbs, body, title: `Independent type foundries: ${foundries.length} compared | Foundrizz`,
      description: `A list of ${foundries.length} independent type foundries with how many fonts each makes, typical price per weight and variable font support.`, h1: "Independent type foundries",
      jsonld: { "@context": "https://schema.org", "@graph": [{ "@type": "CollectionPage", "@id": SITE + url, url: SITE + url, name: "Independent type foundries", dateModified: updated,
        mainEntity: { "@type": "ItemList", numberOfItems: foundries.length, itemListElement: foundries.map((fd, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE}/foundries/${fd.id}/`, name: fd.name })) } }, breadcrumbLd(crumbs)] } }), true);
  }

  // ---- topic pages
  const topicRows = [];
  for (const [slug, h1, question, test] of TOPICS) {
    const hits = fonts.filter(test), set = [...hits.filter(f => f.shot === "uniform"), ...hits.filter(f => f.shot !== "uniform")], x = facts(set), url = `/fonts/${slug}/`;
    const top = tally(set, f => f.foundry.name).slice(0, 5);
    const nFoundries = new Set(set.map(f => f.foundryId)).size;
    const cats = tally(set, f => CAT_WORD[f.category]).slice(0, 3).map(([c, n]) => `${n} ${c}`);
    const answer = [
      `Foundrizz lists ${plural(x.n, h1.toLowerCase().startsWith("fonts") ? "font" : "font")} in this group from ${plural(nFoundries, "foundry or library", "foundries and libraries")}, all shown with the same specimen so you can compare them side by side.`,
      top.length ? `The makers with the most are ${list(top.map(([n, c]) => `${iso(n)} (${c})`))}.` : "",
      !slug.includes("sans-serif") && !slug.startsWith("serif") && cats.length > 1 ? `By style: ${list(cats)}.` : "",
      x.med != null && !slug.startsWith("free") ? `The median price for one weight is ${usd(Math.round(x.med))}, across ${plural(x.nPriced, "font")} with a listed price.` : "",
      x.variable ? `${fmt(x.variable)} of them ${x.variable === 1 ? "is" : "are"} variable fonts.` : "",
      x.langs.length && !/hebrew|cyrillic|greek|arabic|vietnamese/.test(slug) ? `Besides Latin, the most supported scripts are ${list(x.langs)}.` : "",
    ].filter(Boolean);
    topicRows.push({ slug, h1, n: x.n });
    const shown = set.slice(0, GRID_MAX);
    const crumbs = [["Foundrizz", "/"], ["Font topics", "/fonts/"], [h1]];
    const body = `<div class="lede"><h2 style="margin-top:0">${esc(question)}</h2><p>${answer.map(esc).join(" ")}</p></div>
${factBox(x, [[fmt(nFoundries), "makers"]])}
<p><a class="cta primary" href="/">Filter all ${fmt(fonts.length)} fonts in Foundrizz</a></p>
<h2>${esc(h1)}${set.length > shown.length ? `: the first ${fmt(shown.length)}` : ""}</h2>
<ul class="grid">${shown.map(card).join("\n")}</ul>
${set.length > shown.length ? `<p>${fmt(set.length - shown.length)} more in <a href="/">the full index</a>.</p>` : ""}
<h2>Who makes them</h2><ul class="links">${tally(set, f => f.foundryId).map(([id, n]) => `<li>${foundryById.get(id).kind === "Foundry" ? `<a href="/foundries/${id}/">${esc(foundryById.get(id).name)}</a>` : `<a href="${esc(foundryById.get(id).url)}" target="_blank" rel="noopener">${esc(foundryById.get(id).name)} ↗</a>`} <span class="muted">${n}</span></li>`).join("")}</ul>`;
    write(url, page({ url, updated, crumbs, body, noindex: x.n < MIN_INDEX,
      title: `${h1}: ${fmt(x.n)} from ${nFoundries} foundries | Foundrizz`,
      description: `${answer[0]} ${answer[1] || ""}`.trim().slice(0, 300), h1,
      jsonld: { "@context": "https://schema.org", "@graph": [{ "@type": "CollectionPage", "@id": SITE + url, url: SITE + url, name: h1, dateModified: updated, isPartOf: { "@id": SITE + "/#website" }, mainEntity: itemListLd(set, h1) }, breadcrumbLd(crumbs)] } }), x.n >= MIN_INDEX);
  }

  // ---- topic index, with a few citable numbers about the whole index
  {
    const url = "/fonts/", crumbs = [["Foundrizz", "/"], ["Font topics"]];
    const byCat = Object.keys(CAT_WORD).map(c => { const s = fonts.filter(f => f.category === c), x = facts(s); return [CAT_WORD[c], x]; });
    const all = facts(fonts);
    const body = `<div class="lede"><p>${esc(`Shortcuts into the Foundrizz index of ${fmt(fonts.length)} fonts: by style, by language, free fonts and affordable ones.`)}</p></div>
<ul class="links">${topicRows.filter(t => t.n).map(t => `<li><a href="/fonts/${t.slug}/">${esc(t.h1)}</a> <span class="muted">${fmt(t.n)}</span></li>`).join("")}</ul>
<h2>How much does a font cost?</h2>
<p class="lede">${esc(`Across ${fmt(all.nPriced)} fonts with a listed price, the median price for one weight is ${usd(Math.round(all.med))}. ${fmt(all.free)} fonts in the index are free, and ${fmt(all.variable)} (${Math.round(100 * all.variable / all.n)}%) are variable fonts.`)}</p>
<table><thead><tr><th>Style</th><th>Fonts</th><th>Median price / weight</th><th>Variable</th><th>Free</th></tr></thead><tbody>
${byCat.map(([c, x]) => `<tr><td>${esc(c[0].toUpperCase() + c.slice(1))}</td><td>${fmt(x.n)}</td><td>${x.med != null ? usd(Math.round(x.med)) : "—"}</td><td>${fmt(x.variable)}</td><td>${fmt(x.free)}</td></tr>`).join("\n")}
</tbody></table>
<p class="muted">Prices are each foundry's basic price for one weight, converted to US dollars, as of ${esc(updated)}.</p>`;
    write(url, page({ url, updated, crumbs, body, title: "Font topics: free, variable, by style and language | Foundrizz",
      description: `Browse ${fmt(fonts.length)} fonts from independent foundries by style, language and price. Median price per weight: ${usd(Math.round(all.med))}.`, h1: "Font topics",
      jsonld: { "@context": "https://schema.org", "@graph": [{ "@type": "CollectionPage", "@id": SITE + url, url: SITE + url, name: "Font topics", dateModified: updated }, breadcrumbLd(crumbs)] } }), true);
  }

  // ---- 404
  fs.writeFileSync(path.join(out, "404.html"), page({ url: "/404.html", updated, crumbs: [["Foundrizz", "/"]], noindex: true, title: "Page not found | Foundrizz", description: "This page doesn't exist.", h1: "Page not found",
    body: `<p class="lede">This page doesn't exist, or a font moved. <a href="/">Browse all fonts</a> or <a href="/foundries/">see every foundry</a>.</p>`, jsonld: {} }));

  return { pages, topics: topicRows, foundries };
}
