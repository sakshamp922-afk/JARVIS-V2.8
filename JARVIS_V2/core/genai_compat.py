"""
Drop-in replacement for the parts of the old `google.generativeai` SDK that
JARVIS's action modules use, implemented on the current `google.genai` SDK.

Why: `google.generativeai` is deprecated and pulls in grpcio, whose compiled
DLL (cygrpc) is blocked by Windows Smart App Control / Application Control on
many PCs ("DLL load failed while importing cygrpc"). `google.genai` talks
plain HTTPS and needs no such DLL.

Usage stays identical:
    from core import genai_compat as genai
    genai.configure(api_key=KEY)
    model = genai.GenerativeModel("gemini-2.5-flash", system_instruction="…")
    text  = model.generate_content(["describe", pil_image]).text
"""
from __future__ import annotations

import threading

from google import genai as _genai
from google.genai import types as _types

from core.model_fallback import install as _install_model_fallback

_install_model_fallback()          # retired model names are upgraded automatically

# models that have been retired → closest current equivalent
_MODEL_ALIASES = {
    "gemini-2.0-flash": "gemini-2.5-flash",
    "gemini-2.0-flash-lite": "gemini-2.5-flash-lite",
    "gemini-1.5-flash": "gemini-2.5-flash",
    "gemini-1.5-pro": "gemini-2.5-pro",
}
_GEN_KEYS = ("temperature", "top_p", "top_k", "max_output_tokens", "candidate_count",
             "stop_sequences", "response_mime_type", "response_schema", "seed")

_lock    = threading.Lock()
_api_key: str | None = None
_client  = None


def configure(api_key: str | None = None, **_ignored) -> None:
    global _api_key, _client
    with _lock:
        if api_key and api_key != _api_key:
            _api_key, _client = api_key, None


def _client_get():
    global _client
    with _lock:
        if _client is None:
            _client = _genai.Client(api_key=_api_key) if _api_key else _genai.Client()
        return _client


def _part(x):
    """Convert old-SDK content items to new-SDK ones."""
    if isinstance(x, dict) and "data" in x:
        return _types.Part.from_bytes(data=x["data"], mime_type=x.get("mime_type") or x.get("mimeType"))
    return x          # str and PIL.Image are accepted as-is by google.genai


def _gen_config(gc) -> dict:
    if not gc:
        return {}
    if not isinstance(gc, dict):
        gc = {k: getattr(gc, k) for k in _GEN_KEYS if getattr(gc, k, None) is not None}
    return {k: v for k, v in gc.items() if k in _GEN_KEYS and v is not None}


class _Response:
    def __init__(self, raw):
        self._raw = raw

    @property
    def text(self) -> str:
        t = getattr(self._raw, "text", None)
        if not t:
            reason = ""
            try:
                reason = str(self._raw.candidates[0].finish_reason)
            except Exception:
                pass
            raise ValueError(f"Gemini returned no text {('(' + reason + ')') if reason else ''}".strip())
        return t

    def __getattr__(self, name):
        return getattr(self._raw, name)


class GenerativeModel:
    def __init__(self, model_name: str = "gemini-2.5-flash", system_instruction=None,
                 generation_config=None, **_ignored):
        name = str(model_name).replace("models/", "")
        self.model_name         = _MODEL_ALIASES.get(name, name)
        self.system_instruction = system_instruction
        self.generation_config  = generation_config

    def generate_content(self, contents, generation_config=None, **_ignored) -> _Response:
        if isinstance(contents, (list, tuple)):
            contents = [_part(c) for c in contents]
        else:
            contents = _part(contents)
        cfg = _gen_config(generation_config or self.generation_config)
        if self.system_instruction:
            cfg["system_instruction"] = self.system_instruction
        raw = _client_get().models.generate_content(
            model=self.model_name,
            contents=contents,
            config=_types.GenerateContentConfig(**cfg) if cfg else None,
        )
        return _Response(raw)
