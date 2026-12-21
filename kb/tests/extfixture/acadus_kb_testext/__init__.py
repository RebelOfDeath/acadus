"""A small extension used by the tests: memos, records of one kind that live in `memos/`, show up in the
index as nodes of kind `memo` with an edge to a concept, and have two tools, a proposal kind, a check, a CLI
command, a sync hook, and a model stage. It also has two JSON routes, a page script, jobs, a server table with
two migrations. It touches every seam of acadus_kb.extensions."""
import hashlib
import json
from dataclasses import replace

import jsonschema

from acadus_kb.apply import Obsolete
import sqlalchemy as sa

from acadus_kb.extensions import Extension, IndexHook, JobKind, ProposalKind, Stage
from acadus_kb.kb import KBError, Store
from acadus_kb.markdown import join_doc, split_doc
from acadus_kb.tools import ext_tool
from acadus_kb.web import WebRoute

INDEXED: list[dict] = []        # what the after_index hook saw, for the tests
UPDATES: list[bool] = []        # the `full` flag of each IndexHook.update call

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS testext_memos(id TEXT PRIMARY KEY, title TEXT, status TEXT, concept TEXT);
CREATE INDEX IF NOT EXISTS testext_memos_concept ON testext_memos(concept);
"""


def _memo_id_of(rel: str) -> str:
    return rel.rsplit("/", 1)[-1][:-3]


def _update_index(kb, con, store, full: bool) -> bool:
    UPDATES.append(full)
    known = {r["path"]: r["hash"] for r in con.execute("SELECT path, hash FROM files WHERE path LIKE 'memos/%'")}
    seen, changed = set(), False
    for rel in store.list("memos"):
        seen.add(rel)
        text = kb.path(rel).read_text(encoding="utf-8")
        digest = hashlib.sha256(text.encode()).hexdigest()
        if known.get(rel) == digest and not full:
            continue
        try:
            fm, body = split_doc(text)
        except ValueError:
            continue
        mid = fm.get("memo_id", _memo_id_of(rel))
        _drop(con, mid)
        con.execute("INSERT INTO testext_memos VALUES (?, ?, ?, ?)", (mid, fm.get("title"), fm.get("status"), fm.get("concept")))
        con.execute("INSERT OR REPLACE INTO nodes VALUES (?, 'memo', ?, ?, NULL, ?)",
                    (mid, fm.get("title"), fm.get("status"), json.dumps({**fm, "path": rel})))
        con.execute("INSERT INTO nodes_fts(id, kind, label, aliases, summary, claims, notes, discussion) "
                    "VALUES (?, 'memo', ?, '', ?, '', '', '')", (mid, fm.get("title") or "", body))
        if fm.get("concept"):
            con.execute("INSERT OR REPLACE INTO edges VALUES (?, ?, 'discusses', ?, ?, NULL)",
                        (mid, fm["concept"], f"testext:{mid}", body.strip()[:200] or None))
        con.execute("INSERT OR REPLACE INTO files(path, mtime_ns, size, hash, aux, node_id) VALUES (?, 0, 0, ?, '', ?)", (rel, digest, mid))
        changed = True
    for rel, _ in known.items():
        if rel not in seen:
            mid = _memo_id_of(rel)
            _drop(con, mid)
            con.execute("DELETE FROM files WHERE path = ?", (rel,))
            changed = True
    return changed


def _drop(con, mid: str) -> None:
    con.execute("DELETE FROM testext_memos WHERE id = ?", (mid,))
    con.execute("DELETE FROM nodes WHERE id = ? AND kind = 'memo'", (mid,))
    con.execute("DELETE FROM nodes_fts WHERE id = ? AND kind = 'memo'", (mid,))
    con.execute("DELETE FROM edges WHERE source_paper = ?", (f"testext:{mid}",))


# Validator ------------------------------------------------------------------------------

def check(kb, store, changed, schemas) -> list[str]:
    errors = []
    concepts = {e["slug"] for e in store.registry("concept")}
    for rel in store.list("memos"):
        if changed is not None and rel not in changed:
            continue
        try:
            fm, _ = split_doc(store.read(rel))
        except ValueError as e:
            errors.append(f"{rel}: {e}")
            continue
        try:
            jsonschema.validate(fm, schemas["memo"])
        except jsonschema.ValidationError as e:
            errors.append(f"{rel}: {e.message}")
            continue
        if _memo_id_of(rel) != fm["memo_id"]:
            errors.append(f"{rel}: file name does not match memo_id {fm['memo_id']!r}")
        if fm["concept"] not in concepts:
            errors.append(f"{rel}: concept {fm['concept']!r} is not in the registry")
    return errors


# Tools ----------------------------------------------------------------------------------

@ext_tool("List the memos, optionally only those with one status.")
def memo_list(kb, ctx, status: str | None = None) -> dict:
    out = []
    store = Store(kb)
    for rel in store.list("memos"):
        fm, _ = split_doc(store.read(rel))
        if status is None or fm.get("status") == status:
            out.append({"id": fm["memo_id"], "title": fm["title"], "status": fm["status"], "concept": fm["concept"]})
    return {"memos": out}


@ext_tool("Write a memo about a concept.", writes=True, min_role="contributor")
def memo_add(kb, ctx, id: str, label: str, concept: str, text: str = "") -> dict:   # not `title`: tools._tidy drops that key
    from acadus_kb.kb import Lock
    from acadus_kb.validate import Validator
    with Lock(kb, "memo_add"):
        store = Store(kb)
        store.write(f"memos/{id}.md", join_doc({"memo_id": id, "title": label, "status": "open", "concept": concept}, text + "\n"))
        res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {"status": "failure", "errors": res["errors"]}
    return {"status": "success", "id": id}


# Proposals ------------------------------------------------------------------------------

def _retire(ctx, patch, data) -> dict:
    rel = f"memos/{patch['memo']}.md"
    if not ctx.store.exists(rel):
        raise Obsolete(f"memo {patch['memo']!r} no longer exists")
    fm, body = split_doc(ctx.store.read(rel))
    ctx.store.write(rel, join_doc({**fm, "status": "retired"}, body))
    return {"retired": patch["memo"]}


def _purge(ctx, patch, data) -> dict:
    ctx.store.delete(f"memos/{patch['memo']}.md")
    return {"purged": patch["memo"]}


# Web, server --------------------------------------------------------------------------------

def _web_list(env, request, body) -> dict:
    return memo_list.handler(env.kb, None, status=request.query_params.get("status"))


def _web_add(env, request, body) -> dict:
    return memo_add.handler(env.kb, None, body["id"], body["label"], body["concept"], body.get("text", ""))


def _server_tables(md) -> None:
    sa.Table("x_testext_notes", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="CASCADE"), nullable=False),
             sa.Column("body", sa.Text, nullable=False))


def _m1(con) -> None:
    md = sa.MetaData()
    sa.Table("kbs", md, sa.Column("id", sa.Integer, primary_key=True))
    sa.Table("x_testext_notes", md,
             sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
             sa.Column("kb_id", sa.Integer, sa.ForeignKey("kbs.id", ondelete="CASCADE"), nullable=False),
             sa.Column("body", sa.Text, nullable=False))
    md.tables["x_testext_notes"].create(con)


def _m2(con) -> None:
    con.exec_driver_sql("CREATE INDEX x_testext_notes_kb ON x_testext_notes (kb_id)")


def _job_add(args: dict) -> list[str]:
    return ["testext", "list"]


# CLI, hooks, node kinds ------------------------------------------------------------------

def _cli(sub) -> None:
    def run(args):
        from acadus_kb.cli import _kb
        return {"status": "success", **memo_list.handler(_kb(args), None)}
    s = sub.add_parser("list", help="list memos")
    s.set_defaults(func=run)


def _after_sync(kb, summary, log):
    return {"memos": len(Store(kb).list("memos"))}


def _after_index(kb, result):
    INDEXED.append(dict(result))


def _get_memo(kb, node_id, user):
    rel = f"memos/{node_id}.md"
    text = Store(kb).read(rel)
    if text is None:
        raise KBError(f"no memo {node_id!r}")
    fm, body = split_doc(text)
    return {"kind": "memo", "id": node_id, "path": rel, "frontmatter": fm, "sections": {"Body": body.strip()}, "markdown": text}


EXTENSION = Extension(
    name="testext",
    version="0.1.0",
    requires=">=3.0,<4",
    description="Memos for the tests",
    record_dirs=("memos",),
    schemas=("memo", "reply"),
    schema_package="acadus_kb_testext",
    defaults={"greeting": "hello", "model": ""},
    validators=(check,),
    index=IndexHook(version="1", schema_sql=SCHEMA_SQL, update=_update_index),
    tools=(memo_list, memo_add),
    ask_tools=("memo_list",),
    mcp_instructions="The testext extension adds memos: records about a concept, readable as kb://memos/<id>.md.",
    proposal_kinds={
        "testext-retire": ProposalKind(("memo",), _retire, agent_may_file=True),
        "testext-purge": ProposalKind(("memo",), _purge, agent_may_file=False),
    },
    cli=_cli,
    hooks={"after_sync": _after_sync, "after_index": _after_index},
    stages={"reply": Stage("model", "effort", "model_synth", "effort_synth", code_version="7")},
    node_kinds={"memo": _get_memo},
    node_kind_of=lambda node_id: "memo" if node_id.startswith("memo-") else None,
    web_routes=(WebRoute("/memos", fn=_web_list, role="reader"),
                WebRoute("/memos", fn=_web_add, method="POST", role="contributor")),
    web_assets_package="acadus_kb_testext.web",
    web_scripts=("testext.js",),
    nav=(("memos", "Memos"),),
    jobs={"list": JobKind(_job_add, frozenset(), "contributor"), "check": JobKind(lambda a: ["testext", "list"], frozenset({"status"}))},
    private_dirs=(),
)

# The same with its server table and the migrations that create it, which must agree: a migration may create only
# what `server_tables` declares. Kept apart because the table name is the extension's own, so a copy under another
# name (several tests make one) would be refused for it.
WITH_TABLES = replace(EXTENSION, server_tables=_server_tables, migrations=((1, _m1), (2, _m2)))
