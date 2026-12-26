// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — perfMonitor.ts
 * Lightweight, zero-allocation-in-hot-loop runtime performance governor for Three.js WebGL2.
 *
 * Contents
 *   - PerfMonitor          rolling frame-time stats (p50, p95, 1% low, worst hitch), renderer.info counters,
 *                          memory warnings, refresh-rate detection (60 vs 120 Hz ProMotion)
 *   - ResolutionGovernor   adaptive dynamic resolution, steps 0.75x / 1.0x / 1.25x / 1.5x with hysteresis
 *   - FrameRateGovernor    adaptive FPS cap with hysteresis step-down 120 -> 60 -> 30 (and step-up)
 *   - FramePacer           clean, drift-free frame pacing for capped rates on a 120 Hz display
 *   - Quality tiers        ultra / high / mobile / potato (bloom, shadows, particles, volumetric shafts)
 *   - GraphicsSettings     typed schema + defaults + validation for a future Settings menu
 *   - prewarmScene()       shader / texture pre-warm so first shot / spawn / door never stutters
 *   - formatPerfPill()     compact debug pill (hidden by default, toggled from Pause menu)
 *   - PerfGovernor         facade wiring all of the above into beginFrame()/endFrame()
 *
 * Hot-loop contract: PerfGovernor.beginFrame()/endFrame() (between stats ticks), PerfMonitor.sample(),
 * FramePacer.shouldRender() allocate nothing: no new objects, arrays, closures or THREE math objects.
 * Percentiles are recomputed only every statsIntervalMs using preallocated scratch buffers.
 */
import type * as THREE from "three";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

export const FRAME_BUDGET_120_MS = 1000 / 120; // 8.333…
export const FRAME_BUDGET_60_MS = 1000 / 60; // 16.666…
export const FRAME_BUDGET_30_MS = 1000 / 30; // 33.333…

/** Draw-call / triangle ceilings shared with qaSmokeSpec.ts. */
export const PERF_CEILINGS = {
  drawCalls: 180,
  triangles: 250_000,
  textures: 64,
  geometries: 600,
} as const;

export const RESOLUTION_STEPS: readonly number[] = [0.75, 1.0, 1.25, 1.5];
export type FpsCap = 30 | 60 | 120;

export type QualityTier = "ultra" | "high" | "mobile" | "potato";

// ─────────────────────────────────────────────────────────────────────────────
// GraphicsSettings — schema for the future in-game Settings menu
// ─────────────────────────────────────────────────────────────────────────────

export type FpsCapSetting = "auto" | 120 | 60 | 30;
export type GraphicsQualitySetting = "battery" | "balanced" | "high" | "ultra";

export interface GraphicsSettings {
  /** "auto" lets the governor pick 120/60/30 from measured refresh + sustained load. */
  fpsCap: FpsCapSetting;
  /** User preference; acts as a ceiling for the automatic quality tier. */
  quality: GraphicsQualitySetting;
  /** Allow the ResolutionGovernor to lower pixel ratio under load. */
  dynamicResolution: boolean;
  /** User may force bloom off; tiers may also disable it. */
  bloom: boolean;
  /** User may force shadows off; tiers may also disable them. */
  shadows: boolean;
}

export const DEFAULT_GRAPHICS_SETTINGS: Readonly<GraphicsSettings> = Object.freeze({
  fpsCap: "auto",
  quality: "balanced",
  dynamicResolution: true,
  bloom: true,
  shadows: true,
});

export const GRAPHICS_SETTINGS_STORAGE_KEY = "umbra.graphics.v1";

/** Coerce untrusted persisted data (localStorage JSON) into valid settings. Never throws. */
export function sanitizeGraphicsSettings(raw: unknown): GraphicsSettings {
  const out: GraphicsSettings = { ...DEFAULT_GRAPHICS_SETTINGS };
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  if (r.fpsCap === "auto" || r.fpsCap === 120 || r.fpsCap === 60 || r.fpsCap === 30) out.fpsCap = r.fpsCap;
  if (r.quality === "battery" || r.quality === "balanced" || r.quality === "high" || r.quality === "ultra") {
    out.quality = r.quality;
  }
  if (typeof r.dynamicResolution === "boolean") out.dynamicResolution = r.dynamicResolution;
  if (typeof r.bloom === "boolean") out.bloom = r.bloom;
  if (typeof r.shadows === "boolean") out.shadows = r.shadows;
  return out;
}

export function loadGraphicsSettings(storage?: Pick<Storage, "getItem">): GraphicsSettings {
  try {
    const s = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    const txt = s?.getItem(GRAPHICS_SETTINGS_STORAGE_KEY);
    return sanitizeGraphicsSettings(txt ? JSON.parse(txt) : null);
  } catch {
    return { ...DEFAULT_GRAPHICS_SETTINGS };
  }
}

export function saveGraphicsSettings(settings: GraphicsSettings, storage?: Pick<Storage, "setItem">): void {
  try {
    const s = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    s?.setItem(GRAPHICS_SETTINGS_STORAGE_KEY, JSON.stringify(sanitizeGraphicsSettings(settings)));
  } catch {
    /* private mode / quota — settings simply don't persist */
  }
}

/** Highest tier a user quality preference allows. */
export function tierCeilingFor(quality: GraphicsQualitySetting): QualityTier {
  switch (quality) {
    case "battery":
      return "mobile";
    case "balanced":
      return "high";
    case "high":
      return "high";
    case "ultra":
      return "ultra";
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Quality tiers
// ─────────────────────────────────────────────────────────────────────────────

export interface QualityProfile {
  tier: QualityTier;
  bloom: boolean;
  /** Half-resolution bloom chain saves fill-rate on phones. */
  bloomHalfRes: boolean;
  shadows: boolean;
  shadowMapSize: number;
  maxParticles: number;
  volumetricShafts: number;
  /** Highest pixel-ratio step allowed for this tier. */
  maxPixelRatio: number;
  /** Highest automatic FPS cap for this tier ("battery" preference forces 60). */
  maxAutoFpsCap: FpsCap;
}

export const QUALITY_PROFILES: Readonly<Record<QualityTier, Readonly<QualityProfile>>> = Object.freeze({
  ultra: Object.freeze({
    tier: "ultra", bloom: true, bloomHalfRes: false, shadows: true, shadowMapSize: 2048,
    maxParticles: 1200, volumetricShafts: 6, maxPixelRatio: 1.5, maxAutoFpsCap: 120,
  }),
  high: Object.freeze({
    tier: "high", bloom: true, bloomHalfRes: true, shadows: true, shadowMapSize: 1024,
    maxParticles: 700, volumetricShafts: 4, maxPixelRatio: 1.5, maxAutoFpsCap: 120,
  }),
  mobile: Object.freeze({
    tier: "mobile", bloom: true, bloomHalfRes: true, shadows: false, shadowMapSize: 512,
    maxParticles: 350, volumetricShafts: 2, maxPixelRatio: 1.25, maxAutoFpsCap: 60,
  }),
  potato: Object.freeze({
    tier: "potato", bloom: false, bloomHalfRes: true, shadows: false, shadowMapSize: 0,
    maxParticles: 150, volumetricShafts: 0, maxPixelRatio: 1.0, maxAutoFpsCap: 60,
  }),
});

const TIER_ORDER: readonly QualityTier[] = ["potato", "mobile", "high", "ultra"];

function tierIndex(t: QualityTier): number {
  return TIER_ORDER.indexOf(t);
}
function minTier(a: QualityTier, b: QualityTier): QualityTier {
  return tierIndex(a) <= tierIndex(b) ? a : b;
}

/** Effective profile after applying user overrides (bloom/shadows toggles, battery preference). */
export function effectiveProfile(tier: QualityTier, settings: GraphicsSettings, out: QualityProfile): QualityProfile {
  const p = QUALITY_PROFILES[tier];
  out.tier = p.tier;
  out.bloom = p.bloom && settings.bloom;
  out.bloomHalfRes = p.bloomHalfRes;
  out.shadows = p.shadows && settings.shadows;
  out.shadowMapSize = out.shadows ? p.shadowMapSize : 0;
  out.maxParticles = p.maxParticles;
  out.volumetricShafts = p.volumetricShafts;
  out.maxPixelRatio = p.maxPixelRatio;
  out.maxAutoFpsCap = settings.quality === "battery" ? 60 : p.maxAutoFpsCap;
  return out;
}

/**
 * Initial tier guess from device hints (no benchmarking). Phones start at "high";
 * "ultra" is reserved for strong desktops or an explicit user choice.
 */
export function detectInitialTier(
  nav: { userAgent?: string; hardwareConcurrency?: number; maxTouchPoints?: number } =
    typeof navigator !== "undefined" ? navigator : {},
): QualityTier {
  const ua = nav.userAgent ?? "";
  const touch = (nav.maxTouchPoints ?? 0) > 1;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch);
  if (ios) return "high";
  if (/Android|Mobile/.test(ua)) return (nav.hardwareConcurrency ?? 4) >= 8 ? "high" : "mobile";
  return (nav.hardwareConcurrency ?? 4) >= 8 ? "ultra" : "high";
}

// ─────────────────────────────────────────────────────────────────────────────
// PerfMonitor — rolling frame stats
// ─────────────────────────────────────────────────────────────────────────────

export interface PerfSnapshot {
  samples: number;
  fps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  /** FPS of the slowest 1% of frames (average of worst 1%). */
  onePercentLowFps: number;
  worstMs: number;
  /** Frames longer than 2x the active budget since construction. */
  hitchCount: number;
  calls: number;
  triangles: number;
  textures: number;
  geometries: number;
  programs: number;
  heapUsedMb: number; // -1 when unavailable (Safari has no performance.memory)
  memoryWarning: boolean;
  refreshHz: number;
}

export class PerfMonitor {
  private readonly buf: Float32Array;
  private readonly scratch: Float32Array;
  private head = 0;
  private count = 0;
  private lastNow = -1;
  hitchCount = 0;
  refreshHz = 60;
  private refreshLocked = false;
  private refreshSamples = 0;
  memoryWarning = false;
  private heapUsedMb = -1;
  private budgetMs = FRAME_BUDGET_60_MS;
  readonly snapshot: PerfSnapshot = {
    samples: 0, fps: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, onePercentLowFps: 0, worstMs: 0, hitchCount: 0,
    calls: 0, triangles: 0, textures: 0, geometries: 0, programs: 0, heapUsedMb: -1, memoryWarning: false,
    refreshHz: 60,
  };

  constructor(windowSize = 240) {
    this.buf = new Float32Array(windowSize);
    this.scratch = new Float32Array(windowSize);
  }

  setBudget(ms: number): void {
    this.budgetMs = ms;
  }

  /**
   * Record one rAF tick interval. now is the rAF timestamp (ms). Allocation-free.
   * Call on EVERY rAF tick (including ticks skipped by the pacer) so refresh detection sees the
   * display cadence. Gaps > 250 ms (tab switch, pause) are ignored so they don't poison stats.
   */
  sample(now: number): number {
    if (this.lastNow < 0) {
      this.lastNow = now;
      return 0;
    }
    const dt = now - this.lastNow;
    this.lastNow = now;
    if (dt <= 0 || dt > 250) return 0;
    this.buf[this.head] = dt;
    this.head = (this.head + 1) % this.buf.length;
    if (this.count < this.buf.length) this.count++;
    if (!this.refreshLocked && dt < 40) this.refreshSamples++;
    return dt;
  }

  /** Record a presented frame's total interval (for hitch counting when pacing skips ticks). */
  notePresented(intervalMs: number): void {
    if (intervalMs > this.budgetMs * 2 && intervalMs < 250) this.hitchCount++;
  }

  /** Call when the loop resumes after pause/background so the gap isn't counted. */
  resync(now: number): void {
    this.lastNow = now;
  }

  /** Recompute percentiles + renderer counters into the reused snapshot. Call a few times per second. */
  compute(renderer?: THREE.WebGLRenderer): PerfSnapshot {
    const n = this.count;
    const s = this.snapshot;
    s.samples = n;
    if (n > 0) {
      const size = this.buf.length;
      const start = (this.head - n + size) % size;
      for (let i = 0; i < n; i++) this.scratch[i] = this.buf[(start + i) % size]!;
      const sorted = this.scratch.subarray(0, n);
      sorted.sort(); // typed-array sort is numeric and in place
      if (!this.refreshLocked) this.estimateRefresh(sorted, n);
      s.p50Ms = sorted[Math.min(n - 1, Math.floor(n * 0.5))]!;
      s.p95Ms = sorted[Math.min(n - 1, Math.floor(n * 0.95))]!;
      s.p99Ms = sorted[Math.min(n - 1, Math.floor(n * 0.99))]!;
      s.worstMs = sorted[n - 1]!;
      const worstN = Math.max(1, Math.floor(n * 0.01));
      let sum = 0;
      for (let i = n - worstN; i < n; i++) sum += sorted[i]!;
      s.onePercentLowFps = 1000 / Math.max(0.001, sum / worstN);
      s.fps = 1000 / Math.max(0.001, s.p50Ms);
    }
    s.hitchCount = this.hitchCount;
    s.refreshHz = this.refreshHz;
    if (renderer) {
      const info = renderer.info;
      s.calls = info.render.calls;
      s.triangles = info.render.triangles;
      s.textures = info.memory.textures;
      s.geometries = info.memory.geometries;
      s.programs = info.programs ? info.programs.length : 0;
    }
    this.readHeap();
    s.heapUsedMb = this.heapUsedMb;
    s.memoryWarning =
      this.memoryWarning ||
      s.textures > PERF_CEILINGS.textures ||
      s.geometries > PERF_CEILINGS.geometries ||
      (this.heapUsedMb > 0 && this.heapUsedMb > 700);
    return s;
  }

  /** Host calls this on webglcontextlost, or when it detects pressure. */
  noteMemoryWarning(): void {
    this.memoryWarning = true;
  }

  clearMemoryWarning(): void {
    this.memoryWarning = false;
  }

  private readHeap(): void {
    const perf =
      typeof performance !== "undefined"
        ? (performance as Performance & { memory?: { usedJSHeapSize: number } })
        : undefined;
    this.heapUsedMb = perf?.memory ? perf.memory.usedJSHeapSize / 1048576 : -1;
  }

  /** Refresh ≈ 1000 / (10th-percentile rAF delta). ~8.3 ms → 120 Hz, ~16.7 ms → 60 Hz. */
  private estimateRefresh(sortedDts: Float32Array, n: number): void {
    if (this.refreshSamples < 90) return;
    const fast = sortedDts[Math.floor(n * 0.1)]!;
    if (fast <= 0) return;
    const hz = 1000 / fast;
    this.refreshHz = hz > 100 ? 120 : hz > 75 ? 90 : hz > 40 ? 60 : 30;
    if (this.refreshSamples > 360) this.refreshLocked = true;
  }

  /** Allow re-detection (e.g. Low Power Mode can drop ProMotion to 60 Hz). */
  unlockRefreshDetection(): void {
    this.refreshLocked = false;
    this.refreshSamples = 0;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ResolutionGovernor — adaptive DPR with hysteresis
// ─────────────────────────────────────────────────────────────────────────────

export interface ResolutionGovernorOptions {
  initial?: number;
  min?: number;
  max?: number;
  /** Consecutive evaluation windows over budget before stepping down. */
  downWindows?: number;
  /** Consecutive windows comfortably under budget before stepping up (high to avoid visible bouncing). */
  upWindows?: number;
  /** Minimum ms between any two resolution changes. */
  cooldownMs?: number;
  /** Extra cooldown after a step-down before a step-up is allowed. */
  upCooldownMs?: number;
}

/** Evidence of spare GPU/CPU capacity while the FPS cap skips ticks. Reused object, no allocation. */
export interface Headroom {
  paced: boolean;
  tickP95Ms: number;
  refreshPeriodMs: number;
}
const NO_HEADROOM: Headroom = { paced: false, tickP95Ms: Infinity, refreshPeriodMs: 0 };

export class ResolutionGovernor {
  private stepIndex: number;
  private minIndex: number;
  private maxIndex: number;
  private overCount = 0;
  private underCount = 0;
  private lastChangeAt = -Infinity;
  private lastDirection = 0;
  private changes = 0;
  private readonly downWindows: number;
  private readonly upWindows: number;
  private readonly cooldownMs: number;
  private readonly upCooldownMs: number;
  enabled = true;

  constructor(opts: ResolutionGovernorOptions = {}) {
    this.minIndex = nearestStepIndex(opts.min ?? 0.75);
    this.maxIndex = nearestStepIndex(opts.max ?? 1.5);
    this.stepIndex = clamp(nearestStepIndex(opts.initial ?? 1.25), this.minIndex, this.maxIndex);
    this.downWindows = opts.downWindows ?? 2;
    this.upWindows = opts.upWindows ?? 8;
    this.cooldownMs = opts.cooldownMs ?? 1500;
    this.upCooldownMs = opts.upCooldownMs ?? 6000;
  }

  get pixelRatio(): number {
    return RESOLUTION_STEPS[this.stepIndex]!;
  }
  get atMinimum(): boolean {
    return this.stepIndex <= this.minIndex;
  }
  get atMaximum(): boolean {
    return this.stepIndex >= this.maxIndex;
  }
  get changeCount(): number {
    return this.changes;
  }

  setMax(max: number): void {
    this.maxIndex = Math.max(this.minIndex, nearestStepIndex(max));
    if (this.stepIndex > this.maxIndex) this.stepIndex = this.maxIndex;
  }

  force(value: number): void {
    this.stepIndex = clamp(nearestStepIndex(value), this.minIndex, this.maxIndex);
    this.overCount = this.underCount = 0;
  }

  /**
   * Evaluate one stats window. Returns true if the pixel ratio changed.
   * Down: p95 > budget * 1.10 for downWindows windows (fast reaction).
   * Up:   p95 < budget * 0.70 AND worst < budget * 1.5 for upWindows windows (slow, hysteretic).
   * Between the thresholds nothing happens (dead band).
   */
  evaluate(
    p95Ms: number,
    worstMs: number,
    budgetMs: number,
    nowMs: number,
    headroom: Headroom = NO_HEADROOM,
  ): boolean {
    if (!this.enabled) return false;
    if (p95Ms > budgetMs * 1.1) {
      this.overCount++;
      this.underCount = 0;
    } else if (
      (p95Ms < budgetMs * 0.7 && worstMs < budgetMs * 1.5) ||
      // Capped below refresh: presented interval sits at the cap period, so use vsync cadence instead.
      (headroom.paced && headroom.tickP95Ms <= headroom.refreshPeriodMs * 1.08 && p95Ms <= budgetMs * 1.05)
    ) {
      this.underCount++;
      this.overCount = 0;
    } else {
      this.overCount = 0;
      this.underCount = 0;
    }
    if (
      this.overCount >= this.downWindows &&
      this.stepIndex > this.minIndex &&
      nowMs - this.lastChangeAt >= this.cooldownMs
    ) {
      this.stepIndex--;
      this.overCount = 0;
      this.lastChangeAt = nowMs;
      this.lastDirection = -1;
      this.changes++;
      return true;
    }
    const upWait = this.lastDirection < 0 ? this.upCooldownMs : this.cooldownMs;
    if (
      this.underCount >= this.upWindows &&
      this.stepIndex < this.maxIndex &&
      nowMs - this.lastChangeAt >= upWait
    ) {
      this.stepIndex++;
      this.underCount = 0;
      this.lastChangeAt = nowMs;
      this.lastDirection = 1;
      this.changes++;
      return true;
    }
    return false;
  }
}

function nearestStepIndex(v: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < RESOLUTION_STEPS.length; i++) {
    const d = Math.abs(RESOLUTION_STEPS[i]! - v);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// ─────────────────────────────────────────────────────────────────────────────
// FrameRateGovernor — adaptive 120 -> 60 -> 30 cap with hysteresis
// ─────────────────────────────────────────────────────────────────────────────

export interface FrameRateGovernorOptions {
  downWindows?: number;
  upWindows?: number;
  cooldownMs?: number;
  upCooldownMs?: number;
}

export class FrameRateGovernor {
  cap: FpsCap = 60;
  private overCount = 0;
  private underCount = 0;
  private lastChangeAt = -Infinity;
  private lastDirection = 0;
  private readonly downWindows: number;
  private readonly upWindows: number;
  private readonly cooldownMs: number;
  private readonly upCooldownMs: number;

  constructor(opts: FrameRateGovernorOptions = {}) {
    this.downWindows = opts.downWindows ?? 3;
    this.upWindows = opts.upWindows ?? 20; // ~10 s of headroom before retrying a higher cap
    this.cooldownMs = opts.cooldownMs ?? 2000;
    this.upCooldownMs = opts.upCooldownMs ?? 15000;
  }

  get budgetMs(): number {
    return 1000 / this.cap;
  }

  /** Highest cap reachable: limited by display refresh, user setting and tier/battery preference. */
  static ceiling(settings: GraphicsSettings, refreshHz: number, tierMax: FpsCap): FpsCap {
    let c: FpsCap = refreshHz >= 100 ? 120 : refreshHz >= 50 ? 60 : 30;
    if (settings.fpsCap !== "auto") c = Math.min(c, settings.fpsCap) as FpsCap;
    else c = Math.min(c, tierMax) as FpsCap;
    return c;
  }

  /**
   * Two signals, because a capped loop's presented-frame interval says nothing about spare capacity:
   *  - tickP95Ms: p95 of rAF tick intervals. This is the vsync cadence; it stretches past the refresh
   *    period (8.33 ms @120 Hz, 16.67 ms @60 Hz) only when frames miss vsync, i.e. real overload.
   *  - presentedP95Ms: p95 interval between frames we actually drew (≈ cap period when healthy).
   * Down: presented p95 over cap budget * 1.15, and either resolution is at its floor or it's > 1.6x.
   * Up:   tick p95 within 10% of the refresh period (no missed vsyncs) — meaning even uncapped we'd keep up.
   */
  evaluate(
    tickP95Ms: number,
    presentedP95Ms: number,
    refreshHz: number,
    ceiling: FpsCap,
    atMinResolution: boolean,
    nowMs: number,
    settings: GraphicsSettings,
  ): -1 | 0 | 1 {
    if (settings.fpsCap !== "auto") {
      const fixed = Math.min(settings.fpsCap, ceiling) as FpsCap;
      if (fixed !== this.cap) {
        this.cap = fixed;
        return -1;
      }
      return 0;
    }
    if (this.cap > ceiling) {
      this.cap = ceiling;
      return -1;
    }
    const budget = this.budgetMs;
    const refreshPeriod = 1000 / Math.max(30, refreshHz);
    const struggling = presentedP95Ms > budget * 1.15 && (atMinResolution || presentedP95Ms > budget * 1.6);
    if (struggling) {
      this.overCount++;
      this.underCount = 0;
    } else if (this.cap < ceiling && tickP95Ms <= refreshPeriod * 1.1 && presentedP95Ms <= budget * 1.05) {
      this.underCount++;
      this.overCount = 0;
    } else {
      this.overCount = 0;
      this.underCount = 0;
    }
    if (this.overCount >= this.downWindows && this.cap > 30 && nowMs - this.lastChangeAt >= this.cooldownMs) {
      this.cap = this.cap === 120 ? 60 : 30;
      this.overCount = 0;
      this.lastChangeAt = nowMs;
      this.lastDirection = -1;
      return -1;
    }
    const upWait = this.lastDirection < 0 ? this.upCooldownMs : this.cooldownMs;
    if (this.underCount >= this.upWindows && this.cap < ceiling && nowMs - this.lastChangeAt >= upWait) {
      this.cap = this.cap === 30 ? 60 : 120;
      this.underCount = 0;
      this.lastChangeAt = nowMs;
      this.lastDirection = 1;
      return 1;
    }
    return 0;
  }

}

// ─────────────────────────────────────────────────────────────────────────────
// FramePacer — drift-free presentation schedule
// ─────────────────────────────────────────────────────────────────────────────

export class FramePacer {
  private nextDue = -1;
  private interval = FRAME_BUDGET_60_MS;
  private cap: FpsCap = 60;
  private refreshHz = 60;
  skipped = 0;

  setCap(cap: FpsCap): void {
    if (cap !== this.cap) {
      this.cap = cap;
      this.interval = 1000 / cap;
      this.nextDue = -1;
    }
  }
  setRefresh(hz: number): void {
    this.refreshHz = hz;
  }
  get fpsCap(): FpsCap {
    return this.cap;
  }

  /**
   * True if this rAF tick should render. Absolute schedule: 60 FPS on a 120 Hz panel renders every
   * 2nd tick evenly, 30 FPS every 4th — no 1-2-1-2 jitter. Allocation-free.
   */
  shouldRender(now: number): boolean {
    if (this.cap >= this.refreshHz - 5) {
      this.nextDue = -1;
      return true;
    }
    if (this.nextDue < 0) {
      this.nextDue = now + this.interval;
      return true;
    }
    const tolerance = 500 / Math.max(30, this.refreshHz); // half a refresh period
    if (now + tolerance < this.nextDue) {
      this.skipped++;
      return false;
    }
    this.nextDue += this.interval;
    if (now - this.nextDue > this.interval * 2) this.nextDue = now + this.interval; // resync after stall
    return true;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Shader / resource pre-warm
// ─────────────────────────────────────────────────────────────────────────────

export interface PrewarmOptions {
  /** Roots not yet attached to the scene (pooled zombies, boss, projectiles, FX pools, alternate guns). */
  extraRoots?: readonly THREE.Object3D[];
  /** Also compile shadow variants (temporarily enables shadowMap if any light casts shadows). */
  shadows?: boolean;
  /** Warm-up renders to upload buffers/textures and finish program linking. */
  warmFrames?: number;
  /** Use compileAsync (KHR_parallel_shader_compile) when available. Default true. */
  async?: boolean;
  /** Optional callback that draws one full frame including post-processing passes. */
  renderFrame?: () => void;
}

export interface PrewarmReport {
  revealedObjects: number;
  revealedLights: number;
  extraRootsAttached: number;
  texturesUploaded: number;
  programsBefore: number;
  programsAfter: number;
  durationMs: number;
}

/**
 * Compile every shader variant the match can reach, during the loading screen.
 *
 * Why: three.js compiles programs lazily on first draw. renderer.compile() traverses ALL objects
 * (including visible === false meshes) but gathers lights with traverseVisible, so a muzzle-flash
 * light or FX light that starts hidden is not part of the compiled light set — the first gunshot
 * then switches/compiles a program mid-frame (visible hitch). Same for pooled zombies spawned later.
 *
 * This temporarily reveals hidden objects and lights, attaches pooled roots, compiles, uploads
 * textures, renders warm frames, then restores the exact previous state.
 */
export async function prewarmScene(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: PrewarmOptions = {},
): Promise<PrewarmReport> {
  const t0 = now();
  const programsBefore = renderer.info.programs ? renderer.info.programs.length : 0;
  const hidden: THREE.Object3D[] = [];
  const attached: THREE.Object3D[] = [];
  const prevShadowEnabled = renderer.shadowMap.enabled;
  let revealedLights = 0;
  let revealedObjects = 0;

  const reveal = (root: THREE.Object3D): void => {
    root.traverse((o) => {
      if (o.visible) return;
      hidden.push(o);
      if ((o as THREE.Light).isLight) revealedLights++;
      else revealedObjects++;
      o.visible = true;
    });
  };
  reveal(scene);
  for (const root of opts.extraRoots ?? []) {
    if (!root.parent) {
      scene.add(root);
      attached.push(root);
    }
    reveal(root);
  }

  if (opts.shadows) {
    let wantShadows = false;
    scene.traverse((o) => {
      if ((o as THREE.Light).isLight && (o as THREE.Light).castShadow) wantShadows = true;
    });
    if (wantShadows) renderer.shadowMap.enabled = true;
  }

  let texturesUploaded = 0;
  try {
    if (opts.async !== false && typeof renderer.compileAsync === "function") {
      await renderer.compileAsync(scene, camera);
    } else {
      renderer.compile(scene, camera);
    }
    const seen = new Set<THREE.Texture>();
    const uploadFrom = (m: THREE.Material): void => {
      const rec = m as unknown as Record<string, unknown>;
      for (const key in rec) {
        const v = rec[key] as THREE.Texture | null | undefined;
        if (v && typeof v === "object" && (v as THREE.Texture).isTexture && !seen.has(v)) {
          seen.add(v);
          try {
            renderer.initTexture(v);
            texturesUploaded++;
          } catch {
            /* unsupported texture — uploads on first use */
          }
        }
      }
    };
    scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!mat) return;
      if (Array.isArray(mat)) {
        for (let i = 0; i < mat.length; i++) uploadFrom(mat[i]!);
      } else uploadFrom(mat);
    });
    if (scene.environment) {
      renderer.initTexture(scene.environment);
      texturesUploaded++;
    }

    const frames = opts.warmFrames ?? 2;
    for (let i = 0; i < frames; i++) {
      if (opts.renderFrame) opts.renderFrame();
      else renderer.render(scene, camera);
    }
  } finally {
    for (let i = 0; i < hidden.length; i++) hidden[i]!.visible = false;
    for (let i = 0; i < attached.length; i++) scene.remove(attached[i]!);
    renderer.shadowMap.enabled = prevShadowEnabled;
  }

  return {
    revealedObjects,
    revealedLights,
    extraRootsAttached: attached.length,
    texturesUploaded,
    programsBefore,
    programsAfter: renderer.info.programs ? renderer.info.programs.length : 0,
    durationMs: now() - t0,
  };
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

// ─────────────────────────────────────────────────────────────────────────────
// Debug perf pill
// ─────────────────────────────────────────────────────────────────────────────

export interface PillState {
  pixelRatio: number;
  fpsCap: FpsCap;
  tier: QualityTier;
}

/**
 * Compact pill, e.g. "119fps p95 8.9 1% 96 worst 12 | 142c 181k | DPR 1.25 | high cap120 | 120Hz".
 * Allocates one string; call at most 4x/second and only while visible.
 */
export function formatPerfPill(s: PerfSnapshot, st: PillState): string {
  const warn =
    (s.calls > PERF_CEILINGS.drawCalls ? " !DRAW" : "") +
    (s.triangles > PERF_CEILINGS.triangles ? " !TRI" : "") +
    (s.memoryWarning ? " !MEM" : "");
  return (
    Math.round(s.fps) + "fps p95 " + s.p95Ms.toFixed(1) + " 1% " + Math.round(s.onePercentLowFps) +
    " worst " + s.worstMs.toFixed(0) +
    " | " + s.calls + "c " + Math.round(s.triangles / 1000) + "k" +
    " | DPR " + st.pixelRatio.toFixed(2) +
    " | " + st.tier + " cap" + st.fpsCap +
    " | " + s.refreshHz + "Hz" + warn
  );
}

/** Tiny DOM helper for the pill. Hidden by default; the Pause menu toggles it. */
export class PerfPill {
  readonly el: HTMLDivElement;
  private visible = false;
  private lastUpdate = 0;

  constructor(parent: HTMLElement = document.body) {
    const el = document.createElement("div");
    el.id = "perf-pill";
    el.setAttribute("aria-hidden", "true");
    el.style.cssText =
      "position:fixed;top:calc(env(safe-area-inset-top, 0px) + 4px);left:50%;transform:translateX(-50%);" +
      "z-index:60;pointer-events:none;font:10px/1.4 ui-monospace,Menlo,monospace;color:#bfffe0;" +
      "background:rgba(4,10,14,.62);border:1px solid rgba(120,255,200,.25);border-radius:9px;" +
      "padding:1px 8px;white-space:nowrap;display:none";
    parent.appendChild(el);
    this.el = el;
  }
  get isVisible(): boolean {
    return this.visible;
  }
  setVisible(v: boolean): void {
    this.visible = v;
    this.el.style.display = v ? "block" : "none";
  }
  toggle(): boolean {
    this.setVisible(!this.visible);
    return this.visible;
  }
  update(nowMs: number, s: PerfSnapshot, st: PillState): void {
    if (!this.visible || nowMs - this.lastUpdate < 250) return;
    this.lastUpdate = nowMs;
    this.el.textContent = formatPerfPill(s, st);
  }
  dispose(): void {
    this.el.remove();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PerfGovernor — facade
// ─────────────────────────────────────────────────────────────────────────────

export interface GovernorEvents {
  onPixelRatio?: (pixelRatio: number) => void;
  onQualityTier?: (profile: QualityProfile) => void;
  onFpsCap?: (cap: FpsCap) => void;
}

export interface PerfGovernorOptions extends GovernorEvents {
  settings?: GraphicsSettings;
  initialTier?: QualityTier;
  statsIntervalMs?: number;
  /** Allow automatic tier drops under sustained load (never auto-exceeds the settings ceiling). */
  autoTier?: boolean;
}

export class PerfGovernor {
  readonly monitor = new PerfMonitor();
  readonly resolution: ResolutionGovernor;
  readonly frameRate = new FrameRateGovernor();
  readonly pacer = new FramePacer();
  settings: GraphicsSettings;
  tier: QualityTier;
  private ceilingTier: QualityTier;
  private readonly profileOut: QualityProfile = { ...QUALITY_PROFILES.high };
  private lastStatsAt = 0;
  private tierOverCount = 0;
  private tierUnderCount = 0;
  private lastTierChangeAt = -Infinity;
  private appliedPixelRatio = -1;
  private appliedTier: QualityTier | null = null;
  private appliedCap: FpsCap | null = null;
  private readonly statsIntervalMs: number;
  private readonly autoTier: boolean;
  private readonly events: GovernorEvents;
  private suspended = false;
  private lastPresentedAt = -1;
  private settleUntil = 0;
  private presented = new Float32Array(240);
  private presentedScratch = new Float32Array(240);
  private presentedHead = 0;
  private presentedCount = 0;
  private presentedP95 = 0;
  private readonly headroom: Headroom = { paced: false, tickP95Ms: Infinity, refreshPeriodMs: 0 };
  private presentedWorst = 0;
  readonly pillState: PillState = { pixelRatio: 1, fpsCap: 60, tier: "high" };

  private readonly renderer: THREE.WebGLRenderer;

  constructor(renderer: THREE.WebGLRenderer, opts: PerfGovernorOptions = {}) {
    this.renderer = renderer;
    this.settings = sanitizeGraphicsSettings(opts.settings ?? DEFAULT_GRAPHICS_SETTINGS);
    this.ceilingTier = tierCeilingFor(this.settings.quality);
    this.tier = minTier(opts.initialTier ?? detectInitialTier(), this.ceilingTier);
    this.statsIntervalMs = opts.statsIntervalMs ?? 500;
    this.autoTier = opts.autoTier ?? true;
    this.events = opts;
    this.resolution = new ResolutionGovernor({ initial: this.tier === "ultra" ? 1.5 : 1.25 });
    this.applyAll(true);
  }

  /** Apply new settings from the Settings menu. */
  applySettings(next: GraphicsSettings): void {
    this.settings = sanitizeGraphicsSettings(next);
    this.ceilingTier = tierCeilingFor(this.settings.quality);
    this.tier = this.ceilingTier;
    this.applyAll(true);
  }

  /** Pause/background: stop adapting; call resume(now) on return. */
  suspend(): void {
    this.suspended = true;
  }
  resume(nowMs: number): void {
    this.suspended = false;
    this.monitor.resync(nowMs);
    this.monitor.unlockRefreshDetection();
    this.lastPresentedAt = -1;
  }

  /**
   * Call once per rAF tick BEFORE simulating. Always records the tick cadence (refresh detection).
   * Returns false if the FPS cap skips this tick: return without rendering.
   */
  beginFrame(nowMs: number): boolean {
    this.monitor.sample(nowMs);
    return this.pacer.shouldRender(nowMs);
  }

  /** Call once per PRESENTED frame, after rendering. */
  endFrame(nowMs: number): void {
    if (this.lastPresentedAt >= 0) {
      const dt = nowMs - this.lastPresentedAt;
      if (dt > 0 && dt < 250) {
        this.presented[this.presentedHead] = dt;
        this.presentedHead = (this.presentedHead + 1) % this.presented.length;
        if (this.presentedCount < this.presented.length) this.presentedCount++;
        this.monitor.notePresented(dt);
      }
    }
    this.lastPresentedAt = nowMs;
    if (this.suspended) return;
    if (nowMs - this.lastStatsAt < this.statsIntervalMs) return;
    this.lastStatsAt = nowMs;
    const s = this.monitor.compute(this.renderer);
    if (s.samples < 30 || this.presentedCount < 15) return;
    this.computePresented();

    this.pacer.setRefresh(s.refreshHz);
    const profile = effectiveProfile(this.tier, this.settings, this.profileOut);
    const ceiling = FrameRateGovernor.ceiling(this.settings, s.refreshHz, profile.maxAutoFpsCap);
    this.monitor.setBudget(this.frameRate.budgetMs);
    const budget = this.frameRate.budgetMs;
    // After a cap/DPR/tier change the presented-interval window still holds old samples; let it refill.
    if (nowMs < this.settleUntil) return;

    // 1) Resolution first (least perceptible) against the current cap's budget.
    this.headroom.paced = this.frameRate.cap < s.refreshHz - 5;
    this.headroom.tickP95Ms = s.p95Ms;
    this.headroom.refreshPeriodMs = 1000 / Math.max(30, s.refreshHz);
    if (this.resolution.evaluate(this.presentedP95, this.presentedWorst, budget, nowMs, this.headroom)) {
      this.applyPixelRatio();
    }

    // 2) FPS cap step-down/up with hysteresis.
    if (
      this.frameRate.evaluate(
        s.p95Ms,
        this.presentedP95,
        s.refreshHz,
        ceiling,
        this.resolution.atMinimum,
        nowMs,
        this.settings,
      ) !== 0
    ) {
      this.applyCap();
    }

    // 3) Quality tier.
    if (this.autoTier) this.evaluateTier(budget, nowMs);

    // 4) Memory pressure: drop straight to potato + lowest DPR.
    if (s.memoryWarning && this.tier !== "potato") {
      this.tier = "potato";
      this.applyTier(true);
      this.resolution.force(0.75);
      this.applyPixelRatio();
    }
  }

  private resetPresentedWindow(): void {
    this.presentedCount = 0;
    this.presentedHead = 0;
    this.settleUntil = (typeof performance !== "undefined" ? performance.now() : Date.now()) + 1500;
  }

  private computePresented(): void {
    const n = this.presentedCount;
    const size = this.presented.length;
    const start = (this.presentedHead - n + size) % size;
    for (let i = 0; i < n; i++) this.presentedScratch[i] = this.presented[(start + i) % size]!;
    const sorted = this.presentedScratch.subarray(0, n);
    sorted.sort();
    this.presentedP95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))]!;
    this.presentedWorst = sorted[n - 1]!;
  }

  private evaluateTier(budget: number, nowMs: number): void {
    if (this.resolution.atMinimum && this.presentedP95 > budget * 1.1) {
      this.tierOverCount++;
      this.tierUnderCount = 0;
    } else if (
      this.resolution.atMaximum &&
      (this.presentedP95 < budget * 0.65 ||
        (this.headroom.paced &&
          this.headroom.tickP95Ms <= this.headroom.refreshPeriodMs * 1.08 &&
          this.presentedP95 <= budget * 1.05))
    ) {
      this.tierUnderCount++;
      this.tierOverCount = 0;
    } else {
      this.tierOverCount = 0;
      this.tierUnderCount = 0;
    }
    const idx = tierIndex(this.tier);
    if (this.tierOverCount >= 6 && idx > 0 && nowMs - this.lastTierChangeAt > 4000) {
      this.tier = TIER_ORDER[idx - 1]!;
      this.tierOverCount = 0;
      this.lastTierChangeAt = nowMs;
      this.applyTier(true);
    } else if (
      this.tierUnderCount >= 40 &&
      idx < tierIndex(this.ceilingTier) &&
      nowMs - this.lastTierChangeAt > 20000
    ) {
      this.tier = minTier(TIER_ORDER[idx + 1]!, this.ceilingTier);
      this.tierUnderCount = 0;
      this.lastTierChangeAt = nowMs;
      this.applyTier(true);
    }
  }

  private applyAll(force: boolean): void {
    this.resolution.enabled = this.settings.dynamicResolution;
    this.applyTier(force);
    const profile = effectiveProfile(this.tier, this.settings, this.profileOut);
    const ceiling = FrameRateGovernor.ceiling(this.settings, this.monitor.refreshHz, profile.maxAutoFpsCap);
    if (this.settings.fpsCap !== "auto") this.frameRate.cap = Math.min(this.settings.fpsCap, ceiling) as FpsCap;
    else if (this.frameRate.cap > ceiling || force) this.frameRate.cap = ceiling;
    this.applyCap();
    this.applyPixelRatio();
  }

  private applyPixelRatio(): void {
    const profile = effectiveProfile(this.tier, this.settings, this.profileOut);
    this.resolution.setMax(profile.maxPixelRatio);
    const pr = this.resolution.pixelRatio;
    // Never supersample on DPR-1 displays.
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const applied = dpr <= 1 ? Math.min(pr, 1) : pr;
    this.pillState.pixelRatio = applied;
    if (applied === this.appliedPixelRatio) return;
    if (this.appliedPixelRatio > 0) this.resetPresentedWindow();
    this.appliedPixelRatio = applied;
    this.renderer.setPixelRatio(applied);
    this.events.onPixelRatio?.(applied);
  }

  private applyTier(force: boolean): void {
    if (!force && this.appliedTier === this.tier) return;
    this.appliedTier = this.tier;
    this.pillState.tier = this.tier;
    const p = effectiveProfile(this.tier, this.settings, { ...QUALITY_PROFILES.high });
    this.events.onQualityTier?.(p);
    this.applyPixelRatio();
  }

  private applyCap(): void {
    if (this.appliedCap === this.frameRate.cap) return;
    if (this.appliedCap !== null) this.resetPresentedWindow();
    this.appliedCap = this.frameRate.cap;
    this.pacer.setCap(this.frameRate.cap);
    this.monitor.setBudget(this.frameRate.budgetMs);
    this.pillState.fpsCap = this.frameRate.cap;
    this.events.onFpsCap?.(this.frameRate.cap);
  }

  get pixelRatio(): number {
    return this.pillState.pixelRatio;
  }
}

/**
 * WebGL context-loss handling. On iOS Safari the GPU process can drop the context (memory pressure,
 * backgrounding). preventDefault() on loss allows restoration.
 */
export function installContextLossHandlers(
  canvas: HTMLCanvasElement,
  handlers: { onLost?: () => void; onRestored?: () => void },
  monitor?: PerfMonitor,
): () => void {
  const lost = (e: Event): void => {
    e.preventDefault();
    monitor?.noteMemoryWarning();
    handlers.onLost?.();
  };
  const restored = (): void => handlers.onRestored?.();
  canvas.addEventListener("webglcontextlost", lost, false);
  canvas.addEventListener("webglcontextrestored", restored, false);
  return () => {
    canvas.removeEventListener("webglcontextlost", lost, false);
    canvas.removeEventListener("webglcontextrestored", restored, false);
  };
}
