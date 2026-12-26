// @ts-nocheck
/**
 * vfxSystem.ts — Pooled, GPU-cheap VFX manager for Project Quantum Umbra: The Infinite Dead.
 *
 * Target: three ^0.188 (WebGL2), iPhone 16 Pro Max @ 60 FPS, mobile Safari.
 *
 * Design rules enforced here:
 *   - Everything is allocated once in the constructor. Nothing is created or destroyed
 *     during play, so play produces no garbage-collection spikes.
 *   - Every effect class is ONE InstancedMesh driven by instance attributes: the whole
 *     class is a single draw call (11 static draw calls in total, hidden pools cost 0).
 *   - All animation (motion, gravity, drag, fade, billboarding, noise) runs in shaders from
 *     a per-instance birth time. update() only advances the clock uniforms and hides pools
 *     whose newest effect has expired. Attributes upload only on frames where something spawned.
 *   - No dynamic lights, no textures, no render targets, no shader loops in hot particle paths.
 *     Glow is faked in-shader (hot cores, fresnel rims) so it works with or without bloom.
 *   - No per-frame allocations: scratch math uses module-level temporaries.
 */
import * as THREE from "three";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type VfxQuality = "low" | "balanced" | "high";

/** Surface material classes used for impact colour coding. */
export type SurfaceMaterial = "concrete" | "steel" | "bulkhead" | "glass" | "server" | "wood" | "flesh";

export type DecalKind = "bullethole" | "scorch" | "ichor";

export type PowerUpKind = "maxAmmo" | "doubleSalvage" | "instaKill" | "fullRepair" | "generic";

export interface PoolSizes {
  tracers: number;
  particlesAdd: number;
  particlesAlpha: number;
  decals: number;
  slashes: number;
  acidPuddles: number;
  vortices: number;
  beams: number;
  beacons: number;
}

export interface VfxOptions {
  quality?: VfxQuality;
  /** Override pool sizes (allocated once at construction). */
  pools?: Partial<PoolSizes>;
  /** Decal FIFO cap (default = pool size, 64 on balanced). */
  maxDecals?: number;
}

export interface VfxStats {
  visibleDrawCalls: number;
  active: Record<keyof PoolSizes, number>;
}

type Vec3Like = { x: number; y: number; z: number };

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

const POOLS_BY_QUALITY: Record<VfxQuality, PoolSizes> = {
  low: { tracers: 16, particlesAdd: 192, particlesAlpha: 64, decals: 32, slashes: 2, acidPuddles: 4, vortices: 2, beams: 2, beacons: 4 },
  balanced: { tracers: 24, particlesAdd: 384, particlesAlpha: 128, decals: 64, slashes: 3, acidPuddles: 6, vortices: 3, beams: 3, beacons: 6 },
  high: { tracers: 32, particlesAdd: 512, particlesAlpha: 256, decals: 96, slashes: 4, acidPuddles: 8, vortices: 4, beams: 4, beacons: 8 },
};

/** Particle emission scale per quality (counts spawned per event). */
const EMIT_SCALE: Record<VfxQuality, number> = { low: 0.55, balanced: 1, high: 1.25 };

const DECAL_OFFSET = 0.012; // metres along the surface normal (plus polygon offset)
const DECAL_LIFE = 45; // seconds until a decal has fully faded

// Particle kinds (must match shader)
const K_SPARK = 0;
const K_DUST = 1;
const K_DROP = 2;
const K_SHARD = 3;
const K_STREAK = 4;

const IDENTITY = new THREE.Matrix4();

// Scratch (module-level, never reallocated)
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Tiny xorshift RNG: deterministic, allocation-free. */
class Rng {
  private s: number;
  constructor(seed = 0x9e3779b9) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s = x >>> 0;
    return this.s / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
}

function setColorAttr(arr: Float32Array, i: number, hex: number, mul = 1): void {
  _c.setHex(hex); // converts sRGB hex into the working (linear) colour space
  arr[i * 3] = _c.r * mul;
  arr[i * 3 + 1] = _c.g * mul;
  arr[i * 3 + 2] = _c.b * mul;
}

interface AttrMap {
  [name: string]: THREE.InstancedBufferAttribute;
}

/**
 * Fixed-capacity pool backed by one InstancedMesh. Slots go round-robin, preferring expired
 * slots; when everything is busy the slot that dies soonest is recycled.
 */
class InstancedPool {
  readonly mesh: THREE.InstancedMesh;
  readonly capacity: number;
  readonly attrs: AttrMap;
  readonly death: Float32Array;
  private cursor = 0;
  private dirty = false;
  aliveUntil = -1;

  constructor(
    base: THREE.BufferGeometry,
    material: THREE.Material,
    capacity: number,
    layout: Record<string, number>,
    renderOrder: number,
  ) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    for (const key of Object.keys(base.attributes)) {
      const attr = base.attributes[key];
      if (attr) geo.setAttribute(key, attr);
    }
    this.attrs = {};
    for (const name of Object.keys(layout)) {
      const size = layout[name] ?? 1;
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, a);
      this.attrs[name] = a;
    }
    base.dispose();
    this.mesh = new THREE.InstancedMesh(geo, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // InstancedMesh allocates zero matrices; identity keeps instanceMatrix-based pools intact.
    for (let i = 0; i < capacity; i++) this.mesh.setMatrixAt(i, IDENTITY);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.capacity = capacity;
    this.death = new Float32Array(capacity).fill(-1);
  }

  attr(name: string): Float32Array {
    const a = this.attrs[name];
    if (!a) throw new Error("VFX: missing attribute " + name);
    return a.array as Float32Array;
  }

  touch(): void {
    this.dirty = true;
  }

  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    for (const name of Object.keys(this.attrs)) {
      const a = this.attrs[name];
      if (a) a.needsUpdate = true;
    }
  }

  acquire(now: number, life: number): number {
    const cap = this.capacity;
    let slot = -1;
    for (let k = 0; k < cap; k++) {
      const i = (this.cursor + k) % cap;
      if ((this.death[i] ?? -1) <= now) {
        slot = i;
        break;
      }
    }
    if (slot < 0) {
      let best = this.cursor;
      let bestD = Infinity;
      for (let i = 0; i < cap; i++) {
        const d = this.death[i] ?? -1;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      slot = best;
    }
    this.cursor = (slot + 1) % cap;
    const end = now + life;
    this.death[slot] = end;
    if (end > this.aliveUntil) this.aliveUntil = end;
    this.mesh.visible = true;
    return slot;
  }

  countAlive(now: number): number {
    let n = 0;
    for (let i = 0; i < this.capacity; i++) if ((this.death[i] ?? -1) > now) n++;
    return n;
  }

  refreshVisibility(now: number): void {
    if (this.mesh.visible && now >= this.aliveUntil) this.mesh.visible = false;
  }

  setMatrix(slot: number, m: THREE.Matrix4): void {
    this.mesh.setMatrixAt(slot, m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

// ---------------------------------------------------------------------------
// Shared GLSL
// ---------------------------------------------------------------------------

const GLSL_NOISE = /* glsl */ `
float quHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float quNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = quHash(i);
  float b = quHash(i + vec2(1.0, 0.0));
  float c = quHash(i + vec2(0.0, 1.0));
  float d = quHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float quFbm(vec2 p) {
  return quNoise(p) * 0.65 + quNoise(p * 2.17 + 5.2) * 0.35;
}
`;

const GLSL_OUT = /* glsl */ `
#include <tonemapping_fragment>
#include <colorspace_fragment>
`;

const GLSL_CAM_BASIS = /* glsl */ `
vec3 quCamRight() { return vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); }
vec3 quCamUp() { return vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); }
`;

// Additive batches premultiply colour by alpha; normal batches output straight alpha.
function outColor(additive: boolean): string {
  return additive ? "gl_FragColor = vec4(col * a, a);" : "gl_FragColor = vec4(col, a);";
}

function makeMaterial(o: {
  vertex: string;
  fragment: string;
  uniforms: Record<string, THREE.IUniform>;
  additive: boolean;
  polygonOffset?: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: o.vertex,
    fragmentShader: o.fragment,
    uniforms: o.uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: THREE.DoubleSide,
    polygonOffset: o.polygonOffset ?? false,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------

const PARTICLE_VERT = /* glsl */ `
uniform float uTime;
attribute vec3 aPos;
attribute vec3 aVel;
attribute vec4 aLife;   // birth, lifetime, kind, seed
attribute vec4 aStyle;  // size0, size1, gravity, drag
attribute vec3 aColor;
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
${GLSL_CAM_BASIS}
void main() {
  float t = uTime - aLife.x;
  float life = max(aLife.y, 0.0001);
  float u = t / life;
  float alive = step(0.0, t) * step(u, 1.0) * step(0.00001, aLife.y);
  u = clamp(u, 0.0, 1.0);

  // Analytic motion with linear drag: offset = v0 * (1 - e^(-k t)) / k ; plus gravity.
  float k = max(aStyle.w, 0.001);
  float damp = (1.0 - exp(-k * max(t, 0.0))) / k;
  vec3 p = aPos + aVel * damp;
  p.y -= 0.5 * aStyle.z * t * t;

  float kind = aLife.z;
  float isDust = 1.0 - step(0.5, abs(kind - 1.0));
  float isSpark = 1.0 - step(0.5, abs(kind - 0.0));
  float isStreak = 1.0 - step(0.5, abs(kind - 4.0));
  float aligned = max(isSpark, isStreak);

  float size = mix(aStyle.x, aStyle.y, u);
  vec3 right = quCamRight();
  vec3 up = quCamUp();

  // Sparks / streaks align with velocity projected onto the screen plane.
  vec3 vel = aVel - vec3(0.0, aStyle.z * t, 0.0);
  vec2 sv = vec2(dot(vel, right), dot(vel, up));
  float sl = length(sv);
  vec2 vdir = sl > 0.0001 ? sv / sl : vec2(0.0, 1.0);
  float ang = aLife.w * 6.2831 + t * (aLife.w - 0.5) * 14.0;
  vec2 rdir = vec2(cos(ang), sin(ang));
  vec2 dir = mix(rdir, vdir, aligned);
  vec2 perp = vec2(-dir.y, dir.x);

  float stretch = 1.0 + aligned * (1.5 + 2.5 * (1.0 - u)) + isStreak * 2.0;
  vec2 corner = position.xy;
  vec2 o = perp * corner.x * size + dir * corner.y * size * stretch;
  vec3 world = p + right * o.x + up * o.y;

  float fadeOut = 1.0 - u;
  float dustA = smoothstep(0.0, 0.15, u) * fadeOut * fadeOut * 0.6;
  float sparkA = fadeOut * fadeOut;
  vAlpha = alive * mix(sparkA, dustA, isDust);
  vColor = aColor;
  vKind = kind;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  // Park dead instances outside the clip volume (whole quad, so no fragments).
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), gl_Position, alive);
}
`;

function particleFrag(additive: boolean): string {
  return /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float soft = smoothstep(1.0, 0.05, r);
  float core = smoothstep(0.5, 0.0, r);
  float streak = smoothstep(1.0, 0.0, abs(p.x) * 1.3) * smoothstep(1.0, 0.2, abs(p.y));
  float diamond = smoothstep(0.95, 0.35, abs(p.x) * 1.7 + abs(p.y));
  float drop = smoothstep(1.0, 0.25, length(p * vec2(1.2, 0.85)));

  float k = vKind;
  float isDust = 1.0 - step(0.5, abs(k - 1.0));
  float isDrop = 1.0 - step(0.5, abs(k - 2.0));
  float isShard = 1.0 - step(0.5, abs(k - 3.0));
  float isStreaky = max(1.0 - step(0.5, abs(k - 0.0)), 1.0 - step(0.5, abs(k - 4.0)));

  float shape = mix(streak, soft, isDust);
  shape = mix(shape, drop, isDrop);
  shape = mix(shape, diamond, isShard);

  float a = shape * vAlpha;
  vec3 col = vColor * (1.0 + core * (1.4 * (1.0 - isDust) + 0.8 * isStreaky));
  col *= mix(1.0, 0.75 + 0.25 * core, isDust);
  ${outColor(additive)}
  ${GLSL_OUT}
}
`;
}

// ---------------------------------------------------------------------------
// Tracers
// ---------------------------------------------------------------------------

const TRACER_VERT = /* glsl */ `
uniform float uTime;
attribute vec3 aStart;
attribute vec3 aEnd;
attribute vec4 aData;  // birth, lifetime, width, seed
attribute vec3 aColor;
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float t = uTime - aData.x;
  float u = t / max(aData.y, 0.0001);
  float alive = step(0.0, t) * step(u, 1.0) * step(0.00001, aData.y);
  u = clamp(u, 0.0, 1.0);

  vec3 seg = aEnd - aStart;
  float len = max(length(seg), 0.0001);
  vec3 dir = seg / len;

  // Head races to the end; the tail follows a bounded distance behind.
  float head = min(1.0, u * 2.0 + 0.4);
  float tailLen = min(len, 3.5 + len * 0.25);
  float tail = max(0.0, head - tailLen / len);
  float along = mix(tail, head, position.y);
  vec3 p = mix(aStart, aEnd, along);

  // Cylindrical billboard: width axis perpendicular to both shot dir and view dir.
  vec3 viewDir = cameraPosition - p;
  vec3 side = cross(dir, viewDir);
  float sl = length(side);
  side = sl > 0.0001 ? side / sl : vec3(1.0, 0.0, 0.0);
  float taper = mix(0.3, 1.0, position.y);
  // Keep tracers readable at distance: enforce a minimum width in screen space.
  float dist = length(viewDir);
  float w = max(aData.z, dist * 0.0045);
  p += side * position.x * w * taper * 2.0;

  vUv = uv;
  vColor = aColor;
  vAlpha = alive * (1.0 - u) * (1.0 - u);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), gl_Position, alive);
}
`;

const TRACER_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float x = abs(vUv.x * 2.0 - 1.0);
  float edge = smoothstep(1.0, 0.1, x);
  float core = smoothstep(0.45, 0.0, x);
  float along = smoothstep(0.0, 0.4, vUv.y);
  float a = edge * along * vAlpha;
  vec3 col = mix(vColor, vec3(1.0, 0.98, 0.92), core * 0.9) * (1.8 + core * 2.2);
  gl_FragColor = vec4(col * a, a);
  ${GLSL_OUT}
}
`;

// ---------------------------------------------------------------------------
// Decals
// ---------------------------------------------------------------------------

const DECAL_VERT = /* glsl */ `
uniform float uTime;
attribute vec3 aOrigin;
attribute vec3 aNormal;
attribute vec4 aData;  // birth, size, kind, rotation (birth >= 1e8 => unused)
attribute vec3 aTint;
varying vec2 vUv;
varying vec3 vTint;
varying float vKind;
varying float vFade;
void main() {
  float age = uTime - aData.x;
  float alive = step(0.0, age) * step(aData.x, 1.0e8) * step(age, ${DECAL_LIFE.toFixed(1)});
  float fade = 1.0 - smoothstep(${(DECAL_LIFE * 0.7).toFixed(1)}, ${DECAL_LIFE.toFixed(1)}, age);

  vec3 n = normalize(aNormal);
  vec3 helper = abs(n.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 t = normalize(cross(helper, n));
  vec3 b = cross(n, t);
  float c = cos(aData.w);
  float s = sin(aData.w);
  vec3 t2 = t * c + b * s;
  vec3 b2 = b * c - t * s;

  vec3 world = aOrigin + n * ${DECAL_OFFSET.toFixed(3)} + (t2 * position.x + b2 * position.y) * aData.y;
  vUv = uv;
  vTint = aTint;
  vKind = aData.z;
  vFade = alive * fade;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), gl_Position, alive);
}
`;

const DECAL_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vTint;
varying float vKind;
varying float vFade;
${GLSL_NOISE}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float n = quFbm(p * 3.0 + vKind * 7.0);
  float n2 = quNoise(p * 9.0 + 3.1);

  float isHole = 1.0 - step(0.5, abs(vKind - 0.0));
  float isScorch = 1.0 - step(0.5, abs(vKind - 1.0));
  float isIchor = 1.0 - step(0.5, abs(vKind - 2.0));

  // Bullet hole: dark pit with a chipped, lighter rim.
  float pit = smoothstep(0.40, 0.16, r);
  float rim = smoothstep(0.72 + n * 0.18, 0.34, r) * (1.0 - pit);
  float holeA = pit * 0.95 + rim * 0.6;
  vec3 holeC = mix(vec3(0.30, 0.28, 0.26) * (0.6 + n2 * 0.6), vec3(0.012, 0.010, 0.010), pit);

  // Scorch: irregular soft burn.
  float burn = smoothstep(0.95, 0.2, r + (n - 0.5) * 0.5);
  vec3 scorchC = mix(vec3(0.07, 0.06, 0.05), vec3(0.008, 0.008, 0.008), burn);
  float scorchA = burn * 0.82;

  // Ichor: central blob plus satellite droplets.
  float blob = smoothstep(0.68, 0.18, r + (n - 0.5) * 0.6);
  float drops = smoothstep(0.62, 0.74, n2) * smoothstep(1.0, 0.5, r);
  float ichorA = max(blob, drops) * 0.9;
  vec3 ichorC = vTint * (0.6 + 0.7 * smoothstep(0.6, 0.1, r) + 0.25 * n2);

  float a = holeA * isHole + scorchA * isScorch + ichorA * isIchor;
  vec3 col = holeC * isHole + scorchC * isScorch + ichorC * isIchor;
  a *= vFade * smoothstep(1.0, 0.9, r);
  gl_FragColor = vec4(col, a);
  ${GLSL_OUT}
}
`;

// ---------------------------------------------------------------------------
// Knife slash (camera space)
// ---------------------------------------------------------------------------

const SLASH_VERT = /* glsl */ `
uniform float uTime;
attribute vec4 aData;   // birth, duration, direction (+1/-1), seed
attribute vec3 aColor;
varying vec2 vUv;
varying vec3 vColor;
varying float vSweep;
varying float vAlpha;
void main() {
  float t = uTime - aData.x;
  float u = t / max(aData.y, 0.0001);
  float alive = step(0.0, t) * step(u, 1.0) * step(0.00001, aData.y);
  u = clamp(u, 0.0, 1.0);
  vec3 p = position;
  p.x *= aData.z; // mirror for alternating swing
  vUv = uv;
  if (aData.z < 0.0) vUv.x = 1.0 - vUv.x;
  vColor = aColor;
  vSweep = u;
  vAlpha = alive;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), gl_Position, alive);
}
`;

const SLASH_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying float vSweep;
varying float vAlpha;
void main() {
  float head = vSweep * 1.4;
  float d = head - vUv.x;          // distance behind the leading edge
  float lead = smoothstep(-0.01, 0.03, d);
  float tail = smoothstep(0.8, 0.05, d);
  float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
  float body = pow(across, 1.5);
  float hot = pow(across, 7.0);
  float ends = smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
  float fade = 1.0 - smoothstep(0.55, 1.0, vSweep);
  float a = lead * tail * body * ends * fade * vAlpha;
  vec3 col = mix(vColor, vec3(1.0), hot * 0.9) * (1.0 + hot * 2.0);
  gl_FragColor = vec4(col * a, a);
  ${GLSL_OUT}
}
`;

// ---------------------------------------------------------------------------
// Acid puddle / vortex (instanced floor quads)
// ---------------------------------------------------------------------------

const FLOOR_VERT = /* glsl */ `
uniform float uTime;
attribute vec4 aData; // birth, lifetime, radius, seed
varying vec2 vUv;
varying float vU;
varying float vAge;
varying float vSeed;
varying float vAlive;
void main() {
  float t = uTime - aData.x;
  float u = t / max(aData.y, 0.0001);
  float alive = step(0.0, t) * step(u, 1.0) * step(0.00001, aData.y);
  u = clamp(u, 0.0, 1.0);
  float grow = smoothstep(0.0, 0.3, t);
  vec3 p = position * aData.z * mix(0.35, 1.0, grow);
  vec3 world = (modelMatrix * instanceMatrix * vec4(p, 1.0)).xyz;
  vUv = position.xz; // plane spans -1..1
  vU = u;
  vAge = t;
  vSeed = aData.w;
  vAlive = alive;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), gl_Position, alive);
}
`;

const ACID_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vU;
varying float vAge;
varying float vSeed;
varying float vAlive;
${GLSL_NOISE}
void main() {
  float r = length(vUv);
  float ang = atan(vUv.y, vUv.x);
  float edgeN = quFbm(vec2(cos(ang), sin(ang)) * 2.2 + vSeed * 10.0);
  float edge = 0.76 + edgeN * 0.22;
  float mask = smoothstep(edge, edge - 0.12, r);

  vec2 q = vUv * 3.0 + vec2(uTime * 0.07, -uTime * 0.05) + vSeed * 4.0;
  float flow = quFbm(q);

  // Bubbles: per-cell phase makes each bubble swell and pop.
  vec2 cell = vUv * 7.0 + vSeed * 3.0;
  vec2 ci = floor(cell);
  vec2 cf = fract(cell) - 0.5;
  vec2 jitter = vec2(quHash(ci + vSeed), quHash(ci + vSeed + 7.7)) * 0.4 - 0.2;
  float phase = fract(uTime * 0.55 + quHash(ci + vSeed * 2.0));
  float bubR = 0.08 + 0.26 * phase;
  float d = length(cf - jitter);
  float bub = smoothstep(bubR, bubR - 0.07, d) * (1.0 - smoothstep(0.8, 1.0, phase));
  float bubRim = smoothstep(bubR, bubR - 0.03, d) - smoothstep(bubR - 0.05, bubR - 0.1, d);

  float rim = smoothstep(edge, edge - 0.05, r) * smoothstep(edge - 0.22, edge - 0.06, r);

  vec3 deep = vec3(0.10, 0.40, 0.05);
  vec3 bright = vec3(0.55, 1.0, 0.22);
  vec3 col = mix(deep, bright, flow * 0.75 + bub * 0.7);
  col += max(bubRim, 0.0) * vec3(0.6, 1.0, 0.4);
  col += rim * vec3(0.35, 0.9, 0.2) * (0.6 + 0.4 * sin(uTime * 3.0 + vSeed * 6.0));

  float fadeIn = smoothstep(0.0, 0.25, vAge);
  float fadeOut = 1.0 - smoothstep(0.75, 1.0, vU);
  float a = mask * (0.66 + bub * 0.2) * fadeIn * fadeOut * vAlive;
  gl_FragColor = vec4(col, a);
  ${GLSL_OUT}
}
`;

const VORTEX_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vU;
varying float vAge;
varying float vSeed;
varying float vAlive;
${GLSL_NOISE}
void main() {
  float r = length(vUv);
  float ang = atan(vUv.y, vUv.x);
  float spin = vAge * 2.8 + vSeed * 6.28;
  float spiral = sin(ang * 3.0 - r * 9.0 + spin);
  float arms = smoothstep(-0.1, 0.9, spiral);
  float ring = smoothstep(1.0, 0.8, r) * smoothstep(0.12, 0.38, r);
  float core = smoothstep(0.42, 0.0, r);
  float streaks = quNoise(vec2(ang * 2.0 + spin * 0.3, r * 5.0 - vAge * 1.5));
  float outerRim = smoothstep(0.08, 0.0, abs(r - 0.9));

  vec3 violet = vec3(0.55, 0.25, 1.0);
  vec3 indigo = vec3(0.16, 0.08, 0.5);
  vec3 col = mix(indigo, violet, arms) + vec3(0.6, 0.8, 1.0) * (core * 0.9 + outerRim * 0.6);
  col *= 0.7 + streaks * 0.8;
  float fadeIn = smoothstep(0.0, 0.3, vAge);
  float fadeOut = 1.0 - smoothstep(0.8, 1.0, vU);
  float a = (ring * (0.3 + arms * 0.7) + core * 0.6) * fadeIn * fadeOut * vAlive;
  a = min(1.0, a * 1.6);
  gl_FragColor = vec4(col * a * 2.6, a);

  ${GLSL_OUT}
}
`;

// ---------------------------------------------------------------------------
// Null Lance beam
// ---------------------------------------------------------------------------

const BEAM_VERT = /* glsl */ `
uniform float uTime;
attribute vec4 aData; // birth, lifetime, unused, seed
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vViewW;
varying float vU;
varying float vT;
varying float vAlive;
void main() {
  float t = uTime - aData.x;
  float u = t / max(aData.y, 0.0001);
  float alive = step(0.0, t) * step(u, 1.0) * step(0.00001, aData.y);
  u = clamp(u, 0.0, 1.0);
  float swell = smoothstep(0.0, 0.04, t) * (1.0 - 0.6 * smoothstep(0.5, 1.0, u));
  vec3 p = position;
  p.xz *= swell;
  vec4 world = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vViewW = cameraPosition - world.xyz;
  vUv = uv;
  vU = u;
  vT = t;
  vAlive = alive;
  gl_Position = projectionMatrix * viewMatrix * world;
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), gl_Position, alive);
}
`;

const BEAM_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vViewW;
varying float vU;
varying float vT;
varying float vAlive;
${GLSL_NOISE}
void main() {
  float facing = abs(dot(normalize(vNormalW), normalize(vViewW)));
  float core = pow(facing, 1.5);
  float rim = pow(1.0 - facing, 2.0);
  float flow = quFbm(vec2(vUv.x * 4.0 + vT * 1.5, vUv.y * 6.0 - vT * 7.0));
  float flick = 0.85 + 0.15 * sin(vT * 40.0 + flow * 6.0);
  vec3 violet = vec3(0.62, 0.25, 1.0);
  vec3 white = vec3(0.95, 0.85, 1.0);
  vec3 col = mix(violet, white, core * core) * (0.8 + flow * 0.6) * flick + violet * rim;
  float a = (0.35 + core * 0.65) * vAlive;
  gl_FragColor = vec4(col * a * 1.8, a);
  ${GLSL_OUT}
}
`;

// ---------------------------------------------------------------------------
// Power-up beacons
// ---------------------------------------------------------------------------

const BEACON_BEAM_VERT = /* glsl */ `
uniform float uTime;
attribute vec4 aData;  // birth, lifetime, height, seed
attribute vec3 aColor;
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vViewW;
varying vec3 vColor;
varying float vAge;
varying float vLife;
varying float vAlive;
void main() {
  float age = uTime - aData.x;
  float alive = step(0.0, age) * step(age, aData.y) * step(0.00001, aData.y);
  vec3 p = position;
  p.y = (p.y + 0.5) * aData.z * smoothstep(0.0, 0.35, age);
  vec4 world = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vViewW = cameraPosition - world.xyz;
  vUv = vec2(uv.x, p.y / max(aData.z, 0.001));
  vColor = aColor;
  vAge = age;
  vLife = aData.y;
  vAlive = alive;
  gl_Position = projectionMatrix * viewMatrix * world;
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), gl_Position, alive);
}
`;

const BEACON_BEAM_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vViewW;
varying vec3 vColor;
varying float vAge;
varying float vLife;
varying float vAlive;
void main() {
  float facing = abs(dot(normalize(vNormalW), normalize(vViewW)));
  float soft = pow(facing, 1.6);
  float h = clamp(vUv.y, 0.0, 1.0);
  float vertical = pow(1.0 - h, 1.3);
  float bands = 0.82 + 0.18 * sin(h * 30.0 - uTime * 4.0);
  float warn = step(vLife - 5.0, vAge);
  float blink = mix(1.0, 0.4 + 0.6 * step(0.0, sin(uTime * 14.0)), warn);
  float fadeIn = smoothstep(0.0, 0.25, vAge);
  float a = soft * vertical * bands * blink * fadeIn * vAlive * 0.85;
  vec3 col = mix(vColor, vec3(1.0), soft * 0.3);
  gl_FragColor = vec4(col * a * 2.0, a);
  ${GLSL_OUT}
}
`;

const BEACON_RING_VERT = /* glsl */ `
uniform float uTime;
attribute vec4 aData;  // birth, lifetime, radius, seed
attribute vec3 aColor;
varying vec2 vP;
varying vec3 vColor;
varying float vAge;
varying float vAlive;
void main() {
  float age = uTime - aData.x;
  float alive = step(0.0, age) * step(age, aData.y) * step(0.00001, aData.y);
  float bob = 0.5 + sin(age * 2.2) * 0.07;
  float rot = age * 1.6 + aData.w * 6.28;
  float c = cos(rot);
  float s = sin(rot);
  vec3 p = position * aData.z * smoothstep(0.0, 0.3, age);
  vec3 spun = vec3(p.x * c - p.y * s, 0.0, p.x * s + p.y * c); // ring authored in XY -> lay flat
  spun.y += bob;
  vec3 world = (modelMatrix * instanceMatrix * vec4(spun, 1.0)).xyz;
  vP = position.xy;
  vColor = aColor;
  vAge = age;
  vAlive = alive;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), gl_Position, alive);
}
`;

const BEACON_RING_FRAG = /* glsl */ `
varying vec2 vP;
varying vec3 vColor;
varying float vAge;
varying float vAlive;
void main() {
  float r = length(vP);
  float ang = atan(vP.y, vP.x);
  float ring = smoothstep(0.74, 0.84, r) * smoothstep(1.0, 0.93, r);
  float halo = smoothstep(1.0, 0.7, r) * smoothstep(0.6, 0.8, r) * 0.35;
  float ticks = step(0.45, fract(ang * 1.909859)); // 12 segments
  float a = (ring * (0.4 + 0.6 * ticks) + halo) * smoothstep(0.0, 0.3, vAge) * vAlive;
  gl_FragColor = vec4(vColor * a * 2.2, a);
  ${GLSL_OUT}
}
`;

const BEACON_ICON_VERT = /* glsl */ `
uniform float uTime;
attribute vec4 aData;  // birth, lifetime, size, icon kind
attribute vec3 aColor;
varying vec2 vUv;
varying vec3 vColor;
varying float vIcon;
varying float vAge;
varying float vAlive;
${GLSL_CAM_BASIS}
void main() {
  float age = uTime - aData.x;
  float alive = step(0.0, age) * step(age, aData.y) * step(0.00001, aData.y);
  float bob = 0.95 + sin(age * 2.2) * 0.08;
  float s = aData.z * smoothstep(0.0, 0.3, age);
  vec3 centre = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 world = centre + vec3(0.0, bob, 0.0) + (quCamRight() * position.x + quCamUp() * position.y) * s;
  vUv = uv;
  vColor = aColor;
  vIcon = aData.w;
  vAge = age;
  vAlive = alive;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), gl_Position, alive);
}
`;

const BEACON_ICON_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying float vIcon;
varying float vAge;
varying float vAlive;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float disc = smoothstep(0.98, 0.9, r);
  float border = disc - smoothstep(0.82, 0.74, r);

  float isAmmo = 1.0 - step(0.5, abs(vIcon - 0.0));
  float isSalvage = 1.0 - step(0.5, abs(vIcon - 1.0));
  float isInsta = 1.0 - step(0.5, abs(vIcon - 2.0));
  float isRepair = 1.0 - step(0.5, abs(vIcon - 3.0));

  // MAX AMMO: three cartridges (body + pointed tip).
  float cart = 0.0;
  for (int i = -1; i <= 1; i++) {
    float cx = float(i) * 0.3;
    float bx = abs(p.x - cx);
    float body = step(bx, 0.09) * step(p.y, 0.28) * step(-0.46, p.y);
    float tip = step(bx, 0.09 * (1.0 - (p.y - 0.28) / 0.2)) * step(0.28, p.y) * step(p.y, 0.48);
    cart = max(cart, max(body, tip));
  }
  // DOUBLE SALVAGE: two right-pointing chevrons.
  float chevA = step(abs(p.x + 0.28 - (0.42 - abs(p.y)) * 0.55), 0.09) * step(abs(p.y), 0.42);
  float chevB = step(abs(p.x - 0.06 - (0.42 - abs(p.y)) * 0.55), 0.09) * step(abs(p.y), 0.42);
  float salvage = max(chevA, chevB);
  // INSTA-KILL: skull with eye sockets.
  float skull = smoothstep(0.5, 0.44, length(p * vec2(1.0, 0.9) - vec2(0.0, 0.08)));
  float jaw = step(abs(p.x), 0.26) * step(p.y, -0.2) * step(-0.48, p.y);
  float eyes = smoothstep(0.13, 0.09, length(vec2(abs(p.x) - 0.17, p.y - 0.1)));
  float insta = max(max(skull, jaw) - eyes, 0.0);
  // FULL REPAIR: plus sign.
  float plus = max(step(abs(p.x), 0.12) * step(abs(p.y), 0.45), step(abs(p.y), 0.12) * step(abs(p.x), 0.45));
  // generic: diamond
  float known = max(max(isAmmo, isSalvage), max(isInsta, isRepair));
  float diamond = step(abs(p.x) + abs(p.y), 0.42) * (1.0 - known);

  float glyph = cart * isAmmo + salvage * isSalvage + insta * isInsta + plus * isRepair + diamond;
  glyph *= disc;

  float fade = smoothstep(0.0, 0.3, vAge) * vAlive;
  float a = max(max(border * 0.95, glyph), disc * 0.55) * fade;
  vec3 col = mix(vColor * 0.18, vec3(1.0), glyph);
  col = mix(col, vColor * 1.5, border);
  gl_FragColor = vec4(col * a * 1.5, a);
  ${GLSL_OUT}
}
`;

// ---------------------------------------------------------------------------
// Geometry builders
// ---------------------------------------------------------------------------

function quadXY(y0: number, y1: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, y0, 0, 0.5, y0, 0, -0.5, y1, 0, 0.5, y1, 0], 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  return g;
}

function floorQuad(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(2, 2);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Curved slash strip authored in camera space, sweeping diagonally across the view. */
function slashStrip(segments = 20): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const rot = -0.6;
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const ang = THREE.MathUtils.lerp(-1.0, 1.0, t);
    const radius = 0.62;
    const ax = Math.sin(ang) * radius;
    const ay = (Math.cos(ang) - 0.55) * radius * 0.9 - 0.26;
    const x = ax * cr - ay * sr;
    const y = ax * sr + ay * cr;
    const z = -0.7;
    const w = 0.008 + 0.05 * Math.sin(Math.PI * t);
    const tx = Math.cos(ang) * cr + Math.sin(ang) * 0.9 * sr;
    const ty = -Math.sin(ang) * 0.9 * cr + Math.cos(ang) * sr;
    const tl = Math.hypot(tx, ty) || 1;
    const nx = -ty / tl;
    const ny = tx / tl;
    pos.push(x - nx * w, y - ny * w, z, x + nx * w, y + ny * w, z);
    uv.push(t, 0, t, 1);
    if (i < segments) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// ---------------------------------------------------------------------------
// Lookup tables
// ---------------------------------------------------------------------------

interface SurfaceFx {
  spark: number;
  sparkCount: number;
  dust: number;
  dustCount: number;
  decal: DecalKind | null;
  decalTint: number;
}

export const SURFACE_FX: Record<SurfaceMaterial, SurfaceFx> = {
  concrete: { spark: 0xffc070, sparkCount: 3, dust: 0x9a958c, dustCount: 6, decal: "bullethole", decalTint: 0x3a3632 },
  steel: { spark: 0xffd9a0, sparkCount: 10, dust: 0x6e7378, dustCount: 1, decal: "scorch", decalTint: 0x1a1a1c },
  bulkhead: { spark: 0xffb060, sparkCount: 9, dust: 0x6e7378, dustCount: 1, decal: "scorch", decalTint: 0x1a1a1c },
  glass: { spark: 0x40f0ff, sparkCount: 9, dust: 0x80f8ff, dustCount: 2, decal: "scorch", decalTint: 0x0a2a30 },
  server: { spark: 0x30e0ff, sparkCount: 11, dust: 0x60e8ff, dustCount: 2, decal: "scorch", decalTint: 0x0a2a30 },
  wood: { spark: 0xd8a060, sparkCount: 2, dust: 0xa0805a, dustCount: 5, decal: "bullethole", decalTint: 0x2a1c10 },
  flesh: { spark: 0x8a1030, sparkCount: 0, dust: 0x3a0a14, dustCount: 2, decal: "ichor", decalTint: 0x4a0818 },
};

const DECAL_KIND_ID: Record<DecalKind, number> = { bullethole: 0, scorch: 1, ichor: 2 };

const POWERUP_STYLE: Record<PowerUpKind, { color: number; icon: number }> = {
  maxAmmo: { color: 0xffc23a, icon: 0 },
  doubleSalvage: { color: 0x5dff7a, icon: 1 },
  instaKill: { color: 0xff4a4a, icon: 2 },
  fullRepair: { color: 0x4ab4ff, icon: 3 },
  generic: { color: 0xc8a0ff, icon: 4 },
};

// ---------------------------------------------------------------------------
// VfxSystem
// ---------------------------------------------------------------------------

export class VfxSystem {
  /** World-space effects. Added to the scene by the constructor. */
  readonly group = new THREE.Group();
  /** Camera-space effects (knife slash). Added to the camera by the constructor. */
  readonly viewGroup = new THREE.Group();

  private quality: VfxQuality;
  private readonly sizes: PoolSizes;
  private time = 0;
  private readonly rng = new Rng();
  private readonly timeUniforms: THREE.IUniform[] = [];

  private readonly pAdd: InstancedPool;
  private readonly pAlpha: InstancedPool;
  private readonly tracers: InstancedPool;
  private readonly decals: InstancedPool;
  private readonly slashes: InstancedPool;
  private readonly acid: InstancedPool;
  private readonly vortices: InstancedPool;
  private readonly beams: InstancedPool;
  private readonly beaconBeams: InstancedPool;
  private readonly beaconRings: InstancedPool;
  private readonly beaconIcons: InstancedPool;
  private readonly pools: InstancedPool[];

  // Strict FIFO ring for decals.
  private readonly decalRing: Int32Array;
  private readonly decalRingPos: Int32Array; // slot -> ring index, -1 if not live
  private decalHead = 0;
  private decalCount = 0;
  private readonly maxDecals: number;

  private readonly beaconIds: Int32Array;
  private beaconNext = 1;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;

  constructor(scene: THREE.Scene, camera: THREE.Camera, opts: VfxOptions = {}) {
    this.scene = scene;
    this.camera = camera;
    this.quality = opts.quality ?? "balanced";
    this.sizes = { ...POOLS_BY_QUALITY[this.quality], ...(opts.pools ?? {}) };
    this.maxDecals = Math.max(1, Math.min(opts.maxDecals ?? this.sizes.decals, this.sizes.decals));
    this.group.name = "vfx";
    this.viewGroup.name = "vfx-view";

    const timeU = (): THREE.IUniform => {
      const u: THREE.IUniform = { value: 0 };
      this.timeUniforms.push(u);
      return u;
    };
    const particleLayout = { aPos: 3, aVel: 3, aLife: 4, aStyle: 4, aColor: 3 };

    this.pAdd = new InstancedPool(
      quadXY(-0.5, 0.5),
      makeMaterial({ vertex: PARTICLE_VERT, fragment: particleFrag(true), uniforms: { uTime: timeU() }, additive: true }),
      this.sizes.particlesAdd,
      particleLayout,
      10,
    );
    this.pAlpha = new InstancedPool(
      quadXY(-0.5, 0.5),
      makeMaterial({ vertex: PARTICLE_VERT, fragment: particleFrag(false), uniforms: { uTime: timeU() }, additive: false }),
      this.sizes.particlesAlpha,
      particleLayout,
      9,
    );
    this.tracers = new InstancedPool(
      quadXY(0, 1),
      makeMaterial({ vertex: TRACER_VERT, fragment: TRACER_FRAG, uniforms: { uTime: timeU() }, additive: true }),
      this.sizes.tracers,
      { aStart: 3, aEnd: 3, aData: 4, aColor: 3 },
      11,
    );
    this.decals = new InstancedPool(
      quadXY(-0.5, 0.5),
      makeMaterial({ vertex: DECAL_VERT, fragment: DECAL_FRAG, uniforms: { uTime: timeU() }, additive: false, polygonOffset: true }),
      this.sizes.decals,
      { aOrigin: 3, aNormal: 3, aData: 4, aTint: 3 },
      1,
    );
    {
      const d = this.decals.attr("aData");
      for (let i = 0; i < this.sizes.decals; i++) d[i * 4] = 1.0e9;
      this.decals.touch();
    }
    this.decalRing = new Int32Array(this.maxDecals);
    this.decalRingPos = new Int32Array(this.sizes.decals).fill(-1);

    this.slashes = new InstancedPool(
      slashStrip(),
      makeMaterial({ vertex: SLASH_VERT, fragment: SLASH_FRAG, uniforms: { uTime: timeU() }, additive: true }),
      this.sizes.slashes,
      { aData: 4, aColor: 3 },
      20,
    );

    this.acid = new InstancedPool(
      floorQuad(),
      makeMaterial({ vertex: FLOOR_VERT, fragment: ACID_FRAG, uniforms: { uTime: timeU() }, additive: false }),
      this.sizes.acidPuddles,
      { aData: 4 },
      2,
    );
    this.vortices = new InstancedPool(
      floorQuad(),
      makeMaterial({ vertex: FLOOR_VERT, fragment: VORTEX_FRAG, uniforms: { uTime: timeU() }, additive: true }),
      this.sizes.vortices,
      { aData: 4 },
      3,
    );
    this.beams = new InstancedPool(
      new THREE.CylinderGeometry(1, 1, 1, 12, 1, true),
      makeMaterial({ vertex: BEAM_VERT, fragment: BEAM_FRAG, uniforms: { uTime: timeU() }, additive: true }),
      this.sizes.beams,
      { aData: 4 },
      12,
    );
    this.beaconBeams = new InstancedPool(
      new THREE.CylinderGeometry(0.38, 0.6, 1, 14, 1, true),
      makeMaterial({ vertex: BEACON_BEAM_VERT, fragment: BEACON_BEAM_FRAG, uniforms: { uTime: timeU() }, additive: true }),
      this.sizes.beacons,
      { aData: 4, aColor: 3 },
      6,
    );
    this.beaconRings = new InstancedPool(
      new THREE.RingGeometry(0, 1, 32, 1),
      makeMaterial({ vertex: BEACON_RING_VERT, fragment: BEACON_RING_FRAG, uniforms: { uTime: timeU() }, additive: true }),
      this.sizes.beacons,
      { aData: 4, aColor: 3 },
      7,
    );
    this.beaconIcons = new InstancedPool(
      quadXY(-0.5, 0.5),
      makeMaterial({ vertex: BEACON_ICON_VERT, fragment: BEACON_ICON_FRAG, uniforms: { uTime: timeU() }, additive: true }),
      this.sizes.beacons,
      { aData: 4, aColor: 3 },
      8,
    );
    this.beaconIds = new Int32Array(this.sizes.beacons).fill(-1);

    this.pools = [
      this.pAdd,
      this.pAlpha,
      this.tracers,
      this.decals,
      this.slashes,
      this.acid,
      this.vortices,
      this.beams,
      this.beaconBeams,
      this.beaconRings,
      this.beaconIcons,
    ];
    for (const p of this.pools) this.group.add(p.mesh);
    this.group.remove(this.slashes.mesh);
    this.viewGroup.add(this.slashes.mesh);

    scene.add(this.group);
    camera.add(this.viewGroup);
  }

  // -------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------

  /** Advance the VFX clock and upload attributes changed by spawn calls since the last frame. */
  update(dt: number): void {
    if (dt > 0) this.time += Math.min(dt, 0.1);
    for (let i = 0; i < this.timeUniforms.length; i++) {
      const u = this.timeUniforms[i];
      if (u) u.value = this.time;
    }
    for (let i = 0; i < this.pools.length; i++) {
      const p = this.pools[i];
      if (!p) continue;
      p.flush();
      p.refreshVisibility(this.time);
    }
  }

  get clock(): number {
    return this.time;
  }

  /** Changes emission density only; capacities are fixed at construction. */
  setQuality(quality: VfxQuality): void {
    this.quality = quality;
  }

  getStats(): VfxStats {
    const now = this.time;
    let draws = 0;
    for (const p of this.pools) if (p.mesh.visible) draws++;
    return {
      visibleDrawCalls: draws,
      active: {
        tracers: this.tracers.countAlive(now),
        particlesAdd: this.pAdd.countAlive(now),
        particlesAlpha: this.pAlpha.countAlive(now),
        decals: this.decalCount,
        slashes: this.slashes.countAlive(now),
        acidPuddles: this.acid.countAlive(now),
        vortices: this.vortices.countAlive(now),
        beams: this.beams.countAlive(now),
        beacons: this.beaconBeams.countAlive(now),
      },
    };
  }

  // -------------------------------------------------------------------------
  // Particle emitter
  // -------------------------------------------------------------------------

  private emit(
    kind: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size0: number,
    size1: number,
    gravity: number,
    drag: number,
    color: number,
    intensity = 1,
  ): void {
    const pool = kind === K_DUST ? this.pAlpha : this.pAdd;
    const i = pool.acquire(this.time, life);
    const pos = pool.attr("aPos");
    const vel = pool.attr("aVel");
    const lf = pool.attr("aLife");
    const st = pool.attr("aStyle");
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
    vel[i * 3] = vx;
    vel[i * 3 + 1] = vy;
    vel[i * 3 + 2] = vz;
    lf[i * 4] = this.time;
    lf[i * 4 + 1] = life;
    lf[i * 4 + 2] = kind;
    lf[i * 4 + 3] = this.rng.next();
    st[i * 4] = size0;
    st[i * 4 + 1] = size1;
    st[i * 4 + 2] = gravity;
    st[i * 4 + 3] = drag;
    setColorAttr(pool.attr("aColor"), i, color, intensity);
    pool.touch();
  }

  /** Random direction in the hemisphere around (nx,ny,nz). Result in _v3. */
  private hemiDir(nx: number, ny: number, nz: number, spread: number): void {
    const r = this.rng;
    _v3.set(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1));
    if (_v3.lengthSq() < 1e-6) _v3.set(0, 1, 0);
    _v3.normalize();
    _v1.set(nx, ny, nz);
    if (_v3.dot(_v1) < 0) _v3.negate();
    _v3.lerp(_v1, 1 - spread).normalize();
  }

  private scaled(n: number): number {
    if (n <= 0) return 0;
    return Math.max(1, Math.round(n * EMIT_SCALE[this.quality]));
  }

  // -------------------------------------------------------------------------
  // Tracers
  // -------------------------------------------------------------------------

  /** Bright elongated streak from muzzle to hit point (~75 ms, quadratic fade). */
  tracer(from: Vec3Like, to: Vec3Like, color = 0xffd890, width = 0.05): void {
    const life = 0.11;
    const i = this.tracers.acquire(this.time, life);
    const a = this.tracers.attr("aStart");
    const b = this.tracers.attr("aEnd");
    const d = this.tracers.attr("aData");
    a[i * 3] = from.x;
    a[i * 3 + 1] = from.y;
    a[i * 3 + 2] = from.z;
    b[i * 3] = to.x;
    b[i * 3 + 1] = to.y;
    b[i * 3 + 2] = to.z;
    d[i * 4] = this.time;
    d[i * 4 + 1] = life;
    d[i * 4 + 2] = width;
    d[i * 4 + 3] = this.rng.next();
    setColorAttr(this.tracers.attr("aColor"), i, color, 1.2);
    this.tracers.touch();
  }

  // -------------------------------------------------------------------------
  // Impacts
  // -------------------------------------------------------------------------

  /**
   * Surface impact: colour-coded sparks + dust, plus a decal (unless placeDecal = false).
   * normal = unit surface normal pointing out of the surface.
   */
  impact(point: Vec3Like, normal: Vec3Like, material: SurfaceMaterial, placeDecal = true): void {
    const fx = SURFACE_FX[material] ?? SURFACE_FX.concrete;
    _v0.set(normal.x, normal.y, normal.z);
    if (_v0.lengthSq() < 1e-8) _v0.set(0, 1, 0);
    _v0.normalize();
    const nx = _v0.x;
    const ny = _v0.y;
    const nz = _v0.z;
    const px = point.x + nx * 0.02;
    const py = point.y + ny * 0.02;
    const pz = point.z + nz * 0.02;
    const r = this.rng;
    const electric = material === "glass" || material === "server";

    const sparks = this.scaled(fx.sparkCount);
    for (let k = 0; k < sparks; k++) {
      this.hemiDir(nx, ny, nz, 0.75);
      const sp = r.range(3.0, 7.0);
      this.emit(
        electric && k % 3 === 0 ? K_STREAK : K_SPARK,
        px, py, pz,
        _v3.x * sp, _v3.y * sp, _v3.z * sp,
        electric ? r.range(0.12, 0.28) : r.range(0.18, 0.42),
        electric ? 0.09 : 0.07,
        0.025,
        electric ? 3.0 : 9.0,
        2.2,
        fx.spark,
        1.6,
      );
    }
    const dust = this.scaled(fx.dustCount);
    for (let k = 0; k < dust; k++) {
      this.hemiDir(nx, ny, nz, 0.9);
      const sp = r.range(0.4, 1.3);
      this.emit(
        K_DUST,
        px + _v3.x * 0.03, py + _v3.y * 0.03, pz + _v3.z * 0.03,
        _v3.x * sp, _v3.y * sp + 0.25, _v3.z * sp,
        r.range(0.45, 0.85),
        0.14,
        r.range(0.45, 0.7),
        -0.15,
        2.8,
        fx.dust,
        1,
      );
    }
    if (placeDecal && fx.decal) this.decal(point, normal, fx.decal, fx.decalTint);
  }

  // -------------------------------------------------------------------------
  // Decals (strict FIFO)
  // -------------------------------------------------------------------------

  decal(point: Vec3Like, normal: Vec3Like, kind: DecalKind = "bullethole", tint?: number, size?: number): void {
    while (this.decalCount >= this.maxDecals) {
      const oldest = this.decalRing[this.decalHead] ?? 0;
      this.hideDecal(oldest);
      this.decalRingPos[oldest] = -1;
      this.decalHead = (this.decalHead + 1) % this.maxDecals;
      this.decalCount--;
    }
    let slot = -1;
    for (let k = 0; k < this.sizes.decals; k++) {
      if ((this.decalRingPos[k] ?? -1) < 0) {
        slot = k;
        break;
      }
    }
    if (slot < 0) return;
    const ringIdx = (this.decalHead + this.decalCount) % this.maxDecals;
    this.decalRing[ringIdx] = slot;
    this.decalRingPos[slot] = ringIdx;
    this.decalCount++;
    this.decals.death[slot] = this.time + DECAL_LIFE;
    if (this.time + DECAL_LIFE > this.decals.aliveUntil) this.decals.aliveUntil = this.time + DECAL_LIFE;
    this.decals.mesh.visible = true;

    _v0.set(normal.x, normal.y, normal.z);
    if (_v0.lengthSq() < 1e-8) _v0.set(0, 1, 0);
    _v0.normalize();
    const o = this.decals.attr("aOrigin");
    const n = this.decals.attr("aNormal");
    const d = this.decals.attr("aData");
    o[slot * 3] = point.x;
    o[slot * 3 + 1] = point.y;
    o[slot * 3 + 2] = point.z;
    n[slot * 3] = _v0.x;
    n[slot * 3 + 1] = _v0.y;
    n[slot * 3 + 2] = _v0.z;
    const base = size ?? (kind === "ichor" ? 0.5 : kind === "scorch" ? 0.26 : 0.18);
    d[slot * 4] = this.time;
    d[slot * 4 + 1] = base * this.rng.range(0.85, 1.2);
    d[slot * 4 + 2] = DECAL_KIND_ID[kind];
    d[slot * 4 + 3] = this.rng.range(0, Math.PI * 2);
    const defaultTint = kind === "ichor" ? 0x4a0818 : kind === "scorch" ? 0x141414 : 0x3a3632;
    setColorAttr(this.decals.attr("aTint"), slot, tint ?? defaultTint);
    this.decals.touch();
  }

  private hideDecal(slot: number): void {
    this.decals.attr("aData")[slot * 4] = 1.0e9;
    this.decals.death[slot] = -1;
    this.decals.touch();
  }

  clearDecals(): void {
    for (let i = 0; i < this.sizes.decals; i++) {
      this.hideDecal(i);
      this.decalRingPos[i] = -1;
    }
    this.decalCount = 0;
    this.decalHead = 0;
  }

  // -------------------------------------------------------------------------
  // Necrotic hits
  // -------------------------------------------------------------------------

  /** Enemy hit burst. dir = incoming shot direction. Headshots add a gold-white crit burst. */
  necroticHit(point: Vec3Like, dir?: Vec3Like, headshot = false): void {
    const r = this.rng;
    let dx = 0;
    let dy = 0;
    let dz = 1;
    if (dir) {
      _v2.set(dir.x, dir.y, dir.z);
      if (_v2.lengthSq() > 1e-8) {
        _v2.normalize();
        dx = _v2.x;
        dy = _v2.y;
        dz = _v2.z;
      }
    }
    const palette = [0x7a0a1e, 0x5a1a7a, 0x6adf2a, 0x3a0410];
    const drops = this.scaled(headshot ? 12 : 8);
    for (let k = 0; k < drops; k++) {
      this.hemiDir(dx, dy, dz, 0.8);
      const sp = r.range(1.5, 4.0) * (headshot ? 1.3 : 1);
      this.emit(
        K_DROP,
        point.x, point.y, point.z,
        _v3.x * sp, _v3.y * sp + 0.8, _v3.z * sp,
        r.range(0.35, 0.65),
        r.range(0.05, 0.09),
        0.03,
        9.5,
        1.2,
        palette[k % palette.length] ?? 0x7a0a1e,
        1.3,
      );
    }
    const shards = this.scaled(headshot ? 7 : 3);
    for (let k = 0; k < shards; k++) {
      this.hemiDir(dx, dy, dz, 1.0);
      const sp = r.range(2.0, 4.5);
      this.emit(
        K_SHARD,
        point.x, point.y, point.z,
        _v3.x * sp, _v3.y * sp + 1.2, _v3.z * sp,
        r.range(0.4, 0.7),
        0.06,
        0.035,
        11,
        0.8,
        0xd8ccb0,
        1.1,
      );
    }
    if (headshot) {
      const crit = this.scaled(8);
      for (let k = 0; k < crit; k++) {
        this.hemiDir(-dx, -dy, -dz, 1.0);
        const sp = r.range(3.0, 6.5);
        this.emit(
          K_STREAK,
          point.x, point.y, point.z,
          _v3.x * sp, _v3.y * sp, _v3.z * sp,
          r.range(0.14, 0.26),
          0.09,
          0.02,
          2.0,
          3.0,
          k % 2 === 0 ? 0xfff1b0 : 0xffd24a,
          2.2,
        );
      }
      this.emit(K_SPARK, point.x, point.y, point.z, 0, 0.01, 0, 0.1, 0.45, 0.7, 0, 1, 0xfff4cc, 2.5);
    } else {
      this.emit(K_DUST, point.x, point.y, point.z, dx * 0.4, 0.3, dz * 0.4, 0.4, 0.15, 0.4, -0.1, 2, 0x3a0a1a, 1);
    }
  }

  // -------------------------------------------------------------------------
  // Knife slash
  // -------------------------------------------------------------------------

  /** Sweeping curved arc flash across the view (camera space). Alternate direction each swing. */
  knifeSlash(direction: 1 | -1 = 1, color = 0xdfefff): void {
    const life = 0.22;
    const i = this.slashes.acquire(this.time, life);
    const d = this.slashes.attr("aData");
    d[i * 4] = this.time;
    d[i * 4 + 1] = life;
    d[i * 4 + 2] = direction;
    d[i * 4 + 3] = this.rng.next();
    setColorAttr(this.slashes.attr("aColor"), i, color, 1.3);
    this.slashes.touch();
  }

  // -------------------------------------------------------------------------
  // Elemental anomalies
  // -------------------------------------------------------------------------

  /** Toxic Spitter acid puddle on the floor. */
  acidPuddle(x: number, z: number, radius = 1.2, duration = 8, floorY = 0.02): number {
    return this.spawnPlaced(this.acid, x, floorY, z, radius, duration);
  }

  /** Cryomancer frost shatter: crystal shard burst + cold mist. */
  frostShatter(point: Vec3Like, radius = 1.0): void {
    const r = this.rng;
    const shards = this.scaled(16);
    for (let k = 0; k < shards; k++) {
      const a = r.range(0, Math.PI * 2);
      const up = r.range(0.2, 1.0);
      const sp = r.range(2.0, 5.0) * radius;
      this.emit(
        K_SHARD,
        point.x, point.y, point.z,
        Math.cos(a) * sp, up * sp, Math.sin(a) * sp,
        r.range(0.45, 0.8),
        r.range(0.08, 0.14),
        0.04,
        9,
        1.0,
        k % 3 === 0 ? 0xe8fbff : 0x7fd8ff,
        1.5,
      );
    }
    const mist = this.scaled(6);
    for (let k = 0; k < mist; k++) {
      this.emit(
        K_DUST,
        point.x + r.range(-0.3, 0.3), point.y + r.range(0, 0.4), point.z + r.range(-0.3, 0.3),
        r.range(-0.5, 0.5), r.range(0.2, 0.6), r.range(-0.5, 0.5),
        r.range(0.6, 1.0),
        0.25 * radius,
        0.8 * radius,
        -0.1,
        2,
        0xbfeeff,
        1,
      );
    }
  }

  /** Graviton swirling vortex ring on the floor plane at point. */
  gravitonVortex(point: Vec3Like, radius = 1.6, duration = 3): number {
    return this.spawnPlaced(this.vortices, point.x, point.y + 0.03, point.z, radius, duration);
  }

  /** Null Lance violet plasma beam from -> to. */
  nullLance(from: Vec3Like, to: Vec3Like, radius = 0.12, duration = 0.35): number {
    const i = this.beams.acquire(this.time, duration);
    _v0.set(from.x, from.y, from.z);
    _v1.set(to.x, to.y, to.z);
    _v2.subVectors(_v1, _v0);
    const len = Math.max(_v2.length(), 0.001);
    _v2.divideScalar(len);
    _q.setFromUnitVectors(_up, _v2);
    _v3.addVectors(_v0, _v1).multiplyScalar(0.5);
    _s.set(radius, len, radius);
    this.beams.setMatrix(i, _m.compose(_v3, _q, _s));
    const d = this.beams.attr("aData");
    d[i * 4] = this.time;
    d[i * 4 + 1] = duration;
    d[i * 4 + 2] = 0;
    d[i * 4 + 3] = this.rng.next();
    this.beams.touch();
    return i;
  }

  private spawnPlaced(pool: InstancedPool, x: number, y: number, z: number, radius: number, duration: number): number {
    const i = pool.acquire(this.time, duration);
    _v3.set(x, y, z);
    _q.identity();
    _s.set(1, 1, 1);
    pool.setMatrix(i, _m.compose(_v3, _q, _s));
    const d = pool.attr("aData");
    d[i * 4] = this.time;
    d[i * 4 + 1] = duration;
    d[i * 4 + 2] = radius;
    d[i * 4 + 3] = this.rng.next();
    pool.touch();
    return i;
  }

  // -------------------------------------------------------------------------
  // Power-up beacons
  // -------------------------------------------------------------------------

  /**
   * Beacon column: vertical additive beam + rotating dashed ring + billboarded icon.
   * Returns a handle for removeBeacon(). Recycles the beacon closest to expiry when full.
   */
  spawnBeacon(kind: PowerUpKind, x: number, y: number, z: number, duration = 30, height = 6): number {
    let slot = -1;
    for (let i = 0; i < this.sizes.beacons; i++) {
      if ((this.beaconBeams.death[i] ?? -1) <= this.time) {
        slot = i;
        break;
      }
    }
    if (slot < 0) {
      let bestD = Infinity;
      slot = 0;
      for (let i = 0; i < this.sizes.beacons; i++) {
        const d = this.beaconBeams.death[i] ?? -1;
        if (d < bestD) {
          bestD = d;
          slot = i;
        }
      }
    }
    const style = POWERUP_STYLE[kind] ?? POWERUP_STYLE.generic;
    _v3.set(x, y, z);
    _q.identity();
    _s.set(1, 1, 1);
    _m.compose(_v3, _q, _s);
    const end = this.time + duration;
    const parts: Array<[InstancedPool, number, number]> = [
      [this.beaconBeams, height, 0],
      [this.beaconRings, 0.55, this.rng.next()],
      [this.beaconIcons, 0.7, style.icon],
    ];
    for (const [pool, size, extra] of parts) {
      pool.setMatrix(slot, _m);
      const d = pool.attr("aData");
      d[slot * 4] = this.time;
      d[slot * 4 + 1] = duration;
      d[slot * 4 + 2] = size;
      d[slot * 4 + 3] = extra;
      setColorAttr(pool.attr("aColor"), slot, style.color, 1.2);
      pool.death[slot] = end;
      if (end > pool.aliveUntil) pool.aliveUntil = end;
      pool.mesh.visible = true;
      pool.touch();
    }
    const id = this.beaconNext++;
    this.beaconIds[slot] = id;
    return id;
  }

  /** Removes a beacon by handle (pickup collected). Safe to call twice. */
  removeBeacon(id: number): void {
    for (let i = 0; i < this.sizes.beacons; i++) {
      if (this.beaconIds[i] === id) {
        for (const pool of [this.beaconBeams, this.beaconRings, this.beaconIcons]) {
          pool.attr("aData")[i * 4 + 1] = 0;
          pool.death[i] = -1;
          pool.touch();
        }
        this.beaconIds[i] = -1;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Housekeeping
  // -------------------------------------------------------------------------

  /** Expire and hide everything (round restart). Frees nothing. */
  clear(): void {
    for (const p of this.pools) {
      p.death.fill(-1);
      p.aliveUntil = -1;
      p.mesh.visible = false;
    }
    for (const pool of [this.pAdd, this.pAlpha]) {
      const lf = pool.attr("aLife");
      for (let i = 0; i < pool.capacity; i++) lf[i * 4 + 1] = 0;
      pool.touch();
    }
    this.clearDecals();
    this.beaconIds.fill(-1);
  }

  /**
   * Compile all VFX shader programs up front, including pools that start hidden, so the first
   * shot doesn't hitch on iOS Safari. Call once after construction, before gameplay.
   */
  warmup(renderer: THREE.WebGLRenderer): void {
    const prev: boolean[] = [];
    for (const p of this.pools) {
      prev.push(p.mesh.visible);
      p.mesh.visible = true;
      p.flush();
    }
    renderer.compile(this.scene, this.camera);
    for (let i = 0; i < this.pools.length; i++) {
      const p = this.pools[i];
      if (p) p.mesh.visible = prev[i] ?? false;
    }
  }

  dispose(): void {
    for (const p of this.pools) p.dispose();
    this.group.removeFromParent();
    this.viewGroup.removeFromParent();
  }
}
