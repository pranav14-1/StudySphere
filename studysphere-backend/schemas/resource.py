from pydantic import BaseModel
from typing import Optional
from datetime import datetime

class ResourceBase(BaseModel):
    filename: str
    content_type: Optional[str] = None
    tags: Optional[str] = None

class ResourceResponse(ResourceBase):
    id: int
    workspace_id: int
    status: str
    uploaded_at: datetime
    
    class Config:
        from_attributes = True
