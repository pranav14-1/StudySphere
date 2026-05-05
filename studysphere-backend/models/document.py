from sqlalchemy import Column, Integer, String, ForeignKey, Index
from sqlalchemy.orm import relationship
from pgvector.sqlalchemy import Vector
from db.database import Base

class DocumentChunk(Base):
    __tablename__ = "document_chunks"

    id = Column(Integer, primary_key=True, index=True)
    resource_id = Column(Integer, ForeignKey("resources.id", ondelete="CASCADE"), nullable=False)
    page_number = Column(Integer, nullable=True)
    content = Column(String, nullable=False) # The actual text chunk
    
    # We use 768 dimensions as standard (compressed via Matryoshka representation)
    embedding = Column(Vector(768))

    # Relationships
    from sqlalchemy.orm import backref
    resource = relationship("Resource", backref=backref("chunks", cascade="all, delete-orphan"))

# Add HNSW Index for ultra-fast vector similarity queries (PERF-1)
Index(
    'idx_document_chunks_embedding', 
    DocumentChunk.embedding, 
    postgresql_using='hnsw',
    postgresql_with={'m': 16, 'ef_construction': 64},
    postgresql_ops={'embedding': 'vector_cosine_ops'}
)
