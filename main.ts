import { CombatAudioEngine, type WeaponAudioClass } from "./audio/combatAudio";
import { openOverhaulModal } from "./ui/overhaulModal";
import { RightDock } from "./ui/rightDock";
import { openTarPinModal } from "./export/tarPinModal";
import { FREEMILK_BUNDLE_FILES } from "./export/freemilkBundleAssets";
import "./style.css";
import { Soundscape } from "./audio/soundscape";
import { RockSoundtrack } from "./audio/rockSoundtrack";
import { WoozyTransition } from "./render/woozyTransition";
import { LOADOUT_UNLOCKS, MAX_RANK, rankProgress, starterSalvageBonus, encodeProfileCode, decodeProfileCode } from "./game/progression";
import { triggerTarDownload } from "./export/tarExport";
import { GamepadMenuNav } from "./input/gamepadMenuNav";
import { applyMatchResult, defaultSave, loadSave, writeSave, type SaveData } from "./game/persistence";
import { assignGamepad, assignKeyboard, cloneBindings, type GameAction } from "./game/bindings";
import { LobbyDirectory } from "./net/lobbyDirectory";
import { GameSim } from "./game/sim";
import { Controls } from "./input/controls";
import { GameRenderer } from "./render/gameRenderer";
import { Overlay } from "./ui/overlay";
import type { QualityPreset } from "./game/types";
import { isMapId, mapCardStats, MAP_ID, type MapId } from "./game/map";
import { OpeningCinematic } from "./v2/cinematic/openingCinematic";
import { CinematicHud } from "./v2/cinematic/cinematicHud";
import { SurvivalSoundtrack } from "./v2/cinematic/survivalSoundtrack";
import { parseJoinParams } from "./v2/engine/multiplayer/protocol";
import { buildInviteUrl, parseLobbyInvite, type LobbyPublicState } from "./net/lobbyProtocol";
import { LobbySession } from "./net/lobbySession";
import { CoopLobbyScreen } from "./ui/coopLobby";
import { clampFrameDt, interpolatePeer, smoothFrameDt, type PeerPose } from "./game/frameClock";

const canvas = document.querySelector<HTMLCanvasElement>("#view");
const uiRoot = document.querySelector<HTMLElement>("#ui");
if (!canvas || !uiRoot) throw new Error("Missing root nodes");

function createSafeStorage(): { getItem(key: string): string | null; setItem(key: string, value: string): void } {
  const mem = new Map<string, string>();
  try {
    const ls = window.localStorage;
    const probe = "__umbra_storage_probe__";
    ls.setItem(probe, "1");
    ls.removeItem(probe);
    return ls;
  } catch {
    return { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
  }
}
const storage = createSafeStorage();
const woozy = new WoozyTransition(2.6);
const diagBanner = document.createElement("div");
diagBanner.id = "umbra-diag-banner";
diagBanner.hidden = true;
diagBanner.style.cssText = "position:fixed;left:8px;right:8px;bottom:8px;z-index:9999;padding:8px 10px;background:rgba(40,8,12,0.92);color:#ffd4d4;border:1px solid rgba(255,100,100,0.45);border-radius:8px;font:12px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;max-height:28vh;overflow:auto;";
document.body.appendChild(diagBanner);
function showDiagError(err: unknown): void { diagBanner.hidden = false; diagBanner.textContent = "[Diagnostic] " + (err instanceof Error ? `${err.name}: ${err.message}` : String(err)); }
window.addEventListener("error", (ev) => showDiagError(ev.error ?? ev.message));
window.addEventListener("unhandledrejection", (ev) => showDiagError(ev.reason));
const rankBarEl = document.createElement("div");
rankBarEl.id = "umbra-rank-bar";
rankBarEl.style.cssText = "position:fixed;top:8px;left:10px;z-index:38;padding:4px 9px;border-radius:6px;background:rgba(6,16,22,0.8);border:1px solid rgba(213,174,88,0.45);color:#f0dfb2;font:700 10px/1.25 ui-monospace,SFMono-Regular,Menlo,monospace;pointer-events:none;";
document.body.appendChild(rankBarEl);
function syncRankBar(xp: number): void {
  const rp = rankProgress(xp);
  rankBarEl.innerHTML = `RANK ${rp.rank} · ${rp.title}<div style="margin-top:3px;width:128px;height:4px;background:rgba(255,255,255,0.14);border-radius:2px;overflow:hidden;"><div style="width:${rp.pct.toFixed(0)}%;height:100%;background:#d5ae58;"></div></div>`;
}

const menuNav = new GamepadMenuNav();
type LoadoutState = { primary: string; secondary: string; melee: string; grenade: string };
const LOADOUT_KEY = "quantum-umbra-loadout-v1";
let loadout: LoadoutState = (() => {
  try { const raw = storage.getItem(LOADOUT_KEY); if (raw) return { primary: "viper45", secondary: "kestrel", melee: "combat-knife", grenade: "frag", ...JSON.parse(raw) }; } catch {}
  return { primary: "kestrel", secondary: "kestrel", melee: "combat-knife", grenade: "frag" };
})();
function saveLoadout(): void { try { storage.setItem(LOADOUT_KEY, JSON.stringify(loadout)); } catch {} }
let selectedStartWeapon: string = loadout.primary;
const menuSidePanel = document.createElement("aside");
menuSidePanel.id = "umbra-side-panel";
menuSidePanel.style.cssText =
  "position:fixed;right:18px;top:52px;width:238px;max-width:44vw;z-index:30;padding:12px 14px;" +
  "background:rgba(7,16,22,0.88);border:1px solid rgba(213,174,88,0.42);border-radius:10px;" +
  "color:#e8f0f2;font:12px/1.35 system-ui,-apple-system,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,0.45);";
document.body.appendChild(menuSidePanel);
function renderMenuSidePanel(): void {
  menuSidePanel.hidden = true; menuSidePanel.style.display = "none";
  if (typeof rightDock !== "undefined") rightDock.setVisible(false); return;
  const rp = rankProgress(save.xp);
  const opts = LOADOUT_UNLOCKS.map((u) => {
    const unlocked = rp.rank >= u.minLevel;
    const active = selectedStartWeapon === u.weaponId;
    return `<button type="button" data-loadout="${u.weaponId}" ${unlocked ? "" : "disabled"} style="width:100%;text-align:left;padding:5px 8px;margin-top:4px;border-radius:5px;border:1px solid ${active ? "#7ef0d2" : "rgba(255,255,255,0.14)"};background:${active ? "rgba(126,240,210,0.14)" : "rgba(255,255,255,0.04)"};color:${unlocked ? "#e8f0f2" : "#708088"};font:600 11px monospace;cursor:${unlocked ? "pointer" : "not-allowed"};">${unlocked ? "●" : "🔒"} ${u.name} <span style="float:right;opacity:0.75;">Lv${u.minLevel}</span></button>`;
  }).join("");
  menuSidePanel.innerHTML = `
    <div style="font:800 11px monospace;color:#d5ae58;letter-spacing:0.08em;">PROGRESSION · LV ${rp.rank}/${MAX_RANK}</div>
    <div style="font:700 13px system-ui;margin-top:2px;">${rp.title}</div>
    <div style="margin:6px 0 8px;height:6px;background:rgba(255,255,255,0.14);border-radius:3px;overflow:hidden;"><div style="width:${rp.pct.toFixed(0)}%;height:100%;background:linear-gradient(90deg,#d5ae58,#7ef0d2);"></div></div>
    <div style="font:600 10px monospace;color:#a9bdc4;margin-bottom:8px;">XP: ${Math.floor(save.xp)} · KILLS: ${save.totalKills}</div>
    <div style="font:700 10px monospace;color:#7ef0d2;letter-spacing:0.06em;margin-bottom:2px;">STARTING LOADOUT</div>
    ${opts}
    <button id="umbra-dl-tar" type="button" style="width:100%;margin-top:10px;padding:7px 10px;border:0;border-radius:6px;background:#d5ae58;color:#0e1418;font:800 11px monospace;cursor:pointer;">Download TAR</button>
  `;
  menuSidePanel.querySelectorAll<HTMLButtonElement>("button[data-loadout]").forEach((btn) => {
    btn.onclick = () => { selectedStartWeapon = btn.dataset.loadout || "kestrel"; renderMenuSidePanel(); };
  });
  const dlBtn = menuSidePanel.querySelector<HTMLButtonElement>("#umbra-dl-tar");
  if (dlBtn) {
    dlBtn.onclick = () => {
      const size = triggerTarDownload("quantum-umbra-v4.1.0.tar", [
        { name: "index.html", content: document.documentElement.outerHTML },
        { name: "game.json", content: JSON.stringify({ name: "Project Quantum Umbra", version: "4.1.0", entry: "index.html", engine: "three 0.188.0", freemilkCompat: true, orientation: "landscape" }, null, 2) },
        { name: "manifest.webmanifest", content: JSON.stringify({ name: "Project Quantum Umbra", short_name: "Quantum Zombies", start_url: "./", display: "standalone", orientation: "landscape" }, null, 2) },
        { name: "README.txt", content: "Project Quantum Umbra v4.1.0 — Progression Menu, Parkour & BO3 Polish\n" },
      ]);
      dlBtn.textContent = `Downloaded (${Math.round(size / 1024)} KB)`;
    };
  }
}

const powerupPillsEl = document.createElement("div");
powerupPillsEl.id = "powerup-pills";
powerupPillsEl.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);display:flex;gap:8px;z-index:25;pointer-events:none;";
document.body.appendChild(powerupPillsEl);
function syncPowerUpPills(p?: { doublePointsT: number; instaKillT: number; fireSaleT: number }): void {
  if (!p) { powerupPillsEl.textContent = ""; return; }
  const parts: string[] = [];
  if (p.doublePointsT > 0) parts.push(`<span style="padding:3px 8px;border-radius:999px;background:rgba(40,32,6,0.88);border:1px solid #ffd84d;color:#ffd84d;font:700 11px monospace;">2X ${Math.ceil(p.doublePointsT)}s</span>`);
  if (p.instaKillT > 0) parts.push(`<span style="padding:3px 8px;border-radius:999px;background:rgba(48,10,14,0.88);border:1px solid #ff4d5a;color:#ff4d5a;font:700 11px monospace;">INSTA ${Math.ceil(p.instaKillT)}s</span>`);
  if (p.fireSaleT > 0) parts.push(`<span style="padding:3px 8px;border-radius:999px;background:rgba(44,10,36,0.88);border:1px solid #ff72d2;color:#ff72d2;font:700 11px monospace;">SALE $10 ${Math.ceil(p.fireSaleT)}s</span>`);
  powerupPillsEl.innerHTML = parts.join("");
}
let save: SaveData = loadSave(storage);
const sim = new GameSim(Date.now() % 100000, save.settings.quality === "low" ? 12 : 18);
const renderer = new GameRenderer(canvas);
const controls = new Controls(canvas);
const audio = new Soundscape();
const combatAudio = new CombatAudioEngine();
function weaponToAudioClass(w: string): WeaponAudioClass {
  if (w === "kestrel" || w === "ironfang") return "pistol";
  if (w === "ripper" || w === "viper45" || w === "spectre") return "smg";
  if (w === "breachmaw" || w === "helion" || w === "trench") return "shotgun";
  if (w === "longwake" || w === "eclipse") return "sniper";
  if (w === "resonator" || w === "pulsar") return "wonder";
  return "ar";
}
const rockMusic = new RockSoundtrack();
const overlay = new Overlay(uiRoot);
controls.bindTouch(uiRoot);
overlay.applySave(save);
overlay.flashLevel(save.xp);
renderer.setQuality(save.settings.quality);
controls.sensitivity = save.settings.sensitivity;
controls.controllerSensitivity = save.settings.controllerSensitivity;
controls.aimSensitivity = save.settings.aimSensitivity;
controls.sprintToggle = save.settings.sprintToggle;
controls.invertLookY = save.settings.invertLookY;
controls.swapSticks = save.settings.swapSticks;
controls.lookAxisMode = save.settings.lookAxisMode;
controls.bindings = cloneBindings(save.settings.bindings);
controls.stickScale = save.settings.stickScale;
controls.buttonScale = save.settings.buttonScale;
controls.applyTouchScale();
audio.setMuted(save.settings.muted);
audio.setVolume(save.settings.sfxVolume);
rockMusic.setMuted(save.settings.muted);
rockMusic.setVolume(save.settings.musicVolume);

let paused = false;
let running = false;
let last = performance.now();
let fps = 60;
let footT = 0;
let lastRound = 0;
let selectedMap: MapId = "umbra-9";
let cinematic: OpeningCinematic | null = null;
const cineHud = new CinematicHud();
const soundtrack = new SurvivalSoundtrack({ musicVolume: save.settings.musicVolume });
let lobby: LobbySession | null = null;
const directory = new LobbyDirectory();
let directoryTimer = 0;
let pendingBind: { kind: "key" | "pad"; action: string } | null = null;
let lobbyRole: "host" | "guest" = "host";
let guestReady = false;
let smoothDt = 0;
let poseClock = 0;
let remoteTarget: PeerPose | null = null;
let remoteShown: PeerPose | null = null;
const join = parseJoinParams(window.location.search);
if (join.mapId && isMapId(join.mapId)) selectedMap = join.mapId;
const invite = parseLobbyInvite(window.location.href);

function persistSettings(): void {
  writeSave(storage, save);
}

overlay.onSettings = (partial) => {
  save = {
    ...save,
    settings: {
      ...save.settings,
      ...partial,
    },
  };
  if (partial.sensitivity !== undefined) controls.sensitivity = partial.sensitivity;
  if (partial.controllerSensitivity !== undefined) controls.controllerSensitivity = partial.controllerSensitivity;
  if (partial.aimSensitivity !== undefined) controls.aimSensitivity = partial.aimSensitivity;
  if (partial.sprintToggle !== undefined) controls.sprintToggle = partial.sprintToggle;
  if (partial.invertLookY !== undefined) controls.invertLookY = partial.invertLookY;
  if (partial.swapSticks !== undefined) controls.swapSticks = partial.swapSticks;
  if (partial.lookAxisMode !== undefined) controls.lookAxisMode = partial.lookAxisMode;
  if (partial.stickScale !== undefined) {
    controls.stickScale = partial.stickScale;
    controls.applyTouchScale();
  }
  if (partial.buttonScale !== undefined) {
    controls.buttonScale = partial.buttonScale;
    controls.applyTouchScale();
  }
  if (partial.quality) {
    renderer.setQuality(partial.quality);
    sim.maxAlive = partial.quality === "low" ? 12 : 18;
  }
  if (partial.muted !== undefined) { audio.setMuted(partial.muted); rockMusic.setMuted(partial.muted); }
  if (partial.sfxVolume !== undefined) audio.setVolume(partial.sfxVolume);
  if (partial.musicVolume !== undefined) { soundtrack.setMusicVolume(partial.musicVolume); rockMusic.setVolume(partial.musicVolume); }
  overlay.applySave(save);
  persistSettings();
};

overlay.onResetSettings = () => {
  save = { ...save, settings: defaultSave().settings };
  controls.sensitivity = save.settings.sensitivity;
  controls.controllerSensitivity = save.settings.controllerSensitivity;
  controls.aimSensitivity = save.settings.aimSensitivity;
  controls.bindings = cloneBindings(save.settings.bindings);
  controls.stickScale = save.settings.stickScale;
  controls.buttonScale = save.settings.buttonScale;
  controls.applyTouchScale();
  audio.setMuted(save.settings.muted);
  audio.setVolume(save.settings.sfxVolume);
  soundtrack.setMusicVolume(save.settings.musicVolume);
  renderer.setQuality(save.settings.quality);
  overlay.applySave(save);
  persistSettings();
};

overlay.onBindKeyboard = (action) => {
  pendingBind = { kind: "key", action };
  overlay.setBindHint(`Press a key for ${action}.`);
};
overlay.onBindGamepad = (action) => {
  pendingBind = { kind: "pad", action };
  overlay.setBindHint(`Press a controller button for ${action}.`);
};

window.addEventListener("keydown", (e) => {
  if (!pendingBind || pendingBind.kind !== "key") return;
  e.preventDefault();
  const action = pendingBind.action as GameAction;
  const next = cloneBindings(save.settings.bindings);
  const result = assignKeyboard(next, action, e.code);
  if (!result.ok) {
    overlay.setBindHint(`${e.code} is already used by ${result.conflict}.`);
    return;
  }
  save = { ...save, settings: { ...save.settings, bindings: next } };
  controls.bindings = next;
  pendingBind = null;
  overlay.applySave(save);
  persistSettings();
});

const lobbyUi = new CoopLobbyScreen(uiRoot, {
  onHost: (opts) => {
    void hostLobby(opts);
  },
  onJoin: () => lobbyUi.showJoinForm(),
  onJoinSubmit: (room, password) => joinLobby(room, { password }),
  onBrowse: () => browseLobbies(),
  onJoinPublic: (room) => joinLobby(room, {}),
  onMeta: (opts) => lobby?.setLobbyMeta(opts),
  onPassword: (password) => {
    void lobby?.setPassword(password);
  },
  onMap: (mapId) => {
    if (!isMapId(mapId) || lobbyRole !== "host") return;
    selectedMap = mapId;
    lobby?.setMap(mapId);
  },
  onInvite: () => {
    void sendInvite();
  },
  onDeploy: () => {
    lobby?.deploy();
  },
  onReady: () => {
    guestReady = !guestReady;
    lobby?.setReady(guestReady);
  },
  onKick: (id) => lobby?.kick(id),
  onBack: () => lobbyUi.show(false),
});

async function hostLobby(opts: { name: string; maxPlayers: number; visibility: "public" | "private" } = { name: "Umbra Squad", maxPlayers: 4, visibility: "private" }): Promise<void> {
  lobby?.close();
  lobbyRole = "host";
  lobby = new LobbySession("host", lobbyHandlers());
  await lobby.host(selectedMap, { ...opts, hostName: "Host" });
  lobbyUi.render(lobby.publicState(), "host", lobby.password);
  publishDirectory();
}

function browseLobbies(): void {
  lobbyUi.showBrowser();
  directory.watch((listings, status) => lobbyUi.renderBrowser(listings, status));
  directory.refresh();
}

function publishDirectory(): void {
  if (!lobby || lobbyRole !== "host" || lobby.visibility !== "public") {
    if (lobby) directory.remove(lobby.roomCode);
    return;
  }
  directory.watch(() => undefined);
  directory.publish({
    roomCode: lobby.roomCode,
    name: lobby.lobbyName,
    hostName: lobby.hostName,
    players: lobby.players.length,
    maxPlayers: lobby.maxPlayers,
    mapId: lobby.mapId,
    status: lobby.phase,
    visibility: "public",
    updatedAt: Date.now(),
  });
}

function joinLobby(room: string, auth: { token?: string; password?: string }): void {
  lobby?.close();
  lobbyRole = "guest";
  lobby = new LobbySession("guest", lobbyHandlers());
  lobby.join(room, auth);
}

function lobbyHandlers() {
  return {
    onStatus: (status: string) => lobbyUi.setStatus(status),
    onState: (state: LobbyPublicState) => {
      if (isMapId(state.mapId)) selectedMap = state.mapId;
      lobbyUi.render(state, lobbyRole, lobby?.password ?? "");
    },
    onRejected: (error: string) => lobbyUi.setError(error),
    onPeerPose: (pose: PeerPose) => {
      remoteTarget = pose;
    },
    onDeploy: (mapId: string, snapshot: { wave: number } | null) => {
      if (isMapId(mapId)) selectedMap = mapId;
      lobbyUi.show(false);
      void deploy().then(() => {
        if (snapshot) sim.applyLateJoin(snapshot.wave);
      });
    },
  };
}

async function sendInvite(): Promise<void> {
  if (!lobby || lobbyRole !== "host") return;
  const url = buildInviteUrl(window.location.origin + window.location.pathname, lobby.roomCode, lobby.token);
  try {
    if (navigator.share) {
      await navigator.share({ title: "Quantum Umbra co-op", text: `Join ${lobby.roomCode}`, url });
      lobbyUi.setInviteNote("Invite link ready");
      return;
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "AbortError") return;
  }
  try {
    await navigator.clipboard.writeText(url);
    lobbyUi.setInviteNote("Invite link ready / copied");
  } catch {
    lobbyUi.setInviteNote("Invite link ready");
  }
}

async function deploy(): Promise<void> {
  overlay.showMenu(false);
  overlay.showDead(false);
  overlay.showPause(false);
  overlay.showHud(true);
  sim.loadMap(selectedMap);
  if (renderer.mapId !== selectedMap || !renderer.realismMounted) renderer.loadMap(selectedMap);
  sim.start();
  menuSidePanel.hidden = true; menuSidePanel.style.display = "none";
  
  syncSelectedMapBadge();
  requestLandscapeFullscreen();
  const progBonus = starterSalvageBonus(rankProgress(save.xp).rank);
  if (progBonus > 0) sim.player.points += progBonus;
  if (selectedStartWeapon && selectedStartWeapon !== "kestrel") sim.giveWeapon(selectedStartWeapon as any);
  controls.enabled = true;
  controls.yaw = sim.player.yaw;
  controls.pitch = 0;
  running = true;
  paused = false;
  lastRound = 0;
  cinematic = null;
  woozy.start();
  void audio.unlock().catch(() => {});
  try { combatAudio.unlock(); } catch {}
  void soundtrack.unlock().then(() => soundtrack.setState("explore")).catch(() => {});
  void rockMusic.unlock().then(() => rockMusic.setState("explore")).catch(() => {});
  controls.requestLock();
}

overlay.onStart = () => {
  void deploy();
};
overlay.onMaps = () => {
  overlay.renderMapSelect(mapCardStats(), selectedMap);
};
overlay.onPickMap = (id) => {
  if (!isMapId(id)) return;
  selectedMap = id;
  overlay.renderMapSelect(mapCardStats(), selectedMap);
};
overlay.onCoop = () => {
  lobbyUi.show(true);
  lobbyUi.setError("");
  if (lobby && lobbyRole === "host") lobbyUi.render(lobby.publicState(), "host", lobby.password);
};
overlay.onHost = () => {
  lobbyUi.show(true);
  lobbyUi.setError("");
};
overlay.onJoin = () => {
  lobbyUi.show(true);
  lobbyUi.showJoinForm();
};
overlay.onBrowse = () => {
  lobbyUi.show(true);
  browseLobbies();
};
if (invite.roomCode && invite.key) {
  lobbyUi.show(true);
  joinLobby(invite.roomCode, { token: invite.key });
}
overlay.onScan = () => {
  controls.scanGamepads();
  overlay.syncGamepad(controls.gamepadDebug(), controls.touchControlsTucked(), controls.apiSnapshot());
};
overlay.onResume = () => {
  paused = false;
  overlay.showPause(false);
  controls.enabled = true;
  controls.requestLock();
};
overlay.onRestart = () => {
  void deploy();
};

function endMatch(): void {
  running = false;
  controls.enabled = false;
  overlay.showHud(false);
  const snap = sim.snapshot();
  save = applyMatchResult(save, {
    round: snap.round,
    score: snap.score,
    kills: snap.player.kills,
    headshots: snap.player.headshots,
    repairs: snap.player.repairs,
    lore: sim.discovered,
    chamber: snap.chamberOpen,
  });
  writeSave(storage, save);
  overlay.applySave(save);
  overlay.flashLevel(save.xp);
  overlay.showDead(true, snap, save);
}

function handleFx(snap: ReturnType<GameSim["snapshot"]>): void {
  for (const fx of snap.fx) {
    if (fx.kind === "shot" && fx.weapon) {
      audio.shot(fx.weapon);
      try { combatAudio.playShot(weaponToAudioClass(fx.weapon), 0.72); } catch {}
      renderer.onShot();
    }
    if (fx.kind === "reload") {
      audio.reload();
      renderer.onReload();
    }
    if (fx.kind === "melee") {
      audio.knife();
      renderer.onMelee();
    }
    if (fx.kind === "hit") audio.hit(false);
    if (fx.kind === "headshot") { audio.hit(true); try { combatAudio.playHeadshotDink(0.75); } catch {} }
    if (fx.kind === "hurt") audio.hurt();
    if (fx.kind === "door") audio.door();
    if (fx.kind === "buy") audio.buy();
    if (fx.kind === "deny") audio.deny();
    if (fx.kind === "power") audio.power();
    if (fx.kind === "round") audio.round();
    if (fx.kind === "mystery") audio.mystery();
    if (fx.kind === "discover") audio.discover();
    if (fx.kind === "explode") audio.explode();
    if (fx.kind === "kill" && fx.x !== undefined && fx.z !== undefined) renderer.burst(fx.x, 1.2, fx.z, 0xffcc66);
  }
}

function frame(now: number): void {
  try {
  const rawDt = (now - last) / 1000;
  last = now;
  const dt = clampFrameDt(rawDt);
  smoothDt = smoothFrameDt(smoothDt, rawDt);
  fps = fps * 0.9 + (1 / Math.max(dt, 0.001)) * 0.1;
  renderer.notePerf(dt * 1000);
  try {
    controls.poll(dt);
    overlay.syncGamepad(controls.gamepadDebug(), controls.touchControlsTucked(), controls.apiSnapshot());
  } catch (err) {
    errors.push(String(err));
  }

  if (!running && controls.consumeMenuDeploy()) {
    void deploy();
  } else {
    controls.consumeMenuDeploy();
  }

  if (controls.consumePause() && running && sim.snapshot().phase !== "gameover") {
    paused = !paused;
    overlay.showPause(paused);
    controls.enabled = !paused;
    if (!paused) controls.requestLock();
  }

  if (cinematic && !cinematic.done) {
    const frameCine = cinematic.tick(dt);
    cinematic.applyToCamera(renderer.camera, frameCine);
    if (cinematic.done) {
      controls.enabled = true;
      soundtrack.setState("explore");
    }
  }

  if (running && !paused && sim.phase !== "gameover") {
    const cmd = controls.enabled ? controls.command() : { ...controls.command(), fire: false };
    sim.tick(dt, cmd);
    const snap = sim.snapshot();
    handleFx(snap);
    overlay.update(snap, fps);
    overlay.drawMinimap(snap);
    syncPowerUpPills(snap.activePowerUps);
    const gBtn = document.getElementById("btn-grenade"); if (gBtn) gBtn.textContent = `GREN ${snap.player.grenades ?? 0}`;
    syncRankBar(save.xp + snap.score * 0.25);
    if (snap.round !== lastRound && snap.round > 0) {
      lastRound = snap.round;
      audio.round();
    }
    const boss = snap.enemies.some((e) => e.classId === "sovereign");
    audio.setCombat(snap.phase === "combat", boss);
    rockMusic.setCombat(snap.phase === "combat", boss);
    if (boss && snap.fx.some((f) => f.kind === "round")) audio.boss();
    footT -= dt;
    if (footT <= 0 && Math.hypot(snap.player.vx, snap.player.vz) > 1.2 && snap.player.grounded) {
      audio.foot(); try { combatAudio.playFootstep("concrete", 0.35); } catch {}
      footT = 0.38;
    }
    if (Math.random() < 0.002) audio.distant();
    const wz = woozy.tick(dt);
    if (wz.active) {
      renderer.camera.rotation.z = wz.rollOffset;
      renderer.camera.fov = 72 + wz.fovOffset;
      renderer.camera.updateProjectionMatrix();
    } else if (renderer.camera.rotation.z !== 0 || renderer.camera.fov !== 72) {
      renderer.camera.rotation.z = 0;
      renderer.camera.fov = 72;
      renderer.camera.updateProjectionMatrix();
    }
    renderer.sync(snap, dt);
    directoryTimer += dt;
    if (directoryTimer > 4) {
      directoryTimer = 0;
      publishDirectory();
    }
    if (pendingBind?.kind === "pad") {
      const pressed = controls.gamepadDebug().pressed[0];
      if (pressed !== undefined) {
        const action = pendingBind.action as Exclude<GameAction, "forward" | "back" | "left" | "right">;
        const next = cloneBindings(save.settings.bindings);
        const result = assignGamepad(next, action, pressed);
        if (!result.ok) overlay.setBindHint(`That button is already used by ${result.conflict}.`);
        else {
          save = { ...save, settings: { ...save.settings, bindings: next } };
          controls.bindings = next;
          pendingBind = null;
          overlay.applySave(save);
          persistSettings();
        }
      }
    }
    if (lobby && running) {
      lobby.markPlaying(Math.max(1, snap.round), { x: snap.player.x, z: snap.player.z, yaw: snap.player.yaw });
      poseClock += dt;
      if (poseClock >= 1 / 12) {
        poseClock = 0;
        lobby.sendPose({ x: snap.player.x, z: snap.player.z, yaw: snap.player.yaw });
      }
    }
    if (remoteTarget) {
      remoteShown = remoteShown ? interpolatePeer(remoteShown, remoteTarget, dt) : remoteTarget;
      renderer.setPeerMarker(remoteShown);
    }
    if (snap.phase === "gameover") endMatch();
  } else {
    const snap = sim.snapshot();
    renderer.sync(snap, dt);
  }
  if (!running || paused) { menuNav.setActive(true); menuNav.poll(now, { onBack: () => { if (paused) { paused = false; overlay.showPause(false); controls.enabled = true; } }, onStart: () => { if (!running) void deploy(); else if (paused) { paused = false; overlay.showPause(false); controls.enabled = true; } } }); }
  if (!running) renderer.presentMenu(now / 1000);
  } catch (err) { errors.push(String(err)); showDiagError(err); } finally { requestAnimationFrame(frame); }
}


function requestLandscapeFullscreen(): void {
  try { if (screen.orientation?.lock) screen.orientation.lock("landscape").catch(() => {}); } catch {}
  try {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
  } catch {}
}
let lastTouchEnd = 0;
document.addEventListener("touchend", (e) => {
  const now = Date.now();
  if (now - lastTouchEnd < 280) e.preventDefault();
  lastTouchEnd = now;
}, { passive: false });
document.addEventListener("gesturestart", (e) => e.preventDefault(), { passive: false });
document.addEventListener("gesturechange", (e) => e.preventDefault(), { passive: false });
document.addEventListener("dblclick", (e) => e.preventDefault());

function syncSelectedMapBadge(): void {
  let b = document.getElementById("umbra-selected-map");
  if (!b) {
    b = document.createElement("div");
    b.id = "umbra-selected-map";
    b.style.cssText = "position:fixed;left:28px;bottom:14px;z-index:29;padding:4px 10px;border-radius:6px;background:rgba(7,16,22,0.85);border:1px solid rgba(126,240,210,0.45);color:#7ef0d2;font:700 11px monospace;pointer-events:none;";
    document.body.appendChild(b);
  }
  b.hidden = running;
  b.textContent = `Selected Map: ${selectedMap}`;
}

function wirePauseAndDeadButtons(): void {
  const deadMenu = document.getElementById("btn-dead-menu");
  if (deadMenu) deadMenu.onclick = () => {
    running = false; paused = false;
    overlay.showDead(false); overlay.showHud(false);
    overlay.showMenu(true);
    rightDock.setVisible(true);
    menuSidePanel.hidden = true; menuSidePanel.style.display = "none";
    syncSelectedMapBadge();
  };
}
function downloadFullTarArchive(): string {
  const size = triggerTarDownload("quantum-umbra-v4.8.0.tar", [
    { name: "index.html", content: "<!DOCTYPE html>\n" + document.documentElement.outerHTML },
    { name: "game.json", content: FREEMILK_BUNDLE_FILES["game.json"] || JSON.stringify({ name: "Project Quantum Umbra", version: "4.8.0", entry: "index.html", engine: "three 0.188.0", freemilkCompat: true, orientation: "landscape" }, null, 2) },
    { name: "manifest.webmanifest", content: FREEMILK_BUNDLE_FILES["manifest.webmanifest"] || "" },
    { name: "sw.js", content: FREEMILK_BUNDLE_FILES["sw.js"] || "" },
    { name: "export.html", content: FREEMILK_BUNDLE_FILES["export.html"] || "" },
    { name: "game.html", content: FREEMILK_BUNDLE_FILES["game.html"] || "" },
    { name: "README.txt", content: FREEMILK_BUNDLE_FILES["README.txt"] || "" },
  ]);
  return `Downloaded quantum-umbra-v4.8.0.tar (${Math.round(size / 1024)} KB)`;
}

const inlineTarBtn = document.getElementById("btn-download-tar-inline");
if (inlineTarBtn) {
  inlineTarBtn.onclick = () => openTarPinModal(downloadFullTarArchive);
}
menuSidePanel.hidden = true;
menuSidePanel.style.display = "none";


const rightDock = new RightDock({
  getState: () => {
    const rp = rankProgress(save.xp);
    return {
      rank: rp.rank,
      title: rp.title,
      xp: save.xp,
      pct: rp.pct,
      kills: save.totalKills,
      primary: selectedStartWeapon,
      unlocks: LOADOUT_UNLOCKS.map((u) => ({ weaponId: u.weaponId, name: u.name, minLevel: u.minLevel })),
    };
  },
  onSelectPrimary: (weaponId) => {
    selectedStartWeapon = weaponId;
    loadout.primary = weaponId;
    saveLoadout();
  },
  onCopyProfile: () => encodeProfileCode(save.xp, save.totalKills, selectedStartWeapon),
  onImportProfile: (code) => {
    const prof = decodeProfileCode(code);
    if (!prof) return false;
    save.xp = prof.xp;
    save.totalKills = prof.kills;
    selectedStartWeapon = prof.primary;
    loadout.primary = prof.primary;
    saveLoadout();
    writeSave(storage, save);
    return true;
  },
  onOpenOverhaul: (tab) => openOverhaulModal(tab, {
    getStats: () => ({
      xp: save.xp,
      kills: save.totalKills,
      headshots: Math.floor(save.totalKills * 0.34),
      maxRound: save.bestRound ?? 1,
      papUpgrades: Math.floor((save.bestRound ?? 1) / 3),
      perksBought: Math.floor(save.totalKills / 12),
    }),
    onApplyPrestigeReset: (ps) => {
      save.xp = ps.xp;
      writeSave(storage, save);
      rightDock.render();
    },
    onSelectPrimary: (wid) => {
      selectedStartWeapon = wid;
      loadout.primary = wid;
      saveLoadout();
      rightDock.render();
    },
    getStorage: () => storage,
  }),
});

overlay.showMenu(true);
rightDock.setVisible(true);
menuSidePanel.hidden = true; menuSidePanel.style.display = "none";
syncSelectedMapBadge();
function wirePauseAndSettingsButtons(): void {
  const pauseSet = document.getElementById("btn-pause-settings");
  if (pauseSet) pauseSet.onclick = () => { const st = document.getElementById("settings"); if (st) st.classList.remove("hidden"); };
  function showInlineConfirm(message: string, onYes: () => void): void {
    let modal = document.getElementById("umbra-confirm-modal");
    if (modal) modal.remove();
    modal = document.createElement("div");
    modal.id = "umbra-confirm-modal";
    modal.style.cssText = "position:fixed;inset:0;z-index:120;display:grid;place-items:center;background:rgba(4,8,12,0.72);";
    modal.innerHTML = `<div style="min-width:260px;max-width:90vw;padding:18px 20px;border-radius:10px;background:#0d1a22;border:1px solid rgba(213,174,88,0.55);color:#eef4f6;text-align:center;box-shadow:0 12px 32px rgba(0,0,0,0.6);">
      <div style="font:700 14px system-ui;margin-bottom:14px;">${message}</div>
      <div style="display:flex;gap:10px;justify-content:center;">
        <button id="umbra-confirm-cancel" type="button" style="padding:7px 14px;border-radius:6px;border:1px solid rgba(255,255,255,0.22);background:#1b2830;color:#eef4f6;font:700 12px system-ui;cursor:pointer;">Cancel</button>
        <button id="umbra-confirm-yes" type="button" style="padding:7px 14px;border-radius:6px;border:0;background:#d5ae58;color:#0e1418;font:800 12px system-ui;cursor:pointer;">Confirm</button>
      </div>
    </div>`;
    document.body.appendChild(modal);
    const cancelBtn = document.getElementById("umbra-confirm-cancel");
    const yesBtn = document.getElementById("umbra-confirm-yes");
    cancelBtn?.focus();
    if (cancelBtn) cancelBtn.onclick = () => modal?.remove();
    if (yesBtn) yesBtn.onclick = () => { modal?.remove(); onYes(); };
  }
  const pauseMenu = document.getElementById("btn-pause-menu");
  if (pauseMenu) pauseMenu.onclick = () => {
    showInlineConfirm("Return to Main Menu? Are you sure?", () => {
      running = false; paused = false; overlay.showPause(false); overlay.showHud(false); overlay.showMenu(false); menuSidePanel.hidden = true; menuSidePanel.style.display = "none"; codMenu.setVisible(true); syncSelectedMapBadge();
    });
  };
  const pauseRestart = document.getElementById("btn-restart");
  if (pauseRestart) pauseRestart.onclick = () => {
    showInlineConfirm("Restart this match? Are you sure?", () => { void deploy(); });
  };
  // Inject Fullscreen toggle button inside Settings panel once
  const settingsEl = document.getElementById("settings");
  if (settingsEl && !document.getElementById("btn-toggle-fullscreen")) {
    const fsBtn = document.createElement("button");
    fsBtn.id = "btn-toggle-fullscreen";
    fsBtn.type = "button";
    fsBtn.textContent = "Toggle Fullscreen";
    fsBtn.onclick = () => {
      try {
        if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
        else document.documentElement.requestFullscreen?.().catch(() => {});
      } catch {}
    };
    settingsEl.appendChild(fsBtn);
  }
}

renderMenuSidePanel();
wirePauseAndDeadButtons();
wirePauseAndSettingsButtons();
syncSelectedMapBadge();
window.addEventListener("resize", () => renderer.resize());
window.addEventListener("keydown", (e) => { if (e.code === "KeyH") { const b = document.getElementById("umbra-v3-badge"); if (b) b.hidden = !b.hidden; } });
window.addEventListener("orientationchange", () => renderer.resize());

declare global {
  interface Window {
    __umbra?: {
      start: () => Promise<void>;
      loadMap: (id: string) => void;
      skipCinematic: () => void;
      snapshot: () => ReturnType<GameSim["snapshot"]>;
      sim: GameSim;
      renderer: GameRenderer;
      controls: Controls;
      errors: string[];
      mapId: () => string;
    };
  }
}

const errors: string[] = [];
window.addEventListener("error", (e) => errors.push(String(e.message)));
window.addEventListener("unhandledrejection", (e) => errors.push(String(e.reason)));
canvas.addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  errors.push("webglcontextlost");
});

window.__umbra = {
  start: deploy,
  loadMap: (id: string) => {
    if (isMapId(id)) selectedMap = id;
  },
  skipCinematic: () => {
    cinematic?.skip();
    controls.enabled = true;
  },
  mapId: () => MAP_ID,
  snapshot: () => sim.snapshot(),
    sim,
    renderer,
    controls,
    errors,
};

sim.loadMap("umbra-9");
renderer.loadMap("umbra-9");
overlay.showMenu(true);
overlay.showHud(false);
requestAnimationFrame(frame);

// silence unused type import if quality helper needed later
export type { QualityPreset };
