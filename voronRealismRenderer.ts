// @ts-nocheck
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { VORON_ATMOSPHERE_PRESET } from "../../quantum-umbra-maps/03-voron-cosmodrome/voronMapData";

export interface VoronRealismRig {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  moonLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  skyDome: THREE.Mesh;
  bloomPass: UnrealBloomPass;
  gradePass: ShaderPass;
  render(camera: THREE.PerspectiveCamera, elapsed?: number): void;
  setFogEnabled(enabled: boolean, density?: number): void;
  dispose(): void;
}

const FilmGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uGrainAmount: { value: 0.028 },
    uVignetteStrength: { value: 0.34 },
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
    uniform float uTime;
    uniform float uGrainAmount;
    uniform float uVignetteStrength;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec4 col = texture2D(tDiffuse, vUv);
      vec3 rgb = col.rgb;

      // Subtle S-curve contrast & cold-shadow / warm-highlight split
      vec3 luma = vec3(dot(rgb, vec3(0.2126, 0.7152, 0.0722)));
      rgb = mix(luma, rgb, 1.08);
      vec3 coldShadow = vec3(0.94, 0.99, 1.06);
      vec3 warmHigh = vec3(1.04, 1.00, 0.95);
      float lum = clamp(luma.x, 0.0, 1.0);
      rgb *= mix(coldShadow, warmHigh, smoothstep(0.18, 0.78, lum));

      // Cinematic vignette
      vec2 centered = vUv * 2.0 - 1.0;
      float vig = 1.0 - dot(centered, centered) * uVignetteStrength;
      rgb *= clamp(vig, 0.45, 1.0);

      // Subtle film grain
      float grain = (hash12(vUv * vec2(1280.0, 720.0) + uTime * 17.3) - 0.5) * uGrainAmount;
      rgb += grain;

      gl_FragColor = vec4(max(rgb, 0.0), col.a);
    }
  `,
};

function createArcticSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(155, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color("#060e1a") },
      uMidSky: { value: new THREE.Color("#13253a") },
      uHorizon: { value: new THREE.Color("#253f59") },
      uAurora: { value: new THREE.Color("#2d7d76") },
      uSodiumBounce: { value: new THREE.Color("#7a4522") },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uAurora;
      uniform vec3 uSodiumBounce;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);

        vec3 sky = mix(uHorizon, uMidSky, smoothstep(0.0, 0.28, h));
        sky = mix(sky, uZenith, smoothstep(0.22, 0.82, h));

        // Layered arctic overcast stratus clouds
        vec2 cloudUv = d.xz / (d.y + 0.28) * 1.4;
        float c1 = noise(cloudUv * 2.2);
        float c2 = noise(cloudUv * 5.0 + vec2(3.1, 1.7));
        float clouds = smoothstep(0.42, 0.85, c1 * 0.65 + c2 * 0.35) * smoothstep(0.02, 0.32, h) * (1.0 - smoothstep(0.55, 0.95, h));
        sky = mix(sky, uHorizon * 1.25, clouds * 0.36);

        // Subtle cold-green polar aurora ribbon high in the northern sky
        float auroraBand = sin(d.x * 5.0 + noise(d.xz * 3.0) * 2.4) * 0.5 + 0.5;
        float auroraMask = smoothstep(0.18, 0.42, h) * (1.0 - smoothstep(0.48, 0.78, h)) * smoothstep(0.1, 0.8, d.z);
        sky += uAurora * auroraBand * auroraMask * 0.16;

        // Warm sodium light-pollution glow near launchpad horizon
        float horizonGlow = exp(-h * 8.5) * (0.45 + 0.55 * smoothstep(-0.2, 0.9, d.z));
        sky += uSodiumBounce * horizonGlow * 0.26;

        // Subtle moon halo
        vec3 moonDir = normalize(vec3(-0.45, 0.72, -0.52));
        float mDot = max(dot(d, moonDir), 0.0);
        sky += vec3(0.65, 0.80, 0.95) * pow(mDot, 24.0) * 0.38;

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "voron-arctic-sky";
  return mesh;
}

export function createVoronRealismRig(
  width = 1280,
  height = 720,
  container?: HTMLElement,
): VoronRealismRig {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  renderer.setSize(width, height);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  if (container) container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#101f30");
  scene.fog = new THREE.FogExp2("#16283a", 0.0115);

  // PMREMGenerator + RoomEnvironment for crisp wet-puddle & bare-metal IBL reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new RoomEnvironment();
  const envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.52;
  envScene.dispose();
  pmrem.dispose();

  // Arctic sky dome
  const skyDome = createArcticSkyDome();
  scene.add(skyDome);

  // Hemisphere ambient fill (cold polar sky / dark damp ground)
  const hemiLight = new THREE.HemisphereLight("#7faad6", "#1a222c", 0.72);
  scene.add(hemiLight);

  // Primary Arctic Moonlight key with 2048 PCFShadowMap (radius 3)
  const moonLight = new THREE.DirectionalLight("#a8ccef", 1.55);
  const [sx, sy, sz] = VORON_ATMOSPHERE_PRESET.sunDirection;
  moonLight.position.set(sx * 55, sy * 55 + 12, sz * 55 + 8);
  moonLight.target.position.set(0, 0, 12);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(2048, 2048);
  moonLight.shadow.radius = 3;
  moonLight.shadow.bias = -0.00045;
  moonLight.shadow.normalBias = 0.035;
  moonLight.shadow.camera.near = 5;
  moonLight.shadow.camera.far = 140;
  moonLight.shadow.camera.left = -42;
  moonLight.shadow.camera.right = 42;
  moonLight.shadow.camera.top = 42;
  moonLight.shadow.camera.bottom = -42;
  scene.add(moonLight);
  scene.add(moonLight.target);

  // Warm sodium bounce rim from the opposite quadrant so silhouette edges & rust pop
  const rimLight = new THREE.DirectionalLight("#ff9b4a", 0.58);
  rimLight.position.set(26, 18, 36);
  rimLight.target.position.set(0, 2, 10);
  scene.add(rimLight);
  scene.add(rimLight.target);

  // Post-processing: RenderPass -> subtle UnrealBloomPass -> FilmGrain/Vignette -> OutputPass
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, new THREE.PerspectiveCamera(60, width / height, 0.2, 220));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.36, 0.52, 0.85);
  const gradePass = new ShaderPass(FilmGradeShader);
  const outputPass = new OutputPass();

  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(gradePass);
  composer.addPass(outputPass);

  function render(camera: THREE.PerspectiveCamera, elapsed = 0): void {
    renderPass.camera = camera;
    gradePass.uniforms.uTime.value = elapsed;
    composer.render();
  }

  function setFogEnabled(enabled: boolean, density = 0.0115): void {
    scene.fog = enabled ? new THREE.FogExp2("#16283a", density) : null;
  }

  function dispose(): void {
    envRT.dispose();
    skyDome.geometry.dispose();
    (skyDome.material as THREE.Material).dispose();
    composer.dispose();
    renderer.dispose();
  }

  return {
    scene,
    renderer,
    composer,
    moonLight,
    rimLight,
    hemiLight,
    skyDome,
    bloomPass,
    gradePass,
    render,
    setFogEnabled,
    dispose,
  };
}
