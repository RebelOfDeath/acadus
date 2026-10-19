"""Mapping one recorded person id to another, for a folder knowledge base that is about to be hosted.

On a folder no identity is checked: ids are whatever each person declared (`--user`, `ACADUS_USER`, a git email). The
org server knows people by their sign-in email, so before hosting a maintainer maps each old id to the email. Every
place ideation records a person is rewritten through the `Store`, so the validation gate sees the result."""
from __future__ import annotations

from acadus_kb.proposals import OPEN, RESOLVED
from acadus_kb.util import dump_json

from . import model, ops, results, sessions


def _same(a, b) -> bool:
    return isinstance(a, str) and a.strip().lower() == b.strip().lower()


def _swap(value, old: str, new: str):
    return new if _same(value, old) else value


def _authors(entries: list[dict], old: str, new: str) -> list[dict]:
    """The author entries with `old` renamed; an entry that would repeat an existing `new` is dropped (the earlier stays)."""
    out = []
    for a in entries:
        a = {**a, "id": _swap(a["id"], old, new)}
        if not any(_same(b["id"], a["id"]) for b in out):
            out.append(a)
    return out


def map_ids(store, old: str, new: str) -> dict:
    """Rewrites `old` to `new` in ideas (authors, version authors, creator, filer, accepter), sessions (participants and
    speakers), results (authors, creator), and the filer of every proposal; returns how many records changed, by kind."""
    store.ideation_renaming = True          # read by the ideation check: this write may rename who is named in the history
    counts = {"ideas": 0, "sessions": 0, "results": 0, "proposals": 0}
    for iid in ops.ids(store):
        fm, notes = ops.load(store, iid)
        out = {**fm, "authors": _authors(fm["authors"], old, new)}
        for key in ("version_by", "created_by", "suggested_by"):
            if key in out:
                out[key] = _swap(out[key], old, new)
        out["versions"] = [{**v, "by": _swap(v["by"], old, new)} for v in fm["versions"]]
        out["grounding"] = [{**e, "accepted_by": _swap(e["accepted_by"], old, new)} if "accepted_by" in e else e
                            for e in fm["grounding"]]
        if out != fm:
            ops.put(store, model.order(out), notes)
            counts["ideas"] += 1
    for sid in sessions.ids(store):
        fm, notes = sessions.load(store, sid)
        parts = []
        for p in fm["participants"]:
            p = {**p, "id": _swap(p["id"], old, new)}
            if not any(_same(q["id"], p["id"]) for q in parts):
                parts.append(p)
        out = {**fm, "participants": parts, "turns": [{**t, "speaker": _swap(t["speaker"], old, new)} for t in fm["turns"]]}
        if out != fm:
            sessions.put(store, out, notes)
            counts["sessions"] += 1
    for rid in results.ids(store):
        fm, notes = results.load(store, rid)
        out = {**fm, "authors": _authors(fm["authors"], old, new), "created_by": _swap(fm.get("created_by"), old, new)}
        if out != fm:
            store.write(results.rel_of(rid), results.render(out, notes))
            counts["results"] += 1
    for folder in (OPEN, RESOLVED):
        for rel in store.list(folder, ".json"):
            data = store.read_json(rel)
            if isinstance(data, dict) and _same(data.get("created_by"), old):
                store.write(rel, dump_json({**data, "created_by": new}))
                counts["proposals"] += 1
    return counts
