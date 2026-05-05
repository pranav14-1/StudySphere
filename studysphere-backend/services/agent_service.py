from typing import TypedDict, Annotated, Sequence
import operator
from langgraph.graph import StateGraph, END
from langchain_core.messages import BaseMessage, HumanMessage, AIMessage
from google import genai
from core.config import settings
from services.rag_service import retrieve_context
from sqlalchemy import select
from models.semantic_cache import SemanticCache
from models.chat_message import ChatMessage
from db.database import SessionLocal

# Define the State for our Agentic Workflow
class AgentState(TypedDict):
    messages: Annotated[Sequence[BaseMessage], operator.add]
    user_query: str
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
    user_query = state["user_query"] # Evaluate against the original question
    
    print("Agent: Evaluating if retrieved context contains the answer...")
    prompt = f"Does the following context contain enough information to answer the user's query: '{user_query}'?\nContext: {context}\nRespond STRICTLY with 'YES' or 'NO'."
    
    response = client.models.generate_content(model='gemini-flash-latest', contents=prompt)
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
    
    user_query = state["user_query"]
    
    if not api_key or api_key == "dummy_key":
        refined_query = user_query + " additional details"
    else:
        client = genai.Client(api_key=api_key)
        prompt = f"The user asked: '{user_query}'. Our initial document search failed to find the answer. Please rewrite this query into a highly optimized semantic search string using different keywords or synonyms to try and find the answer in a textbook or PDF.\nReturn ONLY the new search string."
        response = client.models.generate_content(model='gemini-flash-latest', contents=prompt)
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
    user_query = state["user_query"] # Always answer the original question
    
    system_instruction = (
        "You are 'StudySphere AI', an incredibly smart, helpful, and encouraging university study tutor. "
        "Answer the student's question using ONLY the following excerpts extracted from their uploaded PDF notes. "
        "If the answer is not contained in the context, politely inform them. "
        "IMPORTANT: You MUST include inline citations for every piece of information you provide. "
        "Use the exact [Source: filename, Page X] format provided in the excerpts. "
        f"\n\n--- PDF Context ---\n{context}"
    )

    print("Agent: Generating final response using Gemini...")
    
    response = client.models.generate_content(
        model='gemini-flash-latest',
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

def run_study_agent(workspace_id: int, user_message: str) -> str:
    """Entry point for the API to trigger the autonomous workflow."""
    api_key = settings.gemini_api_key
    query_vector = None
    
    with SessionLocal() as db:
        # 1. SEMANTIC CACHE CHECK
        if api_key and api_key != "dummy_key":
            client = genai.Client(api_key=api_key)
            # Embed the exact user query
            embed_response = client.models.embed_content(
                model="gemini-embedding-2",
                contents=user_message,
                config={"task_type": "RETRIEVAL_QUERY", "output_dimensionality": 768}
            )
            query_vector = embed_response.embeddings[0].values
            
            # Search cache for >99% similarity (cosine distance < 0.01) to prevent false positives
            stmt = (
                select(SemanticCache)
                .where(SemanticCache.workspace_id == workspace_id)
                .where(SemanticCache.query_embedding.cosine_distance(query_vector) < 0.01)
                .order_by(SemanticCache.query_embedding.cosine_distance(query_vector))
                .limit(1)
            )
            cached_result = db.scalar(stmt)
            if cached_result:
                print("Agent: SEMANTIC CACHE HIT! Bypassing LangGraph!")
                return cached_result.ai_answer

        # 2. CONVERSATIONAL MEMORY
        history_stmt = (
            select(ChatMessage)
            .where(ChatMessage.workspace_id == workspace_id)
            .order_by(ChatMessage.created_at.desc())
            .limit(20)
        )
        history_records = db.scalars(history_stmt).all()
        history_records.reverse() # Oldest to newest
        
        messages = []
        for msg in history_records:
            if msg.role == "user":
                messages.append(HumanMessage(content=msg.message))
            elif msg.role == "ai":
                messages.append(AIMessage(content=msg.message))
                
        # Fallback if history is empty (or current message wasn't saved yet)
        if not messages or messages[-1].content != user_message:
            messages.append(HumanMessage(content=user_message))

        initial_state = {
            "messages": messages,
            "user_query": user_message,
            "workspace_id": workspace_id,
            "db_session": db,
            "context": "",
            "retry_count": 0,
            "is_context_sufficient": "NO"
        }
        
        # 3. RUN LANGGRAPH
        final_state = study_agent.invoke(initial_state)
        final_ai_message = final_state["messages"][-1].content
        
        # 4. SAVE TO SEMANTIC CACHE
        if query_vector is not None:
            new_cache = SemanticCache(
                workspace_id=workspace_id,
                query_text=user_message,
                query_embedding=query_vector,
                ai_answer=final_ai_message
            )
            db.add(new_cache)
            db.commit()
            
        return final_ai_message
