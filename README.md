# 🌍 StudySphere: Cloud-First Agentic Collaborative Study Platform

**Personal-first. Collaborative when needed. Agentic by design.**

StudySphere is a next-generation AI teaching assistant that actively works with you to master your study materials. Powered by a hybrid intelligence architecture (**Groq for speed + Gemini for quality**), StudySphere doesn't just answer questions—it reasons, evaluates, and self-corrects using advanced **Self-RAG** LangGraph workflows.

### ✨ Key Capabilities
*   **Proactive Agentic AI:** Uses multi-step reasoning to evaluate context, rewrite queries, and guard against hallucinations before answering.
*   **Hybrid Intelligence:** Routes fast reasoning tasks (grading, routing) to Groq (Llama-3.1-8B) and complex generation to Google Gemini.
*   **Collaborative Workspaces:** Real-time synchronized chat, document sharing, and invite codes.
*   **Instant Context:** Vector-powered semantic search with `pgvector` ensures the AI is grounded in *your* exact PDF notes.

---

## 🛠️ Tech Stack
- **Backend:** FastAPI, LangGraph, SQLAlchemy, PostgreSQL + `pgvector`
- **AI Models:** Groq (Llama-3.1-8B), Google Gemini (1.5 Flash)
- **Frontend:** React 19, Vite, Lucide-React
- **Real-time:** WebSockets

## 🚀 Getting Started

### Prerequisites
- Docker & Docker Compose
- Python 3.10+
- Node.js 18+

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/your-username/StudySphere.git
   cd StudySphere
   ```

2. **Backend Setup:**
   ```bash
   cd studysphere-backend
   cp .env.example .env
   # Add your GROQ_API_KEY and GEMINI_API_KEY to .env
   pip install -r requirements.txt
   uvicorn main:app --reload
   ```

3. **Frontend Setup:**
   ```bash
   cd ../studysphere-frontend
   npm install
   npm run dev
   ```

## 🧠 The Agentic Workflow (Self-RAG)
StudySphere uses a multi-node LangGraph workflow:
1. **Retrieve:** Fetches context from your PDFs.
2. **Grade:** Uses Groq to verify if the retrieved info is actually relevant.
3. **Rewrite:** If irrelevant, Groq rewrites the query for a better search.
4. **Generate:** Gemini generates the final answer with citations.
5. **Guard:** Groq checks the answer for hallucinations before you see it.

---
© 2026 StudySphere Team. Built for students who want to learn faster.
