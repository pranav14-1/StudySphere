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
    retry_count: int
    is_context_sufficient: str

# Node 1: Retrieve context from PostgreSQL
def retrieve_node(state: AgentState):
    user_query = state["messages"][-1].content
    workspace_id = state["workspace_id"]
    db = state["db_session"]
    
    print(f"Agent: Retrieving context for workspace {workspace_id} (Attempt {state.get('retry_count', 0) + 1})...")
    context_text = retrieve_context(db, workspace_id, user_query)
    
    return {"context": context_text}

# Node 2: Evaluate context using Gemini
def evaluate_node(state: AgentState):
    api_key = settings.gemini_api_key
    if not api_key or api_key == "dummy_key":
        return {"is_context_sufficient": "YES"}

    client = genai.Client(api_key=api_key)
    context = state.get("context", "")
    user_query = state["messages"][0].content # Evaluate against the original question
    
    print("Agent: Evaluating if retrieved context contains the answer...")
    prompt = f"Does the following context contain enough information to answer the user's query: '{user_query}'?\nContext: {context}\nRespond STRICTLY with 'YES' or 'NO'."
    
    response = client.models.generate_content(model='gemini-2.5-flash', contents=prompt)
    answer = response.text.strip().upper()
    print(f"Agent Evaluation: {answer}")
    
    # Clean up yes/no in case the model adds punctuation
    if "YES" in answer:
        answer = "YES"
    else:
        answer = "NO"
        
    return {"is_context_sufficient": answer, "retry_count": state.get("retry_count", 0) + 1}

# Node 3: Refine the search query
def refine_node(state: AgentState):
    print("Agent: Context was insufficient. Refining the search query...")
    api_key = settings.gemini_api_key
    
    user_query = state["messages"][0].content
    
    if not api_key or api_key == "dummy_key":
        refined_query = user_query + " additional details"
    else:
        client = genai.Client(api_key=api_key)
        prompt = f"The user asked: '{user_query}'. Our initial document search failed to find the answer. Please rewrite this query into a highly optimized semantic search string using different keywords or synonyms to try and find the answer in a textbook or PDF.\nReturn ONLY the new search string."
        response = client.models.generate_content(model='gemini-2.5-flash', contents=prompt)
        refined_query = response.text.strip()
        
    print(f"Agent Refined Query: {refined_query}")
    
    # Append the new query to messages so retrieve_node uses it next time
    return {"messages": [HumanMessage(content=refined_query)]}

# Node 4: Generate final answer
def generate_node(state: AgentState):
    api_key = settings.gemini_api_key
    if not api_key or api_key == "dummy_key":
        return {"messages": [AIMessage(content="[Simulation] I am a dummy AI. Please add your GEMINI_API_KEY to your .env file to enable real answers.")]}

    client = genai.Client(api_key=api_key)
    context = state.get("context", "")
    user_query = state["messages"][0].content # Always answer the original question
    
    system_instruction = (
        "You are 'StudySphere AI', an incredibly smart, helpful, and encouraging university study tutor. "
        "Answer the student's question using ONLY the following excerpts extracted from their uploaded PDF notes. "
        "If the answer is not contained in the context, politely inform them. "
        f"\n\n--- PDF Context ---\n{context}"
    )

    print("Agent: Generating final response using Gemini...")
    
    response = client.models.generate_content(
        model='gemini-2.5-flash',
        contents=user_query,
        config={
            "system_instruction": system_instruction,
            "temperature": 0.2
        }
    )
    
    return {"messages": [AIMessage(content=response.text)]}

# Routing function for conditional edges
def check_evaluation(state: AgentState):
    # If the context is good, OR we've already retried twice (prevent infinite loops), go to generate
    if state.get("is_context_sufficient") == "YES" or state.get("retry_count", 0) >= 2:
        return "generate"
    return "refine"

# Build and Compile the LangGraph
workflow = StateGraph(AgentState)

workflow.add_node("retrieve", retrieve_node)
workflow.add_node("evaluate", evaluate_node)
workflow.add_node("refine", refine_node)
workflow.add_node("generate", generate_node)

workflow.set_entry_point("retrieve")
workflow.add_edge("retrieve", "evaluate")
workflow.add_conditional_edges("evaluate", check_evaluation)
workflow.add_edge("refine", "retrieve")
workflow.add_edge("generate", END)

# Compile the agent into a runnable app
study_agent = workflow.compile()

def run_study_agent(db, workspace_id: int, user_message: str) -> str:
    """Entry point for the API to trigger the autonomous workflow."""
    initial_state = {
        "messages": [HumanMessage(content=user_message)],
        "workspace_id": workspace_id,
        "db_session": db,
        "context": "",
        "retry_count": 0,
        "is_context_sufficient": "NO"
    }
    
    # Run the graph
    final_state = study_agent.invoke(initial_state)
    
    # Extract the final AI response
    final_ai_message = final_state["messages"][-1].content
    return final_ai_message
