// Found rizz: Blind Taste Test (#blind) and Pair or Dare (#pair).
// play.html routes here and passes its helpers in ctx. Votes go through Rizz (rating.js) into supabase/elo.sql.
window.RizzGames = (() => {
  const R = window.Rizz;
  const store = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const pairKey = (a, b) => [a, b].sort().join("|");
  const AGREE_MIN = 5;   // earlier votes a pair needs before "% agreed" is shown

  // seeded random, so a deck or a pool is the same for everyone in a given week or month
  function rng(seed) { let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0; return ((h ^= h >>> 16) >>> 0) / 4294967296; }; }
  function seededShuffle(list, seed) { const r = rng(seed), a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  const pick = a => a[Math.floor(Math.random() * a.length)];
  function weighted(list, w) { let r = Math.random() * list.reduce((s, x) => s + w(x), 0); for (const x of list) if ((r -= w(x)) <= 0) return x; return list[list.length - 1]; }

  let keyHandler = null;
  function onKeys(fn) {
    if (keyHandler) document.removeEventListener("keydown", keyHandler);
    keyHandler = e => { if (e.target.closest("input,select,textarea") || e.metaKey || e.ctrlKey || e.altKey) return; fn(e); };
    document.addEventListener("keydown", keyHandler);
  }
  window.addEventListener("hashchange", () => { if (keyHandler) { document.removeEventListener("keydown", keyHandler); keyHandler = null; } });
  const here = g => location.hash === "#" + g;
  // on a phone the site header takes half the screen: bring the round itself to the top so both choices show
  const toRound = node => { if (matchMedia("(max-width:700px)").matches) node.scrollIntoView({ block: "start" }); };
  function head(ctx, eyebrow, title, lede) {
    const { el } = ctx, h = el("div", "ghead"), t = el("div");
    t.append(el("p", "eyebrow", eyebrow), el("h1", "", title)); if (lede) t.append(el("p", "", lede)); h.append(t); return h;
  }
  // a specimen picture with nothing that names the font (the alt text says only A / B)
  function blindSpec(ctx, f, label) {
    const fig = ctx.el("figure", "spec gspec"), img = ctx.el("img"); img.src = ctx.shotUrl(f); img.alt = label; img.decoding = "async"; fig.append(img); return fig;
  }
  function foundryLink(ctx, f) {
    const fd = ctx.FOUNDRY.get(f.foundryId), a = ctx.el(fd?.url ? "a" : "span", "fby", ctx.MAKER.get(f.foundryId) || "");
    if (fd?.url) { a.href = fd.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent += " ↗"; }
    return a;
  }
  function fontLink(ctx, f) { const a = ctx.el("a", "fname", f.name); a.href = "./#fonts?font=" + encodeURIComponent(f.id); a.title = "Open " + f.name + " on Found rizz"; return a; }
  const signed = n => (n > 0 ? "+" : n < 0 ? "−" : "±") + Math.abs(Math.round(n));

  /* =================== Blind Taste Test =================== */
  // Two specimens with a lot in common, no names: same category, a similar look (weight, width and x-height, measured
  // from the specimens into data/looks.json by scripts/specimen-looks.mjs), other foundries, then similar Elo.
  // Every specimen shows the same words at the same size, so it's a fair comparison of the letters.
  // A third of rounds come from a weekly deck of fixed look-alike pairs, so pairs come back and "% agreed" has something to show.
  let bt = null;
  function btPool(ctx) {
    if (!btPool.c) btPool.c = ctx.FONTS.filter(f => f.category && !ctx.LIBS.has(f.foundryId));
    return btPool.c;
  }
  // each measure becomes a rank from 0 to 1 across all specimens, so the three count alike.
  // boxes: where the headline sits in each specimen picture (Pair or Dare cuts it out)
  let looks = null; const boxes = new Map();
  function loadLooks() {
    return looks ? Promise.resolve(looks) : (loadLooks.req ||= fetch("data/looks.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(raw => {
      const ids = Object.keys(raw); looks = new Map(ids.map(id => [id, [0, 0, 0]]));
      for (const id of ids) if (raw[id].length >= 7) boxes.set(id, raw[id].slice(3, 7));
      for (let k = 0; k < 3; k++) [...ids].sort((p, q) => raw[p][k] - raw[q][k]).forEach((id, i) => looks.get(id)[k] = i / Math.max(1, ids.length - 1));
      return looks;
    }));
  }
  const LOOK_W = [1, 1, .6];   // weight, width, x-height
  function lookGap(a, b) {
    const p = looks?.get(a.id), q = looks?.get(b.id); if (!p || !q) return .5;
    return Math.sqrt(LOOK_W.reduce((s, w, k) => s + w * (p[k] - q[k]) ** 2, 0));
  }
  // the same font listed twice (e.g. Manrope from Google Fonts and from Fontshare) is never a fair fight
  const bare = f => f.name.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
  const rivals = (a, b) => a.foundryId !== b.foundryId && bare(a) !== bare(b);
  function weekKey() { const d = new Date(); const day = Math.floor(d.getTime() / 864e5); return "w" + Math.floor((day + 3) / 7); }
  // the deck: per category, a seeded shuffle where each font is paired with the closest-looking one left from
  // another foundry; about 150 pairs a week
  function btDeck(ctx) {
    const wk = weekKey(); if (btDeck.wk === wk) return btDeck.c;
    const out = [], byCat = new Map();
    for (const f of btPool(ctx)) { if (!byCat.has(f.category)) byCat.set(f.category, []); byCat.get(f.category).push(f); }
    for (const [cat, list] of byCat) {
      const left = seededShuffle(list.sort((a, b) => a.id.localeCompare(b.id)), wk + cat), n = Math.max(4, Math.round(150 * list.length / btPool(ctx).length));
      for (let k = 0; k < n && left.length > 1; k++) {
        const a = left.shift(), others = left.filter(f => rivals(a, f)); if (!others.length) continue;
        const b = others.reduce((x, y) => lookGap(a, y) < lookGap(a, x) ? y : x);
        left.splice(left.indexOf(b), 1); out.push([a, b]);
      }
    }
    btDeck.wk = wk; btDeck.c = out; return out;
  }
  // fewest matches first; then, from the same category and another foundry, the 12 closest-looking fonts, and of
  // those the ones within ±100 Elo (wider until there are 3)
  function btDeal(ctx, elo, tries = 0) {
    const recent = new Set(store.get("fdx-bt-recent", []));   // pairs this browser judged lately
    const ok = (a, b) => rivals(a, b) && !recent.has(pairKey(a.id, b.id)) && pairKey(a.id, b.id) !== bt.last;
    if (Math.random() < 1 / 3) {
      const fresh = btDeck(ctx).filter(([a, b]) => ok(a, b));
      if (fresh.length) return pick(fresh);
    }
    const pool = btPool(ctx), m = f => elo.get(f.id)?.matches_played || 0, e = f => elo.get(f.id)?.elo_rating || 1500;
    const a = weighted(pool, f => 1 / (1 + m(f)));
    const alike = pool.filter(f => f.category === a.category && f !== a && ok(a, f)).sort((x, y) => lookGap(a, x) - lookGap(a, y)).slice(0, 12);
    let near = [];
    for (let span = 100; span <= 1600 && near.length < 3; span += 100) near = alike.filter(f => Math.abs(e(f) - e(a)) <= span);
    const b = pick(near.length ? near : alike);
    return b || tries > 20 ? [a, b || pick(pool.filter(f => rivals(a, f)))] : btDeal(ctx, elo, tries + 1);
  }
  function blindLobby(ctx) {
    const { app, el, btn } = ctx;
    bt = { last: null, next: null };
    app.replaceChildren(head(ctx, "Play · Blind Taste Test", "Blind Taste Test", "Two fonts, the same words, no names. Pick the tastier one, then see who they were and whether the crowd agrees."));
    const st = store.get("fdx-bt-stats", { voted: 0, withCrowd: 0 });
    const row = el("div", "row"); row.append(btn("Start tasting →", true, () => blindRound(ctx)));
    if (st.voted) row.append(el("span", "mono gcount", `${st.voted} voted · ${st.withCrowd} with the crowd`));
    app.append(el("p", "gnote", `${btPool(ctx).length.toLocaleString()} fonts are in the running. Keys: ← or 1 for the left, → or 2 for the right, Space for the next pair.`), row);
    R.loadElo(); loadLooks();
  }
  async function blindRound(ctx) {
    const { app, el, btn } = ctx;
    const [elo] = await Promise.all([R.loadElo(), loadLooks()]);
    const run = bt.run = {};
    let pair = bt.next; bt.next = null;
    if (!pair) { pair = btDeal(ctx, elo); app.replaceChildren(el("p", "empty", "Pouring two fonts…")); await R.imagesReady(pair.map(ctx.shotUrl)); }
    if (bt.run !== run || !here("blind")) return;
    if (Math.random() < .5) pair = [pair[1], pair[0]];   // sides are random
    bt.last = pairKey(pair[0].id, pair[1].id);
    const roundP = R.startRound("blind", pair.map(f => f.id));
    const st = store.get("fdx-bt-stats", { voted: 0, withCrowd: 0 });
    app.replaceChildren();
    const bar = el("div", "gbar"), tt = el("div", "grow");
    tt.append(el("p", "eyebrow", "Blind Taste Test · " + pair[0].category), el("h2", "", "Which one tastes better?"));
    const count = el("span", "mono gcount", `${st.voted} voted · ${st.withCrowd} with the crowd`);
    bar.append(tt, count); app.append(bar); toRound(bar);
    const grid = el("div", "bt-grid");
    const sides = pair.map((f, i) => {
      const c = el("button", "bt-card"); c.type = "button"; c.disabled = true;
      c.setAttribute("aria-label", `Pick font ${"AB"[i]}`); c.setAttribute("aria-keyshortcuts", i ? "ArrowRight 2" : "ArrowLeft 1");
      const lab = el("div", "bt-lab"); lab.append(el("span", "", "Font " + "AB"[i]), el("span", "kbd", i ? "→ 2" : "← 1"));
      c.append(blindSpec(ctx, f, "Font " + "AB"[i]), lab); c.onclick = () => vote(i); grid.append(c);
      return c;
    });
    app.append(grid);
    const after = el("div", "bt-after"); app.append(after);
    let done = false;
    setTimeout(() => { if (!done) sides.forEach(c => c.disabled = false); }, R.MIN_MS);
    // the next pair loads while this one is judged
    bt.next = btDeal(ctx, elo); R.imagesReady(bt.next.map(ctx.shotUrl));
    async function vote(i) {
      if (done || sides[i].disabled) return; done = true;
      sides.forEach((c, j) => { c.disabled = true; c.classList.add(j === i ? "win" : "lose"); });
      const win = pair[i], lose = pair[1 - i];
      const eBefore = [elo.get(win.id)?.elo_rating || 1500, elo.get(lose.id)?.elo_rating || 1500];
      const recent = store.get("fdx-bt-recent", []); recent.push(bt.last); store.set("fdx-bt-recent", recent.slice(-300));
      const round = await roundP, res = await R.submitRound(round, win.id), m = res?.match;
      // "with the crowd": earlier voters' majority when there are enough of them, otherwise the ratings' favourite
      let line, agree = null;
      if (m && m.prior_votes >= AGREE_MIN) {
        const p = Math.round(100 * m.prior_agreed / m.prior_votes); agree = p >= 50;
        line = `${p}% of ${m.prior_votes} earlier voters agreed with you.`;
      } else if (Math.abs(eBefore[0] - eBefore[1]) >= 25) {
        agree = eBefore[0] > eBefore[1];
        line = (m && m.prior_votes ? `Only ${m.prior_votes} ${m.prior_votes === 1 ? "person has" : "people have"} judged this pair. ` : "You’re the first to judge this pair. ") + `The ratings favoured ${agree ? "your pick" : "the other one"}.`;
      } else line = m && m.prior_votes ? `Only ${m.prior_votes} ${m.prior_votes === 1 ? "person has" : "people have"} judged this pair so far.` : "You’re the first to judge this pair.";
      if (!res) line += " (Your vote didn’t save this time.)";
      else if (!res.counted) line = res.reason === "too_fast" ? "That was quicker than anyone can look, so it didn’t count." : "This pair timed out, so it didn’t count.";
      if (res?.counted) { st.voted++; if (agree) st.withCrowd++; store.set("fdx-bt-stats", st); }
      count.textContent = `${st.voted} voted · ${st.withCrowd} with the crowd`;
      pair.forEach((f, j) => {
        const who = el("div", "bt-who"); who.append(el("p", "eyebrow", j === i ? "Your pick" : " "), fontLink(ctx, f), foundryLink(ctx, f));
        const d = m ? (f.id === m.winner ? m.winner_delta : m.loser_delta) : null;
        if (d != null) who.append(el("span", "delta " + (d > 0 ? "up" : "down"), signed(d) + " Elo"));
        sides[j].append(who);
      });
      const nx = el("div", "row gnext"); nx.append(btn("Next pair →", true, () => blindRound(ctx)));
      after.replaceChildren(el("p", "bt-line", line), nx);
      nx.querySelector(".btn").focus({ preventScroll: true });
    }
    onKeys(e => {
      if (!done && (e.key === "ArrowLeft" || e.key === "1")) { e.preventDefault(); vote(0); }
      else if (!done && (e.key === "ArrowRight" || e.key === "2")) { e.preventDefault(); vote(1); }
      else if (done && (e.code === "Space" || e.key === "Enter")) { e.preventDefault(); blindRound(ctx); }
    });
  }

  /* =================== Pair or Dare =================== */
  // A premium headline font on top of three mini editorial cards, each with a different free body font.
  // Premium fonts exist here only as specimen pictures, so the headline is the "Quirky swamp tigers" line cut out of
  // the font's own specimen (its box is in data/looks.json); the article is written around that title. Body text has
  // to be live, so bodies are free fonts. The vote only feeds font_pairings ("Best paired with"); it doesn't move Elo.
  // Pools are curated each month (about 20 headlines × 40 bodies) so the same pairings come back and percentages build.
  const DISPLAYISH = /display|poster|headline|titling|deco|stencil|outline|inline|shadow|banner|fat|black|ultra|condensed|compressed|pixel/i;
  const live = f => f.gf && f.gf.family && /^https?:/.test(f.url);
  function pdPools(ctx) {
    const month = new Date().toISOString().slice(0, 7);
    if (pdPools.m === month) return pdPools.c;
    const byId = (a, b) => a.id.localeCompare(b.id);
    const heads = ctx.FONTS.filter(f => !live(f) && !ctx.LIBS.has(f.foundryId) && boxes.has(f.id) && ["Serif", "Sans", "Slab", "Display"].includes(f.category)).sort(byId);
    const bodies = ctx.ALL.filter(live).sort(byId).filter(f => ["Sans", "Serif", "Slab"].includes(f.category) && !DISPLAYISH.test(f.name) && Math.abs(R.nearest(f, 400) - 400) <= 100 && R.nearest(f, 700) >= 600);   // text families come with a bold; one-weight display faces (Anton, Gasoek One) don't
    pdPools.c = { heads: seededShuffle(heads, "h" + month).slice(0, 20), bodies: seededShuffle(bodies, "b" + month).slice(0, 40) };
    pdPools.m = month; return pdPools.c;
  }
  const ARTICLE = {
    kicker: "Wildlife",
    headline: "Quirky swamp tigers",
    body: "Deep in the mangroves, a small band of tigers has learned to swim between islands, fish at low tide and nap in the reeds.",
    byline: "By Ana Ruiz · 6 min read",
  };
  // the headline line, cut out of the specimen picture: a window the shape of the line, the picture scaled behind it
  function headCrop(ctx, f) {
    const [l, t, r, b] = boxes.get(f.id), pad = .006, L = Math.max(0, l - pad), T = Math.max(0, t - pad * 2.5), R_ = Math.min(1, r + pad), B = Math.min(1, b + pad * 2.5);
    const w = R_ - L, h = B - T, box = ctx.el("div", "pd-hcrop"), img = ctx.el("img");
    box.style.aspectRatio = `${w * 1600} / ${h * 640}`;   // specimens are 1600 × 640
    img.src = ctx.shotUrl(f); img.alt = ARTICLE.headline; img.decoding = "async";
    Object.assign(img.style, { width: 100 / w + "%", left: -100 * L / w + "%", top: -100 * T / h + "%" });
    box.append(img); return box;
  }
  let pd = null;
  function pdDeal(ctx) {
    const { heads, bodies } = pdPools(ctx);
    const h = pick(heads), b = seededShuffle(bodies.filter(f => f.id !== h.id), String(Math.random())).slice(0, 3);
    return { head: h, bodies: b };
  }
  const pdReady = (ctx, d) => Promise.all([R.fontsReady(d.bodies.map(f => [f, [400]])), R.imagesReady([ctx.shotUrl(d.head)])]).then(([ok]) => ok);
  async function pairLobby(ctx) {
    const { app, el, btn } = ctx;
    pd = { n: 0, next: null };
    app.replaceChildren(el("p", "empty", "Setting the type…"));
    await loadLooks(); if (!here("pair")) return;
    app.replaceChildren(head(ctx, "Play · Pair or Dare", "Pair or Dare", "One premium headline, three free body fonts. Pick the pairing you’d actually set, and help build “Best paired with” for every font."));
    const { heads, bodies } = pdPools(ctx);
    const row = el("div", "row"); row.append(btn("Start pairing →", true, () => pairRound(ctx)));
    app.append(el("p", "gnote", `This month: ${heads.length} headline fonts and ${bodies.length} body fonts. Body text has to be live, so body fonts are free ones. The line-up changes on the 1st.`), row);
  }
  async function pairRound(ctx) {
    const { app, el, btn } = ctx;
    const run = pd.run = {};
    let deal = pd.next, ok = true; pd.next = null;
    app.replaceChildren(el("p", "empty", "Setting the type…"));
    // a font that won't load is skipped, never judged in a stand-in font
    for (let tries = 0; tries < 4; tries++) { if (!deal) deal = pdDeal(ctx); ok = await pdReady(ctx, deal); if (ok) break; deal = null; }
    if (pd.run !== run || !here("pair")) return;
    if (!ok) { app.replaceChildren(el("p", "empty", "The fonts didn’t load. Check your connection and try again."), btn("Try again", true, () => pairRound(ctx))); return; }
    pd.n++;
    const roundP = R.startRound("pair", [deal.head.id, ...deal.bodies.map(f => f.id)]);
    app.replaceChildren();
    const bar = el("div", "gbar"), tt = el("div", "grow");
    tt.append(el("p", "eyebrow", `Pair or Dare · Round ${pd.n}`), el("h2", "", "Which body font pairs best?"));
    bar.append(tt); app.append(bar); toRound(bar);
    const grid = el("div", "pd-grid");
    const cards = deal.bodies.map((f, i) => {
      const B = R.liveFont(f, [400]);
      const c = el("article", "pd-card");
      const ed = el("div", "pd-ed");
      ed.style.setProperty("--bf", `${B.family}, serif`); ed.style.setProperty("--bw", B.weights[0]);
      ed.append(el("p", "pd-kick", ARTICLE.kicker), headCrop(ctx, deal.head), el("p", "pd-b", ARTICLE.body), el("p", "pd-by", ARTICLE.byline));
      const lab = el("div", "pd-lab"); lab.append(el("span", "", "Pairing " + (i + 1)), el("span", "kbd", String(i + 1)));
      const b = btn("This pairing", false, () => vote(i)); b.disabled = true;
      c.append(lab, ed, b); grid.append(c); return { c, b, f };
    });
    app.append(grid);
    const after = el("div", "pd-after"); app.append(after);
    let done = false;
    setTimeout(() => { if (!done) cards.forEach(x => x.b.disabled = false); }, R.MIN_MS);
    pd.next = pdDeal(ctx); pdReady(ctx, pd.next);
    async function vote(i) {
      if (done || cards[i].b.disabled) return; done = true;
      cards.forEach(x => x.b.disabled = true);
      const round = await roundP, res = await R.submitRound(round, deal.bodies[i].id);
      const split = new Map((res?.pairings || []).map(p => [p.body, p]));
      const total = [...split.values()].reduce((s, p) => s + p.votes, 0);
      cards.forEach(({ c, b, f }, j) => {
        c.classList.add(j === i ? "win" : "lose");
        const who = el("div", "pd-who"), p = split.get(f.id);
        who.append(el("p", "eyebrow", j === i ? "Your pick · body" : "Body"), fontLink(ctx, f), foundryLink(ctx, f));
        if (p && total) {
          const pct = Math.round(100 * p.votes / total), m = el("div", "meter"), lab = el("div", "lab"), tr = el("div", "track"), bar = el("i");
          lab.append(el("span", "", "Crowd"), el("b", "", pct + "%")); bar.style.width = pct + "%"; tr.append(bar); m.append(lab, tr); who.append(m);
        }
        b.replaceWith(who);
      });
      const hd = el("div", "pd-head"); hd.append(el("span", "eyebrow", "Headline"), fontLink(ctx, deal.head), foundryLink(ctx, deal.head));
      const msg = !res ? "Your vote didn’t save this time." : !res.counted ? (res.reason === "too_fast" ? "That was quicker than anyone can read, so it didn’t count." : "This round timed out, so it didn’t count.")
        : `Crowd split over ${total} ${total === 1 ? "vote" : "votes"} for this headline with these three.`;
      const nx = el("div", "row gnext"); nx.append(btn("Next headline →", true, () => pairRound(ctx)));
      after.replaceChildren(hd, el("p", "bt-line", msg), nx);
      nx.querySelector(".btn").focus({ preventScroll: true });
    }
    onKeys(e => {
      if (!done && ["1", "2", "3"].includes(e.key)) vote(+e.key - 1);
      else if (done && (e.code === "Space" || e.key === "Enter")) { e.preventDefault(); pairRound(ctx); }
    });
  }

  return { blind: blindLobby, pair: pairLobby };
})();
