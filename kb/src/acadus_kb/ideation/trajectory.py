"""The trajectory of an idea: what it grew from and what became of it, as one time-ordered list of events.

Read-only and free; nothing here calls a model or writes. Each event is `{at, kind, ...}`:

- `version`: each version of the idea, with its statement, type, and author.
- `grounding`: each accepted grounding entry (target, layer, relation, evidence), at its acceptance time.
- `session`: a conversation the idea came from, with the turns it cites.
- `related-idea`: ideas it derives from (`direction: ancestor`) and ideas derived from it (`descendant`), following
  `derived-from`, `refines`, and `supersedes` both ways to a depth of 3, at the time the other idea was created.
- `result`: a result that tests it, with its outcome and the runs it cites.
- `status`: a status change that was proposed (from a resolved `ideation-status` proposal), approved or not."""
from __future__ import annotations

from acadus_kb import kbid
from acadus_kb.kb import KBError, Store
from acadus_kb.proposals import resolved_proposals

from . import model, ops, refs, results, sessions, view

FOLLOWED = ("derived-from", "refines", "supersedes")
DEPTH = 3
_RANK = {"version": 0, "grounding": 1, "session": 2, "related-idea": 3, "result": 4, "status": 5}


def _related(store, fm: dict) -> list[dict]:
    """Ideas reached from `fm` by the followed links, outward (ancestors) and then inward (descendants), to DEPTH.
    One visited set covers both directions, so each idea appears once; every relation that connects it is listed."""
    everyone = {}
    for iid in ops.ids(store):
        try:
            everyone[iid] = ops.load(store, iid)[0]
        except KBError:
            continue
    incoming: dict[str, list[tuple[str, dict]]] = {}
    for iid, other in everyone.items():
        for link in other.get("links") or []:
            if link["relation"] in FOLLOWED:
                incoming.setdefault(link["idea"], []).append((iid, link))
    found: dict[str, dict] = {}
    for direction in ("ancestor", "descendant"):
        frontier = [(fm["idea_id"], 0)]
        queued = {fm["idea_id"]}
        while frontier:
            cur, depth = frontier.pop(0)
            if depth >= DEPTH:
                continue
            if direction == "ancestor":
                steps = [(link["idea"], link) for link in (everyone.get(cur) or {}).get("links") or []
                         if link["relation"] in FOLLOWED]
            else:
                steps = list(incoming.get(cur, []))
            for nxt, link in steps:
                if nxt == fm["idea_id"]:
                    continue
                if nxt in found:
                    if found[nxt]["via"] == cur and link["relation"] not in found[nxt]["relations"]:
                        found[nxt]["relations"].append(link["relation"])
                    continue
                other = everyone.get(nxt)
                found[nxt] = {"at": (other or {}).get("created_at") or fm["created_at"], "kind": "related-idea",
                              "layer": "local", "direction": direction, "relations": [link["relation"]], "idea": nxt,
                              "title": other["title"] if other else None, "status": other["status"] if other else None,
                              **({"version": link["version"]} if link.get("version") else {}),
                              "depth": depth + 1, "via": cur, "missing": other is None}
                if nxt not in queued:
                    queued.add(nxt)
                    frontier.append((nxt, depth + 1))
    return list(found.values())


def _session_events(store, fm: dict) -> list[dict]:
    out = []
    for src in fm.get("sources") or []:
        text = store.read(sessions.rel_of(src["session"])) if sessions.is_session_id(src["session"]) else None
        if text is None:
            out.append({"at": fm["created_at"], "kind": "session", "session": src["session"], "title": None,
                        "turns": [], "missing": True})
            continue
        sfm, _ = sessions.parse(text)
        wanted = set(src.get("turns") or [])
        turns = [{"n": t["n"], "speaker": t["speaker"], "at": t["at"]} for t in sfm["turns"] if t["n"] in wanted]
        out.append({"at": min([t["at"] for t in turns] or [sfm["created_at"]]), "kind": "session",
                    "session": src["session"], "title": sfm["title"], "turns": turns, "missing": False})
    return out


def _v2_fields(run: dict, note: dict) -> dict:
    """The `acadus-run/2` fields of a run, compact and only when it has them, so a v1 run's event is as it was."""
    out = {}
    if run.get("experiment_id"):
        out["experiment_id"] = run["experiment_id"]
    if run.get("environment_identity"):
        out["environment"] = f"{run['environment_identity']['kind']} {run['environment_identity']['identity']}"
    if run.get("target"):
        out["target"] = results.target_text(run["target"])
    if run.get("params"):
        out["params"] = run["params"]
    if run.get("seed") is not None:
        out["seed"] = run["seed"]
    if note.get("patch_hash"):
        out["patch_hash"] = note["patch_hash"]
    return out


def _result_events(store, fm: dict) -> list[dict]:
    out = []
    for row, rfm in view.results_with_records(store, fm):
        runs = []
        for r in rfm["runs"]:
            note = results.reproducibility(r)
            runs.append({"ref": r["ref"], "exit_code": r.get("exit_code"), "at": r.get("at"), "commit": note["commit"],
                         "dirty": note["dirty"], "reproducible": note["reproducible"],
                         "failed": note["failed"], **_v2_fields(r, note)})
        out.append({"at": rfm["created_at"], "kind": "result", "result": row["id"], "outcome": row["outcome"],
                    "statement": row["statement"], "version": row["version"], "orphaned": row["orphaned"], "runs": runs})
    return out


def _status_events(store, idea_id: str) -> list[dict]:
    out = []
    for p in resolved_proposals(store):
        if p.get("kind") != "ideation-status" or (p.get("patch") or {}).get("idea_id") != idea_id:
            continue
        d = p.get("decision") or {}
        out.append({"at": d.get("at") or p["created_at"], "kind": "status", "outcome": d.get("outcome"),
                    "status": p["patch"]["status"], "previous": (d.get("applied") or {}).get("previous"),
                    "proposal": p["id"], "proposed_by": p.get("created_by"), "note": d.get("note"),
                    "rationale": p.get("rationale")})
    return out


def trajectory(kb, idea_id: str) -> dict:
    store = Store(kb)
    idea_id = (idea_id or "").strip()
    if not model.is_idea_id(idea_id):
        raise KBError(f"no idea {idea_id!r}")
    fm, _ = ops.load(store, idea_id)
    events = []
    for v in [*fm["versions"], {"version": fm["version"], "type": fm["type"], "statement": fm["statement"],
                                "at": fm["version_at"], "by": fm["version_by"]}]:
        events.append({"at": v["at"], "kind": "version", "version": v["version"], "type": v["type"],
                       "statement": v["statement"], "by": v["by"]})
    for e in fm["grounding"]:
        if e["state"] == "accepted":
            events.append({"at": e.get("accepted_at") or fm["created_at"], "kind": "grounding", "target": e["target"],
                           "layer": e["layer"], "relation": e["relation"], "evidence": e["evidence"],
                           "by": e.get("accepted_by")})
    events += _session_events(store, fm) + _related(store, fm) + _result_events(store, fm) + _status_events(store, idea_id)
    events.sort(key=lambda e: (e["at"] or "", _RANK[e["kind"]], str(e.get("idea") or e.get("result") or e.get("version") or "")))
    out = {"status": "success", "idea": {"id": idea_id, "title": fm["title"], "status": fm["status"],
                                         "version": fm["version"], "ref": refs.idea_ref(idea_id, fm["version"], kbid.get(kb))},
           "events": events, "total": len(events)}
    if not any(e["state"] == "accepted" for e in fm["grounding"]):
        out["note"] = model.NO_GROUNDING
    return out
