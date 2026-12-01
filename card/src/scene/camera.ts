import * as THREE from 'three';
import type { EnvPreset, PackEnvironment } from '../pack';

export function cameraPreset(env: PackEnvironment, configured?: string, override?: string): string | undefined {
  const names = Object.keys(env.presets);
  const find = (name?: string) => {
    const normalized = name?.toLowerCase();
    if (!normalized || normalized === 'default' || normalized === 'auto') return undefined;
    return names.includes(name!) ? name : names.find(key => key.toLowerCase() === normalized);
  };
  return find(override) ?? find(configured) ?? find(env.fallback) ?? names[0];
}

/** Move around the car and retarget from the current pose on interruption. */
export class CameraMotion {
  readonly target = new THREE.Vector3();
  private transition?: {
    from: THREE.Spherical; to: THREE.Spherical;
    fromTarget: THREE.Vector3; toTarget: THREE.Vector3; elapsed: number;
  };

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  moveTo(preset: EnvPreset, animate: boolean) {
    const pivot = new THREE.Euler(...(preset.camera.pivot_deg.map(THREE.MathUtils.degToRad) as [number, number, number]), 'YXZ');
    const target = new THREE.Vector3().fromArray(preset.camera.target || [0, 0.6, 0]);
    const fit = 0.84 * Math.max(1, 1.5 / this.camera.aspect);
    const offset = new THREE.Vector3().fromArray(preset.camera.offset).applyEuler(pivot).multiplyScalar(fit);
    if (!animate) {
      this.stop();
      this.target.copy(target);
      this.camera.position.copy(target).add(offset);
      this.camera.lookAt(this.target);
      return;
    }
    const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.target));
    const to = new THREE.Spherical().setFromVector3(offset);
    const angle = to.theta - from.theta;
    to.theta = from.theta + Math.atan2(Math.sin(angle), Math.cos(angle));
    this.transition = { from, to, fromTarget: this.target.clone(), toTarget: target, elapsed: 0 };
  }

  update(dt: number): boolean {
    const t = this.transition;
    if (!t) return false;
    t.elapsed += dt;
    const progress = THREE.MathUtils.smoothstep(t.elapsed, 0, 0.45);
    const lerp = (a: number, b: number) => THREE.MathUtils.lerp(a, b, progress);
    this.target.lerpVectors(t.fromTarget, t.toTarget, progress);
    this.camera.position.setFromSphericalCoords(
      lerp(t.from.radius, t.to.radius), lerp(t.from.phi, t.to.phi), lerp(t.from.theta, t.to.theta),
    ).add(this.target);
    this.camera.lookAt(this.target);
    if (progress === 1) this.stop();
    return !!this.transition;
  }

  stop() { this.transition = undefined; }
}
