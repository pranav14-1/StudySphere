import { WS_URL } from './api';

const HEARTBEAT_MS = 25000;
const MAX_BACKOFF_MS = 30000;

/**
 * One authenticated realtime connection to a workspace.
 * - Authenticates with the first message (token never goes in the URL).
 * - Reconnects with exponential backoff and calls `onReconnect` so callers can resync.
 * - Stops on auth/permission close codes.
 */
export class WorkspaceSocket {
  constructor(workspaceId, token, { onEvent, onStatus, onReconnect, onFatal } = {}) {
    this.workspaceId = workspaceId;
    this.token = token;
    this.handlers = { onEvent, onStatus, onReconnect, onFatal };
    this.attempt = 0;
    this.closedByUser = false;
    this.hasConnected = false;
    this.connect();
  }

  setStatus(status) {
    this.status = status;
    this.handlers.onStatus?.(status);
  }

  connect() {
    this.setStatus(this.hasConnected ? 'reconnecting' : 'connecting');
    const ws = new WebSocket(`${WS_URL}/ws/${this.workspaceId}`);
    this.ws = ws;

    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: this.token }));

    ws.onmessage = (e) => {
      let data;
      try {
        data = JSON.parse(e.data);
      } catch {
        return;
      }
      if (data.event === 'ready') {
        const isReconnect = this.hasConnected;
        this.hasConnected = true;
        this.attempt = 0;
        this.setStatus('open');
        this.startHeartbeat();
        if (isReconnect) this.handlers.onReconnect?.();
        return;
      }
      if (data.event === 'pong') return;
      this.handlers.onEvent?.(data);
    };

    ws.onclose = (e) => {
      this.stopHeartbeat();
      if (this.closedByUser) return;
      if (e.code === 4401 || e.code === 4403 || e.code === 4404) {
        this.setStatus('closed');
        this.handlers.onFatal?.(e.code);
        return;
      }
      this.setStatus('reconnecting');
      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.attempt) + Math.random() * 500;
      this.attempt += 1;
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'ping' }));
    }, HEARTBEAT_MS);
  }

  stopHeartbeat() {
    clearInterval(this.heartbeat);
  }

  close() {
    this.closedByUser = true;
    clearTimeout(this.retryTimer);
    this.stopHeartbeat();
    this.ws?.close();
  }
}
