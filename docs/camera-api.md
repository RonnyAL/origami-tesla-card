# External camera control

Set a unique `instance_id` in the visual editor or in the card YAML. A sibling Lovelace component can dispatch
a browser event to that ID, for example when its climate panel opens:

```js
const detail = { instanceId: "garage-y", preset: "climate" };
window.dispatchEvent(new CustomEvent("origami-tesla-camera", { detail, cancelable: true }));
```

Use `preset: "default"` or `preset: null` to release the local selection when the panel closes. The card returns
to the configured initial camera or follows an explicitly mapped `entities.camera_preset`. Preset names are
case-insensitive. The card reports the destination at the start of a transition, and a second request continues
from the current interpolated view.

Omit `preset` to query the selection. `respond` runs synchronously for a matching card, including after sending
a request. Before a pack loads, the card may return an empty `presets` array and an unset `preset`.

```js
let camera;
window.dispatchEvent(new CustomEvent("origami-tesla-camera", {
  cancelable: true,
  detail: { instanceId: "garage-y", respond: selection => { camera = selection; } },
}));
// camera contains { instanceId, preset, presets } when the card is connected
```

A card also emits the bubbling, composed `origami-tesla-camera-changed` event with that payload when its destination
changes. An external component can subscribe on `window` and unsubscribe when disconnected. Use a different
`instance_id` for each card in a dashboard view. An unknown preset for a loaded pack leaves the current view in place.
Camera changes stay in the current browser and do not call Home Assistant services.

## Optional pack metadata

Camera presets use a pivot rotation in degrees and a camera offset in pivot space, with a vertical field of view.
An optional `camera.target` sets the pivot origin and `camera.fov` overrides the environment FOV. Optional
`camera.framing.fill` sets the maximum silhouette span as a fraction of the viewport, and
`camera.framing.center` sets its screen center in normalized camera coordinates. Positive Y is up.
Older format-1 packs need no edits. Scene-root transforms are read from the existing override file.
