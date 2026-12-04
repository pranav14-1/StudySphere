import { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileText, RotateCcw, Trash2, UploadCloud, X } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { formatBytes } from '../lib/format';
import { useToast } from '../lib/toast';
import ConfirmModal from './modals/ConfirmModal';

const MAX_MB = 25;

function StatusLine({ doc, live }) {
  if (doc.status === 'READY')
    return (
      <span className="doc__status doc__status--ready">
        <CheckCircle2 size={12} aria-hidden /> Ready · {doc.chunk_count} passages
      </span>
    );
  if (doc.status === 'FAILED')
    return (
      <span className="doc__status doc__status--failed">
        <AlertCircle size={12} aria-hidden /> {doc.error || 'Processing failed'}
      </span>
    );
  return <span className="doc__status">{live?.step || (doc.status === 'PENDING' ? 'Queued' : 'Processing')}…</span>;
}

export default function DocumentsPanel({ workspaceId, documents, me, isAdmin, onClose }) {
  const { docs, progress, upsert, remove } = documents;
  const toast = useToast();
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [uploads, setUploads] = useState([]); // [{key, name, progress, error}]
  const [toDelete, setToDelete] = useState(null);

  const uploadFiles = async (fileList) => {
    const files = [...fileList];
    const valid = files.filter((f) => f.name.toLowerCase().endsWith('.pdf') && f.size <= MAX_MB * 1024 * 1024);
    const rejected = files.length - valid.length;
    if (rejected) toast.error(`${rejected} file${rejected > 1 ? 's' : ''} skipped: only PDFs up to ${MAX_MB} MB are supported.`);

    for (const file of valid) {
      const key = `${file.name}-${file.size}-${file.lastModified}`;
      setUploads((u) => [...u, { key, name: file.name, progress: 0 }]);
      try {
        const doc = await api.documents.upload(workspaceId, file, (p) =>
          setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x))),
        );
        upsert(doc);
        setUploads((u) => u.filter((x) => x.key !== key));
      } catch (err) {
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: errorMessage(err) } : x)));
      }
    }
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files);
  };

  const retry = async (doc) => {
    try {
      upsert(await api.documents.retry(workspaceId, doc.id));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const del = async (doc) => {
    try {
      await api.documents.remove(workspaceId, doc.id);
      remove(doc.id);
      toast.success('Document removed');
    } catch (err) {
      toast.error(errorMessage(err));
      throw err;
    }
  };

  return (
    <aside className="docs" aria-label="Documents">
      <header className="docs__header">
        <div>
          <h2 className="docs__title">Documents</h2>
          <p className="docs__sub">The AI answers from these files</p>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close documents">
          <X size={18} />
        </button>
      </header>

      <button
        type="button"
        className={`dropzone ${dragging ? 'is-dragging' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <UploadCloud size={22} aria-hidden />
        <span className="dropzone__title">Drop PDFs here or browse</span>
        <span className="dropzone__hint">Up to {MAX_MB} MB each · text-based PDFs</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) uploadFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <ul className="doc-list">
        {uploads.map((u) => (
          <li key={u.key} className="doc">
            <FileText size={18} className="doc__icon" aria-hidden />
            <div className="doc__main">
              <span className="doc__name" title={u.name}>
                {u.name}
              </span>
              {u.error ? (
                <span className="doc__status doc__status--failed">
                  <AlertCircle size={12} aria-hidden /> {u.error}
                </span>
              ) : (
                <>
                  <span className="doc__status">Uploading… {Math.round(u.progress * 100)}%</span>
                  <div className="progress" aria-hidden>
                    <div style={{ width: `${u.progress * 100}%` }} />
                  </div>
                </>
              )}
            </div>
            {u.error && (
              <button
                className="icon-btn icon-btn--sm"
                aria-label="Dismiss"
                onClick={() => setUploads((x) => x.filter((y) => y.key !== u.key))}
              >
                <X size={14} />
              </button>
            )}
          </li>
        ))}

        {docs.map((doc) => {
          const live = progress[doc.id];
          const busy = doc.status === 'PENDING' || doc.status === 'PROCESSING';
          const canDelete = isAdmin || doc.uploaded_by === me?.id;
          return (
            <li key={doc.id} className={`doc ${doc.status === 'FAILED' ? 'doc--failed' : ''}`}>
              <FileText size={18} className="doc__icon" aria-hidden />
              <div className="doc__main">
                <span className="doc__name" title={doc.filename}>
                  {doc.filename}
                </span>
                <span className="doc__meta">{formatBytes(doc.size_bytes)}</span>
                <StatusLine doc={doc} live={live} />
                {busy && (
                  <div className="progress" aria-hidden>
                    <div style={{ width: `${Math.max(5, (live?.progress || 0.02) * 100)}%` }} />
                  </div>
                )}
              </div>
              <div className="doc__actions">
                {doc.status === 'FAILED' && (
                  <button className="icon-btn icon-btn--sm" onClick={() => retry(doc)} aria-label={`Retry ${doc.filename}`}>
                    <RotateCcw size={14} />
                  </button>
                )}
                {canDelete && (
                  <button className="icon-btn icon-btn--sm" onClick={() => setToDelete(doc)} aria-label={`Delete ${doc.filename}`}>
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {docs.length === 0 && uploads.length === 0 && (
        <p className="docs__empty">No documents yet. Upload notes to get answers with page citations.</p>
      )}
      <ConfirmModal
        open={Boolean(toDelete)}
        title="Remove document?"
        confirmLabel="Remove"
        danger
        onConfirm={() => del(toDelete)}
        onClose={() => setToDelete(null)}
      >
        <strong>{toDelete?.filename}</strong> will be removed for everyone in this workspace and the AI will stop using it.
      </ConfirmModal>
    </aside>
  );
}
