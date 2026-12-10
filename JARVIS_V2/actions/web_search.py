# web_search.py — in-app research (used by the agent planner's web_search steps).
#
# The previous version did not search at all: it asked an OpenRouter chat model to answer
# from memory and presented that as "search results". It now runs the real research engine
# (search API → page reading → cited analysis) and the report also appears on the dashboard.

def web_search(parameters: dict, response=None, player=None, session_memory=None) -> str:
    params = parameters or {}
    query  = str(params.get("query", "")).strip()
    items  = [str(i) for i in (params.get("items") or []) if str(i).strip()]
    aspect = str(params.get("aspect", "")).strip()
    if items:
        query = f"Compare {', '.join(items)}" + (f" in terms of {aspect}" if aspect else "")
    if not query:
        return "Please provide a search query, sir."
    if player:
        player.write_log(f"SYS: Researching in-app — {query}")

    import core.research as research_pkg
    svc = research_pkg.SERVICE
    if svc is not None:
        return svc.run_sync(query, depth="quick")

    # standalone use (no dashboard running)
    from pathlib import Path
    from core.research.engine import ResearchEngine
    from core.research.llm import GeminiLLM
    engine = ResearchEngine(GeminiLLM(), store_dir=Path(__file__).resolve().parent.parent / "config" / "research")
    job = engine.start(query, origin="agent", depth="quick", wait=True)
    if job.phase != "done":
        return f"Research failed: {job.detail or job.error or job.phase}"
    return job.answer + "\n\nSources:\n" + "\n".join(f"[{s.id}] {s.title} — {s.url}" for s in job.sources[:6])
