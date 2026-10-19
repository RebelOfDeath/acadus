"""Contributions on the server: receiving them, filing them as proposals in
the hosted KB, and keeping each contributor's view of their status.

A contribution arrives at `POST /kb/<slug>/api/contributions` from a
contributor's PAT (the CLI's `acadus-kb contribute ... --to <url upstream>`)
or from a hosted KB of theirs (`POST /kb/<own>/api/contribute`). It is
checked (`contributions.sanitize`: no personal state, no field the format
does not name, size caps), and a row goes into `contributions` as `queued`
with the checked payload. Filing takes the KB's file lock and writes the
proposal through the Store and the validation gate, then commits it to the
KB's repository. While a job holds the KB the row waits: the worker files
what is queued when the job ends, and a server that restarts files what it
finds queued. Once filed, the payload leaves the row; the proposal file is
the one copy.

A decision (approve or reject on the Review page) updates the row, and its
status is also refreshed from the proposal file whenever someone lists
contributions, so a decision made another way is seen too.

Audit rows: `contribution.received`, `contribution.filed`,
`contribution.approved`, `contribution.rejected`, `contribution.refused`.
Each holds the KB, the row id, the proposal id, and the kind; never a record,
a card, a title, or notes."""
from __future__ import annotations

import json
import threading
from pathlib import Path

import sqlalchemy as sa

from .. import contributions as C
from ..kb import KBError, Lock, Store
from ..util import now_utc
from . import db as D, hosting
from .admin import OpError

LOCK_WAIT_S = 2.0
_FILING = threading.Lock()


def _pdf_dir(cfg) -> Path:
    return cfg.data_dir / "contributions"


def public(row: dict, with_contributor: bool = False) -> dict:
    out = {"id": row["id"], "kind": row["kind"], "item": row["item"], "title": row["title"], "status": row["status"],
           "proposal": row["proposal"], "sent_at": row["created_at"], "filed_at": row["filed_at"],
           "decided_at": row["decided_at"], "result": json.loads(row["result"]) if row["result"] else {},
           "note": row["note"]}
    if with_contributor:
        out["contributor"] = row["contributor"]
    return out


def _audit(con, actor: str, action: str, kb_row: dict, **detail) -> None:
    D.audit_row(con, actor, action, kb_row["slug"], **detail)


def receive(srv, kb_row: dict, user: dict, payload, pdf: bytes | None = None, source_kb_id: int | None = None) -> dict:
    """Checks and queues one contribution, then tries to file it. Raises
    OpError with the status to answer when the payload is refused."""
    import hashlib
    who = user["email"]
    kb = hosting.open_kb(srv.cfg, srv.db, kb_row)
    try:
        clean = C.sanitize(payload, kb)
        if clean["kind"] == "paper":
            entry = clean["paper"]["pdf"]
            if (entry is None) != (pdf is None):
                raise C.ContributionError("send the PDF together with its entry in the payload (paper.pdf), or neither")
            if pdf is not None and (len(pdf) != entry["bytes"] or hashlib.sha256(pdf).hexdigest() != entry["sha256"]
                                    or not pdf.startswith(b"%PDF-")):
                raise C.ContributionError("the PDF does not match the size and hash in the payload, or is not a PDF")
        elif pdf is not None:
            raise C.ContributionError("only a paper comes with a PDF")
    except C.ContributionError as e:
        kind = C.known_kind(payload)
        with srv.db.tx() as con:
            _audit(con, who, "contribution.refused", kb_row, kind=kind, status=e.status)
        raise OpError(e.status, str(e))
    patch = C.patch_of(clean, who)
    kind, item = C.item_of(patch)
    digest = C.digest(clean, who)
    title = C.title_of(clean)[:1000]
    refresh(srv, kb_row)
    T = D.contributions
    with srv.db.tx() as con:
        held = D.row_dict(con.execute(sa.select(T).where(
            T.c.kb_id == kb_row["id"], T.c.contributor == who, T.c.kind == kind, T.c.item == item,
            T.c.status.in_(("queued", "open"))).order_by(T.c.id.desc())).first())
        if held:
            return {"status": "no-op", "state": held["status"], "id": held["id"], "proposal": held["proposal"],
                    "reason": f"your contribution of {item} is already {'waiting to be filed' if held['status'] == 'queued' else 'waiting for review'}"}
        refused = D.row_dict(con.execute(sa.select(T).where(
            T.c.kb_id == kb_row["id"], T.c.digest == digest, T.c.status == "rejected")).first())
        if refused:
            return {"status": "no-op", "state": "rejected", "id": refused["id"], "proposal": refused["proposal"],
                    "reason": f"the same contribution was rejected on {(refused['decided_at'] or '')[:10]}; it is not filed again unchanged"}
        cid = con.execute(T.insert().values(
            kb_id=kb_row["id"], user_id=user["id"], contributor=who, source_kb_id=source_kb_id, kind=kind, item=item,
            title=title, digest=digest, status="queued", payload=json.dumps(clean, ensure_ascii=False),
            created_at=now_utc()).returning(T.c.id)).scalar()
        if pdf is not None:
            folder = _pdf_dir(srv.cfg)
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"{cid}.pdf").write_bytes(pdf)
            con.execute(T.update().where(T.c.id == cid).values(pdf=f"contributions/{cid}.pdf"))
        _audit(con, who, "contribution.received", kb_row, contribution=cid, kind=kind)
    file_pending(srv, kb_row, wait=LOCK_WAIT_S)
    with srv.db.read() as con:
        row = D.row_dict(con.execute(sa.select(T).where(T.c.id == cid)).first())
    out = {"status": "no-op" if row["status"] == "no-op" else "success", "state": row["status"], "id": cid,
           "proposal": row["proposal"]}
    if row["status"] in ("no-op", "failed"):
        out["reason"] = row["note"]
        if row["status"] == "failed":
            raise OpError(400, row["note"] or "the contribution could not be filed")
    elif row["status"] == "queued":
        out["reason"] = "a job is running on this KB; the contribution is filed when it ends"
    return out


def _queued(srv, kb_id: int) -> list[dict]:
    T = D.contributions
    with srv.db.read() as con:
        return [D.row_dict(r) for r in con.execute(sa.select(T).where(T.c.kb_id == kb_id, T.c.status == "queued")
                                                   .order_by(T.c.id))]


def file_pending(srv, kb_row: dict, wait: float = 0.0) -> int:
    """Files the queued contributions of one KB as proposals. Leaves them
    queued while a job runs on the KB or another writer holds its lock."""
    import time
    from ..validate import Validator
    with _FILING:
        rows = _queued(srv, kb_row["id"])
        if not rows:
            return 0
        with srv.worker.lock:
            if kb_row["id"] in srv.worker.running:
                return 0
        kb = hosting.open_kb(srv.cfg, srv.db, kb_row)
        end = time.monotonic() + wait
        while True:
            try:
                lock = Lock(kb, "contributions")
                lock.__enter__()
                break
            except KBError:
                if time.monotonic() >= end:
                    return 0
                time.sleep(0.1)
        results: dict[int, dict] = {}
        try:
            store = Store(kb)
            for row in rows:
                pdf = srv.cfg.data_dir / row["pdf"] if row["pdf"] else None
                try:
                    clean = C.sanitize(json.loads(row["payload"] or "null"), kb)
                    results[row["id"]] = C.file_contribution(kb, store, clean, row["contributor"], pdf)
                except (C.ContributionError, ValueError) as e:
                    results[row["id"]] = {"status": "failed", "reason": str(e)[:300]}
            done = store.commit(Validator(kb))
            if done["status"] != "success":
                store.discard()
                reason = "the proposal did not pass the KB's validation gate"
                results = {k: {"status": "failed", "reason": reason} for k in results}
        finally:
            lock.__exit__(None, None, None)
        hosting.commit_changes(kb, f"acadus-kb server: {len(rows)} contribution(s) filed")
        T = D.contributions
        with srv.db.tx() as con:
            for row in rows:
                res = results[row["id"]]
                status = {"success": "open", "no-op": "no-op"}.get(res["status"], "failed")
                con.execute(T.update().where(T.c.id == row["id"]).values(
                    status=status, proposal=res.get("proposal"), payload=None, pdf=None, filed_at=now_utc(),
                    note=res.get("reason")))
                if status == "open":
                    _audit(con, row["contributor"], "contribution.filed", kb_row, contribution=row["id"],
                           proposal=res["proposal"], kind=row["kind"])
        for row in rows:
            if row["pdf"]:
                (srv.cfg.data_dir / row["pdf"]).unlink(missing_ok=True)
        return len(rows)


def file_all(srv) -> int:
    """At start and after a job: every KB with queued contributions."""
    T = D.contributions
    with srv.db.read() as con:
        ids = [r[0] for r in con.execute(sa.select(T.c.kb_id).where(T.c.status == "queued").distinct())]
        kbs = [D.row_dict(con.execute(sa.select(D.kbs).where(D.kbs.c.id == i)).first()) for i in ids]
    n = 0
    for kb_row in kbs:
        if kb_row:
            try:
                n += file_pending(srv, kb_row)
            except Exception:   # one KB's trouble must not stop the others, or the worker
                continue
    return n


def after_job(srv, kb_id: int) -> None:
    with srv.db.read() as con:
        kb_row = D.row_dict(con.execute(sa.select(D.kbs).where(D.kbs.c.id == kb_id)).first())
    if kb_row:
        try:
            file_pending(srv, kb_row)
        except Exception:
            pass


def refresh(srv, kb_row: dict) -> None:
    """Brings `open` rows up to date with their proposal files."""
    from ..proposals import find
    T = D.contributions
    with srv.db.read() as con:
        rows = [D.row_dict(r) for r in con.execute(sa.select(T).where(T.c.kb_id == kb_row["id"], T.c.status == "open"))]
    if not rows:
        return
    store = Store(hosting.open_kb(srv.cfg, srv.db, kb_row))
    updates = []
    for row in rows:
        hit = find(store, row["proposal"]) if row["proposal"] else None
        if hit is None:
            updates.append((row, "obsolete", None, "the proposal is gone"))
            continue
        d = hit[1].get("decision")
        if d:
            updates.append((row, d.get("outcome") or "obsolete", C.result_of(d.get("applied") or {}), d.get("note")))
    if updates:
        with srv.db.tx() as con:
            for row, status, result, note in updates:
                con.execute(T.update().where(T.c.id == row["id"], T.c.status == "open").values(
                    status=status, decided_at=now_utc(), result=json.dumps(result) if result else None, note=note))


def on_decision(srv, kb_row: dict, proposal: str, actor: str) -> None:
    """After a proposal decision on the Review page: the row and the audit."""
    T = D.contributions
    with srv.db.read() as con:
        row = D.row_dict(con.execute(sa.select(T).where(T.c.kb_id == kb_row["id"], T.c.proposal == proposal,
                                                         T.c.status == "open")).first())
    if row is None:
        return
    refresh(srv, kb_row)
    with srv.db.tx() as con:
        new = D.row_dict(con.execute(sa.select(T).where(T.c.id == row["id"])).first())
        if new["status"] in ("approved", "rejected", "obsolete"):
            _audit(con, actor, f"contribution.{new['status']}", kb_row, contribution=row["id"], proposal=proposal,
                   kind=row["kind"])


def listing(srv, kb_row: dict, user: dict, everyone: bool = False) -> list[dict]:
    file_pending(srv, kb_row)
    refresh(srv, kb_row)
    T = D.contributions
    q = sa.select(T).where(T.c.kb_id == kb_row["id"])
    if not everyone:
        q = q.where(T.c.contributor == user["email"])
    with srv.db.read() as con:
        return [public(D.row_dict(r), with_contributor=everyone) for r in con.execute(q.order_by(T.c.id.desc()).limit(500))]


# A hosted KB contributing to its upstream on this server -------------------------------------

def from_hosted(srv, ctx, body: dict) -> dict:
    """`POST /kb/<own>/api/contribute`: {kind, id, to, team_notes?, plan?}.
    Contributor on this KB, contributor on the upstream (which must be a KB on
    this server); the person is the contributor. `kind` is paper, concept,
    challenge, or a kind an extension this KB enables adds (`idea`; `extension`
    names it when two use the same kind)."""
    from .. import contribute as K, extensions
    from ..upstreams import get_upstream
    from . import authz
    from .auth import AuthError
    kind, ref, to = body.get("kind"), body.get("id"), body.get("to")
    if not isinstance(kind, str) or not isinstance(ref, str) or not isinstance(to, str):
        raise OpError(400, "send {kind: paper|concept|challenge, id, to}")
    team_notes = body.get("team_notes", False)
    if not isinstance(team_notes, bool):
        raise OpError(400, "team_notes is true or false")
    kb = hosting.open_kb(srv.cfg, srv.db, ctx.kb, user=ctx.ident.email, kb_scope=ctx.ident.kb_scope)
    found = None
    if kind not in K.WHAT:
        found = extensions.contribution_kind(kb, kind, body.get("extension")) if isinstance(body.get("extension", ""), str) else None
        if found is None:
            raise OpError(400, "send {kind: paper|concept|challenge, id, to}")
    up = get_upstream(kb, to)
    row = hosting.upstream_row(srv.cfg, srv.db, up)
    if row is None or (ctx.ident.kb_scope is not None and ctx.ident.kb_scope != row["id"]):
        raise OpError(404, f"upstream {to!r} is not available to you on this server")
    with srv.db.read() as con:
        role = authz.role_for(con, ctx.ident.user, row["id"], ctx.ident.admin)
    if role is None:
        raise OpError(404, f"upstream {to!r} is not available to you on this server")
    if not authz.at_least(role, "contributor"):
        raise AuthError(403, f"contributing to {to} needs the contributor role there")
    info: dict = {}
    if found is not None:
        if team_notes:
            raise OpError(400, "team_notes go with a paper")
        if found[1].may is not None and not body.get("plan"):
            try:
                ok, why = found[1].may(kb, ctx.ident.email, getattr(ctx, "role", None), ref)
            except KBError as e:
                raise OpError(400, str(e))
            if not ok:
                raise AuthError(403, why)
        try:
            ext_body, info = found[1].build(kb, ref, up, bool(body.get("plan")))
        except KBError as e:
            raise OpError(400, str(e))
        payload = {"format": 1, "kind": kind, "extension": found[0].name, "body": ext_body}
    elif kind == "paper":
        payload, _ = K.paper_payload(kb, ref, team_notes=team_notes, user=ctx.ident.email)
    else:
        if team_notes:
            raise OpError(400, "team_notes go with a paper")
        payload = K.entry_payload(kb, kind, ref, up.name)
    if body.get("plan"):
        try:
            clean = C.sanitize(payload, kb) if found is not None else C.sanitize(payload)
        except C.ContributionError as e:
            raise OpError(e.status, str(e))
        return {"status": "success", "plan": {"to": to, "contributor": ctx.ident.email, "payload": clean,
                                              "team_notes": (clean.get("paper") or {}).get("team_notes"), **(info or {})}}
    return receive(srv, row, ctx.ident.user, payload, None, source_kb_id=ctx.kb["id"])


def _extension_followup(kb, upstream: str, row: dict, result: dict) -> list[dict]:
    """The follow-up of an approved contribution of an extension's kind (ideation links the contributor's idea to the
    one the upstream created). Idempotent, so it runs on every pull until the upstream's KB holds the result."""
    from .. import extensions
    found = extensions.contribution_kind(kb, row["kind"])
    if found is None or found[1].followup is None:
        return []
    try:
        res = found[1].followup(kb, upstream, {"item": row["item"], "kind": row["kind"]}, result)
    except KBError as e:
        res = {"status": "waiting", "reason": str(e)}
    return [{"upstream": upstream, "subject_type": row["kind"], "subject_id": row["item"], **res}]


def hosted_mappings(srv, kb_row: dict, kb, user: str) -> list[dict]:
    """On a hosted KB's pull: an exactMatch for each concept or challenge it
    contributed that its upstream on this server accepted."""
    from .. import contribute as K
    from ..upstreams import has_upstreams, upstream_list
    if not has_upstreams(kb):
        return []
    names = {}
    for up in upstream_list(kb):
        row = hosting.upstream_row(srv.cfg, srv.db, up)
        if row is not None:
            names[row["id"]] = up.name
            refresh(srv, row)
    if not names:
        return []
    T = D.contributions
    with srv.db.read() as con:
        rows = [D.row_dict(r) for r in con.execute(sa.select(T).where(
            T.c.source_kb_id == kb_row["id"], T.c.contributor == user,
            T.c.status == "approved", T.c.kb_id.in_(list(names))))]
    out = []
    for r in rows:
        result = json.loads(r["result"]) if r["result"] else {}
        if r["kind"] in ("concept", "challenge"):
            slug = result.get("slug")
            if slug:
                res = K.record_mapping(kb, names[r["kb_id"]], r["kind"], r["item"], slug, r["proposal"], user)
                out.append({"upstream": names[r["kb_id"]], **res})
        elif r["kind"] not in K.WHAT:
            out += _extension_followup(kb, names[r["kb_id"]], r, result)
    if any(o["status"] == "mapped" and not o.get("note") or o["status"] == "linked" and o.get("changed") for o in out):
        hosting.commit_changes(kb, f"acadus-kb server: mappings for accepted contributions ({user})")
    return out
