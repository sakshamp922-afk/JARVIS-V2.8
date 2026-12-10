"""
core/wake_word.py — say "Jarvis" (or "Hey Jarvis") to wake JARVIS from standby.

Works OFFLINE on the always-on microphone (core/audio_hub), even while the
window is hidden — the same path clap-to-wake uses, but by voice.

Engine (in order):
  1. openwakeword  →  pip install openwakeword
     Uses the bundled "hey_jarvis" model plus optional custom models you drop
     into config/models/ (*.onnx / *.tflite — e.g. a "jarvis" trigger trained
     at https://my.openwakeword.org). Runs on numpy + onnxruntime only.
  2. If the library is missing, wake word simply stays unavailable and the app
     falls back to double-clap wake; nothing else breaks.

    python -m core.wake_word            test mode: shows live scores from your mic
    python -m core.wake_word 0.3        same, with a custom sensitivity (0..1)
"""
from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Callable

import numpy as np

BASE_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = BASE_DIR / "config" / "models"

# openwakeword processes 16 kHz mono in 128-sample (8 ms) frames
FRAME = 128
RATE = 16000

# score above which we call it a hit; scaled by the user's sensitivity (0..1)
_BASE_THRESHOLD = 0.44


class WakeWordDetector:
    """Feed it mic blocks from AudioHub; it fires on_wake(word, score)."""

    def __init__(self,
                 on_wake: Callable[[str, float], None],
                 sensitivity: float = 0.5,
                 words: list[str] | None = None,
                 cooldown: float = 2.5,
                 sample_rate: int = RATE):
        self.on_wake     = on_wake
        self.sensitivity = float(np.clip(sensitivity, 0.0, 1.0))
        self.words       = [w.strip().lower() for w in (words or ["jarvis", "hey jarvis"]) if w.strip()]
        self.cooldown    = float(cooldown)
        self.enabled     = True

        self._sr         = sample_rate
        self._buf        = np.zeros(0, dtype=np.int16)
        self._last_fire  = 0.0
        self._lock       = threading.Lock()
        self._model      = None
        self._load_err   = None
        self._tried      = False
        self.last_score  = 0.0
        self.status      = "idle"          # idle | listening | unavailable

    # ── availability ─────────────────────────────────────────────────────────
    @property
    def available(self) -> bool:
        if not self._tried:
            self._load()
        return self._model is not None

    def _load(self):
        self._tried = True
        try:
            from openwakeword.model import Model
        except Exception as e:                    # library not installed
            self._load_err = f"openwakeword not installed ({type(e).__name__}) — pip install openwakeword"
            self.status = "unavailable"
            print(f"[WakeWord] ⚠️ {self._load_err}; clap wake still works.")
            return

        # bundled jarvis model + any custom models the user dropped in config/models
        names: list[str] = []
        try:
            from openwakeword.utils import get_model_names
            available_names = set(get_model_names())
            for cand in ("hey_jarvis_v0.2", "hey_jarvis_v0.1", "hey_jarvis"):
                if cand in available_names:
                    names = [cand]
                    break
        except Exception:
            names = ["hey_jarvis"]

        paths: dict[str, str] = {}
        custom: list[Path] = []
        if MODELS_DIR.exists():
            custom = sorted(MODELS_DIR.glob("*.onnx")) + sorted(MODELS_DIR.glob("*.tflite"))
        try:
            if names:
                self._model = Model(wakeword_models=names)
            else:
                self._model = Model()                      # defaults
            for p in custom:
                # malformed names are fine: openwakeword keys by stem
                try:
                    self._model.set_model(p, p.stem)
                    print(f"[WakeWord] ➕ custom model: {p.name}")
                except Exception as e:
                    print(f"[WakeWord] ⚠️ custom model {p.name}: {e}")
        except Exception as e:
            self._load_err = str(e)
            self._model = None
            self.status = "unavailable"
            print(f"[WakeWord] ❌ could not start ({e}) — falling back to clap wake.")
            return
        self.status = "listening"
        print(f"[WakeWord] ✅ online — say \"{'\" or \"'.join(self.words)}\" …")

    # ── public control ───────────────────────────────────────────────────────
    def set_sensitivity(self, v: float):
        self.sensitivity = float(np.clip(v, 0.0, 1.0))

    def reset(self):
        with self._lock:
            self._buf = np.zeros(0, dtype=np.int16)
            if self._model is not None:
                try:
                    self._model.reset()
                except Exception:
                    pass

    # ── the audio path (called from the mic thread, must be fast) ────────────
    def process(self, pcm: np.ndarray):
        if not self.enabled:
            return
        model = self._model
        if model is None:
            if self._tried:
                return
            return
        if self._sr != RATE and pcm.size:
            # resample (linear) — rare; most devices are 16 kHz already
            n = int(pcm.size * RATE / self._sr)
            x_old = np.linspace(0, pcm.size - 1, pcm.size)
            x_new = np.linspace(0, pcm.size - 1, n)
            pcm = np.interp(x_new, x_old, pcm.astype(np.float32)).astype(np.int16)

        with self._lock:
            self._buf = np.concatenate((self._buf, pcm))
            n = (self._buf.size // FRAME) * FRAME
            frames, self._buf = self._buf[:n], self._buf[n:]
        if frames.size == 0:
            return

        threshold = _BASE_THRESHOLD * (1.4 - self.sensitivity)   # sens 0 → 0.62, 0.5 → 0.44, 1 → 0.18
        try:
            for i in range(0, len(frames), FRAME):
                chunk = frames[i:i + FRAME]
                if chunk.size < FRAME:
                    break
                model.predict(chunk)
                best_word, best_score = "", 0.0
                for name, score in (model.scores or {}).items():
                    s = float(np.mean(score[-1:]) if hasattr(score, "__len__") and not isinstance(score, float) else score)
                    if s > best_score:
                        best_word, best_score = name.split("_v")[0], s
                self.last_score = best_score
                if best_score >= threshold and time.monotonic() - self._last_fire > self.cooldown:
                    self._last_fire = time.monotonic()
                    try:
                        model.reset()
                    except Exception:
                        pass
                    self.on_wake(self.words[0] if self.words else "jarvis", best_score)
                    return
        except Exception as e:
            print(f"[WakeWord] ⚠️ predict failed: {e}")
            self.enabled = False
            self.status = "unavailable"

    def start(self):
        """Warm the model on the caller's thread (loading onnx takes a second)."""
        if not self._tried:
            threading.Thread(target=self._load, name="WakeWordLoad", daemon=True).start()


# ── test mode:  python -m core.wake_word ─────────────────────────────────────
def _test():
    import sys
    sens = float(sys.argv[1]) if len(sys.argv) > 1 else 0.5
    try:
        import sounddevice as sd
    except Exception:
        print("sounddevice required for the test"); return
    det = WakeWordDetector(on_wake=lambda w, s: print(f"  🔔 WAKE!  {w}  score={s:.2f}"),
                           sensitivity=sens)
    det.enabled = True
    det._load()
    if not det.available:
        print(f"❌ {det._load_err}")
        return
    print(f"Testing wake word (sensitivity {sens:.2f}). Say \"jarvis\"… Ctrl+C to stop.")

    def cb(indata, frames, t, status):
        det.process(indata[:, 0].copy() if indata.ndim == 2 else indata.copy())

    with sd.InputStream(samplerate=RATE, channels=1, dtype="int16", blocksize=512, callback=cb):
        while True:
            time.sleep(0.2)
            bar = "▇" * int(det.last_score * 24)
            print(f"\r  score {det.last_score:.3f} {bar:<24}", end="", flush=True)


if __name__ == "__main__":
    _test()
