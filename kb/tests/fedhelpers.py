"""Scaffolding for the federation tests: upstream knowledge bases built with the
scripted model, a fake HTTP server that serves their snapshots the way the
org server's `/kb/<slug>/api/snapshot` does, and a local KB that subscribes."""
from __future__ import annotations

import io
import subprocess
import tarfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from cachehelpers import RESULTS, SPECS, TITLE, card_calls, make_kb, paper_pdf, run_sync  # noqa: F401
from helpers import FakeModel

from acadus_kb.kb import KB
from acadus_kb.providers.scripted import ScriptedProvider

TOKEN = "acadus_pat_SECRET-TOKEN-1234567890"
EXCLUDED = ("overlay/", ".env", ".acadus-kb/")


def git(root, *args) -> str:
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=True).stdout


def head(root) -> str:
    return git(root, "rev-parse", "HEAD").strip()


def snapshot_tar(root: Path) -> bytes:
    """What the server sends: `git archive HEAD` without overlay/, .env, or .acadus-kb/."""
    raw = subprocess.run(["git", "-C", str(root), "archive", "--format=tar", "HEAD"], capture_output=True, check=True).stdout
    out = io.BytesIO()
    with tarfile.open(fileobj=io.BytesIO(raw)) as src, tarfile.open(fileobj=out, mode="w") as dst:
        for m in src:
            if m.name.startswith(EXCLUDED) or m.name in EXCLUDED:
                continue
            dst.addfile(m, src.extractfile(m) if m.isreg() else None)
    return out.getvalue()


def tar_of(entries: list[tuple[str, bytes | dict]]) -> bytes:
    """A tarball from (name, content) pairs. A dict is a special member:
    {"type": "symlink"|"hardlink"|"fifo", "link": target}."""
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w") as t:
        for name, content in entries:
            info = tarfile.TarInfo(name)
            if isinstance(content, dict):
                info.type = {"symlink": tarfile.SYMTYPE, "hardlink": tarfile.LNKTYPE, "fifo": tarfile.FIFOTYPE}[content["type"]]
                info.linkname = content.get("link", "")
                t.addfile(info)
            else:
                info.size = len(content)
                t.addfile(info, io.BytesIO(content))
    return out.getvalue()


class Hub:
    """A fake org server: `/kb/<slug>/api/snapshot` with bearer-token auth, an
    ETag of the KB's HEAD, 304 on If-None-Match, 404 for a KB the token
    cannot read. Everything it sees is kept in `requests`."""

    def __init__(self):
        self.repos: dict[str, Path] = {}
        self.tokens: dict[str, set[str]] = {TOKEN: {"*"}}
        self.override: dict[str, tuple[int, dict, bytes]] = {}   # slug -> (status, headers, body)
        self.requests: list[dict] = []
        self.server = None

    def can_read(self, token: str | None, slug: str) -> bool:
        allowed = self.tokens.get(token or "")
        return allowed is not None and ("*" in allowed or slug in allowed)

    def start(self):
        hub = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                auth = self.headers.get("Authorization", "")
                token = auth[7:] if auth.startswith("Bearer ") else None
                hub.requests.append({"path": self.path, "if_none_match": self.headers.get("If-None-Match"),
                                     "auth": auth, "token": token})
                parts = self.path.strip("/").split("/")
                if len(parts) != 4 or parts[0] != "kb" or parts[2:] != ["api", "snapshot"] or parts[1] not in hub.repos:
                    return self.send(404, {}, b"{}")
                slug = parts[1]
                if token is None or token not in hub.tokens:
                    return self.send(401, {"WWW-Authenticate": "Bearer"}, b"{}")
                if not hub.can_read(token, slug):
                    return self.send(404, {}, b"{}")
                if slug in hub.override:
                    status, headers, body = hub.override[slug]
                    return self.send(status, headers, body)
                etag = f'"{head(hub.repos[slug])}"'
                if self.headers.get("If-None-Match") == etag:
                    return self.send(304, {"ETag": etag}, b"")
                self.send(200, {"ETag": etag, "Content-Type": "application/x-tar"}, snapshot_tar(hub.repos[slug]))

            def send(self, status, headers, body):
                self.send_response(status)
                for k, v in headers.items():
                    self.send_header(k, v)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()   # a short poll keeps stop() quick
        return self

    def stop(self):
        if self.server:
            self.server.shutdown()
            self.server.server_close()

    def url(self, slug: str) -> str:
        return f"http://127.0.0.1:{self.server.server_address[1]}/kb/{slug}"


def subscribe(kb: KB, *entries: dict, extra: str = "") -> KB:
    """Writes `[[upstreams]]` into a KB's config and reloads it. Each entry is a dict of keys."""
    text = (kb.root / "acadus-kb.toml").read_text()
    for e in entries:
        text += "\n[[upstreams]]\n" + "".join(f'{k} = "{v}"\n' if isinstance(v, str) else f"{k} = {v}\n" for k, v in e.items())
    (kb.root / "acadus-kb.toml").write_text(text + extra)
    return KB(kb.root)


def provider(specs=SPECS) -> ScriptedProvider:
    return ScriptedProvider(FakeModel(specs))


def commit_all(kb: KB, message: str = "change") -> None:
    git(kb.root, "add", "-A")
    git(kb.root, "commit", "-qm", message)
