// PlasmaOrb — real-time blue plasma sphere that sits above a tracked palm.
// Layers: turbulent fbm plasma shell (GLSL) · inner hot core · light-scatter sprites ·
// electric filaments (re-sparked lines) · swirling particle field that converges on spawn.
import * as THREE from "three";
import { NOISE, clamp, damp, glowSprite, rand } from "./util.js";
import { Anim } from "./anim.js";

const MAX_P = 700, ARCS = 7, ARC_SEG = 14;

export class PlasmaOrb {
  constructor(parent) {
    this.group = new THREE.Group();
    this.group.visible = false;
    parent.add(this.group);
    this.vis = 0; this.open = 0; this.compress = 0; this.intensity = 0.6; this.charge = 0; this.spawn = 0;
    this.radius = 0.5; this.t = 0; this.arcT = 0; this.active = false;
    this.pos = new THREE.Vector3(); this.target = new THREE.Vector3();

    this.uni = { uTime: { value: 0 }, uIntensity: { value: 1 }, uCompress: { value: 0 }, uAlpha: { value: 0 },
                 uC1: { value: new THREE.Color("#33d6ff") }, uC2: { value: new THREE.Color("#0a3cff") } };
    const shellMat = (layer) => new THREE.ShaderMaterial({
      uniforms: { ...this.uni, uLayer: { value: layer } },
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: NOISE + /* glsl */ `
        uniform float uTime, uLayer, uIntensity; varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main(){
          vec3 p = position;
          float n = snoise(normal*2.2 + vec3(0., uTime*(.9+uLayer*.6), uTime*.4));
          p += normal * n * (.06 + uLayer*.09) * (0.6 + uIntensity*.6);      // flame-like surface motion
          vP = p; vec4 mv = modelViewMatrix*vec4(p,1.);
          vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix*mv; }`,
      fragmentShader: NOISE + /* glsl */ `
        uniform float uTime, uLayer, uIntensity, uCompress, uAlpha; uniform vec3 uC1, uC2;
        varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main(){
          float f = pow(1. - max(dot(vN, vV), 0.), 1.6 + uLayer);
          vec3 q = vP*2.4; q.y -= uTime*(1.2+uLayer);                          // rising, swirling plasma
          float swirl = fbm(q + vec3(fbm(q + uTime*.5), 0., fbm(q - uTime*.35)));
          float tendril = smoothstep(.05, .55, swirl) * (1. - smoothstep(.55, 1., swirl));
          float flick = .75 + .25*snoise(vec3(uTime*6., uLayer*7., 0.));
          vec3 col = mix(uC2, uC1, clamp(swirl*1.4 + .3, 0., 1.));
          col = mix(col, vec3(.85,.97,1.), tendril*.55 + uCompress*.35);
          float a = (f*.85 + tendril*(.55 - uLayer*.25)) * flick * (uLayer > .5 ? .55 : 1.);
          gl_FragColor = vec4(col * (1.1 + uIntensity*.9), a * uAlpha); }`,
    });
    this.inner = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 5), shellMat(0));
    this.outer = new THREE.Mesh(new THREE.IcosahedronGeometry(1.35, 4), shellMat(1));
    this.core = glowSprite("#ffffff", 1, 1);
    this.coreTint = glowSprite("#6fe8ff", 1, 1);
    this.scatter = glowSprite("#1f8bff", 1, 0.6);           // light scattering halo
    this.group.add(this.scatter, this.outer, this.inner, this.coreTint, this.core);

    // electric filaments
    const ag = new THREE.BufferGeometry();
    ag.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ARCS * ARC_SEG * 2 * 3), 3));
    this.arcMat = new THREE.LineBasicMaterial({ color: "#bff6ff", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false });
    this.arcs = new THREE.LineSegments(ag, this.arcMat); this.arcs.frustumCulled = false;
    this.group.add(this.arcs);

    // particles: each has (radius, theta, phi, speed); converge from far on spawn
    const pg = new THREE.BufferGeometry();
    const seed = new Float32Array(MAX_P * 4);
    for (let i = 0; i < MAX_P; i++) seed.set([rand(1.05, 2.1), rand(0, Math.PI * 2), Math.acos(rand(-1, 1)), rand(0.4, 1.6)], i * 4);
    pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_P * 3), 3));
    pg.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
    this.pUni = { uTime: { value: 0 }, uSpawn: { value: 0 }, uAlpha: { value: 0 }, uPix: { value: 1 }, uCompress: { value: 0 }, uR: { value: 1 } };
    this.particles = new THREE.Points(pg, new THREE.ShaderMaterial({
      uniforms: this.pUni, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform float uTime, uSpawn, uPix, uCompress, uR; varying float vA;
        void main(){
          float r = aSeed.x * mix(1., .55, uCompress);
          float spawnR = mix(4.2 + aSeed.w*2., r, smoothstep(0., 1., uSpawn));   // converge on spawn
          float th = aSeed.y + uTime*aSeed.w*(1.4 + uCompress*2.); float ph = aSeed.z + sin(uTime*.7 + aSeed.y)*.25;
          vec3 p = vec3(sin(ph)*cos(th), cos(ph), sin(ph)*sin(th)) * spawnR * uR;
          vec4 mv = modelViewMatrix*vec4(p,1.);
          gl_PointSize = (2. + aSeed.w*2.6) * uPix * (6. / -mv.z);
          vA = (0.4 + .6*fract(aSeed.y*9.1)) * (1. - smoothstep(1.6, 2.2, aSeed.x)*.5);
          gl_Position = projectionMatrix*mv; }`,
      fragmentShader: /* glsl */ `
        uniform float uAlpha; varying float vA;
        void main(){ float d = length(gl_PointCoord-.5); if(d>.5) discard;
          gl_FragColor = vec4(vec3(.55,.92,1.)*1.4, smoothstep(.5,0.,d)*vA*uAlpha); }`,
    }));
    this.particles.frustumCulled = false;
    this.group.add(this.particles);
  }

  // drive from tracking each frame (or null to fade out)
  follow(localPos, palmSize, compress, charge, intensity, roll = null, spread = null) {
    this.active = true;
    this.target.copy(localPos);
    // open your fingers wider → the energy expands
    const grow = spread == null ? 1 : 0.8 + spread * 0.55;
    this.radius = clamp(palmSize * 0.3 * grow, 0.14, 0.95);
    this.compress = compress; this.charge = charge; this.intensity = intensity;
    if (roll != null) this.rollTarget = -roll;          // rotate your wrist → the sphere rotates with it
  }
  release() { this.active = false; }

  update(dt, pix) {
    this.t += dt;
    const want = this.active && Anim.enabled ? 1 : 0;
    this.vis = damp(this.vis, want, want ? 5 : 2.5, dt);              // smooth fade in / out
    this.spawn = want ? Math.min(1, this.spawn + dt * 1.6) : Math.max(0, this.spawn - dt * 0.8);
    if (this.vis < 0.01 && !this.active) { this.group.visible = false; this.spawn = 0; return; }
    this.group.visible = true;
    if (this.pos.lengthSq() === 0 || this.vis < 0.05) this.pos.copy(this.target);
    this.pos.lerp(this.target, 1 - Math.exp(-dt * 18));
    this.group.position.copy(this.pos);
    if (this.rollTarget != null) { this.roll = (this.roll ?? this.rollTarget) + (this.rollTarget - (this.roll ?? this.rollTarget)) * (1 - Math.exp(-dt * 12)); this.group.rotation.z = this.roll; }

    this.open = damp(this.open, 1 - this.compress, 9, dt);
    const comp = 1 - this.open;
    const size = this.radius * (0.45 + 0.55 * this.open) * (0.35 + 0.65 * this.spawn) * (1 + this.charge * 0.35);
    const glow = Anim.glow;
    const inten = clamp(this.intensity * (0.8 + comp * 0.6) + this.charge * 1.2, 0, 2.5);

    this.inner.scale.setScalar(size); this.outer.scale.setScalar(size);
    this.uni.uTime.value = this.t * (Anim.reduced ? 0.5 : 1);
    this.uni.uIntensity.value = inten; this.uni.uCompress.value = comp;
    this.uni.uAlpha.value = this.vis * clamp(this.spawn * 1.6) * glow * 0.8;
    this.core.scale.setScalar(size * (0.85 + comp * 0.5 + this.charge) * (0.95 + 0.05 * Math.sin(this.t * 20)));
    this.core.material.opacity = this.vis * (0.75 + comp * 0.25) * glow;
    this.coreTint.scale.setScalar(size * 1.7);
    this.coreTint.material.opacity = this.vis * 0.42 * glow;
    this.scatter.scale.setScalar(size * (3 + inten * 0.8));
    this.scatter.material.opacity = this.vis * (0.1 + inten * 0.06) * glow;

    // particles
    const n = Math.floor(MAX_P * clamp(Anim.density, 0.1, 1.5) * (Anim.quality === "low" ? 0.35 : Anim.quality === "medium" ? 0.65 : 1));
    this.particles.geometry.setDrawRange(0, Math.min(MAX_P, n));
    this.pUni.uTime.value = this.t; this.pUni.uSpawn.value = this.spawn; this.pUni.uCompress.value = comp;
    this.pUni.uR.value = size; this.pUni.uPix.value = pix; this.pUni.uAlpha.value = this.vis * glow;

    // filaments: re-spark every ~70 ms (slower in reduced-motion)
    this.arcT -= dt;
    if (this.arcT <= 0) { this._spark(size); this.arcT = Anim.reduced ? 0.25 : rand(0.05, 0.09); }
    this.arcMat.opacity = this.vis * (0.35 + inten * 0.25) * glow * (Anim.reduced ? 0.5 : 1);
  }

  _spark(size) {
    const arr = this.arcs.geometry.attributes.position.array;
    let k = 0;
    for (let a = 0; a < ARCS; a++) {
      const th = rand(0, Math.PI * 2), ph = Math.acos(rand(-1, 1)), end = size * rand(0.9, 1.45);
      const ex = Math.sin(ph) * Math.cos(th) * end, ey = Math.cos(ph) * end, ez = Math.sin(ph) * Math.sin(th) * end;
      let px = 0, py = 0, pz = 0;
      for (let s = 1; s <= ARC_SEG; s++) {
        const f = s / ARC_SEG, j = size * 0.18 * Math.sin(f * Math.PI);
        const nx = ex * f + rand(-j, j), ny = ey * f + rand(-j, j), nz = ez * f + rand(-j, j);
        arr[k++] = px; arr[k++] = py; arr[k++] = pz; arr[k++] = nx; arr[k++] = ny; arr[k++] = nz;
        px = nx; py = ny; pz = nz;
      }
    }
    this.arcs.geometry.attributes.position.needsUpdate = true;
  }
}
