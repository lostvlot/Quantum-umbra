import { LORE, WEAPONS, levelFromXp } from "../game/catalog";
import { collectMapMarkers, mapLegendLines } from "../game/markers";
import { DOORS, ROOMS, STATIONS, doorCenter } from "../game/map";
import { armorSegments } from "../game/armor";
import type { SaveData } from "../game/persistence";
import { keyLabel, padLabel, type BindingMap, type GameAction } from "../game/bindings";
import type { GameSnapshot, QualityPreset } from "../game/types";
import {
  BUILD_BADGE,
  formatDiagnosticHtml,
  type GamepadApiSnapshot,
  type GamepadDebugSnapshot,
  type LookAxisMode,
} from "../input/controls";

export interface OverlaySettings {
  sensitivity?: number;
  controllerSensitivity?: number;
  aimSensitivity?: number;
  quality?: QualityPreset;
  muted?: boolean;
  musicVolume?: number;
  sfxVolume?: number;
  sprintToggle?: boolean;
  invertLookY?: boolean;
  swapSticks?: boolean;
  lookAxisMode?: LookAxisMode;
  stickScale?: number;
  buttonScale?: number;
  reducedMotion?: boolean;
  bindings?: BindingMap;
}

export class Overlay {
  readonly root: HTMLElement;
  onStart: (() => void) | null = null;
  onResume: (() => void) | null = null;
  onRestart: (() => void) | null = null;
  onScan: (() => void) | null = null;
  onMaps: (() => void) | null = null;
  onCoop: (() => void) | null = null;
  onHost: (() => void) | null = null;
  onJoin: (() => void) | null = null;
  onBrowse: (() => void) | null = null;
  onCopyInvite: (() => void) | null = null;
  onPickMap: ((id: string) => void) | null = null;
  onSettings: ((partial: OverlaySettings) => void) | null = null;
  onResetSettings: (() => void) | null = null;
  onBindKeyboard: ((action: GameAction) => void) | null = null;
  onBindGamepad: ((action: Exclude<GameAction, "forward" | "back" | "left" | "right">) => void) | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.root.innerHTML = this.template();
    this.root.querySelector("#btn-deploy")?.addEventListener("click", () => this.onStart?.());
    this.root.querySelector("#btn-resume")?.addEventListener("click", () => this.onResume?.());
    this.root.querySelector("#btn-restart")?.addEventListener("click", () => this.onRestart?.());
    this.root.querySelector("#btn-again")?.addEventListener("click", () => this.onRestart?.());
    this.root.querySelector("#btn-pause")?.addEventListener("click", () => this.showPause(true));
    this.root.querySelector("#btn-scan")?.addEventListener("click", () => this.onScan?.());
    this.root.querySelector("#btn-maps")?.addEventListener("click", () => this.onMaps?.());
    this.root.querySelector("#btn-coop")?.addEventListener("click", () => this.onCoop?.());
    this.root.querySelector("#btn-host")?.addEventListener("click", () => this.onHost?.());
    this.root.querySelector("#btn-join")?.addEventListener("click", () => this.onJoin?.());
    this.root.querySelector("#btn-browse")?.addEventListener("click", () => this.onBrowse?.());
    this.root.querySelector("#btn-reset-settings")?.addEventListener("click", () => this.onResetSettings?.());
    this.root.querySelector("#btn-pause-invite")?.addEventListener("click", () => this.onCoop?.());
    this.root.querySelector("#btn-scan-pause")?.addEventListener("click", () => this.onScan?.());
    this.bindRange("#sens", (v) => this.onSettings?.({ sensitivity: v }));
    this.bindRange("#sens-pause", (v) => this.onSettings?.({ sensitivity: v }));
    this.bindRange("#ctrl-sens", (v) => this.onSettings?.({ controllerSensitivity: v }));
    this.bindRange("#aim-sens", (v) => this.onSettings?.({ aimSensitivity: v }));
    this.bindRange("#music-vol", (v) => this.onSettings?.({ musicVolume: v }));
    this.bindRange("#sfx-vol", (v) => this.onSettings?.({ sfxVolume: v }));
    this.bindRange("#stick-scale", (v) => this.onSettings?.({ stickScale: v }));
    this.bindRange("#btn-scale", (v) => this.onSettings?.({ buttonScale: v }));
    this.bindCheck("#reduced-motion", (v) => this.onSettings?.({ reducedMotion: v }));
    this.root.querySelectorAll<HTMLButtonElement>("[data-bind-key]").forEach((btn) => {
      btn.addEventListener("click", () => this.onBindKeyboard?.(btn.dataset.bindKey as GameAction));
    });
    this.root.querySelectorAll<HTMLButtonElement>("[data-bind-pad]").forEach((btn) => {
      btn.addEventListener("click", () => this.onBindGamepad?.(btn.dataset.bindPad as Exclude<GameAction, "forward" | "back" | "left" | "right">));
    });
    this.root.querySelector("#quality")?.addEventListener("change", (e) => {
      this.onSettings?.({ quality: (e.target as HTMLSelectElement).value as QualityPreset });
    });
    this.bindCheck("#mute", (v) => this.onSettings?.({ muted: v }));
    this.bindCheck("#sprint-toggle", (v) => this.onSettings?.({ sprintToggle: v }));
    this.bindCheck("#sprint-toggle-pause", (v) => this.onSettings?.({ sprintToggle: v }));
    this.bindCheck("#invert-look", (v) => this.onSettings?.({ invertLookY: v }));
    this.bindCheck("#invert-look-pause", (v) => this.onSettings?.({ invertLookY: v }));
    this.bindCheck("#swap-sticks", (v) => this.onSettings?.({ swapSticks: v }));
    this.bindCheck("#swap-sticks-pause", (v) => this.onSettings?.({ swapSticks: v }));
    this.bindSelect("#look-axes", (v) => this.onSettings?.({ lookAxisMode: v as LookAxisMode }));
    this.bindSelect("#look-axes-pause", (v) => this.onSettings?.({ lookAxisMode: v as LookAxisMode }));
  }

  applySave(save: SaveData): void {
    this.setRange("#sens", save.settings.sensitivity);
    this.setRange("#sens-pause", save.settings.sensitivity);
    this.setRange("#ctrl-sens", save.settings.controllerSensitivity);
    this.setRange("#aim-sens", save.settings.aimSensitivity);
    this.setRange("#music-vol", save.settings.musicVolume);
    this.setRange("#sfx-vol", save.settings.sfxVolume);
    this.setRange("#stick-scale", save.settings.stickScale);
    this.setRange("#btn-scale", save.settings.buttonScale);
    this.setCheck("#reduced-motion", save.settings.reducedMotion);
    this.renderBindings(save.settings.bindings);
    const quality = this.root.querySelector<HTMLSelectElement>("#quality");
    if (quality) quality.value = save.settings.quality;
    this.setCheck("#mute", save.settings.muted);
    this.setCheck("#sprint-toggle", save.settings.sprintToggle);
    this.setCheck("#sprint-toggle-pause", save.settings.sprintToggle);
    this.setCheck("#invert-look", save.settings.invertLookY);
    this.setCheck("#invert-look-pause", save.settings.invertLookY);
    this.setCheck("#swap-sticks", save.settings.swapSticks);
    this.setCheck("#swap-sticks-pause", save.settings.swapSticks);
    this.setSelect("#look-axes", save.settings.lookAxisMode);
    this.setSelect("#look-axes-pause", save.settings.lookAxisMode);
    const rec = this.root.querySelector("#records");
    if (rec) {
      rec.textContent = `Level ${save.level}  ·  Best round ${save.bestRound}  ·  Best score ${save.bestScore}  ·  Kills ${save.totalKills}`;
    }
    const lore = this.root.querySelector("#lore-list");
    if (lore) {
      lore.replaceChildren();
      if (!save.lore.length) {
        const empty = document.createElement("li");
        empty.textContent = "No slates recovered yet.";
        lore.appendChild(empty);
      } else {
        for (const id of save.lore) {
          const item = document.createElement("li");
          const title = document.createElement("strong");
          title.textContent = LORE[id]?.title ?? id;
          item.append(title, document.createTextNode(` — ${LORE[id]?.body ?? ""}`));
          lore.appendChild(item);
        }
      }
    }
  }

  showMenu(show: boolean): void {
    this.toggle("#menu", show);
  }

  renderMapSelect(cards: Array<{ id: string; name: string; rooms: number; traps: number }>, selected: string): void {
    const root = this.root.querySelector("#map-select");
    if (!root) return;
    root.classList.remove("hidden");
    root.innerHTML = cards
      .map(
        (card) =>
          `<button type="button" class="map-card${card.id === selected ? " on" : ""}" data-map="${card.id}"><strong>${card.name}</strong><span>${card.rooms} rooms · ${card.traps} ${card.traps === 1 ? "trap" : "traps"}</span></button>`,
      )
      .join("");
    root.querySelectorAll<HTMLButtonElement>("[data-map]").forEach((btn) => {
      btn.addEventListener("click", () => this.onPickMap?.(btn.dataset.map ?? "umbra-9"));
    });
  }

  setCoopStatus(text: string): void {
    const box = this.root.querySelector("#coop-box");
    box?.classList.remove("hidden");
    const el = this.root.querySelector("#coop-status");
    if (el) el.textContent = text;
  }

  showPause(show: boolean): void {
    this.toggle("#pause", show);
  }

  showDead(show: boolean, snap?: GameSnapshot, save?: SaveData): void {
    this.toggle("#dead", show);
    if (show && snap) {
      const el = this.root.querySelector("#dead-stats");
      if (el) {
        el.textContent = `Round ${snap.round}  ·  Score ${snap.score}  ·  Kills ${snap.player.kills}  ·  Headshots ${snap.player.headshots}`;
      }
      if (save) this.applySave(save);
    }
  }

  showHud(show: boolean): void {
    this.toggle("#hud", show);
    this.toggle("#touch", show);
  }

  syncGamepad(debug: GamepadDebugSnapshot, tucked: boolean, api: GamepadApiSnapshot): void {
    const pill = this.root.querySelector("#pad-pill");
    if (pill) {
      pill.classList.toggle("hidden", !debug.connected);
      pill.textContent = debug.connected ? `Controller  ${shortName(debug.name)}` : "";
    }
    this.root.querySelector("#touch")?.classList.toggle("tucked", tucked);
    this.root.classList.toggle("gamepad-touch-tucked", tucked);
    const mappingLabel = debug.connected ? (debug.mapping ? debug.mapping : '""') : "—";
    const nameLabel = debug.connected ? debug.name : "No controller connected";
    const live = formatDiagnosticHtml(debug, api);
    if (this.hudCache.get("pad-live") !== live) {
      this.hudCache.set("pad-live", live);
      for (const el of this.root.querySelectorAll(".pad-live")) el.innerHTML = live;
    }
    for (const el of this.root.querySelectorAll(".pad-name")) {
      if (el.textContent !== nameLabel) el.textContent = nameLabel;
    }
    for (const el of this.root.querySelectorAll(".pad-mapping")) {
      if (el.textContent !== mappingLabel) el.textContent = mappingLabel;
    }
    for (const el of this.root.querySelectorAll(".pad-hint")) el.textContent = api.envHint;
  }

  update(snap: GameSnapshot, fps: number): void {
    const p = snap.player;
    this.set("#hp", `${Math.ceil(p.health)}`);
    const hpBar = this.root.querySelector<HTMLElement>("#hp-bar");
    if (hpBar) hpBar.style.width = `${Math.max(0, Math.min(100, (p.health / Math.max(1, p.maxHealth)) * 100))}%`;
    this.root.querySelector("#hud")?.classList.toggle("low-health", p.health <= 30);
    const segs = armorSegments(p.armor, p.armorMax);
    for (let i = 0; i < 3; i++) {
      const seg = this.root.querySelector<HTMLElement>(`#armor-${i}`);
      if (seg) seg.style.width = `${Math.round((segs[i] ?? 0) * 100)}%`;
    }
    this.set("#armor-tier", p.armorTier > 0 ? `ARMOR ${p.armorTier}` : "NO ARMOR");
    this.root.querySelector("#armor-wrap")?.classList.toggle("broken", p.armorBrokenT > 0);
    this.set("#pts", `${p.points}`);
    this.set("#round", snap.phase === "intermission" ? `${snap.round} · ${Math.ceil(snap.intermissionT)}s` : `${snap.round}`);
    this.set("#left", `${snap.remaining}`);
    const gun = p.weapons[p.slot];
    if (gun) {
      const def = WEAPONS[gun.id];
      this.set("#ammo", `${gun.mag} / ${gun.reserve}`);
      const tier = gun.forgeTier ?? (gun.upgraded ? 1 : 0);
      this.set("#gun", `${def.name}${tier > 0 ? ` PaP ${tier}` : ""}`);
    } else {
      this.set("#ammo", "—");
      this.set("#gun", "Unarmed");
    }
    this.set("#perks", p.perks.length ? p.perks.join(" · ") : "no lattice");
    const hint = this.root.querySelector("#hint");
    if (hint) hint.textContent = snap.hint ? snap.hint.label : "";
    const msg = this.root.querySelector("#banner");
    if (msg) {
      msg.textContent = snap.messageT > 0 ? snap.message : snap.event !== "none" ? snap.event.toUpperCase() : "";
    }
    const feed = this.root.querySelector("#feed");
    if (feed) {
      const kills = snap.fx.filter((f) => f.kind === "kill" && f.text).map((f) => f.text);
      if (kills.length) feed.textContent = kills[kills.length - 1] ?? "";
    }
    const hit = this.root.querySelector("#hitmark");
    if (hit) {
      const hs = snap.fx.some((f) => f.kind === "headshot");
      const h = snap.fx.some((f) => f.kind === "hit" || f.kind === "headshot");
      hit.className = h ? (hs ? "on head" : "on") : "";
    }
    const hurt = this.root.querySelector("#hurt");
    if (hurt) hurt.classList.toggle("on", p.hurtT > 0);
    this.set("#fps", `${Math.round(fps)}`);
    const activeGun = snap.player.weapons[snap.player.slot];
    const empty = Boolean(activeGun && activeGun.mag <= 0 && activeGun.reserve <= 0);
    const ammoHint = this.root.querySelector("#ammo-hint");
    if (ammoHint) {
      ammoHint.classList.toggle("hidden", !empty);
      ammoHint.textContent = empty ? "OUT OF AMMO — Knife (R3/LB) or Buy/Repair" : "";
    }
    const stam = this.root.querySelector<HTMLElement>("#stam");
    if (stam) stam.style.width = `${Math.round(p.stamina * 100)}%`;
  }

  flashLevel(xp: number): void {
    this.set("#level", `LV ${levelFromXp(xp)}`);
  }

  drawMinimap(snap: GameSnapshot): void {
    const canvas = this.root.querySelector<HTMLCanvasElement>("#minimap");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(6, 12, 16, 0.72)";
    ctx.fillRect(0, 0, w, h);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const room of ROOMS) {
      minX = Math.min(minX, room.minX);
      maxX = Math.max(maxX, room.maxX);
      minZ = Math.min(minZ, room.minZ);
      maxZ = Math.max(maxZ, room.maxZ);
    }
    const pad = 6;
    const sx = (w - pad * 2) / (maxX - minX);
    const sz = (h - pad * 2) / (maxZ - minZ);
    const scale = Math.min(sx, sz);
    const ox = (w - (maxX - minX) * scale) / 2;
    const oz = (h - (maxZ - minZ) * scale) / 2;
    const X = (x: number) => ox + (x - minX) * scale;
    const Z = (z: number) => oz + (z - minZ) * scale;
    for (const room of ROOMS) {
      if (room.id === "secret" && !snap.chamberOpen) continue;
      ctx.strokeStyle = "rgba(180, 210, 214, 0.55)";
      ctx.lineWidth = 1;
      ctx.strokeRect(X(room.minX), Z(room.minZ), (room.maxX - room.minX) * scale, (room.maxZ - room.minZ) * scale);
    }
    for (const door of DOORS) {
      const state = snap.doors.find((d) => d.id === door.id);
      const c = doorCenter(door);
      ctx.fillStyle = state?.open ? "#7ef0d2" : "#ff6b6b";
      ctx.fillRect(X(c.x) - 2, Z(c.z) - 2, 4, 4);
    }
    const pulse = 0.55 + 0.45 * Math.sin(snap.time * 6);
    for (const marker of collectMapMarkers(snap)) {
      ctx.fillStyle = marker.color;
      ctx.globalAlpha = marker.pulse ? pulse : 0.95;
      ctx.beginPath();
      ctx.arc(X(marker.x), Z(marker.z), marker.kind === "barricade" ? 2.6 : 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.font = "bold 7px monospace";
    ctx.textAlign = "center";
    for (const st of STATIONS) {
      if (st.kind === "reliquary" && st.roomId !== snap.reliquaryRoom) continue;
      if (st.kind === "power" || st.kind === "armor" || st.kind === "exo" || st.kind === "reliquary" || st.kind === "forge") {
        const tag = st.kind === "power" ? "PWR" : st.kind === "armor" ? "ARM" : st.kind === "exo" ? "EXO" : st.kind === "reliquary" ? "BOX" : "PAP";
        ctx.fillStyle = st.kind === "reliquary" ? "#44f0ff" : st.kind === "exo" ? "#a6ff68" : "#ffe080";
        ctx.fillText(tag, X(st.x), Z(st.z) - 4);
      }
    }
    ctx.fillStyle = "#ff4444";
    for (const e of snap.enemies) { if (e.alive) ctx.fillRect(X(e.x) - 1.5, Z(e.z) - 1.5, 3, 3); }
    const px = X(snap.player.x);
    const pz = Z(snap.player.z);
    const yaw = snap.player.yaw;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(px - Math.sin(yaw) * 6, pz - Math.cos(yaw) * 6);
    ctx.lineTo(px - Math.sin(yaw + 2.5) * 4, pz - Math.cos(yaw + 2.5) * 4);
    ctx.lineTo(px - Math.sin(yaw - 2.5) * 4, pz - Math.cos(yaw - 2.5) * 4);
    ctx.closePath();
    ctx.fill();
  }

  private bindRange(sel: string, set: (v: number) => void): void {
    this.root.querySelector(sel)?.addEventListener("input", (e) => {
      set(Number((e.target as HTMLInputElement).value));
    });
  }

  private bindCheck(sel: string, set: (v: boolean) => void): void {
    this.root.querySelector(sel)?.addEventListener("change", (e) => {
      set((e.target as HTMLInputElement).checked);
    });
  }

  private bindSelect(sel: string, set: (v: string) => void): void {
    this.root.querySelector(sel)?.addEventListener("change", (e) => {
      set((e.target as HTMLSelectElement).value);
    });
  }

  private setRange(sel: string, value: number): void {
    const el = this.root.querySelector<HTMLInputElement>(sel);
    if (el) el.value = String(value);
  }

  private setCheck(sel: string, value: boolean): void {
    const el = this.root.querySelector<HTMLInputElement>(sel);
    if (el) el.checked = value;
  }

  private setSelect(sel: string, value: string): void {
    const el = this.root.querySelector<HTMLSelectElement>(sel);
    if (el) el.value = value;
  }

  renderBindings(bindings: BindingMap): void {
    const root = this.root.querySelector("#bind-list");
    if (!root) return;
    const keys = (Object.keys(bindings.keyboard) as GameAction[])
      .map((action) => `<button type="button" data-bind-key="${action}">${action}: ${keyLabel(bindings.keyboard[action])}</button>`)
      .join("");
    const pads = (Object.keys(bindings.gamepad) as Array<keyof BindingMap["gamepad"]>)
      .map((action) => `<button type="button" data-bind-pad="${action}">${action}: ${padLabel(bindings.gamepad[action])}</button>`)
      .join("");
    root.innerHTML = `${keys}${pads}`;
    root.querySelectorAll<HTMLButtonElement>("[data-bind-key]").forEach((btn) => {
      btn.addEventListener("click", () => this.onBindKeyboard?.(btn.dataset.bindKey as GameAction));
    });
    root.querySelectorAll<HTMLButtonElement>("[data-bind-pad]").forEach((btn) => {
      btn.addEventListener("click", () => this.onBindGamepad?.(btn.dataset.bindPad as Exclude<GameAction, "forward" | "back" | "left" | "right">));
    });
  }

  setBindHint(text: string): void {
    const help = this.root.querySelector("#bind-list")?.parentElement?.querySelector(".help");
    if (help) help.textContent = text;
  }

  private hudCache = new Map<string, string>();

  private set(id: string, text: string): void {
    const key = id.startsWith("#") ? id : `#${id}`;
    if (this.hudCache.get(key) === text) return;
    this.hudCache.set(key, text);
    const el = this.root.querySelector(key);
    if (el) el.textContent = text;
  }

  private toggle(sel: string, show: boolean): void {
    this.root.querySelector(sel)?.classList.toggle("hidden", !show);
  }

  private controllerPanel(kind: "menu" | "pause"): string {
    const pauseControls =
      kind === "pause"
        ? `
        <label>Look sensitivity <input id="sens-pause" type="range" min="0.4" max="2.2" step="0.05" value="1" /></label>
        <label><input id="sprint-toggle-pause" type="checkbox" /> Sprint toggle</label>`
        : "";
    const suffix = kind === "pause" ? "-pause" : "";
    return `
      <div class="controller-panel">
        <p class="pad-status"><span class="pad-name">No controller</span> · <button id="btn-scan${suffix}" class="btn-scan" type="button">Scan</button></p>
        <details class="pad-diag">
          <summary>Controller Diagnostics</summary>
        <p class="pad-kicker">Controller <span class="build-badge">${BUILD_BADGE}</span></p>
        <p class="pad-meta"><span class="pad-name">No controller connected</span> · mapping <span class="pad-mapping">—</span></p>
        <p class="pad-live">Press Scan, then tap any GameSir button.</p>
        <p class="pad-hint">On iPhone, open this game in Safari or Chrome, not an in-app browser. GameSir works best in Xbox, PlayStation, or MFi Bluetooth mode.</p>
        <p class="pad-tip">Xbox, PlayStation, GameSir, MFi, and generic HID/USB pads use the browser Gamepad API. If look is stuck or dead, try Right Stick Axes 2/5 or 3/4. A / Cross or Menu / Options starts from this screen.</p>
        <p class="pad-legend">LS move · RS look · RT/R2 fire · LT/L2 aim · A/Cross jump · B/Circle slide · X/Square interact/reload · Y/Triangle swap · L3 sprint · LB knife · RB grenade · R3 crouch · Menu/Options pause</p>
        ${pauseControls}
        <label>Right Stick Axes
          <select id="look-axes${suffix}">
            <option value="auto">Auto (2/3)</option>
            <option value="23">2/3</option>
            <option value="25">2/5</option>
            <option value="34">3/4</option>
          </select>
        </label>
        <label><input id="invert-look${suffix}" type="checkbox" /> Invert look Y</label>
        <label><input id="swap-sticks${suffix}" type="checkbox" /> Swap sticks</label>
        </details>
      </div>
    `;
  }

  private template(): string {
    return `
      <div id="rotate">Rotate to landscape to deploy.</div>
      <div id="menu" class="panel">
        <p class="eyebrow">Helion Continuity Bureau  ·  Site Umbra-9</p>
        <p class="build-badge menu-badge">${BUILD_BADGE}</p>
        <div class="title-emblem" aria-hidden="true">◇</div>
        <h1>PROJECT QUANTUM UMBRA</h1>
        <div class="title-rule"><span></span><i>◆</i><span></span></div>
        <h2>THE INFINITE DEAD</h2>
        <div class="title-rule"><span></span><i>◆</i><span></span></div>
        <p class="blurb">Hold the abandoned Vesper Deep Complex. Restore power, unseal the Reliquary, and survive the Hollowed.</p>
        <p id="records" class="records"></p>
        <button id="btn-deploy" type="button" style="border:1.5px solid #ff4d5a;background:rgba(190,34,48,0.88);color:#fff;">Play</button>
        <button id="btn-maps" type="button" style="border:1.5px solid #35d0ba;background:rgba(18,74,68,0.72);color:#d7fff8;">Map Select</button>
        <button id="btn-host" type="button" style="border:1px solid #5d9ee6;background:rgba(24,52,88,0.68);color:#dcebff;">Host Game</button>
        <button id="btn-join" type="button" style="border:1px solid #5d9ee6;background:rgba(24,52,88,0.68);color:#dcebff;">Join Game</button>
        <button id="btn-browse" type="button" style="border:1px solid #5d9ee6;background:rgba(24,52,88,0.68);color:#dcebff;">Available Games</button>
        <button id="btn-coop" type="button" style="border:1px solid #5d9ee6;background:rgba(24,52,88,0.68);color:#dcebff;">Co-op Lobby</button>
        <button id="btn-download-tar-inline" type="button" style="border:1.5px solid #d5ae58;background:rgba(213,174,88,0.18);color:#f6e3a8;">Download Tar File</button>
        <div id="map-select" class="map-select hidden"></div>
        ${this.controllerPanel("menu")}
        <div class="settings">
          <label>Look sensitivity <input id="sens" type="range" min="0.4" max="2.2" step="0.05" value="1" /></label>
          <label>Graphics
            <select id="quality">
              <option value="low">Low</option>
              <option value="balanced" selected>Balanced</option>
              <option value="high">High</option>
            </select>
          </label>
          <label><input id="mute" type="checkbox" /> Mute</label>
          <label><input id="sprint-toggle" type="checkbox" /> Sprint toggle</label>
          <label>Controller sensitivity <input id="ctrl-sens" type="range" min="0.4" max="2.2" step="0.05" value="1" /></label>
          <label>Aim sensitivity <input id="aim-sens" type="range" min="0.3" max="1.4" step="0.02" value="0.72" /></label>
          <label>Music <input id="music-vol" type="range" min="0" max="1" step="0.05" value="0.55" /></label>
          <label>Sound effects <input id="sfx-vol" type="range" min="0" max="1" step="0.05" value="0.85" /></label>
          <label>Joystick size <input id="stick-scale" type="range" min="0.8" max="1.4" step="0.05" value="1" /></label>
          <label>Button size <input id="btn-scale" type="range" min="0.85" max="1.4" step="0.05" value="1" /></label>
          <label><input id="reduced-motion" type="checkbox" /> Reduced motion</label>
          <button id="btn-reset-settings" type="button">Restore Defaults</button>
        </div>
        <details>
          <summary>Controls and keybindings</summary>
          <div id="bind-list" class="bind-list"></div>
          <p class="help">Tap a binding, then press the new key or controller button. Conflicting assignments are rejected.</p>
        </details>
        <details>
          <summary>Loadout</summary>
          <p class="help">Start with the Kestrel-9. Buy wall weapons, Reliquary rolls, perks, armor tiers, and four Pack-a-Punch levels during a match.</p>
        </details>
        <details>
          <summary>Recovered slates</summary>
          <ul id="lore-list"></ul>
        </details>
        <p class="help">iPhone: left stick move, drag right to look, Fire / Aim / Reload / Jump / Slide / Use / Swap / Knife / Run. Desktop: WASD, mouse, click, R, E, C slide, V knife, Shift, Space, 1-2, Esc. Controller: A jump, B slide, X interact/reload, Y swap, RT fire, LT aim.</p>
      </div>
      <div id="hud" class="hidden">
        <div class="top">
          <div><span class="k">ROUND</span> <span id="round">R1</span></div>
          <div><span class="k">LEFT</span> <span id="left">0</span></div>
          <div><span class="k">SALVAGE</span> <span id="pts">500</span></div>
          <div id="level">LV 1</div>
          <div id="pad-pill" class="pad-pill hidden"></div>
          <button id="btn-pause" type="button">II</button>
        </div>
        <div id="banner"></div>
        <div id="ammo-hint" class="hidden"></div>
        <canvas id="minimap" width="112" height="112"></canvas>
        <div id="feed"></div>
        <div id="cross">+</div>
        <div id="hitmark"></div>
        <div id="hurt"></div>
        <div class="bottom">
          <div class="vitals">
            <div><span class="k">HEALTH</span> <span id="hp">100</span><div class="bar health"><i id="hp-bar"></i></div></div>
            <div id="armor-wrap"><span class="k" id="armor-tier">NO ARMOR</span>
              <div class="armor-bars"><span><i id="armor-0"></i></span><span><i id="armor-1"></i></span><span><i id="armor-2"></i></span></div>
            </div>
            <div class="bar"><i id="stam"></i></div>
          </div>
          <div class="gunbox"><div id="gun">Kestrel-9</div><div id="ammo">12 / 84</div></div>
          <div id="hint"></div>
          <div id="perks"></div>
          <div id="fps" class="fps"></div>
        </div>
      </div>
      <div id="touch" class="hidden">
        <div id="look"></div>
        <div id="stick"><div id="knob"></div></div>
        <button id="btn-fire" type="button">FIRE</button>
        <button id="btn-ads" type="button">AIM</button>
        <button id="btn-reload" type="button">RLD</button>
        <button id="btn-jump" type="button">JMP</button>
        <button id="btn-use" type="button">USE</button>
        <button id="btn-swap" type="button">SWP</button>
        <button id="btn-sprint" type="button">RUN</button>
        <button id="btn-slide" type="button">SLIDE</button>
        <button id="btn-knife" type="button">KNIFE</button>
        <button id="btn-grenade" type="button">GREN</button>
      </div>
      <div id="pause" class="panel hidden">
        <h2>Paused <span class="build-badge">${BUILD_BADGE}</span></h2>
        <button id="btn-resume" type="button">Resume</button>
        <button id="btn-pause-settings" type="button">Settings</button>
        <button id="btn-restart" type="button">Restart</button>
        <button id="btn-pause-menu" type="button">Main Menu</button>
        <button id="btn-pause-invite" type="button">Send Invite</button>
        ${this.controllerPanel("pause")}
        <details class="map-legend">
          <summary>Map legend</summary>
          <ul>${mapLegendLines().map((line) => `<li>${line}</li>`).join("")}</ul>
          <p>Gold wall buys · Amber repair · Green power · Cyan glyphs · Blue perks · Purple Reliquary · Orange Forge · Red closed doors</p>
        </details>
      </div>
      <div id="dead" class="panel hidden">
        <h2 style="color:#ff5252;letter-spacing:0.12em;">YOU DIED</h2>
        <p id="dead-stats"></p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:10px;">
          <button id="btn-again" type="button">PLAY AGAIN</button>
          <button id="btn-dead-menu" type="button">MAIN MENU</button>
        </div>
      </div>
    `;
  }
}

function shortName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= 28) return trimmed || "Connected";
  return `${trimmed.slice(0, 26)}…`;
}
