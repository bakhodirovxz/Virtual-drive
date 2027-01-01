"""What covers the ground between the roads, and the water in canals and rivers."""

import json
from pathlib import Path

import numpy as np
import shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy import ndimage

from mapgen.area import QUARTER, Area
from mapgen.buildings import Building
from mapgen.facades import waves
from mapgen.mesh import squares, triangulate
from mapgen.osm import OsmData
from mapgen.profile import Shaped
from mapgen.streets import Plan
from mapgen.terrain import STEP, WATER, Terrain

RULES = json.loads(
    (Path(__file__).resolve().parents[1] / "rules" / "ground.json").read_text(encoding="utf-8")
)
COVERS = tuple(RULES["covers"])
BANKS = 1.5  # metres that the water reaches into the slope on each side
FILLED = 0.5  # part of the depth of a canal


def cover(
    area: Area, osm: OsmData, buildings: list[Building], ground: Terrain, gardens=()
) -> np.ndarray:
    """How much of each cover lies at every grid point: [north, east, cover], 0 to 255."""
    shape = ground.heights.shape
    top = ground.south + (shape[0] - 0.5) * STEP
    grid = from_origin(ground.west - STEP / 2, top, STEP, STEP)

    def points_in(shapes: list) -> np.ndarray:
        """Grid points covered by each shape, as its number from 1."""
        drawn = [(s, i + 1) for i, s in enumerate(shapes) if not s.is_empty]
        if not drawn:
            return np.zeros(shape, np.int32)
        return rasterize(drawn, shape, transform=grid, dtype="int32")[::-1]

    result = np.broadcast_to(np.array(RULES["elsewhere"], float), (*shape, 4)).copy()
    places, covers = [], []
    for place in sorted([*osm.places, *osm.pois], key=lambda p: p.id):
        if place.geometry.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        for key, values in RULES["by_tag"].items():
            if place.tags.get(key) in values:
                places.append(area.to_local(place.geometry))
                covers.append(values[place.tags[key]])
                break
    # Small places lie inside large ones, so they are drawn last.
    order = np.argsort([-p.area for p in places], kind="stable") if places else []
    drawn = points_in([places[i] for i in order])
    table = np.array([RULES["elsewhere"], *(covers[i] for i in order)], float)
    result[drawn > 0] = table[drawn[drawn > 0]]

    homes = points_in([b.polygon for b in buildings if b.kind in ("house", "shed")]) > 0
    if homes.any():
        rule = RULES["around_houses"]
        near = ndimage.distance_transform_edt(~homes) * STEP
        part = np.clip(1.5 - near / rule["within"], 0, 1)[..., None]
        result = result * (1 - part) + np.array(rule["cover"]) * part
    beds = points_in(list(gardens)) > 0
    result[beds] = RULES["garden"]
    # Patches: grass does not grow evenly, and earth shows through where people walk.
    random = np.random.default_rng(5)
    size = max(shape)
    patchy = np.clip(1 + 0.9 * waves(random, size, max(2, size // 12)), 0.1, 2)
    result[..., 0] *= patchy[: shape[0], : shape[1]]
    result = ndimage.gaussian_filter(result, (0.6, 0.6, 0))
    light = 0.9 + 0.1 * waves(random, size, max(2, size // 40))[: shape[0], : shape[1]]
    result *= (light / np.maximum(result.sum(axis=2), 1e-9))[..., None]
    return np.clip(np.round(result * 255), 0, 255).astype(np.uint8)


def water(area: Area, osm: OsmData, shaped: Shaped) -> np.ndarray:
    """Triangles of the water surface, [n, 3, 3]."""
    west, south, east, north = area.local_bounds
    window = shapely.box(west, south, east, north)
    found = []
    for kind, (width, depth) in WATER.items():
        lines = [
            area.to_local(w.geometry)
            for w in osm.lines
            if w.tags.get("waterway") == kind and w.tags.get("tunnel", "no") == "no"
        ]
        if not lines:
            continue
        shape = shapely.union_all(lines).buffer(width / 2 + BANKS, quad_segs=2) & window
        if shape.is_empty:
            continue
        parts = squares(shapely.set_precision(shapely.segmentize(shape, 20), 0.01), QUARTER)
        flat, _ = triangulate(np.array([p for p in parts if p.geom_type == "Polygon"]))
        level = shaped.surface.at(flat[..., 0].ravel(), flat[..., 1].ravel())
        level = level.reshape(-1, 3, 1) - depth * (1 - FILLED)
        found.append(np.concatenate([flat, level], axis=-1))
    return np.concatenate(found) if found else np.zeros((0, 3, 3))


def lighter(ground: Terrain, plan: Plan, every: int) -> np.ndarray:
    """Heights at every `every`-th grid point. Near roads the lowest height around each point
    is used, so that the coarse ground never comes out through the asphalt."""
    heights = ground.heights
    lowest = ndimage.minimum_filter(heights, 2 * every + 1, mode="nearest")
    grid = from_origin(ground.west, ground.south + len(heights) * STEP, STEP, STEP)
    surfaces = [s for s in (plan.asphalt, plan.sidewalk, plan.verge) if not s.is_empty]
    busy = np.zeros(heights.shape, bool)
    if surfaces:
        # Cells of the grid that a road touches, and then all points around those cells.
        busy = rasterize(surfaces, heights.shape, transform=grid, all_touched=True)[::-1] > 0
        busy = ndimage.maximum_filter(busy, 2 * every + 1, mode="nearest")
    return np.where(busy, lowest, heights)[::every, ::every]
