import axios from 'axios';

// Default to localhost for development if env var is not set
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8001';
const api = axios.create({
  baseURL: API_URL,
});

// Auto-inject JWT token into every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const auth = {
  login: (username, password) => {
    const formData = new URLSearchParams();
    formData.append('username', username);
    formData.append('password', password);
    return api.post('/auth/login', formData, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
  },
  register: (username, email, password) => api.post('/auth/register', { username, email, password }),
};

export const workspaces = {
  getAll: () => api.get('/workspaces/'),
  create: (title, description) => api.post('/workspaces/', { title, description }),
  getDocuments: (workspaceId) => api.get(`/workspaces/${workspaceId}/documents`),
  upload: (workspaceId, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post(`/workspaces/${workspaceId}/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  chat: (workspaceId, message) => api.post(`/workspaces/${workspaceId}/chat`, { message }),
  getChatHistory: (workspaceId) => api.get(`/workspaces/${workspaceId}/chat/history`),
  generateInvite: (workspaceId) => api.post(`/workspaces/${workspaceId}/invite`),
  join: (inviteHash) => api.post(`/workspaces/join/${inviteHash}`),
  update: (workspaceId, title) => api.put(`/workspaces/${workspaceId}`, { title }),
  delete: (workspaceId) => api.delete(`/workspaces/${workspaceId}`),
};

export default api;
