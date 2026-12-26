import type { Aabb, StationKind, Vec2, WeaponId, PerkId } from "./types";
import { MAP_PACKS, type MapId } from "./mapPacks";

export type { MapId };
export { isMapId } from "./mapPacks";

export interface RoomDef {
  id: string;
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  floor: number;
  wall: number;
  light: number;
}

export interface DoorDef {
  id: string;
  name: string;
  axis: "x" | "z";
  wall: number;
  gapMin: number;
  gapMax: number;
  cost: number;
  roomA: string;
  roomB: string;
  locked: boolean;
  startOpen: boolean;
}

export interface BarricadeDef {
  id: string;
  roomId: string;
  x: number;
  z: number;
  axis: "x" | "z";
  outsideX: number;
  outsideZ: number;
}

export interface StationDef {
  id: string;
  kind: StationKind;
  x: number;
  z: number;
  roomId: string;
  label: string;
  weapon?: WeaponId;
  perk?: PerkId;
  cost?: number;
  loreId?: string;
  glyph?: "spiral" | "eye" | "triangle";
}

export const WALL_T = 0.38;
export const PLAYER_R = 0.36;
export const EYE_HEIGHT = 1.62;

const UMBRA_ROOMS: RoomDef[] = [
  { id: "bay", name: "Containment Bay", minX: -10, maxX: 10, minZ: -10, maxZ: 10, height: 4.6, floor: 0x2a383c, wall: 0x3a4c54, light: 0xb8efe4 },
  { id: "east", name: "East Conduit", minX: 10, maxX: 16, minZ: -2.5, maxZ: 2.5, height: 3.5, floor: 0x2c3438, wall: 0x44545c, light: 0xd8e0d0 },
  { id: "power", name: "Generator Substation", minX: 16, maxX: 30, minZ: -8, maxZ: 8, height: 5.0, floor: 0x3a3024, wall: 0x544838, light: 0xffd0a0 },
  { id: "north", name: "North Conduit", minX: 22, maxX: 28, minZ: 8, maxZ: 16, height: 3.5, floor: 0x2c3438, wall: 0x44545c, light: 0xd8e0d0 },
  { id: "lab", name: "Military Lab", minX: 12, maxX: 32, minZ: 16, maxZ: 32, height: 4.8, floor: 0x2a3844, wall: 0x3c5060, light: 0xc8ecff },
  { id: "west", name: "West Conduit", minX: 4, maxX: 12, minZ: 22, maxZ: 28, height: 3.5, floor: 0x2c3438, wall: 0x44545c, light: 0xd8e0d0 },
  { id: "archives", name: "Research Archives", minX: -12, maxX: 4, minZ: 16, maxZ: 34, height: 4.6, floor: 0x3a3228, wall: 0x52483c, light: 0xffe8c4 },
  { id: "south", name: "South Conduit", minX: -8, maxX: -2, minZ: 10, maxZ: 16, height: 3.5, floor: 0x2c3438, wall: 0x44545c, light: 0xd8e0d0 },
  { id: "secret", name: "Experimentation Chamber", minX: -28, maxX: -12, minZ: 20, maxZ: 34, height: 4.4, floor: 0x2a2038, wall: 0x403058, light: 0xd8b8ff },
];

const UMBRA_DOORS: DoorDef[] = [
  { id: "d-bay-east", name: "Blast Door — East Conduit", axis: "x", wall: 10, gapMin: -2.5, gapMax: 2.5, cost: 750, roomA: "bay", roomB: "east", locked: false, startOpen: false },
  { id: "d-east-power", name: "Blast Door — Substation", axis: "x", wall: 16, gapMin: -2.5, gapMax: 2.5, cost: 1000, roomA: "east", roomB: "power", locked: false, startOpen: false },
  { id: "d-power-north", name: "Blast Door — North Conduit", axis: "z", wall: 8, gapMin: 22, gapMax: 28, cost: 1250, roomA: "power", roomB: "north", locked: false, startOpen: false },
  { id: "d-north-lab", name: "Blast Door — Military Lab", axis: "z", wall: 16, gapMin: 22, gapMax: 28, cost: 1250, roomA: "north", roomB: "lab", locked: false, startOpen: false },
  { id: "d-lab-west", name: "Blast Door — West Conduit", axis: "x", wall: 12, gapMin: 22, gapMax: 28, cost: 1250, roomA: "lab", roomB: "west", locked: false, startOpen: false },
  { id: "d-west-archives", name: "Blast Door — Archives", axis: "x", wall: 4, gapMin: 22, gapMax: 28, cost: 1000, roomA: "west", roomB: "archives", locked: false, startOpen: false },
  { id: "d-archives-south", name: "Blast Door — South Conduit", axis: "z", wall: 16, gapMin: -8, gapMax: -2, cost: 1000, roomA: "archives", roomB: "south", locked: false, startOpen: false },
  { id: "d-south-bay", name: "Blast Door — Bay Loop", axis: "z", wall: 10, gapMin: -8, gapMax: -2, cost: 1250, roomA: "south", roomB: "bay", locked: false, startOpen: false },
  { id: "d-secret", name: "Sealed Chamber Door", axis: "x", wall: -12, gapMin: 24, gapMax: 28, cost: 0, roomA: "archives", roomB: "secret", locked: true, startOpen: false },
];

const UMBRA_BARRICADES: BarricadeDef[] = [
  { id: "b-bay-s", roomId: "bay", x: 0, z: -10, axis: "z", outsideX: 0, outsideZ: -13.2 },
  { id: "b-bay-w", roomId: "bay", x: -10, z: 0, axis: "x", outsideX: -13.2, outsideZ: 0 },
  { id: "b-power-e", roomId: "power", x: 30, z: 0, axis: "x", outsideX: 33.2, outsideZ: 0 },
  { id: "b-lab-n", roomId: "lab", x: 22, z: 32, axis: "z", outsideX: 22, outsideZ: 35.2 },
  { id: "b-arch-n", roomId: "archives", x: -4, z: 34, axis: "z", outsideX: -4, outsideZ: 37.2 },
];

const UMBRA_STATIONS: StationDef[] = [
  { id: "buy-ripper", kind: "wallbuy", x: 7.2, z: -8.4, roomId: "bay", label: "Ripper SMG  1000", weapon: "ripper", cost: 1000 },
  { id: "buy-breach", kind: "wallbuy", x: 27.4, z: -6.4, roomId: "power", label: "Breachmaw  1200", weapon: "breachmaw", cost: 1200 },
  { id: "buy-vesper", kind: "wallbuy", x: 29.2, z: 19.2, roomId: "lab", label: "Vesper Carbine  1600", weapon: "vesper", cost: 1600 },
  { id: "buy-viper45", kind: "wallbuy", x: -7.8, z: -2.2, roomId: "bay", label: "Viper-45 SMG  750", weapon: "viper45", cost: 750 },
  { id: "buy-trench", kind: "wallbuy", x: -9.8, z: 24.4, roomId: "archives", label: "Trench-8  1100", weapon: "trench", cost: 1100 },
  { id: "buy-obsidian", kind: "wallbuy", x: 20.6, z: -8.6, roomId: "power", label: "Obsidian-47  1450", weapon: "obsidian", cost: 1450 },
  { id: "buy-longwake", kind: "wallbuy", x: 28.8, z: 29.6, roomId: "lab", label: "Longwake Rail  2200", weapon: "longwake", cost: 2200 },
  { id: "buy-vanguard", kind: "wallbuy", x: 2.6, z: 20.2, roomId: "archives", label: "Vanguard LMG  2400", weapon: "vanguard", cost: 2400 },
  { id: "perk-iron", kind: "perk", x: -7.6, z: 7.6, roomId: "bay", label: "Iron Lattice  2500", perk: "iron", cost: 2500 },
  { id: "perk-slip", kind: "perk", x: 18.2, z: 6.4, roomId: "power", label: "Slipstream  2000", perk: "slipstream", cost: 2000 },
  { id: "perk-rapid", kind: "perk", x: 14.2, z: 30.2, roomId: "lab", label: "Rapid Cycle  3000", perk: "rapid", cost: 3000 },
  { id: "perk-over", kind: "perk", x: 2.2, z: 31.6, roomId: "archives", label: "Overcharge  2500", perk: "overcharge", cost: 2500 },
  { id: "perk-res", kind: "perk", x: 13.0, z: 0.0, roomId: "east", label: "Deep Reserve  2000", perk: "reserve", cost: 2000 },
  { id: "perk-pulse", kind: "perk", x: -10.2, z: 18.4, roomId: "archives", label: "Second Pulse  2000", perk: "pulse", cost: 2000 },
  { id: "reliquary-bay", kind: "reliquary", x: -5.8, z: -7.2, roomId: "bay", label: "Mystery Box  950", cost: 950 },
  { id: "exo-bay", kind: "exo", x: 5.8, z: 7.4, roomId: "bay", label: "EXO Booster Pack  1500", cost: 1500 },
  { id: "armor-bay", kind: "armor", x: 7.6, z: 0.4, roomId: "bay", label: "Armor Bench  1000", cost: 1000 },
  { id: "reliquary-a", kind: "reliquary", x: -3.6, z: 25.4, roomId: "archives", label: "Reliquary  950", cost: 950 },
  { id: "reliquary-b", kind: "reliquary", x: 18.4, z: 20.2, roomId: "lab", label: "Reliquary  950", cost: 950 },
  { id: "forge", kind: "forge", x: 20.4, z: 28.4, roomId: "lab", label: "Umbra Forge  2500", cost: 2500 },
  { id: "power", kind: "power", x: 28.2, z: 6.2, roomId: "power", label: "Restore Facility Power" },
  { id: "glyph-spiral", kind: "glyph", x: 0.0, z: 9.2, roomId: "bay", label: "Spiral Glyph", glyph: "spiral" },
  { id: "glyph-eye", kind: "glyph", x: 30.2, z: 30.2, roomId: "lab", label: "Eye Glyph", glyph: "eye" },
  { id: "glyph-tri", kind: "glyph", x: -10.4, z: 30.4, roomId: "archives", label: "Triangle Glyph", glyph: "triangle" },
  { id: "terminal", kind: "terminal", x: 0.2, z: 32.2, roomId: "archives", label: "Archive Terminal" },
  { id: "log-bay", kind: "log", x: -8.4, z: -8.2, roomId: "bay", label: "Bay Slate", loreId: "bay" },
  { id: "log-lab", kind: "log", x: 14.6, z: 18.4, roomId: "lab", label: "Lab Slate", loreId: "lab" },
  { id: "log-arch", kind: "log", x: -8.8, z: 22.2, roomId: "archives", label: "Archive Index", loreId: "archives" },
  { id: "chamber-gun", kind: "chamber", x: -22.0, z: 27.0, roomId: "secret", label: "Umbra Resonator Cradle" },
  { id: "log-chamber", kind: "log", x: -18.4, z: 31.6, roomId: "secret", label: "Chamber Log", loreId: "chamber" },
];

const UMBRA_PROPS: Aabb[] = [
  { minX: -3.2, maxX: -1.6, minZ: -3.2, maxZ: -1.6 },
  { minX: 2.0, maxX: 3.6, minZ: 2.2, maxZ: 3.8 },
  { minX: 20.4, maxX: 22.2, minZ: -2.4, maxZ: -0.6 },
  { minX: 24.6, maxX: 26.4, minZ: 2.0, maxZ: 3.8 },
  { minX: 16.4, maxX: 18.0, minZ: 24.4, maxZ: 26.2 },
  { minX: 26.4, maxX: 28.2, minZ: 24.8, maxZ: 26.6 },
  { minX: -8.6, maxX: -6.8, minZ: 26.4, maxZ: 28.2 },
  { minX: -1.2, maxX: 0.6, minZ: 20.2, maxZ: 21.8 },
  { minX: -6.45, maxX: -5.15, minZ: -7.65, maxZ: -6.75 },
  { minX: 5.25, maxX: 6.35, minZ: 6.9, maxZ: 7.9 },
  { minX: 7.1, maxX: 8.1, minZ: -0.1, maxZ: 0.9 },
];

export const GLYPH_ORDER = ["spiral", "eye", "triangle"] as const;

export function roomById(id: string): RoomDef {
  const room = ROOMS.find((r) => r.id === id);
  if (!room) throw new Error(`Unknown room ${id}`);
  return room;
}

export function roomAt(x: number, z: number): RoomDef | null {
  for (const room of ROOMS) {
    if (x >= room.minX && x <= room.maxX && z >= room.minZ && z <= room.maxZ) return room;
  }
  return null;
}

export function roomCenter(room: RoomDef): Vec2 {
  return { x: (room.minX + room.maxX) / 2, z: (room.minZ + room.maxZ) / 2 };
}

function doorGapsOnWall(room: RoomDef, axis: "x" | "z", wall: number): Array<{ min: number; max: number }> {
  const gaps: Array<{ min: number; max: number }> = [];
  for (const door of DOORS) {
    if (door.axis !== axis) continue;
    if (Math.abs(door.wall - wall) > 0.01) continue;
    if (door.roomA !== room.id && door.roomB !== room.id) continue;
    gaps.push({ min: door.gapMin, max: door.gapMax });
  }
  for (const b of BARRICADES) {
    if (b.roomId !== room.id) continue;
    if (b.axis !== axis) continue;
    const coord = axis === "x" ? b.x : b.z;
    if (Math.abs(coord - wall) > 0.01) continue;
    const along = axis === "x" ? b.z : b.x;
    gaps.push({ min: along - 1.15, max: along + 1.15 });
  }
  return gaps.sort((a, b) => a.min - b.min);
}

function splitWall(start: number, end: number, gaps: Array<{ min: number; max: number }>): Array<{ min: number; max: number }> {
  const segs: Array<{ min: number; max: number }> = [];
  let cursor = start;
  for (const gap of gaps) {
    const g0 = Math.max(start, gap.min);
    const g1 = Math.min(end, gap.max);
    if (g0 > cursor + 0.05) segs.push({ min: cursor, max: g0 });
    cursor = Math.max(cursor, g1);
  }
  if (end > cursor + 0.05) segs.push({ min: cursor, max: end });
  return segs;
}

export function buildWalls(): Aabb[] {
  const walls: Aabb[] = [];
  const t = WALL_T;
  for (const room of ROOMS) {
    const westGaps = doorGapsOnWall(room, "x", room.minX);
    const eastGaps = doorGapsOnWall(room, "x", room.maxX);
    const southGaps = doorGapsOnWall(room, "z", room.minZ);
    const northGaps = doorGapsOnWall(room, "z", room.maxZ);
    for (const seg of splitWall(room.minZ, room.maxZ, westGaps)) {
      walls.push({ minX: room.minX - t, maxX: room.minX, minZ: seg.min, maxZ: seg.max });
    }
    for (const seg of splitWall(room.minZ, room.maxZ, eastGaps)) {
      walls.push({ minX: room.maxX, maxX: room.maxX + t, minZ: seg.min, maxZ: seg.max });
    }
    for (const seg of splitWall(room.minX, room.maxX, southGaps)) {
      walls.push({ minX: seg.min, maxX: seg.max, minZ: room.minZ - t, maxZ: room.minZ });
    }
    for (const seg of splitWall(room.minX, room.maxX, northGaps)) {
      walls.push({ minX: seg.min, maxX: seg.max, minZ: room.maxZ, maxZ: room.maxZ + t });
    }
  }
  return walls;
}

export function doorBlocker(door: DoorDef): Aabb {
  const t = 0.22;
  if (door.axis === "x") {
    return { minX: door.wall - t, maxX: door.wall + t, minZ: door.gapMin, maxZ: door.gapMax };
  }
  return { minX: door.gapMin, maxX: door.gapMax, minZ: door.wall - t, maxZ: door.wall + t };
}

export function barricadeBlocker(b: BarricadeDef): Aabb {
  if (b.axis === "x") {
    return { minX: b.x - 0.18, maxX: b.x + 0.18, minZ: b.z - 1.15, maxZ: b.z + 1.15 };
  }
  return { minX: b.x - 1.15, maxX: b.x + 1.15, minZ: b.z - 0.18, maxZ: b.z + 0.18 };
}

export function facingYaw(x: number, z: number, yaw: number): number {
  const room = roomAt(x, z);
  if (!room) return yaw;
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const aheadX = x + fx * 3.4;
  const aheadZ = z + fz * 3.4;
  const blocked =
    aheadX < room.minX + 1.4 ||
    aheadX > room.maxX - 1.4 ||
    aheadZ < room.minZ + 1.4 ||
    aheadZ > room.maxZ - 1.4;
  if (!blocked) return yaw;
  const cx = (room.minX + room.maxX) / 2;
  const cz = (room.minZ + room.maxZ) / 2;
  return Math.atan2(-(cx - x), -(cz - z));
}

export function doorCenter(door: DoorDef): Vec2 {
  if (door.axis === "x") return { x: door.wall, z: (door.gapMin + door.gapMax) / 2 };
  return { x: (door.gapMin + door.gapMax) / 2, z: door.wall };
}

export let MAP_ID: MapId = "umbra-9";
export let MAP_NAME = "Umbra-9";
export let START_ROOM = "bay";
export let SECRET_ROOM = "secret";
export let SPAWN = { x: 0, z: 4, yaw: 0 };
export let ROOMS: RoomDef[] = UMBRA_ROOMS;
export let DOORS: DoorDef[] = UMBRA_DOORS;
export let BARRICADES: BarricadeDef[] = UMBRA_BARRICADES;
export let STATIONS: StationDef[] = UMBRA_STATIONS;
export let PROPS: Aabb[] = UMBRA_PROPS;
export let RELIQUARY_IDS: string[] = ["reliquary-a", "reliquary-b"];
export let STATIC_WALLS: Aabb[] = buildWalls();

export function activateMap(id: MapId): void {
  MAP_ID = id;
  if (id === "umbra-9") {
    MAP_NAME = "Umbra-9";
    START_ROOM = "bay";
    SECRET_ROOM = "secret";
    SPAWN = { x: 0, z: 4, yaw: 0 };
    ROOMS = UMBRA_ROOMS;
    DOORS = UMBRA_DOORS;
    BARRICADES = UMBRA_BARRICADES;
    STATIONS = UMBRA_STATIONS;
    PROPS = UMBRA_PROPS;
  } else {
    const pack = MAP_PACKS[id];
    MAP_NAME = pack.name;
    START_ROOM = pack.startRoom;
    SECRET_ROOM = pack.secretRoom;
    SPAWN = { x: pack.spawn.x, z: pack.spawn.z, yaw: pack.spawn.yaw };
    ROOMS = pack.rooms;
    DOORS = pack.doors;
    BARRICADES = pack.barricades;
    STATIONS = pack.stations;
    PROPS = pack.props;
  }
  RELIQUARY_IDS = STATIONS.filter((s) => s.kind === "reliquary").map((s) => s.id);
  if (RELIQUARY_IDS.length === 0) RELIQUARY_IDS = ["reliquary-a"];
  if (!STATIONS.some((s) => s.kind === "armor")) {
    STATIONS = [
      ...STATIONS,
      {
        id: "armor-bench",
        kind: "armor",
        x: SPAWN.x + 2.4,
        z: SPAWN.z - 1.6,
        roomId: START_ROOM,
        label: "Armor I  1500",
        cost: 1500,
      },
    ];
  }
  STATIC_WALLS = buildWalls();
}

export function mapCardStats(): Array<{ id: MapId; name: string; rooms: number; traps: number }> {
  return [
    { id: "umbra-9", name: "Umbra-9", rooms: UMBRA_ROOMS.length, traps: 1 },
    ...Object.values(MAP_PACKS).map((pack) => ({ id: pack.id, name: pack.name, rooms: pack.rooms.length, traps: pack.trapCount })),
  ];
}
