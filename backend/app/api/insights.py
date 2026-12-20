import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import Scope, check_range, require_website
from app.core.config import Settings, get_settings
from app.core.security import AuthUser, current_user
from app.database.connection import user_db
from app.schemas.insight import GenerateInsightsIn
from app.services import insights_service as isv

router = APIRouter(prefix="/api/insights", tags=["AI insights"])


@router.post("/generate", summary="Generate insights (AI if configured, otherwise rule-based)")
def generate(body: GenerateInsightsIn, db: Session = Depends(user_db), user: AuthUser = Depends(current_user),
             settings: Settings = Depends(get_settings)):
    start, end = check_range(body.date_from, body.date_to, body.tz)
    site = require_website(db, user, body.website_id) if body.website_id else None
    sc = Scope(body.website_id, start, end, body.tz, "day")
    return isv.generate_insights(db, settings, user.id, sc, site, body.force)


@router.get("", summary="Most recent saved insights (null if none yet)")
def latest(website_id: uuid.UUID | None = Query(None), db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    if website_id:
        require_website(db, user, website_id)
    return isv.latest(db, user.id, website_id)
