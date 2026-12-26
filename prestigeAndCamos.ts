/**
 * 10-Prestige Progression System, Weapon Rarity Arsenal Tiers, Camo Swatch Grid,
 * Calling Cards, Emblems, Map Mastery, and Perk Mastery for Quantum Umbra v4.6.0.
 */
export const PRESTIGE_MAX = 10;

export type RarityId = "common" | "uncommon" | "rare" | "epic" | "legendary";

export interface RarityTierSpec {
  id: RarityId;
  name: string;
  color: string;
  salvageCost: number;
  damageMult: number;
}

export const RARITY_TIERS: RarityTierSpec[] = [
  { id: "common", name: "Common", color: "#9aa5ad", salvageCost: 0, damageMult: 1.0 },
  { id: "uncommon", name: "Uncommon", color: "#4ade80", salvageCost: 500, damageMult: 1.25 },
  { id: "rare", name: "Rare", color: "#38bdf8", salvageCost: 1000, damageMult: 1.55 },
  { id: "epic", name: "Epic", color: "#c084fc", salvageCost: 2500, damageMult: 2.0 },
  { id: "legendary", name: "Legendary", color: "#fb923c", salvageCost: 5000, damageMult: 2.6 },
];

export function nextRarityTier(cur: RarityId): RarityTierSpec | null {
  const idx = RARITY_TIERS.findIndex((r) => r.id === cur);
  if (idx < 0 || idx >= RARITY_TIERS.length - 1) return null;
  return RARITY_TIERS[idx + 1]!;
}

export interface CamoSwatch {
  id: string;
  name: string;
  cssBg: string;
  requirement: string;
  minLevel: number;
  minPrestige: number;
}

export const CAMO_GRID: CamoSwatch[] = [
  { id: "mono-fracture", name: "Monochrome Fracture", cssBg: "linear-gradient(135deg,#111 25%,#eee 25%,#eee 50%,#111 50%,#111 75%,#bbb 75%)", requirement: "Default Unlocked", minLevel: 1, minPrestige: 0 },
  { id: "cobalt-circuit", name: "Cobalt Circuit", cssBg: "linear-gradient(135deg,#0f2a5e,#2563eb 50%,#7dd3fc)", requirement: "Reach Level 5", minLevel: 5, minPrestige: 0 },
  { id: "crimson-splatter", name: "Crimson Splatter", cssBg: "radial-gradient(circle at 30% 30%,#ff3344,#4a0e14 75%)", requirement: "Reach Level 10", minLevel: 10, minPrestige: 0 },
  { id: "brushed-steel", name: "Brushed Dark Steel", cssBg: "repeating-linear-gradient(90deg,#2c3138,#2c3138 3px,#48505a 4px,#48505a 6px)", requirement: "Reach Level 18", minLevel: 18, minPrestige: 0 },
  { id: "purple-tiger", name: "Purple Cosmic Tiger", cssBg: "linear-gradient(120deg,#1e0b36,#7c3aed 45%,#c084fc 80%,#1e0b36)", requirement: "Reach Level 25", minLevel: 25, minPrestige: 0 },
  { id: "neon-flame", name: "Neon Flame", cssBg: "linear-gradient(135deg,#ff1e56,#ffac41 55%,#d4ff00)", requirement: "Reach Level 35", minLevel: 35, minPrestige: 0 },
  { id: "vaporwave", name: "Pink/Cyan Vaporwave", cssBg: "linear-gradient(135deg,#ff4fd8,#7c3aed 50%,#22d3ee)", requirement: "Prestige 1", minLevel: 1, minPrestige: 1 },
  { id: "tropical-gold", name: "Tropical Gold", cssBg: "linear-gradient(135deg,#10b981,#eab308 55%,#f59e0b)", requirement: "Prestige 2", minLevel: 1, minPrestige: 2 },
];

export const PRESTIGE_MILESTONES = [
  { level: 10, reward: "Crimson Splatter Camo" },
  { level: 20, reward: "Quantum Calling Card" },
  { level: 30, reward: "Skull Emblem" },
  { level: 40, reward: "Gold Vanguard Frame" },
  { level: 50, reward: "Prestige Unlock + Blueprint" },
];

export const CALLING_CARDS = [
  { id: "cc-rec", name: "Containment Breach", bg: "linear-gradient(90deg,#162a33,#2c5e63)", minPrestige: 0 },
  { id: "cc-vet", name: "Hollowed Hunter", bg: "linear-gradient(90deg,#3d1016,#9e222f)", minPrestige: 1 },
  { id: "cc-leg", name: "Quantum Legend", bg: "linear-gradient(90deg,#2c164a,#d5ae58)", minPrestige: 2 },
];

export const PLAYER_EMBLEMS = [
  { id: "em-1", symbol: "☠", name: "Outbreak", minPrestige: 0 },
  { id: "em-2", symbol: "⚡", name: "Dead Wire", minPrestige: 1 },
  { id: "em-3", symbol: "👑", name: "Sovereign", minPrestige: 2 },
];

export interface PrestigeState {
  prestige: number;
  xp: number;
  permanentUnlocks: string[];
}

export function performPrestige(state: PrestigeState, currentRank: number): PrestigeState {
  if (currentRank < 50 || state.prestige >= PRESTIGE_MAX) return state;
  const next = state.prestige + 1;
  const bonus = `prestige-${next}-blueprint`;
  const permanentUnlocks = state.permanentUnlocks.includes(bonus)
    ? state.permanentUnlocks
    : [...state.permanentUnlocks, bonus];
  return { prestige: next, xp: 0, permanentUnlocks };
}

export function computeMapMastery(mapId: string, maxRound: number): { mapId: string; tier: "Bronze" | "Silver" | "Gold" | "Master"; pct: number } {
  const pct = Math.max(0, Math.min(100, (maxRound / 30) * 100));
  const tier = maxRound >= 30 ? "Master" : maxRound >= 20 ? "Gold" : maxRound >= 10 ? "Silver" : "Bronze";
  return { mapId, tier, pct };
}
