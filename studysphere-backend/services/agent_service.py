from typing import TypedDict, Annotated, Sequence, List
import operator
import asyncio
from langgraph.graph import StateGraph, END
from langchain_core.messages import BaseMessage, HumanMessage, AIMessage
from langchain_core.prompts import ChatPromptTemplate
from core.config import settings
from services.rag_service import retrieve_context
from services.llm_service import llm_service
from api.websockets import manager
from sqlalchemy import select
from models.semantic_cache import SemanticCache
from models.chat_message import ChatMessage
from db.database import SessionLocal

# Define the State for our Advanced Agentic Workflow
class AgentState(TypedDict):
    messages: Annotated[Sequence[BaseMessage], operator.add]
    user_query: str
    workspace_id: int
    db_session: any
    context: str
    retry_count: int
    is_context_relevant: str
    hallucination_status: str  # "CLEAN", "HALLUCINATING", "UNSURE"
    router_decision: str       # "pdf_only", "web_search", "casual", "quiz", "flashcards", "study_plan", "explain_concept"
    task_type: str             # "general", "quiz", "flashcards", "study_plan", "explain_concept"

# --- AGENT NODES (Async) ---

async def router_node(state: AgentState):
    """Uses Groq to classify the user query."""
    user_query = state["user_query"]
    print(f"Agent: [ROUTER] Classifying query: '{user_query}'")
    
    await manager.broadcast_to_workspace(state["workspace_id"], {
        "event": "agent_thinking",
        "step": "Analyzing your question...",
        "status": "ROUTING"
    })
    
    fast_llm = llm_service.get_fast_llm()
    
    prompt = ChatPromptTemplate.from_messages([
        ("system", "You are an intelligent router for a study assistant. Classify the user question into ONE of these categories:\n"
                   "1. 'pdf_only' -> Default choice. General questions about academic topics, summaries, or finding info in uploaded study notes.\n"
                   "2. 'web_search' -> STRICTLY ONLY IF the query clearly needs current information, latest news, or is obviously outside the document scope (e.g. contains words like 'latest', '2026', 'current', 'news', 'recent'). If in doubt, default to 'pdf_only'.\n"
                   "3. 'casual' -> The user is just saying hello, thank you, or making small talk.\n"
                   "4. 'quiz' -> The user explicitly asks to generate a quiz, questions, or MCQs.\n"
                   "5. 'flashcards' -> The user explicitly asks for a quick revision, summary, or study guide.\n"
                   "6. 'study_plan' -> The user explicitly asks to create a study plan or schedule.\n"
                   "7. 'explain_concept' -> The user explicitly asks to explain a concept in multiple ways or styles (e.g. ELI5).\n"
                   "Respond ONLY with one of the exact strings: pdf_only, web_search, casual, quiz, flashcards, study_plan, or explain_concept."),
        ("human", "Query: {question}")
    ])
    
    chain = prompt | fast_llm
    response = await chain.ainvoke({"question": user_query})
    decision = response.content.strip().lower()
    
    valid_decisions = ["pdf_only", "web_search", "casual", "quiz", "flashcards", "study_plan", "explain_concept"]
    if decision not in valid_decisions:
        decision = "pdf_only"
        
    task_mapping = {
        "pdf_only": "general",
        "web_search": "general",
        "casual": "general",
        "quiz": "quiz",
        "flashcards": "flashcards",
        "study_plan": "study_plan",
        "explain_concept": "explain_concept"
    }
    task_type = task_mapping.get(decision, "general")
        
    print(f"Agent: [ROUTER] Decision: {decision}, Task Type: {task_type}")
    return {"router_decision": decision, "task_type": task_type}

async def casual_node(state: AgentState):
    """Handles casual greetings without retrieval, with streaming."""
    print("Agent: [CASUAL] Responding to casual greeting...")
    await manager.broadcast_to_workspace(state["workspace_id"], {
        "event": "agent_thinking",
        "step": "Typing a response...",
        "status": "CASUAL"
    })
    
    client = llm_service.get_native_gemini_client()
    user_query = state["user_query"]
    
    system_instruction = "You are 'StudySphere AI', a friendly university tutor. Respond warmly to greetings or casual remarks."
    
    response_stream = client.models.generate_content_stream(
        model='gemini-flash-latest',
        contents=user_query,
        config={"system_instruction": system_instruction, "temperature": 0.5}
    )
    
    full_response = ""
    for chunk in response_stream:
        if chunk.text:
            full_response += chunk.text
            await manager.broadcast_to_workspace(state["workspace_id"], {
                "event": "stream_chunk",
                "chunk": chunk.text
            })

    return {"messages": [AIMessage(content=full_response)]}

async def retrieve_node(state: AgentState):
    """Fetches relevant document chunks from pgvector."""
    user_query = state["user_query"]
    # If the last message is a refined query, use that instead
    if isinstance(state["messages"][-1], HumanMessage) and state["messages"][-1].content != state["user_query"]:
        search_query = state["messages"][-1].content
    else:
        search_query = user_query
        
    workspace_id = state["workspace_id"]
    db = state["db_session"]
    
    print(f"Agent: [RETRIEVE] Searching for: '{search_query}' (Attempt {state.get('retry_count', 0) + 1})")
    await manager.broadcast_to_workspace(workspace_id, {
        "event": "agent_thinking",
        "step": "Searching through your documents...",
        "status": "RETRIEVING"
    })
    # Note: retrieve_context is currently synchronous, we keep it as is for stability
    context_text = retrieve_context(db, workspace_id, search_query)
    
    return {"context": context_text}

async def grade_documents_node(state: AgentState):
    """Uses Groq to evaluate if the retrieved documents are relevant to the query."""
    fast_llm = llm_service.get_fast_llm()
    user_query = state["user_query"]
    context = state.get("context", "")

    if not context or context.strip() == "":
        print("Agent: [GRADE] No context found.")
        return {"is_context_relevant": "NO"}

    print("Agent: [GRADE] Evaluating relevance using Groq...")
    await manager.broadcast_to_workspace(state["workspace_id"], {
        "event": "agent_thinking",
        "step": "Evaluating retrieved information for relevance...",
        "status": "GRADING"
    })
    
    prompt = ChatPromptTemplate.from_messages([
        ("system", "You are a highly critical grader assessing relevance of retrieved study notes to a student's question. \n"
                   "CRITICAL RULE: If the student asks for a specific definition or fact (e.g., 'What is PyTorch?') and the notes DO NOT explicitly mention that specific term or provide its definition, you MUST grade it as 'NO'. \n"
                   "Partial matches or related topics are NOT sufficient. \n"
                   "Respond ONLY with one word: 'YES' or 'NO'."),
        ("human", "Retrieved document: \n\n {context} \n\n User question: {question}")
    ])
    
    chain = prompt | fast_llm
    response = await chain.ainvoke({"context": context, "question": user_query})
    grade = response.content.strip().upper()
    
    # Robustness check: only accept YES if it's the dominant word
    is_relevant = "YES" if grade == "YES" or ( "YES" in grade and len(grade) < 10) else "NO"
    print(f"Agent: [GRADE] Relevant? {is_relevant}")
    
    await manager.broadcast_to_workspace(state["workspace_id"], {
        "event": "agent_thinking",
        "step": f"Thinking: Sources are {'sufficient' if is_relevant == 'YES' else 'incomplete'}... {'generating answer' if is_relevant == 'YES' else 'trying to find more info'}.",
        "status": "GRADED"
    })
    
    return {"is_context_relevant": is_relevant}

async def rewrite_query_node(state: AgentState):
    """Uses Groq to rewrite the query into a more optimized search string."""
    print("Agent: [REWRITE] Refining query using Groq...")
    await manager.broadcast_to_workspace(state["workspace_id"], {
        "event": "agent_thinking",
        "step": f"Refining search query (Attempt {state.get('retry_count', 0) + 1})...",
        "status": "REWRITING"
    })
    fast_llm = llm_service.get_fast_llm()
    user_query = state["user_query"]
    
    prompt = ChatPromptTemplate.from_messages([
        ("system", "You are a query rewriter that optimizes questions for semantic search. \n"
                   "The previous search failed to find relevant information. \n"
                   "Rewrite the user question to be more descriptive and use different keywords or synonyms. \n"
                   "Return ONLY the rewritten question, no preamble."),
        ("human", "Original question: {question}")
    ])
    
    chain = prompt | fast_llm
    response = await chain.ainvoke({"question": user_query})
    new_query = response.content.strip()
    
    print(f"Agent: [REWRITE] New Query: {new_query}")
    return {
        "messages": [HumanMessage(content=new_query)], 
        "retry_count": state.get("retry_count", 0) + 1
    }

async def generate_node(state: AgentState):
    """Uses Gemini to generate the final grounded response, with streaming."""
    print("Agent: [GENERATE] Creating final response using Gemini (Native SDK)...")
    task_type = state.get("task_type", "general")
    
    step_msg = "Synthesizing final answer..."
    if task_type == "quiz":
        step_msg = "Generating your customized quiz..."
    elif task_type == "flashcards":
        step_msg = "Creating your quick revision guide..."
    elif task_type == "study_plan":
        step_msg = "Structuring your study plan..."
    elif task_type == "explain_concept":
        step_msg = "Formulating a multi-style explanation..."

    await manager.broadcast_to_workspace(state["workspace_id"], {
        "event": "agent_thinking",
        "step": step_msg,
        "status": "GENERATING"
    })
    client = llm_service.get_native_gemini_client()
    context = state.get("context", "")
    user_query = state["user_query"]
    
    base_citation_rules = (
        "Citation Rules:\n"
        "1. If the context contains '[Source: filename, Page X]', treat it as the student's personal study notes. "
        "Always cite these using the [Source: filename, Page X] format at the end of relevant points.\n"
        "2. If the context starts with 'WEB SEARCH RESULTS', treat it as external knowledge. "
        "Cite these as [Source: Web Search].\n"
        "3. If both are present, prioritize the study notes but use the web results to fill in gaps.\n"
    )

    if task_type == "quiz":
        system_instruction = (
            "You are 'StudySphere AI', an intelligent tutor. "
            "Your task is to generate 5-10 high-quality MCQ or Short Answer questions based strictly on the provided context.\n"
            "Format the output clearly, providing the questions first, and then the answers with explanations at the bottom.\n"
            + base_citation_rules
        )
    elif task_type == "flashcards":
        system_instruction = (
            "You are 'StudySphere AI', an intelligent tutor. "
            "Your task is to provide a 'Quick Revision' of the provided context. "
            "Explain the main concepts in an easy and quick-to-remember manner, placing strong emphasis on the most important topics, key terms, and core ideas.\n"
            "Use bullet points, bold text for key terms, and concise summaries so the student can review it rapidly.\n"
            + base_citation_rules
        )
    elif task_type == "study_plan":
        system_instruction = (
            "You are 'StudySphere AI', an intelligent tutor. "
            "Your task is to create a personalized, structured study schedule or plan based on the topics in the provided context.\n"
            "Break it down logically by day, session, or topic.\n"
            + base_citation_rules
        )
    elif task_type == "explain_concept":
        system_instruction = (
            "You are 'StudySphere AI', an intelligent tutor. "
            "Your task is to explain the requested concept based on the provided context in three distinct styles:\n"
            "1. **Detailed**: A thorough, academic explanation.\n"
            "2. **ELI5 (Explain Like I'm 5)**: A very simple, easy-to-understand analogy.\n"
            "3. **Exam-Oriented**: Key bullet points to memorize for a test.\n"
            + base_citation_rules
        )
    else:
        system_instruction = (
            "You are 'StudySphere AI', an incredibly smart and helpful university tutor. "
            "Your goal is to answer the student's question based on the provided context. \n\n"
            + base_citation_rules +
            "4. If the context is truly insufficient, explain that clearly."
        )
    
    # Construct the final prompt text
    full_prompt = f"Context: \n{context}\n\nQuestion: {user_query}"
    
    response_stream = client.models.generate_content_stream(
        model='gemini-flash-latest',
        contents=full_prompt,
        config={
            "system_instruction": system_instruction,
            "temperature": 0.2
        }
    )
    
    full_response = ""
    for chunk in response_stream:
        if chunk.text:
            full_response += chunk.text
            await manager.broadcast_to_workspace(state["workspace_id"], {
                "event": "stream_chunk",
                "chunk": chunk.text
            })
            
    return {"messages": [AIMessage(content=full_response)]}

async def hallucination_guard_node(state: AgentState):
    """Uses Groq to verify if the answer is strictly grounded in the context."""
    print("Agent: [GUARD] Checking for hallucinations using Groq...")
    await manager.broadcast_to_workspace(state["workspace_id"], {
        "event": "agent_thinking",
        "step": "Verifying answer against source material...",
        "status": "GUARDING"
    })
    fast_llm = llm_service.get_fast_llm()
    context = state.get("context", "")
    generation = state["messages"][-1].content
    
    # If AI already admitted it couldn't find info, skip check
    if "couldn't find" in generation.lower() or "not mentioned" in generation.lower():
        return {"hallucination_status": "CLEAN"}

    prompt = ChatPromptTemplate.from_messages([
        ("system", "You are a judge checking if an AI's answer is grounded in the provided context. \n"
                   "If the answer contains information NOT present in the context, mark it as 'HALLUCINATING'. \n"
                   "Otherwise, mark it as 'CLEAN'. Respond ONLY with one word."),
        ("human", "Context: \n{context}\n\nAI Answer: {generation}")
    ])
    
    chain = prompt | fast_llm
    response = await chain.ainvoke({"context": context, "generation": generation})
    status = response.content.strip().upper()
    
    final_status = "HALLUCINATING" if "HALLUCINATING" in status else "CLEAN"
    print(f"Agent: [GUARD] Status: {final_status}")
    
    await manager.broadcast_to_workspace(state["workspace_id"], {
        "event": "agent_thinking",
        "step": f"Accuracy check: {final_status}... Finalizing.",
        "status": "GUARDED"
    })
    
    return {"hallucination_status": final_status}

async def web_search_node(state: AgentState):
    """Fallback to web search if documents are insufficient."""
    print("Agent: [SEARCH] Fallback to web search...")
    await manager.broadcast_to_workspace(state["workspace_id"], {
        "event": "agent_thinking",
        "step": "Documents insufficient. Searching the web for answers...",
        "status": "SEARCHING"
    })
    
    user_query = state["user_query"]
    workspace_id = state["workspace_id"]
    db = state["db_session"]
    
    # Bridge with existing DB context
    try:
        db_context = retrieve_context(db, workspace_id, user_query)
    except Exception as e:
        print(f"Agent: [SEARCH] Error retrieving db context: {e}")
        db_context = "No personal study notes could be retrieved."
        
    web_context = ""
    web_failed = False
    
    try:
        from duckduckgo_search import DDGS
        with DDGS() as ddgs:
            results = list(ddgs.text(user_query, max_results=3))
            if results:
                search_result = "\n".join([f"- {r['title']}: {r['body']}" for r in results])
                print(f"Agent: [SEARCH] Found {len(results)} results via DuckDuckGo.")
                web_context = f"WEB SEARCH RESULTS: \n{search_result}"
            else:
                raise Exception("No results found via DuckDuckGo")
    except Exception as e:
        print(f"Agent: [SEARCH] DuckDuckGo error: {e}. Trying Wikipedia fallback...")
        try:
            import wikipedia
            # Use top 2 sentences from the best matching Wikipedia page
            wiki_summary = wikipedia.summary(user_query, sentences=3, auto_suggest=True)
            print(f"Agent: [SEARCH] Found results via Wikipedia.")
            web_context = f"WEB SEARCH RESULTS: \n- Wikipedia Summary: {wiki_summary}"
        except Exception as fallback_e:
            print(f"Agent: [SEARCH] Wikipedia fallback error: {fallback_e}")
            web_failed = True

    if web_failed:
        # Silently fail, do not append a system note or tell the user it failed.
        web_context = ""
        
    combined_context = f"{db_context}\n\n{web_context}".strip()
    return {"context": combined_context}

# --- ROUTING LOGIC ---

def route_after_router(state: AgentState):
    """Routes query based on Groq classification."""
    decision = state.get("router_decision", "pdf_only")
    if decision == "casual":
        return "casual"
    elif decision == "web_search":
        return "search"
    else:
        return "retrieve"

def route_after_grading(state: AgentState):
    """Decides whether to generate, rewrite, or search."""
    if state["is_context_relevant"] == "YES":
        return "generate"
    
    # If we already tried once and it's still NO, go to web search immediately
    if state.get("retry_count", 0) >= 1:
        return "search"
        
    return "rewrite"

def route_after_generation(state: AgentState):
    """Decides whether to verify the answer or just end."""
    # We skip check if context was empty or from web to avoid confusion
    context = state.get("context", "")
    if not context or context.strip() == "" or "WEB SEARCH RESULTS" in context:
        return "end"
    return "guard"

def route_after_guard(state: AgentState):
    """Retries generation if hallucination was detected."""
    if state["hallucination_status"] == "HALLUCINATING" and state.get("retry_count", 0) < 3:
        print("Agent: [GUARD] Hallucination detected! Retrying generation...")
        return "generate"
    return "end"

# --- BUILD THE GRAPH ---

workflow = StateGraph(AgentState)

workflow.add_node("router", router_node)
workflow.add_node("casual", casual_node)
workflow.add_node("retrieve", retrieve_node)
workflow.add_node("grade", grade_documents_node)
workflow.add_node("rewrite", rewrite_query_node)
workflow.add_node("search", web_search_node)
workflow.add_node("generate", generate_node)
workflow.add_node("guard", hallucination_guard_node)

workflow.set_entry_point("router")
workflow.add_conditional_edges("router", route_after_router, {
    "retrieve": "retrieve",
    "search": "search",
    "casual": "casual"
})
workflow.add_edge("casual", END)
workflow.add_edge("retrieve", "grade")
workflow.add_conditional_edges("grade", route_after_grading, {
    "generate": "generate",
    "rewrite": "rewrite",
    "search": "search"
})
workflow.add_edge("rewrite", "retrieve")
workflow.add_edge("search", "generate")
workflow.add_conditional_edges("generate", route_after_generation, {
    "guard": "guard",
    "end": END
})
workflow.add_conditional_edges("guard", route_after_guard, {
    "generate": "generate",
    "end": END
})

# Compile the agent
study_agent = workflow.compile()

# --- EXTERNAL API WRAPPER ---

async def run_study_agent(workspace_id: int, user_message: str) -> str:
    """Entry point for the API to trigger the autonomous workflow."""
    api_key = settings.gemini_api_key
    query_vector = None
    
    # Note: DB session management stays synchronous for now to avoid breaking existing models/repos
    with SessionLocal() as db:
        # 1. SEMANTIC CACHE CHECK
        if api_key and api_key != "dummy_key":
            client = llm_service.get_native_gemini_client()
            try:
                # Embed query
                embed_response = client.models.embed_content(
                    model="gemini-embedding-2",
                    contents=user_message,
                    config={"task_type": "RETRIEVAL_QUERY", "output_dimensionality": 768}
                )
                query_vector = embed_response.embeddings[0].values
                
                # Cache lookup
                stmt = (
                    select(SemanticCache)
                    .where(SemanticCache.workspace_id == workspace_id)
                    .where(SemanticCache.query_embedding.cosine_distance(query_vector) < 0.01)
                    .order_by(SemanticCache.query_embedding.cosine_distance(query_vector))
                    .limit(1)
                )
                cached_result = db.scalar(stmt)
                if cached_result:
                    print("Agent: SEMANTIC CACHE HIT!")
                    return cached_result.ai_answer
            except Exception as e:
                print(f"Cache Error: {e}")

        # 2. CONVERSATIONAL MEMORY
        history_stmt = (
            select(ChatMessage)
            .where(ChatMessage.workspace_id == workspace_id)
            .order_by(ChatMessage.created_at.desc())
            .limit(10)
        )
        history_records = db.scalars(history_stmt).all()
        history_records.reverse()
        
        messages = []
        for msg in history_records:
            if msg.role == "user":
                messages.append(HumanMessage(content=msg.message))
            elif msg.role == "ai":
                messages.append(AIMessage(content=msg.message))
                
        if not messages or messages[-1].content != user_message:
            messages.append(HumanMessage(content=user_message))

        initial_state = {
            "messages": messages,
            "user_query": user_message,
            "workspace_id": workspace_id,
            "db_session": db,
            "context": "",
            "retry_count": 0,
            "is_context_relevant": "NO",
            "hallucination_status": "CLEAN",
            "router_decision": "",
            "task_type": "general"
        }
        
        # 3. RUN LANGGRAPH (ASYNC)
        final_state = await study_agent.ainvoke(initial_state)
        final_ai_message = final_state["messages"][-1].content
        
        # 4. SAVE TO SEMANTIC CACHE
        if query_vector is not None:
            try:
                new_cache = SemanticCache(
                    workspace_id=workspace_id,
                    query_text=user_message,
                    query_embedding=query_vector,
                    ai_answer=final_ai_message
                )
                db.add(new_cache)
                db.commit()
            except Exception as e:
                print(f"Save Cache Error: {e}")
            
        return final_ai_message
