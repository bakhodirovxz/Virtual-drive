"""Area configuration and the coordinates every later step works in."""

import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer

AREAS = Path(__file__).resolve().parents[1] / "areas"

# Roads are read this far beyond the area, in degrees (about 2 km). Otherwise two streets
# that meet just outside the border would look disconnected.
MARGIN = 0.02

TILE = 500  # metres, one set of files
QUARTER = 250  # metres, one piece that is drawn in full or in light detail

type BBox = tuple[float, float, float, float]  # west, south, east, north

_to_metres = Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True)


@dataclass(frozen=True)
class Area:
    key: str
    name: str
    osm_url: str
    elevation_url: str
    overture_release: str
    bbox: BBox  # the chosen one
    candidates: dict[str, BBox]  # all that the data report compares
    # Where a visit starts: metres east and north of the origin, and degrees from north.
    start: tuple[float, float, float]
    # Old quarters where houses touch each other, as rings of longitude and latitude.
    mahallas: tuple = ()
    # What someone who knows the place adds: tags with a point or a ring.
    additions: tuple = ()
    # Better tags for things in OpenStreetMap, by their id.
    corrections: dict = field(default_factory=dict)

    @property
    def search_bbox(self) -> BBox:
        """Covers every candidate plus the margin."""
        west, south, east, north = zip(*self.candidates.values(), strict=True)
        return (
            min(west) - MARGIN,
            min(south) - MARGIN,
            max(east) + MARGIN,
            max(north) + MARGIN,
        )

    @property
    def origin(self) -> tuple[float, float]:
        """Centre of the area in EPSG:32642, rounded so tiles start on a 500 m grid."""
        west, south, east, north = self.bbox
        x, y = _to_metres.transform((west + east) / 2, (south + north) / 2)
        return round(x / TILE) * TILE, round(y / TILE) * TILE

    def to_local(self, geometry):
        """Longitude and latitude to metres east and north of the origin.

        The game's Z axis points south, so Z = -north. Only the exporter flips it.
        """
        x0, y0 = self.origin
        return shapely.transform(to_metres(geometry), lambda points: points - (x0, y0))

    @property
    def local_bounds(self) -> BBox:
        """The largest upright rectangle of whole tiles that touches the area."""
        west, south, east, north = shapely.bounds(self.to_local(shapely.box(*self.bbox)))
        down, up = np.floor, np.ceil
        return tuple(
            float(edge(v / TILE) * TILE)
            for edge, v in ((down, west), (down, south), (up, east), (up, north))
        )


def load_area(key: str) -> Area:
    path = AREAS / f"{key}.json"
    if not path.is_file():
        known = ", ".join(sorted(p.stem for p in AREAS.glob("*.json")))
        raise SystemExit(f"Unknown area {key!r}. Known areas: {known}")
    raw = json.loads(path.read_text(encoding="utf-8"))
    candidates = {name: tuple(bbox) for name, bbox in raw.pop("candidates").items()}
    for name, (west, south, east, north) in candidates.items():
        if not (west < east and south < north):
            raise SystemExit(f"{path}: {name} must be west, south, east, north")
    bbox = tuple(raw.pop("bbox"))
    if bbox not in candidates.values():
        raise SystemExit(f"{path}: bbox must be one of the candidates")
    return Area(key=key, bbox=bbox, candidates=candidates, **raw)


def to_metres(geometry):
    """Longitude and latitude to EPSG:32642. Accepts one geometry or an array."""

    def project(points: np.ndarray) -> np.ndarray:
        x, y = _to_metres.transform(points[:, 0], points[:, 1])
        return np.column_stack([x, y])

    return shapely.transform(geometry, project)
