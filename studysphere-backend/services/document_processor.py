import os
import hashlib
from io import BytesIO
from sqlalchemy.orm import Session
from fastapi import UploadFile
import pdfplumber
from google import genai
from models.resource import Resource
from models.document import DocumentChunk
from core.config import settings

def get_file_hash(file_content: bytes) -> str:
    """Returns MD5 hash of file content to prevent duplicates (SEC-1)."""
    return hashlib.md5(file_content).hexdigest()

def process_and_embed_document(db: Session, resource_id: int, file_path: str):
    """
    Background Task:
    1. Reads the PDF from the local file path.
    2. Extracts text and chunks it.
    3. Calls the Embedding API.
    4. Saves Vector Chunks to PostgreSQL.
    """
    try:
        # 1. Read PDF with pdfplumber
        text = ""
        with pdfplumber.open(file_path) as pdf:
            for page in pdf.pages:
                extracted = page.extract_text()
                if extracted:
                    text += extracted + "\n"

        if not text.strip():
            print(f"Warning: No text extracted from resource {resource_id}")
            return

        # 2. Advanced Chunking (REQ-3.1): ~500 tokens (approx 2000 chars) with 10% overlap
        from langchain_text_splitters import RecursiveCharacterTextSplitter
        text_splitter = RecursiveCharacterTextSplitter(
            chunk_size=2000, 
            chunk_overlap=200,
            separators=["\n\n", "\n", " ", ""]
        )
        chunks = text_splitter.split_text(text)

        # 3. Get Embeddings via API
        # Ensure GEMINI_API_KEY is in your .env file
        api_key = settings.gemini_api_key
        
        print(f"Sending {len(chunks)} chunks to Gemini API for Resource {resource_id}...")
        
        # We only actually call the API if we have a real key, to prevent crashes during dev testing
        if not api_key or api_key == "dummy_key":
            print("Skipping real API call because GEMINI_API_KEY is not set.")
            embedded_vectors = [[0.0] * 768 for _ in chunks] # Dummy vectors for Gemini (768 dims)
        else:
            client = genai.Client(api_key=api_key)

            # The new SDK treats a list of strings as a single document!
            # We must loop through our chunks to get individual vectors.
            embedded_vectors = []
            for chunk in chunks:
                response = client.models.embed_content(
                    model="gemini-embedding-2",
                    contents=chunk,
                    config={
                        "task_type": "RETRIEVAL_DOCUMENT",
                        "output_dimensionality": 768
                    }
                )
                embedded_vectors.append(response.embeddings[0].values)

        # 4. Save to Database
        db_chunks = []
        for i, chunk_text in enumerate(chunks):
            db_chunk = DocumentChunk(
                resource_id=resource_id,
                content=chunk_text,
                embedding=embedded_vectors[i]
            )
            db_chunks.append(db_chunk)
            
        db.add_all(db_chunks)
        db.commit()
        print(f"Successfully embedded and saved {len(db_chunks)} chunks for Resource {resource_id}.")

    except Exception as e:
        print(f"Error processing document {resource_id}: {str(e)}")
        # In a production app, you might want to update the Resource status to "FAILED" here.
