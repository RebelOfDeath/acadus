"""What `acadus-kb kind set` does with a session's notes (`Extension.on_convert`).

In a personal KB the session's `## Notes` are its owner's. Going shared, they move into the owner's overlay, keyed by
the session id, and the record's `## Notes` is emptied, as for papers; going personal, the converting user's session
notes come back. A record whose notes were moved out and have not been written to since gets exactly its old bytes
back; one whose group notes have text by then gets the person's notes appended under a line saying whose they were.
The check that a record converts without changing bytes runs before anything is written."""
from __future__ import annotations

from acadus_kb import personal, recordtext
from acadus_kb.kb import KBError

from . import sessions

HEADER = "*Private notes of {who}, kept before this knowledge base became personal:*"


def _restore(text: str, notes: str, who: str) -> str:
    parts = recordtext.split_notes(text)
    if parts is None:
        raise KBError("a session has no ## Notes section to restore notes into")
    if parts[1] == "":
        return parts[0] + "\n" + notes
    body = f"{HEADER.format(who=who)}\n\n{notes.strip()}\n"
    return text + ("" if text.endswith("\n") else "\n") + "\n" + body


def on_convert(kb, direction: str, user: str, store) -> dict | None:
    if direction == "shared":
        rows = {}
        for rel in store.list(sessions.DIR):
            text = store.read(rel)
            parts = recordtext.split_notes(text)
            if parts is None or parts[1] == "":
                continue
            sid = sessions.id_of(rel)
            new = recordtext.with_notes(text, "")
            if _restore(new, parts[1], user) != text:
                raise KBError(f"{rel}: cannot be converted without changing bytes (unusual formatting in the notes section)")
            store.write(rel, new)
            rows[sid] = parts[1]
        return {"session_notes_moved": len(rows), "notes": rows} if rows else None
    backend = personal.backend_for(kb)
    mine = {k: v for k, v in backend.list_notes(user).items() if sessions.is_session_id(k) and v}
    restored = 0
    for rel in store.list(sessions.DIR):
        sid = sessions.id_of(rel)
        if sid in mine:
            store.write(rel, _restore(store.read(rel), mine[sid], user))
            restored += 1
    left = len(mine) - restored         # notes on a session that no longer exists stay in the overlay row that is deleted
    return {"session_notes_restored": restored, **({"session_notes_without_a_session": left} if left else {})} if mine else None
