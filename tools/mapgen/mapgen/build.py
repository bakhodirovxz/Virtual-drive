"""Runs every step and writes the results with their hashes."""

import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np
import shapely

from mapgen import (
    buildings,
    check,
    facades,
    graph,
    graph_file,
    houses,
    markings,
    mesh,
    profile,
    props,
    shapes,
    streets,
    terrain,
)
from mapgen.area import TILE, Area
from mapgen.fetch import Files
from mapgen.osm import OsmData
from mapgen.overture import Building as Outline


def run(area: Area, files: Files, osm: OsmData, extra: list[Outline], out: Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    print("Buildings ...", flush=True)
    found = buildings.refine(area, buildings.build(area, osm.buildings, extra), osm)
    print("Terrain ...", flush=True)
    bare = terrain.build(area, files.elevation, osm.roads)
    print("Road graph and heights ...", flush=True)
    roads = graph.build(area, osm, bare)
    graph.fit_between_buildings(roads, [b.polygon for b in found])
    shaped = profile.shape(area, roads, osm, bare)
    (out / "roads.bin").write_bytes(graph_file.to_bytes(roads))
    print("Road surfaces ...", flush=True)
    surfaces, plan = streets.build(roads, shaped)
    stops = markings.build(surfaces, roads, shaped)
    triangles = mesh.save(surfaces, out / "road_mesh.npz")
    ground = profile.lower_under_roads(roads, shaped, surfaces)
    np.save(out / "terrain.npy", ground.heights)

    print("Houses, yard walls, trees and street furniture ...", flush=True)
    standing, dropped = buildings.clear_roads(found, plan.asphalt)
    buildings.save(standing, out / "buildings.parquet")
    town = houses.build(standing, roads, shaped, ground)
    closed = _no_walls_here(area, osm, roads, shaped)
    walls = houses.yard_walls(town, standing, roads, shaped, plan, ground, closed)
    town_triangles = houses.save(town, out / "town_mesh.npz")
    facades.save(out / "facades.png")
    things = props.place(area, osm, roads, shaped, plan, standing, walls, stops, ground)
    props.save(things, out / "props.npz")

    print("Checks ...", flush=True)
    measured = check.run(area, osm, roads, shaped, surfaces, ground)

    names = ("buildings.parquet", "terrain.npy", "roads.bin", "road_mesh.npz")
    names += ("town_mesh.npz", "facades.png", "props.npz")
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
    describe(standing, ground, roads, manifest)
    print("Road triangles: " + ", ".join(f"{k} {n}" for k, n in triangles.items()))
    metres = sum(w.length for w in walls) / 1000
    print(f"Town triangles: {town_triangles}, with {metres:.0f} km of yard walls")
    print(f"Buildings dropped because they stood on a road: {dropped}")
    counts = Counter(shapes.KINDS[k] for k in things.kinds).most_common()
    print("Props: " + ", ".join(f"{k} {n}" for k, n in counts))
    tile, most = densest_tile(surfaces, town, things)
    print(f"Most triangles in one 500 m tile, without LOD: {most} at {tile}")
    print("Measured: " + ", ".join(f"{k} {v:.2f}" for k, v in measured.items()))
    bad = check.problems(measured)
    bad += check.town_problems([b.polygon for b in standing], walls, things, plan.asphalt)
    if bad:
        raise SystemExit("The map is wrong: " + "; ".join(bad))
    return manifest


def _no_walls_here(area: Area, osm: OsmData, roads, shaped) -> list[shapely.Geometry]:
    """Railways, water, footpaths and bridges, each with some room around it."""
    places = []
    for way in osm.lines:
        if way.tags.get("railway") == "rail" or "waterway" in way.tags:
            places.append(area.to_local(way.geometry).buffer(5))
    for way in osm.roads:
        if way.tags["highway"] in ("footway", "path"):
            places.append(area.to_local(way.geometry).buffer(1))
    for edge, track in zip(roads.edges, shaped.tracks, strict=True):
        for run in track.runs(True):
            places.append(shapely.LineString(run[:, :2]).buffer(edge.half_width + 2))
    return places


def densest_tile(surfaces, town, things) -> tuple[tuple[int, int], int]:
    count: Counter = Counter()
    each = np.array([len(corners) for corners, _ in shapes.models().values()])
    for corners, weight in (
        (surfaces.joined()[0].mean(axis=1), None),
        (town.joined()["corners"].mean(axis=1), None),
        (things.points, each[things.kinds]),
    ):
        tiles = np.floor(corners[:, :2] / TILE).astype(int)
        unique, which = np.unique(tiles, axis=0, return_inverse=True)
        for tile, n in zip(unique, np.bincount(which.ravel(), weight), strict=True):
            count[tuple(tile.tolist())] += int(n)
    return count.most_common(1)[0]


def describe(standing: list, ground: terrain.Terrain, roads: graph.Graph, manifest: dict) -> None:
    print(f"\nBuildings: {len(standing)}")
    for title, key in (("height from", "height_rule"), ("kind", "kind"), ("source", "source")):
        counts = Counter(getattr(b, key) for b in standing).most_common()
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
