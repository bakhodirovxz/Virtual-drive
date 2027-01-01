"""Runs every step and writes the results with their hashes."""

import hashlib
import json
import math
import shutil
from collections import Counter
from pathlib import Path

import numpy as np
import shapely

from mapgen import (
    barriers,
    budget,
    buildings,
    check,
    collision,
    export,
    facades,
    graph,
    graph_file,
    houses,
    mahalla,
    markings,
    outlines,
    profile,
    props,
    rails,
    shapes,
    streets,
    terrain,
    tiles,
)
from mapgen.area import TILE, Area
from mapgen.fetch import Files
from mapgen.ground import COVERS
from mapgen.mesh import merged
from mapgen.osm import OsmData, with_local_knowledge
from mapgen.overture import Building as Outline


def run(area: Area, files: Files, osm: OsmData, extra: list[Outline], out: Path) -> dict:
    """Builds into a new folder, and replaces the old result only when every check passes."""
    fresh = out.with_name(out.name + "-new")
    if fresh.exists():
        shutil.rmtree(fresh)
    fresh.mkdir(parents=True)
    print("Buildings ...", flush=True)
    osm = with_local_knowledge(osm, area.additions, area.corrections)
    found = buildings.refine(area, buildings.build(area, osm.buildings, extra), osm)
    print("Terrain ...", flush=True)
    bare = terrain.build(area, files.elevation, osm.roads)
    print("Road graph and heights ...", flush=True)
    roads = graph.build(area, osm, bare)
    graph.fit_between_buildings(roads, [b.polygon for b in found])
    shaped = profile.shape(area, roads, osm, bare)
    (fresh / "roads.bin").write_bytes(graph_file.to_bytes(roads))
    print("Road surfaces ...", flush=True)
    surfaces, plan = streets.build(roads, shaped)
    stops = markings.build(surfaces, roads, shaped)
    markings.wear(surfaces, roads, shaped)
    ground = profile.lower_under_roads(roads, shaped, surfaces)

    markings.ditches(surfaces, roads, shaped)
    tracks = rails.build(area, osm, plan, ground)
    print("Houses, yard walls, trees and street furniture ...", flush=True)
    standing, dropped = buildings.clear_roads(found, plan.asphalt)
    quarter = mahalla.build(area, osm, roads, shaped, plan, standing)
    standing = quarter.buildings
    buildings.save(standing, fresh / "buildings.parquet")
    (fresh / "outlines.bin").write_bytes(outlines.to_bytes(standing, ground))
    town, sides = houses.build(standing, roads, shaped, ground)
    extra_detail = houses.Textured()
    closed = _no_walls_here(area, osm, roads, shaped)
    blocks = barriers.blocks(town, area, osm, roads, shaped, closed)
    gates = barriers.lift_gates(extra_detail, area, osm, shaped, ground)
    closed += [yard.shape.buffer(0.6) for yard in quarter.yards]
    walls = houses.yard_walls(town, extra_detail, standing, roads, shaped, plan, ground, closed)
    walls += mahalla.walls(town, extra_detail, quarter, ground)
    things = props.place(
        area,
        osm,
        roads,
        shaped,
        plan,
        standing,
        walls,
        stops,
        ground,
        tracks.masts,
        quarter.gardens,
    )

    print("Tiles ...", flush=True)
    models = export.models(
        area,
        osm,
        roads,
        shaped,
        plan,
        surfaces,
        standing,
        town,
        sides,
        extra_detail,
        things,
        ground,
        tracks,
        quarter.gardens,
    )
    export.write(models, fresh)
    plain = collision.files(
        town, merged(surfaces, tracks.mesh), things, ground
    ) | tiles.placed_props(things, ground)
    for name, data in plain.items():
        (fresh / name).parent.mkdir(exist_ok=True)
        (fresh / name).write_bytes(data)
    manifest = describe_files(area, ground, fresh)
    text = json.dumps(manifest, indent=1, sort_keys=True) + "\n"
    (fresh / "manifest.json").write_text(text, encoding="utf-8", newline="\n")

    print("Checks ...", flush=True)
    measured = check.run(area, osm, roads, shaped, surfaces, ground)
    describe(standing, ground, roads)
    metres = sum(w.length for w in walls) / 1000
    print(f"Yard walls: {metres:.0f} km. Buildings dropped because of a road: {dropped}")
    print(
        f"Old quarters: {len(quarter.yards)} yards. Blocks between lanes: "
        f"{sum(b.length for b in blocks):.0f} m. Lift gates: {gates}"
    )
    counts = Counter(shapes.KINDS[k] for k in things.kinds).most_common()
    print("Props: " + ", ".join(f"{k} {n}" for k, n in counts))
    print("Measured: " + ", ".join(f"{k} {v:.2f}" for k, v in measured.items()))
    sizes(manifest)
    drawn = {device: budget.worst(models, things, device) for device in ("phone", "pc")}
    for device, most in drawn.items():
        print(f"Heaviest view, {device}: " + ", ".join(f"{n} {k}" for k, n in most.items()))
    bad = check.problems(measured) + budget.problems(drawn)
    bad += check.town_problems([b.polygon for b in standing], walls, things, plan.asphalt)
    if bad:
        raise SystemExit(f"The map is wrong, see {fresh}: " + "; ".join(bad))
    if out.exists():
        shutil.rmtree(out)
    fresh.rename(out)
    return manifest


def describe_files(area: Area, ground: terrain.Terrain, out: Path) -> dict:
    """What the client and the server need to know before they load anything."""
    north, east = np.array(ground.heights.shape) - 1
    west, south = float(ground.west), float(ground.south)
    east, north = west + float(east) * terrain.STEP, south + float(north) * terrain.STEP
    return {
        "version": 1,
        "area": area.key,
        "origin_epsg32642": area.origin,
        "base_height": ground.base,
        "bounds": {"west": west, "south": south, "east": east, "north": north},
        "start": area.start,
        "tile": TILE,
        "tiles": {
            f"{x}_{y}": tiles.game_origin((x, y), ground)
            for y in range(int(south // TILE), int(north // TILE))
            for x in range(int(west // TILE), int(east // TILE))
        },
        "textures": {"town.ktx2": facades.SHEET, "props.ktx2": shapes.SHEET},
        "ground_covers": COVERS,
        "props": shapes.KINDS,
        "surfaces": collision.SURFACES,
        "height_rules": outlines.HEIGHT_RULES,
        "lod": {k: v for k, v in budget.RULES.items() if k != "note"},
        "files": {
            path.relative_to(out).as_posix(): {
                "bytes": path.stat().st_size,
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            }
            for path in sorted(out.rglob("*"))
            if path.is_file()
        },
    }


def sizes(manifest: dict) -> None:
    """The size of each kind of output, and of what a player needs first."""
    groups: Counter = Counter()
    count: Counter = Counter()
    for name, entry in manifest["files"].items():
        groups[name.split("/")[-1]] += entry["bytes"]
        count[name.split("/")[-1]] += 1
    for name, total in groups.most_common():
        print(f"{name}: {total / 1e6:.2f} MB in {count[name]} files")
    files = manifest["files"]
    shared = ("town.ktx2", "props.ktx2", "models.glb", "roads.bin", "outlines.bin")
    first = sum(files[name]["bytes"] for name in shared if name in files)
    places = [tuple(map(int, t.split("_"))) for t in manifest["tiles"]]
    for device, rule in manifest["lod"].items():
        # The worst corner between four tiles: these in full, and the far ones in sight.
        worst = 0
        for x, y in places:
            total = 0
            for i, j in places:
                away = math.hypot(max(i - x - 1, x - i, 0), max(j - y - 1, y - j, 0)) * TILE
                names = ["light.glb", "props.bin"] * (away <= rule["light"])
                names += ["full.glb", "collision.bin"] * (away <= rule["full"])
                names += ["far.glb"] * (rule["light"] < away <= rule["far"])
                total += sum(files.get(f"{i}_{j}/{name}", {"bytes": 0})["bytes"] for name in names)
            worst = max(worst, total)
        print(f"Everything in sight, {device}: {(first + worst) / 1e6:.1f} MB at most")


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


def describe(standing: list, ground: terrain.Terrain, roads: graph.Graph) -> None:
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


def road_grades(roads: graph.Graph) -> np.ndarray:
    """Steepness between neighbouring points at least 10 m apart."""
    grades = []
    for edge in roads.edges:
        steps = np.diff(edge.points, axis=0)
        run = np.linalg.norm(steps[:, :2], axis=1)
        grades.append(np.abs(steps[run > 10, 2]) / run[run > 10])
    return np.concatenate(grades)
