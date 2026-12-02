# AGENTS.md – Origami Tesla

Origami Tesla is an independent Home Assistant integration and Lovelace card for the Origami dashboard. It is based on
Koen Hendriks's MIT-licensed Tesla View. Preserve the original copyright, license and attribution in
[LICENSE](LICENSE) and [NOTICE](NOTICE). See [README.md](README.md) for installation and [the roadmap](docs/roadmap.md)
for the current scope and planned renderer work.

## Source and asset boundaries

- Keep Tesla APKs, recovered projects and source, shaders, textures, models, animations, paint and node tables, and
  generated packs outside this checkout. Keep pack-based screenshots and recordings outside the checkout too.
  Never commit, upload, publish or package these materials. Do not put them into fixtures, data URIs or source links.
- Local references live under `../recovered/` and `../packs/`. The sibling `../tesla-view/` is the upstream comparison
  checkout when available. Treat these as private read-only inputs. Implement behavior independently from documented
  pack fields and observed behavior. Never copy recovered code or shader expressions.
- Model-specific data comes from the runtime manifest. Vehicle codenames belong in documentation examples only.
  Use the extractor's [format-1 specification](https://github.com/koenhendriks/tesla-model-extractor/blob/main/docs/asset-pack-format.md).
  Add optional capabilities with documented fallbacks for existing packs. Coordinate additions to the pack format with
  the extractor. A breaking change requires a new format and a matching `PACK_FORMAT` in the consumer.
- Run `python3 tools/release.py check` before committing. It checks tracked and visible unignored checkout files for
  disallowed paths, formats, binaries and symlinks. Review new source for provenance, including embedded material that
  a file audit cannot recognize. Build distribution ZIPs with `tools/release.py package`, which uses an explicit
  file list, builds a fresh bundle and includes the MIT license and notice. Update that list deliberately when adding
  runtime files. Production Vite builds accept TypeScript under `card/src/` and JavaScript dependencies under
  `card/node_modules/`. Load pack assets at runtime through the manifest.
- Implementation tasks conclude with a published release by default unless the user requests local-only work. Commit and
  push to the Origami Tesla GitHub `origin`, then publish a versioned HACS-compatible ZIP through the existing tag workflow.
  Keep the upstream repository and existing Home Assistant installation untouched. Use isolated HA for installation tests.
- Before publication, audit the complete history being pushed, staged and tracked contents, untracked files, build and release
  workflows, docs, fixtures, and generated bundle and ZIP. Check for proprietary payloads, credentials, private entity IDs
  and infrastructure details. Keep old development histories with upstream demo media out of GitHub. Start a release
  candidate at the public Origami Tesla `origin/main` and transfer reviewed source changes if the current checkout has
  unrelated history. After publishing, verify the public commit, tag, release asset and HACS metadata.

## Boundaries to preserve

- The integration and config entry domain is `origami_tesla`. The bundle serves from `/origami_tesla/`, the packs from
  `/origami_tesla_assets/`, and the persistent data from `<config>/origami_tesla/`. The Lovelace type is
  `custom:origami-tesla-card`. Origami only manages its own resource, config entry, Repairs issues and packs.
- Preserve optional setup upload, options-flow upload/removal, Repairs upload and pack persistence. Keep the pure-Python
  pack store reusable by the dev harness. Create the data directory before registering the static route. Keep support
  for Home Assistant 2024.7+ and dict- and object-style Lovelace data. Production uses one self-contained ES module.
- Keep the renderer, camera and scene alive across entity changes. Preserve smooth reversal of closures and use the
  current visual pose when interrupting transitions. Preserve the current gamma-space pack look during renderer
  refactors. Use Home Assistant theme tokens for feedback, and keep scene lighting pack-driven.
- User mappings override Tesla Fleet discovery for every channel. Preserve YAML `states:` overrides.
  Inspection may move the browser-local camera. Vehicle controls stay outside the renderer. Keep frontend camera control independent of telemetry and any explicitly mapped development entity.

## Where changes belong

| Area | Files |
| --- | --- |
| Static routes, resource URL and Repairs issue | `custom_components/origami_tesla/__init__.py`, `const.py` |
| Pack validation, installation, removal and index | `custom_components/origami_tesla/packs.py` |
| HA upload forms | `config_flow.py`, `repairs.py`, `strings.json`, `translations/en.json` in the integration |
| Pack index, manifest and capability lookup | `card/src/pack.ts`, `card/src/scene/assets.ts` |
| Scene, camera and entity state | `card/src/origami-tesla-card.ts`, `card/src/scene/` |
| Home Assistant mappings and visual editor | `card/src/types.ts`, `card/src/ha/channels.ts`, `card/src/editor.ts` |
| Build, packaging and local tooling | `card/vite.config.ts`, `tools/`, `card/dev/`, `dev-hass/`, `.github/workflows/` |

For a new state channel, update the type, discovery, reader, card state application, editor picker, mock and HA
dummy entities, and configuration documentation. Additive pack capabilities should remain optional in TypeScript.
For additional vehicles, prefer manifest support over model-specific rendering code.

## Build and verify

Run `npm --prefix card run typecheck`, `npm --prefix card run build`, `python3 -m compileall -q custom_components tools dev-hass/setup.py`
and `python3 tools/release.py check`. Run `npm --prefix card test` for renderer regressions. Exercise the mock harness and built
smoke page in a browser with both target packs from outside the checkout. Use only an isolated Home Assistant instance
for end-to-end upload, Repairs and editor checks.

The bundle URL is `/origami_tesla/origami-tesla-card.js?v=<VERSION>&assets=/origami_tesla_assets/&p=<index rev>`.
Changes to a deployed bundle need a version bump across `const.py`, `manifest.json`, `card/package.json` and
`card/package-lock.json` so the browser loads the correct bundle. Vite emits one module and skips public assets.
Update the changelog and release notes with compatibility and required pack changes. Keep the variable-based `import.meta.url` fallback in `assets.ts` so Vite does not treat the fallback as an asset import.
