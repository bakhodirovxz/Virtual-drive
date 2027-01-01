"""Measures the finished road mesh against OpenStreetMap and against itself."""

from collections import defaultdict

import numpy as np
import shapely

from mapgen.area import Area
from mapgen.graph import Graph
from mapgen.mesh import Mesh, squares
from mapgen.osm import OsmData
from mapgen.profile import Shaped, surface_samples
from mapgen.props import Props
from mapgen.roads import is_drivable
from mapgen.terrain import Terrain

NEAR = 40.0  # metres of road looked at around each junction
ALLOWED = 1.0  # metres
SEAM = 0.01


def run(
    area: Area, osm: OsmData, graph: Graph, shaped: Shaped, mesh: Mesh, terrain: Terrain
) -> dict[str, float]:
    """The worst value of each measurement. `problems` says which ones are too large."""
    asphalt = mesh.of("asphalt")
    # Walls stand upright and have no area from above.
    flat = shapely.polygons(asphalt[:, :, :2])
    flat = flat[shapely.area(flat) > 1e-6]
    errors = junction_errors(area, osm, graph, flat)
    lowest = min((shaped.room(c) - c.room for c in shaped.crossings), default=0.0)
    return {
        "junctions": len(errors),
        "junction_error_m": float(errors.max(initial=0)),
        "ground_above_road_m": ground_above_road(mesh, terrain),
        "missing_bridge_room_m": max(0.0, -lowest),
    }


def problems(result: dict[str, float]) -> list[str]:
    limits = {
        "junction_error_m": ALLOWED,
        "ground_above_road_m": 0.0,
        "missing_bridge_room_m": 0.05,
    }
    return [f"{k} is {result[k]:.2f}, limit {v}" for k, v in limits.items() if result[k] > v]


def junction_errors(area: Area, osm: OsmData, graph: Graph, asphalt: np.ndarray) -> np.ndarray:
    """For each junction, how far the nearer kerb is from where OSM says it must be.

    Lines come straight from OSM, not from the graph. Only the widths are ours.
    """
    window = area.to_local(shapely.box(*area.bbox)).buffer(-NEAR)
    half: dict[int, float] = {}
    for edge in graph.edges:  # one road can get narrower on the way
        half[edge.way] = min(edge.half_width, half.get(edge.way, np.inf))
    uses, places = defaultdict(int), {}
    roads = [w for w in osm.roads if is_drivable(w) and int(w.id[1:]) in half]
    lines = {}
    for way in roads:
        line = area.to_local(way.geometry)
        lines[int(way.id[1:])] = line
        points = shapely.get_coordinates(line)
        for i, node in enumerate(way.nodes):
            uses[node] += 1 if i in (0, len(way.nodes) - 1) else 2
            places[node] = points[i]
    junctions = [places[n] for n in sorted(uses) if uses[n] > 2]
    junctions = [p for p in shapely.points(junctions) if window.contains(p)] if junctions else []

    numbers = list(lines)
    line_tree = shapely.STRtree([lines[n] for n in numbers])
    surface = shapely.STRtree(asphalt)
    errors = []
    for junction in junctions:
        disc = junction.buffer(NEAR)
        pieces = asphalt[surface.query(disc, predicate="intersects")]
        # A bridge and the road before it are two drawings that meet within a centimetre.
        whole = shapely.union_all(pieces).buffer(SEAM, join_style="mitre")
        outline = shapely.boundary(whole)
        shapely.prepare(whole)
        worst = 0.0
        for hit in sorted(line_tree.query(junction, predicate="dwithin", distance=0.01)):
            number = numbers[hit]
            part = shapely.intersection(lines[number], junction.buffer(NEAR - 15))
            points = shapely.points(shapely.get_coordinates(shapely.segmentize(part, 2)))
            points = points[shapely.distance(points, _ends(lines[number])) > half[number]]
            if len(points) == 0:
                continue
            inside = shapely.covers(whole, points)
            reach = np.where(inside, 1, -1) * shapely.distance(points, outline)
            # Less than half a width means the road is pushed aside or too narrow.
            worst = max(worst, float((half[number] - reach).max()))
        errors.append(worst)
    return np.array(errors)


def _ends(line: shapely.Geometry) -> shapely.Geometry:
    points = shapely.get_coordinates(line)
    return shapely.multipoints(points[[0, -1]])


def ground_above_road(mesh: Mesh, terrain: Terrain) -> float:
    """The furthest that bare ground sticks out through a road or sidewalk."""
    x, y, z = surface_samples(mesh)
    return float((terrain.at(x, y) - z).max(initial=-np.inf))


def buildings_on_road(buildings: list[shapely.Polygon], asphalt: shapely.Geometry) -> int:
    """Outlines with more than 2 m² on the road: our width is a guess, or the outline is off."""
    shapes, parts = np.array(buildings, object), squares(asphalt)
    building, part = shapely.STRtree(parts).query(shapes, predicate="intersects")
    covered = np.zeros(len(shapes))
    np.add.at(covered, building, shapely.area(shapely.intersection(shapes[building], parts[part])))
    return int((covered > 2).sum())


def town_problems(
    buildings: list[shapely.Polygon],
    walls: list[shapely.LineString],
    props: Props,
    asphalt: shapely.Geometry,
) -> list[str]:
    """Things that stand where a car drives, or inside each other."""
    found = []
    if count := buildings_on_road(buildings, asphalt):
        found.append(f"{count} buildings stand on a road")
    road = shapely.STRtree(squares(asphalt))
    if len(walls) and (count := len(np.unique(road.query(walls, predicate="crosses")[0]))):
        found.append(f"{count} yard walls cross a road")
    if len(props.points):
        points = shapely.points(props.points[:, :2])
        for name, tree in (
            ("on a road", road),
            ("in a building", shapely.STRtree(np.array(buildings, object))),
        ):
            if count := len(np.unique(tree.query(points, predicate="intersects")[0])):
                found.append(f"{count} trees or poles stand {name}")
    return found
