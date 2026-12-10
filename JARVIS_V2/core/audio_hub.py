"""
AudioHub — owns the ONE microphone stream for the whole app.

Previously the mic was opened only while a Gemini session was connected, which
made clap-to-wake impossible while asleep and re-opened the device on every
reconnect. Now a single always-on stream fans every block out to subscribers:

    • the clap detector     (always, even in standby)
    • the level meter       (drives the 3D core / waveform)
    • the Gemini sender     (only while awake, un-muted and JARVIS is silent)

The stream restarts itself if the device disappears (headset unplugged, etc.).
"""
from __future__ import annotations

import threading
import time
from typing import Callable

import numpy as np

try:
    import sounddevice as sd
except Exception:            # pragma: no cover - reported at runtime
    sd = None

SAMPLE_RATE = 16000
BLOCK       = 512             # 32 ms — lower latency than the old 64 ms blocks


class AudioHub:
    def __init__(self, sample_rate: int = SAMPLE_RATE, block: int = BLOCK):
        self.sr     = sample_rate
        self.block  = block
        self._subs: list[Callable[[np.ndarray], None]] = []
        self._lock  = threading.Lock()
        self._run   = False
        self._thread: threading.Thread | None = None
        self.level  = 0.0     # smoothed 0..1 mic level
        self.error: str | None = None

    def subscribe(self, fn: Callable[[np.ndarray], None]):
        with self._lock:
            self._subs.append(fn)

    def unsubscribe(self, fn):
        with self._lock:
            if fn in self._subs:
                self._subs.remove(fn)

    def start(self):
        if self._run:
            return
        self._run = True
        self._thread = threading.Thread(target=self._loop, name="AudioHub", daemon=True)
        self._thread.start()

    def stop(self):
        self._run = False

    # ─────────────────────────────────────────────────────────────────────────
    def _callback(self, indata, frames, time_info, status):
        pcm = indata[:, 0].copy() if indata.ndim == 2 else indata.copy()
        rms = float(np.sqrt(np.mean((pcm.astype(np.float32) / 32768.0) ** 2)))
        lvl = min(1.0, rms * 9.0)
        self.level = lvl if lvl > self.level else self.level * 0.82 + lvl * 0.18
        with self._lock:
            subs = list(self._subs)
        for fn in subs:
            try:
                fn(pcm)
            except Exception as e:
                print(f"[AudioHub] subscriber error: {e}")

    def _loop(self):
        if sd is None:
            self.error = "sounddevice is not installed"
            print("[AudioHub] ❌ sounddevice missing — microphone disabled")
            return
        backoff = 1.0
        while self._run:
            try:
                with sd.InputStream(
                    samplerate=self.sr, channels=1, dtype="int16",
                    blocksize=self.block, callback=self._callback,
                ):
                    self.error = None
                    backoff = 1.0
                    print("[AudioHub] 🎤 microphone stream open")
                    while self._run:
                        time.sleep(0.2)
            except Exception as e:
                self.error = str(e)
                print(f"[AudioHub] ⚠️ mic error: {e} — retrying in {backoff:.0f}s")
                time.sleep(backoff)
                backoff = min(backoff * 2, 10.0)
