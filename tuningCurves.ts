// @ts-nocheck
/**
 * Quantum Umbra: The Infinite Dead — v2.0 survival tuning curves (Agent 19).
 *
 * Pure, deterministic, allocation-free math. No DOM, no Three.js, no randomness
 * (callers pass their own seeded RNG rolls). All curves are original Quantum
 * Umbra tuning informed by publicly documented wave-survival design principles
 * (see SURVIVAL_TUNING_BLUEPRINT.md); no proprietary values are copied verbatim.
 *
 * Every exported function is total: invalid / NaN / Infinity inputs are coerced
 * to safe finite values, so outputs are always finite numbers.
 */

// ---------------------------------------------------------------------------
// Input hygiene
// ---------------------------------------------------------------------------

/** Coerce any round-like input to an integer >= 1 (NaN / -Infinity -> 1). */
export function normalizeRound(round: number): number {
  if (Number.isNaN(round)) return 1;
  if (round === Number.POSITIVE_INFINITY) return MAX_TUNED_ROUND;
  const r = Math.floor(round);
  return r < 1 ? 1 : r;
}

/** Rounds beyond this are clamped for HP/economy safety (still monotonic). */
export const MAX_TUNED_ROUND = 1000;

function clampInt(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  const i = Math.floor(v);
  return i < lo ? lo : i > hi ? hi : i;
}

// ---------------------------------------------------------------------------
// Zombie health
// ---------------------------------------------------------------------------

/**
 * Health multiplier for standard Hollowed on a given round.
 *  r 1..9  : linear  1 + 0.14·(r-1)               (gentle early learning curve)
 *  r 10..35: exponential  H(9) · 1.09^(r-9)        (pressure builds)
 *  r > 35  : soft cap  H(35) · 1.03^(r-35)         (keeps upgraded guns viable
 *                                                   on mobile, avoids runaway HP)
 */
export function zombieHpScaleForRound(round: number): number {
  const r = Math.min(normalizeRound(round), MAX_TUNED_ROUND);
  const h9 = 1 + 0.14 * 8; // 2.12
  if (r <= 9) return 1 + 0.14 * (r - 1);
  const h35 = h9 * Math.pow(1.09, 35 - 9);
  if (r <= 35) return h9 * Math.pow(1.09, r - 9);
  return h35 * Math.pow(1.03, r - 35);
}

/** Absolute HP for an archetype with the given round-1 base HP. */
export function zombieHpForRound(round: number, baseHp = 100): number {
  const base = Number.isFinite(baseHp) && baseHp > 0 ? baseHp : 100;
  return Math.max(1, Math.round(base * zombieHpScaleForRound(round)));
}

/** Null Sovereign boss HP. Base 2200, grows faster than standard Hollowed. */
export function bossHpForRound(round: number, players = 1): number {
  const r = Math.min(normalizeRound(round), MAX_TUNED_ROUND);
  const p = clampInt(players, 1, 4);
  const core = 2200 * (1 + 0.05 * r) * (r > 10 ? Math.pow(1.045, r - 10) : 1);
  const soft = r > 35 ? Math.pow(0.985, r - 35) : 1; // ease late growth
  return Math.round(core * soft * (1 + 0.6 * (p - 1)));
}

// ---------------------------------------------------------------------------
// Round composition & concurrency
// ---------------------------------------------------------------------------

export function isBossRound(round: number): boolean {
  const r = normalizeRound(round);
  return r >= 5 && r % 5 === 0;
}

/** Total Hollowed to spawn in a round (solo; co-op scales +60% per extra player). */
export function zombiesInRound(round: number, players = 1): number {
  const r = Math.min(normalizeRound(round), MAX_TUNED_ROUND);
  const p = clampInt(players, 1, 4);
  let count: number;
  if (r <= 5) count = 6 + 2 * (r - 1);
  else if (r <= 12) count = 14 + 2.5 * (r - 5);
  else count = 31.5 + 2.0 * (r - 12) + 0.035 * (r - 12) * (r - 12);
  count *= 1 + 0.6 * (p - 1);
  if (isBossRound(r)) count = count * 0.6 + 1;
  return Math.max(1, Math.round(count));
}

export type QualityTier = "low" | "balanced" | "high";

/**
 * Max concurrent alive Hollowed. Grows with round but is capped per quality tier
 * for the iPhone budget (draw-call / AI cost), always <= 24.
 */
export function maxAliveForRound(round: number, tier: QualityTier = "balanced"): number {
  const r = normalizeRound(round);
  const cap = tier === "low" ? 16 : tier === "high" ? 24 : 20;
  const start = tier === "low" ? 7 : 8;
  return Math.min(cap, start + Math.floor(r / 2));
}

/**
 * Seconds between spawns (base, before director pacing beats).
 * Geometric decay 1.5 · 0.955^(r-1), floored at 0.32 s for mobile fairness.
 */
export function spawnDelayForRound(round: number): number {
  const r = Math.min(normalizeRound(round), MAX_TUNED_ROUND);
  return Math.max(0.32, 1.5 * Math.pow(0.955, r - 1));
}

/** Movement speed multiplier: +2.2% per round, capped at 1.55×. */
export function zombieSpeedScaleForRound(round: number): number {
  const r = normalizeRound(round);
  return Math.min(1.55, 1 + 0.022 * (r - 1));
}

/** Intermission (breather) before a round: 8 s before round 1–2 combat, else 10 s. */
export function intermissionSeconds(round: number): number {
  return normalizeRound(round) <= 2 ? 8 : 10;
}

export type HollowedClass = "drudge" | "skitter" | "latch" | "bloom" | "spitter" | "bulwark";

export const CLASS_UNLOCK_ROUND: Readonly<Record<HollowedClass, number>> = {
  drudge: 1,
  skitter: 2,
  latch: 4,
  bloom: 5,
  spitter: 6,
  bulwark: 8,
};

/** Share of a round's Hollowed that sprint (Skitters / enraged runners). */
export function sprinterShareForRound(round: number): number {
  const r = normalizeRound(round);
  if (r < 2) return 0;
  return Math.min(0.35, 0.05 + 0.02 * (r - 2));
}

/** From round 4 on, the final Hollowed of a non-boss round sprints. */
export function lastHollowedSprints(round: number): boolean {
  const r = normalizeRound(round);
  return r >= 4 && !isBossRound(r);
}

// ---------------------------------------------------------------------------
// Economy
// ---------------------------------------------------------------------------

export type SalvageEvent =
  | "hit"
  | "killBody"
  | "killLimb"
  | "killHead"
  | "killMelee"
  | "plankRepair"
  | "roundClear"
  | "aegisRepair"
  | "purge";

export const STARTING_SALVAGE = 500;

/**
 * Salvage for a scoring event. roundClear scales with round; everything else is
 * flat. doubleSalvage doubles all gains (round-clear included).
 */
export function salvageForEvent(event: SalvageEvent, round = 1, doubleSalvage = false): number {
  const r = normalizeRound(round);
  let v: number;
  switch (event) {
    case "hit": v = 10; break;
    case "killBody": v = 60; break;
    case "killLimb": v = 50; break;
    case "killHead": v = 100; break;
    case "killMelee": v = 130; break;
    case "plankRepair": v = 10; break;
    case "roundClear": v = 100 + 10 * r; break;
    case "aegisRepair": v = 200; break;
    case "purge": v = 400; break;
    default: v = 0;
  }
  return doubleSalvage ? v * 2 : v;
}

// ---------------------------------------------------------------------------
// Barricade repair rewards & anti-exploit caps
// ---------------------------------------------------------------------------

export const PLANK_REWARD = 10;
export const MAX_PLANKS_PER_WINDOW = 6;
/** Seconds of continuous hold to nail one plank. */
export const PLANK_BOARD_SECONDS = 0.75;
/** Minimum seconds between two rewarded planks (blocks tap/macro spam). */
export const MIN_REWARD_INTERVAL_SEC = 0.6;

/** Per-round salvage cap from plank repairs: min(500, 50·round). */
export function repairCapForRound(round: number): number {
  const r = Math.min(normalizeRound(round), MAX_TUNED_ROUND);
  return Math.min(500, 50 * r);
}

export interface RepairLedger {
  readonly round: number;
  /** Salvage already paid out for repairs this round. */
  readonly earnedThisRound: number;
  /** Simulation time (s) of the last rewarded plank; -Infinity if none. */
  readonly lastRewardTime: number;
}

export interface RepairResult {
  readonly ledger: RepairLedger;
  readonly awarded: number;
  readonly capReached: boolean;
  readonly reason: "ok" | "partial" | "cap" | "tooFast" | "invalid";
}

export function newRepairLedger(round: number): RepairLedger {
  return { round: normalizeRound(round), earnedThisRound: 0, lastRewardTime: Number.NEGATIVE_INFINITY };
}

/** Call on round change: resets the per-round repair earnings. */
export function resetRepairLedgerForRound(ledger: RepairLedger, round: number): RepairLedger {
  const r = normalizeRound(round);
  return r === ledger.round ? ledger : { round: r, earnedThisRound: 0, lastRewardTime: ledger.lastRewardTime };
}

/**
 * Attempt to reward one nailed plank. Pays PLANK_REWARD only if the plank was
 * actually missing beforehand, the hold cadence is legitimate, and the round cap
 * has room (partial payout for the last plank that crosses the cap).
 */
export function awardPlankRepair(
  ledger: RepairLedger,
  nowSec: number,
  planksBefore: number,
  maxPlanks = MAX_PLANKS_PER_WINDOW,
): RepairResult {
  const cap = repairCapForRound(ledger.round);
  const capReachedBefore = ledger.earnedThisRound >= cap;
  if (!Number.isFinite(nowSec) || !Number.isFinite(planksBefore) || planksBefore >= maxPlanks || planksBefore < 0) {
    return { ledger, awarded: 0, capReached: capReachedBefore, reason: "invalid" };
  }
  if (nowSec - ledger.lastRewardTime < MIN_REWARD_INTERVAL_SEC) {
    return { ledger, awarded: 0, capReached: capReachedBefore, reason: "tooFast" };
  }
  const room = Math.max(0, cap - ledger.earnedThisRound);
  const awarded = Math.min(PLANK_REWARD, room);
  const next: RepairLedger = {
    round: ledger.round,
    earnedThisRound: ledger.earnedThisRound + awarded,
    lastRewardTime: nowSec,
  };
  return {
    ledger: next,
    awarded,
    capReached: next.earnedThisRound >= cap,
    reason: awarded === 0 ? "cap" : awarded < PLANK_REWARD ? "partial" : "ok",
  };
}

/** Zombie plank tear-off interval (s): 1.25 s on round 1 decaying to 0.65 s. */
export function zombieTearIntervalForRound(round: number): number {
  const r = Math.min(normalizeRound(round), MAX_TUNED_ROUND);
  return Math.max(0.65, 1.25 * Math.pow(0.955, r - 1));
}

// ---------------------------------------------------------------------------
// Purchases
// ---------------------------------------------------------------------------

export type WeaponTier = "sidearm" | "smg" | "shotgun" | "rifle" | "precision" | "wonder";

const TIER_BASE_COST: Readonly<Record<WeaponTier, number>> = {
  sidearm: 500,
  smg: 1000,
  shotgun: 1200,
  rifle: 1600,
  precision: 2000,
  wonder: 0, // quest / Reliquary only, not sold
};

/**
 * Wall-buy price. depth = how many doors deep from spawn (0 = starting room).
 * Each door of depth adds 8%, rounded to the nearest 50.
 */
export function weaponCostCurve(tier: WeaponTier, depth = 0): number {
  const base = TIER_BASE_COST[tier] ?? 0;
  if (base === 0) return 0;
  const d = clampInt(depth, 0, 12);
  return Math.round((base * (1 + 0.08 * d)) / 50) * 50;
}

/** Ammo refill price: 50% of the weapon's base wall price; upgraded weapons pay a flat 2250. */
export function ammoRefillCost(tier: WeaponTier, upgraded = false): number {
  if (upgraded) return 2250;
  return Math.round(weaponCostCurve(tier, 0) / 2);
}

/** Door cost by purchase order (0-based): 750, 1000, then +250 per door, capped at 2000. */
export function doorCostForIndex(index: number): number {
  const i = clampInt(index, 0, 64);
  if (i === 0) return 750;
  return Math.min(2000, 1000 + 250 * (i - 1));
}

export const PERK_PRICES: Readonly<Record<string, number>> = {
  secondPulseSolo: 500,
  secondPulseCoop: 1500,
  slipstream: 2000,
  deepReserve: 2000,
  ironLattice: 2500,
  overcharge: 2500,
  rapidCycle: 3000,
};
export const MAX_PERKS = 4;

// ---------------------------------------------------------------------------
// Reliquary (mystery chest)
// ---------------------------------------------------------------------------

export const RELIQUARY_COST = 950;

export type Rarity = "common" | "rare" | "legendary";

export interface ReliquaryOdds {
  readonly common: number;
  readonly rare: number;
  readonly legendary: number;
}

/**
 * Pity weighting: legendary odds rise with dry rolls (rolls since last
 * legendary). Guaranteed legendary on the 12th dry roll.
 */
export function reliquaryOdds(dryRolls: number): ReliquaryOdds {
  const d = clampInt(dryRolls, 0, 64);
  if (d >= 11) return { common: 0, rare: 0, legendary: 1 };
  const legendary = Math.min(0.3, 0.06 + 0.02 * d);
  const rare = 0.34;
  return { common: 1 - rare - legendary, rare, legendary };
}

/** Chance the Reliquary relocates after a use (uses = completed uses at this spot). */
export function reliquaryMoveChance(uses: number): number {
  const u = clampInt(uses, 0, 64);
  if (u < 4) return 0;
  if (u < 8) return 0.15;
  if (u < 13) return 0.3;
  return 0.5;
}

// ---------------------------------------------------------------------------
// Umbra Forge upgrade tiers
// ---------------------------------------------------------------------------

export interface UpgradeTierStats {
  readonly tier: number;
  /** Cost to reach this tier from the previous one (0 for tier 0). */
  readonly cost: number;
  readonly damageMul: number;
  readonly magMul: number;
  readonly reserveMul: number;
  readonly reloadMul: number;
}

const FORGE_TIERS: readonly UpgradeTierStats[] = [
  { tier: 0, cost: 0, damageMul: 1, magMul: 1, reserveMul: 1, reloadMul: 1 },
  { tier: 1, cost: 2500, damageMul: 1.8, magMul: 1.25, reserveMul: 1.25, reloadMul: 0.9 },
  { tier: 2, cost: 5000, damageMul: 2.4, magMul: 1.5, reserveMul: 1.5, reloadMul: 0.85 },
  { tier: 3, cost: 7500, damageMul: 3.0, magMul: 1.5, reserveMul: 1.75, reloadMul: 0.8 },
];

export const MAX_UPGRADE_TIER = 3;

export function upgradeTierStats(tier: number): UpgradeTierStats {
  const t = clampInt(tier, 0, MAX_UPGRADE_TIER);
  return FORGE_TIERS[t] ?? FORGE_TIERS[0]!;
}

/** Cost to go from currentTier to currentTier+1; 0 if already maxed. */
export function upgradeCostFrom(currentTier: number): number {
  const t = clampInt(currentTier, 0, MAX_UPGRADE_TIER);
  if (t >= MAX_UPGRADE_TIER) return 0;
  return upgradeTierStats(t + 1).cost;
}

// ---------------------------------------------------------------------------
// Power-up pity (works with the AI director drop table)
// ---------------------------------------------------------------------------

/** Drop chance given kills since last drop and seconds since last drop. */
export function dropChance(killsSinceDrop: number, secondsSinceDrop: number): number {
  const k = clampInt(killsSinceDrop, 0, 100000);
  const s = Number.isFinite(secondsSinceDrop) && secondsSinceDrop > 0 ? secondsSinceDrop : 0;
  if (k >= 40) return 1;
  const timeBoost = s > 75 ? Math.min(0.1, (s - 75) * 0.002) : 0;
  return Math.min(0.3, 0.025 + 0.006 * k + timeBoost);
}

/** Utility for tests / tooling: 0..1 helper kept for external callers. */
