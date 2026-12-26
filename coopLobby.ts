import { mapCardStats } from "../game/map";
import type { LobbyPublicState } from "../net/lobbyProtocol";
import { sanitizeListing, sanitizeLobbyText } from "../net/lobbyDirectory";

export interface CoopLobbyHandlers {
  onHost: (opts: { name: string; maxPlayers: number; visibility: "public" | "private" }) => void;
  onJoin: () => void;
  onJoinSubmit: (room: string, password: string) => void;
  onPassword: (password: string) => void;
  onMap: (mapId: string) => void;
  onMeta: (opts: { name: string; maxPlayers: number; visibility: "public" | "private" }) => void;
  onInvite: () => void;
  onDeploy: () => void;
  onReady: (ready: boolean) => void;
  onKick: (id: string) => void;
  onBack: () => void;
  onBrowse: () => void;
  onJoinPublic: (room: string) => void;
}

export class CoopLobbyScreen {
  readonly root: HTMLElement;
  private handlers: CoopLobbyHandlers;

  constructor(parent: HTMLElement, handlers: CoopLobbyHandlers) {
    this.handlers = handlers;
    this.root = document.createElement("div");
    this.root.id = "coop-lobby";
    this.root.className = "hidden";
    this.root.innerHTML = `
      <div class="lobby-card">
        <p class="eyebrow">Co-op Lobby</p>
        <h2>Host / Join</h2>
        <p id="lobby-status">Choose Host or Join.</p>
        <p id="lobby-error" class="lobby-error"></p>
        <div class="lobby-row">
          <button id="lobby-host" type="button">Host Game</button>
          <button id="lobby-join" type="button">Join Game</button>
          <button id="lobby-browse" type="button">Available Games</button>
          <button id="lobby-back" type="button">Back</button>
        </div>
        <div id="lobby-host-setup" class="hidden">
          <label>Lobby Name <input id="lobby-name" value="Umbra Squad" /></label>
          <label>Max Players
            <select id="lobby-max">
              <option value="2">2</option>
              <option value="3">3</option>
              <option value="4" selected>4</option>
            </select>
          </label>
          <label>Visibility
            <select id="lobby-visibility">
              <option value="private" selected>Private</option>
              <option value="public">Public</option>
            </select>
          </label>
          <button id="lobby-host-go" type="button">Create Lobby</button>
        </div>
        <div id="lobby-browser" class="hidden">
          <p id="lobby-browser-status">Looking for public lobbies…</p>
          <button id="lobby-refresh" type="button">Refresh</button>
          <div id="lobby-list"></div>
        </div>
        <div id="lobby-join-form" class="hidden">
          <label>Room Code <input id="lobby-room" autocomplete="off" /></label>
          <label>Lobby Password <input id="lobby-pass" type="password" autocomplete="off" /></label>
          <button id="lobby-join-go" type="button">Enter Lobby</button>
        </div>
        <div id="lobby-host-panel" class="hidden">
          <p>Room <strong id="lobby-code">—</strong> · <span id="lobby-vis">private</span></p>
          <p id="lobby-meta-line"></p>
          <label>Lobby Password <input id="lobby-password" /></label>
          <div class="lobby-row">
            <button id="lobby-pass-save" type="button">Set Password</button>
            <button id="lobby-pass-clear" type="button">Clear Password</button>
          </div>
          <label>Map
            <select id="lobby-map"></select>
          </label>
          <button id="lobby-invite" type="button">Send Invite</button>
          <p id="lobby-invite-note"></p>
          <div id="lobby-slots"></div>
          <button id="lobby-deploy" type="button">DEPLOY</button>
          <button id="lobby-ready" type="button">Ready</button>
          <p id="lobby-wait" class="hidden">Waiting for host to deploy…</p>
        </div>
      </div>
    `;
    parent.appendChild(this.root);
    const map = this.root.querySelector<HTMLSelectElement>("#lobby-map");
    if (map) {
      map.innerHTML = mapCardStats().map((card) => `<option value="${card.id}">${card.name}</option>`).join("");
      map.addEventListener("change", () => this.handlers.onMap(map.value));
    }
    this.root.querySelector("#lobby-host")?.addEventListener("click", () => {
      this.root.querySelector("#lobby-host-setup")?.classList.remove("hidden");
      this.root.querySelector("#lobby-browser")?.classList.add("hidden");
      this.root.querySelector("#lobby-join-form")?.classList.add("hidden");
    });
    this.root.querySelector("#lobby-host-go")?.addEventListener("click", () => this.handlers.onHost(this.hostOptions()));
    this.root.querySelector("#lobby-join")?.addEventListener("click", () => this.handlers.onJoin());
    this.root.querySelector("#lobby-browse")?.addEventListener("click", () => this.handlers.onBrowse());
    this.root.querySelector("#lobby-refresh")?.addEventListener("click", () => this.handlers.onBrowse());
    this.root.querySelector("#lobby-back")?.addEventListener("click", () => this.handlers.onBack());
    this.root.querySelector("#lobby-join-go")?.addEventListener("click", () => {
      const room = this.root.querySelector<HTMLInputElement>("#lobby-room")?.value ?? "";
      const password = this.root.querySelector<HTMLInputElement>("#lobby-pass")?.value ?? "";
      this.handlers.onJoinSubmit(room, password);
    });
    this.root.querySelector("#lobby-pass-save")?.addEventListener("click", () => {
      const password = this.root.querySelector<HTMLInputElement>("#lobby-password")?.value ?? "";
      this.handlers.onPassword(password);
    });
    this.root.querySelector("#lobby-pass-clear")?.addEventListener("click", () => this.handlers.onPassword(""));
    this.root.querySelector("#lobby-invite")?.addEventListener("click", () => this.handlers.onInvite());
    this.root.querySelector("#lobby-deploy")?.addEventListener("click", () => this.handlers.onDeploy());
    this.root.querySelector("#lobby-ready")?.addEventListener("click", () => this.handlers.onReady(true));
  }

  show(open: boolean): void {
    this.root.classList.toggle("hidden", !open);
    document.body.classList.toggle("lobby-open", open);
  }

  hostOptions(): { name: string; maxPlayers: number; visibility: "public" | "private" } {
    const name = this.root.querySelector<HTMLInputElement>("#lobby-name")?.value ?? "Umbra Squad";
    const maxPlayers = Number(this.root.querySelector<HTMLSelectElement>("#lobby-max")?.value ?? 4);
    const visibility = (this.root.querySelector<HTMLSelectElement>("#lobby-visibility")?.value ?? "private") as "public" | "private";
    return { name, maxPlayers, visibility };
  }

  showJoinForm(): void {
    this.root.querySelector("#lobby-join-form")?.classList.remove("hidden");
    this.root.querySelector("#lobby-host-panel")?.classList.add("hidden");
    this.root.querySelector("#lobby-browser")?.classList.add("hidden");
    this.root.querySelector("#lobby-host-setup")?.classList.add("hidden");
  }

  showBrowser(): void {
    this.root.querySelector("#lobby-browser")?.classList.remove("hidden");
    this.root.querySelector("#lobby-join-form")?.classList.add("hidden");
    this.root.querySelector("#lobby-host-setup")?.classList.add("hidden");
    this.root.querySelector("#lobby-host-panel")?.classList.add("hidden");
  }

  renderBrowser(listings: Array<{ roomCode: string; name: string; hostName: string; players: number; maxPlayers: number; mapId: string; status: string }>, status: string): void {
    this.showBrowser();
    const note = this.root.querySelector("#lobby-browser-status");
    if (note) note.textContent = status;
    const list = this.root.querySelector("#lobby-list");
    if (!list) return;
    list.replaceChildren();
    const safe = listings
      .map((lobby) => sanitizeListing({ ...lobby, visibility: "public" }))
      .filter((lobby): lobby is NonNullable<typeof lobby> => Boolean(lobby));
    if (!safe.length) {
      const empty = document.createElement("p");
      empty.textContent = "No public lobbies are online right now.";
      list.appendChild(empty);
      return;
    }
    for (const lobby of safe) {
      const slot = document.createElement("div");
      slot.className = "slot";
      const title = document.createElement("strong");
      title.textContent = lobby.name;
      const meta = document.createElement("span");
      meta.textContent = ` · ${lobby.hostName}`;
      const line = document.createElement("div");
      line.textContent = `${lobby.players}/${lobby.maxPlayers} · ${lobby.mapId} · ${lobby.status}`;
      const join = document.createElement("button");
      join.type = "button";
      join.textContent = "Join";
      join.addEventListener("click", () => this.handlers.onJoinPublic(lobby.roomCode));
      slot.append(title, meta, document.createElement("br"), line, join);
      list.appendChild(slot);
    }
  }

  setStatus(text: string): void {
    const el = this.root.querySelector("#lobby-status");
    if (el) el.textContent = text;
  }

  setError(text: string): void {
    const el = this.root.querySelector("#lobby-error");
    if (el) el.textContent = text;
  }

  setInviteNote(text: string): void {
    const el = this.root.querySelector("#lobby-invite-note");
    if (el) el.textContent = text;
  }

  render(state: LobbyPublicState, role: "host" | "guest", password: string): void {
    this.root.querySelector("#lobby-host-panel")?.classList.remove("hidden");
    this.root.querySelector("#lobby-join-form")?.classList.add("hidden");
    this.root.querySelector("#lobby-browser")?.classList.add("hidden");
    this.root.querySelector("#lobby-host-setup")?.classList.add("hidden");
    const code = this.root.querySelector("#lobby-code");
    if (code) code.textContent = state.roomCode;
    const vis = this.root.querySelector("#lobby-vis");
    if (vis) vis.textContent = state.visibility ?? "private";
    const meta = this.root.querySelector("#lobby-meta-line");
    if (meta) {
      meta.textContent = `${sanitizeLobbyText(state.name, "Umbra Squad")} · ${state.players.length}/${state.maxPlayers ?? 4} · ${sanitizeLobbyText(state.hostName, "Host", 24)}`;
    }
    const pass = this.root.querySelector<HTMLInputElement>("#lobby-password");
    if (pass && role === "host") pass.value = password;
    const map = this.root.querySelector<HTMLSelectElement>("#lobby-map");
    if (map) {
      map.value = state.mapId;
      map.disabled = role !== "host";
    }
    const slots = this.root.querySelector("#lobby-slots");
    if (slots) {
      slots.replaceChildren();
      for (const player of state.players) {
        const slot = document.createElement("div");
        slot.className = "slot";
        const name = document.createElement("strong");
        name.textContent = sanitizeLobbyText(player.name, player.role === "host" ? "Host" : "Guest", 24);
        const stateLabel = document.createElement("span");
        const allowed = player.state === "HOST" || player.state === "READY" || player.state === "CONNECTED" || player.state === "JOINING";
        stateLabel.textContent = ` · ${allowed ? player.state : "CONNECTED"} `;
        slot.append(name, stateLabel);
        if (role === "host" && player.role === "guest") {
          const kick = document.createElement("button");
          kick.type = "button";
          kick.textContent = "Kick";
          const kickId = sanitizeLobbyText(player.id, "", 80);
          kick.addEventListener("click", () => this.handlers.onKick(kickId));
          slot.appendChild(kick);
        }
        slots.appendChild(slot);
      }
    }
    this.root.querySelector("#lobby-deploy")?.classList.toggle("hidden", role !== "host");
    this.root.querySelector("#lobby-ready")?.classList.toggle("hidden", role !== "guest");
    this.root.querySelector("#lobby-invite")?.classList.toggle("hidden", role !== "host");
    this.root.querySelector("#lobby-wait")?.classList.toggle("hidden", !(role === "guest" && state.phase === "prelobby"));
    this.root.querySelector("#lobby-password")?.classList.toggle("hidden", role !== "host");
  }
}
