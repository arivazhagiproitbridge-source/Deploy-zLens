import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.api.deps import check_range, require_website
from app.core.security import AuthUser, current_user
from app.database.connection import user_db
from app.schemas.funnel import FunnelIn, FunnelOut, FunnelResultRow
from app.services import funnel_service as fs

router = APIRouter(prefix="/api/funnels", tags=["Funnels"])


@router.get("", response_model=list[FunnelOut], summary="Funnels of a website (with their steps)")
def list_funnels(website_id: uuid.UUID, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    require_website(db, user, website_id)
    return fs.list_funnels(db, website_id)


@router.post("", response_model=FunnelOut, status_code=201, summary="Create a funnel")
def create(body: FunnelIn, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    if body.website_id is None:
        raise HTTPException(422, "website_id is required")
    require_website(db, user, body.website_id)
    f = fs.create_funnel(db, body.website_id, body)
    db.commit()
    return f


@router.put("/{funnel_id}", response_model=FunnelOut, summary="Rename a funnel / replace its steps")
def update(funnel_id: uuid.UUID, body: FunnelIn, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    f = fs.update_funnel(db, fs.get_owned_funnel(db, user.id, funnel_id), body)
    db.commit()
    return f


@router.delete("/{funnel_id}", status_code=204, summary="Delete a funnel")
def delete(funnel_id: uuid.UUID, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    db.delete(fs.get_owned_funnel(db, user.id, funnel_id))
    db.commit()
    return Response(status_code=204)


@router.get("/{funnel_id}/results", response_model=list[FunnelResultRow], summary="Visitors reaching each step (ordered, per visitor)")
def results(funnel_id: uuid.UUID, date_from: datetime = Query(..., alias="from"), date_to: datetime = Query(..., alias="to"),
            db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    start, end = check_range(date_from, date_to, "UTC")
    fs.get_owned_funnel(db, user.id, funnel_id)
    return fs.results(db, funnel_id, start, end)
