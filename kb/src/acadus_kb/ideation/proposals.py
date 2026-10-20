"""The ideation proposal kinds and their appliers.

`ideation-suggest` creates an idea, `ideation-ground` adds an accepted grounding entry, and `ideation-status`
sets a status (a person's, or one a result suggests in unit 8: agents do not file it). `ideation-contribute` is an
idea another knowledge base sends (contribute.py); only the contribution path files it. An applier runs when a
person approves, inside the approving command's lock, and writes through `ctx.store`.

The whole patch of each kind is checked against a JSON schema when it is filed (`patch_problem`), so a filed
proposal can always reach its applier. Grounding is accepted only after the evidence check. A target that is gone
or a quote that no longer holds makes a proposal obsolete; a layer that cannot be read now (not configured, not
pulled, not available) leaves it open with an error, since nothing is wrong with the proposal itself."""
from __future__ import annotations

import jsonschema

from acadus_kb.apply import Obsolete
from acadus_kb.extensions import ProposalKind
from acadus_kb.kb import KBError

from . import model, ops, sharing
from .contribute import PROPOSAL as CONTRIBUTE, apply_contribute
from .grounding import MISMATCH, MISSING, UNAVAILABLE, Grounder, entry_of, key_of, quote_problem
from .model import STATUSES, TYPES

ENTRY_PROPS = {
    # A paper id, a claim id (`<paper id>#c<n>`), or a concept or challenge slug: nothing a page could take for markup.
    "target": {"type": "string", "pattern": r"^[A-Za-z0-9][A-Za-z0-9._-]*(#c[0-9]+)?$", "maxLength": 300},
    "layer": {"type": "string", "pattern": "^[a-z0-9][a-z0-9_-]{0,39}$"},
    "relation": {"enum": list(model.RELATIONS)},
    "evidence": {"type": "string", "minLength": 20, "maxLength": 4000},
    "location": {"type": ["string", "null"], "maxLength": 300},
    "target_kind": {"enum": ["concept", "challenge"]},
}
ENTRY_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["target", "relation", "evidence"],
                "properties": ENTRY_PROPS}
PATCH_SCHEMAS = {
    "ideation-suggest": {
        "type": "object", "additionalProperties": False, "required": ["type", "title", "statement"],
        "properties": {
            "type": {"enum": list(TYPES)},
            "title": {"type": "string", "minLength": 1, "maxLength": 300},
            "statement": {"type": "string", "minLength": 1, "maxLength": 20000},
            "grounding": {"type": "array", "items": ENTRY_SCHEMA, "maxItems": 50},
            "session": {"type": "string", "minLength": 1, "maxLength": 300},
            "turns": {"type": "array", "items": {"type": "integer", "minimum": 0}, "maxItems": 500},
        }},
    "ideation-ground": {
        "type": "object", "additionalProperties": False, "required": ["idea_id", "target", "relation", "evidence"],
        "properties": {"idea_id": {"type": "string", "pattern": model.ID_RE.pattern}, **ENTRY_PROPS}},
    "ideation-status": {
        "type": "object", "additionalProperties": False, "required": ["idea_id", "status"],
        "properties": {"idea_id": {"type": "string", "pattern": model.ID_RE.pattern}, "status": {"enum": list(STATUSES)},
                       "result": {"type": "string", "pattern": "^result-[a-z0-9-]+-[a-z2-7]{6}$"}}},
}
_IDEA_ID = {"type": "string", "pattern": model.ID_RE.pattern}
PATCH_SCHEMAS["ideation-edit"] = {
    "type": "object", "additionalProperties": False, "required": ["idea_id", "base_version", "changes"],
    "properties": {
        "idea_id": _IDEA_ID, "base_version": {"type": "integer", "minimum": 1},
        "base": {"type": "object", "additionalProperties": False, "properties": {
            "statement": {"type": "string"}, "type": {"enum": list(TYPES)}, "title": {"type": "string"},
            "status": {"enum": list(STATUSES)},
            "links": {"type": "array", "items": {"type": "object", "required": ["idea", "relation"]}}}},
        "changes": {
            "type": "object", "additionalProperties": False, "minProperties": 1,
            "properties": {
                "statement": {"type": "string", "minLength": 1, "maxLength": 20000},
                "type": {"enum": list(TYPES)},
                "title": {"type": "string", "minLength": 1, "maxLength": 300},
                "status": {"enum": list(STATUSES)},
                "add_links": {"type": "array", "maxItems": 50, "items": {
                    "type": "object", "additionalProperties": False, "required": ["idea", "relation"],
                    "properties": {"idea": _IDEA_ID, "relation": {"enum": list(model.LINK_RELATIONS)},
                                   "version": {"type": "integer", "minimum": 1}}}},
                "remove_links": {"type": "array", "maxItems": 50, "items": {
                    "type": "object", "additionalProperties": False, "required": ["idea"],
                    "properties": {"idea": _IDEA_ID, "relation": {"enum": list(model.LINK_RELATIONS)}}}},
            }}}}
KINDS_REQUIRED = {k: tuple(v["required"]) for k, v in PATCH_SCHEMAS.items()}


def patch_problem(kind: str, patch) -> str | None:
    """Why a patch cannot be applied as written, or None."""
    try:
        jsonschema.validate(patch, PATCH_SCHEMAS[kind])
    except jsonschema.ValidationError as e:
        where = "/".join(str(p) for p in e.absolute_path)
        return f"a {kind} patch is not valid{' at ' + where if where else ''}: {e.message}"
    if kind == "ideation-suggest":
        bad = model.check_text(patch["title"], patch["statement"])
        if bad:
            return bad
    if kind == "ideation-edit":
        bad = model.check_text(patch["changes"].get("title"), patch["changes"].get("statement"))
        if bad:
            return bad
    for e in patch.get("grounding") or ([patch] if kind == "ideation-ground" else []):
        bad = quote_problem(e["evidence"])
        if bad:
            return bad
    return None


def entry_problem(e) -> str | None:
    """Why one grounding entry (as an agent passes it) is not acceptable, or None."""
    if not isinstance(e, dict):
        return "a grounding entry must be an object"
    try:
        jsonschema.validate({k: v for k, v in e.items() if k != "state"}, ENTRY_SCHEMA)
    except jsonschema.ValidationError as err:
        return f"a grounding entry is not valid: {err.message}"
    return quote_problem(e["evidence"])


def _entry(e: dict, by: str | None = None) -> dict:
    return entry_of(e["target"], e["relation"], e["evidence"], e.get("layer") or model.LOCAL, e.get("location"),
                    target_kind=e.get("target_kind"), by=by, at=model.stamp() if by else None)


def _suggest(ctx, patch, data) -> dict:
    why = patch_problem("ideation-suggest", patch)
    if why:
        raise KBError(why)
    who = ops.who(ctx.kb, ctx.user)
    grounder = Grounder(ctx.kb, ctx.store)
    accepted, dropped = [], []
    for raw in patch.get("grounding") or []:
        entry = _entry(raw, who)
        res = grounder.check(entry)
        if res.status == UNAVAILABLE:
            raise KBError(f"layer {entry['layer']!r} cannot be read now, so the grounding on {entry['target']!r} cannot "
                          f"be checked ({res.message}); the proposal stays open")
        if res.status in (MISSING, MISMATCH):
            dropped.append({"target": entry["target"], "layer": entry["layer"], "reason": res.message})
        elif all(key_of(entry) != key_of(a) for a in accepted):
            accepted.append(entry)
    sources = [{"session": patch["session"], **({"turns": list(patch["turns"])} if patch.get("turns") else {})}] \
        if patch.get("session") else []
    fm = ops.create(ctx.store, type=patch["type"], title=patch["title"], statement=patch["statement"], who=who,
                    grounding=accepted, sources=sources, suggested_by=data.get("created_by"), seed=data["id"],
                    how="accepted", speakers=sharing.speakers_of(ctx.store, patch.get("session"), patch.get("turns"), data["id"]))
    out = {"idea": fm["idea_id"], "grounding_accepted": len(accepted)}
    if dropped:
        out["grounding_dropped"] = dropped
    return out


def _ground(ctx, patch, data) -> dict:
    why = patch_problem("ideation-ground", patch)
    if why:
        raise KBError(why)
    if not ops.exists(ctx.store, patch["idea_id"]):
        raise Obsolete(f"idea {patch['idea_id']!r} no longer exists")
    who = ops.who(ctx.kb, ctx.user)
    entry = _entry({k: v for k, v in patch.items() if k != "idea_id"}, who)
    res = Grounder(ctx.kb, ctx.store).check(entry)       # an upstream that is not configured raises, and the proposal stays open
    if res.status == UNAVAILABLE:
        raise KBError(f"layer {entry['layer']!r} cannot be read now, so the grounding on {entry['target']!r} cannot be "
                      f"checked ({res.message}); the proposal stays open")
    if res.status in (MISSING, MISMATCH):
        raise Obsolete(f"the grounding no longer holds: {res.message}")
    try:
        out = ops.ground(ctx.store, Grounder(ctx.kb, ctx.store), patch["idea_id"], entry, replace=False,
                         allow_unverified=False)
    except KBError as e:     # a person's entry for the same target and relation says something else: an agent never replaces it
        raise KBError(f"{e}; an agent's suggestion does not replace it, drop this proposal or use `ideation ground --replace`")
    if out["identical"]:
        raise Obsolete(f"{patch['idea_id']} is already grounded on {patch['target']} ({patch['relation']}) with this quote")
    return {"idea": patch["idea_id"], "target": patch["target"], "changed": out["changed"], "accepted_by": who}


def _status(ctx, patch, data) -> dict:
    why = patch_problem("ideation-status", patch)
    if why:
        raise KBError(why)
    if not ops.exists(ctx.store, patch["idea_id"]):
        raise Obsolete(f"idea {patch['idea_id']!r} no longer exists")
    fm, _ = ops.load(ctx.store, patch["idea_id"])
    if fm["status"] == patch["status"]:
        raise Obsolete(f"{patch['idea_id']} already has the status {patch['status']!r}")
    res = ops.set_status(ctx.store, patch["idea_id"], patch["status"], ops.who(ctx.kb, ctx.user))
    return {"idea": patch["idea_id"], "status": patch["status"], "previous": res["previous"]}


def _edit(ctx, patch, data) -> dict:
    """A teammate's change to an idea they do not author, applied by an author or a maintainer. It goes through the
    same ops as a direct edit, so the version rules hold, and it refuses (obsolete) a change to the statement or type
    when the idea has moved past the version it was written against. The proposer becomes an author."""
    why = patch_problem("ideation-edit", patch)
    if why:
        raise KBError(why)
    iid, changes = patch["idea_id"], patch["changes"]
    if not ops.exists(ctx.store, iid):
        raise Obsolete(f"idea {iid!r} no longer exists")
    fm, _ = ops.load(ctx.store, iid)
    moved = sharing.moved_fields(fm, patch)
    if moved:
        raise Obsolete(f"{iid} has moved on since this was written (version {patch['base_version']}, now {fm['version']}): "
                       f"{', '.join(moved)} changed")
    source = data.get("created_by")
    proposer = ops._name(source) if sharing.is_person(ctx.store, source) else None
    who = proposer or ops.who(ctx.kb, ctx.user)         # a machine is never an author: the person who accepts is
    changed = False
    if any(k in changes for k in ("statement", "type", "title")):
        changed |= ops.edit(ctx.store, iid, who=who, statement=changes.get("statement"), type=changes.get("type"),
                            title=changes.get("title"))["changed"]
    if "status" in changes:
        changed |= ops.set_status(ctx.store, iid, changes["status"], who)["changed"]
    for link in changes.get("add_links") or []:
        changed |= ops.add_link(ctx.store, iid, link["idea"], link["relation"], link.get("version"))["changed"]
    for link in changes.get("remove_links") or []:
        current, _ = ops.load(ctx.store, iid)
        if any(l["idea"] == link["idea"] and link.get("relation") in (None, l["relation"]) for l in current["links"]):
            ops.remove_link(ctx.store, iid, link["idea"], link.get("relation"))
            changed = True
    if not changed:
        raise Obsolete(f"{iid} already has every change this proposal makes")
    ops.add_author(ctx.store, iid, proposer or who, "edited" if proposer else "accepted")
    fm, _ = ops.load(ctx.store, iid)
    out = {"idea": iid, "version": fm["version"], "proposer": proposer}
    if not proposer and source:
        out["proposed_by"] = source
    return out


PROPOSAL_KINDS = {
    "ideation-suggest": ProposalKind(KINDS_REQUIRED["ideation-suggest"], _suggest, agent_may_file=True,
                                     check=lambda patch: patch_problem("ideation-suggest", patch),
                                     on_file=sharing.on_file_suggest),
    "ideation-ground": ProposalKind(KINDS_REQUIRED["ideation-ground"], _ground, agent_may_file=True,
                                    check=lambda patch: patch_problem("ideation-ground", patch)),
    "ideation-status": ProposalKind(KINDS_REQUIRED["ideation-status"], _status, agent_may_file=False),
    "ideation-edit": ProposalKind(KINDS_REQUIRED["ideation-edit"], _edit, agent_may_file=True,
                                  check=lambda patch: patch_problem("ideation-edit", patch),
                                  on_file=sharing.on_file_edit),
    # Filed only by the core's contribution path, which checks the payload first (see contribute.py).
    CONTRIBUTE: ProposalKind(("contributor", "extension", "contribution", "body"), apply_contribute, agent_may_file=False),
}
