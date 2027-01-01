"""Area configuration and the projection every later step works in."""

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer

AREAS = Path(__file__).resolve().parents[1] / "areas"

# Roads are read this far beyond the area, in degrees (about 2 km). Otherwise two streets
# that meet just outside the border would look disconnected.
MARGIN = 0.02

type BBox = tuple[float, float, float, float]  # west, south, east, north

_to_metres = Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True)


@dataclass(frozen=True)
class Area:
    key: str
    name: str
    osm_url: str
    overture_release: str
    candidates: dict[str, BBox]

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
    return Area(key=key, candidates=candidates, **raw)


def to_metres(geometry):
    """Longitude and latitude to EPSG:32642. Accepts one geometry or an array."""

    def project(points: np.ndarray) -> np.ndarray:
        x, y = _to_metres.transform(points[:, 0], points[:, 1])
        return np.column_stack([x, y])

    return shapely.transform(geometry, project)
