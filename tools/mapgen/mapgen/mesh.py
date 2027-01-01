"""Triangles with a material, collected piece by piece."""

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import shapely

from mapgen.area import TILE

MATERIALS = ("asphalt", "sidewalk", "kerb", "verge", "marking", "concrete")


@dataclass
class Mesh:
    """Triangle corners as [n, 3, 3]: metres east, north, up. Counter-clockwise from outside."""

    corners: list[np.ndarray] = field(default_factory=list)
    materials: list[np.ndarray] = field(default_factory=list)

    def add(self, corners: np.ndarray, material: str) -> None:
        if len(corners):
            self.corners.append(np.asarray(corners, dtype=float))
            self.materials.append(np.full(len(corners), MATERIALS.index(material), dtype=np.uint8))

    def walls(self, bottom: np.ndarray, top: np.ndarray, material: str) -> None:
        """Upright quads. Ends are [n, 2, 3]; the front is on the right of start to end."""
        a, b, c, d = bottom[:, 0], bottom[:, 1], top[:, 1], top[:, 0]
        self.add(np.stack([a, b, c], axis=1), material)
        self.add(np.stack([a, c, d], axis=1), material)

    def joined(self) -> tuple[np.ndarray, np.ndarray]:
        if not self.corners:
            return np.zeros((0, 3, 3)), np.zeros(0, np.uint8)
        return np.concatenate(self.corners), np.concatenate(self.materials)

    def of(self, material: str) -> np.ndarray:
        corners, materials = self.joined()
        return corners[materials == MATERIALS.index(material)]


def triangulate(polygons: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Flat triangles [n, 3, 2], facing up, and the number of the polygon of each."""
    triangles, owner = shapely.get_parts(
        shapely.constrained_delaunay_triangles(polygons), return_index=True
    )
    corners = shapely.get_coordinates(triangles).reshape(-1, 4, 2)[:, :3]
    a, b = corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]
    area = a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]
    corners[area < 0] = corners[area < 0][:, ::-1]
    keep = np.abs(area) > 1e-9
    return corners[keep], owner[keep]


def squares(shape: shapely.Geometry, size: float = 100.0) -> np.ndarray:
    """The same area in small pieces. All roads of the town are one polygon, which is slow
    to cut with. Halving again and again is much faster than cutting out every square."""
    todo, done = list(shapely.get_parts(shape)), []
    while todo:
        part = todo.pop()
        if part.geom_type != "Polygon" or part.is_empty:
            continue
        west, south, east, north = part.bounds
        if max(east - west, north - south) <= size:
            done.append(part)
            continue
        if east - west > north - south:
            middle = (west + east) / 2
            halves = (west, south, middle, north), (middle, south, east, north)
        else:
            middle = (south + north) / 2
            halves = (west, south, east, middle), (west, middle, east, north)
        for box in halves:
            todo += list(shapely.get_parts(shapely.intersection(part, shapely.box(*box))))
    return np.array(done, dtype=object)


def to_game(points: np.ndarray) -> np.ndarray:
    """East, north, up becomes the game's x east, y up, z south."""
    game = np.stack([points[..., 0], points[..., 2], -points[..., 1]], axis=-1)
    return (game + 0.0).astype("<f4")  # adding zero turns -0.0 into 0.0


def save(mesh: Mesh, path: Path) -> dict[str, int]:
    """Writes game axes, grouped by 500 m tile and material. Returns triangles by material."""
    corners, materials = mesh.joined()
    tiles = np.floor(corners[:, :, :2].mean(axis=1) / TILE).astype(np.int16)
    order = np.lexsort((materials, tiles[:, 0], tiles[:, 1]))  # stable
    corners, materials, tiles = corners[order], materials[order], tiles[order]
    np.savez(
        path,
        positions=to_game(corners),
        materials=materials,
        tiles=tiles,
        names=np.array(MATERIALS),
    )
    return {name: int((materials == i).sum()) for i, name in enumerate(MATERIALS)}
