"""The org server with `provider.kind = "claude-cli"`: what it accepts, who may use a subscription, what `claude`
sees of the server's environment, and Ask through a fake `claude` that starts the MCP server it is given."""
from __future__ import annotations

import json
import stat
import sys
import time

import pytest

pytest.importorskip("sqlalchemy")

from acadus_kb.kb import KBError  # noqa: E402
from acadus_kb.server import config as C, jobs as J  # noqa: E402
import test_personal_state as m3  # noqa: E402
from server_support import SESSION_SECRET, TOKEN, build_org, make_cfg  # noqa: E402
from test_golden_personal import IDS, golden_kb  # noqa: E402, F401
from test_server_web import stream  # noqa: E402

LOGIN = "sk-ant-oat01-a-subscription-login-for-tests"
OWNER = "admin@localhost"
BOB = "bob@example.org"

FAKE = '''#!{python}
import json, os, subprocess, sys
args = sys.argv[1:]
log = {{"argv": args, "env": dict(os.environ)}}
if "--mcp-config" in args:
    if {sleep}:
        import time
        time.sleep({sleep})
    server = json.load(open(args[args.index("--mcp-config") + 1]))["mcpServers"]["acadus-kb"]
    log["server"] = {{"command": server["command"], "args": server["args"]}}
    p = subprocess.Popen([server["command"], *server["args"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                         env={{**os.environ, **server.get("env", {{}})}})
    def rpc(i, method, params):
        p.stdin.write(json.dumps({{"jsonrpc": "2.0", "id": i, "method": method, "params": params}}) + "\\n")
        p.stdin.flush()
        while True:
            m = json.loads(p.stdout.readline())
            if m.get("id") == i:
                return m["result"]
    rpc(1, "initialize", {{"protocolVersion": "2025-03-26", "capabilities": {{}}, "clientInfo": {{"name": "t", "version": "1"}}}})
    p.stdin.write(json.dumps({{"jsonrpc": "2.0", "method": "notifications/initialized"}}) + "\\n")
    p.stdin.flush()
    log["tools"] = [t["name"] for t in rpc(2, "tools/list", {{}})["tools"]]
    log["get"] = json.dumps(rpc(3, "tools/call", {{"name": "get", "arguments": {{"id": "{paper}"}}}}))
    p.stdin.close()
    p.wait(20)
json.dump(log, open("{log}", "w"))
print(json.dumps({{"type": "result", "result": "The answer.", "num_turns": 2, "duration_ms": 5, "total_cost_usd": 0.1,
                  "is_error": False, "subtype": "success"}}))
'''


def fake(tmp_path, sleep=0):
    exe, log = tmp_path / "claude", tmp_path / "claude-log.json"
    exe.write_text(FAKE.format(python=sys.executable, log=log, paper=IDS["target"], sleep=sleep))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    return exe, log


@pytest.fixture
def org(tmp_path, db_url, server_env, golden_kb, monkeypatch):  # noqa: F811
    made = []

    def make(sleep=0, **sections):
        exe, log = fake(tmp_path, sleep)
        monkeypatch.setenv("ACADUS_MODEL_KEY", LOGIN)
        # What must never reach `claude`: a key it would bill in place of the login, and the server's own secrets.
        monkeypatch.setenv("ANTHROPIC_API_KEY", "a-key-in-the-servers-environment")
        cfg = make_cfg(tmp_path, db_url, provider={"kind": "claude-cli", "claude_bin": str(exe), "model_ask": "claude-ask-model"},
                       **sections)
        o = build_org(cfg)
        o.log = log
        made.append(o)
        m3.git_init(golden_kb.root)
        o.admin.create_kb("test", None, "hall", "HALL", "shared", BOB, str(golden_kb.root))
        return o
    yield make
    for o in made:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def ask(client):
    r = client.post("/kb/hall/api/ask", json={"question": "What is the target about?"})
    assert r.status_code == 200, r.text
    return stream(client, f"/kb/hall/api/stream/{r.json()['id']}")


# The configuration -------------------------------------------------------------------------------

def cfg_of(mode="token", jobs=None, **provider):
    return C.from_dict({"server": {"allowed_domains": ["example.org"]}, "auth": {"mode": mode}, "jobs": jobs or {},
                        "provider": {"kind": "claude-cli", **provider}})


def test_the_default_login_is_a_subscription_and_an_api_key_is_a_choice():
    assert cfg_of().provider.subscription and cfg_of().provider.key_env() == "CLAUDE_CODE_OAUTH_TOKEN"
    api = cfg_of(mode="header", api_key_env="ANTHROPIC_API_KEY")
    assert not api.provider.subscription
    api.check_payer("anyone@example.org")
    assert not C.from_dict({}).provider.subscription


@pytest.mark.parametrize("kw, words", [
    ({"mode": "header"}, "auth.mode"), ({"api_key_env": "OTHER"}, "provider.api_key_env"),
    ({"base_url": "https://gw.example.org"}, "base_url"), ({"extra_headers": {"x-a": "b"}}, "extra_headers"),
    ({"jobs": {"pass_env": ["ANTHROPIC_API_KEY"]}}, "jobs.pass_env"), ({"jobs": {"model_key_env": ""}}, "jobs.model_key_env")])
def test_settings_that_cannot_work_are_refused(kw, words):
    with pytest.raises(KBError, match=words):
        cfg_of(**kw)


def test_a_missing_binary_is_a_warning_at_startup_and_an_error_for_a_question(server_env, monkeypatch):
    monkeypatch.setenv("ACADUS_MODEL_KEY", LOGIN)
    cfg = cfg_of(claude_bin="/nonexistent/claude")
    assert any("/nonexistent/claude" in w for w in C.check_secrets(cfg))
    with pytest.raises(KBError, match="/nonexistent/claude"):
        cfg.check_model(OWNER, "Ask")


# Who may use it ----------------------------------------------------------------------------------

def test_a_subscription_serves_its_owner_only(org):
    o = org()
    bob = o.as_user(BOB)
    r = bob.post("/kb/hall/api/ask", json={"question": "hi"})
    assert r.status_code == 400 and "subscription" in r.json()["error"]
    r = bob.post("/kb/hall/api/jobs", json={"kind": "sync"})
    assert r.status_code == 400 and "subscription" in r.json()["error"]
    assert not o.log.exists()
    assert bob.post("/kb/hall/api/jobs", json={"kind": "validate"}).status_code == 202     # calls no model
    assert o.worker.wait_idle(60)


def test_the_free_kinds_are_known_kinds():
    assert set(J.FREE_KINDS) < set(J.KINDS)


# What claude sees --------------------------------------------------------------------------------

def test_a_job_gets_the_login_and_none_of_the_servers_secrets(org):
    from acadus_kb.kb import KB
    o = org()
    env, hidden = o.worker._env(KB(o.cfg.kbs_dir / "hall"), o.admin.get_kb("hall"), actor=OWNER)
    assert env["CLAUDE_CODE_OAUTH_TOKEN"] == LOGIN and LOGIN in hidden
    assert "ANTHROPIC_API_KEY" not in env and "ACADUS_SERVER_TOKEN" not in env and "ACADUS_SESSION_SECRET" not in env
    assert env["CLAUDE_CONFIG_DIR"] == str(o.cfg.data_dir / "claude")
    forced = json.loads(env["ACADUS_SERVER_PROVIDER"])
    assert forced["provider.kind"] == "claude-cli" and forced["provider.isolation"] == "auto"
    assert forced["provider.claude_bin"] == o.cfg.provider.claude_bin


def test_ask_runs_claude_on_the_hosted_kb(org):
    o = org()
    # The KB's own file cannot choose the program that runs, nor its isolation.
    toml = o.cfg.kbs_dir / "hall" / "acadus-kb.toml"
    text = toml.read_text()
    toml.write_text("\n".join('claude_bin = "/bin/false"\nisolation = "bare"' if x.startswith("claude_bin") else x
                              for x in text.splitlines() if not x.startswith("isolation")) + "\n")
    events = ask(o.root())
    assert events[-1]["type"] == "result" and events[-1]["engine"] == "claude -p", events
    log = json.loads(o.log.read_text())
    env, argv = log["env"], log["argv"]
    assert env["CLAUDE_CODE_OAUTH_TOKEN"] == LOGIN and "ANTHROPIC_API_KEY" not in env and "--bare" not in argv
    dump = json.dumps(env)
    assert TOKEN not in dump and SESSION_SECRET not in dump and "ACADUS_SERVER_ASK" not in dump
    assert argv[argv.index("--model") + 1] == "claude-ask-model"
    # The MCP server opened the hosted KB with Ask's own tools and nothing that writes.
    assert log["server"]["args"] == ["-m", "acadus_kb.server.mcprun"]
    assert "get" in log["tools"] and not {"mark", "propose"} & set(log["tools"])
    assert IDS["target"] in log["get"] and '"isError": true' not in log["get"]
    assert not (o.cfg.kbs_dir / "hall" / "overlay" / "personal.sqlite").exists()


def test_a_question_that_takes_too_long_is_stopped(org):
    o = org(sleep=30, limits={"ask_timeout_s": 1})
    started = time.time()
    events = ask(o.root())
    assert events[-1]["type"] == "error" and "web.ask_timeout_s" in events[-1]["text"]
    assert time.time() - started < 20


def test_the_mcp_server_reads_the_askers_state_and_role(org):
    """Personal state comes from the database, for the asker alone, and an upstream the server did not check is closed."""
    from acadus_kb.server import hosting, kbweb, mcprun
    o = org()
    row = o.admin.get_kb("hall")
    kb = hosting.open_kb(o.cfg, o.db, row, user=BOB)
    kb.personal_backend.set_reading(BOB, IDS["target"], {"status": "reading", "added_at": "2026-01-01", "read_at": None, "priority": 7})
    kbweb.force_provider(o.cfg, kb, row)
    spec = json.loads(kb.mcp_launcher(user=BOB, role="reader", layers=(), tools=["get", "queue", "propose"])["env"][mcprun.ENV])
    assert spec["user"] == BOB and spec["upstreams"] == {} and LOGIN not in json.dumps(spec)
    seen = {}

    def capture(kb, **kw):
        seen.update(kw, kb=kb)
    import acadus_kb.mcp_server as M
    original, M.build_server = M.build_server, capture
    try:
        mcprun.build(spec)
    finally:
        M.build_server = original
    assert seen["role"] == "reader" and seen["tools"] == ["get", "queue", "propose"]
    assert seen["kb"].personal_backend.get_reading(BOB, IDS["target"])["priority"] == 7
    with pytest.raises(KBError):
        seen["kb"].personal_backend.get_reading(OWNER, IDS["target"])
    from types import SimpleNamespace
    assert seen["kb"].upstream_resolver(SimpleNamespace(name="elsewhere")) is None
