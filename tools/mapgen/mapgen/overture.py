"""Overture buildings, and which of them OpenStreetMap does not have."""

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import shapely

OSM = "OpenStreetMap"

# Two outlines are the same building when they share this much of the smaller one.
# Smaller overlaps are neighbours whose outlines were drawn a little wrong.
SAME_BUILDING = 0.2


@dataclass(frozen=True)
class Building:
    id: str
    dataset: str
    licence: str
    height: float | None
    levels: int | None
    geometry: shapely.Geometry


def read(path: Path) -> list[Building]:
    table = pq.read_table(path, columns=["id", "sources", "height", "num_floors", "geometry"])
    buildings = []
    for row in table.to_pylist():
        # The entry without a property describes the outline, others only one attribute.
        sources = row["sources"] or [{}]
        outline = next((s for s in sources if not s.get("property")), sources[0])
        buildings.append(
            Building(
                id=row["id"],
                dataset=outline.get("dataset") or "unknown",
                licence=outline.get("license") or "",
                height=row["height"],
                levels=row["num_floors"],
                geometry=shapely.from_wkb(row["geometry"]),
            )
        )
    return sorted(buildings, key=lambda b: b.id)


def missing_from_osm(candidates: np.ndarray, osm_buildings: np.ndarray) -> np.ndarray:
    """True for each candidate outline, in metres, that no OSM building covers."""
    missing = np.ones(len(candidates), dtype=bool)
    if len(osm_buildings) == 0 or len(candidates) == 0:
        return missing
    tree = shapely.STRtree(osm_buildings)
    mine, other = tree.query(candidates, predicate="intersects")
    shared = shapely.area(shapely.intersection(candidates[mine], osm_buildings[other]))
    smaller = np.minimum(shapely.area(candidates[mine]), shapely.area(osm_buildings[other]))
    missing[mine[shared > SAME_BUILDING * smaller]] = False
    return missing
