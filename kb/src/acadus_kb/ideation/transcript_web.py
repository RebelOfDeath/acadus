"""The JSON routes of the Transcripts view, under `/api/x/ideation/transcripts`.

Every route needs the contributor role on the org server; whether the caller may review a given transcript (its importer,
or a maintainer) is decided inside the operations in `transcripts`, so no route can skip it. Raw transcript text leaves
only through `GET /transcripts/{id}`, to a person who may review that transcript. The upload goes through an `upload`
route: the file is parsed and written to the private `transcripts/` folder, and nothing is published."""
from __future__ import annotations

from acadus_kb.kb import KBError
from acadus_kb.web import WebRoute

from . import ops, sharing, transcript_extract as tx, transcripts


def _who(env, request) -> str:
    return ops.who(env.kb, env.who(request))


def _role(env):
    return getattr(env, "role", None)


def _int(body: dict, key: str):
    v = body.get(key)
    if v is None or v == "":
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float, str)):
        raise KBError(f"{key!r} must be a number")
    try:
        return int(v)
    except ValueError:
        raise KBError(f"{key!r} must be a number") from None


def _text(body: dict, key: str, required: bool = False):
    v = body.get(key)
    if v is None or v == "":
        if required:
            raise KBError(f"send {key!r}")
        return None
    if not isinstance(v, str):
        raise KBError(f"{key!r} must be text")
    return v


def _can(env, who: str, review: dict) -> dict:
    return {a: dict(zip(("allowed", "reason"), transcripts.may(env.kb, who, _role(env), a, review))) for a in sharing.REVIEW}


def list_transcripts(env, request, body) -> dict:
    return {"transcripts": transcripts.list_rows(env.kb, _who(env, request), _role(env)),
            "shared": env.kb.is_shared, "redact_model": transcripts.settings(env.kb)["redact_model"]}


def upload(env, request, form) -> dict:
    kb, who = env.kb, _who(env, request)
    sharing.check(kb, who, _role(env), "transcript-import")
    up = form.get("file")
    if up is None or not getattr(up, "filename", None):
        raise KBError("no file")
    cap = transcripts.settings(kb)
    data = up.file.read(cap["max_bytes"] + 1)
    title, fmt = form.get("title"), form.get("format")
    res = transcripts.import_bytes(kb, data, str(up.filename), who=who, role=_role(env),
                                   title=title if isinstance(title, str) else None,
                                   fmt=fmt if isinstance(fmt, str) and fmt else None)
    env.wrote(request, f"import transcript {res['transcript']}")
    return res


def get_transcript(env, request, body) -> dict:
    who, tid = _who(env, request), request.path_params["id"]
    out = transcripts.view(env.kb, tid, who=who, role=_role(env))
    out["can"] = _can(env, who, transcripts.load(env.kb, tid))
    out["shared"] = env.kb.is_shared
    return out


def map_label(env, request, body) -> dict:
    return transcripts.map_label(env.kb, request.path_params["id"], _text(body, "label", True), _text(body, "to", True),
                                 who=_who(env, request), role=_role(env))


def redact(env, request, body) -> dict:
    start, end = _int(body, "start"), _int(body, "end")
    if (start is None) != (end is None):
        raise KBError("send both start and end, or neither (the whole turn)")
    return transcripts.redact(env.kb, request.path_params["id"], who=_who(env, request), role=_role(env),
                              turn=_int(body, "turn"), span=f"{start}:{end}" if start is not None else None,
                              accept=_text(body, "accept"), drop_turn=_int(body, "drop_turn"), undo=_text(body, "undo"),
                              ignore=_text(body, "ignore"), accept_all_like=_text(body, "accept_all_like"),
                              ignore_all_like=_text(body, "ignore_all_like"))


def suggest(env, request, body) -> dict:
    """The model pass over a transcript. A plan answers at once. A run goes through `env.start_run`, as a turn and a
    recap do (on the org server: a slot of `jobs.max_concurrent_asks`, the server's model key required, a stream only
    the caller reads), and ends its stream with one `ideation` event holding the result."""
    kb, tid, who, role = env.kb, request.path_params["id"], _who(env, request), _role(env)
    budget = body.get("budget_usd")
    plan = tx.suggest_redactions(kb, tid, who=who, role=role, plan=True, budget_usd=budget)     # the refusals, before anything starts
    if body.get("plan"):
        return plan

    def run(emit):
        res = tx.suggest_redactions(kb, tid, who=who, role=role, budget_usd=budget)
        try:
            env.wrote(request, f"model redaction suggestions for {tid}", cost_usd=res.get("cost_usd"))
        except Exception as e:
            res.setdefault("notes", []).append(f"the change was not committed: {type(e).__name__}: {e}")
        emit({**res, "type": "ideation", "final": True})
    return env.start_run(request, "ideation", run, transcript=tid)


def publish(env, request, body) -> dict:
    tid = request.path_params["id"]
    res = transcripts.publish(env.kb, tid, who=_who(env, request), role=_role(env), agreed=bool(body.get("participants_agreed")),
                              keep_raw=bool(body.get("keep_raw")), title=_text(body, "title"))
    if res["status"] != "success":
        raise KBError("the change was refused: " + "; ".join((res.get("errors") or ["validation failed"])[:3])[:600])
    env.wrote(request, f"publish transcript {tid} as {res['session']}")
    return res


def discard(env, request, body) -> dict:
    tid = request.path_params["id"]
    res = transcripts.discard(env.kb, tid, who=_who(env, request), role=_role(env))
    env.wrote(request, f"discard transcript {tid}")
    return res


def routes() -> tuple:
    R = WebRoute
    return (
        R("/transcripts", fn=list_transcripts, role="contributor"),
        R("/transcripts", "upload", upload, method="POST", role="contributor"),
        R("/transcripts/{id}", fn=get_transcript, role="contributor"),
        R("/transcripts/{id}/map", fn=map_label, method="PUT", role="contributor"),
        R("/transcripts/{id}/redact", fn=redact, method="POST", role="contributor"),
        R("/transcripts/{id}/suggest", fn=suggest, method="POST", role="contributor"),
        R("/transcripts/{id}/publish", fn=publish, method="POST", role="contributor"),
        R("/transcripts/{id}/discard", fn=discard, method="POST", role="contributor"),
    )
