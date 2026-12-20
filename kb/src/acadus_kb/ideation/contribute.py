"""Contributing an idea from one knowledge base to a group's, as the extension's contribution kind `idea`.

The sender builds the payload body (`build`), the core checks it (`contributions.sanitize`: personal state is
refused and text is capped before anything here runs), the receiver runs `sanitize` below, files an
`ideation-contribute` proposal (`file`), and a maintainer approving it creates a new idea (`apply_contribute`).

What the body carries: the idea's type, title, current statement (with its version, time, and author), every
earlier version (version, type, statement, time, author), the authors' ids, and the accepted grounding on records
of the upstream it goes to (each becomes `local` there). Never sent: sessions, the turn references in `sources`
(a note that the idea came from a conversation replaces them), notes, suggested grounding, results, and grounding
on records of this KB or a third KB (the plan lists those, with the reason).

At the receiver the idea is new: a fresh id, the versions kept (so the version of the new idea is the one sent),
`contributed_by`, `contributed_at`, and `contributed_from` (`acadus-kb:<sender kb id>/<idea id>@<n>`, or the short
form with a note when the sender has no KB id). Each grounding entry is checked again against the receiver's own
records; an entry that does not hold there is dropped and listed in the decision.

After the contributor's next pull of an upstream that approved it, `followup` links the contributor's idea to the
idea that was created: `{idea, relation: "contributed-as", layer: <upstream>, version}`."""
from __future__ import annotations

import copy

import jsonschema

from acadus_kb import upstreams
from acadus_kb.apply import Obsolete
from acadus_kb.contributions import ContributionError, sanitize
from acadus_kb.extensions import ContributionKind
from acadus_kb.kb import KBError, Lock, Store
from acadus_kb.proposals import file_proposal

from . import model, ops, refs
from .grounding import MISMATCH, MISSING, Grounder, entry_of, quote_problem

NAME = "ideation"
KIND = "idea"
PROPOSAL = "ideation-contribute"
ORIGIN_NOTE = "drawn from a conversation in the contributor's knowledge base"
NOT_SENT = ["sessions and the turns an idea came from", "notes", "suggested grounding", "results",
            "grounding on records of this knowledge base or of any other than the upstream"]
CONVERSATIONAL_PROPOSALS = ("ideation-suggest", "ideation-edit", "ideation-ground")     # their patches quote a conversation
MAX_VERSIONS = 200
ID_MAX = 320     # "idea-" + a slug of at most 300 characters (a title is one line of at most 300) + "-" + 6, rounded up
MAX_GROUNDING = 50
_AT = {"type": "string", "pattern": r"^[0-9][0-9T:.+Z-]{9,39}$"}
_WHO = {"type": "string", "minLength": 1, "maxLength": 320, "pattern": r"^[^\s\n]([^\n]*[^\s\n])?$"}
BODY_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["type", "title", "statement", "version", "at", "by", "versions", "authors", "grounding", "origin"],
    "properties": {
        "type": {"enum": list(model.TYPES)},
        "title": {"type": "string", "minLength": 1, "maxLength": 300},
        "statement": {"type": "string", "minLength": 1, "maxLength": 20000},
        "version": {"type": "integer", "minimum": 1, "maximum": MAX_VERSIONS + 1},
        "at": _AT, "by": _WHO,
        "versions": {"type": "array", "maxItems": MAX_VERSIONS, "items": {
            "type": "object", "additionalProperties": False, "required": ["version", "type", "statement", "at", "by"],
            "properties": {"version": {"type": "integer", "minimum": 1}, "type": {"enum": list(model.TYPES)},
                           "statement": {"type": "string", "minLength": 1, "maxLength": 20000}, "at": _AT, "by": _WHO}}},
        "authors": {"type": "array", "maxItems": 20, "items": _WHO},
        "grounding": {"type": "array", "maxItems": MAX_GROUNDING, "items": {
            "type": "object", "additionalProperties": False, "required": ["target", "relation", "evidence"],
            "properties": {
                "target": {"type": "string", "pattern": r"^[A-Za-z0-9][A-Za-z0-9._-]*(#c[0-9]+)?$", "maxLength": 300},
                "relation": {"enum": list(model.RELATIONS)},
                "evidence": {"type": "string", "minLength": 20, "maxLength": 4000},
                "location": {"type": ["string", "null"], "maxLength": 300},
                "target_kind": {"enum": ["concept", "challenge"]}}}},
        "origin": {"type": "object", "additionalProperties": False, "required": ["kb", "idea", "version"], "properties": {
            "kb": {"type": ["string", "null"], "pattern": r"^kb-[0-9a-hjkmnp-tv-z]{26}$"},
            "idea": {"type": "string", "pattern": model.ID_RE.pattern, "maxLength": ID_MAX},
            "version": {"type": "integer", "minimum": 1}}},
        "conversation": {"type": "boolean"},
    }}


# The sender --------------------------------------------------------------------------------------

def build(kb, ref: str, upstream, plan: bool = False) -> tuple[dict, dict]:
    """`(body, info)` for the idea `ref` of this KB going to `upstream`. `info` is what `--plan` shows next to the
    payload: the grounding left out with the reason, what is never sent, and the version."""
    from acadus_kb import kbid
    fm, _ = ops.load(Store(kb), (ref or "").strip())
    grounding, left_out = [], []
    for e in fm.get("grounding") or []:
        why = None
        if e["state"] != "accepted":
            why = "a suggestion that no one accepted"
        elif e["layer"] == model.LOCAL:
            why = f"a record of this knowledge base, which {upstream.name} does not have"
        elif e["layer"] != upstream.name:
            why = f"a record of {e['layer']}, not of {upstream.name}"
        if why:
            left_out.append({"target": e["target"], "layer": e["layer"], "relation": e["relation"], "reason": why})
            continue
        sent = {"target": e["target"], "relation": e["relation"], "evidence": e["evidence"]}
        if e.get("location"):
            sent["location"] = e["location"]
        if e.get("target_kind"):
            sent["target_kind"] = e["target_kind"]
        grounding.append(sent)
    body = {"type": fm["type"], "title": fm["title"], "statement": fm["statement"], "version": fm["version"],
            "at": fm["version_at"], "by": fm["version_by"], "versions": [dict(v) for v in fm["versions"]],
            "authors": [a["id"] for a in fm["authors"]], "grounding": grounding,
            "origin": {"kb": kbid.get(kb), "idea": fm["idea_id"], "version": fm["version"]}}
    if fm.get("sources"):
        body["conversation"] = True
    info = {"version": fm["version"], "idea": {"id": fm["idea_id"], "title": fm["title"]},
            "grounding_sent": len(grounding), "left_out": left_out, "not_sent": NOT_SENT,
            "conversation_note": ORIGIN_NOTE if fm.get("sources") else None}
    return body, info


# The receiver ------------------------------------------------------------------------------------

def sanitize_body(body) -> dict:
    """The body checked: its shape, the version history, the text rules of a record, and a real quote on each
    grounding entry. A `ContributionError` otherwise."""
    try:
        jsonschema.validate(body, BODY_SCHEMA)
    except jsonschema.ValidationError as e:
        where = "/".join(str(p) for p in e.absolute_path)
        raise ContributionError(f"not an idea: {e.message[:200]}{' at ' + where if where else ''}")
    body = copy.deepcopy(body)
    body["title"], body["statement"] = body["title"].strip(), body["statement"].strip()
    bad = model.check_text(body["title"], body["statement"])
    if bad:
        raise ContributionError(f"not an idea: {bad}")
    if [v["version"] for v in body["versions"]] != list(range(1, body["version"])):
        raise ContributionError(f"not an idea: its earlier versions must be 1 to {body['version'] - 1}, in order")
    for v in body["versions"]:
        v["statement"] = v["statement"].strip()
        if not v["statement"]:
            raise ContributionError("not an idea: an earlier version has an empty statement")
    if body["origin"]["version"] != body["version"]:
        raise ContributionError("not an idea: origin.version is not the version sent")
    seen, grounding = set(), []
    for g in body["grounding"]:
        bad = quote_problem(g["evidence"])
        if bad:
            raise ContributionError(f"not an idea: grounding on {g['target']!r}: {bad}")
        key = (g["target"], g["relation"], g.get("target_kind"))
        if key not in seen:
            seen.add(key)
            grounding.append({**g, "evidence": g["evidence"].strip()})
    body["grounding"] = grounding
    body["authors"] = list(dict.fromkeys(body["authors"]))
    return body


def contribution_ref(body: dict) -> str:
    o = body["origin"]
    return refs.idea_ref(o["idea"], o["version"], o["kb"])


def existing(store, contributor: str, ref: str) -> str | None:
    """The idea here that an earlier contribution of the same idea version from this person created."""
    for iid in ops.ids(store):
        try:
            fm, _ = ops.load(store, iid)
        except KBError:
            continue
        if fm.get("contributed_from") == ref and fm.get("contributed_by") == contributor:
            return iid
    return None


def check_grounding(grounder: Grounder, entries: list[dict], by: str | None = None, at: str | None = None):
    """`(kept, dropped)`: the entries (as `local` grounding entries) that hold in this KB, and those that do not,
    each with the reason."""
    kept, dropped = [], []
    for g in entries:
        entry = entry_of(g["target"], g["relation"], g["evidence"], model.LOCAL, g.get("location"),
                         target_kind=g.get("target_kind"), by=by, at=at)
        res = grounder.check(entry)
        if res.status in (MISSING, MISMATCH):
            dropped.append({"target": g["target"], "relation": g["relation"], "reason": res.message})
        else:
            kept.append(entry)
    return kept, dropped


def file_idea(kb, store, patch: dict, contributor: str) -> dict:
    """Files the `ideation-contribute` proposal, or says there is nothing to file."""
    body = patch["body"]
    ref = contribution_ref(body)
    have = existing(store, contributor, ref)
    if have:
        return {"status": "no-op", "state": "present", "existing": have,
                "reason": f"{have} here already came from {ref}; contribute a newer version of the idea to add it again"}
    kept, dropped = check_grounding(Grounder(kb, store), body["grounding"])
    earlier = len(body["versions"])
    rationale = (f"{contributor} sends this {body['type']} from their own knowledge base, at version {body['version']}"
                 + (f" with its {earlier} earlier version{'s' if earlier != 1 else ''}. " if earlier else ". ")
                 + (f"{len(kept)} of its {len(body['grounding'])} grounding entries hold in this knowledge base"
                    + (f"; {len(dropped)} would be dropped when approving. " if dropped else ". ") if body["grounding"]
                    else "It has no grounding. ")
                 + "Approving creates a new idea here, as a draft, with their name on it as the contributor; rejecting leaves "
                 "this knowledge base unchanged.")
    return file_proposal(store, PROPOSAL, f"{contributor} contributes the {body['type']} {body['title'][:120]!r}", rationale,
                         [], patch, created_by=contributor)


def apply_contribute(ctx, patch: dict, data: dict) -> dict:
    """Approving: a new idea with the versions kept, the grounding that holds here, and where it came from."""
    from acadus_kb.personal import user_email
    try:
        clean = sanitize({"format": 1, "kind": KIND, "extension": NAME, "body": patch.get("body")}, ctx.kb)
    except ContributionError as e:
        raise Obsolete(f"the contribution no longer passes the checks: {e}")
    body = clean["body"]
    who = user_email(patch.get("contributor"))
    if not who:
        raise Obsolete("the contribution names no contributor")
    approver = ops.who(ctx.kb, ctx.user)
    kept, dropped = check_grounding(Grounder(ctx.kb, ctx.store), body["grounding"], by=approver, at=model.stamp())
    ref = contribution_ref(body)
    lines = [f"Contributed by {who} on {data['created_at'][:10]}, from {ref}."]
    if body["origin"]["kb"] is None:
        lines.append("The contributor's knowledge base has no id, so this reference does not name it.")
    if body.get("conversation"):
        lines.append(f"This idea was {ORIGIN_NOTE}.")
    fm = ops.import_idea(
        ctx.store, type=body["type"], title=body["title"], statement=body["statement"], version=body["version"],
        version_at=body["at"], version_by=body["by"], versions=body["versions"], authors=body["authors"], who=approver,
        grounding=kept, contributed_by=who, contributed_from=ref, notes="\n" + "\n\n".join(lines) + "\n", seed=data["id"])
    out = {"idea": fm["idea_id"], "version": fm["version"], "contributed_from": ref, "grounding_accepted": len(kept)}
    if dropped:
        out["grounding_dropped"] = dropped
    return out


# A personal KB's mirror ---------------------------------------------------------------------------

def strip_personal(rel: str, text: str) -> str | None:
    """What a mirror of a personal KB keeps of one ideation file (`Extension.strip_personal`): sessions are the
    owner's conversations and are removed; an idea keeps its record, with its notes emptied, its `sources` (the
    sessions and turns it came from) removed, and its suggested grounding removed (nobody accepted it); a result
    keeps its record with its `## Notes` emptied, since the statement and the runs are what the owner recorded to be
    read and the notes are the owner's; the resolved proposals that carry a conversation's words (`ideation-suggest`,
    `ideation-edit`, `ideation-ground`) are removed, and the rest are kept."""
    import json
    top = rel.split("/", 1)[0]
    if top in ("sessions", "transcripts"):         # a transcript folder is private and never mirrored; this is the belt to that brace
        return None
    if top == "proposals":
        try:
            kind = json.loads(text).get("kind")
        except (ValueError, AttributeError):
            return None
        return None if kind in CONVERSATIONAL_PROPOSALS else text
    if top == "results":
        from acadus_kb import recordtext
        return recordtext.with_notes(text, "") if recordtext.split_notes(text) is not None else text
    if top != model.DIR:
        return text
    fm, _ = model.parse(text)
    kept = [e for e in fm.get("grounding") or [] if e.get("state") == "accepted"]
    return model.render({**fm, "grounding": kept, "sources": []}, "")


# The follow-up on the contributor's side ----------------------------------------------------------

def followup(kb, upstream: str, entry: dict, result: dict) -> dict:
    """After a pull: the contributor's idea gets a `contributed-as` link to the idea the upstream created, once the
    mirror holds it. `waiting` (with the reason) until then."""
    from acadus_kb import extensions, index
    from acadus_kb.validate import Validator
    rid, item = result.get("idea"), entry["item"]
    if not isinstance(rid, str) or not model.is_idea_id(rid):
        return {"status": "waiting", "reason": f"{upstream} did not say which idea it created"}
    try:
        mirror = upstreams.layer_kb(kb, upstream)
    except KBError as e:
        return {"status": "waiting", "reason": str(e)}
    if not any(e.name == NAME for e in extensions.enabled(mirror)) or not ops.exists(Store(mirror), rid):
        return {"status": "waiting", "object_id": rid,
                "reason": f"the {upstream} mirror does not hold {rid} yet; pull again later"}
    if not ops.exists(Store(kb), item):
        return {"status": "linked", "object_id": rid, "note": f"{item} is no longer in this knowledge base; nothing to link"}
    with Lock(kb, "ideation contribution link"):
        store = Store(kb)
        version = entry.get("sent_version") or result.get("version")
        changed = ops.link_contributed(store, item, rid, upstream, version)["changed"]
        done = store.commit(Validator(kb))
        if done["status"] != "success":
            return {"status": "waiting", "object_id": rid, "reason": "; ".join(done["errors"][:2])}
    index.update(kb)
    return {"status": "linked", "object_id": rid, "layer": upstream, "changed": changed}


def may(kb, actor, role, ref: str) -> tuple[bool, str]:
    """Whether `actor` may send idea `ref` from `kb`: its authors and the maintainers (`sharing.may`, action
    `contribute`). The core asks this on every sending path."""
    from . import sharing
    if role is None or not kb.is_shared:
        return True, ""
    return sharing.may(kb, ops.who(kb, actor), role, "contribute", idea=ref)


CONTRIBUTION = ContributionKind(
    build=build, sanitize=sanitize_body, file=file_idea, kind=PROPOSAL,
    item=lambda body: body["origin"]["idea"], title=lambda body: body["title"], followup=followup, may=may)
