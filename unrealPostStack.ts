// @ts-nocheck
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export type QualityTier = "mobile" | "balanced" | "ultra";

export type EnvironmentMood =
  | "bunker"
  | "asylum"
  | "snow"
  | "swamp"
  | "theater"
  | "prison"
  | "studio";

export interface QualityPreset {
  tier: QualityTier;
  targetFps: 120 | 60 | 30;
  maxPixelRatio: number;
  shadowMapSize: 512 | 1024 | 2048;
  bloomEnabled: boolean;
  bloomThreshold: number;
  bloomStrength: number;
  bloomRadius: number;
  creviceAoEnabled: boolean;
  creviceAoSamples: 6 | 12;
  creviceAoIntensity: number;
  creviceAoRadius: number;
  filmicExposure: number;
  vignetteStrength: number;
  grainIntensity: number;
  chromaticAberration: number;
  splitToneShadow: [number, number, number];
  splitToneHighlight: [number, number, number];
  splitToneStrength: number;
}

export const QUALITY_PRESETS: Record<QualityTier, QualityPreset> = {
  mobile: {
    tier: "mobile",
    targetFps: 120,
    maxPixelRatio: 1.5,
    shadowMapSize: 512,
    bloomEnabled: true,
    bloomThreshold: 0.84,
    bloomStrength: 0.30,
    bloomRadius: 0.36,
    creviceAoEnabled: false,
    creviceAoSamples: 6,
    creviceAoIntensity: 0.0,
    creviceAoRadius: 0.012,
    filmicExposure: 1.12,
    vignetteStrength: 0.32,
    grainIntensity: 0.008,
    chromaticAberration: 0.0,
    splitToneShadow: [0.06, 0.16, 0.21],
    splitToneHighlight: [1.0, 0.88, 0.72],
    splitToneStrength: 0.22,
  },
  balanced: {
    tier: "balanced",
    targetFps: 60,
    maxPixelRatio: 2.0,
    shadowMapSize: 1024,
    bloomEnabled: true,
    bloomThreshold: 0.80,
    bloomStrength: 0.38,
    bloomRadius: 0.44,
    creviceAoEnabled: true,
    creviceAoSamples: 6,
    creviceAoIntensity: 0.48,
    creviceAoRadius: 0.016,
    filmicExposure: 1.14,
    vignetteStrength: 0.38,
    grainIntensity: 0.011,
    chromaticAberration: 0.0008,
    splitToneShadow: [0.05, 0.16, 0.22],
    splitToneHighlight: [1.0, 0.87, 0.70],
    splitToneStrength: 0.26,
  },
  ultra: {
    tier: "ultra",
    targetFps: 30,
    maxPixelRatio: 2.0,
    shadowMapSize: 2048,
    bloomEnabled: true,
    bloomThreshold: 0.76,
    bloomStrength: 0.44,
    bloomRadius: 0.50,
    creviceAoEnabled: true,
    creviceAoSamples: 12,
    creviceAoIntensity: 0.58,
    creviceAoRadius: 0.018,
    filmicExposure: 1.16,
    vignetteStrength: 0.42,
    grainIntensity: 0.013,
    chromaticAberration: 0.0012,
    splitToneShadow: [0.05, 0.15, 0.22],
    splitToneHighlight: [1.0, 0.86, 0.68],
    splitToneStrength: 0.28,
  },
};

// ============================================================================
// Renderer Configuration (Safe PCFShadowMap — NEVER PCFShadowMap!)
// ============================================================================

export function configureUnrealRenderer(
  renderer: THREE.WebGLRenderer,
  tier: QualityTier = "balanced",
  useComposer = true,
): QualityPreset {
  const preset = QUALITY_PRESETS[tier];
  renderer.shadowMap.enabled = true;
  // Strictly PCFShadowMap in Three.js 0.188.0 (never deprecated/broken PCFShadowMap)
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // When using EffectComposer + UnrealFilmicPass, disable renderer toneMapping to prevent double-tonemapping
  renderer.toneMapping = useComposer ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = preset.filmicExposure;
  if (typeof window !== "undefined") {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio));
  }
  return preset;
}

/** Configures a directional or spot light's shadow map cleanly for the active tier. */
export function configureUnrealShadowLight(
  light: THREE.DirectionalLight | THREE.SpotLight,
  tier: QualityTier = "balanced",
): void {
  const preset = QUALITY_PRESETS[tier];
  light.castShadow = true;
  light.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
  light.shadow.bias = -0.0005;
  light.shadow.normalBias = 0.025;
  if (light instanceof THREE.DirectionalLight) {
    light.shadow.camera.near = 0.5;
    light.shadow.camera.far = 60;
  }
}

// ============================================================================
// Procedural PMREM HDRI Reflection Environment Builder (Zero External .hdr)
// ============================================================================

interface MoodPalette {
  roomColor: number;
  overheadColor: number;
  overheadIntensity: number;
  keyColor: number;
  keyIntensity: number;
  fillColor: number;
  fillIntensity: number;
  rimColor: number;
  rimIntensity: number;
  floorColor: number;
}

const MOOD_PALETTES: Record<EnvironmentMood, MoodPalette> = {
  bunker: {
    roomColor: 0x0b1014,
    overheadColor: 0xb7e4f8,
    overheadIntensity: 6.5,
    keyColor: 0xffa657,
    keyIntensity: 4.2,
    fillColor: 0x26596b,
    fillIntensity: 2.8,
    rimColor: 0xff3b2f,
    rimIntensity: 2.4,
    floorColor: 0x050708,
  },
  asylum: {
    roomColor: 0x0d1514,
    overheadColor: 0xc2f0dc,
    overheadIntensity: 5.5,
    keyColor: 0x7fb4a8,
    keyIntensity: 3.4,
    fillColor: 0x3b4958,
    fillIntensity: 2.5,
    rimColor: 0xffc37d,
    rimIntensity: 2.2,
    floorColor: 0x060a09,
  },
  snow: {
    roomColor: 0x131e2c,
    overheadColor: 0xd8ecff,
    overheadIntensity: 7.5,
    keyColor: 0x9bc5f2,
    keyIntensity: 4.6,
    fillColor: 0x456080,
    fillIntensity: 3.2,
    rimColor: 0xff9d4d,
    rimIntensity: 2.5,
    floorColor: 0x1a222c,
  },
  swamp: {
    roomColor: 0x0b130e,
    overheadColor: 0xa4d9a8,
    overheadIntensity: 5.0,
    keyColor: 0x628c68,
    keyIntensity: 3.2,
    fillColor: 0x204739,
    fillIntensity: 2.8,
    rimColor: 0xd6b05c,
    rimIntensity: 2.6,
    floorColor: 0x060b07,
  },
  theater: {
    roomColor: 0x140a0c,
    overheadColor: 0xffd599,
    overheadIntensity: 6.0,
    keyColor: 0xff9947,
    keyIntensity: 4.8,
    fillColor: 0x521d2b,
    fillIntensity: 2.6,
    rimColor: 0x7aa4d6,
    rimIntensity: 2.0,
    floorColor: 0x0a0506,
  },
  prison: {
    roomColor: 0x0c1116,
    overheadColor: 0xaec8dc,
    overheadIntensity: 5.8,
    keyColor: 0x7799b5,
    keyIntensity: 3.6,
    fillColor: 0x2a3b45,
    fillIntensity: 2.6,
    rimColor: 0xe6984b,
    rimIntensity: 2.3,
    floorColor: 0x05080a,
  },
  studio: {
    roomColor: 0x181a1e,
    overheadColor: 0xffffff,
    overheadIntensity: 6.0,
    keyColor: 0xffe4c4,
    keyIntensity: 4.0,
    fillColor: 0x9ec5e8,
    fillIntensity: 3.0,
    rimColor: 0xffffff,
    rimIntensity: 2.5,
    floorColor: 0x0a0b0d,
  },
};

export interface BuiltEnvironment {
  texture: THREE.Texture;
  dispose(): void;
}

/**
 * Generates a prefiltered PMREM HDRI reflection map using PMREMGenerator.
 * Uses Three's RoomEnvironment for "studio" or a custom moody HDR light-panel box
 * for each Quantum Umbra biome so wet floors, blood, rusted steel, and glass shine.
 */
export function buildUnrealEnvironment(
  renderer: THREE.WebGLRenderer,
  mood: EnvironmentMood = "bunker",
): BuiltEnvironment {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  let envRT: THREE.WebGLRenderTarget;

  if (mood === "studio") {
    const room = new RoomEnvironment();
    envRT = pmrem.fromScene(room, 0.04);
    room.dispose();
  } else {
    const pal = MOOD_PALETTES[mood];
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(pal.roomColor);

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];

    const addPanel = (
      w: number,
      h: number,
      color: number,
      intensity: number,
      pos: [number, number, number],
      lookAt: [number, number, number] = [0, 0, 0],
    ) => {
      const geo = new THREE.PlaneGeometry(w, h);
      const col = new THREE.Color(color).multiplyScalar(intensity);
      const mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.lookAt(lookAt[0], lookAt[1], lookAt[2]);
      envScene.add(mesh);
      geometries.push(geo);
      materials.push(mat);
    };

    // High-contrast HDR fluorescent/skylight strips overhead -> sharp specular glints on wet floors & steel
    addPanel(14, 1.4, pal.overheadColor, pal.overheadIntensity, [0, 8, -4], [0, 0, -4]);
    addPanel(14, 1.4, pal.overheadColor, pal.overheadIntensity * 0.85, [0, 8, 4], [0, 0, 4]);
    // Key warm / sodium panel
    addPanel(7, 4.5, pal.keyColor, pal.keyIntensity, [10, 4.5, 4]);
    // Cool bounce fill panel
    addPanel(9, 5.5, pal.fillColor, pal.fillIntensity, [-10, 3.5, -2]);
    // Accent rim strip (emergency beacon / fire / moonlight reflection)
    addPanel(4.5, 3.5, pal.rimColor, pal.rimIntensity, [0, 3.0, -11]);
    // Ground absorption plane so bottom reflections stay grounded & moody
    addPanel(26, 26, pal.floorColor, 1.0, [0, -6, 0], [0, 0, 0]);

    envRT = pmrem.fromScene(envScene, 0.035);

    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  }

  pmrem.dispose();

  return {
    texture: envRT.texture,
    dispose() {
      envRT.dispose();
    },
  };
}

// ============================================================================
// Toggleable Crevice Depth / SSAO-Lite Pass (Zero Extra Geometry Draw Calls)
// ============================================================================

const CreviceAoShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uCameraNear: { value: 0.1 },
    uCameraFar: { value: 120.0 },
    uIntensity: { value: 0.62 },
    uRadius: { value: 0.016 },
    uSamples: { value: 6 },
    uHasDepth: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform vec2 uResolution;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform float uIntensity;
    uniform float uRadius;
    uniform int uSamples;
    uniform float uHasDepth;
    varying vec2 vUv;

    float linearizeDepth(float d) {
      float z = d * 2.0 - 1.0;
      return (2.0 * uCameraNear * uCameraFar) / max(0.0001, (uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear)));
    }

    void main() {
      vec4 baseColor = texture2D(tDiffuse, vUv);
      if (uHasDepth < 0.5 || uIntensity <= 0.001) {
        gl_FragColor = baseColor;
        return;
      }

      float rawDepth = texture2D(tDepth, vUv).x;
      if (rawDepth >= 0.9999) {
        gl_FragColor = baseColor;
        return;
      }

      float centerZ = linearizeDepth(rawDepth);
      vec2 aspect = vec2(uResolution.y / max(1.0, uResolution.x), 1.0);
      // Scale sample radius inversely with distance so crevices stay physically sized
      float r = clamp(uRadius * (4.5 / max(1.2, centerZ)), 0.003, 0.032);

      // Golden-angle compact spiral kernel (up to 12 taps)
      float occ = 0.0;
      float weightSum = 0.0;
      float angleStep = 2.39996323;
      vec2 cell = mod(floor(gl_FragCoord.xy), 4.0);
      float bayer = (cell.x * 4.0 + cell.y) / 16.0;
      float startAngle = bayer * 6.2831853;

      for (int i = 0; i < 12; i++) {
        if (i >= uSamples) break;
        float fi = (float(i) + 0.5) / float(uSamples);
        float rad = r * sqrt(fi);
        float ang = startAngle + float(i) * angleStep;
        vec2 offset = vec2(cos(ang), sin(ang)) * rad * aspect;
        float sampleRaw = texture2D(tDepth, clamp(vUv + offset, vec2(0.001), vec2(0.999))).x;
        float sampleZ = linearizeDepth(sampleRaw);
        float dz = centerZ - sampleZ;
        // Count occluders slightly closer than center, reject huge silhouettes to avoid halos
        float rangeCheck = smoothstep(0.0, 1.0, 0.55 / max(0.001, abs(dz)));
        float hit = smoothstep(0.015, 0.18, dz) * rangeCheck;
        occ += hit;
        weightSum += 1.0;
      }

      float ao = 1.0 - clamp((occ / max(1.0, weightSum)) * uIntensity * 1.45, 0.0, 0.68);
      gl_FragColor = vec4(baseColor.rgb * ao, baseColor.a);
    }
  `,
};

class CreviceAoPass extends Pass {
  private material: THREE.ShaderMaterial;
  private fsQuad: FullScreenQuad;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  public hasDepthSupport: boolean;

  constructor(
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    width: number,
    height: number,
    preset: QualityPreset,
    hasDepthSupport: boolean,
  ) {
    super();
    this.camera = camera;
    this.hasDepthSupport = hasDepthSupport;
    this.needsSwap = true;
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(CreviceAoShader.uniforms),
      vertexShader: CreviceAoShader.vertexShader,
      fragmentShader: CreviceAoShader.fragmentShader,
    });
    this.material.uniforms.uResolution.value.set(width, height);
    this.applyPreset(preset);
    this.fsQuad = new FullScreenQuad(this.material);
  }

  public applyPreset(preset: QualityPreset): void {
    this.enabled = preset.creviceAoEnabled && this.hasDepthSupport;
    this.material.uniforms.uIntensity.value = preset.creviceAoIntensity;
    this.material.uniforms.uRadius.value = preset.creviceAoRadius;
    this.material.uniforms.uSamples.value = preset.creviceAoSamples;
  }

  public override setSize(width: number, height: number): void {
    this.material.uniforms.uResolution.value.set(width, height);
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const depthTex = readBuffer.depthTexture ?? null;
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    this.material.uniforms.tDepth.value = depthTex;
    this.material.uniforms.uHasDepth.value = depthTex && this.hasDepthSupport ? 1.0 : 0.0;
    this.material.uniforms.uCameraNear.value = this.camera.near;
    this.material.uniforms.uCameraFar.value = this.camera.far;

    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
    }
    this.fsQuad.render(renderer);
  }

  public override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

// ============================================================================
// Unreal-Grade Filmic Color Grading ShaderPass (ACES + Split-Tone + Vignette + Grain + CA)
// ============================================================================

export const UnrealFilmicGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uExposure: { value: 1.14 },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.05 },
    uShadowTint: { value: new THREE.Vector3(0.05, 0.16, 0.22) },
    uHighlightTint: { value: new THREE.Vector3(1.0, 0.87, 0.70) },
    uSplitStrength: { value: 0.26 },
    uVignette: { value: 0.38 },
    uGrain: { value: 0.022 },
    uChromaticAberration: { value: 0.0008 },
    uTime: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uExposure;
    uniform float uContrast;
    uniform float uSaturation;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uSplitStrength;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uChromaticAberration;
    uniform float uTime;
    varying vec2 vUv;

    // Unreal Engine ACES Filmic Tonemapping Curve (Krzysztof Narkowicz fit)
    vec3 acesFilmic(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    vec3 linearToSrgb(vec3 c) {
      vec3 low = c * 12.92;
      vec3 high = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
      return mix(low, high, step(vec3(0.0031308), c));
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float dist2 = dot(centered, centered);

      // Subtle edge-weighted chromatic aberration
      vec3 hdr;
      if (uChromaticAberration > 0.00001) {
        vec2 shift = centered * uChromaticAberration * (1.0 + dist2 * 4.0);
        float r = texture2D(tDiffuse, clamp(vUv + shift, vec2(0.0), vec2(1.0))).r;
        float g = texture2D(tDiffuse, vUv).g;
        float b = texture2D(tDiffuse, clamp(vUv - shift, vec2(0.0), vec2(1.0))).b;
        hdr = vec3(r, g, b);
      } else {
        hdr = texture2D(tDiffuse, vUv).rgb;
      }

      // Exposure + ACES Filmic curve
      vec3 col = acesFilmic(max(hdr, vec3(0.0)) * uExposure);

      // Filmic S-curve contrast & saturation
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);

      // Unreal-style cool-teal shadows / warm-amber highlights split-tone
      float shadowWeight = (1.0 - smoothstep(0.05, 0.48, luma)) * uSplitStrength;
      float highlightWeight = smoothstep(0.45, 0.92, luma) * uSplitStrength * 0.65;
      col = mix(col, col * (vec3(0.85) + uShadowTint * 1.4), shadowWeight);
      col = mix(col, col * uHighlightTint, highlightWeight);

      // Physical lens vignette
      float vig = 1.0 - clamp(dist2 * 2.1 * uVignette, 0.0, 0.65);
      col *= vig;

      // Micro film grain
      if (uGrain > 0.0001) {
        float g = (hash12(gl_FragCoord.xy + fract(uTime * 17.3) * 100.0) - 0.5) * uGrain;
        col = clamp(col + vec3(g), 0.0, 1.0);
      }

      gl_FragColor = vec4(linearToSrgb(col), 1.0);
    }
  `,
};

// ============================================================================
// Complete Post-Processing Stack Factory
// ============================================================================

export interface UnrealPostStackOptions {
  tier?: QualityTier;
  mood?: EnvironmentMood;
  width?: number;
  height?: number;
  /** Attach synthesized PMREM environment automatically to scene.environment (default true). */
  applyEnvironment?: boolean;
  /** Override crevice AO toggle (still respects WebGL2 depth-texture fallback). */
  creviceAo?: boolean;
}

export interface UnrealPostStack {
  composer: EffectComposer;
  tier: QualityTier;
  preset: QualityPreset;
  depthTextureSupported: boolean;
  creviceAoActive: boolean;
  environment: BuiltEnvironment | null;
  setTier(tier: QualityTier): void;
  setMood(mood: EnvironmentMood): void;
  setCreviceAoEnabled(enabled: boolean): void;
  setSize(width: number, height: number): void;
  render(deltaSeconds?: number): void;
  dispose(): void;
}

/**
 * Probes whether the renderer supports WebGL2 DepthTexture safely without throwing.
 */
export function supportsWebGL2DepthTexture(renderer: THREE.WebGLRenderer): boolean {
  try {
    return Boolean(renderer.capabilities && renderer.capabilities.isWebGL2);
  } catch {
    return false;
  }
}

export function createUnrealPostStack(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  options: UnrealPostStackOptions = {},
): UnrealPostStack {
  let currentTier: QualityTier = options.tier ?? "balanced";
  let currentPreset = configureUnrealRenderer(renderer, currentTier, true);

  const size = new THREE.Vector2();
  renderer.getSize(size);
  const width = Math.max(1, Math.floor(options.width ?? (size.x || 1280)));
  const height = Math.max(1, Math.floor(options.height ?? (size.y || 720)));

  const depthSupported = supportsWebGL2DepthTexture(renderer);

  // HDR HalfFloat render target so UnrealBloomPass only blooms emissive/hot highlights > threshold
  const rtOptions: THREE.RenderTargetOptions = {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    stencilBuffer: false,
  };
  const renderTarget = new THREE.WebGLRenderTarget(width, height, rtOptions);
  if (depthSupported) {
    const depthTex = new THREE.DepthTexture(width, height);
    depthTex.type = THREE.UnsignedIntType;
    renderTarget.depthTexture = depthTex;
  }

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setSize(width, height);
  composer.setPixelRatio(renderer.getPixelRatio());

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const creviceAoPass = new CreviceAoPass(camera, width, height, currentPreset, depthSupported);
  if (options.creviceAo !== undefined) {
    creviceAoPass.enabled = options.creviceAo && depthSupported;
  }
  composer.addPass(creviceAoPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    currentPreset.bloomStrength,
    currentPreset.bloomRadius,
    currentPreset.bloomThreshold,
  );
  bloomPass.enabled = currentPreset.bloomEnabled;
  composer.addPass(bloomPass);

  const filmicPass = new ShaderPass(UnrealFilmicGradeShader);
  composer.addPass(filmicPass);

  function syncFilmicUniforms(preset: QualityPreset): void {
    filmicPass.uniforms.uExposure.value = preset.filmicExposure;
    filmicPass.uniforms.uVignette.value = preset.vignetteStrength;
    filmicPass.uniforms.uGrain.value = preset.grainIntensity;
    filmicPass.uniforms.uChromaticAberration.value = preset.chromaticAberration;
    filmicPass.uniforms.uShadowTint.value.set(
      preset.splitToneShadow[0],
      preset.splitToneShadow[1],
      preset.splitToneShadow[2],
    );
    filmicPass.uniforms.uHighlightTint.value.set(
      preset.splitToneHighlight[0],
      preset.splitToneHighlight[1],
      preset.splitToneHighlight[2],
    );
    filmicPass.uniforms.uSplitStrength.value = preset.splitToneStrength;
  }
  syncFilmicUniforms(currentPreset);

  let builtEnv: BuiltEnvironment | null = null;
  if (options.applyEnvironment !== false) {
    builtEnv = buildUnrealEnvironment(renderer, options.mood ?? "bunker");
    scene.environment = builtEnv.texture;
  }

  let elapsed = 0;

  const stack: UnrealPostStack = {
    composer,
    get tier() {
      return currentTier;
    },
    get preset() {
      return currentPreset;
    },
    depthTextureSupported: depthSupported,
    get creviceAoActive() {
      return creviceAoPass.enabled && depthSupported;
    },
    get environment() {
      return builtEnv;
    },

    setTier(tier: QualityTier) {
      currentTier = tier;
      currentPreset = configureUnrealRenderer(renderer, tier, true);
      composer.setPixelRatio(renderer.getPixelRatio());
      creviceAoPass.applyPreset(currentPreset);
      bloomPass.enabled = currentPreset.bloomEnabled;
      bloomPass.strength = currentPreset.bloomStrength;
      bloomPass.radius = currentPreset.bloomRadius;
      bloomPass.threshold = currentPreset.bloomThreshold;
      syncFilmicUniforms(currentPreset);
    },

    setMood(mood: EnvironmentMood) {
      if (builtEnv) builtEnv.dispose();
      builtEnv = buildUnrealEnvironment(renderer, mood);
      scene.environment = builtEnv.texture;
    },

    setCreviceAoEnabled(enabled: boolean) {
      creviceAoPass.enabled = enabled && depthSupported;
    },

    setSize(w: number, h: number) {
      const cw = Math.max(1, Math.floor(w));
      const ch = Math.max(1, Math.floor(h));
      composer.setSize(cw, ch);
      creviceAoPass.setSize(cw, ch);
      bloomPass.setSize(cw, ch);
    },

    render(deltaSeconds = 1 / 60) {
      elapsed += deltaSeconds;
      filmicPass.uniforms.uTime.value = elapsed;
      composer.render(deltaSeconds);
    },

    dispose() {
      composer.dispose();
      renderTarget.dispose();
      creviceAoPass.dispose();
      bloomPass.dispose();
      filmicPass.dispose();
      if (builtEnv) {
        if (scene.environment === builtEnv.texture) scene.environment = null;
        builtEnv.dispose();
        builtEnv = null;
      }
    },
  };

  return stack;
}
