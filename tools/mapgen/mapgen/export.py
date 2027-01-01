"""Turns the finished town into the files that the game loads."""

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np

from mapgen import details, facades, ground, houses, props, rails, shapes, streets, tiles
from mapgen.area import QUARTER, TILE, Area
from mapgen.buildings import Building
from mapgen.graph import Graph
from mapgen.houses import Textured, Walls
from mapgen.mesh import Mesh, merged
from mapgen.osm import OsmData
from mapgen.profile import Shaped
from mapgen.props import Props
from mapgen.streets import Plan
from mapgen.terrain import Terrain

PACK = Path(__file__).resolve().parents[1] / "pack"
LIGHT, FAR = 2, 10  # every how many grid points the coarse ground has a corner


def models(
    area: Area,
    osm: OsmData,
    graph: Graph,
    shaped: Shaped,
    plan: Plan,
    surfaces: Mesh,
    standing: list[Building],
    town: Textured,
    walls: Walls,
    extra: Textured,
    things: Props,
    floor: Terrain,
    tracks: rails.Tracks,
    gardens: list = (),
) -> tiles.Files:
    """Every model file, as parts that the packer compresses."""
    fine = houses.joined(extra, details.build(standing, walls))
    props.wires(fine, things)
    rails.wires(fine, tracks)
    cover = ground.cover(area, osm, standing, floor, gardens)
    lake = tiles.water(ground.water(area, osm, shaped))
    owners = town.joined()["owners"] if town.corners else None
    light = [(tiles.town(town), owners), (lake, None)]
    full = [*light, (tiles.roads(merged(surfaces, tracks.mesh)), None)]
    if fine.corners:
        full.append((tiles.town(fine), fine.joined()["owners"]))
    points = tiles.land(floor.heights, cover, floor, 1)
    files = tiles.quarters("full", full, points, 1, floor)

    bridges = streets.bridges(graph, shaped)
    marks = Mesh()
    marks.add(surfaces.of("marking"), "marking")
    bed = Mesh()
    bed.add(tracks.mesh.of("ballast"), "ballast")
    light += [
        (tiles.roads(streets.light(plan, shaped, QUARTER, 0.35), bridges, bed), None),
        (tiles.roads(marks, lift_marks=0.06), None),
    ]
    points = tiles.land(ground.lighter(floor, plan, LIGHT), cover, floor, LIGHT)
    files |= tiles.quarters("light", light, points, LIGHT, floor)

    only_roads = Plan(plan.asphalt, *(type(plan.asphalt)(),) * 2)
    rough = tiles.rough_houses(standing, walls, town)
    distant = [
        (tiles.town(rough), rough.joined()["owners"] if rough.corners else None),
        (tiles.roads(streets.light(only_roads, shaped, TILE, 1.5, 0.2), bridges, every=TILE), None),
        (lake, None),
    ]
    points = tiles.land(ground.lighter(floor, plan, FAR), cover, floor, FAR)
    files |= tiles.far(distant, tiles.far_trees(things), points, FAR, floor)
    return files | tiles.models()


def write(files: tiles.Files, out: Path) -> None:
    """Hands the models and textures to the packer, which compresses them into `out`."""
    raw = out.with_name(out.name + "-raw")
    raw.mkdir(parents=True, exist_ok=True)
    index, offset = {"models": {}, "textures": {}}, 0
    with (raw / "data.bin").open("wb") as data:

        def put(array: np.ndarray) -> tuple[int, int]:
            nonlocal offset
            size = data.write(array.tobytes())
            offset += size
            return offset - size, size

        for name, parts in files.items():
            index["models"][name] = [
                {
                    "name": part.name,
                    "material": part.material,
                    "origin": part.origin,
                    "corners": put(part.corners),
                    "triangles": put(part.triangles.astype("<u4")),
                }
                for part in parts
            ]
        for name, pictures in (("town.ktx2", facades.sheets()), ("props.ktx2", shapes.sheets())):
            index["textures"][name] = {
                "bytes": put(pictures),
                "size": pictures.shape[1],
                "layers": len(pictures),
            }
    (raw / "index.json").write_text(json.dumps(index), encoding="utf-8")
    node = shutil.which("node")
    if node is None:
        raise SystemExit("The packer needs Node.js: https://nodejs.org")
    if not (PACK / "node_modules").is_dir():
        raise SystemExit("Run `pnpm install` once in the repo, for the packer in tools/mapgen/pack")
    # One program cannot use more than one processor here, so the work is shared out.
    command = [node, str(PACK / "pack.mjs"), str(raw), str(out)]
    running = [subprocess.Popen([*command, what]) for what in ("textures", "0", "1", "2")]
    if any([process.wait() for process in running]):
        raise SystemExit("The packer failed")
    shutil.rmtree(raw)
