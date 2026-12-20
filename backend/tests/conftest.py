"""Test setup.
 * tests/test_unit.py needs nothing (no database, no network).
 * tests/test_api.py runs the REAL API against a scratch PostgreSQL that has the migrations applied, e.g.
     PGHOST=/tmp PGPORT=54329 PGUSER=pgrun ../scripts/prepare-test-db.sh zlens_api_test   (from repo root: scripts/prepare-test-db.sh)
     TEST_DATABASE_URL=postgresql://pgrun@/zlens_api_test?host=/tmp&port=54329  pytest
   It is skipped when TEST_DATABASE_URL is not set."""
import os
import time
import uuid

import jwt
import pytest

SECRET = "test-secret-test-secret-test-secret-1234"
os.environ["SUPABASE_JWT_SECRET"] = SECRET
os.environ["GEO_PROVIDER"] = "none"
os.environ["AI_PROVIDER"] = "none"
os.environ["AI_API_KEY"] = ""
TEST_URL = os.environ.get("TEST_DATABASE_URL", "")
os.environ["DATABASE_URL"] = TEST_URL or "postgresql://nobody@localhost/none"


def make_token(user_id: str, email: str = "t@example.com", **over) -> str:
    claims = {"sub": user_id, "role": "authenticated", "aud": "authenticated", "email": email, "exp": int(time.time()) + 3600, **over}
    return jwt.encode(claims, SECRET, algorithm="HS256")


@pytest.fixture(scope="session")
def client():
    from starlette.testclient import TestClient
    from app.main import app
    with TestClient(app) as c:
        yield c


@pytest.fixture
def clean_db():
    if not TEST_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    from sqlalchemy import text
    from app.database.connection import get_engine
    with get_engine().begin() as c:
        c.execute(text("truncate auth.users cascade"))
    yield


@pytest.fixture
def new_user(clean_db):
    """Creates a user (as Supabase Auth would) and returns (id, auth headers)."""
    from sqlalchemy import text
    from app.database.connection import get_engine

    def _make(email: str):
        uid = str(uuid.uuid4())
        with get_engine().begin() as c:
            c.execute(text("insert into auth.users (id, email) values (:i, :e)"), {"i": uid, "e": email})
        return uid, {"Authorization": f"Bearer {make_token(uid, email)}"}
    return _make
