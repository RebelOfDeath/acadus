"""Section structure of acquired text: headings preserved by the acquire
stage are what `location` fields name, what the card budget selects by, and
where index chunks are cut."""
from __future__ import annotations

import bisect
import re

HEADING_RE = re.compile(
    r"^(?:#{1,6}\s+(?P<md>.+?)|\*\*(?P<bold>(?:\d+(?:\.\d+)*\.?\s+)?[A-Z][^*\n]{1,90})\*\*)\s*$",
    re.MULTILINE,
)

PRIORITY = [
    ("abstract", r"\babstract\b"),
    ("introduction", r"\bintroduction\b"),
    ("results", r"\b(results?|findings|evaluation|experiments?)\b"),
    ("discussion", r"\b(discussion|implications|limitations|threats to validity)\b"),
    ("conclusion", r"\b(conclusions?|concluding remarks|summary|future work)\b"),
]


def headings(text: str) -> list[tuple[int, str]]:
    out = []
    for m in HEADING_RE.finditer(text):
        title = (m.group("md") or m.group("bold") or "").strip().strip("*# ").strip()
        if title and len(title) <= 120:
            out.append((m.start(), title))
    return out


def sections(text: str) -> list[dict]:
    """[{heading, start, end}] covering the text; a preamble before the first
    heading is its own section with heading 'Front matter'."""
    hs = headings(text)
    out = []
    if not hs or hs[0][0] > 0:
        out.append({"heading": "Front matter", "start": 0, "end": hs[0][0] if hs else len(text)})
    for i, (pos, title) in enumerate(hs):
        out.append({"heading": title, "start": pos, "end": hs[i + 1][0] if i + 1 < len(hs) else len(text)})
    return [s for s in out if s["end"] > s["start"]]


def section_at(text_sections: list[dict], offset: int) -> str | None:
    starts = [s["start"] for s in text_sections]
    i = bisect.bisect_right(starts, offset) - 1
    return text_sections[i]["heading"] if i >= 0 else None


def page_at(page_map: list[list[int]] | None, offset: int) -> int | None:
    if not page_map:
        return None
    starts = [p[0] for p in page_map]
    i = bisect.bisect_right(starts, offset) - 1
    return page_map[i][1] if i >= 0 else None


def select_for_budget(text: str, max_chars: int) -> tuple[str, bool]:
    """The whole text when it fits; else abstract, introduction, results,
    discussion, and conclusion sections, in that order, up to the budget.
    Returns (text, truncated)."""
    if len(text) <= max_chars:
        return text, False
    secs = sections(text)
    chosen: list[dict] = []
    front = [s for s in secs if s["heading"] == "Front matter"]
    for s in front[:1]:
        chosen.append({**s, "end": min(s["end"], s["start"] + 4000)})
    for _, pattern in PRIORITY:
        for s in secs:
            if s in chosen or s["heading"] == "Front matter":
                continue
            if re.search(pattern, s["heading"], re.IGNORECASE):
                chosen.append(s)
    out, used = [], 0
    for s in chosen:
        piece = text[s["start"]:s["end"]]
        if used + len(piece) > max_chars:
            piece = piece[:max(0, max_chars - used)]
        if piece:
            out.append(piece)
            used += len(piece)
        if used >= max_chars:
            break
    if used < max_chars // 4:
        return text[:max_chars], True
    return "\n\n[...]\n\n".join(out), True


def chunks(text: str, max_chars: int = 2000) -> list[tuple[str, str]]:
    """(section, text) chunks cut at headings, capped near max_chars at
    paragraph boundaries."""
    out = []
    for s in sections(text):
        body = text[s["start"]:s["end"]].strip()
        while body:
            if len(body) <= max_chars:
                out.append((s["heading"], body))
                break
            cut = body.rfind("\n\n", 0, max_chars)
            if cut < max_chars // 2:
                cut = body.rfind(". ", 0, max_chars)
                cut = cut + 1 if cut >= max_chars // 2 else max_chars
            out.append((s["heading"], body[:cut].strip()))
            body = body[cut:].strip()
    return out
