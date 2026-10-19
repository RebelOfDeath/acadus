"""The control-plane database: SQLAlchemy Core tables over SQLite or Postgres.

Migrations are plain versioned functions. `migrate` runs every one newer
than the version recorded in `schema_migrations`, each in its own
transaction, at startup. A released migration never changes: a later schema
change is a new function. Each migration defines the tables it creates on its
own `MetaData`, so it keeps creating the same tables after the module-level
definitions grow.

An installed extension (`acadus_kb.extensions`) may add its own tables, named
`x_<extension>_...`, and its own numbered migrations. Those are recorded in
`ext_migrations`, a table `migrate` creates the first time an installed
extension declares migrations; the core `schema_migrations` table and the
`MIGRATIONS` list never change for an extension.

Timestamps are ISO 8601 UTC strings (`util.now_utc`), as in the KB files, so
they compare as text on both databases.

Transactions: `db.tx()` for writes, `db.read()` for reads. On SQLite a write
transaction starts with BEGIN IMMEDIATE, so two writers serialize at the start
instead of failing at commit; on Postgres the overlay takes row locks."""
from __future__ import annotations

import json
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import sqlalchemy as sa
from sqlalchemy import event

from ..util import now_utc

# The current schema -----------------------------------------------------------------------


def _schema_v1(md: sa.MetaData) -> None:
    sa.Table("users", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("email", sa.String(320), nullable=False, unique=True),
             sa.Column("name", sa.String(200), nullable=False, default=""),
             sa.Column("admin", sa.Boolean, nullable=False, default=False),
             sa.Column("created_at", sa.String(32), nullable=False),
             sa.Column("last_login_at", sa.String(32)))
    sa.Table("groups", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("name", sa.String(64), nullable=False, unique=True),
             sa.Column("description", sa.String(500), nullable=False, default=""),
             sa.Column("parent_id", sa.Integer, sa.ForeignKey("groups.id", ondelete="RESTRICT")),
             sa.Column("created_at", sa.String(32), nullable=False))
    sa.Table("memberships", md,
             sa.Column("group_id", sa.Integer, sa.ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
             sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
             sa.Column("created_at", sa.String(32), nullable=False))
    sa.Table("kbs", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("slug", sa.String(64), nullable=False, unique=True),
             sa.Column("kind", sa.String(16), nullable=False),
             sa.Column("name", sa.String(200), nullable=False),
             sa.Column("folder", sa.String(200), nullable=False),
             sa.Column("export_remote", sa.String(500)),
             sa.Column("export_branch", sa.String(200)),
             sa.Column("created_by", sa.Integer, sa.ForeignKey("users.id", ondelete="SET NULL")),
             sa.Column("created_at", sa.String(32), nullable=False))
    # principal_id is a user id or a group id, or 0 for `org`.
    sa.Table("grants", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="CASCADE"), nullable=False),
             sa.Column("principal_type", sa.String(8), nullable=False),
             sa.Column("principal_id", sa.Integer, nullable=False),
             sa.Column("role", sa.String(16), nullable=False),
             sa.Column("created_at", sa.String(32), nullable=False),
             sa.UniqueConstraint("kb_id", "principal_type", "principal_id", name="uq_grants_principal"))
    sa.Table("tokens", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("token_id", sa.String(16), nullable=False, unique=True),
             sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
             sa.Column("name", sa.String(200), nullable=False, default=""),
             sa.Column("salt", sa.String(64), nullable=False),
             sa.Column("hash", sa.String(128), nullable=False),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="CASCADE")),
             sa.Column("read_only", sa.Boolean, nullable=False, default=False),
             sa.Column("expires_at", sa.String(32)),
             sa.Column("created_at", sa.String(32), nullable=False),
             sa.Column("last_used_at", sa.String(32)),
             sa.Column("revoked_at", sa.String(32)))
    sa.Table("sessions", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("sid_hash", sa.String(64), nullable=False, unique=True),
             sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
             sa.Column("csrf", sa.String(64), nullable=False),
             sa.Column("created_at", sa.String(32), nullable=False),
             sa.Column("expires_at", sa.String(32), nullable=False))
    # A state value that came back to /auth/callback once; a second use is a replay.
    sa.Table("oidc_states", md,
             sa.Column("state_hash", sa.String(64), primary_key=True),
             sa.Column("expires_at", sa.String(32), nullable=False))
    # The reading block is stored as the JSON object M3's interface returns, so
    # its keys and their order come back exactly as they were written.
    sa.Table("overlays", md,
             sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="CASCADE"), primary_key=True),
             sa.Column("node_id", sa.String(200), primary_key=True),
             sa.Column("reading", sa.Text),
             sa.Column("notes", sa.Text),
             sa.Column("updated_at", sa.String(32), nullable=False))
    sa.Table("overlay_focus", md,
             sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="CASCADE"), primary_key=True),
             sa.Column("concepts", sa.Text, nullable=False),
             sa.Column("updated_at", sa.String(32), nullable=False))
    # Actors are stored as text (an email, or cli:<login>) so history survives a deleted user.
    sa.Table("audit", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("at", sa.String(32), nullable=False),
             sa.Column("actor", sa.String(320), nullable=False),
             sa.Column("action", sa.String(64), nullable=False),
             sa.Column("target", sa.String(400), nullable=False, default=""),
             sa.Column("detail", sa.Text, nullable=False, default="{}"),
             sa.Index("ix_audit_at", "at"))
    sa.Table("jobs", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="CASCADE"), nullable=False),
             sa.Column("kind", sa.String(32), nullable=False),
             sa.Column("argv", sa.Text, nullable=False),
             sa.Column("status", sa.String(16), nullable=False),
             sa.Column("actor", sa.String(320), nullable=False),
             sa.Column("created_at", sa.String(32), nullable=False),
             sa.Column("started_at", sa.String(32)),
             sa.Column("finished_at", sa.String(32)),
             sa.Column("exit_code", sa.Integer),
             sa.Column("cost_usd", sa.Float),
             sa.Column("log_path", sa.String(300)),
             sa.Column("head_before", sa.String(64)),
             sa.Column("head_after", sa.String(64)),
             sa.Column("export_status", sa.String(16)),
             sa.Column("export_error", sa.Text),
             sa.Index("ix_jobs_kb_status", "kb_id", "status"))


def _schema_v2(md: sa.MetaData) -> None:
    # Ask history on a hosted KB, per person: an answer can quote the asker's
    # own reading state and notes (the tools run with their overlay), so it
    # is kept with their other private rows, never in the KB folder.
    sa.Table("asks", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="CASCADE"), nullable=False),
             sa.Column("asked_at", sa.String(32), nullable=False),
             sa.Column("question", sa.Text, nullable=False),
             sa.Column("about", sa.String(300)),
             sa.Column("answer", sa.Text, nullable=False),
             sa.Column("tools", sa.Text, nullable=False),
             sa.Column("result", sa.Text, nullable=False),
             sa.Index("ix_asks_user_kb", "user_id", "kb_id"))


def _schema_v3(md: sa.MetaData) -> None:
    # The paper cache. One row per card; `card` is the model's raw output, `meta` the paper's ids,
    # title, authors, year, venue, and arXiv version, `fingerprint` the MinHash signature (never
    # the text). `producer` is the email of the person who paid for the card, as text, so the
    # record outlives the account.
    sa.Table("cache_entries", md,
             sa.Column("key", sa.String(64), primary_key=True),
             sa.Column("text_hash", sa.String(80), nullable=False),
             sa.Column("card_version", sa.String(64), nullable=False),
             sa.Column("model", sa.String(100)),
             sa.Column("effort", sa.String(16)),
             sa.Column("producer", sa.String(320), nullable=False),
             sa.Column("cost_usd", sa.Float),
             sa.Column("created_at", sa.String(32), nullable=False),
             sa.Column("fingerprint", sa.Text),
             sa.Column("meta", sa.Text, nullable=False),
             sa.Column("card", sa.Text, nullable=False),
             sa.Column("card_bytes", sa.Integer, nullable=False),
             sa.Index("ix_cache_entries_version", "card_version"),
             sa.Index("ix_cache_entries_created", "created_at"))
    # What candidate searches look up: work ids (`doi`, `arxiv`, `openalex`, `s2`), the 32 LSH bands of
    # the fingerprint (`fp`), and the bands of the title's word set (`title`). The first write of a
    # key writes its rows too, in the same transaction.
    sa.Table("cache_index", md,
             sa.Column("key", sa.String(64), sa.ForeignKey("cache_entries.key", ondelete="CASCADE"), primary_key=True),
             sa.Column("kind", sa.String(12), primary_key=True),
             sa.Column("value", sa.String(300), primary_key=True),
             sa.Index("ix_cache_index_lookup", "kind", "value"))
    # Lookups per day and nothing else: no user, no address, no key.
    sa.Table("cache_daily", md,
             sa.Column("day", sa.String(10), primary_key=True),
             sa.Column("counter", sa.String(24), primary_key=True),
             sa.Column("n", sa.Integer, nullable=False))
    # Who paid for which cards and what reuse saved. `user` and `kb_slug` are text so the history
    # survives a deleted account or KB; `kb_id` is NULL for a card published from a laptop.
    sa.Table("ledger", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("at", sa.String(32), nullable=False),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="SET NULL")),
             sa.Column("kb_slug", sa.String(64)),
             sa.Column("user", sa.String(320), nullable=False),
             sa.Column("event", sa.String(12), nullable=False),
             sa.Column("cost_usd", sa.Float, nullable=False, default=0.0),
             sa.Column("saving_usd", sa.Float, nullable=False, default=0.0),
             sa.Column("model", sa.String(100)),
             sa.Column("paper_id", sa.String(200)),
             sa.Index("ix_ledger_user_at", "user", "at"),
             sa.Index("ix_ledger_kb_at", "kb_id", "at"))


def _schema_v4(md: sa.MetaData) -> None:
    # Contributions sent to a hosted KB. `payload` (the checked, stripped
    # contribution) waits here only while the row is `queued`, that is while
    # a job holds the KB; once filed as a proposal it is cleared, and the
    # proposal file in the KB is the one copy. No row holds personal state.
    sa.Table("contributions", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="CASCADE"), nullable=False),
             sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="SET NULL")),
             sa.Column("contributor", sa.String(320), nullable=False),
             sa.Column("source_kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="SET NULL")),
             sa.Column("kind", sa.String(16), nullable=False),
             sa.Column("item", sa.String(200), nullable=False),
             sa.Column("title", sa.String(1000), nullable=False, default=""),
             sa.Column("digest", sa.String(64), nullable=False),
             sa.Column("status", sa.String(16), nullable=False),
             sa.Column("proposal", sa.String(200)),
             sa.Column("payload", sa.Text),
             sa.Column("pdf", sa.String(300)),
             sa.Column("result", sa.Text),
             sa.Column("note", sa.Text),
             sa.Column("created_at", sa.String(32), nullable=False),
             sa.Column("filed_at", sa.String(32)),
             sa.Column("decided_at", sa.String(32)),
             sa.Index("ix_contributions_kb_status", "kb_id", "status"),
             sa.Index("ix_contributions_user_kb", "user_id", "kb_id"))


metadata = sa.MetaData()
_schema_v1(metadata)
_schema_v2(metadata)
_schema_v3(metadata)
_schema_v4(metadata)
# Added by migration 5 (`_m5`) to the table migration 3 made, so it is appended here and not in `_schema_v3`.
metadata.tables["ledger"].append_column(sa.Column("producer", sa.String(320)))
T = metadata.tables
users, groups, memberships, kbs, grants, tokens = (T[n] for n in ("users", "groups", "memberships", "kbs", "grants", "tokens"))
sessions, oidc_states, overlays, overlay_focus, audit, jobs = (
    T[n] for n in ("sessions", "oidc_states", "overlays", "overlay_focus", "audit", "jobs"))
asks = T["asks"]
cache_entries, cache_index, cache_daily, ledger = (T[n] for n in ("cache_entries", "cache_index", "cache_daily", "ledger"))
contributions = T["contributions"]

migrations_table = sa.Table("schema_migrations", sa.MetaData(),
                            sa.Column("version", sa.Integer, primary_key=True),
                            sa.Column("applied_at", sa.String(32), nullable=False))


# What each extension has applied, by its own version numbers. Created by `DB.migrate` when an installed
# extension declares migrations, so a server without such an extension has no such table.
ext_migrations_table = sa.Table("ext_migrations", sa.MetaData(),
                                sa.Column("extension", sa.String(40), primary_key=True),
                                sa.Column("version", sa.Integer, primary_key=True),
                                sa.Column("applied_at", sa.String(32), nullable=False))


def scratch_metadata() -> sa.MetaData:
    """A copy of the core tables to define an extension's tables on, so a foreign key to `kbs` or
    `users` resolves, without touching `metadata`."""
    md = sa.MetaData()
    for table in metadata.tables.values():
        table.to_metadata(md)
    return md


_full: dict[tuple, sa.MetaData] = {}


def full_metadata(exts=None) -> sa.MetaData:
    """The core tables, `ext_migrations`, and the tables of every installed extension (or of `exts`):
    what a backup dumps and a restore loads. Cached per set of extensions."""
    from .. import extensions
    exts = list(extensions.installed().values()) if exts is None else list(exts)
    key = tuple(sorted((e.name, id(e)) for e in exts if e.server_tables))
    md = _full.get(key)
    if md is None:
        md = scratch_metadata()
        ext_migrations_table.to_metadata(md)
        for e in exts:
            if e.server_tables:
                e.server_tables(md)
        _full[key] = md
    return md


def _shape(con) -> dict[str, list[str]]:
    """Every table of the database with its column names, to see what a migration changed."""
    insp = sa.inspect(con)
    return {n: [c["name"] for c in insp.get_columns(n)] for n in insp.get_table_names()}


def extensions_declared(ext) -> list[str]:
    from .. import extensions
    return extensions.server_table_names(ext) if ext.server_tables else []


# Migrations --------------------------------------------------------------------------------

def _m1(con) -> None:
    md = sa.MetaData()
    _schema_v1(md)
    md.create_all(con)


def _m2(con) -> None:
    md = sa.MetaData()
    sa.Table("users", md, sa.Column("id", sa.Integer, primary_key=True))
    sa.Table("kbs", md, sa.Column("id", sa.Integer, primary_key=True))
    _schema_v2(md)
    md.tables["asks"].create(con)


def _m3(con) -> None:
    md = sa.MetaData()
    sa.Table("kbs", md, sa.Column("id", sa.Integer, primary_key=True))
    _schema_v3(md)
    for name in ("cache_entries", "cache_index", "cache_daily", "ledger"):
        md.tables[name].create(con)


def _m4(con) -> None:
    md = sa.MetaData()
    sa.Table("users", md, sa.Column("id", sa.Integer, primary_key=True))
    sa.Table("kbs", md, sa.Column("id", sa.Integer, primary_key=True))
    _schema_v4(md)
    md.tables["contributions"].create(con)


def _m5(con) -> None:
    # Who paid for the card a reuse used (the contributor, for a contributed card). The column is
    # added to the existing table; a fresh database created it a moment ago in m3 without it.
    cols = {c["name"] for c in sa.inspect(con).get_columns("ledger")}
    if "producer" not in cols:
        con.exec_driver_sql("ALTER TABLE ledger ADD COLUMN producer VARCHAR(320)")


MIGRATIONS = [(1, _m1), (2, _m2), (3, _m3), (4, _m4), (5, _m5)]


# The database ------------------------------------------------------------------------------

class DB:
    def __init__(self, url: str):
        self.url = url
        kw: dict = {"future": True}
        if url.startswith("sqlite"):
            kw["connect_args"] = {"check_same_thread": False, "timeout": 30}
        elif url.startswith("postgresql://"):
            url = "postgresql+psycopg://" + url[len("postgresql://"):]
        self.extension_migrations: list[tuple[str, int]] = []   # what the last `migrate` applied for extensions
        self.engine = sa.create_engine(url, pool_pre_ping=True, **kw)
        self.dialect = self.engine.dialect.name
        if self.dialect == "sqlite":
            self._sqlite_events()

    def _sqlite_events(self) -> None:
        @event.listens_for(self.engine, "connect")
        def _connect(dbapi_con, _record):
            # Take transaction control from pysqlite so BEGIN is ours to emit.
            dbapi_con.isolation_level = None
            cur = dbapi_con.cursor()
            cur.execute("PRAGMA foreign_keys = ON")
            cur.execute("PRAGMA busy_timeout = 30000")
            try:
                cur.execute("PRAGMA journal_mode = WAL")
            except Exception:  # an in-memory database has no WAL
                pass
            cur.close()

        @event.listens_for(self.engine, "begin")
        def _begin(con):
            con.exec_driver_sql("BEGIN IMMEDIATE" if con.get_execution_options().get("acadus_write") else "BEGIN")

    @contextmanager
    def tx(self):
        """A write transaction: commits on success, rolls back on any error."""
        with self.engine.connect() as con:
            con = con.execution_options(acadus_write=True)
            with con.begin():
                yield con

    @contextmanager
    def read(self):
        with self.engine.connect() as con:
            with con.begin():
                yield con

    def _lock_migrations(self, con) -> None:
        if self.dialect == "postgresql":
            # One server applies migrations at a time, even if two start together.
            con.exec_driver_sql("SELECT pg_advisory_xact_lock(4242001)")

    def _applied(self) -> set[int]:
        with self.tx() as con:
            self._lock_migrations(con)
            migrations_table.create(con, checkfirst=True)
            return {r[0] for r in con.execute(sa.select(migrations_table.c.version))}

    def migrate(self) -> list[int]:
        """Applies every pending migration; returns the versions applied.
        Each one checks again, inside its own transaction (BEGIN IMMEDIATE on
        SQLite, an advisory lock on Postgres), that no other process applied
        it after the first look, so two servers starting together never run
        one twice."""
        applied = []
        done = self._applied()
        for version, fn in MIGRATIONS:
            if version in done:
                continue
            with self.tx() as con:
                self._lock_migrations(con)
                if con.execute(sa.select(migrations_table.c.version).where(migrations_table.c.version == version)).first():
                    continue
                fn(con)
                con.execute(migrations_table.insert().values(version=version, applied_at=now_utc()))
            applied.append(version)
        self.extension_migrations = self.migrate_extensions()
        return applied

    def migrate_extensions(self) -> list[tuple[str, int]]:
        """Applies the pending migrations of every installed extension, each extension's in version order, each
        in its own transaction under the same lock and re-check as the core's. Returns `(extension, version)`
        pairs applied.

        A migration is checked after it runs: it may add only the tables `server_tables` declares (which backup
        dumps), and may not drop or change any table outside `x_<extension>_`. A migration that raises, or breaks
        that rule, is rolled back and does not stop the server: the extension is reported and made unavailable
        for this process (`extensions.mark_unavailable`), and the others go on. A failing core migration stays fatal."""
        from .. import extensions
        applied = []
        for ext in extensions.installed().values():
            if not ext.migrations:
                continue
            extensions.clear_unavailable(ext.name)
            try:
                with self.tx() as con:
                    self._lock_migrations(con)
                    ext_migrations_table.create(con, checkfirst=True)
                for version, fn in sorted(ext.migrations, key=lambda m: m[0]):
                    if self._apply_extension_migration(ext, version, fn):
                        applied.append((ext.name, version))
            except Exception as e:
                extensions.mark_unavailable(ext.name, f"its server migration failed and was rolled back: {extensions.describe(e)}")
        return applied

    def _apply_extension_migration(self, ext, version: int, fn) -> bool:
        with self.tx() as con:
            self._lock_migrations(con)
            t = ext_migrations_table.c
            if con.execute(sa.select(t.version).where(t.extension == ext.name, t.version == version)).first():
                return False
            prefix = ext.server_table_prefix
            before = _shape(con)
            fn(con)
            after = _shape(con)
            declared = set(extensions_declared(ext))
            for name in sorted(set(after) - set(before)):
                if name not in declared:
                    raise RuntimeError(f"migration {version} created the table {name!r}, which the extension does not declare in "
                                       f"server_tables (a backup would not dump it); declare it, named {prefix}...")
            for name in sorted(before):
                if not name.startswith(prefix) and after.get(name) != before[name]:
                    raise RuntimeError(f"migration {version} changed the table {name!r}, which is not the extension's own ({prefix}...)")
            con.execute(ext_migrations_table.insert().values(extension=ext.name, version=version, applied_at=now_utc()))
        return True

    def version(self) -> int:
        with self.read() as con:
            return con.execute(sa.select(sa.func.max(migrations_table.c.version))).scalar() or 0

    def dispose(self) -> None:
        self.engine.dispose()


def open_db(cfg) -> DB:
    """The configured database with every migration applied."""
    cfg.data_dir.mkdir(parents=True, exist_ok=True)
    db = DB(cfg.db_url())
    db.migrate()
    return db


# Small helpers -----------------------------------------------------------------------------

def audit_row(con, actor: str, action: str, target: str = "", **detail) -> None:
    """Every state change writes one of these, in the same transaction as the
    change, so a change and its record land or fail together."""
    con.execute(audit.insert().values(at=now_utc(), actor=actor or "unknown", action=action, target=str(target)[:400],
                                      detail=json.dumps(detail, ensure_ascii=False, default=str, sort_keys=True)))


def iso_in(**delta) -> str:
    return (datetime.now(timezone.utc) + timedelta(**delta)).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def row_dict(row) -> dict | None:
    return dict(row._mapping) if row is not None else None
