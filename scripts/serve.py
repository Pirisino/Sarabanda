"""Local web server for the console and the TV. Run: python scripts/serve.py

Besides the files it answers two requests of the console:
GET  /api/filters                                    themes for a simple match, and how songs fall in them
POST /api/new-match?mode=full|simple&themes=a,b      creates a match and returns it
"""

from __future__ import annotations

import argparse
import json
import socket
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from common import SONGS_PATH, Json, SarabandaError, in_theme, load_json, setup_console
from generate_match import (
    GUESS_COUNT,
    MIN_THEMED_SONGS,
    MODES,
    TIEBREAK_COUNT,
    create_next_match,
    guess_songs,
)
from validate_data import data_errors

ROOT = Path(__file__).resolve().parent.parent
HOST = "127.0.0.1"
LOCAL_NAMES = ("localhost", HOST)

# Two matches created at once would overwrite each other's history.
_creating = threading.Lock()


def filters() -> Json:
    """What the console needs to count the songs of a choice by itself. No titles: guests may look."""
    archive = load_json(SONGS_PATH)
    errors = data_errors(archive)
    if errors:
        raise SarabandaError(f"Archivio da correggere: {errors[0]}")
    themes = archive.get("themes", {})
    return {
        "themes": [{"id": i, "label": t["label"], "group": t["group"]} for i, t in themes.items()],
        "songs": [
            [i for i, t in themes.items() if in_theme(song, t)]
            for song in guess_songs([s for s in archive["songs"] if s.get("active", True)])
        ],
        "min_songs": MIN_THEMED_SONGS,
        "max_guess": GUESS_COUNT,
        "tiebreak": TIEBREAK_COUNT,
    }


class Handler(SimpleHTTPRequestHandler):
    """Makes the browser check for newer pages and scripts at every load.

    Without this header Chrome may mix a new page with old scripts from its cache.
    Songs are left cacheable: they are large and never change.
    """

    def end_headers(self) -> None:
        # A malformed request is answered before `path` exists.
        if not getattr(self, "path", "").endswith(".mp3"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self) -> None:
        if urlsplit(self.path).path != "/api/filters":
            super().do_GET()
            return
        try:
            self._send_json(200, filters())
        except (SarabandaError, OSError) as error:
            self._send_json(500, {"error": str(error)})

    def do_POST(self) -> None:
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        mode, themes = (query.get(name, [default])[0] for name, default in (("mode", "full"), ("themes", "")))
        if url.path != "/api/new-match" or mode not in MODES:
            self._send_json(404, {"error": "Comando sconosciuto"})
            return
        # Any web site open in the browser can send requests here: accept only our own pages.
        host = self.headers.get("Host", "")
        if host.split(":")[0] not in LOCAL_NAMES or self.headers.get("Origin") != f"http://{host}":
            self._send_json(403, {"error": "Richiesta non autorizzata"})
            return
        try:
            with _creating:
                match = create_next_match(mode, themes=themes)
        except (SarabandaError, OSError) as error:
            self._send_json(500, {"error": str(error)})
            return
        self._send_json(200, match)

    def _send_json(self, status: int, data: Json) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class Server(ThreadingHTTPServer):
    # On Windows, reusing the address lets two servers share one port without any error.
    allow_reuse_address = sys.platform != "win32"
    # The console asks for all its files at once: the default queue of 5 refuses some of them.
    request_queue_size = 128


def is_answering(port: int) -> bool:
    """True when some server is already there, even on an address that would not clash with ours."""
    try:
        with socket.create_connection(("localhost", port), timeout=0.5):
            return True
    except OSError:
        return False


def main() -> int:
    setup_console()
    parser = argparse.ArgumentParser(description="Avvia il server locale di Sarabanda.")
    parser.add_argument("--port", type=int, default=8000)
    port = parser.parse_args().port
    if is_answering(port):
        print(f"Porta {port} non disponibile: un server è già avviato. Chiudi la sua finestra e riprova.", file=sys.stderr)
        return 1
    try:
        server = Server((HOST, port), partial(Handler, directory=str(ROOT)))
    except OSError as error:
        print(f"Porta {port} non disponibile: {error}", file=sys.stderr)
        return 1
    print(f"Console DJ: http://localhost:{port}/web/dj.html")
    print("Lascia aperta questa finestra per tutta la serata. Ctrl+C per chiudere.", flush=True)
    with server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("Server chiuso.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
