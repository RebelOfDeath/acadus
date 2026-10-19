"""Parsers for meeting transcripts: WebVTT, SRT, plain text with `Speaker: text` lines, and a JSON list.

Each parser returns cues `{label, text, start, end}` (`label` is None when a line names no speaker, `start` and `end`
are seconds from the start of the recording or None), and `merge` joins consecutive cues of one label into turns
`{n, label, text, start?, end?}`. Nothing here reads a knowledge base or a model; a format that yields no cue is a
`KBError` that says so, so a wrong `--format` is noticed at import and not at publish."""
from __future__ import annotations

import html
import json
import math
import re

from acadus_kb.kb import KBError

FORMATS = ("vtt", "srt", "txt", "json")
NO_LABEL = "(no speaker)"
LABEL_MAX = 60

TIME = r"(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?"
TIMING_RE = re.compile(rf"^\s*{TIME}\s*-->\s*{TIME}")
VOICE_RE = re.compile(r"<v(?:\.[^\s>]{0,40})?\s+([^>]{0,200})>", re.IGNORECASE)       # bounded: a stray `<v` cannot scan to the end
TAG_RE = re.compile(r"</?[A-Za-z][^>]{0,200}>|<\d{1,3}:\d{2}[^>]{0,60}>")
STAMP_RE = re.compile(r"^\s*[\[(]?(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?[\])]?\s+")
# `Name: text`: a name of at most six words (letters, digits, spaces, and . ' - @ & / ( )) with no comma.
LABEL_LINE_RE = re.compile(r"^\s*(?P<label>[^\W_][\w .'\-@&/()]{0,%d}?)\s*:\s+(?P<text>\S.*)$" % LABEL_MAX)
NOT_NAMES = {"note", "notes", "http", "https", "ps", "todo", "action", "decision", "agenda", "re", "fwd", "question",
             "answer", "update", "summary"}
CREDIBLE = 0.25         # a file whose lines start with a name less often than this has no speaker names


def seconds(h, m, s, ms) -> float:
    return int(h or 0) * 3600 + int(m) * 60 + int(s) + (int((ms or "0").ljust(3, "0")) / 1000)


def _timing(line: str):
    m = TIMING_RE.match(line)
    if not m:
        return None
    g = m.groups()
    return seconds(*g[:4]), seconds(*g[4:])


def clean(text: str) -> str:
    """Whitespace collapsed to single spaces, HTML entities decoded."""
    return " ".join(html.unescape(text or "").split())


def split_label(line: str) -> tuple[str | None, str]:
    """`(label, text)` of a `Name: text` line, or `(None, text)`. A leading time stamp is dropped. Words that are
    not names (`Note:`, `http:`) and labels of more than six words are not labels."""
    body = STAMP_RE.sub("", line, count=1)
    m = LABEL_LINE_RE.match(body)
    if not m:
        return None, clean(body)
    label = m.group("label").strip()
    if not label or label.lower() in NOT_NAMES or len(label.split()) > 6:
        return None, clean(body)
    return label, clean(m.group("text"))


def _blocks(text: str) -> list[list[str]]:
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    blocks, cur = [], []
    for line in text.split("\n"):
        if line.strip():
            cur.append(line)
        elif cur:
            blocks.append(cur)
            cur = []
    if cur:
        blocks.append(cur)
    return blocks


def _label_all(items: list[tuple], voices: bool) -> list[dict]:
    """Cues from `(start, end, line)` items. A WebVTT voice tag `<v Name>` names the speaker of what follows it (also in
    the middle of a line); otherwise a `Name:` prefix does, but only when enough lines have one (`CREDIBLE`), so a file
    without speaker names does not get a "speaker" out of every sentence with a colon in it. A line with no name
    continues the speaker before it."""
    pieces = []                                            # (start, end, label, text, tagged)
    for start, end, line in items:
        if voices and VOICE_RE.search(line):
            pos, label = 0, None
            for m in VOICE_RE.finditer(line):
                if m.start() > pos:
                    pieces.append((start, end, label, TAG_RE.sub("", line[pos:m.start()]), label is not None))
                label, pos = clean(m.group(1)) or None, m.end()
            pieces.append((start, end, label, TAG_RE.sub("", line[pos:]), label is not None))
        else:
            pieces.append((start, end, None, TAG_RE.sub("", line), False))
    plain = [p for p in pieces if not p[4]]
    named = [p for p in plain if split_label(p[3])[0] is not None]
    credible = bool(named) and len(named) / len(plain) >= CREDIBLE
    cues, last = [], None
    for start, end, label, chunk, tagged in pieces:
        if tagged:
            chunk = clean(chunk)
        elif credible:
            label, chunk = split_label(chunk)
        else:
            chunk = clean(chunk)
        if label is None:
            label = last
        else:
            last = label
        if chunk:
            cues.append({"label": label, "text": chunk, "start": start, "end": end})
    return cues


def parse_vtt(text: str) -> list[dict]:
    items = []
    for block in _blocks(text):
        at = next((i for i, l in enumerate(block) if _timing(l)), None)
        if at is None:
            continue                                       # WEBVTT, NOTE, STYLE, and REGION blocks
        start, end = _timing(block[at])
        items += [(start, end, l) for l in block[at + 1:]]
    return _label_all(items, voices=True)


def parse_srt(text: str) -> list[dict]:
    items = []
    for block in _blocks(text):
        at = next((i for i, l in enumerate(block[:3]) if _timing(l)), None)
        if at is None:
            continue
        start, end = _timing(block[at])
        items += [(start, end, re.sub(r"^\s*-\s+", "", l)) for l in block[at + 1:]]
    return _label_all(items, voices=False)


def parse_txt(text: str) -> list[dict]:
    lines = [l for l in text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n").split("\n") if l.strip()]
    items = []
    for l in lines:
        m = STAMP_RE.match(l)
        items.append((seconds(*m.groups()) if m else None, None, l))
    return _label_all(items, voices=False)


def _time_value(value):
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, str):
        m = re.fullmatch(r"\s*" + TIME + r"\s*", value)
        if m:
            return seconds(*m.groups())
        try:
            v = float(value)
        except ValueError:
            return None
        return v if math.isfinite(v) else None
    return None


def _label_text(value):
    """A speaker label as text: a string as it is, a number or boolean as its string form (`0` is the label "0",
    not a missing speaker); None for a missing or empty one."""
    if value is None:
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, str):
        return clean(value) or None
    return None


def parse_json(text: str, notes: list | None = None) -> list[dict]:
    try:
        data = json.loads(text.lstrip("﻿"))
    except ValueError as e:
        raise KBError(f"not JSON: {e}")
    if isinstance(data, dict):
        for key in ("turns", "segments", "utterances", "transcript", "items"):
            if isinstance(data.get(key), list):
                data = data[key]
                break
    if not isinstance(data, list):
        raise KBError("a JSON transcript is a list of {speaker, text, start?, end?} objects")
    cues, numeric = [], set()
    for i, item in enumerate(data, start=1):
        if not isinstance(item, dict):
            raise KBError(f"JSON transcript entry {i} is not an object")
        label = None
        for k in ("speaker", "label", "name"):
            label = _label_text(item.get(k))
            if label is not None:
                if not isinstance(item.get(k), str):
                    numeric.add(label)
                break
        body = item.get("text")
        if not isinstance(body, str):
            raise KBError(f"JSON transcript entry {i} has no text")
        start = next((_time_value(item[k]) for k in ("start", "start_time", "begin") if k in item), None)
        end = next((_time_value(item[k]) for k in ("end", "end_time", "stop") if k in item), None)
        if clean(body):
            cues.append({"label": label, "text": clean(body), "start": start, "end": end})
    if numeric and notes is not None:
        notes.append("speaker labels that were numbers or booleans in the file are read as text: "
                     + ", ".join(sorted(numeric)[:10]))
    return cues


PARSERS = {"vtt": parse_vtt, "srt": parse_srt, "txt": parse_txt, "json": parse_json}


def detect(name: str, text: str) -> str:
    """The format of a file: its extension when it is one of the four, else what the text looks like."""
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext in FORMATS:
        return ext
    head = text.lstrip("﻿").lstrip()
    if head.startswith("WEBVTT"):
        return "vtt"
    if head[:1] in "[{":
        try:
            json.loads(text)
            return "json"
        except ValueError:
            pass
    if any(_timing(l) for l in text.splitlines()[:30]):
        return "srt"
    return "txt"


def _split(text: str, limit: int) -> list[str]:
    """`text` in pieces of at most `limit` characters, cut after a sentence end or at whitespace in the second half of the
    window when there is one, else at the limit."""
    out = []
    while len(text) > limit:
        window = text[:limit]
        cut = max(window.rfind(". ", limit // 2), window.rfind("? ", limit // 2), window.rfind("! ", limit // 2))
        cut = cut + 1 if cut >= 0 else window.rfind(" ", limit // 2)
        if cut <= 0:
            cut = limit
        out.append(text[:cut].strip())
        text = text[cut:].lstrip()
    if text:
        out.append(text)
    return [p for p in out if p]


def _good(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and v >= 0


def merge(cues: list[dict], max_turn_chars: int = 20000, notes: list | None = None) -> list[dict]:
    """Turns from cues: consecutive cues of one label become one turn (texts joined with a space, the first start, the
    last end), numbered from 1; a turn longer than `max_turn_chars` becomes several turns of the same speaker, cut at
    a sentence or whitespace boundary. A cue with no label is the label `(no speaker)`. A start or end that is not a
    finite number of at least 0, or an end before its start, is dropped from its turn (and noted)."""
    groups: list[dict] = []
    for c in cues:
        label = c["label"] or NO_LABEL
        if groups and groups[-1]["label"] == label:
            g = groups[-1]
            g["parts"].append(c["text"])
            if c.get("end") is not None:
                g["end"] = c["end"]
            if g["start"] is None and c.get("start") is not None:
                g["start"] = c["start"]
            continue
        groups.append({"label": label, "parts": [c["text"]], "start": c.get("start"), "end": c.get("end")})
    turns: list[dict] = []
    dropped = 0
    for g in groups:
        start, end = g["start"], g["end"]
        if start is not None and not _good(start):
            start, dropped = None, dropped + 1
        if end is not None and (not _good(end) or (start is not None and end < start)):
            end, dropped = None, dropped + 1
        pieces = _split(" ".join(g["parts"]), max(100, int(max_turn_chars)))
        for i, piece in enumerate(pieces):
            t = {"n": len(turns) + 1, "label": g["label"], "text": piece}
            if i == 0 and start is not None:
                t["start"] = round(float(start), 3)
            if i == len(pieces) - 1 and end is not None:
                t["end"] = round(float(end), 3)
            turns.append(t)
    if dropped and notes is not None:
        notes.append(f"{dropped} start or end time(s) were not a number of at least 0 (or an end came before its start) "
                     "and were left out")
    return turns


def parse(text: str, fmt: str, notes: list | None = None, max_turn_chars: int = 20000) -> list[dict]:
    """The turns of `text` read as `fmt`; a KBError when the format is unknown or no turn is found. Things a person
    should know about the file (numeric labels, unusable times) are appended to `notes` when given."""
    if fmt not in PARSERS:
        raise KBError(f"format must be one of {', '.join(FORMATS)}, not {fmt!r}")
    cues = parse_json(text, notes) if fmt == "json" else PARSERS[fmt](text)
    turns = merge(cues, max_turn_chars, notes)
    if not turns:
        raise KBError(f"no turns were found reading the file as {fmt}; check the file or pass --format "
                      f"({', '.join(f for f in FORMATS if f != fmt)})")
    return turns


def clock(seconds_: float | None) -> str:
    """`H:MM:SS` for a start time, or an empty string."""
    if not _good(seconds_):
        return ""
    s = int(seconds_)
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}"
