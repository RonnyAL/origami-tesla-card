import { VISUAL_CHANNELS, VISUAL_SIGNALS } from './ha/visual-signals';
import { LitElement, html } from 'lit';
import { ASSETS_ROOT, INDEX_REV } from './scene/assets';
import { PackLoader, type PackIndex, type PackManifest } from './pack';
import { CHANNELS } from './ha/channels';
import type { CardConfig, ChannelId, HomeAssistant } from './types';

/** Domains offered by the entity picker of each channel (any entity can still be set in YAML). */
const CHANNEL_DOMAINS: Partial<Record<ChannelId, string[]>> = {
  frunk: ['cover', 'binary_sensor', 'input_boolean', 'switch'],
  trunk: ['cover', 'binary_sensor', 'input_boolean', 'switch'],
  charge_port: ['cover', 'binary_sensor', 'input_boolean', 'switch'],
  lock: ['lock', 'binary_sensor', 'input_boolean', 'switch'],
  door_fl: ['binary_sensor', 'input_boolean', 'switch', 'sensor'], door_fr: ['binary_sensor', 'input_boolean', 'switch', 'sensor'],
  door_rl: ['binary_sensor', 'input_boolean', 'switch', 'sensor'], door_rr: ['binary_sensor', 'input_boolean', 'switch', 'sensor'],
  window_fl: ['binary_sensor', 'input_boolean', 'switch', 'sensor', 'cover'], window_fr: ['binary_sensor', 'input_boolean', 'switch', 'sensor', 'cover'],
  window_rl: ['binary_sensor', 'input_boolean', 'switch', 'sensor', 'cover'], window_rr: ['binary_sensor', 'input_boolean', 'switch', 'sensor', 'cover'],
  charge_cable: ['binary_sensor', 'input_boolean', 'switch', 'sensor'],
  charging: ['sensor', 'input_select', 'binary_sensor', 'switch', 'input_boolean'],
  headlights: ['binary_sensor', 'input_boolean', 'switch', 'light', 'sensor'],
  drl: ['binary_sensor', 'input_boolean', 'switch', 'light', 'sensor'],
  flash_lights: ['button', 'input_button', 'script', 'switch', 'light'],
  driving: ['sensor', 'binary_sensor', 'input_select', 'input_boolean', 'switch'],
  speed: ['sensor', 'number', 'input_number'],
  climate: ['climate', 'binary_sensor', 'sensor', 'input_boolean', 'switch'],
  camera_preset: ['select', 'input_select', 'sensor'],
};

for (const ch of VISUAL_CHANNELS) {
  CHANNEL_DOMAINS[ch] = VISUAL_SIGNALS[ch][1] === 'binary_sensor'
    ? ['binary_sensor', 'sensor', 'input_boolean', 'switch', 'light']
    : ['sensor', 'select', 'input_select', 'number', 'input_number'];
}

const LABELS: Record<string, string> = {
  ...Object.fromEntries(VISUAL_CHANNELS.map(ch => [ch, VISUAL_SIGNALS[ch][0]])),
  infer_drive_lights: 'Infer low and parking lights from driving', infer_brake_lights: 'Infer brake lights from brake pedal',
  device_id: 'Tesla Fleet device', model: 'Model', trim: 'Trim', paint: 'Paint', wheels: 'Wheels', plate: 'Plate', seats: 'Seats', cable: 'Charge cable',
  camera: 'Initial camera', aspect_ratio: 'Aspect ratio', height: 'Viewport height', rhd: 'Right-hand drive',
  interactive: 'Allow camera inspection', inspection_timeout: 'Restore camera after inactivity',
  instance_id: 'Card instance ID', camera_animations: 'Animate camera and cutaway',
  frunk: 'Frunk', trunk: 'Trunk', charge_port: 'Charge port door', lock: 'Lock',
  door_fl: 'Front left door', door_fr: 'Front right door', door_rl: 'Rear left door', door_rr: 'Rear right door',
  window_fl: 'Front left window', window_fr: 'Front right window', window_rl: 'Rear left window', window_rr: 'Rear right window',
  charge_cable: 'Charge cable connected', charging: 'Charging state', headlights: 'Headlights', drl: 'Daytime running lights',
  flash_lights: 'Flash lights',
  driving: 'Gear or driving state', speed: 'Vehicle speed', climate: 'Climate state', camera_preset: 'Optional development camera entity',
};

const HELPERS: Record<string, string> = {
  device_id: 'Optional. Maps every channel from the Tesla Fleet entity registry; entities below add to or override that mapping.',
  model: 'Vehicles from your installed asset packs.',
  frunk: 'Cover or on/off entity for frunk position.',
  trunk: 'Cover or on/off entity for charge port position.',
  charge_port: 'Cover or on/off entity for charge port position.',
  lock: 'Lock or on/off entity for the lock state.',
  charging: 'Tesla Fleet charging state sensor (charging, complete, stopped, …) or any on/off entity',
  charge_cable: 'Physical plug connection or connector type. A connected cable stays visible while charging is paused.',
  flash_lights: 'Legacy flash-lights mapping.',
  headlights: 'no Tesla Fleet equivalent – e.g. a BLE binary sensor',
  drl: 'no Tesla Fleet equivalent',
  driving: 'Gear for direction and Park detection, or a movement sensor.',
  speed: 'Prefers matching Tesla Telemetry and falls back to Fleet. Choose an entity here to override it.',
  climate: 'Climate mode or an on/off entity. Drives cabin airflow on supported packs.',
  camera_preset: 'Optional shared selector for testing. A local camera request takes priority.',
  instance_id: 'Unique target for camera requests from other dashboard components.',
  aspect_ratio: 'The viewport follows the available width. Default is 2:1.',
  height: 'Optional height in pixels. Leaving it empty uses the aspect ratio.',
};

/** Visual editor: device + look (from the asset pack) + one entity picker per channel. `states:` / `actions:` stay YAML. */
export class OrigamiTeslaCardEditor extends LitElement {
  hass?: HomeAssistant;
  private config: CardConfig = { type: 'custom:origami-tesla-card' };
  private index: PackIndex | null | undefined = undefined;   // undefined = loading
  private manifest?: PackManifest;
  private manifestFor = '';
  private packs = new PackLoader(ASSETS_ROOT);

  static properties = { hass: {}, config: { state: true }, index: { state: true }, manifest: { state: true } } as any;

  setConfig(config: CardConfig) { this.config = { ...config }; this.loadManifest(); }
  connectedCallback() {
    super.connectedCallback();
    this.packs.index(INDEX_REV).then(idx => { this.index = idx; this.loadManifest(); }).catch(() => { this.index = null; });
  }
  private modelPick() { return PackLoader.resolveModel(this.index || null, this.config.model); }
  private async loadManifest() {
    const pick = this.modelPick(); if (!pick || !this.index) return;
    if (this.manifestFor === pick.entry.pack) return;
    this.manifestFor = pick.entry.pack;
    try { this.manifest = await this.packs.manifest(this.index, pick.entry.pack); } catch { this.manifest = undefined; }
    this.requestUpdate();
  }

  private schema() {
    const sel = (opts: { value: string; label: string }[]) => ({ select: { mode: 'dropdown', options: opts } });
    const plain = (opts: string[]) => sel(opts.map(o => ({ value: o, label: o })));
    const entity = (ch: ChannelId) => ({ name: ch, selector: { entity: { domain: CHANNEL_DOMAINS[ch] } } });
    const group = (chs: ChannelId[]) => chs.map(entity);
    const idx = this.index, pick = this.modelPick(), m = this.manifest;
    const look: any[] = [];
    if (idx && pick) {
      const entry = pick.entry;
      look.push({ name: 'model', selector: sel(Object.entries(idx.models).map(([id, mm]) => ({ value: id, label: mm.name }))) });
      if (entry.variants.includes('performance')) look.push({ name: 'trim', selector: plain(['premium', 'performance']) });
      if (m) look.push({ name: 'paint', selector: sel([{ value: '', label: 'Pack default' }, ...Object.keys(m.paints?.colors || {}).map(o => ({ value: o, label: o }))]) });
      if (entry.wheels.length) look.push({ name: 'wheels', selector: plain(entry.wheels) });
      if (entry.variants.includes('plate_eu') && entry.variants.includes('plate_us')) look.push({ name: 'plate', selector: plain(['eu', 'us']) });
      if (entry.variants.includes('seats_7')) look.push({ name: 'seats', selector: sel([{ value: '5', label: '5' }, { value: '7', label: '7' }]) });
      if (m && Object.keys(m.cables || {}).length > 1) look.push({ name: 'cable', selector: plain(['auto', ...Object.keys(m.cables)]) });
      const cameras = Object.keys(m?.environment?.presets || { parked: 1, top_down: 1 });
      look.push({ name: 'camera', selector: sel([{ value: 'auto', label: 'Follow vehicle state' }, ...cameras.map(camera => ({ value: camera, label: camera }))]) });
    }
    if (pick?.entry.variants.includes('rhd')) look.push({ name: 'rhd', selector: { boolean: {} } });
    const presentation = [
      { name: 'instance_id', selector: { text: {} } },
      { name: 'aspect_ratio', selector: { text: {} } },
      { name: 'height', selector: { number: { min: 1, mode: 'box', unit_of_measurement: 'px' } } },
      { name: 'interactive', selector: { boolean: {} } },
      { name: 'inspection_timeout', selector: { number: { min: 0.25, max: 60, step: 0.25, mode: 'box', unit_of_measurement: 's' } } },
      { name: 'camera_animations', selector: { boolean: {} } },
      { name: 'infer_drive_lights', selector: { boolean: {} } },
      { name: 'infer_brake_lights', selector: { boolean: {} } },
    ];
    return [
      { name: 'device_id', selector: { device: { filter: { integration: 'tesla_fleet' } } } },
      ...(look.length ? [{ type: 'grid', name: '', schema: look }] : []),
      { type: 'grid', name: '', schema: presentation },
      { type: 'expandable', name: 'entities', title: 'Entities', icon: 'mdi:car-connected',
        expanded: !this.config.device_id && !!this.config.entities && Object.keys(this.config.entities).length > 0,
        schema: [
          ...group(['frunk', 'trunk', 'charge_port', 'lock']),
          { type: 'grid', name: '', schema: group(['door_fl', 'door_fr', 'door_rl', 'door_rr']) },
          { type: 'grid', name: '', schema: group(['window_fl', 'window_fr', 'window_rl', 'window_rr']) },
          ...group(['charge_cable', 'charging', 'headlights', 'drl', 'flash_lights']),
          { type: 'grid', name: '', schema: group(['driving', 'speed', 'climate', 'camera_preset']) },
          { type: 'grid', name: '', schema: group(VISUAL_CHANNELS) },
        ] },
    ];
  }

  private label = (s: any) => LABELS[s.name] || s.name;
  private helper = (s: any) => HELPERS[s.name];

  private onChange(ev: CustomEvent) {
    ev.stopPropagation();
    const value = { ...ev.detail.value } as CardConfig;
    // drop cleared pickers so the YAML stays tidy and the card falls back to the device mapping
    const entities: Partial<Record<ChannelId, string>> = {};
    for (const ch of CHANNELS) { const id = (value.entities as any)?.[ch]; if (id) entities[ch] = id; }
    if (Object.keys(entities).length) value.entities = entities; else delete value.entities;
    if (!value.device_id) delete value.device_id;
    if (!value.paint) delete value.paint;
    if (value.instance_id?.trim()) value.instance_id = value.instance_id.trim();
    else delete value.instance_id;
    if (!(Number(value.height) > 0)) delete value.height;
    if ((value as any).seats !== undefined) (value as any).seats = Number((value as any).seats) === 7 ? 7 : 5;
    this.config = value;
    this.loadManifest();
    this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: this.config }, bubbles: true, composed: true }));
  }

  render() {
    if (!this.hass) return html``;
    const pick = this.modelPick();
    const noPack = this.index !== undefined && !pick;
    const defaults = {
      trim: 'premium', plate: 'eu', seats: '5', cable: 'auto', camera: 'parked',
      aspect_ratio: '2:1', camera_animations: true, interactive: true, inspection_timeout: 3, model: undefined, wheels: undefined,
    };
    if (pick) { defaults.model = pick.id; defaults.wheels = pick.entry.default_wheel; }
    const data = { ...defaults, ...this.config, seats: String((this.config as any).seats ?? 5), entities: { ...(this.config.entities || {}) } };
    return html`
      ${noPack ? html`<ha-alert alert-type="warning" title="No asset pack installed">
        Build one from your copy of the Tesla app with
        <a href="https://github.com/koenhendriks/tesla-view-extractor" target="_blank" rel="noopener">tesla-view-extractor</a> and upload it under
        <a href="/config/integrations/integration/origami_tesla">Settings → Devices &amp; services → Origami Tesla → Configure</a>.</ha-alert>` : ''}
      <ha-form .hass=${this.hass} .data=${data} .schema=${this.schema()} .computeLabel=${this.label} .computeHelper=${this.helper}
        @value-changed=${(ev: CustomEvent) => this.onChange(ev)}></ha-form>`;
  }
}
customElements.define('origami-tesla-card-editor', OrigamiTeslaCardEditor);
