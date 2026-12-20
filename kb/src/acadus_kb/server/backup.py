"""Backups of the control plane: `acadus-kb server backup` and `server restore`.

A backup is one `.tar.gz` holding two members:

- `manifest.json`: when it was made, the schema version, how the database was
  dumped, row counts, and every hosted KB with the git HEAD its folder had;
- one database dump, in the form the database allows:
  - `control.sqlite`, SQLite's online backup API (a consistent copy while
    the server runs);
  - `control.sql`, `pg_dump` output, when the database is Postgres and
    `pg_dump` is on PATH and succeeds;
  - `control.json`, a logical export of every table read in one snapshot
    transaction, for Postgres without `pg_dump`, and on request for either.

Only the JSON form restores through `server restore`, into an empty database
of either kind; the other two restore with `cp` and `psql`.

Browser sessions and OIDC sign-in states are left out of the JSON export: they
are short-lived, and leaving them out signs everyone out of the browser once.
The KB folders are not part of the archive (they are git repositories on the
data volume; snapshot the volume and use git export). The manifest records each
HEAD so a restore can check the folders against it.

A backup holds personal reading state, notes, Ask history, and token hashes.
It is written readable by its owner only.

Tables an installed extension adds (`x_<extension>_...`, from its `server_tables`) and the `ext_migrations`
rows that say which of its migrations ran are dumped like the core's. A restore loads the tables of the
extensions installed on the target and skips those of any that are not, with a note in the result; the
target's own `ext_migrations` rows stay (its migrations ran when the database was set up), and an export
made with a newer migration of an extension than the target knows is refused."""
from __future__ import annotations

import io
import json
import os
import shutil
import sqlite3
import subprocess
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import sqlalchemy as sa

from .. import __version__
from ..kb import KBError
from ..util import now_utc
from . import db as D, hosting

FORMAT = "acadus-kb-backup"
JSON_FORMAT = "acadus-kb-control-plane"
VERSION = 1
SKIPPED = ("sessions", "oidc_states")          # short-lived; never exported
MEMBERS = {"sqlite": "control.sqlite", "pg_dump": "control.sql", "json": "control.json"}
ROWS_PER_INSERT = 500


# Dumping ----------------------------------------------------------------------------------

def dumped_tables(db: D.DB) -> list[sa.Table]:
    """The core tables, then the tables of the installed extensions that exist in this database,
    parents before children."""
    md = D.full_metadata()
    core = set(D.metadata.tables)
    present = set(sa.inspect(db.engine).get_table_names())
    return [t for t in md.sorted_tables if t.name not in SKIPPED and (t.name in core or t.name in present)]


def _export_tables(db: D.DB) -> dict[str, list[dict]]:
    """Every exported table, read in one transaction that sees one snapshot:
    SQLite's read transaction on a WAL database, REPEATABLE READ on Postgres."""
    with db.engine.connect() as con:
        if db.dialect == "postgresql":
            con = con.execution_options(isolation_level="REPEATABLE READ", postgresql_readonly=True)
        with con.begin():
            out = {}
            for table in dumped_tables(db):
                order = [c for c in table.primary_key.columns]
                rows = con.execute(sa.select(table).order_by(*order)).mappings().all()
                out[table.name] = [dict(r) for r in rows]
            version = con.execute(sa.select(sa.func.max(D.migrations_table.c.version))).scalar() or 0
    return {"_schema_version": version, **out}


def _json_dump(db: D.DB) -> tuple[bytes, dict[str, int], int]:
    tables = _export_tables(db)
    version = tables.pop("_schema_version")
    doc = {"format": JSON_FORMAT, "version": VERSION, "schema_version": version, "created_at": now_utc(),
           "dialect": db.dialect, "tables": tables}
    counts = {name: len(rows) for name, rows in tables.items()}
    return json.dumps(doc, ensure_ascii=False, sort_keys=True, default=str).encode("utf-8"), counts, version


def _sqlite_dump(db: D.DB, dest: Path) -> None:
    raw = db.engine.raw_connection()
    try:
        src = raw.driver_connection
        out = sqlite3.connect(dest)
        try:
            src.backup(out)
        finally:
            out.close()
    finally:
        raw.close()


def _pg_dump(url: str, dest: Path) -> str | None:
    """Runs `pg_dump` into `dest`. Returns None on success, else why not.
    The password goes through PGPASSWORD so it never shows in the process list."""
    exe = shutil.which("pg_dump")
    if not exe:
        return "pg_dump is not installed"
    u = sa.engine.make_url(url if "+" in url.split("://", 1)[0] else "postgresql+psycopg://" + url.split("://", 1)[1])
    cmd = [exe, "--no-owner", "--no-privileges", "--format=plain", "--file", str(dest)]
    if u.host:
        cmd += ["--host", u.host]
    if u.port:
        cmd += ["--port", str(u.port)]
    if u.username:
        cmd += ["--username", u.username]
    cmd.append(u.database or "postgres")
    env = {**os.environ}
    if u.password:
        env["PGPASSWORD"] = u.password
    if u.query.get("sslmode"):
        env["PGSSLMODE"] = str(u.query["sslmode"])
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=3600)
    except (OSError, subprocess.TimeoutExpired) as e:
        return f"pg_dump could not run: {e}"
    if r.returncode != 0:
        msg = (r.stderr or "").strip().splitlines()
        return f"pg_dump failed: {msg[-1] if msg else 'exit ' + str(r.returncode)}"
    return None


def kb_manifest(cfg, db: D.DB) -> list[dict]:
    with db.read() as con:
        rows = [D.row_dict(r) for r in con.execute(sa.select(D.kbs).order_by(D.kbs.c.slug))]
    out = []
    for r in rows:
        folder = hosting.kb_folder(cfg, r["slug"])
        present = folder.is_dir()
        out.append({"slug": r["slug"], "kind": r["kind"], "folder": r["folder"], "present": present,
                    "head": hosting.head(folder) if present else None, "export_remote": r["export_remote"]})
    return out


def default_out(cfg) -> Path:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    return cfg.data_dir / "backups" / f"acadus-kb-backup-{stamp}.tar.gz"


def backup(cfg, db: D.DB, out: Path | None = None, fmt: str = "native") -> dict:
    """Writes the archive and returns a summary. `fmt` is `native` (the
    database's own dump, JSON when Postgres has no working `pg_dump`) or `json`."""
    if fmt not in ("native", "json"):
        raise KBError("--format is native or json")
    out = Path(out) if out else default_out(cfg)
    out.parent.mkdir(parents=True, exist_ok=True)
    note = None
    with tempfile.TemporaryDirectory(prefix="acadus-backup-") as tmp:
        tmp = Path(tmp)
        kind = "json"
        if fmt == "native" and db.dialect == "sqlite":
            kind = "sqlite"
            _sqlite_dump(db, tmp / MEMBERS["sqlite"])
        elif fmt == "native" and db.dialect == "postgresql":
            note = _pg_dump(db.url, tmp / MEMBERS["pg_dump"])
            if note is None:
                kind = "pg_dump"
            else:
                note += "; wrote the logical JSON export instead"
        counts: dict[str, int] = {}
        version = db.version()
        if kind == "json":
            data, counts, version = _json_dump(db)
            (tmp / MEMBERS["json"]).write_bytes(data)
        else:
            with db.read() as con:
                counts = {t.name: con.execute(sa.select(sa.func.count()).select_from(t)).scalar() for t in dumped_tables(db)}
        manifest = {"format": FORMAT, "version": VERSION, "created_at": now_utc(), "acadus_kb_version": __version__,
                    "schema_version": version, "dialect": db.dialect,
                    "database": {"file": MEMBERS[kind], "form": kind, "note": note},
                    "row_counts": counts, "kbs": kb_manifest(cfg, db)}
        mine = sorted(n for n in counts if n.startswith("x_") or n == "ext_migrations")
        if mine:
            manifest["extension_tables"] = mine
        part = out.with_name(out.name + ".part")
        fd = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            with os.fdopen(fd, "wb") as fh, tarfile.open(fileobj=fh, mode="w:gz") as tar:
                body = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode("utf-8")
                info = tarfile.TarInfo("manifest.json")
                info.size, info.mtime, info.mode = len(body), int(datetime.now(timezone.utc).timestamp()), 0o600
                tar.addfile(info, io.BytesIO(body))
                tar.add(tmp / MEMBERS[kind], arcname=MEMBERS[kind], filter=_plain)
            os.replace(part, out)
        finally:
            part.unlink(missing_ok=True)
    return {"file": str(out), "form": kind, "note": note, "schema_version": version, "row_counts": counts,
            "kbs": [{k: v for k, v in m.items() if k in ("slug", "head", "present")} for m in manifest["kbs"]]}


def _plain(info: tarfile.TarInfo) -> tarfile.TarInfo:
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    info.mode = 0o600
    return info


# Restoring --------------------------------------------------------------------------------

def read_archive(path: Path) -> tuple[dict | None, dict]:
    """The manifest (None for a bare JSON file) and the parsed JSON export
    from a backup archive or a `control.json` file. Members are read by name
    and never extracted."""
    path = Path(path)
    if not path.is_file():
        raise KBError(f"{path} does not exist")
    manifest = None
    if tarfile.is_tarfile(path):
        with tarfile.open(path, "r:*") as tar:
            names = set(tar.getnames())
            if "manifest.json" in names:
                manifest = json.loads(tar.extractfile("manifest.json").read())
            if MEMBERS["json"] not in names:
                form = (manifest or {}).get("database", {}).get("form", "unknown")
                how = {"sqlite": "stop the server and copy control.sqlite from the archive over <data_dir>/control.sqlite",
                       "pg_dump": "load control.sql from the archive into an empty database with psql -f"}.get(form, "")
                raise KBError(f"this archive holds the {form} form, which `server restore` does not read"
                              + (f"; {how}" if how else "") + " (or make the backup with --format json)")
            raw = tar.extractfile(MEMBERS["json"]).read()
    else:
        raw = path.read_bytes()
    try:
        doc = json.loads(raw)
    except ValueError as e:
        raise KBError(f"{path} is not a backup archive or a JSON export: {e}")
    if not isinstance(doc, dict) or doc.get("format") != JSON_FORMAT or not isinstance(doc.get("tables"), dict):
        raise KBError(f"{path} is not an acadus-kb control-plane export")
    if doc.get("version") != VERSION:
        raise KBError(f"export version {doc.get('version')!r} is not one this release reads ({VERSION})")
    return manifest, doc


def _ordered(table: sa.Table, rows: list[dict]) -> list[dict]:
    """Rows in an order that satisfies the table's own foreign key: a group
    after its parent."""
    if table.name != "groups":
        return rows
    by_id = {r["id"]: r for r in rows}
    out, seen = [], set()

    def visit(r):
        if r["id"] in seen:
            return
        seen.add(r["id"])
        p = by_id.get(r["parent_id"])
        if p is not None:
            visit(p)
        out.append(r)

    for r in rows:
        visit(r)
    return out


def _reset_sequences(con, db: D.DB) -> None:
    if db.dialect != "postgresql":
        return
    for table in dumped_tables(db):
        pk = list(table.primary_key.columns)
        if len(pk) == 1 and pk[0].name == "id" and isinstance(pk[0].type, sa.Integer):
            con.exec_driver_sql(
                f"SELECT setval(pg_get_serial_sequence('\"{table.name}\"', 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL) "
                f'FROM "{table.name}"')


def restore(cfg, db: D.DB, path: Path, actor: str) -> dict:
    """Loads a JSON export into an empty database. Nothing is changed unless
    the whole export loads: one transaction."""
    manifest, doc = read_archive(path)
    newest = max(v for v, _ in D.MIGRATIONS)
    if int(doc.get("schema_version", 0)) > newest:
        raise KBError(f"the export has schema version {doc['schema_version']} and this release knows {newest}; "
                      "restore with the release that wrote it, or a newer one")
    tables = doc["tables"]
    known = {t.name for t in D.full_metadata().sorted_tables}
    notes = []
    for name in list(tables):
        if name not in known:
            if name.startswith("x_") or name == "ext_migrations":     # an extension this server does not have
                tables.pop(name)
                notes.append(f"skipped {name}: no extension installed here defines it")
                continue
            raise KBError(f"the export has a table {name!r} this release does not know")
    for name in SKIPPED:
        tables.pop(name, None)
    notes += _check_extension_versions(tables.pop("ext_migrations", None) or [])
    try:
        counts = _load(db, tables, path, actor, doc)
    except sa.exc.SQLAlchemyError as e:
        raise KBError(f"restore failed and nothing was loaded: {str(e.orig if hasattr(e, 'orig') else e).splitlines()[0]}")
    out = {"file": str(path), "row_counts": counts, "kbs": check_kbs(cfg, manifest)}
    if notes:
        out["notes"] = notes
    return out


def _check_extension_versions(rows: list[dict]) -> list[str]:
    """Refuses an export whose extension ran a migration this install does not have, and notes the
    extensions it holds rows for that are not installed."""
    from .. import extensions
    have = extensions.installed()
    newest: dict[str, int] = {}
    for r in rows:
        newest[r["extension"]] = max(newest.get(r["extension"], 0), int(r["version"]))
    notes = []
    for name, version in sorted(newest.items()):
        ext = have.get(name)
        if ext is None:
            notes.append(f"the export has migrations of the extension {name}, which is not installed here; its tables were skipped")
        elif version > max((v for v, _ in ext.migrations), default=0):
            raise KBError(f"the export has migration {version} of the extension {name} and this install knows "
                          f"{max((v for v, _ in ext.migrations), default=0)}; restore with a newer {name}")
    return notes


def _load(db: D.DB, tables: dict, path: Path, actor: str, doc: dict) -> dict:
    present = dumped_tables(db)
    known = {t.name: t for t in present}
    with db.tx() as con:
        db._lock_migrations(con)
        used = [n for n, t in known.items() if n not in SKIPPED and n != "ext_migrations"
                and con.execute(sa.select(sa.literal(1)).select_from(t).limit(1)).first()]
        if used:
            raise KBError("the database is not empty (rows in " + ", ".join(used) + "); restore into a new database or schema, "
                          "or one that `server init` just created")
        counts = {}
        for table in present:
            rows = tables.get(table.name) or []
            if not rows:
                continue
            cols = {c.name for c in table.columns}
            for r in rows:
                extra = set(r) - cols
                if extra:
                    raise KBError(f"table {table.name}: unknown column {sorted(extra)[0]!r} in the export")
            rows = _ordered(table, rows)
            for i in range(0, len(rows), ROWS_PER_INSERT):
                con.execute(table.insert(), rows[i:i + ROWS_PER_INSERT])
            counts[table.name] = len(rows)
        _reset_sequences(con, db)
        D.audit_row(con, actor, "server.restore", str(path), rows=counts, source_version=doc.get("schema_version"))
    return counts


def check_kbs(cfg, manifest: dict | None) -> list[dict]:
    """Each KB folder the backup listed, compared with what is on disk now."""
    out = []
    for m in (manifest or {}).get("kbs", []):
        try:
            folder = hosting.kb_folder(cfg, m["slug"])
        except KBError:
            out.append({"slug": m.get("slug"), "state": "invalid slug"})
            continue
        if not folder.is_dir():
            out.append({"slug": m["slug"], "state": "missing", "expected": m.get("head")})
            continue
        now = hosting.head(folder)
        state = "same" if now == m.get("head") else "differs"
        out.append({"slug": m["slug"], "state": state, "expected": m.get("head"), "found": now})
    return out
