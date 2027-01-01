"""Road measurements for the data report."""

from collections import defaultdict
from collections.abc import Iterable

from mapgen.osm import Way

# From large to small. Link roads count with their main class.
DRIVABLE = (
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "living_street",
    "service",
)


def road_class(way: Way) -> str:
    return way.tags["highway"].removesuffix("_link")


def is_drivable(way: Way) -> bool:
    return road_class(way) in DRIVABLE


def connected_parts(ways: Iterable[Way]) -> list[set[str]]:
    """Groups road ids that are joined through shared nodes, largest group first."""
    parent: dict[int, int] = {}

    def root(node: int) -> int:
        parent.setdefault(node, node)
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    ways = list(ways)
    for way in ways:
        first = root(way.nodes[0])
        for node in way.nodes[1:]:
            parent[root(node)] = first
    groups: dict[int, set[str]] = defaultdict(set)
    for way in ways:
        groups[root(way.nodes[0])].add(way.id)
    return sorted(groups.values(), key=lambda ids: (-len(ids), min(ids)))
