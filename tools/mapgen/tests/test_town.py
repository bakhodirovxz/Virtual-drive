"""Houses, yard walls, trees and street furniture on a small invented street."""

import numpy as np
import pytest
import shapely
from test_streets import AREA, Town, town, way

from mapgen import check, facades, houses, markings, profile, props, shapes
from mapgen.buildings import Building
from mapgen.houses import Textured

MIDDLE = AREA.to_local(shapely.Point(69.061, 41.1125))


def house(name: str, x: float, y: float, w: float, d: float, kind="house", height=3.3) -> Building:
    shape = shapely.box(MIDDLE.x + x, MIDDLE.y + y, MIDDLE.x + x + w, MIDDLE.y + y + d)
    return Building(name, "", "", kind, "tag", height, "estimate", shape)


def street(kind: str = "living_street") -> Town:
    return town(way(1, {1: (-200, 0), 2: (200, 0)}, highway=kind))


def built(here: Town, *standing: Building) -> tuple[Textured, list]:
    ground = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    mesh, _ = houses.build(list(standing), here.graph, here.shaped, ground)
    walls = houses.yard_walls(
        mesh, Textured(), list(standing), here.graph, here.shaped, here.plan, ground, []
    )
    return mesh, walls


def outward(corners: np.ndarray, centre: np.ndarray) -> np.ndarray:
    normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    return (normal * (corners.mean(axis=1) - centre)).sum(axis=1)


L_SHAPE = shapely.Polygon([(0, 0), (16, 0), (16, 6), (6, 6), (6, 14), (0, 14)])


@pytest.mark.parametrize("kind", ["house", "commercial", "market", "school", "industrial", "shed"])
def test_every_kind_is_closed_and_faces_outwards(kind):
    mesh, _ = built(street("primary"), house("h", -8, 30, 16, 10, kind))
    parts = mesh.joined()
    centre = np.array([MIDDLE.x, MIDDLE.y + 35, parts["corners"][..., 2].mean()])
    assert (outward(parts["corners"], centre) > 0).all()
    assert np.isfinite(parts["uvs"]).all()


def test_walls_go_into_the_ground_and_roofs_cover_the_house():
    here = street()
    shape = shapely.transform(L_SHAPE, lambda p: p + [MIDDLE.x, MIDDLE.y + 40])
    home = Building("l", "", "", "house", "tag", 3.3, "estimate", shape)
    mesh, _ = built(here, home)
    parts = mesh.joined()
    corners = parts["corners"][parts["owners"] == 0]
    ring = shapely.get_coordinates(shape)
    ground = here.shaped.ground.at(ring[:, 0], ring[:, 1])
    assert corners[..., 2].min() < ground.min()
    assert corners[..., 2].max() > ground.max() + 3.3 + 0.5  # the roof rises above the walls
    flat = shapely.polygons(corners[..., :2])
    roof = shapely.union_all(flat[shapely.area(flat) > 1e-6].tolist())
    assert shape.difference(roof.buffer(0.01)).area < 0.1


def test_wall_between_two_houses_has_no_windows():
    mesh, _ = built(street(), house("a", 0, 30, 12, 8), house("b", 12.2, 30, 12, 8))
    parts = mesh.joined()
    windows = [number for name, number in houses.LAYER.items() if name.startswith("window_")]
    with_window = parts["corners"][np.isin(parts["layers"], windows)]
    shared = np.abs(with_window[..., 0] - (MIDDLE.x + 12)).max(axis=1) < 0.01
    assert len(with_window) > 0
    assert not shared.any()


def test_shop_opens_to_the_street_only():
    mesh, _ = built(street("primary"), house("shop", -8, 15, 16, 10, "commercial", 4))
    parts = mesh.joined()
    front = parts["corners"][parts["layers"] == houses.LAYER["shopfront"]]
    assert len(front) == 2
    assert front[..., 1] == pytest.approx(MIDDLE.y + 15)


def test_market_stall_opens_without_a_street():
    mesh, _ = built(street(), house("stall", -8, 90, 16, 5, "market", 3.6))
    assert (mesh.joined()["layers"] == houses.LAYER["shutter"]).sum() == 4 * 2


def test_apartment_style_follows_its_levels():
    def style(levels: int) -> str:
        return houses.style_of(house("x", 0, 0, 40, 12, "apartments", levels * 3))

    assert style(9) == "panel"
    assert style(7) == "newbuild"
    assert {houses.style_of(house(str(i), 0, 0, 40, 12, "apartments", 12)) for i in range(40)} == {
        "brick",
        "panel",
        "renovated",
    }


def test_big_market_is_a_hall():
    def style(area: float) -> str:
        return houses.style_of(house("x", 0, 0, area / 20, 20, "market", 6))

    assert style(300) != "hall"
    assert style(2000) == "hall"


def test_style_depends_on_the_id_only():
    assert houses.pick("osm/w1", [1, 2, 3], "tint") == houses.pick("osm/w1", [1, 2, 3], "tint")
    picks = [houses.pick(f"osm/w{i}", [0, 1, 2, 3], "tint") for i in range(400)]
    assert min(np.bincount(picks)) > 60


def test_yard_wall_has_a_gate_and_stays_off_the_road():
    here = street()
    mesh, walls = built(here, house("a", -30, 12, 12, 8), house("b", 5, 12, 12, 8))
    assert walls
    length = sum(w.length for w in walls)
    assert 35 < length < 80
    line = shapely.union_all(walls)
    assert line.distance(here.plan.asphalt) > 1
    assert (shapely.get_coordinates(line)[:, 1] > MIDDLE.y).all()  # no house on the south side
    gates = (mesh.joined()["layers"] == houses.LAYER["gate"]).sum()
    assert gates == 2 * 4  # two gates, each with a front and a back


def test_yard_wall_leaves_side_streets_open():
    here = town(
        way(1, {1: (-200, 0), 5: (0, 0), 2: (200, 0)}, highway="living_street"),
        way(2, {5: (0, 0), 3: (0, 150)}, highway="living_street"),
    )
    _, walls = built(here, house("a", -20, 12, 10, 8), house("b", 10, 12, 10, 8))
    assert walls
    # The rule for every road surface, corners included, less the two centimetres of play.
    assert shapely.union_all(walls).distance(here.plan.asphalt) >= 0.37


def placed(here: Town, *standing: Building, points=()) -> props.Props:
    ground = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    stops = markings.build(here.mesh, here.graph, here.shaped)
    _, walls = built(here, *standing)
    return props.place(
        AREA, here.osm, here.graph, here.shaped, here.plan, list(standing), walls, stops, ground
    )


def test_things_stand_beside_the_road_and_outside_houses():
    here = street("primary")
    standing = [house("a", -30, 11, 40, 8), house("b", 40, 12, 12, 8)]
    things = placed(here, *standing)
    names = {shapes.KINDS[k] for k in things.kinds}
    assert "lamp" in names and names & set(shapes.TREES)
    polygons = [b.polygon for b in standing]
    assert check.town_problems(polygons, [], things, here.plan.asphalt) == []


def test_lamps_reach_over_the_road():
    here = street("primary")
    things = placed(here)
    lamps = things.kinds == shapes.KINDS.index("lamp")
    points, yaws = things.points[lamps], things.yaws[lamps]
    tips = shapely.points(points[:, :2] + 1.6 * np.column_stack([np.cos(yaws), np.sin(yaws)]))
    assert shapely.contains(here.plan.asphalt, tips).all()


def test_traffic_light_looks_at_the_driver():
    from mapgen.osm import Feature

    here = town(
        way(1, {1: (-200, 0), 5: (0, 0), 2: (200, 0)}, highway="primary"),
        way(2, {3: (0, -200), 5: (0, 0), 4: (0, 200)}, highway="primary"),
        points=[Feature("n5", {"highway": "traffic_signals"}, shapely.Point(69.061, 41.1125))],
    )
    things = placed(here)
    lights = things.kinds == shapes.KINDS.index("signal")
    assert lights.sum() == 4
    for point, yaw in zip(things.points[lights], things.yaws[lights], strict=True):
        x, y = point[:2] - (MIDDLE.x, MIDDLE.y)
        # Away from the middle of the junction, where the waiting cars are.
        assert np.cos(yaw) * x + np.sin(yaw) * y > 5
        # Traffic keeps right. The light faces the driver, so the driver's right is its left.
        assert -np.sin(yaw) * x + np.cos(yaw) * y > 0


def test_check_notices_things_on_the_road():
    here = street()
    wrong = props.Props(
        np.array([0]), np.array([[MIDDLE.x, MIDDLE.y, 0.0]]), np.zeros(1), np.ones(1)
    )
    crossing = shapely.LineString([(MIDDLE.x, MIDDLE.y - 20), (MIDDLE.x, MIDDLE.y + 20)])
    block = house("x", 0, -5, 10, 10).polygon
    assert len(check.town_problems([block], [crossing], wrong, here.plan.asphalt)) == 4


def test_models_have_a_detailed_and_a_light_version():
    for name, (full, light) in shapes.models().items():
        fine, coarse = full.joined(), light.joined()
        assert len(coarse["corners"]) < 100 and len(fine["corners"]) < 800, name
        assert len(coarse["corners"]) < len(fine["corners"]), name
        for model in (fine, coarse):
            assert model["corners"][..., 2].min() <= 0 < model["corners"][..., 2].max()
            lengths = np.linalg.norm(model["normals"], axis=-1)
            assert lengths == pytest.approx(1, abs=1e-6), name
        # Both versions fill the same space, or a tree would jump when it comes closer.
        for axis in range(3):
            sizes = [np.ptp(m["corners"][..., axis]) for m in (fine, coarse)]
            assert sizes[0] == pytest.approx(sizes[1], rel=0.4), name


def test_trunks_are_white_at_the_foot():
    for name in shapes.TREES:
        for model in shapes.models()[name]:
            parts = model.joined()
            trunk = np.isin(parts["layers"], [shapes.LAYER["bark"], shapes.LAYER["bark_plane"]])
            high = parts["corners"][trunk][..., 2].max(axis=1)
            white = (parts["tints"][trunk] == shapes.LIME).all(axis=(1, 2))
            assert white.any() and (high[white] <= shapes.LIMED).all(), name
            assert (high[~white] > shapes.LIMED).all(), name


def test_pine_gets_narrow_towards_the_top():
    parts = shapes.models()["pine"][0].joined()
    needles = parts["corners"][parts["layers"] == shapes.LAYER["leaf_pine"]].reshape(-1, 3)
    away, high = np.hypot(needles[:, 0], needles[:, 1]), needles[:, 2]
    middle = (high.min() + high.max()) / 2
    low = away[high < middle].max()
    assert away[high > high.max() - 1].max() < 0.7 * low


def test_things_are_placed_the_same_every_time():
    here, home = street(), house("a", -30, 12, 12, 8)
    one, two = placed(here, home), placed(here, home)
    for name in ("kinds", "points", "yaws", "scales"):
        assert getattr(one, name).tobytes() == getattr(two, name).tobytes()


def test_pictures_of_models_have_cut_out_leaves():
    for name, sheet in zip(shapes.SHEET, shapes.sheets(), strict=True):
        filled = (sheet[..., 3] > 0).mean()
        if name.startswith("leaf"):
            assert 0.4 < filled < 0.8, name
        elif name.startswith("whole"):
            assert 0.15 < filled < 0.8, name


def test_textures_repeat_without_a_seam_in_colour():
    sheets = facades.sheets()
    assert sheets.shape == (len(facades.SHEET), facades.SIZE, facades.SIZE, 4)
    for name, sheet in zip(facades.SHEET, sheets, strict=True):
        # Panels have a joint drawn on one side on purpose.
        if name.startswith(("blank", "window")) and "panel" not in name:
            left, right = sheet[:, :8, :3].mean(), sheet[:, -8:, :3].mean()
            assert abs(left - right) < 25, name


def test_roof_of_a_narrow_bent_house():
    """Centimetre rounding once left a hair-thin spike here, which cannot be triangulated."""
    outline = [(-718.9, 250.7), (-708.86, 246.03), (-711.5, 240.2), (-715.05, 241.79)]
    outline += [(-714.22, 243.65), (-720.77, 246.6)]
    shape = shapely.set_precision(shapely.Polygon(outline), 0.01)
    home = Building("bent", "", "", "house", "tag", 3.3, "estimate", shape)
    mesh, _ = built(street(), home)
    assert len(mesh.joined()["corners"]) > 12
