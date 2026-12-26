/**
 * Non-blocking woozy recovery transition into active gameplay.
 * Subtle disoriented sway/tilt + brief haze/vignette clearing smoothly to crisp vision.
 * Player control starts immediately — never blocks Play or freezes the render loop.
 */
export interface WoozySample {
  active: boolean;
  progress: number;
  rollOffset: number;
  pitchOffset: number;
  fovOffset: number;
  hazeOpacity: number;
}

export class WoozyTransition {
  private elapsed = 0;
  private readonly duration: number;
  private active = false;
  private veil: HTMLDivElement | null = null;

  constructor(durationSeconds = 2.6) {
    this.duration = Math.max(0.5, Number.isFinite(durationSeconds) ? durationSeconds : 2.6);
  }

  start(): void {
    this.elapsed = 0;
    this.active = true;
    this.ensureVeil();
    if (this.veil) {
      this.veil.hidden = false;
      this.veil.style.opacity = "0.78";
    }
  }

  stop(): void {
    this.active = false;
    this.elapsed = this.duration;
    if (this.veil) {
      this.veil.style.opacity = "0";
      this.veil.hidden = true;
    }
  }

  tick(dt: number): WoozySample {
    if (!this.active) {
      return { active: false, progress: 1, rollOffset: 0, pitchOffset: 0, fovOffset: 0, hazeOpacity: 0 };
    }
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0.016;
    this.elapsed = Math.min(this.duration, this.elapsed + safeDt);
    const t = this.elapsed / this.duration;
    const easeOut = Math.pow(1 - t, 2.2);

    const rollOffset = Number.isFinite(easeOut) ? Math.sin(this.elapsed * 4.1) * 0.068 * easeOut : 0;
    const pitchOffset = Number.isFinite(easeOut) ? Math.cos(this.elapsed * 2.9) * 0.032 * easeOut : 0;
    const fovOffset = Number.isFinite(easeOut) ? 7.5 * easeOut : 0;
    const hazeOpacity = Number.isFinite(easeOut) ? Math.max(0, Math.min(0.85, 0.78 * easeOut)) : 0;

    if (this.veil) {
      this.veil.style.opacity = hazeOpacity.toFixed(3);
      if (t >= 1) this.veil.hidden = true;
    }

    if (t >= 1) {
      this.active = false;
      return { active: false, progress: 1, rollOffset: 0, pitchOffset: 0, fovOffset: 0, hazeOpacity: 0 };
    }

    return { active: true, progress: t, rollOffset, pitchOffset, fovOffset, hazeOpacity };
  }

  private ensureVeil(): void {
    if (this.veil || typeof document === "undefined") return;
    const el = document.createElement("div");
    el.id = "woozy-veil";
    el.hidden = true;
    el.style.cssText =
      "position:fixed;inset:0;z-index:35;pointer-events:none;opacity:0;" +
      "background:radial-gradient(ellipse at center, rgba(16,24,28,0.18) 25%, rgba(4,8,10,0.88) 92%);" +
      "transition:opacity 0.06s linear;";
    document.body.appendChild(el);
    this.veil = el;
  }
}
