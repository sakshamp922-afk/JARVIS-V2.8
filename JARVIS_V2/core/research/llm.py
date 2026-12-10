"""Thin wrapper around the configured Gemini model (google.genai) for planning and analysis."""
from __future__ import annotations

import json
import sys
from pathlib import Path


def _base() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).parent
    return Path(__file__).resolve().parent.parent.parent


class GeminiLLM:
    def __init__(self, model: str = "gemini-2.5-flash", timeout_s: int = 90):
        self.model = model
        self.timeout_ms = timeout_s * 1000
        self._client = None

    def _c(self):
        if self._client is None:
            from core.model_fallback import install
            install()
            from google import genai
            from google.genai import types
            key = json.loads((_base() / "config" / "api_keys.json").read_text(encoding="utf-8"))["gemini_api_key"]
            self._client = genai.Client(api_key=key, http_options=types.HttpOptions(timeout=self.timeout_ms))
        return self._client

    def generate(self, system: str, prompt: str, max_tokens: int = 3000, json_mode: bool = False, temperature: float = 0.3) -> str:
        from google.genai import types
        cfg = types.GenerateContentConfig(system_instruction=system, max_output_tokens=max_tokens, temperature=temperature,
                                          response_mime_type="application/json" if json_mode else None)
        try:   # keep "thinking" small so the token budget goes to the answer
            cfg.thinking_config = types.ThinkingConfig(thinking_budget=512)
        except Exception:
            pass
        resp = self._c().models.generate_content(model=self.model, contents=prompt, config=cfg)
        text = getattr(resp, "text", None)
        if not text:
            raise RuntimeError("the model returned no text")
        return text
