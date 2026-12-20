"""Builds the compact, aggregated (non-personal) statistics, then produces insights:
rules first (always available) -> optional AI -> validated against the stats -> cached + stored."""
import hashlib
import json
import logging
import uuid
from datetime import datetime, timedelta, timezone

import pycountry
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import Scope
from app.core.config import Settings
from app.database.models import AiInsight, Website
from app.services import analytics_service as an
from app.services import funnel_service
from app.services.ai_provider import generate, read_ai_config
from app.services.insights_rules import SYSTEM_PROMPT, build_prompt, change_pct, pct, r1, rule_insights, validate_ai_result

log = logging.getLogger("zlens.insights")


def _round1(n: float | None) -> float | None:
    return None if n is None else r1(n)


def country_name(code: str) -> str:
    if len(code) == 2 and code.isalpha():
        c = pycountry.countries.get(alpha_2=code.upper())
        if c:
            return getattr(c, "common_name", None) or c.name
    return code


def _share(rows: list[dict], fmt=lambda s: s) -> list[dict]:
    total = sum(r["sessions"] for r in rows)
    return [{"label": fmt(r["label"]), "sessions": r["sessions"], "share_pct": r1(pct(r["sessions"], total))} for r in rows]


def build_stats(db: Session, sc: Scope, site_name: str) -> dict:
    length = sc.end - sc.start
    prev = Scope(sc.site, sc.start - length, sc.start, sc.tz, sc.bucket)
    cur, previous = an.summary(db, sc), an.summary(db, prev)
    sources = an.breakdown(db, sc, "traffic_source", 6)
    devices = an.breakdown(db, sc, "device_category", 4)
    countries = an.breakdown(db, sc, "country", 5)
    pages = an.top_pages(db, sc, 5)
    scroll = an.scroll(db, sc, None)
    events = an.events_summary(db, sc)

    total_views = sum(r["page_views"] for r in scroll)

    def reach(k: str) -> float:
        return r1(pct(sum(r[k] for r in scroll), total_views))

    funnels = []
    if sc.site:
        for f in funnel_service.list_funnels(db, sc.site)[:5]:
            rows = funnel_service.results(db, f.id, sc.start, sc.end)
            steps = [{"label": r["label"], "visitors": r["visitors"],
                      "continue_pct": None if i == 0 else r1(pct(r["visitors"], rows[i - 1]["visitors"]))} for i, r in enumerate(rows)]
            worst = None
            for i in range(1, len(steps)):
                if rows[i - 1]["visitors"] > 0:
                    d = r1(100 - pct(steps[i]["visitors"], rows[i - 1]["visitors"]))
                    if worst is None or d > worst["drop_pct"]:
                        worst = {"from": steps[i - 1]["label"], "to": steps[i]["label"], "drop_pct": d}
            funnels.append({"name": f.name, "steps": steps, "worst_drop": worst})

    return {
        "site": site_name,
        "range": {"from": sc.start.isoformat(), "to": sc.end.isoformat(), "days": round(length.total_seconds() / 86400)},
        "current": cur, "previous": previous,
        "changes": {
            "visitors_pct": _round1(change_pct(cur["unique_visitors"], previous["unique_visitors"])),
            "page_views_pct": _round1(change_pct(cur["page_views"], previous["page_views"])),
            "sessions_pct": _round1(change_pct(cur["sessions"], previous["sessions"])),
            "duration_pct": _round1(change_pct(cur["avg_session_seconds"], previous["avg_session_seconds"])),
            "bounce_points": r1(cur["bounce_rate"] - previous["bounce_rate"]) if previous["sessions"] > 0 else None,
        },
        "sources": _share(sources), "devices": _share(devices), "countries": _share(countries, country_name),
        "top_pages": [{"path": p["page_path"], "views": p["page_views"], "share_pct": r1(pct(p["page_views"], cur["page_views"])),
                       "avg_time_seconds": round(float(p["avg_time_seconds"]))} for p in pages],
        "scroll": {
            "reach_25_pct": reach("reached_25"), "reach_50_pct": reach("reached_50"), "reach_75_pct": reach("reached_75"), "reach_100_pct": reach("reached_100"),
            "early_leave_pages": [{"path": r["page_path"], "views": r["page_views"], "reach_50_pct": r1(pct(r["reached_50"], r["page_views"]))}
                                  for r in scroll if r["page_views"] >= 3 and pct(r["reached_50"], r["page_views"]) < 40][:3],
        } if total_views > 0 else None,
        "funnels": funnels,
        "events": [{"name": e["event_name"], "count": e["event_count"], "unique_visitors": e["unique_visitors"]} for e in events[:5]],
    }


def stats_hash(stats: dict) -> str:
    """Cache key: identical statistics (ignoring the exact timestamps) produce the same hash."""
    key = {**stats, "range": {"days": stats["range"]["days"]}}
    return hashlib.sha256(json.dumps(key, sort_keys=True, default=str).encode()).hexdigest()


def _site_filter(site: uuid.UUID | None):
    return AiInsight.website_id == site if site else AiInsight.website_id.is_(None)


def _from_row(row: AiInsight, stats: dict | None = None, cached: bool = True) -> dict:
    out = {**row.content, "source": row.source, "provider": row.provider, "cached": cached, "generated_at": row.created_at.isoformat()}
    if stats is not None:
        out["stats"] = stats
    return out


def latest(db: Session, user_id: str, site: uuid.UUID | None) -> dict | None:
    row = db.scalar(select(AiInsight).where(AiInsight.owner_id == uuid.UUID(user_id), _site_filter(site))
                    .order_by(AiInsight.created_at.desc()).limit(1))
    return _from_row(row) if row else None


def generate_insights(db: Session, settings: Settings, user_id: str, sc: Scope, site: Website | None, force: bool) -> dict:
    stats = build_stats(db, sc, site.name if site else "All websites")
    digest = stats_hash(stats)
    owner = uuid.UUID(user_id)

    if not force:   # reuse a recent identical answer instead of calling the AI again
        since = datetime.now(timezone.utc) - timedelta(hours=settings.insights_cache_hours)
        hit = db.scalar(select(AiInsight).where(AiInsight.owner_id == owner, AiInsight.input_hash == digest,
                                                AiInsight.created_at >= since, _site_filter(sc.site))
                        .order_by(AiInsight.created_at.desc()).limit(1))
        if hit:
            return _from_row(hit, stats)

    result = rule_insights(stats)
    source, provider, ai_error = "rules", None, None
    cfg = read_ai_config(settings)
    if cfg is None:
        ai_error = "No AI provider configured (AI_PROVIDER / AI_API_KEY in backend/.env). Showing rule-based insights."
    elif stats["current"]["sessions"] > 0:
        try:
            text = generate(cfg, SYSTEM_PROMPT, build_prompt(stats))
            ai, dropped, err = validate_ai_result(text, stats)
            if ai:
                result = {"headline": ai["headline"] or result["headline"], "sections": ai["sections"]}
                source, provider = "ai", f"{cfg.provider}:{cfg.model}"
                if dropped:
                    ai_error = f"{dropped} AI-written item(s) were discarded because they contained numbers that are not in your data."
            else:
                ai_error = f"{err or 'AI output was not usable'}. Showing rule-based insights."
        except Exception as e:   # network error, quota, timeout...: never break the dashboard
            ai_error = f"AI provider failed ({e}). Showing rule-based insights."

    content = {**result, "ai_error": ai_error}
    row = AiInsight(website_id=sc.site, owner_id=owner, range_from=sc.start, range_to=sc.end,
                    source=source, provider=provider, input_hash=digest, content=content)
    try:
        db.add(row)
        db.commit()
    except Exception:
        db.rollback()
        log.exception("could not store insight history")
        return {**content, "source": source, "provider": provider, "cached": False,
                "generated_at": datetime.now(timezone.utc).isoformat(), "stats": stats}
    return _from_row(row, stats, cached=False)
