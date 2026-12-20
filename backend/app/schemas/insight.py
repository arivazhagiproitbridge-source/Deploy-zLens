import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class GenerateInsightsIn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    website_id: uuid.UUID | None = None
    date_from: datetime = Field(alias="from")
    date_to: datetime = Field(alias="to")
    tz: str = "UTC"
    force: bool = False
