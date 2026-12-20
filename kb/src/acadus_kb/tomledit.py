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


class UnsafeEdit(ValueError):
    """The table cannot be edited in place without risking the file's meaning."""


def unsafe_form(text: str, section: str) -> str | None:
    """Why `[section]` is declared in a form `set_value` cannot edit safely, or None: an inline table
    (`kb = {...}`), dotted keys (`kb.id = ...`) before the first table, or a header written with spaces or quotes."""
    pre = re.compile(rf"^\s*(['\"]?){re.escape(section)}\1\s*(=|\.)")
    hdr = re.compile(rf"^\s*\[\s*(['\"]?){re.escape(section)}\1\s*\]")
    exact = re.compile(rf"^\[{re.escape(section)}\]\s*(#.*)?\r?$")
    in_top = True
    for line in text.split("\n"):
        if line.lstrip().startswith("["):
            in_top = False
            if hdr.match(line) and not exact.match(line):
                return f"[{section}] is written with spaces or quotes in its header"
        elif in_top and pre.match(line):
            return f"{section} is defined as an inline table or with dotted keys"
    return None


def set_value(text: str, section: str, key: str, value) -> str:
    """Sets `key` under `[section]`, creating the key or the section when
    missing. A value spread over several lines (an array) is replaced whole. A file with CRLF line endings keeps
    them. Raises UnsafeEdit when the section is declared in a form that cannot be edited safely."""
    why = unsafe_form(text, section)
    if why:
        raise UnsafeEdit(why)
    crlf = "\r\n" in text
    eol = "\r\n" if crlf else "\n"
    lines = text.split("\n")
    head = re.compile(rf"^\[{re.escape(section)}\]\s*(#.*)?$")
    start = next((i for i, l in enumerate(lines) if head.match(l)), None)
    new = f"{key} = {literal(value)}" + ("\r" if crlf else "")
    if start is None:
        sep = "" if not text or text.endswith(eol * 2) else (eol if text.endswith("\n") else eol * 2)
        return text + sep + f"[{section}]{eol}{new.rstrip(chr(13))}{eol}"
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
