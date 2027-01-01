"""Railway tracks, and the ditches beside small streets."""

import numpy as np
import shapely
from test_streets import AREA, town, way
from test_town import MIDDLE

from mapgen import collision, markings, profile, props, rails, shapes
from mapgen.houses import Textured
from mapgen.osm import Way


def railway(**tags: str) -> Way:
    """North to south, 60 m east of the middle, across the street of `here`."""
    line = shapely.LineString([(69.06172, 41.1095), (69.06172, 41.1155)])
    return Way("w90", {"railway": "rail", **tags}, line, (90, 91))


def tracks(**tags: str):
    here = town(
        way(1, {1: (-200, 0), 2: (200, 0)}, highway="primary"),
        lines=[railway(**tags)],
        whole_tiles=True,
    )
    floor = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    return here, floor, rails.build(AREA, here.osm, here.plan, floor)


def test_only_rails_cross_a_road():
    here, _, made = tracks()
    road = here.plan.asphalt
    for name in ("ballast", "sleeper"):
        middle = made.mesh.of(name).mean(axis=1)
        assert len(middle) and not shapely.contains_xy(road, middle[:, :2]).any(), name
    steel = made.mesh.of("rail").mean(axis=1)
    on_road = shapely.contains_xy(road, steel[:, :2])
    assert on_road.any()
    above = steel[on_road, 2] - here.shaped.surface.at(steel[on_road, 0], steel[on_road, 1])
    assert np.abs(above).max() < 0.25  # a car drives over them


def test_bed_lies_on_the_ground_and_is_even():
    _, floor, made = tracks()
    bed = made.mesh.of("ballast").reshape(-1, 3)
    above = bed[:, 2] - floor.at(bed[:, 0], bed[:, 1])
    assert above.min() > -1.5 and above.max() < 2.5
    steel = made.mesh.of("rail")
    rise = np.ptp(steel[..., 2], axis=1) / np.linalg.norm(
        np.ptp(steel[..., :2], axis=1), axis=1
    ).clip(1)
    assert np.median(rise) < 0.05


def test_masts_stand_beside_the_wired_track_only():
    assert tracks()[2].masts == []
    here, floor, made = tracks(electrified="contact_line")
    things = props.place(
        AREA, here.osm, here.graph, here.shaped, here.plan, [], [], [], floor, made.masts
    )
    mast = things.kinds == shapes.KINDS.index("mast")
    assert mast.sum() >= 8
    away = np.abs(things.points[mast, 0] - (MIDDLE.x + 60))
    assert (away > 1.9).all() and (away < 6).all()
    mesh = Textured()
    rails.wires(mesh, made)
    points = mesh.joined()["corners"].reshape(-1, 3)
    assert (points[:, 2] - floor.at(points[:, 0], points[:, 1])).min() > 4.5


def test_cars_bump_into_the_bed():
    here, floor, made = tracks()
    things = props.Props(np.zeros(0, int), np.zeros((0, 3)), np.zeros(0), np.ones(0))
    with_, without = (
        sum(len(f) for f in collision.files(Textured(), m, things, floor).values())
        for m in (made.mesh, here.mesh.__class__())
    )
    assert with_ > without


def test_ditch_stays_beside_the_road():
    here = town(way(1, {1: (-300, 0), 2: (300, 0)}, highway="living_street"))
    found = 0
    for number in range(1, 9):  # about half of all streets have one
        here = town(way(number, {1: (-300, 0), 2: (300, 0)}, highway="living_street"))
        before = len(here.mesh.joined()[0])
        markings.ditches(here.mesh, here.graph, here.shaped)
        water = here.mesh.of("ditch")
        assert (len(here.mesh.joined()[0]) > before) == (len(water) > 0)
        if len(water):
            found += 1
            middle = water.mean(axis=1)
            assert not shapely.contains_xy(here.plan.asphalt, middle[:, :2]).any()
    assert 1 <= found <= 7
