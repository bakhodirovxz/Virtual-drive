"""An old quarter on a small invented street, and what local knowledge adds to the map."""

from dataclasses import replace

import numpy as np
import pytest
import shapely
from pyproj import Transformer
from test_streets import AREA, town, way
from test_town import MIDDLE, house

from mapgen import barriers, check, houses, mahalla, profile, props
from mapgen.houses import Textured
from mapgen.osm import Feature, OsmData, with_local_knowledge

TO_DEGREES = Transformer.from_crs("EPSG:32642", "EPSG:4326", always_xy=True)


def degrees(x: float, y: float) -> tuple[float, float]:
    """Metres from the middle of the test town to longitude and latitude."""
    east, north = AREA.origin
    return TO_DEGREES.transform(east + MIDDLE.x + x, north + MIDDLE.y + y)


def ring(west: float, south: float, east: float, north: float) -> list:
    return [degrees(*p) for p in ((west, south), (east, south), (east, north), (west, north))]


QUARTER = replace(AREA, mahallas=(ring(-150, -60, 150, 60),))


def guessed(name: str, x: float, y: float, w: float, d: float, kind: str = "house"):
    return replace(house(name, x, y, w, d, kind), id=f"overture/{name}", kind_rule="area")


@pytest.fixture(scope="module")
def built():
    here = town(way(1, {1: (-200, 0), 2: (200, 0)}, highway="living_street"))
    ground = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    standing = [
        guessed("block", -60, 8, 70, 30, "industrial"),  # several houses drawn as one
        guessed("outside", -190, 8, 20, 15, "commercial"),
        replace(house("osm", 60, 10, 20, 15, "school"), id="osm/w1"),
    ]
    quarter = mahalla.build(QUARTER, OsmData(), here.graph, here.shaped, here.plan, standing)
    mesh, detail = Textured(), Textured()
    walls = mahalla.walls(mesh, detail, quarter, ground)
    return here, ground, standing, quarter, mesh, walls


def test_houses_touch_their_neighbours(built):
    quarter = built[3]
    homes = [b.polygon for b in quarter.buildings if b.kind == "house" and b.style]
    assert len(quarter.yards) > 20
    tree = shapely.STRtree(homes)
    a, b = tree.query(homes, predicate="dwithin", distance=0.05)
    attached = set(a[a != b].tolist())
    assert len(attached) > 0.9 * len(homes)


def test_every_yard_has_a_house_and_a_gate_to_the_street(built):
    _, _, _, quarter, mesh, _ = built
    homes = shapely.STRtree([b.polygon for b in quarter.buildings])
    for yard in quarter.yards:
        assert len(homes.query(yard.shape.buffer(-0.2), predicate="intersects")), yard.key
    parts = mesh.joined()
    gates = parts["corners"][parts["layers"] == houses.LAYER["gate"]].mean(axis=1)
    spots = shapely.points(gates[:, :2])
    for yard in quarter.yards:
        assert shapely.distance(yard.front, spots).min() < 0.5, yard.key


def test_a_block_becomes_several_houses_and_known_buildings_stay(built):
    _, _, standing, quarter, _, _ = built
    assert standing[1] in quarter.buildings  # outside the quarter
    assert standing[2] in quarter.buildings  # known from OSM
    block = standing[0].polygon
    parts = [b for b in quarter.buildings if b.polygon.intersection(block).area > 20]
    assert len(parts) >= 4
    assert all(b.kind in ("house", "shed", "greenhouse") for b in parts)
    assert {b.source for b in quarter.buildings} >= {mahalla.ASSUMED}


def test_nothing_overlaps_or_stands_on_the_road(built):
    here, ground, _, quarter, _, walls = built
    shapes = np.array([b.polygon for b in quarter.buildings])
    assert shapely.is_valid(shapes).all()
    a, b = shapely.STRtree(shapes).query(shapes, predicate="intersects")
    shared = shapely.area(shapely.intersection(shapes[a[a < b]], shapes[b[a < b]]))
    assert shared.max(initial=0) < 0.3
    things = props.place(
        QUARTER, OsmData(), here.graph, here.shaped, here.plan, quarter.buildings, walls, [],
        ground, gardens=quarter.gardens,
    )  # fmt: skip
    assert check.town_problems(list(shapes), walls, things, here.plan.asphalt) == []
    planted = shapely.union_all(quarter.gardens)
    assert shapely.contains_xy(planted, things.points[:, :2]).sum() > 20


def test_the_same_input_gives_the_same_quarter(built):
    here, _, standing, quarter, _, _ = built
    again = mahalla.build(QUARTER, OsmData(), here.graph, here.shaped, here.plan, standing)
    assert again.buildings == quarter.buildings


def test_an_area_without_old_quarters_is_left_alone(built):
    here, _, standing, *_ = built
    same = mahalla.build(AREA, OsmData(), here.graph, here.shaped, here.plan, standing)
    assert same.buildings == standing and not same.yards


def test_local_knowledge_adds_and_corrects():
    field = Feature("w5", {"landuse": "farmland", "name": "x"}, shapely.box(0, 0, 1, 1))
    data = with_local_knowledge(
        OsmData(places=[field]),
        [
            {"tags": {"barrier": "lift_gate"}, "point": [69.06, 41.11]},
            {"tags": {"amenity": "parking"}, "ring": ring(0, 0, 10, 10)},
        ],
        {"w5": {"landuse": "old_orchard"}},
    )
    assert data.places[0].tags == {"landuse": "old_orchard", "name": "x"}
    assert field.tags["landuse"] == "farmland"
    assert data.places[1].geometry.geom_type == "Point"
    assert data.pois[0].geometry.geom_type == "Polygon"


def test_blocks_stand_between_lanes_and_open_at_crossings():
    here = town(
        way(1, {1: (-200, 0), 2: (0, 0), 3: (200, 0)}, highway="primary", oneway="yes"),
        way(2, {2: (0, 0), 4: (0, 80)}, highway="living_street"),
    )
    half = here.graph.edges[0].half_width
    line = shapely.LineString([degrees(-150, half), degrees(150, half)])
    osm = OsmData(places=[Feature("w9", {"barrier": "block"}, line)])
    mesh = Textured()
    built = barriers.blocks(mesh, AREA, osm, here.graph, here.shaped, [])
    crossing = shapely.LineString([(MIDDLE.x, MIDDLE.y), (MIDDLE.x, MIDDLE.y + 80)])
    assert sum(b.length for b in built) > 280
    assert min(b.distance(crossing) for b in built) > 2
    points = mesh.joined()["corners"].reshape(-1, 3)
    above = points[:, 2] - here.shaped.surface.at(points[:, 0], points[:, 1])
    assert above.max() == pytest.approx(barriers.HIGH, abs=0.15)  # follows the hills
    assert above.min() < 0


def test_lift_gate_stands_beside_the_way_in():
    here = town(way(1, {1: (-200, 0), 2: (200, 0)}, highway="living_street"))
    ground = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    gate = Feature("local0", {"barrier": "lift_gate"}, shapely.Point(degrees(20, 0)))
    detail = Textured()
    osm = OsmData(places=[gate])
    assert barriers.lift_gates(detail, AREA, osm, here.shaped, ground) == 1
    points = detail.joined()["corners"].reshape(-1, 3)
    low = points[points[:, 2] < points[:, 2].min() + 1.5]
    assert np.abs(low[:, 1] - MIDDLE.y).min() > 1.8  # room for a car
