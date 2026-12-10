"""
ResearchService — glue between the research engine, Gemini Live tools, and the dashboard.

Tools (declared in core/tools.py):
    research(query, depth)            → starts in-app research, returns immediately (non-blocking)
    read_webpage(url, question)       → reads/summarises one page in-app
    research_control(action)          → cancel | show | save | history
Backend endpoints for the dashboard (QWebChannel slots in ui.py → on_ui_action):
    research_start · research_cancel · research_retry · research_reanalyze · research_save ·
    research_load · research_history · research_source
"""
from __future__ import annotations

import re
import threading
import time
from pathlib import Path

from .engine import ResearchEngine
from .llm import GeminiLLM
from .netguard import BlockedURL, validate_url

PHASE_STATE = {"understanding": "SEARCHING", "searching": "SEARCHING", "reading": "READING",
               "analyzing": "ANALYZING", "writing": "ANALYZING", "done": "PRESENTING", "failed": "ERROR"}


class ResearchService:
    def __init__(self, ui, base_dir: Path, settings=None, brief=None, engine: ResearchEngine | None = None):
        self.ui = ui
        self.brief = brief or (lambda text: None)          # tells the voice session when voice-started research ends
        cfg = (settings.get("research", {}) if settings else {}) or {}
        self.engine = engine or ResearchEngine(
            GeminiLLM(model=cfg.get("model", "gemini-2.5-flash")), on_event=self._on_event,
            store_dir=base_dir / "config" / "research", limits=cfg.get("limits"), provider_name=cfg.get("provider", "auto"))
        if engine:
            engine.on_event = self._on_event
        self.restore_state = None                           # callable to return the core to its normal state

    # ── events → dashboard + holographic core ────────────────────────────────
    def _on_event(self, ev: dict):
        try:
            self.ui.notify("research", ev)
        except Exception:
            pass
        if ev.get("type") == "status":
            st = PHASE_STATE.get(ev.get("phase"))
            if st:
                try: self.ui.set_state(st)
                except Exception: pass
            if ev.get("phase") in ("done", "failed", "cancelled"):
                threading.Timer(2.6 if ev["phase"] != "cancelled" else 0.3, self._restore).start()
        if ev.get("type") == "warning":
            self._log(f"SYS: Research — {ev.get('message', '')}")
        if ev.get("type") == "result":
            job = ev.get("job_data") or {}
            ph = job.get("phase")
            if ph == "done":
                n = sum(1 for s in job.get("sources", []) if s.get("cited"))
                full = sum(1 for s in job.get("sources", []) if s.get("kind") == "full")
                self._log(f"SYS: Research complete — {n} sources cited ({full} read in full). Report is on the research panel.")
            elif ph == "failed":
                self._log(f"ERR: Research failed — {job.get('detail') or job.get('error')}")
            elif ph == "cancelled":
                self._log("SYS: Research cancelled.")
            if job.get("origin") in ("voice", "chat"):
                if job.get("phase") == "done":
                    self.brief(f"[SYSTEM EVENT] Your in-app research on \"{job.get('query', '')[:120]}\" finished and the full cited "
                               f"report is on the research panel. Brief the user in 2 short sentences using ONLY this summary, "
                               f"then offer to save the report. Do not call tools now (if the user later says yes, "
                               f"call research_control with action 'save'): {job.get('spoken', '')}")
                elif job.get("phase") == "failed":
                    self.brief(f"[SYSTEM EVENT] The research on \"{job.get('query', '')[:120]}\" failed: {job.get('detail') or job.get('error')}. "
                               f"Tell the user briefly and suggest a fix (e.g. rephrase, or set a search API key). Do not call tools.")

    def _log(self, text: str):
        try: self.ui.write_log(text)
        except Exception: pass

    def _restore(self):
        if self.restore_state:
            try: self.restore_state()
            except Exception: pass

    # ── tool handlers (called from main._execute_tool) ───────────────────────
    def tool_research(self, args: dict, origin: str = "voice") -> str:
        q = str(args.get("query") or "").strip()
        if not q or len(q) > 500:
            return "research needs a query (1-500 characters)."
        depth = str(args.get("depth") or "standard").lower()
        depth = depth if depth in ("quick", "standard", "deep") else "standard"
        job = self.engine.start(q, origin=origin, depth=depth)
        self.ui.notify("research_open", {"job": job.id, "query": q})
        self._log(f"SYS: Researching in-app ({depth}): {q[:120]}")
        return (f"In-app research started (job {job.id}) and is shown on the J.A.R.V.I.S. research panel — no browser was opened. "
                "Say one short sentence that you're on it, then stay silent; you'll get a [SYSTEM EVENT] with the findings.")

    def tool_read_webpage(self, args: dict, origin: str = "voice") -> str:
        url = str(args.get("url") or "").strip()
        if url and not re.match(r"^https?://", url, re.I):
            url = "https://" + url
        try:
            validate_url(url)
        except BlockedURL as e:
            return f"That address can't be read: {e}."
        question = str(args.get("question") or f"Summarise {url}").strip()[:500]
        job = self.engine.start(question, origin=origin, depth="quick", url=url)
        self.ui.notify("research_open", {"job": job.id, "query": question})
        self._log(f"SYS: Reading in-app: {url[:120]}")
        return (f"Reading {url} in-app (job {job.id}); the summary will appear on the research panel — no browser opened. "
                "Say one short sentence, then wait for the [SYSTEM EVENT].")

    def tool_control(self, args: dict) -> str:
        action = str(args.get("action") or "").lower()
        if action == "cancel":
            return "Research cancelled." if self.engine.cancel() else "No research is running."
        if action == "show":
            self.ui.notify("research_open", {}); return "Research panel shown."
        if action == "save":
            job = self.engine.active
            if not job or not job.answer:
                return "There's no finished report to save yet."
            path = self.engine.save_report(job.id)
            self.ui.notify("research_saved", {"job": job.id, "path": str(path)})
            return f"Report saved to {path}."
        if action == "history":
            h = self.engine.history()[:5]
            self.ui.notify("research_history", {"items": self.engine.history()})
            return "Recent research: " + "; ".join(x["title"] for x in h) if h else "No research history yet."
        return f"Unknown research_control action '{action}'. Use cancel, show, save or history."

    def run_sync(self, query: str, depth: str = "quick") -> str:
        """Blocking variant for the agent planner's web_search steps."""
        job = self.engine.start(query, origin="agent", depth=depth, wait=True)
        if job.phase != "done":
            return f"Research failed: {job.detail or job.error or job.phase}"
        srcs = "\n".join(f"[{s.id}] {s.title} — {s.url}" for s in job.sources if s.cited) or \
               "\n".join(f"[{s.id}] {s.title} — {s.url}" for s in job.sources[:5])
        return f"{job.answer}\n\nSources:\n{srcs}"

    # ── dashboard actions ────────────────────────────────────────────────────
    def handle_ui(self, name: str, p: dict):
        e = self.engine
        if name == "research_start":
            q = str(p.get("query") or "").strip()
            if not q:
                return
            from ..router import classify
            r = classify(q)
            if r.intent == "read_url":
                self.tool_read_webpage({"url": r.url, "question": q}, origin="panel")
            else:
                self.tool_research({"query": q, "depth": p.get("depth", "standard")}, origin="panel")
        elif name == "research_cancel":
            e.cancel(p.get("job"))
        elif name == "research_retry":
            threading.Thread(target=e.retry_source, args=(p.get("job"), int(p.get("index", -1))), daemon=True).start()
        elif name == "research_reanalyze":
            e.reanalyze(p.get("job"))
        elif name == "research_save":
            try:
                path = e.save_report(p.get("job"))
                self.ui.notify("research_saved", {"job": p.get("job"), "path": str(path)})
            except Exception as ex:
                self.ui.notify("research_saved", {"job": p.get("job"), "error": str(ex)})
        elif name == "research_load":
            job = e.get(p.get("job", ""))
            if job:
                self.ui.notify("research", {"type": "result", "job": job.id, "job_data": job.public(), "loaded": True})
        elif name == "research_history":
            self.ui.notify("research_history", {"items": e.history()})
        elif name == "research_source":
            data = e.source_content(p.get("job", ""), int(p.get("index", -1)))
            if data:
                self.ui.notify("research_source", {"job": p.get("job"), "index": p.get("index"), "source": data})
