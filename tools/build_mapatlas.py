#!/usr/bin/env python3
"""Convert the MapAtlas Camera Index GeoJSON downloads to the app's camera pack."""

import argparse
from collections import Counter
from datetime import date
import json
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[1]
EUROPE = "AD AT BA BE BG BY CH CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MC MD MK MT NL NO PL PT RO RS SE SI SK SM UA".split()
SNAPSHOT = date(2024, 5, 21)
CLASSES = {
    "spot": (240, "Камера"),
    "signal": (241, "Камера на красный свет"),
    "corridor": (242, "Контроль средней скорости"),
    "adaptive": (243, "Переменный лимит"),
}
SCHEDULE_FIELDS = {
    "activeFromHour", "activeToHour", "activeDays", "limitInWindowKph", "limitOutsideWindowKph",
}


def fixed_limit(country, attributes):
    # The US and UK files contain mph-looking values under the limitKph key.
    # Until units are confirmed these cameras can still warn, without a numerical limit.
    if country in {"US", "GB"} or attributes["class"] != "spot" or SCHEDULE_FIELDS.intersection(attributes):
        return 0
    value = attributes.get("limitKph")
    return value if type(value) is int and 10 <= value <= 140 else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("downloads", type=Path, help="directory with catalog.json and the country GeoJSON files")
    parser.add_argument("--app-kit", required=True, type=Path, help="path to the pinned iDrive 7 App Kit checkout")
    args = parser.parse_args()
    sys.path[:0] = [str(ROOT / "apps" / "neoline_hud"), str(args.app_kit.resolve() / "kit" / "tools")]
    from prepare_data import coordinate, write_database

    catalog = json.loads((args.downloads / "catalog.json").read_bytes())
    if (catalog["schemaVersion"], catalog["snapshot"], catalog["licence"]) != (
        "1.0", SNAPSHOT.isoformat(), "CC BY 4.0"
    ):
        raise ValueError("unexpected MapAtlas schema, snapshot or license")
    regions = {item["code"]: item for item in catalog["regions"]}
    if sum(regions[code]["cameras"] for code in EUROPE) != 42762 or regions["US"]["cameras"] != 8067:
        raise ValueError("unexpected MapAtlas coverage")

    rows, refs = [], set()
    inactive = Counter()
    for country in EUROPE + ["US"]:
        data = json.loads((args.downloads / (country + ".geojson")).read_bytes())
        counts = Counter()
        for feature in data["features"]:
            attributes = feature["properties"]
            ref, kind = attributes["ref"], attributes["class"]
            if not isinstance(ref, str) or not ref or ref in refs:
                raise ValueError(f"{country}: missing or duplicate camera reference {ref!r}")
            refs.add(ref)
            counts[kind] += 1
            geometry = feature["geometry"]
            if geometry["type"] != "Point":
                raise ValueError(f"{ref}: expected a point")
            lon, lat = geometry["coordinates"]
            position = coordinate(lat, 90), coordinate(lon, 180)
            if attributes.get("reportedInactive") is True:
                inactive[country] += 1
                continue
            # Lens bearing and approach labels don't establish a verified traffic heading.
            rows.append((*position, 0, 0, 0, CLASSES[kind][0], fixed_limit(country, attributes), 0, 0, 400, 0))
        expected = regions[country]
        if sum(counts.values()) != expected["cameras"] or counts != Counter(
            {kind: count for kind, count in expected["byClass"].items() if count}
        ):
            raise ValueError(f"{country}: camera counts do not match the catalog")

    rows.sort()
    labels = dict(CLASSES.values())
    write_database(rows, labels, SNAPSHOT, ROOT / "data" / "mapatlas_data.pack")
    print(f"{len(rows):,} records, {sum(inactive.values())} inactive points excluded")


if __name__ == "__main__":
    main()
