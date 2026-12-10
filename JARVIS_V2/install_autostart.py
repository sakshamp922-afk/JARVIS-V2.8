r"""
Make JARVIS start with your PC — v2.7 "always on".

    python install_autostart.py               JARVIS starts HIDDEN at every login in standby:
                                              say "Jarvis", double-clap, or open your palm
                                              and it wakes instantly. Keeps running in the
                                              background until you shut the PC down. (default)
    python install_autostart.py --phone       also start the Twilio call-answering agent
                                              (+ public tunnel) at login. Needs the TWILIO
                                              keys in .env — see .env.example.
    python install_autostart.py --clap-launcher
                                              legacy mode: only the tiny clap launcher starts
                                              at login and JARVIS opens on the first double-clap.
    python install_autostart.py --visible     JARVIS starts at login with its window open
    python install_autostart.py --remove      uninstall everything JARVIS installed

Check / change any time:
    Windows : folder  %APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup
    macOS   : ~/Library/LaunchAgents/com.jarvis.*.plist
    Linux   : ~/.config/autostart/jarvis-*.desktop
"""
from __future__ import annotations

import os
import platform
import subprocess
import sys
from pathlib import Path

BASE   = Path(__file__).resolve().parent
SYSTEM = platform.system()

APP_NAME    = "JARVIS"
PHONE_NAME  = "JARVIS Phone Agent"
LEGACY_NAME = "JARVIS Clap Launcher"


def _mode() -> str:
    if "--clap-launcher" in sys.argv:
        return "clap"
    if "--visible" in sys.argv:
        return "visible"
    return "standby"


def _jarvis_args() -> list[str]:
    return [str(BASE / "main.py")] + ([] if _mode() == "visible" else ["--standby"])


def _phone_args() -> list[str]:
    return [str(BASE / "phone_agent.py"), "--tunnel"]


def _pyw() -> str:
    """pythonw.exe when available (no console window), else python."""
    exe = Path(sys.executable)
    if os.name == "nt":
        cand = exe.with_name("pythonw.exe")
        if cand.exists():
            return str(cand)
    return str(exe)


def _vbs(path: Path, py: str, args: list[str], window: int = 0) -> None:
    argstr = " ".join('""' + a + '""' for a in args)
    path.write_text(
        'Set sh = CreateObject("WScript.Shell")\r\n'
        'sh.CurrentDirectory = "' + str(BASE) + '"\r\n'
        'sh.Run """' + py + '"" ' + argstr + '", ' + str(window) + ', False\r\n',
        encoding="utf-8",
    )


def _windows(remove: bool):
    startup = Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"
    files = {
        APP_NAME:    (_pyw(), _jarvis_args()),
        PHONE_NAME:  (str(Path(sys.executable)), _phone_args()),
        LEGACY_NAME: (_pyw(), [str(BASE / "clap_launcher.py")]),
    }
    if remove:
        gone = 0
        for name in files:
            vbs = startup / (name + ".vbs")
            if vbs.exists():
                vbs.unlink()
                gone += 1
                print("Removed " + str(vbs))
        if not gone:
            print("Nothing JARVIS installed was found there.")
        return

    py, args = files[APP_NAME]
    vbs = startup / (APP_NAME + ".vbs")
    _vbs(vbs, py, args, window=7 if _mode() == "visible" else 0)
    print("Installed -> " + str(vbs))
    print("Mode: " + _mode() + " — JARVIS will start "
          + ("with its window open" if _mode() == "visible"
             else 'hidden, waiting for "Jarvis" or a double clap')
          + " at every login.")

    if "--phone" in sys.argv:
        py, args = files[PHONE_NAME]
        pvbs = startup / (PHONE_NAME + ".vbs")
        _vbs(pvbs, py, args, window=0)
        print("Installed -> " + str(pvbs))
        print("The call agent + its tunnel will start hidden too (needs cloudflared or ngrok on PATH).")

    print("Starting it now as well…")
    subprocess.Popen(["wscript.exe", str(vbs)], cwd=str(BASE))


def _plist(path: Path, label: str, args: list[str], keepalive: bool) -> None:
    argstr = "".join("<string>" + str(a) + "</string>" for a in args)
    logs = BASE / "logs"
    logs.mkdir(exist_ok=True)
    path.write_text("""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>""" + label + """</string>
  <key>ProgramArguments</key><array><string>""" + sys.executable + "</string>" + argstr + """</array>
  <key>WorkingDirectory</key><string>""" + str(BASE) + """</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><""" + ("true" if keepalive else "false") + """"/>
  <key>StandardOutPath</key><string>""" + str(logs / (label + ".log")) + """</string>
  <key>StandardErrorPath</key><string>""" + str(logs / (label + ".log")) + """</string>
</dict></plist>
""", encoding="utf-8")


def _mac(remove: bool):
    d = Path.home() / "Library" / "LaunchAgents"
    entries = {
        "com.jarvis.assistant":    [sys.executable, *_jarvis_args()],
        "com.jarvis.phone":        [sys.executable, *_phone_args()],
        "com.jarvis.claplauncher": [sys.executable, str(BASE / "clap_launcher.py")],
    }
    if remove:
        for label in entries:
            plist = d / (label + ".plist")
            subprocess.run(["launchctl", "unload", str(plist)], capture_output=True)
            plist.unlink(missing_ok=True)
        print("Removed JARVIS launch agents.")
        return
    d.mkdir(parents=True, exist_ok=True)
    main_label = "com.jarvis.assistant"
    _plist(d / (main_label + ".plist"), main_label, entries[main_label], keepalive=False)
    print("Installed -> " + str(d / (main_label + ".plist")))
    print("Mode: " + _mode())
    if "--phone" in sys.argv:
        _plist(d / "com.jarvis.phone.plist", "com.jarvis.phone",
               entries["com.jarvis.phone"], keepalive=True)
        print("Phone agent launch agent installed too.")
    subprocess.run(["launchctl", "load", str(d / (main_label + ".plist"))])
    print("macOS will ask for microphone permission the first time — allow it.")


def _linux(remove: bool):
    ad = Path.home() / ".config" / "autostart"
    entries = {
        "jarvis-assistant":     [sys.executable, *_jarvis_args()],
        "jarvis-phone":         [sys.executable, *_phone_args()],
        "jarvis-clap-launcher": [sys.executable, str(BASE / "clap_launcher.py")],
    }
    if remove:
        for name in entries:
            (ad / (name + ".desktop")).unlink(missing_ok=True)
        print("Removed JARVIS autostart entries.")
        return
    ad.mkdir(parents=True, exist_ok=True)
    name = "jarvis-assistant"
    cmd = " ".join('"' + a + '"' for a in entries[name])
    (ad / (name + ".desktop")).write_text(
        "[Desktop Entry]\nType=Application\nName=JARVIS\n"
        + "Exec=sh -c 'cd \"" + str(BASE) + "\" && " + cmd + "'\n"
        "X-GNOME-Autostart-enabled=true\nNoDisplay=true\n", encoding="utf-8")
    print("Installed -> " + str(ad / (name + ".desktop")) + "  (mode: " + _mode() + ")")
    if "--phone" in sys.argv:
        cmd = " ".join('"' + a + '"' for a in entries["jarvis-phone"])
        (ad / "jarvis-phone.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=JARVIS Phone Agent\n"
            + "Exec=sh -c 'cd \"" + str(BASE) + "\" && " + cmd + "'\n"
            "X-GNOME-Autostart-enabled=true\nNoDisplay=true\n", encoding="utf-8")
        print("Phone agent autostart installed too.")
    subprocess.Popen(entries[name], cwd=str(BASE), start_new_session=True,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


if __name__ == "__main__":
    remove = "--remove" in sys.argv
    {"Windows": _windows, "Darwin": _mac}.get(SYSTEM, _linux)(remove)
