import { VISUAL_CHANNELS, VISUAL_SIGNALS } from '../src/ha/visual-signals';
// Minimal fake `hass` for developing the card without Home Assistant.
import '../src/origami-tesla-card';
import { setupCalibration } from './calibration';
import * as THREE from 'three';

const DEVICE = 'dev-model-y';
const ENT: Record<string, { state: string; key: string; attributes?: any }> = {
  'cover.model_y_frunk':              { state: 'closed', key: 'vehicle_state_ft' },
  'cover.model_y_trunk':              { state: 'closed', key: 'vehicle_state_rt' },
  'cover.model_y_charge_port_door':   { state: 'closed', key: 'charge_state_charge_port_door_open' },
  'lock.model_y_lock':                { state: 'locked', key: 'vehicle_state_locked' },
  'binary_sensor.model_y_front_driver_door':    { state: 'off', key: 'vehicle_state_df' },
  'binary_sensor.model_y_front_passenger_door': { state: 'off', key: 'vehicle_state_pf' },
  'binary_sensor.model_y_rear_driver_door':     { state: 'off', key: 'vehicle_state_dr' },
  'binary_sensor.model_y_rear_passenger_door':  { state: 'off', key: 'vehicle_state_pr' },
  'binary_sensor.model_y_front_driver_window':  { state: 'off', key: 'vehicle_state_fd_window' },
  'binary_sensor.model_y_front_passenger_window': { state: 'off', key: 'vehicle_state_fp_window' },
  'binary_sensor.model_y_rear_driver_window':   { state: 'off', key: 'vehicle_state_rd_window' },
  'binary_sensor.model_y_rear_passenger_window': { state: 'off', key: 'vehicle_state_rp_window' },
  'binary_sensor.model_y_charge_cable': { state: 'off', key: 'charge_state_conn_charge_cable' },
  'sensor.dev_connector_type':        { state: '<invalid>', key: '' },
  'sensor.model_y_charging':          { state: 'disconnected', key: 'charge_state_charging_state' },
  'sensor.model_y_shift_state':       { state: 'p', key: 'drive_state_shift_state' },
  'sensor.model_y_speed':             { state: '0', key: 'drive_state_speed', attributes: { unit_of_measurement: 'km/h' } },
  'climate.model_y_climate':          { state: 'off', key: 'driver_temp' },
  'select.origami_tesla_camera':      { state: 'default', key: '' },
  'button.model_y_flash_lights':      { state: 'unknown', key: 'flash_lights' },
  'binary_sensor.ble_headlights':     { state: 'off', key: '' },      // not on the device – mapped via entities:
};
const CYCLES: Record<string, string[]> = {
  cover: ['closed', 'open'], lock: ['locked', 'unlocked'], binary_sensor: ['off', 'on'],
  'binary_sensor.model_y_charge_cable': ['off', 'on', 'unavailable'],
  'sensor.dev_connector_type': ['<invalid>', 'IEC', 'CCS', 'connected', 'unavailable'],
  'sensor.model_y_charging': ['disconnected', 'starting', 'charging', 'complete', 'stopped', 'no_power', 'scheduled', 'paused', 'idle'],
  'sensor.model_y_shift_state': ['p', 'd', 'r', 'n'],
  'sensor.model_y_speed': ['0', '15', '60', 'unavailable'],
  'climate.model_y_climate': ['off', 'cool', 'heat'],
  'select.origami_tesla_camera': ['default', 'climate', 'drive', 'charging', 'top_down'],
};

const visualMappings: Record<string, string> = {};
for (const channel of VISUAL_CHANNELS) {
  const binary = channel === 'front_defrost' || VISUAL_SIGNALS[channel][1] === 'binary_sensor';
  const domain = binary ? 'input_boolean' : channel === 'turn_signal' ? 'input_select' : 'input_number';
  const id = domain + '.dev_' + channel;
  visualMappings[channel] = id;
  const cycle = binary ? ['off', 'on'] : channel === 'turn_signal' ? ['off', 'left', 'right', 'both']
    : channel === 'right_temperature' ? ['unavailable', '19', '22'] : channel.startsWith('fan_') ? ['unavailable', '0', '2', '7'] : ['0', '1', '2', '3'];
  ENT[id] = { state: cycle[0], key: '', attributes: channel === 'right_temperature' ? { unit_of_measurement: '°C' } : {} };
  CYCLES[id] = cycle;
}

const states: Record<string, any> = {};
const now = () => new Date().toISOString();
for (const [id, e] of Object.entries(ENT)) states[id] = { entity_id: id, state: e.state, attributes: e.attributes || { friendly_name: id }, last_changed: now(), last_updated: now() };

const cards: any[] = [];
const logEl = document.getElementById('log')!;
const log = (s: string) => { logEl.textContent = `${new Date().toLocaleTimeString()} ${s}\n` + logEl.textContent; };

function setState(id: string, state: string) {
  states[id] = { ...states[id], state, last_changed: now(), last_updated: now() };
  publish();
}
function publish() {
  hass = { ...hass, states: { ...states } };
  for (const c of cards) c.hass = hass;
  renderToggles();
}

let hass: any = {
  states,
  themes: { darkMode: true },
  language: 'en',
  async callService(domain: string, service: string, data: any, target: any) {
    log(`${domain}.${service} ${JSON.stringify({ ...data, ...target })}`);
    const id = target?.entity_id || data?.entity_id;
    if (domain === 'cover') { setState(id, service === 'open_cover' ? 'opening' : 'closing'); setTimeout(() => setState(id, service === 'open_cover' ? 'open' : 'closed'), 1500); }
    if (domain === 'lock') { setTimeout(() => setState(id, service === 'lock' ? 'locked' : 'unlocked'), 800); }
    if (domain === 'button') { setState(id, now()); }
  },
  async callWS(msg: any) {
    log(`ws ${msg.type}`);
    if (msg.type === 'config/entity_registry/list') return Object.entries(ENT).filter(([, e]) => e.key).map(([id, e]) => ({ entity_id: id, device_id: DEVICE, translation_key: e.key, platform: 'tesla_fleet', disabled_by: null }));
    return [];
  },
};

function renderToggles() {
  const t = document.getElementById('toggles')!; t.innerHTML = '';
  for (const id of Object.keys(ENT)) {
    const b = document.createElement('button'); const st = states[id].state;
    b.textContent = `${id}  →  ${st}`; b.classList.toggle('on', ['open', 'on', 'unlocked', 'charging', 'complete', 'stopped'].includes(st));
    b.onclick = () => { const cyc = CYCLES[id] || CYCLES[id.split('.')[0]] || ['off', 'on']; setState(id, cyc[(cyc.indexOf(st) + 1) % cyc.length]); };
    t.appendChild(b);
  }
  const theme = document.createElement('button'); theme.textContent = `theme: ${hass.themes.darkMode ? 'dark' : 'light'}`;
  theme.onclick = () => { hass.themes.darkMode = !hass.themes.darkMode; document.body.style.background = hass.themes.darkMode ? '#111' : '#eee'; publish(); }; t.appendChild(theme);
}

const params = new URLSearchParams(location.search);
const calibration = params.has('calibrate');
const look: any = {};
for (const k of ['model', 'paint', 'wheels', 'trim', 'plate', 'camera', 'seats', 'cable', 'aspect_ratio', 'height', 'rendering_profile']) if (params.get(k)) look[k] = params.get(k);
if (!params.has('direct_lights')) {
  delete visualMappings.brake_lights;
  delete visualMappings.reverse_lights;
}
const configs: any[] = [
  { type: 'custom:origami-tesla-card', device_id: DEVICE, instance_id: 'primary',
    infer_brake_lights: true,
    entities: { ...visualMappings, headlights: 'binary_sensor.ble_headlights' }, ...look },
];
if (params.has('connector_sensor')) configs[0].entities.charge_cable = 'sensor.dev_connector_type';
if (calibration) {
  configs[0].rendering_profile = 'legacy';
  configs.push({ ...configs[0], instance_id: 'secondary', rendering_profile: 'enhanced' });
} else if (params.get('second')) configs.push({ ...configs[0], instance_id: 'secondary', model: params.get('second'), camera: 'top_down' });
fetch((window as any).ORIGAMI_TESLA_ASSET_BASE + 'index.json', { cache: 'no-store' }).then(r => { if (!r.ok) throw 0; }).catch(() => { document.getElementById('hint')!.style.display = 'block'; });
for (const cfg of configs) {
  const card = document.createElement('origami-tesla-card') as any;
  card.setConfig(cfg); card.hass = hass; cards.push(card);
  const group = document.getElementById('cards')!;
  if (calibration) {
    const section = document.createElement('section');
    const title = document.createElement('h2');
    title.textContent = cfg.rendering_profile === 'legacy' ? 'Legacy' : 'Enhanced';
    section.append(title, card);
    group.append(section);
  } else group.append(card);
}
if (calibration) setupCalibration(cards[0], cards[1]);
renderToggles();
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const speed = input('speed');
speed.addEventListener('change', () => setState('sensor.model_y_speed', String(Math.max(0, Number(speed.value) || 0))));
const diagnostics = document.getElementById('diagnostics')!;
const pivotToggle = document.getElementById('show-pivot') as HTMLInputElement;
const pivotMarkers = new Map<any, THREE.Mesh>();
function updateDiagnostics() {
  diagnostics.textContent = cards.map(card => {
    const vehicle = card.vehicle;
    const wheel = vehicle?.wheelAsset;
    const materials = new Set<string>();
    vehicle?.wheelSpinners[0]?.group.traverse((object: THREE.Mesh) => {
      if (object.isMesh) for (const material of [object.material].flat()) materials.add(material.name);
    });
    if (vehicle && pivotToggle.checked && !pivotMarkers.has(card)) {
      const marker = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8),
        new THREE.MeshBasicMaterial({ color: 0x00ffff, depthTest: false }));
      marker.renderOrder = 99;
      pivotMarkers.set(card, marker);
      card.scene.add(marker);
    }
    const marker = pivotMarkers.get(card);
    if (marker && vehicle) {
      marker.position.copy(vehicle.inspectionCenter);
      marker.visible = pivotToggle.checked;
      card.wake(0);
    }
    return [
      card.config.instance_id, `Camera: ${card.activePreset ?? 'loading'}`,
      `Requested wheel: ${card.config.wheels ?? 'Pack default'}`,
      `Resolved wheel: ${vehicle?.wheelName ?? 'loading'}`,
      ...(wheel ? [`Asset: ${wheel.internal} · ${wheel.path}`, `Materials: ${[...materials].join(', ')}`] : []),
    ].join('\n');
  }).join('\n\n');
}
pivotToggle.onchange = updateDiagnostics;
const cameras = document.getElementById('cameras')!;
window.addEventListener('origami-tesla-camera-changed', event => {
  const detail = (event as CustomEvent).detail;
  updateDiagnostics();
  if (detail.instanceId !== 'primary') return;
  cameras.replaceChildren(...['default', ...detail.presets].map((preset: string) => {
    const button = document.createElement('button');
    button.textContent = preset;
    button.classList.toggle('on', preset === detail.preset);
    button.onclick = () => {
      for (const card of calibration ? configs : configs.slice(0, 1)) {
        window.dispatchEvent(new CustomEvent('origami-tesla-camera', {
          cancelable: true, detail: { instanceId: card.instance_id, preset },
        }));
      }
    };
    return button;
  }));
});
for (const dimension of ['width', 'height']) {
  const el = input(dimension);
  el.addEventListener('change', () => {
    const size = Number(el.value);
    const value = Number.isFinite(size) && size > 0 ? `${size}px` : '';
    for (const card of calibration ? cards : cards.slice(0, 1)) {
      if (dimension === 'width') card.style.width = value;
      else card.style.setProperty('--origami-tesla-height', value);
    }
  });
}
(window as any).__mock = { setState, states, cards, hass: () => hass };
