// @ts-nocheck
/**
 * roomsArchitecture.ts — AAA set-piece builders for Project Quantum Umbra: The Infinite Dead.
 *
 * Rooms covered (map ids from src/game/map.ts):
 *   power    Generator Substation
 *   lab      Military Lab
 *   archives Research Archives
 *   secret   Experimentation Chamber (the brief calls this "chamber"; both aliases work)
 *
 * Everything is built in WORLD coordinates matching src/game/map.ts, so the
 * returned root group is added to the scene at the origin with no transform.
 * Only dependency: "three". Procedural canvas textures, no asset downloads.
 *
 * Design rules:
 *   - Decorative only. No collision is added; props hug walls or dress the
 *     existing PROPS collision boxes so players never walk into invisible walls.
 *   - Static pieces are merged per material (one draw call per material per room).
 *   - Repeated pieces use InstancedMesh. Animated pieces stay separate.
 *   - No dynamic lights are created; glow comes from emissive / basic materials,
 *     which keeps the forward renderer's per-fragment light loop unchanged.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type AaaRoomId = "power" | "lab" | "archives" | "chamber" | "secret";
export type GlyphId = "spiral" | "eye" | "triangle";
export type DetailLevel = "low" | "balanced" | "high";

/** Materials the rooms use. Supply textured versions from the materials pass; anything omitted falls back to dark industrial defaults. */
export interface RoomMaterialPalette {
  concrete: THREE.Material;
  concreteDark: THREE.Material;
  steel: THREE.Material;
  darkSteel: THREE.Material;
  paintedGreen: THREE.Material;
  rust: THREE.Material;
  copper: THREE.Material;
  ceramic: THREE.Material;
  stainless: THREE.Material;
  brass: THREE.Material;
  hazard: THREE.Material;
  paper: THREE.Material;
  rubber: THREE.Material;
  glass: THREE.Material;
  glassCracked: THREE.Material;
  stone: THREE.Material;
}

export interface RoomsArchitectureOptions {
  palette?: Partial<RoomMaterialPalette>;
  /** Rooms to build. Defaults to all four. Accepts "chamber" or "secret". */
  rooms?: AaaRoomId[];
  /** Geometry tessellation. "low" trims radial segments for older iPhones. */
  detail?: DetailLevel;
  /** Include wall/ceiling dressing (panels, beams, pipes). Default true. */
  dressShell?: boolean;
}

export interface RoomBuildStats {
  drawCalls: number;
  triangles: number;
  instances: number;
}

export interface RoomsAnimationState {
  powerOn: boolean;
  /** snap.glyphProgress, 0..3 (glyphs locked in order: spiral, eye, triangle). */
  glyphsSolved: number;
  /** snap.chamberOpen — secret door unsealed. */
  chamberOpen?: boolean;
  /** snap.mysteryOpen — Reliquary is powered/active (equals power in the current sim). */
  reliquaryActive?: boolean;
  /** snap.reliquaryRoom — which room currently holds the Reliquary. */
  reliquaryRoom?: string;
  /** snap.event === "powerdip" — facility lights sag. */
  powerDip?: boolean;
}

export interface RoomsArchitecture {
  /** Add this to the scene once. */
  root: THREE.Group;
  rooms: Partial<Record<"power" | "lab" | "archives" | "secret", THREE.Group>>;
  /** Per-frame hook. Call from GameRenderer.sync with snap.time as elapsed. */
  update(dt: number, elapsed: number, powerOn: boolean, glyphsSolved: number, extra?: Partial<RoomsAnimationState>): void;
  /** Convenience hook that reads the whole snapshot-like state. */
  updateState(dt: number, elapsed: number, state: RoomsAnimationState): void;
  /** Apply a quality preset; hides small clutter on "low". */
  setDetail(detail: DetailLevel): void;
  /** Measured draw calls / triangles per room (counts instanced meshes as one draw). */
  stats(): Record<string, RoomBuildStats> & { total: RoomBuildStats };
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Map anchors (mirrors src/game/map.ts so placement lines up with gameplay)
// ---------------------------------------------------------------------------

interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number; height: number }

const ROOM_BOUNDS: Record<"power" | "lab" | "archives" | "secret", Bounds> = {
  power: { minX: 16, maxX: 30, minZ: -8, maxZ: 8, height: 5.0 },
  lab: { minX: 12, maxX: 32, minZ: 16, maxZ: 32, height: 4.8 },
  archives: { minX: -12, maxX: 4, minZ: 16, maxZ: 34, height: 4.6 },
  secret: { minX: -28, maxX: -12, minZ: 20, maxZ: 34, height: 4.4 },
};

/** Existing PROPS collision boxes (centres) that set dressing is built around. */
const PROP_BOXES = {
  power: [{ x: 21.3, z: -1.5 }, { x: 25.5, z: 2.9 }],
  lab: [{ x: 17.2, z: 25.3 }, { x: 27.3, z: 25.7 }],
  archives: [{ x: -7.7, z: 27.3 }, { x: -0.3, z: 21.0 }],
};

const STATION = {
  powerSwitch: { x: 28.2, z: 6.2 },
  breachmaw: { x: 27.4, z: -6.4 },
  slipstream: { x: 18.2, z: 6.4 },
  vesper: { x: 29.2, z: 19.2 },
  rapid: { x: 14.2, z: 30.2 },
  reliquaryLab: { x: 18.4, z: 20.2 },
  forge: { x: 20.4, z: 28.4 },
  eyeGlyph: { x: 30.2, z: 30.2 },
  labSlate: { x: 14.6, z: 18.4 },
  overcharge: { x: 2.2, z: 31.6 },
  pulse: { x: -10.2, z: 18.4 },
  reliquaryArchives: { x: -3.6, z: 25.4 },
  triangleGlyph: { x: -10.4, z: 30.4 },
  terminal: { x: 0.2, z: 32.2 },
  archiveIndex: { x: -8.8, z: 22.2 },
  resonator: { x: -22.0, z: 27.0 },
  chamberLog: { x: -18.4, z: 31.6 },
};

const GLYPH_ORDER: GlyphId[] = ["spiral", "eye", "triangle"];
const WALL_INSET = 0.06;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

function trs(
  x: number, y: number, z: number,
  rx = 0, ry = 0, rz = 0,
  sx = 1, sy = 1, sz = 1,
): THREE.Matrix4 {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return _m.compose(_p, _q, _s).clone();
}

function triCount(geo: THREE.BufferGeometry): number {
  const idx = geo.getIndex();
  return (idx ? idx.count : geo.getAttribute("position").count) / 3;
}

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * Math.min(1, rate * dt);
}

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement | null; ctx: CanvasRenderingContext2D | null } {
  if (typeof document === "undefined") return { canvas: null, ctx: null };
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext("2d") };
}

function canvasTexture(canvas: HTMLCanvasElement | null): THREE.Texture {
  if (!canvas) {
    const tex = new THREE.DataTexture(new Uint8Array([40, 60, 70, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  return tex;
}

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------

/** Draws one glyph symbol centred in a square canvas context. */
function drawGlyphSymbol(ctx: CanvasRenderingContext2D, glyph: GlyphId, cx: number, cy: number, r: number, color: string, lineWidth: number): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (glyph === "spiral") {
    ctx.beginPath();
    const turns = 2.6;
    for (let i = 0; i <= 120; i++) {
      const t = i / 120;
      const a = t * turns * Math.PI * 2 - Math.PI / 2;
      const rr = r * (0.08 + 0.92 * t);
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else if (glyph === "eye") {
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.quadraticCurveTo(cx, cy - r * 0.95, cx + r, cy);
    ctx.quadraticCurveTo(cx, cy + r * 0.95, cx - r, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
    // radial lashes, gives it the carved "watcher" look
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI * 0.85 + (i / 6) * Math.PI * 0.7;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r * 0.72, cy + Math.sin(a) * r * 0.72);
      ctx.lineTo(cx + Math.cos(a) * r * 0.98, cy + Math.sin(a) * r * 0.98);
      ctx.stroke();
    }
  } else {
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + (i / 3) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.12, r * 0.2, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

interface GlyphTexture { texture: THREE.Texture; redraw(lit: boolean): void }

function makeGlyphTexture(glyph: GlyphId): GlyphTexture {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const texture = canvasTexture(canvas);
  const redraw = (lit: boolean) => {
    if (!ctx) return;
    const c = size / 2;
    ctx.clearRect(0, 0, size, size);
    // carved stone disc
    const bg = ctx.createRadialGradient(c, c, 10, c, c, c);
    bg.addColorStop(0, lit ? "#1d3a40" : "#1a1a20");
    bg.addColorStop(1, "#07070a");
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(c, c, c - 4, 0, Math.PI * 2);
    ctx.fill();
    // outer ring + tick marks
    ctx.strokeStyle = lit ? "#7ff5e6" : "#3a3a44";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(c, c, c - 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 3;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * (c - 22), c + Math.sin(a) * (c - 22));
      ctx.lineTo(c + Math.cos(a) * (c - 30), c + Math.sin(a) * (c - 30));
      ctx.stroke();
    }
    if (lit) {
      ctx.shadowColor = "#6fffe9";
      ctx.shadowBlur = 26;
      drawGlyphSymbol(ctx, glyph, c, c, size * 0.3, "#d8fffa", 11);
      drawGlyphSymbol(ctx, glyph, c, c, size * 0.3, "#9ffff0", 7);
    } else {
      ctx.shadowBlur = 0;
      drawGlyphSymbol(ctx, glyph, c, c + 2, size * 0.3, "#050506", 12);
      drawGlyphSymbol(ctx, glyph, c, c, size * 0.3, "#34343e", 6);
    }
    texture.needsUpdate = true;
  };
  redraw(false);
  return { texture, redraw };
}

interface TerminalTexture { texture: THREE.Texture; redraw(solved: number, powerOn: boolean, elapsed: number): void }

function makeTerminalTexture(): TerminalTexture {
  const w = 512, h = 320;
  const { canvas, ctx } = makeCanvas(w, h);
  const texture = canvasTexture(canvas);
  const redraw = (solved: number, powerOn: boolean, elapsed: number) => {
    if (!ctx) return;
    ctx.fillStyle = powerOn ? "#03140f" : "#070a08";
    ctx.fillRect(0, 0, w, h);
    // scanlines
    ctx.fillStyle = "rgba(120,255,200,0.05)";
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 2);
    ctx.font = "bold 26px monospace";
    ctx.fillStyle = powerOn ? "#7dffc8" : "#3a6a55";
    ctx.fillText("ARCHIVE TERMINAL // UMBRA SEAL", 18, 38);
    ctx.font = "18px monospace";
    ctx.fillStyle = powerOn ? "#a8e8cf" : "#34594a";
    if (!powerOn) {
      ctx.fillText("NO FACILITY POWER — TERMINAL OFFLINE", 18, 80);
      ctx.fillText("RESTORE POWER: GENERATOR SUBSTATION", 18, 106);
    } else if (solved >= 3) {
      ctx.fillText("SEAL RELEASED. CHAMBER DOOR OPEN.", 18, 80);
      ctx.fillText("THE RING IS LISTENING.", 18, 106);
    } else {
      ctx.fillText("SEAL SEQUENCE — ACTIVATE IN ORDER:", 18, 76);
    }
    const labels = ["SPIRAL", "EYE", "TRIANGLE"];
    const places = ["CONTAINMENT BAY", "MILITARY LAB", "ARCHIVES"];
    for (let i = 0; i < 3; i++) {
      const glyphId: GlyphId = GLYPH_ORDER[i] ?? "spiral";
      const cx = 100 + i * 156;
      const cy = 190;
      const done = i < solved;
      const next = i === solved && powerOn && solved < 3;
      const col = !powerOn ? "#234036" : done ? "#7dffc8" : next ? (Math.sin(elapsed * 5) > 0 ? "#ffe08a" : "#8a7440") : "#3f7a64";
      ctx.strokeStyle = col;
      ctx.lineWidth = 3;
      ctx.strokeRect(cx - 62, cy - 62, 124, 124);
      drawGlyphSymbol(ctx, glyphId, cx, cy, 42, col, 5);
      ctx.fillStyle = col;
      ctx.font = "bold 18px monospace";
      ctx.fillText((i + 1) + ". " + (labels[i] ?? "") + (done ? " [OK]" : ""), cx - 58, cy + 84);
      ctx.font = "13px monospace";
      ctx.fillText(places[i] ?? "", cx - 58, cy + 102);
      if (i < 2) {
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(cx + 66, cy);
        ctx.lineTo(cx + 90, cy);
        ctx.stroke();
      }
    }
    texture.needsUpdate = true;
  };
  redraw(0, false, 0);
  return { texture, redraw };
}

interface LedTexture { texture: THREE.Texture; tick(elapsed: number): void }

function makeServerLedTexture(): LedTexture {
  const w = 64, h = 256;
  const { canvas, ctx } = makeCanvas(w, h);
  const texture = canvasTexture(canvas);
  let last = -1;
  const tick = (elapsed: number) => {
    if (!ctx) return;
    const step = Math.floor(elapsed * 8);
    if (step === last) return;
    last = step;
    ctx.fillStyle = "#05080a";
    ctx.fillRect(0, 0, w, h);
    for (let row = 0; row < 16; row++) {
      // rack unit face
      ctx.fillStyle = row % 2 ? "#10161a" : "#0c1114";
      ctx.fillRect(2, row * 16 + 1, w - 4, 14);
      for (let k = 0; k < 4; k++) {
        const r = hash01(row * 7.3 + k * 3.1 + step * 0.37);
        const on = r > 0.35;
        const col = k === 3 ? (r > 0.9 ? "#ff4040" : "#ffb030") : r > 0.5 ? "#40ff90" : "#30c0ff";
        ctx.fillStyle = on ? col : "#13201a";
        ctx.fillRect(8 + k * 13, row * 16 + 5, 7, 6);
      }
    }
    texture.needsUpdate = true;
  };
  tick(0);
  return { texture, tick };
}

/** Floor rune circle for the Experimentation Chamber. */
function makeRuneTexture(): THREE.Texture {
  const size = 512;
  const { canvas, ctx } = makeCanvas(size, size);
  const texture = canvasTexture(canvas);
  if (ctx) {
    const c = size / 2;
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = "#ffffff";
    ctx.fillStyle = "#ffffff";
    for (const rr of [0.96, 0.9, 0.66, 0.6, 0.3]) {
      ctx.lineWidth = rr > 0.85 ? 6 : 3;
      ctx.beginPath();
      ctx.arc(c, c, c * rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // rune ticks between the outer rings
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const inner = i % 4 === 0 ? 0.9 : 0.915;
      ctx.lineWidth = i % 4 === 0 ? 5 : 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * c * inner, c + Math.sin(a) * c * inner);
      ctx.lineTo(c + Math.cos(a) * c * 0.96, c + Math.sin(a) * c * 0.96);
      ctx.stroke();
    }
    // three glyph stations on the inner band, 120 degrees apart
    GLYPH_ORDER.forEach((g: GlyphId, i: number) => {
      const a = -Math.PI / 2 + (i / 3) * Math.PI * 2;
      drawGlyphSymbol(ctx, g, c + Math.cos(a) * c * 0.45, c + Math.sin(a) * c * 0.45, c * 0.1, "#ffffff", 5);
    });
    // spokes
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + (i / 3) * Math.PI * 2 + Math.PI / 3;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * c * 0.3, c + Math.sin(a) * c * 0.3);
      ctx.lineTo(c + Math.cos(a) * c * 0.6, c + Math.sin(a) * c * 0.6);
      ctx.stroke();
    }
  }
  return texture;
}

/** Crack pattern drawn into an alpha-ish overlay for the lab glass divider. */
function makeCrackTexture(): THREE.Texture {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const texture = canvasTexture(canvas);
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(230,245,255,0.85)";
    const impacts = [[90, 120], [180, 70]];
    impacts.forEach((impact, n) => {
      const ix = impact[0] ?? 0, iy = impact[1] ?? 0;
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + hash01(i + n * 10) * 0.5;
        let x = ix, y = iy;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let s = 0; s < 4; s++) {
          const len = 18 + hash01(i * 3 + s + n) * 30;
          const aa = a + (hash01(i + s * 5 + n * 3) - 0.5) * 0.7;
          x += Math.cos(aa) * len;
          y += Math.sin(aa) * len;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.lineWidth = 1.2;
      for (let r = 1; r <= 3; r++) {
        ctx.beginPath();
        ctx.arc(ix, iy, r * 11, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
  }
  return texture;
}

/** Hazard stripe band used on the breaker cabinet and catwalk edges. */
function makeHazardTexture(): THREE.Texture {
  const { canvas, ctx } = makeCanvas(64, 16);
  const texture = canvasTexture(canvas);
  if (ctx) {
    ctx.fillStyle = "#c9a227";
    ctx.fillRect(0, 0, 64, 16);
    ctx.fillStyle = "#141414";
    for (let x = -16; x < 80; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 16);
      ctx.lineTo(x + 8, 0);
      ctx.lineTo(x + 16, 0);
      ctx.lineTo(x + 8, 16);
      ctx.closePath();
      ctx.fill();
    }
  }
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

export function createFallbackPalette(): RoomMaterialPalette {
  const std = (color: number, roughness: number, metalness: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  return {
    concrete: std(0x3b3f42, 0.92, 0.04),
    concreteDark: std(0x26292c, 0.95, 0.03),
    steel: std(0x5a646c, 0.48, 0.72),
    darkSteel: std(0x23282c, 0.55, 0.7),
    paintedGreen: std(0x2f4438, 0.62, 0.35),
    rust: std(0x5a3522, 0.88, 0.3),
    copper: std(0xb86a3a, 0.34, 0.9),
    ceramic: std(0x8a6a52, 0.28, 0.05),
    stainless: std(0xa8b2b8, 0.26, 0.92),
    brass: std(0x9a7a3a, 0.38, 0.85),
    hazard: new THREE.MeshStandardMaterial({ map: makeHazardTexture(), roughness: 0.7, metalness: 0.2 }),
    paper: std(0xcfc6ae, 0.95, 0),
    rubber: std(0x121416, 0.95, 0),
    glass: new THREE.MeshStandardMaterial({ color: 0x9fd8d0, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide }),
    glassCracked: new THREE.MeshStandardMaterial({ color: 0xbfe4ee, roughness: 0.12, metalness: 0.05, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
    stone: std(0x2c2636, 0.82, 0.08),
  };
}

// ---------------------------------------------------------------------------
// Static batching
// ---------------------------------------------------------------------------

type PaletteKey = keyof RoomMaterialPalette;

class StaticBatch {
  private buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private ownedSources: THREE.BufferGeometry[] = [];

  private palette: RoomMaterialPalette;
  constructor(palette: RoomMaterialPalette) {
    this.palette = palette;
  }

  add(geo: THREE.BufferGeometry, mat: PaletteKey | THREE.Material, matrix: THREE.Matrix4): void {
    const material = typeof mat === "string" ? this.palette[mat] : mat;
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    // Keep only attributes every primitive shares so merges never fail.
    for (const name of Object.keys(g.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "uv") g.deleteAttribute(name);
    }
    if (!g.getAttribute("uv")) {
      const n = g.getAttribute("position").count;
      g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    g.applyMatrix4(matrix);
    let list = this.buckets.get(material);
    if (!list) { list = []; this.buckets.set(material, list); }
    list.push(g);
  }

  box(mat: PaletteKey | THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): void {
    this.add(SHARED.box, mat, trs(x, y, z, rx, ry, rz, w, h, d));
  }

  /** Cylinder along Y by default. */
  cyl(mat: PaletteKey | THREE.Material, rTop: number, rBot: number, h: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.add(SHARED.cyl, mat, trs(x, y, z, rx, ry, rz, rTop, h, rBot === rTop ? rTop : rBot));
  }

  flush(parent: THREE.Object3D): void {
    for (const [material, list] of this.buckets) {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (!merged) continue;
      if (list.length > 1) list.forEach((g) => g.dispose());
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, material);
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = true;
      parent.add(mesh);
      this.ownedSources.push(merged);
    }
    this.buckets.clear();
  }
}

// Unit primitives shared by every builder (scaled through matrices).
const SHARED = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 12, 1),
};

// ---------------------------------------------------------------------------
// Build context
// ---------------------------------------------------------------------------

interface Ctx {
  palette: RoomMaterialPalette;
  detail: DetailLevel;
  seg: number; // radial segments for hero cylinders
  dressShell: boolean;
  owned: { dispose(): void }[];
  clutter: THREE.Object3D[];
}

function own<T extends { dispose(): void }>(ctx: Ctx, r: T): T {
  ctx.owned.push(r);
  return r;
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

function emissive(color: number, intensity: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.4, metalness: 0.2 });
}

function basic(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, toneMapped: false });
}

function additive(color: number, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false });
}

/** Wall dressing: vertical ribs, a dado band, ceiling beams. Kept inside the room shell. */
function dressRoom(ctx: Ctx, b: StaticBatch, bounds: Bounds, ribMat: PaletteKey, bandMat: PaletteKey): void {
  if (!ctx.dressShell) return;
  const { minX, maxX, minZ, maxZ, height } = bounds;
  const w = maxX - minX, d = maxZ - minZ;
  const ribStep = ctx.detail === "low" ? 4 : 2.5;
  // north/south walls
  for (let x = minX + 1.2; x < maxX - 0.8; x += ribStep) {
    b.box(ribMat, 0.22, height - 0.2, 0.12, x, height / 2, minZ + WALL_INSET + 0.06);
    b.box(ribMat, 0.22, height - 0.2, 0.12, x, height / 2, maxZ - WALL_INSET - 0.06);
  }
  // east/west walls
  for (let z = minZ + 1.2; z < maxZ - 0.8; z += ribStep) {
    b.box(ribMat, 0.12, height - 0.2, 0.22, minX + WALL_INSET + 0.06, height / 2, z);
    b.box(ribMat, 0.12, height - 0.2, 0.22, maxX - WALL_INSET - 0.06, height / 2, z);
  }
  // dado band at 1.1 m and a cornice near the ceiling
  for (const y of [1.1, height - 0.45]) {
    const t = 0.05, hh = y > 2 ? 0.18 : 0.12;
    b.box(bandMat, w - 0.1, hh, t, (minX + maxX) / 2, y, minZ + WALL_INSET + t / 2);
    b.box(bandMat, w - 0.1, hh, t, (minX + maxX) / 2, y, maxZ - WALL_INSET - t / 2);
    b.box(bandMat, t, hh, d - 0.1, minX + WALL_INSET + t / 2, y, (minZ + maxZ) / 2);
    b.box(bandMat, t, hh, d - 0.1, maxX - WALL_INSET - t / 2, y, (minZ + maxZ) / 2);
  }
  // ceiling beams
  for (let x = minX + 2; x < maxX - 1; x += 4) {
    b.box("darkSteel", 0.28, 0.26, d - 0.2, x, height - 0.2, (minZ + maxZ) / 2);
  }
}

// ---------------------------------------------------------------------------
// Generator Substation (power)
// ---------------------------------------------------------------------------

interface PowerAnim {
  rotors: THREE.Group[];
  rotorAngle: number;
  rpm: number;
  leverPivot: THREE.Group;
  leverT: number;
  statusLamp: THREE.MeshStandardMaterial;
  rotorGlow: THREE.MeshBasicMaterial;
  coilMats: THREE.MeshStandardMaterial[];
  sparks: THREE.InstancedMesh;
  sparkBase: THREE.Vector3[];
  arcBolt: THREE.Line;
  busGlow: THREE.MeshBasicMaterial;
  turbineLights: THREE.MeshBasicMaterial;
}

function buildPowerRoom(ctx: Ctx): { group: THREE.Group; anim: PowerAnim } {
  const group = new THREE.Group();
  group.name = "aaa-power";
  const b = new StaticBatch(ctx.palette);
  const bounds = ROOM_BOUNDS.power;
  dressRoom(ctx, b, bounds, "darkSteel", "hazard");
  const seg = ctx.seg;

  // --- Twin turbine generators, built on the two existing prop collision boxes.
  const rotors: THREE.Group[] = [];
  const coilMats: THREE.MeshStandardMaterial[] = [];
  const rotorGlow = own(ctx, additive(0xffa040, 0.0));
  PROP_BOXES.power.forEach((p) => {
    const cy = 1.05;
    // plinth + saddles
    b.box("concreteDark", 2.3, 0.22, 2.3, p.x, 0.11, p.z);
    b.box("hazard", 2.34, 0.04, 0.08, p.x, 0.23, p.z - 1.14);
    b.box("hazard", 2.34, 0.04, 0.08, p.x, 0.23, p.z + 1.14);
    for (const dx of [-0.75, 0.75]) b.box("darkSteel", 0.3, 0.5, 1.2, p.x + dx, 0.47, p.z);
    // stator housing: cylinder along X, open ends implied by end rings
    b.add(own(ctx, new THREE.CylinderGeometry(0.86, 0.86, 1.9, seg, 1, true)), "paintedGreen", trs(p.x, cy, p.z, 0, 0, Math.PI / 2));
    for (const dx of [-0.96, 0.96]) {
      b.add(own(ctx, new THREE.TorusGeometry(0.86, 0.07, 6, seg)), "steel", trs(p.x + dx, cy, p.z, 0, Math.PI / 2, 0));
    }
    // cooling fins on top of the housing
    for (let i = 0; i < 7; i++) b.box("steel", 0.05, 0.16, 1.2, p.x - 0.75 + i * 0.25, cy + 0.9, p.z);
    // terminal box + conduit up to busbars
    b.box("darkSteel", 0.5, 0.4, 0.5, p.x, cy + 1.05, p.z + 0.2);
    b.cyl("steel", 0.06, 0.06, bounds.height - cy - 1.4, p.x, (bounds.height + cy + 1.2) / 2 - 0.1, p.z + 0.2);
    // nameplate band
    b.box("hazard", 0.7, 0.12, 0.02, p.x, cy - 0.3, p.z + 0.87);
    // exhaust / bearing housing at the -X end
    b.add(own(ctx, new THREE.CylinderGeometry(0.4, 0.5, 0.4, seg)), "steel", trs(p.x - 1.15, cy, p.z, 0, 0, Math.PI / 2));

    // Rotor: spins around X. Shaft + copper windings + pole spokes.
    const rotor = new THREE.Group();
    rotor.position.set(p.x, cy, p.z);
    const coil = own(ctx, emissive(0xb86a3a, 0.05));
    coilMats.push(coil);
    const windings = ctx.detail === "low" ? 6 : 10;
    const rb2 = new StaticBatch(ctx.palette);
    rb2.add(SHARED.cyl, "steel", trs(0, 0, 0, 0, 0, Math.PI / 2, 0.16, 2.5, 0.16));
    for (let i = 0; i < windings; i++) {
      const a = (i / windings) * Math.PI * 2;
      rb2.add(SHARED.box, coil, trs(0, Math.cos(a) * 0.52, Math.sin(a) * 0.52, a, 0, 0, 1.5, 0.09, 0.18));
    }
    // end rings holding the windings (commutator look)
    for (const dx of [-0.72, 0.72]) {
      rb2.add(own(ctx, new THREE.TorusGeometry(0.56, 0.06, 6, seg)), "copper", trs(dx, 0, 0, 0, Math.PI / 2, 0));
    }
    // fan blades at the +X end so rotation reads clearly
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      rb2.add(SHARED.box, "rust", trs(1.05, Math.cos(a) * 0.36, Math.sin(a) * 0.36, a + 0.5, 0, 0, 0.04, 0.62, 0.16));
    }
    rb2.flush(rotor);
    // glow sleeve inside the stator, brightens with RPM
    const sleeve = mesh(own(ctx, new THREE.CylinderGeometry(0.66, 0.66, 1.7, seg, 1, true)), rotorGlow);
    sleeve.rotation.z = Math.PI / 2;
    rotor.add(sleeve);
    group.add(rotor);
    rotors.push(rotor);
  });

  // --- Overhead busbars: three copper bars running along X near the ceiling, on insulator drops.
  const busY = bounds.height - 0.7;
  for (let k = 0; k < 3; k++) {
    const z = -0.35 + k * 0.35;
    b.box("copper", 13.2, 0.07, 0.14, 23.1, busY, z);
  }
  for (const x of [17.5, 20.5, 23.5, 26.5, 29.2]) {
    b.box("darkSteel", 0.12, 0.5, 1.3, x, bounds.height - 0.3, 0);
    for (let k = 0; k < 3; k++) {
      const z = -0.35 + k * 0.35;
      // ceramic insulator stack: three discs
      for (let dsk = 0; dsk < 3; dsk++) {
        b.add(own(ctx, new THREE.CylinderGeometry(0.13 - dsk * 0.015, 0.15 - dsk * 0.015, 0.07, 10)), "ceramic", trs(x, bounds.height - 0.58 - dsk * 0.08, z));
      }
    }
  }
  // glow strips under busbars (energised when power is on)
  const busGlow = own(ctx, additive(0xffc070, 0.0));
  const busStrip = mesh(own(ctx, new THREE.BoxGeometry(13.0, 0.02, 0.95)), busGlow, 23.1, busY - 0.07, 0);
  group.add(busStrip);

  // Floor-standing high-voltage insulator stacks along the south wall.
  for (const x of [18.5, 20.5, 22.5]) {
    b.cyl("darkSteel", 0.28, 0.32, 0.2, x, 0.1, -7.45);
    for (let dsk = 0; dsk < 6; dsk++) {
      const r = dsk % 2 === 0 ? 0.22 : 0.16;
      b.add(own(ctx, new THREE.CylinderGeometry(r, r, 0.2, 10)), "ceramic", trs(x, 0.3 + dsk * 0.21, -7.45));
    }
    b.cyl("steel", 0.06, 0.06, 0.3, x, 1.65, -7.45);
  }
  // cable trays along the south wall base
  b.box("darkSteel", 13.4, 0.1, 0.5, 23, 0.05, -7.0);

  // --- Breaker cabinet: POWER SWITCH hero prop at (28.2, 6.2), against the north wall.
  const sx = STATION.powerSwitch.x;
  const cabZ = bounds.maxZ - 0.45; // cabinet body sits behind the station point
  b.box("paintedGreen", 1.7, 2.5, 0.7, sx, 1.25, cabZ);
  b.box("darkSteel", 1.8, 0.12, 0.8, sx, 2.56, cabZ);
  b.box("hazard", 1.7, 0.14, 0.02, sx, 0.25, cabZ - 0.36);
  // panel face frame
  b.box("steel", 1.4, 1.2, 0.04, sx, 1.75, cabZ - 0.36);
  b.box("rubber", 1.25, 1.05, 0.02, sx, 1.75, cabZ - 0.385);
  // analog dials
  for (const dx of [-0.4, 0, 0.4]) {
    b.add(own(ctx, new THREE.CylinderGeometry(0.13, 0.13, 0.04, 14)), "paper", trs(sx + dx, 2.0, cabZ - 0.4, Math.PI / 2, 0, 0));
    b.add(own(ctx, new THREE.TorusGeometry(0.13, 0.015, 5, 14)), "brass", trs(sx + dx, 2.0, cabZ - 0.42));
  }
  // conduit from cabinet up into busbars
  b.cyl("steel", 0.08, 0.08, bounds.height - 2.6, sx - 0.6, (bounds.height + 2.6) / 2, cabZ);
  b.cyl("steel", 0.08, 0.08, bounds.height - 2.6, sx + 0.6, (bounds.height + 2.6) / 2, cabZ);
  // warning sign plate above
  b.box("hazard", 1.2, 0.4, 0.03, sx, 3.1, bounds.maxZ - WALL_INSET - 0.02);

  // Lever: pivot at the panel, physically flips when power turns on.
  const leverPivot = new THREE.Group();
  leverPivot.position.set(sx, 1.45, cabZ - 0.4);
  const leverArm = mesh(own(ctx, new THREE.BoxGeometry(0.09, 0.62, 0.09)), ctx.palette.steel, 0, 0.31, 0);
  const leverGrip = mesh(own(ctx, new THREE.SphereGeometry(0.11, 10, 8)), own(ctx, emissive(0xc02020, 0.25)), 0, 0.64, 0);
  const leverBase = mesh(own(ctx, new THREE.CylinderGeometry(0.12, 0.12, 0.12, 10)), ctx.palette.darkSteel);
  leverBase.rotation.x = Math.PI / 2;
  leverPivot.add(leverArm, leverGrip, leverBase);
  leverPivot.rotation.x = 0.85; // down = OFF
  group.add(leverPivot);

  // Status lamp (red off, green on)
  const statusLamp = own(ctx, emissive(0xff3020, 1.2));
  group.add(mesh(own(ctx, new THREE.SphereGeometry(0.08, 10, 8)), statusLamp, sx + 0.62, 1.45, cabZ - 0.4));

  // Turbine indicator lamps on the housings
  const turbineLights = own(ctx, basic(0x552211));
  for (const p of PROP_BOXES.power) {
    group.add(mesh(own(ctx, new THREE.BoxGeometry(0.18, 0.08, 0.04)), turbineLights, p.x, 1.75, p.z + 0.86));
  }

  // Sparks: instanced additive quads around the breaker contacts.
  const sparkCount = ctx.detail === "low" ? 8 : 16;
  const sparkMat = own(ctx, additive(0xbfe8ff, 0.95));
  const sparks = new THREE.InstancedMesh(own(ctx, new THREE.PlaneGeometry(0.07, 0.07)), sparkMat, sparkCount);
  sparks.frustumCulled = false;
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const sparkBase: THREE.Vector3[] = [];
  for (let i = 0; i < sparkCount; i++) {
    sparkBase.push(new THREE.Vector3(sx - 0.55 + hash01(i) * 1.1, 1.55 + hash01(i + 50) * 0.7, cabZ - 0.45 - hash01(i + 90) * 0.15));
  }
  group.add(sparks);

  // Arc bolt: jagged line across the breaker contacts, re-jittered a few times a second.
  const boltPts = 9;
  const boltGeo = own(ctx, new THREE.BufferGeometry());
  boltGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(boltPts * 3), 3));
  const arcBolt = new THREE.Line(boltGeo, own(ctx, new THREE.LineBasicMaterial({ color: 0xcfefff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, toneMapped: false })));
  arcBolt.frustumCulled = false;
  group.add(arcBolt);

  // --- Catwalk: raised maintenance deck along the south-east corner with railings (visual only, hugs the wall).
  const cwY = 2.6;
  b.box("steel", 6.0, 0.08, 1.1, 26.2, cwY, -7.35);
  b.box("hazard", 6.0, 0.05, 0.06, 26.2, cwY + 0.06, -6.82);
  // support brackets
  for (const x of [23.6, 26.2, 28.8]) b.box("darkSteel", 0.1, cwY, 0.9, x, cwY / 2, -7.45);
  // ladder at west end of the catwalk
  for (const dx of [-0.25, 0.25]) b.box("steel", 0.05, cwY, 0.05, 23.2 + dx, cwY / 2, -6.9);
  for (let y = 0.3; y < cwY; y += 0.35) b.box("steel", 0.5, 0.04, 0.04, 23.2, y, -6.9);
  // railing posts + rails (instanced posts)
  const postXs: number[] = [];
  for (let x = 23.3; x <= 29.3; x += 1.0) postXs.push(x);
  const posts = new THREE.InstancedMesh(own(ctx, new THREE.BoxGeometry(0.05, 1.0, 0.05)), ctx.palette.steel, postXs.length);
  postXs.forEach((x, i) => posts.setMatrixAt(i, trs(x, cwY + 0.54, -6.85)));
  posts.instanceMatrix.needsUpdate = true;
  group.add(posts);
  for (const y of [cwY + 0.55, cwY + 1.02]) b.box("steel", 6.0, 0.04, 0.04, 26.2, y, -6.85);

  b.flush(group);
  return {
    group,
    anim: {
      rotors, rotorAngle: 0, rpm: 0.35, leverPivot, leverT: 0, statusLamp, rotorGlow, coilMats,
      sparks, sparkBase, arcBolt, busGlow, turbineLights,
    },
  };
}

// ---------------------------------------------------------------------------
// Military Lab (lab)
// ---------------------------------------------------------------------------

interface LabAnim {
  led: LedTexture;
  podGlow: THREE.MeshBasicMaterial;
  podLiquid: THREE.MeshBasicMaterial;
  silhouettes: THREE.Group[];
  lampHeads: THREE.Group[];
  lampGlow: THREE.MeshBasicMaterial;
  monitor: THREE.MeshBasicMaterial;
}

function buildLabRoom(ctx: Ctx): { group: THREE.Group; anim: LabAnim } {
  const group = new THREE.Group();
  group.name = "aaa-lab";
  const b = new StaticBatch(ctx.palette);
  const bounds = ROOM_BOUNDS.lab;
  dressRoom(ctx, b, bounds, "steel", "darkSteel");
  const seg = ctx.seg;

  // --- Server rack banks along the north wall, east half (clear of the barricade at x=22 and the eye glyph at 30.2,30.2).
  const led = makeServerLedTexture();
  own(ctx, led.texture);
  const ledMat = own(ctx, new THREE.MeshBasicMaterial({ map: led.texture, toneMapped: false }));
  const rackXs = [24.2, 25.3, 26.4, 27.5];
  const rackZ = bounds.maxZ - 0.55;
  for (const x of rackXs) {
    b.box("darkSteel", 1.0, 2.7, 0.9, x, 1.35, rackZ);
    b.box("steel", 1.04, 0.08, 0.94, x, 2.74, rackZ);
  }
  // LED faces: one instanced plane across the rack fronts
  const faces = new THREE.InstancedMesh(own(ctx, new THREE.PlaneGeometry(0.86, 2.45)), ledMat, rackXs.length);
  rackXs.forEach((x, i) => faces.setMatrixAt(i, trs(x, 1.35, rackZ - 0.455, 0, Math.PI, 0)));
  faces.instanceMatrix.needsUpdate = true;
  group.add(faces);
  // cable bundles dropping from ceiling trays into racks
  b.box("darkSteel", 5.0, 0.08, 0.4, 25.85, bounds.height - 0.55, rackZ);
  for (const x of rackXs) b.cyl("rubber", 0.05, 0.05, bounds.height - 3.3, x + 0.3, (bounds.height - 0.55 + 2.75) / 2, rackZ);

  // Second rack bank on the west wall, north of the west door (door gap z 22..28).
  const rackZs = [29.0, 30.1];
  for (const z of rackZs) b.box("darkSteel", 0.9, 2.7, 1.0, bounds.minX + 0.55, 1.35, z);
  const faces2 = new THREE.InstancedMesh(own(ctx, new THREE.PlaneGeometry(0.86, 2.45)), ledMat, rackZs.length);
  rackZs.forEach((z, i) => faces2.setMatrixAt(i, trs(bounds.minX + 1.005, 1.35, z, 0, Math.PI / 2, 0)));
  faces2.instanceMatrix.needsUpdate = true;
  group.add(faces2);

  // --- Bio-containment specimen pods dressing the two prop collision boxes.
  const podGlow = own(ctx, additive(0x7fffe6, 0.22));
  const podLiquid = own(ctx, new THREE.MeshBasicMaterial({ color: 0x2fb8a8, transparent: true, opacity: 0.28, depthWrite: false, toneMapped: false }));
  const silMat = own(ctx, new THREE.MeshBasicMaterial({ color: 0x0a2a2c, transparent: true, opacity: 0.82 }));
  const silhouettes: THREE.Group[] = [];
  const glassGeo = own(ctx, new THREE.CylinderGeometry(0.72, 0.72, 2.3, seg, 1, true));
  const liquidGeo = own(ctx, new THREE.CylinderGeometry(0.66, 0.66, 2.1, seg));
  PROP_BOXES.lab.forEach((p, idx) => {
    b.add(own(ctx, new THREE.CylinderGeometry(0.86, 0.92, 0.35, seg)), "stainless", trs(p.x, 0.175, p.z));
    b.add(own(ctx, new THREE.CylinderGeometry(0.9, 0.84, 0.32, seg)), "stainless", trs(p.x, 2.66, p.z));
    b.add(own(ctx, new THREE.CylinderGeometry(0.3, 0.36, 0.25, 10)), "darkSteel", trs(p.x, 2.93, p.z));
    // vertical frame ribs
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      b.box("steel", 0.06, 2.3, 0.06, p.x + Math.cos(a) * 0.76, 1.5, p.z + Math.sin(a) * 0.76);
    }
    // hose to floor drain
    b.add(own(ctx, new THREE.TorusGeometry(0.3, 0.05, 5, 10, Math.PI)), "rubber", trs(p.x + 0.9, 0.1, p.z, Math.PI / 2, 0, 0));
    group.add(mesh(glassGeo, ctx.palette.glass, p.x, 1.5, p.z));
    group.add(mesh(liquidGeo, podLiquid, p.x, 1.42, p.z));
    const glowRing = mesh(own(ctx, new THREE.TorusGeometry(0.7, 0.04, 5, seg)), podGlow, p.x, 0.38, p.z);
    glowRing.rotation.x = Math.PI / 2;
    group.add(glowRing);

    // Pale-teal silhouette of a suspended specimen: head, torso, dangling arms.
    const sil = new THREE.Group();
    sil.position.set(p.x, 1.55, p.z);
    sil.add(mesh(own(ctx, new THREE.SphereGeometry(0.2, 10, 8)), silMat, 0, 0.62, 0));
    const torso = mesh(own(ctx, new THREE.CapsuleGeometry(0.24, 0.55, 3, 8)), silMat, 0, 0.05, 0);
    sil.add(torso);
    const armL = mesh(own(ctx, new THREE.CapsuleGeometry(0.06, 0.55, 2, 6)), silMat, -0.32, -0.05, 0.02);
    armL.rotation.z = 0.18;
    const armR = mesh(own(ctx, new THREE.CapsuleGeometry(0.06, 0.55, 2, 6)), silMat, 0.32, -0.1, -0.02);
    armR.rotation.z = -0.3;
    sil.add(armL, armR);
    const legL = mesh(own(ctx, new THREE.CapsuleGeometry(0.08, 0.6, 2, 6)), silMat, -0.12, -0.75, 0);
    const legR = mesh(own(ctx, new THREE.CapsuleGeometry(0.08, 0.6, 2, 6)), silMat, 0.12, -0.78, 0.03);
    legR.rotation.x = 0.15;
    sil.add(legL, legR);
    if (idx === 1) sil.rotation.y = Math.PI * 0.6;
    group.add(sil);
    silhouettes.push(sil);
  });

  // --- Stainless examination / autopsy table between the pods.
  const tx = 22.2, tz = 25.5;
  b.box("stainless", 2.2, 0.08, 0.85, tx, 0.92, tz);
  b.box("stainless", 2.1, 0.04, 0.06, tx, 0.98, tz - 0.4);
  b.box("stainless", 2.1, 0.04, 0.06, tx, 0.98, tz + 0.4);
  b.box("darkSteel", 0.5, 0.86, 0.5, tx, 0.45, tz);
  b.box("steel", 1.2, 0.06, 0.7, tx, 0.05, tz);
  // drain channel line
  b.box("darkSteel", 1.8, 0.01, 0.04, tx, 0.965, tz);
  // instrument tray on a stand
  b.cyl("stainless", 0.03, 0.03, 0.9, tx + 1.45, 0.45, tz + 0.2);
  b.box("stainless", 0.55, 0.03, 0.35, tx + 1.45, 0.92, tz + 0.2);
  for (let i = 0; i < 3; i++) b.box("steel", 0.16, 0.015, 0.025, tx + 1.32 + i * 0.12, 0.945, tz + 0.2, 0.3 * i);

  // --- Overhead articulated surgical lamp arms.
  const lampGlow = own(ctx, basic(0x6a7a80));
  const lampHeads: THREE.Group[] = [];
  const lampMounts = [{ x: tx - 0.6, z: tz - 0.2, yaw: 0.4 }, { x: tx + 0.7, z: tz + 0.3, yaw: -2.2 }];
  lampMounts.forEach((m) => {
    const top = bounds.height - 0.05;
    b.cyl("steel", 0.12, 0.12, 0.5, m.x, top - 0.25, m.z);
    const arm = new THREE.Group();
    arm.position.set(m.x, top - 0.5, m.z);
    arm.rotation.y = m.yaw;
    const seg1 = mesh(own(ctx, new THREE.BoxGeometry(0.9, 0.07, 0.07)), ctx.palette.stainless, 0.45, -0.1, 0);
    seg1.rotation.z = -0.2;
    const joint = mesh(own(ctx, new THREE.SphereGeometry(0.08, 8, 6)), ctx.palette.darkSteel, 0.9, -0.2, 0);
    const seg2 = mesh(own(ctx, new THREE.BoxGeometry(0.07, 0.6, 0.07)), ctx.palette.stainless, 0.95, -0.5, 0);
    const head = new THREE.Group();
    head.position.set(0.95, -0.82, 0);
    const dome = mesh(own(ctx, new THREE.CylinderGeometry(0.2, 0.42, 0.18, seg)), ctx.palette.stainless);
    const lens = mesh(own(ctx, new THREE.CircleGeometry(0.36, seg)), lampGlow, 0, -0.095, 0);
    lens.rotation.x = Math.PI / 2;
    head.add(dome, lens);
    head.rotation.x = 0.35;
    arm.add(seg1, joint, seg2, head);
    group.add(arm);
    lampHeads.push(head);
  });

  // --- Cracked glass divider wall: splits the lab visually along x≈24.3 between z 20.5 and 23.6 (walkable gap on both ends).
  const gx = 24.3;
  const crackTex = own(ctx, makeCrackTexture());
  const crackMat = own(ctx, new THREE.MeshBasicMaterial({ map: crackTex, transparent: true, depthWrite: false, opacity: 0.8, toneMapped: false }));
  for (const zc of [21.2, 22.9]) {
    b.box("steel", 0.08, 3.0, 0.08, gx, 1.5, zc - 0.8);
    b.box("steel", 0.08, 3.0, 0.08, gx, 1.5, zc + 0.8);
    b.box("steel", 0.1, 0.08, 1.68, gx, 2.98, zc);
    b.box("darkSteel", 0.12, 0.1, 1.68, gx, 0.05, zc);
    const pane = mesh(own(ctx, new THREE.PlaneGeometry(1.55, 2.85)), ctx.palette.glassCracked, gx, 1.52, zc);
    pane.rotation.y = Math.PI / 2;
    group.add(pane);
    const cracks = mesh(own(ctx, new THREE.PlaneGeometry(1.55, 2.85)), crackMat, gx + 0.005, 1.52, zc);
    cracks.rotation.y = Math.PI / 2;
    group.add(cracks);
  }

  // --- Clipboard / monitor console against the south wall near the lab slate.
  const cx = 16.4, cz = bounds.minZ + 0.5;
  b.box("paintedGreen", 2.2, 0.9, 0.8, cx, 0.45, cz);
  b.box("stainless", 2.3, 0.05, 0.9, cx, 0.92, cz);
  b.box("darkSteel", 0.9, 0.6, 0.08, cx + 0.4, 1.3, cz - 0.2, 0, -0.15);
  b.box("steel", 0.08, 0.35, 0.08, cx + 0.4, 1.05, cz - 0.1);
  const monitor = own(ctx, basic(0x1d4a5a));
  const screen = mesh(own(ctx, new THREE.PlaneGeometry(0.8, 0.5)), monitor, cx + 0.4, 1.3, cz - 0.155);
  screen.rotation.y = -0.15;
  group.add(screen);
  // clipboard lying on the desk + scattered charts
  const clip = mesh(own(ctx, new THREE.BoxGeometry(0.32, 0.015, 0.44)), ctx.palette.paper, cx - 0.6, 0.955, cz + 0.05);
  clip.rotation.y = 0.3;
  group.add(clip);
  b.box("darkSteel", 0.1, 0.03, 0.06, cx - 0.62, 0.975, cz - 0.15, 0.3);
  // wall-mounted chart board above the console
  b.box("paper", 1.2, 0.8, 0.02, cx, 2.0, bounds.minZ + WALL_INSET + 0.02);

  b.flush(group);
  return { group, anim: { led, podGlow, podLiquid, silhouettes, lampHeads, lampGlow, monitor } };
}

// ---------------------------------------------------------------------------
// Research Archives (archives)
// ---------------------------------------------------------------------------

interface ArchivesAnim {
  terminal: TerminalTexture;
  screenMat: THREE.MeshBasicMaterial;
  holo: THREE.Mesh;
  holoMat: THREE.MeshBasicMaterial;
  lastKey: string;
  blinkT: number;
}

function buildArchivesRoom(ctx: Ctx): { group: THREE.Group; anim: ArchivesAnim } {
  const group = new THREE.Group();
  group.name = "aaa-archives";
  const b = new StaticBatch(ctx.palette);
  const bounds = ROOM_BOUNDS.archives;
  dressRoom(ctx, b, bounds, "concrete", "darkSteel");

  // --- Concrete support columns dressing the two prop collision boxes.
  for (const p of PROP_BOXES.archives) {
    b.box("concrete", 2.0, 0.18, 2.0, p.x, 0.09, p.z);
    b.box("concrete", 1.5, bounds.height - 0.3, 1.5, p.x, bounds.height / 2, p.z);
    b.box("concrete", 2.0, 0.2, 2.0, p.x, bounds.height - 0.15, p.z);
    // steel corner guards
    for (const [dx, dz] of [[-0.75, -0.75], [0.75, -0.75], [-0.75, 0.75], [0.75, 0.75]] as const) {
      b.box("steel", 0.08, 1.2, 0.08, p.x + dx, 0.7, p.z + dz);
    }
  }

  // --- Rolling archive shelving rows. Each row: rails, end panels, shelves, instanced binders + data cartridges.
  interface Row { x: number; z0: number; z1: number }
  const rows: Row[] = [
    { x: -10.9, z0: 19.6, z1: 23.0 }, // west wall, south of the pulse perk
    { x: -5.6, z0: 28.2, z1: 32.6 },
    { x: -3.2, z0: 28.2, z1: 32.6 },
    { x: 1.9, z0: 18.6, z1: 21.2 },
  ];
  const binderPos: THREE.Matrix4[] = [];
  const binderCol: THREE.Color[] = [];
  const cartPos: THREE.Matrix4[] = [];
  const palette = [0x8a6242, 0x54687e, 0x7e4e4a, 0x66724f, 0x4a5a68, 0xa08a5a, 0x6e5a7a, 0x8a8070];
  const tmpColor = new THREE.Color();
  rows.forEach((row, ri) => {
    const len = row.z1 - row.z0;
    const zc = (row.z0 + row.z1) / 2;
    // floor rails
    b.box("steel", 1.3, 0.04, len + 0.3, row.x, 0.02, zc);
    // end panels with the rolling wheel handle
    for (const ze of [row.z0, row.z1]) {
      b.box("paintedGreen", 1.1, 2.6, 0.06, row.x, 1.32, ze);
      b.add(own(ctx, new THREE.TorusGeometry(0.2, 0.025, 5, 12)), "brass", trs(row.x, 1.3, ze + (ze === row.z0 ? -0.05 : 0.05)));
    }
    // uprights + shelves
    // open frames: corner posts only, so the filled shelves stay visible from the aisles
    for (const dx of [-0.5, 0.5]) for (const ze of [row.z0 + 0.06, row.z1 - 0.06]) b.box("steel", 0.05, 2.6, 0.05, row.x + dx, 1.32, ze);
    // centre divider between the two shelf faces
    b.box("darkSteel", 0.04, 2.35, len - 0.1, row.x, 1.3, zc);
    const shelfYs = [0.25, 0.85, 1.45, 2.05];
    shelfYs.forEach((y, si) => {
      b.box("steel", 1.05, 0.04, len, row.x, y, zc);
      // binders on both faces of the shelf (rows are double sided)
      for (const side of [-1, 1]) {
        let z = row.z0 + 0.12;
        let k = 0;
        while (z < row.z1 - 0.15) {
          const seed = ri * 97 + si * 31 + k * 7 + (side > 0 ? 3 : 0);
          const wdt = 0.07 + hash01(seed) * 0.06;
          if (hash01(seed + 0.5) > 0.12) { // occasional gap
            const hgt = 0.42 + hash01(seed + 1.7) * 0.1;
          const lean = hash01(seed + 2.3) > 0.93 ? -side * 0.18 : 0;
            binderPos.push(trs(row.x + side * 0.28, y + 0.02 + hgt / 2, z + wdt / 2, 0, 0, lean, 0.46, hgt, wdt));
            binderCol.push(tmpColor.setHex(palette[Math.floor(hash01(seed + 4.1) * palette.length)] ?? 0x8a6242).clone());
          }
          z += wdt + 0.012;
          k++;
        }
      }
      // data cartridges stacked flat on the top shelf ends
      if (si === 3) {
        for (let c = 0; c < 3; c++) {
          cartPos.push(trs(row.x + (c % 2 ? 0.22 : -0.22), y + 0.07 + c * 0.0, row.z0 + 0.3 + c * 0.02, 0, 0.1 * c, 0, 0.36, 0.08, 0.26));
        }
      }
    });
    b.box("steel", 1.1, 0.05, len, row.x, 2.62, zc);
  });
  const binders = new THREE.InstancedMesh(own(ctx, new THREE.BoxGeometry(1, 1, 1)), own(ctx, new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 })), binderPos.length);
  binderPos.forEach((m, i) => { binders.setMatrixAt(i, m); binders.setColorAt(i, binderCol[i] ?? tmpColor); });
  binders.instanceMatrix.needsUpdate = true;
  if (binders.instanceColor) binders.instanceColor.needsUpdate = true;
  group.add(binders);
  const carts = new THREE.InstancedMesh(own(ctx, new THREE.BoxGeometry(1, 1, 1)), ctx.palette.darkSteel, cartPos.length);
  cartPos.forEach((m, i) => carts.setMatrixAt(i, m));
  carts.instanceMatrix.needsUpdate = true;
  group.add(carts);

  // --- ARCHIVE TERMINAL desk at (0.2, 32.2), facing south into the room.
  const t = STATION.terminal;
  const deskZ = bounds.maxZ - 0.55;
  b.box("paintedGreen", 2.0, 0.78, 0.85, t.x, 0.39, deskZ);
  b.box("steel", 2.1, 0.05, 0.95, t.x, 0.8, deskZ);
  // CRT body
  b.box("paper", 0.9, 0.72, 0.7, t.x, 1.2, deskZ + 0.05);
  b.box("darkSteel", 0.8, 0.62, 0.03, t.x, 1.22, deskZ - 0.31);
  // keyboard
  b.box("rubber", 0.8, 0.04, 0.28, t.x, 0.85, deskZ - 0.25);
  const terminal = makeTerminalTexture();
  own(ctx, terminal.texture);
  const screenMat = own(ctx, new THREE.MeshBasicMaterial({ map: terminal.texture, toneMapped: false }));
  const screen = mesh(own(ctx, new THREE.PlaneGeometry(0.74, 0.56)), screenMat, t.x, 1.22, deskZ - 0.33);
  screen.rotation.y = Math.PI;
  group.add(screen);
  // holographic projector puck in front of the CRT + floating holo panel
  b.cyl("darkSteel", 0.16, 0.2, 0.06, t.x + 0.75, 0.86, deskZ - 0.1);
  const holoMat = own(ctx, new THREE.MeshBasicMaterial({ map: terminal.texture, transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }));
  const holo = mesh(own(ctx, new THREE.PlaneGeometry(1.3, 0.82)), holoMat, t.x + 0.75, 1.75, deskZ - 0.1);
  holo.rotation.y = Math.PI;
  group.add(holo);

  // --- Scattered paper / tablet props (instanced, flat on the floor) — clutter, hidden on low detail.
  const paperCount = ctx.detail === "low" ? 10 : 26;
  const papers = new THREE.InstancedMesh(own(ctx, new THREE.PlaneGeometry(0.3, 0.4)), ctx.palette.paper, paperCount);
  const spots = [[-6.5, 24.5], [-2.0, 27.0], [-8.0, 30.0], [-1.5, 23.5], [-9.5, 25.0], [-4.5, 19.0], [2.5, 27.0], [-6.0, 20.0]];
  for (let i = 0; i < paperCount; i++) {
    const s = spots[i % spots.length] ?? [0, 0];
    const x = (s[0] ?? 0) + (hash01(i * 1.3) - 0.5) * 2.2;
    const z = (s[1] ?? 0) + (hash01(i * 2.9) - 0.5) * 2.2;
    papers.setMatrixAt(i, trs(x, 0.012 + i * 0.0004, z, -Math.PI / 2, 0, hash01(i * 4.7) * Math.PI * 2));
  }
  papers.instanceMatrix.needsUpdate = true;
  group.add(papers);
  ctx.clutter.push(papers);
  // a toppled filing cabinet by the east shelving row
  b.box("paintedGreen", 0.6, 0.5, 1.3, 3.2, 0.25, 30.4, 0, 0, 0);
  b.box("steel", 0.62, 0.02, 0.4, 3.2, 0.51, 30.0);

  b.flush(group);
  return { group, anim: { terminal, screenMat, holo, holoMat, lastKey: "", blinkT: 0 } };
}

// ---------------------------------------------------------------------------
// Experimentation Chamber (secret / "chamber")
// ---------------------------------------------------------------------------

interface ChamberAnim {
  rings: THREE.Group[];
  ringAngles: number[];
  ringSpeed: number;
  ringMats: THREE.MeshStandardMaterial[];
  obelisk: THREE.Group;
  obeliskMat: THREE.MeshStandardMaterial;
  coreGlow: THREE.MeshBasicMaterial;
  rune: THREE.Mesh;
  runeMat: THREE.MeshBasicMaterial;
  runeSpin: THREE.Group;
  glyphs: { id: GlyphId; tex: GlyphTexture; mat: THREE.MeshStandardMaterial; halo: THREE.MeshBasicMaterial; lit: boolean; plinthGlow: number }[];
  forgeMat: THREE.MeshStandardMaterial;
  forgeRing: THREE.Group;
  reliquary: THREE.Group;
  reliquaryLid: THREE.Group;
  reliquaryGlow: THREE.MeshBasicMaterial;
  solved: number;
}

function buildChamberRoom(ctx: Ctx): { group: THREE.Group; anim: ChamberAnim } {
  const group = new THREE.Group();
  group.name = "aaa-chamber";
  const b = new StaticBatch(ctx.palette);
  const bounds = ROOM_BOUNDS.secret;
  dressRoom(ctx, b, bounds, "stone", "brass");
  const seg = Math.max(16, ctx.seg * 2);
  const cx = -20.5, cz = 27.0; // ring centre, just west of the Resonator Cradle (-22, 27)

  // --- Recessed floor rune circle (flat decal, additive).
  const runeTex = own(ctx, makeRuneTexture());
  const runeMat = own(ctx, new THREE.MeshBasicMaterial({ map: runeTex, color: 0x6a4cff, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  const runeSpin = new THREE.Group();
  runeSpin.position.set(cx, 0.015, cz);
  const rune = mesh(own(ctx, new THREE.PlaneGeometry(9.2, 9.2)), runeMat);
  rune.rotation.x = -Math.PI / 2;
  runeSpin.add(rune);
  group.add(runeSpin);
  // recessed ring lip
  const lip = new StaticBatch(ctx.palette);
  lip.add(own(ctx, new THREE.TorusGeometry(4.7, 0.08, 5, seg)), "brass", trs(cx, 0.085, cz, Math.PI / 2, 0, 0));
  lip.flush(group);

  // --- Monumental Umbra Containment Ring: three gyroscopic torus rings on a stone dais.
  const ringY = 2.2;
  // Sized to clear the 4.4 m chamber ceiling: tilted rings span roughly 0.1 m to 4.3 m.
  const radii = [2.75, 2.35, 1.95];
  const ringColors = [0x8a6cff, 0x6fd8ff, 0xc8a0ff];
  const rings: THREE.Group[] = [];
  const ringMats: THREE.MeshStandardMaterial[] = [];
  radii.forEach((r: number, i: number) => {
    const pivot = new THREE.Group();
    const mat = own(ctx, emissive(0x2a2040, 0.2));
    mat.emissive.setHex(ringColors[i] ?? 0x8a6cff);
    mat.metalness = 0.8;
    mat.roughness = 0.3;
    ringMats.push(mat);
    const torus = mesh(own(ctx, new THREE.TorusGeometry(r, 0.11, 6, seg)), mat);
    pivot.add(torus);
    // rune nodes spaced around each ring
    const nodes = ctx.detail === "low" ? 6 : 10;
    const nodeGeo = own(ctx, new THREE.OctahedronGeometry(0.16, 0));
    for (let n = 0; n < nodes; n++) {
      const a = (n / nodes) * Math.PI * 2;
      const node = mesh(nodeGeo, mat, Math.cos(a) * r, Math.sin(a) * r, 0);
      node.rotation.z = a;
      pivot.add(node);
    }
    // Fixed gyroscopic tilt lives on the parent; the child ring spins about its local Z (in-plane).
    const tilt = new THREE.Group();
    tilt.position.set(cx, ringY, cz);
    tilt.rotation.set(i === 0 ? Math.PI / 2 - 0.12 : i === 1 ? 1.0 : -1.0, i * 0.9, 0);
    tilt.add(pivot);
    group.add(tilt);
    rings.push(pivot);
  });
  // ring support pylons (low stone feet at the north/south edges of the dais, outside the walk lane to the cradle)
  for (const dz of [-3.9, 3.9]) {
    b.add(own(ctx, new THREE.CylinderGeometry(0.35, 0.5, 0.9, 8)), "stone", trs(cx, 0.45, cz + dz));
    b.add(own(ctx, new THREE.OctahedronGeometry(0.22, 0)), "brass", trs(cx, 1.05, cz + dz));
  }

  // --- Floating core obelisk above the ring centre.
  const obelisk = new THREE.Group();
  obelisk.position.set(cx, ringY, cz);
  const obeliskMat = own(ctx, emissive(0x1a1030, 0.3));
  obeliskMat.emissive.setHex(0x9a6cff);
  const ob = mesh(own(ctx, new THREE.CylinderGeometry(0.12, 0.42, 1.7, 4)), obeliskMat);
  ob.rotation.y = Math.PI / 4;
  const obTop = mesh(own(ctx, new THREE.CylinderGeometry(0.0, 0.12, 0.35, 4)), obeliskMat, 0, 1.02, 0);
  obTop.rotation.y = Math.PI / 4;
  const obBot = mesh(own(ctx, new THREE.CylinderGeometry(0.42, 0.0, 0.45, 4)), obeliskMat, 0, -1.07, 0);
  obBot.rotation.y = Math.PI / 4;
  const coreGlow = own(ctx, additive(0xb28cff, 0.35));
  const core = mesh(own(ctx, new THREE.OctahedronGeometry(0.26, 0)), coreGlow);
  const halo = mesh(own(ctx, new THREE.TorusGeometry(0.55, 0.025, 5, seg)), coreGlow);
  halo.rotation.x = Math.PI / 2;
  obelisk.add(ob, obTop, obBot, core, halo);
  group.add(obelisk);

  // --- Three carved glyph plinths around the ring.
  const glyphs: ChamberAnim["glyphs"] = [];
  const plinthSpots: { id: GlyphId; x: number; z: number }[] = [
    { id: "spiral", x: -25.6, z: 23.2 },
    { id: "eye", x: -25.6, z: 30.8 },
    { id: "triangle", x: -15.6, z: 31.4 },
  ];
  const discGeo = own(ctx, new THREE.CircleGeometry(0.42, seg));
  plinthSpots.forEach((s) => {
    const faceYaw = Math.atan2(cx - s.x, cz - s.z); // face the ring
    b.add(own(ctx, new THREE.CylinderGeometry(0.55, 0.65, 0.18, 8)), "stone", trs(s.x, 0.09, s.z));
    b.add(SHARED.box, "stone", trs(s.x, 0.7, s.z, 0, faceYaw, 0, 0.8, 1.05, 0.55));
    b.add(SHARED.box, "brass", trs(s.x, 1.25, s.z, 0, faceYaw, 0, 0.95, 0.08, 0.68));
    b.add(SHARED.box, "stone", trs(s.x, 1.34, s.z, 0, faceYaw, -0.0, 0.9, 0.12, 0.62));
    const tex = makeGlyphTexture(s.id);
    own(ctx, tex.texture);
    const mat = own(ctx, new THREE.MeshStandardMaterial({ map: tex.texture, emissiveMap: tex.texture, emissive: 0xffffff, emissiveIntensity: 0.15, roughness: 0.7 }));
    const nx = Math.sin(faceYaw), nz = Math.cos(faceYaw);
    const disc = mesh(discGeo, mat, s.x + nx * 0.285, 0.78, s.z + nz * 0.285);
    disc.rotation.y = faceYaw;
    group.add(disc);
    const haloMat = own(ctx, additive(0x7fffe6, 0.0));
    const gh = mesh(own(ctx, new THREE.RingGeometry(0.44, 0.56, seg)), haloMat, s.x + nx * 0.29, 0.78, s.z + nz * 0.29);
    gh.rotation.y = faceYaw;
    group.add(gh);
    glyphs.push({ id: s.id, tex, mat, halo: haloMat, lit: false, plinthGlow: 0 });
  });

  // --- Ornate Umbra Forge upgrade pedestal (north-west corner).
  const fx = -26.2, fz = 21.3;
  b.add(own(ctx, new THREE.CylinderGeometry(0.9, 1.05, 0.25, 8)), "stone", trs(fx, 0.125, fz));
  b.add(own(ctx, new THREE.CylinderGeometry(0.55, 0.7, 0.9, 8)), "darkSteel", trs(fx, 0.7, fz));
  b.add(own(ctx, new THREE.TorusGeometry(0.62, 0.05, 5, seg)), "brass", trs(fx, 1.15, fz, Math.PI / 2, 0, 0));
  const forgeMat = own(ctx, emissive(0xff7040, 0.6));
  const bowl = mesh(own(ctx, new THREE.CylinderGeometry(0.5, 0.3, 0.22, seg, 1, true)), ctx.palette.brass, fx, 1.25, fz);
  const fire = mesh(own(ctx, new THREE.CircleGeometry(0.46, seg)), forgeMat, fx, 1.36, fz);
  fire.rotation.x = -Math.PI / 2;
  group.add(bowl, fire);
  const forgeRing = new THREE.Group();
  forgeRing.position.set(fx, 1.75, fz);
  const fr = mesh(own(ctx, new THREE.TorusGeometry(0.42, 0.03, 5, seg)), forgeMat);
  fr.rotation.x = Math.PI / 2.4;
  const fr2 = mesh(own(ctx, new THREE.TorusGeometry(0.3, 0.025, 5, seg)), forgeMat);
  fr2.rotation.y = Math.PI / 2;
  forgeRing.add(fr, fr2);
  group.add(forgeRing);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    b.box("brass", 0.08, 0.7, 0.08, fx + Math.cos(a) * 0.85, 0.6, fz + Math.sin(a) * 0.85);
  }

  // --- Armoured Reliquary mystery chest (south-west corner), lid ajar with glow inside.
  const rx = -26.0, rz = 32.8;
  const reliquary = new THREE.Group();
  reliquary.position.set(rx, 0, rz);
  reliquary.rotation.y = 0.6;
  const rb = new StaticBatch(ctx.palette);
  rb.box("darkSteel", 1.5, 0.8, 0.95, 0, 0.4, 0);
  rb.box("brass", 1.56, 0.08, 1.0, 0, 0.08, 0);
  rb.box("brass", 1.56, 0.08, 1.0, 0, 0.76, 0);
  for (const dx of [-0.55, 0.55]) rb.box("steel", 0.12, 0.82, 0.99, dx, 0.41, 0);
  rb.flush(reliquary);
  const reliquaryLid = new THREE.Group();
  reliquaryLid.position.set(0, 0.8, -0.47);
  const lidMesh = mesh(own(ctx, new THREE.BoxGeometry(1.52, 0.22, 0.97)), ctx.palette.darkSteel, 0, 0.11, 0.47);
  const lidTrim = mesh(own(ctx, new THREE.BoxGeometry(1.56, 0.05, 1.0)), ctx.palette.brass, 0, 0.23, 0.47);
  reliquaryLid.add(lidMesh, lidTrim);
  reliquaryLid.rotation.x = -0.35;
  reliquary.add(reliquaryLid);
  const reliquaryGlow = own(ctx, additive(0xc060ff, 0.0));
  const inner = mesh(own(ctx, new THREE.PlaneGeometry(1.3, 0.8)), reliquaryGlow, 0, 0.81, 0);
  inner.rotation.x = -Math.PI / 2;
  reliquary.add(inner);
  const lock = mesh(own(ctx, new THREE.OctahedronGeometry(0.12, 0)), ctx.palette.brass, 0, 0.62, 0.5);
  reliquary.add(lock);
  group.add(reliquary);

  b.flush(group);
  return {
    group,
    anim: {
      rings, ringAngles: [0, 0, 0], ringSpeed: 0.25, ringMats, obelisk, obeliskMat, coreGlow,
      rune, runeMat, runeSpin, glyphs, forgeMat, forgeRing, reliquary, reliquaryLid, reliquaryGlow, solved: -1,
    },
  };
}

// ---------------------------------------------------------------------------
// Public builder
// ---------------------------------------------------------------------------

function normalizeRoom(id: AaaRoomId): "power" | "lab" | "archives" | "secret" {
  return id === "chamber" ? "secret" : id;
}

export function buildRoomsArchitecture(options: RoomsArchitectureOptions = {}): RoomsArchitecture {
  const fallback = createFallbackPalette();
  const palette: RoomMaterialPalette = { ...fallback, ...(options.palette ?? {}) };
  const detail: DetailLevel = options.detail ?? "balanced";
  const ctx: Ctx = {
    palette,
    detail,
    seg: detail === "low" ? 10 : detail === "high" ? 20 : 14,
    dressShell: options.dressShell ?? true,
    owned: [],
    clutter: [],
  };
  const wanted = new Set((options.rooms ?? ["power", "lab", "archives", "secret"]).map(normalizeRoom));
  const root = new THREE.Group();
  root.name = "aaa-rooms-architecture";
  const rooms: RoomsArchitecture["rooms"] = {};

  const power = wanted.has("power") ? buildPowerRoom(ctx) : null;
  const lab = wanted.has("lab") ? buildLabRoom(ctx) : null;
  const archives = wanted.has("archives") ? buildArchivesRoom(ctx) : null;
  const chamber = wanted.has("secret") ? buildChamberRoom(ctx) : null;
  for (const r of [power, lab, archives, chamber]) {
    if (r) { root.add(r.group); }
  }
  if (power) rooms.power = power.group;
  if (lab) rooms.lab = lab.group;
  if (archives) rooms.archives = archives.group;
  if (chamber) rooms.secret = chamber.group;

  // shared animation state
  let powerT = 0; // 0..1 smoothed power
  let lastLedTick = 0;
  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  let boltSeed = 0;

  const updateState = (dt: number, elapsed: number, st: RoomsAnimationState) => {
    const step = Math.min(dt, 0.1);
    const solved = Math.max(0, Math.min(3, Math.floor(st.glyphsSolved || 0)));
    const dip = st.powerDip ? 0.35 : 1;
    powerT = approach(powerT, st.powerOn ? 1 : 0, 1.2, step);

    // ---------------- Generator Substation ----------------
    if (power) {
      const a = power.anim;
      const targetRpm = 0.35 + powerT * 7.2;
      a.rpm = approach(a.rpm, targetRpm, 0.8, step);
      a.rotorAngle = (a.rotorAngle + a.rpm * step) % (Math.PI * 2);
      for (const r of a.rotors) r.rotation.x = a.rotorAngle;
      a.rotorGlow.opacity = powerT * 0.28 * dip * (0.85 + 0.15 * Math.sin(elapsed * 9));
      for (const c of a.coilMats) c.emissiveIntensity = 0.05 + powerT * 0.55 * dip;
      a.busGlow.opacity = powerT * 0.16 * dip;
      a.turbineLights.color.setHex(powerT > 0.6 ? 0x50ff90 : 0x552211);

      // lever physically flips from down (off) to up (on)
      a.leverT = approach(a.leverT, st.powerOn ? 1 : 0, 6, step);
      const eased = a.leverT * a.leverT * (3 - 2 * a.leverT);
      a.leverPivot.rotation.x = 0.85 - eased * 1.7;
      a.statusLamp.color.setHex(st.powerOn ? 0x40ff80 : 0xff3020);
      a.statusLamp.emissive.setHex(st.powerOn ? 0x40ff80 : 0xff3020);
      a.statusLamp.emissiveIntensity = (st.powerOn ? 1.6 : 0.9 + 0.5 * Math.sin(elapsed * 3)) * dip;

      // arcing: strong while unpowered, brief violent burst right as power engages, then gone
      const engaging = st.powerOn && a.leverT < 0.98;
      const arcLevel = !st.powerOn ? 0.55 + 0.45 * hash01(Math.floor(elapsed * 12)) : engaging ? 1 : 0;
      const sparkMesh = a.sparks;
      for (let i = 0; i < a.sparkBase.length; i++) {
        const base = a.sparkBase[i];
        if (!base) continue;
        const life = hash01(i * 3.7 + Math.floor(elapsed * 18) * 1.9);
        const visible = arcLevel > 0 && life < arcLevel;
        const fall = ((elapsed * 1.7 + life) % 1) * 0.5;
        tmpPos.set(base.x + (life - 0.5) * 0.2, base.y - fall, base.z);
        const sc = visible ? 0.6 + life : 0;
        tmpScale.set(sc, sc * 1.6, sc);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        sparkMesh.setMatrixAt(i, tmpMat);
      }
      sparkMesh.instanceMatrix.needsUpdate = true;
      sparkMesh.visible = arcLevel > 0;

      const bolt = a.arcBolt;
      bolt.visible = arcLevel > 0.3;
      if (bolt.visible) {
        const seed = Math.floor(elapsed * 20);
        if (seed !== boltSeed) {
          boltSeed = seed;
          const attr = bolt.geometry.getAttribute("position") as THREE.BufferAttribute;
          const sx = STATION.powerSwitch.x, zc = ROOM_BOUNDS.power.maxZ - 0.45 - 0.46;
          const n = attr.count;
          for (let i = 0; i < n; i++) {
            const t = i / (n - 1);
            const jitter = i === 0 || i === n - 1 ? 0 : 1;
            attr.setXYZ(i,
              sx - 0.5 + t * 1.0,
              1.62 + (hash01(seed * 1.3 + i * 2.1) - 0.5) * 0.35 * jitter,
              zc + (hash01(seed * 2.7 + i * 1.1) - 0.5) * 0.12 * jitter);
          }
          attr.needsUpdate = true;
        }
      }
    }

    // ---------------- Military Lab ----------------
    if (lab) {
      const a = lab.anim;
      if (elapsed - lastLedTick > 0.1 || elapsed < lastLedTick) {
        a.led.tick(st.powerOn ? elapsed : elapsed * 0.25);
        lastLedTick = elapsed;
      }
      const labPower = 0.35 + 0.65 * powerT;
      a.podGlow.opacity = 0.2 * labPower * dip + 0.06 * Math.sin(elapsed * 1.3);
      a.podLiquid.opacity = 0.22 + 0.08 * powerT;
      a.silhouettes.forEach((s, i) => {
        s.position.y = 1.55 + Math.sin(elapsed * 0.7 + i * 2.1) * 0.05;
        s.rotation.y += step * 0.08 * (i === 0 ? 1 : -1);
      });
      a.lampHeads.forEach((h, i) => {
        h.rotation.z = Math.sin(elapsed * 0.35 + i * 1.7) * 0.12;
      });
      const lampOn = powerT > 0.5;
      a.lampGlow.color.setHex(lampOn ? 0xf4fbff : 0x3a4448);
      a.monitor.color.setHex(st.powerOn ? 0x3aa0c0 : 0x14262c).multiplyScalar(dip);
      if (st.powerOn && Math.sin(elapsed * 2.3) > 0.92) a.monitor.color.multiplyScalar(0.6);
    }

    // ---------------- Archives ----------------
    if (archives) {
      const a = archives.anim;
      const blinkPhase = solved < 3 && st.powerOn ? (Math.sin(elapsed * 5) > 0 ? 1 : 0) : 0;
      const key = solved + ":" + (st.powerOn ? 1 : 0) + ":" + blinkPhase;
      if (key !== a.lastKey) {
        a.terminal.redraw(solved, st.powerOn, elapsed);
        a.lastKey = key;
      }
      const flick = st.powerOn ? 1 - (hash01(Math.floor(elapsed * 24)) > 0.96 ? 0.5 : 0) : 0.25;
      a.screenMat.color.setScalar(flick * dip);
      a.holoMat.opacity = approach(a.holoMat.opacity, st.powerOn ? 0.55 * dip : 0, 3, step);
      a.holo.position.y = 1.75 + Math.sin(elapsed * 1.1) * 0.04;
      a.holo.rotation.y = Math.PI + Math.sin(elapsed * 0.4) * 0.12;
    }

    // ---------------- Experimentation Chamber ----------------
    if (chamber) {
      const a = chamber.anim;
      const open = st.chamberOpen ?? solved >= 3;
      const targetSpeed = 0.22 + solved * 0.55 + (open ? 0.6 : 0) + powerT * 0.1;
      a.ringSpeed = approach(a.ringSpeed, targetSpeed, 1.5, step);
      a.rings.forEach((ring, i) => {
        const dir = i === 1 ? -1 : 1;
        const ang = ((a.ringAngles[i] ?? 0) + dir * a.ringSpeed * (1 + i * 0.35) * step) % (Math.PI * 2);
        a.ringAngles[i] = ang;
        // spin each ring in its own plane (tilt is on the parent group)
        ring.rotation.z = ang;
      });
      const energy = 0.15 + solved * 0.35 + (open ? 0.4 : 0);
      a.ringMats.forEach((m, i) => { m.emissiveIntensity = energy * dip * (0.85 + 0.15 * Math.sin(elapsed * 3 + i)); });
      a.obelisk.position.y = ringY0 + Math.sin(elapsed * 0.9) * 0.12;
      a.obelisk.rotation.y += step * (0.3 + solved * 0.4);
      a.obeliskMat.emissiveIntensity = (0.3 + solved * 0.45 + (open ? 0.5 : 0)) * dip;
      a.coreGlow.opacity = (0.3 + solved * 0.2 + (open ? 0.25 : 0)) * dip;
      a.runeSpin.rotation.y += step * (0.05 + solved * 0.12);
      a.runeMat.opacity = (0.22 + powerT * 0.12 + solved * 0.14 + (open ? 0.18 : 0)) * dip * (0.9 + 0.1 * Math.sin(elapsed * 2));
      (a.runeMat.color as THREE.Color).setHex(open ? 0xb28cff : solved > 0 ? 0x7f6cff : 0x4a3a80);

      // glyph plinths ignite as each glyph locks in (order: spiral, eye, triangle)
      a.glyphs.forEach((g) => {
        const idx = GLYPH_ORDER.indexOf(g.id);
        const lit = solved > idx;
        if (lit !== g.lit) { g.tex.redraw(lit); g.lit = lit; }
        g.plinthGlow = approach(g.plinthGlow, lit ? 1 : 0, 2.5, step);
        g.mat.emissiveIntensity = (0.15 + g.plinthGlow * 1.6 * (0.9 + 0.1 * Math.sin(elapsed * 4 + idx))) * dip;
        g.halo.opacity = g.plinthGlow * 0.55 * dip;
      });
      a.solved = solved;

      // forge: idle ember, flares when powered
      a.forgeMat.emissiveIntensity = (0.35 + powerT * 0.9) * dip * (0.85 + 0.15 * Math.sin(elapsed * 7.3));
      a.forgeRing.rotation.y += step * (0.4 + powerT * 0.8);
      a.forgeRing.position.y = 1.75 + Math.sin(elapsed * 1.4) * 0.05;

      // reliquary active glow (mystery box powered)
      const relActive = st.reliquaryActive ?? st.powerOn;
      const targetGlow = relActive ? 0.7 : 0.08;
      a.reliquaryGlow.opacity = approach(a.reliquaryGlow.opacity, targetGlow * dip * (0.85 + 0.15 * Math.sin(elapsed * 2.6)), 3, step);
      a.reliquaryLid.rotation.x = approach(a.reliquaryLid.rotation.x, relActive ? -0.75 : -0.2, 2, step);
    }
  };

  const update: RoomsArchitecture["update"] = (dt, elapsed, powerOn, glyphsSolved, extra) => {
    updateState(dt, elapsed, { powerOn, glyphsSolved, ...(extra ?? {}) });
  };

  const setDetail = (d: DetailLevel) => {
    for (const c of ctx.clutter) c.visible = d !== "low";
  };
  setDetail(detail);

  const stats: RoomsArchitecture["stats"] = () => {
    const out: Record<string, RoomBuildStats> = {};
    const total: RoomBuildStats = { drawCalls: 0, triangles: 0, instances: 0 };
    const measure = (obj: THREE.Object3D): RoomBuildStats => {
      const s: RoomBuildStats = { drawCalls: 0, triangles: 0, instances: 0 };
      obj.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!(m as unknown as { isMesh?: boolean }).isMesh && !(o as unknown as { isLine?: boolean }).isLine) return;
        if (!m.geometry) return;
        const inst = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1;
        s.drawCalls += 1;
        s.instances += inst;
        s.triangles += triCount(m.geometry) * inst;
      });
      return s;
    };
    for (const [id, g] of Object.entries(rooms)) {
      const s = measure(g);
      out[id] = s;
      total.drawCalls += s.drawCalls;
      total.triangles += s.triangles;
      total.instances += s.instances;
    }
    return { ...out, total } as Record<string, RoomBuildStats> & { total: RoomBuildStats };
  };

  const dispose = () => {
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    for (const r of ctx.owned) r.dispose();
    for (const k of Object.keys(fallback) as PaletteKey[]) {
      if (!(options.palette && options.palette[k])) {
        const mat = fallback[k];
        const map = (mat as THREE.MeshStandardMaterial).map;
        if (map) map.dispose();
        mat.dispose();
      }
    }
    root.removeFromParent();
  };

  return { root, rooms, update, updateState, setDetail, stats, dispose };
}

const ringY0 = 2.2;

export default buildRoomsArchitecture;
