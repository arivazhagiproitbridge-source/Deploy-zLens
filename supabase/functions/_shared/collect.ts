// Pure helpers for the collect-event Edge Function (no Deno/Supabase imports, so they can be unit-tested with Node).

export const MAX_BODY_BYTES = 1_000_000;
export const MAX_EVENTS_PER_BATCH = 50;
const EVENT_TYPES = new Set(["pageview", "page_leave", "click", "scroll", "custom", "heartbeat"]);

export type Parsed =
  | { kind: "events"; key: string; ctx: Record<string, unknown>; events: Record<string, unknown>[] }
  | { kind: "replay"; key: string; sid: string; seq: number; events: unknown[] }
  | { kind: "error"; message: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Validate the JSON sent by tracker.js. The database validates again; this keeps junk away from it. */
export function parsePayload(text: string): Parsed {
  if (text.length > MAX_BODY_BYTES) return { kind: "error", message: "payload too large" };
  let body: unknown;
  try { body = JSON.parse(text); } catch { return { kind: "error", message: "invalid json" }; }
  if (!isObj(body)) return { kind: "error", message: "invalid payload" };
  const key = body.k;
  if (typeof key !== "string" || !/^zl_[0-9a-f]{32}$/.test(key)) return { kind: "error", message: "invalid key" };

  if (isObj(body.replay)) {
    const r = body.replay;
    if (typeof r.sid !== "string" || r.sid.length < 8 || r.sid.length > 64) return { kind: "error", message: "invalid session" };
    if (typeof r.seq !== "number" || !Number.isSafeInteger(r.seq) || r.seq < 0) return { kind: "error", message: "invalid seq" };
    if (!Array.isArray(r.events) || r.events.length === 0 || r.events.length > 2000) return { kind: "error", message: "invalid replay events" };
    if (!r.events.every((e) => isObj(e) && typeof e.type === "number" && typeof e.timestamp === "number")) {
      return { kind: "error", message: "invalid replay event" };
    }
    return { kind: "replay", key, sid: r.sid, seq: r.seq, events: r.events };
  }

  const ctx = body.ctx, events = body.events;
  if (!isObj(ctx)) return { kind: "error", message: "missing ctx" };
  if (typeof ctx.vid !== "string" || ctx.vid.length < 8 || ctx.vid.length > 64) return { kind: "error", message: "invalid visitor id" };
  if (typeof ctx.sid !== "string" || ctx.sid.length < 8 || ctx.sid.length > 64) return { kind: "error", message: "invalid session id" };
  if (!Array.isArray(events) || events.length === 0) return { kind: "error", message: "no events" };
  if (events.length > MAX_EVENTS_PER_BATCH) return { kind: "error", message: "too many events" };
  const clean = events.filter((e): e is Record<string, unknown> => isObj(e) && typeof e.type === "string" && EVENT_TYPES.has(e.type));
  if (clean.length === 0) return { kind: "error", message: "no valid events" };
  return { kind: "events", key, ctx, events: clean };
}

/** Host (with port) of the page that sent the request, from Origin (preferred) or Referer. */
export function originHost(origin: string | null, referer: string | null): string | null {
  for (const v of [origin, referer]) {
    if (!v || v === "null") continue;
    try { return new URL(v).host.toLowerCase(); } catch { /* try next */ }
  }
  return null;
}

/** Fixed-window in-memory rate limiter. Per Edge Function instance (see README: limitation). */
export class RateLimiter {
  private hits = new Map<string, { n: number; reset: number }>();
  private max: number;
  private windowMs: number;
  constructor(max: number, windowMs: number) { this.max = max; this.windowMs = windowMs; }
  allow(id: string, nowMs = Date.now()): boolean {
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (v.reset < nowMs) this.hits.delete(k);
    const h = this.hits.get(id);
    if (!h || h.reset < nowMs) { this.hits.set(id, { n: 1, reset: nowMs + this.windowMs }); return true; }
    h.n++;
    return h.n <= this.max;
  }
}

/** Country from CDN headers when available; otherwise an optional lookup. The IP itself is never stored. */
export function countryFromHeaders(h: { get(n: string): string | null }): string | null {
  const c = h.get("cf-ipcountry") || h.get("x-vercel-ip-country") || h.get("x-country-code");
  return c && /^[A-Za-z]{2}$/.test(c) && c.toUpperCase() !== "XX" ? c.toUpperCase() : null;
}
export function clientIp(h: { get(n: string): string | null }): string | null {
  return h.get("cf-connecting-ip") || h.get("x-real-ip") || (h.get("x-forwarded-for") || "").split(",")[0].trim() || null;
}

const geoCache = new Map<string, { c: string | null; exp: number }>();
export async function lookupCountry(ip: string | null, provider: string, fetchFn: typeof fetch = fetch): Promise<string | null> {
  if (!ip || provider === "none") return null;
  const hit = geoCache.get(ip);
  if (hit && hit.exp > Date.now()) return hit.c;
  let c: string | null = null;
  try {
    const r = await fetchFn(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country_code`, { signal: AbortSignal.timeout(1500) });
    const j = await r.json();
    if (j?.success && typeof j.country_code === "string") c = j.country_code.toUpperCase();
  } catch { /* geolocation is best-effort */ }
  if (geoCache.size > 5000) geoCache.clear();
  geoCache.set(ip, { c, exp: Date.now() + 6 * 3600_000 });
  return c;
}
