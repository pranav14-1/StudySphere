from sqlalchemy.orm import Session
from sqlalchemy import select
from google import genai
from models.document import DocumentChunk
from models.resource import Resource
from core.config import settings

def retrieve_context(db: Session, workspace_id: int, query: str, top_k: int = 4) -> str:
    """
    Performs a vector similarity search across all documents in a specific workspace.
    Returns the concatenated text of the top_k most relevant chunks.
    """
    api_key = settings.gemini_api_key
    
    # 1. Convert the user's question into a 768-dimension vector
    if not api_key or api_key == "dummy_key":
        query_vector = [0.0] * 768
    else:
        client = genai.Client(api_key=api_key)
        response = client.models.embed_content(
            model="gemini-embedding-2",
            contents=query,
            config={
                "task_type": "RETRIEVAL_QUERY", # Optimization for search queries
                "output_dimensionality": 768
            }
        )
        query_vector = response.embeddings[0].values

    # 2. Perform Cosine Similarity Search via pgvector
    # We join with Resource to ensure we ONLY search documents belonging to the user's current workspace
    stmt = (
        select(DocumentChunk)
        .join(Resource)
        .where(Resource.workspace_id == workspace_id)
        .order_by(DocumentChunk.embedding.cosine_distance(query_vector))
        .limit(top_k)
    )
    
    results = db.scalars(stmt).all()
    
    # 3. Format the results into a single context block
    if not results:
        return "No relevant documents found in this workspace."
        
    context_chunks = []
    for chunk in results:
        page_str = f"Page {chunk.page_number}" if chunk.page_number else "Unknown Page"
        filename = chunk.resource.filename if chunk.resource else "Unknown File"
        
        context_chunks.append(
            f"[Source: {filename}, {page_str}]\n{chunk.content}"
        )
        
    return "\n\n".join(context_chunks)
