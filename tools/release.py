#!/usr/bin/env python3
"""Check the source checkout and assemble a source-only integration plus its built module."""

import argparse
import hashlib
import os
import re
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from dev_config import FRONTEND, ROOT

COMPONENT = FRONTEND.parent.relative_to(ROOT)
BUNDLE = COMPONENT / "frontend/origami-tesla-card.js"
BRAND_ICONS = {
    COMPONENT / "brand/icon.png": "d63abdcfde70edf8070f65b17ef16a7b13a7509663e918a033ce755f72babfd2",
    COMPONENT / "brand/icon@2x.png": "228cf7486d827e46fffa37f44727997bbc1d0476fa41948aae54046bb9adac98",
}
RUNTIME_DEPENDENCIES = ("three", "lit", "lit-element", "lit-html", "@lit/reactive-element")
RELEASE_FILES = (
    Path("LICENSE"), Path("NOTICE"),
    *(COMPONENT / name for name in (
        "__init__.py", "config_flow.py", "const.py", "manifest.json", "packs.py",
        "repairs.py", "select.py", "strings.json", "translations/en.json",
    )),
    *BRAND_ICONS,
    BUNDLE,
)
TEXT_SUFFIXES = {".css", ".html", ".js", ".json", ".md", ".py", ".toml", ".ts", ".txt", ".yaml", ".yml"}
TEXT_FILES = {Path("LICENSE"), Path("NOTICE"), Path("docs/icon.svg"), COMPONENT / "frontend/.gitkeep"}
EXCLUDED_DIRS = {"apk", "assets", "ego", "extracted", "godot_root", "packs", "public", "recovered"}
EMBEDDED_ASSET = re.compile(
    rb"data:(?:image|model|audio|video|application/octet-stream)[^,\s]*;base64,[A-Za-z0-9+/=]{32,}"
)


def read_file(path: Path) -> bytes:
    source = ROOT / path
    if source.resolve() != source or not source.is_file():
        raise ValueError("expected a regular file in the checkout")
    return source.read_bytes()


def read_source_file(path: Path) -> bytes:
    if path == BUNDLE or EXCLUDED_DIRS.intersection(part.lower() for part in path.parts[:-1]):
        raise ValueError("runtime assets and generated bundles belong outside version control")
    if path.name.lower().endswith(".overrides.json"):
        raise ValueError("generated asset-pack data")
    if path in BRAND_ICONS:
        payload = read_file(path)
        if hashlib.sha256(payload).hexdigest() != BRAND_ICONS[path]:
            raise ValueError("does not match the approved upstream icon")
        return payload
    if path not in TEXT_FILES and path.suffix not in TEXT_SUFFIXES and path.name != ".gitignore":
        raise ValueError("file type is outside the source allowlist")
    payload = read_file(path)
    if b"\0" in payload:
        raise ValueError("binary payload")
    if payload.startswith(b"version https://git-lfs.github.com/spec/v1"):
        raise ValueError("Git LFS pointer")
    if EMBEDDED_ASSET.search(payload):
        raise ValueError("embedded asset data URI")
    try:
        payload.decode("utf-8")
    except UnicodeDecodeError as err:
        raise ValueError("expected UTF-8 source text") from err
    return payload


def check_checkout() -> None:
    entries = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=ROOT
    )
    errors = []
    for path in sorted({Path(os.fsdecode(name)) for name in entries.split(b"\0") if name}):
        if not (ROOT / path).exists() and not (ROOT / path).is_symlink():
            continue  # tracked file removed from the working tree
        try:
            read_source_file(path)
        except ValueError as err:
            errors.append(f"{path}: {err}")
    if errors:
        raise SystemExit("\n".join(errors))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "package"))
    parser.add_argument("output", type=Path, nargs="?")
    args = parser.parse_args()
    if (args.command == "package") != bool(args.output):
        parser.error("supply an output ZIP path for package")

    check_checkout()
    if args.command == "check":
        print("Source checkout passed the asset audit.")
        return

    files = {}
    for path in RELEASE_FILES:
        if path == BUNDLE:
            continue  # the release build writes to a fresh directory below
        try:
            member = path.relative_to(COMPONENT) if path.is_relative_to(COMPONENT) else path
            files[member.as_posix()] = read_source_file(path)
        except ValueError as err:
            raise SystemExit(f"{path}: {err}") from err
    # Require a fresh destination so a mistyped path cannot overwrite a pack.
    if args.output.exists():
        raise SystemExit(f"Output already exists: {args.output}")
    with tempfile.TemporaryDirectory(prefix="origami-tesla-build-") as build_dir:
        subprocess.run(["npm", "--prefix", "card", "run", "build", "--", "--outDir", build_dir], cwd=ROOT, check=True)
        files[BUNDLE.relative_to(COMPONENT).as_posix()] = (Path(build_dir) / BUNDLE.name).read_bytes()
    notices = []
    for dependency in RUNTIME_DEPENDENCIES:
        license_text = read_file(Path("card/node_modules") / dependency / "LICENSE").decode("utf-8")
        notices.append(f"{dependency}\n\n{license_text.strip()}")
    files["THIRD_PARTY_NOTICES.txt"] = ("\n\n".join(notices) + "\n").encode("utf-8")
    with ZipFile(args.output, "x", compression=ZIP_DEFLATED) as archive:
        for member, payload in files.items():
            archive.writestr(member, payload)
    print(f"Packaged {len(files)} files in {args.output}")


if __name__ == "__main__":
    main()
