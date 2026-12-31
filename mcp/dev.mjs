// The server on this computer only: http://localhost:8787/mcp, with pictures read from public/shots
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { makeHandler } from "./src/server.mjs";
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const handle = makeHandler(JSON.parse(fs.readFileSync(path.join(HERE, "src/index.json"), "utf8")), p => fs.promises.readFile(path.join(HERE, "../public", p), "base64"));
export const start = (port = 8787) => new Promise(ok => { const s = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = await handle(new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: Object.entries(req.headers).filter(([k]) => !["connection", "transfer-encoding"].includes(k)), body: chunks.length ? Buffer.concat(chunks) : undefined }));
  res.writeHead(r.status, Object.fromEntries(r.headers)); if (r.body) for await (const c of r.body) res.write(c); res.end();
}).listen(port, "127.0.0.1", () => ok(s)); });
if (process.argv[1] === fileURLToPath(import.meta.url)) { await start(); console.log("http://localhost:8787/mcp"); }
