"""Load KEY=VALUE pairs from a `.env` file in the JARVIS folder into os.environ (existing vars win)."""
from __future__ import annotations

import os
from pathlib import Path


def load_env(path: Path) -> list[str]:
    loaded = []
    if not path.exists():
        return loaded
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip().removeprefix("export ").strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v
            loaded.append(k)
    return loaded
