import { getPbrSet } from "./pbrKit";
import * as THREE from "three";
import { ENEMIES } from "../game/catalog";
import {
  BARRICADES,
  DOORS,
  PROPS,
  ROOMS,
  STATIONS,
  STATIC_WALLS,
  barricadeBlocker,
  doorBlocker,
  roomAt,
} from "../game/map";
import { collectMapMarkers, type MapMarker } from "../game/markers";
import type { GameSnapshot, QualityPreset, WeaponId } from "../game/types";
import { getAdsProfile, HIP_VIEWMODEL } from "../game/adsProfiles";
import { buildClassicLandmarks } from "./classicLandmarks";
import { createStationModel, createWallChalkOutline } from "./stationModels";
import { createRitualAltar, createAmbientDustField } from "./ritualAltar";
import { buildWeaponModel } from "../v2/weapons/weaponModels";
import { HumanZombiePool } from "./humanZombieView";
import { POWERUP_META } from "../game/powerups";
import { buildKenoRealismArchitecture } from "../v2/realism/keno/kenoRealismArchitecture";
import { buildVoronRealismArchitecture } from "../v2/realism/voron/voronRealismArchitecture";
import { buildIronwakeRealismArchitecture } from "../v2/realism/ironwake/ironwakeRealismArchitecture";
import { buildBlackmoorRealism } from "../v2/realism/blackmoor/blackmoorRealism";
import { buildMirelightRealismArchitecture } from "../v2/realism/mirelight/mirelightRealismArchitecture";
import { createUmbra9RealismShowcase } from "../v2/realism/umbra9/umbra9RealismPass";
import { buildApocalypticDressing } from "../v2/aaa/apocalypticDressing";
import { createForgeStationMesh } from "../v2/aaa/forgeVisuals";
import { VfxSystem } from "../v2/aaa/vfxSystem";
import { cappedPixelRatio, nextDprScale } from "../game/frameClock";
import { clearWallMountOverrides, pointInsideAnyRoom, rememberWallMount, wallMountFor, type WallMount } from "../game/wallMount";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

interface LabelView {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  text: string;
}

interface EnemyView {
  group: THREE.Group;
  body: THREE.Mesh;
  head: THREE.Mesh;
}

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private canvas: HTMLCanvasElement;
  private enemyViews = new Map<number, EnemyView>();
  private doorMeshes = new Map<string, THREE.Mesh>();
  private doorProgress = new Map<string, number>();
  private armGroup = new THREE.Group();
  private boardMeshes = new Map<string, THREE.Group>();
  private stationMeshes = new Map<string, THREE.Object3D>();
  private labelViews = new Map<string, LabelView>();
  private roomLights: THREE.PointLight[] = [];
  private hemi: THREE.HemisphereLight;
  private dir: THREE.DirectionalLight;
  private viewmodel = new THREE.Group();
  private muzzle: THREE.PointLight;
  private tracers: THREE.Line[] = [];
  private sparks: THREE.Mesh[] = [];
  private spitMeshes: THREE.Mesh[] = [];
  private quality: QualityPreset = "balanced";
  private flash = 0;
  private recoil = 0;
  private reloadDip = 0;
  private meleeSwipe = 0;
  private toxicMesh: THREE.Mesh;
  private adaptive = 1;
  private worldRoot = new THREE.Group();
  private archRoot: THREE.Object3D | null = null;
  private archUpdate: ((dt: number) => void) | null = null;
  private humanZombies: HumanZombiePool;
  private dropMeshes = new Map<number, THREE.Group>();
  private boxBeam: THREE.Mesh | null = null;
  mapId = "umbra-9";
  private vfx: VfxSystem | null = null;
  realismMounted = false;
  private slowFrames = 0;
  private fastFrames = 0;
  private lastDpr = 0;
  private peerMarker: THREE.Mesh | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: "high-performance",
      alpha: false,
      preserveDrawingBuffer: false,
    });
    this.renderer.setClearColor(0x070b10, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(72, 1, 0.05, 90);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.fog = new THREE.FogExp2(0x101820, 0.012);
    this.hemi = new THREE.HemisphereLight(0xd5e6f0, 0x4a3c30, 1.12);
    this.dir = new THREE.DirectionalLight(0xffe6c8, 0.72);
    this.dir.castShadow = true;
    this.dir.shadow.radius = 3;
    this.scene.add(new THREE.AmbientLight(0x9aadb6, 0.48));
    this.dir.position.set(8, 18, 6);
    this.scene.add(this.hemi, this.dir);
    this.muzzle = new THREE.PointLight(0xffcc88, 0, 6);
    this.camera.add(this.muzzle);
    this.muzzle.position.set(0.15, -0.1, -0.6);
    this.scene.add(this.worldRoot);
    this.installEnvironment();
    this.vfx = new VfxSystem(this.scene, this.camera, { quality: "low" });
    this.buildWorld();
    this.buildViewmodel();
    this.humanZombies = new HumanZombiePool(this.scene);
    this.scene.add(this.camera);
    this.toxicMesh = new THREE.Mesh(
      new THREE.BoxGeometry(6, 0.08, 5),
      new THREE.MeshBasicMaterial({ color: 0x66ff88, transparent: true, opacity: 0.28 }),
    );
    this.toxicMesh.visible = false;
    this.toxicMesh.position.set(13, 0.05, 0);
    this.scene.add(this.toxicMesh);
    this.resize();
  }

  setQuality(quality: QualityPreset): void {
    this.quality = quality;
    const shadows = quality !== "low";
    this.renderer.shadowMap.enabled = shadows;
    this.dir.castShadow = shadows;
    this.dir.shadow.mapSize.set(quality === "high" ? 2048 : 1024, quality === "high" ? 2048 : 1024);
    this.applyDpr();
    for (const light of this.roomLights) {
      light.intensity = quality === "low" ? 2.1 : 2.8;
      light.distance = quality === "low" ? 18 : 24;
    }
  }

  notePerf(frameMs: number): void {
    const next = nextDprScale({ scale: this.adaptive, slowFrames: this.slowFrames, fastFrames: this.fastFrames }, frameMs, 2);
    this.adaptive = next.scale;
    this.slowFrames = next.slowFrames;
    this.fastFrames = next.fastFrames;
    this.applyDpr();
  }

  private applyDpr(): void {
    const cap = this.quality === "low" ? 1 : 1.5;
    const dpr = cappedPixelRatio(window.devicePixelRatio || 1, cap, this.adaptive);
    if (Math.abs(dpr - this.lastDpr) < 0.001) return;
    this.lastDpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
  }

  warmShaders(): void {
    this.renderer.compile(this.scene, this.camera);
  }

  setPeerMarker(pose: { x: number; z: number; yaw: number } | null): void {
    if (!pose) {
      if (this.peerMarker) this.peerMarker.visible = false;
      return;
    }
    if (!this.peerMarker) {
      this.peerMarker = new THREE.Mesh(
        new THREE.ConeGeometry(0.28, 0.7, 8),
        new THREE.MeshBasicMaterial({ color: 0x7ef0d2 }),
      );
      this.scene.add(this.peerMarker);
    }
    this.peerMarker.visible = true;
    this.peerMarker.position.set(pose.x, 1.1, pose.z);
    this.peerMarker.rotation.y = pose.yaw;
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.applyDpr();
  }

  private mat(color: number, extras: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.18, ...extras });
  }

  loadMap(mapId: string): void {
    this.mapId = mapId;
    this.clearWorld();
    this.buildWorld();
    this.mountArchitecture(mapId);
    this.warmShaders();
  }

  private clearWorld(): void {
    while (this.worldRoot.children.length) {
      const child = this.worldRoot.children[0];
      if (child) this.worldRoot.remove(child);
    }
    if (this.archRoot) {
      this.scene.remove(this.archRoot);
      this.archRoot = null;
    }
    this.archUpdate = null;
    this.doorMeshes.clear();
    this.doorProgress.clear();
    this.boardMeshes.clear();
    this.stationMeshes.clear();
    this.humanZombies?.clear();
    for (const dm of this.dropMeshes.values()) this.scene.remove(dm);
    this.dropMeshes.clear();
    clearWallMountOverrides();
    this.roomLights = [];
  }

  private installEnvironment(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.58;
    pmrem.dispose();
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
  }

  private draw(): void {
    this.renderer.render(this.scene, this.camera);
  }

  private applyAtmosphere(mapId: string): void {
    const presets: Record<string, { fog: number; density: number; sky: number }> = {
      "umbra-9": { fog: 0x071014, density: 0.022, sky: 0x04070a },
      "keno-der-toten": { fog: 0x1a0c10, density: 0.02, sky: 0x090507 },
      "voron-cosmodrome": { fog: 0x101c28, density: 0.016, sky: 0x0b1520 },
      "ironwake-ward": { fog: 0x0c1110, density: 0.024, sky: 0x060a09 },
      "blackmoor-rock": { fog: 0x0b1218, density: 0.02, sky: 0x15202a },
      "mirelight-outpost": { fog: 0x091610, density: 0.022, sky: 0x07140e },
      "kino": { fog: 0x071014, density: 0.022, sky: 0x04070a },
      "five": { fog: 0x071014, density: 0.022, sky: 0x04070a },
      "ascension": { fog: 0x071014, density: 0.022, sky: 0x04070a },
      "moon": { fog: 0x071014, density: 0.022, sky: 0x04070a },
      "the-giant": { fog: 0x071014, density: 0.022, sky: 0x04070a },
    };
    const preset = presets[mapId] ?? presets["umbra-9"]!;
    this.scene.fog = new THREE.FogExp2(preset.fog, preset.density);
    this.scene.background = new THREE.Color(preset.sky);
    this.renderer.setClearColor(preset.sky, 1);
  }

  private hideShell(): void {
    this.worldRoot.traverse((obj) => {
      if (obj.userData.shell) obj.visible = false;
    });
    this.realismMounted = true;
  }

  private mountArchitecture(mapId: string): void {
    this.realismMounted = false;
    this.applyAtmosphere(mapId);
    try {
      const isClassic = mapId === "kino" || mapId === "five" || mapId === "ascension" || mapId === "moon" || mapId === "the-giant";
      if (isClassic) {
        this.worldRoot.add(buildClassicLandmarks(mapId));
        this.worldRoot.add(createRitualAltar(3.6, -5.2));
        this.worldRoot.add(createAmbientDustField(80));
      }
    if (mapId === "umbra-9") {
        const showcase = createUmbra9RealismShowcase(this.renderer, "mobile");
        const group = new THREE.Group();
        group.name = "umbra-9-realism-root";
        const kids = [...showcase.scene.children];
        for (const child of kids) group.add(child);
        this.archRoot = group;
        this.archUpdate = (dt) => showcase.update(dt, performance.now() / 1000, { power: false });
      } else if (mapId === "keno-der-toten") {
        const handle = buildKenoRealismArchitecture({ includeCeilings: true, powerOn: true });
        this.archRoot = handle.root;
        this.archUpdate = (dt) => handle.update(dt);
      } else if (mapId === "voron-cosmodrome") {
        const handle = buildVoronRealismArchitecture({ detail: "balanced", includeShell: true, includeSnow: true });
        this.archRoot = handle.root;
        this.archUpdate = (dt) => handle.update(dt, 0, { powerOn: true, glyphsSolved: 0 });
      } else if (mapId === "ironwake-ward") {
        const handle = buildIronwakeRealismArchitecture({ includeShell: true });
        this.archRoot = handle.root;
        this.archUpdate = (dt) => handle.update(dt, 0, { powerOn: true });
      } else if (mapId === "blackmoor-rock") {
        const handle = buildBlackmoorRealism({ detail: "balanced" });
        this.archRoot = handle.root;
        this.archUpdate = (dt) => handle.update(dt, 0);
      } else if (mapId === "mirelight-outpost") {
        const handle = buildMirelightRealismArchitecture({});
        this.archRoot = handle.root;
        this.archUpdate = (dt) => {
          handle.update(dt);
        };
      }
      if (this.archRoot) {
        this.scene.add(this.archRoot);
        this.hideShell();
        this.realismMounted = true;
      } else if (isClassic) {
        this.realismMounted = true;
      }
      const theme = (mapId === "umbra-9" || mapId === "keno-der-toten" || mapId === "voron-cosmodrome" || mapId === "ironwake-ward" || mapId === "blackmoor-rock" || mapId === "mirelight-outpost")
        ? mapId
        : "umbra-9";
      const dressing = buildApocalypticDressing({
        rooms: ROOMS,
        doors: DOORS,
        barricades: BARRICADES,
        avoidBoxes: PROPS,
        quality: "mobile",
        theme,
        density: 0.7,
      });
      if (dressing?.group) {
        this.worldRoot.add(dressing.group);
        dressing.group.updateMatrixWorld(true);
        dressing.group.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          const pos = new THREE.Vector3();
          mesh.getWorldPosition(pos);
          if (!pointInsideAnyRoom(pos.x, pos.z, 1.2)) mesh.visible = false;
        });
      }
      const forge = createForgeStationMesh({ includeShowcaseWeapon: true });
      const forgeStation = STATIONS.find((s) => s.kind === "forge");
      if (forge?.root && forgeStation) {
        forge.root.position.set(forgeStation.x, 0, forgeStation.z);
        this.worldRoot.add(forge.root);
      }
    } catch (err) {
      console.error("realism mount failed", err);
      this.realismMounted = false;
    }
    try {
      this.snapWallBuys();
    } catch (err) {
      console.error("wall buy snap failed", err);
    }
  }

  private buildWorld(): void {
    for (const room of ROOMS) {
      const w = room.maxX - room.minX;
      const d = room.maxZ - room.minZ;
      const cx = (room.minX + room.maxX) / 2;
      const cz = (room.minZ + room.maxZ) / 2;
      const concPbr = getPbrSet("concrete");
      const steelPbr = getPbrSet("steel");
      const floor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, d), this.mat(0x5a6872, concPbr ? { map: concPbr.map, bumpMap: concPbr.bumpMap, bumpScale: 0.03, roughnessMap: concPbr.roughnessMap, roughness: 0.82, metalness: 0.18 } : { roughness: 0.84, metalness: 0.16 }));
      floor.position.set(cx, -0.06, cz);
      floor.receiveShadow = true;
      floor.userData.shell = true;
      this.worldRoot.add(floor);
      const ceil = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), this.mat(0x2a343c, steelPbr ? { map: steelPbr.map, bumpMap: steelPbr.bumpMap, bumpScale: 0.02, roughnessMap: steelPbr.roughnessMap, roughness: 0.68, metalness: 0.35 } : { roughness: 0.68, metalness: 0.35 }));
      ceil.position.set(cx, room.height, cz);
      ceil.userData.shell = true;
      this.worldRoot.add(ceil);
      const light = new THREE.PointLight(room.light, 2.8, 24, 1.4);
      light.position.set(cx, room.height - 0.4, cz);
      this.worldRoot.add(light);
      this.roomLights.push(light);
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(w * 0.4, 4), 0.06, 0.18),
        new THREE.MeshBasicMaterial({ color: room.light }),
      );
      strip.position.set(cx, room.height - 0.12, cz);
      this.worldRoot.add(strip);
    }
    const _wPbr = getPbrSet("concrete");
    const wallMat = this.mat(0x4e606b, _wPbr ? { map: _wPbr.map, bumpMap: _wPbr.bumpMap, bumpScale: 0.035, roughnessMap: _wPbr.roughnessMap, metalness: 0.24, roughness: 0.58 } : { metalness: 0.22, roughness: 0.58 });
    for (const wall of STATIC_WALLS) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(wall.maxX - wall.minX, 4.4, wall.maxZ - wall.minZ),
        wallMat,
      );
      mesh.position.set((wall.minX + wall.maxX) / 2, 2.2, (wall.minZ + wall.maxZ) / 2);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.shell = true;
      this.worldRoot.add(mesh);
    }
    for (const door of DOORS) {
      const box = doorBlocker(door);
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.2, box.maxX - box.minX), 3.1, Math.max(0.2, box.maxZ - box.minZ)),
        this.mat(door.locked ? 0x5a3080 : 0x8a3a28, { metalness: 0.55, roughness: 0.4 }),
      );
      mesh.position.set((box.minX + box.maxX) / 2, 1.55, (box.minZ + box.maxZ) / 2);
      mesh.userData.shell = true;
      this.worldRoot.add(mesh);
      this.doorMeshes.set(door.id, mesh);
    }
    for (const bar of BARRICADES) {
      const group = new THREE.Group();
      const box = barricadeBlocker(bar);
      for (let i = 0; i < 6; i++) {
        const plank = new THREE.Mesh(new THREE.BoxGeometry(bar.axis === "x" ? 0.12 : 2.1, 0.16, bar.axis === "x" ? 2.1 : 0.12), this.mat(0x6a4a2a));
        plank.position.set((box.minX + box.maxX) / 2, 0.45 + i * 0.38, (box.minZ + box.maxZ) / 2);
        group.add(plank);
      }
      group.userData.shell = true;
      this.worldRoot.add(group);
      this.boardMeshes.set(bar.id, group);
    }
    for (const prop of PROPS) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(prop.maxX - prop.minX, 1.1, prop.maxZ - prop.minZ),
        this.mat(0x3a3328, { roughness: 0.85 }),
      );
      mesh.position.set((prop.minX + prop.maxX) / 2, 0.55, (prop.minZ + prop.maxZ) / 2);
      mesh.userData.shell = true;
      this.worldRoot.add(mesh);
    }
    for (const st of STATIONS) {
      const color =
        st.kind === "perk" ? 0x3ad0ff :
        st.kind === "wallbuy" ? 0xd0a040 :
        st.kind === "reliquary" ? 0xc060ff :
        st.kind === "forge" ? 0xff7040 :
        st.kind === "power" ? 0x40ff90 :
        st.kind === "glyph" ? 0x80fff0 :
        st.kind === "chamber" ? 0xaa66ff : 0x88a0b0;
      const mesh = st.kind === "wallbuy" ? this.makeWallBuy(st.weapon ?? "ripper", st.label) : createStationModel(st.kind, st.label);
      if (st.kind === "wallbuy") {
        mesh.add(createWallChalkOutline(st.weapon ?? "ripper"));
        const mount = wallMountFor(st.roomId, st.x, st.z);
        mesh.position.set(mount.x, mount.y, mount.z);
        mesh.rotation.y = mount.yaw;
        if (mount.freestanding) this.addWallBuyPost(mesh, mount.y);
      } else {
        mesh.position.set(st.x, 0, st.z);
      }
      this.worldRoot.add(mesh);
      this.stationMeshes.set(st.id, mesh);
    }
    const pipeMat = this.mat(0x4a5850, { metalness: 0.6, roughness: 0.35 });
    for (const room of ROOMS) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, room.maxX - room.minX, 6), pipeMat);
      pipe.rotation.z = Math.PI / 2;
      pipe.position.set((room.minX + room.maxX) / 2, room.height - 0.35, room.minZ + 0.4);
      pipe.userData.shell = true;
      this.worldRoot.add(pipe);
    }
  }

  private buildViewmodel(): void {
    this.viewmodel.position.set(0.32, -0.26, -0.48);
    // Cached low-poly tactical forearms & dark gloved hands gripping the weapon
    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x1c2329, roughness: 0.9, metalness: 0.05 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x111518, roughness: 0.8, metalness: 0.12 });
    const armGeo = new THREE.BoxGeometry(0.085, 0.085, 0.36);
    const gloveGeo = new THREE.BoxGeometry(0.095, 0.095, 0.11);
    const rightArm = new THREE.Mesh(armGeo, sleeveMat);
    rightArm.position.set(0.06, -0.09, 0.2);
    rightArm.rotation.set(0.18, -0.1, 0);
    const rightGlove = new THREE.Mesh(gloveGeo, gloveMat);
    rightGlove.position.set(0.03, -0.055, 0.04);
    const leftArm = new THREE.Mesh(armGeo, sleeveMat);
    leftArm.position.set(-0.14, -0.11, 0.12);
    leftArm.rotation.set(0.24, 0.38, 0);
    const leftGlove = new THREE.Mesh(gloveGeo, gloveMat);
    leftGlove.position.set(-0.07, -0.06, -0.06);
    this.armGroup.add(rightArm, rightGlove, leftArm, leftGlove);
    this.viewmodel.add(this.armGroup);
    this.camera.add(this.viewmodel);
    this.rebuildGun("kestrel");
  }

  private rebuildGun(id: WeaponId): void {
    while (this.viewmodel.children.length) {
      const child = this.viewmodel.children[0];
      if (child) this.viewmodel.remove(child);
    }
    this.viewmodel.add(this.armGroup);
    try {
      const model = buildWeaponModel(id, { textureSize: 256 });
      model.root.scale.setScalar(1);
      this.viewmodel.add(model.root);
    } catch {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.42), this.mat(0x2a3034, { metalness: 0.5 }));
      this.viewmodel.add(body);
    }
  }

  onShot(): void {
    this.flash = 0.06;
    this.recoil = 0.08;
    this.muzzle.intensity = 4;
  }

  onReload(): void {
    this.reloadDip = 0.35;
  }

  onMelee(): void {
    this.meleeSwipe = 0.22;
  }

  sync(snap: GameSnapshot, dt: number): void {
    const p = snap.player;
    this.camera.position.set(p.x, p.y, p.z);
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.y = p.yaw;
    this.camera.rotation.x = p.pitch;
    this.camera.rotation.z = p.sliding ? -0.08 : p.wallRunT > 0 ? 0.1 : Math.max(-0.028, Math.min(0.028, -p.vx * 0.004));
    const gun = p.weapons[p.slot];
    if (gun) this.rebuildGunIfNeeded(gun.id);
    const adsProf = getAdsProfile((gun?.id ?? "kestrel") as any);
    const targetFov = p.ads ? adsProf.adsFov : p.sprintBlend > 0.5 ? 78 : HIP_VIEWMODEL.fov;
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 12);
    this.camera.updateProjectionMatrix();

    this.flash = Math.max(0, this.flash - dt);
    this.recoil = Math.max(0, this.recoil - dt * 0.6);
    this.reloadDip = Math.max(0, this.reloadDip - dt);
    this.meleeSwipe = Math.max(0, this.meleeSwipe - dt);
    this.muzzle.intensity = this.flash > 0 ? 5 : 0;
    const bobScale = p.ads ? adsProf.bobScale : 1;
    const bob = Math.sin(snap.time * 9) * (Math.hypot(p.vx, p.vz) > 0.4 ? 0.012 * bobScale : 0);
    const swipe = this.meleeSwipe > 0 ? (0.22 - this.meleeSwipe) / 0.22 : 0;
    const tgtX = p.ads ? adsProf.adsX : HIP_VIEWMODEL.x + swipe * 0.18;
    const tgtY = (p.ads ? adsProf.adsY : HIP_VIEWMODEL.y) + bob - this.reloadDip * 0.2;
    const tgtZ = (p.ads ? adsProf.adsZ : HIP_VIEWMODEL.z) + this.recoil * (p.ads ? 0.45 : 1) - swipe * 0.12;
    const lerpK = Math.min(1, dt * 15);
    this.viewmodel.position.x += (tgtX - this.viewmodel.position.x) * lerpK;
    this.viewmodel.position.y += (tgtY - this.viewmodel.position.y) * lerpK;
    this.viewmodel.position.z += (tgtZ - this.viewmodel.position.z) * lerpK;
    this.viewmodel.rotation.x = this.recoil * (p.ads ? 0.55 : 1.4);
    this.viewmodel.rotation.z = swipe * 0.9;
    this.viewmodel.visible = snap.phase !== "menu";
    for (const sm of this.stationMeshes.values()) {
      const mw = (sm as any)?.userData?.mysteryWeapon;
      if (mw) { mw.rotation.y = snap.time * 1.4; mw.position.y = 1.24 + Math.sin(snap.time * 2.8) * 0.14; }
    }
    const ch = typeof document !== "undefined" ? document.getElementById("crosshair") : null;
    if (ch) ch.style.opacity = p.ads ? "0.18" : "1";

    for (const door of snap.doors) {
      const mesh = this.doorMeshes.get(door.id);
      if (mesh) {
        const cur = this.doorProgress.get(door.id) ?? (door.open ? 1 : 0);
        const target = door.open ? 1 : 0;
        const next = cur + (target - cur) * Math.min(1, dt * 4.5);
        this.doorProgress.set(door.id, next);
        const eased = next * next * (3 - 2 * next);
        mesh.position.y = 1.65 + eased * 3.4;
        mesh.visible = eased < 0.985;
      }
    }
    for (const bar of snap.barricades) {
      const group = this.boardMeshes.get(bar.id);
      if (!group) continue;
      group.children.forEach((child, i) => {
        child.visible = i < bar.boards;
      });
    }
    for (const st of STATIONS) {
      const mesh = this.stationMeshes.get(st.id);
      if (!mesh) continue;
      if (st.kind === "reliquary") {
        const room = snap.reliquaryRoom;
        mesh.visible = st.roomId === room;
      }
      if (st.roomId === "secret") mesh.visible = snap.chamberOpen;
    }

    const dip = snap.event === "powerdip";
    this.hemi.intensity = dip ? 0.42 : 0.95;
    this.dir.intensity = dip ? 0.16 : 0.55;
    for (const light of this.roomLights) light.intensity = dip ? 0.7 : this.quality === "low" ? 2.1 : 2.8;
    this.scene.fog = new THREE.FogExp2(dip ? 0x1a1012 : 0x101820, dip ? 0.02 : 0.012);
    this.toxicMesh.visible = snap.event === "toxic";

    this.archUpdate?.(dt);
    this.vfx?.update(dt);
    this.humanZombies.sync(snap.enemies, dt);
    this.syncPowerUpDrops(snap);
    this.syncMysteryBeam(snap);

    this.syncLabels(snap);
    this.syncProjectiles(snap);
    this.draw();
  }

  private makeWallBuy(weapon: WeaponId, label: string): THREE.Group {
    const group = new THREE.Group();
    group.name = "wallbuy";
    const timber = this.mapId === "blackmoor-rock" || this.mapId === "mirelight-outpost";
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(1.52, 0.92, 0.06),
      this.mat(timber ? 0x4a3828 : 0x2a3034, { metalness: timber ? 0.08 : 0.42, roughness: timber ? 0.86 : 0.62 }),
    );
    plate.name = "wallbuy-plate";
    const chalkMat = new THREE.MeshBasicMaterial({ color: 0xe6d7b4 });
    const chalkTop = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.018, 0.012), chalkMat);
    const chalkBot = chalkTop.clone();
    const chalkL = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.62, 0.012), chalkMat);
    const chalkR = chalkL.clone();
    chalkTop.position.set(0, 0.32, 0.036);
    chalkBot.position.set(0, -0.18, 0.036);
    chalkL.position.set(-0.63, 0.02, 0.036);
    chalkR.position.set(0.63, 0.02, 0.036);
    const bracketMat = this.mat(0x8a8174, { metalness: 0.7, roughness: 0.38 });
    const bracketL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.16), bracketMat);
    const bracketR = bracketL.clone();
    bracketL.position.set(-0.32, -0.06, 0.1);
    bracketR.position.set(0.32, -0.06, 0.1);
    group.add(plate, chalkTop, chalkBot, chalkL, chalkR, bracketL, bracketR);
    try {
      const model = buildWeaponModel(weapon, { textureSize: 128 });
      model.root.rotation.set(0, Math.PI / 2, 0);
      model.root.updateMatrixWorld(true);
      const raw = new THREE.Box3().setFromObject(model.root);
      const rawSize = raw.getSize(new THREE.Vector3());
      const fit = Math.min(1.42, 1.22 / Math.max(rawSize.x, 0.2), 0.52 / Math.max(rawSize.y, 0.12));
      model.root.scale.setScalar(fit);
      model.root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model.root);
      const center = box.getCenter(new THREE.Vector3());
      model.root.position.x -= center.x;
      model.root.position.y -= center.y - 0.05;
      model.root.position.z += 0.12 - box.min.z;
      model.root.name = "wallbuy-gun";
      group.add(model.root);
    } catch {
      group.add(this.makeFallbackGun());
    }
    const badge = this.makeChalkBadge(label);
    badge.position.set(0, -0.34, 0.04);
    group.add(badge);
    return group;
  }

  private snapWallBuys(): void {
    this.scene.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster();
    raycaster.near = 0.05;
    raycaster.far = 4.4;
    raycaster.camera = this.camera;
    const rayMeshes = this.mountRaycastMeshes();
    for (const st of STATIONS) {
      if (st.kind !== "wallbuy") continue;
      const mesh = this.stationMeshes.get(st.id);
      if (!mesh) continue;
      const mount = wallMountFor(st.roomId, st.x, st.z);
      const placed = mount.freestanding
        ? mount
        : this.unburyMount(this.slideMountClear(this.snapMountToWall(mount, raycaster, rayMeshes), raycaster, rayMeshes), raycaster, rayMeshes);
      mesh.position.set(placed.x, placed.y, placed.z);
      mesh.rotation.y = placed.yaw;
      rememberWallMount(st.roomId, st.x, st.z, placed);
    }
  }

  private snapMountToWall(mount: WallMount, raycaster: THREE.Raycaster, rayMeshes: THREE.Object3D[]): WallMount {
    const origin = new THREE.Vector3(mount.x + mount.nx * 3.1, mount.y, mount.z + mount.nz * 3.1);
    const dir = new THREE.Vector3(-mount.nx, 0, -mount.nz);
    raycaster.set(origin, dir);
    raycaster.far = 4.4;
    const hits = raycaster.intersectObjects(rayMeshes, false);
    let best: THREE.Intersection | null = null;
    const normal = new THREE.Vector3();
    for (const hit of hits) {
      if (!this.solidMountHit(hit.object)) continue;
      if (!hit.face) continue;
      normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
      if (normal.y * normal.y > 0.3) continue;
      if (normal.x * mount.nx + normal.z * mount.nz < 0.35) continue;
      if (hit.distance < 1.6 || hit.distance > 4.1) continue;
      if (!best || hit.distance < best.distance) best = hit;
    }
    const placed = best
      ? { ...mount, x: best.point.x + mount.nx * 0.08, z: best.point.z + mount.nz * 0.08 }
      : mount;
    return this.unburyMount(placed, raycaster, rayMeshes);
  }

  private unburyMount(mount: WallMount, raycaster: THREE.Raycaster, rayMeshes: THREE.Object3D[]): WallMount {
    const reach = 2.4;
    const origin = new THREE.Vector3(mount.x + mount.nx * reach, mount.y, mount.z + mount.nz * reach);
    const dir = new THREE.Vector3(-mount.nx, 0, -mount.nz);
    raycaster.set(origin, dir);
    raycaster.far = reach + 0.55;
    const hits = raycaster.intersectObjects(rayMeshes, false);
    for (const hit of hits) {
      if (!this.solidMountHit(hit.object)) continue;
      if (hit.distance < reach - 0.03 && hit.distance > reach - 0.72) {
        return {
          ...mount,
          x: hit.point.x + mount.nx * 0.1,
          z: hit.point.z + mount.nz * 0.1,
        };
      }
      break;
    }
    return mount;
  }

  private slideMountClear(mount: WallMount, raycaster: THREE.Raycaster, rayMeshes: THREE.Object3D[]): WallMount {
    const tx = -mount.nz;
    const tz = mount.nx;
    const offsets = [0, 0.55, -0.55, 1.1, -1.1, 1.65, -1.65, 2.2, -2.2, 2.75, -2.75];
    for (const offset of offsets) {
      const candidate = { ...mount, x: mount.x + tx * offset, z: mount.z + tz * offset };
      if (!pointInsideAnyRoom(candidate.x, candidate.z, -0.35)) continue;
      if (this.mountViewClear(candidate, raycaster, rayMeshes)) return candidate;
    }
    return mount;
  }

  private mountViewClear(mount: WallMount, raycaster: THREE.Raycaster, rayMeshes: THREE.Object3D[]): boolean {
    const tx = -mount.nz;
    const tz = mount.nx;
    for (const lat of [0, -0.62, 0.62]) {
      for (const lift of [0, 0.22, -0.28]) {
        const txp = mount.x + tx * lat;
        const tzp = mount.z + tz * lat;
        const origin = new THREE.Vector3(txp + mount.nx * 1.7, mount.y + lift, tzp + mount.nz * 1.7);
        const target = new THREE.Vector3(txp, mount.y + lift, tzp);
        const dir = target.clone().sub(origin);
        const dist = dir.length();
        raycaster.set(origin, dir.normalize());
        raycaster.far = dist + 0.2;
        const hits = raycaster.intersectObjects(rayMeshes, false);
        for (const hit of hits) {
          if (!hit.object.visible) continue;
          if (this.belongsToWallBuy(hit.object)) break;
          if (hit.distance < dist - 0.12) return false;
        }
      }
    }
    return true;
  }

  private mountRaycastMeshes(): THREE.Object3D[] {
    const meshes: THREE.Object3D[] = [];
    const visit = (root: THREE.Object3D | null): void => {
      if (!root) return;
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && obj.visible) meshes.push(obj);
      });
    };
    visit(this.archRoot);
    visit(this.worldRoot);
    return meshes;
  }

  private solidMountHit(obj: THREE.Object3D): boolean {
    if (!obj.visible || this.belongsToWallBuy(obj)) return false;
    if ((obj as THREE.Sprite).isSprite) return false;
    let node: THREE.Object3D | null = obj;
    while (node) {
      if (!node.visible) return false;
      if (node.userData.shell) return false;
      node = node.parent;
    }
    const mesh = obj as THREE.Mesh;
    const mat = mesh.material;
    const materials = Array.isArray(mat) ? mat : mat ? [mat] : [];
    if (materials.some((item) => item.transparent && item.opacity < 0.85)) return false;
    return true;
  }

  private belongsToWallBuy(obj: THREE.Object3D): boolean {
    let node: THREE.Object3D | null = obj;
    while (node) {
      if (node.name === "wallbuy") return true;
      node = node.parent;
    }
    return false;
  }

  private makeFallbackGun(): THREE.Group {
    const gun = new THREE.Group();
    gun.name = "wallbuy-gun";
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.1, 0.08), this.mat(0x1a1c1e, { metalness: 0.55 }));
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.04), this.mat(0x111418, { metalness: 0.7 }));
    barrel.position.set(0.46, 0.03, 0);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.07), this.mat(0x3a2a18));
    stock.position.set(-0.4, -0.02, 0);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.05), this.mat(0x22262a, { metalness: 0.4 }));
    mag.position.set(0.04, -0.12, 0);
    gun.add(body, barrel, stock, mag);
    gun.position.z = 0.12;
    return gun;
  }

  private addWallBuyPost(group: THREE.Object3D, mountY: number): void {
    const post = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, mountY, 0.12),
      this.mat(0x4a3828, { roughness: 0.88 }),
    );
    post.name = "wallbuy-post";
    post.position.set(0, -mountY * 0.5, -0.16);
    group.add(post);
  }

  private makeChalkBadge(label: string): THREE.Mesh {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext("2d");
    const text = label.replace(/\s+/g, " · ");
    if (ctx) {
      ctx.clearRect(0, 0, 512, 96);
      ctx.fillStyle = "rgba(16, 12, 8, 0.88)";
      ctx.fillRect(6, 14, 500, 68);
      ctx.strokeStyle = "rgba(230, 215, 180, 0.95)";
      ctx.lineWidth = 3;
      ctx.strokeRect(6, 14, 500, 68);
      ctx.fillStyle = "#f3ead4";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      let size = 34;
      ctx.font = `600 ${size}px Georgia, serif`;
      while (size > 18 && ctx.measureText(text).width > 468) {
        size -= 2;
        ctx.font = `600 ${size}px Georgia, serif`;
      }
      ctx.fillText(text, 256, 50, 468);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const badge = new THREE.Mesh(
      new THREE.PlaneGeometry(1.34, 0.24),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide, depthWrite: false }),
    );
    badge.name = "wallbuy-badge";
    return badge;
  }

  private syncPowerUpDrops(snap: GameSnapshot): void {
    const drops = snap.drops ?? [];
    const alive = new Set<number>();
    for (const d of drops) {
      alive.add(d.id);
      let g = this.dropMeshes.get(d.id);
      if (!g) {
        const meta = POWERUP_META[d.kind];
        g = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({ color: meta.hex, side: THREE.DoubleSide });
        const emblem = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.08), mat);
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.44, 16), new THREE.MeshBasicMaterial({ color: meta.hex, side: THREE.DoubleSide, transparent: true, opacity: 0.72 }));
        ring.rotation.x = Math.PI / 2;
        ring.position.y = -0.35;
        g.add(emblem, ring);
        this.scene.add(g);
        this.dropMeshes.set(d.id, g);
      }
      g.position.set(d.x, 0.85 + Math.sin(snap.time * 3.8 + d.id) * 0.14, d.z);
      g.rotation.y = snap.time * 2.2 + d.id;
      g.visible = d.ttl > 5 || Math.floor(d.ttl * 8) % 2 === 0;
    }
    for (const [id, g] of this.dropMeshes) {
      if (!alive.has(id)) { this.scene.remove(g); this.dropMeshes.delete(id); }
    }
  }

  private syncMysteryBeam(snap: GameSnapshot): void {
    const st = STATIONS.find((x) => x.kind === "reliquary" && x.roomId === snap.reliquaryRoom);
    if (!st) { if (this.boxBeam) this.boxBeam.visible = false; return; }
    if (!this.boxBeam) {
      this.boxBeam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.24, 5.2, 10, 1, true),
        new THREE.MeshBasicMaterial({ color: 0x44f0ff, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false }),
      );
      this.scene.add(this.boxBeam);
    }
    this.boxBeam.visible = true;
    this.boxBeam.position.set(st.x, 2.6, st.z);
    (this.boxBeam.material as THREE.MeshBasicMaterial).opacity = 0.16 + 0.12 * Math.sin(snap.time * 3.2);
  }

  presentMenu(time: number): void {
    const drift = Math.sin(time * 0.18) * 0.28;
    this.camera.position.set(0.15 + drift, 1.58, -2.4);
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.y = Math.PI;
    this.camera.rotation.x = -0.03;
    this.camera.fov = 68;
    this.camera.updateProjectionMatrix();
    this.viewmodel.visible = false;
    this.draw();
  }

  private syncLabels(snap: GameSnapshot): void {
    const markers = collectMapMarkers(snap);
    const seen = new Set<string>();
    const playerRoom = roomAt(snap.player.x, snap.player.z)?.id ?? "";
    for (const marker of markers) {
      seen.add(marker.id);
      let view = this.labelViews.get(marker.id);
      if (!view) {
        view = this.makeLabel(marker);
        this.labelViews.set(marker.id, view);
        this.scene.add(view.sprite);
      }
      if (view.text !== marker.label) this.paintLabel(view, marker);
      view.sprite.position.set(marker.x, 2.15, marker.z);
      const dx = marker.x - snap.player.x;
      const dz = marker.z - snap.player.z;
      const dist = Math.hypot(dx, dz);
      const sameRoom = marker.roomId === playerRoom;
      const closeBuy = marker.kind === "wallbuy" ? false : dist < 22 && (sameRoom || dist < 9);
      view.sprite.visible = closeBuy && snap.phase !== "menu";
      const fade = Math.max(0.18, 1 - dist / 22);
      (view.sprite.material as THREE.SpriteMaterial).opacity = fade;
      const scale = 1.45 + Math.min(0.7, dist * 0.035);
      view.sprite.scale.set(scale * 2.15, scale * 0.54, 1);
    }
    for (const [id, view] of this.labelViews) {
      if (seen.has(id)) continue;
      this.scene.remove(view.sprite);
      view.texture.dispose();
      (view.sprite.material as THREE.SpriteMaterial).dispose();
      this.labelViews.delete(id);
    }
  }

  private makeLabel(marker: MapMarker): LabelView {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    const view = { sprite, canvas, texture, text: "" };
    this.paintLabel(view, marker);
    return view;
  }

  private paintLabel(view: LabelView, marker: MapMarker): void {
    const ctx = view.canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, view.canvas.width, view.canvas.height);
    ctx.fillStyle = "rgba(6, 12, 16, 0.72)";
    ctx.fillRect(8, 28, 496, 72);
    ctx.strokeStyle = marker.color;
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 28, 496, 72);
    ctx.fillStyle = marker.color;
    ctx.font = "bold 42px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(marker.label, 256, 64, 470);
    view.texture.needsUpdate = true;
    view.text = marker.label;
  }

  private lastGun: WeaponId | null = null;
  private rebuildGunIfNeeded(id: WeaponId): void {
    if (this.lastGun === id) return;
    this.lastGun = id;
    this.rebuildGun(id);
  }

  private makeEnemy(classId: string): EnemyView {
    const def = ENEMIES[classId] ?? ENEMIES.drudge;
    const group = new THREE.Group();
    const color = def?.color ?? 0x6b7a62;
    const height = def?.height ?? 1.75;
    const radius = def?.radius ?? 0.38;
    const body = new THREE.Mesh(
      classId === "latch" ? new THREE.BoxGeometry(radius * 2.1, height * 0.7, radius * 2.4) : new THREE.CapsuleGeometry(radius, Math.max(0.3, height - radius * 2), 3, 6),
      this.mat(color, { emissive: color, emissiveIntensity: 0.08 }),
    );
    body.position.y = height * 0.52;
    const head = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.62, 8, 8), this.mat(0xc8b8a0));
    head.position.y = height * 0.92;
    const limbMat = this.mat(color, { roughness: 0.8 });
    const armL = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.45, height * 0.42, radius * 0.4), limbMat);
    const armR = armL.clone();
    armL.position.set(-radius * 1.15, height * 0.55, 0.05);
    armR.position.set(radius * 1.15, height * 0.55, 0.05);
    const legL = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.5, height * 0.38, radius * 0.45), limbMat);
    const legR = legL.clone();
    legL.position.set(-radius * 0.4, height * 0.2, 0);
    legR.position.set(radius * 0.4, height * 0.2, 0);
    group.add(body, head, armL, armR, legL, legR);
    if (classId === "bulwark") {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(radius * 2.2, height * 0.55, 0.12), this.mat(0x8a9098, { metalness: 0.7 }));
      plate.position.set(0, height * 0.5, radius * 0.7);
      group.add(plate);
    }
    if (classId === "bloom") {
      const sac = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.7, 8, 8), this.mat(0x9cff4a, { emissive: 0x66ff22, emissiveIntensity: 0.6 }));
      sac.position.set(0, height * 0.55, -radius * 0.4);
      group.add(sac);
    }
    if (classId === "spitter") {
      const sac = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.5, 8, 8), this.mat(0x40c8b0, { emissive: 0x20aa90, emissiveIntensity: 0.5 }));
      sac.position.set(0, height * 0.7, radius * 0.5);
      group.add(sac);
    }
    if (classId === "skitter") {
      body.scale.set(0.75, 1.05, 0.75);
    }
    if (classId === "sovereign") {
      const crown = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.7, 5), this.mat(0xaa88ff, { emissive: 0x6633ff, emissiveIntensity: 0.7 }));
      crown.position.y = height + 0.2;
      group.add(crown);
    }
    return { group, body, head };
  }

  private syncProjectiles(snap: GameSnapshot): void {
    while (this.spitMeshes.length < snap.projectiles.length) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 6), new THREE.MeshBasicMaterial({ color: 0x66ffcc }));
      this.scene.add(mesh);
      this.spitMeshes.push(mesh);
    }
    this.spitMeshes.forEach((mesh, i) => {
      const p = snap.projectiles[i];
      mesh.visible = Boolean(p);
      if (p) mesh.position.set(p.x, p.y, p.z);
    });
  }

  spawnTracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffe0a0, transparent: true, opacity: 0.7 }));
    this.scene.add(line);
    this.tracers.push(line);
    window.setTimeout(() => {
      this.scene.remove(line);
      this.tracers = this.tracers.filter((t) => t !== line);
    }, 50);
  }

  burst(x: number, y: number, z: number, color: number): void {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), new THREE.MeshBasicMaterial({ color }));
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.sparks.push(mesh);
    window.setTimeout(() => {
      this.scene.remove(mesh);
      this.sparks = this.sparks.filter((s) => s !== mesh);
    }, 80);
  }

  get contextLost(): boolean {
    return this.renderer.getContext().isContextLost();
  }
}
