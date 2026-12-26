// @ts-nocheck
/**
 * mirelightFoliage.ts — Organic Alpha-Cutout Swamp Foliage Builder
 * ZERO geometric icosahedron lollipop trees or spiky white cones!
 *
 * Builds:
 * 1. Gnarled flared/buttressed bald-cypress trunks + forked upper limbs (merged 1 draw call)
 * 2. Multi-layered crossed alpha-cutout cypress leaf canopy cards (1 InstancedMesh)
 * 3. Hanging Spanish moss curtains & draped swamp vines (1 InstancedMesh)
 * 4. Multi-frond drooping translucent bioluminescent ferns (1 merged draw call)
 * 5. Shoreline cattail reed clusters & algae scum pads (2 draw calls)
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { MirelightTextureLibrary } from "./mirelightTextures";

export interface CypressPlacement {
  x: number;
  z: number;
  height: number;
  trunkR: number;
  crownR: number;
  seed: number;
}

export interface FernPlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  fronds: number;
  seed: number;
}

export interface MossHangPlacement {
  x: number;
  y: number;
  z: number;
  width: number;
  length: number;
  rotY: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds a single gnarled, buttressed bald-cypress trunk with flared root flutes
 * and 4–5 crooked upper limbs reaching into the canopy.
 */
function buildButtressedCypressTrunk(t: CypressPlacement): THREE.BufferGeometry[] {
  const rand = mulberry32(t.seed);
  const parts: THREE.BufferGeometry[] = [];
  const segsR = 9;
  const segsH = 7;

  // Main gnarled flared trunk
  const cyl = new THREE.CylinderGeometry(t.trunkR * 0.42, t.trunkR * 1.95, t.height, segsR, segsH, false);
  const pos = cyl.attributes.position;
  const leanX = (rand() - 0.5) * 0.9;
  const leanZ = (rand() - 0.5) * 0.9;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const hNorm = (vy + t.height * 0.5) / t.height; // 0 = base, 1 = top
    const ang = Math.atan2(vz, vx);
    // Fluted root buttresses gripping the water at base (hNorm < 0.38)
    const flute = Math.max(0, 1 - hNorm / 0.42);
    const buttress = 1 + flute * flute * (0.58 * Math.pow(Math.abs(Math.sin(ang * 2.5 + t.seed)), 1.6));
    // Gentle organic S-bend & gnarl
    const bendX = Math.sin(hNorm * Math.PI * 1.4 + t.seed) * 0.32 + leanX * hNorm;
    const bendZ = Math.cos(hNorm * Math.PI * 1.2 + t.seed) * 0.32 + leanZ * hNorm;
    pos.setXYZ(i, vx * buttress + bendX, vy, vz * buttress + bendZ);
  }
  cyl.computeVertexNormals();
  cyl.translate(t.x, -1.2 + t.height * 0.5, t.z);
  parts.push(cyl.toNonIndexed());

  // 4 crooked upper limbs forking outward to support the wide flat-topped cypress crown
  const limbCount = 4;
  const topY = -1.2 + t.height * 0.84;
  for (let l = 0; l < limbCount; l++) {
    const a = (l / limbCount) * Math.PI * 2 + rand() * 0.7;
    const limbLen = t.crownR * (0.72 + rand() * 0.36);
    const limb = new THREE.CylinderGeometry(t.trunkR * 0.14, t.trunkR * 0.34, limbLen, 6, 1);
    limb.translate(0, limbLen * 0.5, 0);
    limb.rotateZ(0.88 + rand() * 0.32);
    limb.rotateY(a);
    limb.translate(t.x + leanX * 0.8, topY - rand() * 1.2, t.z + leanZ * 0.8);
    parts.push(limb.toNonIndexed());
  }

  return parts;
}

/**
 * Builds a gently curved, drooping pinnate fern frond quad (3 height segments).
 */
function buildCurvedFrondGeometry(length: number, width: number, droop: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, length, 2, 4);
  // Shift pivot to base (y = 0)
  geo.translate(0, length * 0.5, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const t = Math.max(0, Math.min(1, vy / length)); // 0 = base, 1 = tip
    // Arch outward along +Z and droop gracefully downward at tip
    const zArch = Math.pow(t, 1.35) * length * 0.68;
    const yArch = Math.sin(t * Math.PI * 0.72) * length * 0.88 - Math.pow(t, 3.0) * droop * 0.35;
    // Slight V-fold across leaf blade
    const fold = Math.abs(vx) * 0.18;
    pos.setXYZ(i, vx, yArch - fold, zArch);
  }
  geo.computeVertexNormals();
  return geo.toNonIndexed();
}

export interface SwampFoliageHandle {
  group: THREE.Group;
  mossMesh: THREE.InstancedMesh;
  dispose: () => void;
}

export function buildSwampFoliage(
  textures: MirelightTextureLibrary,
  trees: CypressPlacement[],
  ferns: FernPlacement[],
  extraMossHangs: MossHangPlacement[],
  reeds: Array<{ x: number; z: number; count: number; seed: number }>,
): SwampFoliageHandle {
  const group = new THREE.Group();
  group.name = "mirelight_organic_foliage";

  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Gnarled buttressed cypress trunks (1 merged draw call)
  const trunkGeos: THREE.BufferGeometry[] = [];
  for (const t of trees) {
    trunkGeos.push(...buildButtressedCypressTrunk(t));
  }
  const mergedTrunks = mergeGeometries(trunkGeos, false);
  for (const g of trunkGeos) g.dispose();
  if (mergedTrunks) {
    const barkMat = new THREE.MeshStandardMaterial({
      map: textures.mossyBark.map,
      normalMap: textures.mossyBark.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      aoMap: textures.mossyBark.ormMap,
      roughnessMap: textures.mossyBark.ormMap,
      metalnessMap: textures.mossyBark.ormMap,
      roughness: 1.0,
      metalness: 0.05,
    });
    const trunkMesh = new THREE.Mesh(mergedTrunks, barkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);
    disposables.push(mergedTrunks, barkMat);
  }

  // 2. Multi-layered crossed alpha-cutout cypress leaf canopy cards (1 InstancedMesh!)
  // Each card is a slightly cupped 2x2 plane so it catches moonlight from all angles.
  const cardGeo = new THREE.PlaneGeometry(1, 1, 2, 2);
  const cPos = cardGeo.attributes.position;
  for (let i = 0; i < cPos.count; i++) {
    const vx = cPos.getX(i);
    const vy = cPos.getY(i);
    const domeZ = -(vx * vx + vy * vy) * 0.24;
    cPos.setZ(i, domeZ);
  }
  cardGeo.computeVertexNormals();

  const foliageMat = new THREE.MeshStandardMaterial({
    map: textures.cypressFoliage,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0.02,
  });

  const cardsPerTree = 16;
  const canopyMesh = new THREE.InstancedMesh(cardGeo, foliageMat, trees.length * cardsPerTree);
  canopyMesh.castShadow = true;
  canopyMesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let cIdx = 0;

  const mossPlacements: MossHangPlacement[] = [...extraMossHangs];

  for (const t of trees) {
    const rand = mulberry32(t.seed + 77);
    const crownBaseY = -1.2 + t.height * 0.82;
    for (let k = 0; k < cardsPerTree; k++) {
      const ring = k < 10 ? 0 : 1; // lower wide tier + upper crown cap
      const ang = (k / (ring === 0 ? 10 : 6)) * Math.PI * 2 + rand() * 0.55;
      const rad = t.crownR * (ring === 0 ? 0.28 + rand() * 0.68 : rand() * 0.46);
      const cx = t.x + Math.cos(ang) * rad;
      const cz = t.z + Math.sin(ang) * rad;
      const cy = crownBaseY + (ring === 0 ? (rand() - 0.35) * 1.8 : 1.15 + rand() * 1.45);
      const cardScale = t.crownR * (0.72 + rand() * 0.52);

      dummy.position.set(cx, cy, cz);
      // Tilt cards organically so they read lush both from eye-level and topdown!
      dummy.rotation.set(
        (ring === 0 ? -0.58 : -1.05) + (rand() - 0.5) * 0.55,
        ang + rand() * 0.8,
        (rand() - 0.5) * 0.45,
      );
      dummy.scale.set(cardScale, cardScale * (0.82 + rand() * 0.25), cardScale);
      dummy.updateMatrix();
      canopyMesh.setMatrixAt(cIdx, dummy.matrix);

      // Subtle per-cluster chlorophyll variation
      color.setHSL(0.35 + (rand() - 0.5) * 0.05, 0.36 + rand() * 0.14, 0.28 + (ring * 0.08) + rand() * 0.1);
      canopyMesh.setColorAt(cIdx, color);
      cIdx++;

      // Hang Spanish moss curtains from lower perimeter branches
      if (ring === 0 && k % 2 === 0) {
        mossPlacements.push({
          x: cx,
          y: cy - 0.35,
          z: cz,
          width: 1.4 + rand() * 1.1,
          length: 2.6 + rand() * 2.8,
          rotY: ang + Math.PI * 0.5,
        });
      }
    }
  }
  canopyMesh.instanceMatrix.needsUpdate = true;
  if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
  group.add(canopyMesh);
  disposables.push(cardGeo, foliageMat);

  // 3. Hanging Spanish moss curtains & draped swamp vines (1 InstancedMesh, crossed double-card)
  const mossPlaneA = new THREE.PlaneGeometry(1, 1);
  mossPlaneA.translate(0, -0.5, 0);
  const mossPlaneB = mossPlaneA.clone();
  mossPlaneB.rotateY(Math.PI * 0.48);
  const mossGeo = mergeGeometries([mossPlaneA.toNonIndexed(), mossPlaneB.toNonIndexed()], false) ?? mossPlaneA;
  mossPlaneA.dispose();
  mossPlaneB.dispose();

  const mossMat = new THREE.MeshStandardMaterial({
    map: textures.spanishMoss,
    alphaTest: 0.32,
    side: THREE.DoubleSide,
    roughness: 0.9,
    metalness: 0.0,
  });
  const mossMesh = new THREE.InstancedMesh(mossGeo, mossMat, mossPlacements.length);
  for (let i = 0; i < mossPlacements.length; i++) {
    const m = mossPlacements[i];
    dummy.position.set(m.x, m.y, m.z);
    dummy.rotation.set(0, m.rotY, 0);
    dummy.scale.set(m.width, m.length, m.width);
    dummy.updateMatrix();
    mossMesh.setMatrixAt(i, dummy.matrix);
  }
  mossMesh.instanceMatrix.needsUpdate = true;
  group.add(mossMesh);
  disposables.push(mossGeo, mossMat);

  // 4. Multi-frond drooping translucent bioluminescent ferns (1 merged draw call!)
  const fernGeos: THREE.BufferGeometry[] = [];
  for (const f of ferns) {
    const rand = mulberry32(f.seed);
    for (let k = 0; k < f.fronds; k++) {
      const tier = k < Math.ceil(f.fronds * 0.55) ? 0 : 1;
      const ang = (k / f.fronds) * Math.PI * 2 + (rand() - 0.5) * 0.38;
      const len = (tier === 0 ? 1.55 : 1.08) * f.scale * (0.86 + rand() * 0.28);
      const wid = len * 0.48;
      const droop = (tier === 0 ? 0.48 : 0.26) * f.scale;
      const frond = buildCurvedFrondGeometry(len, wid, droop);
      frond.rotateX(tier === 0 ? 0.14 + rand() * 0.12 : -0.06 + rand() * 0.1);
      frond.rotateY(ang);
      frond.translate(
        f.x + Math.cos(ang) * 0.06 * f.scale,
        f.y,
        f.z + Math.sin(ang) * 0.06 * f.scale,
      );
      fernGeos.push(frond);
    }
  }
  const mergedFerns = mergeGeometries(fernGeos, false);
  for (const g of fernGeos) g.dispose();
  if (mergedFerns) {
    const fernMat = new THREE.MeshStandardMaterial({
      color: 0xa4ffe2,
      map: textures.fernFrondMap,
      emissiveMap: textures.fernFrondEmissive,
      emissive: new THREE.Color(0x38f0d0),
      emissiveIntensity: 1.15,
      alphaTest: 0.28,
      side: THREE.DoubleSide,
      roughness: 0.48,
      metalness: 0.02,
    });
    const fernMesh = new THREE.Mesh(mergedFerns, fernMat);
    fernMesh.castShadow = false;
    fernMesh.receiveShadow = true;
    group.add(fernMesh);
    disposables.push(mergedFerns, fernMat);
  }

  // 5. Shoreline cattail reeds (1 merged draw call)
  const reedGeos: THREE.BufferGeometry[] = [];
  for (const cluster of reeds) {
    const rand = mulberry32(cluster.seed);
    for (let i = 0; i < cluster.count; i++) {
      const h = 1.2 + rand() * 1.1;
      const blade = new THREE.PlaneGeometry(0.08 + rand() * 0.04, h, 1, 2);
      blade.translate(0, h * 0.5, 0);
      const bPos = blade.attributes.position;
      const bend = (rand() - 0.5) * 0.32;
      for (let v = 0; v < bPos.count; v++) {
        const y = bPos.getY(v);
        bPos.setX(v, bPos.getX(v) + (y / h) * (y / h) * bend);
      }
      blade.computeVertexNormals();
      blade.rotateY(rand() * Math.PI);
      blade.translate(
        cluster.x + (rand() - 0.5) * 1.4,
        -0.65,
        cluster.z + (rand() - 0.5) * 1.4,
      );
      reedGeos.push(blade.toNonIndexed());
    }
  }
  const mergedReeds = mergeGeometries(reedGeos, false);
  for (const g of reedGeos) g.dispose();
  if (mergedReeds) {
    const reedMat = new THREE.MeshStandardMaterial({
      color: 0x2a4a2e,
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
    const reedMesh = new THREE.Mesh(mergedReeds, reedMat);
    group.add(reedMesh);
    disposables.push(mergedReeds, reedMat);
  }

  return {
    group,
    mossMesh,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
