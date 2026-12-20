"""The JSON routes of the ideation page (`Extension.web_routes`), under `/api/x/ideation`.

Readers list and read ideas, sessions, and open suggestions. Contributors write, and every write calls the function
the CLI calls (`ops`, `sessions`, `converse`, `apply`) with the acting person from `env.who(request)`, so a rule
those functions enforce holds here too. A write that fails is a `KBError`, which the web layers answer as a 400 with the
operation's message. `say` starts a turn in the background and returns a stream id; the page reads the core's stream
route, which on the org server only the person who started the turn may read."""
from __future__ import annotations

from acadus_kb import apply, ask
from acadus_kb.kb import KBError, Store
from acadus_kb.proposals import open_proposals
from acadus_kb.web import NOTES_MAX, WebRoute

from . import converse, groups, model, ops, recap, sessions, sharing, view
from . import trajectory as traj
from .cli import _write as write_through
from .grounding import Grounder, entry_of
from .proposals import KINDS_REQUIRED

REPLY_TYPES = ("result", "error", "done")      # events of the reply that would end the stream before the extraction


def _q(request, key, default=None):
    return request.query_params.get(key) or default


def _text(body: dict, key: str, required: bool = False):
    value = body.get(key)
    if value is None:
        if required:
            raise KBError(f"send {key!r}")
        return None
    if not isinstance(value, str):
        raise KBError(f"{key!r} must be text")
    return value


def _notes(body: dict) -> str:
    text = _text(body, "text", True)
    if len(text) > NOTES_MAX:
        raise KBError(f"notes are at most {NOTES_MAX} characters; these are {len(text)}")
    return text


def _flag(value) -> bool | None:
    return None if value in (None, "") else str(value).lower() in ("1", "true", "yes")


def _brief(fm: dict) -> dict:
    return {"id": fm["idea_id"], "type": fm["type"], "status": fm["status"], "version": fm["version"], "title": fm["title"]}


def _write(env, request, label: str, fn, what: str, **audit) -> dict:
    """One writing operation: under the lock, through the validation gate, then (on the org server) committed and audited."""
    res = write_through(env.kb, label, fn)
    if res["status"] != "success":
        raise KBError("the change was refused: " + "; ".join((res.get("errors") or ["validation failed"])[:3])[:600])
    env.wrote(request, what, **audit)
    return res


# Roles ------------------------------------------------------------------------------------------------------
# The org server gives `env` a `role`; the local app has none, and then the person acting may do everything
# (`sharing.may`).

def _role(env):
    return getattr(env, "role", None)


def _can(env, request, action: str, idea=None, proposal=None, session=None, session_fm=None) -> dict:
    ok, why = sharing.may(env.kb, ops.who(env.kb, env.who(request)), _role(env), action, idea=idea, proposal=proposal,
                          session=session, session_fm=session_fm)
    return {"allowed": ok, "reason": why}


def _gate(env, request, who: str, action: str, iid: str | None = None, *, proposal=None, changes=None, body=None,
          session=None):
    """Refuses (a KBError with the reason) a write the person may not make. For a change an `ideation-edit` proposal
    can carry, a contributor's refusal files that proposal instead and returns its answer; None means go ahead."""
    ok, why = sharing.may(env.kb, who, _role(env), action, idea=iid, proposal=proposal, session=session)
    if ok:
        return None
    if not (changes and action in sharing.FILEABLE and _role(env) == "contributor"):
        raise KBError(why)
    res = sharing.file_edit(env.kb, who, iid, changes, _text(body or {}, "rationale"),
                            note=f"An ideation-edit proposal was filed instead of changing the idea: {why}.")
    if res["status"] != "success":
        raise KBError("the change was refused: " + "; ".join((res.get("errors") or ["validation failed"])[:3])[:600])
    return {**res, "status": "filed", "refused": why}


# Reading ---------------------------------------------------------------------------------------

def list_ideas(env, request, body) -> dict:
    return view.list_ideas(env.kb, type=_q(request, "type"), status=_q(request, "status"), author=_q(request, "author"),
                           about=_q(request, "about"), stale=_flag(_q(request, "stale")), limit=int(_q(request, "limit", 300)),
                           with_stale=True, layer=_q(request, "layer"))


def get_idea(env, request, body) -> dict:
    layer = _q(request, "layer")
    out = view.idea_view(env.kb, request.path_params["id"], user=env.who(request), layer=layer)
    out.pop("markdown", None)
    store, titles = Store(env.kb), {}
    for src in (out["frontmatter"].get("sources") or []) if layer in (None, "", model.LOCAL) else []:   # an upstream's sessions are not read here
        try:
            titles[src["session"]] = sessions.load(store, src["session"])[0]["title"]
        except KBError:
            titles[src["session"]] = None           # the session record is gone: the page marks the link
    out["source_sessions"] = titles
    fm = out["frontmatter"]
    out["can"] = {a: _can(env, request, a, idea=fm) for a in sharing.EDIT}
    out["proposed_changes"] = [
        {"id": p["id"], "created_by": p.get("created_by"), "created_at": p["created_at"], "rationale": p["rationale"],
         "patch": p["patch"], "stale": bool(sharing.moved_fields(fm, p["patch"])),
         "moved": sharing.moved_fields(fm, p["patch"]),
         "can": {a: _can(env, request, a, proposal=p) for a in sharing.PROPOSAL}}
        for p in open_proposals(store) if p["kind"] == "ideation-edit" and p["patch"].get("idea_id") == fm["idea_id"]]
    return out


def get_result(env, request, body) -> dict:
    out = view.result_view(env.kb, request.path_params["id"], user=env.who(request))
    out.pop("markdown", None)
    return out


def get_trajectory(env, request, body) -> dict:
    """The idea's trajectory (`trajectory.trajectory`): a time-ordered list of events, read-only."""
    return traj.trajectory(env.kb, request.path_params["id"])


def list_results(env, request, body) -> dict:
    return view.list_results(env.kb, idea=_q(request, "idea"), limit=int(_q(request, "limit", 300)))


def list_sessions(env, request, body) -> dict:
    return view.list_sessions(env.kb, limit=int(_q(request, "limit", 200)))


def _suggestion(row: dict, p: dict | None) -> dict:
    """A session's suggestion as the page needs it: its state, what it proposes, and which turns it came from."""
    if p is None:
        return row
    patch = p.get("patch") or {}
    out = {**row, "created_at": p.get("created_at"), "created_by": p.get("created_by"), "patch": patch,
           "turns": patch.get("turns") or []}
    decision = p.get("decision")
    if decision:
        out["decision"] = {k: decision.get(k) for k in ("outcome", "note", "at", "by") if decision.get(k) is not None}
    return out


def get_session(env, request, body) -> dict:
    """The whole session for the page. The session, the proposals behind its suggestions, and the ideas index are each
    read once for the request."""
    kb, sid = env.kb, request.path_params["id"]
    loaded: dict = {}
    out = view.session_view(kb, sid, user=env.who(request), loaded=loaded)
    fm, proposals = loaded["session"], loaded.get("proposals", {})
    out["suggestions"] = [_suggestion(row, proposals.get(row["proposal"])) for row in out["suggestions"]]
    for row in out["suggestions"]:
        p = proposals.get(row["proposal"])
        if row.get("status") == "open" and p is not None:
            row["can"] = {a: _can(env, request, a, proposal=p, session_fm=fm) for a in sharing.PROPOSAL}
        elif row.get("status") == "open":
            row["can"] = {}
    records = sessions.turn_records(kb, sid)
    out["turn_records"] = {str(n): r for n, r in records.items()}
    out["digest"] = view.session_digest(fm, [{"proposal": r["proposal"], "status": r["status"], "idea": r.get("idea")}
                                             for r in out["suggestions"]], records)
    out["in_progress"] = converse.turn_state(kb, sid) or False        # {by, since, what} while someone is speaking
    out["shared"] = kb.is_shared
    out["can"] = {a: _can(env, request, a, session=sid) for a in ("recap", "close")}
    return out


def get_session_state(env, request, body) -> dict:
    """What a page polls: how many turns, whether anyone is speaking, whether the session is closed, and a digest of
    the suggestions' states and the turns' recorded drops. The page fetches the whole session only when it changes."""
    kb, sid = env.kb, request.path_params["id"]
    store = Store(kb)
    fm, _ = sessions.load(store, sid)
    rows = [view.suggestion_status(store, pid) for pid in fm["suggested"]]
    records = sessions.turn_records(kb, sid)
    return {"id": sid, "turns": len(fm["turns"]), "closed": sessions.status_of(fm) == "closed",
            "in_progress": converse.turn_state(kb, sid) or False, "digest": view.session_digest(fm, rows, records)}


def list_suggestions(env, request, body) -> dict:
    rows = sorted((p for p in open_proposals(Store(env.kb)) if p["kind"] in KINDS_REQUIRED), key=lambda p: p["created_at"])
    return {"suggestions": [{"id": p["id"], "kind": p["kind"], "summary": p["summary"], "created_by": p.get("created_by"),
                             "created_at": p["created_at"], "rationale": p["rationale"], "patch": p["patch"],
                             "can": {a: _can(env, request, a, proposal=p) for a in sharing.PROPOSAL}} for p in rows]}


# Ideas -----------------------------------------------------------------------------------------

def new_idea(env, request, body) -> dict:
    who = ops.who(env.kb, env.who(request))
    _gate(env, request, who, "create_idea")
    res = _write(env, request, "new", lambda s: {"idea": _brief(ops.create(
        s, type=_text(body, "type", True), title=_text(body, "title", True), statement=_text(body, "statement", True),
        who=who, status=body.get("status") or "draft"))}, "new idea")
    return {**res, "note": model.NO_GROUNDING}


def edit_idea(env, request, body) -> dict:
    iid, who = request.path_params["id"], ops.who(env.kb, env.who(request))
    if all(body.get(k) is None for k in ("statement", "type", "title")):
        raise KBError("nothing to change: send statement, type, or title")
    changes = {"statement": _text(body, "statement"), "type": _text(body, "type"), "title": _text(body, "title")}
    filed = _gate(env, request, who, "edit", iid, changes=changes, body=body)
    if filed:
        env.wrote(request, f"propose edit of {iid}")
        return filed
    res = _write(env, request, "edit", lambda s: ops.edit(s, iid, who=who, statement=_text(body, "statement"),
                                                          type=_text(body, "type"), title=_text(body, "title")),
                 f"edit {iid}")
    fm = res.pop("frontmatter")
    return {**res, "idea": _brief(fm)}


def set_status(env, request, body) -> dict:
    iid, who = request.path_params["id"], ops.who(env.kb, env.who(request))
    filed = _gate(env, request, who, "status", iid, changes={"status": _text(body, "status", True)}, body=body)
    if filed:
        env.wrote(request, f"propose status of {iid}")
        return filed
    res = _write(env, request, "status", lambda s: ops.set_status(s, iid, _text(body, "status", True), who), f"status of {iid}")
    return {**res, "idea": _brief(res.pop("frontmatter"))}


def ground(env, request, body) -> dict:
    kb, iid, who = env.kb, request.path_params["id"], ops.who(env.kb, env.who(request))
    _gate(env, request, who, "ground", iid)
    entry = entry_of(_text(body, "target", True), _text(body, "relation", True), _text(body, "evidence", True),
                     _text(body, "layer") or model.LOCAL, _text(body, "location"), target_kind=_text(body, "target_kind"),
                     by=who, at=model.stamp())

    def run(store):
        out = ops.ground(store, Grounder(kb, store), iid, entry, replace=bool(body.get("replace")))
        res = {"idea": _brief(out["frontmatter"]), "changed": out["changed"]}
        if out["warning"]:
            res["warnings"] = [out["warning"]]
        if out["replaced"]:
            res["replaced"] = {"by": who, "entry": out["replaced"]}
        return res
    return _write(env, request, "ground", run, f"ground {iid}")


def unground(env, request, body) -> dict:
    iid = request.path_params["id"]
    _gate(env, request, ops.who(env.kb, env.who(request)), "unground", iid)

    def run(store):
        out = ops.unground(store, iid, _text(body, "target", True), _text(body, "layer"), _text(body, "relation"))
        return {"idea": _brief(out["frontmatter"]), "removed": out["removed"]}
    return _write(env, request, "unground", run, f"unground {iid}")


def link(env, request, body) -> dict:
    iid, who = request.path_params["id"], ops.who(env.kb, env.who(request))
    target, relation = _text(body, "target", True), _text(body, "relation")
    version = body.get("version")
    if body.get("remove"):
        changes = {"remove_links": [{"idea": target, **({"relation": relation} if relation else {})}]}
    else:
        changes = {"add_links": [{"idea": target, "relation": relation, **({"version": int(version)} if version else {})}]} \
            if relation else None
    filed = _gate(env, request, who, "link", iid, changes=changes, body=body)
    if filed:
        env.wrote(request, f"propose link on {iid}")
        return filed
    if body.get("remove"):
        res = _write(env, request, "link", lambda s: ops.remove_link(s, iid, target, relation), f"unlink {iid}")
    else:
        if not relation:
            raise KBError(f"relation is required: one of {', '.join(model.LINK_RELATIONS)}")
        res = _write(env, request, "link", lambda s: ops.add_link(s, iid, target, relation, int(version) if version else None),
                     f"link {iid}")
    fm = res.pop("frontmatter")
    return {**res, "idea": _brief(fm), "links": fm["links"]}


def fork(env, request, body) -> dict:
    iid, who = request.path_params["id"], ops.who(env.kb, env.who(request))
    _gate(env, request, who, "create_idea")          # a fork is a new idea; the one it derives from is not touched

    def run(store):
        old, _ = ops.load(store, iid)
        fm = ops.create(store, type=_text(body, "type") or old["type"], title=_text(body, "title") or old["title"],
                        statement=_text(body, "statement") or old["statement"], who=who,
                        links=[{"idea": iid, "relation": "derived-from", "version": old["version"]}])
        return {"idea": _brief(fm), "derived_from": {"idea": iid, "version": old["version"]}}
    return _write(env, request, "fork", run, f"fork {iid}")


def contribute(env, request, body) -> dict:
    """Sends the idea to an upstream (`to`), or with `plan` shows exactly what would be sent. On the org server the
    upstream must be a KB on the same server (the core's `POST api/contribute`); the person is the contributor."""
    iid = request.path_params["id"]
    who = ops.who(env.kb, env.who(request))
    if not body.get("plan"):
        _gate(env, request, who, "contribute", iid)
    return env.contribute_extension(request, "ideation", "idea", iid, _text(body, "to", True), bool(body.get("plan")))


def idea_notes(env, request, body) -> dict:
    iid = request.path_params["id"]
    _gate(env, request, ops.who(env.kb, env.who(request)), "notes", iid)
    text = _notes(body)
    res = _write(env, request, "notes", lambda s: ops.set_notes(s, iid, text), f"notes on {iid}")
    res.pop("frontmatter", None)
    return res


# Sessions and suggestions ----------------------------------------------------------------------

def new_session(env, request, body) -> dict:
    kb = env.kb
    who = ops.who(kb, env.who(request))
    _gate(env, request, who, "create_session")
    title = _text(body, "title") or f"Conversation of {model.stamp()[:10]}"
    kind = _text(body, "kind") or "chat"
    if kind not in ("chat", "group"):
        raise KBError("a session made here is a chat or a group session")
    seed, source = _text(body, "seed"), _text(body, "seed_source")
    res = _write(env, request, "session new", lambda s: {"session": sessions.create(
        s, title=title, who=who, kind=kind, seed=seed, source=source, seed_limit=converse.settings(kb)["max_seed_chars"])},
                 "new session")
    fm = res.pop("session")
    res.update(session=fm["session_id"], title=fm["title"], kind=fm["kind"])
    if kb.is_shared:
        res["visibility"] = "visible to every reader of this knowledge base"
    return res


def session_notes(env, request, body) -> dict:
    sid = request.path_params["id"]
    _gate(env, request, ops.who(env.kb, env.who(request)), "session-notes", session=sid)
    text = _notes(body)
    res = _write(env, request, "session notes", lambda s: sessions.set_notes(s, sid, text), f"notes on {sid}")
    res.pop("session", None)
    return res


def say(env, request, body) -> dict:
    """Stores the person's turn, answers it, and files suggestions, in the background. The events are the reply's
    (`text`, `tool_use`, `tool_result`, `notice`, `final`, and the reply's own end as `reply_result` or
    `reply_error`), then one `ideation` event with the turn's result, which ends the stream."""
    kb, sid = env.kb, request.path_params["id"]
    who = ops.who(kb, env.who(request))
    _gate(env, request, who, "say", session=sid)
    text = converse.check_text(kb, _text(body, "text", True))
    if not sessions.exists(Store(kb), sid):
        raise KBError(f"no session {sid!r}")
    converse.check_open(Store(kb), sid)
    if converse.turn_in_progress(kb, sid):
        raise KBError("a turn is already in progress in this session")
    role = getattr(env, "role", None)
    try:
        model = converse.converse_model(kb, ask.engine_for(kb))[0]
    except KBError:
        model = None            # the turn reports the configuration problem itself

    def run(emit):
        def tap(event: dict) -> None:
            emit({**event, "type": f"reply_{event['type']}"} if event.get("type") in REPLY_TYPES else event)
        res = converse.turn(kb, sid, text, who, emit=tap, role=role)
        try:
            env.wrote(request, f"turn in {sid}", model=model, cost_usd=res.get("cost_usd"))
        except Exception as e:      # the turn is stored in the KB's files whether or not the commit worked
            res.setdefault("notes", []).append(f"the change was not committed: {type(e).__name__}: {e}")
        emit({**res, "type": "ideation", "final": True})
    return env.start_run(request, "ideation", run, session=sid)


def recap_session(env, request, body) -> dict:
    """Writes a recap turn (see `recap.recap`) in the background and ends the stream with one `ideation` event whose
    `status` says how it went; with `plan` true it answers at once with the estimate and starts nothing."""
    kb, sid = env.kb, request.path_params["id"]
    who = ops.who(kb, env.who(request))
    _gate(env, request, who, "recap")
    if not sessions.exists(Store(kb), sid):
        raise KBError(f"no session {sid!r}")
    if body.get("plan"):
        return recap.plan(kb, sid, who)
    converse.check_open(Store(kb), sid, recap=True)
    if converse.turn_in_progress(kb, sid):
        raise KBError("a turn is already in progress in this session")
    role = getattr(env, "role", None)

    def run(emit):
        res = recap.recap(kb, sid, who, role=role)
        try:
            env.wrote(request, f"recap of {sid}", cost_usd=res.get("cost_usd"))
        except Exception as e:      # the recap is stored in the KB's files whether or not the commit worked
            res.setdefault("notes", []).append(f"the change was not committed: {type(e).__name__}: {e}")
        emit({**res, "type": "ideation", "final": True})
    return env.start_run(request, "ideation", run, session=sid)


def _close(env, request, status: str) -> dict:
    kb, sid = env.kb, request.path_params["id"]
    _gate(env, request, ops.who(kb, env.who(request)), "close", session=sid)
    with converse.exclusive(kb, sid, ops.who(kb, env.who(request))):
        res = _write(env, request, f"session {status}", lambda s: sessions.set_status(s, sid, status),
                     f"{'close' if status == 'closed' else 'reopen'} {sid}")
    fm = res.pop("session")
    return {**res, "session": sid, "closed": sessions.status_of(fm) == "closed"}


def close_session(env, request, body) -> dict:
    return _close(env, request, "closed")


def reopen_session(env, request, body) -> dict:
    return _close(env, request, "open")


def my_notes(env, request, body) -> dict:
    """The acting person's own notes on a session, kept in their overlay and never in the record (reader: everyone may
    keep their own). A personal KB has none: its session Notes are the owner's."""
    sid = request.path_params["id"]
    return groups.set_my_notes(env.kb, sid, env.who(request), _notes(body))


def _suggestion_proposal(env, pid: str) -> dict:
    p = apply.show(env.kb, pid)
    if p["kind"] not in KINDS_REQUIRED:
        raise KBError(f"{pid} is a {p['kind']} proposal, not an ideation one")
    return p


def accept(env, request, body) -> dict:
    kb, pid = env.kb, request.path_params["id"]
    who = ops.who(kb, env.who(request))
    p = _suggestion_proposal(env, pid)
    _gate(env, request, who, "accept", proposal=p)
    edits = {}
    for key, name in (("label", "title"), ("statement", "statement"), ("type", "type")):
        if body.get(key) is not None:
            if p["kind"] != "ideation-suggest":
                raise KBError(f"{key!r} edits an ideation-suggest proposal; {pid} is {p['kind']}")
            edits[name] = _text(body, key)
    res = apply.approve(kb, pid, note=_text(body, "note"), user=who, edits=edits or None)
    if res.get("status") == "failure":
        raise KBError("the change was refused: " + "; ".join(res.get("errors") or [])[:600])
    if res.get("status") == "obsolete":            # the page tells it from an accepted one, with the reason
        res["note"] = (apply.show(kb, pid).get("decision") or {}).get("note")
    env.wrote(request, f"accept {pid}")
    return res


def drop(env, request, body) -> dict:
    kb, pid = env.kb, request.path_params["id"]
    who = ops.who(kb, env.who(request))
    p = _suggestion_proposal(env, pid)
    _gate(env, request, who, "drop", proposal=p)
    res = apply.reject(kb, pid, note=sharing.drop_note(p, who, _text(body, "note")))
    if res.get("status") == "failure":
        raise KBError("the change was refused: " + "; ".join(res.get("errors") or [])[:600])
    env.wrote(request, f"drop {pid}")
    return res


def routes() -> tuple:
    R = WebRoute
    return (
        R("/ideas", fn=list_ideas, role="reader"),
        R("/ideas", fn=new_idea, method="POST", role="contributor"),
        R("/ideas/{id}", fn=get_idea, role="reader"),
        R("/ideas/{id}", fn=edit_idea, method="PUT", role="contributor"),
        R("/ideas/{id}/status", fn=set_status, method="PUT", role="contributor"),
        R("/ideas/{id}/ground", fn=ground, method="POST", role="contributor"),
        R("/ideas/{id}/unground", fn=unground, method="POST", role="contributor"),
        R("/ideas/{id}/link", fn=link, method="POST", role="contributor"),
        R("/ideas/{id}/fork", fn=fork, method="POST", role="contributor"),
        R("/ideas/{id}/contribute", fn=contribute, method="POST", role="contributor"),
        R("/ideas/{id}/notes", fn=idea_notes, method="PUT", role="contributor"),
        R("/ideas/{id}/trajectory", fn=get_trajectory, role="reader"),
        R("/results", fn=list_results, role="reader"),
        R("/results/{id}", fn=get_result, role="reader"),
        R("/sessions", fn=list_sessions, role="reader"),
        R("/sessions", fn=new_session, method="POST", role="contributor"),
        R("/sessions/{id}", fn=get_session, role="reader"),
        R("/sessions/{id}/state", fn=get_session_state, role="reader"),
        R("/sessions/{id}/say", fn=say, method="POST", role="contributor"),
        R("/sessions/{id}/notes", fn=session_notes, method="PUT", role="contributor"),
        R("/sessions/{id}/my-notes", fn=my_notes, method="PUT", role="reader"),
        R("/sessions/{id}/recap", fn=recap_session, method="POST", role="contributor"),
        R("/sessions/{id}/close", fn=close_session, method="POST", role="contributor"),
        R("/sessions/{id}/reopen", fn=reopen_session, method="POST", role="contributor"),
        R("/suggestions", fn=list_suggestions, role="reader"),
        R("/suggestions/{id}/accept", fn=accept, method="POST", role="contributor"),
        R("/suggestions/{id}/drop", fn=drop, method="POST", role="contributor"),
    )
