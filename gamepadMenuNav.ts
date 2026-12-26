/**
 * Full Controller Menu Navigation for Quantum Umbra v4.2.0.
 * D-pad / Left Stick moves focus with glowing highlight ring; A selects; B backs out; Start resumes/starts.
 */
export interface MenuNavCallbacks {
  onBack?: () => void;
  onStart?: () => void;
}

export class GamepadMenuNav {
  private lastMoveT = 0;
  private prevA = false;
  private prevB = false;
  private prevStart = false;
  private focusIdx = 0;
  private active = true;

  setActive(active: boolean): void {
    this.active = active;
  }

  getFocusable(): HTMLElement[] {
    if (typeof document === "undefined") return [];
    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>(
        "#cod-left-nav:not([hidden]) button:not([disabled]), " +
        "#cod-right-panel:not([hidden]) button:not([disabled]), " +
        "#cod-right-panel:not([hidden]) input:not([disabled]), " +
        "#menu:not(.hidden) button:not([disabled]), " +
        "#umbra-right-dock:not([hidden]) button:not([disabled]), " +
        "#umbra-right-dock:not([hidden]) input:not([disabled]), " +
        "#umbra-side-panel:not([hidden]) button:not([disabled]), " +
        "#map-select:not(.hidden) button:not([disabled]), " +
        "#pause:not(.hidden) button:not([disabled]), " +
        "#settings:not(.hidden) button:not([disabled]), " +
        "#settings:not(.hidden) input:not([disabled]), " +
        "#dead:not(.hidden) button:not([disabled])",
      ),
    );
    return nodes.filter((el) => {
      if (el.hidden) return false;
      const r = el.getBoundingClientRect?.();
      return !r || (r.width > 0 && r.height > 0);
    });
  }

  moveFocus(delta: number): HTMLElement | null {
    const items = this.getFocusable();
    if (!items.length) return null;
    this.focusIdx = (this.focusIdx + delta + items.length) % items.length;
    const el = items[this.focusIdx] ?? items[0]!;
    try { el.focus({ preventScroll: false }); } catch {}
    return el;
  }

  poll(nowMs: number, cb: MenuNavCallbacks = {}): void {
    if (!this.active || typeof navigator === "undefined" || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    const pad = pads.find((p) => p && p.connected);
    if (!pad) return;

    const up = Boolean(pad.buttons[12]?.pressed) || (pad.axes[1] ?? 0) < -0.55;
    const down = Boolean(pad.buttons[13]?.pressed) || (pad.axes[1] ?? 0) > 0.55;
    const left = Boolean(pad.buttons[14]?.pressed) || (pad.axes[0] ?? 0) < -0.55;
    const right = Boolean(pad.buttons[15]?.pressed) || (pad.axes[0] ?? 0) > 0.55;
    const btnA = Boolean(pad.buttons[0]?.pressed);
    const btnB = Boolean(pad.buttons[1]?.pressed);
    const btnStart = Boolean(pad.buttons[9]?.pressed);

    if ((up || down || left || right) && nowMs - this.lastMoveT > 180) {
      this.lastMoveT = nowMs;
      this.moveFocus(down || right ? 1 : -1);
    }
    if (btnA && !this.prevA) {
      const items = this.getFocusable();
      const target = (document.activeElement && items.includes(document.activeElement as HTMLElement)
        ? (document.activeElement as HTMLElement)
        : items[this.focusIdx] ?? items[0]);
      target?.click();
    }
    if (btnB && !this.prevB) cb.onBack?.();
    if (btnStart && !this.prevStart) cb.onStart?.();

    this.prevA = btnA;
    this.prevB = btnB;
    this.prevStart = btnStart;
  }
}
