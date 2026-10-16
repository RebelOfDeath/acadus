"""Minimal in-place edits of acadus-kb.toml. The file is user-written, so a
change replaces one value and leaves every comment and other line alone."""
from __future__ import annotations

import json
import re


def literal(value) -> str:
    """A TOML literal for a string or a list of strings."""
    if isinstance(value, list):
        return "[" + ", ".join(json.dumps(v, ensure_ascii=False) for v in value) + "]"
    return json.dumps(value, ensure_ascii=False)


def _depth(line: str) -> int:
    """Net open brackets on a line, ignoring strings and comments."""
    depth, quote = 0, None
    for ch in line:
        if quote:
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == "#":
            break
        elif ch == "[":
            depth += 1
        elif ch == "]":
            depth -= 1
    return depth


def set_value(text: str, section: str, key: str, value) -> str:
    """Sets `key` under `[section]`, creating the key or the section when
    missing. A value spread over several lines (an array) is replaced whole."""
    lines = text.split("\n")
    head = re.compile(rf"^\[{re.escape(section)}\]\s*(#.*)?$")
    start = next((i for i, l in enumerate(lines) if head.match(l)), None)
    new = f"{key} = {literal(value)}"
    if start is None:
        sep = "" if not text or text.endswith("\n\n") else ("\n" if text.endswith("\n") else "\n\n")
        return text + sep + f"[{section}]\n{new}\n"
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("[")), len(lines))
    key_re = re.compile(rf"^{re.escape(key)}\s*=")
    for i in range(start + 1, end):
        if key_re.match(lines[i]):
            stop = i + 1
            depth = _depth(lines[i].split("=", 1)[1])
            while depth > 0 and stop < end:
                depth += _depth(lines[stop])
                stop += 1
            lines[i:stop] = [new]
            return "\n".join(lines)
    last = start
    for i in range(start + 1, end):
        if lines[i].strip():
            last = i
    lines.insert(last + 1, new)
    return "\n".join(lines)
