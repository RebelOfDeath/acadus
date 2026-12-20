"""The paper cache: a card made once is never paid for twice.

What a cache record holds, keyed by `(text_hash, card_version)`:

- the card (the model's output after the evidence check, before vocabulary
  resolution), the model and effort that made it, who made it, and what it cost;
- the paper's metadata: external ids, title, authors, year, venue, abstract
  (the abstract a metadata service gave, not text extracted from the paper);
- a MinHash fingerprint of the text. The text itself is never stored.

`card_version` is the model-free card stage version, so a model change keeps
every record usable and a prompt, schema, or code change makes old records
unreachable: they are neither exact hits nor near hits, because a card made
by an older prompt would be stale in the knowledge base the moment it landed.

A backend stores and finds records. `FolderBackend` keeps them as JSON files
in a directory that several knowledge bases on one machine can share. A
server backend (a later milestone) implements the same four calls. Everything
that decides what to do with a hit (relation, quote survival, policy) runs in
the knowledge base that asks, on its own text and with its own settings.

A near hit is a record for a different text of what looks like the same work:
an arXiv v2 of a v1 that was carded, a journal version of a preprint, a
report that kept its title. It is described by a plain dict (see `near_hits`)
that the CLI, the plan, and the web UI all render."""
from __future__ import annotations

import difflib
import getpass
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path

from . import evidence as ev
from . import fingerprint as fp
from .dedupe import Library
from .ids import normalize_arxiv, normalize_doi
from .util import normalize_label, now_utc

FORMAT = 1
POLICIES = ("ask", "verify", "off")
TEXT_CHANGE_MODES = ("verify", "ask", "recard")
WORK_KEYS = ("doi", "arxiv", "openalex", "s2")
RELATIONS = ("arxiv-version", "preprint-published", "same-work-different-text", "similar-text")
SURVIVAL_LIMIT = 5      # near hits per paper whose quote survival is computed
CANDIDATE_LIMIT = 20
QUOTE_FIELDS = ("claims", "concept_candidates", "challenge_candidates", "related_work_mentions")


class CacheError(Exception):
    """A backend could not do what was asked (a directory that cannot be
    written, a server that does not answer). The pipeline turns it into a
    warning and carries on without the cache."""


class CacheUnavailable(CacheError):
    """The whole backend is out of reach for this run (a server that does not
    answer, or that refuses the token). The session warns once, stops asking,
    and cards as it would without a cache; trying every paper again would
    wait out a timeout each time."""


# Identity --------------------------------------------------------------------------

def work_ids(source_ids: dict | None) -> dict[str, str]:
    """The ids that identify a work across copies of it, normalized: DOI,
    arXiv id without its version, OpenAlex id, Semantic Scholar id. Zotero
    keys, file hashes, and URLs belong to one library and are left out."""
    ids = source_ids or {}
    out = {}
    doi = normalize_doi(ids.get("doi"))
    if doi:
        out["doi"] = doi
    arxiv = normalize_arxiv(ids.get("arxiv"))
    if arxiv:
        out["arxiv"] = arxiv
    if ids.get("openalex"):
        out["openalex"] = re.sub(r"^https?://openalex\.org/", "", str(ids["openalex"]).strip()).upper()
    if ids.get("s2"):
        out["s2"] = str(ids["s2"]).strip().lower()
    return out


def is_published(ids: dict) -> bool:
    """A DOI that is not arXiv's own marks a published version."""
    doi = ids.get("doi")
    return bool(doi) and not doi.startswith("10.48550/arxiv.")


def is_preprint(ids: dict) -> bool:
    return bool(ids.get("arxiv")) and not is_published(ids)


_STAMP = re.compile(r"arxiv\s*:\s*(\d{4}\.\d{4,5})(v\d+)", re.IGNORECASE)


def arxiv_version(text: str | None) -> str | None:
    """The `v2` of the stamp arXiv prints on a PDF's first page
    (`arXiv:2401.00001v2 [cs.SE]`), or None when the text has none. The
    stored ids never carry a version, so the text is where it can be read."""
    m = _STAMP.search((text or "")[:6000])
    return m.group(2).lower() if m else None


# Records ---------------------------------------------------------------------------

def key_digest(text_hash: str, card_version: str) -> str:
    return hashlib.sha256(f"{card_version}\x1f{text_hash}".encode()).hexdigest()


def producer_name(user=None) -> str:
    """Who made a card: the acting user's email, else ACADUS_USER, else the
    operating system account."""
    from .personal import user_email
    who = user_email(user) or os.environ.get("ACADUS_USER", "").strip() or None
    if who:
        return who
    try:
        return getpass.getuser()
    except Exception:
        return "unknown"


def paper_meta(fm: dict, text: str | None) -> dict:
    return {"source_ids": work_ids(fm.get("source_ids")), "title": fm.get("title"),
            "authors": list(fm.get("authors") or []), "year": fm.get("year"), "venue": fm.get("venue"),
            "abstract": fm.get("abstract"), "arxiv_version": arxiv_version(text),
            "text_source": (fm.get("extraction") or {}).get("text_source")}


def build_record(fm: dict, text: str, text_hash: str, card_version: str, card: dict, model: str | None,
                 effort: str | None, producer: str, cost_usd: float | None) -> dict:
    return {"format": FORMAT, "key": key_digest(text_hash, card_version), "text_hash": text_hash,
            "card_version": card_version, "model": model, "effort": effort, "producer": producer,
            "cost_usd": round(cost_usd, 6) if cost_usd is not None else None, "created_at": now_utc(),
            "meta": paper_meta(fm, text), "fingerprint": fp.fingerprint(text), "card": card}


def entry_of(record: dict) -> dict:
    """The record without its card: what candidate searches return."""
    return {k: v for k, v in record.items() if k != "card"}


def valid_record(data, text_hash: str | None = None, card_version: str | None = None) -> bool:
    return (isinstance(data, dict) and isinstance(data.get("card"), dict) and isinstance(data.get("key"), str)
            and isinstance(data.get("meta"), dict) and isinstance(data.get("text_hash"), str)
            and (text_hash is None or data["text_hash"] == text_hash)
            and (card_version is None or data.get("card_version") == card_version))


def valid_entry(data) -> bool:
    return (isinstance(data, dict) and isinstance(data.get("key"), str) and isinstance(data.get("meta"), dict)
            and isinstance(data.get("text_hash"), str) and isinstance(data.get("card_version"), str))


# Quotes ----------------------------------------------------------------------------

def card_quotes(card: dict) -> list[str]:
    """The evidence quote of every item in a raw card. An item without one
    counts as a quote that cannot be found."""
    return [(item.get("evidence") or "") for key in QUOTE_FIELDS for item in card.get(key) or []]


def survival(quotes: list[str], text: str, threshold: float) -> dict:
    """How many quotes the existing evidence checker finds in `text`.
    {found, total, ratio, flags}; ratio is None for a card with no quotes,
    which proves nothing."""
    cache: dict[str, bool] = {}
    flags = []
    for q in quotes:
        if q not in cache:
            cache[q] = ev.check(q, text, threshold)[0]
        flags.append(cache[q])
    found = sum(flags)
    return {"found": found, "total": len(flags), "ratio": round(found / len(flags), 4) if flags else None,
            "flags": flags}


def page_like(location: str | None) -> bool:
    return bool(re.match(r"^\s*(pp?\.?|pages?)\s*\d", location or "", re.IGNORECASE))


# Backends --------------------------------------------------------------------------

class CacheBackend:
    """What a backend implements. `candidates` is a coarse filter (a shared
    work id, a title that resembles, a fingerprint at or above `jaccard_min`)
    that returns entries, never cards; the asker scores them and fetches a
    card with `lookup_exact`."""

    name = "base"

    def __init__(self):
        self.warnings: list[str] = []

    def warn(self, message: str) -> None:
        if message not in self.warnings:
            self.warnings.append(message)

    def lookup_exact(self, text_hash: str, card_version: str) -> dict | None:
        raise NotImplementedError

    def candidates(self, card_version: str, work_ids: dict, fingerprint: dict | None, title: str | None = None,
                   authors: list[str] | None = None, year=None, jaccard_min: float = 0.8,
                   limit: int = CANDIDATE_LIMIT) -> list[dict]:
        raise NotImplementedError

    def publish(self, record: dict) -> bool:
        """Stores a record unless one with its key exists. True when this
        call wrote it, False when it was already there. Raises CacheError."""
        raise NotImplementedError

    def stats(self) -> dict:
        raise NotImplementedError

    def report(self, kind: str, entry: dict) -> None:
        """Tells a backend that keeps a ledger what this run paid for or
        reused (`kind` is paid, reused, or retained). Most backends keep none."""


class FolderBackend(CacheBackend):
    """A directory of JSON files, sharded by the first two hex digits of the
    key: `records/ab/<key>.json` (with the card) and `index/ab/<key>.json`
    (the same without the card, for candidate searches). A file is written to
    a temporary name and hard-linked into place, so a reader never sees half
    a file and two knowledge bases publishing one key at once leave the first
    record untouched; the second call is a no-op."""

    name = "folder"

    def __init__(self, root: Path | str):
        super().__init__()
        self.root = Path(root).expanduser()
        self._index: dict[str, dict | None] = {}

    def _record_path(self, key: str) -> Path:
        return self.root / "records" / key[:2] / f"{key}.json"

    def _entry_path(self, key: str) -> Path:
        return self.root / "index" / key[:2] / f"{key}.json"

    def _read(self, path: Path):
        """The parsed JSON of a file, None when it is missing, and None with
        one warning when it cannot be read or is not JSON."""
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None
        except (OSError, ValueError) as e:
            self.warn(f"skipped a damaged paper cache file ({path.parent.name}/{path.name}): {type(e).__name__}")
            return None

    def lookup_exact(self, text_hash: str, card_version: str) -> dict | None:
        key = key_digest(text_hash, card_version)
        data = self._read(self._record_path(key))
        if data is None:
            return None
        if not valid_record(data, text_hash, card_version):
            self.warn(f"skipped a damaged paper cache file (records/{key[:2]}/{key}.json): unexpected content")
            return None
        return data

    def _entries(self, card_version: str) -> list[dict]:
        found = []
        base = self.root / "index"
        try:
            shards = sorted(p for p in base.iterdir() if p.is_dir())
        except OSError:
            return []
        for shard in shards:
            try:
                names = sorted(n for n in os.listdir(shard) if n.endswith(".json") and not n.startswith("."))
            except OSError:
                continue
            for name in names:
                token = f"{shard.name}/{name}"
                if token not in self._index:
                    data = self._read(shard / name)
                    if data is not None and not valid_entry(data):
                        self.warn(f"skipped a damaged paper cache file (index/{token}): unexpected content")
                        data = None
                    self._index[token] = data
                entry = self._index[token]
                if entry is not None and entry["card_version"] == card_version:
                    found.append(entry)
        return found

    def candidates(self, card_version, work_ids, fingerprint, title=None, authors=None, year=None, jaccard_min=0.8,
                   limit=CANDIDATE_LIMIT) -> list[dict]:
        return select_candidates(self._entries(card_version), work_ids, fingerprint, title, authors, year, jaccard_min,
                                 limit)

    def publish(self, record: dict) -> bool:
        key = record["key"]
        try:
            wrote = self._create(self._record_path(key), record, valid=lambda d: valid_record(d))
            # The index entry is written even when the record existed, so a
            # writer that died between the two files is repaired by the next one.
            self._create(self._entry_path(key), entry_of(record), valid=valid_entry)
        except OSError as e:
            raise CacheError(f"cannot write to {self.root}: {e.strerror or e}") from e
        return wrote

    def _create(self, path: Path, data: dict, valid) -> bool:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-", suffix=".json")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
                f.flush()
                os.fsync(f.fileno())
            try:
                os.link(tmp, path)
                return True
            except FileExistsError:
                if valid(self._read(path)):
                    return False
                os.replace(tmp, path)  # a damaged file must not block its key for good
                return True
            except OSError:
                # A file system without hard links: create-if-absent, then rename.
                if path.exists():
                    return False
                os.replace(tmp, path)
                return True
        finally:
            try:
                os.unlink(tmp)
            except FileNotFoundError:
                pass

    def stats(self) -> dict:
        records, size = 0, 0
        base = self.root / "records"
        if base.is_dir():
            for p in base.rglob("*.json"):
                if not p.name.startswith("."):
                    records += 1
                    try:
                        size += p.stat().st_size
                    except OSError:
                        pass
        return {"backend": self.name, "path": str(self.root), "records": records, "bytes": size,
                "writable": os.access(self.root if self.root.exists() else self.root.parent, os.W_OK)}


def select_candidates(entries: list[dict], work_ids: dict, fingerprint: dict | None, title: str | None = None,
                      authors: list[str] | None = None, year=None, jaccard_min: float = 0.8,
                      limit: int = CANDIDATE_LIMIT) -> list[dict]:
    """The entries that may be the same work as the asker's paper: a shared
    work id, a title the duplicate scorer rates likely or possible, or a
    fingerprint at or above `jaccard_min`; those with a shared id first, then
    the most similar text. Every backend ends its search here, so a folder, a
    server, and a test double rank candidates alike."""
    if not entries:
        return []
    lib = Library()
    for e in entries:
        m = e["meta"]
        lib.add({"paper_id": e["key"], "source_ids": {}, "title": m.get("title"), "authors": m.get("authors") or [],
                 "year": m.get("year"), "extraction": {}})
    by_title = {m.paper_id: m for m in lib.matches(title=title, authors=authors or [], year=year)}
    scored = []
    for e in entries:
        shared = shared_ids(work_ids, e["meta"].get("source_ids") or {})
        j = fp.jaccard(fingerprint, e.get("fingerprint"))
        if shared or e["key"] in by_title or (j is not None and j >= jaccard_min):
            scored.append((-(len(shared) > 0), -(j or 0.0), e["key"], e))
    return [e for *_, e in sorted(scored, key=lambda s: s[:3])[:limit]]


class CompositeBackend(CacheBackend):
    """Several backends read as one: lookups try each in order, candidates are
    the union, and a record is published to the backends that accept it. A
    read-only backend (the mirror of an upstream) answers publish with False."""

    name = "composite"

    def __init__(self, backends: list[CacheBackend]):
        super().__init__()
        self.backends = backends
        self.name = "+".join(b.name for b in backends)

    def lookup_exact(self, text_hash, card_version):
        for b in self.backends:
            rec = b.lookup_exact(text_hash, card_version)
            if rec is not None:
                return rec
        return None

    def candidates(self, card_version, work_ids, fingerprint, title=None, authors=None, year=None, jaccard_min=0.8,
                   limit=CANDIDATE_LIMIT):
        out, seen = [], set()
        for b in self.backends:
            for e in b.candidates(card_version, work_ids, fingerprint, title, authors, year, jaccard_min, limit):
                if e["key"] not in seen:
                    seen.add(e["key"])
                    out.append(e)
        return out[:limit]

    def publish(self, record):
        wrote = False
        for b in self.backends:
            wrote = b.publish(record) or wrote
        return wrote

    def stats(self):
        return {"backend": self.name, "parts": [b.stats() for b in self.backends]}

    def report(self, kind, entry):
        for b in self.backends:
            b.report(kind, entry)

    def _gather(self):
        for b in self.backends:
            for w in b.warnings:
                self.warn(w)
            b.warnings.clear()


def shared_ids(a: dict, b: dict) -> list[str]:
    return sorted(k for k in WORK_KEYS if a.get(k) and a.get(k) == b.get(k))


def _server_backend(kb):
    from .cacheclient import ServerBackend
    return ServerBackend.from_config(kb)


def _hosted_backend(kb):
    """A hosted KB's own server's cache, in process. The server sets
    `kb.hosted_cache`; a KB opened anywhere else has none."""
    backend = getattr(kb, "hosted_cache", None)
    if backend is None:
        raise CacheError('cache.backend = "hosted" is for knowledge bases the org server hosts')
    return backend


BACKENDS = {"folder": lambda kb: FolderBackend(_folder_path(kb)), "server": _server_backend, "hosted": _hosted_backend}


def _folder_path(kb) -> Path:
    raw = kb.config.get("cache.path")
    if not raw:
        raise CacheError('cache.backend = "folder" needs cache.path')
    p = Path(str(raw)).expanduser()
    return p if p.is_absolute() else kb.root / p


def make_backend(kb) -> CacheBackend | None:
    """The configured backend, or None when `cache.backend` is unset or
    `none`. A backend this version does not know raises CacheError."""
    name = kb.config.get("cache.backend") or "none"
    if name == "none":
        return None
    if name not in BACKENDS:
        raise CacheError(f"unknown cache.backend {name!r} (this version has: {', '.join(sorted(BACKENDS))})")
    return BACKENDS[name](kb)


# Near hits -------------------------------------------------------------------------

def relation_of(local_ids: dict, cached_ids: dict, identity: list[str], level: str | None) -> str:
    pair = (is_preprint(local_ids) and is_published(cached_ids)) or (is_preprint(cached_ids) and is_published(local_ids))
    if "arxiv" in identity and not pair:
        return "arxiv-version"
    if pair and (identity or level == "likely"):
        return "preprint-published"
    if identity:
        return "same-work-different-text"
    return "similar-text"


def title_similarity(a: str | None, b: str | None) -> float | None:
    na, nb = normalize_label(a or ""), normalize_label(b or "")
    return round(difflib.SequenceMatcher(None, na, nb).ratio(), 4) if na and nb else None


def describe(entry: dict, local: dict, local_fp: dict | None, threshold: float) -> dict | None:
    """One near hit as a plain dict, or None when the entry does not resemble
    the local paper at all. `local` is {source_ids (work ids), title, authors,
    year, arxiv_version, text_hash}."""
    meta = entry["meta"]
    cached_ids = meta.get("source_ids") or {}
    identity = shared_ids(local["source_ids"], cached_ids)
    lib = Library()
    lib.add({"paper_id": "c", "source_ids": {}, "title": meta.get("title"), "authors": meta.get("authors") or [],
             "year": meta.get("year"), "extraction": {}})
    by_title = lib.matches(title=local.get("title"), authors=local.get("authors") or [], year=local.get("year"))
    level = by_title[0].level if by_title else None
    jaccard = fp.jaccard(local_fp, entry.get("fingerprint"))
    similar = jaccard is not None and jaccard >= threshold
    if not (identity or level or similar):
        return None
    relation = relation_of(local["source_ids"], cached_ids, identity, level)
    reasons = [f"same {k}" for k in identity]
    if by_title:
        reasons += by_title[0].reasons
    if similar:
        reasons.append(f"text {round(jaccard * 100)}% similar")
    cv, lv = meta.get("arxiv_version"), local.get("arxiv_version")
    ly, cy = local.get("year"), meta.get("year")
    return {
        "key": entry["key"], "text_hash": entry["text_hash"], "card_version": entry["card_version"],
        "relation": relation, "identity": identity, "dedupe_level": level, "reasons": reasons,
        "direction": ("preprint" if is_preprint(cached_ids) else "published") if relation == "preprint-published" else None,
        "versions": {"cached": cv, "local": lv} if relation == "arxiv-version" else None,
        "jaccard": jaccard, "survival": None, "quotes_found": None, "quotes_total": None, "survival_note": None,
        "title_similarity": title_similarity(local.get("title"), meta.get("title")),
        "year_diff": abs(int(ly) - int(cy)) if ly and cy else None,
        "cached": {"title": meta.get("title"), "authors": (meta.get("authors") or [])[:6], "year": cy,
                   "venue": meta.get("venue"), "source_ids": cached_ids, "producer": entry.get("producer"),
                   "model": entry.get("model"), "created_at": entry.get("created_at")},
        "local": {"title": local.get("title"), "authors": (local.get("authors") or [])[:6], "year": ly,
                  "source_ids": local["source_ids"]},
        "saving_usd": float(entry.get("cost_usd") or 0.0), "decision": None,
    }


class CacheSession:
    """The cache as one run sees it: the backend, the policy, what was
    reused, deferred, and published, and the warnings. Nothing here raises
    for a cache that is missing, damaged, or unreachable: the run warns once
    and cards as it would without a cache."""

    def __init__(self, kb, log=None, user=None, extra=None):
        from .llm import stage_version
        self.kb = kb
        self.log = log
        self.user = user
        self.warnings: list[str] = []
        self.backend: CacheBackend | None = None
        cfg = kb.config
        self.policy = cfg.get("cache.near_hit") or "ask"
        self.min_jaccard = float(cfg.get("cache.near_hit_jaccard") or 0.80)
        self.ratio = float(cfg.get("card.evidence_ratio") or 0.90)
        self.publishing = False
        self._queue: list[tuple[dict, str | None]] = []
        self._events: list[tuple[str, dict]] = []
        self._publish_failed = False
        self.error: str | None = None          # why a call failed, when one did
        self.unavailable: str | None = None    # why the backend was given up for this run, when it was
        self.on_text_change = cfg.get("card.on_text_change") or "verify"
        if self.on_text_change not in TEXT_CHANGE_MODES:
            self.warn(f"card.on_text_change must be one of {', '.join(TEXT_CHANGE_MODES)}, not "
                      f"{self.on_text_change!r}; using verify")
            self.on_text_change = "verify"
        self.summary: dict = {"reused": [], "retained": [], "deferred": [], "saved_usd": 0.0, "published": 0,
                              "warnings": self.warnings}
        self.configured = (cfg.get("cache.backend") or "none") != "none"
        if not self.configured and extra is None:
            return
        if self.configured:
            try:
                self.backend = make_backend(kb)
            except CacheError as e:
                self.warn(str(e))
        self.summary["backend"] = cfg.get("cache.backend") if self.configured else extra.name
        real = self.backend
        if extra is not None:
            # A read-only backend that is asked first (the mirror of an upstream); the configured one still
            # answers what it does not know and is the only one cards are published to.
            self.backend = CompositeBackend([extra, real] if real is not None else [extra])
            self.configured = True
        if self.backend is None:
            return
        if self.policy not in POLICIES:
            self.warn(f"cache.near_hit must be one of {', '.join(POLICIES)}, not {self.policy!r}; using ask")
            self.policy = "ask"
        self.publishing = bool(cfg.get("cache.publish", True)) and real is not None
        self.card_version = stage_version(kb, "card")
        self.summary.update({"policy": self.policy, "publish": self.publishing})

    @property
    def enabled(self) -> bool:
        return self.backend is not None

    @property
    def lookups(self) -> bool:
        """Near hits and in-KB version checks run unless the policy is off."""
        return self.enabled and self.policy != "off"

    def warn(self, message: str) -> None:
        if message in self.warnings:
            return
        self.warnings.append(message)
        if self.log is not None:
            self.log.event("cache-warning", message=message)

    def _failed(self, e: Exception, what: str = "lookup") -> None:
        """A backend call raised. A backend that is out of reach is given up
        for the rest of the run with one warning; any other failure warns
        and the next call tries again."""
        self.error = str(e)
        if isinstance(e, CacheUnavailable):
            self.unavailable = str(e)
            self.summary["unavailable"] = str(e)
            self.warn(f"paper cache unavailable: {e}; carding without it")
            self.backend = None
            self.publishing = False
            self._queue.clear()
            self._events.clear()
        elif what == "publish":
            self.warn(f"could not publish to the paper cache: {e}; cards are kept in the knowledge base only")
        else:
            self.warn(f"paper cache lookup failed: {e}; carding without it")

    # Lookups ------------------------------------------------------------------

    def lookup_exact(self, text_hash: str | None) -> dict | None:
        if not self.enabled or not text_hash:
            return None
        backend = self.backend
        try:
            rec = backend.lookup_exact(text_hash, self.card_version)
        except Exception as e:
            self._failed(e)
            return None
        finally:
            self._drain_from(backend)
        return rec

    def _drain_from(self, backend) -> None:
        """Moves a backend's warnings into the session's. The backend is passed
        in because a failed call may have given it up (`self.backend` is None then)."""
        if backend is not None and hasattr(backend, "_gather"):
            backend._gather()
        for w in backend.warnings if backend else []:
            self.warn(w)
        if backend:
            backend.warnings.clear()

    def near_hits(self, fm: dict, text: str | None, arxiv_ver: str | None = None) -> list[dict]:
        """Near hits for a paper, best first, as plain dicts:

        key, text_hash, card_version       which record
        relation                           arxiv-version | preprint-published |
                                           same-work-different-text | similar-text
        identity                           shared work ids ("doi", "arxiv", "openalex", "s2")
        dedupe_level, reasons              dedupe.py's verdict and why the record matched
        versions                           {"cached": "v1", "local": "v2"} for arxiv-version, else None
        jaccard                            estimated shingle similarity, None before the text is local
        survival, quotes_found/_total      share of the cached card's quotes found in the local text
        survival_note                      why survival is None ("after acquire", ...)
        title_similarity, year_diff        how the two records differ
        cached, local                      title, authors, year, ids (cached also: producer, model, created_at)
        saving_usd                         what the cached card cost
        decision                           "reuse" (policy reuses it) or "ask" (a person decides)

        `text` is None before acquire; then jaccard and survival stay None.
        `arxiv_ver` is the version a candidate named (`2401.00001v3`) when
        there is no text to read the stamp from.
        """
        if not self.enabled:
            return []
        local = {"source_ids": work_ids(fm.get("source_ids")), "title": fm.get("title"),
                 "authors": fm.get("authors") or [], "year": fm.get("year"), "arxiv_version": arxiv_version(text) or arxiv_ver,
                 "text_hash": (fm.get("extraction") or {}).get("text_hash")}
        local_fp = fp.fingerprint(text) if text else None
        backend = self.backend
        try:
            entries = backend.candidates(self.card_version, local["source_ids"], local_fp, local["title"],
                                         local["authors"], local["year"], self.min_jaccard)
        except Exception as e:
            self._failed(e)
            return []
        finally:
            self._drain_from(backend)
        hits = []
        for e in entries:
            if e["text_hash"] == local["text_hash"]:
                continue  # an exact hit, handled by lookup_exact
            h = describe(e, local, local_fp, self.min_jaccard)
            if h:
                hits.append(h)
        hits.sort(key=lambda h: (not h["identity"], -(h["jaccard"] or 0.0), h["key"]))
        for h in hits[:SURVIVAL_LIMIT]:
            self._survival(h, text)
        for h in hits[SURVIVAL_LIMIT:]:
            h["survival_note"] = "not computed" if text else "after acquire"
        for h in hits:
            h["decision"] = "reuse" if self.auto_reusable(h) else "ask"
        hits.sort(key=lambda h: (h["decision"] != "reuse", not h["identity"], -(h["survival"] or 0.0),
                                 -(h["jaccard"] or 0.0), h["key"]))
        return hits

    def _survival(self, hit: dict, text: str | None) -> None:
        if not text:
            hit["survival_note"] = "after acquire"
            return
        rec = self.lookup_exact_key(hit)
        if rec is None:
            hit["survival_note"] = "cached card unavailable"
            return
        s = survival(card_quotes(rec["card"]), text, self.ratio)
        hit.update(survival=s["ratio"], quotes_found=s["found"], quotes_total=s["total"])
        if s["ratio"] is None:
            hit["survival_note"] = "the cached card has no quotes"

    def lookup_exact_key(self, hit: dict) -> dict | None:
        """The full record behind a near hit."""
        if not self.enabled:
            return None
        backend = self.backend
        try:
            rec = backend.lookup_exact(hit["text_hash"], hit["card_version"])
        except Exception as e:
            self._failed(e)
            return None
        finally:
            self._drain_from(backend)
        return rec

    def auto_reusable(self, hit: dict) -> bool:
        """`verify` reuses a near hit by itself when the work identity matches
        and the quotes that the card rests on are in the local text."""
        return (self.policy == "verify" and bool(hit["identity"]) and hit["survival"] is not None
                and hit["quotes_total"] >= 1 and hit["survival"] >= self.ratio)

    # Publishing ---------------------------------------------------------------

    def queue(self, record: dict, paper_id: str | None = None) -> None:
        """Holds a card this run paid for until it has landed."""
        if self.enabled:
            self._queue.append((record, paper_id))

    def report(self, kind: str, entry: dict) -> None:
        """Holds a ledger event (reused, retained) until the run's commit."""
        if self.enabled:
            self._events.append((kind, entry))

    def flush(self) -> None:
        """Publishes what the card stage queued and tells the backend's
        ledger what was paid and reused. Called after the cards have landed,
        so the cache never holds a card the knowledge base rejected."""
        queue, self._queue = self._queue, []
        events, self._events = self._events, []
        for rec, paper_id in queue:
            if self.backend is None:
                break
            events.append(("paid", {"paper_id": paper_id, "key": rec["key"], "model": rec.get("model"),
                                    "cost_usd": rec.get("cost_usd") or 0.0}))
            if self._publish_failed or not self.publishing:
                continue
            backend = self.backend
            try:
                if backend.publish(rec):
                    self.summary["published"] += 1
            except Exception as e:
                self._publish_failed = True
                self._failed(e, "publish")
            finally:
                self._drain_from(backend)
        for kind, entry in events:
            if self.backend is None:
                break
            try:
                self.backend.report(kind, entry)
            except Exception as e:
                self.warn(f"could not record in the cache's ledger: {e}")
                break

    def event(self, name: str, **fields) -> None:
        if self.log is not None:
            self.log.event(name, **fields)
