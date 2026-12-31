// Cloudflare Workers entry
import index from "./index.json";
import { makeHandler } from "./server.mjs";
const picture = async p => { const r = await fetch("https://foundrizz.com/" + p, { cf: { cacheTtl: 86400 } }); if (!r.ok) throw new Error("HTTP " + r.status);
  const b = new Uint8Array(await r.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const handle = makeHandler(index, picture);
export default { fetch: handle };
