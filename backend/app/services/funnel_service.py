import uuid
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.database.models import Funnel, FunnelStep, Website
from app.schemas.funnel import FunnelIn


def get_owned_funnel(db: Session, user_id: str, funnel_id: uuid.UUID) -> Funnel:
    f = db.scalar(select(Funnel).join(Website, Website.id == Funnel.website_id)
                  .where(Funnel.id == funnel_id, Website.owner_id == uuid.UUID(user_id)))
    if f is None:
        raise HTTPException(404, "Funnel not found")
    return f


def list_funnels(db: Session, website_id: uuid.UUID) -> list[Funnel]:
    return list(db.scalars(select(Funnel).where(Funnel.website_id == website_id).order_by(Funnel.created_at)))


def _set_steps(f: Funnel, body: FunnelIn) -> None:
    # Positions are always saved as 1..N without gaps; the SQL funnel function relies on that.
    f.funnel_steps = [FunnelStep(position=i + 1, label=s.label, step_type=s.step_type, match_value=s.match_value)
                      for i, s in enumerate(body.steps)]


def create_funnel(db: Session, website_id: uuid.UUID, body: FunnelIn) -> Funnel:
    f = Funnel(website_id=website_id, name=body.name.strip())
    _set_steps(f, body)
    db.add(f)
    db.flush()
    db.refresh(f)
    return f


def update_funnel(db: Session, f: Funnel, body: FunnelIn) -> Funnel:
    f.name = body.name.strip()
    f.funnel_steps.clear()
    db.flush()                      # delete the old steps first (unique funnel_id + position)
    _set_steps(f, body)
    db.flush()
    db.refresh(f)
    return f


def results(db: Session, funnel_id: uuid.UUID, start: datetime, end: datetime) -> list[dict]:
    rows = db.execute(text("select * from public.funnel_analytics(:f, :start, :end)"),
                      {"f": funnel_id, "start": start, "end": end}).mappings()
    return [dict(r) for r in rows]
