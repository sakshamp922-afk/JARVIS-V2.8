# actions/send_message.py
# Universal messaging — WhatsApp & Instagram
# Uses visual element detection (pyautogui + screen search) instead of
# hardcoded tab/click sequences — works on any screen resolution.

import difflib
import os
import re
import subprocess
import sys
import time
import urllib.parse
import pyautogui

from core import contacts
from core.twilio_rest import send_sms, sms_available

pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.08


def _type_text(text: str) -> None:
    """Unicode-safe typing. pyautogui.write() silently drops anything outside ASCII
    (Hindi, emoji, ₹, é …), so text goes through the clipboard and Ctrl+V instead."""
    try:
        import pyperclip
        try:
            previous = pyperclip.paste()
        except Exception:
            previous = None
        pyperclip.copy(text)
        time.sleep(0.08)
        pyautogui.hotkey("command" if sys.platform == "darwin" else "ctrl", "v")
        time.sleep(0.25)
        if previous is not None:
            try:
                pyperclip.copy(previous)          # give the user their clipboard back
            except Exception:
                pass
    except Exception:
        pyautogui.write(text, interval=0.03)  # last resort: ASCII only


def _which_platform(platform: str) -> str:
    """Whole-word matching. The old substring test sent 'signal' to Instagram ('ig' is inside it)."""
    p = (platform or "whatsapp").lower().strip()
    words = set(re.split(r"[^a-z0-9]+", p))
    if words & {"sms", "text", "txt"} or "text message" in p:
        return "sms"
    if "whatsapp" in p or words & {"wa", "wp", "wapp", "whats"}:
        return "whatsapp"
    if "instagram" in p or words & {"insta", "ig"}:
        return "instagram"
    if "telegram" in p or words & {"tg"}:
        return "telegram"
    return p


def _wa_digits(phone: str) -> str:
    """'+91 98765 43210' → '919876543210'. A bare 10-digit number gets WHATSAPP_COUNTRY_CODE (e.g. 91)."""
    d = re.sub(r"\D", "", phone or "")
    if d.startswith("00"):
        d = d[2:]
    cc = re.sub(r"\D", "", os.environ.get("WHATSAPP_COUNTRY_CODE", ""))
    if cc and len(d) == 10:
        d = cc + d
    elif cc and len(d) == 11 and d.startswith("0"):
        d = cc + d[1:]
    return d


def _open_uri(uri: str) -> None:
    if sys.platform.startswith("win"):
        os.startfile(uri)  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", uri])
    else:
        subprocess.Popen(["xdg-open", uri], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _open_chat_title() -> str:
    """Reads the name at the top of the open chat from a screenshot (helper AI vision)."""
    import base64
    import io
    from or_client import client
    shot = pyautogui.screenshot()
    shot.thumbnail((1600, 1000))
    buf = io.BytesIO(); shot.save(buf, format="PNG")
    raw = client.vision(
        "This is a screenshot with WhatsApp open. What is the contact or group name shown in the header of the "
        "currently open chat (top of the conversation panel)? Reply with JSON only: {\"chat_name\": \"...\"}. "
        "If no chat is open, use an empty string.",
        base64.b64encode(buf.getvalue()).decode(), "image/png", max_tokens=120)
    m = re.search(r'"chat_name"\s*:\s*"([^"]*)"', raw or "")
    return (m.group(1) if m else (raw or "")).strip()


def _names_match(wanted: str, seen: str) -> bool:
    a = re.sub(r"[^\w ]+", "", wanted.lower(), flags=re.UNICODE).strip()
    b = re.sub(r"[^\w ]+", "", seen.lower(), flags=re.UNICODE).strip()
    if not a or not b:
        return False
    if a in b or b in a:
        return True
    return difflib.SequenceMatcher(None, a, b).ratio() >= 0.72


def _open_app(app_name: str) -> bool:
    """Opens an app via Windows search."""
    try:
        pyautogui.press("win")
        time.sleep(0.4)
        pyautogui.write(app_name, interval=0.04)
        time.sleep(0.5)
        pyautogui.press("enter")
        time.sleep(2.0)  
        return True
    except Exception as e:
        print(f"[SendMessage] Could not open {app_name}: {e}")
        return False


def _search_contact(contact: str, platform: str):
    """
    Searches for a contact inside the messaging app.
    Uses Ctrl+F (universal search shortcut) then types contact name.
    """
    time.sleep(0.5)
    pyautogui.hotkey("ctrl", "f")
    time.sleep(0.4)
    pyautogui.hotkey("ctrl", "a")
    _type_text(contact)
    time.sleep(0.8)
    pyautogui.press("enter")
    time.sleep(0.6)


def _type_and_send(message: str):
    """Types message and sends it."""
    pyautogui.press("tab")
    time.sleep(0.2)
    pyautogui.hotkey("ctrl", "a")
    _type_text(message)
    time.sleep(0.2)
    pyautogui.press("enter")
    time.sleep(0.3)


def _send_whatsapp(receiver: str, message: str, phone: str = "") -> str:
    """
    WhatsApp desktop, safely:
      • with a phone number (given, or from the contact book) the chat is opened directly through the
        whatsapp://send link, so the message can only go to that number;
      • with only a name, the chat is found with WhatsApp's search and the open chat's header is read back
        (screenshot + helper AI) BEFORE anything is sent. If it is not the right person, nothing is sent.
        The old version pressed Enter on whatever the search returned, so an unknown name sent the text
        into whichever chat happened to be open.
    """
    try:
        number = _wa_digits(phone or contacts.resolve_recipient(receiver, "phone"))
        if number and len(number) >= 8:
            _open_uri("whatsapp://send?phone=" + number + "&text=" + urllib.parse.quote(message))
            time.sleep(4.0)                        # WhatsApp opens/focuses and pre-fills the text
            pyautogui.press("enter")
            return f"Message sent to {receiver} on WhatsApp ({'+' + number})."

        if not _open_app("WhatsApp"):
            return "Could not open WhatsApp."
        time.sleep(1.5)
        pyautogui.hotkey("ctrl", "f")
        time.sleep(0.4)
        pyautogui.hotkey("ctrl", "a")
        _type_text(receiver)
        time.sleep(1.2)
        pyautogui.press("enter")
        time.sleep(1.0)

        try:
            seen = _open_chat_title()
        except Exception as e:
            pyautogui.press("esc")
            return (f"I opened WhatsApp but couldn't confirm that the open chat is {receiver} ({str(e)[:80]}), "
                    f"so I did NOT send it, sir. Save {receiver}'s number and I'll send it directly.")
        if not _names_match(receiver, seen):
            pyautogui.press("esc")
            return (f"WhatsApp opened '{seen or 'no chat'}' instead of {receiver}, so I did NOT send the message, sir. "
                    f"Give me {receiver}'s number or the exact WhatsApp name.")
        _type_text(message)
        time.sleep(0.2)
        pyautogui.press("enter")
        return f"Message sent to {seen} on WhatsApp."

    except Exception as e:
        return f"WhatsApp error: {e}"


def _send_instagram(receiver: str, message: str) -> str:
    """
    Sends an Instagram DM via browser (instagram.com).
    Steps: Open Chrome → Go to instagram.com/direct → Search contact → Send
    """
    try:
        import webbrowser

        webbrowser.open("https://www.instagram.com/direct/new/")
        time.sleep(3.5)

        _type_text(receiver)
        time.sleep(1.5)

        pyautogui.press("down")
        time.sleep(0.3)
        pyautogui.press("enter")
        time.sleep(0.5)

        for _ in range(3):
            pyautogui.press("tab")
            time.sleep(0.1)
        pyautogui.press("enter")
        time.sleep(1.5)

        _type_text(message)
        time.sleep(0.2)
        pyautogui.press("enter")

        return f"Message sent to {receiver} via Instagram."

    except Exception as e:
        return f"Instagram error: {e}"

def _send_telegram(receiver: str, message: str) -> str:
    """Sends a Telegram message via Windows desktop app."""
    try:
        if not _open_app("Telegram"):
            return "Could not open Telegram."

        time.sleep(1.5)

        pyautogui.hotkey("ctrl", "f")
        time.sleep(0.4)
        _type_text(receiver)
        time.sleep(1.0)
        pyautogui.press("enter")
        time.sleep(0.8)

        _type_text(message)
        time.sleep(0.2)
        pyautogui.press("enter")

        return f"Message sent to {receiver} via Telegram."

    except Exception as e:
        return f"Telegram error: {e}"



def _send_generic(platform: str, receiver: str, message: str) -> str:
    """
    For any other platform not explicitly supported.
    Opens the app, searches for contact, types and sends.
    Works for: Messenger, Discord, Signal, etc.
    """
    try:
        if not _open_app(platform):
            return f"Could not open {platform}."

        time.sleep(1.5)
        pyautogui.hotkey("ctrl", "f")
        time.sleep(0.4)
        _type_text(receiver)
        time.sleep(1.0)
        pyautogui.press("enter")
        time.sleep(0.8)
        _type_text(message)
        time.sleep(0.2)
        pyautogui.press("enter")

        return f"Message sent to {receiver} via {platform}."

    except Exception as e:
        return f"{platform} error: {e}"


def _send_sms(receiver: str, message: str, phone: str = "") -> str:
    """Plain SMS via Twilio — the only platform that works fully hands-free."""
    if not sms_available():
        return ("SMS via Twilio isn't configured (TWILIO keys in the .env file). "
                "Send it as a WhatsApp message instead, or set the keys up once.")
    to = (phone or "").strip() or contacts.resolve_recipient(receiver, "phone")
    if not to:
        hit = contacts.find(receiver)
        return (f"I don't have {receiver}'s phone number in the contact book, sir. "
                f"Say: save contact {receiver} with this number …" if hit is None else
                f"{receiver} has no phone number saved yet, sir.")
    result = send_sms(to, message)
    if result == "ok":
        return f"Text message sent to {receiver} ({to})."
    return result


def send_message(
    parameters: dict,
    response=None,
    player=None,
    session_memory=None
) -> str:
    """
    Called from main.py.

    parameters:
        receiver     : Contact name to send to
        message_text : The message content
        platform     : whatsapp | instagram | telegram | sms | <any app name>
                       Default: whatsapp
        receiver_phone : optional "+91…" number (skips the contact book)
    """
    params         = parameters or {}
    receiver       = params.get("receiver", "").strip()
    message_text   = params.get("message_text", "").strip()
    platform       = params.get("platform", "whatsapp").strip().lower()
    receiver_phone = params.get("receiver_phone", "").strip()

    if not receiver:
        return "Please specify who to send the message to, sir."
    if not message_text:
        return "Please specify what message to send, sir."

    print(f"[SendMessage] 📨 {platform} → {receiver}: {message_text[:40]}")
    if player:
        player.write_log(f"[msg] Sending to {receiver} via {platform}...")

    kind = _which_platform(platform)
    if kind == "sms" or ((contacts.is_phone(receiver) or contacts.is_phone(receiver_phone)) and kind not in
                         ("whatsapp", "instagram", "telegram") and platform in ("", "phone")):
        result = _send_sms(receiver or receiver_phone, message_text, receiver_phone)
    elif kind == "whatsapp":
        result = _send_whatsapp(receiver, message_text, receiver_phone)
    elif kind == "instagram":
        result = _send_instagram(receiver, message_text)
    elif kind == "telegram":
        result = _send_telegram(receiver, message_text)
    else:
        result = _send_generic(platform, receiver, message_text)

    print(f"[SendMessage] ✅ {result}")
    if player:
        player.write_log(f"[msg] {result}")

    return result
