"""
Clap detector — finds sharp, broadband, short transients in a mono int16 stream
and fires a callback when the user claps N times in a row (default: double clap).

Pure numpy, ~0.1 ms of CPU per 32 ms audio block, so it can run inside the
microphone callback at all times (even while JARVIS is asleep).

What separates a clap from speech / bumps / music:
  1. Loudness   — well above the adaptive noise floor AND above an absolute peak.
  2. Attack     — energy jumps within ~10 ms (speech rises much more slowly).
  3. Shortness  — energy decays to < 35 % within ~90 ms (vowels sustain).
  4. Brightness — a real share of energy above 2 kHz (desk thumps are low-pitched).
"""
from __future__ import annotations

import time
from collections import deque
from typing import Callable

import numpy as np


class ClapDetector:
    FRAME_MS = 10

    def __init__(
        self,
        sample_rate: int = 16000,
        sensitivity: float = 0.55,
        claps_needed: int = 2,
        on_claps: Callable[[int], None] | None = None,
        on_single_clap: Callable[[float], None] | None = None,
    ):
        self.sr          = sample_rate
        self.frame       = int(sample_rate * self.FRAME_MS / 1000)   # 160 samples
        self.claps_needed = max(1, int(claps_needed))
        self.on_claps    = on_claps
        self.on_single_clap = on_single_clap
        self.enabled     = True
        self.suppressed_until = 0.0     # ignore input until this time (e.g. while JARVIS speaks)

        # timing rules
        self.min_gap    = 0.12   # s between claps in a sequence
        self.max_gap    = 0.85
        self.cooldown   = 1.6    # s after a trigger
        self.decay_win  = 9      # frames (~90 ms) to judge decay
        self.max_loud   = 5      # frames allowed above 35 % of peak within that window

        self._buf       = np.zeros(0, dtype=np.float32)
        self._floor     = 0.004  # running noise floor (RMS, full scale = 1.0)
        self._prev_rms  = 0.0
        self._cand: dict | None = None
        self._claps: deque[float] = deque(maxlen=8)
        self._last_trigger = -1e9
        self._t_audio   = 0.0    # audio clock in seconds (robust against callback jitter)
        self.set_sensitivity(sensitivity)

    # ── configuration ────────────────────────────────────────────────────────
    def set_sensitivity(self, s: float):
        s = float(min(1.0, max(0.0, s)))
        self.sensitivity = s
        self.ratio    = 16.0 - 11.0 * s     # loudness vs noise floor   (16x … 5x)
        self.abs_peak = 0.45 - 0.37 * s     # absolute peak             (0.45 … 0.08)
        self.hf_min   = 0.22 - 0.10 * s     # share of energy > 2 kHz   (0.22 … 0.12)

    def suppress(self, seconds: float):
        self.suppressed_until = max(self.suppressed_until, time.monotonic() + seconds)

    @property
    def noise_floor(self) -> float:
        return self._floor

    # ── streaming entry point ────────────────────────────────────────────────
    def process(self, pcm: np.ndarray | bytes) -> None:
        if not self.enabled:
            return
        if isinstance(pcm, (bytes, bytearray, memoryview)):
            pcm = np.frombuffer(pcm, dtype=np.int16)
        x = pcm.astype(np.float32).reshape(-1) / 32768.0
        self._buf = np.concatenate([self._buf, x]) if self._buf.size else x
        n = self._buf.size // self.frame
        if n == 0:
            return
        frames = self._buf[: n * self.frame].reshape(n, self.frame)
        self._buf = self._buf[n * self.frame:]
        for f in frames:
            self._frame(f)

    # ── per-frame state machine ──────────────────────────────────────────────
    def _frame(self, f: np.ndarray):
        self._t_audio += self.FRAME_MS / 1000.0
        rms  = float(np.sqrt(np.mean(f * f)) + 1e-9)
        peak = float(np.max(np.abs(f)))

        if self._cand is not None:
            c = self._cand
            c["n"] += 1
            if rms > 0.35 * c["rms"]:
                c["loud"] += 1
            c["peak"] = max(c["peak"], peak)
            if rms > c["rms"]:
                c["rms"] = rms
            if c["n"] >= self.decay_win:
                self._cand = None
                if c["loud"] <= self.max_loud:
                    self._accept(c)
        else:
            sharp_attack = rms > 3.0 * max(self._prev_rms, self._floor)
            loud = rms > self.ratio * self._floor and peak > self.abs_peak
            if loud and sharp_attack and time.monotonic() >= self.suppressed_until:
                if self._brightness(f) >= self.hf_min:
                    self._cand = {"t": self._t_audio, "rms": rms, "peak": peak, "n": 0, "loud": 0}

        # adapt the noise floor only on "quiet-ish" frames so claps don't inflate it
        if self._cand is None and rms < self._floor * 4.0:
            self._floor = 0.97 * self._floor + 0.03 * rms
        elif self._cand is None:
            self._floor = 0.999 * self._floor + 0.001 * rms   # slow creep up for loud rooms
        self._floor = min(max(self._floor, 0.0006), 0.2)
        self._prev_rms = rms

    def _brightness(self, f: np.ndarray) -> float:
        spec = np.abs(np.fft.rfft(f * np.hanning(f.size))) ** 2
        freqs = np.fft.rfftfreq(f.size, 1.0 / self.sr)
        tot = float(spec.sum()) + 1e-12
        return float(spec[freqs >= 2000].sum()) / tot

    def _accept(self, c: dict):
        t = c["t"]
        if t - self._last_trigger < self.cooldown:
            return
        if self._claps and (t - self._claps[-1]) < self.min_gap:
            return
        if self._claps and (t - self._claps[-1]) > self.max_gap:
            self._claps.clear()
        self._claps.append(t)
        if self.on_single_clap:
            try:
                self.on_single_clap(c["peak"])
            except Exception:
                pass
        if len(self._claps) >= self.claps_needed:
            count = len(self._claps)
            self._claps.clear()
            self._last_trigger = t
            if self.on_claps:
                try:
                    self.on_claps(count)
                except Exception as e:
                    print(f"[Clap] callback error: {e}")
