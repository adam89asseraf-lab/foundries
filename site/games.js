// Found rizz: Last Font Standing (#stand), Blind Taste Test (#blind) and Pair or Dare (#pair).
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
  const here = g => (location.hash || "#stand") === "#" + g;   // no hash = the default game
  // on a phone the site header takes half the screen: bring the round itself to the top so both choices show
  const toRound = node => { if (matchMedia("(max-width:700px)").matches) node.scrollIntoView({ block: "start" }); };
  function head(ctx, eyebrow, title, lede) {
    const { el } = ctx, h = el("div", "ghead"), t = el("div");
    if (eyebrow) t.append(el("p", "eyebrow", eyebrow)); t.append(el("h1", "", title)); if (lede) t.append(el("p", "", lede)); h.append(t); return h;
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
  // play.html has new font lists (a fix from admin.html arrived late): build ours again from them
  addEventListener("rizz:fonts", () => { btPool.c = null; lfsPool.c = null; btDeck.wk = null; });
  // the live ratings if they are here within 0.3 s, else last night's from data.json (f.elo: fonts with 10+ matches), so a
  // slow or silent database never holds up the first pair
  function eloSoon(ctx) {
    const baked = () => new Map(ctx.FONTS.filter(f => f.elo).map(f => [f.id, { elo_rating: f.elo.r, matches_played: f.elo.n }]));
    return Promise.race([R.loadElo(), new Promise(r => setTimeout(() => r(baked()), 300))]);
  }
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
    app.replaceChildren(head(ctx, null, "Blind Taste Test", "Two fonts, the same words, no names. Pick the one with rizz, then see who they were and whether the crowd agrees."));
    const st = store.get("fdx-bt-stats", { voted: 0, withCrowd: 0 });
    const row = el("div", "row"); row.append(btn("Start tasting →", true, () => blindRound(ctx)));
    if (st.voted) row.append(el("span", "mono gcount", `${st.voted} voted · ${st.withCrowd} with the crowd`));
    app.append(el("p", "gnote", `${btPool(ctx).length.toLocaleString()} fonts are in the running. Keys: ← or 1 for the left, → or 2 for the right, Space for the next pair.`), row);
    R.loadElo(); loadLooks();
  }
  async function blindRound(ctx) {
    const { app, el, btn } = ctx;
    const [elo] = await Promise.all([eloSoon(ctx), loadLooks()]);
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
    tt.append(el("p", "eyebrow", "Blind Taste Test · " + pair[0].category), el("h2", "", "Rizz or fizz?"));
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
    app.replaceChildren(head(ctx, null, "Pair or Dare", "One premium headline, three free body fonts. Pick the pairing you’d actually set, and help build “Best paired with” for every font."));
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

  /* =================== Last Font Standing =================== */
  // The Play tab opens straight into a run (no lobby): the first pair is on screen, and the first pick starts it.
  // A run: 11 unnamed fonts of one kind, 10 picks. Two specimens are up; the one you pick stays where it is, the
  // other is knocked out (only then is it named) and a challenger takes its place. No "next" button: one tap = one
  // head-to-head vote that moves Elo, exactly like Blind Taste Test. The last one standing is named at the end.
  //   - Challengers look like the font that's standing (data/looks.json), come from other foundries and are new to
  //     the run, so a run drifts towards the player's taste. Picks 1–5 go to the fonts with the fewest votes
  //     (coverage); picks 6–10 climb to the best-rated look-alikes, the top one last (closer fights, a real ending).
  //   - Each round is sent as [standing, challenger], so the pull of the font that's already there can be measured.
  //   - Game type "stand"; a database that doesn't know it yet (supabase/elo.sql not run again) files the votes as "blind".
  //   - The server allows 40 rounds a minute per browser: LFS_HOLD keeps two pairs at least 1.55 s apart.
  //   - "Champions' final": every 4 champions a player collects can meet in a 3-pick play-off (winners against winners).
  //   - Every run has a brief ("Pick one for a craft beer brewed by rebellious accountants"): a job the fonts are judged for, so a
  //     pick is a decision and not only a taste. A brief has a twist, two pulls at once like a real client's, suits its
  //     kind of font, and asks for something a headline and a paragraph can show. It is reused in sentences ("Your pick
  //     for …", "My pick for …: Name"), so no colons or brackets in it. The wording is the site owner's (Dec 2026); a player gets each of a kind's briefs once before any comes back. The votes still feed the one rating:
  //     across many runs a font's rating is how it does over the jobs its kind is used for.
  const LFS_TAPS = 10, LFS_CLIMB = 5, LFS_REVEAL = 900, LFS_HOLD = 1550, LFS_FINAL = 4;
  const LFS_GROUPS = ["Sans", "Serif", "Display", "Mono", "Script"];
  const groupOf = f => f.category === "Slab" ? "Serif" : f.category;   // 61 slabs are too few for a run of their own
  // the ids are stable (they go to analytics and into the player's saved champions); the wording can change freely
  const LFS_BRIEFS = {
    Sans: [["sans-banking-app", "a bank that insists it’s a lifestyle brand"], ["sans-startup", "a startup pivoting to AI by Tuesday"],
      ["sans-museum", "a museum of terrible ideas taken seriously"], ["sans-gym", "a gym that apologizes for making you sweat"],
      ["sans-news-app", "a news app that gently hides the apocalypse"], ["sans-dating-app", "a dating app where nobody messages first"],
      ["sans-crypto-wallet", "a crypto wallet your grandmother actually trusts"], ["sans-dentist", "a dentist’s office pretending to be a spa"]],
    Serif: [["serif-novel", "a novel you’ll pretend isn’t making you cry"], ["serif-law-firm", "a law firm whose letters ruin your week"],
      ["serif-magazine-cover", "a print magazine that mocks the internet"], ["serif-wine-label", "a wine priced strictly by its label"],
      ["serif-cookbook", "a cookbook written by an unimpressed grandmother"], ["serif-boutique-hotel", "a hotel that doesn’t want to be found"],
      ["serif-old-bank", "a 200-year-old bank discovering dark mode"], ["serif-university", "an Ivy League school trying to seem chill"]],
    Display: [["display-festival-poster", "a festival your insurance definitely won’t cover"], ["display-burger-menu", "a burger that requires a structural engineer"],
      ["display-album-cover", "a band’s pretentious, unplayable second album"], ["display-film-title", "a horror film about an all-hands meeting"],
      ["display-streetwear-drop", "a sneaker that sold out in two milliseconds"], ["display-beer-can", "a craft beer brewed by rebellious accountants"],
      ["display-hot-sauce", "a hot sauce that comes with a waiver"], ["display-quiet-poster", "a whispered poster for a screaming band"]],
    Mono: [["mono-developer-tool", "a developer tool that blames your code"], ["mono-designer-portfolio", "a portfolio with three projects and zero context"],
      ["mono-art-gallery", "a gallery where the fire exit looks intentional"], ["mono-synth-maker", "a synth nobody knows how to turn off"],
      ["mono-coffee-roaster", "a coffee roaster who refuses to serve milk"], ["mono-readme", "a README written in pure passive-aggression"],
      ["mono-fashion-label", "a fashion label cosplaying as lab equipment"]],
    Script: [["script-wedding-invitation", "a wedding invite your uncle can actually read"], ["script-bakery", "a bakery sign you can smell from outside"],
      ["script-florist", "a florist specializing in deeply overdue apologies"], ["script-chocolate-box", "chocolates you hide from your own family"],
      ["script-greeting-card", "a birthday card for your boss’s boss"], ["script-love-letter", "a love letter you’ll regret by morning"],
      ["script-tattoo", "a tattoo you won’t have to explain later"], ["script-restaurant-sign", "a wildly expensive restaurant pretending to be casual"]],
  };
  const LFS_BRIEF_TEXT = new Map(Object.values(LFS_BRIEFS).flat());
  // the next brief for a kind: one this player hasn't had yet; once they've had them all the round starts again
  function lfsBrief(g) {
    const all = LFS_BRIEFS[g] || [], used = store.get("fdx-lfs-briefs", {});
    let had = (Array.isArray(used[g]) ? used[g] : []).filter(id => all.some(b => b[0] === id)), left = all.filter(b => !had.includes(b[0]));
    if (!left.length) { const last = had[had.length - 1]; had = []; left = all.filter(b => b[0] !== last || all.length === 1); }
    const b = pick(left); if (!b) return null;
    used[g] = [...had, b[0]]; store.set("fdx-lfs-briefs", used);
    return { id: b[0], text: b[1] };
  }
  let lfs = null, lfsType = "stand";
  try { lfsType = sessionStorage.getItem("fdx-lfs-type") || "stand"; } catch (e) {}
  const lfsStats = () => ({ runs: 0, votes: 0, champs: [], ...store.get("fdx-lfs", {}) });
  function lfsPool(ctx, g) {
    lfsPool.c ||= new Map();
    if (!lfsPool.c.has(g)) lfsPool.c.set(g, btPool(ctx).filter(f => groupOf(f) === g));
    return lfsPool.c.get(g);
  }
  async function lfsOpen(ids) {
    let r = await R.openRound(lfsType, ids);
    if (r.error && lfsType === "stand" && /unknown game/i.test(r.error.message)) {
      lfsType = "blind"; try { sessionStorage.setItem("fdx-lfs-type", "blind"); } catch (e) {}
      r = await R.openRound(lfsType, ids);
    }
    return r;
  }
  // the next font to face `champ`
  function lfsChallenger(run, champ, step) {
    if (run.queue) return run.queue[step - 1] || null;   // a final: the champions come in a fixed order
    const m = f => run.elo.get(f.id)?.matches_played || 0, e = f => run.elo.get(f.id)?.elo_rating || 1500;
    const recent = new Set(store.get("fdx-bt-recent", []));
    const free = run.pool.filter(f => !run.seen.has(f.id) && !run.names.has(bare(f)) && rivals(champ, f));
    let c = free.filter(f => !recent.has(pairKey(champ.id, f.id)) && (run.makers.get(f.foundryId) || 0) < 2);   // at most 2 fonts per foundry in a run
    if (!c.length) c = free;
    if (!c.length) return null;
    const hood = c.sort((x, y) => lookGap(champ, x) - lookGap(champ, y)).slice(0, Math.min(40, Math.max(12, Math.round(run.pool.length * .06))));
    if (step >= LFS_CLIMB) {
      const rated = hood.filter(f => m(f) >= 5).sort((x, y) => e(y) - e(x));
      if (rated.length >= 3) return step === run.taps - 1 ? rated[0] : pick(rated.slice(0, Math.ceil(rated.length / 3)));
    }
    return weighted(hood, f => 1 / (1 + m(f)));
  }
  const lfsFinalists = ctx => {
    const byId = new Map(btPool(ctx).map(f => [f.id, f])), out = [];
    for (const c of [...lfsStats().champs].reverse()) if (!c.final && byId.has(c.id) && !out.includes(byId.get(c.id))) out.push(byId.get(c.id));
    return out.slice(0, LFS_FINAL);
  };
  const track = (name, data) => { try { window.gtag?.("event", name, data); } catch (e) {} };
  // on a phone, bring the stage to the top but keep the row of games in view, so both fonts fit and the way out stays visible
  const toStage = bar => { if (matchMedia("(max-width:700px)").matches) (document.querySelector(".games") || bar).scrollIntoView({ block: "start" }); };
  const EASE = "cubic-bezier(.16,1,.3,1)";   // the game's one easing: a confident arrival

  // The Play tab opens straight into a run: the first pair is the invitation, so there is no lobby to click through.
  function standLobby(ctx) { lfs = null; lfsStart(ctx, store.get("fdx-lfs-group", null)); }

  // the bar every screen of the game shares: the question (or its answer) on the left, progress on the right
  // `brief` turns the title into the run's question: a fixed stem and the job, which is what changes from run to run
  function lfsBar(ctx, title, taps, brief) {
    const { el } = ctx, bar = el("div", "gbar lf-bar"), h = el("h1", "grow", brief ? "Pick one for " : title), prog = el("div", "lf-prog"), pips = el("div", "lf-pips"), count = el("span", "mono gcount");
    if (brief) h.append(el("span", "lf-brief", brief.text));
    for (let k = 0; k < taps; k++) pips.append(el("i"));
    pips.setAttribute("role", "img"); prog.append(pips, count); bar.append(h, prog);
    return { bar, h, pips, count };
  }
  function lfsSee(run, f) {
    if (run.seen.has(f.id)) return;
    run.seen.add(f.id); run.names.add(bare(f)); run.makers.set(f.foundryId, (run.makers.get(f.foundryId) || 0) + 1);
  }

  // the ratings a run is dealt from, and what its "crowd" lines compare with
  function lfsRate(run, elo) {
    run.elo = elo; run.snap = new Map(elo);   // ratings as they were before this run, for the "crowd" lines
    const rated = (run.pool || []).map(f => run.snap.get(f.id)).filter(x => x && x.matches_played >= 5).map(x => x.elo_rating).sort((x, y) => y - x);
    if (rated.length >= 20) run.favLine = rated[Math.floor(rated.length / 5)];
  }

  async function lfsStart(ctx, group, finalists) {
    const { app, el } = ctx;
    const run = lfs = { kind: finalists ? "final" : "run", step: 0, wins: 0, champ: null, seen: new Set(), names: new Set(), makers: new Map(), winsOf: new Map(), out: [], picks: [], since: 1, pending: [], saved: 0, unsaved: false };
    // while the fonts load: the same frame with two empty cards, so nothing jumps when they arrive.
    // From inside the game (a new run, another kind of font) the current screen simply stays until the next is ready.
    if (!app.querySelector(".lf-grid, .lf-end")) {
      const sk = el("div", "bt-grid lf-grid"); sk.setAttribute("aria-hidden", "true");
      for (let j = 0; j < 2; j++) { const c = el("div", "bt-card lf-card lf-skel"), lab = el("div", "bt-lab"); lab.append(el("span", "", "\u00a0")); c.append(el("figure", "spec gspec"), lab); sk.append(c); }
      app.replaceChildren(lfsBar(ctx, "Which champion stays?", finalists ? finalists.length - 1 : LFS_TAPS, finalists ? null : { text: "…" }).bar, sk);
    } else app.setAttribute("aria-busy", "true");
    const [elo] = await Promise.all([eloSoon(ctx), loadLooks()]);
    if (lfs !== run || !here("stand")) return;
    lfsRate(run, elo);
    let a, b;
    if (finalists) {
      const order = seededShuffle(finalists, String(Math.random()));
      [a, b] = order; run.queue = order.slice(2); run.taps = order.length - 1; run.group = null; run.finalIds = order.map(f => f.id);
    } else {
      run.picked = LFS_GROUPS.includes(group) ? group : null;   // what the player chose; null = surprise me
      run.group = run.picked || weighted(LFS_GROUPS, g => lfsPool(ctx, g).length); run.pool = lfsPool(ctx, run.group); run.taps = LFS_TAPS;
      run.brief = lfsBrief(run.group);
      a = weighted(run.pool, f => 1 / (1 + (elo.get(f.id)?.matches_played || 0)));
      lfsSee(run, a); b = lfsChallenger(run, a, 0);
      if (!b) { app.removeAttribute("aria-busy"); app.replaceChildren(el("p", "empty", "There aren’t enough fonts for a run right now.")); return; }
    }
    lfsRate(run, elo);
    R.loadElo().then(full => { if (full.size && full !== elo) lfsRate(run, full); });   // dealt from last night's ratings: the live ones take over from the next challenger
    lfsSee(run, a); lfsSee(run, b);
    await R.imagesReady([a, b].map(f => ctx.shotUrl(f)));
    if (lfs !== run || !here("stand")) return;
    app.removeAttribute("aria-busy");
    lfsArena(ctx, run, Math.random() < .5 ? [a, b] : [b, a]);
  }

  // what sits under the first pair until the first pick: how it works, the kind of font, and the player's champions
  function lfsIntro(ctx, run) {
    const { el, btn } = ctx, box = el("div", "lf-intro");
    const how = el("p", "lf-how", `Keep the font you’d use for ${run.brief ? run.brief.text : "the job"}. The other is named and replaced, and after ten picks one font is left standing: yours.`);
    how.append(el("span", "lf-keys", " Keys: ← or 1 for the left, → or 2 for the right."));
    const chips = el("div", "lf-chips"); chips.setAttribute("role", "radiogroup"); chips.setAttribute("aria-label", "Kind of font");
    for (const g of [null, ...LFS_GROUPS]) {
      const c = el("button", "lf-chip", g || "Surprise me"); c.type = "button"; c.setAttribute("role", "radio"); c.setAttribute("aria-checked", String(g === run.picked));
      c.onclick = () => { if (g === run.picked && g) return; store.set("fdx-lfs-group", g); lfsStart(ctx, g); }; chips.append(c);
    }
    box.append(how, chips);
    const st = lfsStats(), byId = new Map(btPool(ctx).map(f => [f.id, f])), seen = new Set();
    const mine = [...st.champs].reverse().filter(c => byId.has(c.id) && !seen.has(c.id) && seen.add(c.id));
    if (mine.length) {
      const sec = el("section", "lf-shelfwrap"), fin = lfsFinalists(ctx), hd = el("div", "lf-shelfhead"), t = el("h2", "lf-h", "Your champions");
      hd.append(t);
      if (fin.length >= LFS_FINAL) hd.append(btn("Champions’ final: your last " + LFS_FINAL + " meet →", false, () => lfsStart(ctx, null, fin)));
      else hd.append(el("span", "mono gcount", `${LFS_FINAL - fin.length} more for a champions’ final`));
      const shelf = el("div", "lf-shelf");
      for (const c of mine.slice(0, 8)) {
        const f = byId.get(c.id), card = el("div", "lf-mine"), fig = el("figure", "spec"), img = el("img");
        img.src = ctx.shotUrl(f, false); img.alt = "Specimen of " + f.name; img.loading = "lazy"; img.decoding = "async"; fig.append(img);
        const who = el("div", "lf-who"); who.append(fontLink(ctx, f), foundryLink(ctx, f));
        const job = LFS_BRIEF_TEXT.get(c.b); if (job) who.append(el("span", "mono lf-for", "For " + job));
        if (st.champs.some(x => x.id === c.id && x.grand)) who.append(el("span", "tag ink", "Grand champion"));
        card.append(fig, who); shelf.append(card);
      }
      sec.append(hd, shelf); box.append(sec);
    }
    return box;
  }

  function lfsArena(ctx, run, pair) {
    const { app, el } = ctx, final = run.kind === "final";
    const alive = () => lfs === run && here("stand");
    const { bar, pips, count } = lfsBar(ctx, final ? "Which champion stays?" : "Which one stays?", run.taps, run.brief);
    const grid = el("div", "bt-grid lf-grid");
    const cards = [0, 1].map(i => {
      const c = el("button", "bt-card lf-card"); c.type = "button"; c.disabled = true; c.setAttribute("aria-keyshortcuts", i ? "ArrowRight 2" : "ArrowLeft 1");
      const shot = el("div", "lf-shot"), fig = el("figure", "spec gspec"), img = el("img"), out = el("div", "lf-out");
      fig.append(img); shot.append(fig, out);
      const lab = el("div", "bt-lab"), role = el("span", "lf-role"); lab.append(role, el("span", "kbd", i ? "→ 2" : "← 1"));
      c.append(shot, lab); c.onclick = () => vote(i); grid.append(c);
      return { c, img, out, role };
    });
    const note = el("p", "lf-note"); note.setAttribute("role", "status");
    const said = el("p", "lf-sr"); said.setAttribute("role", "status");   // for screen readers: who went out
    const outWrap = el("section", "lf-outwrap"), outRows = el("div", "lf-rows"); outWrap.hidden = true;
    outWrap.append(el("h2", "lf-h", "Knocked out"), outRows);
    const intro = final ? null : lfsIntro(ctx, run);
    app.replaceChildren(bar, grid, note, said, ...(intro ? [intro] : []), outWrap); toStage(bar);

    let armed = false, cur = null, next = [null, null], armTimer = null, refocus = -1;
    const paint = () => {
      [...pips.children].forEach((p, k) => p.className = k < run.step ? "on" : k === run.step ? "now" : "");
      const n = Math.min(run.step + 1, run.taps), where = `${final ? "Champions’ final" : run.group} · Pick ${n} of ${run.taps}`;
      count.textContent = where; pips.setAttribute("aria-label", where);
      cards.forEach((x, j) => {
        const f = pair[j], stands = run.champ === f;
        x.role.textContent = !run.champ ? "Font " + "AB"[j] : stands ? `Standing · ${run.wins} ${run.wins === 1 ? "win" : "wins"}` : run.step === run.taps - 1 ? "Last challenger" : "Challenger";
        x.c.classList.toggle("stands", stands);
        x.c.setAttribute("aria-label", !run.champ ? `Keep font ${"AB"[j]}` : stands ? "Keep the font that’s standing" : "Keep the challenger");
      });
    };
    // a new pair is up: open its round on the server, get both possible challengers ready, then unlock the cards
    async function deal() {
      const shownAt = performance.now(), me = cur = {};
      paint();
      // sent as [standing, challenger]; the very first pair has no standing font yet
      const ids = run.champ ? [run.champ.id, pair[pair[0] === run.champ ? 1 : 0].id] : pair.map(f => f.id);
      if (run.step < run.taps - 1) { next = pair.map(f => lfsChallenger(run, f, run.step + 1)); R.imagesReady(next.filter(Boolean).map(f => ctx.shotUrl(f))); } else next = [null, null];
      let r = await lfsOpen(ids);
      for (let tries = 0; r.error?.code === "P0429" && tries < 3 && alive(); tries++) {   // too many rounds in a minute: take a breath
        note.textContent = "That’s faster than anyone can look at type. Carrying on in a few seconds…";
        await new Promise(res => setTimeout(res, 6000)); if (!alive() || cur !== me) return;
        r = await lfsOpen(ids);
      }
      if (!alive() || cur !== me) return;
      me.round = r.id;
      if (!r.id) run.unsaved = true;
      note.textContent = run.unsaved ? "Votes aren’t saving right now. You can keep playing; picks that didn’t save are left out of the rankings." : "";
      const wait = Math.max(R.MIN_MS + 50, LFS_HOLD - LFS_REVEAL - (performance.now() - shownAt));
      armTimer = setTimeout(() => {
        if (!alive() || cur !== me) return;
        armed = true; cards.forEach(x => x.c.disabled = false);
        // a card that was focused when it locked gets its focus back, so Tab + Enter players keep their place
        if (refocus >= 0 && (!document.activeElement || document.activeElement === document.body)) cards[refocus].c.focus({ preventScroll: true });
      }, wait);
    }
    function vote(i) {
      if (!armed || !alive()) return; armed = false;
      const win = pair[i], lose = pair[1 - i], mine = cur;
      refocus = cards.findIndex(x => x.c === document.activeElement);
      cards.forEach(x => x.c.disabled = true);
      if (run.step === 0) { track("lfs_run_start", { lfs_kind: run.kind, lfs_group: run.group || "final", lfs_brief: run.brief?.id || "" }); intro?.remove(); }
      run.winsOf.set(win.id, (run.winsOf.get(win.id) || 0) + 1);
      const first = !run.champ, dethroned = !first && run.champ !== win;
      if (run.champ === win) run.wins++; else { run.champ = win; run.wins = 1; }
      run.step++; run.picks.push([win, lose]); if (run.wins === 1) run.since = run.step;
      const sl = run.snap.get(lose.id);   // a crowd favourite went out: rated in the top fifth of its kind before this run
      run.out.push({ f: lose, round: run.step, fav: !!(run.favLine && sl && sl.matches_played >= 5 && sl.elo_rating >= run.favLine), wins: run.winsOf.get(lose.id) || 0 });
      const recent = store.get("fdx-bt-recent", []); recent.push(pairKey(win.id, lose.id)); store.set("fdx-bt-recent", recent.slice(-300));
      if (mine.round) run.pending.push(R.submitRound(mine.round, win.id).then(res => { if (res?.counted) run.saved++; else run.unsaved = true; }));
      // the knocked-out font is named: on its card for a moment, and in the list below for good
      const maker = ctx.MAKER.get(lose.foundryId) || "";
      cards[i].c.classList.add("win"); cards[1 - i].c.classList.remove("win", "enter"); cards[1 - i].c.classList.add("lose");
      cards[1 - i].out.append(el("span", "lf-outlab", dethroned ? "Dethroned" : "Out"), el("b", "", lose.name), el("span", "fby", maker));
      said.textContent = `${lose.name}${maker ? " by " + maker : ""} is out.`;
      outWrap.hidden = false; outRows.prepend(lfsRow(ctx, run.out[run.out.length - 1], true));
      paint(); cards[1 - i].role.textContent = "Out";
      if (dethroned) cards[i].role.textContent = "New font standing";
      const nx = next[i];
      setTimeout(async () => {
        if (!alive()) return;
        if (run.step >= run.taps || !nx) return lfsEnd(ctx, run, cards[i].img.getBoundingClientRect());
        lfsSee(run, nx); pair[1 - i] = nx;
        // the challenger's picture is put in place while the card still shows the name, then wiped in
        const x = cards[1 - i]; x.img.src = ctx.shotUrl(nx); x.img.alt = "An unnamed font";
        try { await x.img.decode(); } catch (e) {}
        if (!alive()) return;
        x.out.replaceChildren(); x.c.classList.remove("lose"); cards[i].c.classList.remove("win");
        void x.c.offsetWidth; x.c.classList.add("enter");
        deal();
      }, LFS_REVEAL);
    }
    onKeys(e => {
      if (e.repeat) return;   // a held key doesn't vote
      if (e.key === "ArrowLeft" || e.key === "1") { e.preventDefault(); vote(0); }
      else if (e.key === "ArrowRight" || e.key === "2") { e.preventDefault(); vote(1); }
    });
    window.addEventListener("hashchange", () => clearTimeout(armTimer), { once: true });
    pair.forEach((f, j) => { cards[j].img.src = ctx.shotUrl(f); cards[j].img.alt = "An unnamed font"; });
    deal();
  }
  // one line of the run's story: a small specimen, the font, and how it went
  function lfsRow(ctx, o, fresh) {
    const { el } = ctx, row = el("div", "lf-row" + (fresh ? " fresh" : "")), fig = el("figure", "spec"), img = el("img");
    img.src = ctx.shotUrl(o.f, false); img.alt = ""; img.loading = "lazy"; img.decoding = "async"; fig.append(img);
    const who = el("div", "lf-who"), name = fontLink(ctx, o.f); name.target = "_blank"; name.rel = "noopener";   // a new tab, so the run isn't lost
    who.append(name, foundryLink(ctx, o.f));
    const meta = el("div", "lf-meta"); meta.append(el("span", "mono", o.wins ? `Out in pick ${o.round}, after ${o.wins} ${o.wins === 1 ? "win" : "wins"}` : `Out in pick ${o.round}`));
    if (o.fav) { const u = el("span", "tag ink", "Crowd favourite"); u.title = "Before this run, the crowd rated this font in the top fifth of its kind"; meta.append(u); }
    row.append(fig, who, meta); return row;
  }

  // The figures under the winner: four numbers about the run, and where the winner's shape sits among its kind.
  // The shape values are measured from each font's specimen picture (data/looks.json). Each scale runs from the
  // lowest to the highest font of the kind, by rank, so the middle of a scale is the typical font. The winner is the
  // one loud mark; the fonts it outlasted are quiet ticks behind it. Ratings are left out on purpose: after a few
  // weeks of votes most fonts sit close together, and a chart of that would show noise as if it were a finding.
  const LFS_SCALES = [
    { name: "Weight", lo: "Light", hi: "Heavy", less: "Lighter than", more: "Heavier than", keptLo: "the lighter one", keptHi: "the heavier one" },
    { name: "Width", lo: "Narrow", hi: "Wide", less: "Narrower than", more: "Wider than", keptLo: "the narrower one", keptHi: "the wider one" },
    { name: "x-height", lo: "Low", hi: "Tall", less: "A lower x-height than", more: "A taller x-height than", keptLo: "the one with the lower x-height", keptHi: "the one with the taller x-height" },
  ];
  function lfsFigures(ctx, run, f, final, votesBefore) {
    const { el } = ctx, pool = final ? btPool(ctx) : run.pool, of = final ? "fonts" : run.group + " fonts";
    const wrap = el("section", "lf-figs"); wrap.append(el("h2", "lf-sec", "Your choice in numbers"));
    // numbers first, their labels under them: the values line up even when a label wraps
    const box = el("div", "lf-figbox"), tiles = el("dl", "lf-tiles");
    const tile = (value, label, unit) => { const t = el("div", "lf-tile"), dd = el("dd", ""); if (unit) dd.append(el("span", "lf-unit", unit + " ")); dd.append(String(value)); t.append(el("dt", "", label), dd); tiles.append(t); };
    tile(run.since, run.since === 1 ? "Led from the start" : "Took the lead", "Pick");
    tile(run.wins, run.wins === 1 ? "Win in a row" : "Wins in a row");
    tile(new Set(run.out.map(o => o.f.foundryId)).size, "Foundries outlasted");
    tile(votesBefore, votesBefore === 1 ? "Crowd vote before yours" : "Crowd votes before yours");
    box.append(tiles);
    const mine = looks?.get(f.id);
    if (mine && pool.length >= 20) {
      const scales = el("div", "lf-scales");
      LFS_SCALES.forEach((sc, k) => {
        // where a font sits among its kind, 0–1: the share of the kind's fonts with a lower value
        const sorted = pool.map(x => looks.get(x.id)?.[k]).filter(v => v != null).sort((a, b) => a - b);
        const at = x => { const v = looks.get(x.id)?.[k]; if (v == null) return null; let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < v) lo = m + 1; else hi = m; } return lo / Math.max(1, sorted.length - 1); };
        const me = at(f);
        const than = x => { const p = Math.round(x * 100); return p >= 50 ? `${sc.more} ${Math.min(99, p)}%` : `${sc.less} ${Math.min(99, 100 - p)}%`; };
        const says = `${than(me)} of ${of}.`;
        const marks = [{ x: me, name: f.name, win: true }, ...run.out.map(o => ({ x: at(o.f), name: o.f.name })).filter(m => m.x != null)];
        const col = el("div", "lf-scale"), text = el("div", "lf-stext"), graph = el("div", "lf-sgraph"), track = el("div", "lf-track"), tip = el("div", "lf-tip"); tip.hidden = true;
        const others = marks.slice(1).map(m => m.x);
        track.setAttribute("role", "img");
        track.setAttribute("aria-label", `${sc.name}: ${says}` + (others.length ? ` The fonts it outlasted sit between ${Math.round(Math.min(...others) * 100)}% and ${Math.round(Math.max(...others) * 100)}% of the way from ${sc.lo.toLowerCase()} to ${sc.hi.toLowerCase()}.` : ""));
        track.append(el("i", "lf-mid"));
        for (const m of marks.slice(1)) { const t = el("i", "lf-tick"); t.style.left = (m.x * 100).toFixed(1) + "%"; track.append(t); }
        const w = el("i", "lf-win"); w.style.left = (me * 100).toFixed(1) + "%"; track.append(w, tip);
        // the pointer only has to be near a mark: the closest one is named
        track.onpointermove = track.onpointerdown = e => {
          const r = track.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, m = marks.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a);
          tip.replaceChildren(el("b", "", m.name), el("span", "", than(m.x)));
          tip.hidden = false; tip.style.left = (m.x * 100).toFixed(1) + "%"; tip.classList.toggle("flip", m.x > .7); tip.classList.toggle("flop", m.x < .3);
        };
        track.onpointerleave = () => { tip.hidden = true; };
        const ends = el("div", "lf-ends mono"); ends.append(el("span", "", sc.lo), el("span", "", "Typical"), el("span", "", sc.hi));
        // the finding leads; the scale's name is the quiet label above it, the chart backs it up beside it
        text.append(el("h3", "lf-sname", sc.name), el("p", "lf-cap", says)); graph.append(track, ends); col.append(text, graph);
        // what the picks say: only pairs that clearly differed count (challengers are look-alikes, so many don't)
        const clear = run.picks.map(([a, b]) => [at(a), at(b)]).filter(([a, b]) => a != null && b != null && Math.abs(a - b) >= .1);
        if (clear.length >= 4) {
          const up = clear.filter(([a, b]) => a > b).length, hi = up * 2 >= clear.length, n = hi ? up : clear.length - up;
          text.append(el("p", "lf-kept", `Where the two clearly differed, you kept ${hi ? sc.keptHi : sc.keptLo} ${n} ${n === 1 ? "time" : "times"} out of ${clear.length}.`));
        }
        scales.append(col);
      });
      box.append(scales, el("p", "lf-fignote", `Shape is measured from each specimen and placed among the ${pool.length.toLocaleString("en")} ${of} in the game. Grey marks: the fonts it outlasted.`));
    }
    wrap.append(box); return wrap;
  }

  // The end of a run answers the question the bar has been asking. The font that stayed grows out of its card to take
  // the whole stage (the game's one big move); its name, the facts and the next steps follow underneath.
  async function lfsEnd(ctx, run, from) {
    const { app, el, btn } = ctx, f = run.champ, final = run.kind === "final", group = groupOf(f);
    const maker = ctx.MAKER.get(f.foundryId) || "", beat = run.winsOf.get(f.id) || run.wins;
    // the shelf: the champion joins it; after a final its champions don't meet again and the winner is the grand champion
    const st = lfsStats();
    if (final) { st.champs.forEach(c => { if (run.finalIds.includes(c.id)) c.final = true; }); st.champs.push({ id: f.id, at: Date.now(), g: group, wins: run.wins, final: true, grand: true }); }
    else { st.runs++; st.champs.push({ id: f.id, at: Date.now(), g: group, wins: run.wins, b: run.brief?.id }); }
    st.votes += run.step; st.champs = st.champs.slice(-60); store.set("fdx-lfs", st);

    const { bar, pips, count } = lfsBar(ctx, "This one stays.", run.taps);
    [...pips.children].forEach(p => p.className = "on");
    count.textContent = `${final ? "Champions’ final" : run.group} · ${run.step} ${run.step === 1 ? "pick" : "picks"}`; pips.setAttribute("aria-label", count.textContent);
    const end = el("div", "lf-end");
    const fig = el("figure", "spec gspec lf-champ"), img = el("img"); img.src = ctx.shotUrl(f); img.alt = "Specimen of " + f.name; fig.append(img);
    const id = el("div", "lf-id"), name = fontLink(ctx, f); name.classList.add("lf-name");
    const tags = el("div", "jtags"); tags.append(el("span", "", f.category));
    const pr = ctx.fmtPrice?.(f.price); if (pr) tags.append(el("span", "", pr));
    id.append(name, foundryLink(ctx, f), tags);
    // one sentence on how it won, one on what the crowd thought before this run (the player's own picks are left out on purpose)
    const mine = run.brief ? `Your pick for ${run.brief.text}.` : "Your last font standing.";
    const won = final ? `Your grand champion: the last of ${run.finalIds.length} champions standing.` : beat === run.step ? `${mine} It never lost: ${beat} picks, ${beat} wins.`
      : `${mine} It won its last ${run.wins === 1 ? "duel" : run.wins + " duels"}.`;
    const s = run.snap.get(f.id), n = s?.matches_played || 0;
    const rated = (final ? btPool(ctx) : run.pool).map(x => run.snap.get(x.id)).filter(x => x && x.matches_played >= 10);
    let crowd;
    if (n >= 10 && rated.length >= 20) {
      const pct = Math.max(1, Math.round(100 * rated.filter(x => x.elo_rating > s.elo_rating).length / rated.length));
      crowd = pct <= 50 ? `Before this run, the crowd had it in the top ${pct}% of ${final ? "all fonts" : group + " fonts"}.` : "The crowd isn’t sold on it yet. You may be onto something.";
    } else crowd = n ? `Only ${n} ${n === 1 ? "vote" : "votes"} had been cast on it before you, so your picks moved it more than most.` : "Nobody had judged it before you: your picks are its first rating.";
    const say = el("p", "lf-say", won + " " + crowd);
    const open = el("a", "btn", "Open it on Found rizz ↗"); open.href = "./#fonts?font=" + encodeURIComponent(f.id);
    const share = btn("Share", false, async () => {
      const url = location.origin + location.pathname + "#stand", text = `${run.brief && !final ? "My pick for " + run.brief.text : "My last font standing"}: ${f.name}${maker ? " by " + maker : ""}. It beat ${beat} ${beat === 1 ? "font" : "fonts"}, blind. What’s yours?`;
      try { if (navigator.share && matchMedia("(hover:none)").matches) await navigator.share({ text, url }); else { await navigator.clipboard.writeText(text + " " + url); ctx.toast("Copied. Paste it anywhere."); } }
      catch (e) { if (e?.name !== "AbortError") ctx.toast("Couldn’t share from this browser."); }
    });
    const again = el("div", "row gnext"); again.append(btn("New run →", true, () => lfsStart(ctx, store.get("fdx-lfs-group", null))));
    const acts = el("div", "lf-btns"); acts.append(again, open, share);
    if (ctx.heartBtn) { const h = ctx.heartBtn(f.id, f.name); h.classList.add("lf-heart"); h.title = "Like " + f.name; acts.append(h); }
    // one quiet line of bookkeeping: were the votes counted, and how far the next champions' final is
    const fin = lfsFinalists(ctx), foot = el("div", "lf-foot"), saved = el("span", "mono gcount", "Saving your votes…");
    foot.append(saved);
    if (fin.length >= LFS_FINAL) { const b = el("button", "link", "Champions’ final: your last " + LFS_FINAL + " meet →"); b.type = "button"; b.onclick = () => lfsStart(ctx, null, fin); foot.append(b); }
    else foot.append(el("span", "mono gcount", `${LFS_FINAL - fin.length} more ${LFS_FINAL - fin.length === 1 ? "champion" : "champions"} for a champions’ final`));
    const rest = el("div", "lf-rest"); rest.append(id, say, acts, foot);
    end.append(fig, rest);
    const recap = el("section", "lf-outwrap"), rows = el("div", "lf-rows");
    rows.append(...[...run.out].reverse().map(o => lfsRow(ctx, o)));
    recap.append(el("h2", "lf-sec", "Knocked out"), rows);
    const figs = lfsFigures(ctx, run, f, final, n);
    app.replaceChildren(bar, end, figs, recap); toStage(bar);
    // the specimen starts where its card was and grows into place
    const to = fig.getBoundingClientRect();
    if (from?.width && to.width && !matchMedia("(prefers-reduced-motion:reduce)").matches && fig.animate) {
      fig.animate([{ transformOrigin: "0 0", transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width})` }, { transformOrigin: "0 0", transform: "none" }], { duration: 560, easing: EASE });
      rest.animate([{ opacity: 0 }, { opacity: 0, offset: .45 }, { opacity: 1 }], { duration: 620, easing: "ease-out" });
      for (const x of [figs, recap]) x.animate([{ opacity: 0 }, { opacity: 0, offset: .6 }, { opacity: 1 }], { duration: 760, easing: "ease-out" });
    }
    again.querySelector(".btn").focus({ preventScroll: true });
    onKeys(e => { if (!e.repeat && e.key === "Enter" && e.target === document.body) { e.preventDefault(); lfsStart(ctx, store.get("fdx-lfs-group", null)); } });
    await Promise.all(run.pending);
    saved.textContent = run.saved === run.step ? `All ${run.step} votes counted` : run.saved ? `${run.saved} of ${run.step} votes counted` : "These votes didn’t save";
    track("lfs_run_end", { lfs_kind: run.kind, lfs_group: run.group || "final", lfs_brief: run.brief?.id || "", lfs_champion: f.id, lfs_votes: run.saved });
  }

  return { stand: standLobby, blind: blindLobby, pair: pairLobby };
})();
