import numpy as np
import pytest
import shapely

from mapgen import graph, graph_file
from mapgen.area import load_area
from mapgen.graph import EdgeFlag, NodeFlag, lanes
from mapgen.osm import Feature, OsmData, Restriction, Way
from mapgen.terrain import Terrain

AREA = load_area("yangiyol")
FLAT = Terrain(west=-4000, south=-4000, base=300, heights=np.full((1601, 1601), 7, np.float32))
LON, LAT = 1 / 83_900, 1 / 111_060


def point(x: float, y: float) -> tuple[float, float]:
    return 69.061 + x * LON, 41.1125 + y * LAT


def way(number: int, nodes: dict[int, tuple[float, float]], **tags: str) -> Way:
    line = shapely.LineString([point(*p) for p in nodes.values()])
    return Way(f"w{number}", {"highway": "residential", **tags}, line, tuple(nodes))


def build(*roads: Way, points=(), rules=()) -> graph.Graph:
    osm = OsmData(roads=list(roads), road_points=list(points), restrictions=list(rules))
    return graph.build(AREA, osm, FLAT)


def cross() -> list[Way]:
    return [
        way(1, {1: (-100, 0), 5: (0, 0), 2: (100, 0)}),
        way(2, {3: (0, -100), 5: (0, 0), 4: (0, 100)}),
    ]


def test_junction_splits_both_roads():
    result = build(*cross())
    assert (len(result.node_flags), len(result.edges)) == (5, 4)
    lengths = [np.linalg.norm(np.diff(e.points[:, :2], axis=0), axis=1).sum() for e in result.edges]
    assert lengths == pytest.approx([100] * 4, rel=0.01)
    assert all(e.points[0, 2] == 7 for e in result.edges)


def test_bridge_does_not_join_the_road_below():
    over = way(1, {1: (-100, 0), 2: (100, 0)}, bridge="yes", layer="1")
    under = way(2, {3: (0, -100), 4: (0, 100)})
    result = build(over, under)
    assert len(result.edges) == 2
    assert EdgeFlag.BRIDGE in result.edges[0].flags
    assert EdgeFlag.BRIDGE not in result.edges[1].flags


def test_roundabout_is_one_way_and_split_at_each_arm():
    ring = {1: (20, 0), 2: (0, 20), 3: (-20, 0), 4: (0, -20)}
    line = shapely.LineString([point(*p) for p in (*ring.values(), ring[1])])
    tags = {"highway": "primary", "junction": "roundabout"}
    circle = Way("w1", tags, line, (1, 2, 3, 4, 1))
    arms = [way(2, {1: (20, 0), 10: (90, 0)}), way(3, {3: (-20, 0), 11: (-90, 0)})]
    edges = [e for e in build(circle, *arms).edges if EdgeFlag.ROUNDABOUT in e.flags]
    assert len(edges) == 2
    assert all(e.forward > 0 and e.backward == 0 for e in edges)


def test_signals_become_nodes_and_loose_roads_are_marked():
    signal = Feature("n7", {"highway": "traffic_signals"}, shapely.Point(point(50, 0)))
    main = way(1, {1: (-100, 0), 7: (50, 0), 2: (100, 0)})
    result = build(main, way(2, {8: (0, 300), 9: (10, 300)}), points=[signal])
    assert len(result.edges) == 3
    assert sum(NodeFlag.SIGNALS in f for f in result.node_flags) == 1
    assert sum(NodeFlag.LOOSE in f for f in result.node_flags) == 2


def test_roads_end_at_the_border_of_the_map():
    west, _, east, _ = AREA.to_local(shapely.box(*AREA.bbox)).bounds
    through = way(1, {1: (-9000, 0), 2: (9000, 0)})
    result = build(through)
    assert len(result.edges) == 1
    assert all(NodeFlag.BORDER in f for f in result.node_flags)
    ends = sorted(result.nodes[:, 0])
    assert ends == pytest.approx([west, east], abs=100)


@pytest.mark.parametrize(
    ("tags", "name", "flags", "expected"),
    [
        ({"lanes": "3"}, "primary", 0, (2, 1, False)),
        ({"lanes": "2", "oneway": "yes"}, "primary", 0, (2, 0, False)),
        ({"oneway": "-1"}, "residential", 0, (0, 1, True)),
        ({"lanes": "3", "lanes:forward": "1"}, "primary", 0, (1, 2, False)),
        ({}, "primary", 0, (2, 2, True)),
        ({"oneway": "yes"}, "primary", EdgeFlag.LINK, (1, 0, True)),
        ({"lanes": "99"}, "service", 0, (1, 1, True)),
    ],
)
def test_lanes(tags, name, flags, expected):
    assert lanes(tags, name, EdgeFlag(flags)) == expected


def test_turn_rules_point_at_the_right_edges():
    rule = Restriction("r1", "no_left_turn", (1,), (5,), (), (2,))
    far = Restriction("r2", "no_left_turn", (1,), (), (9,), (2,))
    result = build(*cross(), rules=[rule, far])
    assert result.skipped_turns == 1
    for kind, before, node, after in result.turns:
        assert graph.TURN_KINDS[kind] == "no_left_turn"
        assert (result.edges[before].way, result.edges[after].way) == (1, 2)
        assert node in (result.edges[before].start, result.edges[before].end)
        assert node in (result.edges[after].start, result.edges[after].end)


def test_file_round_trip_and_same_bytes(tmp_path):
    roads = [*cross(), way(3, {2: (100, 0), 6: (100, 80)}, name="Oʻzbekiston koʻchasi")]
    data = graph_file.to_bytes(build(*roads))
    assert data == graph_file.to_bytes(build(*reversed(roads)))
    path = tmp_path / "roads.bin"
    path.write_bytes(data)
    tables = graph_file.read(path)
    assert (len(tables["nodes"]), len(tables["edges"])) == (6, 5)
    named = tables["edges"][tables["edges"]["way"] == 3][0]
    name = tables["text"][named["name"] :].split(b"\0")[0].decode()
    assert name == "Oʻzbekiston koʻchasi"
    points = tables["points"][named["first_point"] :][: named["point_count"]]
    # North is negative Z in the game, and this road runs north.
    assert points["z"][1] < points["z"][0]
    assert points["y"].tolist() == [7, 7]


def test_small_street_fits_between_the_buildings():
    def street(kind: str, gap: float) -> float:
        result = build(way(1, {1: (-100, 0), 2: (100, 0)}, highway=kind))
        line = shapely.LineString(result.edges[0].points[:, :2])
        wall = shapely.offset_curve(line, gap + 5).buffer(5, cap_style="flat")
        on_the_road = line.centroid.buffer(3)  # a wrong outline must not narrow the street
        graph.fit_between_buildings(result, [wall, on_the_road])
        return result.edges[0].half_width

    assert street("living_street", 30) == 2.5
    assert street("living_street", 2.3) == pytest.approx(2.0, abs=0.02)
    assert street("living_street", 1.2) == 1.75
    assert street("primary", 2.3) == 7.5
