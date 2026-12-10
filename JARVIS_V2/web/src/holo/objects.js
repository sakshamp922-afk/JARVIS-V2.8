// HologramInteraction — spawnable, selectable 3D holograms (procedural geometry).
// Hit-testing uses ray/bounding-sphere intersection from the real camera, so selection works
// from the mouse, the laser pointer and pinch positions alike.
import * as THREE from "three";
import { NOISE, clamp, damp, rand, glowSprite, TextSprite, disposeObject, dashedRingMaterial } from "./util.js";
import { Anim } from "./anim.js";
import { LAND_W, LAND_H, LAND_B64 } from "./landmask.js";

const CY = "#5ff0ff";
const lineMat = (color = CY, opacity = 0.75) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
const meshMat = (color = CY, opacity = 0.15) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
const ptsMat = (color = CY, size = 0.04, opacity = 0.9) => new THREE.PointsMaterial({ color, size, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });

// ── builders ─────────────────────────────────────────────────────────────
// ── land mask (Natural Earth) ────────────────────────────────────────────
let _land = null;
function isLand(lat, lon) {
  if (!_land) { const bin = atob(LAND_B64); _land = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) _land[i] = bin.charCodeAt(i); }
  const y = Math.min(LAND_H - 1, Math.max(0, Math.floor((90 - lat) / 180 * LAND_H)));
  const x = ((Math.floor((lon + 180) / 360 * LAND_W) % LAND_W) + LAND_W) % LAND_W;
  const i = y * LAND_W + x;
  return (_land[i >> 3] >> (i & 7)) & 1;
}

// ── holo-projector base: glowing pad, rotating dial rings and a light beam up to the hologram ──
export function buildProjector(radius = 1, height = 1.2, color = "#3fc8ff") {
  const g = new THREE.Group();
  const pad = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.85, 64), new THREE.ShaderMaterial({
    uniforms: { uC: { value: new THREE.Color(color) }, uOp: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uC; uniform float uOp; varying vec2 vP; void main(){ float r = length(vP)/${(radius * 0.85).toFixed(3)};
      gl_FragColor = vec4(uC, (pow(1.-r, 2.)*.55 + smoothstep(.03,0.,abs(r-.55))*.5) * uOp); }`,
  }));
  pad.rotation.x = -Math.PI / 2; g.add(pad);
  const rings = [];
  for (const [r, w, seg, duty, op, spd] of [[0.62, 0.035, 3, 0.2, 0.9, 0.6], [0.78, 0.012, 60, 0.5, 0.7, -0.25], [0.95, 0.02, 2, 0.6, 0.6, 0.15], [1.12, 0.006, 1, 0, 0.45, 0]]) {
    const m = new THREE.Mesh(new THREE.RingGeometry(r * radius, (r + w) * radius, 128), dashedRingMaterial(color, { seg, duty, opacity: op }));
    m.rotation.x = -Math.PI / 2; m.userData.spd = spd; g.add(m); rings.push(m);
  }
  const ticks = [];
  for (let i = 0; i < 72; i++) { const a = (i / 72) * Math.PI * 2, r0 = 1.16 * radius, r1 = r0 + (i % 6 ? 0.04 : 0.1) * radius;
    ticks.push(Math.cos(a) * r0, 0, Math.sin(a) * r0, Math.cos(a) * r1, 0, Math.sin(a) * r1); }
  const tg = new THREE.BufferGeometry(); tg.setAttribute("position", new THREE.Float32BufferAttribute(ticks, 3));
  const tick = new THREE.LineSegments(tg, lineMat(color, 0.5)); g.add(tick);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.95, radius * 0.22, height, 48, 1, true), new THREE.ShaderMaterial({
    uniforms: { uC: { value: new THREE.Color(color) }, uOp: { value: 1 }, uTime: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying float vY; varying vec2 vUv; void main(){ vY = position.y/${height.toFixed(3)} + .5; vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uC; uniform float uOp, uTime; varying float vY; varying vec2 vUv;
      void main(){ float streak = .6 + .4*sin(vUv.x*60. + uTime*2.) * sin(vUv.x*23. - uTime);
        gl_FragColor = vec4(uC*1.2, pow(1.-vY, 1.3) * .28 * streak * uOp); }`,
  }));
  beam.position.y = height / 2; g.add(beam);
  const spot = glowSprite("#e8fbff", radius * 0.7, 0.9); spot.position.y = 0.02; g.add(spot);
  g.userData.update = (dt, t) => { rings.forEach(m => (m.rotation.z += dt * m.userData.spd)); tick.rotation.y -= dt * 0.05; beam.material.uniforms.uTime.value = t; };
  return g;
}

function buildGlobe() {
  const g = new THREE.Group(), R = 1, spin = new THREE.Group(); g.add(spin);
  // dot-matrix Earth: Fibonacci-sphere samples, land from the Natural Earth mask
  const land = [], ocean = [], cities = [], N = 16000, ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2, r = Math.sqrt(1 - y * y), th = ga * i;
    const x = Math.cos(th) * r, z = Math.sin(th) * r;
    const lat = Math.asin(y) * 180 / Math.PI, lon = Math.atan2(-z, x) * 180 / Math.PI;
    if (isLand(lat, lon)) { land.push(x * R, y * R, z * R); if (Math.random() < 0.03 && Math.abs(lat) < 62) cities.push(x * R * 1.006, y * R * 1.006, z * R * 1.006); }
    else if (i % 7 === 0) ocean.push(x * R, y * R, z * R);
  }
  const pts = (arr, color, size, op) => { const gg = new THREE.BufferGeometry(); gg.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3)); return new THREE.Points(gg, ptsMat(color, size, op)); };
  spin.add(pts(land, "#7fe6ff", 0.024, 0.95), pts(ocean, "#2a5cff", 0.014, 0.45), pts(cities, "#fff4c8", 0.05, 1));
  // faint graticule
  const lines = [];
  for (let lat = -60; lat <= 60; lat += 30) { const rr = Math.cos(THREE.MathUtils.degToRad(lat)) * R * 1.002, y = Math.sin(THREE.MathUtils.degToRad(lat)) * R;
    for (let i = 0; i < 72; i++) { const a0 = (i / 72) * Math.PI * 2, a1 = ((i + 1) / 72) * Math.PI * 2; lines.push(Math.cos(a0) * rr, y, Math.sin(a0) * rr, Math.cos(a1) * rr, y, Math.sin(a1) * rr); } }
  for (let lon = 0; lon < 180; lon += 30) { const c = Math.cos(THREE.MathUtils.degToRad(lon)), sn = Math.sin(THREE.MathUtils.degToRad(lon));
    for (let i = 0; i < 72; i++) { const a0 = (i / 72) * Math.PI * 2, a1 = ((i + 1) / 72) * Math.PI * 2;
      lines.push(Math.cos(a0) * c * R, Math.sin(a0) * R, Math.cos(a0) * sn * R, Math.cos(a1) * c * R, Math.sin(a1) * R, Math.cos(a1) * sn * R); } }
  const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
  spin.add(new THREE.LineSegments(lg, lineMat("#3f8cff", 0.16)));
  // atmosphere rim
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.07, 48, 32), new THREE.ShaderMaterial({
    uniforms: { uOp: { value: 0.9 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
    vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform float uOp; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.-abs(dot(vN,vV)), 3.); gl_FragColor = vec4(vec3(.2,.6,1.)*1.4, f*uOp); }`,
  }));
  g.add(atmo);
  // hexagon energy shell (strongest at the silhouette, like a protective dome)
  const hex = new THREE.Mesh(new THREE.SphereGeometry(R * 1.25, 64, 40), new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOp: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform float uTime, uOp; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      float hexEdge(vec2 p){ vec2 r = vec2(1., 1.732), h = r*.5; vec2 a = mod(p, r) - h, b = mod(p - h, r) - h; vec2 q = dot(a,a) < dot(b,b) ? a : b;
        float d = max(abs(q.x)*.866 + abs(q.y)*.5, abs(q.y)); return smoothstep(.40, .49, d); }
      void main(){ float e = hexEdge(vec2(vUv.x*36., vUv.y*14.));
        float rim = pow(1. - abs(dot(vN, vV)), 2.2); float band = smoothstep(.15, .45, vUv.y) * smoothstep(.98, .6, vUv.y);
        float wave = .5 + .5*sin(vUv.y*20. - uTime*1.5);
        gl_FragColor = vec4(vec3(.25,.7,1.)*1.3, e * (rim*.8 + .05) * band * (.6 + .4*wave) * uOp); }`,
  }));
  g.add(hex);
  // projector base under the globe
  const base = buildProjector(0.95, 1.05, "#3fc8ff"); base.position.y = -R * 1.25 - 0.95; g.add(base);
  const orbit = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.005, 6, 160), meshMat("#b07cff", 0.7)); orbit.rotation.x = 1.25; g.add(orbit);
  const sat = glowSprite("#ff9ae8", 0.16, 0.95); orbit.add(sat);
  g.userData = { label: "GLOBE", radius: 1.55, update: (dt, t) => {
    spin.rotation.y += dt * 0.22; hex.material.uniforms.uTime.value = t; hex.rotation.y -= dt * 0.03;
    sat.position.set(Math.cos(t * 0.8) * 1.42, Math.sin(t * 0.8) * 1.42, 0); base.userData.update(dt, t); } };
  return g;
}

function buildBrain() {
  const g = new THREE.Group(), pts = [], P = [];
  for (let i = 0; i < 1400; i++) {
    const side = i % 2 ? 1 : -1, u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    let x = s * Math.cos(th) * 0.62, y = u * 0.62, z = s * Math.sin(th) * 0.85;
    const fold = 1 + 0.08 * Math.sin(x * 18 + y * 11) * Math.cos(z * 14);
    x = x * fold + side * 0.36; y *= fold * 0.9; z *= fold;
    pts.push(x, y, z); P.push(new THREE.Vector3(x, y, z));
  }
  const pg = new THREE.BufferGeometry(); pg.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.Points(pg, ptsMat("#c9a2ff", 0.03, 0.9)));
  const syn = [];
  for (let i = 0; i < 420; i++) { const a = P[Math.floor(Math.random() * P.length)]; let b = null, bd = 1e9;
    for (let j = 0; j < 24; j++) { const c = P[Math.floor(Math.random() * P.length)], d = a.distanceTo(c); if (d > 0.05 && d < bd) { bd = d; b = c; } }
    if (b && bd < 0.35) syn.push(a.x, a.y, a.z, b.x, b.y, b.z); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.Float32BufferAttribute(syn, 3));
  const synMat = lineMat("#ff7ae0", 0.35); g.add(new THREE.LineSegments(sg, synMat));
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 0.6, 12, 4, true), meshMat("#b07cff", 0.22)); stem.position.y = -0.75; g.add(stem);
  const base = buildProjector(0.7, 0.8, "#b07cff"); base.position.y = -1.85; g.add(base);
  const pulses = new THREE.Group(); g.add(pulses);
  const sparks = Array.from({ length: 10 }, () => { const s = glowSprite("#ffffff", 0.12, 0.9); pulses.add(s); return { s, a: P[0], b: P[1], t: 1 }; });
  g.userData = { label: "AI BRAIN", radius: 1.25, update: (dt, t) => {
    g.children[0].rotation.y += dt * 0.18; g.children[1].rotation.y = g.children[0].rotation.y; pulses.rotation.y = g.children[0].rotation.y; base.userData.update(dt, t);
    synMat.opacity = (synMat.userData.baseOpacity ?? 0.35) * (0.7 + 0.3 * Math.sin(t * 3));
    for (const sp of sparks) { sp.t += dt * 1.4; if (sp.t >= 1) { sp.t = 0; sp.a = P[Math.floor(Math.random() * P.length)]; sp.b = P[Math.floor(Math.random() * P.length)]; } sp.s.position.lerpVectors(sp.a, sp.b, sp.t); }
  } };
  return g;
}

function buildRobot() {
  const g = new THREE.Group();
  const part = (w, h, d, x, y, z) => { const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)), lineMat(CY, 0.85)); e.position.set(x, y, z);
    const f = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), meshMat(CY, 0.06)); e.add(f); g.add(e); return e; };
  const head = part(0.42, 0.36, 0.38, 0, 0.92, 0);
  const eye = glowSprite("#ffb000", 0.36, 1); eye.position.set(0, 0.02, 0.2); head.add(eye);
  part(0.72, 0.8, 0.42, 0, 0.28, 0);
  const armL = part(0.16, 0.7, 0.16, -0.5, 0.24, 0), armR = part(0.16, 0.7, 0.16, 0.5, 0.24, 0);
  part(0.2, 0.75, 0.2, -0.18, -0.55, 0); part(0.2, 0.75, 0.2, 0.18, -0.55, 0);
  const reactor = glowSprite("#ff7ae0", 0.32, 1); reactor.position.set(0, 0.32, 0.23); g.add(reactor);
  const base = buildProjector(0.65, 0.6, "#3ff0ff"); base.position.y = -1.0; g.add(base);
  g.userData = { label: "ROBOT", radius: 1.35, update: (dt, t) => {
    base.userData.update(dt, t); armL.rotation.x = Math.sin(t * 2) * 0.35; armR.rotation.x = -Math.sin(t * 2) * 0.35;
    eye.material.opacity = (eye.material.userData.baseOpacity ?? 1) * (0.6 + 0.4 * Math.sin(t * 6)); } };
  return g;
}

function buildCore() {
  const g = new THREE.Group();
  const knot = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.TorusKnotGeometry(0.62, 0.16, 120, 10, 2, 3)), lineMat("#9b7bff", 0.4));
  g.add(knot);
  const inner = new THREE.Mesh(new THREE.IcosahedronGeometry(0.34, 3), new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOp: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: NOISE + `uniform float uTime; varying float vN; void main(){ float n = snoise(normal*3. + uTime); vN = n; gl_Position = projectionMatrix*modelViewMatrix*vec4(position + normal*n*.08, 1.); }`,
    fragmentShader: `uniform float uOp; varying float vN; void main(){ gl_FragColor = vec4(mix(vec3(.1,.45,1.), vec3(.7,.95,1.), vN*.5+.5)*.9, uOp*.55); }`,
  }));
  g.add(inner);
  const rings = [0, 1, 2].map(i => { const r = new THREE.Mesh(new THREE.TorusGeometry(0.95 + i * 0.12, 0.008, 6, 128), meshMat(i === 1 ? "#ff5ad8" : CY, 0.8)); r.rotation.set(Math.random() * 3, Math.random() * 3, 0); g.add(r); return r; });
  g.userData = { label: "ENERGY CORE", radius: 1.2, update: (dt, t) => {
    knot.rotation.y += dt * 0.5; knot.rotation.x += dt * 0.2; inner.material.uniforms.uTime.value = t;
    rings.forEach((r, i) => { r.rotation.x += dt * (0.4 + i * 0.2); r.rotation.y += dt * (0.3 - i * 0.1); }); } };
  return g;
}

function buildArchitecture() {
  const g = new THREE.Group();
  const nodes = [["VOICE / UI", -1.3, 0.75], ["GEMINI LIVE", 0, 0.75], ["TOOLS", 1.3, 0.75], ["MEMORY", -0.75, -0.35], ["GESTURES", 0.75, -0.35], ["HOLO FX", 0, -1.1]];
  const P = nodes.map(([label, x, y]) => {
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.78, 0.3, 0.12)), lineMat(CY, 0.9));
    box.position.set(x, y, 0); g.add(box);
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.3), meshMat(CY, 0.08)); box.add(fill);
    const tx = new TextSprite({ font: "700 30px Rajdhani, sans-serif", color: "#dffbff", width: 384, height: 64, scale: 0.13 });
    tx.set(label); tx.sprite.position.z = 0.08; tx.sprite.userData.noMaterialize = true; box.add(tx.sprite);
    return new THREE.Vector3(x, y, 0);
  });
  const edges = [[0, 1], [1, 2], [1, 3], [1, 4], [4, 5], [0, 4], [2, 3]];
  const lp = []; for (const [a, b] of edges) lp.push(P[a].x, P[a].y, 0, P[b].x, P[b].y, 0);
  const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3));
  g.add(new THREE.LineSegments(lg, lineMat(CY, 0.4)));
  const packets = edges.map(([a, b], i) => { const s = glowSprite(i % 3 ? "#9ff6ff" : "#ffb000", 0.12, 1); g.add(s); return { s, a: P[a], b: P[b], t: Math.random() }; });
  g.userData = { label: "ARCHITECTURE", radius: 1.7, update: (dt, t) => {
    g.rotation.y = Math.sin(t * 0.3) * 0.35;
    for (const p of packets) { p.t = (p.t + dt * 0.6) % 1; p.s.position.lerpVectors(p.a, p.b, p.t); } } };
  return g;
}


// ── exploded engine assembly (holographic workspace centrepiece) ─────────────────────────
function gearGeometry(teeth, rOut, rIn, rHole, depth) {
  const sh = new THREE.Shape(), step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step, pts = [[rIn, a], [rOut, a + step * 0.18], [rOut, a + step * 0.5], [rIn, a + step * 0.68]];
    pts.forEach(([r, ang], j) => { const x = Math.cos(ang) * r, y = Math.sin(ang) * r; (i === 0 && j === 0) ? sh.moveTo(x, y) : sh.lineTo(x, y); });
  }
  sh.closePath();
  const hole = new THREE.Path(); hole.absarc(0, 0, rHole, 0, Math.PI * 2, true); sh.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 18 });
  g.translate(0, 0, -depth / 2);
  return g;
}
function holoPart(geo, fill, edge, fillOp = 0.13, edgeOp = 0.8, thresh = 25) {
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(geo, meshMat(fill, fillOp)));
  grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, thresh), lineMat(edge, edgeOp)));
  return grp;
}
function buildEngine() {
  const g = new THREE.Group(), parts = [], VIO = "#9b6bff", BLU = "#4f8bff", CYN = "#5ff0ff", MAG = "#ff6ad8";
  const rig = new THREE.Group(); rig.rotation.set(0.35, -0.72, 0.06); g.add(rig);          // three-quarter view, like a CAD exploded drawing
  const add = (obj, base, dir, label, labelDir) => { obj.position.copy(base); rig.add(obj); parts.push({ obj, base: base.clone(), dir, label, labelDir }); return obj; };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  // housing ("fusion core" block) with bores
  const house = new THREE.Group();
  house.add(holoPart(new THREE.BoxGeometry(0.62, 0.52, 0.56), BLU, CYN, 0.1, 0.85));
  const bore = holoPart(new THREE.CylinderGeometry(0.2, 0.2, 0.66, 28, 1, true), VIO, VIO, 0.18, 0.7); bore.rotation.z = Math.PI / 2; house.add(bore);
  const top = holoPart(new THREE.CylinderGeometry(0.12, 0.14, 0.14, 20), BLU, CYN, 0.15, 0.8); top.position.y = 0.33; house.add(top);
  add(house, V(0, 0, 0), V(0, 0, 0), "FUSION CORE STATUS", V(0.25, -1, 0));
  // turbine assemblies (large left, small right)
  const turbine = (r, blades, color) => {
    const t = new THREE.Group();
    t.add(holoPart(new THREE.CylinderGeometry(r * 0.25, r * 0.25, 0.16, 24), color, CYN, 0.18, 0.9));
    t.add(holoPart(new THREE.TorusGeometry(r, r * 0.06, 8, 48), color, CYN, 0.15, 0.6, 40));
    const bladeGeo = new THREE.BoxGeometry(r * 0.72, 0.03, 0.1);
    for (let i = 0; i < blades; i++) { const b = holoPart(bladeGeo, color, color, 0.2, 0.6); const a = (i / blades) * Math.PI * 2;
      b.position.set(Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6, 0); b.rotation.set(0.5, 0, a); t.add(b); }
    t.rotation.y = Math.PI / 2;            // spin axis along x (the shaft)
    return t;
  };
  const tA = add(turbine(0.42, 18, VIO), V(-0.62, 0.02, 0), V(-1.15, 0.12, 0), "TURBINE ASSEMBLY", V(-0.6, 0.9, 0));
  const tA2 = add(turbine(0.32, 14, BLU), V(-0.48, 0.02, 0), V(-0.7, 0.05, 0), null);
  const tB = add(turbine(0.34, 16, VIO), V(0.6, 0.02, 0), V(1.05, 0.1, 0), "TURBINE ASSEMBLY", V(0.7, 0.9, 0));
  // gear train along the shaft
  const gears = [];
  [[22, 0.26, 0.22, -0.95, MAG], [16, 0.18, 0.15, -0.8, BLU], [28, 0.31, 0.27, 0.92, VIO], [14, 0.15, 0.12, 0.78, MAG], [18, 0.2, 0.17, 1.1, BLU]].forEach(([n, ro, ri, x, c]) => {
    const gr = holoPart(gearGeometry(n, ro, ri, ro * 0.3, 0.06), c, c, 0.2, 0.85, 30); gr.rotation.y = Math.PI / 2;
    gears.push(add(gr, V(x * 0.55, 0.02, 0), V(x * 1.25 - x * 0.55, 0, 0), null));
  });
  gears[2].userData.label = "GEARBOX";
  parts.find(p => p.obj === gears[2]).label = "GEARBOX"; parts.find(p => p.obj === gears[2]).labelDir = V(0.4, -0.9, 0);
  // drive shaft
  add(holoPart(new THREE.CylinderGeometry(0.025, 0.025, 2.2, 8), CYN, CYN, 0.03, 0.22).rotateZ(Math.PI / 2), V(0, 0.02, 0), V(0, 0, 0), null);
  // fuel injectors (top) and piston (front-right)
  const injector = () => { const i = new THREE.Group();
    i.add(holoPart(new THREE.CylinderGeometry(0.035, 0.035, 0.32, 12), CYN, CYN, 0.25, 0.9));
    const tip = holoPart(new THREE.ConeGeometry(0.035, 0.1, 12), MAG, MAG, 0.3, 0.9); tip.position.y = -0.21; tip.rotation.x = Math.PI; i.add(tip);
    const cap = holoPart(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 14), BLU, CYN, 0.2, 0.9); cap.position.y = 0.2; i.add(cap); return i; };
  add(injector(), V(-0.1, 0.42, 0.1), V(-0.05, 0.62, 0.05), "FUEL INJECTOR", V(0.2, 1, 0));
  add(injector(), V(0.14, 0.42, -0.08), V(0.1, 0.5, -0.05), null);
  const piston = new THREE.Group();
  piston.add(holoPart(new THREE.CylinderGeometry(0.16, 0.16, 0.2, 24), VIO, CYN, 0.18, 0.9));
  const rod = holoPart(new THREE.BoxGeometry(0.06, 0.42, 0.05), BLU, CYN, 0.2, 0.8); rod.position.y = -0.3; piston.add(rod);
  const pin = holoPart(new THREE.CylinderGeometry(0.03, 0.03, 0.36, 10), MAG, MAG, 0.3, 0.9); pin.rotation.z = Math.PI / 2; pin.position.y = -0.02; piston.add(pin);
  piston.rotation.z = -1.0;
  add(piston, V(0.28, -0.32, 0.25), V(0.75, -0.5, 0.45), "FUEL INJECTOR", V(0.6, -0.8, 0));
  // bolts
  for (let i = 0; i < 6; i++) { const b = holoPart(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 8), CYN, CYN, 0.3, 0.8); b.rotation.z = Math.random() * 3;
    const a = (i / 6) * Math.PI * 2; add(b, V(Math.cos(a) * 0.28, Math.sin(a) * 0.24, 0.3), V(Math.cos(a) * 0.5, Math.sin(a) * 0.45, 0.6), null); }
  // 3D callouts: label + leader line, follow their part as it explodes
  const callouts = parts.filter(p => p.label).map(p => {
    const tx = new TextSprite({ font: "700 26px 'JetBrains Mono', monospace", color: "#d9e6ff", width: 512, height: 48, scale: 0.075 });
    tx.set(p.label); tx.sprite.userData.noMaterialize = true;
    const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
    const ln = new THREE.Line(lg, lineMat("#9fb8ff", 0.7)); ln.frustumCulled = false; ln.userData.noMaterialize = true;
    rig.add(tx.sprite, ln); return { p, tx, ln };
  });
  let explode = 0.85, target = 0.85;
  const w = new THREE.Vector3(), lp = new THREE.Vector3();
  g.userData = {
    label: "ENGINE ASSEMBLY", radius: 1.5, parts, callouts, rig,
    setExploded(on) { target = on ? 0.9 : 0; }, get exploded() { return target > 0.5; },
    update: (dt, t) => {
      explode += (target - explode) * (1 - Math.exp(-dt * 2.2));
      const e = explode * (0.92 + 0.08 * Math.sin(t * 0.7));
      for (const p of parts) p.obj.position.copy(p.base).addScaledVector(p.dir, e);
      tA.rotation.x += dt * 2.4; tA2.rotation.x -= dt * 3; tB.rotation.x -= dt * 2.1;
      gears.forEach((gr, i) => (gr.rotation.x += dt * (i % 2 ? -1.6 : 1.1)));
      for (const c of callouts) {
        w.copy(c.p.obj.position);
        lp.copy(w).addScaledVector(c.p.labelDir, 0.45);
        const arr = c.ln.geometry.attributes.position.array, dx = c.p.labelDir.x >= 0 ? 0.35 : -0.35;
        arr.set([w.x, w.y, w.z, lp.x, lp.y, lp.z, lp.x + dx, lp.y, lp.z]); c.ln.geometry.attributes.position.needsUpdate = true;
        c.tx.sprite.position.set(lp.x + dx + (dx > 0 ? 1 : -1) * c.tx.sprite.scale.x * 0.45, lp.y + 0.05, lp.z);
      }
    },
  };
  return g;
}

export const OBJECT_KINDS = {
  engine: { label: "Engine assembly", build: buildEngine },
  globe: { label: "Holographic globe", build: buildGlobe },
  brain: { label: "AI brain", build: buildBrain },
  robot: { label: "Wireframe robot", build: buildRobot },
  core: { label: "Energy core", build: buildCore },
  arch: { label: "System architecture", build: buildArchitecture },
  dna: { label: "DNA double helix", build: buildDNA },
  solar: { label: "Solar system", build: buildSolar },
  rocket: { label: "Model rocket", build: buildRocket },
  molecule: { label: "Molecule lattice", build: buildMolecule },
  heart: { label: "Beating heart", build: buildHeart },
  torus: { label: "Torus knot", build: buildTorus },
  chart: { label: "3D data chart", build: buildChart },
  crystal: { label: "Crystal cluster", build: buildCrystal },
  volcano: { label: "Active volcano", build: buildVolcano },
  atom: { label: "Atomic model", build: buildAtom },
  galaxy: { label: "Spiral galaxy", build: buildGalaxy },
  blackhole: { label: "Black hole", build: buildBlackHole },
  city: { label: "Holographic city", build: buildCity },
  tesseract: { label: "4D tesseract", build: buildTesseract },
};

// ── v2.7 object builders ────────────────────────────────────────────────
const ptsFrom = (arr, color, size, op) => { const gg = new THREE.BufferGeometry(); gg.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3)); return new THREE.Points(gg, ptsMat(color, size, op)); };
const linesFrom = (arr, color, op) => { const gg = new THREE.BufferGeometry(); gg.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3)); return new THREE.LineSegments(gg, lineMat(color, op)); };

// DNA: two sine-wave strands (backbone helices half a turn apart) + base-pair rungs
function buildDNA() {
  const g = new THREE.Group(), spin = new THREE.Group(); g.add(spin);
  const A = 0.42, H = 2.2, N = 150, strand = (phase) => { const a = [];
    for (let i = 0; i < N; i++) { const u = i / (N - 1), y = (u - 0.5) * H, th = u * Math.PI * 4 + phase; a.push(Math.cos(th) * A, y, Math.sin(th) * A); }
    return a; };
  const s1 = strand(0), s2 = strand(Math.PI);
  spin.add(ptsFrom(s1, "#7fe6ff", 0.035, 0.95), ptsFrom(s2, "#c9a2ff", 0.035, 0.95));
  const rungs = [];
  for (let i = 6; i < N - 4; i += 8) rungs.push(s1[i * 3], s1[i * 3 + 1], s1[i * 3 + 2], s2[i * 3], s2[i * 3 + 1], s2[i * 3 + 2]);
  spin.add(linesFrom(rungs, "#ff7ae0", 0.5));
  const base = buildProjector(0.55, 0.6, "#5ff0ff"); base.position.y = -H / 2 - 0.75; g.add(base);
  g.userData = { label: "DNA", radius: 1.3, update: (dt, t) => { spin.rotation.y += dt * 0.5; base.userData.update(dt, t); } };
  return g;
}

// Solar system: glowing sun + orbit rings with small planets sweeping them
function buildSolar() {
  const g = new THREE.Group();
  const sun = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 2), meshMat("#ffd24a", 0.85)); g.add(sun);
  const halo = glowSprite("#ffb000", 0.9, 0.85); g.add(halo);
  const defs = [[0.42, 0.022, 1.7, "#ff9f5a", 0.5, 0.05], [0.6, 0.028, 1.25, "#7fe6ff", 2.1, 0.02], [0.8, 0.036, 1.0, "#5fffc0", 0.4, -0.03], [1.0, 0.03, 0.82, "#ff7ae0", 3.4, 0.04], [1.22, 0.048, 0.62, "#b0c4ff", 1.3, -0.02]];
  const planets = [];
  for (const [r, sz, spd, col, phase, tilt] of defs) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.004, 6, 110), meshMat(col, 0.42));
    ring.rotation.x = Math.PI / 2 + tilt; ring.rotation.z = phase * 0.5; g.add(ring);
    const p = new THREE.Mesh(new THREE.SphereGeometry(sz, 12, 8), meshMat(col, 0.95)); p.add(new THREE.LineSegments(new THREE.WireframeGeometry(p.geometry), lineMat(col, 0.6)));
    ring.add(p); planets.push({ r, spd, p });
    if (tilt > 0) { const moon = glowSprite("#ffffff", 0.05, 0.8); moon.position.set(sz * 2.4, 0, 0); p.add(moon); }
  }
  const base = buildProjector(0.75, 0.5, "#ffb000"); base.position.y = -1.15; g.add(base);
  g.userData = { label: "SOLAR SYSTEM", radius: 1.4, update: (dt, t) => {
    for (const pl of planets) { const a = t * pl.spd + pl.phase; pl.p.position.set(Math.cos(a) * pl.r, Math.sin(a) * pl.r, 0); }
    halo.scale.setScalar(0.9 + 0.08 * Math.sin(t * 2.2)); sun.rotation.y += dt * 0.3; base.userData.update(dt, t); } };
  return g;
}

// Rocket: cone nose + cylinder body, fins, flickering exhaust cone and ember plume
function buildRocket() {
  const g = new THREE.Group(), ship = new THREE.Group(); g.add(ship);
  const VIO = "#9b6bff", CYN = "#5ff0ff";
  const nose = holoPart(new THREE.ConeGeometry(0.16, 0.38, 16), VIO, CYN, 0.18, 0.9); nose.position.y = 0.75; ship.add(nose);
  const body = holoPart(new THREE.CylinderGeometry(0.16, 0.19, 0.82, 16), CYN, CYN, 0.1, 0.85); body.position.y = 0.16; ship.add(body);
  const band = holoPart(new THREE.TorusGeometry(0.175, 0.016, 6, 24), "#ff7ae0", "#ff7ae0", 0.3, 0.8); band.rotation.x = Math.PI / 2; band.position.y = 0.28; ship.add(band);
  const win = glowSprite("#7fe6ff", 0.12, 1); win.position.set(0, 0.48, 0.17); ship.add(win);
  const fin = () => holoPart(new THREE.BoxGeometry(0.02, 0.32, 0.2), VIO, CYN, 0.2, 0.85);
  for (let i = 0; i < 3; i++) { const f = fin(), a = (i / 3) * Math.PI * 2; f.position.set(Math.cos(a) * 0.22, -0.36, Math.sin(a) * 0.22); f.rotation.y = -a; ship.add(f); }
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.55, 14, 1, true), meshMat("#ffb347", 0.7));
  flame.rotation.x = Math.PI; flame.position.y = -0.68; ship.add(flame);
  const glow = glowSprite("#ff9a3d", 0.4, 0.9); glow.position.y = -0.62; ship.add(glow);
  const M = 50, ep = [];
  for (let i = 0; i < M; i++) ep.push((Math.random() - 0.5) * 0.14, -0.72 - Math.random() * 0.7, (Math.random() - 0.5) * 0.14);
  const eg = new THREE.BufferGeometry(); eg.setAttribute("position", new THREE.Float32BufferAttribute(ep, 3));
  const exhaust = new THREE.Points(eg, ptsMat("#ffd27a", 0.035, 0.85)); exhaust.frustumCulled = false; ship.add(exhaust);
  ship.rotation.z = 0.3;
  const base = buildProjector(0.55, 0.5, "#5ff0ff"); base.position.y = -1.15; g.add(base);
  g.userData = { label: "ROCKET", radius: 1.15, update: (dt, t) => {
    ship.rotation.y += dt * 0.4; ship.position.y = Math.sin(t * 1.4) * 0.06;
    const arr = eg.attributes.position.array;
    for (let i = 0; i < M; i++) { arr[i * 3 + 1] -= dt * (0.9 + (i % 7) * 0.12);
      if (arr[i * 3 + 1] < -1.5) { arr[i * 3] = (Math.random() - 0.5) * 0.1; arr[i * 3 + 1] = -0.72; arr[i * 3 + 2] = (Math.random() - 0.5) * 0.1; } }
    eg.attributes.position.needsUpdate = true;
    const fl = 0.75 + 0.25 * Math.sin(t * 21); flame.scale.set(1, fl, 1); glow.material.opacity = (glow.material.userData.baseOpacity ?? 0.9) * fl;
    base.userData.update(dt, t); } };
  return g;
}

// Molecule: atoms on a 3D lattice with line bonds (ball-and-stick)
function buildMolecule() {
  const g = new THREE.Group(), spin = new THREE.Group(); g.add(spin);
  const sph = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) sph.push([x * 0.55, y * 0.55, z * 0.55]);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; sph.push([Math.cos(a) * 0.95, rand(-0.25, 0.25), Math.sin(a) * 0.95]); }
  const bonds = [];
  for (let i = 0; i < sph.length; i++) for (let j = i + 1; j < sph.length; j++) {
    const d = Math.hypot(sph[i][0] - sph[j][0], sph[i][1] - sph[j][1], sph[i][2] - sph[j][2]);
    if (d < 0.62) bonds.push(...sph[i], ...sph[j]); }
  spin.add(linesFrom(bonds, "#5ff0ff", 0.45));
  for (let i = 0; i < sph.length; i++) { const c = i % 3 === 0 ? "#ff7ae0" : "#7fe6ff";
    const a = new THREE.Mesh(new THREE.SphereGeometry(i % 3 === 0 ? 0.055 : 0.045, 12, 8), meshMat(c, 0.65));
    a.position.set(...sph[i]); spin.add(a); }
  const halo = glowSprite("#b07cff", 1.5, 0.14); spin.add(halo);
  const base = buildProjector(0.6, 0.55, "#9b6bff"); base.position.y = -1.2; g.add(base);
  g.userData = { label: "MOLECULE", radius: 1.2, update: (dt, t) => {
    spin.rotation.y += dt * 0.22; spin.rotation.x = Math.sin(t * 0.25) * 0.18; base.userData.update(dt, t); } };
  return g;
}

// Heart: classic parametric heart curve (x=16sin³t …) as layered contour shells + point cloud, beats on a rhythm
const heartXY = (t, k = 0.075) => [k * 16 * Math.pow(Math.sin(t), 3), k * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) - 0.12];
function buildHeart() {
  const g = new THREE.Group(), shells = new THREE.Group(); g.add(shells);
  const T = 80, col = "#ff5a8a";
  for (const k of [1, 0.72, 0.45]) { const pts2 = [];
    for (let i = 0; i < T; i++) { const t0 = (i / T) * Math.PI * 2, t1 = ((i + 1) / T) * Math.PI * 2;
      const [x0, y0] = heartXY(t0, 0.075 * k), [x1, y1] = heartXY(t1, 0.075 * k), z0 = 0.26 * k * Math.sin(t0), z1 = 0.26 * k * Math.sin(t1);
      pts2.push(x0, y0, z0, x1, y1, z1); }
    shells.add(linesFrom(pts2, col, 0.7)); }
  const cloud = [];
  for (let i = 0; i < 420; i++) { const t = Math.random() * Math.PI * 2, s = 0.3 + 0.7 * Math.sqrt(Math.random());
    const [x, y] = heartXY(t, 0.075 * s); cloud.push(x + rand(-0.02, 0.02), y + rand(-0.02, 0.02), 0.26 * s * Math.sin(t) + rand(-0.02, 0.02)); }
  shells.add(ptsFrom(cloud, "#ffd0e0", 0.03, 0.8));
  const glow = glowSprite("#ff7ae0", 1.0, 0.35); glow.position.y = 0.05; shells.add(glow);
  const base = buildProjector(0.6, 0.55, "#ff5a8a"); base.position.y = -1.25; g.add(base);
  g.userData = { label: "HEART", radius: 1.15, update: (dt, t) => {
    const ph = (t * 1.15) % 1;                                    // lub-dub: two bumps per beat
    const beat = 1 + 0.09 * Math.exp(-Math.pow((ph - 0.12) / 0.055, 2)) + 0.055 * Math.exp(-Math.pow((ph - 0.3) / 0.06, 2));
    shells.scale.setScalar(beat);
    glow.material.opacity = (glow.material.userData.baseOpacity ?? 0.35) * (0.6 + (beat - 1) * 4);
    shells.rotation.y += dt * 0.3; base.userData.update(dt, t); } };
  return g;
}

// Torus knot: wireframe + point cloud twin, counter-rotating
function buildTorus() {
  const g = new THREE.Group();
  const geo = new THREE.TorusKnotGeometry(0.55, 0.18, 120, 12, 2, 3);
  const wf = new THREE.LineSegments(new THREE.WireframeGeometry(geo), lineMat("#b48cff", 0.22));
  const pts = new THREE.Points(geo, ptsMat("#7fe6ff", 0.02, 0.5));
  g.add(wf, pts);
  const halo = glowSprite("#9b6bff", 1.6, 0.16); g.add(halo);
  const base = buildProjector(0.65, 0.5, "#9b6bff"); base.position.y = -1.1; g.add(base);
  g.userData = { label: "TORUS KNOT", radius: 1.05, update: (dt, t) => {
    wf.rotation.y += dt * 0.4; wf.rotation.x += dt * 0.12;
    pts.rotation.y -= dt * 0.25; pts.rotation.z = Math.sin(t * 0.3) * 0.2; base.userData.update(dt, t); } };
  return g;
}

// 3D bar chart: animated grid of bars + floor grid, axis lines and tick labels
function buildChart() {
  const g = new THREE.Group(), VIO = "#9b6bff", CYN = "#5ff0ff";
  const nx = 6, nz = 4, X0 = -1.05, Z0 = -0.75, Y0 = -0.62, dx = 0.42, dz = 0.42, ZMAX = 0.75;
  const grid = [];
  for (let i = 0; i <= nx; i++) grid.push(X0 + i * dx, Y0, Z0, X0 + i * dx, Y0, Z0 + nz * dz);
  for (let j = 0; j <= nz; j++) grid.push(X0, Y0, Z0 + j * dz, X0 + nx * dx, Y0, Z0 + j * dz);
  g.add(linesFrom(grid, CYN, 0.22));
  const ax = [X0, Y0, Z0, X0 + nx * dx + 0.12, Y0, Z0, X0, Y0, Z0, X0, Y0, Z0 + nz * dz + 0.12, X0, Y0, Z0, X0, Y0 + ZMAX + 0.15, Z0];
  g.add(linesFrom(ax, CYN, 0.75));
  const bars = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const grp = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1, 0.24), meshMat(VIO, 0.2));
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.24, 1, 0.24)), lineMat(CYN, 0.7));
    grp.add(mesh, edge);
    grp.position.set(X0 + (i + 0.5) * dx, Y0 + 0.5, Z0 + (j + 0.5) * dz); g.add(grp);
    bars.push({ grp, seed: Math.random() * 6.283 + i * 0.7 + j * 1.3 }); }
  const labels = [["0", X0 - 0.14, Y0, Z0 - 0.1], [String(Math.round(ZMAX * 100)), X0 - 0.2, Y0 + ZMAX, Z0 - 0.1],
                  ["1", X0 + nx * dx + 0.12, Y0 - 0.07, Z0 - 0.1], ["4", X0, Y0 - 0.07, Z0 + nz * dz + 0.14]];
  for (const [txt, x, y, z] of labels) {
    const ts = new TextSprite({ font: "700 26px 'JetBrains Mono', monospace", color: "#bfe4ff", width: 128, height: 64, scale: 0.12 });
    ts.set(txt); ts.sprite.position.set(x, y, z); ts.sprite.userData.noMaterialize = true; g.add(ts.sprite); }
  const base = buildProjector(0.85, 0.45, "#4fc3ff"); base.position.y = Y0 - 0.55; g.add(base);
  g.userData = { label: "3D CHART", radius: 1.45, update: (dt, t) => {
    for (const b of bars) { const h = ZMAX * (0.16 + 0.84 * (0.5 + 0.5 * Math.sin(t * 0.9 + b.seed)));
      b.grp.scale.y = h; b.grp.position.y = Y0 + h / 2; }
    base.userData.update(dt, t); } };
  return g;
}

// Crystal cluster: elongated prism shards rising from a pad, glowing and twinkling
function buildCrystal() {
  const g = new THREE.Group();
  const defs = [[0, 0, 0, 1.05], [0.3, 0.16, -0.12, 0.66], [-0.26, 0.1, 0.14, 0.74], [0.1, -0.24, 0.22, 0.5], [-0.34, -0.14, -0.16, 0.56], [0.24, 0.28, 0.24, 0.4]];
  const shards = [];
  for (const [x, z, yb, s] of defs) {
    const grp = new THREE.Group();
    const geo = new THREE.OctahedronGeometry(0.3 * s, 0); geo.scale(1, 2.4, 1);
    grp.add(new THREE.Mesh(geo, meshMat("#9b6bff", 0.16)));
    grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 20), lineMat("#c9a2ff", 0.9)));
    grp.position.set(x, yb + 0.6 * s, z); grp.rotation.set(rand(-0.28, 0.28), rand(0, 3.14), rand(-0.28, 0.28));
    const tip = glowSprite("#e8d5ff", 0.16 * s + 0.08, 0.7); tip.position.y = 0.68 * s; grp.add(tip);
    g.add(grp); shards.push({ grp, tip, seed: rand(0, 6.283) }); }
  const aura = glowSprite("#b07cff", 1.5, 0.18); g.add(aura);
  const base = buildProjector(0.7, 0.5, "#b07cff"); base.position.y = -0.62; g.add(base);
  g.userData = { label: "CRYSTAL", radius: 1.15, update: (dt, t) => {
    g.rotation.y += dt * 0.08;
    for (const sh of shards) sh.tip.material.opacity = (sh.tip.material.userData.baseOpacity ?? 0.7) * (0.55 + 0.45 * Math.sin(t * 2.4 + sh.seed));
    base.userData.update(dt, t); } };
  return g;
}

// Volcano: wireframe cone with contour rings, rising ember particles and a pulsing lava glow
function buildVolcano() {
  const g = new THREE.Group();
  const R = 1.05, rTop = 0.26, Hh = 1.2, LAYERS = 7;
  const fill = new THREE.Mesh(new THREE.ConeGeometry(R, Hh, 28, 1, true), meshMat("#ff5a2a", 0.06));
  fill.position.y = Hh / 2 - 0.55; g.add(fill);
  for (let i = 0; i <= LAYERS; i++) { const u = i / LAYERS, y = -0.55 + u * Hh, r = R + (rTop - R) * u;
    const pts2 = []; for (let j = 0; j < 40; j++) { const a0 = (j / 40) * Math.PI * 2, a1 = ((j + 1) / 40) * Math.PI * 2;
      pts2.push(Math.cos(a0) * r, y, Math.sin(a0) * r, Math.cos(a1) * r, y, Math.sin(a1) * r); }
    g.add(linesFrom(pts2, i === LAYERS ? "#ffb347" : "#ff7a1a", i === LAYERS ? 0.9 : 0.45)); }
  const ribs = [];
  for (let j = 0; j < 8; j++) { const a = (j / 8) * Math.PI * 2;
    ribs.push(Math.cos(a) * R, -0.55, Math.sin(a) * R, Math.cos(a) * rTop, -0.55 + Hh, Math.sin(a) * rTop); }
  g.add(linesFrom(ribs, "#ff7a1a", 0.3));
  const lava = glowSprite("#ff5a2a", 0.55, 0.85); lava.position.y = -0.55 + Hh; g.add(lava);
  const smoke = glowSprite("#ffb347", 0.9, 0.25); smoke.position.y = -0.55 + Hh + 0.3; g.add(smoke);
  const M = 70, ep = [], spd = [];
  for (let i = 0; i < M; i++) { const y = -0.55 + Hh + Math.random() * 0.9; spd.push(0.35 + Math.random() * 0.5);
    ep.push((Math.random() - 0.5) * 0.3, y, (Math.random() - 0.5) * 0.3); }
  const eg = new THREE.BufferGeometry(); eg.setAttribute("position", new THREE.Float32BufferAttribute(ep, 3));
  const embers = new THREE.Points(eg, ptsMat("#ffd27a", 0.03, 0.9)); embers.frustumCulled = false; g.add(embers);
  const base = buildProjector(1.05, 0.4, "#ff7a1a"); base.position.y = -0.95; g.add(base);
  g.userData = { label: "VOLCANO", radius: 1.4, update: (dt, t) => {
    g.rotation.y += dt * 0.06;
    const arr = eg.attributes.position.array;
    for (let i = 0; i < M; i++) { arr[i * 3 + 1] += dt * spd[i]; arr[i * 3] += Math.sin(t * 2 + i) * dt * 0.05;
      if (arr[i * 3 + 1] > 1.6) { arr[i * 3] = (Math.random() - 0.5) * 0.2; arr[i * 3 + 1] = -0.55 + Hh; arr[i * 3 + 2] = (Math.random() - 0.5) * 0.2; } }
    eg.attributes.position.needsUpdate = true;
    const p = 0.5 + 0.5 * Math.sin(t * 1.6);
    lava.material.opacity = (lava.material.userData.baseOpacity ?? 0.85) * (0.55 + 0.45 * p);
    lava.scale.setScalar(0.5 + 0.12 * p); smoke.scale.setScalar(0.9 + 0.1 * Math.sin(t * 0.8));
    base.userData.update(dt, t); } };
  return g;
}

// Atom: glowing nucleus + three tilted electron orbits with sprites sweeping ellipses
function buildAtom() {
  const g = new THREE.Group();
  const nuc = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 2), meshMat("#ffd24a", 0.85)); g.add(nuc);
  const ng = glowSprite("#ffb000", 0.5, 0.85); g.add(ng);
  const nucleonPts = []; for (let i = 0; i < 30; i++) nucleonPts.push(rand(-0.13, 0.13), rand(-0.13, 0.13), rand(-0.13, 0.13));
  g.add(ptsFrom(nucleonPts, "#fff1b8", 0.02, 0.7));
  const orbits = [];
  for (let i = 0; i < 3; i++) { const tilt = new THREE.Group();
    tilt.rotation.set(i * Math.PI / 3, i * 1.1, 0.35 * (i - 1)); g.add(tilt);
    const a = 0.85, b = 0.85 * (0.55 + i * 0.08), col = ["#5ff0ff", "#ff7ae0", "#7dffc0"][i], seg = 72, lp = [];
    for (let j = 0; j < seg; j++) { const a0 = (j / seg) * Math.PI * 2, a1 = ((j + 1) / seg) * Math.PI * 2;
      lp.push(Math.cos(a0) * a, Math.sin(a0) * b, 0, Math.cos(a1) * a, Math.sin(a1) * b, 0); }
    tilt.add(linesFrom(lp, col, 0.5));
    const e = glowSprite(col, 0.12, 1); tilt.add(e);
    orbits.push({ a, b, e, spd: 1.4 - i * 0.3, ph: i * 2.1 }); }
  const base = buildProjector(0.6, 0.5, "#5ff0ff"); base.position.y = -1.15; g.add(base);
  g.userData = { label: "ATOM", radius: 1.15, update: (dt, t) => {
    for (const o of orbits) { const a = t * o.spd + o.ph; o.e.position.set(Math.cos(a) * o.a, Math.sin(a) * o.b, 0); }
    nuc.rotation.y += dt * 0.6; ng.scale.setScalar(0.5 + 0.04 * Math.sin(t * 3.1)); base.userData.update(dt, t); } };
  return g;
}

// ── subject → kind automap (used for "spawn:auto|<subject words>") ──────
const KW_KINDS = [
  [/black ?hole|event horizon|singularity|wormhole/i, "blackhole"],
  [/galaxy|milky ?way|andromeda|nebula|cosmos/i, "galaxy"],
  [/city|skyline|town|metropolis|buildings|urban/i, "city"],
  [/tesseract|hypercube|4d|fourth dimension|dimension/i, "tesseract"],
  [/dna|gene|genetic|genome|helix/i, "dna"],
  [/rocket|spacecraft|launch|missile|shuttle/i, "rocket"],
  [/molecul|chemistry|compound|bond|molecular/i, "molecule"],
  [/heart|love|cardiac|cardio/i, "heart"],
  [/knot|torus/i, "torus"],
  [/graph|chart|data|bar|statistic|plot|analytics/i, "chart"],
  [/crystal|gem|diamond|quartz|mineral/i, "crystal"],
  [/volcano|lava|eruption|magma|volcanic/i, "volcano"],
  [/planet|solar|space|orbit|universe|star|astronomy|mars|jupiter|saturn/i, "solar"],
  [/brain|neural|ai|mind|intelligence|synapse/i, "brain"],
  [/earth|world|globe|map|country|continent|geograph/i, "globe"],
  [/robot|android|bot|droid|humanoid/i, "robot"],
  [/engine|motor|gear|turbine|machine|piston/i, "engine"],
  [/architecture|system|network|software|app|pipeline|stack/i, "arch"],
];
// physics/quantum words resolve to the dedicated atom model; everything else → core
export function autoKind(subject) {
  const s = String(subject || "");
  if (/physic|quantum|atom|electron|proton|neutron|nucleus/i.test(s)) return "atom";
  for (const [re, kind] of KW_KINDS) if (re.test(s)) return kind;
  return "core";
}

// ── hologram tint ("spawn:kind|label|colour") ──────────────────────────
// Named hues; saturation is pushed toward the colour, lightness of each part is kept.
const TINTS = { red: 0.99, orange: 0.075, yellow: 0.135, green: 0.36, teal: 0.465, cyan: 0.5,
                blue: 0.62, violet: 0.76, magenta: 0.86, white: null, rainbow: "cycle" };
export function tintObject(obj, colour) {
  if (!colour || colour === "none") return;
  const hue = TINTS[colour];
  if (hue === undefined) return;                       // unknown colour → keep default look
  const items = [];
  obj.traverse(o => {
    if (o.userData && o.userData.noMaterialize) return;   // label sprites keep their readable colour
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      const c = m.color || (m.uniforms && m.uniforms.uC && m.uniforms.uC.value);
      if (c && c.isColor) items.push({ m, c });
    }
  });
  if (!items.length) return;
  for (const it of items) {
    const hsl = {}; it.c.getHSL(hsl);
    it.m.userData.tintBase = { h: hsl.h, s: hsl.s, l: hsl.l };
    if (hue === "cycle") continue;                     // rainbow handled in the update hook below
    if (hue === null) it.c.setHSL(0, Math.min(hsl.s, 0.12), Math.max(hsl.l, 0.75));   // white = pale glow
    else it.c.setHSL(hue, Math.min(1, hsl.s * 1.05), hsl.l);
  }
  if (hue === "cycle") {                               // slow hue rotation inside the object's own update
    const prev = obj.userData.update;
    obj.userData.update = (dt, t) => {
      if (prev) prev(dt, t);
      for (const it of items) { const b = it.m.userData.tintBase || { h: 0, s: 0.8, l: 0.6 };
        it.c.setHSL((t * 0.07 + b.l * 0.5 + (it.m.userData.tintPhase || 0)) % 1, Math.max(b.s, 0.7), b.l); }
    };
    items.forEach((it, i) => { it.m.userData.tintPhase = i * 0.09; });
  }
}



// ── v2.8: AI-designed models ("make me a 3D model of …") ─────────────────
// Same part conventions as actions/model_maker.py: unit primitives, size = [x,y,z] scale,
// rot = Euler XYZ in degrees, Y up, model standing on y = 0.
const PRIM_GEO = {};
function primGeo(shape) {
  if (PRIM_GEO[shape]) return PRIM_GEO[shape];
  let g;
  switch (shape) {
    case "sphere": g = new THREE.SphereGeometry(0.5, 24, 16); break;
    case "cylinder": g = new THREE.CylinderGeometry(0.5, 0.5, 1, 28); break;
    case "cone": g = new THREE.ConeGeometry(0.5, 1, 28); break;
    case "pyramid": g = new THREE.ConeGeometry(0.5, 1, 4); break;
    case "torus": g = new THREE.TorusGeometry(0.375, 0.125, 14, 40); g.rotateX(-Math.PI / 2); break;
    case "wedge": {
      const sh = new THREE.Shape(); sh.moveTo(-0.5, -0.5); sh.lineTo(0.5, -0.5); sh.lineTo(0, 0.5); sh.closePath();
      g = new THREE.ExtrudeGeometry(sh, { depth: 1, bevelEnabled: false }); g.translate(0, 0, -0.5); break;
    }
    default: g = new THREE.BoxGeometry(1, 1, 1);
  }
  PRIM_GEO[shape] = g; return g;
}
export function buildDesign(design) {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const parts = Array.isArray(design?.parts) ? design.parts.slice(0, 160) : [];
  for (const p of parts) {
    const geo = primGeo(String(p.shape || "box"));
    const col = new THREE.Color(/^#[0-9a-f]{6}$/i.test(p.color || "") ? p.color : CY);
    const hsl = {}; col.getHSL(hsl); col.setHSL(hsl.h, hsl.s < 0.08 ? 0.35 : Math.max(hsl.s, 0.6), Math.min(0.6, Math.max(hsl.l, 0.42)));   // glowing hologram tones; greys/whites turn soft cyan-white
    const solid = new THREE.Mesh(geo, meshMat(col, 0.07));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), lineMat(col, 0.7));
    const node = new THREE.Group(); node.add(solid, edges);
    const sz = p.size || [1, 1, 1], ps = p.pos || [0, 0, 0], r = p.rot || [0, 0, 0], d = Math.PI / 180;
    node.scale.set(sz[0] || 1, sz[1] || 1, sz[2] || 1); node.position.set(ps[0] || 0, ps[1] || 0, ps[2] || 0);
    node.rotation.set((r[0] || 0) * d, (r[1] || 0) * d, (r[2] || 0) * d, "XYZ");
    body.add(node);
  }
  // fit: largest side → 2.0 units, centred, standing on the projector pad at y = -1
  const box = new THREE.Box3().setFromObject(body), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const k = 2.0 / Math.max(size.x, size.y, size.z, 1e-3);
  body.scale.setScalar(k); body.position.set(-c.x * k, -1.0 - box.min.y * k, -c.z * k);
  // scan plane that sweeps up and down through the model
  const scan = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), new THREE.ShaderMaterial({
    uniforms: { uC: { value: new THREE.Color("#7ff6ff") }, uOp: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uC; uniform float uOp; varying vec2 vP; void main(){ float r = length(vP)/1.3; float grid = step(.92, fract(vP.x*10.)) + step(.92, fract(vP.y*10.));
      gl_FragColor = vec4(uC, (1.-smoothstep(.6,1.,r)) * (.10 + .25*grid) * uOp); }` }));
  scan.rotation.x = -Math.PI / 2; scan.userData.noMaterialize = true; g.add(scan);
  const base = buildProjector(0.95, 0.7, "#3ff0ff"); base.position.y = -1.0; g.add(base);
  g.userData = { label: String(design?.name || "MODEL").toUpperCase().slice(0, 40), radius: 1.4, update: (dt, t) => {
    base.userData.update(dt, t); body.rotation.y += dt * 0.35;
    const h = (Math.sin(t * 0.9) * 0.5 + 0.5); scan.position.y = -1.0 + h * 2.05; scan.material.uniforms.uOp.value = 0.35 + 0.65 * Math.sin(h * Math.PI); } };
  return g;
}


// ── v2.8 heavy holograms: galaxy, black hole, city, tesseract ─────────────
function buildGalaxy() {
  const g = new THREE.Group(), spin = new THREE.Group(); g.add(spin);
  const N = 9000, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const arm = i % 3, r = Math.pow(Math.random(), 0.6) * 1.35, a = arm * (Math.PI * 2 / 3) + r * 3.2 + (Math.random() - 0.5) * 0.5 / (r + 0.3);
    const y = (Math.random() - 0.5) * 0.12 * (1.4 - r);
    pos.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
    c.setHSL(0.58 + r * 0.25 + Math.random() * 0.05, 0.85, 0.55 + (1.35 - r) * 0.25); col.set([c.r, c.g, c.b], i * 3);
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const stars = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.018, vertexColors: true, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
  spin.add(stars);
  const coreGlow = glowSprite("#ffe6b0", 0.9, 1); spin.add(coreGlow);
  spin.rotation.x = 0.45; spin.position.y = 0.15;
  const base = buildProjector(0.8, 0.6, "#8f7bff"); base.position.y = -1.0; g.add(base);
  g.userData = { label: "SPIRAL GALAXY", radius: 1.45, update: (dt, t) => { spin.rotation.y += dt * 0.25; coreGlow.scale.setScalar(0.9 + 0.08 * Math.sin(t * 2)); base.userData.update(dt, t); } };
  return g;
}

function buildBlackHole() {
  const g = new THREE.Group(), tilt = new THREE.Group(); tilt.rotation.x = 1.15; tilt.position.y = 0.15; g.add(tilt);
  const hole = new THREE.Mesh(new THREE.SphereGeometry(0.32, 40, 24), new THREE.MeshBasicMaterial({ color: "#000000" }));
  hole.userData.noMaterialize = true; g.add(hole); hole.position.y = 0.15;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.33, 0.4, 96), meshMat("#ffd8a0", 0.9)); ring.lookAt(0, 0, 1); hole.add(ring);   // photon ring, always facing the viewer
  const N = 7000, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), seed = new Float32Array(N), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const r = 0.42 + Math.pow(Math.random(), 1.8) * 0.95, a = Math.random() * Math.PI * 2;
    pos.set([Math.cos(a) * r, (Math.random() - 0.5) * 0.03, Math.sin(a) * r], i * 3); seed[i] = r;
    c.setHSL(0.07 - (r - 0.42) * 0.05, 1, 0.7 - (r - 0.42) * 0.35); col.set([c.r, c.g, c.b], i * 3);
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const disk = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.02, vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
  tilt.add(disk);
  const lens = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.05, 12, 96), meshMat("#ffb060", 0.35)); hole.add(lens);   // lensed back of the disk
  const base = buildProjector(0.8, 0.6, "#ff9b40"); base.position.y = -1.0; g.add(base);
  g.userData = { label: "BLACK HOLE", radius: 1.45, update: (dt, t) => {
    const p = disk.geometry.attributes.position, a = p.array;
    for (let i = 0; i < N; i++) { const r = seed[i], w = dt * 1.6 / (r * Math.sqrt(r)), x = a[i * 3], z = a[i * 3 + 2], cs = Math.cos(w), sn = Math.sin(w); a[i * 3] = x * cs - z * sn; a[i * 3 + 2] = x * sn + z * cs; }
    p.needsUpdate = true; lens.rotation.z += dt * 0.2; ring.material.opacity = (ring.material.userData.baseOpacity ?? 0.9) * (0.8 + 0.2 * Math.sin(t * 5)); base.userData.update(dt, t); } };
  return g;
}

function buildCity() {
  const g = new THREE.Group(), city = new THREE.Group(); g.add(city);
  const lines = [], fills = [], winPts = [];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let x = -5; x <= 5; x++) for (let z = -5; z <= 5; z++) {
    const d = Math.hypot(x, z); if (d > 5.4 || rnd() < 0.18) continue;
    const w = 0.13, h = 0.15 + rnd() * (1.6 - d * 0.22) * (rnd() < 0.12 ? 1.6 : 1), px = x * 0.2, pz = z * 0.2;
    const bx = new THREE.BoxGeometry(w, h, w); bx.translate(px, h / 2, pz);
    lines.push(new THREE.EdgesGeometry(bx)); fills.push(bx);
    for (let k = 0; k < h * 14; k++) if (rnd() < 0.5) winPts.push(px + (rnd() < 0.5 ? -1 : 1) * w * 0.51, 0.05 + rnd() * (h - 0.08), pz + (rnd() - 0.5) * w);
  }
  const merge = (arr) => {            // flatten (indexed → triangle soup) and concatenate
    const srcs = arr.map(a => (a.index ? a.toNonIndexed() : a).attributes.position.array);
    const out = new Float32Array(srcs.reduce((n, a) => n + a.length, 0)); let o = 0;
    srcs.forEach(a => { out.set(a, o); o += a.length; }); return out; };
  city.add(linesFrom(merge(lines), "#6ff3ff", 0.45));
  const fg = new THREE.BufferGeometry(); fg.setAttribute("position", new THREE.Float32BufferAttribute(merge(fills), 3));
  city.add(new THREE.Mesh(fg, meshMat("#2aa8ff", 0.012)));
  const windows = ptsFrom(winPts, "#ffd27a", 0.025, 0.9); city.add(windows);
  const sweep = new THREE.Mesh(new THREE.RingGeometry(0.02, 1.15, 64, 1, 0, 0.5), meshMat("#7ff6ff", 0.25)); sweep.rotation.x = -Math.PI / 2; sweep.position.y = 0.01; city.add(sweep);
  city.position.y = -0.98;
  const base = buildProjector(0.95, 0.5, "#3ff0ff"); base.position.y = -1.0; g.add(base);
  g.userData = { label: "HOLO CITY", radius: 1.4, update: (dt, t) => { city.rotation.y += dt * 0.12; sweep.rotation.z -= dt * 1.4;
    windows.material.opacity = (windows.material.userData.baseOpacity ?? 0.9) * (0.75 + 0.25 * Math.sin(t * 1.7)); base.userData.update(dt, t); } };
  return g;
}

function buildTesseract() {
  const g = new THREE.Group();
  const V = []; for (let i = 0; i < 16; i++) V.push([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1]);
  const E = []; for (let i = 0; i < 16; i++) for (let b = 0; b < 4; b++) { const j = i ^ (1 << b); if (j > i) E.push([i, j]); }
  const pos = new Float32Array(E.length * 6), geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const edges = new THREE.LineSegments(geo, lineMat("#9fe8ff", 0.95)); g.add(edges);
  const vp = new Float32Array(48), vg = new THREE.BufferGeometry(); vg.setAttribute("position", new THREE.BufferAttribute(vp, 3));
  const verts = new THREE.Points(vg, ptsMat("#ff7ae0", 0.09, 1)); g.add(verts);
  const proj = (v, a, b) => {           // rotate in the XW and ZW planes, then perspective-project 4D → 3D
    let [x, y, z, w] = v; let c = Math.cos(a), s = Math.sin(a); [x, w] = [x * c - w * s, x * s + w * c];
    c = Math.cos(b); s = Math.sin(b); [y, z] = [y * c - z * s, y * s + z * c];
    c = Math.cos(a * 0.7); s = Math.sin(a * 0.7); [z, w] = [z * c - w * s, z * s + w * c];
    const k = 1.9 / (3 - w) * 0.55; return [x * k, y * k + 0.15, z * k];
  };
  const write = (a, b) => {
    const P = V.map(v => proj(v, a, b));
    E.forEach(([i, j], e) => { pos.set(P[i], e * 6); pos.set(P[j], e * 6 + 3); });
    P.forEach((p, i) => vp.set(p, i * 3)); geo.attributes.position.needsUpdate = true; vg.attributes.position.needsUpdate = true;
    geo.computeBoundingSphere(); vg.computeBoundingSphere();
  };
  write(0, 0);
  const base = buildProjector(0.75, 0.6, "#ff7ae0"); base.position.y = -1.0; g.add(base);
  g.userData = { label: "TESSERACT", radius: 1.3, update: (dt, t) => { write(t * 0.6, t * 0.33); edges.rotation.y += dt * 0.15; verts.rotation.y = edges.rotation.y; base.userData.update(dt, t); } };
  return g;
}

// ═════════════════════════════════════════════════════════════════════════
export class HoloObjects {
  constructor(scene, camera, sys) {
    this.scene = scene; this.camera = camera; this.sys = sys;
    this.group = new THREE.Group(); this.group.name = "holoObjects"; scene.add(this.group);
    this.items = []; this.selected = null; this.hovered = null; this.t = 0;
    this.ray = new THREE.Raycaster(); this.drag = null;
    this.selRing = new THREE.Mesh(new THREE.RingGeometry(0.98, 1, 96), new THREE.MeshBasicMaterial({ color: "#ff5ad8", transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.hoverRing = new THREE.Mesh(new THREE.RingGeometry(0.985, 1, 96), new THREE.MeshBasicMaterial({ color: "#7fe9ff", transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    scene.add(this.selRing, this.hoverRing);
    this.label = new TextSprite({ font: "700 28px Orbitron, sans-serif", color: "#f0dcff", width: 512, height: 56, scale: 0.2 });
    scene.add(this.label.sprite);
  }

  // spec: "kind" · "kind|Custom Label" · "auto|subject words" (kind picked by autoKind)
  //       optional 3rd segment "kind|label|colour" tints the hologram (see tintObject)
  spawn(spec) {
    const parts = String(spec || "").split("|");
    let kind = parts[0].trim();
    const labelText = (parts[1] || "").trim() || null;
    const colour = (parts[2] || "").trim().toLowerCase() || null;
    if (kind === "auto" || !OBJECT_KINDS[kind]) {
      const mapped = autoKind(labelText || kind);
      kind = mapped === "auto" ? "core" : mapped;
    }
    const def = OBJECT_KINDS[kind]; if (!def) return null;
    if (this.items.length >= 5) this.remove(this.items[0]);
    const obj = def.build();
    obj.userData.kind = kind;
    obj.userData.labelText = labelText || def.label;
    obj.userData.label = String(obj.userData.labelText).toUpperCase();   // selection label + spawn toast
    obj.userData.tint = colour;
    try { tintObject(obj, colour); } catch (e) { console.error("holo tint", e); }
    const slots = [[-1.9, 0.5], [1.9, 0.5], [-1.6, -1.2], [1.6, -1.2], [0, 1.5]];
    const used = new Set(this.items.map(o => o.userData.slot));
    const slot = slots.findIndex((_, i) => !used.has(i));
    obj.userData.slot = slot < 0 ? 0 : slot;
    const [x, y] = slots[obj.userData.slot];
    obj.position.set(x, y, 3.2); obj.scale.setScalar(0.7);
    this.group.add(obj); this.items.push(obj);
    this.sys.mat.materialize(obj, { count: 900, duration: 1.3 });
    this.select(obj);
    this.sys.emit("object", { action: "spawn", label: obj.userData.label });
    return obj;
  }
  // AI-designed model from actions/model_maker.py (python → ui.notify("holo_model", design))
  spawnDesign(design) {
    if (this.items.length >= 5) this.remove(this.items[0]);
    const obj = buildDesign(design);
    obj.userData.kind = "design"; obj.userData.labelText = design?.name || "Model";
    obj.userData.label = String(obj.userData.labelText).toUpperCase().slice(0, 40);
    const slots = [[-1.9, 0.5], [1.9, 0.5], [-1.6, -1.2], [1.6, -1.2], [0, 1.5]];
    const used = new Set(this.items.map(o => o.userData.slot));
    // designs prefer the left/centre slots: the right side sits behind the activity-log panel
    const slot = [0, 2, 4, 1, 3].find(i => !used.has(i)) ?? -1;
    obj.userData.slot = slot < 0 ? 0 : slot;
    const [x, y] = slots[obj.userData.slot];
    obj.position.set(x, y, 3.2); obj.scale.setScalar(0.85);
    this.group.add(obj); this.items.push(obj);
    this.sys.mat.materialize(obj, { count: 2200, duration: 1.8 });
    this.select(obj);
    this.sys.emit("object", { action: "spawn", label: obj.userData.label });
    return obj;
  }
  // place a hologram at an exact spot/scale (used by the workspace stage)
  spawnAt(kind, pos, scale = 1, { stage = false } = {}) {
    const def = OBJECT_KINDS[kind]; if (!def) return null;
    const obj = def.build();
    obj.userData.kind = kind; obj.userData.stage = stage; obj.userData.slot = -1;
    obj.userData.labelText = obj.userData.labelText || def.label;
    obj.userData.label = String(obj.userData.labelText).toUpperCase();
    obj.position.copy(pos); obj.scale.setScalar(scale);
    this.group.add(obj); this.items.push(obj);
    this.sys.mat.materialize(obj, { count: 1400, duration: 1.1 });
    return obj;
  }
  remove(obj) {
    if (!obj) return;
    this.items = this.items.filter(o => o !== obj);
    if (this.selected === obj) this.selected = null;
    if (this.hovered === obj) this.hovered = null;
    this.sys.mat.dematerialize(obj, { count: 600, duration: 0.8, onDone: () => disposeObject(obj) });
  }
  clear() { [...this.items].forEach(o => this.remove(o)); }
  select(obj) { this.selected = obj; }

  _rayFrom(x, y) {
    const ndc = new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera); return this.ray.ray;
  }
  pick(x, y) {
    const ray = this._rayFrom(x, y); let best = null, bestD = 1e9;
    for (const o of this.items) {
      if (!o.visible) continue;                                  // hidden while the workspace is open
      const c = o.getWorldPosition(new THREE.Vector3()), r = o.userData.radius * o.scale.x;
      const d = ray.distanceSqToPoint(c);
      if (d <= r * r) { const along = c.distanceTo(this.camera.position); if (along < bestD) { bestD = along; best = o; } }
    }
    return best;
  }
  hover(x, y) { this.hovered = x == null ? null : this.pick(x, y); return this.hovered; }

  beginDrag(obj, x, y) {
    this.select(obj);
    const ray = this._rayFrom(x, y), c = obj.position.clone();
    const dist = c.clone().sub(ray.origin).dot(ray.direction);
    const hit = ray.origin.clone().addScaledVector(ray.direction, dist);
    this.drag = { obj, dist, offset: c.sub(hit) };
  }
  dragTo(obj, x, y) {
    if (!this.drag || this.drag.obj !== obj) return;
    const ray = this._rayFrom(x, y);
    const target = ray.origin.clone().addScaledVector(ray.direction, this.drag.dist).add(this.drag.offset);
    obj.userData.target = target;
  }
  endDrag() { this.drag = null; }
  rotateBy(obj, angle) {                       // twist around the camera's viewing axis (wrist roll)
    const axis = this.camera.getWorldDirection(new THREE.Vector3());
    obj.rotateOnWorldAxis(axis, angle);
  }
  rotateXY(obj, dx, dy) { obj.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), dx); obj.rotateOnWorldAxis(new THREE.Vector3(1, 0, 0), dy); }
  setScale(obj, s) { obj.scale.setScalar(clamp(s, 0.3, 3)); }

  update(dt) {
    this.t += dt;
    for (const o of this.items) {
      try { o.userData.update?.(dt * (Anim.reduced ? 0.4 : 1) * Anim.speed, this.t); } catch (e) { console.error("holo object", e); o.userData.update = null; }
      if (o.userData.target) { o.position.lerp(o.userData.target, 1 - Math.exp(-dt * 16)); }
    }
    const ring = (mesh, o, op) => {
      if (!o || !this.items.includes(o)) { mesh.material.opacity = damp(mesh.material.opacity, 0, 8, dt); return; }
      mesh.position.copy(o.getWorldPosition(new THREE.Vector3())); mesh.quaternion.copy(this.camera.quaternion);
      mesh.scale.setScalar(o.userData.radius * o.scale.x * (1.05 + 0.02 * Math.sin(this.t * 4)));
      mesh.material.opacity = damp(mesh.material.opacity, op, 8, dt);
    };
    ring(this.selRing, this.selected, this.drag ? 1 : 0.7);
    ring(this.hoverRing, this.hovered !== this.selected ? this.hovered : null, 0.6);
    const s = this.selected && this.items.includes(this.selected) ? this.selected : null;
    if (s) {
      const p = s.getWorldPosition(new THREE.Vector3());
      this.label.set(`${s.userData.label}${this.drag ? " · HELD" : ""}`);
      this.label.sprite.position.set(p.x, p.y - s.userData.radius * s.scale.x - 0.25, p.z);
      this.label.sprite.material.opacity = damp(this.label.sprite.material.opacity, 0.95, 6, dt);
    } else this.label.sprite.material.opacity = damp(this.label.sprite.material.opacity, 0, 6, dt);
  }
}
