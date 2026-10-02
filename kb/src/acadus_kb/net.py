"""HTTP with the backoff behaviour of sync.request_with_backoff, and an
offline switch every network-using stage respects."""
from __future__ import annotations

import time

import requests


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

    def request(self, url: str, params: dict | None = None, headers: dict | None = None,
                stream: bool = False) -> requests.Response | None:
        if self.offline:
            raise Offline(url)
        hdrs = {**self.headers, **(headers or {})}
        resp = None
        for attempt in range(self.MAX_RETRIES):
            try:
                resp = self.session.get(url, params=params, headers=hdrs, timeout=self.timeout, stream=stream,
                                        allow_redirects=True)
            except requests.RequestException as e:
                self.failures.append({"url": url, "error": str(e)})
                if attempt == self.MAX_RETRIES - 1:
                    return None
                time.sleep(min(2 ** attempt, 20))
                continue
            if resp.status_code in (429, 503):
                wait = resp.headers.get("Retry-After") or resp.headers.get("Backoff") or 2 ** attempt
                try:
                    time.sleep(min(float(wait), 60))
                except ValueError:
                    time.sleep(2 ** attempt)
                continue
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
