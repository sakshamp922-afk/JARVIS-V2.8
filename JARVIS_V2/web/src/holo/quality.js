// QualityManager — picks a graphics level and, in "auto", adapts it to the measured frame rate.
//
// v2.3 (smoothness fixes):
//  • starts from the level that last ran smoothly on THIS PC (remembered), not from "high"
//  • steps DOWN after ~3 s of dropped frames, steps UP only after 30 s of perfectly smooth frames,
//    at most once per session, and never back to a level that already stuttered (the old
//    high↔medium ping-pong every ~15 s caused the periodic hitches)
//  • never measures while in standby / hidden / right after a change, ignores one-off stalls
//  • a GPU reset (WebGL context lost) drops one level and lowers the remembered ceiling
import { Anim } from "./anim.js";

export const LEVELS = {
  // v2.5: "high" keeps the full look (all particles, glow, trails) but computes the glow at half size
  // (it is a blur — it looks the same) and skips the live blur behind the panels → much cheaper to draw.
  // "ultra" is the old high: sharper rendering, full-size glow, live glass, and no 60 fps limit.
  ultra:   { pixelRatio: 1.75, bloom: true,  bloomScale: 1.0,  particles: 1.0,  trails: true,  fpsCap: 0,  glass: true },   // = the v2.2 look
  high:    { pixelRatio: 1.0,  bloom: true,  bloomScale: 0.5,  particles: 1.0,  trails: true,  fpsCap: 60, glass: false },
  medium:  { pixelRatio: 0.9,  bloom: true,  bloomScale: 0.5,  particles: 0.6,  trails: true,  fpsCap: 60, glass: false },
  low:     { pixelRatio: 0.85, bloom: false, bloomScale: 0.5,  particles: 0.35, trails: false, fpsCap: 60, glass: false },
  minimal: { pixelRatio: 0.7,  bloom: false, bloomScale: 0.5,  particles: 0.2,  trails: false, fpsCap: 30, glass: false },
};
export const ORDER = ["minimal", "low", "medium", "high", "ultra"];
const AUTO_TOP = "high";                      // auto never picks ultra by itself — choose it in HOLO FX
const KEY = "jarvis.gfx.v2";
const CEILING_DAYS = 3;

function load() { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } }
function save(o) { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* storage unavailable */ } }

export class QualityManager {
  constructor(apply, { software = false, integrated = false, forceLevel = null, initialMode = "auto" } = {}) {
    this.apply = apply;          // callback(levelName, levelParams)
    this.mode = null; this.level = null;
    this.fps = 60; this.frames = 0; this.acc = 0; this.lowFor = 0; this.goodFor = 0; this.settle = 0;
    this.paused = false; this.upgraded = false;
    this.caps = {};              // temporary limits that apply in EVERY mode: {gpu|memory|fps: level}
    this.want = null;            // level the mode/auto logic asked for (before caps)
    this.onNotice = null;        // callback(text) — shown in the Activity Log
    this.protect = false;        // v2.6: only lower a CHOSEN level by itself when the user allows it (HOLO FX)
    this.mem = load();
    if (this.mem.ceilingAt && Date.now() - this.mem.ceilingAt > CEILING_DAYS * 864e5) { delete this.mem.ceiling; delete this.mem.ceilingAt; }
    this.hw = software ? "software" : integrated ? "integrated" : "dedicated";
    if (software) { this.mem.ceiling = "minimal"; }                  // no graphics card in use: keep it light
    this.startLevel = forceLevel || this.mem.level || (software ? "minimal" : "medium");
    this.setMode(initialMode);
  }

  setMode(mode) {
    mode = ["auto", ...ORDER].includes(mode) ? mode : "auto";
    if (mode === this.mode) return;                                   // re-applying settings must not reset the level
    this.mode = mode;
    this._set(mode === "auto" ? this._clamp(this.level || this.startLevel) : mode);
  }
  _clamp(level) {
    const c = this.mem.ceiling;
    return c && ORDER.indexOf(level) > ORDER.indexOf(c) ? c : level;
  }
  _capped(level) {
    let out = level;
    for (const c of Object.values(this.caps)) if (c && ORDER.indexOf(out) > ORDER.indexOf(c)) out = c;
    return out;
  }
  _set(level) {
    if (!LEVELS[level]) return;
    this.want = level;
    level = this._capped(level);
    if (level === this.level) return;
    this.level = level; Anim.quality = level === "minimal" ? "low" : level;
    this.lowFor = this.goodFor = 0; this.frames = 0; this.acc = 0; this.settle = 2.0;
    try { this.apply(level, LEVELS[level]); } catch (e) { console.error("quality apply failed", e); }
  }
  _remember(patch) { Object.assign(this.mem, patch); save(this.mem); }

  get params() { return LEVELS[this.level]; }
  get ceiling() { return this.mem.ceiling || "high"; }

  pause(on) { if (this.paused !== !!on) { this.paused = !!on; this.frames = 0; this.acc = 0; this.settle = 1.0; } }

  // a temporary limit (null removes it) — e.g. "memory" while the PC's RAM is almost full
  setCap(reason, level) {
    if (level && !LEVELS[level]) return;
    if (level) this.caps[reason] = level; else delete this.caps[reason];
    this._set(this.want || this.level);
  }
  get capped() { return this.want && this._capped(this.want) !== this.want; }

  // drop one level right away (after a GPU reset) and remember it as the ceiling.
  // v2.4: also applies when a fixed level ("High") is chosen — a reset means it is too heavy right now.
  degrade() {
    const i = ORDER.indexOf(this.level), next = ORDER[Math.max(0, i - 1)];
    if (this.mode !== "auto" && !this.protect) return this.level;     // chosen level stays exactly as chosen
    this._remember({ ceiling: next, ceilingAt: Date.now(), level: next });
    if (this.mode === "auto") this._set(next); else if (this.protect) this.setCap("gpu", next);
    return next;
  }

  // call once per RENDERED frame with the real time since the previous rendered frame
  tick(dt) {
    if (this.paused || document.hidden) { this.frames = 0; this.acc = 0; return; }
    if (this.settle > 0) { this.settle -= dt; return; }               // ignore the hitch right after a change
    if (dt > 0.5) {                                                  // a one-off stall (window drag, busy PC) isn't
      this.longRun = (this.longRun || 0) + 1;                         // a frame-rate signal — but 3 slow frames in a
      if (this.longRun < 3) { this.frames = 0; this.acc = 0; return; } // row means the PC really is that slow
    } else this.longRun = 0;
    this.frames++; this.acc += dt;
    if (this.acc < 1.0) return;
    this.fps = this.frames / this.acc; this.frames = 0; this.acc = 0;
    if (this.mode !== "auto") {                                       // fixed level: protect smoothness once
      const fcap = LEVELS[this.level].fpsCap || 60, j = ORDER.indexOf(this.level);
      this.fixedLow = this.fps < fcap * 0.72 ? (this.fixedLow || 0) + 1 : 0;
      if (this.protect && this.fixedLow >= 8 && j > 0 && !this.caps.fps) {
        const down = ORDER[j - 1], was = this.level;
        this.setCap("fps", down);
        try { this.onNotice?.(`Graphics: "${was}" runs at only ${this.fps.toFixed(0)} fps on this PC — using "${down}" so it stays smooth. Choose Auto in HOLO FX to let JARVIS pick.`); } catch {}
      }
      return;
    }

    const cap = LEVELS[this.level].fpsCap || 60, i = ORDER.indexOf(this.level);
    const ok = this.fps >= cap * 0.9, bad = this.fps < cap * 0.72, awful = this.fps < cap * 0.45;
    if (awful) this.lowFor += 2; else if (bad) this.lowFor += 1; else this.lowFor = Math.max(0, this.lowFor - 1);
    this.goodFor = ok ? this.goodFor + 1 : 0;

    if (this.lowFor >= 3 && i > 0) {                                  // ~3 s of dropped frames → one step down
      const down = ORDER[i - 1];
      this._remember({ ceiling: down, ceilingAt: Date.now(), level: down });
      this._set(down);
    } else if (this.goodFor >= 30) {                                  // 30 s perfectly smooth
      this.goodFor = 0;
      if (this.mem.level !== this.level) this._remember({ level: this.level });
      const up = ORDER[i + 1];
      if (up && !this.upgraded && ORDER.indexOf(up) <= ORDER.indexOf(this.ceiling) && ORDER.indexOf(up) <= ORDER.indexOf(AUTO_TOP)) {
        this.upgraded = true;                                         // at most one step up per session
        this._set(up);
      }
    }
  }
}
