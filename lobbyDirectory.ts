import Peer, { type DataConnection } from "peerjs";

export const DIRECTORY_PEER_ID = "qu-umbra-public-directory";
export const DIRECTORY_MAX_LISTINGS = 32;
export const DIRECTORY_MAX_MESSAGE = 2048;
export const DIRECTORY_RATE_WINDOW_MS = 5000;
export const DIRECTORY_RATE_MAX = 8;

const ROOM_RE = /^UMBRA-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;
const MAP_IDS = new Set([
  "umbra-9",
  "kino",
  "ascension",
  "five",
  "moon",
  "the-giant",
]);

export interface PublicLobbyListing {
  roomCode: string;
  name: string;
  hostName: string;
  players: number;
  maxPlayers: number;
  mapId: string;
  status: "prelobby" | "playing";
  visibility: "public" | "private";
  updatedAt: number;
}

type DirectoryMessage =
  | { type: "hello" }
  | { type: "list"; lobbies: PublicLobbyListing[] }
  | { type: "publish"; listing: PublicLobbyListing }
  | { type: "remove"; roomCode: string };

export function sanitizeLobbyText(value: unknown, fallback: string, max = 32): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[^\w .,'\-]/g, "").trim().slice(0, max);
  return cleaned || fallback;
}

export function sanitizeRoomCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return ROOM_RE.test(code) ? code : null;
}

export function sanitizeListing(raw: unknown): PublicLobbyListing | null {
  if (!raw || typeof raw !== "object") return null;
  const listing = raw as Partial<PublicLobbyListing>;
  const roomCode = sanitizeRoomCode(listing.roomCode);
  if (!roomCode) return null;
  const mapId = typeof listing.mapId === "string" && MAP_IDS.has(listing.mapId) ? listing.mapId : null;
  if (!mapId) return null;
  const status = listing.status === "playing" ? "playing" : listing.status === "prelobby" ? "prelobby" : null;
  if (!status) return null;
  if (listing.visibility !== "public") return null;
  const players = Number(listing.players);
  const maxPlayers = Number(listing.maxPlayers);
  if (!Number.isFinite(players) || !Number.isFinite(maxPlayers)) return null;
  return {
    roomCode,
    name: sanitizeLobbyText(listing.name, "Umbra Squad"),
    hostName: sanitizeLobbyText(listing.hostName, "Host", 24),
    players: Math.max(1, Math.min(4, Math.floor(players))),
    maxPlayers: Math.max(2, Math.min(4, Math.floor(maxPlayers))),
    mapId,
    status,
    visibility: "public",
    updatedAt: Date.now(),
  };
}

export function messageTooLarge(raw: unknown): boolean {
  try {
    return JSON.stringify(raw).length > DIRECTORY_MAX_MESSAGE;
  } catch {
    return true;
  }
}

export class LobbyDirectory {
  status = "Idle";
  listings: PublicLobbyListing[] = [];
  private peer: Peer | null = null;
  private hostConn: DataConnection | null = null;
  private guests = new Map<string, DataConnection>();
  private listingsByRoom = new Map<string, PublicLobbyListing>();
  private owners = new Map<string, string>();
  private hits = new Map<string, number[]>();
  private role: "idle" | "directory" | "client" = "idle";
  private onChange: ((listings: PublicLobbyListing[], status: string) => void) | null = null;

  watch(onChange: (listings: PublicLobbyListing[], status: string) => void): void {
    this.onChange = onChange;
    this.connect();
  }

  publish(listing: PublicLobbyListing): void {
    const clean = sanitizeListing(listing);
    if (!clean) return;
    this.listingsByRoom.set(clean.roomCode, clean);
    if (this.role === "directory") this.broadcastList();
    else this.hostConn?.send({ type: "publish", listing: clean } satisfies DirectoryMessage);
  }

  remove(roomCode: string): void {
    const code = sanitizeRoomCode(roomCode);
    if (!code) return;
    this.listingsByRoom.delete(code);
    this.owners.delete(code);
    if (this.role === "directory") this.broadcastList();
    else this.hostConn?.send({ type: "remove", roomCode: code } satisfies DirectoryMessage);
  }

  refresh(): void {
    this.prune();
    if (this.role === "client") this.hostConn?.send({ type: "hello" } satisfies DirectoryMessage);
    this.emit();
  }

  close(): void {
    this.hostConn?.close();
    for (const conn of this.guests.values()) conn.close();
    this.guests.clear();
    this.peer?.destroy();
    this.peer = null;
    this.role = "idle";
  }

  private connect(): void {
    this.close();
    this.status = "Connecting to public lobby directory…";
    this.emit();
    const client = new Peer({ host: "0.peerjs.com", port: 443, path: "/", secure: true });
    this.peer = client;
    client.on("open", () => {
      const conn = client.connect(DIRECTORY_PEER_ID, { reliable: true });
      this.hostConn = conn;
      this.role = "client";
      conn.on("open", () => {
        this.status = "Directory connected";
        conn.send({ type: "hello" } satisfies DirectoryMessage);
        this.emit();
      });
      conn.on("data", (raw) => this.onClientData(raw));
      conn.on("close", () => {
        this.status = "Directory offline";
        this.emit();
      });
      conn.on("error", () => {
        this.status = "Directory unreachable";
        this.emit();
      });
    });
    client.on("error", (err) => {
      const message = String(err.message || err);
      if (/unavailable|not found|could not connect/i.test(message)) this.becomeDirectory();
      else {
        this.status = `Directory error: ${message}`;
        this.emit();
      }
    });
  }

  private becomeDirectory(): void {
    this.peer?.destroy();
    this.role = "directory";
    this.status = "Hosting public lobby directory";
    const peer = new Peer(DIRECTORY_PEER_ID, { host: "0.peerjs.com", port: 443, path: "/", secure: true });
    this.peer = peer;
    peer.on("open", () => this.emit());
    peer.on("connection", (conn) => {
      if (this.guests.size >= 48) {
        conn.close();
        return;
      }
      this.guests.set(conn.peer, conn);
      conn.on("data", (raw) => this.onDirectoryData(conn, raw));
      conn.on("close", () => {
        this.guests.delete(conn.peer);
        this.dropOwnedBy(conn.peer);
      });
    });
    peer.on("error", (err) => {
      this.status = `Directory host error: ${String(err.message || err)}`;
      this.emit();
    });
    this.emit();
  }

  private onClientData(raw: unknown): void {
    if (messageTooLarge(raw)) return;
    const msg = raw as DirectoryMessage;
    if (msg?.type === "list" && Array.isArray(msg.lobbies)) {
      this.listings = msg.lobbies
        .slice(0, DIRECTORY_MAX_LISTINGS)
        .map((lobby) => sanitizeListing(lobby))
        .filter((lobby): lobby is PublicLobbyListing => Boolean(lobby));
      this.status = this.listings.length ? "Public lobbies updated" : "No public lobbies online";
      this.emit();
    }
  }

  private onDirectoryData(conn: DataConnection, raw: unknown): void {
    if (messageTooLarge(raw) || !this.allow(conn.peer)) return;
    const msg = raw as DirectoryMessage;
    if (msg?.type === "hello") {
      conn.send({ type: "list", lobbies: this.publicList() } satisfies DirectoryMessage);
      return;
    }
    if (msg?.type === "publish") {
      const listing = sanitizeListing(msg.listing);
      if (!listing) return;
      const owner = this.owners.get(listing.roomCode);
      if (owner && owner !== conn.peer) return;
      if (!owner && this.listingsByRoom.size >= DIRECTORY_MAX_LISTINGS) return;
      this.owners.set(listing.roomCode, conn.peer);
      this.listingsByRoom.set(listing.roomCode, listing);
      this.broadcastList();
      return;
    }
    if (msg?.type === "remove") {
      const code = sanitizeRoomCode(msg.roomCode);
      if (!code) return;
      if (this.owners.get(code) !== conn.peer) return;
      this.listingsByRoom.delete(code);
      this.owners.delete(code);
      this.broadcastList();
    }
  }

  private allow(peerId: string): boolean {
    const now = Date.now();
    const recent = (this.hits.get(peerId) ?? []).filter((t) => now - t < DIRECTORY_RATE_WINDOW_MS);
    if (recent.length >= DIRECTORY_RATE_MAX) {
      this.hits.set(peerId, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(peerId, recent);
    return true;
  }

  private dropOwnedBy(peerId: string): void {
    let changed = false;
    for (const [code, owner] of this.owners) {
      if (owner !== peerId) continue;
      this.owners.delete(code);
      this.listingsByRoom.delete(code);
      changed = true;
    }
    if (changed) this.broadcastList();
  }

  private publicList(): PublicLobbyListing[] {
    this.prune();
    return [...this.listingsByRoom.values()].filter((lobby) => lobby.visibility === "public");
  }

  private prune(): void {
    const now = Date.now();
    for (const [code, listing] of this.listingsByRoom) {
      if (now - listing.updatedAt > 20000) {
        this.listingsByRoom.delete(code);
        this.owners.delete(code);
      }
    }
    if (this.role === "directory") this.listings = this.publicList();
  }

  private broadcastList(): void {
    const lobbies = this.publicList();
    this.listings = lobbies;
    for (const conn of this.guests.values()) conn.send({ type: "list", lobbies } satisfies DirectoryMessage);
    this.emit();
  }

  private emit(): void {
    this.onChange?.(this.listings, this.status);
  }
}
