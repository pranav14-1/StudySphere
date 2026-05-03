from typing import TypedDict, Annotated, Sequence
import operator
from langgraph.graph import StateGraph, END
from langchain_core.messages import BaseMessage, HumanMessage, AIMessage
from google import genai
from core.config import settings
from services.rag_service import retrieve_context

# Define the State for our Agentic Workflow
class AgentState(TypedDict):
    messages: Annotated[Sequence[BaseMessage], operator.add]
    workspace_id: int
    db_session: any
    context: str

# Node 1: Retrieve context from PostgreSQL
def retrieve_node(state: AgentState):
    user_query = state["messages"][-1].content
    workspace_id = state["workspace_id"]
    db = state["db_session"]
    
    print(f"Agent: Retrieving context for workspace {workspace_id}...")
    context_text = retrieve_context(db, workspace_id, user_query)
    
    return {"context": context_text}

# Node 2: Generate answer using Gemini 2.0
def generate_node(state: AgentState):
    api_key = settings.gemini_api_key
    if not api_key or api_key == "dummy_key":
        return {"messages": [AIMessage(content="[Simulation] I am a dummy AI. Please add your GEMINI_API_KEY to your .env file to enable real answers.")]}

    client = genai.Client(api_key=api_key)
    context = state.get("context", "")
    user_query = state["messages"][-1].content
    
    system_instruction = (
        "You are 'StudySphere AI', an incredibly smart, helpful, and encouraging university study tutor. "
        "Answer the student's question using ONLY the following excerpts extracted from their uploaded PDF notes. "
        "If the answer is not contained in the context, politely inform them. "
        f"\n\n--- PDF Context ---\n{context}"
    )

    print("Agent: Generating response using Gemini...")
    
    # DEBUG: Find out exactly which models are supported
    try:
        models = [m.name for m in client.models.list()]
        print(f"\nDEBUG: Your API key supports these models: {models}\n")
    except Exception as e:
        print(f"\nDEBUG ERROR: {e}\n")

    # In newer versions of the SDK, config can be passed as a dict
    response = client.models.generate_content(
        model='gemini-2.5-flash', # We use 2.5 Flash as it is explicitly supported by your new API key
        contents=user_query,
        config={
            "system_instruction": system_instruction,
            "temperature": 0.2
        }
    )
    
    return {"messages": [AIMessage(content=response.text)]}

# Build and Compile the LangGraph
workflow = StateGraph(AgentState)

workflow.add_node("retrieve", retrieve_node)
workflow.add_node("generate", generate_node)

workflow.set_entry_point("retrieve")
workflow.add_edge("retrieve", "generate")
workflow.add_edge("generate", END)

# Compile the agent into a runnable app
study_agent = workflow.compile()

def run_study_agent(db, workspace_id: int, user_message: str) -> str:
    """Entry point for the API to trigger the autonomous workflow."""
    initial_state = {
        "messages": [HumanMessage(content=user_message)],
        "workspace_id": workspace_id,
        "db_session": db,
        "context": ""
    }
    
    # Run the graph
    final_state = study_agent.invoke(initial_state)
    
    # Extract the final AI response
    final_ai_message = final_state["messages"][-1].content
    return final_ai_message
