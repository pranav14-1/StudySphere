"""Pure unit tests for the agent's routing decisions and helpers (no DB, no LLM)."""

from services import agent_service as a
from services.ingestion import split_pages
from services.rag_service import RetrievedChunk, format_context, unique_sources


def test_guard_retry_is_bounded():
    state = {"grounded": False, "gen_attempts": 1}
    assert a.route_after_guard(state) == "generate"
    state["gen_attempts"] = a.MAX_GENERATIONS
    assert a.route_after_guard(state) == "end"


def test_grade_routing():
    assert a.route_after_grade({"relevant": True}) == "generate"
    assert a.route_after_grade({"relevant": False, "rewrites": 0}) == "rewrite"
    assert a.route_after_grade({"relevant": False, "rewrites": 1}) in ("web_search", "generate")


def test_analyze_routing():
    assert a.route_after_analyze({"cached": True, "route": "pdf_only"}) == "end"
    assert a.route_after_analyze({"route": "casual"}) == "generate"
    assert a.route_after_analyze({"route": "web_search"}) == "web_search"
    assert a.route_after_analyze({"route": "quiz"}) == "retrieve"


def test_only_grounded_qa_is_guarded():
    chunk = RetrievedChunk("text", "a.pdf", 1, 1)
    assert a.route_after_generate({"route": "pdf_only", "chunks": [chunk]}) == "guard"
    assert a.route_after_generate({"route": "quiz", "chunks": [chunk]}) == "end"
    assert a.route_after_generate({"route": "pdf_only", "chunks": [chunk], "used_web": True}) == "end"
    assert a.route_after_generate({"route": "pdf_only", "chunks": []}) == "end"


def test_context_and_sources():
    chunks = [
        RetrievedChunk("alpha", "a.pdf", 2, 1),
        RetrievedChunk("beta", "a.pdf", 2, 1),
        RetrievedChunk("c", "b.pdf", None, 2),
    ]
    ctx = format_context(chunks)
    assert "[Source: a.pdf, Page 2]\nalpha" in ctx and "Unknown Page" in ctx
    assert unique_sources(chunks) == [{"filename": "a.pdf", "page": 2}, {"filename": "b.pdf", "page": None}]


def test_split_pages_keeps_page_numbers_and_drops_noise():
    chunks = split_pages([(1, "x" * 50), (2, "12"), (3, "word " * 1000)])
    assert {c["page_number"] for c in chunks} == {1, 3}
    assert all(len(c["content"]) <= 2000 for c in chunks)
