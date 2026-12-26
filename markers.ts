import { PERKS, WEAPONS } from "./catalog";
import { BARRICADES, DOORS, STATIONS, doorCenter, roomById } from "./map";
import { wallMountFor } from "./wallMount";
import type { GameSnapshot } from "./types";

export type MarkerKind =
  | "wallbuy"
  | "power"
  | "glyph"
  | "terminal"
  | "barricade"
  | "perk"
  | "reliquary"
  | "forge"
  | "armor"
  | "door"
  | "chamber";

export interface MapMarker {
  id: string;
  kind: MarkerKind;
  x: number;
  z: number;
  label: string;
  color: string;
  roomId: string;
  pulse: boolean;
}

export const MARKER_COLORS: Record<MarkerKind, string> = {
  wallbuy: "#d0a040",
  power: "#40ff90",
  glyph: "#80fff0",
  terminal: "#80fff0",
  barricade: "#f5a623",
  perk: "#3ad0ff",
  reliquary: "#c060ff",
  forge: "#ff7040",
  armor: "#4aa3ff",
  door: "#ff6b6b",
  chamber: "#c060ff",
};

const DOOR_SHORT: Record<string, string> = {
  "d-bay-east": "EAST CONDUIT",
  "d-east-power": "SUBSTATION",
  "d-power-north": "NORTH CONDUIT",
  "d-north-lab": "MILITARY LAB",
  "d-lab-west": "WEST CONDUIT",
  "d-west-archives": "ARCHIVES",
  "d-archives-south": "SOUTH CONDUIT",
  "d-south-bay": "BAY LOOP",
  "d-secret": "SEALED CHAMBER (GLYPHS)",
};

export function collectMapMarkers(snap: Pick<GameSnapshot, "doors" | "barricades" | "power" | "reliquaryRoom" | "chamberOpen">): MapMarker[] {
  const markers: MapMarker[] = [];
  for (const st of STATIONS) {
    if (st.kind === "log") continue;
    if (st.kind === "reliquary" && st.roomId !== snap.reliquaryRoom) continue;
    if (st.roomId === "secret" && !snap.chamberOpen) continue;
    if (st.kind === "wallbuy" && st.weapon) {
      const mount = wallMountFor(st.roomId, st.x, st.z);
      markers.push(marker(st.id, "wallbuy", mount.x, mount.z, st.roomId, `${WEAPONS[st.weapon].name.toUpperCase()} · ${st.cost ?? 0}`));
    } else if (st.kind === "power") {
      markers.push(marker(st.id, "power", st.x, st.z, st.roomId, snap.power ? "POWER ON" : "POWER SWITCH"));
    } else if (st.kind === "glyph") {
      const name = st.glyph === "spiral" ? "SPIRAL GLYPH" : st.glyph === "eye" ? "EYE GLYPH" : "TRIANGLE GLYPH";
      markers.push(marker(st.id, "glyph", st.x, st.z, st.roomId, name));
    } else if (st.kind === "terminal") {
      markers.push(marker(st.id, "terminal", st.x, st.z, st.roomId, "ARCHIVE TERMINAL"));
    } else if (st.kind === "perk" && st.perk) {
      const perk = PERKS[st.perk];
      markers.push(marker(st.id, "perk", st.x, st.z, st.roomId, `${(perk?.name ?? st.perk).toUpperCase()} · ${st.cost ?? perk?.price ?? 0}`));
    } else if (st.kind === "reliquary") {
      markers.push(marker(st.id, "reliquary", st.x, st.z, st.roomId, `RELIQUARY · ${st.cost ?? 950}`));
    } else if (st.kind === "forge") {
      markers.push(marker(st.id, "forge", st.x, st.z, st.roomId, "PACK-A-PUNCH"));
    } else if (st.kind === "armor") {
      markers.push(marker(st.id, "armor", st.x, st.z, st.roomId, "ARMOR BENCH"));
    } else if (st.kind === "chamber") {
      markers.push(marker(st.id, "chamber", st.x, st.z, st.roomId, "UMBRA RESONATOR"));
    }
  }
  for (const bar of BARRICADES) {
    const state = snap.barricades.find((b) => b.id === bar.id);
    if (!state || state.boards >= state.maxBoards) continue;
    markers.push({
      ...marker(bar.id, "barricade", bar.x, bar.z, bar.roomId, "REPAIR +SALVAGE"),
      pulse: state.boards < state.maxBoards,
    });
  }
  for (const door of DOORS) {
    const state = snap.doors.find((d) => d.id === door.id);
    if (!state || state.open) continue;
    const c = doorCenter(door);
    const label = door.id === "d-secret" ? "SEALED CHAMBER (GLYPHS)" : `${DOOR_SHORT[door.id] ?? door.name} · ${door.cost}`;
    markers.push(marker(door.id, "door", c.x, c.z, door.roomA, label));
  }
  return markers;
}

export function mapLegendLines(): string[] {
  const lines: string[] = [];
  for (const st of STATIONS) {
    if (st.kind === "log" || st.kind === "chamber") continue;
    const room = roomById(st.roomId).name;
    if (st.kind === "wallbuy" && st.weapon) lines.push(`${WEAPONS[st.weapon].name} · ${room}`);
    else if (st.kind === "power") lines.push(`Power switch · ${room}`);
    else if (st.kind === "glyph") lines.push(`${st.label} · ${room}`);
    else if (st.kind === "terminal") lines.push(`Archive Terminal · ${room}`);
    else if (st.kind === "perk" && st.perk) lines.push(`${PERKS[st.perk]?.name ?? st.perk} · ${room}`);
    else if (st.kind === "reliquary") lines.push(`Reliquary · ${room}`);
    else if (st.kind === "forge") lines.push(`Pack-a-Punch · ${room}`);
    else if (st.kind === "armor") lines.push(`Armor bench · ${room}`);
  }
  for (const bar of BARRICADES) lines.push(`Barricade repair · ${roomById(bar.roomId).name}`);
  return lines;
}

function marker(id: string, kind: MarkerKind, x: number, z: number, roomId: string, label: string): MapMarker {
  return { id, kind, x, z, label, color: MARKER_COLORS[kind], roomId, pulse: false };
}
