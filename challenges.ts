/**
 * Weekly Challenges & Featured Blueprint reward tracking toward Level 50 for v4.6.0.
 */
export interface ChallengeProgress {
  id: string;
  title: string;
  goal: number;
  current: number;
  xpReward: number;
}

export interface ChallengeStats {
  kills: number;
  headshots: number;
  maxRound: number;
  papUpgrades: number;
  perksBought: number;
}

export function buildWeeklyChallenges(st: ChallengeStats): ChallengeProgress[] {
  return [
    { id: "c-kills", title: "Eliminate 250 Zombies", goal: 250, current: Math.min(250, st.kills), xpReward: 3500 },
    { id: "c-heads", title: "Score 75 Headshots", goal: 75, current: Math.min(75, st.headshots), xpReward: 4000 },
    { id: "c-round", title: "Reach Round 15", goal: 15, current: Math.min(15, st.maxRound), xpReward: 5000 },
    { id: "c-pap", title: "Pack-a-Punch 5 Weapons", goal: 5, current: Math.min(5, st.papUpgrades), xpReward: 3000 },
    { id: "c-perk", title: "Purchase 12 Perks", goal: 12, current: Math.min(12, st.perksBought), xpReward: 2500 },
  ];
}

export const FEATURED_BLUEPRINT = {
  name: "Lockshot",
  weaponClass: "Smart Pistol Blueprint",
  requirement: "Complete any 3 weekly challenges to unlock.",
};
