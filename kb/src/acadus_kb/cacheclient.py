"""The server backend of the paper cache: `[cache] backend = "server"`.

It speaks the org server's `/api/cache/...` over HTTP with a personal access
token (any token that can sign in, including one limited to a single KB, may
look records up; publishing needs the token's user). The four calls of
`CacheBackend` map to four routes:

    lookup_exact   GET  /api/cache/records/<card_version>/<text_hash>
    candidates     GET  /api/cache/candidates?...
    publish        POST /api/cache/records
    stats          GET  /api/cache/stats

A lookup sends the text hash, the work ids, a title, author names, and the
MinHash signature: the same things a folder backend compares locally, and
never the text. The server keeps a count of lookups per day and nothing about
who asked.

A server that cannot be reached, answers with a server error, or refuses the
token raises `CacheUnavailable` once. The backend then raises the same
exception for every later call without touching the network, so a run with a
hundred papers waits for one timeout, not a hundred, and the session reports
one warning."""
from __future__ import annotations

import os
import re
from urllib.parse import urlsplit

from . import fingerprint as fp
from .papercache import CacheBackend, CacheError, CacheUnavailable, valid_entry, valid_record

LOOPBACK = ("127.0.0.1", "localhost", "::1")
CONNECT_TIMEOUT_S = 5
READ_TIMEOUT_S = 30
DEFAULT_TOKEN_ENV = "ACADUS_TOKEN"
TOKEN_ENV_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
MAX_AUTHORS = 10
MAX_TITLE = 400


def server_root(url: str) -> str:
    """The server's base URL from `cache.url`. A hosted KB's address
    (`https://host/kb/hall`) is accepted and cut back to the host, since the
    cache is the server's, not one KB's."""
    parts = urlsplit(url or "")
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise CacheError(f"cache.url must be an http or https URL, not {url!r}")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise CacheError("cache.url must not carry credentials, a query, or a fragment; name the token's "
                         "environment variable in cache.token_env instead")
    if parts.scheme == "http" and parts.hostname not in LOOPBACK:
        raise CacheError("a token must not travel over plain http; use an https cache.url "
                         "(http is accepted only for a loopback address)")
    path = re.sub(r"/kb/[^/]+/?$", "", parts.path).rstrip("/")
    return f"{parts.scheme}://{parts.netloc}{path}"


def token_from(kb) -> tuple[str, str]:
    """(the token, the name of the variable it came from)."""
    name = kb.config.get("cache.token_env") or DEFAULT_TOKEN_ENV
    if not TOKEN_ENV_RE.fullmatch(str(name)):
        raise CacheError("cache.token_env must be the name of an environment variable, not the token itself")
    value = (os.environ.get(name) or "").strip()
    if not value:
        raise CacheError(f"the environment variable {name} is not set; export a personal access token there "
                         "(it is never read from the config file)")
    return value, name


class ServerBackend(CacheBackend):
    name = "server"

    def __init__(self, url: str, token: str, token_env: str = DEFAULT_TOKEN_ENV, user_agent: str = "acadus-kb",
                 session=None):
        import requests
        super().__init__()
        self.url = server_root(url)
        self.host = urlsplit(self.url).netloc
        self._token = token
        self.token_env = token_env
        self.user_agent = user_agent
        self.session = session or requests.Session()
        self._down: CacheUnavailable | None = None

    @classmethod
    def from_config(cls, kb) -> "ServerBackend":
        url = kb.config.get("cache.url")
        if not url:
            raise CacheError('cache.backend = "server" needs cache.url')
        if kb.config.get("network.offline"):
            raise CacheUnavailable("network.offline is set, so the cache server is not contacted")
        token, env = token_from(kb)
        return cls(str(url), token, env, kb.config.get("network.user_agent") or "acadus-kb")

    # HTTP --------------------------------------------------------------------------

    def request(self, method: str, path: str, params: dict | None = None, body: bytes | None = None,
                ok: tuple = (200,)):
        """(status, parsed JSON) for an answer in `ok`; 404 is returned as
        (404, None). Anything that means the server is out of reach raises
        CacheUnavailable, and so does every call after it."""
        import requests
        if self._down is not None:
            raise self._down
        headers = {"Authorization": f"Bearer {self._token}", "User-Agent": self.user_agent, "Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        try:
            resp = self.session.request(method, self.url + path, params=params, data=body, headers=headers,
                                        timeout=(CONNECT_TIMEOUT_S, READ_TIMEOUT_S), allow_redirects=False)
        except requests.RequestException as e:
            self._down = CacheUnavailable(f"cannot reach {self.host} ({type(e).__name__})")
            raise self._down from None
        code = resp.status_code
        if code in (401, 403):
            self._down = CacheUnavailable(f"{self.host} refused the token ({code}); check ${self.token_env}")
            raise self._down
        if code in (301, 302, 303, 307, 308):
            self._down = CacheUnavailable(f"{self.host} redirected the request; set cache.url to the server's final address")
            raise self._down
        if code >= 500 or code == 429:
            self._down = CacheUnavailable(f"{self.host} answered {code}")
            raise self._down
        try:
            data = resp.json()
        except ValueError:
            data = None
        if code == 404:
            return 404, None
        if code in (400, 413):
            message = data.get("error") if isinstance(data, dict) else None
            raise CacheError(f"the server rejected the request: {message or code}")
        if code not in ok or not isinstance(data, dict):
            self._down = CacheUnavailable(f"{self.host} gave an unexpected answer ({code})")
            raise self._down
        return code, data

    # CacheBackend ------------------------------------------------------------------

    def lookup_exact(self, text_hash: str, card_version: str) -> dict | None:
        from urllib.parse import quote
        code, data = self.request("GET", f"/api/cache/records/{quote(card_version, safe='')}/{quote(text_hash, safe='')}")
        if data is None:
            return None
        if not valid_record(data, text_hash, card_version):
            self.warn("skipped a record from the cache server: unexpected content")
            return None
        return data

    def candidates(self, card_version, work_ids, fingerprint, title=None, authors=None, year=None, jaccard_min=0.8,
                   limit=20) -> list[dict]:
        params: dict = {"card_version": card_version, "jaccard_min": jaccard_min, "limit": limit}
        for k, v in (work_ids or {}).items():
            params[k] = v
        if title:
            params["title"] = title[:MAX_TITLE]
        if authors:
            params["author"] = [a[:100] for a in authors[:MAX_AUTHORS]]
        if year:
            params["year"] = year
        if fp.decode(fingerprint) is not None:
            params["fp"] = fingerprint["signature"]
            params["fp_kind"] = fingerprint["kind"]
        code, data = self.request("GET", "/api/cache/candidates", params=params)
        entries = data.get("entries") if data else None
        if not isinstance(entries, list):
            return []
        good = [e for e in entries if valid_entry(e)]
        if len(good) != len(entries):
            self.warn("skipped entries from the cache server: unexpected content")
        return good

    def publish(self, record: dict) -> bool:
        import json
        body = json.dumps(record, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        code, data = self.request("POST", "/api/cache/records", body=body, ok=(200, 201))
        return bool(data.get("stored"))

    def stats(self) -> dict:
        code, data = self.request("GET", "/api/cache/stats")
        return {"backend": self.name, "url": self.url, **(data or {})}

    # Beyond the cache --------------------------------------------------------------

    def get_json(self, path: str, params: dict | None = None) -> dict:
        """Another read-only route of the same server (the ledger), with the
        same token and the same failure handling."""
        code, data = self.request("GET", path, params=params)
        if data is None:
            raise CacheError(f"{self.host} has no {path}; it may be an older server")
        return data
