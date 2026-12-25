"""Source adapters. Each exposes `discover()`, which yields
Candidate records carrying whatever metadata the source has."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

from ..ids import normalize_arxiv, normalize_doi


@dataclass
class Candidate:
    source: str
    origin: str
    title: str | None = None
    authors: list[str] = field(default_factory=list)
    year: int | None = None
    venue: str | None = None
    abstract: str | None = None
    url: str | None = None
    source_ids: dict = field(default_factory=dict)
    pdf_path: Path | None = None
    pdf_url: str | None = None
    fulltext: str | None = None
    reading_status: str | None = None
    tags: list[str] = field(default_factory=list)
    consume: list[Path] = field(default_factory=list)
    metadata_guessed: bool = False
    title_from_pdf: bool = False       # title, authors, and year were read off a PDF and nothing has confirmed them
    decision: str | None = None
    enriched: bool = False
    arxiv_version: str | None = None   # the `v3` of `2401.00001v3`, which `source_ids` leaves out
    warnings: list[str] = field(default_factory=list)   # enrichment records dropped by the identity guard

    def ids(self) -> dict:
        return {k: v for k, v in self.source_ids.items() if v}


def classify_argument(arg: str) -> tuple[str, str]:
    """Maps an `acadus-kb add` argument to (kind, value): pdf, bib, doi, arxiv, url, or list."""
    p = Path(arg).expanduser()
    if p.exists():
        if p.suffix.lower() == ".pdf":
            return "pdf", str(p.resolve())
        if p.suffix.lower() == ".bib":
            return "bib", str(p.resolve())
        if p.suffix.lower() in (".txt", ".list"):
            return "list", str(p.resolve())
        if p.is_dir():
            return "dir", str(p.resolve())
    doi = normalize_doi(arg)
    if doi:
        if doi.startswith("10.48550/arxiv."):
            return "arxiv", normalize_arxiv(doi.split("arxiv.", 1)[1])
        return "doi", doi
    arx = normalize_arxiv(arg)
    if arx:
        return "arxiv", arx
    if re.match(r"^https?://", arg):
        return "url", arg
    raise ValueError(f"cannot tell what {arg!r} is: expected a PDF, a .bib file, a DOI, an arXiv id, or a URL")


def candidates_from_arguments(args: list[str]) -> list[Candidate]:
    from .bibtex import candidates_from_bib
    from .folder import candidate_from_pdf

    out: list[Candidate] = []
    for arg in args:
        kind, value = classify_argument(arg)
        if kind == "pdf":
            out.append(candidate_from_pdf(Path(value), consume=False))
        elif kind == "bib":
            out.extend(candidates_from_bib(Path(value), consume=False))
        elif kind == "dir":
            for pdf in sorted(Path(value).rglob("*.pdf")):
                out.append(candidate_from_pdf(pdf, consume=False))
        elif kind == "list":
            lines = [ln.strip() for ln in Path(value).read_text(encoding="utf-8").splitlines()]
            out.extend(candidates_from_arguments([ln for ln in lines if ln and not ln.startswith("#")]))
        elif kind == "doi":
            out.append(Candidate(source="doi", origin=value, source_ids={"doi": value}))
        elif kind == "arxiv":
            m = re.search(r"(v\d+)\s*$", arg.strip(), re.IGNORECASE)
            out.append(Candidate(source="arxiv", origin=value, source_ids={"arxiv": value},
                                 arxiv_version=m.group(1).lower() if m else None))
        elif kind == "url":
            out.append(Candidate(source="url", origin=value, url=value, source_ids={"url": value}))
    return out
