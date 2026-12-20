"""The ideation tools for MCP and Ask, and the `get` getter for idea ids.

`ideas` reads. `idea_suggest` and `idea_ground` file proposals for a person to accept or drop; neither writes an
idea. Tool arguments avoid the name `title`, which the core's schema tidy drops: the idea's title is `label`.
This module must not use `from __future__ import annotations`: a tool's schema is read from real annotations."""

from acadus_kb import upstreams
from acadus_kb.kb import KBError, Lock, Store
from acadus_kb.proposals import file_proposal
from acadus_kb.tools import LayerArg, ext_tool
from acadus_kb.validate import Validator

from . import converse, model, ops, recap, sharing, view
from . import transcript_tools
from . import results as rres
from . import trajectory as traj
from . import sessions as srec
from .grounding import MISMATCH, MISSING, Grounder, entry_of
from .proposals import entry_problem, patch_problem


def get_idea(kb, node_id, user):
    return view.idea_view(kb, node_id, user)


def get_session(kb, node_id, user):
    return view.session_view(kb, node_id, user, turns_limit=converse.settings(kb)["get_turns"])


def get_result(kb, node_id, user):
    return view.result_view(kb, node_id, user)


def node_kind_of(node_id):
    if model.is_idea_id(node_id):
        return "idea"
    if rres.is_result_id(node_id):
        return "result"
    return "session" if srec.is_session_id(node_id) else None


@ext_tool("List ideas (questions, ideas, hypotheses, assumptions, decisions) of this knowledge base, newest change "
          "first. Filter by type, status (draft, active, tested, revised, abandoned), author (an email or name), about "
          "(a concept slug; ideas grounded about it or its sub-concepts), and stale (ideas with a grounding entry "
          "whose target or quote has since gone). `get` on an idea id returns its versions and grounding; with upstreams, "
          "the ideas of a subscribed knowledge base are listed with their layer, and `get` reaches one by its id.")
def ideas(kb, ctx, type: str | None = None, status: str | None = None, author: str | None = None,
          about: str | None = None, stale: bool | None = None, limit: int = 50, layer: LayerArg = None) -> dict:
    return view.list_ideas(kb, type=type, status=status, author=author, about=about, stale=stale, limit=limit,
                           layer=layer, ctx_layers=ctx.layers)


def _file(kb, ctx, kind: str, summary: str, rationale: str, patch: dict, hook=None) -> dict:
    with Lock(kb, f"{kind} filing"):
        store = Store(kb)
        p = file_proposal(store, kind, summary=summary, rationale=rationale, evidence=[], patch=patch,
                          created_by=ctx.source)
        if hook:
            hook(store, p)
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
    sharing.check_ctx(kb, ctx, "create_idea")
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
    res = _file(kb, ctx, "ideation-suggest", f"Suggest {type}: {label.strip()[:100]}", rationale, patch,
                hook=lambda store, p: sharing.on_file_suggest(kb, store, p, ctx.user))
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


@ext_tool("Suggest a change to an existing idea for its authors to accept or drop: any of `label` (the title), "
          "`statement`, `type`, `status`, `add_links` (a list of {idea, relation, version?}; relation is refines, "
          "derived-from, supersedes, or depends-on), and `remove_links` (a list of {idea, relation?}). It files an "
          "`ideation-edit` proposal written against the idea's current version and never changes the idea, whoever "
          "you are acting for; an author or a maintainer accepts it, and the person who filed it becomes an author "
          "when it is applied. A change to the statement or type is refused when the idea has moved to a later "
          "version by then.", writes=True, min_role="contributor")
def idea_edit(kb, ctx, idea_id: str, rationale: str, label: str | None = None, statement: str | None = None,
              type: str | None = None, status: str | None = None, add_links: list[dict] | None = None,
              remove_links: list[dict] | None = None) -> dict:
    who = ops.who(kb, ctx.user)
    sharing.check_ctx(kb, ctx, "create_idea")          # a reader files nothing; anyone who may write may propose
    changes = {"title": label.strip() if label else label, "statement": statement.strip() if statement else statement,
               "type": type, "status": status, "add_links": add_links, "remove_links": remove_links}
    if not any(v not in (None, []) for v in changes.values()):
        raise KBError("nothing to change: give label, statement, type, status, add_links, or remove_links")
    try:
        return sharing.file_edit(kb, who, idea_id, changes, rationale)
    except KBError as e:
        return {"status": "failure", "error": str(e)}


@ext_tool("List the conversation sessions of this knowledge base, newest first, with their participants, how many turns "
          "each has, and how many suggestions were drawn from it. `get` on a session id returns its turns and the "
          "status of each suggestion (open, accepted with the idea it became, or dropped). Sessions are visible to "
          "every reader of the knowledge base.")
def sessions(kb, ctx, limit: int = 20) -> dict:
    return view.list_sessions(kb, limit=limit)


@ext_tool("Start a conversation session titled `label`, for the acting user. Returns its id; `session_say` talks in it. "
          "`group` true starts a group session, which any contributor may speak in, one turn at a time; it needs a "
          "shared knowledge base. `seed` is optional opening context (text, at most `[ideation] max_seed_chars`, no line "
          "starting with `## `), stored with the session and shown to the model on every later turn; `seed_source` says "
          "where it came from (for example a result id). Seeding calls no model.", writes=True, min_role="contributor")
def session_new(kb, ctx, label: str, group: bool = False, seed: str | None = None, seed_source: str | None = None) -> dict:
    who = ops.who(kb, ctx.user)
    sharing.check_ctx(kb, ctx, "create_session")
    try:
        fm = converse._write(kb, "session new", lambda s: srec.create(s, title=label, who=who,
                                                                       kind="group" if group else "chat", seed=seed, source=seed_source,
                                                                       seed_limit=converse.settings(kb)["max_seed_chars"]))
    except KBError as e:
        return {"status": "failure", "error": str(e)}
    out = {"status": "success", "session": fm["session_id"], "title": fm["title"], "kind": fm["kind"]}
    if fm.get("seed"):
        out["seeded"] = True
    if kb.is_shared:
        out["visibility"] = "every reader of this knowledge base can read this session"
    return out


@ext_tool("Say something in a conversation session as the acting user and get the reply. The turn is stored, the "
          "assistant answers from the knowledge base (citing claim ids), and questions, ideas, hypotheses, assumptions, "
          "and decisions found in what was said are filed as suggestions for a person to accept or drop; nothing is "
          "created. The result has `reply`, `suggested` (the filed proposals), `dropped` (what was refused and why), "
          "`notes`, and `cost_usd`. A turn calls a model, so it costs money and takes a while.",
          writes=True, min_role="contributor", paid=True)
def session_say(kb, ctx, session: str, text: str) -> dict:
    sharing.check_ctx(kb, ctx, "say", session=session)
    return converse.turn(kb, session, text, ctx.user, role=ctx.role)


@ext_tool("Write a recap of a session: a short \"where we are\" over its latest turns and the ideas accepted from it, "
          "citing turns as [[turn:N]], stored in the session as an assistant turn of kind `recap`. It calls a model "
          "once, is never automatic, and is held to `[ideation] recap_budget_usd`. A closed session takes none. "
          "`plan` true returns the estimated cost and what would be read, calls no model, and stores nothing.",
          writes=True, min_role="contributor", paid=True)
def session_recap(kb, ctx, session: str, plan: bool = False) -> dict:
    sharing.check_ctx(kb, ctx, "recap")
    try:
        return recap.plan(kb, session, ctx.user) if plan else recap.recap(kb, session, ctx.user, role=ctx.role)
    except KBError as e:
        return {"status": "failure", "error": str(e)}


@ext_tool("List the results of this knowledge base, newest first: what runs showed about an idea version. Each row has "
          "the result id, the idea and version tested, the outcome (supports, contradicts, mixed, inconclusive), the "
          "statement, how many runs it cites, and `orphaned` when that idea version is gone. `idea` keeps the results "
          "of one idea. `get` on a result id returns its runs, each with the fingerprint and a reproducibility note.")
def results(kb, ctx, idea: str | None = None, limit: int = 50) -> dict:
    return view.list_results(kb, idea=idea, limit=limit)


@ext_tool("Record a result: what one or more runs showed about one version of an idea. `tests` is `<idea id>@<n>` "
          "(or `acadus-kb:<kb id>/<idea id>@<n>`; leave it empty when the run exports name exactly one idea version), "
          "`outcome` is supports, contradicts, mixed, or inconclusive, `statement` says what the result shows in a "
          "person's words, and `runs` is a list of run exports (JSON objects with `format` set to `acadus-run/1` or `acadus-run/2`, "
          "which the Acadus plugin writes). It files an `ideation-status` proposal when the result earns one (a draft "
          "or active idea to tested; a contradiction of a tested idea to revised) and never changes the status "
          "itself. A run that failed (a nonzero exit code, a timeout, a cancellation) is refused unless "
          "`allow_failed_runs` is true; it is then stored as failed and files no status proposal. `experiment` is optional: the "
          "JSON object of an `acadus-experiment-bundle/1` manifest (`bundle.json` of `acadus-exp experiment export`); the result "
          "then keeps the experiment id and its aggregate, every cited run must carry that experiment id, and the runs must be "
          "those the aggregate covers.", writes=True, min_role="contributor")
def result_record(kb, ctx, tests: str, outcome: str, statement: str, runs: list[dict],
                  allow_failed_runs: bool = False, experiment: dict | None = None) -> dict:
    who = ops.who(kb, ctx.user)
    sharing.check_ctx(kb, ctx, "record-result")
    try:
        return rres.record(kb, tests=tests or None, outcome=outcome, statement=statement, exports=list(runs or []), who=who,
                           allow_failed=bool(allow_failed_runs), experiment=experiment or None)
    except KBError as e:
        return {"status": "failure", "error": str(e)}


@ext_tool("The trajectory of an idea as a time-ordered list of events, each `{at, kind, ...}`: its versions with their "
          "statements, the grounding a person accepted, the conversation turns it came from, the ideas it derives from "
          "and the ideas derived from it (derived-from, refines, supersedes, three steps each way), its results with "
          "their outcome and runs (with the experiment and the implementation behind them), the code that was built for them (a `code` "
          "event per implementation, with its commit range), and the status changes that were proposed and decided. Read-only.")
def trajectory(kb, ctx, idea: str) -> dict:
    return traj.trajectory(kb, idea)


@ext_tool("Contribute an idea to an upstream knowledge base (`to` is the upstream's name) for its maintainers to approve. "
          "It sends the idea's type, title, current statement, earlier versions, authors, and the accepted grounding on "
          "that upstream's own records; it never sends sessions, turn text, notes, suggested grounding, or results, and "
          "leaves out grounding on records the upstream does not have (listed in the plan). With `plan` true nothing is "
          "sent and the result shows exactly what would be. Needs the contributor role on the upstream, and a hosted "
          "knowledge base contributes from its web page.", writes=True, min_role="contributor")
def idea_contribute(kb, ctx, idea_id: str, to: str, plan: bool = False) -> dict:
    from acadus_kb.contribute import contribute_extension
    if not plan:
        sharing.check_ctx(kb, ctx, "contribute", idea=idea_id)
    return contribute_extension(kb, "ideation", "idea", idea_id, to, plan=bool(plan), user=ctx.user)


TOOLS = (ideas, idea_suggest, idea_ground, idea_edit, sessions, session_new, session_say, session_recap, results, result_record, trajectory,
         idea_contribute, *transcript_tools.TOOLS)
ASK_TOOLS = ("ideas", "sessions", "results", "trajectory")

INSTRUCTIONS = """\
Ideation is on for this knowledge base. An idea is a question, idea, hypothesis, assumption, or decision, stored as
`ideas/<id>.md` with an id like `idea-trust-calibration-probe-k3x9q2` (readable as kb://ideas/<id>.md). Its `status`
is draft, active, tested, revised, or abandoned, and its `version` rises when its statement or type changes; an
earlier version is cited as `<id>@<n>` and every earlier statement is kept in `get`. Ideas are nodes of kind `idea`,
so `search`, `get`, `neighbors`, and `path` reach them, and `ideas` lists and filters them. An idea's grounding is
the claims, papers, concepts, and challenges it supports, contests, extends, or is about, each backed by a quote; an
idea with no accepted grounding says "No grounding yet." and is not support for anything. `idea_suggest`,
`idea_ground`, and `idea_edit` file suggestions for a person to accept or drop; they never create or change an idea. With upstreams,
`ideas` takes a `layer` and lists a subscribed knowledge base's ideas too, each row with its `layer`; `get` on an
upstream idea's id returns it with that layer. `idea_contribute` (contributor) sends an idea to an upstream for its
maintainers to approve, with `plan` showing what would be sent; sessions, turn text, and notes never leave.

Conversations are sessions, stored as `sessions/<id>.md` with an id like `session-20261019-k3x9q2` (readable as
kb://sessions/<id>.md). A session is a node of kind `session`: `search` finds its turns, `get` returns its turns and
the status of each suggestion drawn from it, and `sessions` lists them. An idea that came from a session has an edge
to it with the relation `from-session`. `session_new` and `session_say` (contributor) start a session and talk in it as
the acting user; `session_new` takes an optional `seed` (opening context, no model call) that later turns see; `session_say` calls a model and files suggestions, and never creates an idea. A group session
(`session_new` with `group`, on a shared knowledge base) is one any contributor may speak in, one turn at a time; its
`get` says who is speaking (`in_progress`) and whether it is `closed`, and `session_recap` (contributor) writes a short
"where we are" into it on request. A closed session takes no new turns.

Results are `results/<id>.md` with an id like `result-triage-cut-latency-q7m2xa`: what runs showed about one version
of an idea (`tests` is `<idea id>@<n>`), with an outcome (supports, contradicts, mixed, inconclusive), a statement a
person wrote, and the runs it cites, each with the fingerprint (inputs hash, outputs hashes, commit, whether the
tree was dirty) that makes it checkable without the project. A run is named `acadus:<project>/<producer id>/<run
id>`; an idea version across systems is `acadus-kb:<kb id>/<idea id>@<n>`. Results are nodes of kind `result` with an
edge `tests` to the idea; `results` lists them, `get` returns one with a reproducibility note per run, and a result
whose idea version has gone is `orphaned`. `result_record` (contributor) records one from run exports and files an
`ideation-status` proposal when it earns one; it never changes a status. A run entry may name the `implementation` behind
its producer (id, plan, idea version, and the base and head commits), and a result recorded with an experiment's bundle
manifest has an `experiment` block (the id and the aggregate). `trajectory` lists an idea's versions, grounding, sessions,
related ideas, the code built for it, results, and decided status proposals in time order.

Meeting transcripts are imported, reviewed, and published by a person (CLI or web page); no tool reads raw transcript text.
A published transcript is a session of kind `transcript`, whose speakers who are not people of the group appear as
`external-1`, `external-2`, and `unknown`. `transcripts` lists what waits for review (status and counts, never text), and
`transcript_extract` (contributor) files suggestions from a published transcript's turns, citing them."""
