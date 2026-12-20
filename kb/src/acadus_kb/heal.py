"""`acadus-kb heal`: give a paper without full text another source, then
run the pipeline for that paper alone.

A source is a retry of the ladder, a PDF, pasted text, a DOI, an arXiv id,
or a PDF URL. Before anything is written, a supplied source is checked
against the rest of the library: a PDF, text, or id that already belongs to
another paper stops the heal and files a dedupe proposal instead, so two
records never end up sharing one text."""
from __future__ import annotations

from pathlib import Path

from .acquire import load_attempts
from .dedupe import Library, file_proposals
from .ids import normalize_arxiv, normalize_doi
from .intake import file_sha, stash_pdf
from .kb import KBError, Lock, Store
from .records import update_paper
from .render import Labels
from .util import sha256_text

MIN_PASTED_CHARS = 200


def _duplicate(store, pid: str, other: str, why: str) -> dict:
    filed = file_proposals(store, [{"a": pid, "b": other, "level": "same", "reasons": [why]}])
    return {"status": "duplicate", "paper_id": pid, "duplicate_of": other, "reason": f"{why}: already {other}",
            "proposals": filed}


def prepare(kb, pid: str, pdf: str | None = None, text: str | None = None, doi: str | None = None,
            arxiv: str | None = None, url: str | None = None) -> dict:
    """Attaches the supplied sources to the record and its caches. Returns
    {"status": "ready"} or {"status": "duplicate", ...}."""
    with Lock(kb, f"heal {pid}"):
        store = Store(kb)
        rel = store.paper_rel(pid)
        if rel is None:
            raise KBError(f"no paper {pid!r}")
        fm, _ = store.doc(rel)
        if fm.get("human_reviewed"):
            raise KBError(f"{pid} is human_reviewed, so the pipeline may not change it; set human_reviewed: false "
                          "in its frontmatter first")
        lib = Library(store)
        ids: dict[str, str] = {}
        if doi:
            ids["doi"] = normalize_doi(doi) or ""
            if not ids["doi"]:
                raise KBError(f"not a DOI: {doi!r}")
        if arxiv:
            ids["arxiv"] = normalize_arxiv(arxiv) or ""
            if not ids["arxiv"]:
                raise KBError(f"not an arXiv id: {arxiv!r}")
        hashes, sha, pasted = [], None, None
        if pdf:
            path = Path(pdf).expanduser()
            if not path.is_file() or path.suffix.lower() != ".pdf":
                raise KBError(f"not a PDF file: {pdf}")
            sha = file_sha(path)
            hashes.append(sha)
        if text is not None:
            pasted = text.strip()
            if len(pasted) < MIN_PASTED_CHARS:
                raise KBError(f"the pasted text is {len(pasted)} characters; paste the paper's text, not a fragment")
            pasted += "\n"
            hashes.append(sha256_text(pasted))
        for m in lib.matches(ids=ids, hashes=hashes, exclude=pid):
            res = _duplicate(store, pid, m.paper_id, m.reasons[0])
            store.commit()
            return res
        if sha:
            stash_pdf(kb, Path(pdf).expanduser())
        kb.meta_cache.mkdir(parents=True, exist_ok=True)
        if pasted is not None:
            (kb.meta_cache / f"{pid}.pasted.md").write_text(pasted, encoding="utf-8")
        if url:
            (kb.meta_cache / f"{pid}.pdf-url").write_text(url.strip(), encoding="utf-8")

        def mutate(f):
            src = dict(f.get("source_ids") or {})
            src.update(ids)
            if sha:
                src["file_sha256"] = sha
            f["source_ids"] = dict(sorted(src.items()))
            if url and not f.get("url"):
                f["url"] = url.strip()
        update_paper(store, pid, mutate, Labels.from_store(store))
        store.commit()
    return {"status": "ready"}


def heal(kb, pid: str, pdf: str | None = None, text: str | None = None, doi: str | None = None,
         arxiv: str | None = None, url: str | None = None, budget_usd: float | None = None, offline: bool = False,
         provider=None) -> dict:
    from .pipeline import sync
    prep = prepare(kb, pid, pdf=pdf, text=text, doi=doi, arxiv=arxiv, url=url)
    if prep["status"] != "ready":
        return prep
    res = sync(kb, only={pid}, include_sources=False, extra_candidates=[], retry_failed={pid}, delta_also={pid},
               budget_usd=budget_usd, offline=offline, provider=provider, command=f"heal {pid}")
    store = Store(kb)
    rel = store.paper_rel(pid)
    if rel is None:
        merged = next((m["kept"] for m in res.get("merged_duplicates") or [] if m.get("dropped") == pid), None)
        return {**res, "paper_id": pid, "merged_into": merged}
    fm, _ = store.doc(rel)
    ex = fm.get("extraction") or {}
    return {**res, "paper_id": pid, "text": {"status": ex.get("status"), "source": ex.get("text_source")},
            "carded": bool((ex.get("stages") or {}).get("card")), "attempts": (load_attempts(kb, pid) or {}).get("attempts")}


def needs_healing(kb, store=None) -> list[dict]:
    """Papers whose text is abstract-only or failed, with the last attempt log."""
    store = store or Store(kb)
    out = []
    for _, fm, _ in store.papers():
        ex = fm.get("extraction") or {}
        if ex.get("status") in ("abstract-only", "failed") and not fm.get("human_reviewed"):
            out.append({"paper_id": fm["paper_id"], "title": fm.get("title"), "status": ex.get("status"),
                        "source": ex.get("text_source"), "attempts": (load_attempts(kb, fm["paper_id"]) or {}).get("attempts")})
    return out


def card_estimate(kb) -> float:
    """What one card is likely to cost: the median of the cards this
    knowledge base already paid for, or the calibrated list-price estimate."""
    from .kb import load_run_logs
    from .llm import calibration, estimate_cost
    from .plan import TYPICAL_PAPER_CHARS
    costs = sorted(c["total_cost_usd"] for r in load_run_logs(kb) for c in r.get("calls") or []
                   if c.get("stage") == "card" and c.get("ok") and c.get("total_cost_usd"))
    if costs:
        return round(costs[len(costs) // 2], 4)
    return round(estimate_cost(kb, "card", "x" * TYPICAL_PAPER_CHARS) * (calibration(kb) or 1.0), 4)
