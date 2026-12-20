"""`acadus-kb server backup` and `server restore`, on SQLite and on Postgres.

The JSON form is the one that restores, so the round trips here go through
it: a database with users, nested groups, a KB, grants, a token, personal
overlay rows, and an Ask row is exported, loaded into a second empty
database (of the same kind and of the other kind), and compared row by row."""
import json
import os
import sqlite3
import stat
import tarfile

import pytest
import sqlalchemy as sa
from server_support import PG_URL, build_org, make_cfg, open_db, temp_db_url

from acadus_kb.cli import main
from acadus_kb.server import backup as B, db as D

DUMPED = [t.name for t in D.metadata.sorted_tables if t.name not in B.SKIPPED]


def run(capsys, *argv):
    code = main(["-q", *argv])
    res = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    res["_exit"] = code
    return res


@pytest.fixture
def conf(tmp_path, db_url, server_env):
    from acadus_kb.server import config as C
    path = tmp_path / "server.toml"
    C.write_template(path, data_dir=str(tmp_path / "data"))
    text = path.read_text().replace('database_url = ""', f'database_url = "{db_url}"', 1)
    path.write_text(text.replace('allowed_domains = []', 'allowed_domains = ["example.org"]'))
    return str(path)


def populate(conf, capsys):
    """Users, nested groups (a child created before its parent's id order
    would suggest, by moving it), a KB, grants, a token, overlay rows, an Ask."""
    c = ["--config", conf]
    for argv in (("user", "add", "alice@example.org"), ("user", "add", "bob@example.org"),
                 ("group", "add", "research"), ("group", "add", "hall"), ("group", "parent", "research", "hall"),
                 ("group", "add-member", "hall", "bob@example.org"),
                 ("kb", "create", "hall", "--name", "HALL", "--owner", "alice@example.org"),
                 ("grant", "add", "hall", "reader", "--group", "research"),
                 ("grant", "add", "hall", "reader", "--org")):
        assert run(capsys, "server", *argv, *c)["status"] == "success", argv
    tok = run(capsys, "server", "token", "create", "bob@example.org", "--name", "laptop", *c)
    assert tok["status"] == "success"
    from acadus_kb.server import config as C
    cfg = C.load(conf)
    db = D.DB(cfg.db_url())
    with db.tx() as con:
        uid = con.execute(sa.select(D.users.c.id).where(D.users.c.email == "bob@example.org")).scalar()
        kid = con.execute(sa.select(D.kbs.c.id)).scalar()
        con.execute(D.overlays.insert().values(user_id=uid, kb_id=kid, node_id="paper:p1", reading='{"status": "read"}',
                                               notes="private note", updated_at="2026-10-16T10:00:00Z"))
        con.execute(D.overlay_focus.insert().values(user_id=uid, kb_id=kid, concepts='["c1"]', updated_at="2026-10-16T10:00:00Z"))
        con.execute(D.asks.insert().values(user_id=uid, kb_id=kid, asked_at="2026-10-16T10:00:00Z", question="q?", answer="a",
                                           tools="[]", result="{}"))
        con.execute(D.sessions.insert().values(sid_hash="s" * 64, user_id=uid, csrf="c", created_at="2026-10-16T10:00:00Z",
                                               expires_at="2099-01-01T00:00:00Z"))
    # The paper cache and the ledger: a record with its index rows, daily counts, and ledger rows.
    from acadus_kb import papercache as pc
    from acadus_kb.server.cachestore import CacheStore
    from acadus_kb.util import sha256_text
    store = CacheStore(db)
    text = "reliance on an assistant tracks its reliability " * 30
    rec = pc.build_record({"source_ids": {"doi": "10.1000/backup", "arxiv": "2401.00001"}, "title": "Trust Calibration in Assistants",
                           "authors": ["Ada Lovelace"], "year": 2024, "venue": None, "abstract": None, "extraction": {}},
                          text, sha256_text(text), "card-1", {"claims": []}, "claude-sonnet-5-5", "high", "x", 0.31)
    assert store.publish(rec, "bob@example.org")
    store.get("card-1", rec["text_hash"])
    kb = {"id": kid, "slug": "hall"}
    store.record_event("bob@example.org", "paid", kb, cost_usd=0.31, model="claude-sonnet-5-5", paper_id="p1")
    store.record_event("bob@example.org", "reused", kb, saving_usd=0.31)
    # Contributions (M8): one filed and decided, one still queued with its checked payload.
    with db.tx() as con:
        for status, payload, proposal in (("approved", None, "2026-10-16-contribute-paper-abcdef"),
                                          ("queued", '{"format": 1, "kind": "concept", "entry": {}}', None)):
            con.execute(D.contributions.insert().values(
                kb_id=kid, user_id=uid, contributor="bob@example.org", source_kb_id=kid, kind="paper", item="p1",
                title="Trust Calibration in Assistants", digest="d" * 64, status=status, proposal=proposal, payload=payload,
                result='{"paper_id": "p1"}' if status == "approved" else None, created_at="2026-10-16T10:00:00Z"))
    db.dispose()
    return tok


def table_rows(url: str) -> dict:
    db = D.DB(url)
    try:
        with db.read() as con:
            return {n: [dict(r) for r in con.execute(sa.select(D.T[n]).order_by(*D.T[n].primary_key.columns)).mappings()]
                    for n in DUMPED}
    finally:
        db.dispose()


def members(path):
    with tarfile.open(path) as tar:
        return {m.name: m for m in tar.getmembers()}


def test_native_backup_of_the_default_database(conf, capsys, tmp_path, db_url):
    populate(conf, capsys)
    out = tmp_path / "out" / "b.tar.gz"
    res = run(capsys, "server", "backup", "--out", str(out), "--config", conf)
    assert res["status"] == "success" and out.exists()
    assert stat.S_IMODE(out.stat().st_mode) == 0o600
    with tarfile.open(out) as tar:
        manifest = json.loads(tar.extractfile("manifest.json").read())
        names = tar.getnames()
        if db_url.startswith("sqlite"):
            assert res["form"] == "sqlite" and names == ["manifest.json", "control.sqlite"]
            raw = tmp_path / "copy.sqlite"
            raw.write_bytes(tar.extractfile("control.sqlite").read())
    assert manifest["schema_version"] == len(D.MIGRATIONS) and manifest["row_counts"]["users"] == 2
    kbs = {k["slug"]: k for k in manifest["kbs"]}
    assert kbs["hall"]["present"] and len(kbs["hall"]["head"]) == 40
    if db_url.startswith("sqlite"):
        con = sqlite3.connect(raw)
        assert con.execute("select count(*) from users").fetchone()[0] == 2
        assert con.execute("pragma integrity_check").fetchone()[0] == "ok"
        con.close()
    else:
        assert res["form"] in ("json", "pg_dump")
    audit = [a["action"] for a in build_org_admin(conf).list_audit(limit=200)]
    assert "server.backup" in audit


def build_org_admin(conf):
    from acadus_kb.server import config as C
    from acadus_kb.server.admin import Admin
    cfg = C.load(conf)
    return Admin(cfg, D.DB(cfg.db_url()))


def test_a_sqlite_backup_is_consistent_while_the_server_writes(conf, capsys, tmp_path, db_url):
    if not db_url.startswith("sqlite"):
        pytest.skip("SQLite online backup")
    populate(conf, capsys)
    from acadus_kb.server import config as C
    cfg = C.load(conf)
    db = D.DB(cfg.db_url())
    # An open write transaction on another connection does not block or tear the copy.
    other = D.DB(cfg.db_url())
    with other.tx() as con:
        con.execute(D.users.insert().values(email="late@example.org", name="", admin=False, created_at="2026-10-16T10:00:00Z"))
        res = B.backup(cfg, db, tmp_path / "live.tar.gz")
    assert res["row_counts"]["users"] == 2
    with tarfile.open(tmp_path / "live.tar.gz") as tar:
        raw = tmp_path / "live.sqlite"
        raw.write_bytes(tar.extractfile("control.sqlite").read())
    con = sqlite3.connect(raw)
    assert con.execute("select count(*) from users where email = 'late@example.org'").fetchone()[0] == 0
    con.close()
    db.dispose()
    other.dispose()


@pytest.mark.parametrize("target", ["sqlite", "postgres"])
def test_json_backup_restores_into_an_empty_database(conf, capsys, tmp_path, db_url, target):
    from acadus_kb.server import config as C
    tok = populate(conf, capsys)
    before = table_rows(C.load(conf).db_url())
    out = tmp_path / "b.tar.gz"
    res = run(capsys, "server", "backup", "--format", "json", "--out", str(out), "--config", conf)
    assert res["form"] == "json" and set(members(out)) == {"manifest.json", "control.json"}

    (tmp_path / "second").mkdir()
    with temp_db_url(target, tmp_path / "second") as url2:
        conf2 = tmp_path / "server2.toml"
        conf2.write_text(open(conf).read().replace(C.load(conf).db_url(), url2))
        r = run(capsys, "server", "restore", str(out), "--config", str(conf2))
        assert r["status"] == "success", r
        after = table_rows(url2)
        # The audit log gained the restore row; every other table is identical.
        assert after["audit"][:-1] == before["audit"] and after["audit"][-1]["action"] == "server.restore"
        for name in DUMPED:
            if name != "audit":
                assert after[name] == before[name], name
        assert {k["slug"]: k["state"] for k in r["kbs"]} == {"hall": "same"}
        # The cache and the ledger came across, with their index rows and counters.
        for name in ("cache_entries", "cache_index", "cache_daily", "ledger"):
            assert name in DUMPED and before[name] and after[name] == before[name], name
        assert len(before["cache_index"]) >= 4 and len(before["ledger"]) == 2
        assert "contributions" in DUMPED and len(before["contributions"]) == 2 and after["contributions"] == before["contributions"]
        from acadus_kb.server.cachestore import CacheStore
        db3 = D.DB(url2)
        try:
            restored = CacheStore(db3)
            assert restored.get("card-1", before["cache_entries"][0]["text_hash"])["producer"] == "bob@example.org"
            restored.record_event("bob@example.org", "paid", None, cost_usd=0.1)   # a fresh ledger id after the restore
            with db3.read() as con:
                assert con.execute(sa.select(sa.func.max(D.ledger.c.id))).scalar() > max(r["id"] for r in before["ledger"])
        finally:
            db3.dispose()
        # Sessions were not carried over.
        assert run(capsys, "server", "user", "list", "--config", str(conf2))["status"] == "success"
        db2 = D.DB(url2)
        with db2.read() as con:
            assert con.execute(sa.select(sa.func.count()).select_from(D.sessions)).scalar() == 0
        db2.dispose()
        # The restored token still authenticates, and new rows get fresh ids.
        o = build_org(C.load(conf2))
        assert o.client(headers={"Authorization": f"Bearer {tok['token']}"}).get("/api/me").json()["email"] == "bob@example.org"
        added = o.admin.add_user("test", "carol@example.org")
        assert added["id"] > max(u["id"] for u in before["users"])
        g = o.admin.add_group("test", "late-group", None, "")
        assert g["id"] > max(x["id"] for x in before["groups"])
        with o.db.tx() as con:
            new = con.execute(D.contributions.insert().values(
                kb_id=before["kbs"][0]["id"], contributor="carol@example.org", kind="paper", item="p2", title="t",
                digest="e" * 64, status="open", created_at="2026-10-17T10:00:00Z").returning(D.contributions.c.id)).scalar()
        assert new > max(x["id"] for x in before["contributions"])
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_restore_refuses_a_database_with_rows(conf, capsys, tmp_path):
    populate(conf, capsys)
    out = tmp_path / "b.tar.gz"
    run(capsys, "server", "backup", "--format", "json", "--out", str(out), "--config", conf)
    res = run(capsys, "server", "restore", str(out), "--config", conf)
    assert res["status"] == "failure" and "not empty" in res["reason"] and "users" in res["reason"]


def test_restore_failure_changes_nothing(conf, capsys, tmp_path, db_url):
    populate(conf, capsys)
    out = tmp_path / "b.tar.gz"
    run(capsys, "server", "backup", "--format", "json", "--out", str(out), "--config", conf)
    manifest, doc = B.read_archive(out)
    # A dangling foreign key (a grant on a KB that is not in the export) fails late in the load.
    doc["tables"]["grants"].append({"id": 99, "kb_id": 12345, "principal_type": "org", "principal_id": 0, "role": "reader",
                                    "created_at": "2026-10-16T10:00:00Z"})
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps(doc))
    from acadus_kb.server import config as C
    (tmp_path / "x").mkdir()
    with temp_db_url("sqlite" if db_url.startswith("sqlite") else "postgres", tmp_path / "x") as url2:
        conf2 = tmp_path / "s2.toml"
        conf2.write_text(open(conf).read().replace(C.load(conf).db_url(), url2))
        res = run(capsys, "server", "restore", str(bad), "--config", str(conf2))
        assert res["status"] == "failure" or res["_exit"] != 0
        assert all(not rows for name, rows in table_rows(url2).items() if name != "audit")


def test_restore_reads_a_bare_json_file_and_rejects_other_forms(conf, capsys, tmp_path):
    populate(conf, capsys)
    native = tmp_path / "n.tar.gz"
    run(capsys, "server", "backup", "--out", str(native), "--config", conf)
    js = tmp_path / "j.tar.gz"
    run(capsys, "server", "backup", "--format", "json", "--out", str(js), "--config", conf)
    manifest, doc = B.read_archive(js)
    assert manifest["database"]["form"] == "json" and doc["tables"]["users"]
    with tarfile.open(js) as tar:
        (tmp_path / "control.json").write_bytes(tar.extractfile("control.json").read())
    assert B.read_archive(tmp_path / "control.json")[0] is None
    if "control.sqlite" in members(native):
        res = run(capsys, "server", "restore", str(native), "--config", conf)
        assert res["status"] == "failure" and "sqlite form" in res["reason"] and "--format json" in res["reason"]
    junk = tmp_path / "junk"
    junk.write_text("not json")
    assert run(capsys, "server", "restore", str(junk), "--config", conf)["status"] == "failure"
    assert run(capsys, "server", "restore", str(tmp_path / "missing"), "--config", conf)["status"] == "failure"


def test_restore_refuses_a_newer_schema_and_unknown_tables(conf, capsys, tmp_path):
    populate(conf, capsys)
    js = tmp_path / "j.tar.gz"
    run(capsys, "server", "backup", "--format", "json", "--out", str(js), "--config", conf)
    _, doc = B.read_archive(js)
    for mutate, needle in ((lambda d: d.update(schema_version=99), "schema version"),
                           (lambda d: d["tables"].update(surprise=[]), "does not know")):
        d = json.loads(json.dumps(doc))
        mutate(d)
        f = tmp_path / "m.json"
        f.write_text(json.dumps(d))
        res = run(capsys, "server", "restore", str(f), "--config", conf)
        assert res["status"] == "failure" and needle in res["reason"]


def test_restore_reports_a_missing_or_moved_kb_folder(conf, capsys, tmp_path):
    import shutil
    populate(conf, capsys)
    from acadus_kb.server import config as C
    cfg = C.load(conf)
    out = tmp_path / "b.tar.gz"
    run(capsys, "server", "backup", "--format", "json", "--out", str(out), "--config", conf)
    manifest, _ = B.read_archive(out)
    assert {k["slug"]: k["state"] for k in B.check_kbs(cfg, manifest)} == {"hall": "same"}
    folder = cfg.kbs_dir / "hall"
    os.system(f"git -C {folder} -c user.name=t -c user.email=t@t commit -q --allow-empty -m later")
    assert B.check_kbs(cfg, manifest)[0]["state"] == "differs"
    shutil.rmtree(folder)
    assert B.check_kbs(cfg, manifest)[0]["state"] == "missing"


def test_pg_dump_is_used_without_the_password_on_the_command_line(tmp_path, monkeypatch):
    log = tmp_path / "args"
    exe = tmp_path / "bin" / "pg_dump"
    exe.parent.mkdir()
    exe.write_text(f'#!/bin/sh\necho "$@" > {log}\necho "PGPASSWORD=$PGPASSWORD" >> {log}\n'
                   'while [ "$1" != "--file" ]; do shift; done\necho "-- dump" > "$2"\n')
    exe.chmod(0o755)
    monkeypatch.setenv("PATH", f"{exe.parent}{os.pathsep}{os.environ['PATH']}")
    dest = tmp_path / "control.sql"
    assert B._pg_dump("postgresql://acadus:s3cret@db.example:5433/acadus?sslmode=require", dest) is None
    text = log.read_text()
    assert "s3cret" not in text.splitlines()[0] and "PGPASSWORD=s3cret" in text
    assert "--host db.example" in text and "--port 5433" in text and "--username acadus" in text and text.split()[-2] != ""
    assert dest.read_text() == "-- dump\n"

    exe.write_text('#!/bin/sh\necho "version mismatch" >&2\nexit 1\n')
    why = B._pg_dump("postgresql://u:p@h/db", dest)
    assert why and "pg_dump failed: version mismatch" in why
    monkeypatch.setenv("PATH", str(tmp_path / "empty"))
    assert B._pg_dump("postgresql://u:p@h/db", dest) == "pg_dump is not installed"


@pytest.mark.skipif(not PG_URL, reason="ACADUS_TEST_PG_URL is not set")
def test_postgres_backup_falls_back_to_json_when_pg_dump_fails(tmp_path, server_env, monkeypatch):
    exe = tmp_path / "bin" / "pg_dump"
    exe.parent.mkdir()
    exe.write_text('#!/bin/sh\necho "server version mismatch" >&2\nexit 1\n')
    exe.chmod(0o755)
    monkeypatch.setenv("PATH", f"{exe.parent}{os.pathsep}{os.environ['PATH']}")
    with temp_db_url("postgres", tmp_path) as url:
        cfg = make_cfg(tmp_path, url)
        db = open_db(url)
        res = B.backup(cfg, db, tmp_path / "b.tar.gz")
        assert res["form"] == "json" and "pg_dump failed" in res["note"] and "JSON export instead" in res["note"]
        assert B.read_archive(tmp_path / "b.tar.gz")[1]["dialect"] == "postgresql"
        db.dispose()


def test_a_json_export_of_an_empty_database_restores_and_livez_ignores_the_database(tmp_path, db_url, server_env):
    cfg = make_cfg(tmp_path, db_url)
    o = build_org(cfg)
    assert o.client().get("/livez").text == "ok"
    out = tmp_path / "e.tar.gz"
    res = B.backup(cfg, o.db, out, "json")
    assert res["row_counts"]["users"] == 0
    o.worker.shutdown(timeout=5)
    o.db.dispose()
    (tmp_path / "e2").mkdir()
    with temp_db_url("sqlite", tmp_path / "e2") as url2:
        db2 = open_db(url2)
        assert B.restore(make_cfg(tmp_path, url2), db2, out, "test")["row_counts"] == {}
        db2.dispose()
