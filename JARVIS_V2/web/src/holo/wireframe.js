// HandWireframe — "X-ray" view of the REAL tracked landmarks, drawn over the whole screen exactly
// where your hand is: thick glowing bones (one neon colour per finger), pulsing joints, a hex-grid
// palm, data pulses racing along the fingers, fingertip trails, palm-orientation ring, scan brackets
// with a live label (side · gesture · confidence · depth). Up to two hands.
import * as THREE from "three";
import { HAND_LINKS, TIPS, damp, TextSprite, FatLines } from "./util.js";
import { Anim } from "./anim.js";

const TRAIL = 14;
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const POSE_NAME = { open_palm: "OPEN PALM", fist: "FIST", point: "POINT", peace: "TWO-FINGER", rock: "ROCK",
  thumbs_up: "THUMBS UP", thumbs_down: "THUMBS DOWN", four: "FOUR", three: "THREE", unknown: "TRACKING", none: "—" };
// finger of each landmark (0 = palm/wrist, 1 thumb … 5 pinky)
const FINGER_OF = [0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5];
const FINGER_COLORS = ["#9fd8ff", "#ff5ad8", "#3ff0ff", "#5f9bff", "#b07cff", "#3dffd6"].map(c => new THREE.Color(c));
const CHAINS = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16], [0, 17, 18, 19, 20]];
const DEFAULT_TINT = "#7ff3ff";

class HandRig {
  constructor(parent) {
    this.group = new THREE.Group(); this.group.renderOrder = 20; parent.add(this.group);
    this.vis = 0; this.t = Math.random() * 10;

    // joints (per-vertex colour)
    const jg = new THREE.BufferGeometry();
    jg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(21 * 3), 3));
    jg.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(21).map((_, i) => TIPS.includes(i) ? 1.6 : i === 0 ? 1.4 : 1), 1));
    jg.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(21 * 3), 3));
    this.uJ = { uOp: { value: 0 }, uPix: { value: 1 }, uTime: { value: 0 } };
    this.joints = new THREE.Points(jg, new THREE.ShaderMaterial({
      uniforms: this.uJ, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float aSize; attribute vec3 aColor; uniform float uPix, uTime; varying vec3 vC; varying float vP;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vC = aColor;
          vP = .5 + .5*sin(uTime*5. + position.x*8. + position.y*6.);
          gl_PointSize = (17. + vP*4.)*aSize*uPix*(6. / -mv.z); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform float uOp; varying vec3 vC; varying float vP; void main(){ float d = length(gl_PointCoord-.5); if(d>.5) discard;
        float core = smoothstep(.17,.0,d); float ring = smoothstep(.045,.0,abs(d-.34-vP*.05)); float halo = smoothstep(.5,.1,d)*.25;
        gl_FragColor = vec4(mix(vC, vec3(1.), core*.7)*1.6, (core + ring*.9 + halo)*uOp); }`,
    }));

    // bones: crisp neon core + wide soft glow
    this.bones = new FatLines(HAND_LINKS.length, { width: 3.0, vertexColors: true });
    this.bonesGlow = new FatLines(HAND_LINKS.length, { width: 11, vertexColors: true, opacity: 0.22 });

    // palm: translucent hex-grid fan
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(5 * 3 * 3), 3));
    pg.setAttribute("aUV", new THREE.BufferAttribute(new Float32Array(5 * 3 * 2), 2));
    this.uP = { uOp: { value: 0 }, uC: { value: new THREE.Color(DEFAULT_TINT) }, uC2: { value: new THREE.Color("#b07cff") }, uTime: { value: 0 } };
    this.palm = new THREE.Mesh(pg, new THREE.ShaderMaterial({
      uniforms: this.uP, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `attribute vec2 aUV; varying vec2 vUV; void main(){ vUV = aUV; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform float uOp, uTime; uniform vec3 uC, uC2; varying vec2 vUV;
        float hex(vec2 p){ p *= 9.; vec2 r = vec2(1., 1.732); vec2 h = r*.5;
          vec2 a = mod(p, r) - h, b = mod(p - h, r) - h; vec2 g = dot(a,a) < dot(b,b) ? a : b;
          float d = max(abs(g.x)*.866 + abs(g.y)*.5, abs(g.y)); return smoothstep(.43, .5, d); }
        void main(){ float e = hex(vUV + vec2(0., uTime*.05)); float sweep = smoothstep(.12, 0., abs(fract(vUV.y*.8 - uTime*.4) - .5));
          vec3 c = mix(uC, uC2, vUV.y); gl_FragColor = vec4(c, (e*.5 + .06 + sweep*.25)*uOp); }`,
    }));

    // data pulses travelling wrist → fingertips
    const dg = new THREE.BufferGeometry(); dg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(10 * 3), 3));
    this.pulseMat = new THREE.PointsMaterial({ color: "#ffffff", size: 0.09, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false });
    this.pulses = new THREE.Points(dg, this.pulseMat);

    // fingertip trails
    const tg = new THREE.BufferGeometry();
    tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(5 * (TRAIL - 1) * 6), 3));
    tg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(5 * (TRAIL - 1) * 6), 3));
    this.trails = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.hist = TIPS.map(() => []);

    // palm orientation ring + normal
    this.palmRing = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.33, 48), new THREE.MeshBasicMaterial({ color: "#ffb000", transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    const ag = new THREE.BufferGeometry(); ag.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    this.arrow = new THREE.LineSegments(ag, new THREE.LineBasicMaterial({ color: "#ffb000", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));

    // scan brackets + sweep line + labels
    this.box = new FatLines(9, { width: 2.2, color: "#7ff3ff" });
    this.label = new TextSprite({ font: "700 26px 'JetBrains Mono', monospace", color: "#bff6ff", width: 768, height: 52, scale: 0.078 });
    this.sub = new TextSprite({ font: "500 22px 'JetBrains Mono', monospace", color: "#8fb8ff", width: 640, height: 44, scale: 0.062 });

    this.group.add(this.palm, this.trails, this.bonesGlow.mesh, this.bones.mesh, this.joints, this.pulses, this.palmRing, this.arrow, this.box.mesh, this.label.sprite, this.sub.sprite);
    for (const o of [this.joints, this.trails, this.arrow, this.palm, this.pulses]) o.frustumCulled = false;
    this.P = Array.from({ length: 21 }, () => new THREE.Vector3());
    this.tint = new THREE.Color(DEFAULT_TINT);
  }

  update(dt, tr, space, enabled, pix, trails, color) {
    this.t += dt;
    const want = enabled && tr && tr.present ? 1 : 0;
    this.vis = damp(this.vis, want, want ? 12 : 5, dt);
    this.group.visible = this.vis > 0.01;
    if (!this.group.visible) { this.hist.forEach(h => (h.length = 0)); return; }
    if (tr && tr.present) for (let i = 0; i < 21; i++) space.toLocal(tr.lm[i].x, tr.lm[i].y, tr.lm[i].z, this.P[i]);
    const P = this.P, vis = this.vis;
    // special states (grab / pinch / air mouse) tint every finger; otherwise each finger has its own neon colour
    const special = color && color.getHexString() !== DEFAULT_TINT.slice(1);
    const fc = i => special ? FINGER_COLORS[FINGER_OF[i]].clone().lerp(color, 0.7) : FINGER_COLORS[FINGER_OF[i]];

    const jp = this.joints.geometry.attributes.position.array, jc = this.joints.geometry.attributes.aColor.array;
    for (let i = 0; i < 21; i++) { jp.set([P[i].x, P[i].y, P[i].z], i * 3); const c = fc(i); jc.set([c.r, c.g, c.b], i * 3); }
    this.joints.geometry.attributes.position.needsUpdate = true; this.joints.geometry.attributes.aColor.needsUpdate = true;
    this.uJ.uOp.value = vis; this.uJ.uPix.value = pix; this.uJ.uTime.value = this.t;

    HAND_LINKS.forEach(([a, b], k) => {
      const ca = fc(b), cb = fc(b);
      this.bones.seg(k, P[a].x, P[a].y, P[a].z, P[b].x, P[b].y, P[b].z, ca.r, ca.g, ca.b, cb.r, cb.g, cb.b);
      this.bonesGlow.seg(k, P[a].x, P[a].y, P[a].z, P[b].x, P[b].y, P[b].z, ca.r, ca.g, ca.b, cb.r, cb.g, cb.b);
    });
    this.bones.commit(HAND_LINKS.length); this.bonesGlow.commit(HAND_LINKS.length);
    this.bones.mat.opacity = vis * 0.95; this.bonesGlow.mat.opacity = vis * 0.16;

    // palm fan (wrist + knuckles), uv for the hex pattern
    const fan = [0, 1, 5, 9, 13, 17], pa = this.palm.geometry.attributes.position.array, pu = this.palm.geometry.attributes.aUV.array;
    for (let k = 0; k < 5; k++) {
      const tri = [fan[0], fan[k + 1 > 5 ? 5 : k + 1], fan[k + 2 > 5 ? 5 : k + 2]];
      tri.forEach((li, j) => { pa.set([P[li].x, P[li].y, P[li].z], (k * 3 + j) * 3); pu.set([(P[li].x - P[0].x) * 0.6, (P[li].y - P[0].y) * 0.6], (k * 3 + j) * 2); });
    }
    this.palm.geometry.attributes.position.needsUpdate = true; this.palm.geometry.attributes.aUV.needsUpdate = true;
    this.uP.uOp.value = vis * 0.55; this.uP.uTime.value = this.t;
    if (special) { this.uP.uC.value.copy(color); this.uP.uC2.value.copy(color); } else { this.uP.uC.value.set("#3ff0ff"); this.uP.uC2.value.set("#b07cff"); }

    // data pulses: two per finger chain, wrist → tip
    const dp = this.pulses.geometry.attributes.position.array, v = new THREE.Vector3();
    CHAINS.forEach((ch, f) => {
      for (let j = 0; j < 2; j++) {
        const u = ((this.t * 0.9 + f * 0.17 + j * 0.5) % 1) * (ch.length - 1), s = Math.floor(u), w = u - s;
        v.lerpVectors(P[ch[s]], P[ch[Math.min(ch.length - 1, s + 1)]], w);
        dp.set([v.x, v.y, v.z], (f * 2 + j) * 3);
      }
    });
    this.pulses.geometry.attributes.position.needsUpdate = true;
    this.pulseMat.opacity = Anim.reduced ? 0 : vis * 0.9; this.pulseMat.size = 0.07 * (pix || 1) + 0.03;

    // trails (per-finger colour)
    const tpos = this.trails.geometry.attributes.position.array, tcol = this.trails.geometry.attributes.color.array;
    let k = 0;
    TIPS.forEach((tip, f) => {
      const h = this.hist[f], c = fc(tip);
      if (tr && tr.present) { h.unshift(P[tip].clone()); if (h.length > TRAIL) h.pop(); }
      for (let s = 0; s < TRAIL - 1; s++) {
        const a = h[s] || P[tip], b = h[s + 1] || a, fa = 1 - s / TRAIL, fb = 1 - (s + 1) / TRAIL;
        tpos.set([a.x, a.y, a.z, b.x, b.y, b.z], k);
        tcol.set([c.r * fa, c.g * fa, c.b * fa, c.r * fb, c.g * fb, c.b * fb], k);
        k += 6;
      }
    });
    this.trails.geometry.attributes.position.needsUpdate = true; this.trails.geometry.attributes.color.needsUpdate = true;
    this.trails.material.opacity = trails && !Anim.reduced ? vis * 0.85 : 0;

    if (tr && tr.present) {
      // orientation indicator
      const c = new THREE.Vector3().addVectors(P[0], P[9]).multiplyScalar(0.5);
      const n = new THREE.Vector3(tr.normal.x, -tr.normal.y, -tr.normal.z).normalize();
      const size = P[0].distanceTo(P[9]);
      this.palmRing.position.copy(c); this.palmRing.scale.setScalar(size * 0.55);
      this.palmRing.quaternion.setFromUnitVectors(Z_AXIS, n);
      const ap = this.arrow.geometry.attributes.position.array;
      ap.set([c.x, c.y, c.z, c.x + n.x * size * 0.9, c.y + n.y * size * 0.9, c.z + n.z * size * 0.9]);
      this.arrow.geometry.attributes.position.needsUpdate = true;

      // scan brackets around the hand + a sweeping scan line
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, zz = 0;
      for (const p of P) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); zz += p.z; }
      zz /= 21; const pad = size * 0.28; x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
      const L = Math.min(x1 - x0, y1 - y0) * 0.18, B = this.box;
      B.seg(0, x0, y1, zz, x0 + L, y1, zz); B.seg(1, x0, y1, zz, x0, y1 - L, zz);
      B.seg(2, x1, y1, zz, x1 - L, y1, zz); B.seg(3, x1, y1, zz, x1, y1 - L, zz);
      B.seg(4, x0, y0, zz, x0 + L, y0, zz); B.seg(5, x0, y0, zz, x0, y0 + L, zz);
      B.seg(6, x1, y0, zz, x1 - L, y0, zz); B.seg(7, x1, y0, zz, x1, y0 + L, zz);
      const sy = y0 + (y1 - y0) * (0.5 + 0.5 * Math.sin(this.t * 2.2));
      B.seg(8, x0 + L * 0.4, sy, zz, x1 - L * 0.4, sy, zz);
      B.commit(9); B.mat.color.copy(special ? color : FINGER_COLORS[2]); B.mat.opacity = vis * 0.75;

      const conf = Math.round(tr.confidence * 100);
      this.label.set(`X-RAY · ${(tr.side || "?").toUpperCase()} · ${POSE_NAME[tr.pose] || tr.pose} · ${conf}%`);
      this.label.sprite.position.set(x0 + (this.label.sprite.scale.x / 2), y1 + 0.13, zz);
      this.sub.set(`JOINTS 21/21 · DEPTH ${(-tr.lm[9].z * 100).toFixed(0).padStart(3, " ")} · ROLL ${((tr.roll * 180) / Math.PI).toFixed(0)}°`);
      this.sub.sprite.position.set(x0 + (this.sub.sprite.scale.x / 2), y0 - 0.1, zz);
    }
    this.palmRing.material.opacity = vis * 0.35; this.arrow.material.opacity = vis * 0.5;
    this.label.sprite.material.opacity = vis * 0.95; this.sub.sprite.material.opacity = vis * 0.7;
  }
}

export class HandWireframe {
  constructor(parent) { this.rigs = [new HandRig(parent), new HandRig(parent)]; this.enabled = true; }
  update(dt, tracks, space, pix, trails, colorFor) {
    this.rigs.forEach((rig, i) => rig.update(dt, tracks[i], space, this.enabled && Anim.enabled, pix, trails, colorFor(tracks[i])));
  }
}
