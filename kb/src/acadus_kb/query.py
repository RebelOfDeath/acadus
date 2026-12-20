"""Named queries over the index: get, challenges,
contradictions, timeline, and read-only SQL. The CLI and the MCP server
both call these; neither has logic of its own."""
from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path

from . import index, personal
from .ids import parse_claim_id
from .kb import KBError, Store
from .markdown import split_doc, split_sections
from .model import paper_date
from .render import CHALLENGE_SECTIONS, CONCEPT_SECTIONS, PAPER_SECTIONS


def _descendants_sql() -> str:
    return """WITH RECURSIVE sub(slug) AS (
        SELECT ? UNION SELECT e.dst FROM edges e JOIN sub ON e.src = sub.slug WHERE e.relation = 'parent-of')
        SELECT slug FROM sub"""


def concept_scope(con, slug: str) -> list[str]:
    return [r[0] for r in con.execute(_descendants_sql(), (slug,))]


def normalize_id(node_id: str) -> str:
    """Accepts the wikilink and resource forms agents tend to use
    (`concepts/<slug>`, `papers/<id>.md`) as well as bare ids."""
    node_id = node_id.strip()
    node_id = re.sub(r"^(kb://)?(papers|concepts|challenges)/", "", node_id)
    return node_id[:-3] if node_id.endswith(".md") else node_id


def get(kb, node_id: str, user=None) -> dict:
    """A record with its sections. For a paper in a shared KB the asking
    user's own reading block is added to the frontmatter and their notes to
    `personal_notes`; `sections.Notes` there is the team's. A personal KB
    ignores `user`."""
    node_id = normalize_id(node_id)
    store = Store(kb)
    claim = parse_claim_id(node_id)
    if claim:
        rel = store.paper_rel(claim[0])
        if rel is None:
            raise KBError(f"no paper {claim[0]!r}")
        fm, _ = store.doc(rel)
        c = next((c for c in fm.get("claims") or [] if c["id"] == node_id), None)
        if c is None:
            raise KBError(f"no claim {node_id!r}")
        links = [l for p in store.papers() for l in (p[1].get("claim_links") or []) if node_id in (l["src"], l["dst"])]
        return {"kind": "claim", "id": node_id, "paper_id": claim[0], "paper_title": fm.get("title"), "claim": c,
                "links": links, "path": rel}
    rel = store.paper_rel(node_id)
    if rel:
        text = store.read(rel)
        fm, body = split_doc(text)
        res = {"kind": "paper", "id": node_id, "path": rel, "frontmatter": fm,
               "sections": split_sections(body, PAPER_SECTIONS, tail="Notes"), "markdown": text}
        if kb.is_shared and personal.user_email(user):
            from .records import order_paper_fm
            state = personal.for_kb(kb, user)
            res["frontmatter"] = order_paper_fm({**fm, "reading": state.reading_for(fm)})
            res["personal_notes"] = state.get_notes(node_id) or ""
        return res
    for kind, sections, tail in (("concept", CONCEPT_SECTIONS, "Discussion"), ("challenge", CHALLENGE_SECTIONS, "Discussion")):
        rel = f"{kind}s/{node_id}.md"
        text = store.read(rel)
        if text is not None:
            fm, body = split_doc(text)
            entry = next((e for e in store.registry(kind) if e["slug"] == node_id), None)
            return {"kind": kind, "id": node_id, "path": rel, "frontmatter": fm, "registry": entry,
                    "sections": split_sections(body, sections, tail=tail), "markdown": text}
    from . import extensions
    claimed = extensions.node_getter(kb, node_id)
    if claimed is not None:
        ext, getter = claimed
        try:
            return getter(kb, node_id, user)
        except KBError:
            raise
        except Exception as e:  # a broken getter falls through to the unknown-id error
            extensions.report(ext.name, f"a node getter raised {extensions.describe(e)}",
                              kind="node-kind", kb=kb)
    raise KBError(f"no paper, concept, challenge, or claim with id {node_id!r}")


def challenges(kb, status: str | None = None, about: str | None = None) -> list[dict]:
    con = index.open_read(kb)
    try:
        rows = con.execute("SELECT id, json FROM nodes WHERE kind = 'challenge' AND status IS NOT NULL").fetchall()
        scope = set(concept_scope(con, about)) if about else None
        out = []
        for r in rows:
            d = json.loads(r["json"])
            if d.get("stub"):
                continue
            if status and d.get("status") != status:
                continue
            if scope is not None and not scope & set(d.get("about") or []):
                continue
            movers = con.execute(
                "SELECT e.src AS paper, e.relation, n.json AS pj FROM edges e JOIN nodes n ON n.id = e.src "
                "WHERE e.dst = ? AND e.relation IN ('raises','addresses','partially-addresses','reframes','evidences')",
                (r["id"],)).fetchall()
            dated = sorted((paper_date(json.loads(m["pj"])) or "", m["paper"], m["relation"]) for m in movers)
            last = dated[-1] if dated else None
            out.append({"slug": r["id"], "label": d.get("label"), "status": d.get("status"),
                        "status_set_by": d.get("status_set_by"), "about": d.get("about") or [],
                        "raised_by_count": d.get("raised_by_count", 0), "addressed_by_count": d.get("addressed_by_count", 0),
                        "last_movement": d.get("last_movement"), "reopened_candidate": d.get("reopened_candidate", False),
                        "last_moved_by": {"paper_id": last[1], "stance": last[2], "date": last[0]} if last else None})
        return sorted(out, key=lambda x: (x["status"], -(x["raised_by_count"] or 0), x["slug"]))
    finally:
        con.close()


def contradictions(kb, about: str | None = None) -> list[dict]:
    con = index.open_read(kb)
    try:
        papers = None
        if about:
            scope = concept_scope(con, about)
            marks = ",".join("?" * len(scope))
            papers = {r[0] for r in con.execute(
                f"SELECT DISTINCT src FROM edges WHERE dst IN ({marks}) AND source_paper = src", scope)}
        out = []
        for r in con.execute("SELECT src, dst, evidence, source_paper FROM edges WHERE relation = 'contradicts'"):
            src_claim = parse_claim_id(r["src"])
            dst_claim = parse_claim_id(r["dst"])
            sp = src_claim[0] if src_claim else r["src"]
            dp = dst_claim[0] if dst_claim else r["dst"]
            if papers is not None and sp not in papers and dp not in papers:
                continue
            item = {"src_paper": sp, "dst_paper": dp, "src_claim": r["src"] if src_claim else None,
                    "dst_claim": r["dst"] if dst_claim else None, "evidence": r["evidence"]}
            if src_claim and dst_claim:
                for end in ("src", "dst"):
                    c = con.execute("SELECT text, evidence, location FROM claims WHERE id = ?", (item[f"{end}_claim"],)).fetchone()
                    if c:
                        item[f"{end}_text"], item[f"{end}_quote"], item[f"{end}_location"] = c["text"], c["evidence"], c["location"]
            elif not src_claim:
                paired = con.execute("SELECT 1 FROM edges WHERE relation = 'contradicts' AND source_paper = ? AND src LIKE ? AND dst LIKE ?",
                                     (sp, sp + "#%", dp + "#%")).fetchone()
                if paired:
                    continue
            out.append(item)
        return sorted(out, key=lambda x: (x["src_paper"], x["dst_paper"], x["src_claim"] or ""))
    finally:
        con.close()


def timeline(kb, slug: str) -> list[dict]:
    """Dated events for a concept or challenge: every paper edge into it,
    plus resolved proposals that changed it."""
    con = index.open_read(kb)
    try:
        node = con.execute("SELECT kind FROM nodes WHERE id = ?", (slug,)).fetchone()
        if node is None:
            raise KBError(f"no concept or challenge {slug!r}")
        events = []
        for r in con.execute("SELECT e.src, e.relation, e.evidence, e.location, n.json FROM edges e JOIN nodes n ON n.id = e.src "
                             "WHERE e.dst = ? AND n.kind = 'paper'", (slug,)):
            pj = json.loads(r["json"])
            events.append({"date": paper_date(pj), "paper_id": r["src"], "title": pj.get("title"),
                           "year": pj.get("year"), "relation": r["relation"], "evidence": r["evidence"], "location": r["location"]})
    finally:
        con.close()
    from .proposals import resolved_proposals
    for p in resolved_proposals(Store(kb)):
        if slug in json.dumps(p.get("patch")) and (p.get("decision") or {}).get("outcome") == "approved":
            events.append({"date": p["decision"]["at"][:10], "proposal": p["id"], "relation": p["kind"], "evidence": p["summary"]})
    return sorted(events, key=lambda e: (e.get("date") or "", e.get("paper_id") or e.get("proposal") or ""))


READ_OPS = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION}
if hasattr(sqlite3, "SQLITE_RECURSIVE"):
    READ_OPS.add(sqlite3.SQLITE_RECURSIVE)


ALIAS_RE = re.compile(r"^up_[a-z0-9_]{1,60}$")


def sql(kb, query: str, limit: int = 200, attach: list[tuple[str, object]] | None = None) -> dict:
    """Read-only, row-capped, statement-type checked. `attach` is a list of
    (alias, index file) pairs, the mirrors of upstreams, opened read-only as
    `up_<name>` before the authorizer is set; the authorizer then refuses
    ATTACH, DETACH, and every write, so a statement cannot reach any other
    database file."""
    q = query.strip().rstrip(";").strip()
    if not re.match(r"^(select|with|explain)\b", q, re.IGNORECASE):
        raise KBError("only SELECT (or WITH ... SELECT) statements are allowed")
    if ";" in q:
        raise KBError("one statement at a time")
    con = index.open_read(kb)
    for alias, path in attach or []:
        if not ALIAS_RE.match(alias):
            con.close()
            raise KBError(f"not a schema name for an upstream: {alias!r}")
        try:
            con.execute(f"ATTACH DATABASE ? AS {alias}", (f"{Path(path).resolve().as_uri()}?mode=ro",))
        except sqlite3.Error as e:
            con.close()
            raise KBError(f"could not attach {alias}: {e}")

    def authorizer(action, arg1, *rest):
        if action in READ_OPS:
            return sqlite3.SQLITE_OK
        # FTS5 checks the schema cookie with this one read-only pragma.
        if action == sqlite3.SQLITE_PRAGMA and arg1 == "data_version":
            return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY

    con.set_authorizer(authorizer)
    try:
        cur = con.execute(q)
        rows = cur.fetchmany(max(1, min(limit, 5000)) + 1)
        cols = [d[0] for d in cur.description or []]
    except sqlite3.Error as e:
        raise KBError(f"SQL error: {e}")
    finally:
        con.close()
    truncated = len(rows) > limit
    rows = rows[:limit]
    return {"columns": cols, "rows": [dict(zip(cols, tuple(r))) for r in rows], "row_count": len(rows), "truncated": truncated}
