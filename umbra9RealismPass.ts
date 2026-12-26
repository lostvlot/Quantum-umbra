// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead
 * Map 1 (Umbra-9) — Unreal-Style Hero Realism Pass
 *
 * Unifies the staged Umbra-9 modules into a cohesive, photorealistic WebGL2 bunker:
 *   - 01-pbr-textures      (procedural albedo / normal / packed ORM + decals)
 *   - 02-bay-conduits      (Containment Bay + 4 Conduits architecture, cryo tubes, doors, barricades)
 *   - 03-rooms-architecture (Generator Substation, Military Lab, Archives, Experimentation Chamber)
 *   - 05-lighting-atmosphere (AtmosphereSystem + ACES/Bloom/Grain/Vignette PostEffects)
 *   - 13-lore-props        (81 storytelling props: stencils, power signs, whiteboards, CRTs, blood)
 *
 * Unreal-grade depth layers added here:
 *   1. PMREMGenerator + RoomEnvironment IBL (0.38 intensity) for crisp wet-floor & steel speculars
 *   2. PCFShadowMap (2048 desktop / 1024 mobile, radius 3) with room-targeted hero shadow SpotLight
 *   3. Contact-shadow AO strips along every floor/wall seam, ceiling cove, and prop/machine base
 *   4. Wet puddle specular patches catching overhead fluorescent, amber, and cyan reflections
 *   5. Catenary hanging cables & conduits merged into a single instanced/batched draw call
 *   6. Scattered debris, brass shell casings, broken glass shards, and blood/oil/scorch/dirt decals
 *   7. Foreground volumetric dust motes (soft radial sprites) drifting through overhead light cones
 */

import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import {
  createFacilityTextureLibrary,
  createFacilityMaterial,
  createDecalMaterial,
  applyWorldScaleUVs,
  applyWallUVs,
  type FacilityTextureLibrary,
} from "../../aaa/pbrTextures";
import {
  buildBayConduits,
  type ArchitecturePalette,
  type BayConduitsHandle,
} from "../../aaa/bayConduits";
import {
  buildRoomsArchitecture,
  type RoomMaterialPalette,
  type RoomsArchitecture,
} from "../../aaa/roomsArchitecture";
import {
  AtmosphereSystem,
  makeSoftSprite,
  type AtmosphereEvent,
} from "../../aaa/atmosphere";
import { PostEffects } from "../../aaa/postEffects";
import {
  buildLoreProps,
  type LoreProps,
} from "../../aaa/loreProps";

export type RealismQuality = "desktop" | "mobile";

export interface Umbra9RoomDef {
  id: string;
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

interface DoorCutout {
  axis: "x" | "z";
  wall: number;
  gapMin: number;
  gapMax: number;
  roomA: string;
  roomB: string;
}

interface BarricadeCutout {
  roomId: string;
  x: number;
  z: number;
  axis: "x" | "z";
}

interface PropFootprint {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const WALL_T = 0.38;

export const UMBRA9_ROOMS: readonly Umbra9RoomDef[] = [
  { id: "bay", name: "Containment Bay", minX: -10, maxX: 10, minZ: -10, maxZ: 10, height: 4.6 },
  { id: "east", name: "East Conduit", minX: 10, maxX: 16, minZ: -2.5, maxZ: 2.5, height: 3.5 },
  { id: "power", name: "Generator Substation", minX: 16, maxX: 30, minZ: -8, maxZ: 8, height: 5.0 },
  { id: "north", name: "North Conduit", minX: 22, maxX: 28, minZ: 8, maxZ: 16, height: 3.5 },
  { id: "lab", name: "Military Lab", minX: 12, maxX: 32, minZ: 16, maxZ: 32, height: 4.8 },
  { id: "west", name: "West Conduit", minX: 4, maxX: 12, minZ: 22, maxZ: 28, height: 3.5 },
  { id: "archives", name: "Research Archives", minX: -12, maxX: 4, minZ: 16, maxZ: 34, height: 4.6 },
  { id: "south", name: "South Conduit", minX: -8, maxX: -2, minZ: 10, maxZ: 16, height: 3.5 },
  { id: "secret", name: "Experimentation Chamber", minX: -28, maxX: -12, minZ: 20, maxZ: 34, height: 4.4 },
];

const DOORS: readonly DoorCutout[] = [
  { axis: "x", wall: 10, gapMin: -2.5, gapMax: 2.5, roomA: "bay", roomB: "east" },
  { axis: "x", wall: 16, gapMin: -2.5, gapMax: 2.5, roomA: "east", roomB: "power" },
  { axis: "z", wall: 8, gapMin: 22, gapMax: 28, roomA: "power", roomB: "north" },
  { axis: "z", wall: 16, gapMin: 22, gapMax: 28, roomA: "north", roomB: "lab" },
  { axis: "x", wall: 12, gapMin: 22, gapMax: 28, roomA: "lab", roomB: "west" },
  { axis: "x", wall: 4, gapMin: 22, gapMax: 28, roomA: "west", roomB: "archives" },
  { axis: "z", wall: 16, gapMin: -8, gapMax: -2, roomA: "archives", roomB: "south" },
  { axis: "z", wall: 10, gapMin: -8, gapMax: -2, roomA: "south", roomB: "bay" },
  { axis: "x", wall: -12, gapMin: 24, gapMax: 28, roomA: "archives", roomB: "secret" },
];

const BARRICADES: readonly BarricadeCutout[] = [
  { roomId: "bay", x: 0, z: -10, axis: "z" },
  { roomId: "bay", x: -10, z: 0, axis: "x" },
  { roomId: "power", x: 30, z: 0, axis: "x" },
  { roomId: "lab", x: 22, z: 32, axis: "z" },
  { roomId: "archives", x: -4, z: 34, axis: "z" },
];

const PROP_FOOTPRINTS: readonly PropFootprint[] = [
  { minX: -3.2, maxX: -1.6, minZ: -3.2, maxZ: -1.6 },
  { minX: 2.0, maxX: 3.6, minZ: 2.2, maxZ: 3.8 },
  { minX: 20.4, maxX: 22.2, minZ: -2.4, maxZ: -0.6 },
  { minX: 24.6, maxX: 26.4, minZ: 2.0, maxZ: 3.8 },
  { minX: 16.4, maxX: 18.0, minZ: 24.4, maxZ: 26.2 },
  { minX: 26.4, maxX: 28.2, minZ: 24.8, maxZ: 26.6 },
  { minX: -8.6, maxX: -6.8, minZ: 26.4, maxZ: 28.2 },
  { minX: -1.2, maxX: 0.6, minZ: 20.2, maxZ: 21.8 },
];

// Deterministic PRNG for repeatable debris, casings, puddles, and dust motes.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gapsOnWall(room: Umbra9RoomDef, axis: "x" | "z", wall: number): Array<{ min: number; max: number; isWindow: boolean }> {
  const gaps: Array<{ min: number; max: number; isWindow: boolean }> = [];
  for (const d of DOORS) {
    if (d.axis !== axis || Math.abs(d.wall - wall) > 0.01) continue;
    if (d.roomA !== room.id && d.roomB !== room.id) continue;
    gaps.push({ min: d.gapMin, max: d.gapMax, isWindow: false });
  }
  for (const b of BARRICADES) {
    if (b.roomId !== room.id || b.axis !== axis) continue;
    const coord = axis === "x" ? b.x : b.z;
    if (Math.abs(coord - wall) > 0.01) continue;
    const along = axis === "x" ? b.z : b.x;
    gaps.push({ min: along - 1.15, max: along + 1.15, isWindow: true });
  }
  return gaps.sort((a, b) => a.min - b.min);
}

function splitSegments(start: number, end: number, gaps: ReadonlyArray<{ min: number; max: number }>): Array<{ min: number; max: number }> {
  const segs: Array<{ min: number; max: number }> = [];
  let cursor = start;
  for (const g of gaps) {
    const g0 = Math.max(start, g.min);
    const g1 = Math.min(end, g.max);
    if (g0 > cursor + 0.05) segs.push({ min: cursor, max: g0 });
    cursor = Math.max(cursor, g1);
  }
  if (end > cursor + 0.05) segs.push({ min: cursor, max: end });
  return segs;
}

// ---------------------------------------------------------------------------
// Procedural Canvas Textures for Unreal-Style Depth Layers
// ---------------------------------------------------------------------------

/** Linear edge-to-transparent contact-shadow AO strip texture. */
function createEdgeAoTexture(): THREE.CanvasTexture {
  const w = 16;
  const h = 128;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, "rgba(2, 4, 7, 0.84)");
  grad.addColorStop(0.22, "rgba(3, 5, 9, 0.56)");
  grad.addColorStop(0.55, "rgba(4, 6, 10, 0.22)");
  grad.addColorStop(1.0, "rgba(4, 6, 10, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Soft radial contact-shadow AO disc under props, crates, and machines. */
function createRadialAoTexture(): THREE.CanvasTexture {
  const s = 128;
  const canvas = document.createElement("canvas");
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.08, s / 2, s / 2, s * 0.5);
  g.addColorStop(0.0, "rgba(2, 3, 6, 0.85)");
  g.addColorStop(0.52, "rgba(3, 4, 8, 0.55)");
  g.addColorStop(0.82, "rgba(3, 5, 9, 0.18)");
  g.addColorStop(1.0, "rgba(3, 5, 9, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Organic feathered wet-puddle alpha + subtle micro-ripple normal map. */
function createWetPuddleTextures(): { alphaMap: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const s = 256;
  const alphaCanvas = document.createElement("canvas");
  alphaCanvas.width = s;
  alphaCanvas.height = s;
  const actx = alphaCanvas.getContext("2d")!;
  actx.fillStyle = "#000000";
  actx.fillRect(0, 0, s, s);

  const rand = mulberry32(88421);
  // Multi-lobe organic puddle silhouette
  for (let i = 0; i < 9; i++) {
    const cx = s * (0.34 + rand() * 0.32);
    const cy = s * (0.34 + rand() * 0.32);
    const rx = s * (0.14 + rand() * 0.18);
    const ry = s * (0.12 + rand() * 0.16);
    actx.save();
    actx.translate(cx, cy);
    actx.rotate(rand() * Math.PI);
    actx.scale(1, ry / rx);
    const grad = actx.createRadialGradient(0, 0, rx * 0.25, 0, 0, rx);
    grad.addColorStop(0.0, "rgba(255,255,255,0.92)");
    grad.addColorStop(0.68, "rgba(230,230,230,0.75)");
    grad.addColorStop(0.88, "rgba(120,120,120,0.32)");
    grad.addColorStop(1.0, "rgba(0,0,0,0.0)");
    actx.fillStyle = grad;
    actx.beginPath();
    actx.arc(0, 0, rx, 0, Math.PI * 2);
    actx.fill();
    actx.restore();
  }

  const alphaMap = new THREE.CanvasTexture(alphaCanvas);
  alphaMap.colorSpace = THREE.NoColorSpace;
  alphaMap.needsUpdate = true;

  // Very subtle liquid meniscus / micro-ripple normal map
  const normCanvas = document.createElement("canvas");
  normCanvas.width = 128;
  normCanvas.height = 128;
  const nctx = normCanvas.getContext("2d")!;
  const img = nctx.createImageData(128, 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const nx = Math.sin(x * 0.24) * Math.cos(y * 0.19) * 0.04;
      const ny = Math.cos(x * 0.17) * Math.sin(y * 0.26) * 0.04;
      const idx = (y * 128 + x) * 4;
      img.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[idx + 2] = 255;
      img.data[idx + 3] = 255;
    }
  }
  nctx.putImageData(img, 0, 0);
  const normalMap = new THREE.CanvasTexture(normCanvas);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.needsUpdate = true;

  return { alphaMap, normalMap };
}

/** Soft volumetric light-cone gradient texture. */
function createLightConeTexture(): THREE.CanvasTexture {
  const w = 64;
  const h = 128;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0.0, "rgba(255,255,255,0.42)");
  g.addColorStop(0.3, "rgba(255,255,255,0.18)");
  g.addColorStop(0.75, "rgba(255,255,255,0.04)");
  g.addColorStop(1.0, "rgba(255,255,255,0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Unified PBR Material Palettes (Zero Pasty Clay)
// ---------------------------------------------------------------------------

function buildBayPalette(lib: FacilityTextureLibrary): ArchitecturePalette {
  const s = lib.sets;
  return {
    concrete: createFacilityMaterial(s.concreteWall, { color: 0xb0bac2, envMapIntensity: 0.9 }),
    concreteDark: createFacilityMaterial(s.concreteFloor, { color: 0x6c757c, roughness: 0.92, envMapIntensity: 1.0 }),
    steel: createFacilityMaterial(s.bulkheadSteel, { color: 0x8a97a2, metalness: 1.0, roughness: 0.85, envMapIntensity: 1.35 }),
    steelDark: createFacilityMaterial(s.bulkheadSteel, { color: 0x4d565e, metalness: 1.0, roughness: 0.72, envMapIntensity: 1.5 }),
    tray: createFacilityMaterial(s.perforatedGrate, { color: 0x6b747c, metalness: 1.0, roughness: 0.78, envMapIntensity: 1.25 }),
    pipeCoolant: createFacilityMaterial(s.bulkheadSteel, { color: 0x3b6e78, metalness: 0.88, roughness: 0.55, envMapIntensity: 1.4 }),
    pipeSteam: createFacilityMaterial(s.bulkheadSteel, { color: 0x8f6c42, metalness: 0.85, roughness: 0.62, envMapIntensity: 1.3 }),
    pipeNeutral: createFacilityMaterial(s.bulkheadSteel, { color: 0x69727a, metalness: 0.9, roughness: 0.58, envMapIntensity: 1.35 }),
    cable: new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.72, metalness: 0.12, envMapIntensity: 0.8 }),
    glass: new THREE.MeshStandardMaterial({
      color: 0x8de8f5,
      roughness: 0.08,
      metalness: 0.15,
      transparent: true,
      opacity: 0.34,
      envMapIntensity: 2.2,
      depthWrite: false,
    }),
    cryoFluid: new THREE.MeshStandardMaterial({
      color: 0x197080,
      emissive: 0x18c4d8,
      emissiveIntensity: 0.95,
      roughness: 0.18,
      metalness: 0.05,
      transparent: true,
      opacity: 0.72,
    }),
    cryoGlow: new THREE.MeshStandardMaterial({
      color: 0x7ef3ff,
      emissive: 0x2de6ff,
      emissiveIntensity: 2.4,
      roughness: 0.2,
      metalness: 0.1,
    }),
    grate: createFacilityMaterial(s.perforatedGrate, { color: 0x626b73, metalness: 1.0, roughness: 0.7, envMapIntensity: 1.45 }),
    wood: createFacilityMaterial(s.concreteWall, { color: 0x5d442d, roughness: 0.92, metalness: 0.02, normalScale: new THREE.Vector2(1.1, 1.1) }),
    woodRaw: createFacilityMaterial(s.concreteWall, { color: 0x8c6d4a, roughness: 0.9, metalness: 0.0 }),
    hazardYellow: createFacilityMaterial(s.hazardStripes, { color: 0xd8b85c, roughness: 0.82, envMapIntensity: 1.0 }),
    hazardBlack: new THREE.MeshStandardMaterial({ color: 0x181b1e, roughness: 0.78, metalness: 0.2 }),
    doorSlab: createFacilityMaterial(s.bulkheadSteel, { color: 0x77858e, metalness: 1.0, roughness: 0.75, envMapIntensity: 1.5 }),
    statusRed: new THREE.MeshStandardMaterial({ color: 0xff3b2f, emissive: 0xff281c, emissiveIntensity: 2.8, roughness: 0.25 }),
    statusGreen: new THREE.MeshStandardMaterial({ color: 0x35ff8a, emissive: 0x24e878, emissiveIntensity: 2.4, roughness: 0.25 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xdce4ea, roughness: 0.12, metalness: 0.98, envMapIntensity: 2.2 }),
    debris: createFacilityMaterial(s.concreteFloor, { color: 0x5c6268, roughness: 0.96, metalness: 0.04 }),
    crate: createFacilityMaterial(s.bulkheadSteel, { color: 0x586255, roughness: 0.84, metalness: 0.45, envMapIntensity: 1.1 }),
  };
}

function buildRoomsPalette(lib: FacilityTextureLibrary): RoomMaterialPalette {
  const s = lib.sets;
  return {
    concrete: createFacilityMaterial(s.concreteWall, { color: 0xaab4bc, envMapIntensity: 0.9 }),
    concreteDark: createFacilityMaterial(s.concreteFloor, { color: 0x5c646c, roughness: 0.9, envMapIntensity: 1.0 }),
    steel: createFacilityMaterial(s.bulkheadSteel, { color: 0x8996a0, metalness: 1.0, roughness: 0.76, envMapIntensity: 1.45 }),
    darkSteel: createFacilityMaterial(s.bulkheadSteel, { color: 0x454e56, metalness: 1.0, roughness: 0.68, envMapIntensity: 1.5 }),
    paintedGreen: createFacilityMaterial(s.bulkheadSteel, { color: 0x4f685c, metalness: 0.72, roughness: 0.72, envMapIntensity: 1.2 }),
    rust: createFacilityMaterial(s.concreteFloor, { color: 0x7a4228, roughness: 0.92, metalness: 0.35, envMapIntensity: 0.9 }),
    copper: createFacilityMaterial(s.bulkheadSteel, { color: 0xc97b4b, metalness: 0.96, roughness: 0.32, envMapIntensity: 1.85 }),
    ceramic: createFacilityMaterial(s.bioLabTile, { color: 0xc2d0d4, roughness: 0.48, metalness: 0.08, envMapIntensity: 1.4 }),
    stainless: createFacilityMaterial(s.bulkheadSteel, { color: 0xc8d2da, metalness: 0.96, roughness: 0.24, envMapIntensity: 1.95 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc8a354, metalness: 0.94, roughness: 0.28, envMapIntensity: 1.85 }),
    hazard: createFacilityMaterial(s.hazardStripes, { color: 0xe0be60, roughness: 0.8, envMapIntensity: 1.0 }),
    paper: new THREE.MeshStandardMaterial({ color: 0xc6bba5, roughness: 0.94, metalness: 0.0 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x1b1e22, roughness: 0.84, metalness: 0.08 }),
    glass: new THREE.MeshStandardMaterial({
      color: 0x9cf0ea,
      roughness: 0.06,
      metalness: 0.14,
      transparent: true,
      opacity: 0.32,
      envMapIntensity: 2.3,
      depthWrite: false,
    }),
    glassCracked: new THREE.MeshStandardMaterial({
      color: 0x8ad8ce,
      roughness: 0.22,
      metalness: 0.12,
      transparent: true,
      opacity: 0.48,
      envMapIntensity: 1.8,
      depthWrite: false,
    }),
    stone: createFacilityMaterial(s.concreteFloor, { color: 0x4b4658, roughness: 0.9, metalness: 0.1, envMapIntensity: 0.9 }),
  };
}

// ---------------------------------------------------------------------------
// Architectural Shell (Floors, Cutout Walls, Ceilings, Baseboards, Thresholds)
// ---------------------------------------------------------------------------

function buildUmbra9Shell(lib: FacilityTextureLibrary): THREE.Group {
  const group = new THREE.Group();
  group.name = "umbra9-pbr-shell";

  const floorConcrete = createFacilityMaterial(lib.sets.concreteFloor, {
    color: 0x9aa4ac,
    roughness: 0.86,
    metalness: 1.0,
    envMapIntensity: 1.35,
  });
  const floorPower = createFacilityMaterial(lib.sets.concreteFloor, {
    color: 0x9c8e7c,
    roughness: 0.84,
    metalness: 1.0,
    envMapIntensity: 1.4,
  });
  const floorLab = createFacilityMaterial(lib.sets.bioLabTile, {
    color: 0xb6c6ce,
    roughness: 0.62,
    metalness: 1.0,
    envMapIntensity: 1.6,
  });
  const wallConcrete = createFacilityMaterial(lib.sets.concreteWall, {
    color: 0x9ea9b2,
    roughness: 0.92,
    metalness: 1.0,
    envMapIntensity: 0.95,
  });
  const wallPower = createFacilityMaterial(lib.sets.concreteWall, {
    color: 0x9e9284,
    roughness: 0.92,
    metalness: 1.0,
    envMapIntensity: 0.95,
  });
  const wallLab = createFacilityMaterial(lib.sets.bioLabTile, {
    color: 0xa2b6c2,
    roughness: 0.72,
    metalness: 1.0,
    envMapIntensity: 1.2,
  });
  const ceilingMat = createFacilityMaterial(lib.sets.ceilingPanel, {
    color: 0x6e7880,
    roughness: 0.86,
    metalness: 1.0,
    envMapIntensity: 0.9,
  });
  const diamondMat = createFacilityMaterial(lib.sets.diamondPlate, {
    color: 0x7c868e,
    roughness: 0.72,
    metalness: 1.0,
    envMapIntensity: 1.55,
  });
  const baseboardMat = createFacilityMaterial(lib.sets.bulkheadSteel, {
    color: 0x454e55,
    roughness: 0.65,
    metalness: 1.0,
    envMapIntensity: 1.3,
  });

  const floorConcreteGeos: THREE.BufferGeometry[] = [];
  const floorPowerGeos: THREE.BufferGeometry[] = [];
  const floorLabGeos: THREE.BufferGeometry[] = [];
  const wallConcreteGeos: THREE.BufferGeometry[] = [];
  const wallPowerGeos: THREE.BufferGeometry[] = [];
  const wallLabGeos: THREE.BufferGeometry[] = [];
  const ceilingGeos: THREE.BufferGeometry[] = [];
  const diamondGeos: THREE.BufferGeometry[] = [];
  const baseboardGeos: THREE.BufferGeometry[] = [];

  const pushBox = (
    target: THREE.BufferGeometry[],
    w: number,
    h: number,
    d: number,
    cx: number,
    cy: number,
    cz: number,
    mpt: number,
    isWall: boolean
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (isWall) {
      applyWallUVs(g, { x: w, y: h, z: d }, mpt, { origin: { x: cx, y: cy, z: cz } });
    } else {
      applyWorldScaleUVs(g, { x: w, y: h, z: d }, mpt, { origin: { x: cx, y: cy, z: cz } });
    }
    g.translate(cx, cy, cz);
    target.push(g);
  };

  for (const r of UMBRA9_ROOMS) {
    const rw = r.maxX - r.minX;
    const rd = r.maxZ - r.minZ;
    const cx = (r.minX + r.maxX) * 0.5;
    const cz = (r.minZ + r.maxZ) * 0.5;

    // Floor slab
    const floorBucket = r.id === "lab" ? floorLabGeos : r.id === "power" ? floorPowerGeos : floorConcreteGeos;
    const floorMpt = r.id === "lab" ? 2.4 : 4.0;
    pushBox(floorBucket, rw + 0.4, 0.24, rd + 0.4, cx, -0.12, cz, floorMpt, false);

    // Ceiling slab
    pushBox(ceilingGeos, rw + 0.4, 0.26, rd + 0.4, cx, r.height + 0.13, cz, 2.5, false);

    const wallBucket = r.id === "lab" ? wallLabGeos : r.id === "power" ? wallPowerGeos : wallConcreteGeos;
    const wallMpt = r.id === "lab" ? 2.4 : 4.0;

    // Helper to build segmented walls + door/window lintels + baseboards
    const buildSide = (axis: "x" | "z", wallCoord: number, outerDir: 1 | -1, start: number, end: number) => {
      const gaps = gapsOnWall(r, axis, wallCoord);
      const segs = splitSegments(start, end, gaps);
      const wCenter = wallCoord + outerDir * (WALL_T * 0.5);

      for (const seg of segs) {
        const len = seg.max - seg.min;
        const mid = (seg.min + seg.max) * 0.5;
        if (axis === "x") {
          pushBox(wallBucket, WALL_T, r.height, len, wCenter, r.height * 0.5, mid, wallMpt, true);
          // Steel industrial baseboard along inner face
          pushBox(baseboardGeos, 0.04, 0.18, len, wallCoord - outerDir * 0.02, 0.09, mid, 3.0, true);
        } else {
          pushBox(wallBucket, len, r.height, WALL_T, mid, r.height * 0.5, wCenter, wallMpt, true);
          pushBox(baseboardGeos, len, 0.18, 0.04, mid, 0.09, wallCoord - outerDir * 0.02, 3.0, true);
        }
      }

      // Lintels above doors (3.05m..height) and sills/lintels on barricade windows (0..0.95m, 2.45m..height)
      for (const g of gaps) {
        const len = g.max - g.min;
        const mid = (g.min + g.max) * 0.5;
        if (g.isWindow) {
          const sillH = 0.92;
          const lintelTop = r.height;
          const lintelBot = 2.52;
          const lintelH = Math.max(0.2, lintelTop - lintelBot);
          if (axis === "x") {
            pushBox(wallBucket, WALL_T, sillH, len, wCenter, sillH * 0.5, mid, wallMpt, true);
            pushBox(wallBucket, WALL_T, lintelH, len, wCenter, lintelBot + lintelH * 0.5, mid, wallMpt, true);
          } else {
            pushBox(wallBucket, len, sillH, WALL_T, mid, sillH * 0.5, wCenter, wallMpt, true);
            pushBox(wallBucket, len, lintelH, WALL_T, mid, lintelBot + lintelH * 0.5, wCenter, wallMpt, true);
          }
        } else {
          const doorTop = 3.15;
          if (r.height > doorTop + 0.1) {
            const lh = r.height - doorTop;
            if (axis === "x") {
              pushBox(wallBucket, WALL_T, lh, len, wCenter, doorTop + lh * 0.5, mid, wallMpt, true);
            } else {
              pushBox(wallBucket, len, lh, WALL_T, mid, doorTop + lh * 0.5, wCenter, wallMpt, true);
            }
          }
        }
      }
    };

    buildSide("x", r.minX, -1, r.minZ, r.maxZ);
    buildSide("x", r.maxX, 1, r.minZ, r.maxZ);
    buildSide("z", r.minZ, -1, r.minX, r.maxX);
    buildSide("z", r.maxZ, 1, r.minX, r.maxX);
  }

  // Diamond-plate steel thresholds at every doorway & power walkway strip
  for (const d of DOORS) {
    const len = d.gapMax - d.gapMin;
    const mid = (d.gapMin + d.gapMax) * 0.5;
    if (d.axis === "x") {
      pushBox(diamondGeos, 0.95, 0.018, len - 0.1, d.wall, 0.009, mid, 1.5, false);
    } else {
      pushBox(diamondGeos, len - 0.1, 0.018, 0.95, mid, 0.009, d.wall, 1.5, false);
    }
  }
  // Generator Substation central diamond-plate catwalk strip
  pushBox(diamondGeos, 11.6, 0.02, 2.2, 22.8, 0.01, 0.0, 1.5, false);

  const finalize = (geos: THREE.BufferGeometry[], mat: THREE.Material, name: string, castShadow: boolean, receiveShadow: boolean) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    group.add(mesh);
  };

  finalize(floorConcreteGeos, floorConcrete, "shell-floors-concrete", false, true);
  finalize(floorPowerGeos, floorPower, "shell-floors-power", false, true);
  finalize(floorLabGeos, floorLab, "shell-floors-lab", false, true);
  finalize(wallConcreteGeos, wallConcrete, "shell-walls-concrete", true, true);
  finalize(wallPowerGeos, wallPower, "shell-walls-power", true, true);
  finalize(wallLabGeos, wallLab, "shell-walls-lab", true, true);
  finalize(ceilingGeos, ceilingMat, "shell-ceilings", false, true);
  finalize(diamondGeos, diamondMat, "shell-diamond-plates", false, true);
  finalize(baseboardGeos, baseboardMat, "shell-baseboards", false, true);

  return group;
}

// ---------------------------------------------------------------------------
// Contact-Shadow AO Strips (Every Floor/Wall Seam, Ceiling Cove, & Prop Base)
// ---------------------------------------------------------------------------

function buildContactAoLayer(edgeTex: THREE.CanvasTexture, radialTex: THREE.CanvasTexture): THREE.Group {
  const group = new THREE.Group();
  group.name = "unreal-contact-ao";

  const edgeMat = new THREE.MeshBasicMaterial({
    map: edgeTex,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const radialMat = new THREE.MeshBasicMaterial({
    map: radialTex,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const stripGeos: THREE.BufferGeometry[] = [];
  const aoWidth = 0.52;
  const wallAoHeight = 0.36;

  // Helper: flat strip on floor extending inward from a wall
  const addFloorSeam = (cx: number, cz: number, length: number, rotY: number) => {
    const g = new THREE.PlaneGeometry(length, aoWidth);
    g.rotateX(-Math.PI / 2);
    // PlaneGeometry v=1 at top (-Z after rotX -PI/2), shift so dark edge (v=1 -> local z=-aoWidth/2) sits at z=0
    g.translate(0, 0, aoWidth * 0.5);
    g.rotateY(rotY);
    g.translate(cx, 0.005, cz);
    stripGeos.push(g);
  };

  // Helper: vertical AO grime/shadow strip climbing up wall base from floor
  const addWallBaseSeam = (cx: number, cz: number, length: number, rotY: number) => {
    const g = new THREE.PlaneGeometry(length, wallAoHeight);
    // Flip V so dark edge (v=1) is at bottom (y=0)
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    g.translate(0, wallAoHeight * 0.5, 0.012);
    g.rotateY(rotY);
    g.translate(cx, 0, cz);
    stripGeos.push(g);
  };

  for (const r of UMBRA9_ROOMS) {
    // West wall (x = minX, faces +X -> rotY = +PI/2)
    for (const seg of splitSegments(r.minZ, r.maxZ, gapsOnWall(r, "x", r.minX))) {
      const len = seg.max - seg.min;
      const mid = (seg.min + seg.max) * 0.5;
      addFloorSeam(r.minX, mid, len, Math.PI / 2);
      addWallBaseSeam(r.minX, mid, len, Math.PI / 2);
    }
    // East wall (x = maxX, faces -X -> rotY = -PI/2)
    for (const seg of splitSegments(r.minZ, r.maxZ, gapsOnWall(r, "x", r.maxX))) {
      const len = seg.max - seg.min;
      const mid = (seg.min + seg.max) * 0.5;
      addFloorSeam(r.maxX, mid, len, -Math.PI / 2);
      addWallBaseSeam(r.maxX, mid, len, -Math.PI / 2);
    }
    // South wall (z = minZ, faces +Z -> rotY = 0)
    for (const seg of splitSegments(r.minX, r.maxX, gapsOnWall(r, "z", r.minZ))) {
      const len = seg.max - seg.min;
      const mid = (seg.min + seg.max) * 0.5;
      addFloorSeam(mid, r.minZ, len, 0);
      addWallBaseSeam(mid, r.minZ, len, 0);
    }
    // North wall (z = maxZ, faces -Z -> rotY = PI)
    for (const seg of splitSegments(r.minX, r.maxX, gapsOnWall(r, "z", r.maxZ))) {
      const len = seg.max - seg.min;
      const mid = (seg.min + seg.max) * 0.5;
      addFloorSeam(mid, r.maxZ, len, Math.PI);
      addWallBaseSeam(mid, r.maxZ, len, Math.PI);
    }
  }

  if (stripGeos.length > 0) {
    const mergedStrips = mergeGeometries(stripGeos, false);
    stripGeos.forEach((g) => g.dispose());
    const stripsMesh = new THREE.Mesh(mergedStrips, edgeMat);
    stripsMesh.name = "contact-ao-wall-seams";
    stripsMesh.renderOrder = 2;
    group.add(stripsMesh);
  }

  // Radial contact AO under every prop crate, cryo tube, generator turbine, and lab bench
  const radialSpots: Array<{ x: number; z: number; sx: number; sz: number }> = [];
  for (const p of PROP_FOOTPRINTS) {
    radialSpots.push({
      x: (p.minX + p.maxX) * 0.5,
      z: (p.minZ + p.maxZ) * 0.5,
      sx: (p.maxX - p.minX) * 1.45,
      sz: (p.maxZ - p.minZ) * 1.45,
    });
  }
  // Extra hero contact shadows under bay cryo tubes, power turbines, lab specimen vats & benches
  const extraSpots: Array<[number, number, number, number]> = [
    [-7.6, -6.0, 2.2, 2.2], [-7.6, 5.8, 2.2, 2.2], [7.6, 5.8, 2.2, 2.2], [7.6, -5.8, 2.2, 2.2],
    [22.5, -4.8, 5.6, 3.0], [22.5, 4.8, 5.6, 3.0], [28.0, 5.8, 2.4, 2.4],
    [20.4, 28.4, 3.6, 3.2], [18.4, 20.2, 2.6, 2.2], [25.0, 21.0, 3.8, 2.6], [15.0, 27.0, 2.8, 2.8],
    [28.5, 28.0, 2.8, 2.8], [22.0, 24.0, 4.0, 3.0],
  ];
  for (const [x, z, sx, sz] of extraSpots) {
    radialSpots.push({ x, z, sx, sz });
  }

  const discGeo = new THREE.PlaneGeometry(1, 1);
  discGeo.rotateX(-Math.PI / 2);
  const radialInst = new THREE.InstancedMesh(discGeo, radialMat, radialSpots.length);
  radialInst.name = "contact-ao-prop-bases";
  radialInst.renderOrder = 2;
  const dummy = new THREE.Object3D();
  radialSpots.forEach((sp, i) => {
    dummy.position.set(sp.x, 0.007, sp.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(sp.sx, 1, sp.sz);
    dummy.updateMatrix();
    radialInst.setMatrixAt(i, dummy.matrix);
  });
  radialInst.instanceMatrix.needsUpdate = true;
  group.add(radialInst);

  return group;
}

// ---------------------------------------------------------------------------
// Wet Puddle Specular Patches
// ---------------------------------------------------------------------------

function buildWetPuddles(alphaMap: THREE.CanvasTexture, normalMap: THREE.CanvasTexture): THREE.InstancedMesh {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x0b1218,
    alphaMap,
    normalMap,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughness: 0.085,
    metalness: 0.16,
    envMapIntensity: 1.65,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  // Carefully placed under leaking pipes, cryo tubes, doorways, turbines, and lab vats
  const puddles: Array<[number, number, number, number, number]> = [
    // Containment Bay (x, z, sx, sz, rotY)
    [-0.4, -1.8, 3.8, 2.9, 0.3],
    [3.8, -0.6, 3.2, 2.4, 1.1],
    [-5.4, 2.4, 3.4, 2.6, 2.2],
    [5.8, 4.4, 2.9, 2.2, 0.8],
    [-1.2, 6.2, 3.6, 2.5, 1.7],
    [8.2, 0.2, 2.8, 2.2, 0.4],
    // East Conduit
    [12.8, 0.3, 2.6, 1.8, 0.2],
    // Generator Substation (oil-slick wet patches)
    [19.2, 1.6, 3.6, 2.5, 0.7],
    [23.5, -1.4, 4.0, 2.8, 1.9],
    [26.8, -3.2, 3.0, 2.3, 0.5],
    [21.0, 5.2, 2.8, 2.1, 2.5],
    // Military Lab (bio-fluid / condensed water puddles)
    [16.2, 21.8, 3.6, 2.8, 0.6],
    [22.4, 23.2, 4.2, 3.0, 1.4],
    [26.5, 20.6, 3.2, 2.4, 2.3],
    [19.6, 27.0, 3.4, 2.4, 0.9],
    [28.0, 27.6, 3.0, 2.2, 1.8],
    // Archives
    [-4.0, 23.5, 3.4, 2.5, 0.5],
    [-0.5, 28.0, 2.8, 2.2, 1.6],
  ];

  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const inst = new THREE.InstancedMesh(geo, mat, puddles.length);
  inst.name = "unreal-wet-puddles";
  inst.receiveShadow = true;
  inst.renderOrder = 3;

  const dummy = new THREE.Object3D();
  puddles.forEach(([x, z, sx, sz, rot], i) => {
    dummy.position.set(x, 0.011, z);
    dummy.rotation.set(0, rot, 0);
    dummy.scale.set(sx, 1, sz);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  });
  inst.instanceMatrix.needsUpdate = true;
  return inst;
}

// ---------------------------------------------------------------------------
// Hanging Catenary Cables & Overhead Conduits (Merged Single Draw Call)
// ---------------------------------------------------------------------------

function buildHangingCables(): THREE.Mesh {
  const cableMat = new THREE.MeshStandardMaterial({
    color: 0x161a1f,
    roughness: 0.58,
    metalness: 0.25,
    envMapIntensity: 1.1,
  });

  const spans: Array<[THREE.Vector3, THREE.Vector3, number, number]> = [
    // Containment Bay sagging ceiling power cables
    [new THREE.Vector3(-9.6, 4.1, -6.5), new THREE.Vector3(-4.2, 4.3, -2.0), 0.85, 0.028],
    [new THREE.Vector3(-9.6, 3.9, -6.2), new THREE.Vector3(-4.2, 4.2, -1.8), 1.08, 0.020],
    [new THREE.Vector3(4.5, 4.35, -8.8), new THREE.Vector3(9.6, 3.7, -3.2), 0.92, 0.026],
    [new THREE.Vector3(-3.0, 4.4, 2.5), new THREE.Vector3(4.8, 4.35, 6.2), 0.78, 0.030],
    [new THREE.Vector3(-8.5, 3.8, 5.2), new THREE.Vector3(-2.5, 4.35, 9.4), 0.95, 0.024],
    [new THREE.Vector3(9.6, 3.5, 2.6), new THREE.Vector3(5.2, 4.3, 8.8), 0.82, 0.024],
    // Broken loose dangling cable near west bay wall
    [new THREE.Vector3(-7.4, 4.4, -3.0), new THREE.Vector3(-6.8, 1.9, -2.6), 0.35, 0.022],
    // Generator Substation heavy power feeder loops
    [new THREE.Vector3(16.4, 4.6, -5.8), new THREE.Vector3(22.4, 4.8, -3.2), 1.05, 0.036],
    [new THREE.Vector3(16.4, 4.4, -5.5), new THREE.Vector3(22.4, 4.6, -2.9), 1.28, 0.026],
    [new THREE.Vector3(22.8, 4.7, 3.2), new THREE.Vector3(29.6, 4.1, 6.2), 0.95, 0.034],
    [new THREE.Vector3(18.0, 4.8, 5.6), new THREE.Vector3(26.2, 4.7, -1.8), 1.15, 0.030],
    [new THREE.Vector3(27.8, 4.6, -6.4), new THREE.Vector3(24.0, 3.4, -2.2), 0.70, 0.028],
    // Military Lab overhead bio-conduits & dangling umbilical cables
    [new THREE.Vector3(12.4, 4.5, 19.0), new THREE.Vector3(18.8, 4.6, 22.4), 0.90, 0.028],
    [new THREE.Vector3(18.8, 4.6, 22.4), new THREE.Vector3(25.8, 4.5, 19.4), 0.85, 0.028],
    [new THREE.Vector3(21.2, 4.6, 28.4), new THREE.Vector3(29.8, 4.1, 24.5), 1.02, 0.032],
    [new THREE.Vector3(14.5, 4.5, 29.5), new THREE.Vector3(20.4, 4.5, 26.8), 0.82, 0.024],
    [new THREE.Vector3(25.0, 4.5, 26.2), new THREE.Vector3(25.4, 2.3, 25.8), 0.25, 0.022],
  ];

  const geos: THREE.BufferGeometry[] = [];
  for (const [p0, p1, sag, radius] of spans) {
    const mid = p0.clone().add(p1).multiplyScalar(0.5);
    mid.y -= sag;
    const curve = new THREE.QuadraticBezierCurve3(p0, mid, p1);
    const tube = new THREE.TubeGeometry(curve, 12, radius, 6, false);
    geos.push(tube);
  }

  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  const mesh = new THREE.Mesh(merged, cableMat);
  mesh.name = "unreal-hanging-cables";
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  return mesh;
}

// ---------------------------------------------------------------------------
// Grime / Blood / Oil / Scorch Decals + Brass Shell Casings + Concrete Rubble
// ---------------------------------------------------------------------------

function buildDecalsAndDebris(lib: FacilityTextureLibrary, quality: RealismQuality): THREE.Group {
  const group = new THREE.Group();
  group.name = "unreal-decals-and-debris";
  const rand = mulberry32(42069);

  // 1. Floor grime, oil, scorch, and blood decals using 01-pbr-textures decals
  const decalConfigs: Array<{
    id: "dirt" | "scorch" | "blood" | "oil";
    spots: Array<[number, number, number, number]>; // x, z, size, rot
    opacity: number;
    roughness: number;
  }> = [
    {
      id: "blood",
      opacity: 0.82,
      roughness: 0.16,
      spots: [
        [-0.8, -6.2, 2.1, 0.4], [1.4, -3.5, 1.8, 1.7], [-6.8, -0.4, 2.4, 0.9],
        [4.5, 1.8, 1.9, 2.5], [8.4, -1.2, 2.0, 0.3],
        [18.2, -0.8, 1.7, 1.2], [25.0, 0.4, 1.9, 2.1],
        [18.5, 23.0, 2.3, 0.6], [23.8, 25.4, 2.0, 1.9], [21.5, 30.2, 2.2, 0.2],
      ],
    },
    {
      id: "oil",
      opacity: 0.78,
      roughness: 0.12,
      spots: [
        [-4.2, -4.4, 2.5, 0.5], [3.2, 4.2, 2.2, 1.4],
        [20.2, -3.4, 3.0, 0.3], [24.0, 3.2, 3.2, 1.8], [27.4, -1.5, 2.6, 2.4], [17.8, 2.8, 2.4, 0.9],
        [15.4, 24.5, 2.4, 1.1], [27.2, 22.8, 2.6, 0.4],
      ],
    },
    {
      id: "scorch",
      opacity: 0.72,
      roughness: 0.95,
      spots: [
        [0.4, -8.5, 2.4, 0.2], [-8.2, 1.2, 2.1, 1.3], [6.4, -4.8, 2.0, 2.0],
        [22.0, 0.2, 2.8, 0.7], [26.2, 4.4, 2.4, 1.9],
        [20.4, 27.2, 2.6, 0.4], [24.8, 19.2, 2.2, 2.2],
      ],
    },
    {
      id: "dirt",
      opacity: 0.68,
      roughness: 0.96,
      spots: [
        [-2.8, -1.2, 3.4, 0.8], [2.4, -6.4, 3.0, 1.5], [-6.2, 6.4, 3.2, 2.1], [6.8, 6.8, 3.0, 0.3],
        [18.8, -5.6, 3.2, 1.1], [27.5, 5.2, 3.0, 0.5], [23.2, -5.4, 3.4, 2.3],
        [14.2, 18.8, 3.2, 0.7], [29.0, 29.0, 3.0, 1.6], [22.0, 17.8, 3.2, 2.5],
      ],
    },
  ];

  const planeGeo = new THREE.PlaneGeometry(1, 1);
  planeGeo.rotateX(-Math.PI / 2);

  for (const cfg of decalConfigs) {
    const mat = createDecalMaterial(lib.decals[cfg.id], {
      opacity: cfg.opacity,
      roughness: cfg.roughness,
    });
    mat.polygonOffsetFactor = -4;
    const inst = new THREE.InstancedMesh(planeGeo, mat, cfg.spots.length);
    inst.name = `unreal-decal-${cfg.id}`;
    inst.receiveShadow = true;
    inst.renderOrder = 4;
    const dummy = new THREE.Object3D();
    cfg.spots.forEach(([x, z, sz, rot], i) => {
      dummy.position.set(x, 0.015, z);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.set(sz, 1, sz);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  // 2. Instanced metallic brass shell casings scattered near combat choke points
  const casingCount = quality === "desktop" ? 260 : 120;
  const casingGeo = new THREE.CylinderGeometry(0.008, 0.009, 0.042, 6);
  casingGeo.rotateZ(Math.PI / 2);
  const casingMat = new THREE.MeshStandardMaterial({
    color: 0xdcb45a,
    metalness: 0.95,
    roughness: 0.22,
    envMapIntensity: 2.0,
  });
  const casings = new THREE.InstancedMesh(casingGeo, casingMat, casingCount);
  casings.name = "unreal-shell-casings";
  const clusters: Array<[number, number, number]> = [
    [0, -7.2, 2.6], [-7.4, 0.2, 2.4], [1.2, -1.5, 3.2], [5.8, -1.2, 2.6],
    [19.5, 0.2, 2.8], [24.2, -0.8, 2.5], [27.0, 0.6, 2.2],
    [19.5, 22.8, 3.0], [22.2, 29.4, 2.6], [26.0, 23.0, 2.5],
  ];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < casingCount; i++) {
    const [cx, cz, spread] = clusters[i % clusters.length]!;
    const a = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * spread;
    dummy.position.set(cx + Math.cos(a) * rad, 0.012, cz + Math.sin(a) * rad);
    dummy.rotation.set(0, rand() * Math.PI * 2, (rand() - 0.5) * 0.15);
    const sc = 0.85 + rand() * 0.45;
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    casings.setMatrixAt(i, dummy.matrix);
  }
  casings.instanceMatrix.needsUpdate = true;
  group.add(casings);

  // 3. Scattered concrete rubble chunks along walls & barricades
  const rubbleCount = quality === "desktop" ? 160 : 80;
  const rubbleGeo = new THREE.DodecahedronGeometry(0.085, 0);
  const rubbleMat = createFacilityMaterial(lib.sets.concreteFloor, {
    color: 0x626970,
    roughness: 0.94,
    metalness: 0.08,
  });
  const rubble = new THREE.InstancedMesh(rubbleGeo, rubbleMat, rubbleCount);
  rubble.name = "unreal-concrete-rubble";
  rubble.castShadow = true;
  rubble.receiveShadow = true;
  const rubbleSpots: Array<[number, number, number]> = [
    [0, -9.2, 2.2], [-9.2, 0, 2.2], [8.8, -5.5, 2.0], [-7.5, 7.8, 2.2],
    [17.2, -6.5, 2.2], [29.0, 0.4, 2.2], [22.0, -6.8, 2.0],
    [13.4, 18.2, 2.2], [22.0, 31.0, 2.4], [30.6, 25.0, 2.2],
  ];
  for (let i = 0; i < rubbleCount; i++) {
    const [rx, rz, sp] = rubbleSpots[i % rubbleSpots.length]!;
    const a = rand() * Math.PI * 2;
    const rad = rand() * sp;
    const sx = 0.5 + rand() * 1.3;
    const sy = 0.35 + rand() * 0.7;
    const sz = 0.5 + rand() * 1.3;
    dummy.position.set(rx + Math.cos(a) * rad, 0.03 * sy, rz + Math.sin(a) * rad);
    dummy.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    rubble.setMatrixAt(i, dummy.matrix);
  }
  rubble.instanceMatrix.needsUpdate = true;
  group.add(rubble);

  return group;
}

// ---------------------------------------------------------------------------
// Volumetric Light Cones & Foreground Dust Motes (Soft Radial Sprites)
// ---------------------------------------------------------------------------

function buildVolumetricAtmosphereExtras(
  coneTex: THREE.CanvasTexture,
  moteSprite: THREE.CanvasTexture,
  quality: RealismQuality
): { group: THREE.Group; dustPoints: THREE.Points } {
  const group = new THREE.Group();
  group.name = "unreal-volumetric-extras";

  // Soft downward light cones under key hero overhead fixtures
  const cones: Array<{ x: number; y: number; z: number; h: number; rTop: number; rBot: number; color: number; opacity: number }> = [
    // Bay
    { x: -1.5, y: 4.45, z: -2.5, h: 4.1, rTop: 0.35, rBot: 2.3, color: 0x8adce8, opacity: 0.13 },
    { x: 3.6, y: 4.45, z: 2.2, h: 4.1, rTop: 0.35, rBot: 2.2, color: 0xb0eee2, opacity: 0.12 },
    { x: 7.4, y: 4.35, z: -5.4, h: 3.9, rTop: 0.25, rBot: 1.8, color: 0xffa654, opacity: 0.11 },
    // Power Substation
    { x: 22.4, y: 4.85, z: -0.5, h: 4.5, rTop: 0.4, rBot: 2.6, color: 0xffbe72, opacity: 0.15 },
    { x: 26.2, y: 4.85, z: 2.8, h: 4.5, rTop: 0.35, rBot: 2.2, color: 0xff9e44, opacity: 0.12 },
    { x: 18.8, y: 4.85, z: -3.8, h: 4.5, rTop: 0.3, rBot: 2.0, color: 0x6ce8ff, opacity: 0.10 },
    // Military Lab
    { x: 21.6, y: 4.65, z: 24.4, h: 4.3, rTop: 0.4, rBot: 2.5, color: 0x8ae8ff, opacity: 0.14 },
    { x: 17.8, y: 4.65, z: 21.2, h: 4.3, rTop: 0.35, rBot: 2.1, color: 0x6ef2c4, opacity: 0.12 },
    { x: 26.8, y: 4.65, z: 26.2, h: 4.3, rTop: 0.35, rBot: 2.2, color: 0x9cdfff, opacity: 0.12 },
  ];

  void coneTex;
  for (const c of cones) {
    const geo = new THREE.CylinderGeometry(c.rTop, c.rBot, c.h, 24, 1, true);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(c.color) },
        uOpacity: { value: c.opacity * 0.62 },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec3 V = normalize(vViewPos);
          float fresnel = pow(abs(dot(normalize(vNormalView), V)), 2.4);
          float vertical = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
          float topBoost = mix(0.25, 1.0, vUv.y);
          float alpha = fresnel * vertical * topBoost * uOpacity;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(c.x, c.y - c.h * 0.5, c.z);
    m.renderOrder = 6;
    group.add(m);
  }

  // Drifting volumetric dust motes across Bay, Power, and Lab
  const moteCount = quality === "desktop" ? 540 : 240;
  const positions = new Float32Array(moteCount * 3);
  const colors = new Float32Array(moteCount * 3);
  const rand = mulberry32(99001);
  const zones: Array<{ minX: number; maxX: number; minZ: number; maxZ: number; h: number; tint: THREE.Color }> = [
    { minX: -9, maxX: 9, minZ: -9, maxZ: 9, h: 4.2, tint: new THREE.Color(0xbceef4) },
    { minX: 17, maxX: 29, minZ: -7, maxZ: 7, h: 4.5, tint: new THREE.Color(0xffd7a0) },
    { minX: 13, maxX: 31, minZ: 17, maxZ: 31, h: 4.3, tint: new THREE.Color(0xb4f2e8) },
  ];
  for (let i = 0; i < moteCount; i++) {
    const z = zones[i % zones.length]!;
    positions[i * 3] = z.minX + rand() * (z.maxX - z.minX);
    positions[i * 3 + 1] = 0.25 + rand() * (z.h - 0.5);
    positions[i * 3 + 2] = z.minZ + rand() * (z.maxZ - z.minZ);
    const bright = 0.65 + rand() * 0.35;
    colors[i * 3] = z.tint.r * bright;
    colors[i * 3 + 1] = z.tint.g * bright;
    colors[i * 3 + 2] = z.tint.b * bright;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  dustGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const dustMat = new THREE.PointsMaterial({
    size: quality === "desktop" ? 0.085 : 0.075,
    map: moteSprite,
    vertexColors: true,
    transparent: true,
    opacity: 0.48,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  dustPoints.name = "unreal-dust-motes";
  dustPoints.renderOrder = 7;
  group.add(dustPoints);

  return { group, dustPoints };
}

// ---------------------------------------------------------------------------
// Hero Room Lighting Rig (Single Active Shadow SpotLight + Crisp Practical Fills)
// ---------------------------------------------------------------------------

export interface HeroLightPreset {
  spotPos: [number, number, number];
  spotTarget: [number, number, number];
  spotColor: number;
  spotIntensity: number;
  spotAngle: number;
  spotPenumbra: number;
  fillPos: [number, number, number];
  fillColor: number;
  fillIntensity: number;
  rimPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
}

export const ROOM_LIGHT_PRESETS: Record<"bay" | "power" | "lab", HeroLightPreset> = {
  bay: {
    spotPos: [-0.8, 4.35, -1.6],
    spotTarget: [2.2, 0.0, 1.6],
    spotColor: 0xb8eef5,
    spotIntensity: 36,
    spotAngle: Math.PI * 0.44,
    spotPenumbra: 0.72,
    fillPos: [6.8, 2.8, -5.0],
    fillColor: 0xff8a3d,
    fillIntensity: 18,
    rimPos: [-6.5, 2.6, 5.5],
    rimColor: 0x3be0f5,
    rimIntensity: 18,
  },
  power: {
    spotPos: [22.2, 4.75, -1.0],
    spotTarget: [23.8, 0.2, 1.5],
    spotColor: 0xffc070,
    spotIntensity: 42,
    spotAngle: Math.PI * 0.45,
    spotPenumbra: 0.70,
    fillPos: [18.4, 3.0, -4.4],
    fillColor: 0x56d8ff,
    fillIntensity: 16,
    rimPos: [27.5, 2.8, 5.2],
    rimColor: 0xff6e2e,
    rimIntensity: 20,
  },
  lab: {
    spotPos: [21.5, 4.55, 24.0],
    spotTarget: [23.2, 0.3, 25.5],
    spotColor: 0xb8eeff,
    spotIntensity: 38,
    spotAngle: Math.PI * 0.45,
    spotPenumbra: 0.70,
    fillPos: [17.4, 2.6, 21.0],
    fillColor: 0x4ef2b8,
    fillIntensity: 18,
    rimPos: [28.2, 2.8, 28.0],
    rimColor: 0xff5a4a,
    rimIntensity: 14,
  },
};

// ---------------------------------------------------------------------------
// Main Unified Builder: createUmbra9RealismShowcase
// ---------------------------------------------------------------------------

export interface Umbra9RealismHandle {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  atmosphere: AtmosphereSystem;
  post: PostEffects;
  bay: BayConduitsHandle;
  rooms: RoomsArchitecture;
  lore: LoreProps;
  applyRoomHeroLight(room: "bay" | "power" | "lab"): void;
  setQuality(quality: RealismQuality): void;
  update(dt: number, elapsed: number, opts: { power: boolean; event?: AtmosphereEvent; headlamp?: boolean }): void;
  render(): void;
  telemetry(): {
    drawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
    bayStats: ReturnType<BayConduitsHandle["stats"]>;
    roomsStats: ReturnType<RoomsArchitecture["stats"]>;
    loreStats: ReturnType<LoreProps["stats"]>;
  };
  dispose(): void;
}

export function createUmbra9RealismShowcase(
  renderer: THREE.WebGLRenderer,
  quality: RealismQuality = "desktop"
): Umbra9RealismHandle {
  const isDesktop = quality === "desktop";

  // 1. Renderer Unreal-grade baseline
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05080c);

  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 95);

  // 2. PMREMGenerator + RoomEnvironment IBL (~0.35-0.38 intensity)
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.36;
  pmrem.dispose();

  // 3. PBR Texture Library (512 desktop / 256 mobile)
  const lib = createFacilityTextureLibrary({
    size: isDesktop ? 512 : 256,
    anisotropy: isDesktop ? 8 : 4,
    renderer,
  });

  // 4. Unified Umbra-9 Shell + All Existing Staged Modules
  const shell = buildUmbra9Shell(lib);
  scene.add(shell);

  const bayPalette = buildBayPalette(lib);
  const bay = buildBayConduits({
    palette: bayPalette,
    detail: isDesktop ? "high" : "balanced",
  });
  bay.root.traverse((o: THREE.Object3D) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  // Slightly ajar east door & damaged barricades for atmospheric silhouette depth
  bay.setBarricadeBoards("b-bay-s", 4);
  bay.setBarricadeBoards("b-bay-w", 3);
  scene.add(bay.root);

  const roomsPalette = buildRoomsPalette(lib);
  const rooms = buildRoomsArchitecture({
    palette: roomsPalette,
    detail: isDesktop ? "high" : "balanced",
    dressShell: true,
  });
  rooms.root.traverse((o: THREE.Object3D) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  scene.add(rooms.root);

  const lore = buildLoreProps({
    detail: isDesktop ? "high" : "balanced",
    powerOn: false,
  });
  scene.add(lore.root);

  // 5. Unreal-Style Depth Layers (Contact AO, Wet Puddles, Hanging Cables, Decals & Debris, Dust Motes)
  const edgeAoTex = createEdgeAoTexture();
  const radialAoTex = createRadialAoTexture();
  const contactAo = buildContactAoLayer(edgeAoTex, radialAoTex);
  scene.add(contactAo);

  const puddleTex = createWetPuddleTextures();
  const puddles = buildWetPuddles(puddleTex.alphaMap, puddleTex.normalMap);
  scene.add(puddles);

  const cables = buildHangingCables();
  scene.add(cables);

  const decalsDebris = buildDecalsAndDebris(lib, quality);
  scene.add(decalsDebris);

  const coneTex = createLightConeTexture();
  const moteSprite = makeSoftSprite(64, 0.15);
  const volumetric = buildVolumetricAtmosphereExtras(coneTex, moteSprite, quality);
  scene.add(volumetric.group);

  // 6. AtmosphereSystem (disable its own shadowKey so our dedicated hero shadow SpotLight owns the shadow slot cleanly)
  const atmosphere = new AtmosphereSystem(scene, camera, renderer, {
    quality: isDesktop ? "high" : "mobile",
    shadows: false,
    fixtureMeshes: true,
  });
  // Replace AtmosphereSystem's hard-edged ConeGeometry shafts with our Fresnel-faded volumetric shafts
  atmosphere.root.traverse((o: THREE.Object3D) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.geometry && m.geometry.type === "ConeGeometry") {
      m.scale.set(0, 0, 0);
      m.visible = false;
    }
  });

  // 7. Dedicated Room Hero Shadow-Casting SpotLight + Practical Fill & Rim
  const heroSpot = new THREE.SpotLight(0xb8eef5, 58, 26, Math.PI * 0.44, 0.62, 2);
  heroSpot.castShadow = true;
  const shadowSize = isDesktop ? 2048 : 1024;
  heroSpot.shadow.mapSize.set(shadowSize, shadowSize);
  heroSpot.shadow.radius = 3;
  heroSpot.shadow.bias = -0.0005;
  heroSpot.shadow.normalBias = 0.025;
  heroSpot.shadow.camera.near = 0.4;
  heroSpot.shadow.camera.far = 24;
  scene.add(heroSpot);
  scene.add(heroSpot.target);

  const heroFill = new THREE.PointLight(0xff8a3d, 24, 18, 2);
  const heroRim = new THREE.PointLight(0x3be0f5, 22, 18, 2);
  scene.add(heroFill);
  scene.add(heroRim);

  const applyRoomHeroLight = (room: "bay" | "power" | "lab") => {
    const p = ROOM_LIGHT_PRESETS[room];
    heroSpot.position.set(...p.spotPos);
    heroSpot.target.position.set(...p.spotTarget);
    heroSpot.target.updateMatrixWorld();
    heroSpot.color.setHex(p.spotColor);
    heroSpot.intensity = p.spotIntensity;
    heroSpot.angle = p.spotAngle;
    heroSpot.penumbra = p.spotPenumbra;

    heroFill.position.set(...p.fillPos);
    heroFill.color.setHex(p.fillColor);
    heroFill.intensity = p.fillIntensity;

    heroRim.position.set(...p.rimPos);
    heroRim.color.setHex(p.rimColor);
    heroRim.intensity = p.rimIntensity;
  };
  applyRoomHeroLight("bay");

  // 8. PostEffects (ACESFilmic + UnrealBloomPass + Film Grain + Vignette)
  const post = new PostEffects(renderer, scene, camera, {
    quality: isDesktop ? "high" : "mobile",
    exposure: 1.02,
  });

  const setQuality = (next: RealismQuality) => {
    const desktop = next === "desktop";
    const sSize = desktop ? 2048 : 1024;
    if (heroSpot.shadow.mapSize.x !== sSize) {
      heroSpot.shadow.mapSize.set(sSize, sSize);
      heroSpot.shadow.map?.dispose();
      heroSpot.shadow.map = null;
    }
    atmosphere.setQuality(desktop ? "high" : "mobile");
    post.setQuality(desktop ? "high" : "mobile");
    rooms.setDetail(desktop ? "high" : "balanced");
  };

  const update = (
    dt: number,
    elapsed: number,
    opts: { power: boolean; event?: AtmosphereEvent; headlamp?: boolean }
  ) => {
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    const yaw = Math.atan2(-dir.x, -dir.z);
    const pitch = Math.asin(Math.max(-1, Math.min(1, dir.y)));

    atmosphere.update({
      dt,
      time: elapsed,
      x: camera.position.x,
      y: camera.position.y,
      z: camera.position.z,
      yaw,
      pitch,
      speed: 0,
      power: opts.power,
      event: opts.event ?? "none",
      headlamp: opts.headlamp ?? true,
    });

    bay.update(elapsed);
    rooms.update(dt, elapsed, opts.power, opts.power ? 2 : 0, {
      reliquaryActive: opts.power,
      powerDip: opts.event === "powerdip",
    });
    lore.setPower(opts.power);
    lore.sync({ power: opts.power, powerDip: opts.event === "powerdip" }, dt, elapsed);
    lore.root.traverse((o: THREE.Object3D) => {
      if (o.name === "lore-flashlight-beam") {
        const m = o as THREE.Mesh;
        const mat = m.material as THREE.MeshBasicMaterial;
        if (mat && "opacity" in mat) mat.opacity = 0.22;
      }
    });

    // Subtle slow drift on foreground volumetric dust motes
    volumetric.dustPoints.position.y = Math.sin(elapsed * 0.35) * 0.08;
    volumetric.dustPoints.position.x = Math.cos(elapsed * 0.22) * 0.06;

    post.update(dt, {
      health: 100,
      maxHealth: 100,
      hurtT: 0,
      ads: 0,
    });
  };

  let lastSceneDrawCalls = 0;
  let lastSceneTriangles = 0;

  const render = () => {
    // Measure exact scene pass draw calls & triangles before EffectComposer fullscreen quad
    renderer.render(scene, camera);
    lastSceneDrawCalls = renderer.info.render.calls;
    lastSceneTriangles = renderer.info.render.triangles;
    post.render();
  };

  const telemetry = () => ({
    drawCalls: lastSceneDrawCalls,
    triangles: lastSceneTriangles,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    bayStats: bay.stats(),
    roomsStats: rooms.stats(),
    loreStats: lore.stats(),
  });

  const dispose = () => {
    post.dispose();
    atmosphere.dispose();
    bay.dispose();
    rooms.dispose();
    lore.dispose();
    envTex.dispose();
    edgeAoTex.dispose();
    radialAoTex.dispose();
    puddleTex.alphaMap.dispose();
    puddleTex.normalMap.dispose();
    coneTex.dispose();
    moteSprite.dispose();
    lib.dispose();
  };

  return {
    scene,
    camera,
    renderer,
    atmosphere,
    post,
    bay,
    rooms,
    lore,
    applyRoomHeroLight,
    setQuality,
    update,
    render,
    telemetry,
    dispose,
  };
}
