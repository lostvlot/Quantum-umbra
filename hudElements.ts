// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — AAA HUD element helpers.
 *
 * Pure DOM/SVG helpers for the diegetic tactical HUD. No Three.js or game
 * imports, so the module can be unit-tested in isolation and dropped into
 * src/ui/ next to overlay.ts. Styling lives in hudTheme.css.
 *
 * Everything here is additive: existing ids (#round, #ammo, #hint, #perks,
 * #btn-scan, .build-badge, .controller-panel, ...) keep working, and the
 * helpers either enhance those nodes in place or append new .qu-* nodes.
 */

export type InputFamily = "xbox" | "playstation" | "keyboard" | "touch";
export type PadFamily = "xbox" | "playstation";

export type GameAction =
  | "fire"
  | "ads"
  | "reload"
  | "jump"
  | "use"
  | "swap"
  | "sprint"
  | "knife"
  | "pause"
  | "deploy";

export type WeaponIconId =
  | "kestrel"
  | "ripper"
  | "breachmaw"
  | "vesper"
  | "longwake"
  | "resonator";

export type LatticeId = "iron" | "slipstream" | "rapid" | "overcharge" | "reserve" | "pulse";

export interface InteractHintLike {
  kind: string;
  label: string;
  id?: string;
}

/* ==========================================================================
   Small utilities
   ========================================================================== */

const SVG_NS = "http://www.w3.org/2000/svg";

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  html?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/* ==========================================================================
   Input family detection
   ========================================================================== */

/** Classify a Gamepad by its id string. GameSir in Xbox/MFi mode -> xbox. */
export function detectPadFamily(pad: { id: string } | null | undefined): PadFamily {
  if (!pad) return "xbox";
  const id = pad.id.toLowerCase();
  if (
    /dualshock|dualsense|playstation|sony|054c|wireless controller/.test(id) ||
    /\b(ds4|ps4|ps5)\b/.test(id)
  ) {
    return "playstation";
  }
  // GameSir in DS4 mode often reports "Wireless Controller" on iOS, which is
  // treated as PlayStation above because that is how iOS names DS4-mode pads.
  return "xbox";
}

/** Last input source wins; touch is the default on coarse pointers. */
export class InputFamilyTracker {
  private readonly root: HTMLElement;
  family: InputFamily;
  padFamily: PadFamily = "xbox";
  private listeners = new Set<(family: InputFamily) => void>();
  private disposers: Array<() => void> = [];

  constructor(root: HTMLElement) {
    this.root = root;
    const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    this.family = coarse ? "touch" : "keyboard";
    this.apply();
  }

  /** Attach passive listeners that switch families on real user input. */
  attach(target: Window | Document = window): void {
    const onPointer = (e: Event) => {
      const pe = e as PointerEvent;
      if (pe.pointerType === "touch") this.set("touch");
      else if (pe.pointerType === "mouse" || pe.pointerType === "pen") this.set("keyboard");
    };
    const onKey = () => this.set("keyboard");
    const onPad = (e: Event) => {
      const gp = (e as GamepadEvent).gamepad;
      this.padFamily = detectPadFamily(gp);
      this.set(this.padFamily);
    };
    target.addEventListener("pointerdown", onPointer, { passive: true, capture: true });
    target.addEventListener("keydown", onKey, { passive: true });
    window.addEventListener("gamepadconnected", onPad);
    this.disposers.push(
      () => target.removeEventListener("pointerdown", onPointer, { capture: true } as EventListenerOptions),
      () => target.removeEventListener("keydown", onKey),
      () => window.removeEventListener("gamepadconnected", onPad),
    );
    this.syncConnectedPad();
  }

  /** Call once per frame (or on scan) so button presses on an already
   *  connected pad switch the family even if no connect event fired. */
  syncConnectedPad(): void {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return;
    let pads: (Gamepad | null)[] = [];
    try {
      pads = Array.from(navigator.getGamepads());
    } catch {
      return;
    }
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const active =
        pad.buttons.some((b) => b.pressed || b.value > 0.2) || pad.axes.some((a) => Math.abs(a) > 0.35);
      if (active) {
        this.padFamily = detectPadFamily(pad);
        this.set(this.padFamily);
        return;
      }
    }
  }

  set(family: InputFamily): void {
    if (family === this.family) return;
    this.family = family;
    this.apply();
    for (const fn of this.listeners) fn(family);
  }

  onChange(fn: (family: InputFamily) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers = [];
  }

  private apply(): void {
    this.root.classList.remove("qu-input-touch", "qu-input-keyboard", "qu-input-gamepad");
    const isPad = this.family === "xbox" || this.family === "playstation";
    this.root.classList.add(isPad ? "qu-input-gamepad" : "qu-input-" + this.family);
    this.root.dataset.inputFamily = this.family;
  }
}

/* ==========================================================================
   Input badges: Xbox/GameSir, PlayStation, Keyboard, Touch
   ========================================================================== */

type FaceSlot = "a" | "b" | "x" | "y" | null;

interface Binding {
  xbox: string;
  ps: string;
  kbd: string;
  touch: string;
  slot: FaceSlot;
  wide?: boolean;
}

const BINDINGS: Record<GameAction, Binding> = {
  fire: { xbox: "RT", ps: "R2", kbd: "LMB", touch: "FIRE", slot: null, wide: true },
  ads: { xbox: "LT", ps: "L2", kbd: "RMB", touch: "AIM", slot: null, wide: true },
  reload: { xbox: "X", ps: "□", kbd: "R", touch: "RLD", slot: "x" },
  jump: { xbox: "A", ps: "×", kbd: "Space", touch: "JMP", slot: "a" },
  use: { xbox: "B", ps: "○", kbd: "E", touch: "USE", slot: "b" },
  swap: { xbox: "Y", ps: "△", kbd: "Q", touch: "SWP", slot: "y" },
  sprint: { xbox: "L3", ps: "L3", kbd: "Shift", touch: "RUN", slot: null, wide: true },
  knife: { xbox: "LB", ps: "L1", kbd: "V", touch: "KNIFE", slot: null, wide: true },
  pause: { xbox: "Menu", ps: "Options", kbd: "Esc", touch: "II", slot: null, wide: true },
  deploy: { xbox: "A", ps: "×", kbd: "Enter", touch: "TAP", slot: "a" },
};

/** Secondary bindings shown as "or" alternatives in prompts. */
const ALT_BINDINGS: Partial<Record<GameAction, { xbox: string; ps: string; kbd?: string }>> = {
  use: { xbox: "RB", ps: "R1" },
  knife: { xbox: "R3", ps: "R3", kbd: "F" },
};

export function bindingLabel(action: GameAction, family: InputFamily): string {
  const b = BINDINGS[action];
  if (family === "playstation") return b.ps;
  if (family === "keyboard") return b.kbd;
  if (family === "touch") return b.touch;
  return b.xbox;
}

function badgeHtml(label: string, family: InputFamily, slot: FaceSlot, wide: boolean): string {
  const cls = ["qu-key"];
  if (family === "keyboard") cls.push("qu-key-kbd");
  else if (family === "touch") cls.push("qu-key-touch");
  else {
    cls.push("qu-key-pad", family === "playstation" ? "qu-key-ps" : "qu-key-xbox");
    if (slot) cls.push("qu-face-" + slot);
    if (wide || label.length > 1) cls.push("qu-key-wide");
  }
  return '<span class="' + cls.join(" ") + '" aria-label="' + escapeHtml(label) + '">' + escapeHtml(label) + "</span>";
}

/** One badge for an action in the given family. */
export function buttonBadge(action: GameAction, family: InputFamily): string {
  const b = BINDINGS[action];
  return badgeHtml(bindingLabel(action, family), family, b.slot, Boolean(b.wide));
}

/** Primary badge plus "or" alternate (e.g. B / RB for Use). */
export function buttonBadgeGroup(action: GameAction, family: InputFamily): string {
  const primary = buttonBadge(action, family);
  const alt = ALT_BINDINGS[action];
  if (!alt) return '<span class="qu-prompt-keys">' + primary + "</span>";
  let altLabel: string | undefined;
  if (family === "playstation") altLabel = alt.ps;
  else if (family === "xbox") altLabel = alt.xbox;
  else if (family === "keyboard") altLabel = alt.kbd;
  if (!altLabel) return '<span class="qu-prompt-keys">' + primary + "</span>";
  return (
    '<span class="qu-prompt-keys">' +
    primary +
    '<span class="qu-prompt-or">/</span>' +
    badgeHtml(altLabel, family, null, true) +
    "</span>"
  );
}

/* ==========================================================================
   Inline vector icons
   ========================================================================== */

function svgWrap(viewBox: string, body: string, cls: string): string {
  return (
    '<svg class="' + cls + '" viewBox="' + viewBox + '" xmlns="' + SVG_NS + '" aria-hidden="true" focusable="false">' +
    body +
    "</svg>"
  );
}

const HEX = '<polygon class="qu-hex-frame" points="12,1.5 21.5,6.75 21.5,17.25 12,22.5 2.5,17.25 2.5,6.75"/>';

const LATTICE_GLYPHS: Record<LatticeId, string> = {
  // Iron Lattice: plated shield
  iron: '<path class="qu-hex-glyph" d="M12 5.5 L17 7.5 V12 C17 15.2 14.8 17.4 12 18.5 C9.2 17.4 7 15.2 7 12 V7.5 Z"/><path class="qu-hex-glyph" d="M12 8 V16"/>',
  // Slipstream: speed chevrons
  slipstream: '<path class="qu-hex-glyph" d="M7 8 L11 12 L7 16"/><path class="qu-hex-glyph" d="M12 8 L16 12 L12 16"/>',
  // Rapid Cycle: circular arrows
  rapid: '<path class="qu-hex-glyph" d="M16.5 10 A5 5 0 1 0 17 13.5"/><path class="qu-hex-glyph" d="M16.8 6.8 V10.2 H13.4"/>',
  // Overcharge: lightning bolt
  overcharge: '<path class="qu-hex-glyph fill" d="M13.2 5 L8 12.6 H11.4 L10.6 19 L16 11.2 H12.6 Z"/>',
  // Deep Reserve: stacked magazines
  reserve: '<path class="qu-hex-glyph" d="M8 7 H11 V17 H8 Z M13 7 H16 V17 H13 Z"/><path class="qu-hex-glyph" d="M8 10 H11 M13 10 H16"/>',
  // Second Pulse: heartbeat line
  pulse: '<path class="qu-hex-glyph" d="M5.5 12 H9 L10.5 8.5 L13 15.5 L14.5 12 H18.5"/>',
};

export const LATTICE_NAMES: Record<LatticeId, string> = {
  iron: "Iron Lattice",
  slipstream: "Slipstream",
  rapid: "Rapid Cycle",
  overcharge: "Overcharge",
  reserve: "Deep Reserve",
  pulse: "Second Pulse",
};

export function latticeHexIcon(id: LatticeId): string {
  return svgWrap("0 0 24 24", HEX + LATTICE_GLYPHS[id], "qu-lattice-icon");
}

export function latticePill(id: LatticeId): string {
  const name = LATTICE_NAMES[id];
  return (
    '<span class="qu-lattice" data-perk="' + id + '" title="' + escapeHtml(name) + '" role="img" aria-label="' +
    escapeHtml(name) + '">' +
    latticeHexIcon(id) +
    '<span class="qu-lattice-name">' + escapeHtml(name) + "</span></span>"
  );
}

/** Render owned lattices into #perks (replaces the "no lattice" text). */
export function renderLattices(container: HTMLElement, perks: readonly string[]): void {
  const known = perks.filter((p): p is LatticeId => p in LATTICE_GLYPHS);
  const key = known.join(",");
  if (container.dataset.quLattices === key) return;
  container.dataset.quLattices = key;
  container.innerHTML = known.length
    ? known.map(latticePill).join("")
    : '<span class="qu-lattice-empty">No lattice</span>';
}

const WEAPON_PATHS: Record<WeaponIconId, string> = {
  // Pistol
  kestrel:
    '<path d="M6 14 H44 L46 18 H30 L28 26 H20 L21 18 H10 L8 22 H5 L6 14 Z"/><path d="M14 14 V11 H20 V14"/>',
  // SMG
  ripper:
    '<path d="M4 13 H50 L52 17 H40 L38 20 H33 L34 27 H28 L29 20 H20 L18 27 H13 L15 20 H8 L6 17 H4 Z"/><path d="M22 13 V9 H36 V13 M52 15 H60"/>',
  // Shotgun
  breachmaw:
    '<path d="M2 14 H46 L50 12 H60 V18 H50 L46 19 H30 L26 26 H20 L22 19 H12 L8 22 H4 Z"/><path d="M32 19 H42"/>',
  // Carbine / rifle
  vesper:
    '<path d="M2 15 H58 V18 H44 L42 21 H36 L34 27 H29 L30 21 H20 L14 24 L10 24 L12 19 H6 L4 18 H2 Z"/><path d="M24 15 V11 H42 V13 H24 M58 16.5 H62"/>',
  // Rail rifle with long barrel + scope
  longwake:
    '<path d="M2 16 H62 V18 H46 L44 21 H36 L34 26 H29 L30 21 H18 L10 23 L8 21 H4 Z"/><path d="M20 13 H40 V16 M26 11 V13 M34 11 V13"/><path d="M50 14 V20" stroke-dasharray="1 2"/>',
  // Energy weapon: coil emitter
  resonator:
    '<path d="M6 14 H40 L44 11 H54 L58 16 L54 21 H44 L40 18 H6 Z"/><circle cx="50" cy="16" r="2.2"/><path d="M14 14 V10 H22 V14 M20 18 L18 26 H12 L15 18"/><path d="M60 16 H63 M58 11 L61 9 M58 21 L61 23"/>',
};

export function weaponIcon(id: string, upgraded = false): string {
  const key = (id in WEAPON_PATHS ? id : "kestrel") as WeaponIconId;
  const body = '<g fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round">' + WEAPON_PATHS[key] + "</g>";
  return svgWrap("0 0 64 32", body, "qu-weapon-icon" + (upgraded ? " is-mk2" : ""));
}

const KNIFE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20 L9 15"/><path d="M8 16 L18 5 C20 6 20 9 18 11 L11 17 Z"/><path d="M7 14 L10 17"/></svg>';

const TOUCH_ICONS: Partial<Record<string, string>> = {
  "btn-fire": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6"/><path d="M12 2 V6 M12 18 V22 M2 12 H6 M18 12 H22"/></svg>',
  "btn-ads": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/></svg>',
  "btn-reload": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 8 A8 8 0 1 0 20 13"/><path d="M19 3.5 V8 H14.5"/></svg>',
  "btn-jump": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19 V6 M6 11 L12 5 L18 11"/></svg>',
  "btn-use": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 12 V5.5 A1.5 1.5 0 0 1 11 5.5 V11 M11 10 V4.5 A1.5 1.5 0 0 1 14 4.5 V11 M14 10.5 V6 A1.5 1.5 0 0 1 17 6 V14 C17 18 15 20.5 11.5 20.5 C9 20.5 7.5 19 6.5 17 L4.5 13.5 A1.4 1.4 0 0 1 6.8 12 Z"/></svg>',
  "btn-swap": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8 H18 L15 5 M20 16 H6 L9 19"/></svg>',
  "btn-sprint": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6 L11 12 L5 18 M12 6 L18 12 L12 18"/></svg>',
  "btn-knife": KNIFE_ICON,
};

const TOUCH_LABELS: Record<string, string> = {
  "btn-fire": "FIRE",
  "btn-ads": "AIM",
  "btn-reload": "RLD",
  "btn-jump": "JMP",
  "btn-use": "USE",
  "btn-swap": "SWP",
  "btn-sprint": "RUN",
  "btn-knife": "KNIFE",
};

/**
 * Ensure the touch deck has a Knife button and give every touch button a
 * crisp icon + label. Returns the Knife button (existing or created).
 * Bind it with the same pointerdown/up pattern controls.ts uses for others.
 */
export function upgradeTouchDeck(root: HTMLElement): HTMLButtonElement | null {
  const touch = root.querySelector<HTMLElement>("#touch");
  if (!touch) return null;
  let knife = touch.querySelector<HTMLButtonElement>("#btn-knife");
  if (!knife) {
    knife = el("button");
    knife.id = "btn-knife";
    knife.type = "button";
    knife.textContent = "KNIFE";
    touch.appendChild(knife);
  }
  for (const [id, label] of Object.entries(TOUCH_LABELS)) {
    const btn = touch.querySelector<HTMLButtonElement>("#" + id);
    if (!btn || btn.dataset.quIcon === "1") continue;
    btn.dataset.quIcon = "1";
    btn.innerHTML = (TOUCH_ICONS[id] ?? "") + "<span>" + label + "</span>";
    btn.setAttribute("aria-label", label === "RLD" ? "Reload" : label === "JMP" ? "Jump" : label === "SWP" ? "Swap weapon" : label === "RUN" ? "Sprint" : label[0] + label.slice(1).toLowerCase());
  }
  return knife;
}

/* ==========================================================================
   Rounds: Roman numerals + chalk tally marks
   ========================================================================== */

const ROMAN: Array<[number, string]> = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
  [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

export function toRoman(n: number): string {
  let v = Math.max(0, Math.floor(n));
  if (v === 0) return "N";
  if (v > 3999) return String(v);
  let out = "";
  for (const [value, sym] of ROMAN) {
    while (v >= value) {
      out += sym;
      v -= value;
    }
  }
  return out;
}

/**
 * Chalk tally: groups of five (four strokes + diagonal). Rounds above 30
 * fall back to a chalk Roman numeral so the badge stays compact.
 */
export function tallySvg(round: number): string {
  const n = Math.max(0, Math.floor(round));
  if (n > 30) {
    return svgWrap("0 0 64 28", '<text x="32" y="21" text-anchor="middle">' + toRoman(n) + "</text>", "qu-tally");
  }
  const groups = Math.floor(n / 5);
  const rest = n % 5;
  const parts: string[] = [];
  let x = 2;
  let i = 0;
  for (let g = 0; g < groups; g++) {
    const x0 = x;
    for (let s = 0; s < 4; s++) {
      parts.push('<line x1="' + x + '" y1="3" x2="' + (x + 1) + '" y2="25" style="--i:' + i++ + '"/>');
      x += 6;
    }
    parts.push('<path d="M' + (x0 - 2) + ' 24 L' + (x - 3) + ' 4" style="--i:' + i++ + '"/>');
    x += 7;
  }
  for (let s = 0; s < rest; s++) {
    parts.push('<line x1="' + x + '" y1="3" x2="' + (x + 1) + '" y2="25" style="--i:' + i++ + '"/>');
    x += 6;
  }
  const width = Math.max(14, x);
  return svgWrap("0 0 " + width + " 28", parts.join(""), "qu-tally");
}

/** Drives the round badge (#round) and the wave stinger banner (#banner). */
export class RoundTransition {
  private badge: HTMLElement;
  private lastRound = -1;

  constructor(root: HTMLElement) {
    const round = root.querySelector<HTMLElement>("#round");
    if (!round) throw new Error("RoundTransition: #round missing");
    const wrap = round.closest<HTMLElement>(".qu-round-badge");
    if (wrap) {
      this.badge = wrap;
    } else {
      this.badge = el("div", "qu-round-badge");
      round.parentElement?.insertBefore(this.badge, round);
      this.badge.appendChild(round);
      // drop the "ROUND" kicker text node styling stays; keep label for a11y
    }
    round.classList.add("qu-round");
    round.setAttribute("aria-live", "polite");
  }

  update(round: number, phase: string, intermissionT = 0): void {
    const roundEl = this.badge.querySelector<HTMLElement>("#round");
    if (!roundEl) return;
    if (round !== this.lastRound) {
      const first = this.lastRound < 0;
      this.lastRound = round;
      roundEl.innerHTML = tallySvg(round);
      roundEl.setAttribute("aria-label", "Round " + round);
      roundEl.title = "Round " + toRoman(round);
      if (!first) {
        this.badge.classList.remove("is-changing");
        void this.badge.offsetWidth;
        this.badge.classList.add("is-changing");
      }
    }
    let timer = this.badge.querySelector<HTMLElement>(".qu-round-timer");
    if (phase === "intermission" && intermissionT > 0) {
      if (!timer) {
        timer = el("span", "qu-round-timer");
        this.badge.appendChild(timer);
      }
      timer.textContent = String(Math.ceil(intermissionT));
    } else if (timer) {
      timer.remove();
    }
  }
}

export type StingerKind = "round" | "boss" | "event" | "info";

/** Cinematic announcement banner. Replaces plain #banner text. */
export class StingerBanner {
  private readonly root: HTMLElement;
  private timer = 0;
  private lastKey = "";

  constructor(root: HTMLElement) {
    this.root = root;
  }

  show(title: string, opts: { eyebrow?: string; sub?: string; kind?: StingerKind; durationMs?: number } = {}): void {
    const banner = this.root.querySelector<HTMLElement>("#banner");
    if (!banner) return;
    const kind = opts.kind ?? "info";
    banner.innerHTML =
      '<div class="qu-stinger is-' + kind + '">' +
      (opts.eyebrow ? '<span class="qu-stinger-eyebrow">' + escapeHtml(opts.eyebrow) + "</span>" : "") +
      '<span class="qu-stinger-title">' + escapeHtml(title) + "</span>" +
      (opts.sub ? '<span class="qu-stinger-sub">' + escapeHtml(opts.sub) + "</span>" : "") +
      "</div>";
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      banner.innerHTML = "";
      this.lastKey = "";
    }, opts.durationMs ?? 3200);
  }

  /** Announce a new round once (deduped by round number). */
  announceRound(round: number, boss = false): void {
    const key = "round:" + round;
    if (key === this.lastKey) return;
    this.lastKey = key;
    if (boss) {
      this.show("Null Sovereign", { eyebrow: "Containment breach", sub: "Round " + toRoman(round), kind: "boss", durationMs: 4200 });
    } else {
      this.show("Round " + toRoman(round), { eyebrow: "The Hollowed rise", kind: "round" });
    }
  }

  /** Show a gameplay message (purchase, power, deny) in the stinger style. */
  message(text: string, kind: StingerKind = "info"): void {
    const key = "msg:" + text;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.show(text, { kind, durationMs: 2200 });
  }
}

/* ==========================================================================
   Salvage popups
   ========================================================================== */

export class SalvagePopups {
  private readonly root: HTMLElement;
  private layer: HTMLElement;
  private lastPoints: number | null = null;
  private count = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    let layer = root.querySelector<HTMLElement>(".qu-salvage-layer");
    if (!layer) {
      layer = el("div", "qu-salvage-layer");
      layer.setAttribute("aria-hidden", "true");
      (root.querySelector("#hud") ?? root).appendChild(layer);
    }
    this.layer = layer;
  }

  /** Feed the current salvage total each frame; deltas spawn popups. */
  sync(points: number): void {
    if (this.lastPoints === null) {
      this.lastPoints = points;
      return;
    }
    const delta = points - this.lastPoints;
    this.lastPoints = points;
    if (delta !== 0) this.pop(delta);
  }

  reset(points?: number): void {
    this.lastPoints = points ?? null;
  }

  pop(delta: number, anchor?: { x: number; y: number }): void {
    const pts = this.root.querySelector<HTMLElement>("#pts");
    const pop = el("span", "qu-salvage-pop" + (delta < 0 ? " is-spend" : "") + (Math.abs(delta) >= 500 ? " is-big" : ""));
    pop.textContent = (delta > 0 ? "+" : "−") + Math.abs(delta);
    let x = anchor?.x;
    let y = anchor?.y;
    if ((x === undefined || y === undefined) && pts) {
      const r = pts.getBoundingClientRect();
      const base = this.layer.getBoundingClientRect();
      x = r.left - base.left + r.width / 2;
      y = r.bottom - base.top + 10;
    }
    pop.style.left = (x ?? 0) + "px";
    pop.style.top = (y ?? 0) + 18 * (this.count % 3) + "px";
    pop.style.setProperty("--i", String(this.count % 3));
    this.count++;
    this.layer.appendChild(pop);
    if (pts) {
      pts.classList.remove("is-bump");
      void pts.offsetWidth;
      pts.classList.add("is-bump");
    }
    window.setTimeout(() => pop.remove(), prefersReducedMotion() ? 900 : 1400);
  }
}

/* ==========================================================================
   Hitmarkers
   ========================================================================== */

export type HitKind = "hit" | "headshot" | "kill";

export class HitmarkerController {
  private readonly root: HTMLElement;
  private timer = 0;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  show(kind: HitKind): void {
    const hit = this.root.querySelector<HTMLElement>("#hitmark");
    if (!hit) return;
    if (!hit.querySelector("svg")) {
      // Four diagonal ticks (an X) + a small diamond that lights up on headshots.
      hit.textContent = "";
      hit.innerHTML = svgWrap(
        "0 0 30 30",
        '<g class="qu-hm">' +
          '<line x1="5" y1="5" x2="11" y2="11"/><line x1="25" y1="5" x2="19" y2="11"/>' +
          '<line x1="5" y1="25" x2="11" y2="19"/><line x1="25" y1="25" x2="19" y2="19"/>' +
          '<polygon class="qu-hm-inner" points="15,10.5 19.5,15 15,19.5 10.5,15"/>' +
          "</g>",
        "qu-hm-svg",
      );
    }
    hit.className = "on" + (kind === "headshot" ? " head" : "") + (kind === "kill" ? " kill" : "");
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      hit.className = "";
    }, kind === "hit" ? 140 : 220);
    if (kind === "kill") {
      const hud = this.root.querySelector<HTMLElement>("#hud");
      if (hud) {
        hud.classList.remove("qu-crit-flash");
        void hud.offsetWidth;
        hud.classList.add("qu-crit-flash");
        window.setTimeout(() => hud.classList.remove("qu-crit-flash"), 240);
      }
    }
  }
}

/* ==========================================================================
   Vitals + warnings
   ========================================================================== */

export interface WeaponReadout {
  id: string;
  name: string;
  mag: number;
  reserve: number;
  magSize: number;
  upgraded: boolean;
  reloading: boolean;
}

export class WarningController {
  private readonly root: HTMLElement;
  private readonly family: () => InputFamily;
  private ammoWarn: HTMLElement;
  private hpWarn: HTMLElement;
  private vitals: HTMLElement | null;
  private ghostHp = 1;

  constructor(root: HTMLElement, family: () => InputFamily = () => "touch") {
    this.root = root;
    this.family = family;
    const hud = root.querySelector<HTMLElement>("#hud") ?? root;
    this.ammoWarn = hud.querySelector<HTMLElement>(".qu-warn-ammo") ?? el("div", "qu-warn qu-warn-ammo");
    this.hpWarn = hud.querySelector<HTMLElement>(".qu-warn-hp") ?? el("div", "qu-warn qu-warn-hp");
    this.ammoWarn.setAttribute("role", "status");
    this.hpWarn.setAttribute("role", "status");
    if (!this.ammoWarn.isConnected) hud.appendChild(this.ammoWarn);
    if (!this.hpWarn.isConnected) hud.appendChild(this.hpWarn);
    this.vitals = this.ensureVitals();
  }

  /** Wrap #hp in a vitals plate with health track + ghost bar (idempotent). */
  private ensureVitals(): HTMLElement | null {
    const hp = this.root.querySelector<HTMLElement>("#hp");
    if (!hp) return null;
    const existing = hp.closest<HTMLElement>(".qu-vitals");
    if (existing) return existing;
    const plate = el("div", "qu-vitals qu-glass qu-bracket");
    const parent = hp.parentElement;
    if (!parent) return null;
    parent.insertBefore(plate, parent.firstChild);
    const row = el("div", "qu-vitals-row", '<span class="qu-kicker">Integrity</span>');
    row.appendChild(hp);
    plate.appendChild(row);
    plate.appendChild(el("div", "qu-hp-track", "<b></b><i></i>"));
    const stam = parent.querySelector<HTMLElement>(".bar");
    if (stam) plate.appendChild(stam);
    // remove leftover legacy "INTEGRITY" label span
    for (const k of Array.from(parent.querySelectorAll(":scope > .k"))) k.remove();
    return plate;
  }

  update(health: number, maxHealth: number, weapon: WeaponReadout | null, hurt: boolean): void {
    const frac = maxHealth > 0 ? Math.max(0, Math.min(1, health / maxHealth)) : 0;
    const hurtEl = this.root.querySelector<HTMLElement>("#hurt");
    if (hurtEl) {
      hurtEl.classList.toggle("is-hit", hurt);
      hurtEl.classList.toggle("is-low", frac <= 0.5 && frac > 0.3);
      hurtEl.classList.toggle("is-critical", frac <= 0.3 && frac > 0);
    }
    if (this.vitals) {
      const fill = this.vitals.querySelector<HTMLElement>(".qu-hp-track > i");
      const ghost = this.vitals.querySelector<HTMLElement>(".qu-hp-track > b");
      if (fill) fill.style.width = (frac * 100).toFixed(1) + "%";
      this.ghostHp = frac > this.ghostHp ? frac : this.ghostHp + (frac - this.ghostHp) * 0.06;
      if (ghost) ghost.style.width = (this.ghostHp * 100).toFixed(1) + "%";
      this.vitals.classList.toggle("is-critical", frac <= 0.3);
    }
    const lowHp = frac <= 0.3 && frac > 0;
    this.hpWarn.classList.toggle("is-on", lowHp);
    if (lowHp) this.hpWarn.textContent = "Critical integrity";

    const card = this.root.querySelector<HTMLElement>(".gunbox");
    if (!weapon) {
      this.ammoWarn.classList.remove("is-on");
      return;
    }
    const empty = weapon.mag === 0 && !weapon.reloading;
    const low = !empty && weapon.magSize > 0 && weapon.mag <= Math.max(1, Math.ceil(weapon.magSize * 0.25));
    card?.classList.toggle("is-empty", empty);
    card?.classList.toggle("is-low", low || (weapon.mag === 0 && weapon.reserve === 0));
    card?.classList.toggle("is-reloading", weapon.reloading);
    const show = empty || weapon.reloading;
    this.ammoWarn.classList.toggle("is-on", show);
    this.ammoWarn.classList.toggle("is-empty", empty && weapon.reserve === 0);
    if (weapon.reloading) {
      this.ammoWarn.textContent = "Reloading";
    } else if (empty) {
      if (weapon.reserve > 0) {
        this.ammoWarn.innerHTML = "Reload " + buttonBadge("reload", this.family());
      } else {
        this.ammoWarn.innerHTML = "Out of ammo · " + buttonBadgeGroup("knife", this.family());
      }
    }
  }
}

/** Weapon card: icon + name + mag/reserve split styling. */
export function renderWeaponCard(root: HTMLElement, weapon: WeaponReadout | null): void {
  const box = root.querySelector<HTMLElement>(".gunbox");
  const gun = root.querySelector<HTMLElement>("#gun");
  const ammo = root.querySelector<HTMLElement>("#ammo");
  if (!box || !gun || !ammo) return;
  box.classList.add("qu-weapon-card");
  const key = weapon ? weapon.id + (weapon.upgraded ? "*" : "") : "none";
  if (box.dataset.quWeapon !== key) {
    box.dataset.quWeapon = key;
    box.querySelector(".qu-weapon-icon")?.remove();
    if (weapon) box.insertAdjacentHTML("afterbegin", weaponIcon(weapon.id, weapon.upgraded));
  }
  if (!weapon) {
    gun.textContent = "Unarmed";
    ammo.textContent = "—";
    return;
  }
  gun.innerHTML = escapeHtml(weapon.name) + (weapon.upgraded ? '<span class="qu-mk2">Mk-II</span>' : "");
  ammo.innerHTML =
    String(weapon.mag) + '<span class="qu-sep">/</span><span class="qu-reserve">' + weapon.reserve + "</span>";
}

/* ==========================================================================
   Contextual interaction prompt
   ========================================================================== */

/** Split "Ripper SMG  1000" -> { label: "Ripper SMG", cost: 1000 }. */
export function splitHintLabel(label: string): { label: string; cost: number | null } {
  const m = /^(.*?)\s{1,}(\d+)\s*$/.exec(label.trim());
  if (m && m[1]) return { label: m[1].trim(), cost: Number(m[2]) };
  return { label: label.trim(), cost: null };
}

export function promptCardHtml(
  hint: InteractHintLike,
  family: InputFamily,
  opts: { points?: number; ownedWallbuy?: boolean; refillCost?: number } = {},
): string {
  let { label, cost } = splitHintLabel(hint.label);
  if (hint.kind === "wallbuy" && opts.ownedWallbuy) {
    label = "Refill Ammo · " + label;
    if (opts.refillCost !== undefined) cost = opts.refillCost;
    else if (cost !== null) cost = Math.round(cost / 2);
  }
  const locked = /sealed|locked/i.test(label);
  const unaffordable = cost !== null && opts.points !== undefined && opts.points < cost;
  const cls = ["qu-prompt"];
  if (locked) cls.push("is-locked");
  if (unaffordable) cls.push("is-unaffordable");
  return (
    '<div class="' + cls.join(" ") + '" data-kind="' + escapeHtml(hint.kind) + '">' +
    '<span class="qu-prompt-kind"></span>' +
    buttonBadgeGroup("use", family) +
    '<span class="qu-prompt-label">' + escapeHtml(label) + "</span>" +
    (cost !== null ? '<span class="qu-prompt-cost">' + cost + "</span>" : "") +
    "</div>"
  );
}

export class PromptController {
  private readonly root: HTMLElement;
  private lastKey = "";

  constructor(root: HTMLElement) {
    this.root = root;
  }

  update(
    hint: InteractHintLike | null,
    family: InputFamily,
    opts: { points?: number; ownedWallbuy?: boolean; refillCost?: number } = {},
  ): void {
    const host = this.root.querySelector<HTMLElement>("#hint");
    if (!host) return;
    const key = hint ? [hint.kind, hint.label, family, opts.points, opts.ownedWallbuy, opts.refillCost].join("|") : "";
    if (key === this.lastKey) return;
    this.lastKey = key;
    host.innerHTML = hint ? promptCardHtml(hint, family, opts) : "";
    this.root.querySelector("#btn-use")?.classList.toggle("is-context", Boolean(hint));
  }
}

/* ==========================================================================
   Null Sovereign boss bar
   ========================================================================== */

export interface BossLike {
  classId: string;
  hp: number;
  maxHp: number;
  alive: boolean;
}

export class BossBar {
  private readonly phaseFractions: number[];
  private node: HTMLElement;
  private wasOn = false;
  private lastPhase = -1;
  private ghost = 1;

  /** phaseFractions: remaining-HP fractions where a phase tick is drawn. */
  constructor(root: HTMLElement, phaseFractions: number[] = [0.66, 0.33]) {
    this.phaseFractions = phaseFractions;
    const hud = root.querySelector<HTMLElement>("#hud") ?? root;
    let node = hud.querySelector<HTMLElement>(".qu-boss");
    if (!node) {
      node = el(
        "div",
        "qu-boss",
        '<div class="qu-boss-head"><span class="qu-boss-name">Null Sovereign</span><span class="qu-boss-phase"></span></div>' +
          '<div class="qu-boss-track"><div class="qu-boss-ghost"></div><div class="qu-boss-fill"></div>' +
          phaseFractions
            .map((f) => '<span class="qu-boss-tick" style="left:' + (f * 100).toFixed(2) + '%" data-at="' + f + '"></span>')
            .join("") +
          "</div>",
      );
      node.setAttribute("role", "progressbar");
      node.setAttribute("aria-label", "Null Sovereign health");
      hud.appendChild(node);
    }
    this.node = node;
  }

  update(enemies: readonly BossLike[]): void {
    const boss = enemies.find((e) => e.classId === "sovereign" && e.alive);
    if (!boss) {
      if (this.wasOn) {
        this.node.classList.add("is-defeated");
        window.setTimeout(() => this.node.classList.remove("is-on", "is-defeated", "is-intro"), 1600);
      }
      this.wasOn = false;
      return;
    }
    const frac = boss.maxHp > 0 ? Math.max(0, Math.min(1, boss.hp / boss.maxHp)) : 0;
    if (!this.wasOn) {
      this.node.classList.remove("is-defeated");
      this.node.classList.add("is-on", "is-intro");
      window.setTimeout(() => this.node.classList.remove("is-intro"), 1500);
      this.ghost = frac;
    }
    this.wasOn = true;
    const fill = this.node.querySelector<HTMLElement>(".qu-boss-fill");
    const ghost = this.node.querySelector<HTMLElement>(".qu-boss-ghost");
    if (fill) fill.style.width = (frac * 100).toFixed(2) + "%";
    this.ghost = frac > this.ghost ? frac : this.ghost + (frac - this.ghost) * 0.05;
    if (ghost) ghost.style.width = (this.ghost * 100).toFixed(2) + "%";
    this.node.setAttribute("aria-valuenow", String(Math.round(frac * 100)));

    // Phase = number of ticks already crossed.
    const phase = this.phaseFractions.filter((f) => frac <= f).length;
    if (this.lastPhase >= 0 && phase !== this.lastPhase) {
      this.node.classList.remove("is-phase-change");
      void this.node.offsetWidth;
      this.node.classList.add("is-phase-change");
    }
    this.lastPhase = phase;
    const phaseEl = this.node.querySelector<HTMLElement>(".qu-boss-phase");
    if (phaseEl) phaseEl.textContent = "Phase " + toRoman(phase + 1);
    for (const tick of Array.from(this.node.querySelectorAll<HTMLElement>(".qu-boss-tick"))) {
      tick.classList.toggle("is-passed", frac <= Number(tick.dataset.at ?? 0));
    }
  }
}

/* ==========================================================================
   Screens: Title / Pause / Game Over helpers (non-destructive)
   ========================================================================== */

/**
 * Polish existing #menu / #pause / #dead panels without rewriting their
 * markup, so every id overlay.ts binds (#btn-deploy, #btn-scan, settings
 * inputs, #records, #lore-list, .pad-live ...) keeps working, and the
 * build badge + controller diagnostics stay intact.
 */
export function polishScreens(root: HTMLElement, badge?: string): void {
  for (const sel of ["#menu", "#pause", "#dead"]) {
    root.querySelector(sel)?.classList.add("qu-screen");
  }
  if (badge) {
    for (const b of Array.from(root.querySelectorAll<HTMLElement>(".build-badge"))) b.textContent = badge;
  }
  // Make each controller panel a collapsible drawer on short landscape
  // screens, open by default on the title so diagnostics stay discoverable.
  for (const panel of Array.from(root.querySelectorAll<HTMLElement>(".controller-panel"))) {
    if (panel.closest("details.qu-drawer")) continue;
    const details = el("details", "qu-drawer");
    details.open = true;
    const summary = el("summary", "qu-drawer-summary", "Controller &amp; diagnostics");
    panel.parentElement?.insertBefore(details, panel);
    details.appendChild(summary);
    details.appendChild(panel);
  }
  const dead = root.querySelector<HTMLElement>("#dead");
  if (dead) dead.classList.add("qu-dead");
}

/** Structured Game Over stats. Writes into #dead-stats. */
export function renderGameOverStats(
  root: HTMLElement,
  stats: { round: number; score: number; kills: number; headshots: number; bestRound?: number },
): void {
  const host = root.querySelector<HTMLElement>("#dead-stats");
  if (!host) return;
  const cell = (label: string, value: string | number) =>
    '<div class="qu-stat"><b>' + escapeHtml(String(value)) + "</b><span>" + escapeHtml(label) + "</span></div>";
  host.classList.add("qu-stat-grid");
  host.innerHTML =
    cell("Round", toRoman(stats.round)) +
    cell("Score", stats.score) +
    cell("Kills", stats.kills) +
    cell("Headshots", stats.headshots) +
    (stats.bestRound !== undefined ? cell("Best round", stats.bestRound) : "");
}

/* ==========================================================================
   Facade: one object overlay.ts can own
   ========================================================================== */

export class HudFx {
  readonly root: HTMLElement;
  readonly inputs: InputFamilyTracker;
  readonly rounds: RoundTransition;
  readonly stinger: StingerBanner;
  readonly salvage: SalvagePopups;
  readonly hits: HitmarkerController;
  readonly warnings: WarningController;
  readonly prompts: PromptController;
  readonly boss: BossBar;

  constructor(root: HTMLElement, badge?: string) {
    this.root = root;
    this.inputs = new InputFamilyTracker(root);
    this.inputs.attach();
    this.rounds = new RoundTransition(root);
    this.stinger = new StingerBanner(root);
    this.salvage = new SalvagePopups(root);
    this.hits = new HitmarkerController(root);
    this.warnings = new WarningController(root, () => this.inputs.family);
    this.prompts = new PromptController(root);
    this.boss = new BossBar(root);
    upgradeTouchDeck(root);
    polishScreens(root, badge);
  }
}
