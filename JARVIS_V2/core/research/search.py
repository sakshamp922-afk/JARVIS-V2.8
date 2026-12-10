"""
Web search providers (backend only — keys never reach the UI).

    TAVILY_API_KEY          → Tavily Search API          (recommended; free tier)
    BRAVE_SEARCH_API_KEY    → Brave Search API           (BRAVE_API_KEY also accepted)
    (no key)                → DuckDuckGo via the `ddgs` / `duckduckgo_search` package
    JARVIS_SEARCH_PROVIDER  → force one: tavily | brave | duckduckgo   (default: auto)

Keys come from environment variables or a `.env` file in the JARVIS folder.
"""
from __future__ import annotations

import os
import threading
import time
from dataclasses import dataclass, asdict
from urllib.parse import urlsplit

import requests


@dataclass
class SearchResult:
    title: str
    url: str
    snippet: str
    domain: str = ""
    published: str = ""
    provider: str = ""

    def to_dict(self):
        return asdict(self)


class SearchError(RuntimeError):
    pass


class RateLimiter:
    """Simple sliding-window limiter shared by all calls to one provider."""

    def __init__(self, per_minute: int):
        self.per_minute = max(1, per_minute)
        self.calls: list[float] = []
        self.lock = threading.Lock()

    def wait(self, cancel: threading.Event | None = None, max_wait: float = 20):
        t0 = time.monotonic()
        while True:
            with self.lock:
                now = time.monotonic()
                self.calls = [t for t in self.calls if now - t < 60]
                if len(self.calls) < self.per_minute:
                    self.calls.append(now)
                    return
                wait = 60 - (now - self.calls[0])
            if cancel and cancel.is_set():
                raise SearchError("cancelled")
            if time.monotonic() - t0 + min(wait, 0.5) > max_wait:
                raise SearchError("search rate limit reached — try again in a minute")
            time.sleep(min(wait, 0.5))


def _domain(url: str) -> str:
    h = (urlsplit(url).hostname or "").lower()
    return h[4:] if h.startswith("www.") else h


class Provider:
    name = "base"

    def __init__(self, per_minute=30, timeout=12):
        self.limiter = RateLimiter(per_minute)
        self.timeout = timeout
        self.http = requests.Session()
        self.http.headers["User-Agent"] = "JARVIS-Research/1.0"

    def search(self, query: str, n: int = 6, cancel=None) -> list[SearchResult]:
        raise NotImplementedError


class TavilyProvider(Provider):
    name = "tavily"
    URL = "https://api.tavily.com/search"

    def __init__(self, key, **kw):
        super().__init__(**kw); self.key = key

    def search(self, query, n=6, cancel=None):
        self.limiter.wait(cancel)
        try:
            r = self.http.post(self.URL, timeout=self.timeout,
                               headers={"Authorization": f"Bearer {self.key}", "Content-Type": "application/json"},
                               json={"query": query, "max_results": n, "search_depth": "basic",
                                     "include_answer": False, "include_raw_content": False})
        except requests.RequestException as e:
            raise SearchError(f"Tavily unreachable ({type(e).__name__})")
        if r.status_code in (401, 403):
            raise SearchError("Tavily rejected the API key — check TAVILY_API_KEY")
        if r.status_code == 429:
            raise SearchError("Tavily quota/rate limit reached")
        if r.status_code >= 400:
            raise SearchError(f"Tavily error HTTP {r.status_code}")
        data = r.json()
        return [SearchResult(title=x.get("title") or x.get("url", ""), url=x.get("url", ""), snippet=(x.get("content") or "")[:700],
                             domain=_domain(x.get("url", "")), published=x.get("published_date") or "", provider=self.name)
                for x in data.get("results", []) if x.get("url")]


class BraveProvider(Provider):
    name = "brave"
    URL = "https://api.search.brave.com/res/v1/web/search"

    def __init__(self, key, **kw):
        super().__init__(**kw); self.key = key

    def search(self, query, n=6, cancel=None):
        self.limiter.wait(cancel)
        try:
            r = self.http.get(self.URL, timeout=self.timeout, params={"q": query, "count": min(20, n)},
                              headers={"X-Subscription-Token": self.key, "Accept": "application/json"})
        except requests.RequestException as e:
            raise SearchError(f"Brave Search unreachable ({type(e).__name__})")
        if r.status_code in (401, 403, 422):
            raise SearchError("Brave Search rejected the API key — check BRAVE_SEARCH_API_KEY")
        if r.status_code == 429:
            raise SearchError("Brave Search quota/rate limit reached")
        if r.status_code >= 400:
            raise SearchError(f"Brave Search error HTTP {r.status_code}")
        items = (r.json().get("web") or {}).get("results", [])
        import re as _re
        strip = lambda s: _re.sub(r"<[^>]+>", "", s or "")
        return [SearchResult(title=strip(x.get("title")), url=x.get("url", ""), snippet=strip(x.get("description"))[:700],
                             domain=_domain(x.get("url", "")), published=x.get("page_age") or x.get("age") or "", provider=self.name)
                for x in items if x.get("url")][:n]


class DuckDuckGoProvider(Provider):
    name = "duckduckgo"

    def search(self, query, n=6, cancel=None):
        self.limiter.wait(cancel)
        try:
            try:
                from ddgs import DDGS
            except ImportError:
                from duckduckgo_search import DDGS
        except ImportError:
            raise SearchError("no search provider configured: set TAVILY_API_KEY (recommended) or install 'ddgs'")
        try:
            with DDGS() as d:
                rows = list(d.text(query, max_results=n))
        except Exception as e:
            raise SearchError(f"DuckDuckGo search failed ({type(e).__name__}: {str(e)[:100]})")
        return [SearchResult(title=x.get("title", ""), url=x.get("href") or x.get("url", ""), snippet=(x.get("body") or "")[:700],
                             domain=_domain(x.get("href") or x.get("url", "")), provider=self.name)
                for x in rows if (x.get("href") or x.get("url"))]


_cache: dict = {}


def get_provider(preferred: str = "auto", per_minute: int = 30) -> Provider:
    preferred = (os.environ.get("JARVIS_SEARCH_PROVIDER") or preferred or "auto").lower()
    tavily = os.environ.get("TAVILY_API_KEY", "").strip()
    brave = (os.environ.get("BRAVE_SEARCH_API_KEY") or os.environ.get("BRAVE_API_KEY") or "").strip()
    if preferred == "tavily" and not tavily:
        raise SearchError("JARVIS_SEARCH_PROVIDER=tavily but TAVILY_API_KEY is not set")
    if preferred == "brave" and not brave:
        raise SearchError("JARVIS_SEARCH_PROVIDER=brave but BRAVE_SEARCH_API_KEY is not set")
    if preferred == "tavily" or (preferred == "auto" and tavily):
        key = ("tavily", tavily)
    elif preferred == "brave" or (preferred == "auto" and brave):
        key = ("brave", brave)
    else:
        key = ("duckduckgo", "")
    if key not in _cache:
        cls = {"tavily": TavilyProvider, "brave": BraveProvider, "duckduckgo": DuckDuckGoProvider}[key[0]]
        _cache[key] = cls(key[1], per_minute=per_minute) if key[1] else cls(per_minute=per_minute)
    return _cache[key]
