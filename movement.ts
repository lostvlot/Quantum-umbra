import { slideMove } from "./collision";
import { EYE_HEIGHT, MAP_ID, PLAYER_R, PROPS, STATIC_WALLS, roomAt } from "./map";
import { circleHitsAabb } from "./math";
import type { Aabb, PlayerCommand, PlayerState } from "./types";

const GRAVITY = 22;
const JUMP = 7.4;
const WALK = 4.35;
const SPRINT = 6.85;
const ACCEL = 22;
const DECEL = 26;
const SLIDE_BOOST = 8.6;
const SLIDE_FRICTION = 7.2;
const SLIDE_TIME = 0.78;
const WALL_RUN_TIME = 1.15;
const VAULT_TIME = 0.38;

export interface MoveWorld {
  solids: Aabb[];
  walls: Aabb[];
  props: Aabb[];
}

function approach(current: number, target: number, rate: number, dt: number): number {
  const delta = target - current;
  const step = rate * dt;
  if (Math.abs(delta) <= step) return target;
  return current + Math.sign(delta) * step;
}

function nearestWall(x: number, z: number, walls: readonly Aabb[]): { nx: number; nz: number; dist: number } | null {
  let best: { nx: number; nz: number; dist: number } | null = null;
  for (const box of walls) {
    const cx = Math.max(box.minX, Math.min(x, box.maxX));
    const cz = Math.max(box.minZ, Math.min(z, box.maxZ));
    const dx = x - cx;
    const dz = z - cz;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.62) continue;
    const nx = dist > 0.001 ? dx / dist : 1;
    const nz = dist > 0.001 ? dz / dist : 0;
    if (!best || dist < best.dist) best = { nx, nz, dist };
  }
  return best;
}

function propAhead(x: number, z: number, dirX: number, dirZ: number, props: readonly Aabb[]): Aabb | null {
  const px = x + dirX * 0.62;
  const pz = z + dirZ * 0.62;
  for (const prop of props) {
    if (circleHitsAabb(px, pz, PLAYER_R * 0.85, prop) || circleHitsAabb(x, z, PLAYER_R, prop)) return prop;
  }
  return null;
}

function wallBlocks(x: number, z: number, dirX: number, dirZ: number, walls: readonly Aabb[]): boolean {
  const px = x + dirX * 0.7;
  const pz = z + dirZ * 0.7;
  return walls.some((wall) => circleHitsAabb(px, pz, PLAYER_R, wall));
}

export function stepPlayerMovement(
  player: PlayerState,
  cmd: PlayerCommand,
  dt: number,
  world: MoveWorld,
  jumpLatch: boolean,
  slideLatch: boolean,
): { jumpLatch: boolean; slideLatch: boolean } {
  const speedPerk = player.perks.includes("slipstream") ? 1.15 : 1;
  const adsMul = player.ads ? 0.62 : 1;
  const moving = Math.hypot(cmd.moveX, cmd.moveZ) > 0.18;
  const wantSprint = cmd.sprint && !player.ads && player.stamina > 0.05 && moving && !cmd.crouch;
  if (wantSprint) player.stamina = Math.max(0, player.stamina - dt * 0.32);
  else player.stamina = Math.min(1, player.stamina + dt * 0.24);
  player.sprintBlend = approach(player.sprintBlend, wantSprint ? 1 : 0, wantSprint ? 4.2 : 6.5, dt);

  const crouchMul = cmd.crouch && !player.sliding ? 0.55 : 1;
  const speed = (WALK + (SPRINT - WALK) * player.sprintBlend) * speedPerk * adsMul * crouchMul;
  const fx = -Math.sin(player.yaw);
  const fz = -Math.cos(player.yaw);
  const rx = Math.cos(player.yaw);
  const rz = -Math.sin(player.yaw);
  const wishX = (fx * cmd.moveZ + rx * cmd.moveX) * speed;
  const wishZ = (fz * cmd.moveZ + rz * cmd.moveX) * speed;

  const slidePressed = Boolean(cmd.slide) && !slideLatch;
  if (slidePressed && player.grounded && (player.sprintBlend > 0.45 || Math.hypot(player.vx, player.vz) > 4.2)) {
    const len = Math.hypot(player.vx, player.vz) || 1;
    const dirX = len > 0.2 ? player.vx / len : fx;
    const dirZ = len > 0.2 ? player.vz / len : fz;
    player.sliding = true;
    player.slideT = SLIDE_TIME;
    player.vx = dirX * SLIDE_BOOST * speedPerk;
    player.vz = dirZ * SLIDE_BOOST * speedPerk;
  }

  if (player.sliding) {
    player.slideT -= dt;
    const spd = Math.hypot(player.vx, player.vz);
    const next = Math.max(0, spd - SLIDE_FRICTION * dt);
    if (spd > 0.001) {
      player.vx *= next / spd;
      player.vz *= next / spd;
    }
    if (player.slideT <= 0 || next < 2.1 || cmd.jump) {
      player.sliding = false;
      player.slideT = 0;
    }
  } else if (player.vaultT <= 0) {
    const rate = moving ? ACCEL : DECEL;
    player.vx = approach(player.vx, wishX, rate, dt);
    player.vz = approach(player.vz, wishZ, rate, dt);
  }

  const lookX = Math.hypot(player.vx, player.vz) > 0.4 ? player.vx : fx;
  const lookZ = Math.hypot(player.vx, player.vz) > 0.4 ? player.vz : fz;
  const lookLen = Math.hypot(lookX, lookZ) || 1;
  const dirX = lookX / lookLen;
  const dirZ = lookZ / lookLen;

  if (player.vaultT > 0) {
    player.vaultT -= dt;
    player.y = EYE_HEIGHT + Math.sin((1 - Math.max(0, player.vaultT) / VAULT_TIME) * Math.PI) * 0.55;
    player.grounded = player.vaultT <= 0;
    if (player.vaultT <= 0) {
      player.y = EYE_HEIGHT;
      player.vy = 0;
      player.landT = 0.16;
    }
  } else {
    if (cmd.jump && player.grounded && !jumpLatch) {
      const prop = propAhead(player.x, player.z, dirX, dirZ, world.props);
      if (prop && !wallBlocks(player.x, player.z, dirX, dirZ, world.walls)) {
        player.vaultT = VAULT_TIME;
        player.grounded = false;
        player.vx = dirX * Math.max(5.2, Math.hypot(player.vx, player.vz));
        player.vz = dirZ * Math.max(5.2, Math.hypot(player.vx, player.vz));
        player.moveState = "vault";
      } else {
        player.vy = JUMP;
        player.grounded = false;
        player.doubleJumpUsed = false;
        player.moveState = "jump";
      }
    } else if (cmd.jump && !player.grounded && !jumpLatch && player.hasExo && !player.doubleJumpUsed) {
      player.vy = JUMP * 1.06;
      player.doubleJumpUsed = true;
      player.moveState = "jump";
    } else if (
      !player.grounded &&
      player.wallRunT <= 0 &&
      wantSprint &&
      Math.hypot(player.vx, player.vz) > 4.4
    ) {
      const wall = nearestWall(player.x, player.z, world.walls);
      if (wall) {
        const tangent = Math.abs(player.vx * -wall.nz + player.vz * wall.nx);
        const into = player.vx * -wall.nx + player.vz * -wall.nz;
        if (tangent > 2.4 && into > -1.2) {
          player.wallRunT = WALL_RUN_TIME;
          player.vy = Math.max(player.vy, 0.4);
        }
      }
    }

    if (player.wallRunT > 0) {
      player.wallRunT -= dt;
      const wall = nearestWall(player.x, player.z, world.walls);
      if (!wall || player.wallRunT <= 0 || cmd.jump) {
        if (cmd.jump && !jumpLatch && wall) {
          player.vy = JUMP * 0.92;
          player.vx += wall.nx * 3.4;
          player.vz += wall.nz * 3.4;
        }
        player.wallRunT = 0;
      } else {
        player.vy = Math.max(player.vy - GRAVITY * 0.28 * dt, -1.4);
        player.x += wall.nx * Math.max(0, 0.42 - wall.dist);
        player.z += wall.nz * Math.max(0, 0.42 - wall.dist);
      }
    } else {
      player.vy -= GRAVITY * (MAP_ID === "moon" ? 0.58 : 1) * dt;
    }

    player.y += player.vy * dt;
    const curRoom = roomAt(player.x, player.z);
    const maxCeil = curRoom ? curRoom.height - 0.42 : 4.18;
    if (player.y > maxCeil) { player.y = maxCeil; if (player.vy > 0) player.vy = 0; }
    // Parkour prop-top support surface: stand smoothly on top of low/medium crates (1.08m height)
    let supportY = 0;
    const feetY = player.y - EYE_HEIGHT;
    for (const prop of world.props) {
      if (player.x > prop.minX - 0.18 && player.x < prop.maxX + 0.18 && player.z > prop.minZ - 0.18 && player.z < prop.maxZ + 0.18) {
        if (feetY >= 0.62 && player.vy <= 0.5) supportY = Math.max(supportY, 1.08);
      }
    }
    const baseFloor = player.sliding ? EYE_HEIGHT - 0.48 : EYE_HEIGHT;
    const floor = baseFloor + supportY;
    if (player.y <= floor) {
      if (!player.grounded && player.vy < -4) player.landT = 0.18;
      player.y = floor;
      player.vy = 0;
      player.grounded = true;
      player.doubleJumpUsed = false;
      player.wallRunT = 0;
    } else if (player.sliding && player.y < EYE_HEIGHT) {
      player.y = Math.max(player.y, floor);
    }
  }

  const onCrate = player.y - EYE_HEIGHT >= 0.72;
  const activeSolids = onCrate ? world.walls : world.solids;
  const moved = slideMove(player.x, player.z, player.vx * dt, player.vz * dt, PLAYER_R, activeSolids);
  const blocked = Math.hypot(moved.x - player.x, moved.z - player.z) < Math.hypot(player.vx * dt, player.vz * dt) * 0.25;
  player.x = moved.x;
  player.z = moved.z;
  if (blocked && player.sliding) {
    player.sliding = false;
    player.slideT = 0;
  }

  player.landT = Math.max(0, player.landT - dt);
  if (player.vaultT > 0) player.moveState = "vault";
  else if (player.wallRunT > 0) player.moveState = "wallrun";
  else if (player.sliding) player.moveState = "slide";
  else if (!player.grounded) player.moveState = "jump";
  else if (player.landT > 0) player.moveState = "land";
  else if (player.sprintBlend > 0.55) player.moveState = "sprint";
  else if (moving) player.moveState = "walk";
  else player.moveState = "idle";

  return { jumpLatch: cmd.jump, slideLatch: Boolean(cmd.slide) };
}

export function defaultMoveWorld(solids: Aabb[]): MoveWorld {
  return { solids, walls: STATIC_WALLS, props: PROPS };
}
