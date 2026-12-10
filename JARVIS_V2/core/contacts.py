"""
core/contacts.py — a tiny local address book (config/contacts.json).

JARVIS uses it to turn a spoken name ("text mom", "email Mr. Patel") into a
phone number or e-mail address. JARVIS can also CREATE entries by voice via
the `save_contact` tool, so the book grows on its own.

File format:
{
  "mom": {"name": "Mom", "phone": "+91 98765 43210", "email": "mom@example.com", "note": ""}
}
Keys are lowercase aliases; lookups match aliases, exact names, and fuzzy
word/prefix matches. Nothing here leaves the PC.
"""
from __future__ import annotations

import difflib
import json
import re
import threading
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
CONTACTS_PATH = BASE_DIR / "config" / "contacts.json"

_LOCK = threading.Lock()

_PHONE_RE = re.compile(r"^\+?[\d][\d\s\-().]{6,20}$")


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", (s or "").lower()).strip()


def load_contacts() -> dict:
    try:
        with _LOCK:
            if CONTACTS_PATH.exists():
                data = json.loads(CONTACTS_PATH.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return data
    except Exception as e:
        print(f"[Contacts] warning: {e}")
    return {}


def save_contacts(data: dict) -> bool:
    try:
        with _LOCK:
            CONTACTS_PATH.parent.mkdir(parents=True, exist_ok=True)
            CONTACTS_PATH.write_text(json.dumps(data, indent=2, ensure_ascii=False),
                                     encoding="utf-8")
        return True
    except Exception as e:
        print(f"[Contacts] ERROR: {e}")
        return False


def find(name: str) -> dict | None:
    """Best-effort lookup. Returns {'name','phone','email','note'} or None."""
    q = _norm(name)
    if not q:
        return None
    book = load_contacts()
    if q in book:
        return {**book[q], "_key": q}
    for k, v in book.items():
        if _norm(v.get("name", "")) == q:
            return {**v, "_key": k}
    words = q.split()
    scored = []
    for k, v in book.items():
        hay = _norm(f"{k} {v.get('name','')}")
        if all(any(w.startswith(p) or p.startswith(w) for p in hay.split()) for w in words):
            scored.append((len(hay), k, v))
    if scored:
        scored.sort()
        k, v = scored[0][1], scored[0][2]
        return {**v, "_key": k}
    close = difflib.get_close_matches(q, list(book.keys()), n=1, cutoff=0.78)
    if close:
        return {**book[close[0]], "_key": close[0]}
    return None


def is_phone(value: str) -> bool:
    v = (value or "").strip().replace(" ", "")
    digits = re.sub(r"\D", "", v)
    return bool(digits) and len(digits) >= 8 and bool(_PHONE_RE.match(v))


def upsert(name: str, phone: str = "", email: str = "", note: str = "") -> str:
    """Add or extend a contact. Returns the stored key."""
    book = load_contacts()
    key = _norm(name).replace(" ", "_") or (re.sub(r"\D", "", phone)[-8:] if phone else "contact")
    existing = find(name)
    if existing:
        key = existing.pop("_key", key)
    entry = dict(book.get(key, {}))
    entry["name"] = (name or entry.get("name") or key).strip().title()
    if phone:
        entry["phone"] = phone.strip()
    if email:
        entry["email"] = email.strip()
    if note:
        entry["note"] = note.strip()
    entry.setdefault("phone", "")
    entry.setdefault("email", "")
    entry.setdefault("note", "")
    book[key] = entry
    save_contacts(book)
    print(f"[Contacts] saved {key}: {entry.get('phone') or '-'} {entry.get('email') or '-'}")
    return key


def resolve_recipient(receiver: str, field: str) -> str:
    """field in {'phone','email'} — returns a number/address or '' if unknown."""
    if field == "phone" and is_phone(receiver):
        return receiver.strip()
    if field == "email" and "@" in (receiver or ""):
        return receiver.strip()
    hit = find(receiver)
    return (hit or {}).get(field, "") or ""


def list_for_prompt() -> str:
    book = load_contacts()
    if not book:
        return "The contact book is empty."
    lines = []
    for k, v in sorted(book.items()):
        bits = [v.get("name", k)]
        if v.get("phone"):
            bits.append(v["phone"])
        if v.get("email"):
            bits.append(v["email"])
        if v.get("note"):
            bits.append("(" + v["note"] + ")")
        lines.append(" — ".join(bits))
    return "Contacts:\n" + "\n".join(lines)
