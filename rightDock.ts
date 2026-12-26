/**
 * Compact, color-coded right-edge Progression & Loadout dock for Quantum Umbra v4.5.0.
 * Zero overlap with left #menu; includes Minimize / Expand (− / +) toggle button.
 */
export interface RightDockCallbacks {
  getState: () => {
    rank: number;
    title: string;
    xp: number;
    pct: number;
    kills: number;
    primary: string;
    unlocks: Array<{ weaponId: string; name: string; minLevel: number }>;
  };
  onSelectPrimary: (weaponId: string) => void;
  onCopyProfile: () => string;
  onImportProfile: (code: string) => boolean;
  onOpenOverhaul?: (tab: "gunsmith" | "loadouts" | "consumables" | "prestige") => void;
}

export class RightDock {
  private el: HTMLElement;
  private collapsed = false;
  private cb: RightDockCallbacks;
  private visible = true;

  constructor(cb: RightDockCallbacks) {
    this.cb = cb;
    this.el = document.createElement("aside");
    this.el.id = "umbra-right-dock";
    this.el.style.cssText =
      "position:fixed;right:12px;top:44px;width:230px;max-width:44vw;max-height:calc(100dvh - 56px);" +
      "overflow-y:auto;z-index:34;border-radius:10px;background:rgba(6,13,18,0.88);" +
      "border:1.5px solid rgba(126,240,210,0.42);box-shadow:0 12px 30px rgba(0,0,0,0.55);" +
      "color:#eaf2f5;font:11px/1.3 system-ui,-apple-system,sans-serif;touch-action:manipulation;";
    document.body.appendChild(this.el);
    this.render();
  }

  setVisible(show: boolean): void {
    this.visible = show;
    this.el.hidden = !show;
    this.el.style.display = show ? "block" : "none";
    if (show) this.render();
  }

  isCollapsed(): boolean {
    return this.collapsed;
  }

  toggleCollapse(): void {
    this.collapsed = !this.collapsed;
    this.render();
  }

  render(): void {
    if (!this.visible) return;
    const st = this.cb.getState();

    const header = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:7px 9px;background:rgba(16,42,38,0.7);border-bottom:1px solid rgba(126,240,210,0.28);">
        <span style="font:800 10px ui-monospace,monospace;letter-spacing:0.06em;color:#7ef0d2;">LV ${st.rank}/50 · ${st.title}</span>
        <button id="rdock-toggle" type="button" aria-label="${this.collapsed ? "Expand panel" : "Minimize panel"}" style="width:22px;height:22px;border-radius:5px;border:1px solid rgba(126,240,210,0.48);background:rgba(126,240,210,0.14);color:#7ef0d2;font:900 14px/1 ui-monospace,monospace;cursor:pointer;">${this.collapsed ? "+" : "−"}</button>
      </div>`;

    if (this.collapsed) {
      this.el.innerHTML = header;
      this.el.querySelector<HTMLButtonElement>("#rdock-toggle")!.onclick = () => this.toggleCollapse();
    this.el.querySelectorAll<HTMLButtonElement>("button[data-rdov]").forEach((b) => {
      b.onclick = () => this.cb.onOpenOverhaul?.((b.dataset.rdov as any) || "gunsmith");
    });
      return;
    }

    const opts = st.unlocks.map((u) => {
      const ok = st.rank >= u.minLevel;
      const act = st.primary === u.weaponId;
      return `<button type="button" data-rdpri="${u.weaponId}" ${ok ? "" : "disabled"} style="width:100%;text-align:left;padding:4px 7px;margin-top:3px;border-radius:5px;border:1px solid ${act ? "#d5ae58" : ok ? "rgba(182,124,255,0.34)" : "rgba(255,255,255,0.1)"};background:${act ? "rgba(213,174,88,0.22)" : ok ? "rgba(155,89,255,0.12)" : "rgba(255,255,255,0.03)"};color:${ok ? "#f2eef8" : "#6c7a82"};font:700 10px ui-monospace,monospace;cursor:${ok ? "pointer" : "not-allowed"};">${ok ? "●" : "🔒"} ${u.name}<span style="float:right;opacity:0.75;">Lv${u.minLevel}</span></button>`;
    }).join("");

    this.el.innerHTML = `${header}
      <div style="padding:8px 9px;border-bottom:1px solid rgba(126,240,210,0.2);">
        <div style="font:800 9px ui-monospace,monospace;color:#4ce0b3;letter-spacing:0.06em;margin-bottom:4px;">PROGRESSION</div>
        <div style="height:6px;border-radius:3px;background:rgba(255,255,255,0.14);overflow:hidden;margin-bottom:4px;">
          <div style="width:${st.pct.toFixed(1)}%;height:100%;background:linear-gradient(90deg,#2ecc71,#7ef0d2);"></div>
        </div>
        <div style="font:600 9px ui-monospace,monospace;color:#b2c8cf;margin-bottom:6px;">XP: ${Math.floor(st.xp)} · KILLS: ${st.kills}</div>
        <div style="display:flex;gap:4px;">
          <button id="rdock-copy" type="button" style="flex:1;padding:4px 5px;border-radius:4px;border:1px solid #4ce0b3;background:rgba(76,224,179,0.14);color:#7ef0d2;font:700 9px ui-monospace,monospace;cursor:pointer;">Copy Code</button>
          <button id="rdock-import" type="button" style="flex:1;padding:4px 5px;border-radius:4px;border:1px solid rgba(126,240,210,0.38);background:rgba(255,255,255,0.06);color:#d7eef0;font:700 9px ui-monospace,monospace;cursor:pointer;">Import</button>
        </div>
        <input id="rdock-code" type="text" placeholder="QU43-..." style="width:100%;box-sizing:border-box;margin-top:4px;padding:4px 6px;border-radius:4px;border:1px solid rgba(126,240,210,0.25);background:#071218;color:#eaf2f5;font:9px ui-monospace,monospace;" />
        <div id="rdock-msg" style="min-height:11px;font:600 9px ui-monospace,monospace;color:#7ef0d2;margin-top:2px;"></div>
      </div>
      <div style="padding:8px 9px;">
        <div style="font:800 9px ui-monospace,monospace;color:#d5ae58;letter-spacing:0.06em;margin-bottom:2px;">LOADOUT · <span style="color:#c49bff;">CLASS 1</span></div>
        ${opts}
        <div style="margin-top:6px;font:600 9px ui-monospace,monospace;color:#c9bdd8;opacity:0.9;">
          SEC: Kestrel-9 · MELEE: ${st.rank >= 10 ? "Bowie" : "Knife"} · GREN: Frag
        </div>
      </div>
      <div style="padding:7px 9px;border-top:1px solid rgba(126,240,210,0.2);display:grid;grid-template-columns:1fr 1fr;gap:4px;">
        <button type="button" data-rdov="gunsmith" style="padding:5px 4px;border-radius:5px;border:1px solid #4ade80;background:rgba(74,222,128,0.14);color:#bbf7d0;font:800 9px ui-monospace,monospace;cursor:pointer;">Gunsmith</button>
        <button type="button" data-rdov="loadouts" style="padding:5px 4px;border-radius:5px;border:1px solid #d5ae58;background:rgba(213,174,88,0.14);color:#f6e3a8;font:800 9px ui-monospace,monospace;cursor:pointer;">10 Loadouts</button>
        <button type="button" data-rdov="consumables" style="padding:5px 4px;border-radius:5px;border:1px solid #c084fc;background:rgba(192,132,252,0.14);color:#e9d5ff;font:800 9px ui-monospace,monospace;cursor:pointer;">Consumables</button>
        <button type="button" data-rdov="prestige" style="padding:5px 4px;border-radius:5px;border:1px solid #38bdf8;background:rgba(56,189,248,0.14);color:#bae6fd;font:800 9px ui-monospace,monospace;cursor:pointer;">Prestige</button>
      </div>
    `;

    this.el.querySelector<HTMLButtonElement>("#rdock-toggle")!.onclick = () => this.toggleCollapse();
    this.el.querySelectorAll<HTMLButtonElement>("button[data-rdpri]").forEach((b) => {
      b.onclick = () => { this.cb.onSelectPrimary(b.dataset.rdpri || "kestrel"); this.render(); };
    });
    const codeInp = this.el.querySelector<HTMLInputElement>("#rdock-code")!;
    const msgEl = this.el.querySelector<HTMLElement>("#rdock-msg")!;
    this.el.querySelector<HTMLButtonElement>("#rdock-copy")!.onclick = () => {
      const code = this.cb.onCopyProfile();
      codeInp.value = code;
      try { navigator.clipboard?.writeText(code).catch(() => {}); } catch {}
      msgEl.textContent = "Copied!";
    };
    this.el.querySelector<HTMLButtonElement>("#rdock-import")!.onclick = () => {
      msgEl.textContent = this.cb.onImportProfile(codeInp.value.trim()) ? "Imported!" : "Invalid code.";
      this.render();
    };
  }
}
