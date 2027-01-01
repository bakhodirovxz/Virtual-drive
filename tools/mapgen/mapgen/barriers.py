"""Concrete blocks between the two halves of a main road, and lift gates at entrances."""

import numpy as np
import shapely

from mapgen.area import Area
from mapgen.graph import Graph
from mapgen.houses import Textured, boxes
from mapgen.osm import OsmData
from mapgen.profile import Shaped
from mapgen.terrain import Terrain

BLOCKS = ("block", "jersey_barrier")
HIGH, HALF_THICK = 0.8, 0.22  # metres
PIECE = 6.0  # metres, so that the blocks follow the road up and down
ON_LANE = 0.7  # this far inside the kerb is still the edge of a road
GATE_ARM = 4.0


def blocks(
    mesh: Textured, area: Area, osm: OsmData, graph: Graph, shaped: Shaped, closed: list
) -> list[shapely.LineString]:
    """Draws the blocks that OSM knows, with an opening where a road crosses them."""
    lines = [
        area.to_local(p.geometry)
        for p in sorted(osm.places, key=lambda p: p.id)
        if p.tags.get("barrier") in BLOCKS and p.geometry.geom_type == "LineString"
    ]
    window = area.to_local(shapely.box(*area.bbox))
    roads = [shapely.LineString(track.points[:, :2]) for track in shaped.tracks]
    tree, stop = shapely.STRtree(roads), shapely.STRtree(closed) if closed else None
    built = []
    for line in lines:
        gaps = []
        for n in tree.query(line, predicate="dwithin", distance=12):
            half = graph.edges[n].half_width
            crosses = roads[n].distance(line) < 0.5
            gaps.append(roads[n].buffer(half + 1 if crosses else half - ON_LANE, cap_style="flat"))
        if stop is not None:
            gaps += [stop.geometries[n] for n in stop.query(line)]
        rest = shapely.intersection(line, window) - shapely.union_all(gaps or [shapely.Point()])
        if rest.is_empty:
            continue
        for part in shapely.get_parts(shapely.line_merge(rest)):
            if part.geom_type == "LineString" and part.length > 2:
                built.append(part)
    if built:
        pieces = [shapely.get_coordinates(shapely.segmentize(line, PIECE)) for line in built]
        a = np.concatenate([p[:-1] for p in pieces])
        b = np.concatenate([p[1:] for p in pieces])
        length = np.maximum(np.linalg.norm(b - a, axis=1), 1e-6)
        middle = (a + b) / 2
        up = shaped.surface.at(middle[:, 0], middle[:, 1]).astype(float)
        ahead = (b - a) / length[:, None]
        boxes(
            mesh, middle, ahead, length / 2, HALF_THICK, -HALF_THICK, up - 0.4, up + HIGH,
            "concrete", (214, 212, 204), u=length / 2.5,
        )  # fmt: skip
    return built


def lift_gates(detail: Textured, area: Area, osm: OsmData, shaped: Shaped, ground: Terrain) -> int:
    """A post with a red and white arm, which stands open. `direction` is the way through it,
    in degrees from north; without it, that of the nearest road."""
    lines = [shapely.LineString(track.points[:, :2]) for track in shaped.tracks]
    tree = shapely.STRtree(lines)
    count = 0
    window = area.to_local(shapely.box(*area.bbox))
    for place in sorted(osm.places, key=lambda p: p.id):
        if place.tags.get("barrier") != "lift_gate" or place.geometry.geom_type != "Point":
            continue
        at = area.to_local(place.geometry)
        if not window.contains(at):
            continue
        if place.tags.get("direction", "").isdigit():
            angle = np.radians(90 - int(place.tags["direction"]))
            ahead = np.array([np.cos(angle), np.sin(angle)])
        else:
            near = tree.query_nearest(at, max_distance=15, all_matches=False)
            if len(near) == 0:
                continue
            line = lines[near[0]]
            s = line.project(at)
            a, b = line.interpolate(max(0, s - 1)), line.interpolate(min(line.length, s + 1))
            ahead = np.array([b.x - a.x, b.y - a.y]) / max(a.distance(b), 1e-9)
        across = np.array([ahead[1], -ahead[0]])
        foot = np.array([at.x, at.y]) + across * (GATE_ARM / 2 + 0.4)
        up = float(ground.at(foot[:1], foot[1:])[0])
        boxes(
            detail,
            foot[None],
            across[None],
            0.18,
            0.15,
            -0.15,
            up,
            up + 1.1,
            "plain",
            (212, 120, 40),
        )
        # The arm points up and a little over the road, in short pieces of two colours.
        steps = np.arange(8)
        middle = foot - across * (0.05 + steps * 0.17)[:, None]
        low = up + 1.0 + steps * 0.47
        colours = np.where(steps[:, None] % 2 == 0, (206, 40, 36), (238, 238, 234))
        turn = np.tile(across, (len(steps), 1))
        boxes(detail, middle, turn, 0.11, 0.04, -0.04, low, low + 0.5, "plain", colours)
        count += 1
    return count
