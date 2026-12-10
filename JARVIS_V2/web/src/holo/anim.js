// AnimationController — one place for global animation settings, springs and tweens.
// Every effect reads Anim.* instead of hard-coding speed / glow / reduced-motion.

export const Anim = {
  enabled: true,      // master animation toggle
  speed: 1,           // user "animation speed"
  glow: 1,            // user "glow intensity"
  density: 1,         // user "particle density" × quality particle budget
  reduced: false,     // reduced-motion mode (also honours prefers-reduced-motion)
  quality: "high",    // resolved level: high | medium | low
};

try {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (mq.matches) Anim.reduced = true;
} catch { /* ignore */ }

export const ease = {
  linear: t => t,
  outCubic: t => 1 - Math.pow(1 - t, 3),
  inCubic: t => t * t * t,
  inOutCubic: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outBack: t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  outExpo: t => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
};

// critically-damped spring (smooth follow with no overshoot unless `zeta` < 1)
export class Spring {
  constructor(value = 0, stiffness = 140, zeta = 1) { this.value = value; this.target = value; this.vel = 0; this.k = stiffness; this.zeta = zeta; }
  update(dt) {
    const k = this.k, c = 2 * Math.sqrt(k) * this.zeta;
    const steps = Math.max(1, Math.ceil(dt / 0.008)), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const a = -k * (this.value - this.target) - c * this.vel;
      this.vel += a * h; this.value += this.vel * h;
    }
    return this.value;
  }
  snap(v) { this.value = this.target = v; this.vel = 0; }
}

export class Spring3 {
  constructor(stiffness = 140, zeta = 1) { this.x = new Spring(0, stiffness, zeta); this.y = new Spring(0, stiffness, zeta); this.z = new Spring(0, stiffness, zeta); this.init = false; }
  setTarget(v) { if (!this.init) { this.snap(v); return; } this.x.target = v.x; this.y.target = v.y; this.z.target = v.z; }
  snap(v) { this.x.snap(v.x); this.y.snap(v.y); this.z.snap(v.z); this.init = true; }
  update(dt, out) { out.set(this.x.update(dt), this.y.update(dt), this.z.update(dt)); return out; }
}

// lightweight tween manager — no allocations per frame once tweens exist
export class Tweens {
  constructor() { this.list = []; }
  add({ dur = 1, delay = 0, ease: e = ease.outCubic, onUpdate, onDone }) {
    const tw = { t: -delay, dur: Math.max(1e-3, dur), e, onUpdate, onDone, dead: false };
    this.list.push(tw);
    return tw;
  }
  update(dt) {
    for (const tw of this.list) {
      if (tw.dead) continue;
      tw.t += dt;
      if (tw.t < 0) continue;
      const p = Math.min(1, tw.t / tw.dur);
      if (tw.onUpdate) tw.onUpdate(tw.e(p), p);
      if (p >= 1) { tw.dead = true; if (tw.onDone) tw.onDone(); }
    }
    if (this.list.length > 32) this.list = this.list.filter(t => !t.dead);
  }
}

// effective dt for visual effects: user speed, reduced motion, master switch
export function fxDt(dt) {
  if (!Anim.enabled) return 0;
  return dt * Anim.speed * (Anim.reduced ? 0.55 : 1);
}
