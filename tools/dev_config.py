"""Paths used by the standalone development harness and smoke server."""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOMAIN = "origami_tesla"
FRONTEND = ROOT / "custom_components" / DOMAIN / "frontend"


def dev_config_dir() -> Path:
    configured = os.environ.get("ORIGAMI_TESLA_DEV_DIR") or ROOT.parent / ".origami-tesla-dev"
    config_dir = Path(configured).resolve()
    for path in (config_dir, config_dir / DOMAIN, config_dir / DOMAIN / "packs"):
        if path.resolve().is_relative_to(ROOT):
            raise SystemExit("ORIGAMI_TESLA_DEV_DIR and its pack store must stay outside the source checkout")
    return config_dir
