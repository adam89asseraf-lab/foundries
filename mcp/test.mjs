// node --test test.mjs   (needs src/index.json: node build-index.mjs). MCP_URL tests a running server instead.
import test from "node:test"; import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { start } from "./dev.mjs";
let srv, url = process.env.MCP_URL; const c = new Client({ name: "test", version: "1" });
test.before(async () => { if (!url) { srv = await start(8791); url = "http://localhost:8791/mcp"; } await c.connect(new StreamableHTTPClientTransport(new URL(url))); });
test.after(async () => { await c.close(); srv?.close(); });
const raw = (name, args) => c.callTool({ name, arguments: args });
const ask = async (name, args) => { const r = await raw(name, args); assert.ok(!r.isError, r.content[0].text); return JSON.parse(r.content[0].text); };

test("three read-only tools with titles", async () => { const { tools } = await c.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ["find_fonts", "find_similar_fonts", "look_at_fonts"]);
  for (const t of tools) { assert.ok(t.title); assert.equal(t.annotations.readOnlyHint, true); } });
test("every filter holds on what comes back", async () => {
  const r = await ask("find_fonts", { style: "Serif", max_price_usd: 50, max_rizz: 40, italics: true, limit: 20 });
  assert.ok(r.fonts.length > 5); for (const f of r.fonts) { assert.equal(f.style, "Serif"); assert.ok(f.rizz <= 40 && f.italics); assert.doesNotMatch(f.price, /Not listed/); }
  assert.match(r.note, /no price listed/); });
test("at most two per foundry in a mixed answer", async () => { const n = {}; for (const f of (await ask("find_fonts", { style: "Sans", limit: 12 })).fonts) assert.ok((n[f.foundry] = (n[f.foundry] || 0) + 1) <= 2); });
test("Söhne, Sohne and Soehne are the same font", async () => { for (const q of ["Söhne", "sohne", "Soehne", "klim--soehne"]) assert.equal((await ask("look_at_fonts", { fonts: [q] })).fonts[0].id, "klim--soehne"); 
  assert.ok((await ask("find_fonts", { query: "soehne" })).matches >= 4); });
test("Hebrew", async () => { for (const f of (await ask("find_fonts", { script: "Hebrew", limit: 20 })).fonts) assert.match(f.languages, /hebrew/); });
test("lookalikes: other foundries, closest first, free when asked", async () => { const r = await ask("find_similar_fonts", { font: "Söhne", free_only: true });
  assert.ok(r.fonts.length); r.fonts.forEach((f, i) => { assert.notEqual(f.foundry, "Klim Type Foundry"); assert.ok(/^Free/.test(f.price) || f.free_copy); assert.ok(!i || f.closeness <= r.fonts[i - 1].closeness); }); });
test("pictures come with look_at_fonts", async () => { const r = await raw("look_at_fonts", { fonts: ["Söhne", "Inter"] }); const p = r.content.filter(x => x.type === "image"); assert.equal(p.length, 2);
  for (const x of p) assert.equal(Buffer.from(x.data, "base64").subarray(8, 12).toString(), "WEBP"); });
test("clear errors", async () => { let r = await raw("find_similar_fonts", { font: "Helvetica" }); assert.ok(r.isError); assert.match(r.content[0].text, /isn't on Foundrizz/);
  r = await raw("find_fonts", { script: "klingon" }); assert.ok(r.isError); assert.match(r.content[0].text, /hebrew/);
  r = await raw("find_fonts", { limit: 900 }); assert.ok(r.isError); });
test("Hebrew letters on request", async () => { const pic = async hebrew => (await raw("look_at_fonts", { fonts: ["Heebo"], hebrew })).content.find(x => x.type === "image").data; assert.notEqual(await pic(true), await pic(false)); });
test("an empty answer says which filter to drop", async () => { const r = await ask("find_fonts", { query: "Spline Sans", script: "hebrew" }); assert.equal(r.matches, 0); assert.match(r.hint, /without script/); });
