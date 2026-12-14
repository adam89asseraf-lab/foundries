// TEMPORARY (remove before merge): reads Contemporary Type's 70 font pages for names, foundry, prices, webfont names.
import fs from "node:fs";
import { launch, open, pool } from "../crawler/lib/browser.mjs";
import { hideCookieBanners, blockCheck, priceScan, repeatedPrice } from "../crawler/snippets.mjs";
const slugs = fs.readFileSync("audit-out/ct-slugs.txt", "utf8").split(/\s+/).filter(Boolean);
const { browser, newContext } = await launch(); const out = [];
await pool(slugs, 3, async slug => {
  const ctx = await newContext(); const p = await ctx.newPage(); const url = `https://contemporarytype.com/fonts/${slug}`;
  try {
    await open(p, url); await p.evaluate(hideCookieBanners).catch(() => {});
    for (let i = 0; i < 10; i++) { await p.evaluate(() => scrollBy(0, innerHeight * 2)); await new Promise(r => setTimeout(r, 300)); }
    await p.evaluate(() => scrollTo(0, 0));
    const info = await p.evaluate(() => ({
      title: document.title, h1: [...document.querySelectorAll("h1,h2")].slice(0, 3).map(e => e.innerText.trim().slice(0, 60)),
      faces: [...new Set([...document.fonts].map(f => f.family.replace(/["']/g, "")))].slice(0, 40),
      meta: (document.body.innerText.match(/(Foundry|Designer|Designers|Styles|Release|Category|Classification)\s*:?\s*\n?\s*[^\n]{1,60}/gi) || []).slice(0, 10),
      banner: !!document.querySelector("[class*=cookie i]:not([style*='display: none'])"),
    }));
    const block = await p.evaluate(blockCheck).catch(e => String(e));
    const ps = await p.evaluate(priceScan); const rep = await p.evaluate(repeatedPrice);
    out.push({ slug, url: p.url(), ...info, block, rep, prices: ps.prices.slice(0, 8).map(x => x.cur + x.num + " | " + x.ctx.slice(0, 70)) });
    await p.screenshot({ path: `audit-out/ct-${slug}.jpg`, type: "jpeg", quality: 50 });
  } catch (e) { out.push({ slug, err: e.message }); } finally { await ctx.close(); }
});
await browser.close();
out.sort((a, b) => a.slug.localeCompare(b.slug));
fs.writeFileSync("audit-out/ct-probe.json", JSON.stringify(out, null, 1));
console.log(out.length, "pages");
