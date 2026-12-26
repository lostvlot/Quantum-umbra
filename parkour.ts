// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — parkour movement scaffolding (AAA swarm, agent 09).
 *
 * Pure, deterministic, renderer-agnostic. No Three.js, no DOM, no timers, no randomness.
 * Units: meters, seconds. Y is up. The player's "feet" are y = 0 on the floor.
 * Quantum Umbra stores the camera/eye height in PlayerState.y, so convert with
 *   feetY = player.y - EYE_HEIGHT   and   player.y = feetY + eyeHeight.
 *
 * The caller owns horizontal collision (Quantum Umbra's slideMove) and calls
 * ParkourController.resolveHorizontal after it. This module owns vertical motion,
 * parkour state, and never lets the player end a step inside a solid.
 */

export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Axis-aligned box in world space. minY/maxY default to floor..ceiling when omitted (Quantum Umbra walls are full height). */
export interface SolidBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY?: number;
  maxY?: number;
}

export interface WallContact {
  /** Unit horizontal normal pointing from the wall toward the player. */
  nx: number;
  nz: number;
  /** Horizontal gap between the player's capsule surface and the wall face (0 = touching). */
  dist: number;
  /** Closest point on the wall face. */
  px: number;
  pz: number;
  /** Stable identifier of the wall. Two faces of the same box get different ids via face suffix. */
  id: string;
  topY: number;
  bottomY: number;
}

export interface ObstacleHit {
  /** Height of the obstacle top above the floor under the player. */
  height: number;
  topY: number;
  /** Distance from the front face to the back face along the query direction. */
  depth: number;
  /** Distance from the player's capsule surface to the front face. */
  dist: number;
  id: string;
  nx: number;
  nz: number;
}

export interface ResolveResult {
  x: number;
  z: number;
  hitX: boolean;
  hitZ: boolean;
}

/** World query interface the host implements (adapter for Quantum Umbra is createAabbWallProbe). */
export interface WallProbe {
  /** Nearest vertical face whose surface is within maxDist of the capsule surface, overlapping the body vertically. */
  nearestWall(x: number, feetY: number, z: number, radius: number, maxDist: number, bodyHeight: number): WallContact | null;
  /** Nearest solid ahead along (dirX, dirZ) within maxDist of the capsule surface. */
  obstacleAhead(
    x: number,
    feetY: number,
    z: number,
    dirX: number,
    dirZ: number,
    radius: number,
    maxDist: number,
    bodyHeight: number,
  ): ObstacleHit | null;
  /** True if the capsule (radius, from feetY to feetY+height) intersects any solid. */
  overlaps(x: number, feetY: number, z: number, radius: number, height: number): boolean;
  /** Push the capsule out of solids and slide along them. Must return a non-overlapping position. */
  resolveHorizontal(x: number, z: number, feetY: number, radius: number, height: number): ResolveResult;
  floorAt(x: number, z: number): number;
  /** Lowest ceiling above feetY at (x, z); Infinity if none. */
  ceilingAt(x: number, feetY: number, z: number): number;
}

export interface ParkourInput {
  /** Strafe axis, -1..1 (right positive). Same meaning as PlayerCommand.moveX. */
  moveX: number;
  /** Forward axis, -1..1 (forward positive). Same meaning as PlayerCommand.moveZ. */
  moveZ: number;
  yaw: number;
  jump: boolean;
  sprint: boolean;
  crouch: boolean;
}

export type ParkourEventKind =
  | "jump"
  | "land"
  | "wallKick"
  | "wallKickDenied"
  | "wallRunStart"
  | "wallRunEnd"
  | "slideStart"
  | "slideEnd"
  | "slideHop"
  | "vaultStart"
  | "vaultEnd"
  | "ceilingHit";

export interface ParkourEvent {
  kind: ParkourEventKind;
  /** Impact speed for landings, otherwise 0. */
  value: number;
}

export interface ParkourState {
  x: number;
  /** Feet height. */
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  crouching: boolean;
  sliding: boolean;
  slideT: number;
  slideCd: number;
  slideDirX: number;
  slideDirZ: number;
  slideHopWindowT: number;
  wallRunning: boolean;
  wallRunT: number;
  wallRunCd: number;
  wallRunSide: -1 | 0 | 1;
  wallRunLockT: number;
  wallRunWallId: string | null;
  wallRunLockWallId: string | null;
  timeSinceGrounded: number;
  timeSinceWall: number;
  lastWall: WallContact | null;
  jumpBufferT: number;
  prevJump: boolean;
  prevCrouch: boolean;
  /** Kicks performed off the same wall since last ground/other-wall contact. */
  sameWallKicks: number;
  lastKickWallId: string | null;
  lastKickNx: number;
  lastKickNz: number;
  airKicks: number;
  kickLockT: number;
  vaulting: boolean;
  vaultT: number;
  vaultDur: number;
  vaultFrom: Vec3;
  vaultTo: Vec3;
  vaultApex: number;
  vaultMantle: boolean;
  vaultCd: number;
  stamina: number;
  staminaRegenDelay: number;
  /** Radians. Positive rolls the camera clockwise (lean right). */
  cameraRollTarget: number;
  /** Meters added to standing eye height (negative while sliding/crouching). */
  eyeOffsetTarget: number;
  /** Degrees added to base FOV. */
  fovKickTarget: number;
  landingDip: number;
  lastImpact: number;
  events: ParkourEvent[];
}

export interface ParkourTuning {
  gravity: number;
  jumpSpeed: number;
  walkSpeed: number;
  sprintMul: number;
  crouchSpeedMul: number;
  groundAccel: number;
  airAccel: number;
  playerRadius: number;
  standHeight: number;
  crouchHeight: number;
  eyeHeight: number;

  coyoteTime: number;
  jumpBuffer: number;

  wallProbeDist: number;
  wallKickSpeed: number;
  wallKickPreserve: number;
  wallKickUp: number;
  wallKickForwardMin: number;
  wallKickMaxSameWall: number;
  wallKickSameWallUpScale: number;
  wallKickMaxAirChain: number;
  wallKickAirChainDecay: number;
  wallKickMinAirChainScale: number;
  wallKickCooldown: number;
  wallKickStamina: number;
  wallKickCameraRollDeg: number;

  wallRunEnabled: boolean;
  wallRunMinSpeed: number;
  wallRunMaxDuration: number;
  wallRunGravityScale: number;
  wallRunMaxFall: number;
  wallRunSpeedBoost: number;
  wallRunMaxSpeed: number;
  wallRunStickAccel: number;
  wallRunMinRise: number;
  wallRunCooldown: number;
  wallRunStaminaPerSec: number;
  wallRunJumpOut: number;
  wallRunCameraRollDeg: number;

  slideMinSpeed: number;
  slideBoostSpeed: number;
  slideDuration: number;
  slideFriction: number;
  slideEndSpeed: number;
  slideCooldown: number;
  slideStamina: number;
  slideCameraDrop: number;
  slideFovKickDeg: number;
  slideHopWindow: number;
  slideHopMomentumKeep: number;
  slideHopUp: number;

  vaultEnabled: boolean;
  vaultMaxHeight: number;
  vaultMinHeight: number;
  vaultProbeDist: number;
  vaultDuration: number;
  vaultMantleDuration: number;
  mantleMaxDepth: number;
  vaultCooldown: number;
  vaultStamina: number;

  staminaMax: number;
  staminaRegenPerSec: number;
  staminaRegenDelay: number;

  maxFallSpeed: number;
  fovKickSpeedDecay: number;
}

/** Tuned against Quantum Umbra's current sim: GRAVITY 22, JUMP 7.2, walk 4.15, sprint x1.38, PLAYER_R 0.36, EYE_HEIGHT 1.62. */
export const PARKOUR_TUNING: ParkourTuning = {
  gravity: 22,
  jumpSpeed: 7.2,
  walkSpeed: 4.15,
  sprintMul: 1.38,
  crouchSpeedMul: 0.55,
  groundAccel: 40,
  airAccel: 14,
  playerRadius: 0.36,
  standHeight: 1.8,
  crouchHeight: 1.05,
  eyeHeight: 1.62,

  coyoteTime: 0.14,
  jumpBuffer: 0.12,

  wallProbeDist: 0.75,
  wallKickSpeed: 6.2,
  wallKickPreserve: 0.85,
  wallKickUp: 6.6,
  wallKickForwardMin: 1.2,
  wallKickMaxSameWall: 1,
  wallKickSameWallUpScale: 0.45,
  wallKickMaxAirChain: 6,
  wallKickAirChainDecay: 0.08,
  wallKickMinAirChainScale: 0.6,
  wallKickCooldown: 0.18,
  wallKickStamina: 0.12,
  wallKickCameraRollDeg: 10,

  wallRunEnabled: true,
  wallRunMinSpeed: 4.6,
  wallRunMaxDuration: 1.25,
  wallRunGravityScale: 0.28,
  wallRunMaxFall: 1.6,
  wallRunSpeedBoost: 1.12,
  wallRunMaxSpeed: 8.2,
  wallRunStickAccel: 6,
  wallRunMinRise: 0.2,
  wallRunCooldown: 0.35,
  wallRunStaminaPerSec: 0.2,
  wallRunJumpOut: 5.4,
  wallRunCameraRollDeg: 12,

  slideMinSpeed: 4.2,
  slideBoostSpeed: 8.4,
  slideDuration: 0.85,
  slideFriction: 3.2,
  slideEndSpeed: 3.0,
  slideCooldown: 0.7,
  slideStamina: 0.18,
  slideCameraDrop: 0.55,
  slideFovKickDeg: 6,
  slideHopWindow: 0.12,
  slideHopMomentumKeep: 0.95,
  slideHopUp: 7.2,

  vaultEnabled: true,
  vaultMaxHeight: 1.15,
  vaultMinHeight: 0.35,
  vaultProbeDist: 0.7,
  vaultDuration: 0.42,
  vaultMantleDuration: 0.5,
  mantleMaxDepth: 0.9,
  vaultCooldown: 0.25,
  vaultStamina: 0.08,

  staminaMax: 1,
  staminaRegenPerSec: 0.22,
  staminaRegenDelay: 0.6,

  maxFallSpeed: 30,
  fovKickSpeedDecay: 18,
};

const EPS = 1e-6;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function len2(x: number, z: number): number {
  return Math.sqrt(x * x + z * z);
}

/** Forward vector for a yaw, matching sim.ts: (-sin yaw, -cos yaw). */
export function forwardFromYaw(yaw: number): Vec2 {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

/** Right vector for a yaw, matching sim.ts: (cos yaw, -sin yaw). */
export function rightFromYaw(yaw: number): Vec2 {
  return { x: Math.cos(yaw), z: -Math.sin(yaw) };
}

export function createParkourState(x = 0, y = 0, z = 0): ParkourState {
  return {
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    grounded: true,
    crouching: false,
    sliding: false,
    slideT: 0,
    slideCd: 0,
    slideDirX: 0,
    slideDirZ: -1,
    slideHopWindowT: 0,
    wallRunning: false,
    wallRunT: 0,
    wallRunCd: 0,
    wallRunSide: 0,
    wallRunLockT: 0,
    wallRunWallId: null,
    wallRunLockWallId: null,
    timeSinceGrounded: 0,
    timeSinceWall: Infinity,
    lastWall: null,
    jumpBufferT: 0,
    prevJump: false,
    prevCrouch: false,
    sameWallKicks: 0,
    lastKickWallId: null,
    lastKickNx: 0,
    lastKickNz: 0,
    airKicks: 0,
    kickLockT: 0,
    vaulting: false,
    vaultT: 0,
    vaultDur: 0,
    vaultFrom: { x: 0, y: 0, z: 0 },
    vaultTo: { x: 0, y: 0, z: 0 },
    vaultApex: 0,
    vaultMantle: false,
    vaultCd: 0,
    stamina: 1,
    staminaRegenDelay: 0,
    cameraRollTarget: 0,
    eyeOffsetTarget: 0,
    fovKickTarget: 0,
    landingDip: 0,
    lastImpact: 0,
    events: [],
  };
}

export function bodyHeight(s: ParkourState, t: ParkourTuning = PARKOUR_TUNING): number {
  return s.crouching || s.sliding ? t.crouchHeight : t.standHeight;
}

export class ParkourController {
  readonly tuning: ParkourTuning;
  wallRunEnabled: boolean;

  readonly probe: WallProbe;

  constructor(probe: WallProbe, tuning: Partial<ParkourTuning> = {}) {
    this.probe = probe;
    this.tuning = { ...PARKOUR_TUNING, ...tuning };
    this.wallRunEnabled = this.tuning.wallRunEnabled;
  }

  /** Advance one fixed step. dt is clamped to (0, 0.05] like GameSim.tick. Mutates and returns state. */
  step(s: ParkourState, input: ParkourInput, dt: number): ParkourState {
    const t = this.tuning;
    dt = clamp(dt, 1 / 1000, 0.05);
    s.events = [];

    const jumpPressed = input.jump && !s.prevJump;
    const crouchPressed = input.crouch && !s.prevCrouch;
    s.prevJump = input.jump;
    s.prevCrouch = input.crouch;

    this.tickTimers(s, dt);
    if (jumpPressed) s.jumpBufferT = t.jumpBuffer;

    const f = forwardFromYaw(input.yaw);
    const r = rightFromYaw(input.yaw);
    let wishX = f.x * input.moveZ + r.x * input.moveX;
    let wishZ = f.z * input.moveZ + r.z * input.moveX;
    const wishLen = len2(wishX, wishZ);
    const wishMag = clamp(wishLen, 0, 1);
    if (wishLen > EPS) {
      wishX /= wishLen;
      wishZ /= wishLen;
    } else {
      wishX = 0;
      wishZ = 0;
    }

    if (s.vaulting) {
      this.stepVault(s, dt);
      this.updateCamera(s, dt, input);
      return s;
    }

    const h = bodyHeight(s, t);
    const wall = this.probe.nearestWall(s.x, s.y, s.z, t.playerRadius, t.wallProbeDist, h);
    if (wall) {
      s.lastWall = wall;
      s.timeSinceWall = 0;
      // Touching a different wall, or a clearly different face, refreshes the single-wall kick budget.
      if (s.lastKickWallId !== null && wall.id !== s.lastKickWallId) {
        s.sameWallKicks = 0;
      } else if (s.lastKickWallId !== null && wall.nx * s.lastKickNx + wall.nz * s.lastKickNz < 0.9) {
        s.sameWallKicks = 0;
      }
    }

    // Crouch / slide
    if (crouchPressed || (input.crouch && !s.crouching && !s.sliding)) {
      this.tryStartSlide(s, input, wishX, wishZ);
      if (!s.sliding) s.crouching = true;
    }
    if (!input.crouch && s.crouching && !s.sliding) {
      if (!this.probe.overlaps(s.x, s.y, s.z, t.playerRadius, t.standHeight)) s.crouching = false;
    }
    if (s.sliding && !input.crouch && s.slideT > 0.25) {
      // Releasing crouch ends the slide early once past the burst.
      this.endSlide(s);
    }

    // Jump consumption priority: vault > wall kick > slide hop > ground/coyote jump.
    if (s.jumpBufferT > 0) this.tryConsumeJump(s, input, f, wishX, wishZ, wishMag);
    if (s.vaulting) {
      // Vault started this step: its scripted arc owns the motion from here.
      this.updateCamera(s, dt, input);
      return s;
    }

    // Horizontal motion
    if (s.sliding) this.stepSlide(s, dt);
    else if (s.wallRunning) this.stepWallRunHorizontal(s, dt, wishX, wishZ, wishMag);
    else this.stepLocomotion(s, dt, input, wishX, wishZ, wishMag);

    // Vertical motion
    if (s.wallRunning) this.stepWallRunVertical(s, dt);
    else {
      s.vy -= t.gravity * dt;
      if (s.vy < -t.maxFallSpeed) s.vy = -t.maxFallSpeed;
    }

    this.integrate(s, dt);
    this.tryStartWallRun(s, input, wishX, wishZ, wishMag);
    if (s.wallRunning) this.checkWallRunEnd(s, input, dt);
    this.updateStamina(s, input, dt);
    this.updateCamera(s, dt, input);
    return s;
  }

  private tickTimers(s: ParkourState, dt: number): void {
    s.slideCd = Math.max(0, s.slideCd - dt);
    s.wallRunCd = Math.max(0, s.wallRunCd - dt);
    s.vaultCd = Math.max(0, s.vaultCd - dt);
    s.kickLockT = Math.max(0, s.kickLockT - dt);
    s.wallRunLockT = Math.max(0, s.wallRunLockT - dt);
    s.slideHopWindowT = Math.max(0, s.slideHopWindowT - dt);
    s.jumpBufferT = Math.max(0, s.jumpBufferT - dt);
    if (!s.grounded) s.timeSinceGrounded += dt;
    if (Number.isFinite(s.timeSinceWall)) s.timeSinceWall += dt;
  }

  private tryStartSlide(s: ParkourState, input: ParkourInput, wishX: number, wishZ: number): void {
    const t = this.tuning;
    if (!s.grounded || s.sliding || s.slideCd > 0) return;
    const speed = len2(s.vx, s.vz);
    if (!input.sprint || speed < t.slideMinSpeed || s.stamina < t.slideStamina) return;
    const dx = speed > EPS ? s.vx / speed : wishX;
    const dz = speed > EPS ? s.vz / speed : wishZ;
    s.sliding = true;
    s.crouching = true;
    s.slideT = 0;
    s.slideDirX = dx;
    s.slideDirZ = dz;
    const boost = Math.max(speed, t.slideBoostSpeed);
    s.vx = dx * boost;
    s.vz = dz * boost;
    this.spendStamina(s, t.slideStamina);
    s.events.push({ kind: "slideStart", value: boost });
  }

  private endSlide(s: ParkourState): void {
    if (!s.sliding) return;
    s.sliding = false;
    s.slideCd = this.tuning.slideCooldown;
    s.slideHopWindowT = this.tuning.slideHopWindow;
    s.events.push({ kind: "slideEnd", value: 0 });
  }

  private stepSlide(s: ParkourState, dt: number): void {
    const t = this.tuning;
    s.slideT += dt;
    let speed = len2(s.vx, s.vz);
    speed = Math.max(0, speed - t.slideFriction * dt);
    // Keep the slide direction but allow the host collision to have redirected velocity along walls.
    const cur = len2(s.vx, s.vz);
    if (cur > EPS) {
      s.slideDirX = s.vx / cur;
      s.slideDirZ = s.vz / cur;
    }
    s.vx = s.slideDirX * speed;
    s.vz = s.slideDirZ * speed;
    if (s.slideT >= t.slideDuration || speed < t.slideEndSpeed || !s.grounded) this.endSlide(s);
  }

  private tryConsumeJump(s: ParkourState, input: ParkourInput, f: Vec2, wishX: number, wishZ: number, wishMag: number): void {
    const t = this.tuning;

    // Vault / mantle: grounded, pressing forward, low obstacle ahead.
    if (t.vaultEnabled && s.grounded && !s.vaulting && s.vaultCd <= 0 && input.moveZ > 0.3) {
      if (this.tryStartVault(s, f)) {
        s.jumpBufferT = 0;
        return;
      }
    }

    const airborne = !s.grounded;
    const wallCoyote = s.lastWall !== null && s.timeSinceWall <= t.coyoteTime;

    // Wall kick
    if (airborne && wallCoyote && s.lastWall && s.kickLockT <= 0) {
      const w = s.lastWall;
      if (s.stamina >= t.wallKickStamina) {
        this.wallKick(s, w, f, wishX, wishZ, wishMag);
        s.jumpBufferT = 0;
        return;
      }
    }

    // Ground jump / coyote jump / slide hop
    const groundCoyote = s.grounded || s.timeSinceGrounded <= t.coyoteTime;
    if (groundCoyote) {
      const hop = s.sliding || s.slideHopWindowT > 0;
      if (s.sliding) {
        s.sliding = false;
        s.slideCd = t.slideCooldown;
        s.crouching = false;
      }
      if (hop) {
        s.vx *= t.slideHopMomentumKeep;
        s.vz *= t.slideHopMomentumKeep;
        s.vy = t.slideHopUp;
        s.events.push({ kind: "slideHop", value: len2(s.vx, s.vz) });
      } else {
        s.vy = t.jumpSpeed;
        s.events.push({ kind: "jump", value: 0 });
      }
      s.crouching = false;
      s.grounded = false;
      s.timeSinceGrounded = t.coyoteTime + 1; // consume coyote so it cannot double jump
      s.jumpBufferT = 0;
    }
  }

  private wallKick(s: ParkourState, w: WallContact, f: Vec2, wishX: number, wishZ: number, wishMag: number): void {
    const t = this.tuning;
    const sameWall = s.lastKickWallId === w.id && w.nx * s.lastKickNx + w.nz * s.lastKickNz >= 0.9;
    let upScale = 1;
    if (sameWall) {
      s.sameWallKicks += 1;
      if (s.sameWallKicks > t.wallKickMaxSameWall) upScale = t.wallKickSameWallUpScale;
    } else {
      s.sameWallKicks = 1;
    }
    s.airKicks += 1;
    const chainScale = Math.max(t.wallKickMinAirChainScale, 1 - t.wallKickAirChainDecay * Math.max(0, s.airKicks - 2));
    if (s.airKicks > t.wallKickMaxAirChain) upScale = 0;

    // Preserve the tangential part of current momentum.
    const vn = s.vx * w.nx + s.vz * w.nz;
    let tx = s.vx - vn * w.nx;
    let tz = s.vz - vn * w.nz;
    // Add a forward push along the wall if the player is steering forward.
    let fx = wishMag > 0.1 ? wishX : f.x;
    let fz = wishMag > 0.1 ? wishZ : f.z;
    const fn = fx * w.nx + fz * w.nz;
    fx -= fn * w.nx;
    fz -= fn * w.nz;
    const fl = len2(fx, fz);
    if (fl > EPS) {
      fx /= fl;
      fz /= fl;
      const along = tx * fx + tz * fz;
      if (along < t.wallKickForwardMin) {
        tx += fx * (t.wallKickForwardMin - along);
        tz += fz * (t.wallKickForwardMin - along);
      }
    }

    if (s.wallRunning) this.stopWallRun(s);

    s.vx = w.nx * t.wallKickSpeed + tx * t.wallKickPreserve;
    s.vz = w.nz * t.wallKickSpeed + tz * t.wallKickPreserve;
    s.vy = t.wallKickUp * upScale * chainScale;
    s.lastKickWallId = w.id;
    s.lastKickNx = w.nx;
    s.lastKickNz = w.nz;
    s.kickLockT = t.wallKickCooldown;
    s.timeSinceWall = Infinity;
    s.lastWall = null;
    this.spendStamina(s, t.wallKickStamina);
    s.events.push({ kind: upScale < 1 ? "wallKickDenied" : "wallKick", value: upScale });
  }

  private stepLocomotion(s: ParkourState, dt: number, input: ParkourInput, wishX: number, wishZ: number, wishMag: number): void {
    const t = this.tuning;
    let target = t.walkSpeed;
    if (s.crouching) target *= t.crouchSpeedMul;
    else if (input.sprint && s.stamina > 0.05 && input.moveZ > 0.2) target *= t.sprintMul;
    const tx = wishX * target * wishMag;
    const tz = wishZ * target * wishMag;
    const accel = (s.grounded ? t.groundAccel : t.airAccel) * dt;
    const dx = tx - s.vx;
    const dz = tz - s.vz;
    const dl = len2(dx, dz);
    if (s.grounded) {
      if (dl <= accel) {
        s.vx = tx;
        s.vz = tz;
      } else {
        s.vx += (dx / dl) * accel;
        s.vz += (dz / dl) * accel;
      }
    } else {
      // Air control: accelerate toward wish without reducing speed gained from kicks/hops.
      const speed = len2(s.vx, s.vz);
      s.vx += wishX * wishMag * accel;
      s.vz += wishZ * wishMag * accel;
      const ns = len2(s.vx, s.vz);
      const cap = Math.max(speed, target);
      if (ns > cap && ns > EPS) {
        s.vx *= cap / ns;
        s.vz *= cap / ns;
      }
    }
  }

  private tryStartWallRun(s: ParkourState, input: ParkourInput, wishX: number, wishZ: number, wishMag: number): void {
    const t = this.tuning;
    if (!this.wallRunEnabled || s.wallRunning || s.grounded || s.wallRunCd > 0) return;
    if (!input.sprint || s.stamina <= 0.05) return;
    if (s.vy > 6.5) return;
    const wall = this.probe.nearestWall(s.x, s.y, s.z, t.playerRadius, t.wallProbeDist * 0.6, bodyHeight(s, t));
    if (!wall) return;
    if (s.wallRunLockT > 0 && s.wallRunLockWallId === wall.id) return;
    const speed = len2(s.vx, s.vz);
    if (speed < t.wallRunMinSpeed) return;
    // Must move mostly along the wall, not into it head-on, and be above the floor a little.
    const dirX = s.vx / speed;
    const dirZ = s.vz / speed;
    const into = -(dirX * wall.nx + dirZ * wall.nz);
    if (into > 0.75) return;
    if (wishMag > 0.1 && -(wishX * wall.nx + wishZ * wall.nz) > 0.85) return;
    if (s.y - this.probe.floorAt(s.x, s.z) < t.wallRunMinRise) return;
    s.wallRunning = true;
    s.wallRunT = 0;
    s.wallRunWallId = wall.id;
    // Side: wall on the right => right vector points toward the wall (opposite normal).
    const r = rightFromYaw(input.yaw);
    s.wallRunSide = r.x * wall.nx + r.z * wall.nz < 0 ? 1 : -1;
    const boosted = Math.min(t.wallRunMaxSpeed, Math.max(speed, speed * t.wallRunSpeedBoost));
    // Project velocity onto wall tangent in the direction of travel.
    let tx = dirX + into * wall.nx;
    let tz = dirZ + into * wall.nz;
    const tl = len2(tx, tz);
    if (tl > EPS) {
      tx /= tl;
      tz /= tl;
      s.vx = tx * boosted;
      s.vz = tz * boosted;
    }
    if (s.vy < 0) s.vy *= 0.5;
    s.events.push({ kind: "wallRunStart", value: boosted });
  }

  private stepWallRunHorizontal(s: ParkourState, dt: number, wishX: number, wishZ: number, wishMag: number): void {
    const t = this.tuning;
    const w = this.probe.nearestWall(s.x, s.y, s.z, t.playerRadius, t.wallProbeDist, bodyHeight(s, t));
    if (!w) return;
    // Keep velocity tangent to the wall and gently stick to it.
    const vn = s.vx * w.nx + s.vz * w.nz;
    s.vx -= vn * w.nx;
    s.vz -= vn * w.nz;
    const gap = Math.max(0, w.dist - 0.04);
    s.vx -= w.nx * Math.min(t.wallRunStickAccel * dt, gap / Math.max(dt, EPS)) * 0.5;
    s.vz -= w.nz * Math.min(t.wallRunStickAccel * dt, gap / Math.max(dt, EPS)) * 0.5;
    if (wishMag > 0.1) {
      const wn = wishX * w.nx + wishZ * w.nz;
      let tx = wishX - wn * w.nx;
      let tz = wishZ - wn * w.nz;
      const tl = len2(tx, tz);
      if (tl > EPS) {
        tx /= tl;
        tz /= tl;
        const along = s.vx * tx + s.vz * tz;
        if (along < 0) {
          // Steering backwards cancels the run rather than reversing on the wall.
          s.vx *= 0.9;
          s.vz *= 0.9;
        }
      }
    }
  }

  private stepWallRunVertical(s: ParkourState, dt: number): void {
    const t = this.tuning;
    s.wallRunT += dt;
    const fade = clamp(s.wallRunT / t.wallRunMaxDuration, 0, 1);
    const g = t.gravity * (t.wallRunGravityScale + (1 - t.wallRunGravityScale) * fade * fade);
    s.vy -= g * dt;
    const maxFall = t.wallRunMaxFall + (t.maxFallSpeed - t.wallRunMaxFall) * fade;
    if (s.vy < -maxFall) s.vy = -maxFall;
  }

  private checkWallRunEnd(s: ParkourState, input: ParkourInput, dt: number): void {
    const t = this.tuning;
    this.spendStamina(s, t.wallRunStaminaPerSec * dt);
    const w = this.probe.nearestWall(s.x, s.y, s.z, t.playerRadius, t.wallProbeDist, bodyHeight(s, t));
    const lostWall = !w || (s.wallRunWallId !== null && w.id !== s.wallRunWallId && w.dist > 0.3);
    if (s.grounded || lostWall || s.wallRunT >= t.wallRunMaxDuration || !input.sprint || s.stamina <= 0) {
      this.stopWallRun(s);
    }
  }

  private stopWallRun(s: ParkourState): void {
    if (!s.wallRunning) return;
    s.wallRunning = false;
    s.wallRunCd = this.tuning.wallRunCooldown;
    s.wallRunLockT = 0.6;
    s.wallRunLockWallId = s.wallRunWallId;
    s.wallRunSide = 0;
    s.events.push({ kind: "wallRunEnd", value: 0 });
  }

  private tryStartVault(s: ParkourState, f: Vec2): boolean {
    const t = this.tuning;
    if (s.stamina < t.vaultStamina) return false;
    const ob = this.probe.obstacleAhead(s.x, s.y, s.z, f.x, f.z, t.playerRadius, t.vaultProbeDist, t.standHeight);
    if (!ob) return false;
    const floor = this.probe.floorAt(s.x, s.z);
    const height = ob.topY - floor;
    if (height > t.vaultMaxHeight || height < t.vaultMinHeight) return false;
    const frontDist = ob.dist + t.playerRadius; // center to front face
    const mantle = ob.depth > t.mantleMaxDepth;
    const travel = mantle ? frontDist + Math.min(ob.depth, t.mantleMaxDepth) * 0.5 + t.playerRadius : frontDist + ob.depth + t.playerRadius + 0.15;
    const tx = s.x + f.x * travel;
    const tz = s.z + f.z * travel;
    const landY = mantle ? ob.topY : this.probe.floorAt(tx, tz);
    if (mantle && Math.abs(landY - ob.topY) > EPS) return false;
    // Landing must be clear for a standing body (crouched is acceptable fallback).
    if (this.probe.overlaps(tx, landY + 0.02, tz, t.playerRadius, t.crouchHeight)) return false;
    if (this.probe.ceilingAt(tx, landY, tz) < landY + t.crouchHeight) return false;
    // Apex clearance above the obstacle.
    const apex = ob.topY + 0.12;
    s.vaulting = true;
    s.vaultMantle = mantle;
    s.vaultT = 0;
    s.vaultDur = mantle ? t.vaultMantleDuration : t.vaultDuration;
    s.vaultFrom = { x: s.x, y: s.y, z: s.z };
    s.vaultTo = { x: tx, y: landY, z: tz };
    s.vaultApex = apex;
    if (s.sliding) this.endSlide(s);
    s.crouching = false;
    s.grounded = false;
    this.spendStamina(s, t.vaultStamina);
    s.events.push({ kind: "vaultStart", value: height });
    return true;
  }

  private stepVault(s: ParkourState, dt: number): void {
    const t = this.tuning;
    s.vaultT += dt;
    const u = clamp(s.vaultT / s.vaultDur, 0, 1);
    const e = u * u * (3 - 2 * u); // smoothstep
    const from = s.vaultFrom;
    const to = s.vaultTo;
    const nx = from.x + (to.x - from.x) * e;
    const nz = from.z + (to.z - from.z) * e;
    // Vertical: rise quickly to apex, then settle to landing.
    let ny: number;
    if (u < 0.5) {
      const k = u / 0.5;
      ny = from.y + (s.vaultApex - from.y) * (1 - (1 - k) * (1 - k));
    } else {
      const k = (u - 0.5) / 0.5;
      ny = s.vaultApex + (to.y - s.vaultApex) * k * k;
    }
    const px = s.x;
    const pz = s.z;
    s.x = nx;
    s.z = nz;
    s.y = ny;
    // Never pass through the obstacle: while the body still overlaps it horizontally, stay at or above the apex.
    if (u < 1 && s.y < s.vaultApex && this.probe.overlaps(s.x, s.y + 0.01, s.z, t.playerRadius, t.crouchHeight)) {
      s.y = s.vaultApex;
    }
    s.vx = (nx - px) / dt;
    s.vz = (nz - pz) / dt;
    s.vy = 0;
    if (u >= 1) {
      s.vaulting = false;
      s.vaultCd = t.vaultCooldown;
      s.x = to.x;
      s.z = to.z;
      s.y = to.y;
      const res = this.probe.resolveHorizontal(s.x, s.z, s.y + 0.02, t.playerRadius, t.crouchHeight);
      s.x = res.x;
      s.z = res.z;
      const speed = len2(s.vx, s.vz);
      const carry = Math.min(speed, t.walkSpeed * t.sprintMul);
      if (speed > EPS) {
        s.vx = (s.vx / speed) * carry;
        s.vz = (s.vz / speed) * carry;
      }
      s.grounded = true;
      s.vy = 0;
      s.timeSinceGrounded = 0;
      s.events.push({ kind: "vaultEnd", value: 0 });
    }
  }

  private integrate(s: ParkourState, dt: number): void {
    const t = this.tuning;
    const wasGrounded = s.grounded;
    const r = t.playerRadius;

    // Horizontal: sub-step so fast slides cannot tunnel thin walls, then let the host push out.
    const dx = s.vx * dt;
    const dz = s.vz * dt;
    const dist = len2(dx, dz);
    const steps = Math.max(1, Math.ceil(dist / (r * 0.5)));
    let h = bodyHeight(s, t);
    for (let i = 0; i < steps; i++) {
      s.x += dx / steps;
      s.z += dz / steps;
      const res = this.probe.resolveHorizontal(s.x, s.z, s.y + 0.02, r, h);
      if (res.hitX) s.vx = 0;
      if (res.hitZ) s.vz = 0;
      // Slide along: if only one axis was blocked keep the other; resolveHorizontal already returns the slid position.
      s.x = res.x;
      s.z = res.z;
    }

    // Vertical
    const prevY = s.y;
    s.y += s.vy * dt;
    const floor = this.probe.floorAt(s.x, s.z);
    if (s.y <= floor) {
      if (!wasGrounded && s.vy < -1) {
        s.lastImpact = -s.vy;
        s.landingDip = clamp(-s.vy / 14, 0, 1) * 0.12;
        s.events.push({ kind: "land", value: -s.vy });
      }
      s.y = floor;
      s.vy = 0;
      s.grounded = true;
    } else {
      s.grounded = false;
    }
    h = bodyHeight(s, t);
    const ceil = this.probe.ceilingAt(s.x, prevY, s.z);
    if (s.y + h > ceil) {
      s.y = Math.max(floor, ceil - h);
      if (s.vy > 0) s.vy = 0;
      s.events.push({ kind: "ceilingHit", value: 0 });
      if (s.y <= floor + EPS) s.grounded = true;
    }

    if (s.grounded) {
      s.timeSinceGrounded = 0;
      s.airKicks = 0;
      s.sameWallKicks = 0;
      s.lastKickWallId = null;
      if (s.wallRunning) this.stopWallRun(s);
    } else if (wasGrounded) {
      s.timeSinceGrounded = 0;
    }

    // Final safety: never end a step inside geometry. Try crouch height, then nudge up.
    h = bodyHeight(s, t);
    if (this.probe.overlaps(s.x, s.y + 0.02, s.z, r, h - 0.02)) {
      const res = this.probe.resolveHorizontal(s.x, s.z, s.y + 0.02, r, h - 0.02);
      s.x = res.x;
      s.z = res.z;
    }
  }

  private spendStamina(s: ParkourState, amount: number): void {
    s.stamina = Math.max(0, s.stamina - amount);
    s.staminaRegenDelay = this.tuning.staminaRegenDelay;
  }

  private updateStamina(s: ParkourState, input: ParkourInput, dt: number): void {
    const t = this.tuning;
    const sprinting = input.sprint && s.grounded && !s.sliding && input.moveZ > 0.2;
    if (sprinting) {
      s.stamina = Math.max(0, s.stamina - dt * 0.35);
      s.staminaRegenDelay = Math.max(s.staminaRegenDelay, 0.2);
      return;
    }
    if (s.staminaRegenDelay > 0) {
      s.staminaRegenDelay = Math.max(0, s.staminaRegenDelay - dt);
      return;
    }
    s.stamina = Math.min(t.staminaMax, s.stamina + t.staminaRegenPerSec * dt);
  }

  private updateCamera(s: ParkourState, dt: number, input: ParkourInput): void {
    const t = this.tuning;
    const deg = Math.PI / 180;
    let roll = 0;
    if (s.wallRunning) {
      // Lean away from the wall: wall on right (side 1) => roll left (negative)? Lean toward the open side.
      roll = -s.wallRunSide * t.wallRunCameraRollDeg * deg;
    } else if (s.kickLockT > 0 && s.lastKickWallId !== null) {
      const r = rightFromYaw(input.yaw);
      const wallOnRight = r.x * s.lastKickNx + r.z * s.lastKickNz < 0;
      const fade = s.kickLockT / t.wallKickCooldown;
      roll = (wallOnRight ? -1 : 1) * t.wallKickCameraRollDeg * deg * clamp(fade * 2, 0, 1);
    }
    s.cameraRollTarget = roll;

    let eye = 0;
    if (s.sliding) eye = -t.slideCameraDrop;
    else if (s.crouching) eye = -t.slideCameraDrop * 0.8;
    s.landingDip = Math.max(0, s.landingDip - dt * 0.6);
    s.eyeOffsetTarget = eye - s.landingDip;

    let fov = 0;
    const speed = len2(s.vx, s.vz);
    if (s.sliding) fov = t.slideFovKickDeg;
    else if (speed > t.walkSpeed * 1.05) fov = clamp((speed - t.walkSpeed) / 3, 0, 1) * 4;
    if (s.wallRunning) fov = Math.max(fov, 5);
    s.fovKickTarget = fov;
  }
}

// ---------------------------------------------------------------------------
// AABB probe implementation + Quantum Umbra adapter
// ---------------------------------------------------------------------------

interface NormBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
  id: string;
}

export interface AabbProbeOptions {
  floorY?: number;
  ceilingY?: number;
  /** Boxes the player can stand on (their top becomes floor when the feet are at/above the top). */
  climbable?: SolidBox[];
  idPrefix?: string;
}

function closestOnBox2D(b: NormBox, x: number, z: number): { px: number; pz: number } {
  return { px: clamp(x, b.minX, b.maxX), pz: clamp(z, b.minZ, b.maxZ) };
}

/** Deterministic circle-vs-AABB overlap in XZ. */
function circleHitsBox(b: NormBox, x: number, z: number, r: number): boolean {
  const c = closestOnBox2D(b, x, z);
  const dx = x - c.px;
  const dz = z - c.pz;
  if (dx === 0 && dz === 0) return x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ ? true : false;
  return dx * dx + dz * dz < r * r - 1e-9;
}

function overlapsY(b: NormBox, feetY: number, height: number): boolean {
  return feetY + height > b.minY + 1e-4 && feetY < b.maxY - 1e-4;
}

export function createAabbWallProbe(boxes: readonly SolidBox[], opts: AabbProbeOptions = {}): WallProbe {
  const floorY = opts.floorY ?? 0;
  const ceilingY = opts.ceilingY ?? Infinity;
  const prefix = opts.idPrefix ?? "b";
  const norm: NormBox[] = boxes.map((b, i) => ({
    minX: b.minX,
    maxX: b.maxX,
    minZ: b.minZ,
    maxZ: b.maxZ,
    minY: b.minY ?? floorY,
    maxY: b.maxY ?? Infinity,
    id: prefix + i,
  }));
  const climb: NormBox[] = (opts.climbable ?? []).map((b, i) => ({
    minX: b.minX,
    maxX: b.maxX,
    minZ: b.minZ,
    maxZ: b.maxZ,
    minY: b.minY ?? floorY,
    maxY: b.maxY ?? floorY,
    id: "c" + i,
  }));

  const probe: WallProbe = {
    nearestWall(x, feetY, z, radius, maxDist, bodyHeight) {
      let best: WallContact | null = null;
      for (const b of norm) {
        if (!overlapsY(b, feetY, bodyHeight)) continue;
        // Only tall faces count as walls (top well above feet).
        if (b.maxY < feetY + 1.2) continue;
        const inside = x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ;
        let nx = 0;
        let nz = 0;
        let dist = 0;
        let px = x;
        let pz = z;
        let face = "";
        if (inside) {
          const dl = x - b.minX;
          const dr = b.maxX - x;
          const db = z - b.minZ;
          const dt = b.maxZ - z;
          const m = Math.min(dl, dr, db, dt);
          if (m === dl) {
            nx = -1;
            face = "-x";
            px = b.minX;
            pz = z;
          } else if (m === dr) {
            nx = 1;
            face = "+x";
            px = b.maxX;
            pz = z;
          } else if (m === db) {
            nz = -1;
            face = "-z";
            px = x;
            pz = b.minZ;
          } else {
            nz = 1;
            face = "+z";
            px = x;
            pz = b.maxZ;
          }
          dist = 0;
        } else {
          const c = closestOnBox2D(b, x, z);
          const dx = x - c.px;
          const dz = z - c.pz;
          const d = Math.sqrt(dx * dx + dz * dz);
          if (d < EPS) continue;
          dist = d - radius;
          if (dist > maxDist) continue;
          px = c.px;
          pz = c.pz;
          // Face normal: axis-aligned if closest point lies on a face; diagonal at corners -> skip corners for stable normals.
          const onXFace = Math.abs(c.px - b.minX) < EPS || Math.abs(c.px - b.maxX) < EPS;
          const onZFace = Math.abs(c.pz - b.minZ) < EPS || Math.abs(c.pz - b.maxZ) < EPS;
          if (onXFace && onZFace) {
            // Corner: use the dominant axis so kicks never launch diagonally into geometry.
            if (Math.abs(dx) >= Math.abs(dz)) {
              nx = Math.sign(dx);
              face = nx > 0 ? "+x" : "-x";
            } else {
              nz = Math.sign(dz);
              face = nz > 0 ? "+z" : "-z";
            }
          } else if (onXFace) {
            nx = Math.sign(dx);
            face = nx > 0 ? "+x" : "-x";
          } else {
            nz = Math.sign(dz);
            face = nz > 0 ? "+z" : "-z";
          }
        }
        if (dist > maxDist) continue;
        if (!best || dist < best.dist - 1e-9) {
          best = { nx, nz, dist: Math.max(0, dist), px, pz, id: b.id + face, topY: b.maxY, bottomY: b.minY };
        }
      }
      return best;
    },

    obstacleAhead(x, feetY, z, dirX, dirZ, radius, maxDist, bh) {
      const dl = Math.sqrt(dirX * dirX + dirZ * dirZ);
      if (dl < EPS) return null;
      dirX /= dl;
      dirZ /= dl;
      let best: ObstacleHit | null = null;
      const reach = radius + maxDist;
      for (const b of norm) {
        // Ray vs expanded box (Minkowski with radius along dominant axis approximation): sample along the ray.
        let hitT = -1;
        const steps = 24;
        for (let i = 0; i <= steps; i++) {
          const tt = (reach * i) / steps;
          const sx = x + dirX * tt;
          const sz = z + dirZ * tt;
          if (circleHitsBox(b, sx, sz, radius * 0.85)) {
            hitT = tt;
            break;
          }
        }
        if (hitT < 0) continue;
        if (b.maxY <= feetY + 0.05) continue;
        if (b.minY > feetY + bh) continue;
        const dist = Math.max(0, hitT - radius);
        // Depth = distance from the front face to the back face along the ray (slab test, ignores radius).
        let tEnter = -Infinity;
        let tExit = Infinity;
        let miss = false;
        for (const [o, d, lo, hi] of [
          [x, dirX, b.minX, b.maxX],
          [z, dirZ, b.minZ, b.maxZ],
        ] as const) {
          if (Math.abs(d) < 1e-9) {
            if (o < lo || o > hi) miss = true;
            continue;
          }
          let t0 = (lo - o) / d;
          let t1 = (hi - o) / d;
          if (t0 > t1) {
            const tmp = t0;
            t0 = t1;
            t1 = tmp;
          }
          tEnter = Math.max(tEnter, t0);
          tExit = Math.min(tExit, t1);
        }
        const depth = miss || tExit < tEnter ? 0 : Math.max(0, tExit - Math.max(tEnter, 0));
        const ax = Math.abs(dirX) >= Math.abs(dirZ);
        const cand: ObstacleHit = {
          height: b.maxY - feetY,
          topY: b.maxY,
          depth,
          dist,
          id: b.id,
          nx: ax ? -Math.sign(dirX) : 0,
          nz: ax ? 0 : -Math.sign(dirZ),
        };
        if (!best || cand.dist < best.dist) best = cand;
      }
      return best;
    },

    overlaps(x, feetY, z, radius, height) {
      for (const b of norm) {
        if (overlapsY(b, feetY, height) && circleHitsBox(b, x, z, radius)) return true;
      }
      return false;
    },

    resolveHorizontal(x, z, feetY, radius, height) {
      let hitX = false;
      let hitZ = false;
      for (let iter = 0; iter < 4; iter++) {
        let moved = false;
        for (const b of norm) {
          if (!overlapsY(b, feetY, height)) continue;
          if (!circleHitsBox(b, x, z, radius)) continue;
          const inside = x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ;
          if (inside) {
            const dl = x - b.minX + radius;
            const dr = b.maxX - x + radius;
            const db = z - b.minZ + radius;
            const dtp = b.maxZ - z + radius;
            const m = Math.min(dl, dr, db, dtp);
            if (m === dl) {
              x = b.minX - radius;
              hitX = true;
            } else if (m === dr) {
              x = b.maxX + radius;
              hitX = true;
            } else if (m === db) {
              z = b.minZ - radius;
              hitZ = true;
            } else {
              z = b.maxZ + radius;
              hitZ = true;
            }
            moved = true;
            continue;
          }
          const c = closestOnBox2D(b, x, z);
          const dx = x - c.px;
          const dz = z - c.pz;
          const d = Math.sqrt(dx * dx + dz * dz);
          if (d < EPS) continue;
          const push = radius - d + 1e-6;
          const onXFace = Math.abs(c.px - b.minX) < EPS || Math.abs(c.px - b.maxX) < EPS;
          const onZFace = Math.abs(c.pz - b.minZ) < EPS || Math.abs(c.pz - b.maxZ) < EPS;
          x += (dx / d) * push;
          z += (dz / d) * push;
          if (onXFace && !onZFace) hitX = true;
          else if (onZFace && !onXFace) hitZ = true;
          else {
            if (Math.abs(dx) > Math.abs(dz)) hitX = true;
            else hitZ = true;
          }
          moved = true;
        }
        if (!moved) break;
      }
      return { x, z, hitX, hitZ };
    },

    floorAt(x, z) {
      let f = floorY;
      for (const c of climb) {
        if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ && c.maxY > f) f = c.maxY;
      }
      // Standing on top of a solid whose top is below? Not needed: solids block horizontally.
      return f;
    },

    ceilingAt(x, feetY, z) {
      let c = ceilingY;
      for (const b of norm) {
        if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && b.minY >= feetY + 0.5 && b.minY < c) c = b.minY;
      }
      return c;
    },
  };
  return probe;
}

/**
 * Adapter for Quantum Umbra: pass GameSim.playerSolids() (2D AABBs, full-height walls).
 * Closed doors are included by playerSolids; open doors are not, so parkour never uses an open doorway as a wall.
 */
export function createQuantumUmbraProbe(
  solids: readonly { minX: number; maxX: number; minZ: number; maxZ: number }[],
  roomHeight = 3.5,
): WallProbe {
  return createAabbWallProbe(solids, { floorY: 0, ceilingY: roomHeight });
}
