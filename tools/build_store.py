#!/usr/bin/env python3
"""Build an MGU Store package that gets its BMW SDK during installation."""

import argparse
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
from urllib.parse import quote


ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "apps" / "neoline_hud"
APP_KIT = "https://github.com/cauliflowermossgrape/idrive7-apps.git"
APP_KIT_REVISION = "3ec77496db8683bb3d24ad3ac6facb05022625c4"
RELEASES = "https://github.com/ezl0l/bmw-road-camera-hud/releases/download"
RENDERER = {
    "id": "cluster-render",
    "kind": "tool",
    "title": "Cluster renderer",
    "version": "0.9.8",
    "requires": {"mgu-deploy": "0.4.0"},
    "uninstallable": True,
    "mguHmi": ["ID7", "ID8"],
    "artifact": {
        "name": "cluster-render@0.9.8.tgz",
        "size": 1167375,
        "sha256": "f14773a87028919664db52dc616f61483b959bb4dbb653ba7298573b64b6c01f",
        "url": "https://github.com/robertnisipeanu/idrive-apps/releases/download/"
               "cluster-render%400.9.8/cluster-render%400.9.8.tgz",
    },
}


def run(*args, cwd):
    subprocess.run(args, cwd=cwd, check=True)


def write_json(file, value):
    file.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def stage_app_kit(work, app_kit, camera_pack):
    run("git", "init", "--quiet", cwd=work)
    run("git", "fetch", "--quiet", "--depth=1", app_kit, APP_KIT_REVISION, cwd=work)
    run("git", "checkout", "--quiet", "--detach", APP_KIT_REVISION, cwd=work)
    run("git", "apply", ROOT / "tools" / "app-kit-store.patch", cwd=work)
    app = work / "apps" / APP.name
    app.mkdir()
    for file in sorted(APP.iterdir()):
        if file.suffix == ".js" or file.name == "app.json":
            shutil.copyfile(file, app / file.name)
    shutil.copyfile(camera_pack, app / "camera_data.pack")
    run(
        "node", "-e",
        "const { CameraDatabase } = require('./apps/neoline_hud/cameras');"
        "const data = require('./kit/runtime/pack').open('./apps/neoline_hud/camera_data');"
        "if (!data.packed) throw Error('Invalid camera data pack');"
        "new CameraDatabase(data.json('database.json'));",
        cwd=work,
    )
    run(
        sys.executable, "-c",
        "import sys; sys.path.insert(0, 'kit/tools'); import build; build.UNIT_CATALOG = ''; "
        "build.build('neoline_hud', 'ru', store_package=True)",
        cwd=work,
    )
    package = work / "dist" / APP.name / "source"
    shutil.copyfile(work / "LICENSE", package / "LICENSE-App-Kit")
    return package


def write_package(package, target):
    # OAP's flat archive has package.json at the root. A stable header makes
    # the catalog digest reproducible from the same package files.
    with target.open("wb") as file, gzip.GzipFile(filename="", fileobj=file, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            for entry in sorted(package.rglob("*")):
                if entry.is_dir():
                    continue
                member = tarfile.TarInfo(entry.relative_to(package).as_posix())
                member.size = entry.stat().st_size
                member.mode = 0o644
                with entry.open("rb") as source:
                    tar.addfile(member, source)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public-release", action="store_true", help="use GitHub Releases URLs in the catalog")
    parser.add_argument("--camera-pack", type=Path, default=ROOT / "data" / "camera_data.pack",
                        help="replace the bundled camera database with a local camera_data.pack")
    parser.add_argument("--app-kit", type=Path, help="use a local Git checkout of the pinned App Kit")
    args = parser.parse_args()
    spec = json.loads((APP / "app.json").read_text(encoding="utf-8"))
    version = spec["version"]
    name = f"{spec['id']}@{version}.tgz"
    out = ROOT / "dist" / ("store" if args.public_release else "mgu-repo/bmw-road-camera-hud")
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="bmw-road-camera-store-") as work:
        package = stage_app_kit(
            Path(work),
            str(args.app_kit.resolve()) if args.app_kit else APP_KIT,
            args.camera_pack.resolve(),
        )
        metadata = package / "package.json"
        data = json.loads(metadata.read_text(encoding="utf-8"))
        data["mguHmi"] = spec["mguHmi"]
        write_json(metadata, data)
        write_package(package, out / name)

    url = f"{RELEASES}/v{version}/{quote(name)}" if args.public_release else name
    blob = (out / name).read_bytes()
    entry = {
        "id": spec["id"],
        "kind": "app",
        "version": version,
        "title": spec["title"],
        "description": spec["description"],
        "requires": {"mgu-deploy": "0.7.11", "cluster-render": "0.4.0"},
        "mguHmi": spec["mguHmi"],
        "uninstallable": True,
        "artifact": {"name": name, "size": len(blob), "sha256": hashlib.sha256(blob).hexdigest(), "url": url},
    }
    components = [entry, RENDERER] if args.public_release else [entry]
    write_json(out / "catalog.json", {"schema": 2, "components": components})
    print(out)


if __name__ == "__main__":
    main()
