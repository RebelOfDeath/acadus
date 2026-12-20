"""Identifiers: paper ids, external id normalization, claim ids."""
from __future__ import annotations

import re

from .util import normalize_label, short_hash

STOPWORDS = {
    "a", "an", "the", "of", "for", "on", "in", "and", "to", "with",
    "using", "towards", "study", "into", "from", "at", "is",
}

DOI_RE = re.compile(r"\b(10\.\d{4,9}/[^\s\"'<>]+)", re.IGNORECASE)
ARXIV_NEW_RE = re.compile(r"(?<![\d.])(\d{4}\.\d{4,5})(v\d+)?(?![\d])")
ARXIV_OLD_RE = re.compile(r"\b([a-z\-]+(?:\.[A-Z]{2})?/\d{7})(v\d+)?\b")
PAPER_ID_RE = re.compile(r"^[a-z0-9]+-[a-z0-9]{6}$")
CLAIM_ID_RE = re.compile(r"^([a-z0-9]+-[a-z0-9]{6})#c(\d+)$")


def normalize_doi(doi: str | None) -> str | None:
    if not doi:
        return None
    doi = doi.strip()
    doi = re.sub(r"^(https?://)?(dx\.)?doi\.org/", "", doi, flags=re.IGNORECASE)
    doi = re.sub(r"^doi:\s*", "", doi, flags=re.IGNORECASE)
    doi = doi.rstrip(".,;)]}").lower()
    return doi if doi.startswith("10.") else None


def normalize_arxiv(arxiv: str | None) -> str | None:
    if not arxiv:
        return None
    arxiv = arxiv.strip()
    arxiv = re.sub(r"^(https?://)?(www\.)?(export\.)?arxiv\.org/(abs|pdf)/", "", arxiv, flags=re.IGNORECASE)
    arxiv = re.sub(r"^arxiv:\s*", "", arxiv, flags=re.IGNORECASE)
    arxiv = re.sub(r"\.pdf$", "", arxiv)
    m = ARXIV_NEW_RE.fullmatch(arxiv) or ARXIV_OLD_RE.fullmatch(arxiv)
    return m.group(1) if m else None


def find_doi(text: str) -> str | None:
    m = DOI_RE.search(text or "")
    return normalize_doi(m.group(1)) if m else None


def find_arxiv(text: str) -> str | None:
    m = re.search(r"arxiv[:\s/]*(?:abs/)?(\d{4}\.\d{4,5})(v\d+)?", text or "", re.IGNORECASE)
    return m.group(1) if m else None


def _slug_word(word: str) -> str:
    return re.sub(r"[^a-z0-9]", "", word.lower())


def strongest_id(source_ids: dict, title: str) -> str:
    """The hash input for paper_id: DOI, else arXiv id, else normalized title,
    so the same paper from two sources yields the same id."""
    if source_ids.get("doi"):
        return "doi:" + normalize_doi(source_ids["doi"])
    if source_ids.get("arxiv"):
        return "arxiv:" + normalize_arxiv(source_ids["arxiv"])
    return "title:" + normalize_label(title)


def derive_paper_id(authors: list[str], year: int | None, title: str, source_ids: dict) -> str:
    """emit.derive_citation_key's scheme: surname + year + two significant
    title words + a 6-char suffix, here a hash of the strongest external id."""
    from .util import first_author_surname
    last = _slug_word(first_author_surname(authors)) or "unknown"
    year_part = str(year) if year else "nd"
    words = re.findall(r"[a-zA-Z0-9]+", (title or "").lower())
    significant = [w for w in words if w not in STOPWORDS][:2]
    title_part = "".join(_slug_word(w) for w in significant) or "paper"
    return f"{last}{year_part}{title_part}-{short_hash(strongest_id(source_ids, title))}"


def claim_id(paper_id: str, n: int) -> str:
    return f"{paper_id}#c{n}"


def parse_claim_id(cid: str) -> tuple[str, int] | None:
    m = CLAIM_ID_RE.match(cid or "")
    return (m.group(1), int(m.group(2))) if m else None


def paper_id_pattern() -> re.Pattern:
    """Finds paper ids and claim ids inside model-written prose."""
    return re.compile(r"\b([a-z][a-z0-9]*\d{4}[a-z0-9]*-[a-z0-9]{6}|[a-z][a-z0-9]*nd[a-z0-9]*-[a-z0-9]{6})(#c\d+)?\b")
