"""Who may do what on a hosted KB.

Roles are ordered: reader < contributor < maintainer < owner. A person's
role on a KB is the highest of:

- grants to them directly;
- grants to a group they are a direct member of, or to any ancestor of such
  a group (a grant to `hall` reaches the members of `hall-copilot-study`, its
  child; a grant to the child never reaches members of `hall`);
- grants to `org`, which every signed-in person holds;
- `owner`, for a server admin.

The result is computed from the database on every request, so removing a
membership or a grant takes effect on the next request."""
from __future__ import annotations

import sqlalchemy as sa

from . import db as D

ROLES = ("reader", "contributor", "maintainer", "owner")
RANK = {r: i + 1 for i, r in enumerate(ROLES)}
PRINCIPALS = ("user", "group", "org")


def at_least(role: str | None, needed: str) -> bool:
    return role is not None and RANK[role] >= RANK[needed]


def best(roles) -> str | None:
    roles = [r for r in roles if r in RANK]
    return max(roles, key=RANK.__getitem__) if roles else None


def parents(con) -> dict[int, int | None]:
    return {r.id: r.parent_id for r in con.execute(sa.select(D.groups.c.id, D.groups.c.parent_id))}


def ancestors(parent_of: dict[int, int | None], group_id: int) -> list[int]:
    """`group_id` and every group above it, nearest first. A cycle cannot be
    created (`admin.set_parent` refuses one), and the walk stops at a
    repeated group anyway."""
    out, seen, g = [], set(), group_id
    while g is not None and g not in seen:
        seen.add(g)
        out.append(g)
        g = parent_of.get(g)
    return out


def effective_groups(con, user_id: int) -> set[int]:
    """The groups whose grants reach this user: their direct groups and
    every ancestor of those."""
    direct = con.execute(sa.select(D.memberships.c.group_id).where(D.memberships.c.user_id == user_id)).scalars().all()
    if not direct:
        return set()
    parent_of = parents(con)
    out: set[int] = set()
    for g in direct:
        out.update(ancestors(parent_of, g))
    return out


def _grant_filter(user_id: int, groups: set[int]):
    G = D.grants
    cond = [sa.and_(G.c.principal_type == "user", G.c.principal_id == user_id), G.c.principal_type == "org"]
    if groups:
        cond.append(sa.and_(G.c.principal_type == "group", G.c.principal_id.in_(sorted(groups))))
    return sa.or_(*cond)


def role_for(con, user: dict, kb_id: int, is_admin: bool) -> str | None:
    """The role of `user` (a users row) on one KB, or None for no access."""
    if is_admin:
        return "owner"
    groups = effective_groups(con, user["id"])
    rows = con.execute(sa.select(D.grants.c.role).where(D.grants.c.kb_id == kb_id, _grant_filter(user["id"], groups)))
    return best(rows.scalars())


def roles_by_kb(con, user: dict, is_admin: bool) -> dict[int, str]:
    """Every KB the user can read, with their role: one query for the landing page."""
    if is_admin:
        return {kid: "owner" for kid in con.execute(sa.select(D.kbs.c.id)).scalars()}
    groups = effective_groups(con, user["id"])
    out: dict[int, str] = {}
    for kb_id, role in con.execute(sa.select(D.grants.c.kb_id, D.grants.c.role).where(_grant_filter(user["id"], groups))):
        out[kb_id] = best([out.get(kb_id), role])
    return out
