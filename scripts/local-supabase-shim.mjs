// LOCAL TEST HELPER (never deployed). A tiny stand-in for the parts of Supabase (PostgREST + GoTrue) that zLens uses,
// running on top of a plain local Postgres, so the REAL frontend and the REAL Edge Functions can be tested without Supabase.
// Supports only the query features zLens uses. Roles + RLS are enforced by Postgres itself (SET LOCAL ROLE + JWT claims).
import http from "node:http"; import crypto from "node:crypto"; import pg from "pg";
const SECRET = "local-test-secret-not-for-production";
const pool = new pg.Pool({ host: process.env.PGHOST || "/tmp", port: Number(process.env.PGPORT || 54329), user: process.env.PGUSER || "pgrun", database: "zlens_test" });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export const sign = (claims) => { const h = b64({ alg: "HS256", typ: "JWT" }), p = b64(claims); return `${h}.${p}.${crypto.createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url")}`; };
const verify = (t) => { try { const [h, p, s] = t.split("."); if (crypto.createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null; const c = JSON.parse(Buffer.from(p, "base64url")); return c.exp && c.exp < Date.now() / 1000 ? null : c; } catch { return null; } };
console.log("ANON_KEY=" + sign({ role: "anon", iss: "local" })); console.log("SERVICE_KEY=" + sign({ role: "service_role", iss: "local" }));
const passwords = new Map();
const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
const session = (u) => { const exp = Math.floor(Date.now() / 1000) + 3600; return { access_token: sign({ sub: u.id, role: "authenticated", email: u.email, exp, aud: "authenticated" }), token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: sign({ sub: u.id, refresh: 1 }), user: { id: u.id, email: u.email, aud: "authenticated", role: "authenticated", user_metadata: u.meta || {}, app_metadata: {}, created_at: new Date().toISOString() } }; };

async function withRole(claims, fn) {
  const c = await pool.connect();
  try {
    await c.query("begin"); const role = claims?.role === "service_role" ? "service_role" : claims?.role === "authenticated" ? "authenticated" : "anon";
    await c.query(`set local role ${role}`); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [claims?.sub || ""]);
    const r = await fn(c); await c.query("commit"); return r;
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
}
function filters(params, vals) {
  const out = [];
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    const m = /^(eq|neq|gt|gte|lt|lte|is)\.(.*)$/.exec(v); if (!m) continue;
    const [, op, val] = m; if (op === "is") { out.push(`${q(k)} is ${val === "null" ? "null" : val}`); continue; }
    vals.push(val); out.push(`${q(k)} ${{ eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" }[op]} $${vals.length}`);
  }
  return out.length ? " where " + out.join(" and ") : "";
}
const EMBEDS = { funnel_steps: (a) => `(select coalesce(json_agg(s order by s.position),'[]') from funnel_steps s where s.funnel_id = t.id) as funnel_steps`,
  sessions: (a) => `(select row_to_json(x) from (select ${a} from sessions where id = t.session_id) x) as sessions` };
function selectList(sel) {
  if (!sel) return "t.*"; const parts = []; let depth = 0, cur = "";
  for (const ch of sel) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; } else cur += ch; } parts.push(cur.trim());
  return parts.map((p) => { const m = /^(\w+)\((.*)\)$/.exec(p); if (m) return EMBEDS[m[1]](m[2]); return p === "*" ? "t.*" : q(p); }).join(", ");
}
async function rest(req, res, url, claims, body) {
  const [, , , what, fn] = url.pathname.split("/"); // /rest/v1/<table|rpc>/<fn>
  const send = (s, o, h = {}) => { res.writeHead(s, { "Content-Type": "application/json", ...h }); res.end(o === undefined ? "" : JSON.stringify(o)); };
  try {
    if (what === "rpc") {
      const args = body ? JSON.parse(body) : {}; const names = Object.keys(args);
      const call = `public.${q(fn)}(${names.map((n, i) => `${q(n)} => $${i + 1}`).join(", ")})`;
      const vals = names.map((n) => (args[n] !== null && typeof args[n] === "object" ? JSON.stringify(args[n]) : args[n]));
      return send(200, await withRole(claims, async (c) => {
        const meta = await c.query("select proretset from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace limit 1", [fn]);
        if (!meta.rows.length) throw Object.assign(new Error(`function ${fn} not found`), { status: 404 });
        if (meta.rows[0].proretset) return (await c.query(`select coalesce(json_agg(t), '[]') as r from ${call} t`, vals)).rows[0].r;
        return (await c.query(`select ${call} as r`, vals)).rows[0].r;
      }));
    }
    const table = q(what); const params = [...url.searchParams]; const single = (req.headers.accept || "").includes("vnd.pgrst.object");
    const rep = (req.headers.prefer || "").includes("return=representation");
    const result = await withRole(claims, async (c) => {
      const vals = []; const sel = url.searchParams.get("select");
      if (req.method === "GET") {
        const w = filters(params, vals); const ord = url.searchParams.get("order");
        const orderBy = ord ? " order by " + ord.split(",").map((o) => { const [col, dir] = o.split("."); return `${q(col)} ${dir === "desc" ? "desc" : "asc"}`; }).join(", ") : "";
        let limit = url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : null, off = Number(url.searchParams.get("offset") || 0);
        const range = req.headers.range; if (range && /^\d+-\d+$/.test(range)) { const [a, b] = range.split("-").map(Number); off = a; limit = b - a + 1; }
        let count = null; if ((req.headers.prefer || "").includes("count=exact")) count = Number((await c.query(`select count(*) from public.${table} t${w}`, vals)).rows[0].count);
        const rows = (await c.query(`select ${selectList(sel)} from public.${table} t${w}${orderBy}${limit != null ? ` limit ${limit}` : ""}${off ? ` offset ${off}` : ""}`, vals)).rows;
        return { rows, count, off };
      }
      if (req.method === "POST") {
        const items = [].concat(JSON.parse(body)); const cols = [...new Set(items.flatMap((o) => Object.keys(o)))];
        const ph = items.map((o) => "(" + cols.map((k) => { vals.push(o[k] !== null && typeof o[k] === "object" ? JSON.stringify(o[k]) : o[k] ?? null); return `$${vals.length}`; }).join(",") + ")").join(",");
        const r = await c.query(`insert into public.${table} (${cols.map(q).join(",")}) values ${ph} returning *`, vals); return { rows: rep ? r.rows : [], count: null };
      }
      if (req.method === "PATCH") {
        const o = JSON.parse(body); const sets = Object.keys(o).map((k) => { vals.push(o[k] !== null && typeof o[k] === "object" ? JSON.stringify(o[k]) : o[k]); return `${q(k)} = $${vals.length}`; });
        const r = await c.query(`update public.${table} set ${sets.join(",")}${filters(params, vals)} returning *`, vals); return { rows: rep ? r.rows : [], count: null };
      }
      if (req.method === "DELETE") { const r = await c.query(`delete from public.${table}${filters(params, vals)} returning *`, vals); return { rows: rep ? r.rows : [], count: null }; }
      throw new Error("unsupported");
    });
    if (single) { if (result.rows.length !== 1) return send(406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }); return send(200, result.rows[0]); }
    const cr = result.count != null ? { "Content-Range": `${result.off}-${result.off + result.rows.length - 1}/${result.count}` } : {};
    return send(req.method === "POST" ? 201 : req.method === "GET" ? 200 : rep ? 200 : 204, req.method === "GET" || rep ? result.rows : undefined, cr);
  } catch (e) { return send(e.status || (e.code === "42501" ? 403 : 400), { code: e.code, message: e.message, details: null, hint: null }); }
}
async function auth(req, res, url, body) {
  const send = (s, o) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(o === undefined ? "" : JSON.stringify(o)); };
  const p = url.pathname.replace("/auth/v1", ""); const b = body ? JSON.parse(body) : {};
  if (p === "/signup") { const r = await pool.query("insert into auth.users (email, raw_user_meta_data) values ($1,$2) returning id,email,raw_user_meta_data", [b.email, b.data || {}]); passwords.set(b.email, b.password); const u = { ...r.rows[0], meta: r.rows[0].raw_user_meta_data }; return send(200, session(u)); }
  if (p === "/token") { const r = await pool.query("select id,email,raw_user_meta_data from auth.users where email=$1", [b.email]);
    if (!r.rows.length || passwords.get(b.email) !== b.password) return send(400, { error: "invalid_grant", error_description: "Invalid login credentials", msg: "Invalid login credentials" });
    return send(200, session({ ...r.rows[0], meta: r.rows[0].raw_user_meta_data })); }
  if (p === "/user") { const c = verify((req.headers.authorization || "").replace("Bearer ", "")); if (!c?.sub) return send(401, { msg: "invalid JWT" });
    const r = await pool.query("select id,email,raw_user_meta_data from auth.users where id=$1", [c.sub]); return send(200, { id: r.rows[0].id, email: r.rows[0].email, aud: "authenticated", role: "authenticated", user_metadata: r.rows[0].raw_user_meta_data || {}, app_metadata: {} }); }
  if (p === "/logout") return send(204);
  return send(404, { msg: "not implemented in local shim" });
}
http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*"); res.setHeader("Access-Control-Allow-Headers", "*"); res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS"); res.setHeader("Access-Control-Expose-Headers", "Content-Range");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, "http://x"); let body = ""; for await (const ch of req) body += ch;
  const tok = (req.headers.authorization || "").replace("Bearer ", ""); const claims = verify(tok) || { role: "anon" };
  try { if (url.pathname.startsWith("/auth/v1")) return await auth(req, res, url, body);
    if (url.pathname.startsWith("/rest/v1")) return await rest(req, res, url, claims, body);
    if (url.pathname.startsWith("/functions/v1")) { // proxy to the real Edge Functions running under Deno
      const r = await fetch(`http://localhost:${process.env.FN_PORT || 54331}${url.pathname.replace("/functions/v1", "")}${url.search}`, { method: req.method, headers: { ...req.headers, host: "localhost" }, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
      res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(Buffer.from(await r.arrayBuffer())); }
    res.writeHead(404); res.end("{}"); } catch (e) { console.error(e); res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ message: e.message })); }
}).listen(54321, () => console.log("local supabase shim on :54321"));
