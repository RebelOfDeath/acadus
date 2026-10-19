"""The JSON routes of the ideation page (`Extension.web_routes`), under `/api/x/ideation`.

Readers list and read ideas, sessions, and open suggestions. Contributors write, and every write calls the function
the CLI calls (`ops`, `sessions`, `converse`, `apply`) with the acting person from `env.who(request)`, so a rule
those functions enforce holds here too. A write that fails is a `KBError`, which the web layers answer as a 400 with the
operation's message. `say` starts a turn in the background and returns a stream id; the page reads the core's stream
route, which on the org server only the person who started the turn may read."""
from __future__ import annotations

from acadus_kb import apply, ask
from acadus_kb.kb import KBError, Store
from acadus_kb.proposals import find, open_proposals
from acadus_kb.web import NOTES_MAX, WebRoute

from . import converse, model, ops, sessions, view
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


# Reading ---------------------------------------------------------------------------------------

def list_ideas(env, request, body) -> dict:
    return view.list_ideas(env.kb, type=_q(request, "type"), status=_q(request, "status"), author=_q(request, "author"),
                           about=_q(request, "about"), stale=_flag(_q(request, "stale")), limit=int(_q(request, "limit", 300)),
                           with_stale=True)


def get_idea(env, request, body) -> dict:
    out = view.idea_view(env.kb, request.path_params["id"], user=env.who(request))
    out.pop("markdown", None)
    store, titles = Store(env.kb), {}
    for src in out["frontmatter"].get("sources") or []:
        try:
            titles[src["session"]] = sessions.load(store, src["session"])[0]["title"]
        except KBError:
            titles[src["session"]] = None           # the session record is gone: the page marks the link
    out["source_sessions"] = titles
    return out


def get_result(env, request, body) -> dict:
    out = view.result_view(env.kb, request.path_params["id"], user=env.who(request))
    out.pop("markdown", None)
    return out


def list_results(env, request, body) -> dict:
    return view.list_results(env.kb, idea=_q(request, "idea"), limit=int(_q(request, "limit", 300)))


def list_sessions(env, request, body) -> dict:
    return view.list_sessions(env.kb, limit=int(_q(request, "limit", 200)))


def _suggestion(store, row: dict) -> dict:
    """A session's suggestion as the page needs it: its state, what it proposes, and which turns it came from."""
    found = find(store, row["proposal"])
    if found is None:
        return row
    p = found[1]
    patch = p.get("patch") or {}
    out = {**row, "created_at": p.get("created_at"), "created_by": p.get("created_by"), "patch": patch,
           "turns": patch.get("turns") or []}
    decision = p.get("decision")
    if decision:
        out["decision"] = {k: decision.get(k) for k in ("outcome", "note", "at", "by") if decision.get(k) is not None}
    return out


def get_session(env, request, body) -> dict:
    kb, sid = env.kb, request.path_params["id"]
    out = view.session_view(kb, sid, user=env.who(request))
    store = Store(kb)
    out["suggestions"] = [_suggestion(store, s) for s in out["suggestions"]]
    out["turn_records"] = {str(n): r for n, r in sessions.turn_records(kb, sid).items()}
    out["in_progress"] = converse.turn_in_progress(kb, sid)
    out["shared"] = kb.is_shared
    return out


def list_suggestions(env, request, body) -> dict:
    rows = sorted((p for p in open_proposals(Store(env.kb)) if p["kind"] in KINDS_REQUIRED), key=lambda p: p["created_at"])
    return {"suggestions": [{"id": p["id"], "kind": p["kind"], "summary": p["summary"], "created_by": p.get("created_by"),
                             "created_at": p["created_at"], "rationale": p["rationale"], "patch": p["patch"]} for p in rows]}


# Ideas -----------------------------------------------------------------------------------------

def new_idea(env, request, body) -> dict:
    who = ops.who(env.kb, env.who(request))
    res = _write(env, request, "new", lambda s: {"idea": _brief(ops.create(
        s, type=_text(body, "type", True), title=_text(body, "title", True), statement=_text(body, "statement", True),
        who=who, status=body.get("status") or "draft"))}, "new idea")
    return {**res, "note": model.NO_GROUNDING}


def edit_idea(env, request, body) -> dict:
    iid, who = request.path_params["id"], ops.who(env.kb, env.who(request))
    if all(body.get(k) is None for k in ("statement", "type", "title")):
        raise KBError("nothing to change: send statement, type, or title")
    res = _write(env, request, "edit", lambda s: ops.edit(s, iid, who=who, statement=_text(body, "statement"),
                                                          type=_text(body, "type"), title=_text(body, "title")),
                 f"edit {iid}")
    fm = res.pop("frontmatter")
    return {**res, "idea": _brief(fm)}


def set_status(env, request, body) -> dict:
    iid, who = request.path_params["id"], ops.who(env.kb, env.who(request))
    res = _write(env, request, "status", lambda s: ops.set_status(s, iid, _text(body, "status", True), who), f"status of {iid}")
    return {**res, "idea": _brief(res.pop("frontmatter"))}


def ground(env, request, body) -> dict:
    kb, iid, who = env.kb, request.path_params["id"], ops.who(env.kb, env.who(request))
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
    ops.who(env.kb, env.who(request))

    def run(store):
        out = ops.unground(store, iid, _text(body, "target", True), _text(body, "layer"), _text(body, "relation"))
        return {"idea": _brief(out["frontmatter"]), "removed": out["removed"]}
    return _write(env, request, "unground", run, f"unground {iid}")


def link(env, request, body) -> dict:
    iid = request.path_params["id"]
    ops.who(env.kb, env.who(request))
    target, relation = _text(body, "target", True), _text(body, "relation")
    if body.get("remove"):
        res = _write(env, request, "link", lambda s: ops.remove_link(s, iid, target, relation), f"unlink {iid}")
    else:
        if not relation:
            raise KBError(f"relation is required: one of {', '.join(model.LINK_RELATIONS)}")
        version = body.get("version")
        res = _write(env, request, "link", lambda s: ops.add_link(s, iid, target, relation, int(version) if version else None),
                     f"link {iid}")
    fm = res.pop("frontmatter")
    return {**res, "idea": _brief(fm), "links": fm["links"]}


def fork(env, request, body) -> dict:
    iid, who = request.path_params["id"], ops.who(env.kb, env.who(request))

    def run(store):
        old, _ = ops.load(store, iid)
        fm = ops.create(store, type=_text(body, "type") or old["type"], title=_text(body, "title") or old["title"],
                        statement=_text(body, "statement") or old["statement"], who=who,
                        links=[{"idea": iid, "relation": "derived-from", "version": old["version"]}])
        return {"idea": _brief(fm), "derived_from": {"idea": iid, "version": old["version"]}}
    return _write(env, request, "fork", run, f"fork {iid}")


def idea_notes(env, request, body) -> dict:
    iid = request.path_params["id"]
    ops.who(env.kb, env.who(request))
    text = _notes(body)
    res = _write(env, request, "notes", lambda s: ops.set_notes(s, iid, text), f"notes on {iid}")
    res.pop("frontmatter", None)
    return res


# Sessions and suggestions ----------------------------------------------------------------------

def new_session(env, request, body) -> dict:
    kb = env.kb
    who = ops.who(kb, env.who(request))
    title = _text(body, "title") or f"Conversation of {model.stamp()[:10]}"
    res = _write(env, request, "session new", lambda s: {"session": sessions.create(s, title=title, who=who)}, "new session")
    fm = res.pop("session")
    res.update(session=fm["session_id"], title=fm["title"])
    if kb.is_shared:
        res["visibility"] = "visible to every reader of this knowledge base"
    return res


def session_notes(env, request, body) -> dict:
    sid = request.path_params["id"]
    ops.who(env.kb, env.who(request))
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
    text = converse.check_text(kb, _text(body, "text", True))
    if not sessions.exists(Store(kb), sid):
        raise KBError(f"no session {sid!r}")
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


def _suggestion_proposal(env, pid: str) -> dict:
    p = apply.show(env.kb, pid)
    if p["kind"] not in KINDS_REQUIRED:
        raise KBError(f"{pid} is a {p['kind']} proposal, not an ideation one")
    return p


def accept(env, request, body) -> dict:
    kb, pid = env.kb, request.path_params["id"]
    who = ops.who(kb, env.who(request))
    p = _suggestion_proposal(env, pid)
    edits = {}
    for key, name in (("label", "title"), ("statement", "statement"), ("type", "type")):
        if body.get(key) is not None:
            if p["kind"] != "ideation-suggest":
                raise KBError(f"{key!r} edits an ideation-suggest proposal; {pid} is {p['kind']}")
            edits[name] = _text(body, key)
    res = apply.approve(kb, pid, note=_text(body, "note"), user=who, edits=edits or None)
    if res.get("status") == "failure":
        raise KBError("the change was refused: " + "; ".join(res.get("errors") or [])[:600])
    env.wrote(request, f"accept {pid}")
    return res


def drop(env, request, body) -> dict:
    kb, pid = env.kb, request.path_params["id"]
    who = ops.who(kb, env.who(request))
    _suggestion_proposal(env, pid)
    note = _text(body, "note")
    res = apply.reject(kb, pid, note=f"dropped by {who}" + (f": {note}" if note else ""))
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
        R("/ideas/{id}/notes", fn=idea_notes, method="PUT", role="contributor"),
        R("/results", fn=list_results, role="reader"),
        R("/results/{id}", fn=get_result, role="reader"),
        R("/sessions", fn=list_sessions, role="reader"),
        R("/sessions", fn=new_session, method="POST", role="contributor"),
        R("/sessions/{id}", fn=get_session, role="reader"),
        R("/sessions/{id}/say", fn=say, method="POST", role="contributor"),
        R("/sessions/{id}/notes", fn=session_notes, method="PUT", role="contributor"),
        R("/suggestions", fn=list_suggestions, role="reader"),
        R("/suggestions/{id}/accept", fn=accept, method="POST", role="contributor"),
        R("/suggestions/{id}/drop", fn=drop, method="POST", role="contributor"),
    )
