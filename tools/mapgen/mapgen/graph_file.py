"""roads.bin: the road graph for navigation, traffic and exams.

Little-endian. A 32-byte header, then these tables one after another, without gaps:

    header   magic "TRG1", then u32 counts of nodes, edges, points, turns and text bytes,
             then two zero u32
    nodes    NODE   per node
    edges    EDGE   per edge, points first_point .. first_point + point_count
    points   POINT  along the edges, both ends included
    turns    TURN   edge numbers before and after a node
    text     UTF-8 road names, each ended by a zero byte; offset 0 is the empty name

Coordinates are game axes: x east, y up, z south, in metres from the area's origin.
"""

from pathlib import Path

import numpy as np

from mapgen.graph import SURFACES, Graph
from mapgen.roads import DRIVABLE

MAGIC = b"TRG1"
HEADER = np.dtype([("magic", "S4"), ("counts", "<u4", 5), ("zero", "<u4", 2)])
POINT = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4")])
NODE = np.dtype([("at", POINT), ("flags", "<u4")])
EDGE = np.dtype(
    [
        ("way", "<u8"),
        ("start", "<u4"),
        ("end", "<u4"),
        ("first_point", "<u4"),
        ("point_count", "<u4"),
        ("name", "<u4"),
        ("length", "<f4"),
        ("road_class", "u1"),
        ("surface", "u1"),
        ("forward", "u1"),
        ("backward", "u1"),
        ("speed", "u1"),
        ("flags", "u1"),
        ("width", "<u2"),  # between the kerbs, in centimetres
    ]
)
TURN = np.dtype([("kind", "<u4"), ("before", "<u4"), ("node", "<u4"), ("after", "<u4")])


def _points(table: np.ndarray) -> np.ndarray:
    result = np.zeros(len(table), POINT)
    east, north, height = np.round(table, 2).T if len(table) else (0, 0, 0)
    # Adding zero turns -0.0 into 0.0, which has different bytes.
    result["x"], result["y"], result["z"] = east + 0.0, height + 0.0, -north + 0.0
    return result


def to_bytes(graph: Graph) -> bytes:
    nodes = np.zeros(len(graph.nodes), NODE)
    nodes["at"] = _points(graph.nodes)
    nodes["flags"] = [int(f) for f in graph.node_flags]

    text, offsets = bytearray(b"\0"), {"": 0}
    edges = np.zeros(len(graph.edges), EDGE)
    first = 0
    for row, edge in zip(edges, graph.edges, strict=True):
        if edge.name not in offsets:
            offsets[edge.name] = len(text)
            text += edge.name.encode() + b"\0"
        row["way"], row["start"], row["end"] = edge.way, edge.start, edge.end
        row["first_point"], row["point_count"] = first, len(edge.points)
        row["name"] = offsets[edge.name]
        row["length"] = np.linalg.norm(np.diff(edge.points[:, :2], axis=0), axis=1).sum()
        row["road_class"] = DRIVABLE.index(edge.road_class)
        row["surface"] = SURFACES.index(edge.surface)
        row["forward"], row["backward"] = edge.forward, edge.backward
        row["speed"], row["flags"] = edge.speed, int(edge.flags)
        row["width"] = round(edge.half_width * 200)
        first += len(edge.points)
    points = _points(np.concatenate([e.points for e in graph.edges] or [np.zeros((0, 3))]))
    turns = np.array(graph.turns, TURN)
    text += b"\0" * (-len(text) % 4)

    header = np.zeros(1, HEADER)
    header["magic"] = MAGIC
    header["counts"] = [len(nodes), len(edges), len(points), len(turns), len(text)]
    tables = (header, nodes, edges, points, turns)
    return b"".join(t.tobytes() for t in tables) + bytes(text)


def read(path: Path) -> dict[str, np.ndarray | bytes]:
    data = path.read_bytes()
    header = np.frombuffer(data, HEADER, 1)[0]
    if header["magic"] != MAGIC:
        raise ValueError(f"{path} is not a road graph")
    at = HEADER.itemsize
    tables = {}
    for name, dtype, count in zip(
        ("nodes", "edges", "points", "turns"),
        (NODE, EDGE, POINT, TURN),
        header["counts"][:4],
        strict=True,
    ):
        tables[name] = np.frombuffer(data, dtype, int(count), at)
        at += dtype.itemsize * int(count)
    tables["text"] = data[at : at + int(header["counts"][4])]
    return tables
