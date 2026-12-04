import axios from 'axios';

export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '');
export const WS_URL = API_URL.replace(/^http/, 'ws');

const TOKEN_KEY = 'ss:token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

const http = axios.create({ baseURL: API_URL, timeout: 30000 });

http.interceptors.request.use((config) => {
  const token = tokenStore.get();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

const unauthorizedListeners = new Set();
export const onUnauthorized = (cb) => {
  unauthorizedListeners.add(cb);
  return () => unauthorizedListeners.delete(cb);
};

http.interceptors.response.use(
  (res) => res,
  (error) => {
    const status = error.response?.status;
    const url = error.config?.url || '';
    if (status === 401 && !url.startsWith('/auth/login') && !url.startsWith('/auth/register')) {
      unauthorizedListeners.forEach((cb) => cb());
    }
    return Promise.reject(error);
  },
);

/** Turns any API error into one readable sentence. */
export function errorMessage(error, fallback = 'Something went wrong. Please try again.') {
  if (!error?.response) {
    return error?.code === 'ECONNABORTED'
      ? 'The server took too long to respond.'
      : import.meta.env.DEV
        ? `Can't reach the API at ${API_URL}. Is the backend running?`
        : "Can't reach the server. Check your connection.";
  }
  const { status, data } = error.response;
  if (status === 429) return "You're going a bit fast. Please wait a moment and try again.";
  const detail = data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.length) {
    const first = detail[0];
    const field = first.loc?.[first.loc.length - 1];
    const msg = (first.msg || '').replace(/^Value error, /, '');
    return field && typeof field === 'string' && field !== 'body' ? `${capitalize(field)}: ${msg}` : msg;
  }
  return fallback;
}

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const data = (p) => p.then((r) => r.data);

export const api = {
  auth: {
    login: (username, password) =>
      data(
        http.post('/auth/login', new URLSearchParams({ username, password }), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }),
      ),
    register: (username, email, password) => data(http.post('/auth/register', { username, email, password })),
    me: () => data(http.get('/auth/me')),
  },
  workspaces: {
    list: () => data(http.get('/workspaces/')),
    get: (id) => data(http.get(`/workspaces/${id}`)),
    create: (title, description) => data(http.post('/workspaces/', { title, description: description || null })),
    update: (id, patch) => data(http.patch(`/workspaces/${id}`, patch)),
    remove: (id) => data(http.delete(`/workspaces/${id}`)),
    members: (id) => data(http.get(`/workspaces/${id}/members`)),
    removeMember: (id, userId) => data(http.delete(`/workspaces/${id}/members/${userId}`)),
    invite: (id) => data(http.get(`/workspaces/${id}/invite`)),
    rotateInvite: (id) => data(http.post(`/workspaces/${id}/invite/rotate`)),
    join: (code) => data(http.post('/workspaces/join', { code })),
  },
  documents: {
    list: (wid) => data(http.get(`/workspaces/${wid}/documents`)),
    upload: (wid, file, onProgress) => {
      const form = new FormData();
      form.append('file', file);
      return data(
        http.post(`/workspaces/${wid}/documents`, form, {
          timeout: 0,
          onUploadProgress: (e) => e.total && onProgress?.(e.loaded / e.total),
        }),
      );
    },
    retry: (wid, docId) => data(http.post(`/workspaces/${wid}/documents/${docId}/retry`)),
    remove: (wid, docId) => data(http.delete(`/workspaces/${wid}/documents/${docId}`)),
  },
  chat: {
    send: (wid, message, clientId) => data(http.post(`/workspaces/${wid}/chat`, { message, client_id: clientId })),
    history: (wid, beforeId, limit = 40) =>
      data(http.get(`/workspaces/${wid}/messages`, { params: { before_id: beforeId || undefined, limit } })),
    clear: (wid) => data(http.delete(`/workspaces/${wid}/messages`)),
  },
};
