import type { WeaponId } from "../game/types";

export class Soundscape {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambient: OscillatorNode | null = null;
  private tension: OscillatorNode | null = null;
  muted = false;
  unlocked = false;
  volume = 0.85;

  async unlock(): Promise<void> {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.22;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state !== "running") await this.ctx.resume();
    this.unlocked = this.ctx.state === "running";
    if (this.unlocked && !this.ambient) this.startBeds();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.22 * this.volume;
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.22 * this.volume;
  }

  private startBeds(): void {
    if (!this.ctx || !this.master) return;
    this.ambient = this.ctx.createOscillator();
    this.ambient.type = "sine";
    this.ambient.frequency.value = 52;
    const g = this.ctx.createGain();
    g.gain.value = 0.08;
    this.ambient.connect(g);
    g.connect(this.master);
    this.ambient.start();
    this.tension = this.ctx.createOscillator();
    this.tension.type = "triangle";
    this.tension.frequency.value = 70;
    const tg = this.ctx.createGain();
    tg.gain.value = 0.0;
    this.tension.connect(tg);
    tg.connect(this.master);
    this.tension.start();
    (this.tension as OscillatorNode & { _gain?: GainNode })._gain = tg;
  }

  setCombat(active: boolean, boss: boolean): void {
    const node = this.tension as (OscillatorNode & { _gain?: GainNode }) | null;
    if (!node?._gain || !this.ctx) return;
    node._gain.gain.setTargetAtTime(active ? (boss ? 0.07 : 0.035) : 0.0, this.ctx.currentTime, 0.3);
    node.frequency.setTargetAtTime(boss ? 46 : 70, this.ctx.currentTime, 0.4);
  }

  private envGain(duration: number, peak = 0.4): GainNode | null {
    if (!this.ctx || !this.master) return null;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(peak, this.ctx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + duration);
    g.connect(this.master);
    return g;
  }

  private tone(freq: number, duration: number, type: OscillatorType, peak = 0.3): void {
    if (!this.ctx) return;
    const g = this.envGain(duration, peak);
    if (!g) return;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.connect(g);
    o.start();
    o.stop(this.ctx.currentTime + duration + 0.02);
  }

  private noise(duration: number, peak = 0.25, hp = 800): void {
    if (!this.ctx || !this.master) return;
    const buffer = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * duration), this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = hp;
    const g = this.envGain(duration, peak);
    if (!g) return;
    src.connect(filter);
    filter.connect(g);
    src.start();
  }

  shot(weapon: WeaponId): void {
    if (weapon === "kestrel") {
      this.noise(0.08, 0.35, 600);
      this.tone(180, 0.07, "square", 0.12);
    } else if (weapon === "ripper") {
      this.noise(0.05, 0.22, 900);
      this.tone(240, 0.04, "sawtooth", 0.08);
    } else if (weapon === "breachmaw") {
      this.noise(0.16, 0.45, 300);
      this.tone(90, 0.14, "square", 0.16);
    } else if (weapon === "vesper") {
      this.noise(0.06, 0.28, 700);
      this.tone(160, 0.05, "sawtooth", 0.1);
    } else if (weapon === "longwake") {
      this.tone(420, 0.18, "sawtooth", 0.18);
      this.noise(0.12, 0.2, 1200);
    } else {
      this.tone(620, 0.12, "sine", 0.16);
      this.tone(310, 0.16, "triangle", 0.1);
    }
  }

  reload(): void {
    this.tone(180, 0.08, "square", 0.08);
    this.noise(0.1, 0.12, 400);
  }

  knife(): void {
    this.noise(0.08, 0.28, 1400);
    this.tone(280, 0.07, "sawtooth", 0.1);
    this.tone(140, 0.1, "triangle", 0.06);
  }

  hit(head: boolean): void {
    this.tone(head ? 880 : 420, 0.05, "square", head ? 0.16 : 0.1);
  }

  hurt(): void {
    this.tone(90, 0.16, "sawtooth", 0.14);
  }

  foot(): void {
    // Muffled concrete boot heel-toe thud (low sub + soft grit scrape)
    this.tone(72 + Math.random() * 14, 0.065, "sine", 0.055);
    this.noise(0.032, 0.018, 280 + Math.random() * 90);
  }

  door(): void {
    this.tone(70, 0.25, "square", 0.12);
    this.noise(0.2, 0.1, 150);
  }

  buy(): void {
    this.tone(520, 0.08, "sine", 0.1);
    this.tone(740, 0.1, "sine", 0.08);
  }

  deny(): void {
    this.tone(140, 0.12, "square", 0.1);
  }

  power(): void {
    this.tone(60, 0.4, "sawtooth", 0.12);
    this.tone(180, 0.3, "sine", 0.08);
  }

  round(): void {
    this.tone(220, 0.2, "triangle", 0.12);
    this.tone(330, 0.25, "triangle", 0.1);
  }

  mystery(): void {
    this.tone(480, 0.12, "sine", 0.1);
    this.tone(720, 0.16, "sine", 0.1);
    this.tone(960, 0.2, "sine", 0.08);
  }

  discover(): void {
    this.tone(660, 0.18, "sine", 0.1);
    this.tone(990, 0.22, "sine", 0.08);
  }

  explode(): void {
    this.noise(0.28, 0.4, 120);
    this.tone(50, 0.3, "sawtooth", 0.16);
  }

  distant(): void {
    this.tone(70, 0.3, "sawtooth", 0.04);
  }

  boss(): void {
    this.tone(40, 0.5, "sawtooth", 0.14);
  }
}
