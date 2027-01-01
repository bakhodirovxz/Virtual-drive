"""Old quarters where every house touches the next one.

Aerial outlines show such a quarter as a few large blocks with holes between them. Here the land
along the streets is divided into yards. Each yard gets one house around it, from the outlines
where they exist and from a guess where they do not, then a gate, a garden and a greenhouse.
Which quarters are like this is written in the file of the area.
"""

import hashlib
import json
from collections import defaultdict
from dataclasses import dataclass, field, replace
from pathlib import Path

import numpy as np
import shapely

from mapgen.area import Area
from mapgen.buildings import GRID, SMALLEST, Building
from mapgen.graph import Graph
from mapgen.houses import YARD, Textured, _put_walls, _wall_pieces
from mapgen.osm import OsmData
from mapgen.profile import Shaped
from mapgen.streets import Plan
from mapgen.terrain import Terrain

RULES = json.loads(
    (Path(__file__).resolve().parents[1] / "rules" / "mahalla.json").read_text(encoding="utf-8")
)
ASSUMED = "assumption"  # the source of a building that no data shows
OPEN = {"cap_style": "flat", "join_style": "mitre"}


@dataclass
class Yard:
    """The land of one family. `front` runs along the street, `left` and `right` go inwards."""

    key: str
    shape: shapely.Polygon
    front: shapely.LineString
    left: shapely.LineString
    right: shapely.LineString
    side: int  # 1 if the yard lies left of the direction of the street


@dataclass
class Quarter:
    buildings: list[Building]
    yards: list[Yard] = field(default_factory=list)
    gardens: list[shapely.Polygon] = field(default_factory=list)


def _random(key: str) -> np.random.Generator:
    return np.random.default_rng(
        int.from_bytes(hashlib.sha256(key.encode()).digest()[:8], "little")
    )


def build(
    area: Area,
    osm: OsmData,
    graph: Graph,
    shaped: Shaped,
    plan: Plan,
    standing: list[Building],
) -> Quarter:
    """Replaces the guessed outlines in every old quarter. What OSM knows stays as it is."""
    if not area.mahallas:
        return Quarter(standing)
    zone = shapely.union_all([area.to_local(shapely.Polygon(ring)) for ring in area.mahallas])
    shapes = np.array([b.polygon for b in standing])
    inside = shapely.contains(zone, shapely.centroid(shapes))
    guessed = [
        bool(hit) and b.kind_rule == "area" and not b.id.startswith("osm/")
        for b, hit in zip(standing, inside, strict=True)
    ]
    known = [b for b, g in zip(standing, guessed, strict=True) if not g]
    old = [b for b, g in zip(standing, guessed, strict=True) if g]

    near = [b.polygon.buffer(1.5, **OPEN) for b in known if b.polygon.intersects(zone)]
    taken = [area.to_local(p.geometry) for p in osm.places if p.tags.get("power") == "substation"]
    taken += [area.to_local(p.geometry) for p in osm.pois if p.tags.get("amenity") == "parking"]
    streets = shapely.union_all([plan.asphalt, plan.sidewalk, plan.verge]) & zone.buffer(50)
    streets = streets.buffer(YARD["from_road"] - 0.02, quad_segs=2)
    free = _faces(shapely.difference(zone, shapely.union_all([streets, *near, *taken])))

    yards, unused = _divide(graph, shaped, free)
    result = Quarter(known, yards)
    for yard in yards:
        _settle(result, yard, old)
    _rest(result, old, shapely.union_all([y.shape for y in yards] or [shapely.Polygon()]))
    # What no yard reaches, such as the strip along the main road, is planted as well.
    solid = shapely.union_all([b.polygon for b in result.buildings if b.polygon.intersects(zone)])
    result.gardens += [
        p for p in shapely.get_parts(_faces(unused - solid.buffer(1.5, **OPEN))) if p.area > 40
    ]
    return result


def _divide(graph: Graph, shaped: Shaped, free: shapely.Geometry) -> tuple[list[Yard], ...]:
    yards: list[Yard] = []
    for road_class, rule in RULES["streets"].items():  # small streets first
        for number, (edge, track) in enumerate(zip(graph.edges, shaped.tracks, strict=True)):
            if edge.road_class != road_class:
                continue
            for run in track.runs(False):
                line = shapely.LineString(run[:, :2])
                if line.length < RULES["width"][0] or not line.dwithin(free, 20):
                    continue
                away = edge.half_width + edge.side[1] + YARD["from_road"] + rule["setback"]
                for side in (1, -1):
                    key = f"{edge.way}/{number}/{side}"
                    for yard in _along(line, side, away, key):
                        free = _claim(yards, yard, free)
    return yards, free


def _claim(yards: list[Yard], yard: Yard, free: shapely.Geometry) -> shapely.Geometry:
    """Keeps what nobody else has of this yard, if that still reaches the street."""
    shape = _largest(shapely.intersection(yard.shape, free, grid_size=GRID))
    if shape.area < RULES["smallest"]:
        return free
    front = shapely.intersection(yard.front, shape.buffer(0.1))
    if front.length < RULES["gate"] + 3:
        return free
    yards.append(replace(yard, shape=shape))
    return _faces(shapely.difference(free, shape, grid_size=GRID))


def _along(line: shapely.LineString, side: int, away: float, key: str):
    """Yards next to each other on one side of a street. Neighbours share their border."""
    random = _random(key)
    narrow, wide = RULES["width"]
    count = max(1, round(line.length / ((narrow + wide) / 2)))
    step = line.length / count
    marks = np.arange(count + 1) * step
    marks[1:-1] += random.uniform(-0.12, 0.12, count - 1) * step

    def edge_points(stations: np.ndarray, distance: float) -> np.ndarray:
        here = shapely.get_coordinates(shapely.line_interpolate_point(line, stations))
        # The direction over a longer stretch, so that a bend does not cross its own borders.
        a = np.maximum(stations - 8, 0)
        b = np.minimum(stations + 8, line.length)
        ahead = shapely.get_coordinates(
            shapely.line_interpolate_point(line, b)
        ) - shapely.get_coordinates(shapely.line_interpolate_point(line, a))
        ahead /= np.maximum(np.linalg.norm(ahead, axis=1), 1e-9)[:, None]
        return here + np.column_stack([-ahead[:, 1], ahead[:, 0]]) * side * distance

    for i, (start, end) in enumerate(zip(marks[:-1], marks[1:], strict=True)):
        stations = np.linspace(start, end, 5)
        front = edge_points(stations, away)
        back = edge_points(stations, away + RULES["depth"])
        shape = shapely.Polygon(np.concatenate([front, back[::-1]]))
        if not shape.is_valid:
            continue
        yield Yard(
            f"{key}/{i}",
            shape,
            shapely.LineString(front),
            shapely.LineString([front[0], back[0]]),
            shapely.LineString([front[-1], back[-1]]),
            side,
        )


def _faces(shape: shapely.Geometry) -> shapely.MultiPolygon:
    """Only the areas. Two shapes that also touch along a line leave that line behind."""
    parts = [p for p in shapely.get_parts(shape) if p.geom_type == "Polygon" and not p.is_empty]
    return shapely.multipolygons(parts) if parts else shapely.MultiPolygon()


def _largest(shape: shapely.Geometry) -> shapely.Polygon:
    parts = [p for p in shapely.get_parts(shape) if p.geom_type == "Polygon"]
    return max(parts, key=lambda p: p.area, default=shapely.Polygon())


def _pieces(shape: shapely.Geometry) -> list[shapely.Polygon]:
    """Without strips too thin for a room, largest first."""
    thin = RULES["thinnest"] / 2
    solid = shape.buffer(-thin, join_style="mitre").buffer(thin, join_style="mitre") & shape
    solid = shapely.set_precision(shapely.simplify(solid, 0.1), GRID)
    parts = [p for p in shapely.get_parts(solid) if p.geom_type == "Polygon" and p.area > SMALLEST]
    parts = [shapely.orient_polygons(shapely.normalize(p)) for p in parts]
    return sorted(parts, key=lambda p: (-p.area, p.wkb))


def _settle(quarter: Quarter, yard: Yard, old: list[Building]) -> None:
    """One house with its gate, and a greenhouse and a garden behind it."""
    random = _random(yard.key)
    shape, front = yard.shape, yard.front
    here = [b for b in old if b.polygon.intersects(shape)]
    seen = _faces(shapely.union_all([b.polygon for b in here] or [shapely.Polygon()]) & shape)
    wing, room = random.uniform(*RULES["front_wing"]), random.uniform(*RULES["side_wing"])
    gate = RULES["gate"]
    near, far = (yard.left, yard.right) if random.random() < 0.5 else (yard.right, yard.left)

    def band(line: shapely.LineString, start: float, end: float) -> shapely.Geometry:
        strip = line.buffer(end, **OPEN)
        strip = strip if start == 0 else strip.difference(line.buffer(start, **OPEN))
        return _faces(shape & strip)

    both = front.length > RULES["both_wings_from"] and random.random() < RULES["both_wings"]
    row = band(front, 0, wing)
    house = seen
    if (seen & row).area < 0.5 * row.area:
        house = house | row
    if seen.area < RULES["known_share"] * shape.area:
        reach = front.buffer(random.uniform(*RULES["house_depth"]), **OPEN)
        house = house | (band(near, 0, room) & reach)
        if both:
            house = house | (band(far, 0, room) & reach)
    # A house that fills its land was drawn with its yard. The yard goes from the front row to
    # the back, and the gate leads into it.
    yard_inside = shape.buffer(-room, **OPEN) - front.buffer(wing, **OPEN)
    house = house - (yard_inside & front.buffer(RULES["house_depth"][1] + 4, **OPEN))
    # The gate lies inside the front row, so the house touches both neighbours.
    way_in = room if both else random.uniform(*RULES["beside_gate"])
    drive = band(far, way_in, way_in + gate) & front.buffer(wing + 1, **OPEN)
    pieces = _pieces(house - drive)
    tall = random.random() < RULES["two_floors"]
    height = round(random.uniform(*RULES["height"]) * (1.9 if tall else 1), 2)
    source = max(here, key=lambda b: (b.polygon & shape).area, default=None)
    for number, piece in enumerate(pieces):
        small = piece.area < RULES["shed_below"]
        quarter.buildings.append(
            Building(
                f"mahalla/{yard.key}/{number}",
                source.source if source else ASSUMED,
                source.licence if source else "",
                "shed" if small else "house",
                "area",
                2.6 if small else height,
                "estimate",
                piece,
                "" if small else RULES["styles"][int(random.integers(len(RULES["styles"])))],
            )
        )

    left = shape.buffer(-0.5, **OPEN) - shapely.union_all([p.buffer(1.2, **OPEN) for p in pieces])
    left = left - front.buffer(wing + RULES["paved_yard"], **OPEN)
    for number, glass in enumerate(_greenhouses(yard, left, random)):
        quarter.buildings.append(
            Building(
                f"mahalla/{yard.key}/glass{number}",
                ASSUMED,
                "",
                "greenhouse",
                "area",
                RULES["greenhouse"]["height"],
                "estimate",
                glass,
            )
        )
        left = left - glass.buffer(0.6, **OPEN)
    quarter.gardens += [p for p in shapely.get_parts(left) if p.area > RULES["smallest_garden"]]


def _greenhouses(yard: Yard, left: shapely.Geometry, random: np.random.Generator) -> list:
    """Long glass roofs that run away from the street, one beside the other."""
    rule = RULES["greenhouse"]
    if random.random() > rule["chance"] or left.is_empty:
        return []
    a, b = shapely.get_coordinates(yard.front)[[0, -1]]
    width = np.linalg.norm(b - a)
    along = (b - a) / width
    inwards = np.array([-along[1], along[0]]) * yard.side
    wide, long = random.uniform(*rule["width"]), random.uniform(*rule["length"])
    found: list[shapely.Polygon] = []
    for s in np.arange(0.5, width - wide, 1.0):
        for t in np.arange(RULES["depth"] - long - 0.6, 8, -1.5):
            corners = [
                a + along * x + inwards * y
                for x, y in ((s, t), (s + wide, t), (s + wide, t + long), (s, t + long))
            ]
            glass = shapely.orient_polygons(shapely.set_precision(shapely.Polygon(corners), GRID))
            if left.contains(glass) and all(glass.distance(g) > 0.7 for g in found):
                found.append(glass)
                break
        if len(found) == rule["most"]:
            break
    return found


def _rest(quarter: Quarter, old: list[Building], yards: shapely.Geometry) -> None:
    """Outlines that lie behind the yards. A large block is several houses side by side."""
    shapely.prepare(yards)
    for b in old:
        shape = b.polygon - yards if yards.intersects(b.polygon) else b.polygon
        for number, part in enumerate(_pieces(shape)):
            for index, piece in enumerate(_split(part)):
                name = f"{b.id}/{number}/{index}"
                small = piece.area < 25
                style = "" if small else RULES["styles"][_random(name).integers(3)]
                kind = "shed" if small else "house"
                height = 2.6 if small else round(_random(name).uniform(*RULES["height"]), 2)
                quarter.buildings.append(
                    replace(b, id=name, kind=kind, height=height, polygon=piece, style=style)
                )


def _split(shape: shapely.Polygon) -> list[shapely.Polygon]:
    if shape.area < RULES["split_from"]:
        return [shape]
    box = shapely.get_coordinates(shapely.orient_polygons(shapely.oriented_envelope(shape)))[:4]
    sides = (box[1] - box[0], box[3] - box[0])
    counts = [max(1, round(np.linalg.norm(s) / RULES["split_size"])) for s in sides]
    pieces = []
    for i in range(counts[0]):
        for j in range(counts[1]):
            cell = shapely.Polygon(
                [
                    box[0] + sides[0] * (i + x) / counts[0] + sides[1] * (j + y) / counts[1]
                    for x, y in ((0, 0), (1, 0), (1, 1), (0, 1))
                ]
            )
            pieces += _pieces(shape & cell)
    return pieces


def walls(mesh: Textured, detail: Textured, quarter: Quarter, ground: Terrain) -> list:
    """Closes every yard: a gate to the street, and walls between the gardens."""
    solid = [b.polygon.buffer(0.05) for b in quarter.buildings]
    tree = shapely.STRtree(solid)
    built: list[shapely.LineString] = []
    pieces: list[dict] = []

    def cut(line: shapely.Geometry) -> list[shapely.LineString]:
        line = line - shapely.union_all([solid[n] for n in tree.query(line)])
        parts = shapely.get_parts(shapely.line_merge(line) if line.geom_type != "Point" else line)
        return [p for p in parts if p.geom_type == "LineString" and p.length > 0.6]

    grid = defaultdict(list)  # walls that stand already, so that neighbours share one
    for yard in quarter.yards:
        edge = yard.shape.boundary
        open_front = yard.front & yard.shape.buffer(0.1)
        door = None
        for part in cut(open_front):
            doors = []
            if door is None and part.length > RULES["gate"] - 0.3:
                door = part.length / 2
                doors = [door]
            pieces.append(_wall_pieces(part, doors, yard.side, yard.key, ground))
            built.append(part)
        border = edge - yard.front.buffer(0.3)
        cells = {
            (x, y)
            for x in range(int(edge.bounds[0] // 50), int(edge.bounds[2] // 50) + 1)
            for y in range(int(edge.bounds[1] // 50), int(edge.bounds[3] // 50) + 1)
        }
        others = {id(w): w for cell in sorted(cells) for w in grid[cell]}
        if others:
            border = border - shapely.union_all(list(others.values())).buffer(0.4)
        for part in cut(border):
            pieces.append(_wall_pieces(part, [], -1, yard.key, ground))
            built.append(part)
            for cell in cells:
                grid[cell].append(part)
    _put_walls(mesh, detail, pieces)
    return built
