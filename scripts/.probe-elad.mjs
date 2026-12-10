// temporary v2: list the webfonts each Elad Type page loads and uses (delete before merge)
import { chromium } from "playwright";
import fs from "node:fs";
const slugs = [""];
const b = await chromium.launch();
const out = {};
for (const s of slugs) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(`https://type.elad-art.com/#/${s}`, { waitUntil: "load" });
  await p.waitForTimeout(8000);
  for (let y = 0; y < 6; y++) { await p.mouse.wheel(0, 900); await p.waitForTimeout(700); }
  await p.waitForTimeout(3000);
  out[s] = await p.evaluate(() => {
    const faces = [...document.fonts].map(f => [f.family, f.weight, f.style, f.status].join("|"));
    const used = {};
    for (const el of document.querySelectorAll("body *")) {
      const t = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").trim();
      if (t.length < 2) continue;
      const fam = getComputedStyle(el).fontFamily;
      (used[fam] ||= []).push(t.slice(0, 25));
    }
    for (const k in used) used[k] = used[k].length + ": " + used[k].slice(0, 3).join(" / ");
    const css = [...document.styleSheets].flatMap(ss => { try { return [...ss.cssRules].filter(r => r.type === 5).map(r => r.cssText.slice(0, 200)); } catch { return ["(cors) " + ss.href]; } });
    const links = [...new Set([...document.querySelectorAll("a[href]")].map(a => a.getAttribute("href") + " :: " + a.textContent.trim().replace(/\s+/g," ").slice(0,40)))]; const clickables = [...document.querySelectorAll("[data-route],[data-slug],[data-font],[onclick]")].slice(0,80).map(e => e.outerHTML.slice(0,160)); return { title: document.title, hash: location.hash, links, clickables };
  });
  await p.screenshot({ path: `probe-${s}.png` });
  await ctx.close();
}
await b.close();
fs.mkdirSync("probe-out", { recursive: true });
fs.writeFileSync("probe-out/elad.json", JSON.stringify(out, null, 1));
for (const s of slugs) fs.renameSync(`probe-${s}.png`, `probe-out/${s}.png`);
