// Pure logic for AI insights (no Deno / network imports) so it can be unit-tested with Node.
// Flow: aggregated stats -> rule-based insights (always) -> optional AI rewrite/extension -> validation against the stats.

export interface Item { title: string; detail: string; evidence: string; severity: "good" | "info" | "warning" }
export interface Section { key: string; title: string; items: Item[] }
export interface Result { headline: string; sections: Section[] }

export const SECTION_TITLES: Record<string, string> = {
  traffic_overview: "Traffic overview",
  performance_trends: "Performance trends",
  visitor_behavior: "Visitor behavior",
  conversion_opportunities: "Conversion opportunities",
  traffic_source_analysis: "Traffic source analysis",
  recommendations: "Actionable recommendations",
};

type Num = number | null;
export interface Summary {
  page_views: number; unique_visitors: number; sessions: number; avg_session_seconds: number; bounce_rate: number
  pages_per_session: number; new_visitors: number; returning_visitors: number; avg_time_on_page_seconds: number
}
export interface Stats {
  site: string; range: { from: string; to: string; days: number }
  current: Summary; previous: Summary
  changes: { visitors_pct: Num; page_views_pct: Num; sessions_pct: Num; duration_pct: Num; bounce_points: Num }
  sources: { label: string; sessions: number; share_pct: number }[]
  devices: { label: string; sessions: number; share_pct: number }[]
  countries: { label: string; sessions: number; share_pct: number }[]
  top_pages: { path: string; views: number; share_pct: number; avg_time_seconds: number }[]
  scroll: { reach_25_pct: number; reach_50_pct: number; reach_75_pct: number; reach_100_pct: number; early_leave_pages: { path: string; views: number; reach_50_pct: number }[] } | null
  funnels: { name: string; steps: { label: string; visitors: number; continue_pct: number | null }[]; worst_drop: { from: string; to: string; drop_pct: number } | null }[]
  events: { name: string; count: number; unique_visitors: number }[]
}

const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);
export const changePct = (cur: number, prev: number): Num => (prev === 0 ? null : ((cur - prev) / prev) * 100);
const r1 = (n: number) => Math.round(n * 10) / 10;
const lab = (s: string) => s.replace(/_/g, " ");
const dur = (s: number) => (s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);

/** Deterministic insights. Every item carries the metric it is based on (evidence). */
export function ruleInsights(s: Stats): Result {
  const S: Record<string, Item[]> = { traffic_overview: [], performance_trends: [], visitor_behavior: [], conversion_opportunities: [], traffic_source_analysis: [], recommendations: [] };
  const c = s.current, p = s.previous, ch = s.changes;
  const has = c.sessions > 0;

  if (!has) {
    return { headline: "No visitor data in this period yet.", sections: Object.keys(S).map((k) => ({ key: k, title: SECTION_TITLES[k], items: k === "recommendations"
      ? [{ title: "Install the tracker and generate some traffic", detail: "Once visitors arrive, zLens can summarise trends here.", evidence: "0 sessions in the selected period", severity: "info" as const }] : [] })) };
  }

  // Traffic overview
  if (ch.visitors_pct === null) S.traffic_overview.push({ title: "Traffic data is new", detail: `You had ${c.unique_visitors} unique visitors and ${c.page_views} page views. There is no earlier period to compare with.`, evidence: `unique visitors ${c.unique_visitors}, previous period 0`, severity: "info" });
  else {
    const up = ch.visitors_pct >= 0;
    S.traffic_overview.push({ title: `Your website traffic ${up ? "increased" : "decreased"} by ${Math.abs(r1(ch.visitors_pct))}%`, detail: `${c.unique_visitors} unique visitors compared with ${p.unique_visitors} in the previous period of the same length.`, evidence: `unique visitors ${c.unique_visitors} vs ${p.unique_visitors} (${r1(ch.visitors_pct)}%)`, severity: Math.abs(ch.visitors_pct) < 5 ? "info" : up ? "good" : "warning" });
  }
  S.traffic_overview.push({ title: `${c.sessions} sessions and ${c.page_views} page views`, detail: `On average each session viewed ${r1(c.pages_per_session)} pages.`, evidence: `sessions ${c.sessions}, page views ${c.page_views}, pages/session ${r1(c.pages_per_session)}`, severity: "info" });
  if (c.unique_visitors > 0) S.traffic_overview.push({ title: `${r1(pct(c.new_visitors, c.unique_visitors))}% of visitors are new`, detail: `${c.new_visitors} new and ${c.returning_visitors} returning visitors.`, evidence: `new ${c.new_visitors}, returning ${c.returning_visitors}`, severity: "info" });

  // Performance trends
  if (ch.duration_pct !== null && Math.abs(ch.duration_pct) >= 10) S.performance_trends.push({ title: `Average session duration ${ch.duration_pct > 0 ? "grew" : "shrank"} by ${Math.abs(r1(ch.duration_pct))}%`, detail: `Visitors now stay ${dur(c.avg_session_seconds)} on average (was ${dur(p.avg_session_seconds)}).`, evidence: `avg session ${dur(c.avg_session_seconds)} vs ${dur(p.avg_session_seconds)}`, severity: ch.duration_pct > 0 ? "good" : "warning" });
  else S.performance_trends.push({ title: `Average session lasts ${dur(c.avg_session_seconds)}`, detail: "This is roughly in line with the previous period.", evidence: `avg session ${dur(c.avg_session_seconds)}`, severity: "info" });
  S.performance_trends.push({ title: `Bounce rate is ${r1(c.bounce_rate)}%`, detail: ch.bounce_points === null ? "A bounce is a visit with one page view and no clicks or events." : `That is ${Math.abs(r1(ch.bounce_points))} percentage points ${ch.bounce_points > 0 ? "higher" : "lower"} than before.`, evidence: `bounce rate ${r1(c.bounce_rate)}% vs ${r1(p.bounce_rate)}%`, severity: c.bounce_rate > 70 ? "warning" : c.bounce_rate < 40 ? "good" : "info" });
  if (ch.page_views_pct !== null) S.performance_trends.push({ title: `Page views ${ch.page_views_pct >= 0 ? "up" : "down"} ${Math.abs(r1(ch.page_views_pct))}%`, detail: `${c.page_views} page views vs ${p.page_views} before.`, evidence: `page views ${c.page_views} vs ${p.page_views}`, severity: ch.page_views_pct >= 0 ? "good" : "warning" });

  // Visitor behavior
  const dev = s.devices[0];
  if (dev && dev.share_pct >= 50) S.visitor_behavior.push({ title: `${lab(dev.label)} users represent the majority of your visitors`, detail: `${r1(dev.share_pct)}% of sessions come from ${lab(dev.label)} devices.`, evidence: `${lab(dev.label)} sessions ${dev.sessions} (${r1(dev.share_pct)}%)`, severity: "info" });
  else if (dev) S.visitor_behavior.push({ title: `${lab(dev.label)} is your most common device`, detail: `${r1(dev.share_pct)}% of sessions; no single device type is a majority.`, evidence: `${lab(dev.label)} sessions ${dev.sessions} (${r1(dev.share_pct)}%)`, severity: "info" });
  const tp = s.top_pages[0];
  if (tp) S.visitor_behavior.push({ title: `${tp.path === "/" ? "Your homepage" : tp.path} receives the highest number of visits`, detail: `${tp.views} page views (${r1(tp.share_pct)}% of all page views), average ${dur(tp.avg_time_seconds)} on the page.`, evidence: `${tp.path}: ${tp.views} views`, severity: "info" });
  if (s.scroll && s.scroll.early_leave_pages.length) {
    const e = s.scroll.early_leave_pages[0];
    S.visitor_behavior.push({ title: `Visitors are leaving ${s.scroll.early_leave_pages.length > 1 ? "several pages" : "a page"} before reaching the bottom`, detail: `On ${e.path} only ${r1(e.reach_50_pct)}% of visitors scroll past the halfway point.`, evidence: `${e.path}: 50% scroll reached by ${r1(e.reach_50_pct)}% of ${e.views} views`, severity: "warning" });
  } else if (s.scroll) S.visitor_behavior.push({ title: `${r1(s.scroll.reach_50_pct)}% of page views scroll past the halfway point`, detail: `${r1(s.scroll.reach_100_pct)}% reach the bottom.`, evidence: `scroll 50%: ${r1(s.scroll.reach_50_pct)}%, 100%: ${r1(s.scroll.reach_100_pct)}%`, severity: "info" });

  // Conversion opportunities
  for (const f of s.funnels) {
    if (!f.steps.length || f.steps[0].visitors === 0) continue;
    if (f.worst_drop && f.worst_drop.drop_pct >= 40) S.conversion_opportunities.push({ title: `${f.name}: high drop-off between "${f.worst_drop.from}" and "${f.worst_drop.to}"`, detail: `${r1(f.worst_drop.drop_pct)}% of visitors who reach "${f.worst_drop.from}" do not continue to "${f.worst_drop.to}".`, evidence: `${f.steps.map((x) => `${x.label}: ${x.visitors}`).join(" → ")}`, severity: "warning" });
    else { const last = f.steps[f.steps.length - 1]; S.conversion_opportunities.push({ title: `${f.name}: ${r1(pct(last.visitors, f.steps[0].visitors))}% of visitors complete the funnel`, detail: `${last.visitors} of ${f.steps[0].visitors} visitors reached "${last.label}".`, evidence: `${f.steps.map((x) => `${x.label}: ${x.visitors}`).join(" → ")}`, severity: "info" }); }
  }
  if (!s.funnels.length) S.conversion_opportunities.push({ title: "No funnels defined yet", detail: "Create a funnel (for example landing page → signup click → registration) to find where visitors drop off.", evidence: "0 funnels configured", severity: "info" });
  if (s.events[0]) S.conversion_opportunities.push({ title: `"${s.events[0].name}" is your most triggered event`, detail: `${s.events[0].count} times by ${s.events[0].unique_visitors} visitors.`, evidence: `event ${s.events[0].name}: ${s.events[0].count}`, severity: "info" });

  // Traffic sources
  const top = s.sources[0];
  if (top) {
    const label = top.label === "organic_search" ? "Organic search" : top.label === "direct" ? "Direct traffic" : lab(top.label[0].toUpperCase() + top.label.slice(1));
    S.traffic_source_analysis.push({ title: `${label} is your strongest traffic source`, detail: `${r1(top.share_pct)}% of sessions (${top.sessions}).`, evidence: `${lab(top.label)} sessions ${top.sessions} (${r1(top.share_pct)}%)`, severity: "info" });
  }
  const direct = s.sources.find((x) => x.label === "direct");
  if (direct && direct.share_pct >= 70) S.traffic_source_analysis.push({ title: "Most traffic is direct", detail: "Few visitors arrive from search, social or other sites, so there is room to grow discovery channels.", evidence: `direct sessions ${direct.sessions} (${r1(direct.share_pct)}%)`, severity: "info" });
  if (s.countries[0] && s.countries[0].label !== "Unknown") S.traffic_source_analysis.push({ title: `${s.countries[0].label} sends the most visitors`, detail: `${r1(s.countries[0].share_pct)}% of sessions.`, evidence: `${s.countries[0].label} sessions ${s.countries[0].sessions}`, severity: "info" });

  // Recommendations (each tied to evidence)
  if (c.bounce_rate > 60) S.recommendations.push({ title: "Give visitors a reason to click further", detail: "Add a clear call-to-action and links to related pages on your landing pages.", evidence: `bounce rate ${r1(c.bounce_rate)}%`, severity: "warning" });
  if (s.scroll?.early_leave_pages.length) S.recommendations.push({ title: `Move the key message of ${s.scroll.early_leave_pages[0].path} higher up`, detail: "Most visitors never reach the lower half, so put the important content and call-to-action near the top.", evidence: `${s.scroll.early_leave_pages[0].path}: ${r1(s.scroll.early_leave_pages[0].reach_50_pct)}% reach 50% scroll`, severity: "warning" });
  for (const f of s.funnels) if (f.worst_drop && f.worst_drop.drop_pct >= 40) { S.recommendations.push({ title: `Simplify the step "${f.worst_drop.to}" in ${f.name}`, detail: "Check for friction: extra fields, unclear buttons, slow loading or errors on that step.", evidence: `drop-off ${r1(f.worst_drop.drop_pct)}%`, severity: "warning" }); break; }
  if (dev && dev.label === "mobile" && dev.share_pct >= 50) S.recommendations.push({ title: "Prioritise the mobile experience", detail: "Test your key pages and forms on a phone; most of your audience uses one.", evidence: `mobile sessions ${r1(dev.share_pct)}%`, severity: "info" });
  if (top && top.label === "direct" && top.share_pct >= 70) S.recommendations.push({ title: "Invest in search and social visibility", detail: "Publish shareable content and use UTM-tagged links in campaigns so you can measure what works.", evidence: `direct share ${r1(top.share_pct)}%`, severity: "info" });
  if (ch.visitors_pct !== null && ch.visitors_pct <= -20) S.recommendations.push({ title: "Investigate the traffic drop", detail: "Compare traffic sources for both periods to see which channel declined.", evidence: `visitors ${r1(ch.visitors_pct)}%`, severity: "warning" });
  if (!S.recommendations.length) S.recommendations.push({ title: "Keep collecting data", detail: "Nothing needs urgent attention. Revisit after more traffic has been recorded.", evidence: `${c.sessions} sessions analysed`, severity: "good" });

  const headline = ch.visitors_pct === null ? `${c.unique_visitors} visitors and ${c.sessions} sessions in this period.` : `Traffic ${ch.visitors_pct >= 0 ? "up" : "down"} ${Math.abs(r1(ch.visitors_pct))}% with ${c.unique_visitors} visitors and a ${r1(c.bounce_rate)}% bounce rate.`;
  return { headline, sections: Object.keys(S).map((k) => ({ key: k, title: SECTION_TITLES[k], items: S[k] })) };
}

// ---------------------------------------------------------------- AI prompt + validation
export const SYSTEM_PROMPT = `You are a web analytics assistant. You receive aggregated statistics (no personal data) as JSON.
Write plain-English insights for a website owner. STRICT RULES:
- Use ONLY numbers that appear in the JSON. Never invent, estimate or round to a different value.
- Every item must have: title (short), detail (1-2 sentences), evidence (the exact metric(s) from the JSON), severity ("good" | "info" | "warning").
- Return ONLY JSON: {"headline": string, "sections": [{"key": one of traffic_overview|performance_trends|visitor_behavior|conversion_opportunities|traffic_source_analysis|recommendations, "items": [...]}]}.
- Include all six sections, 1-4 items each. Recommendations must be specific and tied to a metric.
- If data is missing for a section, say so in one item instead of guessing.`;

export function buildPrompt(stats: Stats): string {
  return `Analyse this website's statistics for the period ${stats.range.from.slice(0, 10)} to ${stats.range.to.slice(0, 10)} compared with the previous period.\n\n${JSON.stringify(stats)}`;
}

function numbersIn(v: unknown, out: number[] = []): number[] {
  if (typeof v === "number" && isFinite(v)) out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => numbersIn(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => numbersIn(x, out));
  return out;
}
/** Every number mentioned by the AI must exist in the stats (within rounding). Returns the offending number or null. */
export function findInventedNumber(text: string, stats: Stats): number | null {
  const allowed = numbersIn(stats);
  // dates in the text (2026-12-20) are not statistics
  const cleaned = text.replace(/\d{4}-\d{2}-\d{2}/g, " ").replace(/\b\d+(st|nd|rd|th)\b/g, " ");
  for (const m of cleaned.matchAll(/\d[\d,]*\.?\d*/g)) {
    const n = parseFloat(m[0].replace(/,/g, ""));
    if (!isFinite(n) || n <= 3) continue; // tiny numbers are list sizes ("top 3")
    const ok = allowed.some((a) => Math.abs(a - n) <= 0.51 || (Math.abs(a) > 100 && Math.abs(a - n) / Math.abs(a) < 0.001)) ||
      allowed.some((a) => a >= 60 && (Math.abs(a / 60 - n) <= 0.51)); // minutes derived from seconds
    if (!ok) return n;
  }
  return null;
}

/** Parse + validate the model output. Items containing numbers not in the stats are dropped. */
export function validateAiResult(raw: string, stats: Stats): { result: Result | null; dropped: number; error?: string } {
  let j: unknown;
  try { j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim()); } catch { return { result: null, dropped: 0, error: "AI returned invalid JSON" }; }
  const o = j as { headline?: unknown; sections?: unknown };
  if (!o || typeof o.headline !== "string" || !Array.isArray(o.sections)) return { result: null, dropped: 0, error: "AI response had the wrong shape" };
  let dropped = 0, kept = 0;
  const sections: Section[] = [];
  for (const key of Object.keys(SECTION_TITLES)) {
    const sec = (o.sections as { key?: string; items?: unknown[] }[]).find((s) => s && s.key === key);
    const items: Item[] = [];
    for (const it of (sec?.items ?? []) as Record<string, unknown>[]) {
      if (!it || typeof it.title !== "string" || typeof it.detail !== "string" || typeof it.evidence !== "string") { dropped++; continue; }
      if (findInventedNumber(`${it.title} ${it.detail}`, stats) !== null) { dropped++; continue; }
      items.push({ title: it.title.slice(0, 160), detail: it.detail.slice(0, 400), evidence: it.evidence.slice(0, 300), severity: it.severity === "good" || it.severity === "warning" ? it.severity : "info" });
      kept++;
    }
    sections.push({ key, title: SECTION_TITLES[key], items: items.slice(0, 5) });
  }
  if (kept < 4 || dropped > kept) return { result: null, dropped, error: `AI output rejected (${dropped} items contained numbers not found in your data)` };
  const bad = findInventedNumber(o.headline, stats) !== null;
  return { result: { headline: bad ? "" : o.headline.slice(0, 240), sections }, dropped };
}
