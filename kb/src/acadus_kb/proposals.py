"""Proposals: machine-drafted judgment calls a human approves.
This module files, lists, and resolves them; `apply.py` holds the patch
appliers. Nothing in proposals/ is ever applied automatically."""
from __future__ import annotations

import json

from .util import dump_json, now_utc, short_hash, today

OPEN = "proposals/open"
RESOLVED = "proposals/resolved"
KINDS = ("merge-concepts", "split-concept", "add-alias", "reparent", "merge-challenges",
         "challenge-status", "dedupe-papers", "retire-pending", "promote-challenge", "reuse-card",
         "map-concept", "remap", "contribute-paper", "contribute-concept")
# Filed only by the contribution path (contributions.py), which checks the payload first.
CONTRIBUTION_KINDS = ("contribute-paper", "contribute-concept")


def kinds(kb) -> tuple[str, ...]:
    """The proposal kinds this KB accepts: the core's, then those of its enabled extensions."""
    from . import extensions
    return KINDS + tuple(extensions.proposal_kinds(kb))


def proposal_id(kind: str, patch: dict) -> str:
    return f"{today()}-{kind}-{short_hash(kind, json.dumps(patch, sort_keys=True))}"


def open_proposals(store) -> list[dict]:
    return [store.read_json(rel) for rel in store.list(OPEN, ".json")]


def resolved_proposals(store) -> list[dict]:
    return [store.read_json(rel) for rel in store.list(RESOLVED, ".json")]


def find(store, pid: str) -> tuple[str, dict] | None:
    for folder in (OPEN, RESOLVED):
        rel = f"{folder}/{pid}.json"
        data = store.read_json(rel)
        if data is not None:
            return rel, data
    return None


def same_patch_open(store, kind: str, patch: dict) -> dict | None:
    key = json.dumps(patch, sort_keys=True)
    for p in open_proposals(store):
        if p["kind"] == kind and json.dumps(p["patch"], sort_keys=True) == key:
            return p
    return None


def file_proposal(store, kind: str, summary: str, rationale: str, evidence: list[dict], patch: dict,
                  created_by: str = "pipeline") -> dict:
    """Files a proposal unless an identical open one already exists, or an
    identical one was rejected before (a rejection is not re-litigated by
    the same evidence)."""
    assert kind in KINDS or kind in kinds(store.kb), kind
    existing = same_patch_open(store, kind, patch)
    if existing:
        return existing
    key = json.dumps(patch, sort_keys=True)
    for p in resolved_proposals(store):
        if p["kind"] == kind and json.dumps(p["patch"], sort_keys=True) == key and \
                (p.get("decision") or {}).get("outcome") == "rejected":
            return p
    pid = proposal_id(kind, patch)
    data = {"id": pid, "kind": kind, "created_at": now_utc(), "created_by": created_by, "summary": summary,
            "rationale": rationale, "evidence": evidence, "patch": patch}
    store.write(f"{OPEN}/{pid}.json", dump_json(data))
    return data


def close(store, rel: str, data: dict, outcome: str, note: str | None = None, applied: dict | None = None) -> None:
    data = {**data, "decision": {"outcome": outcome, "at": now_utc(), "note": note, "applied": applied or {}}}
    store.delete(rel)
    store.write(f"{RESOLVED}/{data['id']}.json", dump_json(data))
