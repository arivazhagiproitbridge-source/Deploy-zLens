import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.security import AuthUser, current_user
from app.database.connection import user_db
from app.database.models import Profile
from app.schemas.website import ProfileOut, ProfileUpdate

router = APIRouter(prefix="/api/auth", tags=["Auth"])


def _profile(db: Session, user: AuthUser) -> Profile:
    p = db.get(Profile, uuid.UUID(user.id))
    if p is None:       # normally created by a database trigger when the user registers
        p = Profile(id=uuid.UUID(user.id), email=user.email)
        db.add(p)
        db.flush()
        db.refresh(p)
    return p


@router.get("/me", response_model=ProfileOut, summary="Who am I? (validates the Supabase token)")
def me(db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    p = _profile(db, user)
    db.commit()
    return p


@router.put("/me", response_model=ProfileOut, summary="Update my display name")
def update_me(body: ProfileUpdate, db: Session = Depends(user_db), user: AuthUser = Depends(current_user)):
    p = _profile(db, user)
    p.full_name = body.full_name.strip() or None
    db.flush()
    db.commit()
    return p
