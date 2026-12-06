# Studio rendering

Origami Tesla uses the enhanced studio profile by default. Set `rendering_profile: legacy` in the
card YAML to use the original pack lighting. Both profiles use the same pack, camera controls and
telemetry. Existing packs work with either profile.

## Calibrate locally

Install the desired private packs using the development commands in the README. Start the dev server
from the checkout and open one of these URLs on that host.

- `http://127.0.0.1:5174/dev/index.html?calibrate&model=bayberry&paint=UltraRed`
- `http://127.0.0.1:5174/dev/index.html?calibrate&model=model3_high&paint=MidnightSilver`

The left viewport runs legacy. Drag or zoom it to inspect the same pose in both viewports. Camera
preset buttons, viewport dimensions and simulated entity states apply to both cards. Edit the
calibration values on the right, or click Environment and Tone mapping to cycle choices. The ambient
and key controls adjust the diffuse fill and direct key independently of the environment. The paint
metallic and roughness values adjust the artist's table values relative to a reference of 0.70 and
0.05, respectively. Clearcoat and its roughness are independent. Contact shadow adjusts the pack's
ground plane when present. Resolution is a multiplier on the device pixel ratio capped at two
before scaling. Anisotropy is capped at the WebGL device limit.

**Show settings JSON** exports the current values for reproducing a comparison. These are development
controls. The Lovelace option selects the profile and uses its checked-in defaults.

## Rendering differences

- The extracted scene supplies geometry, material parameters and a 512 × 256 8-bit RGB studio
  panorama for both test vehicles. Legacy shades using the panorama's encoded values and renders
  directly to the buffer. Three.js filters reflections with PMREM and adds a spherical harmonics
  probe on top of environment irradiance. The legacy probe and reflection filter use different
  rotation paths. The recovered GLES2 scene is a visual reference, since its filtering, BRDF and
  lighting gains differ.
- The enhanced preset shades in linear light and encodes its result to sRGB with AgX highlight
  roll-off. The pack panorama remains a calibration option with sRGB decode and its authored
  rotation. The procedural studio replaces that LDR input with half-float radiance from broad
  panels and a soft floor bounce. A hemisphere fill and one directional key provide diffuse shape.
- Paint-table colors are dark styling inputs. The enhanced profile scales decoded paint radiance by
  a bounded chromaticity-preserving factor, then uses the imported metallicness, roughness and AO
  with a separately controlled clearcoat. The color conversion keeps hue ratios before lighting and
  display mapping. Bright reflected light can still desaturate paint. Glass keeps its pack opacity
  and cutaway rules. Wheel, trim and interior materials retain their imported scalar values and
  textures.
- Albedo and emission are color textures. AO, roughness, metalness, normal maps and effect masks are
  data. The existing repack step preserves the specified data channel and UV set. Airflow keeps its
  display palette. Additive light projections, defrost and comfort indicators retain their unlit
  or additive treatment. Unsupported proprietary shaders still use the existing material fallback.
- The audited Bayberry and Model 3 body GLBs have normals and tangents on all 140 and 193 primitives,
  respectively. The renderer preserves them. Subdivision, normal recomputation and post-processing
  add no value to this comparison. The enhanced profile retains WebGL MSAA and caps default
  anisotropy at four. The pack AO and its contact plane provide grounding.

## Resource and review notes

The studio radiance pixels are generated once per page outside the render loop. Each WebGL context
convolves its own PMREM and retains one result for its selected environment. A camera or telemetry
update reuses it. Switching profiles or disconnecting releases the old target. The studio uses
the existing frame scheduler and introduces no post-processing passes, shadow maps or idle animation.
Exact GPU memory usage and Android frame rates need testing on a physical device.

Keep comparison screenshots, native references, settings paired with private assets, and recordings
outside the checkout.

### Local comparison

Chromium with SwiftShader captured matching legacy and enhanced poses at 756 × 378, with the original
geometry and the same wheel, paint and entity configuration in each pair. The luma statistic uses
display RGB over pixels with opacity above 0.94. Near-black pixels have luma below 0.05.

| Parked model | Mean luma, legacy → enhanced | Near-black pixels, legacy → enhanced | Draw calls | Allocated textures |
| --- | --- | --- | ---: | ---: |
| Model Y Juniper, Ultra Red | 0.081 → 0.226 | 17.1% → 5.6% | 120 | 27 |
| Model 3 (2021), Midnight Silver | 0.125 → 0.278 | 14.4% → 7.5% | 129 | 35 |

I compared the parked, front, rear, side and close views plus open closures, exterior lights, charging
and climate effects. The linear pack panorama made the front bumper disproportionately bright.
The ACES variant with a sharper, stronger coat put harder white reflections on the hood. The selected
AgX variant with softer panels gave a more continuous hood-to-fender highlight. A second pass added
low-angle fill, improving lower body separation and the amount of visible detail near the wheels.
The recovered Godot captures show a saturated red side highlight and more prominent Model 3 spokes.
Those are useful references for future calibration. The wheel finish and capture framing differ.

The short SwiftShader animation runs were roughly 3–5 FPS with variable startup around 2–9 seconds for
single-card captures. These measurements describe this software-rendered test host. The sample is
too small to establish a performance ranking, and the texture counts do not measure GPU bytes.
Both profiles released their animation loop after the simulated movement and effects stopped.

## Wheel and lens verification

The development harness lists the requested wheel, resolved key, internal asset, and the first
assembly’s material slots. **Show orbit pivot** marks the body center used during manual inspection.
Use the `wheels` query parameter to compare wheel variants at the same camera pose.

For the 2017–2023 Model 3 pack, `Pinwheel` selects the original 18-inch Aero cover, and
`PinwheelRefresh` selects the refreshed cover. Use `PinwheelNoCap` for the exposed alloy with a cap kit.
The pack has separate geometry for these configurations. Choose the variant based on the covers or
cap kit fitted to the vehicle.

In the 0.6.0 OBJ path, a mesh with two draw groups received the tyre material for both groups.
The corrected loader binds each group to its authored material slot. The enhanced profile also
adjusts the diffuse response of painted wheel faces and the color of the textured passive lenses.
The lens material remains non-emissive. Telemetry still controls the separate illuminated meshes
and ground projections. Dark, low-chroma paint has lower base radiance under the same studio lights.

In matching 756 × 378 Chromium captures, the Model 3 front wheel crop rose from 9.6 to 21.6 on
a 0–255 RGB mean, and the rear lens region went from zero to 170 red-dominant pixels with the
lights off. These are comparison measurements from the local pack and pose, not reference colors.
