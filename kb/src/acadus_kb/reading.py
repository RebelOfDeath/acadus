"""`acadus-kb mark`: the write path for the user-owned `reading` block."""
from __future__ import annotations

from .kb import KBError, Lock, Store
from .records import update_paper
from .render import Labels
from .util import today
from .validate import Validator

STATUSES = ("unread", "skimmed", "reading", "read")


def mark(kb, paper_id: str, status: str, priority: float | None = None) -> dict:
    if status not in STATUSES:
        raise KBError(f"status must be one of {', '.join(STATUSES)}")
    with Lock(kb, "mark"):
        store = Store(kb)
        if store.paper_rel(paper_id) is None:
            raise KBError(f"no paper {paper_id!r}")

        def mutate(fm):
            r = fm.setdefault("reading", {"status": "unread", "added_at": today(), "read_at": None, "priority": None})
            r["status"] = status
            if status == "read" and not r.get("read_at"):
                r["read_at"] = today()
            if priority is not None:
                r["priority"] = int(priority) if float(priority).is_integer() else priority

        update_paper(store, paper_id, mutate, Labels.from_store(store), machine=False)
        res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {"status": "failure", "errors": res["errors"]}
        fm, _ = store.doc(store.paper_rel(paper_id))
        return {"status": "success", "paper_id": paper_id, "reading": fm["reading"]}
