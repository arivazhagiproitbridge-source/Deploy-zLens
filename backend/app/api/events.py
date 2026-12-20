import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import Scope, require_website, scope
from app.core.security import AuthUser, current_user
from app.database.connection import user_db
from app.database.models import CustomEventDefinition, Website
from app.schemas.analytics import EventRow, EventSummary, EventTrend
from app.schemas.event import EventDefinitionIn, EventDefinitionOut
from app.services import analytics_service as an

router = APIRouter(prefix="/api/events", tags=["Custom events"])


@router.get("", response_model=list[EventSummary], summary="Custom events: count and unique visitors per event name")
def events(sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.events_summary(db, sc)


@router.get("/trend", response_model=list[EventTrend], summary="Trend of one custom event")
def trend(name: str = Query(..., max_length=64), sc: Scope = Depends(scope), db: Session = Depends(user_db)):
    return an.events_trend(db, sc, name)


@router.get("/occurrences", response_model=list[EventRow], summary="Latest occurrences of one custom event")
def occurrences(name: str = Query(..., max_length=64), sc: Scope = Depends(scope), db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    return an.event_occurrences(db, sc, user.id, name)


@router.get("/definitions", response_model=list[EventDefinitionOut], summary="No-code event rules of a website")
def definitions(website_id: uuid.UUID, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    require_website(db, user, website_id)
    return db.scalars(select(CustomEventDefinition).where(CustomEventDefinition.website_id == website_id).order_by(CustomEventDefinition.created_at)).all()


@router.post("/definitions", response_model=EventDefinitionOut, status_code=201, summary="Add a no-code rule: fire an event when a CSS selector is clicked")
def add_definition(body: EventDefinitionIn, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    require_website(db, user, body.website_id)
    d = CustomEventDefinition(website_id=body.website_id, name=body.name, click_selector=(body.click_selector or "").strip() or None,
                              description=(body.description or "").strip() or None)
    db.add(d)
    db.flush()
    db.refresh(d)
    db.commit()
    return d


@router.delete("/definitions/{definition_id}", status_code=204, summary="Delete a rule")
def delete_definition(definition_id: uuid.UUID, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    d = db.scalar(select(CustomEventDefinition).join(Website, Website.id == CustomEventDefinition.website_id)
                  .where(CustomEventDefinition.id == definition_id, Website.owner_id == uuid.UUID(user.id)))
    if d is None:
        raise HTTPException(404, "Rule not found")
    db.delete(d)
    db.commit()
    return Response(status_code=204)
