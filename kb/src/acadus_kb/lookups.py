"""Metadata lookups for many papers at once, before an import.

`intake.enrich` looks one paper up in Crossref, arXiv, OpenAlex, and Semantic
Scholar. `Lookups.prefetch` finds out which requests a list of candidates will
make and gets the answers together: one request per batch where the service has
a batch form, parallel single requests where it does not, and all services at
the same time. `enrich` then runs unchanged and finds every answer in memory.

Answers are kept in `.acadus-kb/cache/lookups/`, so `add` after `add --plan`
does not ask again. A failure is never kept. A service that still refuses after
its retries is skipped for the rest of the import, which costs at most the
fields only that service has."""
from __future__ import annotations

import dataclasses
import json
import threading
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

from . import metadata
from .citecheck import BREAKER_FAILURES, CheckHTTP
from .ids import normalize_arxiv
from .net import Net

CROSSREF_HOST = "api.crossref.org"
ARXIV_HOST = "export.arxiv.org"
OPENALEX_HOST = "api.openalex.org"
S2_HOST = "api.semanticscholar.org"
PACE = {"*": 0.0, CROSSREF_HOST: 0.15, ARXIV_HOST: 3.0, OPENALEX_HOST: 0.11, S2_HOST: 1.0}
BATCH_SIZE = {CROSSREF_HOST: 40, ARXIV_HOST: 50, S2_HOST: 100}
# OpenAlex has a batch form too, but it draws on a small daily budget that everyone on a network shares
# when there is no key. Its single lookups are free, so those run in parallel instead.
OPENALEX_WORKERS = 4
HOST_WORKERS = 8
RETRIES = 3
MAX_WAIT_S = 10.0       # a service that asks for a longer wait is skipped instead
TIMEOUT_S = 20.0
MAX_ROUNDS = 6          # a paper needs at most a page, Crossref, arXiv, OpenAlex, and Semantic Scholar


class Missing(Exception):
    """A dry run of `enrich` reached a request whose answer is not known yet."""

    def __init__(self, url: str, params: dict | None):
        super().__init__(url)
        self.url, self.params = url, params


class _NotPrefetched(Exception):
    """A dry run reached a PDF download, which stays with `enrich`."""


class _Probe:
    """Answers from what `Lookups` already has and raises `Missing` for the rest."""
    offline = False

    def __init__(self, lookups: Lookups):
        self.lookups = lookups
        self.email = lookups.email

    def get_text(self, url, params=None, headers=None):
        known, answer = self.lookups.known(url, params)
        if not known:
            raise Missing(url, params)
        return answer[1] if answer and answer[0] == 200 else None

    def get_json(self, url, params=None, headers=None):
        text = self.get_text(url, params)
        try:
            return json.loads(text) if text is not None else None
        except ValueError:
            return None

    def get_pdf(self, url, headers=None, max_bytes=0):
        raise _NotPrefetched(url)


class Lookups(CheckHTTP):
    cache_ttl_missing_s = 86400      # a DOI can be registered days after the paper appears

    def __init__(self, kb, net: Net):
        own = Net(kb.config)
        own.MAX_RETRIES, own.max_wait, own.timeout = RETRIES, MAX_WAIT_S, TIMEOUT_S
        super().__init__(own, cache_dir=kb.state / "cache" / "lookups", pace=PACE)
        self.downloads = net
        self._memo: dict[str, tuple[int, str | None] | None] = {}
        self._pace_lock = threading.Lock()

    def get_pdf(self, url, headers=None, **kw):
        return self.downloads.get_pdf(url, headers=headers, **kw)

    # answers
    def known(self, url: str, params: dict | None) -> tuple[bool, tuple[int, str | None] | None]:
        key = self._key(url, params)
        if key not in self._memo:
            hit = self._read(key)
            if hit is None:
                return False, None
            self._memo[key] = hit
        return True, self._memo[key]

    def _seed(self, item: Missing, status: int, body: str | None) -> None:
        key = self._key(item.url, item.params)
        self._memo[key] = (status, body)
        self._write(key, item.url, status, body)

    def _write(self, key, url, status, body) -> None:
        if urlparse(url).hostname in PACE:      # a publisher's page is kept for this import only
            super()._write(key, url, status, body)

    def _fetch(self, url, params):
        known, answer = self.known(url, params)
        if known:
            return answer
        answer = super()._fetch(url, params)
        self._memo[self._key(url, params)] = answer
        return answer

    def _failed(self, host: str, status: int | None) -> None:
        super()._failed(host, status)
        if status in (429, 503):
            self._failures[host] = BREAKER_FAILURES

    def _wait(self, host: str) -> None:
        """Hands out one time slot per request, so parallel callers keep the pace together."""
        gap = self.pace.get(host, self.pace["*"])
        if not gap:
            return
        with self._pace_lock:
            now = time.monotonic()
            slot = max(now, self._last.get(host, now - gap) + gap)
            self._last[host] = slot
        if slot > now:
            self.sleep(slot - now)

    # many at once
    def prefetch(self, candidates) -> None:
        from .intake import enrich
        probe = _Probe(self)
        todo = [c for c in candidates if not c.enriched]
        for _ in range(MAX_ROUNDS):
            missing: dict[str, Missing] = {}
            waiting = []
            for cand in todo:
                try:
                    enrich(dataclasses.replace(cand, warnings=list(cand.warnings)), probe)
                except Missing as m:
                    missing[self._key(m.url, m.params)] = m
                    waiting.append(cand)
                except Exception:
                    pass        # `enrich` meets the same problem for real, and its caller handles it
            if not missing:
                return
            by_host: dict[str, list[Missing]] = {}
            for m in missing.values():
                by_host.setdefault(urlparse(m.url).hostname or "", []).append(m)
            with ThreadPoolExecutor(max_workers=min(HOST_WORKERS, len(by_host))) as pool:
                list(pool.map(lambda kv: self._fill(*kv), by_host.items()))
            todo = waiting

    def _fill(self, host: str, items: list[Missing]) -> None:
        batch = {CROSSREF_HOST: self._crossref, ARXIV_HOST: self._arxiv, S2_HOST: self._s2}.get(host)
        if batch and len(items) > 1:
            size = BATCH_SIZE[host]
            for i in range(0, len(items), size):
                try:
                    batch(items[i:i + size])
                except Exception:
                    pass        # a batch only saves time: the single requests below still run
        rest = [m for m in items if not self.known(m.url, m.params)[0]]
        workers = OPENALEX_WORKERS if host == OPENALEX_HOST else 1
        if workers > 1 and len(rest) > 1:
            with ThreadPoolExecutor(max_workers=workers) as pool:
                list(pool.map(lambda m: self.get_text(m.url, m.params), rest))
        else:
            for m in rest:
                self.get_text(m.url, m.params)

    def _ask(self, host: str, url: str, params: dict, body=None) -> str | None:
        """One batch request. None when the service did not answer it."""
        if self._failures.get(host, 0) >= BREAKER_FAILURES:
            return None
        self._wait(host)
        self.requests += 1
        resp = self.net.request(url, params=params, **({"body": body} if body is not None else {}))
        status = resp.status_code if resp is not None else None
        if status != 200:
            self.errors.append({"url": url, "error": f"HTTP {status}" if status else "no answer"})
            if status in (429, 503):
                self._failed(host, status)
            return None
        return resp.text

    def _crossref(self, items: list[Missing]) -> None:
        by_doi = {m.url.split("/works/", 1)[1].lower(): m for m in items}
        dois = [d for d in by_doi if "," not in d]      # a comma separates filters
        if not dois:
            return
        params = {"filter": ",".join(f"doi:{d}" for d in dois), "rows": len(dois)}
        if self.email:
            params["mailto"] = self.email
        text = self._ask(CROSSREF_HOST, f"https://{CROSSREF_HOST}/works", params)
        for work in (json.loads(text)["message"]["items"] if text else []):
            item = by_doi.get((work.get("DOI") or "").lower())
            if item:
                self._seed(item, 200, json.dumps({"message": work}))

    def _arxiv(self, items: list[Missing]) -> None:
        by_id = {m.params["id_list"]: m for m in items}
        text = self._ask(ARXIV_HOST, items[0].url, {"id_list": ",".join(by_id), "max_results": len(by_id)})
        if not text:
            return
        for entry in ET.fromstring(text).findall(f"{metadata.ATOM}entry"):
            item = by_id.get(normalize_arxiv(entry.findtext(f"{metadata.ATOM}id")))
            if item:
                feed = ET.Element(f"{metadata.ATOM}feed")
                feed.append(entry)
                self._seed(item, 200, ET.tostring(feed, encoding="unicode"))

    def _s2(self, items: list[Missing]) -> None:
        by_fields: dict[str, list[Missing]] = {}
        for m in items:
            if m.url.startswith(f"{metadata.S2}/paper/"):
                by_fields.setdefault((m.params or {}).get("fields", ""), []).append(m)
        for fields, group in by_fields.items():
            ids = [m.url.removeprefix(f"{metadata.S2}/paper/") for m in group]
            text = self._ask(S2_HOST, f"{metadata.S2}/paper/batch", {"fields": fields}, body={"ids": ids})
            answers = json.loads(text) if text else None
            if not isinstance(answers, list) or len(answers) != len(group):
                continue
            for m, paper in zip(group, answers):
                self._seed(m, 200, json.dumps(paper)) if paper else self._seed(m, 404, None)


def prefetched(kb, net, candidates):
    """The net to give `enrich` for these candidates: a `Lookups` that already has their answers, or
    `net` itself when it is offline, absent, or not a real `Net`."""
    if not isinstance(net, Net) or net.offline or all(c.enriched for c in candidates):
        return net
    lookups = Lookups(kb, net)
    lookups.prefetch(candidates)
    return lookups
