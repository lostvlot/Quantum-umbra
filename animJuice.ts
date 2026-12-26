// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — animation blending & game-feel ("juice") controller
 * (AAA swarm, agent 15).
 *
 * Pure math. No Three.js, no DOM, no timers, no Math.random — deterministic and safe to run in
 * Vitest (node) and inside the Three.js render loop alike. Every controller writes into a
 * pre-allocated output object so the render loop does not allocate per frame.
 *
 * Units: seconds, meters, radians (camera/weapon angles) unless a field name ends in "Deg".
 */

// ---------------------------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------------------------

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Frame-rate independent exponential smoothing factor (0..1) for "move fraction per step". */
export function dampFactor(rate: number, dt: number): number {
  return 1 - Math.exp(-Math.max(0, rate) * Math.max(0, dt));
}

export function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

export function easeInCubic(t: number): number {
  const u = clamp01(t);
  return u * u * u;
}

export function easeInOutCubic(t: number): number {
  const u = clamp01(t);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function smoothstep(t: number): number {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
}

/** Shortest signed difference b - a, wrapped to (-PI, PI]. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDelta(a, b) * t;
}

const DEG = Math.PI / 180;

/** Deterministic 32-bit hash -> [-1, 1]. */
function hashSigned(i: number, seed: number): number {
  let h = (Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(seed | 0, 0x165667b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return (h / 4294967295) * 2 - 1;
}

/** Smooth deterministic 1-D gradient-ish noise in [-1, 1] (smootherstep between hashed lattice points). */
export function smoothNoise1D(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  return lerp(hashSigned(i, seed), hashSigned(i + 1, seed), u);
}

// ---------------------------------------------------------------------------------------------
// Springs (closed-form damped harmonic oscillator — stable at any dt, no overshoot surprises)
// ---------------------------------------------------------------------------------------------

export interface SpringState {
  value: number;
  velocity: number;
}

/**
 * Advance a damped spring toward target. omega = angular frequency (rad/s), zeta = damping ratio
 * (1 = critically damped). Exact solution, so large frame hitches never explode.
 */
export function springStep(s: SpringState, target: number, omega: number, zeta: number, dt: number): void {
  if (dt <= 0) return;
  const w = Math.max(1e-4, omega);
  const z = Math.max(0, zeta);
  const x0 = s.value - target;
  const v0 = s.velocity;
  if (z < 1 - 1e-4) {
    const wd = w * Math.sqrt(1 - z * z);
    const e = Math.exp(-z * w * dt);
    const c = Math.cos(wd * dt);
    const sn = Math.sin(wd * dt);
    const b = (v0 + z * w * x0) / wd;
    const x = e * (x0 * c + b * sn);
    // derivative: recompute cleanly
    const dxdt = -z * w * e * (x0 * c + b * sn) + e * (-x0 * wd * sn + b * wd * c);
    s.value = target + x;
    s.velocity = dxdt;
  } else if (z <= 1 + 1e-4) {
    const e = Math.exp(-w * dt);
    const b = v0 + w * x0;
    s.value = target + (x0 + b * dt) * e;
    s.velocity = (v0 - w * b * dt) * e;
  } else {
    const root = w * Math.sqrt(z * z - 1);
    const r1 = -z * w + root;
    const r2 = -z * w - root;
    const c2 = (v0 - r1 * x0) / (r2 - r1);
    const c1 = x0 - c2;
    const e1 = Math.exp(r1 * dt);
    const e2 = Math.exp(r2 * dt);
    s.value = target + c1 * e1 + c2 * e2;
    s.velocity = c1 * r1 * e1 + c2 * r2 * e2;
  }
}

// ---------------------------------------------------------------------------------------------
// 1. Pose blending / crossfade engine
// ---------------------------------------------------------------------------------------------

export type PoseState = "idle" | "shamble" | "sprint" | "lunge" | "stagger" | "attack" | "death" | "roar";

export const POSE_STATES: readonly PoseState[] = [
  "idle",
  "shamble",
  "sprint",
  "lunge",
  "stagger",
  "attack",
  "death",
  "roar",
];

/** A pose is a flat map of channels (joint euler angles, offsets...). Missing channels read as 0. */
export type Pose = Readonly<Record<string, number>>;

export interface BlendOptions {
  /** Channels that are angles in radians; blended along the shortest arc. Default: none. */
  angleChannels?: ReadonlySet<string> | ((channel: string) => boolean);
}

/**
 * Weighted blend of N poses. Weights are clamped to >= 0 and normalised to sum 1
 * (if all are zero the first pose is returned). Writes into out (or a new object).
 */
export function blendPoses(
  poses: readonly Pose[],
  weights: readonly number[],
  out: Record<string, number> = {},
  opts: BlendOptions = {},
): Record<string, number> {
  const n = Math.min(poses.length, weights.length);
  for (const k of Object.keys(out)) delete out[k];
  if (n === 0) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.max(0, weights[i] ?? 0);
  const norm = sum > 1e-8;
  // Union of channels.
  for (let i = 0; i < n; i++) {
    const p = poses[i];
    if (!p) continue;
    for (const k of Object.keys(p)) if (!(k in out)) out[k] = 0;
  }
  const isAngle = opts.angleChannels;
  for (const k of Object.keys(out)) {
    const angular =
      isAngle !== undefined && (typeof isAngle === "function" ? isAngle(k) : isAngle.has(k));
    let acc = 0;
    if (angular) {
      // Weighted circular mean relative to the first contributing pose's angle.
      let ref: number | null = null;
      let sx = 0;
      let sy = 0;
      for (let i = 0; i < n; i++) {
        const w = norm ? Math.max(0, weights[i] ?? 0) / sum : i === 0 ? 1 : 0;
        if (w <= 0) continue;
        const a = poses[i]?.[k] ?? 0;
        if (ref === null) ref = a;
        const d = angleDelta(ref, a);
        sx += Math.cos(d) * w;
        sy += Math.sin(d) * w;
      }
      acc = (ref ?? 0) + Math.atan2(sy, sx);
    } else {
      for (let i = 0; i < n; i++) {
        const w = norm ? Math.max(0, weights[i] ?? 0) / sum : i === 0 ? 1 : 0;
        if (w <= 0) continue;
        acc += (poses[i]?.[k] ?? 0) * w;
      }
    }
    out[k] = acc;
  }
  return out;
}

/** Two-pose convenience: t=0 -> a, t=1 -> b. */
export function blendPosePair(
  a: Pose,
  b: Pose,
  t: number,
  out: Record<string, number> = {},
  opts: BlendOptions = {},
): Record<string, number> {
  return blendPoses([a, b], [1 - clamp01(t), clamp01(t)], out, opts);
}

/** Default crossfade durations (seconds) when ENTERING a state. */
export const DEFAULT_CROSSFADE: Readonly<Record<PoseState, number>> = {
  idle: 0.28,
  shamble: 0.24,
  sprint: 0.18,
  lunge: 0.1,
  stagger: 0.08,
  attack: 0.12,
  death: 0.14,
  roar: 0.2,
};

export interface StateBlenderOptions {
  initial?: PoseState;
  /** Per-state crossfade durations (seconds) on entering that state. */
  durations?: Partial<Record<PoseState, number>>;
  /** Once in death, ignore further transitions (default true). */
  latchDeath?: boolean;
}

/**
 * Tracks blend weights across the 8 zombie pose states. A transition snapshots the current
 * weights and eases (cubic ease-out) toward the new one-hot target, so interrupting a crossfade
 * mid-way never snaps. Weights always sum to 1.
 */
export class StateBlender {
  readonly weights: Record<PoseState, number>;
  private readonly from: Record<PoseState, number>;
  private readonly durations: Record<PoseState, number>;
  private readonly latchDeath: boolean;
  private targetState: PoseState;
  private elapsed = 0;
  private duration = 0;

  constructor(opts: StateBlenderOptions = {}) {
    const init = opts.initial ?? "idle";
    this.weights = zeroWeights();
    this.from = zeroWeights();
    this.weights[init] = 1;
    this.from[init] = 1;
    this.targetState = init;
    this.durations = { ...DEFAULT_CROSSFADE, ...opts.durations };
    this.latchDeath = opts.latchDeath ?? true;
  }

  get target(): PoseState {
    return this.targetState;
  }

  get transitioning(): boolean {
    return this.duration > 0 && this.elapsed < this.duration;
  }

  /** Eased progress 0..1 of the current transition (1 when settled). */
  get progress(): number {
    return this.duration <= 0 ? 1 : easeOutCubic(this.elapsed / this.duration);
  }

  /** Request a new target state. duration overrides the default for this transition. */
  transitionTo(state: PoseState, duration?: number): void {
    if (this.latchDeath && this.targetState === "death") return;
    if (state === this.targetState) return;
    for (const s of POSE_STATES) this.from[s] = this.weights[s];
    this.targetState = state;
    this.duration = Math.max(0, duration ?? this.durations[state]);
    this.elapsed = 0;
    if (this.duration === 0) this.settle();
  }

  /** Jump instantly (e.g. on spawn). */
  snapTo(state: PoseState): void {
    this.targetState = state;
    for (const s of POSE_STATES) {
      this.weights[s] = s === state ? 1 : 0;
      this.from[s] = this.weights[s];
    }
    this.duration = 0;
    this.elapsed = 0;
  }

  update(dt: number): Readonly<Record<PoseState, number>> {
    if (this.duration > 0 && this.elapsed < this.duration) {
      this.elapsed = Math.min(this.duration, this.elapsed + Math.max(0, dt));
      const t = easeOutCubic(this.elapsed / this.duration);
      let sum = 0;
      for (const s of POSE_STATES) {
        const target = s === this.targetState ? 1 : 0;
        const w = lerp(this.from[s], target, t);
        this.weights[s] = w;
        sum += w;
      }
      if (sum > 1e-8) for (const s of POSE_STATES) this.weights[s] /= sum;
      if (this.elapsed >= this.duration) this.settle();
    }
    return this.weights;
  }

  weightOf(state: PoseState): number {
    return this.weights[state];
  }

  /** Dominant state (highest weight). */
  dominant(): PoseState {
    let best: PoseState = "idle";
    let bw = -1;
    for (const s of POSE_STATES) {
      if (this.weights[s] > bw) {
        bw = this.weights[s];
        best = s;
      }
    }
    return best;
  }

  /** Blend a pose library (one pose per state) with the current weights. */
  blendLibrary(lib: Partial<Record<PoseState, Pose>>, out: Record<string, number> = {}, opts: BlendOptions = {}): Record<string, number> {
    const poses: Pose[] = [];
    const ws: number[] = [];
    for (const s of POSE_STATES) {
      const p = lib[s];
      if (p && this.weights[s] > 0) {
        poses.push(p);
        ws.push(this.weights[s]);
      }
    }
    return blendPoses(poses, ws, out, opts);
  }

  private settle(): void {
    for (const s of POSE_STATES) this.weights[s] = s === this.targetState ? 1 : 0;
    this.duration = 0;
  }
}

function zeroWeights(): Record<PoseState, number> {
  return { idle: 0, shamble: 0, sprint: 0, lunge: 0, stagger: 0, attack: 0, death: 0, roar: 0 };
}

/**
 * Map the game's AI state (types.ts AiState) + speed to a pose state. Agent 04's rig uses "walk"
 * for shamble; pass the result through mapPoseToZombieAnim when driving that rig by name.
 */
export function poseFromAiState(ai: string, speed: number, alive = true): PoseState {
  if (!alive || ai === "dead") return "death";
  switch (ai) {
    case "stagger":
      return "stagger";
    case "attack":
    case "spit":
      return "attack";
    case "lunge":
      return "lunge";
    case "roar":
      return "roar";
    default:
      if (speed < 0.25) return "idle";
      return speed > 3.2 ? "sprint" : "shamble";
  }
}

// ---------------------------------------------------------------------------------------------
// 2. Camera trauma shake (Squirrel Eiserloh, GDC: shake = trauma^2 / trauma^3)
// ---------------------------------------------------------------------------------------------

export type ShakeProfileId =
  | "pistolPop"
  | "shotgunKick"
  | "bruteStomp"
  | "explosion"
  | "damageHit"
  | "knifeConnect"
  | "bossRoar";

export interface ShakeProfile {
  /** Trauma added (0..1). */
  trauma: number;
  /** Trauma lost per second after this event (the most recent event sets the decay). */
  decay: number;
  /** 2 = punchy, 3 = softer small shakes and strong big ones. */
  exponent: 2 | 3;
  /** Max rotational amplitude in degrees at full shake. */
  maxPitchDeg: number;
  maxYawDeg: number;
  maxRollDeg: number;
  /** Max positional amplitude in meters at full shake. */
  maxOffset: number;
  /** Noise frequency in Hz. */
  frequency: number;
  /** Directional kick (degrees pitch, negative = up) added as an impulse, springs back. */
  kickPitchDeg: number;
  /** Directional kick roll in degrees (sign chosen per event or alternating). */
  kickRollDeg: number;
}

/** Velocity impulse per degree of kick (spring omega ~24 -> peak ~= kickDeg). */
const KICK_IMPULSE_GAIN = 62;

export const SHAKE_PROFILES: Readonly<Record<ShakeProfileId, ShakeProfile>> = {
  pistolPop: { trauma: 0.32, decay: 2.4, exponent: 3, maxPitchDeg: 3.2, maxYawDeg: 1.8, maxRollDeg: 1.4, maxOffset: 0.006, frequency: 26, kickPitchDeg: -0.45, kickRollDeg: 0.12 },
  shotgunKick: { trauma: 0.6, decay: 1.9, exponent: 2, maxPitchDeg: 4.0, maxYawDeg: 2.0, maxRollDeg: 2.4, maxOffset: 0.014, frequency: 20, kickPitchDeg: -1.8, kickRollDeg: 0.4 },
  bruteStomp: { trauma: 0.65, decay: 1.4, exponent: 2, maxPitchDeg: 3.2, maxYawDeg: 1.6, maxRollDeg: 3.6, maxOffset: 0.035, frequency: 11, kickPitchDeg: 0.7, kickRollDeg: 0.6 },
  explosion: { trauma: 0.9, decay: 1.1, exponent: 2, maxPitchDeg: 3.4, maxYawDeg: 2.6, maxRollDeg: 3.0, maxOffset: 0.04, frequency: 15, kickPitchDeg: 0.5, kickRollDeg: 0.9 },
  damageHit: { trauma: 0.55, decay: 1.9, exponent: 2, maxPitchDeg: 3.4, maxYawDeg: 2.8, maxRollDeg: 3.8, maxOffset: 0.02, frequency: 17, kickPitchDeg: 0.9, kickRollDeg: 1.0 },
  knifeConnect: { trauma: 0.38, decay: 2.8, exponent: 3, maxPitchDeg: 3.6, maxYawDeg: 4.2, maxRollDeg: 2.8, maxOffset: 0.01, frequency: 24, kickPitchDeg: 0.25, kickRollDeg: 0.5 },
  bossRoar: { trauma: 0.75, decay: 0.8, exponent: 2, maxPitchDeg: 2.6, maxYawDeg: 2.2, maxRollDeg: 2.2, maxOffset: 0.022, frequency: 8, kickPitchDeg: 0.3, kickRollDeg: 0.3 },
};

export interface TraumaShakeOptions {
  reduceMotion?: boolean;
  /** Global intensity multiplier (settings slider), 0..1. */
  intensity?: number;
  /** Multiplier applied to all shake output when reduceMotion is on. */
  reduceMotionScale?: number;
  seed?: number;
  /** Hard caps (mobile comfort). */
  maxAngleDeg?: number;
  maxOffset?: number;
}

export interface ShakeOutput {
  /** Radians, add to camera rotation (pitch x, yaw y, roll z). */
  pitch: number;
  yaw: number;
  roll: number;
  /** Meters, add to camera local position. */
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  trauma: number;
  shake: number;
}

export class TraumaShake {
  trauma = 0;
  reduceMotion: boolean;
  intensity: number;
  reduceMotionScale: number;
  readonly maxAngleDeg: number;
  readonly maxOffset: number;
  readonly out: ShakeOutput = { pitch: 0, yaw: 0, roll: 0, offsetX: 0, offsetY: 0, offsetZ: 0, trauma: 0, shake: 0 };
  private decay = 1.5;
  private exponent: 2 | 3 = 2;
  private profile: ShakeProfile = SHAKE_PROFILES.damageHit;
  private time = 0;
  private seed: number;
  private kick: SpringState = { value: 0, velocity: 0 };
  private kickRoll: SpringState = { value: 0, velocity: 0 };
  private kickSign = 1;

  constructor(opts: TraumaShakeOptions = {}) {
    this.reduceMotion = opts.reduceMotion ?? false;
    this.intensity = clamp01(opts.intensity ?? 1);
    this.reduceMotionScale = clamp01(opts.reduceMotionScale ?? 0.2);
    this.maxAngleDeg = opts.maxAngleDeg ?? 3.0;
    this.maxOffset = opts.maxOffset ?? 0.04;
    this.seed = opts.seed ?? 1337;
  }

  /**
   * Add trauma from a profile. scale in 0..1+ attenuates with distance (pass
   * clamp01(1 - dist / radius)). Returns nothing; read out after update().
   */
  add(profile: ShakeProfileId, scale = 1, kickSide?: -1 | 1): void {
    const p = SHAKE_PROFILES[profile];
    const add = p.trauma * Math.max(0, scale);
    if (add <= 0) return;
    // Blend profile shape toward the new event proportionally to how much it contributes.
    const before = this.trauma;
    this.trauma = clamp01(this.trauma + add);
    const mix = before > 1e-4 ? clamp01(add / (before + add)) : 1;
    this.decay = lerp(this.decay, p.decay, mix);
    this.profile = mix >= 0.5 || before <= 1e-4 ? p : this.profile;
    if (p.exponent === 2 && mix >= 0.5) this.exponent = 2;
    else if (before <= 1e-4) this.exponent = p.exponent;
    this.kickSign = kickSide ?? -this.kickSign;
    const k = Math.min(1, scale);
    this.kick.velocity += p.kickPitchDeg * DEG * KICK_IMPULSE_GAIN * k;
    this.kickRoll.velocity += p.kickRollDeg * DEG * KICK_IMPULSE_GAIN * k * this.kickSign;
  }

  /** Continuous trauma (e.g. standing near a roaring boss): raise trauma to at least level. */
  sustain(level: number, profile: ShakeProfileId = "bossRoar"): void {
    const l = clamp01(level);
    if (l > this.trauma) {
      this.trauma = l;
      this.profile = SHAKE_PROFILES[profile];
      this.decay = this.profile.decay;
      this.exponent = this.profile.exponent;
    }
  }

  update(dt: number): ShakeOutput {
    const step = Math.max(0, dt);
    this.time += step;
    this.trauma = Math.max(0, this.trauma - this.decay * step);
    if (this.trauma < 1e-4) this.trauma = 0;
    springStep(this.kick, 0, 26, 0.75, step);
    springStep(this.kickRoll, 0, 22, 0.8, step);

    const shake = this.exponent === 3 ? this.trauma ** 3 : this.trauma ** 2;
    const rm = this.reduceMotion ? this.reduceMotionScale : 1;
    const gain = shake * this.intensity * rm;
    const p = this.profile;
    const f = p.frequency;
    const t = this.time;
    const nP = smoothNoise1D(t * f, this.seed + 1);
    const nY = smoothNoise1D(t * f, this.seed + 2);
    const nR = smoothNoise1D(t * f * 0.8, this.seed + 3);
    const nX = smoothNoise1D(t * f * 0.9, this.seed + 4);
    const nYv = smoothNoise1D(t * f * 1.1, this.seed + 5);

    const capA = this.maxAngleDeg * DEG * (this.reduceMotion ? 0.5 : 1);
    const o = this.out;
    o.pitch = clamp(nP * p.maxPitchDeg * DEG * gain + this.kick.value * this.intensity * rm, -capA, capA);
    o.yaw = clamp(nY * p.maxYawDeg * DEG * gain, -capA, capA);
    o.roll = clamp(nR * p.maxRollDeg * DEG * gain + this.kickRoll.value * this.intensity * rm, -capA, capA);
    // Positional shake is the most nausea-inducing on a phone: cut it harder under reduce motion.
    const posGain = gain * (this.reduceMotion ? 0.25 : 1);
    const capO = this.maxOffset;
    o.offsetX = clamp(nX * p.maxOffset * posGain, -capO, capO);
    o.offsetY = clamp(nYv * p.maxOffset * posGain, -capO, capO);
    o.offsetZ = 0;
    o.trauma = this.trauma;
    o.shake = shake;
    return o;
  }

  reset(): void {
    this.trauma = 0;
    this.kick = { value: 0, velocity: 0 };
    this.kickRoll = { value: 0, velocity: 0 };
  }
}

// ---------------------------------------------------------------------------------------------
// 3. Micro-hitstop / impact freeze
// ---------------------------------------------------------------------------------------------

export type HitstopKind = "headshotKill" | "knifeKill" | "bossPhaseBreak";

export interface HitstopProfile {
  /** Real-time duration of the dilation burst, seconds (0.025..0.045). */
  duration: number;
  /** Lowest time scale reached. */
  minScale: number;
}

export const HITSTOP_PROFILES: Readonly<Record<HitstopKind, HitstopProfile>> = {
  headshotKill: { duration: 0.035, minScale: 0.08 },
  knifeKill: { duration: 0.028, minScale: 0.12 },
  bossPhaseBreak: { duration: 0.045, minScale: 0.05 },
};

export interface HitstopOptions {
  /** Minimum real seconds between hitstops, prevents stutter on multi-kills / full-auto headshots. */
  cooldown?: number;
  reduceMotion?: boolean;
}

/**
 * Short local time dilation. Feed REAL frame dt to update(); multiply the dt you give to
 * animation/FX (optionally the sim) by the returned scale. The timer itself runs on real time so
 * the freeze always ends on schedule.
 */
export class Hitstop {
  readonly cooldown: number;
  reduceMotion: boolean;
  private remaining = 0;
  private duration = 0;
  private minScale = 1;
  private sinceLast = Infinity;
  private scale = 1;

  constructor(opts: HitstopOptions = {}) {
    this.cooldown = opts.cooldown ?? 0.12;
    this.reduceMotion = opts.reduceMotion ?? false;
  }

  get active(): boolean {
    return this.remaining > 0;
  }

  get timeScale(): number {
    return this.scale;
  }

  trigger(kind: HitstopKind, strength = 1): boolean {
    if (this.sinceLast < this.cooldown && !this.active) return false;
    const p = HITSTOP_PROFILES[kind];
    const s = clamp01(strength);
    if (s <= 0) return false;
    const dur = p.duration * lerp(0.8, 1, s) * (this.reduceMotion ? 0.7 : 1);
    const min = lerp(1, p.minScale, s);
    if (this.active) {
      // Overlapping hit: keep the deeper/longer one, never stack beyond the profile max.
      this.remaining = Math.max(this.remaining, Math.min(dur, 0.045));
      this.duration = Math.max(this.duration, this.remaining);
      this.minScale = Math.min(this.minScale, min);
    } else {
      this.remaining = dur;
      this.duration = dur;
      this.minScale = min;
    }
    this.sinceLast = 0;
    return true;
  }

  /** Advance by real dt; returns the time scale for this frame (1 when idle). */
  update(realDt: number): number {
    const dt = Math.max(0, realDt);
    this.sinceLast += dt;
    if (this.remaining <= 0) {
      this.scale = 1;
      return 1;
    }
    // Sample at the middle of the frame slice so very short bursts are not skipped.
    const mid = Math.max(0, this.remaining - dt * 0.5);
    const u = 1 - mid / Math.max(1e-6, this.duration); // 0 at start -> 1 at end
    // Dip fast (first 25%), hold, recover smoothly over the last 55%.
    let depth: number;
    if (u < 0.25) depth = easeOutCubic(u / 0.25);
    else if (u < 0.45) depth = 1;
    else depth = 1 - smoothstep((u - 0.45) / 0.55);
    this.scale = lerp(1, this.minScale, depth);
    this.remaining -= dt;
    if (this.remaining <= 1e-6) {
      this.remaining = 0;
    }
    return this.scale;
  }

  reset(): void {
    this.remaining = 0;
    this.duration = 0;
    this.scale = 1;
    this.sinceLast = Infinity;
  }
}

// ---------------------------------------------------------------------------------------------
// 4. Dynamic FOV & camera roll controller
// ---------------------------------------------------------------------------------------------

export interface CameraFeelOptions {
  baseFov?: number;
  adsFov?: number;
  sprintFovAdd?: number;
  slideFovAdd?: number;
  wallRunFovAdd?: number;
  fovOmega?: number;
  rollOmega?: number;
  slideRollDeg?: number;
  wallJumpRollDeg?: number;
  wallRunRollDeg?: number;
  strafeRollDeg?: number;
  landingOmega?: number;
  landingZeta?: number;
  maxLandingDip?: number;
  reduceMotion?: boolean;
}

export interface CameraFeelInput {
  /** Horizontal speed m/s. */
  speed: number;
  sprinting: boolean;
  ads: boolean;
  grounded: boolean;
  sliding?: boolean;
  /** -1 left wall, 1 right wall, 0 none (from parkour wallRunSide). */
  wallRunSide?: -1 | 0 | 1;
  /** Strafe axis -1..1, gives a tiny lean into strafes. */
  strafe?: number;
  /**
   * Optional roll (radians) computed elsewhere, e.g. parkour state.cameraRollTarget
   * (wall-run lean / wall-kick tilt). Added to the roll target before reduce-motion scaling.
   */
  externalRoll?: number;
}

export interface CameraFeelOutput {
  /** Degrees, vertical FOV. */
  fov: number;
  /** Radians; positive rolls clockwise (lean right), matches parkour cameraRollTarget convention. */
  roll: number;
  /** Meters added to eye height (<= 0 during landing compression). */
  eyeOffset: number;
}

export class CameraFeel {
  readonly opts: Required<CameraFeelOptions>;
  reduceMotion: boolean;
  readonly out: CameraFeelOutput;
  private fov: SpringState;
  private roll: SpringState = { value: 0, velocity: 0 };
  private dip: SpringState = { value: 0, velocity: 0 };
  private rollBias = 0;
  private wallJumpSide: -1 | 0 | 1 = 0;
  private wallJumpT = 0;

  constructor(opts: CameraFeelOptions = {}) {
    this.opts = {
      baseFov: opts.baseFov ?? 72,
      adsFov: opts.adsFov ?? 52,
      sprintFovAdd: opts.sprintFovAdd ?? 6,
      slideFovAdd: opts.slideFovAdd ?? 4,
      wallRunFovAdd: opts.wallRunFovAdd ?? 3,
      fovOmega: opts.fovOmega ?? 11,
      rollOmega: opts.rollOmega ?? 9,
      slideRollDeg: opts.slideRollDeg ?? 3.5,
      wallJumpRollDeg: opts.wallJumpRollDeg ?? 4.5,
      wallRunRollDeg: opts.wallRunRollDeg ?? 5,
      strafeRollDeg: opts.strafeRollDeg ?? 0.8,
      landingOmega: opts.landingOmega ?? 16,
      landingZeta: opts.landingZeta ?? 0.62,
      maxLandingDip: opts.maxLandingDip ?? 0.16,
      reduceMotion: opts.reduceMotion ?? false,
    };
    this.reduceMotion = this.opts.reduceMotion;
    this.fov = { value: this.opts.baseFov, velocity: 0 };
    this.out = { fov: this.opts.baseFov, roll: 0, eyeOffset: 0 };
  }

  /** Call on parkour "land" with the impact speed (m/s, positive). */
  onLand(impactSpeed: number): void {
    const impact = Math.max(0, impactSpeed);
    if (impact < 2.0) return; // ignore tiny steps
    const v = -clamp((impact - 1.5) * 0.55, 0, 3.2) * (this.reduceMotion ? 0.4 : 1);
    this.dip.velocity += v;
  }

  /** Call on parkour "wallKick". side = side of the wall kicked off (-1 left, 1 right). */
  onWallJump(side: -1 | 1): void {
    this.wallJumpSide = side;
    this.wallJumpT = 0.32;
  }

  update(dt: number, input: CameraFeelInput): CameraFeelOutput {
    const step = Math.max(0, dt);
    const o = this.opts;
    const rm = this.reduceMotion;

    // FOV target
    let target = o.baseFov;
    if (input.ads) {
      target = o.adsFov;
    } else {
      const sprintAmt = input.sprinting && input.grounded ? clamp01((input.speed - 2.5) / 3) : 0;
      target += o.sprintFovAdd * sprintAmt * (rm ? 0.35 : 1);
      if (input.sliding) target += o.slideFovAdd * (rm ? 0.35 : 1);
      if (input.wallRunSide) target += o.wallRunFovAdd * (rm ? 0.35 : 1);
    }
    springStep(this.fov, target, o.fovOmega, 1, step);
    // Hard bounds: never below ads-4 or above base + 12.
    this.fov.value = clamp(this.fov.value, o.adsFov - 4, o.baseFov + 12);

    // Roll target
    let rollTarget = 0;
    if (input.sliding) rollTarget += o.slideRollDeg * DEG * (input.strafe && input.strafe !== 0 ? Math.sign(input.strafe) : 1);
    if (input.wallRunSide) rollTarget += -input.wallRunSide * o.wallRunRollDeg * DEG;
    if (this.wallJumpT > 0) {
      this.wallJumpT = Math.max(0, this.wallJumpT - step);
      // Tilt away from the wall that was kicked, easing out over the window.
      const k = smoothstep(this.wallJumpT / 0.32);
      rollTarget += this.wallJumpSide * o.wallJumpRollDeg * DEG * k;
    }
    rollTarget += -(input.strafe ?? 0) * o.strafeRollDeg * DEG * (input.grounded ? 1 : 0.5);
    rollTarget += input.externalRoll ?? 0;
    if (rm) rollTarget *= 0.3;
    this.rollBias = rollTarget;
    springStep(this.roll, this.rollBias, o.rollOmega, 1, step);
    const rollCap = (rm ? 2.5 : 7) * DEG;
    this.roll.value = clamp(this.roll.value, -rollCap, rollCap);

    // Landing dip spring (slightly underdamped -> compress then a small rebound).
    springStep(this.dip, 0, o.landingOmega, o.landingZeta, step);
    const dipCap = o.maxLandingDip * (rm ? 0.4 : 1);
    if (this.dip.value < -dipCap) {
      this.dip.value = -dipCap;
      if (this.dip.velocity < 0) this.dip.velocity = 0;
    }
    if (this.dip.value > dipCap * 0.35) {
      this.dip.value = dipCap * 0.35;
      if (this.dip.velocity > 0) this.dip.velocity = 0;
    }

    this.out.fov = this.fov.value;
    this.out.roll = this.roll.value;
    this.out.eyeOffset = this.dip.value;
    return this.out;
  }

  reset(): void {
    this.fov = { value: this.opts.baseFov, velocity: 0 };
    this.roll = { value: 0, velocity: 0 };
    this.dip = { value: 0, velocity: 0 };
    this.wallJumpT = 0;
  }
}

// ---------------------------------------------------------------------------------------------
// 5. Surface-aware footstep cadence
// ---------------------------------------------------------------------------------------------

export type FootstepSurface = "concrete" | "metalGrate" | "labTile";

export interface FootstepEvent {
  surface: FootstepSurface;
  /** -1 left foot, 1 right foot. */
  foot: -1 | 1;
  /** 0..1 loudness from speed. */
  intensity: number;
  sprinting: boolean;
}

export interface FootstepOptions {
  /** Stride length in meters per step at walk speed. */
  strideWalk?: number;
  strideSprint?: number;
  minSpeed?: number;
  walkSpeedRef?: number;
  sprintSpeedRef?: number;
  defaultSurface?: FootstepSurface;
}

/** Room id -> floor surface, matching src/game/map.ts ROOMS ids and agent 01 floor materials. */
export const ROOM_SURFACES: Readonly<Record<string, FootstepSurface>> = {
  bay: "concrete",
  east: "metalGrate",
  power: "metalGrate",
  north: "metalGrate",
  lab: "labTile",
  west: "metalGrate",
  archives: "concrete",
  south: "metalGrate",
  secret: "labTile",
};

export function surfaceForRoom(roomId: string | null | undefined, fallback: FootstepSurface = "concrete"): FootstepSurface {
  if (!roomId) return fallback;
  return ROOM_SURFACES[roomId] ?? fallback;
}

/** Agent 08's SoundscapeV2.foot() currently accepts "concrete" | "metal". */
export function toSoundscapeSurface(s: FootstepSurface): "concrete" | "metal" {
  return s === "metalGrate" ? "metal" : "concrete";
}

interface RoomRect {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Room rectangles copied from src/game/map.ts so the lookup needs no imports. */
const ROOM_RECTS: readonly RoomRect[] = [
  { id: "bay", minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
  { id: "east", minX: 10, maxX: 16, minZ: -2.5, maxZ: 2.5 },
  { id: "power", minX: 16, maxX: 30, minZ: -8, maxZ: 8 },
  { id: "north", minX: 22, maxX: 28, minZ: 8, maxZ: 16 },
  { id: "lab", minX: 12, maxX: 32, minZ: 16, maxZ: 32 },
  { id: "west", minX: 4, maxX: 12, minZ: 22, maxZ: 28 },
  { id: "archives", minX: -12, maxX: 4, minZ: 16, maxZ: 34 },
  { id: "south", minX: -8, maxX: -2, minZ: 10, maxZ: 16 },
  { id: "secret", minX: -28, maxX: -12, minZ: 20, maxZ: 34 },
];

export function roomAt(x: number, z: number): string | null {
  // Later entries win for overlaps at shared doorway strips; conduits are checked after big rooms.
  let found: string | null = null;
  for (const r of ROOM_RECTS) {
    if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) found = r.id;
  }
  return found;
}

export function surfaceAt(x: number, z: number, fallback: FootstepSurface = "concrete"): FootstepSurface {
  return surfaceForRoom(roomAt(x, z), fallback);
}

/**
 * Distance-driven gait phase. The phase advances with distance travelled (not wall clock), so
 * steps stay locked to the legs at any speed. bob = -amp * |sin(phase)| has a trough exactly at
 * every zero crossing of sin(phase); a footstep fires on each zero crossing (twice per cycle).
 */
export class FootstepCadence {
  phase = 0;
  surface: FootstepSurface;
  private readonly o: Required<FootstepOptions>;
  private prevSin = 0;
  private nextFoot: -1 | 1 = -1;
  private bobAmp = 0;
  private lateral = 0;
  readonly events: FootstepEvent[] = [];

  constructor(opts: FootstepOptions = {}) {
    this.o = {
      strideWalk: opts.strideWalk ?? 1.25,
      strideSprint: opts.strideSprint ?? 1.8,
      minSpeed: opts.minSpeed ?? 0.6,
      walkSpeedRef: opts.walkSpeedRef ?? 3.4,
      sprintSpeedRef: opts.sprintSpeedRef ?? 6.2,
      defaultSurface: opts.defaultSurface ?? "concrete",
    };
    this.surface = this.o.defaultSurface;
  }

  setSurface(surface: FootstepSurface): void {
    this.surface = surface;
  }

  setSurfaceFromPosition(x: number, z: number): void {
    this.surface = surfaceAt(x, z, this.o.defaultSurface);
  }

  /** Vertical bob offset in meters (<= 0, troughs at footfalls). */
  get bob(): number {
    return -this.bobAmp * Math.abs(Math.sin(this.phase));
  }

  /** Lateral sway in meters (one full sway per stride = two steps). */
  get sway(): number {
    return this.lateral * Math.sin(this.phase);
  }

  /**
   * Advance. Returns the events emitted this frame (array is reused; consume immediately).
   */
  update(dt: number, speed: number, grounded: boolean, sliding = false): readonly FootstepEvent[] {
    this.events.length = 0;
    const step = Math.max(0, dt);
    const moving = grounded && !sliding && speed >= this.o.minSpeed;
    const sprintMix = clamp01((speed - this.o.walkSpeedRef) / Math.max(0.1, this.o.sprintSpeedRef - this.o.walkSpeedRef));
    const stride = lerp(this.o.strideWalk, this.o.strideSprint, sprintMix);
    const targetAmp = moving ? 0.018 + 0.022 * sprintMix : 0;
    this.bobAmp += (targetAmp - this.bobAmp) * dampFactor(10, step);
    this.lateral += ((moving ? 0.012 + 0.01 * sprintMix : 0) - this.lateral) * dampFactor(10, step);
    if (!moving) {
      // Settle the phase toward the nearest trough-free rest? Keep phase; just no events.
      return this.events;
    }
    // One step (half cycle? no: one zero crossing) per stride: phase advances PI per step.
    const dPhase = (speed * step * Math.PI) / stride;
    // Sub-step if a hitch would skip crossings.
    const parts = Math.max(1, Math.ceil(dPhase / (Math.PI * 0.5)));
    for (let i = 0; i < parts; i++) {
      this.phase += dPhase / parts;
      const s = Math.sin(this.phase);
      // Zero crossing of sin(phase) = trough of the vertical bob (-amp*|sin|).
      const crossed =
        this.prevSin !== 0 && ((this.prevSin < 0 && s >= 0) || (this.prevSin > 0 && s <= 0));
      if (crossed) {
        this.events.push({
          surface: this.surface,
          foot: this.nextFoot,
          intensity: clamp01(speed / this.o.sprintSpeedRef),
          sprinting: sprintMix > 0.5,
        });
        this.nextFoot = this.nextFoot === -1 ? 1 : -1;
      }
      this.prevSin = s === 0 ? (this.prevSin < 0 ? 1e-9 : -1e-9) : s;
    }
    if (this.phase > Math.PI * 200) this.phase -= Math.PI * 200;
    return this.events;
  }

  /** Emit a landing step (call on parkour "land"). */
  landEvent(impactSpeed: number): FootstepEvent {
    return { surface: this.surface, foot: this.nextFoot, intensity: clamp01(impactSpeed / 8), sprinting: false };
  }
}

// ---------------------------------------------------------------------------------------------
// 6. Weapon transition curves
// ---------------------------------------------------------------------------------------------

export interface WeaponPoseOffset {
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
  roll: number;
}

export interface WeaponTransitionOptions {
  equipDuration?: number;
  reloadDuration?: number;
  knifeDuration?: number;
  sprintOmega?: number;
  adsOmega?: number;
  reduceMotion?: boolean;
}

export class WeaponTransitions {
  readonly out: WeaponPoseOffset = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 };
  reduceMotion: boolean;
  private readonly equipDur: number;
  private reloadDur: number;
  private readonly knifeDur: number;
  private readonly sprintOmega: number;
  private readonly adsOmega: number;
  private equipT: number;
  private reloadClock = -1;
  private reloadExternal = false;
  private knifeT: number;
  private knifeSide = 1;
  private sprint: SpringState = { value: 0, velocity: 0 };
  private ads: SpringState = { value: 0, velocity: 0 };

  constructor(opts: WeaponTransitionOptions = {}) {
    this.equipDur = opts.equipDuration ?? 0.34;
    this.reloadDur = opts.reloadDuration ?? 2.0;
    this.knifeDur = opts.knifeDuration ?? 0.42;
    this.sprintOmega = opts.sprintOmega ?? 10;
    this.adsOmega = opts.adsOmega ?? 16;
    this.reduceMotion = opts.reduceMotion ?? false;
    this.equipT = this.equipDur; // start equipped
    this.knifeT = this.knifeDur;
  }

  /** Call when the active weapon changes (or on deploy). */
  startEquip(): void {
    this.equipT = 0;
    this.reloadClock = -1;
  }

  get equipping(): boolean {
    return this.equipT < this.equipDur;
  }

  /** 0..1 eased equip progress. */
  get equipProgress(): number {
    return easeOutCubic(this.equipT / this.equipDur);
  }

  /** Start an internally timed reload arc. */
  startReload(duration?: number): void {
    if (duration && duration > 0) this.reloadDur = duration;
    this.reloadClock = 0;
    this.reloadExternal = false;
  }

  startKnife(side?: -1 | 1): void {
    this.knifeT = 0;
    this.knifeSide = side ?? -this.knifeSide;
  }

  /**
   * dt seconds. sprinting/ads booleans. reloadRemaining: sim player.reloadT (seconds left) — when
   * > 0 it drives the arc from the sim clock; pass reloadTotal for normalisation.
   */
  update(dt: number, sprinting: boolean, ads: boolean, reloadRemaining = 0, reloadTotal = 0): WeaponPoseOffset {
    const step = Math.max(0, dt);
    const rm = this.reduceMotion ? 0.5 : 1;
    const o = this.out;
    o.x = 0;
    o.y = 0;
    o.z = 0;
    o.pitch = 0;
    o.yaw = 0;
    o.roll = 0;

    // Equip draw: rises from below-right with a slight roll, tiny overshoot settle.
    if (this.equipT < this.equipDur) {
      this.equipT = Math.min(this.equipDur, this.equipT + step);
      const u = this.equipT / this.equipDur;
      const e = easeOutCubic(u);
      const settle = Math.sin(u * Math.PI) * 0.0;
      o.y += (-0.22 * (1 - e) + settle) * rm;
      o.x += 0.06 * (1 - e) * rm;
      o.z += 0.05 * (1 - e);
      o.pitch += -0.75 * (1 - e) * rm;
      o.roll += 0.35 * (1 - e) * rm;
    }

    // Sprint cant (suppressed while ADS).
    springStep(this.ads, ads ? 1 : 0, this.adsOmega, 1, step);
    springStep(this.sprint, sprinting && !ads ? 1 : 0, this.sprintOmega, 1, step);
    const sp = this.sprint.value * (1 - this.ads.value);
    o.x += 0.03 * sp * rm;
    o.y += -0.05 * sp * rm;
    o.z += 0.04 * sp;
    o.pitch += -0.42 * sp * rm;
    o.yaw += 0.38 * sp * rm;
    o.roll += -0.3 * sp * rm;

    // Reload arc: down, tilt, back up. Driven by sim reloadT when provided.
    let rp = -1;
    if (reloadRemaining > 0 && reloadTotal > 0) {
      rp = clamp01(1 - reloadRemaining / reloadTotal);
      this.reloadExternal = true;
    } else if (this.reloadClock >= 0 && !this.reloadExternal) {
      this.reloadClock += step;
      rp = clamp01(this.reloadClock / this.reloadDur);
      if (this.reloadClock >= this.reloadDur) this.reloadClock = -1;
    } else if (this.reloadExternal && reloadRemaining <= 0) {
      this.reloadExternal = false;
    }
    if (rp >= 0) {
      // Asymmetric arc: quick drop (0..0.3), hold/work (0.3..0.7), smooth return with small flick.
      let a: number;
      if (rp < 0.3) a = easeOutCubic(rp / 0.3);
      else if (rp < 0.7) a = 1;
      else a = 1 - easeInOutCubic((rp - 0.7) / 0.3);
      const flick = rp > 0.85 ? Math.sin(((rp - 0.85) / 0.15) * Math.PI) * 0.012 : 0;
      o.y += (-0.11 * a + flick) * rm;
      o.z += 0.03 * a;
      o.pitch += -0.35 * a * rm;
      o.roll += 0.55 * a * rm;
      o.x += 0.02 * a * rm;
    }

    // Knife lunge: anticipation pull-back, fast slash across, ease back.
    if (this.knifeT < this.knifeDur) {
      this.knifeT = Math.min(this.knifeDur, this.knifeT + step);
      const u = this.knifeT / this.knifeDur;
      const side = this.knifeSide;
      let swing: number; // -0.3 anticipation .. 1 full slash .. 0
      let fwd: number;
      if (u < 0.18) {
        const k = easeOutCubic(u / 0.18);
        swing = -0.3 * k;
        fwd = -0.03 * k;
      } else if (u < 0.45) {
        const k = easeOutCubic((u - 0.18) / 0.27);
        swing = lerp(-0.3, 1, k);
        fwd = lerp(-0.03, 0.14, k);
      } else {
        const k = easeInOutCubic((u - 0.45) / 0.55);
        swing = 1 - k;
        fwd = 0.14 * (1 - k);
      }
      o.x += -0.12 * swing * side * rm;
      o.y += -0.03 * Math.max(0, swing) * rm;
      o.z += -fwd;
      o.yaw += 0.6 * swing * side * rm;
      o.roll += -0.7 * swing * side * rm;
      o.pitch += 0.15 * Math.max(0, swing) * rm;
    }
    return o;
  }
}

// ---------------------------------------------------------------------------------------------
// Facade: one object the renderer/main loop can own
// ---------------------------------------------------------------------------------------------

export interface JuiceOptions {
  reduceMotion?: boolean;
  shakeIntensity?: number;
}

export class JuiceController {
  readonly shake: TraumaShake;
  readonly hitstop: Hitstop;
  readonly camera: CameraFeel;
  readonly footsteps: FootstepCadence;
  readonly weapon: WeaponTransitions;
  private reduce: boolean;

  constructor(opts: JuiceOptions = {}) {
    this.reduce = opts.reduceMotion ?? false;
    this.shake = new TraumaShake({ reduceMotion: this.reduce, intensity: opts.shakeIntensity ?? 1 });
    this.hitstop = new Hitstop({ reduceMotion: this.reduce });
    this.camera = new CameraFeel({ reduceMotion: this.reduce });
    this.footsteps = new FootstepCadence();
    this.weapon = new WeaponTransitions({ reduceMotion: this.reduce });
  }

  get reduceMotion(): boolean {
    return this.reduce;
  }

  setReduceMotion(on: boolean): void {
    this.reduce = on;
    this.shake.reduceMotion = on;
    this.hitstop.reduceMotion = on;
    this.camera.reduceMotion = on;
    this.weapon.reduceMotion = on;
  }
}
