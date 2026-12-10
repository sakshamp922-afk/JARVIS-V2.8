"""
core/twilio_rest.py — minimal Twilio REST helpers (no twilio pip package).

Keys come from the .env next to main.py (see .env.example):
    TWILIO_ACCOUNT_SID=ACxxxxxxxx
    TWILIO_AUTH_TOKEN=xxxxxxxx
    PHONE_JARVIS_NUMBER=+1415555xxxx     (your Twilio number — 'From' for SMS)
    PHONE_OWNER_NUMBER=+9198765xxxxx      (your real mobile — gets call reports)

Used by actions/send_message.py (voice → SMS) and phone_agent.py (call → SMS
report to the owner). If the keys are absent everything degrades gracefully:
`sms_available()` returns False and callers fall back to WhatsApp etc.
"""
from __future__ import annotations

import base64
import os

try:
    import requests
except Exception:                              # pragma: no cover
    requests = None


def _env(k: str, default: str = "") -> str:
    return (os.environ.get(k) or "").strip() or default


def twilio_config() -> dict | None:
    sid  = _env("TWILIO_ACCOUNT_SID")
    tok  = _env("TWILIO_AUTH_TOKEN")
    frm  = _env("PHONE_JARVIS_NUMBER")
    own  = _env("PHONE_OWNER_NUMBER")
    if not (sid and tok):
        return None
    return {"sid": sid, "token": tok, "from": frm, "owner": own}


def sms_available() -> bool:
    cfg = twilio_config()
    return bool(cfg and cfg["from"] and requests is not None)


def send_sms(to: str, body: str, sender: str = "") -> str:
    """Send one SMS from the Twilio number. Returns a human-readable result."""
    cfg = twilio_config()
    if not cfg:
        return "SMS isn't set up — add TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN to the .env file."
    if requests is None:
        return "SMS needs the 'requests' package (pip install requests)."
    frm = sender or cfg["from"]
    if not frm:
        return "No Twilio 'from' number configured (PHONE_JARVIS_NUMBER in .env)."
    if not to:
        return "No destination number."
    url = f"https://api.twilio.com/2010-04-01/Accounts/{cfg['sid']}/Messages.json"
    auth = base64.b64encode(f"{cfg['sid']}:{cfg['token']}".encode()).decode()
    try:
        r = requests.post(url,
                          data={"From": frm, "To": to, "Body": body},
                          headers={"Authorization": f"Basic {auth}"},
                          timeout=15)
        if r.status_code in (200, 201):
            print(f"[Twilio] SMS sent → {to}")
            return "ok"
        detail = ""
        try:
            detail = (r.json().get("message") or "")[:160]
        except Exception:
            detail = r.text[:160]
        return f"Twilio rejected the SMS (HTTP {r.status_code}): {detail}"
    except Exception as e:
        return f"Twilio SMS failed: {type(e).__name__}: {e}"
