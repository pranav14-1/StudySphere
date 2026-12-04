"""RAGAS evaluation for the StudySphere agent.

Collecting answers and scoring them are separate steps, so different pipeline versions can be
scored by the same judge on the same questions:

    # 1. Index a PDF into a fresh evaluation workspace (prints the workspace id)
    python -m evaluation.ragas_eval ingest uploads/study_sphere.pdf

    # 2. Run the agent on every test case; saves answers, retrieved contexts and latency
    python -m evaluation.ragas_eval collect --workspace-id 1 --out evaluation/results/answers.json

    # 3. Score one or more answer files with the same judge and write a report
    python -m evaluation.ragas_eval score evaluation/results/answers.json

    # 3b. Free-tier quota ran out mid-run? Keep the scores you have and fill in only the gaps
    python -m evaluation.ragas_eval score evaluation/results/answers.json --resume evaluation/results/report_X.json

Point DATABASE_URL at a scratch database: `ingest` creates a user, a workspace and a document.
Dependencies: pip install -r requirements-eval.txt
"""

import argparse
import asyncio
import json
import math
import os
import statistics
import sys
import time
from datetime import datetime

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from core.config import settings  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
METRICS = ["faithfulness", "answer_relevancy", "context_precision", "context_recall"]
GROQ_OPENAI_BASE = "https://api.groq.com/openai/v1"
GEMINI_OPENAI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai/"


# ---------------------------------------------------------------- ingest


async def ingest(pdf_path: str) -> int:
    from core.security import get_password_hash
    from db.database import SessionLocal
    from models.resource import Resource
    from models.user import User
    from models.workspace import ROLE_ADMIN, Workspace, WorkspaceMember
    from services.ingestion import process_document, sha256_file

    with SessionLocal() as db:
        user = db.query(User).filter_by(username="ragas_eval").first()
        if user is None:
            user = User(username="ragas_eval", email="ragas_eval@example.com", hashed_password=get_password_hash("x"))
            db.add(user)
            db.flush()
        ws = Workspace(title=f"RAGAS eval {datetime.now():%Y-%m-%d %H:%M}", owner_id=user.id)
        db.add(ws)
        db.flush()
        db.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role=ROLE_ADMIN))
        res = Resource(
            filename=os.path.basename(pdf_path).split("_", 1)[-1],
            file_path=os.path.abspath(pdf_path),
            file_hash=sha256_file(pdf_path),
            content_type="application/pdf",
            size_bytes=os.path.getsize(pdf_path),
            workspace_id=ws.id,
            uploaded_by=user.id,
        )
        db.add(res)
        db.commit()
        ws_id, res_id = ws.id, res.id

    started = time.perf_counter()
    await process_document(res_id)
    with SessionLocal() as db:
        res = db.get(Resource, res_id)
        print(f"{res.filename}: {res.status}, {res.chunk_count} chunks in {time.perf_counter() - started:.1f}s")
        if res.error:
            print("error:", res.error)
    print(f"workspace_id={ws_id}")
    return ws_id


# ---------------------------------------------------------------- collect


def load_test_cases(path: str) -> list[dict]:
    with open(path) as f:
        return json.load(f)


async def collect(workspace_id: int, cases_path: str, out: str, delay: float) -> None:
    from db.database import SessionLocal
    from services.agent_service import clear_semantic_cache, study_agent
    from services.rag_service import format_context

    with SessionLocal() as db:  # a cached answer would skip retrieval and skew the scores
        clear_semantic_cache(db, workspace_id)
        db.commit()

    cases = load_test_cases(cases_path)
    rows = []
    for i, tc in enumerate(cases, 1):
        print(f"[{i}/{len(cases)}] {tc['question']}")
        started = time.perf_counter()
        row = {"question": tc["question"], "reference": tc["ground_truth"]}
        try:
            final = await study_agent.ainvoke(
                {
                    "workspace_id": workspace_id,
                    "run_id": "eval",
                    "question": tc["question"],
                    "history": [],
                    "rewrites": 0,
                    "gen_attempts": 0,
                    "chunks": [],
                    "web_context": "",
                },
                config={"recursion_limit": 20},
            )
            contexts = [format_context([c]) for c in final.get("chunks") or []]
            if final.get("web_context"):
                contexts.append(final["web_context"])
            row.update(
                answer=final.get("answer", ""),
                contexts=contexts,
                route=final.get("route"),
                used_web=bool(final.get("used_web")),
                grounded=final.get("grounded"),
                rewrites=final.get("rewrites", 0),
            )
        except Exception as exc:  # noqa: BLE001 - recorded, not fatal
            print("   error:", exc)
            row.update(answer="", contexts=[], error=str(exc))
        row["latency_s"] = round(time.perf_counter() - started, 2)
        print(f"   {row['latency_s']}s route={row.get('route')} contexts={len(row['contexts'])}")
        rows.append(row)
        await asyncio.sleep(delay)

    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, "w") as f:
        json.dump({"pipeline": "current", "created": datetime.now().isoformat(), "rows": rows}, f, indent=2)
    print("saved", out)


# ---------------------------------------------------------------- score


def _judge(model: str):
    from langchain_openai import ChatOpenAI
    from ragas.llms import LangchainLLMWrapper

    # Groq and Gemini both expose OpenAI-compatible APIs; this avoids conflicting langchain-* pins.
    gemini = model.startswith("gemini")
    llm = ChatOpenAI(
        model=model,
        api_key=settings.gemini_api_key if gemini else settings.groq_api_key,
        base_url=GEMINI_OPENAI_BASE if gemini else GROQ_OPENAI_BASE,
        temperature=0,
        max_retries=6,
        timeout=120,
    )
    return LangchainLLMWrapper(llm)


def _embeddings():
    from google import genai
    from google.genai import types
    from ragas.embeddings import BaseRagasEmbeddings

    client = genai.Client(api_key=settings.gemini_api_key)
    config = types.EmbedContentConfig(output_dimensionality=settings.embedding_dim)

    class GeminiEmbeddings(BaseRagasEmbeddings):
        def embed_documents(self, texts):
            contents = [types.Content(parts=[types.Part(text=t)]) for t in texts]
            resp = client.models.embed_content(model=settings.gemini_embedding_model, contents=contents, config=config)
            return [list(e.values) for e in resp.embeddings]

        def embed_query(self, text):
            return self.embed_documents([text])[0]

        async def aembed_documents(self, texts):
            return await asyncio.to_thread(self.embed_documents, texts)

        async def aembed_query(self, text):
            return (await self.aembed_documents([text]))[0]

    return GeminiEmbeddings()


def _mean(values):
    vals = [v for v in values if v is not None and not (isinstance(v, float) and math.isnan(v))]
    return (sum(vals) / len(vals), len(vals)) if vals else (float("nan"), 0)


def _previous_scores(report_json: str, n_rows: int) -> tuple[str, list[dict]]:
    """Per-row scores from an earlier report (its .json, or the .md written before rows were saved in JSON)."""
    with open(report_json) as f:
        prev = json.load(f)
    if "rows" in prev:
        return prev["judge"], [r["scores"] for r in prev["rows"]]
    scores: list[dict] = []
    with open(report_json[: -len(".json")] + ".md") as f:
        for line in f:
            if line.startswith("- **Scores:**"):
                body = line.split("**Scores:**", 1)[1].strip()
                pairs = [p.rsplit(" ", 1) for p in body.split(", ")] if body != "n/a" else []
                scores.append({m: float(v) for m, v in pairs})
    if len(scores) != n_rows:
        raise SystemExit(f"{report_json}: found {len(scores)} scored rows, expected {n_rows}")
    return prev["judge"], scores


def score(paths: list[str], judge_model: str, workers: int, resume: str | None = None) -> None:
    from datasets import Dataset
    from ragas import RunConfig, evaluate
    from ragas.metrics import answer_relevancy, context_precision, context_recall, faithfulness

    answer_relevancy.strictness = 1  # Groq only supports n=1
    metric_objs = {
        "faithfulness": faithfulness,
        "answer_relevancy": answer_relevancy,
        "context_precision": context_precision,
        "context_recall": context_recall,
    }
    emb = _embeddings()
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    os.makedirs(os.path.join(HERE, "results"), exist_ok=True)
    if resume and len(paths) != 1:
        raise SystemExit("--resume takes exactly one answers file")

    for path in paths:
        with open(path) as f:
            data = json.load(f)
        rows = data["rows"]
        label = data.get("pipeline", os.path.basename(path))
        per_row: list[dict] = [{} for _ in rows]
        if resume:
            prev_judge, per_row = _previous_scores(resume, len(rows))
            if prev_judge != judge_model:
                raise SystemExit(f"--resume report was judged by {prev_judge}; use the same --judge-model")

        # Score only (row, metric) pairs that have no score yet: free-tier quotas rarely cover a full run.
        for m in METRICS:
            todo = [i for i, sc in enumerate(per_row) if sc.get(m) is None]
            if not todo:
                continue
            print(f"Scoring {label}: {m} for {len(todo)} answers with judge {judge_model}")
            ds = Dataset.from_dict(
                {
                    "user_input": [rows[i]["question"] for i in todo],
                    "response": [rows[i]["answer"] for i in todo],
                    "retrieved_contexts": [rows[i]["contexts"] for i in todo],
                    "reference": [rows[i]["reference"] for i in todo],
                }
            )
            result = evaluate(
                dataset=ds,
                metrics=[metric_objs[m]],
                llm=_judge(judge_model),  # fresh client: each evaluate() runs its own event loop
                embeddings=emb,
                run_config=RunConfig(max_workers=workers, timeout=180, max_retries=8, max_wait=60),
                raise_exceptions=False,
            )
            values = result.to_pandas()[m].tolist() if m in result.to_pandas().columns else []
            for i, v in zip(todo, values, strict=False):
                if v is not None and not (isinstance(v, float) and math.isnan(v)):
                    per_row[i][m] = round(float(v), 4)

        overall = {m: _mean([sc.get(m) for sc in per_row]) for m in METRICS}
        lat = [r["latency_s"] for r in rows if not r.get("error")]
        lat_sorted = sorted(lat)
        p95 = lat_sorted[min(len(lat_sorted) - 1, math.ceil(0.95 * len(lat_sorted)) - 1)] if lat_sorted else None
        missing = sum(1 for sc in per_row for m in METRICS if sc.get(m) is None)

        summary = {
            "pipeline": label,
            "source": os.path.basename(path),
            "judge": judge_model,
            "questions": len(rows),
            "errors": sum(1 for r in rows if r.get("error")),
            "complete": missing == 0,
            "metrics": {m: {"mean": round(v, 4), "scored": n} for m, (v, n) in overall.items()},
            "latency_s": {
                "median": round(statistics.median(lat), 2) if lat else None,
                "p95": p95,
                "mean": round(statistics.mean(lat), 2) if lat else None,
            },
            "rows": [{"question": r["question"], "scores": sc} for r, sc in zip(rows, per_row, strict=True)],
        }
        base = os.path.join(HERE, "results", f"report_{stamp}_{label}")
        with open(base + ".json", "w") as f:
            json.dump(summary, f, indent=2)
        with open(base + ".md", "w") as f:
            f.write(f"# RAGAS report: {label}\n\n")
            f.write(f"- **Date:** {datetime.now():%Y-%m-%d %H:%M}\n- **Answers:** `{os.path.basename(path)}`\n")
            f.write(f"- **Judge:** `{judge_model}`; embeddings `{settings.gemini_embedding_model}`\n")
            f.write(f"- **Questions:** {len(rows)} (agent errors: {summary['errors']})\n")
            if missing:
                f.write(f"- **Incomplete:** {missing} scores missing (judge quota); finish with `--resume`\n")
            f.write("\n| Metric | Score | Rows scored |\n|---|---|---|\n")
            for m, (v, n) in overall.items():
                f.write(f"| {m} | {v:.3f} | {n}/{len(rows)} |\n")
            f.write(
                f"\nEnd-to-end agent latency: median {summary['latency_s']['median']} s, "
                f"p95 {summary['latency_s']['p95']} s\n\n## Per question\n\n"
            )
            for i, (r, sc) in enumerate(zip(rows, per_row, strict=True), 1):
                scores = ", ".join(f"{m} {sc[m]:.2f}" for m in METRICS if sc.get(m) is not None)
                f.write(f"### Q{i}: {r['question']}\n\n- **Reference:** {r['reference']}\n")
                f.write(f"- **Route:** {r.get('route')} · {r['latency_s']} s · {len(r['contexts'])} contexts\n")
                f.write(f"- **Scores:** {scores or 'n/a'}\n\n<details><summary>Answer</summary>\n\n")
                f.write(f"{r['answer']}\n\n</details>\n\n")
        print(json.dumps({k: v for k, v in summary.items() if k != "rows"}, indent=2))
        print("report:", base + ".md", "" if not missing else f"({missing} scores still missing)")


# ---------------------------------------------------------------- cli


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)

    pi = sub.add_parser("ingest", help="index a PDF into a new evaluation workspace")
    pi.add_argument("pdf")

    pc = sub.add_parser("collect", help="run the agent on every test case")
    pc.add_argument("--workspace-id", type=int, required=True)
    pc.add_argument("--cases", default=os.path.join(HERE, "test_cases.json"))
    pc.add_argument("--out", default=os.path.join(HERE, "results", "answers_current.json"))
    pc.add_argument("--delay", type=float, default=2.0, help="seconds between questions (free-tier limits)")

    ps = sub.add_parser("score", help="score answer files with RAGAS")
    ps.add_argument("files", nargs="+")
    ps.add_argument(
        "--judge-model",
        default="openai/gpt-oss-120b",
        help="a Gemini model (gemini-*) or a Groq model id, e.g. openai/gpt-oss-120b",
    )
    ps.add_argument("--workers", type=int, default=2)
    ps.add_argument("--resume", metavar="REPORT.json", help="keep this report's scores; only score what's missing")

    args = p.parse_args()
    if args.cmd == "ingest":
        asyncio.run(ingest(args.pdf))
    elif args.cmd == "collect":
        asyncio.run(collect(args.workspace_id, args.cases, args.out, args.delay))
    else:
        score(args.files, args.judge_model, args.workers, args.resume)


if __name__ == "__main__":
    main()
