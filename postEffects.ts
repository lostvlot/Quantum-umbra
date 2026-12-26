// @ts-nocheck
/**
 * postEffects.ts — Lightweight, mobile-safe post-processing for Project Quantum Umbra.
 *
 * Verified against three 0.188.0 (the version in the game's package.json):
 *   three/addons/postprocessing/EffectComposer.js
 *   three/addons/postprocessing/RenderPass.js
 *   three/addons/postprocessing/UnrealBloomPass.js
 *   three/addons/postprocessing/ShaderPass.js
 *   three/addons/postprocessing/OutputPass.js
 * (three also aliases these as "three/addons/postprocessing/...".)
 *
 * Tiers
 *   high   : RenderPass -> UnrealBloomPass (half-res) -> Composite -> OutputPass (ACES + sRGB)
 *   mobile : RenderPass -> Composite -> OutputPass. The composite folds a cheap
 *            "emissive glow" (bright-pixel bleed from 4 taps) in place of bloom.
 *   low    : no composer. renderer.toneMapping = ACESFilmicToneMapping; direct render.
 *            Vignette / low-HP tint can be done by the CSS overlay (see README).
 *
 * The pass list is built once per tier and only rebuilt on explicit quality changes,
 * never per frame, so shaders do not recompile during play.
 */
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export type PostQuality = "low" | "mobile" | "balanced" | "high";

export interface PostState {
  /** 0..1 aim-down-sights blend (use the camera FOV blend or player.ads ? 1 : 0). */
  ads: number;
  health: number;
  maxHealth: number;
  /** GameSnapshot.player.hurtT — drives the red damage flash + chromatic aberration. */
  hurtT: number;
  /** Optional event tint 0..1 (blood / anomaly). */
  eventTint?: number;
  eventColor?: number;
}

export interface PostOptions {
  quality?: PostQuality;
  /** Base exposure before atmosphere multiplier. Default 1.05. */
  exposure?: number;
}

function tierOf(q: PostQuality | undefined): "low" | "mobile" | "high" {
  if (q === "low") return "low";
  if (q === "high") return "high";
  return "mobile";
}

const CompositeShader = {
  name: "UmbraCompositeShader",
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uVignette: { value: 0.55 },
    uCA: { value: 0 }, // chromatic aberration amount (uv units)
    uGrain: { value: 0.06 },
    uDamage: { value: 0 }, // 0..1 red edge flash
    uLowHp: { value: 0 }, // 0..1 heartbeat desaturation
    uAds: { value: 0 }, // 0..1 peripheral focus
    uGlow: { value: 0 }, // cheap bloom substitute strength (mobile)
    uTint: { value: new THREE.Color(0x000000) },
    uTintAmount: { value: 0 },
    uLift: { value: new THREE.Vector3(0.0, 0.004, 0.008) }, // teal shadow lift
    uContrast: { value: 1.06 },
    uSaturation: { value: 0.94 },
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
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uVignette;
    uniform float uCA;
    uniform float uGrain;
    uniform float uDamage;
    uniform float uLowHp;
    uniform float uAds;
    uniform float uGlow;
    uniform vec3 uTint;
    uniform float uTintAmount;
    uniform vec3 uLift;
    uniform float uContrast;
    uniform float uSaturation;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    void main() {
      vec2 uv = vUv;
      vec2 centered = uv - 0.5;
      float aspect = uResolution.x / max(1.0, uResolution.y);
      vec2 ac = vec2(centered.x * aspect, centered.y);
      float r2 = dot(ac, ac);

      // Chromatic aberration: radial, grows toward edges, spikes on damage.
      float ca = uCA * (0.35 + r2 * 2.2);
      vec3 col;
      if (ca > 0.00001) {
        vec2 off = centered * ca;
        col.r = texture2D(tDiffuse, uv + off).r;
        col.g = texture2D(tDiffuse, uv).g;
        col.b = texture2D(tDiffuse, uv - off).b;
      } else {
        col = texture2D(tDiffuse, uv).rgb;
      }

      // Cheap glow (mobile): bleed bright neighbours — 4 taps, only when enabled.
      if (uGlow > 0.001) {
        vec2 px = 2.5 / uResolution;
        vec3 s = texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb
               + texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb
               + texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb
               + texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb;
        s *= 0.25;
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        col += s * smoothstep(0.75, 1.6, lum) * uGlow;
      }

      // Colour grade: teal lift in shadows, gentle contrast, slight desaturation.
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col += uLift * (1.0 - smoothstep(0.0, 0.35, l));
      col = (col - 0.18) * uContrast + 0.18;
      col = max(col, vec3(0.0));
      l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);

      // Low-HP heartbeat desaturation with a slow double-thump pulse.
      float beat = pow(max(0.0, sin(uTime * 6.2)), 6.0) + 0.6 * pow(max(0.0, sin(uTime * 6.2 - 0.9)), 8.0);
      float hp = uLowHp * (0.55 + 0.45 * min(beat, 1.0));
      l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, vec3(l) * vec3(1.05, 0.85, 0.85), hp * 0.8);

      // Damage: red wash from the edges.
      float edge = smoothstep(0.05, 0.45, r2);
      col = mix(col, vec3(0.55, 0.02, 0.02) + col * 0.35, uDamage * (0.25 + 0.75 * edge));

      // Event tint.
      col = mix(col, col * 0.6 + uTint * (0.25 + 0.5 * l), uTintAmount);

      // Vignette + ADS peripheral focus (darker, slightly desaturated edges while aiming).
      float vig = smoothstep(0.85 - 0.25 * uAds, 0.12, r2);
      float vigStrength = uVignette + 0.3 * uAds + 0.25 * hp;
      col *= mix(1.0, vig, clamp(vigStrength, 0.0, 1.0));
      if (uAds > 0.001) {
        float le = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(col, vec3(le), uAds * edge * 0.35);
      }

      // Film grain (animated, luminance-weighted so highlights stay clean).
      float g = hash(uv * uResolution + fract(uTime) * 731.0) - 0.5;
      // OutputPass applies ACES + sRGB afterwards, which amplifies noise in the darks,
      // so keep the linear amplitude small.
      col += g * uGrain * (0.015 + 0.08 * l) * (1.0 - 0.5 * smoothstep(0.6, 1.4, l));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostEffects {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.Camera;
  private tier: "low" | "mobile" | "high" = "mobile";
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private composite: ShaderPass | null = null;
  private baseExposure: number;
  private exposureMul = 1;
  private time = 0;
  private damage = 0;
  private width = 1;
  private height = 1;
  private adaptiveScale = 1;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, opts: PostOptions = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.baseExposure = opts.exposure ?? 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = this.baseExposure;
    const size = renderer.getSize(new THREE.Vector2());
    this.width = size.x;
    this.height = size.y;
    this.setQuality(opts.quality ?? "mobile");
  }

  get quality(): "low" | "mobile" | "high" {
    return this.tier;
  }

  setQuality(q: PostQuality): void {
    const next = tierOf(q);
    if (this.composer && next === this.tier) return;
    this.disposeComposer();
    this.tier = next;
    if (next === "low") return;

    const pr = this.renderer.getPixelRatio();
    const composer = new EffectComposer(this.renderer);
    composer.setPixelRatio(pr);
    composer.setSize(this.width, this.height);
    composer.addPass(new RenderPass(this.scene, this.camera));

    if (next === "high") {
      // Half-resolution bloom input keeps the mip chain cheap.
      this.bloom = new UnrealBloomPass(new THREE.Vector2(this.width * pr * 0.5, this.height * pr * 0.5), 0.42, 0.55, 0.82);
      composer.addPass(this.bloom);
    }

    this.composite = new ShaderPass(CompositeShader);
    const u = this.composite.uniforms;
    if (next === "mobile") {
      u.uGlow!.value = 0.35;
      u.uGrain!.value = 0.05;
    } else {
      u.uGlow!.value = 0;
      u.uGrain!.value = 0.06;
    }
    composer.addPass(this.composite);
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.applyCompositeResolution();
  }

  /** Atmosphere exposure multiplier (AtmosphereSystem.exposureMultiplier). */
  setExposureMultiplier(mul: number): void {
    this.exposureMul = mul;
  }

  setBaseExposure(exposure: number): void {
    this.baseExposure = exposure;
  }

  /** Call from resize() after renderer.setSize / setPixelRatio. */
  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    if (!this.composer) return;
    const pr = this.renderer.getPixelRatio() * this.adaptiveScale;
    this.composer.setPixelRatio(pr);
    this.composer.setSize(width, height);
    if (this.bloom) this.bloom.setSize(width * pr * 0.5, height * pr * 0.5);
    this.applyCompositeResolution();
  }

  /** Hook for GameRenderer.notePerf adaptive scaling (0.7..1). */
  setAdaptiveScale(scale: number): void {
    if (Math.abs(scale - this.adaptiveScale) < 0.01) return;
    this.adaptiveScale = scale;
    this.resize(this.width, this.height);
  }

  /** Optional extra damage kick (e.g. from fx "hurt"). */
  pulseDamage(amount = 1): void {
    this.damage = Math.min(1, this.damage + amount);
  }

  private applyCompositeResolution(): void {
    if (!this.composite || !this.composer) return;
    const pr = this.renderer.getPixelRatio() * this.adaptiveScale;
    (this.composite.uniforms.uResolution!.value as THREE.Vector2).set(this.width * pr, this.height * pr);
  }

  update(dt: number, s: PostState): void {
    this.time += dt;
    this.damage = Math.max(0, this.damage - dt * 1.8);
    const targetExposure = this.baseExposure * this.exposureMul;
    this.renderer.toneMappingExposure += (targetExposure - this.renderer.toneMappingExposure) * Math.min(1, dt * 2.5);

    if (!this.composite) return;
    const u = this.composite.uniforms;
    const hpFrac = s.maxHealth > 0 ? Math.max(0, Math.min(1, s.health / s.maxHealth)) : 1;
    const lowHp = hpFrac < 0.35 ? (0.35 - hpFrac) / 0.35 : 0;
    const hurt = Math.max(0, Math.min(1, s.hurtT / 0.6));
    const dmg = Math.max(hurt, this.damage);
    u.uTime!.value = this.time;
    u.uAds!.value += (s.ads - (u.uAds!.value as number)) * Math.min(1, dt * 10);
    u.uLowHp!.value = lowHp;
    u.uDamage!.value = dmg;
    u.uCA!.value = 0.0025 + dmg * 0.012 + lowHp * 0.004;
    const tint = s.eventTint ?? 0;
    u.uTintAmount!.value += (tint - (u.uTintAmount!.value as number)) * Math.min(1, dt * 3);
    if (s.eventColor !== undefined) (u.uTint!.value as THREE.Color).setHex(s.eventColor);
  }

  /** Replaces renderer.render(scene, camera). */
  render(): void {
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /**
   * Pre-compile every program (scene + post passes) behind the loading screen so the
   * first shot / first power-on does not hitch. Uses KHR_parallel_shader_compile when available.
   */
  async warmup(): Promise<void> {
    await this.renderer.compileAsync(this.scene, this.camera);
    if (this.composer) this.composer.render();
  }

  private disposeComposer(): void {
    if (!this.composer) return;
    for (const p of this.composer.passes) p.dispose();
    this.composer.dispose();
    this.composer = null;
    this.bloom = null;
    this.composite = null;
  }

  dispose(): void {
    this.disposeComposer();
  }
}
