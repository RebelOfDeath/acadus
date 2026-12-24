"""The checks measured in the compiled PDF: page limit, page size, margins,
font size, required sections, anonymity and what is left in the text."""
from __future__ import annotations

import re
from dataclasses import dataclass

from ..citecheck import tex as plain
from .pdfdoc import Pdf, TextLine, heading_key, is_heading, squash
from .report import Findings
from .source import Heading, Manuscript
from .texchecks import CHAT_TEXT, REPO_LINK

TOLERANCE_PT = 4.0            # microtype lets punctuation stick out by a point or two
_REFERENCE_KEYS = ("references", "bibliography")
_DIGITS = re.compile(r"^[\d\s]+$")


@dataclass
class Mark:
    page: int
    line: TextLine


def body_size(venue: dict) -> float:
    return venue["font_size"]["pt"] * 72 / 72.27      # TeX points to PDF points


def find_heading(pdf: Pdf, keys: tuple[str, ...], venue: dict, *, before: Mark | None = None, last: bool = False,
                 prefix: bool = False) -> Mark | None:
    """The line that is the heading with one of these keys."""
    size = body_size(venue)
    hit = None
    for page in pdf.pages:
        if before and page.number > before.page:
            break
        for line in page.lines:
            if before and line is before.line:
                return hit
            if _DIGITS.match(line.text) or not is_heading(line, size):
                continue
            key = heading_key(line.text)
            if not key:
                continue
            if key in keys or prefix and any(key.startswith(k) or len(key) >= 20 and k.startswith(key) for k in keys):
                hit = Mark(page.number, line)
                if not last:
                    return hit
    return hit


def _excluded(venue: dict, title: str) -> bool:
    key = squash(title)
    return any(re.search(pattern, key) for pattern in venue["excluded_sections"])


def trailing_sections(ms: Manuscript, venue: dict) -> list[Heading]:
    """The run of sections that do not count at the end of the main text, in
    document order. A section that does not count in the middle of the paper is
    part of the main text."""
    end = next((i for i, ln in enumerate(ms.lines) if re.search(r"\\(?:bibliography|printbibliography)\b|\\begin\{thebibliography\}", ln.text)
                and not ln.preamble), len(ms.lines))
    appendix = next((i for i, ln in enumerate(ms.lines) if re.search(r"\\appendix\b|\\begin\{appendices\}", ln.text)
                     and not ln.preamble), None)
    if appendix is not None and appendix < end:
        end = appendix
    run: list[Heading] = []
    deeper = False
    for heading in reversed([h for h in ms.headings() if h.index < end]):
        excluded = _excluded(venue, heading.title)
        top = heading.level in ("section", "ack")
        if excluded and (top or not deeper):
            run.append(heading)
            deeper = deeper and not top
        elif top:
            break
        else:
            deeper = True
    return run[::-1]


def main_end(pdf: Pdf, ms: Manuscript, venue: dict) -> tuple[Mark | None, str]:
    """(where the main text ends, what starts there). The mark is None when it
    was not found."""
    references = find_heading(pdf, _REFERENCE_KEYS, venue)
    appendix = None
    lines = ms.lines
    bib_at = next((i for i, ln in enumerate(lines) if re.search(r"\\(?:bibliography|printbibliography)\b|\\begin\{thebibliography\}", ln.text)
                   and not ln.preamble), None)
    app_at = next((i for i, ln in enumerate(lines) if re.search(r"\\appendix\b|\\begin\{appendices\}", ln.text) and not ln.preamble), None)
    if app_at is not None and (bib_at is None or app_at < bib_at):
        first = next((h for h in ms.headings() if h.index >= app_at), None)
        if first is None:
            return None, "the appendix"
        appendix = find_heading(pdf, (squash(first.title),), venue, last=True, prefix=True)
        if appendix is None:
            return None, f"the appendix \u201c{first.title}\u201d"
    end = appendix or references
    for heading in trailing_sections(ms, venue):
        mark = find_heading(pdf, (squash(heading.title),), venue, before=end, last=True, prefix=True)
        if mark:
            return mark, heading.title
    return end, "the appendix" if appendix else "References"


def _lines_before(pdf: Pdf, mark: Mark, venue: dict) -> int:
    """Lines of the text block that are read before the mark on its page."""
    block, page = venue["text_block"], pdf.pages[mark.page - 1]
    middle = (block["x0"] + block["x1"]) / 2

    def order(line: TextLine) -> tuple[int, float]:
        x0, y0, _, _ = line.box
        return (1 if venue["columns"] == 2 and x0 >= middle - 5 else 0, y0)

    at = order(mark.line)
    return sum(1 for line in page.lines
               if line is not mark.line and line.box[1] >= block["y0"] - TOLERANCE_PT and line.box[3] <= block["y1"] + TOLERANCE_PT
               and not _DIGITS.match(line.text) and order(line) < (at[0], at[1] - 2))


def page_limit(pdf: Pdf, ms: Manuscript, venue: dict, out: Findings) -> int | None:
    """Returns the last page of the main text, when it is known."""
    rule = venue["page_limit"]
    limit = rule["pages"]
    if pdf.page_count <= limit:
        return None
    mark, what = main_end(pdf, ms, venue)
    if mark is None:
        out.add("pages", "end-not-found", "could_not_verify",
                f"The PDF has {pdf.page_count} pages and the limit for the main text is {limit}. Where the main text ends "
                f"was not found: there is no heading for {what}.", rule)
        return None
    before = _lines_before(pdf, mark, venue)
    last = mark.page if before else mark.page - 1
    if last > limit:
        label = "wrong" if mark.page > limit + 1 or before >= 3 else "looks_wrong"
        out.add("pages", "over-limit", label,
                f"The main text runs to page {last}; the limit is {limit} pages.", rule, page=last,
                evidence=f"{mark.line.text} starts on page {mark.page}, after {before} lines of that page")
    return last


def page_size(pdf: Pdf, venue: dict, out: Findings) -> None:
    want = venue["paper"]
    bad = [p for p in pdf.pages if abs(p.width - want["width"]) > 2 or abs(p.height - want["height"]) > 2]
    if bad:
        pages = f"{len(bad)} of {len(pdf.pages)} pages" if len(bad) < len(pdf.pages) else "The pages"
        out.add("format", "page-size", "wrong",
                f"{pages} are {bad[0].width / 72:.2f} by {bad[0].height / 72:.2f} in; the venue uses {want['name']}.", want,
                page=bad[0].number)


def page_list(numbers: list[int]) -> str:
    """"Page 3", "Pages 1 to 6", "Pages 1 to 3 and 5"."""
    runs: list[list[int]] = []
    for n in sorted(set(numbers)):
        if runs and n == runs[-1][1] + 1:
            runs[-1][1] = n
        else:
            runs.append([n, n])
    parts = []
    for first, last in runs:
        parts += [f"{first} to {last}"] if last - first >= 2 else [str(n) for n in range(first, last + 1)]
    text = parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]
    return ("Page " if len(set(numbers)) == 1 else "Pages ") + text


def _have(numbers: list[int]) -> str:
    return f"{page_list(numbers)} {'has' if len(set(numbers)) == 1 else 'have'}"


def margins(pdf: Pdf, venue: dict, out: Findings) -> None:
    """Text and images outside the text block. One finding names all the pages,
    as changed margins show on every one. Left and
    right are measured exactly. Above and below the block a venue puts running
    heads and notices, so only several lines there are reported."""
    block = venue["text_block"]
    want = venue["paper"]
    sides, ends = [], []
    for page in pdf.pages:
        if abs(page.width - want["width"]) > 2:       # the page size finding says it; the block does not apply
            continue
        worst = None
        low, high = [], []
        for line in page.lines:
            spans = [s for s in line.spans
                     if not (_DIGITS.match(s.text) and (s.x1 < block["x0"] or s.x0 > block["x1"]))]   # line numbers
            if not spans or _DIGITS.match("".join(s.text for s in spans)):
                continue
            x0, y0 = min(s.x0 for s in spans), min(s.y0 for s in spans)
            x1, y1 = max(s.x1 for s in spans), max(s.y1 for s in spans)
            over = max(block["x0"] - x0, x1 - block["x1"])
            if over > TOLERANCE_PT and (worst is None or over > worst[0]) and pdf.visible(page.number, (x0, y0, x1, y1)):
                worst = (over, "".join(s.text for s in spans).strip())
            if y1 - y0 <= 16:
                if y0 < block["y0"] - TOLERANCE_PT:
                    high.append((y0, line.text))
                elif y1 > block["y1"] + TOLERANCE_PT:
                    low.append((y0, line.text))
        for x0, y0, x1, y1 in page.images:
            over = max(block["x0"] - x0, x1 - block["x1"])
            if over > TOLERANCE_PT and (worst is None or over > worst[0]) and pdf.visible(page.number, (x0, y0, x1, y1)):
                worst = (over, "an image")
        if worst:
            sides.append((page.number, *worst))
        for found, side in ((high, "above"), (low, "below")):
            if len({round(y / 6) for y, _ in found}) >= 3:
                ends.append((page.number, side, found[0][1]))
    if sides:
        pages = [n for n, _, _ in sides]
        _, over, text = max(sides, key=lambda s: s[1])
        up_to = "up to " if len(pages) > 1 else ""
        out.add("format", "outside-margin", "wrong",
                f"{_have(pages)} content {up_to}{over:.0f} pt outside the text block.", block, page=pages[0], evidence=text)
    for side in ("above", "below"):
        found = [(n, text) for n, where, text in ends if where == side]
        if found:
            out.add("format", "outside-margin-vertical", "looks_wrong",
                    f"{_have([n for n, _ in found])} several lines {side} the text block.", block, page=found[0][0],
                    evidence=found[0][1])


def font_size(pdf: Pdf, venue: dict, last_main: int | None, out: Findings) -> None:
    rule = venue["font_size"]
    sizes: list[tuple[float, int]] = []
    references = find_heading(pdf, _REFERENCE_KEYS, venue)
    stop = last_main or (references.page if references else pdf.page_count)
    for page in pdf.pages[:stop]:
        for line in page.lines:
            sizes += [(s.size, len(s.text.strip())) for s in line.spans if not _DIGITS.match(s.text)]
    total = sum(n for _, n in sizes)
    if total < 600:
        return
    seen = 0
    for size, count in sorted(sizes):
        seen += count
        if seen * 2 >= total:
            break
    want = body_size(venue)
    if size < want - 0.4 or size > want + 0.6:
        out.add("format", "font-size", "wrong" if size < want else "looks_wrong",
                f"The body text is set at {size:.1f} pt; the venue uses {rule['pt']} pt.", rule)


def sections(pdf: Pdf | None, ms: Manuscript, venue: dict, out: Findings) -> None:
    titles = [squash(h.title) for h in ms.headings()]
    printed = []
    if pdf:
        size = body_size(venue)
        printed = [heading_key(ln.text) for p in pdf.pages for ln in p.lines if is_heading(ln, size)]
    for need in venue["required_sections"]:
        pattern = re.compile(need["pattern"])
        if any(pattern.search(t) for t in titles + printed):
            continue
        out.add("sections", "missing-section", need["label"], f"The required section \u201c{need['name']}\u201d is missing.", need,
                file=ms.rel(ms.main))
    checklist = venue.get("checklist")
    if checklist:
        open_lines = [ln for ln, _ in ms.search(re.compile(r"\\(?:answerTODO|justificationTODO)\b"), ms.body)
                      if "\\newcommand" not in ln.text and "\\def" not in ln.text]
        if open_lines:
            first = open_lines[0]
            out.add("sections", "checklist-open", "wrong", f"{len(open_lines)} answers of the paper checklist are still TODO.",
                    checklist, file=first.file, line=first.number)
        for ln, _ in ms.search(re.compile(r"Delete this instruction block"), ms.body):
            out.add("sections", "checklist-instructions", "looks_wrong", "The instruction block of the checklist is still there.",
                    checklist, file=ln.file, line=ln.number)
            break


# Anonymity ---------------------------------------------------------------------------------

def authors(ms: Manuscript) -> list[str]:
    """The names the source gives as authors: two to five capitalised words."""
    names: list[str] = []
    text = "\n".join(ln.text for ln in ms.lines)
    blocks = [m.group(1) for m in re.finditer(r"\\icmlauthor\s*\{([^{}]{3,80})\}", text)]
    for m in re.finditer(r"\\author\s*(?:\[[^\]]*\])?\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\}){1,3000})\}", text):
        body = re.sub(r"\\(?:thanks|footnote|inst|textsuperscript)\s*\{(?:[^{}]|\{[^{}]*\})*\}|\$[^$]*\$", " ", m.group(1))
        for person in re.split(r"\\(?:And|AND|and)\b", body):
            first = re.split(r"\\\\", person.strip())[0]
            blocks += re.split(r",|\\&|\band\b|\\quad|\\qquad", first)
    for raw in blocks:
        name = " ".join(plain(raw).replace("~", " ").split())
        words = name.split()
        if 2 <= len(words) <= 5 and all(w[0].isupper() or w in ("van", "von", "de", "der", "da", "di") for w in words) \
                and not re.search(r"Universit|Institut|Department|Lab|Anonym|Author|School|College", name):
            names.append(name)
    return list(dict.fromkeys(names))[:40]


def _front(pdf: Pdf, venue: dict) -> list[str]:
    """The lines of page 1 above the abstract, and its footnotes."""
    lines = pdf.pages[0].lines
    abstract = next((ln for ln in lines if heading_key(ln.text) == "abstract"), None)
    top = abstract.box[1] if abstract else venue["paper"]["height"] / 3
    return [ln.text for ln in lines if ln.box[1] < top or ln.box[1] > venue["paper"]["height"] * 0.72]


def anonymity(pdf: Pdf | None, ms: Manuscript, venue: dict, owners: set[str], out: Findings) -> None:
    rule = venue["anonymity"]
    names = authors(ms)
    surnames = {squash(n.split()[-1]) for n in names if len(n.split()[-1]) >= 3} - {"doe"}
    if pdf is None:
        for heading in ms.headings():
            if heading.level != "ack" and squash(heading.title).startswith("acknowledg"):
                out.add("anonymity", "acknowledgements", "looks_wrong", "The manuscript has an acknowledgements section.", rule,
                        file=heading.file, line=heading.line)
        _links(out, rule, [(ln.text, ln.file, ln.number, None) for ln in ms.body], owners, surnames)
        return
    front = _front(pdf, venue)
    joined = squash(" ".join(front))
    shown = [n for n in names if squash(n) in joined]
    if shown:
        out.add("anonymity", "author-names", "wrong", "Page 1 shows author names.", rule, page=1, evidence=", ".join(shown))
    emails = [m.group(0) for text in front for m in re.finditer(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+", text)
              if "anon" not in m.group(0).lower()]
    if emails:
        out.add("anonymity", "author-email", "wrong", "Page 1 shows an e-mail address.", rule, page=1, evidence=", ".join(emails[:5]))
    meta = (pdf.metadata.get("author") or "").strip()
    if meta and "anonym" not in meta.lower():
        named = any(s in squash(meta) for s in surnames)
        out.add("anonymity", "pdf-metadata", "wrong" if named else "looks_wrong",
                "The PDF metadata has an author entry.", rule, evidence=f"Author: {meta}")
    mark = find_heading(pdf, ("acknowledgments", "acknowledgements", "acknowledgment", "acknowledgement",
                              "acknowledgmentsanddisclosureoffunding"), venue)
    if mark:
        out.add("anonymity", "acknowledgements", rule["acknowledgements"], "The PDF has an acknowledgements section.", rule,
                page=mark.page, evidence=mark.line.text)
    references = find_heading(pdf, _REFERENCE_KEYS, venue)
    lines = []
    for page in pdf.pages:
        if references and page.number > references.page:
            break
        texts = []
        for line in page.lines:
            if references and line is references.line:
                break
            texts.append(line.text)
        links = page.links if not references or page.number < references.page else []
        lines += [(t, None, None, page.number) for t in texts + links]
    _links(out, rule, lines, owners, surnames)


def _links(out: Findings, rule: dict, lines: list, owners: set[str], surnames: set[str]) -> None:
    own, other = {}, {}
    for text, file, number, page in lines:
        for m in REPO_LINK.finditer(text):
            url = m.group(0).rstrip(".,;")
            owner = (m.group(2) or m.group(3) or "").lower()
            if owner and owner in owners:
                own.setdefault(url, (file, number, page))
            elif not owner or len(owner) > 1:
                other.setdefault(url, (file, number, page))
    for url, (file, number, page) in list(own.items())[:5]:
        out.add("anonymity", "own-repository", "wrong", "A link points to an account of this project's git remote.", rule,
                file=file, line=number, page=page, evidence=url)
    other = {u: v for u, v in other.items() if not any(o.startswith(u) for o in own)}
    if other:
        file, number, page = next(iter(other.values()))
        named = any(s in squash(u) for u in other for s in surnames)
        out.add("anonymity", "repository-links", "looks_wrong",
                ("A link to a repository or file service. Check that it is not yours" if len(other) == 1 else
                 f"{len(other)} links to repositories or file services. Check that none of them is yours")
                + (", as an author's surname is in one." if named else "."),
                rule, file=file, line=number, page=page, evidence=", ".join(list(other)[:6]))


# Leftovers ---------------------------------------------------------------------------------

_MARKS = re.compile(r"\?\?|\[\?(?:, ?\?)*\]|\(\?(?:; ?\?)*\)")


def unresolved_marks(pdf: Pdf, ms: Manuscript) -> list[tuple[int, str]]:
    """The lines of the PDF with the `??` or `[?]` that LaTeX prints for a
    missing label or key. Marks that the source writes itself do not count."""
    written = any(_MARKS.search(ln.text) for ln in ms.lines)
    if written:
        return []
    return [(p.number, ln.text) for p in pdf.pages for ln in p.lines if _MARKS.search(ln.text)]


def pdf_leftovers(pdf: Pdf, ms: Manuscript, venue: dict, marks: list, explained: bool, out: Findings) -> None:
    rule = venue.get("leftovers")
    if marks and not explained:
        page, text = marks[0]
        out.add("leftovers", "question-marks", "looks_wrong",
                f"The PDF prints \u201c??\u201d or \u201c[?]\u201d on {len(marks)} lines, which LaTeX does for a missing reference.",
                rule, page=page, evidence=text)
    by_kind: dict[str, list] = {}
    for hidden in pdf.hidden_text():
        by_kind.setdefault(hidden.kind, []).append(hidden)
    for kind, found in by_kind.items():
        what = {"white": "white text on a white background", "invisible": "text that is not painted",
                "tiny": "text smaller than 2 pt"}[kind]
        out.add("leftovers", f"hidden-{kind}", "wrong" if kind == "white" else "looks_wrong",
                f"{_have([h.page for h in found])} {what}. A reader does not see it, and a program that reads the PDF does.",
                rule, page=found[0].page, evidence=found[0].text)
    if not any(f["code"] == "chat-text" for f in out.items):     # text that reaches the PDF from a macro or a figure
        for page in pdf.pages:
            for line in page.lines:
                if (m := CHAT_TEXT.search(line.text)):
                    out.add("leftovers", "chat-text", "looks_wrong",
                            f"\u201c{m.group(0)}\u201d reads like a chat answer pasted into the paper.", rule, page=page.number,
                            evidence=line.text)
                    return
