// HandTracking — turns raw MediaPipe landmarks (normalised, mirrored webcam frame) into
// smoothed, feature-rich hand tracks positioned in a camera-attached "hand space", so a
// 3D effect drawn at a landmark appears exactly where that landmark is on screen.
import * as THREE from "three";
import { clamp, damp } from "./util.js";

const VIDEO_ASPECT = 4 / 3;

export class HandSpace {
  constructor(camera, distance = 6) {
    this.camera = camera; this.D = distance;
    this.group = new THREE.Group();
    this.group.name = "handSpace";
    camera.add(this.group);
    this.w = 1; this.h = 1; this.s = 1;   // visible plane size at distance D, and video→plane scale
    this.sw = innerWidth; this.sh = innerHeight;
  }
  resize() {
    const cam = this.camera;
    this.h = 2 * this.D * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    this.w = this.h * cam.aspect;
    this.s = Math.max(this.w, this.h * VIDEO_ASPECT);          // "cover" fit of the 4:3 video
    this.sw = innerWidth; this.sh = innerHeight;
  }
  // normalised video coords → hand-space position (camera local)
  toLocal(nx, ny, nz = 0, out = new THREE.Vector3()) {
    return out.set((nx - 0.5) * this.s, -(ny - 0.5) * this.s / VIDEO_ASPECT, -this.D - nz * this.s * 0.6);
  }
  // normalised video coords → screen pixels
  toScreen(nx, ny) {
    const pxPerUnit = this.sw / this.w;
    return { x: this.sw / 2 + (nx - 0.5) * this.s * pxPerUnit, y: this.sh / 2 + (ny - 0.5) * this.s / VIDEO_ASPECT * pxPerUnit };
  }
  // screen pixels → hand-space position (for mouse/keyboard fallbacks)
  screenToLocal(x, y, out = new THREE.Vector3()) {
    const u = this.w / this.sw;
    return out.set((x - this.sw / 2) * u, -(y - this.sh / 2) * u, -this.D);
  }
  unitsToNorm(u) { return u / this.s; }
}

// One tracked hand with temporal smoothing and derived features
export class HandTrack {
  constructor(id) {
    this.id = id; this.side = "Unknown";
    this.lm = Array.from({ length: 21 }, () => new THREE.Vector3());   // smoothed, normalised (x,y,z)
    this.raw = Array.from({ length: 21 }, () => new THREE.Vector3());
    this.present = false; this.age = 0; this.lostFor = 0; this.seen = 0;
    this.score = 0; this.pose = "none"; this.poseFrames = 0; this.prevPose = "none";
    this.pinchRatio = 1; this.pinch = false;
    this.palm = new THREE.Vector2(); this.palmPrev = new THREE.Vector2(); this.vel = new THREE.Vector2();
    this.size = 0.15; this.sizeHist = [];       // [t, size] for push detection
    this.normal = new THREE.Vector3(0, 0, 1); this.facing = 0; this.upness = 0; this.roll = 0; this.rollPrev = 0;
    this.openness = 0; this.confidence = 0; this.speed = 0;
    this.tipHist = [];                          // index-tip path (screen px) for circle detection
  }
  ingest(h, dt, t) {
    const first = !this.present || this.lostFor > 0.4;
    this.present = true; this.lostFor = 0; this.seen++;
    this.side = h.side || this.side; this.score = h.score ?? 1;
    this.pinchRatio = h.pinchRatio ?? this.pinchRatio;
    if (h.pose === this.pose) this.poseFrames++; else { this.prevPose = this.pose; this.pose = h.pose; this.poseFrames = 1; }
    // jitter-adaptive smoothing: strong when still, light when moving fast
    for (let i = 0; i < 21; i++) {
      const p = h.lm[i]; this.raw[i].set(p[0], p[1], p[2] || 0);
    }
    const moveK = first ? 1 : clamp(this.raw[9].distanceTo(this.lm[9]) * 40, 0.25, 1);
    const k = first ? 1 : 1 - Math.exp(-dt * (14 + 40 * moveK));
    for (let i = 0; i < 21; i++) this.lm[i].lerp(this.raw[i], k);

    // palm centre & motion
    const L = this.lm;
    this.palmPrev.copy(this.palm);
    this.palm.set((L[0].x + L[5].x + L[9].x + L[13].x + L[17].x) / 5, (L[0].y + L[5].y + L[9].y + L[13].y + L[17].y) / 5);
    if (!first && dt > 0) {
      const v = this.palm.clone().sub(this.palmPrev).divideScalar(dt);
      this.vel.lerp(v, 0.35); this.speed = this.vel.length();
    } else { this.vel.set(0, 0); this.speed = 0; }

    // apparent palm size (grows when the hand moves toward the camera)
    this.size = Math.hypot(L[0].x - L[9].x, L[0].y - L[9].y) * 0.6 + Math.hypot(L[5].x - L[17].x, L[5].y - L[17].y) * 0.4;
    this.sizeHist.push([t, this.size]);
    while (this.sizeHist.length && t - this.sizeHist[0][0] > 0.6) this.sizeHist.shift();

    // palm orientation from the palm plane (wrist, index MCP, pinky MCP)
    const a = L[5].clone().sub(L[0]), b = L[17].clone().sub(L[0]);
    a.y *= 0.75; b.y *= 0.75;                           // undo 4:3 aspect so x/y share units
    const n = a.cross(b); if (n.lengthSq() > 1e-9) n.normalize();
    this.normal.lerp(n, first ? 1 : 0.3).normalize();
    this.facing = Math.abs(this.normal.z);              // 1 → palm faces the camera
    this.upness = Math.abs(this.normal.y);              // 1 → palm faces up/down
    // wrist roll: angle of the knuckle line, unwrapped so rotation is continuous
    let r = Math.atan2(L[17].y - L[5].y, L[17].x - L[5].x);
    while (r - this.roll > Math.PI) r -= 2 * Math.PI;
    while (r - this.roll < -Math.PI) r += 2 * Math.PI;
    this.rollPrev = this.roll; this.roll = first ? r : this.roll + (r - this.roll) * 0.5;

    // finger spread: mean fingertip distance from the palm, relative to hand size (≈0 fist … 1 wide open)
    let sp = 0; for (const ti of [4, 8, 12, 16, 20]) sp += Math.hypot(L[ti].x - this.palm.x, (L[ti].y - this.palm.y) * 0.75);
    const rawSpread = sp / 5 / Math.max(1e-4, this.size);
    this.spread = first ? clamp((rawSpread - 0.3) / 0.7) : damp(this.spread ?? 0, clamp((rawSpread - 0.3) / 0.7), 10, dt);
    const open = this.pose === "open_palm" || this.pose === "four" ? 1 : 0;
    this.openness = damp(this.openness, open, 10, dt);
    // pinch with hysteresis. A closed FIST also brings the thumb tip next to the curled index finger
    // (pinch ratio ≈ 0.19) — that used to grab holograms by accident (v2.4 fix): a real pinch keeps the
    // index fingertip out in front of the palm, a fist tucks it in.
    this.indexOut = Math.hypot(L[8].x - this.palm.x, (L[8].y - this.palm.y) * 0.75) / Math.max(1e-4, this.size);
    const fistLike = this.pose === "fist" || this.indexOut < 0.42;
    if (!this.pinch && this.pinchRatio < 0.24 && this.indexOut > 0.52 && this.pose !== "fist") this.pinch = true;
    else if (this.pinch && (this.pinchRatio > 0.36 || fistLike)) this.pinch = false;
    // confidence: detector score × stability (low right after appearing or when jittering hard)
    const stable = clamp(this.seen / 8) * clamp(1.4 - this.speed * 0.8, 0.3, 1);
    this.confidence = damp(this.confidence, clamp(this.score) * stable, 6, dt);
    this.age += dt;
  }
  lose(dt) {
    this.lostFor += dt;
    if (this.lostFor > 0.25) { this.present = false; this.seen = 0; this.pinch = false; this.tipHist.length = 0; }
    this.confidence = damp(this.confidence, 0, 6, dt);
    this.openness = damp(this.openness, 0, 4, dt);
  }
  // relative growth of apparent size over the last `window` seconds
  growth(window = 0.25) {
    const h = this.sizeHist; if (h.length < 3) return 1;
    const tNow = h[h.length - 1][0];
    let j = h.length - 1; while (j > 0 && tNow - h[j - 1][0] <= window) j--;
    return h[h.length - 1][1] / Math.max(1e-4, h[j][1]);
  }
  get pinchPoint() { return { x: (this.lm[4].x + this.lm[8].x) / 2, y: (this.lm[4].y + this.lm[8].y) / 2, z: (this.lm[4].z + this.lm[8].z) / 2 }; }
}

// Associates incoming hand detections with persistent tracks (by side, then by distance)
export class HandTracker {
  constructor() { this.tracks = [new HandTrack(0), new HandTrack(1)]; this.t = 0; }
  update(hands, dt) {
    this.t += dt;
    const used = new Set();
    for (const h of hands || []) {
      if (!h || !h.lm || h.lm.length < 21) continue;
      let best = null, bestD = 1e9;
      for (const tr of this.tracks) {
        if (used.has(tr)) continue;
        const px = (h.lm[0][0] + h.lm[9][0]) / 2, py = (h.lm[0][1] + h.lm[9][1]) / 2;
        let d = tr.present ? Math.hypot(tr.palm.x - px, tr.palm.y - py) : 5;
        if (tr.present && h.side && h.side !== "Unknown" && tr.side === h.side) d -= 0.5;
        if (d < bestD) { bestD = d; best = tr; }
      }
      if (best) { used.add(best); best.ingest(h, dt, this.t); }
    }
    for (const tr of this.tracks) if (!used.has(tr)) tr.lose(dt);
    return this.tracks;
  }
  get present() { return this.tracks.filter(t => t.present); }
}
