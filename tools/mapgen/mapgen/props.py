"""Where trees, lamps, poles, traffic lights and bus shelters stand."""

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import shapely
from scipy.spatial import cKDTree

from mapgen.area import Area
from mapgen.buildings import Building
from mapgen.graph import RULES as ROADS
from mapgen.graph import Graph
from mapgen.mesh import squares, to_game
from mapgen.osm import OsmData
from mapgen.profile import Shaped
from mapgen.shapes import KINDS, TREES, models
from mapgen.streets import KERB, Plan
from mapgen.terrain import WATER, Terrain

RULES = json.loads(
    (Path(__file__).resolve().parents[1] / "rules" / "props.json").read_text(encoding="utf-8")
)
# Free distance in metres from the middle of a thing to roads, buildings and other things.
ROOM = {
    "plane": (0.45, 3.0, 5.0),
    "mulberry": (0.4, 2.2, 4.0),
    "poplar": (0.35, 1.5, 3.0),
    "fruit": (0.4, 1.6, 3.0),
    "lamp": (0.25, 0.4, 1.0),
    "pole": (0.25, 0.4, 1.0),
    "signal": (0.2, 0.3, 0.5),
    "shelter": (0.8, 1.9, 2.5),
    "bench": (0.8, 1.0, 1.5),
    "bin": (0.4, 0.5, 1.0),
    "water_tower": (1.5, 1.5, 3.0),
}


@dataclass
class Props:
    kinds: np.ndarray  # numbers into shapes.KINDS
    points: np.ndarray  # [n, 3] east, north, up
    yaws: np.ndarray  # radians, counter-clockwise from east
    scales: np.ndarray


class _Wishes:
    """Places where something should stand, most important first."""

    def __init__(self) -> None:
        self.rows: list[tuple[str, float, float, float, float]] = []

    def add(self, kind: str, x: float, y: float, yaw: float, scale: float = 1.0) -> None:
        self.rows.append((kind, float(x), float(y), float(yaw), float(scale)))


def _random(key: str) -> np.random.Generator:
    return np.random.default_rng(
        int.from_bytes(hashlib.sha256(key.encode()).digest()[:8], "little")
    )


def place(
    area: Area,
    osm: OsmData,
    graph: Graph,
    shaped: Shaped,
    plan: Plan,
    buildings: list[Building],
    walls: list[shapely.LineString],
    stops: list[tuple[float, float, float]],
    ground: Terrain,
) -> Props:
    window = area.to_local(shapely.box(*area.bbox))
    wishes = _Wishes()
    for x, y, heading in stops:
        wishes.add("signal", x, y, heading + np.pi)  # the lights look at the driver
    _from_osm(wishes, area, osm, graph, shaped)
    _along_roads(wishes, graph, shaped)
    _groves(wishes, area, osm, window)
    _yards(wishes, buildings)
    return _keep_possible(wishes, window, area, osm, graph, shaped, plan, buildings, walls, ground)


def _from_osm(wishes: _Wishes, area: Area, osm: OsmData, graph: Graph, shaped: Shaped) -> None:
    singles = {"bench": ("amenity", "bench"), "bin": ("amenity", "waste_basket")}
    for place in osm.places:
        if place.geometry.geom_type != "Point":
            continue
        x, y = shapely.get_coordinates(area.to_local(place.geometry))[0]
        if place.tags.get("man_made") == "water_tower":
            wishes.add("water_tower", x, y, 0)
        elif place.tags.get("natural") == "tree":
            _tree(wishes, "osm", x, y, _random(place.id))
        elif place.tags.get("power") == "pole":
            wishes.add("pole", x, y, 0)
    for poi in osm.pois:
        for kind, (key, value) in singles.items():
            if poi.tags.get(key) == value and poi.geometry.geom_type == "Point":
                wishes.add(kind, *shapely.get_coordinates(area.to_local(poi.geometry))[0], 0)

    lines = [shapely.LineString(track.points[:, :2]) for track in shaped.tracks]
    tree = shapely.STRtree(lines)
    for point in osm.road_points:
        tag = point.tags["highway"]
        if tag not in ("bus_stop", "street_lamp"):
            continue
        at = area.to_local(point.geometry)
        near = tree.query_nearest(at, max_distance=30, all_matches=False)
        if len(near) == 0:
            continue
        line, edge = lines[near[0]], graph.edges[near[0]]
        s = line.project(at)
        a, b = line.interpolate(max(0, s - 0.5)), line.interpolate(min(line.length, s + 0.5))
        ahead = np.array([b.x - a.x, b.y - a.y]) / max(a.distance(b), 1e-9)
        left = np.array([-ahead[1], ahead[0]])
        foot = line.interpolate(s)
        side = 1 if np.dot([at.x - foot.x, at.y - foot.y], left) > 0 else -1
        kind, away = ("lamp", 0.5) if tag == "street_lamp" else ("shelter", 1.3)
        x, y = np.array([foot.x, foot.y]) + left * side * (edge.half_width + away)
        wishes.add(kind, x, y, np.arctan2(*(-left * side)[::-1]))


def _tree(wishes: _Wishes, where: str, x: float, y: float, random: np.random.Generator) -> None:
    kinds = RULES["kinds"][where]
    kind = kinds[int(random.integers(len(kinds)))]
    wishes.add(kind, x, y, random.uniform(0, 2 * np.pi), random.uniform(0.75, 1.2))


def _along_roads(wishes: _Wishes, graph: Graph, shaped: Shaped) -> None:
    order = list(enumerate(zip(graph.edges, shaped.tracks, strict=True)))
    for what in ("light", "tree"):  # a tree gives way to a lamp
        for number, (edge, track) in order:
            marked = ROADS[edge.road_class]["marked"]
            for part, run in enumerate(track.runs(False)):
                line = shapely.LineString(run[:, :2])
                random = _random(f"{what}/{edge.way}/{number}/{part}")
                if what == "light" and marked:
                    sides = (1, -1) if edge.forward + edge.backward >= 4 else (-1,)
                    for side in sides:
                        for x, y, yaw in _row(
                            line, RULES["lamps_every"], side, edge.half_width + 0.5
                        ):
                            wishes.add("lamp", x, y, yaw)
                elif what == "light" and edge.road_class != "service":
                    away = edge.half_width + edge.side[1] * 0.6
                    for x, y, yaw in _row(line, RULES["poles_every"], 1, away):
                        wishes.add("pole", x, y, yaw + np.pi / 2)
                elif what == "tree" and edge.road_class != "service":
                    rule = RULES["street_trees"]["main" if marked else "small"]
                    away = edge.half_width + edge.side[1] + rule["beyond_side"]
                    for side in (1, -1):
                        for x, y, _ in _row(line, rule["every"], side, away):
                            jitter = random.uniform(-1, 1, 2) * (1.0 if marked else 0.15)
                            if random.random() < rule["chance"]:
                                where = "main" if marked else "small"
                                _tree(wishes, where, x + jitter[0], y + jitter[1], random)


def _row(line: shapely.LineString, every: float, side: int, away: float):
    """Points beside a line at even steps, with the direction that faces the line."""
    stations = np.arange(every / 2, line.length, every)
    if len(stations) == 0:
        return
    here = shapely.get_coordinates(shapely.line_interpolate_point(line, stations))
    back = shapely.get_coordinates(shapely.line_interpolate_point(line, stations - 0.2))
    ahead = (here - back) / np.maximum(np.linalg.norm(here - back, axis=1), 1e-9)[:, None]
    left = np.column_stack([-ahead[:, 1], ahead[:, 0]]) * side
    for (x, y), (dx, dy) in zip(here + left * away, -left, strict=True):
        yield x, y, np.arctan2(dy, dx)


def _groves(wishes: _Wishes, area: Area, osm: OsmData, window: shapely.Geometry) -> None:
    for place in sorted([*osm.places, *osm.pois], key=lambda p: p.id):
        names = (place.tags.get("leisure"), place.tags.get("landuse"))
        name = next((n for n in names if n in RULES["groves"]), None)
        if name is None or place.geometry.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        shape = shapely.intersection(area.to_local(place.geometry), window)
        if shape.area < 50:
            continue
        random, step = _random(place.id), RULES["groves"][name]
        west, south, east, north = shape.bounds
        x, y = np.meshgrid(np.arange(west, east, step), np.arange(south, north, step))
        spread = 0.1 if name == "orchard" else 0.35
        points = np.column_stack([x.ravel(), y.ravel()])
        points += random.uniform(-spread, spread, points.shape) * step
        points = points[shapely.contains_xy(shape, points)]
        for px, py in points:
            _tree(wishes, name, px, py, random)
        if name == "park":
            count = int(shape.area / RULES["park_bench_every"])
            for px, py in points[:: max(1, len(points) // max(1, count))][:count]:
                wishes.add("bench", px + step / 2, py, random.uniform(0, 2 * np.pi))


def _yards(wishes: _Wishes, buildings: list[Building]) -> None:
    for building in buildings:
        if building.kind != "house":
            continue
        random = _random(building.id)
        if random.random() < RULES["yard_tree_chance"]:
            centre = building.polygon.centroid
            turn = random.uniform(0, 2 * np.pi)
            away = np.sqrt(building.polygon.area) / 2 + random.uniform(2.5, 6)
            _tree(
                wishes,
                "yard",
                centre.x + np.cos(turn) * away,
                centre.y + np.sin(turn) * away,
                random,
            )


def _keep_possible(
    wishes, window, area, osm, graph, shaped, plan, buildings, walls, ground
) -> Props:
    """Leaves out what would stand on a road, in a house, in water, on rails or in each other."""
    kinds = np.array([KINDS.index(row[0]) for row in wishes.rows], dtype=int)
    rows = np.array([row[1:] for row in wishes.rows], dtype=float).reshape(-1, 4)
    points = shapely.points(rows[:, :2])
    room = np.array([ROOM[name] for name in KINDS])[kinds].reshape(-1, 3)
    good = shapely.contains(window, points) if len(points) else np.zeros(0, bool)

    def keep_away(shapes: list, distance: np.ndarray) -> None:
        if len(shapes) and len(points):
            tree = shapely.STRtree(shapes)
            good[tree.query(points, predicate="dwithin", distance=distance)[0]] = False

    keep_away(list(squares(plan.asphalt)), room[:, 0])
    keep_away([b.polygon for b in buildings], room[:, 1])
    keep_away(walls, np.full(len(points), 0.45))
    for edge, track in zip(graph.edges, shaped.tracks, strict=True):
        decks = [shapely.LineString(run[:, :2]) for run in track.runs(True)]
        keep_away(decks, np.full(len(points), edge.half_width + 3))
    for name, (width, _) in WATER.items():
        water = [area.to_local(w.geometry) for w in osm.lines if w.tags.get("waterway") == name]
        keep_away(water, np.full(len(points), width / 2 + 1))
    rails = [area.to_local(w.geometry) for w in osm.lines if w.tags.get("railway") == "rail"]
    keep_away(rails, np.full(len(points), 4.0))
    paths = [
        area.to_local(w.geometry) for w in osm.roads if w.tags["highway"] in ("footway", "path")
    ]
    keep_away(paths, np.full(len(points), 1.0))

    # Earlier wishes win over later ones that come too close.
    index = np.flatnonzero(good)
    if len(index):
        tree = cKDTree(rows[index, :2])
        for a, b in sorted(tree.query_pairs(room[:, 2].max())):
            i, j = index[a], index[b]
            need = max(room[i, 2], room[j, 2]) if KINDS[kinds[j]] in TREES else 0.8
            if good[i] and good[j] and np.hypot(*(rows[i, :2] - rows[j, :2])) < need:
                good[j] = False

    kinds, rows, points = kinds[good], rows[good], points[good]
    up = ground.at(rows[:, 0], rows[:, 1]).astype(float) if len(rows) else np.zeros(0)
    surface = shaped.surface.at(rows[:, 0], rows[:, 1]) if len(rows) else up
    for shape, lift in ((plan.verge, 0), (plan.sidewalk, KERB)):
        on = np.zeros(len(points), bool)
        if len(points) and not shape.is_empty:
            on[shapely.STRtree(squares(shape)).query(points, predicate="intersects")[0]] = True
        up = np.where(on, surface + lift, up)
    return Props(kinds, np.column_stack([rows[:, :2], up]), rows[:, 2], rows[:, 3])


def save(props: Props, path: Path) -> None:
    """Every thing as a kind, a place, a turn and a size, and the models they share."""
    arrays = {
        "kinds": props.kinds.astype(np.uint8),
        "positions": to_game(props.points),
        "yaws": props.yaws.astype("<f4"),
        "scales": props.scales.astype("<f4"),
        "names": np.array(KINDS),
    }
    for name, (corners, colours) in models().items():
        arrays[f"{name}_positions"] = to_game(corners)
        arrays[f"{name}_colours"] = colours
    np.savez(path, **arrays)
