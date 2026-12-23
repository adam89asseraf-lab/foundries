// Cookie banner: Google Analytics (through Google Tag Manager) runs only after the visitor says yes.
// The choice is kept in localStorage ("fdx-consent") for 12 months, then we ask again.
// The head of each page reads it first (window.fdxConsent) and loads GTM straight away when it says "granted".
// Everything else the site stores (anonymous voter id, compare tray, settings) stays on the device and is needed for the site to work.
(() => {
  const KEY = "fdx-consent";
  const css = `
.ck-bar{position:fixed;left:16px;right:16px;bottom:16px;z-index:9999;max-width:640px;margin:0 auto;display:flex;align-items:stretch;
  background:var(--tile,#f7f7f5);color:var(--ink,#121214);border:1px solid var(--ink,#121214);box-shadow:0 8px 32px rgba(0,0,0,.18);
  font:14px/24px var(--body,"Instrument Sans","Helvetica Neue",Arial,sans-serif)}
.ck-bar p{margin:0;flex:1;padding:16px 16px;align-self:center}
.ck-bar .ck-btns{display:flex;flex:none}
.ck-bar button{min-width:112px;border:0;border-left:1px solid var(--ink,#121214);border-radius:0;background:transparent;color:inherit;padding:0 24px;font:600 14px/16px var(--body,"Instrument Sans",Arial,sans-serif);cursor:pointer;white-space:nowrap}
.ck-bar button:hover{background:var(--ink,#121214);color:var(--paper,#ededea)}
.ck-bar button:focus-visible{outline:2px solid var(--accent,#2b36e8);outline-offset:-4px}
.ck-foot button:focus-visible{outline:2px solid var(--accent,#2b36e8);outline-offset:2px}
.ck-foot{text-align:center;padding:24px 16px 32px}
.ck-foot button{background:none;border:0;padding:0;color:var(--muted,#6b6b72);font:12px/16px var(--mono,"DM Mono",ui-monospace,Menlo,monospace);text-transform:uppercase;letter-spacing:.04em;cursor:pointer;text-decoration:underline;text-underline-offset:4px}
.ck-foot button:hover{color:var(--ink,#121214)}
@media (max-width:600px){.ck-bar{left:8px;right:8px;bottom:8px;flex-direction:column}.ck-bar p{padding:16px}.ck-bar .ck-btns{border-top:1px solid var(--ink,#121214)}.ck-bar .ck-btns button{flex:1;height:48px}.ck-bar .ck-btns button:first-child{border-left:0}}`;
  const style = document.createElement("style"); style.textContent = css; document.head.appendChild(style);

  const save = v => { try { localStorage.setItem(KEY, JSON.stringify({ v, t: Date.now() })); } catch (e) {} };
  // Google Analytics cookies: _ga and _ga_<id>, on the bare host and on the parent domain
  const clearGa = () => {
    const host = location.hostname, parent = host.replace(/^www\./, "");
    for (const c of document.cookie.split(";")) {
      const name = c.split("=")[0].trim();
      if (!/^_ga(_|$)|^_gid$|^_gat/.test(name)) continue;
      for (const d of ["", host, "." + parent]) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${d ? "; domain=" + d : ""}`;
    }
  };

  let bar = null;
  const close = () => { if (bar) { bar.remove(); bar = null; } };
  const show = () => {
    if (bar) return;
    bar = document.createElement("div");
    bar.className = "ck-bar"; bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "Cookie choice");
    bar.innerHTML = `<p>Can we use Google Analytics cookies to count visits and see which fonts people like? Nothing is shared for ads.</p>
      <div class="ck-btns"><button type="button" data-v="denied">No thanks</button><button type="button" data-v="granted">Accept</button></div>`;
    bar.addEventListener("click", e => {
      const v = e.target.closest("button")?.dataset.v; if (!v) return;
      const before = window.fdxConsent; save(v); window.fdxConsent = v; close();
      if (v === "granted") { gtag("consent", "update", { analytics_storage: "granted" }); window.fdxLoadGTM?.(); }
      else if (before === "granted" || window.fdxGTM) { clearGa(); location.reload(); } // switch off what is already running
      else clearGa();
    });
    document.body.appendChild(bar);
  };

  // a small "Cookie settings" link at the very end of each page, to change your mind later
  const foot = document.createElement("div"); foot.className = "ck-foot";
  foot.innerHTML = `<button type="button">Cookie settings</button>`;
  foot.firstChild.onclick = () => { show(); bar.querySelector(`[data-v="${window.fdxConsent === "granted" ? "denied" : "granted"}"]`)?.focus(); };
  document.body.appendChild(foot);

  if (!window.fdxConsent) show();
  else if (window.fdxConsent === "denied") clearGa();
})();
