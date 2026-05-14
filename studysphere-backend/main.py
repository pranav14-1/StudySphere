from fastapi import FastAPI, Depends, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from api.endpoints import auth, workspace, chat
from api.dependencies import get_current_user
from models.user import User
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from core.rate_limit import limiter
from db.database import engine, Base
Base.metadata.create_all(bind=engine)


app = FastAPI(
    title="StudySphere API",
    description="Agentic Collaborative Study Platform",
    version="1.0.0"
)

# Initialize Rate Limiter
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# Set up CORS for frontend integration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], # For development. In prod, lock this down.
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Add Rate Limiting Middleware
app.add_middleware(SlowAPIMiddleware)

# Include Routers
app.include_router(auth.router, prefix="/auth", tags=["Authentication"])
app.include_router(workspace.router, prefix="/workspaces", tags=["Workspaces"])
app.include_router(chat.router, prefix="/workspaces", tags=["Agent Chatbot"])

from api.websockets import manager

@app.websocket("/ws/{workspace_id}")
async def websocket_endpoint(websocket: WebSocket, workspace_id: int):
    await manager.connect(websocket, workspace_id)
    try:
        while True:
            # Keep connection alive and listen for client disconnects
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket, workspace_id)

@app.get("/")
def read_root():
    return {"message": "Welcome to StudySphere API"}

# Example of a protected endpoint (requires JWT)
@app.get("/users/me", tags=["Users"])
def read_users_me(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "username": current_user.username,
        "email": current_user.email
    }

@app.get("/health")
def health_check():
    return {"status": "active"}
