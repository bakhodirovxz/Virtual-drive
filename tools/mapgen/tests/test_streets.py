"""Small invented road networks, built all the way to triangles and measured."""

from dataclasses import dataclass

import numpy as np
import pytest
import shapely

from mapgen import check, graph, markings, mesh, profile, streets
from mapgen.area import load_area
from mapgen.osm import Feature, OsmData, Way
from mapgen.terrain import Terrain

AREA = load_area("yangiyol")
LON, LAT = 1 / 83_900, 1 / 111_060


def way(number: int, nodes: dict[int, tuple[float, float]], **tags: str) -> Way:
    points = [(69.061 + x * LON, 41.1125 + y * LAT) for x, y in nodes.values()]
    return Way(f"w{number}", tags, shapely.LineString(points), tuple(nodes))


@dataclass
class Town:
    osm: OsmData
    graph: graph.Graph
    shaped: profile.Shaped
    mesh: mesh.Mesh
    plan: streets.Plan

    def measured(self) -> dict[str, float]:
        ground = profile.lower_under_roads(self.graph, self.shaped, self.mesh)
        return check.run(AREA, self.osm, self.graph, self.shaped, self.mesh, ground)


def town(*roads: Way, lines=(), points=(), whole_tiles=False) -> Town:
    """whole_tiles gives ground for four by four tiles instead of one square kilometre."""
    size = 401 if whole_tiles else 201
    x, y = np.meshgrid(np.arange(size), np.arange(size))
    hills = 10 + np.sin(x / 15) + np.cos(y / 12)  # gentle, up to about 3 percent
    middle = AREA.to_local(shapely.Point(69.061, 41.1125))
    west, south = np.floor([middle.x - 500, middle.y - 500])
    if whole_tiles:
        west, south = -1000.0, -1000.0
    bare = Terrain(west, south, 300, hills)
    osm = OsmData(roads=list(roads), lines=list(lines), road_points=list(points))
    network = graph.build(AREA, osm, bare)
    shaped = profile.shape(AREA, network, osm, bare)
    surfaces, plan = streets.build(network, shaped)
    markings.build(surfaces, network, shaped)
    return Town(osm, network, shaped, surfaces, plan)


def area_of(corners: np.ndarray) -> float:
    a, b = corners[:, 1, :2] - corners[:, 0, :2], corners[:, 2, :2] - corners[:, 0, :2]
    return float((a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).sum() / 2)


def junction(**main: str) -> Town:
    return town(
        way(1, {1: (-200, 0), 5: (0, 0), 2: (200, 0)}, highway="primary", **main),
        way(2, {3: (0, -200), 5: (0, 0), 4: (20, 200)}, highway="living_street"),
    )


def test_junction_has_no_gaps_and_no_overlaps():
    built = junction()
    plan = built.plan
    assert plan.asphalt.geom_type == "Polygon" or len(plan.asphalt.geoms) == 1
    surfaces = (("asphalt", plan.asphalt), ("sidewalk", plan.sidewalk), ("verge", plan.verge))
    for name, outline in surfaces:
        # Every triangle faces up, so overlaps would make the sum larger than the outline.
        assert area_of(built.mesh.of(name)) == pytest.approx(outline.area, abs=0.5)
    assert plan.asphalt.intersection(plan.sidewalk).area < 0.1
    assert plan.sidewalk.intersection(plan.verge).area < 0.1


def test_junction_fits_openstreetmap_and_the_ground():
    measured = junction().measured()
    assert measured["junctions"] == 1
    assert measured["junction_error_m"] < 0.2
    assert check.problems(measured) == []


def test_check_notices_a_road_in_the_wrong_place():
    built = junction()
    for corners in built.mesh.corners:
        corners[..., 1] += 1.5
    assert any("junction_error_m" in text for text in check.problems(built.measured()))


def test_check_notices_ground_over_the_road():
    built = junction()
    high = Terrain(
        built.shaped.ground.west, built.shaped.ground.south, 0, built.shaped.ground.heights + 0.3
    )
    measured = check.run(AREA, built.osm, built.graph, built.shaped, built.mesh, high)
    assert measured["ground_above_road_m"] > 0.25


def test_neighbouring_surfaces_share_their_corner_points():
    """Corners that do not match leave cracks through which the sky shows."""
    built = junction()
    flat = [built.mesh.of(name) for name in ("asphalt", "sidewalk", "verge")]
    triangles = np.concatenate(flat)[:, :, :2]
    edges = np.concatenate([triangles[:, [i, (i + 1) % 3]] for i in range(3)])
    edges = edges[np.linalg.norm(edges[:, 0] - edges[:, 1], axis=1) > 0]
    ordered = np.array([sorted(map(tuple, edge)) for edge in edges.tolist()])
    everything = shapely.union_all(
        [built.plan.asphalt, built.plan.sidewalk, built.plan.verge], grid_size=0.01
    )
    unique, count = np.unique(ordered.reshape(-1, 4), axis=0, return_counts=True)
    once = shapely.linestrings(unique[count == 1].reshape(-1, 2, 2))
    # Edges used once must be the outer border. Walls use some of it again.
    assert shapely.distance(once, shapely.boundary(everything)).max(initial=0) < 0.02


def test_dual_carriageway_keeps_its_middle_strip():
    built = town(
        way(1, {1: (-200, 0), 2: (200, 0)}, highway="primary", oneway="yes"),
        way(2, {3: (200, 14), 4: (-200, 14)}, highway="primary", oneway="yes"),
    )
    assert len(shapely.get_parts(built.plan.asphalt)) == 2


def test_roundabout_has_an_island():
    ring = {i: (20 * np.cos(i * np.pi / 6), 20 * np.sin(i * np.pi / 6)) for i in range(1, 13)}
    circle = way(1, ring, highway="primary", junction="roundabout")
    points = [*circle.geometry.coords, circle.geometry.coords[0]]
    circle = Way("w1", circle.tags, shapely.LineString(points), (*circle.nodes, 1))
    arms = [
        way(2, {3: ring[3], 30: (0, 200)}, highway="secondary"),
        way(3, {9: ring[9], 31: (0, -200)}, highway="secondary"),
    ]
    built = town(circle, *arms)
    (asphalt,) = shapely.get_parts(built.plan.asphalt)
    assert len(asphalt.interiors) == 1
    assert shapely.Polygon(asphalt.interiors[0]).area > 500
    assert check.problems(built.measured()) == []


def overpass() -> Town:
    return town(
        way(1, {1: (-450, 0), 2: (-150, 0)}, highway="primary"),
        way(2, {2: (-150, 0), 3: (150, 0)}, highway="primary", bridge="yes", layer="1"),
        way(3, {3: (150, 0), 4: (450, 0)}, highway="primary"),
        way(4, {5: (30, -300), 6: (30, 300)}, highway="residential"),
        lines=[way(5, {7: (-20, -300), 8: (-20, 300)}, railway="rail")],
    )


def test_bridge_leaves_room_for_trains_and_cars():
    built = overpass()
    assert len(built.shaped.crossings) == 2
    for crossing in built.shaped.crossings:
        assert built.shaped.room(crossing) >= crossing.room - 0.01
    assert check.problems(built.measured()) == []
    # Two levels: the same place has asphalt at two heights.
    at = AREA.to_local(shapely.Point(69.061 + 30 * LON, 41.1125))
    corners = built.mesh.of("asphalt")
    flat = shapely.polygons(corners[:, :, :2])
    here = corners[shapely.intersects(flat, at.buffer(0.1))][:, :, 2].mean(axis=1)
    assert here.max() - here.min() > 5


def test_ramps_are_not_too_steep():
    built = overpass()
    for edge in built.graph.edges:
        steps = np.diff(edge.points, axis=0)
        run = np.linalg.norm(steps[:, :2], axis=1)
        # The limit for the ramp plus the slope of the invented hills.
        assert (np.abs(steps[run > 1, 2]) / run[run > 1]).max() < 0.05 + 0.04


def test_short_bridge_over_a_canal_stays_level():
    canal = way(9, {7: (0, -300), 8: (0, 300)}, waterway="canal")
    roads = [
        way(1, {1: (-200, 0), 2: (-15, 0)}, highway="residential"),
        way(2, {2: (-15, 0), 3: (15, 0)}, highway="residential", bridge="yes"),
        way(3, {3: (15, 0), 4: (200, 0)}, highway="residential"),
    ]
    built = town(*roads, lines=[canal])
    track = built.shaped.tracks[1]
    assert track.deck.any() and not track.deck.all()
    middle = AREA.to_local(shapely.Point(69.061, 41.1125))
    water = built.shaped.ground.at([middle.x], [middle.y])[0]
    assert np.interp(track.along[-1] / 2, track.along, track.points[:, 2]) - water > 1.7
    assert check.problems(built.measured()) == []


def test_street_beside_a_ramp_is_not_buried():
    built = town(
        way(1, {1: (-450, 0), 2: (-60, 0)}, highway="primary"),
        way(2, {2: (-60, 0), 3: (60, 0)}, highway="primary", bridge="yes"),
        way(3, {3: (60, 0), 4: (450, 0)}, highway="primary"),
        way(4, {5: (-400, 24), 6: (-80, 24)}, highway="living_street"),
        lines=[way(5, {7: (0, -300), 8: (0, 300)}, railway="rail")],
    )
    street = built.shaped.tracks[3].points
    surface = built.shaped.surface.at(street[:, 0], street[:, 1])
    assert np.abs(surface - street[:, 2]).max() < 0.1
    assert check.problems(built.measured()) == []


def test_lines_stop_before_a_junction_of_main_roads():
    built = town(
        way(1, {1: (-200, 0), 5: (0, 0), 2: (200, 0)}, highway="primary"),
        way(2, {3: (0, -200), 5: (0, 0), 4: (0, 200)}, highway="primary"),
    )
    paint = shapely.polygons(built.mesh.of("marking")[:, :, :2])
    middle = AREA.to_local(shapely.Point(69.061, 41.1125))
    assert shapely.distance(paint, middle).min() > 7
    asphalt = shapely.union_all(shapely.polygons(built.mesh.of("asphalt")[:, :, :2]))
    assert shapely.covers(asphalt.buffer(0.02), paint).all()


def test_side_street_does_not_break_the_centre_line():
    built = junction()
    paint = shapely.polygons(built.mesh.of("marking")[:, :, :2])
    middle = AREA.to_local(shapely.Point(69.061, 41.1125))
    assert shapely.distance(paint, middle).min() < 0.5


def test_zebra_and_stop_line():
    points = [
        Feature("n5", {"highway": "crossing"}, shapely.Point(69.061, 41.1125)),
        Feature("n6", {"highway": "traffic_signals"}, shapely.Point(69.061 + 100 * LON, 41.1125)),
    ]
    main = way(1, {1: (-200, 0), 5: (0, 0), 6: (100, 0), 2: (200, 0)}, highway="primary")
    cross = way(2, {3: (100, -200), 6: (100, 0), 4: (100, 200)}, highway="primary")
    built = town(main, cross, points=points)
    paint = shapely.polygons(built.mesh.of("marking")[:, :, :2])
    middle = AREA.to_local(shapely.Point(69.061, 41.1125))
    zebra = paint[shapely.within(paint, shapely.box(*middle.buffer(8).bounds))]
    zebra = zebra[shapely.distance(zebra, shapely.LineString([(middle.x, 0), (middle.x, 999)])) < 2]
    # 15 m of road has 15 stripes of 4 x 0.4 m.
    assert shapely.area(zebra).sum() == pytest.approx(15 * 1.6, rel=0.02)
    # A stop line is 7 x 0.4 m, in two triangles, on each of the four arms.
    assert np.isclose(shapely.area(paint), 1.4, atol=0.01).sum() == 8


def test_same_triangles_every_time():
    one, two = overpass().mesh.joined(), overpass().mesh.joined()
    assert one[0].tobytes() == two[0].tobytes() and one[1].tobytes() == two[1].tobytes()
