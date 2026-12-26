export interface ArmorTierDef {
  tier: number;
  name: string;
  capacity: number;
  absorb: number;
  cost: number;
  refillCost: number;
}

export const ARMOR_TIERS: readonly ArmorTierDef[] = [
  { tier: 0, name: "None", capacity: 0, absorb: 0, cost: 0, refillCost: 0 },
  { tier: 1, name: "Armor I", capacity: 50, absorb: 0.22, cost: 1500, refillCost: 500 },
  { tier: 2, name: "Armor II", capacity: 75, absorb: 0.3, cost: 2500, refillCost: 750 },
  { tier: 3, name: "Armor III", capacity: 100, absorb: 0.38, cost: 4000, refillCost: 1000 },
  { tier: 4, name: "Armor IV", capacity: 125, absorb: 0.46, cost: 6000, refillCost: 1400 },
  { tier: 5, name: "Armor V", capacity: 150, absorb: 0.54, cost: 8500, refillCost: 1800 },
  { tier: 6, name: "Armor VI", capacity: 200, absorb: 0.62, cost: 12000, refillCost: 2400 },
];

export function armorTierDef(tier: number): ArmorTierDef {
  const t = Math.max(0, Math.min(6, Math.floor(tier)));
  return ARMOR_TIERS[t] ?? ARMOR_TIERS[0]!;
}

export function nextArmorCost(tier: number, armor: number, armorMax: number): { kind: "upgrade" | "refill" | "max"; cost: number; label: string } {
  const current = armorTierDef(tier);
  if (tier < 6) {
    const next = armorTierDef(tier + 1);
    return { kind: "upgrade", cost: next.cost, label: `${next.name}  ${next.cost}` };
  }
  if (armor < armorMax) {
    return { kind: "refill", cost: current.refillCost, label: `Repair ${current.name}  ${current.refillCost}` };
  }
  return { kind: "max", cost: 0, label: `${current.name} maxed` };
}

export function absorbDamage(
  amount: number,
  armor: number,
  tier: number,
): { healthDamage: number; armorLeft: number; absorbed: number; broke: boolean } {
  const def = armorTierDef(tier);
  if (armor <= 0 || def.absorb <= 0 || amount <= 0) {
    return { healthDamage: Math.max(0, amount), armorLeft: Math.max(0, armor), absorbed: 0, broke: false };
  }
  const wanted = amount * def.absorb;
  const absorbed = Math.min(armor, wanted);
  const armorLeft = Math.max(0, armor - absorbed);
  return {
    healthDamage: Math.max(0, amount - absorbed),
    armorLeft,
    absorbed,
    broke: armor > 0 && armorLeft <= 0,
  };
}

export function armorSegments(armor: number, armorMax: number): [number, number, number] {
  if (armorMax <= 0) return [0, 0, 0];
  const unit = armorMax / 3;
  const a = Math.max(0, Math.min(1, armor / unit));
  const b = Math.max(0, Math.min(1, (armor - unit) / unit));
  const c = Math.max(0, Math.min(1, (armor - unit * 2) / unit));
  return [a, b, c];
}
