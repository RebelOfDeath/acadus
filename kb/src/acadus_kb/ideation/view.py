"""Reading ideas: one idea as `get` and `show` present it, and the list the `ideas` tool and
`ideation list` share. Staleness is computed here, on read, from the other files; it is never stored."""
from __future__ import annotations

from acadus_kb import extensions, index, kbid, upstreams
from acadus_kb.kb import KBError, Store
from acadus_kb.query import concept_scope

from . import model, ops, refs, results, sessions
from .grounding import Grounder


def _layer_kb(kb, layer: str | None):
    """The KB behind a layer name (None or `local` is `kb` itself), marked with the layer it is of `kb`."""
    if layer in (None, "", model.LOCAL):
        return kb
    from acadus_kb.layered import as_layer
    return as_layer(upstreams.layer_kb(kb, layer), layer)


def _has_ideation(kb) -> bool:
    return any(e.name == "ideation" for e in extensions.enabled(kb))


def idea_view(kb, node_id: str, user=None, layer: str | None = None) -> dict:
    """The record of one idea with its history, its grounding (each target's label and layer, and whether the
    entry is stale), its links resolved, and the `grounded` flag. An idea with no accepted grounding says so.
    With `layer` (an upstream) the idea is read from that upstream's mirror: its grounding on that upstream's own
    records shows that upstream as the layer, and the result says which `layer` it came from. A KB that `layered.get`
    marked (`layer_name`) reads the same way."""
    if layer not in (None, "", model.LOCAL):
        out = idea_view(_layer_kb(kb, layer), node_id, user)
        out["layer"] = layer
        return out
    here = getattr(kb, "layer_name", None)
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
    if here:        # an upstream's idea: `local` there is that upstream, and its own other layers are named through it
        described = [{**e, "layer": here if e["layer"] == model.LOCAL else f"{here}/{e['layer']}"} for e in described]
    accepted = [e for e in described if e["state"] == "accepted"]
    grounded = any(not e["stale"] for e in accepted)
    links = []
    for link in fm.get("links") or []:
        row = {**link}
        target = store
        if model.link_layer(link) != model.LOCAL:       # an idea of an upstream, read through that upstream's mirror
            target = None if here else grounder.layer_store(link["layer"], strict=False)
        elif here:
            row["layer"] = here
        try:
            if target is None:
                raise KBError("the layer cannot be read")
            other, _ = ops.load(target, link["idea"])
            row.update(title=other["title"], status=other["status"], current_version=other["version"], exists=True, missing=False)
        except KBError:
            row.update(title=None, status=None, exists=False, missing=True)
        links.append(row)
    out = {"kind": "idea", "id": fm["idea_id"], "path": rel, "frontmatter": fm, "sections": sections, "markdown": text,
           "current": {"version": fm["version"], "type": fm["type"], "statement": fm["statement"],
                       "at": fm["version_at"], "by": fm["version_by"]},
           "versions": list(fm.get("versions") or []),
           "grounding": accepted, "suggested_grounding": [e for e in described if e["state"] != "accepted"],
           "links": links, "grounded": grounded, "ref": refs.idea_ref(fm["idea_id"], fm["version"], kbid.get(kb)),
           "results": results_of(store, fm)}
    if not accepted:
        out["note"] = model.NO_GROUNDING
    elif not grounded:
        out["note"] = model.ALL_STALE
    return out


def result_row(store, fm: dict, idea: dict | None = None) -> dict:
    """One result as a list shows it: its outcome, statement, the version tested, how many runs, and `orphaned` with
    the reason when the idea version it names cannot be found now (computed here, on read)."""
    idea_id, n = results.parse_tests(fm["tests"])
    why = results.idea_problem(store, idea_id, n) if idea is None else (
        None if n == idea["version"] or n in {v["version"] for v in idea.get("versions") or []}
        else f"{idea_id} has no version {n} (it is at version {idea['version']})")
    row = {"id": fm["result_id"], "idea": idea_id, "outcome": fm["outcome"], "statement": fm["statement"],
           "version": n, "runs": len(fm["runs"]), "created_at": fm["created_at"], "orphaned": why is not None}
    if why:
        row["orphaned_reason"] = why
    return row


def results_with_records(store, idea: dict) -> list[tuple[dict, dict]]:
    """`(row, frontmatter)` of each result that tests this idea (any version), oldest first. Results are found by their
    `tests` field, so a file whose name does not match its `result_id` is still found. An unreadable file is skipped
    here; the validator names it."""
    out = []
    for rel in store.list(results.DIR):
        try:
            fm, _ = results.parse(store.read(rel))
            if results.parse_tests(fm["tests"])[0] == idea["idea_id"]:
                out.append((result_row(store, fm, idea), fm))
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    return sorted(out, key=lambda r: (r[0]["created_at"], r[0]["id"]))


def results_of(store, idea: dict) -> list[dict]:
    """The results that test this idea, as `result_row`s."""
    return [row for row, _ in results_with_records(store, idea)]


def result_view(kb, node_id: str, user=None) -> dict:
    """A result with its idea (if it still exists), each run with its reproducibility note, and `orphaned` when the
    idea version it names cannot be found now."""
    store = Store(kb)
    node_id = node_id.strip()
    if not results.is_result_id(node_id):
        raise KBError(f"no result {node_id!r}")
    rel = results.rel_of(node_id)
    text = store.read(rel)
    if text is None:
        raise KBError(f"no result {node_id!r}")
    fm, sections = results.parse(text)
    idea_id, n = results.parse_tests(fm["tests"])
    kb_id = kbid.get(kb)
    try:
        idea, _ = ops.load(store, idea_id)
        idea_row = {"id": idea_id, "title": idea["title"], "status": idea["status"], "current_version": idea["version"],
                    "statement_tested": next((v["statement"] for v in [*idea["versions"], {"version": idea["version"],
                                              "statement": idea["statement"]}] if v["version"] == n), None)}
    except KBError:
        idea_row = None
    why = results.orphan_reason(store, fm["tests"])
    out = {"kind": "result", "id": fm["result_id"], "path": rel, "frontmatter": fm, "sections": sections, "markdown": text,
           "tests": fm["tests"], "tests_ref": refs.idea_ref(idea_id, n, kb_id), "outcome": fm["outcome"],
           "statement": fm["statement"], "idea": idea_row, "orphaned": why is not None,
           "runs": [{**r, "reproducibility": results.reproducibility(r)} for r in fm["runs"]]}
    if fm.get("experiment"):
        out["experiment"] = fm["experiment"]
    if why:
        out["note"] = f"Orphaned: {why}. The result stays readable; it no longer points at an idea version here."
    return out


def list_results(kb, idea: str | None = None, limit: int = 50) -> dict:
    """The results of this KB, newest first, from the index; `idea` keeps those that test one idea. Each row says
    whether it is orphaned (its idea version is gone)."""
    if idea is not None and not model.is_idea_id(idea.strip()):
        raise KBError(f"{idea!r} is not an idea id")
    con = index.open_read(kb)
    try:
        sql = ("SELECT r.id, r.idea_id, r.version, r.outcome, r.statement, r.runs, r.created_at, "
               "EXISTS(SELECT 1 FROM ideation_versions v WHERE v.idea_id = r.idea_id AND v.version = r.version) AS found, "
               "(SELECT i.version FROM ideation_ideas i WHERE i.id = r.idea_id) AS current "
               "FROM ideation_results r")
        rows = con.execute(sql + (" WHERE r.idea_id = ?" if idea else "") + " ORDER BY r.created_at DESC, r.id",
                           (idea.strip(),) if idea else ()).fetchall()
    finally:
        con.close()
    out = []
    for r in rows:
        row = {"id": r["id"], "idea": r["idea_id"], "version": r["version"], "outcome": r["outcome"],
               "statement": r["statement"], "runs": r["runs"], "created_at": r["created_at"], "orphaned": not r["found"]}
        if not r["found"]:
            row["orphaned_reason"] = (f"no idea {r['idea_id']!r} in this knowledge base" if r["current"] is None else
                                      f"{r['idea_id']} has no version {r['version']} (it is at version {r['current']})")
        out.append(row)
    return {"results": out[:max(1, int(limit))], "total": len(out)}


def list_ideas(kb, type=None, status=None, author=None, about=None, stale=None, limit: int = 50, with_stale: bool = False,
               layer=None, ctx_layers=()) -> dict:
    """The ideas of this KB and, when it has upstreams, of their mirrors (`layer` picks `local`, an upstream, a comma
    list, or `all`, the default). A KB with no upstreams gets exactly `_list_one`'s result. With upstreams every row
    has its `layer`, an upstream whose KB does not enable ideation has none to list, and the result says which
    `layers` it drew on. Rows are newest change first across layers."""
    sel = upstreams.select_layers(kb, layer, ctx_layers)
    if not sel.federated:
        return _list_one(kb, type, status, author, about, stale, limit, with_stale)
    rows, total = [], 0
    for name in sel.names:
        k = _layer_kb(kb, name)
        if not _has_ideation(k):
            continue
        res = _list_one(k, type, status, author, about, stale, limit, with_stale)
        rows += [{**r, "layer": name} for r in res["ideas"]]
        total += res["total"]
    rows.sort(key=lambda r: (r["updated_at"], r["id"]), reverse=True)
    out = {"ideas": rows[:max(1, int(limit))], "total": total, "layers": upstreams.layer_infos(kb, sel)}
    if sel.warnings:
        out["warnings"] = sel.warnings
    return out


def _list_one(kb, type=None, status=None, author=None, about=None, stale=None, limit: int = 50, with_stale: bool = False) -> dict:
    """The ideas of one KB, newest change first, from the index. `about` is a concept slug: ideas with accepted
    `about` grounding on it or on a sub-concept. `with_stale` adds `stale` to each row returned. `stale` True or False keeps only ideas that have (or have not) a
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
    out, grounder, fms = [], None, {}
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
        fms[fm["idea_id"]] = fm
    total = len(out)
    shown = out[:max(1, int(limit))]
    if with_stale:          # the cost is bounded by `limit`: each shown row reads the targets of its accepted entries once
        grounder = grounder or Grounder(kb)
        for row in shown:
            if "stale" not in row:
                row["stale"] = any(grounder.describe(e).get("stale") for e in fms[row["id"]]["grounding"] if e["state"] == "accepted")
    return {"ideas": shown, "total": total}


# Sessions ------------------------------------------------------------------------------------

def suggestion_status(store: Store, proposal_id: str, loaded: dict | None = None) -> dict:
    """One suggestion of a session: still `open`, `accepted` (with the idea it became), `dropped` (a person rejected
    it), `obsolete`, or `missing` (the proposal file is gone)."""
    from acadus_kb.proposals import find
    found = find(store, proposal_id)
    if found is None:
        return {"proposal": proposal_id, "status": "missing"}
    _, p = found
    if loaded is not None:
        loaded.setdefault("proposals", {})[proposal_id] = p        # the caller needs the proposal too: read it once
    row = {"proposal": proposal_id, "kind": p["kind"], "summary": p["summary"]}
    decision = p.get("decision")
    if not decision:
        return {**row, "status": "open"}
    outcome = decision.get("outcome")
    if outcome == "approved":
        return {**row, "status": "accepted", "idea": (decision.get("applied") or {}).get("idea")}
    return {**row, "status": {"rejected": "dropped"}.get(outcome, outcome or "closed")}


def ideas_from(kb, session_id: str) -> list[str]:
    """The ids of the ideas whose `sources` name this session, from the index (one query, not a read of every idea)."""
    import json
    try:
        con = index.open_read(kb)
        try:
            rows = con.execute("SELECT id, json FROM ideation_ideas ORDER BY id").fetchall()
        finally:
            con.close()
        return [r["id"] for r in rows if any(s.get("session") == session_id for s in json.loads(r["json"]).get("sources") or [])]
    except Exception:           # no index yet (or one without the ideation tables): read the idea files
        store = Store(kb)
        return [i for i in ops.ids(store) if any(s.get("session") == session_id for s in ops.load(store, i)[0].get("sources") or [])]


def session_digest(fm: dict, rows: list[dict], records: dict) -> str:
    """A short fingerprint of what a session page draws that can change: the number of turns, whether it is closed,
    each suggestion's state, and what the turns' extractions recorded. A page that holds the same digest has nothing
    new to draw."""
    import hashlib
    import json
    keyed = json.dumps([len(fm["turns"]), sessions.status_of(fm), [[r["proposal"], r["status"], r.get("idea")] for r in rows],
                        {str(k): v for k, v in sorted(records.items())}], sort_keys=True, default=str)
    return hashlib.sha1(keyed.encode()).hexdigest()[:16]


def session_view(kb, node_id: str, user=None, turns_limit: int | None = None, loaded: dict | None = None) -> dict:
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
    if loaded is not None:
        loaded["session"] = fm
    ideas = ideas_from(kb, node_id)
    turns = fm["turns"]
    shown = turns if turns_limit is None or len(turns) <= turns_limit else turns[-turns_limit:]
    out = {"kind": "session", "id": fm["session_id"], "path": sessions.rel_of(node_id),
           "frontmatter": {k: v for k, v in fm.items() if k != "turns"}, "sections": {"Notes": secs.get("Notes", "")},
           "title": fm["title"], "participants": fm["participants"], "turns": shown, "total_turns": len(turns),
           "truncated": len(shown) < len(turns), "pending_replies": len(sessions.pending_replies(kb, node_id)),
           "suggestions": [suggestion_status(store, p, loaded) for p in fm["suggested"]], "ideas": ideas}
    out["closed"] = sessions.status_of(fm) == "closed"
    from . import groups
    if kb.is_shared and groups.person(user):
        out["my_notes"] = groups.my_notes(kb, node_id, user)       # the acting person's own, from their overlay; nobody else's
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
    out = [{"id": r["id"], "title": r["title"], "kind": r["kind"], "status": sessions.status_of(json.loads(r["json"])),
            "created_at": r["created_at"], "turns": r["turns"],
            "suggested": r["suggested"], "participants": [p["id"] for p in json.loads(r["json"])["participants"]]}
           for r in rows]
    return {"sessions": out[:max(1, int(limit))], "total": len(out)}
