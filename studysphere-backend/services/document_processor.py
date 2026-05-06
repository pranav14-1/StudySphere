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
from api.websockets import manager
from fastapi.concurrency import run_in_threadpool
from langchain_text_splitters import RecursiveCharacterTextSplitter

def get_file_hash(file_content: bytes) -> str:
    """Returns MD5 hash of file content to prevent duplicates (SEC-1)."""
    return hashlib.md5(file_content).hexdigest()

def extract_and_embed_pdf(file_path: str, api_key: str) -> list:
    """CPU-bound task to extract text and embed chunks."""
    text_splitter = RecursiveCharacterTextSplitter(
        chunk_size=2000, 
        chunk_overlap=200,
        separators=["\n\n", "\n", " ", ""]
    )
    
    extracted_data = []
    
    with pdfplumber.open(file_path) as pdf:
        for i, page in enumerate(pdf.pages):
            page_text = page.extract_text()
            if not page_text:
                continue
            
            # Split this specific page's text
            page_chunks = text_splitter.split_text(page_text)
            for chunk in page_chunks:
                extracted_data.append({
                    "content": chunk,
                    "page_number": i + 1
                })
                
    if not extracted_data:
        return []
        
    print(f"Sending {len(extracted_data)} chunks to Gemini API...")
    
    if not api_key or api_key == "dummy_key":
        print("Skipping real API call because GEMINI_API_KEY is not set.")
        for item in extracted_data:
            item["embedding"] = [0.0] * 768
    else:
        import time
        client = genai.Client(api_key=api_key)
        
        for item in extracted_data:
            response = client.models.embed_content(
                model="gemini-embedding-2",
                contents=item["content"],
                config={"task_type": "RETRIEVAL_DOCUMENT", "output_dimensionality": 768}
            )
            # Response embeddings is a list with 1 item
            item["embedding"] = response.embeddings[0].values
            
            # Google Gemini free tier has a strict 15 RPM limit for embeddings
            # We sleep for 4 seconds between chunks to avoid hitting the 429 error!
            # Since this runs in a threadpool and the DB connection is released, this won't block the server.
            time.sleep(4.1)
            
    return extracted_data

async def process_and_embed_document(resource_id: int, file_path: str):
    """
    Background Task:
    1. Reads the PDF from the local file path (page by page).
    2. Calls the Embedding API.
    3. Saves Vector Chunks with Page Numbers to PostgreSQL.
    """
    from db.database import SessionLocal
    db = SessionLocal()
    try:
        # 1. Setup and broadcast INDEXING state
        resource = db.query(Resource).filter(Resource.id == resource_id).first()
        if not resource:
            return
        
        workspace_id = resource.workspace_id
        
        resource.status = "EXTRACTING"
        db.commit()
        
        await manager.broadcast_to_workspace(workspace_id, {
            "event": "document_status",
            "resource_id": resource_id,
            "filename": resource.filename,
            "status": "INDEXING",
            "step": "Extracting text from PDF..."
        })
        
        filename = resource.filename
        
        # Release DB connection while waiting for Gemini API to prevent pool exhaustion!
        db.close()
        
        # 2. Run heavy processing in threadpool to prevent event loop blocking
        api_key = settings.gemini_api_key
        # We'll split this into steps later if we want even more granularity, 
        # but for now we'll just update the status before calling the heavy func
        await manager.broadcast_to_workspace(workspace_id, {
            "event": "document_status",
            "resource_id": resource_id,
            "filename": filename,
            "status": "INDEXING",
            "step": "Generating AI embeddings (this may take a minute)..."
        })
        
        extracted_data = await run_in_threadpool(extract_and_embed_pdf, file_path, api_key)
        
        # Re-acquire DB connection
        db = SessionLocal()
        
        await manager.broadcast_to_workspace(workspace_id, {
            "event": "document_status",
            "resource_id": resource_id,
            "filename": filename,
            "status": "INDEXING",
            "step": "Saving vector data to database..."
        })
        
        # 3. Save to Database
        db_chunks = []
        for item in extracted_data:
            db_chunk = DocumentChunk(
                resource_id=resource_id,
                content=item["content"],
                page_number=item["page_number"],
                embedding=item["embedding"]
            )
            db_chunks.append(db_chunk)
            
        db.add_all(db_chunks)
        
        # Refetch resource since we opened a new session
        resource = db.query(Resource).filter(Resource.id == resource_id).first()
        resource.status = "READY"
        db.commit()
        
        # 4. Broadcast READY state
        await manager.broadcast_to_workspace(workspace_id, {
            "event": "document_status",
            "resource_id": resource_id,
            "filename": filename,
            "status": "READY",
            "step": "Ready for study!"
        })
        print(f"Successfully embedded and saved {len(db_chunks)} chunks for Resource {resource_id}.")
        
        
    except Exception as e:
        print(f"Error processing document {resource_id}: {str(e)}")
        # Re-acquire DB connection if it was closed
        try:
            db.close()
        except:
            pass
        db = SessionLocal()
        
        resource = db.query(Resource).filter(Resource.id == resource_id).first()
        if resource:
            resource.status = "FAILED"
            db.commit()
            
            await manager.broadcast_to_workspace(workspace_id, {
                "event": "document_status",
                "resource_id": resource_id,
                "filename": resource.filename,
                "status": "FAILED"
            })
    finally:
        db.close()
