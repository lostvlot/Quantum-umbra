// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead
 * AAA architecture set-pieces for the Containment Bay and the four Conduits.
 *
 * Purely procedural Three.js geometry. No gameplay state is owned here; the
 * renderer feeds door/barricade state in through the returned handle.
 *
 * Coordinate convention (local set-piece space):
 *   - The prop sits on the floor, y = 0 is the floor surface.
 *   - +Z points INTO the room (away from the wall the prop is mounted on).
 *   - +X runs along the wall to the right when looking at the wall.
 * Use \`placeOnWall()\` to orient a set-piece against any wall.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

/**
 * Material slots consumed by the Bay/Conduit kit. Agent 1's PBR library can
 * supply any subset; missing slots fall back to dark industrial
 * MeshStandardMaterials created by \`resolvePalette\`.
 */
export interface ArchitecturePalette {
  /** Poured concrete walls / lintels. */
  concrete: THREE.Material;
  /** Darker stained concrete plinths and thresholds. */
  concreteDark: THREE.Material;
  /** Painted structural steel (pilasters, frames). */
  steel: THREE.Material;
  /** Bare / worn dark steel (brackets, bolts, caps). */
  steelDark: THREE.Material;
  /** Galvanised cable tray. */
  tray: THREE.Material;
  /** Insulated pipe, coolant line (muted teal). */
  pipeCoolant: THREE.Material;
  /** Insulated pipe, steam / hydraulic line (muted ochre). */
  pipeSteam: THREE.Material;
  /** Insulated pipe, neutral grey. */
  pipeNeutral: THREE.Material;
  /** Cable bundle insulation (near-black rubber). */
  cable: THREE.Material;
  /** Cryo glass shell (transparent). */
  glass: THREE.Material;
  /** Cryo fluid / fog column inside tubes. */
  cryoFluid: THREE.Material;
  /** Cryo glow strips / console screens (emissive cyan). */
  cryoGlow: THREE.Material;
  /** Floor drain grate metal. */
  grate: THREE.Material;
  /** Timber / composite barricade boards. */
  wood: THREE.Material;
  /** Splintered board ends (lighter raw wood). */
  woodRaw: THREE.Material;
  /** Hazard yellow. */
  hazardYellow: THREE.Material;
  /** Hazard black. */
  hazardBlack: THREE.Material;
  /** Blast door slab. */
  doorSlab: THREE.Material;
  /** Status light: closed (emissive red). */
  statusRed: THREE.Material;
  /** Status light: open (emissive green). */
  statusGreen: THREE.Material;
  /** Hydraulic piston rod (polished chrome). */
  chrome: THREE.Material;
  /** Rubble / broken ceiling tile. */
  debris: THREE.Material;
  /** Crate timber / composite. */
  crate: THREE.Material;
}

export type ArchitecturePaletteInput = Partial<ArchitecturePalette>;

export function createFallbackPalette(): ArchitecturePalette {
  const std = (color: number, roughness: number, metalness: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  return {
    concrete: std(0x3a464c, 0.88, 0.04),
    concreteDark: std(0x262e32, 0.92, 0.03),
    steel: std(0x3d4a50, 0.48, 0.72),
    steelDark: std(0x1f2629, 0.42, 0.8),
    tray: std(0x59656a, 0.5, 0.65),
    pipeCoolant: std(0x2f5a5c, 0.55, 0.35),
    pipeSteam: std(0x6e5a34, 0.58, 0.35),
    pipeNeutral: std(0x4c5658, 0.55, 0.4),
    cable: std(0x141618, 0.8, 0.05),
    glass: new THREE.MeshStandardMaterial({
      color: 0x9fd8e0,
      roughness: 0.08,
      metalness: 0.0,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    cryoFluid: new THREE.MeshStandardMaterial({
      color: 0x1d6f80,
      emissive: 0x1aa0b8,
      emissiveIntensity: 0.55,
      roughness: 0.3,
      metalness: 0.0,
      transparent: true,
      opacity: 0.62,
    }),
    cryoGlow: new THREE.MeshStandardMaterial({ color: 0x7ff0ff, emissive: 0x3fd8f0, emissiveIntensity: 1.6, roughness: 0.4 }),
    grate: std(0x2b3134, 0.6, 0.7),
    wood: std(0x6a4a2a, 0.85, 0.02),
    woodRaw: std(0xa9865a, 0.9, 0.0),
    hazardYellow: std(0xc9a02a, 0.7, 0.1),
    hazardBlack: std(0x17191a, 0.75, 0.1),
    doorSlab: std(0x7a3526, 0.45, 0.6),
    statusRed: new THREE.MeshStandardMaterial({ color: 0xff3a2a, emissive: 0xff2a18, emissiveIntensity: 2.2 }),
    statusGreen: new THREE.MeshStandardMaterial({ color: 0x3dff8a, emissive: 0x22ff70, emissiveIntensity: 2.0 }),
    chrome: std(0xb8c0c4, 0.2, 0.95),
    debris: std(0x8a8a82, 0.95, 0.0),
    crate: std(0x3f3a2c, 0.85, 0.1),
  };
}

export function resolvePalette(input?: ArchitecturePaletteInput): ArchitecturePalette {
  const fallback = createFallbackPalette();
  if (!input) return fallback;
  const out = { ...fallback };
  for (const key of Object.keys(fallback) as Array<keyof ArchitecturePalette>) {
    const m = input[key];
    if (m) out[key] = m;
  }
  return out;
}

export type DetailLevel = "low" | "balanced" | "high";

export interface BuildOptions {
  palette?: ArchitecturePaletteInput;
  detail?: DetailLevel;
  /** Deterministic seed for debris scatter. */
  seed?: number;
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

export interface Xform {
  p?: [number, number, number];
  /** Euler XYZ radians. */
  r?: [number, number, number];
  s?: [number, number, number];
}

export function compose(x: Xform, target = new THREE.Matrix4()): THREE.Matrix4 {
  const p = x.p ?? [0, 0, 0];
  const r = x.r ?? [0, 0, 0];
  const s = x.s ?? [1, 1, 1];
  _p.set(p[0], p[1], p[2]);
  _e.set(r[0], r[1], r[2]);
  _q.setFromEuler(_e);
  _s.set(s[0], s[1], s[2]);
  return target.compose(_p, _q, _s);
}

function box(w: number, h: number, d: number, x: Xform = {}): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.applyMatrix4(compose(x, _m));
  return g;
}

function cyl(rTop: number, rBot: number, h: number, seg: number, x: Xform = {}): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg);
  g.applyMatrix4(compose(x, _m));
  return g;
}

/** Merge parts into one geometry, dropping uv2 etc. Keeps position/normal/uv. */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const cleaned = parts.map((g) => {
    const c = g.index ? g.toNonIndexed() : g.clone();
    for (const name of Object.keys(c.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "uv" && name !== "color") c.deleteAttribute(name);
    }
    c.clearGroups();
    return c;
  });
  const withColor = cleaned.filter((c) => c.attributes.color).length;
  if (withColor > 0 && withColor < cleaned.length) {
    for (const c of cleaned) {
      if (c.attributes.color) continue;
      const n = c.attributes.position!.count;
      c.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    }
  }
  const merged = mergeGeometries(cleaned, false);
  for (const c of cleaned) c.dispose();
  for (const p of parts) p.dispose();
  if (!merged) throw new Error("bayConduits: geometry merge failed");
  merged.computeBoundingSphere();
  return merged;
}

export function triangleCount(g: THREE.BufferGeometry): number {
  return g.index ? g.index.count / 3 : g.attributes.position!.count / 3;
}

/**
 * Accumulates repeated geometry+material pairs and emits one InstancedMesh per
 * pair, so hundreds of bolts, ribs, pipe segments and rubble chunks cost a
 * handful of draw calls.
 */
export class InstanceCollector {
  private buckets = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material; mats: THREE.Matrix4[] }>();

  add(key: string, geometry: THREE.BufferGeometry, material: THREE.Material, matrix: THREE.Matrix4): void {
    let b = this.buckets.get(key);
    if (!b) {
      b = { geometry, material, mats: [] };
      this.buckets.set(key, b);
    }
    b.mats.push(matrix.clone());
  }

  addAt(key: string, geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Matrix4, local: Xform): void {
    const m = compose(local, new THREE.Matrix4());
    this.add(key, geometry, material, new THREE.Matrix4().multiplyMatrices(parent, m));
  }

  get bucketCount(): number {
    return this.buckets.size;
  }

  flush(target: THREE.Object3D, opts: { castShadow?: boolean; receiveShadow?: boolean } = {}): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    for (const [key, b] of this.buckets) {
      if (b.mats.length === 0) continue;
      const mesh = new THREE.InstancedMesh(b.geometry, b.material, b.mats.length);
      mesh.name = "inst:" + key;
      b.mats.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = opts.castShadow ?? false;
      mesh.receiveShadow = opts.receiveShadow ?? true;
      mesh.computeBoundingSphere();
      target.add(mesh);
      out.push(mesh);
    }
    this.buckets.clear();
    return out;
  }
}

export type WallSide = "north" | "south" | "east" | "west";

/**
 * World matrix placing a local set-piece on a wall's inner face.
 * \`wall\` is the inner wall plane coordinate (room bound), \`along\` is the
 * position along the wall (x for north/south walls, z for east/west walls).
 */
export function placeOnWall(side: WallSide, wall: number, along: number, y = 0, inset = 0): THREE.Matrix4 {
  let pos: [number, number, number];
  let yaw: number;
  switch (side) {
    case "south": // wall at minZ, room is +Z
      pos = [along, y, wall + inset];
      yaw = 0;
      break;
    case "north": // wall at maxZ, room is -Z
      pos = [along, y, wall - inset];
      yaw = Math.PI;
      break;
    case "west": // wall at minX, room is +X
      pos = [wall + inset, y, along];
      yaw = Math.PI / 2;
      break;
    case "east": // wall at maxX, room is -X
    default:
      pos = [wall - inset, y, along];
      yaw = -Math.PI / 2;
      break;
  }
  return compose({ p: pos, r: [0, yaw, 0] });
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material, name?: string): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  if (name) o.name = name;
  o.receiveShadow = true;
  return o;
}


/**
 * Collapse a set-piece group into one mesh per material, flattening child
 * meshes and preserving their local transforms (children in skip, and their
 * descendants, are left alone). Cuts a cryo tube from ~13 draws to ~6.
 */
interface BakeBucket {
  material: THREE.Material;
  geos: THREE.BufferGeometry[];
  renderOrder: number;
  name: string;
}

function bakeByMaterial(group: THREE.Group, skip: Set<THREE.Object3D> = new Set()): void {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map<string, BakeBucket>();
  const remove: THREE.Object3D[] = [];
  const tmp = new THREE.Matrix4();
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!(m as unknown as { isMesh?: boolean }).isMesh) return;
    let a: THREE.Object3D | null = m;
    while (a && a !== group) {
      if (skip.has(a)) return;
      a = a.parent;
    }
    const mat = m.material as THREE.Material;
    const im = m as THREE.InstancedMesh;
    const isInst = Boolean((im as unknown as { isInstancedMesh?: boolean }).isInstancedMesh);
    const count = isInst ? im.count : 1;
    for (let i = 0; i < count; i++) {
      const g = m.geometry.clone();
      const world = new THREE.Matrix4().copy(m.matrixWorld);
      if (isInst) {
        im.getMatrixAt(i, tmp);
        world.multiply(tmp);
        if (im.instanceColor) {
          const col = new THREE.Color();
          im.getColorAt(i, col);
          const n = g.attributes.position!.count;
          const arr = new Float32Array(n * 3);
          for (let k = 0; k < n; k++) {
            arr[k * 3] = col.r;
            arr[k * 3 + 1] = col.g;
            arr[k * 3 + 2] = col.b;
          }
          g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
        }
      }
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, world));
      const key = mat.uuid + (g.attributes.color ? "+vc" : "");
      let b = buckets.get(key);
      if (!b) {
        let useMat = mat;
        if (g.attributes.color && !(mat as THREE.MeshStandardMaterial).vertexColors) {
          useMat = mat.clone();
          (useMat as THREE.MeshStandardMaterial).vertexColors = true;
        }
        b = { material: useMat, geos: [], renderOrder: m.renderOrder, name: m.name };
        buckets.set(key, b);
      }
      b.geos.push(g);
    }
    remove.push(m);
  });
  for (const m of remove) {
    m.removeFromParent();
    (m as THREE.Mesh).geometry.dispose();
  }
  // Drop groups left empty by the merge.
  const emptyGroups: THREE.Object3D[] = [];
  group.traverse((o) => {
    if (o !== group && o.children.length === 0 && !(o as unknown as { isMesh?: boolean }).isMesh && !skip.has(o)) emptyGroups.push(o);
  });
  for (const g of emptyGroups) g.removeFromParent();
  for (const b of buckets.values()) {
    const mat = b.material;
    const merged = mesh(merge(b.geos), mat, b.name ? "baked:" + b.name : undefined);
    merged.renderOrder = b.renderOrder;
    group.add(merged);
  }
}

// ---------------------------------------------------------------------------
// Shared prototype geometries (created once per build)
// ---------------------------------------------------------------------------

interface Proto {
  seg: number;
  ibeam: THREE.BufferGeometry;
  bolt: THREE.BufferGeometry;
  pipeSeg: THREE.BufferGeometry; // unit length 1 along +X, radius 1
  flange: THREE.BufferGeometry; // radius 1, axis X
  all: THREE.BufferGeometry[];
}

function makePrototypes(detail: DetailLevel): Proto {
  const seg = detail === "low" ? 6 : detail === "balanced" ? 8 : 12;
  const all: THREE.BufferGeometry[] = [];
  const keep = <T extends THREE.BufferGeometry>(g: T): T => {
    all.push(g);
    return g;
  };

  // Beveled I-beam: web in the wall plane, flanges facing room/wall. 1 m tall, scaled by instance.
  const flangeW = 0.34;
  const depth = 0.26;
  const ft = 0.045;
  const wt = 0.05;
  const shape = new THREE.Shape();
  const hw = flangeW / 2;
  const hd = depth / 2;
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, -hd + ft);
  shape.lineTo(wt / 2, -hd + ft);
  shape.lineTo(wt / 2, hd - ft);
  shape.lineTo(hw, hd - ft);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.lineTo(-hw, hd - ft);
  shape.lineTo(-wt / 2, hd - ft);
  shape.lineTo(-wt / 2, -hd + ft);
  shape.lineTo(-hw, -hd + ft);
  shape.closePath();
  const ibeam = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: detail !== "low",
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 1,
    steps: 1,
  });
  // Extrude goes along +Z; rotate so the beam stands up along +Y, base at y=0.
  ibeam.rotateX(-Math.PI / 2);
  ibeam.translate(0, 0, 0);
  keep(ibeam);

  const bolt = keep(new THREE.CylinderGeometry(0.026, 0.026, 0.022, 6).rotateX(Math.PI / 2));
  const pipeSeg = keep(new THREE.CylinderGeometry(1, 1, 1, seg).rotateZ(Math.PI / 2));
  const flange = keep(new THREE.CylinderGeometry(1, 1, 0.06, seg).rotateZ(Math.PI / 2));
  return { seg, ibeam, bolt, pipeSeg, flange, all };
}

// ---------------------------------------------------------------------------
// 1. Ribbed pilasters + reinforced arches
// ---------------------------------------------------------------------------

export interface PilasterOptions {
  height: number;
  /** Depth the pilaster protrudes from the wall. Keep <= 0.2 for decorative use. */
  depth?: number;
  kickplate?: boolean;
  gusset?: boolean;
}

/**
 * One wall pilaster: beveled I-beam, concrete base kickplate, overhead gusset
 * bracket. Origin at the wall face on the floor.
 */
export function buildPilaster(pal: ArchitecturePalette, opts: PilasterOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = "pilaster";
  const depth = opts.depth ?? 0.18;
  const beamH = opts.height - 0.05;
  const beam = mesh(new THREE.ExtrudeGeometry(ibeamShape(), { depth: beamH, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1 }), pal.steel);
  beam.geometry.rotateX(-Math.PI / 2);
  beam.geometry.translate(0, 0.02, depth / 2 + 0.01);
  g.add(beam);
  if (opts.kickplate ?? true) {
    const kick = mesh(box(0.52, 0.42, depth + 0.06, { p: [0, 0.21, (depth + 0.06) / 2] }), pal.concreteDark);
    g.add(kick);
    const cap = mesh(box(0.56, 0.04, depth + 0.1, { p: [0, 0.43, (depth + 0.1) / 2] }), pal.steelDark);
    g.add(cap);
  }
  if (opts.gusset ?? true) {
    const gus = new THREE.Shape();
    gus.moveTo(0, 0);
    gus.lineTo(depth + 0.55, 0);
    gus.lineTo(0, -0.6);
    gus.closePath();
    const gg = new THREE.ExtrudeGeometry(gus, { depth: 0.04, bevelEnabled: false });
    gg.rotateY(-Math.PI / 2);
    gg.translate(0.02, opts.height - 0.04, 0.0);
    g.add(mesh(gg, pal.steel));
  }
  return g;
}

function ibeamShape(): THREE.Shape {
  const flangeW = 0.34;
  const depth = 0.26;
  const ft = 0.045;
  const wt = 0.05;
  const shape = new THREE.Shape();
  const hw = flangeW / 2;
  const hd = depth / 2;
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, -hd + ft);
  shape.lineTo(wt / 2, -hd + ft);
  shape.lineTo(wt / 2, hd - ft);
  shape.lineTo(hw, hd - ft);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.lineTo(-hw, hd - ft);
  shape.lineTo(-wt / 2, hd - ft);
  shape.lineTo(-wt / 2, -hd + ft);
  shape.lineTo(-hw, -hd + ft);
  shape.closePath();
  return shape;
}

/**
 * Adds an instanced pilaster (+ kickplate + gusset + bolts) at a wall matrix.
 * Pilasters share prototypes, so N pilasters cost 4 instanced draws total.
 */
export function addInstancedPilaster(
  ic: InstanceCollector,
  pal: ArchitecturePalette,
  proto: Proto,
  wallMatrix: THREE.Matrix4,
  height: number,
  depth = 0.18,
): void {
  const beamH = height - 0.08;
  ic.addAt("pilaster-ibeam", proto.ibeam, pal.steel, wallMatrix, {
    p: [0, 0.04, depth / 2 + 0.01],
    s: [1, beamH, 1],
  });
  ic.add("pilaster-kick", KICK_GEO, pal.concreteDark, new THREE.Matrix4().multiplyMatrices(wallMatrix, compose({ p: [0, 0.21, 0.12] })));
  ic.add("pilaster-kickcap", KICKCAP_GEO, pal.steelDark, new THREE.Matrix4().multiplyMatrices(wallMatrix, compose({ p: [0, 0.43, 0.13] })));
  ic.add("pilaster-gusset", GUSSET_GEO, pal.steel, new THREE.Matrix4().multiplyMatrices(wallMatrix, compose({ p: [0, height - 0.02, 0] })));
  for (const y of [0.62, height * 0.5, height - 0.75]) {
    for (const x of [-0.12, 0.12]) {
      ic.add("bolt", proto.bolt, pal.steelDark, new THREE.Matrix4().multiplyMatrices(wallMatrix, compose({ p: [x, y, depth + 0.02] })));
    }
  }
}

const KICK_GEO = box(0.52, 0.42, 0.24);
const KICKCAP_GEO = box(0.56, 0.04, 0.26);
const GUSSET_GEO = (() => {
  const gus = new THREE.Shape();
  gus.moveTo(0, 0);
  gus.lineTo(0.72, 0);
  gus.lineTo(0, -0.62);
  gus.closePath();
  const gg = new THREE.ExtrudeGeometry(gus, { depth: 0.05, bevelEnabled: false });
  gg.rotateY(-Math.PI / 2);
  gg.translate(0.025, 0, 0);
  return gg;
})();

/**
 * Reinforced arch spanning a corridor. Local origin: floor centre of the span,
 * span runs along local X, corridor runs along local Z.
 */
export function buildArch(pal: ArchitecturePalette, span: number, height: number, detail: DetailLevel = "balanced"): THREE.Group {
  const g = new THREE.Group();
  g.name = "arch";
  const legW = 0.22;
  const beamY = height - 0.42;
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    parts.push(box(legW, beamY, 0.3, { p: [sx * (span / 2 - legW / 2 - 0.0), beamY / 2, 0] }));
  }
  parts.push(box(span, 0.3, 0.34, { p: [0, beamY + 0.15, 0] }));
  if (detail !== "low") {
    // Knee braces
    for (const sx of [-1, 1]) {
      parts.push(box(0.9, 0.1, 0.26, { p: [sx * (span / 2 - 0.5), beamY - 0.3, 0], r: [0, 0, sx * -Math.PI / 4] }));
    }
    // Rivet plates at the knees
    for (const sx of [-1, 1]) {
      parts.push(box(0.36, 0.36, 0.38, { p: [sx * (span / 2 - legW / 2), beamY - 0.02, 0] }));
    }
  }
  g.add(mesh(merge(parts), pal.steel, "arch-frame"));
  return g;
}

// ---------------------------------------------------------------------------
// 2. Overhead cable trays, pipe clusters, flanged valves
// ---------------------------------------------------------------------------

export interface RunOptions {
  /** Length of the run along local X. */
  length: number;
  /** Ceiling height; tray hangs just under it. */
  ceiling: number;
  detail?: DetailLevel;
  /** Include a valve wheel partway along the run. */
  valve?: boolean;
  pipes?: number;
}

/**
 * Overhead services: perforated cable tray with cable bundles, a cluster of
 * three insulated pipes with flanges, ceiling hangers, optional flanged valve.
 * Local origin: on the wall face at floor level, run centred on x = 0 along X.
 */
export function buildOverheadServices(
  ic: InstanceCollector,
  pal: ArchitecturePalette,
  proto: Proto,
  wall: THREE.Matrix4,
  opts: RunOptions,
): void {
  const detail = opts.detail ?? "balanced";
  const L = opts.length;
  const ceil = opts.ceiling;
  const trayY = ceil - 0.28;
  const trayZ = 0.42;
  // Tray: bottom + two rails, merged prototype per length is avoided by scaling unit boxes.
  ic.add("tray-bottom", TRAY_BOTTOM, pal.tray, mul(wall, { p: [0, trayY, trayZ], s: [L, 1, 1] }));
  for (const dz of [-0.2, 0.2]) {
    ic.add("tray-rail", TRAY_RAIL, pal.tray, mul(wall, { p: [0, trayY + 0.05, trayZ + dz], s: [L, 1, 1] }));
  }
  const cables = detail === "low" ? 2 : 3;
  for (let i = 0; i < cables; i++) {
    ic.add("cable", proto.pipeSeg, pal.cable, mul(wall, { p: [0, trayY + 0.05, trayZ - 0.1 + i * 0.1], s: [L, 0.028, 0.028] }));
  }
  // Pipe cluster below/beside the tray.
  const pipeCount = opts.pipes ?? 3;
  const mats = [pal.pipeCoolant, pal.pipeSteam, pal.pipeNeutral];
  const keys = ["pipe-cool", "pipe-steam", "pipe-neutral"];
  for (let i = 0; i < pipeCount; i++) {
    const y = ceil - 0.62 - (i % 2) * 0.2;
    const z = 0.2 + Math.floor(i / 2) * 0.0 + i * 0.0;
    const zz = z + (i === 2 ? 0.22 : 0);
    const r = i === 1 ? 0.075 : 0.06;
    ic.add(keys[i % 3]!, proto.pipeSeg, mats[i % 3]!, mul(wall, { p: [0, y, zz], s: [L, r, r] }));
    // Flange couplings every ~2 m.
    const n = Math.max(1, Math.floor(L / 2.0));
    for (let k = 0; k <= n; k++) {
      const x = -L / 2 + (k * L) / n;
      ic.add("flange", proto.flange, pal.steelDark, mul(wall, { p: [x, y, zz], s: [1, r * 1.55, r * 1.55] }));
    }
  }
  // Hangers from ceiling every ~2 m.
  const hn = Math.max(1, Math.round(L / 2.2));
  for (let k = 0; k <= hn; k++) {
    const x = -L / 2 + 0.2 + (k * (L - 0.4)) / hn;
    ic.add("hanger-rod", HANGER_ROD, pal.steelDark, mul(wall, { p: [x, ceil - 0.14, trayZ - 0.2] }));
    ic.add("hanger-rod", HANGER_ROD, pal.steelDark, mul(wall, { p: [x, ceil - 0.14, trayZ + 0.2] }));
    if (detail !== "low") {
      ic.add("hanger-strap", HANGER_STRAP, pal.tray, mul(wall, { p: [x, trayY - 0.03, trayZ] }));
    }
  }
  if (opts.valve) {
    const y = ceil - 0.62;
    const x = L * 0.18;
    ic.add("valve-body", proto.flange, pal.pipeSteam, mul(wall, { p: [x, y, 0.2], s: [2.2, 0.13, 0.13] }));
    ic.add("valve-stem", VALVE_STEM, pal.steelDark, mul(wall, { p: [x, y - 0.2, 0.2] }));
    ic.add("valve-wheel", VALVE_WHEEL, pal.hazardYellow, mul(wall, { p: [x, y - 0.34, 0.2] }));
  }
}

const TRAY_BOTTOM = box(1, 0.025, 0.44);
const TRAY_RAIL = box(1, 0.1, 0.025);
const HANGER_ROD = cyl(0.012, 0.012, 0.28, 5);
const HANGER_STRAP = box(0.04, 0.02, 0.46);
const VALVE_STEM = cyl(0.02, 0.02, 0.3, 6);
const VALVE_WHEEL = new THREE.TorusGeometry(0.13, 0.022, 5, 12).rotateX(Math.PI / 2);

function mul(parent: THREE.Matrix4, local: Xform): THREE.Matrix4 {
  return new THREE.Matrix4().multiplyMatrices(parent, compose(local));
}

// ---------------------------------------------------------------------------
// 3. Cryo-containment tubes
// ---------------------------------------------------------------------------

export interface CryoTubeHandle {
  group: THREE.Group;
  /** Inner column material (clone) so each tube can pulse independently. */
  fluid: THREE.Material;
  broken: boolean;
}

/**
 * Cryo tube: pedestal + console, metallic end caps, glass shell, inner fluid
 * column, collar rings. Broken variant: shattered upper shell, tilted cracked
 * collar, spilled frost patch.
 * Footprint radius ~0.62 m. Origin at floor centre.
 */
export function buildCryoTube(pal: ArchitecturePalette, broken: boolean, detail: DetailLevel = "balanced"): CryoTubeHandle {
  const g = new THREE.Group();
  g.name = broken ? "cryo-tube-broken" : "cryo-tube";
  const seg = detail === "low" ? 10 : detail === "balanced" ? 16 : 24;
  const R = 0.5;
  const baseH = 0.55;
  const tubeH = 2.3;

  const base = mesh(cyl(0.62, 0.68, baseH, seg, { p: [0, baseH / 2, 0] }), pal.steelDark, "cryo-pedestal");
  g.add(base);
  const ring = mesh(new THREE.TorusGeometry(0.6, 0.035, 5, seg).rotateX(Math.PI / 2).translate(0, baseH - 0.02, 0), pal.cryoGlow);
  g.add(ring);
  // Console on the front of the pedestal.
  const console_ = mesh(box(0.46, 0.3, 0.16, { p: [0, 0.62, 0.6], r: [-0.5, 0, 0] }), pal.steel);
  g.add(console_);
  const screen = mesh(box(0.34, 0.18, 0.02, { p: [0, 0.64, 0.69], r: [-0.5, 0, 0] }), broken ? pal.statusRed : pal.cryoGlow);
  g.add(screen);

  const bottomCap = mesh(cyl(R + 0.06, R + 0.08, 0.14, seg, { p: [0, baseH + 0.07, 0] }), pal.steel);
  g.add(bottomCap);

  const fluid = (pal.cryoFluid as THREE.Material).clone();
  const fluidH = broken ? tubeH * 0.35 : tubeH - 0.2;
  const column = mesh(cyl(R * 0.72, R * 0.72, fluidH, seg, { p: [0, baseH + 0.14 + fluidH / 2, 0] }), fluid, "cryo-fluid");
  g.add(column);

  if (!broken) {
    const shell = mesh(new THREE.CylinderGeometry(R, R, tubeH, seg, 1, true).translate(0, baseH + 0.14 + tubeH / 2, 0), pal.glass, "cryo-glass");
    shell.renderOrder = 2;
    g.add(shell);
    const topCap = mesh(cyl(R + 0.08, R + 0.06, 0.18, seg, { p: [0, baseH + 0.14 + tubeH + 0.09, 0] }), pal.steel);
    g.add(topCap);
    const collar = mesh(new THREE.TorusGeometry(R + 0.02, 0.045, 5, seg).rotateX(Math.PI / 2).translate(0, baseH + 0.14 + tubeH * 0.55, 0), pal.steelDark);
    g.add(collar);
    // Vertical frame ribs
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      g.add(mesh(box(0.05, tubeH, 0.05, { p: [Math.cos(a) * (R + 0.02), baseH + 0.14 + tubeH / 2, Math.sin(a) * (R + 0.02)] }), pal.steelDark));
    }
    // Feed pipe from the top cap upward
    g.add(mesh(cyl(0.05, 0.05, 0.9, 6, { p: [0, baseH + tubeH + 0.7, 0] }), pal.pipeCoolant));
  } else {
    // Jagged remaining lower shell: partial cylinder.
    const lower = mesh(
      new THREE.CylinderGeometry(R, R, tubeH * 0.42, seg, 1, true, 0.4, Math.PI * 1.45).translate(0, baseH + 0.14 + tubeH * 0.21, 0),
      pal.glass,
      "cryo-glass-shattered",
    );
    lower.renderOrder = 2;
    g.add(lower);
    // Cracked collar tilted off
    const collar = mesh(new THREE.TorusGeometry(R + 0.02, 0.045, 5, seg, Math.PI * 1.3).rotateX(Math.PI / 2), pal.steelDark);
    collar.position.set(0.12, baseH + 0.14 + tubeH * 0.45, 0.05);
    collar.rotation.z = 0.35;
    g.add(collar);
    // Top cap fallen, leaning against the base
    const cap = mesh(cyl(R + 0.08, R + 0.06, 0.18, seg), pal.steel);
    cap.position.set(0.75, 0.5, 0.35);
    cap.rotation.set(0.2, 0, 1.25);
    g.add(cap);
    // Shards
    const shardMat = pal.glass;
    const shards: Array<[number, number, number, number]> = [
      [0.9, 0.03, -0.4, 0.3],
      [-0.8, 0.03, 0.5, 1.1],
      [0.3, 0.03, 0.95, 2.0],
      [-0.5, 0.03, -0.85, 0.7],
    ];
    if (detail !== "low") {
      for (const [x, y, z, ry] of shards) {
        const sh = mesh(new THREE.TetrahedronGeometry(0.13), shardMat);
        sh.position.set(x, y + 0.05, z);
        sh.rotation.set(0.4, ry, 0.2);
        sh.scale.set(1.6, 0.25, 1);
        g.add(sh);
      }
    }
    const frost = mesh(cyl(1.05, 1.05, 0.012, seg, { p: [0.1, 0.006, 0.1] }), fluid);
    g.add(frost);
  }
  bakeByMaterial(g);
  return { group: g, fluid, broken };
}

// ---------------------------------------------------------------------------
// 4. Floor drains, curbs, debris
// ---------------------------------------------------------------------------

/** Drainage grate: frame + bars. Flat, sits on the floor. Local origin floor centre, long axis X. */
export function grateGeometry(w = 1.2, d = 0.45, bars = 7): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box(w, 0.02, 0.04, { p: [0, 0.01, d / 2] }));
  parts.push(box(w, 0.02, 0.04, { p: [0, 0.01, -d / 2] }));
  parts.push(box(0.04, 0.02, d, { p: [w / 2, 0.01, 0] }));
  parts.push(box(0.04, 0.02, d, { p: [-w / 2, 0.01, 0] }));
  for (let i = 0; i < bars; i++) {
    const x = -w / 2 + ((i + 1) * w) / (bars + 1);
    parts.push(box(0.035, 0.018, d, { p: [x, 0.009, 0] }));
  }
  parts.push(box(w, 0.012, 0.03, { p: [0, 0.008, 0] }));
  return merge(parts);
}

export interface DebrisOptions {
  seed?: number;
  tiles?: number;
  crates?: number;
  bollards?: number;
}

/** Debris cluster prototype pieces. */
const TILE_GEO = box(0.6, 0.025, 0.6);
const TILE_BROKEN_GEO = (() => {
  const s = new THREE.Shape();
  s.moveTo(-0.3, -0.3);
  s.lineTo(0.3, -0.28);
  s.lineTo(0.22, 0.05);
  s.lineTo(0.05, 0.12);
  s.lineTo(-0.1, 0.3);
  s.lineTo(-0.3, 0.26);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.025, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
})();

function crateGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [box(1, 0.9, 1, { p: [0, 0.45, 0] })];
  // Edge battens
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) parts.push(box(0.08, 0.92, 0.08, { p: [sx * 0.47, 0.45, sz * 0.47] }));
  }
  parts.push(box(1.02, 0.07, 1.02, { p: [0, 0.86, 0] }));
  parts.push(box(1.02, 0.07, 1.02, { p: [0, 0.05, 0] }));
  return merge(parts);
}
const CRATE_GEO = crateGeometry();

function bollardGeometry(): THREE.BufferGeometry {
  return merge([
    cyl(0.11, 0.13, 0.95, 8, { p: [0, 0.475, 0] }),
    cyl(0.2, 0.22, 0.06, 8, { p: [0, 0.03, 0] }),
    cyl(0.115, 0.115, 0.12, 8, { p: [0, 0.72, 0] }),
  ]);
}
const BOLLARD_GEO = bollardGeometry();
const BOLLARD_BAND_GEO = cyl(0.118, 0.118, 0.1, 8);

/**
 * Scatter debris around a centre on the floor. Crates here are decorative and
 * must be kept out of walk lanes or matched to an existing collider.
 */
export function addDebrisCluster(
  ic: InstanceCollector,
  pal: ArchitecturePalette,
  center: THREE.Matrix4,
  opts: DebrisOptions = {},
): void {
  const rand = rng(opts.seed ?? 7);
  const tiles = opts.tiles ?? 5;
  for (let i = 0; i < tiles; i++) {
    const x = (rand() - 0.5) * 1.8;
    const z = (rand() - 0.5) * 1.8;
    const tilt = (rand() - 0.5) * 0.35;
    ic.add(i % 2 ? "tile" : "tile-broken", i % 2 ? TILE_GEO : TILE_BROKEN_GEO, pal.debris, mul(center, {
      p: [x, 0.02 + i * 0.012, z],
      r: [tilt, rand() * Math.PI, tilt * 0.7],
    }));
  }
  const crates = opts.crates ?? 0;
  for (let i = 0; i < crates; i++) {
    const toppled = i % 2 === 1;
    ic.add("crate", CRATE_GEO, pal.crate, mul(center, {
      p: [(rand() - 0.5) * 1.2, toppled ? 0.5 : 0, (rand() - 0.5) * 1.2 + 0.6],
      r: toppled ? [0, rand() * 1.2, Math.PI / 2] : [0, rand() * 0.8, 0],
    }));
  }
  const bollards = opts.bollards ?? 0;
  for (let i = 0; i < bollards; i++) {
    const x = -0.9 + i * 0.7;
    const knocked = i === bollards - 1 && bollards > 1;
    const local: Xform = knocked
      ? { p: [x + 0.3, 0.13, 0.9], r: [Math.PI / 2 - 0.1, 0.5, 0] }
      : { p: [x, 0, -0.9] };
    ic.add("bollard", BOLLARD_GEO, pal.hazardYellow, mul(center, local));
    ic.add("bollard-band", BOLLARD_BAND_GEO, pal.hazardBlack, mul(center, knocked ? { p: [x + 0.3, 0.13, 0.55], r: [Math.PI / 2 - 0.1, 0.5, 0] } : { p: [x, 0.72, -0.9] }));
  }
}

/** Curb / skirting board run along a wall. Returns nothing; adds instances. */
export function addCurbRun(ic: InstanceCollector, pal: ArchitecturePalette, wall: THREE.Matrix4, length: number): void {
  ic.add("curb", CURB_GEO, pal.concreteDark, mul(wall, { p: [0, 0.11, 0.06], s: [length, 1, 1] }));
  ic.add("curb-cap", CURB_CAP_GEO, pal.steelDark, mul(wall, { p: [0, 0.225, 0.065], s: [length, 1, 1] }));
}
const CURB_GEO = box(1, 0.22, 0.12);
const CURB_CAP_GEO = box(1, 0.025, 0.14);

// ---------------------------------------------------------------------------
// 5. Window barricades
// ---------------------------------------------------------------------------

export interface BarricadeHandle {
  id: string;
  group: THREE.Group;
  boards: THREE.Mesh[];
  splinters: THREE.Mesh[];
  maxBoards: number;
  setBoards(boards: number): void;
}

export interface BarricadeOptions {
  id: string;
  /** Opening width. Map barricade gaps are 2.3 m. */
  width?: number;
  height?: number;
  maxBoards?: number;
  detail?: DetailLevel;
}

/**
 * Heavy framed window barricade. Local origin: centre of the opening at the
 * inner wall face, floor level; +Z into the room.
 * Boards index 0..maxBoards-1 are shown for i < boards, matching the existing
 * renderer rule (children visible when i < bar.boards).
 */
export function buildWindowBarricade(pal: ArchitecturePalette, opts: BarricadeOptions): BarricadeHandle {
  const width = opts.width ?? 2.3;
  const height = opts.height ?? 2.4;
  const maxBoards = opts.maxBoards ?? 6;
  const detail = opts.detail ?? "balanced";
  const g = new THREE.Group();
  g.name = "barricade-" + opts.id;

  // Dark recess behind the boards (window void / exterior shaft).
  const recess = mesh(box(width, height, 0.05, { p: [0, height / 2, -0.3] }), pal.hazardBlack, "barricade-void");
  g.add(recess);

  const frame: THREE.BufferGeometry[] = [];
  const jamb = 0.22;
  frame.push(box(jamb, height + 0.3, 0.36, { p: [-(width / 2 + jamb / 2), (height + 0.3) / 2, 0.02] }));
  frame.push(box(jamb, height + 0.3, 0.36, { p: [width / 2 + jamb / 2, (height + 0.3) / 2, 0.02] }));
  // Concrete lintel
  frame.push(box(width + jamb * 2 + 0.3, 0.36, 0.46, { p: [0, height + 0.18, 0.04] }));
  // Sill
  frame.push(box(width + jamb * 2, 0.18, 0.42, { p: [0, 0.09, 0.06] }));
  g.add(mesh(merge(frame), pal.concrete, "barricade-concrete"));

  // Steel blast-shutter framing: inner steel reveal + shutter slat housing above.
  const steel: THREE.BufferGeometry[] = [];
  steel.push(box(0.08, height, 0.1, { p: [-(width / 2 - 0.04), height / 2, 0.16] }));
  steel.push(box(0.08, height, 0.1, { p: [width / 2 - 0.04, height / 2, 0.16] }));
  steel.push(box(width, 0.08, 0.1, { p: [0, height - 0.04, 0.16] }));
  steel.push(box(width + 0.5, 0.26, 0.3, { p: [0, height + 0.5, 0.12] }));
  if (detail !== "low") {
    for (let i = 0; i < 3; i++) steel.push(box(width + 0.46, 0.02, 0.31, { p: [0, height + 0.42 + i * 0.08, 0.12] }));
  }
  g.add(mesh(merge(steel), pal.steelDark, "barricade-steel"));

  // Hazard chevrons on the jambs (merged).
  const hz: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      hz.push(box(0.16, 0.1, 0.01, { p: [sx * (width / 2 + jamb / 2), 0.5 + i * 0.42, 0.205], r: [0, 0, 0.6] }));
    }
  }
  g.add(mesh(merge(hz), pal.hazardYellow, "barricade-hazard"));

  // Boards: angled, alternating tilt. One InstancedMesh for boards, one for
  // splinter stubs; hidden slots are scaled to zero.
  const rand = rng(opts.id.length * 977 + opts.id.charCodeAt(0));
  const boardLen = width + 0.5;
  const boardGeo = box(boardLen, 0.17, 0.045);
  const splinterGeo = merge([
    box(0.34, 0.15, 0.04),
    box(0.16, 0.07, 0.035, { p: [0.22, 0.05, 0], r: [0, 0, 0.5] }),
  ]);
  const boardIM = new THREE.InstancedMesh(boardGeo, pal.wood, maxBoards);
  boardIM.name = "boards";
  boardIM.castShadow = true;
  const splinterIM = new THREE.InstancedMesh(splinterGeo, pal.woodRaw, maxBoards);
  splinterIM.name = "splinters";
  const boardMats: THREE.Matrix4[] = [];
  const splinterMats: THREE.Matrix4[] = [];
  for (let i = 0; i < maxBoards; i++) {
    const y = 0.42 + (i * (height - 0.75)) / Math.max(1, maxBoards - 1);
    const tilt = (i % 2 === 0 ? 1 : -1) * (0.08 + rand() * 0.12);
    boardMats.push(compose({ p: [(rand() - 0.5) * 0.08, y, 0.24 + (i % 2) * 0.012], r: [0, 0, tilt] }));
    splinterMats.push(compose({ p: [-(width / 2 + 0.05), y, 0.24], r: [0, 0, tilt + 0.3] }));
  }
  g.add(boardIM, splinterIM);
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const shown = (im: THREE.InstancedMesh, mats: THREE.Matrix4[], vis: (i: number) => boolean) => {
    mats.forEach((m, i) => im.setMatrixAt(i, vis(i) ? m : zero));
    im.instanceMatrix.needsUpdate = true;
  };
  // Proxy objects keep the public boards[]/splinters[] arrays meaningful.
  const proxy = (im: THREE.InstancedMesh, mats: THREE.Matrix4[], i: number): THREE.Mesh => {
    const o = { visible: true } as { visible: boolean };
    Object.defineProperty(o, "visible", {
      get: () => {
        const m = new THREE.Matrix4();
        im.getMatrixAt(i, m);
        return m.elements[0] !== 0 || m.elements[5] !== 0;
      },
      set: (v: boolean) => {
        im.setMatrixAt(i, v ? mats[i]! : zero);
        im.instanceMatrix.needsUpdate = true;
      },
    });
    return o as unknown as THREE.Mesh;
  };
  const boards: THREE.Mesh[] = Array.from({ length: maxBoards }, (_, i) => proxy(boardIM, boardMats, i));
  const splinters: THREE.Mesh[] = Array.from({ length: maxBoards }, (_, i) => proxy(splinterIM, splinterMats, i));

  const handle: BarricadeHandle = {
    id: opts.id,
    group: g,
    boards,
    splinters,
    maxBoards,
    setBoards(n: number) {
      const count = Math.max(0, Math.min(maxBoards, Math.floor(n)));
      shown(boardIM, boardMats, (i) => i < count);
      shown(splinterIM, splinterMats, (i) => i >= count);
    },
  };
  handle.setBoards(maxBoards);
  return handle;
}

// ---------------------------------------------------------------------------
// 6. Bulkhead blast doors
// ---------------------------------------------------------------------------

export interface BlastDoorHandle {
  id: string;
  group: THREE.Group;
  leaf: THREE.Group;
  setOpen(open: boolean): void;
}

export interface BlastDoorOptions {
  id: string;
  /** Clear opening width. Map door gaps are 5 m. */
  width?: number;
  height?: number;
  locked?: boolean;
  detail?: DetailLevel;
  /** Include a detailed door leaf (replaces the renderer's plain door box). */
  leaf?: boolean;
}

/**
 * Reinforced bulkhead assembly. Local origin: centre of the doorway on the
 * wall plane at floor level; the assembly is symmetric, +Z is one side.
 * Wall thickness in the map is 0.38 m, door blocker half-thickness 0.22 m.
 */
export function buildBlastDoor(pal: ArchitecturePalette, opts: BlastDoorOptions): BlastDoorHandle {
  const width = opts.width ?? 5.0;
  const height = opts.height ?? 3.1;
  const detail = opts.detail ?? "balanced";
  const g = new THREE.Group();
  g.name = "bulkhead-" + opts.id;

  // Recessed frame: jambs + header, extending through the wall.
  const frame: THREE.BufferGeometry[] = [];
  const jamb = 0.34;
  frame.push(box(jamb, height + 0.36, 0.62, { p: [-(width / 2 + jamb / 2), (height + 0.36) / 2, 0] }));
  frame.push(box(jamb, height + 0.36, 0.62, { p: [width / 2 + jamb / 2, (height + 0.36) / 2, 0] }));
  frame.push(box(width + jamb * 2 + 0.2, 0.42, 0.7, { p: [0, height + 0.21, 0] }));
  // Angled header chamfers
  for (const sx of [-1, 1]) frame.push(box(0.5, 0.5, 0.64, { p: [sx * (width / 2 - 0.05), height + 0.0, 0], r: [0, 0, Math.PI / 4] }));
  g.add(mesh(merge(frame), pal.steel, "bulkhead-frame"));

  // Concrete surround blocks
  const surround: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) surround.push(box(0.3, height + 0.8, 0.5, { p: [sx * (width / 2 + jamb + 0.15), (height + 0.8) / 2, 0] }));
  g.add(mesh(merge(surround), pal.concrete, "bulkhead-surround"));

  // Hydraulic pistons on both jambs, both faces.
  const pistons: THREE.BufferGeometry[] = [];
  const rods: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (width / 2 + jamb / 2);
      pistons.push(cyl(0.07, 0.07, 1.3, 8, { p: [x, height * 0.62, sz * 0.36] }));
      rods.push(cyl(0.035, 0.035, 0.9, 6, { p: [x, height * 0.62 - 1.05, sz * 0.36] }));
      pistons.push(box(0.18, 0.1, 0.12, { p: [x, height * 0.62 + 0.68, sz * 0.34] }));
    }
  }
  g.add(mesh(merge(pistons), pal.steelDark, "bulkhead-pistons"));
  g.add(mesh(merge(rods), pal.chrome, "bulkhead-rods"));

  // Status light bar above the header, both faces (visibility toggled in setOpen).
  const statusGeo = merge([
    box(1, 0.1, 0.04, { p: [0, 0, 0.36] }),
    box(1, 0.1, 0.04, { p: [0, 0, -0.36] }),
  ]);
  const red = mesh(statusGeo, pal.statusRed, "status-closed");
  const green = mesh(statusGeo, pal.statusGreen, "status-open");
  for (const st of [red, green]) {
    st.position.set(0, height + 0.5, 0);
    st.scale.set(width * 0.6, 1, 1);
  }
  g.add(red, green);

  // Hazard threshold strip on the floor through the doorway.
  const stripParts: THREE.BufferGeometry[] = [box(width, 0.012, 0.7, { p: [0, 0.006, 0] })];
  g.add(mesh(merge(stripParts), pal.hazardYellow, "threshold"));
  const chevrons: THREE.BufferGeometry[] = [];
  const n = Math.floor(width / 0.5);
  for (let i = 0; i < n; i++) {
    if (i % 2 === 0) continue;
    chevrons.push(box(0.24, 0.014, 0.7, { p: [-width / 2 + 0.25 + i * 0.5, 0.007, 0] }));
  }
  g.add(mesh(merge(chevrons), pal.hazardBlack, "threshold-stripes"));

  // Door leaf
  const leaf = new THREE.Group();
  leaf.name = "bulkhead-leaf";
  if (opts.leaf ?? true) {
    const slabParts: THREE.BufferGeometry[] = [box(width - 0.04, height, 0.3, { p: [0, height / 2, 0] })];
    // Ribs and centre seam
    const ribs = detail === "low" ? 2 : 4;
    for (let i = 0; i < ribs; i++) {
      const y = 0.5 + (i * (height - 1.0)) / Math.max(1, ribs - 1);
      slabParts.push(box(width - 0.3, 0.12, 0.06, { p: [0, y, 0.17] }));
      slabParts.push(box(width - 0.3, 0.12, 0.06, { p: [0, y, -0.17] }));
    }
    const base = opts.locked ? pal.steelDark : pal.doorSlab;
    const tint = (geo: THREE.BufferGeometry, from: THREE.Material): THREE.BufferGeometry => {
      const a = (base as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1);
      const bcol = (from as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1);
      const n = geo.attributes.position!.count;
      const arr = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) {
        arr[k * 3] = bcol.r / Math.max(a.r, 1e-3);
        arr[k * 3 + 1] = bcol.g / Math.max(a.g, 1e-3);
        arr[k * 3 + 2] = bcol.b / Math.max(a.b, 1e-3);
      }
      geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      return geo;
    };
    const white = (geo: THREE.BufferGeometry): THREE.BufferGeometry => {
      const n = geo.attributes.position!.count;
      geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
      return geo;
    };
    const slabGeo = white(merge(slabParts));
    const seamGeo = tint(merge([
      box(0.05, height - 0.1, 0.02, { p: [0, height / 2, 0.205] }),
      box(0.05, height - 0.1, 0.02, { p: [0, height / 2, -0.205] }),
    ]), pal.steelDark);
    const hzGeo = tint(merge([
      box(width - 0.2, 0.18, 0.015, { p: [0, 0.22, 0.2] }),
      box(width - 0.2, 0.18, 0.015, { p: [0, 0.22, -0.2] }),
    ]), pal.hazardYellow);
    const leafMat = base.clone();
    (leafMat as THREE.MeshStandardMaterial).vertexColors = true;
    leaf.add(mesh(merge([slabGeo, seamGeo, hzGeo]), leafMat, "leaf-slab"));
  }
  bakeByMaterial(leaf);
  g.add(leaf);

  const handle: BlastDoorHandle = {
    id: opts.id,
    group: g,
    leaf,
    setOpen(open: boolean) {
      leaf.visible = !open;
      red.visible = !open;
      green.visible = open;
    },
  };
  handle.setOpen(false);
  return handle;
}

// ---------------------------------------------------------------------------
// Layout data (mirrors src/game/map.ts on branch cursor/gamepad-controller-support-9c6e)
// ---------------------------------------------------------------------------

export interface RoomRect {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

export const BAY_CONDUIT_ROOMS: RoomRect[] = [
  { id: "bay", minX: -10, maxX: 10, minZ: -10, maxZ: 10, height: 4.6 },
  { id: "east", minX: 10, maxX: 16, minZ: -2.5, maxZ: 2.5, height: 3.5 },
  { id: "north", minX: 22, maxX: 28, minZ: 8, maxZ: 16, height: 3.5 },
  { id: "west", minX: 4, maxX: 12, minZ: 22, maxZ: 28, height: 3.5 },
  { id: "south", minX: -8, maxX: -2, minZ: 10, maxZ: 16, height: 3.5 },
];

interface DoorSpot {
  id: string;
  axis: "x" | "z";
  wall: number;
  gapMin: number;
  gapMax: number;
  locked?: boolean;
}

/** Doors that touch the bay or a conduit. */
export const BAY_CONDUIT_DOORS: DoorSpot[] = [
  { id: "d-bay-east", axis: "x", wall: 10, gapMin: -2.5, gapMax: 2.5 },
  { id: "d-east-power", axis: "x", wall: 16, gapMin: -2.5, gapMax: 2.5 },
  { id: "d-power-north", axis: "z", wall: 8, gapMin: 22, gapMax: 28 },
  { id: "d-north-lab", axis: "z", wall: 16, gapMin: 22, gapMax: 28 },
  { id: "d-lab-west", axis: "x", wall: 12, gapMin: 22, gapMax: 28 },
  { id: "d-west-archives", axis: "x", wall: 4, gapMin: 22, gapMax: 28 },
  { id: "d-archives-south", axis: "z", wall: 16, gapMin: -8, gapMax: -2 },
  { id: "d-south-bay", axis: "z", wall: 10, gapMin: -8, gapMax: -2 },
];

interface BarricadeSpot {
  id: string;
  x: number;
  z: number;
  axis: "x" | "z";
}

export const BAY_BARRICADES: BarricadeSpot[] = [
  { id: "b-bay-s", x: 0, z: -10, axis: "z" },
  { id: "b-bay-w", x: -10, z: 0, axis: "x" },
];

// ---------------------------------------------------------------------------
// Full layout builder
// ---------------------------------------------------------------------------

export interface SceneStats {
  drawCalls: number;
  triangles: number;
  instancedMeshes: number;
  instances: number;
}

export interface BayConduitsHandle {
  root: THREE.Group;
  barricades: Map<string, BarricadeHandle>;
  doors: Map<string, BlastDoorHandle>;
  cryoTubes: CryoTubeHandle[];
  palette: ArchitecturePalette;
  setBarricadeBoards(id: string, boards: number): void;
  setDoorOpen(id: string, open: boolean): void;
  /** Convenience: feed snapshot.doors / snapshot.barricades straight in. */
  sync(state: { doors?: ReadonlyArray<{ id: string; open: boolean }>; barricades?: ReadonlyArray<{ id: string; boards: number }> }): void;
  /** Gentle cryo fluid pulse; call from the render loop with elapsed seconds. */
  update(time: number): void;
  stats(): SceneStats;
  dispose(): void;
}

export function measureStats(root: THREE.Object3D): SceneStats {
  let drawCalls = 0;
  let triangles = 0;
  let instancedMeshes = 0;
  let instances = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!(m as unknown as { isMesh?: boolean }).isMesh) return;
    const mats = Array.isArray(m.material) ? m.material.length : 1;
    const tris = triangleCount(m.geometry);
    const im = m as THREE.InstancedMesh;
    if ((im as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) {
      instancedMeshes++;
      instances += im.count;
      drawCalls += mats;
      triangles += tris * im.count;
    } else {
      drawCalls += mats;
      triangles += tris;
    }
  });
  return { drawCalls, triangles, instancedMeshes, instances };
}

interface WallRun {
  side: WallSide;
  wall: number;
  from: number;
  to: number;
  /** Gaps [min,max] along the wall where nothing is mounted. */
  gaps: Array<[number, number]>;
  height: number;
  ceiling: number;
  pilasterStep: number;
  valve?: boolean;
}

function inGaps(v: number, gaps: Array<[number, number]>, margin: number): boolean {
  return gaps.some(([a, b]) => v > a - margin && v < b + margin);
}

export function buildBayConduits(options: BuildOptions = {}): BayConduitsHandle {
  const pal = resolvePalette(options.palette);
  const detail = options.detail ?? "balanced";
  const proto = makePrototypes(detail);
  const ic = new InstanceCollector();
  const root = new THREE.Group();
  root.name = "bay-conduits-architecture";

  // Wall runs. Gaps: doors (5 m) and barricades (2.3 m), plus stations near walls.
  const runs: WallRun[] = [
    // Bay
    { side: "south", wall: -10, from: -10, to: 10, gaps: [[-1.15, 1.15], [6.4, 8.0]], height: 4.3, ceiling: 4.6, pilasterStep: 3.3 },
    { side: "west", wall: -10, from: -10, to: 10, gaps: [[-1.15, 1.15]], height: 4.3, ceiling: 4.6, pilasterStep: 3.3 },
    { side: "east", wall: 10, from: -10, to: 10, gaps: [[-2.5, 2.5]], height: 4.3, ceiling: 4.6, pilasterStep: 3.3 },
    { side: "north", wall: 10, from: -10, to: 10, gaps: [[-8, -2], [-0.8, 0.8]], height: 4.3, ceiling: 4.6, pilasterStep: 3.3 },
    // East conduit (runs along X; side walls are north/south)
    { side: "south", wall: -2.5, from: 10, to: 16, gaps: [], height: 3.2, ceiling: 3.5, pilasterStep: 2.0 },
    { side: "north", wall: 2.5, from: 10, to: 16, gaps: [], height: 3.2, ceiling: 3.5, pilasterStep: 2.0, valve: true },
    // North conduit (runs along Z; side walls east/west)
    { side: "west", wall: 22, from: 8, to: 16, gaps: [], height: 3.2, ceiling: 3.5, pilasterStep: 2.0 },
    { side: "east", wall: 28, from: 8, to: 16, gaps: [], height: 3.2, ceiling: 3.5, pilasterStep: 2.0, valve: true },
    // West conduit
    { side: "south", wall: 22, from: 4, to: 12, gaps: [], height: 3.2, ceiling: 3.5, pilasterStep: 2.0 },
    { side: "north", wall: 28, from: 4, to: 12, gaps: [], height: 3.2, ceiling: 3.5, pilasterStep: 2.0 },
    // South conduit
    { side: "west", wall: -8, from: 10, to: 16, gaps: [], height: 3.2, ceiling: 3.5, pilasterStep: 2.0, valve: true },
    { side: "east", wall: -2, from: 10, to: 16, gaps: [], height: 3.2, ceiling: 3.5, pilasterStep: 2.0 },
  ];

  for (const run of runs) {
    const len = run.to - run.from;
    // Pilasters
    const count = Math.max(1, Math.floor(len / run.pilasterStep));
    for (let i = 0; i <= count; i++) {
      const along = run.from + 0.6 + (i * (len - 1.2)) / count;
      if (inGaps(along, run.gaps, 0.45)) continue;
      addInstancedPilaster(ic, pal, proto, placeOnWall(run.side, run.wall, along), run.height, 0.18);
    }
    // Curbs: split around gaps.
    const segs = splitAround(run.from, run.to, run.gaps);
    for (const [a, b] of segs) {
      if (b - a < 0.3) continue;
      addCurbRun(ic, pal, placeOnWall(run.side, run.wall, (a + b) / 2), b - a);
    }
    // Overhead services: one run per segment, shortened a touch.
    for (const [a, b] of segs) {
      if (b - a < 1.2) continue;
      const m = placeOnWall(run.side, run.wall, (a + b) / 2);
      buildOverheadServices(ic, pal, proto, m, {
        length: b - a - 0.3,
        ceiling: run.ceiling,
        detail,
        valve: run.valve && b - a > 3,
      });
    }
  }

  // Corridor arches: across each conduit.
  const archGroup = new THREE.Group();
  archGroup.name = "conduit-arches";
  const addArch = (cx: number, cz: number, span: number, yaw: number) => {
    const a = buildArch(pal, span, 3.5, detail);
    a.position.set(cx, 0, cz);
    a.rotation.y = yaw;
    archGroup.add(a);
  };
  for (const x of [11.6, 14.4]) addArch(x, 0, 5.0, Math.PI / 2);
  for (const x of [5.6, 10.4]) addArch(x, 25, 6.0, Math.PI / 2);
  for (const z of [10.0, 14.0]) addArch(25, z, 6.0, 0);
  for (const z of [12.0, 14.0]) addArch(-5, z, 6.0, 0);
  root.add(archGroup);

  // Floor drainage grates.
  const grate = grateGeometry(1.2, 0.45, detail === "low" ? 5 : 7);
  const grateSpots: Array<[number, number, number]> = [
    // bay: ring drains offset from spawn lanes
    [-5.5, -5.5, 0], [5.5, -5.5, 0], [-5.5, 5.5, 0], [5.5, 5.5, 0], [0, -7.8, 0],
    // conduits: centre-line drains
    [13, -1.6, 0], [13, 1.6, 0],
    [23.4, 12, Math.PI / 2], [26.6, 12, Math.PI / 2],
    [8, 23.4, 0], [8, 26.6, 0],
    [-6.6, 13, Math.PI / 2], [-3.4, 13, Math.PI / 2],
  ];
  for (const [x, z, ry] of grateSpots) {
    ic.add("grate", grate, pal.grate, compose({ p: [x, 0.002, z], r: [0, ry, 0] }));
  }

  // Debris clusters: corners and wall margins only.
  addDebrisCluster(ic, pal, compose({ p: [8.9, 0, 8.9] }), { seed: 11, tiles: 5, bollards: 0 });
  addDebrisCluster(ic, pal, compose({ p: [-8.9, 0, -4.2] }), { seed: 23, tiles: 4 });
  addDebrisCluster(ic, pal, compose({ p: [3.0, 0, -9.2] }), { seed: 5, tiles: 4, bollards: 2 });
  addDebrisCluster(ic, pal, compose({ p: [-9.3, 0, 8.8] }), { seed: 31, tiles: 3 });
  addDebrisCluster(ic, pal, compose({ p: [15.2, 0, 2.0] }), { seed: 41, tiles: 3 });
  addDebrisCluster(ic, pal, compose({ p: [27.3, 0, 9.0] }), { seed: 43, tiles: 3 });
  addDebrisCluster(ic, pal, compose({ p: [4.8, 0, 27.3] }), { seed: 47, tiles: 3 });
  addDebrisCluster(ic, pal, compose({ p: [-7.3, 0, 15.3] }), { seed: 53, tiles: 3 });

  // Existing collider props in the bay become detailed crates (matched footprints).
  const crateProps: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [
    { minX: -3.2, maxX: -1.6, minZ: -3.2, maxZ: -1.6 },
    { minX: 2.0, maxX: 3.6, minZ: 2.2, maxZ: 3.8 },
  ];
  crateProps.forEach((c, i) => {
    const w = c.maxX - c.minX;
    const d = c.maxZ - c.minZ;
    const cx = (c.minX + c.maxX) / 2;
    const cz = (c.minZ + c.maxZ) / 2;
    ic.add("crate", CRATE_GEO, pal.crate, compose({ p: [cx, 0, cz], s: [w, 1.1 / 0.9, d], r: [0, i * 0.0, 0] }));
    // second stacked crate, smaller, within footprint
    ic.add("crate", CRATE_GEO, pal.crate, compose({ p: [cx + 0.05, 1.1, cz - 0.05], s: [w * 0.7, 0.7, d * 0.7], r: [0, 0.25, 0] }));
  });

  ic.flush(root);

  // Static batching: everything that never changes visibility is merged in
  // world space into one mesh per material. Dynamic parts (boards, splinters,
  // door leaves, status lights, animated cryo fluid) are excluded.
  const staticBatch = new THREE.Group();
  staticBatch.name = "static-batch";
  root.add(staticBatch);

  // Cryo tubes in the Containment Bay, wall-hugging.
  const cryoTubes: CryoTubeHandle[] = [];
  const cryoSpots: Array<[number, number, boolean, number]> = [
    [-8.9, -6.0, false, Math.PI / 2],
    [-8.9, 5.8, true, Math.PI / 2],
    [8.9, 5.2, false, -Math.PI / 2],
    [8.9, -4.6, true, -Math.PI / 2],
    [4.6, 9.0, false, Math.PI],
    [-3.0, -9.0, false, 0],
  ];
  for (const [x, z, broken, ry] of cryoSpots) {
    const t = buildCryoTube(pal, broken, detail);
    t.group.position.set(x, 0, z);
    t.group.rotation.y = ry;
    root.add(t.group);
    cryoTubes.push(t);
  }

  // Barricades
  const barricades = new Map<string, BarricadeHandle>();
  for (const b of BAY_BARRICADES) {
    const h = buildWindowBarricade(pal, { id: b.id, detail });
    if (b.axis === "z") {
      // south wall, room is +Z
      h.group.position.set(b.x, 0, b.z);
    } else {
      h.group.position.set(b.x, 0, b.z);
      h.group.rotation.y = Math.PI / 2;
    }
    root.add(h.group);
    barricades.set(b.id, h);
  }

  // Blast doors
  const doors = new Map<string, BlastDoorHandle>();
  for (const d of BAY_CONDUIT_DOORS) {
    const h = buildBlastDoor(pal, { id: d.id, width: d.gapMax - d.gapMin, locked: d.locked, detail });
    const c = (d.gapMin + d.gapMax) / 2;
    if (d.axis === "x") {
      h.group.position.set(d.wall, 0, c);
      h.group.rotation.y = Math.PI / 2;
    } else {
      h.group.position.set(c, 0, d.wall);
    }
    root.add(h.group);
    doors.set(d.id, h);
  }

  for (const child of [...root.children]) {
    if ((child as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) staticBatch.add(child);
  }
  // Move arches into the static batch and bake conduit-arches group.
  for (const child of [...archGroup.children]) staticBatch.add(child);
  archGroup.removeFromParent();
  for (const t of cryoTubes) {
    for (const child of [...t.group.children]) {
      const m = child as THREE.Mesh;
      if (m.material === t.fluid) continue; // animated per tube
      if ((m.material as THREE.Material).transparent) continue; // glass keeps per-tube sorting
      child.updateMatrix();
      t.group.updateMatrix();
      const g2 = m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(t.group.matrix, child.matrix));
      t.group.remove(child);
      const holder = new THREE.Mesh(g2, m.material);
      holder.name = child.name;
      staticBatch.add(holder);
    }
  }
  for (const b of barricades.values()) {
    for (const child of [...b.group.children]) {
      if (child.name === "boards" || child.name === "splinters") continue;
      child.updateMatrix();
      b.group.updateMatrix();
      const m = child as THREE.Mesh;
      const g2 = m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(b.group.matrix, child.matrix));
      b.group.remove(child);
      staticBatch.add(new THREE.Mesh(g2, m.material));
    }
  }
  for (const d of doors.values()) {
    for (const child of [...d.group.children]) {
      if (child === d.leaf || child.name.startsWith("status-")) continue;
      child.updateMatrix();
      d.group.updateMatrix();
      const m = child as THREE.Mesh;
      const g2 = m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(d.group.matrix, child.matrix));
      d.group.remove(child);
      staticBatch.add(new THREE.Mesh(g2, m.material));
    }
  }
  bakeByMaterial(staticBatch);

  const handle: BayConduitsHandle = {
    root,
    barricades,
    doors,
    cryoTubes,
    palette: pal,
    setBarricadeBoards(id, boards) {
      barricades.get(id)?.setBoards(boards);
    },
    setDoorOpen(id, open) {
      doors.get(id)?.setOpen(open);
    },
    sync(state) {
      for (const d of state.doors ?? []) doors.get(d.id)?.setOpen(d.open);
      for (const b of state.barricades ?? []) barricades.get(b.id)?.setBoards(b.boards);
    },
    update(time) {
      cryoTubes.forEach((t, i) => {
        const m = t.fluid as THREE.MeshStandardMaterial;
        if (m.emissiveIntensity !== undefined) m.emissiveIntensity = (t.broken ? 0.25 : 0.55) + Math.sin(time * 1.3 + i) * 0.12;
      });
    },
    stats() {
      return measureStats(root);
    },
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if ((m as unknown as { isMesh?: boolean }).isMesh) m.geometry.dispose();
      });
      root.removeFromParent();
    },
  };
  return handle;
}

function splitAround(from: number, to: number, gaps: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...gaps].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  let cursor = from;
  for (const [a, b] of sorted) {
    if (a > cursor) out.push([cursor, Math.min(a, to)]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < to) out.push([cursor, to]);
  return out;
}
