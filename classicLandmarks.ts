/**
 * Signature 3D landmarks for the 5 classic Black Ops Zombies maps in Quantum Umbra v4.4.0.
 * Lightweight reused primitives for silky smooth performance up to 120 FPS.
 */
import * as THREE from "three";

export function buildClassicLandmarks(mapId: string): THREE.Group {
  const g = new THREE.Group();
  g.name = `classic-landmarks-${mapId}`;

  if (mapId === "kino") {
    // Crimson theater stage curtains & elevated deck
    const curtainMat = new THREE.MeshStandardMaterial({ color: 0x7c141c, roughness: 0.9 });
    const stageMat = new THREE.MeshStandardMaterial({ color: 0x4b2f20, roughness: 0.8 });
    const stageDeck = new THREE.Mesh(new THREE.BoxGeometry(22, 0.9, 14), stageMat);
    stageDeck.position.set(0, 0.45, 56);
    g.add(stageDeck);
    for (const sx of [-9.5, 9.5]) {
      const drape = new THREE.Mesh(new THREE.BoxGeometry(2.6, 8.2, 0.9), curtainMat);
      drape.position.set(sx, 4.4, 49.4);
      g.add(drape);
    }
    // Auditorium seating rows
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x5c191f, roughness: 0.85 });
    for (let r = 0; r < 5; r++) {
      const row = new THREE.Mesh(new THREE.BoxGeometry(16, 0.7, 1.4), seatMat);
      row.position.set(0, 0.35 + (4 - r) * 0.14, 29 + r * 3.3);
      g.add(row);
    }
    // Glowing stage teleporter pad
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(2.6, 2.9, 0.22, 24),
      new THREE.MeshStandardMaterial({ color: 0x40e0ff, emissive: 0x1686aa, emissiveIntensity: 0.9 }),
    );
    pad.position.set(0, 0.96, 56);
    g.add(pad);
  } else if (mapId === "five") {
    // Round Pentagon conference table
    const tableMat = new THREE.MeshStandardMaterial({ color: 0x4b3322, roughness: 0.55, metalness: 0.15 });
    const table = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.0, 0.95, 28), tableMat);
    table.position.set(0, 0.48, 0);
    g.add(table);
    // War Room central glowing DEFCON ring
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(4.2, 0.18, 12, 32),
      new THREE.MeshStandardMaterial({ color: 0x7ef0d2, emissive: 0x24a88e, emissiveIntensity: 1.0 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.2, 44);
    g.add(ring);
    // Glowing wall monitor bank
    const screen = new THREE.Mesh(
      new THREE.BoxGeometry(10, 2.4, 0.2),
      new THREE.MeshStandardMaterial({ color: 0x102833, emissive: 0x2980b9, emissiveIntensity: 0.65 }),
    );
    screen.position.set(0, 3.2, 53.2);
    g.add(screen);
  } else if (mapId === "ascension") {
    // Centrifuge central spinning column
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(1.9, 2.2, 5.4, 18),
      new THREE.MeshStandardMaterial({ color: 0x626a73, metalness: 0.7, roughness: 0.3 }),
    );
    core.position.set(0, 2.7, 0);
    g.add(core);
    // Tall Soviet rocket landmark on launch courtyard pad
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(1.8, 2.6, 13.0, 20),
      new THREE.MeshStandardMaterial({ color: 0xcbd1d6, metalness: 0.45, roughness: 0.35 }),
    );
    body.position.set(0, 6.8, 46);
    g.add(body);
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(1.8, 3.8, 20),
      new THREE.MeshStandardMaterial({ color: 0xa62626, roughness: 0.45 }),
    );
    nose.position.set(0, 15.0, 46);
    g.add(nose);
  } else if (mapId === "moon") {
    // Massive translucent blue Bio-Dome shell
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(20, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x5cc4ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide }),
    );
    dome.position.set(0, 0, 54);
    g.add(dome);
    // Bio-Dome greenery planter island
    const planter = new THREE.Mesh(
      new THREE.CylinderGeometry(5.5, 6.0, 0.5, 16),
      new THREE.MeshStandardMaterial({ color: 0x2c6e3d, roughness: 0.92 }),
    );
    planter.position.set(0, 0.25, 54);
    g.add(planter);
    // Glowing MPD pyramid landmark in Labs/MPD chamber
    const mpd = new THREE.Mesh(
      new THREE.ConeGeometry(3.8, 4.8, 4),
      new THREE.MeshStandardMaterial({ color: 0x1d2633, emissive: 0x22d4b4, emissiveIntensity: 0.9, metalness: 0.65, roughness: 0.25 }),
    );
    mpd.position.set(0, 2.4, 101);
    mpd.rotation.y = Math.PI / 4;
    g.add(mpd);
  } else if (mapId === "the-giant") {
    // Glowing triangular Der Riese Mainframe teleporter pad
    const mf = new THREE.Mesh(
      new THREE.CylinderGeometry(3.4, 3.8, 0.28, 3),
      new THREE.MeshStandardMaterial({ color: 0x5ef0ff, emissive: 0x199cb8, emissiveIntensity: 1.0 }),
    );
    mf.position.set(0, 0.14, 0);
    g.add(mf);
    // Elevated steel catwalk kiting defense deck
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.28, 12.0),
      new THREE.MeshStandardMaterial({ color: 0x4b545e, metalness: 0.72, roughness: 0.38 }),
    );
    deck.position.set(22.0, 2.2, 24.0);
    g.add(deck);
    // Glowing Teleporter A, B, C pads
    for (const [tx, tz] of [[-21, 24], [22, 1], [0, 46]]) {
      const tp = new THREE.Mesh(
        new THREE.CylinderGeometry(2.2, 2.5, 0.22, 18),
        new THREE.MeshStandardMaterial({ color: 0x62e5ff, emissive: 0x157a9c, emissiveIntensity: 0.85 }),
      );
      tp.position.set(tx, 0.12, tz);
      g.add(tp);
    }
  }
  return g;
}
