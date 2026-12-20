"""Database access.

Two kinds of sessions:
  * server_db   - used only by the PUBLIC tracking endpoint (calls the ingest SQL functions).
  * user_db     - used by every dashboard endpoint. Each transaction starts with
                    set_config('role','authenticated') + the user's id as the JWT subject,
                  so PostgreSQL Row Level Security ALSO limits every query to that user's own websites,
                  on top of the explicit ownership checks done in Python.
"""
import json
from collections.abc import Iterator
from functools import lru_cache

from fastapi import Depends
from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.security import AuthUser, current_user


@lru_cache
def get_engine() -> Engine:
    settings = get_settings()
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is not set. Copy backend/.env.example to backend/.env and fill it in.")
    return create_engine(
        settings.sqlalchemy_url,
        pool_pre_ping=True, pool_size=5, max_overflow=5, pool_recycle=1800,
        connect_args={"prepare_threshold": None},  # required for Supabase's transaction pooler (port 6543)
    )


def _session() -> Session:
    return sessionmaker(bind=get_engine(), expire_on_commit=False, autoflush=True)()


def server_db() -> Iterator[Session]:
    db = _session()
    try:
        yield db
    finally:
        db.close()


def open_user_session(user_id: str) -> Session:
    """A session whose every transaction runs as the signed-in user (RLS applies)."""
    db = _session()
    claims = json.dumps({"sub": user_id, "role": "authenticated"})

    @event.listens_for(db, "after_begin")
    def _as_user(_session, _transaction, connection):  # runs at the start of EVERY transaction of this session
        connection.exec_driver_sql(
            "select set_config('role', 'authenticated', true),"
            " set_config('request.jwt.claim.sub', %s, true),"
            " set_config('request.jwt.claims', %s, true)",
            (user_id, claims),
        )
    return db


def user_db(user: AuthUser = Depends(current_user)) -> Iterator[Session]:
    db = open_user_session(user.id)
    try:
        yield db
    finally:
        db.close()
