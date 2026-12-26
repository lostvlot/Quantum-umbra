/**
 * Pack-a-Punch Tiers I, II, III, elemental ammo mods, and animated PaP camos for v4.6.0.
 */
export type PapTier = 0 | 1 | 2 | 3;
export type AmmoModId = "none" | "brain-rot" | "cryo-freeze" | "dead-wire" | "napalm-burst" | "shadow-rift";
export type CamoId = "default" | "acid-lightning" | "molten-gold" | "cosmic-plasma";

export interface PapTierSpec {
  tier: PapTier;
  cost: number;
  label: string;
  damageMult: number;
  magMult: number;
  reloadMult: number;
  critMult: number;
  defaultCamo: CamoId;
}

export const PAP_TIERS: Record<PapTier, PapTierSpec> = {
  0: { tier: 0, cost: 0, label: "Base", damageMult: 1.0, magMult: 1.0, reloadMult: 1.0, critMult: 1.0, defaultCamo: "default" },
  1: { tier: 1, cost: 5000, label: "PaP I", damageMult: 2.0, magMult: 1.5, reloadMult: 0.85, critMult: 1.35, defaultCamo: "acid-lightning" },
  2: { tier: 2, cost: 15000, label: "PaP II", damageMult: 4.0, magMult: 1.85, reloadMult: 0.72, critMult: 1.75, defaultCamo: "molten-gold" },
  3: { tier: 3, cost: 30000, label: "PaP III", damageMult: 8.0, magMult: 2.25, reloadMult: 0.6, critMult: 2.25, defaultCamo: "cosmic-plasma" },
};

export const CAMO_SPECS: Record<CamoId, { name: string; primary: string; secondary: string; emissiveHex: number }> = {
  default: { name: "Factory", primary: "#55606b", secondary: "#2a323a", emissiveHex: 0x000000 },
  "acid-lightning": { name: "Acid Lightning", primary: "#a8ff1a", secondary: "#f0ff4d", emissiveHex: 0x8dff00 },
  "molten-gold": { name: "Molten Gold", primary: "#ffbe26", secondary: "#ff5a1a", emissiveHex: 0xff8c00 },
  "cosmic-plasma": { name: "Cosmic Plasma", primary: "#b048ff", secondary: "#33e6ff", emissiveHex: 0x9933ff },
};

export const AMMO_MODS: Array<{ id: AmmoModId; name: string; color: string; effect: string }> = [
  { id: "none", name: "Standard", color: "#9ab0b8", effect: "No elemental effect" },
  { id: "brain-rot", name: "Brain Rot", color: "#76e056", effect: "Chance to turn zombies friendly" },
  { id: "cryo-freeze", name: "Cryo Freeze", color: "#5ce0ff", effect: "Slows & chills targets" },
  { id: "dead-wire", name: "Dead Wire", color: "#ffd84d", effect: "Chain lightning stun" },
  { id: "napalm-burst", name: "Napalm Burst", color: "#ff6633", effect: "Burn damage over time" },
  { id: "shadow-rift", name: "Shadow Rift", color: "#b66bff", effect: "Warp burst damage" },
];

export function nextPapTier(current: PapTier): PapTierSpec | null {
  if (current >= 3) return null;
  return PAP_TIERS[(current + 1) as PapTier];
}

export function applyPapStats(baseDmg: number, baseMag: number, tier: PapTier): { damage: number; magSize: number; reloadMult: number; critMult: number } {
  const spec = PAP_TIERS[tier];
  return {
    damage: Math.round(baseDmg * spec.damageMult),
    magSize: Math.max(1, Math.round(baseMag * spec.magMult)),
    reloadMult: spec.reloadMult,
    critMult: spec.critMult,
  };
}
