"""Painted lines: centre and lane lines, edge lines, stop lines and zebra crossings."""

from collections import defaultdict

import numpy as np
import shapely
import shapely.ops

from mapgen.graph import ROAD_RULES, RULES, Edge, Graph, NodeFlag
from mapgen.mesh import Mesh
from mapgen.profile import Shaped, Track
from mapgen.streets import CORNER

PAINT = ROAD_RULES["markings"]
ABOVE = 0.02  # metres over the road
LOOK = 40.0  # a junction never reaches further than this along a road
EDGE_IN = 0.25  # from the kerb to the edge line
DOUBLE_GAP = 0.12
SHORTEST = 12.0  # metres. Shorter pieces lie inside a large junction, where nothing is painted
STOP_BEFORE = 1.0
DETAIL = 5.0


def build(mesh: Mesh, graph: Graph, shaped: Shaped) -> list[tuple[float, float, float]]:
    """Paints everything. Returns where drivers stop for a light: a point beside the right
    kerb and the direction of travel there."""
    stops = []
    ends = defaultdict(list)
    for number, edge in enumerate(graph.edges):
        ends[edge.start].append((number, False))
        ends[edge.end].append((number, True))
    lines = [shapely.LineString(track.points[:, :2]) for track in shaped.tracks]
    flags = graph.node_flags

    for number, (edge, track) in enumerate(zip(graph.edges, shaped.tracks, strict=True)):
        if not RULES[edge.road_class]["marked"]:
            continue
        length = track.along[-1]
        # Small streets and driveways do not interrupt the lines of a main road.
        start = junction_reach(graph, lines, ends[edge.start], (number, False), True)
        stop = length - junction_reach(graph, lines, ends[edge.end], (number, True), True)
        zebra = PAINT["zebra_length"] / 2
        for node, at_end in ((edge.start, False), (edge.end, True)):
            if flags[node] & NodeFlag.CROSSING and len(ends[node]) == 2:
                if at_end:
                    stop = min(stop, length - zebra - STOP_BEFORE)
                else:
                    start = max(start, zebra + STOP_BEFORE)
        for at_end in (False, True):
            node = edge.end if at_end else edge.start
            if edge.backward == 0 and not at_end or edge.forward == 0 and at_end:
                continue  # nobody drives towards this end
            if not _stops_here(graph, ends, lines, number, at_end):
                continue
            reach = junction_reach(graph, lines, ends[node], (number, at_end), False)
            if flags[node] & NodeFlag.CROSSING and len(ends[node]) == 2:
                reach = zebra
            else:
                reach += CORNER  # behind the rounded kerb, where people cross
            reach += STOP_BEFORE
            deep = PAINT["stop_line_width"]
            if length < 2 * reach + 10:
                continue  # between the two halves of a wide road
            a = length - reach - deep if at_end else reach
            lanes = edge.forward if at_end else edge.backward
            width = lanes * RULES[edge.road_class]["lane_width"]
            kerb = edge.half_width - RULES[edge.road_class]["shoulder"]
            # Traffic keeps right: towards the end that is the right of the line.
            middle = -(kerb - width / 2) if at_end else kerb - width / 2
            _ribbon(mesh, shaped, track, a, a + deep, middle, width)
            stops.append(beside(track, a, -1 if at_end else 1, edge.half_width + 0.6))
            if at_end:
                stop = min(stop, a)
            else:
                start = max(start, a + deep)
        _lane_lines(mesh, shaped, edge, track, start, stop)

    for node, flag in enumerate(flags):
        if flag & NodeFlag.CROSSING and len(ends[node]) == 2:
            _zebra(mesh, graph, shaped, ends[node])
    return stops


def beside(track: Track, at: float, side: int, away: float) -> tuple[float, float, float]:
    """A point left (1) or right (-1) of the road, for traffic that has it on its right."""
    i = min(int(np.searchsorted(track.along, at, side="right")), len(track.along) - 1)
    ahead = track.points[i, :2] - track.points[i - 1, :2]
    ahead = ahead / np.linalg.norm(ahead)
    x, y = (np.interp(at, track.along, track.points[:, k]) for k in (0, 1))
    heading = np.arctan2(ahead[1], ahead[0]) + (0 if side == -1 else np.pi)
    return float(x - ahead[1] * side * away), float(y + ahead[0] * side * away), float(heading)


def _stops_here(graph: Graph, ends, lines, number: int, at_end: bool) -> bool:
    """Whether traffic stops at this end for a light.

    Lights are drawn on the junction itself or a little before it. In the second case only
    the traffic that is on its way to the junction stops.
    """
    edge = graph.edges[number]
    node = edge.end if at_end else edge.start
    if not graph.node_flags[node] & NodeFlag.SIGNALS:
        return False
    if len(ends[node]) > 2:
        return True
    onward = [lines[n].length for n, e in ends[node] if (n, e) != (number, at_end)]
    return bool(onward) and onward[0] < lines[number].length


def junction_reach(graph: Graph, lines, meeting, me: tuple[int, bool], marked_only: bool) -> float:
    """How far along a road, from its end, other roads of the junction cover it."""
    number, at_end = me
    others = [
        (n, e)
        for n, e in meeting
        if (n, e) != me and (not marked_only or RULES[graph.edges[n].road_class]["marked"])
    ]
    if len(others) < 2:
        return 0.0
    covers = shapely.union_all(
        [
            _first_part(lines[n], e).buffer(graph.edges[n].half_width, cap_style="flat")
            for n, e in others
        ]
    )
    own = _first_part(lines[number], at_end)
    # The road is free once its whole width is outside the others.
    half = graph.edges[number].half_width
    stations = np.arange(0.5, own.length, 0.5)
    here = shapely.get_coordinates(shapely.line_interpolate_point(own, stations))
    next_ = shapely.get_coordinates(shapely.line_interpolate_point(own, stations + 0.1))
    back = shapely.get_coordinates(shapely.line_interpolate_point(own, stations - 0.1))
    ahead = next_ - back
    ahead /= np.linalg.norm(ahead, axis=1, keepdims=True)
    across = np.column_stack([-ahead[:, 1], ahead[:, 0]]) * half
    sections = shapely.linestrings(np.stack([here - across, here + across], axis=1))
    free = ~shapely.intersects(sections, covers)
    return float(stations[np.argmax(free)]) if free.any() else own.length


def _first_part(line: shapely.LineString, from_end: bool) -> shapely.LineString:
    if from_end:
        line = shapely.reverse(line)
    return shapely.ops.substring(line, 0, min(LOOK, line.length))


def _lane_lines(mesh, shaped, edge: Edge, track: Track, start: float, stop: float) -> None:
    if stop - start < SHORTEST:
        return
    rule = RULES[edge.road_class]
    wide, lanes = PAINT["line_width"], edge.forward + edge.backward
    left = lanes * rule["lane_width"] / 2
    for lane in range(1, lanes):
        offset = left - lane * rule["lane_width"]
        # Traffic comes the other way beyond the line after the backward lanes.
        if lane == edge.backward and lanes >= PAINT["double_line_from_lanes"]:
            for side in (-1, 1):
                shift = offset + side * (DOUBLE_GAP + wide) / 2
                _ribbon(mesh, shaped, track, start, stop, shift, wide)
            continue
        step = PAINT["dash"] + PAINT["gap"]
        count = max(1, round((stop - start + PAINT["gap"]) / step))
        for a in start + np.arange(count) * (stop - start + PAINT["gap"]) / count:
            _ribbon(mesh, shaped, track, a, min(a + PAINT["dash"], stop), offset, wide)
    if edge.road_class in PAINT["edge_line_classes"]:
        for offset in (edge.half_width - EDGE_IN, EDGE_IN - edge.half_width):
            _ribbon(mesh, shaped, track, start, stop, offset, wide)


def _zebra(mesh: Mesh, graph: Graph, shaped: Shaped, meeting: list[tuple[int, bool]]) -> None:
    """Stripes along the road, half on each of the two edges that meet here."""
    step = PAINT["zebra_stripe"] + PAINT["zebra_gap"]
    for number, at_end in meeting:
        edge, track = graph.edges[number], shaped.tracks[number]
        length = track.along[-1]
        half = min(PAINT["zebra_length"] / 2, length)
        a, b = (length - half, length) if at_end else (0, half)
        count = int((2 * edge.half_width - PAINT["zebra_stripe"]) // step) + 1
        for offset in (np.arange(count) - (count - 1) / 2) * step:
            _ribbon(mesh, shaped, track, a, b, offset, PAINT["zebra_stripe"])


def wear(mesh: Mesh, graph: Graph, shaped: Shaped) -> None:
    """Mended holes and manhole covers. Where they really are is not known."""
    rule = ROAD_RULES["wear"]
    for number, (edge, track) in enumerate(zip(graph.edges, shaped.tracks, strict=True)):
        length = track.along[-1]
        random = np.random.default_rng([edge.way % 2**32, number])
        half = edge.half_width - 0.3
        for _ in range(random.poisson(length / rule["patch_every"])):
            long, wide = random.uniform(0.8, 4.5), random.uniform(0.6, min(2.4, half))
            at = random.uniform(0, length)
            aside = random.uniform(-1, 1) * (half - wide / 2)
            if at + long < length:
                _ribbon(mesh, shaped, track, at, at + long, aside, wide, "patch", 0.012)
        if edge.road_class == "service":
            continue
        for at in np.arange(
            random.uniform(5, rule["manhole_every"]), length, rule["manhole_every"]
        ):
            i = min(int(np.searchsorted(track.along, at, side="right")), len(track.along) - 1)
            if track.deck[i - 1]:
                continue
            side = random.uniform(-0.6, 0.6) * half
            x, y, _ = beside(track, at, 1, side)
            square = np.array([(-1, -1), (1, -1), (1, 1), (-1, 1)]) * 0.36 + (x, y)
            up = shaped.surface.at(square[:, 0], square[:, 1]) + 0.016
            p = np.column_stack([square, up])
            mesh.add([p[[0, 1, 2]], p[[0, 2, 3]]], "manhole")


def ditches(mesh: Mesh, graph: Graph, shaped: Shaped) -> None:
    """The narrow concrete ditch for water beside many small streets, open between the gates."""
    rule = ROAD_RULES["ditch"]
    wide, lip = rule["width"], rule["lip"]
    for number, (edge, track) in enumerate(zip(graph.edges, shaped.tracks, strict=True)):
        random = np.random.default_rng([edge.way % 2**32, number, 2])
        if edge.road_class not in rule["classes"] or random.random() > rule["chance"]:
            continue
        side = -1 if random.random() < 0.5 else 1
        middle = side * (edge.half_width + edge.side[1] / 2)
        stop = track.along[-1] - rule["from_junction"]
        for a in np.arange(rule["from_junction"], stop, rule["piece"] + rule["gap"]):
            b = min(a + rule["piece"], stop)
            if b - a < 3 or _on_deck(track, a, b):
                continue
            _ribbon(mesh, shaped, track, a, b, middle, wide, "ditch", 0.02)
            for s in (-1, 1):
                offset = middle + s * (wide + lip) / 2
                _ribbon(mesh, shaped, track, a, b, offset, lip, "lip", 0.05)


def _on_deck(track: Track, a: float, b: float) -> bool:
    first, last = np.searchsorted(track.along, (a, b))
    return bool(track.deck[max(first - 1, 0) : last + 1].any())


def _ribbon(
    mesh: Mesh,
    shaped: Shaped,
    track: Track,
    a: float,
    b: float,
    offset: float,
    width: float,
    material: str = "marking",
    above: float = ABOVE,
) -> None:
    """A painted strip from a to b metres along the road, `offset` metres left of its middle."""
    if b - a < 0.05:
        return
    inside = track.along[(track.along > a + 0.05) & (track.along < b - 0.05)]
    stations = np.r_[a, inside, b]
    stations = (
        np.interp(np.linspace(0, 1, max(2, int((b - a) // DETAIL) + 2)), [0, 1], [a, b])
        if len(inside) == 0
        else stations
    )
    middle = np.column_stack([np.interp(stations, track.along, track.points[:, i]) for i in (0, 1)])
    pieces = np.diff(track.points[:, :2], axis=0) / np.diff(track.along)[:, None]
    before = np.clip(np.searchsorted(track.along, stations - 1e-6) - 1, 0, len(pieces) - 1)
    after = np.clip(
        np.searchsorted(track.along, stations + 1e-6, side="right") - 1, 0, len(pieces) - 1
    )
    ahead = pieces[before] + pieces[after]
    ahead /= np.maximum(np.linalg.norm(ahead, axis=1, keepdims=True), 1e-9)
    left = np.column_stack([-ahead[:, 1], ahead[:, 0]])
    # In a bend the strip keeps its width, as a picture frame does in its corners.
    stretch = 1 / np.maximum((ahead * pieces[before]).sum(axis=1), 0.5)
    rows = [middle + left * ((offset + s * width / 2) * stretch)[:, None] for s in (1, -1)]
    deck = track.deck[np.clip(np.searchsorted(track.along, (a + b) / 2) - 1, 0, None)]
    points = []
    for row in rows:
        on_deck = track.deck[before] | track.deck[after]
        up = shaped.surface.at(row[:, 0], row[:, 1])
        up = np.where(on_deck | deck, np.interp(stations, track.along, track.points[:, 2]), up)
        points.append(np.column_stack([row, up + above]))
    one, two = points
    mesh.add(np.stack([one[:-1], two[:-1], two[1:]], axis=1), material)
    mesh.add(np.stack([one[:-1], two[1:], one[1:]], axis=1), material)
