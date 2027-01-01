"""The road network as a graph: junctions, the roads between them, and turn rules."""

import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from enum import IntFlag
from pathlib import Path

import numpy as np
import shapely

from mapgen.area import Area
from mapgen.osm import OsmData, Way
from mapgen.roads import DRIVABLE, is_drivable, road_class
from mapgen.terrain import Terrain

ROAD_RULES = json.loads(
    (Path(__file__).resolve().parents[1] / "rules" / "roads.json").read_text(encoding="utf-8")
)
RULES = ROAD_RULES["classes"]
MAX_LANES = 8
NARROWEST = 3.5  # metres between kerbs
WALL_GAP = 0.3  # metres between a road and a building
SURFACES = ("unknown", "asphalt", "concrete", "paving", "gravel", "dirt")
SURFACE_GROUPS = {
    "asphalt": "asphalt",
    "paved": "asphalt",
    "concrete": "concrete",
    "concrete:plates": "concrete",
    "paving_stones": "paving",
    "sett": "paving",
    "cobblestone": "paving",
    "gravel": "gravel",
    "fine_gravel": "gravel",
    "compacted": "gravel",
    "pebblestone": "gravel",
    "unpaved": "dirt",
    "dirt": "dirt",
    "ground": "dirt",
    "earth": "dirt",
    "sand": "dirt",
}


class NodeFlag(IntFlag):
    SIGNALS = 1
    CROSSING = 2
    STOP = 4
    GIVE_WAY = 8
    BORDER = 16  # the road goes on, but the map ends here
    LOOSE = 32  # not joined to the main network


class EdgeFlag(IntFlag):
    BRIDGE = 1
    TUNNEL = 2
    ROUNDABOUT = 4
    LINK = 8
    LANES_GUESSED = 16
    SPEED_GUESSED = 32


TURN_KINDS = (
    "no_left_turn",
    "no_right_turn",
    "no_straight_on",
    "no_u_turn",
    "only_left_turn",
    "only_right_turn",
    "only_straight_on",
)


@dataclass
class Edge:
    way: int
    start: int
    end: int
    points: np.ndarray  # [n, 3]: metres east, north, and height above the terrain base
    road_class: str
    forward: int  # lanes from start to end
    backward: int
    speed: int  # km/h
    surface: str
    flags: EdgeFlag
    name: str
    free: float = float("inf")  # metres from the middle to the nearest building

    @property
    def half_width(self) -> float:
        """From the middle of the road to its kerb, in metres."""
        rule = RULES[self.road_class]
        usual = (self.forward + self.backward) * rule["lane_width"] / 2 + rule["shoulder"]
        return usual if rule["marked"] else min(usual, max(self.free, NARROWEST / 2))

    @property
    def side(self) -> tuple[str, float]:
        """What runs along the road, sidewalk or verge, and how wide it is."""
        rule = RULES[self.road_class]["side"]
        return rule["kind"], rule["width"]


@dataclass
class Graph:
    nodes: np.ndarray = None  # [n, 3]
    node_flags: list[NodeFlag] = field(default_factory=list)
    edges: list[Edge] = field(default_factory=list)
    turns: list[tuple[int, int, int, int]] = field(default_factory=list)  # kind, from, node, to
    skipped_turns: int = 0


def build(area: Area, osm: OsmData, terrain: Terrain) -> Graph:
    window = area.to_local(shapely.box(*area.bbox))
    ways = sorted((w for w in osm.roads if is_drivable(w)), key=lambda w: int(w.id[1:]))
    uses = Counter()
    for way in ways:
        uses.update(way.nodes)
        uses.update((way.nodes[0], way.nodes[-1]))  # ends always split
    point_tags = {int(p.id[1:]): p.tags["highway"] for p in osm.road_points if p.id[0] == "n"}
    marks = {"traffic_signals": NodeFlag.SIGNALS, "crossing": NodeFlag.CROSSING}
    marks |= {"stop": NodeFlag.STOP, "give_way": NodeFlag.GIVE_WAY}
    # Marked points become nodes as well, so a car can stop exactly there.
    split_at = {n for n, count in uses.items() if count > 1} | {
        n for n, kind in point_tags.items() if kind in marks
    }

    graph = Graph()
    index: dict[object, int] = {}
    positions: list[tuple[float, float]] = []

    def node(key: object, point: tuple[float, float], flags: NodeFlag) -> int:
        if key not in index:
            index[key] = len(positions)
            positions.append(point)
            graph.node_flags.append(flags)
        return index[key]

    for way in ways:
        coords = shapely.get_coordinates(area.to_local(way.geometry))
        for part, (keys, points) in enumerate(pieces(way.nodes, coords, split_at, window)):
            ends = []
            for key, point in ((keys[0], points[0]), (keys[-1], points[-1])):
                if key is None:
                    place = (way.id, part, len(ends))
                    ends.append(node(place, tuple(point), NodeFlag.BORDER))
                else:
                    flag = marks.get(point_tags.get(key, ""), NodeFlag(0))
                    ends.append(node(key, tuple(point), flag))
            graph.edges.append(_edge(way, ends, points, terrain))

    flat = np.array(positions, dtype=float).reshape(-1, 2)
    graph.nodes = np.column_stack([flat, terrain.at(flat[:, 0], flat[:, 1])])
    _mark_loose(graph)
    _add_turns(graph, osm, index)
    return graph


def pieces(nodes: tuple[int, ...], coords: np.ndarray, split_at: set[int], window):
    """Cuts a road at junctions and at the border of the map.

    Yields node ids and points of each piece. An id is None where the border cuts.
    """
    west, south, east, north = window.bounds
    x, y = coords.T
    maybe = (x >= west) & (x <= east) & (y >= south) & (y <= north)
    if maybe.any():
        maybe[maybe] = shapely.covers(window, shapely.points(coords[maybe]))
    keys: list[int | None] = []
    points: list[np.ndarray] = []
    for i, (key, point) in enumerate(zip(nodes, coords, strict=True)):
        if i:
            previous = coords[i - 1]
            if not (maybe[i - 1] and maybe[i]):
                cut = shapely.intersection(shapely.LineString([previous, point]), window)
                ends = shapely.get_coordinates(cut)
                if len(ends) == 2 and shapely.length(cut) > 0.01:
                    if not maybe[i - 1]:
                        keys, points = [None], [ends[0]]
                    if not maybe[i]:
                        yield [*keys, None], np.array([*points, ends[1]])
                        keys, points = [], []
                elif len(points) > 1:
                    yield keys, np.array(points)
                    keys, points = [], []
        if not maybe[i]:
            keys, points = [], []
            continue
        keys.append(key)
        points.append(point)
        if key in split_at and len(points) > 1:
            yield keys, np.array(points)
            keys, points = [key], [point]
    if len(points) > 1:
        yield keys, np.array(points)


def _edge(way: Way, ends: list[int], points: np.ndarray, terrain: Terrain) -> Edge:
    tags, flags = way.tags, EdgeFlag(0)
    name = road_class(way)
    for tag, flag in (("bridge", EdgeFlag.BRIDGE), ("tunnel", EdgeFlag.TUNNEL)):
        if tags.get(tag, "no") != "no":
            flags |= flag
    if tags.get("junction") in ("roundabout", "circular"):
        flags |= EdgeFlag.ROUNDABOUT
    if tags["highway"].endswith("_link"):
        flags |= EdgeFlag.LINK

    forward, backward, guessed = lanes(tags, name, flags)
    flags |= EdgeFlag.LANES_GUESSED if guessed else 0
    speed = parse_speed(tags.get("maxspeed", ""))
    if speed is None:
        speed = RULES[name]["speed"]
        flags |= EdgeFlag.SPEED_GUESSED
    heights = terrain.at(points[:, 0], points[:, 1])
    surface = SURFACE_GROUPS.get(tags.get("surface", ""), "unknown")
    return Edge(
        way=int(way.id[1:]),
        start=ends[0],
        end=ends[1],
        points=np.column_stack([points, heights]),
        road_class=name,
        forward=forward,
        backward=backward,
        speed=speed,
        surface=surface,
        flags=flags,
        name=tags.get("name:uz") or tags.get("name", ""),
    )


def lanes(tags: dict[str, str], name: str, flags: EdgeFlag) -> tuple[int, int, bool]:
    """Lanes forward and backward, and whether the number is an assumption."""
    oneway = tags.get("oneway", "")
    reverse = oneway in ("-1", "reverse")
    single = reverse or oneway in ("yes", "true", "1") or bool(flags & EdgeFlag.ROUNDABOUT)
    if name == "motorway" and oneway != "no":
        single = True
    total = _count(tags.get("lanes", ""))
    guessed = total is None
    if total is None:
        total = RULES[name]["lanes"]
        if single:
            # The assumption is for both directions. A slip road has one lane.
            total = 1 if flags & EdgeFlag.LINK else max(1, total // 2)
    if single:
        return (0, total, guessed) if reverse else (total, 0, guessed)
    ahead, back = _count(tags.get("lanes:forward", "")), _count(tags.get("lanes:backward", ""))
    if ahead and back:
        return ahead, back, False
    if ahead and ahead < total:
        return ahead, total - ahead, guessed
    if back and back < total:
        return total - back, back, guessed
    return max(1, total - total // 2), max(1, total // 2), guessed


def _count(text: str) -> int | None:
    return int(text) if re.fullmatch(r"[1-9]", text) and int(text) <= MAX_LANES else None


def parse_speed(text: str) -> int | None:
    match = re.fullmatch(r"(\d{1,3})( km/h)?", text.strip())
    return int(match[1]) if match and 5 <= int(match[1]) <= 130 else None


def fit_between_buildings(graph: Graph, buildings: list[shapely.Polygon]) -> None:
    """Small streets are as wide as the buildings beside them allow. OSM has no widths here.

    A building that reaches the middle of the road is an error in its outline, not a limit.
    """
    if not buildings:
        return
    tree = shapely.STRtree(buildings)
    for edge in graph.edges:
        line = shapely.LineString(edge.points[:, :2])
        near = tree.query(line, predicate="dwithin", distance=10)
        away = shapely.distance(tree.geometries[near], line)
        edge.free = round(float(away[away > 1].min(initial=np.inf)) - WALL_GAP, 2)


def _mark_loose(graph: Graph) -> None:
    neighbours = defaultdict(list)
    for edge in graph.edges:
        neighbours[edge.start].append(edge.end)
        neighbours[edge.end].append(edge.start)
    seen: set[int] = set()
    groups = []
    for first in range(len(graph.node_flags)):
        if first in seen:
            continue
        group, todo = [], [first]
        seen.add(first)
        while todo:
            at = todo.pop()
            group.append(at)
            for other in neighbours[at]:
                if other not in seen:
                    seen.add(other)
                    todo.append(other)
        groups.append(group)
    for group in sorted(groups, key=lambda g: (-len(g), g[0]))[1:]:
        for at in group:
            graph.node_flags[at] |= NodeFlag.LOOSE


def _add_turns(graph: Graph, osm: OsmData, index: dict[object, int]) -> None:
    """Keeps rules with one node between two roads. Rules across a third road are counted."""
    at_node = defaultdict(list)
    for number, edge in enumerate(graph.edges):
        for end in {edge.start, edge.end}:
            at_node[end, edge.way].append(number)
    inside = {edge.way for edge in graph.edges}
    for rule in osm.restrictions:
        if inside.isdisjoint((*rule.from_ways, *rule.to_ways)):
            continue
        node = index.get(rule.via_nodes[0]) if len(rule.via_nodes) == 1 else None
        if node is None or rule.kind not in TURN_KINDS:
            graph.skipped_turns += 1
            continue
        kind = TURN_KINDS.index(rule.kind)
        graph.turns += [
            (kind, a, node, b)
            for start in rule.from_ways
            for stop in rule.to_ways
            for a in at_node[node, start]
            for b in at_node[node, stop]
            if a != b or rule.kind == "no_u_turn"
        ]
    graph.turns.sort()


assert set(DRIVABLE) == set(RULES), "rules/roads.json must describe every drivable class"
