"""Reads the parts of an OpenStreetMap extract the pipeline needs."""

from dataclasses import dataclass, field
from pathlib import Path

import osmium
import shapely
from osmium.filter import KeyFilter

from mapgen.area import BBox

POI_KEYS = ("amenity", "shop", "leisure", "tourism", "office", "healthcare", "craft")
KEYS = ("building", "highway", "restriction", "railway", "waterway", *POI_KEYS)


@dataclass(frozen=True)
class Feature:
    id: str  # like w123, the OSM type and number
    tags: dict[str, str]
    geometry: shapely.Geometry  # longitude, latitude


@dataclass(frozen=True)
class Way(Feature):
    nodes: tuple[int, ...] = ()


@dataclass
class OsmData:
    timestamp: str = ""
    buildings: list[Feature] = field(default_factory=list)
    roads: list[Way] = field(default_factory=list)
    lines: list[Way] = field(default_factory=list)  # railways and waterways
    road_points: list[Feature] = field(default_factory=list)  # signals, crossings, stops
    pois: list[Feature] = field(default_factory=list)
    restrictions: list[set[int]] = field(default_factory=list)  # way ids of each rule
    broken: int = 0  # objects whose geometry could not be built


def read(path: Path, bbox: BBox) -> OsmData:
    data = OsmData()
    window = shapely.box(*bbox)
    shapely.prepare(window)
    wkb = osmium.geom.WKBFactory()
    processor = osmium.FileProcessor(str(path)).with_areas(KeyFilter(*KEYS))
    processor = processor.with_filter(KeyFilter(*KEYS))
    data.timestamp = processor.header.get("osmosis_replication_timestamp", "")

    for item in processor:
        if item.is_relation():
            if item.tags.get("type") == "restriction":
                data.restrictions.append({m.ref for m in item.members if m.type == "w"})
            continue
        if item.is_way() and item.is_closed() and "highway" not in item.tags:
            continue  # comes again as an area
        try:
            geometry = _geometry(item, wkb)
        except (RuntimeError, osmium.InvalidLocationError):
            data.broken += 1  # usually a way that leaves the extract
            continue
        if geometry is None or not window.intersects(geometry):
            continue
        _sort_in(data, item, dict(item.tags), geometry)
    return data


def _geometry(item, wkb: osmium.geom.WKBFactory) -> shapely.Geometry | None:
    if item.is_node():
        return shapely.Point(item.lon, item.lat)
    if item.is_way():
        if len(item.nodes) < 2:
            return None
        return shapely.from_wkb(bytes.fromhex(wkb.create_linestring(item)))
    return shapely.from_wkb(bytes.fromhex(wkb.create_multipolygon(item)))


def _sort_in(data: OsmData, item, tags: dict[str, str], geometry: shapely.Geometry) -> None:
    if item.is_way():
        way = Way(f"w{item.id}", tags, geometry, tuple(n.ref for n in item.nodes))
        if "highway" in tags:
            data.roads.append(way)
        elif "railway" in tags or "waterway" in tags:
            data.lines.append(way)
        return
    if item.is_node():
        feature = Feature(f"n{item.id}", tags, geometry)
        if "highway" in tags:
            data.road_points.append(feature)
    else:
        feature = Feature(f"{'w' if item.from_way() else 'r'}{item.orig_id()}", tags, geometry)
        if tags.get("building", "no") != "no":
            data.buildings.append(feature)
    if any(key in tags for key in POI_KEYS):
        data.pois.append(feature)
