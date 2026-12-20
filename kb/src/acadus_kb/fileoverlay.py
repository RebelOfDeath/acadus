"""A git-friendly overlay for a personal KB: reading state and notes on records
the KB does not own (the papers of an upstream).

A personal KB commits its overlay, so the format is plain files that diff
well and open in Obsidian:

    overlay/reading.json            one object keyed by `<layer>/<node id>`,
                                    sorted keys, two-space indent, so marking
                                    one paper changes a few lines
    overlay/notes/<layer>/<id>.md   one Markdown file per paper with notes
    overlay/focus.json              focus concepts, when set through the backend

It implements M3's `OverlayBackend`. A personal KB has one owner, so the
`user` argument of every method is ignored: whoever runs the KB is the
person whose state this is. A shared KB keeps the SQLite overlay (gitignored)
and a server keeps its database; `state_backend` picks the right one.

An `overlay/personal.sqlite` that an earlier version wrote into a personal KB
is moved into these files the first time the backend is used. Rows of people
other than the owner never move, because a personal KB commits its overlay
and another person's state must not end up in git; those rows stay in the
SQLite file, which is then git-ignored by name."""
from __future__ import annotations

import json
import re
from contextlib import contextmanager
from pathlib import Path

from . import personal
from .kb import KBError
from .personal import OVERLAY_DIR, OverlayBackend, merge_reading
from .util import atomic_write

READING_FILE = "reading.json"
NOTES_DIR = "notes"
FOCUS_FILE = "focus.json"
OWNER = "owner"
LAYER_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._#-]{0,199}$")


def split_key(key: str) -> tuple[str, str]:
    """`hall/lovelace2025trust-abc123` to ('hall', 'lovelace2025trust-abc123'),
    or KBError when either half could name a path outside the overlay."""
    layer, sep, node = key.partition("/")
    if not sep or not LAYER_RE.match(layer) or not ID_RE.match(node) or ".." in node:
        raise KBError(f"not an overlay key: {key!r} (expected <layer>/<node id>)")
    return layer, node


def _dump(data: dict) -> str:
    return json.dumps(data, indent=2, ensure_ascii=False, sort_keys=True) + "\n"


@contextmanager
def _locked(root: Path):
    """An exclusive lock for a read-modify-write of reading.json, so the web
    server and the CLI cannot lose each other's marks."""
    root.mkdir(parents=True, exist_ok=True)
    try:
        import fcntl
    except ImportError:  # no flock on this platform; a single writer is assumed
        yield
        return
    with open(root / ".lock", "w") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)


class FileOverlayBackend(OverlayBackend):
    def __init__(self, root: Path, kb=None):
        self.root = Path(root)
        self.kb = kb   # when set, a write makes sure git will not ignore the files

    def _written(self) -> None:
        if self.kb is not None:
            ensure_committable(self.kb)

    # Paths ------------------------------------------------------------------
    @property
    def reading_path(self) -> Path:
        return self.root / READING_FILE

    def notes_path(self, key: str) -> Path:
        layer, node = split_key(key)
        return self.root / NOTES_DIR / layer / f"{node}.md"

    def _read(self) -> dict:
        try:
            data = json.loads(self.reading_path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except ValueError as e:
            raise KBError(f"{self.reading_path} is not valid JSON ({e}); fix or remove it")
        if not isinstance(data, dict):
            raise KBError(f"{self.reading_path} must hold one JSON object")
        return data

    def _write(self, data: dict) -> None:
        if data:
            atomic_write(self.reading_path, _dump(data))
            self._written()
        else:
            self.reading_path.unlink(missing_ok=True)

    # Reading ----------------------------------------------------------------
    def get_reading(self, user, node_id):
        return self._read().get(node_id)

    def list_reading(self, user):
        return self._read()

    def set_reading(self, user, node_id, reading):
        split_key(node_id)
        with _locked(self.root):
            data = self._read()
            if reading is None:
                data.pop(node_id, None)
            else:
                data[node_id] = dict(reading)
            self._write(data)

    def update_reading(self, user, node_id, fn):
        split_key(node_id)
        with _locked(self.root):
            data = self._read()
            new = fn(data.get(node_id))
            if new is None:
                data.pop(node_id, None)
            else:
                data[node_id] = new
            self._write(data)
            return new

    # Notes ------------------------------------------------------------------
    def get_notes(self, user, node_id):
        try:
            return self.notes_path(node_id).read_text(encoding="utf-8")
        except FileNotFoundError:
            return None

    def list_notes(self, user):
        out = {}
        base = self.root / NOTES_DIR
        for p in sorted(base.rglob("*.md")) if base.is_dir() else []:
            layer = p.parent.relative_to(base).as_posix()
            out[f"{layer}/{p.stem}"] = p.read_text(encoding="utf-8")
        return out

    def set_notes(self, user, node_id, text):
        path = self.notes_path(node_id)
        if text:
            atomic_write(path, text)
            self._written()
        else:
            path.unlink(missing_ok=True)
            for d in (path.parent, path.parent.parent):
                try:
                    d.rmdir()
                except OSError:
                    break

    # Focus ------------------------------------------------------------------
    def get_focus(self, user):
        try:
            return list(json.loads((self.root / FOCUS_FILE).read_text(encoding="utf-8")))
        except (OSError, ValueError):
            return []

    def set_focus(self, user, slugs):
        if slugs:
            atomic_write(self.root / FOCUS_FILE, json.dumps(list(slugs), indent=2) + "\n")
            self._written()
        else:
            (self.root / FOCUS_FILE).unlink(missing_ok=True)

    # Users and maintenance --------------------------------------------------
    def users(self):
        has = self.reading_path.exists() or (self.root / NOTES_DIR).is_dir() or (self.root / FOCUS_FILE).exists()
        return [OWNER] if has else []

    def delete_user(self, user):
        import shutil
        self.reading_path.unlink(missing_ok=True)
        (self.root / FOCUS_FILE).unlink(missing_ok=True)
        shutil.rmtree(self.root / NOTES_DIR, ignore_errors=True)

    def merge_papers(self, keep, drop):
        with _locked(self.root):
            data = self._read()
            if drop in data:
                moved = data.pop(drop)
                data[keep] = merge_reading(data[keep], moved) if keep in data else moved
                self._write(data)
        try:
            dn = self.get_notes(None, drop)
        except KBError:
            return
        if dn:
            kn = self.get_notes(None, keep)
            self.set_notes(None, keep, (kn.rstrip("\n") + "\n\n" + dn.lstrip("\n")) if kn and kn != dn else dn)
            self.set_notes(None, drop, None)

    def rename_paper(self, old, new):
        with _locked(self.root):
            data = self._read()
            if old in data:
                data[new] = data.pop(old)
                self._write(data)
        try:
            text = self.get_notes(None, old)
        except KBError:
            return
        if text:
            self.set_notes(None, new, text)
            self.set_notes(None, old, None)


# Choosing a backend and migrating ---------------------------------------------------------

def ensure_committable(kb) -> None:
    """A personal KB commits `overlay/`. An `overlay/` line in its
    .gitignore (left by a conversion back from shared) would hide the files, so
    it is replaced: by a line for the SQLite file when rows of other people are
    still in it, and by nothing otherwise."""
    path = kb.root / ".gitignore"
    if not path.exists():
        return
    lines = path.read_text(encoding="utf-8").splitlines()
    if personal.IGNORE_LINE not in lines:
        return
    sqlite_left = personal.overlay_path(kb).exists()
    out = []
    for line in lines:
        if line == personal.IGNORE_LINE:
            if sqlite_left:
                out.append(f"{OVERLAY_DIR}/{personal.OVERLAY_FILE}")
            continue
        out.append(line)
    path.write_text("\n".join(out) + ("\n" if out else ""), encoding="utf-8")


def migrate_sqlite(kb, backend: FileOverlayBackend, user: str | None = None) -> dict:
    """Moves the owner's rows of `overlay/personal.sqlite` into the files.
    The owner is `user` when it has rows, else the only person in the file;
    with several people and no match nothing moves. Returns {moved, left}."""
    sq = personal.SqliteOverlayBackend(personal.overlay_path(kb))
    if not sq.path.exists():
        return {"moved": 0, "left": []}
    people = sq.users()
    email = personal.user_email(user) if user else None
    owner = email if email in people else (people[0] if len(people) == 1 else None)
    moved = 0
    if owner is not None:
        reading, notes = sq.list_reading(owner), sq.list_notes(owner)
        for key, block in reading.items():
            try:
                split_key(key)
            except KBError:
                continue  # a row for a local paper (a kind conversion's leftover): not a layer key
            if backend.get_reading(None, key) is None:
                backend.set_reading(None, key, block)
                moved += 1
        for key, text in notes.items():
            try:
                split_key(key)
            except KBError:
                continue
            if backend.get_notes(None, key) is None:
                backend.set_notes(None, key, text)
        focus = sq.get_focus(owner)
        if focus and not backend.get_focus(None):
            backend.set_focus(None, focus)
        sq.delete_user(owner)
    left = sq.users()
    sq.remove_if_empty()
    return {"moved": moved, "left": left, "owner": owner}


def move_to_sqlite(kb, sqlite, owner: str) -> int:
    """Converting to a shared KB: the state kept in files on an upstream's
    papers becomes `owner`'s rows in the SQLite overlay, and the files go (a
    shared KB's overlay is never committed). Returns the number of papers."""
    files = FileOverlayBackend(kb.root / OVERLAY_DIR, kb)
    readings, notes = files.list_reading(None), files.list_notes(None)
    for key, block in readings.items():
        sqlite.set_reading(owner, key, block)
    for key, text in notes.items():
        sqlite.set_notes(owner, key, text)
    focus = files.get_focus(None)
    if focus:
        sqlite.set_focus(owner, focus)
    files.delete_user(None)
    (kb.root / OVERLAY_DIR / FOCUS_FILE).unlink(missing_ok=True)
    return len(readings)


def move_from_sqlite(kb, sqlite, user: str) -> int:
    """Converting to a personal KB: `user`'s rows for an upstream's papers
    (keys `<layer>/<id>`) become the files of the new personal overlay."""
    files = FileOverlayBackend(kb.root / OVERLAY_DIR, kb)
    n = 0
    for key, block in sqlite.list_reading(user).items():
        try:
            split_key(key)
        except KBError:
            continue
        files.set_reading(None, key, block)
        n += 1
    for key, text in sqlite.list_notes(user).items():
        try:
            split_key(key)
        except KBError:
            continue
        files.set_notes(None, key, text)
    return n


def for_personal_kb(kb, user=None) -> FileOverlayBackend:
    backend = FileOverlayBackend(kb.root / OVERLAY_DIR, kb)
    if personal.overlay_path(kb).exists():
        migrate_sqlite(kb, backend, user)
    return backend


def state_backend(kb, user=None) -> OverlayBackend:
    """Where one person's state on records they do not own is stored: a
    server's backend when it set one, the SQLite overlay of a shared KB, or
    the committed files of a personal KB."""
    if kb.personal_backend is not None:
        return kb.personal_backend
    if kb.is_shared:
        return personal.backend_for(kb)
    return for_personal_kb(kb, user)
