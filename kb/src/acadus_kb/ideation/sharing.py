"""Who may do what on a shared knowledge base, in one function (`may`), and the filing of an `ideation-edit` proposal
for a change the acting person may not make directly.

A personal KB, or a local KB with no role (the CLI on a folder, the local web app), lets the person acting do
everything. On a shared KB the role decides: readers write nothing; maintainers and owners do everything;
contributors create ideas and sessions, speak in sessions, and change only the ideas they author. Accepting or
dropping an ideation proposal belongs to the people it concerns (see `may`). The core's `proposals approve` and
`reject` stay maintainer-only on the server; this module only adds the narrower ideation paths.

Every write path asks `may` first: the CLI, the MCP tools, the web routes. Appliers run inside the core's approve,
which knows no role, so the check sits where the approve is called."""
from __future__ import annotations

from acadus_kb.kb import KBError, Store
from acadus_kb.proposals import find
from acadus_kb.tools import ROLES

from . import model, ops, sessions

CREATE = ("create_idea", "create_session", "say", "record-result", "recap", "transcript-import", "transcript-extract")
EDIT = ("edit", "status", "ground", "unground", "link", "notes", "contribute")      # on an idea: its authors and maintainers
PROPOSAL = ("accept", "drop")
OTHER = ("session-notes", "map-authors", "close")
REVIEW = ("transcript-review", "transcript-publish", "transcript-discard")     # a transcript's importer and the maintainers
ACTIONS = (*CREATE, *EDIT, *PROPOSAL, *OTHER, *REVIEW)
# What an `ideation-edit` proposal can carry; the other edit actions (grounding, notes) have no proposal form here.
FILEABLE = ("edit", "status", "link")
# Where a proposal comes from when no person filed it: never an author.
MACHINES = frozenset({"mcp", "ask", "pipeline", "ideation-extract", "ideation-recheck"})
WITHDRAWABLE = ("ideation-suggest", "ideation-edit")        # the filer may take these back


def _rank(role: str | None) -> int:
    return ROLES.index(role) if role in ROLES else -1


def _same(a, b) -> bool:
    return bool(a) and bool(b) and str(a).strip().lower() == str(b).strip().lower()


def is_person(store, name: str | None) -> bool:
    """Whether a recorded name is a person: an email, or a plain name that this KB already knows as an author or a
    session participant. The machine sources (`mcp`, `ask`, `pipeline`, ...) never are."""
    name = (name or "").strip()
    if not name or name.lower() in MACHINES:
        return False
    if "@" in name:
        return True
    known = set()
    for iid in ops.ids(store):
        known |= {a["id"].lower() for a in ops.load(store, iid)[0].get("authors") or []}
    for sid in sessions.ids(store):
        known |= {p["id"].lower() for p in sessions.load(store, sid)[0].get("participants") or []}
    return name.lower() in known


def listed(store, session_id: str | None, proposal_id: str | None, fm: dict | None = None) -> bool:
    """Whether a proposal is on the `suggested` list of the session it names: a suggestion that is not has no session
    as far as who decides it and who becomes an author."""
    if not session_id or not proposal_id:
        return False
    if fm is None:
        if not sessions.exists(store, session_id):
            return False
        fm = sessions.load(store, session_id)[0]
    return proposal_id in fm.get("suggested", [])


def speakers_of(store, session_id: str | None, turns=None, proposal_id: str | None = None) -> list[str]:
    """The people (never the assistant) who spoke the cited `turns` of a session, in turn order, when the proposal
    is listed on that session. Nobody when no turns are cited."""
    if not turns or not listed(store, session_id, proposal_id):
        return []
    fm, _ = sessions.load(store, session_id)
    want = set(turns)
    return list(dict.fromkeys(t["speaker"] for t in fm["turns"]
                              if t["n"] in want and sessions.is_person(t) and not sessions.is_anonymous(t["speaker"])))


def spoke_in(store, session_id: str, actor: str, upto: int | None = None, fm: dict | None = None) -> bool:
    """Whether `actor` spoke a person turn of the session, numbered `upto` or lower when given. `fm` is the session's
    frontmatter when the caller has it loaded. In a `transcript` session nobody did: its speakers are names the
    importer mapped, not people who took part here, so being named in one grants no say over what came out of it
    (the publisher and the maintainers decide)."""
    if fm is None:
        if not sessions.exists(store, session_id):
            return False
        fm, _ = sessions.load(store, session_id)
    if fm.get("kind") == "transcript":
        return False
    return any(sessions.is_person(t) and _same(t["speaker"], actor) and (upto is None or t["n"] <= upto)
               for t in fm["turns"])


def opened_by(store, session_id: str, actor: str) -> bool:
    """Whether `actor` may close or reopen the session besides a maintainer: the person who started it (the first
    participant), whoever spoke first in it (an unnamed speaker of a transcript never counts), or, for a transcript,
    the person who published it (`consent.by`)."""
    if not sessions.exists(store, session_id):
        return False
    fm, _ = sessions.load(store, session_id)
    first = next((t["speaker"] for t in fm["turns"] if sessions.is_person(t) and not sessions.is_anonymous(t["speaker"])), None)
    started = (fm.get("participants") or [{}])[0].get("id")
    publisher = (fm.get("consent") or {}).get("by")
    return any(_same(actor, who) for who in (first, started, publisher))


def _idea(store, idea):
    if isinstance(idea, dict):
        return idea
    try:
        return ops.load(store, idea)[0]
    except KBError:
        return None


def _proposal(kb, proposal):
    if isinstance(proposal, dict):
        return proposal
    found = find(Store(kb), proposal)
    return found[1] if found else None


def _not_author(action: str, iid: str) -> str:
    if action == "ground":
        return (f"only the authors of {iid} or a maintainer can change its grounding; `idea_ground` files a suggestion "
                "for them to accept")
    if action == "unground":
        return f"only the authors of {iid} or a maintainer can change its grounding"
    if action == "notes":
        return f"only the authors of {iid} or a maintainer can change its notes"
    if action == "contribute":
        return f"only the authors of {iid} or a maintainer can contribute it to another knowledge base"
    return (f"you are not an author of {iid}: its authors and the maintainers change it directly, "
            "and your change goes to them as an ideation-edit proposal")


def may(kb, actor: str | None, role: str | None, action: str, idea=None, proposal=None,
        session: str | None = None, transcript=None, session_fm: dict | None = None) -> tuple[bool, str]:
    """`(allowed, reason)`: whether `actor`, who holds `role` on `kb`, may do `action` (one of `ACTIONS`).
    `idea` is an idea's frontmatter or id, for the edit actions; `proposal` is a proposal or its id, for accept and
    drop; `session` is a session id, for `session-notes`; `transcript` is a transcript's review record, for the `REVIEW`
    actions; `session_fm` is the session of a suggestion when the caller has it loaded (a page checking every
    suggestion of one session reads it once). The reason is empty when allowed, else a sentence."""
    if action not in ACTIONS:
        raise ValueError(f"unknown action {action!r}")
    if role is None or not kb.is_shared:
        return True, ""
    rank = _rank(role)
    if rank < ROLES.index("contributor"):
        return False, "readers cannot change anything in this knowledge base"
    if rank >= ROLES.index("maintainer"):
        return True, ""
    if action == "say" and session:
        store = Store(kb)
        if sessions.exists(store, session):
            fm, _ = sessions.load(store, session)
            starter = (fm.get("participants") or [{}])[0].get("id")
            if fm.get("kind") == "chat" and not _same(starter, actor):
                return False, (f"{session} is a chat: only the person who started it (and the maintainers) can speak in it; "
                               "start a group session to think together")
        return True, ""
    if action in CREATE:
        return True, ""
    if action == "map-authors":
        return False, "only a maintainer can map author ids"
    if action in REVIEW:
        if transcript and _same(transcript.get("imported_by"), actor):
            return True, ""
        return False, (f"only the person who imported {(transcript or {}).get('id', 'this transcript')} and the maintainers "
                       "can review, publish, or discard it")
    store = Store(kb)
    if action == "close":
        if session and actor and opened_by(store, session, actor):
            return True, ""
        return False, f"only a maintainer, or the person who started {session}, spoke first in it, or published it can close or reopen it"
    if action == "session-notes":
        if session and actor and spoke_in(store, session, actor):
            return True, ""
        return False, f"only the people who spoke in {session} and the maintainers change its notes"
    if action in EDIT:
        fm = _idea(store, idea)
        if fm is None:
            return False, f"no idea {idea!r}"
        if model.is_author(fm, actor):
            return True, ""
        return False, _not_author(action, fm["idea_id"])
    p = _proposal(kb, proposal)
    if p is None:
        return False, f"no proposal {proposal!r}"
    patch, kind = p.get("patch") or {}, p["kind"]
    if action == "drop" and kind in WITHDRAWABLE and _same(p.get("created_by"), actor):
        return True, ""
    if kind == "ideation-suggest":
        sid = patch.get("session")
        fm = session_fm if session_fm is not None and session_fm.get("session_id") == sid else None
        if listed(store, sid, p.get("id"), fm):
            held = fm if fm is not None else (sessions.load(store, sid)[0] if sessions.exists(store, sid) else {})
            if held.get("kind") == "transcript":
                if _same((held.get("consent") or {}).get("by"), actor):
                    return True, ""
                return False, (f"{sid} is a published transcript: the person who published it and the maintainers decide what "
                               "came out of it; being named in the meeting grants no say")
            cited = [n for n in patch.get("turns") or [] if isinstance(n, int)]
            if actor and spoke_in(store, sid, actor, upto=max(cited) if cited else None, fm=fm):
                return True, ""
            return False, (f"only the people who were in {sid} up to the turns this came from, and the maintainers, "
                           "decide what came out of it")
        return False, "a suggestion that came from no session is decided by a maintainer"
    if kind in ("ideation-ground", "ideation-edit", "ideation-status"):
        fm = _idea(store, patch.get("idea_id", ""))
        if fm is not None and model.is_author(fm, actor):
            return True, ""
        return False, f"only the authors of {patch.get('idea_id')} and the maintainers decide this"
    return False, f"a {kind} proposal is decided by a maintainer"


def check(kb, actor, role, action, idea=None, proposal=None, session=None, transcript=None) -> None:
    """Raises a KBError with the reason when `may` says no."""
    ok, why = may(kb, actor, role, action, idea=idea, proposal=proposal, session=session, transcript=transcript)
    if not ok:
        raise KBError(why)


def check_ctx(kb, ctx, action: str, **what) -> None:
    """`check` for a tool call: the acting person is looked up only when a role is in play, since a local call with
    no role needs no identity to be allowed."""
    if ctx.role is not None and kb.is_shared:
        check(kb, ops.who(kb, ctx.user), ctx.role, action, **what)


def drop_note(p: dict, who: str, note: str | None) -> str:
    """What the decision of a drop says: the filer taking back their own proposal is a withdrawal."""
    withdrawn = p["kind"] in WITHDRAWABLE and _same(p.get("created_by"), who)
    return f"{'withdrawn' if withdrawn else 'dropped'} by {who}" + (f": {note}" if note else "")


# Checking a suggestion at filing ------------------------------------------------------------------

def on_file_suggest(kb, store, p: dict, actor) -> None:
    """Called while an `ideation-suggest` is filed, inside the filing lock: a suggestion that names a session may cite
    only turns the acting person spoke, and is then listed on that session (which is what makes it the session's)."""
    patch = p.get("patch") or {}
    sid = patch.get("session")
    if not sid or p.get("decision"):
        return
    who = ops.who(kb, actor)
    if not sessions.exists(store, sid):
        raise KBError(f"no session {sid!r}")
    turns = patch.get("turns") or []
    if not turns:
        raise KBError("a suggestion drawn from a session names the turns it came from (`turns`)")
    fm, _ = sessions.load(store, sid)
    spoken = {t["n"] for t in fm["turns"] if sessions.is_person(t) and _same(t["speaker"], who)}
    bad = sorted(set(turns) - spoken)
    if bad:
        raise KBError(f"{who} did not speak turn{'s' if len(bad) > 1 else ''} {', '.join(map(str, bad))} of {sid}; "
                      "a suggestion may cite only the acting person's own turns")
    sessions.add_suggested(store, sid, [p["id"]])


# The edit proposal --------------------------------------------------------------------------------

def base_of(fm: dict, changes: dict) -> dict:
    """The current value of every field `changes` touches, as the proposal records it."""
    base = {k: fm[k] for k in ("statement", "type", "title", "status") if k in changes}
    if changes.get("add_links") or changes.get("remove_links"):
        base["links"] = fm["links"]
    return base


def on_file_edit(kb, store, p: dict, actor) -> None:
    """Called while an `ideation-edit` is filed through the core `propose` tool, inside the filing lock: the patch's
    `base_version` and `base` are completed from the idea as it is now, whatever the caller wrote, so stale-field
    detection (`moved_fields`) works for every filing path and a patch is never trusted for what it says it was
    written against."""
    from acadus_kb.proposals import OPEN
    from acadus_kb.util import dump_json
    patch = p.get("patch") or {}
    if p.get("decision") or not isinstance(patch.get("changes"), dict):
        return
    fm, _ = ops.load(store, patch.get("idea_id", ""))
    p["patch"] = {**patch, "base_version": fm["version"], "base": base_of(fm, patch["changes"])}
    store.write(f"{OPEN}/{p['id']}.json", dump_json(p))


def moved_fields(fm: dict, patch: dict) -> list[str]:
    """The fields an `ideation-edit` patch was written against that have changed since (by their recorded base
    values, and the version for the statement and type)."""
    changes, base = patch["changes"], patch.get("base") or {}
    moved = [k for k, v in base.items() if k in fm and fm[k] != v]
    if ("statement" in changes or "type" in changes) and fm["version"] != patch["base_version"]:
        moved += [k for k in ("statement", "type") if k in changes and k not in moved]
    return moved


def edit_problem(store, fm: dict, changes: dict) -> str | None:
    """What the applier would refuse about `changes` to the idea `fm`, or None."""
    iid = fm["idea_id"]
    for link in changes.get("add_links") or []:
        try:
            ops.check_link(store, iid, link)
        except KBError as e:
            return str(e)
    for link in changes.get("remove_links") or []:
        if not any(l["idea"] == link["idea"] and link.get("relation") in (None, l["relation"]) for l in fm["links"]):
            return f"{iid} has no link to {link['idea']}" + (f" with relation {link['relation']}" if link.get("relation") else "")
    return None


def trim_changes(fm: dict, changes: dict) -> dict:
    """`changes` without the fields that already hold: the proposal says only what would differ."""
    out = {k: v for k, v in changes.items() if k in ("statement", "type", "title", "status") and v != fm[k]}
    add = [l for l in changes.get("add_links") or [] if l not in fm["links"]]
    if add:
        out["add_links"] = add
    if changes.get("remove_links"):
        out["remove_links"] = changes["remove_links"]
    return out


def file_edit(kb, who: str, idea_id: str, changes: dict, rationale: str | None = None, note: str | None = None) -> dict:
    """Files an `ideation-edit` proposal for `changes` to an idea, written against its current version and the current
    value of each field it changes. It refuses what the applier would refuse (a link to a missing idea or to the idea
    itself, a link to remove that is not there, a change that changes nothing). Returns `{status, proposal, filed,
    note}` (`note` says what happened, in the caller's words when given); a failure of the validation gate is a
    failure result."""
    from acadus_kb.proposals import file_proposal
    from acadus_kb.kb import Lock
    from acadus_kb.validate import Validator
    from .proposals import patch_problem
    changes = {k: v for k, v in changes.items() if v not in (None, [])}
    with Lock(kb, "ideation-edit filing"):
        store = Store(kb)
        fm, _ = ops.load(store, idea_id)
        why = edit_problem(store, fm, changes)
        if why:
            raise KBError(why)
        changes = trim_changes(fm, changes)
        if not changes:
            raise KBError(f"{idea_id} already has every change asked for")
        patch = {"idea_id": idea_id, "base_version": fm["version"], "base": base_of(fm, changes), "changes": changes}
        why = patch_problem("ideation-edit", patch)
        if why:
            raise KBError(why)
        parts = ", ".join(sorted(k.replace("_", " ") for k in changes))
        p = file_proposal(store, "ideation-edit", summary=f"Edit {idea_id}: {parts}"[:200],
                          rationale=(rationale or "").strip() or f"{who} proposes a change to an idea they do not author",
                          evidence=[], patch=patch, created_by=who)
        res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {"status": "failure", "errors": res["errors"]}
    decision = p.get("decision")
    if decision:
        return {"status": "success", "proposal": p["id"], "filed": False,
                "note": f"The same change was already {decision['outcome']}; it is not filed again."}
    return {"status": "success", "proposal": p["id"], "filed": True,
            "note": note or f"Filed as an ideation-edit proposal for an author of {idea_id} or a maintainer to accept or "
                            "drop; nothing was applied."}
