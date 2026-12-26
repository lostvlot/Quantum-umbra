/**
 * Per-weapon true first-person iron-sights ADS profiles for Quantum Umbra v4.3.0.
 * Smoothly aligns the weapon viewmodel directly to camera center (x = 0) and tightens FOV.
 */
import type { WeaponId } from "./types";

export interface AdsProfile {
  adsX: number;
  adsY: number;
  adsZ: number;
  adsFov: number;
  bobScale: number;
}

export const HIP_VIEWMODEL = { x: 0.32, y: -0.26, z: -0.48, fov: 72 };

export const ADS_PROFILES: Record<WeaponId, AdsProfile> = {
  // Pistols (~50 deg)
  kestrel:   { adsX: 0, adsY: -0.175, adsZ: -0.34, adsFov: 50, bobScale: 0.25 },
  ironfang:  { adsX: 0, adsY: -0.18,  adsZ: -0.34, adsFov: 48, bobScale: 0.25 },
  // SMGs (~50 deg)
  viper45:   { adsX: 0, adsY: -0.172, adsZ: -0.36, adsFov: 50, bobScale: 0.22 },
  spectre:   { adsX: 0, adsY: -0.172, adsZ: -0.36, adsFov: 50, bobScale: 0.22 },
  // Assault Rifles (~45 deg)
  ripper:    { adsX: 0, adsY: -0.168, adsZ: -0.38, adsFov: 45, bobScale: 0.18 },
  obsidian:  { adsX: 0, adsY: -0.168, adsZ: -0.38, adsFov: 45, bobScale: 0.18 },
  vesper:    { adsX: 0, adsY: -0.168, adsZ: -0.38, adsFov: 45, bobScale: 0.18 },
  // Shotguns (~54 deg)
  breachmaw: { adsX: 0, adsY: -0.175, adsZ: -0.35, adsFov: 54, bobScale: 0.28 },
  trench:    { adsX: 0, adsY: -0.175, adsZ: -0.35, adsFov: 54, bobScale: 0.28 },
  // Snipers (~30 deg tight optic zoom)
  longwake:  { adsX: 0, adsY: -0.155, adsZ: -0.32, adsFov: 30, bobScale: 0.1 },
  eclipse:   { adsX: 0, adsY: -0.155, adsZ: -0.32, adsFov: 30, bobScale: 0.1 },
  // LMGs (~45 deg)
  vanguard:  { adsX: 0, adsY: -0.166, adsZ: -0.4,  adsFov: 45, bobScale: 0.16 },
  colossus:  { adsX: 0, adsY: -0.166, adsZ: -0.4,  adsFov: 45, bobScale: 0.16 },
  // Wonder / Plasma / Melee
  helion:    { adsX: 0, adsY: -0.175, adsZ: -0.36, adsFov: 52, bobScale: 0.24 },
  pulsar:    { adsX: 0, adsY: -0.17,  adsZ: -0.36, adsFov: 46, bobScale: 0.18 },
  resonator: { adsX: 0, adsY: -0.17,  adsZ: -0.36, adsFov: 46, bobScale: 0.18 },
  bowie:     { adsX: 0.08, adsY: -0.22, adsZ: -0.38, adsFov: 68, bobScale: 0.5 },
};

export function getAdsProfile(id: WeaponId): AdsProfile {
  return ADS_PROFILES[id] ?? ADS_PROFILES.kestrel;
}
