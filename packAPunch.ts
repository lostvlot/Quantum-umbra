import { WEAPONS } from "./catalog";
import type { WeaponId } from "./types";

export const PAP_MAX_TIER = 4;
export const PAP_COSTS = [5000, 10000, 20000, 50000] as const;

export interface PapStats {
  tier: number;
  displayName: string;
  damage: number;
  mag: number;
  reserve: number;
  reload: number;
  recoil: number;
  rpm: number;
  nextCost: number;
  camo: string;
}

const CAMO = ["Issue", "Cobalt Arc", "Crimson Lattice", "Void Gold", "Umbra Apex"] as const;
const DAMAGE_MUL = [1, 1.7, 2.35, 3.15, 4.4] as const;
const MAG_MUL = [1, 1.2, 1.35, 1.5, 1.7] as const;
const RESERVE_MUL = [1, 1.25, 1.45, 1.7, 2] as const;
const RELOAD_MUL = [1, 0.92, 0.86, 0.8, 0.72] as const;
const RPM_MUL = [1, 1.04, 1.08, 1.12, 1.18] as const;

export function papCostFrom(tier: number): number {
  if (tier < 0 || tier >= PAP_MAX_TIER) return 0;
  return PAP_COSTS[tier] ?? 0;
}

export function papStats(weaponId: WeaponId, tierInput: number): PapStats {
  const def = WEAPONS[weaponId];
  const tier = Math.max(0, Math.min(PAP_MAX_TIER, Math.floor(tierInput)));
  const suffix = tier > 0 ? ` PaP ${tier}` : "";
  return {
    tier,
    displayName: `${def.name}${suffix}`,
    damage: Math.round(def.damage * (DAMAGE_MUL[tier] ?? 1)),
    mag: Math.max(1, Math.round(def.mag * (MAG_MUL[tier] ?? 1))),
    reserve: Math.max(1, Math.round(def.reserve * (RESERVE_MUL[tier] ?? 1))),
    reload: Number((def.reload * (RELOAD_MUL[tier] ?? 1)).toFixed(3)),
    recoil: def.recoil * (1 - tier * 0.06),
    rpm: Math.round(def.rpm * (RPM_MUL[tier] ?? 1)),
    nextCost: papCostFrom(tier),
    camo: CAMO[tier] ?? CAMO[0],
  };
}
