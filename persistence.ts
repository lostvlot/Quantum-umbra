import { cloneBindings, DEFAULT_BINDINGS, type BindingMap } from "./bindings";
import { levelFromXp } from "./catalog";
import type { QualityPreset } from "./types";

export interface SaveSettings {
  sensitivity: number;
  controllerSensitivity: number;
  aimSensitivity: number;
  quality: QualityPreset;
  muted: boolean;
  musicVolume: number;
  sfxVolume: number;
  sprintToggle: boolean;
  invertLookY: boolean;
  swapSticks: boolean;
  lookAxisMode: "auto" | "23" | "25" | "34";
  stickScale: number;
  buttonScale: number;
  reducedMotion: boolean;
  bindings: BindingMap;
}

export interface SaveData {
  version: 1;
  xp: number;
  level: number;
  bestRound: number;
  bestScore: number;
  totalKills: number;
  totalHeadshots?: number;
  gamesPlayed?: number;
  bestRoundByMap?: Record<string, number>;
  challenges: Record<string, boolean>;
  lore: string[];
  settings: SaveSettings;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const SAVE_KEY = "quantum-umbra-save-v1";

export const DEFAULT_SETTINGS: SaveSettings = {
  sensitivity: 1,
  controllerSensitivity: 1,
  aimSensitivity: 0.72,
  quality: "balanced",
  muted: false,
  musicVolume: 0.55,
  sfxVolume: 0.85,
  sprintToggle: true,
  invertLookY: false,
  swapSticks: false,
  lookAxisMode: "auto",
  stickScale: 1,
  buttonScale: 1,
  reducedMotion: false,
  bindings: cloneBindings(),
};

export function defaultSave(): SaveData {
  return {
    version: 1,
    xp: 0,
    level: 1,
    bestRound: 0,
    bestScore: 0,
    totalKills: 0,
    totalHeadshots: 0,
    gamesPlayed: 0,
    bestRoundByMap: {},
    challenges: {},
    lore: [],
    settings: { ...DEFAULT_SETTINGS, bindings: cloneBindings() },
  };
}

function mergeBindings(raw: unknown): BindingMap {
  const base = cloneBindings();
  if (!raw || typeof raw !== "object") return base;
  const parsed = raw as Partial<BindingMap>;
  if (parsed.keyboard && typeof parsed.keyboard === "object") {
    for (const key of Object.keys(base.keyboard) as Array<keyof BindingMap["keyboard"]>) {
      const value = parsed.keyboard[key];
      if (typeof value === "string" && value) base.keyboard[key] = value;
    }
  }
  if (parsed.gamepad && typeof parsed.gamepad === "object") {
    for (const key of Object.keys(base.gamepad) as Array<keyof BindingMap["gamepad"]>) {
      const value = parsed.gamepad[key];
      if (typeof value === "number" && Number.isFinite(value)) base.gamepad[key] = value;
    }
  }
  return base;
}

export function loadSave(storage: StorageLike | null): SaveData {
  if (!storage) return defaultSave();
  try {
    const raw = storage.getItem(SAVE_KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    const base = defaultSave();
    const xp = typeof parsed.xp === "number" ? parsed.xp : 0;
    const settings = (parsed.settings ?? {}) as Partial<SaveSettings>;
    return {
      version: 1,
      xp,
      level: levelFromXp(xp),
      bestRound: typeof parsed.bestRound === "number" ? parsed.bestRound : 0,
      bestScore: typeof parsed.bestScore === "number" ? parsed.bestScore : 0,
      totalKills: typeof parsed.totalKills === "number" ? parsed.totalKills : 0,
      challenges: parsed.challenges && typeof parsed.challenges === "object" ? parsed.challenges : {},
      lore: Array.isArray(parsed.lore) ? parsed.lore.filter((id) => typeof id === "string") : [],
      settings: {
        sensitivity: settings.sensitivity ?? base.settings.sensitivity,
        controllerSensitivity: settings.controllerSensitivity ?? base.settings.controllerSensitivity,
        aimSensitivity: settings.aimSensitivity ?? base.settings.aimSensitivity,
        quality: settings.quality ?? base.settings.quality,
        muted: settings.muted ?? base.settings.muted,
        musicVolume: settings.musicVolume ?? base.settings.musicVolume,
        sfxVolume: settings.sfxVolume ?? base.settings.sfxVolume,
        sprintToggle: settings.sprintToggle ?? base.settings.sprintToggle,
        invertLookY: settings.invertLookY ?? base.settings.invertLookY,
        swapSticks: settings.swapSticks ?? base.settings.swapSticks,
        lookAxisMode:
          settings.lookAxisMode === "23" ||
          settings.lookAxisMode === "25" ||
          settings.lookAxisMode === "34" ||
          settings.lookAxisMode === "auto"
            ? settings.lookAxisMode
            : base.settings.lookAxisMode,
        stickScale: settings.stickScale ?? base.settings.stickScale,
        buttonScale: settings.buttonScale ?? base.settings.buttonScale,
        reducedMotion: settings.reducedMotion ?? base.settings.reducedMotion,
        bindings: mergeBindings(settings.bindings),
      },
    };
  } catch {
    return defaultSave();
  }
}

export function writeSave(storage: StorageLike | null, data: SaveData): void {
  if (!storage) return;
  try { storage.setItem(SAVE_KEY, JSON.stringify(data)); } catch {}
}

export function applyMatchResult(
  save: SaveData,
  result: { round: number; score: number; kills: number; headshots: number; repairs: number; lore: string[]; chamber: boolean },
): SaveData {
  const xp = save.xp + result.kills * 12 + result.round * 40 + result.headshots * 6;
  const challenges = { ...save.challenges };
  if (result.headshots >= 10) challenges.headhunter = true;
  if (result.repairs >= 8) challenges.boardwright = true;
  if (result.round >= 10) challenges.decade = true;
  if (result.chamber) challenges.umbra = true;
  const lore = Array.from(new Set([...save.lore, ...result.lore]));
  return {
    ...save,
    xp,
    level: levelFromXp(xp),
    bestRound: Math.max(save.bestRound, result.round),
    bestScore: Math.max(save.bestScore, result.score),
    totalKills: save.totalKills + result.kills,
    challenges,
    lore,
  };
}

export { DEFAULT_BINDINGS };
