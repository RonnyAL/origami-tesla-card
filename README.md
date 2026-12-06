# Origami Tesla

Origami Tesla is an independent Home Assistant integration and Lovelace card for the Origami dashboard, based on Koen
Hendriks's [Tesla View](https://github.com/koenhendriks/tesla-view). It renders a user-supplied vehicle pack in a live
Three.js scene. Home Assistant entities drive closures, wheel motion, lights, charging and cabin airflow.
The visual editor discovers options from installed packs and lets you map entities from Tesla Fleet, BLE, MQTT or
other integrations.

## Install from a local build

Requires Home Assistant 2024.7 or later. Build the integration ZIP on a development machine.

```bash
npm --prefix card ci
python3 tools/release.py package /tmp/origami_tesla.zip
```

The packaging command builds the card into a fresh directory and includes only the files needed by the integration.
Extract the ZIP contents into `<config>/custom_components/origami_tesla/`. Restart Home Assistant and add
**Origami Tesla** under **Settings → Devices & services**. The integration registers a module resource in storage
mode. For YAML resources, add the full module URL printed in the Home Assistant log. Its path is
`/origami_tesla/origami-tesla-card.js`, and the query includes the asset route and cache revisions.

### HACS

Add this project as a HACS custom repository in the **Integration** category. Update Origami Tesla from that repository
and restart Home Assistant so it registers the versioned frontend resource. Reload the dashboard. The release attaches
`origami_tesla.zip`, and previously imported packs remain in the integration’s data directory. [GitHub releases](https://github.com/RonnyAL/origami-tesla-card/releases)

### Coexistence with Tesla View

Origami Tesla uses its own config entry, resource, data directory and custom element. If you want to use your existing
vehicle settings, copy the dashboard card configuration, change `type` to `custom:origami-tesla-card` and upload the
original pack ZIP to Origami Tesla. Both integrations can use the same Home Assistant entities. Existing Tesla View
cards continue using their own resource and installed packs.

## Asset pack

Supply a compatible format-1 ZIP you are entitled to use. You can build a pack locally from your own copy of the Tesla
app with [tesla-view-extractor](https://github.com/koenhendriks/tesla-view-extractor) or provide a compatible pack from
another source. The [pack format](https://github.com/koenhendriks/tesla-model-extractor/blob/main/docs/asset-pack-format.md)
describes the required manifest and optional capabilities. This card requires a GLB vehicle scene.

Upload the ZIP during setup or under **Settings → Devices & services → Origami Tesla → Configure → Upload asset pack**.
When no pack is installed, the **Repairs** issue offers the same upload. Packs persist under
`<config>/origami_tesla/packs/` across integration updates. Additional uploads can add vehicles or replace packs with
overlapping model IDs. **Configure → Remove** removes a pack from Origami Tesla.

Keep all packs and Tesla app material outside the source checkout. Supply packs privately to your Home Assistant
installation. Home Assistant serves the pack files from `/origami_tesla_assets/` without requiring a login.
Use a private installation or restrict external access to that route before importing a pack.

## Add the card

Pick **Origami Tesla** in the card picker. The visual editor reads models, wheels, paint choices and camera presets
from the installed packs. The card has a transparent viewport. Drag to inspect the vehicle and pinch to zoom. Vehicle controls belong in the surrounding dashboard.

```yaml
type: custom:origami-tesla-card
device_id: <your Tesla Fleet vehicle device>
model: bayberry
paint: UltraRed
wheels: Crossflow19
camera: parked
instance_id: garage-y
aspect_ratio: "2:1"
camera_animations: true
interactive: true
inspection_timeout: 3
```

The viewport follows its parent’s width. Set `height` in pixels to use a fixed height or set `aspect_ratio` to change
the default 2:1 viewport. A containing component can set `--origami-tesla-height` or `--origami-tesla-aspect-ratio`
on the card. The editor also offers wheel, trim, plate, seats, right-hand-drive and cable choices where the pack
supports them. Home Assistant’s system reduced-motion setting applies to camera and roof transitions.

### Mapping entities

The selected Fleet device supplies automatic mappings for supported closures, cable, charging, speed, gear and climate.
The card prefers speed and gear from Tesla Telemetry when its vehicle identifier matches the selected Fleet device.
If a streamed reading is unavailable, its Fleet counterpart can supply the state. An explicit mapping in **Entities**
or YAML always takes priority.

```yaml
entities:
  frunk: cover.model_y_frunk
  trunk: cover.model_y_trunk
  charge_port: cover.model_y_charge_port_door
  charge_cable: binary_sensor.ble_charge_cable_connected
  charging: sensor.model_y_charging
  speed: sensor.model_y_speed
  driving: sensor.model_y_shift_state
  climate: climate.model_y_driver_temperature
  door_fl: binary_sensor.model_y_front_driver_door
  headlights: binary_sensor.ble_headlights
states:
  headlights: { on: ["on", "true", "1"] }
  charging: { charging: [charging, starting], complete: [complete], stopped: [stopped, no_power] }
```

Use actual speed for wheel motion. The card handles km/h, mph, m/s and knots, reverses the wheels in reverse gear,
and stops them in Park or at zero speed. If speed is unavailable, a mapped movement sensor can still drive the wheels.
A gear reading by itself can only tell the card whether the car is in Drive or Reverse. Headlights can use their own
entity. Unmapped low beams, daytime running lights and tail lights can optionally follow driving. [Climate and lighting mappings](docs/climate-lighting.md)

[Charging cable configuration and state values](docs/charging.md)

### Camera and climate

Configure an initial `camera` and set `instance_id` when another dashboard component needs to select a preset.
Camera requests stay within the viewing browser. A manually mapped `entities.camera_preset` remains available
for testing with a shared HA selector. Turning on HVAC animates supported packs while the viewing perspective
continues to follow its own settings. [External camera API](docs/camera-api.md)

The climate camera reveals pack-defined cabin cutaway materials. Packs with [baked cabin airflow](docs/airflow-pack.md)
also animate heating and cooling. Existing packs, including the original format-1 packs, still load after upgrading.
Reimport an enhanced private pack to add the new airflow profile. An explicitly mapped camera entity still works.
A card that previously relied on the automatic shared selector can explicitly map it under **Entities** or use
the browser-local API. Set `interactive: false` for a fully gesture-transparent canvas. Older `hotspots`, `actions`, `transparent`, and `theme` options can be removed.

### Rendering profile

The enhanced studio renderer is the default. Set `rendering_profile: legacy` in the card YAML to use the
previous lighting. Both profiles work with existing asset packs. [Rendering calibration](docs/rendering-calibration.md)

## Development

The mock harness and built-bundle smoke server share a dedicated data directory outside the checkout. Set
`ORIGAMI_TESLA_DEV_DIR` to an absolute path to override the default sibling `.origami-tesla-dev/` directory.

```bash
# Run from the repository root
npm --prefix card ci
npm --prefix card run dev:assets -- "$PWD/../packs/tesla-view-pack-bayberry.zip"
npm --prefix card run dev        # http://127.0.0.1:5174/dev/index.html
npm --prefix card run typecheck
npm --prefix card test
npm --prefix card run build
python3 tools/smoke-server.py    # http://127.0.0.1:8767/
python3 tools/release.py check
```

Use `?calibrate` for the side-by-side legacy and studio preview. [Rendering calibration](docs/rendering-calibration.md)

The mock harness can simulate cable states, lighting, HVAC, seat and steering levels, manual inspection, and viewport dimensions. Select the climate camera
to exercise roof cutaway. Append `?second=model3_high` to load a second independently targeted card. Use the optional [throwaway Home Assistant](dev-hass/README.md) for the config and Repairs flows and the native editor.
Production serves the built JavaScript and uploaded packs directly from Home Assistant. See [AGENTS.md](AGENTS.md)
for repository rules and the [technical roadmap](docs/roadmap.md) for renderer and dashboard milestones.

## License and trademarks

Origami Tesla preserves the upstream [MIT license](LICENSE) and [attribution](NOTICE). It is an independent community
project. Tesla and its vehicle names are trademarks of Tesla, Inc.
