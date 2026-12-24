"""The LaTeX side of the submission check: the manuscript's files read as text.
Nothing here runs TeX. Input is untrusted: files are bounded in size and
number, and nothing outside the project folder is read."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

from ..citecheck import tex as plain
from ..kb import KBError

MAX_TEX_BYTES = 2 * 1024 * 1024
MAX_FILES = 200
MAX_LINE = 4000          # a longer line is read up to here, which keeps the patterns fast
MAX_DEPTH = 12

_VERBATIM = ("verbatim", "verbatim*", "Verbatim", "lstlisting", "minted", "comment", "alltt")
_INPUT = re.compile(r"\\(?:input|include|subfile)\s*\{([^{}]{1,300})\}")
_IMPORT = re.compile(r"\\(?:sub)?import\s*\*?\s*\{([^{}]{0,300})\}\s*\{([^{}]{1,300})\}")
_PACKAGE = re.compile(r"\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{([^{}]+)\}")
_HEADING = re.compile(r"\\(section|subsection|subsubsection|paragraph)\s*(\*)?\s*(?:\[[^\]]*\])?\s*\{")
_CITE = re.compile(r"\\[A-Za-z]*cite[A-Za-z]*\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^{}]*)\}")
_LABEL = re.compile(r"\\label\s*\{([^{}]+)\}")
_LABEL_OPT = re.compile(r"\\begin\{(?:lstlisting|algorithm|listing)\}\s*\[[^\]]*label\s*=\s*\{?([^,\]}]+)")
_REF = re.compile(r"\\(?:ref|eqref|pageref|autoref|nameref|cref|Cref|vref)\*?\s*\{([^{}#]+)\}")
_BIB = re.compile(r"\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}")
_GRAPHIC = re.compile(r"\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}")


@dataclass
class Line:
    file: str          # relative to the project root
    number: int
    text: str          # comments and verbatim blocks removed
    preamble: bool


@dataclass
class Heading:
    title: str
    level: str
    file: str
    line: int
    index: int         # position in the flattened document


@dataclass
class Manuscript:
    root: Path
    main: Path
    lines: list[Line] = field(default_factory=list)
    files: list[Path] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)

    def rel(self, path: Path) -> str:
        try:
            return path.relative_to(self.root).as_posix()
        except ValueError:
            return str(path)

    @property
    def body(self) -> list[Line]:
        return [ln for ln in self.lines if not ln.preamble]

    def search(self, pattern: re.Pattern, lines: list[Line] | None = None):
        for ln in self.lines if lines is None else lines:
            for m in pattern.finditer(ln.text):
                yield ln, m

    def packages(self) -> list[tuple[str, list[str], Line]]:
        out = []
        for ln, m in self.search(_PACKAGE):
            options = [o.strip() for o in (m.group(1) or "").split(",") if o.strip()]
            out += [(name.strip(), options, ln) for name in m.group(2).split(",") if name.strip()]
        return out

    def headings(self) -> list[Heading]:
        out = []
        for i, ln in enumerate(self.lines):
            for m in _HEADING.finditer(ln.text):
                title = _braced(ln.text, m.end() - 1)
                if title is None:            # a title that runs over two lines
                    title = _braced(ln.text + " " + (self.lines[i + 1].text if i + 1 < len(self.lines) else ""), m.end() - 1)
                if title is not None:
                    out.append(Heading(plain(title), m.group(1), ln.file, ln.number, i))
            if "\\begin{ack}" in ln.text:     # NeurIPS's acknowledgments, printed only in the final version
                out.append(Heading("Acknowledgments and Disclosure of Funding", "ack", ln.file, ln.number, i))
        return out

    def cited(self) -> dict[str, Line]:
        """Citation key to the first line that cites it."""
        out: dict[str, Line] = {}
        for ln, m in self.search(_CITE):
            for key in m.group(1).split(","):
                if key.strip() and "#" not in key:
                    out.setdefault(key.strip(), ln)
        return out

    def labels(self) -> set[str]:
        return {m.group(1).strip() for p in (_LABEL, _LABEL_OPT) for _, m in self.search(p)}

    def refs(self) -> list[tuple[str, Line]]:
        return [(key.strip(), ln) for ln, m in self.search(_REF) for key in m.group(1).split(",") if key.strip()]

    def bib_files(self) -> list[Path]:
        out = []
        for _, m in self.search(_BIB):
            for name in m.group(1).split(","):
                path = self.resolve(name.strip(), ".bib")
                if path and path not in out:
                    out.append(path)
        return out

    def graphics(self) -> list[Path]:
        out = []
        for _, m in self.search(_GRAPHIC):
            for suffix in ("", ".pdf", ".png", ".jpg"):
                path = inside(self.root, self.main.parent / (m.group(1) + suffix))
                if path and path.is_file():
                    out.append(path)
                    break
        return out

    def resolve(self, name: str, suffix: str) -> Path | None:
        """A file a command names, relative to the main file's folder."""
        if not name or "\\" in name or "#" in name:
            return None
        for candidate in (name if name.endswith(suffix) else name + suffix, name):
            path = inside(self.root, self.main.parent / candidate)
            if path and path.is_file():
                return path
        return None


def inside(root: Path, path: Path) -> Path | None:
    """`path` with links resolved, or None when it leaves `root`."""
    try:
        real = path.resolve()
    except (OSError, RuntimeError, ValueError):
        return None
    return real if real == root or root in real.parents else None


def project_root(tex: Path) -> Path:
    """The nearest folder above the manuscript with `.acadus/` or `.git`, else
    the manuscript's own folder."""
    home = Path.home().resolve()
    for folder in [tex.parent, *tex.parent.parents]:
        if folder == home:
            break
        if (folder / ".acadus").is_dir() or (folder / ".git").exists():
            return folder
    return tex.parent


def read_text(path: Path) -> str | None:
    try:
        if not path.is_file() or path.stat().st_size > MAX_TEX_BYTES:
            return None
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None


def _braced(text: str, start: int) -> str | None:
    depth = 0
    for i in range(start, len(text)):
        if text[i] == "{" and text[i - 1] != "\\":
            depth += 1
        elif text[i] == "}" and text[i - 1] != "\\":
            depth -= 1
            if depth == 0:
                return text[start + 1:i]
    return None


_COMMENT = re.compile(r"(?<!\\)((?:\\\\)*)%.*$")
_VERB = re.compile(r"\\(?:verb|lstinline)\*?([^A-Za-z*\s{\[]).*?\1")


def visible(text: str) -> list[str]:
    """The lines of a .tex file without comments, verbatim blocks and
    `\\iffalse` blocks. The line numbers stay as they were."""
    out, closing = [], None
    for raw in text.split("\n"):
        line = raw[:MAX_LINE]
        if closing:
            at = line.find(closing)
            if at < 0:
                out.append("")
                continue
            line, closing = line[at + len(closing):], None
        line = _COMMENT.sub(r"\1", _VERB.sub("", line))
        opened = re.search(r"\\begin\{(" + "|".join(map(re.escape, _VERBATIM)) + r")\}|\\iffalse\b", line)
        if opened:
            end = f"\\end{{{opened.group(1)}}}" if opened.group(1) else "\\fi"
            rest = line[opened.end():]
            line = line[:opened.start()]
            if end not in rest:
                closing = end
        out.append(line)
    return out


def load(tex: Path) -> Manuscript:
    """The manuscript as one stream of lines, with `\\input` and `\\include`
    expanded where they stand."""
    try:
        main = Path(tex).expanduser().resolve()
    except (OSError, RuntimeError) as e:
        raise KBError(f"cannot read {tex}: {e}")
    if main.suffix.lower() != ".tex":
        raise KBError(f"{tex} is not a .tex file")
    if not main.is_file():
        raise KBError(f"no such file: {tex}")
    if main.stat().st_size > MAX_TEX_BYTES:
        raise KBError(f"{tex} is larger than {MAX_TEX_BYTES // (1024 * 1024)} MB")
    ms = Manuscript(root=project_root(main), main=main)
    state = {"preamble": True, "done": False}

    def walk(path: Path, depth: int, stack: tuple) -> None:
        if path in stack or depth > MAX_DEPTH or len(ms.files) >= MAX_FILES:
            return
        text = read_text(path)
        if text is None:
            ms.missing.append(ms.rel(path))
            return
        ms.files.append(path)
        for number, line in enumerate(visible(text), 1):
            if state["done"]:
                return
            if state["preamble"] and "\\begin{document}" in line:
                state["preamble"] = False
            if "\\end{document}" in line:
                line, state["done"] = line[:line.index("\\end{document}")], True
            ms.lines.append(Line(ms.rel(path), number, line, state["preamble"]))
            children = [m.group(1).strip() for m in _INPUT.finditer(line)]
            children += [m.group(1) + m.group(2) for m in _IMPORT.finditer(line)]
            for name in children:
                child = ms.resolve(name, ".tex")
                if child and child.suffix == ".tex":
                    walk(child, depth + 1, (*stack, path))

    walk(main, 0, ())
    if all(ln.preamble for ln in ms.lines):        # a fragment with no \begin{document}
        for ln in ms.lines:
            ln.preamble = False
    return ms
