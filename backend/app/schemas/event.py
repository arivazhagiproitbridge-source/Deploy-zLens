import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class EventDefinitionIn(BaseModel):
    website_id: uuid.UUID
    name: str = Field(pattern=r"^[a-zA-Z0-9_.:-]{1,64}$")
    click_selector: str | None = Field(default=None, max_length=200)
    description: str | None = Field(default=None, max_length=300)


class EventDefinitionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    website_id: uuid.UUID
    name: str
    description: str | None
    click_selector: str | None
    created_at: datetime
