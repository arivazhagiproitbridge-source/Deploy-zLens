"""zLens API.  Run:  uvicorn app.main:app --reload     Docs: http://localhost:8000/docs"""
import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.api import analytics, auth, events, funnels, heatmaps, insights, tracking, websites
from app.core.config import get_settings
from app.database.connection import get_engine

log = logging.getLogger("zlens")
STATIC = Path(__file__).parent / "static"

app = FastAPI(
    title="zLens API", version="1.0.0",
    description="Website analytics. Dashboard endpoints need a Supabase access token (Authorize button, paste the token). "
                "The /api/track endpoints are public and are used by tracker.js.",
)

settings = get_settings()
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origin_list, allow_methods=["*"], allow_headers=["*"], max_age=600)


@app.middleware("http")
async def open_cors_for_tracking(request: Request, call_next):
    """The tracker runs on ANY customer website, so /api/track must be callable cross-origin. No cookies are used,
    so this is safe; real protection = site key + allowed domain + rate limit. Everything else keeps the strict list above."""
    if not request.url.path.startswith("/api/track"):
        return await call_next(request)
    origin = request.headers.get("origin")
    headers = {"Access-Control-Allow-Origin": origin or "*", "Vary": "Origin"}
    if request.method == "OPTIONS":
        return JSONResponse(None, status_code=204, headers={**headers, "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
                                                            "Access-Control-Allow-Headers": "content-type", "Access-Control-Max-Age": "86400"})
    response = await call_next(request)
    response.headers.update(headers)
    return response


@app.exception_handler(DBAPIError)
async def database_error(_: Request, exc: DBAPIError):
    """Turn database rule violations into clean 4xx answers; never leak SQL or connection details."""
    code = getattr(exc.orig, "sqlstate", None)
    msg = getattr(getattr(exc.orig, "diag", None), "message_primary", None)
    if code == "23505":
        return JSONResponse({"detail": "That already exists."}, status_code=409)
    if code == "23503":
        return JSONResponse({"detail": "Related item not found."}, status_code=409)
    if code in ("23514", "22P02", "22007", "22023") or (code or "").startswith("22"):
        return JSONResponse({"detail": "Invalid value."}, status_code=422)
    if code == "P0001" and msg:        # our own validation triggers ("raise exception")
        return JSONResponse({"detail": msg}, status_code=422)
    log.exception("database error (sqlstate %s)", code)
    return JSONResponse({"detail": "Database error. Please try again."}, status_code=500)


for r in (auth, websites, tracking, analytics, heatmaps, events, funnels, insights):
    app.include_router(r.router)


@app.get("/tracker.js", include_in_schema=False)
def tracker_js():
    """The tracking SDK. Customers install it with a single <script> tag that points here."""
    return FileResponse(STATIC / "tracker.js", media_type="application/javascript",
                        headers={"Cache-Control": "public, max-age=3600", "Cross-Origin-Resource-Policy": "cross-origin"})


@app.get("/api/health", tags=["Health"], summary="Is the API (and its database) up?")
def health():
    try:
        with get_engine().connect() as c:
            c.execute(text("select 1"))
        return {"status": "ok", "database": "ok"}
    except Exception:
        log.exception("health check: database unreachable")
        return JSONResponse({"status": "degraded", "database": "unreachable"}, status_code=503)


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/docs")
