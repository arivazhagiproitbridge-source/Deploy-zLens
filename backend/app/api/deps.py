"""Shared route dependencies: validated date range + website ownership."""
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import AuthUser, current_user
from app.database.connection import user_db
from app.database.models import Website


def require_website(db: Session, user: AuthUser, website_id: uuid.UUID) -> Website:
    """Ownership check used by every route that receives a website id. A foreign or unknown id is a plain 404."""
    site = db.scalar(select(Website).where(Website.id == website_id, Website.owner_id == uuid.UUID(user.id)))
    if site is None:
        raise HTTPException(404, "Website not found")
    return site


def check_range(start: datetime, end: datetime, tz: str) -> tuple[datetime, datetime]:
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    if end <= start:
        raise HTTPException(422, "'to' must be after 'from'")
    if end - start > timedelta(days=366):
        raise HTTPException(422, "Date range cannot be longer than 366 days")
    try:
        ZoneInfo(tz)
    except Exception:
        raise HTTPException(422, "Unknown time zone")
    return start, end


@dataclass
class Scope:
    """website_id None = all of the signed-in user's websites."""
    site: uuid.UUID | None
    start: datetime
    end: datetime
    tz: str
    bucket: str

    def params(self) -> dict:
        return {"site": self.site, "start": self.start, "end": self.end, "tz": self.tz, "bucket": self.bucket}


def scope(
    website_id: uuid.UUID | None = Query(None, description="Omit for all of your websites"),
    date_from: datetime = Query(..., alias="from", description="ISO timestamp, inclusive"),
    date_to: datetime = Query(..., alias="to", description="ISO timestamp, exclusive"),
    tz: str = Query("UTC", description="IANA time zone used for day/hour buckets"),
    bucket: Literal["hour", "day"] = "day",
    db: Session = Depends(user_db),
    user: AuthUser = Depends(current_user),
) -> Scope:
    start, end = check_range(date_from, date_to, tz)
    if website_id is not None:
        require_website(db, user, website_id)
    return Scope(website_id, start, end, tz, bucket)
