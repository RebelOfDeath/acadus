"""The references of a manuscript: the cited entries are looked up with
`citecheck` and its results graded by the venue's rules, where the venue
publishes any."""
from __future__ import annotations

import re
from pathlib import Path

from .. import citecheck
from ..kb import KBError
from .report import Findings
from .source import Manuscript


def bibliography(ms: Manuscript) -> tuple[str, list[Path], set[str] | None]:
    """(the text of the .bib files, the files, their keys). The keys are None
    when no .bib file was found."""
    texts, files = [], []
    for path in ms.bib_files():
        try:
            texts.append(citecheck.read_bib(path))
            files.append(path)
        except KBError:
            continue
    text = "\n".join(texts)
    keys = {m.group(1) for m in re.finditer(r"@\s*[A-Za-z]+\s*[{(]\s*([^,\s{}]+)\s*,", text)} if files else None
    return text, files, keys


def _line_of(files: list[Path], key: str, ms: Manuscript) -> tuple[str | None, int | None]:
    pattern = re.compile(r"@\s*[A-Za-z]+\s*[{(]\s*" + re.escape(key) + r"\s*,")
    for path in files:
        for number, line in enumerate(citecheck.read_bib(path).split("\n"), 1):
            if pattern.search(line):
                return ms.rel(path), number
    return None, None


def check(ms: Manuscript, venue: dict, text: str, files: list[Path], out: Findings, *, offline: bool,
          timeout: float, http=None) -> None:
    cited = ms.cited()
    recorded = venue.get("references") or {}
    graded = "severe" in recorded          # ACL grades mistakes; the other venues state who answers for them
    severe, mild_rule = recorded.get("severe") or recorded.get("rule"), recorded.get("mild") or recorded.get("rule")
    if not files:
        if cited and not any(True for _ in ms.search(re.compile(r"\\bibitem"))):
            out.add("references", "no-bib", "could_not_verify",
                    "No .bib file of the manuscript was found, so the references were not looked up.", severe)
        return
    entries = {e.key for e in citecheck.parse_entries(text)}
    wanted = entries if "*" in cited else entries & set(cited)
    if not wanted:
        return
    try:
        report = citecheck.run(text, None, offline=offline, timeout=timeout, only=sorted(wanted), http=http)
    except KBError as e:
        out.add("references", "lookup-failed", "could_not_verify", f"The references were not looked up: {e}.")
        return
    for entry in report["entries"]:
        key, status = entry["key"], entry["status"]
        if status == "not_found":
            file, line = _line_of(files, key, ms)
            out.add("references", "reference-not-found", "could_not_verify",
                    f"{key} could not be confirmed. Check it by hand.", severe,
                    file=file, line=line, evidence=entry["reason"])
        elif status == "mismatch":
            fields = [d["field"] for d in entry["differences"]]
            mild = fields == ["year"]
            message = f"{key} differs from the record found in the {', '.join(fields)}."
            if graded:
                message += " The venue counts this as " + ("a mild violation." if mild else "a severe violation if the entry is at fault.")
            shown = "; ".join(f"{d['field']}: {_short(d['bib'])} in the entry, {_short(d['found'])} in the record"
                              for d in entry["differences"])
            file, line = _line_of(files, key, ms)
            out.add("references", "reference-mild" if mild else "reference-mismatch", "looks_wrong", message,
                    mild_rule if mild else severe, file=file, line=line, evidence=shown)


def _short(value) -> str:
    if value is None:
        return "nothing"
    text = ", ".join(map(str, value)) if isinstance(value, list) else str(value)
    return text if len(text) <= 80 else text[:77] + "..."
