import assert from "node:assert/strict";
import { ruleInsights, validateAiResult, findInventedNumber, changePct } from "./insights.ts";
import { readAiConfig, generate } from "./ai-provider.ts";
const sum = (o = {}) => ({ page_views: 120, unique_visitors: 50, sessions: 70, avg_session_seconds: 95, bounce_rate: 66.7, pages_per_session: 1.7, new_visitors: 30, returning_visitors: 20, avg_time_on_page_seconds: 40, ...o });
const stats = {
  site: "Demo", range: { from: "2026-12-01T00:00:00Z", to: "2026-12-08T00:00:00Z", days: 7 }, current: sum(), previous: sum({ unique_visitors: 40, page_views: 100, sessions: 60 }),
  changes: { visitors_pct: changePct(50, 40), page_views_pct: 20, sessions_pct: 16.7, duration_pct: 5, bounce_points: 3 },
  sources: [{ label: "organic_search", sessions: 40, share_pct: 57.1 }, { label: "direct", sessions: 30, share_pct: 42.9 }],
  devices: [{ label: "mobile", sessions: 45, share_pct: 64.3 }, { label: "desktop", sessions: 25, share_pct: 35.7 }],
  countries: [{ label: "India", sessions: 50, share_pct: 71.4 }], top_pages: [{ path: "/", views: 60, share_pct: 50, avg_time_seconds: 42 }],
  scroll: { reach_25_pct: 90, reach_50_pct: 60, reach_75_pct: 40, reach_100_pct: 20, early_leave_pages: [{ path: "/courses", views: 12, reach_50_pct: 25 }] },
  funnels: [{ name: "Signup", steps: [{ label: "Landing", visitors: 50, continue_pct: null }, { label: "Registered", visitors: 5, continue_pct: 10 }], worst_drop: { from: "Landing", to: "Registered", drop_pct: 90 } }],
  events: [{ name: "signup_click", count: 14, unique_visitors: 12 }],
};
const r = ruleInsights(stats);
assert.equal(r.sections.length, 6);
assert.ok(r.sections.every((s) => s.items.every((i) => i.evidence && i.title)), "every item has evidence");
assert.match(r.sections[0].items[0].title, /increased by 25%/);
assert.ok(JSON.stringify(r).includes("majority of your visitors"));
assert.ok(JSON.stringify(r).includes("before reaching the bottom"));
assert.ok(JSON.stringify(r).includes("high drop-off"));
// empty data -> graceful
const empty = ruleInsights({ ...stats, current: sum({ sessions: 0 }) }); assert.match(empty.headline, /No visitor data/);
// invented numbers are caught
assert.equal(findInventedNumber("Traffic grew by 25%", stats), null);
assert.equal(findInventedNumber("Traffic grew by 73%", stats), 73);
const good = JSON.stringify({ headline: "Traffic up 25%", sections: Object.keys({ traffic_overview: 1, performance_trends: 1, visitor_behavior: 1, conversion_opportunities: 1, traffic_source_analysis: 1, recommendations: 1 }).map((k) => ({ key: k, items: [{ title: "Visitors 50", detail: "Bounce rate is 66.7%", evidence: "bounce 66.7", severity: "info" }] })) });
assert.ok(validateAiResult(good, stats).result);
const bad = good.replaceAll("66.7", "91.3");
assert.equal(validateAiResult(bad, stats).result, null);
assert.equal(validateAiResult("not json", stats).result, null);
assert.equal(validateAiResult("```json\n" + good + "\n```", stats).result !== null, true);
// provider adapter
assert.equal(readAiConfig({ get: () => undefined }), null);
assert.equal(readAiConfig({ get: (k) => ({ AI_PROVIDER: "gemini", AI_API_KEY: "k" })[k] }).model, "gemini-2.5-flash");
let seen; const fake = async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }] })); };
assert.equal(await generate({ provider: "gemini", apiKey: "SECRET", model: "m" }, "s", "p", fake), "{}");
assert.ok(!seen.url.includes("SECRET"), "key is sent in a header, not in the URL");
await assert.rejects(generate({ provider: "gemini", apiKey: "k", model: "m" }, "s", "p", async () => new Response("no", { status: 429 })), /429/);
console.log("insights + ai-provider tests passed");
