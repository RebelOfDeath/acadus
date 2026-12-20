"""Markdown-with-frontmatter documents: parsing, deterministic YAML, body
sections, and GENERATED blocks. Strict about the human-owned tail of every file."""
from __future__ import annotations

import re

import yaml

_TIMESTAMP = "tag:yaml.org,2002:timestamp"

_BaseLoader = getattr(yaml, "CSafeLoader", yaml.SafeLoader)
_BaseDumper = getattr(yaml, "CSafeDumper", yaml.SafeDumper)


class _Loader(_BaseLoader):
    """Safe loader that keeps dates as strings, so a frontmatter value
    round-trips byte-for-byte and never turns into a datetime object."""


class _Dumper(_BaseDumper):
    pass


def _strip_timestamps(cls):
    cls.yaml_implicit_resolvers = {
        k: [(tag, rx) for tag, rx in v if tag != _TIMESTAMP]
        for k, v in cls.yaml_implicit_resolvers.items()
    }


_strip_timestamps(_Loader)
_strip_timestamps(_Dumper)


def _str_representer(dumper, data):
    style = "|" if "\n" in data else None
    return dumper.represent_scalar("tag:yaml.org,2002:str", data, style=style)


_Dumper.add_representer(str, _str_representer)


def yaml_load(text: str):
    return yaml.load(text, Loader=_Loader)


def yaml_dump(data) -> str:
    return yaml.dump(data, Dumper=_Dumper, sort_keys=False, allow_unicode=True, width=10**6, default_flow_style=False)


class FrontmatterError(ValueError):
    pass


def split_doc(text: str) -> tuple[dict, str]:
    """Returns (frontmatter, body). Body starts after the closing '---' line."""
    if not text.startswith("---"):
        raise FrontmatterError("missing frontmatter block")
    end = text.find("\n---", 3)
    if end == -1:
        raise FrontmatterError("unterminated frontmatter block")
    fm = yaml_load(text[3:end]) or {}
    if not isinstance(fm, dict):
        raise FrontmatterError("frontmatter is not a mapping")
    nl = text.find("\n", end + 1)
    body = text[nl + 1:] if nl != -1 else ""
    return fm, body


def join_doc(fm: dict, body: str) -> str:
    return f"---\n{yaml_dump(fm).strip()}\n---\n\n{body.lstrip(chr(10))}"


def split_sections(body: str, names: list[str], tail: str | None = None) -> dict[str, str]:
    """Splits a body on the known '## <name>' headings only, so a human who
    writes their own '## heading' inside the tail section keeps it. The tail
    section (Notes or Discussion) runs verbatim to the end of the file."""
    out: dict[str, str] = {}
    lines = body.split("\n")
    heads = []
    wanted = set(names)
    for i, line in enumerate(lines):
        m = re.match(r"^## (.+?)\s*$", line)
        if m and m.group(1) in wanted and m.group(1) not in {h[1] for h in heads}:
            heads.append((i, m.group(1)))
            if tail and m.group(1) == tail:
                break
    for idx, (i, name) in enumerate(heads):
        stop = heads[idx + 1][0] if idx + 1 < len(heads) else len(lines)
        chunk = "\n".join(lines[i + 1:stop])
        out[name] = chunk if name == tail else chunk.strip("\n")
    return out


def render_sections(sections: dict[str, str], order: list[str], tail: str | None = None) -> str:
    parts = []
    for name in order:
        content = sections.get(name, "")
        if name == tail:
            parts.append(f"## {name}\n{content}")
        else:
            parts.append(f"## {name}\n{content}".rstrip() + "\n")
    return "\n".join(parts)


def begin_marker(name: str) -> str:
    return f"<!-- BEGIN GENERATED: {name} -->"


def end_marker(name: str) -> str:
    return f"<!-- END GENERATED: {name} -->"


def get_block(text: str, name: str) -> str | None:
    b, e = begin_marker(name), end_marker(name)
    if text.count(b) != 1 or text.count(e) != 1:
        return None
    start = text.index(b) + len(b)
    stop = text.index(e)
    if stop < start:
        return None
    return text[start:stop].strip("\n")


def set_block(text: str, name: str, content: str) -> str:
    b, e = begin_marker(name), end_marker(name)
    if text.count(b) != 1 or text.count(e) != 1 or text.index(e) < text.index(b):
        raise FrontmatterError(f"GENERATED block '{name}' markers are missing or damaged")
    start = text.index(b) + len(b)
    stop = text.index(e)
    inner = f"\n{content.strip(chr(10))}\n" if content.strip() else "\n"
    return text[:start] + inner + text[stop:]


def blocks_intact(text: str, names: list[str]) -> list[str]:
    return [n for n in names if get_block(text, n) is None]


def table(headers: list[str], rows: list[list]) -> str:
    def cell(v) -> str:
        return ("" if v is None else str(v)).replace("|", "\\|").replace("\n", " ").strip()
    lines = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    lines += ["| " + " | ".join(cell(v) for v in r) + " |" for r in rows]
    return "\n".join(lines)
