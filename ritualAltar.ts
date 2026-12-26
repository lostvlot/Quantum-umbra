/**
 * Glowing neon-green (#39ff14) Ritual Altar mini-interaction & atmospheric floating dust/ember motes
 * for Quantum Umbra v4.7.0.
 */
import * as THREE from "three";

export function createRitualAltar(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.name = "ritual-altar-v470";
  const stone = new THREE.MeshStandardMaterial({ color: 0x363b40, roughness: 0.88, metalness: 0.1 });
  const runeGlow = new THREE.MeshStandardMaterial({ color: 0x39ff14, emissive: 0x39ff14, emissiveIntensity: 1.55, roughness: 0.25 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.92, 0.9), stone);
  base.position.set(0, 0.46, 0);
  g.add(base);

  const sigil = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 10, 24), runeGlow);
  sigil.position.set(0, 0.52, 0.46);
  g.add(sigil);

  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), runeGlow);
  crystal.position.set(0, 1.32, 0);
  crystal.name = "ritual-crystal";
  g.add(crystal);

  g.userData.ritualCrystal = crystal;
  g.position.set(x, 0, z);
  return g;
}

export function createAmbientDustField(count = 90): THREE.Points {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 44;
    positions[i * 3 + 1] = 0.5 + Math.random() * 6.5;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 44;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffd799, size: 0.08, transparent: true, opacity: 0.35 });
  const pts = new THREE.Points(geo, mat);
  pts.name = "ambient-dust-motes";
  return pts;
}
