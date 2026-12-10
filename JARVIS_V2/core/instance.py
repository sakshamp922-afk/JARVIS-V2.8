"""
Single-instance guard + tiny localhost command channel.

Running JARVIS listens on 127.0.0.1:<ipc_port>. The clap launcher (or a second
`python main.py`) sends one line — PING / WAKE / SLEEP / SHOW — instead of
starting a duplicate copy that would fight over the mic and camera.
"""
from __future__ import annotations

import socket
import threading
from typing import Callable

HOST = "127.0.0.1"


def send_command(cmd: str, port: int, timeout: float = 0.6) -> str | None:
    """Send a command to a running instance. Returns its reply or None if nobody is listening."""
    try:
        with socket.create_connection((HOST, port), timeout=timeout) as s:
            s.sendall((cmd.strip().upper() + "\n").encode())
            s.settimeout(timeout)
            return s.recv(64).decode(errors="ignore").strip() or "OK"
    except OSError:
        return None


def is_running(port: int) -> bool:
    return send_command("PING", port) == "PONG"


class InstanceServer:
    def __init__(self, port: int, handler: Callable[[str], None]):
        self.port    = port
        self.handler = handler
        self._sock: socket.socket | None = None

    def start(self) -> bool:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):      # Windows: REUSEADDR would allow duplicates
                s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            else:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind((HOST, self.port))
            s.listen(4)
        except OSError as e:
            print(f"[IPC] ⚠️ could not bind port {self.port}: {e}")
            return False
        self._sock = s
        threading.Thread(target=self._serve, name="IPC", daemon=True).start()
        return True

    def _serve(self):
        while self._sock:
            try:
                conn, _ = self._sock.accept()
            except OSError:
                break
            with conn:
                try:
                    conn.settimeout(1.0)
                    cmd = conn.recv(64).decode(errors="ignore").strip().upper()
                    if cmd == "PING":
                        conn.sendall(b"PONG\n")
                        continue
                    conn.sendall(b"OK\n")
                    if cmd:
                        self.handler(cmd)
                except OSError:
                    pass
