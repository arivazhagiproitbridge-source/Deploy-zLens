// PUBLIC ingestion endpoint used by tracker.js.   POST  = events / replay chunks,   GET ?k=KEY = tracker config.
// Deployed with --no-verify-jwt (see supabase/config.toml). Safety comes from: public-key lookup, allowed-domain check,
// payload validation, rate limiting, and the fact that the database function is callable only with the service role.
import { createClient } from "npm:@supabase/supabase-js@2";
import { clientIp, countryFromHeaders, lookupCountry, originHost, parsePayload, RateLimiter } from "../_shared/collect.ts";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const GEO_PROVIDER = Deno.env.get("GEO_PROVIDER") ?? "ipwhois"; // "ipwhois" | "none"
const limiter = new RateLimiter(120, 60_000); // 120 requests / minute / (key + IP)

function cors(req: Request): HeadersInit {
  // No cookies/credentials are used, so reflecting the Origin is safe. The real access control is the allowed-domain check.
  return {
    "Access-Control-Allow-Origin": req.headers.get("origin") ?? "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
const reply = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const statusFor = (e: string) =>
  e === "invalid_key" ? 404 : e === "domain_not_allowed" || e === "tracking_disabled" ? 403 : e === "session_not_found" ? 409 : 422;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  const host = originHost(req.headers.get("origin"), req.headers.get("referer"));
  if (!host) return reply(req, 400, { ok: false, error: "missing_origin" });

  try {
    if (req.method === "GET") {
      const key = new URL(req.url).searchParams.get("k") ?? "";
      if (!/^zl_[0-9a-f]{32}$/.test(key)) return reply(req, 400, { ok: false });
      const { data, error } = await supabase.rpc("tracker_config", { p_public_key: key, p_origin_host: host });
      if (error) throw error;
      return reply(req, 200, data);
    }
    if (req.method !== "POST") return reply(req, 405, { ok: false, error: "method_not_allowed" });

    const ip = clientIp(req.headers);
    const text = await req.text();
    const parsed = parsePayload(text);
    if (parsed.kind === "error") return reply(req, 400, { ok: false, error: parsed.message });
    if (!limiter.allow(`${parsed.key}|${ip ?? "?"}`)) return reply(req, 429, { ok: false, error: "rate_limited" });

    if (parsed.kind === "replay") {
      const { data, error } = await supabase.rpc("ingest_replay", {
        p_public_key: parsed.key, p_origin_host: host, p_sid: parsed.sid, p_seq: parsed.seq, p_events: parsed.events,
      });
      if (error) throw error;
      return reply(req, data?.ok ? 200 : statusFor(data?.error), data);
    }

    const country = countryFromHeaders(req.headers) ?? await lookupCountry(ip, GEO_PROVIDER);
    const { data, error } = await supabase.rpc("ingest_events", {
      p_public_key: parsed.key, p_origin_host: host, p_ctx: parsed.ctx, p_events: parsed.events, p_country: country,
    });
    if (error) throw error;
    return reply(req, data?.ok ? 200 : statusFor(data?.error), data);
  } catch (e) {
    console.error("collect-event error", e instanceof Error ? e.message : e);
    return reply(req, 500, { ok: false, error: "server_error" });
  }
});
