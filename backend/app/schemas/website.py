import re
import uuid
from datetime import datetime
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, field_validator

DOMAIN_RE = re.compile(r"^[a-z0-9.-]+(:[0-9]{1,5})?$")


def _check_url(v: str) -> str:
    v = v.strip()
    p = urlparse(v)
    if p.scheme not in ("http", "https") or not p.netloc or " " in v:
        raise ValueError("must be a full URL starting with http:// or https://")
    return v


def _check_tz(v: str) -> str:
    try:
        ZoneInfo(v)
    except Exception:
        raise ValueError("unknown time zone, use a name such as Asia/Kolkata or UTC")
    return v


def _check_domain(v: str | None) -> str | None:
    if v is None or not v.strip():
        return None
    v = v.strip().lower()
    if not DOMAIN_RE.match(v):
        raise ValueError("use only the host name, e.g. example.com or localhost:5500 (no https://, no path)")
    return v


class WebsiteCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    url: str
    description: str | None = Field(default=None, max_length=500)
    timezone: str = "UTC"
    allowed_domain: str | None = None      # defaults to the host of `url`
    tracking_enabled: bool = True

    _url = field_validator("url")(_check_url)
    _tz = field_validator("timezone")(_check_tz)
    _dom = field_validator("allowed_domain")(_check_domain)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("name is required")
        return v

    def resolved_domain(self) -> str:
        return self.allowed_domain or urlparse(self.url).netloc.lower()


class WebsiteUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    url: str | None = None
    description: str | None = Field(default=None, max_length=500)
    timezone: str | None = None
    allowed_domain: str | None = None
    tracking_enabled: bool | None = None

    @field_validator("url")
    @classmethod
    def _u(cls, v):
        return _check_url(v) if v is not None else v

    @field_validator("timezone")
    @classmethod
    def _t(cls, v):
        return _check_tz(v) if v is not None else v

    @field_validator("allowed_domain")
    @classmethod
    def _d(cls, v):
        r = _check_domain(v)
        if v is not None and r is None:
            raise ValueError("allowed domain cannot be empty")
        return r


class WebsiteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    url: str
    description: str | None
    timezone: str
    allowed_domain: str
    public_key: str
    tracking_enabled: bool
    last_event_at: datetime | None
    created_at: datetime


class ProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    email: str | None
    full_name: str | None
    created_at: datetime | None = None


class ProfileUpdate(BaseModel):
    full_name: str = Field(max_length=100)
