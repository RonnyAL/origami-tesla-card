import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, hmr: false },
  optimizeDeps: { noDiscovery: true }, appType: 'custom' });
after(() => server.close());
const { CameraMotion, frameCamera } = await server.ssrLoadModule('/src/scene/camera.ts');

function pose(distance, yaw = 0) {
  return { rotation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    pivot: new THREE.Vector3(), offset: new THREE.Vector3(0, 0, distance), fov: 45, shift: new THREE.Vector2() };
}

test('repeated layout changes preserve the time and destination of a camera transition', () => {
  const camera = new THREE.PerspectiveCamera();
  const motion = new CameraMotion(camera);
  motion.moveTo(pose(4), false);
  motion.moveTo(pose(6, 1), true, 1);
  for (let frame = 1; frame <= 10; frame++) {
    motion.reframe(pose(6 + frame, 1), false);
    motion.update(0.1);
  }
  assert.ok(Math.abs(camera.position.length() - 16) < 1e-8);
  assert.ok(camera.quaternion.angleTo(pose(16, 1).rotation) < 1e-7);
});

test('inspection interrupts a return at the displayed pose and clamps zoom', () => {
  const camera = new THREE.PerspectiveCamera();
  const motion = new CameraMotion(camera);
  motion.moveTo(pose(10), false);
  motion.beginInspection();
  motion.inspect(0.4, -0.2, 0.001);
  assert.ok(camera.position.length() > 6);
  motion.moveTo(pose(10), true, 1);
  motion.update(0.3);
  const displayed = camera.position.clone();
  motion.beginInspection();
  motion.update(1);
  assert.deepEqual(camera.position.toArray(), displayed.toArray());
});

test('portrait climate targets the visible section width and fits a height-limited panel', () => {
  const bounds = new THREE.Box3(new THREE.Vector3(-1, 0, -2), new THREE.Vector3(1, 1, 2));
  const preset = { camera: { pivot_deg: [0, 0, 0], offset: [0, 5, 0] } };
  for (const aspect of [0.4, 2]) {
    const camera = new THREE.PerspectiveCamera(40, aspect);
    const motion = new CameraMotion(camera);
    motion.moveTo(frameCamera(preset, 40, aspect, bounds, 0.98, [bounds]), false);
    camera.updateMatrixWorld();
    const point = bounds.max.clone().project(camera);
    if (aspect < 1) assert.ok(Math.abs(point.x - 0.89) < 0.001);
    else assert.ok(Math.abs(Math.abs(point.y) - 0.98) < 0.001);
  }
});

test('pack bindings resolve authored GLB names containing spaces', async () => {
  const { applyOverrides } = await server.ssrLoadModule('/src/scene/vehicle.ts');
  const scene = new THREE.Group();
  const lamp = new THREE.Object3D();
  lamp.name = 'Sample_Lamp';
  lamp.userData.name = 'Sample Lamp';
  scene.add(lamp);
  const nodes = Object.create(null);
  applyOverrides(scene, { nodes: { 'Sample Lamp': { visible: false } }, materials: {} }, nodes, {});
  assert.equal(nodes['Sample Lamp'], lamp);
  assert.equal(lamp.visible, false);
});

test('inspection rotates around the body center without changing the starting view', () => {
  const camera = new THREE.PerspectiveCamera();
  const motion = new CameraMotion(camera);
  const preset = { pivot: new THREE.Vector3(0, 0, 0), rotation: new THREE.Quaternion(),
    offset: new THREE.Vector3(1, 2, 8), fov: 40, shift: new THREE.Vector2(0.13, -0.15) };
  motion.moveTo(preset, false);
  const before = camera.position.clone();
  const center = new THREE.Vector3(0, 0.75, 0.2);
  motion.beginInspection(center);
  assert.ok(before.distanceTo(camera.position) < 1e-6);
  motion.inspect(Math.PI, 0, 1);
  const mirrored = before.clone().sub(center).applyAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI).add(center);
  assert.ok(mirrored.distanceTo(camera.position) < 1e-6);
});

test('automatic presets follow vehicle state and yield to explicit requests', async () => {
  const { cameraPreset } = await server.ssrLoadModule('/src/scene/camera.ts');
  const env = { presets: { parked: {}, drive: {}, drive_reverse: {}, charging: {}, climate: {} }, fallback: 'parked' };
  assert.equal(cameraPreset(env, 'parked', undefined, { charge_cable: true }), 'parked');
  assert.equal(cameraPreset(env, 'auto', undefined, { charge_cable: true }), 'charging');
  assert.equal(cameraPreset(env, 'auto', undefined, { speed: -1 }), 'drive_reverse');
  assert.equal(cameraPreset(env, 'auto', 'climate', { charge_cable: true }), 'climate');
});
