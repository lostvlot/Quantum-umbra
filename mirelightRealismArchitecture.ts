// @ts-nocheck
/**
 * mirelightRealismArchitecture.ts — Unreal-Style Photorealistic Visual Upgrade
 * for Map 6: Mirelight Outpost (Flooded Jungle Canopy Research Lab).
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  ROOMS,
  DOORS,
  BARRICADES,
  PROPS,
  ZIPLINE_GATE,
  SPORE_VENTS,
  ATMOSPHERE_PRESET,
  WALL_T,
  type RoomDef,
} from "../../maps/mirelight/mirelightData";
import { createMirelightTextures, type MirelightTextureLibrary } from "./mirelightTextures";
import {
  buildSwampFoliage,
  type CypressPlacement,
  type FernPlacement,
  type MossHangPlacement,
} from "./mirelightFoliage";

export type DetailLevel = "low" | "balanced" | "high";

export interface MirelightRealismOptions {
  detail?: DetailLevel;
  includeSwampBackdrop?: boolean;
  includeRoofs?: boolean;
  enableShadows?: boolean;
  enableLanternPointLights?: boolean;
}

export interface MirelightDynamicState {
  powerOn?: boolean;
  glyphsActivated?: { spiral?: boolean; eye?: boolean; triangle?: boolean };
  ziplineProgress?: number;
}

export interface MirelightRealismStats {
  meshCount: number;
  drawCallsEstimated: number;
  triangleCount: number;
  pointLightCount: number;
}

export interface MirelightRealismHandle {
  root: THREE.Group;
  stats: MirelightRealismStats;
  update: (dt: number, state?: MirelightDynamicState) => void;
  dispose: () => void;
}

class GeoBucket {
  private geos: THREE.BufferGeometry[] = [];

  add(geo: THREE.BufferGeometry): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    this.geos.push(g);
  }

  addBox(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    rotX = 0,
    rotZ = 0,
    uvScale = 0.25,
  ): void {
    const box = new THREE.BoxGeometry(w, h, d);
    const uv = box.attributes.uv;
    const pos = box.attributes.position;
    const norm = box.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const nx = Math.abs(norm.getX(i));
      const ny = Math.abs(norm.getY(i));
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      if (ny > 0.5) {
        uv.setXY(i, (vx + w * 0.5) * uvScale, (vz + d * 0.5) * uvScale);
      } else if (nx > 0.5) {
        uv.setXY(i, (vz + d * 0.5) * uvScale, (vy + h * 0.5) * uvScale);
      } else {
        uv.setXY(i, (vx + w * 0.5) * uvScale, (vy + h * 0.5) * uvScale);
      }
    }
    if (rotX) box.rotateX(rotX);
    if (rotZ) box.rotateZ(rotZ);
    if (rotY) box.rotateY(rotY);
    box.translate(x, y, z);
    this.add(box);
  }

  addCylinder(
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    rotX = 0,
    rotY = 0,
    rotZ = 0,
  ): void {
    const cyl = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    if (rotX) cyl.rotateX(rotX);
    if (rotZ) cyl.rotateZ(rotZ);
    if (rotY) cyl.rotateY(rotY);
    cyl.translate(x, y, z);
    this.add(cyl);
  }

  build(
    material: THREE.Material,
    name: string,
    castShadow = true,
    receiveShadow = true,
  ): THREE.Mesh | null {
    if (this.geos.length === 0) return null;
    const merged = mergeGeometries(this.geos, false);
    for (const g of this.geos) g.dispose();
    this.geos = [];
    if (!merged) return null;
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    return mesh;
  }
}

function wallGapsForRoom(
  room: RoomDef,
  axis: "x" | "z",
  wall: number,
): Array<{ min: number; max: number }> {
  const gaps: Array<{ min: number; max: number }> = [];
  for (const d of DOORS) {
    if (d.axis !== axis || Math.abs(d.wall - wall) > 0.05) continue;
    if (d.roomA !== room.id && d.roomB !== room.id) continue;
    gaps.push({ min: d.gapMin, max: d.gapMax });
  }
  for (const b of BARRICADES) {
    if (b.roomId !== room.id || b.axis !== axis) continue;
    const coord = axis === "x" ? b.x : b.z;
    if (Math.abs(coord - wall) > 0.05) continue;
    const center = axis === "x" ? b.z : b.x;
    gaps.push({ min: center - 1.15, max: center + 1.15 });
  }
  if (room.id === "boardwalk" && axis === "z" && Math.abs(wall - 10) < 0.05) {
    gaps.push({ min: 4.5, max: 9.5 });
  }
  if (room.id === "radio" && axis === "z" && Math.abs(wall - 14) < 0.05) {
    gaps.push({ min: 5.5, max: 10.5 });
  }
  gaps.sort((a, b) => a.min - b.min);
  return gaps;
}

function splitSegments(
  start: number,
  end: number,
  gaps: Array<{ min: number; max: number }>,
): Array<{ min: number; max: number }> {
  const segs: Array<{ min: number; max: number }> = [];
  let cursor = start;
  for (const g of gaps) {
    const gMin = Math.max(start, g.min);
    const gMax = Math.min(end, g.max);
    if (gMin > cursor + 0.08) segs.push({ min: cursor, max: gMin });
    cursor = Math.max(cursor, gMax);
  }
  if (end > cursor + 0.08) segs.push({ min: cursor, max: end });
  return segs;
}

export function createMirelightTwilightEnvironment(renderer: THREE.WebGLRenderer): {
  envMap: THREE.Texture;
  skyMesh: THREE.Mesh;
  dispose: () => void;
} {
  const skyGeo = new THREE.SphereGeometry(140, 28, 18);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(0x061020) },
      uMidColor: { value: new THREE.Color(0x0e2f34) },
      uHorizonColor: { value: new THREE.Color(0x1f524a) },
      uMoonDir: { value: new THREE.Vector3(-0.45, 0.72, -0.45).normalize() },
      uMoonColor: { value: new THREE.Color(0xd2f8f0) },
    },
    vertexShader: [
      "varying vec3 vWorldDir;",
      "void main() {",
      "  vec4 wp = modelMatrix * vec4(position, 1.0);",
      "  vWorldDir = normalize(position);",
      "  gl_Position = projectionMatrix * viewMatrix * wp;",
      "}",
    ].join("\n"),
    fragmentShader: [
      "uniform vec3 uTopColor;",
      "uniform vec3 uMidColor;",
      "uniform vec3 uHorizonColor;",
      "uniform vec3 uMoonDir;",
      "uniform vec3 uMoonColor;",
      "varying vec3 vWorldDir;",
      "void main() {",
      "  vec3 d = normalize(vWorldDir);",
      "  float h = clamp(d.y, 0.0, 1.0);",
      "  vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));",
      "  col = mix(col, uTopColor, smoothstep(0.24, 0.85, h));",
      "  float mDot = max(dot(d, uMoonDir), 0.0);",
      "  float halo = pow(mDot, 8.0) * 0.28 + pow(mDot, 64.0) * 0.55;",
      "  float disc = smoothstep(0.9965, 0.9985, mDot) * 1.4;",
      "  col += uMoonColor * (halo + disc);",
      "  gl_FragColor = vec4(col, 1.0);",
      "}",
    ].join("\n"),
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = "mirelight_twilight_sky";

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(skyGeo, skyMat));
  const envWarm = new THREE.Mesh(
    new THREE.SphereGeometry(4, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffa642 }),
  );
  envWarm.position.set(0, 6, 4);
  envScene.add(envWarm);
  const envRT = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();

  return {
    envMap: envRT.texture,
    skyMesh,
    dispose: () => {
      skyGeo.dispose();
      skyMat.dispose();
      envRT.dispose();
    },
  };
}

export function buildMirelightRealismArchitecture(
  options: MirelightRealismOptions = {},
): MirelightRealismHandle {
  const detail: DetailLevel = options.detail ?? "balanced";
  const includeSwampBackdrop = options.includeSwampBackdrop ?? true;
  const includeRoofs = options.includeRoofs ?? true;
  const enableShadows = options.enableShadows ?? true;
  const enableLanternLights = options.enableLanternPointLights ?? true;

  const root = new THREE.Group();
  root.name = "mirelight_outpost_realism";

  const textures: MirelightTextureLibrary = createMirelightTextures();
  const disposables: Array<{ dispose: () => void }> = [];

  const wetPlankMat = new THREE.MeshStandardMaterial({
    map: textures.boardwalkPlanks.map,
    normalMap: textures.boardwalkPlanks.normalMap,
    normalScale: new THREE.Vector2(1.5, 1.5),
    aoMap: textures.boardwalkPlanks.ormMap,
    aoMapIntensity: 0.9,
    roughnessMap: textures.boardwalkPlanks.ormMap,
    metalnessMap: textures.boardwalkPlanks.ormMap,
    roughness: 1.0,
    metalness: 0.14,
    envMapIntensity: 1.45,
  });

  const timberDarkMat = new THREE.MeshStandardMaterial({
    map: textures.mossyBark.map,
    normalMap: textures.mossyBark.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    aoMap: textures.mossyBark.ormMap,
    roughnessMap: textures.mossyBark.ormMap,
    color: 0x94806c,
    roughness: 0.85,
    metalness: 0.04,
  });

  const corrugatedMat = new THREE.MeshStandardMaterial({
    map: textures.corrugatedSteel.map,
    normalMap: textures.corrugatedSteel.normalMap,
    normalScale: new THREE.Vector2(1.65, 1.65),
    aoMap: textures.corrugatedSteel.ormMap,
    roughnessMap: textures.corrugatedSteel.ormMap,
    metalnessMap: textures.corrugatedSteel.ormMap,
    roughness: 1.0,
    metalness: 0.85,
    envMapIntensity: 1.2,
  });

  const concreteMat = new THREE.MeshStandardMaterial({
    map: textures.domeConcrete.map,
    normalMap: textures.domeConcrete.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    aoMap: textures.domeConcrete.ormMap,
    roughnessMap: textures.domeConcrete.ormMap,
    metalnessMap: textures.domeConcrete.ormMap,
    roughness: 1.0,
    metalness: 0.08,
    envMapIntensity: 1.3,
  });

  const rustedIronMat = new THREE.MeshStandardMaterial({
    color: 0x524034,
    normalMap: textures.corrugatedSteel.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.56,
    metalness: 0.78,
    envMapIntensity: 1.15,
  });

  const crateMat = new THREE.MeshStandardMaterial({
    map: textures.crateWood.map,
    normalMap: textures.crateWood.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    aoMap: textures.crateWood.ormMap,
    roughnessMap: textures.crateWood.ormMap,
    metalnessMap: textures.crateWood.ormMap,
    roughness: 1.0,
    metalness: 0.35,
  });

  const tarpMat = new THREE.MeshStandardMaterial({
    color: 0x3e4d38,
    normalMap: textures.domeConcrete.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.38,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });

  const oilDrumMat = new THREE.MeshStandardMaterial({
    color: 0x997024,
    normalMap: textures.corrugatedSteel.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.44,
    metalness: 0.64,
  });

  const dirtyGlassMat = new THREE.MeshStandardMaterial({
    map: textures.dirtyGlassMap,
    normalMap: textures.dirtyGlassNormal,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: textures.dirtyGlassRoughness,
    roughness: 0.42,
    metalness: 0.18,
    transparent: true,
    opacity: 0.54,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMapIntensity: 1.9,
  });

  const soilMat = new THREE.MeshStandardMaterial({
    color: 0x241d15,
    normalMap: textures.domeConcrete.normalMap,
    normalScale: new THREE.Vector2(1.5, 1.5),
    roughness: 0.95,
    metalness: 0.0,
  });

  const amberGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffd280,
    emissive: new THREE.Color(0xff9d36),
    emissiveIntensity: 3.0,
    roughness: 0.2,
  });

  const cyanGlowMat = new THREE.MeshStandardMaterial({
    color: 0x7ef5df,
    emissive: new THREE.Color(0x36e8c8),
    emissiveIntensity: 2.1,
    roughness: 0.25,
  });

  const redBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xff4030,
    emissive: new THREE.Color(0xff2818),
    emissiveIntensity: 2.8,
    roughness: 0.2,
  });

  disposables.push(
    wetPlankMat, timberDarkMat, corrugatedMat, concreteMat, rustedIronMat,
    crateMat, tarpMat, oilDrumMat, dirtyGlassMat, soilMat,
    amberGlassMat, cyanGlowMat, redBeaconMat,
  );

  const bPlanks = new GeoBucket();
  const bTimber = new GeoBucket();
  const bCorrugated = new GeoBucket();
  const bConcrete = new GeoBucket();
  const bIron = new GeoBucket();
  const bCrates = new GeoBucket();
  const bDrums = new GeoBucket();
  const bAmber = new GeoBucket();
  const bCyan = new GeoBucket();
  const bAoStrips = new GeoBucket();

  // 1. Rippling Dark Reflective Swamp Water & Submerged Mud Bed + Algae Scum
  const mudGeo = new THREE.PlaneGeometry(150, 150);
  mudGeo.rotateX(-Math.PI / 2);
  const mudMat = new THREE.MeshStandardMaterial({ color: 0x06100f, roughness: 0.98 });
  const mudMesh = new THREE.Mesh(mudGeo, mudMat);
  mudMesh.position.set(4, -1.25, 10);
  root.add(mudMesh);
  disposables.push(mudGeo, mudMat);

  const waterGeo = new THREE.PlaneGeometry(150, 150, 1, 1);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x071a19,
    normalMap: textures.waterNormalA,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.16,
    metalness: 0.26,
    envMapIntensity: 1.45,
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.set(4, ATMOSPHERE_PRESET.waterLevelY, 10);
  waterMesh.receiveShadow = enableShadows;
  root.add(waterMesh);
  disposables.push(waterGeo, waterMat);

  const scumBucket = new GeoBucket();
  const scumSpots: Array<[number, number, number]> = [
    [-12.6, -5.5, 4.2], [-12.5, 5.2, 3.8], [0.5, -10.8, 4.8], [9.0, -10.6, 3.6],
    [13.5, 4.2, 4.0], [15.2, -4.4, 3.8], [15.0, 11.2, 4.5], [3.5, 11.6, 4.8],
    [-2.5, 11.8, 4.0], [17.8, -11.0, 4.2], [35.2, 4.0, 4.6], [26.0, 29.2, 4.8],
  ];
  for (const [sx, sz, sr] of scumSpots) {
    const p = new THREE.PlaneGeometry(sr, sr);
    p.rotateX(-Math.PI / 2);
    p.rotateY(sx * 0.7 + sz);
    p.translate(sx, ATMOSPHERE_PRESET.waterLevelY + 0.015, sz);
    scumBucket.add(p);
  }
  const scumMat = new THREE.MeshStandardMaterial({
    map: textures.algaeScum,
    transparent: true,
    opacity: 0.84,
    roughness: 0.88,
    depthWrite: false,
  });
  const scumMesh = scumBucket.build(scumMat, "mirelight_algae_scum", false, true);
  if (scumMesh) root.add(scumMesh);
  disposables.push(scumMat);

  const addAoStrip = (w: number, d: number, x: number, y: number, z: number, rotY = 0) => {
    const p = new THREE.PlaneGeometry(w, d);
    p.rotateX(-Math.PI / 2);
    if (rotY) p.rotateY(rotY);
    p.translate(x, y, z);
    bAoStrips.add(p);
  };

  // 2. Room Decks, Stilts, Perimeter Walls, Railings, & Roofs
  const mossHangs: MossHangPlacement[] = [];

  for (const room of ROOMS) {
    const w = room.maxX - room.minX;
    const d = room.maxZ - room.minZ;
    const cx = (room.minX + room.maxX) * 0.5;
    const cz = (room.minZ + room.maxZ) * 0.5;
    const isConcreteRoom = room.id === "dome" || room.id === "secret";
    const isOpenBoardwalk = room.id === "boardwalk" || room.id === "canal_east" || room.id === "west_walk";

    if (isConcreteRoom) {
      bConcrete.addBox(w, 0.36, d, cx, -0.18, cz, 0, 0, 0, 0.34);
    } else {
      bPlanks.addBox(w, 0.28, d, cx, -0.14, cz, 0, 0, 0, 0.38);
      bTimber.addBox(w + 0.16, 0.34, 0.16, cx, -0.19, room.minZ, 0, 0, 0, 0.3);
      bTimber.addBox(w + 0.16, 0.34, 0.16, cx, -0.19, room.maxZ, 0, 0, 0, 0.3);
      bTimber.addBox(0.16, 0.34, d + 0.16, room.minX, -0.19, cz, 0, 0, 0, 0.3);
      bTimber.addBox(0.16, 0.34, d + 0.16, room.maxX, -0.19, cz, 0, 0, 0, 0.3);
    }

    const stepX = Math.max(4, Math.floor(w / 3));
    const stepZ = Math.max(4, Math.floor(d / 3));
    for (let px = room.minX + 0.6; px <= room.maxX - 0.4; px += stepX) {
      bTimber.addCylinder(0.17, 0.21, 1.5, 7, px, -0.82, room.minZ + 0.4);
      bTimber.addCylinder(0.17, 0.21, 1.5, 7, px, -0.82, room.maxZ - 0.4);
    }
    for (let pz = room.minZ + stepZ; pz < room.maxZ - 0.5; pz += stepZ) {
      bTimber.addCylinder(0.17, 0.21, 1.5, 7, room.minX + 0.4, -0.82, pz);
      bTimber.addCylinder(0.17, 0.21, 1.5, 7, room.maxX - 0.4, -0.82, pz);
    }

    const sides: Array<{ axis: "x" | "z"; coord: number; start: number; end: number; inward: number }> = [
      { axis: "z", coord: room.minZ, start: room.minX, end: room.maxX, inward: 1 },
      { axis: "z", coord: room.maxZ, start: room.minX, end: room.maxX, inward: -1 },
      { axis: "x", coord: room.minX, start: room.minZ, end: room.maxZ, inward: 1 },
      { axis: "x", coord: room.maxX, start: room.minZ, end: room.maxZ, inward: -1 },
    ];

    for (const s of sides) {
      const gaps = wallGapsForRoom(room, s.axis, s.coord);
      const segs = splitSegments(s.start, s.end, gaps);
      for (const seg of segs) {
        const len = seg.max - seg.min;
        const mid = (seg.min + seg.max) * 0.5;

        if (isOpenBoardwalk) {
          const postCount = Math.max(2, Math.round(len / 2.6) + 1);
          if (s.axis === "z") {
            bTimber.addBox(len, 0.1, 0.12, mid, 1.02, s.coord, 0, 0, 0, 0.4);
            bTimber.addBox(len, 0.07, 0.08, mid, 0.56, s.coord, 0, 0, 0, 0.4);
            for (let i = 0; i < postCount; i++) {
              const px = seg.min + (i / (postCount - 1)) * len;
              bTimber.addBox(0.14, 1.15, 0.14, px, 0.54, s.coord, 0, 0, 0, 0.4);
            }
            addAoStrip(len, 0.55, mid, 0.008, s.coord + s.inward * 0.28, s.inward > 0 ? 0 : Math.PI);
          } else {
            bTimber.addBox(0.12, 0.1, len, s.coord, 1.02, mid, 0, 0, 0, 0.4);
            bTimber.addBox(0.08, 0.07, len, s.coord, 0.56, mid, 0, 0, 0, 0.4);
            for (let i = 0; i < postCount; i++) {
              const pz = seg.min + (i / (postCount - 1)) * len;
              bTimber.addBox(0.14, 1.15, 0.14, s.coord, 0.54, pz, 0, 0, 0, 0.4);
            }
            addAoStrip(len, 0.55, s.coord + s.inward * 0.28, 0.008, mid, s.inward > 0 ? Math.PI / 2 : -Math.PI / 2);
          }
        } else {
          const wallH = room.id === "dome" ? 1.95 : room.height;
          const targetBucket = room.id === "dome" || room.id === "secret" ? bConcrete : bCorrugated;
          if (s.axis === "z") {
            targetBucket.addBox(len, wallH, WALL_T, mid, wallH * 0.5, s.coord, 0, 0, 0, 0.25);
            bIron.addBox(len, 0.14, WALL_T + 0.08, mid, wallH + 0.04, s.coord);
            addAoStrip(len, 0.72, mid, 0.009, s.coord + s.inward * 0.52, s.inward > 0 ? 0 : Math.PI);
          } else {
            targetBucket.addBox(WALL_T, wallH, len, s.coord, wallH * 0.5, mid, 0, 0, 0, 0.25);
            bIron.addBox(WALL_T + 0.08, 0.14, len, s.coord, wallH + 0.04, mid);
            addAoStrip(len, 0.72, s.coord + s.inward * 0.52, 0.009, mid, s.inward > 0 ? Math.PI / 2 : -Math.PI / 2);
          }
        }
      }
    }

    if (includeRoofs && !isOpenBoardwalk && room.id !== "dome") {
      bCorrugated.addBox(w + 0.7, 0.18, d + 0.7, cx, room.height + 0.12, cz, 0, 0, 0, 0.2);
    }
  }

  for (const door of DOORS) {
    const span = door.gapMax - door.gapMin;
    const mid = (door.gapMin + door.gapMax) * 0.5;
    if (door.axis === "x") {
      bTimber.addBox(0.55, 0.28, span + 0.4, door.wall, 3.15, mid, 0, 0, 0, 0.35);
      bTimber.addBox(0.5, 3.15, 0.24, door.wall, 1.57, door.gapMin, 0, 0, 0, 0.35);
      bTimber.addBox(0.5, 3.15, 0.24, door.wall, 1.57, door.gapMax, 0, 0, 0, 0.35);
      mossHangs.push({ x: door.wall, y: 3.12, z: mid, width: span * 0.68, length: 1.15, rotY: Math.PI / 2 });
    } else {
      bTimber.addBox(span + 0.4, 0.28, 0.55, mid, 3.15, door.wall, 0, 0, 0, 0.35);
      bTimber.addBox(0.24, 3.15, 0.5, door.gapMin, 1.57, door.wall, 0, 0, 0, 0.35);
      bTimber.addBox(0.24, 3.15, 0.5, door.gapMax, 1.57, door.wall, 0, 0, 0, 0.35);
      mossHangs.push({ x: mid, y: 3.12, z: door.wall, width: span * 0.68, length: 1.15, rotY: 0 });
    }
  }

  // 3. Boardwalk Hub Hero Props: Gazebo, Tarped Crates, Kerosene Lanterns
  const gz = PROPS[0];
  const gCx = (gz.minX + gz.maxX) * 0.5;
  const gCz = (gz.minZ + gz.maxZ) * 0.5;
  const gW = gz.maxX - gz.minX;
  const gD = gz.maxZ - gz.minZ;
  bTimber.addBox(gW + 0.16, 0.28, gD + 0.16, gCx, 0.14, gCz, 0, 0, 0, 0.3);
  addAoStrip(gW + 0.8, 0.55, gCx, 0.01, gz.minZ - 0.28, Math.PI);
  addAoStrip(gW + 0.8, 0.55, gCx, 0.01, gz.maxZ + 0.28, 0);

  const gCorners: Array<[number, number]> = [
    [gz.minX + 0.24, gz.minZ + 0.24],
    [gz.maxX - 0.24, gz.minZ + 0.24],
    [gz.minX + 0.24, gz.maxZ - 0.24],
    [gz.maxX - 0.24, gz.maxZ - 0.24],
  ];
  for (const [cx, cz] of gCorners) {
    bTimber.addBox(0.22, 3.2, 0.22, cx, 1.72, cz, 0, 0, 0, 0.4);
    const dx = cx < gCx ? 0.35 : -0.35;
    bTimber.addBox(0.11, 0.72, 0.11, cx + dx * 0.5, 2.86, cz, 0, 0, cx < gCx ? -0.78 : 0.78);
  }
  if (includeRoofs) {
    bCorrugated.addBox(gW + 1.1, 0.12, gD * 0.62 + 0.5, gCx, 3.48, gCz - gD * 0.22, 0, 0.28, 0, 0.25);
    bCorrugated.addBox(gW + 1.1, 0.12, gD * 0.62 + 0.5, gCx, 3.48, gCz + gD * 0.22, 0, -0.28, 0, 0.25);
    bIron.addBox(gW + 1.16, 0.12, 0.14, gCx, 3.74, gCz);
    mossHangs.push(
      { x: gCx - 1.4, y: 3.28, z: gz.minZ - 0.32, width: 1.35, length: 1.3, rotY: 0 },
      { x: gCx + 1.3, y: 3.28, z: gz.maxZ + 0.32, width: 1.25, length: 1.15, rotY: 0 },
    );
  }
  bIron.addCylinder(0.025, 0.025, 0.58, 6, gCx, 3.14, gCz);
  bIron.addCylinder(0.24, 0.14, 0.14, 8, gCx, 2.82, gCz);
  bAmber.addCylinder(0.13, 0.11, 0.28, 8, gCx, 2.64, gCz);
  bIron.addCylinder(0.16, 0.18, 0.08, 8, gCx, 2.46, gCz);

  // Tarped Supply Crate Cluster at PROPS[1]
  const cr = PROPS[1];
  const crX = (cr.minX + cr.maxX) * 0.5;
  const crZ = (cr.minZ + cr.maxZ) * 0.5;
  bTimber.addBox(2.05, 0.14, 2.05, crX, 0.07, crZ, 0.04, 0, 0, 0.4);
  bCrates.addBox(1.12, 0.92, 1.04, crX - 0.36, 0.6, crZ - 0.24, 0.08, 0, 0, 0.9);
  bCrates.addBox(0.84, 0.74, 0.96, crX + 0.46, 0.51, crZ + 0.22, -0.14, 0, 0, 0.95);
  bCrates.addBox(0.9, 0.66, 0.86, crX - 0.18, 1.38, crZ - 0.12, -0.22, 0, 0, 1.0);
  bDrums.addCylinder(0.32, 0.32, 0.96, 12, crX + 0.56, 0.62, crZ - 0.54);
  bIron.addBox(0.24, 0.42, 0.34, crX - 0.78, 0.28, crZ + 0.62, 0.45, 0.35, 0.2);
  addAoStrip(2.5, 2.5, crX, 0.012, crZ, 0.06);

  const tarpGeo = new THREE.PlaneGeometry(1.36, 1.28, 10, 10);
  tarpGeo.rotateX(-Math.PI / 2);
  const tPos = tarpGeo.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    const vx = tPos.getX(i);
    const vz = tPos.getZ(i);
    const edge = Math.max(Math.abs(vx) / 0.46, Math.abs(vz) / 0.44);
    const overhang = Math.max(0, edge - 1.0);
    const fold = Math.sin(vx * 10.5 + vz * 7.0) * 0.028 * (0.4 + overhang);
    const clampedX = Math.abs(vx) > 0.47 ? Math.sign(vx) * (0.47 + (Math.abs(vx) - 0.47) * 0.25) : vx;
    const clampedZ = Math.abs(vz) > 0.45 ? Math.sign(vz) * (0.45 + (Math.abs(vz) - 0.45) * 0.25) : vz;
    tPos.setXYZ(i, clampedX, 1.72 - overhang * 0.72 + fold, clampedZ);
  }
  tarpGeo.computeVertexNormals();
  const tarpMesh = new THREE.Mesh(tarpGeo, tarpMat);
  tarpMesh.position.set(crX - 0.18, 0, crZ - 0.12);
  tarpMesh.rotation.y = -0.22;
  tarpMesh.castShadow = enableShadows;
  tarpMesh.receiveShadow = enableShadows;
  root.add(tarpMesh);
  disposables.push(tarpGeo);

  // Kerosene Lantern Posts + Halo Sprites + PointLights
  const lanternCoords: Array<[number, number, number]> = [
    [gCx, 2.64, gCz],
    [-11.1, 2.38, -8.8],
    [10.9, 2.38, -8.8],
    [-11.1, 2.38, 8.8],
    [10.9, 2.38, 8.8],
    [19.2, 2.38, -8.8],
    [32.6, 2.38, -8.8],
    [32.6, 2.38, 6.8],
    [-12.6, 2.38, 15.2],
  ];

  const haloSprites: THREE.Sprite[] = [];
  const haloMat = new THREE.SpriteMaterial({
    map: textures.lanternHalo,
    color: 0xffb454,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  disposables.push(haloMat);

  for (let i = 0; i < lanternCoords.length; i++) {
    const [lx, ly, lz] = lanternCoords[i];
    if (i > 0) {
      bTimber.addBox(0.14, 2.6, 0.14, lx, 1.3, lz, 0, 0, 0, 0.4);
      bIron.addBox(0.46, 0.08, 0.08, lx + 0.18, 2.52, lz);
      bIron.addCylinder(0.16, 0.11, 0.1, 7, lx + 0.34, ly + 0.12, lz);
      bAmber.addCylinder(0.09, 0.08, 0.22, 7, lx + 0.34, ly - 0.02, lz);
    }
    const sp = new THREE.Sprite(haloMat);
    sp.position.set(i === 0 ? lx : lx + 0.34, ly, lz);
    sp.scale.set(i === 0 ? 2.4 : 1.75, i === 0 ? 2.4 : 1.75, 1);
    root.add(sp);
    haloSprites.push(sp);
  }

  const dynamicLights: Array<{ light: THREE.PointLight; baseIntensity: number; phase: number }> = [];
  if (enableLanternLights) {
    const lightDefs: Array<[number, number, number, number, number, number]> = [
      [gCx, 2.45, gCz, 0xff9f3e, 14.0, 17.5],
      [-6.5, 2.2, -5.2, 0xffa648, 8.5, 13.0],
      [25.0, 3.8, 18.0, 0x4af5d4, 12.0, 19.0],
      [26.5, 2.8, -1.0, 0xffb352, 9.5, 15.0],
    ];
    for (let i = 0; i < lightDefs.length; i++) {
      const [x, y, z, col, intensity, dist] = lightDefs[i];
      const pl = new THREE.PointLight(col, intensity, dist, 1.5);
      pl.position.set(x, y, z);
      root.add(pl);
      dynamicLights.push({ light: pl, baseIntensity: intensity, phase: i * 1.9 });
    }
  }

  // 4. Hydroponic Glass Dome
  const domeRoom = ROOMS.find((r) => r.id === "dome")!;
  const dCx = (domeRoom.minX + domeRoom.maxX) * 0.5;
  const dCz = (domeRoom.minZ + domeRoom.maxZ) * 0.5;
  const dW = domeRoom.maxX - domeRoom.minX;
  const dD = domeRoom.maxZ - domeRoom.minZ;

  const archCount = 6;
  const segsPerArch = 10;
  const archBaseY = 1.95;
  const archRise = 4.35;
  for (let a = 0; a < archCount; a++) {
    const az = domeRoom.minZ + 0.5 + (a / (archCount - 1)) * (dD - 1.0);
    for (let s = 0; s < segsPerArch; s++) {
      const t0 = s / segsPerArch;
      const t1 = (s + 1) / segsPerArch;
      const x0 = domeRoom.minX + t0 * dW;
      const x1 = domeRoom.minX + t1 * dW;
      const y0 = archBaseY + Math.sin(t0 * Math.PI) * archRise;
      const y1 = archBaseY + Math.sin(t1 * Math.PI) * archRise;
      const len = Math.hypot(x1 - x0, y1 - y0);
      const ang = Math.atan2(y1 - y0, x1 - x0);
      bIron.addBox(len + 0.08, 0.22, 0.22, (x0 + x1) * 0.5, (y0 + y1) * 0.5, az, 0, 0, ang);
    }
  }
  for (const t of [0.16, 0.34, 0.5, 0.66, 0.84]) {
    const px = domeRoom.minX + t * dW;
    const py = archBaseY + Math.sin(t * Math.PI) * archRise;
    bIron.addBox(0.14, 0.14, dD - 0.6, px, py, dCz);
  }
  bIron.addBox(4.2, 0.1, 0.18, dCx, 5.15, dCz - 3.6);
  bCyan.addBox(3.6, 0.06, 0.12, dCx, 5.08, dCz - 3.6);
  bIron.addBox(4.2, 0.1, 0.18, dCx, 5.15, dCz + 3.6);
  bCyan.addBox(3.6, 0.06, 0.12, dCx, 5.08, dCz + 3.6);

  if (includeRoofs) {
    const glassGeo = new THREE.PlaneGeometry(dW, dD, 16, 6);
    glassGeo.rotateX(-Math.PI / 2);
    const gPos = glassGeo.attributes.position;
    for (let i = 0; i < gPos.count; i++) {
      const vx = gPos.getX(i);
      const t = (vx + dW * 0.5) / dW;
      gPos.setY(i, archBaseY + Math.sin(t * Math.PI) * archRise + 0.08);
    }
    glassGeo.computeVertexNormals();
    const glassMesh = new THREE.Mesh(glassGeo, dirtyGlassMat);
    glassMesh.position.set(dCx, 0, dCz);
    glassMesh.name = "mirelight_dome_dirty_glass";
    root.add(glassMesh);
    disposables.push(glassGeo);

    mossHangs.push(
      { x: dCx - 4.8, y: 4.9, z: dCz - 4.2, width: 1.4, length: 2.2, rotY: 0.4 },
      { x: dCx + 5.2, y: 4.8, z: dCz - 2.0, width: 1.5, length: 2.4, rotY: -0.6 },
      { x: dCx - 3.6, y: 5.2, z: dCz + 5.0, width: 1.3, length: 2.1, rotY: 1.1 },
      { x: dCx + 4.0, y: 5.0, z: dCz + 4.8, width: 1.4, length: 1.9, rotY: -1.0 },
    );
  }

  const pl = PROPS[4];
  const plX = (pl.minX + pl.maxX) * 0.5;
  const plZ = (pl.minZ + pl.maxZ) * 0.5;
  bConcrete.addCylinder(2.05, 2.18, 0.86, 20, plX, 0.43, plZ);
  const rimTorus = new THREE.TorusGeometry(2.04, 0.11, 8, 24);
  rimTorus.rotateX(Math.PI / 2);
  rimTorus.translate(plX, 0.89, plZ);
  bIron.add(rimTorus);
  const soilGeo = new THREE.CylinderGeometry(1.94, 1.96, 0.14, 18);
  const soilMesh = new THREE.Mesh(soilGeo, soilMat);
  soilMesh.position.set(plX, 0.85, plZ);
  soilMesh.receiveShadow = enableShadows;
  root.add(soilMesh);
  disposables.push(soilGeo);
  addAoStrip(4.8, 4.8, plX, 0.012, plZ);

  bTimber.addCylinder(0.18, 0.42, 4.9, 9, plX, 2.9, plZ);
  bTimber.addCylinder(0.1, 0.22, 1.8, 6, plX + 0.52, 4.2, plZ - 0.25, 0.3, 0, -0.75);
  bTimber.addCylinder(0.1, 0.22, 1.6, 6, plX - 0.48, 3.9, plZ + 0.38, -0.35, 0, 0.68);
  mossHangs.push({ x: plX + 0.6, y: 4.5, z: plZ - 0.2, width: 1.3, length: 1.8, rotY: 0.3 });

  // 5. Generator Dock, Radio Shack, Bio-Records, Vault, Zipline, Skiff
  const gen = PROPS[2];
  const genX = (gen.minX + gen.maxX) * 0.5;
  const genZ = (gen.minZ + gen.maxZ) * 0.5;
  bIron.addBox(3.1, 1.55, 2.2, genX, 0.78, genZ);
  bIron.addCylinder(0.12, 0.14, 2.4, 8, genX - 0.9, 2.3, genZ - 0.5);
  bIron.addCylinder(0.12, 0.14, 2.4, 8, genX - 0.9, 2.3, genZ + 0.5);
  bAmber.addCylinder(0.18, 0.18, 0.22, 8, genX + 1.2, 1.72, genZ);

  const flywheelGeo = new THREE.CylinderGeometry(0.56, 0.56, 0.16, 14);
  flywheelGeo.rotateZ(Math.PI / 2);
  const flywheelA = new THREE.Mesh(flywheelGeo, rustedIronMat);
  flywheelA.position.set(genX + 1.64, 0.92, genZ - 0.55);
  const flywheelB = new THREE.Mesh(flywheelGeo, rustedIronMat);
  flywheelB.position.set(genX + 1.64, 0.92, genZ + 0.55);
  root.add(flywheelA, flywheelB);
  disposables.push(flywheelGeo);

  const dr = PROPS[3];
  const drX = (dr.minX + dr.maxX) * 0.5;
  const drZ = (dr.minZ + dr.maxZ) * 0.5;
  bTimber.addBox(1.9, 0.14, 1.9, drX, 0.07, drZ);
  for (const [ox, oz] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
    bDrums.addCylinder(0.32, 0.32, 0.98, 12, drX + ox, 0.63, drZ + oz);
  }

  const rad = PROPS[5];
  const radX = (rad.minX + rad.maxX) * 0.5;
  const radZ = (rad.minZ + rad.maxZ) * 0.5;
  bIron.addBox(2.9, 1.9, 1.4, radX, 0.95, radZ);
  bCyan.addBox(0.8, 0.45, 0.08, radX - 0.6, 1.32, radZ - 0.72);
  bAmber.addBox(0.65, 0.32, 0.08, radX + 0.6, 1.32, radZ - 0.72);
  for (const [ox, oz] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
    bIron.addCylinder(0.05, 0.08, 12.5, 6, 11.2 + ox, 6.2, 26.8 + oz);
  }
  const beaconMesh = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), redBeaconMat);
  beaconMesh.position.set(11.2, 12.6, 26.8);
  root.add(beaconMesh);
  disposables.push(beaconMesh.geometry);

  const bench = PROPS[6];
  const bCx = (bench.minX + bench.maxX) * 0.5;
  const bCz = (bench.minZ + bench.maxZ) * 0.5;
  bTimber.addBox(3.0, 0.92, 1.35, bCx, 0.46, bCz);
  for (let j = 0; j < 5; j++) {
    bAmber.addCylinder(0.11, 0.11, 0.42, 8, bCx - 1.0 + j * 0.5, 1.14, bCz);
  }

  bTimber.addCylinder(0.45, 0.72, 4.9, 9, -19.0, 2.45, 17.8);
  bTimber.addCylinder(0.45, 0.72, 4.9, 9, -19.0, 2.45, 24.2);
  bIron.addCylinder(0.75, 0.95, 1.05, 10, -22.0, 0.52, 21.0);
  bAmber.addCylinder(0.32, 0.32, 0.65, 10, -22.0, 1.32, 21.0);

  const aA = ZIPLINE_GATE.anchorA;
  const aB = ZIPLINE_GATE.anchorB;
  for (const anc of [aA, aB]) {
    bIron.addBox(0.18, anc.y + 0.5, 0.18, anc.x - 0.7, (anc.y + 0.5) * 0.5, anc.z);
    bIron.addBox(0.18, anc.y + 0.5, 0.18, anc.x + 0.7, (anc.y + 0.5) * 0.5, anc.z);
    bIron.addBox(1.65, 0.2, 0.24, anc.x, anc.y + 0.35, anc.z);
  }
  const zipVec = new THREE.Vector3(aB.x - aA.x, aB.y - aA.y, aB.z - aA.z);
  const zipLen = zipVec.length();
  const cableGeo = new THREE.CylinderGeometry(0.035, 0.035, zipLen, 6);
  cableGeo.rotateX(Math.PI / 2);
  const cableMesh = new THREE.Mesh(cableGeo, rustedIronMat);
  cableMesh.position.set((aA.x + aB.x) * 0.5, (aA.y + aB.y) * 0.5, (aA.z + aB.z) * 0.5);
  cableMesh.lookAt(aB.x, aB.y, aB.z);
  root.add(cableMesh);
  disposables.push(cableGeo);

  const trolleyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.28, 0.52), amberGlassMat);
  root.add(trolleyMesh);
  disposables.push(trolleyMesh.geometry);

  const skiffGroup = new THREE.Group();
  const skiffHull = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.48, 1.38), timberDarkMat);
  const skiffSeat = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.08, 1.24), wetPlankMat);
  skiffSeat.position.set(0, 0.2, 0);
  skiffGroup.add(skiffHull, skiffSeat);
  skiffGroup.position.set(14.8, ATMOSPHERE_PRESET.waterLevelY + 0.14, 7.6);
  skiffGroup.rotation.y = 0.42;
  root.add(skiffGroup);
  disposables.push(skiffHull.geometry, skiffSeat.geometry);

  // 6. Tattered Lab Banners & Blood/Mud Storytelling Decals
  const bannerBucket = new GeoBucket();
  const bannerSpecs: Array<[number, number, number, number, number, number]> = [
    [11.75, 2.3, -4.6, 2.4, 1.2, -Math.PI / 2],
    [-2.5, 2.4, 14.22, 2.5, 1.25, Math.PI],
    [25.0, 2.6, 8.24, 2.6, 1.3, 0],
    [16.25, 2.35, 15.6, 2.2, 1.1, Math.PI / 2],
  ];
  for (const [bx, by, bz, bw, bh, brot] of bannerSpecs) {
    const p = new THREE.PlaneGeometry(bw, bh);
    p.rotateY(brot);
    p.translate(bx, by, bz);
    bannerBucket.add(p);
  }
  const bannerMat = new THREE.MeshStandardMaterial({
    map: textures.tatteredBanner,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.85,
  });
  const bannerMesh = bannerBucket.build(bannerMat, "mirelight_tattered_banners", false, true);
  if (bannerMesh) root.add(bannerMesh);
  disposables.push(bannerMat);

  const bloodBucket = new GeoBucket();
  const bloodSpots: Array<[number, number, number, number]> = [
    [-4.6, -3.2, 2.2, 0.4],
    [2.8, 0.6, 2.5, 1.8],
    [8.2, -1.2, 1.9, -0.7],
    [21.4, 15.2, 2.4, 0.9],
    [27.8, 22.0, 2.1, -1.2],
    [-6.2, 21.8, 2.3, 2.1],
  ];
  for (const [dx, dz, ds, drot] of bloodSpots) {
    const p = new THREE.PlaneGeometry(ds, ds);
    p.rotateX(-Math.PI / 2);
    p.rotateY(drot);
    p.translate(dx, 0.014, dz);
    bloodBucket.add(p);
  }
  const bloodMat = new THREE.MeshStandardMaterial({
    map: textures.bloodMudDecal,
    transparent: true,
    opacity: 0.88,
    roughness: 0.32,
    depthWrite: false,
  });
  const bloodMesh = bloodBucket.build(bloodMat, "mirelight_blood_mud_decals", false, true);
  if (bloodMesh) root.add(bloodMesh);
  disposables.push(bloodMat);

  // 7. Spore-Fog Drift Vents: Industrial Grates + Volumetric Feathered Shafts
  const fogShaftMat = new THREE.MeshBasicMaterial({
    map: textures.sporeFogShaft,
    color: 0x62f2c8,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  disposables.push(fogShaftMat);

  const animatedVentPlumes: Array<{ group: THREE.Group; baseY: number; phase: number }> = [];
  for (let i = 0; i < SPORE_VENTS.length; i++) {
    const vent = SPORE_VENTS[i];
    bIron.addCylinder(0.84, 0.96, 0.14, 14, vent.x, 0.07, vent.z);
    bCyan.addCylinder(0.58, 0.58, 0.08, 12, vent.x, 0.12, vent.z);

    const plumeGroup = new THREE.Group();
    plumeGroup.position.set(vent.x, 0.18, vent.z);

    for (let k = 0; k < 3; k++) {
      const groundMist = new THREE.Mesh(new THREE.PlaneGeometry(5.2 + k * 1.4, 5.2 + k * 1.4), fogShaftMat);
      groundMist.rotation.x = -Math.PI / 2;
      groundMist.rotation.z = k * 1.1;
      groundMist.position.y = 0.08 + k * 0.16;
      plumeGroup.add(groundMist);
      disposables.push(groundMist.geometry);
    }
    for (let k = 0; k < 3; k++) {
      const shaft = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.2), fogShaftMat);
      shaft.position.set(Math.cos(k * 2.1) * 0.35, 1.35, Math.sin(k * 2.1) * 0.35);
      shaft.rotation.y = (k / 3) * Math.PI;
      shaft.rotation.z = 0.14 * (k - 1);
      plumeGroup.add(shaft);
      disposables.push(shaft.geometry);
    }
    root.add(plumeGroup);
    animatedVentPlumes.push({ group: plumeGroup, baseY: 0.18, phase: i * 2.2 });
  }

  // 8. Organic Alpha-Cutout Cypress Forest, Hanging Spanish Moss, & Bio-Ferns
  const trees: CypressPlacement[] = includeSwampBackdrop
    ? [
        { x: -19.5, z: -13.5, height: 15.5, trunkR: 0.85, crownR: 6.4, seed: 11 },
        { x: -9.0, z: -17.5, height: 14.2, trunkR: 0.72, crownR: 5.6, seed: 22 },
        { x: 3.5, z: -18.5, height: 15.0, trunkR: 0.78, crownR: 6.0, seed: 33 },
        { x: 15.5, z: -16.8, height: 13.8, trunkR: 0.7, crownR: 5.4, seed: 44 },
        { x: 28.5, z: -16.5, height: 15.8, trunkR: 0.82, crownR: 6.2, seed: 55 },
        { x: 40.5, z: -8.0, height: 16.0, trunkR: 0.85, crownR: 6.5, seed: 66 },
        { x: 41.5, z: 6.5, height: 14.8, trunkR: 0.75, crownR: 5.8, seed: 77 },
        { x: 41.0, z: 21.5, height: 15.6, trunkR: 0.82, crownR: 6.2, seed: 88 },
        { x: 32.0, z: 35.5, height: 16.2, trunkR: 0.85, crownR: 6.4, seed: 99 },
        { x: 18.0, z: 36.2, height: 14.4, trunkR: 0.74, crownR: 5.8, seed: 110 },
        { x: 4.5, z: 35.8, height: 15.2, trunkR: 0.78, crownR: 6.1, seed: 121 },
        { x: -10.5, z: 35.5, height: 15.5, trunkR: 0.8, crownR: 6.0, seed: 132 },
        { x: -24.5, z: 34.0, height: 14.8, trunkR: 0.76, crownR: 5.8, seed: 143 },
        { x: -34.5, z: 21.0, height: 15.4, trunkR: 0.8, crownR: 6.2, seed: 154 },
        { x: -21.0, z: 6.5, height: 14.6, trunkR: 0.74, crownR: 5.6, seed: 165 },
        { x: -19.0, z: -2.0, height: 13.8, trunkR: 0.68, crownR: 5.2, seed: 176 },
        { x: 1.5, z: 12.2, height: 11.4, trunkR: 0.56, crownR: 4.2, seed: 187 },
      ]
    : [];

  const ferns: FernPlacement[] = [
    { x: plX, y: 0.94, z: plZ, scale: 1.55, fronds: 16, seed: 501 },
    { x: plX - 0.95, y: 0.92, z: plZ - 0.55, scale: 1.15, fronds: 10, seed: 502 },
    { x: plX + 0.92, y: 0.92, z: plZ - 0.62, scale: 1.18, fronds: 10, seed: 503 },
    { x: plX - 0.88, y: 0.92, z: plZ + 0.74, scale: 1.12, fronds: 10, seed: 504 },
    { x: plX + 0.86, y: 0.92, z: plZ + 0.72, scale: 1.2, fronds: 10, seed: 505 },
    { x: 17.8, y: 0.02, z: 24.8, scale: 1.15, fronds: 8, seed: 506 },
    { x: 32.0, y: 0.02, z: 24.5, scale: 1.12, fronds: 8, seed: 507 },
    { x: 18.2, y: 0.02, z: 12.6, scale: 1.02, fronds: 8, seed: 508 },
    { x: 31.8, y: 0.02, z: 11.2, scale: 1.08, fronds: 8, seed: 509 },
    { x: -10.8, y: 0.02, z: 8.6, scale: 0.9, fronds: 7, seed: 510 },
    { x: -15.4, y: 0.02, z: 16.4, scale: 1.05, fronds: 8, seed: 511 },
    { x: -15.4, y: 0.02, z: 25.4, scale: 1.05, fronds: 8, seed: 512 },
  ];

  const reeds: Array<{ x: number; z: number; count: number; seed: number }> = [
    { x: -12.6, z: -6.0, count: 14, seed: 601 },
    { x: -12.6, z: 4.5, count: 14, seed: 602 },
    { x: 12.8, z: 5.5, count: 14, seed: 603 },
    { x: 13.0, z: -5.5, count: 12, seed: 604 },
    { x: 3.5, z: 10.8, count: 16, seed: 605 },
    { x: -2.2, z: 10.8, count: 14, seed: 606 },
    { x: 15.6, z: 11.5, count: 12, seed: 607 },
  ];

  const foliage = buildSwampFoliage(textures, trees, ferns, mossHangs, reeds);
  root.add(foliage.group);

  // 9. Floating Soft Firefly / Bioluminescent Spore Sprites
  const particleCount = detail === "low" ? 90 : detail === "high" ? 240 : 160;
  const pPos = new Float32Array(particleCount * 3);
  const pBaseY = new Float32Array(particleCount);
  const pPhase = new Float32Array(particleCount);
  for (let i = 0; i < particleCount; i++) {
    const t = (i * 0.6180339887) % 1;
    const u = ((i * 0.3819660113) + 0.17) % 1;
    pPos[i * 3] = -16 + t * 52;
    const by = 0.6 + ((i * 19) % 100) * 0.042;
    pPos[i * 3 + 1] = by;
    pPos[i * 3 + 2] = -12 + u * 42;
    pBaseY[i] = by;
    pPhase[i] = i * 1.37;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  const pMat = new THREE.PointsMaterial({
    map: textures.fireflySprite,
    color: 0x9effdf,
    size: 0.42,
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const fireflies = new THREE.Points(pGeo, pMat);
  fireflies.name = "mirelight_fireflies_spores";
  root.add(fireflies);
  disposables.push(pGeo, pMat);

  // Flush Batched Geometry Buckets
  const aoMat = new THREE.MeshBasicMaterial({
    map: textures.contactAoStrip,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  disposables.push(aoMat);

  const flushed: Array<THREE.Mesh | null> = [
    bPlanks.build(wetPlankMat, "mirelight_wet_planks", false, enableShadows),
    bTimber.build(timberDarkMat, "mirelight_timber_structure", enableShadows, enableShadows),
    bCorrugated.build(corrugatedMat, "mirelight_corrugated_walls", enableShadows, enableShadows),
    bConcrete.build(concreteMat, "mirelight_dome_concrete", enableShadows, enableShadows),
    bIron.build(rustedIronMat, "mirelight_rusted_iron", enableShadows, enableShadows),
    bCrates.build(crateMat, "mirelight_stenciled_crates", enableShadows, enableShadows),
    bDrums.build(oilDrumMat, "mirelight_oil_drums", enableShadows, enableShadows),
    bAmber.build(amberGlassMat, "mirelight_amber_emissives", false, false),
    bCyan.build(cyanGlowMat, "mirelight_cyan_emissives", false, false),
    bAoStrips.build(aoMat, "mirelight_contact_ao_strips", false, false),
  ];
  for (const m of flushed) {
    if (m) root.add(m);
  }

  let meshCount = 0;
  let triangleCount = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      meshCount++;
      const g = obj.geometry;
      const count = g.index ? g.index.count : g.attributes.position?.count ?? 0;
      const instances = obj instanceof THREE.InstancedMesh ? obj.count : 1;
      triangleCount += Math.floor((count / 3) * instances);
    } else if (obj instanceof THREE.Sprite || obj instanceof THREE.Points) {
      meshCount++;
    }
  });

  const stats: MirelightRealismStats = {
    meshCount,
    drawCallsEstimated: meshCount,
    triangleCount,
    pointLightCount: dynamicLights.length,
  };

  let elapsed = 0;
  const update = (dt: number, state: MirelightDynamicState = {}) => {
    elapsed += dt;
    textures.waterNormalA.offset.set(elapsed * 0.018, elapsed * 0.011);

    for (const dl of dynamicLights) {
      const flick = Math.sin(elapsed * 7.3 + dl.phase) * 0.06 + Math.sin(elapsed * 13.7 + dl.phase) * 0.04;
      dl.light.intensity = dl.baseIntensity * (1 + flick);
    }
    for (let i = 0; i < haloSprites.length; i++) {
      const base = i === 0 ? 2.4 : 1.75;
      const pulse = 1 + Math.sin(elapsed * 6.4 + i * 1.7) * 0.06;
      haloSprites[i].scale.set(base * pulse, base * pulse, 1);
    }

    for (const vp of animatedVentPlumes) {
      vp.group.rotation.y = elapsed * 0.14 + vp.phase;
      vp.group.position.y = vp.baseY + Math.sin(elapsed * 1.3 + vp.phase) * 0.08;
    }

    if (state.powerOn) {
      flywheelA.rotation.x += dt * 4.5;
      flywheelB.rotation.x -= dt * 4.5;
    }

    redBeaconMat.emissiveIntensity = Math.sin(elapsed * 3.8) > 0 ? 3.2 : 0.4;

    const zp = Math.max(0, Math.min(1, state.ziplineProgress ?? 0.38));
    trolleyMesh.position.set(
      aA.x + (aB.x - aA.x) * zp,
      aA.y + (aB.y - aA.y) * zp - 0.18,
      aA.z + (aB.z - aA.z) * zp,
    );

    skiffGroup.position.y = ATMOSPHERE_PRESET.waterLevelY + 0.14 + Math.sin(elapsed * 1.4) * 0.04;
    skiffGroup.rotation.z = Math.sin(elapsed * 1.1) * 0.03;

    const posAttr = pGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < particleCount; i++) {
      posAttr.setY(i, pBaseY[i] + Math.sin(elapsed * 0.9 + pPhase[i]) * 0.28);
    }
    posAttr.needsUpdate = true;
  };

  return {
    root,
    stats,
    update,
    dispose: () => {
      textures.dispose();
      foliage.dispose();
      for (const m of flushed) {
        if (m) m.geometry.dispose();
      }
      for (const d of disposables) d.dispose();
    },
  };
}
