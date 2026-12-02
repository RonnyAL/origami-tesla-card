# Changelog

## 0.4.0

- Use authored camera orientation, apply imported vehicle-root transforms, and fit the view to the vehicle and viewport.
- Give each card a local camera selection and a targeted frontend API. Keep the HA selector as an explicit development mapping.
- Use a compact transparent viewport with editor sizing. Remove orbiting and vehicle controls from the card.
- Prefer matching live telemetry for wheel motion, fix Park handling, and limit visual aliasing at high angular speeds.
- Match camera and cutaway easing, and support softer climate colors and higher cadence airflow atlases in private packs.
- Maintain compatibility with installed format-1 packs, entity mappings and Home Assistant’s pack upload and storage.
