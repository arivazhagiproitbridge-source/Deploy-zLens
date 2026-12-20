// LOCAL TEST HELPER (never deployed). A tiny stand-in for Supabase Auth (GoTrue): sign up / sign in / user, on top of a plain local
// Postgres, so the REAL frontend and the REAL FastAPI backend can be tested end to end without a Supabase project.
// Tokens are HS256 JWTs; start the backend with SUPABASE_JWT_SECRET=local-test-secret-not-for-production to accept them.
// All analytics data goes through FastAPI, so no PostgREST emulation is needed any more.
import http from "node:http"; import crypto from "node:crypto"; import pg from "pg";
const SECRET = "local-test-secret-not-for-production";
const pool = new pg.Pool({ host: process.env.PGHOST || "/tmp", port: Number(process.env.PGPORT || 54329), user: process.env.PGUSER || "pgrun", database: "zlens_test" });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export const sign = (claims) => { const h = b64({ alg: "HS256", typ: "JWT" }), p = b64(claims); return `${h}.${p}.${crypto.createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url")}`; };
const verify = (t) => { try { const [h, p, s] = t.split("."); if (crypto.createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null; const c = JSON.parse(Buffer.from(p, "base64url")); return c.exp && c.exp < Date.now() / 1000 ? null : c; } catch { return null; } };
console.log("ANON_KEY=" + sign({ role: "anon", iss: "local" })); console.log("SERVICE_KEY=" + sign({ role: "service_role", iss: "local" }));
const passwords = new Map();
const session = (u) => { const exp = Math.floor(Date.now() / 1000) + 3600; return { access_token: sign({ sub: u.id, role: "authenticated", email: u.email, exp, aud: "authenticated" }), token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: sign({ sub: u.id, refresh: 1 }), user: { id: u.id, email: u.email, aud: "authenticated", role: "authenticated", user_metadata: u.meta || {}, app_metadata: {}, created_at: new Date().toISOString() } }; };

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
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*"); res.setHeader("Access-Control-Allow-Headers", "*"); res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, "http://x"); let body = ""; for await (const ch of req) body += ch;
  try { if (url.pathname.startsWith("/auth/v1")) return await auth(req, res, url, body);
    res.writeHead(404); res.end("{}"); } catch (e) { console.error(e); res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ message: e.message })); }
}).listen(54321, () => console.log("local auth shim on :54321"));
