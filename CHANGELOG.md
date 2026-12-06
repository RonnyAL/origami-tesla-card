# Changelog

## 0.7.0

- Preserve separate rim and tyre surface materials on multi-material OBJ wheels.
- Refine wheel, passive lamp lens, and dark neutral paint response in the enhanced profile.
- Orbit around the vehicle body and add an optional state-following camera preset.
- Report the requested wheel, resolved asset, and orbit pivot in the development harness.

## 0.6.0

- Use linear-light studio rendering by default, with soft HDR reflections, AgX tone mapping, and a separate automotive clearcoat.
- Keep the legacy pack-lighting pipeline available through `rendering_profile: legacy`.
- Add a synchronized development calibration view with live settings and JSON export.
- Preserve pack compatibility, transparent backgrounds, and on-demand rendering.

## 0.5.1

- Resolve the original GLB node names in asset packs so mesh bindings containing spaces render correctly. This restores the Model Y Juniper reverse lamp.

## 0.5.0

- Fill portrait climate panels using projected body sections and keep camera transitions running during parent resizing.
- Add drag, pinch and wheel inspection with a configurable return timer and browser-local camera request priority.
- Render plug connection independently from charging power, recognize additional cable states and prefer the matching EU geometry.
- Discover same-vehicle Fleet Telemetry signals and show available high beams, indicators, hazards, reverse and optional inferred brake lamps.
- Show independent windshield defrost, seat heat, supported ventilation and steering heat. Optional private pack additions provide the original windshield masks.
- Preserve format-1 packs and existing camera and Home Assistant integration configuration.

## 0.4.0

- Use authored camera orientation, apply imported vehicle-root transforms, and fit the view to the vehicle and viewport.
- Give each card a local camera selection and a targeted frontend API. Keep the HA selector as an explicit development mapping.
- Use a compact transparent viewport with editor sizing. Remove orbiting and vehicle controls from the card.
- Prefer matching live telemetry for wheel motion, fix Park handling, and limit visual aliasing at high angular speeds.
- Match camera and cutaway easing, and support softer climate colors and higher cadence airflow atlases in private packs.
- Maintain compatibility with installed format-1 packs, entity mappings and Home Assistant’s pack upload and storage.
