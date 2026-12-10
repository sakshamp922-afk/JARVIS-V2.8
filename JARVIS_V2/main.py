"""
J.A.R.V.I.S — MARK XL
Real-time Gemini Live voice assistant with a holographic 3D interface,
double-clap wake-up and hand-gesture control.

    python main.py             start normally
    python main.py --standby   start hidden, wait for a double clap
    python main.py --wake      start awake and greet (used by the clap launcher)
"""
import asyncio
import json
import re
import sys
import threading
import time
import traceback
from pathlib import Path

import numpy as np
import sounddevice as sd
from google import genai
from google.genai import types

from core.settings import settings
from core.instance import InstanceServer, is_running, send_command
from core.tools import TOOL_DECLARATIONS
from core.envfile import load_env
from core.model_fallback import install as install_model_fallback
install_model_fallback()          # Gemini models retired by Google are replaced automatically
from core.router import classify, guard_tool_call

from memory.memory_manager import (
    load_memory, update_memory, format_memory_for_prompt,
    should_extract_memory, extract_memory
)

# ── action modules: each loads independently, so one broken/blocked package
#    (e.g. a DLL stopped by Windows Smart App Control) only disables that tool
import importlib

_TOOL_IMPORT_ERRORS: dict[str, str] = {}


def _load_action(module: str, func: str):
    try:
        return getattr(importlib.import_module(f"actions.{module}"), func)
    except Exception as e:
        err = f"{type(e).__name__}: {e}"
        _TOOL_IMPORT_ERRORS[module] = err
        print(f"[Tools] ⚠️ {module} disabled — {err}")

        def _unavailable(*_a, **_k):
            return f"The {module.replace('_', ' ')} tool is unavailable on this PC ({err[:120]})."
        return _unavailable


file_processor    = _load_action("file_processor", "file_processor")
flight_finder     = _load_action("flight_finder", "flight_finder")
open_app          = _load_action("open_app", "open_app")
weather_action    = _load_action("weather_report", "weather_action")
send_message      = _load_action("send_message", "send_message")
reminder          = _load_action("reminder", "reminder")
computer_settings = _load_action("computer_settings", "computer_settings")
screen_process    = _load_action("screen_processor", "screen_process")
youtube_video     = _load_action("youtube_video", "youtube_video")
desktop_control   = _load_action("desktop", "desktop_control")
browser_control   = _load_action("browser_control", "browser_control")
file_controller   = _load_action("file_controller", "file_controller")
code_helper       = _load_action("code_helper", "code_helper")
dev_agent         = _load_action("dev_agent", "dev_agent")
web_search_action = _load_action("web_search", "web_search")
computer_control  = _load_action("computer_control", "computer_control")
game_updater      = _load_action("game_updater", "game_updater")
send_email        = _load_action("send_email", "send_email")
save_contact      = _load_action("contacts_actions", "save_contact")
make_3d_model     = _load_action("model_maker", "make_3d_model")
email_inbox       = _load_action("email_inbox", "email_inbox")
list_contacts     = _load_action("contacts_actions", "list_contacts")


def _holo_subject_kind(action_args: dict) -> str:
    """show_hologram → holo_action string the 3D interface understands."""
    subject = str(action_args.get("subject", "")).strip() or "surprise"
    detail  = str(action_args.get("detail", "")).strip()
    colour  = str(action_args.get("colour", "")).strip()
    label   = subject + (f" — {detail}" if detail else "")
    label   = label.replace("\n", " ").replace("|", "/")[:70]
    colour  = colour.replace("\n", " ").replace("|", "/")[:16]
    return f"spawn:auto|{label}|{colour}"

def get_base_dir():
    if getattr(sys, "frozen", False):
        return Path(sys.executable).parent
    return Path(__file__).resolve().parent


BASE_DIR            = get_base_dir()
API_CONFIG_PATH     = BASE_DIR / "config" / "api_keys.json"
PROMPT_PATH         = BASE_DIR / "core" / "prompt.txt"
LIVE_MODEL          = "models/gemini-2.5-flash-native-audio-preview-12-2025"
CHANNELS            = 1
SEND_SAMPLE_RATE    = 16000
RECEIVE_SAMPLE_RATE = 24000
CHUNK_SIZE          = 1024


def _get_api_key() -> str:
    with open(API_CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)["gemini_api_key"]


def _load_system_prompt() -> str:
    try:
        return PROMPT_PATH.read_text(encoding="utf-8")
    except Exception:
        return (
            "You are JARVIS, Tony Stark's AI assistant. "
            "Be concise, direct, and always use the provided tools to complete tasks. "
            "Never simulate or guess results — always call the appropriate tool."
        )


_last_memory_input = ""


def _update_memory_async(user_text: str, jarvis_text: str) -> None:
    global _last_memory_input
    user_text   = (user_text or "").strip()
    jarvis_text = (jarvis_text or "").strip()
    if len(user_text) < 5 or user_text == _last_memory_input:
        return
    _last_memory_input = user_text
    try:
        api_key = _get_api_key()
        if not should_extract_memory(user_text, jarvis_text, api_key):
            return
        data = extract_memory(user_text, jarvis_text, api_key)
        if data:
            update_memory(data)
            print(f"[Memory] ✅ {list(data.keys())}")
    except Exception as e:
        if "429" not in str(e):
            print(f"[Memory] ⚠️ {e}")


try:                                   # Python 3.10 has no BaseExceptionGroup (3.11+); without this
    BaseExceptionGroup                 # every session error crashed with NameError instead of reconnecting
except NameError:                      # pragma: no cover
    class BaseExceptionGroup(BaseException):   # noqa: N818 - never raised, only used in isinstance()
        exceptions: tuple = ()


class _Reconnect(Exception):
    """Raised inside the session TaskGroup to cleanly drop / refresh the Live session."""


def _has(exc: BaseException, kind) -> bool:
    if isinstance(exc, kind):
        return True
    if isinstance(exc, BaseExceptionGroup):
        return any(_has(e, kind) for e in exc.exceptions)
    return False


def _leaves(exc: BaseException) -> list:
    """The real errors inside (nested) exception groups — 'unhandled errors in a TaskGroup' tells the user nothing."""
    if isinstance(exc, BaseExceptionGroup):
        out = []
        for e in exc.exceptions:
            out += _leaves(e)
        return out
    return [exc]


def _explain_link_error(exc: BaseException) -> str:
    leaves = [e for e in _leaves(exc) if not isinstance(e, (_Reconnect, asyncio.CancelledError))] or [exc]
    e = leaves[0]
    raw = f"{type(e).__name__}: {e}".strip()
    low = raw.lower()
    if "api key" in low or "api_key_invalid" in low or " 401" in low or "permission" in low:
        hint = "Gemini rejected the API key — re-enter it (⚙ CONFIG → API keys)"
    elif "429" in low or "resource_exhausted" in low or "quota" in low or "rate limit" in low:
        hint = "Gemini quota / rate limit reached (free-tier Live usage may be used up for now)"
    elif "1011" in low or "internal error" in low or "service is currently unavailable" in low or "503" in low:
        hint = "Gemini server hiccup"
    elif "1008" in low or "1007" in low or "invalid" in low or "not supported" in low or "not found" in low:
        hint = "Gemini refused the session settings"
    elif any(k in low for k in ("getaddrinfo", "connection", "timed out", "timeout", "keepalive", "ssl", "network", "closed")):
        hint = "network connection to Gemini dropped"
    else:
        hint = "unexpected error"
    return f"{hint} ({raw[:150]})"


_MEDIA_KEYS = {
    "play_pause": ("playpause", 1), "next_track": ("nexttrack", 1), "prev_track": ("prevtrack", 1),
    "volume_up": ("volumeup", 5), "volume_down": ("volumedown", 5),
}
_HOLO_ACTIONS = {"cycle_panel", "open_portal", "toggle_workspace"}
_GESTURE_ICON = {
    "open_palm": "✋", "fist": "✊", "thumbs_up": "👍", "thumbs_down": "👎", "peace": "✌", "rock": "🤘",
    "point": "☝", "three": "🤟", "swipe_left": "⇠", "swipe_right": "⇢", "swipe_up": "⇡", "swipe_down": "⇣",
    "four": "🖐", "ok": "👌", "love": "🫰", "call_me": "🤙",
}


# ═════════════════════════════════════════════════════════════════════════════
class JarvisLive:

    def __init__(self, ui):
        self.ui             = ui
        self.session        = None
        self.audio_in_queue = None
        self.out_queue      = None
        self._loop          = None
        self._is_speaking   = False
        self._speaking_lock = threading.Lock()
        self._turn_done     = True
        self._discard_audio = False
        self._flush_playback = False        # set when the user interrupts: drop audio buffered for playback
        self._last_chunk_t  = 0.0
        self._out_level     = 0.0
        self._resume_handle = None
        self._awake         = bool(getattr(ui, "awake", True))
        self._awake_evt     = None
        self._reconnect_evt = None
        self._pending_text: list[str] = []
        self._greet_reason  = "launcher" if "--wake" in sys.argv else None
        self._sleep_after_turn = False
        self._voice         = settings.get("voice", "Charon")
        self._user_text     = ""                     # what the user actually said/typed this turn (for routing)

        # ── in-app research engine ──────────────────────────────────────────
        import core.research as research_pkg
        from core.research.service import ResearchService
        self.research = ResearchService(ui, BASE_DIR, settings, brief=self._brief)
        self.research.restore_state = self._restore_state
        research_pkg.SERVICE = self.research

        self.ui.on_text_command = self._on_text_command
        if hasattr(ui, "on_ui_action"):
            ui.on_ui_action = self._on_ui_action

        # ── always-on microphone + clap detector ────────────────────────────
        from core.audio_hub import AudioHub
        from core.clap_detector import ClapDetector
        self.hub  = AudioHub(SEND_SAMPLE_RATE)
        self.clap = ClapDetector(
            SEND_SAMPLE_RATE,
            sensitivity=settings.get("clap.sensitivity", 0.55),
            claps_needed=settings.get("clap.claps_to_wake", 2),
            on_claps=self._on_claps,
            on_single_clap=lambda peak: self.ui.notify("clap_single", {}),
        )
        self.clap.enabled = bool(settings.get("clap.enabled", True))
        self.hub.subscribe(self._on_mic)
        self.hub.start()

        # ── voice wake word: say "Jarvis" ────────────────────────────────────
        self.wakeword = None
        try:
            from core.wake_word import WakeWordDetector
            self.wakeword = WakeWordDetector(
                on_wake=self._on_wakeword,
                sensitivity=settings.get("wake_word.sensitivity", 0.5),
                words=settings.get("wake_word.words", ["jarvis", "hey jarvis"]),
                cooldown=settings.get("wake_word.cooldown", 2.5),
            )
            self.wakeword.enabled = bool(settings.get("wake_word.enabled", True))
            self.wakeword.start()
            self.hub.subscribe(self._on_wake_audio)
        except Exception as e:
            print(f"[WakeWord] ⚠️ disabled: {e}")

        # ── autonomous phone agent (Twilio) — only when configured ──────────
        self.phone = None
        try:
            if bool(settings.get("phone.enabled", False)):
                import phone_agent
                if phone_agent.configured():
                    self.phone = phone_agent.start_server(port=int(settings.get("phone.port", 8577)))
                    print(f"[Phone] 📞 call agent listening on port {getattr(self.phone, 'port', '?')}")
                else:
                    print("[Phone] ⚠️ phone.enabled but Twilio keys missing in .env — calls disabled.")
        except Exception as e:
            print(f"[Phone] ⚠️ disabled: {e}")

        # ── v2.8 background helpers (each one is off until the user turns it on) ─
        try:
            if bool(settings.get("work_watch.enabled", False)):
                from core.work_watch import watcher
                watcher(notify=lambda t: self.ui.write_log("[watch] " + t), speak=self.speak,
                        is_paused=lambda: (not self._awake) or bool(getattr(self.ui, "muted", False))).start()
                print("[Watch] 👁 work watch running")
        except Exception as e:
            print(f"[Watch] ⚠️ disabled: {e}")
        try:
            if bool(settings.get("email_auto.enabled", False)):
                from actions.email_inbox import auto_replier, imap_config
                if imap_config():
                    auto_replier(lambda t: self.ui.write_log("[mail] " + t)).start()
                    print("[Email] ✉ automatic replies running")
        except Exception as e:
            print(f"[Email] ⚠️ auto-reply disabled: {e}")

        # ── gesture engine ──────────────────────────────────────────────────
        self.gestures = None
        try:
            from core.gesture_engine import GestureEngine
            self.gestures = GestureEngine(
                on_gesture=self._on_gesture,
                on_hand=self.ui.hand_update,
                on_preview=self.ui.preview_frame,
                on_status=self._gesture_status,
                on_air_mouse=self._on_air_mouse,
                on_camera=lambda state, msg: self.ui.notify("camera", {"state": state, "msg": msg}),
            )
            self.gestures.set_awake(self._awake)
            self.gestures.start()
        except Exception as e:
            print(f"[Gesture] ⚠️ disabled: {e}")

        settings.on_change(self._on_settings)
        threading.Thread(target=self._level_pump, name="LevelPump", daemon=True).start()
        self.ui.notify("gestures", {"consent": bool(settings.get("gestures.camera_consent", False)), "enabled": bool(self.gestures and self.gestures.enabled)})
        self.ui.notify("link", {"online": False})
        if not self._awake:
            self.ui.set_state("STANDBY")

    # ═════════════════════════════════════════════════════════════════════
    #  wake / sleep
    # ═════════════════════════════════════════════════════════════════════
    def wake(self, source: str = "manual"):
        if self._awake:
            self.ui.set_awake(True)                  # re-show the window if it was hidden
            return
        self._awake = True
        print(f"[JARVIS] ⚡ wake ({source})")
        self.ui.set_awake(True)
        if self.gestures:
            self.gestures.set_awake(True)
        if self.ui.muted and source in ("clap", "gesture"):
            self.ui.muted = False
        self.ui.write_log(f"SYS: Woken by {source}.")
        if settings.get("greet_on_wake", True):
            self._greet_reason = source
        self.ui.set_state("LINKING")
        if self._loop and self._awake_evt:
            self._loop.call_soon_threadsafe(self._awake_evt.set)

    def sleep(self, source: str = "manual"):
        if not self._awake:
            return
        self._awake = False
        print(f"[JARVIS] 💤 standby ({source})")
        self.stop_speaking()
        self.ui.set_awake(False)
        self.ui.set_state("STANDBY")
        if self.gestures:
            self.gestures.set_awake(False)
        self.ui.write_log("SYS: Standing by — say \"Jarvis\" or double-clap to wake me.")
        if self._loop:
            def _go():
                if self._awake_evt: self._awake_evt.clear()
                if self._reconnect_evt: self._reconnect_evt.set()
            self._loop.call_soon_threadsafe(_go)

    def stop_speaking(self):
        """Barge-in: silence the current reply immediately."""
        if not self._turn_done:                 # only swallow the rest of the *current* reply
            self._discard_audio = True
        self._flush_playback = True
        q = self.audio_in_queue
        if q is not None and self._loop:
            def _drain():
                while not q.empty():
                    try: q.get_nowait()
                    except Exception: break
            self._loop.call_soon_threadsafe(_drain)
        self.set_speaking(False)

    def handle_ipc(self, cmd: str):
        if cmd in ("WAKE", "SHOW"):
            self.wake("launcher")
        elif cmd == "SLEEP":
            self.sleep("launcher")

    # ═════════════════════════════════════════════════════════════════════
    #  sensors
    # ═════════════════════════════════════════════════════════════════════
    def _on_mic(self, pcm: np.ndarray):
        """Runs on the audio thread for every 32 ms block."""
        speaking = self._is_speaking
        if not speaking:
            self.clap.process(pcm)
        if not self._awake or speaking or self.ui.muted:
            return
        loop, q = self._loop, self.out_queue
        if loop is None or q is None or self.session is None:
            return
        data = pcm.tobytes()

        def _put():
            if q.full():
                try: q.get_nowait()          # drop the oldest block instead of crashing
                except Exception: pass
            q.put_nowait({"data": data, "mime_type": "audio/pcm;rate=16000"})
        try:
            loop.call_soon_threadsafe(_put)
        except RuntimeError:
            pass

    def _on_claps(self, count: int):
        if not self._awake:
            self.ui.notify("clap", {"count": count, "action": "wake"})
            self.wake("clap")
        elif settings.get("clap.double_clap_sleeps", False):
            self.ui.notify("clap", {"count": count, "action": "standby"})
            self.sleep("clap")

    def _on_wake_audio(self, pcm: np.ndarray):
        """Second AudioHub subscriber — the wake word runs while asleep, never while JARVIS talks."""
        ww = self.wakeword
        if ww is None or not ww.enabled or self._is_speaking:
            return
        if self._awake and not settings.get("wake_word.also_while_awake", False):
            return                      # awake + visible: Gemini already hears everything
        ww.process(pcm)

    def _on_wakeword(self, word: str, score: float):
        print(f"[WakeWord] 🔔 '{word}' ({score:.2f})")
        self.ui.notify("wakeword", {"word": word, "score": score, "action": "wake"})
        if not self._awake:
            self.wake("wakeword")
        elif self.ui.muted:
            self.ui.muted = False
            self.ui.write_log("SYS: Yes, sir?")
        else:
            self.wake("wakeword")       # re-show the window if it was hidden

    def _on_gesture(self, gesture: str, action: str):
        if not self._awake and action not in ("wake", "wake_or_unmute"):
            return
        if action == "none":
            return
        # no popup/log spam when the gesture wouldn't change anything
        if action == "wake_or_unmute" and self._awake and not self.ui.muted:
            return
        if action in _HOLO_ACTIONS:
            # purely visual — handled by the holographic interface, never by the OS
            self.ui.notify("holo_action", {"action": action, "gesture": gesture})
            self.ui.gesture_event(gesture, action)
            return
        self.ui.gesture_event(gesture, action)
        self.ui.write_log(f"GESTURE: {_GESTURE_ICON.get(gesture, '')} {gesture.replace('_', ' ')} → "
                          f"{action.replace('_', ' ')}")
        if action in ("wake", "wake_or_unmute"):
            if not self._awake:
                self.wake("gesture")
            elif action == "wake_or_unmute" and self.ui.muted:
                self.ui.muted = False
        elif action == "sleep":
            self.sleep("gesture")
        elif action == "mute":
            self.ui.muted = True
        elif action == "unmute":
            self.ui.muted = False
        elif action == "toggle_mute":
            self.ui.muted = not self.ui.muted
        elif action == "stop_speaking":
            self.stop_speaking()
        elif action == "look_at_screen":
            self._on_text_command("Look at my screen and briefly tell me what you see.")
        elif action == "toggle_fullscreen":
            self.ui.toggle_fullscreen()
        elif action == "take_screenshot":
            threading.Thread(target=self._take_screenshot, name="Shot", daemon=True).start()
        elif action == "spawn_hologram":
            self.ui.notify("holo_action", {"action": _holo_subject_kind({"subject": "surprise"}), "gesture": gesture})
        elif action == "call_report":
            self._on_text_command("Any calls came in? Tell me who and what they wanted.")
        elif action in _MEDIA_KEYS:
            key, presses = _MEDIA_KEYS[action]
            try:
                import pyautogui
                pyautogui.press(key, presses=presses, interval=0.02)
            except Exception as e:
                self.ui.write_log(f"ERR: media key '{key}' failed: {e}")

    def _take_screenshot(self):
        try:
            import pyautogui
            from datetime import datetime
            shots = Path.home() / "Pictures" / "JARVIS Screenshots"
            shots.mkdir(parents=True, exist_ok=True)
            f = shots / f"jarvis_{datetime.now():%Y%m%d_%H%M%S}.png"
            pyautogui.screenshot(str(f))
            self.ui.write_log(f"SHOT: saved {f.name}")
            self.ui.notify("holo_action", {"action": "spawn:auto|Screenshot captured|green", "gesture": "voice"})
        except Exception as e:
            self.ui.write_log(f"ERR: screenshot failed — {e}")

    def _on_air_mouse(self, on: bool):
        self.ui.notify("air_mouse", {"on": on})
        self.ui.write_log("SYS: Air mouse " + ("ONLINE — pinch to click, fist to scroll, three-finger hold to exit."
                                               if on else "disengaged."))

    def _gesture_status(self, msg: str):
        print(f"[Gesture] {msg}")
        if msg.startswith("ERR"):
            self.ui.write_log(msg)
        self.ui.notify("gestures", {"consent": bool(settings.get("gestures.camera_consent", False)), "enabled": bool(self.gestures and self.gestures.enabled), "msg": msg})

    def _level_pump(self):
        while True:
            mic = self.hub.level if (self._awake and not self.ui.muted) else self.hub.level * 0.2
            self.ui.set_levels(mic, self._out_level)
            self._out_level *= 0.8
            time.sleep(1 / 30)

    # ═════════════════════════════════════════════════════════════════════
    #  UI hooks
    # ═════════════════════════════════════════════════════════════════════
    def _on_ui_action(self, name: str, payload: dict):
        if name == "wake":
            self.wake("manual")
        elif name == "sleep":
            self.sleep("manual")
        elif name == "stop_speaking":
            self.stop_speaking()
        elif name == "toggle_gestures" and self.gestures:
            now = time.monotonic()
            if now - getattr(self, "_last_gesture_toggle", 0) < 1.0:   # ignore double/triple clicks
                return
            self._last_gesture_toggle = now
            self.gestures.set_enabled(not self.gestures.enabled)
            self.ui.write_log("SYS: Gesture control " + ("enabled." if self.gestures.enabled else "disabled."))
        elif name == "toggle_air_mouse" and self.gestures:
            if not self.gestures.enabled:
                self.gestures.set_enabled(True)
            self.gestures.set_air_mouse(not self.gestures.air_mouse)
        elif name.startswith("research_"):
            self.research.handle_ui(name, payload)
        elif name == "camera_consent":
            allow = bool(payload.get("allow"))
            settings.set("gestures.camera_consent", allow)
            if not allow and self.gestures:
                self.gestures.set_enabled(False)
            self.ui.write_log("SYS: Webcam hand tracking " + ("allowed — starting camera." if allow
                              else "declined. Enable it any time from the ✋ button."))
        elif name == "toggle_clap":
            settings.set("clap.enabled", not settings.get("clap.enabled", True))
        elif name == "quit":
            if self.gestures:
                self.gestures.set_air_mouse(False)
                self.gestures.stop()

    def _on_settings(self, snap: dict):
        clap = snap.get("clap", {})
        self.clap.enabled = bool(clap.get("enabled", True))
        self.clap.set_sensitivity(clap.get("sensitivity", 0.55))
        self.clap.claps_needed = max(1, int(clap.get("claps_to_wake", 2)))
        ww = self.wakeword
        if ww is not None:
            ww_snap = snap.get("wake_word", {})
            ww.enabled = bool(ww_snap.get("enabled", True))
            ww.set_sensitivity(ww_snap.get("sensitivity", 0.5))
            ww.cooldown = float(ww_snap.get("cooldown", 2.5))
        if self.gestures:
            on = bool(snap.get("gestures", {}).get("enabled", True))
            if on != self.gestures.enabled:
                self.gestures.enabled = on
                if not on:
                    self.gestures.set_air_mouse(False)
            self.ui.notify("gestures", {"consent": bool(settings.get("gestures.camera_consent", False)), "enabled": self.gestures.enabled})
        voice = snap.get("voice", "Charon")
        if voice != self._voice:
            self._voice = voice
            self.ui.write_log(f"SYS: Voice set to {voice} — re-linking.")
            if self._loop and self._reconnect_evt:
                self._loop.call_soon_threadsafe(self._reconnect_evt.set)

    # ═════════════════════════════════════════════════════════════════════
    #  talking to Gemini
    # ═════════════════════════════════════════════════════════════════════
    def _brief(self, text: str):
        if self._loop and self.session and self._awake:
            self._send_text(text)

    def _restore_state(self):
        if self._is_speaking:
            return
        self.ui.set_state("STANDBY" if not self._awake else "MUTED" if self.ui.muted else "LISTENING")

    def _route_typed(self, text: str) -> bool:
        """
        Central router for typed requests. Research / URL-reading / cancel / panel navigation are
        handled deterministically in-app; Gemini only gets a short note so it can acknowledge
        (it is told not to call tools, so nothing runs twice). Everything else goes to Gemini.
        Returns True when the request was fully handled here.
        """
        route = classify(text)
        note = ""
        if route.intent == "cancel_research":
            ok = self.research.engine.cancel()
            self.ui.write_log("SYS: Research cancelled." if ok else "SYS: No research is running.")
            note = ("The app has cancelled the running research." if ok else "There was no research running.")
        elif route.intent == "navigation" and route.query == "research":
            self.ui.notify("research_open", {})
            note = "The app opened the research panel."
        elif route.intent in ("research", "read_url"):
            if route.intent == "read_url":
                res = self.research.tool_read_webpage({"url": route.url, "question": text}, origin="chat")
            else:
                res = self.research.tool_research({"query": text, "depth": "standard"}, origin="chat")
            self.ui.write_log(f"SYS: Routed in-app → {route.intent.replace('_', ' ')} ({', '.join(route.reasons)})")
            if "can't be read" in res or "needs a query" in res:
                self.ui.write_log("ERR: " + res)
                note = res
            else:
                note = ("The app has started in-app research for it on the research panel (no browser). "
                        "You will receive the findings as a later [SYSTEM EVENT].")
        else:
            return False
        if not self._awake:
            self.wake("text")
        if self._loop and self.session:
            self._send_text(f"[SYSTEM EVENT] The user typed: \"{text[:300]}\". {note} "
                            "Acknowledge in ONE short sentence. Do NOT call any tool for this.")
        return True

    def _on_text_command(self, text: str):
        if not text.startswith("[FILE_UPLOADED]") and not text.startswith("[SYSTEM EVENT]"):
            self.ui.notify("request", {"source": "text"})
            self._user_text = text
            if self._route_typed(text):
                return
        if not self._awake:
            self.wake("text")
        if not self._loop or not self.session:
            self._pending_text.append(text)
            return
        self._send_text(text)

    def _send_text(self, text: str):
        asyncio.run_coroutine_threadsafe(
            self.session.send_client_content(
                turns={"role": "user", "parts": [{"text": text}]},
                turn_complete=True,
            ),
            self._loop,
        )

    def set_speaking(self, value: bool):
        with self._speaking_lock:
            if value == self._is_speaking:
                return
            self._is_speaking = value
        if value:
            self.ui.set_state("SPEAKING")
        else:
            self.clap.suppress(0.5)          # ignore the tail of our own voice
            if not self._awake:
                self.ui.set_state("STANDBY")
            elif not self.ui.muted:
                self.ui.set_state("LISTENING")
            else:
                self.ui.set_state("MUTED")

    def speak(self, text: str):
        if not self._loop or not self.session:
            return
        self._send_text(text)

    def speak_error(self, tool_name: str, error):
        short = str(error)[:120]
        self.ui.write_log(f"ERR: {tool_name} — {short}")
        self.speak(f"Sir, {tool_name} encountered an error. {short}")

    def _build_config(self) -> types.LiveConnectConfig:
        from datetime import datetime

        memory     = load_memory()
        mem_str    = format_memory_for_prompt(memory)
        sys_prompt = _load_system_prompt()

        now      = datetime.now()
        time_str = now.strftime("%A, %B %d, %Y — %I:%M %p")
        time_ctx = (
            f"[CURRENT DATE & TIME]\n"
            f"Right now it is: {time_str}\n"
            f"Use this to calculate exact times for reminders.\n\n"
        )
        parts = [time_ctx]
        if mem_str:
            parts.append(mem_str)
        parts.append(sys_prompt)

        cfg = dict(
            response_modalities=["AUDIO"],
            output_audio_transcription={},
            input_audio_transcription={},
            system_instruction="\n".join(parts),
            tools=[{"function_declarations": TOOL_DECLARATIONS}],
            session_resumption=types.SessionResumptionConfig(handle=self._resume_handle),
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=self._voice)
                )
            ),
        )
        # unlimited session length: older context is summarised away instead of the
        # server hanging up after ~15 minutes
        try:
            cfg["context_window_compression"] = types.ContextWindowCompressionConfig(
                sliding_window=types.SlidingWindow())
        except Exception:
            pass
        return types.LiveConnectConfig(**cfg)

    async def _execute_tool(self, fc) -> types.FunctionResponse:
        name = fc.name
        args = dict(fc.args or {})
        print(f"[JARVIS] 🔧 {name}  {args}")

        if name == "save_memory":
            category = args.get("category", "notes")
            key      = args.get("key", "")
            value    = args.get("value", "")
            if key and value:
                update_memory({category: {key: {"value": value}}})
                print(f"[Memory] 💾 save_memory: {category}/{key} = {value}")
            return types.FunctionResponse(id=fc.id, name=name, response={"result": "ok", "silent": True})

        # central router: browser-launching tools only run when the user explicitly asked for a browser
        routed, args, note = guard_tool_call(name, args, self._user_text)
        if routed != name:
            print(f"[Router] {name} → {routed}: {note}")
            self.ui.write_log(f"SYS: Routed in-app — {note}.")
            name = routed

        if name in ("research", "read_webpage", "research_control"):
            try:
                if name == "research":
                    result = self.research.tool_research(args)
                elif name == "read_webpage":
                    result = self.research.tool_read_webpage(args)
                else:
                    result = self.research.tool_control(args)
            except Exception as e:
                traceback.print_exc()
                result = f"Research tool failed: {e}"
            return types.FunctionResponse(id=fc.id, name=fc.name, response={"result": result})

        self.ui.set_state("TOOL")
        self.ui.notify("tool", {"name": name, "phase": "start"})
        loop   = asyncio.get_running_loop()
        result = "Done."
        ui     = self.ui
        ok     = True

        run = lambda fn: loop.run_in_executor(None, fn)
        try:
            if name == "open_app":
                result = await run(lambda: open_app(parameters=args, response=None, player=ui)) or f"Opened {args.get('app_name')}."
            elif name == "weather_report":
                result = await run(lambda: weather_action(parameters=args, player=ui)) or "Weather delivered."
            elif name == "browser_control":
                result = await run(lambda: browser_control(parameters=args, player=ui)) or "Done."
            elif name == "file_controller":
                result = await run(lambda: file_controller(parameters=args, player=ui)) or "Done."
            elif name == "send_message":
                result = await run(lambda: send_message(parameters=args, response=None, player=ui, session_memory=None)) \
                         or f"Message sent to {args.get('receiver')}."
            elif name == "send_email":
                result = await run(lambda: send_email(parameters=args, player=ui)) or "E-mail sent."
            elif name == "save_contact":
                result = await run(lambda: save_contact(parameters=args, player=ui)) or "Contact saved."
            elif name == "list_contacts":
                result = await run(lambda: list_contacts(parameters=args, player=ui)) or "No contacts."
            elif name == "call_report":
                def _calls():
                    try:
                        import phone_agent
                        return phone_agent.format_calls_for_voice(phone_agent.recent_calls(int(args.get("limit", 5) or 5)))
                    except Exception as e:
                        return f"The phone agent isn't running on this PC ({e.__class__.__name__})."
                result = await run(_calls)
            elif name == "make_3d_model":
                out = await run(lambda: make_3d_model(parameters=args, player=ui))
                design = None
                if isinstance(out, tuple):
                    out, design = out
                if design:
                    ui.notify("holo_model", {"name": design.get("name", "model"), "parts": design.get("parts", [])})
                result = out or "Model built."
            elif name == "email_inbox":
                result = await run(lambda: email_inbox(parameters=args, player=ui)) or "Done."
            elif name == "work_watch":
                from core.work_watch import work_watch_tool
                result = await run(lambda: work_watch_tool(args, player=ui, speak=self.speak,
                                                           is_paused=lambda: (not self._awake) or bool(getattr(self.ui, "muted", False))))
            elif name == "show_hologram":
                ui.notify("holo_action", {"action": _holo_subject_kind(args), "gesture": "voice"})
                result = "The hologram is now floating in the workspace."
            elif name == "reminder":
                result = await run(lambda: reminder(parameters=args, response=None, player=ui)) or "Reminder set."
            elif name == "youtube_video":
                result = await run(lambda: youtube_video(parameters=args, response=None, player=ui)) or "Done."
            elif name == "file_processor":
                if not args.get("file_path") and ui.current_file:
                    args["file_path"] = ui.current_file
                result = await run(lambda: file_processor(parameters=args, player=ui, speak=self.speak)) or "Done."
            elif name == "screen_process":
                seen = await run(lambda: screen_process(parameters=args, response=None, player=ui, session_memory=None))
                what = "webcam" if str(args.get("angle", "")).lower().startswith("cam") else "screen"
                result = (f"Analysis of the user's {what} (from a capture just taken): {seen}\n"
                          f"Answer the user from this in one or two short spoken sentences.")
            elif name == "computer_settings":
                result = await run(lambda: computer_settings(parameters=args, response=None, player=ui)) or "Done."
            elif name == "desktop_control":
                result = await run(lambda: desktop_control(parameters=args, player=ui)) or "Done."
            elif name == "code_helper":
                result = await run(lambda: code_helper(parameters=args, player=ui, speak=self.speak)) or "Done."
            elif name == "dev_agent":
                result = await run(lambda: dev_agent(parameters=args, player=ui, speak=self.speak)) or "Done."
            elif name == "agent_task":
                from agent.task_queue import get_queue, TaskPriority
                priority_map = {"low": TaskPriority.LOW, "normal": TaskPriority.NORMAL, "high": TaskPriority.HIGH}
                priority = priority_map.get(str(args.get("priority", "normal")).lower(), TaskPriority.NORMAL)
                task_id  = get_queue().submit(goal=args.get("goal", ""), priority=priority, speak=self.speak)
                result   = f"Task started (ID: {task_id})."
            elif name == "web_search":
                result = await run(lambda: web_search_action(parameters=args, player=ui)) or "Done."
            elif name == "computer_control":
                result = await run(lambda: computer_control(parameters=args, player=ui)) or "Done."
            elif name == "game_updater":
                result = await run(lambda: game_updater(parameters=args, player=ui, speak=self.speak)) or "Done."
            elif name == "flight_finder":
                result = await run(lambda: flight_finder(parameters=args, player=ui)) or "Done."
            elif name == "standby_jarvis":
                self._sleep_after_turn = True
                threading.Timer(9.0, lambda: self._sleep_after_turn and self.sleep("voice")).start()
                result = "Entering standby after your sign-off line. The user can double-clap to wake you."
            elif name == "jarvis_controls":
                result = self._jarvis_controls(str(args.get("action", "")).lower())
            elif name == "shutdown_jarvis":
                ui.write_log("SYS: Shutdown requested.")
                self.speak("Goodbye, sir.")

                def _shutdown():
                    import os
                    if self.gestures:
                        self.gestures.set_air_mouse(False)
                    time.sleep(1.5)
                    os._exit(0)
                threading.Thread(target=_shutdown, daemon=True).start()
            else:
                result = f"Unknown tool: {name}"

        except Exception as e:
            ok = False
            result = f"Tool '{name}' failed: {e}"
            traceback.print_exc()
            self.speak_error(name, e)

        if ok and isinstance(result, str) and ("unavailable" in result.lower() or result.lower().startswith("tool '")):
            ok = False
        ui.notify("tool", {"name": name, "phase": "done" if ok else "error", "result": str(result)[:160]})
        if not ok:
            ui.set_state("ERROR")                     # brief amber warning, then back to normal
            def _restore():
                if not ui.muted and self._awake and not self._is_speaking:
                    ui.set_state("LISTENING")
            threading.Timer(1.4, _restore).start()
        elif not ui.muted and self._awake and not self._is_speaking:
            ui.set_state("LISTENING")
        print(f"[JARVIS] 📤 {name} → {str(result)[:80]}")
        return types.FunctionResponse(id=fc.id, name=fc.name, response={"result": result})

    def _jarvis_controls(self, action: str) -> str:
        g = self.gestures
        if action in ("gestures_on", "gestures_off"):
            if not g:
                return "Gesture control is unavailable (mediapipe / camera missing)."
            g.set_enabled(action == "gestures_on")
            return "Gesture control " + ("enabled." if g.enabled else "disabled.")
        if action in ("air_mouse_on", "air_mouse_off"):
            if not g:
                return "Air mouse is unavailable (mediapipe / camera missing)."
            if action == "air_mouse_on" and not g.enabled:
                g.set_enabled(True)
            g.set_air_mouse(action == "air_mouse_on")
            return "Air mouse " + ("on: move your hand to steer, pinch to click, fist to scroll, three-finger hold to exit."
                                   if g.air_mouse else "off.")
        if action in ("clap_on", "clap_off"):
            settings.set("clap.enabled", action == "clap_on")
            return "Clap-to-wake " + ("enabled." if action == "clap_on" else "disabled.")
        if action in ("wakeword_on", "wakeword_off"):
            on = action == "wakeword_on"
            settings.set("wake_word.enabled", on)
            if self.wakeword is None and on:
                return "The wake word needs the openwakeword package: pip install openwakeword, then restart me."
            if on and not self.wakeword.available:
                return "The wake word engine can't start on this PC (openwakeword missing or model blocked) — clap wake still works."
            return "Voice wake word " + ("on — just say 'Jarvis'." if on else "off.")
        if action in ("autostart_on", "autostart_off"):
            import subprocess
            script = str(BASE_DIR / "install_autostart.py")
            cmd = [sys.executable, script] + (["--remove"] if action == "autostart_off" else [])
            try:
                p = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
                out = (p.stdout or p.stderr or "").strip()
                return ("Autostart enabled — I now start hidden when you log in." if p.returncode == 0 and action == "autostart_on"
                        else "Autostart removed." if p.returncode == 0
                        else f"Autostart failed: {out[:200]}")
            except Exception as e:
                return f"Autostart failed: {e}"
        if action == "fullscreen_toggle":
            self.ui.toggle_fullscreen()
            return "Toggled fullscreen."
        if action.startswith("holo_"):
            holo = {"holo_portal": "open_portal", "holo_workspace": "toggle_workspace", "holo_next_panel": "cycle_panel",
                    "holo_clear": "clear_holograms"}.get(action)
            if action.startswith("holo_spawn_"):
                holo = "spawn:" + action[len("holo_spawn_"):]
            if not holo:
                return f"Unknown holographic action: {action}"
            self.ui.notify("holo_action", {"action": holo, "gesture": "voice"})
            return "Done — shown on the holographic display."
        return f"Unknown control action: {action}"

    # ── session tasks ────────────────────────────────────────────────────────
    async def _send_realtime(self):
        while True:
            msg = await self.out_queue.get()
            try:
                await self.session.send_realtime_input(audio=types.Blob(data=msg["data"], mime_type=msg["mime_type"]))
            except TypeError:                                   # very old google-genai
                await self.session.send_realtime_input(media=msg)

    async def _watch_reconnect(self):
        await self._reconnect_evt.wait()
        self._reconnect_evt.clear()
        raise _Reconnect()

    async def _receive_audio(self):
        print("[JARVIS] 👂 Recv started")
        out_buf, in_buf = [], []

        def _clean(parts):
            return re.sub(r"\s+", " ", "".join(parts)).strip()

        while True:
            async for response in self.session.receive():

                upd = getattr(response, "session_resumption_update", None)
                if upd is not None and getattr(upd, "resumable", False) and getattr(upd, "new_handle", None):
                    self._resume_handle = upd.new_handle

                if getattr(response, "go_away", None) is not None:
                    print("[JARVIS] ⏳ server asked to reconnect soon — resuming seamlessly")
                    self._reconnect_evt.set()

                if response.data:
                    if self._turn_done:
                        self._turn_done = False
                    if not self._discard_audio:
                        self.audio_in_queue.put_nowait(response.data)

                if response.server_content:
                    sc = response.server_content

                    if sc.output_transcription and sc.output_transcription.text:
                        out_buf.append(sc.output_transcription.text)
                        if not self._discard_audio:
                            self.ui.caption("jarvis", _clean(out_buf))

                    if sc.input_transcription and sc.input_transcription.text:
                        if not in_buf:
                            self.ui.notify("request", {"source": "voice"})
                        in_buf.append(sc.input_transcription.text)
                        self.ui.caption("you", _clean(in_buf))
                        self._user_text = _clean(in_buf)
                        if classify(self._user_text).intent == "cancel_research" and self.research.engine.cancel():
                            self.ui.write_log("SYS: Research cancelled.")

                    if getattr(sc, "interrupted", False):
                        self._flush_playback = True
                        while not self.audio_in_queue.empty():
                            self.audio_in_queue.get_nowait()

                    if sc.turn_complete:
                        self._turn_done = True
                        self._discard_audio = False

                        full_in = _clean(in_buf)
                        if full_in:
                            self.ui.write_log(f"You: {full_in}")
                        full_out = _clean(out_buf)
                        if full_out:
                            self.ui.write_log(f"Jarvis: {full_out}")
                        in_buf, out_buf = [], []

                        if full_in and len(full_in) > 5:
                            threading.Thread(target=_update_memory_async, args=(full_in, full_out), daemon=True).start()

                if response.tool_call:
                    calls = list(response.tool_call.function_calls or [])
                    for fc in calls:
                        print(f"[JARVIS] 📞 {fc.name}")
                    # independent tools run in parallel instead of one after another
                    results = await asyncio.gather(*(self._execute_tool(fc) for fc in calls), return_exceptions=True)
                    fn_responses = []
                    for fc, r in zip(calls, results):
                        if isinstance(r, BaseException):          # a broken tool must never drop the voice link
                            print(f"[JARVIS] ❌ tool {fc.name} crashed: {r!r}")
                            self.ui.write_log(f"ERR: {fc.name} failed — {str(r)[:120]}")
                            r = types.FunctionResponse(id=fc.id, name=fc.name, response={"result": f"Tool failed: {r}"})
                        fn_responses.append(r)
                    await self.session.send_tool_response(function_responses=fn_responses)

    async def _play_audio(self):
        """Gemini's voice → speakers.
        v2.3: a small jitter buffer. A reply starts after ~160 ms of audio is queued, and if playback
        ever runs dry mid-reply (slow network / busy PC) it waits for ~120 ms before continuing — so a
        hiccup becomes one short pause instead of choppy, stuttering speech."""
        print("[JARVIS] 🔊 Play started")
        stream = sd.RawOutputStream(
            samplerate=RECEIVE_SAMPLE_RATE, channels=CHANNELS, dtype="int16", blocksize=CHUNK_SIZE,
        )
        stream.start()
        bps = RECEIVE_SAMPLE_RATE * 2 * CHANNELS            # bytes per second of audio
        start_need, rebuffer_need = int(bps * 0.16), int(bps * 0.12)
        buf = bytearray()
        played_until = 0.0                                  # when the audio already handed to the device ends
        fresh = True                                        # next audio starts a new reply

        async def _write(data: bytes):
            nonlocal played_until
            now = time.monotonic()
            played_until = max(played_until, now) + len(data) / bps
            await asyncio.to_thread(stream.write, data)

        try:
            while True:
                if self._flush_playback:                    # user interrupted: drop what's waiting
                    self._flush_playback = False
                    buf.clear()
                try:
                    chunk = await asyncio.wait_for(self.audio_in_queue.get(), timeout=0.3 if buf else 0.25)
                except asyncio.TimeoutError:
                    if buf and not self._discard_audio:     # end of a short reply: play what is buffered
                        data = bytes(buf); buf.clear()
                        await _write(data)
                        continue
                    buf.clear()
                    if not self._is_speaking:
                        fresh = True
                    if self._is_speaking and (self._turn_done or time.monotonic() - self._last_chunk_t > 2.0):
                        self.set_speaking(False)
                        if self._sleep_after_turn:
                            self._sleep_after_turn = False
                            threading.Thread(target=self.sleep, args=("voice",), daemon=True).start()
                    continue
                if self._discard_audio:
                    buf.clear()
                    continue
                self._last_chunk_t = time.monotonic()
                if not self._is_speaking:
                    fresh = True
                self.set_speaking(True)
                pcm = np.frombuffer(chunk, dtype=np.int16)
                if pcm.size:
                    lvl = float(np.sqrt(np.mean((pcm.astype(np.float32) / 32768.0) ** 2))) * 6.0
                    self._out_level = max(self._out_level, min(1.0, lvl))
                buf += chunk
                dry = played_until <= time.monotonic() + 0.02           # the speaker has nothing left to play
                if dry and len(buf) < (start_need if fresh else rebuffer_need):
                    continue                                            # collect a little first
                data = bytes(buf); buf.clear()
                fresh = False
                await _write(data)
        finally:
            self.set_speaking(False)
            stream.stop()
            stream.close()

    async def _after_connect(self):
        await asyncio.sleep(0.4)
        if self._greet_reason:
            reason, self._greet_reason = self._greet_reason, None
            how = {"clap": "a double clap", "gesture": "an open-palm hand gesture",
                   "wakeword": "the voice wake word", "text": "a typed command",
                   "launcher": "a double clap"}.get(reason, reason)
            self._send_text(
                f"[SYSTEM EVENT] The user just woke you from standby with {how}. "
                f"Greet them in ONE short, warm sentence appropriate to the current time of day "
                f"(e.g. 'Good evening, sir — all systems online.'). Do not call any tools."
            )
        while self._pending_text:
            self._send_text(self._pending_text.pop(0))

    async def run(self):
        client = genai.Client(api_key=_get_api_key(), http_options={"api_version": "v1beta"})
        self._loop          = asyncio.get_running_loop()
        self._awake_evt     = asyncio.Event()
        self._reconnect_evt = asyncio.Event()
        if self._awake:
            self._awake_evt.set()
        failures = 0

        while True:
            if not self._awake:
                self.ui.notify("link", {"online": False})
                self.ui.set_state("STANDBY")
                await self._awake_evt.wait()
                self._reconnect_evt.clear()
                failures = 0

            try:
                print("[JARVIS] 🔌 Connecting..." + (" (resuming)" if self._resume_handle else ""))
                self.ui.set_state("LINKING")
                config = self._build_config()

                async with (
                    client.aio.live.connect(model=LIVE_MODEL, config=config) as session,
                    asyncio.TaskGroup() as tg,
                ):
                    self.session        = session
                    self.audio_in_queue = asyncio.Queue()
                    self.out_queue      = asyncio.Queue(maxsize=24)
                    self._turn_done     = True
                    self._discard_audio = False
                    failures            = 0

                    print("[JARVIS] ✅ Connected.")
                    self.ui.notify("link", {"online": True})
                    self.ui.set_state("MUTED" if self.ui.muted else "LISTENING")
                    self.ui.write_log("SYS: JARVIS online.")

                    tg.create_task(self._send_realtime())
                    tg.create_task(self._receive_audio())
                    tg.create_task(self._play_audio())
                    tg.create_task(self._watch_reconnect())
                    tg.create_task(self._after_connect())

            except BaseException as e:
                if isinstance(e, (KeyboardInterrupt, SystemExit, asyncio.CancelledError)):
                    raise
                if not _has(e, _Reconnect):
                    failures += 1
                    why = _explain_link_error(e)
                    print(f"[JARVIS] ⚠️ link error: {why}")
                    for leaf in _leaves(e):
                        traceback.print_exception(leaf)
                    if failures == 1 or why != getattr(self, "_last_link_err", ""):
                        self.ui.write_log(f"ERR: Gemini link lost — {why}. Reconnecting…")
                    self._last_link_err = why
                    if failures >= 2 and self._resume_handle:
                        print("[JARVIS] dropping stale resumption handle")
                        self._resume_handle = None

            self.session = None
            self.out_queue = None
            self.set_speaking(False)
            self.ui.notify("link", {"online": False})
            if self._awake:
                delay = min(3 * max(1, failures), 15) if failures else 0.3
                self.ui.set_state("OFFLINE" if failures else "LINKING")
                print(f"[JARVIS] 🔄 Reconnecting in {delay:.1f}s...")
                await asyncio.sleep(delay)


# ═════════════════════════════════════════════════════════════════════════════
def _load_ui():
    """Returns (JarvisUI class, error message or None)."""
    try:
        from ui import JarvisUI
        return JarvisUI, None
    except Exception as e:
        err = f"{type(e).__name__}: {e}"
        print(f"[UI] ⚠️ 3D interface unavailable ({err}).")
        print("[UI]    Falling back to the classic interface. Fix: "
              f'"{sys.executable}" -m pip install --upgrade PyQt6 PyQt6-WebEngine')
        from ui_classic import JarvisUI
        return JarvisUI, err


def _crash_recorder() -> str | None:
    """Native crashes (C/C++ libraries) give no Python traceback — faulthandler writes one to a file.
    Returns a short note if the previous session crashed."""
    import faulthandler
    from datetime import datetime
    log_dir = BASE_DIR / "logs"
    log_dir.mkdir(exist_ok=True)
    path = log_dir / "crash_report.txt"
    note = None
    try:
        prev = path.read_text(encoding="utf-8", errors="ignore") if path.exists() else ""
        last = prev.rsplit("=== JARVIS session", 1)[-1]
        if "Fatal Python error" in last or "Windows fatal exception" in last:
            first = next((l for l in last.splitlines() if "fatal" in l.lower()), "native crash")
            note = f"Last session crashed ({first.strip()[:90]}). Details: logs\\crash_report.txt"
        if len(prev) > 200_000:
            path.write_text(prev[-50_000:], encoding="utf-8")
    except Exception:
        pass
    f = open(path, "a", encoding="utf-8")
    f.write(f"\n=== JARVIS session {datetime.now():%Y-%m-%d %H:%M:%S} ===\n")
    f.flush()
    faulthandler.enable(file=f, all_threads=True)
    globals()["_crash_file"] = f          # keep the handle alive
    return note


def main():
    from core.version import VERSION
    if sys.stdout is None or not hasattr(sys.stdout, "write"):
        # started by pythonw.exe from the autostart entry: no console — keep the log
        (BASE_DIR / "logs").mkdir(exist_ok=True)
        sys.stdout = sys.stderr = open(BASE_DIR / "logs" / "jarvis.log", "a", encoding="utf-8", buffering=1)
    print(f"[JARVIS] J.A.R.V.I.S {VERSION}  —  folder: {BASE_DIR}")
    crash_note = _crash_recorder()
    loaded = load_env(BASE_DIR / ".env")             # e.g. TAVILY_API_KEY for in-app research
    if loaded:
        print(f"[JARVIS] loaded {', '.join(loaded)} from .env")
    if crash_note:
        print(f"[JARVIS] ⚠️ {crash_note}")
    port = int(settings.get("ipc_port", 47391))
    if is_running(port):
        send_command("SLEEP" if "--standby" in sys.argv else "WAKE", port)
        print("JARVIS is already running (possibly an OLDER copy from another folder) — sent it a wake-up call.\n"
              "To start THIS copy, close the other JARVIS window first (or run:  taskkill /F /IM python.exe ).")
        return

    from core.deps import ensure_mark_xl_deps
    ensure_mark_xl_deps()               # installs PyQt6-WebEngine / mediapipe once if missing, then restarts

    JarvisUI, ui_err = _load_ui()
    ui = JarvisUI("face.png")
    ui.write_log(f"SYS: J.A.R.V.I.S {VERSION}")
    if crash_note:
        ui.write_log(f"ERR: {crash_note}")
    for mod, err in _TOOL_IMPORT_ERRORS.items():
        ui.write_log(f"ERR: tool '{mod}' disabled — {err[:140]}")
    if ui_err:
        ui.write_log(f"ERR: 3D interface could not load — {ui_err[:160]}")
        ui.write_log("SYS: Fix: open a terminal in this folder and run  "
                     "python -m pip install --upgrade PyQt6 PyQt6-WebEngine  then restart JARVIS.")
    jarvis = JarvisLive(ui)
    InstanceServer(port, jarvis.handle_ipc).start()

    def runner():
        ui.wait_for_api_key()
        try:
            asyncio.run(jarvis.run())
        except KeyboardInterrupt:
            print("\n🔴 Shutting down...")

    threading.Thread(target=runner, daemon=True).start()
    ui.root.mainloop()


if __name__ == "__main__":
    main()
