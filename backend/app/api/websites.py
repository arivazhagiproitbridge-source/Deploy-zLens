import uuid

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import require_website
from app.core.security import AuthUser, current_user
from app.database.connection import user_db
from app.database.models import Website
from app.schemas.website import WebsiteCreate, WebsiteOut, WebsiteUpdate

router = APIRouter(prefix="/api/websites", tags=["Websites"])


@router.get("", response_model=list[WebsiteOut], summary="My websites")
def list_websites(db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    return db.scalars(select(Website).where(Website.owner_id == uuid.UUID(user.id)).order_by(Website.created_at)).all()


@router.post("", response_model=WebsiteOut, status_code=201, summary="Register a website (generates its public site key)")
def create_website(body: WebsiteCreate, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    site = Website(owner_id=uuid.UUID(user.id), name=body.name, url=body.url, description=body.description, timezone=body.timezone,
                   allowed_domain=body.resolved_domain(), tracking_enabled=body.tracking_enabled)
    db.add(site)
    db.flush()          # the database generates the random public_key
    db.refresh(site)
    db.commit()
    return site


@router.put("/{website_id}", response_model=WebsiteOut, summary="Edit a website or enable/disable tracking")
def update_website(website_id: uuid.UUID, body: WebsiteUpdate, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    site = require_website(db, user, website_id)
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is not None or field == "description":
            setattr(site, field, value)
    db.flush()
    db.refresh(site)
    db.commit()
    return site


@router.delete("/{website_id}", status_code=204, summary="Delete a website and ALL of its collected data")
def delete_website(website_id: uuid.UUID, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    db.delete(require_website(db, user, website_id))
    db.commit()
    return Response(status_code=204)
