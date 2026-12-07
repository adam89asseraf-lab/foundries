#!/usr/bin/env node
// Read-only audit: for every foundry the crawler reads from its own site, run catalogue discovery
// (with the "look for a fuller list" step) and compare with the fonts already listed. Changes nothing.
//   node scripts/catalog-audit.mjs [--only id,id] [--out audit]
// Writes <out>/catalog-audit.json and <out>/catalog-audit.md
import fs from "node:fs";
import path from "node:path";
import { loadData, loadYamlDoc, yamlEntries, merge } from "../crawler/lib/store.mjs";
import { launch, pool } from "../crawler/lib/browser.mjs";
import { discoverOne } from "../crawler/lib/discover.mjs";

const argv = process.argv.slice(2);
const opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const ONLY = opt("--only", "").split(",").filter(Boolean);
const OUT = opt("--out", "audit");
const key = u => u.replace(/\/$/, "").toLowerCase();

const data = loadData();
merge(data, yamlEntries(loadYamlDoc())); // in memory only: attaches each foundry's YAML settings as .cfg
const due = data.foundries.filter(f => f.kind === "Foundry" && !f.cfg?.skip && !f.cfg?.source && !(f.cfg?.fontUrls || []).length && (!ONLY.length || ONLY.includes(f.id)));
console.log(`auditing ${due.length} foundries`);

const { browser, newContext } = await launch();
const rows = [];
await pool(due, 4, async f => {
  const ctx = await newContext(); const page = await ctx.newPage();
  const have = data.fonts.filter(x => x.foundryId === f.id);
  const haveKeys = new Set(have.map(x => key(x.url)));
  try {
    const { url, links, tried } = await discoverOne(page, f, {});
    const found = new Set(links.map(l => key(l.u)));
    const added = links.filter(l => !haveKeys.has(key(l.u)));
    const missing = have.filter(x => !found.has(key(x.url)));
    rows.push({ id: f.id, name: f.name, start: f.cfg?.catalogUrl || f.catalogUrl || f.url, url, have: have.length, found: links.length, added: added.map(l => ({ u: l.u, t: l.t })), missing: missing.map(x => x.url), tried });
    console.log(`${f.id}: have ${have.length}, found ${links.length}, +${added.length}, -${missing.length}${tried.length ? " | " + tried.map(t => `${t.u} ${t.error || t.n}${t.ok ? "✓" : ""}`).join(" ") : ""}`);
  } catch (e) {
    rows.push({ id: f.id, name: f.name, have: have.length, error: String(e.message).slice(0, 160) });
    console.log(`${f.id}: error ${e.message}`);
  } finally { await ctx.close(); }
});
await browser.close();

rows.sort((a, b) => (b.added?.length || 0) - (a.added?.length || 0));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "catalog-audit.json"), JSON.stringify(rows, null, 1));
const md = ["| foundry | listed now | found | new | gone | list page |", "|---|---|---|---|---|---|"];
for (const r of rows) md.push(r.error ? `| ${r.id} | ${r.have} | error | | | ${r.error} |` : `| ${r.id} | ${r.have} | ${r.found} | ${r.added.length} | ${r.missing.length} | ${r.url} |`);
fs.writeFileSync(path.join(OUT, "catalog-audit.md"), md.join("\n") + "\n");
console.log("wrote", OUT);
