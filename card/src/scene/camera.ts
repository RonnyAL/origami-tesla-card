import * as THREE from 'three';
import type { EnvPreset, PackEnvironment } from '../pack';
import type { VehicleState } from '../types';

export function findCameraPreset(env: PackEnvironment, name?: string): string | undefined {
  const key = name?.trim().toLowerCase();
  if (!key || key === 'default' || key === 'auto') return undefined;
  return Object.keys(env.presets).find(preset => preset.toLowerCase() === key);
}

export function cameraPreset(env: PackEnvironment, configured?: string, override?: string, state?: Partial<VehicleState>): string | undefined {
  const auto = configured === 'auto'
    ? state?.charge_cable ? 'charging' : state?.speed < 0 ? 'drive_reverse' : state?.speed > 0 ? 'drive' : 'parked'
    : configured;
  return findCameraPreset(env, override) ?? findCameraPreset(env, auto)
    ?? findCameraPreset(env, env.fallback) ?? Object.keys(env.presets)[0];
}

export const CAMERA_TRANSITION = 0.75;

export function cameraEase(progress: number): number {
  const t = THREE.MathUtils.clamp(progress, 0, 1);
  return t < 0.5 ? 8 * t ** 4 : 1 - (2 - 2 * t) ** 4 / 2;
}

interface CameraPose {
  pivot: THREE.Vector3;
  rotation: THREE.Quaternion;
  offset: THREE.Vector3;
  fov: number;
  shift: THREE.Vector2;
}

const overhead = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

/** Preserve the pivot and camera orientation. Fit with camera-space distance and lens shift. */
export function frameCamera(preset: EnvPreset, fov: number, aspect: number, bounds: THREE.Box3, fill: number, climateSections?: THREE.Box3[]): CameraPose {
  const { camera } = preset;
  const angles = camera.pivot_deg.map(THREE.MathUtils.degToRad);
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(angles[0], angles[1], angles[2], 'YXZ')).multiply(overhead);
  const pivot = new THREE.Vector3().fromArray(camera.target ?? [0, 0, 0]);
  const offset = new THREE.Vector3().fromArray(camera.offset).applyQuaternion(overhead.clone().invert());
  const vertical = camera.fov ?? fov;
  const pose = { pivot, rotation, offset, fov: vertical, shift: new THREE.Vector2() };
  if (bounds.isEmpty()) return pose;

  const inverse = rotation.clone().invert();
  const corners = [];
  for (const box of climateSections?.length ? climateSections : [bounds]) {
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        corners.push(new THREE.Vector3(x, y, z).sub(pivot).applyQuaternion(inverse));
      }
    }
  }

  const tanY = Math.tan(THREE.MathUtils.degToRad(vertical) / 2);
  const tanX = tanY * aspect;
  const min = new THREE.Vector2(), max = new THREE.Vector2();
  const sample = (distance: number) => {
    min.set(Infinity, Infinity);
    max.set(-Infinity, -Infinity);
    for (const corner of corners) {
      const depth = distance - corner.z;
      const x = (corner.x - offset.x) / (depth * tanX);
      const y = (corner.y - offset.y) / (depth * tanY);
      min.x = Math.min(min.x, x); min.y = Math.min(min.y, y);
      max.x = Math.max(max.x, x); max.y = Math.max(max.y, y);
    }
  };
  let close = Math.max(...corners.map(corner => corner.z)) + 0.2;
  sample(Math.max(offset.z, close));
  const center = new THREE.Vector2().addVectors(min, max).multiplyScalar(0.5).clampScalar(-0.12, 0.12);
  // Center the cabin and preserve a small bumper margin even when height limits the view.
  if (climateSections) center.set(0, 0);
  if (camera.framing?.center) center.fromArray(camera.framing.center).clampScalar(-0.25, 0.25);
  fill = THREE.MathUtils.clamp(camera.framing?.fill ?? fill, 0.4, 0.98);
  const widthFill = climateSections && aspect < 1 ? Math.min(0.89, fill) : fill;
  let far = Math.max(offset.z, close + bounds.getSize(new THREE.Vector3()).length() / Math.min(tanX, tanY));
  for (let i = 0; i < 20; i++) {
    const distance = (close + far) / 2;
    sample(distance);
    if (max.x - min.x <= 2 * widthFill * (1 - Math.abs(center.x))
      && max.y - min.y <= 2 * fill * (1 - Math.abs(center.y))) far = distance;
    else close = distance;
  }
  sample(far);
  offset.z = far;
  pose.shift.copy(center).sub(min.add(max).multiplyScalar(0.5));
  return pose;
}

/** Retarget from the current rendered pose, including during a resize or interrupted transition. */
export class CameraMotion {
  private pose: CameraPose = {
    pivot: new THREE.Vector3(), rotation: new THREE.Quaternion(), offset: new THREE.Vector3(),
    fov: 40, shift: new THREE.Vector2(),
  };
  private transition?: { from: CameraPose; to: CameraPose; elapsed: number; duration: number };

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  moveTo(pose: CameraPose, animate: boolean, duration = CAMERA_TRANSITION) {
    if (!animate) {
      this.transition = undefined;
      this.applyPose(pose);
      return;
    }
    const { pivot, rotation, offset, fov, shift } = this.pose;
    this.transition = { from: { pivot: pivot.clone(), rotation: rotation.clone(), offset: offset.clone(),
      fov, shift: shift.clone() }, to: pose, elapsed: 0, duration };
    this.project();
  }

  // ResizeObserver can fire on every frame of a panel expansion. Preserve the running
  // clock and orientation path, and let the current layout supply the destination.
  reframe(pose: CameraPose, inspecting: boolean) {
    if (this.transition) this.transition.to = pose;
    else if (!inspecting) this.applyPose(pose);
    this.project();
  }

  private zoomBase = 1;
  beginInspection(center = this.pose.pivot) {
    this.stop();
    const { pivot, offset, rotation } = this.pose;
    offset.applyQuaternion(rotation).add(pivot).sub(center).applyQuaternion(rotation.clone().invert());
    pivot.copy(center);
    this.zoomBase = offset.length();
  }

  inspect(dx: number, dy: number, scale: number) {
    const { rotation, offset } = this.pose;
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -dx);
    rotation.premultiply(yaw);
    const radial = offset.clone().normalize().applyQuaternion(rotation);
    const polar = Math.acos(THREE.MathUtils.clamp(radial.y, -1, 1));
    const pitch = THREE.MathUtils.clamp(polar + dy, 0, Math.PI * 0.49) - polar;
    if (dy) {
      const right = new THREE.Vector3(radial.z, 0, -radial.x);
      if (right.lengthSq() < 1e-8) right.set(1, 0, 0).applyQuaternion(rotation).setY(0);
      rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(right.normalize(), pitch));
    }
    offset.setLength(THREE.MathUtils.clamp(offset.length() * scale, this.zoomBase * 0.62, this.zoomBase * 1.65));
    this.applyPose(this.pose);
  }

  update(dt: number): boolean {
    const motion = this.transition;
    if (!motion) return false;
    motion.elapsed += dt;
    const t = cameraEase(motion.elapsed / motion.duration);
    const { from, to } = motion;
    this.pose.pivot.lerpVectors(from.pivot, to.pivot, t);
    this.pose.rotation.slerpQuaternions(from.rotation, to.rotation, t);
    this.pose.offset.lerpVectors(from.offset, to.offset, t);
    this.pose.fov = THREE.MathUtils.lerp(from.fov, to.fov, t);
    this.pose.shift.lerpVectors(from.shift, to.shift, t);
    this.applyPose(this.pose);
    if (t === 1) this.transition = undefined;
    return t !== 1;
  }

  private applyPose({ pivot, rotation, offset, fov, shift }: CameraPose) {
    this.pose.pivot.copy(pivot);
    this.pose.rotation.copy(rotation);
    this.pose.offset.copy(offset);
    this.pose.fov = fov;
    this.pose.shift.copy(shift);
    this.camera.position.copy(offset).applyQuaternion(rotation).add(pivot);
    this.camera.quaternion.copy(rotation);
    this.project();
  }

  private project() {
    this.camera.fov = this.pose.fov;
    this.camera.updateProjectionMatrix();
    this.camera.projectionMatrix.elements[8] -= this.pose.shift.x;
    this.camera.projectionMatrix.elements[9] -= this.pose.shift.y;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
  }

  stop() { this.transition = undefined; }
}
