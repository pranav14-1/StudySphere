class WebSocketService {
  constructor() {
    this.ws = null;
    this.listeners = new Map();
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 5;
    this.reconnectInterval = 3000; // 3 seconds
    this.workspaceId = null;
    this.token = null;
  }

  connect(workspaceId, token) {
    this.workspaceId = workspaceId;
    this.token = token;

    if (this.ws) {
      this.ws.onclose = null; // Remove previous close handler to avoid loop
      this.ws.close();
    }
    
    const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:8001';
    // Convert http:// to ws:// and https:// to wss://
    const wsUrl = apiUrl.replace(/^http/, 'ws') + `/ws/${workspaceId}`;
    
    this.ws = new WebSocket(wsUrl);
    this.ws.onopen = () => {
      console.log(`WebSocket Connected to workspace ${workspaceId}`);
      this.reconnectAttempts = 0;
    };

    this.ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        console.log("WebSocket Event Received:", data.event, data);
        
        if (this.listeners.has(data.event)) {
          this.listeners.get(data.event).forEach(callback => callback(data));
        }
      } catch (err) {
        console.error("Failed to parse WebSocket message", err);
      }
    };

    this.ws.onclose = () => {
      console.log("WebSocket Disconnected");
      if (this.reconnectAttempts < this.maxReconnectAttempts) {
        this.reconnectAttempts++;
        console.log(`Attempting to reconnect (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
        setTimeout(() => {
          if (this.workspaceId) this.connect(this.workspaceId, this.token);
        }, this.reconnectInterval);
      }
    };
    
    this.ws.onerror = (error) => {
      console.error("WebSocket Error:", error);
    };
  }

  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event).push(callback);
  }

  off(event, callback) {
    if (this.listeners.has(event)) {
      this.listeners.set(
        event, 
        this.listeners.get(event).filter(cb => cb !== callback)
      );
    }
  }

  disconnect() {
    this.workspaceId = null;
    this.reconnectAttempts = this.maxReconnectAttempts; // Stop reconnecting
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

export const wsService = new WebSocketService();
