// @ts-nocheck
import * as THREE from "three";

export type PbrSurfaceName =
  | "bunkerConcrete"
  | "peelingPlaster"
  | "crackedLinoleum"
  | "rustedSteel"
  | "wetPlanks"
  | "frostedTarmac"
  | "stainedVelvet"
  | "wetCellStone";

export type DecalKind = "bloodSmear" | "scorchSoot" | "grimeDrip";
export type ParticleSpriteKind = "snow" | "spore" | "dust" | "smoke";
export type FoliageCardKind = "cypress" | "fern" | "moss";

export interface SurfaceOptions {
  /** Texture resolution in pixels (512 default for mobile, 1024 for high/ultra). */
  size?: 256 | 512 | 1024;
  /** Deterministic PRNG seed for texture variation. */
  seed?: number;
  /** UV tiling repeat [u, v]. */
  repeat?: [number, number];
  /** Normal map strength multiplier. */
  normalStrength?: number;
  /** Override base tint multiplier (hex or CSS color). */
  tint?: THREE.ColorRepresentation;
  /** Environment map specular intensity. */
  envMapIntensity?: number;
  /** Enable wetness boost (lowers roughness, adds physical clearcoat where supported). */
  wetness?: number;
  /** Plaster palette hint ("seafoam" | "beige") or linoleum/velvet accent variant. */
  variant?: "seafoam" | "beige" | "default";
  /** Anisotropy level (clamped by renderer, 4–8 recommended). */
  anisotropy?: number;
}

export interface GeneratedPbrMaps {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  orm: THREE.DataTexture;
  size: number;
  dispose(): void;
}

export interface ContactAoStripOptions {
  /** Blend direction: "both" feathers both long edges, "one-sided" is darkest at -Z/+Z edge (wall-floor joint). */
  edgeMode?: "both" | "one-sided";
  /** Optional dark color tint (default near-black cool charcoal 0x050709). */
  color?: THREE.ColorRepresentation;
  /** Render order to avoid z-fighting with floor decals. */
  renderOrder?: number;
  /** Polygon offset factor for zero z-fighting. */
  polygonOffsetFactor?: number;
}

export interface RealismKitOptions {
  defaultSize?: 256 | 512 | 1024;
  defaultSeed?: number;
  anisotropy?: number;
}

export interface RealismKit {
  getSurface(name: PbrSurfaceName, options?: SurfaceOptions): THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
  bunkerConcrete(options?: SurfaceOptions): THREE.MeshStandardMaterial;
  peelingPlaster(options?: SurfaceOptions): THREE.MeshStandardMaterial;
  crackedLinoleum(options?: SurfaceOptions): THREE.MeshStandardMaterial;
  rustedSteel(options?: SurfaceOptions): THREE.MeshStandardMaterial;
  wetPlanks(options?: SurfaceOptions): THREE.MeshPhysicalMaterial;
  frostedTarmac(options?: SurfaceOptions): THREE.MeshPhysicalMaterial;
  stainedVelvet(options?: SurfaceOptions): THREE.MeshPhysicalMaterial;
  wetCellStone(options?: SurfaceOptions): THREE.MeshStandardMaterial;
  createDecalMaterial(kind: DecalKind, options?: { seed?: number; size?: 256 | 512; opacity?: number }): THREE.MeshPhysicalMaterial;
  createParticleSprite(kind: ParticleSpriteKind, options?: { seed?: number; size?: 128 | 256 }): THREE.DataTexture;
  createFoliageCardMaterial(kind: FoliageCardKind, options?: { seed?: number; size?: 256 | 512 }): THREE.MeshStandardMaterial;
  createContactAoStrip(width: number, length: number, opacity?: number, options?: ContactAoStripOptions): THREE.Mesh;
  createContactAoPatch(radiusX: number, radiusZ: number, opacity?: number): THREE.Mesh;
  ensureAoUv(geometry: THREE.BufferGeometry): THREE.BufferGeometry;
  dispose(): void;
}

// ============================================================================
// Deterministic Math & Seamless Periodic Noise (Zero External Dependencies)
// ============================================================================

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1e-6));
  return t * t * (3 - 2 * t);
}

function hash2D(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function wrapInt(i: number, period: number): number {
  const r = i % period;
  return r < 0 ? r + period : r;
}

/** Seamless tileable 2D value noise over [0, 1) with integer frequency period. */
function periodicValueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const x0 = wrapInt(ix, period);
  const x1 = wrapInt(ix + 1, period);
  const y0 = wrapInt(iy, period);
  const y1 = wrapInt(iy + 1, period);

  const n00 = hash2D(x0, y0, seed);
  const n10 = hash2D(x1, y0, seed);
  const n01 = hash2D(x0, y1, seed);
  const n11 = hash2D(x1, y1, seed);

  return lerp(lerp(n00, n10, ux), lerp(n01, n11, ux), uy);
}

/** Seamless multi-octave Fractional Brownian Motion. */
function periodicFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
  persistence = 0.52,
): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += periodicValueNoise(u, v, period, seed + o * 97) * amp;
    norm += amp;
    amp *= persistence;
    period *= 2;
  }
  return sum / norm;
}

/** Seamless ridged FBM (ideal for rock ledges, rust blisters, concrete spalling). */
function periodicRidgedFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    const n = periodicValueNoise(u, v, period, seed + o * 131);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

interface VoronoiSample {
  f1: number;
  edgeDist: number;
  cellId: number;
}

/** Seamless periodic 2D Voronoi returning F1 distance, sharp edge distance (F2 - F1), and cell hash. */
function periodicVoronoi(u: number, v: number, cells: number, seed: number): VoronoiSample {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  let f1 = 10;
  let f2 = 10;
  let bestId = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = wrapInt(ix + dx, cells);
      const cy = wrapInt(iy + dy, cells);
      const rx = dx + 0.15 + 0.7 * hash2D(cx, cy, seed + 17) - fx;
      const ry = dy + 0.15 + 0.7 * hash2D(cx, cy, seed + 53) - fy;
      const d = Math.hypot(rx, ry);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        bestId = hash2D(cx, cy, seed + 109);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { f1, edgeDist: f2 - f1, cellId: bestId };
}

// ============================================================================
// Sobel Normal Map + Cavity AO + ORM Packing
// ============================================================================

/** Converts a seamless float heightfield [0..1] into a tangent-space Sobel normal RGBA buffer. */
export function heightToNormalBuffer(
  height: Float32Array,
  size: number,
  strength: number,
): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const mask = size - 1;
  const isPow2 = (size & mask) === 0;
  const sample = (x: number, y: number): number => {
    const wx = isPow2 ? x & mask : wrapInt(x, size);
    const wy = isPow2 ? y & mask : wrapInt(y, size);
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const gx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const gy = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -gx * strength;
      let ny = -gy * strength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      out[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

/** Derives crevice ambient occlusion from heightfield local depression (curvature) + base AO. */
function deriveCavityAo(height: Float32Array, size: number, radius = 2, intensity = 0.55): Float32Array {
  const ao = new Float32Array(size * size);
  const mask = size - 1;
  const isPow2 = (size & mask) === 0;
  const sample = (x: number, y: number): number => {
    const wx = isPow2 ? x & mask : wrapInt(x, size);
    const wy = isPow2 ? y & mask : wrapInt(y, size);
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const h = height[y * size + x];
      const avg =
        (sample(x - radius, y) +
          sample(x + radius, y) +
          sample(x, y - radius) +
          sample(x, y + radius) +
          sample(x - radius, y - radius) +
          sample(x + radius, y + radius) +
          sample(x - radius, y + radius) +
          sample(x + radius, y - radius)) *
        0.125;
      const depression = Math.max(0, avg - h);
      ao[y * size + x] = clamp01(1 - depression * 4.5 * intensity - (1 - h) * 0.14);
    }
  }
  return ao;
}

function finalizeDataTexture(
  data: Uint8Array,
  size: number,
  colorSpace: THREE.ColorSpace,
  repeat: [number, number],
  anisotropy: number,
  wrapMode: THREE.Wrapping = THREE.RepeatWrapping,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = colorSpace;
  tex.wrapS = wrapMode;
  tex.wrapT = wrapMode;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** Ensures geometry has uv1 for Three.js aoMap support. */
export function ensureAoUv(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const uv = geometry.getAttribute("uv");
  if (uv && !geometry.getAttribute("uv1")) {
    geometry.setAttribute("uv1", uv.clone());
  }
  return geometry;
}

// ============================================================================
// 8 AAA Procedural PBR Surface Builders
// ============================================================================

interface RawSurfaceBuffers {
  albedo: Uint8Array;
  height: Float32Array;
  rough: Float32Array;
  metal: Float32Array;
  aoMult: Float32Array;
}

function allocateBuffers(size: number): RawSurfaceBuffers {
  const count = size * size;
  const aoMult = new Float32Array(count);
  aoMult.fill(1);
  return {
    albedo: new Uint8Array(count * 4),
    height: new Float32Array(count),
    rough: new Float32Array(count),
    metal: new Float32Array(count),
    aoMult,
  };
}

function writeRgb(buf: Uint8Array, idx4: number, r: number, g: number, b: number, a = 255): void {
  buf[idx4] = Math.round(clamp01(r) * 255);
  buf[idx4 + 1] = Math.round(clamp01(g) * 255);
  buf[idx4 + 2] = Math.round(clamp01(b) * 255);
  buf[idx4 + 3] = a;
}

function generateSurfaceBuffers(
  name: PbrSurfaceName,
  size: number,
  seed: number,
  wetness: number,
  variant: "seafoam" | "beige" | "default",
): RawSurfaceBuffers {
  const b = allocateBuffers(size);
  const inv = 1 / size;

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const i = y * size + x;
      const i4 = i * 4;

      if (name === "bunkerConcrete") {
        // Poured concrete panels, tie-rod dimples, spalling, damp bottom gradient, hairline cracks
        const macro = periodicFbm(u, v, 4, 4, seed + 11);
        const grit = periodicFbm(u, v, 32, 3, seed + 37);
        const spallMask = smoothstep(0.66, 0.78, periodicRidgedFbm(u, v, 6, 3, seed + 71));

        // Formwork panel seams (2x2 poured slabs)
        const seamX = Math.min(Math.abs((u * 2) % 1), 1 - Math.abs((u * 2) % 1));
        const seamY = Math.min(Math.abs((v * 2) % 1), 1 - Math.abs((v * 2) % 1));
        const seam = 1 - smoothstep(0.0, 0.014, Math.min(seamX, seamY));

        // Tie-rod dimples centered inside each slab quarter
        const tx = ((u * 4) % 1) - 0.5;
        const ty = ((v * 4) % 1) - 0.5;
        const tieDist = Math.hypot(tx, ty);
        const tieDimple = 1 - smoothstep(0.045, 0.075, tieDist);

        // Organic hairline Voronoi cracks warped by FBM
        const warpU = u + (macro - 0.5) * 0.06;
        const warpV = v + (periodicFbm(u, v, 6, 2, seed + 91) - 0.5) * 0.06;
        const vor = periodicVoronoi(warpU, warpV, 5, seed + 149);
        const crack = (1 - smoothstep(0.0, 0.022, vor.edgeDist)) * smoothstep(0.35, 0.75, macro);

        // Damp dark bottom wicking + vertical water drip streaks
        const dripNoise = periodicFbm(u, v * 0.25, 16, 3, seed + 211);
        const bottomDamp = smoothstep(0.62, 0.99, v + (dripNoise - 0.5) * 0.16);
        const dampStreak = smoothstep(0.58, 0.85, dripNoise) * smoothstep(0.25, 0.9, v);
        const moisture = clamp01(bottomDamp * 0.85 + dampStreak * 0.45 + wetness * 0.55);

        const h = clamp01(
          0.58 +
            (macro - 0.5) * 0.2 +
            (grit - 0.5) * 0.14 -
            spallMask * 0.26 -
            seam * 0.28 -
            tieDimple * 0.32 -
            crack * 0.38,
        );

        let r = lerp(0.34, 0.48, macro) + (grit - 0.5) * 0.07;
        let g = lerp(0.35, 0.49, macro) + (grit - 0.5) * 0.07;
        let bl = lerp(0.34, 0.47, macro) + (grit - 0.5) * 0.07;

        // Exposed darker aggregate inside spalling & rust bleed under tie dimples
        r = lerp(r, 0.23, spallMask * 0.8);
        g = lerp(g, 0.23, spallMask * 0.8);
        bl = lerp(bl, 0.22, spallMask * 0.8);

        // Damp dark mineral stain
        const dampMul = lerp(1.0, 0.46, moisture);
        r *= dampMul * (1 - crack * 0.55 - seam * 0.35);
        g *= dampMul * (1 - crack * 0.55 - seam * 0.35);
        bl *= dampMul * (1 - crack * 0.52 - seam * 0.35);

        writeRgb(b.albedo, i4, r, g, bl);
        b.height[i] = h;
        b.rough[i] = clamp01(lerp(0.88, 0.26, moisture) + spallMask * 0.12 - (grit - 0.5) * 0.08);
        b.metal[i] = 0.02;
        b.aoMult[i] = clamp01(1 - seam * 0.45 - crack * 0.55 - tieDimple * 0.4);
      } else if (name === "peelingPlaster") {
        // Seafoam or beige asylum plaster flaking over damp dark concrete with vertical drips
        const macro = periodicFbm(u, v, 4, 4, seed + 13);
        const micro = periodicFbm(u, v, 24, 3, seed + 47);
        const vor = periodicVoronoi(u + (macro - 0.5) * 0.08, v + (macro - 0.5) * 0.08, 6, seed + 83);

        // Peel mask: 1 = intact plaster, 0 = flaked-off exposed damp concrete
        const peelField = macro * 0.72 + vor.f1 * 0.35 + (v > 0.65 ? (v - 0.65) * 0.5 : 0);
        const plasterMask = smoothstep(0.40, 0.60, peelField);
        const curlLip = smoothstep(0.43, 0.50, peelField) * (1 - smoothstep(0.50, 0.59, peelField));

        // Vertical rust/damp drip streaks
        const drip = smoothstep(0.56, 0.82, periodicFbm(u, v * 0.2, 18, 3, seed + 193)) * smoothstep(0.15, 0.95, v);

        const isBeige = variant === "beige";
        const pr = isBeige ? 0.59 : 0.41;
        const pg = isBeige ? 0.55 : 0.53;
        const pb = isBeige ? 0.46 : 0.48;

        // Concrete substrate underneath
        const cr = 0.22 + (micro - 0.5) * 0.08;
        const cg = 0.23 + (micro - 0.5) * 0.08;
        const cb = 0.22 + (micro - 0.5) * 0.08;

        let r = lerp(cr, pr + (micro - 0.5) * 0.06, plasterMask);
        let g = lerp(cg, pg + (micro - 0.5) * 0.06, plasterMask);
        let bl = lerp(cb, pb + (micro - 0.5) * 0.06, plasterMask);

        // Brighten curled plaster lip slightly, darken water/rust drip streaks
        r = lerp(r, r * 1.15, curlLip * 0.6);
        g = lerp(g, g * 1.12, curlLip * 0.6);
        bl = lerp(bl, bl * 1.08, curlLip * 0.6);

        r = lerp(r, 0.19, drip * 0.58);
        g = lerp(g, 0.16, drip * 0.62);
        bl = lerp(bl, 0.12, drip * 0.66);

        const h = clamp01(0.32 + plasterMask * 0.34 + curlLip * 0.24 + (micro - 0.5) * 0.08);
        writeRgb(b.albedo, i4, r, g, bl);
        b.height[i] = h;
        b.rough[i] = clamp01(lerp(0.58, 0.88, plasterMask) - drip * 0.22 - wetness * 0.25);
        b.metal[i] = 0.02;
        b.aoMult[i] = clamp01(1 - (1 - plasterMask) * 0.22 - curlLip * 0.25);
      } else if (name === "crackedLinoleum") {
        // Aged clinical/facility checkered tiles with organic scuffs, wax reflection variance, NO repeating L-crack stamp
        const tiles = 4;
        const tu = u * tiles;
        const tv = v * tiles;
        const tx = Math.floor(tu);
        const ty = Math.floor(tv);
        const fx = tu - tx;
        const fy = tv - ty;
        const checker = (tx + ty) & 1;

        const groutDist = Math.min(Math.min(fx, 1 - fx), Math.min(fy, 1 - fy));
        const grout = 1 - smoothstep(0.0, 0.024, groutDist);

        const age = periodicFbm(u, v, 3, 4, seed + 23);
        const scuff = periodicRidgedFbm(u, v, 10, 3, seed + 61);
        const fine = periodicFbm(u, v, 28, 2, seed + 99);

        // Non-repeating hairline fractures: domain-warped Voronoi modulated by low-freq mask
        const warpU = u + (age - 0.5) * 0.11;
        const warpV = v + (periodicFbm(u, v, 5, 2, seed + 137) - 0.5) * 0.11;
        const vor = periodicVoronoi(warpU, warpV, 3, seed + 181);
        const crackZone = smoothstep(0.58, 0.78, age);
        const hairline = (1 - smoothstep(0.0, 0.015, vor.edgeDist)) * crackZone;

        // Subtle clinical tile tone + per-tile variance
        const tileShift = (hash2D(tx, ty, seed + 229) - 0.5) * 0.05;
        let r = (checker ? 0.52 : 0.31) + tileShift + (fine - 0.5) * 0.04;
        let g = (checker ? 0.53 : 0.34) + tileShift + (fine - 0.5) * 0.04;
        let bl = (checker ? 0.48 : 0.32) + tileShift + (fine - 0.5) * 0.04;

        // Aged yellow-brown grime in worn foot-traffic paths
        const grime = smoothstep(0.45, 0.85, age) * 0.38;
        r = lerp(r, 0.24, grime);
        g = lerp(g, 0.22, grime);
        bl = lerp(bl, 0.17, grime);

        // Heel scuffs & grout/crack darkening
        const scuffMark = smoothstep(0.76, 0.94, scuff) * 0.35;
        r *= 1 - scuffMark - grout * 0.52 - hairline * 0.55;
        g *= 1 - scuffMark - grout * 0.52 - hairline * 0.55;
        bl *= 1 - scuffMark - grout * 0.50 - hairline * 0.52;

        // Wax specular variance: glossy polished spots (0.22) vs scuffed dull spots (0.72)
        const waxPatch = smoothstep(0.32, 0.68, periodicFbm(u, v, 5, 3, seed + 307));
        const rough = clamp01(lerp(0.24, 0.68, waxPatch) + scuffMark * 0.35 + grout * 0.35 - wetness * 0.18);

        writeRgb(b.albedo, i4, r, g, bl);
        b.height[i] = clamp01(0.62 + (fine - 0.5) * 0.05 - grout * 0.28 - hairline * 0.32);
        b.rough[i] = rough;
        b.metal[i] = 0.04;
        b.aoMult[i] = clamp01(1 - grout * 0.45 - hairline * 0.4);
      } else if (name === "rustedSteel") {
        // Riveted industrial steel plates, brushed specular edges, flaking orange-brown oxidation
        const plateU = (u * 2) % 1;
        const plateV = (v * 2) % 1;
        const edgeDist = Math.min(Math.min(plateU, 1 - plateU), Math.min(plateV, 1 - plateV));
        const seam = 1 - smoothstep(0.0, 0.018, edgeDist);
        const edgeWear = smoothstep(0.018, 0.07, edgeDist) * (1 - smoothstep(0.07, 0.14, edgeDist));

        // Rivets along plate perimeter
        const rivetSpacing = 8;
        const rux = ((u * rivetSpacing) % 1) - 0.5;
        const rvy = ((v * rivetSpacing) % 1) - 0.5;
        const nearBorder = edgeDist > 0.032 && edgeDist < 0.095 ? 1 : 0;
        const rivet = nearBorder * (1 - smoothstep(0.16, 0.26, Math.hypot(rux, rvy)));

        // Brushed anisotropic metal grain
        const brush = periodicFbm(u * 0.35, v * 3.5, 16, 3, seed + 41);
        const rustField = periodicFbm(u, v, 5, 4, seed + 79);
        const blister = periodicRidgedFbm(u, v, 12, 3, seed + 127);

        // Rust accumulates in seams and patchy corrosion zones
        const rustMask = smoothstep(0.46, 0.66, rustField + seam * 0.32 + blister * 0.18 - edgeWear * 0.25);

        // Bare cold gunmetal steel
        const steelR = 0.42 + (brush - 0.5) * 0.10 + edgeWear * 0.16;
        const steelG = 0.44 + (brush - 0.5) * 0.10 + edgeWear * 0.16;
        const steelB = 0.47 + (brush - 0.5) * 0.10 + edgeWear * 0.17;

        // Multi-tone flaking iron oxide (deep maroon-brown to bright burnt orange)
        const orangeMix = smoothstep(0.35, 0.78, blister);
        const rustR = lerp(0.19, 0.40, orangeMix);
        const rustG = lerp(0.10, 0.17, orangeMix);
        const rustB = lerp(0.06, 0.08, orangeMix);

        const r = lerp(steelR, rustR, rustMask) * (1 - seam * 0.28);
        const g = lerp(steelG, rustG, rustMask) * (1 - seam * 0.28);
        const bl = lerp(steelB, rustB, rustMask) * (1 - seam * 0.28);

        const h = clamp01(0.5 + (brush - 0.5) * 0.06 + rustMask * blister * 0.22 + rivet * 0.38 - seam * 0.35);
        writeRgb(b.albedo, i4, r, g, bl);
        b.height[i] = h;
        b.rough[i] = clamp01(lerp(0.31, 0.91, rustMask) - edgeWear * 0.14 - wetness * 0.16);
        b.metal[i] = clamp01(lerp(0.88, 0.08, rustMask) + edgeWear * 0.1);
        b.aoMult[i] = clamp01(1 - seam * 0.55);
      } else if (name === "wetPlanks") {
        // Weathered cedar planks with grain, knots, gaps, moss seams, rain-wet roughness variance
        const plankCount = 6;
        const pv = v * plankCount;
        const plankIdx = Math.floor(pv);
        const localV = pv - plankIdx;
        const stagger = hash2D(plankIdx, 7, seed + 19);
        const su = (u + stagger) % 1;

        const gapV = 1 - smoothstep(0.0, 0.048, Math.min(localV, 1 - localV));
        const endGap = 1 - smoothstep(0.0, 0.012, Math.min(su, 1 - su));
        const gap = Math.max(gapV, endGap);

        // Wood grain rings warped around organic knots
        const knotU = 0.25 + 0.5 * hash2D(plankIdx, 19, seed + 59);
        const knotV = 0.3 + 0.4 * hash2D(plankIdx, 31, seed + 73);
        const dk = Math.hypot((su - knotU) * 3.5, localV - knotV);
        const knotWarp = Math.exp(-dk * 6.5) * 0.65;
        const knotDark = 1 - smoothstep(0.06, 0.18, dk);

        const grainWarp = periodicFbm(u, v, 8, 3, seed + 101) * 0.45 + knotWarp;
        const rings = 0.5 + 0.5 * Math.sin((localV * 14 + grainWarp * 9 + plankIdx * 1.7) * Math.PI);
        const fiber = periodicFbm(u * 2, v * 0.25, 24, 2, seed + 157);
        const plankTone = (hash2D(plankIdx, 3, seed + 211) - 0.5) * 0.09;

        // Rain puddle & damp sheen variance
        const puddle = smoothstep(0.42, 0.72, periodicFbm(u, v, 4, 3, seed + 263) + wetness * 0.35);
        const moss = smoothstep(0.55, 0.85, periodicFbm(u, v, 10, 3, seed + 313)) * (gapV * 0.85 + 0.18);

        let r = lerp(0.24, 0.37, rings) + plankTone + (fiber - 0.5) * 0.05;
        let g = lerp(0.16, 0.26, rings) + plankTone * 0.8 + (fiber - 0.5) * 0.04;
        let bl = lerp(0.10, 0.17, rings) + plankTone * 0.6 + (fiber - 0.5) * 0.03;

        // Darken knots, wet wood, and moss crevices
        r = lerp(r, 0.08, knotDark * 0.7);
        g = lerp(g, 0.05, knotDark * 0.7);
        bl = lerp(bl, 0.03, knotDark * 0.7);

        r = lerp(r, 0.11, moss * 0.75);
        g = lerp(g, 0.22, moss * 0.75);
        bl = lerp(bl, 0.09, moss * 0.75);

        const wetDark = lerp(1.0, 0.52, puddle);
        r *= wetDark * (1 - gap * 0.82);
        g *= wetDark * (1 - gap * 0.82);
        bl *= wetDark * (1 - gap * 0.82);

        const h = clamp01(0.55 + (rings - 0.5) * 0.14 + (fiber - 0.5) * 0.12 - gap * 0.52 - knotDark * 0.12);
        writeRgb(b.albedo, i4, r, g, bl);
        b.height[i] = h;
        b.rough[i] = clamp01(lerp(0.84, 0.14, puddle) + gap * 0.25);
        b.metal[i] = 0.02;
        b.aoMult[i] = clamp01(1 - gap * 0.72);
      } else if (name === "frostedTarmac") {
        // Cracked aggregate asphalt, iridescent oil-slick sheen, crystalline frost patches
        const agg = periodicFbm(u, v, 40, 3, seed + 29);
        const macro = periodicFbm(u, v, 4, 4, seed + 67);
        const warpU = u + (macro - 0.5) * 0.08;
        const warpV = v + (periodicFbm(u, v, 6, 2, seed + 107) - 0.5) * 0.08;
        const vor = periodicVoronoi(warpU, warpV, 4, seed + 149);
        const crack = (1 - smoothstep(0.0, 0.024, vor.edgeDist)) * smoothstep(0.32, 0.72, macro);

        const frostField = periodicFbm(u, v, 5, 4, seed + 199);
        const frost = smoothstep(0.56, 0.76, frostField + crack * 0.22);

        // Oil slick patch
        const oilField = periodicFbm(u, v, 3, 3, seed + 257);
        const oil = smoothstep(0.64, 0.82, oilField) * (1 - frost);
        const phase = oilField * 18 + agg * 3;

        let r = 0.14 + (agg - 0.5) * 0.11 + (macro - 0.5) * 0.05;
        let g = 0.15 + (agg - 0.5) * 0.11 + (macro - 0.5) * 0.05;
        let bl = 0.16 + (agg - 0.5) * 0.12 + (macro - 0.5) * 0.05;

        // Subtle oil rainbow dark sheen
        r = lerp(r, 0.10 + 0.09 * (0.5 + 0.5 * Math.sin(phase)), oil * 0.85);
        g = lerp(g, 0.11 + 0.08 * (0.5 + 0.5 * Math.sin(phase + 2.1)), oil * 0.85);
        bl = lerp(bl, 0.14 + 0.11 * (0.5 + 0.5 * Math.sin(phase + 4.2)), oil * 0.85);

        // Frost crystal overlay
        r = lerp(r, 0.72 + (agg - 0.5) * 0.12, frost * 0.85);
        g = lerp(g, 0.79 + (agg - 0.5) * 0.10, frost * 0.85);
        bl = lerp(bl, 0.88 + (agg - 0.5) * 0.08, frost * 0.85);

        r *= 1 - crack * 0.65;
        g *= 1 - crack * 0.65;
        bl *= 1 - crack * 0.62;

        writeRgb(b.albedo, i4, r, g, bl);
        b.height[i] = clamp01(0.5 + (agg - 0.5) * 0.28 + frost * 0.14 - crack * 0.44);
        b.rough[i] = clamp01(lerp(0.86, 0.16, oil) - frost * 0.16 - wetness * 0.18);
        b.metal[i] = oil * 0.35;
        b.aoMult[i] = clamp01(1 - crack * 0.65);
      } else if (name === "stainedVelvet") {
        // Deep worn theater crimson/burgundy velvet with micro-weave nap + tarnished gold brocade border
        const nap = periodicFbm(u, v, 36, 3, seed + 31);
        const fold = periodicFbm(u * 2, v * 0.5, 4, 3, seed + 89);
        const stain = smoothstep(0.54, 0.82, periodicFbm(u, v, 5, 4, seed + 163));

        // Ornate gold trim along bottom/top band (v near 0.08 or 0.92)
        const trimBand =
          (smoothstep(0.05, 0.065, v) * (1 - smoothstep(0.115, 0.13, v))) +
          (smoothstep(0.87, 0.885, v) * (1 - smoothstep(0.935, 0.95, v)));
        const weave = 0.5 + 0.5 * Math.sin(u * Math.PI * 48) * Math.sin(v * Math.PI * 48);
        const goldPattern = trimBand * smoothstep(0.32, 0.65, weave);

        let r = lerp(0.28, 0.46, fold) + (nap - 0.5) * 0.06;
        let g = lerp(0.04, 0.09, fold) + (nap - 0.5) * 0.02;
        let bl = lerp(0.06, 0.11, fold) + (nap - 0.5) * 0.02;

        // Water/mildew dark worn stains
        r *= lerp(1.0, 0.42, stain);
        g *= lerp(1.0, 0.48, stain);
        bl *= lerp(1.0, 0.46, stain);

        // Tarnished gold brocade thread
        r = lerp(r, 0.66 * (1 - stain * 0.35), goldPattern);
        g = lerp(g, 0.52 * (1 - stain * 0.35), goldPattern);
        bl = lerp(bl, 0.20 * (1 - stain * 0.35), goldPattern);

        writeRgb(b.albedo, i4, r, g, bl);
        b.height[i] = clamp01(0.45 + fold * 0.25 + (nap - 0.5) * 0.14 + goldPattern * 0.22);
        b.rough[i] = clamp01(lerp(0.88, 0.36, goldPattern) - stain * 0.12);
        b.metal[i] = goldPattern * 0.78;
        b.aoMult[i] = clamp01(0.85 + fold * 0.15);
      } else {
        // wetCellStone: Salt-effloresced damp mossy prison concrete/stone blocks (Blackmoor)
        const rows = 5;
        const cols = 3;
        const rv = v * rows;
        const rowIdx = Math.floor(rv);
        const offset = (rowIdx & 1) * 0.5;
        const cu = (u * cols + offset) % cols;
        const colIdx = Math.floor(cu);
        const fx = cu - colIdx;
        const fy = rv - rowIdx;

        const mortar =
          1 - smoothstep(0.0, 0.055, Math.min(Math.min(fx, 1 - fx) * 1.4, Math.min(fy, 1 - fy)));
        const blockHash = hash2D(colIdx, rowIdx, seed + 43);

        const rock = periodicRidgedFbm(u, v, 8, 4, seed + 97);
        const grit = periodicFbm(u, v, 28, 3, seed + 151);
        const dampField = periodicFbm(u, v, 4, 3, seed + 223);

        // White mineral salt efflorescence crust near mortar & damp edges
        const salt = smoothstep(0.62, 0.84, periodicFbm(u, v, 10, 3, seed + 277) + mortar * 0.22);
        // Dark mossy algae in wet mortar recesses
        const moss = smoothstep(0.50, 0.78, dampField + mortar * 0.38);

        let r = lerp(0.20, 0.34, blockHash * 0.5 + rock * 0.5) + (grit - 0.5) * 0.07;
        let g = lerp(0.22, 0.36, blockHash * 0.5 + rock * 0.5) + (grit - 0.5) * 0.07;
        let bl = lerp(0.23, 0.37, blockHash * 0.5 + rock * 0.5) + (grit - 0.5) * 0.07;

        // Salt crust
        r = lerp(r, 0.68, salt * 0.58);
        g = lerp(g, 0.70, salt * 0.58);
        bl = lerp(bl, 0.67, salt * 0.58);

        // Creeping dark olive moss
        r = lerp(r, 0.09, moss * 0.65);
        g = lerp(g, 0.19, moss * 0.65);
        bl = lerp(bl, 0.08, moss * 0.65);

        const wetFactor = clamp01(smoothstep(0.35, 0.78, dampField) + wetness * 0.45);
        const wetMul = lerp(1.0, 0.56, wetFactor);
        r *= wetMul * (1 - mortar * 0.48);
        g *= wetMul * (1 - mortar * 0.48);
        bl *= wetMul * (1 - mortar * 0.48);

        writeRgb(b.albedo, i4, r, g, bl);
        b.height[i] = clamp01(0.42 + rock * 0.34 + (grit - 0.5) * 0.1 - mortar * 0.45);
        b.rough[i] = clamp01(lerp(0.84, 0.24, wetFactor) + salt * 0.15);
        b.metal[i] = 0.03;
        b.aoMult[i] = clamp01(1 - mortar * 0.62);
      }
    }
  }

  return b;
}

/** Generates seamless albedo, Sobel normal, and packed ORM (R=AO, G=Rough, B=Metal) DataTextures. */
export function generatePbrMaps(
  name: PbrSurfaceName,
  options: SurfaceOptions = {},
): GeneratedPbrMaps {
  const size = options.size ?? 512;
  const seed = options.seed ?? 1337;
  const repeat: [number, number] = options.repeat ?? [1, 1];
  const anisotropy = options.anisotropy ?? 4;
  const wetness = clamp01(options.wetness ?? 0.25);
  const variant = options.variant ?? "default";

  const normalStrengthMap: Record<PbrSurfaceName, number> = {
    bunkerConcrete: 2.6,
    peelingPlaster: 3.1,
    crackedLinoleum: 1.8,
    rustedSteel: 3.0,
    wetPlanks: 3.2,
    frostedTarmac: 2.7,
    stainedVelvet: 2.0,
    wetCellStone: 3.6,
  };
  const strength = options.normalStrength ?? normalStrengthMap[name];

  const raw = generateSurfaceBuffers(name, size, seed, wetness, variant);
  const cavityAo = deriveCavityAo(raw.height, size, 2, 0.62);
  const normalBytes = heightToNormalBuffer(raw.height, size, strength);
  const ormBytes = new Uint8Array(size * size * 4);

  for (let i = 0; i < size * size; i++) {
    const ao = clamp01(cavityAo[i] * raw.aoMult[i]);
    // Also subtly bake 22% cavity darkening into albedo so meshes without uv1 still read with depth
    const i4 = i * 4;
    const bakedMul = 0.78 + 0.22 * ao;
    raw.albedo[i4] = Math.round(raw.albedo[i4] * bakedMul);
    raw.albedo[i4 + 1] = Math.round(raw.albedo[i4 + 1] * bakedMul);
    raw.albedo[i4 + 2] = Math.round(raw.albedo[i4 + 2] * bakedMul);

    ormBytes[i4] = Math.round(ao * 255);
    ormBytes[i4 + 1] = Math.round(clamp01(raw.rough[i]) * 255);
    ormBytes[i4 + 2] = Math.round(clamp01(raw.metal[i]) * 255);
    ormBytes[i4 + 3] = 255;
  }

  const albedo = finalizeDataTexture(raw.albedo, size, THREE.SRGBColorSpace, repeat, anisotropy);
  const normal = finalizeDataTexture(normalBytes, size, THREE.NoColorSpace, repeat, anisotropy);
  const orm = finalizeDataTexture(ormBytes, size, THREE.NoColorSpace, repeat, anisotropy);

  return {
    albedo,
    normal,
    orm,
    size,
    dispose() {
      albedo.dispose();
      normal.dispose();
      orm.dispose();
    },
  };
}

// ============================================================================
// Decals, Soft Particle Sprites & Organic Foliage Cutout Cards
// ============================================================================

export function createDecalTexture(
  kind: DecalKind,
  size: 256 | 512 = 256,
  seed = 404,
): { map: THREE.DataTexture; normal: THREE.DataTexture } {
  const rgba = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const inv = 1 / size;

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const i = y * size + x;
      const i4 = i * 4;

      if (kind === "bloodSmear") {
        // Directional arterial smear + organic droplets
        const dx = (u - 0.5) * 1.4;
        const dy = (v - 0.5) * 2.1;
        const rad = Math.hypot(dx, dy);
        const streak = periodicFbm(u * 0.6, v * 2.6, 8, 3, seed + 17);
        const blotch = periodicFbm(u, v, 5, 4, seed + 53);
        const droplets = smoothstep(0.76, 0.88, periodicFbm(u, v, 14, 2, seed + 97)) * (1 - smoothstep(0.35, 0.92, rad));

        const body = smoothstep(0.42, 0.66, (1 - rad) * 0.85 + blotch * 0.52 + streak * 0.25);
        const alpha = clamp01(Math.max(body, droplets * 0.9));

        // Coagulated dark edges, rich glossy crimson center
        const edgeDark = smoothstep(0.1, 0.7, alpha);
        const r = lerp(0.05, 0.13, edgeDark);
        const g = lerp(0.003, 0.008, edgeDark);
        const b = lerp(0.006, 0.012, edgeDark);

        writeRgb(rgba, i4, r, g, b, Math.round(alpha * 238));
        height[i] = alpha * 0.7;
      } else if (kind === "scorchSoot") {
        // Radial blast/burn carbon soot with jagged feathered edge
        const rad = Math.hypot((u - 0.5) * 2, (v - 0.5) * 2);
        const n = periodicFbm(u, v, 6, 4, seed + 23);
        const streaks = periodicRidgedFbm(u, v, 10, 3, seed + 61);
        const alpha = clamp01(smoothstep(0.95, 0.15, rad + (n - 0.5) * 0.45 - streaks * 0.14));
        const ash = smoothstep(0.2, 0.55, alpha) * (1 - smoothstep(0.55, 0.85, alpha));
        const c = lerp(0.04, 0.16, ash);
        writeRgb(rgba, i4, c, c * 0.96, c * 0.92, Math.round(alpha * 230));
        height[i] = alpha * 0.25;
      } else {
        // grimeDrip: vertical rust/oil/water leak streaks hanging from top edge (v=0) downward
        const colNoise = periodicFbm(u, 0.1, 14, 3, seed + 37);
        const fineCols = periodicFbm(u, v * 0.35, 24, 3, seed + 79);
        const maxLen = 0.25 + colNoise * 0.72;
        const tipFade = 1 - smoothstep(maxLen - 0.22, maxLen, v);
        const edgeFade = smoothstep(0.0, 0.12, u) * (1 - smoothstep(0.88, 1.0, u));
        const topFade = smoothstep(0.0, 0.06, v);
        const alpha = clamp01(tipFade * edgeFade * topFade * smoothstep(0.38, 0.75, fineCols) * 0.95);
        const rustTint = smoothstep(0.45, 0.75, colNoise);
        const r = lerp(0.07, 0.18, rustTint);
        const g = lerp(0.07, 0.11, rustTint);
        const b = lerp(0.06, 0.07, rustTint);
        writeRgb(rgba, i4, r, g, b, Math.round(alpha * 220));
        height[i] = alpha * 0.3;
      }
    }
  }

  const normalBytes = heightToNormalBuffer(height, size, kind === "bloodSmear" ? 2.2 : 1.0);
  const map = finalizeDataTexture(rgba, size, THREE.SRGBColorSpace, [1, 1], 4, THREE.ClampToEdgeWrapping);
  const normal = finalizeDataTexture(normalBytes, size, THREE.NoColorSpace, [1, 1], 4, THREE.ClampToEdgeWrapping);
  return { map, normal };
}

/** Creates a feathery radial soft particle sprite (snow / spore / dust / smoke) — ZERO hard squares! */
export function createSoftParticleSprite(
  kind: ParticleSpriteKind,
  size: 128 | 256 = 128,
  seed = 777,
): THREE.DataTexture {
  const rgba = new Uint8Array(size * size * 4);
  const inv = 1 / size;

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const dx = (u - 0.5) * 2;
      const dy = (v - 0.5) * 2;
      const r = Math.hypot(dx, dy);
      const n = periodicFbm(u, v, 5, 3, seed + 13);

      let alpha = 0;
      let cr = 1;
      let cg = 1;
      let cb = 1;

      if (kind === "snow") {
        // Soft Gaussian crystal flake with gentle feathered edge
        const core = Math.exp(-r * r * 4.8);
        const halo = (1 - smoothstep(0.35, 0.96, r)) * (0.7 + 0.3 * n);
        alpha = clamp01(Math.max(core, halo * 0.45) * (1 - smoothstep(0.82, 0.99, r)));
        cr = 0.93;
        cg = 0.96;
        cb = 1.0;
      } else if (kind === "spore") {
        // Soft bioluminescent swamp spore puff
        const core = Math.exp(-r * r * 3.6);
        alpha = clamp01(core * (0.75 + 0.25 * n) * (1 - smoothstep(0.78, 0.99, r)));
        cr = 0.72;
        cg = 0.95;
        cb = 0.58;
      } else if (kind === "dust") {
        // Subtle volumetric dust mote
        alpha = clamp01(Math.exp(-r * r * 5.2) * (1 - smoothstep(0.75, 0.98, r)));
        cr = 0.95;
        cg = 0.90;
        cb = 0.80;
      } else {
        // Billowy multi-lobe smoke puff
        const wisp = smoothstep(0.28, 0.78, n);
        const falloff = 1 - smoothstep(0.1, 0.96, r);
        alpha = clamp01(falloff * falloff * (0.55 + 0.55 * wisp));
        cr = 0.78;
        cg = 0.80;
        cb = 0.82;
      }

      writeRgb(rgba, (y * size + x) * 4, cr, cg, cb, Math.round(alpha * 255));
    }
  }

  return finalizeDataTexture(rgba, size, THREE.SRGBColorSpace, [1, 1], 1, THREE.ClampToEdgeWrapping);
}

/** Creates an organic alpha-cutout botanical foliage card (cypress / fern / hanging moss) with normal map. */
export function createFoliageCardTextures(
  kind: FoliageCardKind,
  size: 256 | 512 = 256,
  seed = 909,
): { map: THREE.DataTexture; normal: THREE.DataTexture } {
  const rgba = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const inv = 1 / size;

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const i = y * size + x;
      const i4 = i * 4;
      const n = periodicFbm(u, v, 8, 3, seed + 19);

      let alpha = 0;
      let r = 0.14;
      let g = 0.28;
      let b = 0.11;
      let h = 0;

      if (kind === "moss") {
        // Hanging tendrils of Spanish moss / bunker vine strands
        const strands = 9;
        let maxMask = 0;
        for (let s = 0; s < strands; s++) {
          const sx = 0.1 + (s / (strands - 1)) * 0.8 + Math.sin(v * 7.5 + s * 2.1) * 0.035;
          const sLen = 0.45 + hash2D(s, 3, seed) * 0.5;
          const width = (0.022 + 0.02 * Math.sin(v * 22 + s * 3.7)) * (1 - v / (sLen + 0.08));
          if (v < sLen && width > 0) {
            const d = Math.abs(u - sx);
            const m = 1 - smoothstep(width * 0.55, width * 1.45, d + (n - 0.5) * 0.02);
            if (m > maxMask) maxMask = m;
          }
        }
        alpha = clamp01(maxMask);
        r = lerp(0.11, 0.20, n);
        g = lerp(0.20, 0.31, n);
        b = lerp(0.09, 0.14, n);
        h = alpha * (0.4 + 0.6 * n);
      } else if (kind === "fern") {
        // Arching central stem + opposing serrated leaflets
        const cx = 0.5 + Math.sin(v * Math.PI) * 0.05;
        const dx = Math.abs(u - cx);
        const stem = 1 - smoothstep(0.008, 0.018, dx) * smoothstep(0.04, 0.96, v);
        const frondEnv = Math.sin(v * Math.PI) * 0.42;
        const pinnaPhase = Math.sin((v * 26 - dx * 14) * Math.PI);
        const leaflet = (1 - smoothstep(frondEnv * 0.75, frondEnv + 0.04, dx)) * smoothstep(-0.15, 0.45, pinnaPhase);
        alpha = clamp01(Math.max(stem * (v > 0.06 && v < 0.96 ? 1 : 0), leaflet) * (0.85 + 0.15 * n));
        r = lerp(0.09, 0.19, n);
        g = lerp(0.24, 0.39, n * (1 - dx));
        b = lerp(0.07, 0.13, n);
        h = alpha * (0.35 + 0.45 * (1 - dx) + 0.2 * n);
      } else {
        // cypress: feathered clusters of needle sprays branching upward
        const cx = 0.5 + (n - 0.5) * 0.08;
        const dx = u - cx;
        const dy = v - 0.52;
        const rad = Math.hypot(dx * 1.1, dy * 1.05);
        const clusters = periodicVoronoi(u, v, 7, seed + 41);
        const needles = smoothstep(0.46, 0.18, rad + (n - 0.5) * 0.25) * smoothstep(0.55, 0.18, clusters.f1);
        alpha = clamp01(needles);
        r = lerp(0.08, 0.16, clusters.cellId);
        g = lerp(0.19, 0.32, clusters.cellId * 0.6 + n * 0.4);
        b = lerp(0.08, 0.14, n);
        h = alpha * (0.4 + 0.6 * (1 - clusters.f1));
      }

      writeRgb(rgba, i4, r, g, b, Math.round(alpha * 255));
      height[i] = h;
    }
  }

  const normalBytes = heightToNormalBuffer(height, size, 2.2);
  const map = finalizeDataTexture(rgba, size, THREE.SRGBColorSpace, [1, 1], 4, THREE.ClampToEdgeWrapping);
  const normal = finalizeDataTexture(normalBytes, size, THREE.NoColorSpace, [1, 1], 4, THREE.ClampToEdgeWrapping);
  return { map, normal };
}

// ============================================================================
// Fake SSAO / Crevice Contact AO Strips (Zero Extra Lights!)
// ============================================================================

let sharedOneSidedAoTex: THREE.DataTexture | null = null;
let sharedBothSidedAoTex: THREE.DataTexture | null = null;
let sharedRadialAoTex: THREE.DataTexture | null = null;

function getContactAoTexture(mode: "both" | "one-sided" | "radial"): THREE.DataTexture {
  if (mode === "one-sided" && sharedOneSidedAoTex) return sharedOneSidedAoTex;
  if (mode === "both" && sharedBothSidedAoTex) return sharedBothSidedAoTex;
  if (mode === "radial" && sharedRadialAoTex) return sharedRadialAoTex;

  const size = 64;
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      let a = 0;
      if (mode === "one-sided") {
        // Darkest at v=0 (wall base), smooth quadratic falloff to 0 at v=1
        const fall = 1 - v;
        a = fall * fall * smoothstep(0.0, 0.08, u) * (1 - smoothstep(0.92, 1.0, u));
      } else if (mode === "both") {
        const edgeV = 1 - Math.abs(v * 2 - 1);
        const edgeU = smoothstep(0.0, 0.1, u) * (1 - smoothstep(0.9, 1.0, u));
        a = edgeV * edgeV * edgeU;
      } else {
        const r = Math.hypot((u - 0.5) * 2, (v - 0.5) * 2);
        const fall = 1 - smoothstep(0.15, 1.0, r);
        a = fall * fall;
      }
      const idx = (y * size + x) * 4;
      rgba[idx] = 255;
      rgba[idx + 1] = 255;
      rgba[idx + 2] = 255;
      rgba[idx + 3] = Math.round(clamp01(a) * 255);
    }
  }
  const tex = finalizeDataTexture(rgba, size, THREE.NoColorSpace, [1, 1], 1, THREE.ClampToEdgeWrapping);
  if (mode === "one-sided") sharedOneSidedAoTex = tex;
  else if (mode === "both") sharedBothSidedAoTex = tex;
  else sharedRadialAoTex = tex;
  return tex;
}

/**
 * Creates a feathered contact-AO grounding strip (0 extra lights!) to place where
 * walls, pillars, barricades, or crates meet the floor. Lies flat on XZ plane.
 */
export function createContactAoStrip(
  width: number,
  length: number,
  opacity = 0.62,
  options: ContactAoStripOptions = {},
): THREE.Mesh {
  const mode = options.edgeMode ?? "one-sided";
  const geo = new THREE.PlaneGeometry(length, width);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshBasicMaterial({
    color: options.color ?? 0x050709,
    alphaMap: getContactAoTexture(mode),
    transparent: true,
    opacity: clamp01(opacity),
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: options.polygonOffsetFactor ?? -2,
    polygonOffsetUnits: -2,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "ContactAoStrip";
  mesh.renderOrder = options.renderOrder ?? 2;
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  return mesh;
}

/** Creates an elliptical contact-AO shadow patch beneath props, barrels, crates, or enemies. */
export function createContactAoPatch(
  radiusX: number,
  radiusZ: number,
  opacity = 0.58,
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(radiusX * 2, radiusZ * 2);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshBasicMaterial({
    color: 0x040608,
    alphaMap: getContactAoTexture("radial"),
    transparent: true,
    opacity: clamp01(opacity),
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "ContactAoPatch";
  mesh.renderOrder = 2;
  return mesh;
}

// ============================================================================
// Main Kit Factory (Caching + Clean Disposal)
// ============================================================================

export function createRealismKit(kitOptions: RealismKitOptions = {}): RealismKit {
  const defaultSize = kitOptions.defaultSize ?? 512;
  const defaultSeed = kitOptions.defaultSeed ?? 1337;
  const defaultAniso = kitOptions.anisotropy ?? 4;

  const mapCache = new Map<string, GeneratedPbrMaps>();
  const matCache = new Map<string, THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>();
  const extraTextures: THREE.Texture[] = [];
  const extraMaterials: THREE.Material[] = [];

  function buildSurface(
    name: PbrSurfaceName,
    options: SurfaceOptions = {},
  ): THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial {
    const merged: SurfaceOptions = {
      size: options.size ?? defaultSize,
      seed: options.seed ?? defaultSeed,
      repeat: options.repeat ?? [1, 1],
      anisotropy: options.anisotropy ?? defaultAniso,
      wetness: options.wetness ?? (name === "wetPlanks" || name === "wetCellStone" ? 0.55 : 0.25),
      variant: options.variant ?? "default",
      normalStrength: options.normalStrength,
      tint: options.tint,
      envMapIntensity: options.envMapIntensity,
    };

    const key = JSON.stringify([name, merged]);
    const existing = matCache.get(key);
    if (existing) return existing;

    const maps = generatePbrMaps(name, merged);
    mapCache.set(key, maps);

    const common = {
      map: maps.albedo,
      normalMap: maps.normal,
      normalScale: new THREE.Vector2(1.0, 1.0),
      aoMap: maps.orm,
      aoMapIntensity: 0.95,
      roughnessMap: maps.orm,
      roughness: 1.0,
      metalnessMap: maps.orm,
      metalness: 1.0,
      envMapIntensity: merged.envMapIntensity ?? 1.15,
      color: merged.tint !== undefined ? new THREE.Color(merged.tint) : new THREE.Color(0xffffff),
    };

    let mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;

    if (name === "wetPlanks") {
      mat = new THREE.MeshPhysicalMaterial({
        ...common,
        clearcoat: clamp01((merged.wetness ?? 0.55) * 0.7),
        clearcoatRoughness: 0.18,
      });
    } else if (name === "frostedTarmac") {
      mat = new THREE.MeshPhysicalMaterial({
        ...common,
        clearcoat: 0.22,
        clearcoatRoughness: 0.28,
        iridescence: 0.28,
        iridescenceIOR: 1.35,
      });
    } else if (name === "stainedVelvet") {
      mat = new THREE.MeshPhysicalMaterial({
        ...common,
        sheen: 0.85,
        sheenRoughness: 0.55,
        sheenColor: new THREE.Color(0x9b2c3a),
      });
    } else {
      mat = new THREE.MeshStandardMaterial(common);
    }

    mat.name = `PBR_${name}`;
    matCache.set(key, mat);
    return mat;
  }

  return {
    getSurface: buildSurface,
    bunkerConcrete: (o) => buildSurface("bunkerConcrete", o) as THREE.MeshStandardMaterial,
    peelingPlaster: (o) => buildSurface("peelingPlaster", o) as THREE.MeshStandardMaterial,
    crackedLinoleum: (o) => buildSurface("crackedLinoleum", o) as THREE.MeshStandardMaterial,
    rustedSteel: (o) => buildSurface("rustedSteel", o) as THREE.MeshStandardMaterial,
    wetPlanks: (o) => buildSurface("wetPlanks", o) as THREE.MeshPhysicalMaterial,
    frostedTarmac: (o) => buildSurface("frostedTarmac", o) as THREE.MeshPhysicalMaterial,
    stainedVelvet: (o) => buildSurface("stainedVelvet", o) as THREE.MeshPhysicalMaterial,
    wetCellStone: (o) => buildSurface("wetCellStone", o) as THREE.MeshStandardMaterial,

    createDecalMaterial(kind, options = {}) {
      const { map, normal } = createDecalTexture(kind, options.size ?? 256, options.seed ?? defaultSeed + 31);
      extraTextures.push(map, normal);
      const isBlood = kind === "bloodSmear";
      const mat = new THREE.MeshPhysicalMaterial({
        map,
        normalMap: normal,
        normalScale: new THREE.Vector2(isBlood ? 0.9 : 0.4, isBlood ? 0.9 : 0.4),
        transparent: true,
        opacity: options.opacity ?? (isBlood ? 0.94 : 0.85),
        roughness: isBlood ? 0.14 : kind === "grimeDrip" ? 0.42 : 0.92,
        metalness: 0.02,
        clearcoat: isBlood ? 0.85 : 0.0,
        clearcoatRoughness: 0.12,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      mat.name = `Decal_${kind}`;
      extraMaterials.push(mat);
      return mat;
    },

    createParticleSprite(kind, options = {}) {
      const tex = createSoftParticleSprite(kind, options.size ?? 128, options.seed ?? defaultSeed + 71);
      extraTextures.push(tex);
      return tex;
    },

    createFoliageCardMaterial(kind, options = {}) {
      const { map, normal } = createFoliageCardTextures(kind, options.size ?? 256, options.seed ?? defaultSeed + 103);
      extraTextures.push(map, normal);
      const mat = new THREE.MeshStandardMaterial({
        map,
        normalMap: normal,
        alphaTest: 0.42,
        side: THREE.DoubleSide,
        roughness: 0.72,
        metalness: 0.02,
        envMapIntensity: 0.85,
      });
      mat.name = `Foliage_${kind}`;
      extraMaterials.push(mat);
      return mat;
    },

    createContactAoStrip,
    createContactAoPatch,
    ensureAoUv,

    dispose() {
      for (const m of matCache.values()) m.dispose();
      for (const maps of mapCache.values()) maps.dispose();
      for (const m of extraMaterials) m.dispose();
      for (const t of extraTextures) t.dispose();
      matCache.clear();
      mapCache.clear();
      extraMaterials.length = 0;
      extraTextures.length = 0;
    },
  };
}
