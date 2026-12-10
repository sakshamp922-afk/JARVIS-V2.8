// Shared helpers for the holographic system: math, GLSL noise, textures, disposal.
import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
export const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);

export const HAND_LINKS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
export const TIPS = [4, 8, 12, 16, 20];

// Ashima 3D simplex noise + fbm
export const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;vec4 j=p-49.*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));}
float fbm(vec3 p){ float a=.5, s=0.; for(int i=0;i<4;i++){ s+=a*snoise(p); p*=2.03; a*=.5; } return s; }
`;

let _glowTex = null;
export function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.2, "rgba(255,255,255,.55)");
  gr.addColorStop(0.5, "rgba(255,255,255,.12)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  _glowTex = new THREE.CanvasTexture(c);
  return _glowTex;
}

export function glowSprite(color, scale = 1, opacity = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
  s.scale.setScalar(scale);
  return s;
}

// text label sprite — redraws its canvas only when the text changes
export class TextSprite {
  constructor({ font = "600 26px Rajdhani, sans-serif", color = "#bdf6ff", width = 512, height = 64, scale = 1 } = {}) {
    this.canvas = document.createElement("canvas"); this.canvas.width = width; this.canvas.height = height;
    this.ctx = this.canvas.getContext("2d"); this.font = font; this.color = color; this.text = null;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, depthTest: false }));
    this.sprite.scale.set(scale * width / height, scale, 1);
  }
  set(text, color) {
    if (text === this.text && (!color || color === this.color)) return;
    this.text = text; if (color) this.color = color;
    const g = this.ctx, { width: w, height: h } = this.canvas;
    g.clearRect(0, 0, w, h); g.font = this.font; g.textAlign = "center"; g.textBaseline = "middle";
    g.shadowColor = this.color; g.shadowBlur = 10; g.fillStyle = this.color;
    g.fillText(text, w / 2, h / 2 + 1);
    this.tex.needsUpdate = true;
  }
  dispose() { this.tex.dispose(); this.sprite.material.dispose(); }
}

export function disposeObject(obj) {
  obj.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const k of Object.keys(m)) if (m[k] && m[k].isTexture && m[k] !== _glowTex) m[k].dispose();
      m.dispose();
    }
  });
  if (obj.parent) obj.parent.remove(obj);
}

// dashed ring shader shared by several effects
export function dashedRingMaterial(color, { seg = 12, duty = 0.35, opacity = 0.8 } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uSeg: { value: seg }, uDuty: { value: duty }, uOp: { value: opacity }, uSpin: { value: 0 },
                uColor: { value: new THREE.Color(color) } },
    vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float uSeg, uDuty, uOp, uSpin; uniform vec3 uColor; varying vec2 vP;
      void main(){ float a = atan(vP.y, vP.x)/6.28318 + .5; float s = fract(a*uSeg + uSpin);
        if(s < uDuty) discard; gl_FragColor = vec4(uColor, uOp); }`,
  });
}

// ── thick, glowing line segments (pixel width, unlike WebGL's 1-px lines) ──────────────
// Buffers are preallocated; write into .pos / .col (6 floats per segment) and call commit(n).
export const FAT_MATS = new Set();
export function setFatResolution(w, h) { for (const m of FAT_MATS) m.resolution.set(w, h); }
export class FatLines {
  constructor(maxSeg, { width = 2, color = "#ffffff", vertexColors = false, opacity = 1, depthTest = false } = {}) {
    this.max = maxSeg;
    this.geom = new LineSegmentsGeometry();
    this.pos = new Float32Array(maxSeg * 6);
    this.geom.setPositions(this.pos);
    if (vertexColors) { this.col = new Float32Array(maxSeg * 6).fill(1); this.geom.setColors(this.col); }
    this.mat = new LineMaterial({ color, linewidth: width, vertexColors, transparent: true, opacity,
                                  depthWrite: false, depthTest, blending: THREE.AdditiveBlending });
    this.mat.resolution.set(innerWidth, innerHeight);
    FAT_MATS.add(this.mat);
    this.mesh = new LineSegments2(this.geom, this.mat);
    this.mesh.frustumCulled = false;
    this.geom.instanceCount = 0;
    this.count = 0;
  }
  seg(i, ax, ay, az, bx, by, bz, ar = 1, ag = 1, ab = 1, br = ar, bg = ag, bb = ab) {
    const o = i * 6, p = this.pos; p[o] = ax; p[o + 1] = ay; p[o + 2] = az; p[o + 3] = bx; p[o + 4] = by; p[o + 5] = bz;
    if (this.col) { const c = this.col; c[o] = ar; c[o + 1] = ag; c[o + 2] = ab; c[o + 3] = br; c[o + 4] = bg; c[o + 5] = bb; }
  }
  commit(count) {
    this.count = Math.max(0, Math.min(count, this.max));
    this.geom.attributes.instanceStart.data.needsUpdate = true;          // instanceStart/End share one buffer
    if (this.col) this.geom.attributes.instanceColorStart.data.needsUpdate = true;
    this.geom.instanceCount = this.count;
  }
}
