from core.config import settings
from langchain_groq import ChatGroq
from langchain_google_genai import ChatGoogleGenerativeAI
from google import genai

class LLMService:
    @staticmethod
    def get_fast_llm():
        """
        Returns the fast LLM (Groq: Llama-3.1-8B) for quick reasoning, 
        routing, and grading operations.
        """
        if not settings.groq_api_key or settings.groq_api_key == "dummy_key":
            print("Warning: GROQ_API_KEY not set. Fast LLM calls may fail.")
            
        return ChatGroq(
            api_key=settings.groq_api_key,
            model="llama-3.1-8b-instant",
            temperature=0.0,
            max_retries=2,
        )

    @staticmethod
    def get_quality_llm():
        """
        Returns the high-quality LLM (Gemini 1.5 Flash) for final 
        generation and complex synthesis.
        """
        # We use the langchain wrapper but ensure the model name is exactly what's expected
        return ChatGoogleGenerativeAI(
            api_key=settings.gemini_api_key,
            model="gemini-1.5-flash",
            temperature=0.2,
            max_retries=2,
        )

    @staticmethod
    def get_native_gemini_client():
        """
        Returns the native Google GenAI client for tasks like embeddings.
        """
        return genai.Client(api_key=settings.gemini_api_key)

llm_service = LLMService()
