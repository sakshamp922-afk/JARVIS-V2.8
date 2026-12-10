// GestureManager — the holographic gesture state machine.
//
//   open palm (any)                    → plasma orb on that hand          (continuous)
//   fist (after an orb)                → orb compresses                   (continuous)
//   open palm facing up                → palm control PANEL               (hold ~0.4 s)
//   open palm pushed toward camera     → repulsor wave / BLAST            (motion, cooldown)
//   push, then keep the palm there     → repulsor SHIELD                  (hold ~0.45 s after the push)
//   index finger pointing              → screen-space LASER pointer       (continuous)
//   circle drawn with the laser        → energy PORTAL                    (motion, cooldown)
//   pinch                              → GRAB a hologram, move it, twist wrist to rotate
//   pinch with both hands              → SCALE the selected hologram
//   both palms open, held              → expand / restore the WORKSPACE   (hold, cooldown)
//   ✌ two-finger hold                  → switch panels (sent from the Python engine)
//
// Every trigger uses temporal smoothing, confidence thresholds, debouncing and cooldowns.
import { clamp, lerp } from "./util.js";

export class GestureManager {
  constructor(sys) {
    this.sys = sys;                 // HoloSystem (for settings + event emission)
    this.state = "IDLE";            // IDLE | TRACKING | ORB | SHIELD | PANEL | LASER | GRAB | PORTAL
    this.perHand = [0, 1].map(() => ({ shieldT: 0, panelT: 0, shieldOn: false, panelOn: false, offT: 0,
      laserOn: false, laserFrames: 0, lastBlast: -99, pushAt: -99, charge: 0 }));
    this.bothT = 0; this.lastWorkspace = -99; this.lastPortal = -99;
    this.grab = null;               // {track, obj, startRoll, ...}
    this.twoScale = null;
    this.t = 0;
  }

  get cfg() { return this.sys.settings; }
  get sens() { return clamp(this.cfg.sensitivity ?? 0.5); }

  update(tracks, dt) {
    this.t += dt;
    const S = this.sens, cfg = this.cfg, sys = this.sys;
    const present = tracks.filter(t => t.present && t.confidence > 0.35);
    const out = { hands: present, orb: [], shield: null, panel: null, laser: null, labels: [] };
    if (!present.length) { this.state = "IDLE"; this._endGrab(); this.bothT = 0; }

    const shieldHold = lerp(0.6, 0.3, S), panelHold = lerp(0.6, 0.3, S);
    const pushRatio = lerp(1.32, 1.14, S), stillSpeed = lerp(0.18, 0.32, S);

    for (const tr of tracks) {
      const P = this.perHand[tr.id];
      if (!tr.present || tr.confidence <= 0.35) {
        P.shieldT = P.panelT = 0; P.laserFrames = 0;
        if (P.shieldOn || P.panelOn) { P.offT += dt; if (P.offT > 0.35) { P.shieldOn = P.panelOn = false; } }
        P.laserOn = false; P.charge = Math.max(0, P.charge - dt * 3);
        continue;
      }
      const inWs = !!sys.workspace?.open;
      const open = tr.openness > 0.55 && !inWs, fist = tr.pose === "fist" && !inWs;
      const facingCam = tr.facing > 0.72, palmUp = tr.upness > 0.55 && tr.facing < 0.65;

      // ── orb: continuous ───────────────────────────────────────────────
      if (cfg.orb && (open || (fist && tr.prevPose === "open_palm") || (fist && P.orbRecent > 0))) {
        P.orbRecent = open ? 1.2 : (P.orbRecent || 0) - dt;
        out.orb.push({ track: tr, compress: fist ? 1 : 0, charge: P.charge });
      } else P.orbRecent = Math.max(0, (P.orbRecent || 0) - dt);

      // ── control panel: palm facing up ─────────────────────────────────
      if (cfg.panel && open && palmUp) P.panelT += dt; else P.panelT = Math.max(0, P.panelT - dt * 2);
      if (!P.panelOn && P.panelT >= panelHold) { P.panelOn = true; sys.emit("panel", { on: true }); }
      if (P.panelOn && !(open && tr.upness > 0.4)) { P.panelOn = false; sys.emit("panel", { on: false }); }
      if (P.panelOn && !out.panel) out.panel = { track: tr };

      // ── repulsor push: palm grows fast while staying roughly in place ─
      //    push → energy wave/blast; push and KEEP the palm there → shield
      const g = tr.growth(0.28);
      P.charge = clamp(P.charge + (open && g > 1.04 ? (g - 1) * dt * 18 : -dt * 2.5));
      const cooldown = cfg.blast_cooldown ?? 1.6;
      const pushed = open && g >= pushRatio && tr.speed < 1.4 && tr.confidence > 0.5;
      if (pushed) P.pushAt = this.t;
      if (cfg.blast && pushed && this.t - P.lastBlast > cooldown) {
        P.lastBlast = this.t; P.charge = 0;
        sys.emit("blast", { track: tr });
      }

      // ── shield: push the palm toward the camera, then hold it there ───
      //    (a plain open palm is the orb — the shield needs the push first)
      const armed = this.t - (P.pushAt ?? -99) < 1.6 || P.shieldT > 0.05;
      if (cfg.shield && open && facingCam && tr.speed < stillSpeed && !palmUp && armed) P.shieldT += dt; else P.shieldT = Math.max(0, P.shieldT - dt * 2);
      if (!P.shieldOn && P.shieldT >= shieldHold) { P.shieldOn = true; P.offT = 0; sys.emit("shield", { on: true }); }
      if (P.shieldOn) {
        if (!open) { P.offT += dt; if (P.offT > 0.35) { P.shieldOn = false; P.shieldT = 0; sys.emit("shield", { on: false }); } } else P.offT = 0;
      }
      if (P.shieldOn && !out.shield) out.shield = { track: tr, build: clamp(P.shieldT / shieldHold) };

      // ── laser pointer + circle → portal ───────────────────────────────
      const pointing = tr.pose === "point";
      P.laserFrames = pointing ? P.laserFrames + 1 : 0;
      P.laserOn = cfg.laser && P.laserFrames >= 3 && !tr.pinch;
      if (P.laserOn && !out.laser) {
        const tip = sys.space.toScreen(tr.lm[8].x, tr.lm[8].y);
        out.laser = { track: tr, x: tip.x, y: tip.y };
        tr.tipHist.push([this.t, tip.x, tip.y]);
        while (tr.tipHist.length && this.t - tr.tipHist[0][0] > 2.2) tr.tipHist.shift();
        if (cfg.portal && this.t - this.lastPortal > 2.5 && this._isCircle(tr.tipHist)) {
          this.lastPortal = this.t; tr.tipHist.length = 0;
          sys.emit("portal", { x: tip.x, y: tip.y });
        }
      } else if (!pointing) tr.tipHist.length = 0;

      out.labels.push(tr);
    }

    // ── both palms open & held → workspace ──────────────────────────────
    if (present.length === 2 && present.every(t => t.openness > 0.6 && t.speed < 0.45 && !t.pinch)) this.bothT += dt; else this.bothT = 0;
    if (this.bothT > lerp(1.2, 0.6, S) && this.t - this.lastWorkspace > 2.5) {
      this.lastWorkspace = this.t; this.bothT = 0;
      sys.emit("workspace", {});
    }

    // ── pinch grab / move / rotate / two-hand scale ─────────────────────
    if (cfg.objects && !sys.airMouse) this._grabLogic(present);
    else this._endGrab();

    this.state = this.grab ? "GRAB" : out.shield ? "SHIELD" : out.panel ? "PANEL" : out.laser ? "LASER"
               : out.orb.length ? "ORB" : present.length ? "TRACKING" : "IDLE";
    return out;
  }

  _grabLogic(present) {
    const sys = this.sys, objs = sys.objects;
    const pinching = present.filter(t => t.pinch);
    // two hands pinching → scale the grabbed (or last selected) object
    if (pinching.length === 2 && objs.selected) {
      const d = Math.hypot(pinching[0].palm.x - pinching[1].palm.x, pinching[0].palm.y - pinching[1].palm.y);
      if (!this.twoScale) this.twoScale = { d0: Math.max(0.05, d), s0: objs.selected.scale.x };
      objs.setScale(objs.selected, this.twoScale.s0 * (d / this.twoScale.d0));
      return;
    }
    this.twoScale = null;
    const tr = pinching[0];
    if (!tr) { this._endGrab(); return; }
    const pp = tr.pinchPoint, scr = sys.space.toScreen(pp.x, pp.y);
    if (!this.grab) {
      const obj = objs.pick(scr.x, scr.y);
      if (!obj) return;                         // pinching empty space does nothing
      this.grab = { track: tr, obj, lastRoll: tr.roll };
      objs.beginDrag(obj, scr.x, scr.y);
      sys.emit("grab", { name: obj.userData.label });
      return;
    }
    if (this.grab.track !== tr) { this._endGrab(); return; }
    const G = this.grab, obj = G.obj;
    G.size0 ??= tr.size; G.x0 ??= scr.x; G.y0 ??= scr.y; G.px ??= scr.x; G.py ??= scr.y;
    const dRoll = tr.roll - G.lastRoll; G.lastRoll = tr.roll;
    if (obj.userData.stage) {
      // workspace hologram: pinch-drag orbits it, pulling the hand back zooms in, pushing toward the camera zooms out
      objs.rotateXY(obj, (scr.x - G.px) * 0.008, (scr.y - G.py) * 0.008);
      G.scale0 ??= obj.scale.x;
      objs.setScale(obj, G.scale0 * Math.pow(G.size0 / Math.max(1e-3, tr.size), 1.4));
    } else {
      // free hologram: follows the pinch; pulling the hand back brings it closer
      if (objs.drag && objs.drag.obj === obj) {
        G.dist0 ??= objs.drag.dist;
        // never closer than where the hologram fills ~half the screen height (v2.4: pulled right up to the
        // camera it covered the whole view and the glow turned the screen white)
        const cam = sys.space?.camera, halfTan = Math.tan(((cam?.fov || 40) * Math.PI / 180) / 2);
        const near = Math.max(5.0, ((obj.userData.radius || 1) * (obj.scale?.x || 1)) / (0.5 * halfTan));
        objs.drag.dist = clamp(G.dist0 * Math.pow(tr.size / G.size0, 1.3), near, 16);
      }
      objs.dragTo(obj, scr.x, scr.y);
    }
    if (Math.abs(dRoll) < 0.5) objs.rotateBy(obj, -dRoll * 1.4);
    G.px = scr.x; G.py = scr.y;
  }

  _endGrab() {
    if (this.grab) { this.sys.objects.endDrag(this.grab.obj); this.sys.emit("release", {}); }
    this.grab = null; this.twoScale = null;
  }

  // test every recent sub-path (the user may hover or wander before drawing the circle)
  _isCircle(path) {
    if (path.length < 16) return false;
    const tEnd = path[path.length - 1][0];
    for (let i = 0; i <= path.length - 16; i += 3) {
      if (tEnd - path[i][0] < 0.45) break;                      // a circle drawn in < 0.45 s is a flick, not a gesture
      if (this._circleFit(path.slice(i))) return true;
    }
    return false;
  }

  // closed loop: enough points, sweeps ≥ ~300°, roughly constant radius, ends near the start
  _circleFit(path) {
    let cx = 0, cy = 0; for (const p of path) { cx += p[1]; cy += p[2]; } cx /= path.length; cy /= path.length;
    const rs = path.map(p => Math.hypot(p[1] - cx, p[2] - cy));
    const r = rs.reduce((a, b) => a + b, 0) / rs.length;
    if (r < 45) return false;
    const sd = Math.sqrt(rs.reduce((a, b) => a + (b - r) ** 2, 0) / rs.length);
    if (sd / r > lerp(0.28, 0.42, this.sens)) return false;
    let sweep = 0, prev = Math.atan2(path[0][2] - cy, path[0][1] - cx);
    for (let i = 1; i < path.length; i++) {
      const a = Math.atan2(path[i][2] - cy, path[i][1] - cx); let d = a - prev;
      if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
      sweep += d; prev = a;
    }
    const need = lerp(2 * Math.PI * 0.92, 2 * Math.PI * 0.78, this.sens);
    const end = Math.hypot(path[0][1] - path[path.length - 1][1], path[0][2] - path[path.length - 1][2]);
    return Math.abs(sweep) >= need && end < r * 0.9;
  }
}
