"""Acquire: the text ladder into .acadus-kb/cache/text/<sha>.md.

1. A local PDF (inbox, Zotero attachment, or one supplied to `heal`) via
   pymupdf4llm.
2. Text pasted into `heal`, kept in the meta cache.
3. Zotero's own full-text cache.
4. arXiv PDF when an arXiv id is known.
5. Unpaywall's open-access location when a DOI is known.
6. A PDF URL from the source or from `heal --url`.
7. Publisher PDF through a configured proxy.
8. Abstract only, from the record or Crossref, OpenAlex, or Semantic Scholar.

Every rung tried is logged with its outcome in
.acadus-kb/cache/meta/<paper_id>.acquire.json, which the paper page shows.
"""
from __future__ import annotations

import json
import tempfile
from pathlib import Path

from . import metadata, pdf
from .records import update_paper, Frozen
from .util import dump_json, hex_hash, now_utc, sha256_text

CODE_VERSION = "acquire-2"
MIN_FULL_CHARS = 2000


def text_path(kb, text_hash: str) -> Path:
    return kb.text_cache / f"{text_hash.split(':', 1)[1]}.md"


def pages_path(kb, text_hash: str) -> Path:
    return kb.text_cache / f"{text_hash.split(':', 1)[1]}.pages.json"


def load_text(kb, fm: dict) -> str | None:
    th = (fm.get("extraction") or {}).get("text_hash")
    if not th:
        return None
    p = text_path(kb, th)
    return p.read_text(encoding="utf-8") if p.exists() else None


def load_page_map(kb, fm: dict):
    th = (fm.get("extraction") or {}).get("text_hash")
    if not th:
        return None
    p = pages_path(kb, th)
    return json.loads(p.read_text()) if p.exists() else None


def acquire_key(kb, fm: dict) -> str:
    ids = fm.get("source_ids") or {}
    pid = fm["paper_id"]
    supplied = "".join(str(int((kb.meta_cache / f"{pid}.{ext}").exists())) for ext in ("pasted.md", "pdf-url"))
    return hex_hash(CODE_VERSION, ids.get("file_sha256") or "", ids.get("arxiv") or "", ids.get("doi") or "",
                    kb.config.get("acquire.publisher_proxy") or "", str(bool(fm.get("abstract"))), supplied, n=12)


def needs_acquire(kb, fm: dict, retry: bool = False) -> str | None:
    """The reason this paper needs (re)acquiring, or None. `retry` asks
    again for every paper without full text, whatever the cache key says."""
    ex = fm.get("extraction") or {}
    if fm.get("human_reviewed"):
        return None
    if ex.get("status") in (None, "pending"):
        return "new"
    if ex.get("text_hash") and not text_path(kb, ex["text_hash"]).exists():
        return "cache-missing"
    if ex.get("status") in ("abstract-only", "failed"):
        if retry:
            return "retry"
        stage = (ex.get("stages") or {}).get("acquire") or {}
        if stage.get("input") != acquire_key(kb, fm):
            return "new-source"
    return None


def attempts_path(kb, pid: str) -> Path:
    return kb.meta_cache / f"{pid}.acquire.json"


def load_attempts(kb, pid: str) -> dict | None:
    p = attempts_path(kb, pid)
    try:
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
    except ValueError:
        return None


def _from_pdf_bytes(blob: bytes):
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as f:
        f.write(blob)
        tmp = Path(f.name)
    try:
        return pdf.to_markdown(tmp)
    finally:
        tmp.unlink(missing_ok=True)


def _abstract_text(fm: dict, abstract: str) -> str:
    return f"# {fm.get('title') or 'Untitled'}\n\n## Abstract\n\n{abstract.strip()}\n"


def fetch_text(kb, fm: dict, net, attempts: list | None = None) -> tuple[str | None, list | None, str, str]:
    """Runs the ladder. Returns (text, page_map, text_source, status) and
    appends one {source, outcome, detail} per rung to `attempts`."""
    log = attempts if attempts is not None else []
    ids = fm.get("source_ids") or {}
    pid = fm["paper_id"]
    online = net is not None and not net.offline

    def tried(source, outcome, detail=""):
        log.append({"source": source, "outcome": outcome, "detail": detail})

    stashed = kb.meta_cache / f"{pid}.metadata-warnings.json"
    if stashed.exists():
        try:
            for w in json.loads(stashed.read_text(encoding="utf-8")):
                tried("metadata", "warning", w)
        except ValueError:
            pass

    def parse_blob(source, blob, where):
        if not blob:
            tried(source, "failed", f"no PDF at {where}")
            return None
        parsed = _from_pdf_bytes(blob)
        if not parsed:
            tried(source, "failed", f"{where} did not parse as a PDF with text")
        return parsed

    if ids.get("file_sha256"):
        local = kb.pdf_cache / f"{ids['file_sha256']}.pdf"
        if not local.exists():
            tried("local-pdf", "failed", "the PDF is not in .acadus-kb/cache/pdf/; drop it in again")
        else:
            parsed = pdf.to_markdown(local)
            if parsed:
                tried("local-pdf", "ok")
                return parsed[0], parsed[1], "local-pdf", "full"
            tried("local-pdf", "failed", "the PDF has no extractable text (a scan?) or pymupdf4llm is missing")
    pasted = kb.meta_cache / f"{pid}.pasted.md"
    if pasted.exists():
        text = pasted.read_text(encoding="utf-8")
        tried("pasted", "ok")
        return text, None, "pasted", "full" if len(text) >= MIN_FULL_CHARS else "abstract-only"
    zft = kb.meta_cache / f"{pid}.zotero-fulltext.txt"
    if zft.exists() and zft.stat().st_size > MIN_FULL_CHARS:
        tried("zotero-fulltext", "ok")
        return zft.read_text(encoding="utf-8"), None, "zotero-fulltext", "full"
    if not online:
        tried("network", "skipped", "offline; arXiv, Unpaywall, URLs, and the publisher proxy were not tried")
    if online and ids.get("arxiv"):
        parsed = parse_blob("arxiv", net.get_pdf(f"https://arxiv.org/pdf/{ids['arxiv']}"), f"arXiv {ids['arxiv']}")
        if parsed:
            tried("arxiv", "ok")
            return parsed[0], parsed[1], "arxiv", "full"
    if online and ids.get("doi") and kb.config.get("acquire.unpaywall"):
        url = metadata.unpaywall_pdf(net, ids["doi"])
        if not url:
            tried("unpaywall", "failed", "no open-access copy listed" + ("" if kb.config.get("sources.email")
                                                                           else "; sources.email is not set"))
        else:
            parsed = parse_blob("unpaywall", net.get_pdf(url), url)
            if parsed:
                tried("unpaywall", "ok")
                return parsed[0], parsed[1], "unpaywall", "full"
    hint = kb.meta_cache / f"{pid}.pdf-url"
    if online and hint.exists() and hint.read_text().strip():
        url = hint.read_text().strip()
        parsed = parse_blob("url", net.get_pdf(url), url)
        if parsed:
            tried("url", "ok")
            return parsed[0], parsed[1], "url", "full"
    proxy = kb.config.get("acquire.publisher_proxy")
    if online and proxy and (ids.get("doi") or fm.get("url")):
        target = f"https://doi.org/{ids['doi']}" if ids.get("doi") else fm["url"]
        url = proxy.format(doi=ids.get("doi") or "", url=target)
        parsed = parse_blob("publisher", net.get_pdf(url, headers=kb.config.get("acquire.publisher_headers") or {}),
                            "the publisher proxy")
        if parsed:
            tried("publisher", "ok")
            return parsed[0], parsed[1], "publisher", "full"
    elif online and not proxy:
        tried("publisher", "skipped", "acquire.publisher_proxy is not configured")
    abstract = fm.get("abstract")
    if not abstract and online:
        meta = metadata.lookup(net, ids, title=fm.get("title"), year=fm.get("year"), authors=fm.get("authors"))
        for w in meta.get("warnings") or []:
            tried("metadata", "warning", w)
        abstract = meta.get("abstract")
    if abstract:
        tried("abstract-only", "ok", "only the abstract was found")
        return _abstract_text(fm, abstract), None, "abstract-only", "abstract-only"
    tried("abstract-only", "failed", "no abstract in the record or the metadata services")
    return None, None, "none", "failed"


def acquire_paper(kb, store, pid: str, net, labels) -> dict:
    rel = store.paper_rel(pid)
    fm, _ = store.doc(rel)
    attempts: list[dict] = []
    text, page_map, source, status = fetch_text(kb, fm, net, attempts)
    kb.meta_cache.mkdir(parents=True, exist_ok=True)
    attempts_path(kb, pid).write_text(dump_json({"at": now_utc(), "status": status, "source": source,
                                                 "attempts": attempts,
                                                 "warnings": [a["detail"] for a in attempts
                                                              if a["outcome"] == "warning"]}), encoding="utf-8")
    text_hash = sha256_text(text) if text else None
    if text:
        kb.text_cache.mkdir(parents=True, exist_ok=True)
        text_path(kb, text_hash).write_text(text, encoding="utf-8")
        if page_map:
            pages_path(kb, text_hash).write_text(json.dumps(page_map), encoding="utf-8")
    key = acquire_key(kb, fm)

    def mutate(f):
        ex = f.setdefault("extraction", {})
        old_status = ex.get("status")
        # A failed re-acquire never downgrades text the paper already had.
        if status == "failed" and old_status in ("full", "abstract-only") and ex.get("text_hash"):
            ex.setdefault("stages", {})["acquire"] = {"version": CODE_VERSION, "at": now_utc(), "input": key}
            return
        if status == "abstract-only" and old_status == "full" and ex.get("text_hash") \
                and (text_path(kb, ex["text_hash"]).exists() or ex.get("text_source") == "contributed"):
            # A contributed card rests on the contributor's full text; an abstract does not replace it.
            ex.setdefault("stages", {})["acquire"] = {"version": CODE_VERSION, "at": now_utc(), "input": key}
            return
        ex["status"] = status
        ex["text_source"] = source
        ex["text_hash"] = text_hash
        ex.setdefault("stages", {})["acquire"] = {"version": CODE_VERSION, "at": now_utc(), "input": key}

    try:
        update_paper(store, pid, mutate, labels)
    except Frozen:
        return {"paper_id": pid, "status": "frozen"}
    return {"paper_id": pid, "status": status, "text_source": source, "text_hash": text_hash}


def dedupe_by_text(store, pid: str) -> str | None:
    """Ladder step 5: the same text under two records. Returns the id of an
    older record with the same text hash, if any."""
    fm, _ = store.doc(store.paper_rel(pid))
    th = (fm.get("extraction") or {}).get("text_hash")
    if not th or (fm.get("extraction") or {}).get("status") != "full":
        return None
    for other_rel in store.list("papers"):
        ofm, _ = store.doc(other_rel)
        if ofm["paper_id"] != pid and (ofm.get("extraction") or {}).get("text_hash") == th:
            return ofm["paper_id"]
    return None
