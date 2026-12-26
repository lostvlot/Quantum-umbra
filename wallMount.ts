import { BARRICADES, DOORS, MAP_ID, PROPS, ROOMS, WALL_T, type RoomDef } from "./map";

export type WallSide = "west" | "east" | "south" | "north";

export interface WallMount {
  x: number;
  z: number;
  y: number;
  yaw: number;
  nx: number;
  nz: number;
  wallHeight: number;
  freestanding: boolean;
}

const MIN_MOUNT_WALL = 1.9;
const mountOverrides = new Map<string, WallMount>();

function mountKey(roomId: string, x: number, z: number): string {
  return `${roomId}:${x.toFixed(3)}:${z.toFixed(3)}`;
}

export function clearWallMountOverrides(): void {
  mountOverrides.clear();
}

export function rememberWallMount(roomId: string, x: number, z: number, mount: WallMount): void {
  mountOverrides.set(mountKey(roomId, x, z), mount);
}

/** Distance from the room AABB to the visible inner wall face. */
export function visualWallInset(room: Pick<RoomDef, "id" | "height">, side: WallSide): number {
  if (solidWallHeight(room, side) < MIN_MOUNT_WALL) return 0;
  if (MAP_ID === "blackmoor-rock") return WALL_T;
  if (MAP_ID === "mirelight-outpost") return WALL_T * 0.5;
  return 0;
}

export function solidWallHeight(room: Pick<RoomDef, "id" | "height">, side: WallSide): number {
  if (MAP_ID === "blackmoor-rock") {
    if (room.id === "dockyard" && (side === "south" || side === "east")) return 1.05;
    if (room.id === "lighthouse" && (side === "north" || side === "east")) return 1.35;
    if (room.id === "dockyard" || room.id === "lighthouse") return 3.8;
  }
  if (MAP_ID === "mirelight-outpost") {
    if (room.id === "boardwalk" || room.id === "canal_east" || room.id === "west_walk") return 1.15;
    if (room.id === "dome") return 1.95;
  }
  if (MAP_ID === "voron-cosmodrome" && (room.id === "tarmac" || room.id === "gantry")) return 4.4;
  return room.height;
}

export function roomHasCeiling(room: Pick<RoomDef, "id">): boolean {
  if (MAP_ID === "blackmoor-rock" && (room.id === "dockyard" || room.id === "lighthouse")) return false;
  if (MAP_ID === "voron-cosmodrome" && (room.id === "tarmac" || room.id === "gantry")) return false;
  if (MAP_ID === "mirelight-outpost" && (room.id === "boardwalk" || room.id === "canal_east" || room.id === "west_walk" || room.id === "dome")) {
    return false;
  }
  return true;
}

export function wallMountFor(roomId: string, x: number, z: number): WallMount {
  const cached = mountOverrides.get(mountKey(roomId, x, z));
  if (cached) return cached;
  const room = ROOMS.find((r) => r.id === roomId) ?? ROOMS[0];
  if (!room) return { x, z, y: 1.35, yaw: 0, nx: 0, nz: 1, wallHeight: 3, freestanding: false };
  return mountOnNearestWall(room, x, z);
}

export function mountOnNearestWall(room: RoomDef, x: number, z: number): WallMount {
  const inset = 0.52;
  const faces: Array<{
    side: WallSide;
    d: number;
    nx: number;
    nz: number;
    x: number;
    z: number;
    along: number;
    wallHeight: number;
  }> = [
    { side: "west", d: Math.abs(x - room.minX), nx: 1, nz: 0, x: room.minX + inset, z, along: z, wallHeight: solidWallHeight(room, "west") },
    { side: "east", d: Math.abs(room.maxX - x), nx: -1, nz: 0, x: room.maxX - inset, z, along: z, wallHeight: solidWallHeight(room, "east") },
    { side: "south", d: Math.abs(z - room.minZ), nx: 0, nz: 1, x, z: room.minZ + inset, along: x, wallHeight: solidWallHeight(room, "south") },
    { side: "north", d: Math.abs(room.maxZ - z), nx: 0, nz: -1, x, z: room.maxZ - inset, along: x, wallHeight: solidWallHeight(room, "north") },
  ];
  const solid = faces.filter((face) => face.wallHeight >= MIN_MOUNT_WALL).sort((a, b) => a.d - b.d);
  const face = solid[0];
  if (!face) return freestandingMount(room, x, z);

  const along = clearAlong(room, face, clampAlongSolid(room, face.side, face.along));
  const mountX = face.nx !== 0 ? face.x : along;
  const mountZ = face.nz !== 0 ? face.z : along;
  const y = Math.min(1.38, Math.max(1.08, face.wallHeight - 0.58));
  return {
    x: mountX,
    z: mountZ,
    y,
    nx: face.nx,
    nz: face.nz,
    yaw: Math.atan2(face.nx, face.nz),
    wallHeight: face.wallHeight,
    freestanding: false,
  };
}

function freestandingMount(room: RoomDef, x: number, z: number): WallMount {
  const cx = (room.minX + room.maxX) * 0.5;
  const cz = (room.minZ + room.maxZ) * 0.5;
  let px = Math.min(room.maxX - 1.1, Math.max(room.minX + 1.1, x));
  let pz = Math.min(room.maxZ - 1.1, Math.max(room.minZ + 1.1, z));
  const dx = cx - px;
  const dz = cz - pz;
  const len = Math.hypot(dx, dz) || 1;
  const nx = dx / len;
  const nz = dz / len;
  px += nx * 0.15;
  pz += nz * 0.15;
  return {
    x: px,
    z: pz,
    y: 1.32,
    nx,
    nz,
    yaw: Math.atan2(nx, nz),
    wallHeight: 2.2,
    freestanding: true,
  };
}

function clearAlong(
  room: RoomDef,
  face: { side: WallSide; nx: number; nz: number; x: number; z: number },
  along: number,
): number {
  const axis = face.side === "west" || face.side === "east" ? "x" : "z";
  const start = axis === "x" ? room.minZ : room.minX;
  const end = axis === "x" ? room.maxZ : room.maxX;
  const point = (value: number): { x: number; z: number } =>
    face.nx !== 0 ? { x: face.x, z: value } : { x: value, z: face.z };
  const blocked = (value: number): boolean => {
    const p = point(value);
    return PROPS.some((box) => p.x > box.minX - 1.05 && p.x < box.maxX + 1.05 && p.z > box.minZ - 1.05 && p.z < box.maxZ + 1.05);
  };
  if (!blocked(along)) return along;
  for (let step = 0.35; step <= 4.2; step += 0.35) {
    for (const dir of [-1, 1]) {
      const next = along + dir * step;
      if (next < start + 0.95 || next > end - 0.95) continue;
      const clamped = clampAlongSolid(room, face.side, next);
      if (!blocked(clamped)) return clamped;
    }
  }
  return along;
}

function clampAlongSolid(room: RoomDef, side: WallSide, along: number): number {
  const axis = side === "west" || side === "east" ? "x" : "z";
  const wall = side === "west" ? room.minX : side === "east" ? room.maxX : side === "south" ? room.minZ : room.maxZ;
  const start = axis === "x" ? room.minZ : room.minX;
  const end = axis === "x" ? room.maxZ : room.maxX;
  const gaps: Array<{ min: number; max: number }> = [];
  for (const door of DOORS) {
    if (door.axis !== axis) continue;
    if (Math.abs(door.wall - wall) > 0.05) continue;
    if (door.roomA !== room.id && door.roomB !== room.id) continue;
    gaps.push({ min: door.gapMin - 0.85, max: door.gapMax + 0.85 });
  }
  for (const bar of BARRICADES) {
    if (bar.roomId !== room.id || bar.axis !== axis) continue;
    const coord = axis === "x" ? bar.x : bar.z;
    if (Math.abs(coord - wall) > 0.05) continue;
    const mid = axis === "x" ? bar.z : bar.x;
    gaps.push({ min: mid - 1.9, max: mid + 1.9 });
  }
  let next = Math.min(end - 0.95, Math.max(start + 0.95, along));
  for (const gap of gaps) {
    if (next <= gap.min || next >= gap.max) continue;
    const left = gap.min;
    const right = gap.max;
    next = Math.abs(next - left) < Math.abs(right - next) ? left : right;
    next = Math.min(end - 0.95, Math.max(start + 0.95, next));
  }
  return next;
}

export function pointInsideAnyRoom(x: number, z: number, pad = 0.8): boolean {
  return ROOMS.some((room) => x >= room.minX - pad && x <= room.maxX + pad && z >= room.minZ - pad && z <= room.maxZ + pad);
}
