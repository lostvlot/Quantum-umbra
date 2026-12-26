// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — The Forge (3-Tier Weapon Upgrade System)
 *
 * 100% original IP Pack-a-Punch-equivalent upgrade machine built directly on top of
 * Agent 19's canonical survival tuning curves (../19-survival-tuning-research/tuningCurves.ts).
 *
 * Pure, deterministic TypeScript — zero DOM, zero Three.js.
 * Supports all 6 canonical weapons, all 6 maps, 3 upgrade tiers, 4 elemental ammo mods,
 * and a softlock-proof intake -> forging -> ready_pickup state machine.
 */

import {
  MAX_UPGRADE_TIER,
  ammoRefillCost,
  upgradeCostFrom,
  upgradeTierStats,
  type UpgradeTierStats,
  type WeaponTier,
} from "./tuningCurves";

export { MAX_UPGRADE_TIER, upgradeCostFrom, upgradeTierStats };
export type { UpgradeTierStats, WeaponTier };

// ---------------------------------------------------------------------------
// Timings & Constants
// ---------------------------------------------------------------------------

export const FORGE_TIMINGS = {
  /** Weapon swallowed into bevelled intake rollers. */
  acceptingSec: 0.35,
  /** Hammering / plasma arc cycle while twin induction coils spin up. */
  forgingSec: 2.4,
  /** Floating spinning upgraded weapon pickup window. */
  readyPickupSec: 8.0,
  /** Remaining pickup time threshold that triggers urgent visual/audio warning. */
  pickupWarningSec: 2.5,
} as const;

export type ForgeTier = 0 | 1 | 2 | 3;

export interface ForgeTierMeta {
  readonly tier: ForgeTier;
  readonly label: string;
  readonly camoName: string;
  readonly accentColor: number;
  readonly secondaryColor: number;
  readonly ammoModUnlocked: boolean;
  readonly ammoModMaxed: boolean;
  readonly overdriveTracer: boolean;
}

export const FORGE_TIER_META: Readonly<Record<ForgeTier, ForgeTierMeta>> = {
  0: {
    tier: 0,
    label: "Stock",
    camoName: "Parkerized Issue",
    accentColor: 0x7c8a96,
    secondaryColor: 0x3b444d,
    ammoModUnlocked: false,
    ammoModMaxed: false,
    overdriveTracer: false,
  },
  1: {
    tier: 1,
    label: "Tier I — Forged",
    camoName: "Molten Amber-Cobalt",
    accentColor: 0xffa024,
    secondaryColor: 0x1c4a80,
    ammoModUnlocked: false,
    ammoModMaxed: false,
    overdriveTracer: false,
  },
  2: {
    tier: 2,
    label: "Tier II — Overclocked",
    camoName: "Crimson-Gold Arc",
    accentColor: 0xff2e54,
    secondaryColor: 0xffcf48,
    ammoModUnlocked: true,
    ammoModMaxed: false,
    overdriveTracer: false,
  },
  3: {
    tier: 3,
    label: "Tier III — Ascendant",
    camoName: "Void Violet-Cyan Nebula",
    accentColor: 0x9e4dff,
    secondaryColor: 0x24f0ff,
    ammoModUnlocked: true,
    ammoModMaxed: true,
    overdriveTracer: true,
  },
};

export function clampForgeTier(tier: number): ForgeTier {
  if (!Number.isFinite(tier) || tier <= 0) return 0;
  if (tier >= 3) return 3;
  return Math.floor(tier) as ForgeTier;
}

// ---------------------------------------------------------------------------
// Weapon Catalog (6 Canonical Weapons + Original Upgraded Names)
// ---------------------------------------------------------------------------

export type ForgeWeaponId =
  | "kestrel"
  | "ripper"
  | "breachmaw"
  | "vesper"
  | "longwake"
  | "resonator";

export const FORGE_WEAPON_IDS: readonly ForgeWeaponId[] = [
  "kestrel",
  "ripper",
  "breachmaw",
  "vesper",
  "longwake",
  "resonator",
] as const;

export interface ForgeWeaponSpec {
  readonly id: ForgeWeaponId;
  readonly baseName: string;
  readonly tierClass: WeaponTier;
  readonly baseDamage: number;
  readonly baseMagSize: number;
  readonly baseReserve: number;
  readonly baseReloadSec: number;
  /** Original upgraded names for Tiers 0, 1, 2, 3. */
  readonly tierNames: readonly [string, string, string, string];
  /** Default elemental mod suggested when reaching Tier 2 if player has not chosen one. */
  readonly signatureAmmoMod: AmmoModId;
}

export const FORGE_WEAPONS: Readonly<Record<ForgeWeaponId, ForgeWeaponSpec>> = {
  kestrel: {
    id: "kestrel",
    baseName: "Kestrel-9",
    tierClass: "sidearm",
    baseDamage: 28,
    baseMagSize: 12,
    baseReserve: 84,
    baseReloadSec: 1.45,
    tierNames: ["Kestrel-9", "Aegis MK-II", "Seraph-IX", "Event Horizon"],
    signatureAmmoMod: "arc-chain",
  },
  ripper: {
    id: "ripper",
    baseName: "Ripper SMG",
    tierClass: "smg",
    baseDamage: 24,
    baseMagSize: 32,
    baseReserve: 192,
    baseReloadSec: 1.85,
    tierNames: ["Ripper SMG", "Shredder-V", "Tempest Coil", "Maelstrom Zero"],
    signatureAmmoMod: "arc-chain",
  },
  breachmaw: {
    id: "breachmaw",
    baseName: "Breachmaw",
    tierClass: "shotgun",
    baseDamage: 112,
    baseMagSize: 8,
    baseReserve: 48,
    baseReloadSec: 2.35,
    tierNames: ["Breachmaw", "Cindermaw", "Hellbore-12", "Supernova Trench"],
    signatureAmmoMod: "pyre-burn",
  },
  vesper: {
    id: "vesper",
    baseName: "Vesper Carbine",
    tierClass: "rifle",
    baseDamage: 38,
    baseMagSize: 30,
    baseReserve: 180,
    baseReloadSec: 2.05,
    tierNames: ["Vesper Carbine", "Nocturne-47", "Eclipse Vanguard", "Oblivion Sovereign"],
    signatureAmmoMod: "cryo-lock",
  },
  longwake: {
    id: "longwake",
    baseName: "Longwake Rail",
    tierClass: "precision",
    baseDamage: 145,
    baseMagSize: 6,
    baseReserve: 42,
    baseReloadSec: 2.5,
    tierNames: ["Longwake Rail", "Starlance-IV", "Quasar Needle", "Singularity Pike"],
    signatureAmmoMod: "cryo-lock",
  },
  resonator: {
    id: "resonator",
    baseName: "Umbra Resonator",
    tierClass: "wonder",
    baseDamage: 185,
    baseMagSize: 10,
    baseReserve: 60,
    baseReloadSec: 2.6,
    tierNames: ["Umbra Resonator", "Harmonic Rift", "Phase Cataclysm", "Infinite Choir"],
    signatureAmmoMod: "void-rift",
  },
};

export interface UpgradedWeaponStats {
  readonly weaponId: ForgeWeaponId;
  readonly tier: ForgeTier;
  readonly displayName: string;
  readonly camoName: string;
  readonly damage: number;
  readonly magSize: number;
  readonly reserveMax: number;
  readonly reloadSec: number;
  readonly ammoRefillPrice: number;
  readonly nextUpgradeCost: number;
  readonly ammoModUnlocked: boolean;
  readonly ammoModMaxed: boolean;
  readonly overdriveTracer: boolean;
  readonly accentColor: number;
  readonly curve: UpgradeTierStats;
}

/**
 * Computes exact weapon statistics for any weapon + Forge tier using tuningCurves.ts.
 */
export function computeUpgradedWeaponStats(
  weaponId: ForgeWeaponId,
  tierInput: number,
): UpgradedWeaponStats {
  const spec = FORGE_WEAPONS[weaponId];
  const tier = clampForgeTier(tierInput);
  const curve = upgradeTierStats(tier);
  const meta = FORGE_TIER_META[tier];

  return {
    weaponId,
    tier,
    displayName: spec.tierNames[tier],
    camoName: meta.camoName,
    damage: Math.round(spec.baseDamage * curve.damageMul),
    magSize: Math.max(1, Math.round(spec.baseMagSize * curve.magMul)),
    reserveMax: Math.max(1, Math.round(spec.baseReserve * curve.reserveMul)),
    reloadSec: Number((spec.baseReloadSec * curve.reloadMul).toFixed(3)),
    ammoRefillPrice: ammoRefillCost(spec.tierClass, tier > 0),
    nextUpgradeCost: upgradeCostFrom(tier),
    ammoModUnlocked: meta.ammoModUnlocked,
    ammoModMaxed: meta.ammoModMaxed,
    overdriveTracer: meta.overdriveTracer,
    accentColor: meta.accentColor,
    curve,
  };
}

// ---------------------------------------------------------------------------
// Elemental Ammo Mods (100% Original IP)
// ---------------------------------------------------------------------------

export type AmmoModId = "cryo-lock" | "arc-chain" | "pyre-burn" | "void-rift";

export const AMMO_MOD_IDS: readonly AmmoModId[] = [
  "cryo-lock",
  "arc-chain",
  "pyre-burn",
  "void-rift",
] as const;

export interface AmmoModSpec {
  readonly id: AmmoModId;
  readonly name: string;
  readonly description: string;
  readonly color: number;
  readonly tier2CooldownSec: number;
  readonly tier3CooldownSec: number;
  readonly tier2ProcChance: number;
  readonly tier3ProcChance: number;
  readonly radiusMeters: number;
  readonly durationSec: number;
  readonly bonusDamageMul: number;
  readonly maxChainTargetsTier2: number;
  readonly maxChainTargetsTier3: number;
}

export const AMMO_MODS: Readonly<Record<AmmoModId, AmmoModSpec>> = {
  "cryo-lock": {
    id: "cryo-lock",
    name: "Cryo-Lock",
    description: "Flash-freezes Hollowed to 45% speed and applies +25% brittle crit vulnerability.",
    color: 0x5ce8ff,
    tier2CooldownSec: 14,
    tier3CooldownSec: 10,
    tier2ProcChance: 0.22,
    tier3ProcChance: 0.34,
    radiusMeters: 2.8,
    durationSec: 3.5,
    bonusDamageMul: 0.25,
    maxChainTargetsTier2: 2,
    maxChainTargetsTier3: 4,
  },
  "arc-chain": {
    id: "arc-chain",
    name: "Arc-Chain",
    description: "Discharges high-voltage arcs that stun and leap between nearby Hollowed.",
    color: 0x4da6ff,
    tier2CooldownSec: 12,
    tier3CooldownSec: 8.5,
    tier2ProcChance: 0.2,
    tier3ProcChance: 0.32,
    radiusMeters: 4.5,
    durationSec: 1.2,
    bonusDamageMul: 0.65,
    maxChainTargetsTier2: 3,
    maxChainTargetsTier3: 5,
  },
  "pyre-burn": {
    id: "pyre-burn",
    name: "Pyre-Burn",
    description: "Ignites targets with plasma thermite that detonates in a fiery burst on death.",
    color: 0xff6a24,
    tier2CooldownSec: 10,
    tier3CooldownSec: 7,
    tier2ProcChance: 0.25,
    tier3ProcChance: 0.38,
    radiusMeters: 2.5,
    durationSec: 4.0,
    bonusDamageMul: 0.35,
    maxChainTargetsTier2: 2,
    maxChainTargetsTier3: 4,
  },
  "void-rift": {
    id: "void-rift",
    name: "Void-Rift",
    description: "Tears open a micro-singularity that pulls Hollowed inward before collapsing.",
    color: 0xb452ff,
    tier2CooldownSec: 18,
    tier3CooldownSec: 13,
    tier2ProcChance: 0.18,
    tier3ProcChance: 0.28,
    radiusMeters: 3.8,
    durationSec: 2.2,
    bonusDamageMul: 1.4,
    maxChainTargetsTier2: 4,
    maxChainTargetsTier3: 6,
  },
};

export interface AmmoModRuntime {
  lastProcAt: Partial<Record<AmmoModId, number>>;
}

export function createAmmoModRuntime(): AmmoModRuntime {
  return { lastProcAt: {} };
}

export interface AmmoModProcEvent {
  readonly modId: AmmoModId;
  readonly name: string;
  readonly tier: 2 | 3;
  readonly color: number;
  readonly radiusMeters: number;
  readonly durationSec: number;
  readonly bonusDamage: number;
  readonly maxTargets: number;
  readonly cooldownSec: number;
  readonly triggeredAt: number;
}

/**
 * Deterministic elemental ammo mod proc evaluator.
 * Requires Forge Tier >= 2. Callers supply nowSec and a rngRoll in [0, 1).
 */
export function tryProcAmmoMod(
  runtime: AmmoModRuntime,
  modId: AmmoModId | null | undefined,
  tierInput: number,
  weaponDamage: number,
  nowSec: number,
  rngRoll: number,
): AmmoModProcEvent | null {
  if (!modId) return null;
  const tier = clampForgeTier(tierInput);
  if (tier < 2) return null;
  if (!Number.isFinite(nowSec) || !Number.isFinite(rngRoll)) return null;

  const spec = AMMO_MODS[modId];
  const isMaxed = tier === 3;
  const cooldownSec = isMaxed ? spec.tier3CooldownSec : spec.tier2CooldownSec;
  const procChance = isMaxed ? spec.tier3ProcChance : spec.tier2ProcChance;
  const prev = runtime.lastProcAt[modId];

  if (prev !== undefined && nowSec - prev < cooldownSec) {
    return null;
  }

  const roll = Math.max(0, Math.min(0.999999, rngRoll));
  if (roll >= procChance) {
    return null;
  }

  runtime.lastProcAt[modId] = nowSec;
  const safeDamage = Number.isFinite(weaponDamage) && weaponDamage > 0 ? weaponDamage : 1;

  return {
    modId,
    name: spec.name,
    tier: isMaxed ? 3 : 2,
    color: spec.color,
    radiusMeters: spec.radiusMeters,
    durationSec: spec.durationSec,
    bonusDamage: Math.round(safeDamage * spec.bonusDamageMul * (isMaxed ? 1.25 : 1)),
    maxTargets: isMaxed ? spec.maxChainTargetsTier3 : spec.maxChainTargetsTier2,
    cooldownSec,
    triggeredAt: nowSec,
  };
}

export function ammoModCooldownRemaining(
  runtime: AmmoModRuntime,
  modId: AmmoModId,
  tierInput: number,
  nowSec: number,
): number {
  const tier = clampForgeTier(tierInput);
  if (tier < 2 || !Number.isFinite(nowSec)) return 0;
  const prev = runtime.lastProcAt[modId];
  if (prev === undefined) return 0;
  const spec = AMMO_MODS[modId];
  const cd = tier === 3 ? spec.tier3CooldownSec : spec.tier2CooldownSec;
  return Math.max(0, cd - (nowSec - prev));
}

// ---------------------------------------------------------------------------
// 6-Map Forge Station Placement Table (Matches mapRegistry.ts Canonical Coords)
// ---------------------------------------------------------------------------

export type ForgeMapId =
  | "umbra-9"
  | "keno-der-toten"
  | "voron-cosmodrome"
  | "ironwake-ward"
  | "blackmoor-rock"
  | "mirelight-outpost";

export type ForgeUnlockRule =
  | "power"
  | "power_and_teleporter"
  | "power_and_lockdown";

export interface ForgeStationPlacement {
  readonly mapId: ForgeMapId;
  readonly mapName: string;
  readonly roomId: string;
  readonly roomName: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Facing angle in radians (+Z is 0, -Z is Math.PI, +X is Math.PI/2). */
  readonly yaw: number;
  readonly unlockRule: ForgeUnlockRule;
  readonly unlockHint: string;
  readonly beaconColor: number;
  readonly interactRadius: number;
}

export const FORGE_STATIONS: Readonly<Record<ForgeMapId, ForgeStationPlacement>> = {
  "umbra-9": {
    mapId: "umbra-9",
    mapName: "Umbra-9",
    roomId: "lab",
    roomName: "Military Lab",
    x: 20.4,
    y: 0,
    z: 28.4,
    yaw: Math.PI,
    unlockRule: "power",
    unlockHint: "Restore Facility Power in Generator Substation",
    beaconColor: 0x38e8ff,
    interactRadius: 2.35,
  },
  "keno-der-toten": {
    mapId: "keno-der-toten",
    mapName: "Keno Der Toten",
    roomId: "booth",
    roomName: "Projection Booth",
    x: 0.0,
    y: 0,
    z: -15.5,
    yaw: 0,
    unlockRule: "power_and_teleporter",
    unlockHint: "Restore Stage Power & Link Film-Reel Teleporter",
    beaconColor: 0xffb444,
    interactRadius: 2.35,
  },
  "voron-cosmodrome": {
    mapId: "voron-cosmodrome",
    mapName: "Voron Cosmodrome",
    roomId: "control",
    roomName: "Launch Control Deck",
    x: 0.0,
    y: 0,
    z: 43.5,
    yaw: Math.PI,
    unlockRule: "power_and_teleporter",
    unlockHint: "Ignite Cosmodrome Reactor & Link Orbital Lander Pad",
    beaconColor: 0x64d8ff,
    interactRadius: 2.35,
  },
  "ironwake-ward": {
    mapId: "ironwake-ward",
    mapName: "Ironwake Ward",
    roomId: "chapel",
    roomName: "Asylum Chapel",
    x: 0.0,
    y: 0,
    z: 31.0,
    yaw: Math.PI,
    unlockRule: "power",
    unlockHint: "Engage Bell-Tower Dynamo to Energize Chapel Forge",
    beaconColor: 0xd888ff,
    interactRadius: 2.35,
  },
  "blackmoor-rock": {
    mapId: "blackmoor-rock",
    mapName: "Blackmoor Rock",
    roomId: "docks",
    roomName: "Tidal Dock Causeway",
    x: -6.0,
    y: 0,
    z: 34.5,
    yaw: Math.PI / 2,
    unlockRule: "power_and_lockdown",
    unlockHint: "Ignite Lighthouse Beacon & Clear Dockyard Lockdown",
    beaconColor: 0x4ce0b3,
    interactRadius: 2.35,
  },
  "mirelight-outpost": {
    mapId: "mirelight-outpost",
    mapName: "Mirelight Outpost",
    roomId: "biodome",
    roomName: "Overgrown Bio-Dome",
    x: 0.0,
    y: 0,
    z: 31.5,
    yaw: Math.PI,
    unlockRule: "power_and_teleporter",
    unlockHint: "Prime Hydro-Turbine Pump & Activate Canopy Zipline Gate",
    beaconColor: 0x76ff9a,
    interactRadius: 2.35,
  },
};

export interface ForgeWorldFlags {
  readonly powerOn: boolean;
  readonly teleporterLinked?: boolean;
  readonly lockdownCleared?: boolean;
}

export function isForgeUnlocked(
  station: ForgeStationPlacement,
  flags: ForgeWorldFlags,
): boolean {
  if (!flags.powerOn) return false;
  switch (station.unlockRule) {
    case "power":
      return true;
    case "power_and_teleporter":
      return Boolean(flags.teleporterLinked);
    case "power_and_lockdown":
      return Boolean(flags.lockdownCleared);
  }
}

// ---------------------------------------------------------------------------
// Forge State Machine
// ---------------------------------------------------------------------------

export type ForgeMachineState = "idle" | "accepting" | "forging" | "ready_pickup";

/**
 * Policy when the 8s ready_pickup window expires:
 *  - "auto_stow" (default): safely returns the upgraded weapon to player inventory
 *    (prevents mobile/co-op softlocks and lost guns).
 *  - "return_unupgraded": safely returns the original weapon untouched (never deletes).
 */
export type ForgeExpirePolicy = "auto_stow" | "return_unupgraded";

export interface ForgeInsertRequest {
  readonly playerId: string;
  readonly weaponId: ForgeWeaponId;
  readonly currentTier: number;
  readonly playerPoints: number;
  readonly worldFlags: ForgeWorldFlags;
  /** Optional elemental mod chosen when upgrading to Tier 2 or 3. */
  readonly requestedAmmoMod?: AmmoModId;
  readonly currentAmmoMod?: AmmoModId | null;
}

export interface ForgedWeaponResult {
  readonly playerId: string;
  readonly weaponId: ForgeWeaponId;
  readonly previousTier: ForgeTier;
  readonly newTier: ForgeTier;
  readonly stats: UpgradedWeaponStats;
  readonly ammoMod: AmmoModId | null;
  readonly refillFullAmmo: boolean;
}

export type ForgeEventKind =
  | "insert_start"
  | "player_switch_hands"
  | "forge_cycle_start"
  | "forge_ready"
  | "pickup_warning"
  | "weapon_claimed"
  | "pickup_expired_stowed";

export interface ForgeEvent {
  readonly kind: ForgeEventKind;
  readonly mapId: ForgeMapId;
  readonly playerId: string;
  readonly weaponId: ForgeWeaponId;
  readonly targetTier: ForgeTier;
}

export interface ForgeInsertOutcome {
  readonly ok: boolean;
  readonly reason:
    | "ok"
    | "locked"
    | "busy"
    | "max_tier"
    | "insufficient_points";
  readonly costDeducted: number;
  readonly remainingPoints: number;
  readonly targetTier: ForgeTier;
  readonly events: readonly ForgeEvent[];
}

export interface ForgeUpdateOutcome {
  readonly state: ForgeMachineState;
  readonly events: readonly ForgeEvent[];
  /** Non-null when ready_pickup expired and safely auto-stowed/returned the weapon. */
  readonly expiredReturn: ForgedWeaponResult | null;
}

export interface ForgePickupOutcome {
  readonly ok: boolean;
  readonly reason: "ok" | "not_ready" | "wrong_player";
  readonly result: ForgedWeaponResult | null;
  readonly events: readonly ForgeEvent[];
}

export interface ForgeVisualSnapshot {
  readonly state: ForgeMachineState;
  readonly stateProgress01: number;
  readonly timeRemainingSec: number;
  readonly rollerSpinSpeed: number;
  readonly coilSpinSpeed: number;
  readonly coreIntensity: number;
  readonly weaponVisible: boolean;
  /** 0 = deep inside intake slot, 1 = floating at hero presentation height. */
  readonly weaponEject01: number;
  readonly weaponSpinRad: number;
  readonly activeTier: ForgeTier;
  readonly tierColor: number;
  readonly pickupWarning: boolean;
  readonly promptText: string;
}

interface ActiveJob {
  readonly playerId: string;
  readonly weaponId: ForgeWeaponId;
  readonly previousTier: ForgeTier;
  readonly targetTier: ForgeTier;
  readonly ammoMod: AmmoModId | null;
  readonly upgradedResult: ForgedWeaponResult;
  readonly fallbackUnupgraded: ForgedWeaponResult;
  warningEmitted: boolean;
}

export interface ForgeControllerOptions {
  readonly mapId: ForgeMapId;
  readonly expirePolicy?: ForgeExpirePolicy;
  readonly allowSquadPickup?: boolean;
}

export class ForgeController {
  public readonly station: ForgeStationPlacement;
  public readonly expirePolicy: ForgeExpirePolicy;
  public readonly allowSquadPickup: boolean;

  private state: ForgeMachineState = "idle";
  private stateElapsed = 0;
  private totalElapsed = 0;
  private activeJob: ActiveJob | null = null;

  constructor(options: ForgeControllerOptions) {
    this.station = FORGE_STATIONS[options.mapId];
    this.expirePolicy = options.expirePolicy ?? "auto_stow";
    this.allowSquadPickup = options.allowSquadPickup ?? false;
  }

  public getState(): ForgeMachineState {
    return this.state;
  }

  public getActiveJob(): Readonly<{
    playerId: string;
    weaponId: ForgeWeaponId;
    previousTier: ForgeTier;
    targetTier: ForgeTier;
    ammoMod: AmmoModId | null;
  }> | null {
    if (!this.activeJob) return null;
    return {
      playerId: this.activeJob.playerId,
      weaponId: this.activeJob.weaponId,
      previousTier: this.activeJob.previousTier,
      targetTier: this.activeJob.targetTier,
      ammoMod: this.activeJob.ammoMod,
    };
  }

  /**
   * Attempts to insert a weapon into The Forge.
   * Deducts exact tier cost from tuningCurves.ts and transitions idle -> accepting.
   */
  public tryInsertWeapon(req: ForgeInsertRequest): ForgeInsertOutcome {
    const currentTier = clampForgeTier(req.currentTier);
    const safePoints = Number.isFinite(req.playerPoints) ? Math.max(0, Math.floor(req.playerPoints)) : 0;

    if (!isForgeUnlocked(this.station, req.worldFlags)) {
      return {
        ok: false,
        reason: "locked",
        costDeducted: 0,
        remainingPoints: safePoints,
        targetTier: currentTier,
        events: [],
      };
    }

    if (this.state !== "idle" || this.activeJob !== null) {
      return {
        ok: false,
        reason: "busy",
        costDeducted: 0,
        remainingPoints: safePoints,
        targetTier: currentTier,
        events: [],
      };
    }

    if (currentTier >= MAX_UPGRADE_TIER) {
      return {
        ok: false,
        reason: "max_tier",
        costDeducted: 0,
        remainingPoints: safePoints,
        targetTier: currentTier,
        events: [],
      };
    }

    const cost = upgradeCostFrom(currentTier);
    const targetTier = clampForgeTier(currentTier + 1);
    if (safePoints < cost) {
      return {
        ok: false,
        reason: "insufficient_points",
        costDeducted: 0,
        remainingPoints: safePoints,
        targetTier,
        events: [],
      };
    }

    const spec = FORGE_WEAPONS[req.weaponId];
    let resolvedAmmoMod: AmmoModId | null = req.currentAmmoMod ?? null;
    if (targetTier >= 2) {
      resolvedAmmoMod = req.requestedAmmoMod ?? resolvedAmmoMod ?? spec.signatureAmmoMod;
    } else {
      resolvedAmmoMod = null;
    }

    const upgradedResult: ForgedWeaponResult = {
      playerId: req.playerId,
      weaponId: req.weaponId,
      previousTier: currentTier,
      newTier: targetTier,
      stats: computeUpgradedWeaponStats(req.weaponId, targetTier),
      ammoMod: resolvedAmmoMod,
      refillFullAmmo: true,
    };

    const fallbackUnupgraded: ForgedWeaponResult = {
      playerId: req.playerId,
      weaponId: req.weaponId,
      previousTier: currentTier,
      newTier: currentTier,
      stats: computeUpgradedWeaponStats(req.weaponId, currentTier),
      ammoMod: req.currentAmmoMod ?? null,
      refillFullAmmo: false,
    };

    this.activeJob = {
      playerId: req.playerId,
      weaponId: req.weaponId,
      previousTier: currentTier,
      targetTier,
      ammoMod: resolvedAmmoMod,
      upgradedResult,
      fallbackUnupgraded,
      warningEmitted: false,
    };
    this.state = "accepting";
    this.stateElapsed = 0;

    const events: ForgeEvent[] = [
      {
        kind: "insert_start",
        mapId: this.station.mapId,
        playerId: req.playerId,
        weaponId: req.weaponId,
        targetTier,
      },
      {
        kind: "player_switch_hands",
        mapId: this.station.mapId,
        playerId: req.playerId,
        weaponId: req.weaponId,
        targetTier,
      },
    ];

    return {
      ok: true,
      reason: "ok",
      costDeducted: cost,
      remainingPoints: safePoints - cost,
      targetTier,
      events,
    };
  }

  /**
   * Advances the Forge state machine by dtSec. Handles large dt steps cleanly
   * without skipping transitions or softlocking.
   */
  public update(dtSec: number): ForgeUpdateOutcome {
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    this.totalElapsed += dt;

    if (this.state === "idle" || !this.activeJob || dt === 0) {
      return { state: this.state, events: [], expiredReturn: null };
    }

    const events: ForgeEvent[] = [];
    let expiredReturn: ForgedWeaponResult | null = null;
    let remainingDt = dt;

    while (remainingDt > 0 && this.state !== "idle" && this.activeJob) {
      const job = this.activeJob;

      if (this.state === "accepting") {
        const needed = FORGE_TIMINGS.acceptingSec - this.stateElapsed;
        if (remainingDt >= needed) {
          remainingDt -= needed;
          this.state = "forging";
          this.stateElapsed = 0;
          events.push({
            kind: "forge_cycle_start",
            mapId: this.station.mapId,
            playerId: job.playerId,
            weaponId: job.weaponId,
            targetTier: job.targetTier,
          });
        } else {
          this.stateElapsed += remainingDt;
          remainingDt = 0;
        }
      } else if (this.state === "forging") {
        const needed = FORGE_TIMINGS.forgingSec - this.stateElapsed;
        if (remainingDt >= needed) {
          remainingDt -= needed;
          this.state = "ready_pickup";
          this.stateElapsed = 0;
          events.push({
            kind: "forge_ready",
            mapId: this.station.mapId,
            playerId: job.playerId,
            weaponId: job.weaponId,
            targetTier: job.targetTier,
          });
        } else {
          this.stateElapsed += remainingDt;
          remainingDt = 0;
        }
      } else if (this.state === "ready_pickup") {
        const needed = FORGE_TIMINGS.readyPickupSec - this.stateElapsed;
        if (remainingDt >= needed) {
          remainingDt -= needed;
          if (!job.warningEmitted) {
            job.warningEmitted = true;
            events.push({
              kind: "pickup_warning",
              mapId: this.station.mapId,
              playerId: job.playerId,
              weaponId: job.weaponId,
              targetTier: job.targetTier,
            });
          }
          expiredReturn =
            this.expirePolicy === "auto_stow"
              ? job.upgradedResult
              : job.fallbackUnupgraded;
          events.push({
            kind: "pickup_expired_stowed",
            mapId: this.station.mapId,
            playerId: job.playerId,
            weaponId: job.weaponId,
            targetTier: job.targetTier,
          });
          this.activeJob = null;
          this.state = "idle";
          this.stateElapsed = 0;
        } else {
          this.stateElapsed += remainingDt;
          remainingDt = 0;
          const timeLeft = FORGE_TIMINGS.readyPickupSec - this.stateElapsed;
          if (timeLeft <= FORGE_TIMINGS.pickupWarningSec && !job.warningEmitted) {
            job.warningEmitted = true;
            events.push({
              kind: "pickup_warning",
              mapId: this.station.mapId,
              playerId: job.playerId,
              weaponId: job.weaponId,
              targetTier: job.targetTier,
            });
          }
        }
      }
    }

    return { state: this.state, events, expiredReturn };
  }

  /**
   * Claims the upgraded weapon during ready_pickup and resets cleanly to idle.
   */
  public tryPickupWeapon(playerId: string): ForgePickupOutcome {
    if (this.state !== "ready_pickup" || !this.activeJob) {
      return { ok: false, reason: "not_ready", result: null, events: [] };
    }

    if (!this.allowSquadPickup && this.activeJob.playerId !== playerId) {
      return { ok: false, reason: "wrong_player", result: null, events: [] };
    }

    const job = this.activeJob;
    this.activeJob = null;
    this.state = "idle";
    this.stateElapsed = 0;

    return {
      ok: true,
      reason: "ok",
      result: job.upgradedResult,
      events: [
        {
          kind: "weapon_claimed",
          mapId: this.station.mapId,
          playerId,
          weaponId: job.weaponId,
          targetTier: job.targetTier,
        },
      ],
    };
  }

  /**
   * Computes a normalized visual snapshot to drive forgeVisuals.ts & HUD prompts.
   */
  public getVisualSnapshot(
    worldFlags?: ForgeWorldFlags,
    heldWeaponId?: ForgeWeaponId,
    heldTier?: number,
  ): ForgeVisualSnapshot {
    const job = this.activeJob;
    const activeTier: ForgeTier = job ? job.targetTier : 0;
    const tierColor = job ? FORGE_TIER_META[job.targetTier].accentColor : this.station.beaconColor;

    if (this.state === "accepting" && job) {
      const p = Math.min(1, this.stateElapsed / FORGE_TIMINGS.acceptingSec);
      return {
        state: "accepting",
        stateProgress01: p,
        timeRemainingSec: Math.max(0, FORGE_TIMINGS.acceptingSec - this.stateElapsed),
        rollerSpinSpeed: 10.5,
        coilSpinSpeed: 4.0 + p * 6.0,
        coreIntensity: 0.7 + p * 0.6,
        weaponVisible: true,
        weaponEject01: 1 - p,
        weaponSpinRad: p * 0.4,
        activeTier,
        tierColor,
        pickupWarning: false,
        promptText: `FORGING ${job.upgradedResult.stats.displayName.toUpperCase()}...`,
      };
    }

    if (this.state === "forging" && job) {
      const p = Math.min(1, this.stateElapsed / FORGE_TIMINGS.forgingSec);
      return {
        state: "forging",
        stateProgress01: p,
        timeRemainingSec: Math.max(0, FORGE_TIMINGS.forgingSec - this.stateElapsed),
        rollerSpinSpeed: 14.0,
        coilSpinSpeed: 10.0 + p * 14.0,
        coreIntensity: 1.4 + Math.sin(this.totalElapsed * 24) * 0.25 + p * 0.8,
        weaponVisible: false,
        weaponEject01: 0,
        weaponSpinRad: 0,
        activeTier,
        tierColor,
        pickupWarning: false,
        promptText: `THE FORGE — ${Math.round(p * 100)}%`,
      };
    }

    if (this.state === "ready_pickup" && job) {
      const p = Math.min(1, this.stateElapsed / FORGE_TIMINGS.readyPickupSec);
      const timeLeft = Math.max(0, FORGE_TIMINGS.readyPickupSec - this.stateElapsed);
      const warning = timeLeft <= FORGE_TIMINGS.pickupWarningSec;
      const eject = Math.min(1, this.stateElapsed / 0.3);
      return {
        state: "ready_pickup",
        stateProgress01: p,
        timeRemainingSec: timeLeft,
        rollerSpinSpeed: -5.5,
        coilSpinSpeed: 5.5,
        coreIntensity: warning ? 1.1 + Math.sin(this.totalElapsed * 18) * 0.45 : 1.35,
        weaponVisible: true,
        weaponEject01: eject,
        weaponSpinRad: this.totalElapsed * 2.1,
        activeTier,
        tierColor,
        pickupWarning: warning,
        promptText: `HOLD [E] CLAIM ${job.upgradedResult.stats.displayName.toUpperCase()} (${Math.ceil(timeLeft)}s)`,
      };
    }

    // Idle state prompt
    const unlocked = worldFlags ? isForgeUnlocked(this.station, worldFlags) : true;
    let promptText = "THE FORGE — READY";
    if (!unlocked) {
      promptText = `THE FORGE LOCKED — ${this.station.unlockHint.toUpperCase()}`;
    } else if (heldWeaponId !== undefined && heldTier !== undefined) {
      const t = clampForgeTier(heldTier);
      if (t >= MAX_UPGRADE_TIER) {
        promptText = `${FORGE_WEAPONS[heldWeaponId].tierNames[3].toUpperCase()} — MAX TIER`;
      } else {
        const nextCost = upgradeCostFrom(t);
        const nextName = FORGE_WEAPONS[heldWeaponId].tierNames[clampForgeTier(t + 1)];
        promptText = `HOLD [E] FORGE ${nextName.toUpperCase()} [TIER ${t + 1}] — ${nextCost} PTS`;
      }
    }

    return {
      state: "idle",
      stateProgress01: 0,
      timeRemainingSec: 0,
      rollerSpinSpeed: unlocked ? 1.2 : 0,
      coilSpinSpeed: unlocked ? 1.8 : 0,
      coreIntensity: unlocked ? 0.55 + Math.sin(this.totalElapsed * 2.4) * 0.12 : 0.1,
      weaponVisible: false,
      weaponEject01: 0,
      weaponSpinRad: 0,
      activeTier: 0,
      tierColor,
      pickupWarning: false,
      promptText,
    };
  }
}
