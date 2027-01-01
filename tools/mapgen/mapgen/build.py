"""Runs every step and writes the results with their hashes."""

import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np

from mapgen import (
    buildings,
    check,
    graph,
    graph_file,
    markings,
    mesh,
    profile,
    streets,
    terrain,
)
from mapgen.area import Area
from mapgen.fetch import Files
from mapgen.osm import OsmData
from mapgen.overture import Building as Outline


def run(area: Area, files: Files, osm: OsmData, extra: list[Outline], out: Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    print("Buildings ...", flush=True)
    houses = buildings.build(area, osm.buildings, extra)
    buildings.save(houses, out / "buildings.parquet")
    print("Terrain ...", flush=True)
    bare = terrain.build(area, files.elevation, osm.roads)
    print("Road graph and heights ...", flush=True)
    roads = graph.build(area, osm, bare)
    graph.fit_between_buildings(roads, [b.polygon for b in houses])
    shaped = profile.shape(area, roads, osm, bare)
    (out / "roads.bin").write_bytes(graph_file.to_bytes(roads))
    print("Road surfaces ...", flush=True)
    surfaces, plan = streets.build(roads, shaped)
    markings.build(surfaces, roads, shaped)
    triangles = mesh.save(surfaces, out / "road_mesh.npz")
    ground = profile.lower_under_roads(roads, shaped, surfaces)
    np.save(out / "terrain.npy", ground.heights)
    print("Checks ...", flush=True)
    measured = check.run(area, osm, roads, shaped, surfaces, ground)

    names = ("buildings.parquet", "terrain.npy", "roads.bin", "road_mesh.npz")
    manifest = {
        "area": area.key,
        "origin_epsg32642": area.origin,
        "base_height": ground.base,
        "terrain": {"west": ground.west, "south": ground.south, "step": terrain.STEP},
        "files": {
            name: {
                "bytes": (out / name).stat().st_size,
                "sha256": hashlib.sha256((out / name).read_bytes()).hexdigest(),
            }
            for name in names
        },
    }
    text = json.dumps(manifest, indent=2, sort_keys=True) + "\n"
    (out / "manifest.json").write_text(text, encoding="utf-8", newline="\n")
    describe(houses, ground, roads, manifest)
    print("Road triangles: " + ", ".join(f"{k} {n}" for k, n in triangles.items()))
    in_the_way = check.buildings_on_road([b.polygon for b in houses], plan.asphalt)
    print(f"Buildings that stand on a road: {in_the_way}")
    print("Measured: " + ", ".join(f"{k} {v:.2f}" for k, v in measured.items()))
    if bad := check.problems(measured):
        raise SystemExit("The road mesh is wrong: " + "; ".join(bad))
    return manifest


def describe(houses: list, ground: terrain.Terrain, roads: graph.Graph, manifest: dict) -> None:
    print(f"\nBuildings: {len(houses)}")
    for title, key in (("height from", "height_rule"), ("kind", "kind"), ("source", "source")):
        counts = Counter(getattr(b, key) for b in houses).most_common()
        print(f"  {title}: " + ", ".join(f"{k} {n}" for k, n in counts))
    print(f"Terrain: {ground.heights.shape}, {ground.base:.0f} m + 0..{ground.heights.max():.1f} m")
    slopes = road_grades(roads)
    print(
        f"Road grades: median {np.median(slopes):.1%}, "
        f"p99 {np.quantile(slopes, 0.99):.1%}, max {slopes.max():.1%}"
    )
    loose = sum(bool(f & graph.NodeFlag.LOOSE) for f in roads.node_flags)
    print(
        f"Road graph: {len(roads.node_flags)} nodes ({loose} loose), {len(roads.edges)} edges, "
        f"{len(roads.turns)} turn rules, {roads.skipped_turns} rules skipped"
    )
    for name, entry in manifest["files"].items():
        print(f"{name}: {entry['bytes'] / 1e6:.2f} MB, {entry['sha256'][:16]}")


def road_grades(roads: graph.Graph) -> np.ndarray:
    """Steepness between neighbouring points at least 10 m apart."""
    grades = []
    for edge in roads.edges:
        steps = np.diff(edge.points, axis=0)
        run = np.linalg.norm(steps[:, :2], axis=1)
        grades.append(np.abs(steps[run > 10, 2]) / run[run > 10])
    return np.concatenate(grades)
