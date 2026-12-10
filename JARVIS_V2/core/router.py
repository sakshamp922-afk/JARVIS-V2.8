"""
Central task router.

1. `classify(text)`    — what kind of request is this?  (deterministic rules, no model call)
       conversation · research · read_url · open_external · file · code · system · navigation · cancel_research
2. `guard_tool_call()` — sits in front of tool execution. If Gemini picks a browser-launching
       tool (browser_control / open_app / weather_report / web_search) for something the user did
       NOT explicitly ask to open in a browser, the call is rerouted to the in-app research engine.

Root cause this fixes: research and "summarise this site" requests were being sent to
browser_control (a visible Playwright Chromium) or open_app/webbrowser.open, because those
tools advertised "searching the web / any web-based task" and nothing checked the user's intent.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

URL_RE = re.compile(r"\bhttps?://[^\s<>\"')\]]+", re.I)
DOMAIN_RE = re.compile(r"\b((?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|dev|edu|gov|in|co|uk|app|info|me|news|tech|xyz|us|de|fr|jp|ca|au|tv|gg|so|sh))(/[^\s]*)?\b", re.I)

EXTERNAL_RE = re.compile(
    r"(\b(in|on|with|using|via)\s+(my\s+|the\s+|a\s+)?(external\s+|default\s+|web\s+|real\s+|own\s+)?"
    r"(browser|chrome|google chrome|edge|microsoft edge|firefox|brave|safari|opera)\b)"
    r"|(\bexternal(ly)?\b)|(\bnew (browser )?tab\b)|(\blaunch (the )?(browser|website|site)\b)"
    r"|(\bopen (up )?(the )?(browser|chrome|edge|firefox)\b)", re.I)
READ_RE = re.compile(r"\b(summari[sz]e|summary of|read|tl;?dr|what does .{0,40}\b(say|contain)|extract|"
                     r"go through|analy[sz]e|explain|key points|digest|review)\b", re.I)
RESEARCH_RE = re.compile(
    r"\b(research|investigate|look ?up|search (for|the web|online|about)?|google|find (me |out |some )?(info|information|details|data|articles|sources|out)|"
    r"compare|comparison|versus|\bvs\.?\b|latest|recent|news|what'?s new|current(ly)?|today'?s|price of|cost of|"
    r"who (is|are|was|founded|owns)|reviews? of|best .{0,40}\bfor\b|top \d+|deep ?dive|report on|prepare a report|"
    r"statistics|stats on|sources? (on|about)|what happened|update on|weather|forecast|stock price|market)\b", re.I)
OPEN_VERB_RE = re.compile(r"\b(open|visit|go to|navigate to|take me to|launch|load|pull up|show me)\b", re.I)
CANCEL_RE = re.compile(r"\b(stop|cancel|abort|halt|kill|end)\b.{0,25}\b(research|search(ing)?|looking|investigat\w*|that)\b", re.I)
MATH_RE = re.compile(r"^[\s\d\.\,\+\-\*/x×÷%\(\)\^=?]*$|\b(what is|what's|calculate|compute)\s+[\d\.\s]+\s*(\+|plus|-|minus|\*|x|times|multiplied by|/|divided by|over|\^|to the power of)\s*[\d\.]+", re.I)
FILE_RE = re.compile(r"\b(file|folder|document|pdf|docx|csv|excel|spreadsheet|uploaded|this image)\b", re.I)
CODE_RE = re.compile(r"\b(code|script|program|function|bug|debug|python|javascript|compile|refactor)\b", re.I)
SYSTEM_RE = re.compile(r"\b(cpu|ram|memory usage|disk|battery|volume|brightness|wifi|bluetooth|shutdown|restart|diagnostic)\b", re.I)
STRONG_WEB_RE = re.compile(r"\b(research|search|look ?up|online|on the web|internet|news|latest|recent|price|weather|forecast|"
                           r"who (is|are|was)|compare|versus|vs\.?|reviews?)\b", re.I)
LOCAL_RE = re.compile(r"\b(my|this|the)\s+(?:\w+\s+){0,2}(pc|computer|laptop|machine|system|cpu|ram|disk|battery|file|folder|document|screen)\b", re.I)
NAV_RE = re.compile(r"\b(?:show|open|switch to|go to|bring up)\s+(?:the\s+)?(research|chat|vision|agents|system monitor|files?)"
                    r"(?:\s+(?:panel|module|workspace|tab|window)\b|\s*[.!?]?\s*$)", re.I)


@dataclass
class Route:
    intent: str
    query: str = ""
    url: str = ""
    external: bool = False
    reasons: list = field(default_factory=list)


def find_url(text: str) -> str:
    m = URL_RE.search(text or "")
    if m:
        return m.group(0).rstrip(".,;:!?")
    m = DOMAIN_RE.search(text or "")
    return ("https://" + m.group(0).rstrip(".,;:!?")) if m else ""


def wants_external(text: str) -> bool:
    return bool(EXTERNAL_RE.search(text or ""))


def classify(text: str) -> Route:
    t = (text or "").strip()
    if not t:
        return Route("conversation")
    if CANCEL_RE.search(t):
        return Route("cancel_research", reasons=["cancel words"])
    url = find_url(t)
    ext = wants_external(t)
    m = NAV_RE.search(t)
    if m and not url:
        return Route("navigation", query=m.group(1).lower(), reasons=["navigation phrase"])
    if MATH_RE.search(t) and not RESEARCH_RE.search(t):
        return Route("conversation", reasons=["arithmetic"])
    if url and ext:
        return Route("open_external", url=url, external=True, reasons=["URL + explicit browser wording"])
    if url and (READ_RE.search(t) or RESEARCH_RE.search(t)):
        return Route("read_url", url=url, query=t, reasons=["URL + read/summarise wording"])
    if url and OPEN_VERB_RE.search(t):
        # "open example.com" — the user named a site and asked to open it: that IS an explicit open
        return Route("open_external", url=url, external=True, reasons=["open/visit + URL"])
    if url:
        return Route("read_url", url=url, query=t, reasons=["bare URL"])
    if ext and OPEN_VERB_RE.search(t):
        return Route("open_external", query=t, external=True, reasons=["explicit browser wording"])
    # local things ("my current CPU usage", "this file") stay local unless the user clearly wants the web
    if (SYSTEM_RE.search(t) or FILE_RE.search(t)) and LOCAL_RE.search(t) and not STRONG_WEB_RE.search(t):
        return Route("system" if SYSTEM_RE.search(t) else "file", query=t, reasons=["local resource"])
    if RESEARCH_RE.search(t):
        return Route("research", query=t, reasons=["research wording"])
    if FILE_RE.search(t):
        return Route("file", query=t)
    if CODE_RE.search(t):
        return Route("code", query=t)
    if SYSTEM_RE.search(t):
        return Route("system", query=t)
    return Route("conversation", query=t)


BROWSER_TOOLS = {"browser_control", "open_app", "weather_report", "web_search"}


def guard_tool_call(name: str, args: dict, user_text: str) -> tuple[str, dict, str]:
    """
    Returns (tool_name, args, note). Browser-launching calls for research-type requests are
    rewritten to the in-app 'research' / 'read_webpage' tools unless the user explicitly asked
    for the external browser. Interactive browsing (click, type, fill forms…) is left alone.
    """
    args = dict(args or {})
    if name not in BROWSER_TOOLS:
        return name, args, ""
    route = classify(user_text)
    explicit = route.intent == "open_external" or wants_external(user_text)

    if name == "web_search":
        q = args.get("query") or " vs ".join(args.get("items") or []) or user_text
        if args.get("items") and args.get("aspect"):
            q = f"Compare {', '.join(args['items'])} — {args['aspect']}"
        return "research", {"query": q}, "web_search now runs the in-app research engine"

    if name == "weather_report":
        if explicit:
            return name, args, ""
        city, when = args.get("city", ""), args.get("time", "today")
        return "research", {"query": f"weather forecast in {city} {when}".strip(), "depth": "quick"}, \
               "weather is answered in-app instead of opening a Google search tab"

    if name == "browser_control":
        action = str(args.get("action", "")).lower()
        if explicit:
            return name, args, ""
        if action == "search":
            return "research", {"query": args.get("query") or user_text}, "research request rerouted from the external browser"
        if action in ("go_to", "get_text"):
            url = args.get("url") or find_url(user_text)
            if url and route.intent in ("read_url", "research", "conversation"):
                return "read_webpage", {"url": url, "question": user_text}, "page is read in-app instead of opening the browser"
            if route.intent == "research":
                return "research", {"query": user_text}, "research request rerouted from the external browser"
        return name, args, ""                      # click/type/fill/scroll… — real interactive browsing

    if name == "open_app":
        app = str(args.get("app_name", ""))
        looks_web = bool(URL_RE.search(app) or DOMAIN_RE.search(app))
        if looks_web and not explicit and route.intent in ("read_url", "research"):
            url = find_url(app) or find_url(user_text)
            return "read_webpage", {"url": url, "question": user_text}, "page is read in-app instead of opening the browser"
        return name, args, ""
    return name, args, ""
