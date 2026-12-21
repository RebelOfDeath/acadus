"""Extensions on the org server: routes under /kb/<slug>/api/x/<ext>/ with a role each, assets, the page, 404 on a
KB that does not enable the extension, hosted MCP tools, per-extension migrations and tables, backup and restore,
job kinds, and private record folders. A KB that enables nothing answers exactly as it does without the extension
installed. Runs on SQLite and Postgres."""
import contextlib
import json
import shutil
import sys
import tarfile
import textwrap
from dataclasses import replace
from types import SimpleNamespace
from pathlib import Path

import pytest
from server_support import build_org, git, make_cfg, open_db, sa
from test_golden_personal import golden_kb  # noqa: F401
from test_server_web import ALICE, BOB, CAROL, DAVE, ERIN, hosted_org, mcp_call, mcp_post, mcp_session, mcp_tools

FIXTURE_DIR = Path(__file__).parent / "extfixture"
sys.path.insert(0, str(FIXTURE_DIR))

import acadus_kb_testext as testext  # noqa: E402

from acadus_kb import extensions, web  # noqa: E402
from acadus_kb.kb import KB, KBError  # noqa: E402
from acadus_kb.server import backup as B, db as D, jobs as J, kbweb  # noqa: E402
from acadus_kb.web import WebRoute  # noqa: E402

EXT = testext.WITH_TABLES
CONCEPT = "pull-request-triage"


@pytest.fixture(autouse=True)
def fresh_extensions():
    extensions._reset_for_tests()
    yield
    extensions._reset_for_tests()


def enable(o, slug="hall", names=("testext",)):
    cfg = o.folder(slug) / "acadus-kb.toml"
    text = "\n".join(line for line in cfg.read_text().splitlines() if not line.startswith("enabled =") and line != "[extensions]")
    cfg.write_text(text + f'\n[extensions]\nenabled = {json.dumps(list(names))}\n' if names else text + "\n")


@pytest.fixture
def x(org, golden_kb):  # noqa: F811
    """The org server with the test extension installed; `hall` enables it and `other` does not."""
    with extensions.registered(EXT):
        o = build_org_with(org, golden_kb)
        yield o


def build_org_with(org, golden):
    """`org` was built before the extension was installed; build the routes again, on the same database."""
    from acadus_kb.server.app import build_app
    from server_support import Org
    o = Org(org.cfg, build_app(org.cfg))
    hosted_org(o, golden)
    enable(o)
    return o


MEMO = {"id": "memo-s", "label": "Over the server", "concept": CONCEPT, "text": "Body."}


# Routes and roles -------------------------------------------------------------------------------

def test_every_extension_route_has_a_role_and_none_is_left_unguarded(x):
    for r in x.app.routes:
        assert getattr(r.endpoint, "acadus_level", None) not in (None, "MISSING"), r.path
    wrs = [wr for e in extensions.installed().values() for wr in web.ext_routes(e)]
    assert wrs and set(kbweb.ext_role_entries(wrs)) == {(wr.method, wr.path) for wr in wrs}
    assert kbweb.ext_role_entries(wrs)[("POST", "/api/x/testext/memos")] == "contributor"
    paths = {r.path for r in x.app.routes}
    assert {"/kb/{slug}/api/x/testext/memos", "/kb/{slug}/x/{ext}/{name}"} <= paths


def test_roles_decide_who_may_read_and_who_may_write(x):
    url = "/kb/hall/api/x/testext/memos"
    assert x.as_user(BOB).get(url).json() == {"memos": []}                  # reader
    assert x.as_user(BOB).post(url, json=MEMO).status_code == 403
    assert x.as_user(CAROL).post(url, json=MEMO).json() == {"status": "success", "id": "memo-s"}   # contributor
    assert [m["id"] for m in x.as_user(DAVE).get(url).json()["memos"]] == ["memo-s"]
    assert x.as_user(ERIN).get(url).status_code == 404                       # cannot read the KB: 404 as everywhere
    assert x.as_user(ERIN).post(url, json=MEMO).status_code == 404
    assert x.client().get(url).status_code == 401


def test_a_read_only_token_cannot_write_through_an_extension_route(x):
    c = x.as_user(CAROL, read_only=True)
    assert c.post("/kb/hall/api/x/testext/memos", json=MEMO).status_code == 403
    assert c.get("/kb/hall/api/x/testext/memos").status_code == 200


def test_a_kb_that_does_not_enable_the_extension_answers_404_like_an_unknown_route(x):
    x.admin.add_grant("test", "other", "user", CAROL, "contributor")      # the role is checked before the extension is
    unknown = x.as_user(BOB).get("/kb/other/api/x/testext/nothing-here")
    assert unknown.status_code == 404
    for method in ("get", "post"):
        r = getattr(x.as_user(CAROL), method)("/kb/other/api/x/testext/memos", **({"json": MEMO} if method == "post" else {}))
        assert (r.status_code, r.text) == (404, unknown.text), method
    assert not (x.folder("other") / "memos").exists()


def test_a_route_declared_without_a_role_fails_closed(tmp_path, db_url, server_env, golden_kb):  # noqa: F811
    bare = replace(EXT, web_routes=(WebRoute("/memos", fn=lambda e, r, b: {"leak": True}),))
    with extensions.registered(bare):
        o = hosted_org(build_org(make_cfg(tmp_path, db_url)), golden_kb)
        try:
            enable(o)
            r = o.as_user(ALICE).get("/kb/hall/api/x/testext/memos")
            assert r.status_code == 403 and "no role" in r.json()["error"]
            levels = [getattr(r.endpoint, "acadus_level", "MISSING") for r in o.app.routes if r.path.endswith("/api/x/testext/memos")]
            assert levels == [None]
        finally:
            o.worker.shutdown(timeout=5)
            o.db.dispose()


# Assets and the page -----------------------------------------------------------------------------

def test_assets_are_public_and_only_of_installed_extensions(x):
    c = x.client()
    r = c.get("/kb/hall/x/testext/testext.js")
    assert r.status_code == 200 and "AcadusExt.register" in r.text
    assert c.get("/kb/other/x/testext/testext.js").status_code == 200       # not tied to a KB: see kbweb.ext_static
    for bad in ("/kb/hall/x/testext/__init__.py", "/kb/hall/x/gone/testext.js", "/kb/hall/x/testext/nope.js", "/kb/Bad_Slug/x/testext/testext.js"):
        assert c.get(bad).status_code == 404, bad


def test_the_page_loads_the_script_only_for_a_kb_that_enables_the_extension(x):
    on = x.as_user(BOB).get("/kb/hall/")
    assert on.status_code == 200
    assert '<meta name="acadus-kb-server" content="hall">' in on.text
    order = [on.text.index(s) for s in ('src="api.js"', 'src="x/testext/testext.js"', 'src="app.js"')]
    assert order == sorted(order)
    csp = on.headers["content-security-policy"]
    assert "script-src 'self'" in csp and "unsafe-inline" not in csp.split("script-src")[1].split(";")[0]
    assert "x/testext" not in x.as_user(BOB).get("/kb/other/").text


def test_overview_names_the_extension_only_where_it_is_enabled(x):
    on = x.as_user(BOB).get("/kb/hall/api/overview").json()
    assert on["extensions"][0]["name"] == "testext" and on["extensions"][0]["nav"] == [{"path": "memos", "label": "Memos"}]
    assert "extensions" not in x.as_user(BOB).get("/kb/other/api/overview").json()


# A KB that enables nothing is unchanged ----------------------------------------------------------

def test_a_kb_that_does_not_enable_the_extension_answers_as_it_does_without_it(tmp_path, golden_kb, server_env):  # noqa: F811
    copies = {}
    for name in ("plain", "shadowed"):       # `hosted_org` makes the folder a git repository, once
        shutil.copytree(golden_kb.root, tmp_path / f"golden-{name}", ignore=shutil.ignore_patterns(".git"))
        copies[name] = SimpleNamespace(root=tmp_path / f"golden-{name}")

    def answers(name, installed):
        root = tmp_path / name
        cfg = make_cfg(root, f"sqlite:///{(root / 'c.sqlite').as_posix()}")
        with contextlib.ExitStack() as stack:
            if installed:
                stack.enter_context(extensions.registered(EXT))
            o = hosted_org(build_org(cfg), copies[name])
            try:
                c = o.as_user(BOB)
                out = {}
                for path in ("/kb/hall/", "/kb/hall/api/overview", "/kb/hall/api/papers", "/kb/hall/api/nodes", "/kb/hall/api/concepts",
                             "/kb/hall/api/challenges", "/kb/hall/api/proposals", "/kb/hall/api/queue", "/kb/hall/api/jobs",
                             "/kb/hall/app.js", "/kb/hall/api/x/testext/memos", "/kb/hall/x/testext/testext.js", "/kb/hall/nothing"):
                    r = c.get(path)
                    out[path] = (r.status_code, r.headers.get("content-type"), r.headers.get("content-security-policy"), r.text)
                return out
            finally:
                o.worker.shutdown(timeout=5)
                o.db.dispose()
    plain, shadowed = answers("plain", False), answers("shadowed", True)
    # The extension's own addresses exist only where it is installed: the script is public, the route 404s for this KB.
    for path in ("/kb/hall/x/testext/testext.js",):
        assert plain.pop(path)[0] == 404 and shadowed.pop(path)[0] == 200
    assert plain["/kb/hall/api/x/testext/memos"][0] == shadowed["/kb/hall/api/x/testext/memos"][0] == 404
    assert plain == shadowed


# Hosted MCP -----------------------------------------------------------------------------------

def test_hosted_mcp_offers_extension_tools_by_role_and_by_kb(x):
    hall, other = "/kb/hall/mcp", "/kb/other/mcp"
    assert {"memo_list"} <= mcp_tools(x, BOB, hall) and "memo_add" not in mcp_tools(x, BOB, hall)
    assert {"memo_list", "memo_add"} <= mcp_tools(x, CAROL, hall)
    assert not ({"memo_list", "memo_add"} & mcp_tools(x, CAROL, other))
    assert "memo_add" not in mcp_tools(x, CAROL, hall, read_only=True)
    res = mcp_call(x, CAROL, hall, "memo_add", {"id": "memo-m", "label": "Via MCP", "concept": CONCEPT})
    assert not res.get("isError"), res


def test_the_mcp_cache_follows_a_change_of_enabled_extensions(x):
    other = "/kb/other/mcp"
    assert "memo_list" not in mcp_tools(x, CAROL, other)
    enable(x, "other")
    assert "memo_list" in mcp_tools(x, CAROL, other)
    enable(x, "other", names=())
    assert "memo_list" not in mcp_tools(x, CAROL, other)


# Server migrations --------------------------------------------------------------------------------

def test_extension_migrations_run_once_in_order_and_are_recorded(db_url):
    with extensions.registered(EXT):
        db = open_db(db_url)
        try:
            assert db.extension_migrations == [("testext", 1), ("testext", 2)]
            assert db.migrate() == [] and db.extension_migrations == []
            with db.read() as con:
                rows = con.execute(sa.select(D.ext_migrations_table).order_by(D.ext_migrations_table.c.version)).all()
                assert [(r.extension, r.version) for r in rows] == [("testext", 1), ("testext", 2)]
                assert "x_testext_notes" in sa.inspect(con).get_table_names()
            assert db.version() == len(D.MIGRATIONS)
        finally:
            db.dispose()


def test_a_server_without_extensions_has_no_extension_migrations_table(db_url):
    db = open_db(db_url)
    try:
        with db.read() as con:
            names = sa.inspect(con).get_table_names()
        assert "ext_migrations" not in names and not [n for n in names if n.startswith("x_")]
    finally:
        db.dispose()


def test_a_second_process_does_not_repeat_an_extension_migration(db_url):
    with extensions.registered(EXT):
        first = open_db(db_url)
        second = D.DB(db_url)
        try:
            assert second.migrate() == [] and second.extension_migrations == []
        finally:
            first.dispose()
            second.dispose()


def test_a_new_migration_of_an_extension_is_applied_alone(db_url):
    import sqlalchemy as sa2
    with extensions.registered(EXT):
        open_db(db_url).dispose()
    calls = []

    def m3(con):
        calls.append(3)
        con.exec_driver_sql("CREATE TABLE x_testext_more (id INTEGER PRIMARY KEY)")

    def tables(md):
        EXT.server_tables(md)
        sa2.Table("x_testext_more", md, sa2.Column("id", sa2.Integer, primary_key=True))
    with extensions.registered(replace(EXT, migrations=(*EXT.migrations, (3, m3)), server_tables=tables)):
        db = open_db(db_url)
        try:
            assert db.extension_migrations == [("testext", 3)] and calls == [3]
        finally:
            db.dispose()
    assert sa2


def migrate_with(db_url, ext):
    """Registers `ext`, migrates a fresh database, and returns it with what became of the extension."""
    with extensions.registered(ext):
        db = D.DB(db_url)
        db.migrate()
        return db, extensions.missing(KBStub(ext.name)), extensions.problems()


class KBStub:
    """Just enough of a KB for `extensions.missing`: it enables one name."""

    def __init__(self, name):
        self.config = SimpleNamespace(get=lambda key, default=None: [name] if key == "extensions.enabled" else default)


def tables_of(db):
    with db.read() as con:
        return set(sa.inspect(con).get_table_names())


def test_a_migration_that_creates_a_table_outside_the_prefix_is_rolled_back_whole(db_url):
    def bad(con):
        con.exec_driver_sql("CREATE TABLE x_testext_notes (id INTEGER PRIMARY KEY, kb_id INTEGER, body TEXT)")
        con.exec_driver_sql("CREATE TABLE elsewhere (id INTEGER PRIMARY KEY)")
    db, missing, _ = migrate_with(db_url, replace(EXT, migrations=((1, bad),)))
    try:
        assert not ({"elsewhere", "x_testext_notes"} & tables_of(db))
        assert [m["name"] for m in missing] == ["testext"] and "elsewhere" in missing[0]["reason"]
        with db.read() as con:
            assert con.execute(sa.select(sa.func.count()).select_from(D.ext_migrations_table)).scalar() == 0
    finally:
        db.dispose()


def test_a_migration_that_creates_an_undeclared_table_with_the_right_prefix_is_refused_too(db_url):
    def bad(con):
        con.exec_driver_sql("CREATE TABLE x_testext_stray (id INTEGER PRIMARY KEY)")
    db, missing, _ = migrate_with(db_url, replace(EXT, migrations=((1, bad),)))
    try:
        assert "x_testext_stray" not in tables_of(db) and "x_testext_stray" in missing[0]["reason"]
    finally:
        db.dispose()


def test_a_migration_may_not_change_a_table_it_does_not_own(db_url):
    def bad(con):
        con.exec_driver_sql("CREATE TABLE x_testext_notes (id INTEGER PRIMARY KEY, kb_id INTEGER, body TEXT)")
        con.exec_driver_sql("ALTER TABLE users ADD COLUMN zzz TEXT")
    db, missing, _ = migrate_with(db_url, replace(EXT, migrations=((1, bad),)))
    try:
        with db.read() as con:
            assert "zzz" not in [c["name"] for c in sa.inspect(con).get_columns("users")]
        assert "users" in missing[0]["reason"]
    finally:
        db.dispose()


def test_a_failing_extension_migration_does_not_stop_the_server_or_the_other_extensions(tmp_path, db_url, server_env, golden_kb):  # noqa: F811
    def boom(con):
        raise RuntimeError("no way")

    def good(con):
        con.exec_driver_sql("CREATE TABLE x_second_t (id INTEGER PRIMARY KEY)")
    second = extensions.Extension(name="second", version="0.1.0", requires=">=3.0,<4", migrations=((1, good),),
                                  server_tables=lambda md: sa.Table("x_second_t", md, sa.Column("id", sa.Integer, primary_key=True)))
    broken = replace(EXT, migrations=((1, boom),))
    with extensions.registered(broken), extensions.registered(second):
        o = hosted_org(build_org(make_cfg(tmp_path, db_url)), golden_kb)      # the server comes up
        try:
            enable(o, "hall", ("testext", "second"))
            assert "x_second_t" in tables_of(o.db) and ("second", 1) in o.db.extension_migrations
            kb = KB(o.folder("hall"))
            assert [m["name"] for m in extensions.missing(kb)] == ["testext"] and "no way" in extensions.missing(kb)[0]["reason"]
            assert [e.name for e in extensions.enabled(kb)] == ["second"]
            assert any(p["name"] == "testext" and "no way" in p["reason"] for p in extensions.problems())
            # Its routes answer 404 like a disabled extension, its jobs are refused, its page script is not loaded.
            assert o.as_user(BOB).get("/kb/hall/api/x/testext/memos").status_code == 404
            r = o.as_user(DAVE).post("/kb/hall/api/jobs", json={"kind": "testext.list"})
            assert r.status_code == 400 and "a job is one of" in r.json()["error"]
            assert "x/testext" not in o.as_user(BOB).get("/kb/hall/").text
            assert o.as_user(BOB).get("/kb/hall/api/papers").status_code == 200
        finally:
            o.worker.shutdown(timeout=5)
            o.db.dispose()


def test_a_failing_core_migration_stays_fatal(db_url, monkeypatch):
    def boom(con):
        raise RuntimeError("core broke")
    monkeypatch.setattr(D, "MIGRATIONS", [*D.MIGRATIONS, (99, boom)])
    with pytest.raises(RuntimeError, match="core broke"):
        D.DB(db_url).migrate()


# Backup and restore ---------------------------------------------------------------------------------

def note(db, kb_id, body):
    t = D.full_metadata().tables["x_testext_notes"]
    with db.tx() as con:
        con.execute(t.insert().values(kb_id=kb_id, body=body))


@pytest.fixture
def two_urls(tmp_path, db_url):
    """Two empty databases of the kind under test: a backup is made in one and restored into the other."""
    from server_support import temp_db_url
    (tmp_path / "b").mkdir()
    with temp_db_url("sqlite" if db_url.startswith("sqlite") else "postgres", tmp_path / "b") as other:
        yield db_url, other


def dump_json(cfg, db, tmp_path, name="b.tar.gz"):
    out = tmp_path / name
    B.backup(cfg, db, out, "json")
    return out


def test_a_backup_with_an_extension_restores_into_a_server_with_it(tmp_path, server_env, two_urls):
    url_a, url_b = two_urls
    with extensions.registered(EXT):
        cfg = make_cfg(tmp_path / "s", url_a)
        db = open_db(url_a)
        kb = db_kb(db)
        note(db, kb, "hello from an extension table")
        out = dump_json(cfg, db, tmp_path)
        with tarfile.open(out) as tar:
            doc = json.loads(tar.extractfile("control.json").read())
            manifest = json.loads(tar.extractfile("manifest.json").read())
        assert doc["tables"]["x_testext_notes"][0]["body"] == "hello from an extension table"
        assert {(r["extension"], r["version"]) for r in doc["tables"]["ext_migrations"]} == {("testext", 1), ("testext", 2)}
        assert manifest["extension_tables"] == ["ext_migrations", "x_testext_notes"]
        target = open_db(url_b)
        res = B.restore(cfg, target, out, "tester")
        assert "notes" not in res and res["row_counts"]["x_testext_notes"] == 1
        with target.read() as con:
            assert con.execute(sa.select(D.full_metadata().tables["x_testext_notes"].c.body)).scalar() == "hello from an extension table"
            assert con.execute(sa.select(sa.func.count()).select_from(D.ext_migrations_table)).scalar() == 2
        for d in (db, target):
            d.dispose()


def db_kb(db) -> int:
    with db.tx() as con:
        return con.execute(D.kbs.insert().values(slug="k", kind="shared", name="K", folder="k", created_at="2026-10-19T00:00:00Z")
                           .returning(D.kbs.c.id)).scalar()


def test_restoring_into_a_server_without_the_extension_skips_its_tables_with_a_note(tmp_path, server_env, two_urls):
    url_a, url_b = two_urls
    with extensions.registered(EXT):
        cfg = make_cfg(tmp_path / "s", url_a)
        db = open_db(url_a)
        note(db, db_kb(db), "x")
        out = dump_json(cfg, db, tmp_path)
        db.dispose()
    target = open_db(url_b)
    try:
        res = B.restore(cfg, target, out, "tester")
        assert any("x_testext_notes" in n for n in res["notes"]) and any("testext" in n and "not installed" in n for n in res["notes"])
        with target.read() as con:
            assert con.execute(sa.select(sa.func.count()).select_from(D.kbs)).scalar() == 1
            assert "x_testext_notes" not in sa.inspect(con).get_table_names()
    finally:
        target.dispose()


def test_an_export_from_a_newer_extension_is_refused(tmp_path, server_env, two_urls):
    url_a, url_b = two_urls
    with extensions.registered(replace(EXT, migrations=(*EXT.migrations, (3, lambda con: None)))):
        cfg = make_cfg(tmp_path / "s", url_a)
        db = open_db(url_a)
        out = dump_json(cfg, db, tmp_path)
        db.dispose()
    with extensions.registered(EXT):
        target = open_db(url_b)
        try:
            with pytest.raises(KBError, match="migration 3"):
                B.restore(cfg, target, out, "tester")
        finally:
            target.dispose()


def test_a_backup_without_extensions_is_what_it_was(tmp_path, db_url, server_env):
    cfg = make_cfg(tmp_path, db_url)
    db = open_db(db_url)
    try:
        assert [t.name for t in B.dumped_tables(db)] == [t.name for t in D.metadata.sorted_tables if t.name not in B.SKIPPED]
        out = dump_json(cfg, db, tmp_path)
        with tarfile.open(out) as tar:
            assert "extension_tables" not in json.loads(tar.extractfile("manifest.json").read())
    finally:
        db.dispose()


# Jobs -------------------------------------------------------------------------------------------------

FAKE = textwrap.dedent("""
    import json, sys
    print("argv", sys.argv[1:], flush=True)
    print(json.dumps({"status": "success"}))
""")


def test_job_kinds_of_an_extension_run_only_where_it_is_enabled(tmp_path, db_url, server_env, golden_kb):  # noqa: F811
    script = tmp_path / "fake.py"
    script.write_text(FAKE)
    with extensions.registered(EXT):
        o = hosted_org(build_org(make_cfg(tmp_path, db_url), worker_command=[sys.executable, str(script)]), golden_kb)
        try:
            enable(o)
            ok = o.as_user(CAROL).post("/kb/hall/api/jobs", json={"kind": "testext.list"})
            assert ok.status_code == 202 and ok.json()["kind"] == "testext.list" and ok.json()["argv"] == ["testext", "list"]
            assert o.worker.wait_idle(60)
            assert o.as_user(BOB).post("/kb/hall/api/jobs", json={"kind": "testext.list"}).status_code == 403    # reader
            # `check` needs a maintainer, takes `status`, and refuses any other argument.
            assert o.as_user(CAROL).post("/kb/hall/api/jobs", json={"kind": "testext.check"}).status_code == 403
            assert o.as_user(DAVE).post("/kb/hall/api/jobs", json={"kind": "testext.check", "args": {"status": "open"}}).status_code == 202
            bad = o.as_user(DAVE).post("/kb/hall/api/jobs", json={"kind": "testext.check", "args": {"other": 1}})
            assert bad.status_code == 400 and "takes no other" in bad.json()["error"]
            # A KB that does not enable it refuses as it refuses any unknown kind.
            o.admin.add_grant("test", "other", "user", DAVE, "maintainer")
            gone = o.as_user(DAVE).post("/kb/other/api/jobs", json={"kind": "testext.list"})
            unknown = o.as_user(DAVE).post("/kb/other/api/jobs", json={"kind": "testext.nope"})
            assert gone.status_code == unknown.status_code == 400 and gone.json() == unknown.json()
            assert "a job is one of" in gone.json()["error"]
            assert o.worker.wait_idle(60)
        finally:
            o.worker.shutdown(timeout=5)
            o.db.dispose()


def test_an_extension_job_must_run_its_own_command(golden_kb):  # noqa: F811
    ext = replace(EXT, jobs={"evil": extensions.JobKind(lambda a: ["sync"]), "good": extensions.JobKind(lambda a: ["testext", "list"])})
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["testext"]\n')
    kb = KB(golden_kb.root)
    with extensions.registered(ext):
        assert J.build_argv("testext.good", None, kb) == ["testext", "list"]
        with pytest.raises(KBError, match="must run"):
            J.build_argv("testext.evil", {}, kb)
        with pytest.raises(KBError, match="a job is one of"):
            J.build_argv("testext.good", {}, None)           # no KB: nothing is enabled
        assert J.min_role("testext.good", kb) == "maintainer"
    with pytest.raises(KBError, match="a job is one of"):
        J.build_argv("testext.good", {}, kb)                  # not installed


# Private record folders -------------------------------------------------------------------------------

def test_a_snapshot_leaves_out_an_installed_extensions_private_folders(tmp_path, db_url, server_env, golden_kb):  # noqa: F811
    vault = replace(EXT, record_dirs=("memos", "vault"), private_dirs=("vault",))
    with extensions.registered(vault):
        o = hosted_org(build_org(make_cfg(tmp_path, db_url)), golden_kb)
        try:
            enable(o)
            (o.folder("hall") / "vault").mkdir()
            (o.folder("hall") / "vault" / "t1.md").write_text("secret transcript\n")
            (o.folder("hall") / "memos").mkdir(exist_ok=True)
            (o.folder("hall") / "memos" / "memo-z.md").write_text("a memo\n")
            git(o.folder("hall"), "add", "-A")
            git(o.folder("hall"), "commit", "-qm", "records")
            r = o.as_user(BOB).get("/kb/hall/api/snapshot")
            assert r.status_code == 200
            import io
            names = tarfile.open(fileobj=io.BytesIO(r.content)).getnames()
            assert "memos/memo-z.md" in names and not any(n.startswith("vault") for n in names)
            # Over MCP the same folder is not a resource either.
            c, _ = mcp_session(o, BOB, "/kb/hall/mcp")
            bad = mcp_post(c, "/kb/hall/mcp", "resources/read", {"uri": "kb://vault/t1.md"}).json()
            assert "secret transcript" not in json.dumps(bad) and ("error" in bad or bad["result"].get("isError"))
        finally:
            o.worker.shutdown(timeout=5)
            o.db.dispose()


def test_a_snapshot_with_no_private_folders_is_named_as_it_was(tmp_path, db_url, server_env, golden_kb):  # noqa: F811
    o = hosted_org(build_org(make_cfg(tmp_path, db_url)), golden_kb)
    try:
        assert o.as_user(BOB).get("/kb/hall/api/snapshot").status_code == 200
        files = [p.name for p in (o.cfg.snapshots_dir / "hall").iterdir()]
        assert len(files) == 1 and files[0].count("-") == 0 and files[0].endswith(".tar.gz")
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


# Review fixes ---------------------------------------------------------------------------------------------

def test_an_extension_job_cannot_choose_the_knowledge_base(golden_kb):  # noqa: F811
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["testext"]\n')
    kb = KB(golden_kb.root)
    for token in ("--kb", "--kb=/elsewhere", "--k", "--k=/x"):
        ext = replace(EXT, jobs={"go": extensions.JobKind(lambda a, t=token: ["testext", "list", t, "/elsewhere"])})
        with extensions.registered(ext):
            with pytest.raises(KBError, match="may not choose"):
                J.build_argv("testext.go", {}, kb)
    ok = replace(EXT, jobs={"go": extensions.JobKind(lambda a: ["testext", "list", "-q", "--keep"])})
    with extensions.registered(ok):
        assert J.build_argv("testext.go", {}, kb)[-1] == "--keep"


def test_jobrun_refuses_a_second_kb_flag(capsys):
    from acadus_kb.server import jobrun
    assert jobrun.main(["testext", "list", "--kb", "/elsewhere"]) == 2
    assert "may not choose" in capsys.readouterr().out


def test_the_snapshot_etag_follows_the_private_folders(tmp_path, db_url, server_env, golden_kb):  # noqa: F811
    o = hosted_org(build_org(make_cfg(tmp_path, db_url)), golden_kb)
    try:
        # The name follows the private folders that the commit holds: with none, a later extension changes nothing.
        unchanged = o.as_user(BOB).get("/kb/hall/api/snapshot")
        with extensions.registered(replace(EXT, record_dirs=("memos", "vault"), private_dirs=("vault",))):
            assert o.as_user(BOB).get("/kb/hall/api/snapshot", headers={"if-none-match": unchanged.headers["etag"]}).status_code == 304
        (o.folder("hall") / "vault").mkdir()
        (o.folder("hall") / "vault" / "t1.md").write_text("committed by mistake\n")
        git(o.folder("hall"), "add", "-A")
        git(o.folder("hall"), "commit", "-qm", "vault")
        plain = o.as_user(BOB).get("/kb/hall/api/snapshot")
        assert plain.headers["etag"].count("-") == 0
        with extensions.registered(replace(EXT, record_dirs=("memos", "vault"), private_dirs=("vault",))):
            # a KB that does not enable the extension keeps the folder in its snapshot, and the name does not move
            still = o.as_user(BOB).get("/kb/hall/api/snapshot", headers={"if-none-match": plain.headers["etag"]})
            assert still.status_code == 304
            cfg = o.folder("hall") / "acadus-kb.toml"
            cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["testext"]\n')
            git(o.folder("hall"), "commit", "-qam", "enable testext")
            tagged = o.as_user(BOB).get("/kb/hall/api/snapshot", headers={"if-none-match": plain.headers["etag"]})
            assert tagged.status_code == 200 and tagged.headers["etag"] != plain.headers["etag"]       # a mirror refetches
            again = o.as_user(BOB).get("/kb/hall/api/snapshot", headers={"if-none-match": tagged.headers["etag"]})
            assert again.status_code == 304
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_a_hosted_job_asks_the_kb_for_an_extension_kinds_role(x):
    from acadus_kb.server.kbweb import HostedEnv
    with x.db.read() as con:
        row = D.row_dict(con.execute(sa.select(D.kbs).where(D.kbs.c.slug == "hall")).first())
    ctx = SimpleNamespace(ident=SimpleNamespace(email=CAROL, kb_scope=None), role="contributor")
    env = HostedEnv(x.srv, row, ctx)
    assert env.job("testext.list", {})["job"]["kind"] == "testext.list"         # `list` needs a contributor, which she is
    assert x.worker.wait_idle(60)


def test_a_kb_with_an_unreadable_config_still_gets_its_page(x):
    (x.folder("other") / "acadus-kb.toml").write_text("this is [not toml\n")
    r = x.as_user(BOB).get("/kb/other/")
    assert r.status_code == 200 and "x/testext" not in r.text
