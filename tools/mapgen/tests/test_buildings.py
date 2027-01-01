import numpy as np
import pytest
import shapely

from mapgen import buildings
from mapgen.area import load_area
from mapgen.buildings import height_of, kind_of, parse_metres, separate
from mapgen.osm import Feature
from mapgen.overture import Building as Outline

AREA = load_area("yangiyol")


def at(x: float, y: float, width: float, depth: float) -> shapely.Geometry:
    """A rectangle in longitude and latitude, given in metres from about the middle."""
    lon, lat = 1 / 83_900, 1 / 111_060
    return shapely.box(
        69.06 + x * lon, 41.11 + y * lat, 69.06 + (x + width) * lon, 41.11 + (y + depth) * lat
    )


@pytest.mark.parametrize(
    ("text", "value"),
    [("12", 12), ("12.5 m", 12.5), ("7,5", 7.5), ("40 ft", None), ("-3", None), ("900", None)],
)
def test_parses_heights(text, value):
    assert parse_metres(text) == value


def test_height_rules_in_order():
    assert height_of({"height": "20", "building:levels": "4"}, "house") == (20, "osm_height")
    assert height_of({"building:levels": "9"}, "apartments") == (27, "osm_levels")
    assert height_of({"building:levels": "900"}, "house")[1] == "estimate"
    assert height_of({}, "house")[1] == "estimate"


def test_kind_from_type_then_area():
    assert kind_of("school", 10) == "school"
    assert kind_of("yes", 12) == "shed"
    assert kind_of("yes", 120) == "house"
    assert kind_of("yes", 5000) == "industrial"


def test_courtyard_survives_and_sources_are_kept():
    ring = shapely.difference(at(0, 0, 40, 40), at(10, 10, 20, 20))
    osm = [Feature("r1", {"building": "school", "building:levels": "2"}, ring)]
    extra = [
        Outline("copy", "Microsoft ML Buildings", "ODbL-1.0", None, None, at(1, 1, 38, 38)),
        Outline("new", "Microsoft ML Buildings", "ODbL-1.0", 5.0, None, at(80, 0, 10, 10)),
        Outline("osm", "OpenStreetMap", "ODbL-1.0", None, None, at(120, 0, 10, 10)),
    ]
    school, house = buildings.build(AREA, osm, extra)
    assert (school.id, school.height, len(school.polygon.interiors)) == ("osm/r1", 6, 1)
    assert school.polygon.area == pytest.approx(1200, rel=0.01)
    assert (house.id, house.height_rule) == ("overture/new", "overture_height")
    assert house.licence == "ODbL-1.0"


def test_overlaps_are_cut_and_copies_dropped():
    def make(name: str, shape: shapely.Geometry) -> buildings.Building:
        return buildings.Building(name, "", "", "house", 4, "estimate", shape)

    first = make("first", shapely.box(0, 0, 10, 10))
    touching = make("touching", shapely.box(8, 0, 18, 10))
    copy = make("copy", shapely.box(1, 1, 11, 11))
    result = separate([first, touching, copy])
    assert [b.id for b in result] == ["first", "touching"]
    assert result[1].polygon.area == pytest.approx(80)
    shapes = np.array([b.polygon for b in result])
    assert shapely.intersection(*shapes).area == 0
