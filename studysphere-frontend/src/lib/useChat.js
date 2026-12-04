import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from './api';
import { uid } from './format';
import { useRealtime } from './realtime';

const FLUSH_MS = 40;

const byId = (a, b) => (typeof a.id === 'number' && typeof b.id === 'number' ? a.id - b.id : 0);

function mergeMessages(current, incoming) {
  const map = new Map(current.filter((m) => typeof m.id === 'number').map((m) => [m.id, m]));
  for (const m of incoming) map.set(m.id, { ...map.get(m.id), ...m });
  const pending = current.filter((m) => typeof m.id !== 'number');
  return [...[...map.values()].sort(byId), ...pending];
}

const newRun = (afterId, mine) => ({ afterId, mine, steps: [], text: '', error: null, startedAt: Date.now() });

/**
 * Chat state for one workspace: history, optimistic sends, and live agent runs keyed by run_id.
 * Streamed text is buffered and flushed every ~40ms so long answers don't re-render per token.
 */
export function useChat(workspaceId, me) {
  const [messages, setMessages] = useState([]);
  const [runs, setRuns] = useState({});
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const runsRef = useRef(runs);
  useEffect(() => {
    runsRef.current = runs;
  });
  const buffer = useRef({});
  const flushTimer = useRef(null);

  const flush = useCallback(() => {
    flushTimer.current = null;
    const pending = buffer.current;
    buffer.current = {};
    setRuns((prev) => {
      const next = { ...prev };
      for (const [runId, text] of Object.entries(pending)) {
        if (next[runId]) next[runId] = { ...next[runId], text: next[runId].text + text };
      }
      return next;
    });
  }, []);

  const loadLatest = useCallback(async () => {
    try {
      const res = await api.chat.history(workspaceId);
      setMessages((cur) => mergeMessages(cur, res.messages));
      setHasMore((h) => h || res.has_more);
      // Drop runs that finished while we were disconnected.
      setRuns((prev) => {
        const lastAi = Math.max(0, ...res.messages.filter((m) => m.role === 'ai').map((m) => m.id));
        return Object.fromEntries(Object.entries(prev).filter(([, r]) => r.error || r.afterId > lastAi || !lastAi));
      });
      setStatus('ready');
    } catch {
      setStatus((s) => (s === 'loading' ? 'error' : s));
    }
  }, [workspaceId]);

  useEffect(() => {
    loadLatest();
    return () => clearTimeout(flushTimer.current);
  }, [loadLatest]);

  const loadOlder = useCallback(async () => {
    const oldest = messages.find((m) => typeof m.id === 'number');
    if (!oldest || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await api.chat.history(workspaceId, oldest.id);
      setMessages((cur) => mergeMessages(cur, res.messages));
      setHasMore(res.has_more);
    } finally {
      setLoadingOlder(false);
    }
  }, [messages, loadingOlder, workspaceId]);

  useRealtime((e) => {
    switch (e.event) {
      case 'new_message': {
        const msg = e.message;
        setMessages((cur) => {
          const withoutTmp = e.client_id ? cur.filter((m) => m.clientId !== e.client_id) : cur;
          return mergeMessages(withoutTmp, [msg]);
        });
        if (e.run_id) {
          setRuns((prev) => (prev[e.run_id] ? prev : { ...prev, [e.run_id]: newRun(msg.id, msg.user_id === me?.id) }));
        }
        break;
      }
      case 'agent_status':
        setRuns((prev) => {
          const run = prev[e.run_id];
          if (!run || run.steps.at(-1) === e.step) return prev;
          return { ...prev, [e.run_id]: { ...run, steps: [...run.steps, e.step] } };
        });
        break;
      case 'stream_chunk':
        buffer.current[e.run_id] = (buffer.current[e.run_id] || '') + e.chunk;
        if (!flushTimer.current) flushTimer.current = setTimeout(flush, FLUSH_MS);
        break;
      case 'stream_reset':
        delete buffer.current[e.run_id];
        setRuns((prev) => (prev[e.run_id] ? { ...prev, [e.run_id]: { ...prev[e.run_id], text: '' } } : prev));
        break;
      case 'message_complete': {
        delete buffer.current[e.run_id];
        const trace = runsRef.current[e.run_id]?.steps || [];
        setRuns((prev) => {
          const next = { ...prev };
          delete next[e.run_id];
          return next;
        });
        const meta = { trace, cached: e.cached, grounded: e.grounded, usedWeb: e.used_web };
        setMessages((cur) => mergeMessages(cur, [{ ...e.message, meta }]));
        break;
      }
      case 'agent_error':
        delete buffer.current[e.run_id];
        setRuns((prev) =>
          prev[e.run_id] ? { ...prev, [e.run_id]: { ...prev[e.run_id], error: e.detail, text: '' } } : prev,
        );
        break;
      case 'chat_cleared':
        setMessages([]);
        setRuns({});
        setHasMore(false);
        break;
      default:
    }
  }, loadLatest);

  const send = useCallback(
    async (text) => {
      const clientId = uid();
      const tmp = {
        id: `tmp-${clientId}`,
        clientId,
        role: 'user',
        sender_name: me?.username,
        user_id: me?.id,
        message: text,
        created_at: new Date().toISOString(),
        pending: true,
      };
      setMessages((cur) => [...cur, tmp]);
      try {
        const res = await api.chat.send(workspaceId, text, clientId);
        // The socket usually delivers these first; this covers a lagging/disconnected socket.
        setMessages((cur) =>
          cur.map((m) => (m.clientId === clientId ? { ...m, id: res.user_message_id, pending: false } : m)),
        );
        setRuns((prev) => (prev[res.run_id] ? prev : { ...prev, [res.run_id]: newRun(res.user_message_id, true) }));
      } catch (err) {
        setMessages((cur) =>
          cur.map((m) => (m.clientId === clientId ? { ...m, pending: false, failed: errorMessage(err) } : m)),
        );
      }
    },
    [workspaceId, me],
  );

  const dismissRun = useCallback((runId) => {
    setRuns((prev) => {
      const next = { ...prev };
      delete next[runId];
      return next;
    });
  }, []);

  const removeLocal = useCallback((id) => setMessages((cur) => cur.filter((m) => m.id !== id)), []);

  const busy = Object.values(runs).some((r) => r.mine && !r.error);
  return { messages, runs, status, hasMore, loadingOlder, loadOlder, send, busy, dismissRun, removeLocal, reload: loadLatest };
}
