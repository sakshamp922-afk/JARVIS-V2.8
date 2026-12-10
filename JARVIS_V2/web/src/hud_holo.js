// HUD ↔ holographic system glue: modules, module cards, Holographic Effects settings,
// camera-permission flow, keyboard/mouse alternatives, live status and avatar events.
import { HoloSystem, HOLO_DEFAULTS, MODULES } from "./holo/index.js";
import { OBJECT_KINDS } from "./holo/objects.js";
import { Anim } from "./holo/anim.js";
import { initWorkspace } from "./workspace.js";

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const MOD_KEYS = MODULES.map(m => m.key);

export function initHolo({ scene, S, call, toast, addLog }) {
  let holo = null;
  if (!scene.fallback2d) {
    try { holo = new HoloSystem(scene); }
    catch (e) { console.error("holographic system failed to start", e); addLog("err", "ERR: holographic effects unavailable — " + e.message); }
  }
  S.tools = []; S.module = null; S.camState = "off"; S.consentAsked = false; S.metrics = {};
  window.__jarvis.holo = holo;

  // ── holo events → HUD ────────────────────────────────────────────────
  if (holo) {
    holo.on("blast_fired", () => { if (!Anim.reduced) document.body.classList.add("fx-blast"); setTimeout(() => document.body.classList.remove("fx-blast"), 420); });
    holo.on("flash", p => {
      if (Anim.reduced || !p) return;
      const f = $("#fx-flash"); f.style.setProperty("--fx", `${p.x}px`); f.style.setProperty("--fy", `${p.y}px`);
      f.classList.remove("on"); void f.offsetWidth; f.classList.add("on");
    });
    holo.on("portal", () => toast("◎", "ENERGY PORTAL", "select a module"));
    holo.on("workspace", () => toggleWorkspace());
    holo.on("module", ({ key }) => setModule(key));
    holo.on("object", ({ label }) => toast("◈", label, "hologram materialised"));
    holo.on("grab", ({ name }) => setStatusLine(`grabbed ${name}`));
    holo.on("effect_error", ({ name, error }) => { toast("⚠", "EFFECT DISABLED", name); addLog("err", `ERR: holographic effect "${name}" failed and was switched off (${error})`); });
  }

  // ── modules ──────────────────────────────────────────────────────────
  function setModule(key) {
    if (key && !MOD_KEYS.includes(key)) return;
    S.module = key || null;
    document.body.dataset.module = key || "";
    if (key === "research") window.__jarvis.RS?.open();
    renderModuleCard();
    if (key === "chat") setTimeout(() => $("#cmd-input").focus(), 50);
    if (key) toast(MODULES.find(m => m.key === key).icon, MODULES.find(m => m.key === key).label, "module active");
  }
  function cycleModule(dir = 1) {
    const i = S.module ? MOD_KEYS.indexOf(S.module) : -1;
    setModule(MOD_KEYS[(i + dir + MOD_KEYS.length) % MOD_KEYS.length]);
  }
  function renderModuleCard() {
    const card = $("#module-card"), k = S.module;
    if (!k || k === "chat" || k === "research") { card.classList.remove("open"); card.innerHTML = ""; return; }
    const m = MODULES.find(x => x.key === k);
    let body = "";
    if (k === "vision") body = `
      <p>Ask J.A.R.V.I.S. to look and describe. Nothing is captured until you press a button.</p>
      <div class="mc-actions">
        <button data-holo-target data-act="screen">🖥 Analyse my screen</button>
        <button data-holo-target data-act="camera">📷 Analyse my camera</button>
      </div><div class="mc-meta">Camera: <b>${esc(camLabel())}</b></div>`;
    else if (k === "agents") body = `
      <p>Give a multi-step goal — J.A.R.V.I.S. plans it and runs the tools.</p>
      <form class="mc-form" id="agent-form"><input id="agent-goal" placeholder="e.g. research best laptops under ₹80k and save a summary" autocomplete="off">
      <button data-holo-target type="submit">START</button></form>
      <div class="mc-list">${S.tools.length ? S.tools.map(t => `<div class="tl ${t.phase}"><i></i>${esc(t.name.replace(/_/g, " "))}<span>${t.phase === "start" ? "running…" : t.phase}</span></div>`).join("") : "<em>No tool activity yet this session.</em>"}</div>`;
    else if (k === "system") {
      const d = S.metrics || {};
      const row = (l, v) => `<div class="mc-gauge"><label>${l}</label><b>${v}</b></div>`;
      body = `<div class="mc-gauges">${row("CPU", d.cpu != null ? d.cpu.toFixed(0) + "%" : "--")}${row("MEMORY", d.mem != null ? d.mem.toFixed(0) + "%" : "--")}
        ${row("NETWORK", d.net != null ? (d.net < 1 ? (d.net * 1024).toFixed(0) + " KB/s" : d.net.toFixed(1) + " MB/s") : "--")}
        ${row("GPU", d.gpu >= 0 ? d.gpu.toFixed(0) + "%" : "N/A")}${row("TEMP", d.tmp >= 0 ? d.tmp.toFixed(0) + "°C" : "N/A")}
        ${row("RENDER", (scene.quality ? scene.quality.fps.toFixed(0) + " FPS · " + scene.quality.level : "2D"))}</div>`;
    } else if (k === "files") body = `
      <p>${S.file ? `Loaded: <b>${esc(S.file.name)}</b> (${esc(S.file.size)}). Tell J.A.R.V.I.S. what to do with it.` : "No file loaded. Drop a file anywhere or browse."}</p>
      <div class="mc-actions"><button data-holo-target data-act="browse">📂 Browse…</button>${S.file ? `<button data-holo-target data-act="clear">✕ Remove</button>` : ""}</div>`;
    card.innerHTML = `<header><span>${m.icon}</span><b>${m.label}</b><button class="x" data-holo-target data-act="close">✕</button></header>${body}`;
    card.classList.add("open");
  }
  $("#module-card").addEventListener("click", e => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const act = b.dataset.act;
    if (act === "close") setModule(null);
    else if (act === "screen") call("sendText", "Look at my screen and tell me what you see.");
    else if (act === "camera") call("sendText", "Look at me through the camera and briefly describe what you see.");
    else if (act === "browse") call("browseFile");
    else if (act === "clear") call("clearFile");
  });
  $("#module-card").addEventListener("submit", e => {
    e.preventDefault();
    const g = $("#agent-goal").value.trim(); if (!g) return;
    call("sendText", `Run this as an agent task (use agent_task): ${g}`); $("#agent-goal").value = "";
  });
  setInterval(() => { if (S.module === "system") renderModuleCard(); }, 2000);

  // holographic workspace (glass screen + interactive hologram)
  let wakePending = false;
  const ws = holo ? initWorkspace({ holo, scene, S, call, toast, openResearch: () => window.__jarvis.RS?.open(), setModule: k => setModule(k) }) : null;
  function toggleWorkspace(force) {
    if (!ws) return;
    const on = force ?? !ws.isOpen;
    ws.toggle(on);
    toast("⬡", on ? "HOLOGRAPHIC WORKSPACE" : "WORKSPACE CLOSED", on ? "🤏 pinch-drag rotate · ✌ next · 🙌 close" : "");
  }
  $("#b-ws").onclick = () => toggleWorkspace();

  // ── camera permission ────────────────────────────────────────────────
  function camLabel() {
    return { off: "off", starting: "starting…", live: "live", error: "error", "no-consent": "waiting for permission" }[S.camState] || S.camState;
  }
  function maybeAskConsent(p) {
    if (p.enabled && p.consent === false && !S.consentAsked) { S.consentAsked = true; $("#consent-modal").classList.add("open"); }
    if (p.consent) $("#consent-modal").classList.remove("open");
  }
  $("#consent-allow").onclick = () => { call("setCameraConsent", true); $("#consent-modal").classList.remove("open"); };
  $("#consent-deny").onclick = () => { call("setCameraConsent", false); $("#consent-modal").classList.remove("open"); };

  // ── Holographic Effects settings panel ───────────────────────────────
  const H = () => ({ ...HOLO_DEFAULTS, ...(S.settings.holo || {}) });
  function fillHolo() {
    const h = H();
    document.querySelectorAll("#holo-form [data-h]").forEach(inp => {
      const v = h[inp.dataset.h];
      if (inp.type === "checkbox") inp.checked = !!v; else inp.value = v;
      const out = inp.parentElement.querySelector("output"); if (out) out.textContent = Number(inp.value).toFixed(2).replace(/0$/, "");
    });
    $("#holo-cam").checked = !!(S.settings.gestures || {}).enabled;
  }
  document.querySelectorAll("#holo-form input[type=range]").forEach(r => r.addEventListener("input", () => {
    r.parentElement.querySelector("output").textContent = Number(r.value).toFixed(2).replace(/0$/, "");
  }));
  $("#holo-form").addEventListener("submit", e => {
    e.preventDefault();
    const h = {};
    document.querySelectorAll("#holo-form [data-h]").forEach(inp => {
      h[inp.dataset.h] = inp.type === "checkbox" ? inp.checked : inp.type === "range" ? Number(inp.value) : inp.value;
    });
    call("saveSettings", JSON.stringify({ holo: h }));
    const camWanted = $("#holo-cam").checked, camNow = !!(S.settings.gestures || {}).enabled;
    if (camWanted !== camNow) call("toggleGestures");
    $("#holo-modal").classList.remove("open");
    toast("◈", "HOLOGRAPHIC EFFECTS SAVED", "");
  });
  $("#holo-close").onclick = () => $("#holo-modal").classList.remove("open");
  $("#b-ar").onclick = e => {                       // AR mirror: live camera faintly behind the holograms
    e.stopPropagation();
    const on = !document.body.classList.contains("ar-on");
    document.body.classList.toggle("ar-on", on); $("#b-ar").classList.toggle("on", on);
    call("saveSettings", JSON.stringify({ holo: { ...H(), ar_mirror: on } }));
    toast("◎", on ? "AR MIRROR ON" : "AR MIRROR OFF", on ? "your camera shows behind the holograms" : "");
  };
  $("#b-holo").onclick = () => { fillHolo(); $("#holo-modal").classList.add("open"); };
  const lab = $("#holo-lab");
  const SPAWN_LIST = Object.entries(OBJECT_KINDS).slice(0, 12);      // first 12 kinds get buttons; keys 1..9 + 0-clear as before
  lab.innerHTML = SPAWN_LIST.map(([k, d], i) => `<button type="button" data-holo-target data-spawn="${k}"><kbd>${i + 1}</kbd>${esc(d.label)}</button>`).join("")
    + `<button type="button" data-holo-target data-spawn="__clear"><kbd>0</kbd>Clear all</button>`;
  lab.addEventListener("click", e => {
    const b = e.target.closest("[data-spawn]"); if (!b || !holo) return;
    if (b.dataset.spawn === "__clear") holo.objects.clear(); else holo.spawn(b.dataset.spawn);
  });

  // status shown in the panel + gesture card
  function setStatusLine(text) { const s = $("#holo-activity"); if (s) s.textContent = text; }
  setInterval(() => {
    if (!holo) return;
    const st = holo.status;
    // hand effects active → side panels recede so holograms near the screen edges stay visible
    document.body.classList.toggle("holo-active", (scene.fxFocus || 0) > 0.35 || !!holo.gestures.grab || holo.laser.vis > 0.3);
    const tracking = S.camState !== "live" ? camLabel() : st.hands ? `${st.hands} hand${st.hands > 1 ? "s" : ""} · ${st.handInfo.map(h => `${h.side[0] || "?"} ${h.conf}%`).join(" · ")}` : "searching for hands";
    const set = (id, v) => { const n = document.getElementById(id); if (n && n.textContent !== v) n.textContent = v; };
    set("hs-camera", camLabel()); set("hs-tracking", tracking); set("hs-gesture", st.gesture);
    set("hs-active", st.active.length ? st.active.join(", ") : "none");
    set("hs-quality", scene.quality ? `${scene.quality.level} · ${scene.quality.fps.toFixed(0)} fps` : "2D fallback");
    set("holo-activity", st.active.length ? st.active.join(" · ").toUpperCase() : st.gesture === "IDLE" ? "" : st.gesture);
    // context for the palm control panel
    const lastTool = S.tools[0];
    holo.setAppContext({
      state: S.state,
      voice: S.muted ? "MUTED" : S.state === "SPEAKING" ? "SPEAKING" : S.awake ? "LIVE" : "STANDBY",
      vision: S.camState === "live" ? `CAM ${st.hands}H` : "CAM OFF",
      system: S.metrics.cpu != null ? `CPU ${S.metrics.cpu.toFixed(0)}%` : "--",
      agents: lastTool && lastTool.phase === "start" ? lastTool.name.slice(0, 10).toUpperCase() : "IDLE",
      active: S.state === "TOOL" ? "agents" : (S.state === "SPEAKING" || S.state === "LISTENING") ? "voice" : S.module === "vision" ? "vision" : S.module === "system" ? "system" : "voice",
    });
    const amp = $("#amp-mode");
    if (amp) { const est = scene.ampMode === "estimated" && S.state === "SPEAKING"; amp.textContent = est ? "AMPLITUDE: ESTIMATED" : ""; }
  }, 250);

  // ── keyboard alternatives (ignored while typing) ─────────────────────
  document.addEventListener("keydown", e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.querySelector(".modal.open");
    if (!holo) return;
    if (holo.portal.open) {
      if (e.key === "ArrowRight" || e.key === "ArrowDown") { holo.portal.move(1); e.preventDefault(); return; }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") { holo.portal.move(-1); e.preventDefault(); return; }
      if (e.key === "Enter") { holo.portal.confirm(); e.preventDefault(); return; }
      if (e.key === "Escape") { holo.portal.close(); return; }
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const map = {
      o: () => holo.toggleMouseOrb(), b: () => holo.fireBlast(null, { x: mouse.x, y: mouse.y }), h: () => holo.toggleMouseShield(),
      c: () => holo.toggleMousePanel(), p: () => holo.togglePortal(), w: () => toggleWorkspace(),
      x: () => { call("saveSettings", JSON.stringify({ holo: { ...H(), wireframe: !H().wireframe } })); },
      tab: () => cycleModule(e.shiftKey ? -1 : 1), delete: () => holo.removeSelected(), backspace: () => holo.removeSelected(),
      "0": () => holo.objects.clear(), escape: () => setModule(null),
    };
    Object.keys(OBJECT_KINDS).slice(0, 12).forEach((kind, i) => { if (i < 9) map[String(i + 1)] = () => holo.spawn(kind); });
    if (map[k]) { e.preventDefault(); map[k](); }
  });

  // ── mouse alternatives: drag holograms, right-drag rotate, wheel scale, orb follows cursor ─
  const mouse = { x: innerWidth / 2, y: innerHeight / 2, drag: null };
  window.addEventListener("pointermove", e => { mouse.x = e.clientX; mouse.y = e.clientY; if (holo) { holo.mouse.x = e.clientX; holo.mouse.y = e.clientY; } }, { passive: true });
  scene.pointerHook = (type, e) => {
    if (!holo) return false;
    const objs = holo.objects;
    if (type === "down") {
      holo.mouse.down = true;
      const o = objs.pick(e.clientX, e.clientY);
      if (!o) { objs.select(null); return holo.mouse.orb; }
      if (e.button === 2) { mouse.drag = { mode: "rot", o, x: e.clientX, y: e.clientY }; objs.select(o); }
      else { mouse.drag = { mode: "move", o }; objs.beginDrag(o, e.clientX, e.clientY); }
      return true;
    }
    if (type === "move") {
      objs.hover(e.clientX, e.clientY);
      if (!mouse.drag) return holo.mouse.orb && holo.mouse.down;
      if (mouse.drag.mode === "move") objs.dragTo(mouse.drag.o, e.clientX, e.clientY);
      else { objs.rotateXY(mouse.drag.o, (e.clientX - mouse.drag.x) * 0.01, (e.clientY - mouse.drag.y) * 0.01); mouse.drag.x = e.clientX; mouse.drag.y = e.clientY; }
      return true;
    }
    if (type === "up") { holo.mouse.down = false; if (mouse.drag) { objs.endDrag(); mouse.drag = null; return true; } return false; }
    if (type === "wheel") {
      const o = objs.pick(e.clientX, e.clientY);
      if (o) { objs.setScale(o, o.scale.x * (e.deltaY < 0 ? 1.08 : 0.92)); return true; }
      return false;
    }
    return false;
  };

  // ── API used by main.js ──────────────────────────────────────────────
  return {
    holo,
    onHand(d) { if (holo) holo.setHands(d); },
    onSettings(st) {
      if (holo) holo.applySettings(st.holo || {});
      const h = { ...HOLO_DEFAULTS, ...(st.holo || {}) };
      document.body.classList.toggle("ar-on", !!h.ar_mirror && !!h.enabled);
      $("#b-ar")?.classList.toggle("on", !!h.ar_mirror);
    },
    onState(s) { /* context is pushed on a timer */ },
    onMetrics(d) { S.metrics = d; },
    onFileInfo(d) { S.file = d; if (S.module === "files") renderModuleCard(); },
    onEvent(name, p) {
      switch (name) {
        case "camera": S.camState = p.state; if (p.state === "no-consent") maybeAskConsent({ enabled: true, consent: false }); break;
        case "gestures": maybeAskConsent(p); break;
        case "request": scene.requestPulse?.(); break;
        case "awake":                         // a hologram assembles from particles when J.A.R.V.I.S. wakes…
          if (holo && H().wake_hologram && H().objects && !ws?.isOpen && !wakePending && !holo.objects.items.some(o => o.userData.wake)) {
            wakePending = true;                 // "awake" can arrive twice (boot + backend) — only one hologram
            setTimeout(() => {
              wakePending = false;
              if (ws?.isOpen || holo.objects.items.some(o => o.userData.wake)) return;
              const kind = ["globe", "brain", "robot"][Math.floor(Math.random() * 3)];
              const o = holo.spawn(kind); if (o) { o.userData.wake = true; holo.objects.select(null);
                // idle → it disintegrates again after a while unless you're holding it
                setTimeout(() => { if (holo.objects.items.includes(o) && o.userData.wake && !(holo.gestures.grab && holo.gestures.grab.obj === o)) holo.objects.remove(o); }, 30000); }
            }, 900);
          }
          break;
        case "asleep":                        // …and disintegrates when it goes idle
          if (holo) holo.objects.items.filter(o => o.userData.wake).forEach(o => holo.objects.remove(o));
          break;
        case "tool":
          if (p.phase === "start") S.tools.unshift({ name: p.name, phase: "start", t: Date.now() });
          else { const t = S.tools.find(x => x.name === p.name && x.phase === "start"); if (t) t.phase = p.phase; else S.tools.unshift({ name: p.name, phase: p.phase }); }
          S.tools = S.tools.slice(0, 8);
          if (p.phase === "done") scene.successFlash?.();
          if (S.module === "agents") renderModuleCard();
          break;
        case "holo_action":
          if (p.action === "cycle_panel") { if (ws?.isOpen) ws.next(1); else cycleModule(1); }
          else if (p.action === "open_portal") holo?.togglePortal();
          else if (p.action === "toggle_workspace") toggleWorkspace();
          else if (p.action === "clear_holograms") holo?.objects.clear();
          // full remainder passes through: "kind", "kind|Label", "auto|subject words", "kind|Label|colour"
          else if (String(p.action).startsWith("spawn:")) holo?.spawn(String(p.action).slice(6));
          break;
        case "holo_model":                    // a model JARVIS just designed (actions/model_maker.py)
          if (holo && p && Array.isArray(p.parts)) { try { holo.objects.spawnDesign(p); addLog("sys", `SYS: 3D model projected — ${String(p.name || "model").slice(0, 60)}`); } catch (e) { console.error("holo model", e); } }
          break;
      }
    },
    setModule, cycleModule, toggleWorkspace, ws,
  };
}
