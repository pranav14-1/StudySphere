from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class Source(BaseModel):
    filename: str
    page: int | None = None


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    client_id: str | None = Field(default=None, max_length=64)


class ChatAccepted(BaseModel):
    run_id: str
    user_message_id: int


class ChatMessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    role: str
    sender_name: str
    user_id: int | None = None
    message: str
    sources: list[Source] | None = None
    created_at: datetime | None = None


class ChatHistoryResponse(BaseModel):
    messages: list[ChatMessageResponse]
    has_more: bool
