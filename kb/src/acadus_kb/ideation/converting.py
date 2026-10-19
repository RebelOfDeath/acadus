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


def _kinds():
    from . import model, results
    return ((sessions.DIR, sessions.is_session_id, "session"), (model.DIR, model.is_idea_id, "idea"),
            (results.DIR, results.is_result_id, "result"))


def on_convert(kb, direction: str, user: str, store, keep_notes: bool = False) -> dict | None:
    """Sessions', ideas', and results' notes move with the kind. `keep_notes` (`--keep-notes-as-team-notes`) leaves
    all of them in the records as team notes, as for papers."""
    if direction == "shared":
        if keep_notes:
            return None
        rows, counts = {}, {}
        for folder, _, label in _kinds():
            for rel in store.list(folder):
                text = store.read(rel)
                parts = recordtext.split_notes(text)
                if parts is None or parts[1] == "":
                    continue
                rid = sessions.id_of(rel)
                new = recordtext.with_notes(text, "")
                if _restore(new, parts[1], user) != text:
                    raise KBError(f"{rel}: cannot be converted without changing bytes (unusual formatting in the notes section)")
                store.write(rel, new)
                rows[rid] = parts[1]
                counts[label] = counts.get(label, 0) + 1
        if not rows:
            return None
        return {"session_notes_moved": counts.get("session", 0), **{f"{k}_notes_moved": v for k, v in counts.items() if k != "session"},
                "notes": rows}
    backend = personal.backend_for(kb)
    ours = lambda k: any(is_id(k) for _, is_id, _ in _kinds())            # noqa: E731
    mine = {k: v for k, v in backend.list_notes(user).items() if ours(k) and v}
    restored, counts = 0, {}
    for folder, _, label in _kinds():
        for rel in store.list(folder):
            rid = sessions.id_of(rel)
            if rid in mine:
                store.write(rel, _restore(store.read(rel), mine[rid], user))
                restored += 1
                counts[label] = counts.get(label, 0) + 1
    left = len(mine) - restored         # notes on a record that no longer exists stay in the overlay row that is deleted
    claimed = sorted(k for k in backend.list_notes(user) if ours(k))        # the core does not count these as papers' notes
    if not mine and not claimed:
        return None
    return {"session_notes_restored": counts.get("session", 0), **{f"{k}_notes_restored": v for k, v in counts.items() if k != "session"},
            **({"session_notes_without_a_session": left} if left else {}), "overlay_keys": claimed}
