// @ts-nocheck
/**
 * mirelightTextures.ts — High-Resolution (512–1024px) Procedural PBR + Sobel Normal
 * + ORM (AO/Roughness/Metalness) Texture & Alpha-Cutout Foliage Atlas Generator
 * for Map 6: Mirelight Outpost (Unreal-Style Realism Pass).
 */
import * as THREE from "three";

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  ormMap: THREE.CanvasTexture; // R=AO, G=Roughness, B=Metalness
}

export interface MirelightTextureLibrary {
  boardwalkPlanks: PbrTextureSet;
  corrugatedSteel: PbrTextureSet;
  domeConcrete: PbrTextureSet;
  mossyBark: PbrTextureSet;
  crateWood: PbrTextureSet;
  dirtyGlassMap: THREE.CanvasTexture;
  dirtyGlassNormal: THREE.CanvasTexture;
  dirtyGlassRoughness: THREE.CanvasTexture;
  waterNormalA: THREE.CanvasTexture;
  waterNormalB: THREE.CanvasTexture;
  cypressFoliage: THREE.CanvasTexture;
  spanishMoss: THREE.CanvasTexture;
  fernFrondMap: THREE.CanvasTexture;
  fernFrondEmissive: THREE.CanvasTexture;
  tatteredBanner: THREE.CanvasTexture;
  bloodMudDecal: THREE.CanvasTexture;
  algaeScum: THREE.CanvasTexture;
  contactAoStrip: THREE.CanvasTexture;
  sporeFogShaft: THREE.CanvasTexture;
  lanternHalo: THREE.CanvasTexture;
  fireflySprite: THREE.CanvasTexture;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createTileableNoise(seed: number, period: number): (x: number, y: number) => number {
  const rand = mulberry32(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  const sample = (ix: number, iy: number): number => {
    const x = ((ix % period) + period) % period;
    const y = ((iy % period) + period) % period;
    return grid[y * period + x];
  };
  return (x: number, y: number): number => {
    const fx = x * period;
    const fy = y * period;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const a = sample(x0, y0);
    const b = sample(x0 + 1, y0);
    const c = sample(x0, y0 + 1);
    const d = sample(x0 + 1, y0 + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

function fbmTileable(
  u: number,
  v: number,
  octaves: Array<(x: number, y: number) => number>,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (const n of octaves) {
    sum += n(u, v) * amp;
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  return [c, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  opts: {
    srgb?: boolean;
    repeatX?: number;
    repeatY?: number;
    clamp?: boolean;
    anisotropy?: number;
  } = {},
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = opts.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = opts.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  if (opts.repeatX || opts.repeatY) {
    tex.repeat.set(opts.repeatX ?? 1, opts.repeatY ?? 1);
  }
  tex.anisotropy = opts.anisotropy ?? 8;
  tex.needsUpdate = true;
  return tex;
}

function heightToNormalTexture(
  height: Float32Array,
  size: number,
  strength: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const at = (x: number, y: number): number => {
    const xx = ((x % size) + size) % size;
    const yy = ((y % size) + size) % size;
    return height[yy * size + xx];
  };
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
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { srgb: false, repeatX, repeatY });
}

function packOrmTexture(
  ao: Float32Array,
  rough: Float32Array,
  metal: Float32Array,
  size: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let i = 0; i < size * size; i++) {
    const idx = i * 4;
    data[idx] = Math.max(0, Math.min(255, Math.round(ao[i] * 255)));
    data[idx + 1] = Math.max(0, Math.min(255, Math.round(rough[i] * 255)));
    data[idx + 2] = Math.max(0, Math.min(255, Math.round(metal[i] * 255)));
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { srgb: false, repeatX, repeatY });
}

function buildBoardwalkPlanksPbr(): PbrTextureSet {
  const size = 1024;
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = new Float32Array(size * size);
  const ao = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);

  const nLow = [createTileableNoise(101, 4), createTileableNoise(102, 8), createTileableNoise(103, 16)];
  const nFine = [createTileableNoise(104, 32), createTileableNoise(105, 64)];
  const nPuddle = [createTileableNoise(106, 3), createTileableNoise(107, 6), createTileableNoise(108, 12)];
  const nMoss = [createTileableNoise(109, 5), createTileableNoise(110, 10), createTileableNoise(111, 20)];
  const rand = mulberry32(112);

  const plankCount = 10;
  const plankH = size / plankCount;
  const plankSeeds: Array<{ tint: number; shift: number; jointX: number; rot: number; warp: number }> = [];
  for (let p = 0; p < plankCount; p++) {
    plankSeeds.push({
      tint: 0.8 + rand() * 0.42,
      shift: rand() * 10,
      jointX: Math.floor((0.15 + rand() * 0.7) * size),
      rot: rand() * 0.34,
      warp: (rand() - 0.5) * 0.08,
    });
  }

  for (let y = 0; y < size; y++) {
    const pIdx = Math.min(plankCount - 1, Math.floor(y / plankH));
    const py = (y - pIdx * plankH) / plankH;
    const p = plankSeeds[pIdx];
    const edgeDist = Math.min(py, 1 - py);
    const isHorizontalGap = edgeDist < 0.048;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const idx = y * size + x;
      const o = idx * 4;

      const dxJoint = Math.abs(x - p.jointX);
      const isButtGap = dxJoint < 3.5;

      const grainWarp = fbmTileable(u * 0.6 + p.shift, v * 4.0 + p.shift, nLow) * 0.22;
      const grain = Math.sin((py * 18 + grainWarp * 16 + p.warp * x * 0.05) * Math.PI) * 0.5 + 0.5;
      const fineFiber = fbmTileable(u * 2.0, v * 12.0, nFine);
      const woodVal = grain * 0.55 + fineFiber * 0.45;

      const puddleNoise = fbmTileable(u, v, nPuddle);
      const puddle = Math.max(0, Math.min(1, (puddleNoise - 0.46) * 3.8));

      const mossRaw = fbmTileable(u * 1.4, v * 1.4, nMoss);
      const seamBias = Math.max(0, 1 - edgeDist * 6.5);
      const moss = Math.max(0, Math.min(1, (mossRaw - 0.46 + seamBias * 0.34) * 2.6));

      let isNail = false;
      const joistXs = [96, 512, 928, (p.jointX + 18) % size, (p.jointX - 18 + size) % size];
      for (const jx of joistXs) {
        const ndx = x - jx;
        const ndy1 = (py - 0.22) * plankH;
        const ndy2 = (py - 0.78) * plankH;
        if (ndx * ndx + ndy1 * ndy1 < 18 || ndx * ndx + ndy2 * ndy2 < 18) {
          isNail = true;
          break;
        }
      }

      if (isHorizontalGap || isButtGap) {
        data[o] = 9;
        data[o + 1] = 11;
        data[o + 2] = 9;
        data[o + 3] = 255;
        height[idx] = 0.04;
        ao[idx] = 0.14;
        rough[idx] = 0.92;
        metal[idx] = 0.0;
      } else if (isNail) {
        data[o] = 82;
        data[o + 1] = 48;
        data[o + 2] = 32;
        data[o + 3] = 255;
        height[idx] = 0.88;
        ao[idx] = 0.72;
        rough[idx] = 0.38;
        metal[idx] = 0.82;
      } else {
        let r = (84 + woodVal * 48) * p.tint * (1 - p.rot * 0.3);
        let g = (58 + woodVal * 34) * p.tint * (1 - p.rot * 0.25);
        let b = (38 + woodVal * 22) * p.tint * (1 - p.rot * 0.2);

        r = r * (1 - moss * 0.62) + 34 * (moss * 0.62);
        g = g * (1 - moss * 0.62) + 68 * (moss * 0.62);
        b = b * (1 - moss * 0.62) + 32 * (moss * 0.62);

        const wetDark = 1 - puddle * 0.34;
        r *= wetDark;
        g *= wetDark;
        b *= wetDark;

        const bevel = Math.min(1, edgeDist / 0.11);
        const bevShade = 0.62 + 0.38 * bevel;

        data[o] = Math.max(0, Math.min(255, Math.round(r * bevShade)));
        data[o + 1] = Math.max(0, Math.min(255, Math.round(g * bevShade)));
        data[o + 2] = Math.max(0, Math.min(255, Math.round(b * bevShade)));
        data[o + 3] = 255;

        const baseH = 0.45 + woodVal * 0.32 + bevel * 0.16;
        height[idx] = baseH * (1 - puddle * 0.65) + 0.55 * (puddle * 0.65);
        ao[idx] = (0.55 + 0.45 * bevel) * (0.8 + 0.2 * woodVal);
        rough[idx] = (0.74 - woodVal * 0.18 + moss * 0.12) * (1 - puddle) + 0.1 * puddle;
        metal[idx] = 0.02;
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return {
    map: finalizeTexture(canvas, { srgb: true, repeatX: 1, repeatY: 1 }),
    normalMap: heightToNormalTexture(height, size, 3.6, 1, 1),
    ormMap: packOrmTexture(ao, rough, metal, size, 1, 1),
  };
}

function buildCorrugatedSteelPbr(): PbrTextureSet {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = new Float32Array(size * size);
  const ao = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);

  const nRust = [createTileableNoise(201, 4), createTileableNoise(202, 8), createTileableNoise(203, 16), createTileableNoise(204, 32)];
  const nStreak = [createTileableNoise(205, 12), createTileableNoise(206, 24)];
  const nMoss = [createTileableNoise(207, 6), createTileableNoise(208, 12)];

  const ribs = 16;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const isHorizontalSeam = y % 256 < 4;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const o = idx * 4;

      const wave = Math.sin(u * ribs * Math.PI * 2) * 0.5 + 0.5;
      const rustBase = fbmTileable(u, v, nRust);
      const streak = fbmTileable(u * 2.5, v * 0.35, nStreak);
      const bottomGrime = Math.pow(v, 2.2);
      const rust = Math.max(0, Math.min(1, (rustBase * 0.65 + streak * 0.35 - 0.36 + bottomGrime * 0.32) * 2.6));
      const mossVal = Math.max(0, Math.min(1, (fbmTileable(u * 1.6, v * 0.8, nMoss) - 0.48 + bottomGrime * 0.35) * 2.4));

      const paintMask = rustBase < 0.44 ? 1 : 0;
      let r = paintMask ? 58 : 92;
      let g = paintMask ? 86 : 100;
      let b = paintMask ? 80 : 98;

      r = r * (1 - rust) + (122 + streak * 40) * rust;
      g = g * (1 - rust) + (52 + streak * 20) * rust;
      b = b * (1 - rust) + (24 + streak * 10) * rust;

      r = r * (1 - mossVal * 0.55) + 32 * (mossVal * 0.55);
      g = g * (1 - mossVal * 0.55) + 64 * (mossVal * 0.55);
      b = b * (1 - mossVal * 0.55) + 30 * (mossVal * 0.55);

      const seamMul = isHorizontalSeam ? 0.42 : 1.0;
      const ribShade = 0.72 + 0.28 * wave;
      data[o] = Math.round(r * ribShade * seamMul);
      data[o + 1] = Math.round(g * ribShade * seamMul);
      data[o + 2] = Math.round(b * ribShade * seamMul);
      data[o + 3] = 255;

      height[idx] = isHorizontalSeam ? 0.1 : wave * 0.78 + rust * 0.16;
      ao[idx] = (0.55 + 0.45 * wave) * seamMul;
      rough[idx] = 0.32 + rust * 0.52 + paintMask * 0.22 + mossVal * 0.18;
      metal[idx] = Math.max(0.05, (1 - rust * 0.85) * (paintMask ? 0.28 : 0.78));
    }
  }

  ctx.putImageData(img, 0, 0);
  return {
    map: finalizeTexture(canvas, { srgb: true, repeatX: 1, repeatY: 1 }),
    normalMap: heightToNormalTexture(height, size, 4.0, 1, 1),
    ormMap: packOrmTexture(ao, rough, metal, size, 1, 1),
  };
}

function buildDomeConcretePbr(): PbrTextureSet {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = new Float32Array(size * size);
  const ao = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);

  const nBase = [createTileableNoise(301, 4), createTileableNoise(302, 8), createTileableNoise(303, 16), createTileableNoise(304, 32)];
  const nCrack = [createTileableNoise(305, 6), createTileableNoise(306, 12)];
  const nWet = [createTileableNoise(307, 3), createTileableNoise(308, 6)];

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const isJointY = y % 256 < 3;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const o = idx * 4;
      const isJointX = x % 256 < 3;

      const grit = fbmTileable(u, v, nBase);
      const crackField = Math.abs(fbmTileable(u, v, nCrack) - 0.5);
      const crack = crackField < 0.015 ? 1 - crackField / 0.015 : 0;
      const wet = Math.max(0, Math.min(1, (fbmTileable(u, v, nWet) - 0.46) * 3.6));
      const algae = Math.max(0, Math.min(1, (grit - 0.5) * 3.2));

      let r = 68 + grit * 38;
      let g = 74 + grit * 38;
      let b = 70 + grit * 32;

      r = r * (1 - algae * 0.58) + 28 * (algae * 0.58);
      g = g * (1 - algae * 0.58) + 68 * (algae * 0.58);
      b = b * (1 - algae * 0.58) + 42 * (algae * 0.58);

      const dark = (1 - wet * 0.34) * (1 - crack * 0.68) * (isJointX || isJointY ? 0.42 : 1);
      data[o] = Math.round(r * dark);
      data[o + 1] = Math.round(g * dark);
      data[o + 2] = Math.round(b * dark);
      data[o + 3] = 255;

      height[idx] = isJointX || isJointY ? 0.12 : 0.45 + grit * 0.42 - crack * 0.4;
      ao[idx] = (isJointX || isJointY ? 0.28 : 1 - crack * 0.58) * (0.76 + 0.24 * grit);
      rough[idx] = (0.82 - grit * 0.14) * (1 - wet) + 0.14 * wet;
      metal[idx] = 0.03;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: finalizeTexture(canvas, { srgb: true, repeatX: 1, repeatY: 1 }),
    normalMap: heightToNormalTexture(height, size, 3.2, 1, 1),
    ormMap: packOrmTexture(ao, rough, metal, size, 1, 1),
  };
}

function buildMossyBarkPbr(): PbrTextureSet {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = new Float32Array(size * size);
  const ao = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);

  const nFurrow = [createTileableNoise(401, 8), createTileableNoise(402, 16), createTileableNoise(403, 32)];
  const nMoss = [createTileableNoise(404, 4), createTileableNoise(405, 8)];

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const o = idx * 4;

      const warp = fbmTileable(u, v * 0.5, nFurrow) * 0.15;
      const ridge = Math.sin((u * 26 + warp * 14) * Math.PI * 2) * 0.5 + 0.5;
      const micro = fbmTileable(u * 2.0, v * 0.8, nFurrow);
      const barkH = ridge * 0.62 + micro * 0.38;

      const mossNoise = fbmTileable(u * 1.2, v * 1.2, nMoss);
      const waterBase = Math.pow(v, 2.4);
      const moss = Math.max(0, Math.min(1, (mossNoise - 0.4 + waterBase * 0.46) * 2.4));

      let r = 52 + barkH * 44;
      let g = 42 + barkH * 34;
      let b = 32 + barkH * 24;

      r = r * (1 - moss * 0.7) + 28 * (moss * 0.7);
      g = g * (1 - moss * 0.7) + 66 * (moss * 0.7);
      b = b * (1 - moss * 0.7) + 28 * (moss * 0.7);

      const wetDark = 1 - waterBase * 0.35;
      data[o] = Math.round(r * wetDark);
      data[o + 1] = Math.round(g * wetDark);
      data[o + 2] = Math.round(b * wetDark);
      data[o + 3] = 255;

      height[idx] = barkH;
      ao[idx] = 0.45 + 0.55 * barkH;
      rough[idx] = 0.86 - waterBase * 0.44 - moss * 0.08;
      metal[idx] = 0.0;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: finalizeTexture(canvas, { srgb: true, repeatX: 2, repeatY: 3 }),
    normalMap: heightToNormalTexture(height, size, 4.8, 2, 3),
    ormMap: packOrmTexture(ao, rough, metal, size, 2, 3),
  };
}

function buildCrateWoodPbr(): PbrTextureSet {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = mulberry32(501);

  ctx.fillStyle = "#3a3528";
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 6; i++) {
    const sy = Math.floor((i * size) / 6);
    const sh = Math.ceil(size / 6);
    ctx.fillStyle = i % 2 === 0 ? "#4e4430" : "#423a29";
    ctx.fillRect(0, sy, size, sh - 3);
    for (let g = 0; g < 24; g++) {
      ctx.fillStyle = "rgba(22,18,12," + (0.08 + rand() * 0.14).toFixed(3) + ")";
      ctx.fillRect(0, sy + rand() * (sh - 4), size, 1 + rand() * 2.5);
    }
    ctx.fillStyle = "#16130d";
    ctx.fillRect(0, sy + sh - 3, size, 3);
  }

  ctx.strokeStyle = "#322c20";
  ctx.lineWidth = 34;
  ctx.strokeRect(17, 17, size - 34, size - 34);
  ctx.beginPath();
  ctx.moveTo(34, 34);
  ctx.lineTo(size - 34, size - 34);
  ctx.stroke();

  ctx.fillStyle = "#563826";
  const b = 56;
  ctx.fillRect(0, 0, b, b);
  ctx.fillRect(size - b, 0, b, b);
  ctx.fillRect(0, size - b, b, b);
  ctx.fillRect(size - b, size - b, b, b);

  ctx.save();
  ctx.fillStyle = "rgba(228, 202, 126, 0.62)";
  ctx.font = "bold 36px monospace";
  ctx.fillText("UMBRA-BIO 06", 118, 224);
  ctx.font = "bold 24px monospace";
  ctx.fillStyle = "rgba(218, 126, 58, 0.58)";
  ctx.fillText("SPECIMEN / WET", 142, 272);
  ctx.restore();

  for (let i = 0; i < 65; i++) {
    ctx.fillStyle = i % 3 === 0 ? "rgba(32,58,28,0.28)" : "rgba(24,20,14,0.3)";
    ctx.beginPath();
    ctx.arc(rand() * size, rand() * size, 6 + rand() * 28, 0, Math.PI * 2);
    ctx.fill();
  }

  const src = ctx.getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  const ao = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const lum = (src[i * 4] * 0.299 + src[i * 4 + 1] * 0.587 + src[i * 4 + 2] * 0.114) / 255;
    const x = i % size;
    const y = Math.floor(i / size);
    const inCorner = (x < b || x > size - b) && (y < b || y > size - b);
    height[i] = lum * 0.7 + (inCorner ? 0.28 : 0);
    ao[i] = 0.5 + 0.5 * lum;
    rough[i] = inCorner ? 0.44 : 0.74 - lum * 0.12;
    metal[i] = inCorner ? 0.75 : 0.04;
  }

  return {
    map: finalizeTexture(canvas, { srgb: true }),
    normalMap: heightToNormalTexture(height, size, 3.2),
    ormMap: packOrmTexture(ao, rough, metal, size),
  };
}

function buildDirtyGlassTextures(): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 512;
  const [cMap, ctxMap] = makeCanvas(size, size);
  const [cRough, ctxRough] = makeCanvas(size, size);
  const height = new Float32Array(size * size).fill(0.5);
  const rand = mulberry32(601);

  ctxMap.fillStyle = "rgba(84, 134, 128, 0.36)";
  ctxMap.fillRect(0, 0, size, size);
  ctxRough.fillStyle = "#2c2c2c";
  ctxRough.fillRect(0, 0, size, size);

  const algaeGrad = ctxMap.createLinearGradient(0, size, 0, size * 0.42);
  algaeGrad.addColorStop(0, "rgba(34, 78, 42, 0.82)");
  algaeGrad.addColorStop(0.5, "rgba(44, 84, 52, 0.34)");
  algaeGrad.addColorStop(1, "rgba(44, 84, 52, 0.0)");
  ctxMap.fillStyle = algaeGrad;
  ctxMap.fillRect(0, 0, size, size);

  const roughGrad = ctxRough.createLinearGradient(0, size, 0, size * 0.4);
  roughGrad.addColorStop(0, "#dadada");
  roughGrad.addColorStop(1, "#262626");
  ctxRough.fillStyle = roughGrad;
  ctxRough.fillRect(0, 0, size, size);

  for (let i = 0; i < 95; i++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const len = 30 + rand() * 140;
    ctxMap.strokeStyle = "rgba(176, 224, 214, " + (0.08 + rand() * 0.14).toFixed(3) + ")";
    ctxMap.lineWidth = 1 + rand() * 2;
    ctxMap.beginPath();
    ctxMap.moveTo(sx, sy);
    ctxMap.lineTo(sx + (rand() - 0.5) * 4, sy + len);
    ctxMap.stroke();

    ctxRough.strokeStyle = "#161616";
    ctxRough.lineWidth = 2;
    ctxRough.beginPath();
    ctxRough.moveTo(sx, sy);
    ctxRough.lineTo(sx, sy + len);
    ctxRough.stroke();
  }

  ctxMap.strokeStyle = "rgba(24, 34, 30, 0.88)";
  ctxMap.lineWidth = 10;
  ctxMap.strokeRect(5, 5, size - 10, size - 10);
  ctxMap.lineWidth = 5;
  ctxMap.beginPath();
  ctxMap.moveTo(size / 2, 0);
  ctxMap.lineTo(size / 2, size);
  ctxMap.moveTo(0, size / 2);
  ctxMap.lineTo(size, size / 2);
  ctxMap.stroke();

  const impactX = size * 0.34;
  const impactY = size * 0.42;
  ctxMap.strokeStyle = "rgba(225, 250, 245, 0.78)";
  ctxMap.lineWidth = 1.6;
  for (let r = 0; r < 11; r++) {
    const ang = (r / 11) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    let cx = impactX;
    let cy = impactY;
    ctxMap.beginPath();
    ctxMap.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      const step = 18 + rand() * 26;
      cx += Math.cos(ang + (rand() - 0.5) * 0.35) * step;
      cy += Math.sin(ang + (rand() - 0.5) * 0.35) * step;
      ctxMap.lineTo(cx, cy);
      const ix = Math.max(0, Math.min(size - 1, Math.round(cx)));
      const iy = Math.max(0, Math.min(size - 1, Math.round(cy)));
      height[iy * size + ix] = 0.92;
    }
    ctxMap.stroke();
  }

  return {
    map: finalizeTexture(cMap, { srgb: true, repeatX: 4, repeatY: 2 }),
    normal: heightToNormalTexture(height, size, 2.6, 4, 2),
    roughness: finalizeTexture(cRough, { srgb: false, repeatX: 4, repeatY: 2 }),
  };
}

function buildWaterNormal(seed: number, repeat: number): THREE.CanvasTexture {
  const size = 512;
  const height = new Float32Array(size * size);
  const octs = [
    createTileableNoise(seed, 4),
    createTileableNoise(seed + 1, 8),
    createTileableNoise(seed + 2, 16),
    createTileableNoise(seed + 3, 32),
  ];
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      height[y * size + x] = fbmTileable(u, v, octs);
    }
  }
  return heightToNormalTexture(height, size, 1.85, repeat, repeat);
}

function buildCypressFoliageTexture(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = mulberry32(801);
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.54;

  ctx.strokeStyle = "#2b2218";
  ctx.lineCap = "round";
  const branches: Array<{ x1: number; y1: number; x2: number; y2: number; ang: number }> = [];
  for (let b = 0; b < 9; b++) {
    const ang = -Math.PI * 0.92 + (b / 8) * Math.PI * 0.84 + (rand() - 0.5) * 0.16;
    const len = 128 + rand() * 88;
    const x2 = cx + Math.cos(ang) * len;
    const y2 = cy + Math.sin(ang) * len * 0.82;
    branches.push({ x1: cx, y1: cy, x2, y2, ang });
    ctx.lineWidth = 4 + rand() * 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 35);
    ctx.quadraticCurveTo(cx + Math.cos(ang) * len * 0.4, cy + Math.sin(ang) * len * 0.3, x2, y2);
    ctx.stroke();
  }

  const palette = ["#162f1f", "#1e3f28", "#274e2f", "#315d36", "#3d6d3c", "#4d7d44"];
  for (let layer = 0; layer < 2; layer++) {
    for (const br of branches) {
      const sprays = 18;
      for (let s = 0; s < sprays; s++) {
        const t = 0.12 + (s / sprays) * 0.92;
        const bx = br.x1 + (br.x2 - br.x1) * t + (rand() - 0.5) * 44;
        const by = br.y1 + (br.y2 - br.y1) * t + (rand() - 0.5) * 34;
        const sprayAng = br.ang + (rand() - 0.5) * 1.4;
        const sprayLen = 30 + rand() * 34;
        const colIdx = Math.min(
          palette.length - 1,
          Math.floor(layer * 2 + (1 - by / size) * 3 + rand() * 1.6),
        );
        ctx.strokeStyle = palette[colIdx];
        ctx.lineWidth = 2.3;

        const ex = bx + Math.cos(sprayAng) * sprayLen;
        const ey = by + Math.sin(sprayAng) * sprayLen;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        const needles = 10;
        for (let n = 1; n <= needles; n++) {
          const nt = n / (needles + 1);
          const nx = bx + (ex - bx) * nt;
          const ny = by + (ey - by) * nt;
          const nLen = (1 - Math.abs(nt - 0.45)) * (11 + rand() * 7);
          for (const side of [-1, 1]) {
            const na = sprayAng + side * (0.72 + rand() * 0.25);
            ctx.beginPath();
            ctx.moveTo(nx, ny);
            ctx.lineTo(nx + Math.cos(na) * nLen, ny + Math.sin(na) * nLen);
            ctx.stroke();
          }
        }
      }
    }
  }

  return finalizeTexture(canvas, { srgb: true, clamp: true });
}

function buildSpanishMossTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const [canvas, ctx] = makeCanvas(w, h);
  const rand = mulberry32(901);
  ctx.clearRect(0, 0, w, h);

  const strands = 26;
  for (let s = 0; s < strands; s++) {
    const x = 14 + (s / (strands - 1)) * (w - 28) + (rand() - 0.5) * 10;
    const maxLen = h * (0.42 + rand() * 0.54);
    const swayFreq = 0.02 + rand() * 0.025;
    const swayAmp = 4 + rand() * 8;
    const phase = rand() * Math.PI * 2;

    for (let y = 0; y < maxLen; y += 5) {
      const t = y / maxLen;
      const sx = x + Math.sin(y * swayFreq + phase) * swayAmp * (0.4 + t);
      const radius = (1 - t * 0.72) * (5.5 + rand() * 4.5);
      const shade = Math.floor(72 + (1 - t) * 44 + rand() * 18);
      const rr = Math.floor(shade * 0.74);
      const gg = Math.floor(shade * 0.96);
      const bb = Math.floor(shade * 0.68);
      const aa = (0.9 - t * 0.25).toFixed(3);
      ctx.fillStyle = "rgba(" + rr + "," + gg + "," + bb + "," + aa + ")";
      ctx.beginPath();
      ctx.ellipse(sx, y, radius * 0.65, radius * 1.25, (rand() - 0.5) * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return finalizeTexture(canvas, { srgb: true, clamp: true });
}

function buildFernFrondTextures(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const w = 256;
  const h = 512;
  const [cMap, ctxMap] = makeCanvas(w, h);
  const [cEm, ctxEm] = makeCanvas(w, h);
  const rand = mulberry32(1001);
  ctxMap.clearRect(0, 0, w, h);
  ctxEm.fillStyle = "#000000";
  ctxEm.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  ctxMap.strokeStyle = "#1d4a36";
  ctxMap.lineWidth = 6;
  ctxMap.beginPath();
  ctxMap.moveTo(cx, h - 8);
  ctxMap.quadraticCurveTo(cx + 8, h * 0.48, cx, 18);
  ctxMap.stroke();

  ctxEm.strokeStyle = "#3ef2d6";
  ctxEm.lineWidth = 3.5;
  ctxEm.beginPath();
  ctxEm.moveTo(cx, h - 18);
  ctxEm.quadraticCurveTo(cx + 8, h * 0.48, cx, 24);
  ctxEm.stroke();

  const pairs = 22;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    const py = h - 32 - t * (h - 56);
    const stemX = cx + Math.sin(t * Math.PI) * 5;
    const envelope = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const leafLen = Math.max(12, envelope * 112 + (rand() - 0.5) * 6);
    const leafW = Math.max(5, envelope * 15);

    for (const side of [-1, 1]) {
      const ang = side * (1.12 - t * 0.42);
      const ex = stemX + Math.sin(ang) * leafLen;
      const ey = py - Math.cos(ang) * leafLen * 0.55;

      const grad = ctxMap.createLinearGradient(stemX, py, ex, ey);
      grad.addColorStop(0, "#153d2e");
      grad.addColorStop(0.55, "#23694e");
      grad.addColorStop(1, "#44b392");
      ctxMap.fillStyle = grad;
      ctxMap.beginPath();
      ctxMap.moveTo(stemX, py);
      ctxMap.quadraticCurveTo((stemX + ex) * 0.5, (py + ey) * 0.5 - leafW, ex, ey);
      ctxMap.quadraticCurveTo((stemX + ex) * 0.5, (py + ey) * 0.5 + leafW * 0.65, stemX, py + 4);
      ctxMap.closePath();
      ctxMap.fill();

      const eFill = ctxEm.createLinearGradient(stemX, py, ex, ey);
      eFill.addColorStop(0, "rgba(18, 92, 68, 0.42)");
      eFill.addColorStop(0.6, "rgba(32, 148, 114, 0.34)");
      eFill.addColorStop(1, "rgba(76, 245, 212, 0.68)");
      ctxEm.fillStyle = eFill;
      ctxEm.beginPath();
      ctxEm.moveTo(stemX, py);
      ctxEm.quadraticCurveTo((stemX + ex) * 0.5, (py + ey) * 0.5 - leafW, ex, ey);
      ctxEm.quadraticCurveTo((stemX + ex) * 0.5, (py + ey) * 0.5 + leafW * 0.65, stemX, py + 4);
      ctxEm.closePath();
      ctxEm.fill();
    }
  }

  return {
    map: finalizeTexture(cMap, { srgb: true, clamp: true }),
    emissive: finalizeTexture(cEm, { srgb: true, clamp: true }),
  };
}

function buildTatteredBannerTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const [canvas, ctx] = makeCanvas(w, h);
  const rand = mulberry32(1101);
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = "#946f26";
  ctx.beginPath();
  ctx.moveTo(8, 8);
  ctx.lineTo(w - 8, 8);
  ctx.lineTo(w - 14, h - 26);
  for (let x = w - 24; x >= 14; x -= 26) {
    ctx.lineTo(x, h - 10 - rand() * 44);
  }
  ctx.closePath();
  ctx.fill();

  ctx.save();
  ctx.clip();
  ctx.fillStyle = "#1c1a16";
  for (let x = -64; x < w + 64; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 8);
    ctx.lineTo(x + 22, 8);
    ctx.lineTo(x + 4, 48);
    ctx.lineTo(x - 18, 48);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = "#171410";
  ctx.font = "bold 44px monospace";
  ctx.fillText("BIO-CONTAINMENT", 56, 114);
  ctx.font = "bold 30px monospace";
  ctx.fillStyle = "#5a1614";
  ctx.fillText("MIRELIGHT // SECTOR 06", 58, 162);

  for (let i = 0; i < 45; i++) {
    ctx.fillStyle = i % 4 === 0 ? "rgba(88, 16, 14, 0.45)" : "rgba(22, 24, 18, 0.34)";
    ctx.beginPath();
    ctx.arc(rand() * w, rand() * h, 8 + rand() * 34, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  return finalizeTexture(canvas, { srgb: true, clamp: true });
}

function buildBloodMudDecalTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = mulberry32(1201);
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 18; i++) {
    const x = 40 + rand() * 176;
    const y = 40 + rand() * 176;
    const rx = 14 + rand() * 44;
    const ry = 8 + rand() * 22;
    const g = ctx.createRadialGradient(x, y, 2, x, y, rx);
    g.addColorStop(0, "rgba(82, 12, 12, 0.8)");
    g.addColorStop(0.65, "rgba(48, 8, 8, 0.45)");
    g.addColorStop(1, "rgba(32, 6, 6, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  return finalizeTexture(canvas, { srgb: true, clamp: true });
}

function buildAlgaeScumTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = mulberry32(1301);
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 55; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 92;
    const x = 128 + Math.cos(a) * r;
    const y = 128 + Math.sin(a) * r;
    const rad = 8 + rand() * 24;
    const g = ctx.createRadialGradient(x, y, 1, x, y, rad);
    g.addColorStop(0, "rgba(46, 92, 44, 0.68)");
    g.addColorStop(0.6, "rgba(32, 66, 34, 0.34)");
    g.addColorStop(1, "rgba(24, 48, 28, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  return finalizeTexture(canvas, { srgb: true, clamp: true });
}

function buildContactAoStripTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(64, 64);
  const g = ctx.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, "rgba(0, 0, 0, 0.72)");
  g.addColorStop(0.35, "rgba(0, 0, 0, 0.34)");
  g.addColorStop(1, "rgba(0, 0, 0, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return finalizeTexture(canvas, { srgb: false, clamp: true });
}

function buildSporeFogShaftTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  const rand = mulberry32(1401);
  ctx.clearRect(0, 0, 256, 256);

  const g = ctx.createRadialGradient(128, 148, 10, 128, 128, 122);
  g.addColorStop(0, "rgba(116, 245, 206, 0.54)");
  g.addColorStop(0.38, "rgba(74, 214, 168, 0.26)");
  g.addColorStop(0.72, "rgba(42, 146, 118, 0.09)");
  g.addColorStop(1, "rgba(20, 88, 72, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 14; i++) {
    const x = 60 + rand() * 136;
    const y = 45 + rand() * 160;
    const r = 24 + rand() * 44;
    const wg = ctx.createRadialGradient(x, y, 2, x, y, r);
    wg.addColorStop(0, "rgba(185, 255, 224, 0.22)");
    wg.addColorStop(1, "rgba(80, 220, 180, 0)");
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return finalizeTexture(canvas, { srgb: true, clamp: true });
}

function buildRadialGlowTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, inner);
  g.addColorStop(0.32, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return finalizeTexture(canvas, { srgb: true, clamp: true });
}

export function createMirelightTextures(): MirelightTextureLibrary {
  const boardwalkPlanks = buildBoardwalkPlanksPbr();
  const corrugatedSteel = buildCorrugatedSteelPbr();
  const domeConcrete = buildDomeConcretePbr();
  const mossyBark = buildMossyBarkPbr();
  const crateWood = buildCrateWoodPbr();
  const glass = buildDirtyGlassTextures();
  const waterNormalA = buildWaterNormal(701, 7);
  const waterNormalB = buildWaterNormal(721, 26);
  const cypressFoliage = buildCypressFoliageTexture();
  const spanishMoss = buildSpanishMossTexture();
  const fern = buildFernFrondTextures();
  const tatteredBanner = buildTatteredBannerTexture();
  const bloodMudDecal = buildBloodMudDecalTexture();
  const algaeScum = buildAlgaeScumTexture();
  const contactAoStrip = buildContactAoStripTexture();
  const sporeFogShaft = buildSporeFogShaftTexture();
  const lanternHalo = buildRadialGlowTexture(
    "rgba(255, 224, 152, 0.92)",
    "rgba(255, 154, 52, 0.36)",
    "rgba(255, 120, 24, 0.0)",
  );
  const fireflySprite = buildRadialGlowTexture(
    "rgba(220, 255, 232, 0.98)",
    "rgba(96, 246, 206, 0.42)",
    "rgba(40, 200, 160, 0.0)",
  );

  const all: THREE.Texture[] = [
    boardwalkPlanks.map, boardwalkPlanks.normalMap, boardwalkPlanks.ormMap,
    corrugatedSteel.map, corrugatedSteel.normalMap, corrugatedSteel.ormMap,
    domeConcrete.map, domeConcrete.normalMap, domeConcrete.ormMap,
    mossyBark.map, mossyBark.normalMap, mossyBark.ormMap,
    crateWood.map, crateWood.normalMap, crateWood.ormMap,
    glass.map, glass.normal, glass.roughness,
    waterNormalA, waterNormalB,
    cypressFoliage, spanishMoss, fern.map, fern.emissive,
    tatteredBanner, bloodMudDecal, algaeScum, contactAoStrip,
    sporeFogShaft, lanternHalo, fireflySprite,
  ];

  return {
    boardwalkPlanks,
    corrugatedSteel,
    domeConcrete,
    mossyBark,
    crateWood,
    dirtyGlassMap: glass.map,
    dirtyGlassNormal: glass.normal,
    dirtyGlassRoughness: glass.roughness,
    waterNormalA,
    waterNormalB,
    cypressFoliage,
    spanishMoss,
    fernFrondMap: fern.map,
    fernFrondEmissive: fern.emissive,
    tatteredBanner,
    bloodMudDecal,
    algaeScum,
    contactAoStrip,
    sporeFogShaft,
    lanternHalo,
    fireflySprite,
    dispose: () => {
      for (const t of all) t.dispose();
    },
  };
}
