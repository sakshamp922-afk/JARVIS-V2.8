"""
Gesture engine — webcam hand tracking with MediaPipe HandLandmarker.

Recognised gestures (hold still ~0.7 s to fire):
    open_palm ✋   fist ✊   thumbs_up 👍   thumbs_down 👎   peace ✌   three 🤟   rock 🤘   point ☝
    ok 👌   love 🫰   call_me 🤙   four 🖐
Motion gestures (quick flick of an open hand):
    swipe_left  swipe_right  swipe_up  swipe_down

Air-mouse mode (toggle with a three-finger 🤟 hold by default, F8, or voice):
    • move your hand            → moves the real mouse cursor (One-Euro smoothed)
    • pinch thumb + index       → left click        (hold the pinch ≥0.35 s → drag)
    • make a fist and move      → scroll up / down
    • three-finger hold         → leave air-mouse mode

Every frame's landmarks are streamed to the UI so the 3D scene can render a
holographic copy of your hand. The camera is opened only while gestures are
enabled (and JARVIS is awake, unless "active_in_standby" is set).
"""
from __future__ import annotations

import base64
import os
import math
import pickle
import platform
import struct
import subprocess
import sys
import threading
import time
import urllib.request
from collections import deque
from pathlib import Path
from typing import Callable

import numpy as np

from core.settings import BASE_DIR, MODELS_DIR, api_config, settings

MODEL_URL  = ("https://storage.googleapis.com/mediapipe-models/hand_landmarker/"
              "hand_landmarker/float16/latest/hand_landmarker.task")
MODEL_PATH = MODELS_DIR / "hand_landmarker.task"
_OS = platform.system()

# ── shared camera frame (lets screen_process(angle="camera") work while we own the webcam)
_shared_lock  = threading.Lock()
_shared_jpeg: bytes | None = None
_shared_time  = 0.0


def get_shared_frame(max_age: float = 1.5):
    """Latest un-mirrored BGR webcam frame, or None if the gesture camera isn't running."""
    with _shared_lock:
        jpg = _shared_jpeg if (_shared_jpeg is not None and time.time() - _shared_time <= max_age) else None
    if jpg is None:
        return None
    import cv2
    return cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_COLOR)


# ═════════════════════════════════════════════════════════════════════════════
class OneEuro:
    """One-Euro filter — smooth when still, responsive when moving fast."""

    def __init__(self, min_cutoff=1.0, beta=0.03, d_cutoff=1.0):
        self.min_cutoff, self.beta, self.d_cutoff = min_cutoff, beta, d_cutoff
        self.x = self.dx = None
        self.t = None

    @staticmethod
    def _alpha(cutoff, dt):
        tau = 1.0 / (2 * math.pi * cutoff)
        return 1.0 / (1.0 + tau / dt)

    def __call__(self, x: float, t: float) -> float:
        if self.x is None:
            self.x, self.dx, self.t = x, 0.0, t
            return x
        dt = max(1e-3, t - self.t)
        dx = (x - self.x) / dt
        a_d = self._alpha(self.d_cutoff, dt)
        self.dx = a_d * dx + (1 - a_d) * self.dx
        cutoff = self.min_cutoff + self.beta * abs(self.dx)
        a = self._alpha(cutoff, dt)
        self.x = a * x + (1 - a) * self.x
        self.t = t
        return self.x

    def reset(self):
        self.x = self.dx = self.t = None


# ═════════════════════════════════════════════════════════════════════════════
#  Pose classification (pure function → unit-testable without a camera)
# ═════════════════════════════════════════════════════════════════════════════
_FINGERS = [(5, 6, 8), (9, 10, 12), (13, 14, 16), (17, 18, 20)]   # index, middle, ring, pinky


def _d(lm, a, b) -> float:
    return float(np.linalg.norm(lm[a, :2] - lm[b, :2]))


def finger_states(lm: np.ndarray) -> list[bool]:
    """[thumb, index, middle, ring, pinky] extended?  lm: (21, 3) normalised coords."""
    palm = _d(lm, 0, 9) + 1e-6
    out = []
    t_tip, t_ip = _d(lm, 4, 9), _d(lm, 3, 9)
    out.append(t_tip > 0.72 * palm and t_tip > t_ip * 1.05)
    for mcp, pip, tip in _FINGERS:
        out.append(_d(lm, 0, tip) > _d(lm, 0, pip) * 1.12 and _d(lm, mcp, tip) > 0.5 * palm)
    return out


def classify_pose(lm: np.ndarray) -> str:
    th, ix, md, rg, pk = finger_states(lm)
    palm = _d(lm, 0, 9) + 1e-6
    four = [ix, md, rg, pk]
    if all(four):
        return "open_palm" if th else "four"
    # 👌 OK — index+thumb form a ring, the other three fingers stand straight
    if md and rg and pk and _d(lm, 4, 8) < 0.38 * palm:
        return "ok"
    # 🤙 "call me" — thumb and pinky out, everything else folded
    if th and pk and not ix and not md and not rg:
        return "call_me"
    if not any(four):
        vx, vy = lm[4, 0] - lm[2, 0], lm[4, 1] - lm[2, 1]
        vertical = abs(vy) > 1.4 * abs(vx) and abs(vy) > 0.45 * palm
        if th and vertical and vy < 0:
            return "thumbs_up"
        if th and vertical and vy > 0:
            return "thumbs_down"
        return "fist"
    # 🫰 finger heart — index tilted to the thumb, others folded, tips touching
    if not md and not rg and not pk and ix and _d(lm, 4, 8) < 0.32 * palm:
        return "love"
    if ix and not md and not rg and not pk:
        return "point"
    if ix and md and not rg and not pk:
        return "peace"
    if ix and pk and not md and not rg:
        return "rock"
    if ix and md and rg and not pk:
        return "three"
    return "unknown"


def pinch_ratio(lm: np.ndarray) -> float:
    return _d(lm, 4, 8) / (_d(lm, 0, 9) + 1e-6)


# ═════════════════════════════════════════════════════════════════════════════
class _BuiltinTracker:
    """Runs core.gesture_worker.run() on a thread inside JARVIS, but looks like a Popen to the
    engine (stdout pipe with the same binary protocol, poll/wait/terminate/kill). Used only when
    the separate tracker process can't start on this PC."""

    def __init__(self, cam_index: int, model: str):
        r, w = os.pipe()
        self.stdout = os.fdopen(r, "rb")                  # buffered: read(n) returns all n bytes (raw pipe reads can be short)
        self._w = os.fdopen(w, "wb", buffering=0)
        self.stdin = None
        self.pid = os.getpid()
        self._stop = threading.Event()
        self._code = None
        self._wlock = threading.Lock()
        self._t = threading.Thread(target=self._run, args=(cam_index, model), name="BuiltinHandTracker", daemon=True)
        self._t.start()

    def _send(self, obj):
        data = pickle.dumps(obj, protocol=4)
        with self._wlock:
            self._w.write(struct.pack("<I", len(data)) + data)

    def _run(self, cam_index, model):
        try:
            from core import gesture_worker
            gesture_worker.run(cam_index, model, send_fn=self._send, stop=self._stop, max_fps=20)   # shares JARVIS's CPU
            self._code = 0
        except Exception as e:
            self._code = 1
            import traceback; traceback.print_exc()          # visible in the terminal
            try: self._send({"fatal": f"built-in hand tracker failed: {e}", "code": 6})
            except Exception: pass
        finally:
            try: self._w.close()                      # reader sees EOF
            except Exception: pass

    def poll(self):
        return None if self._t.is_alive() else (self._code if self._code is not None else 0)

    def wait(self, timeout=None):
        self._t.join(timeout)
        if self._t.is_alive():
            raise subprocess.TimeoutExpired("builtin-tracker", timeout)
        return self.poll()

    def terminate(self):
        self._stop.set()
        try: self.stdout.close()                       # unblocks a writer waiting on a full pipe
        except Exception: pass

    kill = terminate


class GestureEngine:
    HOLD_POSES = ("open_palm", "fist", "thumbs_up", "thumbs_down", "peace", "rock", "point", "three",
                  "four", "ok", "love", "call_me")
    def __init__(
        self,
        on_gesture: Callable[[str, str], None],
        on_hand: Callable[[dict], None] | None = None,
        on_preview: Callable[[str], None] | None = None,
        on_status: Callable[[str], None] | None = None,
        on_air_mouse: Callable[[bool], None] | None = None,
        on_camera: Callable[[str, str], None] | None = None,
    ):
        self.on_gesture   = on_gesture
        self.on_hand      = on_hand or (lambda d: None)
        self.on_preview   = on_preview or (lambda s: None)
        self.on_status    = on_status or (lambda s: print(f"[Gesture] {s}"))
        self.on_air_mouse = on_air_mouse or (lambda b: None)
        self.on_camera    = on_camera or (lambda state, msg: None)
        self.camera_state = "off"

        self.enabled   = bool(settings.get("gestures.enabled", True))
        self.awake     = True
        self.air_mouse = False
        self.available = True
        self.status    = "idle"

        self._thread: threading.Thread | None = None
        self._run      = False
        self._proc     = None
        self._stalled  = ""
        self._last_msg_t = 0.0
        self._stall_timeout = 45.0
        # "auto": separate tracker process, falling back to the built-in tracker if the process
        # can't start on this PC. "process" / "builtin" force one mode.
        pref = str(settings.get("gestures.engine", "auto") or "auto").lower()
        self._mode = "builtin" if pref in ("builtin", "inline") else "process"
        self._mode_locked = pref != "auto"
        self._builtin_marker = BASE_DIR / "logs" / "builtin_tracker.running"
        self._builtin_blocked = False
        try:                                    # JARVIS closed unexpectedly while the built-in tracker ran?
            if self._builtin_marker.exists():
                self._builtin_blocked = True
                self._builtin_marker.unlink()
        except Exception:
            pass
        if self._builtin_blocked and settings.get("gestures.auto_mode") == "builtin":
            settings.set("gestures.auto_mode", "process")
        if not self._mode_locked and not self._builtin_blocked and settings.get("gestures.auto_mode") == "builtin":
            self._mode = "builtin"              # this PC needed the built-in tracker last time
        self._reset_tracking()

    # ── public control ───────────────────────────────────────────────────────
    def start(self):
        if self._thread:
            return
        self._run = True
        self._thread = threading.Thread(target=self._loop, name="GestureEngine", daemon=True)
        self._thread.start()

    def stop(self):
        self._run = False
        try:
            self._builtin_marker.unlink()
        except Exception:
            pass

    def set_enabled(self, on: bool):
        self.enabled = bool(on)
        settings.set("gestures.enabled", self.enabled)
        if not on and self.air_mouse:
            self.set_air_mouse(False)

    def set_awake(self, awake: bool):
        self.awake = awake
        if not awake and self.air_mouse:
            self.set_air_mouse(False)

    def set_air_mouse(self, on: bool):
        if on == self.air_mouse:
            return
        if on and not self.available:
            self.on_status("ERR: air mouse needs gesture tracking (mediapipe + webcam), which is unavailable.")
            return
        self.air_mouse = on
        self._fx.reset(); self._fy.reset()
        self._release_drag()
        self.on_air_mouse(on)

    @property
    def consent(self) -> bool:
        return bool(settings.get("gestures.camera_consent", False))

    @property
    def wants_camera(self) -> bool:
        if not self.enabled or not self.available or not self.consent:
            return False
        return self.awake or bool(settings.get("gestures.active_in_standby", False))

    def _set_camera(self, state: str, msg: str = ""):
        if state != self.camera_state or msg:
            self.camera_state = state
            try:
                self.on_camera(state, msg)
            except Exception:
                pass

    def _air_toggle_pose(self) -> str:
        mapping = settings.get("gestures.mapping", {}) or {}
        return next((g for g, a in mapping.items() if a == "toggle_air_mouse"), "three")

    # ── internals ────────────────────────────────────────────────────────────
    def _reset_tracking(self):
        self._pose        = "none"
        self._pose_since  = 0.0
        self._pose_fired  = False
        self._hold_anchor = None
        self._hist: deque = deque(maxlen=24)
        self._last_swipe  = 0.0
        self._last_fire   = 0.0
        self._fx, self._fy = OneEuro(1.4, 0.9), OneEuro(1.4, 0.9)
        self._pinching    = False
        self._pinch_t0    = 0.0
        self._pinch_pos   = None
        self._dragging    = False
        self._scroll_y    = None

    def _ensure_model(self) -> bool:
        if MODEL_PATH.exists() and MODEL_PATH.stat().st_size > 1_000_000:
            return True
        try:
            MODELS_DIR.mkdir(parents=True, exist_ok=True)
            self.on_status("Downloading hand-tracking model (≈7 MB, one time)…")
            tmp = MODEL_PATH.with_suffix(".part")
            with urllib.request.urlopen(MODEL_URL, timeout=30) as r, open(tmp, "wb") as f:
                while True:
                    chunk = r.read(65536)
                    if not chunk:
                        break
                    f.write(chunk)
            if tmp.stat().st_size < 1_000_000:
                raise RuntimeError("download incomplete")
            tmp.replace(MODEL_PATH)
            self.on_status("Hand-tracking model ready.")
            return True
        except Exception as e:
            self.on_status(f"ERR: could not download hand model ({e}). "
                           f"Put hand_landmarker.task in {MODELS_DIR}")
            return False

    def _camera_index(self) -> int:
        idx = settings.get("gestures.camera_index")
        if idx is None:
            idx = api_config().get("camera_index", 0)
        try:
            return int(idx)
        except Exception:
            return 0

    # ── tracker worker process ───────────────────────────────────────────────
    def _start_worker(self) -> bool:
        if not self._ensure_model():
            self.available = False
            return False
        cam = self._camera_index()
        if self._mode == "builtin":
            try:
                self._builtin_marker.parent.mkdir(parents=True, exist_ok=True)
                self._builtin_marker.write_text(str(os.getpid()))
            except Exception:
                pass
            self._proc = _BuiltinTracker(cam, str(MODEL_PATH))
            self._worker_log_path = "the terminal window"
        else:
            cmd = [sys.executable, "-m", "core.gesture_worker", str(cam), str(MODEL_PATH), str(os.getpid())]
            # stdin is NOT a pipe (see gesture_worker._watch_parent) and stderr goes to a log file,
            # so the worker never touches a console handle it doesn't own.
            log_dir = BASE_DIR / "logs"
            log_dir.mkdir(parents=True, exist_ok=True)
            self._worker_log_path = log_dir / "gesture_worker.log"
            try:
                self._worker_log = open(self._worker_log_path, "w", encoding="utf-8", errors="replace")
            except Exception:
                self._worker_log = subprocess.DEVNULL
            env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1", GLOG_minloglevel="2", TF_CPP_MIN_LOG_LEVEL="2")
            kw = {"cwd": str(BASE_DIR), "stdin": subprocess.DEVNULL, "stdout": subprocess.PIPE,
                  "stderr": self._worker_log, "env": env}
            if _OS == "Windows":
                kw["creationflags"] = 0x08000000          # CREATE_NO_WINDOW
            try:
                self._proc = subprocess.Popen(cmd, **kw)
            except Exception as e:
                self.on_status(f"ERR: could not start the hand tracker ({e})")
                if self._switch_to_builtin(f"the tracker process could not start ({e})"):
                    return self._start_worker()
                self._set_camera("error", str(e))
                return False
        self._set_camera("starting")
        self._stalled = ""
        self._last_msg_t = time.time()
        self._last_worker_status = "starting the hand tracker"
        proc = self._proc

        def watchdog():
            # a tracker that stops reporting progress for 45 s while starting is stuck
            # (normal start-up sends a status at least every ~6 s)
            while self._proc is proc and self.camera_state == "starting":
                time.sleep(2.0)
                if self._proc is proc and self.camera_state == "starting" and time.time() - self._last_msg_t > self._stall_timeout:
                    self._stalled = self._last_worker_status
                    try: proc.kill()
                    except Exception: pass
                    return
        threading.Thread(target=watchdog, name="TrackerWatchdog", daemon=True).start()
        return True

    def _switch_to_builtin(self, why: str) -> bool:
        if self._mode == "builtin" or self._mode_locked or self._builtin_blocked:
            return False
        self._mode = "builtin"
        self.on_status(f"Hand tracker: {why} — switching to the built-in tracker.")
        return True

    def _read_msg(self):
        out = self._proc.stdout
        head = out.read(4)
        if len(head) < 4:
            return None
        n = struct.unpack("<I", head)[0]
        data = out.read(n)
        if len(data) < n:
            return None
        return pickle.loads(data)

    def _close_camera(self):
        global _shared_jpeg
        p = getattr(self, "_proc", None)
        if p is not None:
            self._proc = None
            try:
                p.stdin.close()
            except Exception:
                pass
            try:
                p.terminate()
                p.wait(timeout=2)
            except Exception:
                try: p.kill()
                except Exception: pass
            with _shared_lock:
                _shared_jpeg = None
            self.on_hand({"present": False, "air": self.air_mouse, "hands": []})
            self.on_preview("")
        if self.camera_state not in ("error",):
            self._set_camera("off" if self.consent or not self.enabled else "no-consent")

    def _loop(self):
        while self._run:
            try:
                self._loop_inner()
            except Exception as e:                       # never let the thread die silently
                self._frame_error(e)
                self._close_camera()
                time.sleep(1.0)
        self._close_camera()

    def _loop_inner(self):
        global _shared_jpeg, _shared_time
        crashes: deque = deque(maxlen=4)
        fail_wait = 0.0
        while self._run:
            if not self.wants_camera:
                self._close_camera()
                if self.enabled and self.available and not self.consent:
                    self._set_camera("no-consent")
                time.sleep(0.25)
                continue
            if time.time() < fail_wait:
                time.sleep(0.25)
                continue
            if getattr(self, "_proc", None) is None and not self._start_worker():
                fail_wait = time.time() + 30
                continue

            msg = self._read_msg()
            if msg is None:                                   # worker exited / crashed
                code = self._proc.poll() if self._proc else None
                if code is None and self._proc:
                    try: code = self._proc.wait(timeout=2)
                    except Exception: code = "?"
                self._close_camera()
                if not self.wants_camera:
                    continue
                if self._stalled:
                    stuck, self._stalled = self._stalled, ""
                    if self._switch_to_builtin(f"the tracker process got stuck at “{stuck.rstrip('…')}”"):
                        fail_wait = 0
                        continue                              # retry right away in built-in mode
                    self.on_status(f"ERR: camera did not start (stuck at: {stuck.rstrip('…')}). "
                                   f"Details: {self._worker_log_path}. Retrying in 30 s.")
                    self._set_camera("error", f"stuck at: {stuck}")
                    fail_wait = time.time() + 30
                    continue
                if self.camera_state == "starting" and self._mode == "process" and \
                        self._switch_to_builtin(f"the tracker process exited during start-up (exit {code})"):
                    fail_wait = 0
                    continue
                crashes.append(time.time())
                if len(crashes) >= 4 and crashes[-1] - crashes[0] < 120:
                    self.available = False
                    self.on_status(f"ERR: hand tracker keeps crashing (exit {code}) — gesture control turned off. "
                                   "JARVIS keeps running; try closing other apps or another camera index.")
                    continue
                self.on_status(f"ERR: hand tracker stopped (exit {code}) — restarting it. JARVIS is unaffected.")
                fail_wait = time.time() + 2
                continue

            self._last_msg_t = time.time()
            if "fatal" in msg:
                self.on_status("ERR: " + msg["fatal"])
                self._set_camera("error", msg["fatal"])
                if msg.get("code") in (3, 4):                  # missing mediapipe / bad model → stop trying
                    self.available = False
                self._close_camera()
                fail_wait = time.time() + 10
                continue
            if "camera" in msg:                              # remember the camera that actually works
                try:
                    if settings.get("gestures.camera_index") != int(msg["camera"]):
                        settings.set("gestures.camera_index", int(msg["camera"]))
                except Exception:
                    pass
                continue
            if "status" in msg:
                self._last_worker_status = msg["status"]
                self.on_status(msg["status"])
                if self.camera_state == "starting" and not msg["status"].startswith(("ERR", "Camera ")):
                    self._set_camera("starting", msg["status"])   # live progress in the camera box
                continue

            if self.camera_state != "live":
                self._set_camera("live")
                if not self._mode_locked:          # remember what works on this PC → instant start next time
                    try:
                        if settings.get("gestures.auto_mode") != self._mode:
                            settings.set("gestures.auto_mode", self._mode)
                    except Exception:
                        pass
            if msg.get("full"):
                with _shared_lock:
                    _shared_jpeg, _shared_time = msg["full"], time.time()
            try:
                hands = msg.get("hands")
                if hands is None and msg.get("lm"):
                    hands = [{"lm": msg["lm"], "side": "Unknown", "score": 1.0}]
                hands = hands or []
                lm = np.array(hands[0]["lm"], dtype=np.float64) if hands else None
                self._process(lm, int(msg.get("fps", 0)), hands)
            except Exception as e:
                self._frame_error(e)
            if msg.get("jpg") and settings.get("gestures.show_preview", True):
                self.on_preview("data:image/jpeg;base64," + base64.b64encode(msg["jpg"]).decode())

    def _frame_error(self, e: Exception):
        now = time.time()
        if now - getattr(self, "_last_err_t", 0) > 5:          # don't flood the log
            self._last_err_t = now
            import traceback
            traceback.print_exc()
            self.on_status(f"ERR: gesture frame skipped ({type(e).__name__}: {e})")

    # ── per-frame gesture logic ──────────────────────────────────────────────
    @staticmethod
    def _hand_summary(h: dict) -> dict:
        arr = np.asarray(h["lm"], dtype=np.float64)
        return {"lm": np.round(arr, 4).tolist(), "side": h.get("side", "Unknown"),
                "score": float(h.get("score", 1.0)), "pose": classify_pose(arr),
                "pinchRatio": round(float(pinch_ratio(arr)), 3)}

    def _process(self, lm: np.ndarray | None, fps: int, hands: list | None = None):
        now = time.time()
        if lm is None:
            if self._pose != "none":
                self._release_drag()
                self._pose, self._pose_fired, self._hold_anchor = "none", False, None
                self._hist.clear(); self._scroll_y = None
            self.on_hand({"present": False, "air": self.air_mouse, "fps": fps, "hands": []})
            return

        pose  = classify_pose(lm)
        palm  = lm[[0, 5, 9, 13, 17], :2].mean(axis=0)
        ratio = pinch_ratio(lm)
        self._hist.append((now, float(palm[0]), float(palm[1]), pose))

        # pose change → restart hold timer
        if pose != self._pose:
            self._pose, self._pose_since, self._pose_fired = pose, now, False
            self._hold_anchor = palm.copy()

        hold_s   = float(settings.get("gestures.hold_seconds", 0.7))
        progress = 0.0
        moved    = float(np.linalg.norm(palm - self._hold_anchor)) if self._hold_anchor is not None else 1
        if moved > 0.06:                                   # hand drifting → not a deliberate hold
            self._pose_since, self._hold_anchor = now, palm.copy()

        swiped = False if self.air_mouse else self._check_swipe(now)

        holdable = pose in self.HOLD_POSES and not swiped and now - self._last_swipe > 0.6
        if self.air_mouse and pose != self._air_toggle_pose():
            holdable = False                                # in air-mouse only the exit pose is a hold gesture
        if holdable and not self._pose_fired:
            progress = min(1.0, (now - self._pose_since) / hold_s)
            if progress >= 1.0 and now - self._last_fire > 1.0:
                self._pose_fired, self._last_fire = True, now
                self._fire(pose)

        cursor = None
        if self.air_mouse:
            cursor = self._air_mouse(lm, pose, ratio, now)

        summaries = []
        for h in (hands or [{"lm": lm}]):
            try:
                summaries.append(self._hand_summary(h))
            except Exception:
                pass
        self.on_hand({
            "present": True,
            "hands": summaries,
            "lm": np.round(lm, 4).tolist(),
            "pose": pose,
            "hold": round(progress, 3),
            "pinch": ratio < 0.3,
            "pinchRatio": round(ratio, 3),
            "palm": [round(float(palm[0]), 4), round(float(palm[1]), 4)],
            "air": self.air_mouse,
            "cursor": cursor,
            "fps": fps,
        })

    def _check_swipe(self, now: float) -> bool:
        if now - self._last_swipe < 0.9 or len(self._hist) < 4:
            return False
        recent = [h for h in self._hist if now - h[0] <= 0.38]
        if len(recent) < 4:
            return False
        open_frames = sum(1 for h in recent if h[3] in ("open_palm", "four", "unknown"))
        if open_frames < len(recent) * 0.6:
            return False
        dx = recent[-1][1] - recent[0][1]
        dy = recent[-1][2] - recent[0][2]
        name = None
        if abs(dx) > 0.24 and abs(dx) > 1.8 * abs(dy):
            name = "swipe_right" if dx > 0 else "swipe_left"
        elif abs(dy) > 0.22 and abs(dy) > 1.8 * abs(dx):
            name = "swipe_down" if dy > 0 else "swipe_up"
        if name:
            self._last_swipe = now
            self._hist.clear()
            self._pose_since = now
            self._fire(name)
            return True
        return False

    def _fire(self, gesture: str):
        action = (settings.get("gestures.mapping", {}) or {}).get(gesture, "none")
        if not self.awake and action not in ("wake", "wake_or_unmute"):
            return                                   # in standby only a wake gesture counts
        if self.air_mouse and gesture == self._air_toggle_pose():
            action = "toggle_air_mouse"
        if action == "toggle_air_mouse":
            self.set_air_mouse(not self.air_mouse)
        try:
            self.on_gesture(gesture, action)
        except Exception as e:
            print(f"[Gesture] handler error: {e}")

    # ── air mouse ────────────────────────────────────────────────────────────
    def _pyautogui(self):
        try:
            import pyautogui
            pyautogui.FAILSAFE = False
            pyautogui.PAUSE = 0
            return pyautogui
        except Exception:
            return None

    def _release_drag(self):
        if self._dragging:
            pg = self._pyautogui()
            if pg:
                try: pg.mouseUp()
                except Exception: pass
        self._dragging = False
        self._pinching = False

    def _air_mouse(self, lm, pose, ratio, now):
        pg = self._pyautogui()
        if pg is None:
            return None
        sw, sh = pg.size()
        speed = max(0.6, float(settings.get("gestures.air_mouse_speed", 1.5)))
        span_x, span_y = 0.62 / speed, 0.52 / speed
        anchor = (lm[5, :2] + lm[9, :2] + lm[0, :2] * 0.5) / 2.5          # knuckles: steady during pinch
        nx = (anchor[0] - (0.5 - span_x / 2)) / span_x
        ny = (anchor[1] - (0.52 - span_y / 2)) / span_y
        nx = self._fx(min(1.0, max(0.0, nx)), now)
        ny = self._fy(min(1.0, max(0.0, ny)), now)

        # fist → scroll
        if pose == "fist":
            y = float(anchor[1])
            if self._scroll_y is not None:
                dy = y - self._scroll_y
                if abs(dy) > 0.012:
                    try: pg.scroll(int(-dy * 2600))
                    except Exception: pass
                    self._scroll_y = y
            else:
                self._scroll_y = y
            return [round(float(nx), 4), round(float(ny), 4)]
        self._scroll_y = None

        # pinch hysteresis
        if not self._pinching and ratio < 0.24:
            self._pinching, self._pinch_t0, self._pinch_pos = True, now, (nx, ny)
        elif self._pinching and ratio > 0.36:
            if self._dragging:
                try: pg.mouseUp()
                except Exception: pass
                self._dragging = False
            elif now - self._pinch_t0 < 0.35:
                try: pg.click()
                except Exception: pass
            self._pinching = False
        if self._pinching and not self._dragging and now - self._pinch_t0 >= 0.35:
            try: pg.mouseDown()
            except Exception: pass
            self._dragging = True

        # freeze the cursor during the first instant of a pinch so clicks land where aimed
        if self._pinching and not self._dragging and now - self._pinch_t0 < 0.2 and self._pinch_pos:
            nx, ny = self._pinch_pos
        try:
            pg.moveTo(int(nx * (sw - 3)) + 1, int(ny * (sh - 3)) + 1, _pause=False)
        except TypeError:
            pg.moveTo(int(nx * (sw - 3)) + 1, int(ny * (sh - 3)) + 1)
        except Exception:
            pass
        return [round(float(nx), 4), round(float(ny), 4)]
