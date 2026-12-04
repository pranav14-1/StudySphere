import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './auth';
import { WorkspaceSocket } from './socket';

const RealtimeContext = createContext(null);

/** Owns the workspace WebSocket and fans events out to subscribers. */
export function RealtimeProvider({ workspaceId, onFatal, children }) {
  const { token } = useAuth();
  const [status, setStatus] = useState('connecting');
  const listeners = useRef(new Set());
  const reconnectListeners = useRef(new Set());
  const onFatalRef = useRef(onFatal);
  useEffect(() => {
    onFatalRef.current = onFatal;
  });

  useEffect(() => {
    if (!token || !workspaceId) return undefined;
    const socket = new WorkspaceSocket(workspaceId, token, {
      onEvent: (e) => listeners.current.forEach((fn) => fn(e)),
      onStatus: setStatus,
      onReconnect: () => reconnectListeners.current.forEach((fn) => fn()),
      onFatal: (code) => onFatalRef.current?.(code),
    });
    return () => socket.close();
  }, [workspaceId, token]);

  const subscribe = useCallback((fn) => {
    listeners.current.add(fn);
    return () => listeners.current.delete(fn);
  }, []);
  const subscribeReconnect = useCallback((fn) => {
    reconnectListeners.current.add(fn);
    return () => reconnectListeners.current.delete(fn);
  }, []);

  const value = useMemo(() => ({ status, subscribe, subscribeReconnect }), [status, subscribe, subscribeReconnect]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useRealtimeStatus() {
  return useContext(RealtimeContext)?.status ?? 'closed';
}

/** Calls `handler(event)` for every realtime event; `onReconnect` after the socket recovers. */
// eslint-disable-next-line react-refresh/only-export-components
export function useRealtime(handler, onReconnect) {
  const ctx = useContext(RealtimeContext);
  const handlerRef = useRef(handler);
  const reconnectRef = useRef(onReconnect);
  useEffect(() => {
    handlerRef.current = handler;
    reconnectRef.current = onReconnect;
  });
  const subscribe = ctx?.subscribe;
  const subscribeReconnect = ctx?.subscribeReconnect;
  useEffect(() => subscribe?.((e) => handlerRef.current?.(e)), [subscribe]);
  useEffect(() => subscribeReconnect?.(() => reconnectRef.current?.()), [subscribeReconnect]);
}
