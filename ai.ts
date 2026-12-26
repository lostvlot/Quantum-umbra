import { ENEMIES } from "./catalog";
import { hasLos, slideMove } from "./collision";
import { BARRICADES, roomAt } from "./map";
import { dist2, norm2 } from "./math";
import { pathToPoint } from "./nav";
import type { Aabb, BarricadeState, DoorState, Enemy, SoundEvent, Vec2 } from "./types";

export interface AiWorld {
  playerX: number;
  playerZ: number;
  playerAlive: boolean;
  doors: DoorState[];
  barricades: BarricadeState[];
  solids: Aabb[];
  sounds: SoundEvent[];
  enemies: Enemy[];
  speedMul: number;
  dt: number;
}

export interface AiResult {
  damageToPlayer: number;
  boardHits: Array<{ id: string; amount: number }>;
  spit: Array<{ x: number; z: number; tx: number; tz: number; damage: number }>;
}

function boardsOf(world: AiWorld, id: string): number {
  return world.barricades.find((b) => b.id === id)?.boards ?? 0;
}

function perceive(enemy: Enemy, world: AiWorld): { sees: boolean; heard: SoundEvent | null } {
  const def = ENEMIES[enemy.classId];
  if (!def) return { sees: false, heard: null };
  const d = dist2(enemy.x, enemy.z, world.playerX, world.playerZ);
  const sees =
    world.playerAlive &&
    enemy.inside &&
    d <= def.sight &&
    hasLos(enemy.x, enemy.z, world.playerX, world.playerZ, world.solids);
  let heard: SoundEvent | null = null;
  let best = Infinity;
  for (const sound of world.sounds) {
    const sd = dist2(enemy.x, enemy.z, sound.x, sound.z);
    if (sd <= Math.min(def.hear, sound.radius) && sd < best) {
      best = sd;
      heard = sound;
    }
  }
  return { sees, heard };
}

function steerToward(enemy: Enemy, tx: number, tz: number, speed: number, dt: number, solids: Aabb[], others: Enemy[]): void {
  const def = ENEMIES[enemy.classId];
  const radius = def?.radius ?? 0.38;
  let dx = tx - enemy.x;
  let dz = tz - enemy.z;
  const dir = norm2(dx, dz);
  let sx = 0;
  let sz = 0;
  for (const other of others) {
    if (other.id === enemy.id || !other.alive) continue;
    const d = dist2(enemy.x, enemy.z, other.x, other.z);
    if (d > 0.01 && d < 1.35) {
      sx += (enemy.x - other.x) / d;
      sz += (enemy.z - other.z) / d;
    }
  }
  const sep = norm2(sx, sz);
  const mx = dir.x * 0.82 + sep.x * 0.45;
  const mz = dir.z * 0.82 + sep.z * 0.45;
  const move = norm2(mx, mz);
  const step = speed * dt;
  const next = slideMove(enemy.x, enemy.z, move.x * step, move.z * step, radius, solids);
  enemy.x = next.x;
  enemy.z = next.z;
  if (move.x !== 0 || move.z !== 0) enemy.yaw = Math.atan2(-move.x, -move.z);
}

function followPath(enemy: Enemy, dest: Vec2, world: AiWorld, speed: number): void {
  if (enemy.path.length === 0 || enemy.pathI >= enemy.path.length) {
    enemy.path = pathToPoint(world.doors, enemy.x, enemy.z, dest.x, dest.z);
    enemy.pathI = 0;
  }
  const node = enemy.path[enemy.pathI];
  if (!node) {
    steerToward(enemy, dest.x, dest.z, speed, world.dt, world.solids, world.enemies);
    return;
  }
  if (dist2(enemy.x, enemy.z, node.x, node.z) < 0.7) {
    enemy.pathI += 1;
  }
  const target = enemy.path[Math.min(enemy.pathI, enemy.path.length - 1)] ?? dest;
  const sameRoom = roomAt(enemy.x, enemy.z)?.id === roomAt(dest.x, dest.z)?.id;
  if (sameRoom && hasLos(enemy.x, enemy.z, dest.x, dest.z, world.solids)) {
    steerToward(enemy, dest.x, dest.z, speed, world.dt, world.solids, world.enemies);
    return;
  }
  steerToward(enemy, target.x, target.z, speed, world.dt, world.solids, world.enemies);
}

export function tickEnemy(enemy: Enemy, world: AiWorld): AiResult {
  const result: AiResult = { damageToPlayer: 0, boardHits: [], spit: [] };
  if (!enemy.alive || enemy.state === "dead") return result;
  const def = ENEMIES[enemy.classId];
  if (!def) return result;
  const distPreview = dist2(enemy.x, enemy.z, world.playerX, world.playerZ);
  const gait = distPreview > 14 ? 1.24 : distPreview > 11 ? 0.88 : distPreview > 4.5 ? 1.12 : 1;
  const speed = def.speed * world.speedMul * gait;
  const prevX = enemy.x;
  const prevZ = enemy.z;
  enemy.attackT = Math.max(0, enemy.attackT - world.dt);
  enemy.spitCd = Math.max(0, enemy.spitCd - world.dt);
  if (enemy.staggerT > 0) {
    enemy.staggerT -= world.dt;
    enemy.state = "stagger";
    return result;
  }

  if (!enemy.inside && enemy.barricadeId) {
    const boards = boardsOf(world, enemy.barricadeId);
    const bar = BARRICADES.find((b) => b.id === enemy.barricadeId);
    if (bar && boards > 0) {
      enemy.state = dist2(enemy.x, enemy.z, bar.x, bar.z) < 1.3 ? "breach" : "approach";
      if (enemy.state === "approach") {
        steerToward(enemy, bar.outsideX * 0.15 + bar.x * 0.85, bar.outsideZ * 0.15 + bar.z * 0.85, speed, world.dt, [], world.enemies);
      } else if (enemy.attackT <= 0) {
        enemy.attackT = enemy.classId === "latch" ? 1.15 : 1.65;
        result.boardHits.push({ id: bar.id, amount: enemy.classId === "bulwark" ? 2 : 1 });
      }
      return result;
    }
    if (bar) {
      enemy.inside = true;
      enemy.x = bar.x + (bar.axis === "x" ? (bar.outsideX < bar.x ? 0.8 : -0.8) : 0);
      enemy.z = bar.z + (bar.axis === "z" ? (bar.outsideZ < bar.z ? 0.8 : -0.8) : 0);
      enemy.path = [];
    }
  }

  const { sees, heard } = perceive(enemy, world);
  const dist = dist2(enemy.x, enemy.z, world.playerX, world.playerZ);

  if (sees) {
    enemy.lastKnownX = world.playerX;
    enemy.lastKnownZ = world.playerZ;
    enemy.searchT = 3.2;
    enemy.path = [];
    if (enemy.classId === "spitter" && dist > 3.2 && dist < def.attackRange) {
      enemy.state = "spit";
    } else if (dist <= def.attackRange) {
      enemy.state = "attack";
    } else if (enemy.flankSign !== 0 && dist > 4) {
      enemy.state = "flank";
    } else {
      enemy.state = "chase";
    }
  } else if (heard && enemy.state !== "search") {
    enemy.state = "investigate";
    enemy.lastKnownX = heard.x;
    enemy.lastKnownZ = heard.z;
    enemy.path = [];
  } else if (enemy.searchT > 0) {
    enemy.state = "search";
    enemy.searchT -= world.dt;
  } else if (enemy.state !== "investigate") {
    enemy.state = "chase";
  }

  if (enemy.state === "attack") {
    if (dist < 1.55) {
      const away = norm2(enemy.x - world.playerX, enemy.z - world.playerZ);
      steerToward(enemy, enemy.x + away.x * 2, enemy.z + away.z * 2, speed, world.dt, world.solids, world.enemies);
    }
    if (enemy.attackT <= 0 && world.playerAlive && dist <= def.attackRange + 0.45) {
      enemy.attackAnim = (enemy.attackAnim + 1) % 3;
      const heavy = enemy.classId === "bulwark" || enemy.classId === "sovereign";
      enemy.attackT = def.attackCd * (enemy.attackAnim === 2 ? 1.18 : 0.92);
      result.damageToPlayer += def.damage * (heavy && enemy.attackAnim === 1 ? 1.15 : 1);
    }
    recoverIfStuck(enemy, world, prevX, prevZ, speed);
    return result;
  }

  if (enemy.state === "spit") {
    if (enemy.spitCd <= 0) {
      enemy.spitCd = def.attackCd;
      result.spit.push({
        x: enemy.x,
        z: enemy.z,
        tx: world.playerX,
        tz: world.playerZ,
        damage: def.damage,
      });
    }
    const away = norm2(enemy.x - world.playerX, enemy.z - world.playerZ);
    if (dist < 5) steerToward(enemy, enemy.x + away.x * 2, enemy.z + away.z * 2, speed, world.dt, world.solids, world.enemies);
    recoverIfStuck(enemy, world, prevX, prevZ, speed);
    return result;
  }

  if (dist < 1.05 && enemy.inside) {
    const away = norm2(enemy.x - world.playerX, enemy.z - world.playerZ);
    steerToward(enemy, enemy.x + away.x * 2, enemy.z + away.z * 2, speed, world.dt, world.solids, world.enemies);
    return result;
  }

  if (enemy.state === "flank") {
    const px = world.playerX - enemy.x;
    const pz = world.playerZ - enemy.z;
    const side = norm2(-pz * enemy.flankSign, px * enemy.flankSign);
    followPath(enemy, { x: world.playerX + side.x * 3.4, z: world.playerZ + side.z * 3.4 }, world, speed);
    recoverIfStuck(enemy, world, prevX, prevZ, speed);
    return result;
  }

  if (enemy.state === "investigate" || enemy.state === "search") {
    followPath(enemy, { x: enemy.lastKnownX, z: enemy.lastKnownZ }, world, speed * 0.9);
    if (dist2(enemy.x, enemy.z, enemy.lastKnownX, enemy.lastKnownZ) < 0.8 && enemy.state === "investigate") {
      enemy.state = "search";
      enemy.searchT = 2.4;
    }
    recoverIfStuck(enemy, world, prevX, prevZ, speed);
    return result;
  }

  followPath(enemy, { x: enemy.lastKnownX || world.playerX, z: enemy.lastKnownZ || world.playerZ }, world, speed);
  recoverIfStuck(enemy, world, prevX, prevZ, speed);
  return result;
}

function recoverIfStuck(enemy: Enemy, world: AiWorld, prevX: number, prevZ: number, speed: number): void {
  const moved = dist2(enemy.x, enemy.z, prevX, prevZ);
  enemy.lastX = enemy.x;
  enemy.lastZ = enemy.z;
  if (moved > 0.045) {
    enemy.stuckT = 0;
    return;
  }
  enemy.stuckT += world.dt;
  if (enemy.stuckT < 0.55) return;
  enemy.stuckT = 0;
  enemy.path = [];
  enemy.pathI = 0;
  const side = enemy.flankSign === 0 ? (enemy.id % 2 === 0 ? 1 : -1) : enemy.flankSign;
  const tx = enemy.lastKnownX || world.playerX;
  const tz = enemy.lastKnownZ || world.playerZ;
  const dx = tx - enemy.x;
  const dz = tz - enemy.z;
  const len = Math.hypot(dx, dz) || 1;
  const escapeX = enemy.x + (-dz / len) * side * 1.6 + (dx / len) * 0.4;
  const escapeZ = enemy.z + (dx / len) * side * 1.6 + (dz / len) * 0.4;
  steerToward(enemy, escapeX, escapeZ, speed * 1.05, world.dt, world.solids, world.enemies);
  enemy.path = pathToPoint(world.doors, enemy.x, enemy.z, tx, tz);
}

export function assignFlanks(enemies: Enemy[]): void {
  let i = 0;
  for (const enemy of enemies) {
    if (!enemy.alive) continue;
    if (enemy.classId === "skitter" || enemy.classId === "latch" || i % 3 === 0) enemy.flankSign = i % 2 === 0 ? 1 : -1;
    else enemy.flankSign = 0;
    i += 1;
  }
}
