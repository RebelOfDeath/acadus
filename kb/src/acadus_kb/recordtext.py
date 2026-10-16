"""Byte-exact edits of a paper record's text: the `reading` block in the
frontmatter and the verbatim `## Notes` tail. Kind conversion and
`strip_personal` use these instead of parsing and re-rendering, so every byte
they do not mean to touch survives (a human_reviewed record may differ from a
fresh render, and a re-render would silently change it)."""
from __future__ import annotations

import re

from .kb import KBError
from .markdown import yaml_dump, yaml_load

NOTES_HEADING = re.compile(r"^## Notes[ \t\r]*$", re.M)
# A key that starts a top-level frontmatter entry.
_TOP_KEY = re.compile(r"^([A-Za-z_][A-Za-z0-9_-]*):")
# Keys that follow `reading` in a canonical record (records.PAPER_KEY_ORDER).
_AFTER_READING = ("concepts", "challenges", "claims", "related_work", "mentions", "claim_links", "cites",
                  "cited_by_count_external", "delta", "extraction", "human_reviewed")


def _frontmatter(text: str) -> tuple[list[str], int, int]:
    """(frontmatter lines, index where the frontmatter text ends, where the body starts)."""
    if not text.startswith("---"):
        raise KBError("missing frontmatter block")
    end = text.find("\n---", 3)
    if end == -1:
        raise KBError("unterminated frontmatter block")
    nl = text.find("\n", end + 1)
    return text[3:end].split("\n"), end, (nl + 1 if nl != -1 else len(text))


def _assemble(text: str, lines: list[str], end: int) -> str:
    return text[:3] + "\n".join(lines) + text[end:]


def _block(lines: list[str], key: str) -> tuple[int, int] | None:
    """[start, stop) of a top-level key and its indented continuation, minus
    trailing blank lines."""
    start = next((i for i, l in enumerate(lines) if l.startswith(f"{key}:")), None)
    if start is None:
        return None
    stop = start + 1
    while stop < len(lines) and (lines[stop].startswith((" ", "\t")) or not lines[stop].strip()):
        stop += 1
    while stop > start + 1 and not lines[stop - 1].strip():
        stop -= 1
    return start, stop


def reading_block(text: str) -> dict | None:
    lines, _, _ = _frontmatter(text)
    span = _block(lines, "reading")
    if span is None:
        return None
    data = yaml_load("\n".join(lines[span[0]:span[1]]))
    return data.get("reading") if isinstance(data, dict) else None


def swap_reading_for_added_at(text: str) -> tuple[str, dict]:
    """Removes the `reading` block and puts its `added_at` where it stood, as
    a top-level key. Returns the new text and the block."""
    lines, end, _ = _frontmatter(text)
    span = _block(lines, "reading")
    if span is None:
        raise KBError("no reading block")
    if _block(lines, "added_at") is not None:
        raise KBError("the record already has a top-level added_at")
    block = yaml_load("\n".join(lines[span[0]:span[1]]))["reading"]
    if not isinstance(block, dict) or not isinstance(block.get("added_at"), str):
        raise KBError("the reading block has no added_at date")
    lines[span[0]:span[1]] = yaml_dump({"added_at": block["added_at"]}).rstrip("\n").split("\n")
    return _assemble(text, lines, end), block


def swap_added_at_for_reading(text: str, block: dict) -> str:
    """The inverse: the top-level `added_at` becomes the `reading` block."""
    lines, end, _ = _frontmatter(text)
    chunk = yaml_dump({"reading": block}).rstrip("\n").split("\n")
    if _block(lines, "reading") is not None:
        raise KBError("the record already has a reading block")
    span = _block(lines, "added_at")
    if span is not None:
        lines[span[0]:span[1]] = chunk
        return _assemble(text, lines, end)
    at = next((i for i, l in enumerate(lines) if (m := _TOP_KEY.match(l)) and m.group(1) in _AFTER_READING), len(lines))
    lines[at:at] = chunk
    return _assemble(text, lines, end)


def added_at(text: str) -> str | None:
    lines, _, _ = _frontmatter(text)
    span = _block(lines, "added_at")
    if span is None:
        return None
    value = yaml_load("\n".join(lines[span[0]:span[1]])).get("added_at")
    return value if isinstance(value, str) else None


def drop_keys(text: str, keys: tuple[str, ...]) -> str:
    lines, end, _ = _frontmatter(text)
    for key in keys:
        span = _block(lines, key)
        if span is not None:
            del lines[span[0]:span[1]]
    return _assemble(text, lines, end)


def split_notes(text: str) -> tuple[str, str] | None:
    """(text through the `## Notes` heading line, the verbatim notes after
    it), or None when the record has no such heading. The notes are what
    `split_sections` calls the tail: everything after the heading's newline."""
    _, _, body_start = _frontmatter(text)
    m = NOTES_HEADING.search(text, body_start)
    if m is None:
        return None
    rest = text[m.end():]
    return text[:m.end()], rest[1:] if rest.startswith("\n") else ""


def with_notes(text: str, notes: str) -> str:
    """The record with its notes replaced; an empty value leaves just the heading."""
    parts = split_notes(text)
    if parts is None:
        raise KBError("the record has no ## Notes section")
    return parts[0] + "\n" + notes
