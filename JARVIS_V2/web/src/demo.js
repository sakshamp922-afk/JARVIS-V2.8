// Self-running demo used when the HUD is opened in a normal browser (no Python bridge).
// It feeds SYNTHETIC hand landmarks (a posable 3D hand model) through the same pipeline the real
// webcam data uses, so every holographic effect can be previewed and tested without a camera.
//   ?demo=asleep | setup | settings | quiet
//   ?holo=tour | orb | fist | shield | panel | blast | laser | portal | pinch | two | objects | wire | off
const DEFAULT_SETTINGS = {
  schema: 2, voice: "Charon", start_in_standby: false, hide_window_on_sleep: true, greet_on_wake: true,
  clap: { enabled: true, sensitivity: 0.55, claps_to_wake: 2, double_clap_sleeps: false },
  gestures: { enabled: true, camera_consent: true, camera_index: null, show_preview: true, active_in_standby: false, hold_seconds: 0.7, air_mouse_speed: 1.5,
    mapping: { open_palm: "wake_or_unmute", fist: "none", thumbs_up: "play_pause", thumbs_down: "stop_speaking", peace: "cycle_panel",
               three: "toggle_air_mouse", rock: "look_at_screen", point: "none", swipe_left: "prev_track", swipe_right: "next_track", swipe_up: "volume_up", swipe_down: "volume_down" } },
  holo: { enabled: true, orb: true, shield: true, blast: true, panel: true, wireframe: true, portal: true, objects: true, laser: true,
    particle_density: 1, glow: 1, speed: 1, quality: (() => { try { return new URLSearchParams(location.search).get("gfx"); } catch { return null; } })() || "ultra", sensitivity: 0.5, reduced_motion: false, blast_cooldown: 1.6, panel_offset: 1 },
  llm: { provider: "auto", gemini_model: "gemini-2.5-flash-lite" },
};

// ── posable hand model → MediaPipe-style normalised landmarks ─────────────
const MCP = [[-0.3, 1, 0], [-0.08, 1.05, 0], [0.14, 1, 0], [0.34, 0.9, 0]];
const SEG = [[0.45, 0.28, 0.24], [0.5, 0.3, 0.25], [0.46, 0.28, 0.23], [0.36, 0.22, 0.2]];
export function makeHand({ cx = 0.5, cy = 0.55, size = 0.16, pitch = 0, roll = 0, curl = [0, 0, 0, 0], thumb = "out", pinch = false, mirror = false } = {}) {
  const P = [[0, 0, 0], [-0.25, 0.15, 0.05]];
  const thumbPts = thumb === "out" ? [[-0.45, 0.35, 0.08], [-0.62, 0.52, 0.1], [-0.76, 0.68, 0.1]]
                 : thumb === "up" ? [[-0.42, 0.45, 0.25], [-0.45, 0.75, 0.3], [-0.46, 1.0, 0.3]]
                 : [[-0.35, 0.4, 0.2], [-0.25, 0.55, 0.3], [-0.12, 0.62, 0.32]];
  P.push(...thumbPts);
  MCP.forEach((m, f) => {
    P.push(m);
    let [x, y, z] = m; const c = pinch && f === 0 ? 0.45 : curl[f];
    SEG[f].forEach((len, k) => { const th = c * (k + 1) * 1.15; y += Math.cos(th) * len; z += Math.sin(th) * len; P.push([x, y, z]); });
  });
  if (pinch) { const tip = P[8]; P[4] = [tip[0] - 0.02, tip[1] - 0.03, tip[2]]; P[3] = [tip[0] - 0.2, tip[1] - 0.2, tip[2] - 0.05]; }
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  return P.map(([x, y, z]) => {
    if (mirror) x = -x;
    let y1 = y * cp - z * sp, z1 = y * sp + z * cp;           // pitch about x (palm-up when ≈ −1.4)
    let x2 = x * cr - y1 * sr, y2 = x * sr + y1 * cr;          // roll in the image plane
    return [cx + x2 * size, cy - y2 * size * 4 / 3, -z1 * size];
  });
}
const pinchRatioOf = lm => Math.hypot(lm[4][0] - lm[8][0], lm[4][1] - lm[8][1]) / (Math.hypot(lm[0][0] - lm[9][0], lm[0][1] - lm[9][1]) + 1e-6);
function hand(opts, pose, side = "Right") { const lm = makeHand(opts); return { lm, pose, side, score: 0.97, pinchRatio: pinchRatioOf(lm) }; }
const OPEN = [0, 0, 0, 0], FIST = [1, 1, 1, 1], POINT = [0, 1, 1, 1];

// scenario timelines: (t) → hands[]
const SCEN = {
  orb:    t => [hand({ cx: 0.3 + Math.sin(t * 0.5) * 0.04, cy: 0.6, size: 0.17, pitch: -0.25 }, "open_palm")],
  fist:   t => t < 1.6 ? [hand({ cx: 0.3, cy: 0.6, size: 0.17, pitch: -0.25 }, "open_palm")] : [hand({ cx: 0.3, cy: 0.6, size: 0.17, curl: FIST, thumb: "in" }, "fist")],
  shield: t => { const g = t < 0.9 ? 0 : Math.min(1, (t - 0.9) / 0.2); return [hand({ cx: 0.7, cy: 0.6, size: 0.15 + g * 0.06 }, "open_palm")]; },  // push, then hold
  panel:  t => [hand({ cx: 0.68, cy: 0.74, size: 0.15, pitch: -1.45 }, "open_palm")],
  blast:  t => { const g = t < 1.4 ? 0 : Math.min(1, (t - 1.4) / 0.22); return [hand({ cx: 0.36, cy: 0.62, size: 0.15 + g * 0.07, pitch: -0.2 }, "open_palm")]; },
  laser:  t => { const a = t * 3.1; return [hand({ cx: 0.5 + Math.cos(a) * 0.13, cy: 0.5 + Math.sin(a) * 0.17, size: 0.15, curl: POINT, thumb: "in" }, "point")]; },
  pinch:  t => [hand({ cx: 0.29 + Math.min(1, Math.max(0, (t - 2) / 2)) * 0.16, cy: 0.42, size: 0.15, pinch: t > 1.2, roll: t > 4 ? -(t - 4) * 0.5 : 0 }, t > 1.2 ? "unknown" : "open_palm")],
  two:    t => [hand({ cx: 0.3, cy: 0.58, size: 0.16 }, "open_palm", "Left"), hand({ cx: 0.7, cy: 0.58, size: 0.16, mirror: true }, "open_palm", "Right")],
  wire:   t => [hand({ cx: 0.45 + Math.sin(t) * 0.1, cy: 0.55, size: 0.17, curl: [0, 0, Math.max(0, Math.sin(t * 2)), Math.max(0, Math.sin(t * 2))], roll: Math.sin(t * 0.7) * 0.3 }, "open_palm")],
};
const TOUR = [["orb", 4], ["fist", 3.5], ["shield", 3.5], ["blast", 3], ["panel", 3.5], ["laser", 4.5], ["two", 3]];

export function startDemo(api) {
  const q = new URLSearchParams(location.search);
  const flag = q.get("demo") || "", holoQ = q.get("holo") || "tour";
  let settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  let muted = false, awake = flag !== "asleep", gest = true, air = false;
  const ev = (n, p = {}) => api.onEvent(n, JSON.stringify(p));

  setTimeout(() => {
    api.onSettings(settings);
    ev("platform", { os: "Windows" });
    ev("link", { online: true });
    ev("gestures", { enabled: true, consent: true });
    ev("camera", { state: holoQ === "off" ? "off" : "live" });
    if (!awake) { ev("asleep"); return; }
    api.onState("LISTENING");
    api.addLog("sys", "SYS: JARVIS online. (browser demo — synthetic hand data, no Python bridge)");
    api.addLog("you", "You: What's the weather like in Chandigarh?");
    api.addLog("ai", "Jarvis: 31 degrees and clear skies in Chandigarh, sir. Light breeze from the north-west.");
    api.addLog("gesture", "GESTURE: ✌ two-finger → switch panel");
    if (flag === "setup") ev("setup", { has_gemini: false, has_openrouter: false, os: "windows", detected: "windows" });
    if (flag === "settings") document.querySelector("#b-settings").click();
    if (flag === "holo") document.querySelector("#b-holo").click();
    const H = window.__jarvis.holo;
    if (H && holoQ === "objects") { ["globe", "brain", "robot", "core", "arch"].forEach((k, i) => setTimeout(() => H.spawn(k), i * 250)); }
    if (H && holoQ === "pinch") H.spawn("globe");
    if (H && holoQ === "portal") setTimeout(() => H.portal.openPortal(), 400);
    if (q.get("module")) window.__jarvis.HX?.setModule(q.get("module"));
    if (q.get("tool")) { api.onState("TOOL"); ev("tool", { name: "web_search", phase: "start" }); }
  }, 300);

  // metrics
  const m = { cpu: 22, mem: 48, net: 0.4, gpu: 31, tmp: 54 };
  const metrics = () => {
    for (const k in m) m[k] = Math.max(1, Math.min(k === "net" ? 9 : 98, m[k] + (Math.random() - 0.5) * (k === "net" ? 0.8 : 9)));
    api.onMetrics({ ...m, uptime: 3600 * 5 + performance.now() / 1000, procs: 287 });
  };
  for (let i = 0; i < 40; i++) metrics();
  setInterval(metrics, 1500);

  // conversation loop (skipped for focused effect previews)
  const script = [["LISTENING", 2600], ["THINKING", 1400], ["SPEAKING", 4200, "Sir, I've opened Spotify and queued your focus playlist. Shall I dim the lights as well?"], ["LISTENING", 3000]];
  let si = 0, speakT = 0;
  const step = () => {
    if (!awake || flag === "quiet" || (holoQ !== "tour" && holoQ !== "off") || q.get("tool")) return setTimeout(step, 1000);
    const [st, dur, line] = script[si++ % script.length];
    if (!muted) api.onState(st);
    if (line) {
      const words = line.split(" "); let w = 0;
      const iv = setInterval(() => { w++; api.onCaption("jarvis", words.slice(0, w).join(" ")); if (w >= words.length) clearInterval(iv); }, dur / words.length / 1.2);
      speakT = performance.now() + dur;
    }
    setTimeout(step, dur);
  };
  setTimeout(step, 1500);

  // audio levels + synthetic hands at 30 fps
  const t0 = performance.now();
  setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    const speaking = performance.now() < speakT && !muted;
    const out = speaking ? Math.max(0, 0.35 + 0.35 * Math.sin(t * 13) * Math.sin(t * 3.1) + Math.random() * 0.2) : 0;
    const mic = awake && !muted ? 0.05 + Math.max(0, Math.sin(t * 2.1)) * 0.1 * Math.random() : 0;
    api.setLevels(mic, out);
    let hands = [];
    if (gest && awake && holoQ !== "off" && holoQ !== "objects" && holoQ !== "portal") {
      if (holoQ === "tour") {
        const total = TOUR.reduce((a, [, d]) => a + d, 0); let tt = (t - 1) % total, i = 0;
        while (i < TOUR.length - 1 && tt > TOUR[i][1]) { tt -= TOUR[i][1]; i++; }
        if (t > 1) hands = SCEN[TOUR[i][0]](tt);
      } else if (SCEN[holoQ]) hands = SCEN[holoQ](Math.max(0, t - 1));
    }
    const h0 = hands[0];
    api.onHand(h0 ? { present: true, hands, lm: h0.lm, pose: h0.pose, hold: 0, pinch: h0.pinchRatio < 0.3, pinchRatio: h0.pinchRatio, air, fps: 30,
                      palm: [(h0.lm[0][0] + h0.lm[9][0]) / 2, (h0.lm[0][1] + h0.lm[9][1]) / 2] }
                   : { present: false, fps: 30, hands: [] });
  }, 33);
  api.S.camLive = true; document.body.classList.add("cam-live");

  return {
    handle(name, args) {
      switch (name) {
        case "sendText": api.addLog("you", "You: " + args[0]); setTimeout(() => api.addLog("ai", "Jarvis: (demo) Connect me through main.py and I'll actually do that, sir."), 700); break;
        case "toggleMute": muted = !muted; ev("mute", { muted }); api.onState(muted ? "MUTED" : "LISTENING"); break;
        case "sleep": awake = false; ev("asleep"); break;
        case "wake": awake = true; ev("awake"); ev("clap", { count: 2, action: "wake" }); break;
        case "toggleGestures": gest = !gest; settings.gestures.enabled = gest; api.onSettings(settings); ev("gestures", { enabled: gest, consent: true }); ev("camera", { state: gest ? "live" : "off" }); document.body.classList.toggle("cam-live", gest); break;
        case "toggleAirMouse": air = !air; ev("air_mouse", { on: air }); break;
        case "stopSpeaking": speakT = 0; api.onState("LISTENING"); api.onCaption("jarvis", ""); break;
        case "saveSettings": { const p = JSON.parse(args[0]); for (const k in p) settings[k] = typeof p[k] === "object" && p[k] && !Array.isArray(p[k]) ? { ...settings[k], ...p[k] } : p[k]; api.onSettings(settings); break; }
        case "saveSetup": ev("setup_done"); break;
        case "setCameraConsent": settings.gestures.camera_consent = !!args[0]; api.onSettings(settings); break;
        case "clearFile": api.onFileInfo(""); break;
        case "toggleFullscreen": document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); break;
        case "openUrl": window.open(args[0], "_blank"); break;     // explicit user click in the browser preview only
        // research needs the Python backend — the preview never fakes search results
        case "startResearch": case "retrySource": case "reanalyze": case "saveReport":
          ev("toast", { icon: "⌕", title: "BACKEND REQUIRED", sub: "run python main.py — the browser preview can't search the web" }); break;
        case "researchHistory": ev("research_history", { items: [] }); break;
      }
    },
  };
}
