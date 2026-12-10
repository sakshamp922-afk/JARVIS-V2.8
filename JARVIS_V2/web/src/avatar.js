// ═══════════════════════════════════════════════════════════════════════
//  FaceHologram — J.A.R.V.I.S.'s speaking avatar.
//  A procedural head (no external model): a dense point cloud, a contour
//  mesh, glowing eye / lip / nose outlines, drifting particle dust, a scan
//  sweep and "FACIAL MESH / SCANNING / STRUCTURAL ANALYSIS" labels.
//  It materialises from particles when J.A.R.V.I.S. speaks, the jaw moves
//  with the voice level, it looks toward your cursor, and it changes
//  expression for listening / thinking. All animation runs in shaders.
// ═══════════════════════════════════════════════════════════════════════
import * as THREE from "three";
import { TextSprite } from "./holo/util.js";

const U_MAX = 1.95;                 // half-angle of the modelled face (radians around the head)
const g2 = (x, y, cx, cy, sx, sy, a) => a * Math.exp(-((x - cx) ** 2) / (2 * sx * sx) - ((y - cy) ** 2) / (2 * sy * sy));

// forward offset of facial features at (x, y) on the front of the head
function features(x, y) {
  let z = 0;
  // nose: ridge growing toward the tip, then the tip and nostril wings
  if (y < 0.14 && y > -0.32) {
    const t = Math.min(1, Math.max(0, (0.14 - y) / 0.38));
    const sx = 0.045 + 0.035 * t;
    z += (0.04 + 0.19 * Math.pow(t, 1.4)) * Math.exp(-(x * x) / (2 * sx * sx)) * (y < -0.27 ? Math.exp(-((y + 0.27) ** 2) / 0.0008) : 1);
  }
  z += g2(x, y, 0, -0.245, 0.065, 0.045, 0.05);
  z += g2(x, y, 0.085, -0.27, 0.04, 0.035, 0.045) + g2(x, y, -0.085, -0.27, 0.04, 0.035, 0.045);
  for (const s of [-1, 1]) {
    z += g2(x, y, 0.29 * s, 0.12, 0.12, 0.07, -0.085);     // eye socket
    z += g2(x, y, 0.29 * s, 0.112, 0.06, 0.034, 0.038);    // eyeball
    z += g2(x, y, 0.3 * s, 0.27, 0.16, 0.04, 0.05);        // brow ridge
    z += g2(x, y, 0.41 * s, -0.08, 0.12, 0.12, 0.05);      // cheekbone
    z += g2(x, y, 0.63 * s, 0.25, 0.1, 0.16, -0.04);       // temple
  }
  z += g2(x, y, 0, -0.43, 0.17, 0.035, 0.06);              // upper lip
  z += g2(x, y, 0, -0.52, 0.15, 0.04, 0.06);               // lower lip
  z += g2(x, y, 0, -0.475, 0.18, 0.012, -0.035);           // mouth line
  z += g2(x, y, 0, -0.75, 0.14, 0.08, 0.06);               // chin
  return z;
}

// head surface: u = angle around the head (0 = straight ahead), v = height (-1 chin … 1 crown)
function headPoint(u, v, out = new THREE.Vector3()) {
  let w;
  if (v > 0.15) w = Math.sqrt(Math.max(0, 1 - ((v - 0.15) / 0.92) ** 2)) * 0.8;
  else w = 0.8 - Math.pow((0.15 - v) / 1.15, 1.7) * 0.5;
  w = Math.max(0.02, w);
  const x = Math.sin(u) * w;
  let z = Math.cos(u) * w * 1.05;
  z += Math.max(0, Math.cos(u)) * features(x, v);
  return out.set(x, v, z);
}
const jawWeight = (x, y) => {
  if (y > -0.47) return 0;
  const below = Math.min(1, (-0.47 - y) / 0.14);
  return below * (1 - Math.min(1, Math.max(0, (Math.abs(x) - 0.3) / 0.3)));
};

const VERT = /* glsl */ `
  attribute vec3 aRand; attribute float aJaw; attribute float aSeed; attribute float aFront;
  uniform float uTime, uAppear, uJaw, uScan, uPix, uSize;
  varying float vA; varying float vScan;
  void main(){
    vec3 p = position;
    p.y -= uJaw * .13 * aJaw; p.z -= uJaw * .035 * aJaw;
    float k = clamp(uAppear * 1.7 - aSeed * .7, 0., 1.); k = k*k*(3. - 2.*k);
    vec3 scatter = aRand * (1.4 + aSeed * 1.6); scatter.y += (1. - k) * aSeed * .9;
    p = mix(p + scatter, p, k);
    p += aRand * .005 * sin(uTime * 3. + aSeed * 40.);
    vec4 mv = modelViewMatrix * vec4(p, 1.);
    vScan = smoothstep(.07, 0., abs(position.y - uScan));
    gl_PointSize = (uSize + aSeed * 1.3 + vScan * 1.8) * uPix * (8. / -mv.z);
    vA = (.22 + .55 * aFront) * k * smoothstep(-1.02, -.72, position.y);
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = /* glsl */ `
  uniform vec3 uC; uniform float uOp; varying float vA; varying float vScan;
  void main(){ float d = length(gl_PointCoord - .5); if (d > .5) discard;
    vec3 col = mix(uC, vec3(1.), .25 + vScan * .55);
    gl_FragColor = vec4(col, smoothstep(.5, .05, d) * vA * uOp); }`;
const LINE_VERT = /* glsl */ `
  attribute float aJaw; attribute float aBright;
  uniform float uAppear, uJaw, uScan, uTime;
  varying float vB;
  void main(){
    vec3 p = position; p.y -= uJaw * .13 * aJaw; p.z -= uJaw * .035 * aJaw;
    float scan = smoothstep(.06, 0., abs(position.y - uScan));
    vB = aBright * (1. + scan * 1.6) * smoothstep(0., 1., clamp(uAppear * 1.3 - .3, 0., 1.)) * smoothstep(-1.0, -.7, position.y);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
  }`;
const LINE_FRAG = /* glsl */ `uniform vec3 uC; uniform float uOp; varying float vB;
  void main(){ gl_FragColor = vec4(mix(uC, vec3(1.), clamp(vB - .8, 0., .7)) * 1.2, vB * uOp); }`;

export class FaceHologram {
  constructor(parent) {
    this.group = new THREE.Group(); this.group.visible = false;
    this.group.position.set(0, 0.15, 0.6);
    this.group.scale.setScalar(1.18);
    parent.add(this.group);
    this.head = new THREE.Group(); this.group.add(this.head);
    this.appear = 0; this.vis = 0; this.jaw = 0; this.t = 0; this.hold = 0; this.enabled = true;
    this.look = new THREE.Vector2(); this.scanY = 0;
    this.color = new THREE.Color("#7fe8ff");
    this.uni = { uTime: { value: 0 }, uAppear: { value: 0 }, uJaw: { value: 0 }, uScan: { value: 0 }, uPix: { value: 1 },
                 uSize: { value: 1.0 }, uC: { value: this.color }, uOp: { value: 1 } };
    this._buildCloud();
    this._buildLines();
    this._buildDust();
    this._buildLabels();
    this._buildPad();
  }

  _buildCloud() {
    const N = 5600, pos = [], rnd = [], jaw = [], seed = [], front = [], v3 = new THREE.Vector3();
    let i = 0;
    while (i < N) {
      const back = Math.random() < 0.12;                      // sparse particles around the back of the head
      const u = back ? (Math.random() * 2 - 1) * Math.PI : (Math.random() * 2 - 1) * U_MAX;
      const v = Math.random() * 1.96 - 0.98;
      const f = Math.max(0, Math.cos(u));
      if (!back && Math.random() > 0.3 + 0.7 * f) continue;
      headPoint(u, v, v3);
      if (back) v3.multiplyScalar(1 + Math.random() * 0.12);
      pos.push(v3.x, v3.y, v3.z);
      const a = Math.random() * Math.PI * 2, b = Math.acos(Math.random() * 2 - 1);
      rnd.push(Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a));
      jaw.push(jawWeight(v3.x, v3.y)); seed.push(Math.random()); front.push(back ? 0.25 : 0.35 + 0.65 * f);
      i++;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aRand", new THREE.Float32BufferAttribute(rnd, 3));
    g.setAttribute("aJaw", new THREE.Float32BufferAttribute(jaw, 1));
    g.setAttribute("aSeed", new THREE.Float32BufferAttribute(seed, 1));
    g.setAttribute("aFront", new THREE.Float32BufferAttribute(front, 1));
    this.cloud = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: this.uni, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.cloud.frustumCulled = false;
    this.head.add(this.cloud);
  }

  _buildLines() {
    const pos = [], jaw = [], bright = [], a = new THREE.Vector3(), b = new THREE.Vector3();
    const seg = (p, q, br) => { pos.push(p.x, p.y, p.z, q.x, q.y, q.z); jaw.push(jawWeight(p.x, p.y), jawWeight(q.x, q.y)); bright.push(br, br); };
    // contour mesh: horizontal bands + vertical meridians across the face
    for (let v = -0.86; v <= 0.9; v += 0.07) {
      for (let s = 0; s < 52; s++) {
        const u0 = -1.5 + (s / 52) * 3, u1 = -1.5 + ((s + 1) / 52) * 3;
        headPoint(u0, v, a); headPoint(u1, v, b); a.multiplyScalar(1.004); b.multiplyScalar(1.004);
        seg(a, b, 0.16 + 0.34 * Math.max(0, Math.cos((u0 + u1) / 2)) ** 2);
      }
    }
    for (let u = -1.4; u <= 1.41; u += 0.14) {
      for (let s = 0; s < 52; s++) {
        const v0 = -0.93 + (s / 52) * 1.88, v1 = -0.93 + ((s + 1) / 52) * 1.88;
        headPoint(u, v0, a); headPoint(u, v1, b); a.multiplyScalar(1.004); b.multiplyScalar(1.004);
        seg(a, b, 0.12 + 0.3 * Math.max(0, Math.cos(u)) ** 2);
      }
    }
    // feature outlines (bright): eyes, irises, lips, nose
    const onFace = (x, y, out, lift = 0.012) => {        // find the surface point at (x, y) on the front
      const u = Math.asin(Math.max(-0.99, Math.min(0.99, x / 0.8)));
      headPoint(u, y, out); out.x = x; out.z += lift; return out;
    };
    const loop = (fx, fy, n, br, lift) => {
      for (let i = 0; i < n; i++) {
        const t0 = (i / n) * Math.PI * 2, t1 = ((i + 1) / n) * Math.PI * 2;
        onFace(fx(t0), fy(t0), a, lift); onFace(fx(t1), fy(t1), b, lift); seg(a, b, br);
      }
    };
    for (const s of [-1, 1]) {
      const cx = 0.29 * s, cy = 0.118;
      loop(t => cx + Math.cos(t) * 0.105, t => cy + Math.sin(t) * (Math.sin(t) > 0 ? 0.042 : 0.03), 40, 1.25, 0.03);
      loop(t => cx + Math.cos(t) * 0.028, t => cy + Math.sin(t) * 0.028, 20, 1.6, 0.045);
      loop(t => cx + Math.cos(t) * 0.155, t => cy + 0.03 + Math.sin(t) * 0.085, 40, 0.45, 0.02);   // socket ring
    }
    loop(t => Math.cos(t) * 0.16, t => -0.475 + Math.sin(t) * (Math.sin(t) > 0 ? 0.04 : 0.055), 48, 1.1, 0.04);   // lips
    for (let y = 0.12; y > -0.25; y -= 0.025) { onFace(0, y, a, 0.02); onFace(0, y - 0.025, b, 0.02); seg(a, b, 0.9); }   // nose ridge
    loop(t => 0.085 + Math.cos(t) * 0.035, t => -0.275 + Math.sin(t) * 0.022, 16, 0.8, 0.03);
    loop(t => -0.085 + Math.cos(t) * 0.035, t => -0.275 + Math.sin(t) * 0.022, 16, 0.8, 0.03);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aJaw", new THREE.Float32BufferAttribute(jaw, 1));
    g.setAttribute("aBright", new THREE.Float32BufferAttribute(bright, 1));
    this.lineUni = { uAppear: this.uni.uAppear, uJaw: this.uni.uJaw, uScan: this.uni.uScan, uTime: this.uni.uTime, uC: this.uni.uC, uOp: { value: 1 } };
    this.lines = new THREE.LineSegments(g, new THREE.ShaderMaterial({ uniforms: this.lineUni, vertexShader: LINE_VERT, fragmentShader: LINE_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.lines.frustumCulled = false;
    this.head.add(this.lines);
  }

  _buildDust() {                                         // sparkle cloud drifting off the sides of the head
    const N = 1800, pos = [], dir = [], seed = [], v3 = new THREE.Vector3();
    for (let i = 0; i < N; i++) {
      const u = (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 1.3), v = Math.random() * 1.9 - 0.95;
      headPoint(u, v, v3); pos.push(v3.x, v3.y, v3.z);
      const n = v3.clone().setY(v3.y * 0.4).normalize();
      dir.push(n.x + (Math.random() - 0.5) * 0.6, n.y + (Math.random() - 0.2) * 0.5, n.z + (Math.random() - 0.5) * 0.6);
      seed.push(Math.random());
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aDir", new THREE.Float32BufferAttribute(dir, 3));
    g.setAttribute("aSeed", new THREE.Float32BufferAttribute(seed, 1));
    this.dust = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.uni, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `attribute vec3 aDir; attribute float aSeed; uniform float uTime, uAppear, uPix; varying float vA;
        void main(){ float life = fract(uTime * (.08 + aSeed * .12) + aSeed * 7.);
          vec3 p = position + aDir * life * (.25 + aSeed * .7);
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          gl_PointSize = (1.2 + aSeed * 2.) * uPix * (8. / -mv.z);
          vA = sin(life * 3.14159) * smoothstep(.3, 1., uAppear) * (.35 + .65 * aSeed);
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `uniform vec3 uC; uniform float uOp; varying float vA;
        void main(){ float d = length(gl_PointCoord - .5); if (d > .5) discard; gl_FragColor = vec4(mix(uC, vec3(1.), .4) * 1.3, smoothstep(.5, 0., d) * vA * uOp); }`,
    }));
    this.dust.frustumCulled = false;
    this.head.add(this.dust);
  }

  _buildLabels() {
    this.labels = [];
    const mk = (text, x, y, ax, ay, side) => {
      const sp = new TextSprite({ font: "700 30px 'JetBrains Mono', monospace", color: "#d4f8ff", width: 512, height: 52, scale: 0.105 });
      sp.set(text); sp.sprite.position.set(x + (side < 0 ? -0.22 : 0.22), y + 0.045, 0.2);
      const anchor = new THREE.Vector3(); headPoint(Math.asin(Math.max(-0.99, Math.min(0.99, ax / 0.8))), ay, anchor);
      const pts = [anchor.x, anchor.y, anchor.z + 0.02, x + side * 0.05, y, 0.2, x + side * 0.05, y, 0.2, x + side * 0.46, y, 0.2];
      const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      const line = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: "#7fe8ff", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.014, 12), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      dot.position.set(anchor.x, anchor.y, anchor.z + 0.025);
      this.group.add(sp.sprite, line, dot);
      this.labels.push({ sp, line, dot });
    };
    mk("FACIAL MESH v3.1", -1.15, 0.72, -0.35, 0.55, -1);
    mk("SCANNING", 1.0, 0.55, 0.45, 0.42, 1);
    mk("SCANNING", -1.2, 0.08, -0.62, 0.05, -1);
    mk("STRUCTURAL ANALYSIS", -1.05, -0.72, -0.25, -0.68, -1);
    mk("STRUCTURAL ANALYSIS", 1.05, -0.6, 0.35, -0.55, 1);
    // live data columns
    this.data = [0, 1].map((i) => {
      const sp = new TextSprite({ font: "500 24px 'JetBrains Mono', monospace", color: "#7fd8ff", width: 256, height: 40, scale: 0.06 });
      sp.sprite.position.set(i ? 1.28 : -1.42, i ? 0.42 : 0.6, 0.2); this.group.add(sp.sprite); return sp;
    });
    this.dataT = 0;
  }

  _buildPad() {                                          // holo-projector pad under the face
    this.pad = new THREE.Group(); this.pad.position.set(0, -1.32, 0); this.group.add(this.pad);
    const ringMat = (op) => new THREE.MeshBasicMaterial({ color: "#5fd0ff", transparent: true, opacity: op, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
    for (const [r, w, op] of [[0.55, 0.02, 0.8], [0.72, 0.008, 0.5], [0.9, 0.012, 0.35]]) {
      const m = new THREE.Mesh(new THREE.RingGeometry(r, r + w, 96), ringMat(op)); m.rotation.x = -Math.PI / 2; m.userData.op = op; this.pad.add(m);
    }
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.5, 0.75, 48, 1, true), new THREE.ShaderMaterial({
      uniforms: { uC: this.uni.uC, uOp: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `varying float vY; void main(){ vY = position.y / .75 + .5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `uniform vec3 uC; uniform float uOp; varying float vY; void main(){ gl_FragColor = vec4(uC, pow(1. - vY, 1.6) * .16 * uOp); }`,
    }));
    beam.position.y = 0.37; this.beam = beam; this.pad.add(beam);
  }

  setDetail(f) {                                           // graphics level → fewer particles on slow PCs
    this.cloud.geometry.setDrawRange(0, Math.floor(this.cloud.geometry.attributes.position.count * Math.max(0.35, f)));
    this.dust.geometry.setDrawRange(0, Math.floor(this.dust.geometry.attributes.position.count * Math.max(0.25, f)));
  }

  // drive every frame from the core scene
  update(dt, { speaking, level, state, pointer, pix, color, accent }) {
    this.t += dt;
    if (speaking && this.enabled) this.hold = 1.3; else this.hold = Math.max(0, this.hold - dt);
    const want = this.hold > 0 ? 1 : 0;
    this.appear += (want - this.appear) * (1 - Math.exp(-dt * (want ? 2.6 : 1.8)));
    this.group.visible = this.appear > 0.005;
    this.vis = this.appear;
    if (!this.group.visible) return;
    if (color) this.color.copy(color).lerp(new THREE.Color("#9ff4ff"), 0.45);
    // mouth follows the voice; small idle jaw motion between words
    const target = speaking ? Math.min(1, level * 1.8) : 0;
    this.jaw += (target - this.jaw) * (1 - Math.exp(-dt * (target > this.jaw ? 22 : 10)));
    // looks toward the cursor, sways gently; thinking tilts up, listening leans in
    const tx = (pointer?.x || 0) * 0.38 + Math.sin(this.t * 0.6) * 0.06;
    const ty = (pointer?.y || 0) * 0.18 + (state === "THINKING" ? -0.12 : 0) + Math.sin(this.t * 0.45) * 0.03;
    this.look.x += (tx - this.look.x) * (1 - Math.exp(-dt * 2.5)); this.look.y += (ty - this.look.y) * (1 - Math.exp(-dt * 2.5));
    this.head.rotation.set(this.look.y, this.look.x, state === "LISTENING" ? Math.sin(this.t * 0.8) * 0.04 : 0);
    // scan sweep up and down the face
    this.scanY = Math.sin(this.t * (state === "THINKING" ? 2.2 : 0.9)) * 0.95;
    const u = this.uni;
    u.uTime.value = this.t; u.uAppear.value = this.appear; u.uJaw.value = this.jaw; u.uScan.value = this.scanY; u.uPix.value = pix || 1;
    u.uOp.value = 0.75; this.lineUni.uOp.value = 0.6;
    const lab = Math.max(0, (this.appear - 0.55) / 0.45);
    for (const l of this.labels) { l.sp.sprite.material.opacity = lab * 0.9; l.line.material.opacity = lab * 0.55; l.dot.material.opacity = lab; }
    this.dataT -= dt;
    if (this.dataT <= 0) {
      this.dataT = 0.35;
      this.data.forEach(d => d.set(Array.from({ length: 2 }, () => (Math.random() * 9999 | 0).toString().padStart(4, "0")).join("  ")));
    }
    this.data.forEach(d => (d.sprite.material.opacity = lab * 0.7));
    this.pad.children.forEach(m => { if (m.userData.op != null) m.material.opacity = m.userData.op * this.appear; });
    this.pad.children[0].rotation.z += dt * 0.8; this.pad.children[2].rotation.z -= dt * 0.4;
    this.beam.material.uniforms.uOp.value = this.appear * (0.7 + level * 0.6);
  }
}
