"""Road surfaces, sidewalks, kerbs and bridges.

All surfaces on the ground come from one drawing: the outlines are merged into a single set
of lines, and every surface is made of the areas between them. Neighbours therefore share
their corner points, and gaps or overlaps cannot appear.
"""

from collections import defaultdict
from dataclasses import dataclass, replace

import numpy as np
import shapely
from scipy import ndimage

from mapgen.area import QUARTER
from mapgen.graph import ROAD_RULES, Graph
from mapgen.mesh import Mesh, triangulate
from mapgen.profile import Shaped, Track

GRID = 0.01  # metres
CORNER = 4.0  # metres, radius of the kerb at a junction
KERB = 0.15
SKIRT = 0.5  # how far the outer edge reaches into the ground
DETAIL = 8.0  # metres between points along an outline, so the surface follows the ground
SMALLEST_ISLAND = 6.0  # m²
DECK_SIDE = {"sidewalk": 1.5, "verge": 0.5}
PARAPET = (0.25, 1.0)  # thickness, height
PILLAR_EVERY = 25.0
PILLAR_SIZE = 1.2
PILLAR_FROM = 3.5  # metres of free height
TRACK_ROOM = 3.5  # no pillar this close to what passes below
STRIPS = {"cap_style": "flat", "join_style": "round", "quad_segs": 4}


@dataclass(frozen=True)
class Plan:
    """Outlines of everything that lies on the ground, without overlaps."""

    asphalt: shapely.Geometry
    sidewalk: shapely.Geometry
    verge: shapely.Geometry


def build(graph: Graph, shaped: Shaped) -> tuple[Mesh, Plan]:
    """Everything in full detail, and the outlines that later steps need."""
    mesh = Mesh()
    plan = draw(graph, shaped.tracks)
    _lay(mesh, plan, shaped)
    _bridges(mesh, graph, shaped)
    return mesh, plan


def light(plan: Plan, shaped: Shaped, every: float, loss: float, up: float = 0.0) -> Mesh:
    """The same surfaces with fewer corners, without kerbs. Outlines move by about `loss`
    metres, and neighbours still share them. `every` is the size of the squares it is cut in."""
    mesh = Mesh()
    faces, kinds = _faces(plan, every, None)
    if len(faces) == 0:
        return mesh
    faces = shapely.coverage_simplify(faces, loss)
    faces = shapely.segmentize(faces, 4 * DETAIL)
    whole = ~shapely.is_empty(faces)
    flat, owner = triangulate(faces[whole])
    kinds = kinds[whole][owner]
    raised = np.array([0, KERB, 0]) + up
    for number, name in enumerate(("asphalt", "sidewalk", "verge")):
        corners = flat[kinds == number]
        height = shaped.surface.at(corners[..., 0].ravel(), corners[..., 1].ravel())
        height = height.reshape(-1, 3, 1) + raised[number]
        mesh.add(np.concatenate([corners, height], axis=-1), name)
    return mesh


def bridges(graph: Graph, shaped: Shaped) -> Mesh:
    mesh = Mesh()
    _bridges(mesh, graph, shaped)
    return mesh


def _line(run: np.ndarray) -> shapely.LineString:
    return shapely.LineString(run[:, :2])


def draw(graph: Graph, tracks: list[Track]) -> Plan:
    strips, sides = [], defaultdict(list)
    ends = defaultdict(list)
    for edge, track in zip(graph.edges, tracks, strict=True):
        half, (kind, width) = edge.half_width, edge.side
        for run in track.runs(False):
            strips.append(_line(run).buffer(half, **STRIPS))
            sides[kind].append(_line(run).buffer(half + width, **STRIPS))
        for node, deck in ((edge.start, track.deck[0]), (edge.end, track.deck[-1])):
            if not deck:
                ends[node].append((half, kind, width))

    joints, corners = [], []
    for node, meeting in sorted(ends.items()):
        if len(meeting) < 2:
            continue
        # Flat strip ends leave a wedge open in a bend. A disc as wide as the second widest
        # road closes it and never sticks out past the widest one.
        half = sorted(h for h, _, _ in meeting)[-2]
        point = shapely.Point(graph.nodes[node, :2])
        joints.append(point.buffer(half, quad_segs=8))
        for kind in ("sidewalk", "verge"):
            reach = sorted(h + w for h, k, w in meeting if k == kind)
            if len(reach) > 1:
                sides[kind].append(point.buffer(reach[-2], quad_segs=8))
        if len(meeting) > 2:
            corners.append((point.buffer(half + 2 * CORNER), [k for _, k, _ in meeting]))

    asphalt = _merge([*strips, *joints])
    # Growing and shrinking rounds inner corners. Only near junctions, or it would also
    # fill the strip between the two halves of a wide road.
    rounded = asphalt.buffer(CORNER, quad_segs=6).buffer(-CORNER, quad_segs=6)
    near = shapely.union_all([disc for disc, _ in corners]) if corners else shapely.Point()
    asphalt = _merge([asphalt, rounded & near])
    asphalt = _fill_small_holes(asphalt)

    walk_width = max(
        (edge.side[1] for edge in graph.edges if edge.side[0] == "sidewalk"), default=0
    )
    walked = [disc for disc, kinds in corners if kinds.count("sidewalk") > 1]
    if walked:  # the sidewalk follows the rounded corner at its full width
        zone = shapely.union_all(walked)
        sides["sidewalk"].append((asphalt & zone).buffer(walk_width, quad_segs=6) & zone)
    sidewalk = _merge(sides["sidewalk"])
    sidewalk = shapely.difference(sidewalk, asphalt, grid_size=GRID)
    verge = _merge(sides["verge"])
    verge = shapely.difference(verge, _merge([asphalt, sidewalk]), grid_size=GRID)
    return Plan(asphalt, sidewalk, verge)


def _merge(shapes: list[shapely.Geometry]) -> shapely.Geometry:
    """Union on a centimetre grid. Rounding afterwards is ten times faster than during."""
    return shapely.set_precision(shapely.union_all(shapes), GRID)


def _fill_small_holes(shape: shapely.Geometry) -> shapely.Geometry:
    kept = []
    for part in shapely.get_parts(shape):
        if part.geom_type == "Polygon":
            holes = [r for r in part.interiors if shapely.Polygon(r).area >= SMALLEST_ISLAND]
            kept.append(shapely.Polygon(part.exterior, holes))
    return shapely.multipolygons(kept) if kept else shapely.Polygon()


def _faces(
    plan: Plan, every: float = QUARTER, detail: float | None = DETAIL
) -> tuple[np.ndarray, np.ndarray]:
    """The areas between all outlines, and which surface each one is. They are also cut at
    the borders of the pieces that are drawn on their own, `every` metres."""
    surfaces = [plan.asphalt, plan.sidewalk, plan.verge]
    lines = [shapely.boundary(s) for s in surfaces if not s.is_empty]
    if not lines:
        return np.array([]), np.array([], dtype=int)
    west, south, east, north = shapely.total_bounds(np.array(lines))
    lines += [
        shapely.LineString([(x, south - 1), (x, north + 1)])
        for x in np.arange(np.ceil(west / every), east / every) * every
    ]
    lines += [
        shapely.LineString([(west - 1, y), (east + 1, y)])
        for y in np.arange(np.ceil(south / every), north / every) * every
    ]
    drawing = shapely.get_parts(shapely.union_all(lines, grid_size=GRID))
    if detail:
        drawing = shapely.segmentize(drawing, detail)
    faces = shapely.get_parts(shapely.polygonize(drawing))
    kinds = np.full(len(faces), -1)
    tree = shapely.STRtree(shapely.point_on_surface(faces))
    for number, surface in enumerate(surfaces):
        for part in shapely.get_parts(surface):
            shapely.prepare(part)
            kinds[tree.query(part, predicate="contains")] = number
    return faces[kinds >= 0], kinds[kinds >= 0]


def _lay(mesh: Mesh, plan: Plan, shaped: Shaped) -> None:
    faces, kinds = _faces(plan)
    if len(faces) == 0:
        return
    names = ("asphalt", "sidewalk", "verge")
    raised = np.array([0, KERB, 0])

    def height(points: np.ndarray) -> np.ndarray:
        return shaped.surface.at(points[..., 0].ravel(), points[..., 1].ravel()).reshape(
            points.shape[:-1]
        )

    flat, owner = triangulate(faces)
    for number, name in enumerate(names):
        corners = flat[kinds[owner] == number]
        up = height(corners) + raised[number]
        mesh.add(np.concatenate([corners, up[..., None]], axis=-1), name)

    # Each piece of outline has a surface on one side or on both.
    rings, ring_owner = shapely.get_rings(shapely.orient_polygons(faces), return_index=True)
    points, ring_of = shapely.get_coordinates(rings, return_index=True)
    follows = ring_of[1:] == ring_of[:-1]
    pieces = np.stack([points[:-1][follows], points[1:][follows]], axis=1)
    side = kinds[ring_owner[ring_of[:-1][follows]]]
    sides_of: dict[tuple, list[int]] = defaultdict(list)
    for number, (a, b) in enumerate(pieces.tolist()):
        sides_of[(*a, *b) if a < b else (*b, *a)].append(number)
    # Outer rings run counter-clockwise, so the surface is on the left and the outside,
    # which a wall must face, on the right.
    kerbs, skirts = [], defaultdict(list)
    for numbers in sides_of.values():
        if len(numbers) == 1:
            skirts[side[numbers[0]]].append(numbers[0])
        elif raised[side[numbers[0]]] != raised[side[numbers[1]]]:
            kerbs.append(max(numbers, key=lambda n: raised[side[n]]))

    # Where a steep bank starts right beside the road, the edge goes all the way down.
    valley = replace(shaped.ground, heights=ndimage.minimum_filter(shaped.ground.heights, size=3))

    def lowest(ends: np.ndarray) -> np.ndarray:
        floor = valley.at(ends[..., 0].ravel(), ends[..., 1].ravel()).reshape(ends.shape[:-1])
        return np.minimum(floor - height(ends), 0)[..., None] - SKIRT

    def wall(numbers: list[int], low: float | np.ndarray, high: float, material: str) -> None:
        ends = pieces[numbers]
        ground = height(ends)[..., None]
        mesh.walls(
            np.concatenate([ends, ground + low], axis=-1),
            np.concatenate([ends, ground + high], axis=-1),
            material,
        )

    if kerbs:
        wall(kerbs, 0, KERB, "kerb")
    for kind, numbers in sorted(skirts.items()):
        name = "kerb" if names[kind] == "sidewalk" else names[kind]
        wall(numbers, lowest(pieces[numbers]), raised[kind], name)


def _bridges(mesh: Mesh, graph: Graph, shaped: Shaped) -> None:
    runs = [
        (edge, run)
        for edge, track in zip(graph.edges, shaped.tracks, strict=True)
        for run in track.runs(True)
    ]
    if not runs:
        return
    roads = [_line(run).buffer(edge.half_width, **STRIPS) for edge, run in runs]
    wide = [
        _line(run).buffer(edge.half_width + DECK_SIDE[edge.side[0]], **STRIPS) for edge, run in runs
    ]
    centres = np.array([_line(run) for _, run in runs])
    asphalt = _merge(roads)
    whole = _merge(wide)
    walk = shapely.difference(whole, asphalt, grid_size=GRID)
    thickness = ROAD_RULES["bridges"]["deck"]
    tree = shapely.STRtree(centres)
    lengths = [np.r_[0, np.cumsum(np.hypot(*np.diff(r[:, :2], axis=0).T))] for _, r in runs]

    def height(points: np.ndarray) -> np.ndarray:
        flat = shapely.points(points.reshape(-1, 2))
        nearest = tree.query_nearest(flat, all_matches=False)[1]
        along = shapely.line_locate_point(centres[nearest], flat)
        up = [
            np.interp(s, lengths[n], runs[n][1][:, 2]) for s, n in zip(along, nearest, strict=True)
        ]
        return np.array(up).reshape(points.shape[:-1])

    empty = shapely.Polygon()
    faces, kinds = _faces(Plan(asphalt, walk, empty))
    flat, owner = triangulate(faces)
    up = height(flat)[..., None]
    for number, name, lift in ((0, "asphalt", 0), (1, "concrete", KERB)):
        chosen = kinds[owner] == number
        mesh.add(np.concatenate([flat[chosen], up[chosen] + lift], axis=-1), name)
    mesh.add(np.concatenate([flat, up - thickness], axis=-1)[:, ::-1], "concrete")

    def wall(line: shapely.Geometry, low: float, high: float, flip: bool = False) -> None:
        for part in shapely.get_parts(shapely.segmentize(line, DETAIL)):
            points = shapely.get_coordinates(part)[:: -1 if flip else 1]
            ends = np.stack([points[:-1], points[1:]], axis=1)
            level = height(ends)[..., None]
            mesh.walls(
                np.concatenate([ends, level + low], axis=-1),
                np.concatenate([ends, level + high], axis=-1),
                "concrete",
            )

    thick, tall = PARAPET
    # The parapet is open only where the road goes on. Roads below must not open it.
    touching = shapely.union_all(
        [_cap(run, at, edge.half_width + 2) for edge, run in runs for at in (0, -1)]
    )
    for part in shapely.get_parts(shapely.orient_polygons(whole)):
        for ring in shapely.get_rings(part):
            wall(ring, -thickness, KERB)
            edge = shapely.line_merge(shapely.difference(ring, touching))
            wall(edge, KERB, KERB + tall)
            inner = shapely.offset_curve(edge, thick, join_style="mitre")
            wall(inner, KERB, KERB + tall, flip=True)
            for outside in shapely.get_parts(edge):
                _rail_top(mesh, outside, thick, height, KERB + tall)
    for part in shapely.get_parts(shapely.orient_polygons(asphalt)):
        for ring in shapely.get_rings(part):  # the raised side is outside the road
            wall(shapely.difference(ring, touching), 0, KERB, flip=True)
    _pillars(mesh, graph, shaped, thickness)


def _cap(run: np.ndarray, at: int, half: float) -> shapely.Geometry:
    """A thin box across the first (0) or last (-1) point of a road."""
    here, beside = run[at, :2], run[1 if at == 0 else -2, :2]
    ahead = (beside - here) / np.linalg.norm(beside - here)
    across = np.array([-ahead[1], ahead[0]]) * half
    return shapely.LineString([here - across, here + across]).buffer(0.1, cap_style="flat")


def _rail_top(mesh: Mesh, line: shapely.LineString, thick: float, height, up: float) -> None:
    strip = line.buffer(thick, single_sided=True, cap_style="flat", join_style="mitre")
    parts = [p for p in shapely.get_parts(strip) if p.geom_type == "Polygon" and p.area > GRID]
    if parts:
        flat, _ = triangulate(shapely.segmentize(np.array(parts), DETAIL))
        mesh.add(np.concatenate([flat, height(flat)[..., None] + up], axis=-1), "concrete")


def _pillars(mesh: Mesh, graph: Graph, shaped: Shaped, thickness: float) -> None:
    below = defaultdict(list)
    for crossing in shaped.crossings:
        width = 0 if crossing.lower is None else graph.edges[crossing.lower].half_width
        below[crossing.upper].append((crossing.at, width + TRACK_ROOM))
    for number, (edge, track) in enumerate(zip(graph.edges, shaped.tracks, strict=True)):
        if not track.deck.any():
            continue
        for s in np.arange(PILLAR_EVERY / 2, track.along[-1], PILLAR_EVERY):
            x, y, top = (np.interp(s, track.along, track.points[:, i]) for i in range(3))
            ground = shaped.ground.at([x], [y])[0]
            blocked = any(abs(s - at) < room for at, room in below[number])
            if blocked or top - thickness - ground < PILLAR_FROM:
                continue
            i = min(np.searchsorted(track.along, s, side="right"), len(track.along) - 1)
            ahead = track.points[i, :2] - track.points[i - 1, :2]
            ahead /= np.linalg.norm(ahead)
            across = np.array([-ahead[1], ahead[0]])
            wide = edge.half_width - 0.5
            foot = np.array(
                [
                    (x, y) + a * ahead * PILLAR_SIZE / 2 + b * across * wide
                    for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))
                ]
            )
            ends = np.stack([foot, np.roll(foot, -1, axis=0)], axis=1)
            low = np.concatenate([ends, np.full((4, 2, 1), ground - 1)], axis=-1)
            high = np.concatenate([ends, np.full((4, 2, 1), top - thickness)], axis=-1)
            mesh.walls(low, high, "concrete")
