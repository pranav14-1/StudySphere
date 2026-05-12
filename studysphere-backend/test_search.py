from duckduckgo_search import DDGS
from googlesearch import search as gsearch

query = "What is the capital of France?"
print("Testing DuckDuckGo...")
try:
    with DDGS() as ddgs:
        results = list(ddgs.text(query, max_results=3))
        print("DDG Results:", results)
except Exception as e:
    print("DDG failed:", e)

print("\nTesting GoogleSearch...")
try:
    urls = list(gsearch(query, num_results=3, advanced=True))
    for r in urls:
        print(f"{r.title}: {r.description}")
except Exception as e:
    print("GoogleSearch failed:", e)
