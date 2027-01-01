"""Railway tracks: a bed of stones, sleepers, rails, and the poles and wire over the main line."""

import numpy as np
import shapely
import shapely.ops
from scipy import ndimage

from mapgen.area import Area
from mapgen.houses import Textured
from mapgen.mesh import Mesh, squares
from mapgen.osm import OsmData
from mapgen.streets import Plan
from mapgen.terrain import Terrain

STATION = 5.0  # metres between the points where the height is taken
BED = 0.25  # height of the stones over the ground
TOP, FOOT = 1.6, 2.6  # half widths of the bed
GAUGE = 1.52
SLEEPERS = 0.9  # metres between two. Real ones are closer, which nobody can count at speed
RAIL_HIGH, RAIL_WIDE = 0.16, 0.08
RAMP = 25.0  # metres over which a track comes down to a level crossing
MASTS, MAST_AWAY, WIRE_HIGH = 55.0, 2.9, 5.9


class Tracks:
    def __init__(self) -> None:
        self.mesh = Mesh()
        self.masts: list[tuple[float, float, float]] = []  # east, north, direction to the track
        self.wires: list[np.ndarray] = []


def build(area: Area, osm: OsmData, plan: Plan, ground: Terrain) -> Tracks:
    """Draws every track inside the area. On a road only the rails are left."""
    window = shapely.box(*area.local_bounds)
    result = Tracks()
    roads = shapely.STRtree(squares(plan.asphalt))
    for wired in (True, False):
        lines = [
            area.to_local(w.geometry)
            for w in sorted(osm.lines, key=lambda w: w.id)
            if w.tags.get("railway") == "rail"
            and (w.tags.get("electrified") == "contact_line") is wired
        ]
        if not lines:
            continue
        joined = shapely.line_merge(shapely.union_all(lines) & window)
        for line in sorted(shapely.get_parts(joined), key=lambda p: p.wkb):
            if line.geom_type == "LineString" and line.length > 2 * STATION:
                _track(result, line, roads, ground, wired)
    return result


def _track(result: Tracks, line, roads: shapely.STRtree, ground: Terrain, wired: bool) -> None:
    along = np.linspace(0, line.length, max(3, round(line.length / STATION) + 1))
    middle = _at(line, along)
    bare = ground.at(middle[:, 0], middle[:, 1]).astype(float)
    away = np.full(len(along), np.inf)
    if len(roads.geometries):
        (number, _), far = roads.query_nearest(
            shapely.points(middle), max_distance=RAMP + 2, return_distance=True, all_matches=False
        )
        away[number] = far
    # Trains need an even track: small bumps and the cuts of canals are filled up. At both ends
    # and on a road it lies on the ground, so that it meets the next track and the asphalt.
    even = ndimage.uniform_filter1d(ndimage.median_filter(bare, 9, mode="nearest"), 11)
    free = np.clip((away - 1.0) / RAMP, 0, 1)
    free = np.minimum(free, np.minimum(along, line.length - along) / RAMP).clip(0, 1)
    up = bare + (np.maximum(even, bare) + BED - bare) * free
    left = _left(middle)
    on_road = away < 0.6
    open_ = ~(on_road[:-1] | on_road[1:])

    def row(offset: float, height) -> np.ndarray:
        return np.column_stack([middle + left * offset, height])

    low = bare - 0.4
    rows = [row(FOOT, low), row(TOP, up), row(-TOP, up), row(-FOOT, low)]
    for one, two in zip(rows[:-1], rows[1:], strict=True):
        _strip(result.mesh, one, two, open_, "ballast")
    everywhere = np.ones(len(along) - 1, bool)
    for side in (GAUGE / 2, -GAUGE / 2):
        high = up + np.where(on_road, 0.03, RAIL_HIGH)
        a, b = row(side + RAIL_WIDE / 2, high), row(side - RAIL_WIDE / 2, high)
        _strip(result.mesh, a, b, everywhere, "rail")
        _strip(result.mesh, row(side + RAIL_WIDE / 2, up - 0.05), a, open_, "rail")
        _strip(result.mesh, b, row(side - RAIL_WIDE / 2, up - 0.05), open_, "rail")

    at = np.arange(SLEEPERS / 2, line.length, SLEEPERS)
    piece = np.clip(np.searchsorted(along, at) - 1, 0, len(open_) - 1)
    at, piece = at[open_[piece]], piece[open_[piece]]
    here = np.column_stack([np.interp(at, along, middle[:, i]) for i in (0, 1)])
    height = np.interp(at, along, up) + 0.04
    ahead = middle[piece + 1] - middle[piece]
    ahead /= np.maximum(np.linalg.norm(ahead, axis=1, keepdims=True), 1e-9)
    side = np.column_stack([-ahead[:, 1], ahead[:, 0]])
    p = [
        np.column_stack([here + ahead * (a * 0.13) + side * (b * 1.3), height])
        for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))
    ]
    result.mesh.add(np.stack([p[0], p[1], p[2]], 1), "sleeper")
    result.mesh.add(np.stack([p[0], p[2], p[3]], 1), "sleeper")

    if wired:
        stations = np.arange(MASTS / 2, line.length, MASTS)
        for s in stations:
            i = min(int(np.searchsorted(along, s)), len(along) - 1)
            x, y = middle[i] - left[i] * MAST_AWAY
            result.masts.append((float(x), float(y), float(np.arctan2(left[i][1], left[i][0]))))
        if len(stations) > 1:
            points = _at(line, stations)
            result.wires.append(np.column_stack([points, np.interp(stations, along, up)]))


def _at(line, along: np.ndarray) -> np.ndarray:
    return shapely.get_coordinates(shapely.line_interpolate_point(line, along))


def _left(points: np.ndarray) -> np.ndarray:
    ahead = np.gradient(points, axis=0)
    ahead /= np.maximum(np.linalg.norm(ahead, axis=1, keepdims=True), 1e-9)
    return np.column_stack([-ahead[:, 1], ahead[:, 0]])


def _strip(mesh: Mesh, left: np.ndarray, right: np.ndarray, keep: np.ndarray, name: str) -> None:
    """A band between two rows of points, seen from above or from outside."""
    a, b, c, d = left[:-1][keep], right[:-1][keep], right[1:][keep], left[1:][keep]
    mesh.add(np.stack([a, b, c], 1), name)
    mesh.add(np.stack([a, c, d], 1), name)


def wires(mesh: Textured, tracks: Tracks) -> None:
    """The wire that the trains take their power from, and the one that carries it."""
    for points in tracks.wires:
        parts = [(WIRE_HIGH, WIRE_HIGH, 0), (WIRE_HIGH + 1.1, WIRE_HIGH + 1.1, 0.8)]
        for start, end, sag in parts:
            halves = np.linspace(0, 1, 5)
            for s, t in zip(halves[:-1], halves[1:], strict=True):
                one = points[:-1] + (points[1:] - points[:-1]) * s + (0, 0, start)
                two = points[:-1] + (points[1:] - points[:-1]) * t + (0, 0, end)
                one[:, 2] -= 4 * sag * s * (1 - s)
                two[:, 2] -= 4 * sag * t * (1 - t)
                thick = np.array([0, 0, 0.018])
                for p, q in ((one, two), (two, one)):
                    flat = np.full((len(p), 3, 2), 0.5)
                    colour = [[58, 58, 60]]
                    mesh.add(np.stack([p - thick, q - thick, q + thick], 1), flat, 0, colour, -1)
                    mesh.add(np.stack([p - thick, q + thick, p + thick], 1), flat, 0, colour, -1)
