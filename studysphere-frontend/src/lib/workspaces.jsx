import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api';

const WorkspacesContext = createContext(null);
const LAST_KEY = 'ss:lastWorkspace';

export function WorkspacesProvider({ children }) {
  const [workspaces, setWorkspaces] = useState([]);
  const [status, setStatus] = useState('loading'); // loading | ready | error

  const refresh = useCallback(async () => {
    try {
      const list = await api.workspaces.list();
      setWorkspaces(list);
      setStatus('ready');
      return list;
    } catch (e) {
      setStatus((s) => (s === 'loading' ? 'error' : s));
      throw e;
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount
    refresh().catch(() => {});
  }, [refresh]);

  const upsert = useCallback((ws) => {
    setWorkspaces((cur) => {
      const i = cur.findIndex((w) => w.id === ws.id);
      if (i === -1) return [ws, ...cur];
      const next = [...cur];
      next[i] = { ...next[i], ...ws };
      return next;
    });
  }, []);

  const removeLocal = useCallback((id) => {
    setWorkspaces((cur) => cur.filter((w) => w.id !== id));
    if (localStorage.getItem(LAST_KEY) === String(id)) localStorage.removeItem(LAST_KEY);
  }, []);

  const value = useMemo(
    () => ({ workspaces, status, refresh, upsert, removeLocal }),
    [workspaces, status, refresh, upsert, removeLocal],
  );
  return <WorkspacesContext.Provider value={value}>{children}</WorkspacesContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useWorkspaces() {
  const ctx = useContext(WorkspacesContext);
  if (!ctx) throw new Error('useWorkspaces must be used inside <WorkspacesProvider>');
  return ctx;
}

// eslint-disable-next-line react-refresh/only-export-components
export const lastWorkspace = {
  get: () => Number(localStorage.getItem(LAST_KEY)) || null,
  set: (id) => localStorage.setItem(LAST_KEY, String(id)),
};
