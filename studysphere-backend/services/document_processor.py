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
        client = genai.Client(api_key=api_key)
        for item in extracted_data:
            response = client.models.embed_content(
                model="gemini-embedding-2",
                contents=item["content"],
                config={"task_type": "RETRIEVAL_DOCUMENT", "output_dimensionality": 768}
            )
            item["embedding"] = response.embeddings[0].values
            
    return extracted_data

async def process_and_embed_document(db: Session, resource_id: int, file_path: str):
    """
    Background Task:
    1. Reads the PDF from the local file path (page by page).
    2. Calls the Embedding API.
    3. Saves Vector Chunks with Page Numbers to PostgreSQL.
    """
    # 1. Setup and broadcast INDEXING state
    resource = db.query(Resource).filter(Resource.id == resource_id).first()
    if not resource:
        return
        
    workspace_id = resource.workspace_id
    
    try:
        resource.status = "INDEXING"
        db.commit()
        
        await manager.broadcast_to_workspace(workspace_id, {
            "event": "document_status",
            "resource_id": resource_id,
            "filename": resource.filename,
            "status": "INDEXING"
        })
        
        # 2. Run heavy processing in threadpool to prevent event loop blocking
        api_key = settings.gemini_api_key
        extracted_data = await run_in_threadpool(extract_and_embed_pdf, file_path, api_key)
        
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
        resource.status = "READY"
        db.commit()
        
        # 4. Broadcast READY state
        await manager.broadcast_to_workspace(workspace_id, {
            "event": "document_status",
            "resource_id": resource_id,
            "filename": resource.filename,
            "status": "READY"
        })
        print(f"Successfully embedded and saved {len(db_chunks)} chunks for Resource {resource_id}.")
        
    except Exception as e:
        print(f"Error processing document {resource_id}: {str(e)}")
        db.rollback()
        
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
