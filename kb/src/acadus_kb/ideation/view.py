"""Reading ideas: one idea as `get` and `show` present it, and the list the `ideas` tool and
`ideation list` share. Staleness is computed here, on read, from the other files; it is never stored."""
from __future__ import annotations

from acadus_kb import index
from acadus_kb.kb import KBError, Store
from acadus_kb.query import concept_scope

from . import model, ops, sessions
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


# Sessions ------------------------------------------------------------------------------------

def suggestion_status(store: Store, proposal_id: str) -> dict:
    """One suggestion of a session: still `open`, `accepted` (with the idea it became), `dropped` (a person rejected
    it), `obsolete`, or `missing` (the proposal file is gone)."""
    from acadus_kb.proposals import find
    found = find(store, proposal_id)
    if found is None:
        return {"proposal": proposal_id, "status": "missing"}
    _, p = found
    row = {"proposal": proposal_id, "kind": p["kind"], "summary": p["summary"]}
    decision = p.get("decision")
    if not decision:
        return {**row, "status": "open"}
    outcome = decision.get("outcome")
    if outcome == "approved":
        return {**row, "status": "accepted", "idea": (decision.get("applied") or {}).get("idea")}
    return {**row, "status": {"rejected": "dropped"}.get(outcome, outcome or "closed")}


def session_view(kb, node_id: str, user=None, turns_limit: int | None = None) -> dict:
    """A session as `get` presents it: its turns once (the last `turns_limit` of them, with `truncated` and the total
    when there are more; all of them when it is None), who took part, and each suggestion with its status. The
    frontmatter here has no `turns` and there is no rendered transcript, so nothing is said twice; the whole record is
    readable as the resource kb://sessions/<id>.md."""
    store = Store(kb)
    node_id = node_id.strip()
    if not sessions.is_session_id(node_id):
        raise KBError(f"no session {node_id!r}")
    text = store.read(sessions.rel_of(node_id))
    if text is None:
        raise KBError(f"no session {node_id!r}")
    fm, secs = sessions.parse(text)
    ideas = [i for i in ops.ids(store) if any(s.get("session") == node_id for s in ops.load(store, i)[0].get("sources") or [])]
    turns = fm["turns"]
    shown = turns if turns_limit is None or len(turns) <= turns_limit else turns[-turns_limit:]
    out = {"kind": "session", "id": fm["session_id"], "path": sessions.rel_of(node_id),
           "frontmatter": {k: v for k, v in fm.items() if k != "turns"}, "sections": {"Notes": secs.get("Notes", "")},
           "title": fm["title"], "participants": fm["participants"], "turns": shown, "total_turns": len(turns),
           "truncated": len(shown) < len(turns), "pending_replies": len(sessions.pending_replies(kb, node_id)),
           "suggestions": [suggestion_status(store, p) for p in fm["suggested"]], "ideas": ideas}
    if out["truncated"]:
        out["note"] = f"the last {len(shown)} of {len(turns)} turns; the whole record is the resource kb://{out['path']}"
    return out


def list_sessions(kb, limit: int = 20) -> dict:
    con = index.open_read(kb)
    try:
        rows = con.execute("SELECT id, title, kind, created_at, turns, suggested, json FROM ideation_sessions "
                           "ORDER BY created_at DESC, id").fetchall()
    finally:
        con.close()
    import json
    out = [{"id": r["id"], "title": r["title"], "kind": r["kind"], "created_at": r["created_at"], "turns": r["turns"],
            "suggested": r["suggested"], "participants": [p["id"] for p in json.loads(r["json"])["participants"]]}
           for r in rows]
    return {"sessions": out[:max(1, int(limit))], "total": len(out)}
