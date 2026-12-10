# actions/contacts_actions.py
"""Voice-editable contact book tools (core/contacts.py holds the data)."""
from __future__ import annotations

from core import contacts


def save_contact(parameters: dict, player=None) -> str:
    p        = parameters or {}
    name     = str(p.get("name", "")).strip()
    phone    = str(p.get("phone", "")).strip()
    email    = str(p.get("email", "")).strip()
    note     = str(p.get("note", "")).strip()
    if not name:
        return "Who should I save, sir?"
    if not (phone or email):
        return f"What's {name}'s number or e-mail address, sir?"
    key = contacts.upsert(name, phone=phone, email=email, note=note)
    bits = [b for b in (phone, email) if b]
    if player:
        player.write_log(f"[contacts] saved {name} ({', '.join(bits)})")
    return f"{name} saved in the contact book: {', '.join(bits)}."


def list_contacts(parameters: dict, player=None) -> str:
    return contacts.list_for_prompt()
