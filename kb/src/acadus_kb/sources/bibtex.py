"""The `bibtex` source: a small, dependency-free BibTeX reader."""
from __future__ import annotations

import re
from pathlib import Path

from ..ids import normalize_arxiv, normalize_doi
from . import Candidate

_ACCENTS = {
    '"': {"a": "ä", "o": "ö", "u": "ü", "A": "Ä", "O": "Ö", "U": "Ü", "e": "ë", "i": "ï"},
    "'": {"a": "á", "e": "é", "i": "í", "o": "ó", "u": "ú", "E": "É", "c": "ć", "n": "ń", "s": "ś", "z": "ź"},
    "`": {"a": "à", "e": "è", "i": "ì", "o": "ò", "u": "ù"},
    "^": {"a": "â", "e": "ê", "i": "î", "o": "ô", "u": "û"},
    "~": {"n": "ñ", "a": "ã", "o": "õ"},
    "c": {"c": "ç", "C": "Ç", "s": "ş"},
    "v": {"c": "č", "s": "š", "z": "ž", "r": "ř", "e": "ě", "C": "Č", "S": "Š", "Z": "Ž"},
}
_SPECIAL = {r"\ss": "ß", r"\o": "ø", r"\O": "Ø", r"\ae": "æ", r"\aa": "å", r"\l": "ł", r"\L": "Ł", r"\&": "&", r"\%": "%", r"\_": "_"}


def detex(value: str) -> str:
    def accent(m):
        table = _ACCENTS.get(m.group(1), {})
        return table.get(m.group(2), m.group(2))

    value = re.sub(r"\\([\"'`^~cv])\s*\{?\s*\\?([A-Za-z])\s*\}?", accent, value)
    for k, v in _SPECIAL.items():
        value = re.sub(re.escape(k) + r"(?![A-Za-z])\{?\}?", v, value)
    value = re.sub(r"\\(emph|textit|textbf|textsc|texttt|mathrm)\s*", "", value)
    value = value.replace("{", "").replace("}", "").replace("~", " ")
    return re.sub(r"\s+", " ", value).strip()


def _read_value(text: str, i: int) -> tuple[str, int]:
    while i < len(text) and text[i].isspace():
        i += 1
    if i >= len(text):
        return "", i
    if text[i] == "{":
        depth, j = 0, i
        while j < len(text):
            if text[j] == "{":
                depth += 1
            elif text[j] == "}":
                depth -= 1
                if depth == 0:
                    return text[i + 1:j], j + 1
            j += 1
        return text[i + 1:], len(text)
    if text[i] == '"':
        j, depth = i + 1, 0
        while j < len(text):
            if text[j] == "{":
                depth += 1
            elif text[j] == "}":
                depth -= 1
            elif text[j] == '"' and depth == 0 and text[j - 1] != "\\":
                return text[i + 1:j], j + 1
            j += 1
        return text[i + 1:], len(text)
    m = re.match(r"[^,}\s#]+", text[i:])
    return (m.group(0), i + m.end()) if m else ("", i)


def parse_bibtex(text: str) -> list[dict]:
    entries, strings = [], {}
    i = 0
    while True:
        m = re.compile(r"@\s*([A-Za-z]+)\s*[{(]").search(text, i)
        if not m:
            break
        kind = m.group(1).lower()
        i = m.end()
        if kind in ("comment", "preamble"):
            _, i = _read_value(text, m.end() - 1)
            continue
        if kind == "string":
            km = re.match(r"\s*([A-Za-z0-9_:-]+)\s*=", text[i:])
            if km:
                val, i = _read_value(text, i + km.end())
                strings[km.group(1).lower()] = val
            continue
        km = re.match(r"\s*([^,\s]+)\s*,", text[i:])
        if not km:
            continue
        entry = {"ENTRYTYPE": kind, "ID": km.group(1)}
        i += km.end()
        while i < len(text):
            fm = re.match(r"\s*([A-Za-z0-9_:.-]+)\s*=", text[i:])
            if not fm:
                close = re.match(r"\s*[})]", text[i:])
                if close:
                    i += close.end()
                break
            name = fm.group(1).lower()
            i += fm.end()
            parts = []
            while True:
                bare = text[i:].lstrip()[:1] not in ("{", '"')
                val, i = _read_value(text, i)
                parts.append(strings.get(val.lower(), val) if bare else val)
                hm = re.match(r"\s*#", text[i:])
                if not hm:
                    break
                i += hm.end()
            entry[name] = "".join(parts)
            cm = re.match(r"\s*,", text[i:])
            if cm:
                i += cm.end()
        entries.append(entry)
    return entries


def split_authors(value: str) -> list[str]:
    names = []
    for raw in re.split(r"\s+and\s+", value or "", flags=re.IGNORECASE):
        raw = detex(raw)
        if not raw or raw.lower() == "others":
            continue
        if "," in raw:
            last, _, first = raw.partition(",")
            raw = f"{first.strip()} {last.strip()}".strip()
        names.append(raw)
    return names


def _file_field(value: str, base: Path) -> Path | None:
    """Finds a PDF in the Zotero (`Desc:/path.pdf:application/pdf`), JabRef
    (`:path.pdf:PDF`), and Better BibTeX (`/path.pdf`) file-field styles."""
    for match in re.findall(r"((?:[A-Za-z]:\\)?[^:;{}]+\.pdf)", value or "", re.IGNORECASE):
        p = Path(match.strip()).expanduser()
        p = p if p.is_absolute() else base / p
        if p.exists():
            return p
    return None


def entry_to_candidate(e: dict, origin: str, base: Path, config=None) -> Candidate:
    status_field = (config.get("sources.bibtex.reading_status_field") if config else None) or "readstatus"
    default_status = (config.get("sources.bibtex.default_status") if config else None) or "unread"
    raw_status = (e.get(status_field) or "").strip().lower()
    status = raw_status if raw_status in ("unread", "skimmed", "reading", "read") else default_status
    arx = None
    if (e.get("archiveprefix") or e.get("eprinttype") or "").lower() == "arxiv" or re.match(r"^\d{4}\.\d{4,5}", e.get("eprint", "")):
        arx = normalize_arxiv(e.get("eprint"))
    doi = normalize_doi(e.get("doi"))
    year_m = re.search(r"\d{4}", e.get("year") or e.get("date") or "")
    tags = [t.strip() for t in re.split(r"[,;]", detex(e.get("keywords", ""))) if t.strip()]
    return Candidate(
        source="bibtex", origin=f"{origin}#{e['ID']}", title=detex(e.get("title", "")) or None,
        authors=split_authors(e.get("author", "")), year=int(year_m.group(0)) if year_m else None,
        venue=detex(e.get("journal") or e.get("booktitle") or e.get("journaltitle") or "") or None,
        abstract=detex(e.get("abstract", "")) or None, url=e.get("url") or None,
        source_ids={k: v for k, v in {"doi": doi, "arxiv": arx}.items() if v},
        pdf_path=_file_field(e.get("file", ""), base), reading_status=status, tags=tags,
    )


def candidates_from_bib(path: Path, consume: bool = True, config=None) -> list[Candidate]:
    entries = parse_bibtex(path.read_text(encoding="utf-8", errors="replace"))
    out = [entry_to_candidate(e, str(path), path.parent, config) for e in entries if e.get("title")]
    if consume and out:
        out[-1].consume.append(path)
    return out
