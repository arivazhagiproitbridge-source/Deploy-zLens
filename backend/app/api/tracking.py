"""PUBLIC endpoints used by tracker.js. They never return analytics; they only accept events for a valid site key coming
from the website's allowed domain. Everything else in the API requires a signed-in user."""
from fastapi import APIRouter, Depends, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.ratelimit import RateLimiter
from app.database.connection import server_db
from app.services import tracking_service as ts

from fastapi import APIRouter, Depends, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

router = APIRouter(prefix="/api/track", tags=["Tracking (public)"])
_limiter: RateLimiter | None = None


def limiter() -> RateLimiter:
    global _limiter
    if _limiter is None:
        _limiter = RateLimiter(get_settings().track_rate_limit_per_minute, 60)
    return _limiter


def _err(status: int, msg: str) -> JSONResponse:
    return JSONResponse({"ok": False, "error": msg}, status_code=status)


@router.post("", summary="Receive a batch of events from tracker.js", description="Body is JSON sent as text/plain (avoids a CORS preflight and works with sendBeacon).")
async def track(request: Request, db: Session = Depends(server_db)):
    host = ts.origin_host(request.headers.get("origin"), request.headers.get("referer"))
    if not host:
        return _err(400, "missing_origin")
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > ts.MAX_BODY_BYTES:
        return _err(413, "payload too large")
    raw = await request.body()
    payload, error = ts.parse_payload(raw)
    if payload is None:
        return _err(400, error or "invalid payload")
    ip = ts.client_ip(request.headers, request.client.host if request.client else None)
    if not limiter().allow(f"{payload.k}|{ip or '?'}"):
        return _err(429, "rate_limited")

    def work() -> tuple[int, dict]:
        country = ts.country_from_headers(request.headers) or ts.lookup_country(ip, get_settings().geo_provider)
        return ts.ingest(db, payload, host, country)   # the IP is not passed on or stored

    status, body = await run_in_threadpool(work)
    return JSONResponse(body, status_code=status)


@router.get("/config", summary="Tracker bootstrap config (no-code click rules)")
def config(request: Request, k: str = Query(..., pattern=r"^zl_[0-9a-f]{32}$"), db: Session = Depends(server_db)):
    host = ts.origin_host(request.headers.get("origin"), request.headers.get("referer"))
    if not host:
        return _err(400, "missing_origin")
    return ts.tracker_config(db, k, host)

@router.get("/demo-key", summary="Auto-resolve site key for local demo ports")
def demo_key(port: str = Query(..., pattern=r"^\d{2,5}$"), db: Session = Depends(server_db)):
    row = db.execute(
        text(
            "SELECT public_key FROM websites "
            "WHERE allowed_domain = :domain AND tracking_enabled = true "
            "ORDER BY created_at DESC LIMIT 1"
        ),
        {"domain": f"localhost:{port}"},
    ).first()
    return {"site_key": row[0] if row else None}