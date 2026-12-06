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

## Optional state-following camera

Set `camera: auto` or choose **Follow vehicle state** in the card editor. The card uses the pack’s
charging preset when the cable is connected, the drive or reverse preset while moving, and the parked
preset otherwise. If the pack lacks a matching preset, the card uses its fallback. A targeted browser
request or mapped camera entity still has priority. A fixed preset such as `parked` stays selected
when the car is plugged in.

## Temporary inspection

Inspection is enabled by default. The orbit centers on the vehicle body and excludes the cable and moving closures. Drag with the mouse or start a one-finger drag sideways to orbit.
A vertical touch swipe can scroll the dashboard. Pinch to zoom, or click the vehicle once to focus it and then use
the mouse wheel during inspection. Ctrl-wheel and trackpad pinch can zoom without first clicking. Escape restores the preset and
returns the wheel to dashboard scrolling.

Set `interactive: false` to let the dashboard receive gestures over the vehicle. The visual editor exposes this
as **Allow camera inspection**. **Restore camera after inactivity** (`inspection_timeout`) accepts 0.25–60 seconds
and defaults to 3. The countdown begins after the last pointer lifts or the last wheel event.
An external preset request takes effect immediately, including when requesting the already selected preset.
A selection query during inspection still reports the preset that the camera will return to.

For an expanding climate panel, let the parent set `--origami-tesla-height` to its current height, for example
`min(78dvh, 48rem)`, and animate this length in the surrounding component.
The card observes its own viewport and updates the projection throughout the panel transition.
In portrait, climate aims for about 88% vehicle width whenever the viewport can accommodate the full vehicle length.
