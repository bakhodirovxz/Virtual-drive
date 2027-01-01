"""Reads the parts of an OpenStreetMap extract the pipeline needs."""

import hashlib
import pickle
from dataclasses import dataclass, field, replace
from pathlib import Path

import osmium
import shapely
from osmium.filter import KeyFilter

from mapgen.area import BBox

POI_KEYS = ("amenity", "shop", "leisure", "tourism", "office", "healthcare", "craft")
PLACE_KEYS = ("natural", "landuse", "barrier", "man_made", "power")
KEYS = ("building", "highway", "restriction", "railway", "waterway", *POI_KEYS, *PLACE_KEYS)


FAR = 0.05  # degrees, about 5 km: wider than any building, school or market


@dataclass(frozen=True)
class Feature:
    id: str  # like w123, the OSM type and number
    tags: dict[str, str]
    geometry: shapely.Geometry  # longitude, latitude


@dataclass(frozen=True)
class Way(Feature):
    nodes: tuple[int, ...] = ()


@dataclass(frozen=True)
class Restriction:
    """A turn rule such as no_left_turn. Ways that end at `via` are split there."""

    id: str
    kind: str
    from_ways: tuple[int, ...]
    via_nodes: tuple[int, ...]
    via_ways: tuple[int, ...]
    to_ways: tuple[int, ...]


@dataclass
class OsmData:
    timestamp: str = ""
    buildings: list[Feature] = field(default_factory=list)
    roads: list[Way] = field(default_factory=list)
    lines: list[Way] = field(default_factory=list)  # railways and waterways
    road_points: list[Feature] = field(default_factory=list)  # signals, crossings, stops
    pois: list[Feature] = field(default_factory=list)
    places: list[Feature] = field(default_factory=list)  # land use, water, trees, fences
    restrictions: list[Restriction] = field(default_factory=list)
    broken: int = 0  # objects whose geometry could not be built


def with_local_knowledge(data: OsmData, additions, corrections: dict) -> OsmData:
    """Adds what the file of the area says and OpenStreetMap does not have (yet)."""

    def corrected(features: list) -> list:
        return [
            replace(f, tags=f.tags | corrections[f.id]) if f.id in corrections else f
            for f in features
        ]

    places, pois = corrected(data.places), corrected(data.pois)
    for number, extra in enumerate(additions):
        shape = (
            shapely.Point(extra["point"]) if "point" in extra else shapely.Polygon(extra["ring"])
        )
        feature = Feature(f"local{number}", extra["tags"], shape)
        if any(key in feature.tags for key in PLACE_KEYS):
            places.append(feature)
        if any(key in feature.tags for key in POI_KEYS):
            pois.append(feature)
    return replace(data, places=places, pois=pois)


def read_cached(path: Path, bbox: BBox, cache: Path) -> OsmData:
    """`read` goes through the whole country, so its result is kept until an input changes.

    The cache holds pickles written by this function only. Never copy one from elsewhere.
    """
    stat = path.stat()
    code = Path(__file__).read_bytes()
    key = hashlib.sha256(repr((path.name, stat.st_size, stat.st_mtime_ns, bbox)).encode() + code)
    target = cache / f"osm-{key.hexdigest()[:16]}.pickle"
    if target.exists():
        return pickle.loads(target.read_bytes())
    print("Reading OpenStreetMap, one or two minutes the first time ...", flush=True)
    data = read(path, bbox)
    cache.mkdir(parents=True, exist_ok=True)
    for old in cache.glob("osm-*.pickle"):
        old.unlink()
    target.write_bytes(pickle.dumps(data))
    return data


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
                data.restrictions.append(_restriction(item))
            continue
        if item.is_way() and item.is_closed() and "highway" not in item.tags:
            continue  # comes again as an area
        if item.is_area() and _is_far(item, bbox):
            continue
        try:
            geometry = _geometry(item, wkb)
        except (RuntimeError, osmium.InvalidLocationError):
            data.broken += 1  # usually a way that leaves the extract
            continue
        if geometry is None or not window.intersects(geometry):
            continue
        _sort_in(data, item, dict(item.tags), geometry)
    return data


def _is_far(area, bbox: BBox) -> bool:
    """A cheap look at one corner, because building every shape in the country is slow."""
    ring = next(iter(area.outer_rings()), None)
    if ring is None:
        return False  # a broken outline, which is counted when its shape fails
    corner = next(iter(ring)).location
    west, south, east, north = bbox
    return not (west - FAR < corner.lon < east + FAR and south - FAR < corner.lat < north + FAR)


def _restriction(item) -> Restriction:
    def refs(kind: str, role: str) -> tuple[int, ...]:
        return tuple(m.ref for m in item.members if m.type == kind and m.role == role)

    return Restriction(
        id=f"r{item.id}",
        kind=item.tags.get("restriction", ""),
        from_ways=refs("w", "from"),
        via_nodes=refs("n", "via"),
        via_ways=refs("w", "via"),
        to_ways=refs("w", "to"),
    )


def _geometry(item, wkb: osmium.geom.WKBFactory) -> shapely.Geometry | None:
    if item.is_node():
        return shapely.Point(item.lon, item.lat)
    if item.is_way():
        if len(item.nodes) < 2:
            return None
        # Keeps one point per node, which the WKB factory does not promise.
        return shapely.LineString([(n.lon, n.lat) for n in item.nodes])
    return shapely.from_wkb(bytes.fromhex(wkb.create_multipolygon(item)))


def _sort_in(data: OsmData, item, tags: dict[str, str], geometry: shapely.Geometry) -> None:
    if item.is_way():
        way = Way(f"w{item.id}", tags, geometry, tuple(n.ref for n in item.nodes))
        if "highway" in tags:
            data.roads.append(way)
        elif "railway" in tags or "waterway" in tags:
            data.lines.append(way)
        elif any(key in tags for key in PLACE_KEYS):
            data.places.append(way)
        return
    if item.is_node():
        feature = Feature(f"n{item.id}", tags, geometry)
        if "highway" in tags:
            data.road_points.append(feature)
    else:
        feature = Feature(f"{'w' if item.from_way() else 'r'}{item.orig_id()}", tags, geometry)
        if tags.get("building", "no") != "no":
            data.buildings.append(feature)
    if any(key in tags for key in PLACE_KEYS):
        data.places.append(feature)
    if any(key in tags for key in POI_KEYS):
        data.pois.append(feature)
