"""
JARVIS clap launcher — a tiny background listener (≈1 % CPU, no window).

Double-clap and JARVIS opens. If JARVIS is already running (even hidden in
standby) the launcher just wakes it; while JARVIS is running the launcher
releases the microphone and lets JARVIS's own clap detector take over.

    python clap_launcher.py          run in the background
    python clap_launcher.py --test   calibration mode: prints every clap it hears

Use install_autostart.py to start it automatically when you log in.
"""
from __future__ import annotations

import os
import subprocess
import sys
import time
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))

LOG_DIR = BASE / "logs"
if sys.stdout is None or not hasattr(sys.stdout, "write"):          # pythonw: no console
    LOG_DIR.mkdir(exist_ok=True)
    sys.stdout = sys.stderr = open(LOG_DIR / "clap_launcher.log", "a", encoding="utf-8", buffering=1)

import numpy as np                                  # noqa: E402
import sounddevice as sd                            # noqa: E402

from core.clap_detector import ClapDetector         # noqa: E402
from core.instance import is_running, send_command  # noqa: E402
from core.settings import settings                  # noqa: E402

SR, BLOCK = 16000, 512
TEST = "--test" in sys.argv


def _python_for_jarvis() -> str:
    """Prefer python.exe (not pythonw) so libraries that write to stdout don't crash."""
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe":
        cand = exe.with_name("python.exe")
        if cand.exists():
            return str(cand)
    return str(exe)


def launch_or_wake(port: int):
    if is_running(port):
        send_command("WAKE", port)
        print(time.strftime("[%H:%M:%S]"), "JARVIS already running — woke it.")
        return
    LOG_DIR.mkdir(exist_ok=True)
    log = open(LOG_DIR / "jarvis.log", "a", encoding="utf-8")
    kwargs = {"cwd": str(BASE), "stdout": log, "stderr": subprocess.STDOUT}
    if os.name == "nt":
        kwargs["creationflags"] = 0x08000000 | 0x00000200      # CREATE_NO_WINDOW | NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    subprocess.Popen([_python_for_jarvis(), str(BASE / "main.py"), "--wake"], **kwargs)
    print(time.strftime("[%H:%M:%S]"), "Launched JARVIS.")
    for _ in range(60):                                         # wait until it's up (max 30 s)
        if is_running(port):
            break
        time.sleep(0.5)


def main():
    port = int(settings.get("ipc_port", 47391))
    triggered = {"flag": False}

    def on_claps(n):
        triggered["flag"] = True
        print(time.strftime("[%H:%M:%S]"), f"👏 x{n} detected")

    det = ClapDetector(SR, sensitivity=settings.get("clap.sensitivity", 0.55),
                       claps_needed=settings.get("clap.claps_to_wake", 2), on_claps=on_claps,
                       on_single_clap=(lambda p: print(f"  clap  (peak {p:.2f})")) if TEST else None)

    print("JARVIS clap launcher armed —", "TEST MODE (nothing will launch)" if TEST else "double-clap to open JARVIS")
    last_floor_print = 0.0
    while True:
        # step aside while JARVIS itself is running — it has its own clap detector
        if not TEST and is_running(port):
            time.sleep(2.0)
            continue
        if not settings.get("clap.enabled", True) and not TEST:
            time.sleep(5.0)
            continue
        try:
            with sd.InputStream(samplerate=SR, channels=1, dtype="int16", blocksize=BLOCK,
                                callback=lambda d, f, t, s: det.process(d[:, 0].copy())):
                checked = time.time()
                while True:
                    time.sleep(0.05)
                    if triggered["flag"]:
                        break
                    if TEST and time.time() - last_floor_print > 3:
                        last_floor_print = time.time()
                        print(f"  noise floor {det.noise_floor:.4f}  (sensitivity {det.sensitivity:.2f})")
                    if not TEST and time.time() - checked > 2.0:
                        checked = time.time()
                        if is_running(port):        # JARVIS started some other way
                            break
        except Exception as e:
            print("mic error:", e, "— retrying in 5 s")
            time.sleep(5)
            continue

        if triggered["flag"]:
            triggered["flag"] = False
            if not TEST:
                launch_or_wake(port)
            time.sleep(1.0)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
