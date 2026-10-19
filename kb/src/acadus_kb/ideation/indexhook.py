"""The ideation index tables and rows.

Tables: `ideation_ideas` (one row per idea), `ideation_versions` (every version, current and earlier), and
`ideation_grounding` (every grounding entry). Each idea is also a node of kind `idea` (label the title, status
the status, the statement and notes in `nodes_fts`), so `search` finds it. Accepted grounding on a record of
this KB and every idea-to-idea link are edges with `source_paper = 'ideation:<idea id>'`, so `neighbors` and
`path` walk from an idea into the literature. Suggested entries are never edges, and neither is grounding on an
upstream's record: the edge table has no layer and that target is not a node here.

Incremental: the hash of each idea file is kept in `files`, and only changed files are redone."""
from __future__ import annotations

import hashlib
import json

from acadus_kb.extensions import IndexHook

from . import model
from .model import DIR, LOCAL

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS ideation_ideas(id TEXT PRIMARY KEY, type TEXT, status TEXT, version INT, title TEXT,
    created_at TEXT, updated_at TEXT, json TEXT);
CREATE TABLE IF NOT EXISTS ideation_versions(idea_id TEXT, version INT, type TEXT, statement TEXT, at TEXT, by TEXT,
    PRIMARY KEY (idea_id, version));
CREATE TABLE IF NOT EXISTS ideation_grounding(idea_id TEXT, target TEXT, layer TEXT, relation TEXT, state TEXT,
    evidence TEXT, location TEXT, PRIMARY KEY (idea_id, target, layer, relation));
CREATE INDEX IF NOT EXISTS ideation_grounding_target ON ideation_grounding(target);
"""
SOURCE = "ideation:"


def _drop(con, idea_id: str) -> None:
    con.execute("DELETE FROM ideation_ideas WHERE id = ?", (idea_id,))
    con.execute("DELETE FROM ideation_versions WHERE idea_id = ?", (idea_id,))
    con.execute("DELETE FROM ideation_grounding WHERE idea_id = ?", (idea_id,))
    con.execute("DELETE FROM nodes WHERE id = ? AND kind = 'idea'", (idea_id,))
    con.execute("DELETE FROM nodes_fts WHERE id = ? AND kind = 'idea'", (idea_id,))
    con.execute("DELETE FROM edges WHERE source_paper = ?", (SOURCE + idea_id,))


def _insert(con, rel: str, fm: dict, notes: str) -> None:
    iid = fm["idea_id"]
    con.execute("INSERT INTO ideation_ideas VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (iid, fm["type"], fm["status"], fm["version"], fm["title"], fm["created_at"], fm["updated_at"],
                 json.dumps({**fm, "path": rel})))
    for v in [*fm["versions"], {"version": fm["version"], "type": fm["type"], "statement": fm["statement"],
                                "at": fm["version_at"], "by": fm["version_by"]}]:
        con.execute("INSERT INTO ideation_versions VALUES (?, ?, ?, ?, ?, ?)",
                    (iid, v["version"], v["type"], v["statement"], v["at"], v["by"]))
    con.execute("INSERT OR REPLACE INTO nodes VALUES (?, 'idea', ?, ?, NULL, ?)",
                (iid, fm["title"], fm["status"], json.dumps({**fm, "path": rel})))
    con.execute("INSERT INTO nodes_fts(id, kind, label, aliases, summary, claims, notes, discussion) "
                "VALUES (?, 'idea', ?, '', ?, '', ?, '')", (iid, fm["title"], fm["statement"], notes))
    for e in fm["grounding"]:
        con.execute("INSERT OR REPLACE INTO ideation_grounding VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (iid, e["target"], e["layer"], e["relation"], e["state"], e["evidence"], e.get("location")))


def _target_exists(con, target: str) -> bool:
    return bool(con.execute("SELECT 1 FROM nodes WHERE id = ?", (target,)).fetchone()
                or con.execute("SELECT 1 FROM claims WHERE id = ? AND superseded = 0", (target,)).fetchone())


def _edges(con, fm: dict) -> set:
    """The edges of one idea: accepted grounding on a record of this KB and links to other ideas, each only when
    its target is in the index now (a missing target is not an edge, and comes back when the target does)."""
    out = set()
    for e in fm["grounding"]:
        if e["state"] == "accepted" and e["layer"] == LOCAL and _target_exists(con, e["target"]):
            out.add((fm["idea_id"], e["target"], e["relation"], e["evidence"], e.get("location")))
    for link in fm["links"]:
        if _target_exists(con, link["idea"]):
            out.add((fm["idea_id"], link["idea"], link["relation"], None, None))
    return out


def _sync_edges(con) -> bool:
    """Brings every idea's edges in line with the index as it is now. Cheap (ideas are few), and it is what makes
    an edge appear when a paper that an idea is grounded on arrives, and go when it is removed."""
    changed = False
    for r in con.execute("SELECT id, json FROM ideation_ideas").fetchall():
        fm = json.loads(r["json"])
        want = _edges(con, fm)
        have = {(r["id"], d, rel, ev, loc) for d, rel, ev, loc in con.execute(
            "SELECT dst, relation, evidence, location FROM edges WHERE source_paper = ?", (SOURCE + r["id"],))}
        if want != have:
            con.execute("DELETE FROM edges WHERE source_paper = ?", (SOURCE + r["id"],))
            for src, dst, rel, ev, loc in sorted(want, key=str):
                con.execute("INSERT OR REPLACE INTO edges VALUES (?, ?, ?, ?, ?, ?)", (src, dst, rel, SOURCE + r["id"], ev, loc))
            changed = True
    return changed


def update(kb, con, store, full: bool) -> bool:
    from acadus_kb import extensions
    known = {r["path"]: r for r in con.execute("SELECT path, hash, node_id FROM files WHERE path LIKE ?", (f"{DIR}/%",))}
    seen = set(store.list(DIR))
    changed = False
    # Removals first: a file renamed to another path (same idea id) must not have its new rows dropped by the
    # cleanup of its old path.
    for rel, old in known.items():
        if rel not in seen:
            _drop(con, old["node_id"] or model.id_of(rel))
            con.execute("DELETE FROM files WHERE path = ?", (rel,))
            changed = True
    for rel in sorted(seen):
        old = known.get(rel)
        con.execute("SAVEPOINT idea_file")
        try:
            text = kb.path(rel).read_text(encoding="utf-8")
            digest = hashlib.sha256(text.encode()).hexdigest()
            if old and old["hash"] == digest and not full:
                con.execute("RELEASE idea_file")
                continue
            fm, sections = model.parse(text)
            iid = fm["idea_id"]
            if not isinstance(iid, str):
                raise ValueError("idea_id is not text")
            if old and old["node_id"] != iid:
                _drop(con, old["node_id"] or "")
            _drop(con, iid)
            _insert(con, rel, fm, sections.get("Notes", ""))
            con.execute("INSERT OR REPLACE INTO files(path, mtime_ns, size, hash, aux, node_id) VALUES (?, 0, 0, ?, '', ?)",
                        (rel, digest, iid))
            con.execute("RELEASE idea_file")
            changed = True
        except Exception as e:      # one unreadable or malformed file must not stop the others; the validator names the cause
            con.execute("ROLLBACK TO idea_file")
            con.execute("RELEASE idea_file")
            extensions.report("ideation", f"{rel} is not indexed: {extensions.describe(e)}", kind="index", kb=kb)
            if old:
                _drop(con, old["node_id"] or model.id_of(rel))
                con.execute("DELETE FROM files WHERE path = ?", (rel,))
                changed = True
    return _sync_edges(con) or changed


INDEX = IndexHook(version="2", schema_sql=SCHEMA_SQL, update=update)
