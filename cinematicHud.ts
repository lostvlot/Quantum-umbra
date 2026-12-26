// @ts-nocheck
/**
 * Cinema letterbox bars + unobtrusive SKIP pill for the opening cinematic.
 * DOM-only overlay (no WebGL cost). Safe-area aware for iPhone 16 Pro Max
 * (Dynamic Island / home indicator) in both portrait and landscape.
 */

export const CINEMATIC_HUD_CSS = `
.qu-cine {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 60;
  --qu-cine-bar: 0;
  --qu-cine-bar-h: clamp(28px, 11vh, 96px);
  font-family: ui-sans-serif, system-ui, -apple-system, "SF Pro Text", "Segoe UI", sans-serif;
}
.qu-cine[hidden] { display: none; }
.qu-cine__bar {
  position: absolute;
  left: 0;
  right: 0;
  height: calc(var(--qu-cine-bar-h) + env(safe-area-inset-top, 0px));
  background: #000;
  will-change: transform;
  transform: translate3d(0, calc((var(--qu-cine-bar) - 1) * 100%), 0);
}
.qu-cine__bar--top { top: 0; }
.qu-cine__bar--bottom {
  bottom: 0;
  height: calc(var(--qu-cine-bar-h) + env(safe-area-inset-bottom, 0px));
  transform: translate3d(0, calc((1 - var(--qu-cine-bar)) * 100%), 0);
}
.qu-cine__skip {
  pointer-events: auto;
  position: absolute;
  right: calc(14px + env(safe-area-inset-right, 0px));
  top: calc(52px + env(safe-area-inset-top, 0px));
  bottom: auto;
  min-height: 36px;
  min-width: 44px;
  padding: 7px 14px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.28);
  background: rgba(8, 10, 12, 0.55);
  color: rgba(240, 236, 226, 0.92);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  cursor: pointer;
  opacity: calc(0.35 + 0.65 * var(--qu-cine-bar));
}
.qu-cine__skip:active { background: rgba(40, 30, 24, 0.75); }
.qu-cine__skip:focus-visible { outline: 2px solid #ffb347; outline-offset: 2px; }
@media (orientation: landscape) and (max-height: 480px) {
  .qu-cine { --qu-cine-bar-h: clamp(22px, 10vh, 48px); }
  .qu-cine__skip { font-size: 11px; padding: 6px 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .qu-cine__bar { will-change: auto; }
}
`;

export interface CinematicHudOptions {
  /** Parent element. Defaults to document.body. */
  parent?: HTMLElement;
  /** Skip pill label. Default "SKIP [A / ×]". */
  skipLabel?: string;
  /** Inject the CSS once. Default true. */
  injectCss?: boolean;
  document?: Document;
}

const STYLE_ID = "qu-cine-style";

export class CinematicHud {
  readonly root: HTMLDivElement;
  readonly skipButton: HTMLButtonElement;
  private readonly topBar: HTMLDivElement;
  private readonly bottomBar: HTMLDivElement;
  private lastAmount = -1;

  constructor(options: CinematicHudOptions = {}) {
    const doc = options.document ?? document;
    if (options.injectCss !== false && !doc.getElementById(STYLE_ID)) {
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CINEMATIC_HUD_CSS;
      doc.head.appendChild(style);
    }
    const root = doc.createElement("div");
    root.className = "qu-cine";
    root.hidden = true;
    root.setAttribute("aria-hidden", "true");

    const top = doc.createElement("div");
    top.className = "qu-cine__bar qu-cine__bar--top";
    const bottom = doc.createElement("div");
    bottom.className = "qu-cine__bar qu-cine__bar--bottom";

    const skip = doc.createElement("button");
    skip.type = "button";
    skip.className = "qu-cine__skip";
    skip.textContent = options.skipLabel ?? "SKIP [A / ×]";
    skip.setAttribute("aria-label", "Skip opening cinematic");

    root.append(top, bottom, skip);
    (options.parent ?? doc.body).appendChild(root);

    this.root = root;
    this.topBar = top;
    this.bottomBar = bottom;
    this.skipButton = skip;
  }

  /** amount: 0 = retracted, 1 = full cinema bars. */
  setLetterbox(amount: number): void {
    const a = Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : 0;
    if (Math.abs(a - this.lastAmount) < 0.001) return;
    this.lastAmount = a;
    this.root.style.setProperty("--qu-cine-bar", a.toFixed(3));
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    if (!visible) this.setLetterbox(0);
  }

  get letterbox(): number {
    return Math.max(0, this.lastAmount);
  }

  get bars(): readonly [HTMLDivElement, HTMLDivElement] {
    return [this.topBar, this.bottomBar];
  }

  dispose(): void {
    this.root.remove();
  }
}
