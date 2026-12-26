/**
 * Layout-faithful classic Black Ops Zombies map definitions for Quantum Umbra v4.4.0.
 * Every map has completely distinct rooms, coordinates, sizes, doors, barricades,
 * perks, wall buys, Mystery Box, Power Switch, Pack-a-Punch, and EXO/Armor stations.
 */
import type { Aabb } from "./types";
import type { BarricadeDef, DoorDef, RoomDef, StationDef } from "./map";

export interface ClassicMapSpec {
  id: "kino" | "five" | "ascension" | "moon" | "the-giant";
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

// ---------------------------------------------------------------------------
// 1. KINO DER TOTEN — Classic figure-8 theater loop (8 rooms)
// ---------------------------------------------------------------------------
const KINO_ROOMS: RoomDef[] = [
  { id: "lobby", name: "Theater Lobby", minX: -12, maxX: 12, minZ: -10, maxZ: 8, height: 6.2, floor: 0x3b2a22, wall: 0x4f2020, light: 0xffd199 },
  { id: "foyer", name: "Foyer / Lower Hall", minX: -12, maxX: 4, minZ: 8, maxZ: 24, height: 5.4, floor: 0x332422, wall: 0x4a2224, light: 0xffc684 },
  { id: "alley", name: "Alleyway", minX: 12, maxX: 28, minZ: -8, maxZ: 18, height: 8.5, floor: 0x2c2e33, wall: 0x4c3730, light: 0x8ea4c8 },
  { id: "dressing", name: "Dressing Room", minX: 12, maxX: 28, minZ: 18, maxZ: 34, height: 4.8, floor: 0x392524, wall: 0x5c2e2e, light: 0xffb38a },
  { id: "auditorium", name: "Grand Auditorium", minX: -12, maxX: 12, minZ: 24, maxZ: 48, height: 8.8, floor: 0x3a181c, wall: 0x521b1e, light: 0xffc07a },
  { id: "stage", name: "Theater Stage", minX: -12, maxX: 12, minZ: 48, maxZ: 64, height: 9.2, floor: 0x483124, wall: 0x6b181d, light: 0xffdf9e },
  { id: "projector", name: "Projector Room (PaP)", minX: -6, maxX: 6, minZ: -22, maxZ: -10, height: 4.6, floor: 0x26292e, wall: 0x394047, light: 0x9de6ff },
  { id: "backroom", name: "Stage Backroom", minX: -24, maxX: -12, minZ: 46, maxZ: 60, height: 4.5, floor: 0x2a2122, wall: 0x402a2a, light: 0xc29b7a },
];

const KINO_DOORS: DoorDef[] = [
  { id: "k-lob-foy", name: "Lobby → Foyer", axis: "z", wall: 8, gapMin: -6, gapMax: -1, cost: 750, roomA: "lobby", roomB: "foyer", locked: false, startOpen: false },
  { id: "k-lob-aly", name: "Lobby → Alleyway", axis: "x", wall: 12, gapMin: -2, gapMax: 3, cost: 750, roomA: "lobby", roomB: "alley", locked: false, startOpen: false },
  { id: "k-aly-drs", name: "Alleyway → Dressing Room", axis: "z", wall: 18, gapMin: 17, gapMax: 22, cost: 1000, roomA: "alley", roomB: "dressing", locked: false, startOpen: false },
  { id: "k-drs-stg", name: "Dressing → Stage", axis: "x", wall: 12, gapMin: 26, gapMax: 31, cost: 1250, roomA: "dressing", roomB: "auditorium", locked: false, startOpen: false },
  { id: "k-foy-aud", name: "Foyer → Auditorium", axis: "z", wall: 24, gapMin: -6, gapMax: -1, cost: 1000, roomA: "foyer", roomB: "auditorium", locked: false, startOpen: false },
  { id: "k-aud-stg", name: "Auditorium → Stage", axis: "z", wall: 48, gapMin: -4, gapMax: 4, cost: 0, roomA: "auditorium", roomB: "stage", locked: false, startOpen: true },
  { id: "k-lob-prj", name: "Projector Room", axis: "z", wall: -10, gapMin: -2.5, gapMax: 2.5, cost: 1500, roomA: "lobby", roomB: "projector", locked: false, startOpen: false },
  { id: "k-stg-brk", name: "Backroom Vault", axis: "x", wall: -12, gapMin: 50, gapMax: 55, cost: 0, roomA: "stage", roomB: "backroom", locked: true, startOpen: false },
];

const KINO_BARRICADES: BarricadeDef[] = [
  { id: "kb-lob-w", roomId: "lobby", x: -12, z: 0, axis: "x", outsideX: -15.2, outsideZ: 0 },
  { id: "kb-foy-w", roomId: "foyer", x: -12, z: 16, axis: "x", outsideX: -15.2, outsideZ: 16 },
  { id: "kb-aly-e", roomId: "alley", x: 28, z: 5, axis: "x", outsideX: 31.2, outsideZ: 5 },
  { id: "kb-drs-n", roomId: "dressing", x: 20, z: 34, axis: "z", outsideX: 20, outsideZ: 37.2 },
  { id: "kb-stg-n", roomId: "stage", x: 0, z: 64, axis: "z", outsideX: 0, outsideZ: 67.2 },
];

const KINO_STATIONS: StationDef[] = [
  { id: "k-buy-viper", kind: "wallbuy", x: -8.8, z: -4.2, roomId: "lobby", label: "Viper-45 SMG  750", weapon: "viper45", cost: 750 },
  { id: "k-buy-ripper", kind: "wallbuy", x: 8.6, z: 3.4, roomId: "lobby", label: "Ripper SMG  1000", weapon: "ripper", cost: 1000 },
  { id: "k-buy-trench", kind: "wallbuy", x: 25.2, z: 8.4, roomId: "alley", label: "Trench-8  1100", weapon: "trench", cost: 1100 },
  { id: "k-buy-obs", kind: "wallbuy", x: 24.4, z: 26.2, roomId: "dressing", label: "Obsidian-47  1450", weapon: "obsidian", cost: 1450 },
  { id: "k-buy-long", kind: "wallbuy", x: 8.8, z: 38.4, roomId: "auditorium", label: "Longwake Rail  2200", weapon: "longwake", cost: 2200 },
  { id: "k-perk-rev", kind: "perk", x: -9.2, z: 4.4, roomId: "lobby", label: "Second Pulse  1500", perk: "pulse", cost: 1500 },
  { id: "k-perk-jug", kind: "perk", x: -8.2, z: 36.2, roomId: "auditorium", label: "Iron Lattice  2500", perk: "iron", cost: 2500 },
  { id: "k-perk-spd", kind: "perk", x: 18.6, z: 29.8, roomId: "dressing", label: "Rapid Cycle  3000", perk: "rapid", cost: 3000 },
  { id: "k-perk-dt", kind: "perk", x: 24.8, z: -4.2, roomId: "alley", label: "Overcharge  2000", perk: "overcharge", cost: 2000 },
  { id: "k-box-1", kind: "reliquary", x: 8.4, z: 54.0, roomId: "stage", label: "Mystery Box  950", cost: 950 },
  { id: "k-box-2", kind: "reliquary", x: -8.4, z: 18.2, roomId: "foyer", label: "Mystery Box  950", cost: 950 },
  { id: "k-pwr", kind: "power", x: -6.4, z: 60.2, roomId: "stage", label: "Stage Power Switch", cost: 0 },
  { id: "k-pap", kind: "forge", x: 0, z: -17.5, roomId: "projector", label: "Pack-a-Punch  5000", cost: 5000 },
  { id: "k-exo", kind: "exo", x: 6.2, z: -7.2, roomId: "lobby", label: "EXO Booster Pack  1500", cost: 1500 },
  { id: "k-arm", kind: "armor", x: -3.2, z: -7.4, roomId: "lobby", label: "Armor Bench  1000", cost: 1000 },
];

// ---------------------------------------------------------------------------
// 2. FIVE (Pentagon) — 3-tier vertical complex (7 rooms)
// ---------------------------------------------------------------------------
const FIVE_ROOMS: RoomDef[] = [
  { id: "conference", name: "Conference Room", minX: -12, maxX: 12, minZ: -12, maxZ: 10, height: 5.0, floor: 0x2c343d, wall: 0x3f4c59, light: 0xd9ecff },
  { id: "elevator-1", name: "Elevator 1", minX: -4, maxX: 4, minZ: 10, maxZ: 18, height: 4.5, floor: 0x383d42, wall: 0x4d545c, light: 0xffd27a },
  { id: "war-room-upper", name: "War Room Balcony", minX: -18, maxX: 18, minZ: 18, maxZ: 34, height: 5.5, floor: 0x27323d, wall: 0x334759, light: 0x99d6ff },
  { id: "war-room-lower", name: "War Room Floor (DEFCON)", minX: -18, maxX: 18, minZ: 34, maxZ: 54, height: 7.4, floor: 0x1e2833, wall: 0x2a3b4c, light: 0x80ccff },
  { id: "elevator-2", name: "Elevator 2", minX: -4, maxX: 4, minZ: 54, maxZ: 62, height: 4.5, floor: 0x383d42, wall: 0x4d545c, light: 0xffd27a },
  { id: "weapons-lab", name: "Weapons Lab Ring", minX: -20, maxX: 20, minZ: 62, maxZ: 84, height: 5.8, floor: 0x22332e, wall: 0x2f4d43, light: 0x8dffcf },
  { id: "morgue-pap", name: "Morgue / Pack-a-Punch", minX: -9, maxX: 9, minZ: 84, maxZ: 98, height: 5.0, floor: 0x1f262c, wall: 0x384b52, light: 0x7ef0d2 },
];

const FIVE_DOORS: DoorDef[] = [
  { id: "f-conf-el1", name: "Conference → Elevator 1", axis: "z", wall: 10, gapMin: -2.5, gapMax: 2.5, cost: 750, roomA: "conference", roomB: "elevator-1", locked: false, startOpen: false },
  { id: "f-el1-wu", name: "Elevator 1 → War Room", axis: "z", wall: 18, gapMin: -3, gapMax: 3, cost: 1000, roomA: "elevator-1", roomB: "war-room-upper", locked: false, startOpen: false },
  { id: "f-wu-wl", name: "Balcony → War Room Floor", axis: "z", wall: 34, gapMin: -5, gapMax: 5, cost: 0, roomA: "war-room-upper", roomB: "war-room-lower", locked: false, startOpen: true },
  { id: "f-wl-el2", name: "War Room → Elevator 2", axis: "z", wall: 54, gapMin: -2.5, gapMax: 2.5, cost: 1250, roomA: "war-room-lower", roomB: "elevator-2", locked: false, startOpen: false },
  { id: "f-el2-lab", name: "Elevator 2 → Labs", axis: "z", wall: 62, gapMin: -3, gapMax: 3, cost: 1000, roomA: "elevator-2", roomB: "weapons-lab", locked: false, startOpen: false },
  { id: "f-lab-pap", name: "Weapons Lab → Morgue PaP", axis: "z", wall: 84, gapMin: -3, gapMax: 3, cost: 1500, roomA: "weapons-lab", roomB: "morgue-pap", locked: false, startOpen: false },
];

const FIVE_BARRICADES: BarricadeDef[] = [
  { id: "fb-c-w", roomId: "conference", x: -12, z: -2, axis: "x", outsideX: -15.2, outsideZ: -2 },
  { id: "fb-c-e", roomId: "conference", x: 12, z: -2, axis: "x", outsideX: 15.2, outsideZ: -2 },
  { id: "fb-w-e", roomId: "war-room-upper", x: 18, z: 26, axis: "x", outsideX: 21.2, outsideZ: 26 },
  { id: "fb-wl-w", roomId: "war-room-lower", x: -18, z: 44, axis: "x", outsideX: -21.2, outsideZ: 44 },
  { id: "fb-lab-e", roomId: "weapons-lab", x: 20, z: 72, axis: "x", outsideX: 23.2, outsideZ: 72 },
];

const FIVE_STATIONS: StationDef[] = [
  { id: "f-buy-viper", kind: "wallbuy", x: -9.0, z: -8.2, roomId: "conference", label: "Viper-45 SMG  750", weapon: "viper45", cost: 750 },
  { id: "f-buy-ripper", kind: "wallbuy", x: 9.0, z: 4.5, roomId: "conference", label: "Ripper SMG  1000", weapon: "ripper", cost: 1000 },
  { id: "f-buy-breach", kind: "wallbuy", x: -13.5, z: 24.5, roomId: "war-room-upper", label: "Breachmaw  1200", weapon: "breachmaw", cost: 1200 },
  { id: "f-buy-obs", kind: "wallbuy", x: 13.5, z: 44.0, roomId: "war-room-lower", label: "Obsidian-47  1450", weapon: "obsidian", cost: 1450 },
  { id: "f-buy-van", kind: "wallbuy", x: -14.2, z: 72.5, roomId: "weapons-lab", label: "Vanguard LMG  2400", weapon: "vanguard", cost: 2400 },
  { id: "f-perk-rev", kind: "perk", x: 8.8, z: -8.4, roomId: "conference", label: "Second Pulse  1500", perk: "pulse", cost: 1500 },
  { id: "f-perk-jug", kind: "perk", x: -13.5, z: 48.0, roomId: "war-room-lower", label: "Iron Lattice  2500", perk: "iron", cost: 2500 },
  { id: "f-perk-spd", kind: "perk", x: 15.0, z: 76.0, roomId: "weapons-lab", label: "Rapid Cycle  3000", perk: "rapid", cost: 3000 },
  { id: "f-box-1", kind: "reliquary", x: 11.2, z: 26.0, roomId: "war-room-upper", label: "Mystery Box  950", cost: 950 },
  { id: "f-box-2", kind: "reliquary", x: -8.0, z: 78.0, roomId: "weapons-lab", label: "Mystery Box  950", cost: 950 },
  { id: "f-pwr", kind: "power", x: 0, z: 66.0, roomId: "weapons-lab", label: "Pentagon Power Switch", cost: 0 },
  { id: "f-pap", kind: "forge", x: 0, z: 93.0, roomId: "morgue-pap", label: "Pack-a-Punch  5000", cost: 5000 },
  { id: "f-exo", kind: "exo", x: 5.5, z: 7.5, roomId: "conference", label: "EXO Booster Pack  1500", cost: 1500 },
  { id: "f-arm", kind: "armor", x: -5.5, z: 7.5, roomId: "conference", label: "Armor Bench  1000", cost: 1000 },
];

// ---------------------------------------------------------------------------
// 3. ASCENSION (Cosmodrome) — Rocket courtyard & lander pads (7 rooms)
// ---------------------------------------------------------------------------
const ASC_ROOMS: RoomDef[] = [
  { id: "centrifuge", name: "Centrifuge Room", minX: -12, maxX: 12, minZ: -12, maxZ: 12, height: 7.0, floor: 0x3b3e42, wall: 0x4f5254, light: 0xffd08f },
  { id: "start-yard", name: "Starting Yard (Stamin-Up)", minX: -12, maxX: 12, minZ: 12, maxZ: 30, height: 9.0, floor: 0x3e3b36, wall: 0x5c5349, light: 0xbfd4e6 },
  { id: "launch-courtyard", name: "Rocket Launch Courtyard", minX: -18, maxX: 18, minZ: 30, maxZ: 62, height: 14.0, floor: 0x353a3f, wall: 0x53575c, light: 0xffe2a8 },
  { id: "lander-a", name: "Lander Pad A (North)", minX: -34, maxX: -18, minZ: 34, maxZ: 56, height: 9.5, floor: 0x31363c, wall: 0x4a5057, light: 0xaad3f2 },
  { id: "lander-b", name: "Lander Pad B (East)", minX: 18, maxX: 34, minZ: 34, maxZ: 56, height: 9.5, floor: 0x31363c, wall: 0x4a5057, light: 0xaad3f2 },
  { id: "power-building", name: "Power Building", minX: -14, maxX: 14, minZ: 62, maxZ: 78, height: 6.2, floor: 0x2d3236, wall: 0x4a3832, light: 0xff9f68 },
  { id: "pap-vault", name: "Pack-a-Punch Vault", minX: -8, maxX: 8, minZ: -26, maxZ: -12, height: 5.5, floor: 0x2a2f36, wall: 0x3e4c59, light: 0x7ef0d2 },
];

const ASC_DOORS: DoorDef[] = [
  { id: "a-cen-yrd", name: "Centrifuge → Yard", axis: "z", wall: 12, gapMin: -4, gapMax: 4, cost: 750, roomA: "centrifuge", roomB: "start-yard", locked: false, startOpen: false },
  { id: "a-yrd-lch", name: "Yard → Rocket Courtyard", axis: "z", wall: 30, gapMin: -5, gapMax: 5, cost: 1000, roomA: "start-yard", roomB: "launch-courtyard", locked: false, startOpen: false },
  { id: "a-lch-la", name: "Courtyard → Lander Pad A", axis: "x", wall: -18, gapMin: 42, gapMax: 48, cost: 1250, roomA: "launch-courtyard", roomB: "lander-a", locked: false, startOpen: false },
  { id: "a-lch-lb", name: "Courtyard → Lander Pad B", axis: "x", wall: 18, gapMin: 42, gapMax: 48, cost: 1250, roomA: "launch-courtyard", roomB: "lander-b", locked: false, startOpen: false },
  { id: "a-lch-pwr", name: "Courtyard → Power Building", axis: "z", wall: 62, gapMin: -4, gapMax: 4, cost: 1250, roomA: "launch-courtyard", roomB: "power-building", locked: false, startOpen: false },
  { id: "a-cen-pap", name: "Centrifuge → PaP Vault", axis: "z", wall: -12, gapMin: -3, gapMax: 3, cost: 1500, roomA: "centrifuge", roomB: "pap-vault", locked: false, startOpen: false },
];

const ASC_BARRICADES: BarricadeDef[] = [
  { id: "ab-c-w", roomId: "centrifuge", x: -12, z: 0, axis: "x", outsideX: -15.2, outsideZ: 0 },
  { id: "ab-c-e", roomId: "centrifuge", x: 12, z: 0, axis: "x", outsideX: 15.2, outsideZ: 0 },
  { id: "ab-y-e", roomId: "start-yard", x: 12, z: 21, axis: "x", outsideX: 15.2, outsideZ: 21 },
  { id: "ab-la-w", roomId: "lander-a", x: -34, z: 45, axis: "x", outsideX: -37.2, outsideZ: 45 },
  { id: "ab-lb-e", roomId: "lander-b", x: 34, z: 45, axis: "x", outsideX: 37.2, outsideZ: 45 },
];

const ASC_STATIONS: StationDef[] = [
  { id: "a-buy-viper", kind: "wallbuy", x: -8.5, z: -7.5, roomId: "centrifuge", label: "Viper-45 SMG  750", weapon: "viper45", cost: 750 },
  { id: "a-buy-trench", kind: "wallbuy", x: 8.5, z: 22.0, roomId: "start-yard", label: "Trench-8  1100", weapon: "trench", cost: 1100 },
  { id: "a-buy-obs", kind: "wallbuy", x: -24.5, z: 38.0, roomId: "lander-a", label: "Obsidian-47  1450", weapon: "obsidian", cost: 1450 },
  { id: "a-buy-long", kind: "wallbuy", x: 24.5, z: 38.0, roomId: "lander-b", label: "Longwake Rail  2200", weapon: "longwake", cost: 2200 },
  { id: "a-perk-slip", kind: "perk", x: -8.0, z: 26.0, roomId: "start-yard", label: "Slipstream  2000", perk: "slipstream", cost: 2000 },
  { id: "a-perk-jug", kind: "perk", x: -28.0, z: 50.0, roomId: "lander-a", label: "Iron Lattice  2500", perk: "iron", cost: 2500 },
  { id: "a-perk-spd", kind: "perk", x: 28.0, z: 50.0, roomId: "lander-b", label: "Rapid Cycle  3000", perk: "rapid", cost: 3000 },
  { id: "a-box-1", kind: "reliquary", x: 10.0, z: 48.0, roomId: "launch-courtyard", label: "Mystery Box  950", cost: 950 },
  { id: "a-pwr", kind: "power", x: 0, z: 73.5, roomId: "power-building", label: "Cosmodrome Power Switch", cost: 0 },
  { id: "a-pap", kind: "forge", x: 0, z: -21.0, roomId: "pap-vault", label: "Pack-a-Punch  5000", cost: 5000 },
  { id: "a-exo", kind: "exo", x: 8.2, z: -6.8, roomId: "centrifuge", label: "EXO Booster Pack  1500", cost: 1500 },
  { id: "a-arm", kind: "armor", x: -6.2, z: 8.4, roomId: "centrifuge", label: "Armor Bench  1000", cost: 1000 },
];

// ---------------------------------------------------------------------------
// 4. MOON (Low-G 0.58x) — Airlock, Tunnel 6/11, Bio-Dome, MPD (7 rooms)
// ---------------------------------------------------------------------------
const MOON_ROOMS: RoomDef[] = [
  { id: "airlock", name: "Receiving Bay / Airlock", minX: -12, maxX: 12, minZ: -10, maxZ: 10, height: 6.0, floor: 0x3b424c, wall: 0x525e6e, light: 0xd0e8ff },
  { id: "tunnel-6", name: "Tunnel 6", minX: -20, maxX: -8, minZ: 10, maxZ: 34, height: 4.8, floor: 0x2f353d, wall: 0x454e59, light: 0x8cc2ff },
  { id: "tunnel-11", name: "Tunnel 11", minX: 8, maxX: 20, minZ: 10, maxZ: 34, height: 4.8, floor: 0x2f353d, wall: 0x454e59, light: 0x8cc2ff },
  { id: "bio-dome", name: "Bio-Dome", minX: -24, maxX: 24, minZ: 34, maxZ: 74, height: 11.5, floor: 0x2d4a3a, wall: 0x446d8a, light: 0xb6ecff },
  { id: "labs", name: "Moon Labs", minX: -16, maxX: 16, minZ: 74, maxZ: 92, height: 6.2, floor: 0x2a333b, wall: 0x3c4b59, light: 0x99d6ff },
  { id: "mpd-chamber", name: "MPD Pyramid Chamber", minX: -12, maxX: 12, minZ: 92, maxZ: 110, height: 8.6, floor: 0x212936, wall: 0x2e3b52, light: 0x7ef0d2 },
  { id: "area-51", name: "Area 51 Teleporter Yard", minX: -12, maxX: 12, minZ: -26, maxZ: -10, height: 9.0, floor: 0x4a4033, wall: 0x6b5842, light: 0xffd28a },
];

const MOON_DOORS: DoorDef[] = [
  { id: "m-air-t6", name: "Airlock → Tunnel 6", axis: "z", wall: 10, gapMin: -11.5, gapMax: -8.5, cost: 750, roomA: "airlock", roomB: "tunnel-6", locked: false, startOpen: false },
  { id: "m-air-t11", name: "Airlock → Tunnel 11", axis: "z", wall: 10, gapMin: 8.5, gapMax: 11.5, cost: 750, roomA: "airlock", roomB: "tunnel-11", locked: false, startOpen: false },
  { id: "m-t6-bio", name: "Tunnel 6 → Bio-Dome", axis: "z", wall: 34, gapMin: -16, gapMax: -11, cost: 1000, roomA: "tunnel-6", roomB: "bio-dome", locked: false, startOpen: false },
  { id: "m-t11-bio", name: "Tunnel 11 → Bio-Dome", axis: "z", wall: 34, gapMin: 11, gapMax: 16, cost: 1000, roomA: "tunnel-11", roomB: "bio-dome", locked: false, startOpen: false },
  { id: "m-bio-lab", name: "Bio-Dome → Labs", axis: "z", wall: 74, gapMin: -4, gapMax: 4, cost: 1250, roomA: "bio-dome", roomB: "labs", locked: false, startOpen: false },
  { id: "m-lab-mpd", name: "Labs → MPD Chamber", axis: "z", wall: 92, gapMin: -4, gapMax: 4, cost: 1500, roomA: "labs", roomB: "mpd-chamber", locked: false, startOpen: false },
  { id: "m-air-a51", name: "Teleporter → Area 51", axis: "z", wall: -10, gapMin: -3, gapMax: 3, cost: 1250, roomA: "airlock", roomB: "area-51", locked: false, startOpen: false },
];

const MOON_BARRICADES: BarricadeDef[] = [
  { id: "mb-air-w", roomId: "airlock", x: -12, z: 0, axis: "x", outsideX: -15.2, outsideZ: 0 },
  { id: "mb-t6-w", roomId: "tunnel-6", x: -20, z: 22, axis: "x", outsideX: -23.2, outsideZ: 22 },
  { id: "mb-t11-e", roomId: "tunnel-11", x: 20, z: 22, axis: "x", outsideX: 23.2, outsideZ: 22 },
  { id: "mb-bio-e", roomId: "bio-dome", x: 24, z: 54, axis: "x", outsideX: 27.2, outsideZ: 54 },
  { id: "mb-lab-w", roomId: "labs", x: -16, z: 82, axis: "x", outsideX: -19.2, outsideZ: 82 },
];

const MOON_STATIONS: StationDef[] = [
  { id: "m-buy-viper", kind: "wallbuy", x: -8.5, z: -6.0, roomId: "airlock", label: "Viper-45 SMG  750", weapon: "viper45", cost: 750 },
  { id: "m-buy-ripper", kind: "wallbuy", x: -14.0, z: 24.0, roomId: "tunnel-6", label: "Ripper SMG  1000", weapon: "ripper", cost: 1000 },
  { id: "m-buy-obs", kind: "wallbuy", x: 14.0, z: 24.0, roomId: "tunnel-11", label: "Obsidian-47  1450", weapon: "obsidian", cost: 1450 },
  { id: "m-buy-long", kind: "wallbuy", x: 14.0, z: 60.0, roomId: "bio-dome", label: "Longwake Rail  2200", weapon: "longwake", cost: 2200 },
  { id: "m-perk-spd", kind: "perk", x: -16.0, z: 54.0, roomId: "bio-dome", label: "Rapid Cycle  3000", perk: "rapid", cost: 3000 },
  { id: "m-perk-jug", kind: "perk", x: 0, z: -21.0, roomId: "area-51", label: "Iron Lattice  2500", perk: "iron", cost: 2500 },
  { id: "m-box-1", kind: "reliquary", x: 0, z: 46.0, roomId: "bio-dome", label: "Mystery Box  950", cost: 950 },
  { id: "m-pwr", kind: "power", x: 0, z: 86.0, roomId: "labs", label: "Lunar Power Switch", cost: 0 },
  { id: "m-pap", kind: "forge", x: 0, z: 105.0, roomId: "mpd-chamber", label: "Pack-a-Punch  5000", cost: 5000 },
  { id: "m-exo", kind: "exo", x: 7.5, z: -6.0, roomId: "airlock", label: "EXO Booster Pack  1500", cost: 1500 },
  { id: "m-arm", kind: "armor", x: 7.5, z: 4.0, roomId: "airlock", label: "Armor Bench  1000", cost: 1000 },
];

// ---------------------------------------------------------------------------
// 5. THE GIANT (Der Riese) — Classic triangular mainframe layout (7 rooms)
// ---------------------------------------------------------------------------
const GIANT_ROOMS: RoomDef[] = [
  { id: "mainframe", name: "Mainframe Courtyard", minX: -14, maxX: 14, minZ: -12, maxZ: 14, height: 8.6, floor: 0x3b4048, wall: 0x4f4944, light: 0xc2dfff },
  { id: "garage-power", name: "Garage / Power Yard", minX: -14, maxX: 14, minZ: 14, maxZ: 38, height: 8.2, floor: 0x363638, wall: 0x523b32, light: 0xffc688 },
  { id: "catwalk-wing", name: "Animal Testing (Catwalk)", minX: 14, maxX: 34, minZ: 14, maxZ: 38, height: 7.6, floor: 0x343940, wall: 0x4a5057, light: 0xaad3f2 },
  { id: "teleporter-a", name: "Teleporter A", minX: -28, maxX: -14, minZ: 14, maxZ: 34, height: 6.4, floor: 0x2f363e, wall: 0x444c54, light: 0x8cd9ff },
  { id: "teleporter-b", name: "Teleporter B", minX: 14, maxX: 30, minZ: -12, maxZ: 14, height: 6.4, floor: 0x2f363e, wall: 0x444c54, light: 0x8cd9ff },
  { id: "teleporter-c", name: "Teleporter C", minX: -8, maxX: 8, minZ: 38, maxZ: 54, height: 6.4, floor: 0x2f363e, wall: 0x444c54, light: 0x7ef0d2 },
  { id: "furnace-vault", name: "Furnace Vault", minX: -28, maxX: -14, minZ: -10, maxZ: 10, height: 5.5, floor: 0x382822, wall: 0x5c3628, light: 0xff9f68 },
];

const GIANT_DOORS: DoorDef[] = [
  { id: "g-mf-pwr", name: "Mainframe → Power Yard", axis: "z", wall: 14, gapMin: -4, gapMax: 4, cost: 750, roomA: "mainframe", roomB: "garage-power", locked: false, startOpen: false },
  { id: "g-pwr-cat", name: "Power Yard → Catwalk", axis: "x", wall: 14, gapMin: 22, gapMax: 28, cost: 1000, roomA: "garage-power", roomB: "catwalk-wing", locked: false, startOpen: false },
  { id: "g-pwr-ta", name: "Power Yard → Teleporter A", axis: "x", wall: -14, gapMin: 20, gapMax: 26, cost: 1250, roomA: "garage-power", roomB: "teleporter-a", locked: false, startOpen: false },
  { id: "g-mf-tb", name: "Mainframe → Teleporter B", axis: "x", wall: 14, gapMin: -2, gapMax: 4, cost: 1250, roomA: "mainframe", roomB: "teleporter-b", locked: false, startOpen: false },
  { id: "g-pwr-tc", name: "Power Yard → Teleporter C", axis: "z", wall: 38, gapMin: -3, gapMax: 3, cost: 1250, roomA: "garage-power", roomB: "teleporter-c", locked: false, startOpen: false },
  { id: "g-mf-fv", name: "Furnace Vault", axis: "x", wall: -14, gapMin: -3, gapMax: 3, cost: 0, roomA: "mainframe", roomB: "furnace-vault", locked: true, startOpen: false },
];

const GIANT_BARRICADES: BarricadeDef[] = [
  { id: "gb-mf-s", roomId: "mainframe", x: 0, z: -12, axis: "z", outsideX: 0, outsideZ: -15.2 },
  { id: "gb-ta-w", roomId: "teleporter-a", x: -28, z: 24, axis: "x", outsideX: -31.2, outsideZ: 24 },
  { id: "gb-tb-e", roomId: "teleporter-b", x: 30, z: 0, axis: "x", outsideX: 33.2, outsideZ: 0 },
  { id: "gb-cat-e", roomId: "catwalk-wing", x: 34, z: 26, axis: "x", outsideX: 37.2, outsideZ: 26 },
  { id: "gb-tc-n", roomId: "teleporter-c", x: 0, z: 54, axis: "z", outsideX: 0, outsideZ: 57.2 },
];

const GIANT_STATIONS: StationDef[] = [
  { id: "g-buy-viper", kind: "wallbuy", x: -9.5, z: -6.5, roomId: "mainframe", label: "Viper-45 SMG  750", weapon: "viper45", cost: 750 },
  { id: "g-buy-trench", kind: "wallbuy", x: 9.5, z: -6.5, roomId: "mainframe", label: "Trench-8  1100", weapon: "trench", cost: 1100 },
  { id: "g-buy-obs", kind: "wallbuy", x: 24.0, z: 32.0, roomId: "catwalk-wing", label: "Obsidian-47  1450", weapon: "obsidian", cost: 1450 },
  { id: "g-buy-van", kind: "wallbuy", x: -20.0, z: 28.0, roomId: "teleporter-a", label: "Vanguard LMG  2400", weapon: "vanguard", cost: 2400 },
  { id: "g-perk-jug", kind: "perk", x: 8.5, z: 28.0, roomId: "garage-power", label: "Iron Lattice  2500", perk: "iron", cost: 2500 },
  { id: "g-perk-spd", kind: "perk", x: 22.0, z: -4.0, roomId: "teleporter-b", label: "Rapid Cycle  3000", perk: "rapid", cost: 3000 },
  { id: "g-box-1", kind: "reliquary", x: -8.0, z: 30.0, roomId: "garage-power", label: "Mystery Box  950", cost: 950 },
  { id: "g-pwr", kind: "power", x: 0, z: 34.0, roomId: "garage-power", label: "Der Riese Power Switch", cost: 0 },
  { id: "g-pap", kind: "forge", x: 0, z: 0, roomId: "mainframe", label: "Mainframe PaP  5000", cost: 5000 },
  { id: "g-exo", kind: "exo", x: -9.0, z: 8.5, roomId: "mainframe", label: "EXO Booster Pack  1500", cost: 1500 },
  { id: "g-arm", kind: "armor", x: 9.0, z: 8.5, roomId: "mainframe", label: "Armor Bench  1000", cost: 1000 },
];

export const CLASSIC_MAPS: Record<"kino" | "five" | "ascension" | "moon" | "the-giant", ClassicMapSpec> = {
  kino: {
    id: "kino",
    name: "Kino der Toten",
    rooms: KINO_ROOMS,
    doors: KINO_DOORS,
    barricades: KINO_BARRICADES,
    stations: KINO_STATIONS,
    props: [{ minX: -2.2, maxX: 2.2, minZ: -1.5, maxZ: 1.5, height: 1.08 }],
    spawn: { x: 0, z: 3.5, yaw: 0, roomId: "lobby" },
    startRoom: "lobby",
    secretRoom: "backroom",
    trapCount: 3,
    landmarkCount: 4,
  },
  five: {
    id: "five",
    name: "Five",
    rooms: FIVE_ROOMS,
    doors: FIVE_DOORS,
    barricades: FIVE_BARRICADES,
    stations: FIVE_STATIONS,
    props: [{ minX: -3.2, maxX: 3.2, minZ: -3.2, maxZ: 3.2, height: 1.05 }],
    spawn: { x: 0, z: 5.5, yaw: Math.PI, roomId: "conference" },
    startRoom: "conference",
    secretRoom: "morgue-pap",
    trapCount: 2,
    landmarkCount: 3,
  },
  ascension: {
    id: "ascension",
    name: "Ascension",
    rooms: ASC_ROOMS,
    doors: ASC_DOORS,
    barricades: ASC_BARRICADES,
    stations: ASC_STATIONS,
    props: [{ minX: -2.6, maxX: 2.6, minZ: -2.6, maxZ: 2.6, height: 5.2 }],
    spawn: { x: 0, z: 6.5, yaw: 0, roomId: "centrifuge" },
    startRoom: "centrifuge",
    secretRoom: "pap-vault",
    trapCount: 3,
    landmarkCount: 3,
  },
  moon: {
    id: "moon",
    name: "Moon (Low-G)",
    rooms: MOON_ROOMS,
    doors: MOON_DOORS,
    barricades: MOON_BARRICADES,
    stations: MOON_STATIONS,
    props: [{ minX: -3.0, maxX: 3.0, minZ: 50.0, maxZ: 56.0, height: 1.08 }],
    spawn: { x: 0, z: 2.5, yaw: 0, roomId: "airlock" },
    startRoom: "airlock",
    secretRoom: "area-51",
    trapCount: 2,
    landmarkCount: 3,
  },
  "the-giant": {
    id: "the-giant",
    name: "The Giant",
    rooms: GIANT_ROOMS,
    doors: GIANT_DOORS,
    barricades: GIANT_BARRICADES,
    stations: GIANT_STATIONS,
    props: [{ minX: 20.0, maxX: 24.0, minZ: 20.0, maxZ: 28.0, height: 1.08 }],
    spawn: { x: 0, z: -7.5, yaw: 0, roomId: "mainframe" },
    startRoom: "mainframe",
    secretRoom: "furnace-vault",
    trapCount: 3,
    landmarkCount: 4,
  },
};
