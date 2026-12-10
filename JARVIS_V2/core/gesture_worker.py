"""
Hand-tracking worker — runs in its OWN process.

MediaPipe and OpenCV are native (C++) libraries. If they ever crash (driver
glitch, low memory, an unsupported Python build) they take the whole process
down with no Python traceback. Running them here means a crash only kills this
worker; JARVIS keeps running and simply restarts it.

    python -m core.gesture_worker <camera_index> <model_path>

Protocol (stdout, binary): repeated  [4-byte little-endian length][pickle]
messages:  {"hands": [{"lm": [[x,y,z]*21], "side": "Left"|"Right", "score": float}, …],
            "lm": first hand | None, "fps": int, "jpg": bytes|None, "full": bytes|None}
           {"status": "text"}     {"fatal": "text", "code": int}
The worker exits when JARVIS (parent PID) is gone, when a write fails, or on fatal errors.
`run()` is also used in-process by GestureEngine's built-in fallback mode.
"""
from __future__ import annotations

import os
import pickle
import platform
import struct
import sys
import threading
import time

_out = None                 # protocol stream (set up only when running as a separate process)


def _proc_send(obj) -> None:
    data = pickle.dumps(obj, protocol=4)
    _out.write(struct.pack("<I", len(data)) + data)


send = _proc_send           # replaced by run(send=…) — every helper below uses the module-level name


def _watch_parent(ppid: int):
    """Exit when JARVIS is gone. Polls the parent PID — it must NOT read stdin: on Windows a
    thread blocked in a synchronous read on a pipe makes GetFileType() on that handle block,
    and native DLLs (OpenCV / MediaPipe) call it while loading → the import hangs forever."""
    try:
        import psutil
    except Exception:
        return
    while True:
        time.sleep(2.0)
        try:
            if not psutil.pid_exists(ppid):
                os._exit(0)
        except Exception:
            return


def _try_camera(cv2, idx, be, timeout=6.0):
    """Open one camera with one driver in a helper thread. Some drivers (virtual cameras,
    IR/Windows-Hello cameras) block forever inside read(); the timeout stops that from
    freezing gesture control — we simply move on to the next camera."""
    box = {}

    def run():
        cap = None
        try:
            cap = cv2.VideoCapture(idx, be)
            if not cap.isOpened():
                cap.release(); return
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
            cap.set(cv2.CAP_PROP_FPS, 30)
            t0 = time.time()
            while time.time() - t0 < timeout - 1:
                ok, frame = cap.read()
                if ok and frame is not None and frame.size and frame.std() > 1.0:   # a real picture, not a black/blank frame
                    box["cap"] = cap
                    return
                time.sleep(0.05)
            cap.release()
        except Exception:
            try: cap and cap.release()
            except Exception: pass

    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(timeout)
    return box.get("cap")


def _open_camera(cv2, preferred: int):
    """Try the preferred camera with each capture driver, then the other cameras.
    A camera only counts once it delivers a real frame."""
    system = platform.system()
    if system == "Windows":
        backends = [("DirectShow", cv2.CAP_DSHOW), ("Media Foundation", cv2.CAP_MSMF), ("default", cv2.CAP_ANY)]
    elif system == "Darwin":
        backends = [("AVFoundation", cv2.CAP_AVFOUNDATION), ("default", cv2.CAP_ANY)]
    else:
        backends = [("V4L2", getattr(cv2, "CAP_V4L2", cv2.CAP_ANY)), ("default", cv2.CAP_ANY)]
    indexes = [preferred] + [i for i in (0, 1, 2, 3) if i != preferred]
    for idx in indexes:
        for name, be in backends:
            send({"status": f"Opening camera {idx} ({name})…"})
            cap = _try_camera(cv2, idx, be)
            if cap is not None:
                return cap, idx
    return None, preferred


def run(cam_index: int, model: str, send_fn=None, stop: threading.Event | None = None, max_fps: float | None = None):
    """The tracking loop. Used by the separate worker process (default) and by the built-in
    fallback mode inside JARVIS. Messages go through send_fn; `stop` ends the loop cleanly."""
    global send
    if send_fn is not None:
        send = send_fn
    stop = stop or threading.Event()
    is_worker_process = send_fn is None

    send({"status": "Loading hand-tracking libraries (first start can take ~20 s)…"})
    t0 = time.time()
    try:
        print("[worker] importing cv2…", flush=True)
        import cv2
        print(f"[worker] cv2 {cv2.__version__} in {time.time() - t0:.1f}s; importing mediapipe…", flush=True)
        import mediapipe as mp
        from mediapipe.tasks.python import vision
        from mediapipe.tasks.python.core.base_options import BaseOptions
    except Exception as e:
        send({"fatal": f"gesture control needs mediapipe + opencv — pip install mediapipe opencv-python ({e})", "code": 3})
        return

    print(f"[worker] mediapipe {getattr(mp, '__version__', '?')} loaded after {time.time() - t0:.1f}s", flush=True)
    send({"status": "Loading the hand model…"})
    try:
        landmarker = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=model),
            running_mode=vision.RunningMode.VIDEO,
            num_hands=2,
            min_hand_detection_confidence=0.6,
            min_hand_presence_confidence=0.55,
            min_tracking_confidence=0.55,
        ))
    except Exception as e:
        send({"fatal": f"could not load the hand model ({e})", "code": 4})
        return

    cap, cam_index = _open_camera(cv2, cam_index)
    if cap is None:
        send({"fatal": f"no working camera found (tried camera {cam_index} with every Windows driver). "
                       "Close other apps using the webcam (Zoom, Teams, Camera, browser tabs, another JARVIS) and "
                       "check Settings → Privacy → Camera → 'Let desktop apps access your camera'.", "code": 2})
        return
    if is_worker_process:
        try:
            import faulthandler
            faulthandler.cancel_dump_traceback_later()
        except Exception:
            pass
    print(f"[worker] camera {cam_index} online", flush=True)
    send({"camera": cam_index})
    send({"status": f"Camera {cam_index} online — gesture control active."})

    try:
        _track(cv2, mp, landmarker, cap, cam_index, stop, max_fps)
    finally:
        try: cap.release()
        except Exception: pass
        try: landmarker.close()
        except Exception: pass


def _track(cv2, mp, landmarker, cap, cam_index, stop, max_fps=None):
    ts_ms, frame_no, misses = 0, 0, 0
    fps_t, fps_n, fps = time.time(), 0, 0
    min_dt = 1.0 / max_fps if max_fps else 0.0      # built-in (in-JARVIS) mode: leave CPU time for the voice
    t_last = 0.0
    while not stop.is_set():
        ok, frame = cap.read()                      # always read, so the camera never lags behind
        if not ok or frame is None:
            misses += 1
            if misses > 30:
                send({"fatal": f"camera {cam_index} stopped sending frames", "code": 5})
                return
            time.sleep(0.05)
            continue
        misses = 0
        if min_dt:                                  # …but only analyse up to max_fps frames per second
            now = time.monotonic()
            if now - t_last < min_dt:
                continue
            t_last = now
        frame_no += 1
        fps_n += 1
        if time.time() - fps_t >= 1.0:
            fps, fps_n, fps_t = fps_n, 0, time.time()

        mirrored = cv2.flip(frame, 1)
        rgb = cv2.cvtColor(mirrored, cv2.COLOR_BGR2RGB)
        ts_ms = max(ts_ms + 1, int(time.monotonic() * 1000))
        hands = []
        try:
            res = landmarker.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), ts_ms)
            for i, marks in enumerate(res.hand_landmarks or []):
                side, score = "Unknown", 0.0
                try:
                    cat = res.handedness[i][0]
                    side, score = cat.category_name, float(cat.score)
                except Exception:
                    pass
                hands.append({"lm": [[float(p.x), float(p.y), float(p.z)] for p in marks],
                              "side": side, "score": round(score, 3)})
        except Exception as e:
            send({"status": f"ERR: hand tracking frame failed: {e}"})

        msg = {"hands": hands, "lm": hands[0]["lm"] if hands else None, "fps": fps, "jpg": None, "full": None}
        if frame_no % 3 == 0:
            ok, buf = cv2.imencode(".jpg", cv2.resize(mirrored, (256, 192), interpolation=cv2.INTER_AREA),
                                   [cv2.IMWRITE_JPEG_QUALITY, 62])
            if ok:
                msg["jpg"] = buf.tobytes()
        if frame_no % 15 == 0:               # occasional full frame for "look at my camera"
            ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
            if ok:
                msg["full"] = buf.tobytes()
        try:
            send(msg)
        except (BrokenPipeError, OSError):
            return                            # parent went away


def _process_main():
    """Separate-process entry:  python -m core.gesture_worker <camera> <model> [parent_pid]"""
    global _out
    # fd 1 is reserved for the binary protocol; anything libraries print goes to stderr (a log file)
    _out = os.fdopen(os.dup(1), "wb", buffering=0)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    import faulthandler
    faulthandler.enable()                                  # native crash → stack trace in logs/gesture_worker.log
    faulthandler.dump_traceback_later(120, exit=False)     # start-up hang → where it is stuck
    print(f"[worker] python {sys.version.split()[0]} · {sys.executable}", flush=True)
    cam_index = int(sys.argv[1]) if len(sys.argv) > 1 else 0
    model = sys.argv[2] if len(sys.argv) > 2 else ""
    if len(sys.argv) > 3 and sys.argv[3].isdigit():
        threading.Thread(target=_watch_parent, args=(int(sys.argv[3]),), daemon=True).start()
    try:
        run(cam_index, model)
    except (BrokenPipeError, OSError):
        pass                                               # JARVIS went away
    finally:
        try:
            _out.flush()
        except Exception:
            pass


if __name__ == "__main__":
    _process_main()
