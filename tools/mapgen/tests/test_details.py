"""Doors, balconies and other parts that only the detailed version of a house has."""

import numpy as np
import pytest
import shapely
from test_streets import AREA, town, way
from test_town import MIDDLE, built, house, outward, street

from mapgen import check, details, houses, markings, profile, props, shapes
from mapgen.houses import LAYER, Textured
from mapgen.osm import Feature


def detailed(kind: str, height: float = 3.3, here=None) -> tuple[dict, houses.Walls]:
    here = here or street("primary")
    ground = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    home = house("h", -15, 20, 30, 12, kind, height)
    _, walls = houses.build([home], here.graph, here.shaped, ground)
    return details.build([home], walls).joined(), walls


def layers(parts: dict) -> set[str]:
    names = {number: name for name, number in LAYER.items()}
    return {names[n] for n in parts["layers"].tolist()}


@pytest.mark.parametrize(
    ("kind", "height", "expected"),
    [
        ("house", 3.3, {"door_house", "blank_brick"}),
        ("apartments", 12, {"door_entrance", "balcony", "balcony_glazed"}),
        ("school", 7, {"door_entrance"}),
        ("industrial", 8, {"gate"}),
    ],
)
def test_every_kind_gets_its_own_parts(kind, height, expected):
    parts, _ = detailed(kind, height)
    assert expected <= layers(parts)
    assert np.isfinite(parts["corners"]).all() and np.isfinite(parts["uvs"]).all()


def test_details_stay_close_to_the_house():
    for kind, height in (("house", 3.3), ("apartments", 12), ("commercial", 4), ("market", 4)):
        parts, walls = detailed(kind, height)
        low = np.array([MIDDLE.x - 15, MIDDLE.y + 20]) - 3.2
        high = low + (30, 12) + np.array(6.4)
        flat = parts["corners"][..., :2]
        assert (flat >= low).all() and (flat <= high).all(), kind
        assert parts["corners"][..., 2].min() >= walls.foot.min() - 0.31


def test_balconies_start_above_the_ground_floor():
    parts, walls = detailed("apartments", 12)
    balcony = np.isin(parts["layers"], [LAYER["balcony"], LAYER["balcony_glazed"]])
    assert balcony.any()
    assert parts["corners"][balcony][..., 2].min() > walls.foot[0] + 2.5


def test_parapet_has_no_gap_at_the_corners():
    parts, walls = detailed("commercial", 4)
    top = walls.top[0] + details.PARAPET
    lid = np.isclose(parts["corners"][..., 2], top).all(axis=1)
    a, b, c = (parts["corners"][lid][:, i, :2] for i in range(3))
    u, v = b - a, c - a
    area = np.abs(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]).sum() / 2
    thick = details.PARAPET_THICK
    assert area == pytest.approx(30 * 12 - (30 - 2 * thick) * (12 - 2 * thick), rel=1e-3)


def test_same_house_gets_the_same_details():
    one, two = detailed("apartments", 12)[0], detailed("apartments", 12)[0]
    for name in one:
        assert (one[name] == two[name]).all()


def test_boxes_face_outwards():
    mesh = Textured()
    at, ahead = np.array([[5.0, 7.0]]), np.array([[0.6, 0.8]])
    houses.boxes(mesh, at, ahead, 2, 1, -1, 3, 4, "plain", (255, 255, 255))
    corners = mesh.joined()["corners"]
    assert len(corners) == 12
    assert (outward(corners, np.array([5, 7, 3.5])) > 0).all()


def test_yard_walls_get_caps_posts_and_a_pipe():
    here, extra = street(), Textured()
    ground = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    homes = [house("a", -30, 8, 12, 8), house("b", -30, -16, 12, 8)]
    args = (homes, here.graph, here.shaped, here.plan, ground, [])
    walls = houses.yard_walls(Textured(), extra, *args)
    parts = extra.joined()
    yellow = (parts["tints"][:, 0] == (222, 178, 42)).all(axis=1)
    pipe = parts["corners"][yellow]
    assert len(walls) == 2 and yellow.any()
    assert (pipe[..., 1] > MIDDLE.y).all()  # only on one side of the street


def crossing():
    return town(
        way(1, {1: (-200, 0), 7: (-80, 0), 5: (0, 0), 2: (200, 0)}, highway="primary"),
        way(2, {3: (0, -200), 5: (0, 0), 4: (0, 200)}, highway="living_street"),
        points=[
            Feature("n7", {"highway": "crossing"}, shapely.Point(69.061 - 80 / 83_900, 41.1125))
        ],
    )


def test_signs_stand_on_the_right_and_face_the_driver():
    here = crossing()
    ground = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    _, walls = built(here)
    things = props.place(AREA, here.osm, here.graph, here.shaped, here.plan, [], walls, [], ground)
    found = {}
    for name in ("sign_crossing", "sign_yield", "sign_main"):
        rows = things.kinds == shapes.KINDS.index(name)
        found[name] = things.points[rows][:, :2] - (MIDDLE.x, MIDDLE.y), things.yaws[rows]
    points, yaws = found["sign_yield"]
    assert len(points) == 2
    for (x, y), yaw in zip(points, yaws, strict=True):
        assert np.sin(yaw) * y > 0.9 * abs(y)  # turned away from the junction
        assert x * np.sign(y) < 0  # coming from the north the right side is west
    points, _ = found["sign_crossing"]
    assert len(points) == 2 and (np.abs(points[:, 0] + 80) < 4).all()
    assert check.town_problems([], [], things, here.plan.asphalt) == []


def test_wires_hang_between_neighbouring_poles():
    pole = shapes.KINDS.index("pole")
    points = np.array([[0.0, 0, 5], [40, 0, 6], [400, 0, 5]])
    things = props.Props(np.full(3, pole), points, np.full(3, np.pi), np.ones(3))
    mesh = Textured()
    props.wires(mesh, things)
    corners = mesh.joined()["corners"]
    assert corners[..., 0].min() == pytest.approx(0) and corners[..., 0].max() == pytest.approx(40)
    assert corners[..., 2].min() > 5 + 6  # high enough for a truck


def test_road_wear_lies_on_the_road():
    here = street("primary")
    markings.wear(here.mesh, here.graph, here.shaped)
    patch, cover = here.mesh.of("patch"), here.mesh.of("manhole")
    assert len(patch) and len(cover) and len(cover) % 2 == 0
    assert check.ground_above_road(here.mesh, here.shaped.ground) <= 0.2
    for corners in (patch, cover):
        flat = shapely.polygons(corners[..., :2])
        assert shapely.contains_properly(here.plan.asphalt.buffer(0.05), flat).all()
