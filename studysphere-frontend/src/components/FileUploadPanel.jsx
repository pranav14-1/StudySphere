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
      case 'READY': return <CheckCircle size={16} color="var(--success-color)" />;
      case 'FAILED': return <AlertCircle size={16} color="var(--danger-color)" />;
      case 'INDEXING':
      case 'EXTRACTING':
      case 'UPLOADING': 
        return <Loader size={16} color="var(--warning-color)" className="spin" />;
      default: return <FileText size={16} color="var(--text-secondary)" />;
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '0 0.5rem' }}>
      
      <div 
        onClick={() => fileInputRef.current?.click()}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          border: `1px dashed ${isDragging ? 'var(--primary-brand)' : 'rgba(255,255,255,0.2)'}`,
          borderRadius: 'var(--radius-md)',
          padding: '1rem',
          textAlign: 'center',
          cursor: 'pointer',
          backgroundColor: isDragging ? 'rgba(59, 130, 246, 0.1)' : 'rgba(255,255,255,0.03)',
          transition: 'all 0.2s',
          marginBottom: '1rem'
        }}
        onMouseOver={(e) => {
          if(!isDragging) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)';
        }}
        onMouseOut={(e) => {
          if(!isDragging) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.03)';
        }}
      >
        <Upload color="#a3a3a3" size={20} style={{ marginBottom: '0.5rem' }} />
        <p style={{ fontSize: '0.8rem', color: '#ececec', margin: 0 }}>Click or drag PDF</p>
        <input 
          type="file" 
          ref={fileInputRef} 
          onChange={handleFileInput} 
          accept="application/pdf" 
          multiple 
          style={{ display: 'none' }} 
        />
      </div>

      <div style={{ flex: 1, overflowY: 'auto' }}>
        {documents.length === 0 ? (
          <p style={{ fontSize: '0.8rem', color: '#a3a3a3', fontStyle: 'italic', textAlign: 'center' }}>No documents uploaded</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {documents.map((doc, idx) => (
              <div key={idx} style={{ 
                display: 'flex', 
                flexDirection: 'column',
                padding: '0.6rem',
                backgroundColor: 'rgba(255,255,255,0.05)',
                borderRadius: 'var(--radius-sm)',
                gap: '0.3rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', overflow: 'hidden' }}>
                    <FileText size={14} color="var(--primary-brand)" style={{ flexShrink: 0 }} />
                    <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: '#ececec', fontWeight: '500' }}>
                      {doc.filename}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                    {getStatusIcon(doc.status)}
                  </div>
                </div>
                
                {doc.status !== 'READY' && doc.step && (
                  <div style={{ fontSize: '0.7rem', color: '#a3a3a3', paddingLeft: '1.25rem' }}>
                    {doc.step}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add a simple CSS animation for the spinner right in the component for ease */}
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
