"""The paper cache and the ledger in the control-plane database.

`CacheStore` is the one implementation of the cache's four calls over the
tables of migration 3. The HTTP routes (`/api/cache/...`) and the hosted
KBs' in-process backend (`DbCacheBackend`, used by server-run jobs and by
approvals made in the web UI) both call it, so a record published by a job
is found by a laptop and the other way round.

What a lookup leaves behind: one increment of a per-day counter. No user id,
address, token, key, or text hash is stored, logged, or put in the audit log
for a lookup; `tests/test_server_cache.py` dumps the database and the logs
after a run of lookups to check it.

Candidate search must stay cheap with tens of thousands of records. A
record's work ids, the 32 LSH bands of its fingerprint, and the bands of its
title are rows of `cache_index` under one index on (kind, value). A query
reads the rows of its own ids and bands (a handful of index lookups, each
capped), fetches at most a few hundred candidate entries by primary key, and
only then compares signatures. `candidates_traced` returns how many
statements and rows that took, so a test can hold it to a bound.

First write wins: a key is inserted with `ON CONFLICT DO NOTHING`, on SQLite
and on Postgres, and its index rows are written in the same transaction only
when the insert took effect. The server cannot see the text, so it cannot
check that a fingerprint belongs to the text hash it is sent with, or that a
card was made from that text; it checks shape, sizes, and that the key is the
digest of the text hash and card version, and it records who published."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql, sqlite

from .. import fingerprint as fp
from .. import papercache as pc
from ..kb import KBError
from ..util import now_utc
from . import db as D

RECORD_MAX_BYTES = 256 * 1024
ID_CAP = 200          # keys read for one work id lookup
BAND_CAP = 100        # keys read for fingerprint bands, and again for title bands
ENTRY_CAP = 450       # candidate entries fetched by key at most
TEXT_HASH_RE = re.compile(r"sha256:[0-9a-f]{64}")
VERSION_RE = re.compile(r"[A-Za-z0-9._-]{1,64}")
ARXIV_VERSION_RE = re.compile(r"v\d{1,3}")
ID_KINDS = pc.WORK_KEYS
COUNTERS = ("exact_lookups", "exact_hits", "candidate_lookups", "published", "publish_duplicates")
EVENTS = ("paid", "reused", "retained")


class RecordError(KBError):
    """A published record that is malformed or too large (HTTP 400)."""


# Validation ------------------------------------------------------------------------------

def _text(value, what: str, limit: int, none_ok: bool = True) -> str | None:
    if value is None and none_ok:
        return None
    if not isinstance(value, str) or len(value) > limit:
        raise RecordError(f"{what} must be text of at most {limit} characters")
    return value


def clean_meta(meta) -> dict:
    if not isinstance(meta, dict):
        raise RecordError("meta must be an object")
    ids = meta.get("source_ids")
    if ids is not None and not isinstance(ids, dict):
        raise RecordError("meta.source_ids must be an object")
    authors = meta.get("authors") or []
    if not isinstance(authors, list) or len(authors) > 200 or not all(isinstance(a, str) and len(a) <= 200 for a in authors):
        raise RecordError("meta.authors must be a list of at most 200 names")
    year = meta.get("year")
    if year is not None and (isinstance(year, bool) or not isinstance(year, int) or not 1000 <= year <= 2200):
        raise RecordError("meta.year must be a year")
    version = meta.get("arxiv_version")
    if version is not None and not (isinstance(version, str) and ARXIV_VERSION_RE.fullmatch(version)):
        raise RecordError("meta.arxiv_version must look like v2")
    clean_ids = pc.work_ids({k: str(v)[:300] for k, v in (ids or {}).items() if isinstance(v, (str, int))})
    return {"source_ids": clean_ids, "title": _text(meta.get("title"), "meta.title", 1000),
            "authors": authors, "year": year, "venue": _text(meta.get("venue"), "meta.venue", 500),
            "abstract": _text(meta.get("abstract"), "meta.abstract", 20_000), "arxiv_version": version,
            "text_source": _text(meta.get("text_source"), "meta.text_source", 40)}


def clean_card(card) -> dict:
    if not isinstance(card, dict):
        raise RecordError("card must be an object")
    for field_name in pc.QUOTE_FIELDS:
        items = card.get(field_name)
        if items is not None and not (isinstance(items, list) and all(isinstance(i, dict) for i in items)):
            raise RecordError(f"card.{field_name} must be a list of objects")
    return card


def check_record(rec, max_bytes: int = RECORD_MAX_BYTES) -> dict:
    """The record to store, or RecordError. Unknown top-level fields are dropped;
    `producer` and `created_at` are the server's to set and are replaced by it."""
    if not isinstance(rec, dict):
        raise RecordError("the record must be an object")
    if rec.get("format") != pc.FORMAT:
        raise RecordError(f"format must be {pc.FORMAT}")
    th, cv = rec.get("text_hash"), rec.get("card_version")
    if not (isinstance(th, str) and TEXT_HASH_RE.fullmatch(th)):
        raise RecordError("text_hash must look like sha256:<64 hex digits>")
    if not (isinstance(cv, str) and VERSION_RE.fullmatch(cv)):
        raise RecordError("card_version must be at most 64 letters, digits, dots, dashes, or underscores")
    if rec.get("key") != pc.key_digest(th, cv):
        raise RecordError("key is not the digest of text_hash and card_version")
    cost = rec.get("cost_usd")
    if cost is not None and (isinstance(cost, bool) or not isinstance(cost, (int, float)) or not 0 <= cost <= 1000):
        raise RecordError("cost_usd must be a number from 0 to 1000")
    fingerprint = rec.get("fingerprint")
    if fingerprint is not None and fp.decode(fingerprint) is None:
        raise RecordError(f"fingerprint must be {fp.KIND} with {fp.PERMUTATIONS} 32-bit values, base64 encoded")
    out = {"format": pc.FORMAT, "key": rec["key"], "text_hash": th, "card_version": cv,
           "model": _text(rec.get("model"), "model", 100), "effort": _text(rec.get("effort"), "effort", 16),
           "cost_usd": round(float(cost), 6) if cost is not None else None,
           "meta": clean_meta(rec.get("meta")),
           "fingerprint": {"kind": fingerprint["kind"], "signature": fingerprint["signature"]} if fingerprint else None,
           "card": clean_card(rec.get("card"))}
    size = len(json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    if size > max_bytes:
        raise RecordError(f"the record is {size // 1024} kB, above the limit of {max_bytes // 1024} kB (cache.max_record_kb)")
    return out


# The store ------------------------------------------------------------------------------

@dataclass
class Trace:
    """What one search cost: statements run and rows read."""
    statements: int = 0
    rows: int = 0
    steps: list = field(default_factory=list)


def _insert(dialect: str, table):
    return (sqlite if dialect == "sqlite" else postgresql).insert(table)


def _index_rows(key: str, meta: dict, fingerprint: dict | None) -> list[dict]:
    rows = [{"key": key, "kind": k, "value": str(v)[:300]} for k, v in (meta.get("source_ids") or {}).items() if k in ID_KINDS]
    rows += [{"key": key, "kind": "fp", "value": b} for b in fp.bands(fingerprint)]
    rows += [{"key": key, "kind": "title", "value": b} for b in fp.title_bands(meta.get("title"))]
    return rows


def _entry(row, with_abstract: bool = False) -> dict:
    meta = json.loads(row.meta)
    if not with_abstract:
        meta.pop("abstract", None)
    return {"format": pc.FORMAT, "key": row.key, "text_hash": row.text_hash, "card_version": row.card_version,
            "model": row.model, "effort": row.effort, "producer": row.producer, "cost_usd": row.cost_usd,
            "created_at": row.created_at, "meta": meta, "fingerprint": json.loads(row.fingerprint) if row.fingerprint else None}


class CacheStore:
    def __init__(self, db: D.DB, max_record_bytes: int = RECORD_MAX_BYTES):
        self.db = db
        self.max_record_bytes = max_record_bytes

    # Counters ------------------------------------------------------------------------

    def bump(self, counter: str, n: int = 1) -> None:
        """Adds to today's count. A failure to count never fails the lookup."""
        assert counter in COUNTERS, counter
        day = now_utc()[:10]
        try:
            with self.db.tx() as con:
                stmt = _insert(self.db.dialect, D.cache_daily).values(day=day, counter=counter, n=n)
                con.execute(stmt.on_conflict_do_update(index_elements=["day", "counter"],
                                                       set_={"n": D.cache_daily.c.n + n}))
        except sa.exc.SQLAlchemyError:
            pass

    # Lookups -------------------------------------------------------------------------

    def get(self, card_version: str, text_hash: str) -> dict | None:
        """The full record for (card_version, text_hash), or None."""
        key = pc.key_digest(text_hash, card_version)
        with self.db.read() as con:
            row = con.execute(sa.select(D.cache_entries).where(D.cache_entries.c.key == key)).first()
        self.bump("exact_lookups")
        if row is None or row.text_hash != text_hash or row.card_version != card_version:
            return None
        self.bump("exact_hits")
        return {**_entry(row, with_abstract=True), "card": json.loads(row.card)}

    def candidates_traced(self, card_version: str, work_ids: dict, fingerprint: dict | None, title: str | None = None,
                          authors: list[str] | None = None, year=None, jaccard_min: float = 0.8,
                          limit: int = pc.CANDIDATE_LIMIT) -> tuple[list[dict], Trace]:
        trace = Trace()
        E, I = D.cache_entries, D.cache_index
        keys: dict[str, None] = {}

        def read(con, what: str, stmt) -> list:
            rows = con.execute(stmt).all()
            trace.statements += 1
            trace.rows += len(rows)
            trace.steps.append((what, len(rows)))
            return rows

        base = sa.select(I.c.key).join(E, E.c.key == I.c.key).where(E.c.card_version == card_version)
        with self.db.read() as con:
            ids = [(k, str(v)[:300]) for k, v in (work_ids or {}).items() if k in ID_KINDS and v]
            if ids:
                cond = sa.or_(*[sa.and_(I.c.kind == k, I.c.value == v) for k, v in ids])
                for r in read(con, "ids", base.where(cond).limit(ID_CAP)):
                    keys[r.key] = None
            for kind, values in (("fp", fp.bands(fingerprint)), ("title", fp.title_bands(title))):
                if not values:
                    continue
                stmt = (sa.select(I.c.key, sa.func.count().label("hits")).join(E, E.c.key == I.c.key)
                        .where(E.c.card_version == card_version, I.c.kind == kind, I.c.value.in_(values))
                        .group_by(I.c.key).order_by(sa.desc("hits"), I.c.key).limit(BAND_CAP))
                for r in read(con, kind, stmt):
                    keys[r.key] = None
            wanted = list(keys)[:ENTRY_CAP]
            rows = read(con, "entries", sa.select(E.c.key, E.c.text_hash, E.c.card_version, E.c.model, E.c.effort,
                                                  E.c.producer, E.c.cost_usd, E.c.created_at, E.c.fingerprint, E.c.meta)
                        .where(E.c.key.in_(wanted))) if wanted else []
        self.bump("candidate_lookups")
        entries = [_entry(r) for r in rows]
        return pc.select_candidates(entries, work_ids, fingerprint, title, authors, year, jaccard_min, limit), trace

    def candidates(self, *args, **kw) -> list[dict]:
        return self.candidates_traced(*args, **kw)[0]

    # Publishing ----------------------------------------------------------------------

    def publish(self, record: dict, producer: str) -> bool:
        """Stores a record, with `producer` as who made it. True when this call
        wrote it, False when the key already had one (the first write is kept)."""
        rec = check_record(record, self.max_record_bytes)
        card_text = json.dumps(rec["card"], ensure_ascii=False, separators=(",", ":"))
        with self.db.tx() as con:
            stmt = _insert(self.db.dialect, D.cache_entries).values(
                key=rec["key"], text_hash=rec["text_hash"], card_version=rec["card_version"], model=rec["model"],
                effort=rec["effort"], producer=producer[:320], cost_usd=rec["cost_usd"], created_at=now_utc(),
                fingerprint=json.dumps(rec["fingerprint"], separators=(",", ":")) if rec["fingerprint"] else None,
                meta=json.dumps(rec["meta"], ensure_ascii=False, separators=(",", ":")), card=card_text,
                card_bytes=len(card_text.encode("utf-8")))
            # RETURNING says whether the row went in; psycopg reports no rowcount for this statement.
            wrote = con.execute(stmt.on_conflict_do_nothing(index_elements=["key"]).returning(D.cache_entries.c.key)).first() is not None
            if wrote:
                rows = _index_rows(rec["key"], rec["meta"], rec["fingerprint"])
                if rows:
                    con.execute(D.cache_index.insert(), rows)
        self.bump("published" if wrote else "publish_duplicates")
        return wrote

    # Reports -------------------------------------------------------------------------

    def stats(self) -> dict:
        E = D.cache_entries
        with self.db.read() as con:
            n, size, newest = con.execute(sa.select(sa.func.count(), sa.func.coalesce(sa.func.sum(E.c.card_bytes), 0),
                                                    sa.func.max(E.c.created_at))).one()
            days = con.execute(sa.select(D.cache_daily).where(D.cache_daily.c.day >= D.iso_in(days=-7)[:10])).all()
        lookups: dict[str, dict] = {}
        for r in days:
            lookups.setdefault(r.day, {})[r.counter] = r.n
        return {"records": int(n), "bytes": int(size), "newest": newest, "lookups_by_day": dict(sorted(lookups.items()))}

    def prune(self, older_than_days: float) -> int:
        """Deletes records published more than this many days ago, with their
        index rows. Returns how many."""
        cutoff = D.iso_in(seconds=-int(older_than_days * 86400))
        with self.db.tx() as con:
            old = con.execute(sa.select(D.cache_entries.c.key).where(D.cache_entries.c.created_at < cutoff)).scalars().all()
            for i in range(0, len(old), 500):
                chunk = old[i:i + 500]
                con.execute(D.cache_index.delete().where(D.cache_index.c.key.in_(chunk)))
                con.execute(D.cache_entries.delete().where(D.cache_entries.c.key.in_(chunk)))
        return len(old)

    # Ledger --------------------------------------------------------------------------

    def record_event(self, user: str, event: str, kb: dict | None = None, cost_usd: float = 0.0, saving_usd: float = 0.0,
                     model: str | None = None, paper_id: str | None = None, producer: str | None = None) -> None:
        """One ledger row. `producer` is who paid for the card a reuse used (a contributed card's
        contributor, a cached card's producer); None for a card this person paid for."""
        assert event in EVENTS, event
        with self.db.tx() as con:
            con.execute(D.ledger.insert().values(
                at=now_utc(), kb_id=kb["id"] if kb else None, kb_slug=kb["slug"] if kb else None, user=user[:320],
                event=event, cost_usd=float(cost_usd or 0.0), saving_usd=float(saving_usd or 0.0),
                model=(model or None) and model[:100], paper_id=(paper_id or None) and paper_id[:200],
                producer=(producer or None) and producer[:320]))


class DbCacheBackend(pc.CacheBackend):
    """A hosted KB's view of the server's cache, in process. `actor` is the
    person on whose behalf the job or request runs: cards the job pays for are
    published with them as producer, and the ledger credits them. Without an
    actor the backend reads and publishes nothing."""

    name = "hosted"

    def __init__(self, store: CacheStore, actor: str | None, kb: dict | None):
        super().__init__()
        self.store = store
        self.actor = actor
        self.kb = kb

    def lookup_exact(self, text_hash, card_version):
        return self.store.get(card_version, text_hash)

    def candidates(self, card_version, work_ids, fingerprint, title=None, authors=None, year=None, jaccard_min=0.8,
                   limit=pc.CANDIDATE_LIMIT):
        return self.store.candidates(card_version, work_ids, fingerprint, title, authors, year, jaccard_min, limit)

    def publish(self, record):
        if not self.actor:
            raise pc.CacheError("no signed-in person to publish as")
        try:
            return self.store.publish(record, self.actor)
        except RecordError as e:
            raise pc.CacheError(f"the cache refused the record: {e}") from e

    def stats(self):
        return {"backend": self.name, **self.store.stats()}

    def report(self, kind, entry):
        if not self.actor:
            return
        self.store.record_event(self.actor, kind, self.kb, cost_usd=entry.get("cost_usd") or 0.0,
                                saving_usd=entry.get("saving_usd") or 0.0, model=entry.get("model"),
                                paper_id=entry.get("paper_id"), producer=entry.get("producer"))


# The ledger report -----------------------------------------------------------------------

LEDGER_GROUPS = ("user", "kb", "day", "producer")
SUMS = ("cards_paid", "card_usd", "cards_reused", "cards_retained", "saved_usd")


def _sums():
    L = D.ledger
    paid = L.c.event == "paid"
    return [sa.func.sum(sa.case((paid, 1), else_=0)).label("cards_paid"),
            sa.func.sum(sa.case((paid, L.c.cost_usd), else_=0.0)).label("card_usd"),
            sa.func.sum(sa.case((L.c.event == "reused", 1), else_=0)).label("cards_reused"),
            sa.func.sum(sa.case((L.c.event == "retained", 1), else_=0)).label("cards_retained"),
            sa.func.sum(sa.case((L.c.event != "paid", L.c.saving_usd), else_=0.0)).label("saved_usd")]


def _numbers(row) -> dict:
    m = row._mapping
    return {"cards_paid": int(m["cards_paid"] or 0), "card_usd": round(float(m["card_usd"] or 0.0), 4),
            "cards_reused": int(m["cards_reused"] or 0), "cards_retained": int(m["cards_retained"] or 0),
            "saved_usd": round(float(m["saved_usd"] or 0.0), 4)}


def ledger_report(db: D.DB, email: str, admin: bool, maintained: list[int], by: str = "user", kb_slug: str | None = None,
                  days: int | None = None) -> dict:
    """Who paid for cards and what reuse saved, grouped by user, KB, or day.

    A person sees their own rows. A KB's maintainers also see every row of that
    KB (`maintained` lists the KB ids), and admins see everything. `scope` says
    which of the three applied; `mine` is the person's own totals either way."""
    if by not in LEDGER_GROUPS:
        raise KBError(f"by must be one of {', '.join(LEDGER_GROUPS)}")
    L = D.ledger
    key = {"user": L.c.user, "kb": sa.func.coalesce(L.c.kb_slug, "(a laptop)"), "day": sa.func.substr(L.c.at, 1, 10),
           "producer": sa.func.coalesce(L.c.producer, L.c.user)}[by]
    since = [L.c.at >= D.iso_in(days=-int(days))] if days else []
    where = list(since)
    if not admin:
        where.append(sa.or_(L.c.user == email, L.c.kb_id.in_(maintained)) if maintained else L.c.user == email)
    if kb_slug:
        where.append(L.c.kb_slug == kb_slug)
    with db.read() as con:
        grouped = con.execute(sa.select(key.label("grp"), *_sums()).where(*where).group_by(key).order_by(key)).all()
        mine = con.execute(sa.select(*_sums()).where(L.c.user == email, *since)).one()
    rows = [{"key": r.grp, **_numbers(r)} for r in grouped]
    total = {k: (round(sum(r[k] for r in rows), 4) if k.endswith("usd") else sum(r[k] for r in rows)) for k in SUMS}
    return {"status": "success", "by": by, "scope": "all" if admin else "maintained" if maintained else "own",
            "rows": rows, "total": total, "mine": _numbers(mine), "kb": kb_slug, "days": days}
