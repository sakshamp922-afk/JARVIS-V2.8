// ParticleMaterializer — reusable "hologram assembles from particles" effect.
//   materialize(obj)   : particles fly in to the object's real vertex positions, geometry fades in, glow peaks
//   dematerialize(obj) : the reverse, then optional removal
// Works on any Object3D: samples its geometry in object-local space so it follows the object
// while it moves. A global particle budget keeps several holograms from overloading the GPU.
import * as THREE from "three";
import { clamp, rand } from "./util.js";
import { Anim, ease } from "./anim.js";

const BUDGET = { high: 9000, medium: 5000, low: 1800 };

function collectMaterials(obj, skip) {
  const out = [];
  obj.traverse(o => {
    if (o === skip || (skip && skip.children.includes(o))) return;
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.userData.baseOpacity === undefined) m.userData.baseOpacity = m.uniforms?.uOp ? m.uniforms.uOp.value : m.opacity;
      m.transparent = true;
      out.push(m);
    }
  });
  return out;
}

function applyReveal(mats, r) {
  for (const m of mats) {
    const b = m.userData.baseOpacity ?? 1;
    if (m.uniforms?.uOp) m.uniforms.uOp.value = b * r; else m.opacity = b * r;
  }
}

function samplePoints(obj, count) {
  const pts = [], inv = new THREE.Matrix4().copy(obj.matrixWorld).invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
  const sources = [];
  obj.updateWorldMatrix(true, true);
  obj.traverse(o => { if (o.geometry?.attributes?.position && !o.userData.noMaterialize) sources.push(o); });
  if (!sources.length) return pts;
  const total = sources.reduce((a, o) => a + o.geometry.attributes.position.count, 0);
  for (const o of sources) {
    const pos = o.geometry.attributes.position, n = Math.max(1, Math.round(count * pos.count / total));
    m.multiplyMatrices(inv, o.matrixWorld);
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, Math.floor(Math.random() * pos.count)).applyMatrix4(m); pts.push(v.clone()); }
  }
  return pts;
}

export class Materializer {
  constructor() { this.jobs = []; this.active = 0; }

  materialize(obj, opts = {}) { return this._start(obj, false, opts); }
  dematerialize(obj, opts = {}) { return this._start(obj, true, opts); }

  _start(obj, reverse, { count = 700, duration = 1.2, color = "#7fe9ff", intensity = 1, spread = 2.2, onDone } = {}) {
    // cancel a running job on the same object
    for (const j of this.jobs) if (j.obj === obj) this._finish(j, true);
    const budget = BUDGET[Anim.quality] || BUDGET.high;
    const n = Math.max(0, Math.min(Math.floor(count * clamp(Anim.density, 0.1, 1.5)), budget - this.active));
    const mats = collectMaterials(obj);
    if (!Anim.enabled || Anim.reduced || n < 20) {            // reduced motion / no budget → simple fade
      const job = { obj, mats, reverse, t: 0, dur: Anim.reduced ? 0.35 : duration * 0.5, n: 0, onDone, fadeOnly: true };
      applyReveal(mats, reverse ? 1 : 0); this.jobs.push(job); return job;
    }
    const targets = samplePoints(obj, n);
    const N = targets.length;
    const geo = new THREE.BufferGeometry();
    const start = new Float32Array(N * 3), end = new Float32Array(N * 3), seed = new Float32Array(N);
    let radius = 0; for (const p of targets) radius = Math.max(radius, p.length());
    radius = Math.max(radius, 0.3);
    targets.forEach((p, i) => {
      const dir = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize();
      const far = p.clone().addScaledVector(dir, radius * rand(0.6, spread));
      const a = reverse ? p : far, b = reverse ? far : p;
      start.set([a.x, a.y, a.z], i * 3); end.set([b.x, b.y, b.z], i * 3); seed[i] = Math.random();
    });
    geo.setAttribute("position", new THREE.BufferAttribute(end.slice(), 3));
    geo.setAttribute("aStart", new THREE.BufferAttribute(start, 3));
    geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    const uni = { uP: { value: 0 }, uColor: { value: new THREE.Color(color) }, uI: { value: intensity }, uPix: { value: devicePixelRatio || 1 } };
    const pts = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: uni, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aStart; attribute float aSeed; uniform float uP, uPix; varying float vA;
        void main(){
          float p = clamp((uP - aSeed*.35) / .65, 0., 1.);         // staggered arrival
          float e = 1. - pow(1. - p, 3.);
          vec3 pos = mix(aStart, position, e);
          pos += normalize(aStart - position + 1e-4) * sin(p*3.1416) * .08;   // slight swirl/arc on the way
          vec4 mv = modelViewMatrix*vec4(pos,1.);
          gl_PointSize = (2.5 + aSeed*2.) * uPix * (6. / -mv.z);
          vA = sin(p*3.1416)*.9 + .1*(1.-p);
          gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uI; varying float vA;
        void main(){ float d = length(gl_PointCoord-.5); if(d>.5) discard; gl_FragColor = vec4(uColor*1.5, smoothstep(.5,0.,d)*vA*uI); }`,
    }));
    pts.frustumCulled = false; pts.userData.noMaterialize = true;
    obj.add(pts);
    applyReveal(mats, reverse ? 1 : 0);
    const job = { obj, mats, pts, uni, reverse, t: 0, dur: duration, n: N, onDone };
    this.active += N; this.jobs.push(job);
    return job;
  }

  update(dt) {
    for (const j of this.jobs) {
      if (j.done) continue;
      j.t += dt;
      const p = clamp(j.t / j.dur);
      // geometry reveal lags the particles so it "solidifies" as they land
      const reveal = j.fadeOnly ? (j.reverse ? 1 - p : p) : (j.reverse ? 1 - ease.inCubic(clamp(p / 0.6)) : ease.outCubic(clamp((p - 0.45) / 0.55)));
      applyReveal(j.mats, reveal);
      if (j.uni) { j.uni.uP.value = p; j.uni.uI.value = Anim.glow * (j.reverse ? 1 : 1 + Math.sin(p * Math.PI) * 0.5); }
      if (p >= 1) this._finish(j, false);
    }
    if (this.jobs.length > 8) this.jobs = this.jobs.filter(j => !j.done);
  }

  _finish(j, cancelled) {
    if (j.done) return;
    j.done = true;
    if (j.pts) { j.obj.remove(j.pts); j.pts.geometry.dispose(); j.pts.material.dispose(); this.active -= j.n; }
    if (!cancelled) applyReveal(j.mats, j.reverse ? 0 : 1);
    if (!cancelled && j.onDone) j.onDone();
  }
}
