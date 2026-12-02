# Climate and lighting

Choose the **Tesla Fleet device** to discover enabled entities from the matching Tesla Fleet Telemetry device. Discovery
matches the vehicle's registry identifiers. If two entries could supply the same signal or your integration uses a
different entity layout, choose the entity explicitly. Set these under **Entities** in the visual editor or under
`entities` in the renderer YAML. The renderer sends no vehicle commands.

| Renderer mapping | Telemetry signal or HA state |
| --- | --- |
| `high_beams`, `turn_signal`, `hazards` | LightsHighBeams, LightsTurnSignal, LightsHazardsActive |
| `driving`, `speed` | Gear and VehicleSpeed. Reverse gear lights up the reverse lamp even while stopped. |
| `brake_lights`, `brake_pedal` | Direct light state if you have it. With **Infer brake lights from brake pedal** enabled, BrakePedal supplies an estimate that can miss regenerative braking. |
| `headlights`, `drl`, `parking_lights` | Explicit lamp states from an external source. With **Infer exterior lights while driving** enabled, unmapped low beams, DRLs and tail lights follow driving. |
| `climate` | HA climate entity or on/off state. A climate entity's `hvac_action: heating` selects the warm tint. |
| `front_defrost`, `rear_defrost` | DefrostMode and RearDefrostEnabled or explicitly mapped on/off states. Front `normal`, `max` and `auto_defog` activate the front effect. |
| `seat_heat_fl`, `seat_heat_fr`, `seat_heat_rl`, `seat_heat_rc`, `seat_heat_rr` | SeatHeaterLeft, SeatHeaterRight, SeatHeaterRearLeft, SeatHeaterRearCenter, SeatHeaterRearRight |
| `seat_vent_fl`, `seat_vent_fr`, `seat_auto_fl`, `seat_auto_fr` | ClimateSeatCoolingFrontLeft/Right and AutoSeatClimateLeft/Right |
| `steering_heat`, `steering_auto` | HvacSteeringWheelHeatLevel and HvacSteeringWheelHeatAuto |
| `fan_speed`, `fan_status`, `right_temperature` | HvacFanSpeed, numeric HvacFanStatus, HvacRightTemperatureRequest |
| `preconditioning`, `defrost_preconditioning`, `wiper_heat` | Optional signal mappings for PreconditioningEnabled, DefrostForPreconditioning, and WiperHeatEnabled. These currently have no separate effect. |

Indicators blink locally. Packs with a dedicated high-beam group show it. Both the Model Y Juniper and 2021
Model 3 test packs share their headlight geometry for the high-beam indication.
Seat and steering temperatures use icons at the imported markers in climate view. Heat and ventilation accept
levels 0–3 or `off`, `low`, `medium` and `high`. Turn signal accepts `off`, `left`, `right` and `both`.
Several channels accept custom values through the existing YAML `states` option.

## Pack compatibility

Existing packs keep their geometry, paint, and airflow. If a pack includes windshield meshes, the card can shade
them with translucent material. The optional per-model `climate_effects` block adds independently imported
front and rear `{ atlas, columns, rows, duration_s }` opacity maps and a `ventilated_front_seats` capability flag.
The front atlas animates while the rear atlas can contain a single frame. Both atlases are grayscale, and their
paths are relative to the installed pack. Asset files are supplied privately with the pack.

For the tested Model Y and Model 3, the revised private packs add the animated front windshield mask and the rear
window pattern. The Model Y pack enables front-seat ventilation. The 2021 Model 3 pack leaves it disabled.
The existing 24 fps cabin airflow is retained. Front defrost temporarily suppresses the ordinary cabin airflow.
