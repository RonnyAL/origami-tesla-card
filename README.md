# Origami Tesla

Origami Tesla is an independent Home Assistant integration and Lovelace card for the Origami dashboard, based on Koen
Hendriks's [Tesla View](https://github.com/koenhendriks/tesla-view). It renders a user-supplied vehicle pack in a live
Three.js scene. Home Assistant entities drive doors, windows, frunk, trunk, charge port, charging, locks and lights.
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

Once a release is available, add this project as a HACS custom repository with the **Integration** category.
HACS installs the `origami_tesla.zip` attached to a GitHub release. Use the local ZIP above for pre-release testing.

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

Pick **Origami Tesla** from the card picker: the visual editor lists the models, wheels, paints, camera presets and options
your packs provide, plus an *Entities* section with a picker per channel. The default view is display-only with a
transparent background. Place your controls elsewhere on the dashboard, or opt into the card controls with
`interactive: true`. Or use YAML:

```yaml
type: custom:origami-tesla-card
device_id: <your Tesla Fleet vehicle device>   # entities are auto-mapped from this device
model: bayberry        # a model id from your pack (see the editor); default: the pack's default model
trim: premium          # premium | performance (when the model has a performance variant)
paint: UltraRed        # paint name from the pack; default: the app's fallback paint
wheels: Crossflow19    # API wheel name from the pack; default: the model's default wheel
plate: eu              # eu | us
seats: 5               # 5 | 7 (when the model has a 7-seat variant)
cable: auto            # auto | CCS | EU | US … (charge cable model)
rhd: false             # right-hand drive interior
transparent: true      # default. Set false for a solid, theme-dependent background
theme: auto            # for a solid background. auto (follows HA dark mode) | dark | light
camera: parked         # default framing. Other presets come from the pack
aspect_ratio: "16:9"   # or height: 360
interactive: false     # default. Enables orbit and optional hotspots when true
```

### Mapping entities

With `device_id` the card discovers supported Tesla Fleet entities by registry `translation_key`
(`vehicle_state_ft` → frunk, `vehicle_state_rt` → trunk, `charge_state_charge_port_door_open` → charge port,
`vehicle_state_locked` → lock, `vehicle_state_df/pf/dr/pr` → doors, `…_window` → windows, `charge_state_conn_charge_cable`
→ cable, `charge_state_charging_state` → charging, `drive_state_speed` → speed, `drive_state_shift_state` → driving,
`driver_temp` → climate, `flash_lights` → flash). If a Fleet speed or gear entity is disabled or missing, the card looks
for the corresponding Tesla Telemetry sensor on a device with the same VIN. You can point any channel at any
entity in the visual editor (*Entities* section) or in YAML:

```yaml
entities:
  frunk: cover.model_y_frunk
  trunk: cover.model_y_trunk
  charge_port: cover.model_y_charge_port_door
  charge_cable: binary_sensor.ble_charge_cable_connected
  charging: sensor.model_y_charging          # charging|starting → flow, complete → solid, stopped|no_power → amber pulse
  speed: sensor.model_y_speed                # km/h by default. m/s and mph also supported
  driving: sensor.model_y_shift_state        # D/R or a binary driving signal when speed is unavailable
  climate: climate.model_y_driver_temperature
  camera_preset: input_select.tesla_camera   # optional override of the integration's shared selector
  lock: lock.model_y_lock
  door_fl: binary_sensor.model_y_front_driver_door      # door_fr door_rl door_rr, window_fl … window_rr
  headlights: binary_sensor.ble_headlights   # no Fleet equivalent – optional
  drl: …
  flash_lights: button.model_y_flash_lights
states:                                       # what counts as "on" / which enum values mean what (YAML only)
  headlights: { on: ["on", "true", "1"] }
  charging: { charging: [charging, starting], complete: [complete], stopped: [stopped, no_power] }
actions:                                      # override the service a hotspot calls (YAML only)
  trunk_open: { action: cover.open_cover, target: { entity_id: cover.model_y_trunk } }
  # keys: frunk_open trunk_open trunk_close charge_port_open charge_port_close lock unlock flash_lights
```

Default readers: `cover` open/opening → open, `lock` locked → locked, everything else `on`. Commands are shown
optimistically for up to 60 s until the entity confirms; failures (e.g. missing vehicle command key) show a toast. The
frunk can only be opened – the Tesla API has no close command, so its hotspot says so once open.

Wheel spin uses the speed reading and reverses in reverse gear. Map **Vehicle speed** when the reading comes from a
separate telemetry device. A reading of zero stops the wheels. When speed is
unavailable, drive, reverse or an on/off driving entity supplies a representative animation speed. Without a mapped
DRL entity, the pack’s daytime running lights follow motion. Headlights follow their own entity.

### Climate and camera controls

A climate entity in an active mode, or a mapped on/off signal, shows airflow on packs with [baked cabin airflow](docs/airflow-pack.md).
The climate camera fades the roof when the pack supplies cutaway materials. Existing packs continue to load and
animate vehicle state. The card follows the integration’s
**Origami Tesla Camera** selector (`select.origami_tesla_camera`) by default. Use it in other dashboard cards or automations. Select
`climate` when opening your climate controls and `default` when closing them. `default` returns to the card’s
configured camera while airflow continues to follow the climate entity.

```yaml
action: select.select_option
target:
  entity_id: select.origami_tesla_camera
data:
  option: climate  # use default to return to the card's camera
```

The selector can be shared across cards. Map your own `input_select` for independent camera controls or for additional
preset names from your pack. Cards fall back to their configured camera when a requested preset is unavailable.

## Development

The mock harness and built-bundle smoke server share a dedicated data directory outside the checkout. Set
`ORIGAMI_TESLA_DEV_DIR` to an absolute path to override the default sibling `.origami-tesla-dev/` directory.

```bash
# Run from the repository root
npm --prefix card ci
npm --prefix card run dev:assets -- "$PWD/../packs/tesla-view-pack-bayberry.zip"
npm --prefix card run dev        # http://127.0.0.1:5174/dev/index.html
npm --prefix card run typecheck
npm --prefix card run build
python3 tools/smoke-server.py    # http://127.0.0.1:8767/
python3 tools/release.py check
```

Use the optional [throwaway Home Assistant](dev-hass/README.md) for the config and Repairs flows and the native editor.
Production serves the built JavaScript and uploaded packs directly from Home Assistant. See [AGENTS.md](AGENTS.md)
for repository rules and the [technical roadmap](docs/roadmap.md) for renderer and dashboard milestones.

## License and trademarks

Origami Tesla preserves the upstream [MIT license](LICENSE) and [attribution](NOTICE). It is an independent community
project. Tesla and its vehicle names are trademarks of Tesla, Inc.
