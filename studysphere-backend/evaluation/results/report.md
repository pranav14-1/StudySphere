# RAGAS report

- **Date:** 2026-12-04 03:18
- **Answers:** `answers_previous.json`
- **Judge:** Groq `openai/gpt-oss-120b`; embeddings `gemini-embedding-2`
- **Questions:** 15 (agent errors: 0)

| Metric | Score | Rows scored |
|---|---|---|
| faithfulness | 0.891 | 15/15 |
| answer_relevancy | 0.900 | 15/15 |
| context_precision | 0.867 | 15/15 |
| context_recall | 0.933 | 15/15 |

End-to-end agent latency: median 22.93 s, p95 34.49 s

## Per question

### Q1: What is the primary function of the StudySphere platform?

- **Reference:** StudySphere is a collaborative hub that merges traditional document management with Agentic RAG[cite: 16]. It functions as a virtual war room for students where the AI acts as an active participant, or Teaching Assistant, rather than a passive chatbot[cite: 17].
- **Route:** pdf_only · 3.71 s · 4 contexts
- **Scores:** faithfulness 1.00, answer_relevancy 0.93, context_precision 0.75, context_recall 1.00

<details><summary>Answer</summary>

Based on the provided documents, StudySphere is a collaborative hub—functioning as a virtual "war room" for students—that merges traditional document management with Agentic RAG (Retrieval-Augmented Generation). Its defining "Agentic" nature means that the AI acts as an active participant and virtual Teaching Assistant (rather than a passive chatbot) that proactively manages study workflows, monitors chat, summarizes uploads, and suggests schedule updates [Source: study_sphere.pdf, Page 1, Page 2].

</details>

### Q2: What specific actions can a Workspace Admin perform?

- **Reference:** A Workspace Admin has full control over workspace settings, user invites, and permanent deletion of document embeddings[cite: 19].
- **Route:** pdf_only · 6.44 s · 4 contexts
- **Scores:** faithfulness 0.80, answer_relevancy 0.96, context_precision 1.00, context_recall 1.00

<details><summary>Answer</summary>

Based on your study notes, a Workspace Admin has full control over workspace settings, user invites, and the permanent deletion of document embeddings [Source: study_sphere.pdf, Page 2].

</details>

### Q3: Which database system and extension are used for semantic queries?

- **Reference:** The platform uses PostgreSQL with the pgvector extension[cite: 24].
- **Route:** pdf_only · 3.38 s · 4 contexts
- **Scores:** faithfulness 1.00, answer_relevancy 0.98, context_precision 0.92, context_recall 1.00

<details><summary>Answer</summary>

Based on your study notes, the system uses **PostgreSQL** with the **pgvector** extension for semantic queries [Source: study_sphere.pdf, Page 2].

</details>

### Q4: What is the text chunking strategy defined for document ingestion?

- **Reference:** Upon PDF upload, the system must chunk text into segments of approximately 500 tokens with a 10% overlap[cite: 41].
- **Route:** pdf_only · 19.87 s · 4 contexts
- **Scores:** faithfulness 1.00, answer_relevancy 0.95, context_precision 0.25, context_recall 1.00

<details><summary>Answer</summary>

Based on your study notes, the text chunking strategy for document ingestion requires the system to chunk text into segments of approximately 500 tokens with a 10% overlap [Source: study_sphere.pdf, Page 3].

</details>

### Q5: What happens if the Agent's initial retrieval fails to answer a query?

- **Reference:** The Agent uses a Plan-and-Execute loop where it must automatically refine its search parameters and try again if the first retrieval fails[cite: 44].
- **Route:** pdf_only · 34.49 s · 4 contexts
- **Scores:** faithfulness 0.62, answer_relevancy 0.76, context_precision 1.00, context_recall 0.00

<details><summary>Answer</summary>

Hello! I'm StudySphere AI, your university tutor. 

Based on your study notes, if the AI checks the retrieved context and determines it is not sufficient (meaning the initial search falls below the threshold), the Agent triggers a "Self-RAG" loop where it **re-writes the query** and returns to the retrieval step to fetch better context [Source: study_sphere.pdf, Page 5].

</details>

### Q6: How are real-time updates broadcasted to workspace members?

- **Reference:** All user uploads and AI responses are broadcast to all active workspace members via WebSockets within <200ms[cite: 46].
- **Route:** pdf_only · 22.75 s · 4 contexts
- **Scores:** faithfulness 1.00, answer_relevancy 0.83, context_precision 1.00, context_recall 1.00

<details><summary>Answer</summary>

Based on your study notes, all user uploads and AI responses are broadcast to all active workspace members via WebSockets within under 200ms [Source: study_sphere.pdf, Page 4].

</details>

### Q7: What are the specific performance requirements for semantic search queries?

- **Reference:** Semantic search queries must return the top 5 relevant chunks in under 500ms for a database of 100,000 chunks[cite: 49].
- **Route:** pdf_only · 22.93 s · 4 contexts
- **Scores:** faithfulness 0.67, answer_relevancy 0.93, context_precision 1.00, context_recall 1.00

<details><summary>Answer</summary>

Based on your study notes, the performance requirement for semantic search queries is:

* **PERF-1:** Semantic search queries must return the top 5 relevant chunks in under 500ms for a database of 100,000 chunks [Source: study_sphere.pdf, Page 4].

</details>

### Q8: How does the system ensure heavy processing does not freeze the UI?

- **Reference:** Heavy processing, such as embedding generation, must be offloaded to FastAPI BackgroundTasks to ensure the UI remains responsive[cite: 50].
- **Route:** pdf_only · 22.84 s · 4 contexts
- **Scores:** faithfulness 1.00, answer_relevancy 0.90, context_precision 1.00, context_recall 1.00

<details><summary>Answer</summary>

Based on your study notes, the system ensures that heavy processing (such as embedding generation) does not freeze the user interface by offloading these tasks to FastAPI BackgroundTasks [Source: study_sphere.pdf, Page 4].

</details>

### Q9: What mathematical calculation is used to identify relevant study material?

- **Reference:** The system calculates the Cosine Similarity between the query vector and document chunk vectors[cite: 57].
- **Route:** pdf_only · 23.17 s · 4 contexts
- **Scores:** faithfulness 1.00, answer_relevancy 0.71, context_precision 1.00, context_recall 1.00

<details><summary>Answer</summary>

To identify relevant study material, the system calculates the **Cosine Similarity** between the query vector ($\mathbf{q}$) and document chunk vectors ($\mathbf{d}$) [Source: study_sphere.pdf, Page 4]. 

The mathematical formula used is:
$$\text{score} = \frac{\mathbf{q} \cdot \mathbf{d}}{\|\mathbf{q}\| \|\mathbf{d}\|}$$

Additionally, the Agent only processes chunks where the $\text{score} > 0.75$ to minimize hallucinations [Source: study_sphere.pdf, Page 4].

</details>

### Q10: What is the exact score threshold for the Agent to process chunks, and why?

- **Reference:** The Agent only processes chunks where the score is greater than 0.75 to minimize hallucinations[cite: 59].
- **Route:** pdf_only · 23.1 s · 4 contexts
- **Scores:** faithfulness 0.78, answer_relevancy 0.91, context_precision 1.00, context_recall 1.00

<details><summary>Answer</summary>

Based on your study notes, the exact score threshold for the Agent to process chunks is a **cosine similarity score greater than 0.75** ($\text{score} > 0.75$) [Source: study_sphere.pdf, Page 4, 5]. 

The reason for this threshold is to **minimize hallucinations** [Source: study_sphere.pdf, Page 4]. In your interview preparation notes, it is also noted as part of a "Self-RAG" loop to ensure accuracy (such as maintaining a high faithfulness score) and to re-trigger retrieval if the initial search falls below this threshold [Source: study_sphere.pdf, Page 5].

</details>

### Q11: In the Agent State Machine, what occurs during the GRADE step?

- **Reference:** During the GRADE step, the AI checks if the retrieved context is sufficient[cite: 64]. If it is not, it rewrites the query and returns to the RETRIEVE step[cite: 65]. If it is sufficient, it proceeds to GENERATE a response[cite: 66].
- **Route:** pdf_only · 23.76 s · 4 contexts
- **Scores:** faithfulness 0.83, answer_relevancy 0.99, context_precision 1.00, context_recall 1.00

<details><summary>Answer</summary>

Hello! I'd be happy to help you with your question.

During the **GRADE** step in the Agent State Machine, the AI checks whether the retrieved context is sufficient [Source: study_sphere.pdf, Page 5]. 

The flow branches based on this check:
* **If No:** The query is re-written, and the agent returns to the **RETRIEVE** step [Source: study_sphere.pdf, Page 5].
* **If Yes:** The agent proceeds to **GENERATE** the response [Source: study_sphere.pdf, Page 5].

</details>

### Q12: How does the proposed 'Hallucination Guardrail' function?

- **Reference:** It implements a small 'Judge Agent' using a faster, cheaper model that cross-references the final response against the retrieved chunks before the user sees it[cite: 71].
- **Route:** pdf_only · 24.08 s · 4 contexts
- **Scores:** faithfulness 1.00, answer_relevancy 0.91, context_precision 1.00, context_recall 1.00

<details><summary>Answer</summary>

Based on your study notes, the proposed "Hallucination Guardrail" functions by implementing a small "Judge Agent" (powered by a faster, cheaper model) that cross-references the final response against the retrieved chunks before the user ever sees it [Source: study_sphere.pdf, Page 5].

</details>

### Q13: What is the monthly subscription cost for the premium tier of StudySphere?

- **Reference:** The provided document does not contain information about pricing, subscription costs, or premium tiers for the StudySphere platform.
- **Route:** pdf_only · 26.83 s · 4 contexts
- **Scores:** faithfulness 1.00, answer_relevancy 0.90, context_precision 0.83, context_recall 1.00

<details><summary>Answer</summary>

Based on your provided study materials and notes, there is no mention of a monthly subscription cost or a premium tier for StudySphere. The documents cover the system's software requirements, architecture, tech stack, and agentic workflows, but do not contain pricing information [Source: study_sphere.pdf, Pages 1-4].

</details>

### Q14: Which specific university first piloted the StudySphere platform in their computer science department?

- **Reference:** The provided document does not mention any universities, pilot programs, or specific departments using the platform.
- **Route:** pdf_only · 30.33 s · 4 contexts
- **Scores:** faithfulness 0.67, answer_relevancy 0.94, context_precision 0.33, context_recall 1.00

<details><summary>Answer</summary>

Based on the provided study notes, there is no mention of which specific university first piloted the StudySphere platform. The context only describes the system requirements, architecture, and features of the platform [Source: study_sphere.pdf, Pages 1-5].

</details>

### Q15: What is the maximum file size limit in megabytes for a PDF uploaded to StudySphere?

- **Reference:** The provided document details the chunking strategy for PDFs but does not specify a maximum file size limit for uploads.
- **Route:** web_search · 12.35 s · 4 contexts
- **Scores:** faithfulness 1.00, answer_relevancy 0.89, context_precision 0.92, context_recall 1.00

<details><summary>Answer</summary>

Based on your provided study notes, there is no mention of a maximum file size limit in megabytes for PDF uploads. The notes only specify ingestion rules like chunking text into segments of ~500 tokens with a 10% overlap [Source: study_sphere.pdf, Page 3] and hashing files using SHA-256 [Source: study_sphere.pdf, Page 4], but file size limits are not addressed in the text.

</details>

