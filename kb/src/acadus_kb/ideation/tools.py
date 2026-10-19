"""The ideation tools for MCP and Ask, and the `get` getter for idea ids.

`ideas` reads. `idea_suggest` and `idea_ground` file proposals for a person to accept or drop; neither writes an
idea. Tool arguments avoid the name `title`, which the core's schema tidy drops: the idea's title is `label`.
This module must not use `from __future__ import annotations`: a tool's schema is read from real annotations."""

from acadus_kb import upstreams
from acadus_kb.kb import KBError, Lock, Store
from acadus_kb.proposals import file_proposal
from acadus_kb.tools import ext_tool
from acadus_kb.validate import Validator

from . import model, ops, view
from .grounding import MISMATCH, MISSING, Grounder, entry_of
from .proposals import entry_problem, patch_problem


def get_idea(kb, node_id, user):
    return view.idea_view(kb, node_id, user)


def node_kind_of(node_id):
    return "idea" if model.is_idea_id(node_id) else None


@ext_tool("List ideas (questions, ideas, hypotheses, assumptions, decisions) of this knowledge base, newest change "
          "first. Filter by type, status (draft, active, tested, revised, abandoned), author (an email or name), about "
          "(a concept slug; ideas grounded about it or its sub-concepts), and stale (ideas with a grounding entry "
          "whose target or quote has since gone). `get` on an idea id returns its versions and grounding.")
def ideas(kb, ctx, type: str | None = None, status: str | None = None, author: str | None = None,
          about: str | None = None, stale: bool | None = None, limit: int = 50) -> dict:
    return view.list_ideas(kb, type=type, status=status, author=author, about=about, stale=stale, limit=limit)


def _file(kb, ctx, kind: str, summary: str, rationale: str, patch: dict) -> dict:
    with Lock(kb, f"{kind} filing"):
        store = Store(kb)
        p = file_proposal(store, kind, summary=summary, rationale=rationale, evidence=[], patch=patch,
                          created_by=ctx.source)
        res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {"status": "failure", "errors": res["errors"]}
    decision = p.get("decision")
    if decision:
        return {"status": "success", "proposal": p["id"], "filed": False,
                "note": f"The same {kind} proposal was already {decision['outcome']}; it is not filed again."}
    return {"status": "success", "proposal": p["id"], "filed": True,
            "note": "Filed for a person to accept or drop; nothing was applied."}


def _layers_ok(kb, entries: list[dict]) -> None:
    """Refuses (nothing is filed) a grounding whose layer is neither `local` nor a configured upstream."""
    names = {model.LOCAL} | {u.name for u in upstreams.upstream_list(kb)} if upstreams.has_upstreams(kb) else {model.LOCAL}
    for e in entries:
        if e["layer"] not in names:
            raise KBError(f"layer {e['layer']!r} is not local or an upstream of this knowledge base "
                          f"(the layers are {', '.join(sorted(names))})")


def _unverified(kb, entries: list[dict]) -> list[dict]:
    """Entries whose evidence does not check today, so a filer can fix them before a person has to."""
    grounder, out = Grounder(kb), []
    for e in entries:
        res = grounder.check(e)
        if res.status in (MISSING, MISMATCH):
            out.append({"target": e["target"], "layer": e["layer"], "reason": res.message})
    return out


@ext_tool("Suggest a question, idea, hypothesis, assumption, or decision for a person to accept or drop. This files a "
          "proposal and never creates the idea. `type` is question, idea, hypothesis, assumption, or decision; `label` "
          "is a short title; `statement` is the full text; `rationale` says why it is worth recording. `grounding` is "
          "an optional list of {target, relation, evidence, layer?, location?}: target is a claim id, paper id, concept "
          "slug, or challenge slug (`target_kind` says concept or challenge when a slug is both), relation is supports, "
          "contests, extends, or about, and evidence is a verbatim quote of at least 4 words and 20 characters that "
          "occurs in that record's text (an entry whose quote is not found is dropped when the suggestion is accepted). "
          "`session` and `turns` name the conversation it came from.", writes=True, min_role="contributor")
def idea_suggest(kb, ctx, type: str, label: str, statement: str, rationale: str, grounding: list[dict] | None = None,
                 session: str | None = None, turns: list[int] | None = None) -> dict:
    if type not in model.TYPES:
        raise KBError(f"type must be one of {', '.join(model.TYPES)}")
    bad = model.check_text(label, statement)
    if bad:
        raise KBError(bad)
    entries = []
    for raw in grounding or []:
        why = entry_problem(raw)
        if why:
            raise KBError(why)
        entries.append(entry_of(raw["target"], raw["relation"], raw["evidence"], raw.get("layer") or model.LOCAL,
                                raw.get("location"), target_kind=raw.get("target_kind")))
    _layers_ok(kb, entries)
    patch = {"type": type, "title": label.strip(), "statement": statement.strip()}
    if entries:
        patch["grounding"] = [{k: v for k, v in e.items() if k != "state"} for e in entries]
    if session:
        patch["session"] = session
        if turns:
            patch["turns"] = list(turns)
    why = patch_problem("ideation-suggest", patch)
    if why:
        raise KBError(why)
    res = _file(kb, ctx, "ideation-suggest", f"Suggest {type}: {label.strip()[:100]}", rationale, patch)
    flagged = _unverified(kb, entries) if entries and res.get("filed") else []
    if flagged:
        res["unverified_grounding"] = flagged
    return res


@ext_tool("Suggest that an idea is grounded on a record: a claim, paper, concept, or challenge, in this knowledge base "
          "or an upstream (`layer`, which must be local or a configured upstream; `target_kind` when a slug is both a "
          "concept and a challenge). `relation` is supports, contests, extends, or about; `evidence` must be a verbatim "
          "quote of at least 4 words and 20 characters that occurs in the target's text. This files a proposal for a person; nothing is applied.",
          writes=True, min_role="contributor")
def idea_ground(kb, ctx, idea_id: str, target: str, relation: str, evidence: str, rationale: str,
                layer: str | None = None, location: str | None = None, target_kind: str | None = None) -> dict:
    entry = entry_of(target, relation, evidence, layer or model.LOCAL, location, target_kind=target_kind)
    why = entry_problem(entry)
    if why:
        raise KBError(why)
    _layers_ok(kb, [entry])
    if not ops.exists(Store(kb), idea_id):
        raise KBError(f"no idea {idea_id!r}")
    patch = {"idea_id": idea_id, **{k: v for k, v in entry.items() if k != "state"}}
    why = patch_problem("ideation-ground", patch)
    if why:
        raise KBError(why)
    res = _file(kb, ctx, "ideation-ground", f"Ground {idea_id} on {target} ({relation})", rationale, patch)
    flagged = _unverified(kb, [entry]) if res.get("filed") else []
    if flagged:
        res["unverified_grounding"] = flagged
    return res


TOOLS = (ideas, idea_suggest, idea_ground)
ASK_TOOLS = ("ideas",)

INSTRUCTIONS = """\
Ideation is on for this knowledge base. An idea is a question, idea, hypothesis, assumption, or decision, stored as
`ideas/<id>.md` with an id like `idea-trust-calibration-probe-k3x9q2` (readable as kb://ideas/<id>.md). Its `status`
is draft, active, tested, revised, or abandoned, and its `version` rises when its statement or type changes; an
earlier version is cited as `<id>@<n>` and every earlier statement is kept in `get`. Ideas are nodes of kind `idea`,
so `search`, `get`, `neighbors`, and `path` reach them, and `ideas` lists and filters them. An idea's grounding is
the claims, papers, concepts, and challenges it supports, contests, extends, or is about, each backed by a quote; an
idea with no accepted grounding says "No grounding yet." and is not support for anything. `idea_suggest` and
`idea_ground` file suggestions for a person to accept or drop; they never create or change an idea."""
