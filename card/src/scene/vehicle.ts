import { CabinComfort } from './comfort';
import * as THREE from 'three';
import { fetchJson, loadGltf, loadObj, yieldToBrowser } from './assets';
import { CabinAirflow } from './airflow';
import { CAMERA_TRANSITION, cameraEase } from './camera';
import { MaterialFactory, type MaterialDesc } from './materials';
import { resolveCable, resolveWheel, type CableDef, type LightGroup, type ModelDef, type PackManifest } from '../pack';
import type { ChargingState } from '../types';

/** `*.overrides.json` written by tesla-view-extractor for a Godot scene */
export interface SceneOverrides {
  root?: { name?: string; matrix?: number[] | null };
  nodes: Record<string, { parent?: string | null; type?: string; visible?: boolean; matrix?: number[]; mesh?: string; materials?: Record<string, string> }>;
  materials: Record<string, MaterialDesc>;
  materials_by_name?: Record<string, string>;
}
interface AnimKey { time: number; position?: number[]; quaternion?: number[]; scale?: number[] }
interface AnimJson { name: string; length: number; tracks: { nodePath: string; keys: AnimKey[] }[] }

const meshesOf = (o: THREE.Object3D): THREE.Mesh[] => (o as THREE.Mesh).isMesh ? [o as THREE.Mesh] : o.children.filter(c => (c as THREE.Mesh).isMesh) as THREE.Mesh[];

/** Loads a Godot scene GLB and applies its overrides (transforms, visibility, per-surface materials). */
export function applyOverrides(root: THREE.Object3D, ov: SceneOverrides, byName: Record<string, THREE.Object3D>, factory: MaterialFactory, wheel = false) {
  root.traverse(object => { if (object.name) byName[object.name] = object; });
  root.traverse(object => {
    // GLTFLoader preserves the authored name in userData when sanitizing it for animation bindings.
    const authoredName = object.userData.name;
    if (typeof authoredName === 'string' && authoredName) byName[authoredName] = object;
  });
  const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
  const overridden = new Set<THREE.Mesh>();
  for (const [name, n] of Object.entries(ov.nodes)) {
    const o = byName[name]; if (!o) continue;
    if (n.matrix) { new THREE.Matrix4().fromArray(n.matrix).decompose(pos, quat, scl); o.position.copy(pos); o.quaternion.copy(quat); o.scale.copy(scl); }
    if (n.visible !== undefined) o.visible = n.visible;
    if (n.materials) {
      const ms = meshesOf(o);
      for (const [slot, key] of Object.entries(n.materials)) {
        const mesh = ms[+slot]; if (!mesh) continue;
        mesh.material = factory.build(ov.materials[key], key, wheel); mesh.renderOrder = (mesh.material as any).userData.renderPriority; overridden.add(mesh);
      }
    }
  }
  if (ov.materials_by_name) root.traverse(o => {      // importer materials for surfaces the .tscn leaves alone
    const mesh = o as THREE.Mesh; if (!mesh.isMesh || overridden.has(mesh)) return;
    const key = ov.materials_by_name![(mesh.material as THREE.Material).name]; if (!key) return;
    mesh.material = factory.build(ov.materials[key], key, wheel); mesh.renderOrder = (mesh.material as any).userData.renderPriority;
  });
}

/** Nodes that exist only in the .tscn (the app's Marker hotspots, Spatials group, corner Position3Ds…) are not in the
 *  GLB: create them with their .tscn transform under the right parent so they can be used as 3D anchors. */
export function createTscnNodes(ov: SceneOverrides, glbRoot: THREE.Object3D, byName: Record<string, THREE.Object3D>, requiredAnchors = new Set<string>()) {
  const ensure = (name: string): THREE.Object3D | null => {
    if (byName[name]) return byName[name];
    const v = ov.nodes[name]; if (!v) return null;
    const parent = (!v.parent || v.parent === '.') ? glbRoot : ensure(v.parent.split('/').pop()!) || glbRoot;
    const o = new THREE.Object3D(); o.name = name;
    if (v.matrix) new THREE.Matrix4().fromArray(v.matrix).decompose(o.position, o.quaternion, o.scale);
    parent.add(o); byName[name] = o; return o;
  };
  for (const [name, v] of Object.entries(ov.nodes)) if (!byName[name] && (v.matrix || requiredAnchors.has(name)) && /^(Spatial|Position3D)$/.test(v.type || '')) ensure(name);
}

/** Match authored surface slots across OBJ objects and their per-material draw groups. */
export function assignObjSurfaces(root: THREE.Object3D, slots: Record<string, string>,
                                  materialFor: (key: string) => THREE.Material | undefined) {
  let slot = 0;
  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(original => materialFor(slots[slot++]) ?? original);
    } else {
      mesh.material = materialFor(slots[slot++]) ?? mesh.material;
    }
  });
}

/** Instantiates an .obj-based Godot scene (brakes, charge cable) from its overrides JSON. */
async function loadObjScene(ov: SceneOverrides, factory: MaterialFactory, base: string, materialFor?: (node: string, key: string, desc: MaterialDesc) => THREE.Material | undefined) {
  const root = new THREE.Group(); const byName: Record<string, THREE.Object3D> = {};
  const names = Object.keys(ov.nodes).sort((a, b) => (ov.nodes[a].parent || '').split('/').length - (ov.nodes[b].parent || '').split('/').length);
  const objects = await Promise.all(names.map(async name => {
    const mesh = ov.nodes[name].mesh;
    return mesh ? loadObj(mesh, base) : new THREE.Object3D();
  }));
  for (const [index, name] of names.entries()) {
    const v = ov.nodes[name];
    const parent = (!v.parent || v.parent === '.') ? root : byName[v.parent.split('/').pop()!] || root;
    const o = objects[index];
    o.name = name;
    if (v.mesh && v.materials) {
      assignObjSurfaces(o, v.materials, key => {
        const desc = ov.materials[key];
        return desc ? materialFor?.(name, key, desc) ?? factory.build(desc, key) : undefined;
      });
    }
    if (v.matrix) new THREE.Matrix4().fromArray(v.matrix).decompose(o.position, o.quaternion, o.scale);
    if (v.visible !== undefined) o.visible = v.visible;
    parent.add(o); byName[name] = o;
  }
  return { root, byName };
}

/** three.js port of mobile/materials/PowerflowSingle.shader: travelling pulse of emission along the cable's U. */
export class FlowMaterial extends THREE.MeshStandardMaterial {
  flow = { uFlowState: { value: 0 }, uFlowColor: { value: new THREE.Color(0.18, 0.8, 0.44) }, uTime: { value: 0 },
           uPulseLength: { value: 1.5 }, uPulseFreq: { value: 1.5 }, uSnakeFraction: { value: 1.0 }, uSnakeExponent: { value: 2.0 } };
  constructor(bc: THREE.Texture | null, roughness: THREE.Texture | null, params: Record<string, any> = {}) {
    super({ map: bc, roughnessMap: roughness, roughness: 1, metalness: 0 });
    if (typeof params.pulse_length === 'number') this.flow.uPulseLength.value = params.pulse_length;
    if (typeof params.pulse_frequency === 'number') this.flow.uPulseFreq.value = params.pulse_frequency;
    if (typeof params.snake_fraction === 'number') this.flow.uSnakeFraction.value = params.snake_fraction;
    if (typeof params.snake_exponent === 'number') this.flow.uSnakeExponent.value = params.snake_exponent;
    this.customProgramCacheKey = () => 'origami-tesla-flow';
    this.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.flow);
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'varying vec2 vFlowUv;\nvoid main() {')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n vFlowUv = uv;');
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `uniform int uFlowState; uniform vec3 uFlowColor; uniform float uTime, uPulseLength, uPulseFreq, uSnakeFraction, uSnakeExponent;
varying vec2 vFlowUv;
void main() {`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { float t = uTime / uPulseFreq; float flow = 0.0;
    if (uFlowState == 1) flow = pow(max(1.0 - fract(t - vFlowUv.x / uPulseLength) / uSnakeFraction, 0.0), uSnakeExponent);
    if (uFlowState == 5) flow = pow(max(1.0 - fract(t + vFlowUv.x / uPulseLength) / uSnakeFraction, 0.0), uSnakeExponent);
    if (uFlowState == 1 || uFlowState == 5) { diffuseColor.rgb *= (1.0 - flow) * 0.2; totalEmissiveRadiance += uFlowColor * flow; }
    else if (uFlowState == 2) { diffuseColor.rgb *= 0.2; totalEmissiveRadiance += uFlowColor * abs(sin(3.14159265 * t)) * 0.7; }
    else if (uFlowState == 3) { diffuseColor.rgb *= 0.2; totalEmissiveRadiance += uFlowColor * 0.5; }
    else { diffuseColor.rgb *= 0.2; } }`);
    };
  }
}

interface Player { t: number; dir: number; json: AnimJson }

export interface LoadOptions {
  manifest: PackManifest; modelId: string; base: string; factory: MaterialFactory;
  performance?: boolean; rhd?: boolean; plate?: 'eu' | 'us'; seats7?: boolean; wheels?: string | null; cable?: string;
  onVisualChange?: () => void;
}

export class Vehicle {
  root!: THREE.Group;                 // GLTF scene
  glbRoot!: THREE.Object3D;           // GODOT_single_root node
  nodes: Record<string, THREE.Object3D> = {};
  lights: Record<string, LightGroup>;
  anims: Record<string, AnimJson> = {};
  wheelName: string | null = null;
  wheelAsset?: { internal: string; path?: string };
  private players: Record<string, Player> = {};
  private lightState: Record<string, boolean> = {};
  private wheelSpinners: { group: THREE.Group; axis: THREE.Vector3 }[] = [];
  private wheelSpin = 0;
  private spinTarget = 0;
  private readonly animPosition = new THREE.Vector3();
  private readonly animOtherPosition = new THREE.Vector3();
  private readonly animRotation = new THREE.Quaternion();
  private readonly animOtherRotation = new THREE.Quaternion();
  private airflow?: CabinAirflow;
  private airflowPending?: Promise<void>;
  comfort?: CabinComfort;
  private fanStrength = 1;
  private blinkTime = 0;
  private blinkOn = true;
  private climateActive = false;
  private climateHeating = false;
  private climateView = false;
  private vents: { parent: THREE.Object3D; matrix?: number[]; width: number; height: number }[] = [];
  private roof: { material: THREE.Material; opacity: number; transparent: boolean; depthWrite: boolean; visible: boolean }[] = [];
  private roofOpacity = 1;
  private roofFade?: { from: number; to: number; elapsed: number };
  private bodyBounds = new THREE.Box3();
  private climateSections: THREE.Box3[] = [];
  private closureBounds = new Map<string, THREE.Box3>();
  framingRevision = 0;
  private disposed = false;
  cable?: { group: THREE.Group; flow: FlowMaterial; state: ChargingState };
  private cablePending?: Promise<void>;
  private cableDef: CableDef | null;
  private cablePlugged = false;
  private chargingState: ChargingState = 'unknown';

  constructor(public readonly def: ModelDef, public readonly manifest: PackManifest, public readonly base: string,
              public readonly factory: MaterialFactory, private readonly opts: LoadOptions) {
    this.lights = opts.plate === 'eu' && def.lights_eu ? def.lights_eu : def.lights;
    this.cableDef = resolveCable(manifest, opts.cable, opts.plate);
  }

  static async load(opts: LoadOptions) {
    const def = opts.manifest.models[opts.modelId];
    if (!def) throw new Error(`model ${opts.modelId} is not in this asset pack`);
    if (def.kind !== 'glb' || !def.glb) throw new Error(`${def.name}: only GLB-based vehicles are supported by this card version`);
    const v = new Vehicle(def, opts.manifest, opts.base, opts.factory, opts);
    const [gltf, ov] = await Promise.all([loadGltf(def.glb, opts.base), fetchJson<SceneOverrides>(def.overrides, opts.base)]);
    await yieldToBrowser();
    v.root = gltf.scene; v.glbRoot = v.root.children[0] || v.root;
    applyOverrides(v.root, ov, v.nodes, opts.factory);
    if (ov.root?.matrix) {
      new THREE.Matrix4().fromArray(ov.root.matrix).decompose(v.glbRoot.position, v.glbRoot.quaternion, v.glbRoot.scale);
    }
    if (ov.root?.name) v.nodes[ov.root.name] = v.glbRoot;
    createTscnNodes(ov, v.glbRoot, v.nodes, new Set(def.markers?.map(marker => marker.node)));
    v.setVisible(def.show, true); v.setVisible(def.hide, false);
    const variant = (name: string) => { const vr = def.variants?.[name]; if (vr) { v.setVisible(vr.show, true); v.setVisible(vr.hide, false); } return !!vr; };
    if (opts.performance) variant('performance');
    if (opts.rhd) variant('rhd');
    if (!variant(opts.plate === 'us' ? 'plate_us' : 'plate_eu')) { v.setVisible(['Plate_EU'], opts.plate !== 'us'); v.setVisible(['Plate_US'], opts.plate === 'us'); }
    if (opts.seats7) variant('seats_7');
    v.prepareClimate(ov);
    v.comfort = new CabinComfort(def, ov, v.glbRoot, v.nodes, opts.base, opts.onVisualChange, opts.factory.enhanced);
    const parts = await Promise.allSettled([v.loadWheels(opts.wheels), v.loadBrakes(!!opts.performance), v.loadAnimations()]);
    const failure = parts.find(part => part.status === 'rejected');
    if (failure?.status === 'rejected') {
      v.dispose();
      throw failure.reason;
    }
    for (const group of Object.values(v.lights)) { group.on.forEach(n => v.setVisible([n], false)); (group.off || []).forEach(n => v.setVisible([n], true)); }
    v.root.updateMatrixWorld(true);
    v.measureVisible(v.root, v.bodyBounds);
    await v.measureClimateSections();
    return v;
  }

  get inspectionCenter() {
    return this.bodyBounds.getCenter(new THREE.Vector3());
  }

  get climateFramingBounds() {
    return [...this.climateSections, ...this.closureBounds.values()];
  }

  // A single box places the bumper and mirrors at roof height. Thin horizontal sections
  // bound the actual silhouette of a top-down perspective across different vehicle shapes.
  private async measureClimateSections() {
    const slices = Array.from({ length: 12 }, () => new THREE.Box3());
    const meshes: THREE.Mesh[] = [];
    this.root.traverseVisible(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry.attributes.position) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (materials.some(material => material.visible && material.blending !== THREE.AdditiveBlending
        && !(material.transparent && !material.depthWrite && (material as THREE.MeshBasicMaterial).isMeshBasicMaterial))) meshes.push(mesh);
    });
    const point = new THREE.Vector3();
    const height = Math.max(0.01, this.bodyBounds.max.y - this.bodyBounds.min.y);
    let deadline = performance.now() + 5;
    for (const mesh of meshes) {
      const vertices = mesh.geometry.attributes.position;
      for (let i = 0; i < vertices.count; i++) {
        point.fromBufferAttribute(vertices, i).applyMatrix4(mesh.matrixWorld);
        const row = Math.floor((point.y - this.bodyBounds.min.y) / height * slices.length);
        slices[THREE.MathUtils.clamp(row, 0, slices.length - 1)].expandByPoint(point);
        if ((i & 511) === 0 && performance.now() >= deadline) {
          await yieldToBrowser();
          deadline = performance.now() + 5;
        }
      }
    }
    this.climateSections = slices.filter(slice => !slice.isEmpty());
  }

  get framingBounds() {
    const bounds = this.bodyBounds.clone();
    for (const closure of this.closureBounds.values()) bounds.union(closure);
    return bounds;
  }

  private measureVisible(root: THREE.Object3D, bounds: THREE.Box3) {
    const box = new THREE.Box3();
    root.traverseVisible(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry.attributes.position) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (materials.every(material => material.blending === THREE.AdditiveBlending)) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingBox) return;
      box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      // The contact shadow is a flat, blended plane. Its transparent margins are outside the vehicle's silhouette.
      const flat = box.max.y - box.min.y < 0.02;
      if (flat && materials.every(material => (material as THREE.MeshBasicMaterial).isMeshBasicMaterial
        && material.transparent && !material.depthWrite)) return;
      bounds.union(box);
    });
  }

  private measureClosure(json: AnimJson) {
    const nodes = new Set(json.tracks.map(track => this.nodes[track.nodePath.split('/').pop()!]).filter(Boolean));
    const saved = Array.from(nodes, node => ({
      node, position: node.position.clone(), rotation: node.quaternion.clone(), scale: node.scale.clone(),
    }));
    const bounds = new THREE.Box3();
    for (const fraction of [0, 0.5, 1]) {
      this.applyAnim(json, json.length * fraction);
      for (const node of nodes) {
        node.updateWorldMatrix(true, true);
        this.measureVisible(node, bounds);
      }
    }
    for (const { node, position, rotation, scale } of saved) {
      node.position.copy(position); node.quaternion.copy(rotation); node.scale.copy(scale);
    }
    this.root.updateMatrixWorld(true);
    return bounds;
  }

  setVisible(names: string[], on: boolean) { for (const n of names) if (this.nodes[n]) this.nodes[n].visible = on; }

  private async loadWheels(want?: string | null) {
    const pick = resolveWheel(this.manifest, this.def, want);
    if (!pick) { console.warn('origami-tesla-card: asset pack has no usable wheel'); return; }
    const w = pick.def;
    let scene: THREE.Object3D;
    if (w.kind === 'glb' && w.glb) {
      const [gltf, ov] = await Promise.all([loadGltf(w.glb, this.base), w.overrides ? fetchJson<SceneOverrides>(w.overrides, this.base).catch(() => null) : Promise.resolve(null)]);
      scene = gltf.scene;
      if (ov) {
        const byName: Record<string, THREE.Object3D> = {};
        applyOverrides(scene, ov, byName, this.factory, true);
        // the .tscn overrides the single mesh child by its Godot name; GDRE renames it in the GLB (e.g. GeminiDark → GeminiDark2)
        const mesh = scene.getObjectByProperty('isMesh', true) as THREE.Mesh | undefined;
        const slots = (Object.values(ov.nodes) as SceneOverrides['nodes'][string][]).find(n => n.materials)?.materials;
        if (mesh && slots) { const ms = meshesOf(mesh.parent!.children.length > 1 ? mesh.parent! : mesh); for (const [slot, key] of Object.entries(slots)) if (ms[+slot] && ov.materials[key]) ms[+slot].material = this.factory.build(ov.materials[key], key, true); }
      }
    } else if (w.kind === 'obj' && w.overrides) {
      const overrides = await fetchJson<SceneOverrides>(w.overrides, this.base);
      scene = (await loadObjScene(overrides, this.factory, this.base, (_, key, desc) =>
        this.factory.build(desc, key, true))).root;
    } else return;
    this.wheelName = pick.name;
    this.wheelAsset = { internal: w.internal, path: w.glb ?? w.overrides ?? undefined };
    if (w.root_matrix) new THREE.Matrix4().fromArray(w.root_matrix).decompose(scene.position, scene.quaternion, scene.scale);
    const pivots = (this.def.pivots.wheels || []).map(name => this.nodes[name]);
    for (const [i, pivot] of pivots.entries()) {
      if (!pivot) continue;
      const group = new THREE.Group();
      group.add(scene.clone(true));
      pivot.add(group);
      const left = pivots[i - (i % 2)], right = pivots[i - (i % 2) + 1];
      if (left && right) {
        const axis = left.getWorldPosition(new THREE.Vector3()).sub(right.getWorldPosition(new THREE.Vector3()));
        if (axis.lengthSq() > 0) this.wheelSpinners.push({ group, axis: axis.transformDirection(pivot.matrixWorld.clone().invert()) });
      }
    }
  }

  private async loadBrakes(performance: boolean) {
    const sets = this.def.brakes || {};
    const set = (performance && sets.performance) || sets[this.def.brakes_default || 'standard'] || Object.values(sets)[0];
    if (!set) return;
    const pivots = this.def.pivots.brakes || [];
    const [f, r] = await Promise.all([set.front, set.rear].map(async path => path
      ? (await loadObjScene(await fetchJson<SceneOverrides>(path, this.base), this.factory, this.base)).root : null));
    for (const [i, pivot] of pivots.entries()) {
      const axle = i < 2 ? f : r;
      const p = this.nodes[pivot]; if (axle && p) { p.add(axle.clone(true)); p.visible = true; }
    }
  }

  setDrive(speed: number, animate: boolean) {
    const speedLimit = 60 * 0.44704; // 60 mph in m/s
    this.spinTarget = THREE.MathUtils.clamp(speed / speedLimit, -1, 1) * THREE.MathUtils.degToRad(1000);
    if (!animate) this.wheelSpin = this.spinTarget;
  }

  private prepareClimate(ov: SceneOverrides) {
    const airflow = this.def.airflow;
    if (!airflow) return;
    for (const surface of airflow.surfaces) {
      const node = ov.nodes[surface.node];
      if (!node) continue;
      const parent = !node.parent || node.parent === '.' ? this.glbRoot : this.nodes[node.parent.split('/').pop()!];
      if (parent) this.vents.push({ parent, matrix: node.matrix, width: surface.width, height: surface.height });
    }
    if (!airflow.roof_materials?.length) return;
    const keys = new Set(airflow.roof_materials);
    const roof = new Set<THREE.Material>();
    this.root.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (keys.has(material.userData.packMaterial)) roof.add(material);
      }
    });
    this.roof = Array.from(roof, material => ({
      material, opacity: material.opacity, transparent: material.transparent,
      depthWrite: material.depthWrite, visible: material.visible,
    }));
  }

  setClimate(active: boolean, heating = false, fanStrength = 1) {
    this.fanStrength = fanStrength;
    this.climateActive = active;
    this.climateHeating = heating;
    if (this.airflow) {
      this.airflow.visible = active;
      this.airflow.setAppearance(heating, this.climateView);
    }
    const def = this.def.airflow;
    if (!active || !def || !this.vents.length || this.airflow || this.airflowPending) return;
    this.airflowPending = CabinAirflow.load(def, this.base).then(effect => {
      if (this.disposed) { effect.dispose(); return; }
      for (const { parent, matrix, width, height } of this.vents) effect.addSurface(parent, matrix, width, height);
      effect.visible = this.climateActive;
      effect.setAppearance(this.climateHeating, this.climateView);
      this.airflow = effect;
      this.opts.onVisualChange?.();
    }).catch(error => console.warn('origami-tesla-card: could not load cabin airflow', error))
      .finally(() => { this.airflowPending = undefined; });
  }

  setClimateView(active: boolean) {
    this.climateView = active;
    this.comfort?.setView(active);
    this.airflow?.setAppearance(this.climateHeating, active);
  }

  setRoofCutaway(active: boolean, animate: boolean) {
    if (!this.roof.length) return;
    const to = active ? 0 : 1;
    if (animate && this.roofOpacity !== to) this.roofFade = { from: this.roofOpacity, to, elapsed: 0 };
    else { this.roofFade = undefined; this.applyRoofOpacity(to); }
  }

  private applyRoofOpacity(factor: number) {
    this.roofOpacity = factor;
    for (const { material, opacity, transparent, depthWrite, visible } of this.roof) {
      material.opacity = opacity * factor;
      const blended = transparent || factor < 1;
      if (material.transparent !== blended) {
        material.transparent = blended;
        material.needsUpdate = true;
      }
      material.depthWrite = depthWrite && factor === 1;
      material.visible = visible && factor > 0;
    }
  }

  private async loadAnimations() {
    const names = [...new Set(Object.values(this.def.closures || {}).flat())];
    await Promise.all(names.map(async n => {
      const path = this.def.animations?.[n]; if (!path) return;
      try { this.anims[n] = await fetchJson<AnimJson>(path, this.base); } catch (e) { console.warn(`origami-tesla-card: animation ${n} failed`, e); }
    }));
  }

  // ---------- closures ----------
  /** open/close a closure; animate=false seeks to the end state immediately (initial sync) */
  setClosure(channel: string, open: boolean, animate = true) {
    for (const name of this.def.closures?.[channel] || []) {
      const json = this.anims[name]; if (!json) continue;
      const p = this.players[name] || (this.players[name] = { t: 0, dir: 0, json });
      if (open && !this.closureBounds.has(name)) {
        this.closureBounds.set(name, this.measureClosure(json));
        this.framingRevision++;
      }
      if (animate) p.dir = open ? 1 : -1;
      else {
        p.t = open ? json.length : 0; p.dir = 0; this.applyAnim(json, p.t);
        if (!open && this.closureBounds.delete(name)) this.framingRevision++;
      }
    }
  }
  hasClosure(channel: string) { return (this.def.closures?.[channel] || []).some(n => this.anims[n]); }

  private applyAnim(j: AnimJson, t: number) {
    const P = this.animPosition, Q = this.animRotation, P2 = this.animOtherPosition, Q2 = this.animOtherRotation;
    for (const tr of j.tracks) {
      const node = this.nodes[tr.nodePath.split('/').pop()!]; if (!node || !tr.keys.length) continue;
      const k = tr.keys; let a: AnimKey, b: AnimKey, f = 0;
      if (t <= k[0].time) a = b = k[0]; else if (t >= k[k.length - 1].time) a = b = k[k.length - 1];
      else { let i = 1; while (k[i].time < t) i++; a = k[i - 1]; b = k[i]; f = (t - a.time) / (b.time - a.time); }
      if (a.position && b.position) node.position.copy(P.fromArray(a.position).lerp(P2.fromArray(b.position), f));
      if (a.quaternion && b.quaternion) node.quaternion.copy(Q.fromArray(a.quaternion).slerp(Q2.fromArray(b.quaternion), f));
      if (a.scale && b.scale) node.scale.copy(P.fromArray(a.scale).lerp(P2.fromArray(b.scale), f));
    }
  }

  // ---------- lights ----------
  setLights(states: Record<string, boolean>) {
    if (states.turn_l !== this.lightState.turn_l || states.turn_r !== this.lightState.turn_r) {
      this.blinkTime = 0; this.blinkOn = true;
    }
    Object.assign(this.lightState, states);
    this.applyLights();
  }
  private applyLights() {
    const on = new Set<string>(), offHide = new Set<string>();
    for (const [name, g] of Object.entries(this.lights)) {
      const lit = name === 'headlights' ? this.lightState.headlights || (!this.lights.high_beams && this.lightState.high_beams)
        : this.lightState[name];
      if (lit && (this.blinkOn || (name !== 'turn_l' && name !== 'turn_r'))) { g.on.forEach(n => on.add(n)); (g.off || []).forEach(n => offHide.add(n)); }
    }
    for (const g of Object.values(this.lights)) { g.on.forEach(n => this.setVisible([n], on.has(n))); (g.off || []).forEach(n => this.setVisible([n], !offHide.has(n))); }
  }
  // ---------- charge cable ----------
  /** A pending cable load always applies the most recent plug and charging states. */
  setCable(plugged: boolean, state: ChargingState) {
    this.cablePlugged = plugged;
    this.chargingState = state;
    if (!this.cable && plugged && this.cableDef && !this.cablePending) {
      this.cablePending = this.loadCable(this.cableDef).then(() => {
        this.applyCable();
        this.opts.onVisualChange?.();
      }).catch(error => console.warn('origami-tesla-card: cable failed to load', error)).finally(() => {
        this.cablePending = undefined;
      });
    } else {
      this.applyCable();
    }
  }

  private applyCable() {
    if (!this.cable) return;
    this.cable.group.visible = this.cablePlugged;
    if (!this.cablePlugged) {
      this.cable.state = 'disconnected';
      return;
    }
    const state = this.chargingState;
    this.cable.state = state;
    const f = this.cable.flow.flow;
    // port LED colours: green flowing while charging, solid green when complete, amber pulse when stopped / no power
    const space = this.factory.enhanced ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;
    if (state === 'charging') { f.uFlowState.value = 1; f.uFlowColor.value.setRGB(0.18, 0.8, 0.44, space); }
    else if (state === 'complete') { f.uFlowState.value = 3; f.uFlowColor.value.setRGB(0.18, 0.8, 0.44, space); }
    else if (state === 'stopped') { f.uFlowState.value = 2; f.uFlowColor.value.setRGB(1.0, 0.69, 0.0, space); }
    else { f.uFlowState.value = 0; }
  }
  private async loadCable(cable: CableDef) {
    const ov = await fetchJson<SceneOverrides>(cable.overrides, this.base);
    if (this.disposed) return;
    const T = this.factory.textures;
    // the flow node's PowerflowSingle ShaderMaterial carries the textures as params
    const flowNode = cable.flow_node && ov.nodes[cable.flow_node];
    const flowKey = flowNode?.materials ? Object.values(flowNode.materials)[0] : undefined;
    const desc = flowKey ? ov.materials[flowKey] : undefined;
    const bc = desc?.params?.texture_bc, mra = desc?.params?.texture_mra;
    const flow = new FlowMaterial(bc ? T.texture(bc, { color: true }) : null, mra ? T.packed(mra, 1, 1) : null, desc?.params || {});
    flow.transparent = true;
    const { root } = await loadObjScene(ov, this.factory, this.base, (node) => node === cable.flow_node ? flow : undefined);
    if (this.disposed) { this.disposeGeometry(root); flow.dispose(); return; }
    root.name = 'ChargeCable';
    ((this.def.pivots.charge_port && this.nodes[this.def.pivots.charge_port]) || this.glbRoot).add(root);
    this.cable = { group: root, flow, state: 'unknown' };
  }

  /** advance animations; returns true while something is still moving (caller keeps rendering) */
  update(dt: number): boolean {
    let busy = false;
    if (this.wheelSpinners.length && (this.wheelSpin || this.spinTarget)) {
      const damping = 9;
      const decay = Math.exp(-damping * dt);
      const excess = this.wheelSpin - this.spinTarget;
      this.wheelSpin = this.spinTarget + excess * decay;
      if (Math.abs(this.wheelSpin - this.spinTarget) < 0.02) this.wheelSpin = this.spinTarget;
      const angle = this.spinTarget * dt + excess * (1 - decay) / damping;
      // Cap visible advance at low sampling rates to avoid spokes appearing to roll backwards.
      const step = THREE.MathUtils.clamp(angle, -0.15, 0.15);
      for (const { group, axis } of this.wheelSpinners) group.rotateOnAxis(axis, step);
      busy = this.wheelSpin !== 0 || this.spinTarget !== 0;
    }
    if (this.airflow && this.climateActive) { this.airflow.update(dt * (0.45 + 0.55 * this.fanStrength)); busy = true; }
    if (this.comfort?.advance(dt)) busy = true;
    if ((this.lightState.turn_l && this.lights.turn_l?.on?.length) || (this.lightState.turn_r && this.lights.turn_r?.on?.length)) {
      this.blinkTime = (this.blinkTime + dt) % 0.8;
      const visible = this.blinkTime < 0.4;
      if (visible !== this.blinkOn) { this.blinkOn = visible; this.applyLights(); }
      busy = true;
    }
    if (this.roofFade) {
      const fade = this.roofFade;
      fade.elapsed += dt;
      const progress = cameraEase(fade.elapsed / CAMERA_TRANSITION);
      this.applyRoofOpacity(THREE.MathUtils.lerp(fade.from, fade.to, progress));
      if (progress === 1) this.roofFade = undefined;
      else busy = true;
    }
    for (const name in this.players) {
      const p = this.players[name];
      if (p.dir === 0) continue;
      p.t = THREE.MathUtils.clamp(p.t + dt * p.dir, 0, p.json.length); this.applyAnim(p.json, p.t);
      if ((p.dir > 0 && p.t >= p.json.length) || (p.dir < 0 && p.t <= 0)) {
        if (p.dir < 0 && this.closureBounds.delete(name)) this.framingRevision++;
        p.dir = 0;
      } else busy = true;
    }
    if (this.cable?.group.visible && (this.cable.state === 'charging' || this.cable.state === 'stopped')) {
      const u = this.cable.flow.flow; u.uTime.value = (u.uTime.value + dt) % u.uPulseFreq.value; busy = true;
    }
    return busy;
  }

  private disposeGeometry(root: THREE.Object3D) {
    const geometries = new Set<THREE.BufferGeometry>();
    root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) geometries.add(m.geometry); });
    for (const geometry of geometries) geometry.dispose();
  }

  dispose() {
    this.disposed = true;
    this.airflow?.dispose();
    this.comfort?.dispose();
    this.cable?.flow.dispose();
    if (this.root) this.disposeGeometry(this.root);
  }
}
