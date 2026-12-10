# actions/email_inbox.py
"""
Inbox for JARVIS: read new mail, reply to it, and (optionally) answer mail automatically.

Uses the SAME login as send_email (SMTP_USER / SMTP_PASS in .env — for Gmail an App Password), over IMAP.
The IMAP host is guessed from the address (Gmail, Outlook/Hotmail, Yahoo, iCloud, Zoho) or set with IMAP_HOST.

Voice:
  "any new emails?"                     → email_inbox(action="check")
  "read the second one"                 → email_inbox(action="read", index=2)
  "reply to it, say I'll call tomorrow" → email_inbox(action="reply", index=2, instructions="…")
  "answer my emails automatically"      → email_inbox(action="auto_on")   ("stop answering my emails" → auto_off)

Auto-reply rules (safety):
  • off by default; on/off by voice or in settings ("email_auto.enabled")
  • never answers newsletters, no-reply senders, mailing lists, bulk mail or other auto-replies
    (List-Unsubscribe / Precedence / Auto-Submitted headers), nor itself
  • at most one automatic reply per sender per 12 hours, and at most 20 per day
  • optional allow-list: EMAIL_AUTOREPLY_ONLY=boss@x.com,@mycompany.com
  • every automatic reply says it was written by JARVIS, the owner's AI assistant, and is logged
    to logs/email_autoreply.jsonl; you are told about each one in the HUD
Mail is read with BODY.PEEK, so nothing is marked as read.
"""
from __future__ import annotations

import email
import email.utils
import imaplib
import json
import os
import re
import smtplib
import ssl
import threading
import time
from email.header import decode_header, make_header
from email.message import EmailMessage
from pathlib import Path

_IMAP_HOSTS = {
    "gmail.com": "imap.gmail.com", "googlemail.com": "imap.gmail.com",
    "outlook.com": "outlook.office365.com", "hotmail.com": "outlook.office365.com", "live.com": "outlook.office365.com",
    "yahoo.com": "imap.mail.yahoo.com", "icloud.com": "imap.mail.me.com", "me.com": "imap.mail.me.com",
    "zoho.com": "imap.zoho.com",
}
BASE = Path(__file__).resolve().parent.parent
LOG_DIR = BASE / "logs"
STATE_FILE = BASE / "config" / "email_autoreply_state.json"
_last_list: list[dict] = []          # what "check" returned last, so "read the second one" works
_lock = threading.Lock()


def _env(k: str, d: str = "") -> str:
    return (os.environ.get(k) or "").strip() or d


def imap_config() -> dict | None:
    user, pwd = _env("SMTP_USER"), _env("SMTP_PASS")
    if not (user and pwd):
        return None
    host = _env("IMAP_HOST") or _IMAP_HOSTS.get(user.split("@")[-1].lower(), "")
    if not host:
        return None
    return {"host": host, "port": int(_env("IMAP_PORT", "993") or 993), "user": _env("IMAP_USER", user), "pass": pwd.replace(" ", "")}


def _dec(value) -> str:
    if not value:
        return ""
    try:
        return str(make_header(decode_header(str(value))))
    except Exception:
        return str(value)


def _body_text(msg) -> str:
    """Plain-text body; falls back to HTML with tags stripped."""
    plain, html = "", ""
    parts = msg.walk() if msg.is_multipart() else [msg]
    for part in parts:
        if part.get_content_maintype() == "multipart" or part.get("Content-Disposition", "").lower().startswith("attachment"):
            continue
        try:
            payload = part.get_payload(decode=True)
            if payload is None:
                continue
            text = payload.decode(part.get_content_charset() or "utf-8", errors="replace")
        except Exception:
            continue
        if part.get_content_type() == "text/plain" and not plain:
            plain = text
        elif part.get_content_type() == "text/html" and not html:
            html = text
    if not plain and html:
        plain = re.sub(r"(?is)<(script|style).*?</\1>", " ", html)
        plain = re.sub(r"(?s)<br\s*/?>|</p>", "\n", plain)
        plain = re.sub(r"(?s)<[^>]+>", " ", plain)
        plain = re.sub(r"&nbsp;", " ", plain)
    # drop quoted history below the first "On … wrote:" / "> " block
    plain = re.split(r"\n(?:On .{5,120}wrote:|-{2,} ?Original Message ?-{2,}|From: .+\nSent: )", plain, maxsplit=1)[0]
    return re.sub(r"\n{3,}", "\n\n", re.sub(r"[ \t]+", " ", plain)).strip()


def parse_message(raw: bytes) -> dict:
    msg = email.message_from_bytes(raw)
    name, addr = email.utils.parseaddr(_dec(msg.get("From")))
    return {
        "from_name": name or addr, "from": addr.lower(), "subject": _dec(msg.get("Subject")) or "(no subject)",
        "date": msg.get("Date", ""), "message_id": (msg.get("Message-ID") or "").strip(),
        "references": (msg.get("References") or "").strip(), "reply_to": email.utils.parseaddr(_dec(msg.get("Reply-To")))[1].lower(),
        "body": _body_text(msg)[:6000],
        "is_bulk": bool(msg.get("List-Unsubscribe") or msg.get("List-Id") or
                        (msg.get("Precedence", "").lower() in ("bulk", "list", "junk")) or
                        (msg.get("Auto-Submitted", "no").lower() != "no") or msg.get("X-Autoreply") or msg.get("X-Autorespond")),
    }


def fetch_unread(limit: int = 10) -> list[dict]:
    cfg = imap_config()
    if not cfg:
        raise RuntimeError("E-mail reading isn't set up: put SMTP_USER and SMTP_PASS (Gmail: App Password) in the .env file, "
                           "and IMAP_HOST if your provider isn't Gmail/Outlook/Yahoo/iCloud/Zoho.")
    out = []
    with imaplib.IMAP4_SSL(cfg["host"], cfg["port"], ssl_context=ssl.create_default_context(), timeout=30) as M:
        M.login(cfg["user"], cfg["pass"])
        M.select("INBOX", readonly=True)
        typ, data = M.uid("search", None, "UNSEEN")
        uids = (data[0] or b"").split()[-limit:][::-1]        # newest first
        for uid in uids:
            typ, msgdata = M.uid("fetch", uid, "(BODY.PEEK[])")
            raw = next((x[1] for x in msgdata if isinstance(x, tuple)), None)
            if raw:
                item = parse_message(raw); item["uid"] = uid.decode(); out.append(item)
    return out


# ── writing replies ────────────────────────────────────────────────────────
def owner_name() -> str:
    n = _env("JARVIS_OWNER_NAME") or _env("SMTP_FROM_NAME")
    if n and n.upper() != "JARVIS":
        return n
    try:
        from memory.memory_manager import load_memory
        mem = load_memory() or {}
        ident = mem.get("identity", {}) if isinstance(mem, dict) else {}
        v = ident.get("name", {})
        return (v.get("value") if isinstance(v, dict) else v) or "my owner"
    except Exception:
        return "my owner"


def draft_reply(mail: dict, instructions: str = "", automatic: bool = False) -> str:
    from or_client import client
    who = owner_name()
    task = (f"Write a short, polite reply on behalf of {who}." if not automatic else
            f"You are JARVIS, the AI assistant of {who}. {who} is not available right now. Write a short, polite reply that "
            f"acknowledges the e-mail, answers only what can be answered safely from the e-mail itself, and says {who} will "
            f"get back personally if needed. Never promise money, meetings, prices, deadlines or decisions; never share personal "
            f"information; never invent facts.")
    if instructions:
        task += f" Follow these instructions from {who}: {instructions}"
    prompt = (f"{task}\nReply in the same language as the e-mail. Plain text, no subject line, no placeholders like [Name].\n\n"
              f"From: {mail['from_name']} <{mail['from']}>\nSubject: {mail['subject']}\n\n{mail['body'][:4000]}")
    text = client.chat(prompt, system="You write e-mail replies. Output only the reply body.", max_tokens=700, temperature=0.4).strip()
    if automatic:
        text += f"\n\n— JARVIS, AI assistant of {who} (automatic reply)"
    return text


def send_reply(mail: dict, body: str) -> str:
    from actions.send_email import smtp_config
    cfg = smtp_config()
    if not cfg:
        return "E-mail sending isn't set up (SMTP_USER / SMTP_PASS in .env)."
    msg = EmailMessage()
    msg["From"] = f"{cfg['name']} <{cfg['from']}>" if cfg["name"] else cfg["from"]
    msg["To"] = mail.get("reply_to") or mail["from"]
    subj = mail["subject"]
    msg["Subject"] = subj if re.match(r"(?i)^re:", subj) else "Re: " + subj
    if mail.get("message_id"):
        msg["In-Reply-To"] = mail["message_id"]
        msg["References"] = (mail.get("references", "") + " " + mail["message_id"]).strip()
    msg["Auto-Submitted"] = "auto-replied" if "(automatic reply)" in body else "no"
    msg.set_content(body)
    if int(cfg["port"]) == 465:
        with smtplib.SMTP_SSL(cfg["host"], cfg["port"], context=ssl.create_default_context(), timeout=30) as s:
            s.login(cfg["user"], cfg["pass"]); s.send_message(msg)
    else:
        with smtplib.SMTP(cfg["host"], cfg["port"], timeout=30) as s:
            s.starttls(context=ssl.create_default_context()); s.login(cfg["user"], cfg["pass"]); s.send_message(msg)
    return "ok"


# ── auto-reply policy ──────────────────────────────────────────────────────
_NO_REPLY = re.compile(r"(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|notification|newsletter|bounce|alerts?@|updates?@|news@|info@|support@)", re.I)


def _state() -> dict:
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {"replied_ids": [], "by_sender": {}, "day": "", "count": 0}


def _save_state(st: dict) -> None:
    st["replied_ids"] = st["replied_ids"][-500:]
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(st), encoding="utf-8")


def should_auto_reply(mail: dict, st: dict, me: str, now: float | None = None) -> tuple[bool, str]:
    now = now or time.time()
    sender = mail["from"]
    if not sender or "@" not in sender:
        return False, "no sender"
    if sender == (me or "").lower():
        return False, "my own address"
    if mail.get("message_id") and mail["message_id"] in st["replied_ids"]:
        return False, "already answered"
    if mail.get("is_bulk"):
        return False, "mailing list / bulk / automatic mail"
    if _NO_REPLY.search(sender):
        return False, "no-reply or notification sender"
    allow = [a.strip().lower() for a in _env("EMAIL_AUTOREPLY_ONLY").split(",") if a.strip()]
    if allow and not any(sender == a or (a.startswith("@") and sender.endswith(a)) for a in allow):
        return False, "not on the allow-list"
    if now - st["by_sender"].get(sender, 0) < 12 * 3600:
        return False, "already auto-answered this sender in the last 12 h"
    today = time.strftime("%Y-%m-%d", time.localtime(now))
    if st["day"] == today and st["count"] >= 20:
        return False, "daily limit of 20 automatic replies reached"
    return True, ""


class AutoReplier:
    """Background loop: every few minutes, answer new mail that passes should_auto_reply()."""

    def __init__(self, notify=None, interval: int = 180):
        self.notify = notify or (lambda text: print("[Email]", text))
        self.interval = max(60, interval)
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    @property
    def running(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def start(self) -> None:
        if self.running:
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, daemon=True, name="email-autoreply")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def run_once(self) -> list[str]:
        done = []
        me = _env("SMTP_USER")
        with _lock:
            st = _state()
            today = time.strftime("%Y-%m-%d")
            if st["day"] != today:
                st["day"], st["count"] = today, 0
            for mail in fetch_unread(15):
                ok, why = should_auto_reply(mail, st, me)
                if not ok:
                    continue
                body = draft_reply(mail, automatic=True)
                if send_reply(mail, body) == "ok":
                    st["replied_ids"].append(mail["message_id"]); st["by_sender"][mail["from"]] = time.time(); st["count"] += 1
                    LOG_DIR.mkdir(exist_ok=True)
                    with open(LOG_DIR / "email_autoreply.jsonl", "a", encoding="utf-8") as f:
                        f.write(json.dumps({"t": time.strftime("%Y-%m-%d %H:%M:%S"), "to": mail["from"], "subject": mail["subject"],
                                            "reply": body}, ensure_ascii=False) + "\n")
                    done.append(f"Auto-replied to {mail['from_name']} about “{mail['subject'][:60]}”.")
            _save_state(st)
        for d in done:
            self.notify(d)
        return done

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.run_once()
            except Exception as e:
                self.notify(f"auto-reply check failed: {str(e)[:120]}")
            self._stop.wait(self.interval)


_auto: AutoReplier | None = None


def auto_replier(notify=None) -> AutoReplier:
    global _auto
    if _auto is None:
        _auto = AutoReplier(notify)
    elif notify:
        _auto.notify = notify
    return _auto


# ── the tool ───────────────────────────────────────────────────────────────
def email_inbox(parameters: dict, player=None) -> str:
    global _last_list
    p = parameters or {}
    action = str(p.get("action", "check")).lower().strip()
    log = (lambda t: player.write_log(t)) if player else (lambda t: None)
    try:
        if action in ("auto_on", "auto_off", "auto_status"):
            try:
                from core.settings import settings
            except Exception:
                settings = None
            ar = auto_replier(lambda t: log("[mail] " + t))
            if action == "auto_on":
                if not imap_config():
                    return "I can't watch your inbox yet: the e-mail login (SMTP_USER / SMTP_PASS) is missing in the .env file."
                ar.start()
                if settings:
                    settings.set("email_auto.enabled", True)
                only = _env("EMAIL_AUTOREPLY_ONLY")
                return ("Automatic e-mail replies are ON. I check every 3 minutes, skip newsletters and no-reply senders, "
                        "sign every answer as your AI assistant, and tell you about each one"
                        + (f"; only these senders: {only}." if only else "."))
            if action == "auto_off":
                ar.stop()
                if settings:
                    settings.set("email_auto.enabled", False)
                return "Automatic e-mail replies are OFF."
            return "Automatic e-mail replies are " + ("ON." if ar.running else "OFF.")

        if action == "check":
            _last_list = fetch_unread(int(p.get("limit", 8) or 8))
            if not _last_list:
                return "No unread e-mails, sir."
            lines = [f"{i + 1}. {m['from_name']}: {m['subject']}" for i, m in enumerate(_last_list)]
            return f"{len(_last_list)} unread e-mail{'s' if len(_last_list) != 1 else ''}:\n" + "\n".join(lines)

        idx = int(p.get("index", 1) or 1) - 1
        if not _last_list:
            _last_list = fetch_unread(8)
        if not (0 <= idx < len(_last_list)):
            return "I don't have that e-mail in the list, sir. Say 'check my e-mail' first."
        mail = _last_list[idx]
        if action == "read":
            return f"From {mail['from_name']} <{mail['from']}>, subject {mail['subject']}:\n{mail['body'][:1500]}"
        if action == "reply":
            body = str(p.get("body", "")).strip() or draft_reply(mail, str(p.get("instructions", "")))
            r = send_reply(mail, body)
            if r != "ok":
                return r
            log(f"[mail] Replied to {mail['from']}: {mail['subject'][:60]}")
            return f"Replied to {mail['from_name']}. I wrote: {body[:400]}"
        return f"Unknown inbox action '{action}'. Use check, read, reply, auto_on, auto_off or auto_status."
    except (imaplib.IMAP4.error, smtplib.SMTPException, OSError, RuntimeError) as e:
        hint = " (Gmail: use an App Password and enable IMAP in Gmail settings)" if "auth" in str(e).lower() or "login" in str(e).lower() else ""
        return f"E-mail problem: {str(e)[:160]}{hint}"
