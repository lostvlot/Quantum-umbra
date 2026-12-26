// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead
 * Barricade 3D Visuals (Three.js 0.188.0)
 *
 * - Zero extra lights (uses existing scene lighting)
 * - <= 6 draw calls total across 6+ windows via THREE.InstancedMesh (well under <= 18 budget)
 * - Grounded broken concrete sill + jambs + lintel + bent rusty rebar frame
 * - Weathered splintered wooden planks with crooked angles & rusty nail heads
 * - Slap-in animation (slide from side + settle tilt + spring bounce) on plank_nailed
 * - Spin-fall + floor bounce + fade scatter on plank_torn
 * - Pooled wood-dust puff & nail-spark burst on impact
 */

import * as THREE from "three";
import type {
  BarricadeEvent,
  BarricadeSystem,
  BarricadeWindowDef,
  BarricadeWindowState,
} from "./barricadeSystem";

export interface BarricadeVisualOptions {
  /** Maximum planks per window (default 6). */
  maxPlanks?: number;
  /** Enable wood-dust & nail-spark particle bursts (default true). */
  enableDust?: boolean;
  /** Optional shared pool size for falling torn planks (default 16). */
  fallingPoolSize?: number;
  /** Optional shared pool size for dust-puff particles (default 96). */
  dustPoolSize?: number;
}

interface PlankRestPose {
  localX: number;
  localY: number;
  localZ: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  slideDir: number;
  color: THREE.Color;
}

interface PlankAnimState {
  visible: boolean;
  /** 0 = idle/settled, >0 = elapsed seconds in slap-in animation */
  slapElapsed: number;
  slapActive: boolean;
}

interface WindowVisualRecord {
  def: BarricadeWindowDef;
  index: number;
  maxPlanks: number;
  /** World-space origin & orientation (local +Z faces interior room). */
  worldPos: THREE.Vector3;
  worldYaw: number;
  worldQuat: THREE.Quaternion;
  worldMat: THREE.Matrix4;
  poses: PlankRestPose[];
  anims: PlankAnimState[];
}

interface FallingPlank {
  active: boolean;
  age: number;
  ttl: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  color: THREE.Color;
}

interface DustParticle {
  active: boolean;
  age: number;
  ttl: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  baseScale: number;
  color: THREE.Color;
}

const SLAP_SLIDE_DURATION = 0.22;
const SLAP_BOUNCE_DURATION = 0.18;
const SLAP_TOTAL_DURATION = SLAP_SLIDE_DURATION + SLAP_BOUNCE_DURATION;

const ZERO_SCALE_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);

/** Deterministic PRNG for crooked plank angles and wood tint variation. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/** Merge multiple non-indexed or indexed BufferGeometries into one single geometry with vertex colors. */
function mergeGeometriesWithColors(
  parts: Array<{ geo: THREE.BufferGeometry; color: THREE.Color; yDarken?: boolean }>,
): THREE.BufferGeometry {
  let totalVerts = 0;
  const unpacked: Array<{
    pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    norm: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null;
    color: THREE.Color;
    yDarken: boolean;
  }> = [];

  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const pos = g.getAttribute("position");
    const norm = g.getAttribute("normal");
    const uv = g.getAttribute("uv") ?? null;
    if (!pos || !norm) continue;
    totalVerts += pos.count;
    unpacked.push({ pos, norm, uv, color: part.color, yDarken: part.yDarken ?? false });
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (const item of unpacked) {
    const n = item.pos.count;
    for (let i = 0; i < n; i++) {
      const vi = offset + i;
      const px = item.pos.getX(i);
      const py = item.pos.getY(i);
      const pz = item.pos.getZ(i);
      positions[vi * 3] = px;
      positions[vi * 3 + 1] = py;
      positions[vi * 3 + 2] = pz;

      normals[vi * 3] = item.norm.getX(i);
      normals[vi * 3 + 1] = item.norm.getY(i);
      normals[vi * 3 + 2] = item.norm.getZ(i);

      if (item.uv) {
        uvs[vi * 2] = item.uv.getX(i);
        uvs[vi * 2 + 1] = item.uv.getY(i);
      }

      // Grounded moisture grime near y=0 and weathered lighter sill top
      let shade = 1.0;
      if (item.yDarken) {
        const floorGrime = Math.min(1, py / 0.45);
        shade = 0.58 + 0.42 * floorGrime;
        if (py > 2.65) shade *= 0.84; // lintel shadow grime
      }
      colors[vi * 3] = item.color.r * shade;
      colors[vi * 3 + 1] = item.color.g * shade;
      colors[vi * 3 + 2] = item.color.b * shade;
    }
    offset += n;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

/** Build procedural weathered wood grain diffuse + bump canvas textures (works in browser or returns null in headless Node). */
function createWoodTextures(): { map: THREE.CanvasTexture | null; bumpMap: THREE.CanvasTexture | null } {
  if (typeof document === "undefined") return { map: null, bumpMap: null };

  const w = 512;
  const h = 128;

  const diffCanvas = document.createElement("canvas");
  diffCanvas.width = w;
  diffCanvas.height = h;
  const ctx = diffCanvas.getContext("2d");

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bctx = bumpCanvas.getContext("2d");

  if (!ctx || !bctx) return { map: null, bumpMap: null };

  const rand = mulberry32(0x9e3779b9);

  // Base aged timber fill
  ctx.fillStyle = "#8a6645";
  ctx.fillRect(0, 0, w, h);
  bctx.fillStyle = "#808080";
  bctx.fillRect(0, 0, w, h);

  // Horizontal grain fibers
  for (let y = 0; y < h; y++) {
    const wave = Math.sin(y * 0.24) * 10 + Math.sin(y * 0.08) * 14;
    const tone = Math.floor(110 + wave + (rand() - 0.5) * 26);
    const r = Math.min(255, Math.max(40, tone + 24));
    const g = Math.min(255, Math.max(30, Math.floor(tone * 0.78)));
    const b = Math.min(255, Math.max(20, Math.floor(tone * 0.52)));
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, y, w, 1);

    const bt = Math.min(255, Math.max(20, Math.floor(128 + wave * 1.8 + (rand() - 0.5) * 32)));
    bctx.fillStyle = `rgb(${bt},${bt},${bt})`;
    bctx.fillRect(0, y, w, 1);
  }

  // Dark splinter cracks & weathering streaks
  for (let i = 0; i < 48; i++) {
    const x0 = rand() * w;
    const len = 35 + rand() * 140;
    const y0 = rand() * h;
    const alpha = 0.14 + rand() * 0.28;
    ctx.strokeStyle = `rgba(24, 15, 9, ${alpha.toFixed(2)})`;
    ctx.lineWidth = 1 + rand() * 2.2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + len, y0 + (rand() - 0.5) * 5);
    ctx.stroke();

    bctx.strokeStyle = `rgba(25, 25, 25, ${(alpha + 0.15).toFixed(2)})`;
    bctx.lineWidth = ctx.lineWidth;
    bctx.beginPath();
    bctx.moveTo(x0, y0);
    bctx.lineTo(x0 + len, y0 + (rand() - 0.5) * 5);
    bctx.stroke();
  }

  // Knots
  for (let k = 0; k < 4; k++) {
    const kx = 50 + rand() * (w - 100);
    const ky = 18 + rand() * (h - 36);
    const rx = 8 + rand() * 14;
    const ry = 4 + rand() * 6;
    ctx.fillStyle = "rgba(38, 22, 12, 0.55)";
    ctx.beginPath();
    ctx.ellipse(kx, ky, rx, ry, (rand() - 0.5) * 0.2, 0, Math.PI * 2);
    ctx.fill();

    bctx.fillStyle = "rgba(40, 40, 40, 0.65)";
    bctx.beginPath();
    bctx.ellipse(kx, ky, rx, ry, 0, 0, Math.PI * 2);
    bctx.fill();
  }

  // Grime darkening near plank ends where nails bite
  const leftGrad = ctx.createLinearGradient(0, 0, 75, 0);
  leftGrad.addColorStop(0, "rgba(18, 12, 8, 0.52)");
  leftGrad.addColorStop(1, "rgba(18, 12, 8, 0)");
  ctx.fillStyle = leftGrad;
  ctx.fillRect(0, 0, 75, h);

  const rightGrad = ctx.createLinearGradient(w - 75, 0, w, 0);
  rightGrad.addColorStop(0, "rgba(18, 12, 8, 0)");
  rightGrad.addColorStop(1, "rgba(18, 12, 8, 0.52)");
  ctx.fillStyle = rightGrad;
  ctx.fillRect(w - 75, 0, 75, h);

  const map = new THREE.CanvasTexture(diffCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

/** Procedural rough concrete bump texture for grounded sill & jambs. */
function createConcreteBumpTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const rand = mulberry32(0x13572468);
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 3.5;
    const v = Math.floor(75 + rand() * 110);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, s, s);
  }
  // Hairline cracks
  for (let c = 0; c < 10; c++) {
    let cx = rand() * size;
    let cy = rand() * size;
    ctx.strokeStyle = "rgba(30,30,30,0.45)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (rand() - 0.5) * 28;
      cy += (rand() - 0.5) * 28;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

/** Build a splintered weathered wooden plank geometry with jagged end caps & organic warp. */
function buildSplinteredPlankGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(2.18, 0.20, 0.056, 14, 3, 1);
  const pos = geo.getAttribute("position");
  const rand = mulberry32(0x55aa77cc);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Jagged splintered ends near |x| > 0.96
    const absX = Math.abs(x);
    if (absX > 0.96) {
      const sign = x >= 0 ? 1 : -1;
      const jagged = (Math.sin(y * 34 + sign * 2.1) * 0.045) + (rand() - 0.5) * 0.032;
      x += sign * jagged;
      // Taper slightly at the very tip like broken wood
      y *= 0.96 + (rand() - 0.5) * 0.06;
    }

    // Subtle organic warp/bow along the plank length
    const normX = x / 1.09;
    z += Math.sin(normX * Math.PI * 0.85) * 0.008;
    y += Math.sin(normX * Math.PI * 1.3) * 0.006;

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Build grounded concrete window sill + jambs + lintel + broken edge chips (1 merged geometry). */
function buildWindowFrameGeometry(): THREE.BufferGeometry {
  const concrete = new THREE.Color(0x6e706d);
  const sillTop = new THREE.Color(0x82837f);
  const chip = new THREE.Color(0x555754);

  const parts: Array<{ geo: THREE.BufferGeometry; color: THREE.Color; yDarken?: boolean }> = [];

  // 1. Grounded concrete knee-wall base (y = 0.00 .. 0.34)
  const knee = new THREE.BoxGeometry(2.38, 0.34, 0.42);
  knee.translate(0, 0.17, 0);
  parts.push({ geo: knee, color: concrete, yDarken: true });

  // 2. Chipped concrete sill ledge (y = 0.32 .. 0.39)
  const sill = new THREE.BoxGeometry(2.44, 0.07, 0.50);
  sill.translate(0, 0.355, 0.01);
  parts.push({ geo: sill, color: sillTop, yDarken: false });

  // 3. Left & right grounded concrete jamb pillars (y = 0.00 .. 2.74)
  const leftJamb = new THREE.BoxGeometry(0.22, 2.74, 0.46);
  leftJamb.translate(-1.18, 1.37, 0);
  parts.push({ geo: leftJamb, color: concrete, yDarken: true });

  const rightJamb = new THREE.BoxGeometry(0.22, 2.74, 0.46);
  rightJamb.translate(1.18, 1.37, 0);
  parts.push({ geo: rightJamb, color: concrete, yDarken: true });

  // 4. Overhead concrete lintel header (y = 2.68 .. 3.06)
  const lintel = new THREE.BoxGeometry(2.60, 0.38, 0.48);
  lintel.translate(0, 2.87, 0);
  parts.push({ geo: lintel, color: concrete, yDarken: true });

  // 5. Broken concrete debris chunks resting on sill & floor edges (grounded!)
  const chunk1 = new THREE.BoxGeometry(0.26, 0.06, 0.18);
  chunk1.rotateY(0.32);
  chunk1.translate(-0.76, 0.41, 0.12);
  parts.push({ geo: chunk1, color: chip });

  const chunk2 = new THREE.BoxGeometry(0.18, 0.05, 0.14);
  chunk2.rotateY(-0.48);
  chunk2.translate(0.68, 0.405, -0.10);
  parts.push({ geo: chunk2, color: chip });

  const floorRubble = new THREE.BoxGeometry(0.22, 0.07, 0.16);
  floorRubble.rotateY(0.65);
  floorRubble.translate(-0.92, 0.035, 0.28);
  parts.push({ geo: floorRubble, color: chip, yDarken: true });

  const merged = mergeGeometriesWithColors(parts);
  for (const p of parts) p.geo.dispose();
  return merged;
}

/** Build rusted steel rebar rods + bent frame stubs + jamb anchor brackets (1 merged geometry). */
function buildRebarFrameGeometry(): THREE.BufferGeometry {
  const rustDark = new THREE.Color(0x5a3524);
  const rustBright = new THREE.Color(0x7c482c);
  const steel = new THREE.Color(0x45484c);

  const parts: Array<{ geo: THREE.BufferGeometry; color: THREE.Color }> = [];

  // Outer vertical rebar bars near left/right inside edge (bent/broken look)
  const barL = new THREE.CylinderGeometry(0.015, 0.016, 2.34, 6);
  barL.translate(-0.98, 1.54, -0.09);
  parts.push({ geo: barL, color: rustDark });

  const barR = new THREE.CylinderGeometry(0.015, 0.016, 2.34, 6);
  barR.translate(0.98, 1.54, -0.09);
  parts.push({ geo: barR, color: rustDark });

  // Broken bent rebar stub sticking up from concrete sill
  const stubBottom = new THREE.CylinderGeometry(0.014, 0.016, 0.56, 6);
  stubBottom.rotateZ(0.26);
  stubBottom.rotateX(0.14);
  stubBottom.translate(-0.34, 0.62, -0.06);
  parts.push({ geo: stubBottom, color: rustBright });

  // Broken bent rebar stub hanging down from lintel
  const stubTop = new THREE.CylinderGeometry(0.014, 0.015, 0.62, 6);
  stubTop.rotateZ(-0.32);
  stubTop.rotateX(-0.12);
  stubTop.translate(0.38, 2.42, -0.08);
  parts.push({ geo: stubTop, color: rustBright });

  // Mid broken stub on right sill
  const stubRight = new THREE.CylinderGeometry(0.013, 0.015, 0.34, 6);
  stubRight.rotateZ(-0.18);
  stubRight.translate(0.46, 0.52, -0.08);
  parts.push({ geo: stubRight, color: rustDark });

  // Crossbar tie rod near top header
  const tieTop = new THREE.CylinderGeometry(0.012, 0.012, 2.16, 6);
  tieTop.rotateZ(Math.PI / 2);
  tieTop.translate(0, 2.61, -0.09);
  parts.push({ geo: tieTop, color: steel });

  // Steel plank-mounting brackets on left & right jambs
  for (const sx of [-1.06, 1.06]) {
    for (const sy of [0.68, 1.52, 2.34]) {
      const bracket = new THREE.BoxGeometry(0.08, 0.14, 0.16);
      bracket.translate(sx, sy, 0.11);
      parts.push({ geo: bracket, color: steel });
    }
  }

  const merged = mergeGeometriesWithColors(parts);
  for (const p of parts) p.geo.dispose();
  return merged;
}

/** Build a domed rusty nail head geometry. */
function buildNailGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.018, 0.012, 0.022, 6);
  geo.rotateX(Math.PI / 2);
  return geo;
}

/** Compute window orientation so local +Z points inward toward the room interior. */
function computeWindowYaw(def: BarricadeWindowDef): number {
  const inX = def.x - def.outsideX;
  const inZ = def.z - def.outsideZ;
  if (Math.hypot(inX, inZ) > 0.01) {
    return Math.atan2(inX, inZ);
  }
  return def.axis === "x" ? Math.PI / 2 : 0;
}

export class BarricadeVisuals {
  readonly group = new THREE.Group();
  private readonly maxPlanks: number;
  private readonly enableDust: boolean;
  private readonly windows = new Map<string, WindowVisualRecord>();
  private readonly windowList: WindowVisualRecord[] = [];

  private readonly frameMesh: THREE.InstancedMesh;
  private readonly rebarMesh: THREE.InstancedMesh;
  private readonly plankMesh: THREE.InstancedMesh;
  private readonly nailMesh: THREE.InstancedMesh;
  private readonly fallingPlankMesh: THREE.InstancedMesh;
  private readonly dustMesh: THREE.InstancedMesh | null;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private readonly fallingPool: FallingPlank[] = [];
  private readonly dustPool: DustParticle[] = [];

  // Reusable scratch objects (zero per-frame allocations)
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpLocalMat = new THREE.Matrix4();
  private readonly tmpNailMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpWorldDir = new THREE.Vector3();

  private dirtyPlanks = true;

  constructor(defs: readonly BarricadeWindowDef[], options: BarricadeVisualOptions = {}) {
    this.group.name = "barricade-visuals";
    this.maxPlanks = Math.max(1, Math.floor(options.maxPlanks ?? 6));
    this.enableDust = options.enableDust ?? true;
    const fallingCount = Math.max(4, Math.floor(options.fallingPoolSize ?? 16));
    const dustCount = Math.max(16, Math.floor(options.dustPoolSize ?? 96));

    const windowCount = Math.max(1, defs.length);
    const totalPlankSlots = windowCount * this.maxPlanks;
    const totalNails = totalPlankSlots * 4;

    // 1. Textures
    const woodTex = createWoodTextures();
    const concreteBump = createConcreteBumpTexture();
    if (woodTex.map) this.textures.push(woodTex.map);
    if (woodTex.bumpMap) this.textures.push(woodTex.bumpMap);
    if (concreteBump) this.textures.push(concreteBump);

    // 2. Geometries
    const frameGeo = buildWindowFrameGeometry();
    const rebarGeo = buildRebarFrameGeometry();
    const plankGeo = buildSplinteredPlankGeometry();
    const nailGeo = buildNailGeometry();
    const dustGeo = new THREE.IcosahedronGeometry(0.048, 1);
    this.geometries.push(frameGeo, rebarGeo, plankGeo, nailGeo, dustGeo);

    // 3. Materials (zero extra lights; rich PBR roughness/metalness)
    const frameMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.04,
      bumpMap: concreteBump,
      bumpScale: 0.03,
    });
    const rebarMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.58,
      metalness: 0.72,
    });
    const plankMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: woodTex.map,
      bumpMap: woodTex.bumpMap,
      bumpScale: 0.025,
      roughness: 0.86,
      metalness: 0.04,
    });
    const nailMat = new THREE.MeshStandardMaterial({
      color: 0x523121,
      roughness: 0.48,
      metalness: 0.82,
    });
    const dustMat = new THREE.MeshStandardMaterial({
      color: 0xcbb79b,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    this.materials.push(frameMat, rebarMat, plankMat, nailMat, dustMat);

    // 4. InstancedMeshes (6 draws total for any number of windows!)
    this.frameMesh = new THREE.InstancedMesh(frameGeo, frameMat, windowCount);
    this.frameMesh.name = "barricade-frames";
    this.frameMesh.castShadow = false;
    this.frameMesh.receiveShadow = true;

    this.rebarMesh = new THREE.InstancedMesh(rebarGeo, rebarMat, windowCount);
    this.rebarMesh.name = "barricade-rebar";

    this.plankMesh = new THREE.InstancedMesh(plankGeo, plankMat, totalPlankSlots);
    this.plankMesh.name = "barricade-planks";
    this.plankMesh.castShadow = false;
    this.plankMesh.receiveShadow = true;

    this.nailMesh = new THREE.InstancedMesh(nailGeo, nailMat, totalNails);
    this.nailMesh.name = "barricade-nails";

    this.fallingPlankMesh = new THREE.InstancedMesh(plankGeo, plankMat, fallingCount);
    this.fallingPlankMesh.name = "barricade-falling-planks";
    this.fallingPlankMesh.frustumCulled = false;

    this.group.add(
      this.frameMesh,
      this.rebarMesh,
      this.plankMesh,
      this.nailMesh,
      this.fallingPlankMesh,
    );

    if (this.enableDust) {
      this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, dustCount);
      this.dustMesh.name = "barricade-dust";
      this.dustMesh.frustumCulled = false;
      this.group.add(this.dustMesh);
    } else {
      this.dustMesh = null;
    }

    // 5. Initialize pools
    for (let i = 0; i < fallingCount; i++) {
      this.fallingPool.push({
        active: false,
        age: 0,
        ttl: 1.15,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        color: new THREE.Color(0x9a7550),
      });
      this.fallingPlankMesh.setMatrixAt(i, ZERO_SCALE_MATRIX);
      this.fallingPlankMesh.setColorAt(i, new THREE.Color(0x9a7550));
    }
    this.fallingPlankMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < dustCount; i++) {
      this.dustPool.push({
        active: false,
        age: 0,
        ttl: 0.5,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        baseScale: 1,
        color: new THREE.Color(0xcab698),
      });
      if (this.dustMesh) {
        this.dustMesh.setMatrixAt(i, ZERO_SCALE_MATRIX);
        this.dustMesh.setColorAt(i, new THREE.Color(0xcab698));
      }
    }
    if (this.dustMesh) this.dustMesh.instanceMatrix.needsUpdate = true;

    // 6. Initialize window records & crooked plank poses
    const woodPalette = [
      0xc2986b, // aged pine
      0xb08458, // weathered oak
      0x9a724d, // damp cedar
      0xcba478, // dusty spruce
      0x8c6747, // charred timber
      0xb68b5e, // warm scrap lumber
    ];

    defs.forEach((def, idx) => {
      const rand = mulberry32(hashString(def.id) ^ 0x42415231);
      const yaw = computeWindowYaw(def);
      const worldPos = new THREE.Vector3(def.x, 0, def.z);
      const worldQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      const worldMat = new THREE.Matrix4().compose(worldPos, worldQuat, new THREE.Vector3(1, 1, 1));

      this.frameMesh.setMatrixAt(idx, worldMat);
      this.rebarMesh.setMatrixAt(idx, worldMat);

      const maxP = Math.min(this.maxPlanks, Math.max(1, Math.floor(def.maxPlanks ?? this.maxPlanks)));
      const initP = Math.min(maxP, Math.max(0, Math.floor(def.initialPlanks ?? maxP)));

      const poses: PlankRestPose[] = [];
      const anims: PlankAnimState[] = [];

      for (let p = 0; p < this.maxPlanks; p++) {
        // Vertical spacing from y=0.56 up to y=2.41 above the y=0.39 concrete sill
        const baseY = 0.58 + p * 0.365 + (rand() - 0.5) * 0.035;
        const rotZ = ((p % 2 === 0 ? 1 : -1) * (0.032 + rand() * 0.044));
        const rotY = (rand() - 0.5) * 0.045;
        const rotX = (rand() - 0.5) * 0.03;
        const localZ = 0.145 + (p % 2 === 0 ? 0.018 : -0.016) + (rand() - 0.5) * 0.012;
        const localX = (rand() - 0.5) * 0.055;
        const hex = woodPalette[(p + idx) % woodPalette.length] ?? 0x8a6542;
        const color = new THREE.Color(hex);
        color.offsetHSL((rand() - 0.5) * 0.02, (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.08);

        poses.push({
          localX,
          localY: baseY,
          localZ,
          rotX,
          rotY,
          rotZ,
          slideDir: p % 2 === 0 ? -1 : 1,
          color,
        });

        const visible = p < initP;
        anims.push({
          visible,
          slapElapsed: SLAP_TOTAL_DURATION,
          slapActive: false,
        });

        const slotIdx = idx * this.maxPlanks + p;
        this.plankMesh.setColorAt(slotIdx, color);
      }

      const rec: WindowVisualRecord = {
        def,
        index: idx,
        maxPlanks: maxP,
        worldPos,
        worldYaw: yaw,
        worldQuat,
        worldMat,
        poses,
        anims,
      };
      this.windows.set(def.id, rec);
      this.windowList.push(rec);
    });

    this.frameMesh.instanceMatrix.needsUpdate = true;
    this.rebarMesh.instanceMatrix.needsUpdate = true;
    if (this.plankMesh.instanceColor) this.plankMesh.instanceColor.needsUpdate = true;

    this.rebuildPlankMatrices();
  }

  /** Number of InstancedMesh draw calls owned by BarricadeVisuals (<= 6 total). */
  getDrawCallCount(): number {
    return this.enableDust ? 6 : 5;
  }

  /** Sync plank visibility directly from a BarricadeSystem instance. */
  syncFromSystem(system: BarricadeSystem): void {
    this.syncStates(system.getWindows());
  }

  /** Sync plank visibility from BarricadeWindowState[] without re-triggering animations. */
  syncStates(states: readonly BarricadeWindowState[]): void {
    for (const s of states) {
      const rec = this.windows.get(s.id);
      if (!rec) continue;
      for (let p = 0; p < this.maxPlanks; p++) {
        const anim = rec.anims[p];
        if (!anim) continue;
        const shouldShow = s.plankSlots[p] ?? (p < s.planks);
        if (anim.visible !== shouldShow) {
          anim.visible = shouldShow;
          anim.slapActive = false;
          anim.slapElapsed = SLAP_TOTAL_DURATION;
          this.dirtyPlanks = true;
        }
      }
    }
    if (this.dirtyPlanks) {
      this.rebuildPlankMatrices();
    }
  }

  /** Consume events returned by BarricadeSystem.step() to play slap-in, tear-off, and dust bursts. */
  applyEvents(events: readonly BarricadeEvent[]): void {
    for (const ev of events) {
      if (ev.kind === "plank_nailed") {
        this.triggerPlankNailed(ev.windowId, ev.plankIndex);
      } else if (ev.kind === "plank_torn") {
        this.triggerPlankTorn(ev.windowId, ev.plankIndex);
      }
    }
  }

  /** Trigger smooth slap-in (slide from side + settle tilt + spring bounce) & nail dust burst. */
  triggerPlankNailed(windowId: string, plankIndex: number): void {
    const rec = this.windows.get(windowId);
    if (!rec) return;
    const anim = rec.anims[plankIndex];
    const pose = rec.poses[plankIndex];
    if (!anim || !pose) return;

    anim.visible = true;
    anim.slapActive = true;
    anim.slapElapsed = 0;
    this.dirtyPlanks = true;

    if (this.enableDust) {
      this.spawnNailDustBurst(rec, pose);
    }
  }

  /** Trigger spin-fall + fade scatter of a ripped plank & splinter dust burst. */
  triggerPlankTorn(windowId: string, plankIndex: number): void {
    const rec = this.windows.get(windowId);
    if (!rec) return;
    const anim = rec.anims[plankIndex];
    const pose = rec.poses[plankIndex];
    if (!anim || !pose) return;

    anim.visible = false;
    anim.slapActive = false;
    anim.slapElapsed = SLAP_TOTAL_DURATION;
    this.dirtyPlanks = true;

    this.spawnFallingPlank(rec, pose, plankIndex);
    if (this.enableDust) {
      this.spawnTearDustBurst(rec, pose);
    }
  }

  /** Advance all slap-in animations, falling planks, and dust-puff particles. */
  update(dt: number): void {
    const stepDt = !Number.isFinite(dt) || dt <= 0 ? 0 : Math.min(dt, 0.1);
    if (stepDt === 0) return;

    // 1. Advance slap-in plank animations
    for (const rec of this.windowList) {
      for (let p = 0; p < this.maxPlanks; p++) {
        const anim = rec.anims[p];
        if (!anim || !anim.slapActive) continue;
        anim.slapElapsed += stepDt;
        if (anim.slapElapsed >= SLAP_TOTAL_DURATION) {
          anim.slapElapsed = SLAP_TOTAL_DURATION;
          anim.slapActive = false;
        }
        this.dirtyPlanks = true;
      }
    }

    if (this.dirtyPlanks) {
      this.rebuildPlankMatrices();
    }

    // 2. Advance falling planks (gravity + floor bounce + scale-down fade)
    let anyFalling = false;
    for (let i = 0; i < this.fallingPool.length; i++) {
      const fp = this.fallingPool[i];
      if (!fp || !fp.active) continue;
      anyFalling = true;
      fp.age += stepDt;
      if (fp.age >= fp.ttl) {
        fp.active = false;
        this.fallingPlankMesh.setMatrixAt(i, ZERO_SCALE_MATRIX);
        continue;
      }

      fp.vel.y -= 9.8 * stepDt;
      fp.pos.addScaledVector(fp.vel, stepDt);
      fp.rot.x += fp.angVel.x * stepDt;
      fp.rot.y += fp.angVel.y * stepDt;
      fp.rot.z += fp.angVel.z * stepDt;

      // Ground bounce at y = 0.05
      if (fp.pos.y < 0.05) {
        fp.pos.y = 0.05;
        fp.vel.y = Math.abs(fp.vel.y) * 0.32;
        fp.vel.x *= 0.72;
        fp.vel.z *= 0.72;
        fp.angVel.multiplyScalar(0.65);
      }

      const t = fp.age / fp.ttl;
      const fadeScale = t > 0.65 ? Math.max(0.001, 1 - (t - 0.65) / 0.35) : 1;
      this.tmpQuat.setFromEuler(fp.rot);
      this.tmpScale.set(fadeScale, fadeScale, fadeScale);
      this.tmpMat.compose(fp.pos, this.tmpQuat, this.tmpScale);
      this.fallingPlankMesh.setMatrixAt(i, this.tmpMat);
    }
    if (anyFalling) {
      this.fallingPlankMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Advance wood-dust & nail-spark particles
    if (this.dustMesh) {
      let anyDust = false;
      for (let i = 0; i < this.dustPool.length; i++) {
        const dp = this.dustPool[i];
        if (!dp || !dp.active) continue;
        anyDust = true;
        dp.age += stepDt;
        if (dp.age >= dp.ttl) {
          dp.active = false;
          this.dustMesh.setMatrixAt(i, ZERO_SCALE_MATRIX);
          continue;
        }
        dp.vel.y -= 1.8 * stepDt;
        dp.vel.multiplyScalar(Math.pow(0.22, stepDt));
        dp.pos.addScaledVector(dp.vel, stepDt);

        const t = dp.age / dp.ttl;
        const s = dp.baseScale * (0.45 + t * 1.4) * (1 - t);
        this.tmpQuat.identity();
        this.tmpScale.set(s, s, s);
        this.tmpMat.compose(dp.pos, this.tmpQuat, this.tmpScale);
        this.dustMesh.setMatrixAt(i, this.tmpMat);
      }
      if (anyDust) {
        this.dustMesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  /** Dispose all Three.js geometries, materials, and procedural textures. */
  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
  }

  private rebuildPlankMatrices(): void {
    const nailOffsets: ReadonlyArray<readonly [number, number, number]> = [
      [-0.95, 0.048, 0.032],
      [-0.92, -0.046, 0.032],
      [0.94, 0.045, 0.032],
      [0.91, -0.048, 0.032],
    ];

    for (const rec of this.windowList) {
      for (let p = 0; p < this.maxPlanks; p++) {
        const slotIdx = rec.index * this.maxPlanks + p;
        const anim = rec.anims[p];
        const pose = rec.poses[p];
        if (!anim || !pose || !anim.visible) {
          this.plankMesh.setMatrixAt(slotIdx, ZERO_SCALE_MATRIX);
          for (let n = 0; n < 4; n++) {
            this.nailMesh.setMatrixAt(slotIdx * 4 + n, ZERO_SCALE_MATRIX);
          }
          continue;
        }

        let offX = 0;
        let offY = 0;
        let offZ = 0;
        let extraRotZ = 0;
        let extraRotX = 0;

        if (anim.slapActive) {
          const e = anim.slapElapsed;
          if (e < SLAP_SLIDE_DURATION) {
            // Fast cubic ease-out slide from side + forward settle
            const t = e / SLAP_SLIDE_DURATION;
            const inv = 1 - t;
            const ease = inv * inv * inv;
            offX = pose.slideDir * 0.72 * ease;
            offY = 0.08 * ease;
            offZ = 0.28 * ease;
            extraRotZ = pose.slideDir * 0.26 * ease;
            extraRotX = -0.18 * ease;
          } else {
            // Damped hammer-impact bounce
            const bt = (e - SLAP_SLIDE_DURATION) / SLAP_BOUNCE_DURATION;
            const damp = Math.exp(-bt * 6.5) * Math.sin(bt * Math.PI * 2.5);
            offZ = 0.032 * damp;
            extraRotZ = pose.slideDir * 0.035 * damp;
          }
        }

        this.tmpPos.set(pose.localX + offX, pose.localY + offY, pose.localZ + offZ);
        this.tmpEuler.set(pose.rotX + extraRotX, pose.rotY, pose.rotZ + extraRotZ);
        this.tmpQuat.setFromEuler(this.tmpEuler);
        this.tmpScale.set(1, 1, 1);
        this.tmpLocalMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.tmpMat.multiplyMatrices(rec.worldMat, this.tmpLocalMat);
        this.plankMesh.setMatrixAt(slotIdx, this.tmpMat);

        // Position 4 rusty nail heads on this plank
        for (let n = 0; n < 4; n++) {
          const off = nailOffsets[n]!;
          this.tmpNailMat.makeTranslation(off[0], off[1], off[2]);
          this.tmpNailMat.premultiply(this.tmpMat);
          this.nailMesh.setMatrixAt(slotIdx * 4 + n, this.tmpNailMat);
        }
      }
    }

    this.plankMesh.instanceMatrix.needsUpdate = true;
    this.nailMesh.instanceMatrix.needsUpdate = true;
    this.dirtyPlanks = false;
  }

  private spawnFallingPlank(rec: WindowVisualRecord, pose: PlankRestPose, plankIndex: number): void {
    const slot = this.fallingPool.find((f) => !f.active) ?? this.fallingPool[0];
    if (!slot) return;

    const idx = this.fallingPool.indexOf(slot);
    this.tmpPos.set(pose.localX, pose.localY, pose.localZ).applyMatrix4(rec.worldMat);

    // Scatter outward/inward with spin
    const outwardDir = this.tmpWorldDir.set(0, 0, -1).applyQuaternion(rec.worldQuat);
    const sideDir = new THREE.Vector3(1, 0, 0).applyQuaternion(rec.worldQuat);
    const sideSign = plankIndex % 2 === 0 ? 1 : -1;

    slot.active = true;
    slot.age = 0;
    slot.ttl = 1.15;
    slot.pos.copy(this.tmpPos);
    slot.vel
      .copy(outwardDir)
      .multiplyScalar(1.4 + (plankIndex % 3) * 0.35)
      .addScaledVector(sideDir, sideSign * 0.75);
    slot.vel.y = 1.15 + (plankIndex % 2) * 0.45;
    slot.rot.set(pose.rotX, rec.worldYaw + pose.rotY, pose.rotZ);
    slot.angVel.set(sideSign * 4.2, sideSign * 2.6, -sideSign * 5.1);
    slot.color.copy(pose.color);

    this.fallingPlankMesh.setColorAt(idx, slot.color);
    if (this.fallingPlankMesh.instanceColor) {
      this.fallingPlankMesh.instanceColor.needsUpdate = true;
    }
  }

  private spawnNailDustBurst(rec: WindowVisualRecord, pose: PlankRestPose): void {
    if (!this.dustMesh) return;
    const rand = mulberry32(hashString(rec.def.id) ^ Math.floor(pose.localY * 1000));
    const nailEnds = [-0.94, 0.94];
    let dirtyColor = false;

    for (const endX of nailEnds) {
      for (let i = 0; i < 6; i++) {
        const dp = this.dustPool.find((d) => !d.active);
        if (!dp) break;
        const idx = this.dustPool.indexOf(dp);
        const isSpark = i === 0;
        dp.active = true;
        dp.age = 0;
        dp.ttl = isSpark ? 0.22 : 0.45 + rand() * 0.25;

        this.tmpPos
          .set(endX + (rand() - 0.5) * 0.08, pose.localY + (rand() - 0.5) * 0.08, pose.localZ + 0.06)
          .applyMatrix4(rec.worldMat);
        dp.pos.copy(this.tmpPos);

        this.tmpWorldDir
          .set((rand() - 0.5) * 2.2, 0.6 + rand() * 1.5, 0.8 + rand() * 1.5)
          .applyQuaternion(rec.worldQuat);
        dp.vel.copy(this.tmpWorldDir);
        dp.baseScale = isSpark ? 0.35 : 0.42 + rand() * 0.55;
        dp.color.setHex(isSpark ? 0xffd27a : 0xcab698);
        this.dustMesh.setColorAt(idx, dp.color);
        dirtyColor = true;
      }
    }
    if (dirtyColor && this.dustMesh.instanceColor) {
      this.dustMesh.instanceColor.needsUpdate = true;
    }
  }

  private spawnTearDustBurst(rec: WindowVisualRecord, pose: PlankRestPose): void {
    if (!this.dustMesh) return;
    const rand = mulberry32(hashString(rec.def.id) ^ 0x7e4a0000 ^ Math.floor(pose.localY * 500));
    let dirtyColor = false;

    for (let i = 0; i < 12; i++) {
      const dp = this.dustPool.find((d) => !d.active);
      if (!dp) break;
      const idx = this.dustPool.indexOf(dp);
      dp.active = true;
      dp.age = 0;
      dp.ttl = 0.5 + rand() * 0.3;

      this.tmpPos
        .set((rand() - 0.5) * 1.8, pose.localY + (rand() - 0.5) * 0.14, pose.localZ)
        .applyMatrix4(rec.worldMat);
      dp.pos.copy(this.tmpPos);

      this.tmpWorldDir
        .set((rand() - 0.5) * 1.8, 0.4 + rand() * 1.4, (rand() - 0.5) * 2.2)
        .applyQuaternion(rec.worldQuat);
      dp.vel.copy(this.tmpWorldDir);
      dp.baseScale = 0.6 + rand() * 0.85;
      dp.color.setHex(i % 3 === 0 ? 0x7a5636 : 0xbba78b);
      this.dustMesh.setColorAt(idx, dp.color);
      dirtyColor = true;
    }
    if (dirtyColor && this.dustMesh.instanceColor) {
      this.dustMesh.instanceColor.needsUpdate = true;
    }
  }
}
