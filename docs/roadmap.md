# Origami Tesla technical roadmap

Origami Tesla renders privately supplied vehicle packs in Home Assistant. The primary visual acceptance vehicles are
Model Y Juniper with UltraRed and Model 3 2021 with MidnightSilver. Recovered app files and any visual captures
stay outside the checkout and distribution packages.

| Area | Current approach |
| --- | --- |
| Home Assistant | Setup, Options and Repairs share the native upload flow. The integration owns its resource and persistent pack directory. |
| Build | Vite builds one self-contained module. The release ZIP includes the integration, bundle and attribution. |
| Scene | The card retains the renderer, camera and vehicle during state updates. GLB and pack metadata supply the scene, materials, lighting and animations. |
| Presentation | The transparent card follows its parent width. Browser-local, targeted camera requests change the perspective independently of vehicle telemetry. |
| Framing | Authored pivot rotation and FOV set the perspective. Projected vehicle and closure bounds determine viewport distance and lens shift. |
| Motion | Vehicle speed and gear drive the wheel assemblies. Closures reverse from the current pose. The frame loop sleeps when idle or outside the visible area. |
| Climate | Pack-supplied atlas frames animate inside the cabin. The climate preset fades each designated obstructing material and restores its original properties on exit. |

## Follow-up work

- Compare the renderer on physical Android companion devices and real driving telemetry.
- Continue calibrating material and lighting differences against private native references. Retain the current pack lighting
  as the fallback for existing installations.
- Add pack-driven windshield effects when extraction can provide the front and rear defrost masks. Those effects have
  separate geometry, timing and telemetry from cabin airflow.
- Move remaining inherited plate, material-name and capability fallbacks into the pack format.
- Keep the upstream license and attribution in the source and release. Publish only the reviewed Origami Tesla history,
  excluding the inherited upstream development history that contains vehicle demo media.
