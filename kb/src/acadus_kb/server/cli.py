"""`acadus-kb server ...`: the admin CLI. It works on the database and the
data dir directly (no running server needed) and writes the same audit rows
as the HTTP API, with the actor `cli:<login>`.

This module only builds the parser at import time; the commands import
SQLAlchemy when they run, so the core install can show `--help`."""
from __future__ import annotations

import argparse
import getpass
import os
from pathlib import Path

from ..kb import KBError

CONFIG_ENV = "ACADUS_SERVER_CONFIG"


def _config_path(args) -> Path:
    return Path(getattr(args, "config", None) or os.environ.get(CONFIG_ENV) or "server.toml")


def _need_extra() -> None:
    try:
        import sqlalchemy  # noqa: F401
        import psycopg  # noqa: F401
    except ImportError:
        raise KBError("the org server needs the server extra: pip install 'acadus-kb[server]'")


def _open(args):
    _need_extra()
    from . import config, db
    from .admin import Admin
    cfg = config.load(_config_path(args))
    return cfg, Admin(cfg, db.open_db(cfg))


def _actor() -> str:
    try:
        return f"cli:{getpass.getuser()}"
    except Exception:
        return "cli"


def cmd_server(args) -> dict:
    from ..cli import _table, say
    action = args.server_command
    if action == "init":
        _need_extra()
        from . import config, db
        path = _config_path(args)
        wrote = config.write_template(path, data_dir=args.data_dir, mode=args.auth)
        cfg = config.load(path)
        d = db.open_db(cfg)
        version = d.version()
        say(f"{'Wrote' if wrote else 'Kept'} {path}; database at schema version {version}; data in {cfg.data_dir}.")
        return {"status": "success", "config": str(path.resolve()), "written": wrote, "data_dir": str(cfg.data_dir),
                "schema_version": version}
    cfg, A = _open(args)
    actor = _actor()
    if action in ("backup", "restore"):
        return _backup_restore(args, cfg, A, actor)
    sub = getattr(args, "action", None)
    if action == "user":
        if sub == "list":
            rows = A.list_users()
            _table([[u["email"], "yes" if u["admin"] else "", ",".join(u["groups"]), u["last_login_at"] or ""] for u in rows],
                   ["email", "admin", "groups", "last login"])
            return {"status": "success", "users": rows}
        if sub == "add":
            u = A.add_user(actor, args.email, args.name or "", args.admin)
            say(f"Added {u['email']}.")
            return {"status": "success", "user": {"id": u["id"], "email": u["email"], "admin": bool(u["admin"])}}
        if sub == "admin":
            u = A.set_admin(None, actor, args.email, args.value == "on")
            return {"status": "success", "user": u["email"], "admin_flag": bool(u["admin"])}
        if sub == "remove":
            return {"status": "success", **A.delete_user(None, actor, args.email)}
    if action == "group":
        if sub == "list":
            rows = A.list_groups()
            _table([[g["name"], g["parent"] or "", len(g["members"])] for g in rows], ["group", "parent", "members"])
            return {"status": "success", "groups": rows}
        if sub == "add":
            g = A.add_group(actor, args.name, args.parent, args.description or "")
            return {"status": "success", "group": g["name"], "parent": args.parent}
        if sub == "parent":
            A.set_parent(actor, args.name, args.parent)
            return {"status": "success", "group": args.name, "parent": args.parent}
        if sub == "remove":
            return {"status": "success", **A.delete_group(actor, args.name)}
        if sub == "add-member":
            return {"status": "success", **A.add_member(actor, args.name, args.email)}
        if sub == "remove-member":
            return {"status": "success", **A.remove_member(actor, args.name, args.email)}
    if action == "kb":
        if sub == "list":
            rows = A.list_kbs()
            _table([[k["slug"], k["kind"], k["name"], k["export_remote"] or ""] for k in rows], ["slug", "kind", "name", "export"])
            return {"status": "success", "kbs": rows}
        if sub == "create":
            res = A.create_kb(actor, None, args.slug, args.name or "", args.kind, args.owner, args.from_folder,
                              keep_history=args.keep_history)
            say(f"Created {res['slug']} ({res['kind']}) in {cfg.data_dir / res['folder']}.")
            return {"status": "success", "kb": res}
        if sub == "delete":
            return {"status": "success", **A.delete_kb(actor, args.slug)}
        if sub == "purge":
            res = A.purge_deleted(actor, args.older_than)
            say(f"Removed {len(res['removed'])} deleted KB folder{'s' if len(res['removed']) != 1 else ''}.")
            return {"status": "success", **res}
        if sub == "export":
            res = A.update_kb(actor, args.slug, export_remote=None if args.clear else args.remote,
                              export_branch=None if args.clear else args.branch)
            return {"status": "success", "kb": res}
    if action == "grant":
        if sub == "list":
            rows = A.list_grants(args.slug)
            _table([[g["kb"], g["principal_type"], g["principal"], g["role"]] for g in rows], ["kb", "type", "principal", "role"])
            return {"status": "success", "grants": rows}
        ptype, principal = _principal(args)
        if sub == "add":
            return {"status": "success", "grant": A.add_grant(actor, args.slug, ptype, principal, args.role)}
        if sub == "remove":
            return {"status": "success", **A.remove_grant(actor, args.slug, A.find_grant(args.slug, ptype, principal))}
    if action == "cache":
        from .cachestore import CacheStore
        store = CacheStore(A.db, cfg.cache_max_record_kb * 1024)
        if sub == "stats":
            res = store.stats()
            say(f"{res['records']} records, {res['bytes'] // 1024} kB of cards, newest {res['newest'] or 'none'}.")
            for day, counts in res["lookups_by_day"].items():
                say(f"  {day}: " + ", ".join(f"{k} {v}" for k, v in sorted(counts.items())))
            return {"status": "success", **res}
        if sub == "prune":
            days = args.older_than if args.older_than is not None else cfg.cache_retention_days
            if not days:
                raise KBError("give --older-than DAYS, or set cache.retention_days in server.toml")
            n = store.prune(days)
            say(f"Removed {n} cache record{'s' if n != 1 else ''} published more than {days:g} days ago.")
            return {"status": "success", "removed": n, "older_than_days": days}
    if action == "token":
        if sub == "create":
            res = A.create_token(actor, args.email, args.name or "", args.kb, args.read_only, args.expires_days)
            say(f"Token for {res['user']} (shown once; store it now):\n{res['token']}")
            return {"status": "success", **res}
        if sub == "list":
            rows = A.list_tokens(args.email)
            _table([[t["id"], t["user"], t["prefix"], t["kb"] or "", "ro" if t["read_only"] else "rw", t["expires_at"],
                     "revoked" if t["revoked_at"] else ""] for t in rows], ["id", "user", "prefix", "kb", "mode", "expires", ""])
            return {"status": "success", "tokens": rows}
        if sub == "revoke":
            return {"status": "success", **A.revoke_token(actor, args.id)}
    raise KBError(f"usage: acadus-kb server {action} ...")


def _backup_restore(args, cfg, A, actor) -> dict:
    from ..cli import say
    from . import backup, db as D
    if args.server_command == "backup":
        res = backup.backup(cfg, A.db, args.out, args.format)
        with A.db.tx() as con:
            D.audit_row(con, actor, "server.backup", res["file"], form=res["form"], kbs=len(res["kbs"]))
        say(f"Wrote {res['file']} ({res['form']} form, {len(res['kbs'])} KB folder{'s' if len(res['kbs']) != 1 else ''} listed)."
            + (f"\nNote: {res['note']}." if res["note"] else ""))
        return {"status": "success", **res}
    res = backup.restore(cfg, A.db, args.file, actor)
    problems = [k for k in res["kbs"] if k["state"] != "same"]
    say(f"Restored {sum(res['row_counts'].values())} rows from {args.file}."
        + (f"\n{len(problems)} KB folder{'s' if len(problems) != 1 else ''} to check: "
           + ", ".join(f"{k['slug']} ({k['state']})" for k in problems) if problems else ""))
    return {"status": "success", **res}


def _principal(args) -> tuple[str, str | None]:
    given = [x for x in (("user", args.user), ("group", args.group), ("org", "org" if args.org else None)) if x[1]]
    if len(given) != 1:
        raise KBError("name exactly one principal: --user EMAIL, --group NAME, or --org")
    return given[0][0], (None if given[0][0] == "org" else given[0][1])


class _Sub:
    """Subparsers whose every parser also takes --config."""

    def __init__(self, sub, common):
        self.sub, self.common = sub, common

    def add_parser(self, name, **kw):
        return self.sub.add_parser(name, parents=[self.common], **kw)


def add_parser(sub, cmd) -> None:
    """Adds `server` to the top-level subparsers; `cmd` wraps the handler."""
    s = sub.add_parser("server", help="the org server's admin commands: init, user, group, kb, grant, token, cache, backup, restore")
    s.add_argument("--config", help=f"server.toml (default: ${CONFIG_ENV}, else ./server.toml)")
    # --config is accepted after any subcommand too.
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--config", default=argparse.SUPPRESS, help=argparse.SUPPRESS)
    ss = _Sub(s.add_subparsers(dest="server_command", required=True), common)

    i = ss.add_parser("init", help="write server.toml if missing, create the data dir, and migrate the database")
    i.add_argument("--data-dir", default="data", help="for a new server.toml: where hosted KBs and the SQLite database live")
    i.add_argument("--auth", choices=["oidc", "header", "token"], default="token", help="for a new server.toml: the login mode")

    u = _Sub(ss.add_parser("user", help="list, add, remove users, or set the admin flag").add_subparsers(dest="action", required=True), common)
    u.add_parser("list")
    a = u.add_parser("add")
    a.add_argument("email")
    a.add_argument("--name")
    a.add_argument("--admin", action="store_true")
    a = u.add_parser("admin", help="turn the database admin flag on or off (admins in server.toml stay admins)")
    a.add_argument("email")
    a.add_argument("value", choices=["on", "off"])
    a = u.add_parser("remove", help="delete a user with their tokens, sessions, memberships, grants, and personal state")
    a.add_argument("email")

    g = _Sub(ss.add_parser("group", help="groups and their members").add_subparsers(dest="action", required=True), common)
    g.add_parser("list")
    a = g.add_parser("add")
    a.add_argument("name")
    a.add_argument("--parent", help="the group this one sits inside; grants to the parent reach this group's members")
    a.add_argument("--description")
    a = g.add_parser("parent", help="move a group under another one, or to the top without PARENT")
    a.add_argument("name")
    a.add_argument("parent", nargs="?")
    a = g.add_parser("remove")
    a.add_argument("name")
    for verb in ("add-member", "remove-member"):
        a = g.add_parser(verb)
        a.add_argument("name")
        a.add_argument("email")

    k = _Sub(ss.add_parser("kb", help="hosted knowledge bases").add_subparsers(dest="action", required=True), common)
    k.add_parser("list")
    a = k.add_parser("create", help="a new hosted KB, or an import of an existing folder")
    a.add_argument("slug", help="lowercase letters, digits, and dashes; the KB's URL is /kb/<slug>/")
    a.add_argument("--name")
    a.add_argument("--kind", choices=["shared", "personal"], default="shared")
    a.add_argument("--owner", metavar="EMAIL", help="granted owner; for an import as shared, the person whose reading state moves in")
    a.add_argument("--from-folder", metavar="PATH", help="import this acadus-kb folder (a git repository is cloned)")
    a.add_argument("--keep-history", action="store_true",
                   help="with --from-folder: keep the git history (refused when it holds overlay/, .env, or, for a personal "
                        "KB imported as shared, reading state or notes); default: one fresh commit")
    a = k.add_parser("delete", help="remove the KB and its grants, overlays, and jobs; the folder moves to <data_dir>/deleted/")
    a.add_argument("slug")
    a = k.add_parser("purge", help="remove folders of deleted KBs from <data_dir>/deleted/")
    a.add_argument("--older-than", type=float, metavar="DAYS", help="only folders deleted at least DAYS days ago (default: all)")
    a = k.add_parser("export", help="set or clear the git remote pushed to after each job that commits")
    a.add_argument("slug")
    a.add_argument("--remote", help="https://..., ssh://..., or user@host:path")
    a.add_argument("--branch", help="default: export.branch in server.toml")
    a.add_argument("--clear", action="store_true")

    gr = _Sub(ss.add_parser("grant", help="who has which role on a KB").add_subparsers(dest="action", required=True), common)
    a = gr.add_parser("list")
    a.add_argument("slug", nargs="?")
    for verb in ("add", "remove"):
        a = gr.add_parser(verb)
        a.add_argument("slug")
        if verb == "add":
            a.add_argument("role", choices=["reader", "contributor", "maintainer", "owner"])
        a.add_argument("--user", metavar="EMAIL")
        a.add_argument("--group", metavar="NAME")
        a.add_argument("--org", action="store_true", help="every signed-in person")

    c = _Sub(ss.add_parser("cache", help="the paper cache on this server").add_subparsers(dest="action", required=True), common)
    c.add_parser("stats", help="records, size, and lookups per day (counts only)")
    a = c.add_parser("prune", help="remove records published long ago")
    a.add_argument("--older-than", type=float, metavar="DAYS", help="default: cache.retention_days in server.toml")

    t = _Sub(ss.add_parser("token", help="personal access tokens").add_subparsers(dest="action", required=True), common)
    a = t.add_parser("create")
    a.add_argument("email")
    a.add_argument("--name")
    a.add_argument("--kb", metavar="SLUG", help="limit the token to one KB")
    a.add_argument("--read-only", action="store_true", help="allow only GET requests")
    a.add_argument("--expires-days", type=int, help="default: auth.pat_default_days")
    a = t.add_parser("list")
    a.add_argument("email", nargs="?")
    a = t.add_parser("revoke")
    a.add_argument("id", type=int)
    a = ss.add_parser("backup", help="write a consistent dump of the control-plane database and a manifest of the KB folders")
    a.add_argument("--out", type=Path, metavar="FILE", help="the .tar.gz to write (default: <data_dir>/backups/acadus-kb-backup-<UTC time>.tar.gz)")
    a.add_argument("--format", choices=["native", "json"], default="native",
                   help="native: SQLite's online backup, or pg_dump for Postgres (JSON when pg_dump is missing or fails); "
                        "json: the logical export that `server restore` reads")
    a = ss.add_parser("restore", help="load a JSON backup into an empty database")
    a.add_argument("file", type=Path, help="a backup .tar.gz made with --format json (or by Postgres without pg_dump), or its control.json")
    s.set_defaults(func=cmd)


def serve(args) -> None:
    _need_extra()
    from . import config
    from .app import serve as run
    run(config.load(_config_path(args)), host=args.host, port=args.port or 8480)
