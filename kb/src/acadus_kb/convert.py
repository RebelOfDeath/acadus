"""`acadus-kb kind set`: turn a personal KB into a shared one and back.

Going shared moves each paper's `reading` block and `## Notes` into the
overlay of one named user (the owner), and moves `[focus] concepts` with
them. Going personal moves one user's state back. Both directions edit record
text in place (recordtext.py), so a record that went shared and came back
has exactly the bytes it started with, human_reviewed records included. The
conversion checks that for every record before it writes anything, and a
record it cannot restore byte for byte stops the whole run.

The overlay lives at `overlay/personal.sqlite`. A user's state on an upstream's
papers (keys `<layer>/<id>`) goes along: files in a personal KB become rows, and
rows become files again.
It holds a person's private state, so in a shared KB it is listed in
.gitignore and never committed (converting to shared adds the ignore line and
untracks the folder; converting back removes the line unless other users'
rows remain)."""
from __future__ import annotations

import shutil

from . import extensions, fileoverlay, index, personal, recordtext, tomledit
from .config import CONFIG_NAME
from .kb import KBError, Lock, Store
from .markdown import split_doc
from .util import atomic_write
from .validate import Validator


def _require_clean_tree(kb) -> str:
    if not kb.is_git() or not shutil.which("git"):
        return "not a git repository, so the working tree could not be checked"
    private = extensions.private_dirs(kb)       # never committed, so never a reason to stop
    dirty = kb.git("status", "--porcelain", "--", ".", *[f":(exclude){d}" for d in private], check=False).stdout.splitlines()
    if dirty:
        shown = "\n  ".join(dirty[:8]) + (f"\n  ... and {len(dirty) - 8} more" if len(dirty) > 8 else "")
        raise KBError("the git working tree has uncommitted changes; commit or stash them first so the conversion "
                      f"is one reviewable commit:\n  {shown}")
    return "clean"


def _commit(kb, message: str) -> str | None:
    if not kb.is_git() or not shutil.which("git"):
        return None
    # A private folder of an extension this KB enables is left out by name, so it never depends on `.gitignore`.
    kb.git("add", "-A", "--", ".", *[f":(exclude){d}" for d in extensions.private_dirs(kb)])
    r = kb.git("commit", "-m", message, check=False)
    if r.returncode != 0:
        raise KBError(f"the conversion is written but git could not commit it: {(r.stderr or r.stdout).strip()[:300]}")
    return kb.git("rev-parse", "HEAD", check=False).stdout.strip()


def _to_shared_text(text: str, keep_notes: bool) -> tuple[str, dict, str | None]:
    """(shared text, the reading block, the notes moved out or None)."""
    new, block = recordtext.swap_reading_for_added_at(text)
    notes = None
    parts = recordtext.split_notes(new)
    if parts is not None and parts[1] != "" and not keep_notes:
        notes = parts[1]
        new = recordtext.with_notes(new, "")
    return new, block, notes


def _to_personal_text(text: str, block: dict | None, notes: str | None) -> str:
    if block is None:
        block = personal.default_reading(recordtext.added_at(text))
    new = recordtext.swap_added_at_for_reading(text, block)
    if notes:
        parts = recordtext.split_notes(new)
        if parts is None:
            raise KBError("a record has no ## Notes section to restore notes into")
        team = parts[1]
        if team == "":
            new = parts[0] + "\n" + notes
        else:
            new = new + ("" if new.endswith("\n") else "\n") + "\n" + notes.lstrip("\n")
    return new


def _run_hooks(kb, direction: str, email: str, store, keep_notes: bool = False) -> dict:
    """What each enabled extension's `on_convert` returned, by extension name. A hook that fails stops the conversion.
    A hook that takes `keep_notes` is told whether `--keep-notes-as-team-notes` was given."""
    import inspect
    out = {}
    for ext in extensions.enabled(kb):
        if ext.on_convert is None:
            continue
        try:
            takes = "keep_notes" in inspect.signature(ext.on_convert).parameters
            res = ext.on_convert(kb, direction, email, store, **({"keep_notes": keep_notes} if takes else {}))
        except KBError as e:
            store.discard()
            raise KBError(f"extension {ext.name}: {e}; nothing was written")
        except Exception as e:
            store.discard()
            raise KBError(f"extension {ext.name} could not convert its state ({type(e).__name__}: {e}); nothing was written")
        if res:
            out[ext.name] = res
    return out


def to_shared(kb, owner, keep_notes_as_team_notes: bool = False) -> dict:
    email = personal.user_email(owner)
    if email is None:
        raise KBError("converting to a shared knowledge base needs --owner EMAIL: the person whose reading state and notes move into the overlay")
    if kb.kind == "shared":
        raise KBError("this knowledge base is already shared")
    tree = _require_clean_tree(kb)
    pre_focus = list(kb.config.get("focus.concepts") or [])
    _config_text(kb, "shared", [] if pre_focus else None)         # refuse before anything is written
    with Lock(kb, "kind-set"):
        store = Store(kb)
        backend = personal.backend_for(kb)
        moved_reading, moved_notes, kept_notes = {}, {}, 0
        for rel in store.list("papers"):
            text = store.read(rel)
            fm, _ = split_doc(text)
            if "reading" not in fm:
                continue
            try:
                new, block, notes = _to_shared_text(text, keep_notes_as_team_notes)
                back = _to_personal_text(new, block, notes)
                new_fm, _ = split_doc(new)
            except KBError as e:
                raise KBError(f"{rel}: {e}")
            if back != text or new_fm != {**{k: v for k, v in fm.items() if k != "reading"}, "added_at": block["added_at"]}:
                raise KBError(f"{rel}: cannot be converted without changing bytes (unusual formatting in the frontmatter "
                              "or the notes section); nothing was written")
            store.write(rel, new)
            pid = fm["paper_id"]
            moved_reading[pid] = block
            if notes is not None:
                moved_notes[pid] = notes
            elif keep_notes_as_team_notes and (recordtext.split_notes(text) or ("", ""))[1]:
                kept_notes += 1
        from_ext = _run_hooks(kb, "shared", email, store, keep_notes_as_team_notes)
        ext_rows = {k: v for res in from_ext.values() for k, v in (res.pop("notes", None) or {}).items()}
        errors = Validator(kb, kind="shared", converting=True).run(store, store.changed())
        if errors:
            store.discard()
            raise KBError("the converted records do not validate; nothing was written:\n  " + "\n  ".join(errors[:8]))
        focus = list(kb.config.get("focus.concepts") or [])
        try:
            for pid, block in moved_reading.items():
                backend.set_reading(email, pid, block)
            for pid, notes in {**moved_notes, **ext_rows}.items():
                backend.set_notes(email, pid, notes)
            if focus:
                backend.set_focus(email, focus)
            store.commit()
        except BaseException:
            # Nothing may be left half moved: take the rows back out.
            for pid in moved_reading:
                backend.set_reading(email, pid, None)
                backend.set_notes(email, pid, None)
            for key in ext_rows:
                backend.set_notes(email, key, None)
            if focus:
                backend.set_focus(email, [])
            if hasattr(backend, "remove_if_empty"):
                backend.remove_if_empty()
            raise
        _write_config(kb, "shared", focus=[] if focus else None)
        upstream_state = fileoverlay.move_to_sqlite(kb, backend, email)
        personal.ignore_overlay(kb)
        if personal.tracked_overlay_files(kb):
            kb.git("rm", "--cached", "-r", "-q", "--", personal.OVERLAY_DIR)
        index.update(kb, full=True)
        sha = _commit(kb, f"acadus-kb: convert to a shared knowledge base (state of {email} moved to overlay/)")
    return {"status": "success", "kind": "shared", "owner": email, "papers": len(moved_reading),
            "reading_moved": len(moved_reading), "notes_moved": len(moved_notes),
            "notes_kept_as_team_notes": kept_notes, "focus_concepts_moved": len(focus), "upstream_state_moved": upstream_state,
            "overlay": f"{personal.OVERLAY_DIR}/{personal.OVERLAY_FILE}", "git": tree, "commit": sha,
            **({"extensions": from_ext} if from_ext else {})}


def to_personal(kb, from_user) -> dict:
    email = personal.user_email(from_user)
    if email is None:
        raise KBError("converting to a personal knowledge base needs --from-user EMAIL: the person whose overlay becomes the reading state in the records")
    if kb.kind != "shared":
        raise KBError("this knowledge base is already personal")
    tree = _require_clean_tree(kb)
    backend = personal.backend_for(kb)
    if email not in backend.users():
        known = ", ".join(backend.users()) or "nobody"
        raise KBError(f"the overlay has no state for {email} (it has: {known})")
    with Lock(kb, "kind-set"):
        store = Store(kb)
        readings = backend.list_reading(email)
        notes = backend.list_notes(email)
        focus = backend.get_focus(email)
        _config_text(kb, "personal", focus or None)               # refuse before anything is written
        restored = 0
        for rel in store.list("papers"):
            text = store.read(rel)
            pid = split_doc(text)[0]["paper_id"]
            try:
                new = _to_personal_text(text, readings.get(pid), notes.get(pid))
            except KBError as e:
                raise KBError(f"{rel}: {e}")
            store.write(rel, new)
            restored += 1
        from_ext = _run_hooks(kb, "personal", email, store)
        claimed = {k for res in from_ext.values() for k in (res.pop("overlay_keys", None) or [])}
        errors = Validator(kb, kind="personal", converting=True).run(store, store.changed())
        if errors:
            store.discard()
            raise KBError("the converted records do not validate; nothing was written:\n  " + "\n  ".join(errors[:8]))
        store.commit()
        _write_config(kb, "personal", focus=focus or None)
        upstream_state = fileoverlay.move_from_sqlite(kb, backend, email)
        backend.delete_user(email)
        others = backend.users()
        if hasattr(backend, "remove_if_empty"):
            backend.remove_if_empty()
        if not others:
            # Other people's rows stay ignored by git, so a personal KB never commits them.
            personal.unignore_overlay(kb)
        index.update(kb, full=True)
        sha = _commit(kb, f"acadus-kb: convert to a personal knowledge base (state of {email} moved into the records)")
    return {"status": "success", "kind": "personal", "from_user": email, "papers": restored,
            "reading_restored": sum(1 for k in readings if "/" not in k),
            "notes_restored": sum(1 for k in notes if "/" not in k and k not in claimed), "focus_concepts_restored": len(focus),
            "upstream_state_restored": upstream_state,
            "left_in_overlay": others, "git": tree, "commit": sha, **({"extensions": from_ext} if from_ext else {})}


def _config_text(kb, kind: str, focus: list[str] | None) -> str:
    """`acadus-kb.toml` as the conversion will leave it. KBError when the file declares `[kb]` or `[focus]` in a form
    that cannot be edited in place (an inline table, dotted keys, a header with spaces or quotes), so a conversion
    checks this before it writes anything."""
    path = kb.root / CONFIG_NAME
    try:
        text = tomledit.set_value(path.read_text(encoding="utf-8"), "kb", "kind", kind)
        if focus is not None:
            text = tomledit.set_value(text, "focus", "concepts", focus)
    except tomledit.UnsafeEdit as e:
        raise KBError(f"{CONFIG_NAME} cannot be edited safely ({e}); nothing was changed. Write `[kb]` with `kind = \"{kind}\"` "
                      "(and `[focus]` as an ordinary table) by hand, then run this again")
    return text


def _write_config(kb, kind: str, focus: list[str] | None) -> None:
    path = kb.root / CONFIG_NAME
    text = _config_text(kb, kind, focus)
    if focus is not None:
        kb.config.set("focus.concepts", focus)
    atomic_write(path, text)
    kb.config.set("kb.kind", kind)
