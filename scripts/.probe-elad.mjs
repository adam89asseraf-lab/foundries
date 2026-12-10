// temporary v4: which characters TetraFont lacks (delete before merge)
import { chromium } from "playwright";
import fs from "node:fs";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
await p.goto("https://type.elad-art.com/#/franksi", { waitUntil: "load" });
await p.waitForTimeout(6000);
const chars = [..."אבגדהוזחטיכךלמםנןסעפףצץקרשת ,.0123456789-"];
await p.evaluate(chars => { for (const [i, c] of chars.entries()) { const d = document.createElement("div"); d.id = "__c" + i; d.textContent = c; d.style.cssText = "font-family:TetraFont;font-weight:400;font-size:40px;white-space:pre"; document.body.append(d); } }, chars);
await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1500);
const cdp = await ctx.newCDPSession(p); await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
const out = {};
for (const [i, c] of chars.entries()) {
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#__c" + i });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  out[JSON.stringify(c)] = fonts.map(f => f.familyName + (f.isCustomFont ? "*" : "")).join(",");
}
fs.mkdirSync("probe-out", { recursive: true });
fs.writeFileSync("probe-out/elad.json", JSON.stringify(out, null, 1));
await b.close();
