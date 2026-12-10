// HolographicPanel — a control panel projected above an upturned palm.
// Rings, four context nodes (Voice · Vision · System · Agents) with live status from the app,
// connecting lines, parallax depth and spring-smoothed following.
import * as THREE from "three";
import { clamp, damp, glowSprite, dashedRingMaterial, TextSprite } from "./util.js";
import { Anim, Spring3, ease } from "./anim.js";

const NODES = [
  { key: "voice",  label: "VOICE",  angle: 90 },
  { key: "vision", label: "VISION", angle: 0 },
  { key: "system", label: "SYSTEM", angle: 180 },
  { key: "agents", label: "AGENTS", angle: 270 },
];

function iconCanvas(key, status, color, active) {
  const c = document.createElement("canvas"); c.width = 192; c.height = 224;
  drawIcon(c.getContext("2d"), key, status, color, active);
  return c;
}
function drawIcon(g, key, status, color, active) {
  g.clearRect(0, 0, 192, 224);
  g.strokeStyle = color; g.fillStyle = color; g.lineWidth = 4; g.shadowColor = color; g.shadowBlur = active ? 18 : 8;
  g.beginPath(); g.arc(96, 86, 62, 0, Math.PI * 2); g.stroke();
  g.globalAlpha = 0.18; g.fill(); g.globalAlpha = 1;
  g.lineWidth = 5; g.beginPath();
  if (key === "voice") { g.roundRect(80, 46, 32, 52, 16); g.moveTo(66, 82); g.arc(96, 82, 30, Math.PI, 0, true); g.moveTo(96, 112); g.lineTo(96, 126); }
  else if (key === "vision") { g.moveTo(52, 86); g.quadraticCurveTo(96, 40, 140, 86); g.quadraticCurveTo(96, 132, 52, 86); g.moveTo(112, 86); g.arc(96, 86, 16, 0, Math.PI * 2); }
  else if (key === "system") { g.rect(68, 58, 56, 56); for (let i = 0; i < 3; i++) { const o = 72 + i * 16; g.moveTo(o, 58); g.lineTo(o, 46); g.moveTo(o, 114); g.lineTo(o, 126); g.moveTo(68, o - 4); g.lineTo(56, o - 4); g.moveTo(124, o - 4); g.lineTo(136, o - 4); } }
  else { for (const [x, y] of [[96, 52], [62, 108], [130, 108]]) { g.moveTo(x + 11, y); g.arc(x, y, 11, 0, Math.PI * 2); } g.moveTo(96, 63); g.lineTo(66, 98); g.moveTo(96, 63); g.lineTo(126, 98); g.moveTo(73, 108); g.lineTo(119, 108); }
  g.stroke();
  g.shadowBlur = 6; g.font = "700 26px Rajdhani, sans-serif"; g.textAlign = "center";
  g.fillText(NODES.find(n => n.key === key).label, 96, 176);
  g.font = "600 22px 'JetBrains Mono', monospace"; g.fillStyle = "#e9fdff";
  g.fillText(status, 96, 206);
}

export class HolographicPanel {
  constructor(parent) {
    this.group = new THREE.Group(); this.group.visible = false; parent.add(this.group);
    this.tilt = new THREE.Group(); this.tilt.rotation.x = -0.55; this.group.add(this.tilt);
    this.on = false; this.amount = 0; this.t = 0; this.size = 1;
    this.follow = new Spring3(90, 1); this.pos = new THREE.Vector3(); this.lastGood = new THREE.Vector3();
    this.context = { voice: "IDLE", vision: "OFF", system: "--", agents: "IDLE", active: "voice" };
    this.rings = [0.62, 1.0, 1.34, 1.42].map((r, i) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(r, r + [0.02, 0.012, 0.03, 0.006][i], 160),
        dashedRingMaterial(i === 2 ? "#ff5ad8" : i === 1 ? "#b07cff" : "#5ff0ff", { seg: [3, 48, 8, 1][i], duty: [0.3, 0.5, 0.75, 0][i], opacity: 0.8 }));
      m.position.z = -i * 0.05; this.tilt.add(m); return m;
    });
    this.center = glowSprite("#7fe9ff", 0.9, 0.8); this.tilt.add(this.center);
    this.title = new TextSprite({ font: "700 30px Orbitron, sans-serif", color: "#dffbff", width: 512, height: 64, scale: 0.16 });
    this.title.sprite.position.set(0, 0, 0.12); this.tilt.add(this.title.sprite);

    this.nodes = NODES.map(n => {
      const canvas = iconCanvas(n.key, "--", "#5ff0ff", false);
      const tex = new THREE.CanvasTexture(canvas);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
      const a = THREE.MathUtils.degToRad(n.angle);
      sp.position.set(Math.cos(a) * 1.0, Math.sin(a) * 1.0, 0.18 + (n.key === "voice" ? 0.12 : 0));   // depth parallax
      sp.scale.set(0.56, 0.65, 1);
      this.tilt.add(sp);
      return { ...n, sp, canvas, tex, status: "--", active: false };
    });
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(NODES.length * 6), 3));
    this.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: "#9b7bff", transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.tilt.add(this.lines);
    this._redrawT = 0;
  }

  setContext(ctx) { Object.assign(this.context, ctx); }

  set(on, localPos, palmSize, confidence) {
    this.on = on;
    if (!localPos) return;
    // follow the palm only while tracking is confident — otherwise hold the last good spot
    if (confidence > 0.55) {
      const off = (this.offset ?? 1) * clamp(palmSize, 0.6, 1.6) * 1.15;
      this.lastGood.set(localPos.x, localPos.y + off, localPos.z + 0.4);
      this.size = clamp(palmSize * 0.95, 0.65, 1.5);
    }
    this.follow.setTarget(this.lastGood);
  }

  update(dt) {
    this.t += dt;
    const want = this.on && Anim.enabled ? 1 : 0;
    this.amount = damp(this.amount, want, want ? 5 : 7, dt);
    if (this.amount < 0.01 && !this.on) { this.group.visible = false; return; }
    this.group.visible = true;
    this.follow.update(dt, this.pos);
    this.group.position.copy(this.pos);
    this.group.rotation.y = clamp(-this.pos.x * 0.06, -0.35, 0.35);           // parallax yaw toward screen centre
    const a = this.amount, open = ease.outBack(clamp(a));
    this.tilt.scale.setScalar(this.size * (0.4 + 0.6 * open));
    this.rings.forEach((r, i) => {
      const u = r.material.uniforms; u.uSpin.value += dt * [0.25, -0.08, 0.15, 0][i] * Anim.speed;
      u.uOp.value = clamp(a * 1.4 - i * 0.18) * 0.8 * Anim.glow;           // rings unfold one after another
    });
    this.center.material.opacity = a * 0.55 * Anim.glow;
    this.center.scale.setScalar(0.7 + Math.sin(this.t * 2.4) * 0.05);
    this.title.set((this.context.state || "J.A.R.V.I.S").toUpperCase());
    this.title.sprite.material.opacity = a;

    const arr = this.lines.geometry.attributes.position.array;
    this.nodes.forEach((n, i) => {
      const reveal = clamp(a * 1.6 - 0.3 - i * 0.12);
      n.sp.material.opacity = reveal;
      const active = this.context.active === n.key, s = active ? 1.18 : 1;
      n.sp.scale.set(0.56 * s, 0.65 * s, 1);
      const bob = Math.sin(this.t * 1.6 + i) * 0.03;
      n.sp.position.z = (n.key === "voice" ? 0.3 : 0.18) + bob;
      arr.set([0, 0, 0.05, n.sp.position.x * 0.78 * reveal, n.sp.position.y * 0.78 * reveal, n.sp.position.z], i * 6);
    });
    this.lines.geometry.attributes.position.needsUpdate = true;
    this.lines.material.opacity = a * (0.35 + 0.15 * Math.sin(this.t * 5)) * Anim.glow;

    this._redrawT -= dt;
    if (this._redrawT <= 0) {                     // repaint icon textures at most 4×/s, only when changed
      this._redrawT = 0.25;
      for (const n of this.nodes) {
        const st = String(this.context[n.key] ?? "--").slice(0, 12), active = this.context.active === n.key;
        if (st !== n.status || active !== n.active) {
          n.status = st; n.active = active;
          drawIcon(n.canvas.getContext("2d"), n.key, st, active ? "#ffffff" : "#5ff0ff", active);
          n.tex.needsUpdate = true;
        }
      }
    }
  }
}
