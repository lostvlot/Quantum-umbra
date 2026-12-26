// @ts-nocheck
import * as THREE from "three";

/**
 * grimeDecalKit.ts — Procedural High-Res Apocalyptic Grime, Gore, Stencil & Banner PBR Kit
 * Project Quantum Umbra: The Infinite Dead (Agent 17)
 *
 * Zero external URLs, 100% original procedural HTMLCanvasElement textures with paired
 * Albedo (sRGB), Roughness (linear — wet crimson/oil glossy vs matte dried edges),
 * and Bump (linear) maps for Three.js 0.188.0 / WebGL2 mobile.
 */

export type GrimeQualityTier = "low" | "mobile" | "high";

export type GrimeDecalTileName =
  | "bloodSplatterWet"
  | "bloodSplatterDried"
  | "bloodDragStreak"
  | "bloodHandprint"
  | "rustDrip"
  | "oilSpill"
  | "grimeLeak"
  | "sootScorch"
  | "crackedGlass"
  | "clawScratches"
  | "stencilBreached"
  | "stencilContainment"
  | "stencilDoNotOpen"
  | "chalkTallySos"
  | "bloodPoolEdge"
  | "moldStain";

export type BannerStyleName =
  | "quarantineYellow"
  | "breachCrimson"
  | "umbraCharcoal"
  | "cautionTape";

export interface DecalTileMeta {
  readonly name: GrimeDecalTileName;
  readonly col: number;
  readonly row: number;
  readonly category: "gore" | "grime" | "stencil";
  readonly defaultWidth: number;
  readonly defaultHeight: number;
}

export const DECAL_GRID_COLS = 4;
export const DECAL_GRID_ROWS = 4;

export const DECAL_TILES: Record<GrimeDecalTileName, DecalTileMeta> = {
  bloodSplatterWet:   { name: "bloodSplatterWet",   col: 0, row: 0, category: "gore",    defaultWidth: 1.35, defaultHeight: 1.35 },
  bloodSplatterDried: { name: "bloodSplatterDried", col: 1, row: 0, category: "gore",    defaultWidth: 1.45, defaultHeight: 1.45 },
  bloodDragStreak:    { name: "bloodDragStreak",    col: 2, row: 0, category: "gore",    defaultWidth: 1.15, defaultHeight: 2.35 },
  bloodHandprint:     { name: "bloodHandprint",     col: 3, row: 0, category: "gore",    defaultWidth: 0.58, defaultHeight: 0.85 },
  rustDrip:           { name: "rustDrip",           col: 0, row: 1, category: "grime",   defaultWidth: 1.10, defaultHeight: 1.95 },
  oilSpill:           { name: "oilSpill",           col: 1, row: 1, category: "grime",   defaultWidth: 1.75, defaultHeight: 1.55 },
  grimeLeak:          { name: "grimeLeak",          col: 2, row: 1, category: "grime",   defaultWidth: 2.40, defaultHeight: 1.10 },
  sootScorch:         { name: "sootScorch",         col: 3, row: 1, category: "grime",   defaultWidth: 1.65, defaultHeight: 1.65 },
  crackedGlass:       { name: "crackedGlass",       col: 0, row: 2, category: "grime",   defaultWidth: 1.25, defaultHeight: 1.25 },
  clawScratches:      { name: "clawScratches",      col: 1, row: 2, category: "gore",    defaultWidth: 0.92, defaultHeight: 0.92 },
  stencilBreached:    { name: "stencilBreached",    col: 2, row: 2, category: "stencil", defaultWidth: 1.95, defaultHeight: 0.98 },
  stencilContainment: { name: "stencilContainment", col: 3, row: 2, category: "stencil", defaultWidth: 1.85, defaultHeight: 0.95 },
  stencilDoNotOpen:   { name: "stencilDoNotOpen",   col: 0, row: 3, category: "stencil", defaultWidth: 1.65, defaultHeight: 0.92 },
  chalkTallySos:      { name: "chalkTallySos",      col: 1, row: 3, category: "stencil", defaultWidth: 1.35, defaultHeight: 0.95 },
  bloodPoolEdge:      { name: "bloodPoolEdge",      col: 2, row: 3, category: "gore",    defaultWidth: 1.85, defaultHeight: 1.65 },
  moldStain:          { name: "moldStain",          col: 3, row: 3, category: "grime",   defaultWidth: 1.95, defaultHeight: 1.55 },
};

export interface BannerTileUv {
  readonly style: BannerStyleName;
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
}

export const BANNER_TILES: Record<BannerStyleName, BannerTileUv> = {
  quarantineYellow: { style: "quarantineYellow", u0: 0.005, u1: 0.245, v0: 0.01, v1: 0.99 },
  breachCrimson:    { style: "breachCrimson",    u0: 0.255, u1: 0.495, v0: 0.01, v1: 0.99 },
  umbraCharcoal:    { style: "umbraCharcoal",    u0: 0.505, u1: 0.745, v0: 0.01, v1: 0.99 },
  cautionTape:      { style: "cautionTape",      u0: 0.755, u1: 0.995, v0: 0.01, v1: 0.99 },
};

export interface GrimeDecalKitOptions {
  readonly quality?: GrimeQualityTier;
  readonly seed?: number;
  readonly maxAnisotropy?: number;
}

export interface GrimeDecalKit {
  readonly quality: GrimeQualityTier;
  readonly decalAlbedo: THREE.CanvasTexture;
  readonly decalRoughness: THREE.CanvasTexture;
  readonly decalBump: THREE.CanvasTexture;
  readonly bannerAlbedo: THREE.CanvasTexture;
  readonly bannerRoughness: THREE.CanvasTexture;
  readonly debrisAlbedo: THREE.CanvasTexture;
  readonly debrisRoughness: THREE.CanvasTexture;
  readonly debrisBump: THREE.CanvasTexture;
  readonly grimeMaterial: THREE.MeshStandardMaterial;
  readonly goreMaterial: THREE.MeshStandardMaterial;
  readonly bannerMaterial: THREE.MeshStandardMaterial;
  readonly bannerWindUniform: { value: number };
  readonly debrisMaterial: THREE.MeshStandardMaterial;
  readonly metalDebrisMaterial: THREE.MeshStandardMaterial;
  readonly dispose: () => void;
}

// ---------------------------------------------------------------------------
// Deterministic PRNG & 2D value noise
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2i(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2i(xi, yi, seed);
  const b = hash2i(xi + 1, yi, seed);
  const c = hash2i(xi, yi + 1, seed);
  const d = hash2i(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm2(x: number, y: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(x * freq, y * freq, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum / norm;
}

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("grimeDecalKit: failed to acquire 2D canvas context");
  return { canvas, ctx };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// ---------------------------------------------------------------------------
// Atlas UV helper (Three.js flipY=true: canvas row 0 is top -> v = 1)
// ---------------------------------------------------------------------------

export function getDecalTileUvRect(name: GrimeDecalTileName): {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
} {
  const meta = DECAL_TILES[name];
  const pad = 0.008;
  const cellW = 1 / DECAL_GRID_COLS;
  const cellH = 1 / DECAL_GRID_ROWS;
  const u0 = meta.col * cellW + pad;
  const u1 = (meta.col + 1) * cellW - pad;
  const v1 = 1 - meta.row * cellH - pad;
  const v0 = 1 - (meta.row + 1) * cellH + pad;
  return { u0, v0, u1, v1 };
}

// ---------------------------------------------------------------------------
// Decal Atlas Painter (Albedo + Roughness + Bump)
// ---------------------------------------------------------------------------

interface TileCtx {
  readonly a: CanvasRenderingContext2D;
  readonly r: CanvasRenderingContext2D;
  readonly b: CanvasRenderingContext2D;
  readonly ox: number;
  readonly oy: number;
  readonly s: number;
  readonly rng: () => number;
}

function withTileClip(t: TileCtx, drawFn: () => void): void {
  const contexts = [t.a, t.r, t.b];
  for (const ctx of contexts) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(t.ox + 2, t.oy + 2, t.s - 4, t.s - 4);
    ctx.clip();
    ctx.translate(t.ox, t.oy);
  }
  drawFn();
  for (const ctx of contexts) {
    ctx.restore();
  }
}

function roughGray(roughness01: number): string {
  const g = Math.round(clamp01(roughness01) * 255);
  return `rgb(${g},${g},${g})`;
}

function bumpGray(height01: number): string {
  const g = Math.round(clamp01(height01) * 255);
  return `rgb(${g},${g},${g})`;
}

function drawOrganicBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rng: () => number,
  lobes = 18,
  jitter = 0.34,
): void {
  ctx.beginPath();
  for (let i = 0; i <= lobes; i++) {
    const ang = (i / lobes) * Math.PI * 2;
    const wobble = 1 + (rng() - 0.5) * 2 * jitter + Math.sin(ang * 3 + rng()) * 0.14;
    const px = cx + Math.cos(ang) * rx * wobble;
    const py = cy + Math.sin(ang) * ry * wobble;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function paintBloodSplatter(t: TileCtx, wet: boolean): void {
  const { a, r, b, s, rng } = t;
  const cx = s * 0.5;
  const cy = s * 0.46;

  // Outer dried halo (matte)
  for (let i = 0; i < 6; i++) {
    const dx = (rng() - 0.5) * s * 0.22;
    const dy = (rng() - 0.5) * s * 0.22;
    const rad = s * (0.14 + rng() * 0.13);
    const grad = a.createRadialGradient(cx + dx, cy + dy, rad * 0.1, cx + dx, cy + dy, rad);
    if (wet) {
      grad.addColorStop(0, "rgba(34, 3, 6, 0.97)");
      grad.addColorStop(0.55, "rgba(62, 5, 9, 0.88)");
      grad.addColorStop(0.84, "rgba(58, 12, 10, 0.55)");
      grad.addColorStop(1, "rgba(38, 10, 8, 0)");
    } else {
      grad.addColorStop(0, "rgba(48, 12, 10, 0.90)");
      grad.addColorStop(0.55, "rgba(68, 18, 13, 0.74)");
      grad.addColorStop(0.86, "rgba(42, 16, 12, 0.42)");
      grad.addColorStop(1, "rgba(30, 12, 9, 0)");
    }
    drawOrganicBlob(a, cx + dx, cy + dy, rad, rad * (0.85 + rng() * 0.3), rng, 20, 0.28);
    a.fillStyle = grad;
    a.fill();

    // Roughness: wet blood has glossy low-roughness center (0.11), dried edges matte (0.88)
    const rGrad = r.createRadialGradient(cx + dx, cy + dy, rad * 0.1, cx + dx, cy + dy, rad);
    rGrad.addColorStop(0, wet ? "rgba(92,92,92,0.95)" : "rgba(196,196,196,0.92)");
    rGrad.addColorStop(0.62, wet ? "rgba(122,122,122,0.9)" : "rgba(226,226,226,0.92)");
    rGrad.addColorStop(1, "rgba(235,235,235,0.0)");
    r.fillStyle = rGrad;
    r.beginPath();
    r.arc(cx + dx, cy + dy, rad, 0, Math.PI * 2);
    r.fill();

    b.fillStyle = wet ? "rgba(168,168,168,0.45)" : "rgba(185,185,185,0.6)";
    b.beginPath();
    b.arc(cx + dx, cy + dy, rad * 0.78, 0, Math.PI * 2);
    b.fill();
  }

  // Directional arterial spray droplets
  const drops = wet ? 64 : 46;
  for (let i = 0; i < drops; i++) {
    const ang = rng() * Math.PI * 2;
    const dist = s * (0.12 + Math.pow(rng(), 0.75) * 0.34);
    const px = cx + Math.cos(ang) * dist;
    const py = cy + Math.sin(ang) * dist;
    const len = s * (0.012 + rng() * 0.055);
    const wid = s * (0.005 + rng() * 0.016);

    a.save();
    a.translate(px, py);
    a.rotate(ang);
    a.fillStyle = wet
      ? `rgba(${66 + Math.floor(rng() * 22)}, ${5 + Math.floor(rng() * 6)}, 8, ${0.72 + rng() * 0.25})`
      : `rgba(${56 + Math.floor(rng() * 24)}, ${14 + Math.floor(rng() * 10)}, 11, ${0.62 + rng() * 0.28})`;
    a.beginPath();
    a.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
    a.fill();
    a.restore();

    r.save();
    r.translate(px, py);
    r.rotate(ang);
    r.fillStyle = wet ? roughGray(0.36) : roughGray(0.84);
    r.beginPath();
    r.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
    r.fill();
    r.restore();
  }

  // Gravity drips running down
  const drips = wet ? 10 : 6;
  for (let i = 0; i < drips; i++) {
    const dx = cx + (rng() - 0.5) * s * 0.36;
    const startY = cy + (rng() - 0.2) * s * 0.16;
    const dripLen = s * (0.14 + rng() * 0.28);
    const w = s * (0.007 + rng() * 0.012);

    a.strokeStyle = wet ? "rgba(88, 6, 9, 0.86)" : "rgba(54, 15, 11, 0.72)";
    a.lineWidth = w;
    a.lineCap = "round";
    a.beginPath();
    a.moveTo(dx, startY);
    a.quadraticCurveTo(dx + (rng() - 0.5) * s * 0.03, startY + dripLen * 0.5, dx + (rng() - 0.5) * s * 0.02, startY + dripLen);
    a.stroke();

    // Bead at bottom
    a.fillStyle = wet ? "rgba(84, 6, 9, 0.94)" : "rgba(58, 14, 11, 0.78)";
    a.beginPath();
    a.arc(dx, startY + dripLen, w * 0.85, 0, Math.PI * 2);
    a.fill();

    r.strokeStyle = wet ? roughGray(0.36) : roughGray(0.86);
    r.lineWidth = w;
    r.beginPath();
    r.moveTo(dx, startY);
    r.lineTo(dx, startY + dripLen);
    r.stroke();
  }
}

function paintBloodDragStreak(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  const bands = 14;
  for (let i = 0; i < bands; i++) {
    const bx = s * (0.18 + (i / (bands - 1)) * 0.64 + (rng() - 0.5) * 0.04);
    const y0 = s * (0.06 + rng() * 0.12);
    const y1 = s * (0.74 + rng() * 0.20);
    const w = s * (0.018 + rng() * 0.044);

    const grad = a.createLinearGradient(bx, y0, bx, y1);
    grad.addColorStop(0, "rgba(74, 8, 9, 0.88)");
    grad.addColorStop(0.45, "rgba(96, 10, 12, 0.72)");
    grad.addColorStop(0.82, "rgba(62, 12, 11, 0.34)");
    grad.addColorStop(1, "rgba(44, 10, 9, 0.0)");

    a.strokeStyle = grad;
    a.lineWidth = w;
    a.lineCap = "round";
    a.beginPath();
    a.moveTo(bx, y0);
    a.bezierCurveTo(
      bx + (rng() - 0.5) * s * 0.08,
      y0 + (y1 - y0) * 0.33,
      bx + (rng() - 0.5) * s * 0.08,
      y0 + (y1 - y0) * 0.66,
      bx + (rng() - 0.5) * s * 0.05,
      y1,
    );
    a.stroke();

    // Glossy center streaks, matte outer streaks
    const centerFactor = 1 - Math.abs(i / (bands - 1) - 0.5) * 2;
    r.strokeStyle = roughGray(0.82 - centerFactor * 0.64);
    r.lineWidth = w * 0.85;
    r.beginPath();
    r.moveTo(bx, y0);
    r.lineTo(bx, y1 * 0.9);
    r.stroke();

    b.strokeStyle = bumpGray(0.56 + centerFactor * 0.18);
    b.lineWidth = w * 0.5;
    b.beginPath();
    b.moveTo(bx, y0);
    b.lineTo(bx, y1 * 0.85);
    b.stroke();
  }
}

function paintBloodHandprint(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  const px = s * 0.50;
  const py = s * 0.42;

  // Palm smear sliding downward
  const palmGrad = a.createLinearGradient(px, py - s * 0.08, px, py + s * 0.42);
  palmGrad.addColorStop(0, "rgba(92, 8, 10, 0.92)");
  palmGrad.addColorStop(0.55, "rgba(74, 10, 10, 0.68)");
  palmGrad.addColorStop(1, "rgba(52, 10, 9, 0.0)");

  a.fillStyle = palmGrad;
  a.beginPath();
  a.ellipse(px, py + s * 0.06, s * 0.16, s * 0.18, 0.04, 0, Math.PI * 2);
  a.fill();

  // Five fingers + downward drag trails
  const fingers = [
    { x: -0.17, y: -0.02, len: 0.15, w: 0.045, ang: -0.45 }, // thumb
    { x: -0.11, y: -0.19, len: 0.21, w: 0.042, ang: -0.12 }, // index
    { x: -0.02, y: -0.23, len: 0.24, w: 0.044, ang: 0.0 },   // middle
    { x: 0.07,  y: -0.20, len: 0.21, w: 0.041, ang: 0.1 },   // ring
    { x: 0.14,  y: -0.13, len: 0.16, w: 0.036, ang: 0.24 },  // pinky
  ];

  for (const f of fingers) {
    const fx = px + f.x * s;
    const fy = py + f.y * s;
    const drag = s * (0.28 + rng() * 0.18);

    // Drag smear under finger
    const dg = a.createLinearGradient(fx, fy, fx, fy + drag);
    dg.addColorStop(0, "rgba(104, 9, 12, 0.88)");
    dg.addColorStop(0.65, "rgba(70, 10, 10, 0.45)");
    dg.addColorStop(1, "rgba(48, 9, 9, 0)");
    a.strokeStyle = dg;
    a.lineWidth = f.w * s * 0.92;
    a.lineCap = "round";
    a.beginPath();
    a.moveTo(fx, fy);
    a.lineTo(fx + (rng() - 0.5) * s * 0.03, fy + drag);
    a.stroke();

    // Fingertip pad
    a.save();
    a.translate(fx, fy);
    a.rotate(f.ang);
    a.fillStyle = "rgba(96, 7, 10, 0.94)";
    a.beginPath();
    a.ellipse(0, 0, f.w * s * 0.55, f.len * s * 0.34, 0, 0, Math.PI * 2);
    a.fill();
    a.restore();

    r.strokeStyle = roughGray(0.18);
    r.lineWidth = f.w * s * 0.85;
    r.beginPath();
    r.moveTo(fx, fy);
    r.lineTo(fx, fy + drag * 0.72);
    r.stroke();

    b.strokeStyle = bumpGray(0.66);
    b.lineWidth = f.w * s * 0.6;
    b.beginPath();
    b.moveTo(fx, fy);
    b.lineTo(fx, fy + drag * 0.65);
    b.stroke();
  }
}

function paintRustDrip(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  // Organic corroded seam blotches (no rectangular edge!)
  for (let i = 0; i < 9; i++) {
    const bx = s * (0.18 + (i / 8) * 0.64 + (rng() - 0.5) * 0.05);
    const by = s * (0.10 + rng() * 0.08);
    const rad = s * (0.06 + rng() * 0.08);
    const g = a.createRadialGradient(bx, by, 1, bx, by, rad);
    g.addColorStop(0, "rgba(84, 34, 14, 0.84)");
    g.addColorStop(0.55, "rgba(104, 46, 18, 0.48)");
    g.addColorStop(1, "rgba(74, 34, 14, 0)");
    a.fillStyle = g;
    a.beginPath();
    a.arc(bx, by, rad, 0, Math.PI * 2);
    a.fill();
  }

  // Irregular tapered vertical iron-oxide streaks
  for (let i = 0; i < 32; i++) {
    const u = rng();
    // Fade probability near left/right tile edges so zero box edges show
    const edgeFade = Math.sin(u * Math.PI);
    const x = s * (0.12 + u * 0.76);
    const y0 = s * (0.08 + rng() * 0.12);
    const len = s * (0.24 + rng() * 0.58) * (0.45 + 0.55 * edgeFade);
    const w = s * (0.008 + rng() * 0.026);
    const g = a.createLinearGradient(x, y0, x, y0 + len);
    const hueShift = Math.floor(rng() * 26);
    g.addColorStop(0, `rgba(${88 + hueShift}, ${36 + Math.floor(hueShift * 0.45)}, 14, ${(0.76 * edgeFade).toFixed(2)})`);
    g.addColorStop(0.45, `rgba(${112 + hueShift}, ${52 + Math.floor(hueShift * 0.45)}, 19, ${(0.46 * edgeFade).toFixed(2)})`);
    g.addColorStop(1, "rgba(68, 30, 14, 0)");
    a.strokeStyle = g;
    a.lineWidth = w;
    a.lineCap = "round";
    a.beginPath();
    a.moveTo(x, y0);
    a.quadraticCurveTo(x + (rng() - 0.5) * s * 0.03, y0 + len * 0.5, x + (rng() - 0.5) * s * 0.02, y0 + len);
    a.stroke();

    r.strokeStyle = roughGray(0.92);
    r.lineWidth = w;
    r.beginPath();
    r.moveTo(x, y0);
    r.lineTo(x, y0 + len * 0.85);
    r.stroke();

    b.strokeStyle = bumpGray(0.62);
    b.lineWidth = w * 0.55;
    b.beginPath();
    b.moveTo(x, y0);
    b.lineTo(x, y0 + len * 0.8);
    b.stroke();
  }
}

function paintOilSpill(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  const cx = s * 0.5;
  const cy = s * 0.5;
  for (let i = 0; i < 4; i++) {
    const dx = (rng() - 0.5) * s * 0.14;
    const dy = (rng() - 0.5) * s * 0.14;
    const rad = s * (0.24 + rng() * 0.16);
    drawOrganicBlob(a, cx + dx, cy + dy, rad, rad * (0.78 + rng() * 0.34), rng, 22, 0.22);
    const grad = a.createRadialGradient(cx + dx, cy + dy, rad * 0.1, cx + dx, cy + dy, rad);
    grad.addColorStop(0, "rgba(10, 12, 16, 0.94)");
    grad.addColorStop(0.58, "rgba(18, 22, 26, 0.86)");
    grad.addColorStop(0.76, "rgba(38, 30, 44, 0.62)"); // subtle petrochemical sheen
    grad.addColorStop(0.92, "rgba(24, 24, 20, 0.28)");
    grad.addColorStop(1, "rgba(16, 16, 14, 0)");
    a.fillStyle = grad;
    a.fill();

    // Super glossy wet oil center (0.08), dusty rim
    const rg = r.createRadialGradient(cx + dx, cy + dy, rad * 0.1, cx + dx, cy + dy, rad);
    rg.addColorStop(0, "rgba(52,52,52,0.98)");
    rg.addColorStop(0.72, "rgba(96,96,96,0.92)");
    rg.addColorStop(1, "rgba(220,220,220,0)");
    r.fillStyle = rg;
    r.beginPath();
    r.arc(cx + dx, cy + dy, rad, 0, Math.PI * 2);
    r.fill();

    b.fillStyle = "rgba(136,136,136,0.4)";
    b.beginPath();
    b.arc(cx + dx, cy + dy, rad * 0.85, 0, Math.PI * 2);
    b.fill();
  }
}

function paintGrimeLeak(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  // Softly feathered dampness blotches along bottom baseboard (zero rectangular borders!)
  for (let i = 0; i < 48; i++) {
    const u = rng();
    const edgeFade = Math.pow(Math.sin(u * Math.PI), 0.75);
    const cx = s * (0.08 + u * 0.84);
    const cy = s * (0.98 - rng() * 0.24);
    const rx = s * (0.05 + rng() * 0.14);
    const ry = s * (0.14 + rng() * 0.42) * (0.4 + 0.6 * edgeFade);
    const g = a.createRadialGradient(cx, cy, 1, cx, cy, Math.max(rx, ry));
    g.addColorStop(0, `rgba(16, 18, 14, ${(0.62 * edgeFade).toFixed(2)})`);
    g.addColorStop(0.5, `rgba(32, 30, 22, ${(0.32 * edgeFade).toFixed(2)})`);
    g.addColorStop(1, "rgba(28, 26, 20, 0)");
    a.save();
    a.translate(cx, cy);
    a.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
    a.fillStyle = g;
    a.beginPath();
    a.arc(0, 0, Math.max(rx, ry), 0, Math.PI * 2);
    a.fill();
    a.restore();

    r.fillStyle = roughGray(0.52 + rng() * 0.36);
    r.beginPath();
    r.arc(cx, cy, rx * 0.6, 0, Math.PI * 2);
    r.fill();
  }
  b.fillStyle = bumpGray(0.54);
  b.fillRect(s * 0.08, s * 0.62, s * 0.84, s * 0.34);
}

function paintSootScorch(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  const cx = s * 0.5;
  const cy = s * 0.5;

  const core = a.createRadialGradient(cx, cy, s * 0.04, cx, cy, s * 0.44);
  core.addColorStop(0, "rgba(8, 8, 9, 0.96)");
  core.addColorStop(0.38, "rgba(18, 17, 16, 0.84)");
  core.addColorStop(0.72, "rgba(38, 34, 30, 0.42)");
  core.addColorStop(1, "rgba(26, 24, 22, 0)");
  drawOrganicBlob(a, cx, cy, s * 0.44, s * 0.42, rng, 26, 0.2);
  a.fillStyle = core;
  a.fill();

  // Radial blast rays
  for (let i = 0; i < 24; i++) {
    const ang = rng() * Math.PI * 2;
    const len = s * (0.24 + rng() * 0.22);
    const g = a.createLinearGradient(cx, cy, cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
    g.addColorStop(0, "rgba(10, 10, 10, 0.8)");
    g.addColorStop(1, "rgba(14, 14, 14, 0)");
    a.strokeStyle = g;
    a.lineWidth = s * (0.015 + rng() * 0.032);
    a.beginPath();
    a.moveTo(cx, cy);
    a.lineTo(cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
    a.stroke();
  }

  // Ultra matte carbon soot
  r.fillStyle = roughGray(0.96);
  r.beginPath();
  r.arc(cx, cy, s * 0.42, 0, Math.PI * 2);
  r.fill();

  b.fillStyle = bumpGray(0.38);
  b.beginPath();
  b.arc(cx, cy, s * 0.25, 0, Math.PI * 2);
  b.fill();
}

function paintCrackedGlass(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  const cx = s * 0.48;
  const cy = s * 0.5;

  // Center impact frost
  const ig = a.createRadialGradient(cx, cy, 1, cx, cy, s * 0.09);
  ig.addColorStop(0, "rgba(232, 245, 255, 0.92)");
  ig.addColorStop(0.5, "rgba(175, 205, 224, 0.52)");
  ig.addColorStop(1, "rgba(160, 190, 210, 0)");
  a.fillStyle = ig;
  a.beginPath();
  a.arc(cx, cy, s * 0.09, 0, Math.PI * 2);
  a.fill();

  // Radial spiderweb fractures
  const rays = 15;
  const rayAngles: number[] = [];
  for (let i = 0; i < rays; i++) {
    const ang = (i / rays) * Math.PI * 2 + (rng() - 0.5) * 0.24;
    rayAngles.push(ang);
    const len = s * (0.28 + rng() * 0.19);
    const midX = cx + Math.cos(ang) * len * 0.5 + (rng() - 0.5) * s * 0.03;
    const midY = cy + Math.sin(ang) * len * 0.5 + (rng() - 0.5) * s * 0.03;
    const endX = cx + Math.cos(ang) * len;
    const endY = cy + Math.sin(ang) * len;

    a.strokeStyle = "rgba(218, 236, 248, 0.78)";
    a.lineWidth = Math.max(1.2, s * 0.005);
    a.beginPath();
    a.moveTo(cx, cy);
    a.lineTo(midX, midY);
    a.lineTo(endX, endY);
    a.stroke();

    b.strokeStyle = bumpGray(0.86);
    b.lineWidth = Math.max(1.5, s * 0.007);
    b.beginPath();
    b.moveTo(cx, cy);
    b.lineTo(midX, midY);
    b.lineTo(endX, endY);
    b.stroke();
  }

  // Concentric fracture rings
  for (let ring = 1; ring <= 3; ring++) {
    const rad = s * (0.09 * ring + rng() * 0.03);
    a.strokeStyle = `rgba(210, 232, 246, ${0.62 - ring * 0.12})`;
    a.lineWidth = Math.max(1, s * 0.0038);
    a.beginPath();
    for (let i = 0; i <= rayAngles.length; i++) {
      const ang = rayAngles[i % rayAngles.length] ?? 0;
      const rr = rad * (0.86 + rng() * 0.28);
      const px = cx + Math.cos(ang) * rr;
      const py = cy + Math.sin(ang) * rr;
      if (i === 0) a.moveTo(px, py);
      else a.lineTo(px, py);
    }
    a.stroke();
  }

  r.fillStyle = roughGray(0.14);
  r.beginPath();
  r.arc(cx, cy, s * 0.42, 0, Math.PI * 2);
  r.fill();
}

function paintClawScratches(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  const clawCount = 4;
  for (let i = 0; i < clawCount; i++) {
    const offset = (i - 1.5) * s * 0.095;
    const x0 = s * 0.16 + offset;
    const y0 = s * (0.14 + Math.abs(i - 1.5) * 0.055);
    const x1 = s * 0.82 + offset * 0.72;
    const y1 = s * (0.84 + Math.abs(i - 1.5) * 0.04);
    const mx = (x0 + x1) * 0.5 + s * 0.045;
    const my = (y0 + y1) * 0.5 - s * 0.045;

    // Tapered sharp claw slash (drawn in 18 segments: thin entry -> deep middle -> sharp exit)
    const steps = 18;
    for (let st = 0; st < steps; st++) {
      const t0 = st / steps;
      const t1 = (st + 1) / steps;
      const evalPt = (tt: number): [number, number] => {
        const omt = 1 - tt;
        return [
          omt * omt * x0 + 2 * omt * tt * mx + tt * tt * x1,
          omt * omt * y0 + 2 * omt * tt * my + tt * tt * y1,
        ];
      };
      const [px0, py0] = evalPt(t0);
      const [px1, py1] = evalPt(t1);
      const taper = Math.sin(((t0 + t1) * 0.5) * Math.PI);

      // Subtle chipped plaster rim
      a.strokeStyle = "rgba(155, 148, 134, 0.24)";
      a.lineWidth = Math.max(1, s * 0.040 * taper);
      a.lineCap = "round";
      a.beginPath();
      a.moveTo(px0, py0);
      a.lineTo(px1, py1);
      a.stroke();

      // Deep torn gouge core
      a.strokeStyle = "rgba(18, 10, 9, 0.94)";
      a.lineWidth = Math.max(1, s * 0.024 * taper);
      a.beginPath();
      a.moveTo(px0, py0);
      a.lineTo(px1, py1);
      a.stroke();

      // Crimson blood trace along tear
      a.strokeStyle = "rgba(108, 10, 12, 0.72)";
      a.lineWidth = Math.max(0.8, s * 0.011 * taper);
      a.beginPath();
      a.moveTo(px0, py0);
      a.lineTo(px1, py1);
      a.stroke();

      b.strokeStyle = bumpGray(0.14);
      b.lineWidth = Math.max(1, s * 0.026 * taper);
      b.beginPath();
      b.moveTo(px0, py0);
      b.lineTo(px1, py1);
      b.stroke();

      r.strokeStyle = roughGray(0.88);
      r.lineWidth = Math.max(1, s * 0.032 * taper);
      r.beginPath();
      r.moveTo(px0, py0);
      r.lineTo(px1, py1);
      r.stroke();
    }
  }
  for (let i = 0; i < 20; i++) {
    const px = s * (0.18 + rng() * 0.64);
    const py = s * (0.18 + rng() * 0.64);
    a.fillStyle = "rgba(92, 10, 12, 0.72)";
    a.beginPath();
    a.arc(px, py, s * (0.004 + rng() * 0.009), 0, Math.PI * 2);
    a.fill();
  }
}

function distressMask(ctx: CanvasRenderingContext2D, s: number, rng: () => number, chips: number): void {
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < chips; i++) {
    const px = rng() * s;
    const py = rng() * s;
    const rad = s * (0.008 + rng() * 0.035);
    ctx.fillStyle = `rgba(0,0,0,${0.28 + rng() * 0.62})`;
    ctx.beginPath();
    ctx.ellipse(px, py, rad, rad * (0.4 + rng() * 0.9), rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function paintStencil(
  t: TileCtx,
  line1: string,
  line2: string,
  accentHex: string,
  hazardBar: boolean,
): void {
  const { a, r, b, s, rng } = t;

  // Backing weathered stencil frame
  a.fillStyle = "rgba(18, 20, 22, 0.78)";
  a.fillRect(s * 0.06, s * 0.16, s * 0.88, s * 0.68);

  if (hazardBar) {
    a.save();
    a.beginPath();
    a.rect(s * 0.06, s * 0.16, s * 0.88, s * 0.12);
    a.clip();
    a.fillStyle = accentHex;
    a.fillRect(s * 0.06, s * 0.16, s * 0.88, s * 0.12);
    a.fillStyle = "#141618";
    for (let x = -s * 0.2; x < s * 1.2; x += s * 0.11) {
      a.beginPath();
      a.moveTo(x, s * 0.16);
      a.lineTo(x + s * 0.055, s * 0.16);
      a.lineTo(x + s * 0.01, s * 0.28);
      a.lineTo(x - s * 0.045, s * 0.28);
      a.closePath();
      a.fill();
    }
    a.restore();
  }

  // Border
  a.strokeStyle = accentHex;
  a.lineWidth = s * 0.022;
  a.strokeRect(s * 0.08, s * 0.18, s * 0.84, s * 0.64);

  // Stencil text
  a.fillStyle = accentHex;
  a.textAlign = "center";
  a.textBaseline = "middle";
  a.font = `900 ${Math.round(s * 0.115)}px "Impact", "Arial Black", sans-serif`;
  a.fillText(line1, s * 0.5, s * 0.48, s * 0.78);

  a.fillStyle = "#e8e2d2";
  a.font = `800 ${Math.round(s * 0.085)}px "Arial Narrow", "Arial", sans-serif`;
  a.fillText(line2, s * 0.5, s * 0.68, s * 0.78);

  // Paint drips from stencil
  for (let i = 0; i < 8; i++) {
    const dx = s * (0.12 + rng() * 0.76);
    const dy = s * (0.52 + rng() * 0.26);
    const len = s * (0.06 + rng() * 0.16);
    a.strokeStyle = accentHex;
    a.globalAlpha = 0.65;
    a.lineWidth = s * 0.008;
    a.beginPath();
    a.moveTo(dx, dy);
    a.lineTo(dx, dy + len);
    a.stroke();
  }
  a.globalAlpha = 1;

  // Peeling/chipped distress
  distressMask(a, s, rng, 65);

  r.fillStyle = roughGray(0.84);
  r.fillRect(s * 0.06, s * 0.16, s * 0.88, s * 0.68);
  b.fillStyle = bumpGray(0.62);
  b.fillRect(s * 0.06, s * 0.16, s * 0.88, s * 0.68);
}

function paintChalkTallySos(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  a.strokeStyle = "rgba(232, 228, 214, 0.84)";
  a.fillStyle = "rgba(232, 228, 214, 0.82)";
  a.lineCap = "round";
  a.lineJoin = "round";

  // Scrawled "SOS"
  a.font = `700 ${Math.round(s * 0.17)}px "Courier New", monospace`;
  a.textAlign = "left";
  a.fillText("SOS", s * 0.1, s * 0.28);

  // Directional arrow
  a.lineWidth = s * 0.022;
  a.beginPath();
  a.moveTo(s * 0.48, s * 0.24);
  a.lineTo(s * 0.84, s * 0.22);
  a.moveTo(s * 0.74, s * 0.14);
  a.lineTo(s * 0.86, s * 0.22);
  a.lineTo(s * 0.73, s * 0.31);
  a.stroke();

  // Survivor 5-bar tally groups
  const drawTallyGroup = (gx: number, gy: number): void => {
    a.lineWidth = s * 0.017;
    for (let k = 0; k < 4; k++) {
      const tx = gx + k * s * 0.042;
      a.beginPath();
      a.moveTo(tx + (rng() - 0.5) * 3, gy);
      a.lineTo(tx + (rng() - 0.5) * 4, gy + s * 0.18);
      a.stroke();
    }
    // Diagonal slash
    a.beginPath();
    a.moveTo(gx - s * 0.02, gy + s * 0.15);
    a.lineTo(gx + s * 0.15, gy + s * 0.03);
    a.stroke();
  };

  drawTallyGroup(s * 0.12, s * 0.44);
  drawTallyGroup(s * 0.36, s * 0.45);
  drawTallyGroup(s * 0.60, s * 0.43);
  drawTallyGroup(s * 0.16, s * 0.70);
  drawTallyGroup(s * 0.42, s * 0.71);

  distressMask(a, s, rng, 42);
  r.fillStyle = roughGray(0.95);
  r.fillRect(s * 0.08, s * 0.1, s * 0.84, s * 0.82);
  b.fillStyle = bumpGray(0.58);
  b.fillRect(s * 0.08, s * 0.1, s * 0.84, s * 0.82);
}

function paintBloodPoolEdge(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  const cx = s * 0.5;
  const cy = s * 0.5;
  drawOrganicBlob(a, cx, cy, s * 0.42, s * 0.36, rng, 26, 0.24);
  const grad = a.createRadialGradient(cx, cy, s * 0.06, cx, cy, s * 0.42);
  grad.addColorStop(0, "rgba(56, 4, 7, 0.96)");
  grad.addColorStop(0.58, "rgba(88, 7, 10, 0.92)");
  grad.addColorStop(0.84, "rgba(48, 8, 9, 0.68)");
  grad.addColorStop(1, "rgba(32, 6, 7, 0)");
  a.fillStyle = grad;
  a.fill();

  // Wet mirror-like meniscus in center, crusty matte rim
  const rg = r.createRadialGradient(cx, cy, s * 0.06, cx, cy, s * 0.42);
  rg.addColorStop(0, "rgba(22,22,22,0.98)");
  rg.addColorStop(0.66, "rgba(38,38,38,0.92)");
  rg.addColorStop(0.88, "rgba(212,212,212,0.85)");
  rg.addColorStop(1, "rgba(235,235,235,0)");
  r.fillStyle = rg;
  r.beginPath();
  r.arc(cx, cy, s * 0.42, 0, Math.PI * 2);
  r.fill();

  b.fillStyle = "rgba(155,155,155,0.5)";
  b.beginPath();
  b.arc(cx, cy, s * 0.36, 0, Math.PI * 2);
  b.fill();
}

function paintMoldStain(t: TileCtx): void {
  const { a, r, b, s, rng } = t;
  // Fine speckled mildew & water-stain cloud (softly faded to edges)
  for (let i = 0; i < 95; i++) {
    const ang = rng() * Math.PI * 2;
    const dist = Math.pow(rng(), 0.65) * s * 0.38;
    const px = s * 0.5 + Math.cos(ang) * dist;
    const py = s * 0.5 + Math.sin(ang) * dist;
    const rad = s * (0.02 + rng() * 0.09);
    const g = a.createRadialGradient(px, py, 0.5, px, py, rad);
    g.addColorStop(0, `rgba(${18 + Math.floor(rng() * 14)}, ${22 + Math.floor(rng() * 14)}, ${15 + Math.floor(rng() * 10)}, ${(0.65 * (0.24 + rng() * 0.24)).toFixed(2)})`);
    g.addColorStop(1, "rgba(20, 22, 16, 0)");
    a.fillStyle = g;
    a.beginPath();
    a.arc(px, py, rad, 0, Math.PI * 2);
    a.fill();
  }
  r.fillStyle = roughGray(0.94);
  r.fillRect(0, 0, s, s);
  b.fillStyle = bumpGray(0.52);
  b.fillRect(0, 0, s, s);
}

function buildDecalAtlas(atlasSize: number, seed: number): {
  albedo: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const { canvas: cA, ctx: a } = makeCanvas(atlasSize, atlasSize);
  const { canvas: cR, ctx: r } = makeCanvas(atlasSize, atlasSize);
  const { canvas: cB, ctx: b } = makeCanvas(atlasSize, atlasSize);

  // Neutral defaults: transparent albedo, matte roughness (0.86), mid bump (0.5)
  a.clearRect(0, 0, atlasSize, atlasSize);
  r.fillStyle = roughGray(0.86);
  r.fillRect(0, 0, atlasSize, atlasSize);
  b.fillStyle = bumpGray(0.5);
  b.fillRect(0, 0, atlasSize, atlasSize);

  const cellSize = atlasSize / DECAL_GRID_COLS;
  const makeTileCtx = (name: GrimeDecalTileName, salt: number): TileCtx => {
    const meta = DECAL_TILES[name];
    return {
      a,
      r,
      b,
      ox: meta.col * cellSize,
      oy: meta.row * cellSize,
      s: cellSize,
      rng: mulberry32(seed ^ (salt * 2654435761)),
    };
  };

  withTileClip(makeTileCtx("bloodSplatterWet", 1), () => paintBloodSplatter(makeTileCtx("bloodSplatterWet", 1), true));
  withTileClip(makeTileCtx("bloodSplatterDried", 2), () => paintBloodSplatter(makeTileCtx("bloodSplatterDried", 2), false));
  withTileClip(makeTileCtx("bloodDragStreak", 3), () => paintBloodDragStreak(makeTileCtx("bloodDragStreak", 3)));
  withTileClip(makeTileCtx("bloodHandprint", 4), () => paintBloodHandprint(makeTileCtx("bloodHandprint", 4)));
  withTileClip(makeTileCtx("rustDrip", 5), () => paintRustDrip(makeTileCtx("rustDrip", 5)));
  withTileClip(makeTileCtx("oilSpill", 6), () => paintOilSpill(makeTileCtx("oilSpill", 6)));
  withTileClip(makeTileCtx("grimeLeak", 7), () => paintGrimeLeak(makeTileCtx("grimeLeak", 7)));
  withTileClip(makeTileCtx("sootScorch", 8), () => paintSootScorch(makeTileCtx("sootScorch", 8)));
  withTileClip(makeTileCtx("crackedGlass", 9), () => paintCrackedGlass(makeTileCtx("crackedGlass", 9)));
  withTileClip(makeTileCtx("clawScratches", 10), () => paintClawScratches(makeTileCtx("clawScratches", 10)));
  withTileClip(makeTileCtx("stencilBreached", 11), () =>
    paintStencil(makeTileCtx("stencilBreached", 11), "SECTOR 04", "BREACHED — EVACUATE", "#d8a828", true),
  );
  withTileClip(makeTileCtx("stencilContainment", 12), () =>
    paintStencil(makeTileCtx("stencilContainment", 12), "CONTAINMENT", "FAILED // BIO-LEVEL 5", "#c8322a", true),
  );
  withTileClip(makeTileCtx("stencilDoNotOpen", 13), () =>
    paintStencil(makeTileCtx("stencilDoNotOpen", 13), "DO NOT OPEN", "QUARANTINE LOCKDOWN", "#dcd2b8", false),
  );
  withTileClip(makeTileCtx("chalkTallySos", 14), () => paintChalkTallySos(makeTileCtx("chalkTallySos", 14)));
  withTileClip(makeTileCtx("bloodPoolEdge", 15), () => paintBloodPoolEdge(makeTileCtx("bloodPoolEdge", 15)));
  withTileClip(makeTileCtx("moldStain", 16), () => paintMoldStain(makeTileCtx("moldStain", 16)));

  const albedo = new THREE.CanvasTexture(cA);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.generateMipmaps = true;
  albedo.minFilter = THREE.LinearMipmapLinearFilter;
  albedo.magFilter = THREE.LinearFilter;

  const roughness = new THREE.CanvasTexture(cR);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.generateMipmaps = true;
  roughness.minFilter = THREE.LinearMipmapLinearFilter;

  const bump = new THREE.CanvasTexture(cB);
  bump.colorSpace = THREE.NoColorSpace;
  bump.generateMipmaps = true;
  bump.minFilter = THREE.LinearMipmapLinearFilter;

  return { albedo, roughness, bump };
}

// ---------------------------------------------------------------------------
// Torn Containment Banner Atlas (4 vertical strips, tattered alpha edges)
// ---------------------------------------------------------------------------

function buildBannerAtlas(size: number, seed: number): {
  albedo: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const { canvas: cA, ctx: a } = makeCanvas(size, size);
  const { canvas: cR, ctx: r } = makeCanvas(size, size);
  const rng = mulberry32(seed ^ 0x51a7c3);

  a.clearRect(0, 0, size, size);
  r.fillStyle = roughGray(0.88);
  r.fillRect(0, 0, size, size);

  const stripW = size / 4;
  const specs: Array<{
    bg: string;
    stripe: string;
    text: string;
    sub: string;
    ink: string;
    bloodCorner: boolean;
  }> = [
    { bg: "#b5932a", stripe: "#1b1c1e", text: "QUARANTINE", sub: "BIO-CONTAINMENT", ink: "#171718", bloodCorner: true },
    { bg: "#7d201d", stripe: "#d4b44a", text: "BREACH", sub: "SECTOR LOCKDOWN", ink: "#e8dfd0", bloodCorner: true },
    { bg: "#353a3d", stripe: "#c2932a", text: "UMBRA-9", sub: "RESTRICTED ZONE", ink: "#dcd4be", bloodCorner: false },
    { bg: "#caa022", stripe: "#141517", text: "CAUTION", sub: "DO NOT CROSS", ink: "#141517", bloodCorner: false },
  ];

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    if (!spec) continue;
    const ox = i * stripW;
    const padX = stripW * 0.05;
    const bw = stripW - padX * 2;

    a.save();
    a.beginPath();
    a.rect(ox + padX, 0, bw, size);
    a.clip();

    // Base weathered fabric
    a.fillStyle = spec.bg;
    a.fillRect(ox + padX, 0, bw, size);

    // Woven cloth grain + grime vertical streaks
    for (let y = 0; y < size; y += 6) {
      a.fillStyle = y % 12 === 0 ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.03)";
      a.fillRect(ox + padX, y, bw, 2);
    }
    for (let sIdx = 0; sIdx < 16; sIdx++) {
      const sx = ox + padX + rng() * bw;
      const g = a.createLinearGradient(sx, 0, sx, size);
      g.addColorStop(0, "rgba(18, 16, 12, 0.42)");
      g.addColorStop(0.5, "rgba(26, 22, 16, 0.14)");
      g.addColorStop(1, "rgba(12, 10, 8, 0.56)");
      a.fillStyle = g;
      a.fillRect(sx, 0, bw * (0.04 + rng() * 0.08), size);
    }

    // Top & bottom hazard diagonal stripes
    const drawHazardBand = (by: number, bh: number): void => {
      a.save();
      a.beginPath();
      a.rect(ox + padX, by, bw, bh);
      a.clip();
      a.fillStyle = spec.stripe;
      a.fillRect(ox + padX, by, bw, bh);
      a.fillStyle = spec.bg;
      for (let hx = ox - bh; hx < ox + stripW + bh; hx += bh * 0.9) {
        a.beginPath();
        a.moveTo(hx, by);
        a.lineTo(hx + bh * 0.45, by);
        a.lineTo(hx + bh * 0.05, by + bh);
        a.lineTo(hx - bh * 0.4, by + bh);
        a.closePath();
        a.fill();
      }
      a.restore();
    };

    drawHazardBand(size * 0.03, size * 0.075);
    drawHazardBand(size * 0.68, size * 0.065);

    // Grommet holes & rust drips at top
    for (const gxFrac of [0.18, 0.5, 0.82]) {
      const gx = ox + padX + bw * gxFrac;
      const gy = size * 0.022;
      a.fillStyle = "#5c3018";
      a.fillRect(gx - 4, gy, 8, size * 0.08);
      a.fillStyle = "#181a1c";
      a.beginPath();
      a.arc(gx, gy, bw * 0.04, 0, Math.PI * 2);
      a.fill();
    }

    // Vertical rotated bold lettering
    a.save();
    a.translate(ox + stripW * 0.5, size * 0.39);
    a.rotate(-Math.PI / 2);
    a.fillStyle = spec.ink;
    a.textAlign = "center";
    a.textBaseline = "middle";
    a.font = `900 ${Math.round(bw * 0.32)}px "Impact", "Arial Black", sans-serif`;
    a.fillText(spec.text, 0, -bw * 0.14, size * 0.52);
    a.font = `800 ${Math.round(bw * 0.17)}px "Arial Narrow", sans-serif`;
    a.fillText(spec.sub, 0, bw * 0.19, size * 0.52);
    a.restore();

    // Optional blood spatter on lower half
    if (spec.bloodCorner) {
      const bx = ox + padX + bw * (0.25 + rng() * 0.5);
      const by = size * (0.56 + rng() * 0.18);
      const bg = a.createRadialGradient(bx, by, 2, bx, by, bw * 0.42);
      bg.addColorStop(0, "rgba(76, 8, 10, 0.86)");
      bg.addColorStop(0.7, "rgba(56, 10, 10, 0.52)");
      bg.addColorStop(1, "rgba(42, 8, 8, 0)");
      a.fillStyle = bg;
      a.beginPath();
      a.arc(bx, by, bw * 0.42, 0, Math.PI * 2);
      a.fill();
    }

    // Tattered bottom rips + side notches + bullet tears (alpha punch-out)
    a.globalCompositeOperation = "destination-out";
    a.fillStyle = "#000000";

    // Jagged bottom ribbon rips
    a.beginPath();
    a.moveTo(ox, size);
    const teeth = 9;
    for (let t = 0; t <= teeth; t++) {
      const tx = ox + padX + (t / teeth) * bw;
      const depth = t % 2 === 0 ? size * (0.76 + rng() * 0.16) : size * (0.88 + rng() * 0.11);
      a.lineTo(tx, depth);
    }
    a.lineTo(ox + stripW, size);
    a.closePath();
    a.fill();

    // Side notches & torn holes
    for (let h = 0; h < 6; h++) {
      const side = h % 2 === 0 ? ox + padX : ox + padX + bw;
      const hy = size * (0.22 + rng() * 0.56);
      const hr = bw * (0.06 + rng() * 0.12);
      a.beginPath();
      a.moveTo(side, hy - hr);
      a.lineTo(side + (h % 2 === 0 ? hr * 1.1 : -hr * 1.1), hy);
      a.lineTo(side, hy + hr);
      a.closePath();
      a.fill();
    }
    for (let h = 0; h < 4; h++) {
      const hx = ox + padX + bw * (0.2 + rng() * 0.6);
      const hy = size * (0.25 + rng() * 0.52);
      a.beginPath();
      a.ellipse(hx, hy, bw * (0.03 + rng() * 0.05), size * (0.015 + rng() * 0.03), rng() * Math.PI, 0, Math.PI * 2);
      a.fill();
    }

    a.restore();
  }

  const albedo = new THREE.CanvasTexture(cA);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.generateMipmaps = true;
  albedo.minFilter = THREE.LinearMipmapLinearFilter;

  const roughness = new THREE.CanvasTexture(cR);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.generateMipmaps = true;
  roughness.minFilter = THREE.LinearMipmapLinearFilter;

  return { albedo, roughness };
}

// ---------------------------------------------------------------------------
// Gritty Surface Noise Texture for Instanced Debris (eliminates "pasty clay")
// ---------------------------------------------------------------------------

function buildDebrisTexture(size: number, seed: number): {
  albedo: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const { canvas: cA, ctx: a } = makeCanvas(size, size);
  const { canvas: cR, ctx: r } = makeCanvas(size, size);
  const { canvas: cB, ctx: b } = makeCanvas(size, size);

  const imgA = a.createImageData(size, size);
  const imgR = r.createImageData(size, size);
  const imgB = b.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 8;
      const v = (y / size) * 8;
      const n1 = fbm2(u, v, seed + 17, 4);
      const n2 = fbm2(u * 3.1, v * 3.1, seed + 83, 3);
      const pit = n2 < 0.28 ? 0.68 : 1.0;
      const lum = Math.round(clamp01((0.62 + n1 * 0.34) * pit) * 255);
      const rough = Math.round(clamp01(0.72 + (1 - n1) * 0.24) * 255);
      const bump = Math.round(clamp01(0.28 + n1 * 0.44 + n2 * 0.28) * 255);

      const idx = (y * size + x) * 4;
      imgA.data[idx] = lum;
      imgA.data[idx + 1] = Math.round(lum * 0.98);
      imgA.data[idx + 2] = Math.round(lum * 0.94);
      imgA.data[idx + 3] = 255;

      imgR.data[idx] = rough;
      imgR.data[idx + 1] = rough;
      imgR.data[idx + 2] = rough;
      imgR.data[idx + 3] = 255;

      imgB.data[idx] = bump;
      imgB.data[idx + 1] = bump;
      imgB.data[idx + 2] = bump;
      imgB.data[idx + 3] = 255;
    }
  }

  a.putImageData(imgA, 0, 0);
  r.putImageData(imgR, 0, 0);
  b.putImageData(imgB, 0, 0);

  const setup = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    return tex;
  };

  return {
    albedo: setup(cA, true),
    roughness: setup(cR, false),
    bump: setup(cB, false),
  };
}

// ---------------------------------------------------------------------------
// Public Kit Factory
// ---------------------------------------------------------------------------

export function createGrimeDecalKit(options: GrimeDecalKitOptions = {}): GrimeDecalKit {
  const quality: GrimeQualityTier = options.quality ?? "mobile";
  const seed = options.seed ?? 17092026;
  const aniso = options.maxAnisotropy ?? (quality === "high" ? 8 : quality === "mobile" ? 4 : 1);

  const atlasSize = quality === "high" ? 2048 : quality === "mobile" ? 1024 : 512;
  const bannerSize = quality === "high" ? 1024 : 512;
  const debrisSize = quality === "high" ? 512 : 256;

  const decalMaps = buildDecalAtlas(atlasSize, seed);
  const bannerMaps = buildBannerAtlas(bannerSize, seed + 409);
  const debrisMaps = buildDebrisTexture(debrisSize, seed + 911);

  for (const tex of [
    decalMaps.albedo,
    decalMaps.roughness,
    decalMaps.bump,
    bannerMaps.albedo,
    bannerMaps.roughness,
    debrisMaps.albedo,
    debrisMaps.roughness,
    debrisMaps.bump,
  ]) {
    tex.anisotropy = aniso;
    tex.needsUpdate = true;
  }

  const GORE_SPECULAR_SCALE = 0.16;

const makeDecalMat = (polygonOffsetFactor: number, name: string): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      name,
      map: decalMaps.albedo,
      roughnessMap: decalMaps.roughness,
      bumpMap: decalMaps.bump,
      bumpScale: 0.026,
      roughness: 1.0,
      metalness: 0.08,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor,
      polygonOffsetUnits: polygonOffsetFactor * 2,
    });

  const grimeMaterial = makeDecalMat(-2, "QuGrimeStencilDecals");
  const goreMaterial = makeDecalMat(-3, "QuGoreClawDecals");
  // Wet-blood specular tint: keep roughness in the 0.34-0.38 wet band but scale the
  // dielectric F0 so the close inspection light reads as a soft crimson sheen instead
  // of blown-out pink/white streaks on the glossy spray droplets.
  goreMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_physical_fragment>",
      `#include <lights_physical_fragment>
      material.specularColor *= ${GORE_SPECULAR_SCALE.toFixed(3)};
      material.specularColorBlended *= ${GORE_SPECULAR_SCALE.toFixed(3)};`,
    );
  };
  goreMaterial.customProgramCacheKey = () => "qu-gore-specular-v1";

  // Animated torn banner material (GPU vertex wind wave pinned at top uv.y == 1)
  const bannerWindUniform = { value: 0 };
  const bannerMaterial = new THREE.MeshStandardMaterial({
    name: "QuTornBanners",
    map: bannerMaps.albedo,
    roughnessMap: bannerMaps.roughness,
    roughness: 0.92,
    metalness: 0.04,
    side: THREE.DoubleSide,
    alphaTest: 0.42,
  });

  bannerMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uBannerTime = bannerWindUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uBannerTime;
        attribute float aSwayPhase;
        attribute float aSwayMask;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float draftWave = sin(uBannerTime * 1.9 + aSwayPhase + position.y * 2.1) * 0.055
                        + sin(uBannerTime * 3.4 + aSwayPhase * 1.7 + position.x * 1.4) * 0.022;
        transformed += normal * (draftWave * aSwayMask);`,
      );
  };
  bannerMaterial.customProgramCacheKey = () => "qu-torn-banner-wind-v1";

  const debrisMaterial = new THREE.MeshStandardMaterial({
    name: "QuApocalypticDebrisMatte",
    map: debrisMaps.albedo,
    roughnessMap: debrisMaps.roughness,
    bumpMap: debrisMaps.bump,
    bumpScale: 0.032,
    roughness: 0.94,
    metalness: 0.08,
  });

  const metalDebrisMaterial = new THREE.MeshStandardMaterial({
    name: "QuApocalypticDebrisMetal",
    map: debrisMaps.albedo,
    roughnessMap: debrisMaps.roughness,
    bumpMap: debrisMaps.bump,
    bumpScale: 0.028,
    roughness: 0.62,
    metalness: 0.68,
  });

  const dispose = (): void => {
    decalMaps.albedo.dispose();
    decalMaps.roughness.dispose();
    decalMaps.bump.dispose();
    bannerMaps.albedo.dispose();
    bannerMaps.roughness.dispose();
    debrisMaps.albedo.dispose();
    debrisMaps.roughness.dispose();
    debrisMaps.bump.dispose();
    grimeMaterial.dispose();
    goreMaterial.dispose();
    bannerMaterial.dispose();
    debrisMaterial.dispose();
    metalDebrisMaterial.dispose();
  };

  return {
    quality,
    decalAlbedo: decalMaps.albedo,
    decalRoughness: decalMaps.roughness,
    decalBump: decalMaps.bump,
    bannerAlbedo: bannerMaps.albedo,
    bannerRoughness: bannerMaps.roughness,
    debrisAlbedo: debrisMaps.albedo,
    debrisRoughness: debrisMaps.roughness,
    debrisBump: debrisMaps.bump,
    grimeMaterial,
    goreMaterial,
    bannerMaterial,
    bannerWindUniform,
    debrisMaterial,
    metalDebrisMaterial,
    dispose,
  };
}
