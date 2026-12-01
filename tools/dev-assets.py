#!/usr/bin/env python3
"""Install asset pack zip(s) into the dev harness / smoke server data dir, exactly like the integration does.

  python3 tools/dev-assets.py tesla-view-pack-bayberry.zip [more.zip …]     (or: npm run dev:assets -- pack.zip)

Uses the integration's pack store and writes to ORIGAMI_TESLA_DEV_DIR outside the checkout.
"""
import importlib.util
import sys

from dev_config import FRONTEND, dev_config_dir

spec = importlib.util.spec_from_file_location("origami_tesla_packs", FRONTEND.parent / "packs.py")
packs = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = packs  # dataclasses need the module registered
spec.loader.exec_module(packs)

if len(sys.argv) < 2:
    sys.exit(__doc__)
config_dir = dev_config_dir()
packs.ensure_dirs(config_dir)
for arg in sys.argv[1:]:
    try:
        info = packs.install_pack(config_dir, arg)
    except packs.PackError as err:
        sys.exit(f"{arg}: rejected ({err.code}) {err.detail}")
    print(f"installed {info.id}: models {', '.join(info.models)}, {len(info.wheels)} wheels, {info.size_bytes / 1e6:.1f} MB")
index = packs.write_index(config_dir, "dev")
print(f"index: {len(index['models'])} model(s) → {packs.index_path(config_dir)}  (rev {index['rev']})")
