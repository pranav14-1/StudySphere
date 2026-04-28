from fastapi import FastAPI, HTTPException, status
from pydantic import BaseModel, Field
from typing import Optional
from datetime import datetime

app = FastAPI()

# 1. STATE MANAGEMENT (Fake Databases)
# Hum yahan dictionaries use kar rahe hain jahan 'key' ID hogi, taaki search fast ho.
fake_workspaces_db = {}
fake_tasks_db = {}

# Auto-incrementing IDs ke liye counters
workspace_id_counter = 1
task_id_counter = 1


# 2. PYDANTIC MODELS (Data Validation)

# --- Workspace Schemas ---
class WorkspaceCreate(BaseModel):
    # Field ka use karke hum validation rules lagate hain (max 50 chars)
    title: str = Field(..., max_length=50, description="Title of the workspace")
    description: Optional[str] = None

class WorkspaceResponse(WorkspaceCreate):
    # Response model mein hum ID add karte hain, jo Create model mein nahi hoti
    id: int

# --- Task Schemas ---
class TaskCreate(BaseModel):
    title: str
    status: str = "pending"  # Default value
    deadline: datetime       # Expects ISO 8601 format (e.g., "2026-04-08T10:30:00")

class TaskResponse(TaskCreate):
    id: int
    workspace_id: int        # Yeh task kis workspace ka hissa hai


# 3. ENDPOINTS (The API Contract)

# Endpoint 1: Create Workspace
# status_code set karna best practice hai (201 means 'Created')
@app.post("/workspaces", status_code=status.HTTP_201_CREATED, response_model=WorkspaceResponse)
def create_workspace(workspace: WorkspaceCreate):
    global workspace_id_counter
    
    # Naya record banayein ID ke saath
    new_workspace = workspace.model_dump() # Pydantic model ko dictionary mein convert karta hai
    new_workspace["id"] = workspace_id_counter
    
    # DB mein save karein
    fake_workspaces_db[workspace_id_counter] = new_workspace
    workspace_id_counter += 1
    
    return new_workspace

# Endpoint 2: Get Specific Workspace (Path Parameter)
@app.get("/workspaces/{workspace_id}", response_model=WorkspaceResponse)
def get_workspace(workspace_id: int):
    # Agar ID dictionary mein nahi hai, toh seedha 404 error phenko
    if workspace_id not in fake_workspaces_db:
        raise HTTPException(status_code=404, detail="Workspace not found")
    
    return fake_workspaces_db[workspace_id]

# Endpoint 3: Create Task inside a Workspace (Nested Routing)
@app.post("/workspaces/{workspace_id}/tasks", status_code=status.HTTP_201_CREATED, response_model=TaskResponse)
def create_task(workspace_id: int, task: TaskCreate):
    global task_id_counter
    
    # Pehle check karo ki parent (workspace) exist karta bhi hai ya nahi
    if workspace_id not in fake_workspaces_db:
        raise HTTPException(status_code=404, detail="Workspace not found. Cannot create task.")
    
    # Task object banayein
    new_task = task.model_dump()
    new_task["id"] = task_id_counter
    new_task["workspace_id"] = workspace_id  # Foreign Key relation establish ho gaya
    
    # DB mein save karein
    fake_tasks_db[task_id_counter] = new_task
    task_id_counter += 1
    
    return new_task

# Endpoint 4: Get Tasks with Filtering (Query Parameter)
# URL kuch aisi dikhegi: /tasks?status=pending ya /tasks?status=completed
@app.get("/tasks", response_model=list[TaskResponse])
def get_tasks(status: str = "pending"):
    filtered_tasks = []
    
    # DB ke saare tasks loop karke filter apply karein
    for task in fake_tasks_db.values():
        if task["status"] == status:
            filtered_tasks.append(task)
            
    return filtered_tasks