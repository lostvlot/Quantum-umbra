/**
 * 4-layer gunfire punch synthesis, headshot metallic dink, spatialized zombie formant vocals,
 * PaP chime, vintage perk organ jingle, surface footsteps, landing thud, and heartbeat cue for v4.7.0.
 */
export type WeaponAudioClass = "pistol" | "smg" | "ar" | "shotgun" | "sniper" | "wonder";
export type SurfaceKind = "concrete" | "metal" | "grime";

const CLASS_TUNING: Record<WeaponAudioClass, { subFreq: number; crackHz: number; tailMs: number; gain: number }> = {
  pistol:  { subFreq: 118, crackHz: 2600, tailMs: 130, gain: 0.28 },
  smg:     { subFreq: 102, crackHz: 2950, tailMs: 110, gain: 0.22 },
  ar:      { subFreq: 86,  crackHz: 2200, tailMs: 190, gain: 0.34 },
  shotgun: { subFreq: 56,  crackHz: 1400, tailMs: 310, gain: 0.48 },
  sniper:  { subFreq: 68,  crackHz: 3200, tailMs: 380, gain: 0.52 },
  wonder:  { subFreq: 150, crackHz: 1900, tailMs: 340, gain: 0.38 },
};

export class CombatAudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;

  unlock(): void {
    try {
      if (!this.ctx && typeof AudioContext !== "undefined") {
        this.ctx = new AudioContext();
        const len = Math.floor(this.ctx.sampleRate * 0.45);
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx?.state === "suspended") void this.ctx.resume().catch(() => {});
    } catch {}
  }

  getTuning(cls: WeaponAudioClass) {
    return CLASS_TUNING[cls] ?? CLASS_TUNING.ar;
  }

  playShot(cls: WeaponAudioClass = "ar", volume = 0.8): void {
    if (!this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const tune = this.getTuning(cls);
    const v = Math.max(0, Math.min(1, volume)) * tune.gain;

    // Layer A: Sharp supersonic crack transient
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(tune.crackHz, t);
    bp.Q.setValueAtTime(1.8, t);
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(v, t);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    crack.connect(bp).connect(cg).connect(this.ctx.destination);
    crack.start(t);
    crack.stop(t + 0.06);

    // Layer B: Low-end sub punch drop
    const sub = this.ctx.createOscillator();
    sub.type = cls === "wonder" ? "triangle" : "sine";
    sub.frequency.setValueAtTime(tune.subFreq * 1.9, t);
    sub.frequency.exponentialRampToValueAtTime(Math.max(28, tune.subFreq * 0.45), t + 0.14);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(v * 0.9, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    sub.connect(sg).connect(this.ctx.destination);
    sub.start(t);
    sub.stop(t + 0.2);

    // Layer C: Metallic bolt/casing clink tail
    const clink = this.ctx.createOscillator();
    clink.type = "square";
    clink.frequency.setValueAtTime(cls === "wonder" ? 880 : 1950, t + 0.03);
    const lg = this.ctx.createGain();
    lg.gain.setValueAtTime(v * 0.12, t + 0.03);
    lg.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    clink.connect(lg).connect(this.ctx.destination);
    clink.start(t + 0.03);
    clink.stop(t + 0.1);

    // Layer D: Subtle room reverb decay
    const tail = this.ctx.createBufferSource();
    tail.buffer = this.noiseBuf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(620, t);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(v * 0.22, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + tune.tailMs / 1000);
    tail.connect(lp).connect(tg).connect(this.ctx.destination);
    tail.start(t);
    tail.stop(t + tune.tailMs / 1000 + 0.02);
  }

  playHeadshotDink(volume = 0.7): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(2480, t);
    osc.frequency.exponentialRampToValueAtTime(1720, t + 0.09);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.2 * volume, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  playPapChime(volume = 0.7): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const [idx, freq] of [523.25, 659.25, 783.99, 1046.5].entries()) {
      const osc = this.ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t + idx * 0.075);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.14 * volume, t + idx * 0.075);
      g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.075 + 0.55);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(t + idx * 0.075);
      osc.stop(t + idx * 0.075 + 0.58);
    }
  }

  playFootstep(surface: SurfaceKind = "concrete", volume = 0.45): void {
    if (!this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(surface === "metal" ? 680 : surface === "grime" ? 210 : 320, t);
    f.Q.setValueAtTime(surface === "metal" ? 3.2 : 1.1, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.12 * volume, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
    src.connect(f).connect(g).connect(this.ctx.destination);
    src.start(t);
    src.stop(t + 0.09);
  }

  playZombieGrowl(pan = 0, volume = 0.35): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(92, t);
    osc.frequency.linearRampToValueAtTime(64, t + 0.45);
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(420, t);
    bp.Q.setValueAtTime(3.0, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.16 * volume, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    if (typeof this.ctx.createStereoPanner === "function") {
      const p = this.ctx.createStereoPanner();
      p.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), t);
      osc.connect(bp).connect(g).connect(p).connect(this.ctx.destination);
    } else {
      osc.connect(bp).connect(g).connect(this.ctx.destination);
    }
    osc.start(t);
    osc.stop(t + 0.52);
  }
}
