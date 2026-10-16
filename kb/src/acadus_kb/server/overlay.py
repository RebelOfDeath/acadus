"""M3's `OverlayBackend` over the control-plane database, keyed by
(user, kb, node id).

One instance serves one hosted KB. `bound_user`, when set, is the person the
request acts for: every per-user call for anyone else raises, so a route
that passed the wrong email by mistake fails loudly instead of showing
another person's state. Maintenance that spans users (merging or renaming a
paper) stays allowed, because it moves rows without returning them.

Users are the server's accounts. Reading an unknown email returns nothing;
writing for one is an error (the server only acts for people it knows)."""
from __future__ import annotations

import json

import sqlalchemy as sa

from ..kb import KBError
from ..personal import OverlayBackend, merge_reading
from ..util import now_utc
from . import db as D

O, F, U = D.overlays, D.overlay_focus, D.users


def _insert(dialect: str, table):
    if dialect == "postgresql":
        from sqlalchemy.dialects.postgresql import insert
    else:
        from sqlalchemy.dialects.sqlite import insert
    return insert(table)


def _load(text):
    return json.loads(text) if text else None


class DbOverlayBackend(OverlayBackend):
    def __init__(self, db: D.DB, kb_id: int, bound_user: str | None = None):
        self.db = db
        self.kb_id = kb_id
        self.bound_user = bound_user.lower() if bound_user else None

    # Users -----------------------------------------------------------------------------------
    def _check(self, user: str) -> str:
        email = (user or "").strip().lower()
        if self.bound_user is not None and email != self.bound_user:
            raise KBError("this overlay serves one person; it cannot read or write another person's state")
        return email

    def _uid(self, con, user: str, write: bool) -> int | None:
        email = self._check(user)
        uid = con.execute(sa.select(U.c.id).where(U.c.email == email)).scalar()
        if uid is None and write:
            raise KBError(f"no server user {email!r}")
        return uid

    def _key(self, uid: int, node_id: str):
        return sa.and_(O.c.user_id == uid, O.c.kb_id == self.kb_id, O.c.node_id == node_id)

    def _lock_row(self, con, uid: int, node_id: str):
        """The row for (user, kb, node) under a write lock, created empty if
        missing so concurrent writers of a new row serialize on it too."""
        con.execute(_insert(self.db.dialect, O).values(user_id=uid, kb_id=self.kb_id, node_id=node_id, reading=None,
                                                       notes=None, updated_at=now_utc()).on_conflict_do_nothing())
        q = sa.select(O.c.reading, O.c.notes).where(self._key(uid, node_id))
        if self.db.dialect == "postgresql":
            q = q.with_for_update()
        return con.execute(q).first()

    def _put(self, con, uid: int, node_id: str, reading, notes) -> None:
        if reading is None and not notes:
            con.execute(O.delete().where(self._key(uid, node_id)))
        else:
            con.execute(O.update().where(self._key(uid, node_id)).values(
                reading=None if reading is None else json.dumps(reading, ensure_ascii=False), notes=notes or None,
                updated_at=now_utc()))

    # Reading ---------------------------------------------------------------------------------
    def get_reading(self, user, node_id):
        with self.db.read() as con:
            uid = self._uid(con, user, False)
            if uid is None:
                return None
            return _load(con.execute(sa.select(O.c.reading).where(self._key(uid, node_id))).scalar())

    def list_reading(self, user):
        with self.db.read() as con:
            uid = self._uid(con, user, False)
            if uid is None:
                return {}
            rows = con.execute(sa.select(O.c.node_id, O.c.reading).where(
                O.c.user_id == uid, O.c.kb_id == self.kb_id, O.c.reading.is_not(None)))
            return {r.node_id: json.loads(r.reading) for r in rows}

    def set_reading(self, user, node_id, reading):
        with self.db.tx() as con:
            uid = self._uid(con, user, True)
            row = self._lock_row(con, uid, node_id)
            self._put(con, uid, node_id, reading, row.notes)

    def update_reading(self, user, node_id, fn):
        with self.db.tx() as con:
            uid = self._uid(con, user, True)
            row = self._lock_row(con, uid, node_id)
            new = fn(_load(row.reading))
            self._put(con, uid, node_id, new, row.notes)
            return new

    # Notes -----------------------------------------------------------------------------------
    def get_notes(self, user, node_id):
        with self.db.read() as con:
            uid = self._uid(con, user, False)
            if uid is None:
                return None
            return con.execute(sa.select(O.c.notes).where(self._key(uid, node_id))).scalar()

    def list_notes(self, user):
        with self.db.read() as con:
            uid = self._uid(con, user, False)
            if uid is None:
                return {}
            rows = con.execute(sa.select(O.c.node_id, O.c.notes).where(
                O.c.user_id == uid, O.c.kb_id == self.kb_id, O.c.notes.is_not(None)))
            return {r.node_id: r.notes for r in rows}

    def set_notes(self, user, node_id, text):
        with self.db.tx() as con:
            uid = self._uid(con, user, True)
            row = self._lock_row(con, uid, node_id)
            self._put(con, uid, node_id, _load(row.reading), text)

    # Focus -----------------------------------------------------------------------------------
    def get_focus(self, user):
        with self.db.read() as con:
            uid = self._uid(con, user, False)
            if uid is None:
                return []
            text = con.execute(sa.select(F.c.concepts).where(F.c.user_id == uid, F.c.kb_id == self.kb_id)).scalar()
            return json.loads(text) if text else []

    def set_focus(self, user, slugs):
        with self.db.tx() as con:
            uid = self._uid(con, user, True)
            con.execute(F.delete().where(F.c.user_id == uid, F.c.kb_id == self.kb_id))
            if slugs:
                con.execute(F.insert().values(user_id=uid, kb_id=self.kb_id, concepts=json.dumps(list(slugs)),
                                              updated_at=now_utc()))

    # Across users ----------------------------------------------------------------------------
    def users(self):
        with self.db.read() as con:
            ids = sa.union(sa.select(O.c.user_id).where(O.c.kb_id == self.kb_id),
                           sa.select(F.c.user_id).where(F.c.kb_id == self.kb_id)).subquery()
            emails = sorted(con.execute(sa.select(U.c.email).where(U.c.id.in_(sa.select(ids.c.user_id)))).scalars())
        if self.bound_user is not None:
            return [e for e in emails if e == self.bound_user]
        return emails

    def delete_user(self, user):
        with self.db.tx() as con:
            uid = self._uid(con, user, False)
            if uid is None:
                return
            con.execute(O.delete().where(O.c.user_id == uid, O.c.kb_id == self.kb_id))
            con.execute(F.delete().where(F.c.user_id == uid, F.c.kb_id == self.kb_id))

    def merge_papers(self, keep, drop):
        with self.db.tx() as con:
            rows = con.execute(sa.select(O.c.user_id, O.c.reading, O.c.notes).where(
                O.c.kb_id == self.kb_id, O.c.node_id == drop).order_by(O.c.user_id)).all()
            for d in rows:
                k = self._lock_row(con, d.user_id, keep)
                reading, kreading = _load(d.reading), _load(k.reading)
                if reading is not None and kreading is not None:
                    reading = merge_reading(kreading, reading)
                elif kreading is not None:
                    reading = kreading
                notes = d.notes
                if k.notes and notes and k.notes != notes:
                    notes = k.notes.rstrip("\n") + "\n\n" + notes.lstrip("\n")
                elif k.notes:
                    notes = k.notes
                self._put(con, d.user_id, keep, reading, notes)
            con.execute(O.delete().where(O.c.kb_id == self.kb_id, O.c.node_id == drop))

    def rename_paper(self, old, new):
        with self.db.tx() as con:
            movers = sa.select(O.c.user_id).where(O.c.kb_id == self.kb_id, O.c.node_id == old)
            # The renamed row replaces any row already under the new id, as in the SQLite file.
            con.execute(O.delete().where(O.c.kb_id == self.kb_id, O.c.node_id == new, O.c.user_id.in_(movers)))
            con.execute(O.update().where(O.c.kb_id == self.kb_id, O.c.node_id == old).values(node_id=new, updated_at=now_utc()))

    # Server maintenance ------------------------------------------------------------------------
    def import_from(self, source: OverlayBackend, user: str) -> dict:
        """Copies one user's rows from another backend (the overlay file of a
        folder being imported), in one transaction."""
        readings, notes, focus = source.list_reading(user), source.list_notes(user), source.get_focus(user)
        with self.db.tx() as con:
            uid = self._uid(con, user, True)
            for node_id in sorted(set(readings) | set(notes)):
                self._lock_row(con, uid, node_id)
                self._put(con, uid, node_id, readings.get(node_id), notes.get(node_id))
            con.execute(F.delete().where(F.c.user_id == uid, F.c.kb_id == self.kb_id))
            if focus:
                con.execute(F.insert().values(user_id=uid, kb_id=self.kb_id, concepts=json.dumps(list(focus)),
                                              updated_at=now_utc()))
        return {"reading": len(readings), "notes": len(notes), "focus": len(focus)}
