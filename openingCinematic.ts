// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — 8-second skippable opening cinematic.
 *
 * 100% real-time, zero video files: a camera spline (centripetal Catmull-Rom positions +
 * quintic-smoothed orientation), emergency strobe, fog/vignette cues, cinema letterbox
 * and audio cue events. Pure TypeScript with no Three.js import — it writes plain numbers
 * into any camera-like object (THREE.PerspectiveCamera works directly).
 *
 * Coordinate convention matches the game renderer (src/render/gameRenderer.ts):
 * camera.rotation.order = "YXZ", rotation.y = yaw, rotation.x = pitch,
 * forward = (-sin(yaw), 0, -cos(yaw)), eye height 1.62 m.
 *
 * Timeline (8.0 s):
 *   0.0–2.2  low creeping dolly down the dark corridor, amber/red strobe on wet concrete
 *   2.2–4.8  slow tilt-up revealing the locked landmark (containment door / marquee / rocket / lighthouse)
 *   4.8–6.6  shadow flicker, distant horde stir, containment breach red flash
 *   6.6–8.0  whip-zoom landing exactly at the player spawn pose; letterbox retracts to 0
 *
 * No timers are used anywhere: everything is driven by update(dt), so skip/stop can
 * never leave a stale timeout behind.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type CinematicMapId =
  | "umbra-9"
  | "keno-der-toten"
  | "voron-cosmodrome"
  | "ironwake-ward"
  | "blackmoor-rock"
  | "mirelight-outpost";

export type CinematicCueId = "klaxon" | "sub_boom" | "door_slam" | "breach_roar" | "transition_whoosh";

export type CinematicPhase = "idle" | "dolly" | "reveal" | "breach" | "whip" | "done";

/** Player spawn pose the cinematic must hand off to. Eye height defaults to 1.62. */
export interface SpawnPose {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch?: number;
  readonly fov?: number;
  readonly eyeHeight?: number;
}

/** Camera output for one frame. Angles in radians, FOV vertical degrees. */
export interface CinematicCameraFrame {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  fov: number;
}

/** Full visual state for one frame (camera + post/overlay cues). */
export interface CinematicFrame extends CinematicCameraFrame {
  time: number;
  phase: CinematicPhase;
  /** 0..1 strobe intensity (emergency amber/red pulse). */
  strobe: number;
  /** Strobe colour as 0xRRGGBB. */
  strobeColor: number;
  /** 0..1 red containment-breach flash. */
  breachFlash: number;
  /** 0..1 shadow flicker darkness (multiply onto scene exposure). */
  shadowFlicker: number;
  /** 0..1 distant horde silhouette activity (drive horde anim / emissive eyes). */
  hordeStir: number;
  /** 0..1 extra fog density multiplier cue (1 = preset fog, fades to gameplay). */
  fogBoost: number;
  /** 0..1 vignette strength. */
  vignette: number;
  /** 0..1 letterbox bar amount (1 = full cinema bars, 0 = retracted). */
  letterbox: number;
  /** 0..1 motion-blur / radial streak hint for the whip. */
  whipBlur: number;
  /** 0..1 stinger audio gain hint (drops during skip fade). */
  stingerGain: number;
  done: boolean;
}

export interface CinematicCueEvent {
  readonly id: CinematicCueId;
  /** Storyboard time the cue belongs to. */
  readonly cueTime: number;
  /** Timeline time at which it fired. */
  readonly firedAt: number;
}

export interface LandmarkCue {
  /** Landmark revealed during the 2.2–4.8 s tilt-up. */
  readonly name: string;
  /** Landmark position in spawn-local metres: right, up, forward. */
  readonly local: readonly [number, number, number];
}

export interface MapCinematicPreset {
  readonly id: CinematicMapId;
  readonly name: string;
  readonly landmark: LandmarkCue;
  /** Default spawn from the Phase 3 map data (host may override with the live spawn). */
  readonly defaultSpawn: Required<SpawnPose>;
  /** Strobe colours [primary, secondary]. */
  readonly strobeColors: readonly [number, number];
  /** Base fog boost for the map (0..1). */
  readonly fog: number;
  /** Dolly scale — tighter maps use a shorter dolly. */
  readonly dollyScale: number;
  /** Lateral sway sign/amount. */
  readonly sway: number;
  /** Start camera height above floor (m). */
  readonly lowHeight: number;
}

/** Minimal camera shape satisfied by THREE.PerspectiveCamera. */
export interface CameraLike {
  position: { set(x: number, y: number, z: number): unknown };
  rotation: { order: string; set(x: number, y: number, z: number, order?: string): unknown };
  fov: number;
  updateProjectionMatrix(): void;
}

/** Minimal HUD shape satisfied by CinematicHud from cinematicHud.ts. */
export interface CinematicHudLike {
  setLetterbox(amount: number): void;
  setVisible(visible: boolean): void;
}

export interface OpeningCinematicOptions {
  mapId?: CinematicMapId;
  /** Live player spawn; defaults to the map preset's default spawn. */
  spawn?: SpawnPose;
  onCue?: (cue: CinematicCueEvent) => void;
  /** Called exactly once when the cinematic finishes or is skipped. */
  onComplete?: (reason: "finished" | "skipped", pose: CinematicCameraFrame) => void;
  hud?: CinematicHudLike;
  /** Seconds the stinger gain takes to fade out on skip. Default 0.18. */
  skipFadeSeconds?: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const CINEMATIC_DURATION = 8.0;
export const DEFAULT_EYE_HEIGHT = 1.62;
export const DEFAULT_FOV = 72;

export const STORYBOARD = {
  dollyEnd: 2.2,
  revealEnd: 4.8,
  breachEnd: 6.6,
  end: 8.0,
} as const;

export const CUE_SCHEDULE: ReadonlyArray<{ readonly id: CinematicCueId; readonly time: number }> = [
  { id: "sub_boom", time: 0.05 },
  { id: "klaxon", time: 2.2 },
  { id: "door_slam", time: 3.6 },
  { id: "breach_roar", time: 4.8 },
  { id: "transition_whoosh", time: 6.6 },
];

const ALL_MAP_IDS: readonly CinematicMapId[] = [
  "umbra-9",
  "keno-der-toten",
  "voron-cosmodrome",
  "ironwake-ward",
  "blackmoor-rock",
  "mirelight-outpost",
];

function spawn(x: number, z: number, yaw: number): Required<SpawnPose> {
  return { x, z, yaw, pitch: 0, fov: DEFAULT_FOV, eyeHeight: DEFAULT_EYE_HEIGHT };
}

export const MAP_CINEMATIC_PRESETS: Readonly<Record<CinematicMapId, MapCinematicPreset>> = {
  "umbra-9": {
    id: "umbra-9",
    name: "Umbra-9 Containment Facility",
    landmark: { name: "Locked Containment Door — Containment Bay", local: [0, 2.6, 9.0] },
    defaultSpawn: spawn(0, 4, 0),
    strobeColors: [0xffa028, 0xff2418],
    fog: 0.55,
    dollyScale: 1.0,
    sway: 0.35,
    lowHeight: 0.42,
  },
  "keno-der-toten": {
    id: "keno-der-toten",
    name: "Keno Der Toten",
    landmark: { name: "Decayed Cinema Marquee — Grand Lobby", local: [0, 5.2, 8.5] },
    defaultSpawn: spawn(0, -6.2, 0),
    strobeColors: [0xffb43a, 0xd8182a],
    fog: 0.4,
    dollyScale: 0.95,
    sway: -0.4,
    lowHeight: 0.38,
  },
  "voron-cosmodrome": {
    id: "voron-cosmodrome",
    name: "Voron Cosmodrome",
    landmark: { name: "Frost-Covered Rocket & Launch Gantry", local: [0, 14.0, 22.0] },
    defaultSpawn: spawn(0, 0, 0),
    strobeColors: [0xff8c1a, 0xff3020],
    fog: 0.75,
    dollyScale: 1.15,
    sway: 0.3,
    lowHeight: 0.36,
  },
  "ironwake-ward": {
    id: "ironwake-ward",
    name: "Ironwake Ward",
    landmark: { name: "Barred Ward Gate — Reception Rotunda", local: [0, 3.0, 8.0] },
    defaultSpawn: spawn(0, -4.5, 0),
    strobeColors: [0xffc050, 0xe02020],
    fog: 0.5,
    dollyScale: 0.9,
    sway: -0.3,
    lowHeight: 0.4,
  },
  "blackmoor-rock": {
    id: "blackmoor-rock",
    name: "Blackmoor Rock",
    landmark: { name: "Sweeping Lighthouse Silhouette", local: [6.0, 16.0, 20.0] },
    defaultSpawn: spawn(0, 0, 0),
    strobeColors: [0xffe0a0, 0xff2a1c],
    fog: 0.7,
    dollyScale: 1.05,
    sway: 0.45,
    lowHeight: 0.4,
  },
  "mirelight-outpost": {
    id: "mirelight-outpost",
    name: "Mirelight Outpost",
    landmark: { name: "Zipline Gate Tower Silhouette", local: [-3.0, 7.0, 12.0] },
    defaultSpawn: spawn(0, -2.0, 0),
    strobeColors: [0xd8ff70, 0xff3a1a],
    fog: 0.85,
    dollyScale: 0.9,
    sway: -0.35,
    lowHeight: 0.45,
  },
};

export function isCinematicMapId(id: string): id is CinematicMapId {
  return (ALL_MAP_IDS as readonly string[]).includes(id);
}

export function getMapCinematicPreset(id: string | undefined): MapCinematicPreset {
  if (id !== undefined && isCinematicMapId(id)) return MAP_CINEMATIC_PRESETS[id];
  return MAP_CINEMATIC_PRESETS["umbra-9"];
}

export function listCinematicMapIds(): readonly CinematicMapId[] {
  return ALL_MAP_IDS;
}

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Quintic smootherstep: zero 1st and 2nd derivatives at both ends. */
export function smootherstep(t: number): number {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function finite(v: number | undefined, fallback: number): number {
  return v !== undefined && Number.isFinite(v) ? v : fallback;
}

interface Key {
  t: number;
  /** World position. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  fov: number;
}

/** Centripetal Catmull-Rom (alpha = 0.5) on one scalar channel. */
function centripetal(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const d = (a: number, b: number): number => Math.sqrt(Math.abs(b - a)) || 0;
  // Use distance in the segment's parameter only as a stabiliser; fall back to uniform
  // when points coincide.
  let t0 = 0;
  let t1 = t0 + Math.max(d(p0, p1), 1e-3);
  let t2 = t1 + Math.max(d(p1, p2), 1e-3);
  let t3 = t2 + Math.max(d(p2, p3), 1e-3);
  const tt = t1 + (t2 - t1) * u;
  const a1 = ((t1 - tt) / (t1 - t0)) * p0 + ((tt - t0) / (t1 - t0)) * p1;
  const a2 = ((t2 - tt) / (t2 - t1)) * p1 + ((tt - t1) / (t2 - t1)) * p2;
  const a3 = ((t3 - tt) / (t3 - t2)) * p2 + ((tt - t2) / (t3 - t2)) * p3;
  const b1 = ((t2 - tt) / (t2 - t0)) * a1 + ((tt - t0) / (t2 - t0)) * a2;
  const b2 = ((t3 - tt) / (t3 - t1)) * a2 + ((tt - t1) / (t3 - t1)) * a3;
  return ((t2 - tt) / (t2 - t1)) * b1 + ((tt - t1) / (t2 - t1)) * b2;
}

// ---------------------------------------------------------------------------
// Path construction
// ---------------------------------------------------------------------------

interface ResolvedSpawn {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fov: number;
}

function resolveSpawn(preset: MapCinematicPreset, s: SpawnPose | undefined): ResolvedSpawn {
  const d = preset.defaultSpawn;
  return {
    x: finite(s?.x, d.x),
    y: finite(s?.eyeHeight, d.eyeHeight),
    z: finite(s?.z, d.z),
    yaw: finite(s?.yaw, d.yaw),
    pitch: finite(s?.pitch, d.pitch),
    fov: finite(s?.fov, d.fov),
  };
}

/** Build world-space keyframes. Positions are spawn-local (right, up, forward). */
function buildKeys(preset: MapCinematicPreset, sp: ResolvedSpawn): Key[] {
  const fx = -Math.sin(sp.yaw);
  const fz = -Math.cos(sp.yaw);
  const rx = Math.cos(sp.yaw);
  const rz = -Math.sin(sp.yaw);
  const ds = preset.dollyScale;
  const sw = preset.sway;
  const low = preset.lowHeight;
  const lm = preset.landmark.local;

  const mk = (
    t: number,
    right: number,
    y: number,
    fwd: number,
    yawOff: number,
    pitch: number,
    fov: number,
    roll = 0,
  ): Key => ({
    t,
    x: sp.x + rx * right + fx * fwd,
    y,
    z: sp.z + rz * right + fz * fwd,
    yaw: sp.yaw + yawOff,
    pitch,
    roll,
    fov,
  });

  // Landmark direction from the reveal camera position.
  const revealRight = sw * 0.25;
  const revealFwd = -4.6 * ds;
  const revealY = low + 0.06;
  const dxL = lm[0] - revealRight;
  const dyL = lm[1] - revealY;
  const dzL = lm[2] - revealFwd;
  const horiz = Math.hypot(dxL, dzL) || 1;
  const lmYawOff = wrapAngle(Math.atan2(-dxL, dzL));
  const lmPitch = Math.atan2(dyL, horiz);
  const lookPitch = Math.min(0.62, Math.max(0.22, lmPitch * 0.85));

  const keys: Key[] = [
    // Dolly: low, looking slightly down at the wet floor, creeping forward.
    mk(0.0, -sw * 1.2, low, -7.6 * ds, sw * 0.18, -0.2, sp.fov - 12),
    mk(1.1, -sw * 0.6, low - 0.03, -6.2 * ds, sw * 0.1, -0.16, sp.fov - 12),
    mk(2.2, revealRight, revealY, revealFwd, 0, -0.1, sp.fov - 10),
    // Reveal: slow tilt up toward the landmark.
    mk(3.5, revealRight, revealY + 0.12, revealFwd + 0.35 * ds, lmYawOff * 0.6, lookPitch * 0.55, sp.fov - 8),
    mk(4.8, revealRight, revealY + 0.22, revealFwd + 0.6 * ds, lmYawOff, lookPitch, sp.fov - 6),
    // Breach: hold, slight drift, landmark framed, horde stirs in the dark.
    mk(5.7, revealRight - sw * 0.2, revealY + 0.3, revealFwd + 0.8 * ds, lmYawOff * 0.8, lookPitch * 0.8, sp.fov - 4),
    mk(6.6, revealRight * 0.5, lerp(revealY + 0.3, sp.y, 0.35), lerp(revealFwd + 0.8 * ds, 0, 0.25), lmYawOff * 0.35, lookPitch * 0.3, sp.fov + 10),
    // Whip: accelerate back into the player's eyes.
    mk(7.3, 0, lerp(revealY, sp.y, 0.8), lerp(revealFwd, 0, 0.75), lmYawOff * 0.08, lerp(lookPitch * 0.3, sp.pitch, 0.8), sp.fov + 6, 0),
    mk(8.0, 0, sp.y, 0, 0, sp.pitch, sp.fov, 0),
  ];
  return keys;
}

function sampleKeys(keys: readonly Key[], time: number, out: CinematicCameraFrame): void {
  const n = keys.length;
  const first = keys[0];
  const last = keys[n - 1];
  if (!first || !last) return;
  if (time <= first.t) {
    writeKey(first, out);
    return;
  }
  if (time >= last.t) {
    writeKey(last, out);
    return;
  }
  let i = 0;
  while (i < n - 2) {
    const k = keys[i + 1];
    if (!k || time < k.t) break;
    i++;
  }
  const k1 = keys[i];
  const k2 = keys[i + 1];
  if (!k1 || !k2) return;
  const k0 = keys[i - 1] ?? k1;
  const k3 = keys[i + 2] ?? k2;
  const u = (time - k1.t) / (k2.t - k1.t);

  // Position: centripetal Catmull-Rom, parameter eased with a mild smoothstep to
  // keep the creep slow and the whip fast without stalling at interior keys.
  out.x = centripetal(k0.x, k1.x, k2.x, k3.x, u);
  out.y = centripetal(k0.y, k1.y, k2.y, k3.y, u);
  out.z = centripetal(k0.z, k1.z, k2.z, k3.z, u);

  // Orientation: cubic Hermite through key values using Catmull-Rom tangents in
  // time, blended toward smootherstep for gentle ease. Yaw is unwrapped.
  const e = lerp(u, smootherstep(u), 0.65);
  out.yaw = hermiteAngle(k0, k1, k2, k3, e, "yaw");
  out.pitch = hermiteScalar(k0, k1, k2, k3, e, "pitch");
  out.roll = hermiteScalar(k0, k1, k2, k3, e, "roll");
  out.fov = hermiteScalar(k0, k1, k2, k3, e, "fov");
}

type Channel = "yaw" | "pitch" | "roll" | "fov";

function hermiteScalar(k0: Key, k1: Key, k2: Key, k3: Key, u: number, c: Channel): number {
  const dt12 = k2.t - k1.t;
  const m1 = ((k2[c] - k0[c]) / Math.max(1e-6, k2.t - k0.t)) * dt12;
  const m2 = ((k3[c] - k1[c]) / Math.max(1e-6, k3.t - k1.t)) * dt12;
  return hermite(k1[c], k2[c], m1, m2, u);
}

function hermiteAngle(k0: Key, k1: Key, k2: Key, k3: Key, u: number, c: Channel): number {
  const a1 = k1[c];
  const a0 = a1 + wrapAngle(k0[c] - a1);
  const a2 = a1 + wrapAngle(k2[c] - a1);
  const a3 = a2 + wrapAngle(k3[c] - a2);
  const dt12 = k2.t - k1.t;
  const m1 = ((a2 - a0) / Math.max(1e-6, k2.t - k0.t)) * dt12;
  const m2 = ((a3 - a1) / Math.max(1e-6, k3.t - k1.t)) * dt12;
  return hermite(a1, a2, m1, m2, u);
}

function hermite(p1: number, p2: number, m1: number, m2: number, u: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  return h00 * p1 + h10 * m1 + h01 * p2 + h11 * m2;
}

function writeKey(k: Key, out: CinematicCameraFrame): void {
  out.x = k.x;
  out.y = k.y;
  out.z = k.z;
  out.yaw = k.yaw;
  out.pitch = k.pitch;
  out.roll = k.roll;
  out.fov = k.fov;
}

// ---------------------------------------------------------------------------
// Overlay curves
// ---------------------------------------------------------------------------

function phaseAt(t: number): CinematicPhase {
  if (t >= CINEMATIC_DURATION) return "done";
  if (t < STORYBOARD.dollyEnd) return "dolly";
  if (t < STORYBOARD.revealEnd) return "reveal";
  if (t < STORYBOARD.breachEnd) return "breach";
  return "whip";
}

/** Deterministic pseudo-random flicker in [0,1] from a step index. */
function hash01(i: number): number {
  let x = Math.imul(i | 0, 0x27d4eb2d) ^ 0x165667b1;
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function strobeAt(t: number): number {
  // ~1.35 Hz double-pulse, stronger during dolly & breach, fades out in the whip.
  const period = 0.74;
  const ph = (t % period) / period;
  const p1 = Math.exp(-ph * 9);
  const p2 = ph > 0.22 ? Math.exp(-(ph - 0.22) * 11) * 0.7 : 0;
  let env = 1;
  if (t >= 2.2 && t < 4.8) env = 0.55;
  if (t >= 4.8 && t < 6.6) env = 1.0;
  if (t >= 6.6) env = 1 - smootherstep((t - 6.6) / 1.0);
  return clamp01(Math.max(p1, p2) * env);
}

function breachFlashAt(t: number): number {
  if (t < 4.8 || t >= 6.6) return 0;
  const a = t - 4.8;
  const f1 = Math.exp(-a * 5.0);
  const f2 = a > 0.9 ? Math.exp(-(a - 0.9) * 6.0) * 0.6 : 0;
  const fade = 1 - smootherstep((t - 6.0) / 0.6);
  return clamp01(Math.max(f1, f2) * fade);
}

function shadowFlickerAt(t: number): number {
  if (t < 4.8 || t >= 6.6) return 0;
  const step = Math.floor((t - 4.8) * 18);
  const r = hash01(step);
  const env = Math.sin(clamp01((t - 4.8) / 1.8) * Math.PI);
  return clamp01((r > 0.45 ? (r - 0.45) * 1.6 : 0) * env);
}

function hordeStirAt(t: number): number {
  if (t < 4.6) return 0;
  if (t < 6.6) return smootherstep((t - 4.6) / 1.6);
  return 1 - smootherstep((t - 6.6) / 1.2);
}

function letterboxAt(t: number): number {
  if (t <= 0) return 0;
  if (t < 0.35) return smootherstep(t / 0.35);
  if (t < 6.6) return 1;
  if (t >= 8.0) return 0;
  return 1 - smootherstep((t - 6.6) / 1.4);
}

function whipBlurAt(t: number): number {
  if (t < 6.6 || t >= 8.0) return 0;
  const u = (t - 6.6) / 1.4;
  return Math.sin(u * Math.PI);
}

// ---------------------------------------------------------------------------
// OpeningCinematic
// ---------------------------------------------------------------------------

export class OpeningCinematic {
  private preset: MapCinematicPreset;
  private spawnPose: ResolvedSpawn;
  private keys: Key[];
  private readonly onCue: ((cue: CinematicCueEvent) => void) | undefined;
  private readonly onComplete:
    | ((reason: "finished" | "skipped", pose: CinematicCameraFrame) => void)
    | undefined;
  private hud: CinematicHudLike | undefined;
  private readonly skipFadeSeconds: number;

  private time = 0;
  private playing = false;
  private finished = false;
  private wasSkipped = false;
  private completedNotified = false;
  private nextCue = 0;
  private skipFade = 0; // remaining skip-fade seconds (visual/audio hint only)
  private detachInputs: (() => void) | null = null;
  private readonly fired: CinematicCueEvent[] = [];
  private readonly frame: CinematicFrame;

  constructor(options: OpeningCinematicOptions = {}) {
    this.preset = getMapCinematicPreset(options.mapId);
    this.spawnPose = resolveSpawn(this.preset, options.spawn);
    this.keys = buildKeys(this.preset, this.spawnPose);
    this.onCue = options.onCue;
    this.onComplete = options.onComplete;
    this.hud = options.hud;
    this.skipFadeSeconds = Math.max(0, finite(options.skipFadeSeconds, 0.18));
    this.frame = this.makeFrame();
  }

  private makeFrame(): CinematicFrame {
    return {
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
      fov: DEFAULT_FOV,
      time: 0,
      phase: "idle",
      strobe: 0,
      strobeColor: this.preset.strobeColors[0],
      breachFlash: 0,
      shadowFlicker: 0,
      hordeStir: 0,
      fogBoost: 0,
      vignette: 0,
      letterbox: 0,
      whipBlur: 0,
      stingerGain: 1,
      done: false,
    };
  }

  get mapId(): CinematicMapId {
    return this.preset.id;
  }

  get currentTime(): number {
    return this.time;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** True once the cinematic finished naturally or was skipped. */
  get done(): boolean {
    return this.finished;
  }

  get skipped(): boolean {
    return this.wasSkipped;
  }

  get firedCues(): readonly CinematicCueEvent[] {
    return this.fired;
  }

  /** Exact player-eye handoff pose. */
  get spawnCameraPose(): CinematicCameraFrame {
    const s = this.spawnPose;
    return { x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch, roll: 0, fov: s.fov };
  }

  /** Landmark world position for this run (e.g. to aim a prop light). */
  get landmarkWorld(): { name: string; x: number; y: number; z: number } {
    const sp = this.spawnPose;
    const fx = -Math.sin(sp.yaw);
    const fz = -Math.cos(sp.yaw);
    const rx = Math.cos(sp.yaw);
    const rz = -Math.sin(sp.yaw);
    const [r, u, f] = this.preset.landmark.local;
    return { name: this.preset.landmark.name, x: sp.x + rx * r + fx * f, y: u, z: sp.z + rz * r + fz * f };
  }

  setHud(hud: CinematicHudLike | undefined): void {
    this.hud = hud;
  }

  /** Reconfigure map/spawn (safe between runs). */
  configure(mapId: CinematicMapId | undefined, spawnOverride?: SpawnPose): void {
    this.preset = getMapCinematicPreset(mapId ?? this.preset.id);
    this.spawnPose = resolveSpawn(this.preset, spawnOverride);
    this.keys = buildKeys(this.preset, this.spawnPose);
  }

  /** Start (or restart) the cinematic from 0.0 s. Safe to call repeatedly. */
  play(spawnOverride?: SpawnPose, mapId?: CinematicMapId): CinematicFrame {
    if (spawnOverride || mapId) this.configure(mapId, spawnOverride);
    this.time = 0;
    this.playing = true;
    this.finished = false;
    this.wasSkipped = false;
    this.completedNotified = false;
    this.nextCue = 0;
    this.skipFade = 0;
    this.fired.length = 0;
    this.hud?.setVisible(true);
    this.evaluate(this.frame);
    this.syncHud();
    return this.frame;
  }

  /** Advance by dt seconds. Returns the current frame (also after completion). */
  update(dt: number): CinematicFrame {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this.playing) {
      this.time = Math.min(CINEMATIC_DURATION, this.time + step);
      this.fireDueCues();
      if (this.time >= CINEMATIC_DURATION) {
        this.playing = false;
        this.finished = true;
        this.complete("finished");
      }
    } else if (this.skipFade > 0) {
      this.skipFade = Math.max(0, this.skipFade - step);
    }
    this.evaluate(this.frame);
    this.syncHud();
    return this.frame;
  }

  /**
   * Instantly cancel the timeline and hand off to the exact spawn pose.
   * Idempotent; safe before play, during play and after completion.
   */
  skip(): CinematicFrame {
    if (this.playing) {
      this.playing = false;
      this.finished = true;
      this.wasSkipped = true;
      this.nextCue = CUE_SCHEDULE.length; // drop every remaining cue
      this.skipFade = this.skipFadeSeconds;
      this.complete("skipped");
    }
    this.evaluate(this.frame);
    this.syncHud();
    return this.frame;
  }

  /** Stop and reset to idle (letterbox 0, spawn pose). Detaches nothing. */
  stop(): void {
    this.playing = false;
    this.finished = false;
    this.wasSkipped = false;
    this.time = 0;
    this.nextCue = CUE_SCHEDULE.length;
    this.skipFade = 0;
    this.hud?.setVisible(false);
  }

  private complete(reason: "finished" | "skipped"): void {
    if (this.completedNotified) return;
    this.completedNotified = true;
    this.onComplete?.(reason, this.spawnCameraPose);
  }

  private fireDueCues(): void {
    while (this.nextCue < CUE_SCHEDULE.length) {
      const c = CUE_SCHEDULE[this.nextCue];
      if (!c || c.time > this.time + 1e-9) break;
      this.nextCue++;
      const ev: CinematicCueEvent = { id: c.id, cueTime: c.time, firedAt: this.time };
      this.fired.push(ev);
      this.onCue?.(ev);
    }
  }

  private writeHandoff(f: CinematicFrame): void {
    const s = this.spawnPose;
    f.x = s.x;
    f.y = s.y;
    f.z = s.z;
    f.yaw = s.yaw;
    f.pitch = s.pitch;
    f.roll = 0;
    f.fov = s.fov;
    f.strobe = 0;
    f.breachFlash = 0;
    f.shadowFlicker = 0;
    f.hordeStir = 0;
    f.fogBoost = 0;
    f.vignette = 0;
    f.letterbox = 0;
    f.whipBlur = 0;
  }

  private evaluate(f: CinematicFrame): void {
    if (!this.playing) {
      this.writeHandoff(f);
      if (this.finished) {
        f.time = this.wasSkipped ? this.time : CINEMATIC_DURATION;
        f.phase = "done";
        f.stingerGain = this.wasSkipped && this.skipFadeSeconds > 0 ? clamp01(this.skipFade / this.skipFadeSeconds) : this.wasSkipped ? 0 : 1;
        f.done = true;
      } else {
        f.time = 0;
        f.phase = "idle";
        f.stingerGain = 1;
        f.done = false;
      }
      return;
    }

    const t = this.time;
    sampleKeys(this.keys, t, f);
    f.time = t;
    f.phase = phaseAt(t);

    // Breach handheld shake (zero at 4.8 and 6.6 so joins stay smooth).
    if (t > 4.8 && t < 6.6) {
      const env = Math.sin(((t - 4.8) / 1.8) * Math.PI);
      f.yaw += Math.sin(t * 47.0) * 0.006 * env;
      f.pitch += Math.sin(t * 39.0 + 1.3) * 0.005 * env;
      f.roll += Math.sin(t * 23.0) * 0.012 * env;
    }
    // Dolly creep: subtle handheld bob.
    if (t < 2.2) {
      f.y += Math.sin(t * 5.2) * 0.012;
      f.roll += Math.sin(t * 2.6) * 0.006;
    }

    const strobe = strobeAt(t);
    f.strobe = strobe;
    const alt = Math.floor(t / 0.74) % 2 === 1;
    f.strobeColor = alt ? this.preset.strobeColors[1] : this.preset.strobeColors[0];
    f.breachFlash = breachFlashAt(t);
    f.shadowFlicker = shadowFlickerAt(t);
    f.hordeStir = hordeStirAt(t);
    const tail = t >= 6.6 ? 1 - smootherstep((t - 6.6) / 1.4) : 1;
    f.fogBoost = clamp01((this.preset.fog + strobe * 0.1) * tail);
    f.vignette = clamp01((0.55 + f.shadowFlicker * 0.3 + f.breachFlash * 0.2) * tail);
    f.letterbox = letterboxAt(t);
    f.whipBlur = whipBlurAt(t);
    f.stingerGain = 1;
    f.done = false;
  }

  private syncHud(): void {
    const hud = this.hud;
    if (!hud) return;
    hud.setLetterbox(this.frame.letterbox);
    if (this.frame.done) hud.setVisible(false);
  }

  /** Write the current frame into a Three.js camera (rotation order YXZ). */
  applyToCamera(camera: CameraLike, frame: CinematicCameraFrame = this.frame): void {
    camera.position.set(frame.x, frame.y, frame.z);
    camera.rotation.order = "YXZ";
    camera.rotation.set(frame.pitch, frame.yaw, frame.roll, "YXZ");
    if (camera.fov !== frame.fov) {
      camera.fov = frame.fov;
      camera.updateProjectionMatrix();
    }
  }

  get currentFrame(): Readonly<CinematicFrame> {
    return this.frame;
  }

  /**
   * Bind skip inputs: keyboard Space/Enter/Escape, touch/click on the skip button,
   * gamepad A (0) / B (1) / Start (9). Gamepad is edge-triggered from pollGamepad(),
   * which update() calls automatically when a navigator is present.
   */
  attachSkipInputs(options: SkipInputOptions = {}): () => void {
    this.detachInputs?.();
    const onSkip = (): void => {
      if (this.playing) {
        this.skip();
        options.onSkipped?.();
      }
    };
    const keyTarget: EventTarget | undefined =
      options.keyboardTarget ?? (typeof window !== "undefined" ? window : undefined);
    const onKey = (ev: Event): void => {
      const k = ev as KeyboardEvent;
      if (k.repeat) return;
      if (k.code === "Space" || k.key === " " || k.key === "Enter" || k.key === "Escape" || k.code === "Escape") {
        if (this.playing) k.preventDefault?.();
        onSkip();
      }
    };
    keyTarget?.addEventListener("keydown", onKey);

    const btn = options.skipButton;
    const onTap = (ev: Event): void => {
      ev.preventDefault?.();
      onSkip();
    };
    btn?.addEventListener("pointerdown", onTap);
    btn?.addEventListener("click", onTap);

    this.pollSkip = (): void => {
      const pads = options.getGamepads
        ? options.getGamepads()
        : typeof navigator !== "undefined" && typeof navigator.getGamepads === "function"
          ? navigator.getGamepads()
          : [];
      let pressed = false;
      for (const p of pads) {
        if (!p) continue;
        for (const idx of [0, 1, 9]) {
          if (p.buttons[idx]?.pressed) pressed = true;
        }
      }
      if (pressed && !this.padWasPressed) onSkip();
      this.padWasPressed = pressed;
    };

    const detach = (): void => {
      keyTarget?.removeEventListener("keydown", onKey);
      btn?.removeEventListener("pointerdown", onTap);
      btn?.removeEventListener("click", onTap);
      this.pollSkip = null;
      if (this.detachInputs === detach) this.detachInputs = null;
    };
    this.detachInputs = detach;
    return detach;
  }

  private pollSkip: (() => void) | null = null;
  private padWasPressed = false;

  /** Poll gamepad skip buttons (called automatically by tick()). */
  pollGamepad(): void {
    this.pollSkip?.();
  }

  /** Convenience: poll inputs then advance. */
  tick(dt: number): CinematicFrame {
    this.pollSkip?.();
    return this.update(dt);
  }

  /** Remove skip listeners. */
  dispose(): void {
    this.detachInputs?.();
    this.detachInputs = null;
    this.stop();
    this.hud = undefined;
  }
}

export interface SkipInputOptions {
  keyboardTarget?: EventTarget;
  skipButton?: EventTarget;
  getGamepads?: () => ReadonlyArray<Gamepad | null>;
  onSkipped?: () => void;
}

/** Stateless sampler: camera pose for a map at time t (used for previews/tests). */
export function sampleCinematicPose(
  mapId: CinematicMapId,
  time: number,
  spawnOverride?: SpawnPose,
): CinematicCameraFrame {
  const preset = getMapCinematicPreset(mapId);
  const sp = resolveSpawn(preset, spawnOverride);
  const keys = buildKeys(preset, sp);
  const out: CinematicCameraFrame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 0 };
  const t = Math.max(0, Math.min(CINEMATIC_DURATION, finite(time, 0)));
  if (t >= CINEMATIC_DURATION) {
    out.x = sp.x;
    out.y = sp.y;
    out.z = sp.z;
    out.yaw = sp.yaw;
    out.pitch = sp.pitch;
    out.fov = sp.fov;
    return out;
  }
  sampleKeys(keys, t, out);
  return out;
}
