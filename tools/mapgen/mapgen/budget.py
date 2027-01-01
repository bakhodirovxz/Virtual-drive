"""What a phone or PC would have to draw from the heaviest places, by the rules in lod.json."""

import json
from pathlib import Path

import numpy as np

from mapgen import shapes
from mapgen.area import QUARTER, TILE
from mapgen.props import Props

RULES = json.loads(
    (Path(__file__).resolve().parents[1] / "rules" / "lod.json").read_text(encoding="utf-8")
)
VIEW = np.cos(np.radians(50))  # half of a wide view, plus some room
CAMERAS = 60.0  # metres between the places that are tried


def worst(files: dict, things: Props, device: str) -> dict[str, float]:
    """The largest number of triangles and draw calls seen from any place in any direction."""
    rule = RULES[device]
    place, full, light, pieces = [], [], [], []
    far_place, far_count, far_pieces = [], [], []
    count = {}
    for path, parts in files.items():
        for part in parts:
            n = len(part.triangles)
            if path.endswith("/far.glb"):
                tile = tuple(int(v) for v in path.split("/")[0].split("_"))
                count.setdefault(("far", tile), [0, 0])
                count["far", tile][0] += n
                count["far", tile][1] += 1
            elif "/" in path:
                tile, level = path.removesuffix(".glb").split("/")
                x, y = (int(v) for v in tile.split("_"))
                _, i, j = part.name.split("_")
                key = (level, (2 * x + int(i), 2 * y + int(j)))
                count.setdefault(key, [0, 0])
                count[key][0] += n
                count[key][1] += 1
    for key in sorted({k for level, k in count if level != "far"}):
        place.append(key)
        full.append(count.get(("full", key), (0, 0))[0])
        light.append(count.get(("light", key), (0, 0))[0])
        pieces.append(max(count.get((level, key), (0, 0))[1] for level in ("full", "light")))
    for (level, key), (n, m) in sorted(count.items()):
        if level == "far":
            far_place.append(key)
            far_count.append(n)
            far_pieces.append(m)
    place, far_place = np.array(place, float), np.array(far_place, float)
    full, light, pieces = (np.array(v) for v in (full, light, pieces))
    far_count, far_pieces = np.array(far_count), np.array(far_pieces)
    each = np.array([[len(m.joined()["corners"]) for m in p] for p in shapes.models().values()])

    # Only around the heaviest quarters; the others cannot be worse.
    busiest = place[np.argsort(-full, kind="stable")[:40]]
    spots = np.unique(
        np.concatenate(
            [
                (q + np.array([x, y])[None]) * QUARTER
                for q in busiest[:, None]
                for x in np.arange(0, 1, CAMERAS / QUARTER)
                for y in np.arange(0, 1, CAMERAS / QUARTER)
            ]
        ).round(3),
        axis=0,
    )
    result = {"triangles": 0, "draw_calls": 0}
    for spot in spots:
        near = _away(spot, place * QUARTER, QUARTER)
        tile_near = _away(spot, far_place * TILE, TILE)
        # A tile is either in the far mesh or shown by its quarters.
        close = {tuple(t) for t in far_place[tile_near <= rule["light"]].astype(int).tolist()}
        parent = np.floor(place / 2).astype(int)
        shown = np.array([tuple(t) in close for t in parent.tolist()])
        detailed = shown & (near <= rule["full"])
        triangles = np.where(detailed, full, light) * shown
        beyond = (tile_near > rule["light"]) & (tile_near <= rule["far"])
        gap = things.points[:, :2] - spot
        distance = np.hypot(*gap.T)
        rows = np.flatnonzero(distance <= rule["props_light"])
        fine = distance[rows] <= rule["props_full"]
        kinds = things.kinds[rows]
        weight = np.where(fine, each[kinds, 0], each[kinds, 1])
        for turn in np.arange(8) * np.pi / 4:
            ahead = np.array([np.cos(turn), np.sin(turn)])
            see = _seen(spot, ahead, place * QUARTER, QUARTER) & shown
            see_far = _seen(spot, ahead, far_place * TILE, TILE) & beyond
            in_view = gap[rows] @ ahead >= VIEW * distance[rows] - 5
            models = 2 * kinds[in_view] + fine[in_view]
            total = triangles[see].sum() + far_count[see_far].sum() + weight[in_view].sum()
            calls = pieces[see].sum() + far_pieces[see_far].sum() + len(np.unique(models))
            result["triangles"] = max(result["triangles"], int(total))
            result["draw_calls"] = max(result["draw_calls"], int(calls))
    return result


def _away(spot: np.ndarray, corner: np.ndarray, size: float) -> np.ndarray:
    """Distance from a place to squares given by their lower left corners."""
    return np.hypot(*np.maximum(np.maximum(corner - spot, spot - corner - size), 0).T)


def _seen(spot: np.ndarray, ahead: np.ndarray, corner: np.ndarray, size: float) -> np.ndarray:
    """Whether any part of a square can be in view: its surrounding circle against the cone."""
    gap = corner + size / 2 - spot
    radius = size * 0.7072
    along = gap @ ahead
    across = np.abs(gap @ np.array([-ahead[1], ahead[0]]))
    edge = np.sqrt(1 - VIEW**2)
    return across * VIEW - along * edge < radius


def problems(measured: dict[str, dict[str, float]]) -> list[str]:
    return [
        f"{device} would draw {n} {what.replace('_', ' ')}, budget {RULES[device][what]}"
        for device, result in measured.items()
        for what, n in result.items()
        if n > RULES[device][what]
    ]
