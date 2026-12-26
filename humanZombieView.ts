import * as THREE from "three";
import type { Enemy, EnemyClassId } from "../game/types";

interface ZombieVisual {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Mesh;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  classId: EnemyClassId;
  seed: number;
  lastX: number;
  lastZ: number;
  yaw: number;
  walkPhase: number;
  isCrawler: boolean;
}

interface RagdollEntry {
  root: THREE.Group;
  body: THREE.Group;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotVelX: number;
  age: number;
  settled: boolean;
  dustSpawned: boolean;
}

interface DustParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
}

const MAX_CORPSES = 10;
const CORPSE_LINGER = 12.5;
const DUST_POOL = 48;

function makePbrCanvasTex(baseHex: string, accentHex: string, srgb: boolean): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const S = 256;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  // Fill entire 256x256 canvas (fixed v4.7.0 128x128 partial-fill bug)
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 64; i++) {
    const x = (i * 73) % S;
    const y = (i * 119) % S;
    const w = 6 + (i % 14);
    const h = 8 + ((i * 3) % 18);
    ctx.fillStyle = i % 3 === 0 ? accentHex : "rgba(18,14,12,0.18)";
    ctx.globalAlpha = i % 3 === 0 ? 0.28 : 0.2;
    ctx.fillRect(x, y, w, h);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const CATEGORY_PALETTE: Record<string, { skin: number; cloth: number; scale: number; armor?: boolean; tank?: boolean; spore?: boolean; helmet?: boolean; crawler?: boolean; molten?: boolean; eye: number }> = {
  drudge:     { skin: 0x8a9680, cloth: 0x465258, scale: 1.0,  eye: 0xffd166 },
  walker:     { skin: 0x8d9884, cloth: 0x4f564c, scale: 1.02, eye: 0xffd166 },
  researcher: { skin: 0x9aa492, cloth: 0xcbd2ce, scale: 1.0,  eye: 0xffe080 },
  guard:      { skin: 0x7e8a7a, cloth: 0x2f4052, scale: 1.06, helmet: true, eye: 0xffaa44 },
  hazmat:     { skin: 0x838f7c, cloth: 0xd4b038, scale: 1.05, tank: true, helmet: true, eye: 0x99ff77 },
  runner:     { skin: 0x947c74, cloth: 0x5c3838, scale: 0.96, eye: 0xff6644 },
  crawler:    { skin: 0x828778, cloth: 0x46433b, scale: 0.92, crawler: true, eye: 0xffb347 },
  skitter:    { skin: 0x7b8c74, cloth: 0x3b4a3b, scale: 0.9,  crawler: true, eye: 0x88ff66 },
  bulwark:    { skin: 0x737e72, cloth: 0x2c323b, scale: 1.24, armor: true, helmet: true, molten: true, eye: 0xff7733 },
  bloom:      { skin: 0x6f8c68, cloth: 0x465e3c, scale: 1.08, spore: true, eye: 0x77ff66 },
  spitter:    { skin: 0x729478, cloth: 0x365240, scale: 0.98, spore: true, eye: 0x66ffaa },
  latch:      { skin: 0x947a74, cloth: 0x4d3737, scale: 0.94, eye: 0xff4455 },
  berserker:  { skin: 0x94625a, cloth: 0x4f2828, scale: 1.18, molten: true, eye: 0xff3322 },
  stalker:    { skin: 0x727c8c, cloth: 0x283040, scale: 1.04, helmet: true, eye: 0x88ddff },
  sovereign:  { skin: 0x5e486e, cloth: 0x281c36, scale: 1.52, armor: true, helmet: true, molten: true, eye: 0xffd166 },
};

export class HumanZombiePool {
  private readonly scene: THREE.Scene;
  private readonly active = new Map<number, ZombieVisual>();
  private readonly corpses: RagdollEntry[] = [];
  private readonly dust: DustParticle[] = [];
  private readonly torsoGeo = new THREE.BoxGeometry(0.46, 0.58, 0.24);
  private readonly pelvisGeo = new THREE.BoxGeometry(0.42, 0.14, 0.22);
  private readonly headGeo = new THREE.BoxGeometry(0.24, 0.26, 0.24);
  private readonly browGeo = new THREE.BoxGeometry(0.25, 0.04, 0.05);
  private readonly jawGeo = new THREE.BoxGeometry(0.18, 0.065, 0.14);
  private readonly armGeo = new THREE.BoxGeometry(0.11, 0.52, 0.11);
  private readonly legGeo = new THREE.BoxGeometry(0.14, 0.56, 0.14);
  private readonly bootGeo = new THREE.BoxGeometry(0.15, 0.12, 0.22);
  private readonly helmetGeo = new THREE.BoxGeometry(0.28, 0.12, 0.28);
  private readonly visorGeo = new THREE.BoxGeometry(0.24, 0.075, 0.04);
  private readonly strapGeo = new THREE.BoxGeometry(0.48, 0.07, 0.26);
  private readonly tankGeo = new THREE.BoxGeometry(0.3, 0.38, 0.15);
  private readonly eyeGeo = new THREE.BoxGeometry(0.046, 0.032, 0.02);
  private readonly dustGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
  private readonly dustMat = new THREE.MeshBasicMaterial({ color: 0xaab0aa, transparent: true, opacity: 0.58 });
  private readonly grimeTex = makePbrCanvasTex("#b4b8b0", "#5e1a16", true);
  private readonly bloodTex = makePbrCanvasTex("#a84844", "#4a1210", true);
  private readonly bumpTex = makePbrCanvasTex("#808080", "#d4d4d4", false);
  private readonly roughTex = makePbrCanvasTex("#b8b8b8", "#505050", false);
  private readonly moltenBossMat = new THREE.MeshStandardMaterial({
    color: 0x3b1b12,
    emissive: 0xff5a1a,
    emissiveIntensity: 0.78,
    roughness: 0.48,
    metalness: 0.35,
  });
  private readonly matCache = new Map<string, THREE.MeshStandardMaterial>();
  private readonly eyeMatCache = new Map<number, THREE.MeshBasicMaterial>();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  private getMat(color: number, bloody = false, subtleLift = 0.08): THREE.MeshStandardMaterial {
    const key = `${color}_${bloody ? 1 : 0}_${subtleLift}`;
    let m = this.matCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.74,
        metalness: 0.08,
        emissive: color,
        emissiveIntensity: subtleLift,
        map: bloody ? this.bloodTex : this.grimeTex,
        bumpMap: this.bumpTex,
        bumpScale: 0.025,
        roughnessMap: this.roughTex,
      });
      this.matCache.set(key, m);
    }
    return m;
  }

  private getEyeMat(color: number): THREE.MeshBasicMaterial {
    let m = this.eyeMatCache.get(color);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color });
      this.eyeMatCache.set(color, m);
    }
    return m;
  }

  private buildVisual(enemy: Enemy): ZombieVisual {
    const pal = CATEGORY_PALETTE[enemy.classId] ?? CATEGORY_PALETTE.drudge!;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const skinMat = this.getMat(pal.skin, false, 0.14);
    const clothMat = this.getMat(pal.cloth, enemy.classId === "berserker" || enemy.classId === "runner", 0.09);
    const darkLeatherMat = this.getMat(0x2d2620, false, 0.05);
    const eyeMat = this.getEyeMat(pal.eye);

    // Pelvis / hips anchored above legs
    const pelvis = new THREE.Mesh(this.pelvisGeo, clothMat);
    pelvis.position.set(0, 0.72, 0);
    body.add(pelvis);

    // Torso leans slightly FORWARD toward -Z (matching facing direction)
    const torso = new THREE.Mesh(this.torsoGeo, clothMat);
    torso.position.set(0, 1.06, -0.02);
    torso.rotation.x = -0.1;
    body.add(torso);

    // Chest tactical strap attached to TORSO (fixed v4.7.0 ankle-height bug)
    const strap = new THREE.Mesh(this.strapGeo, darkLeatherMat);
    strap.position.set(0, 0.1, 0);
    torso.add(strap);

    // Head facing -Z with sculpted brow, gaping jaw & crisp glowing amber eyes
    const head = new THREE.Mesh(this.headGeo, skinMat);
    head.position.set(0, 1.48, -0.06);
    body.add(head);

    const brow = new THREE.Mesh(this.browGeo, skinMat);
    brow.position.set(0, 0.065, -0.115);
    head.add(brow);

    const jaw = new THREE.Mesh(this.jawGeo, skinMat);
    jaw.position.set(0, -0.095, -0.05);
    jaw.rotation.x = 0.22;
    head.add(jaw);

    const eyeL = new THREE.Mesh(this.eyeGeo, eyeMat);
    eyeL.position.set(-0.055, 0.02, -0.125);
    const eyeR = new THREE.Mesh(this.eyeGeo, eyeMat);
    eyeR.position.set(0.055, 0.02, -0.125);
    head.add(eyeL, eyeR);

    if (pal.helmet) {
      const helm = new THREE.Mesh(this.helmetGeo, pal.molten ? this.moltenBossMat : this.getMat(0x323d48, false, 0.08));
      helm.position.set(0, 0.11, 0);
      head.add(helm);
      // Visor on FRONT (-Z), fixed from +0.14 back-of-head bug
      const visor = new THREE.Mesh(this.visorGeo, this.getMat(0x1e2830, false, 0.05));
      visor.position.set(0, 0.025, -0.135);
      head.add(visor);
    }

    if (pal.armor) {
      const vest = new THREE.Mesh(this.torsoGeo, pal.molten ? this.moltenBossMat : this.getMat(0x28323c, false, 0.06));
      vest.scale.set(1.08, 0.82, 1.18);
      vest.position.set(0, 0.03, 0);
      torso.add(vest);
    }

    if (pal.tank) {
      const tank = new THREE.Mesh(this.tankGeo, this.getMat(0xd4a63a, false, 0.12));
      tank.position.set(0, 0.04, 0.18);
      torso.add(tank);
    }

    if (pal.spore) {
      const spore = new THREE.Mesh(this.tankGeo, this.getMat(0x52cc62, false, 0.25));
      spore.scale.set(0.84, 0.78, 1.08);
      spore.position.set(0, 0.1, 0.16);
      torso.add(spore);
    }

    // Forward-reaching arms (-Z)
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.29, 1.26, -0.04);
    const laMesh = new THREE.Mesh(this.armGeo, skinMat);
    laMesh.position.y = -0.24;
    leftArm.add(laMesh);
    leftArm.rotation.x = 1.26;

    const rightArm = new THREE.Group();
    rightArm.position.set(0.29, 1.26, -0.04);
    const raMesh = new THREE.Mesh(this.armGeo, skinMat);
    raMesh.position.y = -0.24;
    rightArm.add(raMesh);
    rightArm.rotation.x = 1.32;
    body.add(leftArm, rightArm);

    // Grounded legs + combat boots resting flush at y = 0
    const leftLeg = new THREE.Group();
    leftLeg.position.set(-0.12, 0.68, 0);
    const llMesh = new THREE.Mesh(this.legGeo, clothMat);
    llMesh.position.y = -0.28;
    const lBoot = new THREE.Mesh(this.bootGeo, darkLeatherMat);
    lBoot.position.set(0, -0.62, -0.035);
    leftLeg.add(llMesh, lBoot);

    const rightLeg = new THREE.Group();
    rightLeg.position.set(0.12, 0.68, 0);
    const rlMesh = new THREE.Mesh(this.legGeo, clothMat);
    rlMesh.position.y = -0.28;
    const rBoot = new THREE.Mesh(this.bootGeo, darkLeatherMat);
    rBoot.position.set(0, -0.62, -0.035);
    rightLeg.add(rlMesh, rBoot);
    body.add(leftLeg, rightLeg);

    if (pal.crawler) {
      body.rotation.x = -0.95;
      body.position.y = -0.36;
    }

    root.scale.setScalar(pal.scale);
    root.position.set(enemy.x, Number.isFinite(enemy.y) ? enemy.y : 0, enemy.z);
    root.rotation.y = enemy.yaw;
    this.scene.add(root);

    return {
      root, body, head, leftArm, rightArm, leftLeg, rightLeg,
      classId: enemy.classId,
      seed: enemy.id * 1.73,
      lastX: enemy.x,
      lastZ: enemy.z,
      yaw: enemy.yaw,
      walkPhase: 0,
      isCrawler: Boolean(pal.crawler),
    };
  }

  private spawnDustBurst(x: number, y: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    for (let i = 0; i < 6; i++) {
      if (this.dust.length >= DUST_POOL) {
        const old = this.dust.shift();
        if (old) this.scene.remove(old.mesh);
      }
      const mesh = new THREE.Mesh(this.dustGeo, this.dustMat);
      mesh.position.set(x + (Math.random() - 0.5) * 0.7, Math.max(0.12, y + 0.1 + Math.random() * 0.25), z + (Math.random() - 0.5) * 0.7);
      this.scene.add(mesh);
      this.dust.push({ mesh, vx: (Math.random() - 0.5) * 0.9, vy: 0.45 + Math.random() * 0.75, vz: (Math.random() - 0.5) * 0.9, age: 0, maxAge: 1.1 + Math.random() * 0.7 });
    }
  }

  sync(enemies: readonly Enemy[], dt: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0.016;
    const seen = new Set<number>();
    for (const enemy of enemies) {
      if (!enemy.alive || enemy.state === "dead") continue;
      seen.add(enemy.id);
      let vis = this.active.get(enemy.id);
      if (!vis) {
        vis = this.buildVisual(enemy);
        this.active.set(enemy.id, vis);
      }
      const ex = Number.isFinite(enemy.x) ? enemy.x : vis.lastX;
      const ez = Number.isFinite(enemy.z) ? enemy.z : vis.lastZ;
      const spd = Math.hypot(ex - vis.lastX, ez - vis.lastZ) / Math.max(safeDt, 0.001);
      vis.lastX = ex;
      vis.lastZ = ez;

      let dyaw = (Number.isFinite(enemy.yaw) ? enemy.yaw : vis.yaw) - vis.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      vis.yaw += dyaw * Math.min(1, safeDt * 10);

      vis.root.position.set(ex, Number.isFinite(enemy.y) ? enemy.y : 0, ez);
      vis.root.rotation.y = vis.yaw;

      const gaitScale = Math.min(1.6, Math.max(0.28, spd * 0.45));
      vis.walkPhase += safeDt * (2.6 + gaitScale * 5.2);
      const s = Math.sin(vis.walkPhase + vis.seed);
      const c = Math.cos(vis.walkPhase + vis.seed);

      if (vis.isCrawler) {
        vis.leftArm.rotation.x = 1.45 + s * 0.35;
        vis.rightArm.rotation.x = 1.45 - s * 0.35;
      } else {
        vis.leftLeg.rotation.x = s * 0.52 * Math.min(1, gaitScale);
        vis.rightLeg.rotation.x = -s * 0.52 * Math.min(1, gaitScale);
        vis.body.rotation.z = c * 0.045 * Math.min(1, gaitScale);
        vis.leftArm.rotation.x = 1.24 + s * 0.16;
        vis.rightArm.rotation.x = 1.32 - s * 0.16;
      }
      if (enemy.state === "attack" || enemy.state === "breach") {
        vis.leftArm.rotation.x = 1.55 + Math.sin(vis.walkPhase * 2.4) * 0.45;
        vis.rightArm.rotation.x = 1.55 - Math.sin(vis.walkPhase * 2.4) * 0.45;
      }
    }

    for (const [id, vis] of this.active) {
      if (!seen.has(id)) {
        this.active.delete(id);
        while (this.corpses.length >= MAX_CORPSES) {
          const old = this.corpses.shift();
          if (old) {
            this.spawnDustBurst(old.root.position.x, 0.2, old.root.position.z);
            this.scene.remove(old.root);
          }
        }
        this.corpses.push({
          root: vis.root, body: vis.body,
          vx: -Math.sin(vis.yaw) * 1.1, vy: 1.1, vz: -Math.cos(vis.yaw) * 1.1,
          rotX: 0, rotVelX: 4.8, age: 0, settled: false, dustSpawned: false,
        });
      }
    }

    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const e = this.corpses[i]!;
      e.age += safeDt;
      if (!e.settled) {
        e.vy -= 14 * safeDt;
        e.root.position.x += e.vx * safeDt;
        e.root.position.y += e.vy * safeDt;
        e.root.position.z += e.vz * safeDt;
        e.vx *= 0.92;
        e.vz *= 0.92;
        e.rotX = Math.min(Math.PI * 0.48, e.rotX + e.rotVelX * safeDt);
        e.body.rotation.x = e.rotX;
        if (e.root.position.y <= 0.12) {
          e.root.position.y = 0.12;
          e.vy = Math.abs(e.vy) > 0.6 ? -e.vy * 0.25 : 0;
          if (e.vy === 0 && e.rotX >= Math.PI * 0.45) e.settled = true;
        }
      }
      if (e.age > CORPSE_LINGER - 1.2 && !e.dustSpawned) {
        e.dustSpawned = true;
        this.spawnDustBurst(e.root.position.x, 0.2, e.root.position.z);
      }
      if (e.age >= CORPSE_LINGER) {
        this.scene.remove(e.root);
        this.corpses.splice(i, 1);
      } else if (e.age > CORPSE_LINGER - 1) {
        e.root.scale.y = Math.max(0.05, 1 - (e.age - (CORPSE_LINGER - 1)));
      }
    }

    for (let i = this.dust.length - 1; i >= 0; i--) {
      const d = this.dust[i]!;
      d.age += safeDt;
      if (d.age >= d.maxAge) {
        this.scene.remove(d.mesh);
        this.dust.splice(i, 1);
        continue;
      }
      d.mesh.position.x += d.vx * safeDt;
      d.mesh.position.y += d.vy * safeDt;
      d.mesh.position.z += d.vz * safeDt;
      d.mesh.rotation.y += safeDt * 1.4;
      d.mesh.scale.setScalar(Math.max(0.05, 1 - d.age / d.maxAge));
    }
  }

  clear(): void {
    for (const v of this.active.values()) this.scene.remove(v.root);
    this.active.clear();
    for (const c of this.corpses) this.scene.remove(c.root);
    this.corpses.length = 0;
    for (const d of this.dust) this.scene.remove(d.mesh);
    this.dust.length = 0;
  }
}
