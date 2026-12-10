"""
JARVIS Mark XL — holographic 3D interface.

A PyQt6 window that hosts a Three.js / WebGL scene (web/index.html) through
QtWebEngine and talks to it over QWebChannel. The public `JarvisUI` API is a
superset of the classic one, so every action module that calls
`player.write_log(...)` keeps working unchanged.

If QtWebEngine is missing, main.py falls back to ui_classic.py automatically.
"""
from __future__ import annotations

import json
import os
import platform
import sys
import threading
import time
from pathlib import Path

from core.settings import API_FILE, BASE_DIR, CONFIG_DIR, settings   # (no Qt inside — safe before the flags)


def _chromium_flags() -> str:
    """Chromium flags must be set before QtWebEngine starts.
    v2.3: --enable-zero-copy is gone (a known cause of black flicker on some Windows drivers).
    Safe mode (turned on automatically after two graphics-card resets, or in ⚙ CONFIG) also stops
    forcing the GPU on drivers Chromium has blocklisted as unstable."""
    custom = str(settings.get("graphics.chromium_flags", "") or "").strip()
    if custom:
        return custom
    if settings.get("graphics.safe_mode", False):
        return "--enable-unsafe-swiftshader --disable-gpu-rasterization"
    return "--ignore-gpu-blocklist --enable-gpu-rasterization --enable-unsafe-swiftshader"


os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", _chromium_flags())

from PyQt6.QtCore import (QEvent, QFile, QIODevice, QObject, Qt, QTimer, QUrl,
                          pyqtSignal, pyqtSlot)
from PyQt6.QtGui import (QAction, QColor, QIcon, QKeySequence, QPainter, QPen,
                         QPixmap, QRadialGradient, QShortcut)
from PyQt6.QtWebChannel import QWebChannel
from PyQt6.QtWebEngineCore import QWebEnginePage, QWebEngineScript, QWebEngineSettings
from PyQt6.QtWebEngineWidgets import QWebEngineView
from PyQt6.QtWidgets import (QApplication, QFileDialog, QMainWindow, QMenu,
                             QSystemTrayIcon, QWidget)

from core.sys_metrics import get_metrics

WEB_DIR = BASE_DIR / "web"
_OS     = platform.system()

_EXT_TO_CAT = {
    **dict.fromkeys(["jpg", "jpeg", "png", "gif", "webp", "bmp", "tiff", "svg", "ico"], "image"),
    **dict.fromkeys(["mp4", "avi", "mov", "mkv", "wmv", "flv", "webm", "m4v"], "video"),
    **dict.fromkeys(["mp3", "wav", "ogg", "m4a", "aac", "flac", "wma", "opus"], "audio"),
    **dict.fromkeys(["pdf"], "pdf"),
    **dict.fromkeys(["doc", "docx"], "word"),
    **dict.fromkeys(["xls", "xlsx", "ods"], "excel"),
    **dict.fromkeys(["ppt", "pptx"], "pptx"),
    **dict.fromkeys(["py", "js", "ts", "jsx", "tsx", "html", "css", "java", "c", "cpp",
                     "cs", "go", "rs", "rb", "php", "swift", "kt", "sh", "sql", "lua"], "code"),
    **dict.fromkeys(["zip", "rar", "tar", "gz", "7z", "bz2", "xz"], "archive"),
    **dict.fromkeys(["txt", "md", "rst", "log"], "text"),
    **dict.fromkeys(["csv", "tsv", "json", "xml"], "data"),
}


def _fmt_size(size: int) -> str:
    for unit, div in (("GB", 1024 ** 3), ("MB", 1024 ** 2), ("KB", 1024)):
        if size >= div:
            return f"{size / div:.1f} {unit}"
    return f"{size} B"


def _json_default(o):
    """numpy scalars / arrays → plain Python (json can't encode them natively)."""
    if hasattr(o, "tolist"):
        return o.tolist()
    if hasattr(o, "item"):
        return o.item()
    return str(o)


def _log_kind(text: str) -> str:
    tl = text.lower()
    if tl.startswith("you:"):    return "you"
    if tl.startswith("jarvis:"): return "ai"
    if tl.startswith("file:"):   return "file"
    if tl.startswith("gesture:") or tl.startswith("clap:"): return "gesture"
    if tl.startswith("err") or "error" in tl[:40] or "failed" in tl[:60]: return "err"
    return "sys"


# ═════════════════════════════════════════════════════════════════════════════
class Bridge(QObject):
    """Everything the web page can see / call. Lives on the GUI thread."""

    stateChanged = pyqtSignal(str)
    logAdded     = pyqtSignal(str, str)
    caption      = pyqtSignal(str, str)
    metrics      = pyqtSignal(str)
    levels       = pyqtSignal(float, float)
    hand         = pyqtSignal(str)
    preview      = pyqtSignal(str)
    gesture      = pyqtSignal(str, str)
    event        = pyqtSignal(str, str)
    settingsChanged = pyqtSignal(str)
    fileInfo     = pyqtSignal(str)

    def __init__(self, win: "MainWindow"):
        super().__init__()
        self.win = win

    @pyqtSlot()
    def ready(self):                       self.win._on_page_ready()
    @pyqtSlot(str)
    def sendText(self, text):              self.win._send_text(text)
    @pyqtSlot()
    def toggleMute(self):                  self.win._toggle_mute()
    @pyqtSlot()
    def wake(self):                        self.win._ui_action("wake")
    @pyqtSlot()
    def sleep(self):                       self.win._ui_action("sleep")
    @pyqtSlot()
    def stopSpeaking(self):                self.win._ui_action("stop_speaking")
    @pyqtSlot()
    def toggleGestures(self):              self.win._ui_action("toggle_gestures")
    @pyqtSlot()
    def toggleClap(self):                  self.win._ui_action("toggle_clap")
    @pyqtSlot(bool)
    def setCameraConsent(self, allow):     self.win._ui_action("camera_consent", {"allow": bool(allow)})
    @pyqtSlot()
    def toggleAirMouse(self):              self.win._ui_action("toggle_air_mouse")
    @pyqtSlot()
    def browseFile(self):                  self.win._browse_file()
    @pyqtSlot()
    def clearFile(self):                   self.win._clear_file()
    @pyqtSlot(str, str, str)
    def saveSetup(self, g, o, os_name):    self.win._save_setup(g, o, os_name)
    @pyqtSlot(str)
    def saveSettings(self, js):            self.win._save_settings(js)
    @pyqtSlot()
    def toggleFullscreen(self):            self.win._toggle_fullscreen()
    @pyqtSlot()
    def quitApp(self):                     self.win._quit()
    @pyqtSlot(str)
    def openUrl(self, url):
        """Only called when the user explicitly clicks 'Open ↗' on a source — never by research itself."""
        from PyQt6.QtGui import QDesktopServices
        if url.startswith(("https://", "http://")):
            QDesktopServices.openUrl(QUrl(url))

    # ── in-app research workspace (→ core/research/service.py handle_ui) ─────
    @pyqtSlot(str, str)
    def startResearch(self, query, depth):  self.win._ui_action("research_start", {"query": str(query)[:500], "depth": str(depth)})
    @pyqtSlot(str)
    def cancelResearch(self, job):         self.win._ui_action("research_cancel", {"job": str(job)})
    @pyqtSlot(str, int)
    def retrySource(self, job, idx):       self.win._ui_action("research_retry", {"job": str(job), "index": int(idx)})
    @pyqtSlot(str)
    def reanalyze(self, job):              self.win._ui_action("research_reanalyze", {"job": str(job)})
    @pyqtSlot(str)
    def saveReport(self, job):             self.win._ui_action("research_save", {"job": str(job)})
    @pyqtSlot(str)
    def loadResearch(self, job):           self.win._ui_action("research_load", {"job": str(job)})
    @pyqtSlot()
    def researchHistory(self):             self.win._ui_action("research_history", {})
    @pyqtSlot(str, int)
    def sourceContent(self, job, idx):     self.win._ui_action("research_source", {"job": str(job), "index": int(idx)})
    @pyqtSlot(str, str)
    def gfxEvent(self, kind, info):        self.win._gfx_event(str(kind), str(info))


class _Page(QWebEnginePage):
    def javaScriptConsoleMessage(self, level, message, line, source):
        if level == QWebEnginePage.JavaScriptConsoleMessageLevel.ErrorMessageLevel:
            print(f"[UI-JS] ❌ {message}  ({Path(source).name}:{line})")

    def acceptNavigationRequest(self, url, nav_type, is_main_frame):
        # never let a dropped file / link replace the HUD
        if is_main_frame and nav_type != QWebEnginePage.NavigationType.NavigationTypeReload \
                and url.isLocalFile() and not url.toLocalFile().endswith("index.html"):
            return False
        # the dashboard never navigates away to a website (research results are rendered in-app;
        # sources open externally only via the explicit "Open ↗" button → Bridge.openUrl)
        if url.scheme() in ("http", "https"):
            return False
        return super().acceptNavigationRequest(url, nav_type, is_main_frame)

    def createWindow(self, _type):
        return None          # block window.open / target=_blank popups


def _make_icon(color: str = "#00d4ff") -> QIcon:
    px = QPixmap(64, 64)
    px.fill(Qt.GlobalColor.transparent)
    p = QPainter(px)
    p.setRenderHint(QPainter.RenderHint.Antialiasing)
    g = QRadialGradient(32, 32, 30)
    g.setColorAt(0.0, QColor("#ffffff"))
    g.setColorAt(0.35, QColor(color))
    g.setColorAt(1.0, QColor(0, 0, 0, 0))
    p.setBrush(g); p.setPen(Qt.PenStyle.NoPen)
    p.drawEllipse(2, 2, 60, 60)
    p.setPen(QPen(QColor(color), 3)); p.setBrush(Qt.BrushStyle.NoBrush)
    p.drawEllipse(6, 6, 52, 52)
    p.end()
    return QIcon(px)


# ═════════════════════════════════════════════════════════════════════════════
class MainWindow(QMainWindow):
    # cross-thread signals (worker threads → GUI thread)
    _sig_log     = pyqtSignal(str)
    _sig_state   = pyqtSignal(str)
    _sig_caption = pyqtSignal(str, str)
    _sig_levels  = pyqtSignal(float, float)
    _sig_hand    = pyqtSignal(str)
    _sig_preview = pyqtSignal(str)
    _sig_gesture = pyqtSignal(str, str)
    _sig_event   = pyqtSignal(str, str)
    _sig_awake   = pyqtSignal(bool)
    _sig_mute    = pyqtSignal(bool)
    _sig_call    = pyqtSignal(str)

    def __init__(self):
        super().__init__()
        self.setWindowTitle("J.A.R.V.I.S — MARK XL")
        self.setWindowIcon(_make_icon())
        self.setMinimumSize(900, 600)
        self.resize(1360, 820)
        scr = QApplication.primaryScreen().availableGeometry()
        self.move(scr.x() + (scr.width() - 1360) // 2, scr.y() + (scr.height() - 820) // 2)
        self.setStyleSheet("QMainWindow { background: #00050a; }")

        self.on_text_command = None
        self.on_ui_action    = None        # callback(name: str, payload: dict)
        self._muted          = False
        self._awake          = True
        self._state          = "INITIALISING"
        self._current_file: str | None = None
        self._page_ready     = False
        self._pending: list[tuple] = []
        self._quitting       = False

        # ── web view ────────────────────────────────────────────────────────
        self.view = QWebEngineView(self)
        self.page = _Page(self.view)
        self.page.setBackgroundColor(QColor("#02010a"))
        self._gfx_resets = 0
        # the page's display process can die (driver crash, out of memory): reload instead of a black window
        self.page.renderProcessTerminated.connect(self._on_render_crash)
        self.view.setPage(self.page)
        s = self.page.settings()
        for attr in ("LocalContentCanAccessFileUrls", "WebGLEnabled", "Accelerated2dCanvasEnabled",
                     "JavascriptEnabled", "LocalContentCanAccessRemoteUrls"):
            if hasattr(QWebEngineSettings.WebAttribute, attr):
                s.setAttribute(getattr(QWebEngineSettings.WebAttribute, attr), True)
        self.view.setContextMenuPolicy(Qt.ContextMenuPolicy.NoContextMenu)

        self.bridge  = Bridge(self)
        self.channel = QWebChannel(self.page)
        self.channel.registerObject("bridge", self.bridge)
        self.page.setWebChannel(self.channel)
        self._inject_qwebchannel()

        self.setCentralWidget(self.view)
        self.view.setAcceptDrops(True)
        self.view.installEventFilter(self)
        self.view.loadFinished.connect(lambda _ok: self._hook_drop_targets())
        self.view.load(QUrl.fromLocalFile(str(WEB_DIR / "index.html")))

        # ── signals ─────────────────────────────────────────────────────────
        self._sig_log.connect(self._emit_log)
        self._sig_state.connect(self._apply_state)
        self._sig_caption.connect(lambda w, t: self._push("caption", w, t))
        self._sig_levels.connect(lambda a, b: self._page_ready and self.bridge.levels.emit(a, b))
        self._sig_hand.connect(lambda j: self._page_ready and self.bridge.hand.emit(j))
        self._sig_preview.connect(lambda d: self._page_ready and self.bridge.preview.emit(d))
        self._sig_gesture.connect(lambda g, a: self._push("gesture", g, a))
        self._sig_event.connect(lambda n, p: self._push("event", n, p))
        self._sig_awake.connect(self._apply_awake)
        self._sig_mute.connect(self._set_muted)
        self._sig_call.connect(lambda n: {"fullscreen": self._toggle_fullscreen}.get(n, lambda: None)())
        settings.on_change(lambda snap: self._sig_event.emit("__settings__", json.dumps(snap)))

        # ── timers ──────────────────────────────────────────────────────────
        self._metrics = get_metrics()
        self._mt = QTimer(self); self._mt.timeout.connect(self._push_metrics); self._mt.start(1500)

        # ── shortcuts ───────────────────────────────────────────────────────
        for key, fn in (("F4", self._toggle_mute), ("F11", self._toggle_fullscreen),
                        ("F6", lambda: self._ui_action("toggle_gestures")),
                        ("F7", lambda: self._ui_action("sleep" if self._awake else "wake")),
                        ("F8", lambda: self._ui_action("toggle_air_mouse")),
                        ("Escape", self._exit_fullscreen)):
            sc = QShortcut(QKeySequence(key), self)
            sc.setContext(Qt.ShortcutContext.ApplicationShortcut)
            sc.activated.connect(fn)

        # ── tray ────────────────────────────────────────────────────────────
        self.tray = None
        if QSystemTrayIcon.isSystemTrayAvailable():
            self.tray = QSystemTrayIcon(_make_icon(), self)
            self.tray.setToolTip("J.A.R.V.I.S — double-clap to wake")
            m = QMenu()
            self._act_wake = QAction("Wake JARVIS", self, triggered=lambda: self._ui_action("wake"))
            self._act_sleep = QAction("Standby", self, triggered=lambda: self._ui_action("sleep"))
            self._act_mute = QAction("Mute microphone", self, triggered=self._toggle_mute)
            m.addAction(self._act_wake); m.addAction(self._act_sleep); m.addAction(self._act_mute)
            m.addSeparator()
            m.addAction(QAction("Quit", self, triggered=self._quit))
            self.tray.setContextMenu(m)
            self.tray.activated.connect(self._tray_clicked)
            self.tray.show()
            self._tray_menu = m

        self._ready = self._check_config()

    # ── web plumbing ─────────────────────────────────────────────────────────
    def _inject_qwebchannel(self):
        f = QFile(":/qtwebchannel/qwebchannel.js")
        if not f.open(QIODevice.OpenModeFlag.ReadOnly):
            print("[UI] ⚠️ qwebchannel.js resource not found")
            return
        src = bytes(f.readAll()).decode("utf-8")
        f.close()
        script = QWebEngineScript()
        script.setName("qwebchannel")
        script.setSourceCode(src)
        script.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentCreation)
        script.setWorldId(QWebEngineScript.ScriptWorldId.MainWorld)
        script.setRunsOnSubFrames(False)
        self.page.scripts().insert(script)

    def _push(self, kind: str, *args):
        if not self._page_ready:
            self._pending.append((kind, args))
            return
        if kind == "log":          self.bridge.logAdded.emit(*args)
        elif kind == "caption":    self.bridge.caption.emit(*args)
        elif kind == "gesture":    self.bridge.gesture.emit(*args)
        elif kind == "event":
            if args[0] == "__settings__":
                self.bridge.settingsChanged.emit(args[1])
            else:
                self.bridge.event.emit(*args)

    def _on_page_ready(self):
        self._page_ready = True
        self.bridge.settingsChanged.emit(json.dumps(settings.all()))
        self.bridge.event.emit("platform", json.dumps({"os": _OS}))
        self.bridge.event.emit("awake" if self._awake else "asleep", "{}")
        self.bridge.event.emit("mute", json.dumps({"muted": self._muted}))
        self.bridge.stateChanged.emit("MUTED" if self._muted else self._state)
        if not self._ready:
            self.bridge.event.emit("setup", json.dumps(self._existing_keys()))
        for kind, args in self._pending:
            self._push(kind, *args)
        self._pending.clear()
        self._push_metrics()

    def _hook_drop_targets(self):
        for w in [self.view, *self.view.findChildren(QWidget)]:
            w.setAcceptDrops(True)
            w.installEventFilter(self)

    def eventFilter(self, obj, ev):
        t = ev.type()
        if t in (QEvent.Type.DragEnter, QEvent.Type.DragMove):
            if ev.mimeData().hasUrls():
                ev.acceptProposedAction()
                if t == QEvent.Type.DragEnter:
                    self._push("event", "drag", "enter")
                return True
        elif t == QEvent.Type.DragLeave:
            self._push("event", "drag", "leave")
        elif t == QEvent.Type.Drop:
            self._push("event", "drag", "leave")
            urls = ev.mimeData().urls() if ev.mimeData().hasUrls() else []
            if urls:
                path = urls[0].toLocalFile()
                if path and Path(path).is_file():
                    self._set_file(path)
                ev.acceptProposedAction()
                return True
        return super().eventFilter(obj, ev)

    # ── state / logs ─────────────────────────────────────────────────────────
    # ── graphics health (v2.3) ───────────────────────────────────────────────
    def _gfx_log(self, line: str):
        print(f"[JARVIS] 🖥  {line}")
        try:
            logs = BASE_DIR / "logs"; logs.mkdir(exist_ok=True)
            with open(logs / "graphics.log", "a", encoding="utf-8") as f:
                f.write(time.strftime("%Y-%m-%d %H:%M:%S  ") + line + "\n")
        except Exception:
            pass

    def _gfx_event(self, kind: str, info: str):
        try:
            d = json.loads(info or "{}")
        except Exception:
            d = {}
        gpu = d.get("gpu") or "unknown GPU"
        if kind == "info":
            self._gfx_log(f"graphics: {gpu} · quality {d.get('level')}"
                          + (" · SOFTWARE drawing (graphics card not used)" if d.get("software") else "")
                          + (" · safe mode" if settings.get("graphics.safe_mode", False) else ""))
        elif kind == "lost":
            self._gfx_resets += 1
            self._gfx_log(f"graphics card reset #{self._gfx_resets} ({gpu}, quality {d.get('level')})")
            if self._gfx_resets >= 2 and not settings.get("graphics.safe_mode", False):
                if settings.get("holo.auto_protect", False):          # only when the user allowed automatic changes
                    settings.set("graphics.safe_mode", True)
                    self._emit_log("ERR: The graphics card reset twice — safe graphics mode is ON from the next start "
                                   "(⚙ CONFIG → Safe graphics mode to change).")
                elif self._gfx_resets == 2:
                    self._emit_log("ERR: The graphics card reset twice. If the screen keeps flickering, close other apps "
                                   "or turn on ⚙ CONFIG → Safe graphics mode.")
        elif kind == "restored":
            self._gfx_log(f"graphics restored — quality now {d.get('level')}")
        elif kind == "stuck":
            self._gfx_log("graphics did not come back — reloading the interface in a lighter mode")

    def _on_render_crash(self, status, code):
        if self._quitting:
            return
        self._gfx_log(f"interface process stopped ({getattr(status, 'name', status)}, code {code}) — reloading it")
        self._page_ready = False                      # queue messages until the reloaded page says ready()
        QTimer.singleShot(1200, self.view.reload)

    def _emit_log(self, text: str):
        self._push("log", _log_kind(text), text)

    def _apply_state(self, state: str):
        if state not in ("MUTED",):
            self._state = state
        if self._page_ready:
            self.bridge.stateChanged.emit("MUTED" if (self._muted and state != "SPEAKING") else state)

    def _push_metrics(self):
        if not self._page_ready:
            return
        snap = self._metrics.snapshot()
        try:
            import psutil
            snap["uptime"] = time.time() - psutil.boot_time()
            snap["procs"]  = len(psutil.pids())
        except Exception:
            pass
        self.bridge.metrics.emit(json.dumps(snap))

    # ── actions ──────────────────────────────────────────────────────────────
    def _ui_action(self, name: str, payload: dict | None = None):
        if self.on_ui_action:
            threading.Thread(target=self.on_ui_action, args=(name, payload or {}), daemon=True).start()

    def _send_text(self, txt: str):
        txt = (txt or "").strip()
        if not txt:
            return
        self._emit_log(f"You: {txt}")
        if not self._awake:
            self._ui_action("wake")
        if self.on_text_command:
            threading.Thread(target=self.on_text_command, args=(txt,), daemon=True).start()

    def _set_muted(self, muted: bool):
        if muted == self._muted:
            return
        self._muted = muted
        if self.tray:
            self._act_mute.setText("Unmute microphone" if muted else "Mute microphone")
        self._push("event", "mute", json.dumps({"muted": muted}))
        self._emit_log("SYS: Microphone muted." if muted else "SYS: Microphone active.")
        self._apply_state("MUTED" if muted else ("LISTENING" if self._awake else "STANDBY"))

    def _toggle_mute(self):
        self._set_muted(not self._muted)

    def _apply_awake(self, awake: bool):
        self._awake = awake
        self._push("event", "awake" if awake else "asleep", "{}")
        if awake:
            if self.isHidden() or self.isMinimized():
                self.showNormal()
            self.setWindowState((self.windowState() & ~Qt.WindowState.WindowMinimized)
                                | Qt.WindowState.WindowActive)
            self.raise_(); self.activateWindow()
        else:
            if settings.get("hide_window_on_sleep", True):
                QTimer.singleShot(1400, self._tuck_away)     # let the power-down animation play
        if self.tray:
            self.tray.setToolTip("J.A.R.V.I.S — " + ("online" if awake else "standby · double-clap to wake"))

    def _tuck_away(self):
        if self._awake or self._quitting:
            return
        if self.tray:
            self.hide()
            self.tray.showMessage("J.A.R.V.I.S", "Standing by. Double-clap or use the tray icon to wake me.",
                                  QSystemTrayIcon.MessageIcon.Information, 2500)
        else:
            self.showMinimized()

    def _tray_clicked(self, reason):
        if reason in (QSystemTrayIcon.ActivationReason.Trigger, QSystemTrayIcon.ActivationReason.DoubleClick):
            if self._awake:
                self.showNormal(); self.raise_(); self.activateWindow()
            else:
                self._ui_action("wake")

    def _toggle_fullscreen(self):
        self.showNormal() if self.isFullScreen() else self.showFullScreen()

    def _exit_fullscreen(self):
        if self.isFullScreen():
            self.showNormal()

    def closeEvent(self, e):
        self._quit()
        e.accept()

    def _quit(self):
        print("[JARVIS] 🔴 Window closed — shutting down.")
        self._quitting = True
        if self.on_ui_action:
            try: self.on_ui_action("quit", {})
            except Exception: pass
        if self.tray:
            self.tray.hide()
        QApplication.quit()
        threading.Timer(1.5, lambda: os._exit(0)).start()

    # ── files ────────────────────────────────────────────────────────────────
    def _browse_file(self):
        path, _ = QFileDialog.getOpenFileName(
            self, "Select a file for JARVIS", str(Path.home()),
            "All Files (*.*);;Images (*.jpg *.jpeg *.png *.gif *.webp *.bmp *.svg);;"
            "Documents (*.pdf *.docx *.txt *.md *.pptx);;Data (*.csv *.xlsx *.json *.xml);;"
            "Code (*.py *.js *.ts *.html *.css *.java *.cpp *.go);;"
            "Audio (*.mp3 *.wav *.ogg *.m4a *.aac *.flac);;Video (*.mp4 *.avi *.mov *.mkv *.wmv *.webm);;"
            "Archives (*.zip *.rar *.tar *.gz *.7z)")
        if path:
            self._set_file(path)

    def _set_file(self, path: str):
        p = Path(path)
        self._current_file = path
        size = _fmt_size(p.stat().st_size)
        info = {"name": p.name, "path": str(p), "size": size,
                "ext": p.suffix.lstrip(".").upper() or "FILE",
                "cat": _EXT_TO_CAT.get(p.suffix.lower().lstrip("."), "unknown")}
        if self._page_ready:
            self.bridge.fileInfo.emit(json.dumps(info))
        self._emit_log(f"FILE: {p.name} ({size}) loaded")
        if self.on_text_command:
            msg = (f"[FILE_UPLOADED] path={path} | name={p.name} | type={p.suffix.lstrip('.')} | "
                   f"size={size} | Briefly tell the user you can see the file '{p.name}' ({size}) "
                   f"has been uploaded and ask what they'd like to do with it.")
            threading.Thread(target=self.on_text_command, args=(msg,), daemon=True).start()

    def _clear_file(self):
        self._current_file = None
        if self._page_ready:
            self.bridge.fileInfo.emit("")

    # ── setup / settings ─────────────────────────────────────────────────────
    def _existing_keys(self) -> dict:
        try:
            d = json.loads(API_FILE.read_text(encoding="utf-8"))
        except Exception:
            d = {}
        detected = {"darwin": "mac", "windows": "windows"}.get(_OS.lower(), "linux")
        return {"has_gemini": bool(d.get("gemini_api_key")),
                "has_openrouter": bool(d.get("openrouter_api_key")),
                "os": d.get("os_system") or detected, "detected": detected}

    def _check_config(self) -> bool:
        try:
            d = json.loads(API_FILE.read_text(encoding="utf-8"))
            return bool(d.get("gemini_api_key")) and bool(d.get("os_system"))          # OpenRouter is optional
        except Exception:
            return False

    def _save_setup(self, gemini: str, openrouter: str, os_name: str):
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        try:
            data = json.loads(API_FILE.read_text(encoding="utf-8"))
        except Exception:
            data = {}
        if gemini.strip():
            data["gemini_api_key"] = gemini.strip()
        if openrouter.strip():
            data["openrouter_api_key"] = openrouter.strip()
        data["os_system"] = os_name or data.get("os_system", "windows")
        API_FILE.write_text(json.dumps(data, indent=4), encoding="utf-8")
        self._ready = self._check_config()
        if self._ready:
            self._push("event", "setup_done", "{}")
            self._emit_log(f"SYS: Initialised. OS={data['os_system'].upper()}. JARVIS online.")
        else:
            self._push("event", "setup", json.dumps(self._existing_keys()))

    def _save_settings(self, js: str):
        try:
            patch = json.loads(js)
        except Exception:
            return
        settings.update(patch)
        self._ui_action("settings", patch)


# ═════════════════════════════════════════════════════════════════════════════
class _RootShim:
    def __init__(self, app: QApplication):
        self._app = app

    def mainloop(self):
        self._app.exec()

    def protocol(self, *_):
        pass


class JarvisUI:
    """Thread-safe facade used by main.py and every action module (`player`)."""

    def __init__(self, face_path: str = "", size=None):
        QApplication.setAttribute(Qt.ApplicationAttribute.AA_ShareOpenGLContexts, True)
        self._app = QApplication.instance() or QApplication(sys.argv)
        self._app.setStyle("Fusion")
        self._app.setQuitOnLastWindowClosed(False)
        self._win = MainWindow()
        if ("--standby" in sys.argv or settings.get("start_in_standby", False)) and "--wake" not in sys.argv:
            self._win._awake = False
        else:
            self._win.show()
        self.root = _RootShim(self._app)
        self._last_levels = 0.0
        self._last_hand   = 0.0

    # — classic API —
    @property
    def muted(self) -> bool:
        return self._win._muted

    @muted.setter
    def muted(self, v: bool):
        self._win._sig_mute.emit(bool(v))

    @property
    def current_file(self) -> str | None:
        return self._win._current_file

    @property
    def on_text_command(self):
        return self._win.on_text_command

    @on_text_command.setter
    def on_text_command(self, cb):
        self._win.on_text_command = cb

    def set_state(self, state: str):
        self._win._sig_state.emit(state)

    def write_log(self, text: str):
        self._win._sig_log.emit(str(text))

    def wait_for_api_key(self):
        while not self._win._ready:
            time.sleep(0.1)

    def start_speaking(self):
        self.set_state("SPEAKING")

    def stop_speaking(self):
        if not self.muted:
            self.set_state("LISTENING")

    # — Mark XL additions —
    @property
    def on_ui_action(self):
        return self._win.on_ui_action

    @on_ui_action.setter
    def on_ui_action(self, cb):
        self._win.on_ui_action = cb

    @property
    def awake(self) -> bool:
        return self._win._awake

    def set_awake(self, awake: bool):
        self._win._sig_awake.emit(bool(awake))

    def set_levels(self, mic: float, out: float):
        now = time.monotonic()
        if now - self._last_levels >= 1 / 40:          # cap at 40 fps
            self._last_levels = now
            self._win._sig_levels.emit(float(mic), float(out))

    def caption(self, who: str, text: str):
        self._win._sig_caption.emit(who, text)

    def hand_update(self, data: dict):
        self._win._sig_hand.emit(json.dumps(data, separators=(",", ":"), default=_json_default))

    def preview_frame(self, data_url: str):
        self._win._sig_preview.emit(data_url)

    def gesture_event(self, gesture: str, action: str):
        self._win._sig_gesture.emit(gesture, action)

    def toggle_fullscreen(self):
        self._win._sig_call.emit("fullscreen")

    def notify(self, name: str, payload: dict | None = None):
        self._win._sig_event.emit(name, json.dumps(payload or {}))
