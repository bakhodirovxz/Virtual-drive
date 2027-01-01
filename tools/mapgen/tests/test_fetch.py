import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from mapgen import fetch

BODY = bytes(range(256)) * 40


@pytest.fixture
def dropping_server():
    """Closes the first connection half way, then answers range requests."""
    ranges: list[str | None] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            wanted = self.headers.get("Range")
            ranges.append(wanted)
            start = int(wanted.removeprefix("bytes=").rstrip("-")) if wanted else 0
            self.send_response(206 if wanted else 200)
            self.send_header("Content-Length", str(len(BODY) - start))
            self.end_headers()
            self.wfile.write(BODY[start:] if wanted else BODY[:5000])

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}/file", ranges
    server.shutdown()


def test_download_resumes_after_a_dropped_connection(tmp_path, dropping_server, monkeypatch):
    monkeypatch.setattr(fetch.time, "sleep", lambda _: None)
    url, ranges = dropping_server
    target = tmp_path / "file"
    fetch.download(url, target)
    assert target.read_bytes() == BODY
    assert ranges == [None, "bytes=5000-"]
    assert list(tmp_path.iterdir()) == [target]
