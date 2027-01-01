"""Heights along every road: ramps, bridge decks, and the ground shaped to fit them."""

import heapq
from collections import defaultdict
from dataclasses import dataclass, replace

import numpy as np
import shapely

from mapgen.area import Area
from mapgen.graph import ROAD_RULES, EdgeFlag, Graph
from mapgen.mesh import Mesh
from mapgen.osm import OsmData
from mapgen.roads import is_drivable
from mapgen.terrain import ROAD_KEEP_OUT, STEP, Terrain, distance_to, water_depth

RULES = ROAD_RULES["bridges"]
STATION = 5.0  # metres between heights along a road
FLAT_TOP = 8.0  # metres on each side of a crossing that stay at full height
DECK_FROM = 0.1  # metres above the ground where a bridge stops resting on it
MERGE_GAP = 15.0  # a shorter piece of ground between two decks becomes deck too
SHOULDER = 6.0  # level ground beside a raised road, more than one grid step
SINK = 0.15  # metres, more than the error of straight triangles on curved ground
MARGIN = 0.02  # metres that the road must at least lie above the ground
SLOPE = 1.5  # metres outwards for each metre of embankment height


@dataclass
class Track:
    """One edge of the graph with a height every few metres."""

    points: np.ndarray  # [n, 3]: metres east, north, and height above the terrain base
    along: np.ndarray  # metres from the start
    deck: np.ndarray  # [n - 1], whether each piece is a bridge deck

    def runs(self, deck: bool) -> list[np.ndarray]:
        """The points of each unbroken stretch that is deck, or that is ground."""
        edges = np.flatnonzero(np.diff(np.r_[False, self.deck == deck, False].astype(int)))
        return [self.points[a : b + 1] for a, b in edges.reshape(-1, 2)]


@dataclass(frozen=True)
class Crossing:
    upper: int  # edge number
    at: float  # metres along the upper edge
    lower: int | None  # edge number, or None for a railway or footpath
    lower_at: float
    ground: float
    room: float  # from the lower surface to the upper one


@dataclass
class Shaped:
    surface: Terrain  # what roads on the ground lie in
    ground: Terrain  # the same with canals
    tracks: list[Track]
    crossings: list[Crossing]

    def room(self, crossing: Crossing) -> float:
        """Real height between the two levels."""
        upper = self.tracks[crossing.upper]
        below = crossing.ground
        if crossing.lower is not None:
            lower = self.tracks[crossing.lower]
            below = np.interp(crossing.lower_at, lower.along, lower.points[:, 2])
        return float(np.interp(crossing.at, upper.along, upper.points[:, 2]) - below)


def shape(area: Area, graph: Graph, osm: OsmData, bare: Terrain) -> Shaped:
    """Sets the heights in `graph` and returns the ground that fits under the roads."""
    flat = [_stations(edge.points[:, :2]) for edge in graph.edges]
    lengths = [_along(points) for points in flat]
    base = []
    for edge, points, along in zip(graph.edges, flat, lengths, strict=True):
        heights = bare.at(points[:, 0], points[:, 1])
        if edge.flags & EdgeFlag.BRIDGE:
            # A bridge goes straight from bank to bank and ignores the valley.
            heights = np.interp(along, [0, along[-1]], [heights[0], heights[-1]])
        base.append(heights)

    crossings = find_crossings(area, graph, osm, bare, flat, lengths)
    lifts = _lift(graph, crossings, base, lengths)
    dug = water_depth(area, bare, osm.lines)
    dug_ground = replace(bare, heights=bare.heights - dug)

    tracks = []
    for edge, points, along, low, lift in zip(graph.edges, flat, lengths, base, lifts, strict=True):
        track = Track(np.column_stack([points, low + lift]), along, np.zeros(len(along) - 1, bool))
        if edge.flags & EdgeFlag.BRIDGE:
            track = _mark_deck(track, dug_ground, edge.half_width)
        tracks.append(track)
        if track.deck.any() or lift.any():
            edge.points = track.points
        else:
            edge.points[:, 2] = bare.at(edge.points[:, 0], edge.points[:, 1])
    for edge in graph.edges:
        graph.nodes[[edge.start, edge.end], 2] = edge.points[[0, -1], 2]
    surface, ground = _fit_ground(graph, tracks, bare, dug)
    return Shaped(surface, ground, tracks, crossings)


def _stations(points: np.ndarray) -> np.ndarray:
    return shapely.get_coordinates(shapely.segmentize(shapely.LineString(points), STATION))


def _along(points: np.ndarray) -> np.ndarray:
    return np.r_[0, np.cumsum(np.linalg.norm(np.diff(points[:, :2], axis=0), axis=1))]


def find_crossings(area, graph: Graph, osm: OsmData, bare: Terrain, flat, lengths):
    """Places where a bridge passes over a road, a railway or a path."""
    lines = [shapely.LineString(points) for points in flat]
    others: list[tuple[shapely.Geometry, int | None, str]] = [
        (line, number, "road")
        for number, (line, edge) in enumerate(zip(lines, graph.edges, strict=True))
        if not edge.flags & EdgeFlag.BRIDGE
    ]
    others += [
        (area.to_local(w.geometry), None, "rail")
        for w in osm.lines
        if w.tags.get("railway") == "rail"
    ]
    others += [(area.to_local(w.geometry), None, "path") for w in osm.roads if not is_drivable(w)]
    tree = shapely.STRtree([line for line, _, _ in others])
    found = []
    for upper, edge in enumerate(graph.edges):
        if not edge.flags & EdgeFlag.BRIDGE:
            continue
        for hit in sorted(tree.query(lines[upper], predicate="crosses")):
            line, lower, kind = others[hit]
            for point in shapely.get_parts(shapely.intersection(lines[upper], line)):
                at = lines[upper].project(point)
                if min(at, lengths[upper][-1] - at) < 1:
                    continue  # it meets the end of the bridge, so it is a junction
                found.append(
                    Crossing(
                        upper=upper,
                        at=at,
                        lower=lower,
                        lower_at=line.project(point),
                        ground=float(bare.at([point.x], [point.y])[0]),
                        room=RULES["clearance"][kind] + RULES["deck"],
                    )
                )
    return found


def _lift(graph: Graph, crossings: list[Crossing], base, lengths) -> list[np.ndarray]:
    """Extra height that makes room under bridges and fades out along every road nearby."""
    joined = defaultdict(list)
    for number, edge in enumerate(graph.edges):
        joined[edge.start].append((edge.end, lengths[number][-1]))
        joined[edge.end].append((edge.start, lengths[number][-1]))
    lifts = [np.zeros_like(along) for along in lengths]
    for _ in range(3):  # a ramp can also raise the road below, which then needs more room
        before, lifts = lifts, [np.zeros_like(along) for along in lengths]
        for crossing in crossings:
            below = crossing.ground
            if crossing.lower is not None:
                n = crossing.lower
                below = np.interp(crossing.lower_at, lengths[n], base[n] + before[n])
            top = below + crossing.room
            upper = crossing.upper
            height = top - np.interp(crossing.at, lengths[upper], base[upper])
            if height <= 0:
                continue
            # The steepest part of a smooth ramp is 1.5 times its average grade.
            ramp = 1.5 * height / RULES["max_grade"]
            edge = graph.edges[upper]
            end = lengths[upper][-1]
            reach = _distances(
                joined, {edge.start: crossing.at, edge.end: end - crossing.at}, ramp + FLAT_TOP
            )
            for number, other in enumerate(graph.edges):
                along = lengths[number]
                away = np.minimum(
                    reach.get(other.start, np.inf) + along,
                    reach.get(other.end, np.inf) + along[-1] - along,
                )
                if number == upper:
                    away = np.minimum(away, np.abs(along - crossing.at))
                t = np.clip((away - FLAT_TOP) / ramp, 0, 1)
                lifts[number] = np.maximum(lifts[number], height * (1 - t * t * (3 - 2 * t)))
    return lifts


def _distances(joined, start: dict[int, float], limit: float) -> dict[int, float]:
    """Shortest way along roads from a starting point to every node within the limit."""
    todo = [(distance, node) for node, distance in start.items()]
    heapq.heapify(todo)
    done: dict[int, float] = {}
    while todo:
        distance, node = heapq.heappop(todo)
        if node in done or distance > limit:
            continue
        done[node] = distance
        for other, length in joined[node]:
            heapq.heappush(todo, (distance + length, other))
    return done


def _mark_deck(track: Track, dug_ground: Terrain, half_width: float) -> Track:
    """Finds which part of a bridge hangs in the air. The rest lies on an embankment."""
    points, along = track.points, track.along
    free = points[:, 2] - dug_ground.at(points[:, 0], points[:, 1]) > DECK_FROM
    if not free.any():
        return track
    # A canal can pass at an angle, so the deck also covers half the road's width.
    spans: list[list[float]] = []
    for s in along[free]:
        if spans and s - spans[-1][1] <= MERGE_GAP:
            spans[-1][1] = s + half_width
        else:
            spans.append([s - half_width, s + half_width])
    cuts = [c for span in spans for c in span if 1 < c < along[-1] - 1]
    stations = np.union1d(along, cuts)
    middle = (stations[:-1] + stations[1:]) / 2
    return Track(
        points=np.column_stack([np.interp(stations, along, points[:, i]) for i in range(3)]),
        along=stations,
        deck=np.any([(middle > a) & (middle < b) for a, b in spans], axis=0),
    )


def _fit_ground(
    graph: Graph, tracks: list[Track], bare: Terrain, dug: np.ndarray
) -> tuple[Terrain, Terrain]:
    """The height field that roads on the ground lie in, and the ground itself.

    They differ in canals, which are dug everywhere but under a road without a bridge.
    """
    pieces, solid = [], []
    for edge, track in zip(graph.edges, tracks, strict=True):
        flat = edge.half_width + edge.side[1] + SHOULDER
        decks = [shapely.LineString(run[:, :2]) for run in track.runs(True)]
        for run in track.runs(False):
            extra = run[:, 2] - bare.at(run[:, 0], run[:, 1])
            extra[np.abs(extra) < 0.01] = 0
            pieces += [(run[i : i + 2, :2], extra[i : i + 2], flat) for i in range(len(run) - 1)]
            line = shapely.LineString(run[:, :2])
            if decks:
                line = line.difference(shapely.union_all(decks).buffer(ROAD_KEEP_OUT))
            solid += [p for p in shapely.get_parts(line) if p.length > 0]

    up, down = np.zeros_like(bare.heights), np.zeros_like(bare.heights)
    for ends, extra, flat in pieces:
        for field, height in ((up, extra), (down, -extra)):
            if height.max() > 0:
                place, away, along = _around(bare, ends, flat + height.max() * SLOPE)
                slope = np.maximum(away - flat, 0) / SLOPE
                field[place] = np.maximum(field[place], _mix(height, along) - slope)
    change = up - down

    # Beside a road its own height counts, or an embankment would bury the street next to it.
    nearest, height = np.full_like(change, SHOULDER), change.copy()
    for ends, extra, flat in pieces:
        place, away, along = _around(bare, ends, flat)
        if not change[place].any():
            continue
        gap = np.maximum(away - (flat - SHOULDER), away / 1000)  # from the edge of the road
        closer = gap < nearest[place]
        nearest[place] = np.where(closer, gap, nearest[place])
        height[place] = np.where(closer, _mix(extra, along), height[place])

    surface = bare.heights + height
    near = distance_to(solid, dug.shape, bare.west, bare.south)
    dug = np.where(near < ROAD_KEEP_OUT, 0, dug)
    return replace(bare, heights=surface), replace(bare, heights=surface - dug)


def _mix(ends: np.ndarray, along: np.ndarray) -> np.ndarray:
    return ends[0] + along * (ends[1] - ends[0])


def _around(grid: Terrain, ends: np.ndarray, reach: float):
    """The part of the grid around one straight piece, with the distance to the piece
    and the position along it, from 0 to 1."""
    size = grid.heights.shape[::-1]
    points = ends - (grid.west, grid.south)
    x0, y0 = np.clip(np.floor((points.min(axis=0) - reach) / STEP), 0, size).astype(int)
    x1, y1 = np.clip(np.ceil((points.max(axis=0) + reach) / STEP) + 1, 0, size).astype(int)
    x = np.arange(x0, x1) * STEP - points[0, 0]
    y = (np.arange(y0, y1) * STEP - points[0, 1])[:, None]
    dx, dy = points[1] - points[0]
    along = np.clip((x * dx + y * dy) / max(dx * dx + dy * dy, 1e-12), 0, 1)
    return np.s_[y0:y1, x0:x1], np.hypot(x - along * dx, y - along * dy), along


def lower_under_roads(graph: Graph, shaped: Shaped, mesh: Mesh) -> Terrain:
    """Sinks the ground a little wherever a road covers it, so it cannot show through."""
    ground = replace(shaped.ground, heights=shaped.ground.heights.copy())
    covered = np.zeros(ground.heights.shape, dtype=bool)
    for edge, track in zip(graph.edges, shaped.tracks, strict=True):
        # Every corner of a grid square that the road touches, rounded corners included.
        reach = edge.half_width + edge.side[1] + 2 * STEP
        for run in track.runs(False):
            for i in range(len(run) - 1):
                place, away, _ = _around(ground, run[i : i + 2, :2], reach)
                covered[place] |= away < reach
    ground.heights[covered] -= SINK

    # Beside a steep embankment that is not enough, so what still sticks out goes deeper.
    x, y, z = surface_samples(mesh)
    column = ((x - ground.west) // STEP).astype(int)
    row = ((y - ground.south) // STEP).astype(int)
    for _ in range(5):
        above = ground.at(x, y) - z
        out = above > -MARGIN
        if not out.any():
            break
        for i in (0, 1):
            for j in (0, 1):
                deeper = np.zeros_like(ground.heights)
                np.maximum.at(deeper, (row[out] + i, column[out] + j), above[out] + 2 * MARGIN)
                ground.heights[:] -= deeper / 2
    return replace(ground, heights=np.round(ground.heights, 2).astype(np.float32))


def surface_samples(mesh: Mesh) -> np.ndarray:
    """Seven points on every triangle that one can stand on, as rows of x, y and height."""
    parts = []
    for material in ("asphalt", "sidewalk", "verge"):
        corners = mesh.of(material)
        a, b = corners[:, 1, :2] - corners[:, 0, :2], corners[:, 2, :2] - corners[:, 0, :2]
        level = corners[np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) > 1e-6]  # not the walls
        for weights in (
            (1, 1, 1),
            (1, 1, 0),
            (0, 1, 1),
            (1, 0, 1),
            (4, 1, 1),
            (1, 4, 1),
            (1, 1, 4),
        ):
            parts.append(np.einsum("nij,i->jn", level, np.array(weights) / sum(weights)))
    return np.concatenate(parts, axis=1)
