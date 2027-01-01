"""One clean list of buildings from two sources, each with a height and where it came from."""

import json
import re
from dataclasses import dataclass, replace
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import shapely

from mapgen.area import Area
from mapgen.mesh import squares
from mapgen.osm import Feature, OsmData
from mapgen.overture import OSM, missing_from_osm
from mapgen.overture import Building as Outline

RULES = json.loads(
    (Path(__file__).resolve().parents[1] / "rules" / "buildings.json").read_text(encoding="utf-8")
)
SMALLEST = 6.0  # m². Below this an outline is a drawing mistake or a dog house.
SIMPLIFY = 0.15  # metres
GRID = 0.01  # metres. Rounding makes two builds on different machines equal.
SANE_HEIGHT = (2.0, 120.0)
MAX_LEVELS = 40
ROAD_GAP = 0.3  # metres kept free beside a road


@dataclass(frozen=True)
class Building:
    id: str
    source: str
    licence: str
    kind: str
    kind_rule: str  # tag, place (what stands there or around it) or area
    height: float  # from the ground to the eaves
    height_rule: str  # osm_height, osm_levels, overture_height, overture_levels or estimate
    polygon: shapely.Polygon  # metres east and north of the area's origin
    style: str = ""  # from styles.json; empty lets the kind and the id decide


def build(area: Area, osm: list[Feature], extra: list[Outline]) -> list[Building]:
    window = area.to_local(shapely.box(*area.bbox))
    found: list[Building] = []

    for feature in sorted(osm, key=lambda f: f.id):
        for index, polygon in enumerate(_polygons(area.to_local(feature.geometry))):
            kind, kind_rule = kind_of(feature.tags.get("building", ""), polygon.area)
            height, rule = height_of(feature.tags, kind)
            name = feature.id if index == 0 else f"{feature.id}-{index}"
            found.append(
                Building(f"osm/{name}", OSM, "ODbL-1.0", kind, kind_rule, height, rule, polygon)
            )

    others = [b for b in extra if b.dataset != OSM]
    if others:
        outlines = area.to_local(np.array([b.geometry for b in others]))
        existing = np.array([b.polygon for b in found])
        for other, outline, is_new in zip(
            others, outlines, missing_from_osm(outlines, existing), strict=True
        ):
            if not is_new:
                continue
            for index, polygon in enumerate(_polygons(outline)):
                kind, kind_rule = kind_of("", polygon.area)
                height, rule = _overture_height(other, kind)
                name = other.id if index == 0 else f"{other.id}-{index}"
                found.append(
                    Building(
                        f"overture/{name}",
                        other.dataset,
                        other.licence,
                        kind,
                        kind_rule,
                        height,
                        rule,
                        polygon,
                    )
                )

    if not found:
        return []
    inside = shapely.covers(window, shapely.centroid(np.array([b.polygon for b in found])))
    return separate([b for b, hit in zip(found, inside, strict=True) if hit])


def separate(buildings: list[Building]) -> list[Building]:
    """Cuts overlaps, so no two walls stand in the same place. Earlier buildings win."""
    shapes = np.array([b.polygon for b in buildings])
    if len(shapes) == 0:
        return []
    first, second = shapely.STRtree(shapes).query(shapes, predicate="intersects")
    pairs = sorted((int(b), int(a)) for a, b in zip(first, second, strict=True) if a < b)
    for later, earlier in pairs:
        if shapes[later] is None or shapes[earlier] is None:
            continue
        if shapely.area(shapely.intersection(shapes[later], shapes[earlier])) < GRID:
            continue
        rest = _polygons(shapely.difference(shapes[later], shapes[earlier]))
        # Losing most of its area means it was a second drawing of the same building.
        keep = rest and rest[0].area > 0.5 * buildings[later].polygon.area
        shapes[later] = rest[0] if keep else None
    return [
        b if shape is b.polygon else replace(b, polygon=shape)
        for b, shape in zip(buildings, shapes, strict=True)
        if shape is not None
    ]


def _polygons(geometry: shapely.Geometry) -> list[shapely.Polygon]:
    """Valid, simplified polygons that are large enough, largest first."""
    fixed = shapely.make_valid(shapely.simplify(geometry, SIMPLIFY))
    fixed = shapely.set_precision(fixed, GRID)
    parts = [p for p in shapely.get_parts(fixed) if p.geom_type == "Polygon"]
    parts += [
        q
        for p in shapely.get_parts(fixed)
        if p.geom_type == "MultiPolygon"
        for q in shapely.get_parts(p)
    ]
    parts = [shapely.orient_polygons(shapely.normalize(p)) for p in parts if p.area >= SMALLEST]
    return sorted(parts, key=lambda p: (-p.area, p.wkb))


def kind_of(building_type: str, area: float) -> tuple[str, str]:
    if kind := RULES["kind_by_type"].get(building_type):
        return kind, "tag"
    steps = RULES["kind_by_area"]
    return next(s["kind"] for s in steps if area < s.get("below_m2", float("inf"))), "area"


def refine(area: Area, buildings: list[Building], osm: OsmData) -> list[Building]:
    """Replaces kinds guessed from size by what OSM says stands there, such as a shop or a
    school yard, and updates the heights that depended on them."""
    shapes = np.array([b.polygon for b in buildings])
    tree = shapely.STRtree(shapes)
    found: dict[int, str] = {}
    places = sorted([*osm.pois, *osm.places], key=lambda p: p.id)
    for rule in RULES["kind_by_place"]:  # strongest first
        for place in places:
            if place.tags.get(rule["key"]) not in rule["values"]:
                continue
            shape = area.to_local(place.geometry)
            if shape.geom_type == "Point":
                near = tree.query_nearest(shape, max_distance=rule.get("reach", 1))
                hits = near[:1]
            elif shape.area > 0:
                hits = tree.query(shape, predicate="intersects")
                centres = shapely.centroid(shapes[hits])
                hits = hits[shapely.contains(shape, centres) | (shapes[hits] == shape)]
            else:
                continue
            for hit in hits:
                size = shapes[hit].area
                if rule.get("from_m2", 0) <= size < rule.get("below_m2", np.inf):
                    found.setdefault(int(hit), rule["kind"])
    result = []
    for number, b in enumerate(buildings):
        if b.kind_rule == "area" and number in found:
            kind = found[number]
            height = RULES["height_by_kind"][kind] if b.height_rule == "estimate" else b.height
            b = replace(b, kind=kind, kind_rule="place", height=height)
        result.append(b)
    return result


def clear_roads(buildings: list[Building], roads: shapely.Geometry) -> tuple[list[Building], int]:
    """Cuts away what stands on a road, and drops a building that mostly does."""
    shapes, parts = np.array([b.polygon for b in buildings]), squares(roads)
    hit, part = shapely.STRtree(parts).query(shapes, predicate="dwithin", distance=ROAD_GAP)
    on_road: dict[int, list[int]] = {}
    for number, other in zip(hit.tolist(), part.tolist(), strict=True):
        on_road.setdefault(number, []).append(other)
    result, dropped = [], 0
    for number, b in enumerate(buildings):
        if number in on_road:
            road = shapely.union_all(parts[on_road[number]])
            rest = _polygons(shapely.difference(b.polygon, road.buffer(ROAD_GAP, quad_segs=2)))
            if not rest or rest[0].area < 0.5 * b.polygon.area:
                dropped += 1
                continue
            b = replace(b, polygon=rest[0])
        result.append(b)
    return result, dropped


def height_of(tags: dict[str, str], kind: str) -> tuple[float, str]:
    if (height := parse_metres(tags.get("height", ""))) is not None:
        return height, "osm_height"
    levels = parse_number(tags.get("building:levels", ""))
    if levels is not None and 1 <= levels <= MAX_LEVELS:
        return levels * RULES["metres_per_level"], "osm_levels"
    return RULES["height_by_kind"][kind], "estimate"


def _overture_height(outline: Outline, kind: str) -> tuple[float, str]:
    if outline.height is not None and SANE_HEIGHT[0] <= outline.height <= SANE_HEIGHT[1]:
        return round(outline.height, 2), "overture_height"
    if outline.levels is not None and 1 <= outline.levels <= MAX_LEVELS:
        return outline.levels * RULES["metres_per_level"], "overture_levels"
    return RULES["height_by_kind"][kind], "estimate"


def parse_number(text: str) -> float | None:
    match = re.fullmatch(r"(\d+(?:[.,]\d+)?)", text.strip())
    return float(match[1].replace(",", ".")) if match else None


def parse_metres(text: str) -> float | None:
    """OSM heights are metres, sometimes with the unit. Anything unusual is ignored."""
    value = parse_number(re.sub(r"\s*m$", "", text.strip()))
    return value if value is not None and SANE_HEIGHT[0] <= value <= SANE_HEIGHT[1] else None


def save(buildings: list[Building], path: Path) -> None:
    columns = {
        name: [getattr(b, name) for b in buildings]
        for name in ("id", "source", "licence", "kind", "kind_rule", "height", "height_rule")
    }
    columns["polygon"] = [shapely.to_wkb(b.polygon, byte_order=1) for b in buildings]
    pq.write_table(pa.table(columns), path)
