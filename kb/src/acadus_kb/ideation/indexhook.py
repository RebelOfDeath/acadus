"""The ideation index tables and rows.

Tables: `ideation_ideas` (one row per idea), `ideation_versions` (every version, current and earlier),
`ideation_grounding` (every grounding entry), `ideation_sessions` (one row per session), and `ideation_results`
(one row per result). A result is a node of kind `result` (label the first line of its statement, status its
outcome, the statement in `nodes_fts`) with an edge to the idea it tests (relation `tests`, present while that idea
is in the index). Each idea is also a
node of kind `idea` (label the title, status the status, the statement and notes in `nodes_fts`), so `search`
finds it. A session is a node of kind `session` (label the title, the turn text in `nodes_fts`), and an idea whose
`sources` names a session has an edge to it with the relation `from-session`. Accepted grounding on a record of
this KB and every idea-to-idea link are edges with `source_paper = 'ideation:<idea id>'`, so `neighbors` and
`path` walk from an idea into the literature. Suggested entries are never edges, and neither is grounding on an
upstream's record or a link to an idea of an upstream: the edge table has no layer and that target is not a node here.

Incremental: the hash of each idea file is kept in `files`, and only changed files are redone."""
from __future__ import annotations

import hashlib
import json

from acadus_kb.extensions import IndexHook

from . import model, results, sessions
from .model import DIR, LOCAL

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS ideation_ideas(id TEXT PRIMARY KEY, type TEXT, status TEXT, version INT, title TEXT,
    created_at TEXT, updated_at TEXT, json TEXT);
CREATE TABLE IF NOT EXISTS ideation_versions(idea_id TEXT, version INT, type TEXT, statement TEXT, at TEXT, by TEXT,
    PRIMARY KEY (idea_id, version));
CREATE TABLE IF NOT EXISTS ideation_grounding(idea_id TEXT, target TEXT, layer TEXT, relation TEXT, state TEXT,
    evidence TEXT, location TEXT, PRIMARY KEY (idea_id, target, layer, relation));
CREATE INDEX IF NOT EXISTS ideation_grounding_target ON ideation_grounding(target);
CREATE TABLE IF NOT EXISTS ideation_sessions(id TEXT PRIMARY KEY, title TEXT, kind TEXT, created_at TEXT, turns INT,
    suggested INT, json TEXT);
CREATE TABLE IF NOT EXISTS ideation_results(id TEXT PRIMARY KEY, idea_id TEXT, version INT, outcome TEXT,
    statement TEXT, runs INT, created_at TEXT, json TEXT);
CREATE INDEX IF NOT EXISTS ideation_results_idea ON ideation_results(idea_id);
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


def _drop_session(con, session_id: str) -> None:
    con.execute("DELETE FROM ideation_sessions WHERE id = ?", (session_id,))
    con.execute("DELETE FROM nodes WHERE id = ? AND kind = 'session'", (session_id,))
    con.execute("DELETE FROM nodes_fts WHERE id = ? AND kind = 'session'", (session_id,))


def _insert_session(con, rel: str, fm: dict, notes: str) -> None:
    sid = fm["session_id"]
    data = json.dumps({**fm, "path": rel})
    con.execute("INSERT INTO ideation_sessions VALUES (?, ?, ?, ?, ?, ?, ?)",
                (sid, fm["title"], fm["kind"], fm["created_at"], len(fm["turns"]), len(fm["suggested"]), data))
    con.execute("INSERT OR REPLACE INTO nodes VALUES (?, 'session', ?, ?, NULL, ?)", (sid, fm["title"], fm["kind"], data))
    con.execute("INSERT INTO nodes_fts(id, kind, label, aliases, summary, claims, notes, discussion) "
                "VALUES (?, 'session', ?, '', ?, '', ?, '')",
                (sid, fm["title"], "\n".join(t["text"] for t in fm["turns"]), notes))


def _drop_result(con, result_id: str) -> None:
    con.execute("DELETE FROM ideation_results WHERE id = ?", (result_id,))
    con.execute("DELETE FROM nodes WHERE id = ? AND kind = 'result'", (result_id,))
    con.execute("DELETE FROM nodes_fts WHERE id = ? AND kind = 'result'", (result_id,))
    con.execute("DELETE FROM edges WHERE source_paper = ?", (SOURCE + result_id,))


def _result_label(statement: str) -> str:
    line = " ".join(statement.split())
    return line if len(line) <= 90 else line[:89].rstrip() + "…"


def _insert_result(con, rel: str, fm: dict, notes: str) -> None:
    rid = fm["result_id"]
    idea_id, version = results.parse_tests(fm["tests"])
    data = json.dumps({**fm, "path": rel})
    con.execute("INSERT INTO ideation_results VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (rid, idea_id, version, fm["outcome"], fm["statement"], len(fm["runs"]), fm["created_at"], data))
    con.execute("INSERT OR REPLACE INTO nodes VALUES (?, 'result', ?, ?, NULL, ?)",
                (rid, _result_label(fm["statement"]), fm["outcome"], data))
    con.execute("INSERT INTO nodes_fts(id, kind, label, aliases, summary, claims, notes, discussion) "
                "VALUES (?, 'result', ?, '', ?, '', ?, '')", (rid, _result_label(fm["statement"]), fm["statement"], notes))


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
        if model.link_layer(link) == LOCAL and _target_exists(con, link["idea"]):
            out.add((fm["idea_id"], link["idea"], link["relation"], None, None))
    for src in fm.get("sources") or []:
        if con.execute("SELECT 1 FROM nodes WHERE id = ? AND kind = 'session'", (src["session"],)).fetchone():
            out.add((fm["idea_id"], src["session"], "from-session", None, None))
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
    for r in con.execute("SELECT id, idea_id FROM ideation_results").fetchall():
        want = {(r["id"], r["idea_id"], "tests", None, None)} if con.execute(
            "SELECT 1 FROM nodes WHERE id = ? AND kind = 'idea'", (r["idea_id"],)).fetchone() else set()
        have = {(r["id"], d, rel, ev, loc) for d, rel, ev, loc in con.execute(
            "SELECT dst, relation, evidence, location FROM edges WHERE source_paper = ?", (SOURCE + r["id"],))}
        if want != have:
            con.execute("DELETE FROM edges WHERE source_paper = ?", (SOURCE + r["id"],))
            for src, dst, rel, ev, loc in sorted(want, key=str):
                con.execute("INSERT OR REPLACE INTO edges VALUES (?, ?, ?, ?, ?, ?)", (src, dst, rel, SOURCE + r["id"], ev, loc))
            changed = True
    return changed


def _sync_dir(kb, con, store, full: bool, directory: str, drop, insert, key: str, id_of, parse) -> bool:
    """Brings the rows of one record folder in line with its files; one savepoint per file."""
    from acadus_kb import extensions
    known = {r["path"]: r for r in con.execute("SELECT path, hash, node_id FROM files WHERE path LIKE ?", (f"{directory}/%",))}
    seen = set(store.list(directory))
    changed = False
    # Removals first: a file renamed to another path (same record id) must not have its new rows dropped by the
    # cleanup of its old path.
    for rel, old in known.items():
        if rel not in seen:
            drop(con, old["node_id"] or id_of(rel))
            con.execute("DELETE FROM files WHERE path = ?", (rel,))
            changed = True
    for rel in sorted(seen):
        old = known.get(rel)
        con.execute("SAVEPOINT record_file")
        try:
            text = kb.path(rel).read_text(encoding="utf-8")
            digest = hashlib.sha256(text.encode()).hexdigest()
            if old and old["hash"] == digest and not full:
                con.execute("RELEASE record_file")
                continue
            fm, sections = parse(text)
            rid = fm[key]
            if not isinstance(rid, str):
                raise ValueError(f"{key} is not text")
            if old and old["node_id"] != rid:
                drop(con, old["node_id"] or "")
            drop(con, rid)
            insert(con, rel, fm, sections.get("Notes", ""))
            con.execute("INSERT OR REPLACE INTO files(path, mtime_ns, size, hash, aux, node_id) VALUES (?, 0, 0, ?, '', ?)",
                        (rel, digest, rid))
            con.execute("RELEASE record_file")
            changed = True
        except Exception as e:      # one unreadable or malformed file must not stop the others; the validator names the cause
            con.execute("ROLLBACK TO record_file")
            con.execute("RELEASE record_file")
            extensions.report("ideation", f"{rel} is not indexed: {extensions.describe(e)}", kind="index", kb=kb)
            if old:
                drop(con, old["node_id"] or id_of(rel))
                con.execute("DELETE FROM files WHERE path = ?", (rel,))
                changed = True
    return changed


def update(kb, con, store, full: bool) -> bool:
    changed = _sync_dir(kb, con, store, full, DIR, _drop, _insert, "idea_id", model.id_of, model.parse)
    changed = _sync_dir(kb, con, store, full, sessions.DIR, _drop_session, _insert_session, "session_id",
                        sessions.id_of, sessions.parse) or changed
    changed = _sync_dir(kb, con, store, full, results.DIR, _drop_result, _insert_result, "result_id", results.id_of,
                        results.parse) or changed
    return _sync_edges(con) or changed


INDEX = IndexHook(version="4", schema_sql=SCHEMA_SQL, update=update)
