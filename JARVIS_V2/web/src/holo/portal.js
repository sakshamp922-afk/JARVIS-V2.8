// EnergyPortal — a holographic navigation gateway (visual only).
// Concentric rings, rotating mechanical segments, swirling energy field, converging particles,
// radial pulses, and a radial menu of J.A.R.V.I.S. modules (DOM, so it's crisp and clickable).
import * as THREE from "three";
import { NOISE, clamp, damp, dashedRingMaterial } from "./util.js";
import { Anim, ease } from "./anim.js";

export const MODULES = [
  { key: "chat",   label: "CHAT",           icon: "💬", hint: "Conversation & command line" },
  { key: "research", label: "RESEARCH",     icon: "⌕", hint: "In-app web research with sources" },
  { key: "vision", label: "VISION",         icon: "👁", hint: "Analyse screen or camera" },
  { key: "agents", label: "AGENTS",         icon: "🛰", hint: "Multi-step agent tasks" },
  { key: "system", label: "SYSTEM MONITOR", icon: "📊", hint: "Live diagnostics" },
  { key: "files",  label: "FILES",          icon: "📁", hint: "File uplink" },
];

export class EnergyPortal {
  constructor(parent, sys) {
    this.sys = sys;
    this.group = new THREE.Group(); this.group.visible = false; this.group.position.set(0, 0.15, -7);
    parent.add(this.group);
    this.open = false; this.amount = 0; this.t = 0; this.sel = 0; this.screenR = 120;

    this.uni = { uTime: { value: 0 }, uAmt: { value: 0 }, uGlow: { value: 1 } };
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.ShaderMaterial({
      uniforms: this.uni, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv*2.-1.; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: NOISE + /* glsl */ `
        uniform float uTime, uAmt, uGlow; varying vec2 vUv;
        void main(){
          float r = length(vUv), a = atan(vUv.y, vUv.x);
          float spiral = a*2. + log(r + .02)*4. - uTime*2.2;           // logarithmic swirl
          float n = fbm(vec3(cos(spiral)*1.5, sin(spiral)*1.5, r*3. - uTime*.6));
          float arms = smoothstep(.0, .9, .5 + .5*sin(spiral*3. + n*3.));
          float core = smoothstep(.35, 0., r);
          float edge = smoothstep(.75, 1., r) * smoothstep(1.02, .95, r);
          float pulse = smoothstep(.06, 0., abs(fract(r - uTime*.45) - .5) - .44);   // radial energy pulses
          vec3 col = mix(mix(vec3(.25,.05,.7), vec3(.04,.2,.8), r), vec3(.55,.85,1.), arms*.7 + core) + vec3(.8,.2,.7)*arms*(1.-core)*.35;
          float alpha = (arms*.55*(1.-r) + core*.9 + edge*.8 + pulse*.35*(1.-r)) * smoothstep(1., .9, r);
          float open = smoothstep(r - .1, r + .05, uAmt*1.05);         // irises open from the centre
          gl_FragColor = vec4(col*(1.2 + core), alpha*open*uGlow); }`,
    }));
    this.group.add(this.disc);

    this.rings = [1.04, 1.13, 1.27, 1.42, 1.62].map((r, i) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(r, r + [0.03, 0.01, 0.05, 0.012, 0.02][i], 192),
        dashedRingMaterial(i === 2 ? "#ff5ad8" : i % 2 ? "#b07cff" : "#5ff0ff", { seg: [6, 72, 12, 1, 4][i], duty: [0.25, 0.5, 0.6, 0, 0.8][i], opacity: 0.85 }));
      this.group.add(m); return m;
    });
    // mechanical segments: 12 notched blocks on a rotating carrier
    this.carrier = new THREE.Group(); this.group.add(this.carrier);
    const segGeo = new THREE.BoxGeometry(0.22, 0.06, 0.02), segMat = new THREE.MeshBasicMaterial({ color: "#b07cff", transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false });
    for (let i = 0; i < 12; i++) {
      const s = new THREE.Mesh(segGeo, segMat), a = (i / 12) * Math.PI * 2;
      s.position.set(Math.cos(a) * 1.52, Math.sin(a) * 1.52, 0.02); s.rotation.z = a + Math.PI / 2;
      this.carrier.add(s);
    }
    this.segMat = segMat;
    // converging particles
    const N = 900, seed = new Float32Array(N * 3).map(() => Math.random());
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    pg.setAttribute("aSeed", new THREE.BufferAttribute(seed, 3));
    this.pUni = { uTime: { value: 0 }, uAmt: { value: 0 }, uPix: { value: 1 } };
    this.particles = new THREE.Points(pg, new THREE.ShaderMaterial({
      uniforms: this.pUni, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec3 aSeed; uniform float uTime, uAmt, uPix; varying float vA;
        void main(){ float life = fract(aSeed.x + uTime*(.18 + aSeed.y*.25));
          float r = mix(2.6, .05, life*life); float a = aSeed.z*6.2832 + life*3.5;
          vec3 p = vec3(cos(a)*r, sin(a)*r, (1.-life)*.3);
          vec4 mv = modelViewMatrix*vec4(p,1.); gl_PointSize = (1.6 + aSeed.y*2.) * uPix * (7. / -mv.z);
          vA = sin(life*3.1416) * uAmt; gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord-.5); if(d>.5) discard;
        gl_FragColor = vec4(vec3(.6,.95,1.)*1.4, smoothstep(.5,0.,d)*vA); }`,
    }));
    this.particles.frustumCulled = false; this.particles.userData.noMaterialize = true;
    this.group.add(this.particles);

    // DOM menu
    this.menu = document.createElement("div"); this.menu.id = "portal-menu";
    this.menu.innerHTML = `<div class="pm-title">SELECT MODULE</div>` + MODULES.map((m, i) =>
      `<button class="pm-item" data-holo-target data-module="${m.key}" style="--i:${i}"><span class="ic">${m.icon}</span><b>${m.label}</b><small>${m.hint}</small></button>`).join("") +
      `<button class="pm-close" data-holo-target data-close>✕ CLOSE</button>`;
    document.body.appendChild(this.menu);
    this.menu.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.close !== undefined) { this.close(); return; }
      this.select(b.dataset.module);
    });
  }

  toggle() { this.open ? this.close() : this.openPortal(); }
  openPortal() {
    if (this.open) return;
    this.open = true; this.sel = 0; this.group.visible = true;
    this.sys.mat.materialize(this.group, { count: 600, duration: 0.9 });
    this.sys.emit("portal_state", { open: true });
    this._highlight();
  }
  close() {
    if (!this.open) return;
    this.open = false; document.body.classList.remove("portal-open");
    this.sys.emit("portal_state", { open: false });
  }
  select(key) { this.sys.emit("module", { key }); this.close(); }
  move(delta) { this.sel = (this.sel + delta + MODULES.length) % MODULES.length; this._highlight(); }
  confirm() { this.select(MODULES[this.sel].key); }
  _highlight() { this.menu.querySelectorAll(".pm-item").forEach((b, i) => b.classList.toggle("sel", i === this.sel)); }

  update(dt, space, pix) {
    this.t += dt;
    const want = this.open && Anim.enabled ? 1 : 0;
    this.amount = damp(this.amount, want, want ? 2.6 : 5, dt);
    if (this.amount < 0.01 && !this.open) { this.group.visible = false; return; }
    this.group.visible = true;
    const a = this.amount, s = 0.2 + 0.8 * ease.outBack(clamp(a));
    const scale = Math.min(space.h * 0.24, space.w * 0.16) * s;
    this.group.scale.setScalar(scale);
    this.uni.uTime.value = this.t; this.uni.uAmt.value = a; this.uni.uGlow.value = Anim.glow;
    this.rings.forEach((r, i) => {
      const u = r.material.uniforms; u.uSpin.value += dt * [0.3, -0.06, 0.12, 0, -0.2][i] * Anim.speed * (Anim.reduced ? 0.4 : 1);
      u.uOp.value = clamp(a * 1.6 - i * 0.15) * 0.85 * Anim.glow;              // rings deploy in sequence
    });
    this.carrier.rotation.z -= dt * 0.35 * Anim.speed * (Anim.reduced ? 0.4 : 1);
    this.carrier.scale.setScalar(0.85 + 0.15 * ease.outCubic(clamp(a * 1.3 - 0.3)));
    this.segMat.opacity = clamp(a * 1.4 - 0.4) * 0.8;
    this.pUni.uTime.value = this.t; this.pUni.uAmt.value = a * Anim.glow; this.pUni.uPix.value = pix;
    // the DOM menu sits on top of the portal, radius matched in pixels
    const dist = -this.group.position.z, ppu = space.sw / (space.w * dist / space.D);   // px per unit at the portal's depth
    this.screenR = 1.72 * scale * ppu;
    this.menu.style.setProperty("--r", `${this.screenR}px`);
    this.menu.style.setProperty("--cy", `${space.sh / 2 - this.group.position.y * ppu}px`);
    document.body.classList.toggle("portal-open", this.open && a > 0.55);
  }
}
