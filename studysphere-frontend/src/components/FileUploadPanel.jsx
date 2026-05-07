import React, { useState, useRef, useEffect } from 'react';
import { Upload, FileText, CheckCircle, AlertCircle, Loader } from 'lucide-react';
import { workspaces } from '../services/api';
import { wsService } from '../services/websocket';

const FileUploadPanel = ({ workspaceId }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [documents, setDocuments] = useState([]);
  const fileInputRef = useRef(null);

  // Fetch existing documents on load
  useEffect(() => {
    workspaces.getDocuments(workspaceId)
      .then(res => setDocuments(res.data))
      .catch(err => console.error("Failed to load documents", err));
  }, [workspaceId]);

  // Listen for WebSocket status updates from the backend
  useEffect(() => {
        const handleStatusUpdate = (data) => {
      setDocuments(prevDocs => {
        const existing = prevDocs.findIndex(d => d.filename === data.filename);
        if (existing >= 0) {
          const newDocs = [...prevDocs];
          newDocs[existing] = { ...newDocs[existing], status: data.status, step: data.step };
          return newDocs;
        } else {
          return [{ filename: data.filename, status: data.status, step: data.step }, ...prevDocs];
        }
      });
    };

    wsService.on('document_status', handleStatusUpdate);
    return () => wsService.off('document_status', handleStatusUpdate);
  }, []);

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  };

  const handleFileInput = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFiles(e.target.files);
    }
  };

  const handleFiles = async (files) => {
    // Convert FileList to Array and filter for PDFs
    const pdfFiles = Array.from(files).filter(f => f.name.toLowerCase().endsWith('.pdf'));
    
    if (pdfFiles.length === 0) {
      alert("Only PDF files are supported");
      return;
    }

    for (const file of pdfFiles) {
      // Optimistically add to UI with PENDING status
      setDocuments(prev => [{ filename: file.name, status: 'UPLOADING', step: 'Uploading to server...' }, ...prev]);
      
      try {
        await workspaces.upload(workspaceId, file);
        // The backend will now broadcast INDEXING via WebSockets, so our useEffect will catch it
      } catch (err) {
        console.error("Upload failed", err);
        setDocuments(prev => {
          const newDocs = [...prev];
          const idx = newDocs.findIndex(d => d.filename === file.name);
          if (idx >= 0) {
            newDocs[idx].status = 'FAILED';
            newDocs[idx].error = err.response?.data?.detail || "Upload failed";
            newDocs[idx].step = 'Upload failed';
          }
          return newDocs;
        });
      }
    }
  };

  const getStatusIcon = (status) => {
    switch(status) {
      case 'READY': return <div style={{ color: '#10b981' }}><CheckCircle size={16} /></div>;
      case 'FAILED': return <div style={{ color: '#ef4444' }}><AlertCircle size={16} /></div>;
      case 'INDEXING':
      case 'EXTRACTING':
      case 'UPLOADING': 
        return <Loader size={16} color="#6366f1" className="spin" />;
      default: return <FileText size={16} color="#666" />;
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '0 0.25rem' }}>
      
      {/* Large Upload Box */}
      <div 
        onClick={() => fileInputRef.current?.click()}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          border: `1px dashed ${isDragging ? '#6366f1' : 'rgba(255,255,255,0.08)'}`,
          borderRadius: '1rem',
          padding: '2.5rem 1rem',
          textAlign: 'center',
          cursor: 'pointer',
          backgroundColor: isDragging ? 'rgba(99, 102, 241, 0.05)' : 'rgba(255,255,255,0.02)',
          transition: 'all 0.3s ease',
          marginBottom: '2rem',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '1rem'
        }}
        onMouseOver={(e) => {
          if(!isDragging) e.currentTarget.style.borderColor = 'rgba(255,255,255,0.15)';
          if(!isDragging) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.04)';
        }}
        onMouseOut={(e) => {
          if(!isDragging) e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)';
          if(!isDragging) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.02)';
        }}
      >
        <div style={{ 
          width: '40px', height: '40px', borderRadius: '50%', 
          backgroundColor: 'rgba(255,255,255,0.03)', display: 'flex', 
          alignItems: 'center', justifyContent: 'center'
        }}>
          <Upload color="#666" size={20} />
        </div>
        <div>
          <p style={{ fontSize: '0.9rem', color: '#ececec', fontWeight: '600', marginBottom: '0.25rem' }}>Drop Study Notes</p>
          <p style={{ fontSize: '0.7rem', color: '#666' }}>PDF files only</p>
        </div>
        <input 
          type="file" 
          ref={fileInputRef} 
          onChange={handleFileInput} 
          accept="application/pdf" 
          multiple 
          style={{ display: 'none' }} 
        />
      </div>

      {/* Uploaded Materials Section */}
      <div style={{ marginTop: '0.5rem' }}>
        <div style={{ fontSize: '0.7rem', color: '#666', marginBottom: '1.25rem', fontWeight: '700', paddingLeft: '0.5rem', letterSpacing: '0.1em' }}>
          UPLOADED MATERIALS
        </div>
        
        {documents.length === 0 ? (
          <p style={{ fontSize: '0.8rem', color: '#444', fontStyle: 'italic', textAlign: 'center', padding: '1rem' }}>No materials yet</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {documents.map((doc, idx) => (
              <div key={idx} style={{ 
                display: 'flex', 
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0.85rem 1rem',
                backgroundColor: '#262626',
                borderRadius: '1rem',
                border: '1px solid rgba(255,255,255,0.05)',
                transition: 'all 0.2s'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', overflow: 'hidden' }}>
                  <FileText size={16} color="#666" style={{ flexShrink: 0 }} />
                  <span style={{ 
                    fontSize: '0.85rem', 
                    whiteSpace: 'nowrap', 
                    overflow: 'hidden', 
                    textOverflow: 'ellipsis', 
                    color: '#ddd',
                    fontWeight: '500' 
                  }}>
                    {doc.filename}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                  {getStatusIcon(doc.status)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .spin {
          animation: spin 1s linear infinite;
        }
      `}</style>
    </div>
  );
};

export default FileUploadPanel;
