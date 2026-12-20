"""One duplicate scorer for every place a paper can arrive twice: intake,
the Drop page's plan, healing a paper with a new source, and the
`acadus-kb dedupe` scan over the library.

Three levels:
- `same`: an external id, the file hash, or the text hash matches.
- `likely`: titles at least 0.92 similar, an author surname in common, and
  at most a year apart (a preprint and its published version, typically).
- `possible`: titles at least 0.85 similar otherwise, for example a yearly
  report that keeps its title."""
from __future__ import annotations

import difflib
from dataclasses import dataclass, field

from .ids import normalize_arxiv, normalize_doi
from .model import paper_date
from .util import normalize_label

LIKELY_TITLE = 0.92
POSSIBLE_TITLE = 0.85
LEVELS = ("same", "likely", "possible")
ID_KEYS = ("doi", "arxiv", "openalex", "s2", "zotero")


@dataclass
class Match:
    paper_id: str
    level: str
    reasons: list[str] = field(default_factory=list)
    title: str | None = None
    year: int | None = None
    authors: list[str] = field(default_factory=list)
    text_status: str | None = None

    def as_dict(self) -> dict:
        return {"paper_id": self.paper_id, "level": self.level, "reasons": self.reasons, "title": self.title,
                "year": self.year, "authors": self.authors[:4], "text_status": self.text_status}


def _norm_id(key: str, value: str) -> str:
    if key == "doi":
        return normalize_doi(value) or value.lower()
    if key == "arxiv":
        return normalize_arxiv(value) or value
    return value


def surnames(authors: list[str]) -> set[str]:
    out = set()
    for a in authors or []:
        a = a.strip()
        if not a:
            continue
        last = a.split(",", 1)[0] if "," in a else a.split()[-1]
        norm = normalize_label(last)
        if norm:
            out.add(norm)
    return out


def title_ratio(a: str, b: str) -> float:
    sm = difflib.SequenceMatcher(None, a, b)
    if sm.real_quick_ratio() < POSSIBLE_TITLE or sm.quick_ratio() < POSSIBLE_TITLE:
        return 0.0
    return sm.ratio()


class Library:
    """The papers of a knowledge base, indexed for scoring candidates."""

    def __init__(self, store=None):
        self.ids: dict[tuple[str, str], str] = {}
        self.hashes: dict[str, str] = {}
        self.records: dict[str, dict] = {}
        if store is not None:
            for _, fm, _ in store.papers():
                self.add(fm)

    def add(self, fm: dict) -> None:
        pid = fm["paper_id"]
        ids = fm.get("source_ids") or {}
        for k in ID_KEYS:
            if ids.get(k):
                self.ids[(k, _norm_id(k, ids[k]))] = pid
        for h in (ids.get("file_sha256"), (fm.get("extraction") or {}).get("text_hash")):
            if h:
                self.hashes[h] = pid
        self.records[pid] = {
            "title": fm.get("title"), "norm_title": normalize_label(fm.get("title") or ""), "year": fm.get("year"),
            "authors": fm.get("authors") or [], "surnames": surnames(fm.get("authors") or []),
            "text_status": (fm.get("extraction") or {}).get("status"),
        }

    def forget(self, pid: str) -> None:
        self.records.pop(pid, None)
        self.ids = {k: v for k, v in self.ids.items() if v != pid}
        self.hashes = {k: v for k, v in self.hashes.items() if v != pid}

    def _match(self, pid: str, level: str, reasons: list[str]) -> Match:
        r = self.records.get(pid) or {}
        return Match(pid, level, reasons, r.get("title"), r.get("year"), r.get("authors") or [], r.get("text_status"))

    def matches(self, ids: dict | None = None, title: str | None = None, authors: list[str] | None = None,
                year=None, hashes: list[str] | None = None, exclude: str | None = None) -> list[Match]:
        """Every paper that may be the candidate, best level first."""
        found: dict[str, Match] = {}

        def put(pid, level, reason):
            if pid == exclude:
                return
            m = found.get(pid)
            if m is None:
                found[pid] = self._match(pid, level, [reason])
                return
            if LEVELS.index(level) < LEVELS.index(m.level):
                m.level = level
            if reason not in m.reasons:
                m.reasons.append(reason)

        for k in ID_KEYS:
            v = (ids or {}).get(k)
            if v and (k, _norm_id(k, v)) in self.ids:
                put(self.ids[(k, _norm_id(k, v))], "same", f"same {k}")
        for h in hashes or []:
            if h and h in self.hashes:
                put(self.hashes[h], "same", "same file" if not str(h).startswith("sha256:") else "same text")
        norm = normalize_label(title or "")
        if norm and len(norm) >= 12:
            mine = surnames(authors or [])
            for pid, r in self.records.items():
                if pid == exclude or not r["norm_title"]:
                    continue
                ratio = 1.0 if r["norm_title"] == norm else title_ratio(norm, r["norm_title"])
                if ratio < POSSIBLE_TITLE:
                    continue
                shared = bool(mine & r["surnames"])
                pct = f"title {round(ratio * 100)}% similar"
                apart = bool(year and r["year"]) and abs(int(year) - int(r["year"])) > 1
                if ratio >= LIKELY_TITLE and (shared or not mine or not r["surnames"]) and not apart:
                    put(pid, "likely", pct + (", shared author" if shared else ""))
                elif apart:
                    put(pid, "possible", f"{pct}, but {r['year']} and {year}")
                else:
                    put(pid, "possible", pct)
        return sorted(found.values(), key=lambda m: (LEVELS.index(m.level), m.paper_id))


def scan(store) -> list[dict]:
    """Every pair of papers in the library at `likely` or `same`, and the
    `possible` ones, each pair once."""
    lib = Library(store)
    seen, out = set(), []
    for _, fm, _ in store.papers():
        pid = fm["paper_id"]
        ids = fm.get("source_ids") or {}
        hashes = [ids.get("file_sha256"), (fm.get("extraction") or {}).get("text_hash")]
        for m in lib.matches(ids, fm.get("title"), fm.get("authors") or [], fm.get("year"), hashes, exclude=pid):
            pair = tuple(sorted((pid, m.paper_id)))
            if pair in seen:
                continue
            seen.add(pair)
            out.append({"a": pair[0], "b": pair[1], "level": m.level, "reasons": m.reasons})
    return sorted(out, key=lambda p: (LEVELS.index(p["level"]), p["a"], p["b"]))


def keeper(store, a: str, b: str) -> tuple[str, str]:
    """(keep, drop) for a pair: the record with more of the work done, then
    the older one."""
    def weight(pid):
        fm, _ = store.doc(store.paper_rel(pid))
        ex = fm.get("extraction") or {}
        return (bool(fm.get("human_reviewed")), ex.get("status") == "full", bool((ex.get("stages") or {}).get("card")),
                len(fm.get("claims") or []))

    def added(pid):
        return paper_date(store.doc(store.paper_rel(pid))[0]) or "9999"
    wa, wb = weight(a), weight(b)
    if wa != wb:
        return (a, b) if wa > wb else (b, a)
    return (a, b) if (added(a), a) <= (added(b), b) else (b, a)


def file_proposals(store, pairs: list[dict], levels=("same", "likely")) -> list[str]:
    from .proposals import file_proposal
    filed = []
    for p in pairs:
        if p["level"] not in levels:
            continue
        keep, drop = keeper(store, p["a"], p["b"])
        kfm, _ = store.doc(store.paper_rel(keep))
        dfm, _ = store.doc(store.paper_rel(drop))
        prop = file_proposal(
            store, "dedupe-papers",
            summary=f"{drop} may duplicate {keep}",
            rationale=f"{p['level'].capitalize()} duplicate: {'; '.join(p['reasons'])}. Approving merges {drop} into {keep}, "
                      "which keeps the record with more extracted work.",
            evidence=[{"paper_id": keep, "quote": kfm.get("title")}, {"paper_id": drop, "quote": dfm.get("title")}],
            patch={"keep": keep, "drop": drop}, created_by="dedupe",
        )
        if (prop.get("decision") or {}).get("outcome") != "rejected":
            filed.append(prop["id"])
    return filed
