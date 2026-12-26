import type { WeaponId } from "./types";

export interface LoadoutUnlock {
  weaponId: WeaponId;
  name: string;
  minLevel: number;
}

export const LOADOUT_UNLOCKS: LoadoutUnlock[] = [
  { weaponId: "kestrel", name: "Kestrel-9", minLevel: 1 },
  { weaponId: "viper45", name: "Viper-45 SMG", minLevel: 3 },
  { weaponId: "trench", name: "Trench-8", minLevel: 7 },
  { weaponId: "obsidian", name: "Obsidian-47", minLevel: 12 },
  { weaponId: "longwake", name: "Longwake Rail", minLevel: 18 },
  { weaponId: "vanguard", name: "Vanguard LMG", minLevel: 25 },
];

const RANK_TITLES: Array<{ minRank: number; title: string }> = [
  { minRank: 1, title: "Recruit" },
  { minRank: 5, title: "Survivor" },
  { minRank: 10, title: "Enforcer" },
  { minRank: 15, title: "Corporal" },
  { minRank: 20, title: "Sergeant" },
  { minRank: 25, title: "Vanguard" },
  { minRank: 30, title: "Warden" },
  { minRank: 35, title: "Commander" },
  { minRank: 40, title: "Phantom" },
  { minRank: 45, title: "Harbinger" },
  { minRank: 50, title: "Quantum Legend" },
];

export const MAX_RANK = 50;

export function xpForRank(rank: number): number {
  const r = Math.max(1, Math.min(MAX_RANK, Math.floor(rank)));
  if (r <= 1) return 0;
  // Balanced steady curve: Lv2 ~180 XP, Lv10 ~6,700 XP, Lv50 ~110,000 XP
  return Math.round(180 * Math.pow(r - 1, 1.65));
}

export function rankFromXp(xp: number): number {
  const safeXp = Math.max(0, Number.isFinite(xp) ? xp : 0);
  let rank = 1;
  for (let r = 2; r <= MAX_RANK; r++) {
    if (safeXp >= xpForRank(r)) rank = r;
    else break;
  }
  return rank;
}

export function rankTitle(rank: number): string {
  let title = "Recruit";
  for (const t of RANK_TITLES) {
    if (rank >= t.minRank) title = t.title;
  }
  return title;
}

export function starterSalvageBonus(rank: number): number {
  if (rank >= 30) return 300;
  if (rank >= 15) return 200;
  if (rank >= 5) return 100;
  return 0;
}

export function unlockedLoadouts(rank: number): LoadoutUnlock[] {
  return LOADOUT_UNLOCKS.filter((u) => rank >= u.minLevel);
}

export function rankProgress(xp: number): { rank: number; title: string; currentXp: number; nextXp: number; pct: number } {
  const rank = rankFromXp(xp);
  const curFloor = xpForRank(rank);
  const nextCeil = rank >= MAX_RANK ? curFloor : xpForRank(rank + 1);
  const span = Math.max(1, nextCeil - curFloor);
  const pct = rank >= MAX_RANK ? 100 : Math.max(0, Math.min(100, ((xp - curFloor) / span) * 100));
  return { rank, title: rankTitle(rank), currentXp: xp, nextXp: nextCeil, pct };
}

export interface PortableProfile {
  xp: number;
  kills: number;
  primary: string;
}

function profileChecksum(payload: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36).slice(0, 6);
}

export function encodeProfileCode(xp: number, kills: number, primary: string): string {
  const safe = JSON.stringify({
    v: 43,
    xp: Math.max(0, Math.floor(Number.isFinite(xp) ? xp : 0)),
    kills: Math.max(0, Math.floor(Number.isFinite(kills) ? kills : 0)),
    p: String(primary || "kestrel").slice(0, 24),
  });
  const sig = profileChecksum(safe);
  const raw = `${safe}|${sig}`;
  if (typeof btoa === "function") {
    return "QU43-" + btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }
  return "QU43-" + Buffer.from(raw, "utf8").toString("base64url");
}

export function decodeProfileCode(code: string): PortableProfile | null {
  try {
    const trimmed = String(code || "").trim();
    if (!trimmed.startsWith("QU43-")) return null;
    const b64 = trimmed.slice(5).replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const raw = typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("utf8");
    const sep = raw.lastIndexOf("|");
    if (sep <= 0) return null;
    const jsonPart = raw.slice(0, sep);
    const sig = raw.slice(sep + 1);
    if (profileChecksum(jsonPart) !== sig) return null;
    const parsed = JSON.parse(jsonPart);
    if (parsed?.v !== 43) return null;
    return {
      xp: Math.max(0, Math.floor(Number(parsed.xp) || 0)),
      kills: Math.max(0, Math.floor(Number(parsed.kills) || 0)),
      primary: String(parsed.p || "kestrel"),
    };
  } catch {
    return null;
  }
}
