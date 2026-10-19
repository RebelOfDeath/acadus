"""The idea record as plain data: ids, the frontmatter, the version rules, and
the rendered body. Nothing here touches a KB, so what a file must look like is
decided in one place and the validator can compare a file with a fresh render.

The body is derived from the frontmatter alone (never from other files), so a
change to a paper an idea is grounded on cannot make the idea's file drift."""
from __future__ import annotations

import re

from acadus_kb.ids import STOPWORDS
from acadus_kb.markdown import join_doc, render_sections, split_doc, split_sections, table
from acadus_kb.util import normalize_label, now_utc, short_hash

TYPES = ("question", "idea", "hypothesis", "assumption", "decision")
STATUSES = ("draft", "active", "tested", "revised", "abandoned")
RELATIONS = ("supports", "contests", "extends", "about")           # grounding
LINK_RELATIONS = ("refines", "derived-from", "supersedes", "depends-on", "contributed-as")
STATES = ("suggested", "accepted")
LOCAL = "local"
DIR = "ideas"

# The one wording for an idea nothing backs yet; the body, `get`, `show`, and the tools all use it.
NO_GROUNDING = "No grounding yet."
ALL_STALE = "Every accepted grounding entry is stale."

SECTIONS = ["Statement", "Grounding", "Versions", "Links", "Notes"]
DERIVED = ["Statement", "Grounding", "Versions", "Links"]
KEY_ORDER = ["idea_id", "type", "title", "statement", "status", "version", "version_at", "version_by", "versions",
             "authors", "suggested_by", "created_at", "created_by", "updated_at", "grounding", "links", "sources"]
ID_RE = re.compile(r"^idea-[a-z0-9-]+-[a-z2-7]{6}$")


def rel_of(idea_id: str) -> str:
    return f"{DIR}/{idea_id}.md"


def id_of(rel: str) -> str:
    return rel.rsplit("/", 1)[-1][:-3]


def is_idea_id(node_id: str) -> bool:
    return bool(ID_RE.match(node_id or ""))


def slug_words(title: str, n: int = 5) -> str:
    """The first words of a title worth keeping, as a slug. Stopwords go, unless nothing else is left."""
    words = normalize_label(title).split()
    kept = [w for w in words if w not in STOPWORDS] or words
    return "-".join(kept[:n]) or "untitled"


def new_id(title: str, seed: str, taken=()) -> str:
    """`idea-<slug>-<6 chars>`, fixed at creation: a retitle never changes it. The hash is of the title and a
    seed (the creation time and author, or a proposal id); a collision draws again."""
    slug = slug_words(title)
    n = 0
    while True:
        suffix = short_hash(normalize_label(title), seed, str(n))
        idea_id = f"idea-{slug}-{suffix}"
        if idea_id not in taken:
            return idea_id
        n += 1


def order(fm: dict) -> dict:
    out = {k: fm[k] for k in KEY_ORDER if k in fm}
    out.update({k: v for k, v in fm.items() if k not in out})
    return out


def link_layer(link: dict) -> str:
    """The layer a link's idea lives in: `local` (this KB) unless the link names an upstream."""
    return link.get("layer") or LOCAL


AUTHOR_HOWS = ("created", "accepted", "edited", "contributed", "spoke")


def author(who: str, how: str | None = None, since: str | None = None) -> dict:
    """An author entry: `how` they became one (`AUTHOR_HOWS`) and `since` when. Old records have only the id."""
    out = {"id": who}
    if since:
        out["since"] = since
    if how:
        out["how"] = how
    return out


def add_author(fm: dict, who: str, how: str, now: str) -> dict:
    """The frontmatter with `who` as an author, unless they already are (the first `how` stays)."""
    if who.lower() in {a["id"].lower() for a in fm["authors"]}:
        return fm
    return {**fm, "authors": [*fm["authors"], author(who, how, now)]}


def is_author(fm: dict, who: str | None) -> bool:
    return bool(who) and who.strip().lower() in {a["id"].lower() for a in fm.get("authors") or []}


def blank(idea_id: str, *, type: str, title: str, statement: str, who: str, now: str, status: str = "draft",
          suggested_by: str | None = None, authors: list[dict] | None = None) -> dict:
    fm = {"idea_id": idea_id, "type": type, "title": title.strip(), "statement": statement.strip(), "status": status,
          "version": 1, "version_at": now, "version_by": who, "versions": [],
          "authors": authors or [author(who, "created", now)]}
    if suggested_by:
        fm["suggested_by"] = suggested_by
    fm.update({"created_at": now, "created_by": who, "updated_at": now, "grounding": [], "links": [], "sources": []})
    return order(fm)


def change(fm: dict, *, who: str, now: str, statement: str | None = None, type: str | None = None,
           title: str | None = None, status: str | None = None) -> tuple[dict, bool, bool]:
    """Applies an edit and returns `(frontmatter, changed, version_moved)`. A new statement or type makes a
    new version, and the old values go to `versions` first. A title or status change does not."""
    fm = dict(fm)
    new_statement = fm["statement"] if statement is None else statement.strip()
    new_type = fm["type"] if type is None else type
    moved = new_statement != fm["statement"] or new_type != fm["type"]
    changed = moved
    if moved:
        fm["versions"] = [*fm["versions"], {"version": fm["version"], "type": fm["type"], "statement": fm["statement"],
                                            "at": fm["version_at"], "by": fm["version_by"]}]
        fm.update(statement=new_statement, type=new_type, version=fm["version"] + 1, version_at=now, version_by=who)
        fm = add_author(fm, who, "edited", now)
    for key, value in (("title", title.strip() if title is not None else None), ("status", status)):
        if value is not None and value != fm[key]:
            fm[key] = value
            changed = True
    if changed:
        fm["updated_at"] = now
    return order(fm), changed, moved


# Rendering -------------------------------------------------------------------------

def _line(text: str) -> str:
    return " ".join(str(text or "").split())


def derived_sections(fm: dict) -> dict[str, str]:
    """The machine-owned sections, from the frontmatter alone."""
    names = ", ".join(a["id"] for a in fm.get("authors") or [])
    head = f"*{fm['type'].capitalize()}, {fm['status']}, version {fm['version']}. Authors: {names or 'none'}.*"
    out = {"Statement": f"{head}\n\n{fm['statement'].strip()}"}
    entries = fm.get("grounding") or []
    if not any(e["state"] == "accepted" for e in entries):
        grounding = NO_GROUNDING
    else:
        grounding = ""
    if entries:
        rows = [[f"`{e['target']}`", e["layer"], e["relation"], e["state"], _line(e["evidence"]), e.get("location") or ""]
                for e in entries]
        grounding = (grounding + "\n\n" if grounding else "") + table(
            ["Target", "Layer", "Relation", "State", "Evidence", "Location"], rows)
    out["Grounding"] = grounding
    versions = fm.get("versions") or []
    out["Versions"] = "\n".join(
        f"- Version {v['version']} ({v['type']}, {v['at']}, {v['by']}): {_line(v['statement'])}"
        for v in reversed(versions)) or "_No earlier versions._"
    links = fm.get("links") or []
    out["Links"] = "\n".join(
        f"- {l['relation']} " + (f"[[ideas/{l['idea']}]]" if link_layer(l) == LOCAL else f"`{l['layer']}:{l['idea']}`")
        + (f" (version {l['version']})" if l.get("version") else "") for l in links) or "_No links._"
    return out


def render(fm: dict, notes: str = "") -> str:
    fm = order(fm)
    return join_doc(fm, render_sections({**derived_sections(fm), "Notes": notes}, SECTIONS, tail="Notes"))


def parse(text: str) -> tuple[dict, dict[str, str]]:
    """The frontmatter and the body's sections of an idea file."""
    fm, body = split_doc(text)
    return fm, split_sections(body, SECTIONS, tail="Notes")


def drift(fm: dict, sections: dict[str, str]) -> list[str]:
    """The machine-owned sections that do not match a fresh render, by name."""
    fresh = derived_sections(fm)
    return [n for n in DERIVED if sections.get(n, "").strip() != fresh[n].strip()]


def stamp() -> str:
    return now_utc()


def check_text(title: str | None = None, statement: str | None = None) -> str | None:
    """Why a title or statement cannot go into a record, or None. The body is split on `## ` headings, so a
    statement may not start a line with one, and a title is one line."""
    if title is not None and (not title.strip() or "\n" in title.strip()):
        return "a title is one non-empty line"
    if statement is not None:
        if not statement.strip():
            return "a statement cannot be empty"
        if any(line.startswith("## ") for line in statement.splitlines()):
            return "a statement cannot contain a line that starts with '## '"
    return None


def history_problems(old: dict, new: dict, renaming: bool = False) -> list[str]:
    """How `new` breaks the version rules against `old`, the same file as it is on disk now. The version never
    goes down; earlier `versions` entries are never changed, only appended to; a new statement or type is
    exactly one new version whose old values are the last `versions` entry; nothing else moves the version.
    `renaming` is set only for `ideation authors map`: it lets `by` and `version_by` change (a rename of who wrote
    a version), and nothing else."""
    def anon(v):
        return {k: x for k, x in v.items() if k != "by"} if renaming else v
    try:
        ov, nv = old["version"], new["version"]
        oh, nh = list(old["versions"]), list(new["versions"])
        moved = (old["statement"], old["type"]) != (new["statement"], new["type"])
    except (KeyError, TypeError):
        return []
    if nv < ov:
        return [f"version goes down from {ov} to {nv}"]
    if [anon(v) for v in nh[:len(oh)]] != [anon(v) for v in oh]:
        return ["an earlier entry of versions was changed; versions are only appended to"]
    if moved:
        last = {"version": ov, "type": old["type"], "statement": old["statement"],
                "at": old.get("version_at"), "by": old.get("version_by")}
        if nv != ov + 1 or [anon(v) for v in nh] != [anon(v) for v in [*oh, last]] or nh[-1].get("by") != last["by"]:
            return [f"a new statement or type must be version {ov + 1} and append the old statement, type, time, and author "
                    f"of version {ov} to versions"]
        return []
    if nv != ov or [anon(v) for v in nh] != [anon(v) for v in oh]:
        return ["the version moved without a change of statement or type"]
    if old.get("version_at") != new.get("version_at") or (
            not renaming and old.get("version_by") != new.get("version_by")):
        return ["version_at and version_by changed without a new version"]
    return []
