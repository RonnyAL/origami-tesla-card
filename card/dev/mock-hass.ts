// Minimal fake `hass` for developing the card without Home Assistant.
import '../src/origami-tesla-card';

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
  'sensor.model_y_charging': ['disconnected', 'charging', 'complete', 'stopped'],
  'sensor.model_y_shift_state': ['p', 'd', 'r', 'n'],
  'sensor.model_y_speed': ['0', '15', '60', 'unavailable'],
  'climate.model_y_climate': ['off', 'cool', 'heat'],
  'select.origami_tesla_camera': ['default', 'climate', 'drive', 'charging', 'top_down'],
};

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
const look: any = {};
for (const k of ['model', 'paint', 'wheels', 'trim', 'plate', 'camera', 'seats', 'cable', 'aspect_ratio', 'height']) if (params.get(k)) look[k] = params.get(k);
const configs: any[] = [
  { type: 'custom:origami-tesla-card', device_id: DEVICE, instance_id: 'primary',
    entities: { headlights: 'binary_sensor.ble_headlights' }, ...look },
];
if (params.get('second')) configs.push({ ...configs[0], instance_id: 'secondary', model: params.get('second'), camera: 'top_down' });
fetch((window as any).ORIGAMI_TESLA_ASSET_BASE + 'index.json', { cache: 'no-store' }).then(r => { if (!r.ok) throw 0; }).catch(() => { document.getElementById('hint')!.style.display = 'block'; });
for (const cfg of configs) {
  const card = document.createElement('origami-tesla-card') as any;
  card.setConfig(cfg); card.hass = hass; cards.push(card);
  document.getElementById('cards')!.appendChild(card);
}
renderToggles();
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const speed = input('speed');
speed.addEventListener('change', () => setState('sensor.model_y_speed', String(Math.max(0, Number(speed.value) || 0))));
const cameras = document.getElementById('cameras')!;
window.addEventListener('origami-tesla-camera-changed', event => {
  const detail = (event as CustomEvent).detail;
  if (detail.instanceId !== 'primary') return;
  cameras.replaceChildren(...['default', ...detail.presets].map((preset: string) => {
    const button = document.createElement('button');
    button.textContent = preset;
    button.classList.toggle('on', preset === detail.preset);
    button.onclick = () => window.dispatchEvent(new CustomEvent('origami-tesla-camera', {
      cancelable: true, detail: { instanceId: 'primary', preset },
    }));
    return button;
  }));
});
for (const dimension of ['width', 'height']) {
  const el = input(dimension);
  el.addEventListener('change', () => {
    const card = cards[0];
    const size = Number(el.value);
    const value = Number.isFinite(size) && size > 0 ? `${size}px` : '';
    if (dimension === 'width') card.style.width = value;
    else card.style.setProperty('--origami-tesla-height', value);
  });
}
(window as any).__mock = { setState, states, cards, hass: () => hass };
