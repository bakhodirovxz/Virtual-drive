"""Cuts the town into tiles in three levels of detail, ready for the packer in `pack/`.

Every corner takes 20 bytes: a position in steps, a direction, a place in a texture, and a
colour whose fourth number is the texture. All tiles use the same steps, so a corner on the
border between two tiles gets exactly the same place from both sides.
"""

from collections import defaultdict
from dataclasses import dataclass, field

import numpy as np

from mapgen import shapes
from mapgen.area import QUARTER, TILE
from mapgen.buildings import Building
from mapgen.facades import waves
from mapgen.houses import LAYER, STYLES, Textured, Walls
from mapgen.mesh import MATERIALS, Mesh
from mapgen.props import Props
from mapgen.terrain import STEP, Terrain

STEPS = np.array([64, 64, 512])  # for each metre east, north and up
UV_STEPS = 256
CORNER = np.dtype([("place", "<i2", 4), ("normal", "i1", 4), ("uv", "<i2", 2), ("colour", "u1", 4)])
# Texture, metres covered by one picture, and colour of every road material.
ROAD = {
    "asphalt": ("asphalt", 5, (108, 107, 104)),
    "sidewalk": ("paving", 2, (196, 188, 174)),
    "kerb": ("concrete", 2.5, (222, 220, 212)),
    "verge": ("soil", 5, (176, 160, 132)),
    "marking": ("paint", 2.5, (240, 240, 236)),
    "concrete": ("concrete", 2.5, (204, 202, 194)),
    "patch": ("asphalt", 2.5, (82, 82, 83)),
    "manhole": ("manhole", 1, (255, 255, 255)),
    "ditch": ("soil", 2.5, (84, 80, 70)),
    "lip": ("concrete", 2.5, (186, 182, 172)),
    "ballast": ("soil", 2.5, (150, 142, 132)),
    "sleeper": ("concrete", 2.5, (196, 192, 182)),
    "rail": ("plain", 2.5, (128, 112, 100)),
}
SKIRT = {"light": 1.5, "far": 6.0}  # how far the edge of coarse ground reaches down


@dataclass
class Soup:
    """Separate triangles that one material draws."""

    corners: list[np.ndarray] = field(default_factory=list)  # [n, 3, 3] east, north, up
    normals: list[np.ndarray] = field(default_factory=list)
    uvs: list[np.ndarray] = field(default_factory=list)
    colours: list[np.ndarray] = field(default_factory=list)  # [n, 3, 4]

    def add(self, corners, uvs, tints, layers, normals=None) -> None:
        if len(corners) == 0:
            return
        if normals is None:
            normals = np.repeat(facing(corners)[:, None], 3, axis=1)
        layers = np.broadcast_to(np.asarray(layers)[..., None, None], (len(corners), 3, 1))
        tints = np.broadcast_to(tints, (len(corners), 3, 3))
        self.corners.append(np.asarray(corners, float))
        self.normals.append(normals)
        self.uvs.append(np.broadcast_to(uvs, (len(corners), 3, 2)))
        self.colours.append(np.concatenate([tints, layers], axis=2).clip(0, 255).astype(np.uint8))

    def joined(self) -> tuple[np.ndarray, ...]:
        if not self.corners:
            return tuple(np.zeros((0, 3, n)) for n in (3, 3, 2, 4))
        return tuple(
            np.concatenate(v) for v in (self.corners, self.normals, self.uvs, self.colours)
        )


def facing(corners: np.ndarray) -> np.ndarray:
    normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    return normal / np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)


def town(mesh: Textured) -> Soup:
    soup = Soup()
    if mesh.corners:
        parts = mesh.joined()
        soup.add(parts["corners"], parts["uvs"], parts["tints"], parts["layers"])
    return soup


def roads(*meshes: Mesh, every: float = QUARTER, lift_marks: float = 0.0) -> Soup:
    """Streets get their texture from their place on the map."""
    soup = Soup()
    worn = waves(np.random.default_rng(9), 512, 24)
    for mesh in meshes:
        for name in MATERIALS:
            corners = mesh.of(name)
            if len(corners) == 0:
                continue
            layer, size, colour = ROAD[name]
            normal = facing(corners)
            upright = np.abs(normal[:, 2]) < 0.5
            middle = corners.mean(axis=1)
            # Counted from the middle of the piece, so the numbers stay small. All sizes
            # divide the piece, or the texture would jump at its border.
            local = corners[..., :2] - ((np.floor(middle[:, :2] / every) + 0.5) * every)[:, None]
            along = np.abs(normal[:, 0]) > np.abs(normal[:, 1])
            side = np.where(along[:, None], local[..., 1], local[..., 0])
            uvs = np.where(upright[:, None, None], np.stack([side, corners[..., 2]], -1), local)
            uvs = uvs / size
            if name == "manhole":
                square = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], float)
                uvs = np.tile([square[[0, 1, 2]], square[[0, 2, 3]]], (len(corners) // 2, 1, 1))
            at = np.floor(corners[..., :2] / 3).astype(int) % 512
            shade = 1 + 0.1 * worn[at[..., 1], at[..., 0]]
            if name in ("marking", "patch", "manhole"):
                shade = np.ones_like(shade)
                corners = corners + (0, 0, lift_marks)
            soup.add(corners, uvs, np.array(colour) * shade[..., None], LAYER[layer])
    return soup


def water(corners: np.ndarray) -> Soup:
    soup = Soup()
    if len(corners):
        middle = np.floor(corners.mean(axis=1)[:, None, :2] / QUARTER) * QUARTER
        soup.add(corners, (corners[..., :2] - middle) / 6.25, (255, 255, 255), LAYER["water"])
    return soup


def land(heights: np.ndarray, cover: np.ndarray, grid: Terrain, every: int) -> tuple:
    """Corner arrays of the whole ground: positions, normals and covers at grid points."""
    step = STEP * every
    y, x = np.mgrid[0 : heights.shape[0], 0 : heights.shape[1]]
    places = np.stack([grid.west + x * step, grid.south + y * step, heights], axis=-1)
    north, east = np.gradient(heights, step)
    normals = np.stack([-east, -north, np.ones_like(heights)], axis=-1)
    normals /= np.linalg.norm(normals, axis=-1, keepdims=True)
    return places, normals, cover[::every, ::every]


def packed(places, normals, uvs, colours, origin) -> np.ndarray:
    """Corners in game axes, relative to the origin of their tile."""
    steps = np.round((places - origin) * STEPS)
    if np.abs(steps).max(initial=0) > 32767:
        raise ValueError("A model reaches too far out of its tile")
    uvs = np.round(np.asarray(uvs) * UV_STEPS)
    if np.abs(uvs).max(initial=0) > 32767:
        raise ValueError("A texture repeats too often on one wall")
    result = np.zeros(len(places), CORNER)
    result["place"][:, 0], result["place"][:, 1] = steps[:, 0], steps[:, 2]
    result["place"][:, 2] = -steps[:, 1]
    small = np.round(normals * 127)
    result["normal"][:, 0], result["normal"][:, 1] = small[:, 0], small[:, 2]
    result["normal"][:, 2] = -small[:, 1]
    result["uv"], result["colour"] = uvs, colours
    return result


def welded(corners: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Equal corners become one. Returns them, and three numbers for each triangle that is
    left: rounding turns a few into lines."""
    raw = corners.view("<u4").reshape(len(corners), 5)
    order = np.lexsort(raw.T)
    fresh = np.r_[True, (raw[order][1:] != raw[order][:-1]).any(axis=1)] if len(raw) else []
    number = np.empty(len(corners), np.uint32)
    number[order] = np.cumsum(fresh) - 1
    unique = corners[order][fresh]
    triangles = number.reshape(-1, 3)
    p = unique["place"][triangles]
    a, b, c = p[:, 0], p[:, 1], p[:, 2]
    line = (a == b).all(1) | (b == c).all(1) | (a == c).all(1)
    return unique, triangles[~line]


@dataclass
class Part:
    name: str
    material: str
    origin: tuple[float, float, float]  # game axes, metres
    corners: np.ndarray
    triangles: np.ndarray


type Files = dict[str, list[Part]]


def _origin(tile: tuple[int, int], ground: Terrain) -> np.ndarray:
    """The middle of a tile, a whole number of metres high."""
    middle = (np.array(tile) + 0.5) * TILE
    return np.array([*middle, np.floor(float(ground.at(middle[:1], middle[1:])[0]))])


def game_origin(tile: tuple[int, int], ground: Terrain) -> tuple[float, float, float]:
    return _game(_origin(tile, ground))


def _groups(corners: np.ndarray, size: float, owners: np.ndarray | None = None):
    """Numbers of the triangles in every square of the map. A whole building goes together."""
    middle = corners.mean(axis=1)[:, :2]
    if owners is not None and len(owners) and owners.max() >= 0:
        mine = owners >= 0
        count = np.bincount(owners[mine])
        for axis in (0, 1):
            total = np.bincount(owners[mine], middle[mine, axis])
            middle[mine, axis] = (total / np.maximum(count, 1))[owners[mine]]
    square = np.floor(middle / size).astype(int)
    keys, which = np.unique(square, axis=0, return_inverse=True)
    order = np.argsort(which.ravel(), kind="stable")
    ends = np.cumsum(np.bincount(which.ravel(), minlength=len(keys)))
    for key, rows in zip(keys, np.split(order, ends[:-1]), strict=True):
        yield tuple(key.tolist()), rows


def quarters(
    level: str,
    soups: list[tuple[Soup, np.ndarray | None]],
    ground_points,
    every: int,
    ground: Terrain,
) -> Files:
    """One file for each tile, with up to four pieces of town and four of ground."""
    files: Files = defaultdict(list)
    gathered = defaultdict(list)
    for soup, owners in soups:
        corners, normals, uvs, colours = soup.joined()
        if len(corners) == 0:
            continue
        for key, rows in _groups(corners, QUARTER, owners):
            tile = tuple(k // (TILE // QUARTER) for k in key)
            pieces = (v[rows].reshape(-1, v.shape[-1]) for v in (corners, normals, uvs, colours))
            gathered[key].append(packed(*pieces, _origin(tile, ground)))
    for key in sorted(gathered):
        tile = tuple(k // (TILE // QUARTER) for k in key)
        corners, triangles = welded(np.concatenate(gathered[key]))
        place = game_origin(tile, ground)
        name = f"town_{key[0] % 2}_{key[1] % 2}"
        files[f"{_name(tile)}/{level}.glb"].append(Part(name, "town", place, corners, triangles))
    size = QUARTER // (STEP * every)
    skirt = 0 if level == "full" else SKIRT["light"]
    for key, part in _ground_parts(ground_points, size, skirt, ground):
        tile = tuple(k // (TILE // QUARTER) for k in key)
        name = f"ground_{key[0] % 2}_{key[1] % 2}"
        files[f"{_name(tile)}/{level}.glb"].append(Part(name, "ground", *part(tile)))
    return dict(files)


def _name(tile: tuple[int, int]) -> str:
    return f"{tile[0]}_{tile[1]}"


def _game(point: np.ndarray) -> tuple[float, float, float]:
    x, y, z = (float(v) for v in point)
    return x, z, -y + 0.0


def _ground_parts(points, size: int, skirt: float, ground: Terrain):
    """Square pieces of the ground, `size` cells wide, with a strip hanging from the edges."""
    places, normals, cover = points
    step = places[0, 1, 0] - places[0, 0, 0]
    i, j = np.meshgrid(np.arange(size), np.arange(size))
    a = (j * (size + 1) + i).ravel()
    b, c, d = a + 1, a + size + 2, a + size + 1
    flat = np.concatenate([np.column_stack([a, b, c]), np.column_stack([a, c, d])])
    line = np.arange(size + 1)
    w = size + 1
    border = np.r_[line, line[1:] * w + size, (size * w + line[::-1])[1:], (line[::-1] * w)[1:-1]]
    for row in range(0, places.shape[0] - 1, size):
        for column in range(0, places.shape[1] - 1, size):
            part = (slice(row, row + w), slice(column, column + w))
            p, n, k = (
                places[part].reshape(-1, 3),
                normals[part].reshape(-1, 3),
                cover[part].reshape(-1, 4),
            )
            triangles = flat
            if skirt:
                count, m = len(p), len(border)
                p = np.concatenate([p, p[border] - (0, 0, skirt)])
                n, k = np.concatenate([n, n[border]]), np.concatenate([k, k[border]])
                s, t = np.arange(m), (np.arange(m) + 1) % m
                one = np.column_stack([count + s, count + t, border[t]])
                two = np.column_stack([count + s, border[t], border[s]])
                triangles = np.concatenate([flat, one, two])
            key = tuple(
                np.floor(places[row, column, :2] / (size * step) + 0.5).astype(int).tolist()
            )

            def finish(tile, p=p, n=n, k=k, triangles=triangles):
                origin = _origin(tile, ground)
                corners = packed(p, n, np.zeros((len(p), 2)), k, origin)
                return _game(origin), corners, triangles.astype(np.uint32)

            yield key, finish


def far(
    soups: list[tuple[Soup, np.ndarray | None]], trees: Soup, points, every: int, ground: Terrain
) -> Files:
    """One file for each tile, with everything of one material in one piece."""
    files: Files = defaultdict(list)
    for material, several in (("town", soups), ("props", [(trees, None)])):
        gathered = defaultdict(list)
        for soup, owners in several:
            arrays = soup.joined()
            if len(arrays[0]) == 0:
                continue
            for tile, rows in _groups(arrays[0], TILE, owners):
                pieces = (v[rows].reshape(-1, v.shape[-1]) for v in arrays)
                gathered[tile].append(packed(*pieces, _origin(tile, ground)))
        for tile in sorted(gathered):
            corners, triangles = welded(np.concatenate(gathered[tile]))
            origin = _game(_origin(tile, ground))
            part = Part(material, material, origin, corners, triangles)
            files[f"{_name(tile)}/far.glb"].append(part)
    for tile, finish in _ground_parts(points, TILE // (STEP * every), SKIRT["far"], ground):
        files[f"{_name(tile)}/far.glb"].append(Part("ground", "ground", *finish(tile)))
    return dict(files)


def far_trees(things: Props) -> Soup:
    """Two crossed pictures for every second tree, a little larger to keep the same green."""
    soup = Soup()
    for name in shapes.TREES:
        rows = np.flatnonzero(things.kinds == shapes.KINDS.index(name))[::2]
        model = shapes.crossed_cards(name).joined()
        corners, normals = (
            _placed(things, rows, model[k], k == "corners", 1.2) for k in ("corners", "normals")
        )
        n = len(rows)
        soup.add(
            corners.reshape(-1, 3, 3),
            np.tile(model["uvs"], (n, 1, 1)),
            np.tile(model["tints"], (n, 1, 1)),
            np.tile(model["layers"], n),
            normals.reshape(-1, 3, 3),
        )
    return soup


def _placed(things: Props, rows, points: np.ndarray, move: bool, size: float) -> np.ndarray:
    turn = things.yaws[rows]
    cos, sin = np.cos(turn), np.sin(turn)
    x, y, z = points.reshape(-1, 3).T
    result = np.stack(
        [
            np.outer(cos, x) - np.outer(sin, y),
            np.outer(sin, x) + np.outer(cos, y),
            np.tile(z, (len(rows), 1)),
        ],
        axis=-1,
    )
    if move:
        result = result * (things.scales[rows] * size)[:, None, None] + things.points[rows][:, None]
    return result


def models() -> Files:
    """Every model twice: full and light."""
    parts = []
    for name, pair in shapes.models().items():
        for level, model in zip(("full", "light"), pair, strict=True):
            m = model.joined()
            soup = Soup()
            soup.add(m["corners"], m["uvs"], m["tints"], m["layers"], m["normals"])
            arrays = (v.reshape(-1, v.shape[-1]) for v in soup.joined())
            corners, triangles = welded(packed(*arrays, np.zeros(3)))
            parts.append(Part(f"{name}_{level}", "props", (0.0, 0.0, 0.0), corners, triangles))
    return {"models.glb": parts}


PLACED = np.dtype([("x", "<i2"), ("y", "<i2"), ("z", "<i2"), ("yaw", "u1"), ("scale", "u1")])


def placed_props(things: Props, ground: Terrain) -> dict[str, bytes]:
    """`props.bin` of every tile: the number of things of each kind as u32, and then their
    places, 8 bytes each. A full turn is 256, and a scale of 1 is 128."""
    files = {}
    tiles = np.floor(things.points[:, :2] / TILE).astype(int)
    for tile in sorted({tuple(t) for t in tiles.tolist()}):
        rows = np.flatnonzero((tiles == tile).all(axis=1))
        rows = rows[np.argsort(things.kinds[rows], kind="stable")]
        count = np.bincount(things.kinds[rows], minlength=len(shapes.KINDS)).astype("<u4")
        steps = np.round((things.points[rows] - _origin(tile, ground)) * STEPS).astype(int)
        data = np.zeros(len(rows), PLACED)
        data["x"], data["y"], data["z"] = steps[:, 0], steps[:, 2], -steps[:, 1]
        data["yaw"] = np.round(things.yaws[rows] / (2 * np.pi) * 256).astype(int) % 256
        data["scale"] = np.clip(np.round(things.scales[rows] * 128), 1, 255)
        files[f"{_name(tile)}/props.bin"] = count.tobytes() + data.tobytes()
    return files


def rough_houses(buildings: list[Building], walls: Walls, light: Textured) -> Textured:
    """Houses for the far distance: one rectangle for each wall, and the roof. Small ones and
    hidden walls are left out."""
    mesh = Textured()
    area = np.array([b.polygon.area for b in buildings])
    high = np.array([b.height for b in buildings])
    seen = (area > 45) | (high > 5)
    length = np.linalg.norm(walls.end - walls.start, axis=1)
    rows = np.flatnonzero(seen[walls.owner] & (length > 1.2))
    owner = walls.owner[rows]
    side = np.array([LAYER[STYLES[s]["side"]] for s in walls.styles])[owner]
    body = np.array([LAYER[STYLES[s]["body"]] for s in walls.styles])[owner]
    layer = np.where(walls.plain[rows], side, body)
    zero = np.zeros(len(rows))
    mesh.quads(
        walls.start[rows], walls.end[rows], walls.foot[rows] - 1, walls.top[rows],
        np.column_stack([zero, walls.bays[rows]]), np.column_stack([zero, walls.floors[rows]]),
        layer, walls.tints[owner], owner, 0.8,
    )  # fmt: skip
    parts = light.joined()
    roofs = [LAYER[n] for n in ("slate", "metal", "bitumen")]
    keep = np.isin(parts["layers"], roofs) & seen[parts["owners"]] & (parts["owners"] >= 0)
    mesh.corners.append(parts["corners"][keep])
    mesh.uvs.append(parts["uvs"][keep])
    mesh.layers.append(parts["layers"][keep])
    mesh.tints.append(parts["tints"][keep])
    mesh.owners.append(parts["owners"][keep])
    return mesh
