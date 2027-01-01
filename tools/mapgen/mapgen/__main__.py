"""Command line: python -m mapgen fetch|report --area yangiyol"""

import argparse
from pathlib import Path

from mapgen import fetch, osm, overture, report
from mapgen.area import load_area

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "tools" / "mapgen" / "data" / "raw"


def main() -> None:
    parser = argparse.ArgumentParser(prog="mapgen")
    parser.add_argument("command", choices=["fetch", "report"])
    parser.add_argument("--area", required=True)
    args = parser.parse_args()
    area = load_area(args.area)

    if args.command == "fetch":
        fetch.fetch_all(area, DATA)
        return

    files = fetch.require_all(area, DATA)
    print("Reading OpenStreetMap, about a minute ...", flush=True)
    osm_data = osm.read(files.osm, area.search_bbox)
    extra = overture.read(files.overture)
    text = report.render(area, osm_data, extra, fetch.load_provenance(DATA))
    target = ROOT / "reports" / f"{area.key}.md"
    target.parent.mkdir(exist_ok=True)
    target.write_text(text, encoding="utf-8", newline="\n")
    print(f"Wrote {target}")


if __name__ == "__main__":
    main()
