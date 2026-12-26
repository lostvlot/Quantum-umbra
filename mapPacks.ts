import type { Aabb } from "./types";
import type { BarricadeDef, DoorDef, RoomDef, StationDef } from "./map";
import { CLASSIC_MAPS } from "./classicMapLayouts";

export type MapId = "umbra-9" | "kino" | "five" | "ascension" | "moon" | "the-giant";

export interface MapPack {
  id: Exclude<MapId, "umbra-9">;
  name: string;
  rooms: RoomDef[];
  doors: DoorDef[];
  barricades: BarricadeDef[];
  stations: StationDef[];
  props: Aabb[];
  spawn: { x: number; z: number; yaw: number; roomId: string };
  startRoom: string;
  secretRoom: string;
  trapCount: number;
  landmarkCount: number;
}

export const MAP_PACKS: Record<Exclude<MapId, "umbra-9">, MapPack> = {
  kino: CLASSIC_MAPS.kino,
  five: CLASSIC_MAPS.five,
  ascension: CLASSIC_MAPS.ascension,
  moon: CLASSIC_MAPS.moon,
  "the-giant": CLASSIC_MAPS["the-giant"],
};

export const MAP_IDS: MapId[] = [
  "umbra-9",
  "kino",
  "five",
  "ascension",
  "moon",
  "the-giant",
];

export function isMapId(value: string): value is MapId {
  return (MAP_IDS as string[]).includes(value);
}
