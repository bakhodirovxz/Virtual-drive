"""Downloads source data and records exactly what was downloaded."""

import hashlib
import json
import time
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import pyarrow.parquet as pq

from mapgen.area import Area

ATTEMPTS = 8
CHUNK = 1 << 20


@dataclass(frozen=True)
class Files:
    osm: Path
    overture: Path
    elevation: Path


def paths(area: Area, data: Path) -> Files:
    return Files(
        osm=data / area.osm_url.rsplit("/", 1)[1],
        overture=data / f"{area.key}-overture-buildings-{area.overture_release}.parquet",
        elevation=data / area.elevation_url.rsplit("/", 1)[1],
    )


def fetch_all(area: Area, data: Path) -> None:
    data.mkdir(parents=True, exist_ok=True)
    files = paths(area, data)
    if not files.osm.exists():
        download(area.osm_url, files.osm)
        check_md5(files.osm, area.osm_url + ".md5")
    record(data, files.osm, area.osm_url)
    if not files.overture.exists():
        download_overture(area, files.overture)
    record(data, files.overture, f"Overture Maps {area.overture_release}, theme buildings")
    if not files.elevation.exists():
        download(area.elevation_url, files.elevation)
    record(data, files.elevation, area.elevation_url)


def require_all(area: Area, data: Path) -> Files:
    files = paths(area, data)
    missing = [str(p) for p in (files.osm, files.overture, files.elevation) if not p.exists()]
    if missing:
        raise SystemExit(f"Missing {missing}. Run: python -m mapgen fetch --area {area.key}")
    return files


def download(url: str, target: Path) -> None:
    """Resumes after a dropped connection. The file appears only when it is complete."""
    part = target.with_suffix(target.suffix + ".part")
    for attempt in range(1, ATTEMPTS + 1):
        have = part.stat().st_size if part.exists() else 0
        request = urllib.request.Request(url, headers={"User-Agent": "mapgen"})
        if have:
            request.add_header("Range", f"bytes={have}-")
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                resumed = response.status == 206
                size = int(response.headers["Content-Length"]) + (have if resumed else 0)
                with part.open("ab" if resumed else "wb") as out:
                    while chunk := response.read(CHUNK):
                        out.write(chunk)
            if part.stat().st_size == size:
                part.replace(target)
                return
        except OSError as error:
            print(f"  attempt {attempt} of {ATTEMPTS}: {error}", flush=True)
            time.sleep(attempt)
    raise SystemExit(f"Could not download {url}\nDownload it by hand and save it as {target}")


def check_md5(path: Path, url: str) -> None:
    with urllib.request.urlopen(url, timeout=60) as response:
        expected = response.read().split()[0].decode()
    if digest(path, "md5") != expected:
        path.unlink()
        raise SystemExit(f"{path.name} is damaged and was removed. Run fetch again.")


def download_overture(area: Area, target: Path) -> None:
    from overturemaps.core import BBox, record_batch_reader

    reader = record_batch_reader(
        "building",
        bbox=BBox(*area.search_bbox),
        release=area.overture_release,
        connect_timeout=30,
        request_timeout=120,
    )
    if reader is None:
        raise SystemExit(f"Overture has no buildings for {area.search_bbox}")
    table = reader.read_all()
    part = target.with_suffix(".part")
    pq.write_table(table, part)
    part.replace(target)


def digest(path: Path, algorithm: str) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, algorithm).hexdigest()


def load_provenance(data: Path) -> dict:
    path = data / "sources.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def record(data: Path, path: Path, source: str) -> None:
    provenance = load_provenance(data)
    sha256 = digest(path, "sha256")
    if provenance.get(path.name, {}).get("sha256") != sha256:
        provenance[path.name] = {
            "source": source,
            "sha256": sha256,
            "downloaded": datetime.fromtimestamp(path.stat().st_mtime, UTC).date().isoformat(),
        }
        text = json.dumps(provenance, indent=2, ensure_ascii=False, sort_keys=True)
        (data / "sources.json").write_text(text + "\n", encoding="utf-8")
    print(f"{path.name}: {path.stat().st_size / 1e6:.1f} MB")
