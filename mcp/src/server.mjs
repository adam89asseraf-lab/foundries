// Foundrizz for AI tools: a read-only MCP server with three tools over the font list (index.json, see ../build-index.mjs).
// Plain web Request/Response, no login, keeps nothing between calls, so it runs on Cloudflare Workers as it is (worker.mjs).
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";

const SITE = "https://foundrizz.com";
const MOST_WEIGHTS = 8;
const KINDS = ["Sans", "Serif", "Slab", "Mono", "Display", "Script"];
const plain = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ß/g, "ss").replace(/ø/g, "o").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// how a name may be typed: Söhne, Sohne or Soehne
const spellings = s => { const e = String(s ?? "").normalize("NFC").replace(/ä/gi, "ae").replace(/ö/gi, "oe").replace(/ü/gi, "ue"); return plain(e) === plain(s) ? plain(s) : plain(s) + " " + plain(e); };
const INSTRUCTIONS = `Foundrizz is an index of fonts from independent type foundries, plus the free libraries, each photographed with the same headline so they can be compared fairly. Use it whenever someone needs a typeface: picking fonts for a brand, site, deck or app, replacing an overused or costly font, or checking what a font costs.
How to answer well: suggest 2-4 fonts rather than a long list, call look_at_fonts on your shortlist before recommending so you judge the letters and not the name, and give each font's Foundrizz link so the person can see it. Prices are the foundry's basic price for one style with its smallest desktop licence, so web, app or full-family use costs more: say so and send the person to the foundry for the exact price. The order of results is not a quality ranking. If a font isn't found here, say so; never make up a font, price or link.`;

export function catalogue(index) {
  const { fonts, foundries } = index;
  const seen = fonts.map(f => ({ n: plain(f.name), n2: plain(f.name.normalize("NFC").replace(/ä/gi, "ae").replace(/ö/gi, "oe").replace(/ü/gi, "ue")), all: spellings(f.name + " " + foundries[f.foundry].name), full: plain(f.name + " " + foundries[f.foundry].name) }));
  const byId = new Map(fonts.map((f, i) => [f.id, i]));
  // same order every time, but not alphabetical, so the same few foundries don't always come first
  const shuffle = fonts.map(f => { let h = 7; for (const c of f.id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; });
  const canFree = f => !!(f.free || f.freeOn);

  /** A font by id or by name. Several fonts can share a name: the first is the closest match, the rest are returned too. */
  function lookup(q) {
    if (byId.has(q)) return { i: byId.get(q), others: [] };
    const p = plain(q); if (!p) return { i: -1, others: [] };
    let hits = seen.flatMap((s, i) => s.n === p || s.n2 === p || s.full === p ? [i] : []);
    const exact = hits.length > 0;
    if (!exact) hits = seen.flatMap((s, i) => p.split(" ").every(w => ` ${s.all}`.includes(" " + w)) ? [i] : []).sort((a, b) => seen[a].n.length - seen[b].n.length);
    return exact ? { i: hits[0], others: hits.slice(1) } : { i: -1, others: hits.slice(0, 6) };
  }

  /** Filters. A font whose record doesn't say (no price, unknown italics) is left out, and counted, never guessed. */
  function filter(a, pool) {
    const unknown = {}, need = (key, known, ok) => { if (known) return ok; unknown[key] = (unknown[key] || 0) + 1; return false; };
    const q = plain(a.query), words = q ? q.split(" ") : [], fo = plain(a.foundry), lang = a.script && a.script.toLowerCase();
    const out = pool.filter(i => { const f = fonts[i];
      if (words.length && !words.every(w => ` ${seen[i].all}`.includes(" " + w))) return false;
      if (fo && !plain(foundries[f.foundry].name).includes(fo) && plain(f.foundry) !== fo) return false;
      if (a.free_only && !canFree(f)) return false;
      if (a.adobe_fonts && !f.adobe) return false;
      if (a.variable && !f.variable) return false;
      // the questions below can hit a gap in the record, so they come last: a gap only counts for fonts that fit the rest
      const range = (v, min, max) => (min == null || v >= min) && (max == null || v <= max);
      return (!a.style || need("style", f.category, f.category === a.style))
        && (!lang || need("languages", f.scripts, f.scripts?.includes(lang)))
        && (!a.italics || need("italics", f.italics != null, f.italics))
        && (!a.min_weights || need("weights", f.weights, f.weights?.length >= a.min_weights))
        && ((a.min_rizz == null && a.max_rizz == null) || need("rizz", f.rizz != null, range(f.rizz, a.min_rizz, a.max_rizz)))
        && ((a.min_width == null && a.max_width == null) || need("width", f.wide != null, range(f.wide, a.min_width, a.max_width)))
        && (a.max_price_usd == null || need("price", f.price || canFree(f), canFree(f) || f.price?.usd <= a.max_price_usd));
    });
    return { out, unknown };
  }

  const rank = i => { const f = fonts[i]; return (f.shot ? 4 : 0) + (f.votes ? 2 : 0) + (foundries[f.foundry].star ? 1 : 0); };
  function order(list, sort) {
    const cost = i => canFree(fonts[i]) ? 0 : fonts[i].price?.usd ?? Infinity;
    return [...list].sort((a, b) => (sort === "price" ? (cost(a) - cost(b)) || 0 : sort === "rizz" ? (fonts[b].rizz ?? -1) - (fonts[a].rizz ?? -1) : 0) || rank(b) - rank(a) || shuffle[a] - shuffle[b]);
  }
  /** At most n per foundry until the others run out, so one big foundry can't fill the answer. */
  function mixed(list, limit, n = 2) {
    const count = {}, first = [], rest = [];
    for (const i of list) { const k = fonts[i].foundry; (count[k] = (count[k] || 0) + 1) <= n ? first.push(i) : rest.push(i); if (first.length >= limit) break; }
    return [...first, ...rest].slice(0, limit);
  }

  /** What an answer says about a font. full: also the foundry's own page, for a shortlist. */
  function facts(i, full) {
    const f = fonts[i], fo = foundries[f.foundry], open = f.foundry === "google-fonts" || f.foundry === "fontshare";
    const money = f.price && new Intl.NumberFormat("en-US", { style: "currency", currency: f.price.currency, maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(f.price.amount);
    return { id: f.id, name: f.name, foundry: fo.name, style: f.category,
      price: f.free ? (open ? "Free, commercial use included" : "Free, check the licence with the foundry") : f.price ? `${money} per style${f.price.currency === "USD" ? "" : ` (about $${f.price.usd})`}` : "Not listed, see the foundry",
      free_copy: !f.free && f.freeOn ? `Also free on ${f.freeOn}` : undefined,
      on_adobe_fonts: f.adobe ? (full ? `https://fonts.adobe.com/fonts/${f.adobe}` : true) : undefined,
      // the site photographs up to 8 weights, so 8 can mean more
      weights: f.weights?.length ? f.weights.join(", ") + (f.weights.length >= MOST_WEIGHTS ? " (may have more)" : "") : undefined,
      italics: f.italics, variable: f.variable || undefined,
      languages: f.scripts?.filter(s => s !== "latin-ext").join(", "), rizz: f.rizz, width: f.wide,
      see_it: `${SITE}/?utm_source=mcp#fonts?font=${encodeURIComponent(f.id)}`, foundry_page: full ? f.url : undefined };
  }
  const languages = [...new Set(fonts.flatMap(f => f.scripts || []))].sort();
  return { languages, fonts, foundries, byId, lookup, filter, order, mixed, facts, canFree };
}

const GAP = { style: "no style recorded", languages: "no languages recorded", italics: "italics unknown", weights: "weights unknown", rizz: "no rizz score", width: "no width score", price: "no price listed" };
const gaps = u => { const e = Object.entries(u); return e.length ? `Left out because Foundrizz doesn't know: ${e.map(([k, n]) => `${n} with ${GAP[k]}`).join(", ")}.` : undefined; };
const reply = (o, extra = []) => ({ content: [{ type: "text", text: JSON.stringify(o) }, ...extra] });
const fail = text => ({ isError: true, content: [{ type: "text", text }] });
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const wants = {
  free_only: z.boolean().optional().describe("Only fonts that cost nothing"),
  max_price_usd: z.number().min(0).optional().describe("Most the foundry's basic price for ONE style may be, in US dollars. Free fonts count as 0"),
  adobe_fonts: z.boolean().optional().describe("Only fonts also on Adobe Fonts, so included in a Creative Cloud plan"),
  script: z.string().optional().describe("Writing system it must have, lower case: hebrew, arabic, cyrillic, greek, vietnamese, thai, japanese…"),
  italics: z.boolean().optional().describe("true: must have italics"),
  variable: z.boolean().optional().describe("true: must be a variable font"),
  min_weights: z.number().int().min(1).max(MOST_WEIGHTS).optional().describe("Has at least this many weights. 8 means 8 or more. 4 or more suits a product or brand system"),
};

export function makeServer(cat, picture) {
  const { fonts } = cat;
  const server = new McpServer({ name: "foundrizz", title: "Foundrizz", version: "0.1.0", websiteUrl: SITE }, { instructions: INSTRUCTIONS });
  const resolve = q => { const r = cat.lookup(q); return r.i >= 0 ? { ok: r } : { err: `"${q}" isn't on Foundrizz${r.others.length ? `. Close names: ${r.others.map(i => `${fonts[i].name} by ${cat.foundries[fonts[i].foundry].name} (${fonts[i].id})`).join("; ")}` : ""}.` }; };

  /** Nothing fits: which one filter to drop, and how many fonts that would give. */
  const loosen = a => {
    const keys = Object.keys(a).filter(k => a[k] != null && a[k] !== false && !["sort", "limit"].includes(k)), all = fonts.map((_, i) => i);
    const gains = keys.length > 1 ? keys.map(k => [k, cat.filter({ ...a, [k]: undefined }, all).out.length]).filter(([, n]) => n).sort((x, y) => y[1] - x[1]) : [];
    return "Nothing fits all of that." + (gains.length ? ` Dropping one filter gives: ${gains.map(([k, n]) => `without ${k}, ${n}`).join("; ")}.` : a.query ? " query only matches font and foundry names." : " Loosen the filters and try again.");
  };
  const badScript = a => a.script && !cat.languages.includes(a.script.toLowerCase()) && fail(`Foundrizz has no writing system called "${a.script}". It knows: ${cat.languages.join(", ")}.`);

  server.registerTool("find_fonts", {
    title: "Find fonts", annotations: { title: "Find fonts", ...READ },
    description: `Search ${fonts.length} fonts from ${new Set(fonts.map(f => f.foundry)).size} independent foundries and free libraries. Every filter is optional and they add up. There is no search by mood: turn a mood into style, rizz and width. For fonts that look like one you know, use find_similar_fonts.`,
    inputSchema: z.object({
      query: z.string().optional().describe("Words from a font or foundry NAME only, such as 'Söhne'. Not for moods or uses"),
      style: z.enum(KINDS).optional().describe("Sans, Serif, Slab, Mono, Display (made for headlines) or Script (handwriting, brush, calligraphy)"),
      foundry: z.string().optional().describe("Foundry name, such as Klim"),
      min_rizz: z.number().min(0).max(100).optional().describe("Rizz is how unusual the letters look, ranked over the library: 0-20 quiet workhorse, 30-60 has some character, 70-100 loud or strange"),
      max_rizz: z.number().min(0).max(100).optional(),
      min_width: z.number().min(0).max(100).optional().describe("How wide the letters are, ranked: 0-15 condensed, 40-60 normal, 85-100 extra wide"),
      max_width: z.number().min(0).max(100).optional(),
      ...wants,
      sort: z.enum(["mixed", "price", "rizz"]).optional().describe("mixed (default): a varied pick across foundries. price: cheapest first. rizz: wildest first"),
      limit: z.number().int().min(1).max(20).optional().describe("How many, 8 unless given"),
    }),
  }, a => {
    const bad = badScript(a); if (bad) return bad;
    const { out, unknown } = cat.filter(a, fonts.map((_, i) => i)), limit = a.limit ?? 8;
    const sorted = cat.order(out, a.sort), show = a.foundry || a.query || (a.sort && a.sort !== "mixed") ? sorted.slice(0, limit) : cat.mixed(sorted, limit);
    return reply({ matches: out.length, showing: show.length, note: gaps(unknown), hint: out.length ? undefined : loosen(a), fonts: show.map(i => cat.facts(i)) });
  });

  server.registerTool("find_similar_fonts", {
    title: "Find similar fonts", annotations: { title: "Find similar fonts", ...READ },
    description: "Fonts whose letters look closest to a given font, compared as pictures of the same headline. Good for a cheaper or less common alternative to a known font. The known font has to be on Foundrizz itself.",
    inputSchema: z.object({ font: z.string().min(1).describe("Font name or Foundrizz id"), other_foundries_only: z.boolean().optional().describe("Skip the same foundry's own fonts. true unless given"), ...wants,
      limit: z.number().int().min(1).max(12).optional().describe("How many, 6 unless given") }),
  }, a => {
    const bad = badScript(a); if (bad) return bad;
    const { ok, err } = resolve(a.font); if (err) return fail(err);
    const f = fonts[ok.i]; if (!f.like) return fail(`${f.name} has no comparison picture on Foundrizz, so lookalikes can't be worked out. Use find_fonts with its style instead.`);
    const close = new Map(f.like.filter(([i]) => a.other_foundries_only === false || fonts[i].foundry !== f.foundry));
    const { out, unknown } = cat.filter({ ...a, query: undefined }, [...close.keys()]);
    const show = cat.mixed(out.sort((x, y) => close.get(y) - close.get(x)), a.limit ?? 6);
    show.sort((x, y) => close.get(y) - close.get(x));
    return reply({ similar_to: cat.facts(ok.i, true), same_name: ok.others.length ? ok.others.map(i => fonts[i].id) : undefined,
      note: ["closeness: 95 and up is nearly the same design, 85-94 clearly alike, below 85 only a loose relative.", gaps(unknown)].filter(Boolean).join(" "),
      hint: show.length ? undefined : "None of its closest lookalikes fit those limits. Loosen one, or use find_fonts.",
      fonts: show.map(i => ({ closeness: close.get(i), ...cat.facts(i) })) });
  });

  server.registerTool("look_at_fonts", {
    title: "Look at fonts", annotations: { title: "Look at fonts", ...READ },
    description: "The picture and facts of 1 to 4 fonts, to judge or compare them side by side. Every picture sets the same headline, so differences come from the letters. Each is drawn at one weight, so a lighter picture does not mean a lighter family. Use it on a shortlist before recommending.",
    inputSchema: z.object({ fonts: z.array(z.string().min(1)).min(1).max(4).describe("Font names or Foundrizz ids"),
      hebrew: z.boolean().optional().describe("true: show the Hebrew letters of fonts that have them, instead of the Latin") }),
  }, async a => {
    const got = a.fonts.map(resolve), missing = got.flatMap(g => g.err || []), ids = [...new Set(got.flatMap(g => g.ok ? g.ok.i : []))];
    if (!ids.length) return fail(missing.join("\n"));
    const pics = await Promise.all(ids.map(async i => { const s = (a.hebrew && fonts[i].shotHe) || fonts[i].shot; if (!s) return null; try { return await picture(`shots/${s}.thumb.webp`); } catch { return null; } }));
    const extra = ids.flatMap((i, n) => pics[n] ? [{ type: "text", text: `${fonts[i].name}:` }, { type: "image", data: pics[n], mimeType: "image/webp" }] : [{ type: "text", text: `${fonts[i].name}: no picture available.` }]);
    return reply({ not_found: missing.length ? missing : undefined, fonts: ids.map(i => cat.facts(i, true)) }, extra);
  });
  return server;
}

/** index: index.json. picture(path) → base64 of a picture on the site. Returns a web-standard (Request) → Response. */
export function makeHandler(index, picture) {
  const cat = catalogue(index), mcp = createMcpHandler(() => makeServer(cat, picture));
  return async req => {
    const { pathname } = new URL(req.url);
    if (pathname === "/mcp") return mcp.fetch(req);
    if (pathname === "/") return Response.redirect(SITE, 302);
    return new Response("Not found. The Foundrizz server is at /mcp", { status: 404 });
  };
}
