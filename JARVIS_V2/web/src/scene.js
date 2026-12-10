// ═══════════════════════════════════════════════════════════════════════
//  J.A.R.V.I.S  ·  3D holographic core  (Three.js + bloom)
// ═══════════════════════════════════════════════════════════════════════
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { NOISE, FatLines, setFatResolution } from "./holo/util.js";
import { Anim } from "./holo/anim.js";
import { QualityManager } from "./holo/quality.js";
import { FaceHologram } from "./avatar.js";

// state → look & feel
export const PALETTE = {
  INITIALISING: { c1: "#7fb2ff", c2: "#0a2350", ring: "#7fb2ff", acc: "#7fb2ff", speed: 0.8, glow: 0.8 },
  STANDBY:      { c1: "#2f62ff", c2: "#040d2a", ring: "#2a55d8", acc: "#2a55d8", speed: 0.22, glow: 0.38 },
  LISTENING:    { c1: "#00d4ff", c2: "#00324d", ring: "#00e5ff", acc: "#00d4ff", speed: 1.0, glow: 1.0 },
  THINKING:     { c1: "#ffb000", c2: "#3a2000", ring: "#ffc640", acc: "#ffb000", speed: 2.6, glow: 1.1 },
  PROCESSING:   { c1: "#ffb000", c2: "#3a2000", ring: "#ffc640", acc: "#ffb000", speed: 2.2, glow: 1.05 },
  SPEAKING:     { c1: "#48ecff", c2: "#00405f", ring: "#ff8a1a", acc: "#48ecff", speed: 1.7, glow: 1.3 },
  MUTED:        { c1: "#ff2a55", c2: "#3a0010", ring: "#ff4d6d", acc: "#ff2a55", speed: 0.45, glow: 0.7 },
  TOOL:         { c1: "#56f0ff", c2: "#003a55", ring: "#ffb000", acc: "#56f0ff", speed: 2.1, glow: 1.15 },
  ERROR:        { c1: "#ff9f1a", c2: "#3a1a00", ring: "#ff5a2a", acc: "#ff9f1a", speed: 0.8, glow: 0.85 },
  OFFLINE:      { c1: "#4d6a85", c2: "#0a121a", ring: "#3a5068", acc: "#6f8ba6", speed: 0.25, glow: 0.32 },
  LINKING:      { c1: "#6aa8ff", c2: "#081d44", ring: "#8fc4ff", acc: "#6aa8ff", speed: 1.6, glow: 0.8 },
  // in-app research phases (driven by real backend status events)
  SEARCHING:    { c1: "#3dffc8", c2: "#003a33", ring: "#00d4ff", acc: "#3dffc8", speed: 2.0, glow: 1.1 },
  READING:      { c1: "#8fa2ff", c2: "#0d1650", ring: "#5ff0ff", acc: "#9fb0ff", speed: 1.6, glow: 1.05 },
  ANALYZING:    { c1: "#ffb000", c2: "#3a2000", ring: "#3dffc8", acc: "#ffc640", speed: 2.4, glow: 1.15 },
  PRESENTING:   { c1: "#a8f7ff", c2: "#00405f", ring: "#00ff9c", acc: "#7ff4ff", speed: 1.1, glow: 1.3 },
};

// ── colour themes ───────────────────────────────────────────────────────────
// Each theme re-colours the "personality" states; MUTED / ERROR / OFFLINE keep their meaning.
const BASE_PALETTE = JSON.parse(JSON.stringify(PALETTE));
const P = (c1, c2, ring, acc, speed, glow) => ({ c1, c2, ring, acc, speed, glow });
export const THEMES = {
  nebula: {
    label: "Plasma Nebula — Blue, Violet & Magenta",
    css: { bg: "#02010a", bgRgb: "2, 1, 10", surf: "12, 9, 38", input: "#07051c", solid: "#0b0826", text: "#e4ecff", dim: "#8d93d6", faint: "#3b3a7c",
           onPri: "#05031a", dust: "#a9bcff", sec: "176, 92, 255", nebula: 1,
           acc: { sys: "0, 229, 255", gest: "176, 110, 255", log: "70, 140, 255", file: "255, 80, 205", cmd: "60, 255, 214", research: "60, 255, 214" } },
    states: {
      INITIALISING: P("#6f9bff", "#0b0f48", "#b07cff", "#7fa8ff", 0.8, 0.8),
      STANDBY: P("#3b2fb0", "#07041c", "#5a2fb0", "#6a5cff", 0.22, 0.4),
      LISTENING: P("#2f8bff", "#0a0f4a", "#b05cff", "#4fc3ff", 1.0, 1.0),
      THINKING: P("#9b6bff", "#1a0a4a", "#4fc3ff", "#b48cff", 2.6, 1.1),
      PROCESSING: P("#9b6bff", "#1a0a4a", "#4fc3ff", "#b48cff", 2.2, 1.05),
      SPEAKING: P("#5fd0ff", "#0a1a5a", "#ff4fd8", "#7fd8ff", 1.7, 1.3),
      TOOL: P("#3ff0ff", "#062a4a", "#ff4fd8", "#3ff0ff", 2.1, 1.15),
      LINKING: P("#7f8bff", "#0d0f44", "#b07cff", "#8f9bff", 1.6, 0.8),
      SEARCHING: P("#3dffd6", "#033a3a", "#9b6bff", "#3dffd6", 2.0, 1.1),
      READING: P("#8fa2ff", "#0f1650", "#3dffd6", "#a0b0ff", 1.6, 1.05),
      ANALYZING: P("#c06bff", "#2a0a55", "#3ff0ff", "#c88cff", 2.4, 1.15),
      PRESENTING: P("#a8f0ff", "#0a2a5f", "#ff7ae0", "#b8f4ff", 1.1, 1.3),
    },
  },
  classic: { label: "Arc Blue (classic)", css: {}, states: {} },
  ironman: {
    label: "Iron Man — Crimson & Gold",
    css: { bg: "#070201", bgRgb: "7, 2, 1", surf: "26, 8, 4", input: "#120402", solid: "#1a0703", text: "#ffe9cc", dim: "#b98256", faint: "#5a3220", onPri: "#1a0700", dust: "#d2622a" },
    states: {
      INITIALISING: P("#ffb347", "#3a1400", "#ff6a3d", "#ffb347", 0.8, 0.8),
      STANDBY: P("#9c3a20", "#1a0503", "#7a2414", "#b5502e", 0.22, 0.4),
      LISTENING: P("#ffc23d", "#4a1600", "#ff4d2e", "#ffc23d", 1.0, 1.0),
      THINKING: P("#ff8a2a", "#3a0d00", "#ffd27a", "#ff9a3d", 2.6, 1.1),
      PROCESSING: P("#ff8a2a", "#3a0d00", "#ffd27a", "#ff9a3d", 2.2, 1.05),
      SPEAKING: P("#ffe08a", "#5a1a00", "#ff3b2e", "#ffd56a", 1.7, 1.3),
      MUTED: P("#8f9bb3", "#141a26", "#5c6680", "#c3cbe0", 0.45, 0.6),
      TOOL: P("#ffd27a", "#3a1400", "#ff4d2e", "#ffd27a", 2.1, 1.15),
      LINKING: P("#ff9f5a", "#2a0c00", "#ffc23d", "#ff9f5a", 1.6, 0.8),
      SEARCHING: P("#ffe66b", "#3a1a00", "#ff7a1a", "#ffe66b", 2.0, 1.1),
      READING: P("#ffb08a", "#3a0f05", "#ffd27a", "#ffc0a0", 1.6, 1.05),
      ANALYZING: P("#ff9a3d", "#3a1000", "#ffe66b", "#ffb347", 2.4, 1.15),
      PRESENTING: P("#fff1b8", "#5a2a00", "#ffc23d", "#fff1b8", 1.1, 1.3),
    },
  },
  emerald: {
    label: "Emerald Matrix",
    css: { bg: "#000704", bgRgb: "0, 7, 4", surf: "2, 22, 14", input: "#00110a", solid: "#03170f", text: "#c9ffe6", dim: "#4fa382", faint: "#1d5740", onPri: "#001a0e", dust: "#2fd08a" },
    states: {
      INITIALISING: P("#7dffc0", "#03301c", "#7dffc0", "#7dffc0", 0.8, 0.58),
      STANDBY: P("#1f8a5a", "#021a10", "#1a7a50", "#2fae74", 0.22, 0.29),
      LISTENING: P("#1fd98a", "#003322", "#00c9a7", "#2dffa0", 1.0, 0.72),
      THINKING: P("#d4ff3d", "#2a3a00", "#ffe066", "#d4ff3d", 2.6, 0.79),
      PROCESSING: P("#d4ff3d", "#2a3a00", "#ffe066", "#d4ff3d", 2.2, 0.76),
      SPEAKING: P("#7dffd0", "#004a36", "#ffd24a", "#7dffd0", 1.7, 0.94),
      TOOL: P("#5fffc0", "#00402e", "#d4ff3d", "#5fffc0", 2.1, 0.83),
      LINKING: P("#7dd8ff", "#06303f", "#7dffc0", "#7dd8ff", 1.6, 0.58),
      SEARCHING: P("#a8ff5a", "#1f3a00", "#2dffa0", "#a8ff5a", 2.0, 0.79),
      READING: P("#5affe6", "#003a36", "#a8ff5a", "#5affe6", 1.6, 0.76),
      ANALYZING: P("#e6ff5a", "#333a00", "#2dffa0", "#e6ff5a", 2.4, 0.83),
      PRESENTING: P("#d0fff0", "#00503a", "#2dffa0", "#b8ffe6", 1.1, 0.94),
    },
  },
  violet: {
    label: "Nebula Violet",
    css: { bg: "#04010a", bgRgb: "4, 1, 10", surf: "16, 6, 30", input: "#0b0316", solid: "#12061f", text: "#eedcff", dim: "#9a7cc0", faint: "#45305f", onPri: "#12001f", dust: "#a46bff" },
    states: {
      INITIALISING: P("#c4a0ff", "#1f0a40", "#c4a0ff", "#c4a0ff", 0.8, 0.8),
      STANDBY: P("#5a2fa8", "#0c041c", "#4a2690", "#7a4ad0", 0.22, 0.4),
      LISTENING: P("#b57aff", "#2a0a55", "#ff5ae0", "#c08cff", 1.0, 1.0),
      THINKING: P("#ff7ad8", "#40083a", "#ffb0f0", "#ff7ad8", 2.6, 1.1),
      PROCESSING: P("#ff7ad8", "#40083a", "#ffb0f0", "#ff7ad8", 2.2, 1.05),
      SPEAKING: P("#e0c4ff", "#3a1066", "#ff5ae0", "#d8b4ff", 1.7, 1.3),
      TOOL: P("#d0a8ff", "#2a0a55", "#ff7ad8", "#d0a8ff", 2.1, 1.15),
      LINKING: P("#8fb4ff", "#0a1a44", "#c4a0ff", "#8fb4ff", 1.6, 0.8),
      SEARCHING: P("#ff9aff", "#3a0a40", "#b57aff", "#ff9aff", 2.0, 1.1),
      READING: P("#a8c4ff", "#0f1a4a", "#ff9aff", "#b4caff", 1.6, 1.05),
      ANALYZING: P("#ff7ad8", "#40083a", "#c08cff", "#ff8ae0", 2.4, 1.15),
      PRESENTING: P("#f4e6ff", "#3a1066", "#ff5ae0", "#f0dcff", 1.1, 1.3),
    },
  },
  aurora: {
    label: "Aurora — Emerald, Teal & Rose",
    css: { bg: "#010904", bgRgb: "1, 9, 4", surf: "6, 26, 18", input: "#04150c", solid: "#07201a", text: "#d8ffee", dim: "#63b28f", faint: "#2a5c46",
           onPri: "#03170e", dust: "#5fffc0", sec: "0, 255, 170",
           acc: { sys: "0, 255, 170", gest: "60, 255, 140", log: "0, 220, 120", file: "255, 105, 180", cmd: "0, 230, 230", research: "90, 255, 200" } },
    states: {
      INITIALISING: P("#5fffc0", "#03301f", "#00e6c8", "#7dffd0", 0.8, 0.8),
      STANDBY: P("#1f7a58", "#02160e", "#1a6a50", "#2fae74", 0.22, 0.4),
      LISTENING: P("#00ffaa", "#003325", "#3cff9e", "#2dffc0", 1.0, 1.0),
      THINKING: P("#40ffbe", "#03402c", "#ff6ad8", "#5fffd0", 2.6, 1.1),
      PROCESSING: P("#40ffbe", "#03402c", "#ff6ad8", "#5fffd0", 2.2, 1.05),
      SPEAKING: P("#7dffe0", "#00493a", "#ff69b4", "#a8ffe8", 1.7, 1.3),
      TOOL: P("#00e6c8", "#003a38", "#5fffc0", "#2df0d8", 2.1, 1.15),
      LINKING: P("#6affd8", "#06302a", "#00ffaa", "#8fffe0", 1.6, 0.8),
      SEARCHING: P("#3cff9e", "#10401f", "#00e6c8", "#5dffbe", 2.0, 1.1),
      READING: P("#90ffca", "#0a3a26", "#00e6ff", "#a8ffd8", 1.6, 1.05),
      ANALYZING: P("#ff69b4", "#3a0a2e", "#00ffaa", "#ff8ad0", 2.4, 1.15),
      PRESENTING: P("#d8fff0", "#005040", "#00ffaa", "#b8ffe6", 1.1, 1.3),
    },
  },
  sunset: {
    label: "Sunset — Amber, Coral & Violet",
    css: { bg: "#0a0210", bgRgb: "10, 2, 16", surf: "30, 8, 26", input: "#170416", solid: "#200621", text: "#ffe6d8", dim: "#c08a7a", faint: "#5f3a4a",
           onPri: "#1a0310", dust: "#ff9a6a", sec: "255, 94, 120",
           acc: { sys: "255, 176, 0", gest: "255, 110, 90", log: "255, 94, 158", file: "200, 90, 255", cmd: "255, 200, 87", research: "255, 140, 66" } },
    states: {
      INITIALISING: P("#ffbf6a", "#3a1420", "#ff8a5a", "#ffc88a", 0.8, 0.8),
      STANDBY: P("#8a4a6a", "#1a0518", "#6a3a5f", "#a05a80", 0.22, 0.4),
      LISTENING: P("#ffb000", "#4a1a00", "#ff5e78", "#ffc857", 1.0, 1.0),
      THINKING: P("#ff6e5a", "#4a0f28", "#ffd27a", "#ff8e7a", 2.6, 1.1),
      PROCESSING: P("#ff6e5a", "#4a0f28", "#ffd27a", "#ff8e7a", 2.2, 1.05),
      SPEAKING: P("#ff8ed0", "#5a103a", "#ffd27a", "#ffa8e0", 1.7, 1.3),
      TOOL: P("#ff9a42", "#4a1400", "#ff5e9e", "#ffb46a", 2.1, 1.15),
      LINKING: P("#c85aff", "#2a0a4a", "#ff9a6a", "#d88aff", 1.6, 0.8),
      SEARCHING: P("#ff6eb4", "#3a0f2e", "#ffc23d", "#ff9ad8", 2.0, 1.1),
      READING: P("#ffab7a", "#3a1a20", "#ff6eb4", "#ffc8a0", 1.6, 1.05),
      ANALYZING: P("#ffd27a", "#4a2a00", "#c85aff", "#ffe6a8", 2.4, 1.15),
      PRESENTING: P("#ffe6d0", "#5a2038", "#ff8a5a", "#ffd8c0", 1.1, 1.3),
    },
  },
  prism: {
    label: "Prism — Full Spectrum",
    css: { bg: "#02010a", bgRgb: "2, 1, 10", surf: "12, 9, 38", input: "#07051c", solid: "#0b0826", text: "#f0f4ff", dim: "#9398d6", faint: "#3b3a7c",
           onPri: "#05031a", dust: "#cfe0ff", sec: "140, 80, 255", nebula: 1,
           acc: { sys: "255, 80, 80", gest: "255, 180, 0", log: "50, 220, 80", file: "0, 180, 255", cmd: "140, 80, 255", research: "255, 60, 200" } },
    states: {
      INITIALISING: P("#5ff0ff", "#0a2a4a", "#ff5ad8", "#7ff6ff", 0.8, 0.8),
      STANDBY: P("#3a5ab0", "#071026", "#2f8bff", "#5a7ad0", 0.22, 0.4),
      LISTENING: P("#00e5ff", "#002a4a", "#ff2ad8", "#4ff0ff", 1.0, 1.0),
      THINKING: P("#ffc800", "#3a2a00", "#00e5ff", "#ffd84a", 2.6, 1.1),
      PROCESSING: P("#d800ff", "#2a0a4a", "#ffc800", "#e84aff", 2.2, 1.05),
      SPEAKING: P("#ff2ad8", "#3a0a30", "#00ffd0", "#ff5ae0", 1.7, 1.3),
      TOOL: P("#00ffd0", "#003a3a", "#ff2ad8", "#3ff0e0", 2.1, 1.15),
      LINKING: P("#7f8bff", "#0d1044", "#00e5ff", "#8f9bff", 1.6, 0.8),
      SEARCHING: P("#3dffd6", "#033a3a", "#ffc800", "#3dffd6", 2.0, 1.1),
      READING: P("#00b4ff", "#0a1a4a", "#ff5ad8", "#4fc3ff", 1.6, 1.05),
      ANALYZING: P("#ff9a00", "#3a1a00", "#00e5ff", "#ffb84a", 2.4, 1.15),
      PRESENTING: P("#ffffff", "#1a2a5a", "#ffc800", "#e8f0ff", 1.1, 1.3),
    },
  },
};
export const DEFAULT_THEME = "nebula";
const BASE_CSS = { bg: "#00050a", bgRgb: "0, 5, 10", surf: "2, 16, 26", input: "#000c13", solid: "#03131d", text: "#bdf6ff", dim: "#4f8fa3", faint: "#1d4757", onPri: "#001018", dust: "#3aa8c8", sec: "", nebula: 0, acc: {} };
export function themeCSS(name) { return { ...BASE_CSS, ...((THEMES[name] || THEMES[DEFAULT_THEME]).css) }; }
function applyThemePalette(name) {
  const t = THEMES[name] || THEMES[DEFAULT_THEME];
  for (const k of Object.keys(BASE_PALETTE)) PALETTE[k] = { ...BASE_PALETTE[k], ...(t.states[k] || {}) };
}
export function savedTheme() {
  try { const t = localStorage.getItem("jarvis.theme"); if (t && THEMES[t]) return t; } catch {}
  return DEFAULT_THEME;
}
applyThemePalette(savedTheme());          // first frame already in the right colours

const INFLOW_STATES = new Set(["THINKING", "PROCESSING", "TOOL", "LINKING", "SEARCHING", "READING", "ANALYZING"]);
const SAT_STATES = new Set(["TOOL", "SEARCHING", "READING"]);




// test hook: ?dtcap=0.3 lets animations advance in real time under very slow software renderers
const DT_CAP = (() => { try { return Math.min(0.5, Number(new URLSearchParams(location.search).get("dtcap")) || 0.05); } catch { return 0.05; } })();
const WHITE = new THREE.Color(1, 1, 1), SUCCESS = new THREE.Color("#3dffc8");
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));

export class CoreScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = "INITIALISING";
    this.awake = true;
    this.mic = 0; this.out = 0; this.level = 0;
    this.speed = 0.8; this.glow = 0.8; this.time = 0;
    this.burst = 0; this.shock = []; this.flash = 0; this.inflow = 0; this.toolAmt = 0; this.rippleT = 0;
    this.systems = []; this.fxFocus = 0; this.focus = 0; this.ampMode = "live"; this.quietOut = 0; this.useBloom = true;
    this.rot = { x: 0.18, y: 0, vx: 0, vy: 0.0 };
    this.dragging = false; this.pointer = { x: 0, y: 0 };
    this.col = { c1: new THREE.Color(), c2: new THREE.Color(), ring: new THREE.Color(), acc: new THREE.Color() };
    this.tgt = { c1: new THREE.Color(), c2: new THREE.Color(), ring: new THREE.Color(), acc: new THREE.Color() };
    this._applyPalette("INITIALISING", true);

    const safe = sessionFlag("jarvis.gfx.safe");                    // set after a GPU reset → reload
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
    // which graphics chip draws the HUD? (shown in the Activity Log; "software" = no graphics card in use)
    this.gpu = "unknown";
    try {
      const gl = r.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info");
      this.gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || "unknown";
    } catch { /* keep unknown */ }
    this.gpuSoftware = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(this.gpu);
    this.gpuIntegrated = !this.gpuSoftware && /intel|uhd|iris|hd graphics|radeon\(tm\)|radeon graphics|vega \d|mali|adreno/i.test(this.gpu)
                         && !/arc\(tm\) a\d|arc a\d/i.test(this.gpu);
    this.gfxSafe = safe;
    // GPU reset (driver hiccup / overload): keep the page alive, let it restore, then render lighter
    this.contextLost = false; this.lostFor = 0;
    canvas.addEventListener("webglcontextlost", e => {
      e.preventDefault(); this.contextLost = true; this.lostFor = 0;
      try { this.onGfxEvent?.("lost"); } catch (err) { console.error(err); }
    }, false);
    canvas.addEventListener("webglcontextrestored", () => {
      this.contextLost = false;
      try { this.quality?.degrade(); this.resize(); this.onGfxEvent?.("restored"); } catch (err) { console.error(err); }
    }, false);
    r.setClearColor(0x00050a, 1);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x00050a, 0.035);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    this.camera.position.set(0, 0.35, 11.5);
    this.camZ = 11.5;

    this.root = new THREE.Group();          // rotates with drag / pinch
    this.scene.add(this.root);

    this._buildCore();
    this._buildRings();
    this._buildParticles();
    this._buildDust();
    this._buildFloor();
    this._buildHUDRing();
    this._buildShockwaves();
    this._buildSatellites();
    this._buildLightning();
    this._buildDials();
    this.avatar = new FaceHologram(this.scene);

    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.8, 0.42, 0.32);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.quality = new QualityManager((name, q) => this.applyQuality(name, q),
      { software: false, integrated: this.gpuIntegrated, forceLevel: null, initialMode: "ultra" });   // v2.6: full look from the first frame

    this._bindPointer();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.clock = new THREE.Clock();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  // ── builders ───────────────────────────────────────────────────────────
  _buildCore() {
    this.uCore = {
      uTime: { value: 0 }, uLevel: { value: 0 }, uGlow: { value: 1 }, uVeins: { value: 0.4 }, uDetail: { value: 1 },
      uC1: { value: this.col.c1 }, uC2: { value: this.col.c2 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uCore, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: NOISE + /* glsl */ `
        uniform float uTime, uLevel; varying vec3 vN; varying vec3 vV; varying float vNoise; varying vec3 vP;
        void main(){
          vP = position;
          float n  = snoise(normal*1.5 + vec3(uTime*.32));
          float n2 = snoise(normal*4.2 - vec3(uTime*.9));
          float d  = n*(.045 + uLevel*.30) + n2*(.012 + uLevel*.06);
          vec3 p = position + normal*d; vNoise = n;
          vec4 mv = modelViewMatrix*vec4(p,1.);
          vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix*mv; }`,
      fragmentShader: NOISE + /* glsl */ `
        uniform vec3 uC1, uC2; uniform float uGlow, uLevel, uTime, uVeins, uDetail; varying vec3 vN; varying vec3 vV; varying float vNoise; varying vec3 vP;
        void main(){
          float f = pow(1. - max(dot(vN, vV), 0.), 2.4);
          vec3 c = mix(uC2*.5, uC1, f) * (0.12 + f*0.95) * uGlow;
          c += uC1 * smoothstep(.35, .95, vNoise*.5+.5) * (.08 + uLevel*.55) * uGlow;
          // plasma fill: swirling fbm so the ball reads as dense energy, not a hollow shell
          float v1 = 0., v2 = 0.;
          if (uDetail > .5) {                                   // skipped on the "low" graphics level
            vec3 q = vP*1.7; q.y -= uTime*.5;
            float sw = fbm(q + vec3(uTime*.15, 0., -uTime*.1));
            c += mix(uC2, uC1*.8, sw*.5+.5) * smoothstep(-.1, .7, sw) * .14 * uGlow;
            // electric veins crawling over the surface (ridged noise → thin bright filaments)
            v1 = pow(1. - abs(snoise(vP*2.4 + vec3(0., uTime*.7, uTime*.35))), 16.);
            v2 = pow(1. - abs(snoise(vP*4.6 - vec3(uTime*.9, 0., uTime*.5))), 22.);
          }
          vec3 vein = mix(uC1, vec3(1.), .55) * (v1 + v2*.7) * uVeins * uGlow;
          c += vein;
          gl_FragColor = vec4(c, .12 + f*.6 + (v1 + v2)*.5*uVeins); }`,
    });
    this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(1.05, 48), mat);
    this.root.add(this.core);

    // energy heart
    this.heartMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    this.heart = new THREE.Mesh(new THREE.SphereGeometry(0.22, 32, 32), this.heartMat);
    this.root.add(this.heart);
    const halo = document.createElement("canvas"); halo.width = halo.height = 128;
    const g = halo.getContext("2d"); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(.25, "rgba(255,255,255,.35)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    this.haloMat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(halo), color: this.col.c1, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.halo = new THREE.Sprite(this.haloMat); this.halo.scale.setScalar(2.6);
    this.root.add(this.halo);

    // geodesic shell
    this.shellMat = new THREE.MeshBasicMaterial({ color: this.col.c1, wireframe: true, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false });
    this.shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1.45, 2), this.shellMat);
    this.root.add(this.shell);
    const vtx = new THREE.Points(new THREE.IcosahedronGeometry(1.45, 2),
      new THREE.PointsMaterial({ color: 0xffffff, size: 0.035, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.shellPts = vtx; this.shell.add(vtx);
  }

  _ringMat(segments, duty, opacity) {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uSeg: { value: segments }, uDuty: { value: duty }, uOp: { value: opacity },
                  uColor: { value: this.col.ring }, uSpin: { value: 0 } },
      vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform float uSeg, uDuty, uOp, uSpin; uniform vec3 uColor; varying vec2 vP;
        void main(){ float a = atan(vP.y, vP.x)/6.28318 + .5; float s = fract(a*uSeg + uSpin);
          float on = step(uDuty, s); if(on < .5) discard; gl_FragColor = vec4(uColor, uOp*.8); }`,
    });
  }

  _buildRings() {
    this.rings = [];
    const defs = [
      { r: 1.95, w: 0.035, seg: 3,  duty: 0.18, op: 0.95, tilt: [1.25, 0.0, 0.2],  spd: 0.18 },
      { r: 2.18, w: 0.012, seg: 64, duty: 0.45, op: 0.75, tilt: [1.25, 0.0, 0.2],  spd: -0.06 },
      { r: 2.45, w: 0.05,  seg: 5,  duty: 0.55, op: 0.55, tilt: [1.05, 0.5, -0.3], spd: -0.12 },
      { r: 2.75, w: 0.008, seg: 1,  duty: 0.0,  op: 0.35, tilt: [1.05, 0.5, -0.3], spd: 0.0 },
      { r: 1.7,  w: 0.02,  seg: 12, duty: 0.3,  op: 0.8,  tilt: [0.35, 1.2, 0.0],  spd: 0.25 },
      { r: 3.2,  w: 0.02,  seg: 2,  duty: 0.7,  op: 0.5,  tilt: [1.45, 0.0, 0.0],  spd: 0.05 },
    ];
    for (const d of defs) {
      const m = new THREE.Mesh(new THREE.RingGeometry(d.r, d.r + d.w, 256, 1), this._ringMat(d.seg, d.duty, d.op));
      const pivot = new THREE.Group(); pivot.rotation.set(...d.tilt); pivot.add(m);
      this.root.add(pivot);
      this.rings.push({ mesh: m, pivot, spd: d.spd, spin: Math.random() });
    }
  }

  _buildParticles() {
    const N = 4200;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3), a = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      const band = Math.random();
      const radius = band < 0.7 ? 2.0 + Math.pow(Math.random(), 1.6) * 1.9 : 1.2 + Math.random() * 3.6;
      const ang = Math.random() * Math.PI * 2;
      const y = (Math.random() - 0.5) * (band < 0.7 ? 0.18 : 2.8) * (1 + radius * 0.08);
      a.set([radius, ang, y, 0.4 + Math.random() * 0.9], i * 4);
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aData", new THREE.BufferAttribute(a, 4));
    this.uPart = { uTime: { value: 0 }, uSpeed: { value: 0 }, uBurst: { value: 0 }, uLevel: { value: 0 }, uInflow: { value: 0 },
                   uC1: { value: this.col.c1 }, uAcc: { value: this.col.ring }, uPix: { value: 1 } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uPart, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec4 aData; uniform float uTime, uSpeed, uBurst, uLevel, uPix, uInflow; varying float vA; varying float vMix;
        void main(){
          float r = aData.x * (1. + uBurst*1.6) + sin(uTime*1.7 + aData.y*6.)*uLevel*.12;
          float flow = fract(uTime*.32*aData.w + aData.y*.159);                 // THINKING: particles stream inward
          r = mix(r, r*(1. - .62*flow), uInflow);
          float a = aData.y + uSpeed * (.9 / (r*.55)) * aData.w;
          vec3 p = vec3(cos(a)*r, aData.z*(1. + uBurst), sin(a)*r);
          vec4 mv = modelViewMatrix*vec4(p,1.);
          gl_PointSize = (2.2 + aData.w*2.2) * uPix * (7.5 / -mv.z);
          vA = (0.35 + .65*fract(aData.y*13.7)) * (1. - uBurst*.6) * mix(1., smoothstep(.0, .25, 1.-flow)*1.3, uInflow); vMix = fract(aData.y*7.31);
          gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uC1, uAcc; varying float vA; varying float vMix;
        void main(){ vec2 c = gl_PointCoord - .5; float d = length(c); if(d > .5) discard;
          float s = smoothstep(.5, 0., d); vec3 col = mix(uC1, uAcc, step(.86, vMix));
          gl_FragColor = vec4(col, s*s*vA*.55); }`,
    });
    this.particles = new THREE.Points(g, m);
    this.particles.frustumCulled = false;
    this.particles.rotation.x = 0.28;
    this.root.add(this.particles);
  }

  _buildDust() {
    const N = 1400, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 14 + Math.random() * 40, t = Math.random() * Math.PI * 2, p = Math.acos(2 * Math.random() - 1);
      pos.set([r * Math.sin(p) * Math.cos(t), r * Math.cos(p) * 0.6, r * Math.sin(p) * Math.sin(t)], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x3aa8c8, size: 0.06, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.dust);
  }

  // deep-space backdrop: procedural nebula painted once on a canvas (cheap at runtime) + bright stars
  _buildSky() {
    const W = 768, H = 384, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const g = cv.getContext("2d"), img = g.createImageData(W, H), d = img.data;
    const P = new Uint8Array(512); for (let i = 0; i < 256; i++) P[i] = i;
    for (let i = 255; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [P[i], P[j]] = [P[j], P[i]]; }
    for (let i = 0; i < 256; i++) P[i + 256] = P[i];
    const fade = t => t * t * (3 - 2 * t);
    const vnoise = (x, y) => {           // tileable-in-x value noise
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const h = (a, b) => P[(P[(a & 255)] + (b & 255)) & 511] / 255;
      const u = fade(xf), v = fade(yf);
      return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
    };
    const fbm = (x, y) => { let s = 0, a = 0.5, f = 1; for (let o = 0; o < 5; o++) { s += a * vnoise(x * f, y * f); f *= 2.02; a *= 0.5; } return s; };
    const C1 = [70, 30, 170], C2 = [20, 60, 255], C3 = [200, 40, 160], C4 = [20, 160, 200];
    for (let y = 0; y < H; y++) {
      const band = Math.exp(-Math.pow((y / H - 0.5) / 0.28, 2));          // nebula concentrated near the horizon band
      for (let x = 0; x < W; x++) {
        const nx = x / W * 8, ny = y / H * 4;
        const n = fbm(nx, ny), m = fbm(nx + 5.2, ny + 1.3), k = fbm(nx * 2 + 9, ny * 2);
        const cloud = Math.max(0, n - 0.42) * 2.4 * band, wisp = Math.max(0, k - 0.55) * 2.0 * band;
        const i = (y * W + x) * 4;
        const mixA = m, mixB = Math.max(0, m - 0.5) * 2;
        for (let c = 0; c < 3; c++) {
          const base = C1[c] * (1 - mixA) + C2[c] * mixA;
          d[i + c] = Math.min(255, base * cloud + C3[c] * mixB * cloud * 0.8 + C4[c] * wisp * 0.6);
        }
        d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping;
    this.skyMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false, transparent: true, opacity: 0, toneMapped: false });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(80, 48, 24), this.skyMat);
    this.sky.renderOrder = -10;
    // stars are real points (crisp at any resolution) — painted into the low-res sky texture they were
    // magnified into soft grey squares
    const NS = 1600, sp = new Float32Array(NS * 3), sa = new Float32Array(NS * 2);
    for (let i = 0; i < NS; i++) {
      const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2, r = 76, q = Math.sqrt(1 - u * u);
      sp.set([r * q * Math.cos(t), r * u * 0.9, r * q * Math.sin(t)], i * 3);
      sa.set([Math.random() < 0.07 ? 1 : 0, Math.random()], i * 2);
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(sp, 3)); sg.setAttribute("aS", new THREE.BufferAttribute(sa, 2));
    this.uStars = { uTime: { value: 0 }, uOp: { value: 0 }, uPix: { value: 1 } };
    this.stars = new THREE.Points(sg, new THREE.ShaderMaterial({ uniforms: this.uStars, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: `attribute vec2 aS; uniform float uTime, uPix; varying float vA; varying vec3 vC;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv;
          float tw = .65 + .35 * sin(uTime * (1. + aS.y * 2.5) + aS.y * 40.);
          gl_PointSize = (aS.x > .5 ? 2.6 : 1.3 + aS.y * .7) * uPix; vA = (aS.x > .5 ? 1. : .45 + aS.y * .4) * tw;
          vC = mix(vec3(.75, .82, 1.), aS.y > .8 ? vec3(1., .75, .95) : vec3(.6, .9, 1.), .5); }`,
      fragmentShader: `uniform float uOp; varying float vA; varying vec3 vC;
        void main(){ float d = length(gl_PointCoord - .5); if (d > .5) discard; gl_FragColor = vec4(vC, smoothstep(.5, .1, d) * vA * uOp); }` }));
    this.stars.renderOrder = -9; this.stars.frustumCulled = false; this.sky.add(this.stars);
    this.scene.add(this.sky);
  }

  _buildFloor() {
    this.uFloor = { uTime: { value: 0 }, uC: { value: this.col.c1 }, uOp: { value: 0.5 } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uFloor, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vW; void main(){ vW = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform float uTime, uOp; uniform vec3 uC; varying vec2 vW;
        float line(float x, float w){ float f = abs(fract(x - .5) - .5); return smoothstep(w, 0., f); }
        void main(){ vec2 p = vW*.9; p.y += uTime*.25;
          float g = max(line(p.x, .03), line(p.y, .03));
          float r = length(vW); float fade = smoothstep(18., 2., r);
          float ripple = smoothstep(.15, 0., abs(fract(r*.12 - uTime*.12) - .5))*.6;
          gl_FragColor = vec4(uC, (g*.55 + ripple*.25) * fade * uOp); }`,
    });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60, 1, 1), m);
    this.floor.rotation.x = -Math.PI / 2; this.floor.position.y = -3.3;
    this.scene.add(this.floor);
  }

  _buildHUDRing() {
    // camera-facing tick ring + reticle — the "iron-man HUD" look
    const pts = [];
    for (let i = 0; i < 180; i++) {
      const a = (i / 180) * Math.PI * 2, major = i % 15 === 0, r0 = 3.55, r1 = r0 + (major ? 0.22 : 0.08);
      pts.push(Math.cos(a) * r0, Math.sin(a) * r0, 0, Math.cos(a) * r1, Math.sin(a) * r1, 0);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    this.ticksMat = new THREE.LineBasicMaterial({ color: this.col.c1, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
    this.ticks = new THREE.LineSegments(g, this.ticksMat);
    this.scene.add(this.ticks);
    const arc = new THREE.RingGeometry(3.9, 3.93, 128, 1, 0, Math.PI * 0.55);
    this.arcMat = new THREE.MeshBasicMaterial({ color: this.col.ring, transparent: true, opacity: 0.7, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
    this.arc1 = new THREE.Mesh(arc, this.arcMat); this.arc2 = new THREE.Mesh(arc, this.arcMat);
    this.arc2.rotation.z = Math.PI;
    this.scene.add(this.arc1, this.arc2);
  }

  _buildShockwaves() {
    this.shockPool = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.98, 1.0, 128),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.visible = false; this.scene.add(m);
      this.shockPool.push({ m, t: 1, dur: 1, max: 6 });
    }
  }

  _buildSatellites() {
    // TOOL EXECUTION activity indicator: three nodes racing around the core on a segmented track
    this.sats = new THREE.Group(); this.root.add(this.sats);
    const tex = this.haloMat.map;
    this.satSprites = [0, 1, 2].map(i => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: "#ffd27a", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      s.scale.setScalar(0.32); this.sats.add(s); return s;
    });
    this.satTrack = new THREE.Mesh(new THREE.RingGeometry(1.68, 1.7, 128), this._ringMat(24, 0.5, 0));
    this.satTrack.rotation.x = Math.PI / 2; this.sats.add(this.satTrack);
  }

  // electric lightning inside the plasma ball (picture: blue sphere crackling with white arcs)
  _buildLightning() {
    this.bolts = new FatLines(520, { width: 2.0, vertexColors: true });
    this.boltsGlow = new FatLines(520, { width: 6.0, vertexColors: true, opacity: 0.18 });
    this.boltsGlow.pos = this.bolts.pos; this.boltsGlow.col = this.bolts.col;        // same geometry, wide soft pass
    this.boltsGlow.geom.setPositions(this.bolts.pos); this.boltsGlow.geom.setColors(this.bolts.col);
    this.root.add(this.boltsGlow.mesh, this.bolts.mesh);
    this.boltT = 0; this.boltAmt = 0.3;
  }
  _sparkBolts(amount, R) {
    const L = this.bolts, c1 = this.col.c1, c2 = this.col.ring;
    let n = 0;
    const put = (a, b, fa, fb) => {
      if (n >= L.max) return;
      const ca = 1 - fa * 0.75, cb = 1 - fb * 0.75;               // white-hot near the origin, fading to the core colour
      const mix = (c, f) => [1 - (1 - c.r) * f, 1 - (1 - c.g) * f, 1 - (1 - c.b) * f];
      const A = mix(fa > 0.6 ? c2 : c1, fa), B = mix(fb > 0.6 ? c2 : c1, fb);
      L.seg(n++, a.x, a.y, a.z, b.x, b.y, b.z, A[0] * ca * 1.4, A[1] * ca * 1.4, A[2] * ca * 1.4, B[0] * cb * 1.4, B[1] * cb * 1.4, B[2] * cb * 1.4);
    };
    const rnd = () => Math.random() * 2 - 1, v = new THREE.Vector3(), dir = new THREE.Vector3(), prev = new THREE.Vector3(), nx = new THREE.Vector3();
    const bolt = (start, end, segs, jit, f0, f1) => {
      prev.copy(start);
      for (let s = 1; s <= segs; s++) {
        const f = s / segs, j = jit * Math.sin(f * Math.PI);
        nx.lerpVectors(start, end, f).add(v.set(rnd() * j, rnd() * j, rnd() * j));
        put(prev, nx, f0 + (f1 - f0) * (s - 1) / segs, f0 + (f1 - f0) * f);
        if (s > 2 && s < segs - 1 && Math.random() < 0.18 && n < L.max - 8) {          // forked branch
          const bEnd = nx.clone().add(v.set(rnd(), rnd(), rnd()).multiplyScalar(R * 0.45));
          const keep = nx.clone(); bolt(keep, bEnd, 4, jit * 0.6, f0 + (f1 - f0) * f, 1); prev.copy(keep); continue;
        }
        prev.copy(nx);
      }
    };
    const count = 3 + Math.round(amount * 9);
    for (let b = 0; b < count; b++) {
      dir.set(rnd(), rnd(), rnd()).normalize();
      const start = dir.clone().multiplyScalar(R * Math.random() * 0.2);
      const end = dir.clone().applyAxisAngle(v.set(rnd(), rnd(), rnd()).normalize(), rnd() * 0.6).multiplyScalar(R * (0.85 + Math.random() * 0.3));
      bolt(start, end, 9, R * 0.17, 0, 1);
    }
    // arcs crawling over the surface
    const arcs = 1 + Math.round(amount * 3);
    for (let a = 0; a < arcs && n < L.max - 14; a++) {
      const d0 = new THREE.Vector3(rnd(), rnd(), rnd()).normalize(), d1 = d0.clone().add(v.set(rnd(), rnd(), rnd()).multiplyScalar(0.8)).normalize();
      prev.copy(d0).multiplyScalar(R * 1.02);
      for (let s = 1; s <= 12; s++) {
        const f = s / 12; nx.copy(d0).lerp(d1, f).normalize().multiplyScalar(R * (1.02 + Math.random() * 0.05)).add(v.set(rnd(), rnd(), rnd()).multiplyScalar(R * 0.035));
        put(prev, nx, 0.45, 0.55); prev.copy(nx);
      }
    }
    L.commit(n); this.boltsGlow.geom.instanceCount = n;
    this.boltsGlow.geom.attributes.instanceStart.data.needsUpdate = true;
    this.boltsGlow.geom.attributes.instanceColorStart.data.needsUpdate = true;
  }

  // flat HUD dial rings around the core (concentric segments, ticks and notches, counter-rotating)
  _buildDials() {
    this.dials = new THREE.Group(); this.scene.add(this.dials);
    const mk = (r, w, seg, duty, op, spd, colKey) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(r, r + w, 192, 1), this._ringMat(seg, duty, op));
      m.material.uniforms.uColor.value = this.col[colKey];
      this.dials.add(m); return { m, spd, baseOp: op };
    };
    this.dialRings = [
      mk(1.30, 0.012, 1, 0.0, 0.55, 0.0, "c1"),
      mk(1.42, 0.05, 3, 0.14, 0.75, 0.10, "ring"),
      mk(1.56, 0.008, 90, 0.5, 0.65, -0.05, "c1"),
      mk(1.70, 0.024, 2, 0.6, 0.6, -0.16, "ring"),
      mk(1.84, 0.006, 1, 0.0, 0.35, 0.0, "c1"),
      mk(2.02, 0.04, 6, 0.55, 0.4, 0.07, "c1"),
    ];
    const pts = [];
    for (let i = 0; i < 120; i++) {                                       // tick marks on the 1.84 ring
      const a = (i / 120) * Math.PI * 2, major = i % 10 === 0, r0 = 1.86, r1 = r0 + (major ? 0.1 : 0.04);
      pts.push(Math.cos(a) * r0, Math.sin(a) * r0, 0, Math.cos(a) * r1, Math.sin(a) * r1, 0);
    }
    const tg = new THREE.BufferGeometry(); tg.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    this.dialTicksMat = new THREE.LineBasicMaterial({ color: this.col.c1, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    this.dialTicks = new THREE.LineSegments(tg, this.dialTicksMat); this.dials.add(this.dialTicks);
    const tri = new THREE.Shape(); tri.moveTo(0, 0); tri.lineTo(-0.05, 0.09); tri.lineTo(0.05, 0.09); tri.lineTo(0, 0);
    this.notchMat = new THREE.MeshBasicMaterial({ color: this.col.ring, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.notches = new THREE.Group(); this.dials.add(this.notches);
    for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.ShapeGeometry(tri), this.notchMat); const a = i * Math.PI / 2;
      m.position.set(Math.cos(a) * 2.16, Math.sin(a) * 2.16, 0); m.rotation.z = a + Math.PI / 2; this.notches.add(m); }
    this.dialSpin = 0; this.waveT = 0;
  }

  // ── public API ─────────────────────────────────────────────────────────
  setState(s) {
    if (!PALETTE[s]) s = "LISTENING";
    if (!this.awake && s !== "STANDBY") return;   // stay dark while asleep
    this.state = s;
    this._applyPalette(s);
  }

  setAwake(awake) {
    const was = this.awake;
    this.awake = awake;
    if (!awake) { this.state = "STANDBY"; this._applyPalette("STANDBY"); }
    else if (!was) { this.state = "LISTENING"; this._applyPalette("LISTENING"); this.wakeBurst(); }
  }

  setLevels(mic, out) { this.mic = mic; this.out = out; }

  wakeBurst() {
    this.burst = 1;
    this.shockwave(this.col.c1, 9, 1.4);
    setTimeout(() => this.shockwave(this.col.ring, 7, 1.2), 180);
  }

  clapPulse() { this.shockwave(new THREE.Color("#ffd27a"), 5, 0.8); }
  gesturePulse() { this.shockwave(new THREE.Color("#ffb000"), 4, 0.7); }

  shockwave(color, max = 6, dur = 1) {
    const s = this.shockPool.find(p => p.t >= 1) || this.shockPool[0];
    s.t = 0; s.dur = dur; s.max = max; s.m.visible = true;
    s.m.material.color.copy(color instanceof THREE.Color ? color : new THREE.Color(color));
  }

  setHand() { /* hand visuals now live in the holographic system (holo/) */ }

  // avatar events
  requestPulse() { if (!Anim.reduced) this.shockwave(this.col.c1, 4.5, 0.9); this.burst = Math.max(this.burst, 0.22); }
  successFlash() { this.flash = 1; this.shockwave(new THREE.Color("#3dffc8"), 3.5, 0.8); }
  impact() { this.burst = Math.max(this.burst, 0.55); this.flash = Math.max(this.flash, 0.6); this.shockwave(new THREE.Color("#bff6ff"), 6, 0.9); }

  applyQuality(name, q) {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.useBloom = q.bloom;
    this.bloomScale = q.bloomScale || 1;
    this.particles.geometry.setDrawRange(0, Math.floor(4200 * q.particles));
    this.dust.geometry.setDrawRange(0, Math.floor(1400 * Math.max(0.4, q.particles)));
    this.uCore.uDetail.value = name === "low" ? 0 : 1;
    this.lowGfx = name === "low" || name === "minimal";
    this.fpsCap = q.fpsCap ?? 60;
    if (this.avatar) this.avatar.setDetail(q.particles);
    try { document.body.dataset.gfx = name; } catch { /* no DOM in tests */ }
    this.resize();
  }

  // ── internals ──────────────────────────────────────────────────────────
  _applyPalette(s, instant = false) {
    const p = PALETTE[s] || PALETTE.LISTENING;
    this.tgt.c1.set(p.c1); this.tgt.c2.set(p.c2); this.tgt.ring.set(p.ring); this.tgt.acc.set(p.acc);
    this.tgtSpeed = p.speed; this.tgtGlow = p.glow;
    if (instant) { for (const k of ["c1", "c2", "ring", "acc"]) this.col[k].copy(this.tgt[k]); this.speed = p.speed; this.glow = p.glow; }
  }

  setTheme(name) {
    applyThemePalette(name);
    const css = themeCSS(name);
    this.nebulaTarget = css.nebula ? 1 : 0;
    if (css.nebula && !this.sky) this._buildSky();
    try { this.renderer.setClearColor(new THREE.Color(css.bg), 1); } catch {}
    try { if (this.scene.fog) this.scene.fog.color.set(css.bg); } catch {}
    try { this.dust && this.dust.material.color.set(css.dust); } catch {}
    this._applyPalette(this.awake ? this.state : "STANDBY");
  }

  accentCSS() { return { hex: "#" + this.col.acc.getHexString(), rgb: [this.col.acc.r, this.col.acc.g, this.col.acc.b].map(v => Math.round(v * 255)).join(",") }; }

  _bindPointer() {
    let last = null;
    const hook = (type, e) => { try { return this.pointerHook ? this.pointerHook(type, e) : false; } catch (err) { console.error(err); return false; } };
    this.canvas.addEventListener("contextmenu", e => e.preventDefault());
    this.canvas.addEventListener("pointerdown", e => { this.canvas.setPointerCapture(e.pointerId); if (hook("down", e)) return; this.dragging = true; last = [e.clientX, e.clientY]; });
    this.canvas.addEventListener("pointerup", e => { hook("up", e); this.dragging = false; last = null; });
    this.canvas.addEventListener("pointermove", e => {
      this.pointer.x = (e.clientX / innerWidth) * 2 - 1; this.pointer.y = (e.clientY / innerHeight) * 2 - 1;
      if (hook("move", e)) return;
      if (this.dragging && last) {
        this.rot.vy += (e.clientX - last[0]) * 0.0035; this.rot.vx += (e.clientY - last[1]) * 0.0025;
        last = [e.clientX, e.clientY];
      }
    });
    this.canvas.addEventListener("wheel", e => { if (hook("wheel", e)) return; this.camZ = Math.min(17, Math.max(6.5, this.camZ + e.deltaY * 0.004)); }, { passive: true });
    this.canvas.addEventListener("dblclick", () => { this.camZ = 11.5; this.rot.vx = this.rot.vy = 0; this.rot.x = 0.18; this.wakeBurst(); });
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w, h);
    // glow chain at a fraction of the screen (it is a blur, so half size looks the same and costs ~4× less)
    const prB = this.renderer.getPixelRatio(), bs = this.bloomScale || 1;
    if (bs !== 1) this.bloom.setSize(Math.max(64, Math.round(w * prB * bs)), Math.max(64, Math.round(h * prB * bs)));
    this.camera.aspect = w / h;
    // keep the core comfortably framed on narrow windows
    this.camera.fov = w / h < 1.2 ? 50 : 40;
    this.camera.updateProjectionMatrix();
    setFatResolution(w, h);
    const pr = this.renderer.getPixelRatio();
    this.uPart.uPix.value = pr * (h / 900);
    this.pix = pr * (h / 900);
  }

  _loop(now) {
    requestAnimationFrame(this._loop);
    // frame pacing: never more than the level's cap (60, or 30 on "minimal"); 30 in standby.
    // 120/144 Hz screens used to render 2-2.4× more frames than needed.
    now = now || performance.now();
    const cap = (!this.awake && this.burst < 0.01) ? 30 : (this.fpsCap ?? 60);
    if (cap > 0 && this._lastFrame && now - this._lastFrame < 1000 / cap - 4) return;
    this._lastFrame = now;
    const rawDt = this.clock.getDelta();
    if (this.contextLost) {                                          // GPU reset in progress — nothing to draw
      this.lostFor += rawDt;
      if (this.lostFor > 6 && !this._stuckSent) { this._stuckSent = true; try { this.onGfxEvent?.("stuck"); } catch {} }
      return;
    }
    const dt = Math.min(rawDt, DT_CAP);
    this.time += dt;
    const t = this.time;
    this.quality.pause(!this.awake);
    this.quality.tick(rawDt);

    // smooth colours / speed / audio level
    for (const k of ["c1", "c2", "ring", "acc"]) this.col[k].lerp(this.tgt[k], 1 - Math.exp(-3.5 * dt));
    this.speed = damp(this.speed, this.tgtSpeed, 2.5, dt);
    this.glow = damp(this.glow, this.tgtGlow, 2.5, dt);
    // speaking amplitude: real playback level when available, otherwise a clearly-flagged estimate
    let raw = this.state === "SPEAKING" ? Math.max(this.out, this.mic * 0.3) : this.mic * (this.awake ? 1 : 0.15);
    if (this.state === "SPEAKING") {
      this.quietOut = this.out < 0.015 ? this.quietOut + dt : 0;
      this.ampMode = this.quietOut > 0.6 ? "estimated" : "live";
      if (this.ampMode === "estimated") raw = 0.3 + 0.22 * Math.abs(Math.sin(t * 7.3) * Math.sin(t * 2.1));
    } else this.ampMode = "live";
    this.level = damp(this.level, Math.min(0.85, raw * 1.2), raw > this.level ? 18 : 5, dt);
    this.burst = damp(this.burst, 0, 1.6, dt);
    this.flash = damp(this.flash, 0, 2.2, dt);
    this.inflow = damp(this.inflow, INFLOW_STATES.has(this.state) ? 1 : 0, 3, dt);
    this.toolAmt = damp(this.toolAmt, SAT_STATES.has(this.state) ? 1 : 0, 4, dt);
    const L = this.level;
    // hand effects active → the core steps back (dims) so the holograms read clearly
    this.focus = damp(this.focus, this.fxFocus, 4, dt);
    // speaking avatar (face hologram) takes the stage → the plasma core steps back behind it
    this.avatar.update(dt, { speaking: this.state === "SPEAKING" && this.awake && !this.wsOpen, level: this.level, state: this.state,
                             pointer: this.pointer, pix: this.pix, color: this.col.c1 });
    const av = this.avatar.vis;
    this.wsAmt = damp(this.wsAmt || 0, this.wsOpen ? 1 : 0, 3, dt);
    const dim = (1 - this.focus * 0.6) * (1 - av * 0.6) * (1 - this.wsAmt * 0.85);
    const coreDim = 1 - av * 0.96;
    // LISTENING: gentle outward ripples
    if (this.state === "LISTENING" && this.awake && !Anim.reduced) {
      this.rippleT -= dt; if (this.rippleT <= 0) { this.rippleT = 2.6; this.shockwave(this.col.c1, 3.2 + L * 2, 1.6); }
    }
    // TOOL: activity satellites
    this.sats.rotation.y += dt * 2.4; this.sats.rotation.x = 0.35;
    this.satSprites.forEach((sp, i) => { const a = t * 3.2 + i * 2.094; sp.position.set(Math.cos(a) * 1.69, 0, Math.sin(a) * 1.69); sp.material.opacity = this.toolAmt * 0.95; });
    this.satTrack.material.uniforms.uOp.value = this.toolAmt * 0.6; this.satTrack.material.uniforms.uSpin.value += dt * 1.5;
    this.uPart.uInflow.value = this.inflow;
    // core
    this.uCore.uTime.value = t * (0.6 + this.speed * 0.5);
    this.uCore.uLevel.value = L + this.burst * 0.4;
    this.uCore.uGlow.value = this.glow * dim * coreDim;
    const breathe = this.awake ? 1 : 0.92 + Math.sin(t * 1.4) * 0.05;
    const s = (1 + L * 0.16 + this.burst * 0.25) * breathe;
    this.core.scale.setScalar(s);
    this.heart.scale.setScalar(0.7 + L * 0.8 + Math.sin(t * 3) * 0.05 + this.burst);
    this.heartMat.opacity = (0.22 + this.glow * 0.2) * dim * coreDim;
    this.heartMat.color.copy(this.col.c1).lerp(WHITE, 0.65).lerp(SUCCESS, this.flash * 0.7);
    this.heart.scale.multiplyScalar(1 + this.flash * 0.6);
    this.haloMat.opacity = (0.04 + this.glow * 0.06 + L * 0.2) * dim * coreDim;
    this.halo.scale.setScalar(2.3 + L * 1.2 + this.burst * 2.5);
    this.shellMat.opacity = (0.04 + this.glow * 0.06 + L * 0.1) * dim * coreDim;
    this.shellPts.material.opacity = 0.45 * dim * coreDim;
    this.shell.rotation.y += dt * 0.08 * this.speed;
    this.shell.rotation.x += dt * 0.03 * this.speed;
    this.shell.scale.setScalar(1 + this.burst * 0.6 + L * 0.06);

    // rings
    for (const r of this.rings) {
      r.spin += dt * r.spd * this.speed;
      r.mesh.material.uniforms.uSpin.value = r.spin;
      r.mesh.rotation.z += dt * r.spd * 0.6 * this.speed;
      r.mesh.scale.setScalar(1 + this.burst * 0.35 + L * 0.05);
      r.mesh.material.uniforms.uOp.value = (r.baseOp ??= r.mesh.material.uniforms.uOp.value) * dim * 0.7;
    }

    // lightning: more, faster and brighter with voice level / thinking / tool use
    const busy = INFLOW_STATES.has(this.state) || this.state === "TOOL" ? 0.35 : 0;
    this.boltAmt = damp(this.boltAmt, Math.min(1, (this.awake ? 0.22 : 0.05) + L * 1.4 + busy + this.burst), 6, dt);
    this.boltT -= dt;
    if (this.boltT <= 0 && !Anim.reduced) { this._sparkBolts(this.boltAmt * (this.lowGfx ? 0.4 : 1), 1.0 * s); this.boltT = (0.12 - this.boltAmt * 0.075) * (this.lowGfx ? 2 : 1); }
    const flick = 0.75 + Math.random() * 0.25;
    this.bolts.mat.opacity = (0.25 + this.boltAmt * 0.75) * dim * coreDim * flick * (this.awake ? 1 : 0.4);
    this.boltsGlow.mat.opacity = this.lowGfx ? 0 : this.bolts.mat.opacity * 0.22;
    this.uCore.uVeins.value = (0.25 + this.boltAmt * 0.9) * (this.awake ? 1 : 0.3);

    // dial rings: calm when idle, faster while thinking, spinning hard during tool execution
    const dialSpeed = this.state === "TOOL" ? 5 : busy ? 2.2 : this.state === "SPEAKING" ? 1.4 : 1;
    this.dialSpin += dt * dialSpeed;
    this.dialRings.forEach((d, i) => {
      d.m.rotation.z += dt * d.spd * dialSpeed;
      d.m.material.uniforms.uOp.value = d.baseOp * dim * (this.awake ? 1 : 0.35) * (0.85 + L * 0.4);
    });
    this.dials.scale.setScalar(1 + L * 0.06 + this.burst * 0.3);
    this.dialTicks.rotation.z -= dt * 0.03 * dialSpeed; this.dialTicksMat.opacity = (0.3 + this.glow * 0.25) * dim;
    this.notches.rotation.z += dt * 0.22 * dialSpeed; this.notchMat.opacity = (0.5 + L * 0.5) * dim * (this.awake ? 1 : 0.3);
    // processing: energy waves pulse outward
    if (busy && this.awake && !Anim.reduced) { this.waveT -= dt; if (this.waveT <= 0) { this.waveT = 0.85; this.shockwave(this.col.ring, 3 + L * 2, 1.1); } }

    // particles
    this.uPart.uTime.value = t;
    this.uPart.uSpeed.value += dt * this.speed * 0.6;
    this.uPart.uBurst.value = this.burst;
    this.uPart.uLevel.value = L;

    // HUD ring / arcs face the camera
    this.tickAng = (this.tickAng || 0) - dt * 0.04 * this.speed;
    this.arcAng = (this.arcAng || 0) + dt * 0.35 * this.speed;
    this.ticksMat.opacity = 0.18 + this.glow * 0.18;
    this.arcMat.opacity = 0.25 + this.glow * 0.4;

    // floor + dust
    this.uFloor.uTime.value = t * (0.4 + this.speed * 0.4);
    this.uFloor.uOp.value = 0.12 + this.glow * 0.16;
    this.dust.rotation.y += dt * 0.01;
    if (this.sky) {
      this.skyMat.opacity = damp(this.skyMat.opacity, (this.nebulaTarget || 0) * (this.awake ? 0.85 : 0.35), 1.5, dt);
      this.sky.visible = this.skyMat.opacity > 0.01;
      this.uStars.uOp.value = Math.min(1, this.skyMat.opacity * 1.2); this.uStars.uTime.value += dt; this.uStars.uPix.value = this.renderer.getPixelRatio();
      this.sky.rotation.y += dt * 0.004;
    }

    // shockwaves
    for (const sw of this.shockPool) {
      if (sw.t >= 1) { sw.m.visible = false; continue; }
      sw.t = Math.min(1, sw.t + dt / sw.dur);
      const e = 1 - Math.pow(1 - sw.t, 3);
      sw.m.scale.setScalar(0.5 + e * sw.max);
      sw.m.material.opacity = (1 - sw.t) * 0.85;
      sw.m.quaternion.copy(this.camera.quaternion);
    }

    // drag / pinch rotation with inertia + idle drift
    this.rot.vy *= Math.exp(-2.2 * dt); this.rot.vx *= Math.exp(-2.2 * dt);
    this.rot.y += this.rot.vy * dt * 4 + dt * 0.05 * this.speed;
    this.rot.x = Math.max(-0.9, Math.min(0.9, this.rot.x + this.rot.vx * dt * 4));
    this.rot.x = damp(this.rot.x, 0.18, this.dragging ? 0 : 0.6, dt);
    this.root.rotation.set(this.rot.x, this.rot.y, 0);

    // camera sway + parallax
    const sway = Anim.reduced ? 0 : 1;
    const cx = (Math.sin(t * 0.13) * 0.35 + this.pointer.x * 0.35) * sway;
    const cy = 0.35 + (Math.sin(t * 0.17) * 0.15 - this.pointer.y * 0.2) * sway;
    this.camera.position.x = damp(this.camera.position.x, cx, 1.5, dt);
    this.camera.position.y = damp(this.camera.position.y, cy, 1.5, dt);
    this.camera.position.z = damp(this.camera.position.z, this.camZ - this.burst * 1.2, 3, dt);
    this.camera.lookAt(0, -0.55, 0);
    this.ticks.quaternion.copy(this.camera.quaternion); this.ticks.rotateZ(this.tickAng);
    this.arc1.quaternion.copy(this.camera.quaternion); this.arc1.rotateZ(this.arcAng);
    this.arc2.quaternion.copy(this.camera.quaternion); this.arc2.rotateZ(this.arcAng + Math.PI);

    // holographic effect systems — each isolated so a failure can't stop the render loop
    for (const sys of this.systems) {
      if (sys._dead) continue;
      try { sys.update(dt, t, this.pix || 1); } catch (e) { sys._dead = true; console.error("[scene] system disabled:", e); }
    }

    this.bloom.strength = (0.45 + this.glow * 0.3 * dim + L * 0.3 + this.burst * 0.5 + this.flash * 0.4) * Anim.glow * (1 - this.focus * 0.15) * (1 - this.avatar.vis * 0.45) * (1 - (this.wsAmt || 0) * 0.4);
    if (this.useBloom) this.composer.render(); else this.renderer.render(this.scene, this.camera);
    if (this.onFrame) this.onFrame(this);
  }
}

// Fallback when WebGL isn't available (old drivers / remote desktop): the HUD keeps
// working, the core is drawn as a simple animated 2D orb.
function sessionFlag(k) { try { return sessionStorage.getItem(k) === "1"; } catch { return false; } }

export function createScene(canvas) {
  try {
    if (sessionFlag("jarvis.gfx.2d")) throw new Error("3D switched off after repeated graphics-card resets");
    return new CoreScene(canvas);
  } catch (e) {
    console.error("WebGL unavailable — using 2D fallback:", e && e.message);
    const g = canvas.getContext("2d");
    const st = { state: "LISTENING", awake: true, level: 0, time: 0, mic: 0, out: 0, onFrame: null,
      renderer: { capabilities: { isWebGL2: false } } };
    let col = PALETTE.LISTENING.acc;
    const api = Object.assign(st, {
      setState(s) { if (PALETTE[s]) { st.state = s; col = PALETTE[s].acc; } },
      setTheme(name) { applyThemePalette(name); col = PALETTE[st.awake ? st.state : "STANDBY"].acc; },
      setAwake(a) { st.awake = a; col = a ? PALETTE.LISTENING.acc : PALETTE.STANDBY.acc; },
      setLevels(m, o) { st.mic = m; st.out = o; },
      setHand() {}, wakeBurst() {}, clapPulse() {}, gesturePulse() {}, shockwave() {}, requestPulse() {}, successFlash() {}, impact() {},
      systems: [], ampMode: "live", fallback2d: true,
      accentCSS() { const c = new THREE.Color(col); return { hex: col, rgb: [c.r, c.g, c.b].map(v => Math.round(v * 255)).join(",") }; },
    });
    const loop = () => {
      requestAnimationFrame(loop);
      st.time += 1 / 60;
      const raw = st.state === "SPEAKING" ? st.out : st.mic;
      st.level += (raw - st.level) * 0.2;
      const w = canvas.width = innerWidth, h = canvas.height = innerHeight;
      g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--bg") || "#00050a"; g.fillRect(0, 0, w, h);
      const r = Math.min(w, h) * (0.16 + st.level * 0.04), cx = w / 2, cy = h * 0.44;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r * 2.2);
      gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.18, col); gr.addColorStop(1, "transparent");
      g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r * 2.2, 0, 7); g.fill();
      g.strokeStyle = col; g.lineWidth = 2;
      for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(cx, cy, r * (1.4 + i * 0.35), st.time * (i + 1) * 0.6, st.time * (i + 1) * 0.6 + 2); g.stroke(); }
      if (st.onFrame) st.onFrame(st);
    };
    requestAnimationFrame(loop);
    return api;
  }
}
