"""What is particular to a group session: each person's private notes on a session.

The notes belong to the core's per-person state (`personal.for_kb(kb, user)`), keyed by the session id: the SQLite
overlay of a shared KB on a folder, the server's database on the org server. They are never in the session record,
the index, a snapshot, a git commit, an export, or another person's view; `get` on a session returns the acting
person's own as `my_notes`. In a personal KB there is no such thing: the session's `## Notes` is already its owner's."""
from __future__ import annotations

from acadus_kb import personal
from acadus_kb.kb import KBError, Store

from . import sessions

PERSONAL = ("this knowledge base is personal, so the session's own Notes are yours; private notes on a session are for "
            "a shared knowledge base, where the Notes belong to the group")


def person(user) -> str | None:
    """The email of the acting person, or None when there is none (a call with no user, as a shared turn's reply is)."""
    return _email(user)


def _email(user) -> str | None:
    try:
        return personal.user_email(user)
    except KBError:
        return None             # a name that is not an email has no overlay


def my_notes(kb, session_id: str, user) -> str:
    """The acting person's own notes on a session of a shared KB: empty when there are none, or when the person is
    unknown (an anonymous reader has no overlay)."""
    email = _email(user)
    if email is None or not kb.is_shared:
        return ""
    return personal.for_kb(kb, email).get_notes(session_id) or ""


def set_my_notes(kb, session_id: str, user, text: str) -> dict:
    """Replaces the acting person's notes on a session (empty text clears them). Refuses a personal KB, a person with
    no email, and a session that does not exist."""
    if not kb.is_shared:
        raise KBError(PERSONAL)
    email = _email(user)
    if email is None:
        raise KBError(personal.NO_USER)
    if not sessions.exists(Store(kb), session_id):
        raise KBError(f"no session {session_id!r}")
    clean = text.replace("\r\n", "\n")
    personal.for_kb(kb, email).set_notes(session_id, clean if clean.strip() else None)
    return {"status": "success", "session": session_id, "my_notes": clean if clean.strip() else ""}
