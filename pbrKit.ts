/**
 * Cached procedural PBR-style canvas textures (map, bumpMap, roughnessMap)
 * for concrete, brick/grime, brushed steel, and wood.
 * Zero per-frame allocations; safe fallback when document is unavailable.
 */
import * as THREE from "three";

export interface PbrMaterialSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const cache = new Map<string, PbrMaterialSet>();

function buildCanvasTex(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void, srgb: boolean): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) draw(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function getPbrSet(kind: "concrete" | "brick" | "steel" | "wood"): PbrMaterialSet | null {
  if (typeof document === "undefined") return null;
  const existing = cache.get(kind);
  if (existing) return existing;
  const S = 128;

  const set: PbrMaterialSet =
    kind === "concrete"
      ? {
          map: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#485258"; ctx.fillRect(0, 0, s, s);
            for (let i = 0; i < 180; i++) {
              ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.09)";
              ctx.fillRect((i * 29) % s, (i * 53) % s, 6 + (i % 7), 4 + (i % 5));
            }
          }, true),
          bumpMap: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#808080"; ctx.fillRect(0, 0, s, s);
            for (let i = 0; i < 200; i++) {
              const v = 90 + ((i * 37) % 80);
              ctx.fillStyle = `rgb(${v},${v},${v})`;
              ctx.fillRect((i * 41) % s, (i * 19) % s, 4, 4);
            }
          }, false),
          roughnessMap: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#d0d0d0"; ctx.fillRect(0, 0, s, s);
            for (let i = 0; i < 80; i++) {
              ctx.fillStyle = "rgba(90,90,90,0.22)";
              ctx.fillRect((i * 23) % s, (i * 47) % s, 10, 10);
            }
          }, false),
        }
      : kind === "brick"
      ? {
          map: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#2b2422"; ctx.fillRect(0, 0, s, s);
            for (let row = 0; row < 8; row++) {
              const off = (row % 2) * 16;
              for (let col = -1; col < 5; col++) {
                ctx.fillStyle = (row + col) % 3 === 0 ? "#5c3b34" : "#4a302b";
                ctx.fillRect(col * 32 + off + 1, row * 16 + 1, 30, 14);
              }
            }
          }, true),
          bumpMap: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#404040"; ctx.fillRect(0, 0, s, s);
            ctx.fillStyle = "#c8c8c8";
            for (let row = 0; row < 8; row++) {
              const off = (row % 2) * 16;
              for (let col = -1; col < 5; col++) ctx.fillRect(col * 32 + off + 2, row * 16 + 2, 28, 12);
            }
          }, false),
          roughnessMap: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#e0e0e0"; ctx.fillRect(0, 0, s, s);
          }, false),
        }
      : kind === "steel"
      ? {
          map: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#5c6872"; ctx.fillRect(0, 0, s, s);
            for (let y = 0; y < s; y += 2) {
              ctx.fillStyle = y % 4 === 0 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)";
              ctx.fillRect(0, y, s, 1);
            }
          }, true),
          bumpMap: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#808080"; ctx.fillRect(0, 0, s, s);
            for (let y = 0; y < s; y += 3) {
              ctx.fillStyle = "#989898"; ctx.fillRect(0, y, s, 1);
            }
          }, false),
          roughnessMap: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#686868"; ctx.fillRect(0, 0, s, s);
          }, false),
        }
      : {
          map: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#5c422c"; ctx.fillRect(0, 0, s, s);
            for (let y = 0; y < s; y += 4) {
              ctx.fillStyle = y % 8 === 0 ? "rgba(40,22,10,0.28)" : "rgba(180,130,80,0.12)";
              ctx.fillRect(0, y, s, 3);
            }
          }, true),
          bumpMap: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#787878"; ctx.fillRect(0, 0, s, s);
            for (let y = 0; y < s; y += 4) {
              ctx.fillStyle = "#585858"; ctx.fillRect(0, y, s, 1);
            }
          }, false),
          roughnessMap: buildCanvasTex(S, (ctx, s) => {
            ctx.fillStyle = "#c8c8c8"; ctx.fillRect(0, 0, s, s);
          }, false),
        };

  cache.set(kind, set);
  return set;
}
