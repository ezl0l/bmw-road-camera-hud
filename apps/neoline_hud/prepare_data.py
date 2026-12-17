#!/usr/bin/env python3
"""Build a compact camera database for OAP from a labeled CSV."""
import argparse
import base64
import csv
from datetime import date
import gzip
import json
import lzma
from pathlib import Path
import struct
import sys
import tempfile

APP = Path(__file__).resolve().parent
sys.path.insert(0, str(APP.parents[1] / "kit" / "tools"))
import pack_data

RECORD = struct.Struct("<iiiiHBBBBHB")


def coordinate(text, limit):
    value = float(text)
    if not -limit <= value <= limit:
        raise ValueError(f"invalid coordinate: {text}")
    return round(value * 10000)


def read_csv(source):
    opener = {".xz": lzma.open, ".gz": gzip.open}.get(source.suffix, open)
    rows, labels = [], {}
    with opener(source, "rt", encoding="utf-8-sig", newline="") as file:
        for index, row in enumerate(csv.DictReader(file), start=2):
            try:
                kind = int(row["type_code"])
                label = row["type_name_ru"].strip()
                if label:
                    labels[kind] = label
                has_end = bool(row["end_latitude"] and row["end_longitude"])
                flags = int(row["flags_raw"])
                if not 0 <= flags <= 255:
                    raise ValueError(f"invalid camera flags: {flags}")
                rows.append((
                    coordinate(row["latitude"], 90),
                    coordinate(row["longitude"], 180),
                    coordinate(row["end_latitude"], 90) if has_end else 0,
                    coordinate(row["end_longitude"], 180) if has_end else 0,
                    int(row["heading_deg"]) % 360, kind, int(row["speed_limit_kmh"]),
                    int(row["direction_mode_raw"]), int(row["heading_tolerance_deg"]),
                    max(100, min(2000, int(row["alert_distance_m"]))),
                    flags,
                ))
            except (KeyError, ValueError) as error:
                raise ValueError(f"{source.name}, row {index}: {error}") from error
    if not rows:
        raise ValueError("camera export is empty")
    rows.sort()
    return rows, labels


def write_database(rows, labels, snapshot, destination):
    encoded = base64.b64encode(b"".join(RECORD.pack(*row) for row in rows)).decode("ascii")
    with tempfile.TemporaryDirectory(prefix="road-camera-data-") as directory:
        path = Path(directory)
        (path / "database.json").write_text(json.dumps({
            "version": 2, "date": snapshot.isoformat(), "count": len(rows),
            "labels": labels, "records": encoded,
        }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        # Pack only the data file. Create the finished pack outside the input directory.
        with tempfile.TemporaryDirectory(prefix="road-camera-pack-") as output:
            target = Path(output) / destination.name
            pack_data.pack(directory, str(target))
            temporary = destination.with_suffix(".tmp")
            temporary.write_bytes(target.read_bytes())
            temporary.replace(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("--date", required=True, type=date.fromisoformat, help="date of the camera database (YYYY-MM-DD)")
    args = parser.parse_args()
    rows, labels = read_csv(args.csv)
    write_database(rows, labels, args.date, APP / "camera_data.pack")
    print(f"{len(rows):,} records, {sum(bool(r[2] or r[3]) for r in rows)} sections")


if __name__ == "__main__":
    main()
