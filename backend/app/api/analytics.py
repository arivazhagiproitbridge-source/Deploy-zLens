import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.deps import Scope, scope
from app.core.security import AuthUser, current_user
from app.database.connection import user_db
from app.schemas.analytics import BreakdownRow, EventRow, Paged, SeriesPoint, SessionRow, Summary, TopPage, VisitorRow
from app.services import analytics_service as an

router = APIRouter(prefix="/api/analytics", tags=["Analytics"])


@router.get("/overview", response_model=Summary, summary="Metric cards: page views, visitors, sessions, bounce rate, time on page...")
def overview(sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.summary(db, sc)


@router.get("/timeseries", response_model=list[SeriesPoint], summary="Visitors / page views / sessions over time")
def timeseries(sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.timeseries(db, sc)


@router.get("/traffic", response_model=list[BreakdownRow], summary="Traffic sources")
def traffic(limit: int = Query(10, ge=1, le=50), sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.breakdown(db, sc, "traffic_source", limit)


@router.get("/devices", response_model=list[BreakdownRow], summary="Device categories")
def devices(limit: int = Query(10, ge=1, le=50), sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.breakdown(db, sc, "device_category", limit)


@router.get("/browsers", response_model=list[BreakdownRow], summary="Browsers")
def browsers(limit: int = Query(10, ge=1, le=50), sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.breakdown(db, sc, "browser", limit)


@router.get("/countries", response_model=list[BreakdownRow], summary="Countries")
def countries(limit: int = Query(10, ge=1, le=50), sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.breakdown(db, sc, "country", limit)


@router.get("/breakdown", response_model=list[BreakdownRow], summary="Any breakdown dimension (os, referrer_domain, utm_campaign, ...)")
def breakdown(dimension: str, limit: int = Query(10, ge=1, le=50), sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    if dimension not in an.BREAKDOWN_DIMENSIONS:
        raise HTTPException(422, f"dimension must be one of: {', '.join(sorted(an.BREAKDOWN_DIMENSIONS))}")
    return an.breakdown(db, sc, dimension, limit)


@router.get("/pages", response_model=list[TopPage], summary="Top pages")
def pages(limit: int = Query(20, ge=1, le=100), sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.top_pages(db, sc, limit)


@router.get("/visitors", response_model=Paged[VisitorRow], summary="Anonymous visitors active in the period")
def visitors(page: int = Query(0, ge=0), page_size: int = Query(25, ge=1, le=100), sc: Scope = Depends(scope),
             db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    rows, total = an.visitors(db, sc, user.id, page_size, page * page_size)
    return {"rows": rows, "count": total}


@router.get("/sessions", response_model=Paged[SessionRow], summary="Sessions started in the period")
def sessions(page: int = Query(0, ge=0), page_size: int = Query(25, ge=1, le=100), sc: Scope = Depends(scope),
             db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    rows, total = an.sessions(db, sc, user.id, page_size, page * page_size)
    return {"rows": rows, "count": total}


@router.get("/sessions/{session_id}/events", response_model=list[EventRow], summary="Timeline of one session")
def session_events(session_id: uuid.UUID, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    return an.session_events(db, user.id, session_id)
