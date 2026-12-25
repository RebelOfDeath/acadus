"""HTTP with the backoff behaviour of sync.request_with_backoff, and an
offline switch every network-using stage respects."""
from __future__ import annotations

import os
import time
from urllib.parse import urlparse

import requests

# Optional API keys: the config key that names the environment variable, and the header that carries the key.
KEY_HEADERS = {
    "api.semanticscholar.org": ("sources.semantic_scholar.api_key_env", "x-api-key", "{}"),
    "api.openalex.org": ("sources.openalex.api_key_env", "Authorization", "Bearer {}"),
}


class Offline(Exception):
    pass


class Net:
    MAX_RETRIES = 5

    def __init__(self, config, offline: bool = False):
        self.offline = offline or bool(config.get("network.offline"))
        self.timeout = config.get("acquire.timeout_s", 60)
        email = config.get("sources.email") or ""
        ua = config.get("network.user_agent")
        self.email = email
        self.headers = {"User-Agent": f"{ua} mailto:{email}" if email else ua}
        self.session = requests.Session()
        self.failures: list[dict] = []
        self.max_wait = 60.0
        self.limited: set[str] = set()      # hosts that still refused after every retry
        self.key_headers: dict[str, dict] = {}
        for host, (key, header, form) in KEY_HEADERS.items():
            value = os.environ.get(config.get(key) or "", "").strip()
            if value:
                self.key_headers[host] = {header: form.format(value)}

    def request(self, url: str, params: dict | None = None, headers: dict | None = None,
                stream: bool = False, body=None) -> requests.Response | None:
        """GET, or POST when there is a JSON `body`. A 429 or 503 is retried after the wait the service names,
        or a growing one. It is returned at once when that wait is longer than `max_wait`, and when the host
        has already refused a request through all its retries."""
        if self.offline:
            raise Offline(url)
        host = urlparse(url).hostname or ""
        hdrs = {**self.headers, **self.key_headers.get(host, {}), **(headers or {})}
        resp = None
        for attempt in range(self.MAX_RETRIES):
            try:
                if body is not None:
                    resp = self.session.post(url, params=params, headers=hdrs, timeout=self.timeout, json=body)
                else:
                    resp = self.session.get(url, params=params, headers=hdrs, timeout=self.timeout, stream=stream,
                                            allow_redirects=True)
            except requests.RequestException as e:
                self.failures.append({"url": url, "error": str(e)})
                if attempt == self.MAX_RETRIES - 1:
                    return None
                time.sleep(min(2 ** attempt, 20))
                continue
            if resp.status_code in (429, 503):
                try:
                    wait = float(resp.headers.get("Retry-After") or resp.headers.get("Backoff") or 2 ** attempt)
                except ValueError:
                    wait = 2 ** attempt
                if attempt == self.MAX_RETRIES - 1:
                    self.limited.add(host)
                if host in self.limited or wait > self.max_wait:
                    return resp
                time.sleep(wait)
                continue
            self.limited.discard(host)
            backoff = resp.headers.get("Backoff")
            if backoff:
                try:
                    time.sleep(min(float(backoff), 60))
                except ValueError:
                    pass
            return resp
        return resp

    def get_json(self, url: str, params: dict | None = None, headers: dict | None = None):
        try:
            resp = self.request(url, params=params, headers=headers)
        except Offline:
            return None
        if resp is None or resp.status_code != 200:
            return None
        try:
            return resp.json()
        except ValueError:
            return None

    def get_text(self, url: str, params: dict | None = None, headers: dict | None = None) -> str | None:
        try:
            resp = self.request(url, params=params, headers=headers)
        except Offline:
            return None
        if resp is None or resp.status_code != 200:
            return None
        return resp.text

    def get_pdf(self, url: str, headers: dict | None = None, max_bytes: int = 80 * 1024 * 1024) -> bytes | None:
        try:
            resp = self.request(url, headers={"Accept": "application/pdf", **(headers or {})}, stream=True)
        except Offline:
            return None
        if resp is None or resp.status_code != 200:
            return None
        data = b""
        for chunk in resp.iter_content(1 << 16):
            data += chunk
            if len(data) > max_bytes:
                return None
        return data if data[:5] == b"%PDF-" else None
