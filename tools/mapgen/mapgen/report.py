"""The data report: what the open data holds before any geometry is made from it."""

from collections import Counter, defaultdict
from dataclasses import dataclass

import numpy as np
import shapely

from mapgen.area import Area, BBox, to_metres
from mapgen.osm import POI_KEYS, Feature, OsmData
from mapgen.overture import OSM, Building, missing_from_osm
from mapgen.roads import DRIVABLE, connected_parts, is_drivable, road_class

ROAD_TAGS = ("lanes", "maxspeed", "surface", "name")
TOP = 12


@dataclass
class RoadClass:
    km: float = 0.0
    parts: int = 0
    missing_km: Counter = None  # kilometres without each tag

    def __post_init__(self) -> None:
        self.missing_km = Counter()


@dataclass
class Summary:
    """Everything measured inside one candidate area."""

    size_km: tuple[float, float]
    osm_buildings: int
    with_height: int
    with_levels: int
    with_either: int
    building_types: Counter
    added: Counter  # Overture buildings that OSM lacks, by dataset
    added_with_height: int
    small_added: int
    licences: set[str]
    roads: dict[str, RoadClass]
    other_paths_km: float
    loose_parts: list[tuple[float, str]]  # kilometres and one road id, longest first
    points: Counter
    bridges: int
    tunnels: int
    restrictions: int
    lines_km: Counter
    pois: Counter

    @property
    def buildings(self) -> int:
        return self.osm_buildings + sum(self.added.values())


def summarise(bbox: BBox, osm: OsmData, extra: list[Building], added: np.ndarray) -> Summary:
    window = shapely.box(*bbox)
    shapely.prepare(window)

    def inside(features: list) -> list:
        """By centre, so a building on the border belongs to exactly one side."""
        if not features:
            return []
        centres = shapely.centroid(np.array([f.geometry for f in features]))
        return [f for f, hit in zip(features, shapely.covers(window, centres), strict=True) if hit]

    buildings = inside(osm.buildings)
    new = inside([b for b, is_new in zip(extra, added, strict=True) if is_new])
    new_areas = shapely.area(to_metres(np.array([b.geometry for b in new]))) if new else []

    roads: dict[str, RoadClass] = defaultdict(RoadClass)
    lengths: dict[str, float] = {}
    other_paths = 0.0
    bridges = tunnels = 0
    way_ids = set()
    for way in osm.roads:
        if not window.intersects(way.geometry):
            continue
        km = length_km(way.geometry, window)
        if not is_drivable(way):
            other_paths += km
            continue
        lengths[way.id] = km
        way_ids.add(int(way.id[1:]))
        bridges += way.tags.get("bridge", "no") != "no"
        tunnels += way.tags.get("tunnel", "no") != "no"
        entry = roads[road_class(way)]
        entry.km += km
        entry.parts += 1
        for tag in ROAD_TAGS:
            if tag not in way.tags:
                entry.missing_km[tag] += km

    loose = []
    for ids in connected_parts(filter(is_drivable, osm.roads))[1:]:
        here = sorted(ids & lengths.keys())
        if here:
            loose.append((sum(lengths[i] for i in here), here[0]))

    lines = Counter()
    for way in osm.lines:
        if window.intersects(way.geometry):
            kind = "railway" if "railway" in way.tags else "waterway"
            lines[f"{kind}={way.tags[kind]}"] += length_km(way.geometry, window)

    west, south, east, north = shapely.bounds(to_metres(window))
    return Summary(
        size_km=((east - west) / 1000, (north - south) / 1000),
        osm_buildings=len(buildings),
        with_height=sum("height" in b.tags for b in buildings),
        with_levels=sum("building:levels" in b.tags for b in buildings),
        with_either=sum("height" in b.tags or "building:levels" in b.tags for b in buildings),
        building_types=Counter(b.tags["building"] for b in buildings),
        added=Counter(b.dataset for b in new),
        added_with_height=sum(b.height is not None for b in new),
        small_added=sum(area < 15 for area in new_areas),
        licences={b.licence for b in new},
        roads=dict(roads),
        other_paths_km=other_paths,
        loose_parts=sorted(loose, key=lambda part: (-part[0], part[1])),
        points=Counter(p.tags["highway"] for p in inside(osm.road_points)),
        bridges=bridges,
        tunnels=tunnels,
        restrictions=sum(
            not way_ids.isdisjoint((*rule.from_ways, *rule.to_ways)) for rule in osm.restrictions
        ),
        lines_km=lines,
        pois=Counter(kind for poi in inside(osm.pois) for kind in poi_kinds(poi)),
    )


def length_km(geometry: shapely.Geometry, window: shapely.Geometry) -> float:
    return shapely.length(to_metres(shapely.intersection(geometry, window))) / 1000


def poi_kinds(poi: Feature) -> list[str]:
    return [f"{key}={poi.tags[key]}" for key in POI_KEYS if key in poi.tags]


def render(area: Area, osm: OsmData, extra: list[Building], provenance: dict) -> str:
    outlines = to_metres(np.array([b.geometry for b in extra]))
    osm_outlines = to_metres(np.array([b.geometry for b in osm.buildings]))
    added = missing_from_osm(outlines, osm_outlines)
    # Overture carries its own copy of OSM. Ours is read from OSM directly.
    added &= np.array([b.dataset != OSM for b in extra])
    found = {name: summarise(bbox, osm, extra, added) for name, bbox in area.candidates.items()}
    names = list(found)
    out = [f"# Ma'lumot hisoboti: {area.name}", ""]
    out += [f"Yaratilgan: `python -m mapgen report --area {area.key}`. Qo'lda tahrirlamang.", ""]
    out += [f"OSM ma'lumoti holati: {osm.timestamp or 'nomaʼlum'}.", ""]
    out += ["## Hududlar", ""]
    out += table(
        ["Hudud", "G'arb, janub, sharq, shimol", "O'lcham, km"],
        [
            [
                name,
                ", ".join(map(str, area.candidates[name])),
                " x ".join(f"{k:.2f}" for k in s.size_km),
            ]
            for name, s in found.items()
        ],
    )

    def compare(title: str, rows: list[tuple[str, object]]) -> None:
        out.extend(["", f"## {title}", ""])
        out.extend(
            table(["", *names], [[label, *(get(found[n]) for n in names)] for label, get in rows])
        )

    compare(
        "Binolar",
        [
            ("OSM binolari", lambda s: s.osm_buildings),
            ("Overture qo'shadigan, OSM'da yo'q", lambda s: sum(s.added.values())),
            ("**Jami**", lambda s: f"**{s.buildings}**"),
            ("OSM: balandligi bor", lambda s: share(s.with_height, s.osm_buildings)),
            ("OSM: qavat soni bor", lambda s: share(s.with_levels, s.osm_buildings)),
            (
                "Jami ichida balandligi yoki qavati ma'lum",
                lambda s: share(s.with_either + s.added_with_height, s.buildings),
            ),
            (
                "Qo'shilganlar ichida 15 m² dan kichik",
                lambda s: share(s.small_added, sum(s.added.values())),
            ),
        ],
    )
    sources = sorted({(d, *sorted(s.licences)) for s in found.values() for d in s.added})
    out += [
        "",
        "Qo'shimcha binolar manbasi va litsenziyasi: "
        + ("; ".join(", ".join(x) for x in sources) or "yo'q")
        + ".",
    ]
    compare_counter(out, "OSM bino turlari", found, lambda s: s.building_types)

    out += ["", "## Avtomobil yo'llari", ""]
    for name, s in found.items():
        total = sum(r.km for r in s.roads.values())
        rows = [
            [cls, f"{r.km:.1f}", r.parts, *(share(r.missing_km[t], r.km) for t in ROAD_TAGS)]
            for cls in DRIVABLE
            if (r := s.roads.get(cls))
        ]
        missing = [sum(r.missing_km[t] for r in s.roads.values()) for t in ROAD_TAGS]
        rows.append(
            [
                "**Jami**",
                f"**{total:.1f}**",
                sum(r.parts for r in s.roads.values()),
                *(share(m, total) for m in missing),
            ]
        )
        out += [f"### {name}", ""]
        out += table(
            ["Sinf", "km", "Bo'laklar", "polosasiz", "tezliksiz", "qoplamasiz", "nomsiz"], rows
        )
        out += ["", f"Piyoda, velosiped va dala yo'llari: {s.other_paths_km:.1f} km.", ""]
    out.pop()

    compare(
        "Yo'l tarmog'i",
        [
            ("Asosiy tarmoqdan uzilgan qismlar", lambda s: len(s.loose_parts)),
            ("Ularning uzunligi, km", lambda s: f"{sum(km for km, _ in s.loose_parts):.1f}"),
            (
                "Eng uzunlari",
                lambda s: (
                    ", ".join(
                        f"[{km * 1000:.0f} m](https://www.openstreetmap.org/way/{i[1:]})"
                        for km, i in s.loose_parts[:3]
                    )
                    or "yo'q"
                ),
            ),
            ("Ko'prik bo'laklari", lambda s: s.bridges),
            ("Tunnel bo'laklari", lambda s: s.tunnels),
            ("Burilish cheklovlari", lambda s: s.restrictions),
            ("Svetofor nuqtalari", lambda s: s.points["traffic_signals"]),
            ("Piyodalar o'tish joylari", lambda s: s.points["crossing"]),
            ("Avtobus bekatlari", lambda s: s.points["bus_stop"]),
        ],
    )
    compare_counter(out, "Temir yo'l va suv, km", found, lambda s: s.lines_km, "{:.1f}")
    compare_counter(out, "Do'kon va muassasalar", found, lambda s: s.pois)

    out += ["", "## Manba fayllari", ""]
    out += table(
        ["Fayl", "Manba", "Yuklangan", "SHA-256"],
        [
            [f, p["source"], p["downloaded"], f"`{p['sha256'][:16]}…`"]
            for f, p in sorted(provenance.items())
        ],
    )
    out += [
        "",
        "Geometriyasi buzilgan yoki faylda to'liq bo'lmagan obyektlar "
        f"(butun fayl bo'yicha): {osm.broken}.",
    ]
    return "\n".join(out) + "\n"


def compare_counter(out: list[str], title: str, found: dict[str, Summary], get, form="{}") -> None:
    """The most common kinds over all candidates, one column per candidate."""
    total = sum((get(s) for s in found.values()), Counter())
    top = sorted(total, key=lambda kind: (-total[kind], kind))
    out += ["", f"## {title}", ""]
    rows = [
        [f"`{kind}`", *(form.format(get(s)[kind]) for s in found.values())] for kind in top[:TOP]
    ]
    if rest := top[TOP:]:
        rows.append(
            [
                f"yana {len(rest)} tur",
                *(form.format(sum(get(s)[k] for k in rest)) for s in found.values()),
            ]
        )
    rows.append(["**Jami**", *(form.format(sum(get(s).values())) for s in found.values())])
    out += table(["", *found], rows)


def share(part: float, whole: float) -> str:
    if not whole:
        return "–"
    percent = f"{100 * part / whole:.1f}%"
    return f"{part} ({percent})" if isinstance(part, int) else percent


def table(head: list[str], rows: list[list]) -> list[str]:
    lines = [head, ["---"] * len(head), *rows]
    return ["| " + " | ".join(str(cell) for cell in line) + " |" for line in lines]
