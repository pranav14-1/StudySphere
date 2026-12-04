from pgvector.sqlalchemy import Vector
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from db.database import Base


class SemanticCache(Base):
    """Answers to standalone questions, reused for near-identical questions in the same workspace.

    Cleared whenever the workspace's documents change.
    """

    __tablename__ = "semantic_cache"

    id = Column(Integer, primary_key=True, index=True)
    workspace_id = Column(Integer, ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    query_text = Column(String, nullable=False)
    query_embedding = Column(Vector(768), nullable=False)
    ai_answer = Column(String, nullable=False)
    sources = Column(JSONB, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    workspace = relationship("Workspace")
