"""Dashboard numbers. Every figure is computed by the PostgreSQL functions in supabase/migrations (real aggregation).
The session runs as the signed-in user, so Row Level Security limits all of it to that user's websites."""
import uuid
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.deps import Scope

BREAKDOWN_DIMENSIONS = {"traffic_source", "device_category", "browser", "os", "country", "referrer_domain", "utm_campaign"}


def _rows(db: Session, sql: str, params: dict) -> list[dict[str, Any]]:
    return [dict(r) for r in db.execute(text(sql), params).mappings()]


def summary(db: Session, sc: Scope) -> dict:
    return db.execute(text("select public.analytics_summary(:site, :start, :end, :tz)"), sc.params()).scalar()


def timeseries(db: Session, sc: Scope) -> list[dict]:
    return _rows(db, "select * from public.analytics_timeseries(:site, :start, :end, :tz, :bucket)", sc.params())


def breakdown(db: Session, sc: Scope, dimension: str, limit: int = 10) -> list[dict]:
    if dimension not in BREAKDOWN_DIMENSIONS:
        raise ValueError("invalid dimension")
    return _rows(db, "select * from public.analytics_breakdown(:site, :start, :end, :dim, :lim)",
                 {**sc.params(), "dim": dimension, "lim": limit})


def top_pages(db: Session, sc: Scope, limit: int = 20) -> list[dict]:
    return _rows(db, "select * from public.analytics_top_pages(:site, :start, :end, :lim)", {**sc.params(), "lim": limit})


# Lists. The explicit join on websites.owner_id is the application-level ownership check (RLS is the second layer).
def visitors(db: Session, sc: Scope, user_id: str, limit: int, offset: int) -> tuple[list[dict], int]:
    where = """from public.visitors v join public.websites w on w.id = v.website_id and w.owner_id = :uid
               where (cast(:site as uuid) is null or v.website_id = :site) and v.last_seen_at >= :start and v.first_seen_at < :end"""
    p = {**sc.params(), "uid": uuid.UUID(user_id)}
    rows = _rows(db, f"select v.* {where} order by v.last_seen_at desc limit :lim offset :off", {**p, "lim": limit, "off": offset})
    total = db.execute(text(f"select count(*) {where}"), p).scalar()
    return rows, int(total)


def sessions(db: Session, sc: Scope, user_id: str, limit: int, offset: int) -> tuple[list[dict], int]:
    where = """from public.sessions s join public.websites w on w.id = s.website_id and w.owner_id = :uid
               where (cast(:site as uuid) is null or s.website_id = :site) and s.started_at >= :start and s.started_at < :end"""
    p = {**sc.params(), "uid": uuid.UUID(user_id)}
    rows = _rows(db, f"select s.* {where} order by s.started_at desc limit :lim offset :off", {**p, "lim": limit, "off": offset})
    total = db.execute(text(f"select count(*) {where}"), p).scalar()
    return rows, int(total)


_EVENT_COLS = "e.id, e.event_type, e.event_name, e.page_path, e.page_title, e.duration_ms, e.scroll_depth, e.element_selector, e.props, e.created_at"


def session_events(db: Session, user_id: str, session_id: uuid.UUID) -> list[dict]:
    return _rows(db, f"""select {_EVENT_COLS} from public.analytics_events e
        join public.websites w on w.id = e.website_id and w.owner_id = :uid
        where e.session_id = :sid and e.event_type <> 'page_leave' order by e.created_at limit 200""",
                 {"uid": uuid.UUID(user_id), "sid": session_id})


def event_occurrences(db: Session, sc: Scope, user_id: str, name: str, limit: int = 50) -> list[dict]:
    return _rows(db, f"""select {_EVENT_COLS} from public.analytics_events e
        join public.websites w on w.id = e.website_id and w.owner_id = :uid
        where e.event_type = 'custom' and e.event_name = :name and (cast(:site as uuid) is null or e.website_id = :site)
          and e.created_at >= :start and e.created_at < :end order by e.created_at desc limit :lim""",
                 {**sc.params(), "uid": uuid.UUID(user_id), "name": name, "lim": limit})


def events_summary(db: Session, sc: Scope) -> list[dict]:
    return _rows(db, "select * from public.events_summary(:site, :start, :end)", sc.params())


def events_trend(db: Session, sc: Scope, name: str) -> list[dict]:
    return _rows(db, "select * from public.events_trend(:site, :name, :start, :end, :tz, :bucket)", {**sc.params(), "name": name})


# Heatmaps + scroll depth
def heatmap_pages(db: Session, sc: Scope) -> list[dict]:
    return _rows(db, "select * from public.heatmap_pages(:site, :start, :end)", sc.params())


def heatmap_clicks(db: Session, sc: Scope, path: str, device: str | None) -> dict:
    return db.execute(text("select public.heatmap_clicks(:site, :path, :start, :end, :device)"),
                      {**sc.params(), "path": path, "device": device}).scalar()


def scroll(db: Session, sc: Scope, device: str | None, path: str | None = None) -> list[dict]:
    return _rows(db, "select * from public.scroll_analytics(:site, :start, :end, :device, :path)",
                 {**sc.params(), "device": device, "path": path})
