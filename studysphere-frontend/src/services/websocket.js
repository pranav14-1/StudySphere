class WebSocketService {
  constructor() {
    this.ws = null;
    this.listeners = new Map();
  }

  connect(workspaceId, token) {
    if (this.ws) {
      this.ws.close();
    }
    
    this.ws = new WebSocket(`ws://localhost:8001/ws/${workspaceId}`);

    this.ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      console.log("WebSocket Event Received:", data.event);
      
      // Dispatch event to registered listeners
      if (this.listeners.has(data.event)) {
        this.listeners.get(data.event).forEach(callback => callback(data));
      }
    };

    this.ws.onclose = () => {
      console.log("WebSocket Disconnected");
    };
    
    this.ws.onerror = (error) => {
      console.error("WebSocket Error:", error);
    };
  }

  // Subscribe a component to a specific event
  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event).push(callback);
  }

  // Unsubscribe a component to prevent memory leaks
  off(event, callback) {
    if (this.listeners.has(event)) {
      this.listeners.set(
        event, 
        this.listeners.get(event).filter(cb => cb !== callback)
      );
    }
  }

  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.listeners.clear();
  }
}

export const wsService = new WebSocketService();
