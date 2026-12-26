// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — original procedural adaptive soundtrack.
 *
 * Zero audio files: everything is synthesised live with Web Audio oscillators,
 * biquad filters, gain envelopes and a procedurally generated noise buffer.
 *
 * Graph
 *   state layers (menu | explore | combat | boss_critical) -> layerGain --+
 *   stingers ------------------------------------------------------------+--> musicBus
 *   musicBus -> musicVolume -> muteGain -> output (destination or host bus)
 *
 * iOS Safari safe: nothing is created until unlock() runs inside a user gesture;
 * every public method is a safe no-op before unlock. Suspends on tab hide and
 * resumes on return. Crossfades use setTargetAtTime (exponential approach, no
 * discontinuities) so state changes never click or pop.
 */

export type TensionState = "menu" | "explore" | "combat" | "boss_critical";
export type StingerId = "roundStart" | "roundClear" | "forgeComplete" | "teleporterWarp" | "gameOver";
export type SoundtrackStatus = "unsupported" | "locked" | "running" | "suspended" | "closed";

export interface SurvivalSoundtrackOptions {
  /** Existing context to share with the SFX engine (already unlocked). */
  context?: AudioContext;
  /** Node to connect the music output to. Defaults to context.destination. */
  destination?: AudioNode;
  /** Factory used when no context is supplied. Defaults to window.AudioContext / webkitAudioContext. */
  contextFactory?: () => AudioContext;
  /** Music volume 0..1. Default 0.7. */
  musicVolume?: number;
  muted?: boolean;
  /** Crossfade time constant is crossfadeSeconds / 4 (≈ settled after this). Default 1.5. */
  crossfadeSeconds?: number;
  /** Install visibilitychange suspend/resume. Default true. */
  suspendWhenHidden?: boolean;
  /** Install first-gesture unlock listeners. Default false (host calls unlock()). */
  autoUnlock?: boolean;
  /** Initial state. Default "menu". */
  initialState?: TensionState;
}

export const TENSION_STATES: readonly TensionState[] = ["menu", "explore", "combat", "boss_critical"];
export const STINGER_IDS: readonly StingerId[] = [
  "roundStart",
  "roundClear",
  "forgeComplete",
  "teleporterWarp",
  "gameOver",
];

export const STATE_TEMPO: Readonly<Record<TensionState, number>> = {
  menu: 60,
  explore: 84,
  combat: 124,
  boss_critical: 136,
};

const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

// D minor / Phrygian palette (MIDI numbers)
const D1 = 26;
const D2 = 38;
const EB2 = 39;
const F2 = 41;
const A1 = 33;
const BB1 = 34;
const C2 = 36;
const D3 = 50;
const F3 = 53;
const A3 = 57;
const EB3 = 51;
const D4 = 62;
const EB4 = 63;
const A4 = 69;
const BB4 = 70;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

interface Layer {
  readonly state: TensionState;
  readonly gain: GainNode;
  readonly nodes: AudioNode[];
  readonly sources: Array<OscillatorNode | AudioBufferSourceNode>;
  level: number;
}

interface StepClock {
  nextTime: number;
  step: number;
}

type AudioContextCtor = new () => AudioContext;

function defaultContextFactory(): AudioContext | null {
  const g = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

export class SurvivalSoundtrack {
  private ctx: AudioContext | null = null;
  private ownsContext = false;
  private readonly externalContext: AudioContext | undefined;
  private readonly externalDestination: AudioNode | undefined;
  private readonly contextFactory: (() => AudioContext) | undefined;
  private readonly crossfadeSeconds: number;
  private readonly suspendWhenHidden: boolean;

  private musicBus: GainNode | null = null;
  private volumeGain: GainNode | null = null;
  private muteGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private distortion: WaveShaperNode | null = null;

  private readonly layers = new Map<TensionState, Layer>();
  private readonly clocks = new Map<TensionState, StepClock>();
  private stateValue: TensionState;
  private volume: number;
  private mutedValue: boolean;
  private scheduler: ReturnType<typeof setInterval> | null = null;
  private visibilityHandler: (() => void) | null = null;
  private unlockHandler: (() => void) | null = null;
  private hiddenSuspended = false;
  private disposed = false;
  private unsupported = false;
  private stingerVoices = 0;

  constructor(options: SurvivalSoundtrackOptions = {}) {
    this.externalContext = options.context;
    this.externalDestination = options.destination;
    this.contextFactory = options.contextFactory;
    this.volume = clamp01(options.musicVolume ?? 0.7);
    this.mutedValue = options.muted ?? false;
    this.crossfadeSeconds = Math.max(0.05, options.crossfadeSeconds ?? 1.5);
    this.suspendWhenHidden = options.suspendWhenHidden ?? true;
    this.stateValue = options.initialState ?? "menu";
    if (options.autoUnlock) this.installAutoUnlock();
  }

  // -------------------------------------------------------------------------
  // Status
  // -------------------------------------------------------------------------

  get status(): SoundtrackStatus {
    if (this.disposed) return "closed";
    if (this.unsupported) return "unsupported";
    const ctx = this.ctx;
    if (!ctx) return "locked";
    const s = ctx.state as string;
    if (s === "closed") return "closed";
    if (s === "running") return "running";
    return "suspended";
  }

  get unlocked(): boolean {
    return this.ctx !== null && !this.disposed;
  }

  get state(): TensionState {
    return this.stateValue;
  }

  get musicVolume(): number {
    return this.volume;
  }

  get muted(): boolean {
    return this.mutedValue;
  }

  /** Current linear gain of a layer (for tests / debug UI). */
  getLayerLevel(state: TensionState): number {
    return this.layers.get(state)?.level ?? 0;
  }

  // -------------------------------------------------------------------------
  // Unlock / lifecycle
  // -------------------------------------------------------------------------

  /**
   * Call from a user gesture (pointerdown / touchend / keydown). Creates or
   * resumes the context, plays a silent buffer (iOS unlock trick) and starts
   * the music. Resolves true when audio is running.
   */
  async unlock(): Promise<boolean> {
    if (this.disposed) return false;
    if (!this.ctx) {
      const ctx = this.externalContext ?? (this.contextFactory ? this.safeFactory() : defaultContextFactory());
      if (!ctx) {
        this.unsupported = true;
        return false;
      }
      this.ownsContext = !this.externalContext;
      this.ctx = ctx;
      this.buildGraph(ctx);
      this.removeAutoUnlock();
    }
    const ctx = this.ctx;
    try {
      // Silent one-sample buffer: required by older iOS Safari to unlock.
      const buf = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      /* ignore */
    }
    try {
      if ((ctx.state as string) !== "running") await ctx.resume();
    } catch {
      /* ignore */
    }
    if (this.disposed) return false;
    this.installVisibility();
    this.startScheduler();
    this.pump();
    return (ctx.state as string) === "running";
  }

  private safeFactory(): AudioContext | null {
    try {
      return this.contextFactory ? this.contextFactory() : null;
    } catch {
      return null;
    }
  }

  private installAutoUnlock(): void {
    if (typeof window === "undefined" || this.unlockHandler) return;
    const handler = (): void => {
      void this.unlock();
    };
    this.unlockHandler = handler;
    for (const ev of ["pointerdown", "touchend", "keydown"]) {
      window.addEventListener(ev, handler, { passive: true });
    }
  }

  private removeAutoUnlock(): void {
    const handler = this.unlockHandler;
    if (!handler || typeof window === "undefined") return;
    for (const ev of ["pointerdown", "touchend", "keydown"]) window.removeEventListener(ev, handler);
    this.unlockHandler = null;
  }

  private installVisibility(): void {
    if (!this.suspendWhenHidden || this.visibilityHandler || typeof document === "undefined") return;
    const handler = (): void => {
      const ctx = this.ctx;
      if (!ctx || this.disposed) return;
      if (document.hidden) {
        this.hiddenSuspended = true;
        this.stopScheduler();
        void ctx.suspend().catch(() => undefined);
      } else if (this.hiddenSuspended) {
        this.hiddenSuspended = false;
        void ctx
          .resume()
          .then(() => {
            if (this.disposed) return;
            // Resync step clocks to "now" so nothing bursts after a long hide.
            const now = ctx.currentTime + 0.05;
            for (const c of this.clocks.values()) c.nextTime = Math.max(c.nextTime, now);
            this.startScheduler();
          })
          .catch(() => undefined);
      }
    };
    this.visibilityHandler = handler;
    document.addEventListener("visibilitychange", handler);
  }

  /** Manually suspend (e.g. pause menu). */
  async suspend(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    this.stopScheduler();
    try {
      await ctx.suspend();
    } catch {
      /* ignore */
    }
  }

  async resume(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    try {
      await ctx.resume();
    } catch {
      /* ignore */
    }
    this.startScheduler();
  }

  // -------------------------------------------------------------------------
  // Graph
  // -------------------------------------------------------------------------

  private buildGraph(ctx: AudioContext): void {
    const musicBus = ctx.createGain();
    musicBus.gain.value = 0.9;
    const volumeGain = ctx.createGain();
    volumeGain.gain.value = this.volume;
    const muteGain = ctx.createGain();
    muteGain.gain.value = this.mutedValue ? 0 : 1;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 12;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.005;
    limiter.release.value = 0.2;

    musicBus.connect(volumeGain);
    volumeGain.connect(muteGain);
    muteGain.connect(limiter);
    limiter.connect(this.externalDestination ?? ctx.destination);

    this.musicBus = musicBus;
    this.volumeGain = volumeGain;
    this.muteGain = muteGain;

    // Shared 2 s noise buffer.
    const len = Math.floor((ctx.sampleRate || 44100) * 2);
    const nb = ctx.createBuffer(1, len, ctx.sampleRate || 44100);
    const data = nb.getChannelData(0);
    let seed = 0x9e3779b9;
    for (let i = 0; i < len; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 4294967296) * 2 - 1;
    }
    this.noiseBuffer = nb;

    // Soft saturation for industrial bass.
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 2.2);
    }
    shaper.curve = curve;
    this.distortion = shaper;

    const now = ctx.currentTime;
    for (const s of TENSION_STATES) {
      const gain = ctx.createGain();
      const active = s === this.stateValue;
      gain.gain.value = active ? 1 : 0;
      gain.connect(musicBus);
      const layer: Layer = { state: s, gain, nodes: [gain], sources: [], level: active ? 1 : 0 };
      this.layers.set(s, layer);
      this.clocks.set(s, { nextTime: now + 0.08, step: 0 });
    }
    this.buildMenuLayer(ctx, this.layer("menu"));
    this.buildExploreLayer(ctx, this.layer("explore"));
    this.buildCombatLayer(ctx, this.layer("combat"));
    this.buildBossLayer(ctx, this.layer("boss_critical"));
  }

  private layer(s: TensionState): Layer {
    const l = this.layers.get(s);
    if (!l) throw new Error("layer missing");
    return l;
  }

  private osc(
    ctx: AudioContext,
    layer: Layer,
    type: OscillatorType,
    freq: number,
    dest: AudioNode | AudioParam,
    detune = 0,
  ): OscillatorNode {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    o.connect(dest as AudioNode);
    o.start(ctx.currentTime);
    layer.sources.push(o);
    layer.nodes.push(o);
    return o;
  }

  private noiseLoop(ctx: AudioContext, layer: Layer, dest: AudioNode): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.connect(dest);
    src.start(ctx.currentTime);
    layer.sources.push(src);
    layer.nodes.push(src);
  }

  private gainNode(ctx: AudioContext, layer: Layer, value: number): GainNode {
    const g = ctx.createGain();
    g.gain.value = value;
    layer.nodes.push(g);
    return g;
  }

  private filter(
    ctx: AudioContext,
    layer: Layer,
    type: BiquadFilterType,
    freq: number,
    q = 0.7,
  ): BiquadFilterNode {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    layer.nodes.push(f);
    return f;
  }

  /** MENU: eerie analog sub-drone + distant metallic sonar chimes + vinyl/bunker hum. */
  private buildMenuLayer(ctx: AudioContext, layer: Layer): void {
    const lp = this.filter(ctx, layer, "lowpass", 180, 1.2);
    lp.connect(layer.gain);
    const g = this.gainNode(ctx, layer, 0.22);
    g.connect(lp);
    this.osc(ctx, layer, "sawtooth", midi(D1), g, -6);
    this.osc(ctx, layer, "sawtooth", midi(D1), g, 7);
    this.osc(ctx, layer, "sine", midi(D1) * 0.5, g);
    // slow filter drift
    const lfo = this.osc(ctx, layer, "sine", 0.05, lp.frequency);
    const lfoDepth = this.gainNode(ctx, layer, 70);
    lfo.disconnect();
    lfo.connect(lfoDepth);
    lfoDepth.connect(lp.frequency);

    // bunker hum (50/60 Hz mains + noise)
    const hum = this.gainNode(ctx, layer, 0.035);
    hum.connect(layer.gain);
    this.osc(ctx, layer, "sine", 60, hum);
    this.osc(ctx, layer, "sine", 120, hum);
    const hiss = this.filter(ctx, layer, "bandpass", 3200, 0.6);
    const hissG = this.gainNode(ctx, layer, 0.008);
    hiss.connect(hissG);
    hissG.connect(layer.gain);
    this.noiseLoop(ctx, layer, hiss);
  }

  /** EXPLORE: sparse dark minor pulsing bass ostinato, clockwork ticks, low pad. */
  private buildExploreLayer(ctx: AudioContext, layer: Layer): void {
    const padLp = this.filter(ctx, layer, "lowpass", 520, 0.8);
    padLp.connect(layer.gain);
    const padG = this.gainNode(ctx, layer, 0.05);
    padG.connect(padLp);
    this.osc(ctx, layer, "triangle", midi(D3), padG, -5);
    this.osc(ctx, layer, "triangle", midi(A3), padG, 6);
    this.osc(ctx, layer, "sine", midi(F3), padG);
    const breathe = this.osc(ctx, layer, "sine", 0.08, padG.gain);
    const depth = this.gainNode(ctx, layer, 0.02);
    breathe.disconnect();
    breathe.connect(depth);
    depth.connect(padG.gain);
  }

  /** COMBAT: driving 124 BPM layered dark synth-industrial pulse bed (continuous riser air). */
  private buildCombatLayer(ctx: AudioContext, layer: Layer): void {
    const air = this.filter(ctx, layer, "highpass", 5000, 0.5);
    const airG = this.gainNode(ctx, layer, 0.012);
    air.connect(airG);
    airG.connect(layer.gain);
    this.noiseLoop(ctx, layer, air);
  }

  /** BOSS / CRITICAL: sub bed of dissonant detuned strings is sequenced; continuous cluster here. */
  private buildBossLayer(ctx: AudioContext, layer: Layer): void {
    const lp = this.filter(ctx, layer, "lowpass", 1400, 1.5);
    lp.connect(layer.gain);
    const g = this.gainNode(ctx, layer, 0.035);
    g.connect(lp);
    this.osc(ctx, layer, "sawtooth", midi(D4), g, -18);
    this.osc(ctx, layer, "sawtooth", midi(EB4), g, 14);
    this.osc(ctx, layer, "sawtooth", midi(D4), g, 31);
    const trem = this.osc(ctx, layer, "sine", 6.5, g.gain);
    const td = this.gainNode(ctx, layer, 0.015);
    trem.disconnect();
    trem.connect(td);
    td.connect(g.gain);
  }

  // -------------------------------------------------------------------------
  // Scheduler
  // -------------------------------------------------------------------------

  private startScheduler(): void {
    if (this.scheduler !== null || this.disposed || !this.ctx) return;
    this.scheduler = setInterval(() => this.pump(), 40);
  }

  private stopScheduler(): void {
    if (this.scheduler !== null) {
      clearInterval(this.scheduler);
      this.scheduler = null;
    }
  }

  /**
   * Schedule upcoming steps. Safe to call manually (e.g. from the game loop or
   * tests). No-op before unlock.
   */
  pump(lookahead = 0.2): void {
    const ctx = this.ctx;
    if (!ctx || this.disposed || !this.musicBus) return;
    if ((ctx.state as string) !== "running") return;
    const horizon = ctx.currentTime + lookahead;
    for (const s of TENSION_STATES) {
      const clock = this.clocks.get(s);
      const layer = this.layers.get(s);
      if (!clock || !layer) continue;
      const stepDur = this.stepDuration(s);
      if (clock.nextTime < ctx.currentTime - 0.5) clock.nextTime = ctx.currentTime + 0.02;
      // Silent layers still advance their clock (stay in phase) but spawn no voices.
      const audible = layer.level > 0.001 || s === this.stateValue;
      let guard = 0;
      while (clock.nextTime < horizon && guard++ < 64) {
        if (audible) this.scheduleStep(ctx, s, layer, clock.step, clock.nextTime, stepDur);
        clock.step++;
        clock.nextTime += stepDur;
      }
    }
  }

  private stepDuration(s: TensionState): number {
    const beat = 60 / STATE_TEMPO[s];
    switch (s) {
      case "menu":
        return beat; // quarter notes (chimes sparse)
      case "explore":
        return beat / 2; // eighths
      case "combat":
        return beat / 4; // 16ths @124
      case "boss_critical":
        return beat / 4; // 16ths @136
    }
  }

  private scheduleStep(
    ctx: AudioContext,
    s: TensionState,
    layer: Layer,
    step: number,
    t: number,
    stepDur: number,
  ): void {
    switch (s) {
      case "menu":
        this.stepMenu(ctx, layer, step, t);
        break;
      case "explore":
        this.stepExplore(ctx, layer, step, t, stepDur);
        break;
      case "combat":
        this.stepCombat(ctx, layer, step, t, stepDur);
        break;
      case "boss_critical":
        this.stepBoss(ctx, layer, step, t, stepDur);
        break;
    }
  }

  /** One-shot enveloped oscillator voice that disconnects itself when done. */
  private voice(
    ctx: AudioContext,
    dest: AudioNode,
    type: OscillatorType,
    freq: number,
    t: number,
    dur: number,
    peak: number,
    opts: { attack?: number; detune?: number; glideTo?: number; filter?: BiquadFilterNode } = {},
  ): void {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (opts.glideTo !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(1, opts.glideTo), t + dur);
    if (opts.detune) o.detune.value = opts.detune;
    const g = ctx.createGain();
    const attack = opts.attack ?? 0.005;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setTargetAtTime(0, t + attack, Math.max(0.01, dur / 4));
    if (opts.filter) {
      o.connect(opts.filter);
      opts.filter.connect(g);
    } else {
      o.connect(g);
    }
    g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
    o.onended = (): void => {
      o.disconnect();
      g.disconnect();
      opts.filter?.disconnect();
    };
  }

  private noiseHit(
    ctx: AudioContext,
    dest: AudioNode,
    t: number,
    dur: number,
    peak: number,
    type: BiquadFilterType,
    freq: number,
    q = 1,
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    const offset = (t * 0.37) % 1.5;
    src.start(t, offset, dur + 0.02);
    src.onended = (): void => {
      src.disconnect();
      f.disconnect();
      g.disconnect();
    };
  }

  private stepMenu(ctx: AudioContext, layer: Layer, step: number, t: number): void {
    // Distant sonar chime every ~5–7 s, alternating metallic partials.
    if (step % 6 === 3) {
      const pick = [A4, BB4, D4 + 12, EB4 + 12];
      const n = pick[Math.floor(step / 6) % pick.length] ?? A4;
      const f = midi(n);
      this.voice(ctx, layer.gain, "sine", f, t, 3.2, 0.06, { attack: 0.01 });
      this.voice(ctx, layer.gain, "sine", f * 2.76, t, 2.2, 0.018, { attack: 0.01 });
      this.voice(ctx, layer.gain, "sine", f * 5.4, t, 1.2, 0.008, { attack: 0.005 });
    }
    // Occasional vinyl crackle
    if (step % 2 === 0) this.noiseHit(ctx, layer.gain, t + 0.3, 0.02, 0.02, "highpass", 2500);
  }

  private static readonly OSTINATO: readonly number[] = [D2, D2, EB2, D2, A1, D2, BB1, C2];

  private stepExplore(ctx: AudioContext, layer: Layer, step: number, t: number, stepDur: number): void {
    // Sparse: play on even eighths, rests in bars 3-4 of a 4-bar phrase.
    const bar = Math.floor(step / 8) % 4;
    if (step % 2 === 0 && bar !== 3) {
      const n = SurvivalSoundtrack.OSTINATO[(step / 2) % SurvivalSoundtrack.OSTINATO.length] ?? D2;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(700, t);
      lp.frequency.exponentialRampToValueAtTime(180, t + stepDur * 1.6);
      lp.Q.value = 3;
      this.voice(ctx, layer.gain, "sawtooth", midi(n), t, stepDur * 1.8, 0.16, { filter: lp });
    }
    // Industrial clockwork tick every quarter
    if (step % 2 === 1) this.noiseHit(ctx, layer.gain, t, 0.025, 0.05, "bandpass", 4200, 6);
  }

  private static readonly COMBAT_BASS: readonly number[] = [D2, D2, D2, EB2, D2, D2, C2, D2, D2, D2, BB1, D2, A1, A1, C2, EB2];

  private stepCombat(ctx: AudioContext, layer: Layer, step: number, t: number, stepDur: number): void {
    const s16 = step % 16;
    // Kick-like industrial thump on quarters
    if (s16 % 4 === 0) {
      this.voice(ctx, layer.gain, "sine", 120, t, 0.22, 0.55, { glideTo: 38, attack: 0.002 });
    }
    // Filtered sawtooth bass on every 16th
    const n = SurvivalSoundtrack.COMBAT_BASS[s16] ?? D2;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    const accent = s16 % 4 === 0 ? 1 : 0.7;
    lp.frequency.setValueAtTime(1400 * accent, t);
    lp.frequency.exponentialRampToValueAtTime(260, t + stepDur * 0.9);
    lp.Q.value = 5;
    if (this.distortion) {
      const g = ctx.createGain();
      g.gain.value = 0.9;
      lp.connect(this.distortion);
      // route through distortion then to layer
      this.voiceToDistortion(ctx, layer, midi(n), t, stepDur * 0.85, 0.12 * accent, lp, g);
    }
    // Metallic percussion transients on off-beats
    if (s16 % 4 === 2) this.noiseHit(ctx, layer.gain, t, 0.09, 0.16, "bandpass", 3100, 4);
    if (s16 % 2 === 1) this.noiseHit(ctx, layer.gain, t, 0.03, 0.05, "highpass", 7000);
    // Rising brassy swell every 2 bars
    if (step % 32 === 0) {
      const dur = stepDur * 30;
      for (const [note, det] of [
        [D3, -9],
        [F3, 0],
        [A3, 8],
        [EB3, 4],
      ] as const) {
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.Q.value = 2.5;
        bp.frequency.setValueAtTime(300, t);
        bp.frequency.exponentialRampToValueAtTime(2200, t + dur);
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = midi(note);
        o.detune.value = det;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.05, t + dur * 0.9);
        g.gain.linearRampToValueAtTime(0, t + dur);
        o.connect(bp);
        bp.connect(g);
        g.connect(layer.gain);
        o.start(t);
        o.stop(t + dur + 0.02);
        o.onended = (): void => {
          o.disconnect();
          bp.disconnect();
          g.disconnect();
        };
      }
    }
  }

  private voiceToDistortion(
    ctx: AudioContext,
    layer: Layer,
    freq: number,
    t: number,
    dur: number,
    peak: number,
    lp: BiquadFilterNode,
    dg: GainNode,
  ): void {
    const shaper = this.distortion;
    if (!shaper) return;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.004);
    g.gain.setTargetAtTime(0, t + 0.004, Math.max(0.01, dur / 3));
    o.connect(lp);
    shaper.connect(dg);
    dg.connect(g);
    g.connect(layer.gain);
    o.start(t);
    o.stop(t + dur + 0.05);
    o.onended = (): void => {
      o.disconnect();
      lp.disconnect();
      dg.disconnect();
      g.disconnect();
    };
  }

  private stepBoss(ctx: AudioContext, layer: Layer, step: number, t: number, stepDur: number): void {
    const s16 = step % 16;
    // Heartbeat: lub-dub sub thump on beat 1 and the "and" after it.
    if (s16 === 0 || s16 === 3 || s16 === 8 || s16 === 11) {
      const strong = s16 === 0 || s16 === 8;
      this.voice(ctx, layer.gain, "sine", strong ? 70 : 58, t, strong ? 0.3 : 0.22, strong ? 0.7 : 0.45, {
        glideTo: 30,
        attack: 0.003,
      });
    }
    // Urgent hi-hat grit on every 16th, accented offbeats
    this.noiseHit(ctx, layer.gain, t, 0.035, s16 % 2 === 1 ? 0.11 : 0.06, "highpass", 8000);
    // Dissonant stab each bar
    if (s16 === 6 || s16 === 14) {
      for (const [n, d] of [
        [D3, -20],
        [EB3, 20],
      ] as const) {
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 1800;
        this.voice(ctx, layer.gain, "sawtooth", midi(n), t, stepDur * 3, 0.07, { detune: d, filter: lp });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Controls
  // -------------------------------------------------------------------------

  /** Crossfade to a tension state over ~1.5 s. Remembered if called before unlock. */
  setState(state: TensionState, fadeSeconds = this.crossfadeSeconds): void {
    if (!TENSION_STATES.includes(state)) return;
    this.stateValue = state;
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    const fade = Math.max(0.01, Number.isFinite(fadeSeconds) ? fadeSeconds : this.crossfadeSeconds);
    const tau = fade / 4;
    const now = ctx.currentTime;
    for (const s of TENSION_STATES) {
      const layer = this.layers.get(s);
      if (!layer) continue;
      const target = s === state ? 1 : 0;
      layer.level = target;
      const p = layer.gain.gain;
      p.cancelScheduledValues(now);
      p.setTargetAtTime(target, now, tau);
    }
    this.pump();
  }

  setMusicVolume(v: number): void {
    this.volume = clamp01(v);
    const ctx = this.ctx;
    if (!ctx || !this.volumeGain || this.disposed) return;
    const now = ctx.currentTime;
    this.volumeGain.gain.cancelScheduledValues(now);
    this.volumeGain.gain.setTargetAtTime(this.volume, now, 0.02);
  }

  setMuted(m: boolean): void {
    this.mutedValue = !!m;
    const ctx = this.ctx;
    if (!ctx || !this.muteGain || this.disposed) return;
    const now = ctx.currentTime;
    this.muteGain.gain.cancelScheduledValues(now);
    this.muteGain.gain.setTargetAtTime(this.mutedValue ? 0 : 1, now, 0.015);
  }

  toggleMute(): boolean {
    this.setMuted(!this.mutedValue);
    return this.mutedValue;
  }

  /** Fade out the cinematic/music stinger bus quickly (used by cinematic skip). */
  fadeOutStingers(seconds = 0.18): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus || this.disposed) return;
    const now = ctx.currentTime;
    const g = this.musicBus.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(0, now, Math.max(0.005, seconds / 4));
    g.setTargetAtTime(0.9, now + Math.max(0.01, seconds) + 0.05, 0.08);
  }

  /** One-shot musical stinger. No-op before unlock. */
  playStinger(id: StingerId): void {
    const ctx = this.ctx;
    const bus = this.musicBus;
    if (!ctx || !bus || this.disposed) return;
    if ((ctx.state as string) !== "running") return;
    if (!STINGER_IDS.includes(id)) return;
    if (this.stingerVoices > 24) return;
    const t = ctx.currentTime + 0.01;
    const out = ctx.createGain();
    out.gain.value = 0.8;
    out.connect(bus);
    const before = this.stingerVoices;
    switch (id) {
      case "roundStart": {
        // Rising minor brass hit + low boom
        this.voice(ctx, out, "sine", 90, t, 0.6, 0.5, { glideTo: 35 });
        for (const n of [D3, F3, A3]) this.voice(ctx, out, "sawtooth", midi(n), t + 0.05, 0.9, 0.08, { attack: 0.08 });
        this.voice(ctx, out, "sawtooth", midi(EB3), t + 0.05, 0.7, 0.04, { attack: 0.08 });
        break;
      }
      case "roundClear": {
        // Resolving bell arpeggio D-F-A-D
        [D4, F3 + 12, A4, D4 + 12].forEach((n, i) => {
          this.voice(ctx, out, "sine", midi(n), t + i * 0.11, 1.4, 0.12);
          this.voice(ctx, out, "sine", midi(n) * 2.76, t + i * 0.11, 0.6, 0.02);
        });
        break;
      }
      case "forgeComplete": {
        // Molten shimmer: upward pitch sweep + bright chord
        this.voice(ctx, out, "triangle", midi(D3), t, 1.2, 0.18, { glideTo: midi(D4 + 12), attack: 0.05 });
        for (const n of [D4, A4, D4 + 12]) this.voice(ctx, out, "sine", midi(n), t + 0.9, 1.6, 0.1);
        this.noiseHit(ctx, out, t, 0.8, 0.08, "bandpass", 2400, 2);
        break;
      }
      case "teleporterWarp": {
        // Swirling detuned glide down then snap
        this.voice(ctx, out, "sawtooth", midi(A4), t, 1.0, 0.1, { glideTo: midi(D2), detune: -15 });
        this.voice(ctx, out, "sawtooth", midi(BB4), t, 1.0, 0.08, { glideTo: midi(EB2), detune: 15 });
        this.noiseHit(ctx, out, t + 0.9, 0.4, 0.15, "bandpass", 1200, 1.5);
        break;
      }
      case "gameOver": {
        // Descending lament D-C-Bb-A over a sub drop
        [D4, C2 + 24, BB4 - 12, A3].forEach((n, i) => {
          this.voice(ctx, out, "sawtooth", midi(n), t + i * 0.45, 1.6, 0.09, { attack: 0.05, detune: -8 });
          this.voice(ctx, out, "sawtooth", midi(n), t + i * 0.45, 1.6, 0.09, { attack: 0.05, detune: 8 });
        });
        this.voice(ctx, out, "sine", 60, t, 2.4, 0.5, { glideTo: 24, attack: 0.01 });
        break;
      }
    }
    this.stingerVoices = before + 1;
    const release = ctx.createGain();
    release.gain.value = 0;
    // Disconnect stinger bus later via a silent timing source.
    const timer = ctx.createBufferSource();
    if (this.noiseBuffer) timer.buffer = this.noiseBuffer;
    timer.connect(release);
    timer.start(t, 0, 3.5);
    timer.onended = (): void => {
      out.disconnect();
      timer.disconnect();
      release.disconnect();
      this.stingerVoices = Math.max(0, this.stingerVoices - 1);
    };
  }

  /**
   * Map an opening-cinematic cue to a musical accent (optional glue between the
   * cinematic and the score). No-op before unlock.
   */
  playCinematicCue(cue: "klaxon" | "sub_boom" | "door_slam" | "breach_roar" | "transition_whoosh"): void {
    const ctx = this.ctx;
    const bus = this.musicBus;
    if (!ctx || !bus || this.disposed || (ctx.state as string) !== "running") return;
    const t = ctx.currentTime + 0.005;
    switch (cue) {
      case "sub_boom":
        this.voice(ctx, bus, "sine", 55, t, 2.2, 0.6, { glideTo: 24, attack: 0.01 });
        break;
      case "klaxon":
        for (let i = 0; i < 2; i++) {
          this.voice(ctx, bus, "sawtooth", 330, t + i * 0.7, 0.55, 0.08, { glideTo: 262, attack: 0.06 });
          this.voice(ctx, bus, "sawtooth", 331.5, t + i * 0.7, 0.55, 0.06, { glideTo: 263, attack: 0.06 });
        }
        break;
      case "door_slam":
        this.voice(ctx, bus, "sine", 110, t, 0.5, 0.7, { glideTo: 28, attack: 0.002 });
        this.noiseHit(ctx, bus, t, 0.18, 0.3, "lowpass", 900);
        break;
      case "breach_roar":
        this.voice(ctx, bus, "sawtooth", 70, t, 1.6, 0.25, { glideTo: 45, attack: 0.1, detune: -20 });
        this.voice(ctx, bus, "sawtooth", 74, t, 1.6, 0.2, { glideTo: 47, attack: 0.1, detune: 20 });
        this.noiseHit(ctx, bus, t, 1.4, 0.18, "bandpass", 600, 0.8);
        break;
      case "transition_whoosh":
        this.noiseHit(ctx, bus, t, 0.9, 0.2, "bandpass", 1800, 0.7);
        this.voice(ctx, bus, "sine", 200, t, 0.8, 0.12, { glideTo: 900, attack: 0.3 });
        break;
    }
  }

  /** Stop everything, release nodes, remove listeners and close an owned context. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopScheduler();
    this.removeAutoUnlock();
    if (this.visibilityHandler && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
    }
    this.visibilityHandler = null;
    for (const layer of this.layers.values()) {
      for (const src of layer.sources) {
        try {
          src.stop();
        } catch {
          /* already stopped */
        }
        src.onended = null;
      }
      for (const n of layer.nodes) {
        try {
          n.disconnect();
        } catch {
          /* ignore */
        }
      }
    }
    this.layers.clear();
    this.clocks.clear();
    for (const n of [this.musicBus, this.volumeGain, this.muteGain, this.distortion]) {
      try {
        n?.disconnect();
      } catch {
        /* ignore */
      }
    }
    const ctx = this.ctx;
    if (ctx && this.ownsContext) {
      try {
        void ctx.close().catch(() => undefined);
      } catch {
        /* ignore */
      }
    }
    this.ctx = null;
    this.musicBus = null;
    this.volumeGain = null;
    this.muteGain = null;
    this.noiseBuffer = null;
    this.distortion = null;
  }
}
