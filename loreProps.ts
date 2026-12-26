// @ts-nocheck
/**
 * loreProps.ts — Environmental storytelling & diegetic wayfinding props
 * for Project Quantum Umbra: The Infinite Dead.
 *
 * Built in WORLD coordinates matching src/game/map.ts, so the returned root
 * group is added to the scene at the origin with no transform.
 * Only dependency: "three". Every texture is a procedural CanvasTexture — no downloads.
 *
 * Design rules:
 *   - Decorative only. Nothing adds collision. Floor clutter is flat or low
 *     (< 0.6 m) and tucked against walls, existing PROPS crates, or barricade
 *     aprons, so players never meet invisible or trip-worthy obstacles.
 *   - Opaque solid pieces are merged into ONE vertex-coloured mesh per room.
 *     Each readable sign / decal is one plane with a cached CanvasTexture.
 *   - No dynamic lights: flashlight beams and CRT glow are additive / basic materials.
 *   - Power signage flips POWER OFFLINE (red) -> POWER ONLINE (green) via setPower().
 */

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type LoreRoomId =
  | "bay"
  | "east"
  | "power"
  | "north"
  | "lab"
  | "west"
  | "archives"
  | "south"
  | "chamber"
  | "secret";

export type LoreDetail = "low" | "balanced" | "high";

export interface LorePropsOptions {
  /** Rooms to build. Default: all. Accepts "chamber" or "secret". */
  rooms?: LoreRoomId[];
  /** "low" halves canvas resolution for older phones. Default "balanced". */
  detail?: LoreDetail;
  /** Max anisotropy for sign textures. Default 4. */
  anisotropy?: number;
  /** Initial power state (snap.power). Default false. */
  powerOn?: boolean;
}

export interface LoreSyncState {
  /** snap.power */
  power: boolean;
  /** snap.event === "powerdip" — powered signage / CRTs flicker. */
  powerDip?: boolean;
}

export interface LorePropsStats {
  drawCalls: number;
  triangles: number;
  textures: number;
  placements: number;
}

export interface LorePlacement {
  room: string;
  kind: string;
  /** Text shown / description. */
  what: string;
  x: number;
  y: number;
  z: number;
  surface: string;
}

export interface LoreProps {
  /** Add this to the scene at the origin. */
  root: THREE.Group;
  /** Per-room groups keyed by map id (the chamber is "secret"). */
  rooms: Partial<Record<Exclude<LoreRoomId, "chamber">, THREE.Group>>;
  /** Every placed prop, for docs / debugging. */
  placements: LorePlacement[];
  /** Flip all POWER OFFLINE / POWER ONLINE signage. Safe to call every frame. */
  setPower(on: boolean): void;
  /** Convenience: call from GameRenderer.sync(snap, dt). */
  sync(state: LoreSyncState, dt: number, elapsed: number): void;
  /** Advance CRT flicker / emergency blink. */
  update(dt: number, elapsed: number): void;
  stats(): LorePropsStats;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Map facts (mirrored from src/game/map.ts so this file stays standalone)
// ---------------------------------------------------------------------------

interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

type RoomKey = Exclude<LoreRoomId, "chamber">;

const ROOM_BOUNDS: Record<RoomKey, Bounds> = {
  bay: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
  east: { minX: 10, maxX: 16, minZ: -2.5, maxZ: 2.5 },
  power: { minX: 16, maxX: 30, minZ: -8, maxZ: 8 },
  north: { minX: 22, maxX: 28, minZ: 8, maxZ: 16 },
  lab: { minX: 12, maxX: 32, minZ: 16, maxZ: 32 },
  west: { minX: 4, maxX: 12, minZ: 22, maxZ: 28 },
  archives: { minX: -12, maxX: 4, minZ: 16, maxZ: 34 },
  south: { minX: -8, maxX: -2, minZ: 10, maxZ: 16 },
  secret: { minX: -28, maxX: -12, minZ: 20, maxZ: 34 },
};

const ALL_ROOMS: RoomKey[] = ["bay", "east", "power", "north", "lab", "west", "archives", "south", "secret"];

function normalizeRoom(id: LoreRoomId): RoomKey {
  return id === "chamber" ? "secret" : id;
}

/** Offset from the wall's inner face into the room, to avoid z-fighting. */
const WALL_EPS = 0.018;
/** Main renderer wall boxes are 4.4 m tall; keep wall props under that. */
const WALL_TOP = 4.3;

type WallSide = "north" | "south" | "east" | "west";

function wallPose(room: RoomKey, side: WallSide, along: number): { x: number; z: number; ry: number; nx: number; nz: number } {
  const b = ROOM_BOUNDS[room];
  switch (side) {
    case "north":
      return { x: along, z: b.maxZ - WALL_EPS, ry: Math.PI, nx: 0, nz: -1 };
    case "south":
      return { x: along, z: b.minZ + WALL_EPS, ry: 0, nx: 0, nz: 1 };
    case "east":
      return { x: b.maxX - WALL_EPS, z: along, ry: -Math.PI / 2, nx: -1, nz: 0 };
    case "west":
      return { x: b.minX + WALL_EPS, z: along, ry: Math.PI / 2, nx: 1, nz: 0 };
  }
}

// ---------------------------------------------------------------------------
// Canvas / texture cache
// ---------------------------------------------------------------------------

class TextureCache {
  private cache = new Map<string, THREE.CanvasTexture>();
  readonly scale: number;
  readonly anisotropy: number;

  constructor(detail: LoreDetail, anisotropy: number) {
    this.scale = detail === "low" ? 0.5 : 1;
    this.anisotropy = anisotropy;
  }

  get size(): number {
    return this.cache.size;
  }

  canvas(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
    const hit = this.cache.get(key);
    if (hit) return hit;
    const cw = Math.max(16, Math.round(w * this.scale));
    const ch = Math.max(16, Math.round(h * this.scale));
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.scale(cw / w, ch / h);
      draw(ctx, w, h);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.anisotropy;
    tex.needsUpdate = true;
    this.cache.set(key, tex);
    return tex;
  }

  dispose(): void {
    for (const t of this.cache.values()) t.dispose();
    this.cache.clear();
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashKey(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const FONT_STENCIL = '"Arial Narrow", "Helvetica Neue Condensed Bold", "Roboto Condensed", Impact, "Arial Black", sans-serif';
const FONT_MONO = '"Courier New", Menlo, Consolas, monospace';
const FONT_HAND = '"Bradley Hand", "Segoe Print", "Comic Sans MS", cursive';

/** Scratches / chips so paint reads as worn, not UI. */
function wear(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number, amount = 1): void {
  const rnd = mulberry32(seed);
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  const scratches = Math.round(26 * amount);
  for (let i = 0; i < scratches; i++) {
    ctx.globalAlpha = 0.25 + rnd() * 0.5;
    ctx.lineWidth = 0.6 + rnd() * 2.2;
    const x = rnd() * w;
    const y = rnd() * h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rnd() - 0.5) * 60, y + (rnd() - 0.5) * 18);
    ctx.stroke();
  }
  const dots = Math.round(160 * amount);
  for (let i = 0; i < dots; i++) {
    ctx.globalAlpha = 0.2 + rnd() * 0.6;
    ctx.beginPath();
    ctx.arc(rnd() * w, rnd() * h, rnd() * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, maxW: number, startPx: number, family: string, weight = "900"): number {
  let px = startPx;
  for (;;) {
    ctx.font = weight + " " + px + "px " + family;
    if (ctx.measureText(text).width <= maxW || px <= 8) return px;
    px -= 2;
  }
}

// ---- Stencils --------------------------------------------------------------

export type StencilArrow = "left" | "right" | "up" | "down" | "none";

function drawArrowShape(ctx: CanvasRenderingContext2D, len: number, thick: number): void {
  const head = thick * 2.3;
  ctx.beginPath();
  ctx.moveTo(-len / 2, -thick / 2);
  ctx.lineTo(len / 2 - head, -thick / 2);
  ctx.lineTo(len / 2 - head, -head / 2);
  ctx.lineTo(len / 2, 0);
  ctx.lineTo(len / 2 - head, head / 2);
  ctx.lineTo(len / 2 - head, thick / 2);
  ctx.lineTo(-len / 2, thick / 2);
  ctx.closePath();
  ctx.fill();
}

/** Stencil bridges: thin gaps cut through the paint like a real spray stencil. */
function stencilBridges(ctx: CanvasRenderingContext2D, w: number, h: number, vertical: boolean): void {
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  const n = 4;
  for (let i = 1; i <= n; i++) {
    if (vertical) ctx.fillRect(0, (h * i) / (n + 1) - 1.5, w, 3);
    else ctx.fillRect((w * i) / (n + 1) - 1.5, 0, 3, h);
  }
  ctx.restore();
}

interface StencilSpec {
  text: string;
  arrow: StencilArrow;
  color: string;
  sub?: string;
}

function paintStencil(ctx: CanvasRenderingContext2D, w: number, h: number, s: StencilSpec, seed: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = s.color;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const horizontal = s.arrow === "left" || s.arrow === "right";
  const vertical = s.arrow === "up" || s.arrow === "down";
  const arrowSpace = horizontal ? h * 0.95 : vertical ? h * 0.36 : 0;
  const textW = w - 24 - (horizontal ? arrowSpace : 0);
  const availH = vertical ? h - arrowSpace - 16 : h * (s.sub ? 0.6 : 0.8);
  const px = Math.min(fitFont(ctx, s.text, textW, Math.round(availH * 0.8), FONT_STENCIL), Math.round(availH * 0.82));
  ctx.font = "900 " + px + "px " + FONT_STENCIL;
  const tx = s.arrow === "right" ? 12 + textW / 2 : s.arrow === "left" ? w - 12 - textW / 2 : w / 2;
  let ty = h / 2 - (s.sub ? h * 0.1 : 0);
  if (s.arrow === "down") ty = 8 + availH / 2;
  if (s.arrow === "up") ty = h - 8 - availH / 2;
  ctx.fillText(s.text, tx, ty);
  if (s.sub) {
    const spx = Math.max(12, Math.round(px * 0.42));
    ctx.font = "700 " + spx + "px " + FONT_STENCIL;
    ctx.fillText(s.sub, tx, ty + px * 0.75);
  }
  if (horizontal) {
    ctx.save();
    ctx.translate(s.arrow === "right" ? w - 12 - arrowSpace / 2 : 12 + arrowSpace / 2, h / 2);
    ctx.rotate(s.arrow === "right" ? 0 : Math.PI);
    drawArrowShape(ctx, arrowSpace * 0.86, h * 0.2);
    ctx.restore();
  } else if (vertical) {
    ctx.save();
    ctx.translate(w / 2, s.arrow === "up" ? 8 + arrowSpace / 2 : h - 8 - arrowSpace / 2);
    ctx.rotate(s.arrow === "up" ? -Math.PI / 2 : Math.PI / 2);
    drawArrowShape(ctx, arrowSpace * 0.86, w * 0.16);
    ctx.restore();
  }
  stencilBridges(ctx, w, h, vertical);
  wear(ctx, w, h, seed, 1.1);
}

// ---- Placards --------------------------------------------------------------

type PlacardStyle = "hazard" | "bio" | "warn" | "sector" | "seal";

interface PlacardSpec {
  title: string;
  sub?: string;
  style: PlacardStyle;
}

function hazardStripes(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = "#e0b21c";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#141414";
  const step = h * 0.9;
  for (let sx = x - h; sx < x + w + h; sx += step * 2) {
    ctx.beginPath();
    ctx.moveTo(sx, y + h);
    ctx.lineTo(sx + h, y);
    ctx.lineTo(sx + h + step, y);
    ctx.lineTo(sx + step, y + h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function biohazardSymbol(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI * 2) / 3);
    ctx.beginPath();
    ctx.arc(0, -r * 0.62, r * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI * 2) / 3);
    ctx.beginPath();
    ctx.arc(0, -r * 0.62, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.17, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineWidth = r * 0.1;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function paintPlacard(ctx: CanvasRenderingContext2D, w: number, h: number, s: PlacardSpec, seed: number): void {
  ctx.clearRect(0, 0, w, h);
  const rnd = mulberry32(seed);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (s.style === "sector") {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#6d767c");
    g.addColorStop(0.5, "#565f65");
    g.addColorStop(1, "#3f474c");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(220,230,235,0.08)";
    for (let y = 0; y < h; y += 3) {
      ctx.beginPath();
      ctx.moveTo(0, y + rnd() * 2);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.strokeStyle = "#1c2124";
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = "#20262a";
    for (const [bx, by] of [[16, 16], [w - 16, 16], [16, h - 16], [w - 16, h - 16]] as const) {
      ctx.beginPath();
      ctx.arc(bx, by, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#e6d27a";
    const px = fitFont(ctx, s.title, w - 70, Math.round(h * (s.sub ? 0.46 : 0.6)), FONT_STENCIL);
    ctx.font = "900 " + px + "px " + FONT_STENCIL;
    ctx.fillText(s.title, w / 2, s.sub ? h * 0.4 : h * 0.52);
    if (s.sub) {
      ctx.fillStyle = "#c9d2d6";
      const sp = fitFont(ctx, s.sub, w - 60, Math.round(h * 0.2), FONT_STENCIL, "700");
      ctx.font = "700 " + sp + "px " + FONT_STENCIL;
      ctx.fillText(s.sub, w / 2, h * 0.74);
    }
  } else if (s.style === "hazard" || s.style === "bio") {
    ctx.fillStyle = "#d9b21f";
    ctx.fillRect(0, 0, w, h);
    hazardStripes(ctx, 0, 0, w, h * 0.14);
    hazardStripes(ctx, 0, h * 0.86, w, h * 0.14);
    ctx.strokeStyle = "#141414";
    ctx.lineWidth = 5;
    ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
    biohazardSymbol(ctx, w * 0.16, h * 0.5, h * 0.27, "#141414");
    ctx.fillStyle = "#141414";
    const tx = w * 0.58;
    const maxW = w * 0.72;
    const px = fitFont(ctx, s.title, maxW, Math.round(h * (s.sub ? 0.3 : 0.4)), FONT_STENCIL);
    ctx.font = "900 " + px + "px " + FONT_STENCIL;
    ctx.fillText(s.title, tx, s.sub ? h * 0.4 : h * 0.5);
    if (s.sub) {
      const sp = fitFont(ctx, s.sub, maxW, Math.round(h * 0.2), FONT_STENCIL, "800");
      ctx.font = "800 " + sp + "px " + FONT_STENCIL;
      ctx.fillText(s.sub, tx, h * 0.66);
    }
  } else {
    ctx.fillStyle = s.style === "seal" ? "#8e1410" : "#a81c16";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#f1ede4";
    ctx.fillRect(0, 0, w, h * 0.06);
    ctx.fillRect(0, h * 0.94, w, h * 0.06);
    ctx.strokeStyle = "#2a0604";
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = "#f4f0e6";
    const px = fitFont(ctx, s.title, w - 40, Math.round(h * (s.sub ? 0.36 : 0.5)), FONT_STENCIL);
    ctx.font = "900 " + px + "px " + FONT_STENCIL;
    ctx.fillText(s.title, w / 2, s.sub ? h * 0.4 : h * 0.5);
    if (s.sub) {
      const sp = fitFont(ctx, s.sub, w - 40, Math.round(h * 0.2), FONT_STENCIL, "700");
      ctx.font = "700 " + sp + "px " + FONT_STENCIL;
      ctx.fillText(s.sub, w / 2, h * 0.7);
    }
  }
  ctx.save();
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = "#1a140c";
  for (let i = 0; i < 9; i++) {
    const x = rnd() * w;
    ctx.fillRect(x, 0, 2 + rnd() * 6, h * (0.2 + rnd() * 0.7));
  }
  ctx.restore();
  wear(ctx, w, h, seed, 0.5);
}

// ---- Power status sign -----------------------------------------------------

function paintPowerSign(ctx: CanvasRenderingContext2D, w: number, h: number, on: boolean): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#15181a";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#4a5258";
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  const col = on ? "#3dff86" : "#ff3a2a";
  ctx.save();
  ctx.shadowColor = col;
  ctx.shadowBlur = 26;
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(w * 0.11, h * 0.5, h * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = col;
  ctx.font = "700 " + Math.round(h * 0.16) + "px " + FONT_MONO;
  ctx.fillText("FACILITY BUS  //  SITE UMBRA-9", w * 0.57, h * 0.2);
  const main = on ? "POWER ONLINE" : "POWER OFFLINE";
  ctx.save();
  ctx.shadowColor = col;
  ctx.shadowBlur = 18;
  const px = fitFont(ctx, main, w * 0.74, Math.round(h * 0.4), FONT_STENCIL);
  ctx.font = "900 " + px + "px " + FONT_STENCIL;
  ctx.fillText(main, w * 0.57, h * 0.5);
  ctx.restore();
  ctx.font = "700 " + Math.round(h * 0.14) + "px " + FONT_MONO;
  ctx.fillStyle = on ? "#b8ffd4" : "#ffb0a4";
  ctx.fillText(on ? "LATTICE GRID ENERGIZED" : "RESTORE AT SUBSTATION SWITCH", w * 0.57, h * 0.82);
  ctx.fillStyle = "rgba(0,0,0,0.18)";
  for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1.5);
}

// ---- Whiteboards ------------------------------------------------------------

type WhiteboardKind = "ring" | "glyph" | "substation" | "archives";

function markerLine(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>, color: string, width: number): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
}

type GlyphKind = "spiral" | "eye" | "triangle";

function glyphShape(ctx: CanvasRenderingContext2D, kind: GlyphKind, cx: number, cy: number, r: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, r * 0.12);
  ctx.lineCap = "round";
  if (kind === "spiral") {
    ctx.beginPath();
    for (let t = 0; t < Math.PI * 5; t += 0.12) {
      const rr = (r * t) / (Math.PI * 5);
      const x = cx + Math.cos(t) * rr;
      const y = cy + Math.sin(t) * rr;
      if (t === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else if (kind === "eye") {
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.quadraticCurveTo(cx, cy - r * 1.1, cx + r, cy);
    ctx.quadraticCurveTo(cx, cy + r * 1.1, cx - r, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.36, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.95, cy + r * 0.7);
    ctx.lineTo(cx - r * 0.95, cy + r * 0.7);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function whiteboardBase(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = "#2b3136";
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#eef1ec");
  g.addColorStop(1, "#dde2dc");
  ctx.fillStyle = g;
  ctx.fillRect(14, 14, w - 28, h - 28);
  const rnd = mulberry32(77);
  ctx.fillStyle = "rgba(90,100,110,0.06)";
  for (let i = 0; i < 40; i++) ctx.fillRect(20 + rnd() * (w - 60), 20 + rnd() * (h - 50), 20 + rnd() * 80, 4 + rnd() * 6);
  ctx.fillStyle = "#9aa3a8";
  ctx.fillRect(14, h - 22, w - 28, 8);
  ctx.fillStyle = "#1d4fa8";
  ctx.fillRect(w * 0.2, h - 26, 40, 7);
  ctx.fillStyle = "#b21f1a";
  ctx.fillRect(w * 0.3, h - 26, 40, 7);
}

function paintWhiteboard(ctx: CanvasRenderingContext2D, w: number, h: number, kind: WhiteboardKind): void {
  whiteboardBase(ctx, w, h);
  const blue = "#173f8f";
  const red = "#c41e1a";
  const black = "#1c1f22";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  if (kind === "ring" || kind === "glyph") {
    const mapW = kind === "ring" ? 0.56 : 0.42;
    const ox = w * 0.05;
    const oy = h * 0.2;
    const sx = w * mapW;
    const sy = h * 0.68;
    // world extents x -28..32, z -10..34
    const mx = (x: number) => ox + ((x + 28) / 60) * sx;
    const mz = (z: number) => oy + ((34 - z) / 44) * sy;
    const rooms: Array<[string, number, number, number, number, boolean]> = [
      ["BAY", -10, -10, 10, 10, false],
      ["", 10, -2.5, 16, 2.5, false],
      ["SUBST", 16, -8, 30, 8, false],
      ["", 22, 8, 28, 16, false],
      ["LAB", 12, 16, 32, 32, false],
      ["", 4, 22, 12, 28, false],
      ["ARCH", -12, 16, 4, 34, false],
      ["", -8, 10, -2, 16, false],
      ["CHMBR", -28, 20, -12, 34, true],
    ];
    ctx.lineWidth = 4;
    ctx.font = "800 20px " + FONT_STENCIL;
    ctx.textAlign = "center";
    for (const [name, x0, z0, x1, z1, sealed] of rooms) {
      ctx.strokeStyle = sealed ? red : blue;
      if (sealed) ctx.setLineDash([8, 6]);
      ctx.strokeRect(mx(x0), mz(z1), mx(x1) - mx(x0), mz(z0) - mz(z1));
      ctx.setLineDash([]);
      ctx.fillStyle = sealed ? red : black;
      if (name) ctx.fillText(name, (mx(x0) + mx(x1)) / 2, (mz(z0) + mz(z1)) / 2 + (name === "BAY" ? 14 : 0));
    }
    const marks: Array<[GlyphKind, number, number]> = [["spiral", 0, 9.2], ["eye", 30.2, 30.2], ["triangle", -10.4, 30.4]];
    for (const [g, x, z] of marks) glyphShape(ctx, g, mx(x), mz(z), 9, "#1f8f5a");
    ctx.fillStyle = "#d08a10";
    ctx.fillRect(mx(28.2) - 6, mz(6.2) - 6, 12, 12);

    ctx.textAlign = "left";
    if (kind === "ring") {
      ctx.fillStyle = blue;
      ctx.font = "900 40px " + FONT_STENCIL;
      ctx.fillText("CONTAINMENT RING", w * 0.05, h * 0.1);
      const nx = w * 0.66;
      ctx.fillStyle = black;
      ctx.font = "700 26px " + FONT_HAND;
      const notes = ["Loop route:", "BAY > EAST > SUBST", "> NORTH > LAB > WEST", "> ARCH > SOUTH > BAY", "", "POWER = SUBST. NE", "  corner (orange sq.)", "", "Glyphs = green marks", "CHMBR = sealed (red)"];
      notes.forEach((t, i) => ctx.fillText(t, nx, h * 0.2 + i * 36));
      ctx.strokeStyle = red;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(mx(0), mz(0), (mx(10) - mx(-10)) * 0.62, (mz(-10) - mz(10)) * 0.62, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = red;
      ctx.font = "700 22px " + FONT_HAND;
      ctx.textAlign = "center";
      ctx.fillText("YOU", mx(0), mz(0) - 8);
    } else {
      ctx.fillStyle = blue;
      ctx.font = "900 38px " + FONT_STENCIL;
      ctx.fillText("RESONANCE KEY - GLYPH BUS", w * 0.04, h * 0.1);
      const lx = w * 0.52;
      const order: Array<[GlyphKind, string, string]> = [
        ["spiral", "1  SPIRAL", "BAY (north wall)"],
        ["eye", "2  EYE", "LAB (NE corner)"],
        ["triangle", "3  TRIANGLE", "ARCHIVES (NW wall)"],
      ];
      order.forEach(([g, label, where], i) => {
        const y = h * 0.27 + i * h * 0.19;
        glyphShape(ctx, g, lx + 34, y, 28, blue);
        ctx.fillStyle = black;
        ctx.font = "900 40px " + FONT_STENCIL;
        ctx.fillText(label, lx + 80, y - 8);
        ctx.font = "700 24px " + FONT_HAND;
        ctx.fillStyle = "#444";
        ctx.fillText(where, lx + 82, y + 26);
        if (i < 2) {
          ctx.fillStyle = red;
          ctx.font = "900 34px " + FONT_STENCIL;
          ctx.fillText("v", lx + 26, y + h * 0.095);
        }
      });
      ctx.strokeStyle = red;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.ellipse(lx + w * 0.22, h * 0.45, w * 0.24, h * 0.35, -0.04, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = red;
      ctx.font = "900 30px " + FONT_HAND;
      ctx.fillText("SPIRAL -> EYE -> TRIANGLE", lx - 4, h * 0.89);
      ctx.font = "700 22px " + FONT_HAND;
      ctx.fillText("(only after POWER)", lx + 20, h * 0.945);
    }
  } else if (kind === "substation") {
    ctx.fillStyle = blue;
    ctx.font = "900 40px " + FONT_STENCIL;
    ctx.fillText("SUBSTATION - BUS RESTART", w * 0.05, h * 0.1);
    ctx.strokeStyle = black;
    ctx.lineWidth = 4;
    ctx.strokeRect(w * 0.06, h * 0.28, w * 0.18, h * 0.26);
    ctx.fillStyle = black;
    ctx.font = "800 26px " + FONT_STENCIL;
    ctx.fillText("GEN-A", w * 0.1, h * 0.41);
    markerLine(ctx, [[w * 0.24, h * 0.41], [w * 0.36, h * 0.41]], black, 4);
    ctx.strokeRect(w * 0.36, h * 0.3, w * 0.14, h * 0.22);
    ctx.fillText("MAIN", w * 0.385, h * 0.41);
    markerLine(ctx, [[w * 0.5, h * 0.41], [w * 0.62, h * 0.41], [w * 0.62, h * 0.75]], black, 4);
    ctx.strokeRect(w * 0.56, h * 0.75, w * 0.32, h * 0.14);
    ctx.fillText("PERK LATTICE BUS", w * 0.575, h * 0.82);
    ctx.fillStyle = red;
    ctx.font = "700 30px " + FONT_HAND;
    ctx.fillText("MAIN breaker = NE corner switch", w * 0.06, h * 0.64);
    ctx.fillText("Perks stay dead until bus is live!", w * 0.06, h * 0.72);
    ctx.strokeStyle = red;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(w * 0.43, h * 0.41, w * 0.1, h * 0.16, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#444";
    ctx.font = "700 24px " + FONT_HAND;
    ctx.fillText("Shift log: bus tones after restart = glyph order.", w * 0.06, h * 0.93);
  } else {
    ctx.fillStyle = blue;
    ctx.font = "900 40px " + FONT_STENCIL;
    ctx.fillText("ARCHIVES - SEALED WING", w * 0.05, h * 0.1);
    ctx.fillStyle = black;
    ctx.font = "700 30px " + FONT_HAND;
    const lines = [
      "West wall door: EXPERIMENTATION CHAMBER",
      "Unseals ONLY when all 3 glyphs answer.",
      "Terminal logs the bus tones.",
      "Do not catalogue anything that hums.",
    ];
    lines.forEach((t, i) => ctx.fillText(t, w * 0.06, h * 0.26 + i * 46));
    glyphShape(ctx, "spiral", w * 0.14, h * 0.78, 30, blue);
    glyphShape(ctx, "eye", w * 0.3, h * 0.78, 30, blue);
    glyphShape(ctx, "triangle", w * 0.46, h * 0.78, 30, blue);
    ctx.fillStyle = red;
    ctx.font = "900 34px " + FONT_STENCIL;
    ctx.fillText(">", w * 0.21, h * 0.78);
    ctx.fillText(">", w * 0.37, h * 0.78);
    ctx.strokeStyle = red;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(w * 0.3, h * 0.78, w * 0.24, h * 0.14, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = red;
    ctx.font = "700 28px " + FONT_HAND;
    ctx.fillText("ORDER MATTERS", w * 0.6, h * 0.78);
  }
}

// ---- CRT monitors -----------------------------------------------------------

type CrtKind = "flatline" | "incident" | "static" | "chamber" | "recall";

function crtBase(ctx: CanvasRenderingContext2D, w: number, h: number, tint: string): void {
  ctx.fillStyle = "#1a1c1d";
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w / 2, h / 2, h * 0.1, w / 2, h / 2, w * 0.62);
  g.addColorStop(0, tint);
  g.addColorStop(1, "#020604");
  ctx.fillStyle = g;
  ctx.fillRect(16, 16, w - 32, h - 32);
}

function crtScanlines(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  for (let y = 16; y < h - 16; y += 4) ctx.fillRect(16, y, w - 32, 1.6);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(16, 16, w - 32, 6);
  ctx.fillRect(16, h - 22, w - 32, 6);
}

function crackOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  const rnd = mulberry32(seed);
  const cx = w * (0.3 + rnd() * 0.4);
  const cy = h * (0.3 + rnd() * 0.4);
  ctx.save();
  ctx.strokeStyle = "rgba(230,240,240,0.75)";
  ctx.lineWidth = 2;
  const rays = 7 + Math.floor(rnd() * 4);
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2 + rnd() * 0.4;
    let x = cx;
    let y = cy;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = 3 + Math.floor(rnd() * 3);
    for (let s = 0; s < segs; s++) {
      const len = 20 + rnd() * 60;
      x += Math.cos(a + (rnd() - 0.5) * 0.6) * len;
      y += Math.sin(a + (rnd() - 0.5) * 0.6) * len;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(200,220,220,0.4)";
  for (let r = 18; r < 70; r += 20) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, rnd() * 3, rnd() * 3 + 4);
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function paintCrt(ctx: CanvasRenderingContext2D, w: number, h: number, kind: CrtKind): void {
  const green = "#6dff9a";
  const amber = "#ffc35a";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  if (kind === "flatline") {
    crtBase(ctx, w, h, "#062012");
    ctx.fillStyle = green;
    ctx.font = "700 22px " + FONT_MONO;
    ctx.fillText("SUBJ VITALS  BED 04", 30, 28);
    ctx.fillText("HR", 30, 64);
    ctx.font = "900 64px " + FONT_MONO;
    ctx.fillText("00", 30, 90);
    ctx.strokeStyle = green;
    ctx.lineWidth = 3;
    ctx.beginPath();
    const y = h * 0.66;
    ctx.moveTo(30, y);
    ctx.lineTo(w * 0.36, y);
    ctx.lineTo(w * 0.39, y - 14);
    ctx.lineTo(w * 0.42, y + 40);
    ctx.lineTo(w * 0.45, y - 60);
    ctx.lineTo(w * 0.48, y + 10);
    ctx.lineTo(w * 0.51, y);
    ctx.lineTo(w - 30, y);
    ctx.stroke();
    ctx.fillStyle = "#ff4a3a";
    ctx.font = "900 30px " + FONT_MONO;
    ctx.fillText("** ASYSTOLE **", w * 0.56, 100);
    ctx.fillStyle = green;
    ctx.font = "700 20px " + FONT_MONO;
    ctx.fillText("T+ 04:12:55  NO RECALL", 30, h - 52);
    crtScanlines(ctx, w, h);
    crackOverlay(ctx, w, h, 11);
  } else if (kind === "incident" || kind === "chamber") {
    crtBase(ctx, w, h, "#1c1406");
    ctx.fillStyle = amber;
    ctx.font = "700 22px " + FONT_MONO;
    ctx.fillText(kind === "incident" ? "HELION CONTINUITY BUREAU" : "UMBRA-9 // CHAMBER TERMINAL", 30, 28);
    ctx.font = "900 28px " + FONT_MONO;
    ctx.fillText(kind === "incident" ? "INCIDENT REPORT  R-4" : "LOG: RESONATOR CRADLE", 30, 58);
    ctx.font = "700 21px " + FONT_MONO;
    const lines =
      kind === "incident"
        ? ["SITE UMBRA-9 SEALED AFTER", "RESONANCE TRIAL 4.", "THE HOLLOWED ARE NOT A", "PLAGUE. THEY ARE A FAILED", "RECALL.", "CASUALTIES: 41 STAFF", "STATUS: CONTAINMENT LOST"]
        : ["THE RESONATOR ANSWERS THE", "UMBRA LATTICE.", "IT WAS NEVER MEANT TO", "LEAVE THIS ROOM.", "DO NOT REMOVE IT.", "SOVEREIGN SIGNATURE: RISING"];
    lines.forEach((t, i) => ctx.fillText(t, 30, 104 + i * 30));
    ctx.fillStyle = "#050505";
    if (kind === "incident") {
      ctx.fillRect(330, 104 + 4 * 30 - 2, 80, 26);
      ctx.fillRect(190, 104 + 5 * 30 - 2, 40, 26);
      ctx.fillRect(130, 104 + 6 * 30 - 2, 230, 26);
    } else {
      ctx.fillRect(100, 104 + 4 * 30 - 2, 120, 26);
    }
    crtScanlines(ctx, w, h);
    crackOverlay(ctx, w, h, kind === "incident" ? 5 : 9);
  } else if (kind === "recall") {
    crtBase(ctx, w, h, "#062012");
    ctx.fillStyle = green;
    ctx.font = "700 22px " + FONT_MONO;
    ctx.fillText("RECALL PROTOCOL", 30, 30);
    ctx.font = "900 34px " + FONT_MONO;
    ctx.fillText("> FAILED", 30, 66);
    ctx.font = "700 21px " + FONT_MONO;
    ["BAY-01 LOCKDOWN: ENGAGED", "SUBJECTS OUTSIDE CELLS: 17", "EVAC ROUTE: EAST CONDUIT", "  (DOOR POWER: NONE)", "IF FOUND: DO NOT APPROACH"].forEach((t, i) => ctx.fillText(t, 30, 120 + i * 30));
    ctx.fillStyle = "#050505";
    ctx.fillRect(372, 120 + 30 - 2, 36, 26);
    crtScanlines(ctx, w, h);
    crackOverlay(ctx, w, h, 21);
  } else {
    crtBase(ctx, w, h, "#101214");
    const rnd = mulberry32(3);
    for (let i = 0; i < 2600; i++) {
      const v = Math.floor(rnd() * 200);
      ctx.fillStyle = "rgba(" + v + "," + v + "," + v + ",0.6)";
      ctx.fillRect(16 + rnd() * (w - 32), 16 + rnd() * (h - 32), 3, 3);
    }
    ctx.fillStyle = "rgba(255,60,40,0.85)";
    ctx.font = "900 30px " + FONT_MONO;
    ctx.fillText("NO SIGNAL", w * 0.36, h * 0.46);
    crtScanlines(ctx, w, h);
    crackOverlay(ctx, w, h, 31);
  }
}

// ---- Floor decals: blood, paper, shards ------------------------------------

type FloorDecalKind = "smear" | "pool" | "papers" | "glass" | "handprints" | "scorch" | "coffee";

function paintFloorDecal(ctx: CanvasRenderingContext2D, w: number, h: number, kind: FloorDecalKind, seed: number): void {
  const rnd = mulberry32(seed);
  ctx.clearRect(0, 0, w, h);
  if (kind === "smear") {
    // Drag smear; the "dragged toward" end is the TOP of the texture (texture top = dir).
    const cx = w / 2;
    ctx.fillStyle = "rgba(70,6,6,0.78)";
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.2, h);
    ctx.bezierCurveTo(cx - w * 0.26, h * 0.6, cx - w * 0.1, h * 0.35, cx - w * 0.12, 0);
    ctx.lineTo(cx + w * 0.14, 0);
    ctx.bezierCurveTo(cx + w * 0.12, h * 0.4, cx + w * 0.28, h * 0.65, cx + w * 0.22, h);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(50,4,4,0.55)";
    for (let i = 0; i < 7; i++) {
      const x = cx + (rnd() - 0.5) * w * 0.3;
      ctx.lineWidth = 2 + rnd() * 4;
      ctx.beginPath();
      ctx.moveTo(x, h * (0.8 + rnd() * 0.2));
      ctx.lineTo(x + (rnd() - 0.5) * 20, h * rnd() * 0.4);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(80,8,8,0.7)";
    for (let i = 0; i < 40; i++) {
      ctx.beginPath();
      ctx.arc(cx + (rnd() - 0.5) * w * 0.9, rnd() * h, 1.5 + rnd() * 5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === "pool") {
    ctx.fillStyle = "rgba(62,5,5,0.82)";
    ctx.beginPath();
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.2) {
      const r = w * (0.28 + rnd() * 0.1);
      const x = w / 2 + Math.cos(a) * r * 1.2;
      const y = h / 2 + Math.sin(a) * r * 0.85;
      if (a === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.fill();
    ctx.fillStyle = "rgba(90,10,10,0.6)";
    for (let i = 0; i < 30; i++) {
      ctx.beginPath();
      ctx.arc(w / 2 + (rnd() - 0.5) * w * 0.9, h / 2 + (rnd() - 0.5) * h * 0.9, 1 + rnd() * 4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === "papers") {
    for (let i = 0; i < 9; i++) {
      ctx.save();
      ctx.translate(w * (0.15 + rnd() * 0.7), h * (0.15 + rnd() * 0.7));
      ctx.rotate(rnd() * Math.PI);
      const pw = 60 + rnd() * 20;
      const ph = 80 + rnd() * 20;
      ctx.fillStyle = rnd() > 0.3 ? "#d8d2bf" : "#c9bf9c";
      ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      ctx.fillStyle = "rgba(40,40,50,0.55)";
      for (let l = 0; l < 7; l++) ctx.fillRect(-pw / 2 + 8, -ph / 2 + 10 + l * 9, pw * (0.4 + rnd() * 0.45), 3);
      if (rnd() > 0.6) {
        ctx.fillStyle = "rgba(150,20,16,0.8)";
        ctx.fillRect(-pw / 2 + 6, -ph / 2 + 6, pw - 12, 8);
      }
      ctx.restore();
    }
  } else if (kind === "glass") {
    ctx.fillStyle = "rgba(80,190,120,0.35)";
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, w * 0.34, h * 0.26, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(170,240,200,0.75)";
    for (let i = 0; i < 26; i++) {
      ctx.save();
      ctx.translate(w / 2 + (rnd() - 0.5) * w * 0.8, h / 2 + (rnd() - 0.5) * h * 0.8);
      ctx.rotate(rnd() * Math.PI);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(6 + rnd() * 12, 2);
      ctx.lineTo(3, 5 + rnd() * 8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  } else if (kind === "coffee") {
    ctx.fillStyle = "rgba(48,28,14,0.7)";
    ctx.beginPath();
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.25) {
      const r = w * (0.22 + rnd() * 0.1);
      const x = w / 2 + Math.cos(a) * r * 1.3;
      const y = h / 2 + Math.sin(a) * r;
      if (a === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.fill();
    ctx.fillStyle = "rgba(60,36,18,0.55)";
    for (let i = 0; i < 14; i++) {
      ctx.beginPath();
      ctx.arc(w / 2 + (rnd() - 0.5) * w * 0.8, h / 2 + (rnd() - 0.5) * h * 0.8, 1 + rnd() * 4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === "handprints") {
    ctx.fillStyle = "rgba(70,6,6,0.7)";
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.translate(w * (0.25 + rnd() * 0.5), h * (0.15 + i * 0.17));
      ctx.rotate((rnd() - 0.5) * 1.2);
      ctx.beginPath();
      ctx.ellipse(0, 0, 16, 20, 0, 0, Math.PI * 2);
      ctx.fill();
      for (let f = 0; f < 4; f++) {
        ctx.beginPath();
        ctx.ellipse(-12 + f * 8, -24, 3.5, 9, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  } else {
    const g = ctx.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w * 0.48);
    g.addColorStop(0, "rgba(8,6,5,0.85)");
    g.addColorStop(0.6, "rgba(20,14,10,0.5)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}

// ---- Printed faces used on solid clutter (clipboard, keypad, crate label) ----

function paintClipboard(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = "#e4dfcf";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#9aa0a4";
  ctx.fillRect(w / 2 - 22, 4, 44, 22);
  ctx.fillStyle = "#1d2a44";
  ctx.font = "900 26px " + FONT_STENCIL;
  ctx.textAlign = "center";
  ctx.fillText("SHIFT ROSTER", w / 2, 52);
  for (let i = 0; i < 9; i++) {
    const yy = 80 + i * 20;
    ctx.fillStyle = "rgba(30,30,40,0.7)";
    ctx.fillRect(16, yy, w * (0.45 + ((i * 37) % 10) / 22), 4);
    if (i === 3 || i === 6) {
      ctx.strokeStyle = "rgba(170,20,16,0.9)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(12, yy - 6);
      ctx.lineTo(w - 20, yy + 8);
      ctx.stroke();
    }
  }
  ctx.fillStyle = "rgba(90,8,8,0.55)";
  ctx.beginPath();
  ctx.ellipse(w - 40, h - 40, 26, 18, 0.5, 0, Math.PI * 2);
  ctx.fill();
}

function paintKeypad(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = "#2a2f33";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#0b2016";
  ctx.fillRect(12, 12, w - 24, h * 0.18);
  ctx.fillStyle = "#ff4a3a";
  ctx.font = "700 22px " + FONT_MONO;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("LOCKED", w / 2, 12 + h * 0.09);
  const kw = (w - 40) / 3;
  const kh = h * 0.13;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      ctx.fillStyle = "#5a6268";
      ctx.fillRect(14 + c * (kw + 6), h * 0.32 + r * (kh + 6), kw, kh);
    }
  }
}

function paintCrateLabel(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = "#d8b62a";
  ctx.fillRect(0, 0, w, h);
  hazardStripes(ctx, 0, 0, w, h * 0.16);
  hazardStripes(ctx, 0, h * 0.84, w, h * 0.16);
  biohazardSymbol(ctx, w * 0.24, h * 0.5, h * 0.26, "#141414");
  ctx.fillStyle = "#141414";
  ctx.font = "900 30px " + FONT_STENCIL;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("BIO", w * 0.66, h * 0.42);
  ctx.font = "800 20px " + FONT_STENCIL;
  ctx.fillText("SAMPLE", w * 0.66, h * 0.62);
}

// ---------------------------------------------------------------------------
// Solid geometry batching (vertex colours, merged per room)
// ---------------------------------------------------------------------------

class SolidBatch {
  private geos: THREE.BufferGeometry[] = [];

  add(geo: THREE.BufferGeometry, color: number): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    const count = g.getAttribute("position").count;
    const c = new THREE.Color(color);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    for (const name of Object.keys(g.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "color") g.deleteAttribute(name);
    }
    this.geos.push(g);
  }

  build(): THREE.BufferGeometry | null {
    if (this.geos.length === 0) return null;
    const merged = mergeGeometries(this.geos, false);
    for (const g of this.geos) g.dispose();
    this.geos = [];
    return merged;
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

interface Place {
  x: number;
  y: number;
  z: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

function xform(geo: THREE.BufferGeometry, t: Place): THREE.BufferGeometry {
  _e.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0, "YXZ");
  _q.setFromEuler(_e);
  _p.set(t.x, t.y, t.z);
  _s.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
  _m.compose(_p, _q, _s);
  geo.applyMatrix4(_m);
  return geo;
}

const UNIT = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
  cyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  torus: new THREE.TorusGeometry(0.5, 0.12, 5, 10),
};

function rootMatrix(x: number, z: number, ry: number, y = 0): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1));
}

const C = {
  plastic: 0x23272b,
  plasticGrey: 0x4a5056,
  chrome: 0xa8b0b6,
  fabric: 0x2f3a44,
  crate: 0x4c5540,
  crateDark: 0x343b2c,
  vial: 0x9fd8c0,
  steel: 0x6c757b,
  dark: 0x15181a,
  wood: 0x6a4a2a,
  mug: 0xd8d3c6,
  rubber: 0x1b1d1f,
  beige: 0xb8b2a0,
};

/** Overturned rolling office chair on its side. */
function overturnedChair(b: SolidBatch, x: number, z: number, ry: number): void {
  const parts: Array<[THREE.BufferGeometry, number, Place]> = [];
  parts.push([UNIT.box.clone(), C.fabric, { x: 0, y: 0.46, z: 0, sx: 0.48, sy: 0.08, sz: 0.46 }]);
  parts.push([UNIT.box.clone(), C.fabric, { x: 0, y: 0.78, z: -0.22, sx: 0.44, sy: 0.5, sz: 0.07 }]);
  parts.push([UNIT.cyl.clone(), C.chrome, { x: 0, y: 0.28, z: 0, sx: 0.06, sy: 0.34, sz: 0.06 }]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    parts.push([UNIT.box.clone(), C.plastic, { x: Math.cos(a) * 0.16, y: 0.1, z: Math.sin(a) * 0.16, ry: -a, sx: 0.32, sy: 0.04, sz: 0.05 }]);
    parts.push([UNIT.cyl6.clone(), C.rubber, { x: Math.cos(a) * 0.3, y: 0.05, z: Math.sin(a) * 0.3, rx: Math.PI / 2, rz: -a, sx: 0.08, sy: 0.04, sz: 0.08 }]);
  }
  const roll = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
  const lift = new THREE.Matrix4().makeTranslation(0, 0.27, 0);
  const place = rootMatrix(x, z, ry);
  for (const [geo, col, t] of parts) {
    xform(geo, t);
    geo.applyMatrix4(roll);
    geo.applyMatrix4(lift);
    geo.applyMatrix4(place);
    b.add(geo, col);
  }
}

/** Spilled containment vial crate: open crate, vials inside, lid leaning, vials rolled out. */
function vialCrate(b: SolidBatch, x: number, z: number, ry: number, seed: number): { label: THREE.Matrix4 } {
  const rnd = mulberry32(seed);
  const root = rootMatrix(x, z, ry);
  const put = (geo: THREE.BufferGeometry, col: number, t: Place) => {
    xform(geo, t);
    geo.applyMatrix4(root);
    b.add(geo, col);
  };
  const W = 0.9, D = 0.6, H = 0.34, T = 0.04;
  put(UNIT.box.clone(), C.crateDark, { x: 0, y: T / 2, z: 0, sx: W, sy: T, sz: D });
  put(UNIT.box.clone(), C.crate, { x: 0, y: H / 2, z: -D / 2, sx: W, sy: H, sz: T });
  put(UNIT.box.clone(), C.crate, { x: 0, y: H / 2, z: D / 2, sx: W, sy: H, sz: T });
  put(UNIT.box.clone(), C.crate, { x: -W / 2, y: H / 2, z: 0, sx: T, sy: H, sz: D });
  put(UNIT.box.clone(), C.crate, { x: W / 2, y: H / 2, z: 0, sx: T, sy: H, sz: D });
  put(UNIT.box.clone(), 0x2a2d2a, { x: 0, y: T + 0.02, z: 0, sx: W - 0.1, sy: 0.04, sz: D - 0.1 });
  for (let i = 0; i < 4; i++) {
    const vx = -0.3 + i * 0.2;
    if (i === 2) continue;
    put(UNIT.cyl.clone(), C.vial, { x: vx, y: 0.17, z: -0.1, sx: 0.09, sy: 0.22, sz: 0.09 });
    put(UNIT.cyl.clone(), 0x8a8f94, { x: vx, y: 0.29, z: -0.1, sx: 0.095, sy: 0.03, sz: 0.095 });
  }
  put(UNIT.box.clone(), C.crate, { x: 0.1, y: 0.2, z: -D / 2 - 0.16, rx: -1.15, sx: W, sy: 0.03, sz: D });
  for (let i = 0; i < 3; i++) {
    const vx = 0.25 + rnd() * 0.6;
    const vz = D / 2 + 0.2 + rnd() * 0.5;
    put(UNIT.cyl.clone(), i === 2 ? 0x5a2a2a : C.vial, { x: vx, y: 0.045, z: vz, rz: Math.PI / 2, ry: rnd() * Math.PI, sx: 0.09, sy: 0.22, sz: 0.09 });
  }
  const label = new THREE.Matrix4().makeTranslation(0, H / 2, D / 2 + T / 2 + 0.004).premultiply(root);
  return { label };
}

/** Dropped security flashlight lying on the floor. Local -Z = beam direction. */
function flashlightBody(b: SolidBatch, x: number, z: number, ry: number): void {
  const root = rootMatrix(x, z, ry, 0.045);
  const put = (geo: THREE.BufferGeometry, col: number, t: Place) => {
    xform(geo, t);
    geo.applyMatrix4(root);
    b.add(geo, col);
  };
  put(UNIT.cyl.clone(), C.dark, { x: 0, y: 0, z: 0.04, rx: Math.PI / 2, sx: 0.07, sy: 0.26, sz: 0.07 });
  put(UNIT.cyl.clone(), C.plasticGrey, { x: 0, y: 0, z: -0.12, rx: Math.PI / 2, sx: 0.1, sy: 0.08, sz: 0.1 });
  put(UNIT.cyl.clone(), 0xfff2c0, { x: 0, y: 0, z: -0.162, rx: Math.PI / 2, sx: 0.085, sy: 0.006, sz: 0.085 });
}

function flashlightBeamGeometry(length: number): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(length * 0.28, length, 14, 1, true);
  geo.translate(0, -length / 2, 0);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const d = Math.min(1, Math.hypot(pos.getX(i), pos.getZ(i)) / length);
    const a = Math.pow(1 - d, 1.6);
    colors[i * 4] = 1;
    colors[i * 4 + 1] = 0.94;
    colors[i * 4 + 2] = 0.75;
    colors[i * 4 + 3] = a * 0.55;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 4));
  return geo;
}

/** Clipboard board (solid). Paper is a separate printed plane. */
function clipboardBoard(b: SolidBatch, x: number, z: number, ry: number): THREE.Matrix4 {
  const root = rootMatrix(x, z, ry);
  const board = xform(UNIT.box.clone(), { x: 0, y: 0.012, z: 0, sx: 0.24, sy: 0.015, sz: 0.33 });
  board.applyMatrix4(root);
  b.add(board, C.wood);
  return new THREE.Matrix4().makeTranslation(0, 0.021, 0.01).premultiply(root);
}

/** Cracked coffee mug on its side + shard. */
function coffeeMug(b: SolidBatch, x: number, z: number, ry: number): void {
  const root = rootMatrix(x, z, ry, 0.045);
  const body = xform(UNIT.cyl.clone(), { x: 0, y: 0, z: 0, rz: Math.PI / 2, sx: 0.085, sy: 0.1, sz: 0.085 });
  body.applyMatrix4(root);
  b.add(body, C.mug);
  const handle = xform(UNIT.torus.clone(), { x: 0, y: 0.05, z: 0, rx: Math.PI / 2, sx: 0.09, sy: 0.09, sz: 0.09 });
  handle.applyMatrix4(root);
  b.add(handle, C.mug);
  const shard = xform(UNIT.box.clone(), { x: 0.12, y: -0.035, z: 0.08, ry: 0.6, sx: 0.05, sy: 0.008, sz: 0.035 });
  shard.applyMatrix4(root);
  b.add(shard, C.mug);
}

function toppledStool(b: SolidBatch, x: number, z: number, ry: number): void {
  const root = rootMatrix(x, z, ry);
  const put = (geo: THREE.BufferGeometry, col: number, t: Place) => {
    xform(geo, t);
    geo.applyMatrix4(root);
    b.add(geo, col);
  };
  put(UNIT.cyl.clone(), C.steel, { x: 0, y: 0.2, z: 0, rz: Math.PI / 2, sx: 0.36, sy: 0.05, sz: 0.36 });
  put(UNIT.cyl.clone(), C.steel, { x: 0.25, y: 0.04, z: 0, rz: Math.PI / 2 - 1.35, sx: 0.05, sy: 0.5, sz: 0.05 });
  put(UNIT.cyl.clone(), C.dark, { x: 0.52, y: 0.18, z: 0, rz: Math.PI / 2, sx: 0.3, sy: 0.04, sz: 0.3 });
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

interface PowerSignRec {
  mat: THREE.MeshBasicMaterial;
  off: THREE.Texture;
  on: THREE.Texture;
}

interface RoomCtx {
  room: RoomKey;
  group: THREE.Group;
  solid: SolidBatch;
}

export function buildLoreProps(options: LorePropsOptions = {}): LoreProps {
  const detail = options.detail ?? "balanced";
  const cache = new TextureCache(detail, options.anisotropy ?? 4);
  const wanted = new Set((options.rooms ?? ALL_ROOMS).map(normalizeRoom));

  const root = new THREE.Group();
  root.name = "aaa-lore-props";
  const rooms: LoreProps["rooms"] = {};
  const ownedMaterials: THREE.Material[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const powerSigns: PowerSignRec[] = [];
  const crtMats: THREE.MeshBasicMaterial[] = [];
  const beamMats: THREE.MeshBasicMaterial[] = [];
  const placements: LorePlacement[] = [];
  const atlasTextures: THREE.Texture[] = [];

  const solidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.66, metalness: 0.22 });
  ownedMaterials.push(solidMat);

  const matCache = new Map<string, THREE.Material>();
  const printedMaterial = (key: string, tex: THREE.Texture, emissive: boolean): THREE.Material => {
    const hit = matCache.get(key);
    if (hit) return hit;
    const mat = emissive
      ? new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
      : new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.85, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    matCache.set(key, mat);
    ownedMaterials.push(mat);
    return mat;
  };

  const contexts = new Map<RoomKey, RoomCtx>();
  for (const room of ALL_ROOMS) {
    if (!wanted.has(room)) continue;
    const group = new THREE.Group();
    group.name = "lore-" + room;
    root.add(group);
    rooms[room] = group;
    contexts.set(room, { room, group, solid: new SolidBatch() });
  }

  const plane = (w: number, h: number) => {
    const g = new THREE.PlaneGeometry(w, h);
    ownedGeometries.push(g);
    return g;
  };

  /** Flat printed plane on the floor; texture top points along (dirX, dirZ). */
  const floorPlane = (ctx: RoomCtx, kind: string, what: string, matKey: string, mat: THREE.Material, w: number, d: number, x: number, z: number, dirX: number, dirZ: number, y = 0.014): THREE.Mesh => {
    const mesh = new THREE.Mesh(plane(w, d), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.order = "YXZ";
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.y = Math.atan2(-dirX, -dirZ);
    mesh.renderOrder = 1;
    mesh.name = "lore-" + kind;
    mesh.userData.atlasStatic = true;
    ctx.group.add(mesh);
    placements.push({ room: ctx.room, kind, what: what + (matKey ? "" : ""), x, y, z, surface: "floor" });
    return mesh;
  };

  /** Printed plane on a wall. */
  const wallPlane = (ctx: RoomCtx, kind: string, what: string, mat: THREE.Material, side: WallSide, along: number, y: number, w: number, h: number, inset = 0): THREE.Mesh => {
    const p = wallPose(ctx.room, side, along);
    const mesh = new THREE.Mesh(plane(w, h), mat);
    const yy = Math.min(y, WALL_TOP - h / 2);
    mesh.position.set(p.x + p.nx * inset, yy, p.z + p.nz * inset);
    mesh.rotation.y = p.ry;
    mesh.renderOrder = 1;
    mesh.name = "lore-" + kind;
    mesh.userData.atlasStatic = true;
    ctx.group.add(mesh);
    placements.push({ room: ctx.room, kind, what, x: mesh.position.x, y: yy, z: mesh.position.z, surface: "wall-" + side });
    return mesh;
  };

  const record = (ctx: RoomCtx, kind: string, what: string, x: number, z: number, surface = "floor") =>
    placements.push({ room: ctx.room, kind, what, x, y: 0, z, surface });

  // texture keys -------------------------------------------------------------
  const stencilKey = (text: string, arrow: StencilArrow, color: string, sub?: string) => "stencil|" + text + "|" + arrow + "|" + color + "|" + (sub ?? "");
  const stencilTex = (text: string, arrow: StencilArrow, color: string, sub?: string) => {
    const key = stencilKey(text, arrow, color, sub);
    const vertical = arrow === "up" || arrow === "down";
    return cache.canvas(key, vertical ? 256 : 512, vertical ? 512 : 256, (c, w, h) => paintStencil(c, w, h, { text, arrow, color, sub }, hashKey(key)));
  };
  const placardKey = (title: string, style: PlacardStyle, sub?: string) => "placard|" + title + "|" + style + "|" + (sub ?? "");
  const placardTex = (title: string, style: PlacardStyle, sub?: string) => {
    const key = placardKey(title, style, sub);
    const sector = style === "sector";
    return cache.canvas(key, 512, sector ? 256 : 320, (c, w, h) => paintPlacard(c, w, h, { title, sub, style }, hashKey(key)));
  };
  const floorTex = (kind: FloorDecalKind, seed = 1) => {
    const key = "floor|" + kind + "|" + seed;
    return cache.canvas(key, 256, kind === "smear" ? 512 : 256, (c, w, h) => paintFloorDecal(c, w, h, kind, hashKey(key)));
  };

  const YELLOW = "#e2b824";
  const WHITE = "#d9dde0";
  const RED = "#c8301f";

  // prop helpers -------------------------------------------------------------
  const placard = (ctx: RoomCtx, title: string, style: PlacardStyle, side: WallSide, along: number, y: number, w: number, sub?: string): void => {
    const key = placardKey(title, style, sub);
    const h = style === "sector" ? w / 2 : w * 0.625;
    wallPlane(ctx, "placard", title + (sub ? " / " + sub : ""), printedMaterial(key, placardTex(title, style, sub), true), side, along, y, w, h);
  };

  const wallStencil = (ctx: RoomCtx, text: string, arrow: StencilArrow, side: WallSide, along: number, y: number, w: number, color = YELLOW, sub?: string): void => {
    const key = stencilKey(text, arrow, color, sub);
    const vertical = arrow === "up" || arrow === "down";
    wallPlane(ctx, "wall-stencil", text + " [" + arrow + "]", printedMaterial(key, stencilTex(text, arrow, color, sub), true), side, along, y, w, vertical ? w * 2 : w / 2);
  };

  /**
   * Floor stencil whose arrow points along (dirX, dirZ).
   * Use arrow "up" (arrow at the leading end) — the natural floor-paint layout.
   */
  const floorStencil = (ctx: RoomCtx, text: string, x: number, z: number, dirX: number, dirZ: number, len = 2.4, color = YELLOW, sub?: string, arrow: "up" | "none" = "up"): void => {
    const key = stencilKey(text, arrow, color, sub);
    const mat = printedMaterial(key, stencilTex(text, arrow, color, sub), true);
    if (arrow === "none") floorPlane(ctx, "floor-stencil", text, key, mat, len, len / 2, x, z, dirX, dirZ);
    else floorPlane(ctx, "floor-stencil", text + " -> dir(" + dirX.toFixed(2) + "," + dirZ.toFixed(2) + ")", key, mat, len / 2, len, x, z, dirX, dirZ);
  };

  const powerSign = (ctx: RoomCtx, side: WallSide, along: number, y: number, w = 1.8): void => {
    const off = cache.canvas("power|off", 512, 256, (c, cw, ch) => paintPowerSign(c, cw, ch, false));
    const on = cache.canvas("power|on", 512, 256, (c, cw, ch) => paintPowerSign(c, cw, ch, true));
    const mat = new THREE.MeshBasicMaterial({ map: options.powerOn ? on : off, toneMapped: false });
    ownedMaterials.push(mat);
    const mesh = wallPlane(ctx, "power-sign", "POWER OFFLINE (red) -> POWER ONLINE (green)", mat, side, along, y, w, w / 2, 0.012);
    powerSigns.push({ mat, off, on });
    const p = wallPose(ctx.room, side, along);
    const bezel = xform(UNIT.box.clone(), { x: p.x + p.nx * 0.005, y: mesh.position.y, z: p.z + p.nz * 0.005, ry: p.ry, sx: w + 0.08, sy: w / 2 + 0.08, sz: 0.012 });
    ctx.solid.add(bezel, 0x1a1d20);
  };

  const whiteboard = (ctx: RoomCtx, kind: WhiteboardKind, side: WallSide, along: number, y = 1.85, w = 2.4): void => {
    const h = w * 0.625;
    const p = wallPose(ctx.room, side, along);
    const depth = 0.04;
    ctx.solid.add(xform(UNIT.box.clone(), { x: p.x + p.nx * depth * 0.5, y, z: p.z + p.nz * depth * 0.5, ry: p.ry, sx: w + 0.05, sy: h + 0.05, sz: depth }), 0x3a4046);
    // tray
    ctx.solid.add(xform(UNIT.box.clone(), { x: p.x + p.nx * 0.07, y: y - h / 2 - 0.02, z: p.z + p.nz * 0.07, ry: p.ry, sx: w * 0.6, sy: 0.025, sz: 0.07 }), 0x9aa3a8);
    const key = "wb|" + kind;
    const tex = cache.canvas(key, 1024, 640, (c, cw, ch) => paintWhiteboard(c, cw, ch, kind));
    wallPlane(ctx, "whiteboard-" + kind, "Whiteboard: " + kind, printedMaterial(key, tex, false), side, along, y, w, h, depth + 0.003);
  };

  const crt = (ctx: RoomCtx, kind: CrtKind, side: WallSide, along: number, y = 1.75, w = 0.9): void => {
    const h = w * 0.75;
    const p = wallPose(ctx.room, side, along);
    const depth = 0.34;
    ctx.solid.add(xform(UNIT.box.clone(), { x: p.x + p.nx * depth * 0.5, y, z: p.z + p.nz * depth * 0.5, ry: p.ry, sx: w + 0.08, sy: h + 0.08, sz: depth }), C.beige);
    ctx.solid.add(xform(UNIT.box.clone(), { x: p.x + p.nx * 0.04, y: y - h * 0.5 - 0.12, z: p.z + p.nz * 0.04, ry: p.ry, sx: w * 0.5, sy: 0.04, sz: 0.08 }), C.steel);
    const key = "crt|" + kind;
    const tex = cache.canvas(key, 512, 384, (c, cw, ch) => paintCrt(c, cw, ch, kind));
    const base = printedMaterial(key, tex, true) as THREE.MeshBasicMaterial;
    const mat = base.clone();
    ownedMaterials.push(mat);
    crtMats.push(mat);
    wallPlane(ctx, "crt-" + kind, "Broken CRT: " + kind, mat, side, along, y, w, h, depth + 0.004);
  };

  const keypad = (ctx: RoomCtx, side: WallSide, along: number, what: string, y = 1.35): void => {
    const p = wallPose(ctx.room, side, along);
    ctx.solid.add(xform(UNIT.box.clone(), { x: p.x + p.nx * 0.045, y, z: p.z + p.nz * 0.045, ry: p.ry, sx: 0.22, sy: 0.32, sz: 0.08 }), C.plasticGrey);
    const key = "keypad";
    const tex = cache.canvas(key, 192, 256, paintKeypad);
    wallPlane(ctx, "keypad", what, printedMaterial(key, tex, true), side, along, y, 0.18, 0.27, 0.087);
    const ledOff = side === "north" || side === "south" ? 0.07 : 0;
    ctx.solid.add(xform(UNIT.box.clone(), { x: p.x + p.nx * 0.05 + (side === "east" || side === "west" ? 0 : ledOff), y: y + 0.19, z: p.z + p.nz * 0.05 + (side === "east" || side === "west" ? ledOff : 0), sx: 0.025, sy: 0.025, sz: 0.025 }), 0xff3020);
  };

  const flashlight = (ctx: RoomCtx, x: number, z: number, dirX: number, dirZ: number, what: string): void => {
    const ry = Math.atan2(-dirX, -dirZ);
    flashlightBody(ctx.solid, x, z, ry);
    const geo = flashlightBeamGeometry(3.2);
    ownedGeometries.push(geo);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    ownedMaterials.push(mat);
    beamMats.push(mat);
    const beam = new THREE.Mesh(geo, mat);
    beam.position.set(x - dirX * 0.16, 0.03, z - dirZ * 0.16);
    beam.rotation.y = ry;
    beam.scale.y = 0.08;
    beam.renderOrder = 2;
    beam.name = "lore-flashlight-beam";
    ctx.group.add(beam);
    record(ctx, "flashlight", what, x, z);
  };

  const clipboard = (ctx: RoomCtx, x: number, z: number, ry: number, what: string): void => {
    const m = clipboardBoard(ctx.solid, x, z, ry);
    const paper = new THREE.Mesh(plane(0.21, 0.29), printedMaterial("clipboard", cache.canvas("clipboard", 256, 352, paintClipboard), false));
    paper.rotation.x = -Math.PI / 2;
    paper.applyMatrix4(m);
    paper.renderOrder = 1;
    paper.name = "lore-clipboard";
    paper.userData.atlasStatic = true;
    ctx.group.add(paper);
    record(ctx, "clipboard", what, x, z);
  };

  const crate = (ctx: RoomCtx, x: number, z: number, ry: number, what: string): void => {
    const { label } = vialCrate(ctx.solid, x, z, ry, hashKey(what));
    const lab = new THREE.Mesh(plane(0.26, 0.2), printedMaterial("cratelabel", cache.canvas("cratelabel", 256, 200, paintCrateLabel), false));
    lab.applyMatrix4(label);
    lab.renderOrder = 1;
    lab.name = "lore-crate-label";
    lab.userData.atlasStatic = true;
    ctx.group.add(lab);
    record(ctx, "vial-crate", what, x, z);
  };

  const decal = (ctx: RoomCtx, kind: FloorDecalKind, what: string, x: number, z: number, dirX: number, dirZ: number, w: number, d: number, seed = 1, y = 0.012): void => {
    const key = "floor|" + kind + "|" + seed;
    floorPlane(ctx, "decal-" + kind, what, key, printedMaterial(key, floorTex(kind, seed), false), w, d, x, z, dirX, dirZ, y);
  };

  // ==========================================================================
  // Room-by-room placement. Loop: bay -> east -> power -> north -> lab -> west -> archives -> south -> bay
  // Player spawns at (0, 4) facing -Z (south), toward the south barricade.
  // ==========================================================================

  // ---- BAY (Containment Bay, BAY-01) ----
  {
    const ctx = contexts.get("bay");
    if (ctx) {
      placard(ctx, "BAY-01", "sector", "north", -3.2, 2.6, 1.4, "CONTAINMENT BAY");
      placard(ctx, "BIO-HAZARD", "bio", "west", -4.2, 2.3, 1.2, "LEVEL 5");
      // East wall, north of the east blast door (door spans z -2.5..2.5). Facing the east wall, -Z is screen-left.
      wallStencil(ctx, "SUBSTATION", "left", "east", 4.6, 2.2, 2.6, YELLOW, "VIA EAST CONDUIT");
      powerSign(ctx, "east", 7.2, 3.0, 1.6);
      wallStencil(ctx, "SOUTH CONDUIT", "none", "north", -5.0, 3.3, 2.4, WHITE, "LOOP RETURN");
      // In the spawn view (looking south): arrow points east, toward the east door.
      floorStencil(ctx, "SUBSTATION", 3.2, -0.6, 1, 0, 3.75);
      floorStencil(ctx, "EAST CONDUIT", 6.9, 0.0, 1, 0, 3.0, WHITE);
      // Story: a body was dragged toward the west barricade.
      decal(ctx, "smear", "Blood drag smear toward west barricade", -6.3, 0.2, -1, 0, 1.1, 5.0, 2);
      decal(ctx, "handprints", "Bloody handprints near west barricade", -9.0, 1.3, -1, 0, 1.2, 1.6, 1, 0.013);
      clipboard(ctx, -3.6, -0.5, 0.7, "Dropped clipboard at the start of the drag smear");
      flashlight(ctx, -4.8, 1.4, -1, 0.12, "Dropped security flashlight, beam toward west barricade");
      crt(ctx, "recall", "south", -5.0, 1.9, 0.9);
      keypad(ctx, "east", -4.4, "Keypad terminal beside east door (south side)");
      overturnedChair(ctx.solid, -6.6, -7.4, 0.4);
      record(ctx, "chair", "Overturned rolling office chair near Bay Slate", -6.6, -7.4);
      decal(ctx, "papers", "Scattered papers", -7.7, -6.5, 0, 1, 1.6, 1.6, 1, 0.011);
    }
  }

  // ---- EAST CONDUIT (SEC-02) ----
  {
    const ctx = contexts.get("east");
    if (ctx) {
      placard(ctx, "SEC-02", "sector", "north", 11.8, 2.4, 1.0, "EAST CONDUIT");
      floorStencil(ctx, "SUBSTATION", 12.8, 1.1, 1, 0, 3.0);
      floorStencil(ctx, "BAY", 13.4, -1.3, -1, 0, 2.0, WHITE);
      wallStencil(ctx, "POWER", "right", "south", 14.6, 2.1, 1.8);
    }
  }

  // ---- POWER (Generator Substation, SEC-03) ----
  {
    const ctx = contexts.get("power");
    if (ctx) {
      placard(ctx, "SEC-03", "sector", "west", -4.6, 2.5, 1.1, "GENERATOR SUBSTATION");
      powerSign(ctx, "north", 20.4, 3.3, 2.0);
      powerSign(ctx, "east", 5.2, 2.6, 1.6);
      wallStencil(ctx, "LAB", "right", "north", 29.0, 2.4, 1.8, YELLOW, "NORTH CONDUIT");
      wallStencil(ctx, "MAIN BREAKER", "right", "east", 3.4, 2.2, 2.2, RED);
      floorStencil(ctx, "POWER", 26.6, 3.4, 0.4, 1, 2.75, RED, "SWITCH");
      floorStencil(ctx, "LAB", 25.0, 5.6, 0, 1, 2.75);
      whiteboard(ctx, "substation", "west", 4.6, 1.9, 2.2);
      crt(ctx, "static", "south", 22.0, 1.8, 0.8);
      crate(ctx, 19.6, -3.2, 0.2, "Spilled containment vial crate");
      decal(ctx, "glass", "Broken vial glass + reagent spill", 20.6, -3.9, 0, 1, 1.4, 1.4, 1);
      coffeeMug(ctx.solid, 25.4, 4.3, 1.1);
      decal(ctx, "coffee", "Coffee spill beside cracked mug", 25.7, 4.1, 0, 1, 0.7, 0.7, 1, 0.011);
      record(ctx, "mug", "Cracked coffee mug", 25.4, 4.3);
    }
  }

  // ---- NORTH CONDUIT (SEC-04) ----
  {
    const ctx = contexts.get("north");
    if (ctx) {
      placard(ctx, "SEC-04", "sector", "east", 9.6, 2.4, 1.0, "NORTH CONDUIT");
      floorStencil(ctx, "LAB", 24.0, 12.0, 0, 1, 2.75);
      wallStencil(ctx, "LAB", "up", "east", 13.8, 2.0, 0.9);
      placard(ctx, "BIO-HAZARD", "bio", "west", 11.0, 2.3, 1.1, "LEVEL 5");
    }
  }

  // ---- LAB (Military Lab, LAB-05) ----
  {
    const ctx = contexts.get("lab");
    if (ctx) {
      placard(ctx, "LAB-05", "sector", "south", 29.6, 2.6, 1.2, "MILITARY LAB");
      placard(ctx, "BIO-HAZARD", "hazard", "north", 26.0, 2.6, 1.4, "LEVEL 5");
      whiteboard(ctx, "ring", "south", 18.0, 1.9, 2.6);
      whiteboard(ctx, "glyph", "east", 26.6, 1.9, 2.4);
      crt(ctx, "flatline", "east", 22.6, 1.8, 0.9);
      crt(ctx, "incident", "west", 19.0, 1.8, 0.9);
      wallStencil(ctx, "ARCHIVES", "left", "west", 29.6, 2.3, 2.4, YELLOW, "VIA WEST CONDUIT");
      floorStencil(ctx, "ARCHIVES", 15.2, 25.0, -1, 0, 3.5);
      floorStencil(ctx, "EYE GLYPH", 28.0, 28.2, 0.7, 0.7, 2.5, WHITE);
      powerSign(ctx, "south", 20.0, 3.3, 1.6);
      decal(ctx, "smear", "Blood drag smear toward north barricade", 22.2, 28.8, 0, 1, 1.0, 4.0, 3);
      clipboard(ctx, 23.2, 26.4, -0.4, "Clipboard at start of drag smear");
      overturnedChair(ctx.solid, 15.6, 27.2, 2.2);
      record(ctx, "chair", "Overturned rolling office chair beside crate", 15.6, 27.2);
      toppledStool(ctx.solid, 27.2, 23.9, 0.8);
      record(ctx, "stool", "Toppled lab stool beside crate", 27.2, 23.9);
      decal(ctx, "papers", "Scattered research papers", 18.8, 27.2, 0, 1, 1.8, 1.8, 2, 0.011);
    }
  }

  // ---- WEST CONDUIT (SEC-06) ----
  {
    const ctx = contexts.get("west");
    if (ctx) {
      placard(ctx, "SEC-06", "sector", "north", 6.0, 2.4, 1.0, "WEST CONDUIT");
      floorStencil(ctx, "ARCHIVES", 8.0, 26.5, -1, 0, 3.0);
      wallStencil(ctx, "ARCHIVES", "left", "south", 8.4, 2.1, 2.2);
    }
  }

  // ---- ARCHIVES (Research Archives, ARC-07) ----
  {
    const ctx = contexts.get("archives");
    if (ctx) {
      placard(ctx, "ARC-07", "sector", "east", 30.0, 2.6, 1.2, "RESEARCH ARCHIVES");
      whiteboard(ctx, "archives", "west", 30.8, 1.9, 2.4);
      crt(ctx, "incident", "north", 2.0, 1.8, 0.9);
      placard(ctx, "DO NOT UNSEAL", "seal", "west", 29.4, 3.4, 1.6, "EXPERIMENTATION CHAMBER");
      placard(ctx, "BIO-HAZARD", "bio", "west", 22.6, 2.6, 1.1, "LEVEL 5");
      wallStencil(ctx, "CONTAINMENT", "right", "south", -9.6, 2.3, 2.8, YELLOW, "SOUTH CONDUIT / LOOP");
      floorStencil(ctx, "CONTAINMENT", -5.0, 18.8, 0, -1, 3.75);
      floorStencil(ctx, "TERMINAL", -1.4, 30.4, 0.3, 1, 2.25, WHITE);
      decal(ctx, "smear", "Blood drag smear leading to sealed chamber door", -8.8, 26.0, -1, 0, 1.0, 4.6, 4);
      decal(ctx, "pool", "Blood pool by sealed chamber door", -11.3, 26.0, 0, 1, 1.4, 1.4, 1, 0.0125);
      flashlight(ctx, -7.0, 24.6, -1, 0.25, "Dropped flashlight, beam toward sealed chamber door");
      clipboard(ctx, -6.2, 26.9, 1.9, "Clipboard at start of smear");
      overturnedChair(ctx.solid, 1.6, 20.9, -1.2);
      record(ctx, "chair", "Overturned chair beside crate", 1.6, 20.9);
      keypad(ctx, "west", 29.2, "Dead keypad beside sealed chamber door");
    }
  }

  // ---- SOUTH CONDUIT (SEC-08) ----
  {
    const ctx = contexts.get("south");
    if (ctx) {
      placard(ctx, "SEC-08", "sector", "east", 14.4, 2.4, 1.0, "SOUTH CONDUIT");
      floorStencil(ctx, "CONTAINMENT", -6.6, 13.0, 0, -1, 3.25);
      floorStencil(ctx, "BAY-01", -3.4, 12.2, 0, -1, 2.25, WHITE);
      wallStencil(ctx, "BAY", "down", "west", 12.0, 2.0, 0.9);
    }
  }

  // ---- CHAMBER (Experimentation Chamber, EXP-09 / map id "secret") ----
  {
    const ctx = contexts.get("secret");
    if (ctx) {
      placard(ctx, "EXP-09", "sector", "north", -20.0, 2.6, 1.2, "EXPERIMENTATION");
      placard(ctx, "DO NOT UNSEAL", "seal", "east", 22.6, 3.3, 1.4, "AUTHORIZED ONLY");
      placard(ctx, "BIO-HAZARD", "hazard", "south", -25.0, 2.5, 1.3, "LEVEL 5");
      crt(ctx, "chamber", "north", -15.0, 1.8, 0.9);
      whiteboard(ctx, "glyph", "south", -16.0, 1.9, 2.2);
      decal(ctx, "scorch", "Scorch ring around Resonator cradle", -22.0, 27.0, 0, 1, 3.2, 3.2, 1, 0.011);
      decal(ctx, "handprints", "Handprints crawling away from cradle", -24.8, 25.2, -1, -0.4, 1.2, 2.0, 2, 0.013);
      crate(ctx, -26.4, 31.8, 1.2, "Spilled containment vial crate");
      floorStencil(ctx, "ARCHIVES", -14.8, 26.0, 1, 0, 2.75, WHITE, "EXIT");
    }
  }

  // merge solids per room
  for (const ctx of contexts.values()) {
    const merged = ctx.solid.build();
    if (merged) {
      const mesh = new THREE.Mesh(merged, solidMat);
      mesh.name = "lore-solids-" + ctx.room;
      mesh.receiveShadow = true;
      ctx.group.add(mesh);
      ownedGeometries.push(merged);
    }
  }

  // ------------------------------------------------ atlas static printed planes
  // All non-animated printed planes (signs, stencils, whiteboards, floor decals,
  // clipboards, crate labels) are packed into one atlas per lighting model and
  // merged into one mesh per room -> ~2 draw calls per room for all signage.
  {
    root.updateMatrixWorld(true);
    interface Item { mesh: THREE.Mesh; img: HTMLCanvasElement; lit: boolean; room: THREE.Object3D }
    const items: Item[] = [];
    for (const ctx of contexts.values()) {
      ctx.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.userData.atlasStatic) return;
        const mat = m.material as THREE.MeshBasicMaterial;
        const img = mat.map?.image as HTMLCanvasElement | undefined;
        if (!img) return;
        items.push({ mesh: m, img, lit: !(mat as THREE.Material).type.includes("Basic"), room: ctx.group });
      });
    }
    const PAD = 2;
    const MAX = detail === "low" ? 1024 : 2048;
    for (const lit of [false, true]) {
      const group = items.filter((i) => i.lit === lit).sort((a, b) => b.img.height - a.img.height);
      if (group.length === 0) continue;
      // shelf pack
      let atlasW = 256;
      const widest = Math.max(...group.map((i) => i.img.width)) + PAD * 2;
      while (atlasW < widest && atlasW < MAX) atlasW *= 2;
      type Placed = { item: Item; x: number; y: number };
      let placed: Placed[] = [];
      let atlasH = 0;
      for (;;) {
        placed = [];
        let x = PAD, y = PAD, shelf = 0;
        for (const it of group) {
          if (x + it.img.width + PAD > atlasW) {
            x = PAD;
            y += shelf + PAD;
            shelf = 0;
          }
          placed.push({ item: it, x, y });
          x += it.img.width + PAD;
          shelf = Math.max(shelf, it.img.height);
        }
        atlasH = y + shelf + PAD;
        if (atlasH <= atlasW || atlasW >= MAX) break;
        atlasW *= 2;
      }
      let potH = 256;
      while (potH < atlasH) potH *= 2;
      const canvas = document.createElement("canvas");
      canvas.width = atlasW;
      canvas.height = potH;
      const c2d = canvas.getContext("2d");
      const rects = new Map<THREE.Mesh, [number, number, number, number]>();
      if (c2d) {
        for (const p of placed) {
          c2d.drawImage(p.item.img, p.x, p.y);
          // edge padding: copy edge pixels outward so mipmaps don't bleed neighbours
          const w = p.item.img.width, h = p.item.img.height;
          c2d.drawImage(p.item.img, 0, 0, w, 1, p.x, p.y - 1, w, 1);
          c2d.drawImage(p.item.img, 0, h - 1, w, 1, p.x, p.y + h, w, 1);
          c2d.drawImage(p.item.img, 0, 0, 1, h, p.x - 1, p.y, 1, h);
          c2d.drawImage(p.item.img, w - 1, 0, 1, h, p.x + w, p.y, 1, h);
          // canvas y down, UV v up
          const u0 = p.x / atlasW, u1 = (p.x + w) / atlasW;
          const v1 = 1 - p.y / potH, v0 = 1 - (p.y + h) / potH;
          rects.set(p.item.mesh, [u0, v0, u1, v1]);
        }
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = options.anisotropy ?? 4;
      atlasTextures.push(tex);
      const mat: THREE.Material = lit
        ? new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.85, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
        : new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      ownedMaterials.push(mat);
      // merge per room
      const byRoom = new Map<THREE.Object3D, THREE.BufferGeometry[]>();
      for (const p of placed) {
        const m = p.item.mesh;
        const g = m.geometry.clone().toNonIndexed();
        g.applyMatrix4(m.matrixWorld);
        const uv = g.getAttribute("uv") as THREE.BufferAttribute;
        const r = rects.get(m)!;
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, r[0] + uv.getX(i) * (r[2] - r[0]), r[1] + uv.getY(i) * (r[3] - r[1]));
        }
        for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal" && name !== "uv") g.deleteAttribute(name);
        const list = byRoom.get(p.item.room) ?? [];
        list.push(g);
        byRoom.set(p.item.room, list);
        m.removeFromParent();
        m.geometry.dispose();
      }
      for (const [roomGroup, geos] of byRoom) {
        const merged = mergeGeometries(geos, false);
        for (const g of geos) g.dispose();
        if (!merged) continue;
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = "lore-signage-" + (lit ? "lit" : "paint") + "-" + roomGroup.name;
        mesh.renderOrder = 1;
        mesh.receiveShadow = lit;
        roomGroup.add(mesh);
        ownedGeometries.push(merged);
      }
    }
  }

  // -------------------------------------------------------------- runtime
  let powerOn = options.powerOn ?? false;
  let dip = false;

  const applyPower = () => {
    for (const s of powerSigns) {
      const tex = powerOn ? s.on : s.off;
      if (s.mat.map !== tex) {
        s.mat.map = tex;
        s.mat.needsUpdate = true;
      }
    }
  };
  applyPower();

  const update = (_dt: number, elapsed: number) => {
    for (let i = 0; i < crtMats.length; i++) {
      const m = crtMats[i]!;
      const n = Math.sin(elapsed * 37 + i * 2.1) * Math.sin(elapsed * 11.3 + i);
      const flick = 0.9 + 0.1 * n - (dip ? 0.35 * (0.5 + 0.5 * Math.sin(elapsed * 23)) : 0);
      m.color.setScalar(Math.max(0.25, flick));
    }
    for (let i = 0; i < powerSigns.length; i++) {
      const s = powerSigns[i]!;
      const blink = !powerOn ? 0.82 + 0.18 * (Math.sin(elapsed * 2.4 + i) > -0.6 ? 1 : 0) : dip ? 0.6 + 0.4 * (Math.sin(elapsed * 19) > 0 ? 1 : 0) : 1;
      s.mat.color.setScalar(blink);
    }
    for (const m of beamMats) m.opacity = 0.88 + 0.12 * Math.sin(elapsed * 17) * Math.sin(elapsed * 5.3);
  };

  const setPower = (on: boolean) => {
    if (on === powerOn) return;
    powerOn = on;
    applyPower();
  };

  const stats = (): LorePropsStats => {
    let drawCalls = 0;
    let triangles = 0;
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      drawCalls += 1;
      const g = mesh.geometry;
      const n = g.index ? g.index.count : g.getAttribute("position").count;
      triangles += n / 3;
    });
    return { drawCalls, triangles, textures: cache.size, placements: placements.length };
  };

  return {
    root,
    rooms,
    placements,
    setPower,
    sync(state, dt, elapsed) {
      setPower(state.power);
      dip = !!state.powerDip;
      update(dt, elapsed);
    },
    update,
    stats,
    dispose() {
      root.removeFromParent();
      for (const g of ownedGeometries) g.dispose();
      for (const m of ownedMaterials) m.dispose();
      for (const g of Object.values(UNIT)) g.dispose();
      for (const t of atlasTextures) t.dispose();
      cache.dispose();
    },
  };
}

export default buildLoreProps;
