"""Agentic RAG pipeline (LangGraph).

    analyze ──► (semantic cache hit) ──────────────────────────────► END
       │
       ├─► casual ─────────────────────────────► generate ─► END
       ├─► web_search ─────────────────────────► generate ─► END
       └─► retrieve ─► grade ─┬─(relevant)─────► generate ─► guard ─┬─► END
                 ▲            ├─(1st miss)─► rewrite                └─(unsupported, once)─► generate
                 └────────────┘
                              └─(2nd miss)─► web_search ─► generate

* `analyze` makes ONE fast Groq call that both routes the question and rewrites follow-ups into a
  standalone query, while the raw question is embedded in parallel.
* Every step is async; DB work runs in worker threads, so one run never blocks other users.
* Every event carries a `run_id`, so concurrent questions in a shared workspace never interleave.
"""

import asyncio
import logging
import re
import uuid
from typing import Any, TypedDict

from langgraph.graph import END, StateGraph
from sqlalchemy import delete, select

from api.websockets import manager
from core.config import settings
from db.database import run_db
from models.chat_message import ChatMessage
from models.semantic_cache import SemanticCache
from schemas.chat import ChatMessageResponse
from services import llm
from services.rag_service import (
    RetrievedChunk,
    format_context,
    overview_chunks,
    search_chunks,
    unique_sources,
)

logger = logging.getLogger(__name__)

AI_SENDER = "StudySphere AI"
ROUTES = ("pdf_only", "web_search", "casual", "quiz", "flashcards", "study_plan", "explain_concept")
TASK_ROUTES = {"quiz", "flashcards", "study_plan", "explain_concept"}
MAX_GENERATIONS = 2  # first answer + at most one stricter retry if the guard flags it
MAX_REWRITES = 1


class AgentState(TypedDict, total=False):
    workspace_id: int
    run_id: str
    question: str
    history: list[dict]  # [{"role": "user" | "model", "text": str}]
    route: str
    topic: str
    search_query: str
    query_vector: list[float] | None
    chunks: list[RetrievedChunk]
    web_context: str
    used_web: bool
    relevant: bool
    rewrites: int
    answer: str
    gen_attempts: int
    grounded: bool
    cached: bool
    sources: list[dict]


# ---------------------------------------------------------------- events


async def _emit(state: AgentState, event: str, **data: Any) -> None:
    await manager.broadcast(state["workspace_id"], {"event": event, "run_id": state["run_id"], **data})


async def _step(state: AgentState, status: str, step: str) -> None:
    await _emit(state, "agent_status", status=status, step=step)


# ---------------------------------------------------------------- prompts

ROUTER_SYSTEM = """You are the router for a study assistant. Students upload their notes (PDFs) and ask questions.
Return a JSON object with exactly these keys:
  "route": one of
     "pdf_only"        - default; any academic question, explanation or lookup in their notes
     "web_search"      - ONLY if the question clearly needs current/live information (news, "latest", prices, this year's events)
     "casual"          - ONLY greetings, thanks or small talk that asks for no facts (e.g. "hi", "thanks!", "what can you do?").
                         Any factual question, even about an app, product or system, is NOT casual: use "pdf_only"
     "quiz"            - they ask for a quiz, practice questions or MCQs
     "flashcards"      - they ask for quick revision, a summary sheet, key points or flashcards
     "study_plan"      - they ask for a study plan, timetable or schedule
     "explain_concept" - they ask to explain something in multiple ways / simply (ELI5)
  "standalone_query": the latest question rewritten so it makes sense WITHOUT the conversation
                      (resolve words like "it", "that", "more"); copy it unchanged if already standalone
  "topic": the specific subject they mean, or "" if they mean all of their notes
When unsure, use "pdf_only"."""

GRADER_SYSTEM = """You judge whether retrieved study notes can answer a student's question.
Reply YES if the notes contain information that directly answers it (definitions, facts, explanations of the asked term).
Reply NO if the notes only touch related topics without answering it.
Reply with one word: YES or NO."""

REWRITE_SYSTEM = """A semantic search over a student's notes found nothing useful for their question.
Rewrite the question as a short search query using different keywords, synonyms and the key technical terms.
Return only the query."""

GUARD_SYSTEM = """You verify an AI tutor's answer against the source notes it was given.
Reply SUPPORTED if the factual claims in the answer are backed by the notes (paraphrasing and connecting sentences are fine).
Reply UNSUPPORTED if the answer states specific facts that are not in the notes.
Reply with one word."""

CITATION_RULES = """
Citation rules:
- Notes are labelled "[Source: <file>, Page <n>]". After each point that uses them, cite exactly in that format, e.g. [Source: lecture1.pdf, Page 4].
- Web results are labelled "WEB SEARCH RESULTS". Cite them as [Source: Web Search].
- Prefer the student's notes; use web results only to fill gaps.
- Never invent sources or page numbers."""

TASK_PROMPTS = {
    "quiz": "Create 5-10 high-quality questions (mostly multiple choice, a few short answer) from the notes. "
    "List the questions first, then an **Answers** section with brief explanations.",
    "flashcards": "Write a quick-revision sheet: the most important concepts, key terms in **bold**, "
    "short bullet points and memorable one-liners. Optimise for fast review.",
    "study_plan": "Create a structured, realistic study plan from the topics in the notes, "
    "broken down by day or session with goals and a short self-check for each.",
    "explain_concept": "Explain the concept in three labelled styles: **Detailed** (thorough, academic), "
    "**ELI5** (simple analogy) and **Exam-oriented** (bullet points to memorise).",
}

STEP_MESSAGES = {
    "quiz": "Writing your quiz",
    "flashcards": "Building your revision sheet",
    "study_plan": "Structuring your study plan",
    "explain_concept": "Preparing a multi-style explanation",
    "casual": "Typing",
}


def _system_prompt(route: str, *, has_notes: bool, has_web: bool, strict: bool) -> str:
    base = "You are StudySphere AI, a friendly and precise university tutor. Format answers in clean Markdown."
    if route == "casual":
        return (
            base
            + " Reply warmly and briefly. If relevant, mention you can quiz them, summarise or explain their uploaded notes."
            + " Never state facts, numbers or specifications here: if they asked something factual, say you'll look it"
            + " up in their notes if they ask it as a question."
        )
    task = TASK_PROMPTS.get(route, "Answer the student's question using the provided material.")
    task += " Get straight to the content: no greetings or filler openers."
    parts = [base, task, CITATION_RULES]
    if not has_notes and not has_web:
        parts.append(
            "No relevant material was found in the student's notes. Say so clearly in one sentence, "
            "then give a short general answer explicitly labelled as general knowledge (no citations)."
        )
    if strict:
        parts.append(
            "IMPORTANT: Your previous draft included claims not supported by the notes. "
            "Only state what the notes support; if something is missing, say it is not covered in the notes."
        )
    return "\n\n".join(parts)


def _norm(text: str) -> str:
    return re.sub(r"\W+", " ", text.lower()).strip()


def _router_input(state: AgentState) -> str:
    turns = state.get("history") or []
    convo = "\n".join(f"{t['role']}: {t['text'][:300]}" for t in turns[-4:]) or "(none)"
    return f"Conversation so far:\n{convo}\n\nLatest question: {state['question']}"


def _swallow(task: asyncio.Task) -> None:
    if not task.cancelled():
        task.exception()


# ---------------------------------------------------------------- DB helpers (run in threads)


def _cache_lookup(db, workspace_id: int, vector: list[float]):
    distance = SemanticCache.query_embedding.cosine_distance(vector)
    return db.execute(
        select(SemanticCache.ai_answer, SemanticCache.sources)
        .where(SemanticCache.workspace_id == workspace_id)
        .where(distance < settings.semantic_cache_max_distance)
        .order_by(distance)
        .limit(1)
    ).first()


def _cache_store(db, workspace_id: int, query: str, vector: list[float], answer: str, sources: list[dict]):
    db.add(
        SemanticCache(
            workspace_id=workspace_id, query_text=query, query_embedding=vector, ai_answer=answer, sources=sources
        )
    )
    db.commit()


def clear_semantic_cache(db, workspace_id: int) -> None:
    db.execute(delete(SemanticCache).where(SemanticCache.workspace_id == workspace_id))
    db.commit()


def _load_history(db, workspace_id: int, before_id: int) -> list[dict]:
    rows = db.scalars(
        select(ChatMessage)
        .where(ChatMessage.workspace_id == workspace_id, ChatMessage.id < before_id)
        .order_by(ChatMessage.id.desc())
        .limit(settings.history_turns * 2)
    ).all()
    turns: list[dict] = []
    for msg in reversed(rows):
        role = "model" if msg.role == "ai" else "user"
        text = msg.message if role == "model" else f"{msg.sender_name}: {msg.message}"
        text = text[:1500]
        if turns and turns[-1]["role"] == role:  # Gemini expects alternating roles
            turns[-1]["text"] += "\n\n" + text
        else:
            turns.append({"role": role, "text": text})
    while turns and turns[0]["role"] != "user":
        turns.pop(0)
    if turns and turns[-1]["role"] == "user":  # the current question is appended separately
        turns.pop()
    return turns


def _save_ai_message(db, workspace_id: int, answer: str, sources: list[dict]) -> ChatMessage:
    msg = ChatMessage(
        workspace_id=workspace_id, user_id=None, sender_name=AI_SENDER, role="ai", message=answer, sources=sources
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return msg


# ---------------------------------------------------------------- nodes


async def analyze_node(state: AgentState) -> dict:
    await _step(state, "ROUTING", "Understanding your question")
    question = state["question"]

    # Embed the raw question while the router thinks; most questions are already standalone.
    embed_task = asyncio.create_task(llm.embed_query(question))
    embed_task.add_done_callback(_swallow)

    try:
        decision = await llm.fast_json(ROUTER_SYSTEM, _router_input(state))
    except llm.AIConfigError:
        raise
    except Exception:
        logger.warning("Router failed; defaulting to pdf_only", exc_info=True)
        decision = {}

    route = decision.get("route") if decision.get("route") in ROUTES else "pdf_only"
    if route == "web_search" and not settings.web_search_enabled:
        route = "pdf_only"
    topic = str(decision.get("topic") or "").strip()[:200]
    standalone = question
    if state.get("history"):
        standalone = str(decision.get("standalone_query") or question).strip()[:1000] or question

    if route == "casual":
        embed_task.cancel()
        return {"route": route, "topic": "", "search_query": standalone, "query_vector": None}

    search_query = topic if route in TASK_ROUTES and topic else standalone
    if _norm(search_query) == _norm(question):
        vector = await embed_task
    else:
        embed_task.cancel()
        vector = await llm.embed_query(search_query)

    update = {"route": route, "topic": topic, "search_query": search_query, "query_vector": vector}

    # Only plain Q&A is cached: quizzes/plans should be fresh, web answers go stale.
    if route == "pdf_only":
        hit = await run_db(_cache_lookup, state["workspace_id"], vector)
        if hit:
            logger.info("Semantic cache hit")
            update.update(cached=True, answer=hit[0], sources=hit[1] or [], grounded=True)
    return update


async def retrieve_node(state: AgentState) -> dict:
    await _step(state, "RETRIEVING", "Searching your documents")
    route = state["route"]
    ws = state["workspace_id"]
    if route in TASK_ROUTES and not state.get("topic"):
        chunks = await run_db(overview_chunks, ws, limit=settings.task_top_k)
    else:
        top_k = settings.task_top_k if route in TASK_ROUTES else settings.retrieval_top_k
        chunks = await run_db(
            search_chunks,
            ws,
            state["query_vector"],
            top_k=top_k,
            max_distance=settings.retrieval_max_distance,
        )
    logger.info("Retrieved %d chunks (route=%s)", len(chunks), route)
    return {"chunks": chunks}


async def grade_node(state: AgentState) -> dict:
    chunks = state.get("chunks") or []
    if not chunks:
        return {"relevant": False}
    if state["route"] in TASK_ROUTES:
        return {"relevant": True}  # whole-document tasks don't need a relevance check

    await _step(state, "GRADING", "Checking the sources are relevant")
    try:
        verdict = await llm.fast_complete(
            GRADER_SYSTEM,
            f"Question: {state['search_query']}\n\nRetrieved notes:\n{format_context(chunks)[:12000]}",
            max_tokens=8,
        )
        relevant = verdict.strip().upper().startswith("YES")
    except Exception:
        logger.warning("Grader failed; trusting vector similarity", exc_info=True)
        relevant = True
    return {"relevant": relevant}


async def rewrite_node(state: AgentState) -> dict:
    await _step(state, "REWRITING", "Refining the search")
    new_query = await llm.fast_complete(REWRITE_SYSTEM, state["search_query"], max_tokens=96)
    new_query = new_query.strip().strip('"')[:500] or state["search_query"]
    vector = await llm.embed_query(new_query)
    return {"search_query": new_query, "query_vector": vector, "rewrites": state.get("rewrites", 0) + 1}


def _ddg_search(query: str) -> list[dict]:
    try:
        from ddgs import DDGS  # renamed package
    except ImportError:
        from duckduckgo_search import DDGS
    with DDGS() as ddgs:
        return list(ddgs.text(query, max_results=4))


async def web_search_node(state: AgentState) -> dict:
    await _step(state, "SEARCHING", "Searching the web")
    query = state["search_query"]
    update: dict = {"used_web": True}

    async def _docs():
        if state.get("chunks") or not state.get("query_vector"):
            return state.get("chunks") or []
        return await run_db(
            search_chunks,
            state["workspace_id"],
            state["query_vector"],
            top_k=settings.retrieval_top_k,
            max_distance=settings.retrieval_max_distance,
        )

    async def _web():
        try:
            return await asyncio.wait_for(asyncio.to_thread(_ddg_search, query), timeout=10)
        except Exception:
            logger.warning("Web search failed", exc_info=True)
            return []

    chunks, results = await asyncio.gather(_docs(), _web())
    update["chunks"] = chunks
    if results:
        lines = [f"- {r.get('title', '')}: {r.get('body', '')}" for r in results]
        update["web_context"] = "WEB SEARCH RESULTS:\n" + "\n".join(lines)
    return update


async def generate_node(state: AgentState) -> dict:
    attempt = state.get("gen_attempts", 0)
    route = state["route"]
    chunks = state.get("chunks") or []
    web_context = state.get("web_context", "")

    if attempt:
        await _emit(state, "stream_reset")
        await _step(state, "GENERATING", "Double-checking against your notes")
    else:
        await _step(state, "GENERATING", STEP_MESSAGES.get(route, "Writing the answer"))

    system = _system_prompt(route, has_notes=bool(chunks), has_web=bool(web_context), strict=attempt > 0)
    if route == "casual":
        prompt = state["question"]
    else:
        notes = format_context(chunks) if chunks else "(no relevant notes found)"
        prompt = f"STUDY NOTES:\n{notes}\n\n{web_context}\n\nQUESTION: {state['question']}".strip()

    contents = [*(state.get("history") or []), {"role": "user", "text": prompt}]
    parts: list[str] = []
    async for piece in llm.stream_generate(system, contents, temperature=0.0 if attempt else 0.3):
        parts.append(piece)
        await _emit(state, "stream_chunk", chunk=piece)

    sources = unique_sources(chunks)
    if web_context:
        sources.append({"filename": "Web Search", "page": None})
    return {"answer": "".join(parts).strip(), "gen_attempts": attempt + 1, "sources": sources}


async def guard_node(state: AgentState) -> dict:
    answer = state.get("answer", "")
    if not answer or "not covered in" in answer.lower() or "couldn't find" in answer.lower():
        return {"grounded": True}
    await _step(state, "GUARDING", "Verifying the answer against your notes")
    try:
        verdict = await llm.fast_complete(
            GUARD_SYSTEM,
            f"NOTES:\n{format_context(state['chunks'])[:12000]}\n\nANSWER:\n{answer[:6000]}",
            max_tokens=8,
        )
        grounded = not verdict.strip().upper().startswith("UNSUPPORTED")
    except Exception:
        logger.warning("Guard failed; accepting answer", exc_info=True)
        grounded = True
    return {"grounded": grounded}


# ---------------------------------------------------------------- routing


def route_after_analyze(state: AgentState) -> str:
    if state.get("cached"):
        return "end"
    route = state["route"]
    if route == "casual":
        return "generate"
    if route == "web_search":
        return "web_search"
    return "retrieve"


def route_after_grade(state: AgentState) -> str:
    if state.get("relevant"):
        return "generate"
    if state.get("rewrites", 0) < MAX_REWRITES:
        return "rewrite"
    if settings.web_search_enabled:
        return "web_search"
    return "generate"


def route_after_generate(state: AgentState) -> str:
    # Only grounded Q&A over notes is verified; tasks, chit-chat and web answers are not.
    if state["route"] != "pdf_only" or not state.get("chunks") or state.get("used_web"):
        return "end"
    return "guard"


def route_after_guard(state: AgentState) -> str:
    if not state.get("grounded", True) and state.get("gen_attempts", 0) < MAX_GENERATIONS:
        return "generate"
    return "end"


def build_graph():
    g = StateGraph(AgentState)
    g.add_node("analyze", analyze_node)
    g.add_node("retrieve", retrieve_node)
    g.add_node("grade", grade_node)
    g.add_node("rewrite", rewrite_node)
    g.add_node("web_search", web_search_node)
    g.add_node("generate", generate_node)
    g.add_node("guard", guard_node)

    g.set_entry_point("analyze")
    g.add_conditional_edges(
        "analyze",
        route_after_analyze,
        {"end": END, "generate": "generate", "web_search": "web_search", "retrieve": "retrieve"},
    )
    g.add_edge("retrieve", "grade")
    g.add_conditional_edges(
        "grade", route_after_grade, {"generate": "generate", "rewrite": "rewrite", "web_search": "web_search"}
    )
    g.add_edge("rewrite", "retrieve")
    g.add_edge("web_search", "generate")
    g.add_conditional_edges("generate", route_after_generate, {"guard": "guard", "end": END})
    g.add_conditional_edges("guard", route_after_guard, {"generate": "generate", "end": END})
    return g.compile()


study_agent = build_graph()


# ---------------------------------------------------------------- runner

_semaphore = asyncio.Semaphore(settings.max_concurrent_agent_runs)
_running: set[asyncio.Task] = set()


def _friendly_error(exc: BaseException) -> str:
    if isinstance(exc, llm.AIConfigError):
        return "The AI service isn't configured on the server yet."
    if llm.is_retryable_error(exc):
        return "The AI is getting a lot of requests right now. Please wait a few seconds and try again."
    return "Something went wrong while answering. Please try again."


async def run_agent(workspace_id: int, run_id: str, question: str, user_message_id: int) -> None:
    base: AgentState = {"workspace_id": workspace_id, "run_id": run_id}
    try:
        async with _semaphore:
            history = await run_db(_load_history, workspace_id, user_message_id)
            final: AgentState = await study_agent.ainvoke(
                {
                    **base,
                    "question": question,
                    "history": history,
                    "rewrites": 0,
                    "gen_attempts": 0,
                    "chunks": [],
                    "web_context": "",
                },
                config={"recursion_limit": 20},
            )
            answer = final.get("answer") or "Sorry, I couldn't come up with an answer. Please rephrase and try again."
            sources = final.get("sources") or []
            msg = await run_db(_save_ai_message, workspace_id, answer, sources)

            grounded = final.get("grounded", True)
            if (
                final.get("route") == "pdf_only"
                and not final.get("cached")
                and not final.get("used_web")
                and grounded
                and final.get("chunks")
                and final.get("query_vector")
            ):
                await run_db(_cache_store, workspace_id, final["search_query"], final["query_vector"], answer, sources)

            await _emit(
                base,
                "message_complete",
                message=ChatMessageResponse.model_validate(msg).model_dump(mode="json"),
                cached=bool(final.get("cached")),
                grounded=grounded,
                used_web=bool(final.get("used_web")),
            )
    except Exception as exc:
        logger.exception("Agent run %s failed", run_id)
        await _emit(base, "agent_error", detail=_friendly_error(exc))


def start_agent_run(workspace_id: int, question: str, user_message_id: int) -> str:
    """Schedules a run in the background and returns its id immediately."""
    run_id = uuid.uuid4().hex
    task = asyncio.create_task(run_agent(workspace_id, run_id, question, user_message_id))
    _running.add(task)
    task.add_done_callback(_running.discard)
    return run_id
