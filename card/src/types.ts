import type { ComfortLevel, VisualChannel } from './ha/visual-signals';

export interface HassEntity {
  entity_id: string;
  state: string;
  attributes: Record<string, any>;
  last_changed?: string;
  last_updated?: string;
}

/** The subset of the Home Assistant frontend `hass` object the card uses. */
export interface HomeAssistant {
  states: Record<string, HassEntity>;
  themes?: { darkMode?: boolean };
  language?: string;
  callService(domain: string, service: string, data?: Record<string, any>, target?: Record<string, any>): Promise<any>;
  callWS<T = any>(msg: Record<string, any>): Promise<T>;
}

export type ChannelId = VisualChannel
  | 'frunk' | 'trunk' | 'charge_port' | 'lock'
  | 'door_fl' | 'door_fr' | 'door_rl' | 'door_rr'
  | 'window_fl' | 'window_fr' | 'window_rl' | 'window_rr'
  | 'charge_cable' | 'charging' | 'headlights' | 'drl' | 'flash_lights'
  | 'driving' | 'speed' | 'climate' | 'camera_preset';

export type ChargingState = 'charging' | 'complete' | 'stopped' | 'waiting' | 'disconnected' | 'unknown';

export interface ActionConfig {
  action: string;                 // "domain.service"
  target?: Record<string, any>;
  data?: Record<string, any>;
}

export interface CardConfig {
  type: string;
  device_id?: string;
  model?: string;                 // model id / alias / codename from the asset pack (default: the pack's default model)
  trim?: 'premium' | 'performance';
  paint?: string;                 // paint name from the pack
  wheels?: string;                // API wheel name from the pack (e.g. Crossflow19)
  plate?: 'eu' | 'us';
  seats?: 5 | 7;
  cable?: string;                 // auto | CCS | EU | US …
  rhd?: boolean;
  rendering_profile?: 'legacy' | 'enhanced';
  theme?: 'auto' | 'dark' | 'light';
  camera?: string;                // initial preset from the pack
  instance_id?: string;           // unique browser-local camera event target
  camera_animations?: boolean;    // camera and roof transitions, respecting system reduced motion
  aspect_ratio?: string;          // e.g. "16:9"
  height?: number;                // px, overrides aspect_ratio
  interactive?: boolean;          // local camera inspection
  inspection_timeout?: number;    // seconds after the final gesture
  transparent?: boolean;
  hotspots?: boolean;
  infer_brake_lights?: boolean;
  infer_drive_lights?: boolean;
  entities?: Partial<Record<ChannelId, string>>;
  states?: Partial<Record<ChannelId, Record<string, string[]>>>;
  actions?: Record<string, ActionConfig>;
}

export interface VehicleState extends Record<ComfortLevel, number> {
  high_beams: boolean; turn_signal: 'left' | 'right' | 'both' | 'off'; hazards: boolean;
  parking_lights: boolean; brake_lights: boolean; reverse_lights: boolean;
  front_defrost: boolean; rear_defrost: boolean; seat_auto_fl: boolean; seat_auto_fr: boolean; steering_auto: boolean;
  fan_strength: number; right_temperature: string;
  preconditioning: boolean; defrost_preconditioning: boolean; wiper_heat: boolean;
  frunk: boolean; trunk: boolean; charge_port: boolean; lock: boolean | undefined;
  door_fl: boolean; door_fr: boolean; door_rl: boolean; door_rr: boolean;
  window_fl: boolean; window_fr: boolean; window_rl: boolean; window_rr: boolean;
  charge_cable: boolean; charging: ChargingState; headlights: boolean; drl: boolean;
  speed: number;                   // signed metres per second
  climate: boolean;
  climate_heating: boolean;
}
