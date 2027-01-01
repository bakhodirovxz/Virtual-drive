import json
import struct
from pathlib import Path

import numpy as np
import pytest
from test_town import house

from mapgen import collision, outlines
from mapgen.terrain import Terrain

CONTENT = Path(__file__).resolve().parents[3] / "packages" / "content"


def test_outline_keeps_place_height_and_rule():
    ground = Terrain(-3000, -3000, 300, np.full((1201, 1201), 12.0))
    home = house("a", 30, 20, 12, 8, "house", 3.5)
    data = outlines.to_bytes([home], ground)
    magic, buildings, points = struct.unpack_from("<4s2I", data)
    assert (magic, buildings, points) == (b"TOL1", 1, 4)
    row = np.frombuffer(data, outlines.ROW, 1, 12)[0]
    assert (row["points"], row["low"], row["high"]) == (4, 1200, 1550)
    assert outlines.HEIGHT_RULES[row["rule"]] == home.height_rule
    flat = np.frombuffer(data, "<i2", offset=20).reshape(-1, 2) / outlines.STEPS
    west, south, east, north = home.polygon.bounds
    assert sorted({*flat[:, 0]}) == pytest.approx([west, east], abs=1 / 16)
    assert sorted({*flat[:, 1]}) == pytest.approx([-north, -south], abs=1 / 16)


def test_every_surface_has_a_friction_in_content():
    known = json.loads((CONTENT / "surfaces.json").read_text(encoding="utf-8"))["surfaces"]
    assert {*collision.SURFACES, "ground"} == {*known}
