import numpy as np
import pytest
import shapely

from mapgen.area import TILE, load_area
from mapgen.osm import Way
from mapgen.terrain import REACH, STEP, Terrain, _carve, distance_to, flatten_bumps


def grid(size: int = 200) -> tuple[np.ndarray, np.ndarray]:
    return np.meshgrid(np.arange(size) * STEP, np.arange(size) * STEP)


def test_removes_buildings_but_keeps_the_hill():
    x, y = grid()
    hill = 20 * np.exp(-((x - 500) ** 2 + (y - 500) ** 2) / (2 * 300**2))
    built = hill.copy()
    built[40:50, 40:50] += 15  # a 50 m block, 15 m high
    ground = flatten_bumps(built)
    assert ground[45, 45] == pytest.approx(hill[45, 45], abs=1.5)
    assert ground[100, 100] == pytest.approx(20, abs=1.5)


def test_reads_heights_between_grid_points():
    heights = np.array([[0, 10], [20, 30]], dtype=np.float32)
    terrain = Terrain(west=100, south=200, base=0, heights=heights)
    assert terrain.at([100, 105, 102.5], [200, 205, 202.5]).tolist() == [0, 30, 15]


def test_distance_is_measured_in_metres():
    line = shapely.LineString([(0, 50), (100, 50)])
    distance = distance_to([line], (21, 21), 0, 0)
    assert distance[10, 5] == 0
    assert distance[14, 5] == 20


def test_distance_equals_the_slow_exact_one():
    random = np.random.default_rng(7)
    lines = [shapely.LineString(random.uniform(-150, 650, (4, 2))) for _ in range(5)]
    x, y = grid(100)
    exact = shapely.distance(shapely.union_all(lines), shapely.points(x, y))
    fast = distance_to(lines, (100, 100), 0, 0)
    assert np.allclose(fast, np.minimum(exact, REACH), atol=1e-6)
    assert (fast < REACH).any() and (fast == REACH).any()


def test_canal_is_dug_but_not_under_the_road():
    area = load_area("yangiyol")

    def line(tags: dict, x: float, y: float, to_x: float, to_y: float) -> Way:
        lon, lat = 1 / 83_900, 1 / 111_060
        ends = [(69.061 + x * lon, 41.1125 + y * lat), (69.061 + to_x * lon, 41.1125 + to_y * lat)]
        return Way("w1", tags, shapely.LineString(ends))

    canal = line({"waterway": "canal"}, -200, 0, 200, 0)
    pipe = line({"waterway": "canal", "tunnel": "yes"}, -200, 100, 200, 100)
    x, y = shapely.get_coordinates(area.to_local(canal.geometry)).mean(axis=0)
    west, south = np.floor([x - 250, y - 250])
    near_road = np.full((101, 101), float(REACH))
    near_road[:, 70:73] = 0
    ground = _carve(area, np.zeros((101, 101)), [canal, pipe], near_road, west, south)
    assert ground[50, 30] == pytest.approx(-1.8, abs=0.01)
    assert ground[50, 71] == 0
    assert ground[70, 30] == 0


def test_tiles_start_on_whole_grid_points():
    area = load_area("yangiyol")
    assert all(edge % TILE == 0 for edge in (*area.origin, *area.local_bounds))
    assert TILE % STEP == 0
    # CLAUDE.md: physics stays within 4 km of the origin.
    assert max(map(abs, area.local_bounds)) <= 4000
