"""PDF to Markdown via pymupdf4llm, keeping section headings and a page map
(character offset to page number) so evidence locations can say `p. 7`."""
from __future__ import annotations

import contextlib
import io
import os
import re
import sys
from pathlib import Path

from .ids import find_arxiv, find_doi


LAST_ERROR: list[str | None] = [None]


@contextlib.contextmanager
def _silenced():
    """pymupdf4llm and its OCR backend print banners at the file-descriptor
    level, which would corrupt the one-JSON-line output contract."""
    sys.stdout.flush()
    sys.stderr.flush()
    saved = os.dup(1), os.dup(2)
    null = os.open(os.devnull, os.O_WRONLY)
    try:
        os.dup2(null, 1)
        os.dup2(null, 2)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            yield
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
        os.dup2(saved[0], 1)
        os.dup2(saved[1], 2)
        for fd in (*saved, null):
            os.close(fd)


def to_markdown(path: Path) -> tuple[str, list[list[int]]] | None:
    """Returns (markdown, page_map) where page_map is [[offset, page], ...]."""
    try:
        with _silenced():
            import pymupdf
            import pymupdf4llm
            # pymupdf keeps the sys.stdout it saw at import; route its
            # messages to a sink of our own instead.
            pymupdf.set_messages(path=os.devnull)
            chunks = pymupdf4llm.to_markdown(str(path), page_chunks=True, show_progress=False)
    except ImportError as e:
        LAST_ERROR[0] = repr(e)
        return None
    except Exception as e:
        LAST_ERROR[0] = repr(e)
        return None
    parts, page_map, offset = [], [], 0
    for i, chunk in enumerate(chunks):
        text = chunk.get("text", "") if isinstance(chunk, dict) else str(chunk)
        page = (chunk.get("metadata") or {}).get("page", i + 1) if isinstance(chunk, dict) else i + 1
        page_map.append([offset, int(page) if str(page).isdigit() else i + 1])
        parts.append(text)
        offset += len(text) + 2
    md = "\n\n".join(parts)
    return (md, page_map) if md.strip() else None


def first_pages_text(path: Path, pages: int = 2) -> str:
    try:
        import pymupdf
    except ImportError:
        try:
            import fitz as pymupdf
        except ImportError:
            return ""
    try:
        with pymupdf.open(str(path)) as doc:
            return "\n".join(doc[i].get_text() for i in range(min(pages, len(doc))))
    except Exception:
        return ""


def guess_metadata(path: Path) -> dict:
    """What a PDF says about itself: embedded DOI or arXiv id on the first
    page, the document info title, and the largest-font line on page one."""
    out = {"title": None, "authors": [], "year": None, "doi": None, "arxiv": None}
    text = first_pages_text(path, pages=1)
    out["doi"] = find_doi(text)
    out["arxiv"] = find_arxiv(text)
    try:
        import pymupdf
    except ImportError:
        return out
    try:
        with pymupdf.open(str(path)) as doc:
            info_title = (doc.metadata or {}).get("title") or ""
            info_author = (doc.metadata or {}).get("author") or ""
            if info_author and not re.search(r"^(unknown|admin|user|author)$", info_author.strip(), re.I):
                out["authors"] = [a.strip() for a in re.split(r";|\band\b|,(?=\s*[A-Z][a-z]+\s+[A-Z])", info_author) if a.strip()]
            if info_title and len(info_title) > 8 and not re.search(r"\.(docx?|pdf|tex|dvi|ps)$|^untitled|^microsoft", info_title, re.I):
                out["title"] = info_title.strip()
            if not out["title"] and len(doc):
                spans = []
                for block in doc[0].get_text("dict").get("blocks", []):
                    for line in block.get("lines", []):
                        line_text = " ".join(s["text"] for s in line.get("spans", [])).strip()
                        sizes = [s["size"] for s in line.get("spans", []) if s["text"].strip()]
                        if line_text and sizes and not re.match(r"arXiv:\d", line_text):     # the stamp in the margin
                            spans.append((max(sizes), line["bbox"][1], line_text))
                if spans:
                    biggest = max(s[0] for s in spans)
                    lines = [t for size, _, t in sorted(spans, key=lambda s: s[1]) if size >= biggest - 0.5]
                    title = " ".join(lines).strip()
                    if 8 <= len(title) <= 300:
                        out["title"] = title
            m = re.search(r"\b(19[89]\d|20[0-4]\d)\b", text)
            out["year"] = int(m.group(1)) if m else None
    except Exception:
        pass
    return out
