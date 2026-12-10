// ═══════════════════════════════════════════════════════════════════════
//  J.A.R.V.I.S · Mark XL · HUD controller
//  Talks to Python through QWebChannel; falls back to a self-running demo
//  when opened in a normal browser (handy for tweaking the look).
// ═══════════════════════════════════════════════════════════════════════
import { createScene, THEMES, themeCSS, savedTheme } from "./scene.js";
import { startDemo } from "./demo.js";
import { initHolo } from "./hud_holo.js";
import { initResearch } from "./research.js";

const $ = s => document.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const GESTURES = {
  open_palm: ["✋", "Open palm"], fist: ["✊", "Fist"], thumbs_up: ["👍", "Thumbs up"], thumbs_down: ["👎", "Thumbs down"],
  peace: ["✌️", "Peace"], rock: ["🤘", "Rock on"], point: ["☝️", "Point"], four: ["🖐", "Four fingers"], three: ["🤟", "Three"],
  unknown: ["✦", "Tracking"], swipe_left: ["⇠", "Swipe left"], swipe_right: ["⇢", "Swipe right"],
  swipe_up: ["⇡", "Swipe up"], swipe_down: ["⇣", "Swipe down"],
  ok: ["👌", "OK"], love: ["🫰", "Finger heart"], call_me: ["🤙", "Call me"],
};
export const ACTIONS = {
  none: "—", wake_or_unmute: "Wake / unmute", wake: "Wake", sleep: "Standby", mute: "Mute mic", unmute: "Unmute mic",
  toggle_mute: "Toggle mic", toggle_air_mouse: "Air mouse on/off", stop_speaking: "Silence JARVIS", look_at_screen: "Analyse my screen",
  play_pause: "Play / pause", next_track: "Next track", prev_track: "Previous track", volume_up: "Volume up",
  volume_down: "Volume down", toggle_fullscreen: "Fullscreen",
  cycle_panel: "Switch panel", open_portal: "Open portal", toggle_workspace: "Expand workspace",
  take_screenshot: "Take screenshot", spawn_hologram: "Spawn hologram", call_report: "Missed-call report",
};
const HAND_LINKS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

// ── state ──────────────────────────────────────────────────────────────────
const S = {
  bridge: null, settings: {}, awake: true, muted: false, state: "INITIALISING",
  gestOn: false, camLive: false, air: false, clapOn: true, link: false, os: "",
  hand: null, setup: null,
};
// ── colour theme ───────────────────────────────────────────────────────────
function applyThemeCSS(name) {
  const c = themeCSS(name), r = document.documentElement.style;
  r.setProperty("--bg", c.bg); r.setProperty("--bg-rgb", c.bgRgb); r.setProperty("--surf-rgb", c.surf);
  r.setProperty("--input-bg", c.input); r.setProperty("--panel-solid", c.solid); r.setProperty("--text", c.text);
  r.setProperty("--dim", c.dim); r.setProperty("--faint", c.faint); r.setProperty("--on-pri", c.onPri);
  if (c.sec) r.setProperty("--sec-rgb", c.sec); else r.removeProperty("--sec-rgb");
  for (const k of ["sys", "gest", "log", "file", "cmd", "research"]) {          // per-panel accent colours (multi-colour themes)
    if (c.acc && c.acc[k]) r.setProperty(`--acc-${k}`, c.acc[k]); else r.removeProperty(`--acc-${k}`);
  }
  document.body.dataset.theme = name;
}
// prism theme: per-panel accent hues rotate slowly through the spectrum
const PRISM_ORDER = ["sys", "gest", "log", "file", "cmd", "research"];
const PRISM_DOCK = [["#b-mic", 0.99], ["#b-power", 0.11], ["#b-gest", 0.10], ["#b-research", 0.42], ["#b-air", 0.93],
                    ["#b-full", 0.55], ["#b-holo", 0.92], ["#b-ws", 0.78], ["#b-settings", 0.48]];
let prismState = null;
function stopPrismHue() { if (prismState?.timer) clearInterval(prismState.timer); prismState = null; }
function startPrismHue() {
  if (prismState) return;                     // guard: one interval only
  const base = Object.fromEntries(PRISM_ORDER.map((k, i) => [k, (THEMES.prism.css.acc || {})[k]]));
  const hueRotate = (h, rot) => (((h + rot / 360) % 1) + 1) % 1;
  const hueToCss = (h, s, l) => {                              // HSL → "r, g, b"
    const f = n => { const k = (n + h * 12) % 12;
      return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    return `${f(0)}, ${f(8)}, ${f(4)}`;
  };
  prismState = { rot: 0, timer: null };
  const tick = () => {
    prismState.rot = (prismState.rot + 1) % 360;
    const rgbToH = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
      if (!d) return 0;
      const hh = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return hh / 6; };
    PRISM_ORDER.forEach((k) => {
      const [r, g, b] = String(base[k]).split(",").map(v => parseInt(v.trim(), 10) / 255);
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
      const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0.8;
      document.documentElement.style.setProperty(`--acc-${k}`, hueToCss(hueRotate(rgbToH([r, g, b]), prismState.rot), Math.max(s, 0.7), Math.max(l, 0.5)));
    });
    for (const [sel, h] of PRISM_DOCK) { const n = document.querySelector(sel); if (n) n.style.setProperty("--acc", hueToCss(hueRotate(h, prismState.rot), 0.95, 0.6)); }
  };
  tick();
  prismState.timer = setInterval(tick, 2000);
}
function applyTheme(name, persist = true) {
  if (!THEMES[name]) name = savedTheme();
  stopPrismHue();                             // drop prism rotations (and their inline dock tints) on any theme change
  document.querySelectorAll("#dock button").forEach(b => b.style.removeProperty("--acc"));
  applyThemeCSS(name);
  try { scene.setTheme?.(name); } catch (e) { console.error(e); }
  if (name === "prism") startPrismHue();
  if (persist) { try { localStorage.setItem("jarvis.theme", name); } catch {} }
}
applyThemeCSS(savedTheme());
const scene = createScene($("#scene"));
if (savedTheme() === "prism") applyTheme("prism", false);   // first paint already in rotating spectrum mode
scene.setTheme?.(savedTheme());
window.__jarvis = { scene, S };
let HX = null;                       // holographic system glue (created at the end of this file)
let RS = null;                       // research workspace

// generic call into Python (or the demo)
const call = (name, ...args) => {
  if (S.bridge && typeof S.bridge[name] === "function") S.bridge[name](...args);
  else if (S.demo) S.demo.handle(name, args);
};

// ═══════════════════════════════════════════════════════════════════════
//  Panels
// ═══════════════════════════════════════════════════════════════════════
const METRICS = [["cpu", "CPU", "#00d4ff"], ["mem", "MEM", "#ffb000"], ["net", "NET", "#00ff9c"], ["gpu", "GPU", "#ff7a1a"], ["tmp", "TMP", "#ff5d8f"]];
const spark = {};
for (const [k, label, c] of METRICS) {
  const row = el("div", "metric");
  row.style.setProperty("--c", c);
  row.innerHTML = `<label>${label}</label><canvas class="spark"></canvas><b>--</b><div class="bar"><i></i></div>`;
  $("#metrics").append(row);
  spark[k] = { row, hist: [], c, cv: row.querySelector("canvas"), val: row.querySelector("b"), bar: row.querySelector(".bar i") };
}
function drawSpark(m) {
  const cv = m.cv, dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (!w) return;
  cv.width = w * dpr; cv.height = h * dpr;
  const g = cv.getContext("2d"); g.scale(dpr, dpr);
  const n = 40, pts = m.hist.slice(-n);
  if (pts.length < 2) return;
  g.beginPath();
  pts.forEach((v, i) => { const x = (i / (n - 1)) * w, y = h - 2 - (v / 100) * (h - 4); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.strokeStyle = m.c; g.lineWidth = 1.3; g.shadowColor = m.c; g.shadowBlur = 6; g.stroke();
  g.lineTo(((pts.length - 1) / (n - 1)) * w, h); g.lineTo(0, h); g.closePath();
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, m.c + "44"); gr.addColorStop(1, m.c + "00");
  g.fillStyle = gr; g.shadowBlur = 0; g.fill();
}
function onMetrics(js) {
  const d = typeof js === "string" ? JSON.parse(js) : js;
  HX?.onMetrics(d);
  memGuard(d.mem);
  const fmt = {
    cpu: v => [v, v.toFixed(0) + "%"], mem: v => [v, v.toFixed(0) + "%"],
    net: v => [Math.min(100, v * 10), v < 1 ? (v * 1024).toFixed(0) + " KB/s" : v.toFixed(1) + " MB/s"],
    gpu: v => v < 0 ? [0, "N/A"] : [v, v.toFixed(0) + "%"], tmp: v => v < 0 ? [0, "N/A"] : [Math.min(100, v), v.toFixed(0) + "°C"],
  };
  for (const [k] of METRICS) {
    if (d[k] == null) continue;
    const [pct, txt] = fmt[k](d[k]); const m = spark[k];
    m.hist.push(pct); if (m.hist.length > 60) m.hist.shift();
    m.val.textContent = txt;
    m.val.style.color = pct > 85 ? "var(--red)" : pct > 65 ? "var(--amber)" : "";
    m.bar.style.width = pct + "%";
    drawSpark(m);
  }
  if (d.uptime != null) { const h = Math.floor(d.uptime / 3600), mi = Math.floor((d.uptime % 3600) / 60); $("#m-uptime").textContent = `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`; }
  if (d.procs != null) $("#m-procs").textContent = d.procs;
}

// ── log ────────────────────────────────────────────────────────────────────
const LABEL = { you: "YOU", ai: "J.A.R.V.I.S", sys: "SYSTEM", err: "ALERT", file: "FILE", gesture: "SENSOR" };
function addLog(kind, text) {
  let body = String(text);
  body = body.replace(/^(you|jarvis|sys|file|err|gesture|clap)\s*:\s*/i, "");
  const m = el("div", "msg " + kind);
  const tm = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  m.innerHTML = `<div class="meta"><span>${LABEL[kind] || "SYSTEM"}</span><span>${tm}</span></div>${esc(body)}`;
  const log = $("#log"), stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.append(m);
  while (log.children.length > 220) log.firstChild.remove();
  if (stick) log.scrollTop = log.scrollHeight;
}

// ── captions ───────────────────────────────────────────────────────────────
let capTimer = 0;
function onCaption(who, text) {
  const c = $("#caption");
  if (!text) { c.classList.remove("show"); return; }
  c.querySelector(".who").textContent = who === "you" ? "YOU" : "JARVIS";
  c.querySelector(".txt").textContent = text.length > 220 ? "…" + text.slice(-220) : text;
  c.classList.add("show");
  clearTimeout(capTimer); capTimer = setTimeout(() => c.classList.remove("show"), 5000);
}

// ── state ──────────────────────────────────────────────────────────────────
const STATE_TEXT = { INITIALISING: "INITIALISING", LISTENING: "LISTENING", THINKING: "THINKING", PROCESSING: "PROCESSING", SPEAKING: "SPEAKING",
  MUTED: "MUTED", STANDBY: "STANDBY", TOOL: "EXECUTING TOOL", ERROR: "WARNING", OFFLINE: "OFFLINE — NO LINK", LINKING: "LINKING",
  SEARCHING: "SEARCHING THE WEB", READING: "READING SOURCES", ANALYZING: "ANALYSING", PRESENTING: "PRESENTING FINDINGS" };
function onState(s) {
  S.state = s;
  scene.setState(s);
  $("#state-label").textContent = STATE_TEXT[s] || s;
  document.body.classList.toggle("speaking", s === "SPEAKING");
  if (s === "LISTENING" || s === "SPEAKING" || s === "THINKING" || s === "TOOL") { S.link = true; chips(); }
  RS?.onState(s);
  if (s === "OFFLINE" || s === "LINKING") { S.link = false; chips(); }
  document.body.dataset.state = s;
  HX?.onState(s);
}

// ── chips / dock ───────────────────────────────────────────────────────────
function chips() {
  const set = (id, cls) => { const c = $(id); c.classList.remove("on", "warn", "bad"); if (cls) c.classList.add(cls); };
  set("#chip-link", S.link ? "on" : (S.state === "INITIALISING" || S.state === "LINKING" ? "warn" : "bad"));
  set("#chip-mic", S.muted ? "bad" : (S.awake ? "on" : "warn"));
  set("#chip-clap", S.clapOn ? "on" : null);
  set("#chip-gest", S.gestOn ? (S.camLive ? "on" : "warn") : null);
  set("#chip-air", S.air ? "on" : null);
  $("#b-mic").classList.toggle("alert", S.muted);
  $("#b-mic").classList.toggle("on", !S.muted);
  $("#b-mic span").textContent = S.muted ? "MUTED" : "MIC";
  $("#b-gest").classList.toggle("on", S.gestOn);
  $("#b-air").classList.toggle("on", S.air);
  $("#b-research").classList.toggle("on", !!RS?.isOpen);
  $("#b-power span").textContent = S.awake ? "STANDBY" : "WAKE";
  document.body.classList.toggle("cam-live", S.camLive);
}

// ── toasts ─────────────────────────────────────────────────────────────────
function toast(icon, title, sub, cls = "") {
  const t = el("div", "toast " + cls, `<span class="ic">${icon}</span><div><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>`);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 2800);
  while ($("#toasts").children.length > 3) $("#toasts").firstChild.remove();
}

// ═══════════════════════════════════════════════════════════════════════
//  Gestures — camera preview, skeleton, readout, legend
// ═══════════════════════════════════════════════════════════════════════
const camCv = $("#cam-overlay");
function drawCamOverlay(d) {
  const w = camCv.clientWidth, h = camCv.clientHeight, dpr = devicePixelRatio || 1;
  if (camCv.width !== w * dpr) { camCv.width = w * dpr; camCv.height = h * dpr; }
  const g = camCv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  if (!d || !d.present) return;
  const extra = (d.hands || []).slice(1);
  for (const hnd of extra) {
    const Q = hnd.lm.map(p => [p[0] * w, p[1] * h]);
    g.strokeStyle = "#7f9bff"; g.lineWidth = 1.4; g.beginPath(); for (const [a, b] of HAND_LINKS) { g.moveTo(...Q[a]); g.lineTo(...Q[b]); } g.stroke();
  }
  const P = d.lm.map(p => [p[0] * w, p[1] * h]);
  const col = d.pinch ? "#ffffff" : d.hold > 0 ? "#ffb000" : d.air ? "#b98cff" : "#5ff0ff";
  g.strokeStyle = col; g.lineWidth = 1.6; g.shadowColor = col; g.shadowBlur = 8;
  g.beginPath(); for (const [a, b] of HAND_LINKS) { g.moveTo(...P[a]); g.lineTo(...P[b]); } g.stroke();
  g.fillStyle = col;
  P.forEach((p, i) => { g.beginPath(); g.arc(p[0], p[1], [4, 8, 12, 16, 20].includes(i) ? 3.2 : 2, 0, 7); g.fill(); });
  if (d.hold > 0) {
    const c = P[9]; g.lineWidth = 3; g.strokeStyle = "#ffb000";
    g.beginPath(); g.arc(c[0], c[1], 22, -Math.PI / 2, -Math.PI / 2 + d.hold * Math.PI * 2); g.stroke();
  }
}
function onHand(js) {
  const d = typeof js === "string" ? JSON.parse(js) : js;
  S.hand = d;
  HX?.onHand(d);
  drawCamOverlay(d);
  if (d.fps != null) $("#gest-fps").textContent = d.present || S.camLive ? `${d.fps} FPS` : "";
  const ring = $("#hold-arc");
  if (!d.present) {
    $("#pose-icon").textContent = "·"; $("#pose-name").textContent = S.camLive ? "NO HAND" : "OFFLINE";
    $("#pose-action").textContent = S.camLive ? "show your hand to the camera" : "camera is off";
    ring.style.strokeDashoffset = 119.4; return;
  }
  const [ic, label] = GESTURES[d.pose] || GESTURES.unknown;
  const map = (S.settings.gestures || {}).mapping || {};
  let act = d.air ? (d.pose === "fist" ? "Scroll" : d.pinch ? "Click / drag" : d.pose === "peace" ? "Hold: exit air mouse" : "Moving cursor")
                  : (map[d.pose] && map[d.pose] !== "none" ? "Hold: " + ACTIONS[map[d.pose]] : "—");
  $("#pose-icon").textContent = ic; $("#pose-name").textContent = label.toUpperCase(); $("#pose-action").textContent = act;
  ring.style.strokeDashoffset = 119.4 * (1 - (d.hold || 0));
}
function onPreview(url) {
  const img = $("#cam"), ar = $("#ar-mirror");
  if (!url) { img.removeAttribute("src"); ar.removeAttribute("src"); S.camLive = false; chips(); return; }
  img.src = url;
  if (document.body.classList.contains("ar-on")) ar.src = url;
  if (!S.camLive) { S.camLive = true; chips(); }
}
function buildLegend() {
  const map = (S.settings.gestures || {}).mapping || {}, ul = $("#legend");
  ul.innerHTML = "";
  for (const [g, a] of Object.entries(map)) {
    if (!GESTURES[g]) continue;
    const li = el("li", a === "none" ? "off" : "", `<i>${GESTURES[g][0]}</i>${esc(ACTIONS[a] || a)}`);
    li.dataset.g = g; li.title = GESTURES[g][1];
    ul.append(li);
  }
}
function onGesture(g, action) {
  const [ic, label] = GESTURES[g] || ["✦", g];
  toast(ic, label.toUpperCase(), "→ " + (ACTIONS[action] || action).toUpperCase());
  scene.gesturePulse();
  const li = document.querySelector(`#legend li[data-g="${g}"]`);
  if (li) { li.classList.add("hit"); setTimeout(() => li.classList.remove("hit"), 1200); }
}

// ═══════════════════════════════════════════════════════════════════════
//  Events from Python
// ═══════════════════════════════════════════════════════════════════════
function onEvent(name, js) {
  let p = {}; try { p = js ? JSON.parse(js) : {}; } catch { p = { value: js }; }
  try { HX?.onEvent(name, p); } catch (e) { console.error(e); }
  try { if (RS?.onEvent(name, p)) return; } catch (e) { console.error(e); }
  switch (name) {
    case "platform": S.os = p.os; $("#m-os").textContent = { Windows: "WIN", Darwin: "macOS", Linux: "LINUX" }[p.os] || p.os; break;
    case "awake":   setAwake(true); break;
    case "asleep":  setAwake(false); break;
    case "mute":    S.muted = !!p.muted; chips(); break;
    case "link":    S.link = !!p.online; chips(); break;
    case "clap":    toast("👏", (p.count || 2) > 2 ? "CLAPS DETECTED" : "DOUBLE CLAP", p.action ? "→ " + p.action.toUpperCase() : "", "clap"); scene.clapPulse(); break;
    case "clap_single": scene.shockwave("#ffd27a", 2.5, 0.5); break;
    case "camera": {
      const msg = { "no-consent": "Waiting for your permission to use the camera", starting: p.msg || "Starting camera…", error: p.msg || "Camera error", off: "Press F6 or the ✋ button to enable" }[p.state];
      if (msg) $("#cam-msg").textContent = msg;
      S.camState = p.state; chips(); break;
    }
    case "gestures": S.gestOn = !!p.enabled;
      if (!p.enabled) { $("#cam-msg").textContent = "Gesture control is off — press F6 or the ✋ button"; onPreview(""); }
      else if (p.msg && (S.camState !== "live" || p.msg.startsWith("ERR"))) $("#cam-msg").textContent = p.msg.replace(/^ERR:\s*/, "");
      chips(); break;
    case "air_mouse": S.air = !!p.on; chips(); toast("🖱", p.on ? "AIR MOUSE ONLINE" : "AIR MOUSE OFF", p.on ? "pinch = click · fist = scroll · 🤟 hold = exit" : ""); break;
    case "drag":    document.body.classList.toggle("dragging", js === "enter"); break;
    case "setup":   openSetup(p); break;
    case "setup_done": $("#setup-modal").classList.remove("open"); toast("◈", "SYSTEMS INITIALISED", "neural uplink configured"); break;
    case "toast":   toast(p.icon || "◈", p.title || "", p.sub || ""); break;
  }
}
window.__jarvis.onEvent = onEvent;   // lets tests and the demo drive the same path Python uses

function setAwake(awake) {
  const was = S.awake;
  S.awake = awake;
  document.body.classList.toggle("asleep", !awake);
  scene.setAwake(awake);
  if (!awake) onState("STANDBY");
  else if (!was) { onState(S.muted ? "MUTED" : "LISTENING"); toast("⚡", "J.A.R.V.I.S ONLINE", "all systems nominal"); }
  chips();
}

function onSettings(js) {
  S.settings = typeof js === "string" ? JSON.parse(js) : js;
  S.clapOn = !!(S.settings.clap || {}).enabled;
  S.gestOn = !!(S.settings.gestures || {}).enabled;
  applyTheme((S.settings.ui || {}).theme || savedTheme());
  buildLegend(); chips();
  HX?.onSettings(S.settings);
  if ($("#settings-modal").classList.contains("open")) fillSettings();
}

// ═══════════════════════════════════════════════════════════════════════
//  Setup + settings modals
// ═══════════════════════════════════════════════════════════════════════
let setupOS = "windows";
function openSetup(p) {
  S.setup = p;
  setupOS = p.os || p.detected || "windows";
  $("#os-detected").textContent = p.detected ? `auto-detected: ${p.detected}` : "";
  $("#k-gemini").placeholder = p.has_gemini ? "•••••••• saved — leave blank to keep" : "AIza…";
  $("#k-or").placeholder = p.has_openrouter ? "•••••••• saved — leave blank to keep" : "optional — sk-or-…";
  document.querySelectorAll("#os-seg button").forEach(b => b.classList.toggle("on", b.dataset.os === setupOS));
  $("#setup-err").textContent = "";
  $("#setup-modal").classList.add("open");
  setTimeout(() => $("#k-gemini").focus(), 100);
}
document.querySelectorAll("#os-seg button").forEach(b => b.onclick = () => {
  setupOS = b.dataset.os; document.querySelectorAll("#os-seg button").forEach(x => x.classList.toggle("on", x === b));
});
$("#setup-form").onsubmit = e => {
  e.preventDefault();
  const g = $("#k-gemini").value.trim(), o = $("#k-or").value.trim(), p = S.setup || {};
  if (!g && !p.has_gemini) { $("#setup-err").textContent = "A Gemini API key is required."; return; }
  call("saveSetup", g, o, setupOS);
  $("#k-gemini").value = $("#k-or").value = "";
};

const getPath = (o, path) => path.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, path, v) { const ks = path.split("."); let c = o; ks.slice(0, -1).forEach(k => c = c[k] = c[k] || {}); c[ks.at(-1)] = v; }
function fillSettings() {
  document.querySelectorAll("#settings-form [data-k]").forEach(inp => {
    const v = getPath(S.settings, inp.dataset.k);
    if (inp.type === "checkbox") inp.checked = !!v;
    else if (inp.dataset.type === "camera") inp.value = v == null ? "" : String(v);
    else inp.value = v ?? "";
    const out = inp.parentElement.querySelector("output"); if (out) out.textContent = Number(inp.value).toFixed(2).replace(/0$/, "");
  });
  const grid = $("#map-grid"); grid.innerHTML = "";
  const map = (S.settings.gestures || {}).mapping || {};
  for (const g of Object.keys(map)) {
    if (!GESTURES[g]) continue;
    const sel = el("select"); sel.dataset.map = g;
    for (const [a, label] of Object.entries(ACTIONS)) { const o = el("option", null, esc(label)); o.value = a; sel.append(o); }
    sel.value = map[g];
    grid.append(el("span", null, `${GESTURES[g][0]} ${GESTURES[g][1]}`), sel);
  }
}
document.querySelectorAll("#settings-form input[type=range]").forEach(r => r.oninput = () => {
  r.parentElement.querySelector("output").textContent = Number(r.value).toFixed(2).replace(/0$/, "");
});
$("#settings-form").onsubmit = e => {
  e.preventDefault();
  const patch = {};
  document.querySelectorAll("#settings-form [data-k]").forEach(inp => {
    let v = inp.type === "checkbox" ? inp.checked : inp.type === "range" ? Number(inp.value) : inp.value;
    if (inp.dataset.type === "camera") v = inp.value === "" ? null : Number(inp.value);
    setPath(patch, inp.dataset.k, v);
  });
  const mapping = {}; document.querySelectorAll("#map-grid select").forEach(s => mapping[s.dataset.map] = s.value);
  setPath(patch, "gestures.mapping", mapping);
  call("saveSettings", JSON.stringify(patch));
  if (patch.ui && patch.ui.theme) applyTheme(patch.ui.theme);
  $("#settings-modal").classList.remove("open");
  toast("◈", "CONFIGURATION SAVED", "");
};
$("#settings-close").onclick = () => { $("#settings-modal").classList.remove("open"); applyTheme((S.settings.ui || {}).theme || savedTheme()); };
// live preview while choosing a theme
$("#theme-select").innerHTML = Object.entries(THEMES).map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join("");
$("#theme-select").onchange = e => applyTheme(e.target.value, false);   // preview only; saved with SAVE
$("#settings-keys").onclick = () => { $("#settings-modal").classList.remove("open"); openSetup({ ...(S.setup || {}), has_gemini: true, has_openrouter: true, os: S.setup?.os || "windows" }); };
document.querySelectorAll(".modal").forEach(m => m.addEventListener("mousedown", e => {
  if (e.target === m && m.id !== "setup-modal") m.classList.remove("open");
}));

// ═══════════════════════════════════════════════════════════════════════
//  Controls
// ═══════════════════════════════════════════════════════════════════════
$("#cmd").onsubmit = e => { e.preventDefault(); const v = $("#cmd-input").value.trim(); if (v) { call("sendText", v); $("#cmd-input").value = ""; } };
$("#b-mic").onclick = () => call("toggleMute");
$("#b-power").onclick = () => call(S.awake ? "sleep" : "wake");
$("#b-gest").onclick = () => call("toggleGestures");
$("#b-air").onclick = () => call("toggleAirMouse");
$("#b-stop").onclick = () => call("stopSpeaking");
$("#b-full").onclick = () => call("toggleFullscreen");
$("#b-research").onclick = () => RS?.toggle();
$("#b-cam-stop").onclick = () => { if (S.gestOn) call("toggleGestures"); };
$("#b-settings").onclick = () => { fillSettings(); $("#settings-modal").classList.add("open"); };
$("#drop").onclick = e => { if (!e.target.closest("#file-clear") && !$("#drop").classList.contains("has-file")) call("browseFile"); };
$("#file-clear").onclick = e => { e.stopPropagation(); call("clearFile"); };
document.addEventListener("click", e => {
  const a = e.target.closest("a[target=_blank]");
  if (a) { e.preventDefault(); call("openUrl", a.href); }
});
// browsers: stop dropped files from navigating away (Qt handles the real drop)
["dragover", "drop"].forEach(t => window.addEventListener(t, e => e.preventDefault()));
document.addEventListener("keydown", e => {
  if (e.key === "/" && document.activeElement !== $("#cmd-input") && !document.querySelector(".modal.open")) { e.preventDefault(); $("#cmd-input").focus(); }
  if (e.key === "Escape") document.querySelectorAll(".modal.open").forEach(m => m.id !== "setup-modal" && m.classList.remove("open"));
});

function onFileInfo(js) {
  const d = js ? JSON.parse(js) : null, drop = $("#drop");
  HX?.onFileInfo(d);
  drop.classList.toggle("has-file", !!d);
  if (!d) return;
  $("#file-ext").textContent = d.ext.slice(0, 5); $("#file-name").textContent = d.name; $("#file-meta").textContent = `${d.size} · ${d.cat}`;
  $("#file-name").title = d.path;
}

// ═══════════════════════════════════════════════════════════════════════
//  Clock, waveform, accent sync
// ═══════════════════════════════════════════════════════════════════════
function tickClock() {
  const d = new Date();
  $("#clock").textContent = d.toLocaleTimeString([], { hour12: false });
  $("#date").textContent = d.toLocaleDateString([], { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}
setInterval(tickClock, 1000); tickClock();

const wave = $("#wave"), wg = wave.getContext("2d");
let lastAccent = "";
scene.onFrame = sc => {
  const { hex, rgb } = sc.accentCSS();
  if (hex !== lastAccent) {
    lastAccent = hex;
    document.documentElement.style.setProperty("--pri", hex);
    document.documentElement.style.setProperty("--pri-rgb", rgb);
    document.documentElement.style.setProperty("--line", `rgba(${rgb},.18)`);
    document.documentElement.style.setProperty("--line-strong", `rgba(${rgb},.45)`);
  }
  const dpr = devicePixelRatio || 1, w = wave.clientWidth, h = wave.clientHeight;
  if (!w) return;
  if (wave.width !== Math.round(w * dpr)) { wave.width = w * dpr; wave.height = h * dpr; }
  wg.setTransform(dpr, 0, 0, dpr, 0, 0); wg.clearRect(0, 0, w, h);
  const N = 72, bw = w / N, L = sc.level, t = sc.time;
  for (let i = 0; i < N; i++) {
    const x = i - N / 2 + 0.5, falloff = Math.exp(-(x * x) / (N * N * 0.09));
    const n = 0.5 + 0.5 * Math.sin(i * 0.9 + t * 9) * Math.sin(i * 0.37 - t * 5.3);
    const amp = (0.06 + L * (0.35 + 0.65 * n)) * falloff * (sc.awake ? 1 : 0.4);
    const bh = Math.max(1.5, amp * h);
    wg.fillStyle = `rgba(${rgb},${0.25 + amp * 0.9})`;
    wg.fillRect(i * bw + bw * 0.2, h / 2 - bh / 2, bw * 0.6, bh);
  }
};

// ═══════════════════════════════════════════════════════════════════════
//  Boot
// ═══════════════════════════════════════════════════════════════════════
function boot() {
  const gl = scene.renderer.capabilities.isWebGL2 ? "WebGL2" : "WebGL";
  const lines = [
    ["J.A.R.V.I.S  MARK XL v2.6  —  BOOT SEQUENCE", ""],
    ["› neural core ...................", "ONLINE"],
    [`› holographic renderer .......... `, gl],
    ["› audio subsystem ...............", "OK"],
    ["› clap detector .................", "ARMED"],
    ["› gesture tracker ...............", "READY"],
    ["› gemini live uplink ............", "LINKING"],
  ];
  const box = $("#boot-lines");
  lines.forEach(([a, b], i) => setTimeout(() => { box.append(el("div", null, `${esc(a)} <b>${esc(b)}</b>`)); }, 120 + i * 150));
  setTimeout(() => {
    document.body.classList.remove("booting");
    if (S.awake) { scene.wakeBurst(); try { HX?.onEvent("awake", {}); } catch (e) { console.error(e); } }
  }, 120 + lines.length * 150 + 250);
}

function wire(b) {
  S.bridge = b;
  // inside the app nothing may pop a browser window by itself; sources open only via the explicit "Open ↗" button
  window.open = () => { console.warn("window.open blocked in the J.A.R.V.I.S. dashboard"); return null; };
  b.stateChanged.connect(onState);
  b.logAdded.connect(addLog);
  b.caption.connect(onCaption);
  b.metrics.connect(onMetrics);
  b.levels.connect((m, o) => scene.setLevels(m, o));
  b.hand.connect(onHand);
  b.preview.connect(onPreview);
  b.gesture.connect(onGesture);
  b.event.connect(onEvent);
  b.settingsChanged.connect(onSettings);
  b.fileInfo.connect(onFileInfo);
  b.ready();
}

RS = initResearch({ S, call, toast, scene, addLog });
window.__jarvis.RS = RS;
HX = initHolo({ scene, S, call, toast, addLog });
window.__jarvis.HX = HX;
window.__jarvis.onMetrics = d => onMetrics(d);          // (also used by the self-tests)

// ── graphics health (v2.3): GPU name in the log; a graphics-card reset shows a soft placeholder and
//    restores itself instead of leaving a black screen; if it can't restore, reload lighter, then 2D ──
const ssGet = k => { try { return sessionStorage.getItem(k); } catch { return null; } };
const ssSet = (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* storage unavailable */ } };
function gfxReport(kind) {
  const info = { gpu: scene.gpu || "", level: scene.quality ? scene.quality.level : "2d", software: !!scene.gpuSoftware,
                 safe: !!scene.gfxSafe, fallback2d: !!scene.fallback2d };
  call("gfxEvent", kind, JSON.stringify(info));
}
setTimeout(() => {
  if (scene.fallback2d) {
    addLog("err", ssGet("jarvis.gfx.2d") === "1"
      ? "ERR: 3D view switched off after repeated graphics-card resets — simple 2D mode for this session. Restart JARVIS to try 3D again."
      : "ERR: 3D graphics unavailable on this PC — using simple 2D mode.");
  } else {
    addLog("sys", `SYS: Graphics — ${scene.gpu} · quality ${scene.quality.level}` +
      (scene.gfxSafe ? " (safe mode after a graphics reset)" : "") +
      (scene.gpuSoftware ? " · ⚠ drawn WITHOUT the graphics card — update the graphics driver" : ""));
  }
  gfxReport("info");
}, 2500);
// ── memory guard (v2.4): when the PC's RAM is nearly full, Windows starts swapping — the window freezes,
//    the graphics card drops frames (black flashes) and the voice stutters. Draw lighter until it recovers.
const MG = { high: 0, ok: 0, on: false, told: false };
function memGuard(mem) {
  if (scene.fallback2d || !scene.quality || typeof mem !== "number" || mem <= 0) return;
  if (mem >= 90) { MG.high++; MG.ok = 0; } else if (mem < 82) { MG.ok++; MG.high = 0; } else { MG.high = 0; MG.ok = 0; }
  if (!MG.on && MG.high >= 5) {                       // ~5 readings in a row (a few seconds)
    MG.on = true;
    const lower = !!scene.quality.protect;              // v2.6: graphics only change if you allowed it in HOLO FX
    if (lower) scene.quality.setCap("memory", "low");
    if (!MG.told) {
      MG.told = true;
      addLog("err", `ERR: PC memory is ${mem.toFixed(0)}% full — this makes everything stutter. ` +
        (lower ? "JARVIS switched to lighter graphics for now. " : "") +
        "Close apps you aren't using (browser tabs, VS Code, other programs) to free memory.");
      toast("⚠", "MEMORY ALMOST FULL", `${mem.toFixed(0)}% used — close other apps`);
    }
  } else if (MG.on && MG.ok >= 40) {                 // comfortably below for a while → full graphics again
    MG.on = false;
    if (scene.quality.caps.memory) { scene.quality.setCap("memory", null); addLog("sys", "SYS: Memory back to normal — graphics restored."); }
  }
}
if (!scene.fallback2d && scene.quality) scene.quality.onNotice = text => addLog("err", "ERR: " + text);

if (!scene.fallback2d) {
  scene.onGfxEvent = kind => {
    gfxReport(kind);
    const veil = $("#gfx-veil");
    if (kind === "lost") veil.classList.add("on");
    if (kind === "restored") {
      veil.classList.remove("on");
      addLog("err", `ERR: graphics card reset — the 3D view recovered (quality: ${scene.quality.level}).`);
    }
    if (kind === "stuck") {                     // the context never came back: reload lighter, then fall back to 2D
      const n = Number(ssGet("jarvis.gfx.reloads") || 0) + 1;
      ssSet("jarvis.gfx.reloads", String(n));
      ssSet(n >= 2 ? "jarvis.gfx.2d" : "jarvis.gfx.safe", "1");
      setTimeout(() => location.reload(), 300);
    }
  };
}
const API = { onState, addLog, onCaption, onMetrics, onHand, onPreview, onGesture, onEvent, onSettings, onFileInfo, scene, S, setLevels: (m, o) => scene.setLevels(m, o) };

if (window.qt && window.qt.webChannelTransport && window.QWebChannel) {
  new window.QWebChannel(window.qt.webChannelTransport, ch => wire(ch.objects.bridge));
} else {
  S.demo = startDemo(API);
}
boot();
