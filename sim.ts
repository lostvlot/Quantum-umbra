import { tickEnemy, assignFlanks } from "./ai";
import { ENEMIES, PERKS, RELIQUARY_POOL, WEAPONS } from "./catalog";
import { hasLos } from "./collision";
import {
  BARRICADES,
  DOORS,
  EYE_HEIGHT,
  GLYPH_ORDER,
  MAP_ID,
  PROPS,
  RELIQUARY_IDS,
  SECRET_ROOM,
  SPAWN,
  START_ROOM,
  STATIC_WALLS,
  STATIONS,
  activateMap,
  type MapId,
  barricadeBlocker,
  doorBlocker,
  doorCenter,
  facingYaw,
} from "./map";
import { dist2, pointInAabb, raySphere, yawPitchDir } from "./math";
import { wallMountFor } from "./wallMount";
import { absorbDamage, armorTierDef, nextArmorCost } from "./armor";
import { papStats } from "./packAPunch";
import { clampDropToPlayableRoom, POWERUP_KINDS, POWERUP_META, type ActivePowerUps, type PowerUpDrop, type PowerUpKind } from "./powerups";
import { defaultMoveWorld, stepPlayerMovement } from "./movement";
import { TeleporterSystem } from "../v2/maps/teleporters/teleporterSystem";
import { BarricadeSystem } from "../v2/aaa/barricadeSystem";
import { Rng } from "./rng";
import { healthScale, intermissionSeconds, pickClass, planRound, speedScale } from "./rounds";
import type {
  Aabb,
  BarricadeState,
  DoorState,
  Enemy,
  EventKind,
  FxEvent,
  GameSnapshot,
  InteractHint,
  PerkId,
  PlayerCommand,
  PlayerState,
  Projectile,
  RoundPhase,
  SoundEvent,
  WeaponId,
  WeaponInstance,
} from "./types";

function makeWeapon(id: WeaponId, reserveMul = 1): WeaponInstance {
  const def = WEAPONS[id];
  return { id, mag: def.mag, reserve: Math.round(def.reserve * reserveMul), upgraded: false, forgeTier: 0 };
}

function weaponStats(inst: WeaponInstance) {
  const def = WEAPONS[inst.id];
  const tier = inst.forgeTier ?? (inst.upgraded ? 1 : 0);
  const up = papStats(inst.id, tier);
  return {
    def: { ...def, name: up.displayName, rpm: up.rpm },
    dmg: up.damage,
    mag: up.mag,
    recoil: up.recoil,
    reload: up.reload,
    nextCost: up.nextCost,
    tier: up.tier,
  };
}

export class GameSim {
  tickCount = 0;
  time = 0;
  phase: RoundPhase = "menu";
  round = 0;
  intermissionT = 0;
  spawnQueue: ReturnType<typeof pickClass>[] = [];
  spawnCd = 0;
  spawnedBoss = false;
  player: PlayerState;
  enemies: Enemy[] = [];
  doors: DoorState[];
  barricades: BarricadeState[];
  power = false;
  event: EventKind = "none";
  eventT = 0;
  toxic: Aabb | null = null;
  fx: FxEvent[] = [];
  sounds: SoundEvent[] = [];
  projectiles: Projectile[] = [];
  nextEnemyId = 1;
  nextProjId = 1;
  score = 0;
  message = "";
  messageT = 0;
  reliquaryId: string = "reliquary-bay";
  drops: PowerUpDrop[] = [];
  private nextDropId = 1;
  activePowerUps: ActivePowerUps = { doublePointsT: 0, instaKillT: 0, fireSaleT: 0 };
  reliquaryUses = 0;
  glyphProgress = 0;
  chamberOpen = false;
  discovered: string[] = [];
  interactLatch = false;
  fireLatch = false;
  jumpLatch = false;
  slideLatch = false;
  meleeLatch = false;
  meleeCd = 0;
  grenadeCd = 0;
  switchLatch = 0;
  teleporters = new TeleporterSystem("umbra-9");
  barricadeSys = new BarricadeSystem(BARRICADES, { boardDurationSec: 0.75, roundCapBase: 50, roundCapMax: 500 });
  mapId: MapId = "umbra-9";
  rng: Rng;
  maxAlive: number;

  constructor(seed = 1337, maxAlive = 18) {
    this.rng = new Rng(seed);
    this.maxAlive = maxAlive;
    this.doors = DOORS.map((d) => ({ id: d.id, open: d.startOpen, cost: d.cost, locked: d.locked }));
    this.barricades = BARRICADES.map((b) => ({ id: b.id, boards: 3, maxBoards: 6 }));
    this.player = this.freshPlayer();
  }

  private freshPlayer(): PlayerState {
    return {
      x: SPAWN.x,
      y: EYE_HEIGHT,
      z: SPAWN.z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: facingYaw(SPAWN.x, SPAWN.z, SPAWN.yaw),
      pitch: 0,
      health: 100,
      maxHealth: 100,
      armor: 0,
      armorMax: 0,
      armorTier: 0,
      armorBrokenT: 0,
      points: 500,
      stamina: 1,
      grounded: true,
      sliding: false,
      slideT: 0,
      wallRunT: 0,
      vaultT: 0,
      landT: 0,
      sprintBlend: 0,
      moveState: "idle",
      ads: false,
      slot: 0,
      weapons: [makeWeapon("kestrel"), null],
      perks: [],
      reloadT: 0,
      fireT: 0,
      hurtT: 0,
      kills: 0,
      headshots: 0,
      repairs: 0,
    };
  }

  loadMap(id: MapId): void {
    activateMap(id);
    this.mapId = id;
    this.teleporters = new TeleporterSystem(id);
    this.barricadeSys = new BarricadeSystem(BARRICADES, { boardDurationSec: 0.75, roundCapBase: 50, roundCapMax: 500 });
  }

  applyLateJoin(wave: number): void {
    const target = Math.max(1, Math.floor(wave));
    this.round = target;
    this.phase = "combat";
    this.beginCombat();
  }

  start(): void {
    this.tickCount = 0;
    this.time = 0;
    this.round = 0;
    this.enemies = [];
    this.projectiles = [];
    this.sounds = [];
    this.fx = [];
    this.power = false;
    this.event = "none";
    this.eventT = 0;
    this.toxic = null;
    this.score = 0;
    this.glyphProgress = 0;
    this.chamberOpen = false;
    this.discovered = [];
    this.reliquaryId = "reliquary-bay";
    this.drops = [];

    this.activePowerUps = { doublePointsT: 0, instaKillT: 0, fireSaleT: 0 };
    this.barricadeSys.reset?.(1);
    this.reliquaryUses = 0;
    this.meleeLatch = false;
    this.meleeCd = 0;
    this.doors = DOORS.map((d) => ({ id: d.id, open: d.startOpen, cost: d.cost, locked: d.locked }));
    this.barricades = BARRICADES.map((b) => ({ id: b.id, boards: 3, maxBoards: 6 }));
    this.player = this.freshPlayer();
    this.beginIntermission();
  }

  snapshot(): GameSnapshot {
    return {
      tick: this.tickCount,
      time: this.time,
      phase: this.phase,
      round: this.round,
      intermissionT: this.intermissionT,
      remaining: this.spawnQueue.length + this.enemies.filter((e) => e.alive).length,
      alive: this.enemies.filter((e) => e.alive).length,
      player: structuredClone(this.player),
      enemies: this.enemies.filter((e) => e.alive).map((e) => ({ ...e, path: e.path.map((p) => ({ ...p })) })),
      doors: this.doors.map((d) => ({ ...d })),
      barricades: this.barricades.map((b) => ({ ...b })),
      power: this.power,
      event: this.event,
      eventT: this.eventT,
      toxic: this.toxic ? { ...this.toxic } : null,
      hint: this.currentHint(),
      fx: this.fx.map((f) => ({ ...f })),
      projectiles: this.projectiles.map((p) => ({ ...p })),
      mysteryOpen: this.power,
      chamberOpen: this.chamberOpen,
      glyphProgress: this.glyphProgress,
      score: this.score,
      message: this.message,
      messageT: this.messageT,
      reliquaryRoom: STATIONS.find((s) => s.id === this.reliquaryId)?.roomId ?? "bay",
      drops: this.drops.map((d) => ({ ...d })),
      activePowerUps: { ...this.activePowerUps },
    };
  }

  solids(includeBoards = true): Aabb[] {
    const boxes: Aabb[] = [...STATIC_WALLS, ...PROPS];
    for (const door of this.doors) {
      if (door.open) continue;
      const def = DOORS.find((d) => d.id === door.id);
      if (def) boxes.push(doorBlocker(def));
    }
    if (includeBoards) {
      for (const bar of this.barricades) {
        if (bar.boards <= 0) continue;
        const def = BARRICADES.find((b) => b.id === bar.id);
        if (def) boxes.push(barricadeBlocker(def));
      }
    }
    return boxes;
  }

  playerSolids(): Aabb[] {
    const boxes = this.solids(false);
    for (const bar of BARRICADES) boxes.push(barricadeBlocker(bar));
    return boxes;
  }

  tick(dt: number, cmd: PlayerCommand): void {
    if (this.phase === "menu" || this.phase === "gameover") return;
    const step = Math.min(0.05, Math.max(0.001, dt));
    this.tickCount += 1;
    this.time += step;
    this.fx = [];
    this.tickPowerUps(step);
    this.messageT = Math.max(0, this.messageT - step);
    this.player.yaw = cmd.yaw;
    this.player.pitch = cmd.pitch;
    this.player.ads = cmd.ads;
    this.player.hurtT = Math.max(0, this.player.hurtT - step);
    this.player.armorBrokenT = Math.max(0, this.player.armorBrokenT - step);
    this.updatePlayer(step, cmd);
    this.updateWeapons(step, cmd);
    this.updateMelee(step, cmd);
    this.updateGrenade(step, cmd);
    this.updateBarricadeHold(step, cmd);
    this.updateTeleporters(step);
    this.updateInteract(cmd);
    this.updateRounds(step);
    this.updateEnemies(step);
    this.updateProjectiles(step);
    this.updateEvents(step);
    this.updatePerks(step);
    this.sounds = this.sounds
      .map((s) => ({ ...s, ttl: s.ttl - step }))
      .filter((s) => s.ttl > 0);
    if (this.player.health <= 0) this.die();
  }

  private updatePlayer(dt: number, cmd: PlayerCommand): void {
    const p = this.player;
    const latches = stepPlayerMovement(p, cmd, dt, defaultMoveWorld(this.playerSolids()), this.jumpLatch, this.slideLatch);
    this.jumpLatch = latches.jumpLatch;
    this.slideLatch = latches.slideLatch;
    if (this.toxic && pointInAabb(p.x, p.z, this.toxic) && this.event === "toxic") {
      this.hurt(8 * dt, false);
    }
  }

  private currentWeapon(): WeaponInstance | null {
    return this.player.weapons[this.player.slot];
  }

  private updateWeapons(dt: number, cmd: PlayerCommand): void {
    const p = this.player;
    p.fireT = Math.max(0, p.fireT - dt);
    if (p.reloadT > 0) {
      p.reloadT -= dt;
      if (p.reloadT <= 0) this.finishReload();
    }
    if (cmd.switchSlot === 1 || cmd.switchSlot === 2) {
      if (this.switchLatch !== cmd.switchSlot) {
        const next = (cmd.switchSlot - 1) as 0 | 1;
        if (p.weapons[next]) {
          p.slot = next;
          p.reloadT = 0;
        }
      }
      this.switchLatch = cmd.switchSlot;
    } else {
      this.switchLatch = 0;
    }
    const gun = this.currentWeapon();
    if (!gun) return;
    const stats = weaponStats(gun);
    if (cmd.reload && p.reloadT <= 0 && gun.mag < stats.mag && gun.reserve > 0) {
      const rapid = p.perks.includes("rapid") ? 0.7 : 1;
      p.reloadT = stats.reload * rapid;
      this.fx.push({ kind: "reload", weapon: gun.id });
    }
    const canAuto = stats.def.automatic || !this.fireLatch;
    if (cmd.fire && canAuto && p.reloadT <= 0 && p.fireT <= 0) {
      if (gun.mag <= 0) {
        if (gun.reserve > 0) {
          const rapid = p.perks.includes("rapid") ? 0.7 : 1;
          p.reloadT = stats.reload * rapid;
          this.fx.push({ kind: "reload", weapon: gun.id });
        } else {
          this.fx.push({ kind: "deny", text: "No ammo" });
        }
      } else {
        this.fireWeapon(gun);
      }
    }
    this.fireLatch = cmd.fire;
  }

  private finishReload(): void {
    const gun = this.currentWeapon();
    if (!gun) return;
    const stats = weaponStats(gun);
    const need = stats.mag - gun.mag;
    const take = Math.min(need, gun.reserve);
    gun.mag += take;
    gun.reserve -= take;
    this.player.reloadT = 0;
  }

  private fireWeapon(gun: WeaponInstance): void {
    const p = this.player;
    const stats = weaponStats(gun);
    gun.mag -= 1;
    p.fireT = 60 / stats.def.rpm;
    const dmgMul = p.perks.includes("overcharge") ? 1.25 : 1;
    this.fx.push({ kind: "shot", weapon: gun.id, x: p.x, z: p.z });
    this.sounds.push({ x: p.x, z: p.z, radius: stats.def.loudness, ttl: 1.4 });
    const spread = p.ads ? stats.def.spreadAds : stats.def.spreadHip;
    let hits = 0;
    for (let i = 0; i < stats.def.pellets; i++) {
      const yaw = p.yaw + (this.rng.next() - 0.5) * spread * 2;
      const pitch = p.pitch + (this.rng.next() - 0.5) * spread * 2;
      hits += this.hitscan(yaw, pitch, stats.dmg * dmgMul, stats.def);
    }
    if (hits === 0) {
      /* miss */
    }
  }

  private hitscan(yaw: number, pitch: number, damage: number, def: (typeof WEAPONS)[WeaponId]): number {
    const dir = yawPitchDir(yaw, pitch);
    const origin = { x: this.player.x, y: this.player.y, z: this.player.z };
    type Hit = { enemy: Enemy; t: number; head: boolean };
    const hits: Hit[] = [];
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const ed = ENEMIES[enemy.classId];
      if (!ed) continue;
      const isLow = enemy.classId === "crawler" || enemy.classId === "skitter";
      const headY = isLow ? enemy.y + 0.56 : enemy.y + ed.height * 0.86;
      const bodyY = isLow ? enemy.y + 0.36 : enemy.y + ed.height * 0.48;
      const headR = isLow ? Math.max(0.32, ed.radius * 0.95) : Math.max(0.22, ed.radius * 0.72);
      const bodyR = isLow ? Math.max(0.56, ed.radius * 1.65) : ed.radius * 1.25;
      const headT = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, enemy.x, headY, enemy.z, headR);
      const bodyT = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, enemy.x, bodyY, enemy.z, bodyR);
      if (headT !== null && headT <= def.range) hits.push({ enemy, t: headT, head: true });
      else if (bodyT !== null && bodyT <= def.range) hits.push({ enemy, t: bodyT, head: false });
    }
    hits.sort((a, b) => a.t - b.t);
    const pierce = def.pierce;
    let applied = 0;
    const struck = new Set<number>();
    for (const hit of hits) {
      if (applied >= pierce) break;
      if (struck.has(hit.enemy.id)) continue;
      struck.add(hit.enemy.id);
      let dmg = damage;
      if (hit.head) dmg *= def.headMul;
      if (hit.enemy.classId === "bulwark" && !hit.head) {
        const facing = Math.cos(hit.enemy.yaw) * (this.player.z - hit.enemy.z) + Math.sin(hit.enemy.yaw) * (this.player.x - hit.enemy.x);
        if (facing > 0) dmg *= 0.45;
      }
      this.damageEnemy(hit.enemy, dmg, hit.head);
      applied += 1;
      if (def.chain > 0) this.chainFrom(hit.enemy, damage * 0.55, def.chain, struck);
    }
    return applied;
  }

  private chainFrom(from: Enemy, damage: number, jumps: number, struck: Set<number>): void {
    let current = from;
    for (let i = 0; i < jumps; i++) {
      let best: Enemy | null = null;
      let bestD = 7;
      for (const enemy of this.enemies) {
        if (!enemy.alive || struck.has(enemy.id)) continue;
        const d = dist2(current.x, current.z, enemy.x, enemy.z);
        if (d < bestD) {
          bestD = d;
          best = enemy;
        }
      }
      if (!best) break;
      struck.add(best.id);
      this.damageEnemy(best, damage, false);
      current = best;
    }
  }

  damageEnemy(enemy: Enemy, damage: number, head: boolean, melee = false): void {
    if (!enemy.alive) return;
    const hitPts = this.activePowerUps.doublePointsT > 0 ? 20 : 10;
    this.player.points += hitPts;
    this.score += hitPts;
    if (this.activePowerUps.instaKillT > 0 && enemy.alive) damage = Math.max(damage, enemy.hp + 10);
    if (!enemy.alive) return;
    enemy.hp -= damage;
    enemy.lastKnownX = this.player.x;
    enemy.lastKnownZ = this.player.z;
    enemy.hitRegion = head ? "head" : melee ? "limb" : "body";
    const plated = enemy.classId === "bulwark" || enemy.classId === "sovereign";
    enemy.staggerT = Math.max(enemy.staggerT, head ? (plated ? 0.16 : 0.34) : plated ? 0.06 : 0.14);
    this.fx.push({ kind: head ? "headshot" : "hit", x: enemy.x, z: enemy.z });
    if (head) this.player.headshots += 1;
    if (melee) {
      this.player.points += 10;
      this.score += 10;
      const dx = enemy.x - this.player.x;
      const dz = enemy.z - this.player.z;
      const len = Math.hypot(dx, dz) || 1;
      enemy.x += (dx / len) * 0.42;
      enemy.z += (dz / len) * 0.42;
      enemy.staggerT = Math.max(enemy.staggerT, 0.45);
    }
    if (enemy.classId === "sovereign" && enemy.hp < enemy.maxHp * 0.5) enemy.staggerT = 0.05;
    if (enemy.hp <= 0) this.killEnemy(enemy, head, melee);
  }

  private killEnemy(enemy: Enemy, head: boolean, melee = false): void {
    enemy.alive = false;
    enemy.state = "dead";
    const def = ENEMIES[enemy.classId];
    const basePts = (def?.score ?? 60) + (head ? 40 : 0) + (melee ? 130 : 0);
    const pts = this.activePowerUps.doublePointsT > 0 ? basePts * 2 : basePts;
    this.player.points += pts;
    this.score += pts;
    if (this.rng.next() < 0.085 && this.drops.length < 4) this.spawnPowerUp(enemy.x, enemy.z, this.rng.pick(POWERUP_KINDS));
    this.player.kills += 1;
    this.fx.push({
      kind: "kill",
      text: melee ? `Knife kill  +${pts}` : `${def?.name ?? "Hollowed"}  +${pts}`,
      x: enemy.x,
      z: enemy.z,
    });
    if (enemy.classId === "bloom") this.explodeBloom(enemy);
  }

  private updateMelee(dt: number, cmd: PlayerCommand): void {
    this.meleeCd = Math.max(0, this.meleeCd - dt);
    if (!cmd.melee) {
      this.meleeLatch = false;
      return;
    }
    if (this.meleeLatch || this.meleeCd > 0) return;
    this.meleeLatch = true;
    this.meleeCd = 0.5;
    this.fx.push({ kind: "melee", x: this.player.x, z: this.player.z });
    this.sounds.push({ x: this.player.x, z: this.player.z, radius: 8, ttl: 0.6 });
    const reach = 2.4;
    const fx = -Math.sin(this.player.yaw);
    const fz = -Math.cos(this.player.yaw);
    let best: Enemy | null = null;
    let bestD = reach;
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dx = enemy.x - this.player.x;
      const dz = enemy.z - this.player.z;
      const d = Math.hypot(dx, dz);
      if (d > reach || d < 0.001) continue;
      const dot = (dx / d) * fx + (dz / d) * fz;
      if (dot < 0.35) continue;
      if (d < bestD) {
        bestD = d;
        best = enemy;
      }
    }
    if (best) this.damageEnemy(best, 150, false, true);
  }

  private explodeBloom(enemy: Enemy): void {
    this.fx.push({ kind: "explode", x: enemy.x, z: enemy.z });
    if (dist2(enemy.x, enemy.z, this.player.x, this.player.z) < 3.4) this.hurt(36, true);
    for (const other of this.enemies) {
      if (!other.alive || other.id === enemy.id) continue;
      if (dist2(enemy.x, enemy.z, other.x, other.z) < 3.2) this.damageEnemy(other, 70, false);
    }
  }

  hurt(amount: number, burst: boolean): void {
    if (this.phase === "gameover") return;
    const hit = absorbDamage(amount, this.player.armor, this.player.armorTier);
    this.player.armor = hit.armorLeft;
    this.player.health = Math.max(0, this.player.health - hit.healthDamage);
    this.player.hurtT = burst ? 0.45 : 0.25;
    if (hit.broke) {
      this.player.armorBrokenT = 1.4;
      this.say("Armor broken");
    }
    this.fx.push({ kind: "hurt" });
  }

  private updateInteract(cmd: PlayerCommand): void {
    if (!cmd.interact) {
      this.interactLatch = false;
      return;
    }
    if (this.interactLatch) return;
    this.interactLatch = true;
    if (this.tryTeleporter()) return;
    const hint = this.currentHint();
    if (!hint) {
      const gun = this.currentWeapon();
      if (gun && gun.mag < weaponStats(gun).mag && gun.reserve > 0) {
        this.player.reloadT = weaponStats(gun).reload;
        this.fx.push({ kind: "reload", weapon: gun.id });
      }
      return;
    }
    this.tryInteract(hint);
  }

  currentHint(): InteractHint | null {
    const p = this.player;
    let best: InteractHint | null = null;
    let bestD = 2.15;
    for (const door of DOORS) {
      const state = this.doors.find((d) => d.id === door.id);
      if (!state || state.open) continue;
      const c = doorCenter(door);
      const d = dist2(p.x, p.z, c.x, c.z);
      if (d < bestD) {
        bestD = d;
        const lock = state.locked ? "Sealed — solve the glyphs" : `${door.name}  ${door.cost}`;
        best = { kind: "door", id: door.id, label: lock };
      }
    }
    for (const bar of BARRICADES) {
      const state = this.barricades.find((b) => b.id === bar.id);
      if (!state || state.boards >= state.maxBoards) continue;
      if (!this.roomOpen(bar.roomId)) continue;
      const d = dist2(p.x, p.z, bar.x, bar.z);
      if (d < bestD) {
        bestD = d;
        best = { kind: "barricade", id: bar.id, label: `Repair boards  ${state.boards}/${state.maxBoards}` };
      }
    }
    for (const st of STATIONS) {
      if (st.kind === "reliquary" && st.id !== this.reliquaryId) continue;
      if (!this.roomOpen(st.roomId) && st.roomId !== SECRET_ROOM) continue;
      if (st.roomId === SECRET_ROOM && !this.chamberOpen) continue;
      const anchor = st.kind === "wallbuy" ? wallMountFor(st.roomId, st.x, st.z) : st;
      const d = dist2(p.x, p.z, anchor.x, anchor.z);
      if (d < bestD) {
        bestD = d;
        let label = st.label;
        if (st.kind === "forge") {
          const gun = this.currentWeapon();
          const tier = gun ? (gun.forgeTier ?? (gun.upgraded ? 1 : 0)) : 0;
          const stats = gun ? papStats(gun.id, tier) : null;
          label = !gun
            ? "Pack-a-Punch"
            : stats && stats.nextCost > 0
              ? `Pack-a-Punch ${stats.tier + 1}  ${stats.nextCost}`
              : `${stats?.displayName ?? "Weapon"} maxed`;
        } else if (st.kind === "armor") {
          label = nextArmorCost(this.player.armorTier, this.player.armor, this.player.armorMax).label;
        }
        best = { kind: st.kind, id: st.id, label };
      }
    }
    return best;
  }

  private roomOpen(roomId: string): boolean {
    if (roomId === START_ROOM) return true;
    if (roomId === SECRET_ROOM) return this.chamberOpen;
    return this.doors.some((d) => {
      if (!d.open) return false;
      const def = DOORS.find((x) => x.id === d.id);
      return def?.roomA === roomId || def?.roomB === roomId;
    });
  }

  tryInteract(hint: InteractHint): boolean {
    if (hint.kind === "door") return this.buyDoor(hint.id);
    if (hint.kind === "barricade") return true;
    const st = STATIONS.find((s) => s.id === hint.id);
    if (!st) return false;
    if (st.kind === "wallbuy" && st.weapon && st.cost) return this.buyWeapon(st.weapon, st.cost);
    if (st.kind === "perk" && st.perk && st.cost) return this.buyPerk(st.perk, st.cost);
    if (st.kind === "reliquary") return this.useReliquary();
    if (st.kind === "forge") return this.useForge();
    if (st.kind === "armor") return this.buyArmor();
    if (st.kind === "exo") return this.buyExo();
    if (st.kind === "power") return this.restorePower();
    if (st.kind === "glyph" && st.glyph) return this.touchGlyph(st.glyph);
    if (st.kind === "terminal") return this.useTerminal();
    if (st.kind === "log" && st.loreId) return this.readLog(st.loreId);
    if (st.kind === "chamber") return this.takeResonator();
    return false;
  }

  buyDoor(id: string): boolean {
    const state = this.doors.find((d) => d.id === id);
    const def = DOORS.find((d) => d.id === id);
    if (!state || !def || state.open) return false;
    if (state.locked) {
      this.say("The chamber seal holds.");
      this.fx.push({ kind: "deny" });
      return false;
    }
    if (this.player.points < state.cost) {
      this.say("Not enough salvage.");
      this.fx.push({ kind: "deny" });
      return false;
    }
    this.player.points -= state.cost;
    state.open = true;
    this.fx.push({ kind: "door", text: def.name });
    this.say(`${def.name} opened`);
    return true;
  }

  repair(id: string): boolean {
    const state = this.barricades.find((b) => b.id === id);
    if (!state || state.boards >= state.maxBoards) return false;
    state.boards += 1;
    this.player.points += 10;
    this.score += 10;
    this.player.repairs += 1;
    this.fx.push({ kind: "repair" });
    return true;
  }

  buyWeapon(id: WeaponId, cost: number): boolean {
    const owned = this.player.weapons.find((w) => w?.id === id);
    if (owned) {
      const refill = Math.round(cost / 2);
      if (this.player.points < refill) {
        this.say("Not enough salvage.");
        return false;
      }
      this.player.points -= refill;
      const def = WEAPONS[id];
      const mul = this.player.perks.includes("reserve") ? 1.5 : 1;
      owned.reserve = Math.round(def.reserve * mul);
      owned.mag = papStats(id, owned.forgeTier ?? (owned.upgraded ? 1 : 0)).mag;
      this.fx.push({ kind: "buy", text: `${def.name} restocked` });
      return true;
    }
    if (this.player.points < cost) {
      this.say("Not enough salvage.");
      this.fx.push({ kind: "deny" });
      return false;
    }
    this.player.points -= cost;
    this.giveWeapon(id);
    this.fx.push({ kind: "buy", text: WEAPONS[id].name });
    return true;
  }

  giveWeapon(id: WeaponId): void {
    const mul = this.player.perks.includes("reserve") ? 1.5 : 1;
    const inst = makeWeapon(id, mul);
    if (!this.player.weapons[0]) {
      this.player.weapons[0] = inst;
      this.player.slot = 0;
      return;
    }
    if (!this.player.weapons[1]) {
      this.player.weapons[1] = inst;
      this.player.slot = 1;
      return;
    }
    this.player.weapons[this.player.slot] = inst;
  }

  buyPerk(id: PerkId, cost: number): boolean {
    if (!this.power) {
      this.say("Perks need facility power.");
      this.fx.push({ kind: "deny" });
      return false;
    }
    if (this.player.perks.includes(id)) {
      this.say("Already latticed.");
      return false;
    }
    if (this.player.perks.length >= 4) {
      this.say("Lattice full (4).");
      this.fx.push({ kind: "deny" });
      return false;
    }
    if (this.player.points < cost) {
      this.say("Not enough salvage.");
      this.fx.push({ kind: "deny" });
      return false;
    }
    this.player.points -= cost;
    this.player.perks.push(id);
    if (id === "iron") {
      this.player.maxHealth = 150;
      this.player.health = Math.min(this.player.maxHealth, this.player.health + 50);
    }
    if (id === "reserve") {
      for (const w of this.player.weapons) {
        if (!w) continue;
        w.reserve = Math.round(w.reserve * 1.5);
      }
    }
    this.fx.push({ kind: "buy", text: PERKS[id]?.name ?? id });
    this.say(PERKS[id]?.name ?? id);
    return true;
  }

  useReliquary(): boolean {
    const cost = this.activePowerUps.fireSaleT > 0 ? 10 : 950;
    if (this.player.points < cost) { this.say(`Need ${cost} points for Mystery Box.`); this.fx.push({ kind: "deny" }); return false; }
    this.player.points -= cost;
    const roll = this.rng.pick(RELIQUARY_POOL);
    this.giveWeapon(roll);
    this.reliquaryUses += 1;
    if (this.reliquaryUses % 3 === 0) {
      const boxIds = ["reliquary-bay", ...RELIQUARY_IDS.filter((id) => id !== "reliquary-bay")];
      this.reliquaryId = boxIds[(boxIds.indexOf(this.reliquaryId) + 1) % boxIds.length] ?? "reliquary-bay";
      this.say("Mystery Box moved to another room!");
    } else {
      this.say(`Mystery Box: ${WEAPONS[roll].name}`);
    }
    this.fx.push({ kind: "mystery", text: WEAPONS[roll].name, weapon: roll });
    return true;
  }
  buyExo(): boolean {
    if (this.player.hasExo) { this.say("EXO Booster Pack already equipped."); return false; }
    if (this.player.points < 1500) { this.say("Need 1500 points for EXO Pack."); this.fx.push({ kind: "deny" }); return false; }
    this.player.points -= 1500;
    this.player.hasExo = true;
    this.player.doubleJumpUsed = false;
    this.fx.push({ kind: "buy", text: "EXO Booster Pack" });
    this.say("EXO Pack online — Double-jump & wall run active!");
    return true;
  }
  spawnPowerUp(x: number, z: number, kind: PowerUpKind): PowerUpDrop {
    const clamped = clampDropToPlayableRoom(x, z, PROPS);
    const drop: PowerUpDrop = { id: this.nextDropId++, kind, x: clamped.x, z: clamped.z, ttl: 30, maxTtl: 30 };
    this.drops.push(drop);
    return drop;
  }
  private tickPowerUps(dt: number): void {
    this.activePowerUps.doublePointsT = Math.max(0, this.activePowerUps.doublePointsT - dt);
    this.activePowerUps.instaKillT = Math.max(0, this.activePowerUps.instaKillT - dt);
    this.activePowerUps.fireSaleT = Math.max(0, this.activePowerUps.fireSaleT - dt);
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i]!;
      d.ttl -= dt;
      if (d.ttl <= 0) { this.drops.splice(i, 1); continue; }
      if (dist2(this.player.x, this.player.z, d.x, d.z) < 1.35) { this.drops.splice(i, 1); this.applyPowerUp(d.kind); }
    }
  }
  private applyPowerUp(kind: PowerUpKind): void {
    const meta = POWERUP_META[kind];
    this.say(meta.label);
    this.fx.push({ kind: "power", text: meta.label });
    if (kind === "double_points") this.activePowerUps.doublePointsT = 30;
    else if (kind === "insta_kill") this.activePowerUps.instaKillT = 30;
    else if (kind === "fire_sale") this.activePowerUps.fireSaleT = 30;
    else if (kind === "max_ammo") {
      for (const w of this.player.weapons) { if (!w) continue; const def = WEAPONS[w.id]; if (def) { w.mag = def.mag; w.reserve = def.reserve; } }
      this.player.grenades = 4;
    } else if (kind === "nuke") {
      for (const e of this.enemies) { if (e.alive) { e.alive = false; e.state = "dead"; e.hp = 0; } }
      this.player.points += 400; this.score += 400;
      this.fx.push({ kind: "explode", x: this.player.x, z: this.player.z });
    } else if (kind === "carpenter") {
      for (const b of this.barricades) b.boards = b.maxBoards;
      this.player.points += 200; this.score += 200;
    }
  }

  useForge(): boolean {
    if (!this.power) {
      this.say("The forge is cold.");
      return false;
    }
    const gun = this.currentWeapon();
    if (!gun) return false;
    const tier = gun.forgeTier ?? (gun.upgraded ? 1 : 0);
    if (tier >= 4) {
      this.say("Pack-a-Punch maxed.");
      return false;
    }
    const preview = papStats(gun.id, tier);
    const cost = preview.nextCost;
    if (this.player.points < cost) {
      this.say("Not enough salvage.");
      return false;
    }
    this.player.points -= cost;
    gun.forgeTier = tier + 1;
    gun.upgraded = true;
    const stats = weaponStats(gun);
    gun.mag = stats.mag;
    gun.reserve = Math.max(gun.reserve, papStats(gun.id, gun.forgeTier).reserve);
    this.fx.push({ kind: "buy", text: stats.def.name });
    this.say(`${stats.def.name} — ${papStats(gun.id, gun.forgeTier).camo}`);
    return true;
  }

  buyArmor(): boolean {
    const next = nextArmorCost(this.player.armorTier, this.player.armor, this.player.armorMax);
    if (next.kind === "max") {
      this.say("Armor already maxed.");
      return false;
    }
    if (this.player.points < next.cost) {
      this.say("Not enough salvage.");
      return false;
    }
    this.player.points -= next.cost;
    if (next.kind === "upgrade") {
      this.player.armorTier += 1;
      const def = armorTierDef(this.player.armorTier);
      this.player.armorMax = def.capacity;
      this.player.armor = def.capacity;
      this.say(`${def.name} online`);
    } else {
      this.player.armor = this.player.armorMax;
      this.say("Armor repaired");
    }
    this.fx.push({ kind: "buy", text: armorTierDef(this.player.armorTier).name });
    return true;
  }

  private updateGrenade(dt: number, cmd: PlayerCommand): void {
    this.grenadeCd = Math.max(0, this.grenadeCd - dt);
    if (!cmd.grenade || this.grenadeCd > 0) return;
    const count = this.player.grenades ?? 3;
    if (count <= 0) { this.say("No grenades remaining."); this.fx.push({ kind: "deny" }); return; }
    this.player.grenades = count - 1;
    this.grenadeCd = 0.95;
    const fx = -Math.sin(this.player.yaw);
    const fz = -Math.cos(this.player.yaw);
    const gx = this.player.x + fx * 4.6;
    const gz = this.player.z + fz * 4.6;
    this.fx.push({ kind: "explode", x: gx, z: gz });
    this.sounds.push({ x: gx, z: gz, radius: 24, ttl: 1.0 });
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      if (dist2(enemy.x, enemy.z, gx, gz) < 4.2) this.damageEnemy(enemy, 220, false);
    }
  }

  private updateBarricadeHold(dt: number, cmd: PlayerCommand): void {
    const events = this.barricadeSys.step(
      dt,
      {
        x: this.player.x,
        z: this.player.z,
        alive: this.player.health > 0,
        holdUse: cmd.holdUse || cmd.interact,
        fire: cmd.fire,
        reload: cmd.reload,
        swap: cmd.switchSlot !== 0,
        knife: cmd.melee,
        speedPerkMul: this.player.perks.includes("rapid") ? 1.35 : 1,
        isRoomOpen: (roomId: string) => this.roomOpen(roomId),
      },
      [],
    );
    for (const ev of events) {
      if (ev.kind !== "plank_nailed") continue;
      const state = this.barricades.find((b) => b.id === ev.windowId);
      if (state && state.boards < state.maxBoards) state.boards += 1;
      const award = ev.salvageAwarded ?? 10;
      this.player.points += award;
      this.score += award;
      this.player.repairs += 1;
      this.fx.push({ kind: "repair" });
    }
  }

  private updateTeleporters(dt: number): void {
    this.teleporters.update(dt);
    const rider = this.teleporters.getRoutes()[0];
    if (!rider) return;
    const pos = this.teleporters.getRiderPosition(rider.id);
    if (pos) {
      this.player.x = pos.x;
      this.player.z = pos.z;
    }
  }

  tryTeleporter(): boolean {
    const p = this.player;
    for (const route of this.teleporters.getRoutes()) {
      const pads = [route.padA, route.linkPad, route.padB, route.returnPad].filter(Boolean);
      for (const pad of pads) {
        if (!pad) continue;
        if (dist2(p.x, p.z, pad.pos.x, pad.pos.z) > pad.radius + 0.6) continue;
        const state = this.teleporters.getRouteState(route.id);
        if (route.requiresLink && pad === route.padA && state?.phase === "idle") {
          const res = this.teleporters.initiateLink(route.id, "local", this.power);
          this.say(res.ok ? "Teleporter link started" : `Teleporter: ${res.reason ?? "blocked"}`);
          return res.ok;
        }
        if (route.requiresLink && pad === route.linkPad) {
          const res = this.teleporters.completeLink(route.id, "local", this.power);
          this.say(res.ok ? "Teleporter linked" : `Teleporter: ${res.reason ?? "blocked"}`);
          return res.ok;
        }
        const fromEndpoint = pad === route.padB ? "B" : "A";
        const res = this.teleporters.activate({
          routeId: route.id,
          fromEndpoint,
          playerId: "local",
          playerSalvage: this.player.points,
          powerOn: this.power,
        });
        if (res.ok) {
          this.player.points = res.remainingSalvage;
          this.fx.push({ kind: "door", text: route.name });
          this.say(route.name);
        } else {
          this.say(`Teleporter: ${res.reason ?? "blocked"}`);
        }
        return res.ok;
      }
    }
    return false;
  }

  restorePower(): boolean {
    if (this.power) {
      this.say("Power already online.");
      return false;
    }
    this.power = true;
    this.fx.push({ kind: "power" });
    this.say("Facility power restored");
    return true;
  }

  touchGlyph(glyph: "spiral" | "eye" | "triangle"): boolean {
    if (!this.power) {
      this.say("The glyph is inert.");
      return false;
    }
    const expect = GLYPH_ORDER[this.glyphProgress];
    if (glyph !== expect) {
      this.glyphProgress = 0;
      this.say("The lattice rejects the order.");
      this.fx.push({ kind: "deny" });
      return false;
    }
    this.glyphProgress += 1;
    this.fx.push({ kind: "discover", text: `glyph ${glyph}` });
    if (this.glyphProgress >= GLYPH_ORDER.length) {
      this.chamberOpen = true;
      const secret = this.doors.find((d) => d.id === "d-secret");
      if (secret) {
        secret.locked = false;
        secret.open = true;
      }
      this.say("The Experimentation Chamber unseals");
    } else {
      this.say(`Glyph accepted  ${this.glyphProgress}/3`);
    }
    return true;
  }

  useTerminal(): boolean {
    if (!this.power) {
      this.say("Terminal offline.");
      return false;
    }
    this.say("Bus tones: Spiral, Eye, Triangle.");
    this.readLog("archives");
    return true;
  }

  readLog(id: string): boolean {
    if (!this.discovered.includes(id)) this.discovered.push(id);
    this.fx.push({ kind: "discover", text: id });
    this.say("Slate recovered");
    return true;
  }

  takeResonator(): boolean {
    if (!this.chamberOpen) return false;
    this.giveWeapon("resonator");
    this.readLog("chamber");
    this.say("Umbra Resonator online");
    return true;
  }

  private beginIntermission(): void {
    this.phase = "intermission";
    this.player.grenades = 3;
    this.round += 1;
    this.intermissionT = intermissionSeconds(this.round);
    this.spawnQueue = [];
    this.spawnedBoss = false;
    this.fx.push({ kind: "round", text: `Round ${this.round}` });
    this.say(`Round ${this.round}`);
  }

  private beginCombat(): void {
    this.phase = "combat";
    const plan = planRound(this.round);
    this.spawnQueue = [];
    for (let i = 0; i < plan.count; i++) {
      this.spawnQueue.push(pickClass(plan, this.rng, i > 0 ? true : this.spawnedBoss));
    }
    if (plan.boss) {
      this.spawnQueue[0] = "sovereign";
    }
    this.spawnCd = 0.25;
    if (MAP_ID === "umbra-9" && this.round >= 3 && this.round % 3 === 0) this.startEvent();
  }

  private startEvent(): void {
    const roll = this.rng.int(3);
    if (roll === 0) {
      this.event = "powerdip";
      this.eventT = 12;
      this.say("Power dip — emergency lighting");
    } else if (roll === 1) {
      this.event = "breach";
      this.eventT = 8;
      this.say("Containment breach");
      for (let i = 0; i < 4; i++) this.spawnQueue.push(this.round >= 6 ? "bloom" : "skitter");
    } else {
      this.event = "toxic";
      this.eventT = 14;
      this.toxic = { minX: 10, maxX: 16, minZ: -2.5, maxZ: 2.5 };
      this.say("Toxic vent — East Conduit");
    }
  }

  private updateRounds(dt: number): void {
    if (this.phase === "intermission") {
      this.intermissionT -= dt;
      if (this.intermissionT <= 0) this.beginCombat();
      return;
    }
    if (this.phase !== "combat") return;
    this.spawnCd -= dt;
    const alive = this.enemies.filter((e) => e.alive).length;
    if (this.spawnQueue.length > 0 && alive < this.maxAlive && this.spawnCd <= 0) {
      const cls = this.spawnQueue.shift();
      if (cls) this.spawnEnemy(cls);
      this.spawnCd = Math.max(0.35, 1.35 - Math.max(0, this.round - 1) * 0.08);
    }
    if (this.spawnQueue.length === 0 && alive === 0) {
      this.player.points += 100 + this.round * 10;
      this.score += 100 + this.round * 10;
      if (this.round > 0 && this.round % 5 === 0 && this.round % 10 !== 0) this.spawnPowerUp(this.player.x, this.player.z, "max_ammo");
      this.player.grenades = Math.min(4, (this.player.grenades ?? 3) + 2);
      this.beginIntermission();
    }
  }

  spawnEnemy(classId: ReturnType<typeof pickClass>): Enemy {
    const def = ENEMIES[classId];
    if (!BARRICADES.length) return undefined as unknown as Enemy;
    const openBars = BARRICADES.filter((b) => this.roomOpen(b.roomId));
    const bar = openBars.length ? this.rng.pick(openBars) : BARRICADES[0];
    if (!bar || !def) return undefined as unknown as Enemy;
    if (classId === "sovereign") this.spawnedBoss = true;
    const hp = Math.round(def.hp * healthScale(this.round) * (classId === "sovereign" ? 1 + this.round * 0.04 : 1));
    const enemy: Enemy = {
      id: this.nextEnemyId++,
      classId,
      x: bar.x + (bar.outsideX - bar.x) * 0.35,
      y: 0,
      z: bar.z + (bar.outsideZ - bar.z) * 0.35,
      yaw: Math.atan2(-(this.player.x - bar.x), -(this.player.z - bar.z)),
      hp,
      maxHp: hp,
      state: "approach",
      lastKnownX: this.player.x,
      lastKnownZ: this.player.z,
      searchT: 0,
      attackT: 0.4,
      staggerT: 0,
      barricadeId: bar.id,
      inside: false,
      flankSign: 0,
      path: [],
      pathI: 0,
      alive: true,
      spitCd: 0.6,
      stuckT: 0,
      lastX: bar.outsideX,
      lastZ: bar.outsideZ,
      attackAnim: 0,
      hitRegion: "body",
    };
    this.enemies.push(enemy);
    assignFlanks(this.enemies);
    return enemy;
  }

  private updateEnemies(dt: number): void {
    const solids = this.solids(true);
    const speedMul = speedScale(this.round) * (this.event === "powerdip" ? 1.18 : 1);
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const result = tickEnemy(enemy, {
        playerX: this.player.x,
        playerZ: this.player.z,
        playerAlive: this.player.health > 0,
        doors: this.doors,
        barricades: this.barricades,
        solids,
        sounds: this.sounds,
        enemies: this.enemies,
        speedMul,
        dt,
      });
      if (result.damageToPlayer > 0) this.hurt(result.damageToPlayer, false);
      for (const hit of result.boardHits) {
        const bar = this.barricades.find((b) => b.id === hit.id);
        if (bar) bar.boards = Math.max(0, bar.boards - hit.amount);
      }
      for (const spit of result.spit) {
        const dirx = spit.tx - spit.x;
        const dirz = spit.tz - spit.z;
        const len = Math.hypot(dirx, dirz) || 1;
        this.projectiles.push({
          id: this.nextProjId++,
          x: spit.x,
          y: 1.3,
          z: spit.z,
          vx: (dirx / len) * 9,
          vy: 1.2,
          vz: (dirz / len) * 9,
          ttl: 2.2,
          damage: spit.damage,
        });
        this.fx.push({ kind: "spit", x: spit.x, z: spit.z });
      }
    }
    this.enemies = this.enemies.filter((e) => e.alive || e.hp > -1);
    if (this.enemies.length > 40) this.enemies = this.enemies.filter((e) => e.alive);
  }

  private updateProjectiles(dt: number): void {
    for (const p of this.projectiles) {
      p.ttl -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 6 * dt;
      if (dist2(p.x, p.z, this.player.x, this.player.z) < 0.7 && Math.abs(p.y - 1.2) < 1.2) {
        this.hurt(p.damage, true);
        p.ttl = 0;
      }
      if (!hasLos(p.x, p.z, p.x + p.vx * 0.02, p.z + p.vz * 0.02, this.solids(true))) p.ttl = 0;
    }
    this.projectiles = this.projectiles.filter((p) => p.ttl > 0);
  }

  private updateEvents(dt: number): void {
    if (this.event === "none") return;
    this.eventT -= dt;
    if (this.eventT <= 0) {
      this.event = "none";
      this.toxic = null;
    }
  }

  private updatePerks(dt: number): void {
    if (this.player.perks.includes("pulse") && this.player.hurtT <= 0) {
      this.player.health = Math.min(this.player.maxHealth, this.player.health + 6 * dt);
    } else if (this.player.hurtT <= 0) {
      this.player.health = Math.min(this.player.maxHealth, this.player.health + 2.2 * dt);
    }
  }

  private say(text: string): void {
    this.message = text;
    this.messageT = 2.6;
  }

  private die(): void {
    this.phase = "gameover";
    this.player.health = 0;
    this.say("Containment failed");
  }

  forceRoundClearForTest(): void {
    this.spawnQueue = [];
    for (const e of this.enemies) e.alive = false;
  }
}

export function damageForShot(weapon: WeaponId, head: boolean, upgraded: boolean, overcharge: boolean): number {
  const def = WEAPONS[weapon];
  let dmg = def.damage * (upgraded ? 1.4 : 1) * (overcharge ? 1.25 : 1);
  if (head) dmg *= def.headMul;
  return dmg;
}
