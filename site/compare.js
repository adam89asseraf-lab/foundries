// The Compare window's two extra modes, loaded by index.html the first time Compare opens:
//   Overlay  – one font laid over another in two colours, letter on letter
//   Knockout – the shortlist faces off two at a time; the font you keep stays in its place
// index.html owns the shortlist and passes in the helpers used here (see `api` in openCompare). Nothing is sent anywhere.
window.fdxCompareModes = api => {
  const { box, el, shotUrl, onFail, nameOf, metaOf, openMode } = api;
  const HEAD = "Quirky swamp tigers"; // the headline of every Latin specimen (SAMPLE in crawler/uniform.mjs)
  const CHARS = [...HEAD.replace(/ /g, "")], WORDS = HEAD.split(" ").map(w => w.length);
  const COL = [[43, 54, 232], [255, 90, 31]]; // blue and orange, apart for colour-blind eyes too; near black where they overlap
  const btn = (cls, text, fn) => { const b = el("button", cls, text); b.type = "button"; if (fn) b.onclick = fn; return b; };
  const svg = (d, cls) => { const s = el("span", "cico" + (cls ? " " + cls : "")); s.setAttribute("aria-hidden", "true"); s.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="${d}"/></svg>`; return s; };
  const ICON = { swap: "M2.5 5.5h10M10 2.5l3 3-3 3M13.5 10.5h-10M6 7.5l-3 3 3 3", left: "M13 8H3.5M7 4L3 8l4 4", right: "M3 8h9.5M9 4l4 4-4 4" };
  const live = el("div", "cmpsr"); live.setAttribute("aria-live", "polite");
  let fonts = [], mode = null, key = "";

  /* ---------- reading the letters out of a specimen picture ---------- */
  // Every uniform specimen shows the same headline, so its letters can be cut out and laid on another font's. The letters
  // are the picture's separate ink shapes; where a font joins its letters (scripts, some displays) the count is off, and
  // the pair is shown with its natural spacing instead.
  const cuts = new Map(); // picture URL → promise of what readSpecimen returns
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  function specimen(f){
    const url = shotUrl(f, true);
    if (!cuts.has(url)) { const p = new Promise((ok, no) => { const im = new Image(); im.onload = () => { try { ok(readSpecimen(im)); } catch(e) { no(e); } }; im.onerror = no; im.src = url; });
      cuts.set(url, p); p.catch(() => cuts.delete(url)); }
    return cuts.get(url);
  }
  function readSpecimen(im){
    const W = im.naturalWidth, H = im.naturalHeight, c = canvas(W, H), x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(im, 0, 0); const px = x.getImageData(0, 0, W, H).data, a = new Uint8ClampedArray(W * H);
    const grey = i => (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3, bg = grey(2 * W + 2);
    let far = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(grey(i) - bg); a[i] = d; if (d > far) far = d; }
    if (far < 60) throw new Error("empty specimen");
    for (let i = 0; i < a.length; i++) a[i] = a[i] * 255 / far;
    const T = 98, rows = new Uint32Array(H); for (let y = 0, i = 0; y < H; y++) for (let k = 0; k < W; k++, i++) if (a[i] > T) rows[y]++;
    let top = rows.findIndex(n => n > 0), end = top + Math.round(H * 60 / 640); while (end < H && rows[end]) end++;
    const shapes = findShapes(a, W, top, end, T), boxes = joinDots(shapes.boxes);
    const sp = { a, W, top, end, label: shapes.label };
    const all = boxes.length ? { x0: Math.min(...boxes.map(b => b.x0)), x1: Math.max(...boxes.map(b => b.x1)) } : { x0: 0, x1: W };
    sp.x0 = all.x0; sp.x1 = all.x1;
    if (lettersFit(boxes)) {
      sp.letters = boxes; const w = boxes[CHARS.indexOf("w")], k = boxes[CHARS.indexOf("k")];
      sp.base = w.y1; sp.xh = w.y1 - w.y0; sp.tall = w.y1 - k.y0;
    } else Object.assign(sp, linesFromRows(rows, top, end));
    return sp;
  }
  function findShapes(a, W, top, end, T){ // connected ink, by runs along each row
    const label = new Int32Array(W * (end - top)).fill(-1), up = [], box = []; let prev = [];
    const find = i => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
    for (let y = top; y < end; y++) { const cur = [];
      for (let k = 0; k < W; k++) { if (a[y * W + k] <= T) continue;
        const s = k; while (k < W && a[y * W + k] > T) k++;
        let l = -1; for (const r of prev) if (r[0] <= k && r[1] >= s) { const o = find(r[2]); if (l < 0) l = o; else if (o !== l) { up[o] = l; const b = box[l], c = box[o]; b.x0 = Math.min(b.x0, c.x0); b.y0 = Math.min(b.y0, c.y0); b.x1 = Math.max(b.x1, c.x1); b.y1 = Math.max(b.y1, c.y1); b.n += c.n; } }
        if (l < 0) { l = up.length; up.push(l); box.push({ x0: s, y0: y, x1: k, y1: y + 1, n: 0 }); }
        const b = box[l]; b.x0 = Math.min(b.x0, s); b.x1 = Math.max(b.x1, k); b.y1 = y + 1; b.n += k - s;
        label.fill(l, (y - top) * W + s, (y - top) * W + k); cur.push([s, k, l]); }
      prev = cur; }
    for (let i = 0; i < label.length; i++) if (label[i] >= 0) label[i] = find(label[i]);
    return { label, boxes: box.map((b, i) => ({ ...b, ids: [i] })).filter((b, i) => up[i] === i && b.n > 12) };
  }
  function joinDots(list){ // the dot of an i belongs to its stem: shapes that mostly share the same columns are one letter
    const out = []; list.sort((p, q) => p.x0 - q.x0);
    for (const b of list) { const o = out.find(o => Math.min(o.x1, b.x1) - Math.max(o.x0, b.x0) > .5 * Math.min(o.x1 - o.x0, b.x1 - b.x0));
      if (o) { o.x0 = Math.min(o.x0, b.x0); o.y0 = Math.min(o.y0, b.y0); o.x1 = Math.max(o.x1, b.x1); o.y1 = Math.max(o.y1, b.y1); o.ids.push(...b.ids); } else out.push({ ...b }); }
    return out.sort((p, q) => p.x0 - q.x0);
  }
  function lettersFit(b){ // the right number of letters, and the two word spaces where they should be (a split and a join can cancel out)
    if (b.length !== CHARS.length) return false;
    const gaps = b.slice(1).map((q, i) => [q.x0 - b[i].x1, i + 1]).sort((p, q) => q[0] - p[0]).slice(0, 2).map(g => g[1]).sort((p, q) => p - q);
    return gaps[0] === WORDS[0] && gaps[1] === WORDS[0] + WORDS[1];
  }
  function linesFromRows(rows, top, end){ // joined letters: the baseline is where the ink drops off fastest, the x-height where it sets in
    const s = y => { let n = 0; for (let k = y; k < y + 4; k++) n += rows[k] || 0; return n; }, h = end - top;
    let base = end, low = 0, mean = top, high = 0;
    for (let y = top + Math.round(h * .45); y < end; y++) { const d = s(y - 4) - s(y); if (d > low) { low = d; base = y; } }
    for (let y = top + 2; y < base - h * .2; y++) { const d = s(y) - s(y - 4); if (d > high) { high = d; mean = y; } }
    return { base, xh: Math.max(8, base - mean) };
  }
  // one letter (or, with i = -1, the whole headline) in a colour at a size; edges are sharpened again after enlarging
  const inks = new Map();
  function ink(sp, i, scale, col){
    const id = i + "|" + scale.toFixed(3) + "|" + col; let m = inks.get(sp); if (!m) inks.set(sp, m = new Map()); if (m.has(id)) return m.get(id);
    const M = 2, b = i < 0 ? { x0: sp.x0, x1: sp.x1, y0: sp.top, y1: sp.end } : sp.letters[i];
    const x0 = Math.max(0, b.x0 - M), y0 = Math.max(0, b.y0 - M), w = Math.min(sp.W, b.x1 + M) - x0, h = b.y1 + M - y0;
    const c = canvas(w, h), x = c.getContext("2d"), d = x.createImageData(w, h), own = i < 0 ? null : new Set(b.ids);
    for (let y = 0, o = 3; y < h; y++) for (let k = 0; k < w; k++, o += 4) { const v = sp.a[(y0 + y) * sp.W + x0 + k]; if (!v) continue;
      if (own) { let mine = false, other = false; // leave out the bits of a neighbour that reach into this letter's box
        for (let q = -M; q <= M && !mine; q++) { const yy = y0 + y + q - sp.top; if (yy < 0 || yy >= sp.end - sp.top) continue; for (let r = -M; r <= M; r++) { const xx = x0 + k + r; if (xx < 0 || xx >= sp.W) continue; const l = sp.label[yy * sp.W + xx]; if (l >= 0) { if (own.has(l)) { mine = true; break; } other = true; } } }
        if (other && !mine) continue; }
      d.data[o] = v; }
    x.putImageData(d, 0, 0);
    const out = canvas(w * scale, h * scale), t = out.getContext("2d", { willReadFrequently: true }); t.imageSmoothingEnabled = true; t.imageSmoothingQuality = "high"; t.drawImage(c, 0, 0, out.width, out.height);
    const e = t.getImageData(0, 0, out.width, out.height), p = e.data, k = Math.min(6, Math.max(1, scale)), [r, g, bl] = COL[col];
    for (let q = 0; q < p.length; q += 4) { const v = p[q + 3]; p[q] = r; p[q + 1] = g; p[q + 2] = bl; if (v) p[q + 3] = Math.max(0, Math.min(255, (v - 127.5) * k + 127.5)); }
    t.putImageData(e, 0, 0);
    if (m.size > 200) m.clear();
    const res = { c: out, dx: (x0 - b.x0) * scale, dy: (y0 - sp.base) * scale }; m.set(id, res); return res;
  }

  /* ---------- Overlay ---------- */
  const canOverlay = f => !!f.shotId && f.shot === "uniform" && f.uniformScript === "latin";
  const ov = { a: null, b: null, mix: 50, lined: true, letter: -1 };
  let paint = null, job = 0, resize = null;
  function showOverlay(){
    const ok = fonts.filter(canOverlay);
    if (ok.length < 2) { box.replaceChildren(el("p", "ovmsg", "Overlay needs two fonts with a matching English specimen. Add another font to your shortlist."), strip(f => [canOverlay(f) ? "Ready" : "No matching picture", null, true])); return; }
    const has = id => ok.some(f => f.id === id);
    if (!has(ov.a)) ov.a = ok.find(f => f.id !== ov.b).id;
    if (!has(ov.b) || ov.b === ov.a) ov.b = ok.find(f => f.id !== ov.a).id;
    const A = fonts.find(f => f.id === ov.a), B = fonts.find(f => f.id === ov.b);

    const bar = el("div", "ovbar"), fade = el("div", "ovfade");
    const name = (f, side, to) => { const b = btn("ovname " + side, null, () => setMix(to)); b.append(el("i"), el("span", "", nameOf(f))); b.title = "Show only " + nameOf(f); return b; };
    const na = name(A, "one", 0), nb = name(B, "two", 100);
    const range = el("input"); Object.assign(range, { type: "range", min: 0, max: 100, value: ov.mix }); range.setAttribute("aria-label", `Fade between ${nameOf(A)} and ${nameOf(B)}`);
    const track = el("div", "ovtrack"); track.append(range); fade.append(na, track, nb);
    const swap = btn("ovswap", null, () => { [ov.a, ov.b] = [ov.b, ov.a]; ov.mix = 100 - ov.mix; showOverlay(); box.querySelector(".ovswap").focus(); }); swap.title = "Swap the two colors"; swap.setAttribute("aria-label", swap.title); swap.append(svg(ICON.swap));
    const left = el("div", "ovleft"); left.append(fade, swap);
    const seg = el("div", "cmpseg ovspace"); seg.setAttribute("role", "group"); seg.setAttribute("aria-label", "How the letters are lined up");
    const s1 = btn("", "Letters lined up", () => setLined(true)), s2 = btn("", "Natural spacing", () => setLined(false)); seg.append(s1, s2);
    bar.append(left, seg);
    const why = el("p", "ovwhy"); why.hidden = true;
    const stage = el("div", "ovstage"), cv = document.createElement("canvas"), tip = btn("linkbtn ovtip", "Tap a letter to enlarge it", () => setLetter(CHARS.indexOf("g"))), row = el("div", "ovletters"); cv.setAttribute("role", "img"); stage.append(cv, tip, row, el("div", "ovbusy", "Reading the letters…"));
    const facts = el("div", "ovfacts");
    box.replaceChildren(bar, why, stage, facts, strip(f => f.id === ov.a ? ["Blue", "one"] : f.id === ov.b ? ["Orange", "two"] : canOverlay(f) ? ["Lay on top"] : ["No matching picture", null, true],
      f => { if (f.id === ov.a || f.id === ov.b) return; ov.b = f.id; showOverlay(); }, ok.length > 2 ? "Blue stays put. Tap another font to lay it on top in orange." : null), live);

    const say = () => range.setAttribute("aria-valuetext", ov.mix === 50 ? "Both fonts" : ov.mix === 0 ? "Only " + nameOf(A) : ov.mix === 100 ? "Only " + nameOf(B) : `Toward ${nameOf(ov.mix < 50 ? A : B)}`);
    function setMix(v){ ov.mix = v; range.value = v; na.classList.toggle("dim", v === 100); nb.classList.toggle("dim", v === 0); say(); if (paint) paint(); }
    range.oninput = () => { const v = +range.value; setMix(!range.dataset.keys && Math.abs(v - 50) <= 4 ? 50 : v); }; // the handle settles in the middle when dragged near it
    range.onkeydown = () => { range.dataset.keys = "1"; }; range.onpointerdown = () => { delete range.dataset.keys; }; range.ondblclick = () => setMix(50);
    setMix(ov.mix);

    const my = ++job; paint = null;
    Promise.all([specimen(A), specimen(B)]).then(([sa, sb]) => { if (my !== job || mode !== "overlay") return; stage.classList.add("ready"); draw(sa, sb); },
      () => { if (my !== job) return; stage.classList.add("ready"); stage.replaceChildren(el("p", "ovmsg", "One of these pictures didn't load. Try again in a moment.")); });

    let S = null, layers = null, spots = [];
    const setLined = v => { ov.lined = v; if (S) layout(); };
    const setLetter = i => { ov.letter = i; if (S) layout(); const f = row.querySelector(i < 0 ? "button" : '[aria-pressed="true"]'); if (f && i >= 0) f.focus({ preventScroll: true }); else if (i < 0) tip.focus({ preventScroll: true }); };
    function draw(sa, sb){
      S = [sa, sb]; const split = !!(sa.letters && sb.letters);
      if (!split) { s1.disabled = true; why.hidden = false; const f = !sa.letters && !sb.letters ? "both fonts' letters" : nameOf(sa.letters ? B : A) + "'s letters"; why.textContent = `Letters can't be lined up for this pair, because ${f} couldn't be told apart in the picture.`; }
      row.append(btn("ovall", "Whole line", () => setLetter(-1)));
      const seen = new Set(); CHARS.forEach((ch, i) => { if (seen.has(ch)) return; seen.add(ch); const b = btn("", ch, () => setLetter(i)); b.dataset.i = i; b.setAttribute("aria-label", "Letter " + ch); row.append(b); });
      facts.replaceChildren(...measures(sa, sb)); layout();
    }
    function measures(sa, sb){
      const diff = (r, less, more, same) => { const p = Math.round(Math.abs(1 - r) * 100); return p < 2 ? same : `about ${p}% ${r < 1 ? less : more}`; };
      const one = (text, r) => { const d = el("div", "ovfact"), m = Math.max(1, r); d.append(el("p", "", text)); for (const [c, v] of [["one", 1 / m], ["two", r / m]]) { const b = el("i", c); b.style.width = (v * 100).toFixed(1) + "%"; d.append(b); } return d; };
      const w = ((sb.x1 - sb.x0) / sb.xh) / ((sa.x1 - sa.x0) / sa.xh), out = [one(`${nameOf(B)} sets ${diff(w, "shorter", "longer", "to the same length")} at the same x\u2060-\u2060height`, w)];
      if (sa.tall && sb.tall) { const t = (sb.tall / sb.xh) / (sa.tall / sa.xh); out.push(one(`Its tall letters, like k, are ${diff(t, "shorter", "taller", "the same height")}`, t)); }
      return out;
    }
    // where everything goes, in CSS pixels, then the two colour layers; the slider only mixes the finished layers again
    function layout(){
      const split = !!(S[0].letters && S[1].letters), lined = split && ov.lined, W = stage.clientWidth, narrow = W < 640, dpr = Math.min(3, window.devicePixelRatio || 1), zoom = split && ov.letter >= 0;
      if (!W) return;
      s1.setAttribute("aria-pressed", lined); s2.setAttribute("aria-pressed", !lined);
      stage.classList.toggle("big", zoom); tip.hidden = !split || zoom; row.hidden = !zoom;
      row.querySelectorAll("[data-i]").forEach(b => b.setAttribute("aria-pressed", CHARS[+b.dataset.i] === CHARS[ov.letter]));
      const padL = narrow ? 24 : 112, padR = narrow ? 24 : 72, put = [[], []], guides = []; let H, X; spots = [];
      if (zoom) {
        const i = ov.letter, bs = S.map(s => s.letters[i]), up = Math.max(...bs.map((b, n) => (S[n].base - b.y0) / S[n].xh)), down = Math.max(.1, ...bs.map((b, n) => (b.y1 - S[n].base) / S[n].xh)), wide = Math.max(...bs.map((b, n) => (b.x1 - b.x0) / S[n].xh));
        X = Math.min(narrow ? 144 : 200, (narrow ? 224 : 320) / (up + down), (narrow ? W - 48 : W / 3 - 48) / wide); H = Math.round(((up + down) * X + 80) / 8) * 8; const base = 40 + up * X;
        const at = (n, cx) => { const s = X / S[n].xh; put[n].push({ i, s, x: cx - (bs[n].x1 - bs[n].x0) * s / 2, y: base }); };
        at(0, W / 2); at(1, W / 2); if (!narrow) { at(0, W / 6); at(1, W * 5 / 6); }
        guides.push([base, "Baseline"], [base - X, "x-height"]);
      } else {
        const lines = !split ? [[0, 0]] : narrow ? [[0, 6], [6, 11], [11, 17]] : [[0, 11], [11, 17]];
        const from = (n, l) => split ? S[n].letters[l[0]].x0 : S[n].x0, to = (n, l) => split ? S[n].letters[l[1] - 1].x1 : S[n].x1;
        const room = Math.max(...lines.flatMap(l => (lined ? [0] : [0, 1]).map(n => (to(n, l) - from(n, l)) / S[n].xh)));
        X = Math.min(narrow ? 64 : 96, (W - padL - padR) / room);
        const up = Math.max(...S.map(s => (s.base - s.top) / s.xh)), pitch = Math.round(X * 2.1 / 8) * 8, first = 40 + up * X, down = Math.max(...S.map(s => (s.end - s.base) / s.xh));
        H = Math.round((first + pitch * (lines.length - 1) + down * X + 40) / 8) * 8;
        lines.forEach((l, k) => { const base = Math.round(first + pitch * k); guides.push([base, "Baseline"], [base - X, "x-height"]);
          for (const n of [0, 1]) { const s = X / S[n].xh; if (!split) { put[n].push({ i: -1, s, x: padL, y: base }); continue; }
            for (let i = l[0]; i < l[1]; i++) { const b = S[n].letters[i]; let x = padL + (b.x0 - from(n, l)) * s;
              if (lined && n) { const a = S[0].letters[i], sa = X / S[0].xh; x = padL + ((a.x0 + a.x1) / 2 - from(0, l)) * sa - (b.x1 - b.x0) * s / 2; } // each second-font letter is centred on its twin
              put[n].push({ i, s, x, y: base }); if (!n || !lined) spots.push([i, x, base - X * 1.6, x + (b.x1 - b.x0) * s, base + X * .6]); } } });
      }
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + "px"; cv.style.cursor = zoom || !split ? "" : "zoom-in";
      layers = put.map((list, n) => { const c = canvas(cv.width, cv.height), x = c.getContext("2d"); for (const p of list) { const g = ink(S[n], p.i, p.s * dpr, n); x.drawImage(g.c, Math.round(p.x * dpr + g.dx), Math.round(p.y * dpr + g.dy)); } return c; });
      const lone = zoom && !narrow; // the letters on their own at both sides don't fade
      paint = () => { const x = cv.getContext("2d"), v = ov.mix / 100, al = [v <= .5 ? 1 : (1 - v) * 2, v >= .5 ? 1 : v * 2];
        x.globalCompositeOperation = "source-over"; x.globalAlpha = 1; x.fillStyle = "#fff"; x.fillRect(0, 0, cv.width, cv.height);
        x.fillStyle = "#cfcfcb"; for (const [y] of guides) x.fillRect(0, Math.round(y * dpr), cv.width, Math.max(1, Math.round(dpr)));
        if (!narrow) { x.fillStyle = "#6b6b72"; x.font = `400 ${11 * dpr}px "IBM Plex Mono", monospace`; x.textBaseline = "alphabetic"; for (const [y, t] of guides) x.fillText(t.toUpperCase(), 16 * dpr, (y - 8) * dpr); }
        x.globalCompositeOperation = "multiply";
        layers.forEach((c, n) => { const part = (x0, x1, alpha) => { x.globalAlpha = alpha; const a = Math.round(x0), w = Math.round(x1) - a; if (alpha > 0) x.drawImage(c, a, 0, w, c.height, a, 0, w, c.height); }, w = cv.width;
          if (lone) { part(0, w / 3, 1); part(w / 3, w * 2 / 3, al[n]); part(w * 2 / 3, w, 1); } else part(0, w, al[n]); });
        x.globalAlpha = 1; x.globalCompositeOperation = "source-over";
        cv.setAttribute("aria-label", zoom ? `The letter ${CHARS[ov.letter]} in ${nameOf(A)} and ${nameOf(B)}` : `“${HEAD}” in ${nameOf(A)}, blue, and ${nameOf(B)}, orange, laid over each other`); };
      paint();
    }
    cv.onclick = e => { if (ov.letter >= 0 || !spots.length) return; const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const hit = spots.filter(s => y >= s[2] && y <= s[4]).map(s => [Math.max(s[1] - x, x - s[3], 0), s[0]]).sort((p, q) => p[0] - q[0])[0]; if (hit && hit[0] < 16) setLetter(hit[1]); };
    if (resize) resize.disconnect(); let was = stage.clientWidth;
    resize = new ResizeObserver(() => { if (stage.clientWidth !== was) { was = stage.clientWidth; if (S) layout(); } }); resize.observe(stage);
    back = () => { if (ov.letter < 0) return false; setLetter(-1); return true; };
  }
  let back = () => false;

  // the shortlist along the bottom of both modes; state(f) → [label, colour class, disabled]
  function strip(state, pick, note, title = nameOf){
    const wrap = el("section", "cmpstrip"), h = el("div", "cmpstriphead"), ul = el("div", "cmpstriplist"); h.append(el("h3", "", "Your shortlist")); if (note) h.append(el("p", "", note)); wrap.append(h, ul);
    for (const f of fonts) { const [lab, cls, off] = state(f), it = pick ? btn("cmpitem") : el("div", "cmpitem"); if (cls) it.classList.add(cls); if (off) { it.classList.add("off"); if (pick) it.disabled = true; } if (pick) { it.onclick = () => pick(f); it.setAttribute("aria-pressed", cls === "one" || cls === "two"); }
      const p = el("span", "cmpitempic"), sp = f.shot === "uniform" && api.pic(f).shotId; if (sp) { const im = el("img"); im.alt = ""; im.src = shotUrl(api.pic(f)); onFail(im, () => el("span", "nm", "Aa")); p.append(im); if (api.pic(f).uniformScript === "hebrew") p.classList.add("rtl"); } else p.append(el("span", "nm", "Aa"));
      const t = el("span", "cmpitemtext"), nm = el("span", "cmpitemname", title(f)); nm.dir = "auto"; t.append(nm, el("span", "cmpitemstate", lab)); it.append(p, t); ul.append(it); }
    return wrap;
  }

  /* ---------- Knockout ---------- */
  const KEEP_PRIVATE = "Your picks stay on this device and don't count in the public rankings.";
  let ko = null, hide = false;
  const startKo = () => { ko = { pair: [fonts[0].id, fonts[1].id], next: 2, out: [], undo: [] }; };
  const byId = id => fonts.find(f => f.id === id);
  const koName = f => hide && ko && !koDone() ? "Font " + (fonts.indexOf(f) + 1) : nameOf(f);
  const koDone = () => ko.out.length >= fonts.length - 1;
  function keep(side){
    if (!ko || koDone()) return;
    const lost = ko.pair[1 - side], stays = ko.pair[side]; ko.undo.push({ pair: [...ko.pair], next: ko.next, out: [...ko.out] });
    ko.out.push({ id: lost, to: stays }); const came = ko.next < fonts.length ? fonts[ko.next++].id : null; ko.pair[1 - side] = came;
    showKo(came ? 1 - side : -1);
    if (koDone()) { live.textContent = nameOf(byId(stays)) + " stays."; const h = box.querySelector(".kowin h3"); if (h) h.focus(); }
    else { live.textContent = `${koName(byId(came))} is next.`; const b = box.querySelectorAll(".kokeep")[side]; if (b) b.focus({ preventScroll: true }); }
  }
  function specimenPic(font, alt){ const f = api.pic(font), sh = el("span", "kopic"); if (!f.shotId) { sh.append(el("span", "fallback", hide && !koDone() ? "No picture" : nameOf(font))); return sh; }
    const im = el("img"); im.src = shotUrl(f, true); im.alt = alt; onFail(im, () => el("span", "fallback", hide && !koDone() ? "No picture" : nameOf(font))); sh.append(im); return sh; }
  const siteLink = (f, cls) => { const a = el("a", cls, "Open site"); a.href = f.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.dataset.clk = f.id; a.setAttribute("aria-label", "Open the site of " + nameOf(f)); return a; };
  function showKo(fresh = -1){
    if (!ko) startKo(); back = () => false;
    if (koDone()) return showWinner();
    const n = ko.out.length + 1, total = fonts.length - 1, head = el("div", "kohead"), prog = el("div", "koprog"), pips = el("span", "kopips"); pips.setAttribute("aria-hidden", "true");
    for (let i = 1; i <= total; i++) pips.append(el("i", i < n ? "on" : i === n ? "now" : "")); prog.append(pips, el("span", "", `Pick ${n} of ${total}`));
    const lab = el("label", "kohide"), cb = el("input"); cb.type = "checkbox"; cb.checked = hide; cb.onchange = () => { hide = cb.checked; showKo(); box.querySelector(".kohide input").focus(); }; lab.append(cb, "Hide names");
    const undo = btn("btn", "Undo", undoKo); undo.disabled = !ko.undo.length;
    head.append(el("h3", "", "Which one stays?"), prog, lab, undo);
    const pair = el("div", "kopair"), stands = ko.out.length ? ko.out.at(-1).to : null;
    ko.pair.forEach((id, side) => { const f = byId(id), c = el("article", "kocard" + (side === fresh ? " fresh" : "")), hit = btn("kohit", null, () => keep(side)); hit.tabIndex = -1; hit.setAttribute("aria-hidden", "true"); hit.append(specimenPic(f, ""));
      const foot = el("div", "kofoot"), who = el("div", "kowho"), nm = el("h4", "", koName(f)); nm.dir = "auto"; who.append(nm, el("p", "", [stands ? (id === stands ? "Standing" : "Challenger") : "", hide ? "" : metaOf(f)].filter(Boolean).join(", ")));
      const k = btn("kokeep", null, () => keep(side)); k.setAttribute("aria-label", "Keep " + koName(f)); k.setAttribute("aria-keyshortcuts", side ? "ArrowRight" : "ArrowLeft"); k.append(...(side ? ["Keep this one", svg(ICON.right)] : [svg(ICON.left), "Keep this one"]));
      foot.append(who, k); c.append(hit, foot); pair.append(c); });
    const lost = new Set(ko.out.map(o => o.id));
    box.replaceChildren(head, pair, strip(f => lost.has(f.id) ? ["Went out", null, true] : f.id === stands ? ["Standing", "in"] : ko.pair.includes(f.id) ? [stands ? "Challenger" : "Now", "in"] : ["Up next"], null, KEEP_PRIVATE, koName), live);
  }
  function undoKo(){ const s = ko && ko.undo.pop(); if (!s) return; Object.assign(ko, s); showKo(); const u = box.querySelector(".kohead .btn"); (u && !u.disabled ? u : box.querySelector(".kokeep")).focus({ preventScroll: true }); }
  function showWinner(){
    const w = byId(ko.out.at(-1).to), beat = ko.out.filter(o => o.to === w.id).map(o => byId(o.id)), top = el("div", "kowin"), side = el("div", "kowinside"), say = el("div");
    const names = beat.map(nameOf), list = names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0];
    const h = el("h3", "", nameOf(w) + " stays."); h.tabIndex = -1; h.dir = "auto"; say.append(h, el("p", "kometa", metaOf(w)), el("p", "", `It beat ${list}.`));
    const acts = el("div", "kobtns"), rival = canOverlay(w) ? [...beat].reverse().find(canOverlay) : null; acts.append(siteLink(w, "kobtn main"));
    if (rival) acts.append(btn("kobtn", "Overlay it with " + nameOf(rival), () => { ov.a = w.id; ov.b = rival.id; ov.mix = 50; ov.letter = -1; openMode("overlay"); }));
    acts.append(btn("kobtn", "Run it again", () => { startKo(); showKo(); box.querySelector(".kokeep").focus({ preventScroll: true }); }), btn("linkbtn", "Undo the last pick", undoKo));
    side.append(say, acts); top.append(specimenPic(w, "Specimen of " + nameOf(w)), side);
    const gone = el("section", "kogone"); gone.append(el("h3", "", "Went out"));
    ko.out.forEach((o, i) => { const f = byId(o.id), r = el("div", "korow"), t = el("div"), nm = el("p", "", nameOf(f)); nm.dir = "auto"; t.append(nm, el("p", "kometa", `Pick ${i + 1}, against ${nameOf(byId(o.to))}`)); r.append(specimenPic(f, ""), t, siteLink(f, "btn")); gone.insertBefore(r, gone.children[1] || null); });
    box.replaceChildren(top, gone, el("p", "konote", KEEP_PRIVATE), live);
  }

  return {
    // called on every refresh of the Compare window; only redraws when the mode or the shortlist really changed
    show(m, list){ const k = list.map(f => f.id).join("\n"), same = k === key; if (same && m === mode) { fonts = list; return; }
      fonts = list; if (!same) { key = k; ko = null; ov.letter = -1; } mode = m; live.textContent = ""; back = () => false; paint = null; job++;
      if (m === "overlay") showOverlay(); else showKo(); },
    hide(){ mode = null; job++; paint = null; if (resize) resize.disconnect(); box.replaceChildren(); },
    escape: () => mode === "overlay" && back(),
    key(e){ if (mode !== "knockout" || !ko || koDone() || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return; if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); keep(e.key === "ArrowLeft" ? 0 : 1); } },
    _read: readSpecimen
  };
};
