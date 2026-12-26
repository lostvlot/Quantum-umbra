// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead
 * Procedural multi-part zombie rigs + animation controller (Agent 4, AAA swarm).
 *
 * Drop-in module: copy to src/render/zombieModels.ts. Depends only on "three".
 *
 * Conventions (match the live game):
 *  - Rigs are authored in metres, feet on y = 0, facing local -Z.
 *    ai.ts sets enemy.yaw = atan2(-move.x, -move.z), so group.rotation.y = enemy.yaw
 *    makes the rig face its direction of travel. Do not add Math.PI.
 *  - Head centre sits on the gameplay headshot sphere:
 *      centre = (enemy.x, enemy.y + height * 0.86, enemy.z)
 *      radius = max(0.22, radius * 0.72)
 *    (sim.ts hitscan). Body sphere centre = height * 0.48, radius = radius * 1.25.
 *  - Geometries and template materials are cached and shared by every rig.
 *    Each rig clones the materials it uses so hit flashes, Phantom flicker and
 *    death fades never bleed between zombies.
 */

import * as THREE from "three";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type ZombieArchetype =
  | "drudge"
  | "skitter"
  | "stalker"
  | "spitter"
  | "brute"
  | "cryomancer"
  | "warden"
  | "phantom"
  | "sovereign"
  | "bloom"
  | "latch";

export type ZombieAnimState =
  | "idle"
  | "walk"
  | "sprint"
  | "attack"
  | "spit"
  | "hit"
  | "headshot"
  | "stagger"
  | "death"
  | "roar"
  | "slam";

export type ZombieDetail = "low" | "balanced" | "high";

/** Minimal shape of the game's Enemy (src/game/types.ts) needed for animation. */
export interface EnemyLike {
  id: number;
  classId: string;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  state: string;
  attackT: number;
  staggerT: number;
  alive?: boolean;
}

export interface ZombieAnimInput {
  /** Explicit animation state. Overrides inference from aiState / speed. */
  anim?: ZombieAnimState;
  /** Game AI state: approach | breach | chase | flank | investigate | search | attack | spit | stagger | dead */
  aiState?: string;
  /** Horizontal speed in m/s. Inferred from position deltas when omitted. */
  speed?: number;
  hp?: number;
  maxHp?: number;
  attackT?: number;
  staggerT?: number;
  alive?: boolean;
  /** Simulation time, used for desynchronised idle motion. */
  time?: number;
}

export type ZombieStateArg = ZombieAnimState | ZombieAnimInput | EnemyLike;

export interface ZombieRigOptions {
  detail?: ZombieDetail;
  /** Skin static meshes into one SkinnedMesh per material (default true). false keeps one mesh per part (debug). */
  merge?: boolean;
  /** Stable per-enemy seed (pass enemy.id) for gait variation. */
  seed?: number;
  /** Cast shadows from rig meshes (default false; expensive on mobile). */
  shadows?: boolean;
}

export interface HitSphere {
  /** Local offset from the rig root. */
  x: number;
  y: number;
  z: number;
  radius: number;
}

interface JointPose {
  rx: number;
  ry: number;
  rz: number;
  px: number;
  py: number;
  pz: number;
}

export interface ZombieRig {
  /** Add this to the scene. Position it at (enemy.x, enemy.y, enemy.z), rotation.y = enemy.yaw. */
  readonly root: THREE.Group;
  readonly archetype: ZombieArchetype;
  readonly classId: string;
  readonly height: number;
  readonly radius: number;
  readonly headHit: HitSphere;
  readonly bodyHit: HitSphere;
  readonly joints: Readonly<Record<string, THREE.Object3D>>;
  readonly detail: ZombieDetail;
  anim: ZombieAnimState;
  time: number;
  phase: number;
  seed: number;
  speed: number;
  lastX: number;
  lastZ: number;
  hasLast: boolean;
  lastHp: number;
  lastAttackT: number;
  flash: number;
  flashColor: THREE.Color;
  hitT: number;
  hitHead: boolean;
  attackClock: number;
  staggerClock: number;
  deathT: number;
  deathDone: boolean;
  roarClock: number;
  slamClock: number;
  fade: number;
  flicker: number;
  jawOpen: number;
  disposed: boolean;
  readonly materials: THREE.Material[];
  readonly fadeMaterials: THREE.MeshStandardMaterial[];
  readonly flashMaterials: { mat: THREE.MeshStandardMaterial; base: number; color: THREE.Color }[];
  readonly dynamic: THREE.Object3D[];
  readonly mergedGeometries: THREE.BufferGeometry[];
  readonly rest: Record<string, JointPose>;
}

export interface RigStats {
  meshes: number;
  triangles: number;
  materials: number;
  objects: number;
}

// ---------------------------------------------------------------------------
// Archetype catalogue (dimensions mirror src/game/catalog.ts where the class exists)
// ---------------------------------------------------------------------------

export interface ArchetypeInfo {
  archetype: ZombieArchetype;
  displayName: string;
  /** Game class ids that resolve to this rig. */
  classIds: string[];
  height: number;
  radius: number;
  /** Nominal locomotion speed from the catalog (m/s). */
  speed: number;
  silhouette: string;
  palette: string;
}

type Kind = "flesh" | "cloth" | "armor" | "dark" | "bone" | "glow" | "eye" | "ghost" | "ice";
type DetailLevel = 0 | 1 | 2;

interface Palette {
  flesh: number;
  cloth: number;
  armor: number;
  dark: number;
  bone: number;
  glow: number;
  eye: number;
  accent: number;
}

interface Spec {
  archetype: ZombieArchetype;
  height: number;
  radius: number;
  speed: number;
  palette: Palette;
  ghost?: boolean;
}

const SPECS: Record<ZombieArchetype, Spec> = {
  drudge: {
    archetype: "drudge", height: 1.75, radius: 0.38, speed: 1.85,
    palette: { flesh: 0x8f8a72, cloth: 0x8d9188, armor: 0x4c5248, dark: 0x2a2c28, bone: 0xcfc4a4, glow: 0x9fbf3a, eye: 0xd6e04a, accent: 0xb8a23a },
  },
  skitter: {
    archetype: "skitter", height: 1.55, radius: 0.32, speed: 3.35,
    palette: { flesh: 0xcfc3aa, cloth: 0x6f6a5a, armor: 0x4a463c, dark: 0x24221e, bone: 0xe8e0cc, glow: 0x3fe0ff, eye: 0x7ff4ff, accent: 0x9a9078 },
  },
  stalker: {
    archetype: "stalker", height: 2.15, radius: 0.34, speed: 2.9,
    palette: { flesh: 0x4a4452, cloth: 0x23202a, armor: 0x1b1a22, dark: 0x0e0d12, bone: 0xb8b0c0, glow: 0x8a3cff, eye: 0xc070ff, accent: 0x5a2a8a },
  },
  spitter: {
    archetype: "spitter", height: 1.9, radius: 0.4, speed: 1.55,
    palette: { flesh: 0x5f8f6a, cloth: 0x3d6a62, armor: 0x2e4742, dark: 0x1c2a26, bone: 0xd8d0a8, glow: 0xa8ff1f, eye: 0xc8ff40, accent: 0x78c020 },
  },
  brute: {
    archetype: "brute", height: 2.05, radius: 0.55, speed: 1.2,
    palette: { flesh: 0x6e6258, cloth: 0x3e4448, armor: 0x5a626a, dark: 0x23272b, bone: 0xc8bca0, glow: 0xff6a12, eye: 0xffa040, accent: 0xc8481a },
  },
  cryomancer: {
    archetype: "cryomancer", height: 1.85, radius: 0.4, speed: 1.7,
    palette: { flesh: 0x9fb6c4, cloth: 0xb8ccd6, armor: 0x7f9fb2, dark: 0x3a5060, bone: 0xe4f4ff, glow: 0x7fd8ff, eye: 0xbfeeff, accent: 0xdff6ff },
  },
  warden: {
    archetype: "warden", height: 1.9, radius: 0.46, speed: 1.6,
    palette: { flesh: 0x7a7568, cloth: 0x232a33, armor: 0x2f3a46, dark: 0x14181d, bone: 0xc8bea4, glow: 0xff3020, eye: 0xffc040, accent: 0x3a6cff },
  },
  phantom: {
    archetype: "phantom", height: 1.95, radius: 0.36, speed: 2.4, ghost: true,
    palette: { flesh: 0x8fb8c8, cloth: 0x6f94a8, armor: 0x50707f, dark: 0x2a3c48, bone: 0xd0ecf4, glow: 0x9ffcff, eye: 0xd8ffff, accent: 0xa0e8ff },
  },
  sovereign: {
    archetype: "sovereign", height: 3.1, radius: 0.9, speed: 1.65,
    palette: { flesh: 0x3a2a48, cloth: 0x241a30, armor: 0x1a1224, dark: 0x0c0812, bone: 0xd8cce8, glow: 0xa060ff, eye: 0xf0e0ff, accent: 0x6a3cff },
  },
  bloom: {
    archetype: "bloom", height: 1.7, radius: 0.42, speed: 1.95,
    palette: { flesh: 0x6f9a4a, cloth: 0x5a6a3a, armor: 0x3e4a2c, dark: 0x22301a, bone: 0xd0c8a0, glow: 0x9cff2a, eye: 0xd0ff60, accent: 0x66cc22 },
  },
  latch: {
    archetype: "latch", height: 0.85, radius: 0.4, speed: 2.25,
    palette: { flesh: 0x8a5a3a, cloth: 0x4a3a2c, armor: 0x3a3028, dark: 0x201810, bone: 0xe0d4b8, glow: 0xffb040, eye: 0xffc860, accent: 0x6a4028 },
  },
};

const ALIASES: Record<string, ZombieArchetype> = {
  drudge: "drudge",
  skitter: "skitter",
  stalker: "stalker",
  spitter: "spitter",
  brute: "brute",
  bulwark: "brute",
  cryomancer: "cryomancer",
  cryo: "cryomancer",
  warden: "warden",
  phantom: "phantom",
  sovereign: "sovereign",
  null_sovereign: "sovereign",
  nullsovereign: "sovereign",
  boss: "sovereign",
  bloom: "bloom",
  latch: "latch",
};

export const ZOMBIE_ARCHETYPES: readonly ZombieArchetype[] = [
  "drudge", "skitter", "stalker", "spitter", "brute", "cryomancer", "warden", "phantom", "sovereign", "bloom", "latch",
];

export function resolveArchetype(classId: string): ZombieArchetype {
  return ALIASES[classId.toLowerCase()] ?? "drudge";
}

/** Headshot sphere used by sim.ts hitscan. */
export function headHitSphere(height: number, radius: number): HitSphere {
  return { x: 0, y: height * 0.86, z: 0, radius: Math.max(0.22, radius * 0.72) };
}

export function bodyHitSphere(height: number, radius: number): HitSphere {
  return { x: 0, y: height * 0.48, z: 0, radius: radius * 1.25 };
}

// ---------------------------------------------------------------------------
// Shared caches
// ---------------------------------------------------------------------------

const geoCache = new Map<string, THREE.BufferGeometry>();
const matCache = new Map<string, THREE.MeshStandardMaterial>();

function cachedGeo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    g.userData.shared = true;
    geoCache.set(key, g);
  }
  return g;
}

function detailLevel(detail: ZombieDetail): DetailLevel {
  return detail === "low" ? 0 : detail === "high" ? 2 : 1;
}

const RADIAL = [5, 7, 9] as const;
const SPHERE_W = [7, 9, 12] as const;
const SPHERE_H = [5, 6, 8] as const;

function f3(n: number): string {
  return n.toFixed(3);
}

/** Unit capsule (radius 1, cylinder length 1) along +Y, centred. Scale to size. */
function unitCapsule(d: DetailLevel): THREE.BufferGeometry {
  return cachedGeo("cap" + d, () => new THREE.CapsuleGeometry(1, 1, d === 0 ? 2 : 3, RADIAL[d]));
}

function unitSphere(d: DetailLevel): THREE.BufferGeometry {
  return cachedGeo("sph" + d, () => new THREE.SphereGeometry(1, SPHERE_W[d], SPHERE_H[d]));
}

function unitBox(): THREE.BufferGeometry {
  return cachedGeo("box", () => new THREE.BoxGeometry(1, 1, 1));
}

function unitCone(d: DetailLevel): THREE.BufferGeometry {
  return cachedGeo("cone" + d, () => new THREE.ConeGeometry(1, 1, d === 0 ? 4 : 6));
}

function unitCylinder(d: DetailLevel): THREE.BufferGeometry {
  return cachedGeo("cyl" + d, () => new THREE.CylinderGeometry(1, 1, 1, d === 0 ? 6 : 8));
}

function unitIcosa(d: DetailLevel): THREE.BufferGeometry {
  return cachedGeo("ico" + d, () => new THREE.IcosahedronGeometry(1, d === 2 ? 1 : 0));
}

/** Deterministic hash noise in [-1, 1]. */
function hash3(x: number, y: number, z: number, seed: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/**
 * Organic blob: unit icosahedron displaced by smooth low-frequency noise.
 * Cached by shape parameters, so every zombie of a kind shares one geometry.
 */
function blobGeo(d: DetailLevel, amp: number, seed: number, sx = 1, sy = 1, sz = 1): THREE.BufferGeometry {
  const key = ["blob", d, f3(amp), seed, f3(sx), f3(sy), f3(sz)].join(":");
  return cachedGeo(key, () => {
    const g = new THREE.IcosahedronGeometry(1, d === 0 ? 1 : 2);
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = v.clone().normalize();
      const lump =
        Math.sin(n.x * 3.1 + seed) * Math.sin(n.y * 2.7 - seed * 0.7) * Math.cos(n.z * 3.3 + seed * 1.3) +
        0.35 * hash3(Math.round(n.x * 50), Math.round(n.y * 50), Math.round(n.z * 50), seed);
      const k = 1 + amp * lump;
      pos.setXYZ(i, n.x * k * sx, n.y * k * sy, n.z * k * sz);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    return g;
  });
}

interface MatStyle {
  roughness?: number;
  metalness?: number;
  emissiveIntensity?: number;
  opacity?: number;
  flat?: boolean;
}

function templateMaterial(kind: Kind, color: number, emissive: number, style: MatStyle): THREE.MeshStandardMaterial {
  const key = [kind, color, emissive, style.roughness ?? "", style.metalness ?? "", style.emissiveIntensity ?? "", style.opacity ?? "", style.flat ? 1 : 0].join(":");
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness: style.roughness ?? 0.78,
      metalness: style.metalness ?? 0.08,
      emissive,
      emissiveIntensity: style.emissiveIntensity ?? (emissive !== 0 ? 1 : 0),
      flatShading: style.flat ?? false,
    });
    if (style.opacity !== undefined && style.opacity < 1) {
      m.transparent = true;
      m.opacity = style.opacity;
      m.depthWrite = false;
    }
    m.userData.shared = true;
    matCache.set(key, m);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Rig builder
// ---------------------------------------------------------------------------

interface DynPart {
  obj: THREE.Object3D;
  kind: "shardOrbit" | "crown" | "strip" | "beacon" | "sac" | "core" | "shield" | "fin";
  index: number;
  baseY: number;
  baseRot: number;
}

interface BuildCtx {
  spec: Spec;
  d: DetailLevel;
  rig: ZombieRig;
  mats: Map<string, THREE.MeshStandardMaterial>;
  joints: Record<string, THREE.Object3D>;
  dyn: DynPart[];
  shadows: boolean;
  headAnchor: THREE.Object3D;
}

function material(ctx: BuildCtx, kind: Kind, colorOverride?: number): THREE.MeshStandardMaterial {
  const p = ctx.spec.palette;
  const color = colorOverride ?? (
    kind === "flesh" ? p.flesh :
    kind === "cloth" ? p.cloth :
    kind === "armor" ? p.armor :
    kind === "dark" ? p.dark :
    kind === "bone" ? p.bone :
    kind === "glow" ? p.glow :
    kind === "eye" ? p.eye :
    kind === "ice" ? p.accent :
    p.flesh);
  const key = kind + ":" + color;
  let m = ctx.mats.get(key);
  if (m) return m;
  let style: MatStyle = {};
  let emissive = 0;
  switch (kind) {
    case "flesh": style = { roughness: 0.82, metalness: 0.02 }; break;
    case "cloth": style = { roughness: 0.92, metalness: 0.0 }; break;
    case "armor": style = { roughness: 0.48, metalness: 0.62 }; break;
    case "dark": style = { roughness: 0.7, metalness: 0.2 }; break;
    case "bone": style = { roughness: 0.55, metalness: 0.05 }; break;
    case "glow": emissive = color; style = { roughness: 0.4, emissiveIntensity: 1.6 }; break;
    case "eye": emissive = color; style = { roughness: 0.3, emissiveIntensity: 2.6 }; break;
    case "ice": emissive = color; style = { roughness: 0.2, metalness: 0.1, emissiveIntensity: 0.55, flat: true, opacity: 0.85 }; break;
    case "ghost": emissive = p.glow; style = { roughness: 0.6, emissiveIntensity: 0.35, opacity: 0.55 }; break;
  }
  if (ctx.spec.ghost && kind !== "eye" && kind !== "glow" && kind !== "ice") {
    style = { ...style, opacity: kind === "bone" ? 0.7 : 0.52, emissiveIntensity: 0.3 };
    emissive = p.glow;
  }
  const tpl = templateMaterial(ctx.spec.ghost && kind !== "eye" && kind !== "glow" ? "ghost" : kind, color, emissive, style);
  m = tpl.clone();
  m.userData.shared = false;
  m.userData.baseOpacity = m.opacity;
  m.userData.baseTransparent = m.transparent;
  ctx.mats.set(key, m);
  ctx.rig.materials.push(m);
  ctx.rig.fadeMaterials.push(m);
  if (kind === "flesh" || kind === "cloth" || kind === "glow" || kind === "eye" || kind === "bone") {
    ctx.rig.flashMaterials.push({ mat: m, base: m.emissiveIntensity, color: m.emissive.clone() });
  }
  return m;
}

function addMesh(
  ctx: BuildCtx,
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.MeshStandardMaterial,
  px = 0, py = 0, pz = 0,
  sx = 1, sy = 1, sz = 1,
  rx = 0, ry = 0, rz = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(px, py, pz);
  m.scale.set(sx, sy, sz);
  m.rotation.set(rx, ry, rz);
  m.castShadow = ctx.shadows;
  m.receiveShadow = false;
  parent.add(m);
  return m;
}

function joint(ctx: BuildCtx, parent: THREE.Object3D, name: string, x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  g.userData.joint = true;
  parent.add(g);
  ctx.joints[name] = g;
  return g;
}

function dyn(ctx: BuildCtx, obj: THREE.Object3D, kind: DynPart["kind"], index = 0): void {
  obj.userData.dynamic = true;
  ctx.dyn.push({ obj, kind, index, baseY: obj.position.y, baseRot: obj.rotation.y });
  ctx.rig.dynamic.push(obj);
}

/** Capsule limb hanging down from the joint origin. len = cylinder length, r = radius. */
function limb(
  ctx: BuildCtx, parent: THREE.Object3D, kind: Kind, r: number, len: number,
  taperX = 1, extra: { x?: number; z?: number; rz?: number; rx?: number } = {},
): THREE.Mesh {
  const total = len + 2 * r;
  return addMesh(
    ctx, parent, unitCapsule(ctx.d), material(ctx, kind),
    extra.x ?? 0, -total / 2 + r * 0.6, extra.z ?? 0,
    r * taperX, (len + 2 * r) / 3, r,
    extra.rx ?? 0, 0, extra.rz ?? 0,
  );
}

/** Width multiplier for gaunt horror silhouettes (1 = unchanged). */
function gauntWidth(a: ZombieArchetype): number {
  switch (a) {
    case "drudge": return 0.68;
    case "stalker": return 0.7;
    case "spitter": return 0.74;
    case "cryomancer": return 0.72;
    case "phantom": return 0.72;
    case "bloom": return 0.95;
    default: return 1;
  }
}
function gauntLeg(a: ZombieArchetype): number {
  return a === "brute" || a === "warden" || a === "sovereign" ? 0.9 : 0.74;
}
function gauntArm(a: ZombieArchetype): number {
  return a === "brute" || a === "warden" || a === "sovereign" ? 0.88 : 0.72;
}

/**
 * Gaunt anatomy pass: prominent clavicles, exposed rib ridges, knuckled spine,
 * tapered forearms, sunken cheeks and hollow temples. Purely additive detail on
 * existing joints, so it skins into the same batches and costs no extra draws.
 */
function addGauntAnatomy(ctx: BuildCtx, m: BodyMetrics, gw: number): void {
  const a = ctx.spec.archetype;
  const d = ctx.d;
  const ribcage = ctx.joints.ribcage!;
  const spine = ctx.joints.spine!;
  const head = ctx.joints.head!;
  const hr = m.headR;
  const heavy = a === "brute" || a === "warden" || a === "sovereign";
  const boneKind: Kind = heavy ? "flesh" : "bone";
  const w = m.R * m.bulk * gw;
  // clavicles: thin ridges running from the sternum out to each shoulder, left one dropped on hunched rigs
  for (const side of [-1, 1] as const) {
    const drop = side < 0 && (a === "drudge" || heavy) ? m.R * 0.08 : 0;
    addMesh(ctx, ribcage, unitCapsule(d), material(ctx, boneKind), side * w * 0.42, m.torso * 0.4 - drop, -m.R * 0.5, m.R * 0.045, (w * 0.8) / 3, m.R * 0.045, 0, 0, Math.PI / 2 + side * 0.18);
  }
  // rib ridges wrapping the chest (skip where armour plates cover the torso)
  if (a !== "warden" && a !== "brute") {
    const ribs = d === 0 ? 3 : 4;
    for (let i = 0; i < ribs; i++) {
      const y = m.torso * (0.3 - i * 0.13);
      const ww = w * (0.78 - i * 0.05);
      for (const side of [-1, 1] as const) {
        addMesh(ctx, ribcage, unitCapsule(d), material(ctx, boneKind), side * ww * 0.42, y, -m.R * 0.5, m.R * 0.035, (ww * 0.75) / 3, m.R * 0.035, 0, 0, Math.PI / 2 - side * 0.35);
      }
    }
  }
  // knuckled vertebrae along the hunched back
  const kn = d === 0 ? 3 : 5;
  for (let i = 0; i < kn; i++) {
    const parent = i < 2 ? ribcage : spine;
    const y = parent === ribcage ? m.torso * (0.42 - i * 0.2) : m.torso * (0.3 - (i - 2) * 0.2);
    addMesh(ctx, parent, unitIcosa(d), material(ctx, boneKind), 0, y, m.R * 0.58, m.R * 0.07, m.R * 0.06, m.R * 0.09);
  }
  // tapered forearms + bony knuckles
  for (const side of [-1, 1] as const) {
    const sN = side < 0 ? "L" : "R";
    const fore = ctx.joints["forearm" + sN]!;
    const hand = ctx.joints["hand" + sN]!;
    addMesh(ctx, fore, unitCone(d), material(ctx, "flesh"), 0, -m.forearm * 0.55, 0, m.R * 0.13, m.forearm * 0.8, m.R * 0.11, Math.PI, 0, 0);
    addMesh(ctx, hand, blobGeo(d, 0.12, 17, 1.1, 0.6, 0.8), material(ctx, boneKind), 0, -m.R * 0.1, -m.R * 0.06, m.R * 0.14, m.R * 0.1, m.R * 0.12);
  }
  // sunken cheeks + hollow temples, gaunt jaw line (helmeted heads keep their shells)
  if (a !== "warden" && a !== "brute") {
    for (const side of [-1, 1] as const) {
      addMesh(ctx, head, unitSphere(d), material(ctx, "dark"), side * hr * 0.62, -hr * 0.2, -hr * 0.6, hr * 0.2, hr * 0.26, hr * 0.14);
      addMesh(ctx, head, unitSphere(d), material(ctx, "dark"), side * hr * 0.84, hr * 0.2, -hr * 0.25, hr * 0.1, hr * 0.2, hr * 0.22);
    }
    // narrow the skull sideways for a cadaverous profile
    head.scale.x *= 0.9;
  }
  // brute / warden / sovereign: craggy asymmetry, hunched heavier left shoulder
  if (heavy) {
    ctx.joints.shoulderL!.position.y -= m.H * 0.02;
    ribcage.rotation.z += 0.05;
  }
}

interface BodyMetrics {
  H: number;
  R: number;
  hipY: number;
  thigh: number;
  shin: number;
  ankle: number;
  torso: number;
  hunch: number;
  headDrop: number;
  shoulderW: number;
  upperArm: number;
  forearm: number;
  bulk: number;
  headR: number;
}

function metrics(spec: Spec): BodyMetrics {
  const H = spec.height;
  const a = spec.archetype;
  const head = headHitSphere(H, spec.radius);
  const m: BodyMetrics = {
    H, R: spec.radius,
    hipY: H * 0.5,
    thigh: H * 0.245,
    shin: H * 0.225,
    ankle: H * 0.03,
    torso: H * 0.27,
    hunch: 0.18,
    headDrop: 0,
    shoulderW: spec.radius * 0.95,
    upperArm: H * 0.19,
    forearm: H * 0.18,
    bulk: 1,
    headR: head.radius * 0.78,
  };
  m.ankle = m.hipY - m.thigh - m.shin;
  switch (a) {
    case "drudge": m.hunch = 0.32; break;
    case "stalker":
      m.hipY = H * 0.56; m.thigh = H * 0.28; m.shin = H * 0.26; m.torso = H * 0.24;
      m.upperArm = H * 0.25; m.forearm = H * 0.26; m.hunch = 0.22; m.shoulderW = spec.radius * 0.9;
      m.ankle = m.hipY - m.thigh - m.shin; break;
    case "spitter": m.hunch = 0.12; m.bulk = 1.25; break;
    case "bloom": m.hunch = 0.2; m.bulk = 1.15; break;
    case "brute": m.hunch = 0.26; m.bulk = 1.35; m.shoulderW = spec.radius * 1.15; m.upperArm = H * 0.2; m.forearm = H * 0.19; break;
    case "warden": m.hunch = 0.14; m.bulk = 1.15; m.shoulderW = spec.radius * 1.05; break;
    case "cryomancer": m.hunch = 0.24; break;
    case "phantom": m.hunch = 0.2; break;
    case "sovereign": m.hunch = 0.3; m.bulk = 1.3; m.shoulderW = spec.radius * 1.0; m.upperArm = H * 0.22; m.forearm = H * 0.24; break;
    default: break;
  }
  return m;
}

function buildHumanoid(ctx: BuildCtx, m: BodyMetrics): void {
  const rig = ctx.rig;
  const a = ctx.spec.archetype;
  const motion = joint(ctx, rig.root, "motion", 0, 0, 0);
  const pelvis = joint(ctx, motion, "pelvis", 0, m.hipY, 0);
  const spine = joint(ctx, pelvis, "spine", 0, m.H * 0.05, 0);
  const ribcage = joint(ctx, spine, "ribcage", 0, m.torso * 0.5, 0);
  const neck = joint(ctx, ribcage, "neck", 0, m.torso * 0.5, 0);
  const head = joint(ctx, neck, "head", 0, m.H * 0.06, 0);
  const jaw = joint(ctx, head, "jaw", 0, -m.headR * 0.35, m.headR * 0.25);

  const flesh = (p: THREE.Object3D, geo: THREE.BufferGeometry, px: number, py: number, pz: number, sx: number, sy: number, sz: number, rx = 0, rz = 0) =>
    addMesh(ctx, p, geo, material(ctx, "flesh"), px, py, pz, sx, sy, sz, rx, 0, rz);

  // Pelvis + hips
  const gw = gauntWidth(a);
  flesh(pelvis, blobGeo(ctx.d, 0.08, 3, 1.15, 0.8, 0.9), 0, 0, 0, m.R * 0.85 * m.bulk * gw, m.R * 0.8, m.R * 0.8 * gw);
  // Spine / ribcage: hunched, slightly twisted
  flesh(spine, unitCapsule(ctx.d), 0, m.torso * 0.25, 0, m.R * 0.62 * m.bulk * gw, (m.torso * 0.42 + 2 * m.R * 0.58) / 3, m.R * 0.55 * gw);
  flesh(ribcage, blobGeo(ctx.d, 0.07, 5, 1.2, 0.95, 0.85), 0, m.torso * 0.06, -m.R * 0.04, m.R * 0.86 * m.bulk * gw, m.torso * 0.46, m.R * 0.66 * (0.7 + 0.3 * gw));

  // Legs
  for (const side of [-1, 1] as const) {
    const s = side < 0 ? "L" : "R";
    const hip = joint(ctx, pelvis, "hip" + s, side * m.R * 0.48, -m.H * 0.02, 0);
    const thigh = joint(ctx, hip, "thigh" + s, 0, 0, 0);
    const shin = joint(ctx, thigh, "shin" + s, 0, -m.thigh, 0);
    const foot = joint(ctx, shin, "foot" + s, 0, -m.shin, 0);
    const legR = m.R * (a === "stalker" ? 0.2 : 0.25) * (a === "brute" || a === "sovereign" ? 1.35 : 1) * gauntLeg(a);
    limb(ctx, thigh, "flesh", legR, Math.max(0.05, m.thigh - legR * 1.2));
    limb(ctx, shin, "flesh", legR * 0.82, Math.max(0.05, m.shin - legR));
    if (a !== "phantom") {
      addMesh(ctx, thigh, unitCapsule(ctx.d), material(ctx, "cloth"), 0, -m.thigh * 0.42, 0, legR * 1.18, (m.thigh * 0.55 + 2 * legR * 1.16) / 3, legR * 1.15);
    }
    // sole sits on y = 0 (foot joint is at ankle height; blob half-height ~= 0.54 * ankle)
  addMesh(ctx, foot, blobGeo(ctx.d, 0.05, 7, 0.8, 0.45, 1.5), material(ctx, a === "warden" || a === "brute" ? "armor" : "dark"), 0, Math.max(0.03, m.ankle) * 1.2 * 0.62 + 0.026 - m.ankle, -legR * 0.55, legR * 1.05, Math.max(0.03, m.ankle) * 1.2, legR * 1.1);
  }

  // Arms
  for (const side of [-1, 1] as const) {
    const s = side < 0 ? "L" : "R";
    const shoulder = joint(ctx, ribcage, "shoulder" + s, side * m.shoulderW, m.torso * 0.36, 0);
    const upper = joint(ctx, shoulder, "upperArm" + s, 0, 0, 0);
    const fore = joint(ctx, upper, "forearm" + s, 0, -m.upperArm, 0);
    const hand = joint(ctx, fore, "hand" + s, 0, -m.forearm, 0);
    const armR = m.R * (a === "stalker" ? 0.15 : 0.19) * (a === "brute" || a === "sovereign" ? 1.5 : 1) * gauntArm(a);
    limb(ctx, upper, "flesh", armR, Math.max(0.05, m.upperArm - armR));
    limb(ctx, fore, "flesh", armR * 0.85, Math.max(0.05, m.forearm - armR));
    // clawed hand
    const handR = armR * 1.15;
    addMesh(ctx, hand, blobGeo(ctx.d, 0.08, 9, 0.9, 1.1, 0.7), material(ctx, "flesh"), 0, -handR * 0.8, 0, handR, handR, handR);
    const clawLen = handR * (a === "stalker" ? 4.2 : a === "sovereign" ? 2.6 : a === "brute" ? 1.2 : 1.9);
    const claws = ctx.d === 0 ? 2 : 3;
    for (let c = 0; c < claws; c++) {
      const off = (c - (claws - 1) / 2) * handR * 0.6;
      addMesh(ctx, hand, unitCone(ctx.d), material(ctx, "bone"), off, -handR * 1.5 - clawLen * 0.35, -handR * 0.25, handR * 0.22, clawLen, handR * 0.22, Math.PI - 0.25, 0, 0);
    }
    shoulder.rotation.z = side * -0.08;
  }

  // Neck + head
  addMesh(ctx, neck, unitCapsule(ctx.d), material(ctx, "flesh"), 0, m.H * 0.03, 0, m.R * 0.3, (m.H * 0.035 + 2 * m.R * 0.3) / 3, m.R * 0.3);
  const hr = m.headR;
  addMesh(ctx, head, blobGeo(ctx.d, 0.06, 11, 0.92, 1.08, 1.0), material(ctx, "flesh"), 0, 0, 0, hr, hr, hr);
  // brow ridge
  addMesh(ctx, head, blobGeo(ctx.d, 0.05, 13, 1.6, 0.45, 0.6), material(ctx, "flesh"), 0, hr * 0.28, -hr * 0.72, hr * 0.5, hr * 0.5, hr * 0.5);
  // recessed eye sockets (dark) + glowing eyes set back inside
  for (const side of [-1, 1]) {
    addMesh(ctx, head, unitSphere(ctx.d), material(ctx, "dark"), side * hr * 0.38, hr * 0.08, -hr * 0.8, hr * 0.3, hr * 0.25, hr * 0.2);
    const eye = addMesh(ctx, head, unitSphere(ctx.d), material(ctx, "eye"), side * hr * 0.38, hr * 0.08, -hr * 0.97, hr * 0.19, hr * (a === "stalker" ? 0.06 : 0.17), hr * 0.12);
    eye.name = "eye";
  }
  // mouth cavity + jaw with teeth
  addMesh(ctx, head, unitSphere(ctx.d), material(ctx, "dark"), 0, -hr * 0.38, -hr * 0.62, hr * 0.42, hr * 0.22, hr * 0.3);
  addMesh(ctx, jaw, blobGeo(ctx.d, 0.06, 15, 1.1, 0.5, 1.2), material(ctx, "flesh"), 0, -hr * 0.12, -hr * 0.62, hr * 0.5, hr * 0.45, hr * 0.62);
  const teeth = ctx.d === 0 ? 2 : 4;
  for (let t = 0; t < teeth; t++) {
    const off = (t - (teeth - 1) / 2) * hr * 0.2;
    addMesh(ctx, jaw, unitCone(ctx.d), material(ctx, "bone"), off, hr * 0.12, -hr * 1.05, hr * 0.06, hr * 0.2, hr * 0.06);
    addMesh(ctx, head, unitCone(ctx.d), material(ctx, "bone"), off, -hr * 0.28, -hr * 0.86, hr * 0.06, hr * 0.2, hr * 0.06, Math.PI, 0, 0);
  }

  // Exposed rib / core veins on the chest (emissive), except where armor covers it
  if (a !== "warden" && a !== "brute") {
    const ribs = ctx.d === 0 ? 2 : 3;
    for (let i = 0; i < ribs; i++) {
      addMesh(ctx, ribcage, unitBox(), material(ctx, "glow"), 0, m.torso * (0.28 - i * 0.16), -m.R * 0.66 * 0.95, m.R * (1.1 - i * 0.12) * m.bulk, m.H * 0.012, m.R * 0.08);
    }
    addMesh(ctx, ribcage, unitBox(), material(ctx, "glow"), 0, m.torso * 0.1, -m.R * 0.7, m.R * 0.08, m.torso * 0.55, m.R * 0.06);
  }

  ctx.headAnchor = head;

  // Rest posture: hunch, arms reaching forward
  spine.rotation.x = -m.hunch * 0.45;
  ribcage.rotation.x = -m.hunch * 0.55;
  neck.rotation.x = m.hunch * 0.75;
  head.rotation.x = m.hunch * 0.15;
  const reach = a === "stalker" ? 0.55 : a === "sovereign" ? 0.5 : 0.95;
  for (const side of [-1, 1] as const) {
    const s = side < 0 ? "L" : "R";
    const upper = ctx.joints["upperArm" + s]!;
    const fore = ctx.joints["forearm" + s]!;
    upper.rotation.x = reach;
    upper.rotation.z = side * -0.12;
    fore.rotation.x = a === "stalker" ? 0.35 : 0.45;
  }
  // Drudge: slumped left shoulder, crooked jaw, dragging left leg
  if (a === "drudge") {
    ctx.joints.shoulderL!.rotation.z = -0.35;
    ctx.joints.shoulderL!.position.y -= m.H * 0.035;
    head.rotation.z = 0.22;
    jaw.rotation.z = -0.18;
    jaw.rotation.y = 0.12;
    ribcage.rotation.z = 0.08;
  }
  if (gw < 1 || a === "brute" || a === "warden" || a === "sovereign") addGauntAnatomy(ctx, m, gw);
  void pelvis;
}

function addTornCloth(ctx: BuildCtx, m: BodyMetrics, kind: Kind, coverage = 1): void {
  const ribcage = ctx.joints.ribcage!;
  const pelvis = ctx.joints.pelvis!;
  // coat / suit torso shell
  const cg = 0.3 + 0.7 * gauntWidth(ctx.spec.archetype);
  addMesh(ctx, ribcage, blobGeo(ctx.d, 0.05, 21, 1.25, 1.0, 0.95), material(ctx, kind), 0, m.torso * 0.1, m.R * 0.05, m.R * 0.92 * m.bulk * cg, m.torso * 0.46 * coverage, m.R * 0.76 * cg);
  // tattered skirt strips
  const strips = ctx.d === 0 ? 3 : 5;
  for (let i = 0; i < strips; i++) {
    const ang = (i / strips) * Math.PI * 2 + 0.3;
    const len = m.H * (0.12 + 0.06 * ((i * 7) % 3) / 2);
    addMesh(ctx, pelvis, unitBox(), material(ctx, kind), Math.sin(ang) * m.R * 0.8, -len * 0.45, Math.cos(ang) * m.R * 0.72, m.R * 0.42, len, m.R * 0.08, 0.08 * ((i % 2) * 2 - 1), -ang, 0.1 * (i % 2));
  }
}

function addArchetypeFeatures(ctx: BuildCtx, m: BodyMetrics): void {
  const a = ctx.spec.archetype;
  const d = ctx.d;
  const head = ctx.joints.head!;
  const ribcage = ctx.joints.ribcage!;
  const spine = ctx.joints.spine!;
  const hr = m.headR;
  const p = ctx.spec.palette;

  switch (a) {
    case "drudge": {
      addTornCloth(ctx, m, "cloth");
      // hood collapsed behind neck
      addMesh(ctx, ctx.joints.neck!, blobGeo(d, 0.08, 23, 1.2, 0.8, 1.2), material(ctx, "cloth"), 0, -m.H * 0.01, m.R * 0.4, m.R * 0.5, m.R * 0.38, m.R * 0.45);
      // hazard stripe on chest
      addMesh(ctx, ribcage, unitBox(), material(ctx, "armor", p.accent), 0, m.torso * 0.34, -m.R * 0.82, m.R * 1.3, m.H * 0.025, m.R * 0.05);
      break;
    }
    case "spitter": {
      addTornCloth(ctx, m, "cloth", 0.8);
      // bloated acid sac belly, pulsing
      const sac = new THREE.Group();
      sac.position.set(0, -m.torso * 0.05, -m.R * 0.55);
      ribcage.add(sac);
      addMesh(ctx, sac, blobGeo(d, 0.12, 31, 1.15, 1.0, 1.0), material(ctx, "glow", p.accent), 0, 0, 0, m.R * 0.86, m.torso * 0.6, m.R * 0.82);
      for (let i = 0; i < (d === 0 ? 2 : 4); i++) {
        const ang = i * 1.7;
        addMesh(ctx, sac, unitSphere(d), material(ctx, "glow"), Math.sin(ang) * m.R * 0.8, Math.cos(ang * 1.3) * m.torso * 0.3, -m.R * 0.55, m.R * 0.2, m.R * 0.2, m.R * 0.2);
      }
      dyn(ctx, sac, "sac");
      // distended throat sac
      const throat = new THREE.Group();
      throat.position.set(0, -hr * 0.9, -hr * 0.35);
      head.add(throat);
      addMesh(ctx, throat, blobGeo(d, 0.1, 33, 1, 1.2, 1), material(ctx, "glow"), 0, 0, 0, hr * 0.62, hr * 0.7, hr * 0.6);
      dyn(ctx, throat, "core");
      // jaw hangs open
      ctx.joints.jaw!.rotation.x = -0.35;
      // dorsal acid pustules
      addMesh(ctx, spine, blobGeo(d, 0.15, 35), material(ctx, "glow", p.accent), 0, m.torso * 0.3, m.R * 0.7, m.R * 0.55, m.R * 0.5, m.R * 0.45);
      break;
    }
    case "bloom": {
      addTornCloth(ctx, m, "cloth", 0.7);
      const sac = new THREE.Group();
      sac.position.set(0, m.torso * 0.05, m.R * 0.75);
      ribcage.add(sac);
      addMesh(ctx, sac, blobGeo(d, 0.18, 37, 1.1, 1.2, 1.0), material(ctx, "glow", p.accent), 0, 0, 0, m.R * 0.95, m.torso * 0.7, m.R * 0.85);
      dyn(ctx, sac, "sac");
      const n = d === 0 ? 3 : 5;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2;
        addMesh(ctx, sac, unitCone(d), material(ctx, "flesh"), Math.sin(ang) * m.R * 0.6, m.R * 0.2, Math.cos(ang) * m.R * 0.5 + m.R * 0.3, m.R * 0.16, m.R * 0.7, m.R * 0.16, Math.cos(ang) * 0.9, 0, -Math.sin(ang) * 0.9);
      }
      break;
    }
    case "brute": {
      // containment armor chest plate with cracked glowing core
      addMesh(ctx, ribcage, blobGeo(d, 0.04, 41, 1.3, 1.0, 1.0), material(ctx, "armor"), 0, m.torso * 0.12, -m.R * 0.12, m.R * 1.02 * m.bulk, m.torso * 0.48, m.R * 0.82);
      const core = new THREE.Group();
      core.position.set(0, m.torso * 0.12, -m.R * 0.98);
      ribcage.add(core);
      addMesh(ctx, core, unitIcosa(d), material(ctx, "glow"), 0, 0, 0, m.R * 0.34, m.R * 0.4, m.R * 0.18);
      for (let i = 0; i < 3; i++) {
        addMesh(ctx, core, unitBox(), material(ctx, "glow"), (i - 1) * m.R * 0.22, (i - 1) * m.R * 0.18, -m.R * 0.05, m.R * 0.05, m.R * 0.5, m.R * 0.04, 0, 0, 0.6 - i * 0.5);
      }
      dyn(ctx, core, "core");
      // bolted pauldrons
      for (const side of [-1, 1] as const) {
        const s = side < 0 ? "L" : "R";
        const shoulder = ctx.joints["shoulder" + s]!;
        addMesh(ctx, shoulder, blobGeo(d, 0.05, 43, 1.25, 0.8, 1.15), material(ctx, "armor"), side * m.R * 0.25, m.R * 0.15, 0, m.R * 0.72, m.R * 0.62, m.R * 0.72);
        const bolts = d === 0 ? 2 : 4;
        for (let b = 0; b < bolts; b++) {
          const ang = (b / bolts) * Math.PI + 0.3;
          addMesh(ctx, shoulder, unitCylinder(d), material(ctx, "dark"), side * m.R * 0.25 + Math.cos(ang) * m.R * 0.55 * side, m.R * 0.15 + Math.sin(ang) * m.R * 0.42, -Math.sin(ang) * m.R * 0.2 - m.R * 0.35, m.R * 0.08, m.R * 0.12, m.R * 0.08, Math.PI / 2, 0, 0);
        }
        // massive slam fists
        const hand = ctx.joints["hand" + s]!;
        addMesh(ctx, hand, blobGeo(d, 0.1, 45), material(ctx, "armor"), 0, -m.R * 0.45, 0, m.R * 0.55, m.R * 0.55, m.R * 0.55);
      }
      // cracked visor helmet
      addMesh(ctx, head, blobGeo(d, 0.03, 47, 1.05, 1.0, 1.05), material(ctx, "armor"), 0, hr * 0.18, m.R * 0.02, hr * 1.08, hr * 0.95, hr * 1.08);
      addMesh(ctx, head, unitBox(), material(ctx, "dark"), 0, hr * 0.08, -hr * 0.95, hr * 1.3, hr * 0.34, hr * 0.12);
      addMesh(ctx, head, unitBox(), material(ctx, "glow"), -hr * 0.25, hr * 0.08, -hr * 1.0, hr * 0.55, hr * 0.07, hr * 0.05, 0, 0, 0.25);
      addMesh(ctx, head, unitBox(), material(ctx, "glow"), hr * 0.3, hr * 0.02, -hr * 1.0, hr * 0.4, hr * 0.06, hr * 0.05, 0, 0, -0.4);
      break;
    }
    case "warden": {
      // tactical vest + shoulder pads
      addMesh(ctx, ribcage, blobGeo(d, 0.03, 51, 1.25, 1.0, 1.0), material(ctx, "cloth"), 0, m.torso * 0.1, -m.R * 0.05, m.R * 0.98 * m.bulk, m.torso * 0.48, m.R * 0.82);
      addMesh(ctx, ribcage, unitBox(), material(ctx, "armor"), 0, m.torso * 0.1, -m.R * 0.85, m.R * 1.4, m.torso * 0.7, m.R * 0.18);
      for (const side of [-1, 1] as const) {
        const s = side < 0 ? "L" : "R";
        addMesh(ctx, ctx.joints["shoulder" + s]!, blobGeo(d, 0.03, 53, 1.2, 0.7, 1.1), material(ctx, "armor"), side * m.R * 0.15, m.R * 0.1, 0, m.R * 0.5, m.R * 0.42, m.R * 0.5);
      }
      // riot helmet with cracked visor
      addMesh(ctx, head, blobGeo(d, 0.02, 55, 1.08, 1.0, 1.1), material(ctx, "armor"), 0, hr * 0.22, hr * 0.05, hr * 1.1, hr * 0.92, hr * 1.1);
      addMesh(ctx, head, unitBox(), material(ctx, "dark"), 0, hr * 0.05, -hr * 0.98, hr * 1.45, hr * 0.42, hr * 0.1);
      addMesh(ctx, head, unitBox(), material(ctx, "bone"), hr * 0.2, hr * 0.05, -hr * 1.04, hr * 0.04, hr * 0.5, hr * 0.02, 0, 0, 0.5);
      addMesh(ctx, head, unitBox(), material(ctx, "bone"), hr * 0.42, hr * 0.12, -hr * 1.04, hr * 0.035, hr * 0.3, hr * 0.02, 0, 0, -0.7);
      // flashing shoulder beacon (alternates red / blue)
      const beacon = new THREE.Group();
      beacon.position.set(-m.shoulderW - m.R * 0.2, m.torso * 0.62, m.R * 0.1);
      ribcage.add(beacon);
      addMesh(ctx, beacon, unitCylinder(d), material(ctx, "dark"), 0, -m.R * 0.08, 0, m.R * 0.14, m.R * 0.1, m.R * 0.14);
      const lamp = addMesh(ctx, beacon, unitSphere(d), material(ctx, "glow"), 0, m.R * 0.06, 0, m.R * 0.15, m.R * 0.14, m.R * 0.15);
      lamp.name = "beaconLamp";
      dyn(ctx, beacon, "beacon");
      // riot shield on left forearm
      const shield = new THREE.Group();
      const fore = ctx.joints.forearmL!;
      shield.position.set(-m.R * 0.32, -m.forearm * 0.5, -m.R * 0.25);
      fore.add(shield);
      addMesh(ctx, shield, unitBox(), material(ctx, "armor"), 0, 0, 0, m.R * 0.12, m.H * 0.46, m.R * 1.35);
      addMesh(ctx, shield, unitBox(), material(ctx, "dark"), -m.R * 0.07, m.H * 0.12, 0, m.R * 0.02, m.H * 0.05, m.R * 1.2);
      addMesh(ctx, shield, unitBox(), material(ctx, "glow", p.accent), -m.R * 0.07, -m.H * 0.1, 0, m.R * 0.02, m.H * 0.03, m.R * 1.0);
      dyn(ctx, shield, "shield");
      ctx.joints.forearmL!.rotation.x = 0.9;
      break;
    }
    case "cryomancer": {
      addTornCloth(ctx, m, "cloth");
      // frost crust plates
      const n = d === 0 ? 3 : 6;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2 + 0.4;
        addMesh(ctx, ribcage, unitIcosa(d), material(ctx, "ice"), Math.sin(ang) * m.R * 0.95, m.torso * (0.35 - (i % 3) * 0.25), Math.cos(ang) * m.R * 0.75, m.R * 0.22, m.R * 0.3, m.R * 0.18, ang, ang * 0.7, 0);
      }
      for (const side of [-1, 1] as const) {
        const s = side < 0 ? "L" : "R";
        addMesh(ctx, ctx.joints["shoulder" + s]!, unitIcosa(d), material(ctx, "ice"), side * m.R * 0.2, m.R * 0.12, 0, m.R * 0.42, m.R * 0.3, m.R * 0.42);
      }
      // frost aura shell (transparent)
      const aura = addMesh(ctx, ribcage, unitSphere(d), material(ctx, "ice"), 0, m.torso * 0.05, 0, m.R * 1.9, m.torso * 1.25, m.R * 1.6);
      aura.material = frostAuraMaterial(ctx);
      dyn(ctx, aura, "sac");
      // hovering icy shard crown
      const crown = new THREE.Group();
      crown.position.set(0, hr * 1.75, 0);
      head.add(crown);
      const shards = d === 0 ? 4 : 6;
      for (let i = 0; i < shards; i++) {
        const ang = (i / shards) * Math.PI * 2;
        addMesh(ctx, crown, unitCone(d), material(ctx, "ice"), Math.sin(ang) * hr * 0.95, (i % 2) * hr * 0.18, Math.cos(ang) * hr * 0.95, hr * 0.16, hr * (0.7 + (i % 3) * 0.2), hr * 0.16, Math.cos(ang) * 0.25, 0, -Math.sin(ang) * 0.25);
      }
      dyn(ctx, crown, "crown");
      break;
    }
    case "stalker": {
      // stealth armor plates: chest, shoulders, shins
      addMesh(ctx, ribcage, blobGeo(d, 0.03, 61, 1.1, 1.1, 0.9), material(ctx, "armor"), 0, m.torso * 0.12, -m.R * 0.1, m.R * 0.82, m.torso * 0.48, m.R * 0.66);
      for (const side of [-1, 1] as const) {
        const s = side < 0 ? "L" : "R";
        addMesh(ctx, ctx.joints["shoulder" + s]!, unitCone(d), material(ctx, "armor"), side * m.R * 0.2, m.R * 0.25, 0, m.R * 0.32, m.R * 0.9, m.R * 0.32, 0, 0, side * 0.5);
        addMesh(ctx, ctx.joints["shin" + s]!, unitBox(), material(ctx, "armor"), 0, -m.shin * 0.5, -m.R * 0.22, m.R * 0.36, m.shin * 0.7, m.R * 0.12);
        // elongated forearm blades
        addMesh(ctx, ctx.joints["forearm" + s]!, unitCone(d), material(ctx, "bone"), side * m.R * 0.2, -m.forearm * 0.55, m.R * 0.1, m.R * 0.08, m.forearm * 0.8, m.R * 0.16, Math.PI, 0, 0);
      }
      // narrow hood / cowl
      addMesh(ctx, head, blobGeo(d, 0.04, 63, 1.0, 1.15, 1.2), material(ctx, "cloth"), 0, hr * 0.2, hr * 0.25, hr * 1.05, hr * 1.0, hr * 1.0);
      // dorsal spines
      const spines = d === 0 ? 3 : 4;
      for (let i = 0; i < spines; i++) {
        addMesh(ctx, i < 2 ? ribcage : spine, unitCone(d), material(ctx, "bone"), 0, m.torso * (0.35 - i * 0.22), m.R * 0.62, m.R * 0.08, m.R * (0.7 - i * 0.08), m.R * 0.16, 1.9, 0, 0);
      }
      break;
    }
    case "phantom": {
      // trailing tattered strips (dynamic sway)
      const strips = d === 0 ? 4 : 7;
      const pelvis = ctx.joints.pelvis!;
      for (let i = 0; i < strips; i++) {
        const ang = (i / strips) * Math.PI * 2;
        const strip = new THREE.Group();
        strip.position.set(Math.sin(ang) * m.R * 0.6, -m.H * 0.02, Math.cos(ang) * m.R * 0.55);
        pelvis.add(strip);
        const len = m.H * (0.28 + 0.1 * ((i * 5) % 3) / 2);
        addMesh(ctx, strip, unitBox(), material(ctx, "cloth"), 0, -len / 2, 0, m.R * 0.3, len, m.R * 0.05, 0, -ang, 0);
        dyn(ctx, strip, "strip", i);
      }
      // wispy shroud over shoulders
      addMesh(ctx, ribcage, blobGeo(d, 0.12, 71, 1.3, 1.1, 1.1), material(ctx, "cloth"), 0, m.torso * 0.2, m.R * 0.1, m.R * 1.08, m.torso * 0.52, m.R * 0.9);
      // hollow hood
      addMesh(ctx, head, blobGeo(d, 0.08, 73, 1.1, 1.25, 1.2), material(ctx, "cloth"), 0, hr * 0.2, hr * 0.2, hr * 1.15, hr * 1.1, hr * 1.1);
      break;
    }
    case "sovereign": {
      // chest singularity core
      const core = new THREE.Group();
      core.position.set(0, m.torso * 0.1, -m.R * 0.78);
      ribcage.add(core);
      addMesh(ctx, core, unitSphere(d), material(ctx, "dark"), 0, 0, 0, m.R * 0.42, m.R * 0.42, m.R * 0.25);
      addMesh(ctx, core, unitIcosa(d), material(ctx, "eye"), 0, 0, -m.R * 0.08, m.R * 0.24, m.R * 0.24, m.R * 0.2);
      const ring = addMesh(ctx, core, cachedGeo("ring" + d, () => new THREE.TorusGeometry(1, 0.12, 5, d === 0 ? 10 : 16)), material(ctx, "glow"), 0, 0, -m.R * 0.02, m.R * 0.46, m.R * 0.46, m.R * 0.46);
      ring.name = "coreRing";
      dyn(ctx, core, "core");
      // rib cage arches around the core
      for (let i = 0; i < 3; i++) {
        for (const side of [-1, 1]) {
          addMesh(ctx, ribcage, unitCapsule(d), material(ctx, "bone"), side * m.R * 0.55, m.torso * (0.32 - i * 0.2), -m.R * 0.5, m.R * 0.07, (m.R * 0.42 + 2 * m.R * 0.07) / 3, m.R * 0.07, 0, 0, side * 1.25);
        }
      }
      // double horned crown skull
      for (const side of [-1, 1]) {
        addMesh(ctx, head, unitCone(d), material(ctx, "bone"), side * hr * 0.7, hr * 0.75, hr * 0.1, hr * 0.2, hr * 1.3, hr * 0.2, -0.2, 0, side * -0.55);
        addMesh(ctx, head, unitCone(d), material(ctx, "bone"), side * hr * 0.4, hr * 0.95, hr * 0.35, hr * 0.15, hr * 0.95, hr * 0.15, -0.45, 0, side * -0.25);
      }
      const crownN = d === 0 ? 3 : 5;
      for (let i = 0; i < crownN; i++) {
        const t = (i - (crownN - 1) / 2) / crownN;
        addMesh(ctx, head, unitCone(d), material(ctx, "armor"), t * hr * 1.4, hr * 1.05, -hr * 0.1, hr * 0.12, hr * (0.7 - Math.abs(t) * 0.5), hr * 0.12, -0.1, 0, -t * 0.8);
      }
      // dorsal spines
      const spines = d === 0 ? 4 : 6;
      for (let i = 0; i < spines; i++) {
        const parent = i < spines / 2 ? ribcage : spine;
        addMesh(ctx, parent, unitCone(d), material(ctx, "bone"), 0, m.torso * (0.4 - i * 0.16), m.R * 0.7, m.R * 0.1, m.R * (0.95 - i * 0.08), m.R * 0.2, 2.0, 0, 0);
      }
      // secondary smaller arms from the upper back
      for (const side of [-1, 1] as const) {
        const s = side < 0 ? "L" : "R";
        const extra = joint(ctx, ribcage, "backArm" + s, side * m.shoulderW * 0.55, m.torso * 0.45, m.R * 0.45);
        const fore = joint(ctx, extra, "backFore" + s, 0, -m.upperArm * 0.8, 0);
        limb(ctx, extra, "flesh", m.R * 0.2, m.upperArm * 0.7);
        limb(ctx, fore, "flesh", m.R * 0.16, m.forearm * 0.7);
        for (let c = 0; c < 3; c++) {
          addMesh(ctx, fore, unitCone(d), material(ctx, "bone"), (c - 1) * m.R * 0.14, -m.forearm * 0.95, -m.R * 0.05, m.R * 0.06, m.R * 0.5, m.R * 0.06, Math.PI - 0.3, 0, 0);
        }
        extra.rotation.x = 0.9;
        extra.rotation.z = side * -0.9;
        fore.rotation.x = -1.4;
      }
      // massive clawed forearms: extra bulk
      for (const side of [-1, 1] as const) {
        const s = side < 0 ? "L" : "R";
        addMesh(ctx, ctx.joints["forearm" + s]!, blobGeo(d, 0.1, 81, 1, 1.6, 1), material(ctx, "flesh"), 0, -m.forearm * 0.5, 0, m.R * 0.42, m.forearm * 0.32, m.R * 0.42);
        addMesh(ctx, ctx.joints["shoulder" + s]!, unitCone(d), material(ctx, "armor"), side * m.R * 0.2, m.R * 0.3, 0, m.R * 0.3, m.R * 0.8, m.R * 0.3, 0, 0, side * 0.45);
      }
      // floating orbiting void shards
      const orbit = new THREE.Group();
      orbit.position.set(0, m.H * 0.62, 0);
      ctx.joints.motion!.add(orbit);
      const shards = d === 0 ? 4 : 6;
      for (let i = 0; i < shards; i++) {
        const shard = new THREE.Group();
        const ang = (i / shards) * Math.PI * 2;
        shard.position.set(Math.sin(ang) * m.R * 1.9, ((i % 3) - 1) * m.H * 0.08, Math.cos(ang) * m.R * 1.9);
        orbit.add(shard);
        addMesh(ctx, shard, unitIcosa(d), material(ctx, "armor"), 0, 0, 0, m.R * 0.16, m.R * 0.42, m.R * 0.16, 0.3 * i, ang, 0.2);
        addMesh(ctx, shard, unitIcosa(d), material(ctx, "glow"), 0, 0, 0, m.R * 0.08, m.R * 0.3, m.R * 0.08, 0.3 * i, ang, 0.2);
      }
      dyn(ctx, orbit, "shardOrbit");
      break;
    }
    default: break;
  }
}

function frostAuraMaterial(ctx: BuildCtx): THREE.MeshStandardMaterial {
  const tpl = templateMaterial("ice", ctx.spec.palette.glow, ctx.spec.palette.glow, { roughness: 0.2, emissiveIntensity: 0.25, opacity: 0.12 });
  const m = tpl.clone();
  m.userData.shared = false;
  m.userData.baseOpacity = m.opacity;
  m.userData.baseTransparent = true;
  m.side = THREE.BackSide;
  ctx.rig.materials.push(m);
  ctx.rig.fadeMaterials.push(m);
  return m;
}

// ---------------------------------------------------------------------------
// Crawlers (skitter, latch)
// ---------------------------------------------------------------------------

function buildCrawler(ctx: BuildCtx): void {
  const rig = ctx.rig;
  const a = ctx.spec.archetype;
  const H = ctx.spec.height;
  const R = ctx.spec.radius;
  const d = ctx.d;
  const head = headHitSphere(H, R);
  const latch = a === "latch";

  const motion = joint(ctx, rig.root, "motion", 0, 0, 0);
  const pelvis = joint(ctx, motion, "pelvis", 0, latch ? H * 0.34 + 0.11 : H * 0.3 + 0.1, latch ? H * 0.25 : H * 0.28);
  const spine = joint(ctx, pelvis, "spine", 0, 0, -H * 0.12);
  const ribcage = joint(ctx, spine, "ribcage", 0, latch ? H * 0.04 : H * 0.06, -H * 0.14);
  const neck = joint(ctx, ribcage, "neck", 0, H * 0.04, -H * 0.1);
  const headJ = joint(ctx, neck, "head", 0, 0, -H * 0.06);
  const jaw = joint(ctx, headJ, "jaw", 0, -head.radius * 0.3, head.radius * 0.2);
  ctx.headAnchor = headJ;

  const bodyLen = H * 0.34;
  addMesh(ctx, pelvis, blobGeo(d, 0.1, 91, 1.0, 0.7, 1.2), material(ctx, "flesh"), 0, 0, 0, R * 0.8, R * 0.6, R * 0.9);
  addMesh(ctx, spine, unitCapsule(d), material(ctx, "flesh"), 0, 0, 0, R * 0.5 * 0.86, (bodyLen * 0.5 + 2 * R * 0.47) / 3, R * 0.45 * 0.86, Math.PI / 2, 0, 0);
  // knuckled vertebrae ridge (gaunt spine)
  for (let i = 0; i < (d === 0 ? 3 : 4); i++) {
    addMesh(ctx, i < 2 ? spine : pelvis, unitIcosa(d), material(ctx, "bone"), 0, R * 0.5, (i - 1.5) * H * 0.07, R * 0.06, R * 0.07, R * 0.06);
  }
  addMesh(ctx, ribcage, blobGeo(d, 0.09, 93, 1.1, 0.75, 1.25), material(ctx, "flesh"), 0, 0, 0, R * (latch ? 1.0 : 0.85), R * 0.65, R * 1.0);

  // arched jagged spine fins
  const fins = d === 0 ? 3 : 5;
  for (let i = 0; i < fins; i++) {
    const parent = i < 2 ? ribcage : i < 4 ? spine : pelvis;
    const fin = addMesh(ctx, parent, unitCone(d), material(ctx, latch ? "bone" : "bone"), 0, R * 0.55, (i - 2) * H * 0.07, R * 0.08, R * (latch ? 0.45 : 0.75) * (1 - i * 0.08), R * 0.22, -0.55, 0, 0);
    fin.name = "fin";
  }
  // exposed glowing vertebrae
  for (let i = 0; i < 3; i++) {
    addMesh(ctx, spine, unitSphere(d), material(ctx, "glow"), 0, R * 0.42, (i - 1) * H * 0.08, R * 0.1, R * 0.08, R * 0.1);
  }

  // elongated front arms (reach forward, plant on ground)
  for (const side of [-1, 1] as const) {
    const s = side < 0 ? "L" : "R";
    const shoulder = joint(ctx, ribcage, "shoulder" + s, side * R * 0.8, 0, -H * 0.06);
    const upper = joint(ctx, shoulder, "upperArm" + s, 0, 0, 0);
    const armLen = H * (latch ? 0.26 : 0.36);
    const foreLen = H * (latch ? 0.24 : 0.34);
    const fore = joint(ctx, upper, "forearm" + s, 0, -armLen, 0);
    const hand = joint(ctx, fore, "hand" + s, 0, -foreLen, 0);
    const armR = R * (latch ? 0.2 : 0.15);
    limb(ctx, upper, "flesh", armR, armLen - armR);
    limb(ctx, fore, "flesh", armR * 0.8, foreLen - armR);
    addMesh(ctx, hand, blobGeo(d, 0.08, 95, 1.1, 0.6, 1.3), material(ctx, "flesh"), 0, -armR * 0.4, -R * 0.1, armR * 1.3, armR, armR * 1.3);
    for (let c = 0; c < 3; c++) {
      addMesh(ctx, hand, unitCone(d), material(ctx, "bone"), (c - 1) * armR * 0.8, -armR * 0.4, -R * 0.32 - armR * 0.6, armR * 0.22, armR * 2.2, armR * 0.22, Math.PI / 2 + 0.3, 0, 0);
    }
    // upper arm reaches forward and down, forearm drops to plant the hand
    upper.rotation.x = latch ? 0.95 : 1.45;
    upper.rotation.z = side * -0.45;
    fore.rotation.x = latch ? -0.8 : -1.6;
  }

  // rear legs folded under the body
  for (const side of [-1, 1] as const) {
    const s = side < 0 ? "L" : "R";
    const hip = joint(ctx, pelvis, "hip" + s, side * R * 0.62, -R * 0.1, H * 0.04);
    const thigh = joint(ctx, hip, "thigh" + s, 0, 0, 0);
    const thighLen = H * 0.2;
    const shin = joint(ctx, thigh, "shin" + s, 0, -thighLen, 0);
    const shinLen = H * 0.17;
    const foot = joint(ctx, shin, "foot" + s, 0, -shinLen, 0);
    const legR = R * 0.2;
    limb(ctx, thigh, "flesh", legR, thighLen - legR);
    limb(ctx, shin, "flesh", legR * 0.8, shinLen - legR * 0.6);
    addMesh(ctx, foot, blobGeo(d, 0.05, 97, 0.8, 0.4, 1.6), material(ctx, "dark"), 0, -legR * 0.2, -legR * 0.6, legR, legR, legR);
    thigh.rotation.x = -1.15;
    thigh.rotation.z = side * -0.5;
    shin.rotation.x = 1.9;
  }

  // head craned up toward the headshot sphere
  const hr = head.radius * (latch ? 0.8 : 0.86);
  addMesh(ctx, neck, unitCapsule(d), material(ctx, "flesh"), 0, H * 0.05, H * 0.02, R * 0.24, (H * 0.06 + 2 * R * 0.24) / 3, R * 0.24, -0.5, 0, 0);
  addMesh(ctx, headJ, blobGeo(d, 0.07, 99, 1.0, 0.9, 1.2), material(ctx, "flesh"), 0, 0, 0, hr, hr, hr * 1.1);
  for (const side of [-1, 1]) {
    addMesh(ctx, headJ, unitSphere(d), material(ctx, "dark"), side * hr * 0.4, hr * 0.12, -hr * 0.85, hr * 0.28, hr * 0.22, hr * 0.18);
    addMesh(ctx, headJ, unitSphere(d), material(ctx, "eye"), side * hr * 0.4, hr * 0.12, -hr * 0.98, hr * 0.19, hr * 0.16, hr * 0.12);
  }
  addMesh(ctx, headJ, unitSphere(d), material(ctx, "dark"), 0, -hr * 0.35, -hr * 0.75, hr * 0.55, hr * 0.2, hr * 0.3);
  addMesh(ctx, jaw, blobGeo(d, 0.06, 101, 1.2, 0.45, 1.3), material(ctx, latch ? "bone" : "flesh"), 0, -hr * 0.1, -hr * 0.7, hr * 0.6, hr * 0.4, hr * 0.65);
  for (let t = 0; t < (d === 0 ? 3 : 5); t++) {
    const off = (t - 2) * hr * 0.2;
    addMesh(ctx, jaw, unitCone(d), material(ctx, "bone"), off, hr * 0.1, -hr * 1.15, hr * 0.06, hr * 0.26, hr * 0.06);
  }
  if (latch) {
    // latch: hook-like mandibles
    for (const side of [-1, 1]) {
      addMesh(ctx, headJ, unitCone(d), material(ctx, "bone"), side * hr * 0.7, -hr * 0.1, -hr * 0.8, hr * 0.12, hr * 0.9, hr * 0.12, Math.PI / 2 + 0.4, 0, side * 0.4);
    }
  } else {
    // torn cloth remnants on the back
    addMesh(ctx, spine, blobGeo(d, 0.06, 103, 1.1, 0.4, 1.3), material(ctx, "cloth"), 0, R * 0.25, 0, R * 0.8, R * 0.5, R * 0.9);
  }
  void jaw;
}

// ---------------------------------------------------------------------------
// Skinning: bake static sub-parts into one SkinnedMesh per material
// ---------------------------------------------------------------------------

const _inv = new THREE.Matrix4();
const _rel = new THREE.Matrix4();

function isJoint(o: THREE.Object3D): boolean {
  return o.userData.joint === true;
}

interface SkinSource {
  mesh: THREE.Mesh;
  bone: number;
}

/** Nearest bone (joint, dynamic part, animated sub-part or the root) that drives this mesh. */
function owningBone(mesh: THREE.Object3D, root: THREE.Object3D, boneIndex: Map<THREE.Object3D, number>): number {
  let p: THREE.Object3D | null = mesh;
  while (p) {
    const idx = boneIndex.get(p);
    if (idx !== undefined) return idx;
    p = p.parent;
  }
  void root;
  return 0;
}

function normalizeGeometry(src: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  for (const name of Object.keys(g.attributes)) {
    if (name !== "position" && name !== "normal") g.deleteAttribute(name);
  }
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  g.applyMatrix4(matrix);
  if (matrix.determinant() < 0) {
    for (const attrName of ["position", "normal"]) {
      const attr = g.getAttribute(attrName) as THREE.BufferAttribute;
      for (let i = 0; i < attr.count; i += 3) {
        const ax = attr.getX(i + 1), ay = attr.getY(i + 1), az = attr.getZ(i + 1);
        attr.setXYZ(i + 1, attr.getX(i + 2), attr.getY(i + 2), attr.getZ(i + 2));
        attr.setXYZ(i + 2, ax, ay, az);
      }
    }
  }
  return g;
}

type BatchKind = "opaque" | "emissive" | "blend";

interface BatchPart {
  geo: THREE.BufferGeometry;
  bone: number;
  color: THREE.Color;
}

interface Batch {
  kind: BatchKind;
  blend: string;
  parts: BatchPart[];
  template: THREE.MeshStandardMaterial;
}

/** Makes the emissive term follow the vertex colour (baked emissive * intensity). */
function emissiveFromVertexColor(m: THREE.MeshStandardMaterial): void {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\n#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )\n	totalEmissiveRadiance *= vColor.rgb;\n#endif",
    );
  };
  m.customProgramCacheKey = () => "zombie-emissive-vcolor";
}

/**
 * Replaces the loose part meshes with vertex-coloured SkinnedMeshes, one per
 * render class: opaque body, emissive accents (eyes, veins, pustules) and
 * transparent shells (grouped by opacity / side). Every part is rigidly bound
 * (weight 1) to the joint, dynamic group or animated sub-mesh that owned it, so
 * procedural animation, pulsing sacs, swaying strips, orbiting shards, crowns
 * and the spinning core ring keep working unchanged. A zombie costs at most
 * 4 draw calls (3 batches + the colour-cycling Warden beacon lamp).
 */
function skinRig(rig: ZombieRig, shadows: boolean): void {
  const root = rig.root;
  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  const boneIndex = new Map<THREE.Object3D, number>();
  const addBone = (o: THREE.Object3D) => {
    if (!boneIndex.has(o)) {
      boneIndex.set(o, bones.length);
      bones.push(o as THREE.Bone);
    }
  };
  root.traverse((o) => {
    if (o === root || isJoint(o) || o.userData.dynamic === true || o.name === "coreRing") addBone(o);
  });

  const sources: THREE.Mesh[] = [];
  const keep: THREE.Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.name === "beaconLamp") keep.push(mesh);
    else sources.push(mesh);
  });

  _inv.copy(root.matrixWorld).invert();
  const batches = new Map<string, Batch>();
  const consumed = new Set<THREE.Material>();
  for (const mesh of sources) {
    const mat = mesh.material as THREE.MeshStandardMaterial;
    _rel.multiplyMatrices(_inv, mesh.matrixWorld);
    const transparent = mat.transparent && mat.opacity < 0.999;
    const emissive = !transparent && mat.emissive.getHex() !== 0 && mat.emissiveIntensity > 0;
    const kind: BatchKind = transparent ? "blend" : emissive ? "emissive" : "opaque";
    const blend = transparent ? [mat.opacity.toFixed(3), mat.side, mat.depthWrite ? 1 : 0].join(":") : "";
    const key = kind + "|" + blend;
    let b = batches.get(key);
    if (!b) {
      b = { kind, blend, parts: [], template: mat };
      batches.set(key, b);
    }
    const color = new THREE.Color();
    if (kind === "emissive") color.copy(mat.emissive).multiplyScalar(mat.emissiveIntensity);
    else color.copy(mat.color);
    b.parts.push({ geo: normalizeGeometry(mesh.geometry, _rel), bone: owningBone(mesh, root, boneIndex), color });
    consumed.add(mat);
  }
  // Meshes that act as bones (e.g. the Sovereign core ring, Cryomancer aura) must stay
  // in the hierarchy so their bone matrix keeps following the rig; hide them instead.
  for (const mesh of sources) {
    if (boneIndex.has(mesh)) mesh.visible = false;
    else mesh.parent?.remove(mesh);
  }

  const skeleton = new THREE.Skeleton(bones);
  for (const b of batches.values()) {
    let total = 0;
    for (const p of b.parts) total += (p.geo.getAttribute("position") as THREE.BufferAttribute).count;
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    const si = new Uint16Array(total * 4);
    const sw = new Float32Array(total * 4);
    let o = 0;
    for (const p of b.parts) {
      const pa = p.geo.getAttribute("position") as THREE.BufferAttribute;
      const na = p.geo.getAttribute("normal") as THREE.BufferAttribute;
      pos.set(pa.array as Float32Array, o * 3);
      nor.set(na.array as Float32Array, o * 3);
      for (let i = 0; i < pa.count; i++) {
        si[(o + i) * 4] = p.bone;
        sw[(o + i) * 4] = 1;
        col[(o + i) * 3] = p.color.r;
        col[(o + i) * 3 + 1] = p.color.g;
        col[(o + i) * 3 + 2] = p.color.b;
      }
      o += pa.count;
      p.geo.dispose();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
    g.computeBoundingSphere();
    if (g.boundingSphere) g.boundingSphere.radius *= 1.8; // room for animation, dynamic parts + death fall
    rig.mergedGeometries.push(g);

    const t = b.template;
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff });
    if (b.kind === "emissive") {
      m.roughness = 0.35;
      m.metalness = 0.05;
      m.emissive.set(0xffffff);
      m.emissiveIntensity = 1;
      emissiveFromVertexColor(m);
      rig.flashMaterials.push({ mat: m, base: 1, color: new THREE.Color(0xffffff) });
    } else {
      m.roughness = b.kind === "blend" ? t.roughness : 0.8;
      m.metalness = b.kind === "blend" ? t.metalness : 0.06;
      m.emissive.set(0x000000);
      m.emissiveIntensity = 1;
      rig.flashMaterials.push({ mat: m, base: 1, color: new THREE.Color(0x000000) });
    }
    if (b.kind === "blend") {
      m.transparent = true;
      m.opacity = t.opacity;
      m.depthWrite = t.depthWrite;
      m.side = t.side;
      m.emissive.copy(t.emissive);
      m.emissiveIntensity = t.emissiveIntensity;
      if (rig.archetype === "phantom") rig.flashMaterials.push({ mat: m, base: m.emissiveIntensity, color: m.emissive.clone() });
    }
    m.userData.shared = false;
    m.userData.baseOpacity = m.opacity;
    m.userData.baseTransparent = m.transparent;
    rig.materials.push(m);
    rig.fadeMaterials.push(m);

    const sm = new THREE.SkinnedMesh(g, m);
    sm.name = "skinned_" + b.kind;
    sm.castShadow = shadows;
    sm.frustumCulled = true;
    root.add(sm);
    root.updateMatrixWorld(true);
    sm.bind(skeleton, new THREE.Matrix4());
  }

  // drop per-rig clones of part materials that no mesh uses any more
  const stillUsed = new Set<THREE.Material>();
  for (const k of keep) stillUsed.add(k.material as THREE.Material);
  for (const mat of consumed) {
    if (stillUsed.has(mat)) continue;
    const i = rig.materials.indexOf(mat);
    if (i >= 0) rig.materials.splice(i, 1);
    const j = rig.fadeMaterials.indexOf(mat as THREE.MeshStandardMaterial);
    if (j >= 0) rig.fadeMaterials.splice(j, 1);
    const f = rig.flashMaterials.findIndex((x) => x.mat === mat);
    if (f >= 0) rig.flashMaterials.splice(f, 1);
    mat.dispose();
  }
  (rig as unknown as { skeleton?: THREE.Skeleton }).skeleton = skeleton;
}

// ---------------------------------------------------------------------------
// Head alignment
// ---------------------------------------------------------------------------

const _v = new THREE.Vector3();

function alignHead(ctx: BuildCtx): void {
  const rig = ctx.rig;
  const anchor = ctx.headAnchor;
  const target = rig.headHit;
  for (let iter = 0; iter < 3; iter++) {
    rig.root.updateMatrixWorld(true);
    anchor.getWorldPosition(_v);
    rig.root.worldToLocal(_v);
    const dx = target.x - _v.x;
    const dy = target.y - _v.y;
    const dz = target.z - _v.z;
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) < 1e-4) break;
    const parent = anchor.parent!;
    const world = new THREE.Vector3(dx, dy, dz);
    // convert world-space delta (root space) into parent local space
    const pq = new THREE.Quaternion();
    parent.getWorldQuaternion(pq);
    const rq = new THREE.Quaternion();
    rig.root.getWorldQuaternion(rq);
    pq.premultiply(rq.invert()).invert();
    world.applyQuaternion(pq);
    const ps = new THREE.Vector3();
    parent.getWorldScale(ps);
    const rs = new THREE.Vector3();
    rig.root.getWorldScale(rs);
    world.multiply(rs).divide(ps);
    anchor.position.add(world);
  }
  rig.root.updateMatrixWorld(true);
}

// ---------------------------------------------------------------------------
// Neck bridge: guarantees the skull stays joined to the torso in every pose
// ---------------------------------------------------------------------------

const _nb0 = new THREE.Vector3();
const _nb1 = new THREE.Vector3();
const _nbD = new THREE.Vector3();
const _nbQ = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * alignHead() moves the head joint onto the gameplay headshot sphere, which for
 * crawlers (and leaning poses) leaves the skull far from the short authored neck.
 * This builds a tapered neck + trapezius collar that runs from inside the upper
 * chest, through the neck joint, to well inside the skull base. It is rigidly
 * attached to the neck joint, and both ends are buried in their anchors, so
 * head/neck rotations (hit snap, stagger, jaw work) can never open a gap.
 */
function bridgeNeck(ctx: BuildCtx): void {
  const rig = ctx.rig;
  const neck = ctx.joints.neck;
  const head = ctx.joints.head;
  const ribcage = ctx.joints.ribcage;
  if (!neck || !head || !ribcage) return;
  const crawler = rig.archetype === "skitter" || rig.archetype === "latch";
  rig.root.updateMatrixWorld(true);
  // anchors in neck-local space
  rig.root.worldToLocal(ribcage.getWorldPosition(_nb0));
  rig.root.worldToLocal(head.getWorldPosition(_nb1));
  const ribW = _nb0.clone();
  const headW = _nb1.clone();
  neck.worldToLocal(ribW);
  neck.worldToLocal(headW);
  const hr = rig.headHit.radius;
  const R = rig.radius;
  // start: buried in the upper chest (between ribcage centre and neck joint, biased upward)
  const start = ribW.clone().multiplyScalar(crawler ? 0.35 : 0.45);
  if (!crawler) start.y -= rig.height * 0.03;
  // end: inside the skull, short of its centre
  const dir = headW.clone().sub(start);
  const len = dir.length();
  if (len < 1e-4) return;
  dir.multiplyScalar(1 / len);
  const end = headW.clone().sub(dir.clone().multiplyScalar(hr * 0.25));
  const seg = end.clone().sub(start);
  const segLen = seg.length();
  const rNeck = Math.max(0.035, R * (crawler ? 0.2 : 0.19));
  _nbQ.setFromUnitVectors(_up, seg.clone().normalize());
  const neckMesh = new THREE.Mesh(unitCylinder(ctx.d), material(ctx, "flesh"));
  neckMesh.position.copy(start).add(end).multiplyScalar(0.5);
  neckMesh.quaternion.copy(_nbQ);
  // tapered look: cylinder radius between neck and skull base
  neckMesh.scale.set(rNeck, segLen, rNeck * 0.9);
  neckMesh.castShadow = ctx.shadows;
  neck.add(neckMesh);
  // trapezius collar where the neck meets the shoulders / upper back
  const collar = new THREE.Mesh(blobGeo(ctx.d, 0.1, 111, 1.5, 0.8, 1.1), material(ctx, "flesh"));
  collar.position.copy(start).lerp(neck.worldToLocal(rig.root.localToWorld(neck.getWorldPosition(new THREE.Vector3()))), 0.35);
  collar.scale.set(rNeck * 2.1, rNeck * 1.3, rNeck * 1.8);
  collar.castShadow = ctx.shadows;
  neck.add(collar);
  // skull-base bulb so the join under the jaw is fleshy, not a pipe
  const base = new THREE.Mesh(unitSphere(ctx.d), material(ctx, "flesh"));
  base.position.copy(headW).sub(dir.clone().multiplyScalar(hr * 0.55));
  base.scale.set(rNeck * 1.25, rNeck * 1.35, rNeck * 1.25);
  base.castShadow = ctx.shadows;
  neck.add(base);
  void _nbD;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

function makeRigShell(spec: Spec, classId: string, detail: ZombieDetail, seed: number): ZombieRig {
  const root = new THREE.Group();
  root.name = "zombie:" + spec.archetype;
  const rig: ZombieRig = {
    root,
    archetype: spec.archetype,
    classId,
    height: spec.height,
    radius: spec.radius,
    headHit: headHitSphere(spec.height, spec.radius),
    bodyHit: bodyHitSphere(spec.height, spec.radius),
    joints: {},
    detail,
    anim: "idle",
    time: 0,
    phase: (seed % 97) * 0.37,
    seed,
    speed: 0,
    lastX: 0,
    lastZ: 0,
    hasLast: false,
    lastHp: -1,
    lastAttackT: -1,
    flash: 0,
    flashColor: new THREE.Color(0xffe0c0),
    hitT: 0,
    hitHead: false,
    attackClock: 99,
    staggerClock: 99,
    deathT: 0,
    deathDone: false,
    roarClock: 99,
    slamClock: 99,
    fade: 1,
    flicker: 1,
    jawOpen: 0,
    disposed: false,
    materials: [],
    fadeMaterials: [],
    flashMaterials: [],
    dynamic: [],
    mergedGeometries: [],
    rest: {},
  };
  return rig;
}

/**
 * Create a rig for a game class id (drudge, skitter, bulwark, bloom, latch, spitter, sovereign)
 * or an archetype name (stalker, brute, cryomancer, warden, phantom, null_sovereign).
 */
export function createZombieRig(classId: string, options: ZombieRigOptions = {}): ZombieRig {
  const archetype = resolveArchetype(classId);
  const spec = SPECS[archetype];
  const detail = options.detail ?? "balanced";
  const seed = options.seed ?? Math.floor(Math.random() * 1000);
  const rig = makeRigShell(spec, classId, detail, seed);
  const ctx: BuildCtx = {
    spec,
    d: detailLevel(detail),
    rig,
    mats: new Map(),
    joints: {},
    dyn: [],
    shadows: options.shadows ?? false,
    headAnchor: rig.root,
  };
  if (archetype === "skitter" || archetype === "latch") {
    buildCrawler(ctx);
  } else {
    const m = metrics(spec);
    buildHumanoid(ctx, m);
    addArchetypeFeatures(ctx, m);
  }
  rig.dynamic.push(...[]);
  (rig as unknown as { dynParts: DynPart[] }).dynParts = ctx.dyn;
  (rig as unknown as { joints: Record<string, THREE.Object3D> }).joints = ctx.joints;
  alignHead(ctx);
  bridgeNeck(ctx);
  captureGroundContacts(rig);
  if (options.merge ?? true) skinRig(rig, ctx.shadows);
  else rig.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = true; });
  for (const [name, j] of Object.entries(ctx.joints)) {
    rig.rest[name] = { rx: j.rotation.x, ry: j.rotation.y, rz: j.rotation.z, px: j.position.x, py: j.position.y, pz: j.position.z };
  }
  rig.root.userData.zombieRig = rig;
  return rig;
}

// ---------------------------------------------------------------------------
// Animation
// ---------------------------------------------------------------------------

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

function J(rig: ZombieRig, name: string): THREE.Object3D | undefined {
  return rig.joints[name];
}

function resetPose(rig: ZombieRig): void {
  for (const name of Object.keys(rig.rest)) {
    const j = rig.joints[name]!;
    const r = rig.rest[name]!;
    j.rotation.set(r.rx, r.ry, r.rz);
    j.position.set(r.px, r.py, r.pz);
  }
}

function rot(rig: ZombieRig, name: string, x = 0, y = 0, z = 0): void {
  const j = rig.joints[name];
  if (!j) return;
  j.rotation.x += x;
  j.rotation.y += y;
  j.rotation.z += z;
}

function isEnemyLike(s: ZombieStateArg): s is EnemyLike {
  return typeof s === "object" && "classId" in s && "attackT" in s;
}

function inferAnim(rig: ZombieRig, ai: string | undefined, speed: number, staggerT: number, alive: boolean | undefined): ZombieAnimState {
  if (alive === false || ai === "dead") return "death";
  if (staggerT > 0 || ai === "stagger") return "stagger";
  if (ai === "attack" || ai === "breach") return "attack";
  if (ai === "spit") return "spit";
  const sprintAt = rig.archetype === "drudge" || rig.archetype === "brute" ? 2.6 : SPECS[rig.archetype].speed * 0.8;
  if (speed > sprintAt && (ai === "chase" || ai === "flank" || ai === undefined)) return "sprint";
  if (speed > 0.15) return "walk";
  return "idle";
}

/**
 * Animate a rig.
 *  - state: animation name, a ZombieAnimInput, or the game Enemy snapshot itself.
 *  - dt: seconds since last frame.
 * Call once per frame per rig. Position/yaw of rig.root stay owned by the renderer.
 */
export function updateZombieRig(rig: ZombieRig, state: ZombieStateArg, dt: number): void {
  if (rig.disposed) return;
  const step = Math.min(Math.max(dt, 0), 0.1);
  rig.time += step;

  let requested: ZombieAnimState | undefined;
  let ai: string | undefined;
  let speed: number | undefined;
  let staggerT = 0;
  let alive: boolean | undefined;
  let hitEvent = false;
  let headEvent = false;

  if (typeof state === "string") {
    requested = state;
  } else if (isEnemyLike(state)) {
    ai = state.state;
    staggerT = state.staggerT;
    alive = state.alive;
    if (rig.hasLast && step > 0) {
      const dist = Math.hypot(state.x - rig.lastX, state.z - rig.lastZ);
      const inst = dist / step;
      rig.speed += (inst - rig.speed) * Math.min(1, step * 8);
    }
    rig.lastX = state.x;
    rig.lastZ = state.z;
    rig.hasLast = true;
    speed = rig.speed;
    if (rig.lastHp >= 0 && state.hp < rig.lastHp - 0.01) hitEvent = true;
    rig.lastHp = state.hp;
    // attackT jumps up when a swing lands
    if (rig.lastAttackT >= 0 && state.attackT > rig.lastAttackT + 0.05) rig.attackClock = 0;
    rig.lastAttackT = state.attackT;
  } else {
    requested = state.anim;
    ai = state.aiState;
    speed = state.speed;
    staggerT = state.staggerT ?? 0;
    alive = state.alive;
    if (state.attackT !== undefined) {
      if (rig.lastAttackT >= 0 && state.attackT > rig.lastAttackT + 0.05) rig.attackClock = 0;
      rig.lastAttackT = state.attackT;
    }
    if (state.hp !== undefined) {
      if (rig.lastHp >= 0 && state.hp < rig.lastHp - 0.01) hitEvent = true;
      rig.lastHp = state.hp;
    }
  }
  if (speed === undefined) speed = rig.speed;

  let anim: ZombieAnimState = requested ?? inferAnim(rig, ai, speed, staggerT, alive);
  if (requested === "hit" || requested === "headshot") {
    hitEvent = true;
    headEvent = requested === "headshot";
    requested = undefined;
    anim = inferAnim(rig, ai, speed, staggerT, alive);
  }
  if (requested === "roar") rig.roarClock = rig.anim === "roar" ? rig.roarClock : 0;
  if (requested === "slam") rig.slamClock = rig.anim === "slam" ? rig.slamClock : 0;

  // death latches
  if (anim === "death" || rig.anim === "death") anim = "death";
  if (anim === "stagger" && rig.anim !== "stagger") rig.staggerClock = 0;
  if (anim === "attack" && rig.anim !== "attack" && rig.attackClock > 0.6) rig.attackClock = 0;
  if (anim !== "roar") { if (rig.anim === "roar") rig.roarClock = 99; }
  if (anim !== "slam") { if (rig.anim === "slam") rig.slamClock = 99; }
  rig.anim = anim;

  if (hitEvent && anim !== "death") {
    rig.hitT = headEvent ? 0.32 : 0.22;
    rig.hitHead = headEvent;
    rig.flash = 1;
    rig.flashColor.set(headEvent ? 0xfff4d0 : 0xffb090);
  }

  rig.attackClock += step;
  rig.staggerClock += step;
  rig.roarClock += step;
  rig.slamClock += step;
  rig.hitT = Math.max(0, rig.hitT - step);
  rig.flash = Math.max(0, rig.flash - step * 7);

  resetPose(rig);
  const motion = J(rig, "motion")!;
  motion.position.set(0, 0, 0);
  motion.rotation.set(0, 0, 0);
  rig.root.scale.setScalar(1);

  if (anim === "death") {
    animateDeath(rig, step);
  } else {
    const crawler = rig.archetype === "skitter" || rig.archetype === "latch";
    if (crawler) animateCrawler(rig, anim, speed, step);
    else animateHumanoid(rig, anim, speed, step);
    if (rig.hitT > 0) applyHit(rig);
    if (anim === "stagger") applyStagger(rig);
    applyJawAndHead(rig, anim);
  }

  animateDynamics(rig, anim, step);
  if (anim !== "death") plantOnGround(rig, anim);
  applyFlashAndFade(rig);
}

// ---------------------------------------------------------------------------
// Ground contact: keep the lowest planted foot / crawler hand on y = 0
// ---------------------------------------------------------------------------

interface GroundContact {
  joint: THREE.Object3D;
  /** Distance from the joint origin down to the sole of its geometry, at rest. */
  drop: number;
}

const _gc = new THREE.Vector3();

/** Records, before skinning merges the part meshes away, how far each foot (and crawler hand) reaches below its joint. */
function captureGroundContacts(rig: ZombieRig): void {
  const crawler = rig.archetype === "skitter" || rig.archetype === "latch";
  const names = crawler ? ["footL", "footR", "handL", "handR"] : ["footL", "footR"];
  const list: GroundContact[] = [];
  rig.root.updateMatrixWorld(true);
  for (const n of names) {
    const j = rig.joints[n];
    if (!j) continue;
    let minY = Infinity;
    j.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const b = new THREE.Box3().setFromObject(m);
      minY = Math.min(minY, b.min.y);
    });
    if (!Number.isFinite(minY)) continue;
    const jy = j.getWorldPosition(_gc).y;
    list.push({ joint: j, drop: Math.max(0, jy - minY) });
  }
  (rig as unknown as { ground?: GroundContact[] }).ground = list;
}

/**
 * Shifts the motion node vertically so the lowest contact sole rests on y = 0.
 * Removes gait bob float, sinking feet and crawler knuckle clipping. Skipped for
 * the Phantom (intentional hover), death (collapse + sink) and crawler leaps.
 */
function plantOnGround(rig: ZombieRig, anim: ZombieAnimState): void {
  if (rig.archetype === "phantom") return;
  const list = (rig as unknown as { ground?: GroundContact[] }).ground;
  if (!list || list.length === 0) return;
  const crawler = rig.archetype === "skitter" || rig.archetype === "latch";
  if (crawler && (anim === "attack" || rig.attackClock < 0.55)) return;
  rig.root.updateMatrixWorld(true);
  let lowest = Infinity;
  for (const c of list) lowest = Math.min(lowest, c.joint.getWorldPosition(_gc).y - c.drop);
  if (!Number.isFinite(lowest)) return;
  const motion = rig.joints.motion;
  if (!motion) return;
  // limit correction so extreme poses (stagger knockback) never pop
  const corr = Math.max(-0.35, Math.min(0.35, lowest));
  motion.position.y -= corr;
}

function gaitFrequency(rig: ZombieRig, speed: number, sprint: boolean): number {
  const base = rig.archetype === "brute" || rig.archetype === "sovereign" ? 3.2 : rig.archetype === "stalker" ? 4.2 : 4.6;
  return base + Math.min(speed, 5) * (sprint ? 1.6 : 1.1);
}

function animateHumanoid(rig: ZombieRig, anim: ZombieAnimState, speed: number, dt: number): void {
  const a = rig.archetype;
  const motion = J(rig, "motion")!;
  const t = rig.time + rig.seed;
  const moving = anim === "walk" || anim === "sprint" || (anim === "attack" && speed > 0.3);
  const sprint = anim === "sprint";
  const freq = gaitFrequency(rig, speed, sprint);
  if (moving) rig.phase += dt * freq;
  const ph = rig.phase;
  const swing = Math.sin(ph);
  const swing2 = Math.sin(ph + Math.PI);
  const amp = sprint ? 0.85 : anim === "walk" ? 0.5 : 0;
  const limp = a === "drudge" ? 0.55 : 1; // left leg drags
  const heavy = a === "brute" || a === "sovereign" ? 1.25 : 1;

  if (moving) {
    rot(rig, "thighL", swing * amp * limp);
    rot(rig, "thighR", swing2 * amp);
    rot(rig, "shinL", Math.max(0, -swing) * amp * 1.1 * limp + 0.1);
    rot(rig, "shinR", Math.max(0, -swing2) * amp * 1.1 + 0.1);
    rot(rig, "footL", -swing * amp * 0.3);
    rot(rig, "footR", -swing2 * amp * 0.3);
    // asymmetric arm swing: left arm lags, hangs lower on drudge
    const armAmp = sprint ? 0.55 : 0.25;
    rot(rig, "upperArmL", swing2 * armAmp * (a === "drudge" ? 0.4 : 1) + (sprint ? 0.45 : -0.05));
    rot(rig, "upperArmR", swing * armAmp + (sprint ? 0.65 : 0.1));
    rot(rig, "forearmL", Math.abs(swing) * 0.2);
    rot(rig, "forearmR", Math.abs(swing2) * 0.2);
    motion.position.y = Math.abs(Math.cos(ph)) * (sprint ? 0.07 : 0.045) * heavy * rig.height / 1.75;
    motion.rotation.z = swing * (a === "drudge" ? 0.09 : 0.045) * heavy;
    rot(rig, "pelvis", 0, swing * 0.12, swing * 0.04);
    rot(rig, "ribcage", sprint ? -0.38 : -0.08, -swing * 0.1);
    rot(rig, "head", 0, swing * 0.06, -swing * 0.05);
    if (a === "phantom") motion.position.y += 0.03 + Math.sin(t * 1.7) * 0.025;
  } else {
    // idle: breathing, swaying, twitching
    const breath = Math.sin(t * 1.8);
    rot(rig, "ribcage", breath * 0.025);
    rot(rig, "spine", 0, Math.sin(t * 0.7) * 0.05);
    rot(rig, "head", Math.sin(t * 1.1) * 0.05, Math.sin(t * 0.5) * 0.25, Math.sin(t * 2.3) * 0.04);
    rot(rig, "upperArmL", breath * 0.04, 0, Math.sin(t * 3.1) * 0.02);
    rot(rig, "upperArmR", breath * 0.04);
    motion.position.y = breath * 0.008;
    if (a === "phantom") motion.position.y += 0.04 + Math.sin(t * 1.5) * 0.03;
    if (a === "sovereign") {
      motion.position.y += 0.03 + Math.sin(t * 1.2) * 0.025;
      rot(rig, "backArmL", Math.sin(t * 1.4) * 0.15);
      rot(rig, "backArmR", Math.sin(t * 1.4 + 1) * 0.15);
    }
  }

  // attack: wind up, lunge swipe, jaw snap
  if (anim === "attack" || (rig.attackClock < 0.7 && anim !== "spit")) {
    const c = rig.attackClock;
    const wind = smooth(c / 0.22);
    const strike = smooth((c - 0.22) / 0.16);
    const recover = smooth((c - 0.42) / 0.28);
    const k = wind * (1 - recover);
    const s = strike * (1 - recover);
    const slam = a === "brute" || a === "sovereign";
    if (slam) {
      rot(rig, "upperArmL", 1.9 * k - 1.3 * s, 0, 0);
      rot(rig, "upperArmR", 1.9 * k - 1.3 * s, 0, 0);
      rot(rig, "forearmL", 0.6 * k);
      rot(rig, "forearmR", 0.6 * k);
      rot(rig, "ribcage", 0.3 * k - 0.6 * s);
      motion.position.y += 0.12 * k - 0.18 * s;
    } else {
      rot(rig, "upperArmR", -0.7 * k + 1.2 * s, 0.5 * k - 0.9 * s);
      rot(rig, "upperArmL", -0.4 * k + 0.7 * s, -0.3 * k + 0.5 * s);
      rot(rig, "forearmR", 0.8 * k - 0.5 * s);
      rot(rig, "ribcage", 0.2 * k - 0.45 * s);
      rot(rig, "spine", -0.1 * s);
    }
    motion.position.z -= 0.22 * s * (rig.height / 1.75);
    rig.jawOpen = Math.max(rig.jawOpen, k * 0.6 + s * 0.5);
  }

  if (anim === "spit") {
    const c = rig.attackClock % 1.8;
    const charge = smooth(c / 1.2);
    const eject = smooth((c - 1.2) / 0.12) * (1 - smooth((c - 1.4) / 0.35));
    rot(rig, "ribcage", 0.25 * charge - 0.5 * eject);
    rot(rig, "neck", 0.3 * charge - 0.5 * eject);
    rot(rig, "upperArmL", 0, 0, -0.5 * charge);
    rot(rig, "upperArmR", 0, 0, 0.5 * charge);
    rig.jawOpen = Math.max(rig.jawOpen, 0.3 + 0.7 * charge);
    motion.position.z += 0.1 * eject;
  }

  // boss telegraphs
  if (a === "sovereign" && anim === "roar") {
    const c = rig.roarClock;
    const k = smooth(c / 0.35) * (1 - smooth((c - 1.4) / 0.5));
    rot(rig, "ribcage", 0.45 * k);
    rot(rig, "neck", 0.35 * k);
    rot(rig, "upperArmL", 0.3 * k, 0, -1.3 * k);
    rot(rig, "upperArmR", 0.3 * k, 0, 1.3 * k);
    rot(rig, "backArmL", 0.4 * k, 0, -0.6 * k);
    rot(rig, "backArmR", 0.4 * k, 0, 0.6 * k);
    motion.position.y += 0.25 * k;
    rig.jawOpen = Math.max(rig.jawOpen, k);
  }
  if (a === "sovereign" && anim === "slam") {
    const c = rig.slamClock;
    const raise = smooth(c / 0.7);
    const slam = smooth((c - 0.75) / 0.12);
    const rec = smooth((c - 1.1) / 0.6);
    const up = raise * (1 - slam);
    rot(rig, "upperArmL", 2.3 * up - 1.6 * slam * (1 - rec));
    rot(rig, "upperArmR", 2.3 * up - 1.6 * slam * (1 - rec));
    rot(rig, "ribcage", 0.3 * up - 0.8 * slam * (1 - rec));
    motion.position.y += 0.3 * up - 0.25 * slam * (1 - rec);
    rig.jawOpen = Math.max(rig.jawOpen, up * 0.6);
  }
}

function animateCrawler(rig: ZombieRig, anim: ZombieAnimState, speed: number, dt: number): void {
  const motion = J(rig, "motion")!;
  const t = rig.time + rig.seed;
  const moving = anim === "walk" || anim === "sprint" || (anim === "attack" && speed > 0.3);
  const sprint = anim === "sprint" || (moving && rig.archetype === "skitter");
  if (moving) rig.phase += dt * (8 + Math.min(speed, 5) * 2.2);
  const ph = rig.phase;
  const sw = Math.sin(ph);
  if (moving) {
    const crawlAmp = rig.archetype === "skitter" ? 0.16 : 0.4;
    rot(rig, "upperArmL", sw * crawlAmp);
    rot(rig, "upperArmR", -sw * crawlAmp);
    rot(rig, "forearmL", Math.max(0, sw) * 0.5);
    rot(rig, "forearmR", Math.max(0, -sw) * 0.5);
    rot(rig, "thighL", -sw * crawlAmp * 0.64);
    rot(rig, "thighR", sw * crawlAmp * 0.64);
    rot(rig, "shinL", Math.abs(sw) * 0.3);
    rot(rig, "shinR", Math.abs(sw) * 0.3);
    motion.position.y = Math.abs(sw) * 0.05;
    motion.rotation.z = sw * 0.08;
    rot(rig, "spine", 0, sw * 0.12);
    rot(rig, "head", 0, -sw * 0.1);
    if (sprint) rot(rig, "ribcage", -0.1);
  } else {
    rot(rig, "head", Math.sin(t * 3.3) * 0.08, Math.sin(t * 2.1) * 0.3);
    rot(rig, "spine", Math.sin(t * 4.2) * 0.02);
    rig.jawOpen = Math.max(rig.jawOpen, 0.15 + Math.max(0, Math.sin(t * 5)) * 0.2);
  }
  if (anim === "attack" || rig.attackClock < 0.55) {
    const c = rig.attackClock;
    const leap = smooth(c / 0.18) * (1 - smooth((c - 0.3) / 0.25));
    rot(rig, "upperArmL", 0.8 * leap);
    rot(rig, "upperArmR", 0.8 * leap);
    rot(rig, "ribcage", -0.3 * leap);
    motion.position.z -= 0.35 * leap;
    motion.position.y += 0.18 * leap;
    rig.jawOpen = Math.max(rig.jawOpen, leap);
  }
}

function applyHit(rig: ZombieRig): void {
  const dur = rig.hitHead ? 0.32 : 0.22;
  const k = Math.sin(clamp01(rig.hitT / dur) * Math.PI);
  if (rig.hitHead) {
    rot(rig, "neck", 0.55 * k, 0.2 * k);
    rot(rig, "head", 0.35 * k, 0, 0.25 * k);
    rot(rig, "ribcage", 0.18 * k);
  } else {
    rot(rig, "ribcage", 0.3 * k, 0.15 * k);
    rot(rig, "spine", 0.15 * k);
    rot(rig, "upperArmL", 0.3 * k);
    rot(rig, "upperArmR", 0.3 * k);
  }
  J(rig, "motion")!.position.z += 0.08 * k;
}

function applyStagger(rig: ZombieRig): void {
  // knife stagger: knocked backward, arms flung out, reeling steps
  const c = rig.staggerClock;
  const k = smooth(c / 0.08) * (1 - smooth((c - 0.35) / 0.45));
  const reel = Math.sin(c * 14) * 0.08 * k;
  const motion = J(rig, "motion")!;
  motion.rotation.x += 0.42 * k;
  motion.position.z += 0.28 * k * (rig.height / 1.75) * 0.6;
  rot(rig, "upperArmL", -1.1 * k, 0, -0.8 * k);
  rot(rig, "upperArmR", -1.1 * k, 0, 0.8 * k);
  rot(rig, "head", 0.3 * k, reel);
  rot(rig, "thighL", -0.3 * k);
  rot(rig, "shinR", 0.4 * k);
  rig.jawOpen = Math.max(rig.jawOpen, 0.5 * k);
}

function applyJawAndHead(rig: ZombieRig, anim: ZombieAnimState): void {
  const idle = 0.08 + Math.max(0, Math.sin(rig.time * 2.7 + rig.seed)) * 0.12;
  const target = Math.max(idle, anim === "sprint" ? 0.35 : 0);
  rig.jawOpen += (target - rig.jawOpen) * 0.25;
  const jaw = J(rig, "jaw");
  if (jaw) jaw.rotation.x -= rig.jawOpen * 0.55;
  rig.jawOpen *= 0.9;
}

function animateDeath(rig: ZombieRig, dt: number): void {
  rig.deathT += dt;
  const t = rig.deathT;
  const motion = J(rig, "motion")!;
  const crawler = rig.archetype === "skitter" || rig.archetype === "latch";
  const fall = smooth(t / 0.55);
  const settle = smooth((t - 0.45) / 0.35);
  const dir = rig.seed % 2 === 0 ? 1 : -1;
  if (crawler) {
    motion.rotation.z = dir * 1.35 * fall;
    motion.position.y = -0.05 * settle;
    rot(rig, "upperArmL", -0.8 * fall, 0, -0.6 * settle);
    rot(rig, "upperArmR", -0.5 * fall, 0, 0.6 * settle);
  } else {
    // knees buckle, torso pitches backward (or sideways for variety), arms flop
    const back = rig.archetype === "phantom" ? 0.3 : 1;
    rot(rig, "thighL", -1.3 * fall);
    rot(rig, "thighR", -1.1 * fall);
    rot(rig, "shinL", 2.1 * fall);
    rot(rig, "shinR", 1.9 * fall);
    motion.rotation.x = 1.35 * back * smooth((t - 0.15) / 0.55) + 0.08 * Math.sin(t * 18) * (1 - settle) * fall;
    motion.rotation.z = dir * 0.35 * smooth((t - 0.2) / 0.5);
    motion.position.y = -rig.height * 0.36 * fall + (rig.archetype === "phantom" ? 0.1 * (1 - fall) : 0);
    rot(rig, "upperArmL", 1.2 * fall, 0, -0.9 * settle);
    rot(rig, "upperArmR", 1.0 * fall, 0, 0.8 * settle);
    rot(rig, "head", 0.5 * settle, dir * 0.4 * settle);
    const jaw = J(rig, "jaw");
    if (jaw) jaw.rotation.x -= 0.45 * settle;
  }
  // necrotic ash dissolve: shrink + sink + fade after the body lands
  const dissolve = smooth((t - 0.9) / 1.0);
  if (dissolve > 0) {
    rig.root.scale.setScalar(Math.max(0.001, 1 - dissolve * 0.85));
    motion.position.y -= dissolve * 0.25;
  }
  rig.fade = 1 - dissolve;
  if (t >= 1.95) rig.deathDone = true;
}

function animateDynamics(rig: ZombieRig, anim: ZombieAnimState, dt: number): void {
  const parts = (rig as unknown as { dynParts?: DynPart[] }).dynParts;
  if (!parts) return;
  const t = rig.time + rig.seed;
  const dead = anim === "death";
  for (const p of parts) {
    switch (p.kind) {
      case "shardOrbit":
        p.obj.rotation.y += dt * (anim === "roar" || anim === "slam" ? 3.2 : 1.1);
        p.obj.position.y = rig.height * 0.62 + Math.sin(t * 1.3) * 0.1;
        break;
      case "crown":
        p.obj.rotation.y += dt * 0.8;
        p.obj.position.y = p.baseY + Math.sin(t * 2.1) * rig.headHit.radius * 0.18;
        break;
      case "strip":
        p.obj.rotation.x = Math.sin(t * 2.4 + p.index * 0.9) * 0.25 + (anim === "sprint" ? 0.5 : 0.1);
        p.obj.rotation.z = Math.cos(t * 1.9 + p.index) * 0.15;
        break;
      case "beacon": {
        const lamp = p.obj.getObjectByName("beaconLamp") as THREE.Mesh | undefined;
        if (lamp) {
          const m = lamp.material as THREE.MeshStandardMaterial;
          const red = Math.floor(t * 4) % 2 === 0;
          m.emissive.set(red ? 0xff2010 : 0x2050ff);
          m.color.set(red ? 0xff2010 : 0x2050ff);
          m.emissiveIntensity = dead ? 0.2 : 2.2;
        }
        break;
      }
      case "sac": {
        const pulse = 1 + Math.sin(t * 3.2) * 0.06 + (anim === "spit" ? 0.12 : 0);
        p.obj.scale.setScalar(pulse);
        break;
      }
      case "core": {
        const pulse = 1 + Math.sin(t * (rig.archetype === "sovereign" ? 4.5 : 2.6)) * 0.1;
        p.obj.scale.setScalar(pulse);
        const ring = p.obj.getObjectByName("coreRing");
        if (ring) ring.rotation.z += dt * 2;
        break;
      }
      default: break;
    }
  }
  if (rig.archetype === "phantom") {
    const flick = 0.72 + 0.28 * Math.sin(t * 11) * Math.sin(t * 3.7 + 1.3);
    rig.flicker = dead ? 1 : clamp01(flick + 0.15);
  } else {
    rig.flicker = 1;
  }
}

function applyFlashAndFade(rig: ZombieRig): void {
  const flash = rig.flash;
  for (const f of rig.flashMaterials) {
    if (flash > 0.001) {
      f.mat.emissive.copy(f.color).lerp(rig.flashColor, flash);
      f.mat.emissiveIntensity = f.base + flash * 2.2;
    } else if (f.mat.emissiveIntensity !== f.base) {
      f.mat.emissive.copy(f.color);
      f.mat.emissiveIntensity = f.base;
    }
  }
  const fade = rig.fade * rig.flicker;
  for (const m of rig.fadeMaterials) {
    const base = (m.userData.baseOpacity as number | undefined) ?? 1;
    const baseT = (m.userData.baseTransparent as boolean | undefined) ?? false;
    const target = base * fade;
    const needTransparent = baseT || fade < 0.999;
    if (m.transparent !== needTransparent) {
      m.transparent = needTransparent;
      m.needsUpdate = true;
    }
    m.opacity = target;
    m.depthWrite = !needTransparent;
  }
}

// ---------------------------------------------------------------------------
// Events, queries, disposal
// ---------------------------------------------------------------------------

/** Trigger a hit flinch + emissive flash (use for fx events when hp deltas are unavailable). */
export function triggerZombieHit(rig: ZombieRig, headshot = false): void {
  if (rig.anim === "death") return;
  rig.hitT = headshot ? 0.32 : 0.22;
  rig.hitHead = headshot;
  rig.flash = 1;
  rig.flashColor.set(headshot ? 0xfff4d0 : 0xffb090);
}

/** Trigger a knife stagger reaction. */
export function triggerZombieStagger(rig: ZombieRig): void {
  rig.staggerClock = 0;
}

/** Trigger the attack swing immediately. */
export function triggerZombieAttack(rig: ZombieRig): void {
  rig.attackClock = 0;
}

/** Latch the death animation. Returns false once the dissolve has finished. */
export function beginZombieDeath(rig: ZombieRig): void {
  if (rig.anim !== "death") {
    rig.anim = "death";
    rig.deathT = 0;
  }
}

export function isZombieDeathFinished(rig: ZombieRig): boolean {
  return rig.deathDone;
}

/** World-space head centre (headshot sphere centre) of a posed rig. */
export function getZombieHeadWorld(rig: ZombieRig, out = new THREE.Vector3()): THREE.Vector3 {
  rig.root.updateMatrixWorld(true);
  const head = rig.joints.head;
  if (head) head.getWorldPosition(out);
  else out.set(rig.headHit.x, rig.headHit.y, rig.headHit.z);
  return out;
}

export function measureZombieRig(rig: ZombieRig): RigStats {
  let meshes = 0;
  let triangles = 0;
  let objects = 0;
  const mats = new Set<THREE.Material>();
  rig.root.traverse((o) => {
    objects++;
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return; // hidden bone-meshes (merged into batches) are not drawn
    meshes++;
    const g = mesh.geometry;
    const count = g.index ? g.index.count : (g.getAttribute("position") as THREE.BufferAttribute).count;
    triangles += count / 3;
    const m = mesh.material;
    if (Array.isArray(m)) m.forEach((x) => mats.add(x));
    else mats.add(m);
  });
  return { meshes, triangles, materials: mats.size, objects };
}

/** Remove rig-owned resources. Shared cached geometries/materials are kept. */
export function disposeZombieRig(rig: ZombieRig): void {
  if (rig.disposed) return;
  rig.disposed = true;
  rig.root.parent?.remove(rig.root);
  for (const g of rig.mergedGeometries) g.dispose();
  rig.mergedGeometries.length = 0;
  for (const m of rig.materials) m.dispose();
  rig.materials.length = 0;
  (rig as unknown as { skeleton?: THREE.Skeleton }).skeleton?.dispose();
  rig.root.clear();
}

/** Free all shared geometry/material caches (call on renderer teardown). */
export function disposeZombieCaches(): void {
  for (const g of geoCache.values()) g.dispose();
  for (const m of matCache.values()) m.dispose();
  geoCache.clear();
  matCache.clear();
}

export function zombieCacheStats(): { geometries: number; materials: number } {
  return { geometries: geoCache.size, materials: matCache.size };
}

// ---------------------------------------------------------------------------
// Death-aware view manager for GameRenderer
// ---------------------------------------------------------------------------

export interface ZombieViewManagerOptions extends ZombieRigOptions {
  /** Map quality preset to detail. */
}

/**
 * Keeps one rig per enemy id, detects hits from hp drops, and keeps corpses
 * alive through the collapse + ash dissolve after the sim removes dead enemies
 * from the snapshot.
 */
export class ZombieViewManager {
  private views = new Map<number, ZombieRig>();
  private dying = new Map<number, ZombieRig>();
  private scene: THREE.Scene;
  private options: ZombieRigOptions;

  constructor(scene: THREE.Scene, options: ZombieRigOptions = {}) {
    this.scene = scene;
    this.options = options;
  }

  get liveCount(): number {
    return this.views.size;
  }

  get dyingCount(): number {
    return this.dying.size;
  }

  getRig(id: number): ZombieRig | undefined {
    return this.views.get(id) ?? this.dying.get(id);
  }

  sync(enemies: readonly EnemyLike[], dt: number, time = 0): void {
    const seen = new Set<number>();
    for (const e of enemies) {
      if (e.alive === false) continue;
      seen.add(e.id);
      let rig = this.views.get(e.id);
      if (!rig) {
        rig = createZombieRig(e.classId, { ...this.options, seed: e.id });
        this.views.set(e.id, rig);
        this.scene.add(rig.root);
      }
      rig.root.position.set(e.x, (e as { y?: number }).y ?? 0, e.z);
      rig.root.rotation.y = (e as { yaw?: number }).yaw ?? rig.root.rotation.y;
      const input: EnemyLike = e;
      updateZombieRig(rig, input, dt);
      void time;
    }
    for (const [id, rig] of this.views) {
      if (!seen.has(id)) {
        this.views.delete(id);
        beginZombieDeath(rig);
        this.dying.set(id, rig);
      }
    }
    for (const [id, rig] of this.dying) {
      updateZombieRig(rig, "death", dt);
      if (rig.deathDone) {
        this.dying.delete(id);
        this.scene.remove(rig.root);
        disposeZombieRig(rig);
      }
    }
  }

  /** Forward a positional fx event (hit/headshot) to the nearest live rig. */
  onFx(kind: string, x: number | undefined, z: number | undefined): void {
    if ((kind !== "hit" && kind !== "headshot") || x === undefined || z === undefined) return;
    let best: ZombieRig | undefined;
    let bestD = 1.2;
    for (const rig of this.views.values()) {
      const d = Math.hypot(rig.root.position.x - x, rig.root.position.z - z);
      if (d < bestD) {
        bestD = d;
        best = rig;
      }
    }
    if (best) triggerZombieHit(best, kind === "headshot");
  }

  setDetail(detail: ZombieDetail): void {
    this.options = { ...this.options, detail };
  }

  clear(): void {
    for (const rig of this.views.values()) {
      this.scene.remove(rig.root);
      disposeZombieRig(rig);
    }
    for (const rig of this.dying.values()) {
      this.scene.remove(rig.root);
      disposeZombieRig(rig);
    }
    this.views.clear();
    this.dying.clear();
  }
}
