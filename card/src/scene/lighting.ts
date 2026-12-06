import * as THREE from 'three';
import { LightProbeGenerator } from 'three/examples/jsm/lights/LightProbeGenerator.js';
import type { EnvPreset, PackEnvironment } from '../pack';
import { assetUrl, yieldToBrowser } from './assets';
import type { StudioSettings } from './render-profile';

const studioWidth = 512;
const studioHeight = 256;
let studioData: ReturnType<typeof buildStudioData> | undefined;

async function buildStudioData() {
  const panels = [
    { center: [-0.55, 0.72, -0.55], width: 0.78, height: 0.36, radiance: 4.9 },
    { center: [0.88, 0.38, 0.1], width: 0.99, height: 0.23, radiance: 3.6 },
    { center: [-0.92, 0.21, 0.25], width: 0.95, height: 0.29, radiance: 2.8 },
    { center: [0.1, 0.47, 0.9], width: 0.71, height: 0.27, radiance: 3.2 },
  ].map(panel => {
    const forward = new THREE.Vector3().fromArray(panel.center).normalize();
    const side = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    return { ...panel, forward, side, up: new THREE.Vector3().crossVectors(side, forward) };
  });
  const pixels = new Uint16Array(studioWidth * studioHeight * 4);
  const direction = new THREE.Vector3();
  const { smoothstep } = THREE.MathUtils;
  const half = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < studioHeight; y++) {
    const elevation = Math.PI * ((y + 0.5) / studioHeight - 0.5);
    const horizon = Math.cos(elevation);
    for (let x = 0; x < studioWidth; x++) {
      const heading = 2 * Math.PI * ((x + 0.5) / studioWidth - 0.5);
      direction.set(horizon * Math.cos(heading), Math.sin(elevation), horizon * Math.sin(heading));
      let light = 0.095 + 0.055 * smoothstep(direction.y, -0.2, 0.8)
        + 0.12 * (1 - smoothstep(direction.y, -0.68, 0.04));
      for (const { forward, side, up, width, height, radiance } of panels) {
        const depth = direction.dot(forward);
        if (depth <= 0) continue;
        const u = Math.abs(direction.dot(side)) / (width * depth);
        const v = Math.abs(direction.dot(up)) / (height * depth);
        light += radiance * (1 - smoothstep(u, 0.46, 1)) * (1 - smoothstep(v, 0.42, 1));
      }
      const i = (y * studioWidth + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = half(light);
      pixels[i + 3] = half(1);
    }
    if (y % 32 === 31) await yieldToBrowser();
  }
  return pixels;
}

async function studioTexture() {
  const pixels = await (studioData ??= buildStudioData());
  const texture = new THREE.DataTexture(pixels, studioWidth, studioHeight, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export class SceneLighting {
  private target?: THREE.WebGLRenderTarget;
  private probe?: THREE.LightProbe;
  private source?: string;
  private generation = 0;
  private ambient = new THREE.HemisphereLight(0xf4f7ff, 0x99908a, 0);
  private key = new THREE.DirectionalLight(0xfffbf4, 0);

  constructor(private readonly scene: THREE.Scene, private readonly renderer: THREE.WebGLRenderer) {
    this.key.position.set(-4, 4, -4);
  }

  apply(preset?: EnvPreset, settings?: Readonly<StudioSettings>) {
    const energy = preset?.env_energy ?? 1;
    const rotation = preset?.sky_rot_deg ?? [0, 0, 0];
    if (settings) {
      if (!this.key.parent) this.scene.add(this.ambient, this.key);
      this.ambient.intensity = settings.ambient;
      this.key.intensity = settings.key;
      this.scene.environmentIntensity = settings.environmentIntensity * (settings.environment === 'studio' ? 1 : energy);
      const pack = settings.environment === 'pack' && this.source?.startsWith('linear:');
      this.scene.environmentRotation.set(
        THREE.MathUtils.degToRad(pack ? rotation[0] : 0),
        THREE.MathUtils.degToRad((pack ? rotation[1] : 0) + settings.rotation),
        THREE.MathUtils.degToRad(pack ? rotation[2] : 0), 'YXZ',
      );
    } else {
      this.scene.remove(this.ambient, this.key);
      this.scene.environmentIntensity = energy;
      this.scene.environmentRotation.set(
        THREE.MathUtils.degToRad(rotation[0]), THREE.MathUtils.degToRad(rotation[1]), THREE.MathUtils.degToRad(rotation[2]), 'YXZ',
      );
    }
    if (this.probe) this.probe.intensity = settings ? 0 : energy * ((preset?.amb_energy ?? 1) - 1);
  }

  async load(env: PackEnvironment | undefined, base: string, settings?: Readonly<StudioSettings>) {
    const url = env?.panorama ? assetUrl(env.panorama, base) : '';
    const studio = !!settings && (settings.environment === 'studio' || !url);
    const source = studio ? 'studio' : url ? (settings ? 'linear:' : 'legacy:') + url : '';
    if (source === this.source) return;
    this.source = source;
    const generation = ++this.generation;
    this.replace();
    if (!source) return;
    let texture: THREE.Texture | undefined;
    let pmrem: THREE.PMREMGenerator | undefined;
    let target: THREE.WebGLRenderTarget | undefined;
    let cube: THREE.WebGLCubeRenderTarget | undefined;
    try {
      texture = studio ? await studioTexture() : await new THREE.TextureLoader().loadAsync(url);
      await yieldToBrowser();
      if (generation !== this.generation) return;
      texture.colorSpace = studio ? THREE.LinearSRGBColorSpace : settings ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.mapping = THREE.EquirectangularReflectionMapping;
      pmrem = new THREE.PMREMGenerator(this.renderer);
      target = pmrem.fromEquirectangular(texture);
      let probe: THREE.LightProbe | undefined;
      if (!settings) {
        cube = new THREE.WebGLCubeRenderTarget(128);
        probe = await LightProbeGenerator.fromCubeRenderTarget(this.renderer, cube.fromEquirectangularTexture(this.renderer, texture));
      }
      if (generation === this.generation) {
        this.replace(target, probe);
        target = undefined;
      }
    } catch (error) {
      if (generation === this.generation) {
        this.source = undefined;
        throw error;
      }
    } finally {
      target?.dispose();
      cube?.dispose();
      pmrem?.dispose();
      texture?.dispose();
    }
  }

  private replace(target?: THREE.WebGLRenderTarget, probe?: THREE.LightProbe) {
    if (this.probe) this.scene.remove(this.probe);
    this.target?.dispose();
    this.target = target;
    this.scene.environment = target?.texture ?? null;
    this.probe = probe;
    if (probe) this.scene.add(probe);
  }

  dispose() {
    this.generation++;
    this.source = undefined;
    this.replace();
    this.scene.remove(this.key, this.ambient);
  }
}
