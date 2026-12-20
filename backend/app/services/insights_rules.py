"""Pure logic for AI insights (no database, no network): rule-based insights, the AI prompt and AI-output validation.
Flow: aggregated stats -> rule-based insights (ALWAYS) -> optional AI rewrite -> validation against the stats."""
import json
import math
import re
from typing import Any

SECTION_TITLES = {
    "traffic_overview": "Traffic overview",
    "performance_trends": "Performance trends",
    "visitor_behavior": "Visitor behavior",
    "conversion_opportunities": "Conversion opportunities",
    "traffic_source_analysis": "Traffic source analysis",
    "recommendations": "Actionable recommendations",
}


def _round_half_up(x: float) -> float:
    return math.floor(x + 0.5)


def r1(n: float) -> float | int:
    """Round to 1 decimal; whole numbers print without '.0' (so the text reads '20%' not '20.0%')."""
    v = _round_half_up(n * 10) / 10
    return int(v) if v == int(v) else v


def pct(a: float, b: float) -> float:
    return (a / b) * 100 if b else 0


def change_pct(cur: float, prev: float) -> float | None:
    return None if prev == 0 else ((cur - prev) / prev) * 100


def lab(s: str) -> str:
    return s.replace("_", " ")


def dur(s: float) -> str:
    return f"{int(_round_half_up(s))}s" if s < 60 else f"{int(s // 60)}m {int(_round_half_up(s % 60))}s"


def item(title: str, detail: str, evidence: str, severity: str) -> dict:
    return {"title": title, "detail": detail, "evidence": evidence, "severity": severity}


def rule_insights(s: dict) -> dict:
    """Deterministic insights. Every item carries the metric it is based on (evidence)."""
    S: dict[str, list[dict]] = {k: [] for k in SECTION_TITLES}
    c, p, ch = s["current"], s["previous"], s["changes"]

    def out(headline: str) -> dict:
        return {"headline": headline, "sections": [{"key": k, "title": SECTION_TITLES[k], "items": S[k]} for k in SECTION_TITLES]}

    if not c["sessions"] > 0:
        S["recommendations"].append(item("Install the tracker and generate some traffic", "Once visitors arrive, zLens can summarise trends here.",
                                         "0 sessions in the selected period", "info"))
        return out("No visitor data in this period yet.")

    # Traffic overview
    if ch["visitors_pct"] is None:
        S["traffic_overview"].append(item("Traffic data is new", f"You had {c['unique_visitors']} unique visitors and {c['page_views']} page views. There is no earlier period to compare with.",
                                          f"unique visitors {c['unique_visitors']}, previous period 0", "info"))
    else:
        up = ch["visitors_pct"] >= 0
        S["traffic_overview"].append(item(
            f"Your website traffic {'increased' if up else 'decreased'} by {abs(r1(ch['visitors_pct']))}%",
            f"{c['unique_visitors']} unique visitors compared with {p['unique_visitors']} in the previous period of the same length.",
            f"unique visitors {c['unique_visitors']} vs {p['unique_visitors']} ({r1(ch['visitors_pct'])}%)",
            "info" if abs(ch["visitors_pct"]) < 5 else ("good" if up else "warning")))
    S["traffic_overview"].append(item(f"{c['sessions']} sessions and {c['page_views']} page views", f"On average each session viewed {r1(c['pages_per_session'])} pages.",
                                      f"sessions {c['sessions']}, page views {c['page_views']}, pages/session {r1(c['pages_per_session'])}", "info"))
    if c["unique_visitors"] > 0:
        S["traffic_overview"].append(item(f"{r1(pct(c['new_visitors'], c['unique_visitors']))}% of visitors are new",
                                          f"{c['new_visitors']} new and {c['returning_visitors']} returning visitors.", f"new {c['new_visitors']}, returning {c['returning_visitors']}", "info"))

    # Performance trends
    if ch["duration_pct"] is not None and abs(ch["duration_pct"]) >= 10:
        S["performance_trends"].append(item(
            f"Average session duration {'grew' if ch['duration_pct'] > 0 else 'shrank'} by {abs(r1(ch['duration_pct']))}%",
            f"Visitors now stay {dur(c['avg_session_seconds'])} on average (was {dur(p['avg_session_seconds'])}).",
            f"avg session {dur(c['avg_session_seconds'])} vs {dur(p['avg_session_seconds'])}", "good" if ch["duration_pct"] > 0 else "warning"))
    else:
        S["performance_trends"].append(item(f"Average session lasts {dur(c['avg_session_seconds'])}", "This is roughly in line with the previous period.",
                                            f"avg session {dur(c['avg_session_seconds'])}", "info"))
    bp = ch["bounce_points"]
    S["performance_trends"].append(item(
        f"Bounce rate is {r1(c['bounce_rate'])}%",
        "A bounce is a visit with only one page view." if bp is None
        else f"That is {abs(r1(bp))} percentage points {'higher' if bp > 0 else 'lower'} than before.",
        f"bounce rate {r1(c['bounce_rate'])}% vs {r1(p['bounce_rate'])}%",
        "warning" if c["bounce_rate"] > 70 else "good" if c["bounce_rate"] < 40 else "info"))
    if ch["page_views_pct"] is not None:
        S["performance_trends"].append(item(f"Page views {'up' if ch['page_views_pct'] >= 0 else 'down'} {abs(r1(ch['page_views_pct']))}%",
                                            f"{c['page_views']} page views vs {p['page_views']} before.", f"page views {c['page_views']} vs {p['page_views']}",
                                            "good" if ch["page_views_pct"] >= 0 else "warning"))

    # Visitor behavior
    dev = s["devices"][0] if s["devices"] else None
    if dev and dev["share_pct"] >= 50:
        S["visitor_behavior"].append(item(f"{lab(dev['label'])} users represent the majority of your visitors", f"{r1(dev['share_pct'])}% of sessions come from {lab(dev['label'])} devices.",
                                          f"{lab(dev['label'])} sessions {dev['sessions']} ({r1(dev['share_pct'])}%)", "info"))
    elif dev:
        S["visitor_behavior"].append(item(f"{lab(dev['label'])} is your most common device", f"{r1(dev['share_pct'])}% of sessions; no single device type is a majority.",
                                          f"{lab(dev['label'])} sessions {dev['sessions']} ({r1(dev['share_pct'])}%)", "info"))
    tp = s["top_pages"][0] if s["top_pages"] else None
    if tp:
        S["visitor_behavior"].append(item(f"{'Your homepage' if tp['path'] == '/' else tp['path']} receives the highest number of visits",
                                          f"{tp['views']} page views ({r1(tp['share_pct'])}% of all page views), average {dur(tp['avg_time_seconds'])} on the page.",
                                          f"{tp['path']}: {tp['views']} views", "info"))
    sc = s.get("scroll")
    if sc and sc["early_leave_pages"]:
        e = sc["early_leave_pages"][0]
        S["visitor_behavior"].append(item(f"Visitors are leaving {'several pages' if len(sc['early_leave_pages']) > 1 else 'a page'} before reaching the bottom",
                                          f"On {e['path']} only {r1(e['reach_50_pct'])}% of visitors scroll past the halfway point.",
                                          f"{e['path']}: 50% scroll reached by {r1(e['reach_50_pct'])}% of {e['views']} views", "warning"))
    elif sc:
        S["visitor_behavior"].append(item(f"{r1(sc['reach_50_pct'])}% of page views scroll past the halfway point", f"{r1(sc['reach_100_pct'])}% reach the bottom.",
                                          f"scroll 50%: {r1(sc['reach_50_pct'])}%, 100%: {r1(sc['reach_100_pct'])}%", "info"))

    # Conversion opportunities
    for f in s["funnels"]:
        if not f["steps"] or f["steps"][0]["visitors"] == 0:
            continue
        chain = " → ".join(f"{x['label']}: {x['visitors']}" for x in f["steps"])
        wd = f["worst_drop"]
        if wd and wd["drop_pct"] >= 40:
            S["conversion_opportunities"].append(item(f"{f['name']}: high drop-off between \"{wd['from']}\" and \"{wd['to']}\"",
                                                      f"{r1(wd['drop_pct'])}% of visitors who reach \"{wd['from']}\" do not continue to \"{wd['to']}\".", chain, "warning"))
        else:
            last = f["steps"][-1]
            S["conversion_opportunities"].append(item(f"{f['name']}: {r1(pct(last['visitors'], f['steps'][0]['visitors']))}% of visitors complete the funnel",
                                                      f"{last['visitors']} of {f['steps'][0]['visitors']} visitors reached \"{last['label']}\".", chain, "info"))
    if not s["funnels"]:
        S["conversion_opportunities"].append(item("No funnels defined yet", "Create a funnel (for example landing page → signup click → registration) to find where visitors drop off.",
                                                  "0 funnels configured", "info"))
    if s["events"]:
        e0 = s["events"][0]
        S["conversion_opportunities"].append(item(f"\"{e0['name']}\" is your most triggered event", f"{e0['count']} times by {e0['unique_visitors']} visitors.",
                                                  f"event {e0['name']}: {e0['count']}", "info"))

    # Traffic sources
    top = s["sources"][0] if s["sources"] else None
    if top:
        name = "Organic search" if top["label"] == "organic_search" else "Direct traffic" if top["label"] == "direct" else lab(top["label"][0].upper() + top["label"][1:])
        S["traffic_source_analysis"].append(item(f"{name} is your strongest traffic source", f"{r1(top['share_pct'])}% of sessions ({top['sessions']}).",
                                                 f"{lab(top['label'])} sessions {top['sessions']} ({r1(top['share_pct'])}%)", "info"))
    direct = next((x for x in s["sources"] if x["label"] == "direct"), None)
    if direct and direct["share_pct"] >= 70:
        S["traffic_source_analysis"].append(item("Most traffic is direct", "Few visitors arrive from search, social or other sites, so there is room to grow discovery channels.",
                                                 f"direct sessions {direct['sessions']} ({r1(direct['share_pct'])}%)", "info"))
    if s["countries"] and s["countries"][0]["label"] != "Unknown":
        c0 = s["countries"][0]
        S["traffic_source_analysis"].append(item(f"{c0['label']} sends the most visitors", f"{r1(c0['share_pct'])}% of sessions.", f"{c0['label']} sessions {c0['sessions']}", "info"))

    # Recommendations (each tied to evidence)
    R = S["recommendations"]
    if c["bounce_rate"] > 60:
        R.append(item("Give visitors a reason to click further", "Add a clear call-to-action and links to related pages on your landing pages.", f"bounce rate {r1(c['bounce_rate'])}%", "warning"))
    if sc and sc["early_leave_pages"]:
        e = sc["early_leave_pages"][0]
        R.append(item(f"Move the key message of {e['path']} higher up", "Most visitors never reach the lower half, so put the important content and call-to-action near the top.",
                      f"{e['path']}: {r1(e['reach_50_pct'])}% reach 50% scroll", "warning"))
    for f in s["funnels"]:
        wd = f["worst_drop"]
        if wd and wd["drop_pct"] >= 40:
            R.append(item(f"Simplify the step \"{wd['to']}\" in {f['name']}", "Check for friction: extra fields, unclear buttons, slow loading or errors on that step.", f"drop-off {r1(wd['drop_pct'])}%", "warning"))
            break
    if dev and dev["label"] == "mobile" and dev["share_pct"] >= 50:
        R.append(item("Prioritise the mobile experience", "Test your key pages and forms on a phone; most of your audience uses one.", f"mobile sessions {r1(dev['share_pct'])}%", "info"))
    if top and top["label"] == "direct" and top["share_pct"] >= 70:
        R.append(item("Invest in search and social visibility", "Publish shareable content and use UTM-tagged links in campaigns so you can measure what works.", f"direct share {r1(top['share_pct'])}%", "info"))
    if ch["visitors_pct"] is not None and ch["visitors_pct"] <= -20:
        R.append(item("Investigate the traffic drop", "Compare traffic sources for both periods to see which channel declined.", f"visitors {r1(ch['visitors_pct'])}%", "warning"))
    if not R:
        R.append(item("Keep collecting data", "Nothing needs urgent attention. Revisit after more traffic has been recorded.", f"{c['sessions']} sessions analysed", "good"))

    if ch["visitors_pct"] is None:
        headline = f"{c['unique_visitors']} visitors and {c['sessions']} sessions in this period."
    else:
        headline = f"Traffic {'up' if ch['visitors_pct'] >= 0 else 'down'} {abs(r1(ch['visitors_pct']))}% with {c['unique_visitors']} visitors and a {r1(c['bounce_rate'])}% bounce rate."
    return out(headline)


# ---------------------------------------------------------------- AI prompt + validation
SYSTEM_PROMPT = """You are a web analytics assistant. You receive aggregated statistics (no personal data) as JSON.
Write plain-English insights for a website owner. STRICT RULES:
- Use ONLY numbers that appear in the JSON. Never invent, estimate or round to a different value.
- Every item must have: title (short), detail (1-2 sentences), evidence (the exact metric(s) from the JSON), severity ("good" | "info" | "warning").
- Return ONLY JSON: {"headline": string, "sections": [{"key": one of traffic_overview|performance_trends|visitor_behavior|conversion_opportunities|traffic_source_analysis|recommendations, "items": [...]}]}.
- Include all six sections, 1-4 items each. Recommendations must be specific and tied to a metric.
- If data is missing for a section, say so in one item instead of guessing."""


def build_prompt(stats: dict) -> str:
    return (f"Analyse this website's statistics for the period {stats['range']['from'][:10]} to {stats['range']['to'][:10]} "
            f"compared with the previous period.\n\n{json.dumps(stats, separators=(',', ':'))}")


def _numbers_in(v: Any, out: list[float] | None = None) -> list[float]:
    out = [] if out is None else out
    if isinstance(v, bool):
        return out
    if isinstance(v, (int, float)):
        if math.isfinite(v):
            out.append(float(v))
    elif isinstance(v, list):
        for x in v:
            _numbers_in(x, out)
    elif isinstance(v, dict):
        for x in v.values():
            _numbers_in(x, out)
    return out


def find_invented_number(text: str, stats: dict) -> float | None:
    """Every number mentioned by the AI must exist in the stats (within rounding). Returns the offending number or None."""
    allowed = _numbers_in(stats)
    cleaned = re.sub(r"\b\d+(st|nd|rd|th)\b", " ", re.sub(r"\d{4}-\d{2}-\d{2}", " ", text))   # dates / ordinals are not statistics
    for m in re.finditer(r"\d[\d,]*\.?\d*", cleaned):
        try:
            n = float(m.group(0).replace(",", ""))
        except ValueError:
            continue
        if n <= 3:      # tiny numbers are list sizes ("top 3")
            continue
        ok = any(abs(a - n) <= 0.51 or (abs(a) > 100 and abs(a - n) / abs(a) < 0.001) for a in allowed) or \
            any(a >= 60 and abs(a / 60 - n) <= 0.51 for a in allowed)    # minutes derived from seconds
        if not ok:
            return n
    return None


def validate_ai_result(raw: str, stats: dict) -> tuple[dict | None, int, str | None]:
    """Parse + validate the model output. Items containing numbers not in the stats are dropped.
    Returns (result, dropped_count, error)."""
    try:
        j = json.loads(re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip()))
    except ValueError:
        return None, 0, "AI returned invalid JSON"
    if not isinstance(j, dict) or not isinstance(j.get("headline"), str) or not isinstance(j.get("sections"), list):
        return None, 0, "AI response had the wrong shape"
    dropped = kept = 0
    sections = []
    for key, title in SECTION_TITLES.items():
        sec = next((x for x in j["sections"] if isinstance(x, dict) and x.get("key") == key), None)
        items = []
        for it in (sec.get("items") if sec and isinstance(sec.get("items"), list) else []):
            if not isinstance(it, dict) or not all(isinstance(it.get(f), str) for f in ("title", "detail", "evidence")):
                dropped += 1
                continue
            if find_invented_number(f"{it['title']} {it['detail']}", stats) is not None:
                dropped += 1
                continue
            sev = it.get("severity")
            items.append({"title": it["title"][:160], "detail": it["detail"][:400], "evidence": it["evidence"][:300],
                          "severity": sev if sev in ("good", "warning") else "info"})
            kept += 1
        sections.append({"key": key, "title": title, "items": items[:5]})
    if kept < 4 or dropped > kept:
        return None, dropped, f"AI output rejected ({dropped} items contained numbers not found in your data)"
    bad = find_invented_number(j["headline"], stats) is not None
    return {"headline": "" if bad else j["headline"][:240], "sections": sections}, dropped, None
