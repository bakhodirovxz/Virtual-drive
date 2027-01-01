"""Ground height on a regular grid, from a surface model that still contains roofs and trees."""

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import rasterio
import shapely
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject
from scipy import ndimage

from mapgen.area import Area
from mapgen.osm import Way
from mapgen.roads import is_drivable

STEP = 5  # metres between grid points. 500 m tiles share their border points.
EDGE = 300  # metres read beyond the area, so filters have real data at the border
# Roofs and tree crowns are narrower than this; hills and river banks are wider.
BUMP_WIDTH = 120
SMOOTH = 30  # metres, standard deviation
ROAD_SMOOTH = 60
ROAD_REACH = 20  # metres on each side where the road's smoother height is used
REACH = 2 * ROAD_REACH  # metres, how far distances are measured
ROAD_KEEP_OUT = 8  # canals are not dug this close to a road: it crosses on a culvert
BANK = 5  # metres from full depth to ground level

# Width and depth in metres.
WATER = {
    "river": (20, 3.0),
    "canal": (8, 1.8),
    "stream": (4, 1.0),
    "ditch": (2, 0.6),
    "drain": (2, 0.6),
}


@dataclass(frozen=True)
class Terrain:
    west: float
    south: float
    base: float  # height above sea level of zero in the game
    heights: np.ndarray  # metres above base, [north, east], south row first

    def at(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        """Height at points given in metres east and north, between grid points too."""
        rows = (np.asarray(y) - self.south) / STEP
        columns = (np.asarray(x) - self.west) / STEP
        return ndimage.map_coordinates(self.heights, [rows, columns], order=1, mode="nearest")


def build(area: Area, elevation: Path, roads: list[Way]) -> Terrain:
    """Bare ground, smooth along roads. Canals and embankments come with the road profile."""
    west, south, east, north = area.local_bounds
    west, south, east, north = west - EDGE, south - EDGE, east + EDGE, north + EDGE
    surface = _read(area, elevation, (west, south, east, north))
    ground = flatten_bumps(surface)
    lanes = [area.to_local(w.geometry) for w in roads if is_drivable(w)]
    ground = smooth_along_roads(ground, distance_to(lanes, ground.shape, west, south))

    cut = EDGE // STEP
    ground = ground[cut:-cut, cut:-cut]
    # Whole metres, and low enough that the deepest canal stays above zero.
    base = float(np.floor(ground.min() - max(depth for _, depth in WATER.values())))
    return Terrain(west + EDGE, south + EDGE, base, ground - base)


def _read(area: Area, path: Path, bounds: tuple[float, ...]) -> np.ndarray:
    west, south, east, north = bounds
    x0, y0 = area.origin
    shape = (int((north - south) / STEP) + 1, int((east - west) / STEP) + 1)
    result = np.full(shape, np.nan, dtype=np.float64)
    with rasterio.open(path) as source:
        reproject(
            rasterio.band(source, 1),
            result,
            # Grid points are pixel centres, so the raster starts half a step outside.
            dst_transform=from_origin(x0 + west - STEP / 2, y0 + north + STEP / 2, STEP, STEP),
            dst_crs="EPSG:32642",
            dst_nodata=np.nan,
            resampling=Resampling.bilinear,
        )
    if np.isnan(result).any():
        raise SystemExit(f"{path.name} does not cover the whole area")
    return result[::-1]


def flatten_bumps(surface: np.ndarray) -> np.ndarray:
    """Removes what is narrower than BUMP_WIDTH and higher than its surroundings."""
    size = BUMP_WIDTH // STEP + 1
    # A little smoothing first, or one noisy low pixel would pull its whole window down.
    calm = ndimage.gaussian_filter(surface, 10 / STEP, mode="nearest")
    opened = ndimage.grey_opening(calm, size=(size, size), mode="nearest")
    return ndimage.gaussian_filter(opened, SMOOTH / STEP, mode="nearest")


def smooth_along_roads(ground: np.ndarray, near_road: np.ndarray) -> np.ndarray:
    smoother = ndimage.gaussian_filter(ground, ROAD_SMOOTH / STEP, mode="nearest")
    weight = np.clip(1 - near_road / REACH, 0, 1)
    return ground + (smoother - ground) * weight


def water_depth(area: Area, terrain: Terrain, lines: list[Way]) -> np.ndarray:
    """How deep canals and rivers are dug at every grid point."""
    dug = np.zeros_like(terrain.heights)
    for kind, (width, depth) in WATER.items():
        shapes = [
            area.to_local(w.geometry)
            for w in lines
            if w.tags.get("waterway") == kind and w.tags.get("tunnel", "no") == "no"
        ]
        if not shapes:
            continue
        distance = distance_to(shapes, dug.shape, terrain.west, terrain.south)
        dug = np.maximum(dug, depth * np.clip(1 - (distance - width / 2) / BANK, 0, 1))
    return dug


def distance_to(
    shapes: list[shapely.Geometry], grid: tuple[int, int], west: float, south: float
) -> np.ndarray:
    """Distance from every grid point to the nearest line, exact up to REACH.

    Each piece of a line only looks at the grid around it. Asking for the nearest line
    at each of a million grid points gives the same numbers 40 times slower.
    """
    result = np.full(grid, float(REACH))
    for shape in shapes:
        # Short pieces keep each window small.
        points = shapely.get_coordinates(shapely.segmentize(shape, REACH))
        points = (points - (west, south)) / STEP
        for start, end in zip(points[:-1], points[1:], strict=True):
            _measure(result, start, end)
    return result


def _measure(result: np.ndarray, start: np.ndarray, end: np.ndarray) -> None:
    """Lowers the distances around one straight piece, given in grid steps."""
    reach = REACH / STEP
    size = (result.shape[1], result.shape[0])
    x0, y0 = np.clip(np.floor(np.minimum(start, end) - reach), 0, size).astype(int)
    x1, y1 = np.clip(np.ceil(np.maximum(start, end) + reach) + 1, 0, size).astype(int)
    if x0 >= x1 or y0 >= y1:
        return
    (dx, dy), x = end - start, np.arange(x0, x1) - start[0]
    y = (np.arange(y0, y1) - start[1])[:, None]
    along = np.clip((x * dx + y * dy) / max(dx * dx + dy * dy, 1e-12), 0, 1)
    distance = np.hypot(x - along * dx, y - along * dy) * STEP
    window = result[y0:y1, x0:x1]
    np.minimum(window, distance, out=window)
