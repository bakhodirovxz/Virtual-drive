from collections import Counter
from pathlib import Path

import numpy as np
import pytest
import shapely

from mapgen import osm, report
from mapgen.area import load_area, to_metres
from mapgen.overture import Building, missing_from_osm
from mapgen.roads import connected_parts, is_drivable

BBOX = (69.04, 41.09, 69.06, 41.11)


@pytest.fixture(scope="module")
def town() -> osm.OsmData:
    return osm.read(Path(__file__).parent / "town.osm", BBOX)


def square(x: float, y: float, size: float) -> shapely.Geometry:
    return shapely.box(x, y, x + size, y + size)


def test_reads_buildings_once_and_keeps_courtyards(town):
    assert sorted(b.id for b in town.buildings) == ["r200", "w110"]
    school = next(b for b in town.buildings if b.id == "r200")
    assert len(shapely.get_parts(school.geometry)[0].interiors) == 1


def test_counts_an_outline_that_does_not_close(town):
    assert town.broken == 1  # r202


def test_skips_what_is_outside_the_window(town):
    assert sorted(p.id for p in town.pois) == ["n40", "r200"]


def test_finds_roads_that_join_the_network_nowhere(town):
    parts = connected_parts(filter(is_drivable, town.roads))
    assert parts == [{"w100", "w101"}, {"w102"}]


def test_summary_counts(town):
    summary = report.summarise(BBOX, town, [], np.array([], dtype=bool))
    assert (summary.osm_buildings, summary.with_levels, summary.with_height) == (2, 1, 0)
    assert summary.pois == Counter({"shop=bakery": 1, "amenity=school": 1})
    assert summary.points["traffic_signals"] == 1
    assert summary.restrictions == 1
    assert [road for _, road in summary.loose_parts] == ["w102"]
    # 0.002 degrees of longitude at 41.1 north are 168 m.
    assert summary.roads["primary"].km == pytest.approx(0.168, abs=0.001)
    assert summary.roads["primary"].missing_km["lanes"] == 0
    assert summary.roads["residential"].missing_km["lanes"] > 0


def test_roads_are_cut_at_the_border(town):
    half = (69.04, 41.09, 69.051, 41.11)
    summary = report.summarise(half, town, [], np.array([], dtype=bool))
    assert summary.roads["primary"].km == pytest.approx(0.084, abs=0.001)


def test_overture_building_counts_only_when_osm_lacks_it():
    existing = np.array([square(0, 0, 10)])
    same, neighbour, far = square(2, 2, 10), square(9.5, 0, 10), square(50, 0, 10)
    inside = square(1, 1, 3)
    result = missing_from_osm(np.array([same, neighbour, far, inside]), existing)
    assert result.tolist() == [False, True, True, False]


def test_report_is_the_same_every_time(town):
    extra = [Building("a", "Other", "ODbL-1.0", None, None, square(69.055, 41.105, 0.0002))]
    area = load_area("yangiyol")
    first = report.render(area, town, extra, {})
    assert first == report.render(area, town, extra, {})
    assert "| OSM binolari | 2 | 2 |" in first


def test_metres_have_the_right_scale():
    line = to_metres(shapely.LineString([(69.05, 41.1), (69.05, 41.11)]))
    assert shapely.length(line) == pytest.approx(1110.6, abs=2)


def test_unknown_area_is_explained():
    with pytest.raises(SystemExit, match="yangiyol"):
        load_area("nowhere")
