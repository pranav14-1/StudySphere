# StudySphere

**An AI study workspace: upload your notes, get cited answers, quizzes and study plans, and study together in real time.**

StudySphere turns lecture notes and textbook PDFs into a tutor. Every answer cites the file and page it came from. A verifier checks answers against your material. Classmates in the same workspace see questions and answers stream in live.

---

## Features

- **Cited answers.** Inline page citations plus a source list under every answer.
- **One-click study tools.** Quiz me, quick revision sheets, study plans, and multi-style explanations (detailed / ELI5 / exam-ready).
- **Follow-up questions.** "Explain that more simply" works, because follow-ups are rewritten into standalone questions using the conversation.
- **Shared workspaces.** Invite by link or 8-character code, with admin/member roles. Codes can be reset, members removed, and members can leave.
- **Live collaboration.** The agent's progress steps, streamed tokens, document indexing progress and new messages are pushed to everyone in the workspace.
- **Honest about gaps.** If your notes don't cover something, the agent says so and can fall back to a web search, clearly labelled.

## Results

Before-and-after measurements from the December 2026 overhaul. "Before" is the previous version of this repo (git `2a0efbe`), run side by side with the current code.

| Metric | Before | After | Change |
|---|---|---|---|
| Time to index a PDF (same 5-chunk document) | 25.4 s | **2.0 s** | **12× faster** |
| Embedding API calls per document | 1 per chunk | 1 per 50 chunks | **50× fewer** (a 100-chunk chapter: 2 calls instead of 100) |
| Time to first token while the main Gemini model was down | 14–24 s | **~2 s** | **7–12× faster** |
| Initial JavaScript download (gzipped) | 371 KB | **95 KB** | **74% smaller** |
| Automated tests | 0 (one `assert True` placeholder) | **22**, run in CI against real Postgres + pgvector | |

**How these were measured**

- **Indexing:** both versions indexed the same PDF into a fresh local database, timed from the start of processing until the document was `READY`. The new version's 2.0 s is the median of three runs. The old version paused 4.1 s after every chunk to stay under the embedding rate limit. The new one sends chunks in batches of 50 and only backs off when the API actually returns a rate-limit error.
- **Time to first token:** a script sent five questions through `POST /chat` and timed each until the first streamed token arrived over the WebSocket. The run happened while Gemini's main model was returning 503 errors. *Before:* the request kept retrying the failing model. *After:* a per-model circuit breaker fails over to a backup model and skips the broken one for 60 s.
- **Bundle size:** output of `npm run build`. The old app shipped everything in one 1.1 MB bundle. The workspace screen and the code highlighter are now split out and lazy-loaded.

## Architecture

```text
React (Vite)  ──HTTP──►  FastAPI  ──►  PostgreSQL + pgvector (HNSW)
     ▲                      │
     └──── WebSocket ◄──────┤  per-workspace event fan-out (run_id-tagged)
                            ├──►  Ingestion workers  (PDFium → chunks → batched Gemini embeddings)
                            └──►  LangGraph agent    (Groq for fast decisions, Gemini for answers)
```

### The agent (LangGraph)

```text
analyze ──► semantic-cache hit ───────────────────────────────────────────► END
   │
   ├─► casual ──────────────────────────────► generate ─► END
   ├─► web_search ──────────────────────────► generate ─► END
   └─► retrieve ─► grade ─┬─ relevant ──────► generate ─► guard ─┬─► END
             ▲            ├─ 1st miss ─► rewrite                 └─ unsupported (once) ─► generate (strict)
             └────────────┘
                          └─ 2nd miss ─► web_search ─► generate
```

| Step | What it does | Model |
|---|---|---|
| **analyze** | One JSON call routes the question (Q&A, quiz, revision, plan, explain, web, chit-chat) **and** rewrites follow-ups into standalone queries. The raw question is embedded in parallel. | Groq `qwen/qwen3.8-27b` |
| **retrieve** | Cosine search with HNSW, limited to the workspace's READY documents, with a distance cut-off so off-topic chunks never reach the LLM. Whole-notes tasks ("quiz me") take an even sample across all documents instead. | pgvector |
| **grade / rewrite** | Checks that the chunks actually answer the question. On a miss, rewrites the query once, then falls back to the web. | Groq |
| **generate** | Streams the answer with conversation history and strict citation rules. | Gemini (with automatic model fallback) |
| **guard** | Verifies Q&A answers against the notes. Unsupported answers are regenerated once in strict mode; if still unsupported they're flagged in the UI. | Groq |

**Semantic cache.** Repeat questions (by the embedding of the *standalone* question) are answered instantly. The cache is cleared whenever a workspace's documents or chat change, and quizzes/plans are never cached.

### Built for speed and resilience

- **Fully non-blocking.** All provider calls use async SDKs, and DB work runs in a thread pool, so one slow answer never stalls other users or the WebSocket.
- **Chat requests return immediately (`202`).** The agent runs in the background and progress streams over the socket, so there are no long-held HTTP requests.
- **Fast ingestion.** PDFium text extraction plus *batched* embeddings with exponential backoff.
- **Recoverable ingestion.** Unfinished jobs are re-queued on startup, failed documents can be retried, and errors shown to users are human-readable.
- **Provider failover.** A first-token deadline, retries for rate limits, and a 60 s circuit breaker that moves to the next Gemini model when one is overloaded.
- **Bounded concurrency.** A global semaphore limits concurrent agent runs to protect API quotas.

### Security

- JWT access tokens carry a `type` claim and only `access` tokens authenticate.
- WebSockets authenticate with the first message and check membership. The token never goes in the URL.
- Non-members get `404` for workspace resources, so IDs can't be probed. Admin-only actions are enforced server-side.
- Uploads:
  - streamed to disk with a size cap;
  - checked for PDF magic bytes;
  - filenames sanitized;
  - SHA-256 de-duplication per workspace.
- Rate limits per user (falling back to IP), stricter on login, register and join. Login timing is equalized for unknown users.
- Strict CORS allow-list. Generic error messages carry a request ID, and the details go to the logs.

## Tech stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, Vite, React Router 7, react-markdown + GFM, lazy-loaded Prism highlighting, lucide icons, hand-written CSS design system |
| API | Python 3.12, FastAPI, WebSockets, SlowAPI, Pydantic v2 |
| Data | PostgreSQL 16, pgvector (HNSW, cosine), SQLAlchemy 2, Alembic |
| AI | LangGraph, Google GenAI SDK (Gemini chat + `gemini-embedding-2`, 768-d), Groq SDK |
| Quality | pytest against real Postgres, ruff, ESLint, GitHub Actions (lint, test, build, Docker) |

## Running locally

**Prerequisites:** Docker, Python 3.10+, Node 20+, and API keys for [Gemini](https://aistudio.google.com/apikey) and [Groq](https://console.groq.com/keys).

```bash
# 1. Database
cd studysphere-backend
docker compose up -d db

# 2. API
python -m venv venv && source venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env            # fill in SECRET_KEY, GEMINI_API_KEY, GROQ_API_KEY
alembic upgrade head
uvicorn main:app --reload       # http://localhost:8000/docs

# 3. Web app
cd ../studysphere-frontend
cp .env.example .env            # VITE_API_URL=http://localhost:8000
npm install
npm run dev                     # http://localhost:5173
```

Or run the full backend stack with `docker compose up` (it applies migrations automatically).

### Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Every request fails with *"The database schema is out of date … Run `alembic upgrade head`"* | The database is behind the code. Run `alembic upgrade head` in `studysphere-backend` (no restart needed). `/health/ready` shows the same message. |
| *"Can't reach the API at http://localhost:8000"* | The backend isn't running, or `VITE_API_URL` in `studysphere-frontend/.env` points somewhere else. |
| You get signed out after a while | Your login expired. The default is 24 h; an `ACCESS_TOKEN_EXPIRE_MINUTES` in `.env` overrides it. |
| Answers are slow (20–40 s) | Free-tier Gemini/Groq limits. The app falls back to another model, and `services.llm` warnings in the API log show when it does. |
| Production CORS errors | Set `CORS_ORIGINS` (and `ENVIRONMENT=production`). In development any `localhost` port is allowed. |

### Tests and linting

```bash
cd studysphere-backend
createdb -h localhost -p 5433 -U postgres studysphere_test   # once
pytest                          # set TEST_DATABASE_URL to use another database
ruff check . && ruff format --check .

cd ../studysphere-frontend
npm run lint && npm run build
```

## Configuration

All backend settings live in [`core/config.py`](studysphere-backend/core/config.py) and can be set with environment variables. The important ones:

| Variable | Purpose |
|---|---|
| `SECRET_KEY` | JWT signing key (required) |
| `DATABASE_URL` | Postgres with the `vector` extension |
| `GEMINI_API_KEY`, `GROQ_API_KEY` | AI providers |
| `CORS_ORIGINS` / `CORS_ORIGIN_REGEX` | Allowed frontend origins (comma-separated / regex) |
| `GEMINI_CHAT_MODEL`, `GEMINI_FALLBACK_MODELS`, `GROQ_FAST_MODEL` | Model choices and failover order |
| `REDIS_URL` | Optional; shared rate-limit storage |
| `UPLOAD_MAX_MB`, `INGESTION_WORKERS`, `WEB_SEARCH_ENABLED` | Limits and features |

## Evaluation

Answer quality is measured with [RAGAS](https://docs.ragas.io) on 15 questions about a 5-page design document ([`evaluation/test_cases.json`](studysphere-backend/evaluation/test_cases.json)). Three of the questions aren't answered in the document, to check that the agent admits when it doesn't know.

| Metric | Score |
|---|---|
| Faithfulness | **0.891** |
| Answer relevancy | **0.90** |
| Context precision | **0.86** |
| Context recall | **0.933** |

The full report, with per-question scores, is in [`evaluation/results/report_20261204_025805_previous.md`](studysphere-backend/evaluation/results/report_20261204_025805_previous.md).

**Re-running it** (`pip install -r requirements-eval.txt`, pointed at a scratch database):

```bash
python -m evaluation.ragas_eval ingest path/to/notes.pdf                 # prints a workspace id
python -m evaluation.ragas_eval collect --workspace-id 1                 # answers + contexts + latency
python -m evaluation.ragas_eval score evaluation/results/answers_current.json
# Free-tier judge quota ran out? Keep the finished scores and fill in only the gaps:
python -m evaluation.ragas_eval score evaluation/results/answers_current.json --resume evaluation/results/report_<stamp>_current.json
```

