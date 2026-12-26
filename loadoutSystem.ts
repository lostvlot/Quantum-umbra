/**
 * Complete Pre-Game Loadout System (10 custom slots), Gunsmith Attachments,
 * Equipment (Tactical / Lethal / Field Upgrade), and Consumables (Classic / Mega) for v4.6.0.
 */
import type { CamoId } from "./papAndCamos";

export type AttachmentSlot = "optic" | "barrel" | "muzzle" | "underbarrel" | "stock" | "grip" | "magazine" | "ammo";
export type LethalId = "frag" | "sticky" | "c4" | "thermo";
export type TacticalId = "stun" | "flash" | "decoy" | "monkey";
export type FieldUpgradeId = "healing-aura" | "energy-mine" | "aether-shroud";

export interface AttachmentOption {
  id: string;
  name: string;
  minLevel: number;
  dmg: number;
  range: number;
  rof: number;
  acc: number;
}

export const ATTACHMENT_OPTIONS: Record<AttachmentSlot, AttachmentOption[]> = {
  optic: [
    { id: "iron", name: "Iron Sights", minLevel: 1, dmg: 0, range: 0, rof: 0, acc: 0 },
    { id: "red-dot", name: "Reflex Sight", minLevel: 2, dmg: 0, range: 1, rof: 0, acc: 1 },
    { id: "holo", name: "Holo Optic", minLevel: 6, dmg: 0, range: 1, rof: 0, acc: 2 },
    { id: "acog", name: "3x Tactical", minLevel: 12, dmg: 1, range: 2, rof: -1, acc: 2 },
  ],
  barrel: [
    { id: "std", name: "Standard Barrel", minLevel: 1, dmg: 0, range: 0, rof: 0, acc: 0 },
    { id: "long", name: "Long Rifled", minLevel: 4, dmg: 1, range: 2, rof: -1, acc: 1 },
    { id: "short", name: "CQB Short", minLevel: 8, dmg: 0, range: -1, rof: 2, acc: 0 },
  ],
  muzzle: [
    { id: "none", name: "None", minLevel: 1, dmg: 0, range: 0, rof: 0, acc: 0 },
    { id: "comp", name: "Compensator", minLevel: 3, dmg: 0, range: 0, rof: 0, acc: 2 },
    { id: "supp", name: "Suppressor", minLevel: 10, dmg: 0, range: 1, rof: 0, acc: 1 },
  ],
  underbarrel: [
    { id: "none", name: "None", minLevel: 1, dmg: 0, range: 0, rof: 0, acc: 0 },
    { id: "vert", name: "Vertical Grip", minLevel: 5, dmg: 0, range: 0, rof: 0, acc: 2 },
    { id: "laser", name: "Tac Laser", minLevel: 9, dmg: 0, range: 1, rof: 1, acc: 1 },
  ],
  stock: [
    { id: "std", name: "Factory Stock", minLevel: 1, dmg: 0, range: 0, rof: 0, acc: 0 },
    { id: "skel", name: "Light Stock", minLevel: 4, dmg: 0, range: 0, rof: 1, acc: 1 },
    { id: "heavy", name: "Heavy Brace", minLevel: 11, dmg: 0, range: 1, rof: 0, acc: 2 },
  ],
  grip: [
    { id: "std", name: "Standard Grip", minLevel: 1, dmg: 0, range: 0, rof: 0, acc: 0 },
    { id: "tape", name: "Stippled Wrap", minLevel: 3, dmg: 0, range: 0, rof: 1, acc: 1 },
  ],
  magazine: [
    { id: "std", name: "Standard Mag", minLevel: 1, dmg: 0, range: 0, rof: 0, acc: 0 },
    { id: "ext", name: "Extended Mag", minLevel: 6, dmg: 0, range: 0, rof: 0, acc: -1 },
    { id: "fast", name: "Fast Mag", minLevel: 14, dmg: 0, range: 0, rof: 1, acc: 0 },
  ],
  ammo: [
    { id: "fmj", name: "FMJ Rounds", minLevel: 1, dmg: 1, range: 1, rof: 0, acc: 0 },
    { id: "hp", name: "Hollow Point", minLevel: 8, dmg: 2, range: -1, rof: 0, acc: 0 },
    { id: "ap", name: "Armor Piercing", minLevel: 16, dmg: 2, range: 1, rof: 0, acc: 0 },
  ],
};

export const OPERATORS = ["Vance", "Kestrel", "Nova", "Rook"];
export const TACTICALS: Array<{ id: TacticalId; name: string }> = [
  { id: "stun", name: "Stun" },
  { id: "flash", name: "Flash" },
  { id: "decoy", name: "Decoy" },
  { id: "monkey", name: "Monkey Bomb" },
];
export const LETHALS: Array<{ id: LethalId; name: string }> = [
  { id: "frag", name: "Frag" },
  { id: "sticky", name: "Sticky" },
  { id: "c4", name: "C4" },
  { id: "thermo", name: "Molotov/Thermo" },
];
export const FIELD_UPGRADES: Array<{ id: FieldUpgradeId; name: string; desc: string }> = [
  { id: "healing-aura", name: "Healing Aura", desc: "Instant full health pulse" },
  { id: "energy-mine", name: "Energy Mine", desc: "Explosive proxy blast" },
  { id: "aether-shroud", name: "Aether Shroud", desc: "5s cloak from zombies" },
];

export const CONSUMABLES: Array<{ id: string; name: string; tier: "classic" | "mega"; color: string; desc: string }> = [
  { id: "stock-opt", name: "Stock Option", tier: "classic", color: "#58d68d", desc: "Draw ammo from reserve" },
  { id: "alchemical", name: "Alchemical", tier: "classic", color: "#48c9b0", desc: "Points grant ammo" },
  { id: "now-you-see", name: "In Plain Sight", tier: "classic", color: "#5dade2", desc: "Brief zombie cloak" },
  { id: "sword-flay", name: "Sword Flay", tier: "classic", color: "#f5b041", desc: "5x melee damage" },
  { id: "perkaholic", name: "Perkaholic", tier: "mega", color: "#af7ac5", desc: "All perks active" },
  { id: "shopping-free", name: "Shopping Free", tier: "mega", color: "#d5ae58", desc: "Free buys 60s" },
  { id: "wall-power", name: "Wall Power", tier: "mega", color: "#ff72d2", desc: "Wall buys come PaP I" },
  { id: "reign-drops", name: "Reign Drops", tier: "mega", color: "#4ef0ff", desc: "Spawn all power-ups" },
];

export interface CustomLoadoutSlot {
  id: number;
  name: string;
  operator: string;
  primary: string;
  secondary: string;
  melee: string;
  tactical: TacticalId;
  lethal: LethalId;
  fieldUpgrade: FieldUpgradeId;
  startingPerk: string;
  camo: CamoId;
  attachments: Record<AttachmentSlot, string>;
  consumables: string[];
}

export function defaultLoadoutSlots(): CustomLoadoutSlot[] {
  return Array.from({ length: 10 }, (_, i) => ({
    id: i + 1,
    name: i === 0 ? "Custom 1 — Assault" : `Custom ${i + 1}`,
    operator: OPERATORS[i % OPERATORS.length]!,
    primary: i === 0 ? "kestrel" : i === 1 ? "viper45" : "kestrel",
    secondary: "kestrel",
    melee: "combat-knife",
    tactical: "stun",
    lethal: "frag",
    fieldUpgrade: "healing-aura",
    startingPerk: "iron",
    camo: "default",
    attachments: { optic: "iron", barrel: "std", muzzle: "none", underbarrel: "none", stock: "std", grip: "std", magazine: "std", ammo: "fmj" },
    consumables: ["stock-opt", "perkaholic"],
  }));
}

export function computeWeaponBars(att: Record<AttachmentSlot, string>): { damage: number; range: number; fireRate: number; accuracy: number } {
  let damage = 5;
  let range = 5;
  let fireRate = 6;
  let accuracy = 5;
  (Object.keys(ATTACHMENT_OPTIONS) as AttachmentSlot[]).forEach((slot) => {
    const opt = ATTACHMENT_OPTIONS[slot].find((o) => o.id === att[slot]);
    if (!opt) return;
    damage += opt.dmg;
    range += opt.range;
    fireRate += opt.rof;
    accuracy += opt.acc;
  });
  const clamp = (v: number) => Math.max(1, Math.min(10, v));
  return { damage: clamp(damage), range: clamp(range), fireRate: clamp(fireRate), accuracy: clamp(accuracy) };
}
