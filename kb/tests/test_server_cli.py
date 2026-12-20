"""`acadus-kb server ...` end to end: init, users, groups, KBs (including an
import), grants, and tokens, each printing its JSON line, and a token minted
on the CLI working against the HTTP API."""
import json

import pytest
import test_personal_state as m3
from server_support import TOKEN, build_org
from test_golden_personal import IDS, golden_kb  # noqa: F401

from acadus_kb.cli import main
from acadus_kb.server import config as C
from acadus_kb.server.db import MIGRATIONS


def run(capsys, *argv):
    code = main(["-q", *argv])
    out = capsys.readouterr().out.strip().splitlines()
    res = json.loads(out[-1])
    res["_exit"] = code
    return res


@pytest.fixture
def conf(tmp_path, db_url, server_env, capsys):
    path = tmp_path / "server.toml"
    C.write_template(path, data_dir=str(tmp_path / "data"))
    text = path.read_text().replace('database_url = ""', f'database_url = "{db_url}"', 1)
    text = text.replace('admins = []', 'admins = ["root@example.org"]').replace('allowed_domains = []', 'allowed_domains = ["example.org"]')
    text = text.replace('allowed_remote_prefixes = []', 'allowed_remote_prefixes = ["https://github.com/org/"]')
    path.write_text(text)
    res = run(capsys, "server", "init", "--config", str(path))
    assert res["status"] == "success" and res["schema_version"] == len(MIGRATIONS) and not res["written"]
    return str(path)


def test_init_writes_a_template_once(tmp_path, server_env, capsys):
    path = tmp_path / "s" / "server.toml"
    res = run(capsys, "server", "init", "--config", str(path), "--data-dir", "kbdata", "--auth", "token")
    assert res["status"] == "success" and res["written"] and (tmp_path / "s" / "kbdata" / "control.sqlite").exists()
    assert run(capsys, "server", "init", "--config", str(path))["written"] is False
    cfg = C.load(path)
    assert cfg.mode == "token" and cfg.data_dir == (tmp_path / "s" / "kbdata").resolve()
    # Secrets are only ever named (the *_env keys), never written into the file.
    keys = [line.split("=")[0].strip() for line in path.read_text().splitlines() if "=" in line and not line.startswith("#")]
    for key in keys:
        if "secret" in key or key in ("token", "client_secret", "password"):
            assert key.endswith(("_env", "_header")), key


def test_the_admin_cli(conf, capsys, tmp_path):
    c = ["--config", conf]
    assert run(capsys, "server", "user", "add", "alice@example.org", "--name", "Alice", *c)["user"]["email"] == "alice@example.org"
    assert run(capsys, "server", "user", "add", "erin@elsewhere.net", *c)["status"] == "failure"
    assert run(capsys, "server", "user", "add", "alice@example.org", *c)["status"] == "failure"
    for name, parent in (("research", None), ("se-research", "research"), ("hall", "se-research")):
        argv = ["server", "group", "add", name, *(["--parent", parent] if parent else []), *c]
        assert run(capsys, *argv)["status"] == "success"
    res = run(capsys, "server", "group", "parent", "research", "hall", *c)
    assert res["status"] == "failure" and "ancestor" in res["reason"]
    assert run(capsys, "server", "group", "add-member", "hall", "bob@example.org", *c)["user"] == "bob@example.org"
    groups = {g["name"]: g for g in run(capsys, "server", "group", "list", *c)["groups"]}
    assert groups["hall"]["parent"] == "se-research" and groups["hall"]["members"] == ["bob@example.org"]
    assert run(capsys, "server", "kb", "create", "hall", "--name", "HALL", "--owner", "alice@example.org", *c)["kb"]["kind"] == "shared"
    assert run(capsys, "server", "kb", "create", "kb/../x", *c)["status"] == "failure"
    assert run(capsys, "server", "grant", "add", "hall", "contributor", "--group", "se-research", *c)["grant"]["role"] == "contributor"
    assert run(capsys, "server", "grant", "add", "hall", "reader", "--org", *c)["status"] == "success"
    assert run(capsys, "server", "grant", "add", "hall", "reader", *c)["status"] == "failure", "a principal is required"
    assert run(capsys, "server", "grant", "add", "hall", "reader", "--org", "--group", "hall", *c)["status"] == "failure"
    grants = run(capsys, "server", "grant", "list", "hall", *c)["grants"]
    assert {(g["principal_type"], g["principal"], g["role"]) for g in grants} == {
        ("user", "alice@example.org", "owner"), ("group", "se-research", "contributor"), ("org", "org", "reader")}
    assert run(capsys, "server", "grant", "remove", "hall", "--org", *c)["status"] == "success"
    tok = run(capsys, "server", "token", "create", "bob@example.org", "--name", "laptop", "--kb", "hall", "--read-only",
              "--expires-days", "30", *c)
    assert tok["token"].startswith("acadus_pat_") and tok["kb"] == "hall" and tok["read_only"]
    listed = run(capsys, "server", "token", "list", "bob@example.org", *c)["tokens"]
    assert len(listed) == 1 and "token" not in listed[0] and listed[0]["prefix"] in tok["token"]

    o = build_org(C.load(conf))
    bob = o.client(headers={"Authorization": f"Bearer {tok['token']}"})
    assert bob.get("/kb/hall/api/info").json()["role"] == "contributor"
    assert run(capsys, "server", "token", "revoke", str(tok["id"]), *c)["status"] == "success"
    assert bob.get("/kb/hall/api/info").status_code == 401
    audit = o.admin.list_audit(limit=200)
    assert all(a["actor"].startswith(("cli", "system")) for a in audit)
    assert {"user.create", "group.create", "kb.create", "grant.set", "grant.remove", "token.create", "token.revoke"} <= \
        {a["action"] for a in audit}

    res = run(capsys, "server", "user", "remove", "alice@example.org", *c)
    assert res["status"] == "failure" and "only owner" in res["reason"]
    assert run(capsys, "server", "user", "admin", "root@example.org", "off", *c)["status"] == "failure"
    assert run(capsys, "server", "user", "add", "root@example.org", *c)["status"] == "success"
    assert run(capsys, "server", "user", "admin", "alice@example.org", "on", *c)["admin_flag"] is True
    users = {u["email"]: u for u in run(capsys, "server", "user", "list", *c)["users"]}
    assert users["root@example.org"]["admin"] and users["root@example.org"]["configured_admin"]
    assert users["alice@example.org"]["admin"] and not users["bob@example.org"]["admin"]
    assert run(capsys, "server", "kb", "export", "hall", "--remote", "https://github.com/org/hall.git", *c)["kb"]["export_remote"]
    assert run(capsys, "server", "kb", "export", "hall", "--clear", *c)["kb"]["export_remote"] is None
    assert run(capsys, "server", "kb", "delete", "hall", *c)["deleted"] == "hall"
    assert run(capsys, "server", "kb", "list", *c)["kbs"] == []
    o.db.dispose()


def test_kb_create_from_folder(conf, capsys, golden_kb):  # noqa: F811
    m3.git_init(golden_kb.root)
    res = run(capsys, "server", "kb", "create", "hall", "--from-folder", str(golden_kb.root), "--owner", "alice@example.org",
              "--config", conf)
    assert res["status"] == "success", res
    assert res["kb"]["import"]["overlay_moved"]["alice@example.org"]["reading"] == len(IDS)


def test_config_from_the_environment(conf, capsys, monkeypatch):
    monkeypatch.setenv("ACADUS_SERVER_CONFIG", conf)
    assert run(capsys, "server", "user", "list")["status"] == "success"


def test_cli_without_a_config(tmp_path, capsys, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("ACADUS_SERVER_CONFIG", raising=False)
    res = run(capsys, "server", "user", "list")
    assert res["status"] == "failure" and "server init" in res["reason"]


def test_bootstrap_token_after_cli_setup(conf, capsys):
    o = build_org(C.load(conf))
    assert o.client(headers={"Authorization": f"Bearer {TOKEN}"}).get("/api/me").json()["admin"] is True
    o.db.dispose()


def test_cache_commands_report_and_prune(conf, capsys):
    from acadus_kb.server import config as server_config
    from acadus_kb.server.cachestore import CacheStore
    from acadus_kb.server.db import DB
    import acadus_kb.papercache as pc
    from acadus_kb.util import sha256_text
    cfg = server_config.load(conf)
    store = CacheStore(DB(cfg.db_url()))
    rec = pc.build_record({"source_ids": {"doi": "10.1000/x"}, "title": "A Title Of Some Length", "authors": [], "year": 2024,
                           "venue": None, "abstract": None, "extraction": {}}, "some text here " * 30, sha256_text("some text here " * 30),
                          "card-1", {"claims": []}, "m", "high", "p", 0.2)
    assert store.publish(rec, "alice@example.org")
    stats = run(capsys, "server", "cache", "stats", "--config", conf)
    assert stats["status"] == "success" and stats["records"] == 1 and stats["lookups_by_day"]
    assert run(capsys, "server", "cache", "prune", "--config", conf)["_exit"] != 0, "needs a number of days"
    assert run(capsys, "server", "cache", "prune", "--older-than", "30", "--config", conf)["removed"] == 0
    from acadus_kb.server import db as D
    with store.db.tx() as con:
        con.execute(D.cache_entries.update().values(created_at="2020-01-01T00:00:00Z"))
    assert run(capsys, "server", "cache", "prune", "--older-than", "30", "--config", conf)["removed"] == 1
    assert run(capsys, "server", "cache", "stats", "--config", conf)["records"] == 0
