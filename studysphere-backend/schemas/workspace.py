from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class WorkspaceCreate(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=280)


class WorkspaceUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=280)


class WorkspaceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    description: str | None = None
    created_at: datetime
    role: str = "member"
    member_count: int = 1
    document_count: int = 0


class MemberResponse(BaseModel):
    user_id: int
    username: str
    role: str
    joined_at: datetime | None = None


class InviteResponse(BaseModel):
    code: str  # formatted as XXXX-XXXX


class JoinRequest(BaseModel):
    code: str = Field(min_length=4, max_length=40)


class JoinResponse(BaseModel):
    workspace_id: int
    already_member: bool
