"""Supabase access-token verification. FastAPI never trusts the browser: every protected route runs `current_user`.

Supabase signs tokens either with
  * asymmetric keys (ES256 / RS256) - verified with the public keys at  <SUPABASE_URL>/auth/v1/.well-known/jwks.json
  * the legacy shared secret (HS256) - verified with SUPABASE_JWT_SECRET
"""
import uuid
from dataclasses import dataclass
from functools import lru_cache

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import get_settings

bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthUser:
    id: str
    email: str | None


@lru_cache
def _jwks_client(url: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(url, cache_keys=True, lifespan=3600, timeout=5)


def _unauthorized(msg: str) -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, msg, headers={"WWW-Authenticate": "Bearer"})


def decode_token(token: str) -> AuthUser:
    settings = get_settings()
    try:
        alg = jwt.get_unverified_header(token).get("alg")
        if alg == "HS256":
            if not settings.supabase_jwt_secret:
                raise HTTPException(500, "Server is missing SUPABASE_JWT_SECRET (needed for HS256 tokens)")
            claims = jwt.decode(token, settings.supabase_jwt_secret, algorithms=["HS256"], audience="authenticated")
        elif alg in ("ES256", "RS256"):
            if not settings.supabase_url:
                raise HTTPException(500, "Server is missing SUPABASE_URL (needed to verify tokens)")
            jwks = _jwks_client(settings.supabase_url.rstrip("/") + "/auth/v1/.well-known/jwks.json")
            key = jwks.get_signing_key_from_jwt(token).key
            claims = jwt.decode(token, key, algorithms=[alg], audience="authenticated")
        else:
            raise _unauthorized("Unsupported token algorithm")
    except HTTPException:
        raise
    except jwt.ExpiredSignatureError:
        raise _unauthorized("Session expired. Please sign in again.")
    except jwt.PyJWKClientError:
        raise HTTPException(503, "Could not load Supabase signing keys. Check SUPABASE_URL.")
    except jwt.PyJWTError:
        raise _unauthorized("Invalid token")
    try:
        uid = str(uuid.UUID(str(claims.get("sub"))))
    except ValueError:
        raise _unauthorized("Invalid token subject")
    if claims.get("role") != "authenticated":
        raise _unauthorized("Not a signed-in user token")
    return AuthUser(id=uid, email=claims.get("email"))


def current_user(creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> AuthUser:
    """Reusable dependency: identifies the signed-in user or answers 401."""
    if creds is None or creds.scheme.lower() != "bearer":
        raise _unauthorized("Not signed in")
    return decode_token(creds.credentials)
