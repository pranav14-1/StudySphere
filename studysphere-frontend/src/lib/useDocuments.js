import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { useRealtime } from './realtime';

/** Documents for one workspace, kept live from `document_status` / `document_deleted` events. */
export function useDocuments(workspaceId) {
  const [docs, setDocs] = useState([]);
  const [progress, setProgress] = useState({}); // id -> {step, progress}
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    try {
      setDocs(await api.documents.list(workspaceId));
    } finally {
      setLoaded(true);
    }
  }, [workspaceId]);

  useEffect(() => {
    reload().catch(() => {});
  }, [reload]);

  const upsert = useCallback((doc) => {
    setDocs((cur) => {
      const i = cur.findIndex((d) => d.id === doc.id);
      if (i === -1) return [doc, ...cur];
      const next = [...cur];
      next[i] = { ...next[i], ...doc };
      return next;
    });
  }, []);

  useRealtime(
    (e) => {
      if (e.event === 'document_status' && e.document) {
        upsert(e.document);
        setProgress((p) => ({ ...p, [e.document.id]: { step: e.step, progress: e.progress } }));
      } else if (e.event === 'document_deleted') {
        setDocs((cur) => cur.filter((d) => d.id !== e.document_id));
      }
    },
    () => reload().catch(() => {}),
  );

  const remove = useCallback((id) => setDocs((cur) => cur.filter((d) => d.id !== id)), []);

  const readyCount = docs.filter((d) => d.status === 'READY').length;
  const processingCount = docs.filter((d) => d.status === 'PENDING' || d.status === 'PROCESSING').length;
  return { docs, progress, loaded, upsert, remove, reload, readyCount, processingCount };
}
