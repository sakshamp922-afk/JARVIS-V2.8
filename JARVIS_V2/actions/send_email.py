# actions/send_email.py
"""
Voice e-mail — "send an email to Mr. Patel about the invoice".

Recipients can be a contact NAME (resolved via core/contacts.py) or a literal
address. The body is spoken or dictated, and JARVIS (Gemini) writes it — this
module only delivers it.

Credentials come from the .env file next to main.py (see .env.example):
    SMTP_HOST=smtp.gmail.com        SMTP_PORT=465
    SMTP_USER=you@gmail.com         SMTP_PASS="abcd efgh ijkl mnop"   (Gmail: App Password)
    SMTP_FROM=you@gmail.com         (optional; defaults to SMTP_USER)
Nothing is uploaded anywhere — mail goes straight from this PC to your provider.
Works with Gmail (App Password), Outlook/Hotmail, Yahoo, Zoho, iCloud, custom SMTP.
"""
from __future__ import annotations

import mimetypes
import os
import smtplib
import ssl
from email.message import EmailMessage
from pathlib import Path

from core import contacts

_DEFAULT_HOSTS = {          # provider guess from the sender's address
    "gmail.com":      ("smtp.gmail.com", 465),
    "googlemail.com": ("smtp.gmail.com", 465),
    "outlook.com":    ("smtp-mail.outlook.com", 587),
    "hotmail.com":    ("smtp-mail.outlook.com", 587),
    "live.com":       ("smtp-mail.outlook.com", 587),
    "yahoo.com":      ("smtp.mail.yahoo.com", 465),
    "icloud.com":     ("smtp.mail.me.com", 587),
    "zoho.com":       ("smtp.zoho.com", 465),
}


def _env(k: str, default: str = "") -> str:
    return (os.environ.get(k) or "").strip() or default


def smtp_config() -> dict | None:
    host = _env("SMTP_HOST")
    user = _env("SMTP_USER")
    pwd  = _env("SMTP_PASS")
    if not (user and pwd):
        return None
    if not host:
        domain = user.split("@")[-1].lower() if "@" in user else ""
        host, port = _DEFAULT_HOSTS.get(domain, ("", 465))
        if not host:
            return None
    else:
        port = int(_env("SMTP_PORT", "465") or 465)
    return {
        "host": host,
        "port": port,
        "user": user,
        "pass": pwd.replace(" ", ""),        # Gmail app passwords copy with spaces
        "from": _env("SMTP_FROM", user),
        "name": _env("SMTP_FROM_NAME", "JARVIS"),
    }


def _resolve_to(to: str) -> tuple:
    """Returns (address, error)."""
    to = (to or "").strip().strip('"')
    if "@" in to:
        return to, ""
    addr = contacts.resolve_recipient(to, "email")
    if addr:
        return addr, ""
    return "", ("I don't know an e-mail address for '" + to + "'. "
                "Say 'save contact' with an email, or give me the address.")


def send_email(parameters: dict, player=None) -> str:
    params  = parameters or {}
    to      = str(params.get("to", "")).strip()
    subject = str(params.get("subject", "")).strip()
    body    = str(params.get("body", "")).strip()
    cc      = str(params.get("cc", "")).strip()
    attach  = str(params.get("attachment", "")).strip()

    if not to:
        return "Please tell me who to send the e-mail to, sir."
    if not body:
        return "What should the e-mail say, sir?"

    cfg = smtp_config()
    if not cfg:
        return ("E-mail isn't set up yet. Put your SMTP login (a Gmail App Password works) "
                "in the .env file next to main.py — .env.example shows the exact lines.")

    addr, err = _resolve_to(to)
    if err:
        return err
    cc_addr = ""
    if cc:
        cc_addr, _cc_err = _resolve_to(cc)   # a bad CC must not kill the send

    msg = EmailMessage()
    who = cfg["name"] or "JARVIS"
    msg["From"] = who + " <" + cfg["from"] + ">"
    msg["To"] = addr
    if cc_addr:
        msg["Cc"] = cc_addr
    msg["Subject"] = subject or "Message from JARVIS"
    msg.set_content(body + "\n\n— sent by JARVIS")

    attached = []
    if attach:
        p = Path(attach).expanduser()
        if p.exists() and p.is_file():
            ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
            maintype, subtype = ctype.split("/", 1)
            msg.add_attachment(p.read_bytes(), maintype=maintype, subtype=subtype, filename=p.name)
            attached.append(p.name)
        else:
            return "I couldn't find the attachment '" + attach + "', sir. The e-mail was NOT sent."

    if player:
        player.write_log("[mail] To " + addr + ": " + (subject or "(no subject)"))
    print("[Email] sending " + cfg["user"] + " -> " + addr + "  (" + subject[:40] + ")")

    try:
        if int(cfg["port"]) == 465:
            with smtplib.SMTP_SSL(cfg["host"], cfg["port"], context=ssl.create_default_context(), timeout=30) as s:
                s.login(cfg["user"], cfg["pass"])
                s.send_message(msg)
        else:
            with smtplib.SMTP(cfg["host"], cfg["port"], timeout=30) as s:
                s.starttls(context=ssl.create_default_context())
                s.login(cfg["user"], cfg["pass"])
                s.send_message(msg)
    except Exception as e:
        kind = type(e).__name__
        hint = ""
        if "Authentication" in kind or "authentication" in str(e).lower():
            hint = " — check the SMTP login (Gmail needs an App Password, not the normal one)."
        return "Mail server refused the message (" + kind + ": " + str(e)[:120] + hint + ")"

    tail = (" with " + attached[0]) if attached else ""
    return "E-mail to " + addr + " delivered" + tail + ", sir."
