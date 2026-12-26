// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — Wave & AI Director + Power-Up Drops
 * (AAA swarm, agent 11).
 *
 * Pure, deterministic, zero-DOM TypeScript. No Three.js, no timers, no Math.random.
 * All randomness flows through the director's own seeded RNG (mulberry32), whose
 * state is part of serialization. Units: meters, seconds. +Y is up, the XZ plane
 * is the floor. Yaw convention matches GameSim/ai.ts: forward = (-sin yaw, -cos yaw).
 *
 * The director never mutates GameSim objects directly. Each call returns plain
 * data (plans, picks, commands, effects); sim.ts applies them. See README.md.
 */

export type EnemyArchetype = "drudge" | "skitter" | "bulwark" | "bloom" | "latch" | "spitter";
export type DirectorClassId = EnemyArchetype | "sovereign";

export const ARCHETYPES: readonly EnemyArchetype[] = ["drudge", "skitter", "bulwark", "bloom", "latch", "spitter"];

// ---------------------------------------------------------------------------
// Deterministic RNG
// ---------------------------------------------------------------------------

export class DirectorRng {
  state: number;
  constructor(seed = 1337) {
    this.state = seed >>> 0;
  }
  /** Uniform [0, 1). */
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
}

// ---------------------------------------------------------------------------
// Round scaling & pacing
// ---------------------------------------------------------------------------

export type Beat = "build" | "peak" | "breather";

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function roundIndex(round: number): number {
  return Math.max(1, Math.floor(round));
}

/** Boss rounds: every 5th round (5, 10, 15, ...). */
export function isBossRound(round: number): boolean {
  const r = roundIndex(round);
  return r >= 5 && r % 5 === 0;
}

export function roundZombieCount(round: number, players = 1): number {
  const r = roundIndex(round);
  let c: number;
  if (r <= 5) c = 6 + (r - 1) * 2.0;
  else if (r <= 12) c = 14 + (r - 5) * 2.6;
  else c = 32 + (r - 12) * 2.2;
  const playerMul = 1 + 0.75 * Math.max(0, players - 1);
  let total = Math.round(c * playerMul);
  if (isBossRound(r)) total = Math.round(total * 0.6) + 1; // boss + escort
  return total;
}

export function roundHealthScale(round: number): number {
  const r = roundIndex(round);
  if (r <= 9) return 1 + 0.1 * (r - 1);
  return 1.8 * Math.pow(1.1, r - 9);
}

export function roundSpeedScale(round: number): number {
  const r = roundIndex(round);
  return Math.min(1.6, 1 + 0.025 * (r - 1));
}

export function roundMaxAlive(round: number): number {
  const r = roundIndex(round);
  return Math.min(24, 8 + Math.floor(r / 2));
}

export function intermissionSeconds(round: number): number {
  return roundIndex(round) <= 1 ? 8 : 10;
}

const UNLOCK_ROUND: Record<EnemyArchetype, number> = {
  drudge: 1,
  skitter: 2,
  latch: 4,
  bloom: 5,
  spitter: 6,
  bulwark: 8,
};

/** Relative spawn weights per archetype for a round (0 = not yet unlocked). */
export function archetypeWeights(round: number): Record<EnemyArchetype, number> {
  const r = roundIndex(round);
  const w: Record<EnemyArchetype, number> = {
    drudge: Math.max(18, 100 - (r - 1) * 5),
    skitter: r >= 2 ? Math.min(34, 8 + (r - 2) * 3.5) : 0,
    latch: r >= 4 ? Math.min(18, 5 + (r - 4) * 1.5) : 0,
    bloom: r >= 5 ? Math.min(16, 4 + (r - 5) * 1.2) : 0,
    spitter: r >= 6 ? Math.min(14, 3 + (r - 6) * 1.1) : 0,
    bulwark: r >= 8 ? Math.min(14, 2 + (r - 8) * 0.9) : 0,
  };
  for (const a of ARCHETYPES) if (r < UNLOCK_ROUND[a]) w[a] = 0;
  return w;
}

export interface IntensitySegment {
  beat: Beat;
  /** Fraction of the round's spawns [0,1) where this segment starts. */
  from: number;
  to: number;
  /** Multiplier on spawn rate (higher = faster spawns). */
  spawnRateMul: number;
}

/**
 * Per-round intensity curve: build -> peak -> breather. From round 8 a second,
 * shorter peak/breather pair is appended so late rounds pulse instead of flatline.
 */
export function intensityCurve(round: number): IntensitySegment[] {
  const r = roundIndex(round);
  if (r < 8) {
    return [
      { beat: "build", from: 0, to: 0.3, spawnRateMul: 0.75 },
      { beat: "peak", from: 0.3, to: 0.8, spawnRateMul: 1.3 },
      { beat: "breather", from: 0.8, to: 1.0001, spawnRateMul: 0.6 },
    ];
  }
  return [
    { beat: "build", from: 0, to: 0.2, spawnRateMul: 0.8 },
    { beat: "peak", from: 0.2, to: 0.55, spawnRateMul: 1.4 },
    { beat: "breather", from: 0.55, to: 0.68, spawnRateMul: 0.55 },
    { beat: "peak", from: 0.68, to: 0.9, spawnRateMul: 1.5 },
    { beat: "breather", from: 0.9, to: 1.0001, spawnRateMul: 0.6 },
  ];
}

export function beatAt(round: number, progress: number): IntensitySegment {
  const curve = intensityCurve(round);
  const p = clamp(progress, 0, 1);
  for (const seg of curve) if (p >= seg.from && p < seg.to) return seg;
  return curve[curve.length - 1] as IntensitySegment;
}

/** Seconds between spawns for a round at a given round progress (0..1). */
export function spawnInterval(round: number, progress: number): number {
  const r = roundIndex(round);
  const base = Math.max(0.3, 0.95 - r * 0.022);
  return base / beatAt(r, progress).spawnRateMul;
}

export interface DirectorRoundPlan {
  round: number;
  count: number;
  boss: boolean;
  bossHp: number;
  healthScale: number;
  speedScale: number;
  maxAlive: number;
  intermission: number;
  weights: Record<EnemyArchetype, number>;
  curve: IntensitySegment[];
  /** Pre-rolled, deterministic spawn queue (boss first on boss rounds). */
  queue: DirectorClassId[];
}

// ---------------------------------------------------------------------------
// Spawn point selection
// ---------------------------------------------------------------------------

export interface SpawnPoint {
  id: string;
  roomId: string;
  x: number;
  z: number;
  /** Barricade id if this is a window spawn, for Enemy.barricadeId. */
  barricadeId?: string | null;
}

export interface SpawnQuery {
  points: readonly SpawnPoint[];
  playerX: number;
  playerZ: number;
  playerYaw: number;
  playerRoom: string | null;
  /** Room ids the player has opened / can reach. Inactive rooms are never used. */
  activeRooms: readonly string[];
  /** Optional room adjacency (roomId -> neighbouring roomIds). */
  adjacency?: Readonly<Record<string, readonly string[]>>;
  /** Optional line-of-sight test from player eyes to a point. */
  hasLos?: (x: number, z: number) => boolean;
  /** Half field-of-view in radians (default 0.62 ≈ 71° full). */
  halfFov?: number;
}

function forwardOf(yaw: number): { x: number; z: number } {
  return { x: -Math.sin(yaw), z: -Math.sin(yaw + Math.PI / 2) };
}

/** True if (x,z) is inside the player's view cone and (if provided) has LOS. */
export function inPlayerView(
  px: number,
  pz: number,
  yaw: number,
  x: number,
  z: number,
  halfFov = 0.62,
  hasLos?: (x: number, z: number) => boolean,
): boolean {
  const dx = x - px;
  const dz = z - pz;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return true;
  const f = forwardOf(yaw);
  const cos = (dx * f.x + dz * f.z) / d;
  if (cos < Math.cos(halfFov)) return false;
  return hasLos ? hasLos(x, z) : true;
}

export function scoreSpawnPoint(p: SpawnPoint, q: SpawnQuery): number {
  if (!q.activeRooms.includes(p.roomId)) return 0;
  const d = Math.hypot(p.x - q.playerX, p.z - q.playerZ);
  let w = 1;
  if (q.playerRoom && p.roomId === q.playerRoom) w += 3;
  else if (q.playerRoom && q.adjacency?.[q.playerRoom]?.includes(p.roomId)) w += 2.5;
  // Distance preference: sweet spot 6–22 m; very close spawns are discouraged.
  if (d < 4) w *= 0.25;
  else if (d <= 22) w *= 1.3;
  else w *= Math.max(0.2, 1 - (d - 22) / 40);
  // Never pop in front of the camera when avoidable.
  const seen = inPlayerView(q.playerX, q.playerZ, q.playerYaw, p.x, p.z, q.halfFov ?? 0.62, q.hasLos);
  if (seen) w *= d < 14 ? 0.02 : 0.15;
  return w;
}

function weightedPick<T>(items: readonly T[], weight: (t: T) => number, rng: DirectorRng): T | null {
  let total = 0;
  for (const it of items) total += Math.max(0, weight(it));
  if (total <= 0) return null;
  let roll = rng.next() * total;
  for (const it of items) {
    roll -= Math.max(0, weight(it));
    if (roll < 0) return it;
  }
  return items[items.length - 1] ?? null;
}

// ---------------------------------------------------------------------------
// Stuck / anti-corner-camp relocation
// ---------------------------------------------------------------------------

export interface StuckSample {
  id: number;
  x: number;
  z: number;
  /** Distance to the movement target this tick (player or next path node). */
  targetDist: number;
  /** False for enemies that should not be relocated (attacking, breaching, dead). */
  moving: boolean;
}

interface StuckTrack {
  x: number;
  z: number;
  t: number;
  targetDist: number;
  cooldown: number;
}

export const STUCK_SECONDS = 3.0;
export const STUCK_MOVE_EPS = 0.35;

export interface Relocation {
  id: number;
  spawn: SpawnPoint;
}

// ---------------------------------------------------------------------------
// Flanking slot coordinator
// ---------------------------------------------------------------------------

export type FlankSide = "left" | "right" | "front" | "rear";

export interface FlankSlot {
  index: number;
  angle: number; // radians relative to player forward, + = player's right
  side: FlankSide;
  x: number;
  z: number;
  occupant: number | null;
}

export interface FlankAssignment {
  enemyId: number;
  slot: number;
  side: FlankSide;
  /** -1 left, +1 right, 0 front/rear — compatible with Enemy.flankSign. */
  flankSign: number;
  x: number;
  z: number;
}

export interface FlankEnemy {
  id: number;
  x: number;
  z: number;
  alive: boolean;
  /** Ranged enemies (spitter) may hold rear slots; melee prefer sides/front. */
  ranged?: boolean;
}

export const FLANK_SLOT_COUNT = 12;
export const FLANK_RADIUS = 1.7;

// ---------------------------------------------------------------------------
// Null Sovereign boss
// ---------------------------------------------------------------------------

export type BossPhase = "dormant" | "stalkSummon" | "beamTelegraph" | "enragedRiftRush" | "dead";
export type BossAction =
  | "idle"
  | "stalk"
  | "summon"
  | "beamCharge"
  | "beamFire"
  | "beamRecover"
  | "rushTelegraph"
  | "rush"
  | "rushRecover";

export type BossCommand =
  | { kind: "phase"; phase: BossPhase }
  | { kind: "summon"; classId: EnemyArchetype; count: number }
  | { kind: "beamTelegraph"; seconds: number; tx: number; tz: number }
  | { kind: "beamFire"; seconds: number; dps: number; tx: number; tz: number }
  | { kind: "rushTelegraph"; seconds: number; tx: number; tz: number }
  | { kind: "rush"; tx: number; tz: number; speedMul: number; damage: number }
  | { kind: "died" };

export interface BossState {
  phase: BossPhase;
  action: BossAction;
  actionT: number;
  phaseT: number;
  hp: number;
  maxHp: number;
  summonCd: number;
  beamCd: number;
  rushCd: number;
  targetX: number;
  targetZ: number;
  rushes: number;
  summons: number;
}

export const BOSS_PHASE2_HP = 0.66;
export const BOSS_PHASE3_HP = 0.33;

export function bossMaxHp(round: number): number {
  const r = roundIndex(round);
  return Math.round(2200 * (1 + r * 0.04) * (r > 10 ? 1 + (r - 10) * 0.06 : 1));
}

function freshBoss(): BossState {
  return {
    phase: "dormant",
    action: "idle",
    actionT: 0,
    phaseT: 0,
    hp: 0,
    maxHp: 0,
    summonCd: 0,
    beamCd: 0,
    rushCd: 0,
    targetX: 0,
    targetZ: 0,
    rushes: 0,
    summons: 0,
  };
}

// ---------------------------------------------------------------------------
// Power-up drops
// ---------------------------------------------------------------------------

export type PowerUpKind = "maxAmmo" | "doubleSalvage" | "overdrive" | "purge" | "aegisRepair";

export const POWERUP_KINDS: readonly PowerUpKind[] = ["maxAmmo", "doubleSalvage", "overdrive", "purge", "aegisRepair"];

export const POWERUP_LABEL: Record<PowerUpKind, string> = {
  maxAmmo: "MAX AMMO",
  doubleSalvage: "DOUBLE SALVAGE",
  overdrive: "OVERDRIVE",
  purge: "PURGE",
  aegisRepair: "AEGIS REPAIR",
};

export const DROP_TUNING = {
  /** Seconds a drop stays on the ground before expiring. */
  lifetime: 25,
  /** Blinking starts this many seconds before expiry. */
  blinkAt: 5,
  pickupRadius: 1.5,
  baseChance: 0.025,
  /** Extra chance per kill since last drop. */
  pityPerKill: 0.006,
  maxChance: 0.3,
  /** Seconds without any drop before the chance ramps hard. */
  pitySeconds: 75,
  /** Kills without any drop before a drop is guaranteed. */
  pityKills: 40,
  /** Seconds since last MAX AMMO before it becomes likely. */
  maxAmmoPitySeconds: 110,
  /** Rounds without MAX AMMO before it is guaranteed on the next drop. */
  maxAmmoPityRounds: 2,
  /** Seconds of holding only the starter pistol before MAX AMMO gets priority. */
  pistolOnlySeconds: 90,
  doubleSalvageSeconds: 30,
  overdriveSeconds: 20,
  purgeBonus: 400,
  armorBurst: 50,
  armorSeconds: 30,
  caps: { maxAmmo: 2, doubleSalvage: 2, overdrive: 2, purge: 1, aegisRepair: 2 } as Record<PowerUpKind, number>,
  baseWeights: { maxAmmo: 28, doubleSalvage: 22, overdrive: 18, purge: 12, aegisRepair: 20 } as Record<PowerUpKind, number>,
} as const;

export interface Drop {
  id: number;
  kind: PowerUpKind;
  x: number;
  z: number;
  ttl: number;
  age: number;
}

/** Context supplied by sim.ts when an enemy dies. */
export interface KillContext {
  x: number;
  z: number;
  classId: string;
  /** 0..1 total ammo (mag+reserve) across owned weapons / max capacity. */
  ammoFraction: number;
  /** Player owns only the starter pistol. */
  pistolOnly: boolean;
  /** Number of damaged barricades. */
  damagedBarricades: number;
}

export type DropEffect =
  | { kind: "maxAmmo"; label: string }
  | { kind: "doubleSalvage"; label: string; seconds: number; multiplier: 2 }
  | { kind: "overdrive"; label: string; seconds: number }
  | { kind: "purge"; label: string; bonus: number; spareBoss: true }
  | { kind: "aegisRepair"; label: string; armor: number; armorSeconds: number };

export interface DropState {
  drops: Drop[];
  nextDropId: number;
  killsSinceDrop: number;
  secondsSinceDrop: number;
  secondsSinceMaxAmmo: number;
  roundsSinceMaxAmmo: number;
  pistolOnlySeconds: number;
  roundDrops: Record<PowerUpKind, number>;
  doubleSalvageT: number;
  overdriveT: number;
  armorT: number;
  armor: number;
  totalDropped: number;
  totalCollected: number;
}

function zeroCounts(): Record<PowerUpKind, number> {
  return { maxAmmo: 0, doubleSalvage: 0, overdrive: 0, purge: 0, aegisRepair: 0 };
}

function freshDrops(): DropState {
  return {
    drops: [],
    nextDropId: 1,
    killsSinceDrop: 0,
    secondsSinceDrop: 0,
    secondsSinceMaxAmmo: 0,
    roundsSinceMaxAmmo: 0,
    pistolOnlySeconds: 0,
    roundDrops: zeroCounts(),
    doubleSalvageT: 0,
    overdriveT: 0,
    armorT: 0,
    armor: 0,
    totalDropped: 0,
    totalCollected: 0,
  };
}

// ---------------------------------------------------------------------------
// Director
// ---------------------------------------------------------------------------

export interface DirectorSnapshot {
  round: number;
  beat: Beat;
  progress: number;
  plan: Omit<DirectorRoundPlan, "queue"> | null;
  queued: number;
  boss: BossState;
  drops: Drop[];
  doubleSalvageT: number;
  overdriveT: number;
  salvageMultiplier: number;
  instantKill: boolean;
  armor: number;
  armorT: number;
  flanks: FlankAssignment[];
}

export interface DirectorSave {
  version: 1;
  seed: number;
  rngState: number;
  round: number;
  plan: DirectorRoundPlan | null;
  spawned: number;
  spawnCd: number;
  stuck: Array<[number, StuckTrack]>;
  flanks: FlankAssignment[];
  boss: BossState;
  drops: DropState;
}

export class AiDirector {
  rng: DirectorRng;
  seed: number;
  round = 0;
  plan: DirectorRoundPlan | null = null;
  /** Number of entries released from the queue this round. */
  spawned = 0;
  spawnCd = 0;
  boss: BossState = freshBoss();
  dropState: DropState = freshDrops();
  flanks: FlankAssignment[] = [];
  private stuck = new Map<number, StuckTrack>();

  constructor(seed = 1337) {
    this.seed = seed >>> 0;
    this.rng = new DirectorRng(seed);
  }

  // ---- rounds -------------------------------------------------------------

  /** Call when combat for 'round' begins (GameSim.beginCombat). */
  beginRound(round: number, players = 1): DirectorRoundPlan {
    const r = roundIndex(round);
    this.round = r;
    const count = roundZombieCount(r, players);
    const weights = archetypeWeights(r);
    const boss = isBossRound(r);
    const queue: DirectorClassId[] = [];
    for (let i = 0; i < count; i++) queue.push(this.pickArchetype(weights));
    if (boss) queue[0] = "sovereign";
    this.plan = {
      round: r,
      count,
      boss,
      bossHp: boss ? bossMaxHp(r) : 0,
      healthScale: roundHealthScale(r),
      speedScale: roundSpeedScale(r),
      maxAlive: roundMaxAlive(r),
      intermission: intermissionSeconds(r),
      weights,
      curve: intensityCurve(r),
      queue,
    };
    this.spawned = 0;
    this.spawnCd = 0.4;
    this.stuck.clear();
    if (r > 1) this.dropState.roundsSinceMaxAmmo += 1;
    this.dropState.roundDrops = zeroCounts();
    return this.plan;
  }

  private pickArchetype(weights: Record<EnemyArchetype, number>): EnemyArchetype {
    return weightedPick(ARCHETYPES, (a) => weights[a], this.rng) ?? "drudge";
  }

  /** Fraction of the round's spawns already released. */
  progress(): number {
    if (!this.plan || this.plan.queue.length === 0) return 0;
    return clamp(this.spawned / this.plan.queue.length, 0, 1);
  }

  beat(): Beat {
    return beatAt(this.round, this.progress()).beat;
  }

  /**
   * Advance the spawn clock. Returns the next class to spawn, or null.
   * alive = currently living enemies.
   */
  nextSpawn(dt: number, alive: number): DirectorClassId | null {
    const plan = this.plan;
    if (!plan || this.spawned >= plan.queue.length) return null;
    this.spawnCd -= dt;
    if (this.spawnCd > 0 || alive >= plan.maxAlive) return null;
    const cls = plan.queue[this.spawned] ?? null;
    if (cls === null) return null;
    this.spawned += 1;
    this.spawnCd = spawnInterval(this.round, this.progress());
    return cls;
  }

  queuedRemaining(): number {
    return this.plan ? Math.max(0, this.plan.queue.length - this.spawned) : 0;
  }

  // ---- spawn selection ----------------------------------------------------

  chooseSpawn(q: SpawnQuery): SpawnPoint | null {
    const picked = weightedPick(q.points, (p) => scoreSpawnPoint(p, q), this.rng);
    if (picked) return picked;
    // No active point: fall back to any point deterministically.
    return q.points[0] ?? null;
  }

  // ---- stuck detection ----------------------------------------------------

  /**
   * Feed enemy positions every tick. Returns relocations for enemies that have
   * barely moved for STUCK_SECONDS while still far from their target
   * (unreachable / corner-camped). Relocated enemies are placed at a spawn
   * point chosen by chooseSpawn (active, near player, out of view).
   */
  updateStuck(dt: number, samples: readonly StuckSample[], q: SpawnQuery): Relocation[] {
    const out: Relocation[] = [];
    const seen = new Set<number>();
    for (const s of samples) {
      seen.add(s.id);
      let tr = this.stuck.get(s.id);
      if (!tr) {
        tr = { x: s.x, z: s.z, t: 0, targetDist: s.targetDist, cooldown: 0 };
        this.stuck.set(s.id, tr);
        continue;
      }
      tr.cooldown = Math.max(0, tr.cooldown - dt);
      if (!s.moving) {
        tr.t = 0;
        tr.x = s.x;
        tr.z = s.z;
        continue;
      }
      const moved = Math.hypot(s.x - tr.x, s.z - tr.z);
      if (moved >= STUCK_MOVE_EPS) {
        tr.t = 0;
        tr.x = s.x;
        tr.z = s.z;
        tr.targetDist = s.targetDist;
        continue;
      }
      tr.t += dt;
      if (tr.t >= STUCK_SECONDS && tr.cooldown <= 0 && s.targetDist > 2.5) {
        const spawn = this.chooseSpawn(q);
        if (spawn) out.push({ id: s.id, spawn });
        tr.t = 0;
        tr.cooldown = 6;
      }
    }
    for (const id of [...this.stuck.keys()]) if (!seen.has(id)) this.stuck.delete(id);
    return out;
  }

  // ---- flanking -----------------------------------------------------------

  /**
   * Assign each living enemy a distinct approach slot on a ring around the
   * player, balancing left and right flankers. Stable: an enemy keeps its slot
   * while it remains valid, so assignments don't jitter.
   */
  assignFlanks(enemies: readonly FlankEnemy[], px: number, pz: number, playerYaw: number): FlankAssignment[] {
    const f = forwardOf(playerYaw);
    this.flankForward = f;
    const right = { x: -f.z, z: f.x };
    const slots: FlankSlot[] = [];
    for (let i = 0; i < FLANK_SLOT_COUNT; i++) {
      const angle = (i / FLANK_SLOT_COUNT) * Math.PI * 2;
      const a = Math.abs(angle > Math.PI ? angle - Math.PI * 2 : angle);
      let side: FlankSide;
      if (a < Math.PI / 6) side = "front";
      else if (a > (Math.PI * 5) / 6) side = "rear";
      else side = angle < Math.PI ? "right" : "left";
      const sx = Math.sin(angle);
      const cs = Math.cos(angle);
      slots.push({
        index: i,
        angle,
        side,
        x: px + (f.x * cs + right.x * sx) * FLANK_RADIUS,
        z: pz + (f.z * cs + right.z * sx) * FLANK_RADIUS,
        occupant: null,
      });
    }
    const live = enemies.filter((e) => e.alive).slice().sort((a, b) => a.id - b.id);
    const prev = new Map(this.flanks.map((a) => [a.enemyId, a.slot]));
    const result: FlankAssignment[] = [];
    const pending: FlankEnemy[] = [];
    let overflow = 0;
    let overflowLeft = 0;
    let overflowRight = 0;

    // Keep previous slots when free.
    for (const e of live) {
      const s = prev.get(e.id);
      const slot = s === undefined ? undefined : slots[s];
      if (slot && slot.occupant === null) slot.occupant = e.id;
      else pending.push(e);
    }

    const sideCount = (side: FlankSide): number => slots.filter((s) => s.side === side && s.occupant !== null).length;
    overflowLeft = sideCount("left");
    overflowRight = sideCount("right");

    for (const e of pending) {
      const free = slots.filter((s) => s.occupant === null);
      if (free.length === 0) {
        // More enemies than slots: share the nearest slot but offset outward later.
        const nearest = slots.reduce((best, s) =>
          Math.hypot(s.x - e.x, s.z - e.z) < Math.hypot(best.x - e.x, best.z - e.z) ? s : best,
        );
        const side: "left" | "right" = overflowLeft <= overflowRight ? "left" : "right";
        if (side === "left") overflowLeft += 1;
        else overflowRight += 1;
        result.push(this.makeAssignment(e.id, nearest, px, pz, overflow++, side, (side === "left" ? overflowLeft : overflowRight) - 1));
        continue;
      }
      const left = sideCount("left");
      const rightN = sideCount("right");
      let best: FlankSlot | null = null;
      let bestCost = Infinity;
      for (const s of free) {
        let cost = Math.hypot(s.x - e.x, s.z - e.z);
        if (s.side === "left") cost += left * 1.6 - rightN * 0.4;
        else if (s.side === "right") cost += rightN * 1.6 - left * 0.4;
        else if (s.side === "front") cost += 1.2; // leave the firing lane partly open
        if (s.side === "rear" && !e.ranged) cost += 0.8;
        if (cost < bestCost) {
          bestCost = cost;
          best = s;
        }
      }
      const chosen = best ?? (free[0] as FlankSlot);
      chosen.occupant = e.id;
    }

    for (const e of live) {
      if (result.some((r) => r.enemyId === e.id)) continue;
      const slot = slots.find((s) => s.occupant === e.id);
      if (slot) result.push(this.makeAssignment(e.id, slot, px, pz));
    }
    result.sort((a, b) => a.enemyId - b.enemyId);
    this.flanks = result;
    return result;
  }

  private makeAssignment(id: number, slot: FlankSlot, px: number, pz: number, overflowRank = -1, overflowSide: "left" | "right" = "left", sideIdx = 0): FlankAssignment {
    const flankSign = slot.side === "left" ? -1 : slot.side === "right" ? 1 : 0;
    if (overflowRank < 0) return { enemyId: id, slot: slot.index, side: slot.side, flankSign, x: slot.x, z: slot.z };
    // Overflow ring for crowds larger than the slot count: evenly spaced, half-step offset.
    // Stack on the outer ring on the requested side, alternating depth so
    // same-side overflow targets never coincide.
    const idx = sideIdx;
    const tier = Math.floor(idx / 3);
    const lane = idx % 3; // 0 = beside, 1 = front-diagonal, 2 = rear-diagonal
    const base = overflowSide === "left" ? -Math.PI / 2 : Math.PI / 2;
    const angle = base + (lane === 1 ? -Math.PI / 6 : lane === 2 ? Math.PI / 6 : 0) * (overflowSide === "left" ? -1 : 1);
    const radius = FLANK_RADIUS + 0.9 * (tier + 1);
    const f = this.flankForward;
    const right = { x: -f.z, z: f.x };
    const x = px + (f.x * Math.cos(angle) + right.x * Math.sin(angle)) * radius;
    const z = pz + (f.z * Math.cos(angle) + right.z * Math.sin(angle)) * radius;
    const side: FlankSide = overflowSide;
    return { enemyId: id, slot: slot.index, side, flankSign: side === "left" ? -1 : side === "right" ? 1 : 0, x, z };
  }

  private flankForward = { x: 0, z: -1 };

  flankSlots(px: number, pz: number, playerYaw: number): FlankSlot[] {
    // Convenience for debug rendering.
    const saved = this.flanks;
    this.assignFlanks([], px, pz, playerYaw);
    this.flanks = saved;
    const f = forwardOf(playerYaw);
    const right = { x: -f.z, z: f.x };
    const out: FlankSlot[] = [];
    for (let i = 0; i < FLANK_SLOT_COUNT; i++) {
      const angle = (i / FLANK_SLOT_COUNT) * Math.PI * 2;
      const a = Math.abs(angle > Math.PI ? angle - Math.PI * 2 : angle);
      const side: FlankSide = a < Math.PI / 6 ? "front" : a > (Math.PI * 5) / 6 ? "rear" : angle < Math.PI ? "right" : "left";
      out.push({
        index: i,
        angle,
        side,
        x: px + (f.x * Math.cos(angle) + right.x * Math.sin(angle)) * FLANK_RADIUS,
        z: pz + (f.z * Math.cos(angle) + right.z * Math.sin(angle)) * FLANK_RADIUS,
        occupant: null,
      });
    }
    return out;
  }

  // ---- boss ---------------------------------------------------------------

  startBoss(round: number, hp?: number): BossState {
    const maxHp = hp ?? bossMaxHp(round);
    this.boss = { ...freshBoss(), phase: "stalkSummon", action: "stalk", hp: maxHp, maxHp, summonCd: 6, beamCd: 5 };
    return this.boss;
  }

  setBossHp(hp: number): void {
    this.boss.hp = Math.max(0, hp);
  }

  /**
   * Advance the boss. hp is the boss's current HP (authoritative in sim).
   * Returns commands for sim.ts / renderer / audio to execute.
   */
  updateBoss(dt: number, hp: number, playerX: number, playerZ: number): BossCommand[] {
    const b = this.boss;
    const out: BossCommand[] = [];
    if (b.phase === "dormant" || b.phase === "dead") return out;
    b.hp = Math.max(0, hp);
    b.phaseT += dt;
    if (b.hp <= 0) {
      b.phase = "dead";
      b.action = "idle";
      out.push({ kind: "died" });
      return out;
    }
    const ratio = b.hp / Math.max(1, b.maxHp);
    // Phase transitions are monotone: never go back a phase.
    if (b.phase === "stalkSummon" && ratio <= BOSS_PHASE2_HP) {
      b.phase = "beamTelegraph";
      b.phaseT = 0;
      b.action = "stalk";
      b.actionT = 0;
      b.beamCd = 1.5;
      out.push({ kind: "phase", phase: b.phase });
    }
    if (b.phase === "beamTelegraph" && ratio <= BOSS_PHASE3_HP) {
      b.phase = "enragedRiftRush";
      b.phaseT = 0;
      b.action = "stalk";
      b.actionT = 0;
      b.rushCd = 1.0;
      b.summonCd = 10;
      out.push({ kind: "phase", phase: b.phase });
    }

    b.actionT = Math.max(0, b.actionT - dt);
    const summon = (count: number): void => {
      const cls: EnemyArchetype = this.round >= 10 ? "skitter" : "drudge";
      b.summons += 1;
      out.push({ kind: "summon", classId: cls, count });
    };

    switch (b.phase) {
      case "stalkSummon": {
        b.summonCd -= dt;
        if (b.summonCd <= 0) {
          summon(2 + Math.min(3, Math.floor(this.round / 10)));
          b.summonCd = 11;
          b.action = "summon";
          b.actionT = 1.2;
        } else if (b.actionT <= 0) b.action = "stalk";
        break;
      }
      case "beamTelegraph": {
        b.summonCd -= dt;
        b.beamCd -= dt;
        if (b.action === "beamCharge" && b.actionT <= 0) {
          b.action = "beamFire";
          b.actionT = 1.1;
          out.push({ kind: "beamFire", seconds: 1.1, dps: 28, tx: b.targetX, tz: b.targetZ });
        } else if (b.action === "beamFire" && b.actionT <= 0) {
          b.action = "beamRecover";
          b.actionT = 1.4;
        } else if ((b.action === "beamRecover" || b.action === "stalk" || b.action === "summon") && b.actionT <= 0) {
          if (b.beamCd <= 0) {
            b.action = "beamCharge";
            b.actionT = 1.8; // readable telegraph window to dodge
            b.beamCd = 7.5;
            b.targetX = playerX;
            b.targetZ = playerZ;
            out.push({ kind: "beamTelegraph", seconds: 1.8, tx: b.targetX, tz: b.targetZ });
          } else if (b.summonCd <= 0) {
            summon(2);
            b.summonCd = 16;
            b.action = "summon";
            b.actionT = 1.0;
          } else b.action = "stalk";
        }
        break;
      }
      case "enragedRiftRush": {
        b.rushCd -= dt;
        b.summonCd -= dt;
        if (b.action === "rushTelegraph" && b.actionT <= 0) {
          b.action = "rush";
          b.actionT = 0.9;
          b.rushes += 1;
          out.push({ kind: "rush", tx: b.targetX, tz: b.targetZ, speedMul: 3.2, damage: 45 });
        } else if (b.action === "rush" && b.actionT <= 0) {
          b.action = "rushRecover";
          b.actionT = 0.8;
        } else if ((b.action === "rushRecover" || b.action === "stalk" || b.action === "summon") && b.actionT <= 0) {
          if (b.rushCd <= 0) {
            b.action = "rushTelegraph";
            b.actionT = 0.9;
            b.rushCd = 3.6;
            // Lead slightly past the player so strafing late still gets punished.
            b.targetX = playerX;
            b.targetZ = playerZ;
            out.push({ kind: "rushTelegraph", seconds: 0.9, tx: b.targetX, tz: b.targetZ });
          } else if (b.summonCd <= 0) {
            summon(3);
            b.summonCd = 14;
            b.action = "summon";
            b.actionT = 0.8;
          } else b.action = "stalk";
        }
        break;
      }
      default:
        break;
    }
    return out;
  }

  // ---- power-ups ----------------------------------------------------------

  /** Current drop chance given pity state. */
  dropChance(): number {
    const d = this.dropState;
    let c = DROP_TUNING.baseChance + d.killsSinceDrop * DROP_TUNING.pityPerKill;
    if (d.secondsSinceDrop > DROP_TUNING.pitySeconds) {
      c += (d.secondsSinceDrop - DROP_TUNING.pitySeconds) / 60;
    }
    return Math.min(DROP_TUNING.maxChance, c);
  }

  private maxAmmoForced(): boolean {
    const d = this.dropState;
    return (
      d.roundsSinceMaxAmmo >= DROP_TUNING.maxAmmoPityRounds ||
      d.secondsSinceMaxAmmo >= DROP_TUNING.maxAmmoPitySeconds * 1.6 ||
      (d.pistolOnlySeconds >= DROP_TUNING.pistolOnlySeconds * 1.5 && d.secondsSinceMaxAmmo >= 45)
    );
  }

  /** Weighted kind choice honouring per-round caps and ammo pressure. */
  chooseDropKind(ctx: Pick<KillContext, "ammoFraction" | "pistolOnly" | "damagedBarricades">): PowerUpKind | null {
    const d = this.dropState;
    const caps = DROP_TUNING.caps;
    const avail = POWERUP_KINDS.filter((k) => d.roundDrops[k] < caps[k]);
    if (avail.length === 0) return null;
    if (this.maxAmmoForced() && avail.includes("maxAmmo")) return "maxAmmo";
    const w = (k: PowerUpKind): number => {
      let v: number = DROP_TUNING.baseWeights[k];
      const ammoPressure = clamp(1 - ctx.ammoFraction, 0, 1);
      if (k === "maxAmmo") {
        v *= 1 + ammoPressure * 3.5;
        if (ctx.ammoFraction < 0.2) v *= 1.8;
        if (ctx.pistolOnly) v *= 1 + clamp(d.pistolOnlySeconds / DROP_TUNING.pistolOnlySeconds, 0, 1.5);
        if (d.secondsSinceMaxAmmo > DROP_TUNING.maxAmmoPitySeconds) v *= 2.5;
      }
      if (k === "aegisRepair") v *= ctx.damagedBarricades > 0 ? 1 + 0.35 * ctx.damagedBarricades : 0.35;
      return v;
    };
    return weightedPick(avail, w, this.rng);
  }

  /**
   * Call from killEnemy. Rolls for a drop with pity; returns the spawned drop
   * (also stored in dropState.drops) or null.
   */
  onKill(ctx: KillContext): Drop | null {
    const d = this.dropState;
    if (ctx.classId === "sovereign") return null; // boss kills handled by onBossKilled
    d.killsSinceDrop += 1;
    const forced = d.killsSinceDrop >= DROP_TUNING.pityKills;
    if (!forced && this.rng.next() >= this.dropChance()) return null;
    return this.spawnDrop(ctx);
  }

  onBossKilled(ctx: KillContext): Drop {
    // Boss always drops MAX AMMO (bypasses caps) as a reward.
    return this.spawnDropForced("maxAmmo", ctx.x, ctx.z);
  }

  private spawnDrop(ctx: KillContext): Drop | null {
    const kind = this.chooseDropKind(ctx);
    if (!kind) {
      // All caps reached: keep pity high so the next round pays out quickly.
      return null;
    }
    return this.spawnDropForced(kind, ctx.x, ctx.z);
  }

  private spawnDropForced(kind: PowerUpKind, x: number, z: number): Drop {
    const d = this.dropState;
    const drop: Drop = { id: d.nextDropId++, kind, x, z, ttl: DROP_TUNING.lifetime, age: 0 };
    d.drops.push(drop);
    d.roundDrops[kind] += 1;
    d.killsSinceDrop = 0;
    d.secondsSinceDrop = 0;
    d.totalDropped += 1;
    return drop;
  }

  /**
   * Tick drops, buff timers and pity clocks. Auto-collects drops within
   * pickupRadius of the player. Returns effects to apply, and ids that expired.
   */
  updateDrops(
    dt: number,
    playerX: number,
    playerZ: number,
    pistolOnly = false,
    combat = true,
  ): { effects: DropEffect[]; expired: number[] } {
    const d = this.dropState;
    if (combat) {
      d.secondsSinceDrop += dt;
      d.secondsSinceMaxAmmo += dt;
      d.pistolOnlySeconds = pistolOnly ? d.pistolOnlySeconds + dt : 0;
    }
    d.doubleSalvageT = Math.max(0, d.doubleSalvageT - dt);
    d.overdriveT = Math.max(0, d.overdriveT - dt);
    if (d.armorT > 0) {
      d.armorT = Math.max(0, d.armorT - dt);
      if (d.armorT === 0) d.armor = 0;
    }
    const effects: DropEffect[] = [];
    const expired: number[] = [];
    const keep: Drop[] = [];
    for (const drop of d.drops) {
      drop.ttl -= dt;
      drop.age += dt;
      if (Math.hypot(drop.x - playerX, drop.z - playerZ) <= DROP_TUNING.pickupRadius) {
        effects.push(this.collect(drop.kind));
        continue;
      }
      if (drop.ttl <= 0) {
        expired.push(drop.id);
        continue;
      }
      keep.push(drop);
    }
    d.drops = keep;
    return { effects, expired };
  }

  private collect(kind: PowerUpKind): DropEffect {
    const d = this.dropState;
    d.totalCollected += 1;
    const label = POWERUP_LABEL[kind];
    switch (kind) {
      case "maxAmmo":
        d.secondsSinceMaxAmmo = 0;
        d.roundsSinceMaxAmmo = 0;
        d.pistolOnlySeconds = 0;
        return { kind, label };
      case "doubleSalvage":
        d.doubleSalvageT = DROP_TUNING.doubleSalvageSeconds;
        return { kind, label, seconds: DROP_TUNING.doubleSalvageSeconds, multiplier: 2 };
      case "overdrive":
        d.overdriveT = DROP_TUNING.overdriveSeconds;
        return { kind, label, seconds: DROP_TUNING.overdriveSeconds };
      case "purge":
        return { kind, label, bonus: DROP_TUNING.purgeBonus, spareBoss: true };
      case "aegisRepair":
        d.armor = DROP_TUNING.armorBurst;
        d.armorT = DROP_TUNING.armorSeconds;
        return { kind, label, armor: DROP_TUNING.armorBurst, armorSeconds: DROP_TUNING.armorSeconds };
    }
  }

  salvageMultiplier(): number {
    return this.dropState.doubleSalvageT > 0 ? 2 : 1;
  }

  instantKill(): boolean {
    return this.dropState.overdriveT > 0;
  }

  /** Absorb damage with Aegis armor first. Returns damage that reaches health. */
  absorbDamage(amount: number): number {
    const d = this.dropState;
    if (d.armor <= 0) return amount;
    const used = Math.min(d.armor, amount);
    d.armor -= used;
    return amount - used;
  }

  // ---- snapshot & serialization ------------------------------------------

  snapshot(): DirectorSnapshot {
    const plan = this.plan;
    let planView: DirectorSnapshot["plan"] = null;
    if (plan) {
      const { queue: _queue, ...rest } = plan;
      void _queue;
      planView = structuredClone(rest);
    }
    return {
      round: this.round,
      beat: this.beat(),
      progress: this.progress(),
      plan: planView,
      queued: this.queuedRemaining(),
      boss: { ...this.boss },
      drops: this.dropState.drops.map((x) => ({ ...x })),
      doubleSalvageT: this.dropState.doubleSalvageT,
      overdriveT: this.dropState.overdriveT,
      salvageMultiplier: this.salvageMultiplier(),
      instantKill: this.instantKill(),
      armor: this.dropState.armor,
      armorT: this.dropState.armorT,
      flanks: this.flanks.map((f) => ({ ...f })),
    };
  }

  serialize(): DirectorSave {
    return structuredClone({
      version: 1 as const,
      seed: this.seed,
      rngState: this.rng.state,
      round: this.round,
      plan: this.plan,
      spawned: this.spawned,
      spawnCd: this.spawnCd,
      stuck: [...this.stuck.entries()],
      flanks: this.flanks,
      boss: this.boss,
      drops: this.dropState,
    });
  }

  static deserialize(save: DirectorSave): AiDirector {
    const dir = new AiDirector(save.seed);
    const s = structuredClone(save);
    dir.rng.state = s.rngState >>> 0;
    dir.round = s.round;
    dir.plan = s.plan;
    dir.spawned = s.spawned;
    dir.spawnCd = s.spawnCd;
    dir.stuck = new Map(s.stuck);
    dir.flanks = s.flanks;
    dir.boss = s.boss;
    dir.dropState = s.drops;
    return dir;
  }
}
