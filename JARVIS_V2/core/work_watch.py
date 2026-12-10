# core/work_watch.py
"""
"JARVIS, keep an eye on my work" — a background assistant that looks at your screen now and then.

Every few minutes (default 2) it takes ONE screenshot, skips it if the screen hasn't really changed,
and asks the helper AI (Gemini) what you are working on and whether something on screen looks wrong:
an error dialog, a failing build, a red squiggle, a typo in a heading, a formula error, a wrong total…
  • everything goes into logs/work_journal.jsonl (on this PC);
  • a real problem is shown in the HUD and, if you allow it, spoken — at most once per problem,
    and never more often than every 3 minutes;
  • "what did I do today?" / "summary of my work" reads the journal back.

Privacy: OFF until you turn it on ("watch my work", or settings work_watch.enabled). Screenshots are sent to
the AI provider you configured (Gemini) and are not stored; only the short text notes are saved.
Pauses automatically while JARVIS is muted/asleep, and you can add app/window words to skip
(settings work_watch.skip, e.g. ["bank", "password", "whatsapp"]).
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import re
import threading
import time
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
JOURNAL = BASE / "logs" / "work_journal.jsonl"

PROMPT = (
    "You are JARVIS, quietly checking the user's screen to help with their work. Look at this screenshot and reply with "
    "JSON only:\n"
    '{"app": "main app or site in use", "activity": "what the user is doing, max 15 words", '
    '"issues": ["concrete problems visible on screen: errors, failing tests, broken layout, typos, wrong numbers, warnings"], '
    '"suggestion": "one short, specific helpful tip or empty string", "severity": 0}\n'
    "severity: 0 = nothing wrong, 1 = minor (typo, style), 2 = real problem the user should fix (error, crash, wrong result), "
    "3 = urgent (data loss risk, failed payment/deploy, security warning). Only report what is actually visible. "
    "If the screen shows passwords, banking or private chats, set activity to 'private screen' and leave issues empty."
)


def _setting(key: str, default):
    try:
        from core.settings import settings
        v = settings.get(key, default)
        return default if v is None else v
    except Exception:
        return default


def _grab() -> tuple[bytes, str]:
    """PNG bytes (max 1280 px wide) + a coarse fingerprint for change detection."""
    try:
        import mss
        from PIL import Image
        with mss.mss() as s:
            mon = s.monitors[1]
            shot = s.grab(mon)
            img = Image.frombytes("RGB", shot.size, shot.rgb)
    except Exception:
        import pyautogui
        img = pyautogui.screenshot().convert("RGB")
    img.thumbnail((1280, 800))
    tiny = img.convert("L").resize((32, 20))
    fp = bytes(v // 24 for v in tiny.tobytes())          # coarse: ignores clock ticks and cursor blinks
    buf = io.BytesIO(); img.save(buf, format="PNG")
    return buf.getvalue(), hashlib.sha1(fp).hexdigest()


def _active_title() -> str:
    try:
        import pygetwindow as gw
        w = gw.getActiveWindow()
        return (w.title if w else "") or ""
    except Exception:
        return ""


def parse_report(raw: str) -> dict:
    m = re.search(r"\{.*\}", raw or "", re.S)
    try:
        data = json.loads(m.group(0)) if m else {}
    except Exception:
        data = {}
    issues = data.get("issues") or []
    if isinstance(issues, str):
        issues = [issues]
    try:
        sev = int(data.get("severity", 0))
    except (TypeError, ValueError):
        sev = 0
    return {"app": str(data.get("app", ""))[:60], "activity": str(data.get("activity", ""))[:160],
            "issues": [str(i)[:200] for i in issues if str(i).strip()][:5],
            "suggestion": str(data.get("suggestion", ""))[:200], "severity": max(0, min(3, sev))}


class WorkWatcher:
    def __init__(self, notify=None, speak=None, is_paused=None, analyse=None, grab=None):
        self.notify = notify or (lambda text: print("[Watch]", text))
        self.speak = speak
        self.is_paused = is_paused or (lambda: False)
        self._analyse = analyse          # injectable for tests: (png_bytes) -> raw text
        self._grab = grab or _grab
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_fp = ""
        self._seen_issues: dict[str, float] = {}
        self._last_spoken = 0.0
        self.last: dict | None = None

    @property
    def running(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def start(self) -> None:
        if self.running:
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, daemon=True, name="work-watch")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def analyse(self, png: bytes) -> str:
        if self._analyse:
            return self._analyse(png)
        from or_client import client
        return client.vision(PROMPT, base64.b64encode(png).decode(), "image/png",
                             system="Return ONLY valid JSON.", max_tokens=400)

    def check_once(self, force: bool = False) -> dict | None:
        title = _active_title()
        skip = [str(s).lower() for s in _setting("work_watch.skip", ["password", "bank", "netbanking", "incognito", "inprivate"])]
        if title and any(s and s in title.lower() for s in skip):
            return None
        png, fp = self._grab()
        if fp == self._last_fp and not force:
            return None
        self._last_fp = fp
        rep = parse_report(self.analyse(png))
        rep["t"] = time.strftime("%Y-%m-%d %H:%M:%S")
        rep["window"] = title[:120]
        self.last = rep
        JOURNAL.parent.mkdir(parents=True, exist_ok=True)
        with open(JOURNAL, "a", encoding="utf-8") as f:
            f.write(json.dumps(rep, ensure_ascii=False) + "\n")
        self._react(rep)
        return rep

    def _react(self, rep: dict) -> None:
        if rep["severity"] < 2 or not rep["issues"]:
            return
        now = time.time()
        fresh = []
        for issue in rep["issues"]:
            key = re.sub(r"\W+", " ", issue.lower()).strip()[:80]
            if now - self._seen_issues.get(key, 0) > 3600:          # same problem: remind at most hourly
                self._seen_issues[key] = now; fresh.append(issue)
        if not fresh:
            return
        text = f"I noticed on your screen: {fresh[0]}" + (f". Tip: {rep['suggestion']}" if rep["suggestion"] else "")
        self.notify(text)
        if self.speak and _setting("work_watch.speak", True) and now - self._last_spoken > 180:
            self._last_spoken = now
            try:
                self.speak("Sir, " + text[0].lower() + text[1:])
            except Exception:
                pass

    def _loop(self) -> None:
        while not self._stop.is_set():
            interval = max(30, int(_setting("work_watch.interval_s", 120) or 120))
            try:
                if not self.is_paused():
                    self.check_once()
            except Exception as e:
                self.notify(f"work check failed: {str(e)[:120]}")
                interval = max(interval, 300)
            self._stop.wait(interval)


def read_journal(since_hours: float = 12) -> list[dict]:
    if not JOURNAL.exists():
        return []
    cutoff = time.time() - since_hours * 3600
    out = []
    for line in JOURNAL.read_text(encoding="utf-8", errors="replace").splitlines()[-2000:]:
        try:
            r = json.loads(line)
            if time.mktime(time.strptime(r["t"], "%Y-%m-%d %H:%M:%S")) >= cutoff:
                out.append(r)
        except Exception:
            continue
    return out


def summarize(since_hours: float = 12) -> str:
    rows = read_journal(since_hours)
    if not rows:
        return "I haven't recorded any work yet, sir. Say 'watch my work' and I'll start keeping notes."
    apps: dict[str, int] = {}
    for r in rows:
        if r.get("app"):
            apps[r["app"]] = apps.get(r["app"], 0) + 1
    problems = [(r["t"][11:16], i) for r in rows if r.get("severity", 0) >= 2 for i in r.get("issues", [])]
    notes = "\n".join(f"{r['t'][11:16]} {r.get('app', '')}: {r.get('activity', '')}" for r in rows[-60:])
    try:
        from or_client import client
        return client.chat("Summarise this work log for the user in 3-5 spoken sentences: what they worked on, roughly how long, "
                           "problems seen and whether they look solved. Be concrete.\n\n" + notes, max_tokens=300)
    except Exception:
        top = ", ".join(f"{a} ({n})" for a, n in sorted(apps.items(), key=lambda x: -x[1])[:4])
        return (f"{len(rows)} checks recorded. Most time in: {top}."
                + (f" Problems seen: {'; '.join(f'{t} {i}' for t, i in problems[-3:])}." if problems else " No real problems spotted."))


_watcher: WorkWatcher | None = None


def watcher(**kw) -> WorkWatcher:
    global _watcher
    if _watcher is None:
        _watcher = WorkWatcher(**kw)
    else:
        for k, v in kw.items():
            if v is not None and k in ("notify", "speak", "is_paused"):
                setattr(_watcher, k, v)
    return _watcher


def work_watch_tool(parameters: dict, player=None, speak=None, is_paused=None) -> str:
    p = parameters or {}
    action = str(p.get("action", "status")).lower().strip()
    w = watcher(notify=(lambda t: player.write_log("[watch] " + t)) if player else None, speak=speak, is_paused=is_paused)
    try:
        from core.settings import settings
    except Exception:
        settings = None
    if action in ("start", "on"):
        if p.get("interval_minutes"):
            mins = max(0.5, float(p["interval_minutes"]))
            if settings:
                settings.set("work_watch.interval_s", int(mins * 60))
        w.start()
        if settings:
            settings.set("work_watch.enabled", True)
        every = int(_setting("work_watch.interval_s", 120)) // 60 or 1
        return (f"Watching your work, sir: one screenshot every {every} minute{'s' if every != 1 else ''}, analysed by Gemini. "
                f"I'll keep notes and only interrupt for real problems. Say 'stop watching' any time.")
    if action in ("stop", "off"):
        w.stop()
        if settings:
            settings.set("work_watch.enabled", False)
        return "Stopped watching your screen."
    if action in ("check", "now", "look"):
        rep = w.check_once(force=True)
        if not rep:
            return "This window is on the private list, so I didn't look."
        out = f"You're in {rep['app'] or 'an app'}: {rep['activity']}."
        if rep["issues"]:
            out += " I see: " + "; ".join(rep["issues"][:3]) + "."
        if rep["suggestion"]:
            out += " Tip: " + rep["suggestion"]
        return out
    if action in ("summary", "report", "today"):
        return summarize(float(p.get("hours", 12) or 12))
    state = "ON" if w.running else "OFF"
    last = f" Last note: {w.last['activity']}." if w.last else ""
    return f"Work watch is {state}.{last}"
