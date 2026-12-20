import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class FunnelStepIn(BaseModel):
    label: str = Field(min_length=1, max_length=100)
    step_type: Literal["pageview", "event"]
    match_value: str = Field(min_length=1, max_length=200)   # page path (a trailing * is a wildcard) or event name

    @field_validator("label", "match_value")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("cannot be empty")
        return v


class FunnelIn(BaseModel):
    website_id: uuid.UUID | None = None   # required when creating
    name: str = Field(min_length=1, max_length=100)
    steps: list[FunnelStepIn] = Field(min_length=2, max_length=8)


class FunnelStepOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    position: int
    label: str
    step_type: str
    match_value: str


class FunnelOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    website_id: uuid.UUID
    name: str
    created_at: datetime
    funnel_steps: list[FunnelStepOut]


class FunnelResultRow(BaseModel):
    step_position: int
    label: str
    step_type: str
    match_value: str
    visitors: int
