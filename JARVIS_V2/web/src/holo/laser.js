// LaserPointer — screen-space pointer driven by the index fingertip.
// Hovering an element marked [data-holo-target] (portal menu, module cards, object tray) fills a
// dwell ring; when full the element is clicked. It can't reach anything else — no OS actions.
import * as THREE from "three";
import { clamp, damp } from "./util.js";
import { Anim } from "./anim.js";

const DWELL = 0.9;

export class LaserPointer {
  constructor(sys, parent) {
    this.sys = sys;
    this.el = document.createElement("div"); this.el.id = "laser";
    this.el.innerHTML = `<svg viewBox="0 0 40 40"><circle class="lz-dwell" cx="20" cy="20" r="16"/></svg><i></i>`;
    document.body.appendChild(this.el);
    this.on = false; this.x = 0; this.y = 0; this.vis = 0; this.target = null; this.dwell = 0;
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    this.beam = new THREE.Line(g, new THREE.LineBasicMaterial({ color: "#ff4fd8", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.beam.frustumCulled = false; parent.add(this.beam);
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3();
  }
  set(laser) {
    this.on = !!laser;
    if (laser) {
      this.x = this.vis < 0.05 ? laser.x : this.x + (laser.x - this.x) * 0.55;
      this.y = this.vis < 0.05 ? laser.y : this.y + (laser.y - this.y) * 0.55;
      this.track = laser.track;
    }
  }
  update(dt, space) {
    this.vis = damp(this.vis, this.on ? 1 : 0, 14, dt);
    this.el.style.opacity = this.vis.toFixed(3);
    this.el.style.transform = `translate(${this.x}px, ${this.y}px)`;
    // beam from index knuckle through the fingertip
    if (this.on && this.track) {
      const L = this.track.lm;
      space.toLocal(L[5].x, L[5].y, L[5].z, this._a); space.toLocal(L[8].x, L[8].y, L[8].z, this._b);
      const p = this.beam.geometry.attributes.position.array;
      p.set([this._a.x, this._a.y, this._a.z, this._b.x, this._b.y, this._b.z]);
      this.beam.geometry.attributes.position.needsUpdate = true;
    }
    this.beam.material.opacity = this.vis * 0.9 * Anim.glow;
    if (!this.on) { this._clear(); return; }
    // dwell selection on whitelisted DOM targets
    this.el.style.visibility = "hidden";
    const hit = document.elementFromPoint(this.x, this.y);
    this.el.style.visibility = "";
    const t = hit ? hit.closest("[data-holo-target]") : null;
    if (t !== this.target) { this._clear(); this.target = t; if (t) t.classList.add("laser-hover"); }
    this.sys.objects.hover(this.x, this.y);
    if (t) {
      this.dwell += dt;
      this.el.style.setProperty("--dwell", clamp(this.dwell / DWELL).toFixed(3));
      if (this.dwell >= DWELL) { t.click(); this.sys.emit("laser_click", { label: (t.textContent || "").trim().slice(0, 40) }); this._clear(); this.cool = 0.8; }
    }
  }
  _clear() {
    if (this.target) this.target.classList.remove("laser-hover");
    this.target = null; this.dwell = 0; this.el.style.setProperty("--dwell", "0");
  }
}
