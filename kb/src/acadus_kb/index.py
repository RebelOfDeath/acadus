"""The index: one SQLite file, a pure function of the
record files plus the text and reference caches. Never committed; rebuilt
by `reindex`, updated incrementally by every sync and every read command."""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from .markdown import split_doc, split_sections
from .render import CHALLENGE_SECTIONS, CONCEPT_SECTIONS, synthesis_block, split_paper_body
from .textsections import chunks
from .util import normalize_label, sha256_bytes, slugify

INDEX_SCHEMA_VERSION = "3"

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, mtime_ns INT, size INT, hash TEXT, aux TEXT, node_id TEXT);
CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY, kind TEXT, label TEXT, status TEXT, year INT, json TEXT);
CREATE INDEX IF NOT EXISTS nodes_kind ON nodes(kind);
CREATE TABLE IF NOT EXISTS edges(src TEXT, dst TEXT, relation TEXT, source_paper TEXT,
    evidence TEXT, location TEXT, PRIMARY KEY (src, dst, relation, source_paper));
CREATE INDEX IF NOT EXISTS edges_dst ON edges(dst);
CREATE INDEX IF NOT EXISTS edges_source ON edges(source_paper);
CREATE INDEX IF NOT EXISTS edges_relation ON edges(relation);
CREATE TABLE IF NOT EXISTS claims(id TEXT PRIMARY KEY, paper_id TEXT, kind TEXT, text TEXT, strength TEXT,
    evidence TEXT, location TEXT, superseded INT);
CREATE INDEX IF NOT EXISTS claims_paper ON claims(paper_id);
CREATE TABLE IF NOT EXISTS authors(id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE IF NOT EXISTS paper_authors(paper_id TEXT, author_id TEXT, position INT, PRIMARY KEY (paper_id, position));
CREATE INDEX IF NOT EXISTS paper_authors_author ON paper_authors(author_id);
CREATE TABLE IF NOT EXISTS venues(id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE IF NOT EXISTS external_refs(paper_id TEXT, ref_doi TEXT, ref_arxiv TEXT, ref_title TEXT, ref_year INT,
    relation TEXT, evidence TEXT, resolved_paper_id TEXT);
CREATE INDEX IF NOT EXISTS external_refs_paper ON external_refs(paper_id);
CREATE INDEX IF NOT EXISTS external_refs_doi ON external_refs(ref_doi);
CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY, paper_id TEXT, section TEXT, text TEXT);
CREATE INDEX IF NOT EXISTS chunks_paper ON chunks(paper_id);
CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
    id UNINDEXED, kind UNINDEXED, label, aliases, summary, claims, notes, discussion,
    tokenize = 'porter unicode61');
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
    text, section UNINDEXED, paper_id UNINDEXED, content = 'chunks', content_rowid = 'id',
    tokenize = 'porter unicode61');
"""


def connect(kb, readonly: bool = False) -> sqlite3.Connection:
    path = kb.index_path
    if readonly:
        con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        con = sqlite3.connect(path)
        con.execute("PRAGMA journal_mode = WAL")
    con.row_factory = sqlite3.Row
    return con


def _file_stat(p: Path) -> tuple[int, int]:
    st = p.stat()
    return st.st_mtime_ns, st.st_size


def _aux_for_paper(kb, fm: dict) -> str:
    """Hash inputs outside the paper file that its rows depend on: the
    cached text (chunks) and the cached reference list (external_refs)."""
    th = (fm.get("extraction") or {}).get("text_hash") or ""
    refs = kb.refs_cache / f"{fm['paper_id']}.json"
    rh = ""
    if refs.exists():
        st = refs.stat()
        rh = f"{st.st_mtime_ns}:{st.st_size}"
    return f"{th}|{rh}|{int(bool(kb.config.get('index.fulltext')))}"


def _delete_paper_rows(con, pid: str) -> None:
    con.execute("DELETE FROM nodes WHERE id = ?", (pid,))
    con.execute("DELETE FROM edges WHERE source_paper = ?", (pid,))
    con.execute("DELETE FROM claims WHERE paper_id = ?", (pid,))
    con.execute("DELETE FROM paper_authors WHERE paper_id = ?", (pid,))
    con.execute("DELETE FROM external_refs WHERE paper_id = ?", (pid,))
    con.execute("DELETE FROM nodes_fts WHERE id = ? OR id LIKE ?", (pid, pid + "#%"))
    rows = con.execute("SELECT id, text, section, paper_id FROM chunks WHERE paper_id = ?", (pid,)).fetchall()
    for r in rows:
        con.execute("INSERT INTO chunks_fts(chunks_fts, rowid, text, section, paper_id) VALUES ('delete', ?, ?, ?, ?)",
                    (r["id"], r["text"], r["section"], r["paper_id"]))
    con.execute("DELETE FROM chunks WHERE paper_id = ?", (pid,))


def _insert_paper(kb, con, rel: str, fm: dict, body: str) -> None:
    from .acquire import load_text
    pid = fm["paper_id"]
    sections = split_paper_body(body)
    venue_id = slugify(fm["venue"]) if fm.get("venue") else None
    node = {**fm, "path": rel, "venue_id": venue_id}
    con.execute("INSERT OR REPLACE INTO nodes VALUES (?, 'paper', ?, ?, ?, ?)",
                (pid, fm.get("title"), (fm.get("reading") or {}).get("status"), fm.get("year"), json.dumps(node)))
    if venue_id:
        con.execute("INSERT OR IGNORE INTO venues VALUES (?, ?)", (venue_id, fm["venue"]))
    for i, name in enumerate(dict.fromkeys(fm.get("authors") or [])):
        aid = slugify(name)
        con.execute("INSERT OR IGNORE INTO authors VALUES (?, ?)", (aid, name))
        con.execute("INSERT OR REPLACE INTO paper_authors VALUES (?, ?, ?)", (pid, aid, i))

    def edge(src, dst, relation, evidence=None, location=None):
        con.execute("INSERT OR REPLACE INTO edges VALUES (?, ?, ?, ?, ?, ?)", (src, dst, relation, pid, evidence, location))

    for c in fm.get("concepts") or []:
        edge(pid, c["slug"], c["relation"], c.get("evidence"), c.get("location"))
    for c in fm.get("challenges") or []:
        edge(pid, c["slug"], c["stance"], c.get("evidence"), c.get("location"))
    for r in fm.get("related_work") or []:
        edge(pid, r["paper_id"], r["relation"], r.get("evidence"), r.get("location"))
    for cited in fm.get("cites") or []:
        edge(pid, cited, "cites")
    for link in fm.get("claim_links") or []:
        edge(link["src"], link["dst"], link["relation"], link.get("rationale"))
    claim_texts = []
    for c in fm.get("claims") or []:
        con.execute("INSERT OR REPLACE INTO claims VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (c["id"], pid, c["kind"], c["text"], c["strength"], c.get("evidence"), c.get("location"),
                     int(bool(c.get("superseded")))))
        if not c.get("superseded"):
            claim_texts.append(c["text"])
            con.execute("INSERT INTO nodes_fts(id, kind, label, aliases, summary, claims, notes, discussion) "
                        "VALUES (?, 'claim', ?, '', ?, '', '', '')", (c["id"], c["text"], c.get("evidence") or ""))
    summary = "\n\n".join(filter(None, [sections.get("Summary"), sections.get("Method"), sections.get("Conclusions"),
                                         fm.get("abstract")]))
    con.execute("INSERT INTO nodes_fts(id, kind, label, aliases, summary, claims, notes, discussion) VALUES (?, 'paper', ?, ?, ?, ?, ?, '')",
                (pid, fm.get("title") or "", " ; ".join(fm.get("authors") or []), summary, "\n".join(claim_texts),
                 sections.get("Notes", "")))
    # External references: the cached reference list plus unresolved typed mentions.
    refs_file = kb.refs_cache / f"{pid}.json"
    if refs_file.exists():
        try:
            refs = json.loads(refs_file.read_text(encoding="utf-8"))
        except ValueError:
            refs = {}
        for r in refs.get("refs", []):
            con.execute("INSERT INTO external_refs VALUES (?, ?, ?, ?, ?, 'cites', NULL, ?)",
                        (pid, r.get("doi"), r.get("arxiv"), r.get("title"), r.get("year"), r.get("resolved_paper_id")))
    resolved = {(r["relation"], r.get("evidence")) for r in fm.get("related_work") or []}
    for m in fm.get("mentions") or []:
        if (m["relation"], m.get("evidence")) in resolved:
            continue
        con.execute("INSERT INTO external_refs VALUES (?, ?, ?, ?, NULL, ?, ?, NULL)",
                    (pid, m.get("doi"), m.get("arxiv"), m.get("title") or m.get("citation_text"), m["relation"], m.get("evidence")))
    if kb.config.get("index.fulltext"):
        text = load_text(kb, fm)
        if text:
            for section, chunk in chunks(text, int(kb.config.get("index.chunk_chars") or 2000)):
                cur = con.execute("INSERT INTO chunks(paper_id, section, text) VALUES (?, ?, ?)", (pid, section, chunk))
                con.execute("INSERT INTO chunks_fts(rowid, text, section, paper_id) VALUES (?, ?, ?, ?)",
                            (cur.lastrowid, chunk, section, pid))


def _rebuild_vocabulary(kb, con, store) -> None:
    con.execute("DELETE FROM nodes WHERE kind IN ('concept', 'challenge')")
    con.execute("DELETE FROM edges WHERE source_paper = ''")
    con.execute("DELETE FROM nodes_fts WHERE kind IN ('concept', 'challenge')")
    for kind, sections in (("concept", CONCEPT_SECTIONS), ("challenge", CHALLENGE_SECTIONS)):
        registry = {e["slug"]: e for e in store.registry(kind)}
        folder = f"{kind}s"
        for rel in store.list(folder):
            try:
                fm, body = store.doc(rel)
            except ValueError:
                continue
            slug = fm.get("slug") or Path(rel).stem
            entry = registry.get(slug, {})
            node = {**entry, **fm, "path": rel}
            con.execute("INSERT OR REPLACE INTO nodes VALUES (?, ?, ?, ?, NULL, ?)",
                        (slug, kind, fm.get("label"), fm.get("status") if kind == "challenge" else ("stub" if fm.get("stub") else None),
                         json.dumps(node)))
            if fm.get("stub"):
                continue
            text = store.read(rel)
            secs = split_sections(body, sections, tail="Discussion")
            lead = secs.get("What it is") if kind == "concept" else secs.get("Statement")
            summary = "\n\n".join(filter(None, [lead, synthesis_block(text)]))
            con.execute("INSERT INTO nodes_fts(id, kind, label, aliases, summary, claims, notes, discussion) "
                        "VALUES (?, ?, ?, ?, ?, '', '', ?)",
                        (slug, kind, fm.get("label") or "", " ; ".join(entry.get("aliases") or fm.get("aliases") or []),
                         summary, secs.get("Discussion", "")))
            if kind == "concept":
                for parent in entry.get("parents") or []:
                    con.execute("INSERT OR REPLACE INTO edges VALUES (?, ?, 'parent-of', '', NULL, NULL)", (parent, slug))
                for rel_slug in entry.get("related") or []:
                    con.execute("INSERT OR REPLACE INTO edges VALUES (?, ?, 'related-to', '', NULL, NULL)", (slug, rel_slug))
            else:
                for about in entry.get("about") or fm.get("about") or []:
                    con.execute("INSERT OR REPLACE INTO edges VALUES (?, ?, 'about', '', NULL, NULL)", (slug, about))
            if fm.get("redirect_to"):
                con.execute("INSERT OR REPLACE INTO edges VALUES (?, ?, 'redirects-to', '', NULL, NULL)", (slug, fm["redirect_to"]))


def _vocab_fingerprint(kb, store) -> str:
    parts = []
    for rel in store.list("registry", ".json") + store.list("concepts") + store.list("challenges"):
        p = kb.path(rel)
        if p.exists():
            st = p.stat()
            parts.append(f"{rel}:{st.st_mtime_ns}:{st.st_size}")
    return sha256_bytes("\n".join(parts).encode())


def _meta(con, key: str) -> str | None:
    row = con.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row[0] if row else None


def _set_meta(con, key: str, value: str) -> None:
    con.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (key, value))


def _write_files_hash(con) -> None:
    files_hash = sha256_bytes("\n".join(f"{r['path']}:{r['hash']}" for r in con.execute("SELECT path, hash FROM files ORDER BY path")).encode())
    con.execute("INSERT OR REPLACE INTO meta VALUES ('files_hash', ?)", (files_hash,))


def _drop_extension(con, name: str) -> None:
    """Removes what an extension left in the index: the rows of its node
    kinds, its edges (`source_paper` starting `<name>:`), its file rows, its
    tables, and its meta keys. What it owned is read from `meta`, since the
    extension may no longer be installed."""
    owned = json.loads(_meta(con, f"ext:{name}:owned") or "{}")
    kinds = owned.get("kinds") or []
    marks = ",".join("?" * len(kinds))
    if kinds:
        con.execute(f"DELETE FROM nodes WHERE kind IN ({marks})", kinds)
        con.execute(f"DELETE FROM nodes_fts WHERE kind IN ({marks})", kinds)
    con.execute("DELETE FROM edges WHERE substr(source_paper, 1, ?) = ?", (len(name) + 1, f"{name}:"))
    for d in owned.get("dirs") or []:
        con.execute("DELETE FROM files WHERE substr(path, 1, ?) = ?", (len(d) + 1, f"{d}/"))
    for table in owned.get("tables") or []:
        con.execute(f'DROP TABLE IF EXISTS "{table}"')
    con.execute("DELETE FROM meta WHERE key IN (?, ?)", (f"ext:{name}:schema_version", f"ext:{name}:owned"))


def _sync_extensions(kb, con, store, full: bool) -> bool:
    """Runs the index hooks of the enabled extensions inside the index's
    transaction and returns whether any of them changed a row.

    The set of enabled extensions is recorded in `meta['extensions']`. When it
    changes, an extension that left has its rows dropped and one that joined
    is built from scratch. An extension whose `IndexHook.version` differs from
    the recorded `ext:<name>:schema_version` is rebuilt, and only its rows.
    A KB that enables nothing and never did writes no `meta` row for any of this."""
    from . import extensions
    exts = [e for e in extensions.enabled(kb) if e.index is not None]
    if hidden := extensions.private_dirs(kb):
        store = extensions.HiddenStore(store, hidden)       # nothing in a private folder may reach a row
    last = _meta(con, "extensions")
    if not exts and last is None:
        return False
    before = [n for n in (last or "").split(",") if n]
    changed = False
    for name in before:
        if name not in {e.name for e in exts}:
            _drop_extension(con, name)
            changed = True
    ok = []
    for n, ext in enumerate(exts):
        # Each extension works under its own savepoint: one that raises is rolled back alone, reported, and
        # left out of the recorded set, so the core's work in this transaction and the other extensions stand.
        con.execute(f"SAVEPOINT ext_{n}")
        try:
            changed |= _sync_one(kb, con, store, ext, full, ext.name in before)
            con.execute(f"RELEASE ext_{n}")
            ok.append(ext)
        except Exception as e:
            con.execute(f"ROLLBACK TO ext_{n}")
            con.execute(f"RELEASE ext_{n}")
            extensions.report(ext.name, f"the index hook raised {extensions.describe(e)}", kind="index", kb=kb)
    # An extension that failed this time but has rows from before stays in the set, so its rows are not orphaned.
    sig = extensions.signature(ok + [e for e in exts if e.name in before and e not in ok])
    if ok:
        _set_meta(con, "extensions", sig)
    else:
        con.execute("DELETE FROM meta WHERE key = 'extensions'")
    return changed or sig != (last or "")


def _sync_one(kb, con, store, ext, full: bool, known: bool) -> bool:
    from . import extensions
    hook = ext.index
    for stmt in extensions.index_statements(hook.schema_sql):
        con.execute(stmt)
    if full or not known or _meta(con, f"ext:{ext.name}:schema_version") != hook.version:
        if known:
            _drop_rows(con, ext)
        hook.update(kb, con, store, True)
        _set_meta(con, f"ext:{ext.name}:schema_version", hook.version)
        _set_meta(con, f"ext:{ext.name}:owned", json.dumps(
            {"kinds": sorted(ext.node_kinds), "dirs": list(ext.record_dirs), "tables": extensions.index_tables(ext)}))
        return True
    return bool(hook.update(kb, con, store, False))


def _drop_rows(con, ext) -> None:
    """The rows an extension owns, kept for a rebuild (its tables stay)."""
    kinds = sorted(ext.node_kinds)
    if kinds:
        marks = ",".join("?" * len(kinds))
        con.execute(f"DELETE FROM nodes WHERE kind IN ({marks})", kinds)
        con.execute(f"DELETE FROM nodes_fts WHERE kind IN ({marks})", kinds)
    con.execute("DELETE FROM edges WHERE substr(source_paper, 1, ?) = ?", (len(ext.name) + 1, f"{ext.name}:"))
    for d in ext.record_dirs:
        con.execute("DELETE FROM files WHERE substr(path, 1, ?) = ?", (len(d) + 1, f"{d}/"))
    from . import extensions
    for table in extensions.index_tables(ext):
        con.execute(f'DELETE FROM "{table}"')


def update(kb, store=None, full: bool = False) -> dict:
    """Brings the index in line with the files. A paper's rows are rebuilt
    only when its file or its cached text or references changed; when no
    file changed at all, nothing is written. After an update that changed
    anything, the enabled extensions' `after_index` hooks run (with the KB and
    the counts this returns); they run outside the transaction and must not
    write records, since read commands call this too."""
    result, changed = _update(kb, store, full)
    if changed:
        from . import extensions
        extensions.run_hook(kb, "after_index", result)
    return result


def _update(kb, store=None, full: bool = False) -> tuple[dict, bool]:
    from .kb import Store
    store = store or Store(kb)
    if full and kb.index_path.exists():
        for suffix in ("", "-wal", "-shm"):
            Path(str(kb.index_path) + suffix).unlink(missing_ok=True)
    con = connect(kb)
    try:
        con.executescript(SCHEMA)
        row = con.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone()
        if row and row[0] != INDEX_SCHEMA_VERSION:
            con.close()
            return _update(kb, store, full=True)
        known = {r["path"]: r for r in con.execute("SELECT * FROM files")}
        seen, updated, removed, touched = set(), 0, 0, False
        # In a new index only a paper that this run inserted has rows. Looking for others reads the whole text index.
        empty = con.execute("SELECT 1 FROM nodes LIMIT 1").fetchone() is None and not known
        inserted: set[str] = set()
        con.execute("BEGIN")
        for rel in store.list("papers"):
            seen.add(rel)
            p = kb.path(rel)
            mtime, size = _file_stat(p)
            old = known.get(rel)
            if old and old["mtime_ns"] == mtime and old["size"] == size and not full:
                fm = json.loads(con.execute("SELECT json FROM nodes WHERE id = ?", (old["node_id"],)).fetchone()["json"]) \
                    if con.execute("SELECT 1 FROM nodes WHERE id = ?", (old["node_id"],)).fetchone() else None
                if fm is not None and _aux_for_paper(kb, fm) == old["aux"]:
                    continue
            data = p.read_bytes()
            fhash = sha256_bytes(data)
            try:
                fm, body = split_doc(data.decode("utf-8"))
            except ValueError:
                continue
            aux = _aux_for_paper(kb, fm)
            if old and old["hash"] == fhash and old["aux"] == aux and not full:
                con.execute("UPDATE files SET mtime_ns = ?, size = ? WHERE path = ?", (mtime, size, rel))
                touched = True
                continue
            if old and old["node_id"]:
                _delete_paper_rows(con, old["node_id"])
            if not empty or fm["paper_id"] in inserted:
                _delete_paper_rows(con, fm["paper_id"])
            _insert_paper(kb, con, rel, fm, body)
            inserted.add(fm["paper_id"])
            con.execute("INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?, ?, ?)", (rel, mtime, size, fhash, aux, fm["paper_id"]))
            updated += 1
        for rel, old in known.items():
            if rel.startswith("papers/") and rel not in seen:
                _delete_paper_rows(con, old["node_id"])
                con.execute("DELETE FROM files WHERE path = ?", (rel,))
                removed += 1
        vocab_fp = _vocab_fingerprint(kb, store)
        last_fp = con.execute("SELECT value FROM meta WHERE key = 'vocab_fp'").fetchone()
        if not (updated or removed or full) and last_fp and last_fp[0] == vocab_fp:
            ext_changed = _sync_extensions(kb, con, store, False)
            if ext_changed:
                _write_files_hash(con)
            con.commit() if touched or ext_changed else con.rollback()
            counts = {k: con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for k, t in
                      (("nodes", "nodes"), ("edges", "edges"), ("claims", "claims"), ("chunks", "chunks"))}
            return {"updated_papers": 0, "removed_papers": 0, **counts}, ext_changed
        # Resolve external references to in-KB papers by DOI and arXiv id.
        con.execute("UPDATE external_refs SET resolved_paper_id = NULL WHERE resolved_paper_id NOT IN "
                    "(SELECT id FROM nodes WHERE kind = 'paper')")
        _resolve_external_refs(con)
        _rebuild_vocabulary(kb, con, store)
        con.execute("DELETE FROM authors WHERE id NOT IN (SELECT author_id FROM paper_authors)")
        con.execute("DELETE FROM venues WHERE id NOT IN (SELECT json_extract(json, '$.venue_id') FROM nodes WHERE kind = 'paper' AND json_extract(json, '$.venue_id') IS NOT NULL)")
        _sync_extensions(kb, con, store, full)
        con.execute("INSERT OR REPLACE INTO meta VALUES ('schema_version', ?)", (INDEX_SCHEMA_VERSION,))
        con.execute("INSERT OR REPLACE INTO meta VALUES ('vocab_fp', ?)", (vocab_fp,))
        _write_files_hash(con)
        con.commit()
        counts = {k: con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for k, t in
                  (("nodes", "nodes"), ("edges", "edges"), ("claims", "claims"), ("chunks", "chunks"))}
        return {"updated_papers": updated, "removed_papers": removed, **counts}, True
    finally:
        con.close()


def _resolve_external_refs(con) -> None:
    """Points each unresolved reference at the first paper, in the order of `nodes`, that has its DOI or its arXiv id.
    The ids are taken out of the papers' JSON once, into a table with indexes, since a knowledge base has many more
    references than papers."""
    con.execute("CREATE TEMP TABLE IF NOT EXISTS paper_ids(place INTEGER PRIMARY KEY, id TEXT, doi TEXT, arxiv TEXT)")
    con.execute("CREATE INDEX IF NOT EXISTS temp.paper_ids_doi ON paper_ids(doi)")
    con.execute("CREATE INDEX IF NOT EXISTS temp.paper_ids_arxiv ON paper_ids(arxiv)")
    con.execute("DELETE FROM temp.paper_ids")
    con.execute("""INSERT INTO temp.paper_ids SELECT rowid, id, lower(json_extract(json, '$.source_ids.doi')),
        json_extract(json, '$.source_ids.arxiv') FROM nodes WHERE kind = 'paper'""")
    con.execute("""UPDATE external_refs SET resolved_paper_id = (
        SELECT id FROM temp.paper_ids WHERE place = (SELECT min(place) FROM (
            SELECT min(place) AS place FROM temp.paper_ids WHERE doi = lower(external_refs.ref_doi)
            UNION ALL SELECT min(place) FROM temp.paper_ids WHERE arxiv = external_refs.ref_arxiv)))
        WHERE resolved_paper_id IS NULL""")


def ensure(kb) -> None:
    """Called by read commands so the index is never behind the files. When
    a running sync holds the write lock, readers use the index as it stands;
    that sync brings it up to date when it finishes."""
    try:
        update(kb)
    except sqlite3.OperationalError as e:
        if "locked" not in str(e):
            raise


def open_read(kb) -> sqlite3.Connection:
    ensure(kb)
    return connect(kb, readonly=True)


def registry_terms(kb) -> list[list[str]]:
    """Each registry entry's label and aliases, for query alias expansion."""
    from .kb import Store
    store = Store(kb)
    groups = []
    for kind in ("concept", "challenge"):
        for e in store.registry(kind):
            terms = [t for t in dict.fromkeys([e["label"], *(e.get("aliases") or [])]) if normalize_label(t)]
            if terms:
                groups.append(terms)
    return groups
