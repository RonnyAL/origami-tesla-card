import type { CardConfig, ChannelId, ChargingState, HassEntity, HomeAssistant } from '../types';

/**
 * Channels turn Home Assistant entities into vehicle state. Every channel can be mapped to any entity of any
 * integration (`entities:`), with optional custom on/enum states (`states:`) and service overrides (`actions:`).
 * Defaults follow the core Tesla Fleet integration.
 */
export const CHANNELS: ChannelId[] = [
  'frunk', 'trunk', 'charge_port', 'lock', 'door_fl', 'door_fr', 'door_rl', 'door_rr',
  'window_fl', 'window_fr', 'window_rl', 'window_rr', 'charge_cable', 'charging', 'headlights', 'drl', 'flash_lights',
  'driving', 'speed', 'climate', 'camera_preset',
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

interface RegistryEntry { entity_id: string; device_id?: string | null; translation_key?: string | null; platform?: string; disabled_by?: string | null }
interface RegistryDevice { id: string; identifiers?: [string, string][] }
type MotionEntities = Partial<Record<'speed' | 'driving', string>>;

/** Use Tesla Telemetry motion only when its vehicle identifier matches the selected Fleet device. */
async function discoverTelemetryMotion(
  hass: HomeAssistant, config: CardConfig, reg: RegistryEntry[],
): Promise<MotionEntities> {
  const entities: MotionEntities = {};
  const channels = [['speed', 'vehicle_speed'], ['driving', 'gear']] as const;
  const automatic = channels.filter(([channel]) => !config.entities?.[channel]);
  const telemetry = reg.filter(e => e.platform === 'tesla_telemetry' && !e.disabled_by
    && e.entity_id.startsWith('sensor.') && automatic.some(([, key]) => key === e.translation_key));
  if (!telemetry.length) return entities;

  const devices = await hass.callWS<RegistryDevice[]>({ type: 'config/device_registry/list' });
  const fleet = devices.find(d => d.id === config.device_id);
  const vin = fleet?.identifiers?.find(([domain, id]) => domain === 'tesla_fleet' && /^[A-HJ-NPR-Z0-9]{17}$/i.test(id))?.[1];
  if (!vin) return entities;
  const matching = new Set(devices.filter(d => d.identifiers?.some(([domain, id]) =>
    domain === 'tesla_telemetry' && id.toUpperCase() === vin.toUpperCase())).map(d => d.id));
  for (const [channel, key] of automatic) {
    const candidates = telemetry.filter(e => e.device_id && matching.has(e.device_id) && e.translation_key === key);
    if (candidates.length === 1) entities[channel] = candidates[0].entity_id;
  }
  return entities;
}

/** Resolve the entity for every channel: explicit `entities:` first, then the device's entity registry. */
export async function resolveEntities(hass: HomeAssistant, config: CardConfig) {
  const entities: Partial<Record<ChannelId, string>> = {};
  const motionFallback: MotionEntities = {};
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
      const streamed = await discoverTelemetryMotion(hass, config, reg);
      for (const channel of ['speed', 'driving'] as const) {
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
  const domain = entity.entity_id.split('.')[0];
  if (domain === 'cover') return s === 'open' || s === 'opening';
  if (domain === 'lock') return s === 'locked' || s === 'locking';
  if (domain === 'climate' && channel === 'climate') return s !== 'off';
  return s === 'on' || s === 'true' || s === '1' || s === 'open';
}

const SPEED_UNITS: Record<string, number> = { 'm/s': 1, 'mph': 0.44704, 'mi/h': 0.44704, 'km/h': 1 / 3.6, 'kn': 1852 / 3600 };

/** Measured motion takes priority. A mapped motion signal can stand in for an unavailable speed sensor. */
export function readDriveSpeed(speed: HassEntity | undefined, gear: HassEntity | undefined, config: CardConfig): number {
  const mode = availableState(gear);
  const custom = config.states?.driving;
  const reverse = !!mode && has(custom?.reverse ?? ['r', 'reverse', 'reversing'], mode);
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
    disconnected: custom?.disconnected || ['disconnected', 'off'],
  };
  for (const [k, v] of Object.entries(table)) if (has(v, s)) return k as ChargingState;
  if (readBool(entity, 'charging', config)) return 'charging';
  return 'unknown';
}
