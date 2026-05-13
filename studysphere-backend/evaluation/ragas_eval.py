import os
import sys
import json
import time
import asyncio
from datetime import datetime
import pandas as pd

# Add the backend directory to Python path
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from datasets import Dataset
from ragas import evaluate, RunConfig
from ragas.metrics import faithfulness, answer_relevancy, context_precision, context_recall
from ragas.llms import LangchainLLMWrapper
from ragas.embeddings import LangchainEmbeddingsWrapper

from services.llm_service import llm_service
from services.agent_service import study_agent
from db.database import SessionLocal
from langchain_core.messages import HumanMessage
from langchain_google_genai import GoogleGenerativeAIEmbeddings
from core.config import settings

def load_test_cases(filepath="evaluation/test_cases.json"):
    with open(filepath, "r") as f:
        return json.load(f)

async def get_agent_response(question, workspace_id=1):
    """Runs the LangGraph agent headlessly and returns answer + contexts."""
    with SessionLocal() as db:
        initial_state = {
            "messages": [HumanMessage(content=question)],
            "user_query": question,
            "workspace_id": workspace_id,
            "db_session": db,
            "context": "",
            "retry_count": 0,
            "is_context_relevant": "NO",
            "hallucination_status": "CLEAN",
            "router_decision": "",
            "task_type": "general"
        }
        
        try:
            final_state = await study_agent.ainvoke(initial_state)
            answer = final_state["messages"][-1].content
            context_str = final_state.get("context", "")
            
            # Ragas expects a list of contexts
            contexts = [context_str] if context_str.strip() else []
            return answer, contexts
        except Exception as e:
            print(f"Error querying agent for '{question}': {e}")
            return "Error", []

async def main():
    print("="*50)
    print("🚀 Starting RAGAS Evaluation Suite")
    print("="*50)
    
    test_cases = load_test_cases()
    print(f"Loaded {len(test_cases)} test cases.")
    
    # 1. Collect Agent Responses
    dataset_dict = {
        "user_input": [],
        "response": [],
        "retrieved_contexts": [],
        "reference": []
    }
    
    for idx, tc in enumerate(test_cases):
        print(f"\n[{idx+1}/{len(test_cases)}] Question: {tc['question']}")
        answer, contexts = await get_agent_response(tc['question'])
        
        dataset_dict["user_input"].append(tc['question'])
        dataset_dict["response"].append(answer)
        dataset_dict["retrieved_contexts"].append(contexts)
        dataset_dict["reference"].append(tc['ground_truth'])
        
        # Small delay to avoid triggering rate limits on the generation model
        time.sleep(2)
        
    dataset = Dataset.from_dict(dataset_dict)
    
    # 2. Configure Ragas with Groq
    print("\n" + "="*50)
    print("📊 Running RAGAS Evaluation Metrics using Groq...")
    
    groq_llm = llm_service.get_fast_llm()
    evaluator_llm = LangchainLLMWrapper(groq_llm)
    
    # Ragas answer_relevancy requires embeddings
    embeddings = GoogleGenerativeAIEmbeddings(
        model="models/embedding-001",
        google_api_key=settings.gemini_api_key
    )
    evaluator_embeddings = LangchainEmbeddingsWrapper(embeddings)
    
    # Fix Groq 'n must be 1' error for Answer Relevancy
    answer_relevancy.strictness = 1
    
    # 3. Evaluate
    config = RunConfig(max_workers=1, timeout=60)
    try:
        result = evaluate(
            dataset=dataset,
            metrics=[
                faithfulness,
                answer_relevancy,
                context_precision,
                context_recall
            ],
            llm=evaluator_llm,
            embeddings=evaluator_embeddings,
            run_config=config,
            raise_exceptions=False # Don't crash entirely if a single row fails due to rate limits
        )
        
        # 4. Generate Report
        os.makedirs("evaluation/results", exist_ok=True)
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        report_path = f"evaluation/results/report_{timestamp}.md"
        
        with open(report_path, "w") as f:
            f.write("# RAGAS Evaluation Report\n\n")
            f.write(f"**Date:** {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n")
            f.write(f"**Total Questions Evaluated:** {len(test_cases)}\n\n")
            
            f.write("## Overall Metrics\n")
            f.write("| Metric | Score |\n|---|---|\n")
            
            # Convert dataset with scores to pandas
            df = result.to_pandas()
            
            metrics_list = ["faithfulness", "answer_relevancy", "context_precision", "context_recall"]
            overall_scores = {}
            for m in metrics_list:
                if m in df.columns:
                    overall_scores[m] = df[m].mean()
                    f.write(f"| {m} | {overall_scores[m]:.4f} |\n")
                
            f.write("\n## Question Details\n")
            
            for idx, row in df.iterrows():
                # Ragas 0.4.x standardizes column names to user_input, reference, and response
                user_input = row.get('user_input', row.get('question', 'Unknown Question'))
                reference = row.get('reference', row.get('ground_truth', 'Unknown Ground Truth'))
                response = row.get('response', row.get('answer', 'Unknown Answer'))
                
                f.write(f"### Q{idx+1}: {user_input}\n")
                f.write(f"- **Ground Truth:** {reference}\n")
                f.write(f"- **Agent Answer:** {response}\n")
                f.write("- **Metrics:** ")
                metric_strs = []
                for m in ["faithfulness", "answer_relevancy", "context_precision", "context_recall"]:
                    if m in row and not pd.isna(row[m]):
                        metric_strs.append(f"{m}: {row[m]:.2f}")
                f.write(", ".join(metric_strs) + "\n\n")
                
        print(f"\n✅ Evaluation complete! Report saved to {report_path}")
        print("\nOverall Scores:")
        for m, score in overall_scores.items():
            print(f"  {m}: {score:.4f}")
            
    except Exception as e:
        print(f"\n❌ Evaluation Failed: {e}")

if __name__ == "__main__":
    asyncio.run(main())
