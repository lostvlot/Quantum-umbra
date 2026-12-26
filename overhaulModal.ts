/**
 * Tabbed AAA Overhaul Modal for Quantum Umbra v4.6.0:
 * Gunsmith & 8-pattern Camo Grid · 10 Custom Loadout Slots · GobbleGum Consumables ·
 * Horizontal 10-Prestige Track, Weekly Challenges, Calling Cards, Emblems & Map Mastery.
 */
import {
  ATTACHMENT_OPTIONS,
  CONSUMABLES,
  FIELD_UPGRADES,
  LETHALS,
  OPERATORS,
  TACTICALS,
  computeWeaponBars,
  defaultLoadoutSlots,
  type AttachmentSlot,
  type CustomLoadoutSlot,
} from "../game/loadoutSystem";
import {
  CALLING_CARDS,
  CAMO_GRID,
  PLAYER_EMBLEMS,
  PRESTIGE_MAX,
  PRESTIGE_MILESTONES,
  RARITY_TIERS,
  computeMapMastery,
  performPrestige,
  type PrestigeState,
} from "../game/prestigeAndCamos";
import { PAP_TIERS } from "../game/papAndCamos";
import { FEATURED_BLUEPRINT, buildWeeklyChallenges } from "../game/challenges";
import { rankProgress } from "../game/progression";

export type OverhaulTab = "gunsmith" | "loadouts" | "consumables" | "prestige";

const SLOTS_KEY = "quantum-umbra-10slots-v460";
const PRESTIGE_KEY = "quantum-umbra-prestige-v460";

export interface OverhaulHost {
  getStats: () => { xp: number; kills: number; headshots: number; maxRound: number; papUpgrades: number; perksBought: number };
  onApplyPrestigeReset: (newState: PrestigeState) => void;
  onSelectPrimary: (weaponId: string) => void;
  getStorage: () => { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
}

function loadSlots(st: { getItem: (k: string) => string | null }): CustomLoadoutSlot[] {
  try {
    const raw = st.getItem(SLOTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === 10) return parsed;
    }
  } catch {}
  return defaultLoadoutSlots();
}

function saveSlots(st: { setItem: (k: string, v: string) => void }, slots: CustomLoadoutSlot[]): void {
  try { st.setItem(SLOTS_KEY, JSON.stringify(slots)); } catch {}
}

function loadPrestige(st: { getItem: (k: string) => string | null }, fallbackXp: number): PrestigeState {
  try {
    const raw = st.getItem(PRESTIGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p.prestige === "number") return p;
    }
  } catch {}
  return { prestige: 0, xp: fallbackXp, permanentUnlocks: [] };
}

function savePrestige(st: { setItem: (k: string, v: string) => void }, ps: PrestigeState): void {
  try { st.setItem(PRESTIGE_KEY, JSON.stringify(ps)); } catch {}
}

function segBar(label: string, val: number): string {
  const segs = Array.from({ length: 10 }, (_, i) =>
    `<span style="display:inline-block;width:12px;height:7px;margin-right:2px;border-radius:1px;background:${i < val ? "#4ade80" : "rgba(255,255,255,0.12)"};"></span>`
  ).join("");
  return `<div style="display:flex;align-items:center;justify-content:space-between;font:700 10px ui-monospace,monospace;margin-bottom:3px;"><span style="color:#a9bdc4;width:72px;">${label}</span><span>${segs}</span></div>`;
}

export function openOverhaulModal(initialTab: OverhaulTab, host: OverhaulHost): void {
  const existing = document.getElementById("umbra-overhaul-modal");
  if (existing) existing.remove();

  const storage = host.getStorage();
  let slots = loadSlots(storage);
  let activeSlotIdx = 0;
  let activeTab: OverhaulTab = initialTab;
  let gumTier: "classic" | "mega" = "classic";
  let ps = loadPrestige(storage, host.getStats().xp);

  const backdrop = document.createElement("div");
  backdrop.id = "umbra-overhaul-modal";
  backdrop.style.cssText =
    "position:fixed;inset:0;z-index:99990;display:grid;place-items:center;padding:12px;" +
    "background:rgba(3,7,11,0.86);backdrop-filter:blur(4px);font-family:system-ui,-apple-system,sans-serif;";

  const box = document.createElement("div");
  box.style.cssText =
    "width:720px;max-width:96vw;max-height:92dvh;overflow-y:auto;border-radius:12px;" +
    "background:#09141c;border:1.5px solid rgba(126,240,210,0.45);color:#eef4f6;padding:14px 16px;" +
    "box-shadow:0 22px 60px rgba(0,0,0,0.75);";
  backdrop.appendChild(box);
  backdrop.addEventListener("pointerdown", (e) => { if (e.target === backdrop) backdrop.remove(); });

  const render = () => {
    const stats = host.getStats();
    const rp = rankProgress(stats.xp);
    const slot = slots[activeSlotIdx]!;
    const tabBtn = (t: OverhaulTab, lbl: string) =>
      `<button type="button" data-otab="${t}" style="padding:6px 11px;border-radius:6px;border:1px solid ${activeTab === t ? "#7ef0d2" : "rgba(255,255,255,0.16)"};background:${activeTab === t ? "rgba(126,240,210,0.2)" : "rgba(255,255,255,0.05)"};color:${activeTab === t ? "#7ef0d2" : "#cfdbe0"};font:800 10px ui-monospace,monospace;cursor:pointer;">${lbl}</button>`;

    let bodyHtml = "";
    if (activeTab === "gunsmith") {
      const bars = computeWeaponBars(slot.attachments);
      const attRows = (Object.keys(ATTACHMENT_OPTIONS) as AttachmentSlot[]).map((aslot) => {
        const opts = ATTACHMENT_OPTIONS[aslot].map((o) => {
          const locked = rp.rank < o.minLevel;
          return `<option value="${o.id}" ${slot.attachments[aslot] === o.id ? "selected" : ""} ${locked ? "disabled" : ""}>${o.name}${locked ? ` (Lv${o.minLevel})` : ""}</option>`;
        }).join("");
        return `<label style="display:flex;flex-direction:column;font:700 9px ui-monospace,monospace;color:#7ef0d2;text-transform:uppercase;">${aslot}<select data-aslot="${aslot}" style="margin-top:2px;padding:4px 5px;border-radius:4px;border:1px solid rgba(255,255,255,0.2);background:#0d1e28;color:#fff;font:10px system-ui;">${opts}</select></label>`;
      }).join("");

      const camoCards = CAMO_GRID.map((c) => {
        const unlocked = ps.prestige > c.minPrestige || (ps.prestige === c.minPrestige && rp.rank >= c.minLevel);
        const sel = slot.camo === c.id;
        return `<button type="button" data-camo="${c.id}" ${unlocked ? "" : "disabled"} style="text-align:left;padding:5px;border-radius:6px;border:1.5px solid ${sel ? "#d5ae58" : unlocked ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.08)"};background:#0b1822;color:${unlocked ? "#fff" : "#6b7d85"};cursor:${unlocked ? "pointer" : "not-allowed"};">
          <div style="height:20px;border-radius:4px;background:${c.cssBg};opacity:${unlocked ? 1 : 0.35};margin-bottom:3px;"></div>
          <div style="font:700 9px system-ui;">${unlocked ? "" : "🔒 "}${c.name}</div>
          <div style="font:400 8px ui-monospace,monospace;opacity:0.7;">${c.requirement}</div>
        </button>`;
      }).join("");

      const papChips = ([1, 2, 3] as const).map((t) =>
        `<span style="padding:3px 7px;border-radius:4px;border:1px solid #38bdf8;background:rgba(56,189,248,0.12);font:700 9px ui-monospace,monospace;color:#7dd3fc;">${PAP_TIERS[t].label}: ${PAP_TIERS[t].cost} · ${PAP_TIERS[t].damageMult}x DMG</span>`
      ).join("");
      const rarityChips = RARITY_TIERS.map((r) =>
        `<span style="padding:2px 6px;border-radius:4px;border:1px solid ${r.color};color:${r.color};font:700 8px ui-monospace,monospace;">${r.name} ${r.damageMult}x</span>`
      ).join("");

      bodyHtml = `
        <div style="display:grid;grid-template-columns:1fr 220px;gap:12px;align-items:start;">
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px;">${attRows}</div>
          <div style="padding:10px;border-radius:8px;background:#061016;border:1px solid rgba(74,222,128,0.3);">
            <div style="font:800 10px ui-monospace,monospace;color:#d5ae58;margin-bottom:6px;">${slot.name}</div>
            ${segBar("DAMAGE", bars.damage)}
            ${segBar("RANGE", bars.range)}
            ${segBar("FIRE RATE", bars.fireRate)}
            ${segBar("ACCURACY", bars.accuracy)}
            <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:3px;">${rarityChips}</div>
          </div>
        </div>
        <div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:6px;">${papChips}</div>
        <div style="margin-top:10px;font:800 10px ui-monospace,monospace;color:#c49bff;">WEAPON CAMO SWATCH GRID (8 PATTERNS)</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(125px,1fr));gap:6px;margin-top:6px;">${camoCards}</div>
      `;
    } else if (activeTab === "loadouts") {
      const slotList = slots.map((s, idx) =>
        `<button type="button" data-slotidx="${idx}" style="width:100%;text-align:left;padding:5px 8px;border-radius:5px;border:1px solid ${idx === activeSlotIdx ? "#d5ae58" : "rgba(255,255,255,0.14)"};background:${idx === activeSlotIdx ? "rgba(213,174,88,0.2)" : "rgba(255,255,255,0.04)"};color:#eef4f6;font:700 10px ui-monospace,monospace;cursor:pointer;">${s.name}</button>`
      ).join("");
      const mkSel = (id: string, lbl: string, opts: Array<{ v: string; n: string }>, cur: string) =>
        `<label style="display:flex;flex-direction:column;font:700 9px ui-monospace,monospace;color:#d5ae58;">${lbl}<select id="${id}" style="margin-top:2px;padding:5px;border-radius:4px;border:1px solid rgba(255,255,255,0.2);background:#0d1e28;color:#fff;font:11px system-ui;">${opts.map((o) => `<option value="${o.v}" ${o.v === cur ? "selected" : ""}>${o.n}</option>`).join("")}</select></label>`;

      bodyHtml = `
        <div style="display:grid;grid-template-columns:165px 1fr;gap:12px;">
          <div style="display:flex;flex-direction:column;gap:4px;">${slotList}</div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;gap:6px;">
              <input id="ov-slot-name" type="text" value="${slot.name}" style="flex:1;padding:5px 8px;border-radius:5px;border:1px solid rgba(255,255,255,0.2);background:#071218;color:#fff;font:11px system-ui;" />
              <button id="ov-slot-dup" type="button" style="padding:5px 9px;border-radius:5px;border:1px solid #38bdf8;background:rgba(56,189,248,0.14);color:#7dd3fc;font:700 10px ui-monospace,monospace;cursor:pointer;">Duplicate</button>
              <button id="ov-slot-del" type="button" style="padding:5px 9px;border-radius:5px;border:1px solid #ff5d6c;background:rgba(255,93,108,0.14);color:#ff9ba4;font:700 10px ui-monospace,monospace;cursor:pointer;">Reset</button>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              ${mkSel("ov-op", "OPERATOR", OPERATORS.map((o) => ({ v: o, n: o })), slot.operator)}
              ${mkSel("ov-pri", "PRIMARY", ["kestrel", "viper45", "trench", "obsidian", "longwake", "vanguard"].map((w) => ({ v: w, n: w.toUpperCase() })), slot.primary)}
              ${mkSel("ov-tac", "TACTICAL", TACTICALS.map((t) => ({ v: t.id, n: t.name })), slot.tactical)}
              ${mkSel("ov-let", "LETHAL (RB / G)", LETHALS.map((l) => ({ v: l.id, n: l.name })), slot.lethal)}
              ${mkSel("ov-fu", "FIELD UPGRADE", FIELD_UPGRADES.map((f) => ({ v: f.id, n: `${f.name}` })), slot.fieldUpgrade)}
              ${mkSel("ov-perk", "STARTING PERK", [{ v: "iron", n: "Juggernog" }, { v: "pulse", n: "Quick Revive" }, { v: "rapid", n: "Speed Cola" }, { v: "slipstream", n: "Stamin-Up" }], slot.startingPerk)}
            </div>
            <button id="ov-slot-save" type="button" style="align-self:flex-start;padding:7px 14px;border:0;border-radius:6px;background:#d5ae58;color:#0c1216;font:800 11px ui-monospace,monospace;cursor:pointer;">Save & Equip Slot ${slot.id}</button>
          </div>
        </div>
      `;
    } else if (activeTab === "consumables") {
      const gums = CONSUMABLES.filter((g) => g.tier === gumTier).map((g) =>
        `<div style="display:flex;flex-direction:column;align-items:center;padding:10px;border-radius:8px;background:rgba(255,255,255,0.04);border:1px solid ${g.color};text-align:center;">
          <div style="width:46px;height:46px;border-radius:50%;background:radial-gradient(circle at 30% 30%, #fff, ${g.color} 55%, #111);border:2px solid ${g.color};box-shadow:0 0 12px ${g.color}66;margin-bottom:6px;"></div>
          <div style="font:800 11px system-ui;color:#fff;">${g.name}</div>
          <div style="font:400 9px system-ui;color:#a9bdc4;margin-top:2px;">${g.desc}</div>
        </div>`
      ).join("");
      bodyHtml = `
        <div style="display:flex;gap:8px;margin-bottom:10px;">
          <button type="button" data-gtier="classic" style="padding:5px 12px;border-radius:999px;border:1px solid #4ade80;background:${gumTier === "classic" ? "rgba(74,222,128,0.22)" : "transparent"};color:#86efac;font:800 10px ui-monospace,monospace;cursor:pointer;">CLASSIC</button>
          <button type="button" data-gtier="mega" style="padding:5px 12px;border-radius:999px;border:1px solid #c084fc;background:${gumTier === "mega" ? "rgba(192,132,252,0.22)" : "transparent"};color:#e9d5ff;font:800 10px ui-monospace,monospace;cursor:pointer;">MEGA</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(135px,1fr));gap:10px;">${gums}</div>
      `;
    } else {
      const ch = buildWeeklyChallenges(stats);
      const chRows = ch.map((c) => {
        const pct = Math.min(100, (c.current / c.goal) * 100);
        return `<div style="padding:6px 8px;border-radius:6px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);margin-bottom:5px;">
          <div style="display:flex;justify-content:space-between;font:700 10px system-ui;"><span>${c.title}</span><span style="color:#7ef0d2;">${c.current}/${c.goal} · +${c.xpReward} XP</span></div>
          <div style="height:5px;border-radius:3px;background:rgba(255,255,255,0.12);overflow:hidden;margin-top:4px;"><div style="width:${pct.toFixed(0)}%;height:100%;background:linear-gradient(90deg,#2ecc71,#7ef0d2);"></div></div>
        </div>`;
      }).join("");

      const track = PRESTIGE_MILESTONES.map((m) =>
        `<div style="flex:1;padding:6px 4px;border-radius:6px;text-align:center;border:1px solid ${rp.rank >= m.level ? "#d5ae58" : "rgba(255,255,255,0.14)"};background:${rp.rank >= m.level ? "rgba(213,174,88,0.18)" : "rgba(255,255,255,0.03)"};">
          <div style="font:900 11px ui-monospace,monospace;color:${rp.rank >= m.level ? "#f6e3a8" : "#9aa8b0"};">LV ${m.level}</div>
          <div style="font:400 8px system-ui;color:#b8c8cf;">${m.reward}</div>
        </div>`
      ).join("");

      const mapMast = ["umbra-9", "kino", "five", "ascension", "moon", "the-giant"].map((mid) => {
        const mm = computeMapMastery(mid, stats.maxRound);
        return `<span style="padding:3px 7px;border-radius:4px;border:1px solid rgba(126,240,210,0.3);font:700 9px ui-monospace,monospace;color:#b8f5e6;">${mid.toUpperCase()}: ${mm.tier}</span>`;
      }).join("");

      const cardsHtml = CALLING_CARDS.map((cc) =>
        `<div style="flex:1;padding:6px 8px;border-radius:5px;background:${cc.bg};opacity:${ps.prestige >= cc.minPrestige ? 1 : 0.4};font:700 9px ui-monospace,monospace;border:1px solid rgba(255,255,255,0.2);">${ps.prestige >= cc.minPrestige ? "" : "🔒 "}${cc.name}</div>`
      ).join("");
      const emHtml = PLAYER_EMBLEMS.map((em) =>
        `<span style="padding:4px 8px;border-radius:5px;border:1px solid #d5ae58;opacity:${ps.prestige >= em.minPrestige ? 1 : 0.35};font:700 11px system-ui;">${em.symbol} ${em.name}</span>`
      ).join("");

      const canPrestige = rp.rank >= 50 && ps.prestige < PRESTIGE_MAX;
      bodyHtml = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
          <div style="font:900 13px ui-monospace,monospace;color:#d5ae58;">PRESTIGE ${ps.prestige}/${PRESTIGE_MAX} · LEVEL ${rp.rank}/50 (${rp.title})</div>
          <button id="ov-prestige-btn" type="button" ${canPrestige ? "" : "disabled"} style="padding:6px 12px;border:0;border-radius:6px;background:${canPrestige ? "#d5ae58" : "rgba(255,255,255,0.12)"};color:${canPrestige ? "#0c1216" : "#778890"};font:800 10px ui-monospace,monospace;cursor:${canPrestige ? "pointer" : "not-allowed"};">${canPrestige ? "Enter Next Prestige" : "Prestige at Lv 50"}</button>
        </div>
        <div style="display:flex;gap:6px;margin-bottom:10px;">${track}</div>
        <div style="font:800 10px ui-monospace,monospace;color:#7ef0d2;margin-bottom:4px;">WEEKLY CHALLENGES · FEATURED BLUEPRINT: ${FEATURED_BLUEPRINT.name}</div>
        ${chRows}
        <div style="display:flex;gap:6px;margin-top:8px;">${cardsHtml}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">${emHtml}</div>
        <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:5px;">${mapMast}</div>
      `;
    }

    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid rgba(255,255,255,0.12);">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${tabBtn("gunsmith", "GUNSMITH & CAMOS")}
          ${tabBtn("loadouts", "10 LOADOUTS")}
          ${tabBtn("consumables", "CONSUMABLES")}
          ${tabBtn("prestige", "PRESTIGE & CHALLENGES")}
        </div>
        <button id="ov-close" type="button" style="width:30px;height:30px;border-radius:6px;border:1px solid rgba(255,255,255,0.28);background:rgba(255,255,255,0.08);color:#fff;font:800 18px/1 system-ui;cursor:pointer;">×</button>
      </div>
      ${bodyHtml}
    `;

    box.querySelector<HTMLButtonElement>("#ov-close")!.onclick = () => backdrop.remove();
    box.querySelectorAll<HTMLButtonElement>("button[data-otab]").forEach((b) => {
      b.onclick = () => { activeTab = (b.dataset.otab as OverhaulTab) || "gunsmith"; render(); };
    });
    box.querySelectorAll<HTMLSelectElement>("select[data-aslot]").forEach((sel) => {
      sel.onchange = () => {
        slot.attachments[sel.dataset.aslot as AttachmentSlot] = sel.value;
        saveSlots(storage, slots);
        render();
      };
    });
    box.querySelectorAll<HTMLButtonElement>("button[data-camo]").forEach((b) => {
      b.onclick = () => {
        slot.camo = (b.dataset.camo as any) || "default";
        saveSlots(storage, slots);
        render();
      };
    });
    box.querySelectorAll<HTMLButtonElement>("button[data-slotidx]").forEach((b) => {
      b.onclick = () => { activeSlotIdx = Number(b.dataset.slotidx) || 0; render(); };
    });
    box.querySelectorAll<HTMLButtonElement>("button[data-gtier]").forEach((b) => {
      b.onclick = () => { gumTier = (b.dataset.gtier as "classic" | "mega") || "classic"; render(); };
    });

    const saveBtn = box.querySelector<HTMLButtonElement>("#ov-slot-save");
    if (saveBtn) {
      saveBtn.onclick = () => {
        slot.name = (box.querySelector<HTMLInputElement>("#ov-slot-name")?.value || slot.name).slice(0, 28);
        slot.operator = box.querySelector<HTMLSelectElement>("#ov-op")?.value || slot.operator;
        slot.primary = box.querySelector<HTMLSelectElement>("#ov-pri")?.value || slot.primary;
        slot.tactical = (box.querySelector<HTMLSelectElement>("#ov-tac")?.value as any) || slot.tactical;
        slot.lethal = (box.querySelector<HTMLSelectElement>("#ov-let")?.value as any) || slot.lethal;
        slot.fieldUpgrade = (box.querySelector<HTMLSelectElement>("#ov-fu")?.value as any) || slot.fieldUpgrade;
        slot.startingPerk = box.querySelector<HTMLSelectElement>("#ov-perk")?.value || slot.startingPerk;
        saveSlots(storage, slots);
        host.onSelectPrimary(slot.primary);
        render();
      };
    }
    const dupBtn = box.querySelector<HTMLButtonElement>("#ov-slot-dup");
    if (dupBtn) {
      dupBtn.onclick = () => {
        const nextIdx = (activeSlotIdx + 1) % 10;
        slots[nextIdx] = { ...JSON.parse(JSON.stringify(slot)), id: nextIdx + 1, name: `${slot.name} Copy`.slice(0, 28) };
        saveSlots(storage, slots);
        activeSlotIdx = nextIdx;
        render();
      };
    }
    const delBtn = box.querySelector<HTMLButtonElement>("#ov-slot-del");
    if (delBtn) {
      delBtn.onclick = () => {
        const fresh = defaultLoadoutSlots()[activeSlotIdx]!;
        slots[activeSlotIdx] = fresh;
        saveSlots(storage, slots);
        render();
      };
    }
    const pBtn = box.querySelector<HTMLButtonElement>("#ov-prestige-btn");
    if (pBtn && !pBtn.disabled) {
      pBtn.onclick = () => {
        ps = performPrestige(ps, rp.rank);
        savePrestige(storage, ps);
        host.onApplyPrestigeReset(ps);
        render();
      };
    }
  };

  render();
  document.body.appendChild(backdrop);
}
