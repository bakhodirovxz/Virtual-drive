"""python tests/make_demo.py <folder>: a small invented town in the files of a real map.

The browser tests load it, because a real map is too large for the repo and needs downloads.
"""

import json
import shutil
import sys
from pathlib import Path

from test_streets import AREA
from test_tiles import street_town
from test_town import MIDDLE

from mapgen import build, collision, export, graph_file, outlines, tiles


def main(out: Path) -> None:
    files, here, homes, town, things, floor = street_town()
    if out.exists():
        # Only a folder that this program made is replaced.
        if json.loads((out / "manifest.json").read_text(encoding="utf-8"))["area"] != "demo":
            raise SystemExit(f"{out} holds something else")
        shutil.rmtree(out)
    out.mkdir(parents=True)
    export.write(files, out)
    plain = collision.files(town, here.mesh, things, floor) | tiles.placed_props(things, floor)
    plain["roads.bin"] = graph_file.to_bytes(here.graph)
    plain["outlines.bin"] = outlines.to_bytes(homes, floor)
    for name, data in plain.items():
        (out / name).parent.mkdir(exist_ok=True)
        (out / name).write_bytes(data)
    manifest = build.describe_files(AREA, floor, out)
    manifest |= {"area": "demo", "start": [MIDDLE.x - 150, MIDDLE.y, 90]}
    (out / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
