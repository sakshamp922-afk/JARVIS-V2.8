// HoloSystem — owns every holographic effect, feeds them from hand tracking, applies settings,
// exposes keyboard/mouse alternatives, and isolates failures so one broken effect can't take
// down the dashboard.
import * as THREE from "three";
import { Anim, Tweens } from "./anim.js";
import { HandSpace, HandTracker } from "./hands.js";
import { GestureManager } from "./gestures.js";
import { PlasmaOrb } from "./plasmaOrb.js";
import { RepulsorBlast, EnergyShield } from "./repulsor.js";
import { HolographicPanel } from "./holoPanel.js";
import { HandWireframe } from "./wireframe.js";
import { EnergyPortal, MODULES } from "./portal.js";
import { Materializer } from "./materializer.js";
import { HoloObjects } from "./objects.js";
import { LaserPointer } from "./laser.js";

export const HOLO_DEFAULTS = {
  enabled: true, orb: true, shield: true, blast: true, panel: true, wireframe: true, portal: true, objects: true, laser: true,
  particle_density: 1, glow: 1, speed: 1, quality: "ultra", auto_protect: false, sensitivity: 0.5, reduced_motion: false, blast_cooldown: 1.6, panel_offset: 1,
  avatar: true, ar_mirror: true, wake_hologram: true,
};

export class HoloSystem {
  constructor(core) {
    this.core = core;
    this.settings = { ...HOLO_DEFAULTS };
    this.listeners = {};
    this.tweens = new Tweens();
    this.failed = new Set();
    this.airMouse = false;
    this.lastHandsAt = -1; this.now = 0;
    this.mouse = { orb: false, down: false, x: innerWidth / 2, y: innerHeight / 2, shield: false, panel: false };
    this.status = { tracking: "camera off", gesture: "IDLE", active: [] };

    core.scene.add(core.camera);                               // so camera-attached hand space renders
    this.space = new HandSpace(core.camera, 6);
    this.tracker = new HandTracker();
    this.gestures = new GestureManager(this);
    this.mat = new Materializer();
    this.orbs = [new PlasmaOrb(this.space.group), new PlasmaOrb(this.space.group)];
    this.shield = new EnergyShield(this.space.group);
    this.blasts = [0, 1].map(() => new RepulsorBlast(core.scene, core.camera, {
      onImpact: () => core.impact?.(),
      onFlash: (p) => this.emit("flash", p),
    }));
    this.panel = new HolographicPanel(this.space.group);
    this.wire = new HandWireframe(this.space.group);
    this.portal = new EnergyPortal(this.space.group, this);
    this.objects = new HoloObjects(core.scene, core.camera, this);
    this.laser = new LaserPointer(this, this.space.group);
    this.space.resize();
    window.addEventListener("resize", () => this.space.resize());

    this.on("blast", ({ track, screen }) => this.fireBlast(track, screen));
    this.on("portal", () => this.portal.openPortal());
    core.systems.push(this);
  }

  // ── events ─────────────────────────────────────────────────────────────
  on(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, data = {}) { for (const fn of this.listeners[name] || []) { try { fn(data); } catch (e) { console.error(`holo event ${name}`, e); } } }

  // ── settings ───────────────────────────────────────────────────────────
  applySettings(h = {}) {
    this.settings = { ...HOLO_DEFAULTS, ...h };
    const s = this.settings;
    Anim.enabled = !!s.enabled;
    Anim.speed = Number(s.speed) || 1; Anim.glow = Number(s.glow) || 1; Anim.density = Number(s.particle_density) || 1;
    Anim.reduced = !!s.reduced_motion || matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;
    this.panel.offset = Number(s.panel_offset) || 1;
    this.wire.enabled = !!s.wireframe;
    if (this.core.avatar) this.core.avatar.enabled = s.avatar !== false && !!s.enabled;
    if (this.core.quality) this.core.quality.protect = !!s.auto_protect;
    this.core.quality?.setMode(s.quality || "ultra");
    if (!s.enabled) { this.portal.close(); this.mouse.orb = this.mouse.shield = this.mouse.panel = false; }
  }
  effectOn(key) { return this.settings.enabled && this.settings[key]; }

  // ── input ──────────────────────────────────────────────────────────────
  setHands(d) {
    const t = performance.now() / 1000, dt = this.lastHandsAt < 0 ? 1 / 30 : Math.min(0.2, t - this.lastHandsAt);
    this.lastHandsAt = t;
    this.airMouse = !!(d && d.air);
    const hands = d && d.present ? (d.hands && d.hands.length ? d.hands : d.lm ? [{ lm: d.lm, pose: d.pose, pinchRatio: d.pinchRatio, side: "Unknown", score: 1 }] : []) : [];
    this.tracker.update(hands, dt);
    this.frame = this.gestures.update(this.tracker.tracks, dt);
  }
  setAppContext(ctx) { this.panel.setContext(ctx); }

  // ── actions (gesture, keyboard, mouse, voice alike) ────────────────────
  fireBlast(track, screen) {
    if (!this.effectOn("blast")) return;
    const b = this.blasts.find(x => !x.busy) || this.blasts[0];
    const from = new THREE.Vector3(), scr = screen || (track ? this.space.toScreen(track.palm.x, track.palm.y) : { x: this.mouse.x, y: this.mouse.y });
    if (track) this.space.toLocal(track.palm.x, track.palm.y, 0, from); else this.space.screenToLocal(scr.x, scr.y, from);
    from.z += 0.3;
    this.space.group.localToWorld(from);
    b.fire(from, new THREE.Vector3(0, 0, 0), scr);
    this.emit("blast_fired", {});
  }
  toggleMouseOrb() { this.mouse.orb = !this.mouse.orb; this.emit("fx", { orb: this.mouse.orb }); }
  toggleMouseShield() { this.mouse.shield = !this.mouse.shield; if (this.mouse.shield) this.shield.ripple(); this.emit("shield", { on: this.mouse.shield }); }
  toggleMousePanel() { this.mouse.panel = !this.mouse.panel; this.emit("panel", { on: this.mouse.panel }); }
  togglePortal() { if (this.effectOn("portal")) this.portal.toggle(); }
  // spec: "kind" | "kind|Label" | "auto|subject words" | "kind|Label|colour" — passed through
  // to HoloObjects.spawn, which parses all three segments (kind automap, label, tint).
  spawn(spec) { if (this.effectOn("objects")) return this.objects.spawn(spec); }
  removeSelected() { this.objects.remove(this.objects.selected); }

  // ── per-render-frame update (called by CoreScene) ──────────────────────
  update(dt, t, pix) {
    this.now = t;
    this.tweens.update(dt);
    // no hand frames for a while (camera off) → let tracks fade out smoothly
    if (performance.now() / 1000 - this.lastHandsAt > 0.6) { const d = Math.min(dt, 0.1); this.tracker.update([], d); this.frame = this.gestures.update(this.tracker.tracks, d); }
    const F = this.frame || { orb: [], hands: [] }, S = this.space, fxdt = Anim.enabled ? dt * Anim.speed : dt;
    const tmp = new THREE.Vector3();

    this.safe("orb", () => {
      const used = new Set();
      if (this.effectOn("orb")) {
        for (const o of F.orb) {
          const tr = o.track, orb = this.orbs[tr.id]; used.add(orb);
          const L = tr.lm, cx = (tr.palm.x * 2 + L[9].x) / 3, cy = (tr.palm.y * 2 + L[9].y) / 3;   // just above the palm centre
          S.toLocal(cx, cy, 0, tmp); tmp.z += 0.35;
          const size = S.s * tr.size, inten = 0.55 + Math.min(1, tr.speed * 0.8) * 0.5 + tr.confidence * 0.3;
          orb.follow(tmp, size, o.compress, o.charge, inten, tr.roll, tr.spread);
        }
        if (this.mouse.orb) { const orb = this.orbs[1]; used.add(orb); S.screenToLocal(this.mouse.x, this.mouse.y, tmp); orb.follow(tmp, 1.1, this.mouse.down ? 1 : 0, 0, 0.9); }
      }
      for (const orb of this.orbs) { if (!used.has(orb)) orb.release(); orb.update(fxdt, pix); }
    });

    this.safe("shield", () => {
      const on = this.effectOn("shield") && (!!F.shield || this.mouse.shield);
      if (F.shield) { const tr = F.shield.track; S.toLocal(tr.palm.x, tr.palm.y, 0, tmp); this.shield.set(on, tmp, S.s * tr.size); }
      else if (this.mouse.shield) { S.screenToLocal(this.mouse.x, this.mouse.y, tmp); this.shield.set(on, tmp, 1.2); }
      else this.shield.set(false);
      this.shield.update(fxdt);
    });

    this.safe("panel", () => {
      const on = this.effectOn("panel") && (!!F.panel || this.mouse.panel);
      if (F.panel) { const tr = F.panel.track; S.toLocal(tr.palm.x, tr.palm.y, 0, tmp); this.panel.set(on, tmp, S.s * tr.size, tr.confidence); }
      else if (this.mouse.panel) { S.screenToLocal(this.mouse.x, this.mouse.y + 60, tmp); this.panel.set(on, tmp, 1.1, 1); }
      else this.panel.set(false);
      this.panel.update(fxdt);
    });

    this.safe("blast", () => { for (const b of this.blasts) b.update(fxdt); });
    this.safe("wireframe", () => this.wire.update(dt, this.tracker.tracks, S, pix, this.core.quality?.params.trails !== false, tr => this._handColor(tr)));
    this.safe("laser", () => { this.laser.set(this.effectOn("laser") ? F.laser : null); this.laser.update(dt, S); });
    this.safe("portal", () => this.portal.update(fxdt, S, pix));
    this.safe("objects", () => {
      // the wake hologram steps aside (smaller, further left) while the speaking face is up;
      // grabbing it once makes it yours — it then stays until you remove it
      const av = this.core.avatar ? this.core.avatar.vis : 0, g = this.gestures.grab;
      for (const o of this.objects.items) {
        const ud = o.userData; if (!ud.wake) continue;
        if ((g && g.obj === o) || this.objects.drag?.obj === o) { ud.wake = false; continue; }
        if (!ud.home) ud.home = { x: o.position.x, y: o.position.y, s: o.scale.x };
        ud.aside = (ud.aside || 0) + ((av > 0.2 ? 1 : 0) - (ud.aside || 0)) * Math.min(1, dt * 3);
        o.position.x = ud.home.x - 0.55 * ud.aside; o.position.y = ud.home.y - 0.3 * ud.aside;
        o.scale.setScalar(ud.home.s * (1 - 0.3 * ud.aside));
      }
      this.objects.update(dt);
    });
    this.safe("materializer", () => this.mat.update(fxdt || dt));

    // status for the HUD
    const present = this.tracker.tracks.filter(t => t.present);
    const active = [];
    if (this.orbs.some(o => o.vis > 0.1)) active.push("plasma orb");
    if (this.shield.amount > 0.1) active.push("shield");
    if (this.panel.amount > 0.1) active.push("control panel");
    if (this.blasts.some(b => b.busy)) active.push("repulsor blast");
    if (this.portal.amount > 0.1) active.push("portal");
    if (this.laser.vis > 0.1) active.push("laser");
    if (this.gestures.grab) active.push("grab");
    this.core.fxFocus = Math.min(1, Math.max(...this.orbs.map(o => o.vis), this.shield.amount, this.panel.amount, this.portal.amount));
    this.status = { hands: present.length, gesture: this.gestures.state, active,
      handInfo: present.map(t => ({ side: t.side, pose: t.pose, conf: Math.round(t.confidence * 100) })) };
  }

  _handColor(tr) {
    if (!tr) return new THREE.Color("#7ff3ff");
    if (this.gestures.grab && this.gestures.grab.track === tr) return new THREE.Color("#ffd27a");
    if (tr.pinch) return new THREE.Color("#ffffff");
    if (this.airMouse) return new THREE.Color("#b98cff");
    return new THREE.Color("#7ff3ff");
  }

  safe(name, fn) {
    if (this.failed.has(name)) return;
    try { fn(); } catch (e) {
      this.failed.add(name);
      console.error(`[holo] effect "${name}" failed and was disabled:`, e);
      this.emit("effect_error", { name, error: String(e && e.message || e) });
    }
  }
}

export { MODULES };
