from sqlalchemy import Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from db.database import Base

STATUS_PENDING = "PENDING"
STATUS_PROCESSING = "PROCESSING"
STATUS_READY = "READY"
STATUS_FAILED = "FAILED"
ACTIVE_STATUSES = (STATUS_PENDING, STATUS_PROCESSING, "EXTRACTING", "INDEXING")


class Resource(Base):
    __tablename__ = "resources"

    id = Column(Integer, primary_key=True, index=True)
    filename = Column(String, nullable=False)
    file_path = Column(String, nullable=False)
    file_hash = Column(String, index=True, nullable=True)  # sha256 (older rows: md5)
    content_type = Column(String, nullable=True)
    tags = Column(String, nullable=True)
    status = Column(String, default=STATUS_PENDING, nullable=False)
    size_bytes = Column(Integer, nullable=True)
    chunk_count = Column(Integer, nullable=False, default=0, server_default="0")
    error = Column(String, nullable=True)
    workspace_id = Column(Integer, ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    uploaded_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    uploaded_at = Column(DateTime(timezone=True), server_default=func.now())

    workspace = relationship("Workspace", back_populates="resources")
    uploader = relationship("User")
