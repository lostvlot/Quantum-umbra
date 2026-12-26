export type GameAction =
  | "forward"
  | "back"
  | "left"
  | "right"
  | "jump"
  | "slide"
  | "sprint"
  | "reload"
  | "interact"
  | "fire"
  | "ads"
  | "swap"
  | "melee"
  | "grenade"
  | "crouch"
  | "pause";

export interface BindingMap {
  keyboard: Record<GameAction, string>;
  gamepad: Record<Exclude<GameAction, "forward" | "back" | "left" | "right">, number>;
}

export const DEFAULT_BINDINGS: BindingMap = {
  keyboard: {
    forward: "KeyW",
    back: "KeyS",
    left: "KeyA",
    right: "KeyD",
    jump: "Space",
    slide: "KeyC",
    sprint: "ShiftLeft",
    reload: "KeyR",
    interact: "KeyE",
    fire: "Mouse0",
    ads: "Mouse2",
    swap: "Digit1",
    melee: "KeyV",
    grenade: "KeyG",
    crouch: "ControlLeft",
    pause: "Escape",
  },
  gamepad: {
    jump: 0,
    slide: 1,
    interact: 2,
    reload: 2,
    swap: 3,
    melee: 11,
    grenade: 5,
    ads: 6,
    fire: 7,
    pause: 9,
    sprint: 10,
    crouch: 11,
  },
};

export function cloneBindings(map: BindingMap = DEFAULT_BINDINGS): BindingMap {
  return {
    keyboard: { ...map.keyboard },
    gamepad: { ...map.gamepad },
  };
}

export function findKeyboardConflict(map: BindingMap, action: GameAction, code: string): GameAction | null {
  for (const [key, value] of Object.entries(map.keyboard) as Array<[GameAction, string]>) {
    if (key !== action && value === code) return key;
  }
  return null;
}

export function findGamepadConflict(
  map: BindingMap,
  action: Exclude<GameAction, "forward" | "back" | "left" | "right">,
  button: number,
): Exclude<GameAction, "forward" | "back" | "left" | "right"> | null {
  for (const [key, value] of Object.entries(map.gamepad) as Array<
    [Exclude<GameAction, "forward" | "back" | "left" | "right">, number]
  >) {
    if (key !== action && value === button && !(action === "reload" && key === "interact") && !(action === "interact" && key === "reload")) {
      return key;
    }
  }
  return null;
}

export function assignKeyboard(map: BindingMap, action: GameAction, code: string): { ok: true } | { ok: false; conflict: GameAction } {
  const conflict = findKeyboardConflict(map, action, code);
  if (conflict) return { ok: false, conflict };
  map.keyboard[action] = code;
  return { ok: true };
}

export function assignGamepad(
  map: BindingMap,
  action: Exclude<GameAction, "forward" | "back" | "left" | "right">,
  button: number,
): { ok: true } | { ok: false; conflict: string } {
  const conflict = findGamepadConflict(map, action, button);
  if (conflict) return { ok: false, conflict };
  map.gamepad[action] = button;
  return { ok: true };
}

export function keyLabel(code: string): string {
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code === "Space") return "Space";
  if (code === "ShiftLeft" || code === "ShiftRight") return "Shift";
  if (code === "ControlLeft" || code === "ControlRight") return "Ctrl";
  if (code === "Mouse0") return "LMB";
  if (code === "Mouse2") return "RMB";
  if (code === "Escape") return "Esc";
  return code;
}

export function padLabel(button: number): string {
  const names = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "L3", "R3", "Up", "Down", "Left", "Right"];
  return names[button] ?? `B${button}`;
}
