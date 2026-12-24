"""`acadus-kb submit-check`: one check of a manuscript against a venue's rules
before submitting.

Every finding names the venue's rule with its link, shows where it was seen and
has one of three labels. `wrong` is for what is measured exactly, `looks_wrong`
for what a person has to judge, and `could_not_verify` for what was not tested.

The check reads the .tex files, the .bib files and a compiled PDF. It never
compiles and never changes the manuscript. It needs no knowledge base and no
model; the references are looked up with `citecheck`."""
from __future__ import annotations

from datetime import date
from pathlib import Path

from .. import citecheck
from ..kb import KBError
from . import pdfchecks, refs, rules, texchecks
from .pdfdoc import Pdf, Unreadable
from .report import Findings, render_human, summarise
from .source import Manuscript, load

__all__ = ["run", "guess_venue", "find_pdf", "exit_code", "render_human", "rules"]

NOT_CHECKED = ["whether the claims and the checklist answers are true", "vector drawings outside the margins",
               "supplementary files", "the fields of the submission form", "camera-ready rules"]


def guess_venue(tex: str | Path) -> dict | None:
    return rules.guess([name for name, _, _ in load(Path(tex)).packages()])


def find_pdf(ms: Manuscript) -> Path | None:
    """The PDF of the manuscript, next to it or in the usual output folders."""
    name = ms.main.stem + ".pdf"
    for folder in (ms.main.parent, ms.main.parent / "build", ms.main.parent / "out", ms.main.parent / "output", ms.root / "build"):
        if (folder / name).is_file():
            return folder / name
    return None


def newer_source(ms: Manuscript, pdf: Path) -> Path | None:
    """A source file that changed after the PDF was written."""
    built = pdf.stat().st_mtime
    sources = [*ms.files, *ms.bib_files(), *ms.graphics()]
    sources += [p for name, _, _ in ms.packages() if (p := ms.resolve(name, ".sty"))]
    newer = [p for p in sources if p.stat().st_mtime > built + 2]
    return max(newer, key=lambda p: p.stat().st_mtime) if newer else None


def run(tex: str | Path, venue: str | None = None, *, pdf: str | Path | None = None, offline: bool = False,
        references: bool = True, timeout: float = citecheck.DEFAULT_TIMEOUT_S, http=None, today: date | None = None) -> dict:
    """The report that `acadus-kb submit-check --json` prints."""
    ms = load(Path(tex))
    if venue:
        rule_set = rules.find(venue)
    else:
        rule_set = rules.guess([name for name, _, _ in ms.packages()])
        if rule_set is None:
            raise KBError("no venue given, and the manuscript loads no venue style to guess it from")
    out = Findings(rule_set)
    pdf_path = Path(pdf).expanduser() if pdf else find_pdf(ms)
    if pdf and not pdf_path.is_file():
        raise KBError(f"no such file: {pdf}")

    document, stale = None, False
    if pdf_path is None:
        out.add("pages", "no-pdf", "could_not_verify",
                "There is no compiled PDF, so the page limit, the margins, the font size and hidden text were not checked. "
                "Compile the manuscript and run the check again.", rule_set["page_limit"])
    else:
        source = newer_source(ms, pdf_path)
        stale = source is not None
        if stale:
            out.add("pages", "pdf-old", "could_not_verify",
                    f"The PDF is older than {ms.rel(source)}. What was measured in it may have changed: compile and run again.",
                    rule_set["page_limit"], file=ms.rel(source))
        try:
            document = Pdf(pdf_path)
        except Unreadable as e:
            out.add("pages", "pdf-unreadable", "could_not_verify", f"The PDF could not be measured: {e}.", rule_set["page_limit"])

    bib_text, bib_files, bib_keys = refs.bibliography(ms)
    owners = texchecks.remote_owners(ms.root)

    texchecks.style(ms, rule_set, out)
    texchecks.layout(ms, rule_set, out)
    texchecks.final_options(ms, rule_set, out)
    texchecks.own_work(ms, rule_set, out)
    marks = pdfchecks.unresolved_marks(document, ms) if document else []
    before = len(out.items)
    texchecks.unresolved(ms, rule_set, bib_keys, out, bool(marks) if document and not stale else None)
    explained = len(out.items) > before
    pdf_text = "\n".join(ln.text for p in document.pages for ln in p.lines) if document and not stale else None
    texchecks.leftovers(ms, rule_set, pdf_text, out)
    pdfchecks.sections(document, ms, rule_set, out)
    pdfchecks.anonymity(document, ms, rule_set, owners, out)
    if document:
        last_main = pdfchecks.page_limit(document, ms, rule_set, out)
        pdfchecks.page_size(document, rule_set, out)
        pdfchecks.margins(document, rule_set, out)
        pdfchecks.font_size(document, rule_set, last_main, out)
        pdfchecks.pdf_leftovers(document, ms, rule_set, marks, explained, out)
        if document.truncated:
            out.add("pages", "pdf-truncated", "could_not_verify", f"Not all of the PDF was measured: {document.truncated}.",
                    rule_set["page_limit"])
    texchecks.sharing_notes(ms, out)
    if references:
        refs.check(ms, rule_set, bib_text, bib_files, out, offline=offline, timeout=timeout, http=http)
    else:
        out.notes.append("The references were not looked up.")
    for missing in ms.missing[:5]:
        out.add("sections", "unread-file", "could_not_verify", f"{missing} could not be read, so it was not checked.")

    items = out.sorted()
    warnings = []
    if rules.is_old(rule_set, today):
        warnings.append(f"These rules are for {rule_set['year']} and may be old. Read the venue's current instructions.")
    return {"status": "issues" if items else "success",
            "venue": {"id": rule_set["id"], "name": rule_set["name"], "year": rule_set["year"], "read": rule_set["read"],
                      "guide": rule_set["guide"], "old": rules.is_old(rule_set, today)},
            "project": str(ms.root), "tex": ms.rel(ms.main), "files": [ms.rel(p) for p in ms.files],
            "pdf": None if pdf_path is None else
            {"path": ms.rel(pdf_path.resolve()), "pages": document.page_count if document else None, "stale": stale},
            "warnings": warnings, "findings": items, "notes": out.notes, "not_checked": NOT_CHECKED,
            "summary": summarise(items)}


def exit_code(report: dict) -> int:
    return 1 if report["findings"] else 0
