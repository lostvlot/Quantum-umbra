// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — The Forge 3D Visuals & Animated PBR Camos
 *
 * Three.js 0.188.0 procedural industrial Forge station + 4-tier animated etched-energy
 * weapon camo materials.
 *
 * Strict Mobile WebGL2 Budget:
 *   - Station draw calls: <= 12 (10 station meshes, 11 with built-in showcase weapon)
 *   - Station triangles:  <= 6,000
 *   - Dynamic PointLights: 0 (uses emissive PBR + custom GLSL plasma & progress shaders)
 *
 * Safe in headless Node (Vitest): gracefully falls back to DataTexture when document
 * is unavailable, and generates rich 512x512 CanvasTextures in browser / headless Chrome.
 */

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  FORGE_TIER_META,
  clampForgeTier,
  type ForgeTier,
  type ForgeVisualSnapshot,
} from "./forgeSystem";

// ---------------------------------------------------------------------------
// Deterministic PRNG & Geometry Helpers
// ---------------------------------------------------------------------------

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

function normalizeGeo(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  raw.dispose();
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  if (!g.getAttribute("uv")) {
    const count = g.getAttribute("position").count;
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  // Keep only position, normal, uv so mergeGeometries never mismatches attributes
  for (const key of Object.keys(g.attributes)) {
    if (key !== "position" && key !== "normal" && key !== "uv") {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function transformGeo(
  geo: THREE.BufferGeometry,
  px = 0,
  py = 0,
  pz = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
  geo.applyMatrix4(m);
  return normalizeGeo(geo);
}

function mergeNormalized(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error("forgeVisuals: failed to merge geometries");
  }
  merged.computeBoundingSphere();
  return merged;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function makeFallbackTexture(r: number, g: number, b: number): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a Sobel tangent-space normal map from a grayscale height canvas.
 */
function heightCanvasToNormalTexture(
  heightCanvas: HTMLCanvasElement,
  strength = 2.4,
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext("2d")!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const outCtx = out.getContext("2d")!;
  const img = outCtx.createImageData(w, h);
  const dst = img.data;

  const sample = (x: number, y: number): number => {
    const cx = ((x % w) + w) % w;
    const cy = ((y % h) + h) % h;
    return src[(cy * w + cx) * 4]! / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(out);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Procedural Industrial Textures for The Forge Station
// ---------------------------------------------------------------------------

interface ForgeTexturePack {
  castIronMap: THREE.Texture;
  castIronNormal: THREE.Texture;
  castIronRough: THREE.Texture;
  brassMap: THREE.Texture;
  brassRough: THREE.Texture;
  decalMap: THREE.Texture;
  textures: THREE.Texture[];
}

function createForgeStationTextures(): ForgeTexturePack {
  const textures: THREE.Texture[] = [];
  const size = 512;
  const rand = mulberry32(45091);

  const ironCanvas = makeCanvas(size, size);
  const ironHeight = makeCanvas(size, size);
  const ironRoughCanvas = makeCanvas(size, size);
  const brassCanvas = makeCanvas(size, size);
  const brassRoughCanvas = makeCanvas(size, size);
  const decalCanvas = makeCanvas(512, 256);

  if (!ironCanvas || !ironHeight || !ironRoughCanvas || !brassCanvas || !brassRoughCanvas || !decalCanvas) {
    const f1 = makeFallbackTexture(42, 46, 52);
    const f2 = makeFallbackTexture(128, 128, 255);
    const f3 = makeFallbackTexture(160, 160, 160);
    const f4 = makeFallbackTexture(184, 146, 86);
    const f5 = makeFallbackTexture(80, 80, 80);
    const f6 = makeFallbackTexture(220, 175, 40);
    textures.push(f1, f2, f3, f4, f5, f6);
    return {
      castIronMap: f1,
      castIronNormal: f2,
      castIronRough: f3,
      brassMap: f4,
      brassRough: f5,
      decalMap: f6,
      textures,
    };
  }

  // 1. Cast-iron industrial chassis texture (pitted dark iron + rust + rivets)
  const ictx = ironCanvas.getContext("2d")!;
  const hctx = ironHeight.getContext("2d")!;
  const rctx = ironRoughCanvas.getContext("2d")!;

  ictx.fillStyle = "#242a30";
  ictx.fillRect(0, 0, size, size);
  hctx.fillStyle = "#808080";
  hctx.fillRect(0, 0, size, size);
  rctx.fillStyle = "#b8b8b8";
  rctx.fillRect(0, 0, size, size);

  // Subtle pitted foundry grain
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 0.8 + rand() * 2.8;
    const dark = rand() > 0.45;
    ictx.fillStyle = dark ? "rgba(12,15,18,0.28)" : "rgba(74,84,96,0.18)";
    ictx.fillRect(x, y, rad, rad);
    hctx.fillStyle = dark ? "rgba(40,40,40,0.35)" : "rgba(210,210,210,0.22)";
    hctx.fillRect(x, y, rad, rad);
  }

  // Welded panel seams + corner rivets
  ictx.strokeStyle = "rgba(8,10,12,0.75)";
  ictx.lineWidth = 3;
  hctx.strokeStyle = "#222222";
  hctx.lineWidth = 4;
  for (const pos of [128, 256, 384]) {
    ictx.beginPath();
    ictx.moveTo(0, pos);
    ictx.lineTo(size, pos);
    ictx.stroke();
    hctx.beginPath();
    hctx.moveTo(0, pos);
    hctx.lineTo(size, pos);
    hctx.stroke();
  }
  for (let y = 16; y < size; y += 128) {
    for (let x = 24; x < size; x += 64) {
      ictx.fillStyle = "#48525d";
      ictx.beginPath();
      ictx.arc(x, y, 4.2, 0, Math.PI * 2);
      ictx.fill();
      hctx.fillStyle = "#f0f0f0";
      hctx.beginPath();
      hctx.arc(x, y, 4.2, 0, Math.PI * 2);
      hctx.fill();
    }
  }

  // Rust & oil streaks
  for (let i = 0; i < 42; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 6 + rand() * 24;
    const h = 18 + rand() * 80;
    const grad = ictx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, "rgba(118,52,22,0.34)");
    grad.addColorStop(1, "rgba(118,52,22,0.0)");
    ictx.fillStyle = grad;
    ictx.fillRect(x, y, w, h);
    rctx.fillStyle = "rgba(235,235,235,0.45)";
    rctx.fillRect(x, y, w, h * 0.7);
  }

  // 2. Machined brass & steel trim
  const bctx = brassCanvas.getContext("2d")!;
  const brctx = brassRoughCanvas.getContext("2d")!;
  bctx.fillStyle = "#a68046";
  bctx.fillRect(0, 0, size, size);
  brctx.fillStyle = "#525252";
  brctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 1400; i++) {
    const y = rand() * size;
    const alpha = 0.06 + rand() * 0.14;
    bctx.fillStyle = rand() > 0.5 ? `rgba(235,204,132,${alpha})` : `rgba(66,46,20,${alpha})`;
    bctx.fillRect(0, y, size, 1 + rand() * 1.5);
    brctx.fillStyle = rand() > 0.5 ? "rgba(110,110,110,0.18)" : "rgba(42,42,42,0.18)";
    brctx.fillRect(0, y, size, 1.5);
  }

  // 3. Hazard stripes + industrial nameplate decal
  const dctx = decalCanvas.getContext("2d")!;
  dctx.fillStyle = "#181c20";
  dctx.fillRect(0, 0, 512, 256);

  // Top half: nameplate ("THE FORGE // UMBRA-WORKS")
  dctx.fillStyle = "#1f252b";
  dctx.fillRect(8, 8, 496, 112);
  dctx.strokeStyle = "#d99838";
  dctx.lineWidth = 4;
  dctx.strokeRect(12, 12, 488, 104);
  dctx.fillStyle = "#f2b84b";
  dctx.font = "900 48px monospace";
  dctx.textAlign = "center";
  dctx.textBaseline = "middle";
  dctx.fillText("THE FORGE", 256, 54);
  dctx.fillStyle = "#9cb4c8";
  dctx.font = "700 18px monospace";
  dctx.fillText("UMBRA-WORKS // MK-III CRUCIBLE", 256, 94);

  // Bottom half: chipped yellow/black hazard chevrons
  dctx.save();
  dctx.beginPath();
  dctx.rect(0, 132, 512, 124);
  dctx.clip();
  dctx.fillStyle = "#e0a21c";
  dctx.fillRect(0, 132, 512, 124);
  dctx.fillStyle = "#17191c";
  for (let x = -128; x < 640; x += 48) {
    dctx.beginPath();
    dctx.moveTo(x, 256);
    dctx.lineTo(x + 24, 256);
    dctx.lineTo(x + 88, 132);
    dctx.lineTo(x + 64, 132);
    dctx.closePath();
    dctx.fill();
  }
  // Scratches & soot wear over hazard stripes
  for (let i = 0; i < 320; i++) {
    dctx.fillStyle = rand() > 0.35 ? "rgba(24,26,28,0.55)" : "rgba(180,175,160,0.35)";
    dctx.fillRect(rand() * 512, 132 + rand() * 124, 2 + rand() * 10, 1 + rand() * 4);
  }
  dctx.restore();

  const castIronMap = new THREE.CanvasTexture(ironCanvas);
  castIronMap.colorSpace = THREE.SRGBColorSpace;
  castIronMap.wrapS = castIronMap.wrapT = THREE.RepeatWrapping;
  castIronMap.repeat.set(2, 2);

  const castIronNormal = heightCanvasToNormalTexture(ironHeight, 2.2);
  castIronNormal.repeat.set(2, 2);

  const castIronRough = new THREE.CanvasTexture(ironRoughCanvas);
  castIronRough.wrapS = castIronRough.wrapT = THREE.RepeatWrapping;
  castIronRough.repeat.set(2, 2);

  const brassMap = new THREE.CanvasTexture(brassCanvas);
  brassMap.colorSpace = THREE.SRGBColorSpace;
  brassMap.wrapS = brassMap.wrapT = THREE.RepeatWrapping;

  const brassRough = new THREE.CanvasTexture(brassRoughCanvas);
  brassRough.wrapS = brassRough.wrapT = THREE.RepeatWrapping;

  const decalMap = new THREE.CanvasTexture(decalCanvas);
  decalMap.colorSpace = THREE.SRGBColorSpace;

  textures.push(castIronMap, castIronNormal, castIronRough, brassMap, brassRough, decalMap);
  return { castIronMap, castIronNormal, castIronRough, brassMap, brassRough, decalMap, textures };
}

// ---------------------------------------------------------------------------
// Custom GLSL Shaders (Molten Plasma Core + Animated Progress Ring)
// ---------------------------------------------------------------------------

function createPlasmaCoreMaterial(initialColor: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.9 },
      uColorA: { value: new THREE.Color(initialColor) },
      uColorB: { value: new THREE.Color(0xfff1c4) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.05 + vec2(1.7, 9.2);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float angle = atan(p.y, p.x);

        float n1 = fbm(vec2(angle * 2.2 + uTime * 1.1, r * 4.5 - uTime * 1.8));
        float n2 = fbm(p * 3.8 + vec2(uTime * 0.9, -uTime * 1.3));
        float arc = smoothstep(0.68, 0.92, sin(angle * 6.0 + n1 * 7.0 - uTime * 4.5) * 0.5 + 0.5);
        float core = exp(-r * r * 2.6);

        float energy = clamp((core * 0.85 + n1 * 0.55 + n2 * 0.35 + arc * 0.45) * uIntensity, 0.0, 2.2);
        vec3 col = mix(uColorA * 0.35, uColorA * 1.35, smoothstep(0.15, 0.85, energy));
        col = mix(col, uColorB * 1.6, smoothstep(0.95, 1.75, energy));

        // Subtle industrial viewport grill vignette
        float vig = smoothstep(1.05, 0.72, r);
        col *= vig;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function createProgressRingMaterial(initialColor: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0.75 },
      uWarning: { value: 0 },
      uColor: { value: new THREE.Color(initialColor) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uProgress;
      uniform float uWarning;
      uniform vec3 uColor;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float ring = smoothstep(0.62, 0.66, r) * (1.0 - smoothstep(0.94, 0.98, r));
        if (ring < 0.01) discard;

        float angle = fract((atan(p.x, p.y) / 6.2831853) + 1.0);
        float ticks = step(0.12, fract(angle * 24.0));
        float fill = step(angle, clamp(uProgress, 0.02, 1.0));
        float pulse = 0.82 + 0.18 * sin(uTime * (uWarning > 0.5 ? 16.0 : 4.0));

        vec3 baseCol = mix(vec3(0.08, 0.11, 0.14), uColor * 1.65 * pulse, fill);
        if (uWarning > 0.5) {
          baseCol = mix(baseCol, vec3(1.0, 0.25, 0.18) * 1.8, 0.45 * (0.5 + 0.5 * sin(uTime * 18.0)));
        }
        float alpha = ring * mix(0.32, 0.96, fill) * mix(0.55, 1.0, ticks);
        gl_FragColor = vec4(baseCol, alpha);
      }
    `,
  });
}

// ---------------------------------------------------------------------------
// Procedural Animated PBR Etched-Energy Weapon Camo Materials (Tier 0..3)
// ---------------------------------------------------------------------------

export interface ForgeCamoHandle {
  readonly tier: ForgeTier;
  readonly material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
  update: (elapsedSec: number) => void;
  dispose: () => void;
}

/**
 * Builds a procedural PBR animated etched-energy weapon camo material:
 *  - Tier 0: Stock parkerized brushed gunmetal
 *  - Tier 1: Molten Amber-Cobalt (cobalt-anodized titanium + glowing amber hex-circuit etch)
 *  - Tier 2: Crimson-Gold Arc (brushed obsidian-crimson Damascus + pulsing gold/crimson arcs)
 *  - Tier 3: Void Violet-Cyan Iridescent Nebula (MeshPhysicalMaterial w/ iridescence + scrolling nebula)
 */
export function createForgeCamoMaterial(tierInput: number): ForgeCamoHandle {
  const tier = clampForgeTier(tierInput);
  const size = 512;
  const rand = mulberry32(1013 + tier * 7919);

  const albedoCanvas = makeCanvas(size, size);
  const heightCanvas = makeCanvas(size, size);
  const roughCanvas = makeCanvas(size, size);
  const emissiveCanvas = makeCanvas(size, size);

  const disposables: THREE.Texture[] = [];

  if (!albedoCanvas || !heightCanvas || !roughCanvas || !emissiveCanvas) {
    const meta = FORGE_TIER_META[tier];
    const mat =
      tier === 3
        ? new THREE.MeshPhysicalMaterial({
            color: 0x160c28,
            metalness: 0.85,
            roughness: 0.22,
            iridescence: 0.92,
            iridescenceIOR: 1.55,
            clearcoat: 0.85,
            clearcoatRoughness: 0.14,
            emissive: new THREE.Color(meta.accentColor),
            emissiveIntensity: 0.95,
          })
        : new THREE.MeshStandardMaterial({
            color: tier === 0 ? 0x353c45 : tier === 1 ? 0x162b4a : 0x2d0b16,
            metalness: tier === 0 ? 0.82 : 0.88,
            roughness: tier === 0 ? 0.44 : 0.28,
            emissive: new THREE.Color(tier === 0 ? 0x000000 : meta.accentColor),
            emissiveIntensity: tier === 0 ? 0 : 0.85,
          });
    return {
      tier,
      material: mat,
      update: (elapsedSec: number) => {
        if (tier > 0) {
          mat.emissiveIntensity = 0.78 + 0.22 * Math.sin(elapsedSec * (2.5 + tier));
        }
      },
      dispose: () => mat.dispose(),
    };
  }

  const actx = albedoCanvas.getContext("2d")!;
  const hctx = heightCanvas.getContext("2d")!;
  const rctx = roughCanvas.getContext("2d")!;
  const ectx = emissiveCanvas.getContext("2d")!;

  // Base fill
  hctx.fillStyle = "#888888";
  hctx.fillRect(0, 0, size, size);
  ectx.fillStyle = "#000000";
  ectx.fillRect(0, 0, size, size);

  if (tier === 0) {
    // Stock parkerized brushed gunmetal
    actx.fillStyle = "#363e47";
    actx.fillRect(0, 0, size, size);
    rctx.fillStyle = "#7a7a7a";
    rctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2400; i++) {
      const y = rand() * size;
      const bright = rand() > 0.5;
      actx.fillStyle = bright ? "rgba(115,126,138,0.12)" : "rgba(18,22,26,0.16)";
      actx.fillRect(0, y, size, 1 + rand() * 1.4);
      hctx.fillStyle = bright ? "rgba(175,175,175,0.16)" : "rgba(75,75,75,0.18)";
      hctx.fillRect(0, y, size, 1.2);
    }
    // Subtle machined panel lines
    actx.strokeStyle = "rgba(16,18,22,0.55)";
    actx.lineWidth = 2;
    hctx.strokeStyle = "#2b2b2b";
    hctx.lineWidth = 3;
    for (const p of [128, 384]) {
      actx.beginPath();
      actx.moveTo(0, p);
      actx.lineTo(size, p);
      actx.stroke();
      hctx.beginPath();
      hctx.moveTo(0, p);
      hctx.lineTo(size, p);
      hctx.stroke();
    }
  } else if (tier === 1) {
    // Tier 1: Molten Amber-Cobalt — deep cobalt anodized titanium + glowing amber hex-circuit etch
    const bg = actx.createLinearGradient(0, 0, size, size);
    bg.addColorStop(0, "#10213b");
    bg.addColorStop(0.5, "#1a355c");
    bg.addColorStop(1, "#0e1d33");
    actx.fillStyle = bg;
    actx.fillRect(0, 0, size, size);
    rctx.fillStyle = "#525252";
    rctx.fillRect(0, 0, size, size);

    // Metallic brush grain
    for (let i = 0; i < 1600; i++) {
      const y = rand() * size;
      actx.fillStyle = rand() > 0.5 ? "rgba(85,145,215,0.1)" : "rgba(8,14,24,0.14)";
      actx.fillRect(0, y, size, 1.3);
    }

    // Etched hex-circuit grooves filled with molten amber
    const hexR = 32;
    const dx = hexR * 1.5;
    const dy = hexR * Math.sqrt(3);
    for (let row = -1; row < size / dy + 2; row++) {
      for (let col = -1; col < size / dx + 2; col++) {
        const cx = col * dx;
        const cy = row * dy + (col % 2 === 0 ? 0 : dy * 0.5);
        const hot = rand() > 0.32;

        const drawHex = (ctx: CanvasRenderingContext2D) => {
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (Math.PI / 3) * k;
            const px = cx + Math.cos(a) * (hexR - 3);
            const py = cy + Math.sin(a) * (hexR - 3);
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
        };

        hctx.strokeStyle = "#181818";
        hctx.lineWidth = 4.5;
        drawHex(hctx);

        rctx.strokeStyle = "#262626";
        rctx.lineWidth = 4;
        drawHex(rctx);

        actx.strokeStyle = hot ? "#ff9d28" : "#2e5c94";
        actx.lineWidth = hot ? 2.6 : 1.6;
        drawHex(actx);

        if (hot) {
          ectx.strokeStyle = "#ff8c1a";
          ectx.lineWidth = 4.2;
          drawHex(ectx);
          ectx.strokeStyle = "#ffe29a";
          ectx.lineWidth = 1.4;
          drawHex(ectx);
        }
      }
    }
  } else if (tier === 2) {
    // Tier 2: Crimson-Gold Arc — obsidian-crimson Damascus + pulsing gold/crimson energy veins
    actx.fillStyle = "#1b0810";
    actx.fillRect(0, 0, size, size);
    rctx.fillStyle = "#484848";
    rctx.fillRect(0, 0, size, size);

    // Damascus wave folds
    for (let y = 0; y < size; y += 6) {
      actx.beginPath();
      hctx.beginPath();
      for (let x = 0; x <= size; x += 16) {
        const wy = y + Math.sin(x * 0.025 + y * 0.04) * 9 + Math.cos(x * 0.05 - y * 0.02) * 5;
        if (x === 0) {
          actx.moveTo(x, wy);
          hctx.moveTo(x, wy);
        } else {
          actx.lineTo(x, wy);
          hctx.lineTo(x, wy);
        }
      }
      actx.strokeStyle = y % 12 === 0 ? "rgba(124,22,44,0.45)" : "rgba(42,10,20,0.55)";
      actx.lineWidth = 2.6;
      actx.stroke();
      hctx.strokeStyle = y % 12 === 0 ? "rgba(215,215,215,0.28)" : "rgba(65,65,65,0.35)";
      hctx.lineWidth = 2.2;
      hctx.stroke();
    }

    // Forked crimson-gold lightning veins
    for (let i = 0; i < 22; i++) {
      let x = rand() * size;
      let y = rand() * size;
      const steps = 10 + Math.floor(rand() * 14);
      const isGold = rand() > 0.45;
      const pts: [number, number][] = [[x, y]];
      for (let s = 0; s < steps; s++) {
        x += (rand() - 0.35) * 44;
        y += (rand() - 0.5) * 34;
        pts.push([x, y]);
      }

      const strokePts = (ctx: CanvasRenderingContext2D, color: string, width: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        for (let idx = 0; idx < pts.length; idx++) {
          const [px, py] = pts[idx]!;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      };

      strokePts(hctx, "#101010", 5);
      strokePts(actx, isGold ? "#ffcf48" : "#ff2c54", 2.8);
      strokePts(ectx, isGold ? "#ffaa22" : "#ff1f4a", 5.2);
      strokePts(ectx, "#fff1c2", 1.5);
    }
  } else {
    // Tier 3: Void Violet-Cyan Iridescent Nebula
    const bg = actx.createRadialGradient(256, 256, 20, 256, 256, 360);
    bg.addColorStop(0, "#1c0f38");
    bg.addColorStop(0.55, "#0d0920");
    bg.addColorStop(1, "#071a26");
    actx.fillStyle = bg;
    actx.fillRect(0, 0, size, size);
    rctx.fillStyle = "#303030";
    rctx.fillRect(0, 0, size, size);

    // Swirling nebula clouds (violet -> magenta -> cyan)
    for (let i = 0; i < 48; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rad = 36 + rand() * 96;
      const cyan = rand() > 0.52;
      const g1 = actx.createRadialGradient(cx, cy, 4, cx, cy, rad);
      g1.addColorStop(0, cyan ? "rgba(36,240,255,0.42)" : "rgba(164,78,255,0.45)");
      g1.addColorStop(1, "rgba(0,0,0,0)");
      actx.fillStyle = g1;
      actx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);

      const g2 = ectx.createRadialGradient(cx, cy, 2, cx, cy, rad * 0.85);
      g2.addColorStop(0, cyan ? "rgba(36,240,255,0.55)" : "rgba(176,82,255,0.6)");
      g2.addColorStop(1, "rgba(0,0,0,0)");
      ectx.fillStyle = g2;
      ectx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }

    // Etched quantum lattice + starfield glints
    for (let i = 0; i < 16; i++) {
      const y = i * 32;
      hctx.strokeStyle = "#202020";
      hctx.lineWidth = 2.5;
      hctx.beginPath();
      hctx.moveTo(0, y);
      hctx.lineTo(size, y + 48);
      hctx.stroke();

      ectx.strokeStyle = i % 2 === 0 ? "rgba(36,240,255,0.72)" : "rgba(182,92,255,0.72)";
      ectx.lineWidth = 1.6;
      ectx.beginPath();
      ectx.moveTo(0, y);
      ectx.lineTo(size, y + 48);
      ectx.stroke();
    }
    for (let i = 0; i < 180; i++) {
      const sx = rand() * size;
      const sy = rand() * size;
      const sr = 0.8 + rand() * 2.2;
      ectx.fillStyle = rand() > 0.4 ? "#e6ffff" : "#e8c8ff";
      ectx.beginPath();
      ectx.arc(sx, sy, sr, 0, Math.PI * 2);
      ectx.fill();
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;

  const normalMap = heightCanvasToNormalTexture(heightCanvas, tier === 0 ? 1.4 : 2.6);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;

  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = emissiveMap.wrapT = THREE.RepeatWrapping;

  disposables.push(map, normalMap, roughnessMap, emissiveMap);

  const material =
    tier === 3
      ? new THREE.MeshPhysicalMaterial({
          map,
          normalMap,
          normalScale: new THREE.Vector2(0.85, 0.85),
          roughnessMap,
          roughness: 0.28,
          metalness: 0.84,
          iridescence: 0.92,
          iridescenceIOR: 1.55,
          iridescenceThicknessRange: [180, 520],
          clearcoat: 0.85,
          clearcoatRoughness: 0.14,
          emissive: new THREE.Color(0xffffff),
          emissiveMap,
          emissiveIntensity: 1.25,
        })
      : new THREE.MeshStandardMaterial({
          map,
          normalMap,
          normalScale: new THREE.Vector2(tier === 0 ? 0.55 : 0.9, tier === 0 ? 0.55 : 0.9),
          roughnessMap,
          roughness: tier === 0 ? 0.52 : 0.34,
          metalness: tier === 0 ? 0.82 : 0.88,
          emissive: new THREE.Color(tier === 0 ? 0x000000 : 0xffffff),
          emissiveMap: tier === 0 ? null : emissiveMap,
          emissiveIntensity: tier === 0 ? 0 : tier === 1 ? 1.15 : 1.3,
        });

  return {
    tier,
    material,
    update: (elapsedSec: number) => {
      if (tier === 0) return;
      if (tier === 1) {
        emissiveMap.offset.set(elapsedSec * 0.04, -elapsedSec * 0.03);
        material.emissiveIntensity = 1.05 + 0.28 * Math.sin(elapsedSec * 3.4);
      } else if (tier === 2) {
        emissiveMap.offset.set(-elapsedSec * 0.08, elapsedSec * 0.05);
        material.emissiveIntensity = 1.15 + 0.38 * Math.pow(0.5 + 0.5 * Math.sin(elapsedSec * 6.5), 2);
      } else {
        emissiveMap.offset.set(elapsedSec * 0.055, elapsedSec * 0.035);
        map.offset.set(elapsedSec * 0.02, elapsedSec * 0.015);
        material.emissiveIntensity = 1.15 + 0.3 * Math.sin(elapsedSec * 2.8);
      }
    },
    dispose: () => {
      material.dispose();
      for (const t of disposables) t.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Built-in Detailed Rifle Receiver Silhouette (1 draw call) for Showcase/Eject
// ---------------------------------------------------------------------------

export function createForgeShowcaseRifleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    // Upper & lower receiver body
    transformGeo(new THREE.BoxGeometry(0.11, 0.14, 0.44), 0, 0.02, 0),
    // Top Picatinny rail
    transformGeo(new THREE.BoxGeometry(0.055, 0.028, 0.48), 0, 0.1, -0.02),
    // Shrouded handguard
    transformGeo(new THREE.BoxGeometry(0.092, 0.098, 0.34), 0, 0.025, -0.34),
    // Heavy barrel + muzzle brake
    transformGeo(new THREE.CylinderGeometry(0.02, 0.022, 0.3, 10), 0, 0.035, -0.58, Math.PI / 2, 0, 0),
    transformGeo(new THREE.BoxGeometry(0.052, 0.052, 0.085), 0, 0.035, -0.74),
    // Angled curved magazine
    transformGeo(new THREE.BoxGeometry(0.055, 0.22, 0.09), 0, -0.13, -0.08, 0.22, 0, 0),
    // Pistol grip
    transformGeo(new THREE.BoxGeometry(0.052, 0.17, 0.075), 0, -0.11, 0.14, -0.28, 0, 0),
    // Tactical stock + cheek riser
    transformGeo(new THREE.BoxGeometry(0.07, 0.11, 0.28), 0, 0.01, 0.34),
    transformGeo(new THREE.BoxGeometry(0.078, 0.16, 0.045), 0, -0.01, 0.48),
    // Reflex optic housing
    transformGeo(new THREE.BoxGeometry(0.068, 0.072, 0.12), 0, 0.15, 0.02),
  ];
  return mergeNormalized(parts);
}

// ---------------------------------------------------------------------------
// High-Detail Procedural 3D Forge Station (<= 12 draw calls, <= 6k tris, 0 lights)
// ---------------------------------------------------------------------------

export interface ForgeStationMeshStats {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly lights: number;
}

export interface ForgeStationMeshHandle {
  readonly root: THREE.Group;
  readonly weaponMount: THREE.Group;
  readonly stats: ForgeStationMeshStats;
  setShowcaseTier: (tier: ForgeTier) => void;
  update: (dtSec: number, snapshot?: ForgeVisualSnapshot) => void;
  dispose: () => void;
}

export interface ForgeStationVisualOptions {
  readonly beaconColor?: number;
  readonly includeShowcaseWeapon?: boolean;
  readonly initialShowcaseTier?: ForgeTier;
}

export function createForgeStationMesh(
  options: ForgeStationVisualOptions = {},
): ForgeStationMeshHandle {
  const beaconColor = options.beaconColor ?? 0xffa024;
  const includeShowcase = options.includeShowcaseWeapon ?? true;

  const root = new THREE.Group();
  root.name = "umbra-forge-station";

  const tex = createForgeStationTextures();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // 1. Cast-iron industrial chassis (1 draw call)
  const ironParts: THREE.BufferGeometry[] = [
    // Heavy stepped plinth
    transformGeo(new THREE.BoxGeometry(1.76, 0.16, 1.32), 0, 0.08, 0),
    transformGeo(new THREE.BoxGeometry(1.56, 0.12, 1.16), 0, 0.22, 0),
    // 4 corner anchor feet
    transformGeo(new THREE.BoxGeometry(0.24, 0.24, 0.24), -0.78, 0.12, 0.56),
    transformGeo(new THREE.BoxGeometry(0.24, 0.24, 0.24), 0.78, 0.12, 0.56),
    transformGeo(new THREE.BoxGeometry(0.24, 0.24, 0.24), -0.78, 0.12, -0.56),
    transformGeo(new THREE.BoxGeometry(0.24, 0.24, 0.24), 0.78, 0.12, -0.56),
    // Lower pedestal body
    transformGeo(new THREE.BoxGeometry(1.36, 0.78, 0.96), 0, 0.67, -0.02),
    // Left & right armored buttress columns
    transformGeo(new THREE.BoxGeometry(0.28, 1.48, 0.88), -0.68, 1.24, -0.04),
    transformGeo(new THREE.BoxGeometry(0.28, 1.48, 0.88), 0.68, 1.24, -0.04),
    // Recessed dark throat backplate
    transformGeo(new THREE.BoxGeometry(1.08, 0.46, 0.44), 0, 1.22, -0.22),
    // Upper crucible mantle & arched hood
    transformGeo(new THREE.BoxGeometry(1.48, 0.62, 0.92), 0, 1.84, -0.06),
    transformGeo(new THREE.CylinderGeometry(0.58, 0.66, 0.34, 12), 0, 2.28, -0.08),
    // Top twin exhaust stacks
    transformGeo(new THREE.CylinderGeometry(0.09, 0.11, 0.46, 10), -0.44, 2.38, -0.24),
    transformGeo(new THREE.CylinderGeometry(0.09, 0.11, 0.46, 10), 0.44, 2.38, -0.24),
    // Rear transformer housing
    transformGeo(new THREE.BoxGeometry(1.04, 1.32, 0.32), 0, 1.04, -0.56),
    // Side heat-sink fins (3 per side)
    transformGeo(new THREE.BoxGeometry(0.12, 0.56, 0.1), -0.84, 0.96, 0.14),
    transformGeo(new THREE.BoxGeometry(0.12, 0.56, 0.1), -0.84, 0.96, -0.08),
    transformGeo(new THREE.BoxGeometry(0.12, 0.56, 0.1), -0.84, 0.96, -0.3),
    transformGeo(new THREE.BoxGeometry(0.12, 0.56, 0.1), 0.84, 0.96, 0.14),
    transformGeo(new THREE.BoxGeometry(0.12, 0.56, 0.1), 0.84, 0.96, -0.08),
    transformGeo(new THREE.BoxGeometry(0.12, 0.56, 0.1), 0.84, 0.96, -0.3),
  ];
  const castIronGeo = mergeNormalized(ironParts);
  const castIronMat = new THREE.MeshStandardMaterial({
    map: tex.castIronMap,
    normalMap: tex.castIronNormal,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: tex.castIronRough,
    roughness: 0.72,
    metalness: 0.78,
  });
  const castIronMesh = new THREE.Mesh(castIronGeo, castIronMat);
  castIronMesh.name = "forge-cast-iron-chassis";
  castIronMesh.castShadow = true;
  castIronMesh.receiveShadow = true;
  root.add(castIronMesh);
  geometries.push(castIronGeo);
  materials.push(castIronMat);

  // 2. Beveled brass & machined steel trim (1 draw call)
  const brassParts: THREE.BufferGeometry[] = [
    // Intake chute angled feed tray & side bevels
    transformGeo(new THREE.BoxGeometry(1.16, 0.06, 0.34), 0, 1.0, 0.42, 0.18, 0, 0),
    transformGeo(new THREE.BoxGeometry(1.18, 0.07, 0.14), 0, 1.48, 0.38),
    transformGeo(new THREE.BoxGeometry(0.08, 0.52, 0.24), -0.56, 1.24, 0.36),
    transformGeo(new THREE.BoxGeometry(0.08, 0.52, 0.24), 0.56, 1.24, 0.36),
    // Plasma core armored bezel ring
    transformGeo(new THREE.TorusGeometry(0.32, 0.045, 8, 20), 0, 1.84, 0.4),
    // Twin induction coil mounting collars
    transformGeo(new THREE.CylinderGeometry(0.2, 0.22, 0.09, 12), -0.96, 1.46, 0.02),
    transformGeo(new THREE.CylinderGeometry(0.2, 0.22, 0.09, 12), -0.96, 2.08, 0.02),
    transformGeo(new THREE.CylinderGeometry(0.2, 0.22, 0.09, 12), 0.96, 1.46, 0.02),
    transformGeo(new THREE.CylinderGeometry(0.2, 0.22, 0.09, 12), 0.96, 2.08, 0.02),
    // Coil support arms
    transformGeo(new THREE.BoxGeometry(0.32, 0.1, 0.16), -0.82, 1.46, 0.02),
    transformGeo(new THREE.BoxGeometry(0.32, 0.1, 0.16), -0.82, 2.08, 0.02),
    transformGeo(new THREE.BoxGeometry(0.32, 0.1, 0.16), 0.82, 1.46, 0.02),
    transformGeo(new THREE.BoxGeometry(0.32, 0.1, 0.16), 0.82, 2.08, 0.02),
    // Front pressure dial & brass conduits
    transformGeo(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 12), -0.46, 0.78, 0.48, Math.PI / 2, 0, 0),
    transformGeo(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 12), 0.46, 0.78, 0.48, Math.PI / 2, 0, 0),
    transformGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.7, 8), -0.62, 1.9, 0.34, 0, 0, 0.35),
    transformGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.7, 8), 0.62, 1.9, 0.34, 0, 0, -0.35),
    // Top cap ring
    transformGeo(new THREE.TorusGeometry(0.56, 0.04, 8, 20), 0, 2.44, -0.08, Math.PI / 2, 0, 0),
  ];
  const brassGeo = mergeNormalized(brassParts);
  const brassMat = new THREE.MeshStandardMaterial({
    map: tex.brassMap,
    roughnessMap: tex.brassRough,
    roughness: 0.32,
    metalness: 0.9,
  });
  const brassMesh = new THREE.Mesh(brassGeo, brassMat);
  brassMesh.name = "forge-brass-trim";
  brassMesh.castShadow = true;
  root.add(brassMesh);
  geometries.push(brassGeo);
  materials.push(brassMat);

  // 3. Nameplate & worn hazard stripe decals (1 draw call)
  const makeUvQuad = (w: number, h: number, u0: number, v0: number, u1: number, v1: number) => {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.getAttribute("uv");
    uv.setXY(0, u0, v1);
    uv.setXY(1, u1, v1);
    uv.setXY(2, u0, v0);
    uv.setXY(3, u1, v0);
    return g;
  };
  const decalParts: THREE.BufferGeometry[] = [
    // Front nameplate above intake
    transformGeo(makeUvQuad(1.06, 0.24, 0, 0.52, 1, 1), 0, 2.28, 0.55),
    // Front plinth hazard stripe
    transformGeo(makeUvQuad(1.32, 0.16, 0, 0, 1, 0.48), 0, 0.46, 0.47),
    // Left & right plinth hazard stripes
    transformGeo(makeUvQuad(0.86, 0.16, 0, 0, 1, 0.48), -0.69, 0.46, -0.02, 0, -Math.PI / 2, 0),
    transformGeo(makeUvQuad(0.86, 0.16, 0, 0, 1, 0.48), 0.69, 0.46, -0.02, 0, Math.PI / 2, 0),
  ];
  const decalGeo = mergeNormalized(decalParts);
  const decalMat = new THREE.MeshStandardMaterial({
    map: tex.decalMap,
    roughness: 0.55,
    metalness: 0.25,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const decalMesh = new THREE.Mesh(decalGeo, decalMat);
  decalMesh.name = "forge-hazard-decals";
  root.add(decalMesh);
  geometries.push(decalGeo);
  materials.push(decalMat);

  // 4 & 5. Counter-rotating beveled intake rollers (2 draw calls)
  const buildRollerGeo = (): THREE.BufferGeometry => {
    const parts: THREE.BufferGeometry[] = [
      transformGeo(new THREE.CylinderGeometry(0.068, 0.068, 0.98, 12), 0, 0, 0, 0, 0, Math.PI / 2),
    ];
    for (let x = -0.38; x <= 0.39; x += 0.15) {
      parts.push(
        transformGeo(new THREE.CylinderGeometry(0.088, 0.088, 0.055, 10), x, 0, 0, 0, 0, Math.PI / 2),
      );
    }
    return mergeNormalized(parts);
  };
  const rollerGeo = buildRollerGeo();
  const rollerMat = new THREE.MeshStandardMaterial({
    color: 0xd0b078,
    roughness: 0.24,
    metalness: 0.92,
    emissive: new THREE.Color(beaconColor),
    emissiveIntensity: 0.22,
  });
  const upperRoller = new THREE.Mesh(rollerGeo, rollerMat);
  upperRoller.name = "forge-intake-roller-upper";
  upperRoller.position.set(0, 1.35, 0.25);
  const lowerRoller = new THREE.Mesh(rollerGeo, rollerMat);
  lowerRoller.name = "forge-intake-roller-lower";
  lowerRoller.position.set(0, 1.11, 0.25);
  root.add(upperRoller, lowerRoller);
  geometries.push(rollerGeo);
  materials.push(rollerMat);

  // 6 & 7. Twin spinning induction coils (2 draw calls)
  const buildCoilGeo = (): THREE.BufferGeometry => {
    const parts: THREE.BufferGeometry[] = [
      transformGeo(new THREE.CylinderGeometry(0.065, 0.065, 0.54, 10), 0, 0, 0),
    ];
    for (let y = -0.2; y <= 0.21; y += 0.1) {
      parts.push(transformGeo(new THREE.TorusGeometry(0.145, 0.026, 8, 16), 0, y, 0, Math.PI / 2, 0, 0));
    }
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI * 2) / 3;
      parts.push(
        transformGeo(
          new THREE.BoxGeometry(0.028, 0.48, 0.055),
          Math.cos(a) * 0.15,
          0,
          Math.sin(a) * 0.15,
          0,
          -a,
          0,
        ),
      );
    }
    return mergeNormalized(parts);
  };
  const coilGeo = buildCoilGeo();
  const coilMat = new THREE.MeshStandardMaterial({
    color: 0xc97b42,
    roughness: 0.26,
    metalness: 0.9,
    emissive: new THREE.Color(beaconColor),
    emissiveIntensity: 0.55,
  });
  const leftCoil = new THREE.Mesh(coilGeo, coilMat);
  leftCoil.name = "forge-induction-coil-left";
  leftCoil.position.set(-0.96, 1.77, 0.02);
  const rightCoil = new THREE.Mesh(coilGeo, coilMat);
  rightCoil.name = "forge-induction-coil-right";
  rightCoil.position.set(0.96, 1.77, 0.02);
  root.add(leftCoil, rightCoil);
  geometries.push(coilGeo);
  materials.push(coilMat);

  // 8. Molten plasma core window (1 draw call)
  const plasmaGeo = new THREE.CircleGeometry(0.3, 24);
  const plasmaMat = createPlasmaCoreMaterial(beaconColor);
  const plasmaMesh = new THREE.Mesh(plasmaGeo, plasmaMat);
  plasmaMesh.name = "forge-plasma-core-window";
  plasmaMesh.position.set(0, 1.84, 0.415);
  root.add(plasmaMesh);
  geometries.push(plasmaGeo);
  materials.push(plasmaMat);

  // 9. Animated progress ring halo (1 draw call)
  const ringGeo = new THREE.PlaneGeometry(0.84, 0.84);
  const ringMat = createProgressRingMaterial(beaconColor);
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.name = "forge-progress-ring";
  ringMesh.position.set(0, 1.84, 0.435);
  root.add(ringMesh);
  geometries.push(ringGeo);
  materials.push(ringMat);

  // 10. Soft radial emissive ground bounce pool & intake lip glow (1 draw call, 0 dynamic lights!)
  const glowCanvas = makeCanvas(256, 256);
  let glowTex: THREE.Texture | null = null;
  if (glowCanvas) {
    const gctx = glowCanvas.getContext("2d")!;
    const grad = gctx.createRadialGradient(128, 128, 8, 128, 128, 128);
    grad.addColorStop(0, "rgba(255,255,255,0.85)");
    grad.addColorStop(0.42, "rgba(255,255,255,0.32)");
    grad.addColorStop(0.78, "rgba(255,255,255,0.06)");
    grad.addColorStop(1, "rgba(255,255,255,0.0)");
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, 256, 256);
    glowTex = new THREE.CanvasTexture(glowCanvas);
    tex.textures.push(glowTex);
  }
  const accentParts: THREE.BufferGeometry[] = [
    transformGeo(new THREE.PlaneGeometry(1.04, 0.14), 0, 1.23, 0.24),
    transformGeo(new THREE.PlaneGeometry(3.2, 3.2), 0, 0.015, 0.18, -Math.PI / 2, 0, 0),
  ];
  const accentGeo = mergeNormalized(accentParts);
  const accentMat = new THREE.MeshBasicMaterial({
    color: beaconColor,
    map: glowTex,
    transparent: true,
    opacity: 0.38,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const accentMesh = new THREE.Mesh(accentGeo, accentMat);
  accentMesh.name = "forge-emissive-accents";
  root.add(accentMesh);
  geometries.push(accentGeo);
  materials.push(accentMat);

  // Floating / ejecting weapon mount
  const weaponMount = new THREE.Group();
  weaponMount.name = "forge-weapon-mount";
  weaponMount.position.set(0, 1.24, 0.56);
  root.add(weaponMount);

  let showcaseCamo: ForgeCamoHandle | null = null;
  let showcaseMesh: THREE.Mesh | null = null;

  const setShowcaseTier = (tier: ForgeTier) => {
    if (!includeShowcase) return;
    if (showcaseCamo && showcaseCamo.tier === tier) return;
    const prev = showcaseCamo;
    showcaseCamo = createForgeCamoMaterial(tier);
    if (showcaseMesh) {
      showcaseMesh.material = showcaseCamo.material;
    }
    if (prev) prev.dispose();
  };

  if (includeShowcase) {
    const rifleGeo = createForgeShowcaseRifleGeometry();
    geometries.push(rifleGeo);
    showcaseCamo = createForgeCamoMaterial(options.initialShowcaseTier ?? 3);
    showcaseMesh = new THREE.Mesh(rifleGeo, showcaseCamo.material);
    showcaseMesh.name = "forge-ejecting-weapon";
    showcaseMesh.rotation.y = Math.PI * 0.5;
    weaponMount.add(showcaseMesh);
  }

  // Compute exact draw calls, triangle count, and light count
  let drawCalls = 0;
  let triangles = 0;
  let lights = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Light).isLight) lights++;
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      drawCalls++;
      const g = mesh.geometry;
      const count = g.index ? g.index.count : g.getAttribute("position").count;
      triangles += Math.floor(count / 3);
    }
  });

  let elapsed = 0;
  const tmpColor = new THREE.Color();

  const update = (dtSec: number, snapshot?: ForgeVisualSnapshot) => {
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    elapsed += dt;

    const rollerSpeed = snapshot ? snapshot.rollerSpinSpeed : 2.2;
    const coilSpeed = snapshot ? snapshot.coilSpinSpeed : 3.2;
    const coreInt = snapshot ? snapshot.coreIntensity : 0.95 + Math.sin(elapsed * 3) * 0.15;
    const progress = snapshot
      ? snapshot.state === "ready_pickup"
        ? 1 - snapshot.stateProgress01
        : snapshot.state === "forging"
          ? snapshot.stateProgress01
          : snapshot.state === "accepting"
            ? snapshot.stateProgress01 * 0.15
            : 0.15
      : 0.72;
    const activeColorHex = snapshot ? snapshot.tierColor : beaconColor;

    upperRoller.rotation.x += rollerSpeed * dt;
    lowerRoller.rotation.x -= rollerSpeed * dt;
    leftCoil.rotation.y += coilSpeed * dt;
    rightCoil.rotation.y -= coilSpeed * dt;

    tmpColor.setHex(activeColorHex);
    plasmaMat.uniforms["uTime"]!.value = elapsed;
    plasmaMat.uniforms["uIntensity"]!.value = coreInt;
    (plasmaMat.uniforms["uColorA"]!.value as THREE.Color).copy(tmpColor);

    ringMat.uniforms["uTime"]!.value = elapsed;
    ringMat.uniforms["uProgress"]!.value = progress;
    ringMat.uniforms["uWarning"]!.value = snapshot?.pickupWarning ? 1 : 0;
    (ringMat.uniforms["uColor"]!.value as THREE.Color).copy(tmpColor);

    coilMat.emissive.copy(tmpColor);
    coilMat.emissiveIntensity = 0.14 + coreInt * 0.16;
    rollerMat.emissive.copy(tmpColor);
    rollerMat.emissiveIntensity = 0.06 + coreInt * 0.1;
    accentMat.color.copy(tmpColor);
    accentMat.opacity = Math.min(0.55, 0.2 + coreInt * 0.16);

    if (snapshot) {
      weaponMount.visible = snapshot.weaponVisible;
      const eject = snapshot.weaponEject01;
      weaponMount.position.set(
        0,
        1.22 + eject * 0.14 + Math.sin(elapsed * 3.4) * 0.03 * eject,
        0.18 + eject * 0.46,
      );
      weaponMount.rotation.y = snapshot.weaponSpinRad;
      if (snapshot.activeTier > 0) setShowcaseTier(snapshot.activeTier);
    } else {
      weaponMount.visible = includeShowcase;
      weaponMount.position.set(0, 1.34 + Math.sin(elapsed * 3.2) * 0.035, 0.62);
      weaponMount.rotation.y = elapsed * 1.4;
    }

    if (showcaseCamo) {
      showcaseCamo.update(elapsed);
    }
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of tex.textures) t.dispose();
    if (showcaseCamo) showcaseCamo.dispose();
  };

  return {
    root,
    weaponMount,
    stats: { drawCalls, triangles, lights },
    setShowcaseTier,
    update,
    dispose,
  };
}
