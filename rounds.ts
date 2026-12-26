import type { EnemyClassId } from "./types";
import type { Rng } from "./rng";

export interface RoundPlan { round: number; count: number; special: boolean; boss: boolean; pool: EnemyClassId[]; }
export function enemyCountForRound(round: number): number { return Math.min(48, 6 + round * 2 + Math.floor(Math.pow(round, 1.25))); }
export function healthScale(round: number): number { return 1 + (round - 1) * 0.12; }
export function speedScale(round: number): number {
  if (round <= 1) return 0.68;
  if (round === 2) return 0.78;
  if (round === 3) return 0.88;
  if (round === 4) return 0.97;
  return Math.min(1.38, 1 + (round - 4) * 0.028);
}
export function planRound(round: number): RoundPlan {
  const special = round > 0 && round % 5 === 0 && round % 10 !== 0;
  const boss = round > 0 && round % 10 === 0;
  const pool: EnemyClassId[] = ["drudge", "walker"];
  if (round >= 2) pool.push("researcher", "skitter");
  if (round >= 3) pool.push("guard", "latch");
  if (round >= 4) pool.push("hazmat", "bulwark");
  if (round >= 5) pool.push("runner", "crawler");
  if (round >= 6) pool.push("bloom");
  if (round >= 7) pool.push("spitter", "stalker");
  if (round >= 8) pool.push("berserker");
  if (special) return { round, count: Math.min(36, 10 + round * 2), special: true, boss: false, pool: ["crawler", "skitter"] };
  return { round, count: enemyCountForRound(round), special: false, boss, pool };
}
export function pickClass(plan: RoundPlan, rng: Rng, spawnedBoss: boolean): EnemyClassId {
  if (plan.boss && !spawnedBoss) return "sovereign";
  return rng.pick(plan.pool);
}
export function intermissionSeconds(round: number): number { return round <= 1 ? 0.8 : 4.5; }
