import { LitElement, html, css, type PropertyValues } from 'lit';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LightProbeGenerator } from 'three/examples/jsm/lights/LightProbeGenerator.js';
import { ASSETS_ROOT, INDEX_REV, assetUrl, TextureCache, yieldToBrowser } from './scene/assets';
import { CameraMotion, cameraPreset } from './scene/camera';
import { MaterialFactory } from './scene/materials';
import { Vehicle } from './scene/vehicle';
import { PackLoader, resolvePaint, type PackEnvironment, type PackManifest } from './pack';
import { createHotspots } from './hotspots';
import { actionFor, availableState, CHANNELS, readBool, readCharging, readDriveSpeed, resolveEntities, runAction } from './ha/channels';
import type { CardConfig, ChannelId, HomeAssistant, VehicleState } from './types';
import './editor';

const DOCS_PACK_URL = 'https://github.com/koenhendriks/tesla-view-extractor/blob/main/docs/asset-pack-format.md';

/*  Everything model-specific (node names, animations, lights, markers) and the app's lighting/camera presets come from
 *  the asset pack manifest; this file only holds behaviour. The app renders in Godot 3.2 GLES2 (gamma-space shading,
 *  no lamps, one studio panorama) – reproduced here with NoToneMapping + LinearSRGB output and raw textures.       */

const DEFAULTS: Partial<CardConfig> = {
  trim: 'premium', plate: 'eu', seats: 5, cable: 'auto', theme: 'auto', camera: 'parked',
  aspect_ratio: '16:9', interactive: false, transparent: true, hotspots: true,
};
const LOAD_KEYS: (keyof CardConfig)[] = ['model', 'trim', 'paint', 'wheels', 'plate', 'seats', 'cable', 'rhd'];
const CLOSURES = ['frunk', 'trunk', 'door_fl', 'door_fr', 'door_rl', 'door_rr', 'window_fl', 'window_fr', 'window_rl', 'window_rr'] as const;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Pending { value: any; since: string | undefined; until: number }

export class OrigamiTeslaCard extends LitElement {
  static styles = css`
    :host { display: block; }
    ha-card { overflow: hidden; }
    ha-card.transparent { background: transparent; border: 0; box-shadow: none; }
    .wrap { position: relative; width: 100%; }
    canvas { display: block; width: 100%; height: 100%; pointer-events: none; }
    .interactive canvas { pointer-events: auto; touch-action: none; }
    .msg { position: absolute; left: 12px; bottom: 10px; font: 12px var(--mdc-typography-font-family, system-ui); color: var(--secondary-text-color, #aaa); pointer-events: none; }
    .err { color: var(--error-color, #f66); }
    .nopack { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; text-align: center;
             font: 14px/1.4 var(--mdc-typography-font-family, system-ui); color: var(--primary-text-color, #eee); background: var(--card-background-color, #1c1c1c); }
    .nopack b { font-size: 16px; }
    .nopack a { color: var(--primary-color, #03a9f4); }
    .nopack .sub { color: var(--secondary-text-color, #aaa); font-size: 12px; }
  `;

  static getStubConfig() { return {}; }
  static getConfigElement() { return document.createElement('origami-tesla-card-editor'); }

  private _hass!: HomeAssistant;
  private config!: CardConfig;
  private entities: Partial<Record<ChannelId, string>> = {};
  private pending: Partial<Record<ChannelId, Pending>> = {};
  private state: Partial<VehicleState> = {};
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
  private activePreset?: string;
  private controls?: OrbitControls;
  private probe?: THREE.LightProbe;
  private vehicle?: Vehicle;
  private factory?: MaterialFactory;
  private hotspots?: ReturnType<typeof createHotspots>;
  private clock = new THREE.Clock();
  private wakeUntil = 0; private looping = false; private visible = false; private interacting = false;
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
    this.syncInteraction();
    this.syncPreset(this.state.camera_preset, true);
    this.applyTheme();
    if (this._hass) void this.resolve();
    this.requestUpdate();
  }
  set hass(hass: HomeAssistant) {
    const first = !this._hass; this._hass = hass;
    if (this.config && (first || performance.now() >= this.retryMappingAt)) void this.resolve();
    else this.syncState();
    this.applyTheme();
  }
  get hass() { return this._hass; }
  getCardSize() { return 6; }
  getGridOptions() { return { rows: 6, columns: 12, min_rows: 4, min_columns: 6 }; }

  render() {
    const style = this.config?.height ? `height:${this.config.height}px` : `aspect-ratio:${(this.config?.aspect_ratio || '16:9').replace(':', '/')}`;
    return html`<ha-card class=${this.config?.transparent === false ? '' : 'transparent'}>
      <div class=${this.config?.interactive === true ? 'wrap interactive' : 'wrap'} style=${style}><canvas></canvas>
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
      this.visible = this.isConnected && entries.some(entry => entry.isIntersecting);
      if (this.visible) {
        if (this.renderer && this.noPack) void this.loadVehicle();
        else this.scheduleRenderer();
        this.wake(100);
      }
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
    this.syncInteraction();
    this.applyTheme();
    this.resize();
    if (this.config) void this.loadVehicle();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.visible = false;
    this.ro?.disconnect();
    this.io?.disconnect();
    // Allow Lovelace to move the card in the same turn without rebuilding its scene.
    setTimeout(() => {
      if (this.isConnected) return;
      ++this.loadToken;
      this.clearVehicle();
      this.controls?.dispose();
      this.controls = undefined;
      this.interacting = false;
      this.cameraMotion.stop();
      void this.setupEnvironment();
      this.renderer?.dispose();
      this.renderer = undefined;
      this.size = { width: 0, height: 0 };
    }, 0);
  }

  connectedCallback() {
    super.connectedCallback();
    if (this.ro) this.ro.observe(this.renderRoot.querySelector('.wrap')!);
    this.io?.observe(this);
  }
  protected updated(_: PropertyValues) { this.resize(); }

  private resize() {
    const wrap = this.renderRoot.querySelector('.wrap') as HTMLElement | null; if (!wrap || !this.renderer) return;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h || (w === this.size.width && h === this.size.height)) return;
    this.size = { width: w, height: h };
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const preset = this.preset;
    const override = this.state.camera_preset?.toLowerCase();
    const hasOverride = override && override !== 'auto' && override !== 'default'
      && Object.keys(this.manifest?.environment?.presets || {}).some(name => name.toLowerCase() === override);
    if (preset && !(this.controls && this.config.camera === 'free' && !hasOverride)) {
      this.cameraMotion.moveTo(preset, !reducedMotion());
    }
    this.wake(100);
  }

  // ---------- environment / camera presets (from the pack) ----------
  private get preset() {
    return this.activePreset ? this.manifest?.environment?.presets[this.activePreset] : undefined;
  }

  private syncPreset(override: string | undefined, animate: boolean) {
    const env = this.manifest?.environment;
    if (!env) return;
    const name = cameraPreset(env, this.config.camera, override);
    if (!name || name === this.activePreset) return;
    const motion = animate && !!this.activePreset && !reducedMotion();
    this.activePreset = name;
    this.camera.fov = env.fov || 40;
    this.camera.updateProjectionMatrix();
    this.cameraMotion.moveTo(env.presets[name], motion);
    this.vehicle?.setRoofCutaway(env.presets[name].roof_cutaway === true, motion);
    this.applyLighting();
    this.wake(100);
  }
  private applyLighting() {
    const p = this.preset;
    if (!p) return;
    this.scene.environmentIntensity = p.env_energy;
    this.scene.environmentRotation.set(...(p.sky_rot_deg.map(THREE.MathUtils.degToRad) as [number, number, number]), 'YXZ');
    if (this.probe) this.probe.intensity = p.env_energy * (p.amb_energy - 1);   // Godot: ambient = irradiance × bg_energy × ambient_energy
  }
  private applyTheme() {
    if (this.config?.transparent !== false) {
      if (this.scene.background) { this.scene.background = null; this.wake(0); }
      return;
    }
    const t = this.config?.theme || 'auto';
    const dark = t === 'dark' ? true : t === 'light' ? false : (this._hass?.themes?.darkMode ?? true);
    const bg = this.manifest?.environment?.bg || { dark: '#161718', light: '#F7F7F7' };
    const background = new THREE.Color(dark ? bg.dark : bg.light);
    if (this.scene.background instanceof THREE.Color && this.scene.background.equals(background)) return;
    this.scene.background = background; this.wake(0);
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
      this.applyTheme();
      this.syncPreset(this.state.camera_preset, false);
      this.syncInteraction();
      this.message = '';
      if (this._hass) this.syncState();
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
    this.hotspots?.dispose();
    this.hotspots = undefined;
  }

  private syncInteraction() {
    if (!this.renderer) return;
    if (this.config?.interactive !== true) {
      this.controls?.dispose();
      this.controls = undefined;
      this.interacting = false;
      this.pending = {};
    } else if (!this.controls) {
      const controls = new OrbitControls(this.camera, this.renderer.domElement);
      controls.target.copy(this.cameraMotion.target);
      controls.enableDamping = true;
      controls.enablePan = false;
      controls.minDistance = 3;
      controls.maxDistance = 20;
      controls.maxPolarAngle = Math.PI / 2 + 0.05;
      controls.addEventListener('start', () => { this.cameraMotion.stop(); this.interacting = true; this.wake(0); });
      controls.addEventListener('end', () => { this.interacting = false; this.wake(500); });
      controls.addEventListener('change', () => this.wake(120));
      this.controls = controls;
    }
    if (!this.controls || this.config.hotspots === false) {
      this.hotspots?.dispose();
      this.hotspots = undefined;
    } else if (this.vehicle && !this.hotspots) {
      this.buildHotspots();
    }
  }

  private buildHotspots() {
    const v = this.vehicle!, wrap = this.renderRoot.querySelector('.wrap') as HTMLElement, canvas = this.renderRoot.querySelector('canvas') as HTMLElement;
    const st = () => this.effective();
    const items = [
      { key: 'frunk', object: v.markers.frunk, label: () => st().frunk ? 'Frunk open (close manually)' : 'Open frunk', onToggle: () => { if (!st().frunk) this.command('frunk', 'frunk_open', true); }, enabled: () => !!this.entities.frunk },
      { key: 'trunk', object: v.markers.trunk, label: () => st().trunk ? 'Close trunk' : 'Open trunk', onToggle: () => this.command('trunk', st().trunk ? 'trunk_close' : 'trunk_open', !st().trunk), enabled: () => !!this.entities.trunk },
      { key: 'charge_port', object: v.markers.charge_port, label: () => st().charge_port ? 'Close charge port' : 'Open charge port', onToggle: () => this.command('charge_port', st().charge_port ? 'charge_port_close' : 'charge_port_open', !st().charge_port), enabled: () => !!this.entities.charge_port },
      { key: 'lock', object: v.markers.lock, label: () => st().lock ? 'Unlock' : 'Lock', onToggle: () => this.command('lock', st().lock ? 'unlock' : 'lock', !st().lock), enabled: () => !!this.entities.lock, alwaysVisible: true },
      { key: 'flash_lights', object: v.markers.lights, label: () => 'Flash lights', onToggle: () => this.command('flash_lights', 'flash_lights', true), enabled: () => !!this.entities.flash_lights, normal: [0, 0.3, -1] as [number, number, number] },
    ].filter(i => i.object);
    this.hotspots = createHotspots({ camera: this.camera, canvas, occluder: v.root, container: wrap, items, onHoverChange: () => this.wake(300) });
    this.wake(0);
  }

  // ---------- state ----------
  private async resolve() {
    const token = ++this.mappingToken;
    this.retryMappingAt = Infinity;
    const { entities, registryUnavailable } = await resolveEntities(this._hass, this.config);
    if (token !== this.mappingToken) return;
    if (registryUnavailable) this.retryMappingAt = performance.now() + 5000;
    const mappingChanged = CHANNELS.some(channel => this.entities[channel] !== entities[channel]);
    this.entities = entities;
    this.syncState();
    if (mappingChanged && this.hotspots) this.wake(0);
    const mapped = Object.keys(this.entities).length;
    if (this.vehicle && !this.error) {
      this.message = mapped ? '' : this.config.device_id || this.config.entities ? 'No matching entities found' : '';
      this.requestUpdate();
    }
  }
  /** raw entity-derived state */
  private readState(): Partial<VehicleState> {
    const s: Partial<VehicleState> = {}; const cfg = this.config, H = this._hass.states;
    const ent = (ch: ChannelId) => this.entities[ch] ? H[this.entities[ch]!] : undefined;
    for (const ch of [...CLOSURES, 'charge_port', 'lock', 'headlights', 'drl', 'climate'] as const) {
      const b = readBool(ent(ch), ch, cfg); if (b !== undefined) s[ch] = b;
    }
    s.charging = readCharging(ent('charging'), cfg);
    s.charge_cable = readBool(ent('charge_cable'), 'charge_cable', cfg)
      ?? (s.charging !== 'unknown' && s.charging !== 'disconnected');
    s.speed = readDriveSpeed(ent('speed'), ent('driving'), cfg);
    s.drl = this.entities.drl ? !!s.drl : !!s.speed;
    const climate = ent('climate');
    const hvacAction = climate?.attributes.hvac_action;
    s.climate_heating = !!s.climate && (hvacAction ? hvacAction === 'heating' : availableState(climate) === 'heat');
    const camera = H[this.entities.camera_preset ?? 'select.origami_tesla_camera'];
    if (availableState(camera)) s.camera_preset = camera.state.trim();
    return s;
  }
  /** entity state overlaid with optimistic pending commands */
  private effective(): Partial<VehicleState> {
    const s: any = { ...this.state }; const now = Date.now();
    for (const [ch, p] of Object.entries(this.pending) as [ChannelId, Pending][]) {
      const e = this.entities[ch] ? this._hass?.states[this.entities[ch]!] : undefined;
      if (!p || now > p.until || (e && e.last_changed !== p.since)) { delete this.pending[ch]; continue; }
      s[ch] = p.value;
    }
    return s;
  }
  private syncState() {
    if (!this._hass || !this.config) return;
    this.state = this.readState();
    this.applyState(this.effective());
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
    if (changed('speed') || changed('headlights') || changed('drl')) {
      v.setLights({ drl: !!s.drl, headlights: !!s.headlights, reverse: (s.speed || 0) < 0 });
    }
    if (changed('climate') || changed('climate_heating')) v.setClimate(!!s.climate, !!s.climate_heating);
    this.syncPreset(s.camera_preset, animate);
    this.wake(120);
  }

  private async command(channel: ChannelId, actionKey: string, optimistic: any) {
    if (this.config.interactive !== true) return;
    const a = actionFor(actionKey, this.config, this.entities);
    if (!a) { this.toast(`No action configured for ${actionKey}`); return; }
    const e = this.entities[channel] ? this._hass.states[this.entities[channel]!] : undefined;
    if (channel === 'flash_lights') this.vehicle?.flashLights(1, () => this.wake(200));
    else { this.pending[channel] = { value: optimistic, since: e?.last_changed, until: Date.now() + 60_000 }; this.applyState(this.effective()); }
    try { await runAction(this._hass, a); }
    catch (err: any) {
      delete this.pending[channel]; this.applyState(this.effective());
      this.toast(`${a.action} failed: ${err?.message || err}`);
    }
  }
  private toast(message: string) {
    this.dispatchEvent(new CustomEvent('hass-notification', { detail: { message }, bubbles: true, composed: true }));
  }

  // ---------- render loop (on demand) ----------
  private wake(ms: number) {
    if (!this.visible || !this.renderer) return;
    this.wakeUntil = Math.max(this.wakeUntil, performance.now() + ms);
    if (!this.looping) { this.looping = true; this.clock.getDelta(); requestAnimationFrame(this.frame); }
  }
  private frame = () => {
    if (!this.renderer || !this.visible) { this.looping = false; return; }
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const busy = this.vehicle?.update(dt) || false;
    const movingCamera = this.cameraMotion.update(dt);
    if (this.controls) {
      this.controls.target.copy(this.cameraMotion.target);
      if (!movingCamera) this.controls.update();
    }
    this.renderer.render(this.scene, this.camera);
    this.hotspots?.update();
    if (busy || movingCamera || this.interacting || this.hotspots?.anyHovered() || performance.now() < this.wakeUntil) requestAnimationFrame(this.frame);
    else this.looping = false;
  };
}

customElements.define('origami-tesla-card', OrigamiTeslaCard);
(window as any).customCards = (window as any).customCards || [];
(window as any).customCards.push({ type: 'origami-tesla-card', name: 'Origami Tesla', description: 'Live 3D view of your Tesla driven by Home Assistant entities', preview: false });
