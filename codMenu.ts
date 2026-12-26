/**
 * Clean CoD-style far-left menu column with mutually exclusive click-in sub-panels.
 * Zero overlapping panels; closes cleanly on outside click or controller B/Circle.
 */
import { TarPinGate } from "../export/tarPinGate";

export type CodTab = "none" | "loadout" | "progression" | "maps" | "coop" | "settings" | "download";

export interface CodMenuCallbacks {
  onPlay: () => void;
  onSelectMap: (mapId: string) => void;
  onSelectLoadout: (slot: "primary" | "secondary" | "melee" | "grenade", value: string) => void;
  onDownloadTar: () => string;
  onToggleFullscreen: () => void;
  onCopyProfile: () => string;
  onImportProfile: (code: string) => boolean;
  getState: () => {
    mapId: string;
    mapName: string;
    rank: number;
    title: string;
    xp: number;
    pct: number;
    kills: number;
    loadout: { primary: string; secondary: string; melee: string; grenade: string };
    unlocks: Array<{ weaponId: string; name: string; minLevel: number }>;
  };
}

const MAPS_LIST = [
  { id: "umbra-9", name: "Umbra-9", desc: "Containment facility baseline" },
  { id: "kino", name: "Kino der Toten", desc: "Grand theater stage & lobby" },
  { id: "five", name: "Five", desc: "Pentagon war room & ops lab" },
  { id: "ascension", name: "Ascension", desc: "Cosmodrome launch pads" },
  { id: "moon", name: "Moon (Low-G)", desc: "0.58x low-gravity lunar base" },
  { id: "the-giant", name: "The Giant", desc: "Snowy industrial factory" },
];

export class CodMenu {
  private navEl: HTMLElement;
  private panelEl: HTMLElement;
  private activeTab: CodTab = "none";
  private cb: CodMenuCallbacks;
  private visible = true;
  private pinGate = new TarPinGate();

  constructor(cb: CodMenuCallbacks) {
    this.cb = cb;
    this.navEl = document.createElement("nav");
    this.navEl.id = "cod-left-nav";
    this.navEl.style.cssText =
      "position:fixed;left:12px;top:12px;max-height:calc(100dvh - 24px);width:224px;z-index:45;overflow-y:auto;-webkit-overflow-scrolling:touch;" +
      "display:flex;flex-direction:column;gap:4px;padding:8px 9px;border-radius:10px;" +
      "background:rgba(6,14,20,0.88);border:1px solid rgba(126,240,210,0.32);" +
      "box-shadow:0 14px 36px rgba(0,0,0,0.55);font-family:system-ui,-apple-system,sans-serif;";
    this.panelEl = document.createElement("section");
    this.panelEl.id = "cod-right-panel";
    this.panelEl.hidden = true; this.panelEl.style.display = "none";
    this.panelEl.style.cssText =
      "display:none;position:fixed;left:260px;right:16px;top:48px;bottom:16px;z-index:44;padding:16px 18px;" +
      "border-radius:10px;background:rgba(7,16,22,0.92);border:1px solid rgba(213,174,88,0.42);" +
      "color:#e8f0f2;overflow-y:auto;box-shadow:0 14px 36px rgba(0,0,0,0.55);" +
      "font-family:system-ui,-apple-system,sans-serif;";
    document.body.appendChild(this.navEl);
    document.body.appendChild(this.panelEl);
    this.renderNav();
  }

  setVisible(show: boolean): void {
    this.visible = show;
    this.navEl.hidden = !show;
    this.navEl.style.display = show ? "flex" : "none";
    if (!show) {
      this.activeTab = "none";
      this.panelEl.hidden = true; this.panelEl.style.display = "none";
    } else {
      this.renderNav();
    }
  }

  getActiveTab(): CodTab {
    return this.activeTab;
  }

  openTab(tab: CodTab): void {
    this.activeTab = this.activeTab === tab ? "none" : tab;
    this.renderNav();
    this.renderPanel();
  }

  closePanel(): boolean {
    if (this.activeTab === "none") return false;
    this.activeTab = "none";
    this.panelEl.hidden = true; this.panelEl.style.display = "none";
    this.renderNav();
    return true;
  }

  renderNav(): void {
    if (!this.visible) return;
    const st = this.cb.getState();
    const btn = (id: string, label: string, sub = "", tab?: CodTab, primary = false) => {
      const act = tab && this.activeTab === tab;
      const bg = primary ? "#d5ae58" : act ? "rgba(126,240,210,0.2)" : "rgba(255,255,255,0.05)";
      const col = primary ? "#0c1216" : act ? "#7ef0d2" : "#e8f0f2";
      const brd = primary ? "#d5ae58" : act ? "#7ef0d2" : "rgba(255,255,255,0.14)";
      return `<button id="${id}" type="button" style="width:100%;text-align:left;padding:6px 10px;border-radius:6px;border:1px solid ${brd};background:${bg};color:${col};font:800 11px/1.15 ui-monospace,monospace;letter-spacing:0.06em;cursor:pointer;touch-action:manipulation;">${label}${sub ? `<div style="font:600 10px system-ui;opacity:0.78;margin-top:2px;">${sub}</div>` : ""}</button>`;
    };
    this.navEl.innerHTML = `
      <div style="padding:0 2px 6px;border-bottom:1px solid rgba(255,255,255,0.1);margin-bottom:2px;">
        <div style="font:900 14px/1.1 system-ui;letter-spacing:0.06em;color:#f4f8f9;">QUANTUM UMBRA</div>
        <div style="font:700 10px ui-monospace,monospace;color:#d5ae58;margin-top:2px;">LV ${st.rank} · ${st.title}</div>
      </div>
      ${btn("cod-play", "PLAY", st.mapName, undefined, true)}
      ${btn("cod-tab-loadout", "LOADOUT", "", "loadout")}
      ${btn("cod-tab-prog", "PROGRESSION", "", "progression")}
      ${btn("cod-tab-maps", "MAP SELECT", st.mapName, "maps")}
      ${btn("cod-tab-coop", "CO-OP", "", "coop")}
      ${btn("cod-tab-settings", "SETTINGS", "", "settings")}
      <button id="cod-dl-tar" type="button" style="width:100%;text-align:left;padding:7px 10px;border-radius:6px;border:1.5px solid #d5ae58;background:${this.activeTab === "download" ? "rgba(213,174,88,0.32)" : "rgba(213,174,88,0.16)"};color:#f6e3a8;font:800 11px/1.15 ui-monospace,monospace;letter-spacing:0.04em;cursor:pointer;touch-action:manipulation;">Download Tar File<div style="font:600 9px system-ui;color:#7ef0d2;margin-top:1px;">PIN Lock</div></button>
    `;
    this.navEl.querySelector<HTMLButtonElement>("#cod-play")!.onclick = () => this.cb.onPlay();
    this.navEl.querySelector<HTMLButtonElement>("#cod-tab-loadout")!.onclick = () => this.openTab("loadout");
    this.navEl.querySelector<HTMLButtonElement>("#cod-tab-prog")!.onclick = () => this.openTab("progression");
    this.navEl.querySelector<HTMLButtonElement>("#cod-tab-maps")!.onclick = () => this.openTab("maps");
    this.navEl.querySelector<HTMLButtonElement>("#cod-tab-coop")!.onclick = () => this.openTab("coop");
    this.navEl.querySelector<HTMLButtonElement>("#cod-tab-settings")!.onclick = () => this.openTab("settings");
    const dl = this.navEl.querySelector<HTMLButtonElement>("#cod-dl-tar")!;
    dl.onclick = () => this.openTab("download");
  }


  private attachCloseButton(): void {
    const existing = this.panelEl.querySelector("#cod-panel-close");
    if (existing) return;
    const btn = document.createElement("button");
    btn.id = "cod-panel-close";
    btn.type = "button";
    btn.setAttribute("aria-label", "Close panel");
    btn.textContent = "×";
    btn.style.cssText =
      "position:sticky;top:0;float:right;width:32px;height:32px;margin:-4px -4px 0 8px;" +
      "border-radius:6px;border:1px solid rgba(255,255,255,0.28);background:rgba(255,255,255,0.08);" +
      "color:#f4f8f9;font:800 18px/1 system-ui;cursor:pointer;touch-action:manipulation;z-index:2;";
    btn.onclick = () => this.closePanel();
    this.panelEl.prepend(btn);
  }

  private renderPanel(): void {
    this.renderPanelBody();
    if (this.activeTab !== "none") this.attachCloseButton();
  }

  private renderPanelBody(): void {
    if (this.activeTab === "none") { this.panelEl.hidden = true; this.panelEl.style.display = "none"; return; }
    this.panelEl.hidden = false; this.panelEl.style.display = "block";
    const st = this.cb.getState();

    if (this.activeTab === "maps") {
      const cards = MAPS_LIST.map((m) => {
        const sel = st.mapId === m.id;
        return `<button type="button" data-map="${m.id}" style="text-align:left;padding:12px 14px;border-radius:8px;border:1px solid ${sel ? "#7ef0d2" : "rgba(255,255,255,0.16)"};background:${sel ? "rgba(126,240,210,0.14)" : "rgba(255,255,255,0.04)"};color:#eef4f6;cursor:pointer;touch-action:manipulation;">
          <div style="font:800 13px system-ui;">${m.name}</div>
          <div style="font:400 11px system-ui;color:#a9bdc4;margin-top:3px;">${m.desc}</div>
        </button>`;
      }).join("");
      this.panelEl.innerHTML = `<h3 style="margin:0 0 12px;font:800 14px ui-monospace,monospace;color:#7ef0d2;">MAP SELECT · ${st.mapName}</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px;">${cards}</div>`;
      this.panelEl.querySelectorAll<HTMLButtonElement>("button[data-map]").forEach((b) => {
        b.onclick = () => { this.cb.onSelectMap(b.dataset.map || "umbra-9"); this.renderNav(); this.renderPanel(); };
      });
      return;
    }

    if (this.activeTab === "loadout") {
      const btns = st.unlocks.map((u) => {
        const ok = st.rank >= u.minLevel;
        const act = st.loadout.primary === u.weaponId;
        return `<button type="button" data-pri="${u.weaponId}" ${ok ? "" : "disabled"} style="padding:8px 10px;border-radius:6px;border:1px solid ${act ? "#7ef0d2" : "rgba(255,255,255,0.14)"};background:${act ? "rgba(126,240,210,0.15)" : "rgba(255,255,255,0.04)"};color:${ok ? "#eef4f6" : "#6c7c84"};font:700 11px ui-monospace,monospace;cursor:${ok ? "pointer" : "not-allowed"};">${ok ? "●" : "🔒"} ${u.name} (Lv${u.minLevel})</button>`;
      }).join("");
      this.panelEl.innerHTML = `<h3 style="margin:0 0 12px;font:800 14px ui-monospace,monospace;color:#d5ae58;">CREATE-A-LOADOUT</h3>
        <div style="font:700 11px ui-monospace,monospace;color:#7ef0d2;margin-bottom:6px;">PRIMARY WEAPON</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;">${btns}</div>
        <div style="font:600 12px system-ui;color:#a9bdc4;">Secondary: <b>Kestrel-9</b> · Melee: <b>${st.rank >= 10 ? "Bowie Blade" : "Combat Knife"}</b> · Lethal: <b>Frag Grenade (RB / G)</b></div>`;
      this.panelEl.querySelectorAll<HTMLButtonElement>("button[data-pri]").forEach((b) => {
        b.onclick = () => { this.cb.onSelectLoadout("primary", b.dataset.pri || "kestrel"); this.renderPanel(); };
      });
      return;
    }

    if (this.activeTab === "progression") {
      this.panelEl.innerHTML = `<h3 style="margin:0 0 10px;font:800 14px ui-monospace,monospace;color:#d5ae58;">PROGRESSION · LV ${st.rank}/50</h3>
        <div style="font:700 18px system-ui;margin-bottom:6px;">${st.title}</div>
        <div style="height:8px;border-radius:4px;background:rgba(255,255,255,0.14);overflow:hidden;margin-bottom:10px;"><div style="width:${st.pct.toFixed(1)}%;height:100%;background:linear-gradient(90deg,#d5ae58,#7ef0d2);"></div></div>
        <div style="font:600 12px ui-monospace,monospace;color:#a9bdc4;margin-bottom:14px;">XP: ${Math.floor(st.xp)} · TOTAL KILLS: ${st.kills}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="cod-copy-prof" type="button" style="padding:8px 12px;border-radius:6px;border:1px solid #7ef0d2;background:rgba(126,240,210,0.14);color:#7ef0d2;font:700 11px ui-monospace,monospace;cursor:pointer;">Copy Profile Code</button>
          <input id="cod-import-input" type="text" placeholder="Paste profile code..." style="flex:1;min-width:140px;padding:7px 10px;border-radius:6px;border:1px solid rgba(255,255,255,0.2);background:#09141a;color:#eef4f6;font:11px ui-monospace,monospace;" />
          <button id="cod-import-prof" type="button" style="padding:8px 12px;border-radius:6px;border:0;background:#d5ae58;color:#0c1216;font:800 11px ui-monospace,monospace;cursor:pointer;">Import</button>
        </div>
        <div id="cod-prof-status" style="margin-top:8px;font:600 11px ui-monospace,monospace;color:#7ef0d2;"></div>`;
      const copyBtn = this.panelEl.querySelector<HTMLButtonElement>("#cod-copy-prof")!;
      const impBtn = this.panelEl.querySelector<HTMLButtonElement>("#cod-import-prof")!;
      const inp = this.panelEl.querySelector<HTMLInputElement>("#cod-import-input")!;
      const stat = this.panelEl.querySelector<HTMLElement>("#cod-prof-status")!;
      copyBtn.onclick = () => {
        const code = this.cb.onCopyProfile();
        try { navigator.clipboard?.writeText(code).catch(() => {}); } catch {}
        inp.value = code;
        stat.textContent = "Profile code copied!";
      };
      impBtn.onclick = () => {
        stat.textContent = this.cb.onImportProfile(inp.value.trim()) ? "Profile imported!" : "Invalid profile code.";
      };
      return;
    }

    if (this.activeTab === "coop") {
      this.panelEl.innerHTML = `<h3 style="margin:0 0 10px;font:800 14px ui-monospace,monospace;color:#7ef0d2;">CO-OP LOBBY</h3>
        <p style="font:400 12px system-ui;color:#a9bdc4;margin:0 0 12px;">PeerJS 1.5.4 co-op ready with automatic offline fallback in standalone Canvas mode.</p>`;
      return;
    }


    if (this.activeTab === "download") {
      if (!this.pinGate.isUnlocked()) {
        const dots = [0, 1, 2, 3].map((i) => {
          const filled = i < this.pinGate.getBuffer().length;
          return `<span style="width:14px;height:14px;border-radius:50%;border:2px solid #7ef0d2;background:${filled ? "#7ef0d2" : "transparent"};display:inline-block;"></span>`;
        }).join("");
        const keys = ["1","2","3","4","5","6","7","8","9","CLR","0","⌫"].map((k) =>
          `<button type="button" data-pinkey="${k}" style="padding:12px 0;border-radius:8px;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.06);color:#eef4f6;font:800 15px ui-monospace,monospace;cursor:pointer;touch-action:manipulation;">${k}</button>`
        ).join("");
        this.panelEl.innerHTML = `<div id="cod-pin-box" style="max-width:300px;">
          <h3 style="margin:0 0 6px;font:800 14px ui-monospace,monospace;color:#d5ae58;">DOWNLOAD TAR · LOCKED</h3>
          <div style="font:400 12px system-ui;color:#a9bdc4;margin-bottom:12px;">Enter 4-digit access PIN to unlock the full FreeMilk TAR export.</div>
          <div style="display:flex;gap:12px;justify-content:center;margin-bottom:12px;">${dots}</div>
          <input id="cod-pin-input" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" value="${this.pinGate.getBuffer()}" placeholder="••••" aria-label="4-digit PIN" style="width:100%;box-sizing:border-box;text-align:center;letter-spacing:0.45em;padding:9px 12px;border-radius:6px;border:1px solid rgba(126,240,210,0.45);background:#08131a;color:#eef4f6;font:800 16px ui-monospace,monospace;margin-bottom:10px;" />
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px;">${keys}</div>
          <button id="cod-pin-unlock" type="button" style="width:100%;padding:10px 12px;border:0;border-radius:6px;background:#d5ae58;color:#0c1216;font:800 13px ui-monospace,monospace;cursor:pointer;touch-action:manipulation;">UNLOCK</button>
          <div id="cod-pin-err" style="min-height:18px;margin-top:8px;font:700 12px ui-monospace,monospace;color:#ff6b77;"></div>
        </div>`;

        const box = this.panelEl.querySelector<HTMLElement>("#cod-pin-box")!;
        const inp = this.panelEl.querySelector<HTMLInputElement>("#cod-pin-input")!;
        const errEl = this.panelEl.querySelector<HTMLElement>("#cod-pin-err")!;
        const triggerFail = () => {
          this.pinGate.clear();
          inp.value = "";
          errEl.textContent = "Incorrect PIN. Try again.";
          box.classList.remove("cod-pin-shake");
          void box.offsetWidth;
          box.classList.add("cod-pin-shake");
          const dotEls = box.querySelectorAll<HTMLElement>("span");
          dotEls.forEach((d) => { d.style.background = "transparent"; });
        };
        const attempt = () => {
          if (this.pinGate.tryUnlock(inp.value)) {
            this.renderPanel();
          } else {
            triggerFail();
          }
        };
        inp.oninput = () => {
          this.pinGate.setInput(inp.value);
          inp.value = this.pinGate.getBuffer();
          errEl.textContent = "";
          const dotEls = box.querySelectorAll<HTMLElement>("span");
          dotEls.forEach((d, i) => { d.style.background = i < this.pinGate.getBuffer().length ? "#7ef0d2" : "transparent"; });
        };
        inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); attempt(); } };
        this.panelEl.querySelectorAll<HTMLButtonElement>("button[data-pinkey]").forEach((kb) => {
          kb.onclick = () => {
            const k = kb.dataset.pinkey || "";
            if (k === "CLR") this.pinGate.clear();
            else if (k === "⌫") this.pinGate.backspace();
            else this.pinGate.appendDigit(k);
            inp.value = this.pinGate.getBuffer();
            errEl.textContent = "";
            const dotEls = box.querySelectorAll<HTMLElement>("span");
            dotEls.forEach((d, i) => { d.style.background = i < this.pinGate.getBuffer().length ? "#7ef0d2" : "transparent"; });
          };
        });
        this.panelEl.querySelector<HTMLButtonElement>("#cod-pin-unlock")!.onclick = attempt;
        return;
      }

      this.panelEl.innerHTML = `<div style="max-width:440px;">
        <h3 style="margin:0 0 8px;font:800 14px ui-monospace,monospace;color:#7ef0d2;">DOWNLOAD FULL TAR · UNLOCKED</h3>
        <div style="font:400 12px/1.5 system-ui;color:#a9bdc4;margin-bottom:14px;">
          Pure-JS POSIX <b>ustar</b> archive ready with FreeMilk deployment structure:<br/>
          <code>index.html</code>, <code>game.json</code> (v4.3.2), <code>manifest.webmanifest</code>, <code>sw.js</code>, <code>export.html</code>, <code>game.html</code>, and <code>README.txt</code>.
        </div>
        <button id="cod-dl-full-tar" type="button" style="width:100%;padding:13px 16px;border:0;border-radius:8px;background:linear-gradient(90deg,#d5ae58,#e6c87a);color:#0c1216;font:900 14px ui-monospace,monospace;letter-spacing:0.05em;cursor:pointer;box-shadow:0 6px 18px rgba(213,174,88,0.35);touch-action:manipulation;">Download Full TAR</button>
        <div id="cod-dl-status" style="margin-top:10px;font:700 12px ui-monospace,monospace;color:#7ef0d2;"></div>
        <button id="cod-pin-relock" type="button" style="margin-top:12px;padding:7px 12px;border-radius:6px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.06);color:#a9bdc4;font:700 11px ui-monospace,monospace;cursor:pointer;">Lock Panel</button>
      </div>`;
      const fullBtn = this.panelEl.querySelector<HTMLButtonElement>("#cod-dl-full-tar")!;
      const stat = this.panelEl.querySelector<HTMLElement>("#cod-dl-status")!;
      fullBtn.onclick = () => {
        const msg = this.cb.onDownloadTar();
        stat.textContent = msg;
      };
      this.panelEl.querySelector<HTMLButtonElement>("#cod-pin-relock")!.onclick = () => {
        this.pinGate.lock();
        this.renderPanel();
      };
      return;
    }

    if (this.activeTab === "settings") {
      this.panelEl.innerHTML = `<h3 style="margin:0 0 12px;font:800 14px ui-monospace,monospace;color:#7ef0d2;">SETTINGS</h3>
        <div style="display:flex;flex-direction:column;gap:10px;max-width:340px;">
          <button id="cod-btn-fs" type="button" style="padding:9px 12px;border-radius:6px;border:1px solid #d5ae58;background:rgba(213,174,88,0.16);color:#f0dfb2;font:700 12px ui-monospace,monospace;cursor:pointer;">Toggle Fullscreen</button>
          <div style="font:400 12px/1.5 system-ui;color:#a9bdc4;">
            <b>Controller:</b> R3 = Knife · RB = Frag Grenade · LT = True Iron-Sights ADS · L3 = Toggle Sprint · D-pad/Stick = Menu Nav · A = Select · B = Back
          </div>
        </div>`;
      this.panelEl.querySelector<HTMLButtonElement>("#cod-btn-fs")!.onclick = () => this.cb.onToggleFullscreen();
    }
  }
}
