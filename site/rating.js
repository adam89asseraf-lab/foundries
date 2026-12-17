// Found rizz: the shared voting API and loading helpers for the head-to-head games (site/games.js).
// The SQL side is supabase/elo.sql.
//
//   Rizz.startRound(game, fontIds)                     → round id, or null when votes can't be saved
//   Rizz.openRound(game, fontIds)                      → { id, error }: the same, and why it failed ({ status, code, message })
//   Rizz.submitRound(roundId, pickId)                  → server answer ({ counted, match | pairings }) or null
//   Rizz.loadElo()                                     → Map font id → { elo_rating, matches_played } (cached)
//   Rizz.loadPairings()                                → rows of { headline_font_id, body_font_id, shown, votes }
//   Rizz.liveFont(font, [weights])                     → { family, weights } for a free font, loading its CSS
//   Rizz.fontsReady(fonts, [weights])                  → true once every font can draw, false if one failed (max ~6 s)
//   Rizz.imagesReady(urls)                             → resolves once the pictures are decoded (max ~6 s)
window.Rizz = (() => {
  const API = { url: "https://lulglxebjchreghaexjd.supabase.co", key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx1bGdseGViamNocmVnaGFleGpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU0MjMzNTgsImV4cCI6MjExMDk5OTM1OH0.G7g865fMppnvLe9khxq96f67obFMWCdNqHc8jmFX4w4" };
  const MIN_MS = 600;   // the server ignores answers sent sooner than this after a round starts
  const headers = (extra = {}) => ({ apikey: API.key, Authorization: "Bearer " + API.key, "Content-Type": "application/json", ...extra });
  // the anonymous session id: the same random id the other games and the hearts use
  const sessionId = (() => { let v = null; try { v = localStorage.getItem("fdx-voter"); if (!v) { v = crypto.randomUUID(); localStorage.setItem("fdx-voter", v); } } catch (e) { v = v || crypto.randomUUID(); } return v; })();

  async function rpc(name, body) {
    const r = await fetch(API.url + "/rest/v1/rpc/" + name, { method: "POST", headers: headers(), body: JSON.stringify(body) });
    if (!r.ok) { const e = new Error(name + " " + r.status); e.status = r.status; try { e.detail = await r.json(); } catch (x) {} throw e; }
    return r.status === 204 ? null : r.json();
  }
  async function getAll(path) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const r = await fetch(API.url + "/rest/v1/" + path, { headers: headers({ Range: `${from}-${from + 999}` }) });
      if (!r.ok) throw new Error(path + " " + r.status);
      const page = await r.json(); rows.push(...page);
      if (page.length < 1000) break;
    }
    return rows;
  }
  const safe = p => p.catch(() => null);

  /* ---------- voting ---------- */
  const startRound = (game, fontIds) => safe(rpc("start_round", { p_session: sessionId, p_game: game, p_fonts: fontIds }));
  // the same call, saying why it failed: message "unknown game", code "P0429" (too many rounds), or status 0 (no connection)
  const openRound = (game, fontIds) => rpc("start_round", { p_session: sessionId, p_game: game, p_fonts: fontIds })
    .then(id => ({ id, error: null }), e => ({ id: null, error: { status: e.status || 0, code: e.detail?.code || "", message: e.detail?.message || "" } }));
  async function submitRound(roundId, pick) {
    if (!roundId) return null;
    const res = await safe(rpc("submit_round", { p_session: sessionId, p_round: roundId, p_pick: pick }));
    const m = res?.counted && res.match;   // keep the cached ratings in step, for the next matchmaking
    if (m && elo) {
      elo.set(m.winner, { elo_rating: m.winner_elo, matches_played: (elo.get(m.winner)?.matches_played || 0) + 1 });
      elo.set(m.loser, { elo_rating: m.loser_elo, matches_played: (elo.get(m.loser)?.matches_played || 0) + 1 });
    }
    return res;
  }

  /* ---------- reading ---------- */
  let elo = null, eloReq = null;
  function loadElo() {
    if (elo) return Promise.resolve(elo);
    return eloReq || (eloReq = getAll("font_elo?select=font_id,elo_rating,matches_played")
      .then(rows => (elo = new Map(rows.map(r => [r.font_id, r])))).catch(() => (elo = new Map())));
  }
  const loadPairings = () => getAll("pairing_scores?select=headline_font_id,body_font_id,shown,votes").catch(() => []);

  /* ---------- free fonts drawn live, and pictures ---------- */
  // Only free fonts can draw live text: Google Fonts and Fontshare serve their CSS publicly.
  // Paid foundry fonts exist on this site as specimen pictures only.
  const cssLoads = new Map();
  const nearest = (f, target) => (f.gf?.weights?.length ? f.gf.weights : [400]).reduce((a, b) => Math.abs(b - target) < Math.abs(a - target) ? b : a);
  function cssHref(f, ws) {
    const g = f.gf; ws = [...new Set(ws)].sort((a, b) => a - b);
    return g.provider === "fontshare"
      ? `https://api.fontshare.com/v2/css?f[]=${encodeURIComponent(g.slug)}@${ws.join(",")}&display=swap`
      : `https://fonts.googleapis.com/css2?family=${encodeURIComponent(g.family).replace(/%20/g, "+")}:wght@${ws.join(";")}&display=swap`;
  }
  function loadCss(href) {
    if (!cssLoads.has(href)) cssLoads.set(href, new Promise(res => {
      const l = Object.assign(document.createElement("link"), { rel: "stylesheet", href });
      l.onload = () => res(true); l.onerror = () => res(false); document.head.append(l);
    }));
    return cssLoads.get(href);
  }
  function liveFont(f, targets = [400]) {
    const weights = targets.map(t => nearest(f, t)); loadCss(cssHref(f, weights));
    return { family: `"${f.gf.family}"`, weights };
  }
  const timeout = (ms, v) => new Promise(r => setTimeout(() => r(v), ms));
  // waits until each font can draw, so a slow font is never judged in a stand-in font
  async function fontsReady(fonts, targets = [400]) {
    const one = async (f, ws) => {
      if (!(await loadCss(cssHref(f, ws)))) return false;
      await Promise.all(ws.map(w => document.fonts.load(`${w} 24px "${f.gf.family}"`, "Aa").catch(() => [])));
      return ws.every(w => document.fonts.check(`${w} 24px "${f.gf.family}"`, "Aa"));
    };
    const all = Promise.all(fonts.map(x => Array.isArray(x) ? one(x[0], x[1].map(t => nearest(x[0], t))) : one(x, targets.map(t => nearest(x, t)))))
      .then(ok => ok.every(Boolean) && document.fonts.ready.then(() => true));
    return Promise.race([all, timeout(6000, false)]);
  }
  function imagesReady(urls) {
    const one = u => new Promise(res => { const i = new Image(); i.src = u; (i.decode ? i.decode() : new Promise((a, b) => { i.onload = a; i.onerror = b; })).then(() => res(true), () => res(false)); });
    return Promise.race([Promise.all(urls.map(one)), timeout(6000, [])]);
  }

  return { API, MIN_MS, sessionId, startRound, openRound, submitRound, loadElo, loadPairings, nearest, liveFont, fontsReady, imagesReady };
})();
