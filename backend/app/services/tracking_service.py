"""Public tracking: payload validation, origin/country detection and the call to the ingest SQL function."""
import json
import re
import threading
import time
from urllib.parse import urlparse

import httpx
from typing import Any

from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import text
from sqlalchemy.orm import Session

MAX_BODY_BYTES = 1_000_000
MAX_EVENTS_PER_BATCH = 50
EVENT_TYPES = {"pageview", "page_leave", "click", "scroll", "custom", "heartbeat"}
KEY_RE = re.compile(r"^zl_[0-9a-f]{32}$")


class TrackPayload(BaseModel):
    k: str
    ctx: dict
    events: list[Any] = Field(min_length=1, max_length=MAX_EVENTS_PER_BATCH)   # junk entries are skipped, not fatal

    @field_validator("k")
    @classmethod
    def _key(cls, v: str) -> str:
        if not KEY_RE.match(v):
            raise ValueError("invalid key")
        return v

    @field_validator("ctx")
    @classmethod
    def _ctx(cls, v: dict) -> dict:
        for f in ("vid", "sid"):
            if not isinstance(v.get(f), str) or not 8 <= len(v[f]) <= 64:
                raise ValueError(f"invalid {f}")
        return v


def parse_payload(raw: bytes) -> tuple[TrackPayload | None, str | None]:
    """Returns (payload, None) or (None, error message). The database validates every field again."""
    if len(raw) > MAX_BODY_BYTES:
        return None, "payload too large"
    try:
        body = json.loads(raw)
    except ValueError:
        return None, "invalid json"
    if not isinstance(body, dict):
        return None, "invalid payload"
    if not isinstance(body.get("k"), str) or not KEY_RE.match(body["k"]):
        return None, "invalid key"
    try:
        payload = TrackPayload.model_validate(body)
    except ValidationError as e:
        loc = e.errors()[0]["loc"]
        return None, f"invalid {loc[0]}" if loc else "invalid payload"
    payload.events = [e for e in payload.events if isinstance(e, dict) and isinstance(e.get("type"), str) and e["type"] in EVENT_TYPES]
    if not payload.events:
        return None, "no valid events"
    return payload, None


def origin_host(origin: str | None, referer: str | None) -> str | None:
    """Host (with port) of the page that sent the request, from Origin (preferred) or Referer."""
    for v in (origin, referer):
        if not v or v == "null":
            continue
        try:
            netloc = urlparse(v).netloc.lower()
        except ValueError:
            continue
        if netloc:
            return netloc
    return None


def country_from_headers(headers) -> str | None:
    c = headers.get("cf-ipcountry") or headers.get("x-vercel-ip-country") or headers.get("x-country-code")
    return c.upper() if c and re.fullmatch(r"[A-Za-z]{2}", c) and c.upper() != "XX" else None


def client_ip(headers, fallback: str | None) -> str | None:
    fwd = (headers.get("x-forwarded-for") or "").split(",")[0].strip()
    return headers.get("cf-connecting-ip") or headers.get("x-real-ip") or fwd or fallback


_geo_cache: dict[str, tuple[str | None, float]] = {}
_geo_lock = threading.Lock()


def lookup_country(ip: str | None, provider: str) -> str | None:
    """Best-effort country from an external provider. The IP is used for this one lookup only and is never stored."""
    if not ip or provider == "none":
        return None
    now = time.time()
    with _geo_lock:
        hit = _geo_cache.get(ip)
        if hit and hit[1] > now:
            return hit[0]
    country = None
    try:
        r = httpx.get(f"https://ipwho.is/{ip}", params={"fields": "success,country_code"}, timeout=1.5)
        j = r.json()
        if j.get("success") and isinstance(j.get("country_code"), str):
            country = j["country_code"].upper()
    except Exception:
        pass  # geolocation is optional
    with _geo_lock:
        if len(_geo_cache) > 5000:
            _geo_cache.clear()
        _geo_cache[ip] = (country, now + 6 * 3600)
    return country


STATUS_FOR_ERROR = {"invalid_key": 404, "domain_not_allowed": 403, "tracking_disabled": 403, "session_not_found": 409}


def ingest(db: Session, payload: TrackPayload, host: str, country: str | None) -> tuple[int, dict]:
    result = db.execute(
        text("select public.ingest_events(:k, :host, cast(:ctx as jsonb), cast(:events as jsonb), :country)"),
        {"k": payload.k, "host": host, "ctx": json.dumps(payload.ctx), "events": json.dumps(payload.events), "country": country},
    ).scalar()
    db.commit()
    if result and result.get("ok"):
        return 200, result
    return STATUS_FOR_ERROR.get((result or {}).get("error"), 422), result or {"ok": False}


def tracker_config(db: Session, key: str, host: str) -> dict:
    return db.execute(text("select public.tracker_config(:k, :h)"), {"k": key, "h": host}).scalar()
