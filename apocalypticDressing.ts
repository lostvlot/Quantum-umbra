// @ts-nocheck
import * as THREE from "three";
import {
  BANNER_TILES,
  DECAL_TILES,
  createGrimeDecalKit,
  getDecalTileUvRect,
  type BannerStyleName,
  type GrimeDecalKit,
  type GrimeDecalTileName,
  type GrimeQualityTier,
} from "./grimeDecalKit";
import { roomHasCeiling, solidWallHeight, visualWallInset, type WallSide } from "../../game/wallMount";

/**
 * apocalypticDressing.ts — Reusable Apocalyptic Grime, Gore, Torn Banners,
 * Floor Debris & Boarded-Window Framing Dressing Pass
 * Project Quantum Umbra: The Infinite Dead (Agent 17)
 *
 * - Compatible with Umbra-9 (src/game/map.ts) and all 5 Phase 3 maps (mapSchema.ts).
 * - Zero extra dynamic lights, zero colliders, zero external URLs.
 * - Mobile WebGL2 budget: <= 45 draw calls (typically 13) and <= 25,000 triangles.
 * - Strict grounding: all debris sits flush on y = 0, all banners have steel hangers,
 *   all decals respect door/barricade gaps and use polygonOffset to prevent z-fighting.
 */

export interface RoomBounds {
  readonly id: string;
  readonly name?: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly height: number;
}

export interface DoorOpening {
  readonly axis: "x" | "z";
  readonly wall: number;
  readonly gapMin: number;
  readonly gapMax: number;
  readonly roomA: string;
  readonly roomB: string;
}

export interface BarricadeOpening {
  readonly id?: string;
  readonly roomId: string;
  readonly x: number;
  readonly z: number;
  readonly axis: "x" | "z";
  readonly outsideX?: number;
  readonly outsideZ?: number;
}

export interface AvoidAabb {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export type ApocalypticThemeId =
  | "umbra-9"
  | "keno-der-toten"
  | "voron-cosmodrome"
  | "ironwake-ward"
  | "blackmoor-rock"
  | "mirelight-outpost";

export interface ApocalypticDressingOptions {
  readonly rooms: ReadonlyArray<RoomBounds>;
  readonly doors?: ReadonlyArray<DoorOpening>;
  readonly barricades?: ReadonlyArray<BarricadeOpening>;
  readonly avoidBoxes?: ReadonlyArray<AvoidAabb>;
  readonly kit?: GrimeDecalKit;
  readonly quality?: GrimeQualityTier;
  readonly theme?: ApocalypticThemeId;
  /** 0.4 = light, 1.0 = full apocalyptic (default), 1.35 = maximum carnage */
  readonly density?: number;
  readonly seed?: number;
  readonly enableGore?: boolean;
}

export interface ApocalypticDressingStats {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly grimeDecals: number;
  readonly goreDecals: number;
  readonly bannersAndTape: number;
  readonly debrisInstances: number;
  readonly barricadeFrames: number;
}

export interface ApocalypticDressingHandle {
  readonly group: THREE.Group;
  readonly grimeMesh: THREE.Mesh;
  readonly goreMesh: THREE.Mesh;
  readonly bannerMesh: THREE.Mesh;
  readonly kit: GrimeDecalKit;
  readonly stats: ApocalypticDressingStats;
  readonly update: (dt: number) => void;
  readonly setGoreVisible: (visible: boolean) => void;
  readonly dispose: () => void;
}

// ---------------------------------------------------------------------------
// Deterministic PRNG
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

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Wall Gap Splitting (keeps decals & banners off doorways & barricades)
// ---------------------------------------------------------------------------

interface WallSegment {
  readonly roomId: string;
  readonly side: "west" | "east" | "south" | "north";
  readonly axis: "x" | "z";
  readonly wallCoord: number;
  readonly normalX: number;
  readonly normalZ: number;
  readonly segMin: number;
  readonly segMax: number;
  readonly height: number;
}

function getWallGaps(
  room: RoomBounds,
  axis: "x" | "z",
  wallCoord: number,
  doors: ReadonlyArray<DoorOpening>,
  barricades: ReadonlyArray<BarricadeOpening>,
): Array<{ min: number; max: number }> {
  const gaps: Array<{ min: number; max: number }> = [];
  for (const d of doors) {
    if (d.axis !== axis) continue;
    if (Math.abs(d.wall - wallCoord) > 0.08) continue;
    if (d.roomA !== room.id && d.roomB !== room.id) continue;
    gaps.push({ min: d.gapMin - 0.12, max: d.gapMax + 0.12 });
  }
  for (const b of barricades) {
    if (b.roomId !== room.id || b.axis !== axis) continue;
    const c = axis === "x" ? b.x : b.z;
    if (Math.abs(c - wallCoord) > 0.08) continue;
    const along = axis === "x" ? b.z : b.x;
    gaps.push({ min: along - 1.28, max: along + 1.28 });
  }
  return gaps.sort((a, b) => a.min - b.min);
}

function splitInterval(
  start: number,
  end: number,
  gaps: ReadonlyArray<{ min: number; max: number }>,
): Array<{ min: number; max: number }> {
  const segs: Array<{ min: number; max: number }> = [];
  let cursor = start;
  for (const g of gaps) {
    const g0 = Math.max(start, g.min);
    const g1 = Math.min(end, g.max);
    if (g0 > cursor + 0.25) segs.push({ min: cursor, max: g0 });
    cursor = Math.max(cursor, g1);
  }
  if (end > cursor + 0.25) segs.push({ min: cursor, max: end });
  return segs;
}

function computeSolidWallSegments(
  room: RoomBounds,
  doors: ReadonlyArray<DoorOpening>,
  barricades: ReadonlyArray<BarricadeOpening>,
): WallSegment[] {
  const out: WallSegment[] = [];
  const defs: Array<{
    side: WallSegment["side"];
    axis: "x" | "z";
    coord: number;
    nx: number;
    nz: number;
    start: number;
    end: number;
  }> = [
    { side: "west",  axis: "x", coord: room.minX, nx: 1,  nz: 0,  start: room.minZ, end: room.maxZ },
    { side: "east",  axis: "x", coord: room.maxX, nx: -1, nz: 0,  start: room.minZ, end: room.maxZ },
    { side: "south", axis: "z", coord: room.minZ, nx: 0,  nz: 1,  start: room.minX, end: room.maxX },
    { side: "north", axis: "z", coord: room.maxZ, nx: 0,  nz: -1, start: room.minX, end: room.maxX },
  ];

  for (const def of defs) {
    const wallHeight = solidWallHeight(room, def.side as WallSide);
    if (wallHeight < 1.9) continue;
    const inset = visualWallInset(room, def.side as WallSide);
    const faceCoord = def.coord + (def.axis === "x" ? def.nx : def.nz) * inset;
    const gaps = getWallGaps(room, def.axis, def.coord, doors, barricades);
    for (const seg of splitInterval(def.start, def.end, gaps)) {
      out.push({
        roomId: room.id,
        side: def.side,
        axis: def.axis,
        wallCoord: faceCoord,
        normalX: def.nx,
        normalZ: def.nz,
        segMin: seg.min,
        segMax: seg.max,
        height: wallHeight,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Batched Decal Geometry Builder (1 draw call per category)
// ---------------------------------------------------------------------------

class DecalQuadBatch {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly indices: number[] = [];
  public count = 0;

  public addWallQuad(
    cx: number,
    cy: number,
    cz: number,
    nx: number,
    nz: number,
    width: number,
    height: number,
    tile: GrimeDecalTileName,
    rollRad = 0,
    flipU = false,
  ): void {
    // Tangent vector along wall (right-hand rule with up = +Y)
    // right = up x normal = (nz, 0, -nx)
    const rx = nz;
    const rz = -nx;
    const cosR = Math.cos(rollRad);
    const sinR = Math.sin(rollRad);

    // Rotated basis in wall plane
    const ux = rx * cosR;
    const uy = sinR;
    const uz = rz * cosR;

    const vx = -rx * sinR;
    const vy = cosR;
    const vz = -rz * sinR;

    const hw = width * 0.5;
    const hh = height * 0.5;
    const uv = getDecalTileUvRect(tile);
    const uLeft = flipU ? uv.u1 : uv.u0;
    const uRight = flipU ? uv.u0 : uv.u1;

    const base = this.positions.length / 3;
    const corners: Array<[number, number, number, number]> = [
      [-hw, -hh, uLeft, uv.v0],
      [ hw, -hh, uRight, uv.v0],
      [ hw,  hh, uRight, uv.v1],
      [-hw,  hh, uLeft, uv.v1],
    ];

    for (const [lx, ly, tu, tv] of corners) {
      this.positions.push(
        cx + ux * lx + vx * ly,
        cy + uy * lx + vy * ly,
        cz + uz * lx + vz * ly,
      );
      this.normals.push(nx, 0, nz);
      this.uvs.push(tu, tv);
    }

    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.count++;
  }

  public addFloorQuad(
    cx: number,
    cy: number,
    cz: number,
    width: number,
    depth: number,
    yawRad: number,
    tile: GrimeDecalTileName,
    flipU = false,
  ): void {
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const hw = width * 0.5;
    const hd = depth * 0.5;
    const uv = getDecalTileUvRect(tile);
    const uLeft = flipU ? uv.u1 : uv.u0;
    const uRight = flipU ? uv.u0 : uv.u1;

    const base = this.positions.length / 3;
    const corners: Array<[number, number, number, number]> = [
      [-hw,  hd, uLeft, uv.v0],
      [ hw,  hd, uRight, uv.v0],
      [ hw, -hd, uRight, uv.v1],
      [-hw, -hd, uLeft, uv.v1],
    ];

    for (const [lx, lz, tu, tv] of corners) {
      const wx = cx + lx * cosY - lz * sinY;
      const wz = cz + lx * sinY + lz * cosY;
      this.positions.push(wx, cy, wz);
      this.normals.push(0, 1, 0);
      this.uvs.push(tu, tv);
    }

    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.count++;
  }

  public buildGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setIndex(this.indices);
    geo.computeBoundingSphere();
    return geo;
  }
}

// ---------------------------------------------------------------------------
// Batched Torn Banner & Caution Tape Mesh (1 draw call, GPU wind sway)
// ---------------------------------------------------------------------------

class BannerBatch {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly swayPhases: number[] = [];
  private readonly swayMasks: number[] = [];
  private readonly indices: number[] = [];
  public count = 0;

  public addHangingBanner(
    cx: number,
    topY: number,
    cz: number,
    nx: number,
    nz: number,
    width: number,
    height: number,
    style: BannerStyleName,
    phase: number,
    cols = 3,
    rows = 7,
  ): void {
    const rx = nz;
    const rz = -nx;
    const uvRect = BANNER_TILES[style];
    const base = this.positions.length / 3;

    for (let r = 0; r <= rows; r++) {
      const ty = r / rows; // 0 = top pinned, 1 = bottom tattered hem
      const y = topY - ty * height;
      const swayMask = Math.pow(ty, 1.35);
      // Slight natural outward drape curl at bottom
      const drapeOut = Math.sin(ty * Math.PI * 0.75) * 0.028;

      for (let c = 0; c <= cols; c++) {
        const tx = c / cols;
        const along = (tx - 0.5) * width;
        const px = cx + rx * along + nx * drapeOut;
        const pz = cz + rz * along + nz * drapeOut;
        const u = uvRect.u0 + tx * (uvRect.u1 - uvRect.u0);
        const v = uvRect.v1 - ty * (uvRect.v1 - uvRect.v0);

        this.positions.push(px, y, pz);
        this.normals.push(nx, 0, nz);
        this.uvs.push(u, v);
        this.swayPhases.push(phase);
        this.swayMasks.push(swayMask);
      }
    }

    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = base + r * stride + c;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        this.indices.push(a, d, b, b, d, e);
      }
    }
    this.count++;
  }

  public addCautionTapeStrip(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    tapeHeight: number,
    sag: number,
    phase: number,
    segs = 6,
  ): void {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const uvRect = BANNER_TILES.cautionTape;
    const base = this.positions.length / 3;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const px = x0 + dx * t;
      const pz = z0 + dz * t;
      const py = y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * sag;
      const sway = Math.sin(t * Math.PI) * 0.85;
      const vMid = uvRect.v0 + t * (uvRect.v1 - uvRect.v0);

      // Top & bottom edge of tape ribbon
      this.positions.push(px, py + tapeHeight * 0.5, pz);
      this.normals.push(nx, 0, nz);
      this.uvs.push(uvRect.u0, vMid);
      this.swayPhases.push(phase);
      this.swayMasks.push(sway);

      this.positions.push(px, py - tapeHeight * 0.5, pz);
      this.normals.push(nx, 0, nz);
      this.uvs.push(uvRect.u1, vMid);
      this.swayPhases.push(phase);
      this.swayMasks.push(sway);
    }

    for (let s = 0; s < segs; s++) {
      const a = base + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      this.indices.push(a, b, c, c, b, d);
    }
    this.count++;
  }

  public buildGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute("aSwayPhase", new THREE.Float32BufferAttribute(this.swayPhases, 1));
    geo.setAttribute("aSwayMask", new THREE.Float32BufferAttribute(this.swayMasks, 1));
    geo.setIndex(this.indices);
    geo.computeBoundingSphere();
    return geo;
  }
}

// ---------------------------------------------------------------------------
// Procedural Grounded Debris Geometries (all exact minY = 0)
// ---------------------------------------------------------------------------

function makeConcreteChunkGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(0.16, 0);
  const pos = geo.attributes.position;
  if (pos) {
    const rng = mulberry32(88421);
    let minY = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) * (0.9 + rng() * 0.45);
      const y = pos.getY(i) * (0.55 + rng() * 0.35);
      const z = pos.getZ(i) * (0.9 + rng() * 0.45);
      pos.setXYZ(i, x, y, z);
      if (y < minY) minY = y;
    }
    // Shift so lowest point is at y = 0 and flatten underside slightly
    for (let i = 0; i < pos.count; i++) {
      const shiftedY = Math.max(0, pos.getY(i) - minY - 0.012);
      pos.setY(i, shiftedY);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function makeBioBagGeometry(): THREE.BufferGeometry {
  // Closed, slumped sack whose LOWEST surface is the flat base resting on y = 0.
  // (The previous icosahedron version flared its lower ring upward/outward, so the
  // outer rim lip hovered ~5 cm above the floor and exposed dark down-facing
  // underside facets — read as a "floating" bag above its floor contact.)
  const profile: Array<[number, number]> = [
    [0.000, 0.000], // base center, on the floor
    [0.300, 0.000], // flat base out to the contact rim
    [0.318, 0.035], // slumped lower wall rising from the contact rim
    [0.300, 0.105],
    [0.245, 0.175],
    [0.165, 0.235],
    [0.092, 0.300], // gathered neck
    [0.070, 0.345],
    [0.098, 0.385], // tied knot
    [0.060, 0.415],
    [0.000, 0.425],
  ];
  const geo = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    14,
  );
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (y <= 0.0005) continue; // keep the base perfectly flat on y = 0
      // Crumpled plastic folds, fading out at the base contact and the knot tip
      const fade = Math.sin(Math.min(1, y / 0.425) * Math.PI);
      const ang = Math.atan2(z, x);
      const fold = (Math.sin(ang * 5 + y * 9) * 0.014 + Math.sin(ang * 3 - y * 17) * 0.008) * fade;
      const rr = Math.hypot(x, z) || 1;
      pos.setXYZ(i, x + (x / rr) * fold, y + Math.sin(ang * 4 + 1.3) * 0.006 * fade * (y > 0.2 ? 1 : 0), z + (z / rr) * fold);
    }
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

function makeHazardConeGeometry(): THREE.BufferGeometry {
  // Cone (height 0.56) merged conceptually via LatheGeometry with square-ish weighted base
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.20, 0.0),
    new THREE.Vector2(0.20, 0.045),
    new THREE.Vector2(0.145, 0.055),
    new THREE.Vector2(0.042, 0.58),
    new THREE.Vector2(0.032, 0.58),
    new THREE.Vector2(0.0, 0.56),
  ];
  const geo = new THREE.LatheGeometry(pts, 10);
  geo.computeVertexNormals();
  return geo;
}

function makeBarrelGeometry(): THREE.BufferGeometry {
  // 55-gallon industrial drum with rolling ribs, centered at y = 0 (height 0.88, radius 0.29)
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.44),
    new THREE.Vector2(0.29, -0.44),
    new THREE.Vector2(0.295, -0.41),
    new THREE.Vector2(0.282, -0.39),
    new THREE.Vector2(0.282, -0.17),
    new THREE.Vector2(0.302, -0.15),
    new THREE.Vector2(0.282, -0.13),
    new THREE.Vector2(0.282, 0.13),
    new THREE.Vector2(0.302, 0.15),
    new THREE.Vector2(0.282, 0.17),
    new THREE.Vector2(0.282, 0.39),
    new THREE.Vector2(0.295, 0.41),
    new THREE.Vector2(0.29, 0.44),
    new THREE.Vector2(0.0, 0.44),
  ];
  const geo = new THREE.LatheGeometry(pts, 12);
  geo.computeVertexNormals();
  return geo;
}

function makeGroundedBoxGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(0, h * 0.5, 0);
  return geo;
}

// ---------------------------------------------------------------------------
// InstancedMesh Collector Helper
// ---------------------------------------------------------------------------

interface InstanceRecord {
  readonly matrix: THREE.Matrix4;
  readonly color: THREE.Color;
}

function buildInstancedMesh(
  name: string,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  records: ReadonlyArray<InstanceRecord>,
): THREE.InstancedMesh | null {
  if (records.length === 0) return null;
  const mesh = new THREE.InstancedMesh(geo, mat, records.length);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec) continue;
    mesh.setMatrixAt(i, rec.matrix);
    mesh.setColorAt(i, rec.color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

function countGeometryTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) return Math.floor(geo.index.count / 3);
  const pos = geo.attributes.position;
  return pos ? Math.floor(pos.count / 3) : 0;
}

// ---------------------------------------------------------------------------
// Floor Clearance Check
// ---------------------------------------------------------------------------

function isClearFloorPoint(
  x: number,
  z: number,
  radius: number,
  room: RoomBounds,
  doors: ReadonlyArray<DoorOpening>,
  barricades: ReadonlyArray<BarricadeOpening>,
  avoidBoxes: ReadonlyArray<AvoidAabb>,
): boolean {
  if (
    x < room.minX + radius + 0.15 ||
    x > room.maxX - radius - 0.15 ||
    z < room.minZ + radius + 0.15 ||
    z > room.maxZ - radius - 0.15
  ) {
    return false;
  }
  for (const d of doors) {
    if (d.roomA !== room.id && d.roomB !== room.id) continue;
    const dx = d.axis === "x" ? d.wall : (d.gapMin + d.gapMax) * 0.5;
    const dz = d.axis === "x" ? (d.gapMin + d.gapMax) * 0.5 : d.wall;
    if (Math.hypot(x - dx, z - dz) < 2.15 + radius) return false;
  }
  for (const b of barricades) {
    if (b.roomId !== room.id) continue;
    if (Math.hypot(x - b.x, z - b.z) < 1.75 + radius) return false;
  }
  for (const box of avoidBoxes) {
    if (
      x > box.minX - radius - 0.25 &&
      x < box.maxX + radius + 0.25 &&
      z > box.minZ - radius - 0.25 &&
      z < box.maxZ + radius + 0.25
    ) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Theme Palette Presets (Umbra-9 + all 5 Phase 3 maps)
// ---------------------------------------------------------------------------

interface ThemeTuning {
  readonly bannerStyles: ReadonlyArray<BannerStyleName>;
  readonly concreteTint: number;
  readonly barrelTints: ReadonlyArray<number>;
  readonly crateTint: number;
  readonly bagTint: number;
  readonly extraWetness: boolean;
}

const THEME_TUNINGS: Record<ApocalypticThemeId, ThemeTuning> = {
  "umbra-9": {
    bannerStyles: ["quarantineYellow", "breachCrimson", "umbraCharcoal"],
    concreteTint: 0x5c5b55,
    barrelTints: [0x6e311d, 0x3b483d, 0x6e5a28, 0x3a3e44],
    crateTint: 0x5a4734,
    bagTint: 0x8a7624,
    extraWetness: false,
  },
  "keno-der-toten": {
    bannerStyles: ["breachCrimson", "quarantineYellow", "umbraCharcoal"],
    concreteTint: 0x5d524c,
    barrelTints: [0x5e2422, 0x453a32, 0x69502a],
    crateTint: 0x4f3928,
    bagTint: 0x76642a,
    extraWetness: false,
  },
  "voron-cosmodrome": {
    bannerStyles: ["umbraCharcoal", "breachCrimson", "quarantineYellow"],
    concreteTint: 0x686e74,
    barrelTints: [0x5a3428, 0x394b58, 0x625a34],
    crateTint: 0x544b40,
    bagTint: 0x7a6e2e,
    extraWetness: true,
  },
  "ironwake-ward": {
    bannerStyles: ["quarantineYellow", "umbraCharcoal", "breachCrimson"],
    concreteTint: 0x585c54,
    barrelTints: [0x5e3424, 0x36443d, 0x484a48],
    crateTint: 0x524536,
    bagTint: 0x7d702a,
    extraWetness: true,
  },
  "blackmoor-rock": {
    bannerStyles: ["umbraCharcoal", "breachCrimson", "quarantineYellow"],
    concreteTint: 0x4f565c,
    barrelTints: [0x66301f, 0x323b42, 0x4a4538],
    crateTint: 0x4c4034,
    bagTint: 0x6e642b,
    extraWetness: true,
  },
  "mirelight-outpost": {
    bannerStyles: ["quarantineYellow", "umbraCharcoal", "breachCrimson"],
    concreteTint: 0x4c5444,
    barrelTints: [0x63361e, 0x384a34, 0x5c5228],
    crateTint: 0x4e422e,
    bagTint: 0x827424,
    extraWetness: true,
  },
};

// ---------------------------------------------------------------------------
// Main Dressing Builder
// ---------------------------------------------------------------------------

export function buildApocalypticDressing(options: ApocalypticDressingOptions): ApocalypticDressingHandle {
  const {
    rooms,
    doors = [],
    barricades = [],
    avoidBoxes = [],
    quality = "mobile",
    theme = "umbra-9",
    density = 1.0,
    seed = 20261224,
    enableGore = true,
  } = options;

  const ownsKit = !options.kit;
  const kit = options.kit ?? createGrimeDecalKit({ quality, seed });
  const tuning = THEME_TUNINGS[theme];
  const clampedDensity = Math.max(0.35, Math.min(1.4, density));
  // Independent stream for floor decals so their clutter-avoidance retries never reshuffle debris/banner placement.
  const floorDecalRng = mulberry32(seed ^ 0x5f1dec);
  const clutterFootprints: Array<{ x: number; z: number }> = [];
  const pendingFloorDecals: Array<{ room: RoomBounds; count: number }> = [];

  const grimeBatch = new DecalQuadBatch();
  const goreBatch = new DecalQuadBatch();
  const bannerBatch = new BannerBatch();

  // Instanced prop record buckets
  const concreteRecs: InstanceRecord[] = [];
  const ceilingTileRecs: InstanceRecord[] = [];
  const bioBagRecs: InstanceRecord[] = [];
  const paperRecs: InstanceRecord[] = [];
  const casingRecs: InstanceRecord[] = [];
  const coneRecs: InstanceRecord[] = [];
  const barrelRecs: InstanceRecord[] = [];
  const crateRecs: InstanceRecord[] = [];
  const barricadeTrimRecs: InstanceRecord[] = [];
  const bracketRecs: InstanceRecord[] = [];

  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();

  const makeMat = (
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number,
  ): THREE.Matrix4 => {
    tmpPos.set(x, y, z);
    tmpEuler.set(rx, ry, rz, "YXZ");
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(sx, sy, sz);
    return new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScale);
  };

  const stencilTiles: ReadonlyArray<GrimeDecalTileName> = [
    "stencilBreached",
    "stencilContainment",
    "stencilDoNotOpen",
    "chalkTallySos",
  ];

  // Track floor decal layer micro-offset to avoid overlapping floor decal z-fighting
  let floorLayerIdx = 0;
  const nextFloorY = (): number => {
    const y = 0.008 + (floorLayerIdx % 5) * 0.0016;
    floorLayerIdx++;
    return y;
  };

  // =========================================================================
  // 1. Per-Room Wall Grime, Stencils, Gore, Banners, Caution Tape & Debris
  // =========================================================================
  for (let rIdx = 0; rIdx < rooms.length; rIdx++) {
    const room = rooms[rIdx];
    if (!room) continue;
    const rng = mulberry32(seed ^ hashString(room.id) ^ ((rIdx + 1) * 7919));
    const roomW = room.maxX - room.minX;
    const roomD = room.maxZ - room.minZ;
    const area = roomW * roomD;
    const isCorridor = Math.min(roomW, roomD) <= 6.2;

    const wallSegs = computeSolidWallSegments(room, doors, barricades);
    let bannersInRoom = 0;
    const maxBannersInRoom = isCorridor ? 2 : Math.max(2, Math.round(4 * clampedDensity));
    let stencilsInRoom = 0;
    const maxStencilsInRoom = isCorridor ? 2 : 3;

    for (const seg of wallSegs) {
      const segLen = seg.segMax - seg.segMin;
      if (segLen < 0.9) continue;

      const wallOffsetGrime = 0.014;
      const wallOffsetGore = 0.020;
      const segMid = (seg.segMin + seg.segMax) * 0.5;
      let stencilAlong: number | null = null;

      const wallPoint = (along: number, offset: number): [number, number] =>
        seg.axis === "x"
          ? [seg.wallCoord + seg.normalX * offset, along]
          : [along, seg.wallCoord + seg.normalZ * offset];

      // (a) Baseboard damp grime / water-leak band along lower walls
      const grimeStrips = Math.max(1, Math.min(4, Math.floor(segLen / 3.4)));
      for (let g = 0; g < grimeStrips; g++) {
        if (rng() > 0.78 * clampedDensity) continue;
        const frac = (g + 0.5) / grimeStrips;
        const along = seg.segMin + frac * segLen;
        const gw = Math.min(segLen - 0.3, 2.2 + rng() * 1.4);
        const gh = Math.min(seg.height * 0.36, 0.95 + rng() * 0.45);
        const [wx, wz] = wallPoint(along, wallOffsetGrime);
        grimeBatch.addWallQuad(wx, gh * 0.5, wz, seg.normalX, seg.normalZ, gw, gh, "grimeLeak", 0, rng() > 0.5);
      }

      // (b) Rust drips from upper vents/pipes & mold near ceiling
      if (segLen >= 2.2 && rng() < 0.68 * clampedDensity) {
        const along = seg.segMin + 0.8 + rng() * Math.max(0.1, segLen - 1.6);
        const rw = 0.85 + rng() * 0.55;
        const rh = Math.min(seg.height - 0.6, 1.55 + rng() * 0.65);
        const ry = Math.min(seg.height - rh * 0.5 - 0.08, seg.height * 0.68);
        const [wx, wz] = wallPoint(along, wallOffsetGrime);
        grimeBatch.addWallQuad(wx, ry, wz, seg.normalX, seg.normalZ, rw, rh, "rustDrip", 0, rng() > 0.5);
      }

      if (segLen >= 2.6 && rng() < 0.52 * clampedDensity) {
        const along = seg.segMin + 0.95 + rng() * Math.max(0.1, segLen - 1.9);
        const [wx, wz] = wallPoint(along, wallOffsetGrime);
        grimeBatch.addWallQuad(
          wx,
          seg.height - 0.78,
          wz,
          seg.normalX,
          seg.normalZ,
          1.6 + rng() * 0.8,
          1.25 + rng() * 0.4,
          "moldStain",
          (rng() - 0.5) * 0.25,
          rng() > 0.5,
        );
      }

      // (c) Soot blast scorch or cracked glass on selected walls
      if (segLen >= 2.4 && rng() < 0.34 * clampedDensity) {
        const tile: GrimeDecalTileName = rng() < 0.68 ? "sootScorch" : "crackedGlass";
        const along = seg.segMin + 0.9 + rng() * Math.max(0.1, segLen - 1.8);
        const [wx, wz] = wallPoint(along, wallOffsetGrime + 0.002);
        const scorchSpan = Math.max(0.05, seg.height - 2.1);
        grimeBatch.addWallQuad(
          wx,
          Math.min(seg.height - 0.7, 1.2 + rng() * Math.min(1.4, scorchSpan)),
          wz,
          seg.normalX,
          seg.normalZ,
          1.15 + rng() * 0.55,
          1.15 + rng() * 0.55,
          tile,
          (rng() - 0.5) * 0.8,
          rng() > 0.5,
        );
      }

      // (d) Peeling quarantine / biohazard / sector stencils & survivor chalk tallies
      if (segLen >= 2.5 && stencilsInRoom < maxStencilsInRoom && rng() < 0.62 * clampedDensity) {
        const tile = stencilTiles[(rIdx + stencilsInRoom + Math.floor(rng() * 2)) % stencilTiles.length] ?? "stencilBreached";
        const meta = DECAL_TILES[tile];
        const scale = 0.88 + rng() * 0.24;
        const sw = Math.min(segLen - 0.6, meta.defaultWidth * scale);
        const sh = meta.defaultHeight * scale;
        const along = segMid + (rng() - 0.5) * Math.max(0, segLen - sw - 0.8);
        const [wx, wz] = wallPoint(along, wallOffsetGrime + 0.003);
        const stencilY = Math.min(seg.height - sh * 0.5 - 0.08, Math.max(sh * 0.5 + 0.08, 1.62 + (rng() - 0.5) * 0.38));
        grimeBatch.addWallQuad(
          wx,
          stencilY,
          wz,
          seg.normalX,
          seg.normalZ,
          sw,
          sh,
          tile,
          (rng() - 0.5) * 0.07,
          false,
        );
        stencilAlong = along;
        stencilsInRoom++;
      }

      // (e) Wall gore: wet/dried blood splatters, smeared handprints, claw gouges
      if (segLen >= 1.6 && rng() < 0.72 * clampedDensity) {
        const roll = rng();
        const tile: GrimeDecalTileName =
          roll < 0.32
            ? "bloodSplatterWet"
            : roll < 0.58
              ? "bloodSplatterDried"
              : roll < 0.80
                ? "bloodHandprint"
                : "clawScratches";
        const meta = DECAL_TILES[tile];
        const sc = 0.82 + rng() * 0.42;
        const gw = Math.min(segLen - 0.35, meta.defaultWidth * sc);
        const gh = Math.min(seg.height - 0.5, meta.defaultHeight * sc);
        const along = seg.segMin + gw * 0.5 + 0.18 + rng() * Math.max(0.05, segLen - gw - 0.36);
        const gy = Math.min(
          seg.height - gh * 0.5 - 0.06,
          tile === "bloodHandprint" ? 1.25 + rng() * 0.45 : 1.05 + rng() * Math.min(1.15, Math.max(0.05, seg.height - 1.9)),
        );
        const [wx, wz] = wallPoint(along, wallOffsetGore);
        goreBatch.addWallQuad(wx, gy, wz, seg.normalX, seg.normalZ, gw, gh, tile, (rng() - 0.5) * 0.25, rng() > 0.5);
      }

      // (f) Torn hanging containment banners mounted flush on upper wall via steel rod
      if (
        segLen >= 3.2 &&
        seg.height >= 3.3 &&
        bannersInRoom < maxBannersInRoom &&
        rng() < 0.58 * clampedDensity
      ) {
        const bw = 0.74 + rng() * 0.18;
        const bh = Math.min(seg.height - 1.55, 1.75 + rng() * 0.45);
        const topY = Math.min(seg.height - 0.22, 3.95);
        let along = seg.segMin + 1.1 + rng() * Math.max(0.1, segLen - 2.2);
        if (stencilAlong !== null && Math.abs(along - stencilAlong) < 1.65) {
          along = stencilAlong > segMid ? seg.segMin + 0.95 : seg.segMax - 0.95;
        }
        const style = tuning.bannerStyles[(rIdx + bannersInRoom) % tuning.bannerStyles.length] ?? "quarantineYellow";
        const [bx, bz] = wallPoint(along, 0.11);

        bannerBatch.addHangingBanner(
          bx,
          topY,
          bz,
          seg.normalX,
          seg.normalZ,
          bw,
          bh,
          style,
          rng() * Math.PI * 2,
        );

        // Grounded steel wall hanger bar & two wall mount brackets (zero floating!)
        const barYaw = seg.axis === "x" ? Math.PI * 0.5 : 0;
        bracketRecs.push({
          matrix: makeMat(bx, topY + 0.015, bz, 0, barYaw, 0, bw + 0.14, 0.045, 0.045),
          color: new THREE.Color(0x3a3f44),
        });
        // Support arm back into wall
        const [ax, az] = wallPoint(along, 0.055);
        bracketRecs.push({
          matrix: makeMat(ax, topY + 0.015, az, 0, barYaw, 0, 0.05, 0.05, 0.13),
          color: new THREE.Color(0x2c3034),
        });

        bannersInRoom++;
      }
    }

    // (g) Overhead ceiling-suspended banners in tall rooms (headroom >= 2.35 m)
    if (roomHasCeiling(room) && room.height >= 4.2 && roomW >= 7 && roomD >= 7) {
      const overheadCount = Math.min(2, Math.round(1.5 * clampedDensity));
      for (let ob = 0; ob < overheadCount; ob++) {
        const cx = room.minX + roomW * (0.3 + ob * 0.4) + (rng() - 0.5) * 1.2;
        const cz = room.minZ + roomD * (0.32 + (1 - ob) * 0.36) + (rng() - 0.5) * 1.2;
        const bw = 0.86;
        const bh = Math.min(1.65, room.height - 2.65);
        const topY = room.height - 0.36;
        const alongX = ob % 2 === 0;
        const nx = alongX ? 0 : 1;
        const nz = alongX ? 1 : 0;
        const style = tuning.bannerStyles[(rIdx + ob + 1) % tuning.bannerStyles.length] ?? "breachCrimson";

        bannerBatch.addHangingBanner(cx, topY, cz, nx, nz, bw, bh, style, rng() * Math.PI * 2);

        // Top steel crossbar + twin vertical ceiling suspension rods reaching y = room.height
        const rodLen = room.height - topY;
        const barYaw = alongX ? 0 : Math.PI * 0.5;
        bracketRecs.push({
          matrix: makeMat(cx, topY + 0.015, cz, 0, barYaw, 0, bw + 0.14, 0.04, 0.04),
          color: new THREE.Color(0x363b40),
        });
        for (const side of [-1, 1]) {
          const rx = alongX ? cx + side * bw * 0.38 : cx;
          const rz = alongX ? cz : cz + side * bw * 0.38;
          bracketRecs.push({
            matrix: makeMat(rx, topY + rodLen * 0.5, rz, 0, 0, 0, 0.025, rodLen, 0.025),
            color: new THREE.Color(0x2d3236),
          });
        }
      }
    }

    // (h) Diagonal corner caution tape ribbon (anchored to two adjacent walls)
    if (roomW >= 4.5 && roomD >= 4.5 && rng() < 0.75 * clampedDensity) {
      const corner = Math.floor(rng() * 4);
      const span = 1.65 + rng() * 0.9;
      const tapeY = 1.12 + rng() * 0.25;
      const cx0 = corner === 0 || corner === 2 ? room.minX + 0.05 : room.maxX - 0.05;
      const cz0 = corner === 0 || corner === 1 ? room.minZ + span : room.maxZ - span;
      const cx1 = corner === 0 || corner === 2 ? room.minX + span : room.maxX - span;
      const cz1 = corner === 0 || corner === 1 ? room.minZ + 0.05 : room.maxZ - 0.05;
      if (
        isClearFloorPoint((cx0 + cx1) * 0.5, (cz0 + cz1) * 0.5, 0.4, room, doors, barricades, avoidBoxes)
      ) {
        bannerBatch.addCautionTapeStrip(cx0, tapeY, cz0, cx1, tapeY - 0.08, cz1, 0.13, 0.12, rng() * Math.PI * 2);
        // Wall anchor clips
        bracketRecs.push({ matrix: makeMat(cx0, tapeY, cz0, 0, 0, 0, 0.06, 0.06, 0.06), color: new THREE.Color(0x2a2e32) });
        bracketRecs.push({ matrix: makeMat(cx1, tapeY - 0.08, cz1, 0, 0, 0, 0.06, 0.06, 0.06), color: new THREE.Color(0x2a2e32) });
      }
    }

    pendingFloorDecals.push({ room, count: Math.max(2, Math.min(8, Math.round((area / 36) * clampedDensity))) });
    // Advance the room RNG exactly as the original in-place floor-decal loop did (7 draws per decal),
    // so debris/banner placement stays identical while decals are emitted later with clutter avoidance.
    {
      const replayCount = Math.max(2, Math.min(8, Math.round((area / 36) * clampedDensity)));
      for (let f = 0; f < replayCount * 7; f++) rng();
    }

    // (j) Floor Debris & Rubble Scatter (strictly grounded on y = 0)
    // Concrete chunks (perimeter-biased)
    const chunkCount = Math.max(4, Math.min(18, Math.round((area / 18) * clampedDensity)));
    for (let i = 0; i < chunkCount; i++) {
      const nearWall = rng() < 0.75;
      const x = nearWall
        ? rng() < 0.5
          ? room.minX + 0.35 + rng() * 1.3
          : room.maxX - 0.35 - rng() * 1.3
        : room.minX + 0.8 + rng() * Math.max(0.2, roomW - 1.6);
      const z = room.minZ + 0.35 + rng() * Math.max(0.2, roomD - 0.7);
      const sc = 0.65 + rng() * 1.25;
      const shade = 0.78 + rng() * 0.35;
      concreteRecs.push({
        matrix: makeMat(x, 0, z, 0, rng() * Math.PI * 2, 0, sc, sc * (0.65 + rng() * 0.45), sc),
        color: new THREE.Color(tuning.concreteTint).multiplyScalar(shade),
      });
    }

    // Fallen ceiling tiles
    const tileCount = Math.max(1, Math.min(6, Math.round((area / 48) * clampedDensity)));
    for (let i = 0; i < tileCount; i++) {
      const x = room.minX + 0.8 + rng() * Math.max(0.2, roomW - 1.6);
      const z = room.minZ + 0.8 + rng() * Math.max(0.2, roomD - 1.6);
      const shade = 0.72 + rng() * 0.25;
      ceilingTileRecs.push({
        matrix: makeMat(x, 0, z, (rng() - 0.5) * 0.04, rng() * Math.PI * 2, (rng() - 0.5) * 0.04, 0.9 + rng() * 0.25, 1, 0.9 + rng() * 0.25),
        color: new THREE.Color(0x7c7a70).multiplyScalar(shade),
      });
    }

    // Scattered research papers
    const paperCount = Math.max(3, Math.min(12, Math.round((area / 28) * clampedDensity)));
    for (let i = 0; i < paperCount; i++) {
      const x = room.minX + 0.6 + rng() * Math.max(0.2, roomW - 1.2);
      const z = room.minZ + 0.6 + rng() * Math.max(0.2, roomD - 1.2);
      paperRecs.push({
        matrix: makeMat(x, 0.004, z, 0, rng() * Math.PI * 2, 0, 0.85 + rng() * 0.35, 1, 0.85 + rng() * 0.35),
        color: new THREE.Color(rng() < 0.22 ? 0x9b7268 : 0xc4bca6).multiplyScalar(0.82 + rng() * 0.2),
      });
    }

    // Spent brass shell casings (small clusters)
    const casingClusters = isCorridor ? 2 : 3;
    for (let c = 0; c < casingClusters; c++) {
      const cx = room.minX + 1.0 + rng() * Math.max(0.2, roomW - 2.0);
      const cz = room.minZ + 1.0 + rng() * Math.max(0.2, roomD - 2.0);
      const count = 4 + Math.floor(rng() * 5);
      for (let k = 0; k < count; k++) {
        const sx = cx + (rng() - 0.5) * 0.75;
        const sz = cz + (rng() - 0.5) * 0.75;
        casingRecs.push({
          matrix: makeMat(sx, 0.007, sz, 0, rng() * Math.PI * 2, Math.PI * 0.5, 1, 1, 1),
          color: new THREE.Color(0xc8a248),
        });
      }
    }

    // Larger perimeter-safe clutter: barrels, crates, hazard cones, crumpled biohazard bags
    const tryPlaceClutter = (
      attempts: number,
      radius: number,
      onPlace: (x: number, z: number) => void,
    ): void => {
      for (let a = 0; a < attempts; a++) {
        // Bias toward walls/corners so center combat lanes stay clean
        const pickWall = Math.floor(rng() * 4);
        let x: number;
        let z: number;
        if (pickWall === 0) {
          x = room.minX + radius + 0.28 + rng() * 0.75;
          z = room.minZ + radius + 0.5 + rng() * Math.max(0.1, roomD - 1.0 - radius * 2);
        } else if (pickWall === 1) {
          x = room.maxX - radius - 0.28 - rng() * 0.75;
          z = room.minZ + radius + 0.5 + rng() * Math.max(0.1, roomD - 1.0 - radius * 2);
        } else if (pickWall === 2) {
          x = room.minX + radius + 0.5 + rng() * Math.max(0.1, roomW - 1.0 - radius * 2);
          z = room.minZ + radius + 0.28 + rng() * 0.75;
        } else {
          x = room.minX + radius + 0.5 + rng() * Math.max(0.1, roomW - 1.0 - radius * 2);
          z = room.maxZ - radius - 0.28 - rng() * 0.75;
        }
        if (isClearFloorPoint(x, z, radius, room, doors, barricades, avoidBoxes)) {
          onPlace(x, z);
          return;
        }
      }
    };

    const barrelTarget = isCorridor ? 1 : Math.round(2.4 * clampedDensity);
    for (let i = 0; i < barrelTarget; i++) {
      tryPlaceClutter(10, 0.48, (x, z) => {
        const overturned = rng() < 0.55;
        const tint = tuning.barrelTints[Math.floor(rng() * tuning.barrelTints.length)] ?? 0x6e311d;
        const yaw = rng() * Math.PI * 2;
        if (overturned) {
          // Horizontal barrel rests cleanly at y = radius (0.29)
          clutterFootprints.push({ x, z });
          barrelRecs.push({
            matrix: makeMat(x, 0.29, z, 0, yaw, Math.PI * 0.5, 1, 1, 1),
            color: new THREE.Color(tint),
          });
        } else {
          // Upright barrel rests cleanly at y = halfHeight (0.44)
          clutterFootprints.push({ x, z });
          barrelRecs.push({
            matrix: makeMat(x, 0.44, z, 0, yaw, 0, 1, 1, 1),
            color: new THREE.Color(tint),
          });
        }
      });
    }

    const crateTarget = isCorridor ? 0 : Math.round(2.0 * clampedDensity);
    for (let i = 0; i < crateTarget; i++) {
      tryPlaceClutter(10, 0.52, (x, z) => {
        const sc = 0.85 + rng() * 0.35;
        clutterFootprints.push({ x, z });
        crateRecs.push({
          matrix: makeMat(x, 0, z, 0, rng() * Math.PI * 2, 0, sc, sc * (0.8 + rng() * 0.3), sc),
          color: new THREE.Color(tuning.crateTint).multiplyScalar(0.85 + rng() * 0.28),
        });
      });
    }

    const coneTarget = isCorridor ? 1 : Math.round(2.0 * clampedDensity);
    for (let i = 0; i < coneTarget; i++) {
      tryPlaceClutter(8, 0.32, (x, z) => {
        const tipped = rng() < 0.62;
        const yaw = rng() * Math.PI * 2;
        if (tipped) {
          // Tipped cone rests tangent to floor at y = 0.135
          clutterFootprints.push({ x, z });
          coneRecs.push({
            matrix: makeMat(x, 0.135, z, 0, yaw, Math.PI * 0.425, 1, 1, 1),
            color: new THREE.Color(0xc8561e),
          });
        } else {
          clutterFootprints.push({ x, z });
          coneRecs.push({
            matrix: makeMat(x, 0, z, 0, yaw, 0, 1, 1, 1),
            color: new THREE.Color(0xc8561e),
          });
        }
      });
    }

    const bagTarget = isCorridor ? 1 : Math.round(3.0 * clampedDensity);
    for (let i = 0; i < bagTarget; i++) {
      tryPlaceClutter(8, 0.34, (x, z) => {
        const sc = 0.85 + rng() * 0.4;
        clutterFootprints.push({ x, z });
        bioBagRecs.push({
          matrix: makeMat(x, 0, z, 0, rng() * Math.PI * 2, 0, sc, sc * (0.75 + rng() * 0.35), sc),
          color: new THREE.Color(rng() < 0.55 ? tuning.bagTint : 0x26292c),
        });
      });
    }
  }

  // Floor decals (placed after all clutter so stains avoid sitting beside grounded props)
  const nearClutter = (x: number, z: number): boolean =>
    clutterFootprints.some((c) => Math.hypot(c.x - x, c.z - z) < 1.25);
  for (const pending of pendingFloorDecals) {
    const room = pending.room;
    const rng = floorDecalRng;
    const roomW = room.maxX - room.minX;
    const roomD = room.maxZ - room.minZ;
    const floorDecalCount = pending.count;
    for (let f = 0; f < floorDecalCount; f++) {
      let fx = room.minX + 1.1 + rng() * Math.max(0.2, roomW - 2.2);
      let fz = room.minZ + 1.1 + rng() * Math.max(0.2, roomD - 2.2);
      for (let retry = 0; retry < 8 && nearClutter(fx, fz); retry++) {
        fx = room.minX + 1.1 + rng() * Math.max(0.2, roomW - 2.2);
        fz = room.minZ + 1.1 + rng() * Math.max(0.2, roomD - 2.2);
      }
      const yaw = rng() * Math.PI * 2;
      const roll = rng();

      if (roll < 0.30) {
        goreBatch.addFloorQuad(fx, nextFloorY(), fz, 1.45 + rng() * 0.85, 1.35 + rng() * 0.75, yaw, "bloodPoolEdge", rng() > 0.5);
      } else if (roll < 0.56) {
        goreBatch.addFloorQuad(fx, nextFloorY(), fz, 0.95 + rng() * 0.45, 2.05 + rng() * 0.95, yaw, "bloodDragStreak", rng() > 0.5);
      } else if (roll < 0.78) {
        grimeBatch.addFloorQuad(fx, nextFloorY(), fz, 1.5 + rng() * 0.9, 1.35 + rng() * 0.75, yaw, "oilSpill", rng() > 0.5);
      } else {
        grimeBatch.addFloorQuad(fx, nextFloorY(), fz, 1.35 + rng() * 0.75, 1.35 + rng() * 0.75, yaw, "sootScorch", rng() > 0.5);
      }
    }
  }

  // =========================================================================
  // 2. Boarded-Up Window Trim, Splinter Stubs & Claw-Scratch Framing
  // =========================================================================
  for (let bIdx = 0; bIdx < barricades.length; bIdx++) {
    const b = barricades[bIdx];
    if (!b) continue;
    const room = rooms.find((r) => r.id === b.roomId);
    if (!room) continue;
    const rng = mulberry32(seed ^ (bIdx + 1) * 31337);

    // Inward normal pointing into the room
    let nx = 0;
    let nz = 0;
    if (b.axis === "x") {
      nx = Math.abs(b.x - room.minX) < Math.abs(b.x - room.maxX) ? 1 : -1;
    } else {
      nz = Math.abs(b.z - room.minZ) < Math.abs(b.z - room.maxZ) ? 1 : -1;
    }
    const rx = nz;
    const rz = -nx;
    const frameYaw = b.axis === "x" ? Math.PI * 0.5 : 0;
    const wallSide = b.axis === "x"
      ? (Math.abs(b.x - room.minX) < Math.abs(b.x - room.maxX) ? "west" : "east")
      : (Math.abs(b.z - room.minZ) < Math.abs(b.z - room.maxZ) ? "south" : "north");
    const wallSolid = solidWallHeight(room, wallSide) >= 1.9;
    const wallInset = visualWallInset(room, wallSide);

    const frameColor = new THREE.Color(0x3a2e23);
    const splinterColor = new THREE.Color(0x5b4632);

    // Left & right grounded heavy timber/iron jamb posts (y = 0..2.62)
    for (const side of [-1, 1]) {
      const px = b.x + rx * side * 1.18 + nx * 0.06;
      const pz = b.z + rz * side * 1.18 + nz * 0.06;
      barricadeTrimRecs.push({
        matrix: makeMat(px, 0, pz, 0, frameYaw, 0, 0.16, 2.62, 0.18),
        color: frameColor,
      });

      // Jagged splintered broken plank stubs clinging to jamb edges
      for (let s = 0; s < 2; s++) {
        const sy = 0.55 + s * 0.85 + rng() * 0.35;
        const stubLen = 0.28 + rng() * 0.18;
        const sx = b.x + rx * (side * (1.14 - stubLen * 0.38)) + nx * 0.12;
        const sz = b.z + rz * (side * (1.14 - stubLen * 0.38)) + nz * 0.12;
        barricadeTrimRecs.push({
          matrix: makeMat(sx, sy, sz, 0, frameYaw, (rng() - 0.5) * 0.24 * side, stubLen, 0.11, 0.045),
          color: splinterColor,
        });
      }

      // Claw scratches & smeared bloody handprints framing inner wall around barricade
      if (wallSolid) {
        const gx = b.x + rx * side * 1.56 + nx * (0.022 + wallInset);
        const gz = b.z + rz * side * 1.56 + nz * (0.022 + wallInset);
        goreBatch.addWallQuad(gx, 1.38 + (rng() - 0.5) * 0.25, gz, nx, nz, 0.85, 0.85, "clawScratches", (rng() - 0.5) * 0.25, side > 0);
        goreBatch.addWallQuad(gx, 1.62 + (rng() - 0.5) * 0.2, gz, nx, nz, 0.52, 0.78, "bloodHandprint", (rng() - 0.5) * 0.18, side < 0);
      }
    }

    // Header lintel beam & floor sill threshold
    barricadeTrimRecs.push({
      matrix: makeMat(b.x + nx * 0.06, 2.50, b.z + nz * 0.06, 0, frameYaw, 0, 2.56, 0.18, 0.20),
      color: frameColor,
    });
    barricadeTrimRecs.push({
      matrix: makeMat(b.x + nx * 0.06, 0, b.z + nz * 0.06, 0, frameYaw, 0, 2.52, 0.08, 0.22),
      color: new THREE.Color(0x34383b),
    });

    // Blood drag & brass casings on floor right inside barricade
    const inX = b.x + nx * 1.15;
    const inZ = b.z + nz * 1.15;
    goreBatch.addFloorQuad(inX, nextFloorY(), inZ, 1.25, 1.95, Math.atan2(nx, nz), "bloodDragStreak", rng() > 0.5);
    for (let k = 0; k < 6; k++) {
      const cx = inX + (rng() - 0.5) * 1.4;
      const cz = inZ + (rng() - 0.5) * 1.0;
      casingRecs.push({
        matrix: makeMat(cx, 0.007, cz, 0, rng() * Math.PI * 2, Math.PI * 0.5, 1, 1, 1),
        color: new THREE.Color(0xc8a248),
      });
    }
  }

  // =========================================================================
  // 3. Assemble Group & Compute Exact Draw/Triangle Telemetry
  // =========================================================================
  const group = new THREE.Group();
  group.name = "QuApocalypticDressing";

  const grimeGeo = grimeBatch.buildGeometry();
  const grimeMesh = new THREE.Mesh(grimeGeo, kit.grimeMaterial);
  grimeMesh.name = "QuGrimeAndStencils";
  grimeMesh.frustumCulled = false;
  grimeMesh.receiveShadow = true;
  group.add(grimeMesh);

  const goreGeo = goreBatch.buildGeometry();
  const goreMesh = new THREE.Mesh(goreGeo, kit.goreMaterial);
  goreMesh.name = "QuGoreAndClaws";
  goreMesh.frustumCulled = false;
  goreMesh.receiveShadow = true;
  goreMesh.visible = enableGore;
  group.add(goreMesh);

  const bannerGeo = bannerBatch.buildGeometry();
  const bannerMesh = new THREE.Mesh(bannerGeo, kit.bannerMaterial);
  bannerMesh.name = "QuTornBanners";
  bannerMesh.frustumCulled = false;
  group.add(bannerMesh);

  // Instanced debris geometries
  const concreteGeo = makeConcreteChunkGeometry();
  const tileGeo = makeGroundedBoxGeometry(0.58, 0.025, 0.58);
  const bagGeo = makeBioBagGeometry();
  const paperGeo = makeGroundedBoxGeometry(0.24, 0.004, 0.31);
  const casingGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.042, 6);
  const coneGeo = makeHazardConeGeometry();
  const barrelGeo = makeBarrelGeometry();
  const crateGeo = makeGroundedBoxGeometry(0.66, 0.54, 0.66);
  const trimGeo = makeGroundedBoxGeometry(1, 1, 1);
  const bracketGeo = new THREE.BoxGeometry(1, 1, 1);

  const instancedEntries: Array<{
    name: string;
    geo: THREE.BufferGeometry;
    mat: THREE.Material;
    recs: ReadonlyArray<InstanceRecord>;
  }> = [
    { name: "QuDebrisConcrete",     geo: concreteGeo, mat: kit.debrisMaterial,      recs: concreteRecs },
    { name: "QuDebrisCeilingTiles", geo: tileGeo,     mat: kit.debrisMaterial,      recs: ceilingTileRecs },
    { name: "QuDebrisBioBags",      geo: bagGeo,      mat: kit.debrisMaterial,      recs: bioBagRecs },
    { name: "QuDebrisPapers",       geo: paperGeo,    mat: kit.debrisMaterial,      recs: paperRecs },
    { name: "QuDebrisCasings",      geo: casingGeo,   mat: kit.metalDebrisMaterial, recs: casingRecs },
    { name: "QuDebrisHazardCones",  geo: coneGeo,     mat: kit.debrisMaterial,      recs: coneRecs },
    { name: "QuDebrisBarrels",      geo: barrelGeo,   mat: kit.metalDebrisMaterial, recs: barrelRecs },
    { name: "QuDebrisCrates",       geo: crateGeo,    mat: kit.debrisMaterial,      recs: crateRecs },
    { name: "QuBarricadeTrim",      geo: trimGeo,     mat: kit.debrisMaterial,      recs: barricadeTrimRecs },
    { name: "QuBannerBrackets",     geo: bracketGeo,  mat: kit.metalDebrisMaterial, recs: bracketRecs },
  ];

  const disposableGeos: THREE.BufferGeometry[] = [grimeGeo, goreGeo, bannerGeo];
  let drawCalls = (grimeBatch.count > 0 ? 1 : 0) + (goreBatch.count > 0 ? 1 : 0) + (bannerBatch.count > 0 ? 1 : 0);
  let triangles =
    countGeometryTriangles(grimeGeo) +
    countGeometryTriangles(goreGeo) +
    countGeometryTriangles(bannerGeo);
  let debrisInstances = 0;

  for (const entry of instancedEntries) {
    disposableGeos.push(entry.geo);
    const mesh = buildInstancedMesh(entry.name, entry.geo, entry.mat, entry.recs);
    if (mesh) {
      group.add(mesh);
      drawCalls++;
      triangles += countGeometryTriangles(entry.geo) * entry.recs.length;
      debrisInstances += entry.recs.length;
    }
  }

  const stats: ApocalypticDressingStats = {
    drawCalls,
    triangles,
    grimeDecals: grimeBatch.count,
    goreDecals: goreBatch.count,
    bannersAndTape: bannerBatch.count,
    debrisInstances,
    barricadeFrames: barricades.length,
  };

  let elapsed = 0;
  const update = (dt: number): void => {
    elapsed += Math.min(dt, 0.1);
    kit.bannerWindUniform.value = elapsed;
  };

  const setGoreVisible = (visible: boolean): void => {
    goreMesh.visible = visible;
  };

  const dispose = (): void => {
    for (const g of disposableGeos) g.dispose();
    if (ownsKit) kit.dispose();
  };

  return {
    group,
    grimeMesh,
    goreMesh,
    bannerMesh,
    kit,
    stats,
    update,
    setGoreVisible,
    dispose,
  };
}
