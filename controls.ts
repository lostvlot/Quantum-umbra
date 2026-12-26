import type { PlayerCommand } from "../game/types";
import { EMPTY_COMMAND } from "../game/types";
import { cloneBindings, DEFAULT_BINDINGS, type BindingMap } from "../game/bindings";

export const STICK_DEADZONE = 0.15;
export const TRIGGER_THRESHOLD = 0.25;
export const LOOK_CURVE_EXPONENT = 1.35;
export const LOOK_YAW_RATE = 2.55;
export const LOOK_PITCH_RATE = 1.95;
export const MAX_LOOK_DT = 0.05;
export const SWAP_HOLD_MS = 80;
export const BUILD_BADGE = "v4.8.0 — Spawn Fix, Zombie Look Cleanup & Unified Umbra-9 Map PBR";
export const DIAG_AXIS_COUNT = 10;
export const DIAG_BUTTON_COUNT = 17;

export type GamepadApiStatus = "ok" | "missing" | "error";
export type LookAxisMode = "auto" | "23" | "25" | "34";

export interface GamepadButtonLike {
  pressed: boolean;
  value: number;
}

export interface GamepadLike {
  id: string;
  index: number;
  connected: boolean;
  mapping: string;
  axes: ArrayLike<number>;
  buttons: ArrayLike<GamepadButtonLike>;
  timestamp?: number;
}

export interface StickSample {
  x: number;
  y: number;
  mag: number;
}

export interface GamepadSample {
  moveX: number;
  moveZ: number;
  lookX: number;
  lookY: number;
  fire: boolean;
  ads: boolean;
  jump: boolean;
  interact: boolean;
  reload: boolean;
  swap: boolean;
  sprint: boolean;
  pause: boolean;
  melee: boolean;
  crouch: boolean;
  slide: boolean;
  grenade: boolean;
  active: boolean;
}

export interface GamepadDebugButton {
  index: number;
  pressed: boolean;
  value: number;
}

export interface GamepadDebugSnapshot {
  connected: boolean;
  name: string;
  mapping: string;
  index: number;
  axes: number[];
  buttons: GamepadDebugButton[];
  pressed: number[];
}

export interface GamepadNavLike {
  getGamepads?: () => ArrayLike<GamepadLike | null> | null;
}

export interface GamepadReadResult {
  pads: (GamepadLike | null)[];
  apiStatus: GamepadApiStatus;
  apiError: string;
  rawSlotCount: number;
  nonNullCount: number;
}

export interface GamepadEventSnapshot {
  type: "none" | "connected" | "disconnected";
  id: string;
  index: number;
  mapping: string;
  timestamp: number;
  connected: boolean;
  axesCount: number;
  buttonsCount: number;
}

export interface GamepadEnvSnapshot {
  isSecureContext: boolean;
  inIframe: boolean;
  hint: string;
}

export interface GamepadApiSnapshot {
  apiStatus: GamepadApiStatus;
  apiError: string;
  rawSlotCount: number;
  nonNullCount: number;
  isSecureContext: boolean;
  inIframe: boolean;
  lastEventText: string;
  envHint: string;
  lookAxes: string;
}

export interface GamepadPollOptions {
  dt: number;
  sensitivity: number;
  sprintToggle: boolean;
  lookEnabled: boolean;
  invertLookY: boolean;
  swapSticks: boolean;
  lookAxisMode: LookAxisMode;
  yaw: number;
  pitch: number;
  bindings?: BindingMap;
  ads?: boolean;
  aimSensitivity?: number;
}

export interface GamepadPollResult {
  yaw: number;
  pitch: number;
  sample: GamepadSample;
}

const EMPTY_STICK: StickSample = { x: 0, y: 0, mag: 0 };

export function emptyGamepadSample(): GamepadSample {
  return {
    moveX: 0,
    moveZ: 0,
    lookX: 0,
    lookY: 0,
    fire: false,
    ads: false,
    jump: false,
    interact: false,
    reload: false,
    swap: false,
    sprint: false,
    pause: false,
    melee: false,
    crouch: false,
    slide: false,
    grenade: false,
    active: false,
  };
}

export function emptyGamepadDebug(): GamepadDebugSnapshot {
  return {
    connected: false,
    name: "",
    mapping: "",
    index: -1,
    axes: [],
    buttons: [],
    pressed: [],
  };
}

export function emptyGamepadEvent(): GamepadEventSnapshot {
  return {
    type: "none",
    id: "",
    index: -1,
    mapping: "",
    timestamp: 0,
    connected: false,
    axesCount: 0,
    buttonsCount: 0,
  };
}

export function emptyGamepadRead(): GamepadReadResult {
  return { pads: [], apiStatus: "missing", apiError: "", rawSlotCount: 0, nonNullCount: 0 };
}

export function clampLookDt(dt: number): number {
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return Math.min(MAX_LOOK_DT, dt);
}

export function axisAt(axes: ArrayLike<number> | undefined, index: number): number {
  if (!axes || index < 0 || index >= axes.length) return 0;
  const value = axes[index];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function buttonAt(
  buttons: ArrayLike<GamepadButtonLike> | undefined,
  index: number,
): GamepadButtonLike | null {
  if (!buttons || index < 0 || index >= buttons.length) return null;
  return buttons[index] ?? null;
}

export function buttonValue(buttons: ArrayLike<GamepadButtonLike> | undefined, index: number): number {
  const btn = buttonAt(buttons, index);
  if (!btn) return 0;
  if (typeof btn.value === "number" && Number.isFinite(btn.value)) return btn.value;
  return btn.pressed ? 1 : 0;
}

export function isTriggerDown(
  buttons: ArrayLike<GamepadButtonLike> | undefined,
  index: number,
  threshold = TRIGGER_THRESHOLD,
): boolean {
  const btn = buttonAt(buttons, index);
  if (!btn) return false;
  return Boolean(btn.pressed) || buttonValue(buttons, index) > threshold;
}

export function isButtonDown(buttons: ArrayLike<GamepadButtonLike> | undefined, index: number): boolean {
  const btn = buttonAt(buttons, index);
  if (!btn) return false;
  return Boolean(btn.pressed) || buttonValue(buttons, index) > TRIGGER_THRESHOLD;
}

export function applyRadialDeadzone(x: number, y: number, deadzone = STICK_DEADZONE): StickSample {
  const nx = Number.isFinite(x) ? x : 0;
  const ny = Number.isFinite(y) ? y : 0;
  const mag = Math.hypot(nx, ny);
  if (!(mag > deadzone)) return { ...EMPTY_STICK };
  const clamped = Math.min(1, mag);
  const scaled = (clamped - deadzone) / (1 - deadzone);
  const eased = scaled * scaled * (3 - 2 * scaled);
  const magOut = Math.min(1, Math.max(0, eased));
  return { x: (nx / mag) * magOut, y: (ny / mag) * magOut, mag: magOut };
}

export function applyLookCurve(value: number, exponent = LOOK_CURVE_EXPONENT): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const sign = value < 0 ? -1 : 1;
  const mag = Math.min(1, Math.abs(value));
  return sign * mag ** exponent;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}

export function readGamepadsDetailed(source?: GamepadNavLike | null): GamepadReadResult {
  try {
    const nav =
      source === undefined
        ? typeof navigator === "undefined"
          ? undefined
          : (navigator as GamepadNavLike)
        : source;
    if (!nav || typeof nav.getGamepads !== "function") {
      return { pads: [], apiStatus: "missing", apiError: "navigator.getGamepads is missing", rawSlotCount: 0, nonNullCount: 0 };
    }
    const pads = nav.getGamepads();
    if (!pads) {
      return { pads: [], apiStatus: "ok", apiError: "", rawSlotCount: 0, nonNullCount: 0 };
    }
    const list = Array.from(pads);
    return {
      pads: list,
      apiStatus: "ok",
      apiError: "",
      rawSlotCount: list.length,
      nonNullCount: list.filter((pad) => Boolean(pad)).length,
    };
  } catch (err) {
    return {
      pads: [],
      apiStatus: "error",
      apiError: errorMessage(err),
      rawSlotCount: 0,
      nonNullCount: 0,
    };
  }
}

export function readGamepadsSafe(source?: GamepadNavLike | null): (GamepadLike | null)[] {
  return readGamepadsDetailed(source).pads;
}

export function snapshotGamepadEvent(
  type: "connected" | "disconnected",
  pad: GamepadLike | null | undefined,
): GamepadEventSnapshot {
  if (!pad) {
    return { ...emptyGamepadEvent(), type };
  }
  return {
    type,
    id: pad.id || "Controller",
    index: pad.index,
    mapping: pad.mapping ?? "",
    timestamp: typeof pad.timestamp === "number" ? pad.timestamp : 0,
    connected: Boolean(pad.connected),
    axesCount: pad.axes?.length ?? 0,
    buttonsCount: pad.buttons?.length ?? 0,
  };
}

export function formatLastEvent(event: GamepadEventSnapshot): string {
  if (event.type === "none") return "none";
  if (event.index < 0) return `${event.type} (no gamepad payload)`;
  const mapping = event.mapping ? event.mapping : '""';
  return `${event.type} #${event.index} ${event.id} mapping ${mapping} axes ${event.axesCount} buttons ${event.buttonsCount} connected ${event.connected ? "yes" : "no"}`;
}

export function padsWithEventFallback(
  live: ArrayLike<GamepadLike | null> | null | undefined,
  eventPad: GamepadLike | null,
): (GamepadLike | null)[] {
  const pads = live ? Array.from(live) : [];
  if (pickGamepad(pads)) return pads;
  if (eventPad && eventPad.connected !== false) {
    const next = pads.slice();
    const index = Number.isFinite(eventPad.index) && eventPad.index >= 0 ? eventPad.index : 0;
    while (next.length <= index) next.push(null);
    next[index] = eventPad;
    return next;
  }
  return pads;
}

export function detectGamepadEnvironment(
  view: {
    isSecureContext?: boolean;
    self?: unknown;
    top?: unknown;
  } | null = typeof window === "undefined" ? null : window,
): GamepadEnvSnapshot {
  const isSecureContext = Boolean(view?.isSecureContext);
  let inIframe = false;
  try {
    inIframe = Boolean(view && view.self !== view.top);
  } catch {
    inIframe = true;
  }
  let hint = "";
  if (inIframe) {
    hint = "This page is embedded. Open the link in full Safari or Chrome so the Gamepad API can see the controller.";
  } else if (!isSecureContext) {
    hint = "Gamepad API needs a secure HTTPS page. Open the published https link in Safari or Chrome.";
  }
  return { isSecureContext, inIframe, hint };
}

export function pickGamepad(pads: ArrayLike<GamepadLike | null> | null | undefined): GamepadLike | null {
  if (!pads) return null;
  let fallback: GamepadLike | null = null;
  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i];
    if (!pad || pad.connected === false) continue;
    if (pad.mapping === "standard") return pad;
    if (!fallback) fallback = pad;
  }
  return fallback;
}

export function snapshotGamepadDebug(pad: GamepadLike | null): GamepadDebugSnapshot {
  if (!pad) return emptyGamepadDebug();
  const axes: number[] = [];
  const axisCount = Math.max(pad.axes?.length ?? 0, DIAG_AXIS_COUNT);
  for (let i = 0; i < axisCount; i++) axes.push(i < (pad.axes?.length ?? 0) ? axisAt(pad.axes, i) : Number.NaN);
  const buttons: GamepadDebugButton[] = [];
  const pressed: number[] = [];
  const buttonCount = Math.max(pad.buttons?.length ?? 0, DIAG_BUTTON_COUNT);
  for (let i = 0; i < buttonCount; i++) {
    if (i >= (pad.buttons?.length ?? 0)) {
      buttons.push({ index: i, pressed: false, value: Number.NaN });
      continue;
    }
    const raw = buttonValue(pad.buttons, i);
    const down = isButtonDown(pad.buttons, i);
    const value = down && raw <= 0 ? 1 : raw;
    buttons.push({ index: i, pressed: down, value });
    if (down) pressed.push(i);
  }
  return {
    connected: pad.connected !== false,
    name: pad.id || "Controller",
    mapping: pad.mapping ?? "",
    index: pad.index,
    axes,
    buttons,
    pressed,
  };
}

export function axisLooksLikeTrigger(rest: number | undefined, current: number): boolean {
  if (typeof rest === "number" && rest < -0.55) return true;
  return current < -0.55;
}

export function triggerAmount(value: number, rest: number | undefined): number {
  if (typeof rest === "number" && rest < -0.55) return Math.max(0, Math.min(1, (value + 1) / 2));
  if (value < -0.55) return 0;
  return Math.max(0, Math.min(1, value));
}

export function resolveLookAxes(
  pad: GamepadLike,
  mode: LookAxisMode,
  rest: ArrayLike<number> | undefined = undefined,
): { x: number; y: number; label: string } {
  if (mode === "23") return { x: 2, y: 3, label: "2/3" };
  if (mode === "25") return { x: 2, y: 5, label: "2/5" };
  if (mode === "34") return { x: 3, y: 4, label: "3/4" };
  const axisCount = pad.axes?.length ?? 0;
  if (pad.mapping === "standard" && axisCount <= 4) return { x: 2, y: 3, label: "auto 2/3" };
  const rest3 = rest && rest.length > 3 ? rest[3] : undefined;
  const rest4 = rest && rest.length > 4 ? rest[4] : undefined;
  const rest2 = rest && rest.length > 2 ? rest[2] : undefined;
  const a3 = axisAt(pad.axes, 3);
  const a4 = axisAt(pad.axes, 4);
  const a2 = axisAt(pad.axes, 2);
  if (axisCount >= 6 && (axisLooksLikeTrigger(rest3, a3) || axisLooksLikeTrigger(rest4, a4))) {
    return { x: 2, y: 5, label: "auto 2/5" };
  }
  if (axisCount >= 5 && axisLooksLikeTrigger(rest2, a2) && !axisLooksLikeTrigger(rest3, a3) && !axisLooksLikeTrigger(rest4, a4)) {
    return { x: 3, y: 4, label: "auto 3/4" };
  }
  return { x: 2, y: 3, label: "auto 2/3" };
}

export function sampleGamepad(
  pad: GamepadLike,
  options: {
    invertLookY?: boolean;
    swapSticks?: boolean;
    lookAxisMode?: LookAxisMode;
    restAxes?: ArrayLike<number>;
    bindings?: BindingMap;
  } = {},
): GamepadSample {
  const look = resolveLookAxes(pad, options.lookAxisMode ?? "auto", options.restAxes);
  const leftX = axisAt(pad.axes, 0);
  const leftY = axisAt(pad.axes, 1);
  const rightX = axisAt(pad.axes, look.x);
  const rightY = axisAt(pad.axes, look.y);
  const moveStick = applyRadialDeadzone(
    options.swapSticks ? rightX : leftX,
    options.swapSticks ? rightY : leftY,
  );
  const lookStick = applyRadialDeadzone(
    options.swapSticks ? leftX : rightX,
    options.swapSticks ? leftY : rightY,
  );
  const lookY = options.invertLookY ? -lookStick.y : lookStick.y;
  const rest3 = options.restAxes && options.restAxes.length > 3 ? options.restAxes[3] : undefined;
  const rest4 = options.restAxes && options.restAxes.length > 4 ? options.restAxes[4] : undefined;
  const rest5 = options.restAxes && options.restAxes.length > 5 ? options.restAxes[5] : undefined;
  const binds = options.bindings?.gamepad ?? DEFAULT_BINDINGS.gamepad;
  const buttonFire = isTriggerDown(pad.buttons, binds.fire);
  const buttonAds = isTriggerDown(pad.buttons, binds.ads);
  const axisFire =
    !buttonAt(pad.buttons, 7) && (pad.axes?.length ?? 0) > 5
      ? triggerAmount(axisAt(pad.axes, look.y === 5 ? 3 : 5), look.y === 5 ? rest3 : rest5) > TRIGGER_THRESHOLD
      : false;
  const axisAds =
    !buttonAt(pad.buttons, 6) && (pad.axes?.length ?? 0) > 4
      ? triggerAmount(axisAt(pad.axes, look.y === 5 ? 4 : 4), rest4) > TRIGGER_THRESHOLD
      : false;
  const sample: GamepadSample = {
    moveX: moveStick.x || 0,
    moveZ: -moveStick.y || 0,
    lookX: applyLookCurve(lookStick.x) || 0,
    lookY: applyLookCurve(lookY) || 0,
    fire: buttonFire || axisFire,
    ads: buttonAds || axisAds,
    jump: isButtonDown(pad.buttons, binds.jump),
    interact: isButtonDown(pad.buttons, binds.interact),
    reload: isButtonDown(pad.buttons, binds.reload),
    swap: isButtonDown(pad.buttons, binds.swap),
    sprint: isButtonDown(pad.buttons, binds.sprint),
    pause: isButtonDown(pad.buttons, binds.pause),
    melee: isButtonDown(pad.buttons, binds.melee),
    crouch: isButtonDown(pad.buttons, binds.crouch),
    slide: isButtonDown(pad.buttons, binds.slide),
    grenade: isButtonDown(pad.buttons, binds.grenade),
    active: false,
  };
  sample.active =
    moveStick.mag > 0 ||
    lookStick.mag > 0 ||
    sample.fire ||
    sample.ads ||
    sample.jump ||
    sample.interact ||
    sample.reload ||
    sample.swap ||
    sample.sprint ||
    sample.pause ||
    sample.melee ||
    sample.crouch ||
    sample.slide ||
    sample.grenade ||
    anyDiagnosticActivity(pad);
  return sample;
}

export function anyDiagnosticActivity(pad: GamepadLike): boolean {
  const axisCount = pad.axes?.length ?? 0;
  for (let i = 0; i < axisCount; i++) {
    if (Math.abs(axisAt(pad.axes, i)) > 0.1 && axisAt(pad.axes, i) > -0.55) return true;
  }
  const buttonCount = pad.buttons?.length ?? 0;
  for (let i = 0; i < buttonCount; i++) {
    if (isButtonDown(pad.buttons, i)) return true;
  }
  return false;
}

export function menuDeployEdge(jump: boolean, pause: boolean, prevJump: boolean, prevPause: boolean): boolean {
  return (jump && !prevJump) || (pause && !prevPause);
}

export function formatGamepadLiveReadout(debug: GamepadDebugSnapshot): string {
  if (!debug.connected) return "No controller connected.";
  const axes = debug.axes.length
    ? debug.axes
        .map((v, i) => (Number.isFinite(v) ? `${i}:${v.toFixed(2)}` : `${i}:—`))
        .join("  ")
    : "none";
  const pressed = debug.pressed.length ? debug.pressed.join(", ") : "none";
  return `Axes ${axes}  ·  Buttons ${pressed}`;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function formatDiagnosticHtml(debug: GamepadDebugSnapshot, api: GamepadApiSnapshot): string {
  const apiLine =
    api.apiStatus === "error"
      ? `API error: ${escapeHtml(api.apiError || "unknown")}`
      : `API ${escapeHtml(api.apiStatus)}`;
  const slots = `Slots ${api.rawSlotCount} · live pads ${api.nonNullCount}`;
  const env = `Secure: ${api.isSecureContext ? "yes" : "no"} · Iframe: ${api.inIframe ? "yes" : "no"}`;
  const event = `Last event: ${escapeHtml(api.lastEventText || "none")}`;
  const look = `Look axes: ${escapeHtml(api.lookAxes || "auto")}`;
  if (!debug.connected) {
    return `${apiLine}<br>${slots}<br>${event}<br>${env}<br>${look}<br>No controller connected. Press Scan, then tap any GameSir button.`;
  }
  const axes = debug.axes
    .map((v, i) => {
      if (!Number.isFinite(v)) return `<span>${i}:—</span>`;
      const hot = Math.abs(v) > 0.1 ? " hot" : "";
      return `<span class="${hot.trim()}">${i}:${v.toFixed(2)}</span>`;
    })
    .join(" ");
  const buttons = debug.buttons
    .map((btn) => {
      if (!Number.isFinite(btn.value)) return `<span>${btn.index}:—</span>`;
      const hot = btn.pressed || btn.value > 0.1 ? " hot" : "";
      return `<span class="${hot.trim()}">${btn.index}:${btn.value.toFixed(2)}</span>`;
    })
    .join(" ");
  return `${apiLine}<br>${slots}<br>${event}<br>${env}<br>${look}<br>Axes ${axes}<br>Buttons ${buttons}`;
}

export class GamepadTracker {
  connected = false;
  name = "";
  mapping = "";
  debug: GamepadDebugSnapshot = emptyGamepadDebug();
  sample: GamepadSample = emptyGamepadSample();
  sprintLatched = false;
  switchSlot: 0 | 1 | 2 = 0;
  lookAxesLabel = "auto";
  restAxes: number[] = [];
  private swapHeld = false;
  private pauseHeld = false;
  private sprintHeld = false;
  private pausePulse = false;
  private switchUntil = 0;
  private nextSwapSlot: 1 | 2 = 1;
  private menuJumpHeld = false;
  private menuPauseHeld = false;
  menuDeployPulse = false;

  poll(pads: ArrayLike<GamepadLike | null> | null | undefined, options: GamepadPollOptions): GamepadPollResult {
    const pad = pickGamepad(pads);
    if (!pad) {
      this.resetDisconnected();
      return { yaw: options.yaw, pitch: options.pitch, sample: this.sample };
    }

    this.observeRest(pad);
    this.connected = true;
    this.name = pad.id || "Controller";
    this.mapping = pad.mapping ?? "";
    this.debug = snapshotGamepadDebug(pad);
    const look = resolveLookAxes(pad, options.lookAxisMode, this.restAxes);
    this.lookAxesLabel = look.label;
    this.sample = sampleGamepad(pad, {
      invertLookY: options.invertLookY,
      swapSticks: options.swapSticks,
      lookAxisMode: options.lookAxisMode,
      restAxes: this.restAxes,
      bindings: options.bindings,
    });

    if (menuDeployEdge(this.sample.jump, this.sample.pause, this.menuJumpHeld, this.menuPauseHeld)) {
      this.menuDeployPulse = true;
    }
    this.menuJumpHeld = this.sample.jump;
    this.menuPauseHeld = this.sample.pause;

    if (this.sample.swap && !this.swapHeld) {
      this.switchSlot = this.nextSwapSlot;
      this.nextSwapSlot = this.nextSwapSlot === 1 ? 2 : 1;
      this.switchUntil = nowMs() + SWAP_HOLD_MS;
    } else if (nowMs() >= this.switchUntil) {
      this.switchSlot = 0;
    }
    this.swapHeld = this.sample.swap;

    if (this.sample.pause && !this.pauseHeld) this.pausePulse = true;
    this.pauseHeld = this.sample.pause;

    if (options.sprintToggle) {
      if (this.sample.sprint && !this.sprintHeld) this.sprintLatched = !this.sprintLatched;
    } else {
      this.sprintLatched = false;
    }
    this.sprintHeld = this.sample.sprint;

    let yaw = options.yaw;
    let pitch = options.pitch;
    if (options.lookEnabled) {
      const dt = clampLookDt(options.dt);
      const base = Number.isFinite(options.sensitivity) ? options.sensitivity : 1;
      const aim = options.ads ? (options.aimSensitivity ?? 0.72) : 1;
      const sens = base * aim;
      yaw -= this.sample.lookX * LOOK_YAW_RATE * sens * dt;
      pitch -= this.sample.lookY * LOOK_PITCH_RATE * sens * dt;
      pitch = Math.max(-1.2, Math.min(1.2, pitch));
    }
    return { yaw, pitch, sample: this.sample };
  }

  consumePause(): boolean {
    if (!this.pausePulse) return false;
    this.pausePulse = false;
    return true;
  }

  consumeMenuDeploy(): boolean {
    if (!this.menuDeployPulse) return false;
    this.menuDeployPulse = false;
    return true;
  }

  sprintActive(sprintToggle: boolean): boolean {
    if (!this.connected) return false;
    return sprintToggle ? this.sprintLatched : this.sample.sprint;
  }

  resetDisconnected(): void {
    this.connected = false;
    this.name = "";
    this.mapping = "";
    this.debug = emptyGamepadDebug();
    this.sample = emptyGamepadSample();
    this.sprintLatched = false;
    this.switchSlot = 0;
    this.swapHeld = false;
    this.pauseHeld = false;
    this.sprintHeld = false;
    this.pausePulse = false;
    this.switchUntil = 0;
    this.menuJumpHeld = false;
    this.menuPauseHeld = false;
    this.lookAxesLabel = "auto";
    this.restAxes = [];
  }

  private observeRest(pad: GamepadLike): void {
    const count = pad.axes?.length ?? 0;
    if (this.restAxes.length !== count) this.restAxes = Array.from({ length: count }, (_, i) => axisAt(pad.axes, i));
    for (let i = 0; i < count; i++) {
      const current = axisAt(pad.axes, i);
      const rest = this.restAxes[i] ?? current;
      if (Math.abs(current) < Math.abs(rest)) this.restAxes[i] = current;
    }
  }
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export class Controls {
  yaw = 0;
  pitch = 0;
  sensitivity = 1;
  sprintToggle = false;
  invertLookY = false;
  swapSticks = false;
  lookAxisMode: LookAxisMode = "auto";
  controllerSensitivity = 1;
  aimSensitivity = 0.72;
  ads = false;
  bindings: BindingMap = cloneBindings();
  stickScale = 1;
  buttonScale = 1;
  private keys = new Set<string>();
  private fire = false;
  private adsHeld = false;
  private reload = false;
  private jump = false;
  private interact = false;
  private melee = false;
  private slide = false;
  private sprintHeld = false;
  private switchSlot: 0 | 1 | 2 = 0;
  private lookId: number | null = null;
  private stickId: number | null = null;
  private stickX = 0;
  private stickZ = 0;
  private lastLookX = 0;
  private lastLookY = 0;
  private pointerLocked = false;
  private touchSprint = false;
  private touchOverride = false;
  private readonly pads = new GamepadTracker();
  private lastRead: GamepadReadResult = emptyGamepadRead();
  private lastEvent: GamepadEventSnapshot = emptyGamepadEvent();
  private eventPad: GamepadLike | null = null;
  enabled = false;
  readonly mobile: boolean;

  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.mobile = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    canvas.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("mousemove", this.onMouseMove);
    document.addEventListener("pointerlockchange", () => {
      this.pointerLocked = document.pointerLockElement === canvas;
    });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("wheel", this.onWheel, { passive: true });
    canvas.addEventListener("pointerdown", this.onTouchActivity);
    window.addEventListener("gamepadconnected", this.onPadConnect);
    window.addEventListener("gamepaddisconnected", this.onPadDisconnect);
  }

  bindTouch(root: HTMLElement): void {
    root.addEventListener("pointerdown", this.onTouchActivity, true);
    const stick = root.querySelector<HTMLElement>("#stick");
    const knob = root.querySelector<HTMLElement>("#knob");
    const look = root.querySelector<HTMLElement>("#look");
    if (!stick || !knob || !look) return;
    stick.addEventListener("pointerdown", (e) => {
      this.stickId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      this.updateStick(e, stick, knob);
    });
    stick.addEventListener("pointermove", (e) => {
      if (this.stickId === e.pointerId) this.updateStick(e, stick, knob);
    });
    const endStick = (e: PointerEvent) => {
      if (this.stickId !== e.pointerId) return;
      this.stickId = null;
      this.stickX = 0;
      this.stickZ = 0;
      knob.style.transform = "translate(-50%, -50%)";
      if (!this.sprintToggle) this.touchSprint = false;
    };
    stick.addEventListener("pointerup", endStick);
    stick.addEventListener("pointercancel", endStick);

    look.addEventListener("pointerdown", (e) => {
      this.lookId = e.pointerId;
      look.setPointerCapture(e.pointerId);
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
    });
    look.addEventListener("pointermove", (e) => {
      if (this.lookId !== e.pointerId) return;
      const dx = e.clientX - this.lastLookX;
      const dy = e.clientY - this.lastLookY;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
      this.applyLook(dx, dy);
    });
    const endLook = (e: PointerEvent) => {
      if (this.lookId === e.pointerId) this.lookId = null;
    };
    look.addEventListener("pointerup", endLook);
    look.addEventListener("pointercancel", endLook);

    const hold = (id: string, set: (v: boolean) => void) => {
      const el = root.querySelector<HTMLElement>(id);
      if (!el) return;
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        set(true);
      });
      el.addEventListener("pointerup", () => set(false));
      el.addEventListener("pointercancel", () => set(false));
      el.addEventListener("pointerleave", () => set(false));
    };
    hold("#btn-fire", (v) => {
      this.fire = v;
    });
    hold("#btn-ads", (v) => {
      this.adsHeld = v;
    });
    hold("#btn-jump", (v) => {
      this.jump = v;
    });
    hold("#btn-reload", (v) => {
      this.reload = v;
    });
    hold("#btn-use", (v) => {
      this.interact = v;
    });
    hold("#btn-knife", (v) => {
      this.melee = v;
    });
    hold("#btn-slide", (v) => {
      this.slide = v;
    });
    const sprintBtn = root.querySelector<HTMLElement>("#btn-sprint");
    sprintBtn?.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (this.sprintToggle) this.touchSprint = !this.touchSprint;
      else this.touchSprint = true;
    });
    sprintBtn?.addEventListener("pointerup", () => {
      if (!this.sprintToggle) this.touchSprint = false;
    });
    root.querySelector("#btn-swap")?.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.switchSlot = this.switchSlot === 1 ? 2 : 1;
      window.setTimeout(() => {
        this.switchSlot = 0;
      }, SWAP_HOLD_MS);
    });
  }

  poll(dt: number): void {
    try {
      this.lastRead = readGamepadsDetailed();
      const pads = padsWithEventFallback(this.lastRead.pads, this.eventPad);
      const result = this.pads.poll(pads, {
        dt,
        sensitivity: this.sensitivity * this.controllerSensitivity,
        sprintToggle: this.sprintToggle,
        lookEnabled: this.enabled,
        invertLookY: this.invertLookY,
        swapSticks: this.swapSticks,
        lookAxisMode: this.lookAxisMode,
        yaw: this.yaw,
        pitch: this.pitch,
        bindings: this.bindings,
        ads: this.adsHeld || this.keys.has(this.bindings.keyboard.ads) || this.pads.sample.ads,
        aimSensitivity: this.aimSensitivity * this.controllerSensitivity,
      });
      this.ads = this.adsHeld || this.keys.has(this.bindings.keyboard.ads) || this.pads.sample.ads;
      this.yaw = result.yaw;
      this.pitch = result.pitch;
      if (this.pads.sample.active) this.touchOverride = false;
      if (!this.pads.connected) this.touchOverride = false;
    } catch (err) {
      this.lastRead = {
        pads: [],
        apiStatus: "error",
        apiError: errorMessage(err),
        rawSlotCount: 0,
        nonNullCount: 0,
      };
    }
  }

  scanGamepads(): GamepadApiSnapshot {
    this.poll(0);
    return this.apiSnapshot();
  }

  hasGamepad(): boolean {
    return this.pads.connected;
  }

  gamepadName(): string {
    return this.pads.name;
  }

  gamepadMapping(): string {
    return this.pads.mapping;
  }

  gamepadDebug(): GamepadDebugSnapshot {
    return this.pads.debug;
  }

  apiSnapshot(): GamepadApiSnapshot {
    const env = detectGamepadEnvironment();
    let hint = env.hint;
    if (this.lastRead.apiStatus === "missing") {
      hint = "Gamepad API is missing in this browser. Open the link in full Safari or Chrome, not an in-app browser.";
    } else if (this.lastRead.apiStatus === "error") {
      hint = `Gamepad API error: ${this.lastRead.apiError}. Open the link in full Safari or Chrome if this is an in-app browser.`;
    } else if (!this.pads.connected) {
      hint = hint || "Press Scan / Wake Controller, then tap any button on the GameSir. iOS often hides a pad until the first press.";
    }
    return {
      apiStatus: this.lastRead.apiStatus,
      apiError: this.lastRead.apiError,
      rawSlotCount: this.lastRead.rawSlotCount,
      nonNullCount: this.lastRead.nonNullCount,
      isSecureContext: env.isSecureContext,
      inIframe: env.inIframe,
      lastEventText: formatLastEvent(this.lastEvent),
      envHint: hint,
      lookAxes: this.pads.lookAxesLabel,
    };
  }

  touchControlsTucked(): boolean {
    return this.mobile && this.pads.connected && !this.touchOverride;
  }

  noteTouchActivity(): void {
    if (this.pads.connected) this.touchOverride = true;
  }

  consumeMenuDeploy(): boolean {
    return this.pads.consumeMenuDeploy();
  }

  requestLock(): void {
    if (!this.mobile) {
      const lock = this.canvas.requestPointerLock?.();
      if (lock && typeof (lock as Promise<void>).catch === "function") {
        void (lock as Promise<void>).catch(() => undefined);
      }
    }
  }

  command(): PlayerCommand {
    if (!this.enabled) return { ...EMPTY_COMMAND, yaw: this.yaw, pitch: this.pitch };
    const keys = this.bindings.keyboard;
    const keyX = (this.keys.has(keys.right) ? 1 : 0) - (this.keys.has(keys.left) ? 1 : 0);
    const keyZ = (this.keys.has(keys.forward) ? 1 : 0) - (this.keys.has(keys.back) ? 1 : 0);
    const pad = this.pads.sample;
    return {
      moveX: Math.max(-1, Math.min(1, keyX + this.stickX + pad.moveX)),
      moveZ: Math.max(-1, Math.min(1, keyZ + this.stickZ + pad.moveZ)),
      yaw: this.yaw,
      pitch: this.pitch,
      fire: this.fire || this.keys.has(keys.fire) || pad.fire,
      ads: this.adsHeld || this.keys.has(keys.ads) || pad.ads,
      reload: this.reload || this.keys.has(keys.reload) || pad.reload,
      jump: this.jump || this.keys.has(keys.jump) || pad.jump,
      interact: this.interact || this.keys.has(keys.interact) || this.keys.has("KeyF") || pad.interact,
      melee: this.melee || this.keys.has(keys.melee) || pad.melee,
      crouch: this.keys.has(keys.crouch) || pad.crouch,
      slide: this.slide || this.keys.has(keys.slide) || pad.slide,
      grenade: this.keys.has(keys.grenade) || pad.grenade,
      holdUse: this.interact || this.keys.has(keys.interact) || this.keys.has("KeyF") || pad.interact,
      sprint:
        this.sprintHeld ||
        this.touchSprint ||
        this.keys.has(keys.sprint) ||
        this.keys.has("ShiftRight") ||
        this.pads.sprintActive(this.sprintToggle),
      switchSlot:
        this.switchSlot ||
        this.pads.switchSlot ||
        (this.keys.has(keys.swap) ? 1 : this.keys.has("Digit2") ? 2 : 0),
    };
  }

  consumePause(): boolean {
    if (this.keys.has(this.bindings.keyboard.pause)) {
      this.keys.delete(this.bindings.keyboard.pause);
      return true;
    }
    return this.pads.consumePause();
  }

  private updateStick(e: PointerEvent, stick: HTMLElement, knob: HTMLElement): void {
    const rect = stick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = (e.clientX - cx) / (rect.width * 0.42);
    let dy = (e.clientY - cy) / (rect.height * 0.42);
    const sample = applyRadialDeadzone(dx, dy, 0.12);
    this.stickX = sample.x;
    this.stickZ = -sample.y;
    knob.style.transform = `translate(calc(-50% + ${sample.x * 28}px), calc(-50% + ${sample.y * 28}px))`;
    if (sample.mag > 0.94) this.touchSprint = true;
  }

  private applyLook(dx: number, dy: number): void {
    const aim = this.ads ? this.aimSensitivity : 1;
    const sens = 0.0022 * this.sensitivity * aim;
    const lookY = this.invertLookY ? -dy : dy;
    this.yaw -= dx * sens;
    this.pitch -= lookY * sens;
    this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch));
  }

  applyTouchScale(): void {
    document.documentElement.style.setProperty("--stick-scale", String(this.stickScale));
    document.documentElement.style.setProperty("--btn-scale", String(this.buttonScale));
  }

  private onKeyDown = (e: KeyboardEvent) => {
    this.keys.add(e.code);
    const keys = this.bindings.keyboard;
    if ([keys.jump, keys.forward, keys.left, keys.back, keys.right, keys.slide].includes(e.code)) e.preventDefault();
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent) => {
    if (!this.enabled || this.mobile) return;
    if (!this.pointerLocked) this.requestLock();
    if (e.button === 0) this.keys.add("Mouse0");
    if (e.button === 2) this.keys.add("Mouse2");
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.keys.delete("Mouse0");
    if (e.button === 2) this.keys.delete("Mouse2");
  };

  private onMouseMove = (e: MouseEvent) => {
    if (!this.enabled || this.mobile) return;
    if (this.pointerLocked) this.applyLook(e.movementX, e.movementY);
  };

  private onWheel = (e: WheelEvent) => {
    if (!this.enabled) return;
    this.switchSlot = e.deltaY > 0 ? 2 : 1;
    window.setTimeout(() => {
      this.switchSlot = 0;
    }, SWAP_HOLD_MS);
  };

  private onTouchActivity = (e: Event) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest?.("#btn-deploy, #btn-scan, #btn-scan-pause, .controller-panel, #menu, #pause")) return;
    this.noteTouchActivity();
  };

  private onPadConnect = (e: Event) => {
    const pad = (e as GamepadEvent).gamepad as GamepadLike | undefined;
    this.lastEvent = snapshotGamepadEvent("connected", pad ?? null);
    this.eventPad = pad ?? null;
    this.touchOverride = false;
    this.poll(0);
  };

  private onPadDisconnect = (e: Event) => {
    const pad = (e as GamepadEvent).gamepad as GamepadLike | undefined;
    this.lastEvent = snapshotGamepadEvent("disconnected", pad ?? null);
    this.eventPad = null;
    this.pads.resetDisconnected();
    this.touchOverride = false;
  };
}
