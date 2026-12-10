// RepulsorBlast + EnergyShield — purely visual effects; they never trigger OS actions.
import * as THREE from "three";
import { NOISE, clamp, damp, glowSprite, rand, dashedRingMaterial } from "./util.js";
import { Anim, ease } from "./anim.js";

const _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();

// ═════════════════════════════════════════════════════════════════════════
export class RepulsorBlast {
  // world: scene (beam lives in world space between palm and core); camera for billboarding
  constructor(world, camera, { onImpact, onFlash } = {}) {
    this.world = world; this.camera = camera; this.onImpact = onImpact; this.onFlash = onFlash;
    this.group = new THREE.Group(); this.group.visible = false; world.add(this.group);
    this.t = -1; this.A = new THREE.Vector3(); this.B = new THREE.Vector3(); this.impacted = false;

    this.charge = glowSprite("#9ff1ff", 1, 0);
    this.chargeRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 96), new THREE.MeshBasicMaterial({ color: "#ff6ad8", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
    this.shock = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 128), new THREE.MeshBasicMaterial({ color: "#9d8cff", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
    this.impact = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 128), new THREE.MeshBasicMaterial({ color: "#b48cff", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.impactGlow = glowSprite("#bff6ff", 1, 0);

    this.bUni = { uTime: { value: 0 }, uAlpha: { value: 0 }, uLen: { value: 1 }, uHead: { value: 0 } };
    this.beam = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 64, 1), new THREE.ShaderMaterial({
      uniforms: this.bUni, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: NOISE + /* glsl */ `
        uniform float uTime, uAlpha, uLen, uHead; varying vec2 vUv;
        void main(){
          float x = vUv.x; float y = abs(vUv.y - .5)*2.;
          if (x > uHead) discard;                                       // projectile head travelling along the beam
          float n = snoise(vec3(x*uLen*1.6 - uTime*14., y*3., uTime*2.));
          float core = smoothstep(.22, 0., y + n*.05);
          float sheath = smoothstep(1., .1, y) * (.45 + .35*n);
          float headGlow = smoothstep(.12, 0., abs(x - uHead)) * 1.5;
          vec3 col = mix(vec3(.15,.55,1.), vec3(.9,.98,1.), core);
          gl_FragColor = vec4(col*(1.4 + headGlow), (core + sheath*.6 + headGlow*smoothstep(.6,0.,y)) * uAlpha); }`,
    }));
    this.beam.frustumCulled = false;

    const AR = 5, SEG = 18;
    this.arcGeo = new THREE.BufferGeometry();
    this.arcGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(AR * SEG * 6), 3));
    this.arcs = new THREE.LineSegments(this.arcGeo, new THREE.LineBasicMaterial({ color: "#d8fbff", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.arcs.frustumCulled = false; this.AR = AR; this.SEG = SEG;

    const NP = 260; this.NP = NP;
    this.trailSeed = new Float32Array(NP * 3).map(() => Math.random());
    this.trail = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(NP * 3), 3)),
      new THREE.PointsMaterial({ color: "#9fefff", size: 0.06, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.trail.frustumCulled = false;
    this.group.add(this.beam, this.arcs, this.trail, this.charge, this.chargeRing, this.shock, this.impact, this.impactGlow);
  }

  get busy() { return this.t >= 0 && this.t < 1.6; }

  fire(fromWorld, toWorld, screenXY) {
    this.A.copy(fromWorld); this.B.copy(toWorld); this.t = 0; this.impacted = false; this.screen = screenXY;
    this.group.visible = true;
  }

  update(dt) {
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t, glow = Anim.glow, cam = this.camera;
    if (t > 1.6) { this.t = -1; this.group.visible = false; return; }
    const CH = 0.32;                                               // charge phase
    const chargeP = clamp(t / CH), fireP = clamp((t - CH) / 0.35), fade = 1 - clamp((t - CH - 0.35) / 0.9);

    // 1-2. charge: palm brightens, ring converges
    this.charge.position.copy(this.A);
    this.charge.scale.setScalar(0.4 + chargeP * 1.4 + (t > CH ? 0.8 * (1 - fireP) : 0));
    this.charge.material.opacity = (t < CH ? chargeP : fade) * glow;
    this.chargeRing.position.copy(this.A); this.chargeRing.quaternion.copy(cam.quaternion);
    this.chargeRing.scale.setScalar(lerpN(1.6, 0.25, ease.inCubic(chargeP)));
    this.chargeRing.material.opacity = t < CH ? chargeP * 0.9 : 0;

    // 3. shockwave at the palm
    this.shock.position.copy(this.A); this.shock.quaternion.copy(cam.quaternion);
    this.shock.scale.setScalar(0.2 + ease.outCubic(fireP) * 2.6);
    this.shock.material.opacity = t > CH ? (1 - fireP) * 0.95 * glow : 0;
    if (t > CH && !this._flashed) { this._flashed = true; if (this.onFlash && !Anim.reduced) this.onFlash(this.screen); }
    if (t <= CH) this._flashed = false;

    // 4. beam / projectile from palm → target, billboarded toward the camera
    const len = this.A.distanceTo(this.B);
    _v.copy(this.A).add(this.B).multiplyScalar(0.5);
    _x.copy(this.B).sub(this.A).normalize();
    _z.copy(cam.position).sub(_v); _z.addScaledVector(_x, -_z.dot(_x)).normalize();
    _y.crossVectors(_z, _x).normalize();
    _m.makeBasis(_x, _y, _z); this.beam.quaternion.setFromRotationMatrix(_m);
    this.beam.position.copy(_v); this.beam.scale.set(len, 0.34 * (1 + (1 - fade) * 0.4), 1);
    this.bUni.uTime.value = t; this.bUni.uLen.value = len;
    this.bUni.uHead.value = ease.outExpo(fireP) * 1.02;
    this.bUni.uAlpha.value = t > CH ? fade * glow : 0;

    // 5. arcs crawling along the beam + particle trail
    if (t > CH) {
      const arr = this.arcGeo.attributes.position.array; let k = 0;
      const head = this.bUni.uHead.value;
      for (let a = 0; a < this.AR; a++) {
        let p = this.A.clone();
        for (let s = 1; s <= this.SEG; s++) {
          const f = (s / this.SEG) * head, jit = 0.16 * Math.sin(f * Math.PI * 3 + a);
          const q = this.A.clone().lerp(this.B, f).addScaledVector(_y, rand(-jit, jit)).addScaledVector(_z, rand(-jit, jit) * 0.5);
          arr[k++] = p.x; arr[k++] = p.y; arr[k++] = p.z; arr[k++] = q.x; arr[k++] = q.y; arr[k++] = q.z; p = q;
        }
      }
      this.arcGeo.attributes.position.needsUpdate = true;
      this.arcs.material.opacity = fade * 0.8 * glow * (Anim.reduced ? 0.4 : 1);
      const tp = this.trail.geometry.attributes.position.array, S = this.trailSeed;
      for (let i = 0; i < this.NP; i++) {
        const f = S[i * 3] * head, drift = (t - CH) * (0.4 + S[i * 3 + 1]);
        const q = _v.copy(this.A).lerp(this.B, f).addScaledVector(_y, (S[i * 3 + 2] - 0.5) * 0.5 * drift).addScaledVector(_z, (S[i * 3 + 1] - 0.5) * 0.3 * drift);
        tp[i * 3] = q.x; tp[i * 3 + 1] = q.y; tp[i * 3 + 2] = q.z;
      }
      this.trail.geometry.attributes.position.needsUpdate = true;
      this.trail.material.opacity = fade * 0.9 * glow;
      this.trail.geometry.setDrawRange(0, Anim.quality === "low" ? 80 : this.NP);
    } else { this.arcs.material.opacity = 0; this.trail.material.opacity = 0; }

    // 6. impact ripple when the projectile arrives
    if (fireP >= 0.95 && !this.impacted) { this.impacted = true; this.impactT = 0; if (this.onImpact) this.onImpact(); }
    if (this.impacted) {
      this.impactT += dt; const ip = clamp(this.impactT / 0.8);
      this.impact.position.copy(this.B); this.impact.quaternion.copy(cam.quaternion);
      this.impact.scale.setScalar(0.4 + ease.outCubic(ip) * 3.2);
      this.impact.material.opacity = (1 - ip) * 0.9 * glow;
      this.impactGlow.position.copy(this.B); this.impactGlow.scale.setScalar(2 + ip * 3);
      this.impactGlow.material.opacity = (1 - ip) * 0.8 * glow;
    } else { this.impact.material.opacity = 0; this.impactGlow.material.opacity = 0; }
  }
}
const lerpN = (a, b, t) => a + (b - a) * t;

// ═════════════════════════════════════════════════════════════════════════
export class EnergyShield {
  constructor(parent) {
    this.group = new THREE.Group(); this.group.visible = false; parent.add(this.group);
    this.on = false; this.amount = 0; this.t = 0; this.ripples = [-9, -9, -9]; this.ri = 0; this.nextRipple = 0;
    this.pos = new THREE.Vector3(); this.target = new THREE.Vector3(); this.size = 1;
    this.uni = { uTime: { value: 0 }, uAmt: { value: 0 }, uR: { value: [-9, -9, -9] }, uGlow: { value: 1 } };
    const cap = new THREE.SphereGeometry(1, 64, 32, 0, Math.PI * 2, 0, 0.95);
    this.cap = new THREE.Mesh(cap, new THREE.ShaderMaterial({
      uniforms: this.uni, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position;
        vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix*mv; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uAmt, uGlow; uniform float uR[3]; varying vec3 vP; varying vec3 vN; varying vec3 vV;
        float hexDist(vec2 p){ p = abs(p); return max(dot(p, normalize(vec2(1.,1.732))), p.x); }
        vec3 hex(vec2 uv){ vec2 r = vec2(1.,1.732), h = r*.5; vec2 a = mod(uv,r)-h, b = mod(uv-h,r)-h;
          vec2 g = dot(a,a) < dot(b,b) ? a : b; return vec3(.5 - hexDist(g), uv - g); }
        void main(){
          vec2 uv = vP.xz * 7.;                                     // cap faces +Y → project onto its base plane
          vec3 hx = hex(uv);
          float edge = smoothstep(.06, .0, hx.x);
          float d = length(vP.xz);                                  // distance from the palm (cap centre)
          float rim = smoothstep(.62, .82, d);                      // energy flowing around the boundary
          float flow = smoothstep(.85, 1., sin(atan(vP.z, vP.x)*6. - uTime*3.)) * rim;
          float lines = smoothstep(.96, 1., sin(d*30. - uTime*4.));
          float rip = 0.;
          for (int i = 0; i < 3; i++) { float age = uTime - uR[i]; rip += smoothstep(.08, 0., abs(d - age*.9)) * exp(-age*2.2); }
          float cell = .5 + .5*sin(hx.y*1.7 + hx.z*2.3 + uTime*2.);
          float reveal = smoothstep(uAmt*1.05, uAmt*1.05 - .15, d);   // expands outward from the palm
          float fres = pow(1. - abs(dot(vN, vV)), 2.);
          vec3 col = mix(mix(vec3(.05,.35,1.), vec3(.55,.25,1.), clamp(d, 0., 1.)), vec3(.8,.9,1.), edge*.7) + vec3(.9,.3,.8)*rip*.6;
          float a = (.035 + edge*(.42 + cell*.3) + lines*.08 + rip*.8 + flow*.75 + rim*.2 + fres*.15) * reveal;
          gl_FragColor = vec4(col*(.85 + rip), a * uGlow); }`,
    }));
    this.cap.rotation.x = Math.PI / 2;                               // dome bulges toward the camera
    this.rings = [0.98, 1.08, 1.2].map((r, i) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.012 + i * 0.006, 160), dashedRingMaterial(["#7fe9ff", "#b07cff", "#ff5ad8"][i], { seg: [24, 6, 3][i], duty: [0.4, 0.55, 0.7][i], opacity: 0.8 }));
      return m;
    });
    this.group.add(this.cap, ...this.rings);
  }
  set(on, localPos, palmSize) {
    if (on && !this.on) { this.ripple(); }
    this.on = on;
    if (localPos) { this.target.copy(localPos); this.size = clamp(palmSize * 0.85, 0.5, 1.7); }
  }
  ripple() { this.ripples[this.ri] = this.t; this.ri = (this.ri + 1) % 3; }
  update(dt) {
    this.t += dt;
    const want = this.on && Anim.enabled ? 1 : 0;
    this.amount = damp(this.amount, want, want ? 4 : 6, dt);
    if (this.amount < 0.01 && !this.on) { this.group.visible = false; return; }
    this.group.visible = true;
    if (this.amount < 0.05) this.pos.copy(this.target);
    this.pos.lerp(this.target, 1 - Math.exp(-dt * 14));
    this.group.position.copy(this.pos); this.group.position.z += 0.1;
    const s = this.size * (0.3 + 0.7 * ease.outBack(clamp(this.amount)));
    this.group.scale.setScalar(s);
    if (this.on && this.t > this.nextRipple) { this.ripple(); this.nextRipple = this.t + (Anim.reduced ? 2.4 : 1.1); }
    this.uni.uTime.value = this.t; this.uni.uAmt.value = this.amount; this.uni.uR.value = this.ripples; this.uni.uGlow.value = this.amount * Anim.glow;
    this.rings.forEach((r, i) => { r.material.uniforms.uSpin.value += dt * (i % 2 ? -0.25 : 0.35) * Anim.speed; r.material.uniforms.uOp.value = this.amount * 0.75 * Anim.glow; });
  }
}
