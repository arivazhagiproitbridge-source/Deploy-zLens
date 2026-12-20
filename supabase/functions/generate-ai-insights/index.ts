// Authenticated endpoint behind the "Generate AI Insights" button.
// 1) reads AGGREGATED stats through the user's own JWT (so Row Level Security applies),
// 2) builds rule-based insights (always works), 3) optionally asks the configured AI provider to write them,
// 4) validates the AI answer against the stats, 5) caches + stores the result.
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildPrompt, changePct, ruleInsights, SYSTEM_PROMPT, validateAiResult, type Stats, type Summary } from "../_shared/insights.ts";
import { generate, readAiConfig } from "../_shared/ai-provider.ts";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const CACHE_HOURS = 6;
const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  const auth = req.headers.get("Authorization");
  if (!auth) return json(401, { error: "Not signed in" });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: u, error: ue } = await supabase.auth.getUser();
  if (ue || !u.user) return json(401, { error: "Not signed in" });

  let body: { website_id?: string | null; from?: string; to?: string; tz?: string; force?: boolean };
  try { body = await req.json(); } catch { return json(400, { error: "Invalid JSON" }); }
  const from = new Date(body.from ?? ""), to = new Date(body.to ?? "");
  if (isNaN(+from) || isNaN(+to) || to <= from || +to - +from > 366 * 86400000) return json(400, { error: "Invalid date range" });
  const site = body.website_id || null;
  const tz = body.tz || "UTC";
  const len = +to - +from;
  const pFrom = new Date(+from - len).toISOString(), pTo = from.toISOString();
  const base = { p_site: site, p_from: from.toISOString(), p_to: to.toISOString() };

  try {
    // Ownership: with RLS a foreign website simply returns nothing, but fail loudly instead.
    let siteName = "All websites";
    if (site) {
      const { data: w } = await supabase.from("websites").select("id,name").eq("id", site).maybeSingle();
      if (!w) return json(404, { error: "Website not found" });
      siteName = w.name;
    }
    const rpc = async <T>(fn: string, args: Record<string, unknown>) => { const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(`${fn}: ${error.message}`); return data as T; };
    const [cur, prev, sources, devices, countries, pages, scroll, events] = await Promise.all([
      rpc<Summary>("analytics_summary", { ...base, p_tz: tz }),
      rpc<Summary>("analytics_summary", { p_site: site, p_from: pFrom, p_to: pTo, p_tz: tz }),
      rpc<{ label: string; sessions: number }[]>("analytics_breakdown", { ...base, p_dimension: "traffic_source", p_limit: 6 }),
      rpc<{ label: string; sessions: number }[]>("analytics_breakdown", { ...base, p_dimension: "device_category", p_limit: 4 }),
      rpc<{ label: string; sessions: number }[]>("analytics_breakdown", { ...base, p_dimension: "country", p_limit: 5 }),
      rpc<{ page_path: string; page_views: number; avg_time_seconds: number }[]>("analytics_top_pages", { ...base, p_limit: 5 }),
      rpc<{ page_path: string; page_views: number; reached_25: number; reached_50: number; reached_75: number; reached_100: number }[]>("scroll_analytics", base),
      rpc<{ event_name: string; event_count: number; unique_visitors: number }[]>("events_summary", base),
    ]);

    const regions = new Intl.DisplayNames(["en"], { type: "region" });
    const countryName = (c: string) => { try { return /^[A-Z]{2}$/.test(c) ? regions.of(c) ?? c : c; } catch { return c; } };
    const share = (rows: { label: string; sessions: number }[], fmt: (s: string) => string = (s) => s) => { const t = rows.reduce((a, r) => a + r.sessions, 0); return rows.map((r) => ({ label: fmt(r.label), sessions: r.sessions, share_pct: Math.round(pct(r.sessions, t) * 10) / 10 })); };
    const totalViews = scroll.reduce((a, r) => a + r.page_views, 0);
    const sumK = (k: "reached_25" | "reached_50" | "reached_75" | "reached_100") => scroll.reduce((a, r) => a + r[k], 0);
    const r1 = (n: number) => Math.round(n * 10) / 10;

    // Funnels (single website only)
    const funnels: Stats["funnels"] = [];
    if (site) {
      const { data: fl } = await supabase.from("funnels").select("id,name").eq("website_id", site).limit(5);
      for (const f of fl ?? []) {
        const rows = await rpc<{ label: string; visitors: number }[]>("funnel_analytics", { p_funnel: f.id, p_from: base.p_from, p_to: base.p_to });
        const steps = rows.map((r, i) => ({ label: r.label, visitors: r.visitors, continue_pct: i === 0 ? null : r1(pct(r.visitors, rows[i - 1].visitors)) }));
        let worst: Stats["funnels"][0]["worst_drop"] = null;
        steps.forEach((s, i) => { if (i > 0 && rows[i - 1].visitors > 0) { const d = r1(100 - pct(s.visitors, rows[i - 1].visitors)); if (!worst || d > worst.drop_pct) worst = { from: steps[i - 1].label, to: s.label, drop_pct: d }; } });
        funnels.push({ name: f.name, steps, worst_drop: worst });
      }
    }

    const stats: Stats = {
      site: siteName, range: { from: from.toISOString(), to: to.toISOString(), days: Math.round(len / 86400000) },
      current: cur, previous: prev,
      changes: {
        visitors_pct: round(changePct(cur.unique_visitors, prev.unique_visitors)), page_views_pct: round(changePct(cur.page_views, prev.page_views)),
        sessions_pct: round(changePct(cur.sessions, prev.sessions)), duration_pct: round(changePct(cur.avg_session_seconds, prev.avg_session_seconds)),
        bounce_points: prev.sessions > 0 ? r1(cur.bounce_rate - prev.bounce_rate) : null,
      },
      sources: share(sources), devices: share(devices), countries: share(countries, countryName),
      top_pages: pages.map((p) => ({ path: p.page_path, views: p.page_views, share_pct: r1(pct(p.page_views, cur.page_views)), avg_time_seconds: Math.round(p.avg_time_seconds) })),
      scroll: totalViews > 0 ? {
        reach_25_pct: r1(pct(sumK("reached_25"), totalViews)), reach_50_pct: r1(pct(sumK("reached_50"), totalViews)),
        reach_75_pct: r1(pct(sumK("reached_75"), totalViews)), reach_100_pct: r1(pct(sumK("reached_100"), totalViews)),
        early_leave_pages: scroll.filter((r) => r.page_views >= 3 && pct(r.reached_50, r.page_views) < 40).slice(0, 3).map((r) => ({ path: r.page_path, views: r.page_views, reach_50_pct: r1(pct(r.reached_50, r.page_views)) })),
      } : null,
      funnels, events: events.slice(0, 5).map((e) => ({ name: e.event_name, count: e.event_count, unique_visitors: e.unique_visitors })),
    };

    // Cache: identical stats within CACHE_HOURS reuse the stored answer (saves AI quota).
    const hash = await sha256(JSON.stringify({ ...stats, range: { ...stats.range, from: undefined, to: undefined } }));
    if (!body.force) {
      let q = supabase.from("ai_insights").select("*").eq("input_hash", hash).gte("created_at", new Date(Date.now() - CACHE_HOURS * 3600_000).toISOString()).order("created_at", { ascending: false }).limit(1);
      q = site ? q.eq("website_id", site) : q.is("website_id", null);
      const { data: hit } = await q;
      if (hit?.[0]) return json(200, { ...(hit[0].content as object), source: hit[0].source, provider: hit[0].provider, cached: true, generated_at: hit[0].created_at, stats });
    }

    // Insights: rules first (always available), then optionally AI.
    let result = ruleInsights(stats);
    let source: "ai" | "rules" = "rules", provider: string | null = null, aiError: string | null = null;
    const cfg = readAiConfig(Deno.env);
    if (!cfg) aiError = "No AI provider configured (AI_PROVIDER / AI_API_KEY secrets). Showing rule-based insights.";
    else if (stats.current.sessions === 0) aiError = null; // nothing to analyse
    else {
      try {
        const text = await generate(cfg, SYSTEM_PROMPT, buildPrompt(stats));
        const v = validateAiResult(text, stats);
        if (v.result) {
          result = { headline: v.result.headline || result.headline, sections: v.result.sections }; source = "ai"; provider = `${cfg.provider}:${cfg.model}`;
          if (v.dropped > 0) aiError = `${v.dropped} AI-written item(s) were discarded because they contained numbers that are not in your data.`;
        }
        else aiError = `${v.error ?? "AI output was not usable"}. Showing rule-based insights.`;
      } catch (e) { aiError = `AI provider failed (${e instanceof Error ? e.message : "error"}). Showing rule-based insights.`; }
    }

    const content = { ...result, ai_error: aiError };
    const { error: ie } = await supabase.from("ai_insights").insert({ website_id: site, range_from: from.toISOString(), range_to: to.toISOString(), source, provider, input_hash: hash, content });
    if (ie) console.error("could not store insight history", ie.message);
    return json(200, { ...content, source, provider, cached: false, generated_at: new Date().toISOString(), stats });
  } catch (e) {
    console.error("generate-ai-insights", e instanceof Error ? e.message : e);
    return json(500, { error: "Could not build insights. Please try again." });
  }
});

function round(n: number | null) { return n === null ? null : Math.round(n * 10) / 10; }
