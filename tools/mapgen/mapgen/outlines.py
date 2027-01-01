"""outlines.bin: the outline of every building, for the map screen and the debug view.

Little-endian, game axes, counted from the area's origin:

    4 bytes  "TOL1"
    u32 x 2  buildings, points
    8 bytes  for each building: u16 points, u8 a number into HEIGHT_RULES, u8 zero,
             i16 x 2 lowest ground beside it and its eaves, in centimetres
    i16 x 2  points: x and z in steps of 1/8 m
"""

import struct

import numpy as np
import shapely

from mapgen.buildings import Building
from mapgen.terrain import Terrain

HEIGHT_RULES = ("osm_height", "osm_levels", "overture_height", "overture_levels", "estimate")
STEPS = 8
ROW = np.dtype([("points", "<u2"), ("rule", "u1"), ("zero", "u1"), ("low", "<i2"), ("high", "<i2")])


def to_bytes(buildings: list[Building], ground: Terrain) -> bytes:
    rings = [
        shapely.get_coordinates(shapely.orient_polygons(b.polygon).exterior)[:-1] for b in buildings
    ]
    points = np.concatenate([np.zeros((0, 2)), *rings])
    steps = np.round(points * STEPS).astype(int)
    if np.abs(steps).max(initial=0) > 32767:
        raise ValueError("A building lies too far from the origin")
    rows = np.zeros(len(buildings), ROW)
    rows["points"] = [len(ring) for ring in rings]
    rows["rule"] = [HEIGHT_RULES.index(b.height_rule) for b in buildings]
    for row, building, ring in zip(rows, buildings, rings, strict=True):
        beside = ground.at(ring[:, 0], ring[:, 1])
        row["low"] = round(beside.min() * 100)
        row["high"] = round((beside.max() + building.height) * 100)
    flat = np.column_stack([steps[:, 0], -steps[:, 1]]).astype("<i2")
    return struct.pack("<4s2I", b"TOL1", len(rows), len(flat)) + rows.tobytes() + flat.tobytes()
