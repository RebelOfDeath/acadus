"""The compiled PDF, read with PyMuPDF. The file is untrusted input: its size,
its number of pages and the time spent on it are bounded, and nothing in it is
executed."""
from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from pathlib import Path

import pymupdf

MAX_PDF_BYTES = 100 * 1024 * 1024
MAX_PAGES = 300
TIME_BUDGET_S = 90.0
MAX_LINES_PER_PAGE = 4000
MAX_PAGE_PT = 5000          # a larger page is not rendered


class Unreadable(Exception):
    """Why the PDF cannot be measured, as a sentence for the report."""


@dataclass
class Span:
    x0: float
    y0: float
    x1: float
    y1: float
    text: str
    size: float
    bold: bool


@dataclass
class TextLine:
    page: int            # from 1
    spans: list[Span]

    @property
    def text(self) -> str:
        return "".join(s.text for s in self.spans).strip()

    @property
    def box(self) -> tuple[float, float, float, float]:
        return (min(s.x0 for s in self.spans), min(s.y0 for s in self.spans),
                max(s.x1 for s in self.spans), max(s.y1 for s in self.spans))

    @property
    def size(self) -> float:
        return max(s.size for s in self.spans)


@dataclass
class Page:
    number: int
    width: float
    height: float
    lines: list[TextLine] = field(default_factory=list)
    images: list[tuple] = field(default_factory=list)
    links: list[str] = field(default_factory=list)


@dataclass
class Hidden:
    page: int
    kind: str            # white, invisible, tiny
    text: str


class Pdf:
    def __init__(self, path: Path, clock=time.monotonic):
        self.clock = clock
        self.deadline = clock() + TIME_BUDGET_S
        self.truncated: str | None = None
        try:
            if path.stat().st_size > MAX_PDF_BYTES:
                raise Unreadable(f"the PDF is larger than {MAX_PDF_BYTES // (1024 * 1024)} MB")
            self.doc = pymupdf.open(path, filetype="pdf")
            if self.doc.needs_pass:
                raise Unreadable("the PDF is encrypted")
            self.page_count = self.doc.page_count
            self.metadata = dict(self.doc.metadata or {})
        except Unreadable:
            raise
        except Exception as e:      # MuPDF raises its own types on a broken file
            raise Unreadable(f"the PDF cannot be opened ({type(e).__name__})")
        if not self.page_count:
            raise Unreadable("the PDF has no pages")
        self.pages = list(self._read())

    def _out_of_time(self, what: str) -> bool:
        if self.clock() > self.deadline:
            self.truncated = f"{what} stopped after {int(TIME_BUDGET_S)} seconds"
            return True
        return False

    def _read(self):
        flags = pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES
        if self.page_count > MAX_PAGES:
            self.truncated = f"only the first {MAX_PAGES} of {self.page_count} pages were read"
        for index in range(min(self.page_count, MAX_PAGES)):
            if self._out_of_time("reading the PDF"):
                return
            try:
                raw = self.doc[index]
                page = Page(index + 1, raw.rect.width, raw.rect.height)
                for block in raw.get_text("dict", flags=flags)["blocks"]:
                    for line in block.get("lines", []):
                        spans = [Span(*s["bbox"], s["text"], s["size"], bool(s["flags"] & 16) or "Bold" in s["font"]
                                      or "Medi" in s["font"]) for s in line["spans"] if s["text"].strip()]
                        if spans and len(page.lines) < MAX_LINES_PER_PAGE:
                            page.lines.append(TextLine(page.number, spans))
                page.images = [tuple(i["bbox"]) for i in raw.get_image_info()][:200]
                page.links = [str(k["uri"])[:500] for k in raw.get_links() if k.get("uri")][:500]
            except Exception as e:
                raise Unreadable(f"page {index + 1} cannot be read ({type(e).__name__})")
            yield page

    def visible(self, page: int, box: tuple) -> bool:
        """Whether anything can be seen inside the box: a rendered patch with
        no contrast holds no readable text."""
        try:
            raw = self.doc[page - 1]
            clip = pymupdf.Rect(box) & raw.rect
            if clip.is_empty or max(raw.rect.width, raw.rect.height) > MAX_PAGE_PT:
                return False
            zoom = min(3.0, 600 / max(clip.width, clip.height, 1))
            pix = raw.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip, colorspace=pymupdf.csGRAY, alpha=False)
            samples = pix.samples
            return bool(samples) and max(samples) - min(samples) >= 12
        except Exception:
            return True

    def hidden_text(self, limit: int = 20) -> list[Hidden]:
        """Text a reader cannot see and a program can: white on white,
        transparent or unpainted, or smaller than 2 pt."""
        out: list[Hidden] = []
        for page in self.pages:
            if len(out) >= limit or self._out_of_time("the search for hidden text"):
                break
            try:
                traced = self.doc[page.number - 1].get_texttrace()
            except Exception:
                continue
            found: dict[str, list[str]] = {}
            for span in traced:
                text = "".join(chr(c[0]) for c in span["chars"] if 0 < c[0] < 0x110000).strip()
                if len(text) < 3:
                    continue
                color = span.get("color") or ()
                if span.get("type") == 3 or span.get("opacity", 1) == 0:
                    kind = "invisible"
                elif color and min(color) >= 0.97 and len(color) in (1, 3) and not self.visible(page.number, span["bbox"]):
                    kind = "white"
                elif span["size"] < 2:
                    kind = "tiny"
                else:
                    continue
                found.setdefault(kind, []).append(text)
            out += [Hidden(page.number, kind, " ".join(texts)[:160]) for kind, texts in found.items()]
        return out


# Text helpers ------------------------------------------------------------------------------

_NUMBERING = re.compile(r"^\s*(?:\d+(?:\.\d+)*\.?|[A-H](?:\.\d+)*\.?)\s+")


def squash(text: str) -> str:
    """Lower case letters and digits only, so that small capitals, ligatures
    and letter spacing do not matter."""
    text = text.replace("\ufb01", "fi").replace("\ufb02", "fl").replace("\ufb00", "ff")
    return "".join(c for c in text.casefold() if c.isalnum())


def heading_key(text: str) -> str:
    return squash(_NUMBERING.sub("", text))


def is_heading(line: TextLine, body_size: float) -> bool:
    text = line.text
    return len(text) <= 120 and (line.size >= body_size + 0.4 or all(s.bold for s in line.spans)
                                 or _NUMBERING.sub("", text).isupper())
