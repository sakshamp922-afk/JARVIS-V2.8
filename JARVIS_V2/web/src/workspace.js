// ═══════════════════════════════════════════════════════════════════════
//  Holographic Workspace — a tilted glass "screen" floating in space with a
//  large interactive hologram in the middle (exploded engine, globe, brain…),
//  live callouts, a schematic mini-view, real system numbers and a menu.
//  Open: dock button · W · hold both palms open · "Jarvis, expand the workspace".
//  Hands: 🤏 pinch-drag rotates, pull/push zooms · ✋ move palm sideways spins ·
//         ☝ point at a menu item and hold to select · ✌ hold for next item.
// ═══════════════════════════════════════════════════════════════════════
import * as THREE from "three";

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const WS_ITEMS = [
  ["engine", "ENGINE ASSEMBLY"], ["globe", "HOLOGRAPHIC GLOBE"], ["brain", "AI BRAIN"],
  ["robot", "WIREFRAME ROBOT"], ["core", "ENERGY CORE"], ["arch", "SYSTEM ARCHITECTURE"],
];

export function initWorkspace({ holo, scene, S, call, toast, openResearch, setModule }) {
  const root = document.createElement("section");
  root.id = "holo-ws";
  root.innerHTML = `
    <div class="ws-glass">
      <header class="ws-bar">
        <i class="ws-dots"><b></b><b></b><b></b></i>
        <span class="ws-title">HOLOGRAPHIC WORKSPACE <em id="ws-name">ENGINE ASSEMBLY</em></span>
        <span class="ws-hint">🤏 pinch-drag rotate · pull to zoom · ☝ point &amp; hold to pick · ✌ next · 🙌 close</span>
        <button class="ws-x" data-ws="close" title="Close (Esc)">✕</button>
      </header>
      <aside class="ws-left">
        <div class="ws-tools">
          <button data-ws="research" title="Research workspace">⌕</button>
          <button data-ws="vision" title="Analyse my screen">👁</button>
          <button data-ws="agents" title="Agents">🛰</button>
          <button data-ws="system" title="System monitor">📊</button>
        </div>
        <div class="ws-card"><h4>PARAMETERS</h4><div id="ws-params"></div></div>
        <div class="ws-card"><h4>TELEMETRY</h4><dl id="ws-tele"></dl></div>
      </aside>
      <div class="ws-stage" id="ws-stage"><svg id="ws-lines"></svg><div id="ws-callouts"></div><div class="ws-reticle"></div></div>
      <aside class="ws-right">
        <div class="ws-card"><h4>SCHEMATIC</h4><canvas id="ws-schem" width="260" height="130"></canvas>
          <div class="ws-big"><div><b id="ws-cpu">--</b><small>%</small><label>CPU LOAD</label></div><div><b id="ws-mem">--</b><small>%</small><label>MEMORY</label></div></div></div>
        <div class="ws-card"><h4>MENU</h4><ul id="ws-menu">${WS_ITEMS.map(([k, l]) => `<li data-kind="${k}"><span>${l}</span><i></i></li>`).join("")}</ul></div>
      </aside>
      <footer class="ws-foot">
        <button data-ws="explode">⇆ ASSEMBLE</button><button data-ws="spin">⟳ AUTO-SPIN: ON</button><button data-ws="reset">⌖ RESET VIEW</button>
        <span id="ws-status">READY</span>
      </footer>
    </div>`;
  document.body.append(root);

  const W = { open: false, kind: "engine", obj: null, spin: true, sel: 0, dwell: null, dwellT: 0, schem: null, t: 0, palmPrev: null, grabStart: null };
  holo.workspace = W;

  function stageWorld() {
    const r = $("#ws-stage").getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const cam = scene.camera, depth = 3.0;
    const ndc = new THREE.Vector3((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1, 0.5).unproject(cam).sub(cam.position).normalize();
    const dist = (depth - cam.position.z) / ndc.z;
    const pos = cam.position.clone().addScaledVector(ndc, dist);
    const visH = 2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * Math.abs(cam.position.z - depth);
    return { pos, unitsPerPx: visH / innerHeight, h: r.height };
  }

  function setStage(kind, { quiet = false } = {}) {
    if (!WS_ITEMS.find(x => x[0] === kind)) kind = "engine";
    W.kind = kind; W.sel = WS_ITEMS.findIndex(x => x[0] === kind);
    if (W.obj) { holo.objects.remove(W.obj); W.obj = null; }
    const st = stageWorld();
    W.obj = holo.objects.spawnAt(kind, st.pos, 1, { stage: true });
    if (!W.obj) return;
    const fit = (st.h * 0.4 * st.unitsPerPx) / (W.obj.userData.radius || 1.2);
    W.obj.scale.setScalar(fit); W.obj.userData.baseScale = fit; W.obj.userData.home = st.pos.clone();
    W.obj.userData.callouts?.forEach(c => { c.tx.sprite.visible = false; c.ln.visible = false; });   // DOM callouts instead (crisp text)
    $("#ws-name").textContent = WS_ITEMS[W.sel][1];
    root.querySelectorAll("#ws-menu li").forEach((li, i) => li.classList.toggle("on", i === W.sel));
    root.querySelector('[data-ws="explode"]').style.display = W.obj.userData.setExploded ? "" : "none";
    root.querySelector('[data-ws="explode"]').textContent = W.obj.userData.exploded ? "⇆ ASSEMBLE" : "⇆ EXPLODE";
    buildCallouts(); buildSchematic();
    if (!quiet) toast("◈", WS_ITEMS[W.sel][1], "materialised in the workspace");
  }

  function open() {
    if (W.open) return;
    W.open = true; scene.wsOpen = true; root.classList.add("open"); document.body.classList.add("ws-open", "workspace");
    $("#b-ws")?.classList.add("on");
    // the workspace owns the stage: the transient wake hologram dissolves, other free holograms wait hidden
    holo.objects.items.filter(o => o.userData.wake).forEach(o => holo.objects.remove(o));
    holo.objects.items.forEach(o => { if (!o.userData.stage) { o.userData.wsHidden = true; o.visible = false; } });
    setTimeout(() => setStage(W.kind, { quiet: true }), 380);          // after the glass has unfolded (stage rect is final)
    holo.emit("workspace_state", { open: true });
  }
  function close() {
    if (!W.open) return;
    W.open = false; scene.wsOpen = false; root.classList.remove("open"); document.body.classList.remove("ws-open", "workspace");
    $("#b-ws")?.classList.remove("on");
    if (W.obj) { holo.objects.remove(W.obj); W.obj = null; }
    holo.objects.items.forEach(o => { if (o.userData.wsHidden) { o.userData.wsHidden = false; o.visible = true; } });
    $("#ws-callouts").innerHTML = ""; $("#ws-lines").innerHTML = "";
    holo.emit("workspace_state", { open: false });
  }
  const toggle = force => ((force ?? !W.open) ? open() : close());
  function next(dir = 1) { setStage(WS_ITEMS[(W.sel + dir + WS_ITEMS.length) % WS_ITEMS.length][0]); }

  // ── callouts: DOM labels with leader lines to the parts they describe ──
  function buildCallouts() {
    const box = $("#ws-callouts"); box.innerHTML = ""; $("#ws-lines").innerHTML = "";
    W.callouts = (W.obj?.userData.callouts || []).map(c => {
      const d = document.createElement("div"); d.className = "ws-call"; d.textContent = c.p.label; box.append(d);
      const ln = document.createElementNS("http://www.w3.org/2000/svg", "polyline"); $("#ws-lines").append(ln);
      return { c, d, ln };
    });
  }
  const v3 = new THREE.Vector3();
  function updateCallouts() {
    if (!W.callouts?.length || !W.obj) return;
    const r = $("#ws-stage").getBoundingClientRect();
    W.callouts.forEach(({ c, d, ln }, i) => {
      c.p.obj.getWorldPosition(v3); v3.project(scene.camera);
      const x = (v3.x * 0.5 + 0.5) * innerWidth - r.left, y = (-v3.y * 0.5 + 0.5) * innerHeight - r.top;
      const right = c.p.labelDir.x >= 0, lx = right ? Math.min(r.width - 8, x + 70) : Math.max(8, x - 70), ly = y + c.p.labelDir.y * -46;
      d.style.transform = `translate(${right ? lx + 6 : lx - 6}px, ${ly - 10}px) translateX(${right ? 0 : -100}%)`;
      ln.setAttribute("points", `${x},${y} ${lx},${ly} ${right ? lx + 4 : lx - 4},${ly}`);
      const vis = W.obj.userData.exploded === false ? 0 : 1;
      d.style.opacity = vis; ln.style.opacity = vis * 0.8;
    });
  }

  // ── schematic: live orthographic projection of the hologram's own geometry ──
  function buildSchematic() {
    const segs = [], pts = [], m = new THREE.Matrix4(), inv = new THREE.Matrix4();
    if (!W.obj) { W.schem = null; return; }
    W.obj.updateWorldMatrix(true, true); inv.copy(W.obj.matrixWorld).invert();
    W.obj.traverse(o => {
      const pos = o.geometry?.attributes?.position; if (!pos || o.isSprite || o.userData.noMaterialize || !o.visible) return;   // skip fly-in particles & labels
      m.multiplyMatrices(inv, o.matrixWorld);
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      if (o.isLineSegments) { const step = Math.max(1, Math.floor(pos.count / 2 / 900)) * 2;
        for (let i = 0; i + 1 < pos.count; i += step) { a.fromBufferAttribute(pos, i).applyMatrix4(m); b.fromBufferAttribute(pos, i + 1).applyMatrix4(m); segs.push(a.x, a.y, a.z, b.x, b.y, b.z); } }
      else if (o.isPoints) { const step = Math.max(1, Math.floor(pos.count / 700));
        for (let i = 0; i < pos.count; i += step) { a.fromBufferAttribute(pos, i).applyMatrix4(m); pts.push(a.x, a.y, a.z); } }
    });
    let r2 = 0; for (const a of [segs, pts]) for (let i = 0; i < a.length; i += 3) r2 = Math.max(r2, a[i] * a[i] + a[i + 1] * a[i + 1] + a[i + 2] * a[i + 2]);
    const r = Math.max(0.3, Math.sqrt(r2) || W.obj.userData.radius || 1.2);
    W.schem = { segs, pts, r: W.schem && W.schem.obj === W.obj ? W.schem.r + (r - W.schem.r) * 0.35 : r, obj: W.obj };
  }
  function drawSchematic() {
    const cv = $("#ws-schem"), g = cv.getContext("2d"), s = W.schem;
    g.clearRect(0, 0, cv.width, cv.height);
    g.strokeStyle = "rgba(120,150,255,.15)"; g.lineWidth = 1;
    for (let x = 0; x < cv.width; x += 20) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, cv.height); g.stroke(); }
    for (let y = 0; y < cv.height; y += 20) { g.beginPath(); g.moveTo(0, y); g.lineTo(cv.width, y); g.stroke(); }
    if (!s) return;
    const a = W.t * 0.5, ca = Math.cos(a), sa = Math.sin(a), k = (cv.height * 0.46) / s.r, cx = cv.width / 2, cy = cv.height / 2;
    const P = (x, y, z) => [cx + (x * ca + z * sa) * k, cy - (y * 0.9 + (z * ca - x * sa) * 0.15) * k];
    g.strokeStyle = "rgba(95,240,255,.75)"; g.beginPath();
    for (let i = 0; i < s.segs.length; i += 6) { const p = P(s.segs[i], s.segs[i + 1], s.segs[i + 2]), q = P(s.segs[i + 3], s.segs[i + 4], s.segs[i + 5]); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); }
    g.stroke();
    g.fillStyle = "rgba(176,140,255,.85)";
    for (let i = 0; i < s.pts.length; i += 3) { const p = P(s.pts[i], s.pts[i + 1], s.pts[i + 2]); g.fillRect(p[0], p[1], 1.4, 1.4); }
  }

  // ── live panels ──
  function updatePanels() {
    const d = S.metrics || {};
    const bar = (label, v, unit = "%", max = 100, col = "0,229,255") => `<div class="ws-row"><label>${label}</label><div class="ws-meter"><i style="width:${Math.min(100, (v / max) * 100) || 0}%;--c:${col}"></i></div><b>${v == null || v < 0 ? "N/A" : (unit === "%" ? v.toFixed(0) : v.toFixed(1)) + unit}</b></div>`;
    $("#ws-params").innerHTML = bar("CPU", d.cpu, "%", 100, "0,229,255") + bar("MEM", d.mem, "%", 100, "176,110,255") +
      bar("NET", d.net, " MB/s", 10, "60,255,214") + bar("GPU", d.gpu, "%", 100, "255,80,205");
    const st = holo.status || {}, q = scene.quality;
    const parts = W.obj ? (W.obj.userData.parts?.length || W.schem?.segs.length / 6 | 0) : 0;
    $("#ws-tele").innerHTML = `<dt>RENDER</dt><dd>${q ? q.fps.toFixed(0) + " FPS · " + q.level.toUpperCase() : "2D"}</dd>
      <dt>HANDS</dt><dd>${st.hands || 0} · ${esc(st.gesture || "IDLE")}</dd><dt>CAMERA</dt><dd>${esc((S.camState || "off").toUpperCase())}</dd>
      <dt>ELEMENTS</dt><dd>${parts}</dd><dt>MODE</dt><dd>${W.obj?.userData.exploded === false ? "ASSEMBLED" : "EXPLODED"}</dd>`;
    $("#ws-cpu").textContent = d.cpu != null ? d.cpu.toFixed(0) : "--";
    $("#ws-mem").textContent = d.mem != null ? d.mem.toFixed(0) : "--";
  }

  // ── controls ──
  root.addEventListener("click", e => {
    const li = e.target.closest("#ws-menu li"); if (li) { setStage(li.dataset.kind); return; }
    const b = e.target.closest("[data-ws]"); if (!b) return;
    act(b.dataset.ws);
  });
  function act(a) {
    if (a === "close") close();
    else if (a === "explode" && W.obj?.userData.setExploded) {
      W.obj.userData.setExploded(!W.obj.userData.exploded);
      root.querySelector('[data-ws="explode"]').textContent = W.obj.userData.exploded ? "⇆ ASSEMBLE" : "⇆ EXPLODE";
    } else if (a === "spin") { W.spin = !W.spin; root.querySelector('[data-ws="spin"]').textContent = `⟳ AUTO-SPIN: ${W.spin ? "ON" : "OFF"}`; }
    else if (a === "reset" && W.obj) { W.obj.rotation.set(0, 0, 0); W.obj.scale.setScalar(W.obj.userData.baseScale); W.obj.position.copy(W.obj.userData.home); W.obj.userData.target = null; }
    else if (a === "research") { close(); openResearch?.(); }
    else if (a === "vision") call("sendText", "Look at my screen and tell me what you see.");
    else if (a === "agents") { close(); setModule?.("agents"); }
    else if (a === "system") { close(); setModule?.("system"); }
  }
  document.addEventListener("keydown", e => {
    if (!W.open || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    const k = e.key;
    if (k === "Escape") { close(); e.stopPropagation(); }
    else if (k === "ArrowDown" || k === "ArrowRight") { next(1); e.preventDefault(); }
    else if (k === "ArrowUp" || k === "ArrowLeft") { next(-1); e.preventDefault(); }
    else if (k.toLowerCase() === "e") act("explode");
    else if (k.toLowerCase() === "r") act("reset");
  }, true);
  window.addEventListener("resize", () => { if (W.open && W.obj) { const st = stageWorld(); W.obj.userData.home = st.pos.clone(); W.obj.position.copy(st.pos); } });

  // ── per-frame: hand control, laser dwell-select, callouts, schematic ──
  let panelT = 0, schemT = 0;
  function frame(dt) {
    W.t += dt;
    if (!W.open) return;
    const o = W.obj;
    if (o) {
      const grabbed = holo.gestures.grab && holo.gestures.grab.obj === o;
      if (W.spin && !grabbed) o.rotation.y += dt * 0.18;
      // open palm moved sideways → spin the hologram (swipe-to-rotate), wrist roll → tilt
      const palm = holo.tracker.tracks.find(t => t.present && t.openness > 0.6 && !t.pinch && t.pose !== "point");
      if (palm && !grabbed) {
        o.rotation.y += palm.vel.x * dt * 5;
        if (W.palmPrev != null) { const dr = palm.roll - W.palmPrev; if (Math.abs(dr) < 0.4) o.rotation.z -= dr * 0.8; }
        W.palmPrev = palm.roll;
      } else W.palmPrev = null;
    }
    // laser pointer dwell → select menu items / press workspace buttons
    const F = holo.frame, L = F && F.laser;
    let hit = null;
    if (L) { const el = document.elementFromPoint(L.x, L.y); hit = el && el.closest("#holo-ws #ws-menu li, #holo-ws [data-ws]"); }
    if (hit !== W.dwell) { W.dwell?.classList.remove("dwell"); W.dwell = hit; W.dwellT = 0; hit?.classList.add("dwell"); }
    if (hit) {
      W.dwellT += dt; hit.style.setProperty("--dwell", Math.min(1, W.dwellT / 1.0));
      if (W.dwellT >= 1.0) { W.dwellT = -1.5; hit.click(); }
    }
    updateCallouts();
    schemT -= dt; if (schemT <= 0) { schemT = 0.08; if ((W.schemBuild = (W.schemBuild || 0) + 1) % 5 === 0) buildSchematic(); drawSchematic(); }   // re-read geometry ~2.5×/s (explode animates)
    panelT -= dt; if (panelT <= 0) { panelT = 0.5; updatePanels(); }
  }
  scene.systems.push({ update: (dt) => { try { frame(dt); } catch (e) { console.error("[workspace]", e); } } });

  return { open, close, toggle, next, setStage, get isOpen() { return W.open; }, state: W };
}
