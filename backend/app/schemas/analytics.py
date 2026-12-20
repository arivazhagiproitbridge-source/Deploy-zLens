import uuid
from datetime import datetime
from typing import Any, Generic, TypeVar

from pydantic import BaseModel

T = TypeVar("T")


class Summary(BaseModel):
    page_views: int
    unique_visitors: int
    total_visitors: int
    sessions: int
    avg_session_seconds: float
    bounce_rate: float
    pages_per_session: float
    new_visitors: int
    returning_visitors: int
    avg_time_on_page_seconds: float


class SeriesPoint(BaseModel):
    bucket: datetime
    visitors: int
    page_views: int
    sessions: int
    new_visitors: int
    returning_visitors: int


class BreakdownRow(BaseModel):
    label: str
    sessions: int
    visitors: int


class TopPage(BaseModel):
    page_path: str
    page_title: str | None
    page_views: int
    unique_visitors: int
    avg_time_seconds: float
    entries: int
    exits: int


class Paged(BaseModel, Generic[T]):
    rows: list[T]
    count: int


class VisitorRow(BaseModel):
    id: uuid.UUID
    website_id: uuid.UUID
    visitor_key: str
    first_seen_at: datetime
    last_seen_at: datetime
    session_count: int
    country: str | None
    device_category: str | None
    browser: str | None
    os: str | None


class SessionRow(BaseModel):
    id: uuid.UUID
    website_id: uuid.UUID
    visitor_id: uuid.UUID
    started_at: datetime
    last_activity_at: datetime
    page_count: int
    interaction_count: int
    entry_path: str | None
    exit_path: str | None
    traffic_source: str
    referrer_domain: str | None
    device_category: str | None
    browser: str | None
    os: str | None
    country: str | None


class EventRow(BaseModel):
    id: int
    event_type: str
    event_name: str | None
    page_path: str | None
    page_title: str | None
    duration_ms: int | None
    scroll_depth: int | None
    element_selector: str | None
    props: dict[str, Any] | None
    created_at: datetime


class HeatmapPage(BaseModel):
    page_path: str
    clicks: int
    page_views: int


class HeatmapPoint(BaseModel):
    x: float
    y: float
    n: int


class HeatmapElement(BaseModel):
    selector: str
    tag: str | None
    clicks: int


class HeatmapData(BaseModel):
    total_clicks: int
    doc_height: float | None
    doc_width: float | None
    points: list[HeatmapPoint]
    top_elements: list[HeatmapElement]


class ScrollRow(BaseModel):
    page_path: str
    page_views: int
    reached_25: int
    reached_50: int
    reached_75: int
    reached_100: int


class EventSummary(BaseModel):
    event_name: str
    event_count: int
    unique_visitors: int
    last_seen: datetime


class EventTrend(BaseModel):
    bucket: datetime
    event_count: int
    unique_visitors: int
