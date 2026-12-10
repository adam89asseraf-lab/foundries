// temporary v3: find Elad Type's help pop-up (delete before merge)
import { chromium } from "playwright";
import fs from "node:fs";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
await p.goto("https://type.elad-art.com/", { waitUntil: "load" });
await p.waitForTimeout(8000);
const out = await p.evaluate(() => {
  const btn = [...document.querySelectorAll("button, a, div")].find(e => e.textContent.trim() === "הבנתי");
  const chain = []; let e = btn;
  while (e && e !== document.body) { const cs = getComputedStyle(e); chain.push({ tag: e.tagName, id: e.id, cls: e.className && String(e.className), pos: cs.position, z: cs.zIndex }); e = e.parentElement; }
  const ls = Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k).slice(0, 80)]));
  return { chain, ls, cookies: document.cookie };
});
fs.mkdirSync("probe-out", { recursive: true });
fs.writeFileSync("probe-out/elad.json", JSON.stringify(out, null, 1));
await b.close();
