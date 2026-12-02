import { COMFORT_CHANNELS, LIGHT_CHANNELS } from './ha/visual-signals';
import { LitElement, html, css, type PropertyValues } from 'lit';
import * as THREE from 'three';
import { LightProbeGenerator } from 'three/examples/jsm/lights/LightProbeGenerator.js';
import { ASSETS_ROOT, INDEX_REV, assetUrl, TextureCache, yieldToBrowser } from './scene/assets';
import { CameraMotion, cameraPreset, findCameraPreset, frameCamera } from './scene/camera';
import { CameraInspection } from './scene/inspection';
import { MaterialFactory } from './scene/materials';
import { Vehicle } from './scene/vehicle';
import { PackLoader, resolvePaint, type PackEnvironment, type PackManifest } from './pack';
import { availableState, readBool, readCableConnected, readCharging, readDriveSpeed, readVisualState, resolveEntities } from './ha/channels';
import type { CardConfig, ChannelId, HomeAssistant, VehicleState } from './types';
import './editor';

const DOCS_PACK_URL = 'https://github.com/koenhendriks/tesla-view-extractor/blob/main/docs/asset-pack-format.md';

/*  Everything model-specific (node names, animations, lights, markers) and the app's lighting/camera presets come from
 *  the asset pack manifest; this file only holds behaviour. The app renders in Godot 3.2 GLES2 (gamma-space shading,
 *  no lamps, one studio panorama) – reproduced here with NoToneMapping + LinearSRGB output and raw textures.       */

const DEFAULTS: Partial<CardConfig> = {
  trim: 'premium', plate: 'eu', seats: 5, cable: 'auto', camera: 'parked', aspect_ratio: '2:1',
};
const LOAD_KEYS: (keyof CardConfig)[] = ['model', 'trim', 'paint', 'wheels', 'plate', 'seats', 'cable', 'rhd'];
const CLOSURES = ['frunk', 'trunk', 'door_fl', 'door_fr', 'door_rl', 'door_rr', 'window_fl', 'window_fr', 'window_rl', 'window_rr'] as const;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const CAMERA_REQUEST = 'origami-tesla-camera';
const CAMERA_CHANGED = 'origami-tesla-camera-changed';
const FRAME_FILL: Record<string, number> = { drive: 0.86, drive_reverse: 0.86, charging: 0.86, top_down: 0.78, climate: 0.98 };

interface CameraSelection {
  instanceId: string;
  preset?: string;
  presets: string[];
}
interface CameraRequest {
  instanceId: string;
  preset?: string | null;
  respond?: (selection: CameraSelection) => void;
}

function viewportRatio(value?: string): string {
  const parts = typeof value === 'string' ? value.split(/[:/]/).map(Number) : undefined;
  return parts?.length === 2 && parts.every(n => Number.isFinite(n) && n > 0) ? parts.join(' / ') : '2 / 1';
}

export class OrigamiTeslaCard extends LitElement {
  static styles = css`
    :host { display: block; }
    ha-card { display: block; overflow: hidden; background: transparent; border: 0; box-shadow: none; }
    .wrap { position: relative; width: 100%; height: var(--origami-tesla-height, var(--configured-height, auto));
            aspect-ratio: var(--origami-tesla-aspect-ratio, var(--configured-ratio, 2 / 1)); }
    canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; pointer-events: none; }
    canvas.inspectable { pointer-events: auto; touch-action: pan-y; cursor: grab; }
    canvas.inspectable:active { cursor: grabbing; }
    .msg { position: absolute; left: 12px; bottom: 10px; font: 12px var(--mdc-typography-font-family, system-ui); color: var(--secondary-text-color, #aaa); pointer-events: none; }
    .err { color: var(--error-color, #f66); }
    .nopack { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; text-align: center;
             font: 14px/1.4 var(--mdc-typography-font-family, system-ui); color: var(--primary-text-color, #eee); }
    .nopack b { font-size: 16px; }
    .nopack a { color: var(--primary-color, #03a9f4); }
    .nopack .sub { color: var(--secondary-text-color, #aaa); font-size: 12px; }
  `;

  static getStubConfig() { return {}; }
  static getConfigElement() { return document.createElement('origami-tesla-card-editor'); }

  private _hass!: HomeAssistant;
  private config!: CardConfig;
  private entities: Partial<Record<ChannelId, string>> = {};
  private motionFallback: Partial<Record<ChannelId, string>> = {};
  private appliedState?: Partial<VehicleState>;
  private mappingToken = 0;
  private retryMappingAt = Infinity;
  private message = '';
  private error = '';
  private noPack = false;

  // asset pack
  private packs = new PackLoader(ASSETS_ROOT);
  private packRequest?: Promise<{ manifest: PackManifest; modelId: string; base: string } | null>;
  private manifest?: PackManifest;
  private base = ASSETS_ROOT;
  private envBase?: string;
  private environmentGeneration = 0;
  private environmentTarget?: THREE.WebGLRenderTarget;

  // three.js
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 150);
  private cameraMotion = new CameraMotion(this.camera);
  private inspection?: CameraInspection;
  private activePreset?: string;
  private localPreset?: string;
  private framingRevision = -1;
  private probe?: THREE.LightProbe;
  private vehicle?: Vehicle;
  private factory?: MaterialFactory;
  private wakeUntil = 0;
  private looping = false;
  private intersecting = false;
  private frameId?: number;
  private lastFrameTime?: number;
  private get visible() { return this.isConnected && this.intersecting && !document.hidden; }
  private rendererScheduled = false;
  private size = { width: 0, height: 0 };
  private ro?: ResizeObserver; private io?: IntersectionObserver;
  private loadToken = 0;

  // ---------- Lovelace API ----------
  setConfig(config: CardConfig) {
    if (!config) throw new Error('Invalid configuration');
    const prev = this.config;
    this.config = { ...DEFAULTS, ...config } as CardConfig;
    if (!this.packRequest || prev?.model !== config.model) this.prefetchPack(config.model);
    if (!prev || this.noPack || LOAD_KEYS.some(k => prev[k] !== this.config[k])) void this.loadVehicle();
    if (prev?.instance_id !== this.config.instance_id) this.localPreset = undefined;
    this.syncPreset(true);
    if (this._hass) void this.resolve();
    this.requestUpdate();
  }
  set hass(hass: HomeAssistant) {
    const first = !this._hass; this._hass = hass;
    if (this.config && (first || performance.now() >= this.retryMappingAt)) void this.resolve();
    else this.syncState();
    this.syncPreset(true);
  }
  get hass() { return this._hass; }
  getCardSize() { return 3; }
  getGridOptions() { return { rows: 'auto', columns: 12, min_columns: 6 }; }

  render() {
    const height = Number(this.config?.height);
    const inspect = this.config?.interactive !== false;
    const style = `--configured-ratio:${viewportRatio(this.config?.aspect_ratio)};--configured-height:${Number.isFinite(height) && height > 0 ? `${height}px` : 'auto'}`;
    return html`<ha-card>
      <div class="wrap" style=${style}><canvas class=${inspect ? 'inspectable' : ''} tabindex=${inspect ? 0 : -1}
        aria-hidden=${String(!inspect)} aria-label="Inspect vehicle. Drag to orbit. Focus to zoom with the wheel. Escape to restore."></canvas>
      ${this.noPack ? html`<div class="nopack"><b>No asset pack installed</b>
        <span>Origami Tesla needs the 3D assets from your copy of the Tesla app. Build a pack with
          <a href="https://github.com/koenhendriks/tesla-view-extractor" target="_blank" rel="noopener">tesla-view-extractor</a> and upload it under
          <a href="/config/integrations/integration/origami_tesla">Settings → Devices &amp; services → Origami Tesla → Configure</a>.</span>
        <span class="sub"><a href=${DOCS_PACK_URL} target="_blank" rel="noopener">How it works</a></span></div>` : ''}
      <div class="msg ${this.error ? 'err' : ''}">${this.error || this.message}</div></div></ha-card>`;
  }

  // ---------- lifecycle ----------
  protected firstUpdated() {
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.renderRoot.querySelector('.wrap')!);
    this.io = new IntersectionObserver(entries => {
      this.intersecting = entries.some(entry => entry.isIntersecting);
      this.onVisibility();
    });
    this.io.observe(this);
  }

  private scheduleRenderer() {
    if (this.renderer || this.rendererScheduled) return;
    this.rendererScheduled = true;
    requestAnimationFrame(async () => {
      await yieldToBrowser();
      this.rendererScheduled = false;
      if (!this.visible || !this.isConnected) return;
      try { this.initRenderer(); }
      catch (error) {
        this.error = `Origami Tesla: ${error instanceof Error ? error.message : String(error)}`;
        this.requestUpdate();
      }
    });
  }

  private initRenderer() {
    const canvas = this.renderRoot.querySelector('canvas') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;      // GLES2: framebuffer written as-is
    this.resize();
    if (this.config) void this.loadVehicle();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.intersecting = false;
    this.suspendFrames();
    this.inspection?.dispose();
    this.inspection = undefined;
    window.removeEventListener(CAMERA_REQUEST, this.onCameraRequest);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.ro?.disconnect();
    this.io?.disconnect();
    // Allow Lovelace to move the card in the same turn without rebuilding its scene.
    setTimeout(() => {
      if (this.isConnected) return;
      ++this.loadToken;
      this.clearVehicle();
      this.cameraMotion.stop();
      void this.setupEnvironment();
      this.renderer?.dispose();
      this.renderer = undefined;
      this.size = { width: 0, height: 0 };
    }, 0);
  }

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener(CAMERA_REQUEST, this.onCameraRequest);
    document.addEventListener('visibilitychange', this.onVisibility);
    if (this.ro) this.ro.observe(this.renderRoot.querySelector('.wrap')!);
    this.io?.observe(this);
    this.requestUpdate();
  }
  protected updated(_: PropertyValues) {
    const canvas = this.renderRoot.querySelector('canvas')!;
    if (this.config?.interactive !== false && !this.inspection) {
      this.inspection = new CameraInspection(canvas, {
        start: () => this.cameraMotion.beginInspection(),
        move: (dx, dy, zoom) => {
          if (!this.vehicle) return;
          this.cameraMotion.inspect(dx, dy, zoom);
          this.wake(0);
        },
        restore: () => this.restoreCamera(),
        timeout: () => {
          const seconds = Number(this.config.inspection_timeout ?? 3);
          return (Number.isFinite(seconds) ? THREE.MathUtils.clamp(seconds, 0.25, 60) : 3) * 1000;
        },
      });
    } else if (this.config?.interactive === false && this.inspection) {
      const restore = this.inspection.active;
      this.inspection.dispose();
      this.inspection = undefined;
      if (restore) this.restoreCamera();
    }
    this.resize();
  }

  private restoreCamera() {
    this.framePreset(this.animateCamera);
    this.wake(0);
  }

  private resize() {
    const wrap = this.renderRoot.querySelector('.wrap') as HTMLElement | null; if (!wrap || !this.renderer) return;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h || (w === this.size.width && h === this.size.height)) return;
    this.size = { width: w, height: h };
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h;
    this.framePreset(false, undefined, true);
    this.wake(100);
  }

  private onVisibility = () => {
    if (!this.visible) { this.suspendFrames(); return; }
    if (this.renderer && this.noPack) void this.loadVehicle();
    else this.scheduleRenderer();
    this.wake(0);
  };

  private get animateCamera() { return this.config?.camera_animations !== false && !reducedMotion(); }

  private get preset() {
    return this.activePreset ? this.manifest?.environment?.presets[this.activePreset] : undefined;
  }

  private onCameraRequest = (event: Event) => {
    if (event.defaultPrevented || !(event instanceof CustomEvent)) return;
    const request = event.detail as CameraRequest | undefined;
    if (!this.config?.instance_id || request?.instanceId !== this.config.instance_id) return;
    if (request.preset !== undefined) {
      if (request.preset !== null && typeof request.preset !== 'string') return;
      const key = request.preset?.trim();
      if (key && key.toLowerCase() !== 'default' && this.manifest && !findCameraPreset(this.manifest.environment, key)) return;
      this.localPreset = key && key.toLowerCase() !== 'default' ? key : undefined;
      const previous = this.activePreset;
      const inspected = this.inspection?.active;
      this.inspection?.cancel();
      this.syncPreset(true);
      if (inspected && this.activePreset === previous) this.restoreCamera();
    }
    event.preventDefault();
    if (typeof request.respond === 'function') request.respond(this.cameraSelection());
  };

  private cameraSelection(): CameraSelection {
    return { instanceId: this.config.instance_id ?? '', preset: this.activePreset,
      presets: Object.keys(this.manifest?.environment?.presets ?? {}) };
  }

  private syncPreset(animate: boolean) {
    const env = this.manifest?.environment;
    if (!env) return;
    const mapped = this.config.entities?.camera_preset;
    const entity = mapped ? this._hass?.states[mapped] : undefined;
    const override = findCameraPreset(env, this.localPreset) ?? availableState(entity);
    const name = cameraPreset(env, this.config.camera, override);
    if (!name || name === this.activePreset) return;
    const motion = animate && !!this.activePreset && this.animateCamera;
    this.inspection?.cancel();
    this.activePreset = name;
    this.framePreset(motion);
    this.vehicle?.setRoofCutaway(env.presets[name].roof_cutaway === true, motion);
    this.vehicle?.setClimateView(name.toLowerCase() === 'climate');
    this.applyLighting();
    this.wake(0);
    if (this.config.instance_id) this.dispatchEvent(new CustomEvent(CAMERA_CHANGED, {
      detail: this.cameraSelection(), bubbles: true, composed: true,
    }));
  }

  private framePreset(animate: boolean, duration?: number, resize = false) {
    if (!this.preset || !this.vehicle) return;
    const bounds = this.vehicle.framingBounds;
    this.framingRevision = this.vehicle.framingRevision;
    const fill = FRAME_FILL[this.activePreset!.toLowerCase()] ?? 0.91;
    const sections = this.activePreset!.toLowerCase() === 'climate' ? this.vehicle.climateFramingBounds : undefined;
    const pose = frameCamera(this.preset, this.manifest?.environment.fov || 40, this.camera.aspect, bounds, fill, sections);
    if (resize || this.inspection?.active) this.cameraMotion.reframe(pose, !!this.inspection?.active);
    else this.cameraMotion.moveTo(pose, animate, duration);
  }

  private applyLighting() {
    const p = this.preset;
    if (!p) return;
    this.scene.environmentIntensity = p.env_energy;
    this.scene.environmentRotation.set(...(p.sky_rot_deg.map(THREE.MathUtils.degToRad) as [number, number, number]), 'YXZ');
    if (this.probe) this.probe.intensity = p.env_energy * (p.amb_energy - 1);   // Godot: ambient = irradiance × bg_energy × ambient_energy
  }
  private async setupEnvironment(env?: PackEnvironment, base = ASSETS_ROOT) {
    const renderer = this.renderer;
    if (!renderer) return;
    const url = env?.panorama ? assetUrl(env.panorama, base) : '';
    if (url === this.envBase) return;
    this.envBase = url;
    const generation = ++this.environmentGeneration;
    if (!url) { this.replaceEnvironment(); return; }

    const retry = (error: unknown): never => {
      if (generation === this.environmentGeneration) this.envBase = undefined;
      throw error;
    };
    const pano = await new THREE.TextureLoader().loadAsync(url).catch(retry);
    await yieldToBrowser();
    if (generation !== this.environmentGeneration) { pano.dispose(); return; }
    pano.colorSpace = THREE.NoColorSpace; pano.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const cube = new THREE.WebGLCubeRenderTarget(128);
    let target: THREE.WebGLRenderTarget | undefined;
    try {
      target = pmrem.fromEquirectangular(pano);
      const probe = await LightProbeGenerator.fromCubeRenderTarget(renderer, cube.fromEquirectangularTexture(renderer, pano));
      if (generation === this.environmentGeneration) {
        this.replaceEnvironment(target, probe);
        this.applyLighting(); this.wake(0);
      }
    } catch (error) {
      retry(error);
    } finally {
      if (target !== this.environmentTarget) target?.dispose();
      cube.dispose(); pmrem.dispose(); pano.dispose();
    }
  }

  private replaceEnvironment(target?: THREE.WebGLRenderTarget, probe?: THREE.LightProbe) {
    if (this.probe) this.scene.remove(this.probe);
    this.environmentTarget?.dispose();
    this.environmentTarget = target;
    this.scene.environment = target?.texture ?? null;
    this.probe = probe;
    if (probe) this.scene.add(probe);
  }

  // ---------- vehicle ----------
  private prefetchPack(model?: string) {
    const pending = this.preparePack(model);
    this.packRequest = pending;
    const retry = () => { if (this.packRequest === pending) this.packRequest = undefined; };
    pending.then(pack => { if (!pack) retry(); }, retry);
    return pending;
  }

  private async preparePack(model?: string) {
    const index = await this.packs.index(INDEX_REV);
    const pick = PackLoader.resolveModel(index, model);
    if (!index || !pick) return null;
    const manifest = await this.packs.manifest(index, pick.entry.pack);
    return { manifest, modelId: pick.id, base: this.packs.baseOf(index, pick.entry.pack) };
  }

  private async loadVehicle() {
    if (!this.renderer) return;
    const token = ++this.loadToken;
    const config = this.config;
    this.message = 'loading…'; this.error = ''; this.requestUpdate();
    let factory: MaterialFactory | undefined;
    try {
      const pack = await (this.packRequest ?? this.prefetchPack(config.model));
      if (token !== this.loadToken) return;
      if (!pack) {
        this.clearVehicle();
        this.manifest = undefined;
        void this.setupEnvironment();
        this.noPack = true; this.message = ''; this.wake(0); this.requestUpdate(); return;
      }
      this.noPack = false;
      const { manifest, modelId, base } = pack;
      const gamma = (manifest.environment?.renderer || 'gles2_gamma') === 'gles2_gamma';
      const { paint } = resolvePaint(manifest, config.paint);
      const textures = new TextureCache(gamma, base, () => this.wake(0));
      factory = new MaterialFactory(textures, paint, gamma, 1.0);
      const v = await Vehicle.load({
        manifest, modelId, base, factory, performance: config.trim === 'performance', rhd: !!config.rhd,
        plate: config.plate, seats7: config.seats === 7, wheels: config.wheels, cable: config.cable,
        onVisualChange: () => this.wake(0),
      });
      if (token !== this.loadToken) { v.dispose(); return; }
      this.clearVehicle();
      this.manifest = manifest; this.base = base;
      this.vehicle = v; this.factory = factory; this.scene.add(v.root);
      this.activePreset = undefined;
      this.appliedState = undefined;
      this.message = '';
      if (this._hass) this.syncState();
      this.syncPreset(false);
      this.setupEnvironment(manifest.environment, base).catch(e => console.warn('origami-tesla-card: environment', e));
      this.wake(300);
    } catch (e: any) {
      if (token === this.loadToken) {
        this.message = '';
        this.error = `Origami Tesla: ${e?.message || e}`;
        console.error(e);
      }
    } finally {
      if (factory && factory !== this.factory) { factory.dispose(); factory.textures.dispose(); }
      if (token === this.loadToken) this.requestUpdate();
    }
  }

  private clearVehicle() {
    if (this.vehicle) {
      this.scene.remove(this.vehicle.root);
      this.vehicle.dispose();
      this.vehicle = undefined;
    }
    this.factory?.dispose();
    this.factory?.textures.dispose();
    this.factory = undefined;
  }

  // ---------- state ----------
  private async resolve() {
    const token = ++this.mappingToken;
    this.retryMappingAt = Infinity;
    const { entities, motionFallback, registryUnavailable } = await resolveEntities(this._hass, this.config);
    if (token !== this.mappingToken) return;
    if (registryUnavailable) this.retryMappingAt = performance.now() + 5000;
    this.entities = entities;
    this.motionFallback = motionFallback;
    this.syncState();
    const mapped = Object.keys(this.entities).length;
    if (this.vehicle && !this.error) {
      this.message = mapped ? '' : this.config.device_id || this.config.entities ? 'No matching entities found' : '';
      this.requestUpdate();
    }
  }
  /** raw entity-derived state */
  private readState(): Partial<VehicleState> {
    const s: Partial<VehicleState> = {}; const cfg = this.config, H = this._hass.states;
    const ent = (ch: ChannelId) => {
      const primary = H[this.entities[ch] || ''];
      const state = availableState(primary);
      const valid = state !== undefined && (ch !== 'speed' || Number.isFinite(Number(state)));
      const fallback = this.motionFallback[ch];
      return valid || !fallback ? primary : H[fallback];
    };
    for (const ch of [...CLOSURES, 'charge_port', 'lock', 'headlights', 'drl', 'climate'] as const) {
      const b = readBool(ent(ch), ch, cfg); if (b !== undefined) s[ch] = b;
    }
    s.charging = readCharging(ent('charging'), cfg);
    s.charge_cable = readCableConnected(ent('charge_cable'), s.charging, cfg);
    s.speed = readDriveSpeed(ent('speed'), ent('driving'), cfg);
    Object.assign(s, readVisualState(ent, cfg, this.entities, s.speed));
    const climate = ent('climate');
    const hvacAction = climate?.attributes.hvac_action;
    s.climate_heating = !!s.climate && (hvacAction ? hvacAction === 'heating' : availableState(climate) === 'heat');
    return s;
  }
  private syncState() {
    if (this._hass && this.config) this.applyState(this.readState());
  }

  private applyState(s: Partial<VehicleState>) {
    const v = this.vehicle; if (!v) return;
    const previous = this.appliedState;
    const animate = !!previous;
    const changed = (key: keyof VehicleState) => !previous || s[key] !== previous[key];
    if (previous && ![...Object.keys(s), ...Object.keys(previous)].some(key => changed(key as keyof VehicleState))) return;
    this.appliedState = s;
    for (const ch of CLOSURES) {
      if (s[ch] !== undefined && changed(ch)) v.setClosure(ch, s[ch], animate);
    }
    if (changed('charging') || changed('charge_cable')) v.setCable(!!s.charge_cable, s.charging || 'unknown');
    const portOpen = !!(s.charge_port || s.charge_cable);
    if (!previous || portOpen !== !!(previous.charge_port || previous.charge_cable)) v.setClosure('charge_port', portOpen, animate);
    if (changed('speed')) v.setDrive(s.speed || 0, animate);
    if (LIGHT_CHANNELS.some(changed)) {
      const turn = s.turn_signal;
      v.setLights({ drl: !!s.drl, headlights: !!s.headlights, high_beams: !!s.high_beams,
        parking: !!s.parking_lights, brake: !!s.brake_lights, reverse: !!s.reverse_lights,
        turn_l: !!s.hazards || turn === 'left' || turn === 'both', turn_r: !!s.hazards || turn === 'right' || turn === 'both' });
    }
    if (['climate', 'climate_heating', 'front_defrost', 'fan_strength'].some(key => changed(key as keyof VehicleState))) {
      v.setClimate(!!s.climate && !s.front_defrost && s.fan_strength > 0, !!s.climate_heating, s.fan_strength);
    }
    if (COMFORT_CHANNELS.some(changed) || changed('front_defrost') || changed('rear_defrost')) v.comfort?.setState(s);
    this.wake(0);
  }

  private suspendFrames() {
    if (this.frameId !== undefined) cancelAnimationFrame(this.frameId);
    this.frameId = undefined;
    this.lastFrameTime = undefined;
    this.looping = false;
    this.wakeUntil = 0;
  }

  private wake(ms: number) {
    if (!this.visible || !this.renderer) return;
    this.wakeUntil = Math.max(this.wakeUntil, performance.now() + ms);
    if (!this.looping) {
      this.looping = true;
      this.frameId = requestAnimationFrame(this.frame);
    }
  }

  private frame = (now: number) => {
    if (!this.renderer || !this.visible) { this.suspendFrames(); return; }
    const dt = Math.min((now - (this.lastFrameTime ?? now)) / 1000, 0.1);
    this.lastFrameTime = now;
    const busy = this.vehicle?.update(dt) || false;
    if (this.vehicle && this.vehicle.framingRevision !== this.framingRevision) this.framePreset(this.animateCamera, 0.28);
    const movingCamera = this.cameraMotion.update(dt);
    this.renderer.render(this.scene, this.camera);
    if (busy || movingCamera || now < this.wakeUntil) this.frameId = requestAnimationFrame(this.frame);
    else this.suspendFrames();
  };

}

customElements.define('origami-tesla-card', OrigamiTeslaCard);
(window as any).customCards = (window as any).customCards || [];
(window as any).customCards.push({ type: 'origami-tesla-card', name: 'Origami Tesla', description: 'Live 3D view of your Tesla driven by Home Assistant entities', preview: false });
