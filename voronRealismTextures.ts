// @ts-nocheck
import * as THREE from "three";

export interface PbrMaterialMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  ormMap: THREE.Texture;
}

export interface VoronRealismTexturePack {
  tarmac: PbrMaterialMaps;
  concreteWall: PbrMaterialMaps;
  rocketFuselage: PbrMaterialMaps;
  rustedGantry: PbrMaterialMaps;
  militaryCrate: PbrMaterialMaps;
  snowSurface: PbrMaterialMaps;
  scorchedTrench: PbrMaterialMaps;
  interiorFloor: PbrMaterialMaps;
  snowflakeSprite: THREE.Texture;
  steamSprite: THREE.Texture;
  contactAoStrip: THREE.Texture;
  puddleDecal: THREE.Texture;
  bloodDecal: THREE.Texture;
  warningBanner: THREE.Texture;
  cautionTape: THREE.Texture;
  lightPoolDecal: THREE.Texture;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Deterministic Hash, 2D Value Noise, FBM & Crack Ridges
// ---------------------------------------------------------------------------
function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileNoise(x: number, y: number, period: number, seed: number): number {
  const fx = ((x % period) + period) % period;
  const fy = ((y % period) + period) % period;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const tx = fx - x0;
  const ty = fy - y0;
  const ux = tx * tx * (3 - 2 * tx);
  const uy = ty * ty * (3 - 2 * ty);
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileFbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += tileNoise(u * freq, v * freq, freq, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function tileRidge(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    const n = tileNoise(u * freq, v * freq, freq, seed + o * 47);
    const r = 1 - Math.abs(n * 2 - 1);
    sum += r * r * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hasCanvasSupport(): boolean {
  return typeof document !== "undefined" && typeof document.createElement === "function";
}

function makeFallbackTexture(r: number, g: number, b: number, a: number, srgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  return { canvas, ctx };
}

function toTexture(
  canvas: HTMLCanvasElement,
  srgb: boolean,
  repeatX = 1,
  repeatY = 1,
  wrap: THREE.Wrapping = THREE.RepeatWrapping,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Computes a tangent-space normal map from a normalized [0..1] height buffer
 * using a 3x3 Sobel convolution kernel with toroidal tiling wrap.
 */
function buildSobelNormalCanvas(
  height: Float32Array,
  size: number,
  strength: number,
): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const mask = size - 1;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    const rowM = ym * size;
    const row0 = y * size;
    const rowP = yp * size;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      const tl = height[rowM + xm];
      const tc = height[rowM + x];
      const tr = height[rowM + xp];
      const ml = height[row0 + xm];
      const mr = height[row0 + xp];
      const bl = height[rowP + xm];
      const bc = height[rowP + x];
      const br = height[rowP + xp];

      const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx = (row0 + x) * 4;
      data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

type PixelEvaluator = (
  u: number,
  v: number,
  out: {
    r: number;
    g: number;
    b: number;
    h: number;
    ao: number;
    rough: number;
    metal: number;
  },
) => void;

function synthesizePbrSet(
  size: number,
  normalStrength: number,
  repeatX: number,
  repeatY: number,
  evalPixel: PixelEvaluator,
  overlayAlbedo?: (ctx: CanvasRenderingContext2D, size: number) => void,
): PbrMaterialMaps {
  if (!hasCanvasSupport()) {
    return {
      map: makeFallbackTexture(120, 130, 140, 255, true),
      normalMap: makeFallbackTexture(128, 128, 255, 255, false),
      ormMap: makeFallbackTexture(255, 190, 25, 255, false),
    };
  }

  const albedo = makeCanvas(size, size);
  const orm = makeCanvas(size, size);
  const albedoImg = albedo.ctx.createImageData(size, size);
  const ormImg = orm.ctx.createImageData(size, size);
  const height = new Float32Array(size * size);

  const aData = albedoImg.data;
  const oData = ormImg.data;
  const px = { r: 0, g: 0, b: 0, h: 0.5, ao: 1, rough: 0.8, metal: 0 };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      evalPixel(u, v, px);
      const idx = (row + x) * 4;
      aData[idx] = Math.round(clamp01(px.r) * 255);
      aData[idx + 1] = Math.round(clamp01(px.g) * 255);
      aData[idx + 2] = Math.round(clamp01(px.b) * 255);
      aData[idx + 3] = 255;

      oData[idx] = Math.round(clamp01(px.ao) * 255);
      oData[idx + 1] = Math.round(clamp01(px.rough) * 255);
      oData[idx + 2] = Math.round(clamp01(px.metal) * 255);
      oData[idx + 3] = 255;

      height[row + x] = clamp01(px.h);
    }
  }

  albedo.ctx.putImageData(albedoImg, 0, 0);
  if (overlayAlbedo) overlayAlbedo(albedo.ctx, size);
  orm.ctx.putImageData(ormImg, 0, 0);
  const normalCanvas = buildSobelNormalCanvas(height, size, normalStrength);

  return {
    map: toTexture(albedo.canvas, true, repeatX, repeatY),
    normalMap: toTexture(normalCanvas, false, repeatX, repeatY),
    ormMap: toTexture(orm.canvas, false, repeatX, repeatY),
  };
}

// ---------------------------------------------------------------------------
// 1. Oil-Stained Cracked Icy Asphalt / Tarmac with Melted Slush Puddles (512px)
// ---------------------------------------------------------------------------
function makeTarmacPbr(): PbrMaterialMaps {
  return synthesizePbrSet(512, 3.4, 5, 5, (u, v, out) => {
    const macro = tileFbm(u, v, 4, 4, 101);
    const grain = tileFbm(u, v, 32, 3, 137);
    const pebble = tileNoise(u * 128, v * 128, 128, 173);
    const crackField = tileRidge(u, v, 6, 4, 211);
    const crack = crackField > 0.855 ? (crackField - 0.855) / 0.145 : 0;

    // Melted slush puddles: organic pools where roughness drops very low for sky/floodlight reflections
    const puddleNoise = tileFbm(u + 0.17, v + 0.31, 4, 3, 257);
    const puddle = clamp01((puddleNoise - 0.60) / 0.14);

    // Oil slick stains
    const oilNoise = tileFbm(u + 0.43, v + 0.12, 6, 3, 307);
    const oil = clamp01((oilNoise - 0.66) / 0.15);

    // Frost / wind-blown snow dusting in micro depressions
    const snowDust = clamp01((tileFbm(u, v, 8, 3, 353) - 0.54) * 2.5) * (1 - puddle);

    // Base weathered Soviet asphalt
    let r = 0.16 + macro * 0.09 + grain * 0.06 + (pebble - 0.5) * 0.05;
    let g = 0.175 + macro * 0.09 + grain * 0.06 + (pebble - 0.5) * 0.05;
    let b = 0.195 + macro * 0.095 + grain * 0.065 + (pebble - 0.5) * 0.05;

    // Oil stain darkens and adds subtle iridescent sheen
    r = lerp(r, 0.055 + Math.sin(oilNoise * 24) * 0.015, oil * 0.82);
    g = lerp(g, 0.065 + Math.cos(oilNoise * 19) * 0.018, oil * 0.82);
    b = lerp(b, 0.08 + Math.sin(oilNoise * 15) * 0.02, oil * 0.82);

    // Snow/frost dusting
    r = lerp(r, 0.68, snowDust * 0.55);
    g = lerp(g, 0.76, snowDust * 0.55);
    b = lerp(b, 0.84, snowDust * 0.55);

    // Frost-heave cracks
    r = lerp(r, 0.05, crack * 0.88);
    g = lerp(g, 0.07, crack * 0.88);
    b = lerp(b, 0.10, crack * 0.88);

    // Slush puddles darken asphalt slightly and turn ultra-glossy
    r = lerp(r, r * 0.62 + 0.045, puddle * 0.75);
    g = lerp(g, g * 0.66 + 0.06, puddle * 0.75);
    b = lerp(b, b * 0.74 + 0.085, puddle * 0.75);

    let rough = 0.78 - grain * 0.12 + (1 - pebble) * 0.08;
    rough = lerp(rough, 0.22, oil * 0.72);
    rough = lerp(rough, 0.40, snowDust * 0.5);
    rough = lerp(rough, 0.07, puddle);

    const h = clamp01(
      0.52 + (macro - 0.5) * 0.14 + (grain - 0.5) * 0.18 + (pebble - 0.5) * 0.1 - crack * 0.44 - puddle * 0.12 + snowDust * 0.06,
    );

    out.r = r;
    out.g = g;
    out.b = b;
    out.h = h;
    out.ao = clamp01(1.0 - crack * 0.55 - (1 - macro) * 0.15);
    out.rough = clamp01(rough);
    out.metal = clamp01(puddle * 0.22 + oil * 0.24);
  });
}

// ---------------------------------------------------------------------------
// 2. Riveted Frosted Weathered Concrete Walls w/ Damp Lower Grime & Peeling
//    Red/Yellow Soviet Hazard Stripes (512px)
// ---------------------------------------------------------------------------
function makeConcreteWallPbr(): PbrMaterialMaps {
  return synthesizePbrSet(512, 3.8, 2, 1, (u, v, out) => {
    const panelX = (u * 4) % 1;
    const panelY = (v * 3) % 1;
    const seamX = panelX < 0.022 || panelX > 0.978 ? 1 : 0;
    const seamY = panelY < 0.025 || panelY > 0.975 ? 1 : 0;
    const seam = Math.max(seamX, seamY);

    // Form-tie rivet/bolt recesses near panel corners
    const dx = Math.min(Math.abs(panelX - 0.12), Math.abs(panelX - 0.88));
    const dy = Math.min(Math.abs(panelY - 0.15), Math.abs(panelY - 0.85));
    const tieBolt = Math.sqrt(dx * dx + dy * dy) < 0.028 ? 1 : 0;

    const concreteFbm = tileFbm(u, v, 8, 4, 401);
    const micro = tileFbm(u, v, 32, 3, 439);
    const spall = tileRidge(u, v, 8, 3, 467);
    const spallMask = spall > 0.82 ? (spall - 0.82) / 0.18 : 0;

    // Vertical water/rust drip streaks from top coping
    const streakNoise = tileFbm(u * 2.5, v * 0.35, 8, 3, 503);
    const rustStreak = clamp01((streakNoise - 0.54) * 2.8) * (0.4 + 0.6 * v);

    // Heavy damp dark grime + salt/mud splash at bottom of wall
    const grimeWave = tileFbm(u, v, 6, 3, 541) * 0.18;
    const lowerGrime = clamp01((v - 0.68 + grimeWave) / 0.28);

    // Frost rime buildup near upper wall edge
    const frostMask = clamp01((0.28 - v + tileFbm(u, v, 10, 3, 577) * 0.18) * 2.2);

    // Peeling Soviet red/yellow diagonal hazard stripe band (v in 0.60..0.74)
    const inBand = v > 0.60 && v < 0.74;
    const peelNoise = tileFbm(u, v, 16, 3, 613);
    const paintSurvives = inBand && peelNoise > 0.34 ? clamp01((peelNoise - 0.34) / 0.14) : 0;
    const diag = ((u * 14 + v * 6) % 1 + 1) % 1;
    const isYellowStripe = diag < 0.5;

    // Base cold weathered brutalist concrete
    let r = 0.34 + concreteFbm * 0.15 + (micro - 0.5) * 0.08;
    let g = 0.37 + concreteFbm * 0.15 + (micro - 0.5) * 0.08;
    let b = 0.40 + concreteFbm * 0.15 + (micro - 0.5) * 0.08;

    // Peeling Soviet hazard stripes
    if (paintSurvives > 0) {
      const sr = isYellowStripe ? 0.80 : 0.62;
      const sg = isYellowStripe ? 0.58 : 0.15;
      const sb = isYellowStripe ? 0.13 : 0.11;
      r = lerp(r, sr, paintSurvives * 0.85);
      g = lerp(g, sg, paintSurvives * 0.85);
      b = lerp(b, sb, paintSurvives * 0.85);
    }

    // Rust drip streaks
    r = lerp(r, 0.36, rustStreak * 0.48);
    g = lerp(g, 0.20, rustStreak * 0.48);
    b = lerp(b, 0.12, rustStreak * 0.48);

    // Lower damp grime & mud splash
    r = lerp(r, 0.10, lowerGrime * 0.75);
    g = lerp(g, 0.11, lowerGrime * 0.75);
    b = lerp(b, 0.12, lowerGrime * 0.75);

    // Frost rime
    r = lerp(r, 0.72, frostMask * 0.52);
    g = lerp(g, 0.80, frostMask * 0.52);
    b = lerp(b, 0.88, frostMask * 0.52);

    if (seam > 0) {
      r *= 0.42;
      g *= 0.42;
      b *= 0.46;
    }
    if (tieBolt > 0) {
      r = lerp(r, 0.24, 0.78);
      g = lerp(g, 0.18, 0.78);
      b = lerp(b, 0.15, 0.78);
    }

    const h = clamp01(
      0.56 + (concreteFbm - 0.5) * 0.2 + (micro - 0.5) * 0.14 - spallMask * 0.25 - seam * 0.38 - tieBolt * 0.22 + paintSurvives * 0.04,
    );
    const rough = 0.86 - lowerGrime * 0.28 - frostMask * 0.22 - paintSurvives * 0.14 + spallMask * 0.1;

    out.r = r;
    out.g = g;
    out.b = b;
    out.h = h;
    out.ao = clamp01(1.0 - seam * 0.55 - tieBolt * 0.45 - lowerGrime * 0.32 - spallMask * 0.2);
    out.rough = clamp01(rough);
    out.metal = tieBolt > 0 ? 0.68 : 0.04;
  });
}

// ---------------------------------------------------------------------------
// 3. Chipped Painted Rocket Fuselage w/ Panel Seams, Rivets & Scorch Soot (512px)
// ---------------------------------------------------------------------------
function makeRocketFuselagePbr(): PbrMaterialMaps {
  return synthesizePbrSet(
    512,
    3.2,
    1,
    1,
    (u, v, out) => {
      const pu = (u * 8) % 1;
      const pv = (v * 6) % 1;
      const seam = pu < 0.025 || pu > 0.975 || pv < 0.03 || pv > 0.97 ? 1 : 0;

      const rivetU = Math.min(Math.abs(pu - 0.08), Math.abs(pu - 0.92));
      const rivetV = ((v * 48) % 1) - 0.5;
      const rivet = rivetU < 0.026 && Math.abs(rivetV) < 0.22 ? 1 : 0;

      const wear = tileFbm(u, v, 10, 4, 701);
      const micro = tileFbm(u, v, 32, 2, 733);
      const chipMask = clamp01((wear - 0.62) / 0.12);

      const inRedBand = (v > 0.24 && v < 0.34) || (v > 0.72 && v < 0.79);
      let r = inRedBand ? 0.66 : 0.72;
      let g = inRedBand ? 0.16 : 0.76;
      let b = inRedBand ? 0.12 : 0.78;

      r += (micro - 0.5) * 0.07;
      g += (micro - 0.5) * 0.07;
      b += (micro - 0.5) * 0.07;

      // Chipped paint reveals brushed bare aluminum underneath
      r = lerp(r, 0.54, chipMask * 0.85);
      g = lerp(g, 0.57, chipMask * 0.85);
      b = lerp(b, 0.61, chipMask * 0.85);

      // Cryo frost belt around mid-LOX tank
      const cryoBelt = Math.exp(-Math.pow((v - 0.56) / 0.12, 2)) * clamp01(wear * 1.4);
      r = lerp(r, 0.84, cryoBelt * 0.55);
      g = lerp(g, 0.90, cryoBelt * 0.55);
      b = lerp(b, 0.96, cryoBelt * 0.55);

      // Heavy exhaust scorch soot toward base
      const soot = clamp01((v - 0.73 + (wear - 0.5) * 0.14) / 0.24);
      r = lerp(r, 0.07, soot * 0.88);
      g = lerp(g, 0.065, soot * 0.88);
      b = lerp(b, 0.065, soot * 0.88);

      if (seam > 0) {
        r *= 0.42;
        g *= 0.42;
        b *= 0.46;
      }

      out.r = r;
      out.g = g;
      out.b = b;
      out.h = clamp01(0.55 - seam * 0.36 + rivet * 0.20 - chipMask * 0.12 + (micro - 0.5) * 0.08);
      out.ao = clamp01(1.0 - seam * 0.52 - soot * 0.35);
      out.rough = clamp01(lerp(0.40, 0.24, chipMask) + soot * 0.44 + cryoBelt * 0.18);
      out.metal = clamp01(lerp(0.32, 0.90, chipMask) * (1 - soot * 0.7) + rivet * 0.3);
    },
    (ctx, size) => {
      ctx.save();
      ctx.fillStyle = "rgba(24, 30, 38, 0.78)";
      ctx.font = `bold ${Math.round(size * 0.05)}px monospace`;
      ctx.fillText("ВОРОН-7", size * 0.10, size * 0.21);
      ctx.fillText("СССР // 09", size * 0.55, size * 0.21);
      ctx.fillStyle = "rgba(218, 168, 42, 0.82)";
      ctx.font = `bold ${Math.round(size * 0.034)}px monospace`;
      ctx.fillText("ОПАСНО • LOX", size * 0.12, size * 0.44);
      ctx.fillText("НЕ ОТКРЫВАТЬ", size * 0.56, size * 0.44);
      ctx.restore();
    },
  );
}

// ---------------------------------------------------------------------------
// 4. Rusted Steel Gantry Beams w/ Bolted Flange Plates (512px)
// ---------------------------------------------------------------------------
function makeRustedGantryPbr(): PbrMaterialMaps {
  return synthesizePbrSet(512, 3.6, 2, 4, (u, v, out) => {
    const fbm = tileFbm(u, v, 8, 4, 811);
    const fine = tileFbm(u, v, 32, 3, 853);

    const plateEdge = u < 0.07 || u > 0.93 || (v * 4) % 1 < 0.055 ? 1 : 0;
    const bx = Math.min(Math.abs(u - 0.14), Math.abs(u - 0.86));
    const by = Math.abs(((v * 16) % 1) - 0.5);
    const bolt = bx < 0.036 && by < 0.22 ? 1 : 0;

    const rustMask = clamp01((fbm - 0.40) * 2.15 + (fine - 0.5) * 0.4);
    const bareEdge = plateEdge > 0 && fine > 0.52 ? 0.72 : 0;

    let r = 0.20 + fine * 0.07;
    let g = 0.26 + fine * 0.07;
    let b = 0.31 + fine * 0.08;

    r = lerp(r, 0.46 + fine * 0.14, rustMask * 0.86);
    g = lerp(g, 0.20 + fine * 0.07, rustMask * 0.86);
    b = lerp(b, 0.10 + fine * 0.03, rustMask * 0.86);

    const metalShine = Math.max(bareEdge, bolt * 0.85);
    r = lerp(r, 0.58, metalShine * 0.65);
    g = lerp(g, 0.60, metalShine * 0.65);
    b = lerp(b, 0.62, metalShine * 0.65);

    const frost = clamp01((tileFbm(u + 0.3, v, 10, 2, 887) - 0.65) * 3.0);
    r = lerp(r, 0.76, frost * 0.5);
    g = lerp(g, 0.84, frost * 0.5);
    b = lerp(b, 0.90, frost * 0.5);

    out.r = r;
    out.g = g;
    out.b = b;
    out.h = clamp01(0.5 + plateEdge * 0.18 + bolt * 0.28 + (fbm - 0.5) * 0.18 + (fine - 0.5) * 0.14);
    out.ao = clamp01(1.0 - rustMask * 0.22 - (plateEdge > 0 ? 0.15 : 0));
    out.rough = clamp01(lerp(0.44, 0.86, rustMask) - metalShine * 0.28);
    out.metal = clamp01(lerp(0.78, 0.18, rustMask) + metalShine * 0.22);
  });
}

// ---------------------------------------------------------------------------
// 5. Stenciled Weathered Wooden / Steel Military Crates (512px)
// ---------------------------------------------------------------------------
function makeMilitaryCratePbr(): PbrMaterialMaps {
  return synthesizePbrSet(
    512,
    3.5,
    1,
    1,
    (u, v, out) => {
      const border = u < 0.09 || u > 0.91 || v < 0.09 || v > 0.91 ? 1 : 0;
      const cornerSteel = (u < 0.15 || u > 0.85) && (v < 0.15 || v > 0.85) ? 1 : 0;
      const plankSeam = border === 0 && Math.abs(((v * 6) % 1) - 0.5) > 0.465 ? 1 : 0;

      const woodGrain = tileFbm(u * 0.5, v * 3.5, 16, 3, 919);
      const grime = tileFbm(u, v, 8, 3, 947);
      const bottomDirt = clamp01((v - 0.72) / 0.26);
      const topFrost = clamp01((0.18 - v + grime * 0.12) * 3.0);

      let r = 0.26 + woodGrain * 0.12 + (grime - 0.5) * 0.06;
      let g = 0.30 + woodGrain * 0.12 + (grime - 0.5) * 0.06;
      let b = 0.20 + woodGrain * 0.08 + (grime - 0.5) * 0.05;

      if (border > 0) {
        r *= 0.82;
        g *= 0.84;
        b *= 0.84;
      }
      if (cornerSteel > 0) {
        r = lerp(0.20, 0.38, grime);
        g = lerp(0.22, 0.23, grime);
        b = lerp(0.24, 0.16, grime);
      }
      if (plankSeam > 0) {
        r *= 0.32;
        g *= 0.32;
        b *= 0.32;
      }

      r = lerp(r, 0.10, bottomDirt * 0.65);
      g = lerp(g, 0.11, bottomDirt * 0.65);
      b = lerp(b, 0.10, bottomDirt * 0.65);

      r = lerp(r, 0.74, topFrost * 0.55);
      g = lerp(g, 0.82, topFrost * 0.55);
      b = lerp(b, 0.90, topFrost * 0.55);

      out.r = r;
      out.g = g;
      out.b = b;
      out.h = clamp01(0.48 + border * 0.18 + cornerSteel * 0.14 - plankSeam * 0.35 + (woodGrain - 0.5) * 0.14);
      out.ao = clamp01(1.0 - plankSeam * 0.6 - bottomDirt * 0.35);
      out.rough = clamp01(cornerSteel > 0 ? 0.44 + grime * 0.3 : 0.80 - topFrost * 0.25);
      out.metal = cornerSteel > 0 ? 0.80 : 0.05;
    },
    (ctx, size) => {
      ctx.save();
      ctx.fillStyle = "rgba(236, 228, 196, 0.82)";
      ctx.font = `bold ${Math.round(size * 0.08)}px monospace`;
      ctx.fillText("ГРУЗ-09", size * 0.18, size * 0.42);
      ctx.fillStyle = "rgba(225, 172, 48, 0.80)";
      ctx.font = `bold ${Math.round(size * 0.05)}px monospace`;
      ctx.fillText("ОГНЕОПАСНО", size * 0.18, size * 0.58);
      ctx.strokeStyle = "rgba(225, 218, 190, 0.60)";
      ctx.lineWidth = 4;
      ctx.strokeRect(size * 0.16, size * 0.26, size * 0.68, size * 0.42);
      ctx.restore();
    },
  );
}

// ---------------------------------------------------------------------------
// 6. Wind-Swept Icy Snow Surface w/ Specular Sparkle (512px)
// ---------------------------------------------------------------------------
function makeSnowSurfacePbr(): PbrMaterialMaps {
  return synthesizePbrSet(512, 3.2, 3, 3, (u, v, out) => {
    const sastrugi = tileFbm(u * 1.4, v * 0.55, 6, 4, 1013);
    const fine = tileFbm(u, v, 32, 3, 1049);
    const crystal = tileNoise(u * 128, v * 128, 128, 1091);
    const sparkle = crystal > 0.90 ? 1 : 0;

    const r = lerp(0.62, 0.90, sastrugi) + (fine - 0.5) * 0.06 + sparkle * 0.10;
    const g = lerp(0.72, 0.94, sastrugi) + (fine - 0.5) * 0.05 + sparkle * 0.08;
    const b = lerp(0.83, 0.98, sastrugi) + (fine - 0.5) * 0.04 + sparkle * 0.05;

    out.r = r;
    out.g = g;
    out.b = b;
    out.h = clamp01(0.35 + sastrugi * 0.48 + (fine - 0.5) * 0.14);
    out.ao = clamp01(0.76 + sastrugi * 0.24);
    out.rough = clamp01(sparkle > 0 ? 0.10 : 0.42 + (1 - sastrugi) * 0.28);
    out.metal = sparkle > 0 ? 0.38 : 0.02;
  });
}

// ---------------------------------------------------------------------------
// 7. Scorched Blast Trench Concrete & Deflector Grate (512px)
// ---------------------------------------------------------------------------
function makeScorchedTrenchPbr(): PbrMaterialMaps {
  return synthesizePbrSet(512, 4.0, 2, 2, (u, v, out) => {
    const dx = u - 0.5;
    const dy = v - 0.5;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const scorch = clamp01(1.0 - dist * 1.65);

    const crack = tileRidge(u, v, 8, 4, 1123);
    const crackMask = crack > 0.84 ? (crack - 0.84) / 0.16 : 0;
    const noise = tileFbm(u, v, 16, 3, 1163);
    const grate = Math.abs(((u * 12) % 1) - 0.5) < 0.08 || Math.abs(((v * 12) % 1) - 0.5) < 0.08 ? 1 : 0;

    let r = lerp(0.24, 0.05, scorch) + (noise - 0.5) * 0.06;
    let g = lerp(0.25, 0.045, scorch) + (noise - 0.5) * 0.05;
    let b = lerp(0.27, 0.045, scorch) + (noise - 0.5) * 0.05;

    const heatCore = clamp01(1.0 - dist * 3.2) * (0.4 + 0.6 * noise);
    r = lerp(r, 0.42, heatCore * 0.55);
    g = lerp(g, 0.15, heatCore * 0.55);
    b = lerp(b, 0.06, heatCore * 0.55);

    if (grate > 0) {
      r = lerp(r, 0.28, 0.55);
      g = lerp(g, 0.22, 0.55);
      b = lerp(b, 0.18, 0.55);
    }

    out.r = r;
    out.g = g;
    out.b = b;
    out.h = clamp01(0.45 + grate * 0.28 - crackMask * 0.38 + (noise - 0.5) * 0.18);
    out.ao = clamp01(1.0 - scorch * 0.45 - crackMask * 0.4);
    out.rough = clamp01(grate > 0 ? 0.46 : 0.88 - heatCore * 0.2);
    out.metal = grate > 0 ? 0.74 : 0.06;
  });
}

// ---------------------------------------------------------------------------
// 8. Interior Industrial Concrete & Grated Floor (512px)
// ---------------------------------------------------------------------------
function makeInteriorFloorPbr(): PbrMaterialMaps {
  return synthesizePbrSet(512, 2.8, 4, 4, (u, v, out) => {
    const tileU = (u * 4) % 1;
    const tileV = (v * 4) % 1;
    const seam = tileU < 0.02 || tileU > 0.98 || tileV < 0.02 || tileV > 0.98 ? 1 : 0;
    const fbm = tileFbm(u, v, 8, 4, 1213);
    const fine = tileFbm(u, v, 32, 2, 1249);
    const oil = clamp01((tileFbm(u + 0.2, v + 0.5, 6, 3, 1277) - 0.65) / 0.15);

    let r = 0.22 + fbm * 0.10 + (fine - 0.5) * 0.06;
    let g = 0.25 + fbm * 0.10 + (fine - 0.5) * 0.06;
    let b = 0.28 + fbm * 0.11 + (fine - 0.5) * 0.06;

    r = lerp(r, 0.07, oil * 0.75);
    g = lerp(g, 0.08, oil * 0.75);
    b = lerp(b, 0.10, oil * 0.75);

    if (seam > 0) {
      r *= 0.45;
      g *= 0.45;
      b *= 0.48;
    }

    out.r = r;
    out.g = g;
    out.b = b;
    out.h = clamp01(0.55 - seam * 0.35 + (fbm - 0.5) * 0.16 + (fine - 0.5) * 0.1);
    out.ao = clamp01(1.0 - seam * 0.5);
    out.rough = clamp01(lerp(0.68, 0.18, oil));
    out.metal = oil * 0.18;
  });
}

// ---------------------------------------------------------------------------
// Soft Feathery Radial Snowflake Sprite (64px) — ZERO square pixels!
// ---------------------------------------------------------------------------
function makeSnowflakeSprite(): THREE.Texture {
  if (!hasCanvasSupport()) return makeFallbackTexture(255, 255, 255, 255, true);
  const size = 64;
  const { canvas, ctx } = makeCanvas(size, size);
  const cx = size * 0.5;
  const cy = size * 0.5;

  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx);
  grad.addColorStop(0.0, "rgba(248, 253, 255, 1.0)");
  grad.addColorStop(0.28, "rgba(225, 242, 255, 0.85)");
  grad.addColorStop(0.62, "rgba(185, 220, 248, 0.28)");
  grad.addColorStop(1.0, "rgba(160, 200, 240, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -18);
    ctx.stroke();
  }
  ctx.restore();

  return toTexture(canvas, true, 1, 1, THREE.ClampToEdgeWrapping);
}

// ---------------------------------------------------------------------------
// Billowing Cryo Steam Wisp Sprite (128px)
// ---------------------------------------------------------------------------
function makeSteamSprite(): THREE.Texture {
  if (!hasCanvasSupport()) return makeFallbackTexture(220, 235, 250, 128, true);
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);
  const puffs = [
    { x: 64, y: 64, r: 52, a: 0.34 },
    { x: 46, y: 58, r: 36, a: 0.25 },
    { x: 80, y: 68, r: 34, a: 0.24 },
    { x: 62, y: 46, r: 32, a: 0.22 },
  ];
  for (const p of puffs) {
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
    g.addColorStop(0, `rgba(215, 236, 252, ${p.a})`);
    g.addColorStop(0.55, `rgba(175, 210, 236, ${p.a * 0.45})`);
    g.addColorStop(1, "rgba(150, 190, 220, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  return toTexture(canvas, true, 1, 1, THREE.ClampToEdgeWrapping);
}

// ---------------------------------------------------------------------------
// Contact-Shadow AO Strip (128x64)
// ---------------------------------------------------------------------------
function makeContactAoStrip(): THREE.Texture {
  if (!hasCanvasSupport()) return makeFallbackTexture(0, 0, 0, 160, false);
  const { canvas, ctx } = makeCanvas(128, 64);
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0.0, "rgba(4, 7, 12, 0.80)");
  grad.addColorStop(0.35, "rgba(5, 9, 15, 0.44)");
  grad.addColorStop(0.75, "rgba(6, 10, 16, 0.10)");
  grad.addColorStop(1.0, "rgba(6, 10, 16, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 64);
  return toTexture(canvas, false, 1, 1, THREE.ClampToEdgeWrapping);
}

// ---------------------------------------------------------------------------
// Glossy Melted Slush Puddle Decal (256px)
// ---------------------------------------------------------------------------
function makePuddleDecal(): THREE.Texture {
  if (!hasCanvasSupport()) return makeFallbackTexture(20, 30, 42, 160, true);
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ny = (y / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * 2 - 1;
      const rad = Math.sqrt(nx * nx + ny * ny);
      const warp = tileFbm(x / size, y / size, 4, 3, 1409) * 0.45;
      const alpha = clamp01((0.78 - rad + warp * 0.55) * 3.4);
      const idx = (y * size + x) * 4;
      d[idx] = 28;
      d[idx + 1] = 42;
      d[idx + 2] = 60;
      d[idx + 3] = Math.round(alpha * 205);
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(canvas, true, 1, 1, THREE.ClampToEdgeWrapping);
}

// ---------------------------------------------------------------------------
// Organic Blood Smear & Splatter Decal on Snow (256px)
// ---------------------------------------------------------------------------
function makeBloodDecal(): THREE.Texture {
  if (!hasCanvasSupport()) return makeFallbackTexture(110, 12, 14, 200, true);
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ny = (y / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * 2 - 1;
      const rad = Math.sqrt(nx * nx * 0.65 + ny * ny * 1.45);
      const n = tileFbm(x / size, y / size, 6, 4, 1511);
      const spatter = tileNoise((x / size) * 18, (y / size) * 18, 18, 1553);
      const mask = clamp01((0.68 - rad + (n - 0.5) * 0.65) * 3.2);
      const droplets = rad < 0.92 && spatter > 0.84 ? (spatter - 0.84) * 5.0 : 0;
      const a = clamp01(Math.max(mask, droplets));
      const dark = 0.45 + 0.55 * n;
      const idx = (y * size + x) * 4;
      d[idx] = Math.round(clamp01(0.45 * dark) * 255);
      d[idx + 1] = Math.round(clamp01(0.035 * dark) * 255);
      d[idx + 2] = Math.round(clamp01(0.04 * dark) * 255);
      d[idx + 3] = Math.round(a * 230);
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(canvas, true, 1, 1, THREE.ClampToEdgeWrapping);
}

// ---------------------------------------------------------------------------
// Tattered Soviet Warning Banner (512x128)
// ---------------------------------------------------------------------------
function makeWarningBanner(): THREE.Texture {
  if (!hasCanvasSupport()) return makeFallbackTexture(160, 32, 26, 255, true);
  const { canvas, ctx } = makeCanvas(512, 128);
  ctx.fillStyle = "#761d1a";
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = "#d49c28";
  for (let x = -32; x < 544; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 16, 0);
    ctx.lineTo(x + 6, 18);
    ctx.lineTo(x - 10, 18);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(x, 110);
    ctx.lineTo(x + 16, 110);
    ctx.lineTo(x + 6, 128);
    ctx.lineTo(x - 10, 128);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = "#efe4ca";
  ctx.font = "bold 36px monospace";
  ctx.textAlign = "center";
  ctx.fillText("ОПАСНО • ЗОНА ЗАПУСКА", 256, 74);

  const img = ctx.getImageData(0, 0, 512, 128);
  const d = img.data;
  for (let y = 0; y < 128; y++) {
    const v = y / 128;
    for (let x = 0; x < 512; x++) {
      const u = x / 512;
      const dirt = tileFbm(u, v, 8, 3, 1619);
      const idx = (y * 512 + x) * 4;
      const darken = 0.65 + dirt * 0.4;
      d[idx] = Math.round(d[idx] * darken);
      d[idx + 1] = Math.round(d[idx + 1] * darken);
      d[idx + 2] = Math.round(d[idx + 2] * darken);
      const tear = tileFbm(u * 2, 0.5, 10, 2, 1657);
      if (v > 0.78 + tear * 0.22) {
        d[idx + 3] = 0;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(canvas, true, 1, 1, THREE.ClampToEdgeWrapping);
}

// ---------------------------------------------------------------------------
// Weathered Caution Tape (256x32)
// ---------------------------------------------------------------------------
function makeCautionTape(): THREE.Texture {
  if (!hasCanvasSupport()) return makeFallbackTexture(210, 160, 28, 255, true);
  const { canvas, ctx } = makeCanvas(256, 32);
  ctx.fillStyle = "#cf9c20";
  ctx.fillRect(0, 0, 256, 32);
  ctx.fillStyle = "#181a1c";
  for (let x = -32; x < 288; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 16, 0);
    ctx.lineTo(x, 32);
    ctx.lineTo(x - 16, 32);
    ctx.closePath();
    ctx.fill();
  }
  return toTexture(canvas, true, 4, 1, THREE.RepeatWrapping);
}

// ---------------------------------------------------------------------------
// Soft Ground Sodium / Blast Light Pool Decal (128px)
// ---------------------------------------------------------------------------
function makeLightPoolDecal(): THREE.Texture {
  if (!hasCanvasSupport()) return makeFallbackTexture(255, 170, 80, 128, true);
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0, "rgba(255, 196, 114, 0.58)");
  g.addColorStop(0.42, "rgba(255, 152, 66, 0.24)");
  g.addColorStop(0.8, "rgba(255, 130, 48, 0.05)");
  g.addColorStop(1.0, "rgba(255, 120, 40, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTexture(canvas, true, 1, 1, THREE.ClampToEdgeWrapping);
}

export function createVoronRealismTextures(): VoronRealismTexturePack {
  const tarmac = makeTarmacPbr();
  const concreteWall = makeConcreteWallPbr();
  const rocketFuselage = makeRocketFuselagePbr();
  const rustedGantry = makeRustedGantryPbr();
  const militaryCrate = makeMilitaryCratePbr();
  const snowSurface = makeSnowSurfacePbr();
  const scorchedTrench = makeScorchedTrenchPbr();
  const interiorFloor = makeInteriorFloorPbr();

  const snowflakeSprite = makeSnowflakeSprite();
  const steamSprite = makeSteamSprite();
  const contactAoStrip = makeContactAoStrip();
  const puddleDecal = makePuddleDecal();
  const bloodDecal = makeBloodDecal();
  const warningBanner = makeWarningBanner();
  const cautionTape = makeCautionTape();
  const lightPoolDecal = makeLightPoolDecal();

  const all: THREE.Texture[] = [
    tarmac.map, tarmac.normalMap, tarmac.ormMap,
    concreteWall.map, concreteWall.normalMap, concreteWall.ormMap,
    rocketFuselage.map, rocketFuselage.normalMap, rocketFuselage.ormMap,
    rustedGantry.map, rustedGantry.normalMap, rustedGantry.ormMap,
    militaryCrate.map, militaryCrate.normalMap, militaryCrate.ormMap,
    snowSurface.map, snowSurface.normalMap, snowSurface.ormMap,
    scorchedTrench.map, scorchedTrench.normalMap, scorchedTrench.ormMap,
    interiorFloor.map, interiorFloor.normalMap, interiorFloor.ormMap,
    snowflakeSprite, steamSprite, contactAoStrip, puddleDecal,
    bloodDecal, warningBanner, cautionTape, lightPoolDecal,
  ];

  return {
    tarmac,
    concreteWall,
    rocketFuselage,
    rustedGantry,
    militaryCrate,
    snowSurface,
    scorchedTrench,
    interiorFloor,
    snowflakeSprite,
    steamSprite,
    contactAoStrip,
    puddleDecal,
    bloodDecal,
    warningBanner,
    cautionTape,
    lightPoolDecal,
    dispose() {
      for (const tex of all) tex.dispose();
    },
  };
}
