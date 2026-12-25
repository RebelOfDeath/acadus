"""`acadus-kb cite-check`: check that the entries of a BibTeX file are real
papers and say what they say.

Each entry is resolved against Crossref, arXiv, and OpenAlex (by DOI, then
arXiv id, then a conservative title search) and put in one of four classes:

- `verified`: an identifier resolved, or title, author, and year matched, and
  the record agrees with the entry.
- `mismatch`: the paper was found, but the title, year, authors, or venue
  differ (or the DOI points nowhere while the title found another record).
  `differences` lists each field with both values.
- `not_found`: nothing matched, or the services could not be reached.
- `skipped`: too little to look up (a web page, software, no author).

With a knowledge base each entry also says whether its paper is in it. Lookups
are sequential, paced per host, retried with backoff on 429 by `Net`, and
cached on disk, so a second run (and `--offline`) needs no network."""
from __future__ import annotations

import copy
import difflib
import hashlib
import html
import json
import os
import re
import time
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

from . import metadata
from .config import Config
from .ids import find_arxiv, find_doi, normalize_arxiv, normalize_doi
from .kb import KBError
from .net import Net, Offline
from .sources.bibtex import detex, parse_bibtex
from .util import normalize_label

CROSSREF = "https://api.crossref.org"
OPENALEX_SEARCH_FIELDS = "id,doi,display_name,publication_year,authorships,primary_location,ids"
CROSSREF_SEARCH_FIELDS = "DOI,title,author,issued,container-title,type"

STATUSES = ("verified", "mismatch", "not_found", "skipped")
MAILTO_ENV = "ACADUS_KB_MAILTO"
CACHE_DIR_ENV = "ACADUS_KB_CACHE_DIR"

TITLE_MATCH = 0.92        # a title search result must be at least this similar (kb's `likely` duplicate level)
TITLE_NEAR_EXACT = 0.97   # at or above this, a result with the wrong year or authors is reported as a mismatch
TITLE_CHANGED = 0.75      # at or above this, a result with the right year and an author in common is a changed title
TITLE_SAME = metadata.IDENTITY_TITLE   # an id-resolved record's title must be at least this similar
AUTHOR_MISSING_SHARE = 0.25

DEFAULT_TIMEOUT_S = 20.0
CACHE_TTL_S = 30 * 86400
CACHE_TTL_MISSING_S = 7 * 86400
PACE_DEFAULT_S = 0.15
PACE_HOSTS_S = {"export.arxiv.org": 3.0}     # arXiv asks for one request every three seconds
BREAKER_FAILURES = 3                          # consecutive failures after which a host is skipped for the run
MAX_BIB_BYTES = 10 * 1024 * 1024

WEB_TYPES = {"online", "electronic", "www", "webpage", "software", "manual", "patent", "standard", "dataset"}
UNCHECKABLE_TYPES = {"unpublished", "booklet"}
VENUE_TYPES = {"article", "inproceedings", "conference", "incollection"}
MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}


# Parsing -----------------------------------------------------------------------------------

@dataclass
class BibEntry:
    key: str
    type: str
    title: str | None = None
    authors: list[str] = field(default_factory=list)    # "First Last", as far as the entry allows
    surnames: list[str] = field(default_factory=list)
    truncated: bool = False                              # the author list ended with "and others"
    year: int | None = None
    month: int | None = None
    venue: str | None = None
    doi: str | None = None
    arxiv: str | None = None
    url: str | None = None

    def view(self) -> dict:
        out = {"title": self.title, "authors": self.authors, "year": self.year, "month": self.month,
               "venue": self.venue, "doi": self.doi, "arxiv": self.arxiv}
        return {k: v for k, v in out.items() if v}


def tex(value: str | None) -> str:
    """Plain text from a BibTeX field: accents and braces resolved, inline
    math reduced to its content, leftover commands dropped."""
    v = re.sub(r"\$([^$]*)\$", lambda m: re.sub(r"\\([A-Za-z]+)", r"\1", m.group(1)), value or "")
    v = re.sub(r"\\(?:url|href|texttt|path)\s*\{([^{}]*)\}", r"\1", v)
    v = detex(v)
    v = re.sub(r"\\[A-Za-z]+\s*", "", v).replace("\\", "")
    return re.sub(r"\s+", " ", v).strip()


def _top_level(text: str, sep) -> list[str]:
    """Splits at `sep` (a compiled regex) where the brace depth is 0."""
    parts, depth, start, i = [], 0, 0, 0
    while i < len(text):
        c = text[i]
        if c == "{":
            depth += 1
        elif c == "}":
            depth = max(0, depth - 1)
        elif depth == 0:
            m = sep.match(text, i)
            if m and m.end() > i:
                parts.append(text[start:i])
                start = i = m.end()
                continue
        i += 1
    parts.append(text[start:])
    return parts


_AND = re.compile(r"\s+and\s+", re.IGNORECASE)
_COMMA = re.compile(r",")
_SPACE = re.compile(r"\s+")


def _surname(raw: str) -> str:
    """The family name of one raw BibTeX name: `Last, First`, `First von Last`,
    or a braced corporate name."""
    raw = raw.strip()
    parts = _top_level(raw, _COMMA)
    if len(parts) >= 2:
        return tex(parts[0])
    if raw.startswith("{") and raw.endswith("}") and len(_top_level(raw, _SPACE)) == 1:
        return tex(raw)
    words = [w for w in _top_level(raw, _SPACE) if w]
    if not words:
        return ""
    for i in range(1, len(words)):      # a lower-case particle starts the family name: "Ludwig van Beethoven"
        if words[i][:1].islower():
            return tex(" ".join(words[i:]))
    return tex(words[-1])


def _display(raw: str) -> str:
    parts = _top_level(raw.strip(), _COMMA)
    if len(parts) >= 2:
        return tex(f"{parts[-1].strip()} {parts[0].strip()}")
    return tex(raw)


def split_names(value: str) -> tuple[list[tuple[str, str]], bool]:
    """([(display name, surname)], truncated) for an `author` field. `and`
    inside braces does not split, and a final `others` marks a truncated list."""
    names, truncated = [], False
    for raw in _top_level(value or "", _AND):
        raw = raw.strip()
        if not raw:
            continue
        if raw.lower() in ("others", "et al.", "et al"):
            truncated = True
            continue
        display, surname = _display(raw), _surname(raw)
        if display:
            names.append((display, surname or display.split()[-1]))
    return names, truncated


def parse_month(value: str | None) -> int | None:
    v = (value or "").strip().strip("{}\"").lower()
    if v.isdigit():
        return int(v) if 1 <= int(v) <= 12 else None
    return MONTHS.get(v[:3]) if v[:3] in MONTHS else None


def _ids_of(fields: dict) -> tuple[str | None, str | None]:
    """The DOI and arXiv id an entry names, wherever it puts them: `doi`,
    `eprint`, `url`, `note`, `howpublished`, `journal`."""
    texts = [fields.get(k, "") for k in ("url", "note", "howpublished", "journal", "journaltitle", "eprint", "arxivid", "arxiv")]
    texts = [tex(t) for t in texts]
    doi = normalize_doi(tex(fields.get("doi"))) or next((d for d in (find_doi(t) for t in texts) if d), None)
    arxiv = None
    prefix = (fields.get("archiveprefix") or fields.get("eprinttype") or "").strip().lower()
    for name in ("eprint", "arxivid", "arxiv"):
        v = tex(fields.get(name))
        if v and (prefix == "arxiv" or name != "eprint" or re.match(r"^(arxiv:)?\d{4}\.\d{4,5}", v, re.IGNORECASE)):
            arxiv = normalize_arxiv(v)
            if arxiv:
                break
    if not arxiv:
        for t in texts:
            m = re.search(r"arxiv\.org/(?:abs|pdf)/([^\s?#]+)", t, re.IGNORECASE)
            arxiv = normalize_arxiv(m.group(1)) if m else find_arxiv(t)
            if arxiv:
                break
    if doi and doi.startswith("10.48550/arxiv."):      # an arXiv DOI is DataCite's, which Crossref does not hold
        arxiv = arxiv or normalize_arxiv(doi.split("arxiv.", 1)[1])
        doi = None
    return doi, arxiv


_NOT_INHERITED = {"ID", "ENTRYTYPE", "crossref", "title", "author", "editor"}


def _inherit(entries: list[dict]) -> None:
    """BibTeX `crossref`: a child takes the fields it lacks from its parent
    (not the title or the names), and a proceedings paper takes the parent's
    title as its booktitle."""
    by_key = {e["ID"].lower(): e for e in entries}
    for e in entries:
        parent = by_key.get((e.get("crossref") or "").strip().lower())
        if parent is None or parent is e:
            continue
        for name, value in parent.items():
            if name not in _NOT_INHERITED and not e.get(name):
                e[name] = value
        if e["ENTRYTYPE"] in ("inproceedings", "incollection", "conference") and not e.get("booktitle") and parent.get("title"):
            e["booktitle"] = parent["title"]
        if e["ENTRYTYPE"] == "article" and not e.get("journal") and parent.get("title"):
            e["journal"] = parent["title"]


def parse_entries(text: str) -> list[BibEntry]:
    """The checkable entries of a BibTeX text, with `@string` macros and
    `crossref` parents resolved."""
    raw = parse_bibtex(text)
    _inherit(raw)
    out = []
    for e in raw:
        names, truncated = split_names(e.get("author") or (e.get("editor") if e["ENTRYTYPE"] in ("book", "proceedings", "collection") else "") or "")
        year_m = re.search(r"\b(1[5-9]\d\d|20\d\d)\b", tex(e.get("year") or e.get("date") or ""))
        month = parse_month(e.get("month")) or (int(m.group(1)) if (m := re.search(r"\d{4}-(\d{2})", e.get("date") or "")) else None)
        doi, arxiv = _ids_of(e)
        out.append(BibEntry(
            key=e["ID"], type=e["ENTRYTYPE"], title=tex(e.get("title")) or None,
            authors=[n for n, _ in names], surnames=[s for _, s in names], truncated=truncated,
            year=int(year_m.group(1)) if year_m else None, month=month,
            venue=tex(e.get("journal") or e.get("journaltitle") or e.get("booktitle")) or None,
            doi=doi, arxiv=arxiv, url=tex(e.get("url")) or None))
    return out


# Matching ----------------------------------------------------------------------------------

def norm_title(title: str | None) -> str:
    return normalize_label(tex(title))


def title_similarity(a: str | None, b: str | None, subtitle: bool = True) -> float:
    """0 to 1 on titles with case, accents, punctuation, and LaTeX removed. With
    `subtitle`, a title that is the other's leading words followed by a colon or
    dash (a missing subtitle) counts as 0.97."""
    na, nb = norm_title(a), norm_title(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    if not subtitle:
        return difflib.SequenceMatcher(None, na, nb).ratio()
    ra, rb = tex(a).lower(), tex(b).lower()           # Crossref keeps a subtitle apart: "Optuna" and "A Next-generation ..."
    rshort, rlong = sorted((ra, rb), key=len)
    rshort = rshort.rstrip(" :.-")
    if rshort and rlong.startswith(rshort) and rlong[len(rshort):].lstrip(" ")[:1] in (":", "-", "\u2013", "\u2014", "?", "!"):
        return 0.97
    return difflib.SequenceMatcher(None, na, nb).ratio()


def _fold(name: str) -> str:
    return normalize_label(unicodedata.normalize("NFKD", name or ""))


def surname_match(a: str, b: str) -> bool:
    a, b = _fold(a), _fold(b)
    if not a or not b:
        return False
    if a == b or a.split()[-1] == b.split()[-1]:
        return True
    return min(len(a), len(b)) >= 5 and difflib.SequenceMatcher(None, a, b).ratio() >= 0.88


def remote_surname(name: str) -> str:
    if "," in name:
        return name.split(",", 1)[0].strip()
    return name.split()[-1] if name.split() else ""


_VENUE_STOP = {"proceedings", "proc", "conference", "conf", "international", "annual", "symposium", "workshop",
               "journal", "transactions", "trans", "on", "of", "the", "and", "in", "for", "ieee", "acm", "th", "st",
               "nd", "rd", "vol", "volume", "amp", "a", "an", "at", "to"}
_PREPRINT = re.compile(r"arxiv|preprint|\bcorr\b|ssrn|biorxiv|medrxiv|chemrxiv|openreview|researchgate|zenodo|\bhal\b")


def _venue_tokens(venue: str) -> set[str]:
    words = [w for w in normalize_label(venue).split() if w not in _VENUE_STOP and not re.match(r"^\d+(st|nd|rd|th)?$", w)]
    return set(words)


def _token_overlap(a: set[str], b: set[str]) -> float:
    """Share of the smaller token set found in the other, where a token also
    matches one it abbreviates (`softw` and `software`)."""
    small, big = (a, b) if len(a) <= len(b) else (b, a)
    if not small:
        return 1.0
    hit = sum(1 for t in small if any(t == u or (min(len(t), len(u)) >= 3 and (t.startswith(u) or u.startswith(t))) for u in big))
    return hit / len(small)


def venue_conflict(bib: str | None, found: str | None) -> bool:
    """True when two venue names clearly name different venues. Preprint
    servers, abbreviations that cannot be expanded, and names sharing half
    their words are not conflicts."""
    if not bib or not found:
        return False
    na, nb = normalize_label(bib), normalize_label(found)
    if _PREPRINT.search(na) or _PREPRINT.search(nb) or na == nb or na in nb or nb in na:
        return False
    ta, tb = _venue_tokens(bib), _venue_tokens(found)
    if not ta or not tb:
        return False
    if _token_overlap(ta, tb) >= 0.5:
        return False
    abbreviated = [v for v in (bib, found) if len(v.split()) == 1 and len(v) <= 12 and sum(c.isupper() for c in v) >= 2]
    if abbreviated:            # an abbreviation (ICSE, NeurIPS): judged only against an acronym in parentheses
        short, long_raw = (bib, found) if abbreviated[0] == bib else (found, bib)
        acro = re.findall(r"\(([A-Za-z][A-Za-z\-&]{1,11})\)", long_raw)
        if not acro:
            return False
        key = normalize_label(short)
        return all(normalize_label(a) != key for a in acro)
    return True


def compare(bib: BibEntry, rec: dict, venue_reliable: bool = False) -> tuple[list[dict], list[str]]:
    """(differences, notes) between an entry and a metadata record."""
    diffs, notes = [], []
    if bib.title and rec.get("title"):
        sim = title_similarity(bib.title, rec["title"])
        if sim < TITLE_SAME:
            diffs.append({"field": "title", "bib": bib.title, "found": rec["title"]})
    year = rec.get("year")
    if bib.year and year:
        gap = abs(int(bib.year) - int(year))
        if gap > 1:
            diffs.append({"field": "year", "bib": bib.year, "found": int(year)})
        elif gap == 1:
            notes.append(f"year {bib.year} in the entry, {year} in the record (within one year, as for a preprint)")
    remote = [remote_surname(a) for a in rec.get("authors") or []]
    if bib.surnames and remote:
        missing = [s for s, name in zip(bib.surnames, bib.authors) if not any(surname_match(s, r) for r in remote)]
        first_missing = bool(missing) and bib.surnames[0] in missing
        if missing and (first_missing or len(missing) / len(bib.surnames) > AUTHOR_MISSING_SHARE):
            shown = list(rec["authors"][:8]) + (["..."] if len(rec["authors"]) > 8 else [])
            diffs.append({"field": "authors", "bib": bib.authors, "found": shown,
                          "unmatched": [bib.authors[bib.surnames.index(s)] for s in missing]})
        elif missing:
            notes.append("author not in the record: " + ", ".join(bib.authors[bib.surnames.index(s)] for s in missing))
    if venue_reliable and bib.type in VENUE_TYPES and venue_conflict(bib.venue, rec.get("venue")):
        diffs.append({"field": "venue", "bib": bib.venue, "found": rec["venue"]})
    return diffs, notes


def skip_reason(e: BibEntry) -> str | None:
    """Why an entry with no DOI or arXiv id cannot be looked up, or None."""
    if e.type in WEB_TYPES:
        return f"@{e.type} without a DOI or arXiv id"
    if e.type in UNCHECKABLE_TYPES:
        return f"@{e.type} has no published record to look up"
    if e.type == "misc" and (e.url or not e.authors):
        return "@misc that is a web page or software (a URL or no author, and no DOI or arXiv id)"
    if not e.title:
        return "no title to look up"
    if len(norm_title(e.title)) < 12:
        return "title too short to search for"
    if not e.authors:
        return "no author to confirm a title match"
    return None


# HTTP --------------------------------------------------------------------------------------

class CheckHTTP:
    """The `get_json`/`get_text` that `metadata` calls, over kb's `Net` (its
    session, user agent, contact email, and retry with backoff on 429), plus
    a disk cache of responses, per-host pacing, and a breaker that stops
    asking a host that keeps failing. With `offline` it only reads the cache."""
    cache_ttl_missing_s = CACHE_TTL_MISSING_S

    def __init__(self, net: Net | None, cache_dir: Path | None = None, offline: bool = False,
                 pace: dict | None = None, sleep=time.sleep, clock=time.time):
        self.net = net
        self.email = getattr(net, "email", "") or ""
        self.offline = offline
        self.cache_dir = Path(cache_dir) if cache_dir else None
        self.pace = {"*": PACE_DEFAULT_S, **PACE_HOSTS_S} if pace is None else pace
        self.sleep, self.clock = sleep, clock
        self.errors: list[dict] = []
        self.misses = 0           # lookups an offline run could not answer
        self.requests = 0
        self.cache_hits = 0
        self._last: dict[str, float] = {}
        self._failures: dict[str, int] = {}

    # cache
    def _key(self, url: str, params: dict | None) -> str:
        kept = {k: v for k, v in (params or {}).items() if k not in ("mailto", "email")}
        return hashlib.sha256(json.dumps([url, sorted(kept.items())], default=str).encode()).hexdigest()

    def _read(self, key: str):
        if not self.cache_dir:
            return None
        try:
            data = json.loads((self.cache_dir / f"{key}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        ttl = CACHE_TTL_S if data.get("status") == 200 else self.cache_ttl_missing_s
        if not self.offline and self.clock() - float(data.get("fetched", 0)) > ttl:
            return None
        return data.get("status"), data.get("body")

    def _write(self, key: str, url: str, status: int, body: str | None) -> None:
        if not self.cache_dir:
            return
        try:
            self.cache_dir.mkdir(parents=True, exist_ok=True)
            tmp = self.cache_dir / f"{key}.json.tmp{os.getpid()}"
            tmp.write_text(json.dumps({"url": url, "status": status, "fetched": self.clock(), "body": body}), encoding="utf-8")
            tmp.replace(self.cache_dir / f"{key}.json")
        except OSError:
            pass      # a read-only knowledge base or cache folder costs the cache, not the check

    # requests
    def _failed(self, host: str, status: int | None) -> None:
        self._failures[host] = self._failures.get(host, 0) + 1

    def _wait(self, host: str) -> None:
        gap = self.pace.get(host, self.pace.get("*", 0))
        last = self._last.get(host)
        if gap and last is not None:
            remaining = gap - (time.monotonic() - last)
            if remaining > 0:
                self.sleep(remaining)
        self._last[host] = time.monotonic()

    def _fetch(self, url: str, params: dict | None) -> tuple[int, str | None] | None:
        key = self._key(url, params)
        hit = self._read(key)
        if hit is not None:
            self.cache_hits += 1
            return hit
        if self.offline or self.net is None:
            self.misses += 1
            return None
        host = urlparse(url).hostname or ""
        if self._failures.get(host, 0) >= BREAKER_FAILURES:
            self.errors.append({"url": url, "error": f"{host} skipped after repeated failures"})
            return None
        self._wait(host)
        self.requests += 1
        try:
            resp = self.net.request(url, params=params)
        except Offline:
            self.misses += 1
            return None
        if resp is None:
            self._failed(host, None)
            self.errors.append({"url": url, "error": "no answer"})
            return None
        if resp.status_code == 404:
            self._failures[host] = 0
            self._write(key, url, 404, None)
            return 404, None
        if resp.status_code != 200:
            self._failed(host, resp.status_code)
            self.errors.append({"url": url, "error": f"HTTP {resp.status_code}"})
            return None
        self._failures[host] = 0
        self._write(key, url, 200, resp.text)
        return 200, resp.text

    def get_text(self, url: str, params: dict | None = None, headers: dict | None = None) -> str | None:
        got = self._fetch(url, params)
        return got[1] if got and got[0] == 200 else None

    def get_json(self, url: str, params: dict | None = None, headers: dict | None = None):
        text = self.get_text(url, params)
        if text is None:
            return None
        try:
            return json.loads(text)
        except ValueError:
            return None


def contact_email(config: Config) -> str:
    """The polite-pool address: `ACADUS_KB_MAILTO`, else `sources.email`. Never a default."""
    return (os.environ.get(MAILTO_ENV) or config.get("sources.email") or "").strip()


def default_cache_dir(kb=None) -> Path:
    if kb is not None:
        return kb.state / "cache" / "citecheck"
    env = os.environ.get(CACHE_DIR_ENV)
    if env:
        return Path(env).expanduser()
    base = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
    return Path(base) / "acadus-kb" / "citecheck"


def build_http(kb=None, offline: bool = False, timeout: float = DEFAULT_TIMEOUT_S, cache_dir: Path | None = None) -> CheckHTTP:
    config = Config(copy.deepcopy(kb.config.data)) if kb is not None else Config({})
    email = contact_email(config)
    if email:
        config.set("sources.email", email)
    config.set("acquire.timeout_s", timeout)
    net = Net(config, offline=False)
    net.MAX_RETRIES = 3
    return CheckHTTP(net, cache_dir=cache_dir or default_cache_dir(kb), offline=offline)


# The check ---------------------------------------------------------------------------------

def tidy(rec: dict | None) -> dict | None:
    """A record with the HTML entities of Crossref's text decoded (`&amp;`)."""
    if rec:
        for k in ("title", "venue"):
            if rec.get(k):
                rec[k] = html.unescape(rec[k])
    return rec


def _found_view(rec: dict, source: str) -> dict:
    ids = rec.get("source_ids") or {}
    authors = list(rec.get("authors") or [])
    out = {"title": rec.get("title"), "authors": authors[:10] + (["..."] if len(authors) > 10 else []),
           "year": rec.get("year"), "venue": rec.get("venue"), "doi": ids.get("doi"), "arxiv": ids.get("arxiv"),
           "url": rec.get("url"), "source": source}
    return {k: v for k, v in out.items() if v}


_SOURCE_NAMES = {"crossref": "Crossref", "openalex": "OpenAlex", "arxiv": "arXiv"}


class Checker:
    def __init__(self, http: CheckHTTP, library=None):
        self.http = http
        self.library = library

    # candidates by title
    def _search_openalex(self, e: BibEntry) -> list[tuple[dict, str]]:
        params = {"search": e.title[:300], "per-page": 5, "select": OPENALEX_SEARCH_FIELDS}
        if self.http.email:
            params["mailto"] = self.http.email
        data = self.http.get_json(f"{metadata.OPENALEX}/works", params=params) or {}
        return [(tidy(metadata._openalex_work(w)), "openalex") for w in data.get("results") or [] if w.get("id")]

    def _search_crossref(self, e: BibEntry) -> list[tuple[dict, str]]:
        query = f"{e.title[:300]} {e.surnames[0] if e.surnames else ''}".strip()
        params = {"query.bibliographic": query, "rows": 5, "select": CROSSREF_SEARCH_FIELDS}
        if self.http.email:
            params["mailto"] = self.http.email
        data = self.http.get_json(f"{CROSSREF}/works", params=params) or {}
        return [(tidy(metadata.crossref_record(m)), "crossref") for m in (data.get("message") or {}).get("items") or []]

    @staticmethod
    def _grade(e: BibEntry, rec: dict, subtitle: bool = True) -> tuple[float, bool, bool]:
        """(title similarity, year within one, an author in common)."""
        sim = title_similarity(e.title, rec.get("title"), subtitle)
        year_ok = not (e.year and rec.get("year")) or abs(int(e.year) - int(rec["year"])) <= 1
        remote = [remote_surname(a) for a in rec.get("authors") or []]
        authors_ok = bool(remote) and any(surname_match(s, r) for s in e.surnames for r in remote)
        return sim, year_ok, authors_ok

    def _title_lookup(self, e: BibEntry):
        """('match' | 'near', record, source, closest) from a title search,
        or (None, None, None, closest). `match` agrees on title, year, and an
        author; `near` is the same paper with a wrong year or author list or
        a changed title."""
        cands = self._search_openalex(e)
        best = self._pick(e, cands)
        if best[0] != "match":
            cands = cands + self._search_crossref(e)
            best = self._pick(e, cands)
        return best

    def _pick(self, e: BibEntry, cands: list[tuple[dict, str]]):
        graded = [(self._grade(e, rec), rec, src) for rec, src in cands if rec.get("title")]
        closest = None
        if graded:
            (sim, *_), rec, src = max(graded, key=lambda g: g[0][0])
            if sim >= 0.6:
                closest = {"title": rec["title"], "year": rec.get("year"), "doi": (rec.get("source_ids") or {}).get("doi"),
                           "source": src, "similarity": round(sim, 2)}

        def rank(g):    # the best title, then a record with a DOI, then Crossref over OpenAlex
            (sim, *_), rec, src = g
            return (round(sim, 3), bool((rec.get("source_ids") or {}).get("doi")), src == "crossref")

        match = [g for g in graded if g[0][0] >= TITLE_MATCH and g[0][1] and g[0][2]]
        if match:
            _, rec, src = max(match, key=rank)
            return "match", rec, src, closest
        near = [g for g in graded if title_similarity(e.title, g[1].get("title"), subtitle=False) >= TITLE_NEAR_EXACT]
        if near:
            _, rec, src = max(near, key=rank)
            return "near", rec, src, closest
        changed = [g for g in graded if TITLE_CHANGED <= g[0][0] < TITLE_MATCH and g[0][1] and g[0][2]]
        if changed:
            _, rec, src = max(changed, key=rank)
            return "near", rec, src, closest
        return None, None, None, closest

    # one entry
    def check(self, e: BibEntry) -> dict:
        res = {"key": e.key, "type": e.type, "status": None, "reason": None, "matched_by": None, "source": None,
               "bib": e.view(), "found": None, "differences": [], "notes": [], "kb": None}
        misses0, errors0 = self.http.misses, len(self.http.errors)

        def unreachable() -> bool:
            return len(self.http.errors) > errors0 or self.http.misses > misses0

        rec, source, by = None, None, None
        if e.doi:
            rec, source, by = tidy(metadata.crossref(self.http, e.doi)), "crossref", "doi"
            if not rec:
                rec, source = tidy(metadata.openalex(self.http, {"doi": e.doi})), "openalex"
        if not rec and e.arxiv:
            rec, source, by = tidy(metadata.arxiv(self.http, e.arxiv)), "arxiv", "arxiv"
            if not rec:
                rec, source = tidy(metadata.openalex(self.http, {"arxiv": e.arxiv})), "openalex"
        has_id = bool(e.doi or e.arxiv)
        searchable = bool(e.title and e.authors and len(norm_title(e.title)) >= 12)

        if rec:
            diffs, notes = compare(e, rec, venue_reliable=source == "crossref")
            self._finish(res, rec, source, by, diffs, notes)
        elif not has_id and (why := skip_reason(e)):
            res["status"], res["reason"] = "skipped", why
        else:
            kind, rec, source, closest = self._title_lookup(e) if searchable else (None, None, None, None)
            if kind == "match" and not has_id:
                diffs, notes = compare(e, rec, venue_reliable=source == "crossref")
                self._finish(res, rec, source, "title", diffs, notes)
            elif kind:
                self._title_found(res, e, rec, source, kind, has_id)
            else:
                res["status"] = "not_found"
                res["reason"] = self._unreachable_reason(misses0, errors0) if unreachable() else self._not_found_reason(e, searchable)
                if closest:
                    res["closest"] = closest

        self._kb_view(res, e, rec, unreachable())
        return res

    @staticmethod
    def _not_found_reason(e: BibEntry, searchable: bool) -> str:
        parts = []
        if e.doi:
            parts.append(f"DOI {e.doi} does not resolve in Crossref or OpenAlex")
        elif e.arxiv:
            parts.append(f"arXiv id {e.arxiv} is not known to arXiv or OpenAlex")
        parts.append("no record in OpenAlex or Crossref matches the title, an author, and the year" if searchable
                     else "the entry has too little to search by title")
        text = ", and ".join(parts)
        return text[0].upper() + text[1:]

    def _unreachable_reason(self, misses0: int, errors0: int) -> str:
        if self.http.misses > misses0:
            return "offline: no cached lookup for this entry and it is not in the knowledge base; not checked"
        last = self.http.errors[-1] if len(self.http.errors) > errors0 else {}
        return f"the lookup failed ({last.get('error', 'no answer')} from {urlparse(last.get('url', '')).hostname or 'the service'}); not checked"

    def _finish(self, res: dict, rec: dict, source: str, by: str, diffs: list, notes: list) -> None:
        res["found"] = _found_view(rec, source)
        res["matched_by"], res["source"] = by, source
        res["differences"], res["notes"] = diffs, notes
        via = {"doi": "its DOI", "arxiv": "its arXiv id", "title": "its title, an author, and the year"}[by]
        if diffs:
            res["status"] = "mismatch"
            res["reason"] = f"found by {via} in {_SOURCE_NAMES[source]}, but the {', '.join(d['field'] for d in diffs)} differ"
        else:
            res["status"] = "verified"
            res["reason"] = f"found by {via} in {_SOURCE_NAMES[source]}"

    def _title_found(self, res: dict, e: BibEntry, rec: dict, source: str, kind: str, had_id: bool) -> None:
        diffs, notes = compare(e, rec, venue_reliable=source == "crossref")
        if kind == "near" and not diffs:
            diffs.append({"field": "title", "bib": e.title, "found": rec.get("title")})
        ids = rec.get("source_ids") or {}
        if had_id:
            diffs.insert(0, {"field": "doi", "bib": e.doi, "found": ids.get("doi")} if e.doi
                         else {"field": "arxiv", "bib": e.arxiv, "found": ids.get("arxiv")})
        res["found"] = _found_view(rec, source)
        res["matched_by"], res["source"] = "title", source
        res["differences"], res["notes"] = diffs, notes
        if had_id:
            idname = f"DOI {e.doi}" if e.doi else f"arXiv id {e.arxiv}"
            res["reason"] = f"{idname} does not resolve; a record with the same title was found in {_SOURCE_NAMES[source]}"
        else:
            res["reason"] = f"found by title in {_SOURCE_NAMES[source]}, but the {', '.join(d['field'] for d in diffs)} differ"
        res["status"] = "mismatch" if diffs else "verified"

    # knowledge base
    def _kb_view(self, res: dict, e: BibEntry, rec: dict | None, lookup_failed: bool) -> None:
        if self.library is None:
            return
        ids = {"doi": e.doi, "arxiv": e.arxiv}
        if rec:
            ids = {**{k: v for k, v in (rec.get("source_ids") or {}).items() if k in ("doi", "arxiv")}, **{k: v for k, v in ids.items() if v}}
        matches = self.library.matches(ids, e.title, e.authors, e.year)
        strong = [m for m in matches if m.level in ("same", "likely")]
        view = {"in_kb": bool(strong), "paper_id": strong[0].paper_id if strong else None,
                "match": ", ".join(strong[0].reasons) if strong else None}
        possible = [{"paper_id": m.paper_id, "match": ", ".join(m.reasons)} for m in matches if m.level == "possible"][:3]
        if possible and not strong:
            view["possible"] = possible
        res["kb"] = view
        if strong and lookup_failed and res["status"] == "not_found":
            m = strong[0]
            rec = {"title": m.title, "authors": m.authors, "year": m.year, "source_ids": {k: v for k, v in ids.items() if v}}
            diffs, notes = compare(e, rec)
            res["found"] = {k: v for k, v in {"title": m.title, "authors": m.authors[:10], "year": m.year,
                                              "paper_id": m.paper_id, "source": "knowledge base"}.items() if v}
            res["matched_by"], res["source"] = "kb", "knowledge base"
            res["differences"], res["notes"] = diffs, notes
            res["status"] = "mismatch" if diffs else "verified"
            res["reason"] = (f"not looked up ({'offline' if self.http.offline else 'services unreachable'}); "
                             f"the knowledge base has the paper ({view['match']})"
                             + (f", but the {', '.join(d['field'] for d in diffs)} differ" if diffs else ""))
            res.pop("closest", None)


# Entry points ------------------------------------------------------------------------------

def run(text: str, kb=None, *, source: str | None = None, offline: bool = False, timeout: float = DEFAULT_TIMEOUT_S,
        only: list[str] | None = None, http: CheckHTTP | None = None) -> dict:
    """Checks BibTeX text and returns the report `acadus-kb cite-check --json`
    prints. `kb` adds the knowledge base columns."""
    entries = parse_entries(text)
    if not entries:
        raise KBError("no BibTeX entries found")
    if only:
        known = {e.key for e in entries}
        unknown = [k for k in only if k not in known]
        if unknown:
            raise KBError(f"no entry with the key {', '.join(unknown)}" + f" (the file has {len(known)} entries)")
        wanted = set(only)
        entries = [e for e in entries if e.key in wanted]
    library = None
    if kb is not None:
        from .dedupe import Library
        from .kb import Store
        library = Library(Store(kb))
    http = http or build_http(kb, offline=offline, timeout=timeout)
    checker = Checker(http, library)
    results = [checker.check(e) for e in entries]
    counts = {s: sum(1 for r in results if r["status"] == s) for s in STATUSES}
    summary = {"total": len(results), **counts,
               "in_kb": sum(1 for r in results if (r["kb"] or {}).get("in_kb")) if library is not None else None,
               "lookup_errors": len(http.errors), "offline_misses": http.misses}
    problems = counts["mismatch"] + counts["not_found"]
    return {"status": "issues" if problems else "success", "file": source, "offline": http.offline,
            "knowledge_base": str(kb.root) if kb is not None else None, "summary": summary, "entries": results}


def exit_code(report: dict) -> int:
    return 1 if report["summary"]["mismatch"] or report["summary"]["not_found"] else 0


def _short(value, limit: int = 70) -> str:
    text = ", ".join(map(str, value)) if isinstance(value, list) else str(value)
    return text if len(text) <= limit else text[:limit - 3] + "..."


def render_human(report: dict) -> list[str]:
    """One line per mismatch and not_found entry, then a summary."""
    lines = []
    for r in report["entries"]:
        if r["status"] == "mismatch":
            detail = "; ".join(f"{d['field']}: bib {_short(d['bib'])}, found {_short(d['found']) if d['found'] else 'none'}"
                               for d in r["differences"])
            lines.append(f"mismatch   {r['key']}: {detail}")
        elif r["status"] == "not_found":
            lines.append(f"not_found  {r['key']}: {r['reason']}")
    s = report["summary"]
    tail = f"{s['total']} entries: {s['verified']} verified, {s['mismatch']} mismatch, {s['not_found']} not found, {s['skipped']} skipped"
    if s["in_kb"] is not None:
        tail += f"; {s['in_kb']} in the knowledge base"
    if report["offline"]:
        tail += " (offline: knowledge base and cache only)"
    elif s["lookup_errors"]:
        tail += f" ({s['lookup_errors']} lookups failed; those entries are not_found)"
    lines.append(tail)
    return lines


def read_bib(path: Path) -> str:
    try:
        if path.stat().st_size > MAX_BIB_BYTES:
            raise KBError(f"{path} is larger than {MAX_BIB_BYTES // (1024 * 1024)} MB; check a smaller file")
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError as e:
        raise KBError(f"cannot read {path}: {e.strerror or e}")


def looks_like_bibtex(value: str) -> bool:
    return bool(re.search(r"@\s*[A-Za-z]+\s*[{(]", value or ""))


def locate_bib(kb, name: str) -> Path:
    """A `.bib` path as given, or relative to the working folder, the
    knowledge base, or the folder that holds it (the project)."""
    p = Path(name).expanduser()
    options = [p] if p.is_absolute() else [Path.cwd() / p, kb.root / p, kb.root.parent / p]
    for cand in options:
        if cand.is_file():
            if cand.suffix.lower() not in (".bib", ".bibtex"):
                raise KBError(f"{name} is not a .bib file")
            return cand
    raise KBError(f"no .bib file {name!r} (looked in {', '.join(str(o.parent) for o in options)})")
