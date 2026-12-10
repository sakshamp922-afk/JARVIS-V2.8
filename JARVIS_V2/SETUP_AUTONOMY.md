# JARVIS v2.7 — Autonomous Setup Guide

Everything here is **optional** except step 1. JARVIS keeps working fully even if you skip a channel.

---

## 1 · Update the code (needed once)

```bash
cd JARVIS_V2
python -m pip install -r requirements.txt
```

Then check your settings still look right in `config/settings.json` (v2.7 upgrades it automatically — nothing gets deleted).

---

## 2 · Wake word: say "Jarvis"

```bash
python -m pip install openwakeword
python -m core.wake_word          # test mode: shows live scores, say "jarvis"
```

* Works **offline**, straight from the always-on microphone.
* Wakes JARVIS from standby even when its window is hidden (also unmutes when muted).
* The bundled model was trained on "Hey Jarvis" — plain "Jarvis" usually triggers it too; for the best detection say "Hey Jarvis", or train a personal "jarvis" model at **https://my.openwakeword.org** and drop the `.onnx` file into `config/models/` — JARVIS picks it up automatically.
* Settings: `wake_word.enabled / sensitivity / words / cooldown / active_in_standby` in `config/settings.json`, or by voice: "turn off the wake word".
* Without `openwakeword`, double-clap wake still works exactly as before.

---

## 3 · Always on: start with the PC

```bash
python install_autostart.py             # hidden standby at every login (recommended)
python install_autostart.py --phone     # also the call agent
python install_autostart.py --remove    # undo
```

From the next login JARVIS is silently in the background until you shut the PC down. Say **"Jarvis"** (or clap twice) — the holograms boot up and greet you. You can also just tell a running JARVIS: *"start with Windows from now on"*.

---

## 4 · Voice e-mail (no third-party account needed)

1. Copy `.env.example` → `.env` (same folder as `main.py`).
2. For Gmail: enable 2-Step Verification, create a 16-character **App Password** at https://myaccount.google.com/apppasswords and fill:

```ini
SMTP_USER=you@gmail.com
SMTP_PASS=abcd efgh ijkl mnop
```

   Outlook/Hotmail/Yahoo/Zoho/iCloud: same two lines with your address and app password — the server is auto-detected.
3. Say: *"e-mail Mr. Patel about the invoice — tell him the numbers are fixed and it's due Friday."*

JARVIS writes the mail as a proper sentence-clean message and asks nothing unless a recipient is unknown. Add contacts first: *"save contact Mr. Patel, email r.patel@acme.com"*.

**Privacy:** mail leaves your PC directly to your provider. No JARVIS-specific servers exist anywhere in this project.

---

## 5 · Text by voice → SMS (Twilio)

WhatsApp/Telegram sending (screen-driven) already worked; for real background **SMS** you need one Twilio account (free trial credit, ~$1/month for a number):

1. https://www.twilio.com → Sign up → copy **Account SID** and **Auth token**.
2. Phone numbers → Buy a number (pick one that supports SMS).
3. Fill the `.env`:

```ini
TWILIO_ACCOUNT_SID=ACxxxxxxxx
TWILIO_AUTH_TOKEN=xxxxxxxx
PHONE_JARVIS_NUMBER=+1415555xxxx     # the number you just bought
PHONE_OWNER_NUMBER=+9198xxxxxxxx      # your real mobile
```

4. Say: *"text Aman 98765 43210: running ten minutes late."* — works even in the background, no window juggling.

---

## 6 · JARVIS answers calls for you (same Twilio account)

This is the "receive the call, ask what the problem is, answer by itself, text me what the person said" feature.

1. Run the call agent (add `--phone` to step 3 to make it permanent):

```bash
python phone_agent.py --tunnel
```

   It prints a public webhook URL like `https://xxxx.trycloudflare.com` (needs free [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) or ngrok; also saved in `config/phone_webhook.json`).
2. Twilio console → your number → **Voice "A CALL COMES IN"** → `https://xxxx.trycloudflare.com/voice`, HTTP POST. Save.
   (`phone.enabled` and the port live in `config/settings.json`; start `main.py` once with phone.enabled to let JARVIS host it itself — `--tunnel` is only needed while you wire the webhook, or permanently via autostart `--phone`.)
3. Give people your JARVIS number, or **call forwarding**: Twilio number → set it to forward/relay when your phone is unreachable.
4. What happens: caller reaches JARVIS → it greets them, asks the problem, replies politely (never promises anything you haven't decided) → when the call ends **you get an SMS** with who called + a one-line summary; the full transcript is saved in `logs/calls.json`.
5. Ask JARVIS *"who called?"* / show the 🤙 gesture for the call report.

> The tunnel URL changes on every restart unless you run a persistent tunnel — `phone_agent.py --tunnel` prints the new URL and JARVIS logs it. For a fixed URL use an ngrok paid plan or a small VPS; instructions are printed by the tool itself.

---

## 7 · Holograms & colours

* Voice: *"show me the solar system"*, *"project a DNA helix in green"*, *"hologram of a rocket"*, *"display a chart of my sales"*. The workspace picks the closest 3D model, adds your caption, and tints it.
* New hands: 🖐 four → portal · 👌 OK → expand workspace · 🫰 heart → spawn hologram · 🤙 → call report.
* New themes: ⚙ CONFIG → Colour theme → **Aurora**, **Sunset**, **Prism** (rotating full spectrum). Remap any gesture in the same panel.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| "say Jarvis" does nothing | `pip install openwakeword`, restart, test with `python -m core.wake_word`; raise `wake_word.sensitivity` |
| Wake triggers on every sentence | lower sensitivity, raise `cooldown` |
| No mic in standby (autostart) | Windows Settings → Privacy → Microphone → allow desktop apps |
| E-mail: "Mail server refused" | wrong password type — you need an **App Password**, not your normal login |
| SMS: "not configured" | check the four TWILIO/PHONE lines in `.env` (no quotes, save, restart) |
| Caller reaches "the number is unavailable" | webhook not set or tunnel down — rerun `python phone_agent.py --tunnel`, update Twilio |
| Autostart didn't fire | check the Startup folder (Windows) or `~/.config/autostart` (Linux); run `install_autostart.py` again from the final install folder — it must not be inside a zip or moved afterwards |
