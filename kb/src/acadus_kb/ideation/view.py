"""Reading ideas: one idea as `get` and `show` present it, and the list the `ideas` tool and
`ideation list` share. Staleness is computed here, on read, from the other files; it is never stored."""
from __future__ import annotations

from acadus_kb import index
from acadus_kb.kb import KBError, Store
from acadus_kb.query import concept_scope

from . import model, ops
from .grounding import Grounder


def idea_view(kb, node_id: str, user=None) -> dict:
    """The record of one idea with its history, its grounding (each target's label and layer, and whether the
    entry is stale), its links resolved, and the `grounded` flag. An idea with no accepted grounding says so."""
    store = Store(kb)
    node_id = node_id.strip()
    if not model.is_idea_id(node_id):
        raise KBError(f"no idea {node_id!r}")
    rel = model.rel_of(node_id)
    text = store.read(rel)
    if text is None:
        raise KBError(f"no idea {node_id!r}")
    fm, sections = model.parse(text)
    grounder = Grounder(kb, store)
    described = [grounder.describe(e) for e in fm.get("grounding") or []]
    accepted = [e for e in described if e["state"] == "accepted"]
    grounded = any(not e["stale"] for e in accepted)
    links = []
    for link in fm.get("links") or []:
        row = {**link}
        try:
            other, _ = ops.load(store, link["idea"])
            row.update(title=other["title"], status=other["status"], current_version=other["version"], exists=True, missing=False)
        except KBError:
            row.update(title=None, status=None, exists=False, missing=True)
        links.append(row)
    out = {"kind": "idea", "id": fm["idea_id"], "path": rel, "frontmatter": fm, "sections": sections, "markdown": text,
           "current": {"version": fm["version"], "type": fm["type"], "statement": fm["statement"],
                       "at": fm["version_at"], "by": fm["version_by"]},
           "versions": list(fm.get("versions") or []),
           "grounding": accepted, "suggested_grounding": [e for e in described if e["state"] != "accepted"],
           "links": links, "grounded": grounded}
    if not accepted:
        out["note"] = model.NO_GROUNDING
    elif not grounded:
        out["note"] = model.ALL_STALE
    return out


def list_ideas(kb, type=None, status=None, author=None, about=None, stale=None, limit: int = 50) -> dict:
    """The ideas of this KB, newest change first, from the index. `about` is a concept slug: ideas with accepted
    `about` grounding on it or on a sub-concept. `stale` True or False keeps only ideas that have (or have not) a
    stale accepted entry, which reads the targets and so is slower."""
    for name, value, allowed in (("type", type, model.TYPES), ("status", status, model.STATUSES)):
        if value is not None and value not in allowed:
            raise KBError(f"{name} must be one of {', '.join(allowed)}")
    con = index.open_read(kb)
    try:
        rows = con.execute("SELECT json FROM ideation_ideas ORDER BY updated_at DESC, id").fetchall()
        accepted = {}
        for r in con.execute("SELECT idea_id, COUNT(*) AS n FROM ideation_grounding WHERE state = 'accepted' GROUP BY idea_id"):
            accepted[r["idea_id"]] = r["n"]
        scoped = None
        if about:
            scope = concept_scope(con, about)
            marks = ",".join("?" * len(scope))
            scoped = {r["idea_id"] for r in con.execute(
                f"SELECT DISTINCT idea_id FROM ideation_grounding WHERE state = 'accepted' AND relation = 'about' "
                f"AND target IN ({marks})", scope)}
    finally:
        con.close()
    import json
    out, grounder = [], None
    want = author.strip().lower() if author else None
    for r in rows:
        fm = json.loads(r["json"])
        if type and fm["type"] != type or status and fm["status"] != status:
            continue
        if want and want not in {a["id"].lower() for a in fm["authors"]}:
            continue
        if scoped is not None and fm["idea_id"] not in scoped:
            continue
        row = {"id": fm["idea_id"], "type": fm["type"], "status": fm["status"], "version": fm["version"],
               "title": fm["title"], "statement": fm["statement"], "authors": [a["id"] for a in fm["authors"]],
               "updated_at": fm["updated_at"], "accepted_grounding": accepted.get(fm["idea_id"], 0)}
        if stale is not None:
            grounder = grounder or Grounder(kb)
            flags = [grounder.describe(e).get("stale") for e in fm["grounding"] if e["state"] == "accepted"]
            row["stale"] = any(flags)
            if row["stale"] != bool(stale):
                continue
        out.append(row)
    total = len(out)
    return {"ideas": out[:max(1, int(limit))], "total": total}
