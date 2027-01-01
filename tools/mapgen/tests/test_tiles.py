"""The files that the game loads: cutting, rounding, levels of detail, collision, budget."""

import struct

import numpy as np
import pytest
import shapely
from test_streets import AREA, town, way
from test_town import MIDDLE, house

from mapgen import (
    budget,
    collision,
    export,
    ground,
    houses,
    markings,
    profile,
    props,
    rails,
    shapes,
    streets,
    tiles,
)
from mapgen.area import QUARTER, TILE
from mapgen.houses import Textured
from mapgen.mesh import Mesh
from mapgen.osm import Feature, OsmData
from mapgen.terrain import Terrain


def street_town() -> tuple:
    here = town(
        way(1, {1: (-700, 0), 5: (0, 0), 2: (700, 0)}, highway="primary"),
        way(2, {3: (0, -300), 5: (0, 0), 4: (20, 300)}, highway="living_street"),
        whole_tiles=True,
    )
    floor = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    markings.wear(here.mesh, here.graph, here.shaped)
    homes = [house(f"h{i}", -400 + 40 * i, 20, 16, 10) for i in range(20)]
    homes += [house("flats", 60, -50, 60, 14, "apartments", 12)]
    mesh, sides = houses.build(homes, here.graph, here.shaped, floor)
    extra = Textured()
    args = (homes, here.graph, here.shaped, here.plan, floor, [])
    walls = houses.yard_walls(mesh, extra, *args)
    things = props.place(
        AREA, here.osm, here.graph, here.shaped, here.plan, homes, walls, [], floor
    )
    files = export.models(
        AREA, here.osm, here.graph, here.shaped, here.plan, here.mesh, homes, mesh, sides, extra,
        things, floor, rails.Tracks(),
    )  # fmt: skip
    return files, here, homes, mesh, things, floor


@pytest.fixture(scope="module")
def built():
    return street_town()[:2]


def places(part: tiles.Part) -> np.ndarray:
    """Corners in metres, game axes."""
    return part.corners["place"][:, :3] / tiles.STEPS[[0, 2, 1]] + part.origin


def test_ground_meets_exactly_at_the_border_of_tiles(built):
    files, _ = built
    for level in ("full", "light"):
        rims = []
        for name, side in (("-1_0", "right"), ("0_0", "left")):
            parts = [p for p in files[f"{name}/{level}.glb"] if p.material == "ground"]
            points = np.concatenate([places(p) for p in parts])
            on = points[np.isclose(points[:, 0], 0)]
            assert len(on), side
            rims.append({tuple(p) for p in on.round(4).tolist()})
        assert rims[0] == rims[1]


def test_every_tile_has_all_levels(built):
    files, _ = built
    for level, most in (("full", 8), ("light", 8), ("far", 3)):
        names = [n for n in files if n.endswith(f"/{level}.glb")]
        assert len(names) == 16
        assert all(1 <= len(files[n]) <= most for n in names)
    count = {
        level: sum(
            len(p.triangles) for n, v in files.items() for p in v if n.endswith(f"{level}.glb")
        )
        for level in ("full", "light", "far")
    }
    assert count["full"] > 3 * count["light"] > 3 * count["far"]


def test_triangles_point_to_corners_and_keep_their_direction(built):
    files, _ = built
    for name, parts in files.items():
        for part in parts:
            assert part.triangles.max() < len(part.corners), name
            if part.material != "town":
                continue
            p = part.corners["place"][:, :3] / tiles.STEPS[[0, 2, 1]]
            a, b, c = (p[part.triangles[:, i]] for i in range(3))
            normal = np.cross(b - a, c - a)
            size = np.linalg.norm(normal, axis=1)
            big = size > 0.5
            stored = part.corners["normal"][part.triangles[:, 0], :3] / 127
            same = (normal[big] / size[big][:, None] * stored[big]).sum(axis=1)
            assert (same > 0.9).mean() > 0.99, name


def test_light_ground_stays_below_the_road(built):
    _, here = built
    fine = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    for every in (export.LIGHT, export.FAR):
        coarse = ground.lighter(fine, here.plan, every)
        size = every * 5
        x, y = np.meshgrid(np.arange(-240, 240, 3.0) + MIDDLE.x, np.arange(-6, 6, 1.5) + MIDDLE.y)
        x, y = x.ravel(), y.ravel()
        x = np.clip(x, fine.west, fine.west + size * (coarse.shape[1] - 1) - 1)
        i, j = ((x - fine.west) // size).astype(int), ((y - fine.south) // size).astype(int)
        highest = np.max([coarse[j + b, i + a] for a in (0, 1) for b in (0, 1)], axis=0)
        on = shapely.contains_xy(here.plan.asphalt, x, y)
        assert on.any()
        assert (highest[on] <= here.shaped.surface.at(x[on], y[on]) + 0.02).all()


def test_light_roads_cover_the_same_place(built):
    _, here = built
    light = streets.light(here.plan, here.shaped, QUARTER, 0.35)
    flat = shapely.union_all(shapely.polygons(light.of("asphalt")[..., :2]))
    assert flat.symmetric_difference(here.plan.asphalt).area < 0.02 * here.plan.asphalt.area
    assert len(light.of("asphalt")) < len(here.mesh.of("asphalt"))


def test_too_large_numbers_are_an_error():
    one = np.zeros((1, 3))
    with pytest.raises(ValueError, match="too far"):
        tiles.packed(one + (600, 0, 0), one, np.zeros((1, 2)), np.zeros((1, 4)), np.zeros(3))
    with pytest.raises(ValueError, match="too often"):
        tiles.packed(one, one, np.full((1, 2), 200), np.zeros((1, 4)), np.zeros(3))


def test_welding_joins_equal_corners_and_drops_lines():
    square = np.array([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0], [1, 1, 0], [0, 1, 0]], float)
    line = np.array([[0, 0, 0], [1, 0, 0], [1, 0, 0.0001]])
    all_ = np.concatenate([square, line])
    n = len(all_)
    flat = tiles.packed(all_, np.zeros((n, 3)), np.zeros((n, 2)), np.zeros((n, 4)), np.zeros(3))
    corners, triangles = tiles.welded(flat)
    assert len(corners) == 4 and len(triangles) == 2


def test_cover_follows_land_use():
    box = shapely.box(69.060, 41.1120, 69.0625, 41.1135)
    osm = OsmData(places=[Feature("w1", {"amenity": "marketplace"}, box)])
    floor = Terrain(
        MIDDLE.x // 500 * 500 - 500, MIDDLE.y // 500 * 500 - 500, 0, np.zeros((301, 301))
    )
    cover = ground.cover(AREA, osm, [], floor)
    i, j = int((MIDDLE.x - floor.west) / 5), int((MIDDLE.y - floor.south) / 5)
    grass, _, _, paved = cover[j, i].astype(int)
    assert paved > 150 > grass
    assert cover[2, 2, 3] < 20
    assert cover.sum(axis=2).min() > 150


def read_collision(data: bytes) -> dict:
    """What the server will do in Rust."""
    magic, n, corners, triangles, posts, step = struct.unpack_from("<4s4If", data)
    assert magic == b"TCO1"
    at, result = 24, {"step": step}
    index = "<u2" if corners <= 65536 else "<u4"
    for name, kind, shape in (
        ("ground", "<i2", (n, n)),
        ("corners", "<i2", (corners, 3)),
        ("triangles", index, (triangles, 3)),
        ("posts", "<i2", (posts, 5)),
        ("surfaces", "u1", (triangles,)),
    ):
        count = int(np.prod(shape))
        result[name] = np.frombuffer(data, kind, count, at).reshape(shape)
        at += count * np.dtype(kind).itemsize
    assert at == len(data)
    return result


def test_collision_has_ground_roads_houses_and_posts():
    here = town(way(1, {1: (-200, 0), 2: (200, 0)}, highway="primary"), whole_tiles=True)
    floor = profile.lower_under_roads(here.graph, here.shaped, here.mesh)
    mesh, _ = houses.build([house("a", 20, 20, 12, 8)], here.graph, here.shaped, floor)
    lamp = shapes.KINDS.index("lamp")
    things = props.Props(
        np.array([lamp]), np.array([[MIDDLE.x, MIDDLE.y + 12, 9.0]]), np.zeros(1), np.ones(1)
    )
    files = collision.files(mesh, here.mesh, things, floor)
    tile = tuple(int(v) for v in np.floor(np.array([MIDDLE.x, MIDDLE.y]) / TILE))
    found = read_collision(files[f"{tile[0]}_{tile[1]}/collision.bin"])
    names = {collision.SURFACES[k] for k in found["surfaces"].tolist()}
    assert {"asphalt", "sidewalk", "kerb", "building"} <= names
    assert found["ground"].shape == (101, 101) and len(found["posts"]) == 1
    # North is the first row, and the height fits the ground that is drawn.
    origin = tiles.game_origin(tile, floor)
    north = floor.at([tile[0] * TILE], [(tile[1] + 1) * TILE])[0]
    assert found["ground"][0, 0] / 512 + origin[1] == pytest.approx(north, abs=0.002)
    assert found["posts"][0, 4] == 800


def test_props_file_gives_the_place_back():
    floor = Terrain(-500, -500, 0, np.zeros((201, 201)))
    things = props.Props(
        np.array([3, 0]), np.array([[10.5, -20.25, 1.5], [30, -40, 2.0]]),
        np.array([np.pi / 2, 0]), np.array([1.25, 1.0]),
    )  # fmt: skip
    data = tiles.placed_props(things, floor)["0_-1/props.bin"]
    kinds = len(shapes.KINDS)
    count = np.frombuffer(data, "<u4", kinds)
    rows = np.frombuffer(data, tiles.PLACED, offset=kinds * 4)
    assert count[0] == count[3] == 1 and len(rows) == 2
    x, y, z = tiles.game_origin((0, -1), floor)
    assert rows["x"][1] / 64 + x == 10.5
    assert rows["y"][1] / 512 + y == 1.5
    assert rows["z"][1] / 64 + z == 20.25
    assert rows["yaw"][1] == 64 and rows["scale"][1] == 160


def test_budget_notices_a_tile_that_is_too_heavy(built):
    files, _ = built
    empty = props.Props(np.zeros(0, int), np.zeros((0, 3)), np.zeros(0), np.zeros(0))
    light = {d: budget.worst(files, empty, d) for d in ("phone", "pc")}
    assert budget.problems(light) == []
    part = files["0_0/full.glb"][0]
    heavy = tiles.Part(
        part.name, part.material, part.origin, part.corners, np.zeros((500_000, 3), np.uint32)
    )
    wrong = files | {"0_0/full.glb": [heavy]}
    assert len(budget.problems({"phone": budget.worst(wrong, empty, "phone")})) == 1


def test_same_bytes_every_time(built):
    again = street_town()[0]
    files, _ = built
    assert list(files) == list(again)
    for name, parts in files.items():
        for one, two in zip(parts, again[name], strict=True):
            assert one.corners.tobytes() == two.corners.tobytes(), name
            assert one.triangles.tobytes() == two.triangles.tobytes(), name


def test_empty_street_has_no_models_of_houses():
    assert tiles.town(Textured()).joined()[0].shape == (0, 3, 3)
    assert tiles.roads(Mesh()).joined()[0].shape == (0, 3, 3)
