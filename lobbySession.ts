import Peer, { type DataConnection } from "peerjs";
import {
  LOBBY_REJECT,
  authorizeGuest,
  generateLobbyCode,
  generateLobbyPassword,
  hashLobbyPassword,
  randomToken,
  type LateJoinSnapshot,
  type LobbyPlayerSlot,
  type LobbyPublicState,
} from "./lobbyProtocol";

export type LobbyRole = "host" | "guest";

export interface LobbySessionHandlers {
  onStatus: (status: string) => void;
  onState: (state: LobbyPublicState) => void;
  onRejected: (error: string) => void;
  onDeploy: (mapId: string, snapshot: LateJoinSnapshot | null) => void;
  onPeerPose?: (pose: { x: number; z: number; yaw: number }) => void;
}

export class LobbySession {
  role: LobbyRole;
  roomCode = "";
  token = "";
  salt = "";
  password = "";
  passwordHash = "";
  mapId = "umbra-9";
  lobbyName = "Umbra Squad";
  hostName = "Host";
  maxPlayers = 4;
  visibility: "public" | "private" = "private";
  phase: "prelobby" | "playing" = "prelobby";
  wave = 0;
  status = "Idle";
  players: LobbyPlayerSlot[] = [];
  private peer: Peer | null = null;
  private conns = new Map<string, DataConnection>();
  private admitted = new Set<string>();
  private handlers: LobbySessionHandlers;
  private hostPose = { x: 0, z: 0, yaw: 0 };

  constructor(role: LobbyRole, handlers: LobbySessionHandlers) {
    this.role = role;
    this.handlers = handlers;
  }

  publicState(): LobbyPublicState {
    return {
      roomCode: this.roomCode,
      mapId: this.mapId,
      phase: this.phase,
      wave: this.wave,
      players: this.players,
      name: this.lobbyName,
      hostName: this.hostName,
      maxPlayers: this.maxPlayers,
      visibility: this.visibility,
    };
  }

  async host(mapId: string, options: { name?: string; hostName?: string; maxPlayers?: number; visibility?: "public" | "private" } = {}): Promise<void> {
    this.role = "host";
    this.mapId = mapId;
    this.lobbyName = options.name?.trim() || "Umbra Squad";
    this.hostName = options.hostName?.trim() || "Host";
    this.maxPlayers = Math.max(2, Math.min(4, options.maxPlayers ?? 4));
    this.visibility = options.visibility ?? "private";
    this.roomCode = generateLobbyCode();
    this.token = randomToken();
    this.salt = randomToken(12);
    this.password = this.visibility === "public" ? "" : generateLobbyPassword();
    this.passwordHash = this.password ? await hashLobbyPassword(this.password, this.salt) : "";
    this.phase = "prelobby";
    this.players = [{ id: "host", name: "Host", role: "host", state: "HOST" }];
    this.openPeer(`qu-${this.roomCode}-host`);
    this.emitState();
  }

  async setPassword(password: string): Promise<void> {
    this.password = password;
    this.salt = randomToken(12);
    this.passwordHash = password ? await hashLobbyPassword(password, this.salt) : "";
  }

  setMap(mapId: string): void {
    this.mapId = mapId;
    this.broadcast({ type: "lobby", state: this.publicState() });
    this.emitState();
  }

  setLobbyMeta(partial: { name?: string; maxPlayers?: number; visibility?: "public" | "private" }): void {
    if (partial.name) this.lobbyName = partial.name.trim() || this.lobbyName;
    if (partial.maxPlayers) this.maxPlayers = Math.max(2, Math.min(4, partial.maxPlayers));
    if (partial.visibility) this.visibility = partial.visibility;
    this.broadcast({ type: "lobby", state: this.publicState() });
    this.emitState();
  }

  setReady(ready: boolean): void {
    const me = this.players.find((p) => p.role === "guest" && p.id !== "host");
    if (me) me.state = ready ? "READY" : "CONNECTED";
    this.sendHost({ type: "ready", ready });
    this.emitState();
  }

  markPlaying(wave: number, pose: { x: number; z: number; yaw: number }): void {
    this.phase = "playing";
    this.wave = wave;
    this.hostPose = pose;
  }

  deploy(): void {
    this.phase = "playing";
    this.wave = Math.max(1, this.wave);
    this.broadcast({ type: "deploy", mapId: this.mapId, snapshot: null });
    this.handlers.onDeploy(this.mapId, null);
    this.emitState();
  }

  sendPose(pose: { x: number; z: number; yaw: number }): void {
    this.hostPose = pose;
    if (this.role === "host") this.broadcast({ type: "pose", pose, wave: this.wave, mapId: this.mapId });
    else this.sendHost({ type: "pose", pose });
  }

  kick(peerId: string): void {
    const conn = this.conns.get(peerId);
    conn?.send({ type: "reject", error: "Removed by host" });
    conn?.close();
    this.conns.delete(peerId);
    this.admitted.delete(peerId);
    this.players = this.players.filter((p) => p.id !== peerId);
    this.broadcast({ type: "lobby", state: this.publicState() });
    this.emitState();
  }

  join(roomCode: string, auth: { token?: string; password?: string }): void {
    this.role = "guest";
    this.roomCode = roomCode.trim().toUpperCase();
    this.pendingAuth = auth;
    this.setStatus("Connecting…");
    this.openPeer(`qu-${this.roomCode}-${randomToken(4).toLowerCase()}`);
  }

  private pendingAuth: { token?: string; password?: string } = {};

  close(): void {
    for (const conn of this.conns.values()) conn.close();
    this.conns.clear();
    this.peer?.destroy();
    this.peer = null;
  }

  private openPeer(id: string): void {
    this.peer?.destroy();
    this.peer = new Peer(id, { host: "0.peerjs.com", port: 443, path: "/", secure: true });
    this.peer.on("open", () => {
      if (this.role === "host") this.setStatus("Waiting for guests…");
      else {
        this.setStatus("Waiting for host…");
        const conn = this.peer!.connect(`qu-${this.roomCode}-host`, { reliable: true });
        this.bindGuest(conn);
      }
    });
    this.peer.on("connection", (conn) => {
      if (this.role === "host") this.bindHost(conn);
    });
    this.peer.on("error", (err) => {
      const message = String(err.message || err);
      if (/could not connect|peer-unavailable|not found/i.test(message)) this.setStatus("Host offline / unreachable");
      else this.setStatus(`Signaling error: ${message}`);
    });
  }

  private bindHost(conn: DataConnection): void {
    const peerId = conn.peer;
    this.conns.set(peerId, conn);
    conn.on("open", () => {
      conn.send({ type: "challenge", salt: this.salt, roomCode: this.roomCode });
    });
    conn.on("data", (raw) => {
      void this.onHostData(peerId, conn, raw);
    });
    conn.on("close", () => {
      this.admitted.delete(peerId);
      this.players = this.players.filter((p) => p.id !== peerId);
      this.emitState();
    });
  }

  private async onHostData(peerId: string, conn: DataConnection, raw: unknown): Promise<void> {
    const msg = raw as { type?: string; token?: string; passwordHash?: string; ready?: boolean; pose?: { x: number; z: number; yaw: number } };
    if (msg.type === "auth") {
      const openPublic = this.visibility === "public" && !this.passwordHash;
      const result = openPublic
        ? ({ ok: true } as const)
        : await authorizeGuest(
            { roomCode: this.roomCode, token: this.token, salt: this.salt, passwordHash: this.passwordHash },
            { type: "auth", token: msg.token, passwordHash: msg.passwordHash },
          );
      if (!result.ok) {
        conn.send({ type: "reject", error: LOBBY_REJECT });
        conn.close();
        this.conns.delete(peerId);
        return;
      }
      if (this.players.length >= this.maxPlayers && !this.players.some((p) => p.id === peerId)) {
        conn.send({ type: "reject", error: "Lobby is full" });
        conn.close();
        this.conns.delete(peerId);
        return;
      }
      this.admitted.add(peerId);
      if (!this.players.some((p) => p.id === peerId)) {
        this.players.push({ id: peerId, name: "Guest", role: "guest", state: "CONNECTED" });
      }
      conn.send({ type: "welcome", state: this.publicState() });
      if (this.phase === "playing") {
        conn.send({
          type: "deploy",
          mapId: this.mapId,
          snapshot: {
            mapId: this.mapId,
            wave: Math.max(1, this.wave),
            phase: "playing",
            host: this.hostPose,
          } satisfies LateJoinSnapshot,
        });
      }
      this.broadcast({ type: "lobby", state: this.publicState() });
      this.emitState();
      this.setStatus("Connected");
      return;
    }
    if (!this.admitted.has(peerId)) return;
    if (msg.type === "ready") {
      const slot = this.players.find((p) => p.id === peerId);
      if (slot) slot.state = msg.ready ? "READY" : "CONNECTED";
      this.broadcast({ type: "lobby", state: this.publicState() });
      this.emitState();
    }
    if (msg.type === "pose" && msg.pose) this.handlers.onPeerPose?.(msg.pose);
  }

  private bindGuest(conn: DataConnection): void {
    this.conns.set("host", conn);
    conn.on("open", () => this.setStatus("Waiting for host…"));
    conn.on("data", (raw) => {
      void this.onGuestData(conn, raw);
    });
    conn.on("close", () => this.setStatus("Host offline / unreachable"));
  }

  private async onGuestData(conn: DataConnection, raw: unknown): Promise<void> {
    const msg = raw as {
      type?: string;
      salt?: string;
      error?: string;
      state?: LobbyPublicState;
      mapId?: string;
      snapshot?: LateJoinSnapshot | null;
      pose?: { x: number; z: number; yaw: number };
    };
    if (msg.type === "challenge" && msg.salt) {
      this.salt = msg.salt;
      const passwordHash = this.pendingAuth.password
        ? await hashLobbyPassword(this.pendingAuth.password, this.salt)
        : undefined;
      conn.send({ type: "auth", token: this.pendingAuth.token, passwordHash });
      return;
    }
    if (msg.type === "reject") {
      this.setStatus(msg.error === LOBBY_REJECT ? "Wrong password" : msg.error || LOBBY_REJECT);
      this.handlers.onRejected(msg.error || LOBBY_REJECT);
      return;
    }
    if (msg.type === "welcome" && msg.state) {
      this.applyRemote(msg.state);
      this.setStatus("Connected");
      return;
    }
    if (msg.type === "lobby" && msg.state) {
      this.applyRemote(msg.state);
      return;
    }
    if (msg.type === "deploy" && msg.mapId) {
      this.phase = "playing";
      this.mapId = msg.mapId;
      this.handlers.onDeploy(msg.mapId, msg.snapshot ?? null);
      return;
    }
    if (msg.type === "pose" && msg.pose) this.handlers.onPeerPose?.(msg.pose);
  }

  private applyRemote(state: LobbyPublicState): void {
    this.roomCode = state.roomCode;
    this.mapId = state.mapId;
    this.phase = state.phase;
    this.wave = state.wave;
    this.players = state.players;
    this.emitState();
  }

  private broadcast(payload: unknown): void {
    for (const [id, conn] of this.conns) {
      if (this.role === "host" && !this.admitted.has(id)) continue;
      if (conn.open) conn.send(payload);
    }
  }

  private sendHost(payload: unknown): void {
    const conn = this.conns.get("host");
    if (conn?.open) conn.send(payload);
  }

  private setStatus(status: string): void {
    this.status = status;
    this.handlers.onStatus(status);
  }

  private emitState(): void {
    this.handlers.onState(this.publicState());
  }
}
