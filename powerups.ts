import type { Aabb } from "./types";
import { ROOMS } from "./map";

export type PowerUpKind = "double_points" | "insta_kill" | "max_ammo" | "nuke" | "carpenter" | "fire_sale";

export interface PowerUpDrop {
  id: number;
  kind: PowerUpKind;
  x: number;
  z: number;
  ttl: number;
  maxTtl: number;
}

export interface ActivePowerUps {
  doublePointsT: number;
  instaKillT: number;
  fireSaleT: number;
}

export const POWERUP_META: Record<PowerUpKind, { label: string; badge: string; color: string; hex: number; duration: number }> = {
  double_points: { label: "Double Points", badge: "2X", color: "#ffd84d", hex: 0xffd84d, duration: 30 },
  insta_kill: { label: "Insta-Kill", badge: "SKULL", color: "#ff4d5a", hex: 0xff4d5a, duration: 30 },
  max_ammo: { label: "Max Ammo", badge: "MAX", color: "#4dff9e", hex: 0x4dff9e, duration: 0 },
  nuke: { label: "Nuke", badge: "NUKE", color: "#ffb84d", hex: 0xffb84d, duration: 0 },
  carpenter: { label: "Carpenter", badge: "FIX", color: "#68d8ff", hex: 0x68d8ff, duration: 0 },
  fire_sale: { label: "Fire Sale", badge: "SALE", color: "#ff72d2", hex: 0xff72d2, duration: 30 },
};

export const POWERUP_KINDS: PowerUpKind[] = ["double_points", "insta_kill", "max_ammo", "nuke", "carpenter", "fire_sale"];

const WALL_MARGIN = 1.05;

export function clampDropToPlayableRoom(x: number, z: number, props: readonly Aabb[]): { x: number; z: number } {
  let rx = Number.isFinite(x) ? x : 0;
  let rz = Number.isFinite(z) ? z : 0;
  let best = ROOMS[0];
  let bestDist = Infinity;
  for (const room of ROOMS) {
    if (rx >= room.minX && rx <= room.maxX && rz >= room.minZ && rz <= room.maxZ) { best = room; bestDist = 0; break; }
    const cx = Math.max(room.minX, Math.min(rx, room.maxX));
    const cz = Math.max(room.minZ, Math.min(rz, room.maxZ));
    const d = Math.hypot(rx - cx, rz - cz);
    if (d < bestDist) { bestDist = d; best = room; }
  }
  if (best) {
    const minX = best.minX + WALL_MARGIN;
    const maxX = best.maxX - WALL_MARGIN;
    const minZ = best.minZ + WALL_MARGIN;
    const maxZ = best.maxZ - WALL_MARGIN;
    rx = minX <= maxX ? Math.max(minX, Math.min(rx, maxX)) : (best.minX + best.maxX) * 0.5;
    rz = minZ <= maxZ ? Math.max(minZ, Math.min(rz, maxZ)) : (best.minZ + best.maxZ) * 0.5;
  }
  const pad = 0.55;
  for (const p of props) {
    if (rx > p.minX - pad && rx < p.maxX + pad && rz > p.minZ - pad && rz < p.maxZ + pad) {
      const dl = Math.abs(rx - (p.minX - pad));
      const dr = Math.abs(p.maxX + pad - rx);
      const dt = Math.abs(rz - (p.minZ - pad));
      const db = Math.abs(p.maxZ + pad - rz);
      const m = Math.min(dl, dr, dt, db);
      if (m === dl) rx = p.minX - pad;
      else if (m === dr) rx = p.maxX + pad;
      else if (m === dt) rz = p.minZ - pad;
      else rz = p.maxZ + pad;
    }
  }
  if (best) {
    const minX = best.minX + WALL_MARGIN;
    const maxX = best.maxX - WALL_MARGIN;
    const minZ = best.minZ + WALL_MARGIN;
    const maxZ = best.maxZ - WALL_MARGIN;
    rx = minX <= maxX ? Math.max(minX, Math.min(rx, maxX)) : (best.minX + best.maxX) * 0.5;
    rz = minZ <= maxZ ? Math.max(minZ, Math.min(rz, maxZ)) : (best.minZ + best.maxZ) * 0.5;
  }
  return { x: rx, z: rz };
}
