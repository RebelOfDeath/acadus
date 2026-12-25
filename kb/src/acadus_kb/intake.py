"""Intake: candidates from every source, through the
deduplication ladder, into paper records."""
from __future__ import annotations

import hashlib
import json
import shutil
import tempfile
from pathlib import Path

from . import metadata
from .dedupe import Library, Match
from .ids import derive_paper_id
from .proposals import file_proposal
from .records import SCHEMA_VERSION, put_paper
from .render import Labels, initial_prose
from .sources import Candidate
from .util import first_author_surname, normalize_label, today

def title_key(title: str | None, authors: list[str], year) -> tuple | None:
    if not title:
        return None
    return (normalize_label(title), normalize_label(first_author_surname(authors)), year)


class DedupeIndex:
    """The ladder intake merges on without asking: an external id (DOI,
    arXiv, OpenAlex, S2, Zotero), normalized title plus first author surname
    plus year, then the file or text hash. Anything weaker is a question for
    the user (`dedupe.Library.matches`)."""

    def __init__(self, store):
        self.lib = Library(store)
        self.titles: dict[tuple, str] = {}
        for _, fm, _ in store.papers():
            self._title(fm)

    def _title(self, fm: dict) -> None:
        key = title_key(fm.get("title"), fm.get("authors") or [], fm.get("year"))
        if key:
            self.titles[key] = fm["paper_id"]

    def add(self, pid: str, fm: dict) -> None:
        self.lib.forget(pid)
        self.lib.add(fm)
        self._title(fm)

    def match(self, ids: dict, title: str | None, authors: list[str], year, file_hash: str | None = None):
        by_id = self.lib.matches(ids=ids)
        if by_id:
            return by_id[0].paper_id, by_id[0].reasons[0].removeprefix("same ")
        key = title_key(title, authors, year)
        if key and key in self.titles:
            return self.titles[key], "title"
        by_hash = self.lib.matches(hashes=[file_hash]) if file_hash else []
        if by_hash:
            return by_hash[0].paper_id, "hash"
        return None, None

    def near(self, title: str | None, authors: list[str], year, exclude: str | None = None) -> list[Match]:
        return [m for m in self.lib.matches(title=title, authors=authors, year=year, exclude=exclude)]


def file_sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def enrich(cand: Candidate, net) -> Candidate:
    """Fills a candidate's metadata from Crossref, arXiv, OpenAlex, and S2
    when it has an external id, and from the page when it is a URL."""
    if net is None or net.offline or cand.enriched:
        return cand
    cand.enriched = True
    if cand.source == "url" and cand.url:
        if cand.url.lower().endswith(".pdf") or "/pdf/" in cand.url:
            blob = net.get_pdf(cand.url)
            if blob:
                tmp = Path(tempfile.mkdtemp(prefix="acadus-url-")) / "download.pdf"
                tmp.write_bytes(blob)
                from .sources.folder import candidate_from_pdf
                pdf_cand = candidate_from_pdf(tmp, consume=False)
                pdf_cand.source, pdf_cand.origin, pdf_cand.url = "url", cand.origin, cand.url
                pdf_cand.source_ids = {**pdf_cand.source_ids, "url": cand.url}
                pdf_cand.decision, pdf_cand.enriched = cand.decision, True
                cand = pdf_cand
        else:
            page = metadata.page_meta(net, cand.url)
            cand = _apply_meta(cand, page)
            if page.get("pdf_url") and not cand.pdf_url:
                cand.pdf_url = page["pdf_url"]
    ids = cand.ids()
    if cand.title_from_pdf and cand.pdf_path and (ids.get("doi") or ids.get("arxiv")):
        # The online record beats what was read off the PDF. The title has to be on the first page, because
        # the id found there can belong to a paper that this one cites.
        meta = metadata.lookup(net, ids)
        if meta.get("title") and _on_first_page(meta["title"], cand.pdf_path):
            cand.warnings.extend(meta.get("warnings") or [])
            cand.title, cand.authors, cand.year, cand.title_from_pdf = None, [], None, False
            return _apply_meta(cand, meta)
    if ids.get("doi") or ids.get("arxiv"):
        need = not cand.title or not cand.authors or not cand.abstract or not cand.year or cand.metadata_guessed
        if need:
            known = not cand.metadata_guessed and cand.title
            meta = metadata.lookup(net, ids, title=cand.title if known else None, year=cand.year if known else None,
                                   authors=cand.authors if known else None)
            cand.warnings.extend(meta.get("warnings") or [])
            if meta.get("title") and cand.metadata_guessed and cand.pdf_path:
                from .pdf import first_pages_text
                page_one = normalize_label(first_pages_text(cand.pdf_path, pages=1))
                if normalize_label(meta["title"])[:60] not in page_one:
                    return cand
            if cand.metadata_guessed and meta.get("title"):
                cand.title, cand.year, cand.metadata_guessed = None, None, False
            cand = _apply_meta(cand, meta)
    return cand


def _on_first_page(title: str, pdf_path) -> bool:
    """Whether a PDF's first page shows this title. Spaces do not count, since a PDF breaks lines and words
    where it likes."""
    from .pdf import first_pages_text
    page = normalize_label(first_pages_text(pdf_path, pages=1)).replace(" ", "")
    key = normalize_label(title).replace(" ", "")[:60]
    return len(key) >= 8 and key in page


def _apply_meta(cand: Candidate, meta: dict) -> Candidate:
    cand.title = cand.title or meta.get("title")
    cand.authors = cand.authors or meta.get("authors") or []
    cand.year = cand.year or meta.get("year")
    cand.venue = cand.venue or meta.get("venue")
    cand.abstract = cand.abstract or meta.get("abstract")
    cand.url = cand.url or meta.get("url")
    cand.pdf_url = cand.pdf_url or meta.get("pdf_url")
    cand.source_ids = {**(meta.get("source_ids") or {}), **cand.ids()}
    return cand


def new_paper_fm(cand: Candidate, pid: str, ids: dict, shared: bool = False) -> dict:
    """A new record. In a shared KB it carries no `reading` block, only the
    date it was added; whoever asked for a reading status gets it in their
    overlay (see `intake`)."""
    personal_state = ({"added_at": today()} if shared else
                      {"reading": {"status": cand.reading_status or "unread", "added_at": today(), "read_at": None, "priority": None}})
    return {
        "schema_version": SCHEMA_VERSION, "paper_id": pid, "source_ids": dict(sorted(ids.items())),
        "title": cand.title or "Untitled", "authors": list(dict.fromkeys(cand.authors)), "affiliations": [],
        "year": cand.year, "venue": cand.venue, "url": cand.url or _default_url(ids),
        "abstract": cand.abstract, "tags": sorted(set(cand.tags)),
        **personal_state,
        "concepts": [], "challenges": [], "claims": [], "related_work": [], "mentions": [], "claim_links": [],
        "cites": [], "cited_by_count_external": None,
        "extraction": {"status": "pending", "text_source": None, "text_hash": None, "stages": {}},
        "human_reviewed": False,
    }


def _default_url(ids: dict) -> str | None:
    if ids.get("doi"):
        return f"https://doi.org/{ids['doi']}"
    if ids.get("arxiv"):
        return f"https://arxiv.org/abs/{ids['arxiv']}"
    return ids.get("url")


def stash_pdf(kb, path: Path) -> str:
    sha = file_sha(path)
    dest = kb.pdf_cache / f"{sha}.pdf"
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, dest)
    return sha


def warnings_path(kb, pid: str):
    return kb.meta_cache / f"{pid}.metadata-warnings.json"


def guessed_path(kb, pid: str):
    """Exists while a new paper's title, authors, and year are only a reading of its PDF. Its first card,
    made from the full text, replaces them."""
    return kb.meta_cache / f"{pid}.metadata-guessed"


def stash_extras(kb, pid: str, cand: Candidate) -> None:
    kb.meta_cache.mkdir(parents=True, exist_ok=True)
    if cand.warnings:
        # The acquire stage copies these into the paper's attempt log.
        known = []
        if warnings_path(kb, pid).exists():
            known = json.loads(warnings_path(kb, pid).read_text(encoding="utf-8"))
        warnings_path(kb, pid).write_text(json.dumps(list(dict.fromkeys(known + cand.warnings))), encoding="utf-8")
    if cand.fulltext:
        (kb.meta_cache / f"{pid}.zotero-fulltext.txt").write_text(cand.fulltext, encoding="utf-8")
    if cand.pdf_url:
        (kb.meta_cache / f"{pid}.pdf-url").write_text(cand.pdf_url, encoding="utf-8")


def intake(kb, store, candidates: list[Candidate], net, log=None) -> dict:
    """Candidates into records. A candidate's `decision` (set by `add` after
    asking about a possible duplicate) overrides the automatic choice:
    `skip`, `add`, or `attach:<paper_id>`."""
    from .lookups import prefetched
    net = prefetched(kb, net, [c for c in candidates if c.decision != "skip"])
    labels = Labels.from_store(store)
    index = DedupeIndex(store)
    result = {"new": [], "merged": [], "proposals": [], "skipped": [], "consumed": [], "origins": {}}
    shared = kb.is_shared
    if shared:
        # Reading statuses a source asked for (a .bib `readstatus`, `add --status`)
        # on papers it created; the pipeline puts them in a user's overlay.
        result["reading_requests"] = {}
    for cand in candidates:
        if cand.decision == "skip":
            result["skipped"].append({"origin": cand.origin, "reason": "skipped as a duplicate"})
            result["consumed"].extend(str(p) for p in cand.consume)
            continue
        try:
            cand = enrich(cand, net)
        except Exception as e:
            if log:
                log.event("enrich-failed", origin=cand.origin, error=str(e))
        ids = cand.ids()
        fsha = None
        if cand.pdf_path and Path(cand.pdf_path).exists():
            fsha = stash_pdf(kb, Path(cand.pdf_path))
            ids["file_sha256"] = fsha
        if not cand.title and not ids.get("doi") and not ids.get("arxiv"):
            result["skipped"].append({"origin": cand.origin, "reason": "no title and no external id"})
            continue
        attach = cand.decision[7:] if (cand.decision or "").startswith("attach:") else None
        if attach and store.paper_rel(attach) is not None:
            pid, step = attach, "user"
        else:
            pid, step = index.match(ids, cand.title, cand.authors, cand.year, fsha)
        if pid:
            if not _merge_into(store, pid, cand, ids, labels):
                result["skipped"].append({"origin": cand.origin, "paper_id": pid,
                                          "reason": f"matches {pid}, which is human_reviewed; nothing was attached"})
                continue
            stash_extras(kb, pid, cand)
            _note_warnings(result, pid, cand)
            index.add(pid, store.doc(store.paper_rel(pid))[0])
            result["merged"].append({"paper_id": pid, "by": step, "origin": cand.origin})
            result["consumed"].extend(str(p) for p in cand.consume)
            continue
        new_id = derive_paper_id(cand.authors, cand.year, cand.title or "", ids)
        n = 1
        while store.paper_rel(new_id) is not None:
            n += 1
            new_id = derive_paper_id(cand.authors, cand.year, cand.title or "", {**ids, "doi": f"{ids.get('doi', '')}#{n}"})
        fm = new_paper_fm(cand, new_id, ids, shared=shared)
        if shared and cand.reading_status and cand.reading_status != "unread":
            result["reading_requests"][new_id] = cand.reading_status
        near = [] if cand.decision == "add" else [m for m in index.near(cand.title, cand.authors, cand.year)
                                                  if m.level == "likely"]
        put_paper(store, fm, labels, initial_prose(cand.abstract))
        stash_extras(kb, new_id, cand)
        if cand.title_from_pdf:
            guessed_path(kb, new_id).write_text("", encoding="utf-8")
        _note_warnings(result, new_id, cand)
        index.add(new_id, fm)
        result["new"].append(new_id)
        result["origins"][new_id] = cand.origin   # lets a choice made on the Drop page find its paper
        result["consumed"].extend(str(p) for p in cand.consume)
        for m in near[:3]:
            p = file_proposal(
                store, "dedupe-papers",
                summary=f"{new_id} may duplicate {m.paper_id}",
                rationale=(f"Likely duplicate ({'; '.join(m.reasons)}): {m.title!r} ({m.year}) and {fm['title']!r} "
                           f"({fm['year']}). Approving merges {new_id} into {m.paper_id}."),
                evidence=[{"paper_id": m.paper_id, "quote": m.title}, {"paper_id": new_id, "quote": fm["title"]}],
                patch={"keep": m.paper_id, "drop": new_id}, created_by="intake",
            )
            result["proposals"].append(p["id"])
    return result


def _note_warnings(result: dict, pid: str, cand: Candidate) -> None:
    for w in cand.warnings:
        result.setdefault("metadata_warnings", []).append({"paper_id": pid, "origin": cand.origin, "warning": w})


def _merge_into(store, pid: str, cand: Candidate, ids: dict, labels: Labels) -> bool:
    """Adds what the candidate knows to an existing record. A new PDF
    replaces the file of a paper whose text is not yet full. False when
    the record is human_reviewed and nothing could be attached."""
    rel = store.paper_rel(pid)
    fm, _ = store.doc(rel)
    if fm.get("human_reviewed"):
        return False
    old = fm.get("source_ids") or {}
    merged = {**ids, **old}
    full = (fm.get("extraction") or {}).get("status") == "full"
    if ids.get("file_sha256") and old.get("file_sha256") != ids["file_sha256"] and not full:
        merged["file_sha256"] = ids["file_sha256"]
    fm["source_ids"] = dict(sorted(merged.items()))
    for key, value in (("title", cand.title), ("year", cand.year), ("venue", cand.venue),
                       ("abstract", cand.abstract), ("url", cand.url)):
        if value and not fm.get(key):
            fm[key] = value
    if cand.authors and not fm.get("authors"):
        fm["authors"] = list(dict.fromkeys(cand.authors))
    if cand.tags:
        fm["tags"] = sorted(set(fm.get("tags") or []) | set(cand.tags))
    put_paper(store, fm, labels)
    return True


def check_duplicates(kb, store, candidates: list[Candidate], net) -> list[dict]:
    """For `add` and the Drop page, before anything is written: each
    candidate (enriched once, so intake does not look it up again) with the
    papers it may duplicate."""
    from .lookups import prefetched
    net = prefetched(kb, net, candidates)
    index = DedupeIndex(store)
    out = []
    for cand in candidates:
        try:
            cand = enrich(cand, net)
        except Exception:
            pass
        ids = cand.ids()
        fsha = file_sha(Path(cand.pdf_path)) if cand.pdf_path and Path(cand.pdf_path).exists() else None
        auto, step = index.match(ids, cand.title, cand.authors, cand.year, fsha)
        matches = index.lib.matches(ids=ids, title=cand.title, authors=cand.authors, year=cand.year,
                                    hashes=[fsha] if fsha else [])
        out.append({"candidate": cand, "origin": cand.origin, "title": cand.title, "year": cand.year,
                    "authors": cand.authors[:4], "merges_into": auto, "merge_reason": step,
                    "matches": [m.as_dict() for m in matches]})
    return out


def consume_inbox(kb, paths: list[str]) -> list[str]:
    """Empties processed inbox files, only ever inside inbox/."""
    inbox = (kb.root / "inbox").resolve()
    removed = []
    for p in dict.fromkeys(paths):
        path = Path(p).resolve()
        if inbox in path.parents and path.exists():
            path.unlink()
            removed.append(str(path.relative_to(kb.root)))
    return removed
