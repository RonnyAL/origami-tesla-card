/** Optional HA channels and their matching Tesla Fleet Telemetry registry suffixes. */
export const VISUAL_SIGNALS = {
  high_beams: ['High beams', 'binary_sensor', 'lights_high_beams'],
  turn_signal: ['Turn signal', 'sensor', 'lights_turn_signal'],
  hazards: ['Hazard lights', 'binary_sensor', 'lights_hazards_active'],
  brake_lights: ['Brake lights', 'binary_sensor', ''],
  brake_pedal: ['Brake pedal', 'binary_sensor', 'brake_pedal'],
  parking_lights: ['Parking / tail lights', 'binary_sensor', ''],
  reverse_lights: ['Reverse lights', 'binary_sensor', ''],
  front_defrost: ['Front windshield defroster', 'sensor', 'defrost_mode'],
  rear_defrost: ['Rear defroster', 'binary_sensor', 'rear_defrost_enabled'],
  seat_heat_fl: ['Front left seat heat', 'sensor', 'seat_heater_left'],
  seat_heat_fr: ['Front right seat heat', 'sensor', 'seat_heater_right'],
  seat_heat_rl: ['Rear left seat heat', 'sensor', 'seat_heater_rear_left'],
  seat_heat_rc: ['Rear center seat heat', 'sensor', 'seat_heater_rear_center'],
  seat_heat_rr: ['Rear right seat heat', 'sensor', 'seat_heater_rear_right'],
  seat_vent_fl: ['Front left seat ventilation', 'sensor', 'climate_seat_cooling_front_left'],
  seat_vent_fr: ['Front right seat ventilation', 'sensor', 'climate_seat_cooling_front_right'],
  seat_auto_fl: ['Front left automatic seat climate', 'binary_sensor', 'auto_seat_climate_left'],
  seat_auto_fr: ['Front right automatic seat climate', 'binary_sensor', 'auto_seat_climate_right'],
  steering_heat: ['Steering wheel heat', 'sensor', 'steering_wheel_heat_level'],
  steering_auto: ['Automatic steering wheel heat', 'binary_sensor', 'hvac_steering_wheel_heat_auto'],
  fan_speed: ['Cabin fan speed', 'sensor', 'hvac_fan_speed'],
  fan_status: ['Cabin fan setting', 'sensor', 'hvac_fan_status'],
  right_temperature: ['Right temperature request', 'sensor', 'hvac_right_temperature_request'],
  preconditioning: ['Preconditioning', 'binary_sensor', 'preconditioning_enabled'],
  defrost_preconditioning: ['Defrost for preconditioning', 'binary_sensor', 'defrost_for_preconditioning'],
  wiper_heat: ['Wiper heater', 'binary_sensor', 'wiper_heat_enabled'],
} as const;

export type VisualChannel = keyof typeof VISUAL_SIGNALS;
export const VISUAL_CHANNELS = Object.keys(VISUAL_SIGNALS) as VisualChannel[];
export const LIGHT_CHANNELS = ['headlights', 'drl', 'high_beams', 'turn_signal', 'hazards', 'brake_lights', 'parking_lights', 'reverse_lights'] as const;
export const SEAT_LEVELS = ['seat_heat_fl', 'seat_heat_fr', 'seat_heat_rl', 'seat_heat_rc', 'seat_heat_rr', 'seat_vent_fl', 'seat_vent_fr', 'steering_heat'] as const;
export type ComfortLevel = typeof SEAT_LEVELS[number];
export const COMFORT_CHANNELS = [...SEAT_LEVELS, 'seat_auto_fl', 'seat_auto_fr', 'steering_auto', 'right_temperature'] as const;
