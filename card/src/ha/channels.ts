import { SEAT_LEVELS, VISUAL_CHANNELS, VISUAL_SIGNALS } from './visual-signals';
import type { CardConfig, ChannelId, ChargingState, HassEntity, HomeAssistant, VehicleState } from '../types';

/**
 * Channels turn Home Assistant entities into vehicle state. Every channel can be mapped to any entity of any
 * integration (`entities:`), with optional custom on/enum states (`states:`) and service overrides (`actions:`).
 * Defaults follow the core Tesla Fleet integration.
 */
export const CHANNELS: ChannelId[] = [
  'frunk', 'trunk', 'charge_port', 'lock', 'door_fl', 'door_fr', 'door_rl', 'door_rr',
  'window_fl', 'window_fr', 'window_rl', 'window_rr', 'charge_cable', 'charging', 'headlights', 'drl', 'flash_lights',
  'driving', 'speed', 'climate', 'camera_preset', ...VISUAL_CHANNELS,
];

/** Tesla Fleet entity-registry translation_key (+ domain) → channel. Driver side = left for LHD cars. */
const DISCOVERY: { key: string; domain: string; channel: ChannelId; rhdChannel?: ChannelId }[] = [
  { key: 'vehicle_state_ft', domain: 'cover', channel: 'frunk' },
  { key: 'vehicle_state_rt', domain: 'cover', channel: 'trunk' },
  { key: 'charge_state_charge_port_door_open', domain: 'cover', channel: 'charge_port' },
  { key: 'vehicle_state_locked', domain: 'lock', channel: 'lock' },
  { key: 'vehicle_state_df', domain: 'binary_sensor', channel: 'door_fl', rhdChannel: 'door_fr' },
  { key: 'vehicle_state_pf', domain: 'binary_sensor', channel: 'door_fr', rhdChannel: 'door_fl' },
  { key: 'vehicle_state_dr', domain: 'binary_sensor', channel: 'door_rl', rhdChannel: 'door_rr' },
  { key: 'vehicle_state_pr', domain: 'binary_sensor', channel: 'door_rr', rhdChannel: 'door_rl' },
  { key: 'vehicle_state_fd_window', domain: 'binary_sensor', channel: 'window_fl', rhdChannel: 'window_fr' },
  { key: 'vehicle_state_fp_window', domain: 'binary_sensor', channel: 'window_fr', rhdChannel: 'window_fl' },
  { key: 'vehicle_state_rd_window', domain: 'binary_sensor', channel: 'window_rl', rhdChannel: 'window_rr' },
  { key: 'vehicle_state_rp_window', domain: 'binary_sensor', channel: 'window_rr', rhdChannel: 'window_rl' },
  { key: 'charge_state_conn_charge_cable', domain: 'binary_sensor', channel: 'charge_cable' },
  { key: 'charge_state_charging_state', domain: 'sensor', channel: 'charging' },
  { key: 'drive_state_shift_state', domain: 'sensor', channel: 'driving' },
  { key: 'drive_state_speed', domain: 'sensor', channel: 'speed' },
  { key: 'driver_temp', domain: 'climate', channel: 'climate' },
  { key: 'flash_lights', domain: 'button', channel: 'flash_lights' },
];

for (const channel of SEAT_LEVELS) {
  if (channel.startsWith('seat_vent')) continue;
  const key = 'climate_state_' + VISUAL_SIGNALS[channel][2];
  DISCOVERY.push({ channel, key, domain: 'select' });
}

interface RegistryEntry { entity_id: string; unique_id?: string; device_id?: string | null; translation_key?: string | null; platform?: string; disabled_by?: string | null }
interface RegistryDevice { id: string; identifiers?: [string, string][] }
type Mappings = Partial<Record<ChannelId, string>>;

/** Use enabled entities only on the Telemetry device with the selected Fleet vehicle's VIN. */
async function discoverTelemetry(hass: HomeAssistant, config: CardConfig, reg: RegistryEntry[]): Promise<Mappings> {
  const entities: Mappings = {};
  const telemetry = reg.filter(e => e.platform === 'tesla_telemetry' && !e.disabled_by);
  if (!telemetry.length) return entities;
  const devices = await hass.callWS<RegistryDevice[]>({ type: 'config/device_registry/list' });
  const fleet = devices.find(d => d.id === config.device_id);
  const vin = fleet?.identifiers?.find(([domain, id]) => domain === 'tesla_fleet' && /^[A-HJ-NPR-Z0-9]{17}$/i.test(id))?.[1].toLowerCase();
  if (!vin) return entities;
  const matching = new Set(devices.filter(d => d.identifiers?.some(([domain, id]) =>
    domain === 'tesla_telemetry' && id.toLowerCase() === vin)).map(d => d.id));

  const signals: [ChannelId, string, string][] = [
    ['speed', 'sensor', 'vehicle_speed'], ['driving', 'sensor', 'gear'],
    ['frunk', 'binary_sensor', 'door_frunk'], ['trunk', 'binary_sensor', 'door_trunk'],
    ...VISUAL_CHANNELS.map(channel => [channel, VISUAL_SIGNALS[channel][1], VISUAL_SIGNALS[channel][2]] as [ChannelId, string, string]),
  ];
  for (const axle of ['front', 'rear'] as const) {
    for (const side of ['driver', 'passenger'] as const) {
      const left = (side === 'driver') !== !!config.rhd;
      const position = (axle === 'front' ? 'f' : 'r') + (left ? 'l' : 'r');
      for (const kind of ['door', 'window']) signals.push([`${kind}_${position}` as ChannelId, 'binary_sensor', `${kind}_${axle}_${side}`]);
    }
  }
  for (const [channel, domain, key] of signals) {
    if (!key || config.entities?.[channel]) continue;
    const genericSignal = key === 'steering_wheel_heat_level' ? 'hvac_steering_wheel_heat_level' : key;
    const catalogId = vin + '_signal_' + genericSignal.replaceAll('_', '');
    const candidates = telemetry.filter(e => {
      if (!matching.has(e.device_id || '')) return false;
      // Catalog additions in 0.15.x are sensors even when the protobuf field is boolean.
      const unique = e.unique_id?.toLowerCase();
      if (e.entity_id.startsWith('sensor.') && unique === catalogId) return true;
      return e.entity_id.startsWith(domain + '.') && (unique === `${vin}_${key}_telemetry` || e.translation_key === key);
    });
    if (candidates.length === 1) entities[channel] = candidates[0].entity_id;
  }
  return entities;
}

/** Resolve the entity for every channel: explicit `entities:` first, then the device's entity registry. */
export async function resolveEntities(hass: HomeAssistant, config: CardConfig) {
  const entities: Partial<Record<ChannelId, string>> = {};
  const motionFallback: Mappings = {};
  let registryUnavailable = false;
  if (config.device_id) {
    try {
      const reg = await hass.callWS<RegistryEntry[]>({ type: 'config/entity_registry/list' });
      for (const e of reg) {
        if (e.device_id !== config.device_id || e.disabled_by) continue;
        const domain = e.entity_id.split('.')[0];
        const d = DISCOVERY.find(x => x.key === e.translation_key && x.domain === domain);
        if (d) entities[config.rhd && d.rhdChannel ? d.rhdChannel : d.channel] = e.entity_id;
      }
      const streamed = await discoverTelemetry(hass, config, reg);
      for (const channel of Object.keys(streamed) as ChannelId[]) {
        if (!streamed[channel]) continue;
        motionFallback[channel] = entities[channel];
        entities[channel] = streamed[channel];
      }
    } catch (err) {
      registryUnavailable = true;
      console.warn('origami-tesla-card: entity registry lookup failed', err);
    }
  }
  for (const [ch, id] of Object.entries(config.entities || {})) if (id) entities[ch as ChannelId] = id;
  return { entities, motionFallback, registryUnavailable };
}

const has = (list: string[] | undefined, s: string) => !!list?.some(x => String(x).toLowerCase() === s);

export function availableState(entity?: HassEntity): string | undefined {
  const state = entity?.state.trim().toLowerCase();
  return state && state !== 'unknown' && state !== 'unavailable' ? state : undefined;
}

/** boolean reading of an entity, by domain (cover: open/opening; lock: locked; else: on) or via `states.<channel>.on` */
export function readBool(entity: HassEntity | undefined, channel: ChannelId, config: CardConfig): boolean | undefined {
  const s = availableState(entity);
  if (!s) return undefined;
  const custom = config.states?.[channel];
  if (custom?.on) return has(custom.on, s);
  if (channel === 'front_defrost') {
    const mode = s.replace(/^defrost_?mode_?state_?/, '').replaceAll('_', '');
    if (['normal', 'max', 'autodefog'].includes(mode)) return true;
  }
  const domain = entity.entity_id.split('.')[0];
  if (domain === 'cover') return s === 'open' || s === 'opening';
  if (domain === 'lock') return s === 'locked' || s === 'locking';
  if (domain === 'climate' && channel === 'climate') return s !== 'off';
  return s === 'on' || s === 'true' || s === '1' || s === 'open';
}

const SPEED_UNITS: Record<string, number> = { 'm/s': 1, 'mph': 0.44704, 'mi/h': 0.44704, 'km/h': 1 / 3.6, 'kn': 1852 / 3600 };

/** Measured motion takes priority. A mapped motion signal can stand in for an unavailable speed sensor. */
export function readDriveSpeed(speed: HassEntity | undefined, gear: HassEntity | undefined, config: CardConfig): number {
  const mode = gearName(gear);
  const custom = config.states?.driving;
  const reverse = isReverse(gear, config);
  const motion = !!mode && has(custom?.on ?? ['driving', 'moving', 'on', 'true', '1'], mode);
  if (!motion && !reverse && mode && ['p', 'park', 'parked'].includes(mode)) return 0;
  const measured = availableState(speed);
  const value = measured === undefined ? NaN : Number(measured);
  if (Number.isFinite(value)) {
    const unit = String(speed.attributes.unit_of_measurement || 'km/h').trim().toLowerCase();
    const metresPerSecond = value * (SPEED_UNITS[unit] ?? SPEED_UNITS['km/h']);
    if (Math.abs(metresPerSecond) < 0.05) return 0;
    return reverse ? -Math.abs(metresPerSecond) : metresPerSecond;
  }
  return motion ? (reverse ? -2 : 2) : 0;
}

export function readCharging(entity: HassEntity | undefined, config: CardConfig): ChargingState {
  const s = availableState(entity);
  if (!s) return 'unknown';
  const custom = config.states?.charging;
  const table: Record<string, string[]> = {
    charging: custom?.charging || ['charging', 'starting'],
    complete: custom?.complete || ['complete'],
    stopped: custom?.stopped || ['stopped', 'no_power', 'nopower'],
    waiting: custom?.waiting || ['paused', 'scheduled', 'connected', 'plugged_in'],
    disconnected: custom?.disconnected || ['disconnected', 'off'],
  };
  for (const [k, v] of Object.entries(table)) if (has(v, s)) return k as ChargingState;
  if (readBool(entity, 'charging', config)) return 'charging';
  return 'unknown';
}

/** Physical connection takes precedence even if the session still reports charging after unplugging. */
export function readCableConnected(entity: HassEntity | undefined, charging: ChargingState, config: CardConfig): boolean {
  const state = availableState(entity);
  if (state) {
    const custom = config.states?.charge_cable?.on;
    if (custom) return has(custom, state);
    const value = state.replace(/[\s-]+/g, '_');
    if (['on', 'true', '1', 'open', 'connected', 'plugged', 'plugged_in', 'iec', 'sae', 'tesla',
      'type_2', 'type2', 'ccs', 'ccs2', 'nacs', 'eu', 'us', 'gb', 'gb_ac', 'gb_dc'].includes(value)) return true;
    if (['off', 'false', '0', 'closed', 'disconnected', 'unplugged', 'not_connected', 'none', '<invalid>'].includes(value)) return false;
  }
  return charging !== 'unknown' && charging !== 'disconnected';
}

/** A raw protobuf enum or the short state produced by the Telemetry integration. */
function gearName(entity?: HassEntity) {
  return availableState(entity)?.replace(/^shift_?state_?/, '');
}

function isReverse(entity: HassEntity | undefined, config: CardConfig) {
  const state = availableState(entity);
  if (!state) return false;
  const custom = config.states?.driving?.reverse;
  return custom ? has(custom, state) : ['r', 'reverse', 'reversing'].includes(gearName(entity) || '');
}

function turnSignal(entity: HassEntity | undefined, config: CardConfig): VehicleState['turn_signal'] {
  const raw = availableState(entity);
  if (!raw) return 'off';
  const short = raw.replace(/^turn_?signal_?state_?/, '');
  for (const direction of ['left', 'right', 'both'] as const) {
    const states = config.states?.turn_signal?.[direction];
    if (states ? has(states, raw) : short === direction) return direction;
  }
  return 'off';
}

function readLevel(entity: HassEntity | undefined, channel: typeof SEAT_LEVELS[number], cfg: CardConfig): number {
  const s = availableState(entity);
  if (!s) return 0;
  const keys = ['off', 'low', 'medium', 'high'];
  const index = keys.findIndex((key, i) => has(cfg.states?.[channel]?.[key] ?? [key, String(i)], s));
  if (index >= 0) return index;
  return readBool(entity, channel, cfg) ? 1 : 0;
}

/** Convert independent signals into display state. Explicit mappings also win when unavailable. */
export function readVisualState(ent: (ch: ChannelId) => HassEntity | undefined, cfg: CardConfig,
                               mappings: Mappings, speed: number): Partial<VehicleState> {
  const bool = (ch: ChannelId) => readBool(ent(ch), ch, cfg);
  const mode = gearName(ent('driving'));
  const reverse = isReverse(ent('driving'), cfg);
  const driving = reverse || ['d', 'drive', 'driving'].includes(mode || '') || Math.abs(speed) > 0;
  const inferDrive = !!cfg.infer_drive_lights && driving;
  const temperature = ent('right_temperature');
  const temp = availableState(temperature);
  const state: Partial<VehicleState> = {
    drl: mappings.drl ? !!bool('drl') : inferDrive,
    headlights: mappings.headlights ? !!bool('headlights') : inferDrive,
    parking_lights: mappings.parking_lights ? !!bool('parking_lights') : inferDrive,
    brake_lights: mappings.brake_lights ? !!bool('brake_lights') : !!cfg.infer_brake_lights && !!bool('brake_pedal'),
    reverse_lights: mappings.reverse_lights ? !!bool('reverse_lights') : reverse || (!mode && speed < 0),
    turn_signal: turnSignal(ent('turn_signal'), cfg),
    right_temperature: temp && Number.isFinite(Number(temp)) ? temp + (temperature?.attributes.unit_of_measurement || '°') : '',
  };
  for (const ch of ['high_beams', 'hazards', 'front_defrost', 'rear_defrost', 'seat_auto_fl', 'seat_auto_fr',
                    'steering_auto', 'preconditioning', 'defrost_preconditioning', 'wiper_heat'] as const) state[ch] = !!bool(ch);
  for (const ch of SEAT_LEVELS) state[ch] = readLevel(ent(ch), ch, cfg);
  const fan = [ent('fan_speed'), ent('fan_status')].find(e => Number.isFinite(Number(availableState(e))));
  const value = Number(availableState(fan));
  state.fan_strength = fan ? Math.max(0, Math.min(1, value / (fan.attributes.unit_of_measurement === '%' ? 100 : 7))) : 1;
  return state;
}
