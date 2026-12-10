# actions/model_maker.py
"""
"JARVIS, make me a 3D model of a race car" → a real 3D file, opened automatically.

How it works
  1. The helper AI (Gemini / OpenRouter, see or_client.py) designs the object as a JSON list of simple
     solid parts (box, sphere, cylinder, cone, pyramid, torus, wedge, capsule) with position, rotation,
     size and colour. No code from the AI is ever executed: only numbers are read.
  2. Without a working AI key, or if the AI's answer is unusable, a built-in design is used
     (car, house, robot, tree, rocket, plane, chair, table, tower, boat, snowman, lamp…).
  3. This module turns the parts into triangle meshes (numpy) and writes
        <name>.glb  — opens in Windows 3D Viewer, Paint 3D, Blender, any glTF viewer
        <name>.stl  — for 3D printing / slicers
        <name>.json — the design itself, so it can be edited and rebuilt
     into  Documents/JARVIS Models/  (or JARVIS_MODELS_DIR from the .env file).
  4. The .glb is opened with the default app, and the same design is projected as a hologram in the HUD.

Units: Y is up, the model stands on y = 0, and is roughly 2 units tall/long.
"""
from __future__ import annotations

import json
import math
import os
import re
import struct
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

SHAPES = ("box", "sphere", "cylinder", "cone", "pyramid", "torus", "wedge", "capsule")
MAX_PARTS = 120

NAMED_COLOURS = {
    "red": "#e53935", "orange": "#fb8c00", "yellow": "#fdd835", "green": "#43a047", "teal": "#00897b",
    "cyan": "#26c6da", "blue": "#1e88e5", "navy": "#1a237e", "violet": "#8e24aa", "purple": "#8e24aa",
    "magenta": "#d81b60", "pink": "#f48fb1", "white": "#f5f5f5", "black": "#212121", "grey": "#9e9e9e",
    "gray": "#9e9e9e", "silver": "#c0c0c0", "gold": "#d4af37", "brown": "#795548", "wood": "#8d6e63",
}


# ════════════════════════════════════════════════════════════════════════════
# primitives: unit-sized, centred on the origin (box 1×1×1, sphere Ø1, cylinder Ø1×1 …)
# ════════════════════════════════════════════════════════════════════════════
def _box():
    v, n, idx = [], [], []
    for axis in range(3):
        for sign in (-1, 1):
            nrm = [0, 0, 0]; nrm[axis] = sign
            u, w = [(1, 2), (2, 0), (0, 1)][axis]
            base = len(v)
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = [0.0, 0.0, 0.0]; p[axis] = 0.5 * sign; p[u] = 0.5 * a; p[w] = 0.5 * b
                v.append(p); n.append(nrm)
            quad = [base, base + 1, base + 2, base, base + 2, base + 3]
            idx += quad if sign > 0 else [quad[0], quad[2], quad[1], quad[3], quad[5], quad[4]]
    return np.array(v, np.float32), np.array(n, np.float32), np.array(idx, np.uint32)


def _sphere(lat=16, lon=28):
    v, n, idx = [], [], []
    for i in range(lat + 1):
        th = math.pi * i / lat
        for j in range(lon + 1):
            ph = 2 * math.pi * j / lon
            d = [math.sin(th) * math.sin(ph), math.cos(th), math.sin(th) * math.cos(ph)]
            v.append([0.5 * c for c in d]); n.append(d)
    for i in range(lat):
        for j in range(lon):
            a = i * (lon + 1) + j; b = a + lon + 1
            idx += [a, b, a + 1, b, b + 1, a + 1]
    return np.array(v, np.float32), np.array(n, np.float32), np.array(idx, np.uint32)


def _lathe(r_bot, r_top, seg=28, caps=True):
    """Cylinder / cone / pyramid: radius r_bot at y=-0.5, r_top at y=+0.5 (angles match three.js)."""
    v, n, idx = [], [], []
    slope = (r_bot - r_top)  # for side normals
    for i in range(seg + 1):
        a = 2 * math.pi * i / seg
        s, c = math.sin(a), math.cos(a)
        nl = math.hypot(1, slope)
        for y, r in ((-0.5, r_bot), (0.5, r_top)):
            v.append([r * s, y, r * c]); n.append([s / nl, slope / nl, c / nl])
    for i in range(seg):
        a = 2 * i
        idx += [a, a + 2, a + 1, a + 1, a + 2, a + 3]
    if caps:
        for y, r, up in ((-0.5, r_bot, -1), (0.5, r_top, 1)):
            if r <= 0:
                continue
            centre = len(v); v.append([0, y, 0]); n.append([0, up, 0])
            for i in range(seg + 1):
                a = 2 * math.pi * i / seg
                v.append([r * math.sin(a), y, r * math.cos(a)]); n.append([0, up, 0])
            for i in range(seg):
                p, q = centre + 1 + i, centre + 2 + i
                idx += [centre, q, p] if up < 0 else [centre, p, q]
    return np.array(v, np.float32), np.array(n, np.float32), np.array(idx, np.uint32)


def _torus(R=0.375, r=0.125, seg=40, tube=16):
    """Ring lying flat in the XZ plane (three.js TorusGeometry rotated -90° about X)."""
    v, n, idx = [], [], []
    for i in range(seg + 1):
        u = 2 * math.pi * i / seg
        for j in range(tube + 1):
            w = 2 * math.pi * j / tube
            cx, cz = math.cos(u), -math.sin(u)
            d = [math.cos(w) * cx, math.sin(w), math.cos(w) * cz]
            v.append([R * cx + r * d[0], r * d[1], R * cz + r * d[2]]); n.append(d)
    for i in range(seg):
        for j in range(tube):
            a = i * (tube + 1) + j; b = a + tube + 1
            idx += [a, b, a + 1, b, b + 1, a + 1]
    return np.array(v, np.float32), np.array(n, np.float32), np.array(idx, np.uint32)


def _wedge():
    """Triangular prism (roof): triangle (-.5,-.5) (.5,-.5) (0,.5) in XY, extruded z = -.5 … .5."""
    tri = [(-0.5, -0.5), (0.5, -0.5), (0.0, 0.5)]
    v, n, idx = [], [], []
    for z, nz in ((0.5, 1), (-0.5, -1)):
        base = len(v)
        for x, y in tri:
            v.append([x, y, z]); n.append([0, 0, nz])
        idx += [base, base + 1, base + 2] if nz > 0 else [base, base + 2, base + 1]
    for k in range(3):
        (x0, y0), (x1, y1) = tri[k], tri[(k + 1) % 3]
        ex, ey = x1 - x0, y1 - y0; ln = math.hypot(ex, ey)
        nrm = [ey / ln, -ex / ln, 0]
        base = len(v)
        for p in ([x0, y0, 0.5], [x1, y1, 0.5], [x1, y1, -0.5], [x0, y0, -0.5]):
            v.append(p); n.append(nrm)
        idx += [base, base + 2, base + 1, base, base + 3, base + 2]
    return np.array(v, np.float32), np.array(n, np.float32), np.array(idx, np.uint32)


_PRIM_CACHE: dict = {}


def primitive(shape: str):
    if shape not in _PRIM_CACHE:
        _PRIM_CACHE[shape] = {
            "box": _box, "sphere": _sphere, "cylinder": lambda: _lathe(0.5, 0.5),
            "cone": lambda: _lathe(0.5, 0.0), "pyramid": lambda: _lathe(0.5, 0.0, seg=4),
            "torus": _torus, "wedge": _wedge,
        }[shape]()
    return _PRIM_CACHE[shape]


def _rot(deg):
    """Euler XYZ in degrees → matrix, same convention as three.js (R = Rx · Ry · Rz)."""
    x, y, z = (math.radians(float(a)) for a in deg)
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return Rx @ Ry @ Rz


# ════════════════════════════════════════════════════════════════════════════
# design validation
# ════════════════════════════════════════════════════════════════════════════
def _num(v, d=0.0, lo=-1e3, hi=1e3):
    try:
        f = float(v)
        return d if not math.isfinite(f) else max(lo, min(hi, f))
    except (TypeError, ValueError):
        return d


def _vec(v, d, lo=-1e3, hi=1e3):
    if isinstance(v, (int, float)):
        v = [v, v, v]
    if not isinstance(v, (list, tuple)) or len(v) < 3:
        return list(d)
    return [_num(v[i], d[i], lo, hi) for i in range(3)]


def _colour(c, default="#4fc3f7"):
    if not isinstance(c, str):
        return default
    c = c.strip().lower()
    if c in NAMED_COLOURS:
        return NAMED_COLOURS[c]
    if re.fullmatch(r"#?[0-9a-f]{6}", c):
        return "#" + c.lstrip("#")
    if re.fullmatch(r"#?[0-9a-f]{3}", c):
        c = c.lstrip("#"); return "#" + "".join(ch * 2 for ch in c)
    return default


def normalize(design: dict) -> dict:
    """Clamp and clean an (AI-written) design. Unknown shapes are dropped; capsules become 3 parts."""
    if not isinstance(design, dict):
        raise ValueError("design must be an object")
    raw = design.get("parts")
    if not isinstance(raw, list) or not raw:
        raise ValueError("design has no parts")
    parts = []
    for p in raw[:MAX_PARTS]:
        if not isinstance(p, dict):
            continue
        shape = str(p.get("shape", "")).lower().strip()
        shape = {"cube": "box", "cuboid": "box", "ball": "sphere", "tube": "cylinder", "ring": "torus",
                 "donut": "torus", "prism": "wedge", "roof": "wedge"}.get(shape, shape)
        if shape not in SHAPES:
            continue
        size = _vec(p.get("size", 1), [1, 1, 1], 0.005, 50)
        pos = _vec(p.get("pos", p.get("position", 0)), [0, 0, 0], -50, 50)
        rot = _vec(p.get("rot", p.get("rotation", 0)), [0, 0, 0], -720, 720)
        part = {"shape": shape, "size": size, "pos": pos, "rot": rot, "color": _colour(p.get("color", p.get("colour"))),
                "metal": _num(p.get("metal", 0.1), 0.1, 0, 1), "rough": _num(p.get("rough", 0.6), 0.6, 0.02, 1),
                "name": str(p.get("name", shape))[:40]}
        if shape == "capsule":  # cylinder + two spherical ends, in the part's own frame
            r = min(size[0], size[2]); body = max(0.0, size[1] - r)
            R = _rot(rot)
            for off, sh, sz in ((0, "cylinder", [size[0], body, size[2]]), (body / 2, "sphere", [size[0], r, size[2]]),
                                (-body / 2, "sphere", [size[0], r, size[2]])):
                o = R @ np.array([0, off, 0])
                parts.append({**part, "shape": sh, "size": sz, "pos": [pos[i] + float(o[i]) for i in range(3)]})
            continue
        parts.append(part)
    if not parts:
        raise ValueError("no usable parts")
    name = re.sub(r"\s+", " ", str(design.get("name", "model"))).strip()[:60] or "model"
    return {"name": name, "parts": parts}


# ════════════════════════════════════════════════════════════════════════════
# mesh building + file writers
# ════════════════════════════════════════════════════════════════════════════
def build_meshes(design: dict) -> list[dict]:
    """One mesh per colour+material: {'color','metal','rough','pos','nrm','idx'} in world space."""
    groups: dict = {}
    for p in design["parts"]:
        v, n, i = primitive(p["shape"])
        S = np.diag(p["size"]).astype(np.float64)
        R = _rot(p["rot"])
        M = R @ S
        pos = v.astype(np.float64) @ M.T + np.array(p["pos"])
        # normals transform with the inverse-transpose
        nrm = n.astype(np.float64) @ np.linalg.inv(M).T
        nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
        key = (p["color"], round(p["metal"], 2), round(p["rough"], 2))
        g = groups.setdefault(key, {"color": key[0], "metal": key[1], "rough": key[2], "pos": [], "nrm": [], "idx": [], "n": 0})
        g["pos"].append(pos); g["nrm"].append(nrm); g["idx"].append(i.astype(np.int64) + g["n"]); g["n"] += len(v)
    out = []
    for g in groups.values():
        out.append({"color": g["color"], "metal": g["metal"], "rough": g["rough"],
                    "pos": np.concatenate(g["pos"]).astype(np.float32), "nrm": np.concatenate(g["nrm"]).astype(np.float32),
                    "idx": np.concatenate(g["idx"]).astype(np.uint32)})
    return out


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def write_glb(meshes: list[dict], path: Path, name: str = "model") -> None:
    bin_chunks, views, accessors, prims, materials = [], [], [], [], []
    offset = 0

    def add_view(data: bytes, target: int) -> int:
        nonlocal offset
        pad = (-len(data)) % 4
        bin_chunks.append(data + b"\0" * pad)
        views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(data), "target": target})
        offset += len(data) + pad
        return len(views) - 1

    for m in meshes:
        pv = add_view(m["pos"].tobytes(), 34962)
        accessors.append({"bufferView": pv, "componentType": 5126, "count": len(m["pos"]), "type": "VEC3",
                          "min": m["pos"].min(0).tolist(), "max": m["pos"].max(0).tolist()})
        pa = len(accessors) - 1
        nv = add_view(m["nrm"].tobytes(), 34962)
        accessors.append({"bufferView": nv, "componentType": 5126, "count": len(m["nrm"]), "type": "VEC3"})
        na = len(accessors) - 1
        iv = add_view(m["idx"].tobytes(), 34963)
        accessors.append({"bufferView": iv, "componentType": 5125, "count": len(m["idx"]), "type": "SCALAR"})
        ia = len(accessors) - 1
        h = m["color"].lstrip("#")
        rgb = [_srgb_to_linear(int(h[k:k + 2], 16) / 255) for k in (0, 2, 4)]
        materials.append({"name": m["color"], "pbrMetallicRoughness": {"baseColorFactor": rgb + [1.0],
                          "metallicFactor": float(m["metal"]), "roughnessFactor": float(m["rough"])}})
        prims.append({"attributes": {"POSITION": pa, "NORMAL": na}, "indices": ia, "material": len(materials) - 1})

    blob = b"".join(bin_chunks)
    gltf = {"asset": {"version": "2.0", "generator": "J.A.R.V.I.S model maker"}, "scene": 0,
            "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0, "name": name}],
            "meshes": [{"name": name, "primitives": prims}], "materials": materials,
            "buffers": [{"byteLength": len(blob)}], "bufferViews": views, "accessors": accessors}
    js = json.dumps(gltf, separators=(",", ":")).encode()
    js += b" " * ((-len(js)) % 4)
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack("<II", len(blob), 0x004E4942)); f.write(blob)


def write_stl(meshes: list[dict], path: Path, name: str = "model") -> int:
    tris = []
    for m in meshes:
        t = m["pos"][m["idx"].reshape(-1, 3)]
        tris.append(t)
    tri = np.concatenate(tris).astype(np.float32)
    # STL convention is Z-up: rotate Y-up → Z-up so prints stand upright
    tri = tri[..., [0, 2, 1]] * np.array([1, -1, 1], np.float32)
    nrm = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-12)
    rec = np.zeros(len(tri), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["n"] = nrm; rec["v"] = tri
    with open(path, "wb") as f:
        f.write(name.encode("ascii", "replace")[:80].ljust(80, b" "))
        f.write(struct.pack("<I", len(tri))); f.write(rec.tobytes())
    return len(tri)


# ════════════════════════════════════════════════════════════════════════════
# built-in designs (used offline, and when the AI's answer is unusable)
# ════════════════════════════════════════════════════════════════════════════
def _P(shape, size, pos, color, rot=(0, 0, 0), **kw):
    return {"shape": shape, "size": list(size), "pos": list(pos), "rot": list(rot), "color": color, **kw}


def _car(c="#e53935"):
    parts = [_P("box", (2.0, 0.45, 0.9), (0, 0.45, 0), c, metal=0.6, rough=0.3),
             _P("box", (1.05, 0.38, 0.82), (-0.1, 0.86, 0), c, metal=0.6, rough=0.3),
             _P("box", (1.0, 0.3, 0.84), (-0.1, 0.86, 0), "#90caf9", metal=0.2, rough=0.05),
             _P("box", (0.08, 0.12, 0.2), (1.0, 0.5, 0.3), "#fff59d"), _P("box", (0.08, 0.12, 0.2), (1.0, 0.5, -0.3), "#fff59d"),
             _P("box", (0.06, 0.1, 0.2), (-1.0, 0.52, 0.32), "#ff1744"), _P("box", (0.06, 0.1, 0.2), (-1.0, 0.52, -0.32), "#ff1744")]
    for x in (-0.62, 0.62):
        for z in (-0.46, 0.46):
            parts.append(_P("cylinder", (0.44, 0.2, 0.44), (x, 0.24, z), "#212121", rot=(90, 0, 0), rough=0.9))
            parts.append(_P("cylinder", (0.24, 0.22, 0.24), (x, 0.24, z), "#bdbdbd", rot=(90, 0, 0), metal=0.9, rough=0.2))
    return parts


def _house(c="#ffcc80"):
    parts = [_P("box", (1.8, 1.1, 1.4), (0, 0.55, 0), c), _P("wedge", (2.0, 0.75, 1.6), (0, 1.47, 0), "#b71c1c", rot=(0, 90, 0)),
             _P("box", (0.36, 0.62, 0.04), (0, 0.31, 0.71), "#5d4037"), _P("sphere", (0.05, 0.05, 0.05), (0.11, 0.32, 0.74), "#ffd54f", metal=0.9)]
    for x in (-0.55, 0.55):
        parts.append(_P("box", (0.36, 0.32, 0.04), (x, 0.7, 0.71), "#81d4fa", rough=0.1))
    parts.append(_P("box", (0.22, 0.5, 0.22), (0.5, 1.75, -0.3), "#8d6e63"))
    return parts


def _robot(c="#90a4ae"):
    return [_P("box", (0.8, 0.9, 0.5), (0, 1.15, 0), c, metal=0.8, rough=0.3), _P("box", (0.5, 0.42, 0.42), (0, 1.85, 0), c, metal=0.8, rough=0.3),
            _P("sphere", (0.1, 0.1, 0.06), (-0.12, 1.88, 0.21), "#00e5ff"), _P("sphere", (0.1, 0.1, 0.06), (0.12, 1.88, 0.21), "#00e5ff"),
            _P("cylinder", (0.04, 0.25, 0.04), (0, 2.18, 0), "#bdbdbd"), _P("sphere", (0.09, 0.09, 0.09), (0, 2.33, 0), "#ff1744"),
            _P("cylinder", (0.2, 0.2, 0.05), (0, 1.25, 0.26), "#00e5ff", rot=(90, 0, 0)),
            _P("capsule", (0.18, 0.8, 0.18), (-0.55, 1.15, 0), c, metal=0.8), _P("capsule", (0.18, 0.8, 0.18), (0.55, 1.15, 0), c, metal=0.8),
            _P("box", (0.26, 0.7, 0.28), (-0.2, 0.35, 0), "#546e7a", metal=0.7), _P("box", (0.26, 0.7, 0.28), (0.2, 0.35, 0), "#546e7a", metal=0.7)]


def _tree(c="#43a047"):
    return [_P("cylinder", (0.25, 0.9, 0.25), (0, 0.45, 0), "#6d4c41", rough=0.9),
            _P("cone", (1.4, 0.9, 1.4), (0, 1.15, 0), c), _P("cone", (1.1, 0.8, 1.1), (0, 1.6, 0), c), _P("cone", (0.75, 0.7, 0.75), (0, 2.0, 0), c)]


def _rocket(c="#eceff1"):
    parts = [_P("cylinder", (0.5, 1.6, 0.5), (0, 1.0, 0), c, metal=0.5, rough=0.3), _P("cone", (0.5, 0.6, 0.5), (0, 2.1, 0), "#e53935"),
             _P("cylinder", (0.22, 0.04, 0.22), (0, 1.5, 0.24), "#4fc3f7", rot=(90, 0, 0)),
             _P("cone", (0.36, 0.3, 0.36), (0, 0.12, 0), "#455a64", rot=(180, 0, 0), metal=0.8)]
    for a in (0, 120, 240):
        x, z = 0.3 * math.sin(math.radians(a)), 0.3 * math.cos(math.radians(a))
        parts.append(_P("wedge", (0.5, 0.55, 0.04), (x, 0.45, z), "#e53935", rot=(0, a + 90, 0)))
    return parts


def _plane(c="#eceff1"):
    return [_P("capsule", (0.35, 2.2, 0.35), (0, 0.8, 0), c, rot=(0, 0, 90), metal=0.6, rough=0.3),
            _P("box", (0.5, 0.05, 2.4), (0.05, 0.78, 0), c, metal=0.6), _P("box", (0.3, 0.04, 0.9), (-0.95, 0.85, 0), c, metal=0.6),
            _P("box", (0.32, 0.45, 0.04), (-0.98, 1.05, 0), "#1e88e5"), _P("cylinder", (0.18, 0.4, 0.18), (0.15, 0.68, 0.6), "#607d8b", rot=(0, 0, 90)),
            _P("cylinder", (0.18, 0.4, 0.18), (0.15, 0.68, -0.6), "#607d8b", rot=(0, 0, 90)), _P("box", (0.25, 0.1, 0.3), (0.95, 0.92, 0), "#4fc3f7")]


def _chair(c="#8d6e63"):
    parts = [_P("box", (0.9, 0.08, 0.9), (0, 0.85, 0), c), _P("box", (0.9, 1.0, 0.08), (0, 1.38, -0.41), c)]
    for x in (-0.4, 0.4):
        for z in (-0.4, 0.4):
            parts.append(_P("box", (0.08, 0.85, 0.08), (x, 0.42, z), c))
    return parts


def _table(c="#8d6e63"):
    parts = [_P("box", (2.0, 0.08, 1.1), (0, 1.0, 0), c)]
    for x in (-0.9, 0.9):
        for z in (-0.45, 0.45):
            parts.append(_P("cylinder", (0.09, 1.0, 0.09), (x, 0.5, z), c))
    return parts


def _tower(c="#b0bec5"):
    parts = []
    for k in range(6):
        w = 1.0 - k * 0.12
        parts.append(_P("box", (w, 0.42, w), (0, 0.21 + k * 0.42, 0), c if k % 2 == 0 else "#78909c", metal=0.5, rough=0.3))
    parts.append(_P("cylinder", (0.06, 0.6, 0.06), (0, 2.82, 0), "#cfd8dc")); parts.append(_P("sphere", (0.1, 0.1, 0.1), (0, 3.15, 0), "#ff1744"))
    return parts


def _boat(c="#eceff1"):
    return [_P("box", (2.0, 0.35, 0.7), (0, 0.2, 0), c), _P("wedge", (0.7, 0.5, 0.35), (1.17, 0.2, 0), c, rot=(90, 0, -90)),
            _P("box", (0.7, 0.4, 0.55), (-0.3, 0.57, 0), "#1e88e5"), _P("cylinder", (0.05, 1.3, 0.05), (0.3, 1.0, 0), "#795548"),
            _P("wedge", (0.04, 1.0, 0.8), (0.65, 1.1, 0), "#fafafa", rot=(0, 0, 0))]


def _snowman(c="#fafafa"):
    return [_P("sphere", (1.0, 1.0, 1.0), (0, 0.5, 0), c), _P("sphere", (0.72, 0.72, 0.72), (0, 1.32, 0), c), _P("sphere", (0.5, 0.5, 0.5), (0, 1.9, 0), c),
            _P("cone", (0.09, 0.35, 0.09), (0, 1.9, 0.33), "#fb8c00", rot=(90, 0, 0)), _P("cylinder", (0.5, 0.05, 0.5), (0, 2.14, 0), "#212121"),
            _P("cylinder", (0.32, 0.36, 0.32), (0, 2.34, 0), "#212121"), _P("torus", (0.62, 0.3, 0.62), (0, 1.62, 0), "#e53935")]


def _lamp(c="#fdd835"):
    return [_P("cylinder", (0.6, 0.08, 0.6), (0, 0.04, 0), "#424242", metal=0.8), _P("cylinder", (0.06, 1.4, 0.06), (0, 0.75, 0), "#9e9e9e", metal=0.9),
            _P("cone", (0.7, 0.45, 0.7), (0, 1.6, 0), c), _P("sphere", (0.2, 0.2, 0.2), (0, 1.42, 0), "#fff9c4")]


def _abstract(c="#26c6da"):
    parts = [_P("cylinder", (1.2, 0.12, 1.2), (0, 0.06, 0), "#37474f", metal=0.8)]
    for k in range(7):
        a = k * 51.4
        parts.append(_P("box", (0.18, 0.5 + 0.18 * k, 0.18), (0.45 * math.sin(math.radians(a)), 0.4 + 0.09 * k, 0.45 * math.cos(math.radians(a))),
                        c, rot=(12, a, 0), metal=0.7, rough=0.25))
    parts.append(_P("torus", (1.0, 0.6, 1.0), (0, 1.5, 0), c, rot=(20, 0, 10), metal=0.9, rough=0.2))
    parts.append(_P("sphere", (0.4, 0.4, 0.4), (0, 1.5, 0), "#ffffff", metal=0.2, rough=0.1))
    return parts


TEMPLATES = [
    (r"car|vehicle|truck|jeep|taxi|lamborghini|ferrari|porsche|bmw|suv", "car", _car),
    (r"house|home|hut|cottage|villa|building|shop", "house", _house),
    (r"robot|android|droid|mech|iron ?man|suit", "robot", _robot),
    (r"tree|pine|forest|plant", "tree", _tree),
    (r"rocket|spaceship|missile|shuttle|spacecraft", "rocket", _rocket),
    (r"plane|aeroplane|airplane|jet|aircraft", "plane", _plane),
    (r"lamp|light|torch", "lamp", _lamp),
    (r"chair|seat|stool", "chair", _chair),
    (r"table|desk", "table", _table),
    (r"tower|skyscraper|burj|antenna|pillar", "tower", _tower),
    (r"boat|ship|yacht|sail", "boat", _boat),
    (r"snowman|snow", "snowman", _snowman),
]


def template_design(description: str, colour: str | None = None) -> dict:
    text = description.lower()
    for pattern, label, fn in TEMPLATES:
        if re.search(pattern, text):
            parts = fn(_colour(colour)) if colour else fn()
            return {"name": description.strip()[:60] or label, "parts": parts, "source": f"built-in {label} design"}
    parts = _abstract(_colour(colour)) if colour else _abstract()
    return {"name": description.strip()[:60] or "sculpture", "parts": parts, "source": "built-in abstract design"}


# ════════════════════════════════════════════════════════════════════════════
# AI design
# ════════════════════════════════════════════════════════════════════════════
DESIGN_PROMPT = """Design a recognisable 3D model of: {desc}
{colour_line}Build it ONLY from these solid parts (each is unit-sized and centred before scaling):
  box (1x1x1 cube) · sphere (diameter 1) · cylinder (diameter 1, height 1, axis = Y) · cone (base diameter 1 at bottom, tip up, height 1)
  pyramid (4-sided cone) · torus (ring in the XZ plane, outer diameter 1) · wedge (roof prism: triangle in XY, peak up, depth Z) · capsule (rounded cylinder along Y)
Rules: Y is up. The model stands on the ground (lowest point y=0), centred on x=0,z=0, about 2 units in its largest dimension.
"size" = [x,y,z] scale of the unit part; "pos" = centre of the part; "rot" = [x,y,z] rotation in DEGREES (applied X then Y then Z, like three.js).
Use 8 to {maxp} parts. Get proportions right, add the details that make it recognisable (wheels, windows, eyes, handles…), and give each part a realistic hex colour.
Return JSON only, exactly this shape:
{{"name": "short name", "parts": [{{"name":"body","shape":"box","size":[2,0.5,1],"pos":[0,0.5,0],"rot":[0,0,0],"color":"#c62828","metal":0.3,"rough":0.5}}]}}"""


def ai_design(description: str, colour: str | None = None, max_parts: int = 60) -> dict:
    from or_client import client
    colour_line = f"Main colour: {colour}.\n" if colour else ""
    data = client.chat_json(DESIGN_PROMPT.format(desc=description, colour_line=colour_line, maxp=max_parts), max_tokens=6000)
    if isinstance(data, list):
        data = {"name": description, "parts": data}
    data["source"] = "designed by AI (" + (client.last_provider or "helper") + ")"
    return data


# ════════════════════════════════════════════════════════════════════════════
# output folder + opening
# ════════════════════════════════════════════════════════════════════════════
def output_dir() -> Path:
    custom = (os.environ.get("JARVIS_MODELS_DIR") or "").strip()
    if custom:
        p = Path(custom).expanduser()
    else:
        docs = Path.home() / "Documents"
        p = (docs if docs.exists() else Path.home()) / "JARVIS Models"
    p.mkdir(parents=True, exist_ok=True)
    return p


def safe_name(text: str) -> str:
    s = re.sub(r"[^\w\- ]+", "", text, flags=re.UNICODE).strip().replace(" ", "_")
    return (s or "model")[:48]


def open_file(path: Path) -> bool:
    try:
        if sys.platform.startswith("win"):
            os.startfile(str(path))  # type: ignore[attr-defined]  # default app: 3D Viewer / Paint 3D / Blender
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(path)])
        else:
            subprocess.Popen(["xdg-open", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True
    except Exception as e:
        print(f"[Model] could not open {path.name}: {e}")
        return False


# ════════════════════════════════════════════════════════════════════════════
# public entry point (the make_3d_model tool)
# ════════════════════════════════════════════════════════════════════════════
def make_model(description: str, colour: str | None = None, open_after: bool = True, use_ai: bool = True,
               out_dir: Path | None = None) -> dict:
    description = (description or "").strip()
    if not description:
        raise ValueError("Tell me what to build, sir.")
    design, note = None, ""
    if use_ai:
        try:
            design = normalize(ai_design(description, colour))
            design["source"] = "designed by AI"
            if len(design["parts"]) < 3:
                raise ValueError("too few parts")
        except Exception as e:
            note = f"AI design unavailable ({str(e)[:80]}); used a built-in design."
            design = None
    if design is None:
        t = template_design(description, colour)
        design = normalize(t); design["source"] = t["source"]
    meshes = build_meshes(design)
    folder = out_dir or output_dir()
    stem = f"{safe_name(design['name'])}_{time.strftime('%Y%m%d-%H%M%S')}"
    glb, stl, js = folder / f"{stem}.glb", folder / f"{stem}.stl", folder / f"{stem}.json"
    write_glb(meshes, glb, design["name"])
    tris = write_stl(meshes, stl, design["name"])
    js.write_text(json.dumps(design, indent=1), encoding="utf-8")
    opened = open_file(glb) if open_after else False
    return {"name": design["name"], "parts": len(design["parts"]), "triangles": tris, "glb": str(glb), "stl": str(stl),
            "json": str(js), "opened": opened, "source": design["source"], "note": note, "design": design}


def make_3d_model(parameters: dict, player=None) -> tuple[str, dict | None]:
    """Tool wrapper. Returns (spoken result, design for the HUD hologram)."""
    p = parameters or {}
    desc = str(p.get("description") or p.get("subject") or "").strip()
    colour = str(p.get("colour") or p.get("color") or "").strip() or None
    open_after = str(p.get("open", "true")).lower() not in ("false", "no", "0")
    if not desc:
        return "What should I build, sir?", None
    if player:
        player.write_log(f"[3D] Designing a model of {desc}…")
    try:
        r = make_model(desc, colour, open_after=open_after)
    except Exception as e:
        return f"I couldn't build that model: {e}", None
    if player:
        player.write_log(f"[3D] {r['name']}: {r['parts']} parts, {r['triangles']} triangles → {r['glb']}")
    msg = (f"Model of {r['name']} is ready: {r['parts']} parts, {r['source']}. Saved as a GLB and an STL in "
           f"{Path(r['glb']).parent}" + (", and it is open on your screen." if r["opened"] else ".") + (" " + r["note"] if r["note"] else ""))
    return msg, r["design"]


if __name__ == "__main__":  # python -m actions.model_maker "a red sports car"
    what = " ".join(sys.argv[1:]) or "a red sports car"
    res = make_model(what, use_ai="--offline" not in sys.argv, open_after="--no-open" not in sys.argv)
    print(json.dumps({k: v for k, v in res.items() if k != "design"}, indent=1))
