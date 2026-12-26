import { circleHitsAabb, resolveCircleAabb, segmentHitsAabb } from "./math";
import type { Aabb } from "./types";

export function slideMove(
  x: number,
  z: number,
  dx: number,
  dz: number,
  radius: number,
  solids: readonly Aabb[],
): { x: number; z: number } {
  const dist = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(dist / Math.max(0.12, radius * 0.45)));
  let nx = x;
  let nz = z;
  for (let s = 0; s < steps; s++) {
    nx += dx / steps;
    nz += dz / steps;
    for (let i = 0; i < 3; i++) {
      for (const box of solids) {
        if (circleHitsAabb(nx, nz, radius, box)) {
          const resolved = resolveCircleAabb(nx, nz, radius, box);
          nx = resolved.x;
          nz = resolved.z;
        }
      }
    }
  }
  return { x: nx, z: nz };
}

export function hasLos(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  solids: readonly Aabb[],
): boolean {
  for (const box of solids) {
    if (segmentHitsAabb(ax, az, bx, bz, box)) return false;
  }
  return true;
}

export function blocked(x: number, z: number, radius: number, solids: readonly Aabb[]): boolean {
  return solids.some((box) => circleHitsAabb(x, z, radius, box));
}
