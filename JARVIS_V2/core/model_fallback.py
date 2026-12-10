"""
Automatic replacement for retired Gemini models.

Google retires model names over time (e.g. "gemini-2.5-flash is no longer available to new
users"). Instead of every action failing with 404 NOT_FOUND, this patches google.genai once:
when a call fails because the model is retired, it finds the current equivalent (from the
error message's recommendation, or by listing the models your key can use), retries, and
remembers the mapping in config/model_map.json so the next start uses it immediately.

    from core.model_fallback import install; install()
"""
from __future__ import annotations

import json
import re
import sys
import threading
from pathlib import Path

_lock = threading.Lock()
_installed = False
_MAP: dict[str, str] = {}
_SKIP = re.compile(r"image|tts|audio|live|embed|aqa|imagen|veo|learnlm|robotics|computer-use|exp\b|-exp-", re.I)


def _base() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).parent
    return Path(__file__).resolve().parent.parent


_MAP_FILE = _base() / "config" / "model_map.json"


def _norm(m: str) -> str:
    return str(m or "").replace("models/", "").strip()


def _load():
    try:
        _MAP.update(json.loads(_MAP_FILE.read_text(encoding="utf-8")))
    except Exception:
        pass


def _save():
    try:
        _MAP_FILE.parent.mkdir(parents=True, exist_ok=True)
        _MAP_FILE.write_text(json.dumps(_MAP, indent=2), encoding="utf-8")
    except Exception:
        pass


def resolve(model: str) -> str:
    m = _norm(model)
    seen = set()
    while m in _MAP and m not in seen:
        seen.add(m)
        m = _MAP[m]
    return m


def is_retired_error(e: BaseException) -> bool:
    code = getattr(e, "code", None)
    text = str(e).lower()
    return (code == 404 or "404" in text) and ("not_found" in text or "no longer available" in text
                                                or "is not found" in text or "not supported for generatecontent" in text)


def _version(name: str) -> tuple:
    m = re.match(r"gemini-(\d+)(?:\.(\d+))?", name)
    return (int(m.group(1)), int(m.group(2) or 0)) if m else (0, 0)


def _candidates(models_api) -> list[str]:
    names = []
    for mdl in models_api.list():
        name = _norm(getattr(mdl, "name", ""))
        acts = getattr(mdl, "supported_actions", None) or []
        if name.startswith("gemini-") and (not acts or "generateContent" in acts) and not _SKIP.search(name):
            names.append(name)
    return names


def _pick(wanted: str, names: list[str], hint: str = "") -> str:
    want_lite, want_pro = "lite" in wanted, "-pro" in wanted
    def fam_ok(n):
        if want_pro:
            return "-pro" in n
        return "flash" in n and (("lite" in n) == want_lite)
    pool = [n for n in names if fam_ok(n) and n != wanted]
    if hint and hint in pool:
        return hint
    stable = [n for n in pool if "preview" not in n]
    pool = stable or pool
    # newest version first; plain names (no date suffix) before dated snapshots
    pool.sort(key=lambda n: (_version(n), not re.search(r"-\d{2,}", n.split("gemini-")[-1][4:])), reverse=True)
    return pool[0] if pool else ""


def find_replacement(models_api, wanted: str, err_text: str) -> str:
    wanted = _norm(wanted)
    m = re.search(r"use (?:models/)?(gemini-[\w.\-]+?)[\s,.'\"]", err_text + " ")
    hint = m.group(1) if m else ""
    try:
        names = _candidates(models_api)
    except Exception:
        names = []
    if names:
        return _pick(wanted, names, hint)
    if hint:                                   # listing failed: trust the server's recommendation
        if "lite" in wanted and "lite" not in hint:
            return hint                        # better a full model than none
        return hint
    return ""


def _remember(old: str, new: str):
    with _lock:
        _MAP[_norm(old)] = new
        _save()
    print(f"[Models] '{old}' is retired — using '{new}' from now on (saved in config/model_map.json)")


def install():
    global _installed
    if _installed:
        return
    _installed = True
    _load()
    try:
        from google.genai import models as gm
    except Exception:
        return

    orig = gm.Models.generate_content

    def generate_content(self, *, model, contents, config=None, **kw):
        use = resolve(model)
        try:
            return orig(self, model=use, contents=contents, config=config, **kw)
        except Exception as e:
            if not is_retired_error(e):
                raise
            new = find_replacement(self, use, str(e))
            if not new or new == use:
                raise
            _remember(use, new)
            return orig(self, model=new, contents=contents, config=config, **kw)

    gm.Models.generate_content = generate_content

    aorig = gm.AsyncModels.generate_content

    async def agenerate_content(self, *, model, contents, config=None, **kw):
        use = resolve(model)
        try:
            return await aorig(self, model=use, contents=contents, config=config, **kw)
        except Exception as e:
            if not is_retired_error(e):
                raise
            names = []
            try:
                async for mdl in await self.list():
                    n = _norm(getattr(mdl, "name", ""))
                    acts = getattr(mdl, "supported_actions", None) or []
                    if n.startswith("gemini-") and (not acts or "generateContent" in acts) and not _SKIP.search(n):
                        names.append(n)
            except Exception:
                pass
            m = re.search(r"use (?:models/)?(gemini-[\w.\-]+?)[\s,.'\"]", str(e) + " ")
            new = _pick(use, names, m.group(1) if m else "") if names else (m.group(1) if m else "")
            if not new or new == use:
                raise
            _remember(use, new)
            return await aorig(self, model=new, contents=contents, config=config, **kw)

    gm.AsyncModels.generate_content = agenerate_content
