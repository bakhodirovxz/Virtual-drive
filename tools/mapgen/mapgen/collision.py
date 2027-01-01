"""What cars and people bump into, one file for each tile. The server reads these too.

`collision.bin`, little endian, game axes. Places count in the same steps as the pictures, 1/64 m
to the east and south and 1/512 m up, from the origin of the tile in the manifest:

    4 bytes  "TCO1"
    u32 x 4  n: ground points on each side, corners, triangles, posts
    f32      distance between ground points
    i16      n * n   ground heights, row by row from north to south, each from west to east
    i16 x 3  corners
    u16 x 3  triangles, counter-clockwise from outside; u32 for more than 65536 corners
    i16 x 5  posts: x, y, z of the foot, and radius and height in centimetres
    u8       what each triangle is made of, a number into SURFACES
"""

import struct
from collections import defaultdict

import numpy as np

from mapgen import shapes
from mapgen.area import TILE
from mapgen.houses import LAYER, Textured
from mapgen.mesh import Mesh
from mapgen.props import Props
from mapgen.terrain import STEP, Terrain
from mapgen.tiles import STEPS, _groups, _name, _origin

SURFACES = (
    "asphalt",
    "sidewalk",
    "kerb",
    "verge",
    "concrete",
    "building",
    "wall",
    "gate",
    "ballast",
)
FROM_ROADS = ("asphalt", "sidewalk", "kerb", "verge", "concrete", "ballast")
# Radius and height in metres of what does not give way.
POSTS = {
    "plane": (0.27, 4.6),
    "mulberry": (0.22, 2.6),
    "poplar": (0.19, 3.4),
    "fruit": (0.12, 1.5),
    "lamp": (0.1, 8.0),
    "pole": (0.16, 8.2),
    "mast": (0.17, 8.0),
    "signal": (0.08, 3.5),
    "shelter": (0.7, 2.4),
    "bench": (0.35, 0.9),
    "water_tower": (1.0, 20.0),
    "sign_crossing": (0.04, 2.9),
    "sign_yield": (0.04, 2.9),
    "sign_main": (0.04, 2.9),
}


def files(town: Textured, roads: Mesh, things: Props, ground: Terrain) -> dict[str, bytes]:
    pieces = defaultdict(list)
    for name in FROM_ROADS:
        corners = roads.of(name)
        for tile, rows in _groups(corners, TILE) if len(corners) else ():
            pieces[tile].append((corners[rows], np.full(len(rows), SURFACES.index(name))))
    if town.corners:
        parts = town.joined()
        gate = parts["layers"] == LAYER["gate"]
        kind = np.where(parts["owners"] >= 0, 5, np.where(gate, 7, 6))
        for tile, rows in _groups(parts["corners"], TILE, parts["owners"]):
            pieces[tile].append((parts["corners"][rows], kind[rows]))
    per_tile = TILE // STEP
    tiles = [
        (int(ground.west // TILE) + x, int(ground.south // TILE) + y)
        for y in range(ground.heights.shape[0] // per_tile)
        for x in range(ground.heights.shape[1] // per_tile)
    ]
    solid = np.array([POSTS.get(name, (0, 0)) for name in shapes.KINDS])[things.kinds]
    at = np.floor(things.points[:, :2] / TILE).astype(int)
    result = {}
    for tile in tiles:
        origin = _origin(tile, ground)
        x, y = ((np.array(tile) * TILE - (ground.west, ground.south)) / STEP).astype(int)
        heights = ground.heights[y : y + per_tile + 1, x : x + per_tile + 1][::-1] - origin[2]
        found = pieces.get(tile, [(np.zeros((0, 3, 3)), np.zeros(0))])
        corners = _steps(np.concatenate([c for c, _ in found]).reshape(-1, 3) - origin)
        kinds = np.concatenate([k for _, k in found]).astype(np.uint8)
        corners, number = np.unique(corners, axis=0, return_inverse=True)
        triangles = number.reshape(-1, 3)
        a, b, c = triangles.T
        real = (a != b) & (b != c) & (a != c)
        here = (at == tile).all(axis=1) & (solid[:, 0] > 0)
        size = solid[here] * things.scales[here][:, None]
        posts = np.column_stack([_steps(things.points[here] - origin), np.round(size * 100)])
        number = "<u2" if len(corners) <= 65536 else "<u4"
        result[f"{_name(tile)}/collision.bin"] = b"".join(
            [
                b"TCO1",
                struct.pack("<4If", per_tile + 1, len(corners), real.sum(), len(posts), STEP),
                np.round(heights * STEPS[2]).astype("<i2").tobytes(),
                corners.astype("<i2").tobytes(),
                triangles[real].astype(number).tobytes(),
                posts.astype("<i2").tobytes(),
                kinds[real].tobytes(),
            ]
        )
    return result


def _steps(points: np.ndarray) -> np.ndarray:
    steps = np.round(points * STEPS).astype(int)
    if np.abs(steps).max(initial=0) > 32767:
        raise ValueError("A building reaches too far out of its tile")
    return np.column_stack([steps[:, 0], steps[:, 2], -steps[:, 1]])
