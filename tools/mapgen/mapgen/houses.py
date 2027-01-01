"""Walls, windows, roofs and yard walls. Style comes from the kind of building and its id."""

import hashlib
import json
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import shapely
import shapely.ops

from mapgen.buildings import Building
from mapgen.facades import SHEET, SPAN
from mapgen.graph import Graph
from mapgen.mesh import squares, triangulate
from mapgen.profile import Shaped
from mapgen.streets import Plan
from mapgen.terrain import Terrain

RULES = json.loads(
    (Path(__file__).resolve().parents[1] / "rules" / "styles.json").read_text(encoding="utf-8")
)
STYLES = RULES["styles"]
YARD = RULES["yard_wall"]
LAYER = {name: number for number, name in enumerate(SHEET)}
IN_GROUND = 0.3  # metres that walls reach below the lowest ground beside them
SHORT_WALL = 1.5  # no window on a wall shorter than this
OVERHANG = 0.35
PITCH = 0.45  # height of a roof for each metre inwards
HIGHEST_ROOF = 2.4
ROOF_TILE = 3.0  # metres covered by one roof texture
FRONT_REACH = 30.0  # a wall faces a street that is at most this far away
WALL_THICK = 0.25
SHORTEST_YARD_WALL = 2.0


@dataclass
class Textured:
    """Triangles with a texture layer and a colour for each."""

    corners: list[np.ndarray] = field(default_factory=list)  # [n, 3, 3] east, north, up
    uvs: list[np.ndarray] = field(default_factory=list)  # [n, 3, 2]
    layers: list[np.ndarray] = field(default_factory=list)
    tints: list[np.ndarray] = field(default_factory=list)  # [n, 3, 3] RGB of each corner
    owners: list[np.ndarray] = field(default_factory=list)  # building number, -1 for yard walls

    def add(self, corners, uvs, layers, tints, owners) -> None:
        """uvs count windows and floors, or whole textures. Tints are one colour for all, one
        for each triangle, or one for each corner."""
        if len(corners):
            n = len(corners)
            layers = np.broadcast_to(layers, n).astype(np.uint8)
            tints = np.asarray(tints, float)
            if tints.ndim == 2:
                tints = tints[:, None]
            self.corners.append(np.asarray(corners, float))
            self.uvs.append(np.asarray(uvs, float) * SPAN[layers][:, None, None])
            self.layers.append(layers)
            self.tints.append(np.broadcast_to(tints, (n, 3, 3)).clip(0, 255).astype(np.uint8))
            self.owners.append(np.broadcast_to(owners, n).astype(np.int32))

    def quads(self, start, end, low, high, u, v, layers, tints, owners, foot=1.0) -> None:
        """Upright rectangles seen from the right of start to end. u and v are [n, 2].
        foot is the brightness of the lower edge: little light reaches the corner with the
        ground."""
        if len(start) == 0:
            return
        top = np.broadcast_to(np.asarray(tints, float), (len(start), 3))
        under = top * foot

        def corner(at, up):
            return np.column_stack([at, up])

        a, b, c, d = corner(start, low), corner(end, low), corner(end, high), corner(start, high)
        ta, tb = np.column_stack([u[:, 0], v[:, 0]]), np.column_stack([u[:, 1], v[:, 0]])
        tc, td = np.column_stack([u[:, 1], v[:, 1]]), np.column_stack([u[:, 0], v[:, 1]])
        self.add(
            np.stack([a, b, c], 1),
            np.stack([ta, tb, tc], 1),
            layers,
            np.stack([under, under, top], 1),
            owners,
        )
        self.add(
            np.stack([a, c, d], 1),
            np.stack([ta, tc, td], 1),
            layers,
            np.stack([under, top, top], 1),
            owners,
        )

    def joined(self) -> dict[str, np.ndarray]:
        return {
            name: np.concatenate(getattr(self, name))
            for name in ("corners", "uvs", "layers", "tints", "owners")
        }


def joined(*meshes: Textured) -> Textured:
    """All triangles of several meshes."""
    result = Textured()
    for mesh in meshes:
        for name in ("corners", "uvs", "layers", "tints", "owners"):
            getattr(result, name).extend(getattr(mesh, name))
    return result


@dataclass
class Walls:
    """One row for each wall, for the details that are fixed to it."""

    start: np.ndarray
    end: np.ndarray
    owner: np.ndarray
    ring: np.ndarray  # walls of one ring follow each other
    plain: np.ndarray  # no windows: too short, or against the next house
    shop: np.ndarray  # has a shop window
    bays: np.ndarray
    floors: np.ndarray
    step: np.ndarray  # height of a floor
    foot: np.ndarray
    top: np.ndarray
    styles: list[str]  # of each building
    tints: np.ndarray  # of each building
    gables: list[tuple]  # corners, top, rise, roof colour and building of every ridged roof


def pick(key: str, choices: list, salt: str = "") -> object:
    """The same id always gets the same choice, on every machine and in every build."""
    digest = hashlib.sha256(f"{salt}/{key}".encode()).digest()
    return choices[int.from_bytes(digest[:4], "little") % len(choices)]


def style_of(building: Building) -> str:
    if building.style:
        return building.style
    if building.kind == "apartments":
        levels = round(building.height / 3)
        steps = RULES["apartments_by_levels"]
        styles = next(s["styles"] for s in steps if levels < s.get("below", np.inf))
    else:
        styles = RULES["by_kind"][building.kind]
        large = RULES["large"].get(building.kind)
        if large and building.polygon.area >= large["from_m2"]:
            styles = large["styles"]
    return pick(building.id, styles, "style")


def rgb(text: str) -> tuple[int, int, int]:
    return tuple(bytes.fromhex(text.removeprefix("#")))


def build(
    buildings: list[Building], graph: Graph, shaped: Shaped, ground: Terrain
) -> tuple[Textured, Walls]:
    mesh = Textured()
    if not buildings:
        empty = np.zeros(0)
        points, whole, no = np.zeros((0, 2)), empty.astype(int), empty.astype(bool)
        rows = (whole, whole, no, no, *[empty] * 5)
        return mesh, Walls(points, points, *rows, [], np.zeros((0, 3)), [])
    shapes = shapely.orient_polygons(np.array([b.polygon for b in buildings]))
    styles = [style_of(b) for b in buildings]
    tints = np.array(
        [
            rgb(pick(b.id, STYLES[s]["tints"], "tint"))
            for b, s in zip(buildings, styles, strict=True)
        ]
    )
    start, end, owner, ring = _walls(shapes)
    low, high = _stand(start, owner, len(shapes), ground)
    base = high
    top = base + np.array([b.height for b in buildings])
    walls = _facades(mesh, shapes, styles, tints, start, end, owner, low, base, top, shaped, ring)
    _roofs(mesh, buildings, shapes, styles, tints, top, walls.gables)
    return mesh, walls


def _walls(shapes: np.ndarray) -> tuple[np.ndarray, ...]:
    """Both ends of every wall, the building it belongs to, and the ring."""
    rings, of_ring = shapely.get_rings(shapes, return_index=True)
    points, ring = shapely.get_coordinates(rings, return_index=True)
    same = ring[1:] == ring[:-1]
    return points[:-1][same], points[1:][same], of_ring[ring[:-1][same]], ring[:-1][same]


def _stand(start, owner, count: int, ground: Terrain) -> tuple[np.ndarray, np.ndarray]:
    """Lowest and highest ground around every building."""
    heights = ground.at(start[:, 0], start[:, 1]).astype(float)
    low, high = np.full(count, np.inf), np.full(count, -np.inf)
    np.minimum.at(low, owner, heights)
    np.maximum.at(high, owner, heights)
    return low, high


def _facades(mesh, shapes, styles, tints, start, end, owner, low, base, top, shaped, ring) -> Walls:
    length = np.linalg.norm(end - start, axis=1)
    ahead = (end - start) / np.maximum(length, 1e-9)[:, None]
    outward = np.column_stack([ahead[:, 1], -ahead[:, 0]])
    middle = (start + end) / 2

    def of_style(name: str) -> np.ndarray:
        values = [STYLES[s][name] for s in styles]
        if isinstance(values[0], str):
            values = [LAYER[v] for v in values]
        return np.array(values)[owner]

    # A wall against the next house has no windows.
    probe = shapely.points(middle + outward * 0.6)
    hit, other = shapely.STRtree(shapes).query(probe, predicate="intersects")
    hidden = np.zeros(len(start), bool)
    hidden[hit[owner[hit] != other]] = True
    plain = hidden | (length < SHORT_WALL)

    floor, bay = of_style("floor"), of_style("bay")
    tall = (top - base)[owner]
    floors = np.maximum(1, np.round(tall / floor))
    bays = np.where(plain, length / bay, np.maximum(1, np.round(length / bay)))
    body = np.where(plain, of_style("side"), of_style("body"))
    first = np.where(plain, of_style("side"), of_style("ground"))
    # Shops open to the street and are plain on the other sides. Market stalls open to the
    # lanes of the market, which are not in the data, so they have shutters all round.
    opens = first == LAYER["shopfront"]
    first = np.where(opens & ~_faces_street(middle, outward, shaped), of_style("side"), first)

    shift = np.arange(len(start)) % 2  # neighbours show different windows of the texture
    u = np.column_stack([shift, shift + bays])
    foot, step = base[owner], tall / floors
    bottom = low[owner] - IN_GROUND
    colour = tints[owner]
    # Below the floor the lowest strip of the texture goes on, which has no window in it.
    side = of_style("side")
    depth = np.column_stack([-(foot - bottom) / step, np.zeros_like(foot)])
    mesh.quads(start, end, bottom, foot, u, depth, side, colour * 0.72, owner, 0.8)
    one = np.column_stack([np.zeros_like(foot), np.ones_like(foot)])
    mesh.quads(start, end, foot, foot + step, u, one, first, colour, owner, 0.74)
    more = floors > 1
    v = np.column_stack([np.ones_like(floors), floors])
    mesh.quads(
        start[more],
        end[more],
        (foot + step)[more],
        (foot + tall)[more],
        u[more],
        v[more],
        body[more],
        colour[more],
        owner[more],
    )
    shop = first == LAYER["shopfront"]
    return Walls(
        start,
        end,
        owner,
        ring,
        plain,
        shop,
        bays,
        floors,
        step,
        foot,
        foot + tall,
        styles,
        tints,
        [],
    )


def _faces_street(middle: np.ndarray, outward: np.ndarray, shaped: Shaped) -> np.ndarray:
    lines = [shapely.LineString(run[:, :2]) for track in shaped.tracks for run in track.runs(False)]
    result = np.zeros(len(middle), bool)
    if lines:
        tree = shapely.STRtree(lines)
        points = shapely.points(middle)
        wall, line = tree.query_nearest(points, max_distance=FRONT_REACH, all_matches=False)
        way = shapely.get_coordinates(shapely.shortest_line(points[wall], tree.geometries[line]))
        towards = way[1::2] - way[::2]
        distance = np.maximum(np.linalg.norm(towards, axis=1), 1e-9)
        result[wall] = (towards * outward[wall]).sum(axis=1) / distance > 0.6
    return result


def _roofs(mesh, buildings, shapes, styles, tints, top, gables: list) -> None:
    colours = np.array(
        [
            rgb(pick(b.id, STYLES[s].get("roof_tints", RULES["roof_tints"]), "roof"))
            for b, s in zip(buildings, styles, strict=True)
        ]
    )
    layers = np.array([LAYER[STYLES[s]["roof_layer"]] for s in styles])
    flat, sloped = [], []
    for number, (shape, style) in enumerate(zip(shapes, styles, strict=True)):
        if STYLES[style]["roof"] != "pitched":
            flat.append(number)
        elif (box := _rectangle(shape)) is not None:
            rise = _gable(
                mesh, box, top[number], layers[number], colours[number], tints[number], number
            )
            gables.append((box, top[number], rise, colours[number], number))
        else:
            sloped.append(number)

    corners, owner = triangulate(shapes[flat]) if flat else (np.zeros((0, 3, 2)), np.array([], int))
    owner = np.array(flat, dtype=int)[owner]
    up = np.broadcast_to(top[owner][:, None, None], (*corners.shape[:2], 1))
    mesh.add(
        np.concatenate([corners, up], -1), _tiled(corners), layers[owner], colours[owner], owner
    )
    if sloped:
        _hips(mesh, shapes, np.array(sloped), top, layers, colours)


def _tiled(corners: np.ndarray) -> np.ndarray:
    """Roof coordinates. Whole textures are left out, so the numbers stay small."""
    return corners / ROOF_TILE - np.floor(corners[:, :1] / ROOF_TILE / 8) * 8


def _rectangle(shape: shapely.Polygon) -> np.ndarray | None:
    """The four corners, long side first, if the outline is close to a rectangle."""
    box = shapely.oriented_envelope(shape)
    if box.geom_type != "Polygon" or shape.area < 0.9 * box.area:
        return None
    corners = shapely.get_coordinates(shapely.orient_polygons(box))[:4]
    if np.linalg.norm(corners[1] - corners[0]) < np.linalg.norm(corners[2] - corners[1]):
        corners = np.roll(corners, -1, axis=0)
    return corners


def _gable(mesh: Textured, box, top: float, layer, colour, wall_tint, owner: int) -> float:
    long, short = box[1] - box[0], box[2] - box[1]
    length, width = np.linalg.norm(long), np.linalg.norm(short)
    along, across = long / length, short / width
    rise = min(HIGHEST_ROOF, width / 2 * PITCH)
    drop = OVERHANG * rise / (width / 2)
    centre = box.mean(axis=0)

    def at(a: float, b: float, up: float) -> list[float]:
        return [*(centre + along * a + across * b), top + up]

    far, out = length / 2 + OVERHANG, width / 2 + OVERHANG
    slope = np.hypot(out, rise + drop) / ROOF_TILE
    u = 2 * far / ROOF_TILE
    for side in (-1, 1):  # the two slopes, both counter-clockwise from above
        eave = [at(-far, side * out, -drop), at(far, side * out, -drop)]
        ridge = [at(-far, 0, rise), at(far, 0, rise)]
        a, b, c, d = eave[0], eave[1], ridge[1], ridge[0]
        corners, uvs = [[a, b, c], [a, c, d]], [[0, 0], [u, 0], [u, slope], [0, slope]]
        uv = [[uvs[0], uvs[1], uvs[2]], [uvs[0], uvs[2], uvs[3]]]
        if side == 1:
            corners = [t[::-1] for t in corners]
            uv = [t[::-1] for t in uv]
        mesh.add(corners, uv, layer, colour, owner)
    half = width / 2
    for end in (-1, 1):  # the triangles of wall under the ridge
        a = at(end * length / 2, -end * half, 0)
        b = at(end * length / 2, end * half, 0)
        c = at(end * length / 2, 0, rise)
        uv = [[[0, 0], [width / 3, 0], [width / 6, rise / 3]]]
        mesh.add([[a, b, c]], uv, LAYER["blank_plaster"], wall_tint, owner)
    return rise


def _hips(mesh: Textured, shapes, numbers, top, layers, colours) -> None:
    """Roofs that slope in from every wall to a flat middle, for any outline."""
    # Outlines remember their centimetre grid, and would force it on the narrow roof strips.
    outer = shapely.set_precision(shapes[numbers], 0)
    inset = np.minimum(HIGHEST_ROOF / PITCH, 1.2 * shapely.area(outer) / shapely.length(outer))
    inner = shapely.buffer(outer, -inset, join_style="mitre")
    for surface in (shapely.difference(outer, inner), inner):
        filled = np.flatnonzero(~shapely.is_empty(surface))
        corners, piece = triangulate(surface[filled])
        piece = filled[piece]
        edges = shapely.boundary(outer)[np.repeat(piece, 3)]
        inwards = shapely.distance(shapely.points(corners.reshape(-1, 2)), edges)
        owner = numbers[piece]
        up = np.minimum(inwards, np.repeat(inset[piece], 3)).reshape(-1, 3) * PITCH
        points = np.concatenate([corners, (up + top[owner][:, None])[..., None]], -1)
        mesh.add(points, _tiled(corners), layers[owner], colours[owner], owner)


def yard_walls(
    mesh: Textured,
    detail: Textured,
    buildings: list[Building],
    graph: Graph,
    shaped: Shaped,
    plan: Plan,
    ground: Terrain,
    blocked: list[shapely.Geometry],
) -> list[shapely.LineString]:
    """Closes the yards of houses towards small streets, with a gate for each house."""
    homes = [b for b in buildings if b.kind in ("house", "shed")]
    if not homes:
        return []
    everything = shapely.STRtree([b.polygon for b in buildings])
    home_tree = shapely.STRtree([b.polygon for b in homes])
    # Two centimetres less than the wall's own distance, or the road would cut it away.
    roads = squares(
        shapely.union_all([plan.asphalt, plan.sidewalk, plan.verge]).buffer(
            YARD["from_road"] - 0.02, quad_segs=2
        )
    )
    road_tree = shapely.STRtree(roads)
    stop_tree = shapely.STRtree(blocked) if blocked else None
    built: list[shapely.LineString] = []
    pieces: list[dict] = []
    taken: dict[int, list] = defaultdict(list)
    for number, (edge, track) in enumerate(zip(graph.edges, shaped.tracks, strict=True)):
        if edge.road_class not in ("residential", "living_street"):
            continue
        for run in track.runs(False):
            line = shapely.LineString(run[:, :2])
            for side in (1, -1):
                offset = edge.half_width + edge.side[1] + YARD["from_road"]
                wall = shapely.offset_curve(line, side * offset, join_style="mitre")
                if wall.is_empty:
                    continue
                # A sharp bend can split the line. The long part is the street.
                wall = max(shapely.get_parts(wall), key=lambda w: w.length)
                near = home_tree.query(wall, predicate="dwithin", distance=YARD["house_within"])
                houses = [int(n) for n in near if _on_side(line, homes[n].polygon, side)]
                if not houses:
                    continue
                spans = [_span(wall, homes[n].polygon) for n in houses]
                wall = _joined(wall, spans)
                cut = [roads[n] for n in road_tree.query(wall)]
                cut += [
                    everything.geometries[n].buffer(0.05)
                    for n in everything.query(wall, predicate="dwithin", distance=0.06)
                ]
                if stop_tree is not None:
                    cut += [stop_tree.geometries[n] for n in stop_tree.query(wall)]
                wall = shapely.difference(wall, shapely.union_all(cut))
                for part in shapely.get_parts(shapely.line_merge(wall)):
                    if part.geom_type != "LineString" or part.length < SHORTEST_YARD_WALL:
                        continue
                    part = shapely.simplify(part, 0.08)
                    doors = []
                    for n in houses:
                        centre = homes[n].polygon.centroid
                        if n not in taken and part.distance(centre) < YARD["house_within"]:
                            s = part.project(centre)
                            if YARD["gate_width"] < s < part.length - YARD["gate_width"] and all(
                                abs(s - d) > 2 * YARD["gate_width"] for d in doors
                            ):
                                taken[n].append(number)
                                doors.append(s)
                    key = f"{edge.way}/{number}/{side}"
                    pieces.append(_wall_pieces(part, sorted(doors), side, key, ground))
                    built.append(part)
    _put_walls(mesh, detail, pieces)
    return built


def _on_side(line: shapely.LineString, shape: shapely.Polygon, side: int) -> bool:
    centre = shape.centroid
    s = line.project(centre)
    if not 0 < s < line.length:
        return False
    a, b = line.interpolate(max(0, s - 0.5)), line.interpolate(min(line.length, s + 0.5))
    cross = (b.x - a.x) * (centre.y - a.y) - (b.y - a.y) * (centre.x - a.x)
    return cross * side > 0


def _span(wall: shapely.Geometry, shape: shapely.Polygon) -> tuple[float, float]:
    along = shapely.line_locate_point(wall, shapely.points(shapely.get_coordinates(shape)))
    return float(along.min()), float(along.max())


def _joined(wall: shapely.Geometry, spans: list[tuple[float, float]]) -> shapely.Geometry:
    """The stretch along the houses, without gaps too long to belong to a yard."""
    reach = YARD["longest_gap"] / 2
    parts = [
        shapely.ops.substring(wall, max(0, a - reach), min(wall.length, b + reach))
        for a, b in spans
    ]
    return shapely.line_merge(shapely.union_all(parts)) if len(parts) > 1 else parts[0]


def _wall_pieces(line, doors: list[float], side: int, key: str, ground: Terrain) -> dict:
    """One row for each straight piece of a yard wall and for each gate, as seen from the
    street."""
    kind = pick(key, YARD["kinds"], "kind")
    tint = np.array(rgb(pick(key, kind["tints"], "wall")))
    gate = rgb(pick(key, YARD["gate_tints"], "gate"))
    half = YARD["gate_width"] / 2
    vertices = shapely.line_locate_point(line, shapely.points(shapely.get_coordinates(line)))
    cuts = {0.0, line.length, *vertices.tolist()}
    openings = [(d - half, d + half) for d in doors]
    cuts = {c for c in cuts if not any(a < c < b for a, b in openings)}
    cuts |= {c for opening in openings for c in opening}
    stations = np.array(sorted(cuts))
    points = shapely.get_coordinates(shapely.line_interpolate_point(line, stations))
    up = ground.at(points[:, 0], points[:, 1]).astype(float)
    a, b = points[:-1], points[1:]
    length = np.linalg.norm(b - a, axis=1)
    keep = length > 0.02
    a, b, length = a[keep], b[keep], length[keep]
    middle = ((stations[:-1] + stations[1:]) / 2)[keep]
    count = len(a)
    # The street is on the right of a wall that lies left of the road, and the other way round.
    return {
        "a": a if side == 1 else b,
        "b": b if side == 1 else a,
        "length": length,
        "low": np.minimum(up[:-1], up[1:])[keep],
        "high": np.maximum(up[:-1], up[1:])[keep] + YARD["height"],
        "is_gate": np.array([any(x < m < y for x, y in openings) for m in middle], bool),
        "tint": np.tile(tint, (count, 1)),
        "gate": np.tile(gate, (count, 1)),
        "layer": np.full(count, LAYER[kind["layer"]]),
        "pipe": np.full(count, side == 1),
    }


def _put_walls(mesh: Textured, detail: Textured, pieces: list[dict]) -> None:
    """All yard walls at once, which is much faster than one by one."""
    if not pieces:
        return
    w = {name: np.concatenate([p[name] for p in pieces]) for name in pieces[0]}
    a, b, length, is_gate = w["a"], w["b"], w["length"], w["is_gate"]
    low, high = w["low"] - IN_GROUND, w["high"]
    layer = np.where(is_gate, LAYER["gate"], w["layer"])
    colour = np.where(is_gate[:, None], w["gate"], w["tint"])
    u = np.column_stack([np.zeros_like(length), np.where(is_gate, 1, length / 3)])
    v = np.column_stack([np.zeros_like(length), np.where(is_gate, 1, 0.7)])
    ahead = (b - a) / length[:, None]
    back = np.column_stack([-ahead[:, 1], ahead[:, 0]]) * WALL_THICK
    mesh.quads(a, b, low, high, u, v, layer, colour, -1, 0.72)
    mesh.quads(b + back, a + back, low, high, u, v, layer, colour, -1, 0.72)
    lid = [np.column_stack([p, high]) for p in (a, b, b + back, a + back)]
    flat = np.zeros((len(a), 3, 2))
    for f in ((0, 1, 2), (0, 2, 3)):
        mesh.add(np.stack([lid[i] for i in f], 1), flat, LAYER["blank_plaster"], w["tint"], -1)
    _wall_details(detail, w, ahead)


def _wall_details(detail: Textured, w: dict, ahead: np.ndarray) -> None:
    """A cap on the wall, posts beside the gates, and the yellow gas pipe over the street side."""
    a, b, half, tint = w["a"], w["b"], w["length"] / 2, w["tint"]
    middle, cap = (a + b) / 2, w["high"] + np.where(w["is_gate"], 0.1, 0)
    inner = -WALL_THICK - 0.05
    boxes(detail, middle, ahead, half, 0.05, inner, cap, cap + 0.07, "concrete", tint * 0.86)
    rows = np.tile(np.flatnonzero(w["is_gate"]), 2)
    at = np.concatenate([a[rows[: len(rows) // 2]], b[rows[: len(rows) // 2]]])
    turn, foot, top = ahead[rows], w["low"][rows], w["high"][rows] + 0.25
    boxes(detail, at, turn, 0.16, 0.07, -WALL_THICK, foot, top, "blank_plaster", tint[rows])
    boxes(detail, at, turn, 0.2, 0.11, -WALL_THICK, top, top + 0.08, "concrete", w["gate"][rows])
    yellow, pipe = (222, 178, 42), w["high"] + YARD["pipe_over_wall"]
    rows = np.flatnonzero(w["pipe"])
    p = pipe[rows]
    boxes(detail, middle[rows], ahead[rows], half[rows], -0.1, -0.16, p, p + 0.06, "plain", yellow)
    rows = rows[w["length"][rows] > 2]
    p, low = pipe[rows], w["high"][rows]
    boxes(detail, a[rows], ahead[rows], 0.03, -0.1, -0.16, low, p, "plain", yellow)


def boxes(
    mesh: Textured,
    at,
    ahead,
    half,
    front,
    back,
    low,
    high,
    layer,
    tint,
    owner=-1,
    closed=True,
    u=1.0,
) -> None:
    """Blocks along walls. `at` is a point on the wall, and `ahead` its direction with the
    outside on the right. front and back are distances outwards. A block that is not closed
    has no back, because it stands against the wall."""
    n = len(at)
    if n == 0:
        return
    half, front, back, low, high, u = (
        np.broadcast_to(np.asarray(v, float), n) for v in (half, front, back, low, high, u)
    )
    out = np.column_stack([ahead[:, 1], -ahead[:, 0]])
    corner = [
        at + ahead * (s * half)[:, None] + out * d[:, None]
        for s, d in ((-1, front), (1, front), (1, back), (-1, back))
    ]
    layer = LAYER[layer] if isinstance(layer, str) else layer
    one = np.column_stack([np.zeros(n), np.ones(n)])
    along = np.column_stack([np.zeros(n), u])
    tint = np.broadcast_to(np.asarray(tint, float), (n, 3))
    sides = [(0, 1, along), (1, 2, one * 0.1), (3, 0, one * 0.1)]
    if closed:
        sides.append((2, 3, along))
    for i, j, across in sides:
        mesh.quads(corner[i], corner[j], low, high, across, one, layer, tint, owner)
    flat = np.full((n, 3, 2), 0.5)
    for z, order, shade in ((high, (0, 1, 2, 3), 1.0), (low, (3, 2, 1, 0), 0.6)):
        p = [np.column_stack([corner[i], z]) for i in order]
        for f in ((0, 1, 2), (0, 2, 3)):
            mesh.add(np.stack([p[i] for i in f], 1), flat, LAYER["plain"], tint * shade, owner)
