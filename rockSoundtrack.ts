/**
 * Procedural D-minor ambient-to-rock soundtrack for Quantum Umbra.
 * Non-blocking unlock, zero per-frame allocations, shared master gain.
 */
export type RockState = "menu" | "explore" | "combat" | "boss" | "gameover";

const D_MINOR_SCALE = [73.42, 82.41, 87.31, 98.0, 110.0, 116.54, 130.81, 146.83];
const RIFF_PATTERN = [0, 0, 3, 0, 5, 4, 0, 2];

export class RockSoundtrack {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private timer: number | null = null;
  private step = 0;
  private muted = false;
  private volume = 0.45;
  private state: RockState = "menu";
  private unlocked = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGain();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.45));
    this.applyGain();
  }

  setState(state: RockState): void {
    this.state = state;
    this.applyGain();
    if (this.unlocked && this.ctx && state !== "gameover") this.ensureLoop();
  }

  setCombat(active: boolean, boss = false): void {
    const next: RockState = boss ? "boss" : active ? "combat" : "explore";
    if (next !== this.state) this.setState(next);
  }

  async unlock(): Promise<void> {
    if (typeof window === "undefined") return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);
      const drone = this.ctx.createOscillator();
      const droneFilter = this.ctx.createBiquadFilter();
      this.droneGain = this.ctx.createGain();
      drone.type = "sawtooth";
      drone.frequency.value = 36.71;
      droneFilter.type = "lowpass";
      droneFilter.frequency.value = 120;
      this.droneGain.gain.value = 0.14;
      drone.connect(droneFilter);
      droneFilter.connect(this.droneGain);
      this.droneGain.connect(this.master);
      drone.start();
    }
    if (this.ctx.state === "suspended") await this.ctx.resume();
    this.unlocked = true;
    this.applyGain();
    this.ensureLoop();
  }

  private applyGain(): void {
    if (!this.ctx || !this.master) return;
    const base = this.muted ? 0 : this.volume;
    const stateMul =
      this.state === "boss" ? 0.55 :
      this.state === "combat" ? 0.42 :
      this.state === "explore" ? 0.22 :
      this.state === "menu" ? 0.14 : 0.0;
    const target = base * stateMul;
    try {
      this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.18);
      if (this.droneGain) {
        const dTarget = this.state === "combat" || this.state === "boss" ? 0.22 : 0.12;
        this.droneGain.gain.setTargetAtTime(dTarget, this.ctx.currentTime, 0.25);
      }
    } catch {
      this.master.gain.value = target;
    }
  }

  private ensureLoop(): void {
    if (this.timer !== null || typeof window === "undefined") return;
    this.timer = window.setInterval(() => {
      if (!this.ctx || !this.master || this.muted || this.ctx.state !== "running" || this.state === "gameover") return;
      const now = this.ctx.currentTime;
      const intense = this.state === "combat" || this.state === "boss";
      const idx = RIFF_PATTERN[this.step % RIFF_PATTERN.length] ?? 0;
      const freq = (D_MINOR_SCALE[idx] ?? 73.42) * (this.state === "boss" && this.step % 16 >= 12 ? 1.122 : 1);
      if (intense || this.step % 4 === 0) this.playBassGuitar(now, freq, intense ? 0.24 : 0.12, intense ? 0.17 : 0.34);
      if (intense) {
        if (this.step % 4 === 0) this.playKick(now);
        if (this.step % 4 === 2) this.playSnare(now);
        if (this.step % 8 === 0 || (this.state === "boss" && this.step % 8 === 3)) this.playPowerChord(now, freq * 2);
      }
      this.step += 1;
    }, 190);
  }

  private playBassGuitar(now: number, freq: number, gainAmt: number, dur: number): void {
    if (!this.ctx || !this.master) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freq, now);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(480, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + dur);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainAmt, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    osc.onended = () => { osc.disconnect(); filter.disconnect(); gain.disconnect(); };
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private playPowerChord(now: number, rootFreq: number): void {
    if (!this.ctx || !this.master) return;
    const dur = 0.28;
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    filter.type = "bandpass";
    filter.frequency.value = 620;
    filter.Q.value = 1.2;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    filter.connect(gain);
    gain.connect(this.master);
    const o1 = this.ctx.createOscillator();
    const o2 = this.ctx.createOscillator();
    o1.type = "sawtooth";
    o2.type = "sawtooth";
    o1.frequency.setValueAtTime(rootFreq, now);
    o2.frequency.setValueAtTime(rootFreq * 1.498, now);
    o1.connect(filter);
    o2.connect(filter);
    o2.onended = () => { o1.disconnect(); o2.disconnect(); filter.disconnect(); gain.disconnect(); };
    o1.start(now);
    o2.start(now);
    o1.stop(now + dur + 0.02);
    o2.stop(now + dur + 0.02);
  }

  private playKick(now: number): void {
    if (!this.ctx || !this.master) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.12);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(this.master);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(now);
    osc.stop(now + 0.15);
  }

  private playSnare(now: number): void {
    if (!this.ctx || !this.master) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(90, now + 0.06);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain);
    gain.connect(this.master);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(now);
    osc.stop(now + 0.08);
  }

  dispose(): void {
    if (this.timer !== null && typeof window !== "undefined") { window.clearInterval(this.timer); this.timer = null; }
    if (this.ctx) { void this.ctx.close().catch(() => {}); this.ctx = null; }
  }
}
