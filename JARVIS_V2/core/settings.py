"""
Persistent user settings for JARVIS Mark XL  (config/settings.json).

Kept separate from api_keys.json so keys are never rewritten by the UI.
Thread-safe; every module reads the same live copy.
"""
from __future__ import annotations

import copy
import json
import sys
import threading
from pathlib import Path


def _base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).parent
    return Path(__file__).resolve().parent.parent


BASE_DIR      = _base_dir()
CONFIG_DIR    = BASE_DIR / "config"
SETTINGS_PATH = CONFIG_DIR / "settings.json"
API_FILE      = CONFIG_DIR / "api_keys.json"
MODELS_DIR    = CONFIG_DIR / "models"

# Every gesture can be mapped to one of these actions (see core/gesture_engine.py)
GESTURE_ACTIONS = [
    "none", "wake_or_unmute", "wake", "sleep", "mute", "unmute", "toggle_mute",
    "toggle_air_mouse", "stop_speaking", "look_at_screen",
    "play_pause", "next_track", "prev_track", "volume_up", "volume_down",
    "toggle_fullscreen",
    # holographic (visual-only) actions — handled entirely by the 3D interface
    "cycle_panel", "open_portal", "toggle_workspace",
    # v2.7
    "take_screenshot", "spawn_hologram", "call_report",
]
SCHEMA = 5

DEFAULTS: dict = {
    "schema": SCHEMA,
    "voice": "Charon",
    "start_in_standby": False,        # launch straight into sleep mode
    "hide_window_on_sleep": True,     # tuck into the system tray while asleep
    "greet_on_wake": True,
    "ipc_port": 47391,                # single-instance / clap-launcher port
    "owner_name": "",                 # used in SMS/e-mail/call sign-offs ("JARVIS here, answering for Tony")

    "clap": {
        "enabled": True,
        "sensitivity": 0.55,          # 0 = needs a very loud clap, 1 = hair-trigger
        "claps_to_wake": 2,
        "double_clap_sleeps": False,  # double clap while awake -> sleep
    },

    # v2.7 — say "Jarvis" to wake the assistant, even hidden in the tray
    "wake_word": {
        "enabled": True,
        "sensitivity": 0.5,           # 0 = only a clear "hey jarvis", 1 = hair-trigger
        "words": ["jarvis", "hey jarvis"],
        "cooldown": 2.5,              # seconds between accepted wakes
        "active_in_standby": True,    # listen while the window is hidden
        "also_while_awake": False,    # fire even while the window is open (Gemini already hears you)
    },

    "gestures": {
        "enabled": True,
        "camera_consent": False,      # webcam only starts after the user explicitly allows it
        "engine": "auto",             # auto | process | builtin — how hand tracking runs (auto falls back by itself)
        "camera_index": None,         # None = auto (re-uses screen_processor's index)
        "show_preview": True,
        "active_in_standby": False,   # keep the camera on while asleep (open palm wakes)
        "hold_seconds": 0.7,
        "air_mouse_speed": 1.5,
        # Hold-gestures (~0.7 s still). Open palm / fist / point / pinch / push / circle are also
        # used *continuously* by the holographic effects, so they are kept free of system actions.
        "mapping": {
            "open_palm":   "wake_or_unmute",
            "fist":        "none",
            "thumbs_up":   "play_pause",
            "thumbs_down": "stop_speaking",
            "peace":       "cycle_panel",
            "three":       "toggle_air_mouse",
            "rock":        "look_at_screen",
            "point":       "none",
            "swipe_left":  "prev_track",
            "swipe_right": "next_track",
            "swipe_up":    "volume_up",
            "swipe_down":  "volume_down",
            # v2.7 — new hands
            "four":        "open_portal",
            "ok":          "toggle_workspace",
            "love":        "spawn_hologram",
            "call_me":     "call_report",
        },
    },

    # v2.7 — autonomous phone answering (see phone_agent.py + .env for the Twilio keys)
    "phone": {
        "enabled": False,
        "port": 8577,
        "owner_notify": True,         # SMS you a summary after every answered call
        "max_turns": 8,
        "greeting": "",               # custom greeting; empty = JARVIS default
        "tunnel": "auto",             # auto | cloudflared | ngrok | off
    },

    "holo": {
        "enabled": True,              # master switch for all holographic effects
        "orb": True, "shield": True, "blast": True, "panel": True, "wireframe": True,
        "portal": True, "objects": True, "laser": True,
        "particle_density": 1.0,      # 0.25 … 1.5
        "glow": 1.0,                  # 0.3 … 1.6
        "speed": 1.0,                 # 0.5 … 1.5
        "quality": "ultra",           # ultra = Best (the full v2.2 look) | auto | high | medium | low
        "auto_protect": False,        # True = JARVIS may lower graphics by itself (low memory, GPU resets, low fps)
        "sensitivity": 0.5,           # 0 = very deliberate gestures needed, 1 = easy
        "reduced_motion": False,
        "blast_cooldown": 1.6,        # seconds
        "panel_offset": 1.0,          # how far above the palm the control panel floats
    },
    # helper AI for side tasks (memory, YouTube, flights, desktop code, reading the screen) — see or_client.py
    "llm": {
        "provider": "auto",           # auto (Gemini first, OpenRouter backup) | gemini | openrouter
        "gemini_model": "gemini-2.5-flash-lite",
    },
    "graphics": {
        "safe_mode": False,           # turned on automatically after 2 graphics-card resets; applies at next start
        "chromium_flags": "",         # advanced: override the QtWebEngine/Chromium flags completely
    },
    "ui": {
        "theme": "nebula",            # nebula | classic | ironman | emerald | violet  (⚙ CONFIG → Colour theme)
    },
    # In-app web research. API keys are NOT stored here — they come from environment variables
    # (TAVILY_API_KEY / BRAVE_SEARCH_API_KEY) or a .env file next to main.py.
    "research": {
        "provider": "auto",           # auto | tavily | brave | duckduckgo
        "model": "gemini-2.5-flash",  # model used for planning + the cited analysis
        "limits": {
            "max_queries": 4,         # search queries per job
            "results_per_query": 6,
            "max_pages": 6,           # pages read in full per job (quick depth reads 3)
            "max_seconds": 90,        # hard time budget per job
            "page_timeout": 12,       # per-page fetch timeout (s)
            "max_page_chars": 7000,   # text kept per page
            "max_context_chars": 36000,
            "max_output_tokens": 3500,
            "respect_robots": True,
            "searches_per_minute": 30,
        },
    },
}


def _deep_merge(base: dict, override: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


class _Settings:
    def __init__(self):
        self._lock = threading.RLock()
        self._data = self._load()
        self._listeners: list = []

    def _load(self) -> dict:
        try:
            if SETTINGS_PATH.exists():
                raw = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
                return _deep_merge(DEFAULTS, self._migrate(raw))
        except Exception as e:
            print(f"[Settings] ⚠️ could not read settings.json ({e}) — using defaults")
        return copy.deepcopy(DEFAULTS)

    @staticmethod
    def _migrate(raw: dict) -> dict:
        """Schema 1 → 2: free fist / peace for the holographic gestures, move air mouse to 'three'."""
        if int(raw.get("schema", 1)) < 2:
            m = raw.setdefault("gestures", {}).setdefault("mapping", {})
            if m.get("fist") == "mute":
                m["fist"] = "none"
            if m.get("peace") == "toggle_air_mouse":
                m["peace"] = "cycle_panel"
            m.setdefault("three", "toggle_air_mouse")
            raw["schema"] = 2
        if int(raw.get("schema", 2)) < 3:
            # v2.2: the new holographic "Plasma Nebula" look replaces the previous default theme
            ui = raw.setdefault("ui", {})
            if ui.get("theme") in (None, "ironman"):
                ui["theme"] = "nebula"
            raw["schema"] = 3
        if int(raw.get("schema", 3)) < 4:
            # v2.6: back to the full previous look by default — nothing lowers it automatically
            raw.setdefault("holo", {})["quality"] = "ultra"
            raw["holo"]["auto_protect"] = False
            raw.setdefault("graphics", {})["safe_mode"] = False
            raw["schema"] = 4
        return raw

    def save(self):
        with self._lock:
            CONFIG_DIR.mkdir(parents=True, exist_ok=True)
            SETTINGS_PATH.write_text(json.dumps(self._data, indent=2), encoding="utf-8")

    def all(self) -> dict:
        with self._lock:
            return copy.deepcopy(self._data)

    def get(self, dotted: str, default=None):
        with self._lock:
            cur = self._data
            for part in dotted.split("."):
                if not isinstance(cur, dict) or part not in cur:
                    return default
                cur = cur[part]
            return copy.deepcopy(cur)

    def set(self, dotted: str, value, save: bool = True):
        with self._lock:
            parts = dotted.split(".")
            cur = self._data
            for part in parts[:-1]:
                cur = cur.setdefault(part, {})
            cur[parts[-1]] = value
            if save:
                self.save()
        self._notify()

    def update(self, patch: dict, save: bool = True):
        with self._lock:
            self._data = _deep_merge(self._data, patch)
            if save:
                self.save()
        self._notify()

    def on_change(self, cb):
        self._listeners.append(cb)

    def _notify(self):
        snap = self.all()
        for cb in list(self._listeners):
            try:
                cb(snap)
            except Exception as e:
                print(f"[Settings] listener error: {e}")


settings = _Settings()


def api_config() -> dict:
    try:
        return json.loads(API_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}
