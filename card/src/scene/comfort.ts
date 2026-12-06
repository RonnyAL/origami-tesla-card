import * as THREE from 'three';
import type { ModelDef, OpacityAtlas } from '../pack';
import type { VehicleState } from '../types';
import { assetUrl, loadObj } from './assets';
import type { SceneOverrides } from './vehicle';

type Windshield = 'front_defrost' | 'rear_defrost';

interface Defroster {
  object: THREE.Group;
  material: THREE.MeshBasicMaterial;
  atlas?: THREE.Texture;
  definition?: OpacityAtlas;
  elapsed: number;
  opacity: number;
  strength: number;
}

/** Authored windshield geometry and the app's seat/steering marker positions come from the pack. */
export class CabinComfort {
  private defrosters = new Map<Windshield, Defroster>();
  private pending = new Set<Windshield>();
  private icons = new Map<THREE.Object3D, { sprite: THREE.Sprite; key: string }>();
  private state: Partial<VehicleState> = {};
  private climateView = false;
  private disposed = false;

  constructor(private model: ModelDef, private overrides: SceneOverrides, private root: THREE.Object3D,
              private nodes: Record<string, THREE.Object3D>, private base: string, private wake?: () => void, private enhanced = false) {}

  setState(state: Partial<VehicleState>) {
    this.state = state;
    for (const kind of ['front_defrost', 'rear_defrost'] as const) {
      const defroster = this.defrosters.get(kind);
      if (!defroster && state[kind] && !this.pending.has(kind)) {
        this.pending.add(kind);
        void this.loadDefroster(kind).catch(e => console.warn('origami-tesla-card: defroster unavailable', e))
          .finally(() => this.pending.delete(kind));
      }
    }
    this.updateIcons();
  }

  setView(active: boolean) {
    this.climateView = active;
    const front = this.defrosters.get('front_defrost');
    if (front) front.material.depthTest = !active;
    this.updateIcons();
  }

  private async loadDefroster(kind: Windshield) {
    const key = this.model.bindings[kind === 'front_defrost' ? 'defrost_front_path' : 'defrost_rear_path'];
    const node = this.overrides.nodes[key];
    if (!node?.mesh) return;
    const parent = !node.parent || node.parent === '.' ? this.root : this.nodes[node.parent] || this.nodes[node.parent.split('/').pop()!];
    if (!parent) return;
    const object = await loadObj(node.mesh, this.base);
    const packMaterial = this.overrides.materials[Object.values(node.materials || {})[0]];
    const rgb = packMaterial?.params?.color;
    const material = new THREE.MeshBasicMaterial({
      color: Array.isArray(rgb) ? new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2],
        this.enhanced ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace) : 0xffffff,
      toneMapped: !this.enhanced,
      transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide,
    });
    const definition = this.model.climate_effects?.[kind];
    let atlas: THREE.Texture | undefined;
    if (definition && Number.isInteger(definition.columns) && definition.columns > 0
        && Number.isInteger(definition.rows) && definition.rows > 0 && definition.duration_s > 0) {
      try {
        atlas = await new THREE.TextureLoader().loadAsync(assetUrl(definition.atlas, this.base));
        atlas.generateMipmaps = false;
        atlas.minFilter = THREE.LinearFilter;
        atlas.repeat.set(1 / definition.columns, 1 / definition.rows);
        atlas.offset.y = 1 - atlas.repeat.y;
        material.alphaMap = atlas;
        material.opacity = 1;
      } catch (error) { console.warn('origami-tesla-card: windshield opacity atlas unavailable', error); }
    }
    object.traverse(child => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const original of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) original.dispose();
      mesh.material = material;
      mesh.renderOrder = 4;
    });
    if (this.disposed) {
      object.traverse(child => (child as THREE.Mesh).geometry?.dispose());
      material.dispose(); atlas?.dispose();
      return;
    }
    if (node.matrix) object.applyMatrix4(new THREE.Matrix4().fromArray(node.matrix));
    material.depthTest = kind !== 'front_defrost' || !this.climateView;
    object.name = kind;
    object.visible = false;
    const strength = material.opacity;
    material.opacity = 0;
    parent.add(object);
    this.defrosters.set(kind, { object, material, atlas, definition, elapsed: 0, opacity: 0, strength });
    this.wake?.();
  }

  advance(dt: number) {
    let busy = false;
    for (const [kind, effect] of this.defrosters) {
      const target = this.state[kind] ? 1 : 0;
      const step = dt * 5;
      effect.opacity += THREE.MathUtils.clamp(target - effect.opacity, -step, step);
      effect.object.visible = effect.opacity > 0;
      effect.material.opacity = effect.strength * effect.opacity;
      if (effect.opacity !== target) busy = true;
    }
    const defroster = this.defrosters.get('front_defrost');
    if (!defroster?.object.visible || !defroster.atlas || !defroster.definition) return busy;
    const { definition, atlas } = defroster;
    const frames = definition.columns * definition.rows;
    if (frames < 2) return busy;
    defroster.elapsed = (defroster.elapsed + dt) % definition.duration_s;
    const i = Math.floor(frames * defroster.elapsed / definition.duration_s);
    atlas.offset.set((i % definition.columns) * atlas.repeat.x, 1 - (Math.floor(i / definition.columns) + 1) * atlas.repeat.y);
    return true;
  }

  private updateIcons() {
    const s = this.state;
    const ventilated = this.model.climate_effects?.ventilated_front_seats === true;
    const seats = {
      seat_row1l: [s.seat_heat_fl, ventilated ? s.seat_vent_fl : 0, s.seat_auto_fl],
      seat_row1r: [s.seat_heat_fr, ventilated ? s.seat_vent_fr : 0, s.seat_auto_fr],
      seat_row2l: [s.seat_heat_rl, 0, false], seat_row2m: [s.seat_heat_rc, 0, false], seat_row2r: [s.seat_heat_rr, 0, false],
      steering_wheel: [s.steering_heat, 0, s.steering_auto],
    } as const;
    for (const marker of this.model.markers || []) {
      if (!Object.prototype.hasOwnProperty.call(seats, marker.name)) continue;
      const anchor = this.nodes[marker.node];
      if (!anchor) continue;
      let shown = true;
      for (let object: THREE.Object3D | null = anchor; object && object !== this.root; object = object.parent) {
        if (!object.visible) { shown = false; break; }
      }
      if (!shown) continue;
      const [heat, vent, auto] = seats[marker.name as keyof typeof seats];
      const temp = marker.name === 'seat_row1r' ? s.right_temperature : '';
      let icon = this.icons.get(anchor);
      if (!this.climateView || !(heat || vent || auto || temp)) {
        if (icon) icon.sprite.visible = false;
        continue;
      }
      const key = [heat, vent, auto, temp].join('/');
      if (!icon) {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false }));
        sprite.renderOrder = 6;
        sprite.scale.set(0.35, 0.35, 1);
        anchor.add(sprite);
        this.icons.set(anchor, icon = { sprite, key: '' });
      }
      icon.sprite.visible = true;
      if (key === icon.key) continue;
      icon.key = key;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 96;
      const g = canvas.getContext('2d')!;
      g.fillStyle = 'rgba(20,25,29,0.84)';
      g.beginPath(); g.arc(48, 48, 45, 0, Math.PI * 2); g.fill();
      const level = vent || heat || 0;
      const caption = [auto ? 'A' : '', temp].filter(Boolean).join(' ');
      const mid = caption && level ? 39 : 47;
      g.lineWidth = 6; g.lineCap = 'round';
      g.strokeStyle = vent ? '#7edaff' : '#ff9a76';
      for (let i = 0; i < level; i++) {
        const x = 48 + (i - (level - 1) / 2) * 13;
        g.beginPath();
        if (vent) { g.moveTo(x - 3, mid - 13); g.lineTo(x + 3, mid + 13); }
        else { g.moveTo(x, mid + 14); g.bezierCurveTo(x + 13, mid, x - 13, mid, x, mid - 14); }
        g.stroke();
      }
      if (caption) {
        g.font = 'bold ' + (caption.length > 4 ? 21 : 26) + 'px sans-serif';
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'white';
        g.fillText(caption, 48, level ? 71 : 48, 77);
      }
      const mat = icon.sprite.material;
      mat.map?.dispose();
      mat.map = new THREE.CanvasTexture(canvas);
      if (this.enhanced) { mat.map.colorSpace = THREE.SRGBColorSpace; mat.toneMapped = false; }
      mat.needsUpdate = true;
    }
  }

  dispose() {
    this.disposed = true;
    for (const { material, atlas } of this.defrosters.values()) { material.dispose(); atlas?.dispose(); }
    for (const { sprite } of this.icons.values()) { sprite.material.map?.dispose(); sprite.material.dispose(); sprite.removeFromParent(); }
  }
}
