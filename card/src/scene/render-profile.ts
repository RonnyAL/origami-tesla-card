import * as THREE from 'three';

export type RenderingProfile = 'legacy' | 'enhanced';

export interface StudioSettings {
  environment: 'studio' | 'pack';
  environmentIntensity: number;
  rotation: number;
  ambient: number;
  key: number;
  exposure: number;
  toneMapping: 'agx' | 'aces' | 'neutral' | 'none';
  metallic: number;
  roughness: number;
  clearcoat: number;
  coatRoughness: number;
  shadow: number;
  resolution: number;
  anisotropy: number;
}

export const studioDefaults: Readonly<StudioSettings> = Object.freeze({
  environment: 'studio', environmentIntensity: 1.05, rotation: 0,
  ambient: 0.95, key: 1.55, exposure: 1.05, toneMapping: 'agx',
  metallic: 0.62, roughness: 0.24, clearcoat: 0.58, coatRoughness: 0.12,
  shadow: 0.85, resolution: 1, anisotropy: 4,
});

export function renderingProfile(value?: string): RenderingProfile {
  return value === 'legacy' ? 'legacy' : 'enhanced';
}

const toneMaps = {
  agx: THREE.AgXToneMapping, aces: THREE.ACESFilmicToneMapping,
  neutral: THREE.NeutralToneMapping, none: THREE.NoToneMapping,
};

export function configureOutput(renderer: THREE.WebGLRenderer, profile: RenderingProfile, settings = studioDefaults) {
  const enhanced = profile === 'enhanced';
  renderer.outputColorSpace = enhanced ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;
  renderer.toneMapping = enhanced ? toneMaps[settings.toneMapping] : THREE.NoToneMapping;
  renderer.toneMappingExposure = enhanced ? settings.exposure : 1;
}

/** Calibrate the very dark paint-table inputs for a scene with linear radiance. */
export function studioPaintColor(albedo: string): THREE.Color {
  const color = new THREE.Color(albedo);
  const peak = Math.max(color.r, color.g, color.b);
  if (peak) {
    const chroma = 1 - Math.min(color.r, color.g, color.b) / peak;
    const neutral = 1 - THREE.MathUtils.smoothstep(chroma, 0.1, 0.45);
    const dark = 1 - THREE.MathUtils.smoothstep(peak, 0.025, 0.12);
    color.multiplyScalar(Math.min(8, 0.75 / peak) * (1 - neutral * dark * 0.38));
  }
  return color;
}
