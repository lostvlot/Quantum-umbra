// @ts-nocheck
/**
 * Project Quantum Umbra: The Infinite Dead — Realistic PBR Weapon Viewmodels.
 *
 * All 6 live weapons built to unmistakable real-firearm silhouettes, proportions,
 * and procedural 512×512 PBR finishes (Three.js r188).
 *
 * Coordinate convention:
 *   - Units: metres
 *   - Muzzle points along -Z
 *   - +Y is up, +X is right (camera space)
 *   - Static parts merged per material -> <= 12 draw calls & <= 8,000 tris/weapon
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  applyForgeCamoToMaterials,
  createFirearmMaterialLibrary,
  type FirearmMaterialLibrary,
  type ForgeCamoSpec,
  type ForgeTier,
} from "./pbrTextures";

export type WeaponId =
  | "kestrel"
  | "ripper"
  | "breachmaw"
  | "vesper"
  | "longwake"
  | "resonator";

export const WEAPON_IDS: readonly WeaponId[] = [
  "kestrel",
  "ripper",
  "breachmaw",
  "vesper",
  "longwake",
  "resonator",
] as const;

export interface WeaponMetadata {
  id: WeaponId;
  displayName: string;
  category: string;
  lengthMeters: number;
  hipPose: { pos: [number, number, number]; rot: [number, number, number] };
}

export const WEAPON_CATALOG: Record<WeaponId, WeaponMetadata> = {
  kestrel: {
    id: "kestrel",
    displayName: "Kestrel-9",
    category: "9mm Tactical Handgun",
    lengthMeters: 0.21,
    hipPose: { pos: [0.16, -0.17, -0.34], rot: [0.02, -0.06, -0.02] },
  },
  ripper: {
    id: "ripper",
    displayName: "Ripper SMG",
    category: "9mm Compact Submachine Gun",
    lengthMeters: 0.54,
    hipPose: { pos: [0.19, -0.18, -0.40], rot: [0.01, -0.07, -0.02] },
  },
  breachmaw: {
    id: "breachmaw",
    displayName: "Breachmaw",
    category: "12-Gauge Pump Combat Shotgun",
    lengthMeters: 0.88,
    hipPose: { pos: [0.21, -0.19, -0.42], rot: [0.015, -0.075, -0.02] },
  },
  vesper: {
    id: "vesper",
    displayName: "Vesper Carbine",
    category: "5.56mm Tactical Assault Rifle",
    lengthMeters: 0.82,
    hipPose: { pos: [0.20, -0.185, -0.41], rot: [0.01, -0.07, -0.02] },
  },
  longwake: {
    id: "longwake",
    displayName: "Longwake Rail",
    category: "Electromagnetic Precision Railgun",
    lengthMeters: 1.06,
    hipPose: { pos: [0.21, -0.195, -0.44], rot: [0.01, -0.07, -0.02] },
  },
  resonator: {
    id: "resonator",
    displayName: "Umbra Resonator",
    category: "Dark-Science Containment Launcher",
    lengthMeters: 0.78,
    hipPose: { pos: [0.21, -0.19, -0.42], rot: [0.015, -0.07, -0.02] },
  },
};

export interface WeaponAnchors {
  muzzle: THREE.Object3D;
  eject: THREE.Object3D;
  adsSight: THREE.Object3D;
  leftHandIK: THREE.Object3D;
  magazine: THREE.Group;
  boltOrSlide: THREE.Group;
}

export interface WeaponStats {
  drawCalls: number;
  triangles: number;
  materialsUsed: number;
}

export interface WeaponModel {
  id: WeaponId;
  meta: WeaponMetadata;
  root: THREE.Group;
  anchors: WeaponAnchors;
  /** Exact camera-space root position that places adsSight dead-center at (0, 0, -adsZ). */
  adsOffset: THREE.Vector3;
  hipPose: { pos: [number, number, number]; rot: [number, number, number] };
  camoTargets: THREE.MeshStandardMaterial[];
  emissiveTargets: THREE.MeshStandardMaterial[];
  stats: WeaponStats;
  currentTier: ForgeTier;
  applyForgeTier(tier: ForgeTier): ForgeCamoSpec;
  dispose(): void;
}

export interface BuildWeaponOptions {
  /** Shared material library (reused across multiple guns to avoid re-generating textures). */
  materials?: FirearmMaterialLibrary;
  /** Procedural PBR texture resolution when creating a standalone library (default 512). */
  textureSize?: number;
  /** Initial Forge upgrade tier (0 = factory, 1..3 = upgraded camo). */
  forgeTier?: ForgeTier;
}

// ---------------------------------------------------------------------------
// Geometry batcher — merges all parts sharing a material into 1 draw call
// ---------------------------------------------------------------------------

type V3 = [number, number, number];

class MaterialBatcher {
  private buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(geo: THREE.BufferGeometry, mat: THREE.Material, pos?: V3, rot?: V3, scale?: V3): void {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    if (!g.getAttribute("uv")) {
      const count = g.getAttribute("position").count;
      g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== "position" && key !== "normal" && key !== "uv") {
        g.deleteAttribute(key);
      }
    }
    if (pos || rot || scale) {
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      if (rot) q.setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], "XYZ"));
      const p = pos ? new THREE.Vector3(pos[0], pos[1], pos[2]) : new THREE.Vector3();
      const s = scale ? new THREE.Vector3(scale[0], scale[1], scale[2]) : new THREE.Vector3(1, 1, 1);
      m.compose(p, q, s);
      g.applyMatrix4(m);
    }
    normalizeTriplanarUVs(g, 4.0);
    let list = this.buckets.get(mat);
    if (!list) {
      list = [];
      this.buckets.set(mat, list);
    }
    list.push(g);
  }

  box(mat: THREE.Material, size: V3, pos?: V3, rot?: V3): void {
    this.add(new THREE.BoxGeometry(size[0], size[1], size[2]), mat, pos, rot);
  }

  /** Beveled box using chamfered extrusion along X for crisp specular edge catch. */
  chamferBox(mat: THREE.Material, size: V3, pos?: V3, rot?: V3, bevel = 0.0022): void {
    const [w, h, l] = size;
    const b = Math.min(bevel, w * 0.28, h * 0.28, l * 0.28);
    const hz = l / 2 - b;
    const hy = h / 2 - b;
    const pts: Array<[number, number]> = [
      [-hz, -hy],
      [hz, -hy],
      [hz, hy],
      [-hz, hy],
    ];
    this.profile(mat, pts, w, pos, rot, b);
  }

  /** Cylinder aligned along axis ('x' | 'y' | 'z'). */
  cyl(
    mat: THREE.Material,
    rTop: number,
    rBot: number,
    len: number,
    axis: "x" | "y" | "z" = "z",
    seg = 14,
    pos?: V3,
    rot?: V3,
  ): void {
    const g = new THREE.CylinderGeometry(rTop, rBot, len, seg);
    if (axis === "z") g.rotateX(Math.PI / 2);
    else if (axis === "x") g.rotateZ(Math.PI / 2);
    this.add(g, mat, pos, rot);
  }

  /** Extruded 2D side profile in (z, y) coordinates, centered on X with thickness width. */
  profile(
    mat: THREE.Material,
    pts: Array<[number, number]>,
    width: number,
    pos?: V3,
    rot?: V3,
    bevel = 0.0018,
  ): void {
    const shape = new THREE.Shape();
    for (let i = 0; i < pts.length; i++) {
      const [z, y] = pts[i];
      if (i === 0) shape.moveTo(z, y);
      else shape.lineTo(z, y);
    }
    shape.closePath();
    const b = Math.max(0, Math.min(bevel, width * 0.35));
    const depth = Math.max(0.001, width - b * 2);
    const g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: b > 0,
      bevelThickness: b,
      bevelSize: b,
      bevelSegments: 1,
      curveSegments: 4,
    });
    g.translate(0, 0, -depth / 2);
    g.rotateY(-Math.PI / 2);
    this.add(g, mat, pos, rot);
  }

  torus(
    mat: THREE.Material,
    r: number,
    tube: number,
    pos?: V3,
    rot?: V3,
    radialSeg = 8,
    tubularSeg = 18,
  ): void {
    this.add(new THREE.TorusGeometry(r, tube, radialSeg, tubularSeg), mat, pos, rot);
  }

  tube(
    mat: THREE.Material,
    points: V3[],
    radius: number,
    tubularSeg = 18,
    radialSeg = 8,
  ): void {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1], p[2])));
    this.add(new THREE.TubeGeometry(curve, tubularSeg, radius, radialSeg, false), mat);
  }

  sphere(mat: THREE.Material, r: number, pos?: V3, seg = 12): void {
    this.add(new THREE.SphereGeometry(r, seg, Math.max(6, seg >> 1)), mat, pos);
  }

  /** Adds a realistic notched Picatinny rail along Z from zFront to zRear at height y. */
  picatinnyRail(
    mat: THREE.Material,
    y: number,
    zFront: number,
    zRear: number,
    width = 0.021,
    inverted = false,
  ): void {
    const len = Math.abs(zRear - zFront);
    const midZ = (zFront + zRear) / 2;
    const sign = inverted ? -1 : 1;
    this.box(mat, [width * 0.78, 0.0045, len], [0, y + sign * 0.0022, midZ]);
    const step = 0.011;
    const count = Math.max(2, Math.floor(len / step));
    const startZ = Math.min(zFront, zRear) + step * 0.5;
    for (let i = 0; i < count; i++) {
      this.box(mat, [width, 0.0036, 0.0055], [0, y + sign * 0.0055, startZ + i * step]);
    }
  }

  /** Adds a curved tactical trigger + trigger guard assembly. */
  triggerAssembly(
    guardMat: THREE.Material,
    triggerMat: THREE.Material,
    zCenter: number,
    yTop: number,
    width = 0.012,
  ): void {
    this.box(guardMat, [width, 0.0035, 0.024], [0, yTop - 0.012, zCenter - 0.016], [0.95, 0, 0]);
    this.box(guardMat, [width, 0.0035, 0.032], [0, yTop - 0.024, zCenter]);
    this.box(guardMat, [width, 0.0035, 0.022], [0, yTop - 0.013, zCenter + 0.015], [-0.95, 0, 0]);
    this.profile(
      triggerMat,
      [
        [zCenter + 0.002, yTop],
        [zCenter + 0.005, yTop - 0.009],
        [zCenter + 0.001, yTop - 0.018],
        [zCenter - 0.003, yTop - 0.016],
        [zCenter + 0.001, yTop - 0.009],
        [zCenter - 0.002, yTop],
      ],
      0.0045,
      undefined,
      undefined,
      0.0008,
    );
  }

  /** Builds merged meshes and attaches them to target. */
  flushTo(target: THREE.Object3D, prefix: string): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    let idx = 0;
    for (const [mat, list] of this.buckets.entries()) {
      if (list.length === 0) continue;
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (list.length > 1) {
        for (const g of list) g.dispose();
      }
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = prefix + "_part_" + String(idx++);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      target.add(mesh);
      meshes.push(mesh);
    }
    this.buckets.clear();
    return meshes;
  }
}

function normalizeTriplanarUVs(geo: THREE.BufferGeometry, scale: number): void {
  const pos = geo.getAttribute("position");
  const norm = geo.getAttribute("normal");
  const uv = geo.getAttribute("uv");
  if (!pos || !norm || !uv) return;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));
    if (ax >= ay && ax >= az) {
      uv.setXY(i, z * scale, y * scale);
    } else if (ay >= ax && ay >= az) {
      uv.setXY(i, x * scale, z * scale);
    } else {
      uv.setXY(i, x * scale, y * scale);
    }
  }
  uv.needsUpdate = true;
}

function makeAnchor(parent: THREE.Object3D, name: string, pos: V3): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = name;
  o.position.set(pos[0], pos[1], pos[2]);
  parent.add(o);
  return o;
}

function computeStats(root: THREE.Object3D): WeaponStats {
  let drawCalls = 0;
  let triangles = 0;
  const mats = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      drawCalls += 1;
      const g = obj.geometry;
      if (g.index) triangles += Math.floor(g.index.count / 3);
      else if (g.getAttribute("position")) triangles += Math.floor(g.getAttribute("position").count / 3);
      if (Array.isArray(obj.material)) obj.material.forEach((m) => mats.add(m));
      else mats.add(obj.material);
    }
  });
  return { drawCalls, triangles, materialsUsed: mats.size };
}

// ---------------------------------------------------------------------------
// 1. KESTREL-9 — Tactical 9mm Semi-Auto Handgun (~0.21m)
// ---------------------------------------------------------------------------

function buildKestrel(root: THREE.Group, m: FirearmMaterialLibrary): WeaponAnchors {
  const s = new MaterialBatcher();
  const slideB = new MaterialBatcher();
  const magB = new MaterialBatcher();

  // Lower polymer frame & dust cover
  s.chamferBox(m.stippledPolymer, [0.029, 0.017, 0.168], [0, -0.004, -0.032], undefined, 0.0022);
  // Beavertail tang at rear of frame
  s.profile(
    m.stippledPolymer,
    [
      [0.044, 0.005],
      [0.068, 0.006],
      [0.072, -0.004],
      [0.056, -0.015],
      [0.044, -0.012],
    ],
    0.027,
    undefined,
    undefined,
    0.002,
  );

  // Realistic ~105° angled stippled polymer grip
  s.profile(
    m.stippledPolymer,
    [
      [0.018, -0.010],
      [0.058, -0.008],
      [0.088, -0.104],
      [0.044, -0.110],
    ],
    0.029,
    undefined,
    undefined,
    0.0032,
  );
  // Frontstrap & backstrap checkering panels
  s.box(m.knurledSteel, [0.022, 0.070, 0.0045], [0, -0.058, 0.032], [-0.28, 0, 0]);
  s.box(m.knurledSteel, [0.022, 0.068, 0.0045], [0, -0.056, 0.072], [-0.28, 0, 0]);

  // Undercut trigger guard & curved steel trigger
  s.triggerAssembly(m.stippledPolymer, m.brushedGunmetal, -0.008, -0.011, 0.013);

  // Frame controls: slide stop, takedown lever, mag release
  s.box(m.brushedGunmetal, [0.033, 0.0045, 0.024], [0, 0.003, 0.010]);
  s.cyl(m.brushedGunmetal, 0.004, 0.004, 0.033, "x", 10, [0, -0.003, -0.032]);
  s.cyl(m.brushedGunmetal, 0.0035, 0.0035, 0.032, "x", 10, [0, -0.024, 0.022]);

  // Crowned steel barrel + exposed chamber hood + brass 9mm hint
  s.cyl(m.brushedGunmetal, 0.0068, 0.0068, 0.128, "z", 14, [0, 0.015, -0.064]);
  s.cyl(m.anodizedAluminum, 0.0046, 0.0046, 0.006, "z", 12, [0, 0.015, -0.127]);
  s.cyl(m.brushedGunmetal, 0.0042, 0.0042, 0.085, "z", 10, [0, 0.002, -0.076]);
  s.cyl(m.weatheredBrass, 0.0048, 0.0048, 0.018, "z", 10, [0.004, 0.016, -0.022]);

  // Bottom Picatinny rail + compact tactical weapon light
  s.picatinnyRail(m.stippledPolymer, -0.013, -0.110, -0.056, 0.019, true);
  s.chamferBox(m.anodizedAluminum, [0.025, 0.020, 0.054], [0, -0.026, -0.088], undefined, 0.0025);
  s.cyl(m.anodizedAluminum, 0.0115, 0.011, 0.022, "z", 14, [0, -0.026, -0.120]);
  s.torus(m.brushedGunmetal, 0.0112, 0.0018, [0, -0.026, -0.130], undefined, 8, 14);
  s.cyl(m.opticGlass, 0.0095, 0.0095, 0.003, "z", 14, [0, -0.026, -0.131]);

  // Animated Reciprocating CNC Milled Steel Slide
  const slideGroup = new THREE.Group();
  slideGroup.name = "slide";
  slideB.chamferBox(m.parkerizedSteel, [0.028, 0.027, 0.086], [0, 0.016, -0.079], undefined, 0.0032);
  slideB.chamferBox(m.parkerizedSteel, [0.028, 0.027, 0.068], [0, 0.016, 0.026], undefined, 0.0032);
  slideB.chamferBox(m.parkerizedSteel, [0.012, 0.026, 0.032], [-0.008, 0.016, -0.022], undefined, 0.002);
  slideB.box(m.parkerizedSteel, [0.014, 0.009, 0.032], [0.007, 0.007, -0.022]);
  for (let i = 0; i < 6; i++) {
    const z = 0.016 + i * 0.0065;
    slideB.box(m.anodizedAluminum, [0.0294, 0.018, 0.0024], [0, 0.015, z], [0.22, 0, 0]);
  }
  for (let i = 0; i < 4; i++) {
    const z = -0.104 + i * 0.0065;
    slideB.box(m.anodizedAluminum, [0.0294, 0.016, 0.0022], [0, 0.015, z], [0.22, 0, 0]);
  }
  // Rear U-notch iron sight + 2 green tritium dots
  slideB.box(m.anodizedAluminum, [0.006, 0.0075, 0.009], [-0.007, 0.033, 0.050]);
  slideB.box(m.anodizedAluminum, [0.006, 0.0075, 0.009], [0.007, 0.033, 0.050]);
  slideB.box(m.anodizedAluminum, [0.018, 0.0025, 0.009], [0, 0.030, 0.050]);
  slideB.sphere(m.tritiumGreen, 0.0014, [-0.007, 0.034, 0.0548], 8);
  slideB.sphere(m.tritiumGreen, 0.0014, [0.007, 0.034, 0.0548], 8);
  // Front blade iron sight + green tritium dot
  slideB.box(m.anodizedAluminum, [0.0038, 0.0078, 0.011], [0, 0.033, -0.114]);
  slideB.sphere(m.tritiumGreen, 0.0015, [0, 0.034, -0.1082], 8);
  slideB.flushTo(slideGroup, "kestrel_slide");
  root.add(slideGroup);

  // Detachable Magazine with Flared Baseplate
  const magGroup = new THREE.Group();
  magGroup.name = "mag";
  magB.profile(
    m.anodizedAluminum,
    [
      [0.024, -0.020],
      [0.052, -0.018],
      [0.083, -0.114],
      [0.049, -0.118],
    ],
    0.021,
    undefined,
    undefined,
    0.0012,
  );
  magB.chamferBox(m.anodizedAluminum, [0.030, 0.011, 0.042], [0, -0.114, 0.068], [-0.14, 0, 0], 0.002);
  magB.flushTo(magGroup, "kestrel_mag");
  root.add(magGroup);

  s.flushTo(root, "kestrel_static");

  return {
    muzzle: makeAnchor(root, "muzzle", [0, 0.015, -0.130]),
    eject: makeAnchor(root, "eject", [0.016, 0.018, -0.022]),
    adsSight: makeAnchor(root, "adsSight", [0, 0.034, 0.055]),
    leftHandIK: makeAnchor(root, "leftHandIK", [-0.018, -0.048, 0.036]),
    magazine: magGroup,
    boltOrSlide: slideGroup,
  };
}

// ---------------------------------------------------------------------------
// 2. RIPPER SMG — Compact Tactical Submachine Gun (~0.54m)
// ---------------------------------------------------------------------------

function buildRipper(root: THREE.Group, m: FirearmMaterialLibrary): WeaponAnchors {
  const s = new MaterialBatcher();
  const magB = new MaterialBatcher();
  const boltB = new MaterialBatcher();

  // Chamfered CNC Upper Receiver (Anodized Aluminum)
  s.chamferBox(m.anodizedAluminum, [0.040, 0.042, 0.215], [0, 0.022, -0.020], undefined, 0.0035);
  // Lower Receiver + Flared Angled Magwell (Stippled Polymer)
  s.profile(
    m.stippledPolymer,
    [
      [-0.115, 0.004],
      [0.088, 0.004],
      [0.088, -0.024],
      [-0.030, -0.024],
      [-0.045, -0.058],
      [-0.095, -0.054],
      [-0.112, -0.020],
    ],
    0.038,
    undefined,
    undefined,
    0.0025,
  );
  // Ergonomic angled pistol grip
  s.profile(
    m.stippledPolymer,
    [
      [0.032, -0.020],
      [0.070, -0.020],
      [0.098, -0.118],
      [0.056, -0.122],
    ],
    0.030,
    undefined,
    undefined,
    0.003,
  );
  s.triggerAssembly(m.stippledPolymer, m.brushedGunmetal, 0.008, -0.022, 0.013);
  s.cyl(m.brushedGunmetal, 0.006, 0.006, 0.042, "x", 10, [0, -0.010, 0.048]);

  // Perforated M-LOK / Ventilated Heat-Shield Front Shroud
  s.chamferBox(m.parkerizedSteel, [0.038, 0.040, 0.145], [0, 0.020, -0.195], undefined, 0.0045);
  for (let i = 0; i < 4; i++) {
    const z = -0.145 - i * 0.030;
    s.box(m.anodizedAluminum, [0.040, 0.010, 0.018], [0, 0.022, z]);
  }
  // Angled handstop / micro foregrip under shroud
  s.profile(
    m.stippledPolymer,
    [
      [-0.235, 0.001],
      [-0.165, 0.001],
      [-0.175, -0.022],
      [-0.215, -0.034],
      [-0.238, -0.028],
    ],
    0.022,
    undefined,
    undefined,
    0.002,
  );

  // Short Compensated / Integrally Suppressed Barrel
  s.cyl(m.parkerizedSteel, 0.0135, 0.014, 0.095, "z", 16, [0, 0.022, -0.305]);
  s.cyl(m.brushedGunmetal, 0.0145, 0.0145, 0.012, "z", 16, [0, 0.022, -0.268]);
  s.cyl(m.brushedGunmetal, 0.0142, 0.0135, 0.016, "z", 16, [0, 0.022, -0.348]);
  s.cyl(m.anodizedAluminum, 0.0065, 0.0065, 0.008, "z", 12, [0, 0.022, -0.354]);

  // Retractable Twin-Rod Wire / Folding Skeleton Stock
  s.chamferBox(m.anodizedAluminum, [0.039, 0.046, 0.026], [0, 0.014, 0.098], undefined, 0.0025);
  s.cyl(m.brushedGunmetal, 0.0042, 0.0042, 0.168, "z", 10, [-0.014, 0.028, 0.184]);
  s.cyl(m.brushedGunmetal, 0.0042, 0.0042, 0.168, "z", 10, [0.014, 0.028, 0.184]);
  s.cyl(m.brushedGunmetal, 0.0038, 0.0038, 0.166, "z", 10, [0, -0.006, 0.184], [-0.14, 0, 0]);
  s.profile(
    m.stippledPolymer,
    [
      [0.258, 0.038],
      [0.278, 0.036],
      [0.282, -0.056],
      [0.260, -0.058],
    ],
    0.034,
    undefined,
    undefined,
    0.003,
  );

  // Continuous Top Picatinny Rail + Compact Micro Reflex Sight
  s.picatinnyRail(m.anodizedAluminum, 0.043, -0.258, 0.078, 0.021);
  s.chamferBox(m.anodizedAluminum, [0.026, 0.012, 0.048], [0, 0.056, -0.015], undefined, 0.0018);
  s.box(m.anodizedAluminum, [0.004, 0.024, 0.036], [-0.012, 0.073, -0.018]);
  s.box(m.anodizedAluminum, [0.004, 0.024, 0.036], [0.012, 0.073, -0.018]);
  s.box(m.anodizedAluminum, [0.028, 0.004, 0.036], [0, 0.084, -0.018]);
  s.box(m.opticGlass, [0.021, 0.020, 0.0025], [0, 0.073, -0.024]);
  s.sphere(m.reticleRed, 0.0018, [0, 0.073, -0.022], 8);

  // Animated Side Charging Handle & Bolt Carrier
  const boltGroup = new THREE.Group();
  boltGroup.name = "bolt";
  boltB.box(m.brushedGunmetal, [0.010, 0.016, 0.044], [0.016, 0.024, -0.038]);
  boltB.cyl(m.brushedGunmetal, 0.0045, 0.0045, 0.028, "x", 10, [-0.028, 0.030, -0.132]);
  boltB.cyl(m.brushedGunmetal, 0.0065, 0.0065, 0.012, "x", 10, [-0.038, 0.030, -0.132]);
  boltB.flushTo(boltGroup, "ripper_bolt");
  root.add(boltGroup);

  // Detachable Smooth Curved 9mm Stick Magazine
  const magGroup = new THREE.Group();
  magGroup.name = "mag";
  magB.profile(
    m.stippledPolymer,
    [
      [-0.088, -0.045],
      [-0.052, -0.048],
      [-0.068, -0.120],
      [-0.094, -0.185],
      [-0.128, -0.224],
      [-0.156, -0.208],
      [-0.124, -0.168],
      [-0.100, -0.112],
    ],
    0.023,
    undefined,
    undefined,
    0.0022,
  );
  magB.chamferBox(m.stippledPolymer, [0.027, 0.009, 0.036], [0, -0.219, -0.143], [0.48, 0, 0], 0.0018);
  magB.flushTo(magGroup, "ripper_mag");
  root.add(magGroup);

  s.flushTo(root, "ripper_static");

  return {
    muzzle: makeAnchor(root, "muzzle", [0, 0.022, -0.358]),
    eject: makeAnchor(root, "eject", [0.022, 0.024, -0.038]),
    adsSight: makeAnchor(root, "adsSight", [0, 0.073, 0.004]),
    leftHandIK: makeAnchor(root, "leftHandIK", [-0.015, -0.015, -0.195]),
    magazine: magGroup,
    boltOrSlide: boltGroup,
  };
}

// ---------------------------------------------------------------------------
// 3. BREACHMAW — Classic 12-Gauge Pump-Action Combat Shotgun (~0.88m)
// ---------------------------------------------------------------------------

function buildBreachmaw(root: THREE.Group, m: FirearmMaterialLibrary): WeaponAnchors {
  const s = new MaterialBatcher();
  const pumpB = new MaterialBatcher();
  const magB = new MaterialBatcher();

  // Chamfered Steel Shotgun Receiver
  s.chamferBox(m.parkerizedSteel, [0.040, 0.062, 0.195], [0, 0.014, 0.010], undefined, 0.0045);
  // Right-side milled ejection port recess + peeking RED brass-hulled 12ga shell
  s.box(m.brushedGunmetal, [0.006, 0.022, 0.072], [0.019, 0.022, -0.016]);
  s.cyl(m.shellRed, 0.0085, 0.0085, 0.042, "z", 12, [0.016, 0.022, -0.022]);
  s.cyl(m.weatheredBrass, 0.0088, 0.0088, 0.014, "z", 12, [0.016, 0.022, 0.005]);

  // Left-Side 4-Shell Tactical Receiver Saddle (4 Red & Brass 12ga Shells)
  s.chamferBox(m.stippledPolymer, [0.010, 0.036, 0.106], [-0.024, 0.012, 0.006], undefined, 0.0018);
  for (let i = 0; i < 4; i++) {
    const z = -0.032 + i * 0.025;
    s.cyl(m.shellRed, 0.0092, 0.0092, 0.044, "y", 12, [-0.031, 0.010, z]);
    s.cyl(m.weatheredBrass, 0.0095, 0.0095, 0.014, "y", 12, [-0.031, 0.036, z]);
    s.cyl(m.weatheredBrass, 0.0105, 0.0105, 0.0025, "y", 12, [-0.031, 0.043, z]);
  }

  // Thick Blued/Parkerized 12-Gauge Barrel
  s.cyl(m.parkerizedSteel, 0.0122, 0.0135, 0.500, "z", 16, [0, 0.034, -0.335]);
  s.cyl(m.anodizedAluminum, 0.0095, 0.0095, 0.008, "z", 14, [0, 0.034, -0.583]);
  // Elevated Ventilated Heat-Shield Shroud over barrel
  s.cyl(m.parkerizedSteel, 0.0168, 0.0168, 0.340, "z", 14, [0, 0.038, -0.275]);
  for (let i = 0; i < 9; i++) {
    const z = -0.130 - i * 0.034;
    s.box(m.brushedGunmetal, [0.020, 0.006, 0.016], [0, 0.053, z]);
  }
  // Ghost-ring rear sight & classic brass bead front sight
  s.torus(m.parkerizedSteel, 0.0075, 0.002, [0, 0.056, 0.072], undefined, 8, 16);
  s.box(m.parkerizedSteel, [0.018, 0.008, 0.014], [0, 0.048, 0.072]);
  s.box(m.parkerizedSteel, [0.005, 0.010, 0.012], [0, 0.051, -0.568]);
  s.sphere(m.weatheredBrass, 0.0032, [0, 0.057, -0.568], 10);

  // Full-Length Under-Barrel Tubular Magazine + Knurled Cap + Barrel Clamp
  s.cyl(m.parkerizedSteel, 0.0125, 0.0125, 0.445, "z", 14, [0, 0.006, -0.308]);
  s.cyl(m.knurledSteel, 0.0142, 0.0142, 0.028, "z", 14, [0, 0.006, -0.535]);
  s.chamferBox(m.brushedGunmetal, [0.028, 0.054, 0.018], [0, 0.020, -0.495], undefined, 0.002);

  // Trigger Guard & Curved Trigger
  s.triggerAssembly(m.stippledPolymer, m.brushedGunmetal, 0.055, -0.016, 0.014);

  // Classic Sloped Oiled-Walnut Combat Buttstock + Rubber Recoil Pad
  s.profile(
    m.oiledWalnut,
    [
      [0.104, 0.036],
      [0.155, 0.018],
      [0.375, 0.002],
      [0.382, -0.118],
      [0.165, -0.058],
      [0.104, -0.020],
    ],
    0.038,
    undefined,
    undefined,
    0.0055,
  );
  s.profile(
    m.stippledPolymer,
    [
      [0.375, 0.002],
      [0.398, -0.001],
      [0.405, -0.120],
      [0.382, -0.118],
    ],
    0.039,
    undefined,
    undefined,
    0.003,
  );

  // Animated Ribbed Oiled-Walnut Pump Forend + Twin Brushed-Steel Action Bars
  const pumpGroup = new THREE.Group();
  pumpGroup.name = "pump";
  pumpB.cyl(m.oiledWalnut, 0.022, 0.022, 0.178, "z", 16, [0, 0.004, -0.285]);
  for (let i = 0; i < 8; i++) {
    const z = -0.215 - i * 0.020;
    pumpB.torus(m.oiledWalnut, 0.0225, 0.0028, [0, 0.004, z], undefined, 6, 16);
  }
  pumpB.box(m.brushedGunmetal, [0.004, 0.008, 0.165], [-0.018, 0.006, -0.145]);
  pumpB.box(m.brushedGunmetal, [0.004, 0.008, 0.165], [0.018, 0.006, -0.145]);
  pumpB.flushTo(pumpGroup, "breachmaw_pump");
  root.add(pumpGroup);

  // Shell Loading Lifter / Magazine Anchor Group
  const magGroup = new THREE.Group();
  magGroup.name = "mag";
  magB.box(m.brushedGunmetal, [0.024, 0.004, 0.068], [0, -0.017, -0.010]);
  magB.flushTo(magGroup, "breachmaw_lifter");
  root.add(magGroup);

  s.flushTo(root, "breachmaw_static");

  return {
    muzzle: makeAnchor(root, "muzzle", [0, 0.034, -0.586]),
    eject: makeAnchor(root, "eject", [0.024, 0.022, -0.016]),
    adsSight: makeAnchor(root, "adsSight", [0, 0.056, 0.088]),
    leftHandIK: makeAnchor(root, "leftHandIK", [0, -0.016, -0.285]),
    magazine: magGroup,
    boltOrSlide: pumpGroup,
  };
}

// ---------------------------------------------------------------------------
// 4. VESPER CARBINE — Modern AR-15 / M4 / HK416 Tactical Assault Rifle (~0.82m)
// ---------------------------------------------------------------------------

function buildVesper(root: THREE.Group, m: FirearmMaterialLibrary): WeaponAnchors {
  const s = new MaterialBatcher();
  const magB = new MaterialBatcher();
  const boltB = new MaterialBatcher();

  // Flat-Top AR-15 Upper Receiver (Anodized Aluminum)
  s.chamferBox(m.anodizedAluminum, [0.038, 0.044, 0.195], [0, 0.026, -0.012], undefined, 0.0032);
  // Brass deflector wedge & Forward Assist plunger on right side
  s.profile(
    m.anodizedAluminum,
    [
      [0.012, 0.032],
      [0.034, 0.032],
      [0.026, 0.014],
      [0.012, 0.014],
    ],
    0.014,
    [0.022, 0, 0],
    undefined,
    0.0018,
  );
  s.cyl(m.parkerizedSteel, 0.0065, 0.0075, 0.036, "z", 10, [0.022, 0.018, 0.050], [0, 0.28, 0]);
  // Ejection port dust cover flipped open underneath port
  s.box(m.parkerizedSteel, [0.003, 0.014, 0.062], [0.021, 0.009, -0.024], [0, 0, -0.35]);
  // T-handle charging handle at rear of upper
  s.box(m.brushedGunmetal, [0.044, 0.008, 0.014], [0, 0.042, 0.090]);

  // Lower Receiver with Flared Magwell
  s.profile(
    m.anodizedAluminum,
    [
      [-0.104, 0.006],
      [0.086, 0.006],
      [0.086, -0.022],
      [-0.016, -0.022],
      [-0.034, -0.058],
      [-0.098, -0.052],
      [-0.106, -0.014],
    ],
    0.036,
    undefined,
    undefined,
    0.0025,
  );
  // Ergonomic angled AR pistol grip (Stippled Polymer)
  s.profile(
    m.stippledPolymer,
    [
      [0.040, -0.018],
      [0.076, -0.018],
      [0.106, -0.118],
      [0.064, -0.122],
    ],
    0.030,
    undefined,
    undefined,
    0.0035,
  );
  s.triggerAssembly(m.anodizedAluminum, m.brushedGunmetal, 0.016, -0.020, 0.013);

  // Free-Float Octagonal M-LOK Vented Handguard
  s.cyl(m.anodizedAluminum, 0.0245, 0.0255, 0.255, "z", 8, [0, 0.024, -0.236], [0, 0, Math.PI / 8]);
  for (let i = 0; i < 5; i++) {
    const z = -0.145 - i * 0.044;
    s.box(m.parkerizedSteel, [0.050, 0.009, 0.026], [0, 0.024, z]);
  }
  // Low-profile steel gas block + brushed-steel gas tube inside handguard
  s.box(m.parkerizedSteel, [0.018, 0.024, 0.026], [0, 0.030, -0.345]);
  s.cyl(m.brushedGunmetal, 0.0026, 0.0026, 0.240, "z", 8, [0, 0.039, -0.225]);
  // Free-floating Steel Barrel + Classic Slotted Birdcage Flash Hider
  s.cyl(m.parkerizedSteel, 0.0085, 0.0095, 0.365, "z", 14, [0, 0.024, -0.295]);
  s.cyl(m.parkerizedSteel, 0.0115, 0.0110, 0.048, "z", 12, [0, 0.024, -0.495]);
  s.cyl(m.brushedGunmetal, 0.012, 0.012, 0.008, "z", 12, [0, 0.024, -0.516]);
  s.cyl(m.anodizedAluminum, 0.0055, 0.0055, 0.008, "z", 10, [0, 0.024, -0.520]);

  // Continuous Full-Length Top Picatinny Rail
  s.picatinnyRail(m.anodizedAluminum, 0.047, -0.358, 0.078, 0.021);
  s.box(m.parkerizedSteel, [0.018, 0.014, 0.016], [0, 0.058, -0.345]);
  s.box(m.parkerizedSteel, [0.020, 0.013, 0.018], [0, 0.058, 0.068]);

  // EOTech-Style Holographic Optic on Top Rail
  s.chamferBox(m.anodizedAluminum, [0.034, 0.016, 0.082], [0, 0.062, -0.042], undefined, 0.002);
  s.box(m.anodizedAluminum, [0.005, 0.034, 0.046], [-0.018, 0.084, -0.024]);
  s.box(m.anodizedAluminum, [0.005, 0.034, 0.046], [0.018, 0.084, -0.024]);
  s.box(m.anodizedAluminum, [0.041, 0.005, 0.046], [0, 0.100, -0.024]);
  s.box(m.opticGlass, [0.031, 0.028, 0.003], [0, 0.084, -0.028]);
  s.sphere(m.reticleRed, 0.002, [0, 0.084, -0.026], 8);
  s.torus(m.reticleRed, 0.0065, 0.0008, [0, 0.084, -0.026], undefined, 6, 16);

  // Buffer Tube + Telescoping 6-Position Crane Buttstock
  s.cyl(m.parkerizedSteel, 0.0145, 0.0145, 0.190, "z", 14, [0, 0.024, 0.178]);
  s.cyl(m.brushedGunmetal, 0.017, 0.017, 0.014, "z", 10, [0, 0.024, 0.094]);
  s.profile(
    m.stippledPolymer,
    [
      [0.140, 0.042],
      [0.312, 0.042],
      [0.316, -0.072],
      [0.278, -0.072],
      [0.195, -0.026],
      [0.140, 0.004],
    ],
    0.040,
    undefined,
    undefined,
    0.004,
  );
  s.cyl(m.stippledPolymer, 0.014, 0.014, 0.148, "z", 12, [-0.016, 0.014, 0.228]);
  s.cyl(m.stippledPolymer, 0.014, 0.014, 0.148, "z", 12, [0.016, 0.014, 0.228]);

  // Animated Bolt Carrier inside Ejection Port
  const boltGroup = new THREE.Group();
  boltGroup.name = "bolt";
  boltB.box(m.brushedGunmetal, [0.012, 0.016, 0.056], [0.014, 0.026, -0.024]);
  boltB.flushTo(boltGroup, "vesper_bolt");
  root.add(boltGroup);

  // Detachable Curved 30-Round STANAG Magazine with Molded Ribs
  const magGroup = new THREE.Group();
  magGroup.name = "mag";
  magB.profile(
    m.anodizedAluminum,
    [
      [-0.094, -0.044],
      [-0.036, -0.046],
      [-0.040, -0.106],
      [-0.056, -0.172],
      [-0.114, -0.160],
      [-0.098, -0.102],
    ],
    0.023,
    undefined,
    undefined,
    0.002,
  );
  magB.box(m.anodizedAluminum, [0.0255, 0.088, 0.006], [0, -0.112, -0.068], [0.16, 0, 0]);
  magB.box(m.anodizedAluminum, [0.0255, 0.088, 0.006], [0, -0.112, -0.088], [0.16, 0, 0]);
  magB.chamferBox(m.stippledPolymer, [0.026, 0.008, 0.062], [0, -0.169, -0.086], [0.20, 0, 0], 0.0015);
  magB.flushTo(magGroup, "vesper_mag");
  root.add(magGroup);

  s.flushTo(root, "vesper_static");

  return {
    muzzle: makeAnchor(root, "muzzle", [0, 0.024, -0.522]),
    eject: makeAnchor(root, "eject", [0.022, 0.026, -0.024]),
    adsSight: makeAnchor(root, "adsSight", [0, 0.084, 0.005]),
    leftHandIK: makeAnchor(root, "leftHandIK", [0, 0.002, -0.245]),
    magazine: magGroup,
    boltOrSlide: boltGroup,
  };
}

// ---------------------------------------------------------------------------
// 5. LONGWAKE RAIL — Precision Electromagnetic Railgun / Sniper (~1.06m)
// ---------------------------------------------------------------------------

function buildLongwake(root: THREE.Group, m: FirearmMaterialLibrary): WeaponAnchors {
  const s = new MaterialBatcher();
  const magB = new MaterialBatcher();
  const boltB = new MaterialBatcher();

  // Long Sleek Precision Chassis & Receiver
  s.chamferBox(m.anodizedAluminum, [0.044, 0.056, 0.295], [0, 0.018, -0.018], undefined, 0.004);
  s.chamferBox(m.parkerizedSteel, [0.036, 0.026, 0.340], [0, -0.012, -0.200], undefined, 0.003);
  s.triggerAssembly(m.anodizedAluminum, m.brushedGunmetal, 0.034, -0.010, 0.013);

  // Twin Parallel Chamfered Magnetic Rail Barrels + Glowing Cyan Busbars
  s.chamferBox(m.brushedGunmetal, [0.026, 0.016, 0.495], [0, 0.034, -0.415], undefined, 0.0028);
  s.chamferBox(m.brushedGunmetal, [0.026, 0.016, 0.495], [0, 0.004, -0.415], undefined, 0.0028);
  s.box(m.railCyan, [0.022, 0.0055, 0.460], [0, 0.0245, -0.408]);
  s.box(m.railCyan, [0.022, 0.0055, 0.460], [0, 0.0135, -0.408]);
  // 8 Radial electromagnetic accelerator cooling fins
  for (let i = 0; i < 8; i++) {
    const z = -0.215 - i * 0.054;
    s.chamferBox(m.parkerizedSteel, [0.042, 0.054, 0.014], [0, 0.019, z], undefined, 0.002);
  }
  // Heavy Baffled Rectangular Muzzle Brake
  s.chamferBox(m.parkerizedSteel, [0.044, 0.044, 0.068], [0, 0.019, -0.688], undefined, 0.0035);
  s.box(m.anodizedAluminum, [0.046, 0.018, 0.014], [0, 0.019, -0.674]);
  s.box(m.anodizedAluminum, [0.046, 0.018, 0.014], [0, 0.019, -0.698]);

  // Top Picatinny Rail + Large Magnified Cylindrical Rifle Scope on Dual Rings
  s.picatinnyRail(m.anodizedAluminum, 0.046, -0.240, 0.110, 0.022);
  s.chamferBox(m.brushedGunmetal, [0.036, 0.034, 0.020], [0, 0.072, -0.095], undefined, 0.002);
  s.chamferBox(m.brushedGunmetal, [0.036, 0.034, 0.020], [0, 0.072, 0.025], undefined, 0.002);
  s.cyl(m.anodizedAluminum, 0.018, 0.018, 0.210, "z", 16, [0, 0.088, -0.025]);
  s.cyl(m.anodizedAluminum, 0.028, 0.018, 0.065, "z", 16, [0, 0.088, -0.160]);
  s.cyl(m.anodizedAluminum, 0.0285, 0.0285, 0.055, "z", 16, [0, 0.088, -0.218]);
  s.cyl(m.anodizedAluminum, 0.018, 0.024, 0.055, "z", 16, [0, 0.088, 0.098]);
  s.cyl(m.knurledSteel, 0.022, 0.022, 0.016, "z", 14, [0, 0.088, 0.068]);
  s.cyl(m.knurledSteel, 0.0095, 0.0095, 0.020, "y", 12, [0, 0.111, -0.035]);
  s.cyl(m.knurledSteel, 0.0095, 0.0095, 0.020, "x", 12, [0.024, 0.088, -0.035]);
  s.cyl(m.opticGlass, 0.0255, 0.0255, 0.004, "z", 16, [0, 0.088, -0.238]);
  s.cyl(m.opticGlass, 0.021, 0.021, 0.004, "z", 16, [0, 0.088, 0.124]);

  // Thumbhole Precision Buttstock with Adjustable Cheek Riser
  s.profile(
    m.stippledPolymer,
    [
      [0.125, 0.034],
      [0.370, 0.034],
      [0.375, -0.088],
      [0.335, -0.088],
      [0.330, 0.002],
      [0.145, 0.002],
    ],
    0.038,
    undefined,
    undefined,
    0.0035,
  );
  s.profile(
    m.stippledPolymer,
    [
      [0.060, -0.008],
      [0.098, -0.008],
      [0.122, -0.106],
      [0.340, -0.088],
      [0.340, -0.064],
      [0.138, -0.078],
      [0.102, -0.032],
      [0.084, -0.104],
    ],
    0.032,
    undefined,
    undefined,
    0.003,
  );
  s.chamferBox(m.stippledPolymer, [0.042, 0.018, 0.125], [0, 0.056, 0.245], undefined, 0.004);
  s.cyl(m.brushedGunmetal, 0.004, 0.004, 0.026, "y", 8, [0, 0.042, 0.210]);
  s.cyl(m.brushedGunmetal, 0.004, 0.004, 0.026, "y", 8, [0, 0.042, 0.280]);

  // Folded Front Bipod Legs with Knurled Feet
  s.chamferBox(m.brushedGunmetal, [0.040, 0.018, 0.028], [0, -0.030, -0.345], undefined, 0.002);
  s.cyl(m.parkerizedSteel, 0.0055, 0.0055, 0.185, "z", 10, [-0.024, -0.030, -0.245]);
  s.cyl(m.parkerizedSteel, 0.0055, 0.0055, 0.185, "z", 10, [0.024, -0.030, -0.245]);
  s.cyl(m.knurledSteel, 0.009, 0.007, 0.018, "z", 10, [-0.024, -0.030, -0.148]);
  s.cyl(m.knurledSteel, 0.009, 0.007, 0.018, "z", 10, [0.024, -0.030, -0.148]);

  // Animated Bolt / Capacitor Charging Slide
  const boltGroup = new THREE.Group();
  boltGroup.name = "bolt";
  boltB.cyl(m.brushedGunmetal, 0.007, 0.007, 0.088, "z", 10, [0.018, 0.028, 0.042]);
  boltB.cyl(m.brushedGunmetal, 0.005, 0.005, 0.036, "x", 10, [0.038, 0.020, 0.072], [0, 0, -0.45]);
  boltB.sphere(m.brushedGunmetal, 0.009, [0.056, 0.012, 0.072], 10);
  boltB.flushTo(boltGroup, "longwake_bolt");
  root.add(boltGroup);

  // Detachable Side-Mounted High-Voltage Battery Pack with Charge Bar
  const magGroup = new THREE.Group();
  magGroup.name = "mag";
  magB.chamferBox(m.anodizedAluminum, [0.026, 0.068, 0.112], [-0.034, 0.004, -0.075], undefined, 0.003);
  for (let i = 0; i < 4; i++) {
    magB.box(m.railCyan, [0.004, 0.012, 0.018], [-0.048, 0.018, -0.042 - i * 0.022]);
  }
  magB.flushTo(magGroup, "longwake_battery");
  root.add(magGroup);

  s.flushTo(root, "longwake_static");

  return {
    muzzle: makeAnchor(root, "muzzle", [0, 0.019, -0.725]),
    eject: makeAnchor(root, "eject", [0.026, 0.026, 0.020]),
    adsSight: makeAnchor(root, "adsSight", [0, 0.088, 0.130]),
    leftHandIK: makeAnchor(root, "leftHandIK", [0, -0.022, -0.220]),
    magazine: magGroup,
    boltOrSlide: boltGroup,
  };
}

// ---------------------------------------------------------------------------
// 6. UMBRA RESONATOR — Grounded Dark-Science Industrial Wonder Weapon (~0.78m)
// ---------------------------------------------------------------------------

function buildResonator(root: THREE.Group, m: FirearmMaterialLibrary): WeaponAnchors {
  const s = new MaterialBatcher();
  const magB = new MaterialBatcher();
  const coreB = new MaterialBatcher();

  // Heavy Machined Gunmetal Industrial Chassis
  s.chamferBox(m.parkerizedSteel, [0.074, 0.086, 0.210], [0, 0.022, 0.065], undefined, 0.006);
  s.chamferBox(m.parkerizedSteel, [0.062, 0.036, 0.360], [0, -0.024, -0.145], undefined, 0.004);
  s.chamferBox(m.brushedGunmetal, [0.036, 0.016, 0.225], [0, 0.082, -0.135], undefined, 0.003);
  s.cyl(m.parkerizedSteel, 0.048, 0.052, 0.065, "z", 16, [0, 0.026, -0.265]);
  for (let i = 0; i < 4; i++) {
    s.cyl(m.brushedGunmetal, 0.056, 0.056, 0.007, "z", 16, [0, 0.026, -0.242 - i * 0.015]);
  }

  // Vacuum Borosilicate Glass Containment Chamber
  s.cyl(m.containmentGlass, 0.042, 0.042, 0.195, "z", 18, [0, 0.026, -0.138]);
  s.cyl(m.weatheredBrass, 0.046, 0.046, 0.016, "z", 16, [0, 0.026, -0.040]);
  s.cyl(m.weatheredBrass, 0.046, 0.046, 0.016, "z", 16, [0, 0.026, -0.232]);
  for (const ang of [-Math.PI * 0.25, Math.PI * 0.25, Math.PI]) {
    const x = Math.cos(ang) * 0.047;
    const y = 0.026 + Math.sin(ang) * 0.047;
    s.cyl(m.brushedGunmetal, 0.0045, 0.0045, 0.205, "z", 8, [x, y, -0.136]);
  }

  // Three Machined Emitter Prongs with Weathered Brass Collars
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3 + Math.PI / 2;
    const cx = Math.cos(ang) * 0.036;
    const cy = 0.026 + Math.sin(ang) * 0.036;
    const tipX = Math.cos(ang) * 0.022;
    const tipY = 0.026 + Math.sin(ang) * 0.022;
    s.tube(
      m.parkerizedSteel,
      [
        [cx, cy, -0.290],
        [cx * 1.15, cy + (cy - 0.026) * 0.15, -0.355],
        [tipX, tipY, -0.430],
      ],
      0.0075,
      10,
      8,
    );
    s.cyl(m.weatheredBrass, 0.0115, 0.0115, 0.018, "z", 12, [tipX, tipY, -0.405]);
    s.sphere(m.railCyan, 0.006, [tipX, tipY, -0.432], 8);
  }
  s.cyl(m.brushedGunmetal, 0.016, 0.024, 0.068, "z", 14, [0, 0.026, -0.325]);

  // Exposed Braided Copper/Brass & Ribbed Black Rubber Hoses
  s.tube(
    m.weatheredBrass,
    [
      [-0.038, 0.048, 0.080],
      [-0.068, 0.056, -0.020],
      [-0.072, 0.016, -0.140],
      [-0.048, 0.010, -0.255],
    ],
    0.0072,
    18,
    8,
  );
  s.tube(
    m.stippledPolymer,
    [
      [0.038, 0.046, 0.085],
      [0.070, 0.034, -0.035],
      [0.068, -0.012, -0.155],
      [0.044, -0.006, -0.255],
    ],
    0.0078,
    18,
    8,
  );

  // Worn Caution Stencil Plate + Side Analog Brass Pressure Gauge
  s.box(m.cautionPlate, [0.004, 0.034, 0.105], [0.039, 0.026, 0.065]);
  s.box(m.cautionPlate, [0.004, 0.034, 0.105], [-0.039, 0.026, 0.065]);
  s.cyl(m.weatheredBrass, 0.019, 0.019, 0.016, "x", 16, [-0.046, 0.062, 0.048]);
  s.cyl(m.containmentGlass, 0.016, 0.016, 0.004, "x", 14, [-0.054, 0.062, 0.048]);
  s.box(m.reticleRed, [0.003, 0.014, 0.0025], [-0.053, 0.066, 0.044], [0.55, 0, 0]);

  // Top Aperture Sight
  s.chamferBox(m.parkerizedSteel, [0.028, 0.022, 0.032], [0, 0.098, 0.055], undefined, 0.002);
  s.torus(m.weatheredBrass, 0.012, 0.0022, [0, 0.104, 0.042], undefined, 8, 16);
  s.sphere(m.railCyan, 0.0022, [0, 0.104, -0.235], 8);

  // Industrial Grip, Trigger & Heavy Buttstock
  s.profile(
    m.stippledPolymer,
    [
      [0.050, -0.020],
      [0.090, -0.020],
      [0.118, -0.118],
      [0.074, -0.122],
    ],
    0.034,
    undefined,
    undefined,
    0.0035,
  );
  s.triggerAssembly(m.parkerizedSteel, m.weatheredBrass, 0.025, -0.020, 0.015);
  s.profile(
    m.stippledPolymer,
    [
      [0.168, 0.048],
      [0.325, 0.042],
      [0.332, -0.082],
      [0.295, -0.082],
      [0.168, -0.024],
    ],
    0.046,
    undefined,
    undefined,
    0.0045,
  );

  // Animated Swirling Violet/Cyan Energy Core inside Vacuum Chamber
  const coreGroup = new THREE.Group();
  coreGroup.name = "core";
  coreGroup.position.set(0, 0.026, -0.138);
  coreB.sphere(m.umbraViolet, 0.021, [0, 0, 0], 14);
  coreB.torus(m.railCyan, 0.030, 0.0032, [0, 0, 0], [0.6, 0.4, 0], 8, 20);
  coreB.torus(m.umbraViolet, 0.028, 0.003, [0, 0, 0], [-0.7, 0.5, 0.3], 8, 20);
  coreB.cyl(m.railCyan, 0.006, 0.006, 0.168, "z", 10, [0, 0, 0]);
  coreB.flushTo(coreGroup, "resonator_core");
  root.add(coreGroup);

  // Detachable Containment Fuel Canister Underneath
  const magGroup = new THREE.Group();
  magGroup.name = "mag";
  magB.cyl(m.weatheredBrass, 0.022, 0.022, 0.125, "y", 14, [0, -0.082, -0.095], [0.18, 0, 0]);
  magB.cyl(m.parkerizedSteel, 0.0245, 0.0245, 0.018, "y", 14, [0, -0.138, -0.085], [0.18, 0, 0]);
  magB.flushTo(magGroup, "resonator_canister");
  root.add(magGroup);

  s.flushTo(root, "resonator_static");

  return {
    muzzle: makeAnchor(root, "muzzle", [0, 0.026, -0.436]),
    eject: makeAnchor(root, "eject", [0.044, 0.026, -0.138]),
    adsSight: makeAnchor(root, "adsSight", [0, 0.104, 0.072]),
    leftHandIK: makeAnchor(root, "leftHandIK", [0, -0.042, -0.205]),
    magazine: magGroup,
    boltOrSlide: coreGroup,
  };
}

// ---------------------------------------------------------------------------
// Public Factory
// ---------------------------------------------------------------------------

export function buildWeaponModel(id: WeaponId, options: BuildWeaponOptions = {}): WeaponModel {
  const ownsLibrary = !options.materials;
  const matLib = options.materials ?? createFirearmMaterialLibrary(options.textureSize ?? 512);
  const root = new THREE.Group();
  root.name = "weapon_" + id;

  let anchors: WeaponAnchors;
  switch (id) {
    case "kestrel":
      anchors = buildKestrel(root, matLib);
      break;
    case "ripper":
      anchors = buildRipper(root, matLib);
      break;
    case "breachmaw":
      anchors = buildBreachmaw(root, matLib);
      break;
    case "vesper":
      anchors = buildVesper(root, matLib);
      break;
    case "longwake":
      anchors = buildLongwake(root, matLib);
      break;
    case "resonator":
      anchors = buildResonator(root, matLib);
      break;
  }

  const meta = WEAPON_CATALOG[id];
  const stats = computeStats(root);

  const adsDepth = id === "kestrel" ? 0.24 : 0.26;
  const adsOffset = new THREE.Vector3(
    -anchors.adsSight.position.x,
    -anchors.adsSight.position.y,
    -adsDepth - anchors.adsSight.position.z,
  );

  let currentTier: ForgeTier = options.forgeTier ?? 0;
  if (currentTier !== 0) {
    applyForgeCamoToMaterials(matLib.camoTargets, matLib.emissiveTargets, currentTier);
  }

  const model: WeaponModel = {
    id,
    meta,
    root,
    anchors,
    adsOffset,
    hipPose: {
      pos: [...meta.hipPose.pos],
      rot: [...meta.hipPose.rot],
    },
    camoTargets: matLib.camoTargets,
    emissiveTargets: matLib.emissiveTargets,
    stats,
    get currentTier() {
      return currentTier;
    },
    applyForgeTier(tier: ForgeTier): ForgeCamoSpec {
      currentTier = tier;
      return applyForgeCamoToMaterials(matLib.camoTargets, matLib.emissiveTargets, tier);
    },
    dispose() {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
      if (ownsLibrary) {
        matLib.dispose();
      }
    },
  };

  return model;
}
