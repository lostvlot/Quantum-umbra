// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — procedural sound engine v2.
 *
 * Zero external assets, zero dependencies: every sound is synthesised with the
 * Web Audio API (oscillators, shared noise buffers, biquad filters, waveshapers,
 * and a procedurally generated concrete-bunker impulse response).
 *
 * Drop-in replacement for src/audio/soundscape.ts: the class is also exported
 * as "Soundscape" and keeps every method the old engine exposed.
 *
 * Bus graph
 *   sources -> voice gain -> [StereoPanner] -> {sfx|voice|ui}Bus --+
 *                                                  |              |
 *                                                  +--> reverbSend -> bunker Convolver -> reverbReturn
 *   ambience sources -> ambienceBus ------------------------------+
 *                                                                 v
 *        masterIn -> pauseMuffle (lowpass) -> masterGain -> DynamicsCompressor
 *                 -> soft clipper (WaveShaper, tanh) -> destination
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Weapons that exist in src/game/types.ts today. */
export type CurrentWeaponId = "kestrel" | "ripper" | "breachmaw" | "vesper" | "longwake" | "resonator";

/** AAA-swarm weapon names. Accepted as aliases so either catalog works. */
export type SwarmWeaponId = "nullLance" | "eclipseRail" | "graviton" | "aetherSiphon";

export type WeaponSoundId = CurrentWeaponId | SwarmWeaponId;

export type EnemySoundClass = "drudge" | "skitter" | "bulwark" | "bloom" | "latch" | "spitter" | "sovereign";

export type BusName = "sfx" | "ambience" | "ui" | "voice";

/** Where a world sound happens. Omit for sounds made by the player. */
export interface SpatialHint {
  /** Metres from the listener. */
  distance?: number;
  /** World position (uses the listener position set via setListener). */
  x?: number;
  z?: number;
  /** Explicit stereo pan, -1..1. Overrides the computed pan. */
  pan?: number;
}

export interface SoundscapeOptions {
  /** Install first-gesture unlock listeners on window/document. Default true. */
  autoUnlock?: boolean;
  /** Suspend the context while the page is hidden. Default true. */
  suspendWhenHidden?: boolean;
  /** Master volume 0..1. Default 0.9. */
  masterVolume?: number;
  /** "low" halves the voice budget and shortens the reverb tail (quality preset). */
  quality?: "low" | "balanced" | "high";
}

/** Minimal shape of the game's FxEvent (src/game/types.ts). */
export interface FxLike {
  kind: string;
  x?: number;
  z?: number;
  text?: string;
  weapon?: string;
}

/** Minimal shape of the game snapshot used for ambience/state sync. */
export interface SnapshotLike {
  phase: string;
  round: number;
  power: boolean;
  player: { x: number; z: number; yaw?: number; health: number; maxHealth: number; vx?: number; vz?: number };
  enemies?: ReadonlyArray<{ classId: string; x: number; z: number; alive: boolean; state?: string }>;
}

export type AudioStatus = "unsupported" | "locked" | "running" | "suspended" | "interrupted" | "closed" | "failed";

// ---------------------------------------------------------------------------
// Tuning constants
// ---------------------------------------------------------------------------

const BUS_GAIN: Record<BusName, number> = { sfx: 0.9, ambience: 0.55, ui: 0.7, voice: 0.95 };
const REVERB_SEND: Record<BusName, number> = { sfx: 0.32, ambience: 0.22, ui: 0.06, voice: 0.42 };
const REVERB_RETURN = 0.55;

const VOICE_BUDGET = { low: 14, balanced: 22, high: 28 } as const;
const IR_SECONDS = { low: 1.1, balanced: 1.7, high: 1.9 } as const;

/** Minimum seconds between repeats of rate-limited sounds. */
const RATE_LIMIT: Record<string, number> = {
  groan: 0.32,
  skitter: 0.22,
  spitter: 0.4,
  brute: 0.6,
  sovereign: 1.2,
  hit: 0.035,
  headshot: 0.05,
  foot: 0.12,
  casing: 0.05,
  uiHover: 0.05,
  distant: 1.5,
};

type Priority = 0 | 1 | 2 | 3;
// 0 = critical (player shots, hitmarkers, UI), 1 = important, 2 = normal, 3 = disposable (distant/ambient one-shots)

interface Voice {
  out: GainNode;
  priority: Priority;
  end: number;
  sources: AudioScheduledSourceNode[];
}

interface Listener {
  x: number;
  z: number;
  yaw: number;
}

const GLYPH_NAMES = new Set(["spiral", "eye", "triangle"]);

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export class SoundscapeV2 {
  muted = false;
  unlocked = false;

  private ctx: AudioContext | null = null;
  private failed = false;
  private opts: Required<SoundscapeOptions>;

  // buses
  private masterIn: GainNode | null = null;
  private muffle: BiquadFilterNode | null = null;
  private master: GainNode | null = null;
  private comp: DynamicsCompressorNode | null = null;
  private clipper: WaveShaperNode | null = null;
  private buses: Record<BusName, GainNode> | null = null;
  private sends: Record<BusName, GainNode> | null = null;
  private convolver: ConvolverNode | null = null;
  private reverbReturn: GainNode | null = null;

  // shared buffers
  private white: AudioBuffer | null = null;
  private brown: AudioBuffer | null = null;

  // voices / limiting
  private voices: Voice[] = [];
  private lastPlay = new Map<string, number>();
  private budget: number = VOICE_BUDGET.balanced;

  // state
  private listener: Listener = { x: 0, z: 0, yaw: 0 };
  private paused = false;
  private powerOn = false;
  private combat = false;
  private bossActive = false;
  private lowHp = 0; // 0 = healthy, up to 1 = nearly dead
  private heartbeatNext = 0;
  private ambientNext = 0;
  private ambientRunning = false;
  private beds: { stop: () => void; setPower: (on: boolean, t: number) => void; setCombat: (c: boolean, boss: boolean, t: number) => void } | null = null;
  private glyphStep = 0;
  private rngState = 0x9e3779b9;
  private unlockInstalled = false;
  private gesturePoll: number | null = null;
  private statusListeners = new Set<(s: AudioStatus) => void>();
  private suspendOnHide: boolean;

  constructor(options: SoundscapeOptions = {}) {
    this.opts = {
      autoUnlock: options.autoUnlock ?? true,
      suspendWhenHidden: options.suspendWhenHidden ?? true,
      masterVolume: options.masterVolume ?? 0.9,
      quality: options.quality ?? "balanced",
    };
    this.suspendOnHide = this.opts.suspendWhenHidden;
    this.budget = VOICE_BUDGET[this.opts.quality];
    if (this.opts.autoUnlock && typeof window !== "undefined") this.installUnlockGuards();
  }

  // -------------------------------------------------------------------------
  // Status / lifecycle
  // -------------------------------------------------------------------------

  get status(): AudioStatus {
    if (this.failed) return "failed";
    if (!this.ctx) return typeof window !== "undefined" && this.contextCtor() ? "locked" : "unsupported";
    return this.ctx.state as AudioStatus;
  }

  onStatus(cb: (s: AudioStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  private emitStatus(): void {
    const s = this.status;
    for (const cb of this.statusListeners) {
      try {
        cb(s);
      } catch {
        /* listener errors never break audio */
      }
    }
  }

  private contextCtor(): typeof AudioContext | null {
    if (typeof window === "undefined") return null;
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    return w.AudioContext ?? w.webkitAudioContext ?? null;
  }

  /**
   * Create/resume the context. Safe to call any time; must be called from (or
   * shortly after) a user gesture on iOS. Never throws.
   */
  async unlock(): Promise<void> {
    if (this.failed) return;
    try {
      if (!this.ctx) {
        const Ctor = this.contextCtor();
        if (!Ctor) {
          this.failed = true;
          this.emitStatus();
          return;
        }
        try {
          this.ctx = new Ctor({ latencyHint: "interactive" });
        } catch {
          this.ctx = new Ctor();
        }
        this.buildGraph(this.ctx);
        this.ctx.onstatechange = () => {
          this.unlocked = this.ctx?.state === "running";
          if (this.unlocked) this.ensureAmbience();
          this.emitStatus();
        };
      }
      const ctx = this.ctx;
      // iOS "unlock" trick: start a silent 1-sample buffer inside the gesture.
      try {
        const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        /* ignore */
      }
      if ((ctx.state as string) !== "running") {
        await ctx.resume();
      }
      this.unlocked = (ctx.state as string) === "running";
      if (this.unlocked) this.ensureAmbience();
    } catch {
      // Blocked or interrupted: stay silent, retry on the next gesture.
      this.unlocked = false;
    }
    this.emitStatus();
  }

  /** Alias for callers that want to signal "a user gesture just happened". */
  noteUserGesture(): void {
    void this.unlock();
  }

  private installUnlockGuards(): void {
    if (this.unlockInstalled) return;
    this.unlockInstalled = true;
    const onGesture = (): void => {
      if (!this.unlocked) void this.unlock();
    };
    const opts: AddEventListenerOptions = { capture: true, passive: true };
    for (const ev of ["pointerdown", "touchstart", "touchend", "mousedown", "keydown", "click"]) {
      window.addEventListener(ev, onGesture, opts);
    }
    // Controllers do not produce DOM gesture events. "gamepadconnected" is the
    // only gamepad DOM event; also poll buttons cheaply until audio runs.
    window.addEventListener("gamepadconnected", () => {
      onGesture();
      this.startGamepadPoll();
    });
    this.startGamepadPoll();

    document.addEventListener("visibilitychange", () => {
      const ctx = this.ctx;
      if (!ctx) return;
      if (document.visibilityState === "hidden") {
        if (this.suspendOnHide && ctx.state === "running") void ctx.suspend().catch(() => undefined);
      } else if (this.unlocked || ctx.state !== "closed") {
        // iOS moves the context to "interrupted" after calls / app switches.
        if ((ctx.state as string) !== "running") void ctx.resume().then(() => this.ensureAmbience()).catch(() => undefined);
      }
    });
    window.addEventListener("pageshow", () => {
      const ctx = this.ctx;
      if (ctx && (ctx.state as string) !== "running") void ctx.resume().catch(() => undefined);
    });
  }

  private startGamepadPoll(): void {
    if (this.gesturePoll !== null || typeof window === "undefined") return;
    this.gesturePoll = window.setInterval(() => {
      if (this.unlocked || this.failed) {
        if (this.gesturePoll !== null) window.clearInterval(this.gesturePoll);
        this.gesturePoll = null;
        return;
      }
      try {
        const pads = navigator.getGamepads?.() ?? [];
        for (const p of pads) {
          if (p && p.buttons.some((b) => b.pressed)) {
            void this.unlock();
            return;
          }
        }
      } catch {
        /* ignore */
      }
    }, 250);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : this.opts.masterVolume, this.ctx.currentTime, 0.03);
    }
  }

  setMasterVolume(v: number): void {
    this.opts.masterVolume = Math.max(0, Math.min(1, v));
    this.setMuted(this.muted);
  }

  setBusVolume(bus: BusName, v: number): void {
    const b = this.buses?.[bus];
    if (b && this.ctx) b.gain.setTargetAtTime(BUS_GAIN[bus] * Math.max(0, Math.min(2, v)), this.ctx.currentTime, 0.03);
  }

  /** Pause menu: sweep a lowpass down so the whole mix sounds muffled. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!this.muffle || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.muffle.frequency.cancelScheduledValues(t);
    this.muffle.frequency.setTargetAtTime(paused ? 380 : 20000, t, paused ? 0.08 : 0.12);
    if (paused) this.uiSweep(true);
  }

  get isPaused(): boolean {
    return this.paused;
  }

  setQuality(q: "low" | "balanced" | "high"): void {
    this.opts.quality = q;
    this.budget = VOICE_BUDGET[q];
  }

  /** Stop everything and release the context. */
  dispose(): void {
    try {
      this.beds?.stop();
      void this.ctx?.close();
    } catch {
      /* ignore */
    }
    this.ctx = null;
    this.beds = null;
    this.ambientRunning = false;
  }

  // -------------------------------------------------------------------------
  // Graph construction
  // -------------------------------------------------------------------------

  private buildGraph(ctx: AudioContext): void {
    this.masterIn = ctx.createGain();
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = "lowpass";
    this.muffle.frequency.value = 20000;
    this.muffle.Q.value = 0.7;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.opts.masterVolume;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 8;
    this.comp.ratio.value = 6;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.16;
    this.clipper = ctx.createWaveShaper();
    this.clipper.curve = SoundscapeV2.softClipCurve(2048, 1.25);
    this.clipper.oversample = "2x";

    this.masterIn.connect(this.muffle);
    this.muffle.connect(this.master);
    this.master.connect(this.comp);
    this.comp.connect(this.clipper);
    this.clipper.connect(ctx.destination);

    const mk = (name: BusName): [GainNode, GainNode] => {
      const bus = ctx.createGain();
      bus.gain.value = BUS_GAIN[name];
      bus.connect(this.masterIn as GainNode);
      const send = ctx.createGain();
      send.gain.value = REVERB_SEND[name];
      bus.connect(send);
      return [bus, send];
    };
    const [sfx, sfxSend] = mk("sfx");
    const [amb, ambSend] = mk("ambience");
    const [ui, uiSend] = mk("ui");
    const [voice, voiceSend] = mk("voice");
    this.buses = { sfx, ambience: amb, ui, voice };
    this.sends = { sfx: sfxSend, ambience: ambSend, ui: uiSend, voice: voiceSend };

    this.convolver = ctx.createConvolver();
    this.convolver.normalize = true;
    this.convolver.buffer = this.buildBunkerIR(ctx, IR_SECONDS[this.opts.quality]);
    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = REVERB_RETURN;
    // Keep the tail from muddying the low end.
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 140;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 6500;
    for (const s of Object.values(this.sends)) s.connect(hp);
    hp.connect(this.convolver);
    this.convolver.connect(lp);
    lp.connect(this.reverbReturn);
    this.reverbReturn.connect(this.masterIn);

    this.white = this.makeNoise(ctx, 2.0, "white");
    this.brown = this.makeNoise(ctx, 3.0, "brown");
  }

  /** Gentle tanh saturation: linear near zero, rounds peaks toward ±1. */
  static softClipCurve(n: number, drive: number): Float32Array<ArrayBuffer> {
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    const norm = Math.tanh(drive);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * drive) / norm;
    }
    return curve;
  }

  private makeNoise(ctx: AudioContext, seconds: number, kind: "white" | "brown"): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === "white") d[i] = w;
      else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
    return buf;
  }

  /**
   * Procedural concrete bunker IR: ~12 ms pre-delay, sparse early reflections
   * from parallel concrete walls with metallic flutter, then a decorrelated
   * exponentially decaying noise tail with progressive high-frequency damping.
   */
  private buildBunkerIR(ctx: AudioContext, seconds: number): AudioBuffer {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    const preDelay = Math.floor(sr * 0.012);
    // Early reflections (ms, gain): first wall, floor, ceiling, far wall, corners.
    const early: Array<[number, number]> = [
      [0, 0.9], [7, 0.62], [11, -0.5], [17, 0.44], [23, -0.36], [31, 0.3], [38, 0.26], [47, -0.22],
      [59, 0.18], [71, 0.15], [86, -0.12], [104, 0.1], [127, 0.08],
    ];
    const decay = 6.9 / seconds; // ~ -60 dB at the end
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lpState = 0;
      for (let i = preDelay; i < len; i++) {
        const t = (i - preDelay) / sr;
        const env = Math.exp(-decay * t);
        // Damping: lowpass coefficient rises over time (tail gets darker).
        const a = 0.55 - 0.4 * Math.min(1, t / seconds);
        const n = Math.random() * 2 - 1;
        lpState += a * (n - lpState);
        // Slight density ramp so the tail blooms instead of clicking.
        const density = Math.min(1, t / 0.06);
        d[i] = lpState * env * density * 0.8;
      }
      for (const [ms, g] of early) {
        const jitter = ch === 1 ? 1.7 : 0; // decorrelate channels
        const idx = preDelay + Math.floor(((ms + jitter) / 1000) * sr);
        if (idx < len) d[idx] = (d[idx] ?? 0) + g * (ch === 1 && g < 0 ? -0.85 : 1);
        // Metallic flutter: a short ringing burst after strong reflections.
        if (Math.abs(g) > 0.3) {
          const ringHz = 1850 + ch * 230 + ms * 9;
          for (let k = 0; k < Math.floor(sr * 0.03); k++) {
            const j = idx + k;
            if (j >= len) break;
            d[j] = (d[j] ?? 0) + g * 0.18 * Math.sin((2 * Math.PI * ringHz * k) / sr) * Math.exp(-k / (sr * 0.008));
          }
        }
      }
    }
    return buf;
  }

  // -------------------------------------------------------------------------
  // Voice management
  // -------------------------------------------------------------------------

  private get ready(): boolean {
    return !!this.ctx && !!this.buses && !this.failed && (this.ctx.state as string) === "running";
  }

  private now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  private rand(): number {
    // xorshift32, cheap and deterministic-ish
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 0xffffffff;
  }

  private limited(key: string): boolean {
    const min = RATE_LIMIT[key];
    if (min === undefined) return false;
    const t = this.now();
    const last = this.lastPlay.get(key);
    if (last !== undefined && t - last < min) return true;
    this.lastPlay.set(key, t);
    return false;
  }

  private prune(): void {
    const t = this.now();
    this.voices = this.voices.filter((v) => v.end > t);
  }

  /** Allocate a voice bus for a sound. Returns null if it should be dropped. */
  private alloc(bus: BusName, duration: number, priority: Priority, spatial?: SpatialHint, reverb = 1): Voice | null {
    if (!this.ready || !this.ctx || !this.buses) return null;
    const ctx = this.ctx;
    this.prune();
    if (this.voices.length >= this.budget) {
      // Steal the lowest-priority, soonest-ending voice if it is less important.
      let victim: Voice | null = null;
      for (const v of this.voices) {
        if (v.priority > priority && (!victim || v.priority > victim.priority || (v.priority === victim.priority && v.end < victim.end))) victim = v;
      }
      if (!victim) {
        if (priority >= 2) return null;
        victim = this.voices.reduce((a, b) => (a.end < b.end ? a : b));
      }
      try {
        victim.out.gain.cancelScheduledValues(ctx.currentTime);
        victim.out.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
        for (const s of victim.sources) s.stop(ctx.currentTime + 0.05);
      } catch {
        /* ignore */
      }
      this.voices = this.voices.filter((v) => v !== victim);
    }

    const out = ctx.createGain();
    let dist = spatial?.distance;
    if (dist === undefined && spatial?.x !== undefined && spatial.z !== undefined) {
      dist = Math.hypot(spatial.x - this.listener.x, spatial.z - this.listener.z);
    }
    let head: AudioNode = out;
    if (dist !== undefined && dist > 0.5) {
      // Inverse-ish distance law, floor at 0.06 so far threats stay audible.
      const att = Math.max(0.06, 1 / (1 + Math.max(0, dist - 1) * 0.11 + Math.max(0, dist - 1) ** 2 * 0.004));
      out.gain.value = att;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = Math.max(700, 18000 / (1 + dist * 0.09));
      out.connect(lp);
      head = lp;
    }
    let pan = spatial?.pan;
    if (pan === undefined && spatial?.x !== undefined && spatial.z !== undefined && typeof ctx.createStereoPanner === "function") {
      const dx = spatial.x - this.listener.x;
      const dz = spatial.z - this.listener.z;
      // Camera forward is (-sin yaw, -cos yaw); right is (cos yaw, -sin yaw).
      const right = dx * Math.cos(this.listener.yaw) - dz * Math.sin(this.listener.yaw);
      const len = Math.hypot(dx, dz) || 1;
      pan = Math.max(-1, Math.min(1, right / len)) * 0.8;
    }
    if (pan !== undefined && typeof ctx.createStereoPanner === "function") {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      head.connect(p);
      head = p;
    }
    head.connect(this.buses[bus]);
    if (reverb > 1 && this.convolver) {
      // Extra per-voice send scaling is approximated by routing a copy.
      const extra = ctx.createGain();
      extra.gain.value = REVERB_SEND[bus] * (reverb - 1);
      head.connect(extra);
      extra.connect(this.convolver);
    }
    const v: Voice = { out, priority, end: ctx.currentTime + duration + 0.1, sources: [] };
    this.voices.push(v);
    return v;
  }

  // -------------------------------------------------------------------------
  // Synth primitives (all connect into a voice's "out")
  // -------------------------------------------------------------------------

  private env(v: Voice, t: number, attack: number, peak: number, decay: number, dest?: AudioNode): GainNode {
    const ctx = this.ctx as AudioContext;
    const g = ctx.createGain();
    const p = Math.max(0.0002, peak);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(p, t + Math.max(0.001, attack));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.002, attack) + Math.max(0.005, decay));
    g.connect(dest ?? v.out);
    return g;
  }

  private track(v: Voice, s: AudioScheduledSourceNode, stopAt: number): void {
    v.sources.push(s);
    try {
      s.stop(stopAt);
    } catch {
      /* ignore */
    }
    s.onended = () => {
      try {
        s.disconnect();
      } catch {
        /* ignore */
      }
    };
  }

  private osc(
    v: Voice,
    o: {
      t: number;
      type?: OscillatorType;
      f0: number;
      f1?: number;
      sweep?: number;
      dur: number;
      attack?: number;
      peak: number;
      detune?: number;
      dest?: AudioNode;
      curve?: PeriodicWave;
    },
  ): OscillatorNode {
    const ctx = this.ctx as AudioContext;
    const osc = ctx.createOscillator();
    if (o.curve) osc.setPeriodicWave(o.curve);
    else osc.type = o.type ?? "sine";
    if (o.detune) osc.detune.value = o.detune;
    osc.frequency.setValueAtTime(Math.max(10, o.f0), o.t);
    if (o.f1 !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(10, o.f1), o.t + (o.sweep ?? o.dur));
    const g = this.env(v, o.t, o.attack ?? 0.002, o.peak, o.dur, o.dest);
    osc.connect(g);
    osc.start(o.t);
    this.track(v, osc, o.t + (o.attack ?? 0.002) + o.dur + 0.03);
    return osc;
  }

  private noise(
    v: Voice,
    o: {
      t: number;
      dur: number;
      attack?: number;
      peak: number;
      filter?: BiquadFilterType;
      freq: number;
      freq1?: number;
      q?: number;
      brown?: boolean;
      rate?: number;
      dest?: AudioNode;
    },
  ): AudioBufferSourceNode {
    const ctx = this.ctx as AudioContext;
    const src = ctx.createBufferSource();
    src.buffer = o.brown ? this.brown : this.white;
    src.loop = true;
    src.playbackRate.value = o.rate ?? 0.9 + this.rand() * 0.2;
    const f = ctx.createBiquadFilter();
    f.type = o.filter ?? "bandpass";
    f.frequency.setValueAtTime(Math.max(20, o.freq), o.t);
    if (o.freq1 !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.freq1), o.t + o.dur);
    f.Q.value = o.q ?? 0.9;
    const attack = o.attack ?? 0.001;
    const g = this.env(v, o.t, attack, o.peak, o.dur, o.dest);
    src.connect(f);
    f.connect(g);
    const offset = this.rand() * 1.5;
    src.start(o.t, offset);
    this.track(v, src, o.t + attack + o.dur + 0.03);
    return src;
  }

  /** Short resonant metallic ping (modal partials). */
  private metal(v: Voice, t: number, base: number, dur: number, peak: number, partials: number[] = [1, 2.76, 5.4, 8.93]): void {
    partials.forEach((p, i) => {
      this.osc(v, { t, type: "sine", f0: base * p, dur: dur / (1 + i * 0.6), peak: peak / (1 + i * 0.9) });
    });
  }

  /** Click transient: tiny highpassed noise tick. */
  private click(v: Voice, t: number, peak: number, freq = 3500, dur = 0.012): void {
    this.noise(v, { t, dur, peak, filter: "highpass", freq });
  }

  // -------------------------------------------------------------------------
  // Spatial listener
  // -------------------------------------------------------------------------

  setListener(x: number, z: number, yaw = 0): void {
    this.listener = { x, z, yaw };
  }

  // -------------------------------------------------------------------------
  // Weapons
  // -------------------------------------------------------------------------

  private resolveWeapon(id: string): WeaponSoundId {
    switch (id) {
      case "kestrel":
      case "ripper":
      case "breachmaw":
      case "vesper":
      case "longwake":
      case "resonator":
      case "nullLance":
      case "eclipseRail":
      case "graviton":
      case "aetherSiphon":
        return id;
      case "null-lance":
      case "null_lance":
        return "nullLance";
      case "eclipse-rail":
      case "eclipse_rail":
        return "eclipseRail";
      case "aether-siphon":
      case "aether_siphon":
        return "aetherSiphon";
      default:
        return "kestrel";
    }
  }

  shot(weapon: WeaponSoundId | string): void {
    if (!this.ready) return;
    const w = this.resolveWeapon(weapon);
    const t = this.now();
    switch (w) {
      case "kestrel":
        this.ballistic(t, { crack: 0.055, crackF: 2600, crackP: 0.75, bodyF: 420, bodyP: 0.55, sub: 120, subEnd: 48, subP: 0.7, subD: 0.16, tail: 1.3, bolt: 0.035, mech: 2900 });
        this.casingLater(t + 0.28 + this.rand() * 0.1);
        break;
      case "ripper":
        this.ballistic(t, { crack: 0.04, crackF: 3200, crackP: 0.6, bodyF: 560, bodyP: 0.42, sub: 140, subEnd: 60, subP: 0.45, subD: 0.1, tail: 1.0, bolt: 0.022, mech: 3600 });
        if (this.rand() < 0.5) this.casingLater(t + 0.2 + this.rand() * 0.1);
        break;
      case "vesper":
        this.ballistic(t, { crack: 0.06, crackF: 2200, crackP: 0.8, bodyF: 330, bodyP: 0.62, sub: 105, subEnd: 42, subP: 0.8, subD: 0.2, tail: 1.5, bolt: 0.04, mech: 2500 });
        this.casingLater(t + 0.3 + this.rand() * 0.1);
        break;
      case "breachmaw":
        this.breachmaw(t);
        break;
      case "longwake":
      case "eclipseRail":
        this.eclipseRail(t);
        break;
      case "nullLance":
        this.nullLance(t);
        break;
      case "resonator":
      case "graviton":
        this.graviton(t);
        break;
      case "aetherSiphon":
        this.aetherSiphon(t);
        break;
    }
  }

  private ballistic(
    t: number,
    p: { crack: number; crackF: number; crackP: number; bodyF: number; bodyP: number; sub: number; subEnd: number; subP: number; subD: number; tail: number; bolt: number; mech: number },
  ): void {
    const v = this.alloc("sfx", 2.2, 0, undefined, p.tail);
    if (!v) return;
    // 1. transient crack
    this.noise(v, { t, dur: p.crack, peak: p.crackP, filter: "highpass", freq: p.crackF });
    this.noise(v, { t, dur: p.crack * 1.6, peak: p.crackP * 0.5, filter: "bandpass", freq: p.crackF * 0.6, q: 0.7 });
    // 2. body punch (mid noise + pitched thump)
    this.noise(v, { t, dur: p.crack * 2.4, peak: p.bodyP, filter: "bandpass", freq: p.bodyF * 2.2, freq1: p.bodyF, q: 1.1 });
    this.osc(v, { t, type: "triangle", f0: p.bodyF * 0.9, f1: p.bodyF * 0.35, sweep: 0.06, dur: 0.09, peak: p.bodyP * 0.6 });
    // 3. sub-bass thump
    this.osc(v, { t, type: "sine", f0: p.sub, f1: p.subEnd, sweep: p.subD * 0.8, dur: p.subD, peak: p.subP });
    // 4. mechanical bolt / slide
    this.click(v, t + p.bolt, 0.22, p.mech, 0.01);
    this.metal(v, t + p.bolt + 0.012, p.mech * 0.8, 0.035, 0.08, [1, 2.3]);
    // 5. bunker tail is the reverb send (scaled by p.tail)
    this.noise(v, { t: t + 0.05, dur: 0.35, attack: 0.03, peak: 0.08, filter: "bandpass", freq: 900, freq1: 400, q: 0.6 });
  }

  private breachmaw(t: number): void {
    const v = this.alloc("sfx", 2.6, 0, undefined, 1.8);
    if (!v) return;
    // Booming scatter: wide low blast + bright pellet spray
    this.noise(v, { t, dur: 0.16, peak: 0.8, filter: "lowpass", freq: 3800, freq1: 700 });
    this.noise(v, { t, dur: 0.07, peak: 0.7, filter: "highpass", freq: 1800 });
    this.osc(v, { t, type: "sine", f0: 95, f1: 32, sweep: 0.22, dur: 0.32, peak: 0.85 });
    this.osc(v, { t, type: "triangle", f0: 180, f1: 60, sweep: 0.12, dur: 0.16, peak: 0.5 });
    // Rolling boom tail
    this.noise(v, { t: t + 0.08, dur: 0.6, attack: 0.04, peak: 0.16, filter: "bandpass", freq: 500, freq1: 180, q: 0.5, brown: true });
    // Pump rack foley: back-stroke clack, forward-stroke clack, shell eject
    const p1 = t + 0.34;
    const p2 = t + 0.52;
    this.click(v, p1, 0.3, 1800, 0.014);
    this.noise(v, { t: p1, dur: 0.05, peak: 0.22, filter: "bandpass", freq: 900, q: 2.5 });
    this.metal(v, p1, 1250, 0.06, 0.08, [1, 1.9]);
    this.noise(v, { t: p1 + 0.03, dur: 0.14, attack: 0.02, peak: 0.08, filter: "bandpass", freq: 2400, freq1: 1400, q: 1.5 }); // slide scrape
    this.click(v, p2, 0.36, 2400, 0.014);
    this.noise(v, { t: p2, dur: 0.06, peak: 0.26, filter: "bandpass", freq: 700, q: 2.2 });
    this.metal(v, p2, 980, 0.08, 0.1, [1, 2.1]);
    this.casingLater(p1 + 0.06, true);
  }

  private nullLance(t: number): void {
    const v = this.alloc("sfx", 2.2, 0, undefined, 1.4);
    if (!v) return;
    // Plasma rail sweep: rising charge crack then a downward energy sweep
    this.noise(v, { t, dur: 0.05, peak: 0.55, filter: "highpass", freq: 4000 });
    this.osc(v, { t, type: "sawtooth", f0: 320, f1: 2600, sweep: 0.05, dur: 0.07, peak: 0.28 });
    this.osc(v, { t: t + 0.04, type: "sawtooth", f0: 2400, f1: 220, sweep: 0.26, dur: 0.3, peak: 0.32 });
    this.osc(v, { t: t + 0.04, type: "square", f0: 1210, f1: 115, sweep: 0.26, dur: 0.28, peak: 0.12, detune: 14 });
    this.noise(v, { t, dur: 0.28, peak: 0.3, filter: "bandpass", freq: 5000, freq1: 600, q: 3 });
    this.osc(v, { t, type: "sine", f0: 140, f1: 50, sweep: 0.18, dur: 0.24, peak: 0.55 });
    // crackle
    for (let i = 0; i < 4; i++) this.click(v, t + 0.06 + i * 0.045 + this.rand() * 0.02, 0.1, 3000 + this.rand() * 3000, 0.008);
  }

  private eclipseRail(t: number): void {
    const v = this.alloc("sfx", 3.0, 0, undefined, 2.0);
    if (!v) return;
    // Thunderous electromagnetic crack
    this.noise(v, { t, dur: 0.03, peak: 1.0, filter: "highpass", freq: 5000 });
    this.noise(v, { t, dur: 0.22, peak: 0.6, filter: "bandpass", freq: 3500, freq1: 300, q: 1.2 });
    this.osc(v, { t, type: "sawtooth", f0: 1800, f1: 60, sweep: 0.35, dur: 0.45, peak: 0.3 });
    this.osc(v, { t, type: "sine", f0: 70, f1: 24, sweep: 0.5, dur: 0.7, peak: 1.0 });
    // Coil whine discharge
    this.osc(v, { t: t + 0.02, type: "triangle", f0: 4200, f1: 900, sweep: 0.5, dur: 0.55, peak: 0.08 });
    // Thunder roll
    this.noise(v, { t: t + 0.1, dur: 1.1, attack: 0.08, peak: 0.22, filter: "lowpass", freq: 600, freq1: 120, brown: true });
    for (let i = 0; i < 6; i++) this.click(v, t + 0.03 + i * 0.03 + this.rand() * 0.02, 0.12, 2500 + this.rand() * 4000, 0.006);
  }

  private graviton(t: number): void {
    const ctx = this.ctx as AudioContext;
    const v = this.alloc("sfx", 2.4, 0, undefined, 1.6);
    if (!v) return;
    // Implosion swell: reverse-like noise rising into the shot
    this.noise(v, { t, dur: 0.05, attack: 0.04, peak: 0.3, filter: "bandpass", freq: 300, freq1: 1800, q: 2 });
    // Deep resonant wub: saw through a resonant lowpass with LFO-swept cutoff
    const saw = ctx.createOscillator();
    saw.type = "sawtooth";
    saw.frequency.setValueAtTime(58, t);
    saw.frequency.exponentialRampToValueAtTime(34, t + 0.6);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 9;
    lp.frequency.setValueAtTime(1400, t);
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.setValueAtTime(11, t);
    lfo.frequency.exponentialRampToValueAtTime(4, t + 0.6);
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(900, t);
    lfoDepth.gain.exponentialRampToValueAtTime(80, t + 0.6);
    lfo.connect(lfoDepth);
    lfoDepth.connect(lp.frequency);
    const g = this.env(v, t + 0.02, 0.01, 0.7, 0.65);
    saw.connect(lp);
    lp.connect(g);
    saw.start(t);
    lfo.start(t);
    this.track(v, saw, t + 0.75);
    this.track(v, lfo, t + 0.75);
    // Sub drop + collapse thump
    this.osc(v, { t: t + 0.02, type: "sine", f0: 80, f1: 26, sweep: 0.5, dur: 0.7, peak: 0.65 });
    this.noise(v, { t: t + 0.05, dur: 0.3, peak: 0.25, filter: "lowpass", freq: 900, freq1: 150, brown: true });
  }

  private aetherSiphon(t: number): void {
    const v = this.alloc("sfx", 2.4, 0, undefined, 1.7);
    if (!v) return;
    // Crystalline hum discharge: inharmonic bell partials + shimmer
    const base = 740;
    [1, 2.01, 2.99, 4.2, 5.43].forEach((p, i) => {
      this.osc(v, { t, type: "sine", f0: base * p, f1: base * p * 0.92, sweep: 0.4, dur: 0.55 / (1 + i * 0.35), peak: 0.22 / (1 + i * 0.5) });
    });
    this.osc(v, { t, type: "sine", f0: base * 1.5, dur: 0.35, peak: 0.1, detune: 9 });
    this.noise(v, { t, dur: 0.25, peak: 0.2, filter: "bandpass", freq: 6000, freq1: 2500, q: 4 });
    this.osc(v, { t, type: "sine", f0: 160, f1: 70, sweep: 0.2, dur: 0.25, peak: 0.4 });
    // Siphon pull: airy downward whoosh
    this.noise(v, { t: t + 0.05, dur: 0.4, attack: 0.05, peak: 0.12, filter: "bandpass", freq: 3000, freq1: 500, q: 2 });
  }

  private casingLater(t: number, shell = false): void {
    if (this.limited("casing")) return;
    const v = this.alloc("sfx", 0.8, 3);
    if (!v) return;
    this.casing(v, t, shell);
  }

  /** Brass casing (or shotgun shell) bouncing on concrete: 3–4 tiny metallic ticks. */
  casing(v: Voice | null = null, t0?: number, shell = false): void {
    const t = t0 ?? this.now();
    const voice = v ?? this.alloc("sfx", 0.8, 3);
    if (!voice) return;
    const base = shell ? 1500 + this.rand() * 300 : 4200 + this.rand() * 1800;
    let dt = 0;
    const bounces = 3 + Math.floor(this.rand() * 2);
    for (let i = 0; i < bounces; i++) {
      this.metal(voice, t + dt, base * (1 + this.rand() * 0.08), 0.05 - i * 0.008, (shell ? 0.12 : 0.07) * (1 - i * 0.22), [1, 1.52, 2.21]);
      dt += 0.11 * Math.pow(0.62, i) + 0.02;
    }
  }

  // -------------------------------------------------------------------------
  // Melee
  // -------------------------------------------------------------------------

  /** Knife swing. Pass hit=false for a miss (swoosh only). */
  melee(hit = true, armor = false, spatial?: SpatialHint): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("sfx", 1.2, 0, spatial, 1.1);
    if (!v) return;
    // Air swoosh: bandpassed noise sweeping down
    this.noise(v, { t, dur: 0.16, attack: 0.05, peak: 0.35, filter: "bandpass", freq: 3200, freq1: 700, q: 1.8 });
    if (!hit) return;
    const ti = t + 0.11;
    // Wet flesh impact: low thump + squelchy filtered noise
    this.osc(v, { t: ti, type: "sine", f0: 150, f1: 55, sweep: 0.09, dur: 0.14, peak: 0.7 });
    this.noise(v, { t: ti, dur: 0.12, peak: 0.45, filter: "lowpass", freq: 1400, freq1: 300 });
    this.noise(v, { t: ti + 0.01, dur: 0.09, peak: 0.25, filter: "bandpass", freq: 600, freq1: 250, q: 3.5 });
    if (armor) {
      this.metal(v, ti, 1650, 0.35, 0.22, [1, 2.41, 3.87, 5.12]);
      this.click(v, ti, 0.3, 4500, 0.008);
    }
  }

  knife(hit = true, armor = false, spatial?: SpatialHint): void {
    this.melee(hit, armor, spatial);
  }

  // -------------------------------------------------------------------------
  // Reload & interaction foley
  // -------------------------------------------------------------------------

  /**
   * Reload foley. If the weapon's reload duration (seconds) is given, the
   * mag-in and bolt are spread across it; otherwise a ~0.9 s default is used.
   */
  reload(weapon?: WeaponSoundId | string, duration?: number): void {
    if (!this.ready) return;
    const t = this.now();
    const d = Math.max(0.6, Math.min(3.5, duration ?? 0.95));
    const w = weapon ? this.resolveWeapon(weapon) : "kestrel";
    const v = this.alloc("sfx", d + 1.0, 1, undefined, 0.8);
    if (!v) return;
    if (w === "breachmaw") {
      // Shell-by-shell loading: a few shells pushed in, then pump
      const shells = 3;
      for (let i = 0; i < shells; i++) {
        const ts = t + 0.15 + (i * (d - 0.5)) / shells;
        this.click(v, ts, 0.2, 1600, 0.012);
        this.noise(v, { t: ts, dur: 0.06, peak: 0.18, filter: "bandpass", freq: 650, q: 2 });
      }
      this.pump(v, t + d - 0.2);
      return;
    }
    // mag-out click
    this.click(v, t + 0.05, 0.25, 2800, 0.01);
    this.noise(v, { t: t + 0.05, dur: 0.035, peak: 0.18, filter: "bandpass", freq: 1500, q: 3 });
    this.noise(v, { t: t + 0.1, dur: 0.12, attack: 0.02, peak: 0.06, filter: "bandpass", freq: 2200, freq1: 1200, q: 1.2 }); // hand shuffle
    // mag-in snap
    const tin = t + d * 0.55;
    this.click(v, tin, 0.32, 2200, 0.012);
    this.noise(v, { t: tin, dur: 0.05, peak: 0.28, filter: "bandpass", freq: 850, q: 2.4 });
    this.osc(v, { t: tin, type: "triangle", f0: 320, f1: 180, sweep: 0.04, dur: 0.05, peak: 0.15 });
    // bolt / slide rack
    this.pump(v, t + d * 0.85);
  }

  private pump(v: Voice, t: number): void {
    this.click(v, t, 0.26, 2600, 0.01);
    this.metal(v, t, 1900, 0.05, 0.08, [1, 2.2]);
    this.click(v, t + 0.09, 0.3, 3100, 0.01);
    this.noise(v, { t: t + 0.09, dur: 0.04, peak: 0.22, filter: "bandpass", freq: 1100, q: 2 });
  }

  dryFire(): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("sfx", 0.3, 1, undefined, 0.6);
    if (!v) return;
    this.click(v, t, 0.35, 3800, 0.006);
    this.metal(v, t, 2600, 0.04, 0.12, [1, 1.8]);
  }

  /** Legacy "deny" cue: dry click if out of ammo, otherwise a dull rejection thud. */
  deny(text?: string): void {
    if (!this.ready) return;
    if (text === "No ammo") {
      this.dryFire();
      return;
    }
    const t = this.now();
    const v = this.alloc("ui", 0.4, 1);
    if (!v) return;
    this.osc(v, { t, type: "square", f0: 150, f1: 110, sweep: 0.1, dur: 0.14, peak: 0.16 });
    this.osc(v, { t: t + 0.1, type: "square", f0: 120, f1: 90, sweep: 0.1, dur: 0.14, peak: 0.14 });
  }

  repair(spatial?: SpatialHint): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("sfx", 1.2, 1, spatial, 1.2);
    if (!v) return;
    // Two hammer strikes on wood: knock resonance + wood knock body
    for (let i = 0; i < 2; i++) {
      const ts = t + i * 0.17;
      this.noise(v, { t: ts, dur: 0.05, peak: 0.5, filter: "bandpass", freq: 1200, q: 1.2 });
      this.osc(v, { t: ts, type: "sine", f0: 210, f1: 150, sweep: 0.06, dur: 0.1, peak: 0.45 });
      this.osc(v, { t: ts, type: "triangle", f0: 430, f1: 380, sweep: 0.05, dur: 0.06, peak: 0.18 });
      this.click(v, ts, 0.12, 3000, 0.005);
    }
    // nail squeak
    this.osc(v, { t: t + 0.36, type: "sawtooth", f0: 1800, f1: 2300, sweep: 0.08, dur: 0.08, peak: 0.025 });
  }

  door(spatial?: SpatialHint): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("sfx", 2.6, 1, spatial, 1.6);
    if (!v) return;
    // Pneumatic hiss
    this.noise(v, { t, dur: 0.55, attack: 0.03, peak: 0.32, filter: "bandpass", freq: 5500, freq1: 2500, q: 0.8 });
    // Heavy slab grinding
    this.noise(v, { t: t + 0.1, dur: 0.7, attack: 0.1, peak: 0.2, filter: "lowpass", freq: 400, freq1: 200, brown: true });
    this.osc(v, { t: t + 0.1, type: "sawtooth", f0: 48, f1: 42, sweep: 0.6, dur: 0.6, peak: 0.12 });
    // Lock clunk
    const tc = t + 0.85;
    this.osc(v, { t: tc, type: "sine", f0: 90, f1: 45, sweep: 0.12, dur: 0.22, peak: 0.75 });
    this.metal(v, tc, 520, 0.3, 0.2, [1, 2.3, 3.9]);
    this.click(v, tc, 0.3, 2000, 0.01);
  }

  buy(): void {
    this.salvageChime();
  }

  salvageChime(): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("ui", 0.9, 1);
    if (!v) return;
    // Cash-register style: bright bell ding + mechanical drawer tick
    this.click(v, t, 0.12, 3000, 0.008);
    [1318, 1976].forEach((f, i) => this.osc(v, { t: t + 0.02 + i * 0.07, type: "sine", f0: f, dur: 0.35, peak: 0.16 }));
    this.osc(v, { t: t + 0.02, type: "triangle", f0: 2637, dur: 0.18, peak: 0.05 });
  }

  perk(): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("ui", 2.2, 0, undefined, 1.5);
    if (!v) return;
    // Harmonic power-up sting: rising arpeggio over a swelling pad
    const notes = [220, 277.18, 329.63, 440, 554.37, 659.25];
    notes.forEach((f, i) => {
      this.osc(v, { t: t + i * 0.07, type: "triangle", f0: f, dur: 0.6, attack: 0.01, peak: 0.14 });
      this.osc(v, { t: t + i * 0.07, type: "sine", f0: f * 2, dur: 0.4, peak: 0.05 });
    });
    this.osc(v, { t, type: "sawtooth", f0: 110, f1: 220, sweep: 0.5, dur: 0.9, attack: 0.2, peak: 0.08 });
    this.noise(v, { t, dur: 0.6, attack: 0.25, peak: 0.08, filter: "bandpass", freq: 800, freq1: 5000, q: 2 });
  }

  /** Glyph puzzle. correct=true plays an ascending pitch for step 1..3; false plays a dissonant buzz. */
  glyph(correct: boolean, step?: number): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("sfx", 2.0, 0, undefined, 1.8);
    if (!v) return;
    if (correct) {
      const s = Math.max(1, Math.min(3, step ?? this.glyphStep + 1));
      this.glyphStep = s >= 3 ? 0 : s;
      const f = [392, 493.88, 587.33][s - 1] ?? 392;
      [1, 2.0, 3.01, 4.2].forEach((p, i) => this.osc(v, { t, type: "sine", f0: f * p, dur: 1.2 / (1 + i * 0.5), attack: 0.004, peak: 0.2 / (1 + i * 0.7) }));
      if (s === 3) {
        // Final glyph: resolving chord + chamber unseal rumble
        [587.33, 739.99, 880].forEach((n) => this.osc(v, { t: t + 0.35, type: "sine", f0: n, dur: 1.4, attack: 0.05, peak: 0.1 }));
      }
    } else {
      this.glyphStep = 0;
      // Dissonant buzz: minor-second cluster through a distorted-ish square
      [146.83, 155.56, 207.65].forEach((f) => this.osc(v, { t, type: "sawtooth", f0: f, f1: f * 0.94, sweep: 0.5, dur: 0.55, peak: 0.12 }));
      this.noise(v, { t, dur: 0.4, peak: 0.12, filter: "bandpass", freq: 700, q: 5 });
    }
  }

  power(): void {
    if (!this.ready) return;
    const t = this.now();
    this.setPower(true);
    const v = this.alloc("sfx", 4.0, 0, undefined, 1.6);
    if (!v) return;
    // Breaker clunk
    this.osc(v, { t, type: "sine", f0: 80, f1: 40, sweep: 0.1, dur: 0.2, peak: 0.8 });
    this.metal(v, t, 380, 0.25, 0.22, [1, 2.1, 3.4]);
    this.click(v, t, 0.35, 1800, 0.012);
    // Generator turbine ramp-up: rising saw + whirring noise + electrical arc
    const ramp = 2.2;
    this.osc(v, { t: t + 0.15, type: "sawtooth", f0: 28, f1: 92, sweep: ramp, dur: ramp + 0.4, attack: 0.3, peak: 0.22 });
    this.osc(v, { t: t + 0.15, type: "triangle", f0: 56, f1: 184, sweep: ramp, dur: ramp + 0.4, attack: 0.3, peak: 0.1 });
    this.noise(v, { t: t + 0.15, dur: ramp + 0.3, attack: 0.4, peak: 0.14, filter: "bandpass", freq: 300, freq1: 2400, q: 3 });
    for (let i = 0; i < 5; i++) this.click(v, t + 0.3 + this.rand() * 1.2, 0.1, 3500 + this.rand() * 3000, 0.01);
    // Lights-on relay thunk and hum bloom
    this.metal(v, t + ramp + 0.2, 700, 0.2, 0.12, [1, 2.5]);
  }

  mystery(): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("sfx", 2.5, 1, undefined, 1.8);
    if (!v) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.osc(v, { t: t + i * 0.12, type: "sine", f0: f, dur: 0.8, attack: 0.01, peak: 0.14 });
      this.osc(v, { t: t + i * 0.12, type: "triangle", f0: f * 1.5, dur: 0.4, peak: 0.04 });
    });
    this.noise(v, { t, dur: 1.0, attack: 0.3, peak: 0.06, filter: "bandpass", freq: 1200, freq1: 4000, q: 3 });
  }

  discover(): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("ui", 1.2, 1);
    if (!v) return;
    [659.25, 987.77].forEach((f, i) => this.osc(v, { t: t + i * 0.1, type: "sine", f0: f, dur: 0.6, peak: 0.12 }));
  }

  explode(spatial?: SpatialHint): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("sfx", 2.6, 0, spatial, 1.8);
    if (!v) return;
    this.noise(v, { t, dur: 0.35, peak: 0.8, filter: "lowpass", freq: 2500, freq1: 200 });
    this.noise(v, { t, dur: 0.25, peak: 0.4, filter: "bandpass", freq: 500, freq1: 200, q: 1.5, brown: true }); // wet bloom burst
    this.osc(v, { t, type: "sine", f0: 90, f1: 28, sweep: 0.4, dur: 0.6, peak: 0.9 });
    this.noise(v, { t: t + 0.1, dur: 0.9, attack: 0.05, peak: 0.15, filter: "lowpass", freq: 500, freq1: 100, brown: true });
  }

  // -------------------------------------------------------------------------
  // Hit feedback / player
  // -------------------------------------------------------------------------

  hit(head: boolean): void {
    if (head) this.headshot();
    else this.hitmarker();
  }

  hitmarker(): void {
    if (!this.ready || this.limited("hit")) return;
    const t = this.now();
    const v = this.alloc("ui", 0.15, 0, undefined, 0.2);
    if (!v) return;
    this.click(v, t, 0.3, 5000, 0.006);
    this.osc(v, { t, type: "square", f0: 2100, dur: 0.025, peak: 0.08 });
  }

  headshot(): void {
    if (!this.ready || this.limited("headshot")) return;
    const t = this.now();
    const v = this.alloc("ui", 0.6, 0, undefined, 0.5);
    if (!v) return;
    // Crunch + bright ping
    this.noise(v, { t, dur: 0.05, peak: 0.4, filter: "bandpass", freq: 1800, freq1: 600, q: 1.5 });
    this.osc(v, { t, type: "sine", f0: 2400, dur: 0.28, peak: 0.16 });
    this.osc(v, { t, type: "sine", f0: 3610, dur: 0.18, peak: 0.07 });
    this.click(v, t, 0.25, 4000, 0.006);
  }

  hurt(): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("voice", 0.8, 0);
    if (!v) return;
    this.formantVoice(v, t, { f0: 150, f1: 110, dur: 0.35, peak: 0.35, formants: [600, 1100, 2500], breath: 0.25 });
    this.osc(v, { t, type: "sine", f0: 70, f1: 45, sweep: 0.2, dur: 0.25, peak: 0.4 });
  }

  foot(surface: "concrete" | "metal" = "concrete"): void {
    if (!this.ready || this.limited("foot")) return;
    const t = this.now();
    const v = this.alloc("sfx", 0.4, 3, undefined, 0.7);
    if (!v) return;
    this.noise(v, { t, dur: 0.06, peak: 0.14, filter: "lowpass", freq: surface === "metal" ? 1800 : 700 });
    this.osc(v, { t, type: "sine", f0: 95, f1: 60, sweep: 0.05, dur: 0.07, peak: 0.12 });
    if (surface === "metal") this.metal(v, t, 640, 0.12, 0.04, [1, 2.7]);
  }

  // -------------------------------------------------------------------------
  // Zombies & boss
  // -------------------------------------------------------------------------

  /**
   * Formant-filtered voice: a buzzy glottal saw through three parallel
   * bandpass formants, plus breath noise. Gives groans a throaty, vocal quality.
   */
  private formantVoice(
    v: Voice,
    t: number,
    o: { f0: number; f1: number; dur: number; peak: number; formants: [number, number, number]; breath: number; vibrato?: number; attack?: number },
  ): void {
    const ctx = this.ctx as AudioContext;
    const src = ctx.createOscillator();
    src.type = "sawtooth";
    src.frequency.setValueAtTime(o.f0, t);
    src.frequency.exponentialRampToValueAtTime(Math.max(15, o.f1), t + o.dur);
    const nodes: AudioScheduledSourceNode[] = [src];
    if (o.vibrato) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = o.vibrato;
      const depth = ctx.createGain();
      depth.gain.value = o.f0 * 0.06;
      lfo.connect(depth);
      depth.connect(src.frequency);
      lfo.start(t);
      nodes.push(lfo);
    }
    const attack = o.attack ?? Math.min(0.12, o.dur * 0.3);
    const gains = [1, 0.6, 0.25];
    o.formants.forEach((f, i) => {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = f;
      bp.Q.value = 6;
      const g = this.env(v, t, attack, o.peak * (gains[i] ?? 0.2), o.dur);
      src.connect(bp);
      bp.connect(g);
    });
    for (const n of nodes) {
      if (n !== src) this.track(v, n, t + attack + o.dur + 0.05);
    }
    src.start(t);
    this.track(v, src, t + attack + o.dur + 0.05);
    if (o.breath > 0) {
      this.noise(v, { t, dur: o.dur, attack, peak: o.peak * o.breath, filter: "bandpass", freq: o.formants[1] * 1.3, q: 1.2 });
    }
  }

  /** Generic groan (Drudge / Bloom / Latch colour by class). */
  groan(spatial?: SpatialHint, cls: EnemySoundClass = "drudge"): void {
    if (!this.ready || this.limited("groan")) return;
    const t = this.now();
    const v = this.alloc("voice", 2.0, 2, spatial);
    if (!v) return;
    const r = this.rand();
    if (cls === "bloom") {
      this.formantVoice(v, t, { f0: 70 + r * 10, f1: 55, dur: 0.9, peak: 0.32, formants: [420, 900, 2100], breath: 0.5, vibrato: 5 });
      this.noise(v, { t: t + 0.2, dur: 0.5, attack: 0.1, peak: 0.1, filter: "bandpass", freq: 350, q: 4 }); // gurgle
    } else if (cls === "latch") {
      this.formantVoice(v, t, { f0: 190 + r * 40, f1: 140, dur: 0.5, peak: 0.26, formants: [800, 1900, 3200], breath: 0.6, vibrato: 9 });
    } else {
      this.formantVoice(v, t, { f0: 95 + r * 25, f1: 70 + r * 10, dur: 0.8 + r * 0.5, peak: 0.34, formants: [520, 1050, 2400], breath: 0.35, vibrato: 4.5 });
    }
  }

  skitter(spatial?: SpatialHint): void {
    if (!this.ready || this.limited("skitter")) return;
    const t = this.now();
    const v = this.alloc("voice", 0.9, 2, spatial, 0.8);
    if (!v) return;
    const n = 5 + Math.floor(this.rand() * 4);
    for (let i = 0; i < n; i++) {
      const ts = t + i * (0.035 + this.rand() * 0.03);
      this.click(v, ts, 0.16, 3500 + this.rand() * 2500, 0.008);
      this.osc(v, { t: ts, type: "square", f0: 1800 + this.rand() * 1200, f1: 1200, sweep: 0.015, dur: 0.018, peak: 0.04 });
    }
    this.formantVoice(v, t, { f0: 420, f1: 600, dur: 0.25, peak: 0.08, formants: [1200, 2600, 4000], breath: 0.3 });
  }

  spitter(spatial?: SpatialHint): void {
    if (!this.ready || this.limited("spitter")) return;
    const t = this.now();
    const v = this.alloc("voice", 1.2, 2, spatial);
    if (!v) return;
    // Wet inhale hiss then spit
    this.noise(v, { t, dur: 0.3, attack: 0.15, peak: 0.22, filter: "bandpass", freq: 1800, freq1: 3500, q: 1.5 });
    this.formantVoice(v, t + 0.25, { f0: 130, f1: 80, dur: 0.25, peak: 0.25, formants: [450, 1300, 2300], breath: 0.7 });
    this.noise(v, { t: t + 0.3, dur: 0.18, peak: 0.3, filter: "lowpass", freq: 2500, freq1: 600 });
  }

  brute(spatial?: SpatialHint, roar = true): void {
    if (!this.ready || this.limited("brute")) return;
    const t = this.now();
    const v = this.alloc("voice", 2.8, 1, spatial, 1.4);
    if (!v) return;
    // Seismic stomp
    this.osc(v, { t, type: "sine", f0: 62, f1: 28, sweep: 0.25, dur: 0.4, peak: 0.85 });
    this.noise(v, { t, dur: 0.18, peak: 0.35, filter: "lowpass", freq: 500, freq1: 120, brown: true });
    if (roar) {
      this.formantVoice(v, t + 0.1, { f0: 58, f1: 42, dur: 1.3, peak: 0.5, formants: [330, 780, 1900], breath: 0.45, vibrato: 6, attack: 0.2 });
      this.osc(v, { t: t + 0.1, type: "sawtooth", f0: 55, f1: 40, sweep: 1.2, dur: 1.2, attack: 0.2, peak: 0.12 });
    }
  }

  boss(spatial?: SpatialHint): void {
    this.sovereignRoar(spatial);
  }

  sovereignRoar(spatial?: SpatialHint): void {
    if (!this.ready || this.limited("sovereign")) return;
    const t = this.now();
    const v = this.alloc("voice", 4.0, 0, spatial, 1.8);
    if (!v) return;
    // Sub-harmonic abyssal roar: detuned low saws + formants + rumble
    this.formantVoice(v, t, { f0: 44, f1: 30, dur: 2.2, peak: 0.6, formants: [260, 640, 1600], breath: 0.4, vibrato: 3.2, attack: 0.35 });
    this.osc(v, { t, type: "sawtooth", f0: 22, f1: 16, sweep: 2.2, dur: 2.4, attack: 0.4, peak: 0.35, detune: -12 });
    this.osc(v, { t, type: "sawtooth", f0: 33, f1: 24, sweep: 2.2, dur: 2.2, attack: 0.4, peak: 0.2, detune: 15 });
    this.noise(v, { t, dur: 2.4, attack: 0.4, peak: 0.18, filter: "lowpass", freq: 300, freq1: 90, brown: true });
  }

  sovereignTeleport(spatial?: SpatialHint): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("voice", 2.4, 1, spatial, 2.0);
    if (!v) return;
    // Warp: rising reversed shimmer, then implosive whoomp
    this.noise(v, { t, dur: 0.08, attack: 0.35, peak: 0.3, filter: "bandpass", freq: 400, freq1: 6000, q: 3 });
    this.osc(v, { t, type: "sine", f0: 180, f1: 1800, sweep: 0.35, dur: 0.35, attack: 0.2, peak: 0.18 });
    this.osc(v, { t: t + 0.38, type: "sine", f0: 140, f1: 30, sweep: 0.3, dur: 0.5, peak: 0.8 });
    this.noise(v, { t: t + 0.38, dur: 0.3, peak: 0.3, filter: "lowpass", freq: 1800, freq1: 200 });
  }

  /** Route a vocalisation by enemy class. */
  enemyVocal(cls: EnemySoundClass | string, spatial?: SpatialHint): void {
    switch (cls) {
      case "skitter":
        this.skitter(spatial);
        break;
      case "spitter":
        this.spitter(spatial);
        break;
      case "bulwark":
        this.brute(spatial);
        break;
      case "sovereign":
        this.sovereignRoar(spatial);
        break;
      case "bloom":
      case "latch":
      case "drudge":
        this.groan(spatial, cls);
        break;
      default:
        this.groan(spatial);
    }
  }

  distant(): void {
    if (!this.ready || this.limited("distant")) return;
    if (this.rand() < 0.5) this.groan({ distance: 18 + this.rand() * 14, pan: this.rand() * 1.6 - 0.8 });
    else this.pipeGroan({ distance: 10 + this.rand() * 10, pan: this.rand() * 1.6 - 0.8 });
  }

  /** Round start / round clear stinger: ominous detuned horn cluster. */
  round(kind: "start" | "clear" = "start"): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("sfx", 4.5, 0, undefined, 2.0);
    if (!v) return;
    const root = kind === "start" ? 73.42 : 65.41; // D2 / C2
    const chord = kind === "start" ? [1, 1.189, 1.498, 2] : [1, 1.26, 1.5, 2]; // start includes a tritone
    chord.forEach((m, i) => {
      this.osc(v, { t, type: "sawtooth", f0: root * m * 0.985, f1: root * m, sweep: 0.4, dur: 2.4, attack: 0.35 + i * 0.05, peak: 0.11 });
      this.osc(v, { t, type: "sawtooth", f0: root * m * 1.012, f1: root * m, sweep: 0.4, dur: 2.4, attack: 0.35 + i * 0.05, peak: 0.09, detune: 6 });
    });
    // Low drum hit under the horn
    this.osc(v, { t, type: "sine", f0: 80, f1: 35, sweep: 0.5, dur: 0.9, peak: 0.6 });
    this.noise(v, { t, dur: 1.8, attack: 0.6, peak: 0.06, filter: "bandpass", freq: 600, freq1: 200, q: 1, brown: true });
  }

  roundClear(): void {
    this.round("clear");
  }

  // -------------------------------------------------------------------------
  // Ambience
  // -------------------------------------------------------------------------

  setPower(on: boolean): void {
    this.powerOn = on;
    if (this.beds && this.ctx) this.beds.setPower(on, this.ctx.currentTime);
  }

  setCombat(active: boolean, boss: boolean): void {
    this.combat = active;
    this.bossActive = boss;
    if (this.beds && this.ctx) this.beds.setCombat(active, boss, this.ctx.currentTime);
  }

  private ensureAmbience(): void {
    if (!this.ready || this.ambientRunning || !this.ctx || !this.buses) return;
    const ctx = this.ctx;
    const dest = this.buses.ambience;
    const nodes: AudioNode[] = [];
    const srcs: AudioScheduledSourceNode[] = [];

    const loopNoise = (buf: AudioBuffer | null): AudioBufferSourceNode => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.start();
      srcs.push(s);
      return s;
    };

    // 1. Ventilation rumble: brown noise -> lowpass 140 Hz + slow LFO swell
    const vent = loopNoise(this.brown);
    const ventLp = ctx.createBiquadFilter();
    ventLp.type = "lowpass";
    ventLp.frequency.value = 140;
    const ventG = ctx.createGain();
    ventG.gain.value = 0.16;
    const ventLfo = ctx.createOscillator();
    ventLfo.frequency.value = 0.07;
    const ventLfoG = ctx.createGain();
    ventLfoG.gain.value = 0.06;
    ventLfo.connect(ventLfoG);
    ventLfoG.connect(ventG.gain);
    ventLfo.start();
    srcs.push(ventLfo);
    vent.connect(ventLp);
    ventLp.connect(ventG);
    ventG.connect(dest);

    // 2. Emergency drone (power off): beating detuned sines + uneasy minor second
    const emergency = ctx.createGain();
    emergency.gain.value = this.powerOn ? 0 : 1;
    emergency.connect(dest);
    for (const [f, g] of [[55, 0.07], [55.7, 0.06], [58.27, 0.025], [110.4, 0.015]] as Array<[number, number]>) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og);
      og.connect(emergency);
      o.start();
      srcs.push(o);
    }
    // Emergency klaxon-ish slow pulse on a filtered band
    const pulse = loopNoise(this.white);
    const pulseBp = ctx.createBiquadFilter();
    pulseBp.type = "bandpass";
    pulseBp.frequency.value = 820;
    pulseBp.Q.value = 12;
    const pulseG = ctx.createGain();
    pulseG.gain.value = 0.0;
    const pulseLfo = ctx.createOscillator();
    pulseLfo.frequency.value = 0.5;
    const pulseDepth = ctx.createGain();
    pulseDepth.gain.value = 0.012;
    pulseLfo.connect(pulseDepth);
    pulseDepth.connect(pulseG.gain);
    pulseLfo.start();
    srcs.push(pulseLfo);
    pulse.connect(pulseBp);
    pulseBp.connect(pulseG);
    pulseG.connect(emergency);

    // 3. Energized substation hum (power on): 60 Hz mains + harmonics, transformer buzz
    const powered = ctx.createGain();
    powered.gain.value = this.powerOn ? 1 : 0;
    powered.connect(dest);
    for (const [f, g, type] of [[60, 0.06, "sine"], [120, 0.035, "sine"], [180, 0.018, "triangle"], [240, 0.01, "sine"], [360, 0.005, "triangle"]] as Array<[number, number, OscillatorType]>) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og);
      og.connect(powered);
      o.start();
      srcs.push(o);
    }
    const buzz = loopNoise(this.white);
    const buzzBp = ctx.createBiquadFilter();
    buzzBp.type = "bandpass";
    buzzBp.frequency.value = 2400;
    buzzBp.Q.value = 8;
    const buzzG = ctx.createGain();
    buzzG.gain.value = 0.008;
    buzz.connect(buzzBp);
    buzzBp.connect(buzzG);
    buzzG.connect(powered);

    // 4. Tension bed for combat / boss
    const tension = ctx.createGain();
    tension.gain.value = 0;
    tension.connect(dest);
    for (const [f, det] of [[46, -8], [46, 9], [69.3, 0]] as Array<[number, number]>) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = f;
      o.detune.value = det;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 220;
      o.connect(lp);
      lp.connect(tension);
      o.start();
      srcs.push(o);
    }

    nodes.push(ventG, emergency, powered, tension);
    this.beds = {
      stop: () => {
        for (const s of srcs) {
          try {
            s.stop();
            s.disconnect();
          } catch {
            /* ignore */
          }
        }
        for (const n of nodes) n.disconnect();
      },
      setPower: (on, t) => {
        emergency.gain.setTargetAtTime(on ? 0 : 1, t, 1.2);
        powered.gain.setTargetAtTime(on ? 1 : 0, t, 1.2);
      },
      setCombat: (c, boss, t) => {
        tension.gain.setTargetAtTime(c ? (boss ? 0.16 : 0.08) : 0.0, t, 0.8);
      },
    };
    this.beds.setCombat(this.combat, this.bossActive, ctx.currentTime);
    this.ambientRunning = true;
    this.ambientNext = ctx.currentTime + 2;
    this.heartbeatNext = ctx.currentTime + 0.5;
  }

  private pipeGroan(spatial?: SpatialHint): void {
    const t = this.now();
    const v = this.alloc("ambience", 3.0, 3, spatial, 1.6);
    if (!v) return;
    const f = 90 + this.rand() * 80;
    this.osc(v, { t, type: "sawtooth", f0: f, f1: f * (0.8 + this.rand() * 0.3), sweep: 1.6, dur: 1.8, attack: 0.6, peak: 0.05 });
    this.noise(v, { t, dur: 1.6, attack: 0.5, peak: 0.06, filter: "bandpass", freq: f * 6, freq1: f * 4, q: 9 });
    this.metal(v, t + 1.4, 300 + this.rand() * 300, 0.4, 0.03, [1, 2.8]);
  }

  private drip(spatial?: SpatialHint): void {
    const t = this.now();
    const v = this.alloc("ambience", 1.2, 3, spatial, 2.0);
    if (!v) return;
    const f = 1400 + this.rand() * 1600;
    this.osc(v, { t, type: "sine", f0: f, f1: f * 1.8, sweep: 0.03, dur: 0.07, peak: 0.09 });
    if (this.rand() < 0.4) this.osc(v, { t: t + 0.18, type: "sine", f0: f * 1.1, f1: f * 1.9, sweep: 0.03, dur: 0.05, peak: 0.04 });
  }

  private heartbeat(): void {
    const t = this.now();
    const v = this.alloc("ui", 0.9, 1, undefined, 0.3);
    if (!v) return;
    const intensity = 0.25 + this.lowHp * 0.45;
    for (const [dt, p] of [[0, 1], [0.22, 0.7]] as Array<[number, number]>) {
      this.osc(v, { t: t + dt, type: "sine", f0: 58, f1: 38, sweep: 0.1, dur: 0.16, attack: 0.01, peak: intensity * p });
      this.noise(v, { t: t + dt, dur: 0.08, peak: intensity * 0.12 * p, filter: "lowpass", freq: 180, brown: true });
    }
  }

  /** Call when player health changes (or every frame). ratio 0..1. */
  setHealth(health: number, maxHealth: number): void {
    const ratio = maxHealth > 0 ? health / maxHealth : 1;
    this.lowHp = ratio < 0.35 ? Math.min(1, (0.35 - ratio) / 0.35) : 0;
  }

  /**
   * Per-frame update. Schedules sparse ambience events and the low-HP
   * heartbeat on the audio clock. Cheap: a few comparisons per frame.
   */
  update(dt: number, snap?: SnapshotLike): void {
    void dt;
    if (snap) {
      this.setListener(snap.player.x, snap.player.z, snap.player.yaw ?? this.listener.yaw);
      this.setHealth(snap.player.health, snap.player.maxHealth);
      if (snap.power !== this.powerOn) this.setPower(snap.power);
    }
    if (!this.ready) return;
    this.ensureAmbience();
    const t = this.now();
    if (this.ambientRunning && t >= this.ambientNext) {
      const r = this.rand();
      const pan = this.rand() * 1.8 - 0.9;
      if (r < 0.55) this.drip({ distance: 3 + this.rand() * 8, pan });
      else if (r < 0.85) this.pipeGroan({ distance: 6 + this.rand() * 12, pan });
      else this.groan({ distance: 26 + this.rand() * 14, pan });
      this.ambientNext = t + 2.5 + this.rand() * 6.5;
    }
    if (this.lowHp > 0 && !this.paused && t >= this.heartbeatNext) {
      this.heartbeat();
      this.heartbeatNext = t + (1.0 - this.lowHp * 0.45); // faster as health drops
    } else if (this.lowHp <= 0) {
      this.heartbeatNext = t + 0.3;
    }
  }

  // -------------------------------------------------------------------------
  // UI
  // -------------------------------------------------------------------------

  uiHover(): void {
    if (!this.ready || this.limited("uiHover")) return;
    const t = this.now();
    const v = this.alloc("ui", 0.12, 1, undefined, 0.2);
    if (!v) return;
    this.osc(v, { t, type: "sine", f0: 1800, dur: 0.03, peak: 0.05 });
  }

  uiClick(): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("ui", 0.2, 0, undefined, 0.3);
    if (!v) return;
    this.click(v, t, 0.18, 2500, 0.006);
    this.osc(v, { t, type: "triangle", f0: 900, f1: 600, sweep: 0.04, dur: 0.06, peak: 0.1 });
  }

  private uiSweep(down: boolean): void {
    if (!this.ready) return;
    const t = this.now();
    const v = this.alloc("ui", 0.6, 1, undefined, 0.3);
    if (!v) return;
    this.noise(v, { t, dur: 0.35, attack: 0.05, peak: 0.06, filter: "bandpass", freq: down ? 3000 : 500, freq1: down ? 400 : 3000, q: 1.5 });
  }

  uiUnpause(): void {
    this.uiSweep(false);
  }

  // -------------------------------------------------------------------------
  // GameSim event bridge
  // -------------------------------------------------------------------------

  /**
   * Play the sound for one FxEvent from GameSim.snapshot().fx.
   * Distances are computed from the listener set by setListener/update.
   */
  handleFx(fx: FxLike, state?: { power?: boolean }): void {
    const spatial: SpatialHint | undefined = fx.x !== undefined && fx.z !== undefined ? { x: fx.x, z: fx.z } : undefined;
    switch (fx.kind) {
      case "shot":
        if (fx.weapon) this.shot(fx.weapon);
        break;
      case "melee":
        this.melee(fx.text !== "miss", fx.text === "armor" || fx.text === "bulwark", spatial);
        break;
      case "reload":
        this.reload(fx.weapon);
        break;
      case "hit":
        this.hitmarker();
        break;
      case "headshot":
        this.headshot();
        break;
      case "kill":
        break;
      case "hurt":
        this.hurt();
        break;
      case "door":
        this.door(spatial);
        break;
      case "repair":
        this.repair(spatial);
        break;
      case "buy":
        if (fx.text && /lattice|slipstream|cycle|overcharge|reserve|pulse/i.test(fx.text)) this.perk();
        else this.salvageChime();
        break;
      case "deny":
        this.deny(fx.text);
        break;
      case "power":
        this.power();
        break;
      case "round":
        this.round("start");
        break;
      case "mystery":
        this.mystery();
        break;
      case "discover":
        if (fx.text && GLYPH_NAMES.has(fx.text)) this.glyph(true);
        else this.discover();
        break;
      case "explode":
        this.explode(spatial);
        break;
      case "spit":
        this.spitter(spatial);
        break;
      default:
        break;
    }
    if (state?.power !== undefined && fx.kind !== "power" && state.power !== this.powerOn) this.setPower(state.power);
  }
}

/** Drop-in alias: "import { Soundscape } from './audio/soundscape'". */
export { SoundscapeV2 as Soundscape };
