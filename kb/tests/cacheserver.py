"""A real HTTP listener for the org server's app, so the cache's `server` backend
(which uses `requests`) talks to it over a socket, and helpers that build
knowledge bases configured for it."""
from __future__ import annotations

import socket
import threading
import time
from pathlib import Path

import uvicorn
from cachehelpers import make_kb

from acadus_kb.kb import KB


class Live:
    """`with Live(app) as live:` serves `app` on 127.0.0.1 until the block ends."""

    def __init__(self, app):
        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        self.port = sock.getsockname()[1]
        sock.close()
        self.server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=self.port, log_level="warning",
                                                    lifespan="off"))
        self.thread = threading.Thread(target=self.server.run, daemon=True)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def __enter__(self):
        self.thread.start()
        for _ in range(200):
            if self.server.started:
                return self
            time.sleep(0.05)
        raise RuntimeError("the test server did not start")

    def __exit__(self, *exc):
        self.server.should_exit = True
        self.thread.join(10)


def closed_port_url() -> str:
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return f"http://127.0.0.1:{port}"


def server_kb(tmp_path: Path, name: str, url: str, token_env: str = "TEST_CACHE_TOKEN", near_hit: str = "ask",
              publish: bool = True) -> KB:
    kb = make_kb(tmp_path, name, None)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + f'\n[cache]\nbackend = "server"\nurl = "{url}"\ntoken_env = "{token_env}"\n'
                   f'near_hit = "{near_hit}"\npublish = {str(publish).lower()}\n')
    return KB(kb.root)
