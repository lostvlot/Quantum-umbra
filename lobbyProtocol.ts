export const LOBBY_REJECT = "Invalid invite link or wrong lobby password";

export interface LobbyInvite {
  roomCode: string | null;
  key: string | null;
}

export interface LobbyAuthRequest {
  type: "auth";
  token?: string;
  passwordHash?: string;
}

export interface LobbySecrets {
  roomCode: string;
  token: string;
  salt: string;
  passwordHash: string;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function randomToken(bytes = 18): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64Url(buf);
}

export function generateLobbyCode(): string {
  const buf = new Uint8Array(4);
  crypto.getRandomValues(buf);
  let tail = "";
  for (const b of buf) tail += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `UMBRA-${tail}`;
}

export function generateLobbyPassword(): string {
  const buf = new Uint8Array(6);
  crypto.getRandomValues(buf);
  let out = "";
  for (const b of buf) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

export function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function hashLobbyPassword(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64Url(new Uint8Array(digest));
}

export function buildInviteUrl(baseUrl: string, roomCode: string, token: string): string {
  const url = new URL(baseUrl);
  url.search = "";
  url.hash = `lobby=${encodeURIComponent(roomCode)}&key=${encodeURIComponent(token)}`;
  return url.toString();
}

export function parseLobbyInvite(href: string): LobbyInvite {
  try {
    const url = new URL(href, "https://quantum-umbra.apps.grok.bot/");
    const hash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
    const fromHash = new URLSearchParams(hash);
    const room = fromHash.get("lobby") || url.searchParams.get("lobby");
    const key = fromHash.get("key") || url.searchParams.get("key");
    return { roomCode: room ? room.trim().toUpperCase() : null, key: key ? key.trim() : null };
  } catch { return { roomCode: null, key: null }; }
}

export function inviteLeaksPassword(url: string, password: string): boolean {
  if (!password) return false;
  return url.includes(password);
}

export function tokensMatch(expected: string, offered: string | undefined): boolean {
  if (!expected || !offered) return false;
  if (expected.length !== offered.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ offered.charCodeAt(i);
  return diff === 0;
}

export async function authorizeGuest(
  secrets: LobbySecrets,
  request: LobbyAuthRequest,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (tokensMatch(secrets.token, request.token)) return { ok: true };
  if (request.passwordHash && request.passwordHash === secrets.passwordHash) return { ok: true };
  return { ok: false, error: LOBBY_REJECT };
}

export type LobbyPhase = "prelobby" | "playing";

export interface LobbyPlayerSlot {
  id: string;
  name: string;
  role: "host" | "guest";
  state: "HOST" | "READY" | "CONNECTED" | "JOINING";
}

export interface LobbyPublicState {
  roomCode: string;
  mapId: string;
  phase: LobbyPhase;
  wave: number;
  players: LobbyPlayerSlot[];
  name: string;
  hostName: string;
  maxPlayers: number;
  visibility: "public" | "private";
}

export function applyMapSync(state: LobbyPublicState, mapId: string): LobbyPublicState {
  return { ...state, mapId };
}

export function applyDeploy(state: LobbyPublicState): LobbyPublicState {
  return { ...state, phase: "playing", wave: Math.max(1, state.wave) };
}

export interface LateJoinSnapshot {
  mapId: string;
  wave: number;
  phase: "playing";
  host: { x: number; z: number; yaw: number };
}

export function admitLateJoin(snapshot: LateJoinSnapshot | null): LateJoinSnapshot | null {
  if (!snapshot || snapshot.phase !== "playing" || !snapshot.mapId) return null;
  return snapshot;
}
