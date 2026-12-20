// LOCAL TEST HELPER (not deployed). Stands in for the collect-event Edge Function so the tracker can be tested end-to-end
// against a local Postgres without Supabase: same validation code (_shared/collect.ts), same ingest_events() SQL function.
// Also serves demo-website/ and web/public/tracker.js on one port.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import pg from "pg";
import { parsePayload, originHost, RateLimiter } from "../supabase/functions/_shared/collect.ts";
const root = path.resolve(import.meta.dirname, "..");
const pool = new pg.Pool({ host: "/tmp", port: 54329, user: "pgrun", database: "zlens_test" });
const limiter = new RateLimiter(120, 60000);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
async function rpc(fn, args) {
  const c = await pool.connect();
  try { await c.query("set role service_role"); const r = await c.query(`select public.${fn}(${args.map((_, i) => "$" + (i + 1)).join(",")}) as r`, args); return r.rows[0].r; }
  finally { await c.query("reset role").catch(() => {}); c.release(); }
}
http.createServer(async (req, res) => {
  const cors = { "Access-Control-Allow-Origin": req.headers.origin || "*", "Access-Control-Allow-Headers": "content-type", Vary: "Origin" };
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api") {
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    const host = originHost(req.headers.origin, req.headers.referer);
    const send = (s, b) => { res.writeHead(s, { ...cors, "Content-Type": "application/json" }); res.end(JSON.stringify(b)); };
    if (!host) return send(400, { ok: false, error: "missing_origin" });
    if (req.method === "GET") return send(200, await rpc("tracker_config", [url.searchParams.get("k"), host]));
    let body = ""; for await (const ch of req) body += ch;
    const p = parsePayload(body); if (p.kind === "error") return send(400, { ok: false, error: p.message });
    if (!limiter.allow(p.key)) return send(429, { ok: false, error: "rate_limited" });
    const country = req.headers["x-test-country"] || "IN";
    const out = p.kind === "replay"
      ? await rpc("ingest_replay", [p.key, host, p.sid, p.seq, JSON.stringify(p.events)])
      : await rpc("ingest_events", [p.key, host, JSON.stringify(p.ctx), JSON.stringify(p.events), country]);
    return send(out.ok ? 200 : out.error === "domain_not_allowed" || out.error === "tracking_disabled" ? 403 : out.error === "invalid_key" ? 404 : 409, out);
  }
  let f = url.pathname === "/" ? "/index.html" : url.pathname;
  let file = f === "/tracker.js" || f === "/rrweb.min.js" ? path.join(root, "web/public", f) : path.join(root, "demo-website", f);
  if (!fs.existsSync(file)) { file = path.join(root, "demo-website/spa.html"); if (!f.startsWith("/spa/")) { res.writeHead(404); return res.end("nf"); } }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "text/plain" }); fs.createReadStream(file).pipe(res);
}).listen(5500, () => console.log("e2e shim + demo site on http://localhost:5500"));
