# Origami Tesla technical roadmap

Origami Tesla is a Home Assistant integration and live Three.js card for the Origami dashboard. Start with two private
GLB vehicle packs. Use Model Y Juniper (`bayberry`) with UltraRed and Model 3 2021 (`model3_high`) with MidnightSilver
as the first visual acceptance cases. Keep reusable models, textures, animation data and presets in the user-supplied
packs. Derive scene behavior from the pack format and observed behavior, using independently written code.

## Upstream architecture at the fork

| Area | Current behavior |
| --- | --- |
| Home Assistant | One config entry. Setup, Options and Repairs share Home Assistant's file upload flow. The integration serves a static bundle and a separate persistent pack directory. It owns its Lovelace module resource and no-pack Repairs issue. |
| Pack store | The pure-Python store validates the ZIP and manifest, including format, model IDs, paths, symlinks and uncompressed size. It writes a merged index and stores each unpacked pack under a content-derived directory. Uploading a pack replaces installed packs with overlapping model IDs. |
| Build | TypeScript and Vite build a single ES module containing Lit and Three.js. The release ZIP contains integration sources, metadata, MIT attribution, original icons and that module. Home Assistant serves it directly. Docker is optional dev tooling. |
| Renderer | The card retains a renderer, scene, camera, controls and vehicle across entity updates. A GLB plus manifest overrides supplies geometry, materials, variants, lighting, markers and animation bindings. The renderer follows the upstream gamma-space setup with a pack-supplied environment. |
| Animation | Closure tracks interpolate position, rotation and scale and can reverse from their current time. Speed drives wheel rotation, and climate state drives cabin airflow. Camera preset changes transition from the current view. The frame loop sleeps when idle. Appearance configuration may reload the vehicle. |
| HA editor and entities | The editor uses pack metadata for appearance choices and has a picker for each supported channel. Explicit mappings override optional Tesla Fleet discovery. State aliases and action overrides are configurable in YAML. The card uses HA theme variables for text, alerts and links and uses the pack's light/dark scene background. |

The supplied packs both expose door, window, frunk, trunk and charge-port tracks and include the requested paint choices.
The local [airflow extension](airflow-pack.md) adds cabin airflow and a roof cutaway without requiring a new pack
format. Current gaps include inherited material and plate-name fallbacks and renderer resource lifecycle edge cases.
The pack contract is defined upstream. [Format 1](https://github.com/koenhendriks/tesla-model-extractor/blob/main/docs/asset-pack-format.md)

## Milestones

1. **Local foundation.** Isolate runtime identifiers and pack storage, keep all Tesla materials outside the checkout
   and allowlist distribution contents. Validate the build, format-1 uploads and side-by-side resource and element
   registration. Exercise both packs through the local harness. Confirm full HA flow compatibility in an isolated
   installation before promoting the build to the Origami dashboard.
2. **Persistent scene and animation lifecycle.** Preserve scene and vehicle instances during ordinary HA updates.
   Keep reversible closure transitions and apply new updates from the current pose. Reuse the vehicle where paint or
   other settings can be changed in place. Handle superseded loads and environment transitions, dispose replaced GPU
   resources and validate disconnect/reconnect. Move inherited plate-node and source-material-name fallbacks into pack
   capabilities.
3. **Camera transitions.** Interpolate camera position, target and field of view between pack presets. Retarget
   from the current frame on rapid switches and let orbit input interrupt the transition. Maintain framing across
   aspect ratios and respect reduced motion. Exercise rapid preset switches, resize and orbit on both vehicle packs.
4. **Cutaway and charging.** Define optional manifest data for roof and interior visibility or animation and keep
   cutaway controls hidden when a pack lacks that data. Preserve closure state through cutaway toggles. Use mapped
   port, cable and charging status to drive independently implemented effects and verify charging, complete, stopped,
   unplugged and unavailable states. Coordinate any new manifest fields with the extractor.
5. **Origami editor and theming.** Discover each model's supported presets, options and controls directly from its
   pack. Extend the editor to configure every state input and any explicitly supported action, preserving existing YAML.
   Keep vehicle and pack options independent of the entity provider. Test mixed Fleet, BLE and MQTT mappings,
   missing entities, the HA theme and responsive layouts. Use native HA theme variables for the dashboard UI.
6. **Climate effects.** Once the cutaway and mappings are stable, add optional independently implemented cabin
   airflow or heating effects from mapped HA climate inputs. Expose only the effects supported by the pack and
   input data. Confirm transitions and reduced-motion behavior alongside charging and closures.

Keep installation and renderer acceptance separate from publishing. The inherited Git history contains upstream
demo media rendered from vehicle packs and older model-specific tables. Start publication from a reviewed clean
source snapshot with a new root commit. Retain the upstream license and notice in the snapshot.
