# 🤖 J.A.R.V.I.S — MARK XL

Real-time Gemini Live voice assistant for Windows, macOS and Linux, now with a
**holographic 3D interface**, **double-clap wake-up**, **hand-gesture control** and
**in-dashboard web research with cited sources**.

---

## ⚡ Quick start

```bash
pip install -r requirements.txt      # or:  python setup.py   (also installs Playwright + the hand model)
python main.py
```

First launch asks for your **Gemini** API key (OpenRouter is optional). Keys are saved to `config/api_keys.json`.
Python 3.11 or 3.12 recommended. You need a microphone; a webcam is optional (for gestures).

**Want the clap to open JARVIS even when it isn't running?**

```bash
python install_autostart.py          # starts a tiny clap listener at every login
```

Then just **clap twice** — JARVIS opens, boots up and greets you.

---

## 🛠 New in v2.8 — builds 3D models, watches your work, answers your mail

**Makes real 3D models.** "JARVIS, make a 3D model of a red sports car" → Gemini designs it from solid parts, JARVIS writes
`.glb` (Windows 3D Viewer, Paint 3D, Blender) **and** `.stl` (3D printing) into `Documents/JARVIS Models`, **opens it on screen by
itself**, and projects the same model as a materialising hologram. No key / no internet → a built-in design is used
(car, house, robot, tree, rocket, plane, chair, table, tower, boat, snowman, lamp). Test it without voice:
`python -m actions.model_maker "a blue robot"`  (add `--offline` to skip the AI).

**Checks your work in the background.** "Keep an eye on my work" → every 2 minutes one screenshot is reviewed for errors, failing
builds, typos, wrong totals. Notes go to `logs/work_journal.jsonl`; real problems are shown in the HUD and spoken (once per problem).
"What did I do today?" reads the summary. Off until you turn it on; skips windows with password/bank/incognito in the title
(settings `work_watch.skip`). Screenshots go to Gemini for analysis and are not saved.

**Reads and answers your e-mail.** "Any new emails?", "read the second one", "reply, tell him Friday works". "Answer my emails
automatically" turns on auto-replies: newsletters, mailing lists and no-reply senders are skipped, one reply per sender per 12 h,
max 20 a day, every reply is signed as your AI assistant and logged to `logs/email_autoreply.jsonl`. Optional allow-list:
`EMAIL_AUTOREPLY_ONLY` in `.env`. Same Gmail App Password as sending (enable IMAP in Gmail settings).

**Safer WhatsApp.** With a saved number the chat is opened through `whatsapp://send`, so the message can only reach that number.
With only a name, JARVIS reads the opened chat's header back and **refuses to send if it is the wrong person** (before, an unknown
name sent the text into whatever chat was open). Hindi, emoji and ₹ now arrive intact (they used to be silently dropped).
Set `WHATSAPP_COUNTRY_CODE=91` in `.env` for numbers saved without +91.

**New holograms:** spiral galaxy, black hole with a spinning accretion disk, holographic city, rotating 4D tesseract
("show me a black hole", "project a galaxy", "hologram of a city", "show a tesseract").

**Fixes:** Python 3.10 crashed with `NameError: BaseExceptionGroup` on any session error (now reconnects); `platform="signal"`
went to Instagram (substring "ig"); torus/lamp model bugs found by the new tests. Offline tests: `python -m unittest discover -s tests -v`.

---

## 🤖 New in v2.7 — the Autonomous Mark XL
JARVIS now behaves like the one in the movies: it lives on your PC, answers to its name, and handles the boring parts of your comms without you.

**Say the name.** `python -m pip install openwakeword` → from now on **"Jarvis"** (or "Hey Jarvis") wakes it from standby, no clapping needed. Runs 100 % offline on the always-on mic. Test it with `python -m core.wake_word`.
**Be there from boot.** `python install_autostart.py` → JARVIS starts *hidden* at every login, keeps running until you shut the PC down, and pops up the instant you say its name. (Voice command: "start with Windows".)
**Text and e-mail by voice.**
* "Text Aman: running ten minutes late" → SMS via Twilio (background, no screen needed) or WhatsApp as before.
* "E-mail Mr. Patel about the invoice, tell him it's attached" → JARVIS writes the mail, signs it as you, sends it from **your own mailbox** (Gmail app password / Outlook / any SMTP — see `.env.example`).
* "Save mom's number +91…" → the contact book (config/contacts.json) resolves names → numbers/addresses, and JARVIS keeps it updated itself.
**Answer your calls.** With one free Twilio number (`python install_autostart.py --phone`): callers reach JARVIS, it asks what the problem is, chats politely, then **SMS-es you who called and what they said**. "Who called?" or a 🤙 hand sign gives the full call report. Setup: SETUP_AUTONOMY.md.
**Show ANYTHING as a hologram.** "Show me the solar system", "project a DNA helix", "hologram of a rocket in red", "display a chart of my sales" — the workspace compiles the closest 3D hologram on the projector pad, with a caption, in the colour you asked for. New models: DNA, solar system, rocket, molecule, heart, knot, data chart, crystal, volcano, atom.
**Three new colours** (⚙ CONFIG → Colour theme): *Aurora* (emerald/teal/rose), *Sunset* (amber/coral/violet), *Prism* (the full rainbow, slowly rotating across panels). Every theme already paints each panel a different accent — Prism goes all the way.
**More hands** (hold ~0.7 s): 🖐 four = open portal · 👌 OK = expand workspace · 🫰 finger-heart = spawn a hologram · 🤙 call-me = missed-call report. Plus all the previous ones.
---
## 🎨 v2.6 — Best graphics by default, never lowered automatically

- **Best (full look)** is the default again: exactly the v2.2 graphics. That means sharp rendering (up to 1.75×),
  the full-size glow, live glass panels, no frame limit, and the original plasma-orb size and glow. Existing installs switch to Best once.
- JARVIS **no longer lowers your graphics by itself**, whether memory is full, the graphics card resets or the frame rate is low.
  It only writes a warning in the Activity Log. If you want the automatic protection back, turn on
  HOLO FX → *Let JARVIS lower graphics by itself when the PC struggles*, or pick *Auto*.
- Kept from v2.3–v2.5, because they fix behaviour rather than change the look: the smoother voice, Gemini for helper tasks,
  reliable "look at my screen", the fist-vs-pinch fix, holograms not being pulled into your face, and the 3D view recovering
  after a graphics-card reset instead of staying black.

---

## ⚡ New in v2.5 — the High look at a higher frame rate

- **High** keeps the full look: every particle, the glow and the trails. It is now much cheaper to draw:
  - The glow is computed at half size. It's a blur, so it looks the same, at about a quarter of the work.
  - The panels skip the live blur behind them.
  - Anti-aliasing on the window is off. The glow pipeline never used it; it only cost memory and time.
- **Ultra** (new, HOLO FX → Graphics quality) is the old High: sharper rendering, full-size glow, live glass panels
  and no 60 fps limit. Use it on PCs with a strong graphics card.
- **Auto** now goes up to High when your PC keeps 60 fps for 30 seconds.

---

## 🩹 New in v2.4 — fixes from a real screen recording

- **A fist is no longer a pinch.** A closed fist puts the thumb next to the curled index finger, and that used to
  grab holograms by accident. A real pinch needs the index fingertip held out in front of the palm.
- **Holograms can't be pulled into your face.** A grabbed hologram stops when it fills about half the screen,
  and the glow is toned down while you hold it. Before, it could fill the whole view and turn it white.
- **Memory guard:** when the PC's RAM is 90% full or more, Windows starts swapping to disk, the window freezes and
  the voice stutters. JARVIS now switches to lighter graphics, tells you to close apps, and restores full graphics once memory is back below 82%.
- **Fixed quality levels are protected too.** If "High" only reaches 41 fps or the graphics card resets, JARVIS
  steps down and says why in the Activity Log. Choose *Auto* in HOLO FX to let it pick.
- **"Look at my screen" is reliable.** It is now one quick Gemini request whose answer JARVIS speaks in its normal voice.
  The old version kept a second always-open voice connection with its own speaker stream; when that connection
  timed out ("keepalive ping timeout") you got silence. Screenshots are also sharper now (1280×720), so on-screen text can be read.
- **Gemini 3.x helper fix:** newer Gemini models rejected a "thinking off" setting with "400 invalid argument".
  It is now sent only to models that support it.

---

## 🛠 New in v2.3 — smoother and more stable

- **No more up-and-down graphics.** Auto quality now starts from the level that last ran smoothly on your PC.
  - It drops a level after about 3 s of stutter.
  - It goes up only after 30 s of perfectly smooth frames, at most once per session.
  - It never returns to a level that already stuttered. The old version kept switching between high and
    medium every few seconds, which caused regular hitches.
- **Frame cap:** never more than 60 frames per second (30 in standby or on the *minimal* level).
  120 and 144 Hz screens used to draw more than twice the frames for no visible gain.
- **Lighter glass:** below *high*, the panels skip the live blur behind them, which is very costly on laptop graphics.
- **Graphics-card reset recovery:** if the driver resets the 3D view, you see a soft placeholder instead of a black screen.
  - The 3D view comes back on its own at one quality level lower.
  - If it can't come back, the interface reloads in a lighter mode, and as a last resort uses a simple 2D core for that session.
  - After two resets, **safe graphics mode** turns on for the next start. You can toggle it in ⚙ CONFIG.
  - The graphics chip in use is shown in the Activity Log and recorded in `logs/graphics.log`.
- **Smoother voice:** JARVIS now buffers about 0.15 s of speech before speaking. A slow network moment becomes
  one short pause instead of choppy audio.
- **Lighter hand tracking** when it runs inside JARVIS (the built-in tracker): it analyses about 15 frames a second
  and leaves CPU time for the voice.
- **Helper AI on Gemini:** memory saving, YouTube, flight search, desktop code and screen reading now use your
  **Gemini key**. OpenRouter is optional (⚙ CONFIG → Helper AI).
  - A rejected key is skipped right away instead of being retried against 22 models.

---

## ✨ New in v2.2 — holographic vision

- **Plasma Nebula theme (new default):** deep-space backdrop with a procedural nebula and real point stars.
  Panels are holographic glass, and each one has its own accent colour: cyan, violet, blue, magenta or teal.
  The other themes are still in ⚙ CONFIG → Colour theme.
- **Plasma core:** a blue plasma sphere with live lightning arcs and HUD dial rings.
  - It pulses with JARVIS's voice and sends energy waves while it is thinking.
  - The rings spin fast while a tool runs and stay calm when idle.
- **Speaking face hologram:** while JARVIS talks, a particle-and-wireframe face rises from a projector pad.
  - Its jaw follows the real voice level, and it looks toward your cursor.
  - It carries *FACIAL MESH v3.1 · SCANNING · STRUCTURAL ANALYSIS* labels.
  - It dissolves 1.3 s after speech stops.
- **Holographic workspace** (dock **WORKSPACE**, or hold both palms open):
  - A tilted glass screen opens in space with an interactive hologram in the middle: exploded engine
    assembly with callouts, dot-matrix globe on a projector, AI brain, robot, energy core or architecture.
  - The left side shows **PARAMETERS** and **TELEMETRY** with real system numbers.
  - The right side shows a live **SCHEMATIC** of the model, big CPU/MEM readouts and a **MENU**.
  - Pinch-drag orbits the model and pulling your hand back zooms in. Point at a menu item and hold for 1 s to pick it.
  - Keys: ←/→ change model, `E` explodes or assembles it, `R` resets the view, `Esc` closes.
- **You can see your hand:**
  - **AR mirror:** a faint camera reflection behind the HUD. Toggle it with the `AR` button on the camera preview.
  - **X-ray hand:** glowing bones in a different colour per finger, joint rings, a hex-grid palm, data pulses
    running along the fingers, a scan frame and a live `X-RAY · SIDE · POSE · confidence` label.
- **Wake hologram:** when JARVIS wakes, a globe, brain or robot assembles from particles.
  - It steps aside while the face is speaking and disintegrates after 30 s or when JARVIS sleeps.
  - Grab it once with a pinch and it stays.
- **Colours everywhere:** the shield, portal, laser, panel and blast are now cyan, violet and magenta instead of all blue.

| Gesture (v2.2 mapping) | What it does |
|---|---|
| ✋ open palm | plasma orb above your palm. Spread your fingers to grow it; turn your wrist to rotate it |
| ✊ fist | the orb compresses into a hot, dense sphere |
| ✋→ push toward the camera | energy wave / repulsor blast |
| ✋→ push, then keep the palm there | hexagonal repulsor shield with ripples |
| ☝ point | laser pointer. Draw a circle to open the energy portal |
| 🤏 pinch | grab a hologram. Twist your wrist to rotate it; pull your hand back to bring it closer |
| 🤏🤏 pinch with both hands | spread your hands apart to scale the hologram |
| 🙌 both palms open, held | full-screen holographic workspace |
| ✌ two fingers | switch panels (in the workspace: next model) |

---

## 🆕 What's new in Mark XL

### 🌌 Holographic 3D interface
- Real-time **WebGL / Three.js** scene: a living energy core that ripples with JARVIS's actual voice,
  orbiting particle field, rotating holo-rings, geodesic shell, HUD tick ring, perspective grid floor and bloom glow.
- Colour-coded states: **cyan** listening · **amber** thinking · **bright cyan + orange** speaking · **red** muted · **deep blue** standby.
- **Live captions** of what you and JARVIS are saying, audio-reactive waveform, system diagnostics with sparklines,
  chat-style activity log, drag-and-drop file uplink, boot sequence, wake shockwave.
- Your tracked hand is rendered as a **3D hologram** in the scene. Drag the core with the mouse (or pinch-and-drag with
  your hand) to spin it; scroll to zoom; double-click to reset.
- Settings panel (⚙ CONFIG) for clap sensitivity, gestures, voice and the full gesture → action mapping.
- System-tray icon (Wake / Standby / Mute / Quit). Falls back to the classic 2D UI automatically if `PyQt6-WebEngine` is missing.

### 👏 Clap to wake
- **Double clap** → JARVIS wakes from standby (window pops up, mic opens, short greeting).
- Say *"Jarvis, go to sleep"* (or press **F7** / the power button) → standby: window tucks into the tray,
  Gemini disconnects (saves quota), the mic only listens for claps.
- The detector checks loudness vs. the room's noise floor, attack speed, decay time and brightness, so speech,
  desk knocks and music are ignored. Tune it in ⚙ CONFIG, or run `python clap_launcher.py --test` to see what it hears.
- `install_autostart.py` adds a lightweight launcher at login. If JARVIS isn't running, a double clap starts it;
  if it is (even hidden), it just wakes it. Use `--standby` to autostart the full JARVIS hidden instead, or `--remove` to uninstall.

### ✋ Gesture control (webcam + MediaPipe)
Hold a pose still for ~0.7 s (a ring fills up in the gesture panel) to trigger it:

| Gesture | Default action |
|---|---|
| ✋ Open palm | Wake / unmute |
| 👍 Thumbs up | Play / pause media |
| 👎 Thumbs down | Silence JARVIS (stop talking) |
| ✌️ Two fingers | Switch module panel |
| 🤟 Three fingers | Air mouse on / off |
| 🤘 Rock | "Look at my screen" |
| ⇠ ⇢ Swipe left / right | Previous / next track |
| ⇡ ⇣ Swipe up / down | Volume up / down |

**Air mouse** (🤟 hold, **F8** or *"Jarvis, turn on the air mouse"*): move your hand to steer the real cursor,
**pinch** thumb + index to click (hold the pinch to drag), make a **fist and move** to scroll, 🤟 again to exit.

Every mapping can be changed in ⚙ CONFIG. The camera is used only while gesture control is on and JARVIS is awake
(optionally also in standby so an open palm can wake it). The hand model (~7 MB) downloads once on first use into
`config/models/`.

### 🖐️ Holographic hand effects (Mark XL · HOLO)
Real-time Three.js + custom GLSL, driven by the **real** MediaPipe landmarks of up to two hands.
Everything here is visual only — no holographic gesture ever runs a system command.

| Gesture | Effect | Keyboard / mouse |
|---|---|---|
| ✋ Open palm | **Blue plasma orb** above the palm: fbm plasma shell, hot core, light scatter, electric filaments, particles converging on spawn; follows the palm, energy reacts to movement & tracking confidence, fades out smoothly when the hand leaves | `O` (orb follows cursor) |
| ✊ Fist (after the orb) | Orb compresses into a smaller, hotter sphere; opens again with the palm | hold mouse button |
| ✋ pushed toward the camera | **Repulsor blast**: charge → core → shockwave → beam/projectile with arcs & particle trail → impact ripple on the core (configurable cooldown) | `B` |
| ✋ pushed toward the camera, then kept there | **Repulsor shield**: hexagonal energy dome, concentric rings, flowing lines, ripples from the palm, expand/retract | `H` |
| 🫴 Palm facing up | **Palm control panel**: rotating rings, Voice · Vision · System · Agents nodes with live status, parallax, spring-smoothed follow | `C` |
| ☝ Point | **Laser pointer** — dwell on a holographic button to press it | mouse |
| ☝ draw a circle | **Energy portal** with a module menu (Chat · Vision · Agents · System Monitor · Files) | `P`, ←/→, Enter |
| 🤏 Pinch | **Grab a hologram**, move it, twist your wrist to rotate it; pinch with both hands and pull apart to scale | drag · right-drag · wheel |
| 🙌 Both palms, held | Expand / restore the holographic workspace | `W` |
| ✌ Two-finger hold | Switch module panel | `Tab` |

Also: **X-ray hand wireframe** (joints, bones, fingertip trails, palm-orientation ring, side · gesture · confidence label — `X`),
**particle materialisation** for every hologram and the portal, five procedural **3D holograms**
(globe, AI brain, wireframe robot, energy core, system architecture — keys `1`–`5`, `Del`, `0`),
and an **AI avatar core** whose look follows real app events: listening ripples, inward particle flow while thinking,
orbiting activity satellites while a tool runs, a success flash, an amber error state, a dimmed OFFLINE state, and
voice-synced pulses (labelled *estimated* if no real audio level is available).

**HOLO FX** (dock) opens the Holographic Effects panel: master switch, webcam toggle, per-effect toggles, particle density,
glow, animation speed, gesture sensitivity, blast cooldown, panel offset, graphics quality (auto/high/medium/low — auto steps
down when FPS drops) and reduced motion, plus live camera / tracking / gesture / animation status. Preferences persist in
`config/settings.json`. The webcam only starts **after you allow it** in the permission dialog, and `■ STOP CAMERA` / `F6`
turn it off at any time. A broken effect is switched off on its own (and reported) without stopping the rest of the HUD.
Voice works too: *"Jarvis, open the portal"*, *"show me a hologram of a globe"*, *"clear the holograms"*.

### ⚙️ Faster, sturdier core
- **One always-on microphone stream** shared by Gemini, the clap detector and the visualiser (32 ms blocks, half the old latency).
- **Session resumption + context compression**: conversations survive reconnects and are no longer cut off after ~15 minutes.
- **Parallel tool calls** — independent tools run at the same time instead of one after another.
- Accurate speaking detection (based on actual playback), so the mic re-opens exactly when JARVIS finishes.
- **Barge-in**: 👎 gesture or the SILENCE button cuts a long answer short.
- Audio queue overflow fixed (old code could throw when the network stalled), smarter reconnect back-off,
  clear error in the log if the API key is wrong.
- Single-instance guard: starting JARVIS twice just wakes the running copy.
- System monitor no longer spawns PowerShell / `nvidia-smi` every 1.5 s, and never flashes console windows.
- `game_updater` no longer crashes JARVIS on macOS / Linux (Windows-registry import made optional).
- Gesture control shares the webcam with the vision tool, so *"what do you see on my camera?"* still works.

---

## 🔎 Web research inside the dashboard

Ask *"Research the latest AI agent developments"*, *"Compare LangGraph, CrewAI and AutoGen"* or
*"Summarise https://…"* by voice, in the command box, or in the **RESEARCH** workspace (dock button or
<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd>). JARVIS searches the web on the backend, reads the pages,
and writes a cited report **inside the dashboard**. No browser window opens.

### 1 · Set a search key (once)
JARVIS needs a real search API. Keys are read from **environment variables** (or a `.env` file next to `main.py`)
and never reach the web page.

| Provider | Variable | Notes |
|---|---|---|
| **Tavily** (recommended) | `TAVILY_API_KEY` | free tier at app.tavily.com |
| Brave Search API | `BRAVE_SEARCH_API_KEY` | api-dashboard.search.brave.com |
| DuckDuckGo | — | keyless fallback via `ddgs`; less reliable, can be rate-limited |

Windows (new terminal afterwards):
```bat
setx TAVILY_API_KEY "tvly-xxxxxxxxxxxxxxxx"
```
…or copy `.env.example` to `.env` and paste the key there. Optional: `JARVIS_SEARCH_PROVIDER=tavily|brave|duckduckgo`.
The analysis uses your existing Gemini key (`config/api_keys.json`).

### 2 · How it works
`understand → search → read → analyse → report`. Each step in the workspace is a real backend event.
- **Sources panel**: title, domain, date, search excerpt, and a **FULL TEXT** / **SNIPPET ONLY** / **NOT ACCESSIBLE** badge with the reason. Use **EXPAND** to read the extracted text and links, **RETRY** to fetch again, and **OPEN ↗** to open the page in your browser yourself.
- **Answer**: Summary · Key findings · Comparison table · Caveats & gaps. Every claim carries `[n]` citations; click one to jump to its source. Citations to sources that don't exist are removed and flagged.
- **Cancel** anytime with the button, *"stop the research"*, or by typing it. **SAVE REPORT** writes Markdown to `Documents/JARVIS Research/`. **HISTORY** keeps the last 40 jobs.
- The 3D core follows the job: SEARCHING → READING → ANALYZING → PRESENTING (or ERROR).

### 3 · Routing: research vs. "open it in my browser"
`core/router.py` decides what each request is:
- research or URL-summary requests stay in the app;
- *"open example.com in my browser"* or *"go to youtube.com"* still uses the normal browser tools;
- maths and chit-chat are answered directly.

If Gemini tries a browser tool for research anyway, the guard reroutes it in-app. Clicking, typing and form-filling in the browser still work as before.

### 4 · Safety and limits
- Pages are fetched by Python only, with no JavaScript run.
- Blocked destinations: localhost, private and link-local networks, and cloud metadata endpoints. URLs with credentials and non-web ports are refused too. DNS is re-checked on **every redirect** and connections are pinned to the vetted IP.
- `robots.txt` is respected. Logins, CAPTCHAs and paywalls are **never bypassed**; JARVIS falls back to the search snippet and says so.
- Page text is fenced as untrusted data, so instructions inside a page are ignored and cannot trigger tools.
- Limits live in `config/settings.json` → `research.limits`:
  - 4 queries, 6 full pages, 90 s and 3,500 output tokens per job;
  - 12 s per page and 30 searches/min.

---

## 🎨 Colour themes

⚙ **CONFIG → Colour theme** switches the whole interface: the 3D core, grid, panels and text. It previews live while you choose.
- **Plasma Nebula — Blue, Violet & Magenta** (default since v2.2)
- **Iron Man — Crimson & Gold**
- **Arc Blue** (the classic look)
- **Emerald Matrix**
- **Nebula Violet**

Warning colours keep their meaning in every theme: grey or red means muted, orange means error.

---

## ⌨️ Shortcuts

| Key | Action |
|---|---|
| F4 | Mute / unmute microphone |
| F6 | Gesture control on / off |
| F7 | Standby / wake |
| F8 | Air mouse on / off |
| F11 | Fullscreen (Esc to leave) |
| / | Focus the command box |
| Ctrl+Shift+R | Research workspace (Esc closes) |
| W | Holographic workspace (←/→ model · E explode · R reset · Esc close) |

---

## 🗂 Project layout (new files)

```
main.py                 Gemini Live engine (rewritten: wake/sleep, sensors, resumption, parallel tools)
ui.py                   PyQt6 host for the 3D interface (QWebEngine + QWebChannel bridge)
ui_classic.py           original 2D interface (automatic fallback)
web/                    the holographic HUD — index.html, style.css, jarvis.bundle.js, fonts/
web/src/                readable source of the bundle (scene.js = Three.js core, main.js = HUD, demo.js)
core/audio_hub.py       single shared microphone stream
core/clap_detector.py   double-clap detector
core/gesture_engine.py  MediaPipe hand tracking, gestures, air mouse
core/settings.py        config/settings.json (clap, gestures, voice…)
core/instance.py        single-instance + wake channel (localhost:47391)
core/tools.py           Gemini tool declarations (+ research, read_webpage, research_control, standby_jarvis, jarvis_controls)
core/router.py          central task router + browser-tool guard
core/research/          in-app research: engine.py (pipeline), search.py (Tavily/Brave/DDG),
                        fetch.py + netguard.py (safe page reader, SSRF guard), extract.py, service.py (UI/voice glue)
web/src/research.js     the Research workspace panel
web/src/workspace.js    v2.2 holographic workspace (glass screen, stage hologram, schematic, menu)
web/src/avatar.js       v2.2 speaking face hologram
web/src/holo/           hand effects: plasmaOrb, repulsor (blast + shield), holoPanel, portal, laser,
                        wireframe (X-ray hand), objects (engine, globe, brain…), landmask (Natural Earth, public domain)
clap_launcher.py        background double-clap listener
install_autostart.py    start the listener (or JARVIS in standby) at login
```

Open `web/index.html` directly in a browser to see the interface in demo mode with a synthetic 3D hand
(`?holo=tour` default, or `orb`, `fist`, `shield`, `panel`, `blast`, `laser`, `two`, `pinch`, `objects`, `portal`, `wire`;
`?demo=asleep|settings|setup|holo`).
To rebuild the bundle after editing `web/src/`:
`npx esbuild web/src/main.js --bundle --format=iife --minify --outfile=web/jarvis.bundle.js` (with `three@0.170` installed: `npm i three@0.170.0 esbuild`).

---

## 🛠 Troubleshooting

- **Plain 2D window (title says "classic UI")** → JARVIS now installs the missing parts itself on start-up. If that fails, run `python -m pip install --upgrade PyQt6 PyQt6-WebEngine mediapipe opencv-python pyautogui` with the same Python you start JARVIS with. The exact reason is shown in the Activity Log.
- **"DLL load failed … An Application Control policy has blocked this file"** → Windows Smart App Control blocked a freshly downloaded library. Mark XL no longer uses `google.generativeai`/grpcio (the usual culprit), and any tool whose library is blocked is now just switched off (listed in red in the Activity Log) instead of stopping JARVIS.
- **Black / frozen 3D view** → update your graphics driver; JARVIS falls back to a 2D orb if WebGL is unavailable.
- **Slow or choppy holograms** → HOLO FX → Graphics quality → *medium* or *low*. Low turns off the plasma detail, extra lightning and most face particles.
- **Screen flickers or goes black** → ⚙ CONFIG → *Safe graphics mode*, then restart. It also turns on by itself after two graphics-card resets. On laptops with two graphics chips, set **python.exe** and **QtWebEngineProcess.exe** to *High performance* in Windows Settings → System → Display → Graphics. `logs/graphics.log` shows which chip is used.
- **Everything freezes / stutters and System Diagnostics shows MEM above 90%** → the PC is out of memory. Close browser tabs, VS Code and other programs you aren't using. JARVIS already switches to lighter graphics on its own when this happens.
- **Voice cuts in and out** → usually the network. v2.3 buffers about 0.15 s of speech to smooth this out. Close downloads or streams running on the same connection.
- **Don't want the camera reflection** → click `AR` on the camera preview (or HOLO FX → AR mirror).
- **Claps not detected / too sensitive** → ⚙ CONFIG → Sensitivity, or `python clap_launcher.py --test`.
- **"camera could not be opened"** → pick another camera index in ⚙ CONFIG, close other apps using the webcam.
- **Gestures say "needs mediapipe"** → `pip install mediapipe opencv-python`.
- **Hand model download failed** → download
  `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task`
  and place it in `config/models/`.
- **Research says "search failed" / "no search provider configured"** → set `TAVILY_API_KEY` (see *Web research*), then restart JARVIS. The error shown is the real one: nothing is made up when search fails.
- **A source shows NOT ACCESSIBLE** → the site needs a login, shows a CAPTCHA, blocks bots or disallows crawling. JARVIS won't bypass that; use **OPEN ↗** to read it yourself.
- **macOS** → allow Microphone, Camera and Accessibility (for the air mouse) for your terminal / Python.

---

## ⚠️ License & credits

Based on **MARK XXXIX-OR by FatihMakes** ([YouTube](https://www.youtube.com/@FatihMakes)) — Mark XL interface,
clap wake, gesture control and core-engine changes are modifications of that project.
Personal and non-commercial use only, under **[Creative Commons BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)**.
Three.js (MIT) and the Orbitron, Rajdhani and JetBrains Mono fonts (SIL OFL, see `web/fonts/`) are bundled.
The globe's land outline comes from Natural Earth (public domain), via world-atlas (ISC).
