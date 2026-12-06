#!/usr/bin/env python3
"""Optional local static server for BriefGate, bound strictly to 127.0.0.1:3046."""

from __future__ import annotations

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BIND_HOST = "127.0.0.1"
DEFAULT_PORT = 3046
REPO_ROOT = Path(__file__).resolve().parent.parent


class BriefGateHandler(SimpleHTTPRequestHandler):
    """Static handler ensuring ES module `.mjs` files are served with JavaScript MIME type."""

    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "application/javascript; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
    }

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Serve BriefGate locally on http://127.0.0.1:3046"
    )
    parser.add_argument(
        "--port",
        type=int,
        default=DEFAULT_PORT,
        help=f"Loopback port to bind on {BIND_HOST} (default: {DEFAULT_PORT})",
    )
    args = parser.parse_args()

    handler = partial(BriefGateHandler, directory=str(REPO_ROOT))
    server = ThreadingHTTPServer((BIND_HOST, args.port), handler)
    print(f"BriefGate static server listening at http://{BIND_HOST}:{args.port}/")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping BriefGate static server.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
