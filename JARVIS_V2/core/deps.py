"""
Self-repair for the Mark XL extras.

The 3D interface needs PyQt6-WebEngine and gesture control needs mediapipe +
opencv. If they're missing, main.py calls ensure_mark_xl_deps() which installs
them with pip (once) and restarts JARVIS, so the user never lands in the
classic fallback UI without knowing why.

Disable with:  python main.py --no-autoinstall
"""
from __future__ import annotations

import importlib
import subprocess
import sys

# import name -> pip packages that provide it
_CHECKS = [
    ("PyQt6.QtWebEngineWidgets", ["PyQt6", "PyQt6-WebEngine"]),   # upgraded together so versions match
    ("mediapipe",                ["mediapipe"]),
    ("cv2",                      ["opencv-python"]),
    ("pyautogui",                ["pyautogui"]),
    ("bs4",                      ["beautifulsoup4"]),            # in-app research: page reader
    ("ddgs",                     ["ddgs"]),                      # in-app research: keyless search fallback
]


def missing_packages() -> tuple[list[str], dict[str, str]]:
    pkgs, errors = [], {}
    for mod, pip_names in _CHECKS:
        try:
            importlib.import_module(mod)
        except Exception as e:                      # ImportError, DLL load failures, version clashes…
            errors[mod] = f"{type(e).__name__}: {e}"
            for p in pip_names:
                if p not in pkgs:
                    pkgs.append(p)
    return pkgs, errors


def ensure_mark_xl_deps() -> None:
    if "--no-autoinstall" in sys.argv or "--deps-installed" in sys.argv:
        return
    pkgs, errors = missing_packages()
    if not pkgs:
        return
    print("\n" + "═" * 64)
    print(" J.A.R.V.I.S  MARK XL — installing missing components")
    for mod, err in errors.items():
        print(f"   • {mod:28s} {err[:70]}")
    print("   (one time only — this can take a few minutes)")
    print("═" * 64 + "\n", flush=True)

    # install in independent groups so one failure (e.g. mediapipe) doesn't block the 3D UI
    groups = [[p for p in ("PyQt6", "PyQt6-WebEngine") if p in pkgs],
              [p for p in pkgs if p not in ("PyQt6", "PyQt6-WebEngine")]]
    installed_any, failed = False, []
    for grp in filter(None, groups):
        cmd = [sys.executable, "-m", "pip", "install", "--upgrade", *grp]
        print("   > pip install --upgrade " + " ".join(grp), flush=True)
        if subprocess.call(cmd) == 0:
            installed_any = True
        else:
            failed.append(" ".join(cmd))

    if failed:
        print("\n⚠️  Some components could not be installed automatically. Run this yourself:")
        for c in failed:
            print("   " + c)
        print(flush=True)
    if not installed_any:
        return
    print("\n✅ Components installed — restarting JARVIS…\n", flush=True)
    rc = subprocess.call([sys.executable, *sys.argv, "--deps-installed"])
    sys.exit(rc)
