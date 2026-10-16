"""Every change to users, groups, KBs, grants, and tokens, each in one
transaction with its audit row. The HTTP API and `acadus-kb server ...`
both call these, so the rules hold whichever way a change arrives:

- an admin cannot remove their own admin right or delete themselves, and an
  admin listed in `server.toml` stays one whatever the database says;
- a user who is the only owner of a KB cannot be deleted until another
  owner is granted (or the KB is deleted);
- a group cannot become its own ancestor, and a group with child groups
  cannot be deleted;
- a hosted personal KB has one grant, its owner, because its reading state
  and notes live in its files; share it by making it a shared KB;
- the owner API cannot remove a KB's last owner grant;
- export remotes are https or ssh (file:// only when `export.allow_local`),
  never a transport that runs commands and never with a password inside;
  each must start with one of `export.allowed_remote_prefixes`, and only a
  server admin sets one (the export token goes to that remote);
- SSH remotes need pinned host keys (`export.known_hosts_file`) unless
  `export.ssh_accept_new` is set.

Personal state (overlays) is never written to the audit log."""
from __future__ import annotations

import re
import shutil
from pathlib import Path

import sqlalchemy as sa

from ..kb import KBError
from ..util import now_utc
from . import authz, db as D, hosting
from .auth import ensure_user, find_user, mint_pat, normalize_email, token_public

NAME_RE = hosting.SLUG_RE
SCP_RE = re.compile(r"[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[A-Za-z0-9._~/-]+")


class OpError(KBError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _need(row, what: str):
    if row is None:
        raise OpError(404, f"no {what}")
    return row


def check_name(name) -> str:
    if not isinstance(name, str) or not NAME_RE.fullmatch(name):
        raise OpError(400, "a group name is 1 to 64 lowercase letters, digits, and dashes")
    return name


def check_remote(url: str | None, allow_local: bool) -> str | None:
    if url is None or url == "":
        return None
    if not isinstance(url, str) or len(url) > 500 or any(c.isspace() or ord(c) < 32 for c in url) or url.startswith("-"):
        raise OpError(400, "not a usable export remote")
    if "::" in url.split("/", 1)[0]:
        raise OpError(400, "export remotes cannot use a transport helper (`<name>::`)")
    # Git and curl resolve `.` and `..` segments (and their %-encodings), which
    # would let a remote that starts with an allowed prefix point elsewhere.
    if any(c in url for c in "%\\?#") or any(seg in (".", "..") for seg in re.split(r"[/:]", url)):
        raise OpError(400, "an export remote has no `.` or `..` segments, `%`, `\\`, `?`, or `#`")
    m = re.match(r"([a-z][a-z0-9+.-]*)://([^/]*)(/.*)?$", url)
    if m:
        scheme, authority = m.group(1), m.group(2)
        if scheme == "file":
            if not allow_local:
                raise OpError(400, "file:// export remotes need export.allow_local = true in server.toml")
            return url
        if scheme not in ("https", "ssh"):
            raise OpError(400, "an export remote is an https:// or ssh:// URL, or user@host:path")
        if "@" in authority and ":" in authority.split("@", 1)[0]:
            raise OpError(400, "put the export token in the environment (export.token_env), not in the URL")
        if not authority.split("@")[-1]:
            raise OpError(400, "the export remote has no host")
        return url
    if SCP_RE.fullmatch(url):
        return url
    raise OpError(400, "an export remote is an https:// or ssh:// URL, or user@host:path")


def is_ssh_remote(url: str) -> bool:
    return url.startswith("ssh://") or bool(SCP_RE.fullmatch(url))


def check_export_remote(url: str | None, cfg) -> str | None:
    """`check_remote`, then the server's rules for where its export token
    and deploy key may go. Runs when a remote is set and again before every
    push, so a remote saved before a rule changed is refused too."""
    url = check_remote(url, cfg.export_allow_local)
    if url is None:
        return None
    if not any(url.startswith(p) for p in cfg.export_allowed_prefixes):
        allowed = ", ".join(cfg.export_allowed_prefixes) or "none are configured"
        raise OpError(400, f"export remotes must start with one of export.allowed_remote_prefixes in server.toml ({allowed})")
    if is_ssh_remote(url) and not cfg.export_known_hosts_file and not cfg.export_ssh_accept_new:
        raise OpError(400, "SSH export remotes need export.known_hosts_file (pinned host keys), or export.ssh_accept_new = true "
                           "to accept a host key on first use")
    return url


class Admin:
    def __init__(self, cfg, db: D.DB):
        self.cfg = cfg
        self.db = db

    def is_admin(self, user: dict) -> bool:
        if self.cfg.mode == "token" and user["email"] == self.cfg.token_user:
            return True
        return bool(user["admin"]) or self.cfg.is_admin_email(user["email"])

    def _user(self, con, email: str, create: bool = False, actor: str = "") -> dict:
        email = normalize_email(email)
        user = find_user(con, email)
        if user is None and create:
            self._check_domain(email)
            user = ensure_user(con, email, actor=actor)
        return _need(user, f"user {email}")

    def _check_domain(self, email: str) -> None:
        if self.cfg.allowed_domains and not self.cfg.domain_allowed(email):
            raise OpError(400, f"{email} is outside server.allowed_domains")

    def _kb(self, con, slug: str) -> dict:
        hosting.check_slug(slug)
        return _need(D.row_dict(con.execute(sa.select(D.kbs).where(D.kbs.c.slug == slug)).first()), f"KB {slug}")

    def _group(self, con, name: str) -> dict:
        check_name(name)
        return _need(D.row_dict(con.execute(sa.select(D.groups).where(D.groups.c.name == name)).first()), f"group {name}")

    # Users --------------------------------------------------------------------------------------
    def list_users(self) -> list[dict]:
        with self.db.read() as con:
            names = {r.id: r.name for r in con.execute(sa.select(D.groups.c.id, D.groups.c.name))}
            member = {}
            for r in con.execute(sa.select(D.memberships)):
                member.setdefault(r.user_id, []).append(names[r.group_id])
            rows = [D.row_dict(r) for r in con.execute(sa.select(D.users).order_by(D.users.c.email))]
        return [{"id": u["id"], "email": u["email"], "name": u["name"], "admin": self.is_admin(u),
                 "admin_flag": bool(u["admin"]), "configured_admin": self.cfg.is_admin_email(u["email"]),
                 "groups": sorted(member.get(u["id"], [])), "created_at": u["created_at"],
                 "last_login_at": u["last_login_at"]} for u in rows]

    def add_user(self, actor: str, email: str, name: str = "", admin: bool = False) -> dict:
        email = normalize_email(email)
        self._check_domain(email)
        with self.db.tx() as con:
            if find_user(con, email):
                raise OpError(409, f"user {email} exists")
            con.execute(D.users.insert().values(email=email, name=(name or "")[:200], admin=bool(admin), created_at=now_utc()))
            D.audit_row(con, actor, "user.create", email, admin=bool(admin))
            return find_user(con, email)

    def set_admin(self, actor_user: dict | None, actor: str, email: str, flag: bool) -> dict:
        with self.db.tx() as con:
            user = self._user(con, email)
            if not flag and actor_user is not None and user["id"] == actor_user["id"]:
                raise OpError(400, "you cannot remove your own admin right; ask another admin")
            if not flag and self.cfg.is_admin_email(user["email"]):
                raise OpError(400, f"{user['email']} is listed in server.admins; remove it there")
            con.execute(D.users.update().where(D.users.c.id == user["id"]).values(admin=bool(flag)))
            D.audit_row(con, actor, "user.admin" if flag else "user.unadmin", user["email"])
            return {**user, "admin": bool(flag)}

    def sole_owner_of(self, con, user_id: int) -> list[str]:
        G = D.grants
        owned = con.execute(sa.select(G.c.kb_id).where(G.c.principal_type == "user", G.c.principal_id == user_id,
                                                        G.c.role == "owner")).scalars().all()
        out = []
        for kb_id in owned:
            n = con.execute(sa.select(sa.func.count()).select_from(G).where(G.c.kb_id == kb_id, G.c.role == "owner")).scalar()
            if n == 1:
                out.append(con.execute(sa.select(D.kbs.c.slug).where(D.kbs.c.id == kb_id)).scalar())
        return sorted(out)

    def delete_user(self, actor_user: dict | None, actor: str, email: str) -> dict:
        with self.db.tx() as con:
            user = self._user(con, email)
            if actor_user is not None and user["id"] == actor_user["id"]:
                raise OpError(400, "you cannot delete your own account")
            owns = self.sole_owner_of(con, user["id"])
            if owns:
                raise OpError(409, f"{user['email']} is the only owner of {', '.join(owns)}; grant another owner or delete "
                                   "those KBs first")
            con.execute(D.grants.delete().where(D.grants.c.principal_type == "user", D.grants.c.principal_id == user["id"]))
            # Memberships, tokens, sessions, and overlay rows go with the user (ON DELETE CASCADE).
            for t in (D.memberships, D.tokens, D.sessions, D.overlays, D.overlay_focus, D.asks):
                con.execute(t.delete().where(t.c.user_id == user["id"]))
            con.execute(D.kbs.update().where(D.kbs.c.created_by == user["id"]).values(created_by=None))
            # Contributions stay with the KB they went to (the proposal names its contributor anyway).
            con.execute(D.contributions.update().where(D.contributions.c.user_id == user["id"]).values(user_id=None))
            con.execute(D.users.delete().where(D.users.c.id == user["id"]))
            D.audit_row(con, actor, "user.delete", user["email"])
            return {"deleted": user["email"]}

    # Groups -------------------------------------------------------------------------------------
    def list_groups(self) -> list[dict]:
        with self.db.read() as con:
            gs = [D.row_dict(r) for r in con.execute(sa.select(D.groups).order_by(D.groups.c.name))]
            by_id = {g["id"]: g["name"] for g in gs}
            members: dict[int, list[str]] = {}
            for r in con.execute(sa.select(D.memberships.c.group_id, D.users.c.email).join(
                    D.users, D.users.c.id == D.memberships.c.user_id)):
                members.setdefault(r.group_id, []).append(r.email)
        return [{"id": g["id"], "name": g["name"], "description": g["description"], "parent": by_id.get(g["parent_id"]),
                 "members": sorted(members.get(g["id"], [])), "created_at": g["created_at"]} for g in gs]

    def _check_parent(self, con, group_id: int | None, parent: dict | None) -> None:
        if parent is None or group_id is None:
            return
        chain = authz.ancestors(authz.parents(con), parent["id"])
        if group_id in chain:
            raise OpError(400, "that parent would make the group its own ancestor")

    def add_group(self, actor: str, name: str, parent: str | None = None, description: str = "") -> dict:
        check_name(name)
        with self.db.tx() as con:
            if con.execute(sa.select(D.groups.c.id).where(D.groups.c.name == name)).first():
                raise OpError(409, f"group {name} exists")
            p = self._group(con, parent) if parent else None
            con.execute(D.groups.insert().values(name=name, description=(description or "")[:500],
                                                 parent_id=p["id"] if p else None, created_at=now_utc()))
            D.audit_row(con, actor, "group.create", name, parent=parent)
            return self._group(con, name)

    def set_parent(self, actor: str, name: str, parent: str | None) -> dict:
        with self.db.tx() as con:
            g = self._group(con, name)
            p = self._group(con, parent) if parent else None
            if p is not None and p["id"] == g["id"]:
                raise OpError(400, "a group cannot be its own parent")
            self._check_parent(con, g["id"], p)
            con.execute(D.groups.update().where(D.groups.c.id == g["id"]).values(parent_id=p["id"] if p else None))
            D.audit_row(con, actor, "group.parent", name, parent=parent)
            return {**g, "parent_id": p["id"] if p else None}

    def delete_group(self, actor: str, name: str) -> dict:
        with self.db.tx() as con:
            g = self._group(con, name)
            kids = con.execute(sa.select(D.groups.c.name).where(D.groups.c.parent_id == g["id"])).scalars().all()
            if kids:
                raise OpError(409, f"group {name} has child groups ({', '.join(sorted(kids))}); move or delete them first")
            con.execute(D.grants.delete().where(D.grants.c.principal_type == "group", D.grants.c.principal_id == g["id"]))
            con.execute(D.memberships.delete().where(D.memberships.c.group_id == g["id"]))
            con.execute(D.groups.delete().where(D.groups.c.id == g["id"]))
            D.audit_row(con, actor, "group.delete", name)
            return {"deleted": name}

    def add_member(self, actor: str, group: str, email: str) -> dict:
        with self.db.tx() as con:
            g = self._group(con, group)
            u = self._user(con, email, create=True, actor=actor)
            M = D.memberships
            if not con.execute(sa.select(M.c.user_id).where(M.c.group_id == g["id"], M.c.user_id == u["id"])).first():
                con.execute(M.insert().values(group_id=g["id"], user_id=u["id"], created_at=now_utc()))
                D.audit_row(con, actor, "group.member.add", group, user=u["email"])
            return {"group": group, "user": u["email"]}

    def remove_member(self, actor: str, group: str, email: str) -> dict:
        with self.db.tx() as con:
            g = self._group(con, group)
            u = self._user(con, email)
            M = D.memberships
            n = con.execute(M.delete().where(M.c.group_id == g["id"], M.c.user_id == u["id"])).rowcount
            if not n:
                raise OpError(404, f"{u['email']} is not a member of {group}")
            D.audit_row(con, actor, "group.member.remove", group, user=u["email"])
            return {"group": group, "removed": u["email"]}

    # KBs ----------------------------------------------------------------------------------------
    def kb_public(self, con, kb: dict, role: str | None = None, full: bool = False) -> dict:
        out = {"slug": kb["slug"], "name": kb["name"], "kind": kb["kind"], "created_at": kb["created_at"]}
        if role is not None:
            out["role"] = role
        if full:
            out["export_remote"] = kb["export_remote"]
            out["export_branch"] = kb["export_branch"]
            out["folder"] = kb["folder"]
            out["created_by"] = con.execute(sa.select(D.users.c.email).where(D.users.c.id == kb["created_by"])).scalar() \
                if kb["created_by"] else None
        return out

    def list_kbs(self) -> list[dict]:
        with self.db.read() as con:
            return [self.kb_public(con, D.row_dict(r), full=True)
                    for r in con.execute(sa.select(D.kbs).order_by(D.kbs.c.slug))]

    def get_kb(self, slug: str) -> dict:
        with self.db.read() as con:
            return self._kb(con, slug)

    def create_kb(self, actor: str, actor_user: dict | None, slug: str, name: str = "", kind: str = "shared",
                  owner: str | None = None, from_folder: str | None = None, api: bool = False,
                  keep_history: bool = False) -> dict:
        """A new hosted KB, or an import. The row is registered first, in its
        own transaction, so the unique slug decides between two concurrent
        creators before either touches the disk; a failure removes the row
        and only a folder this call created."""
        hosting.check_slug(slug)
        if kind not in ("shared", "personal"):
            raise OpError(400, "kind is shared or personal")
        if kind == "personal" and not owner:
            raise OpError(400, "a hosted personal KB needs an owner")
        if keep_history and (api or not from_folder):
            raise OpError(400, "--keep-history is for `acadus-kb server kb create --from-folder` only")
        if from_folder and api:
            src = Path(from_folder).expanduser().resolve()
            if not any(src == d or d in src.parents for d in self.cfg.import_dirs):
                raise OpError(403, "the HTTP API imports only from server.import_dirs")
        folder = f"kbs/{slug}"
        try:
            with self.db.tx() as con:
                if con.execute(sa.select(D.kbs.c.id).where(D.kbs.c.slug == slug)).first():
                    raise OpError(409, f"KB {slug} exists")
                owner_row = self._user(con, owner, create=True, actor=actor) if owner else None
                kb_id = con.execute(D.kbs.insert().values(
                    slug=slug, kind=kind, name=(name or slug)[:200], folder=folder,
                    created_by=actor_user["id"] if actor_user else None, created_at=now_utc()).returning(D.kbs.c.id)).scalar()
        except sa.exc.IntegrityError:
            raise OpError(409, f"KB {slug} exists")
        created = False
        try:
            if from_folder:
                info = hosting.import_folder(self.cfg, self.db, kb_id, slug, Path(from_folder), kind,
                                             owner_row["email"] if owner_row else None, keep_history=keep_history)
            else:
                hosting.create_folder(self.cfg, slug, name or slug, kind)
                created = True
                info = {}
        except BaseException:
            with self.db.tx() as con:
                for t in (D.overlays, D.overlay_focus):
                    con.execute(t.delete().where(t.c.kb_id == kb_id))
                con.execute(D.kbs.delete().where(D.kbs.c.id == kb_id))
            if created:
                shutil.rmtree(hosting.kb_folder(self.cfg, slug), ignore_errors=True)
            raise
        with self.db.tx() as con:
            if owner_row:
                con.execute(D.grants.insert().values(kb_id=kb_id, principal_type="user",
                                                     principal_id=owner_row["id"], role="owner", created_at=now_utc()))
            D.audit_row(con, actor, "kb.import" if from_folder else "kb.create", slug, kind=kind,
                        owner=owner_row["email"] if owner_row else None,
                        **({"source": info.get("source"), "history": info.get("history")} if info else {}))
            kb = self._kb(con, slug)
            return {**self.kb_public(con, kb, full=True), **({"import": info} if info else {})}

    def update_kb(self, actor: str, slug: str, name: str | None = None, export_remote=..., export_branch=...) -> dict:
        with self.db.tx() as con:
            kb = self._kb(con, slug)
            values, detail = {}, {}
            if name is not None:
                values["name"] = detail["name"] = str(name)[:200]
            if export_remote is not ...:
                values["export_remote"] = detail["export_remote"] = check_export_remote(export_remote, self.cfg)
            if export_branch is not ...:
                branch = export_branch or None
                if branch is not None and not re.fullmatch(r"[A-Za-z0-9._/-]{1,200}", branch) or (branch or "").startswith("-") \
                        or ".." in (branch or ""):
                    raise OpError(400, "not a usable branch name")
                values["export_branch"] = detail["export_branch"] = branch
            if values:
                con.execute(D.kbs.update().where(D.kbs.c.id == kb["id"]).values(**values))
                D.audit_row(con, actor, "kb.update", slug, **detail)
            return self.kb_public(con, {**kb, **values}, full=True)

    def delete_kb(self, actor: str, slug: str) -> dict:
        with self.db.tx() as con:
            kb = self._kb(con, slug)
            running = con.execute(sa.select(D.jobs.c.id).where(D.jobs.c.kb_id == kb["id"],
                                                               D.jobs.c.status.in_(("queued", "running")))).first()
            if running:
                raise OpError(409, f"KB {slug} has a queued or running job; wait for it to finish")
            for t in (D.grants, D.overlays, D.overlay_focus, D.asks, D.jobs, D.tokens, D.contributions):
                con.execute(t.delete().where(t.c.kb_id == kb["id"]))
            con.execute(D.contributions.update().where(D.contributions.c.source_kb_id == kb["id"]).values(source_kb_id=None))
            con.execute(D.kbs.delete().where(D.kbs.c.id == kb["id"]))
            moved = hosting.delete_folder(self.cfg, slug)
            D.audit_row(con, actor, "kb.delete", slug, moved_to=str(moved) if moved else None)
            return {"deleted": slug, "folder_moved_to": str(moved) if moved else None}

    def purge_deleted(self, actor: str, older_than_days: float | None = None) -> dict:
        """Removes the folders deleted KBs left in `<data_dir>/deleted/`."""
        if older_than_days is not None and older_than_days < 0:
            raise OpError(400, "--older-than is a number of days, at least 0")
        removed = hosting.purge_deleted(self.cfg, older_than_days)
        with self.db.tx() as con:
            D.audit_row(con, actor, "kb.purge", "deleted/", removed=removed, older_than_days=older_than_days)
        return {"removed": removed}

    # Grants -------------------------------------------------------------------------------------
    def _principal(self, con, ptype: str, principal: str | None, actor: str, create: bool) -> tuple[int, str]:
        if ptype == "org":
            return 0, "org"
        if ptype == "user":
            u = self._user(con, principal or "", create=create, actor=actor)
            return u["id"], u["email"]
        if ptype == "group":
            g = self._group(con, principal or "")
            return g["id"], g["name"]
        raise OpError(400, "a principal is user, group, or org")

    def list_grants(self, slug: str | None = None) -> list[dict]:
        with self.db.read() as con:
            q = sa.select(D.grants, D.kbs.c.slug).join(D.kbs, D.kbs.c.id == D.grants.c.kb_id)
            if slug:
                q = q.where(D.kbs.c.id == self._kb(con, slug)["id"])
            emails = {r.id: r.email for r in con.execute(sa.select(D.users.c.id, D.users.c.email))}
            names = {r.id: r.name for r in con.execute(sa.select(D.groups.c.id, D.groups.c.name))}
            out = []
            for g in con.execute(q.order_by(D.kbs.c.slug, D.grants.c.id)):
                who = "org" if g.principal_type == "org" else (emails if g.principal_type == "user" else names).get(g.principal_id)
                out.append({"id": g.id, "kb": g.slug, "principal_type": g.principal_type, "principal": who,
                            "role": g.role, "created_at": g.created_at})
            return out

    def add_grant(self, actor: str, slug: str, ptype: str, principal: str | None, role: str) -> dict:
        if role not in authz.ROLES:
            raise OpError(400, f"role is one of {', '.join(authz.ROLES)}")
        with self.db.tx() as con:
            kb = self._kb(con, slug)
            pid, label = self._principal(con, ptype, principal, actor, create=True)
            G = D.grants
            existing = con.execute(sa.select(G).where(G.c.kb_id == kb["id"], G.c.principal_type == ptype,
                                                       G.c.principal_id == pid)).first()
            if kb["kind"] == "personal":
                others = con.execute(sa.select(G.c.id).where(G.c.kb_id == kb["id"], sa.not_(sa.and_(
                    G.c.principal_type == ptype, G.c.principal_id == pid)))).first()
                if ptype != "user" or role != "owner" or others:
                    raise OpError(400, "a personal KB has a single owner and no other grants, because its reading state and "
                                       "notes live in its files; host it as a shared KB to share it")
            if existing:
                con.execute(G.update().where(G.c.id == existing.id).values(role=role))
            else:
                con.execute(G.insert().values(kb_id=kb["id"], principal_type=ptype, principal_id=pid, role=role,
                                              created_at=now_utc()))
            D.audit_row(con, actor, "grant.set", slug, principal_type=ptype, principal=label, role=role,
                        previous=existing.role if existing else None)
            gid = con.execute(sa.select(G.c.id).where(G.c.kb_id == kb["id"], G.c.principal_type == ptype,
                                                      G.c.principal_id == pid)).scalar()
            return {"id": gid, "kb": slug, "principal_type": ptype, "principal": label, "role": role}

    def remove_grant(self, actor: str, slug: str, grant_id: int, keep_an_owner: bool = False) -> dict:
        with self.db.tx() as con:
            kb = self._kb(con, slug)
            G = D.grants
            g = _need(con.execute(sa.select(G).where(G.c.id == grant_id, G.c.kb_id == kb["id"])).first(), "such grant")
            if keep_an_owner and g.role == "owner":
                n = con.execute(sa.select(sa.func.count()).select_from(G).where(G.c.kb_id == kb["id"], G.c.role == "owner")).scalar()
                if n <= 1:
                    raise OpError(400, "this is the KB's last owner grant; grant another owner first")
            con.execute(G.delete().where(G.c.id == g.id))
            D.audit_row(con, actor, "grant.remove", slug, principal_type=g.principal_type, principal_id=g.principal_id,
                        role=g.role)
            return {"removed": g.id}

    def find_grant(self, slug: str, ptype: str, principal: str | None) -> int:
        with self.db.read() as con:
            kb = self._kb(con, slug)
            pid, _ = self._principal(con, ptype, principal, "", create=False)
            G = D.grants
            return _need(con.execute(sa.select(G.c.id).where(G.c.kb_id == kb["id"], G.c.principal_type == ptype,
                                                              G.c.principal_id == pid)).scalar(), "such grant")

    # Tokens -------------------------------------------------------------------------------------
    def create_token(self, actor: str, email: str, name: str = "", kb: str | None = None, read_only: bool = False,
                     expires_days: int | None = None) -> dict:
        days = self.cfg.pat_default_days if expires_days is None else int(expires_days)
        if days < 1 or days > self.cfg.pat_max_days:
            raise OpError(400, f"a token expires after 1 to {self.cfg.pat_max_days} days")
        with self.db.tx() as con:
            user = self._user(con, email)
            T = D.tokens
            live = con.execute(sa.select(sa.func.count()).select_from(T).where(
                T.c.user_id == user["id"], T.c.revoked_at.is_(None),
                sa.or_(T.c.expires_at.is_(None), T.c.expires_at > now_utc()))).scalar()
            if live >= self.cfg.pat_max_per_user:
                raise OpError(409, f"{user['email']} has {live} live tokens, the most auth.pat_max_per_user allows; "
                                   "revoke one first")
            kb_row = self._kb(con, kb) if kb else None
            if kb_row is not None and not self.is_admin(user) and \
                    authz.role_for(con, user, kb_row["id"], False) is None:
                raise OpError(404, f"no KB {kb}")
            plaintext, row = mint_pat(con, user, name or "", kb_row["id"] if kb_row else None, read_only,
                                      D.iso_in(days=days))
            D.audit_row(con, actor, "token.create", user["email"], token=row["token_id"], kb=kb, read_only=bool(read_only),
                        expires_at=row["expires_at"])
            return {"token": plaintext, **token_public(row, user["email"], kb)}

    def list_tokens(self, email: str | None = None) -> list[dict]:
        with self.db.read() as con:
            q = sa.select(D.tokens, D.users.c.email, D.kbs.c.slug).join(D.users, D.users.c.id == D.tokens.c.user_id) \
                .outerjoin(D.kbs, D.kbs.c.id == D.tokens.c.kb_id)
            if email is not None:
                q = q.where(D.users.c.email == normalize_email(email))
            return [token_public(D.row_dict(r), r.email, r.slug) for r in con.execute(q.order_by(D.tokens.c.id))]

    def revoke_token(self, actor: str, token_id: int, owner_email: str | None = None) -> dict:
        """`owner_email` limits the revocation to that person's tokens (anyone
        else's id is reported as not found)."""
        with self.db.tx() as con:
            q = sa.select(D.tokens, D.users.c.email).join(D.users, D.users.c.id == D.tokens.c.user_id).where(
                D.tokens.c.id == int(token_id))
            if owner_email is not None:
                q = q.where(D.users.c.email == owner_email)
            row = _need(con.execute(q).first(), "such token")
            if not row.revoked_at:
                con.execute(D.tokens.update().where(D.tokens.c.id == row.id).values(revoked_at=now_utc()))
                D.audit_row(con, actor, "token.revoke", row.email, token=row.token_id)
            return {"revoked": row.id}

    # Audit --------------------------------------------------------------------------------------
    def list_audit(self, limit: int = 100, before: int | None = None, actor: str | None = None,
                   action: str | None = None, target: str | None = None) -> list[dict]:
        import json
        A = D.audit
        q = sa.select(A).order_by(A.c.id.desc()).limit(max(1, min(int(limit), 1000)))
        if before:
            q = q.where(A.c.id < int(before))
        if actor:
            q = q.where(A.c.actor == actor)
        if action:
            q = q.where(A.c.action == action)
        if target:
            q = q.where(A.c.target == target)
        with self.db.read() as con:
            return [{"id": r.id, "at": r.at, "actor": r.actor, "action": r.action, "target": r.target,
                     "detail": json.loads(r.detail or "{}")} for r in con.execute(q)]
