"""
Helper-AI client for JARVIS's side tasks: memory saving, YouTube summaries, flight-search parsing,
desktop code generation, settings parsing and reading the screen.

Two providers, picked automatically:
  • Gemini      — uses the SAME gemini_api_key as the voice link, so no extra key is needed
  • OpenRouter  — optional backup (free community models) if openrouter_api_key is set

config/settings.json → "llm":
  "provider":     "auto"        Gemini first, OpenRouter as backup (default)
                  "gemini"      Gemini only
                  "openrouter"  OpenRouter first, Gemini as backup
  "gemini_model": model for helper tasks (default gemini-2.5-flash-lite; retired names are replaced
                  automatically by core/model_fallback.py)

A provider whose key is rejected (HTTP 401/403, "API key not valid") is switched off until the key
changes, instead of retrying every model (the old client spent ~90 s per call doing that).
The public API is unchanged:  from or_client import client;  client.chat / chat_json / vision /
vision_from_file / multi_turn.
"""
import base64
import json
import logging
import sys
import threading
import time
from pathlib import Path
from typing import Optional

import requests

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("llm_client")


def _get_base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).parent
    return Path(__file__).resolve().parent


BASE_DIR     = _get_base_dir()
API_KEY_PATH = BASE_DIR / "config" / "api_keys.json"

DEFAULT_MAX_TOKENS  = 4096
DEFAULT_TEMPERATURE = 0.7
REQUEST_TIMEOUT     = 60          # seconds per request
DEFAULT_SYSTEM      = ("You are a component of J.A.R.V.I.S, an AI assistant. "
                       "Be concise, helpful, and precise.")


def _load_keys() -> dict:
    try:
        return json.loads(API_KEY_PATH.read_text(encoding="utf-8-sig"))
    except Exception:
        return {}


def _setting(path: str, default):
    try:
        from core.settings import settings
        v = settings.get(path, default)
        return default if v in (None, "") else v
    except Exception:
        return default


class KeyRejected(RuntimeError):
    """The provider refused the API key — don't retry it until the key changes."""


def _clean_json(raw: str) -> dict:
    clean = (raw or "").strip()
    if clean.startswith("```"):
        parts = clean.split("```")
        clean = parts[1] if len(parts) > 1 else clean
        if clean.lstrip().lower().startswith("json"):
            clean = clean.lstrip()[4:]
    clean = clean.strip().rstrip("`").strip()
    try:
        return json.loads(clean)
    except json.JSONDecodeError as e:
        logger.error(f"[LLM] JSON parse failed: {e} — raw (first 300 chars): {raw[:300]}")
        raise ValueError(f"Model returned unparseable JSON: {e}\nRaw output: {raw[:200]}")


def _split_messages(messages: list[dict]):
    """OpenAI-style messages → (system text, [(role, content), …]) with role user|assistant."""
    system, turns = [], []
    for m in messages or []:
        role = str(m.get("role", "user"))
        if role == "system":
            if isinstance(m.get("content"), str):
                system.append(m["content"])
        else:
            turns.append(("assistant" if role == "assistant" else "user", m.get("content", "")))
    return "\n\n".join(system), turns


# ═════════════════════════════════════════════════════════════════════════════
class GeminiBackend:
    name = "Gemini"
    FALLBACK_MODELS = ("gemini-2.5-flash-lite", "gemini-2.5-flash")

    def __init__(self, key: str):
        self.key = key
        self._client = None
        self._model = None                 # last model that worked (tried first next time)
        self._no_thinking_cfg: set[str] = set()
        self._lock = threading.Lock()

    def _c(self):
        with self._lock:
            if self._client is None:
                try:
                    from core.model_fallback import install
                    install()              # retired model names → current ones, automatically
                except Exception:
                    pass
                from google import genai
                from google.genai import types
                self._client = genai.Client(api_key=self.key,
                                            http_options=types.HttpOptions(timeout=REQUEST_TIMEOUT * 1000))
            return self._client

    @staticmethod
    def _resolve(m: str) -> str:
        try:
            from core.model_fallback import resolve
            return resolve(m)
        except Exception:
            return m

    def _models(self, requested: Optional[str]) -> list[str]:
        order = [self._model, requested if (requested or "").startswith("gemini") else None,
                 _setting("llm.gemini_model", ""), *self.FALLBACK_MODELS]
        return list(dict.fromkeys(m for m in order if m))

    @staticmethod
    def _auth_error(e: Exception) -> bool:
        t = str(e).lower()
        return getattr(e, "code", None) in (401, 403) or "api_key_invalid" in t or "api key not valid" in t \
            or "permission_denied" in t or "unauthenticated" in t

    def _part_from_content(self, content):
        """str or OpenAI-style multimodal list → list of google.genai Parts."""
        from google.genai import types
        if isinstance(content, str):
            return [types.Part.from_text(text=content)]
        parts = []
        for c in content or []:
            if c.get("type") == "text":
                parts.append(types.Part.from_text(text=c.get("text", "")))
            elif c.get("type") == "image_url":
                url = (c.get("image_url") or {}).get("url", "")
                if url.startswith("data:") and ";base64," in url:
                    mime, b64 = url[5:].split(";base64,", 1)
                    parts.append(types.Part.from_bytes(data=base64.b64decode(b64), mime_type=mime))
        return parts

    def generate(self, contents, system: str, max_tokens: int, temperature: float,
                 json_mode: bool = False, model: Optional[str] = None) -> str:
        from google.genai import types
        last: Optional[Exception] = None
        for m in self._models(model):
            # "thinking off" (thinking_budget=0) only exists on the 2.5 family; Gemini 3.x rejects it
            # with a bare 400 INVALID_ARGUMENT, so never send it there (retired names resolve first)
            real = self._resolve(m)
            tc_ok = m not in self._no_thinking_cfg and real.startswith("gemini-2.5")
            for use_tc in ((True, False) if tc_ok else (False,)):
                cfg = types.GenerateContentConfig(
                    system_instruction=system or None,
                    # thinking tokens count against this budget on thinking models, so never starve it
                    max_output_tokens=max(int(max_tokens or 0), 1024 if use_tc else 4096),
                    temperature=temperature,
                    response_mime_type="application/json" if json_mode else None)
                if use_tc:
                    try:
                        cfg.thinking_config = types.ThinkingConfig(thinking_budget=0)   # quick helper answers
                    except Exception:
                        pass
                try:
                    resp = self._c().models.generate_content(model=m, contents=contents, config=cfg)
                except Exception as e:
                    if self._auth_error(e):
                        raise KeyRejected(f"Gemini rejected the API key ({str(e)[:120]})")
                    if use_tc and ("thinking" in str(e).lower() or "invalid_argument" in str(e).lower()
                                   or getattr(e, "code", None) == 400):
                        self._no_thinking_cfg.add(m)          # this model can't switch thinking off
                        continue
                    last = e
                    logger.warning(f"[Gemini] {m} → {str(e)[:160]}")
                    break
                text = getattr(resp, "text", None)
                if text and text.strip():
                    self._model = m
                    return text.strip()
                last = RuntimeError(f"{m} returned no text")
                break
        raise RuntimeError(f"Gemini helper call failed: {last}")

    # same surface as the OpenRouter backend
    def chat(self, prompt, system, model, max_tokens, temperature, json_mode=False):
        return self.generate(prompt, system, max_tokens, temperature, json_mode, model)

    def vision(self, prompt, image_b64, mime, system, model, max_tokens):
        from google.genai import types
        contents = [types.Part.from_bytes(data=base64.b64decode(image_b64), mime_type=mime), prompt]
        return self.generate(contents, system, max_tokens, 0.2, False, model)

    def multi_turn(self, messages, model, max_tokens, temperature):
        from google.genai import types
        system, turns = _split_messages(messages)
        contents = [types.Content(role="model" if r == "assistant" else "user", parts=self._part_from_content(c))
                    for r, c in turns]
        return self.generate(contents, system, max_tokens, temperature, False, model)


# ═════════════════════════════════════════════════════════════════════════════
TEXT_MODELS: list[str] = [
    "nvidia/nemotron-3-super-120b-a12b:free",
    "nousresearch/hermes-3-llama-3.1-405b:free",
    "minimax/minimax-m2.5:free",
    "meta-llama/llama-3.3-70b-instruct:free",
    "qwen/qwen3-next-80b-a3b-instruct:free",
    "qwen/qwen3-coder:free",
    "google/gemma-4-31b-it:free",
    "google/gemma-4-26b-a4b-it:free",
    "google/gemma-3-27b-it:free",
    "arcee-ai/trinity-large-preview:free",
    "z-ai/glm-4.5-air:free",
    "nvidia/nemotron-3-nano-30b-a3b:free",
    "cognitivecomputations/dolphin-mistral-24b-venice-edition:free",
    "google/gemma-3-12b-it:free",
    "nvidia/nemotron-nano-12b-v2-vl:free",
    "nvidia/nemotron-nano-9b-v2:free",
    "google/gemma-3-4b-it:free",
    "google/gemma-3n-e4b-it:free",
    "meta-llama/llama-3.2-3b-instruct:free",
    "google/gemma-3n-e2b-it:free",
    "liquid/lfm-2.5-1.2b-instruct:free",
    "liquid/lfm-2.5-1.2b-thinking:free",
]

VISION_MODELS: list[str] = [
    "nvidia/nemotron-nano-12b-v2-vl:free",
    "google/gemma-4-31b-it:free",
    "google/gemma-4-26b-a4b-it:free",
    "google/gemma-3n-e4b-it:free",
    "google/gemma-3n-e2b-it:free",
    "meta-llama/llama-3.3-70b-instruct:free",
    "nvidia/nemotron-3-super-120b-a12b:free",
]

API_URL               = "https://openrouter.ai/api/v1/chat/completions"
MAX_RETRIES_PER_MODEL = 2
RETRY_DELAY           = 2
RATE_LIMIT_COOLDOWN   = 60

_rate_limited: dict[str, float] = {}


class OpenRouterBackend:
    name = "OpenRouter"

    def __init__(self, key: str):
        self.key = key
        self._headers = {
            "Authorization": f"Bearer {key}",
            "Content-Type":  "application/json",
            "HTTP-Referer":  "https://github.com/mark-xxv",
            "X-Title":       "JARVIS MARK XL",
        }

    def _is_rate_limited(self, model: str) -> bool:
        ts = _rate_limited.get(model)
        if ts is None:
            return False
        if time.time() - ts > RATE_LIMIT_COOLDOWN:
            del _rate_limited[model]
            return False
        return True

    def _call(self, model, messages, max_tokens, temperature, response_format=None) -> Optional[str]:
        payload: dict = {"model": model, "messages": messages, "max_tokens": max_tokens, "temperature": temperature}
        if response_format:
            payload["response_format"] = response_format
        for attempt in range(1, MAX_RETRIES_PER_MODEL + 1):
            try:
                resp = requests.post(API_URL, headers=self._headers, json=payload, timeout=REQUEST_TIMEOUT)
                if resp.status_code in (401, 403):
                    raise KeyRejected(f"OpenRouter rejected the API key (HTTP {resp.status_code})")
                if resp.status_code == 429:
                    _rate_limited[model] = time.time()
                    logger.warning(f"[OpenRouter] Rate limited: {model} — cooling down {RATE_LIMIT_COOLDOWN}s")
                    return None
                if resp.status_code == 200:
                    content = resp.json().get("choices", [{}])[0].get("message", {}).get("content", "")
                    return content.strip() if content else None
                logger.warning(f"[OpenRouter] {model} → HTTP {resp.status_code} (attempt {attempt}/{MAX_RETRIES_PER_MODEL})")
            except KeyRejected:
                raise
            except requests.exceptions.Timeout:
                logger.warning(f"[OpenRouter] {model} → Timeout (attempt {attempt}/{MAX_RETRIES_PER_MODEL})")
            except Exception as e:
                logger.error(f"[OpenRouter] {model} → Unexpected error: {e}")
            if attempt < MAX_RETRIES_PER_MODEL:
                time.sleep(RETRY_DELAY)
        return None

    def _with_fallback(self, pool, messages, model, max_tokens, temperature, response_format=None) -> str:
        if model and "/" in model and not self._is_rate_limited(model):
            out = self._call(model, messages, max_tokens, temperature, response_format)
            if out:
                return out
        for m in pool:
            if self._is_rate_limited(m):
                continue
            logger.info(f"[OpenRouter] Trying: {m}")
            out = self._call(m, messages, max_tokens, temperature, response_format)
            if out:
                logger.info(f"[OpenRouter] ✓ Success: {m}")
                return out
        raise RuntimeError("all OpenRouter models failed or are rate-limited")

    def chat(self, prompt, system, model, max_tokens, temperature, json_mode=False):
        msgs = [{"role": "system", "content": system}, {"role": "user", "content": prompt}]
        return self._with_fallback(TEXT_MODELS, msgs, model, max_tokens, temperature)

    def vision(self, prompt, image_b64, mime, system, model, max_tokens):
        msgs = [{"role": "system", "content": system},
                {"role": "user", "content": [{"type": "image_url", "image_url": {"url": f"data:{mime};base64,{image_b64}"}},
                                             {"type": "text", "text": prompt}]}]
        return self._with_fallback(VISION_MODELS, msgs, model, max_tokens, 0.2)

    def multi_turn(self, messages, model, max_tokens, temperature):
        return self._with_fallback(TEXT_MODELS, messages, model, max_tokens, temperature)


# ═════════════════════════════════════════════════════════════════════════════
class LLMClient:
    """Routes each helper call to Gemini or OpenRouter (see module docstring)."""

    def __init__(self) -> None:
        self._backends: dict[tuple, object] = {}
        self._rejected: set[tuple] = set()      # (provider, key) pairs refused this session
        self._lock = threading.Lock()
        self.last_provider = ""

    def _get(self, cls, key: str):
        k = (cls.name, key)
        with self._lock:
            if k not in self._backends:
                self._backends[k] = cls(key)
            return self._backends[k]

    def _order(self) -> list:
        keys = _load_keys()
        g = str(keys.get("gemini_api_key", "") or "").strip()
        o = str(keys.get("openrouter_api_key", "") or "").strip()
        gem = self._get(GeminiBackend, g) if g else None
        orr = self._get(OpenRouterBackend, o) if o else None
        pref = str(_setting("llm.provider", "auto")).lower()
        order = [orr, gem] if pref == "openrouter" else [gem] if pref == "gemini" else [gem, orr]
        return [b for b in order if b is not None and (b.name, b.key) not in self._rejected]

    def _run(self, fn):
        backends, errors = self._order(), []
        if not backends:
            raise RuntimeError("No working AI key for helper tasks — check the Gemini key in ⚙ CONFIG → API keys.")
        for b in backends:
            try:
                out = fn(b)
                if b.name != self.last_provider:
                    logger.info(f"[LLM] helper tasks are using {b.name}")
                    self.last_provider = b.name
                return out
            except KeyRejected as e:
                self._rejected.add((b.name, b.key))
                logger.warning(f"[LLM] {e} — {b.name} is skipped until the key is changed.")
                errors.append(str(e))
            except Exception as e:
                errors.append(f"{b.name}: {e}")
        raise RuntimeError("Helper AI unavailable — " + " | ".join(errors))

    # ── public API (unchanged from the old OpenRouter-only client) ───────────
    def chat(self, prompt: str, system: str = DEFAULT_SYSTEM, model: Optional[str] = None,
             max_tokens: int = DEFAULT_MAX_TOKENS, temperature: float = DEFAULT_TEMPERATURE) -> str:
        return self._run(lambda b: b.chat(prompt, system, model, max_tokens, temperature))

    def chat_json(self, prompt: str, system: str = "Return ONLY valid JSON. No markdown fences, no extra text, no explanation.",
                  model: Optional[str] = None, max_tokens: int = DEFAULT_MAX_TOKENS) -> dict:
        raw = self._run(lambda b: b.chat(prompt, system, model, max_tokens, 0.2, json_mode=True))
        return _clean_json(raw)

    def vision(self, prompt: str, image_b64: str, mime: str = "image/png",
               system: str = "Analyze the image and describe what you see clearly and concisely.",
               model: Optional[str] = None, max_tokens: int = 1024) -> str:
        return self._run(lambda b: b.vision(prompt, image_b64, mime, system, model, max_tokens))

    def vision_from_file(self, prompt: str, image_path: str,
                         system: str = "Analyze the image and describe what you see clearly and concisely.",
                         model: Optional[str] = None, max_tokens: int = 1024) -> str:
        path = Path(image_path)
        mime = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
                ".webp": "image/webp", ".gif": "image/gif"}.get(path.suffix.lower(), "image/png")
        image_b64 = base64.b64encode(path.read_bytes()).decode("utf-8")
        return self.vision(prompt, image_b64, mime, system, model, max_tokens)

    def multi_turn(self, messages: list[dict], model: Optional[str] = None,
                   max_tokens: int = DEFAULT_MAX_TOKENS, temperature: float = DEFAULT_TEMPERATURE) -> str:
        return self._run(lambda b: b.multi_turn(messages, model, max_tokens, temperature))

    def available_models(self) -> dict:
        return {"providers": [b.name for b in self._order()], "gemini_model": _setting("llm.gemini_model", ""),
                "text_models": TEXT_MODELS, "vision_models": VISION_MODELS,
                "rate_limited": list(_rate_limited.keys())}


# kept for code that imported the old class name
OpenRouterClient = LLMClient
client = LLMClient()


if __name__ == "__main__":
    print("=" * 55)
    print("  J.A.R.V.I.S — helper AI self-test")
    print("=" * 55)
    for title, fn in [
        ("chat", lambda: client.chat("Introduce yourself in one sentence.")),
        ("json", lambda: client.chat_json('List 3 programming languages. Format: {"languages": ["a", "b", "c"]}')),
        ("multi-turn", lambda: client.multi_turn([
            {"role": "system", "content": "You are a helpful assistant. Be brief."},
            {"role": "user", "content": "My name is Tony."},
            {"role": "assistant", "content": "Hello Tony, how can I help you?"},
            {"role": "user", "content": "What is my name?"}])),
    ]:
        try:
            print(f"[{title}] {fn()}  — via {client.last_provider}  PASS")
        except Exception as e:
            print(f"[{title}] FAIL — {e}")
