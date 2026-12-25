"""The `folder` source: PDFs and .bib files dropped in inbox/."""
from __future__ import annotations

from pathlib import Path

from ..pdf import guess_metadata
from . import Candidate


def candidate_from_pdf(path: Path, consume: bool = True) -> Candidate:
    meta = guess_metadata(path)
    ids = {k: meta[k] for k in ("doi", "arxiv") if meta.get(k)}
    return Candidate(
        source="folder", origin=str(path), title=meta.get("title") or path.stem.replace("_", " "),
        authors=meta.get("authors") or [], year=meta.get("year"), source_ids=ids, pdf_path=path,
        consume=[path] if consume else [], metadata_guessed=not ids, title_from_pdf=True,
    )


def discover(kb) -> list[Candidate]:
    from .bibtex import candidates_from_bib

    inbox = kb.root / "inbox"
    if not inbox.exists():
        return []
    out: list[Candidate] = []
    for path in sorted(inbox.rglob("*")):
        if not path.is_file() or path.name.startswith("."):
            continue
        if path.suffix.lower() == ".pdf":
            out.append(candidate_from_pdf(path))
        elif path.suffix.lower() == ".bib":
            out.extend(candidates_from_bib(path, consume=True, config=kb.config))
    return out
