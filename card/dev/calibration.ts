import * as THREE from 'three';
import { studioDefaults, type StudioSettings } from '../src/scene/render-profile';

interface Preview {
  style: CSSStyleDeclaration;
  renderer?: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  wake(ms: number): void;
  setRenderCalibration(settings: StudioSettings): void;
}

interface Range {
  key: keyof StudioSettings;
  label: string;
  min: number;
  max: number;
}

const ranges: Range[] = [
  { key: 'environmentIntensity', label: 'Environment intensity', min: 0, max: 3 },
  { key: 'rotation', label: 'Environment rotation', min: -180, max: 180 },
  { key: 'ambient', label: 'Diffuse fill', min: 0, max: 2 },
  { key: 'key', label: 'Direct key light', min: 0, max: 4 },
  { key: 'exposure', label: 'Exposure', min: 0.3, max: 2.5 },
  { key: 'metallic', label: 'Paint metallic', min: 0, max: 1 },
  { key: 'roughness', label: 'Paint roughness', min: 0.04, max: 0.8 },
  { key: 'clearcoat', label: 'Clearcoat', min: 0, max: 1 },
  { key: 'coatRoughness', label: 'Clearcoat roughness', min: 0.04, max: 0.6 },
  { key: 'shadow', label: 'Contact shadow', min: 0, max: 1.6 },
  { key: 'resolution', label: 'Resolution scale', min: 0.5, max: 1.5 },
  { key: 'anisotropy', label: 'Texture anisotropy', min: 1, max: 16 },
];

export function setupCalibration(legacy: Preview, enhanced: Preview) {
  const controls = document.getElementById('calibration')!;
  controls.hidden = false;
  document.body.classList.add('calibrating');
  enhanced.style.pointerEvents = 'none';

  const settings: StudioSettings = { ...studioDefaults };
  const resetControls: Array<() => void> = [];
  const publish = () => enhanced.setRenderCalibration(settings);
  const choice = <K extends 'environment' | 'toneMapping'>(key: K, name: string, choices: StudioSettings[K][]) => {
    const button = document.createElement('button');
    button.type = 'button';
    const update = () => { button.value = settings[key]; button.textContent = settings[key]; };
    button.onclick = () => {
      settings[key] = choices[(choices.indexOf(settings[key]) + 1) % choices.length];
      update();
      publish();
    };
    update();
    resetControls.push(update);
    labelledControl(controls, name, button);
  };
  choice('environment', 'Environment', ['studio', 'pack']);
  choice('toneMapping', 'Tone mapping', ['agx', 'aces', 'neutral', 'none']);
  for (const { key, label, min, max } of ranges) {
    const input = document.createElement('input');
    input.inputMode = 'decimal';
    input.title = `Allowed range ${min} to ${max}`;
    const update = () => { input.value = String(settings[key]); };
    input.oninput = () => {
      const value = Number(input.value);
      if (input.value.trim() && Number.isFinite(value) && value >= min && value <= max) {
        Object.assign(settings, { [key]: value });
        publish();
      }
    };
    input.onblur = update;
    update();
    resetControls.push(update);
    labelledControl(controls, label, input);
  }

  const json = document.createElement('textarea');
  json.rows = 5;
  json.setAttribute('aria-label', 'Calibration JSON');
  json.readOnly = true;
  json.hidden = true;
  const reset = document.createElement('button');
  reset.textContent = 'Reset studio settings';
  reset.onclick = () => {
    Object.assign(settings, studioDefaults);
    for (const resetControl of resetControls) resetControl();
    publish();
  };
  const exportButton = document.createElement('button');
  exportButton.textContent = 'Show settings JSON';
  exportButton.onclick = () => {
    json.value = JSON.stringify({ rendering_profile: 'enhanced', ...settings }, null, 2);
    json.hidden = false;
    json.select();
  };
  controls.append(reset, exportButton, json);

  // Mirror from the legacy viewport so pointer gestures and interrupted camera
  // transitions use the same view, even when the two WebGL contexts draw at different times.
  const attach = () => {
    const left = legacy.renderer, right = enhanced.renderer;
    if (!left || !right) { requestAnimationFrame(attach); return; }
    const drawLeft = left.render.bind(left);
    const drawRight = right.render.bind(right);
    left.render = (scene, camera) => {
      drawLeft(scene, camera);
      if (scene === legacy.scene && camera === legacy.camera) enhanced.wake(0);
    };
    right.render = (scene, camera) => drawRight(scene, scene === enhanced.scene && camera === enhanced.camera ? legacy.camera : camera);
    enhanced.wake(0);
  };
  attach();
}

function labelledControl(container: HTMLElement, name: string, control: HTMLElement) {
  const label = document.createElement('label');
  const title = document.createElement('span');
  title.textContent = name;
  label.append(title, control);

  container.append(label);
}
