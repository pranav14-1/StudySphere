from datetime import datetime

from pydantic import BaseModel, ConfigDict


class ResourceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    workspace_id: int
    filename: str
    content_type: str | None = None
    status: str
    size_bytes: int | None = None
    chunk_count: int = 0
    error: str | None = None
    uploaded_by: int | None = None
    uploaded_at: datetime | None = None
