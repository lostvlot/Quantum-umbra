// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead
 * Procedural PBR facility textures (AAA swarm, Agent 1).
 *
 * Generates tileable dark sci-fi industrial PBR texture sets on the client with
 * HTML5 Canvas. Zero downloads; the only dependency is "three".
 *
 * Each set is computed into per-pixel typed arrays (albedo, height, roughness,
 * metalness, AO, emissive). A wrap-aware Sobel filter turns the height field
 * into a tangent-space normal map. All noise is periodic, so tiles repeat
 * seamlessly with RepeatWrapping.
 *
 * Requires three r152+ (the project uses three ^0.188): aoMap samples uv
 * channel 0 by default, so geometry does not need a uv2 attribute.
 */
import * as THREE from "three";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type FacilityTextureId =
  | "concreteFloor"
  | "concreteWall"
  | "diamondPlate"
  | "perforatedGrate"
  | "bulkheadSteel"
  | "hazardStripes"
  | "bioLabTile"
  | "conduitPanel"
  | "ceilingPanel";

export type DecalId = "dirt" | "scorch" | "blood" | "oil";

export type QualityPreset = "low" | "balanced" | "high";

export interface MaterialHints {
  /** Use 1.0 when metalnessMap is bound (shader multiplies the two). */
  readonly metalness: number;
  /** Use 1.0 when roughnessMap is bound (shader multiplies the two). */
  readonly roughness: number;
  readonly normalScale: number;
  readonly aoMapIntensity: number;
  readonly envMapIntensity: number;
}

export interface PbrTextureSet {
  readonly id: FacilityTextureId;
  /** sRGB albedo. */
  readonly map: THREE.CanvasTexture;
  /** Tangent-space normal map derived from the height field (linear data). */
  readonly normalMap: THREE.CanvasTexture;
  /**
   * Packed linear ORM texture: R = ambient occlusion, G = roughness, B = metalness.
   * Bound to roughnessMap, metalnessMap and aoMap at once to save GPU memory
   * (three.js reads the matching channel of each slot).
   */
  readonly ormMap: THREE.CanvasTexture;
  /** Alias of ormMap (green channel = roughness). */
  readonly roughnessMap: THREE.CanvasTexture;
  /** Alias of ormMap (blue channel = metalness). */
  readonly metalnessMap: THREE.CanvasTexture;
  /** Alias of ormMap (red channel = AO, uv channel 0). */
  readonly aoMap: THREE.CanvasTexture;
  /** sRGB emissive mask; only present for conduitPanel. */
  readonly emissiveMap?: THREE.CanvasTexture;
  /** Edge length of the square tile in pixels. */
  readonly size: number;
  /** World metres covered by one tile repeat (for UV scaling). */
  readonly metersPerTile: number;
  /** Suggested MeshStandardMaterial scalars for this surface. */
  readonly materialHints: MaterialHints;
}

export interface DecalTexture {
  readonly id: DecalId;
  /** sRGB RGBA sprite with soft alpha. ClampToEdge wrapping. */
  readonly map: THREE.CanvasTexture;
  readonly size: number;
}

export interface FacilityTextureOptions {
  /** Tile size in pixels (rounded to a power of two, 64..1024). Default 256. */
  readonly size?: number;
  /** Seed offset for variation. Default 1337. */
  readonly seed?: number;
  /** Renderer used to clamp anisotropy to hardware limits. */
  readonly renderer?: THREE.WebGLRenderer;
  /** Desired anisotropy, clamped to min(requested, hardware max, 8). Default 4. */
  readonly anisotropy?: number;
  /** Skip AO generation (AO channel = 1) to save generation time. Default false. */
  readonly skipAo?: boolean;
  /**
   * Store albedo, normal and ORM at half resolution (e.g. 128px for size 256)
   * to cut texture memory by 4x on the low quality preset. Default false.
   */
  readonly halfResolutionMaps?: boolean;
  /** Decal sprite size. Default = size. */
  readonly decalSize?: number;
}

export interface FacilityTextureLibrary {
  readonly size: number;
  readonly sets: Readonly<Record<FacilityTextureId, PbrTextureSet>>;
  readonly decals: Readonly<Record<DecalId, DecalTexture>>;
  /** Estimated GPU memory of this library's textures, including mipmaps, in bytes. */
  memoryBytes(): number;
  /** Dispose every texture in this library, release canvases, and drop cache entries. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Small math helpers
// ---------------------------------------------------------------------------

type RGB = readonly [number, number, number];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0 || 1e-6));
  return t * t * (3 - 2 * t);
}

function fract(v: number): number {
  return v - Math.floor(v);
}

function wrapIndex(i: number, n: number): number {
  const m = i % n;
  return m < 0 ? m + n : m;
}

/** Deterministic 32-bit integer hash -> [0, 1). */
function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function hash1(i: number, seed: number): number {
  return hash2(i, 0x5bd1e995, seed);
}

/** Shortest wrapped distance between two normalized coordinates on a unit tile. */
function wrapDist(a: number, b: number): number {
  const d = Math.abs(a - b);
  return d > 0.5 ? 1 - d : d;
}

function mixRGB(a: RGB, b: RGB, t: number): RGB {
  const k = clamp01(t);
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}

function scaleRGB(a: RGB, k: number): RGB {
  return [clamp01(a[0] * k), clamp01(a[1] * k), clamp01(a[2] * k)];
}

// ---------------------------------------------------------------------------
// Periodic noise (tileable)
// ---------------------------------------------------------------------------

/** Value noise on a lattice with independent integer periods per axis. */
function latticeNoise(x: number, y: number, px: number, py: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const ix0 = wrapIndex(x0, px);
  const iy0 = wrapIndex(y0, py);
  const ix1 = wrapIndex(x0 + 1, px);
  const iy1 = wrapIndex(y0 + 1, py);
  const a = hash2(ix0, iy0, seed);
  const b = hash2(ix1, iy0, seed);
  const c = hash2(ix0, iy1, seed);
  const d = hash2(ix1, iy1, seed);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}

/** Tileable fbm over normalized UV. basePeriod = lattice cells across the tile. */
function fbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * latticeNoise(u * period, v * period, period, period, seed + o * 101);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

/** Tileable stretched fbm: periodU cells across u, periodV across v. */
function stretchedNoise(u: number, v: number, periodU: number, periodV: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let pu = periodU;
  let pv = periodV;
  for (let o = 0; o < octaves; o++) {
    sum += amp * latticeNoise(u * pu, v * pv, pu, pv, seed + o * 57);
    norm += amp;
    amp *= 0.5;
    pu *= 2;
    pv *= 2;
  }
  return sum / norm;
}

interface WorleyResult {
  /** Distance to nearest feature point (cell units). */
  f1: number;
  /** Distance to second-nearest feature point. */
  f2: number;
  /** Hash of the nearest cell, [0, 1). */
  id: number;
}

/** Periodic Worley (cellular) noise with "cells" cells across the tile. */
function worley(u: number, v: number, cells: number, seed: number): WorleyResult {
  const x = u * cells;
  const y = v * cells;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let f1 = 1e9;
  let f2 = 1e9;
  let id = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const gx = cx + ox;
      const gy = cy + oy;
      const wx = wrapIndex(gx, cells);
      const wy = wrapIndex(gy, cells);
      const px = gx + hash2(wx, wy, seed);
      const py = gy + hash2(wx, wy, seed + 7919);
      const dx = px - x;
      const dy = py - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash2(wx, wy, seed + 104729);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { f1, f2, id };
}

// ---------------------------------------------------------------------------
// Surface buffers
// ---------------------------------------------------------------------------

class Surface {
  readonly size: number;
  /** sRGB-encoded albedo, 0..1. */
  readonly albedo: Float32Array;
  readonly height: Float32Array;
  readonly rough: Float32Array;
  readonly metal: Float32Array;
  readonly ao: Float32Array;
  /** sRGB-encoded emissive, 0..1. */
  readonly emissive: Float32Array;
  hasEmissive = false;

  constructor(size: number) {
    const n = size * size;
    this.size = size;
    this.albedo = new Float32Array(n * 3);
    this.height = new Float32Array(n);
    this.rough = new Float32Array(n);
    this.metal = new Float32Array(n);
    this.ao = new Float32Array(n).fill(1);
    this.emissive = new Float32Array(n * 3);
  }
}

function setPixel(s: Surface, i: number, c: RGB, rough: number, metal: number): void {
  s.albedo[i * 3] = c[0];
  s.albedo[i * 3 + 1] = c[1];
  s.albedo[i * 3 + 2] = c[2];
  s.rough[i] = clamp01(rough);
  s.metal[i] = clamp01(metal);
}

interface SurfaceOptions {
  /** Height-to-normal slope multiplier (calibrated at 256px). */
  readonly normalStrength: number;
  /** Cavity AO radius in texels at 256px. */
  readonly aoRadius?: number;
  readonly aoStrength?: number;
}

type Generator = (s: Surface, seed: number) => SurfaceOptions;

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

// --- Wet brutalist poured concrete: floor -----------------------------------

function genConcreteFloor(s: Surface, seed: number): SurfaceOptions {
  const n = s.size;
  const base: RGB = [0.43, 0.44, 0.43];
  const dark: RGB = [0.25, 0.26, 0.255];
  const rust: RGB = [0.36, 0.17, 0.07];
  const wet: RGB = [0.17, 0.18, 0.185];
  const rebar: RGB = [0.3, 0.13, 0.06];
  const jointW = 0.006;
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const i = y * n + x;
      const macro = fbm(u, v, 3, 4, seed);
      const grain = fbm(u, v, 48, 2, seed + 11);
      const agg = worley(u, v, 40, seed + 23);
      let c = mixRGB(dark, base, smoothstep(0.25, 0.8, macro));
      c = scaleRGB(c, 0.9 + grain * 0.2);
      if (agg.f1 < 0.22) c = scaleRGB(c, agg.id > 0.5 ? 1.18 : 0.82);
      let h = 0.5 + (macro - 0.5) * 0.08 + (grain - 0.5) * 0.06 + (agg.f1 < 0.22 ? 0.03 : 0);
      let rough = 0.82 + (grain - 0.5) * 0.12 - (macro - 0.5) * 0.08;
      let ao = 1;

      // Cracks following cellular borders, masked so they appear in patches.
      const cr = worley(u + fbm(u, v, 6, 2, seed + 5) * 0.05, v, 5, seed + 31);
      const crack = 1 - smoothstep(0.0, 0.025, cr.f2 - cr.f1);
      const crackMask = crack * smoothstep(0.45, 0.6, fbm(u, v, 4, 3, seed + 37));
      c = mixRGB(c, dark, crackMask * 0.8);
      h -= crackMask * 0.25;
      ao -= crackMask * 0.5;
      rough += crackMask * 0.1;

      // Expansion joints: 2x2 slabs per tile, chipped edges.
      const ju = Math.min(wrapDist(u, 0), wrapDist(u, 0.5));
      const jv = Math.min(wrapDist(v, 0), wrapDist(v, 0.5));
      const jd = Math.min(ju, jv);
      const chip = (fbm(u, v, 32, 2, seed + 41) - 0.5) * 0.006;
      const joint = 1 - smoothstep(jointW + chip, jointW + 0.006 + chip, jd);
      const jointEdge = (1 - smoothstep(jointW, jointW + 0.02, jd)) * (1 - joint);
      c = mixRGB(c, [0.06, 0.06, 0.06], joint);
      c = scaleRGB(c, 1 - jointEdge * 0.25);
      h -= joint * 0.35;
      ao -= joint * 0.6;
      rough = lerp(rough, 0.95, joint);

      // Rebar seam: faint groove with rust bleeding where reinforcement is close to the surface.
      const seamLine = 0.27 + Math.sin(u * Math.PI * 2) * 0.015;
      const seam = 1 - smoothstep(0.0, 0.012, wrapDist(v, seamLine));
      const seamBleed =
        (1 - smoothstep(0.0, 0.05, wrapDist(v, seamLine))) * smoothstep(0.4, 0.7, fbm(u, v, 8, 3, seed + 43));
      c = mixRGB(c, rebar, seamBleed * 0.45 + seam * 0.3);
      h -= seam * 0.05;

      // Rust streaks.
      const streakNoise = stretchedNoise(u, v, 40, 3, 3, seed + 47);
      const sources = smoothstep(0.62, 0.8, stretchedNoise(u, v, 12, 2, 2, seed + 53));
      const rustMask = smoothstep(0.58, 0.75, streakNoise) * sources;
      c = mixRGB(c, rust, rustMask * 0.55);
      rough += rustMask * 0.08;

      // Water puddles: dark and very smooth, with a damp ring.
      const puddleField = fbm(u, v, 3, 4, seed + 59) * 0.75 + fbm(u, v, 9, 2, seed + 61) * 0.25;
      const puddle = smoothstep(0.63, 0.67, puddleField);
      const damp = smoothstep(0.56, 0.65, puddleField);
      c = mixRGB(c, wet, damp * 0.3 + puddle * 0.4);
      rough = lerp(rough, 0.42, damp * 0.6);
      rough = lerp(rough, 0.08, puddle);
      h = lerp(h, 0.5, puddle * 0.85);

      setPixel(s, i, c, rough, 0.0);
      s.height[i] = h;
      s.ao[i] = clamp01(ao);
    }
  }
  return { normalStrength: 2.2, aoRadius: 3, aoStrength: 0.8 };
}

// --- Wet brutalist poured concrete: wall -------------------------------------

function genConcreteWall(s: Surface, seed: number): SurfaceOptions {
  const n = s.size;
  const base: RGB = [0.44, 0.45, 0.44];
  const dark: RGB = [0.26, 0.27, 0.27];
  const rust: RGB = [0.38, 0.18, 0.08];
  const grime: RGB = [0.08, 0.09, 0.075];
  const moss: RGB = [0.12, 0.16, 0.1];
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n; // canvas row; after flipY the bottom canvas row is texture v = 0
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const i = y * n + x;
      const macro = fbm(u, v, 3, 4, seed + 3);
      const grain = fbm(u, v, 56, 2, seed + 13);
      let c = mixRGB(dark, base, smoothstep(0.2, 0.85, macro));
      c = scaleRGB(c, 0.92 + grain * 0.16);
      let h = 0.55 + (macro - 0.5) * 0.05 + (grain - 0.5) * 0.05;
      let rough = 0.86 + (grain - 0.5) * 0.1;
      let ao = 1;

      // Vertical formwork seams and horizontal pour-lift lines.
      const seamU = Math.min(wrapDist(u, 0), wrapDist(u, 0.5));
      const liftV = Math.min(
        Math.min(wrapDist(v, 0), wrapDist(v, 0.25)),
        Math.min(wrapDist(v, 0.5), wrapDist(v, 0.75)),
      );
      const seam = 1 - smoothstep(0.002, 0.006, seamU);
      const lift = 1 - smoothstep(0.0015, 0.005, liftV);
      const lineMask = Math.max(seam, lift * 0.8);
      c = scaleRGB(c, 1 - lineMask * 0.45);
      h -= lineMask * 0.12;
      ao -= lineMask * 0.35;

      // Form-tie holes on a 4x4 grid, rust bleeding downward from each.
      const gu = fract(u * 4 + 0.5) - 0.5;
      const gv = fract(v * 4 + 0.5) - 0.5; // gv > 0 is below the hole (canvas down)
      const gd = Math.sqrt(gu * gu + gv * gv);
      const hole = 1 - smoothstep(0.035, 0.05, gd);
      const ring = (1 - smoothstep(0.05, 0.075, gd)) * (1 - hole);
      c = mixRGB(c, [0.05, 0.05, 0.05], hole);
      c = scaleRGB(c, 1 - ring * 0.15);
      h -= hole * 0.4;
      ao -= hole * 0.7;
      const dripLen = gv > 0 ? (1 - smoothstep(0.0, 0.35, gv)) * (1 - smoothstep(0.02, 0.045, Math.abs(gu))) : 0;
      const dripNoise = stretchedNoise(u, v, 24, 3, 2, seed + 17);
      c = mixRGB(c, rust, dripLen * smoothstep(0.4, 0.7, dripNoise) * 0.7);

      // Hairline cracks.
      const cr = worley(u, v + fbm(u, v, 5, 2, seed + 19) * 0.04, 4, seed + 29);
      const crack = (1 - smoothstep(0.0, 0.018, cr.f2 - cr.f1)) * smoothstep(0.5, 0.65, fbm(u, v, 3, 3, seed + 31));
      c = mixRGB(c, dark, crack * 0.7);
      h -= crack * 0.18;
      ao -= crack * 0.4;

      // Damp vertical runs.
      const run = smoothstep(0.6, 0.78, stretchedNoise(u, v, 28, 2, 3, seed + 67));
      c = scaleRGB(c, 1 - run * 0.22);
      rough -= run * 0.18;

      // Grime gradient near the floor: bottom of the canvas (large y) = wall base.
      const bottomness = v;
      const grimeNoise = fbm(u, v, 6, 3, seed + 71);
      const grimeMask = smoothstep(0.74, 1.0, bottomness + (grimeNoise - 0.5) * 0.16);
      c = mixRGB(c, grime, grimeMask * 0.75);
      c = mixRGB(c, moss, grimeMask * smoothstep(0.55, 0.75, grimeNoise) * 0.35);
      rough = lerp(rough, 0.55, grimeMask * 0.5);
      const splash = smoothstep(0.92, 1.0, bottomness) * smoothstep(0.4, 0.6, fbm(u, v, 16, 2, seed + 73));
      c = mixRGB(c, dark, splash * 0.4);

      setPixel(s, i, c, rough, 0.0);
      s.height[i] = h;
      s.ao[i] = clamp01(ao);
    }
  }
  return { normalStrength: 2.0, aoRadius: 3, aoStrength: 0.8 };
}

// --- Diamond plate ------------------------------------------------------------

function genDiamondPlate(s: Surface, seed: number): SurfaceOptions {
  const n = s.size;
  const steel: RGB = [0.36, 0.37, 0.39];
  const worn: RGB = [0.58, 0.59, 0.61];
  const rust: RGB = [0.34, 0.16, 0.07];
  const oil: RGB = [0.05, 0.045, 0.04];
  const cells = 4;
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const i = y * n + x;
      const a = (u + v) * cells;
      const b = (u - v) * cells;
      const fa = Math.abs(fract(a) - 0.5);
      const fb = Math.abs(fract(b) - 0.5);
      const parity = (Math.floor(a) + Math.floor(b)) & 1;
      const d = parity === 0 ? fa : fb;
      const along = parity === 0 ? fb : fa;
      const inLen = 1 - smoothstep(0.3, 0.4, along);
      const tread = (1 - smoothstep(0.1, 0.17, d)) * inLen;
      const treadTop = (1 - smoothstep(0.05, 0.11, d)) * inLen;

      const brush = stretchedNoise(u, v, 96, 4, 2, seed + 5);
      let c = scaleRGB(steel, 0.9 + brush * 0.2);
      let h = 0.3 + tread * 0.45;
      let rough = 0.5 + (brush - 0.5) * 0.1;
      let metal = 0.95;
      const wear = smoothstep(0.45, 0.7, fbm(u, v, 4, 3, seed + 7));
      c = mixRGB(c, worn, treadTop * wear * 0.8);
      rough -= treadTop * wear * 0.18;

      const valley = 1 - tread;
      const dirt = fbm(u, v, 8, 3, seed + 9);
      c = scaleRGB(c, 1 - valley * (0.25 + dirt * 0.25));
      rough += valley * 0.15;

      const rustMask = smoothstep(0.62, 0.74, fbm(u, v, 5, 4, seed + 11)) * (0.5 + valley * 0.5);
      c = mixRGB(c, rust, rustMask * 0.8);
      rough = lerp(rough, 0.9, rustMask);
      metal = lerp(metal, 0.15, rustMask);
      h += rustMask * (fbm(u, v, 40, 2, seed + 13) - 0.5) * 0.08;

      const oilMask = smoothstep(0.66, 0.74, fbm(u, v, 3, 3, seed + 15));
      c = mixRGB(c, oil, oilMask * 0.7);
      rough = lerp(rough, 0.18, oilMask);

      setPixel(s, i, c, rough, metal);
      s.height[i] = h;
    }
  }
  return { normalStrength: 3.0, aoRadius: 4, aoStrength: 1.0 };
}

// --- Perforated grate -----------------------------------------------------------

function genPerforatedGrate(s: Surface, seed: number): SurfaceOptions {
  const n = s.size;
  const steel: RGB = [0.33, 0.35, 0.37];
  const edgeHi: RGB = [0.55, 0.56, 0.58];
  const holeCol: RGB = [0.015, 0.017, 0.02];
  const rust: RGB = [0.33, 0.15, 0.06];
  const holes = 8;
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const i = y * n + x;
      const row = Math.floor(v * holes);
      const uu = u * holes + ((row & 1) === 1 ? 0.5 : 0);
      const hu = fract(uu) - 0.5;
      const hv = fract(v * holes) - 0.5;
      const qx = Math.max(Math.abs(hu) - 0.16, 0);
      const d = Math.sqrt(qx * qx + hv * hv);
      const hole = 1 - smoothstep(0.17, 0.2, d);
      const rim = (1 - smoothstep(0.2, 0.25, d)) * (1 - hole);

      const brush = fbm(u, v, 64, 2, seed + 3);
      let c = scaleRGB(steel, 0.9 + brush * 0.2);
      let h = 0.6;
      let rough = 0.48 + (brush - 0.5) * 0.1;
      let metal = 0.95;
      let ao = 1;
      c = mixRGB(c, edgeHi, rim * 0.5);
      rough -= rim * 0.1;

      const nubD = Math.hypot(fract(uu + 0.5) - 0.5, hv);
      const nub = (1 - smoothstep(0.05, 0.08, nubD)) * (1 - hole);
      h += nub * 0.08;

      const rustMask = smoothstep(0.6, 0.72, fbm(u, v, 5, 4, seed + 21));
      c = mixRGB(c, rust, rustMask * 0.75);
      rough = lerp(rough, 0.88, rustMask);
      metal = lerp(metal, 0.2, rustMask);

      c = mixRGB(c, holeCol, hole);
      h = lerp(h, 0.0, hole);
      rough = lerp(rough, 1.0, hole);
      metal = lerp(metal, 0.0, hole);
      ao = lerp(ao, 0.15, hole);

      setPixel(s, i, c, rough, metal);
      s.height[i] = h;
      s.ao[i] = ao;
    }
  }
  return { normalStrength: 3.5, aoRadius: 4, aoStrength: 1.0 };
}

// --- Reinforced military bulkhead / blast door steel ------------------------------

interface RivetSample {
  mask: number;
  d: number;
}

/** Rivets in a ring inset from each panel border. "panels" = panels per tile side. */
function rivetField(u: number, v: number, panels: number, perSide: number, inset: number): RivetSample {
  const lu = fract(u * panels);
  const lv = fract(v * panels);
  const spacing = (1 - inset * 2) / (perSide - 1);
  let best = 1e9;
  for (let k = 0; k < perSide; k++) {
    const t = inset + k * spacing;
    best = Math.min(best, Math.hypot(lu - t, lv - inset), Math.hypot(lu - t, lv - (1 - inset)));
    if (k > 0 && k < perSide - 1) {
      best = Math.min(best, Math.hypot(lu - inset, lv - t), Math.hypot(lu - (1 - inset), lv - t));
    }
  }
  return { mask: 1 - smoothstep(0.012, 0.015, best), d: best };
}

/** Worn stencilled block glyphs in a band across each panel; returns coverage [0, 1]. */
function stencilBand(u: number, v: number, seed: number): number {
  const lv = fract(v * 2);
  const lu = fract(u * 2);
  if (lv < 0.62 || lv > 0.74) return 0;
  if (lu < 0.18 || lu > 0.82) return 0;
  const gx = Math.floor((lu - 0.18) / 0.08);
  const gy = Math.floor((lv - 0.62) / 0.04);
  const fx = fract((lu - 0.18) / 0.08);
  const fy = fract((lv - 0.62) / 0.04);
  const panelKey = Math.floor(v * 2) * 3 + Math.floor(u * 2) * 7;
  if (hash2(gx, gy + panelKey, seed + 99) <= 0.45) return 0;
  const inside = fx > 0.15 && fx < 0.85 && fy > 0.15 && fy < 0.85 ? 1 : 0;
  const wear = smoothstep(0.35, 0.6, fbm(u, v, 20, 3, seed + 101));
  return inside * wear;
}

function genBulkhead(s: Surface, seed: number): SurfaceOptions {
  const n = s.size;
  const paint: RGB = [0.2, 0.24, 0.22];
  const paintWorn: RGB = [0.28, 0.3, 0.28];
  const steelRaw: RGB = [0.42, 0.43, 0.45];
  const rust: RGB = [0.36, 0.17, 0.07];
  const stencil: RGB = [0.72, 0.66, 0.3];
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const i = y * n + x;
      // 2x2 panels with bevelled seams.
      const pu = Math.min(wrapDist(u, 0), wrapDist(u, 0.5));
      const pv = Math.min(wrapDist(v, 0), wrapDist(v, 0.5));
      const pd = Math.min(pu, pv);
      const seam = 1 - smoothstep(0.004, 0.008, pd);
      const bevel = (1 - smoothstep(0.008, 0.03, pd)) * (1 - seam);

      // Brushed anisotropy: fine horizontal streaks.
      const brush = stretchedNoise(u, v, 128, 6, 2, seed + 2);
      const blotch = fbm(u, v, 4, 3, seed + 4);
      let c = mixRGB(paint, paintWorn, blotch);
      c = scaleRGB(c, 0.94 + brush * 0.12);
      let h = 0.55 + bevel * 0.18 - seam * 0.3;
      let rough = 0.62 + (brush - 0.5) * 0.12;
      let metal = 0.25;
      let ao = 1 - seam * 0.6;

      const riv = rivetField(u, v, 2, 8, 0.045);
      if (riv.mask > 0) {
        const dome = Math.sqrt(Math.max(0, 1 - (riv.d / 0.014) ** 2));
        h += riv.mask * dome * 0.22;
        c = scaleRGB(c, 1 + riv.mask * (dome - 0.4) * 0.35);
        rough -= riv.mask * 0.1;
        metal = lerp(metal, 0.8, riv.mask * 0.6);
      }

      // Chipped paint exposing bare steel, biased toward seams and edges.
      const chipNoise = fbm(u, v, 24, 3, seed + 6);
      const edgeBias = 1 - smoothstep(0.0, 0.12, pd);
      const chipT = 0.7 - edgeBias * 0.12;
      const chip = smoothstep(chipT, chipT + 0.04, chipNoise);
      c = mixRGB(c, scaleRGB(steelRaw, 0.9 + brush * 0.2), chip);
      rough = lerp(rough, 0.38 + (brush - 0.5) * 0.1, chip);
      metal = lerp(metal, 0.95, chip);
      h -= chip * 0.015;

      const scratch = smoothstep(0.78, 0.86, stretchedNoise(u + v * 0.3, v, 40, 60, 1, seed + 8));
      c = mixRGB(c, steelRaw, scratch * 0.5);
      metal = lerp(metal, 0.9, scratch * 0.5);

      const rustField = fbm(u, v, 7, 4, seed + 10);
      const rustMask = clamp01(smoothstep(0.58, 0.7, rustField) * (0.35 + edgeBias * 0.65 + riv.mask * 0.5));
      c = mixRGB(c, rust, rustMask * 0.7);
      rough = lerp(rough, 0.9, rustMask * 0.8);
      metal = lerp(metal, 0.1, rustMask * 0.8);

      const st = stencilBand(u, v, seed);
      c = mixRGB(c, stencil, st * 0.75);
      rough = lerp(rough, 0.7, st * 0.5);
      metal = lerp(metal, 0.05, st);

      setPixel(s, i, c, rough, metal);
      s.height[i] = h;
      s.ao[i] = clamp01(ao);
    }
  }
  return { normalStrength: 2.6, aoRadius: 3, aoStrength: 0.9 };
}

// --- Aged hazard caution striping -------------------------------------------------

function genHazard(s: Surface, seed: number): SurfaceOptions {
  const n = s.size;
  const yellow: RGB = [0.78, 0.6, 0.08];
  const black: RGB = [0.06, 0.06, 0.065];
  const primer: RGB = [0.3, 0.2, 0.16];
  const steel: RGB = [0.38, 0.39, 0.4];
  const rust: RGB = [0.36, 0.17, 0.07];
  const bands = 4; // integer count keeps diagonal stripes tileable
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const i = y * n + x;
      const stripe = fract((u + v) * bands) < 0.5;
      const grain = fbm(u, v, 48, 2, seed + 1);
      let c = stripe ? scaleRGB(yellow, 0.88 + grain * 0.2) : scaleRGB(black, 0.85 + grain * 0.3);
      let rough = stripe ? 0.55 : 0.6;
      let metal = 0.05;
      let h = stripe ? 0.51 : 0.5;
      let ao = 1;

      const scuff = smoothstep(
        0.72,
        0.82,
        stretchedNoise(u * 0.8 + v * 0.6, v * 0.8 - u * 0.6 + 3, 30, 50, 2, seed + 3),
      );
      const ch = worley(u, v, 14, seed + 5);
      const chipField = fbm(u, v, 6, 3, seed + 7);
      const chipZone = smoothstep(0.55, 0.66, chipField);
      const chip = (1 - smoothstep(0.25, 0.42, ch.f1)) * chipZone;
      const chipEdge = (1 - smoothstep(0.42, 0.5, ch.f1)) * (1 - chip) * chipZone;
      const deep = ch.id > 0.55;
      c = mixRGB(c, deep ? scaleRGB(steel, 0.85 + grain * 0.3) : primer, chip);
      rough = lerp(rough, deep ? 0.42 : 0.8, chip);
      metal = lerp(metal, deep ? 0.9 : 0.1, chip);
      h -= chip * 0.06;
      ao -= chip * 0.2;
      c = mixRGB(c, primer, chipEdge * 0.5);
      c = scaleRGB(c, 1 - scuff * 0.35);
      rough += scuff * 0.1;

      const dirt = smoothstep(0.5, 0.75, fbm(u, v, 5, 4, seed + 9));
      c = scaleRGB(c, 1 - dirt * 0.3);
      const rustMask = smoothstep(0.62, 0.72, fbm(u, v, 9, 3, seed + 11)) * chip;
      c = mixRGB(c, rust, rustMask * 0.7);
      rough = lerp(rough, 0.9, rustMask);
      metal = lerp(metal, 0.15, rustMask);

      const traffic = smoothstep(0.6, 0.8, stretchedNoise(u, v, 3, 12, 2, seed + 13));
      rough -= traffic * 0.12;

      setPixel(s, i, c, rough, metal);
      s.height[i] = h;
      s.ao[i] = clamp01(ao);
    }
  }
  return { normalStrength: 1.6, aoRadius: 2, aoStrength: 0.7 };
}

// --- Sterile cracked military bio-lab tile ------------------------------------------

function genBioLabTile(s: Surface, seed: number): SurfaceOptions {
  const n = s.size;
  const tileA: RGB = [0.62, 0.66, 0.66];
  const tileB: RGB = [0.52, 0.57, 0.58];
  const grout: RGB = [0.2, 0.2, 0.19];
  const groutDirty: RGB = [0.09, 0.09, 0.07];
  const blood: RGB = [0.2, 0.025, 0.02];
  const ichor: RGB = [0.08, 0.16, 0.05];
  const tiles = 6; // 6x6 tiles per 2.4 m -> 0.4 m tiles
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const i = y * n + x;
      const tu = fract(u * tiles);
      const tv = fract(v * tiles);
      const tx = Math.floor(u * tiles);
      const ty = Math.floor(v * tiles);
      const edge = Math.min(Math.min(tu, 1 - tu), Math.min(tv, 1 - tv));
      const groutW = 0.035;
      const groutMask = 1 - smoothstep(groutW, groutW + 0.02, edge);
      const bevel = (1 - smoothstep(groutW + 0.02, groutW + 0.07, edge)) * (1 - groutMask);

      const variation = hash2(tx, ty, seed + 3);
      const speck = fbm(u, v, 64, 2, seed + 5);
      let c = mixRGB(tileA, tileB, variation);
      c = scaleRGB(c, 0.95 + speck * 0.1);
      let h = 0.6 - bevel * 0.05;
      let rough = 0.28 + (speck - 0.5) * 0.08 + variation * 0.06;
      let ao = 1;

      if (hash2(tx, ty, seed + 9) > 0.62) {
        const cr = worley(u + fbm(u, v, 30, 2, seed + 11) * 0.01, v, tiles * 2, seed + 13);
        const crack = 1 - smoothstep(0.0, 0.035, cr.f2 - cr.f1);
        c = mixRGB(c, [0.15, 0.15, 0.15], crack * 0.8);
        h -= crack * 0.12;
        ao -= crack * 0.35;
      }

      if (groutMask > 0) {
        const dirt = fbm(u, v, 12, 3, seed + 15);
        const g = mixRGB(grout, groutDirty, smoothstep(0.35, 0.7, dirt));
        c = mixRGB(c, g, groutMask);
        h = lerp(h, 0.38, groutMask);
        rough = lerp(rough, 0.85, groutMask);
        ao = lerp(ao, 0.55, groutMask);
      }

      const stainField = fbm(u, v, 3, 4, seed + 17);
      const splatter = worley(u, v, 24, seed + 19);
      const drops = (1 - smoothstep(0.1, 0.3, splatter.f1)) * (splatter.id > 0.7 ? 1 : 0);
      const bloodMask = clamp01(smoothstep(0.58, 0.66, stainField) + drops * smoothstep(0.45, 0.55, stainField));
      const ichorMask = smoothstep(0.62, 0.7, fbm(u + 0.37, v + 0.11, 4, 4, seed + 21));
      c = mixRGB(c, blood, bloodMask * 0.85);
      c = mixRGB(c, ichor, ichorMask * 0.75);

      const damp = smoothstep(0.45, 0.7, fbm(u, v, 2, 3, seed + 23));
      rough = lerp(rough, 0.16, damp * 0.5 * (1 - groutMask));
      rough = lerp(rough, 0.12, clamp01(bloodMask + ichorMask) * 0.85);

      setPixel(s, i, c, rough, 0.0);
      s.height[i] = h;
      s.ao[i] = clamp01(ao);
    }
  }
  return { normalStrength: 2.4, aoRadius: 3, aoStrength: 0.9 };
}

// --- Glowing conduit / server panel ---------------------------------------------------

function genConduitPanel(s: Surface, seed: number): SurfaceOptions {
  const n = s.size;
  const panel: RGB = [0.12, 0.14, 0.16];
  const trim: RGB = [0.3, 0.32, 0.35];
  const glow: RGB = [0.25, 0.95, 1.0];
  const glowAlt: RGB = [0.55, 0.35, 1.0];
  s.hasEmissive = true;
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const i = y * n + x;
      const brush = stretchedNoise(u, v, 96, 8, 2, seed + 1);
      let c = scaleRGB(panel, 0.9 + brush * 0.2);
      let h = 0.5;
      let rough = 0.45 + (brush - 0.5) * 0.1;
      let metal = 0.85;
      let ao = 1;
      let e: RGB = [0, 0, 0];

      // Panel frame seams (2x2 panels).
      const su = Math.min(wrapDist(u, 0), wrapDist(u, 0.5));
      const sv = Math.min(wrapDist(v, 0), wrapDist(v, 0.5));
      const frame = 1 - smoothstep(0.006, 0.012, Math.min(su, sv));
      c = mixRGB(c, [0.03, 0.03, 0.035], frame);
      h -= frame * 0.25;
      ao -= frame * 0.5;

      const lu = fract(u * 2);
      const lv = fract(v * 2);
      const panelKey = Math.floor(u * 2) * 31 + Math.floor(v * 2) * 8;

      // Server rack vent slits.
      const slit = lv > 0.3 && lv < 0.7 && fract(lv * 20) < 0.45 && lu > 0.12 && lu < 0.62;
      if (slit) {
        c = scaleRGB(c, 0.25);
        h -= 0.2;
        ao -= 0.5;
        rough += 0.2;
      }

      // Glowing conduit channels: vertical trunk plus horizontal branches.
      const trunkD = Math.abs(lu - 0.8);
      const trunk = 1 - smoothstep(0.012, 0.02, trunkD);
      const branchSel = hash1(Math.floor(lv * 6) + panelKey, seed + 7) > 0.45;
      const branch =
        branchSel && lu > 0.62 && lu < 0.8 ? 1 - smoothstep(0.01, 0.018, Math.abs(fract(lv * 6) - 0.5)) : 0;
      const channel = Math.max(trunk, branch) * (1 - frame);
      const channelRim = (1 - smoothstep(0.02, 0.032, trunkD)) * (1 - trunk);
      c = mixRGB(c, trim, channelRim * 0.5);
      if (channel > 0) {
        const pulse = 0.8 + 0.2 * hash1(Math.floor(lv * 6), seed + 9);
        const alt = hash2(Math.floor(u * 2), Math.floor(v * 2), seed + 11) > 0.7;
        const g = alt ? glowAlt : glow;
        e = scaleRGB(g, channel * pulse);
        c = mixRGB(c, scaleRGB(g, 0.5), channel);
        h -= channel * 0.15;
        rough = lerp(rough, 0.25, channel);
        metal = lerp(metal, 0.1, channel);
      }

      // Indicator LEDs.
      if (lv > 0.1 && lv < 0.9) {
        const ledRow = Math.floor(lv * 8);
        const ledD = Math.hypot(lu - 0.08, (fract(lv * 8) - 0.5) / 8);
        const led = 1 - smoothstep(0.012, 0.018, ledD);
        if (led > 0) {
          const on = hash1(ledRow + panelKey, seed + 13) > 0.35;
          const lc: RGB = hash1(ledRow + Math.floor(v * 2) * 8, seed + 15) > 0.5 ? [1.0, 0.55, 0.1] : [0.3, 1.0, 0.4];
          e = mixRGB(e, on ? lc : [0, 0, 0], led);
          c = mixRGB(c, lc, led * 0.5);
        }
      }

      const dust = smoothstep(0.55, 0.8, fbm(u, v, 6, 3, seed + 17));
      c = scaleRGB(c, 1 - dust * 0.25);
      rough += dust * 0.15;

      setPixel(s, i, c, rough, metal);
      s.height[i] = h;
      s.ao[i] = clamp01(ao);
      s.emissive[i * 3] = e[0];
      s.emissive[i * 3 + 1] = e[1];
      s.emissive[i * 3 + 2] = e[2];
    }
  }
  return { normalStrength: 2.4, aoRadius: 3, aoStrength: 0.9 };
}

// --- Ceiling acoustic / ribbed metal panel ---------------------------------------------

function genCeilingPanel(s: Surface, seed: number): SurfaceOptions {
  const n = s.size;
  const metalCol: RGB = [0.3, 0.32, 0.34];
  const ribHi: RGB = [0.42, 0.44, 0.46];
  const ventDark: RGB = [0.02, 0.022, 0.025];
  const stain: RGB = [0.2, 0.15, 0.09];
  const panels = 2;
  const ribs = 24;
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const i = y * n + x;
      const ribPhase = fract(u * ribs);
      const rib = 0.5 - 0.5 * Math.cos(ribPhase * Math.PI * 2);
      const brush = stretchedNoise(u, v, 80, 6, 2, seed + 1);
      let c = mixRGB(metalCol, ribHi, rib * 0.6);
      c = scaleRGB(c, 0.94 + brush * 0.12);
      let h = 0.35 + rib * 0.25;
      let rough = 0.55 + (brush - 0.5) * 0.1 - rib * 0.05;
      let metal = 0.85;
      let ao = 0.75 + rib * 0.25;

      const pu = Math.min(wrapDist(u, 0), wrapDist(u, 1 / panels));
      const pv = Math.min(wrapDist(v, 0), wrapDist(v, 1 / panels));
      const pd = Math.min(pu, pv);
      const frame = 1 - smoothstep(0.012, 0.02, pd);
      c = mixRGB(c, scaleRGB(ribHi, 0.9), frame);
      h = lerp(h, 0.7, frame);
      ao = lerp(ao, 1, frame);
      const frameSeam = 1 - smoothstep(0.002, 0.005, pd);
      h -= frameSeam * 0.2;
      ao -= frameSeam * 0.4;

      const lu = fract(u * panels);
      const lv = fract(v * panels);
      const inVent = lu > 0.25 && lu < 0.75 && lv > 0.35 && lv < 0.65;
      const slot = inVent && fract(lv * panels * 14) < 0.5;
      const ventRim = !inVent && lu > 0.22 && lu < 0.78 && lv > 0.32 && lv < 0.68;
      if (ventRim) {
        h += 0.08;
        c = scaleRGB(c, 1.08);
      }
      if (slot) {
        c = mixRGB(c, ventDark, 0.9);
        h = 0.05;
        ao = 0.2;
        rough = 0.9;
        metal = 0.2;
      }

      const perfU = fract(u * ribs * 2) - 0.5;
      const perfV = fract(v * 48) - 0.5;
      const perf =
        (1 - smoothstep(0.18, 0.28, Math.hypot(perfU, perfV * 0.5))) * (rib > 0.7 && !inVent && !ventRim ? 1 : 0);
      c = scaleRGB(c, 1 - perf * 0.45);
      h -= perf * 0.06;
      ao -= perf * 0.2;

      const st = smoothstep(0.58, 0.72, fbm(u, v, 4, 4, seed + 5));
      c = mixRGB(c, stain, st * 0.5);
      rough += st * 0.15;
      metal = lerp(metal, 0.4, st * 0.6);

      setPixel(s, i, c, rough, metal);
      s.height[i] = h;
      s.ao[i] = clamp01(ao);
    }
  }
  return { normalStrength: 2.4, aoRadius: 3, aoStrength: 0.9 };
}

const generators: Record<FacilityTextureId, Generator> = {
  concreteFloor: genConcreteFloor,
  concreteWall: genConcreteWall,
  diamondPlate: genDiamondPlate,
  perforatedGrate: genPerforatedGrate,
  bulkheadSteel: genBulkhead,
  hazardStripes: genHazard,
  bioLabTile: genBioLabTile,
  conduitPanel: genConduitPanel,
  ceilingPanel: genCeilingPanel,
};

export const METERS_PER_TILE: Readonly<Record<FacilityTextureId, number>> = {
  concreteFloor: 4,
  concreteWall: 4,
  diamondPlate: 1.5,
  perforatedGrate: 1.5,
  bulkheadSteel: 3,
  hazardStripes: 1,
  bioLabTile: 2.4,
  conduitPanel: 2,
  ceilingPanel: 2.4,
};

const HINTS: Readonly<Record<FacilityTextureId, MaterialHints>> = {
  concreteFloor: { metalness: 0.0, roughness: 1.0, normalScale: 0.9, aoMapIntensity: 1.0, envMapIntensity: 1.0 },
  concreteWall: { metalness: 0.0, roughness: 1.0, normalScale: 1.0, aoMapIntensity: 1.0, envMapIntensity: 0.8 },
  diamondPlate: { metalness: 1.0, roughness: 1.0, normalScale: 1.1, aoMapIntensity: 1.0, envMapIntensity: 1.0 },
  perforatedGrate: { metalness: 1.0, roughness: 1.0, normalScale: 1.2, aoMapIntensity: 1.0, envMapIntensity: 1.0 },
  bulkheadSteel: { metalness: 1.0, roughness: 1.0, normalScale: 1.0, aoMapIntensity: 1.0, envMapIntensity: 1.0 },
  hazardStripes: { metalness: 1.0, roughness: 1.0, normalScale: 0.7, aoMapIntensity: 0.9, envMapIntensity: 0.9 },
  bioLabTile: { metalness: 0.0, roughness: 1.0, normalScale: 0.8, aoMapIntensity: 1.0, envMapIntensity: 1.1 },
  conduitPanel: { metalness: 1.0, roughness: 1.0, normalScale: 1.0, aoMapIntensity: 1.0, envMapIntensity: 1.0 },
  ceilingPanel: { metalness: 1.0, roughness: 1.0, normalScale: 1.0, aoMapIntensity: 1.0, envMapIntensity: 0.8 },
};

// ---------------------------------------------------------------------------
// Height -> normal (Sobel), cavity AO
// ---------------------------------------------------------------------------

function sobelNormal(height: Float32Array, size: number, strength: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const at = (x: number, y: number): number => height[wrapIndex(y, size) * size + wrapIndex(x, size)] ?? 0;
  // Keep the same world-space relief regardless of tile resolution.
  const k = strength * (size / 256);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * 0.125;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * 0.125;
      // Canvas rows run downward. flipY (default true) uploads the canvas bottom
      // to texture t = 0, so +T points up the canvas and green uses +dy.
      // This is the OpenGL convention three.js expects.
      let nx = -dx * k;
      let ny = dy * k;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (y * size + x) * 4;
      out[o] = (nx * 0.5 + 0.5) * 255;
      out[o + 1] = (ny * 0.5 + 0.5) * 255;
      out[o + 2] = (nz * 0.5 + 0.5) * 255;
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Darkens cavities: texels lower than their wrapped neighbourhood average. */
function cavityAo(s: Surface, radius: number, strength: number): void {
  const size = s.size;
  const r = Math.max(1, Math.round(radius * (size / 256)));
  const src = s.height;
  const tmp = new Float32Array(size * size);
  const dst = new Float32Array(size * size);
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[y * size + wrapIndex(x + k, size)] ?? 0;
      tmp[y * size + x] = sum * inv;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += tmp[wrapIndex(y + k, size) * size + x] ?? 0;
      dst[y * size + x] = sum * inv;
    }
  }
  for (let i = 0; i < size * size; i++) {
    const diff = (dst[i] ?? 0) - (src[i] ?? 0);
    if (diff > 0) s.ao[i] = clamp01((s.ao[i] ?? 1) * (1 - Math.min(1, diff * 3) * strength));
  }
}

// ---------------------------------------------------------------------------
// Canvas / texture helpers
// ---------------------------------------------------------------------------

function makeCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("pbrTextures: 2D canvas context unavailable");
  return ctx;
}

function canvasFromRGBA(size: number, rgba: Uint8ClampedArray): HTMLCanvasElement {
  const canvas = makeCanvas(size);
  const ctx = context2d(canvas);
  const img = ctx.createImageData(size, size);
  img.data.set(rgba);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function channelCanvas(size: number, fill: (i: number, out: [number, number, number]) => void): HTMLCanvasElement {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const tmp: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < size * size; i++) {
    fill(i, tmp);
    rgba[i * 4] = tmp[0] * 255;
    rgba[i * 4 + 1] = tmp[1] * 255;
    rgba[i * 4 + 2] = tmp[2] * 255;
    rgba[i * 4 + 3] = 255;
  }
  return canvasFromRGBA(size, rgba);
}

function releaseCanvas(tex: THREE.Texture): void {
  const img: unknown = tex.image;
  if (img instanceof HTMLCanvasElement) {
    img.width = 1;
    img.height = 1;
  }
}

export type TextureRole = "color" | "data";

export interface TextureSetup {
  readonly role: TextureRole;
  readonly anisotropy: number;
  readonly wrap?: THREE.Wrapping;
}

/** Applies colour space, wrapping, filtering and anisotropy consistently. */
export function configureTexture(tex: THREE.Texture, setup: TextureSetup): void {
  tex.colorSpace = setup.role === "color" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  const wrap = setup.wrap ?? THREE.RepeatWrapping;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = setup.anisotropy;
  tex.needsUpdate = true;
}

/** Clamp requested anisotropy to hardware support and a mobile-friendly ceiling of 8. */
export function safeAnisotropy(requested = 4, renderer?: THREE.WebGLRenderer): number {
  const hw = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
  return Math.max(1, Math.min(requested, hw, 8));
}

function toPowerOfTwo(size: number): number {
  const s = Math.max(64, Math.min(1024, Math.round(size)));
  return 2 ** Math.round(Math.log2(s));
}

/** Tile size per quality preset (mobile-first). */
export function sizeForQuality(quality: QualityPreset): number {
  return quality === "high" ? 512 : 256;
}

// ---------------------------------------------------------------------------
// Decals
// ---------------------------------------------------------------------------

function genDecal(id: DecalId, size: number, seed: number): HTMLCanvasElement {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const i = y * size + x;
      const dx = u - 0.5;
      const dy = v - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) * 2;
      const ang = Math.atan2(dy, dx);
      const n1 = fbm(u, v, 4, 4, seed + 1);
      const n2 = fbm(u, v, 12, 3, seed + 2);
      const wobble = (n1 - 0.5) * 0.55 + (n2 - 0.5) * 0.2;
      let a = 0;
      let c: RGB = [0, 0, 0];
      switch (id) {
        case "dirt": {
          a = (1 - smoothstep(0.3, 0.95, r + wobble)) * (0.55 + n2 * 0.4);
          c = mixRGB([0.2, 0.17, 0.12], [0.34, 0.3, 0.22], n2);
          break;
        }
        case "scorch": {
          const core = 1 - smoothstep(0.0, 0.45, r + wobble * 0.6);
          const halo = 1 - smoothstep(0.3, 0.9, r + wobble);
          a = Math.max(core, halo * 0.75);
          c = mixRGB([0.09, 0.07, 0.05], [0.01, 0.01, 0.01], core);
          const ash = smoothstep(0.6, 0.85, r) * (1 - smoothstep(0.85, 0.95, r));
          c = mixRGB(c, [0.25, 0.23, 0.2], ash * 0.5);
          break;
        }
        case "blood": {
          const pool = 1 - smoothstep(0.3, 0.7, r + wobble);
          const spikes = Math.max(0, Math.sin(ang * 7 + n1 * 6)) ** 6 * (1 - smoothstep(0.4, 1.0, r));
          const drops = worley(u, v, 9, seed + 5);
          const drop =
            (1 - smoothstep(0.08, 0.2, drops.f1)) * (drops.id > 0.6 ? 1 : 0) * (1 - smoothstep(0.55, 0.98, r));
          a = clamp01(Math.max(pool, Math.max(spikes * 0.85, drop * 0.9)));
          c = mixRGB([0.16, 0.015, 0.012], [0.05, 0.005, 0.005], pool);
          break;
        }
        case "oil": {
          const body = 1 - smoothstep(0.3, 0.85, r + wobble * 0.8);
          const rim = smoothstep(0.55, 0.8, r + wobble * 0.8) * body;
          a = body * 0.92;
          c = mixRGB([0.025, 0.025, 0.03], [0.07, 0.06, 0.09], fbm(u, v, 6, 3, seed + 9));
          // faint iridescent rim so oil reads on dark floors
          c = mixRGB(c, [0.16, 0.12, 0.2], rim * 0.6);
          break;
        }
      }
      // Fade to zero at the sprite border so clamped edges never show a hard line.
      a *= 1 - smoothstep(0.9, 1.0, Math.max(Math.abs(dx), Math.abs(dy)) * 2);
      rgba[i * 4] = c[0] * 255;
      rgba[i * 4 + 1] = c[1] * 255;
      rgba[i * 4 + 2] = c[2] * 255;
      rgba[i * 4 + 3] = clamp01(a) * 255;
    }
  }
  return canvasFromRGBA(size, rgba);
}

// ---------------------------------------------------------------------------
// Cache + library
// ---------------------------------------------------------------------------

const setCache = new Map<string, PbrTextureSet>();
const decalCache = new Map<string, DecalTexture>();

export const FACILITY_TEXTURE_IDS: readonly FacilityTextureId[] = [
  "concreteFloor",
  "concreteWall",
  "diamondPlate",
  "perforatedGrate",
  "bulkheadSteel",
  "hazardStripes",
  "bioLabTile",
  "conduitPanel",
  "ceilingPanel",
];

export const DECAL_IDS: readonly DecalId[] = ["dirt", "scorch", "blood", "oil"];

/** Returns a half-size, smoothly downsampled copy of a canvas and releases the source. */
function halfCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const size = Math.max(1, src.width >> 1);
  const dst = makeCanvas(size);
  const ctx = context2d(dst);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, size, size);
  src.width = 1;
  src.height = 1;
  return dst;
}

function buildSet(
  id: FacilityTextureId,
  size: number,
  seed: number,
  anisotropy: number,
  skipAo: boolean,
  half: boolean,
): PbrTextureSet {
  const s = new Surface(size);
  const opts = generators[id](s, seed);
  if (!skipAo) cavityAo(s, opts.aoRadius ?? 3, opts.aoStrength ?? 0.8);

  const albedo = channelCanvas(size, (i, out) => {
    out[0] = s.albedo[i * 3] ?? 0;
    out[1] = s.albedo[i * 3 + 1] ?? 0;
    out[2] = s.albedo[i * 3 + 2] ?? 0;
  });
  let normalCanvas = canvasFromRGBA(size, sobelNormal(s.height, size, opts.normalStrength));
  const ormCanvas = channelCanvas(size, (i, out) => {
    out[0] = skipAo ? 1 : (s.ao[i] ?? 1);
    out[1] = s.rough[i] ?? 1;
    out[2] = s.metal[i] ?? 0;
  });

  let albedoCanvas = albedo;
  let ormFinal = ormCanvas;
  let storedSize = size;
  if (half && size >= 128) {
    albedoCanvas = halfCanvas(albedo);
    normalCanvas = halfCanvas(normalCanvas);
    ormFinal = halfCanvas(ormCanvas);
    storedSize = size >> 1;
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  const normalMap = new THREE.CanvasTexture(normalCanvas);
  const ormMap = new THREE.CanvasTexture(ormFinal);
  configureTexture(map, { role: "color", anisotropy });
  configureTexture(normalMap, { role: "data", anisotropy });
  configureTexture(ormMap, { role: "data", anisotropy });
  ormMap.channel = 0;

  map.name = id + ".map";
  normalMap.name = id + ".normalMap";
  ormMap.name = id + ".ormMap";

  let emissiveMap: THREE.CanvasTexture | undefined;
  if (s.hasEmissive) {
    const eCanvas = channelCanvas(size, (i, out) => {
      out[0] = s.emissive[i * 3] ?? 0;
      out[1] = s.emissive[i * 3 + 1] ?? 0;
      out[2] = s.emissive[i * 3 + 2] ?? 0;
    });
    emissiveMap = new THREE.CanvasTexture(half && size >= 128 ? halfCanvas(eCanvas) : eCanvas);
    configureTexture(emissiveMap, { role: "color", anisotropy });
    emissiveMap.name = id + ".emissiveMap";
  }

  const base = {
    id,
    map,
    normalMap,
    ormMap,
    roughnessMap: ormMap,
    metalnessMap: ormMap,
    aoMap: ormMap,
    size: storedSize,
    metersPerTile: METERS_PER_TILE[id],
    materialHints: HINTS[id],
  };
  return emissiveMap ? { ...base, emissiveMap } : base;
}

/** Returns a cached PBR set, generating it on first request. */
export function getFacilityTextureSet(id: FacilityTextureId, options: FacilityTextureOptions = {}): PbrTextureSet {
  const size = toPowerOfTwo(options.size ?? 256);
  const seed = (options.seed ?? 1337) + FACILITY_TEXTURE_IDS.indexOf(id) * 17;
  const anisotropy = safeAnisotropy(options.anisotropy ?? 4, options.renderer);
  const skipAo = options.skipAo ?? false;
  const half = options.halfResolutionMaps ?? false;
  const key = [id, size, seed, anisotropy, skipAo ? 1 : 0, half ? 1 : 0].join("|");
  const hit = setCache.get(key);
  if (hit) return hit;
  const set = buildSet(id, size, seed, anisotropy, skipAo, half);
  setCache.set(key, set);
  return set;
}

/** Returns a cached decal sprite. */
export function getDecalTexture(id: DecalId, options: FacilityTextureOptions = {}): DecalTexture {
  const size = toPowerOfTwo(options.decalSize ?? options.size ?? 256);
  const seed = (options.seed ?? 1337) + DECAL_IDS.indexOf(id) * 29;
  const anisotropy = safeAnisotropy(options.anisotropy ?? 2, options.renderer);
  const key = [id, size, seed, anisotropy].join("|");
  const hit = decalCache.get(key);
  if (hit) return hit;
  const map = new THREE.CanvasTexture(genDecal(id, size, seed));
  configureTexture(map, { role: "color", anisotropy, wrap: THREE.ClampToEdgeWrapping });
  map.name = "decal." + id;
  const decal: DecalTexture = { id, map, size };
  decalCache.set(key, decal);
  return decal;
}

function textureBytes(t: THREE.Texture): number {
  const img: unknown = t.image;
  if (img instanceof HTMLCanvasElement) {
    const base = img.width * img.height * 4;
    return t.generateMipmaps ? Math.round(base * (4 / 3)) : base;
  }
  return 0;
}

/** Unique GPU textures of a set (ORM counted once). */
function setTextures(set: PbrTextureSet): THREE.Texture[] {
  const list: THREE.Texture[] = [set.map, set.normalMap, set.ormMap];
  if (set.emissiveMap) list.push(set.emissiveMap);
  return list;
}

/** Builds (or reuses cached) every facility set and decal. */
export function createFacilityTextureLibrary(options: FacilityTextureOptions = {}): FacilityTextureLibrary {
  const sets = {} as Record<FacilityTextureId, PbrTextureSet>;
  for (const id of FACILITY_TEXTURE_IDS) sets[id] = getFacilityTextureSet(id, options);
  const decals = {} as Record<DecalId, DecalTexture>;
  for (const id of DECAL_IDS) decals[id] = getDecalTexture(id, options);
  let disposed = false;
  return {
    size: toPowerOfTwo(options.size ?? 256),
    sets,
    decals,
    memoryBytes(): number {
      let total = 0;
      for (const id of FACILITY_TEXTURE_IDS) for (const t of setTextures(sets[id])) total += textureBytes(t);
      for (const id of DECAL_IDS) total += textureBytes(decals[id].map);
      return total;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      const owned = new Set<THREE.Texture>();
      for (const id of FACILITY_TEXTURE_IDS) {
        for (const t of setTextures(sets[id])) {
          owned.add(t);
          t.dispose();
          releaseCanvas(t);
        }
      }
      for (const id of DECAL_IDS) {
        owned.add(decals[id].map);
        decals[id].map.dispose();
        releaseCanvas(decals[id].map);
      }
      for (const [k, v] of setCache) if (setTextures(v).some((t) => owned.has(t))) setCache.delete(k);
      for (const [k, v] of decalCache) if (owned.has(v.map)) decalCache.delete(k);
    },
  };
}

/** Disposes and clears every cached texture (renderer teardown). */
export function disposeFacilityTextureCache(): void {
  for (const set of setCache.values()) {
    for (const t of setTextures(set)) {
      t.dispose();
      releaseCanvas(t);
    }
  }
  for (const d of decalCache.values()) {
    d.map.dispose();
    releaseCanvas(d.map);
  }
  setCache.clear();
  decalCache.clear();
}

/** Number of cached texture sets plus decals (diagnostics). */
export function facilityTextureCacheSize(): number {
  return setCache.size + decalCache.size;
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

export interface FacilityMaterialOverrides extends THREE.MeshStandardMaterialParameters {
  /** Multiplier applied on top of the set's suggested normalScale. */
  readonly normalStrengthMultiplier?: number;
}

/**
 * MeshStandardMaterial wired to a PBR set. roughness and metalness default to
 * 1.0 because the shader multiplies them by roughnessMap.g / metalnessMap.b.
 */
export function createFacilityMaterial(
  set: PbrTextureSet,
  overrides: FacilityMaterialOverrides = {},
): THREE.MeshStandardMaterial {
  const { normalStrengthMultiplier, ...rest } = overrides;
  const hints = set.materialHints;
  const ns = hints.normalScale * (normalStrengthMultiplier ?? 1);
  const mat = new THREE.MeshStandardMaterial({
    map: set.map,
    normalMap: set.normalMap,
    roughnessMap: set.roughnessMap,
    metalnessMap: set.metalnessMap,
    aoMap: set.aoMap,
    roughness: hints.roughness,
    metalness: hints.metalness,
    normalScale: new THREE.Vector2(ns, ns),
    aoMapIntensity: hints.aoMapIntensity,
    envMapIntensity: hints.envMapIntensity,
  });
  if (set.emissiveMap) {
    mat.emissiveMap = set.emissiveMap;
    mat.emissive = new THREE.Color(0xffffff);
    mat.emissiveIntensity = 1.6;
  }
  mat.setValues(rest);
  return mat;
}

export interface DecalMaterialOptions {
  readonly opacity?: number;
  readonly roughness?: number;
  readonly color?: THREE.ColorRepresentation;
}

/** Transparent, depth-write-off decal material with polygon offset to avoid z-fighting. */
export function createDecalMaterial(decal: DecalTexture, options: DecalMaterialOptions = {}): THREE.MeshStandardMaterial {
  const wet = decal.id === "oil" || decal.id === "blood";
  return new THREE.MeshStandardMaterial({
    map: decal.map,
    color: options.color ?? 0xffffff,
    transparent: true,
    opacity: options.opacity ?? 1,
    depthWrite: false,
    roughness: options.roughness ?? (wet ? 0.15 : 0.9),
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

// ---------------------------------------------------------------------------
// World-space UV scaling for BoxGeometry
// ---------------------------------------------------------------------------

export interface BoxSize {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface WorldPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface WorldUvOptions {
  /**
   * World position of the box centre (mesh.position). When given, UVs are
   * offset so neighbouring boxes continue the same texture.
   */
  readonly origin?: WorldPoint;
}

/**
 * Rescales BoxGeometry UVs so one texture repeat covers metersPerTile metres on
 * every face. Assumes the default 1 segment per side (4 vertices per face);
 * face order +X, -X, +Y, -Y, +Z, -Z.
 */
export function applyWorldScaleUVs(
  geometry: THREE.BufferGeometry,
  size: BoxSize,
  metersPerTile: number,
  options: WorldUvOptions = {},
): THREE.BufferGeometry {
  const uv = geometry.getAttribute("uv");
  if (!uv || uv.count !== 24) return geometry;
  const m = Math.max(1e-3, metersPerTile);
  const o = options.origin ?? { x: 0, y: 0, z: 0 };
  // Per face: u span (m), v span (m), u offset (m), v offset (m).
  // Signs follow BoxGeometry's udir/vdir so offsets match world axes.
  const faces: ReadonlyArray<readonly [number, number, number, number]> = [
    [size.z, size.y, -o.z, o.y], // +X
    [size.z, size.y, o.z, o.y], // -X
    [size.x, size.z, o.x, -o.z], // +Y
    [size.x, size.z, o.x, o.z], // -Y
    [size.x, size.y, o.x, o.y], // +Z
    [size.x, size.y, -o.x, o.y], // -Z
  ];
  for (let f = 0; f < 6; f++) {
    const face = faces[f];
    if (!face) continue;
    const [su, sv, ou, ov] = face;
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * (su / m) + ou / m, uv.getY(i) * (sv / m) + ov / m);
    }
  }
  uv.needsUpdate = true;
  return geometry;
}

/** BoxGeometry with world-scaled UVs, ready for a facility material. */
export function createWorldScaledBox(
  size: BoxSize,
  metersPerTile: number,
  origin?: WorldPoint,
): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(size.x, size.y, size.z);
  applyWorldScaleUVs(g, size, metersPerTile, origin ? { origin } : {});
  return g;
}

/**
 * Wall variant of applyWorldScaleUVs for the concreteWall set, whose grime
 * gradient is baked at the bottom of the tile. On the side faces (+X, -X, +Z,
 * -Z) v runs from 0 at the bottom edge to 1 at the top edge, so the floor grime
 * appears exactly once whatever the wall height; u runs along the wall in
 * world metres / metersPerTile so neighbouring wall segments line up. The thin
 * top and bottom caps are world-scaled on both axes.
 */
export function applyWallUVs(
  geometry: THREE.BufferGeometry,
  size: BoxSize,
  metersPerTile: number,
  options: WorldUvOptions = {},
): THREE.BufferGeometry {
  applyWorldScaleUVs(geometry, size, metersPerTile, options);
  const uv = geometry.getAttribute("uv");
  const pos = geometry.getAttribute("position");
  if (!uv || !pos || uv.count !== 24) return geometry;
  const o = options.origin ?? { x: 0, y: 0, z: 0 };
  const m = Math.max(1e-3, metersPerTile);
  const height = Math.max(1e-3, size.y);
  for (let f = 0; f < 6; f++) {
    if (f === 2 || f === 3) continue; // +Y / -Y caps
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      let along: number;
      if (f === 0 || f === 1) {
        const z = pos.getZ(i) + o.z;
        along = f === 0 ? -z : z;
      } else {
        const x = pos.getX(i) + o.x;
        along = f === 4 ? x : -x;
      }
      uv.setXY(i, along / m, (pos.getY(i) + height / 2) / height);
    }
  }
  uv.needsUpdate = true;
  return geometry;
}

/** BoxGeometry with wall UVs (grime pinned to the bottom of the side faces). */
export function createWallBox(size: BoxSize, metersPerTile: number, origin?: WorldPoint): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(size.x, size.y, size.z);
  applyWallUVs(g, size, metersPerTile, origin ? { origin } : {});
  return g;
}
