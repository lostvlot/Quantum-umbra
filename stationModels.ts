/**
 * Full detailed 3D station models & neon-green chalk wall-buy outlines for Quantum Umbra v4.6.0.
 * Features brass "Increase your firepower!" PaP marquee, 8 distinct vintage Perk Machines,
 * golden/cyan Mystery Box mist + rising weapon preview, and detailed Armor Bench.
 */
import * as THREE from "three";

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function stdMat(color: number, metalness = 0.25, roughness = 0.72, emissive = 0, emissiveIntensity = 0): THREE.MeshStandardMaterial {
  const key = `${color}_${metalness}_${roughness}_${emissive}_${emissiveIntensity}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, metalness, roughness, emissive, emissiveIntensity });
    matCache.set(key, m);
  }
  return m;
}

function addBox(g: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

function makeMarqueeTexture(text: string, bg = "#d5ae58", fg = "#1e120a"): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = "#4d2f0e";
  ctx.lineWidth = 5;
  ctx.strokeRect(3, 3, 250, 58);
  ctx.fillStyle = fg;
  ctx.font = "bold 20px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createWallChalkOutline(weaponId: string): THREE.Group {
  const g = new THREE.Group();
  g.name = `wall-chalk-${weaponId}`;
  const chalkMat = new THREE.MeshBasicMaterial({ color: 0x6dff57, transparent: true, opacity: 0.92 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x4dff38, transparent: true, opacity: 0.25 });
  // Stylized weapon chalk silhouette outline on wall plane
  addBox(g, 0.92, 0.14, 0.025, 0, 0.08, 0.03, chalkMat);       // upper receiver
  addBox(g, 0.36, 0.18, 0.025, -0.34, 0.02, 0.03, chalkMat);   // stock
  addBox(g, 0.1, 0.24, 0.025, -0.05, -0.08, 0.03, chalkMat);   // grip
  addBox(g, 0.12, 0.26, 0.025, 0.18, -0.1, 0.03, chalkMat);    // mag
  addBox(g, 0.32, 0.05, 0.025, 0.56, 0.1, 0.03, chalkMat);     // barrel
  // Neon-green ambient halo behind chalk outline
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 0.62), glowMat);
  halo.position.set(0.05, 0.02, 0.015);
  g.add(halo);
  return g;
}

export function createStationModel(kind: string, label = ""): THREE.Group {
  const g = new THREE.Group();
  g.name = `station-model-${kind}`;

  if (kind === "armor") {
    const steel = stdMat(0x3a434c, 0.78, 0.36);
    const oak = stdMat(0x6e4a2b, 0.08, 0.84);
    const kevlar = stdMat(0x283238, 0.18, 0.88);
    const plate = stdMat(0x566470, 0.48, 0.42);
    const brass = stdMat(0xd5ae58, 0.72, 0.32);
    const lampGlow = stdMat(0xffdd94, 0.1, 0.3, 0xffc857, 1.3);
    for (const [lx, lz] of [[-0.68, -0.34], [0.68, -0.34], [-0.68, 0.34], [0.68, 0.34]]) {
      addBox(g, 0.08, 0.92, 0.08, lx, 0.46, lz, steel);
    }
    addBox(g, 1.48, 0.05, 0.74, 0, 0.24, 0, steel);
    addBox(g, 1.56, 0.09, 0.82, 0, 0.94, 0, oak);
    for (let i = 0; i < 3; i++) addBox(g, 0.34, 0.05, 0.4, -0.44, 1.01 + i * 0.055, -0.05, plate);
    addBox(g, 0.06, 0.95, 0.06, 0.06, 1.42, -0.22, steel);
    addBox(g, 0.46, 0.56, 0.2, 0.06, 1.52, -0.1, kevlar);
    addBox(g, 0.34, 0.38, 0.05, 0.06, 1.54, 0.02, plate);
    addBox(g, 0.22, 0.08, 0.02, 0.06, 1.62, 0.05, brass);
    addBox(g, 0.18, 0.14, 0.24, 0.56, 1.05, 0.22, steel);
    addBox(g, 0.38, 0.04, 0.22, 0.44, 1.0, -0.12, steel);
    addBox(g, 0.04, 0.72, 0.04, -0.62, 1.32, -0.24, steel);
    addBox(g, 0.24, 0.12, 0.18, -0.52, 1.66, -0.14, lampGlow);
    return g;
  }

  if (kind === "forge") {
    // Pack-a-Punch with brass "Increase your firepower!" marquee, glowing blue core ring, gauges, chrome vents, side console
    const gunmetal = stdMat(0x2c343d, 0.74, 0.36);
    const chrome = stdMat(0xb8c4cf, 0.88, 0.22);
    const brass = stdMat(0xd5ae58, 0.78, 0.28);
    const blueCore = stdMat(0x66f0ff, 0.15, 0.15, 0x20b8ff, 1.65);
    const screenMat = stdMat(0x0f2d22, 0.2, 0.3, 0x38ff8c, 0.9);
    const tex = makeMarqueeTexture("Increase your firepower!", "#d9b45c", "#1a0e06");
    const marqueeMat = tex
      ? new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4, emissive: 0x805a18, emissiveIntensity: 0.35 })
      : brass;

    addBox(g, 1.62, 0.24, 1.0, 0, 0.12, 0, gunmetal);
    addBox(g, 1.48, 1.62, 0.84, 0, 1.04, -0.02, gunmetal);
    // Brass marquee banner
    const banner = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.42, 0.12), marqueeMat);
    banner.position.set(0, 2.08, 0.38);
    g.add(banner);
    addBox(g, 1.64, 0.08, 0.88, 0, 2.32, 0, brass);
    // Glowing electric-blue circular core ring
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.09, 14, 32), blueCore);
    ring.position.set(0, 1.18, 0.42);
    ring.name = "pap-core-ring";
    g.add(ring);
    const coreDisc = new THREE.Mesh(new THREE.CircleGeometry(0.38, 24), blueCore);
    coreDisc.position.set(0, 1.18, 0.4);
    g.add(coreDisc);
    // Twin analog pressure gauges on left
    for (const gy of [1.44, 1.08]) {
      const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 16), chrome);
      gauge.rotation.x = Math.PI / 2;
      gauge.position.set(-0.6, gy, 0.42);
      g.add(gauge);
    }
    // Right-side green-screen console
    addBox(g, 0.34, 0.46, 0.26, 0.84, 1.04, 0.24, gunmetal);
    addBox(g, 0.24, 0.18, 0.04, 0.84, 1.12, 0.38, screenMat);
    // Chrome side vents
    for (const sx of [-0.76, 0.76]) addBox(g, 0.08, 0.92, 0.54, sx, 1.28, -0.08, chrome);
    return g;
  }

  if (kind === "perk") {
    const low = label.toLowerCase();
    const isJug = low.includes("iron") || low.includes("jug");
    const isRev = low.includes("pulse") || low.includes("revive");
    const isSpd = low.includes("rapid") || low.includes("speed");
    const isStam = low.includes("slip") || low.includes("stamin");
    const isEle = low.includes("elemental");
    const isPhd = low.includes("phd") || low.includes("flopper");
    const isMelee = low.includes("macchiato") || low.includes("melee");

    const chrome = stdMat(0xb8c4cf, 0.82, 0.26);
    const bodyCol = isJug ? 0xa61c24 : isRev ? 0x1e6091 : isSpd ? 0x1f6e3d : isStam ? 0xb5841d : isEle ? 0x3b1f6e : isPhd ? 0x6b1d7a : isMelee ? 0x8f5b24 : 0xc49222;
    const glowCol = isJug ? 0xff4455 : isRev ? 0x52c7ff : isSpd ? 0x4dff88 : isStam ? 0xffd24d : isEle ? 0xff4fd8 : isPhd ? 0xd94dff : isMelee ? 0xff3b3b : 0xffbe26;
    const body = stdMat(bodyCol, 0.38, 0.48);
    const glow = stdMat(glowCol, 0.12, 0.2, glowCol, 1.25);

    if (isJug) {
      // Tall red gas-pump style cabinet + dome marquee
      addBox(g, 0.84, 2.08, 0.64, 0, 1.04, 0, body);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), glow);
      dome.position.set(0, 2.08, 0);
      g.add(dome);
      addBox(g, 0.62, 0.26, 0.05, 0, 1.72, 0.32, glow);
    } else if (isRev) {
      // Compact sky-blue soda cooler
      addBox(g, 0.96, 1.48, 0.68, 0, 0.74, 0, body);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.08, 20), glow);
      disc.rotation.x = Math.PI / 2;
      disc.position.set(0, 1.76, 0);
      g.add(disc);
    } else if (isPhd) {
      // Purple vertical neon tube monolith
      addBox(g, 0.62, 2.25, 0.52, 0, 1.12, 0, body);
      addBox(g, 0.18, 1.76, 0.12, 0, 1.18, 0.28, glow);
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.05, 10, 20), glow);
      halo.position.set(0, 2.48, 0);
      g.add(halo);
    } else if (isMelee) {
      // Brass kiosk with red boxing-glove side arms
      addBox(g, 0.78, 1.98, 0.62, 0, 0.99, 0, body);
      for (const sx of [-0.56, 0.56]) {
        const glove = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), glow);
        glove.position.set(sx, 1.18, 0.18);
        g.add(glove);
      }
      addBox(g, 0.56, 0.28, 0.05, 0, 1.72, 0.32, chrome);
    } else {
      // Speed Cola / Stamin-Up / Elemental Pop / Double Tap vending silhouettes
      addBox(g, 0.9, 2.02, 0.68, 0, 1.01, 0, body);
      addBox(g, 0.96, 0.12, 0.74, 0, 2.04, 0, chrome);
      addBox(g, 0.76, 0.3, 0.06, 0, 1.74, 0.34, glow);
      addBox(g, 0.68, 0.74, 0.05, 0, 1.1, 0.34, chrome);
    }
    return g;
  }

  if (kind === "exo") {
    const pod = stdMat(0x283440, 0.76, 0.34);
    const rail = stdMat(0x7ef0d2, 0.2, 0.2, 0x26d9b8, 1.25);
    addBox(g, 0.72, 1.12, 0.42, 0, 0.92, 0, pod);
    for (const sx of [-0.24, 0.24]) {
      const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.52, 12), pod);
      noz.position.set(sx, 0.52, -0.06);
      noz.rotation.x = 0.24;
      g.add(noz);
      addBox(g, 0.05, 0.86, 0.05, sx * 1.45, 0.94, 0.22, rail);
    }
    return g;
  }

  if (kind === "reliquary") {
    // Mystery Box with warm golden/cyan mist glow + rising rotating weapon preview
    const wood = stdMat(0x523420, 0.1, 0.86);
    const iron = stdMat(0x232930, 0.8, 0.36);
    const goldMist = new THREE.MeshBasicMaterial({ color: 0xffd24d, transparent: true, opacity: 0.22, side: THREE.DoubleSide });
    const cyanGlow = stdMat(0x4ef0ff, 0.1, 0.2, 0x24c8ff, 1.35);
    addBox(g, 1.52, 0.58, 0.74, 0, 0.29, 0, wood);
    addBox(g, 1.56, 0.16, 0.78, 0, 0.62, 0, iron);
    addBox(g, 1.42, 0.05, 0.66, 0, 0.71, 0, cyanGlow);
    // Warm golden/cyan vertical beam
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.46, 9.2, 12, 1, true), goldMist);
    beam.position.set(0, 5.0, 0);
    g.add(beam);
    // Rising rotating weapon preview placeholder
    const wPreview = new THREE.Group();
    wPreview.name = "mystery-weapon-preview";
    addBox(wPreview, 0.82, 0.14, 0.09, 0, 0, 0, stdMat(0xd5ae58, 0.72, 0.28, 0xffb833, 0.65));
    addBox(wPreview, 0.14, 0.24, 0.08, -0.1, -0.14, 0, iron);
    wPreview.position.set(0, 1.24, 0);
    g.add(wPreview);
    g.userData.mysteryWeapon = wPreview;
    return g;
  }

  if (kind === "power") {
    const steel = stdMat(0x3a4248, 0.72, 0.4);
    const red = stdMat(0xd63636, 0.3, 0.45, 0xaa1a1a, 0.45);
    const lamp = stdMat(0x52ff9b, 0.1, 0.2, 0x2ee678, 1.2);
    addBox(g, 0.78, 1.56, 0.48, 0, 0.78, 0, steel);
    addBox(g, 0.12, 0.44, 0.18, 0.24, 1.12, 0.28, red);
    addBox(g, 0.16, 0.16, 0.06, -0.18, 1.38, 0.25, lamp);
    return g;
  }

  addBox(g, 0.7, 1.3, 0.4, 0, 0.65, 0, stdMat(0x6e8599, 0.4, 0.6, 0x2c6e91, 0.35));
  return g;
}
