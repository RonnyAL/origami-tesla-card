import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, hmr: false },
  optimizeDeps: { noDiscovery: true }, appType: 'custom' });
after(() => server.close());

test('enhanced is the default and legacy preserves the original framebuffer', async () => {
  const { configureOutput, renderingProfile } = await server.ssrLoadModule('/src/scene/render-profile.ts');
  const renderer = {};
  assert.equal(renderingProfile(undefined), 'enhanced');
  assert.equal(renderingProfile('other'), 'enhanced');
  configureOutput(renderer, renderingProfile('legacy'));
  assert.equal(renderer.outputColorSpace, THREE.LinearSRGBColorSpace);
  assert.equal(renderer.toneMapping, THREE.NoToneMapping);
  configureOutput(renderer, renderingProfile(undefined));
  assert.equal(renderer.outputColorSpace, THREE.SRGBColorSpace);
  assert.equal(renderer.toneMapping, THREE.AgXToneMapping);
});

test('opt-in paint has a separate coat while preserving the pack hue and AO', async () => {
  const { MaterialFactory } = await server.ssrLoadModule('/src/scene/materials.ts');
  const { studioDefaults } = await server.ssrLoadModule('/src/scene/render-profile.ts');
  const ao = new THREE.Texture();
  const textures = { packed: () => ao };
  const paint = { albedo: '#250006', metallic: 0.7, roughness: 0.05 };
  const desc = { kind: 'car_paint', params: { ao: 'ao.png' } };
  const legacy = new MaterialFactory(textures, paint, true).build(desc, 'paint');
  const enhanced = new MaterialFactory(textures, paint, false, studioDefaults).build(desc, 'paint');
  assert.equal(legacy.clearcoat, 0);
  assert.ok(enhanced.clearcoat > 0);
  assert.ok(enhanced.roughness > enhanced.clearcoatRoughness);
  const source = new THREE.Color(paint.albedo);
  assert.ok(Math.abs(source.b / source.r - enhanced.color.b / enhanced.color.r) < 1e-6);
  assert.equal(enhanced.aoMap, ao);
});

test('studio calibration changes paint and ground contact in place', async () => {
  const { MaterialFactory } = await server.ssrLoadModule('/src/scene/materials.ts');
  const { studioDefaults } = await server.ssrLoadModule('/src/scene/render-profile.ts');
  const paint = { albedo: '#16181b', metallic: 0.75, roughness: 0.08 };
  const factory = new MaterialFactory({}, paint, false, studioDefaults);
  const body = factory.build({ kind: 'car_paint' }, 'paint');
  const floor = factory.build({
    kind: 'pbr', name: 'GroundPlane', albedo: [0, 0, 0], alpha: 0.8, unshaded: true,
  }, 'ground');
  const light = factory.build({
    kind: 'pbr', name: 'Headlight projection', albedo: [1, 1, 1], alpha: 0.4, unshaded: true,
  }, 'lamp');
  const previousRoughness = body.roughness;
  factory.calibrate({ ...studioDefaults, shadow: 0.5, clearcoat: 0, roughness: 0.35 });
  assert.equal(factory.build({ kind: 'car_paint' }, 'paint'), body);
  assert.ok(body.roughness > previousRoughness);
  assert.equal(body.clearcoat, 0);
  assert.equal(floor.opacity, 0.4);
  assert.equal(light.opacity, 0.4);
  assert.equal(floor.toneMapped, false);
  factory.dispose();
});
