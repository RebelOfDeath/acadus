"""Personal state: the `reading` block, personal notes, and focus concepts.

In a personal KB they live in the record files and the config, as they always
have (`FilePersonalState`). In a shared KB they never touch a file: each
person's state lives in an overlay keyed by (user, node id)
(`OverlayPersonalState`), so two people can mark the same paper differently
and nobody can read another person's state through any query, search, SQL
statement, or exported file.

Every reader and writer of personal state goes through `for_kb(kb, user)`.
The `user` is passed explicitly down each call path (an email string, or any
object with an `.email`); a personal KB ignores it. The overlay's storage is
an `OverlayBackend`. This module ships one for local use, a SQLite file at
`overlay/personal.sqlite`; the server implements the same few methods over
its control-plane database and sets `kb.personal_backend`."""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from .kb import KBError, Lock, Store
from .util import now_utc, today

STATUSES = ("unread", "skimmed", "reading", "read")
OVERLAY_DIR = "overlay"
OVERLAY_FILE = "personal.sqlite"

NO_USER = ("this knowledge base is shared, so reading status and personal notes belong to a person: "
           "pass --user EMAIL (or set ACADUS_USER)")


# Users ----------------------------------------------------------------------------

def user_email(user) -> str | None:
    """The normalized email of a user context: None, an email string, or an
    object with an `.email` attribute. Emails compare case-insensitively."""
    if user is None:
        return None
    email = user if isinstance(user, str) else getattr(user, "email", None)
    email = (email or "").strip().lower()
    if not email:
        return None
    if "@" not in email:
        raise KBError(f"a user is an email address, not {email!r}")
    return email


# Pure helpers -----------------------------------------------------------------------

def default_reading(added_at: str | None = None) -> dict:
    return {"status": "unread", "added_at": added_at or today(), "read_at": None, "priority": None}


def apply_mark(block: dict | None, status: str, priority: float | None = None, added_at: str | None = None) -> dict:
    """The reading block after `mark`: the status set, `read_at` stamped the
    first time a paper becomes read, and the priority replaced when given."""
    r = dict(block) if block else default_reading(added_at)
    r["status"] = status
    if status == "read" and not r.get("read_at"):
        r["read_at"] = today()
    if priority is not None:
        r["priority"] = int(priority) if float(priority).is_integer() else priority
    return r


def merge_reading(keep: dict, drop: dict) -> dict:
    """Two reading blocks for one paper that is being merged away: the
    further-along status wins, and the earlier `added_at`."""
    kr, dr = dict(keep or {}), dict(drop or {})
    if STATUSES.index(dr.get("status", "unread")) > STATUSES.index(kr.get("status", "unread")):
        kr = {**kr, "status": dr["status"], "read_at": dr.get("read_at") or kr.get("read_at")}
    if dr.get("added_at") and (not kr.get("added_at") or dr["added_at"] < kr["added_at"]):
        kr["added_at"] = dr["added_at"]
    return kr


def strip_personal_frontmatter(fm: dict) -> dict:
    """A copy of a paper's frontmatter without personal state: the `reading`
    block, and the `added_at` date a shared record keeps in its place."""
    return {k: v for k, v in fm.items() if k not in ("reading", "added_at")}


def strip_personal(record: str, keep_team_notes: bool = False) -> str:
    """A copy of a paper record's text for a contribution: no `reading` block,
    no `added_at`, and an empty `## Notes` unless `keep_team_notes` (in a
    shared KB the notes are the team's; in a personal KB they are yours, so
    leave the default). Every other byte is unchanged."""
    from . import recordtext
    text = recordtext.drop_keys(record, ("reading", "added_at"))
    if not keep_team_notes and recordtext.split_notes(text) is not None:
        text = recordtext.with_notes(text, "")
    return text


# Backends ---------------------------------------------------------------------------

class OverlayBackend:
    """Storage for an overlay: rows keyed by (user, node id) holding a
    reading block and a notes text, plus each user's focus concepts. One
    instance serves one knowledge base. The SQLite file below implements it
    for local use; the server implements it over its database."""

    def get_reading(self, user: str, node_id: str) -> dict | None: raise NotImplementedError

    def list_reading(self, user: str) -> dict[str, dict]: raise NotImplementedError

    def set_reading(self, user: str, node_id: str, reading: dict | None) -> None:
        """Replaces the block (None clears it); notes on the row stay."""
        raise NotImplementedError

    def update_reading(self, user: str, node_id: str, fn) -> dict:
        """Atomically stores `fn(current block or None)` and returns it."""
        raise NotImplementedError

    def get_notes(self, user: str, node_id: str) -> str | None: raise NotImplementedError

    def list_notes(self, user: str) -> dict[str, str]: raise NotImplementedError

    def set_notes(self, user: str, node_id: str, text: str | None) -> None:
        """Replaces the notes (None or empty clears them); the block stays."""
        raise NotImplementedError

    def get_focus(self, user: str) -> list[str]: raise NotImplementedError

    def set_focus(self, user: str, slugs: list[str]) -> None: raise NotImplementedError

    def users(self) -> list[str]: raise NotImplementedError

    def delete_user(self, user: str) -> None: raise NotImplementedError

    # Maintenance that spans every user of the KB.
    def merge_papers(self, keep: str, drop: str) -> None:
        """Folds each user's state for `drop` into their state for `keep`."""
        raise NotImplementedError

    def rename_paper(self, old: str, new: str) -> None: raise NotImplementedError


SCHEMA = """
CREATE TABLE IF NOT EXISTS overlay(user TEXT NOT NULL, node_id TEXT NOT NULL, reading TEXT, notes TEXT,
    updated_at TEXT NOT NULL, PRIMARY KEY (user, node_id));
CREATE TABLE IF NOT EXISTS focus(user TEXT PRIMARY KEY, concepts TEXT NOT NULL);
"""


def _dumps(block: dict) -> str:
    return json.dumps(block, ensure_ascii=False)


class SqliteOverlayBackend(OverlayBackend):
    """`overlay/personal.sqlite` in a KB folder. It uses the default rollback
    journal, so the database is one file that commits with the KB. Reading
    never creates the file or its folder."""

    def __init__(self, path: Path):
        self.path = Path(path)

    def _connect(self, write: bool = False):
        if not self.path.exists():
            if not write:
                return None
            self.path.parent.mkdir(parents=True, exist_ok=True)
        con = sqlite3.connect(self.path, timeout=30, isolation_level=None)
        con.row_factory = sqlite3.Row
        if write:
            con.executescript(SCHEMA)
        else:
            try:
                con.execute("SELECT 1 FROM overlay LIMIT 1")
            except sqlite3.OperationalError:
                con.close()
                return None
        return con

    def _row(self, con, user, node_id):
        return con.execute("SELECT reading, notes FROM overlay WHERE user = ? AND node_id = ?", (user, node_id)).fetchone()

    def _put(self, con, user, node_id, reading, notes) -> None:
        if reading is None and not notes:
            con.execute("DELETE FROM overlay WHERE user = ? AND node_id = ?", (user, node_id))
        else:
            con.execute("INSERT OR REPLACE INTO overlay VALUES (?, ?, ?, ?, ?)",
                        (user, node_id, None if reading is None else _dumps(reading), notes or None, now_utc()))

    def get_reading(self, user, node_id):
        con = self._connect()
        if con is None:
            return None
        try:
            row = self._row(con, user, node_id)
            return json.loads(row["reading"]) if row and row["reading"] else None
        finally:
            con.close()

    def list_reading(self, user):
        con = self._connect()
        if con is None:
            return {}
        try:
            return {r["node_id"]: json.loads(r["reading"]) for r in
                    con.execute("SELECT node_id, reading FROM overlay WHERE user = ? AND reading IS NOT NULL", (user,))}
        finally:
            con.close()

    def set_reading(self, user, node_id, reading):
        con = self._connect(write=True)
        try:
            con.execute("BEGIN IMMEDIATE")
            row = self._row(con, user, node_id)
            self._put(con, user, node_id, reading, row["notes"] if row else None)
            con.execute("COMMIT")
        finally:
            con.close()

    def update_reading(self, user, node_id, fn):
        con = self._connect(write=True)
        try:
            con.execute("BEGIN IMMEDIATE")
            row = self._row(con, user, node_id)
            new = fn(json.loads(row["reading"]) if row and row["reading"] else None)
            self._put(con, user, node_id, new, row["notes"] if row else None)
            con.execute("COMMIT")
            return new
        finally:
            con.close()

    def get_notes(self, user, node_id):
        con = self._connect()
        if con is None:
            return None
        try:
            row = self._row(con, user, node_id)
            return row["notes"] if row else None
        finally:
            con.close()

    def list_notes(self, user):
        con = self._connect()
        if con is None:
            return {}
        try:
            return {r["node_id"]: r["notes"] for r in
                    con.execute("SELECT node_id, notes FROM overlay WHERE user = ? AND notes IS NOT NULL", (user,))}
        finally:
            con.close()

    def set_notes(self, user, node_id, text):
        con = self._connect(write=True)
        try:
            con.execute("BEGIN IMMEDIATE")
            row = self._row(con, user, node_id)
            reading = json.loads(row["reading"]) if row and row["reading"] else None
            self._put(con, user, node_id, reading, text)
            con.execute("COMMIT")
        finally:
            con.close()

    def get_focus(self, user):
        con = self._connect()
        if con is None:
            return []
        try:
            row = con.execute("SELECT concepts FROM focus WHERE user = ?", (user,)).fetchone()
            return json.loads(row["concepts"]) if row else []
        finally:
            con.close()

    def set_focus(self, user, slugs):
        con = self._connect(write=True)
        try:
            if slugs:
                con.execute("INSERT OR REPLACE INTO focus VALUES (?, ?)", (user, json.dumps(list(slugs))))
            else:
                con.execute("DELETE FROM focus WHERE user = ?", (user,))
        finally:
            con.close()

    def users(self):
        con = self._connect()
        if con is None:
            return []
        try:
            found = {r[0] for r in con.execute("SELECT user FROM overlay UNION SELECT user FROM focus")}
            return sorted(found)
        finally:
            con.close()

    def delete_user(self, user):
        con = self._connect(write=True)
        try:
            con.execute("BEGIN IMMEDIATE")
            con.execute("DELETE FROM overlay WHERE user = ?", (user,))
            con.execute("DELETE FROM focus WHERE user = ?", (user,))
            con.execute("COMMIT")
        finally:
            con.close()

    def merge_papers(self, keep, drop):
        if not self.path.exists():
            return
        con = self._connect(write=True)
        try:
            con.execute("BEGIN IMMEDIATE")
            for d in con.execute("SELECT user, reading, notes FROM overlay WHERE node_id = ?", (drop,)).fetchall():
                k = self._row(con, d["user"], keep)
                reading = json.loads(d["reading"]) if d["reading"] else None
                kreading = json.loads(k["reading"]) if k and k["reading"] else None
                if reading is not None and kreading is not None:
                    reading = merge_reading(kreading, reading)
                elif kreading is not None:
                    reading = kreading
                notes = d["notes"]
                if k and k["notes"] and notes and k["notes"] != notes:
                    notes = k["notes"].rstrip("\n") + "\n\n" + notes.lstrip("\n")
                elif k and k["notes"]:
                    notes = k["notes"]
                self._put(con, d["user"], keep, reading, notes)
            con.execute("DELETE FROM overlay WHERE node_id = ?", (drop,))
            con.execute("COMMIT")
        finally:
            con.close()

    def rename_paper(self, old, new):
        if not self.path.exists():
            return
        con = self._connect(write=True)
        try:
            con.execute("BEGIN IMMEDIATE")
            con.execute("UPDATE OR REPLACE overlay SET node_id = ? WHERE node_id = ?", (new, old))
            con.execute("COMMIT")
        finally:
            con.close()

    def remove_if_empty(self) -> bool:
        """Deletes the file (and an empty overlay/ folder) once no rows remain."""
        if not self.path.exists():
            return False
        con = self._connect()
        if con is not None:
            try:
                if con.execute("SELECT 1 FROM overlay UNION SELECT 1 FROM focus LIMIT 1").fetchone():
                    return False
            finally:
                con.close()
        self.path.unlink()
        try:
            self.path.parent.rmdir()
        except OSError:
            pass
        return True


IGNORE_LINE = f"{OVERLAY_DIR}/"


def ignore_overlay(kb) -> None:
    """Adds `overlay/` to the KB's .gitignore: a shared KB's overlay holds
    people's private state and must stay out of git."""
    path = kb.root / ".gitignore"
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    if IGNORE_LINE in text.splitlines():
        return
    path.write_text(text + ("" if not text or text.endswith("\n") else "\n") + IGNORE_LINE + "\n", encoding="utf-8")


def unignore_overlay(kb) -> None:
    path = kb.root / ".gitignore"
    if not path.exists():
        return
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    kept = [l for l in lines if l.strip() != IGNORE_LINE]
    if kept == lines:
        return
    if kept:
        path.write_text("".join(kept), encoding="utf-8")
    else:
        path.unlink()


def tracked_overlay_files(kb) -> list[str]:
    """Files under overlay/ that git tracks (there should be none in a shared KB)."""
    if not kb.is_git():
        return []
    r = kb.git("ls-files", "--", OVERLAY_DIR, check=False)
    return r.stdout.split() if r.returncode == 0 else []


def overlay_path(kb) -> Path:
    return kb.root / OVERLAY_DIR / OVERLAY_FILE


def backend_for(kb) -> OverlayBackend:
    return kb.personal_backend or SqliteOverlayBackend(overlay_path(kb))


# The per-user interface ------------------------------------------------------------------

class PersonalState:
    """One person's reading state, notes, and focus in one KB.

    Reading blocks are `{status, added_at, read_at, priority}`. Node ids are
    paper ids (and, for the overlay, any record id). Notes are the verbatim
    text of a paper's `## Notes` section, leading newline included."""

    kind = "abstract"

    def reading_for(self, fm: dict) -> dict | None:
        """The block this person sees for a paper whose frontmatter is `fm`
        (as stored in the index). A personal KB returns the block in the
        record, or None when it has none."""
        raise NotImplementedError

    def get_reading(self, paper_id: str) -> dict | None: raise NotImplementedError

    def set_reading(self, paper_id: str, reading: dict) -> dict: raise NotImplementedError

    def mark(self, paper_id: str, status: str, priority: float | None = None) -> dict:
        """`{"status": "success", "paper_id", "reading"}`, or a failure with the gate's errors."""
        raise NotImplementedError

    def list_reading(self) -> dict[str, dict]: raise NotImplementedError

    def reading_counts(self, con) -> dict[str, int]:
        """Papers per reading status, from an open index connection."""
        raise NotImplementedError

    def get_notes(self, node_id: str) -> str | None: raise NotImplementedError

    def set_notes(self, node_id: str, text: str | None) -> None: raise NotImplementedError

    def list_notes(self) -> dict[str, str]: raise NotImplementedError

    def focus_concepts(self) -> list[str]: raise NotImplementedError

    def set_focus_concepts(self, slugs: list[str]) -> None: raise NotImplementedError


def _check_status(status: str) -> None:
    if status not in STATUSES:
        raise KBError(f"status must be one of {', '.join(STATUSES)}")


class FilePersonalState(PersonalState):
    """Personal-KB behaviour: state lives in the record files and the config.
    The user is ignored."""

    kind = "file"

    def __init__(self, kb):
        self.kb = kb

    def reading_for(self, fm):
        return fm.get("reading")

    def get_reading(self, paper_id):
        store = Store(self.kb)
        rel = store.paper_rel(paper_id)
        return store.doc(rel)[0].get("reading") if rel else None

    def _write(self, paper_id: str, mutate, command: str) -> dict:
        from .records import update_paper
        from .render import Labels
        from .validate import Validator
        with Lock(self.kb, command):
            store = Store(self.kb)
            if store.paper_rel(paper_id) is None:
                raise KBError(f"no paper {paper_id!r}")
            update_paper(store, paper_id, mutate, Labels.from_store(store), machine=False)
            res = store.commit(Validator(self.kb))
            if res["status"] != "success":
                return {"status": "failure", "errors": res["errors"]}
            fm, _ = store.doc(store.paper_rel(paper_id))
            return {"status": "success", "paper_id": paper_id, "reading": fm["reading"]}

    def mark(self, paper_id, status, priority=None):
        _check_status(status)
        return self._write(paper_id, lambda fm: fm.__setitem__("reading", apply_mark(fm.get("reading"), status, priority)), "mark")

    def set_reading(self, paper_id, reading):
        res = self._write(paper_id, lambda fm: fm.__setitem__("reading", dict(reading)), "set-reading")
        if res["status"] != "success":
            raise KBError("; ".join(res["errors"][:3]))
        return res["reading"]

    def list_reading(self):
        return {fm["paper_id"]: fm["reading"] for _, fm, _ in Store(self.kb).papers() if fm.get("reading")}

    def reading_counts(self, con):
        return {r[0]: r[1] for r in con.execute("SELECT status, count(*) FROM nodes WHERE kind = 'paper' GROUP BY status")}

    def get_notes(self, node_id):
        from .render import split_paper_body
        store = Store(self.kb)
        rel = store.paper_rel(node_id)
        if rel is None:
            return None
        return split_paper_body(store.doc(rel)[1]).get("Notes")

    def set_notes(self, node_id, text):
        from .records import update_paper
        from .render import Labels
        from .validate import Validator
        with Lock(self.kb, "set-notes"):
            store = Store(self.kb)
            if store.paper_rel(node_id) is None:
                raise KBError(f"no paper {node_id!r}")
            update_paper(store, node_id, lambda fm: None, Labels.from_store(store), machine=False, prose={"Notes": text or ""})
            res = store.commit(Validator(self.kb))
            if res["status"] != "success":
                raise KBError("; ".join(res["errors"][:3]))

    def list_notes(self):
        from .render import split_paper_body
        return {fm["paper_id"]: n for _, fm, body in Store(self.kb).papers() if (n := split_paper_body(body).get("Notes"))}

    def focus_concepts(self):
        return list(self.kb.config.get("focus.concepts") or [])

    def set_focus_concepts(self, slugs):
        from . import tomledit
        from .config import CONFIG_NAME
        from .util import atomic_write
        path = self.kb.root / CONFIG_NAME
        try:
            text = tomledit.set_value(path.read_text(encoding="utf-8"), "focus", "concepts", list(slugs))
        except tomledit.UnsafeEdit as e:
            raise KBError(f"{CONFIG_NAME} cannot be edited safely ({e}); the focus was not changed. Write `[focus]` as an "
                          "ordinary table by hand")
        atomic_write(path, text)
        self.kb.config.set("focus.concepts", list(slugs))


class OverlayPersonalState(PersonalState):
    """Shared-KB behaviour: one user's rows in an `OverlayBackend`. Without a
    user (an anonymous reader) every paper reads as unread and every write is
    an error that says why."""

    kind = "overlay"

    def __init__(self, kb, backend: OverlayBackend, user: str | None):
        self.kb = kb
        self.backend = backend
        self.user = user
        self._reading: dict[str, dict] | None = None

    def _need_user(self) -> str:
        if self.user is None:
            raise KBError(NO_USER)
        return self.user

    def _states(self) -> dict[str, dict]:
        if self._reading is None:
            self._reading = self.backend.list_reading(self.user) if self.user else {}
        return self._reading

    def reading_for(self, fm):
        return self._states().get(fm["paper_id"]) or {
            "status": "unread", "added_at": fm.get("added_at") or "", "read_at": None, "priority": None}

    def get_reading(self, paper_id):
        return self._states().get(paper_id)

    def _added_at(self, paper_id: str) -> str | None:
        store = Store(self.kb)
        rel = store.paper_rel(paper_id)
        if rel is None:
            raise KBError(f"no paper {paper_id!r}")
        return store.doc(rel)[0].get("added_at")

    def set_reading(self, paper_id, reading):
        user = self._need_user()
        self._added_at(paper_id)
        self.backend.set_reading(user, paper_id, dict(reading))
        self._reading = None
        return dict(reading)

    def mark(self, paper_id, status, priority=None):
        _check_status(status)
        user = self._need_user()
        added = self._added_at(paper_id)
        block = self.backend.update_reading(user, paper_id, lambda old: apply_mark(old, status, priority, added))
        self._reading = None
        return {"status": "success", "paper_id": paper_id, "reading": block}

    def list_reading(self):
        return dict(self._states())

    def reading_counts(self, con):
        counts: dict = {}
        for (j,) in con.execute("SELECT json FROM nodes WHERE kind = 'paper'"):
            status = self.reading_for(json.loads(j))["status"]
            counts[status] = counts.get(status, 0) + 1
        return counts

    def get_notes(self, node_id):
        return self.backend.get_notes(self.user, node_id) if self.user else None

    def set_notes(self, node_id, text):
        self.backend.set_notes(self._need_user(), node_id, text)

    def list_notes(self):
        return self.backend.list_notes(self.user) if self.user else {}

    def focus_concepts(self):
        return self.backend.get_focus(self.user) if self.user else []

    def set_focus_concepts(self, slugs):
        self.backend.set_focus(self._need_user(), list(slugs))


def for_kb(kb, user=None) -> PersonalState:
    """The personal state of `user` in `kb`: files for a personal KB, the
    overlay for a shared one."""
    if kb.kind == "shared":
        return OverlayPersonalState(kb, backend_for(kb), user_email(user))
    return FilePersonalState(kb)
