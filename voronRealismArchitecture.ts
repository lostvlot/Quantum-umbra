// @ts-nocheck
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type {
  QualityPreset,
  ThrusterBlastState,
  ThrusterPhase,
  VoronAnimationState,
  VoronArchitecture,
  VoronArchitectureOptions,
  VoronBuildStats,
} from "../../maps/voron/types";
import {
  BARRICADES,
  DOORS,
  PROPS,
  ROOMS,
  STATIC_WALLS,
  STATIONS,
  THRUSTER_BLAST_ZONE,
  VORON_ATMOSPHERE_PRESET,
} from "../../maps/voron/voronMapData";
import { createVoronRealismTextures, type PbrMaterialMaps } from "./voronRealismTextures";

// ---------------------------------------------------------------------------
// Helpers: Instancing, Geometry Stats, Displaced Snowdrifts & Volumetric Cones
// ---------------------------------------------------------------------------
interface TransformSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rx?: number;
  ry?: number;
  rz?: number;
}

function makeInstanced(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  specs: TransformSpec[],
  castShadow: boolean,
  receiveShadow: boolean,
  name: string,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, specs.length));
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    dummy.position.set(s.x, s.y, s.z);
    dummy.rotation.set(s.rx ?? 0, s.ry ?? 0, s.rz ?? 0);
    dummy.scale.set(s.sx, s.sy, s.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  if (specs.length === 0) {
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    mesh.setMatrixAt(0, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

function createPbrMaterial(
  maps: PbrMaterialMaps,
  opts: {
    color?: number;
    roughness?: number;
    metalness?: number;
    normalScale?: number;
    aoMapIntensity?: number;
    emissive?: number;
    emissiveIntensity?: number;
  } = {},
): THREE.MeshStandardMaterial {
  const ns = opts.normalScale ?? 1.0;
  return new THREE.MeshStandardMaterial({
    color: opts.color ?? 0xffffff,
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(ns, ns),
    aoMap: maps.ormMap,
    aoMapIntensity: opts.aoMapIntensity ?? 0.85,
    roughnessMap: maps.ormMap,
    roughness: opts.roughness ?? 1.0,
    metalnessMap: maps.ormMap,
    metalness: opts.metalness ?? 1.0,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 0,
  });
}

function addUv2(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const uv = geo.getAttribute("uv");
  if (uv && !geo.getAttribute("uv2")) {
    geo.setAttribute("uv2", uv.clone());
  }
  return geo;
}

/**
 * Creates a world-UV box so wall concrete panels, peeling Soviet hazard stripes,
 * and damp lower grime align naturally along every wall regardless of length.
 */
function createWallBoxGeometry(
  w: number,
  h: number,
  d: number,
  cx: number,
  cy: number,
  cz: number,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const norm = geo.getAttribute("normal") as THREE.BufferAttribute;
  const tileW = 4.8;

  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);

    if (ny > 0.5) {
      uv.setXY(i, (px + w * 0.5) / tileW, (pz + d * 0.5) / tileW);
    } else if (nx > 0.5) {
      // Faces along Z
      const u = (pz + d * 0.5) / tileW;
      const v = (py + h * 0.5) / Math.max(h, 4.2);
      uv.setXY(i, u, v);
    } else {
      // Faces along X
      const u = (px + w * 0.5) / tileW;
      const v = (py + h * 0.5) / Math.max(h, 4.2);
      uv.setXY(i, u, v);
    }
  }
  uv.needsUpdate = true;
  addUv2(geo);
  geo.translate(cx, cy, cz);
  return geo;
}

/**
 * Builds an irregular, wind-carved sastrugi snowdrift mesh (NO smooth domes!).
 */
function createWindSnowdriftGeometry(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  peakH: number,
  angle: number,
  seed: number,
): THREE.BufferGeometry {
  const rings = 9;
  const segs = 20;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const n2 = (x: number, y: number): number => {
    const s = Math.sin(x * 12.9898 + y * 78.233 + seed * 43.17) * 43758.5453;
    return s - Math.floor(s);
  };
  const smoothNoise = (x: number, y: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = n2(ix, iy);
    const b = n2(ix + 1, iy);
    const c = n2(ix, iy + 1);
    const d = n2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const fbm = (x: number, y: number): number =>
    smoothNoise(x, y) * 0.55 + smoothNoise(x * 2.1, y * 2.1) * 0.30 + smoothNoise(x * 4.3, y * 4.3) * 0.15;

  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);

  // Center vertex
  const cRidge = 0.78 + fbm(seed * 0.3, seed * 0.7) * 0.34;
  positions.push(cx, peakH * cRidge, cz);
  uvs.push(0.5, 0.5);

  for (let r = 1; r <= rings; r++) {
    const t = r / rings;
    for (let s = 0; s < segs; s++) {
      const th = (s / segs) * Math.PI * 2;
      // Irregular wind-blown outline
      const lobe = 0.76 + 0.34 * fbm(Math.cos(th) * 1.6 + seed, Math.sin(th) * 1.6 + seed * 0.5);
      const lx = Math.cos(th) * rx * t * lobe;
      const lz = Math.sin(th) * rz * t * lobe;

      // Rotate into world space
      const wx = cx + lx * cosA - lz * sinA;
      const wz = cz + lx * sinA + lz * cosA;

      // Asymmetric wind-carved ridge crest (steeper leeward face, long windward tail)
      const windAxis = lx / Math.max(rx, 0.1);
      const asym = 1.0 + windAxis * 0.28;
      const falloff = Math.pow(Math.max(0, 1 - t), 1.45);
      const sastrugi = fbm(wx * 0.75, wz * 0.75);
      const ridgeCrest = Math.pow(1 - Math.abs(Math.sin(th + 0.5)), 2.0) * 0.24 * (1 - t);
      const wy = r === rings ? -0.025 : peakH * falloff * asym * (0.58 + sastrugi * 0.62) + peakH * ridgeCrest;

      positions.push(wx, Math.max(-0.025, wy), wz);
      uvs.push(wx * 0.25, wz * 0.25);
    }
  }

  // Center fan
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    indices.push(0, 1 + next, 1 + s);
  }
  // Outer rings
  for (let r = 1; r < rings; r++) {
    const r0 = 1 + (r - 1) * segs;
    const r1 = 1 + r * segs;
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      indices.push(r0 + s, r0 + next, r1 + next);
      indices.push(r0 + s, r1 + next, r1 + s);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  addUv2(geo);
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Volumetric sodium-amber floodlight cone ShaderMaterial with smooth Fresnel & height falloff.
 */
function createVolumetricConeMaterial(hexColor: string, opacity = 0.24): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        // Soft edge fade using view-normal Fresnel so cone never looks like hard plastic
        float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.55);
        // Brighter near fixture (vUv.y near 1), smooth fade toward tarmac (vUv.y near 0)
        float vertical = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
        float a = edge * vertical * uOpacity;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
}

function geometryTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) return geo.index.count / 3;
  const pos = geo.getAttribute("position");
  return pos ? pos.count / 3 : 0;
}

function computeGroupStats(obj: THREE.Object3D): VoronBuildStats {
  let drawCalls = 0;
  let triangles = 0;
  let meshes = 0;
  let instancedMeshes = 0;
  let dynamicLights = 0;

  obj.traverse((child) => {
    if ((child as THREE.Light).isLight) {
      dynamicLights += 1;
      return;
    }
    if ((child as THREE.InstancedMesh).isInstancedMesh) {
      const im = child as THREE.InstancedMesh;
      if (!im.visible) return;
      drawCalls += 1;
      instancedMeshes += 1;
      meshes += 1;
      triangles += Math.round(geometryTriangles(im.geometry) * im.count);
      return;
    }
    if ((child as THREE.Mesh).isMesh) {
      const m = child as THREE.Mesh;
      if (!m.visible) return;
      drawCalls += 1;
      meshes += 1;
      triangles += Math.round(geometryTriangles(m.geometry));
      return;
    }
    if ((child as THREE.Points).isPoints) {
      const p = child as THREE.Points;
      if (!p.visible) return;
      drawCalls += 1;
    }
  });

  return { drawCalls, triangles, meshes, instancedMeshes, dynamicLights };
}

// ---------------------------------------------------------------------------
// Main Unreal-Style Realism Architecture Builder
// ---------------------------------------------------------------------------
export function buildVoronRealismArchitecture(
  options: VoronArchitectureOptions = {},
): VoronArchitecture {
  const includeShell = options.includeShell ?? true;
  const includeSnow = options.includeSnow ?? true;
  const enableAutoBlastCycle = options.enableAutoBlastCycle ?? true;
  let currentDetail: QualityPreset = options.detail ?? "high";

  const root = new THREE.Group();
  root.name = "voron-cosmodrome-realism-root";

  const tex = createVoronRealismTextures();
  const disposables: Array<{ dispose(): void }> = [tex];

  function trackMat<T extends THREE.Material>(m: T): T {
    disposables.push(m);
    return m;
  }
  function trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    disposables.push(g);
    return g;
  }

  // Core Unreal-style PBR Materials
  const tarmacMat = trackMat(createPbrMaterial(tex.tarmac, { normalScale: 1.35, aoMapIntensity: 0.9 }));
  const interiorFloorMat = trackMat(createPbrMaterial(tex.interiorFloor, { normalScale: 1.15, aoMapIntensity: 0.85 }));
  const wallMat = trackMat(createPbrMaterial(tex.concreteWall, { normalScale: 1.45, aoMapIntensity: 0.95 }));
  const rocketMat = trackMat(createPbrMaterial(tex.rocketFuselage, { normalScale: 1.25, aoMapIntensity: 0.85 }));
  const gantrySteelMat = trackMat(createPbrMaterial(tex.rustedGantry, { normalScale: 1.4, aoMapIntensity: 0.9 }));
  const crateMat = trackMat(createPbrMaterial(tex.militaryCrate, { normalScale: 1.35, aoMapIntensity: 0.9 }));
  const snowMat = trackMat(createPbrMaterial(tex.snowSurface, { color: 0xc8daea, normalScale: 1.55, aoMapIntensity: 0.9 }));
  const scorchedMat = trackMat(createPbrMaterial(tex.scorchedTrench, { normalScale: 1.5, aoMapIntensity: 0.95 }));

  const darkMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x262e36,
      roughness: 0.44,
      metalness: 0.82,
      normalMap: tex.rustedGantry.normalMap,
      normalScale: new THREE.Vector2(0.8, 0.8),
    }),
  );
  const concreteTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b545e,
      roughness: 0.86,
      metalness: 0.08,
      normalMap: tex.concreteWall.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
    }),
  );
  const rustedDrumRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x6e2a22,
      map: tex.rustedGantry.map,
      roughnessMap: tex.rustedGantry.ormMap,
      roughness: 0.92,
      metalnessMap: tex.rustedGantry.ormMap,
      metalness: 0.82,
      normalMap: tex.rustedGantry.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
    }),
  );
  const sandbagMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x5d5a46,
      roughness: 0.94,
      metalness: 0.02,
      normalMap: tex.snowSurface.normalMap,
      normalScale: new THREE.Vector2(0.6, 0.6),
    }),
  );
  const cableMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x16191e,
      roughness: 0.52,
      metalness: 0.25,
    }),
  );
  const hazardYellowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc29224,
      roughness: 0.72,
      metalness: 0.12,
    }),
  );
  const sodiumBulbMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffd28a,
      emissive: 0xff942e,
      emissiveIntensity: 3.4,
      roughness: 0.2,
    }),
  );
  const halogenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeaf6ff,
      emissive: 0xbce6ff,
      emissiveIntensity: 2.2,
      roughness: 0.25,
    }),
  );
  const sirenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff3b28,
      emissive: 0xff1e12,
      emissiveIntensity: 1.4,
      roughness: 0.25,
    }),
  );
  const radarScreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x24593e,
      emissive: 0x3ef59e,
      emissiveIntensity: 1.7,
      roughness: 0.2,
    }),
  );
  const glyphGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xa68cff,
      emissive: 0x8d6bff,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    }),
  );
  const blastCoreMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xfff4d0,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const blastOuterMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xff6b1a,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const nozzleGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x36241f,
      emissive: 0xff5a14,
      emissiveIntensity: 0.25,
      roughness: 0.52,
      metalness: 0.78,
    }),
  );

  // Decal & Storytelling Materials
  const aoStripMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: tex.contactAoStrip,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  const puddleMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tex.puddleDecal,
      transparent: true,
      roughness: 0.06,
      metalness: 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    }),
  );
  const bloodMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tex.bloodDecal,
      transparent: true,
      roughness: 0.24,
      metalness: 0.12,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    }),
  );
  const lightPoolMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: tex.lightPoolDecal,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const bannerMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tex.warningBanner,
      transparent: true,
      alphaTest: 0.15,
      roughness: 0.88,
      metalness: 0.04,
      side: THREE.DoubleSide,
    }),
  );
  const tapeMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tex.cautionTape,
      roughness: 0.75,
      metalness: 0.05,
      side: THREE.DoubleSide,
    }),
  );
  const volSodiumMat = trackMat(createVolumetricConeMaterial("#ff9b3d", 0.26));
  const volHalogenMat = trackMat(createVolumetricConeMaterial("#a8dbff", 0.16));

  // Shared unit primitives
  const unitBox = trackGeo(addUv2(new THREE.BoxGeometry(1, 1, 1)));
  const unitCyl = trackGeo(addUv2(new THREE.CylinderGeometry(0.5, 0.5, 1, 14)));
  const unitPlane = trackGeo(new THREE.PlaneGeometry(1, 1));
  unitPlane.rotateX(-Math.PI * 0.5);

  const rooms: Record<string, THREE.Group> = {};
  for (const r of ROOMS) {
    const g = new THREE.Group();
    g.name = `voron-room-${r.id}`;
    rooms[r.id] = g;
    root.add(g);
  }

  // Contact-AO collector across all rooms & walls
  const aoSpecs: TransformSpec[] = [];

  // -------------------------------------------------------------------------
  // 1. ARCHITECTURAL SHELL (Floors, Textured Concrete Walls, Pilasters, Doors)
  // -------------------------------------------------------------------------
  const doorMeshes = new Map<string, { mesh: THREE.Mesh; closedY: number }>();

  if (includeShell) {
    const shell = new THREE.Group();
    shell.name = "voron-shell";
    root.add(shell);

    // Outdoor tarmac & gantry floors (world-scaled UVs)
    const outdoorGeos: THREE.BufferGeometry[] = [];
    const indoorGeos: THREE.BufferGeometry[] = [];
    const ceilingGeos: THREE.BufferGeometry[] = [];

    for (const r of ROOMS) {
      const w = r.maxX - r.minX;
      const d = r.maxZ - r.minZ;
      const cx = (r.minX + r.maxX) * 0.5;
      const cz = (r.minZ + r.maxZ) * 0.5;

      const fg = new THREE.PlaneGeometry(w, d);
      fg.rotateX(-Math.PI * 0.5);
      const uv = fg.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (w / 10), uv.getY(i) * (d / 10));
      }
      addUv2(fg);
      fg.translate(cx, 0, cz);
      if (r.outdoor) outdoorGeos.push(fg);
      else indoorGeos.push(fg);

      if (!r.outdoor) {
        const cg = new THREE.BoxGeometry(w + 0.4, 0.28, d + 0.4);
        cg.translate(cx, r.height + 0.14, cz);
        ceilingGeos.push(cg);
      }
    }

    const outMerged = trackGeo(mergeGeometries(outdoorGeos, false)!);
    outdoorGeos.forEach((g) => g.dispose());
    const outFloorMesh = new THREE.Mesh(outMerged, tarmacMat);
    outFloorMesh.name = "shell-outdoor-floors";
    outFloorMesh.receiveShadow = true;
    shell.add(outFloorMesh);

    const inMerged = trackGeo(mergeGeometries(indoorGeos, false)!);
    indoorGeos.forEach((g) => g.dispose());
    const inFloorMesh = new THREE.Mesh(inMerged, interiorFloorMat);
    inFloorMesh.name = "shell-indoor-floors";
    inFloorMesh.receiveShadow = true;
    shell.add(inFloorMesh);

    if (ceilingGeos.length > 0) {
      const ceilMerged = trackGeo(mergeGeometries(ceilingGeos, false)!);
      ceilingGeos.forEach((g) => g.dispose());
      const ceilMesh = new THREE.Mesh(ceilMerged, concreteTrimMat);
      ceilMesh.name = "shell-ceilings";
      ceilMesh.castShadow = true;
      ceilMesh.receiveShadow = true;
      shell.add(ceilMesh);
    }

    // Walls with proper world UVs + coping caps + pilasters + contact AO
    const wallGeos: THREE.BufferGeometry[] = [];
    const trimSpecs: TransformSpec[] = [];

    for (const w of STATIC_WALLS) {
      const sx = w.maxX - w.minX;
      const sz = w.maxZ - w.minZ;
      const cx = (w.minX + w.maxX) * 0.5;
      const cz = (w.minZ + w.maxZ) * 0.5;

      // Determine wall height from adjacent room
      let h = 4.6;
      for (const r of ROOMS) {
        if (cx >= r.minX - 0.6 && cx <= r.maxX + 0.6 && cz >= r.minZ - 0.6 && cz <= r.maxZ + 0.6) {
          h = r.outdoor ? 4.4 : Math.min(r.height, 6.2);
          break;
        }
      }
      wallGeos.push(createWallBoxGeometry(sx, h, sz, cx, h * 0.5, cz));

      // Top concrete coping cap
      trimSpecs.push({ x: cx, y: h + 0.08, z: cz, sx: sx + 0.14, sy: 0.16, sz: sz + 0.14 });

      // Vertical pilasters every ~6m along long walls
      const isAlongZ = sz > sx;
      const len = isAlongZ ? sz : sx;
      const pCount = Math.max(1, Math.floor(len / 5.5));
      for (let p = 0; p <= pCount; p++) {
        const frac = pCount === 0 ? 0.5 : p / pCount;
        const px = isAlongZ ? cx : w.minX + frac * sx;
        const pz = isAlongZ ? w.minZ + frac * sz : cz;
        trimSpecs.push({ x: px, y: h * 0.5, z: pz, sx: 0.56, sy: h + 0.06, sz: 0.56 });
      }

      // Contact-shadow AO strips on both sides of the wall base
      const aoDepth = 0.72;
      if (isAlongZ) {
        aoSpecs.push({ x: w.minX - aoDepth * 0.5, y: 0.015, z: cz, sx: sz, sy: 1, sz: aoDepth, ry: Math.PI * 0.5 });
        aoSpecs.push({ x: w.maxX + aoDepth * 0.5, y: 0.015, z: cz, sx: sz, sy: 1, sz: aoDepth, ry: -Math.PI * 0.5 });
      } else {
        aoSpecs.push({ x: cx, y: 0.015, z: w.minZ - aoDepth * 0.5, sx: sx, sy: 1, sz: aoDepth, ry: Math.PI });
        aoSpecs.push({ x: cx, y: 0.015, z: w.maxZ + aoDepth * 0.5, sx: sx, sy: 1, sz: aoDepth, ry: 0 });
      }
    }

    const mergedWalls = trackGeo(mergeGeometries(wallGeos, false)!);
    wallGeos.forEach((g) => g.dispose());
    const wallMesh = new THREE.Mesh(mergedWalls, wallMat);
    wallMesh.name = "shell-walls";
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    shell.add(wallMesh);

    shell.add(makeInstanced(unitBox, concreteTrimMat, trimSpecs, true, true, "shell-coping-pilasters"));

    // Armored Sliding Blast Doors
    const doorGroup = new THREE.Group();
    doorGroup.name = "shell-doors";
    shell.add(doorGroup);
    for (const d of DOORS) {
      const span = d.gapMax - d.gapMin;
      const mid = (d.gapMin + d.gapMax) * 0.5;
      const sx = d.axis === "x" ? 0.28 : span;
      const sz = d.axis === "x" ? span : 0.28;
      const geo = trackGeo(addUv2(new THREE.BoxGeometry(sx, 3.4, sz)));
      const mesh = new THREE.Mesh(geo, gantrySteelMat);
      mesh.position.set(d.axis === "x" ? d.wall : mid, 1.7, d.axis === "x" ? mid : d.wall);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      doorGroup.add(mesh);
      doorMeshes.set(d.id, { mesh, closedY: 1.7 });
    }

    // Barricade Window Frames & Planks
    const barSpecs: TransformSpec[] = [];
    for (const b of BARRICADES) {
      const isX = b.axis === "x";
      for (let i = 0; i < 4; i++) {
        barSpecs.push({
          x: b.x,
          y: 0.75 + i * 0.42,
          z: b.z,
          sx: isX ? 0.14 : 2.15,
          sy: 0.18,
          sz: isX ? 2.15 : 0.14,
          rz: isX ? 0 : (i % 2 === 0 ? 0.04 : -0.03),
        });
      }
    }
    shell.add(makeInstanced(unitBox, crateMat, barSpecs, true, true, "shell-barricade-planks"));
  }

  // -------------------------------------------------------------------------
  // 2. FROZEN TARMAC PLAZA — Organic Snowdrifts, Floodlight Cones, Grit Props
  // -------------------------------------------------------------------------
  const tarmac = rooms.tarmac;

  // 2a. Irregular vertex-displaced wind-carved snowdrifts (ZERO smooth domes!)
  const driftDefs: Array<[number, number, number, number, number, number]> = [
    [-9.6, -9.2, 2.8, 1.9, 0.72, 0.25],
    [9.4, -9.4, 3.1, 2.0, 0.78, -0.35],
    [-9.8, 2.4, 2.1, 3.2, 0.68, 0.18],
    [9.6, 4.6, 2.2, 3.0, 0.74, -0.22],
    [-8.6, 9.8, 2.7, 1.8, 0.65, 0.42],
    [8.4, 9.6, 2.9, 1.9, 0.70, -0.30],
    [-2.4, -10.4, 2.3, 1.3, 0.48, 0.12],
    [5.8, -10.5, 2.5, 1.4, 0.52, -0.15],
    // Gantry apron corner drifts
    [-9.8, 31.4, 3.0, 2.2, 0.82, 0.3],
    [13.4, 14.5, 2.4, 2.6, 0.64, -0.4],
  ];
  const driftGeos = driftDefs.map(([x, z, rx, rz, h, a], idx) =>
    createWindSnowdriftGeometry(x, z, rx, rz, h, a, 100 + idx * 17),
  );
  const mergedDrifts = trackGeo(mergeGeometries(driftGeos, false)!);
  driftGeos.forEach((g) => g.dispose());
  const driftMesh = new THREE.Mesh(mergedDrifts, snowMat);
  driftMesh.name = "tarmac-wind-snowdrifts";
  driftMesh.castShadow = true;
  driftMesh.receiveShadow = true;
  tarmac.add(driftMesh);

  // 2b. Melted Slush Puddles reflecting Sky IBL & Sodium Floodlights
  const puddleSpecs: TransformSpec[] = [
    { x: -1.8, y: 0.018, z: -2.4, sx: 4.4, sy: 1, sz: 3.1, ry: 0.4 },
    { x: 3.2, y: 0.018, z: 1.4, sx: 3.8, sy: 1, sz: 2.9, ry: -0.6 },
    { x: -3.6, y: 0.018, z: 5.8, sx: 4.2, sy: 1, sz: 2.6, ry: 0.9 },
    { x: 1.2, y: 0.018, z: 8.6, sx: 3.5, sy: 1, sz: 2.4, ry: -0.2 },
    { x: -4.2, y: 0.018, z: -7.5, sx: 3.2, sy: 1, sz: 2.2, ry: 1.1 },
    { x: 6.2, y: 0.018, z: -4.2, sx: 3.6, sy: 1, sz: 2.5, ry: -0.8 },
    // Gantry wet apron puddles
    { x: -6.4, y: 0.018, z: 18.2, sx: 4.6, sy: 1, sz: 3.2, ry: 0.3 },
    { x: 10.2, y: 0.018, z: 22.4, sx: 4.0, sy: 1, sz: 3.0, ry: -0.5 },
  ];
  tarmac.add(makeInstanced(unitPlane, puddleMat, puddleSpecs, false, true, "tarmac-slush-puddles"));

  // 2c. Stenciled Weathered Military Crates (matching PROPS[0] & PROPS[1] AABBs!)
  const crateSpecs: TransformSpec[] = [
    // Primary tarmac cover crates (PROPS[0] & PROPS[1])
    { x: -5.8, y: 0.72, z: -4.4, sx: 1.96, sy: 1.44, sz: 1.96 },
    { x: 5.8, y: 0.72, z: 4.4, sx: 1.96, sy: 1.44, sz: 1.96 },
    // Stacked smaller ordnance boxes beside them (decorative, tucked tight)
    { x: -5.8, y: 1.72, z: -4.5, sx: 1.15, sy: 0.58, sz: 1.1, ry: 0.22 },
    { x: 5.7, y: 1.72, z: 4.3, sx: 1.1, sy: 0.58, sz: 1.15, ry: -0.18 },
    // Gantry perimeter crates
    { x: -10.2, y: 0.55, z: 24.0, sx: 1.4, sy: 1.1, sz: 1.4, ry: 0.08 },
    { x: -10.1, y: 0.48, z: 25.6, sx: 1.1, sy: 0.96, sz: 1.1, ry: -0.15 },
  ];
  tarmac.add(makeInstanced(unitBox, crateMat, crateSpecs, true, true, "tarmac-military-crates"));

  // Contact AO under crates
  for (const c of crateSpecs.slice(0, 2)) {
    aoSpecs.push({ x: c.x, y: 0.016, z: c.z + c.sz * 0.5 + 0.34, sx: c.sx + 0.5, sy: 1, sz: 0.7, ry: 0 });
    aoSpecs.push({ x: c.x, y: 0.016, z: c.z - c.sz * 0.5 - 0.34, sx: c.sx + 0.5, sy: 1, sz: 0.7, ry: Math.PI });
  }

  // 2d. Industrial Floodlight Masts + Volumetric Sodium-Amber Cones + Ground Light Pools
  const mastCoords: Array<[number, number, number]> = [
    [-10.2, -10.0, 0.78],
    [10.2, -10.0, -0.78],
    [-10.2, 10.0, 2.35],
    [10.2, 10.0, -2.35],
  ];
  const mastPoleSpecs: TransformSpec[] = [];
  const mastBulbSpecs: TransformSpec[] = [];
  const lightPoolSpecs: TransformSpec[] = [];

  const coneGeo = trackGeo(new THREE.ConeGeometry(4.4, 9.2, 18, 1, true));
  coneGeo.translate(0, -4.6, 0);

  for (const [mx, mz, yaw] of mastCoords) {
    // Concrete base plinth + tubular mast + cross-arm hood
    mastPoleSpecs.push({ x: mx, y: 0.45, z: mz, sx: 0.72, sy: 0.9, sz: 0.72 });
    mastPoleSpecs.push({ x: mx, y: 4.5, z: mz, sx: 0.24, sy: 8.2, sz: 0.24 });
    mastPoleSpecs.push({ x: mx, y: 8.65, z: mz, sx: 1.5, sy: 0.22, sz: 0.44, ry: yaw });
    mastBulbSpecs.push({ x: mx, y: 8.50, z: mz, sx: 1.32, sy: 0.14, sz: 0.34, ry: yaw });

    // Volumetric sodium-amber beam cone aimed inward toward plaza center
    const cone = new THREE.Mesh(coneGeo, volSodiumMat);
    cone.position.set(mx, 8.45, mz);
    const toCenter = new THREE.Vector3(-mx * 0.42, -8.45, -mz * 0.42).normalize();
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), toCenter);
    cone.name = "sodium-volumetric-cone";
    tarmac.add(cone);

    // Warm ground pool where the sodium floodlight hits the icy asphalt
    lightPoolSpecs.push({ x: mx * 0.56, y: 0.022, z: mz * 0.56, sx: 9.2, sy: 1, sz: 9.2 });
  }
  tarmac.add(makeInstanced(unitBox, gantrySteelMat, mastPoleSpecs, true, true, "tarmac-floodlight-masts"));
  tarmac.add(makeInstanced(unitBox, sodiumBulbMat, mastBulbSpecs, false, false, "tarmac-floodlight-bulbs"));

  // 2e. Recessed Caged Runway Approach Lights (NO floating yellow cubes!)
  const runwayCageSpecs: TransformSpec[] = [];
  const runwayDomeSpecs: TransformSpec[] = [];
  for (let z = -8.5; z <= 9.5; z += 4.5) {
    for (const x of [-3.6, 3.6]) {
      runwayCageSpecs.push({ x, y: 0.09, z, sx: 0.38, sy: 0.18, sz: 0.38 });
      runwayDomeSpecs.push({ x, y: 0.20, z, sx: 0.20, sy: 0.14, sz: 0.20 });
      lightPoolSpecs.push({ x, y: 0.021, z, sx: 2.2, sy: 1, sz: 2.2 });
    }
  }
  tarmac.add(makeInstanced(unitBox, darkMetalMat, runwayCageSpecs, true, true, "tarmac-runway-cages"));
  tarmac.add(makeInstanced(unitCyl, sodiumBulbMat, runwayDomeSpecs, false, false, "tarmac-runway-domes"));
  tarmac.add(makeInstanced(unitPlane, lightPoolMat, lightPoolSpecs, false, false, "tarmac-light-pools"));

  // 2f. Faded Yellow Taxiway Markings
  const stripeSpecs: TransformSpec[] = [
    { x: 0, y: 0.017, z: -2.0, sx: 0.24, sy: 0.01, sz: 14.0 },
    { x: 0, y: 0.017, z: 9.6, sx: 6.4, sy: 0.01, sz: 0.24 },
    { x: -3.2, y: 0.017, z: 10.6, sx: 0.22, sy: 0.01, sz: 2.2 },
    { x: 3.2, y: 0.017, z: 10.6, sx: 0.22, sy: 0.01, sz: 2.2 },
  ];
  tarmac.add(makeInstanced(unitBox, hazardYellowMat, stripeSpecs, false, true, "tarmac-taxiway-stripes"));

  // 2g. Storytelling Grit: Frozen Oil Drums, Sandbags, Rubble, Cables, Banners, Blood
  const drumSpecs: TransformSpec[] = [
    { x: -7.6, y: 0.48, z: -4.2, sx: 0.62, sy: 0.96, sz: 0.62 },
    { x: -7.0, y: 0.48, z: -5.1, sx: 0.62, sy: 0.96, sz: 0.62 },
    { x: -8.2, y: 0.31, z: -3.5, sx: 0.62, sy: 0.96, sz: 0.62, rx: Math.PI * 0.5, ry: 0.6 }, // Tipped drum
    { x: 7.5, y: 0.48, z: 3.6, sx: 0.62, sy: 0.96, sz: 0.62 },
    { x: 7.8, y: 0.48, z: 4.5, sx: 0.62, sy: 0.96, sz: 0.62 },
    { x: -4.8, y: 0.48, z: 10.4, sx: 0.62, sy: 0.96, sz: 0.62 },
    { x: 4.9, y: 0.48, z: 10.5, sx: 0.62, sy: 0.96, sz: 0.62 },
    // Gantry & Silo drums
    { x: -8.4, y: 0.48, z: 15.2, sx: 0.62, sy: 0.96, sz: 0.62 },
    { x: -7.7, y: 0.31, z: 15.9, sx: 0.62, sy: 0.96, sz: 0.62, rx: Math.PI * 0.5, ry: -0.4 },
    { x: 14.4, y: 0.48, z: -6.2, sx: 0.62, sy: 0.96, sz: 0.62 },
  ];
  tarmac.add(makeInstanced(unitCyl, rustedDrumRedMat, drumSpecs, true, true, "voron-oil-drums"));

  // Sandbag barricades stacked around tarmac cover & gantry approach
  const sandbagGeo = trackGeo(new THREE.SphereGeometry(0.36, 10, 7));
  sandbagGeo.scale(1.35, 0.52, 0.78);
  const sandbagSpecs: TransformSpec[] = [];
  const addSandbagWall = (bx: number, bz: number, count: number, yaw: number) => {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < count - row; i++) {
        const off = (i - (count - 1 - row) * 0.5) * 0.76;
        sandbagSpecs.push({
          x: bx + off * cos,
          y: 0.18 + row * 0.28,
          z: bz + off * sin,
          sx: 1,
          sy: 1,
          sz: 1,
          ry: yaw + (i % 2 === 0 ? 0.08 : -0.07),
        });
      }
    }
  };
  addSandbagWall(-4.2, -5.8, 4, 0.35);
  addSandbagWall(4.4, 6.2, 4, -0.4);
  addSandbagWall(-4.5, 11.1, 3, 0.12);
  addSandbagWall(4.6, 11.1, 3, -0.14);
  tarmac.add(makeInstanced(sandbagGeo, sandbagMat, sandbagSpecs, true, true, "voron-sandbags"));

  // Fallen concrete rubble chunks along wall bases
  const rubbleGeo = trackGeo(new THREE.DodecahedronGeometry(0.26, 0));
  const rubbleSpecs: TransformSpec[] = [
    { x: -10.8, y: 0.14, z: -6.2, sx: 1.4, sy: 0.7, sz: 1.1, ry: 0.4 },
    { x: -10.4, y: 0.10, z: -5.6, sx: 0.8, sy: 0.5, sz: 0.9, ry: 1.2 },
    { x: 10.6, y: 0.15, z: -7.1, sx: 1.5, sy: 0.8, sz: 1.2, ry: -0.5 },
    { x: 10.2, y: 0.10, z: 7.4, sx: 1.1, sy: 0.6, sz: 0.9, ry: 0.8 },
    { x: -6.4, y: 0.12, z: 10.8, sx: 1.3, sy: 0.6, sz: 1.0, ry: -0.9 },
    { x: 6.5, y: 0.12, z: 10.9, sx: 1.2, sy: 0.7, sz: 1.1, ry: 0.3 },
    { x: -5.2, y: 0.14, z: 16.4, sx: 1.5, sy: 0.75, sz: 1.2, ry: 1.1 },
    { x: 9.2, y: 0.14, z: 18.8, sx: 1.4, sy: 0.65, sz: 1.1, ry: -0.7 },
    { x: -8.6, y: 0.13, z: 27.6, sx: 1.6, sy: 0.8, sz: 1.3, ry: 0.5 },
    { x: 11.4, y: 0.13, z: 28.4, sx: 1.3, sy: 0.7, sz: 1.0, ry: -1.2 },
  ];
  tarmac.add(makeInstanced(rubbleGeo, concreteTrimMat, rubbleSpecs, true, true, "voron-rubble"));

  // Heavy insulated cables snaking across the frozen tarmac (merged TubeGeometry -> 1 draw call!)
  const cablePaths: THREE.Vector3[][] = [
    [
      new THREE.Vector3(-10.2, 0.08, -9.8),
      new THREE.Vector3(-7.4, 0.06, -7.2),
      new THREE.Vector3(-4.2, 0.05, -2.5),
      new THREE.Vector3(-2.6, 0.05, 4.4),
      new THREE.Vector3(-3.0, 0.06, 11.2),
      new THREE.Vector3(-2.8, 0.08, 17.8),
    ],
    [
      new THREE.Vector3(10.2, 0.08, 9.8),
      new THREE.Vector3(7.2, 0.06, 8.2),
      new THREE.Vector3(4.5, 0.05, 11.4),
      new THREE.Vector3(6.4, 0.06, 17.8),
    ],
    [
      new THREE.Vector3(10.2, 0.08, -9.8),
      new THREE.Vector3(8.0, 0.05, -5.2),
      new THREE.Vector3(6.8, 0.05, 2.8),
    ],
  ];
  const cableGeos = cablePaths.map((pts) => {
    const curve = new THREE.CatmullRomCurve3(pts);
    return new THREE.TubeGeometry(curve, 24, 0.055, 6, false);
  });
  const mergedCables = trackGeo(mergeGeometries(cableGeos, false)!);
  cableGeos.forEach((g) => g.dispose());
  const cableMesh = new THREE.Mesh(mergedCables, cableMat);
  cableMesh.name = "tarmac-power-cables";
  cableMesh.castShadow = true;
  tarmac.add(cableMesh);

  // Blood smears & drag trails on snow/tarmac (Zombies survival storytelling!)
  const bloodSpecs: TransformSpec[] = [
    { x: -3.2, y: 0.024, z: -4.8, sx: 2.8, sy: 1, sz: 1.7, ry: 0.45 },
    { x: -1.6, y: 0.024, z: -1.2, sx: 2.6, sy: 1, sz: 1.5, ry: -0.35 },
    { x: 2.8, y: 0.024, z: 3.6, sx: 2.1, sy: 1, sz: 1.3, ry: -0.75 },
    { x: -0.6, y: 0.024, z: 10.2, sx: 2.6, sy: 1, sz: 1.6, ry: 1.25 },
    { x: -5.4, y: 0.024, z: 17.4, sx: 2.2, sy: 1, sz: 1.4, ry: 0.2 },
    { x: 6.4, y: 0.024, z: 24.8, sx: 1.9, sy: 1, sz: 1.3, ry: -0.4 },
  ];
  tarmac.add(makeInstanced(unitPlane, bloodMat, bloodSpecs, false, true, "voron-blood-smears"));

  // Tattered Soviet Warning Banners & Caution Tape (wavy cloth planes)
  const makeWavyBannerGeo = (w: number, h: number): THREE.BufferGeometry => {
    const g = new THREE.PlaneGeometry(w, h, 10, 3);
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const billow = Math.sin(x * 1.9) * 0.12 * (0.5 - y / h);
      pos.setZ(i, billow);
    }
    g.computeVertexNormals();
    return trackGeo(g);
  };
  const bannerGeo = makeWavyBannerGeo(4.8, 1.15);
  const bannerSpecs: Array<[number, number, number, number]> = [
    [-6.2, 3.35, 11.72, Math.PI],
    [6.2, 3.35, 11.72, Math.PI],
    [2.0, 9.15, 18.42, Math.PI], // Faces south toward Tarmac Plaza
    [-2.95, 7.6, 23.0, -Math.PI * 0.5], // Faces west toward Gantry camera!
  ];
  for (const [bx, by, bz, ry] of bannerSpecs) {
    const bm = new THREE.Mesh(bannerGeo, bannerMat);
    bm.position.set(bx, by, bz);
    bm.rotation.y = ry;
    bm.castShadow = true;
    tarmac.add(bm);
  }

  // Caution tape strips strung across tarmac barricades
  const tapeSpecs: TransformSpec[] = [
    { x: -5.2, y: 1.05, z: -6.2, sx: 3.4, sy: 0.12, sz: 0.02, ry: 0.35 },
    { x: 5.0, y: 1.05, z: 6.5, sx: 3.2, sy: 0.12, sz: 0.02, ry: -0.4 },
    { x: -2.6, y: 1.12, z: 18.7, sx: 2.8, sy: 0.12, sz: 0.02, ry: 0.05 },
  ];
  tarmac.add(makeInstanced(unitBox, tapeMat, tapeSpecs, false, false, "voron-caution-tape"));

  // -------------------------------------------------------------------------
  // 3. LAUNCH GANTRY BAY — Detailed Voron-7 Rocket, Rusted Lattice & Blast Trench
  // -------------------------------------------------------------------------
  const gantry = rooms.gantry;
  const rx = THRUSTER_BLAST_ZONE.nozzleX; // 2.0
  const rz = THRUSTER_BLAST_ZONE.nozzleZ; // 23.0

  // 3a. Scorched Blast Trench + Steel Flame-Deflector Vanes + Hazard Curb
  const trenchMesh = new THREE.Mesh(trackGeo(addUv2(new THREE.BoxGeometry(7.2, 0.12, 6.4))), scorchedMat);
  trenchMesh.position.set(rx, 0.03, rz);
  trenchMesh.receiveShadow = true;
  trenchMesh.name = "gantry-scorched-trench";
  gantry.add(trenchMesh);

  const curbSpecs: TransformSpec[] = [
    { x: rx, y: 0.18, z: rz - 3.3, sx: 7.6, sy: 0.28, sz: 0.32 },
    { x: rx, y: 0.18, z: rz + 3.3, sx: 7.6, sy: 0.28, sz: 0.32 },
    { x: rx - 3.7, y: 0.18, z: rz, sx: 0.32, sy: 0.28, sz: 6.8 },
    { x: rx + 3.7, y: 0.18, z: rz, sx: 0.32, sy: 0.28, sz: 6.8 },
    // Steel flame-deflector vanes inside trench
    { x: rx - 1.4, y: 0.24, z: rz, sx: 0.14, sy: 0.38, sz: 4.8, rz: 0.35 },
    { x: rx + 1.4, y: 0.24, z: rz, sx: 0.14, sy: 0.38, sz: 4.8, rz: -0.35 },
  ];
  gantry.add(makeInstanced(unitBox, hazardYellowMat, curbSpecs.slice(0, 4), true, true, "gantry-trench-curb"));
  gantry.add(makeInstanced(unitBox, gantrySteelMat, curbSpecs.slice(4), true, true, "gantry-deflector-vanes"));

  // 3b. Voron-7 Multi-Stage Rocket (Chipped Painted Fuselage PBR + Boosters + Umbilicals)
  const rocketGroup = new THREE.Group();
  rocketGroup.name = "gantry-voron7-rocket";
  rocketGroup.position.set(rx, 0, rz);
  gantry.add(rocketGroup);

  const rocketParts: THREE.BufferGeometry[] = [];
  // Core stage fuselage
  const coreStage = addUv2(new THREE.CylinderGeometry(1.08, 1.24, 10.6, 20));
  coreStage.translate(0, 10.8, 0);
  rocketParts.push(coreStage);

  // Tapered nosecone fairing
  const fairing = addUv2(new THREE.ConeGeometry(1.08, 3.6, 20));
  fairing.translate(0, 17.9, 0);
  rocketParts.push(fairing);

  // Escape tower spire
  const spire = addUv2(new THREE.CylinderGeometry(0.11, 0.18, 2.2, 10));
  spire.translate(0, 20.6, 0);
  rocketParts.push(spire);

  // 4 Soyuz-style tapered strap-on boosters
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) * 0.5 + Math.PI * 0.25;
    const bx = Math.cos(a) * 1.56;
    const bz = Math.sin(a) * 1.56;
    const bBody = addUv2(new THREE.CylinderGeometry(0.36, 0.56, 6.2, 14));
    bBody.translate(bx, 8.6, bz);
    rocketParts.push(bBody);
    const bNose = addUv2(new THREE.ConeGeometry(0.36, 1.35, 14));
    bNose.translate(bx, 12.35, bz);
    rocketParts.push(bNose);
  }

  const mergedRocket = trackGeo(mergeGeometries(rocketParts, false)!);
  rocketParts.forEach((g) => g.dispose());
  const rocketMesh = new THREE.Mesh(mergedRocket, rocketMat);
  rocketMesh.castShadow = true;
  rocketMesh.receiveShadow = true;
  rocketGroup.add(rocketMesh);

  // Incandescent ribbed thruster bell nozzle
  const nozzleMesh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.86, 1.48, 2.1, 20)), nozzleGlowMat);
  nozzleMesh.position.set(0, 4.75, 0);
  nozzleMesh.castShadow = true;
  rocketGroup.add(nozzleMesh);

  // Animated Thruster Ignition Blast Plume (multi-layer additive core + outer + ground shockwave)
  const blastPlumeGroup = new THREE.Group();
  blastPlumeGroup.name = "gantry-blast-plume";
  blastPlumeGroup.position.set(rx, 0, rz);
  gantry.add(blastPlumeGroup);

  const corePlume = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.65, 1.85, 4.6, 18, 1, true)), blastCoreMat);
  corePlume.position.set(0, 2.35, 0);
  blastPlumeGroup.add(corePlume);

  const outerPlume = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.05, 3.15, 4.8, 18, 1, true)), blastOuterMat);
  outerPlume.position.set(0, 2.30, 0);
  blastPlumeGroup.add(outerPlume);

  const shockRing = new THREE.Mesh(trackGeo(new THREE.RingGeometry(0.6, 3.6, 24)), blastOuterMat);
  shockRing.rotation.x = -Math.PI * 0.5;
  shockRing.position.set(0, 0.14, 0);
  blastPlumeGroup.add(shockRing);

  // 3c. Rusted Steel Gantry Tower w/ Bolted Flange Plates, X-Bracing & Umbilical Arms
  const pierCoords: Array<[number, number]> = [
    [-2.7, 18.7],
    [6.7, 18.7],
    [-2.7, 27.3],
    [6.7, 27.3],
  ];
  const gantrySteelSpecs: TransformSpec[] = [];
  const gantryConcreteSpecs: TransformSpec[] = [];
  const gantryHalogenSpecs: TransformSpec[] = [];
  const sirenSpecs: TransformSpec[] = [];

  for (const [px, pz] of pierCoords) {
    // Heavy concrete pier plinth (matches PROPS AABBs!)
    gantryConcreteSpecs.push({ x: px, y: 1.1, z: pz, sx: 1.8, sy: 2.2, sz: 1.8 });
    // Bolted steel baseplate + main vertical I-column
    gantrySteelSpecs.push({ x: px, y: 2.28, z: pz, sx: 1.35, sy: 0.18, sz: 1.35 });
    gantrySteelSpecs.push({ x: px, y: 10.6, z: pz, sx: 0.58, sy: 16.8, sz: 0.58 });
    // Flange collar rings at each deck level
    for (const ly of [5.8, 10.2, 14.6, 18.6]) {
      gantrySteelSpecs.push({ x: px, y: ly, z: pz, sx: 0.86, sy: 0.24, sz: 0.86 });
    }
    // Red warning siren beacons on each pier
    sirenSpecs.push({ x: px + (px < rx ? 0.65 : -0.65), y: 2.42, z: pz + (pz < rz ? 0.65 : -0.65), sx: 0.26, sy: 0.32, sz: 0.26 });

    // Contact AO around each gantry pier
    aoSpecs.push({ x: px, y: 0.016, z: pz - 1.25, sx: 2.2, sy: 1, sz: 0.72, ry: Math.PI });
    aoSpecs.push({ x: px, y: 0.016, z: pz + 1.25, sx: 2.2, sy: 1, sz: 0.72, ry: 0 });
  }

  // Horizontal deck girders, catwalk rails & diagonal X-bracing
  for (const ly of [5.8, 10.2, 14.6, 18.6]) {
    // North & South beams (along X)
    gantrySteelSpecs.push({ x: rx, y: ly, z: 18.7, sx: 9.6, sy: 0.42, sz: 0.38 });
    gantrySteelSpecs.push({ x: rx, y: ly, z: 27.3, sx: 9.6, sy: 0.42, sz: 0.38 });
    // East & West beams (along Z)
    gantrySteelSpecs.push({ x: -2.7, y: ly, z: rz, sx: 0.38, sy: 0.42, sz: 8.8 });
    gantrySteelSpecs.push({ x: 6.7, y: ly, z: rz, sx: 0.38, sy: 0.42, sz: 8.8 });

    // Diagonal cross-braces on lower 3 tiers
    if (ly < 18.0) {
      gantrySteelSpecs.push({ x: rx, y: ly - 2.1, z: 18.7, sx: 10.2, sy: 0.20, sz: 0.20, rz: 0.42 });
      gantrySteelSpecs.push({ x: rx, y: ly - 2.1, z: 27.3, sx: 10.2, sy: 0.20, sz: 0.20, rz: -0.42 });
      gantrySteelSpecs.push({ x: -2.7, y: ly - 2.1, z: rz, sx: 0.20, sy: 0.20, sz: 9.4, rx: 0.44 });
      gantrySteelSpecs.push({ x: 6.7, y: ly - 2.1, z: rz, sx: 0.20, sy: 0.20, sz: 9.4, rx: -0.44 });
    }
  }

  // Umbilical fuel swing-arms connecting tower to Voron-7 fuselage
  gantrySteelSpecs.push({ x: -0.6, y: 11.4, z: rz, sx: 3.4, sy: 0.32, sz: 0.48 });
  gantrySteelSpecs.push({ x: 4.6, y: 14.2, z: rz, sx: 3.4, sy: 0.28, sz: 0.42 });

  // High-bay halogen lights on gantry crossbeams
  gantryHalogenSpecs.push({ x: rx, y: 14.3, z: 18.7, sx: 3.4, sy: 0.18, sz: 0.28 });
  gantryHalogenSpecs.push({ x: rx, y: 14.3, z: 27.3, sx: 3.4, sy: 0.18, sz: 0.28 });
  gantryHalogenSpecs.push({ x: -2.7, y: 10.0, z: rz, sx: 0.28, sy: 0.18, sz: 3.0 });
  gantryHalogenSpecs.push({ x: 6.7, y: 10.0, z: rz, sx: 0.28, sy: 0.18, sz: 3.0 });

  gantry.add(makeInstanced(unitBox, concreteTrimMat, gantryConcreteSpecs, true, true, "gantry-piers"));
  gantry.add(makeInstanced(unitBox, gantrySteelMat, gantrySteelSpecs, true, true, "gantry-steel-truss"));
  gantry.add(makeInstanced(unitBox, halogenMat, gantryHalogenSpecs, false, false, "gantry-halogens"));
  gantry.add(makeInstanced(unitCyl, sirenMat, sirenSpecs, false, false, "gantry-sirens"));

  // Volumetric halogen beam down onto the rocket fuselage
  const gantryCone = new THREE.Mesh(coneGeo, volHalogenMat);
  gantryCone.position.set(rx, 14.2, 18.9);
  gantryCone.rotation.x = -0.35;
  gantry.add(gantryCone);

  // -------------------------------------------------------------------------
  // 4. FUEL SILO DEPOT, CRYO SUBSTATION, RADAR, TELEMETRY & SECRET BUNKER
  // -------------------------------------------------------------------------
  // 4a. Fuel Silo Depot: Twin towering LOX tanks + insulated manifold pipes
  const silo = rooms.silo;
  const siloTankSpecs: TransformSpec[] = [
    { x: 19.0, y: 4.1, z: -3.0, sx: 4.2, sy: 7.4, sz: 4.2 },
    { x: 25.0, y: 4.1, z: 3.0, sx: 4.2, sy: 7.4, sz: 4.2 },
  ];
  silo.add(makeInstanced(unitCyl, rocketMat, siloTankSpecs, true, true, "silo-lox-tanks"));
  const siloPipeSpecs: TransformSpec[] = [
    { x: 19.0, y: 6.8, z: 3.5, sx: 0.42, sy: 13.0, sz: 0.42, rx: Math.PI * 0.5 },
    { x: 25.0, y: 6.8, z: 6.8, sx: 0.42, sy: 7.2, sz: 0.42, rx: Math.PI * 0.5 },
    { x: 19.0, y: 0.35, z: -3.0, sx: 4.9, sy: 0.7, sz: 4.9 },
    { x: 25.0, y: 0.35, z: 3.0, sx: 4.9, sy: 0.7, sz: 4.9 },
  ];
  silo.add(makeInstanced(unitBox, gantrySteelMat, siloPipeSpecs, true, true, "silo-plinths-pipes"));

  // 4b. Cryo-Pump Substation: Compressor skids & power switch panel
  const cryo = rooms.cryo;
  const cryoSpecs: TransformSpec[] = [
    { x: 20.6, y: 1.0, z: 17.8, sx: 3.1, sy: 2.0, sz: 3.1 },
    { x: 25.9, y: 1.0, z: 17.2, sx: 2.9, sy: 2.0, sz: 3.1 },
    { x: 28.4, y: 1.4, z: 22.0, sx: 0.8, sy: 2.4, sz: 1.6 },
  ];
  cryo.add(makeInstanced(unitBox, gantrySteelMat, cryoSpecs, true, true, "cryo-compressors"));

  // 4c. Radar Control Room + Exterior Spinning Parabolic Radar Dish
  const radar = rooms.radar;
  const radarConsole = new THREE.Mesh(trackGeo(addUv2(new THREE.BoxGeometry(4.8, 1.15, 3.2))), gantrySteelMat);
  radarConsole.position.set(-20.5, 0.58, 0.5);
  radarConsole.castShadow = true;
  radarConsole.receiveShadow = true;
  radar.add(radarConsole);

  const radarScope = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.68, 0.68, 0.12, 18)), radarScreenMat);
  radarScope.position.set(-20.5, 1.22, 0.5);
  radar.add(radarScope);

  // Exterior spinning parabolic radar dish
  const radarTower = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.75, 1.15, 6.2, 14)), concreteTrimMat);
  radarTower.position.set(-33.5, 3.1, 1.0);
  radarTower.castShadow = true;
  radar.add(radarTower);

  const radarDishPivot = new THREE.Group();
  radarDishPivot.position.set(-33.5, 6.4, 1.0);
  radar.add(radarDishPivot);
  const dishMesh = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(2.6, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.42)),
    rocketMat,
  );
  dishMesh.rotation.x = Math.PI * 0.68;
  dishMesh.castShadow = true;
  radarDishPivot.add(dishMesh);

  // 4d. Telemetry Archive: Magnetic tape mainframe banks
  const telemetry = rooms.telemetry;
  const tapeBankSpecs: TransformSpec[] = [
    { x: -23.0, y: 1.35, z: 17.3, sx: 2.3, sy: 2.7, sz: 4.1 },
    { x: -17.0, y: 1.35, z: 17.3, sx: 2.3, sy: 2.7, sz: 4.1 },
  ];
  telemetry.add(makeInstanced(unitBox, darkMetalMat, tapeBankSpecs, true, true, "telemetry-tape-banks"));

  // 4e. Secret Ignition Bunker: Vault ribs & Resonator pedestal
  const secret = rooms.secret;
  const secretSpecs: TransformSpec[] = [
    { x: -20.0, y: 0.75, z: 30.8, sx: 2.6, sy: 1.5, sz: 2.6 },
    { x: -20.0, y: 4.2, z: 27.5, sx: 15.2, sy: 0.45, sz: 0.55 },
    { x: -20.0, y: 4.2, z: 31.0, sx: 15.2, sy: 0.45, sz: 0.55 },
    { x: -20.0, y: 4.2, z: 34.0, sx: 15.2, sy: 0.45, sz: 0.55 },
  ];
  secret.add(makeInstanced(unitBox, gantrySteelMat, secretSpecs, true, true, "secret-bunker-ribs"));
  const cradleOrb = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.42, 0)), glyphGlowMat);
  cradleOrb.position.set(-20.0, 2.05, 30.8);
  secret.add(cradleOrb);

  // Station indicator beacons (wallbuys/perks/glyphs/power) batched into 1 InstancedMesh
  const stationSpecs: TransformSpec[] = STATIONS.filter((st) => st.kind !== "wallbuy").map((st) => ({
    x: st.x,
    y: 1.35,
    z: st.z,
    sx: 0.42,
    sy: 0.72,
    sz: 0.42,
  }));
  tarmac.add(makeInstanced(unitBox, darkMetalMat, stationSpecs, true, true, "voron-station-housings"));

  // Commit all contact-shadow AO strips in 1 single InstancedMesh!
  root.add(makeInstanced(unitPlane, aoStripMat, aoSpecs, false, false, "voron-contact-ao-strips"));

  // -------------------------------------------------------------------------
  // 5. ORGANIC FEATHERY SNOWFALL + RISING CRYO STEAM WISPS (NO SQUARE POINTS!)
  // -------------------------------------------------------------------------
  const snowPreset = VORON_ATMOSPHERE_PRESET.snowfall;
  const maxSnow = snowPreset.particleCountHigh;
  const snowPositions = new Float32Array(maxSnow * 3);
  const snowSeeds = new Float32Array(maxSnow);

  const bnd = snowPreset.bounds;
  for (let i = 0; i < maxSnow; i++) {
    const s1 = Math.sin(i * 12.9898 + 1.23) * 43758.5453;
    const s2 = Math.sin(i * 78.233 + 4.56) * 43758.5453;
    const s3 = Math.sin(i * 39.425 + 7.89) * 43758.5453;
    const rx0 = s1 - Math.floor(s1);
    const ry0 = s2 - Math.floor(s2);
    const rz0 = s3 - Math.floor(s3);
    snowPositions[i * 3] = bnd.minX + rx0 * (bnd.maxX - bnd.minX);
    snowPositions[i * 3 + 1] = bnd.minY + ry0 * (bnd.maxY - bnd.minY);
    snowPositions[i * 3 + 2] = bnd.minZ + rz0 * (bnd.maxZ - bnd.minZ);
    snowSeeds[i] = rx0 * 6.283;
  }

  const snowGeo = trackGeo(new THREE.BufferGeometry());
  snowGeo.setAttribute("position", new THREE.BufferAttribute(snowPositions, 3));
  const snowPointsMat = trackMat(
    new THREE.PointsMaterial({
      color: 0xe6f3ff,
      map: tex.snowflakeSprite,
      size: 0.34,
      transparent: true,
      opacity: 0.78,
      alphaTest: 0.01,
      depthWrite: false,
      sizeAttenuation: true,
    }),
  );
  const snowPoints = new THREE.Points(snowGeo, snowPointsMat);
  snowPoints.name = "voron-feathery-snowfall";
  snowPoints.visible = includeSnow;
  root.add(snowPoints);

  // Rising Cryo Steam Wisps around Rocket Umbilical, Fuel Silo & Cryo Substation
  const steamVents: Array<[number, number, number]> = [
    [rx - 1.5, 5.2, rz - 0.8],
    [rx + 1.5, 6.0, rz + 0.6],
    [rx, 1.0, rz - 2.6],
    [19.0, 2.2, -0.4],
    [20.6, 2.4, 17.8],
  ];
  const steamCount = 48;
  const steamPositions = new Float32Array(steamCount * 3);
  const steamPhase = new Float32Array(steamCount);
  for (let i = 0; i < steamCount; i++) {
    const v = steamVents[i % steamVents.length];
    const p = (i / steamCount) % 1;
    steamPhase[i] = p;
    steamPositions[i * 3] = v[0] + Math.sin(i * 2.1) * 0.6;
    steamPositions[i * 3 + 1] = v[1] + p * 4.5;
    steamPositions[i * 3 + 2] = v[2] + Math.cos(i * 1.7) * 0.6;
  }
  const steamGeo = trackGeo(new THREE.BufferGeometry());
  steamGeo.setAttribute("position", new THREE.BufferAttribute(steamPositions, 3));
  const steamPointsMat = trackMat(
    new THREE.PointsMaterial({
      color: 0xd4ecff,
      map: tex.steamSprite,
      size: 2.8,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      sizeAttenuation: true,
    }),
  );
  const steamPoints = new THREE.Points(steamGeo, steamPointsMat);
  steamPoints.name = "voron-cryo-steam";
  root.add(steamPoints);

  // -------------------------------------------------------------------------
  // 6. DETAIL PRESETS, THRUSTER BLAST STATE MACHINE & ANIMATION UPDATE
  // -------------------------------------------------------------------------
  function applyDetail(detail: QualityPreset): void {
    currentDetail = detail;
    const count =
      detail === "low"
        ? snowPreset.particleCountLow
        : detail === "balanced"
          ? snowPreset.particleCountBalanced
          : snowPreset.particleCountHigh;
    snowGeo.setDrawRange(0, count);
  }
  applyDetail(currentDetail);

  let blastPhase: ThrusterPhase = "idle";
  let blastPhaseTime = 0;

  function currentPhaseDuration(phase: ThrusterPhase): number {
    if (phase === "warning") return THRUSTER_BLAST_ZONE.warningSeconds;
    if (phase === "firing") return THRUSTER_BLAST_ZONE.blastSeconds;
    if (phase === "cooldown") return THRUSTER_BLAST_ZONE.cooldownSeconds;
    return Math.max(
      1,
      THRUSTER_BLAST_ZONE.cycleSeconds -
        THRUSTER_BLAST_ZONE.warningSeconds -
        THRUSTER_BLAST_ZONE.blastSeconds -
        THRUSTER_BLAST_ZONE.cooldownSeconds,
    );
  }

  function advanceBlast(dt: number, forcePhase?: ThrusterPhase): ThrusterBlastState {
    if (forcePhase) {
      blastPhase = forcePhase;
      blastPhaseTime = currentPhaseDuration(forcePhase) * 0.5;
    } else if (enableAutoBlastCycle) {
      blastPhaseTime += Math.max(0, dt);
      const dur = currentPhaseDuration(blastPhase);
      if (blastPhaseTime >= dur) {
        blastPhaseTime -= dur;
        if (blastPhase === "idle") blastPhase = "warning";
        else if (blastPhase === "warning") blastPhase = "firing";
        else if (blastPhase === "firing") blastPhase = "cooldown";
        else blastPhase = "idle";
      }
    }

    const dur = currentPhaseDuration(blastPhase);
    const intensity =
      blastPhase === "firing"
        ? 1.0
        : blastPhase === "warning"
          ? 0.25 + 0.25 * Math.sin(blastPhaseTime * 8)
          : blastPhase === "cooldown"
            ? Math.max(0, 1 - blastPhaseTime / dur) * 0.45
            : 0;
    const sirenPulse =
      blastPhase === "warning" || blastPhase === "firing"
        ? 0.5 + 0.5 * Math.sin(blastPhaseTime * 11)
        : 0.1;

    return {
      phase: blastPhase,
      phaseTime: blastPhaseTime,
      phaseDuration: dur,
      intensity,
      sirenPulse,
      killsZombies: blastPhase === "firing",
    };
  }

  function triggerIgnitionBlast(): void {
    blastPhase = "warning";
    blastPhaseTime = 0;
  }

  function getIgnitionState(): ThrusterBlastState {
    return advanceBlast(0);
  }

  function update(dt: number, elapsed: number, state: VoronAnimationState): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const blast = advanceBlast(safeDt, state.forceBlastPhase);

    // Doors open/close smoothly
    const openIds = state.openDoorIds;
    for (const [id, entry] of doorMeshes) {
      const isOpen = openIds?.has(id) ?? false;
      entry.mesh.position.y = isOpen ? entry.closedY + 3.45 : entry.closedY;
      entry.mesh.visible = !isOpen;
    }

    // Power-reactive sodium & halogen lighting
    const powerMul = state.powerOn ? (state.powerDip ? 0.55 : 1.0) : 0.22;
    sodiumBulbMat.emissiveIntensity = 3.4 * powerMul;
    halogenMat.emissiveIntensity = 2.2 * powerMul;
    volSodiumMat.uniforms.uOpacity.value = 0.26 * powerMul;
    volHalogenMat.uniforms.uOpacity.value = 0.16 * powerMul;
    sirenMat.emissiveIntensity = 0.6 + blast.sirenPulse * 3.2;

    // Thruster blast plume visuals
    const flicker = 0.92 + Math.sin(elapsed * 44) * 0.08;
    blastCoreMat.opacity = blast.phase === "firing" ? 0.92 * flicker : 0;
    blastOuterMat.opacity = blast.phase === "firing" ? 0.72 * flicker : blast.intensity * 0.22;
    blastPlumeGroup.visible = blast.intensity > 0.02;
    const plumeScale = 0.95 + Math.sin(elapsed * 37) * 0.07;
    corePlume.scale.set(plumeScale, 1, plumeScale);
    outerPlume.scale.set(plumeScale * 1.04, 1, plumeScale * 1.04);
    nozzleGlowMat.emissiveIntensity = 0.25 + blast.intensity * 3.8;

    // Spin exterior radar dish & secret cradle orb
    radarDishPivot.rotation.y = elapsed * 0.75;
    cradleOrb.rotation.y = elapsed * 1.4;
    cradleOrb.position.y = 2.05 + Math.sin(elapsed * 2.2) * 0.14;

    // Animate feathery drifting snowflakes
    if (includeSnow && snowPoints.visible) {
      const posAttr = snowGeo.getAttribute("position") as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const drawCount = snowGeo.drawRange.count === Infinity ? maxSnow : Math.min(maxSnow, snowGeo.drawRange.count);
      const spanX = bnd.maxX - bnd.minX;
      const spanY = bnd.maxY - bnd.minY;
      const spanZ = bnd.maxZ - bnd.minZ;

      for (let i = 0; i < drawCount; i++) {
        const idx = i * 3;
        const swirl = Math.sin(elapsed * 1.3 + snowSeeds[i]) * 0.45;
        let x = arr[idx] + (snowPreset.windX + swirl) * safeDt;
        let y = arr[idx + 1] - snowPreset.fallSpeed * safeDt;
        let z = arr[idx + 2] + snowPreset.windZ * safeDt;
        if (y < bnd.minY) y += spanY;
        if (x > bnd.maxX) x -= spanX;
        if (x < bnd.minX) x += spanX;
        if (z > bnd.maxZ) z -= spanZ;
        arr[idx] = x;
        arr[idx + 1] = y;
        arr[idx + 2] = z;
      }
      posAttr.needsUpdate = true;
    }

    // Animate rising cryo steam wisps
    const sAttr = steamGeo.getAttribute("position") as THREE.BufferAttribute;
    const sArr = sAttr.array as Float32Array;
    for (let i = 0; i < steamCount; i++) {
      const v = steamVents[i % steamVents.length];
      const p = (steamPhase[i] + elapsed * 0.22) % 1;
      sArr[i * 3] = v[0] + Math.sin(elapsed * 0.9 + i) * (0.4 + p * 1.1) + p * 1.2;
      sArr[i * 3 + 1] = v[1] + p * 4.8;
      sArr[i * 3 + 2] = v[2] + Math.cos(elapsed * 0.8 + i) * (0.4 + p * 0.9);
    }
    sAttr.needsUpdate = true;
  }

  function stats(): Record<string, VoronBuildStats> & { total: VoronBuildStats } {
    const out: Record<string, VoronBuildStats> = {};
    for (const [id, grp] of Object.entries(rooms)) {
      out[id] = computeGroupStats(grp);
    }
    return Object.assign(out, { total: computeGroupStats(root) });
  }

  function dispose(): void {
    for (const d of disposables) d.dispose();
  }

  return {
    root,
    rooms,
    update,
    triggerIgnitionBlast,
    getIgnitionState,
    setDetail: applyDetail,
    stats,
    dispose,
  };
}
