"""The checks that read the LaTeX source: the venue style and its options,
layout changes, anonymity, leftovers and unresolved commands."""
from __future__ import annotations

import configparser
import hashlib
import re
from pathlib import Path

from ..citecheck import tex as plain
from . import rules
from .report import Findings, short_name
from .source import Line, Manuscript, inside, read_text

_LAYOUT_PACKAGES = {"geometry": "changes the page layout", "fullpage": "widens the text block",
                    "savetrees": "shrinks the layout", "titlesec": "changes the headings", "a4wide": "changes the margins"}
_LAYOUT = [
    ("geometry-command", r"\\(?:new)?geometry\s*\{", "\\geometry changes the page layout"),
    ("page-length", r"\\(?:(?:set|addto)length\s*\{?\s*)?\\(?:textheight|textwidth|topmargin|oddsidemargin|evensidemargin|columnsep|headsep|footskip)\b\s*\}?\s*[={\-\d]",
     "a page dimension of the style is changed"),
    ("spacing", r"\\(?:re)?newcommand\s*\{?\s*\\baselinestretch|\\renewcommand\s*\*?\s*\\baselinestretch|\\def\s*\\baselinestretch|\\linespread\s*\{|\\setstretch\s*\{",
     "the line spacing is changed"),
    ("negative-space", r"\\(?:vspace\*?\s*\{\s*-|vskip\s*-|addvspace\s*\{\s*-)|\\setlength\s*\{?\s*\\(?:parskip|textfloatsep|floatsep|intextsep|abovecaptionskip|belowcaptionskip|abovedisplayskip|belowdisplayskip)\b\s*\}?\s*\{\s*-",
     "negative vertical space"),
]

# The style options that print the authors, per family: (option, label).
_REVEALING = {
    "neurips": {"final": "wrong", "preprint": "wrong", "nonanonymous": "wrong", "creativeai": "looks_wrong",
                "education": "looks_wrong", "sglblindworkshop": "looks_wrong"},
    "icml": {"accepted": "wrong", "preprint": "wrong"},
    "iclr": {},
    "acl": {"final": "wrong", "preprint": "wrong"},
}
_FINAL_COMMANDS = {"iclr": r"\\iclrfinalcopy\b", "acl": r"\\aclfinalcopy\b"}

_DEFINITION = re.compile(r"\\(?:re)?(?:new|provide)command|\\def\\|\\newenvironment")
_TODO_COMMAND = re.compile(r"\\(todo|fix|missing|fixme|TODO)\b\s*(?:\[[^\]]*\])?\s*\{")
_TODO_WORD = re.compile(r"(?<![\\A-Za-z])(TODO|FIXME|TBD)(?![A-Za-z])")
_PLACEHOLDER = re.compile(r"(?<![\\A-Za-z])(?:XX+\.X+|X\.X{2,}|XX\s*\\?%|XXX)(?![A-Za-z])"
                          r"|\[(?:Author Names?|Your [^\]\[]{1,30}|citation needed|insert [^\]\[]{1,40}|add [^\]\[]{1,40}|TBD|TODO)\]"
                          r"|\b[Ll]orem ipsum\b")
CHAT_TEXT = re.compile(r"\b(?:here(?:'|\u2019| i)s (?:a |an |the |your )?(?:revised|rewritten|improved|polished|updated|refined) "
                       r"(?:version|paragraph|text|section|draft)|as an ai(?: language)? model|i hope this helps|"
                       r"let me know if you(?:'d| would) like|certainly[!,] here(?:'s| is))", re.IGNORECASE)
_OWN_WORK = re.compile(r"\b(?:(?:our|my) (?:own )?(?:previous|prior|earlier|recent) (?:work|paper|study|method|approach)s?\b"
                       r"|(?:our|my) (?:work|paper|study)s? ?(?:~|\\ )?\\[A-Za-z]*cite"
                       r"|we (?:previously|have previously|recently) (?:showed|shown|proposed|introduced|presented|reported)"
                       r"|in (?:our|my) [^.]{0,20}(?:~| )\\[A-Za-z]*cite)", re.IGNORECASE)
REPO_LINK = re.compile(r"(?:https?://)?(?:www\.)?(?:(github\.com|gitlab\.com|bitbucket\.org|huggingface\.co)/(?:datasets/|spaces/)?([A-Za-z0-9_.\-]+)"
                       r"|([A-Za-z0-9\-]+)\.(github\.io|gitlab\.io)|(drive\.google\.com|dropbox\.com|sites\.google\.com)/[^\s}{)\]]*)")


def venue_package(ms: Manuscript, venue: dict):
    """(name, options, line) of the package of the venue's family that the manuscript loads."""
    pattern = rules.FAMILIES[venue["style"]["family"]]
    for name, options, line in ms.packages():
        if pattern.match(name.lower()):
            return name, options, line
    return None


def style(ms: Manuscript, venue: dict, out: Findings) -> None:
    want = venue["style"]
    used = venue_package(ms, venue)
    if used is None:
        out.add("format", "style-missing", "wrong", f"The manuscript does not load the style package {want['package']}.", want,
                file=ms.rel(ms.main))
        return
    name, _, line = used
    if name != want["package"]:
        out.add("format", "style-other", "wrong", f"The manuscript loads {name}.sty; {short_name(venue)} uses {want['package']}.sty.",
                want, file=line.file, line=line.number)
        return
    path = ms.resolve(name, ".sty")
    if path is None:
        out.add("format", "style-not-compared", "could_not_verify",
                f"{name}.sty is not in the project, so it was not compared with the official file.", want,
                file=line.file, line=line.number)
        return
    try:
        data = path.read_bytes() if path.stat().st_size <= 2 * 1024 * 1024 else b""
    except OSError:
        data = b""
    if hashlib.sha256(data.replace(b"\r\n", b"\n")).hexdigest() != want["sha256"]:
        out.add("format", "style-changed", "looks_wrong",
                f"{ms.rel(path)} differs from the official file as read on {venue['read']}. It was edited, or the venue "
                "has released a new version.", want, file=ms.rel(path))


def layout(ms: Manuscript, venue: dict, out: Findings) -> None:
    rule = venue["text_block"]
    found: dict[str, tuple[str, list[Line]]] = {}
    for name, _, line in ms.packages():
        if name in _LAYOUT_PACKAGES:
            found.setdefault(f"package-{name}", (f"the {name} package {_LAYOUT_PACKAGES[name]}", []))[1].append(line)
    checklist = re.compile(r"checklist", re.IGNORECASE)
    for code, pattern, what in _LAYOUT:
        for line, _ in ms.search(re.compile(pattern)):
            if not checklist.search(line.file):
                found.setdefault(code, (what, []))[1].append(line)
    for code, (what, lines) in found.items():
        first = lines[0]
        more = f" ({len(lines)} places)" if len(lines) > 1 else ""
        where = ", ".join(f"{ln.file}:{ln.number}" for ln in lines[:8])
        out.add("format", code, "looks_wrong", f"{what[0].upper() + what[1:]}{more}.", rule, file=first.file, line=first.number,
                evidence=where if len(lines) > 1 else first.text.strip())


def final_options(ms: Manuscript, venue: dict, out: Findings) -> None:
    family, rule = venue["style"]["family"], venue["anonymity"]
    used = venue_package(ms, venue)
    if used:
        name, options, line = used
        for option in options:
            label = _REVEALING[family].get(option)
            if label:
                out.add("anonymity", "final-option", label, f"The option [{option}] of {name} prints the authors.", rule,
                        file=line.file, line=line.number, evidence=line.text.strip())
        if family == "acl" and name == "acl" and "review" not in options and not any(o in _REVEALING["acl"] for o in options) \
                and not any(True for _ in ms.search(re.compile(r"\\aclfinalcopy"))):
            out.add("anonymity", "not-review", "wrong",
                    "acl.sty is loaded without the [review] option, which is the final version with the authors.", rule,
                    file=line.file, line=line.number, evidence=line.text.strip())
    if family in _FINAL_COMMANDS:
        for line, _ in ms.search(re.compile(_FINAL_COMMANDS[family])):
            if not _DEFINITION.search(line.text):
                out.add("anonymity", "final-command", "wrong", "The final copy command is set, which prints the authors.", rule,
                        file=line.file, line=line.number, evidence=line.text.strip())
                break


def own_work(ms: Manuscript, venue: dict, out: Findings) -> None:
    hits = list(ms.search(_OWN_WORK, ms.body))
    for line, m in hits[:5]:
        out.add("anonymity", "own-work", "looks_wrong", f"\u201c{m.group(0).split(chr(92))[0].strip(' ~')}\u201d can show who the authors are.",
                venue["anonymity"], file=line.file, line=line.number, evidence=line.text.strip())


def leftovers(ms: Manuscript, venue: dict, pdf_text: str | None, out: Findings) -> None:
    """Unfinished text in the lines that LaTeX sets. Comments are not reported."""
    rule = venue.get("leftovers")
    counts: dict[str, int] = {}

    def add(code: str, label: str, message: str, line: Line, evidence: str) -> None:
        counts[code] = counts.get(code, 0) + 1
        if counts[code] <= 10:
            out.add("leftovers", code, label, message, rule, file=line.file, line=line.number, evidence=evidence)
        elif counts[code] == 11:
            out.notes.append(f"Only the first 10 findings of the kind {code} are listed.")

    squashed = _squash(pdf_text) if pdf_text is not None else None
    for line in ms.body:
        text = line.text
        if not text.strip() or _DEFINITION.search(text):
            continue
        todo = _TODO_COMMAND.search(text)
        if todo:
            add("todo", "wrong" if squashed is not None and _printed(text[todo.end():], squashed) else "looks_wrong",
                f"A \\{todo.group(1)} note is left in the manuscript.", line, text.strip())
        elif (word := _TODO_WORD.search(text)):
            add("todo", "wrong" if squashed is not None and _printed(text[word.start():], squashed) else "looks_wrong",
                f"{word.group(1)} is left in the text.", line, text.strip())
        if (m := _PLACEHOLDER.search(text)):
            add("placeholder", "looks_wrong", f"\u201c{m.group(0)}\u201d looks like a placeholder.", line, text.strip())
        if (m := CHAT_TEXT.search(text)):
            add("chat-text", "looks_wrong", f"\u201c{m.group(0)}\u201d reads like a chat answer pasted into the paper.", line,
                text.strip())


def _squash(text: str) -> str:
    return "".join(c for c in text.casefold() if c.isalnum())


def _printed(fragment: str, squashed_pdf: str) -> bool:
    words = _squash(plain(fragment.split("}")[0] if "}" in fragment else fragment))[:24]
    return len(words) >= 4 and words in squashed_pdf


def unresolved(ms: Manuscript, venue: dict, bib_keys: set[str] | None, out: Findings, pdf_has_marks: bool | None) -> None:
    """References to labels and citation keys that do not exist. `pdf_has_marks`
    is None when there is no PDF to confirm them in."""
    label = "wrong" if pdf_has_marks else "looks_wrong"
    if pdf_has_marks is False:
        return          # the compiled PDF resolved them all, so a macro or another package defines them
    known, seen = ms.labels(), set()
    for key, line in ms.refs():
        if key not in known and key not in seen and "\\" not in key and len(seen) < 10:
            seen.add(key)
            out.add("leftovers", "undefined-reference", label, f"No \\label defines the reference {key}.", venue.get("leftovers"),
                    file=line.file, line=line.number, evidence=line.text.strip())
    if bib_keys is None or any(True for _ in ms.search(re.compile(r"\\bibitem|\\begin\{thebibliography\}"))):
        return
    missing = [(k, ln) for k, ln in ms.cited().items() if k != "*" and k not in bib_keys]
    for key, line in missing[:10]:
        out.add("references", "undefined-citation", label, f"The cited key {key} is in no .bib file of the manuscript.",
                venue.get("leftovers"), file=line.file, line=line.number, evidence=line.text.strip())


def remote_owners(root: Path) -> set[str]:
    """The owners in the git remotes of the project, read from the config file.
    Git itself is not run: a repository's config can name programs to start."""
    git = root / ".git"
    if git.is_file():                       # a worktree: .git names the real folder
        text = read_text(git) or ""
        target = Path(text.partition("gitdir:")[2].strip() or ".")
        git = target if target.is_absolute() else root / target
        common = read_text(git / "commondir")
        if common:
            git = git / common.strip()
    text = read_text(git / "config")
    if not text:
        return set()
    parser = configparser.ConfigParser(strict=False, interpolation=None)
    try:
        parser.read_string("\n".join(ln.strip() for ln in text.splitlines()))
    except configparser.Error:
        return set()
    owners = set()
    for section in parser.sections():
        url = parser[section].get("url", "") if section.startswith("remote ") else ""
        m = re.search(r"(?:github|gitlab|bitbucket)\.[a-z]+[:/]+([A-Za-z0-9_.\-]+)/", url)
        if m:
            owners.add(m.group(1).lower())
    return owners


def sharing_notes(ms: Manuscript, out: Findings) -> None:
    """Files that would name the authors if the repository itself were shared."""
    named = []
    comments = inside(ms.root, ms.root / ".acadus" / "comments")
    if comments and comments.is_dir() and any(comments.iterdir()):
        named.append(".acadus/comments/ (comment threads carry their authors' names, and keep the text of deleted comments)")
    named += [n for n in ("CITATION.cff", "AUTHORS", "AUTHORS.md", ".mailmap") if (ms.root / n).is_file()]
    if named:
        out.notes.append("If you share this repository with the submission, remove or anonymise: " + ", ".join(named)
                         + ". The git history names its committers as well.")
