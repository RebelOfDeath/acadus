"""Ask end to end: engine selection, the web page's API (events, history),
the `acadus-kb ask` command, and the claude -p engine's event translation
after the move to ask.py."""
import json
import re
import stat
import sys
import time

import fake_anthropic as fa
import pytest
from fake_openai import FakeOpenAI
from test_golden_mcp import IDS

from acadus_kb import ask as ask_mod
from acadus_kb.cli import main
from acadus_kb.kb import KB, KBError

TOKEN = "ask-token"


@pytest.fixture
def server(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret-1234567890")
    fake = FakeOpenAI().start()
    fake.chat_turns = []
    yield fake
    fake.stop()


def configure(kb, **provider):
    """Sets keys under [provider] and, from `web={...}`, replaces the [web]
    table, by editing the KB's config file; returns a fresh KB. Safe to call
    again on the same KB."""
    web = provider.pop("web", None)
    cfg = kb.root / "acadus-kb.toml"
    text = cfg.read_text()
    start = text.index("[provider]\n") + len("[provider]\n")
    end = text.find("\n[", start)
    end = len(text) if end == -1 else end
    section = text[start:end]
    for key, value in provider.items():
        line = f"{key} = {json.dumps(value)}"
        if re.search(rf"(?m)^{key} = .*$", section):
            section = re.sub(rf"(?m)^{key} = .*$", lambda m: line, section, count=1)
        else:
            section = line + "\n" + section
    text = text[:start] + section + text[end:]
    if web is not None:
        text = re.sub(r"\n\[web\]\n[^\[]*", "\n", text).rstrip("\n") + "\n"
        text += "\n[web]\n" + "\n".join(f"{k} = {json.dumps(v)}" for k, v in web.items()) + "\n"
    cfg.write_text(text)
    return KB(kb.root)


def openai_kb(kb, server, **extra):
    return configure(kb, kind="openai-compatible", base_url=server.url, retry_backoff_s=0, **extra)


# Engine selection ---------------------------------------------------------------------------

@pytest.mark.parametrize("kind,engine,expected", [
    ("claude-cli", "auto", "claude-cli"),
    ("anthropic-sdk", "auto", "harness"),
    ("openai-compatible", "auto", "harness"),
    ("claude-cli", "claude-cli", "claude-cli"),
    ("openai-compatible", "claude-cli", "claude-cli"),
    ("anthropic-sdk", "claude-cli", "claude-cli"),
    ("openai-compatible", "harness", "harness"),
    ("anthropic-sdk", "harness", "harness"),
])
def test_the_engine_selection_matrix(golden_kb, kind, engine, expected):
    kb = configure(golden_kb, kind=kind, web={"ask_engine": engine})
    assert ask_mod.engine_for(kb) == expected


def test_the_default_engine_setting_is_auto(golden_kb):
    assert golden_kb.config.get("web.ask_engine") == "auto"
    assert ask_mod.engine_for(golden_kb) == "claude-cli"


def test_the_harness_with_the_claude_cli_provider_is_a_clear_error(golden_kb):
    kb = configure(golden_kb, kind="claude-cli", web={"ask_engine": "harness"})
    with pytest.raises(KBError) as e:
        ask_mod.engine_for(kb)
    msg = str(e.value)
    assert "anthropic-sdk" in msg and "openai-compatible" in msg and "claude-cli" in msg and "web.ask_engine" in msg
    with pytest.raises(KBError, match="web.ask_engine must be one of"):
        ask_mod.engine_for(configure(golden_kb, web={"ask_engine": "magic"}))


def test_the_models_each_engine_uses(golden_kb):
    assert ask_mod.ask_model(golden_kb, "harness") == ("claude-opus-5-5", "high")
    # claude -p keeps what Ask has always used, so a local KB's questions cost what they did.
    synth = golden_kb.config.get("provider.model_synth")
    assert ask_mod.ask_model(golden_kb, "claude-cli") == (synth, "medium")
    kb = configure(golden_kb, model_ask="gpt-5.5", effort_ask="low", effort="xhigh")
    assert ask_mod.ask_model(kb, "harness") == ("gpt-5.5", "low")
    assert ask_mod.ask_model(kb, "claude-cli") == (synth, "xhigh")


def test_prepare_reports_configuration_problems_before_any_work(golden_kb, server, monkeypatch):
    kb = openai_kb(golden_kb, server, model_ask="vendor/unlisted")
    with pytest.raises(KBError) as e:
        ask_mod.prepare(kb)
    assert "vendor/unlisted" in str(e.value) and '[pricing."vendor/unlisted"]' in str(e.value)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    sdk_kb = configure(golden_kb, kind="anthropic-sdk")
    fa.install(monkeypatch, [])
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    with pytest.raises(KBError, match="ANTHROPIC_API_KEY"):
        ask_mod.prepare(sdk_kb)


# The web page ---------------------------------------------------------------------------------

def web_client(kb):
    from starlette.testclient import TestClient

    from acadus_kb.web import build_app
    return TestClient(build_app(kb, TOKEN), base_url="http://127.0.0.1", headers={"x-acadus-token": TOKEN})


def stream_events(client, stream_id):
    body = client.get(f"/api/stream/{stream_id}").text
    events, kind = [], None
    for line in body.splitlines():
        if line.startswith("event:"):
            kind = line[6:].strip()
        elif line.startswith("data:") and kind != "end":
            events.append(json.loads(line[5:]))
        elif not line.strip():
            kind = None
    return events


def wait_for_asks(client, n=1, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        got = client.get("/api/asks").json()
        if len(got) >= n:
            return got
        time.sleep(0.05)
    raise AssertionError("the ask was not saved")


def test_the_page_asks_through_the_harness_and_the_history_lists_the_run(golden_kb, server):
    kb = openai_kb(golden_kb, server)
    server.chat_turns = [{"text": "Looking. ", "tool_calls": [{"name": "search", "arguments": {"query": "triage"}}]},
                         {"text": f"Triage halves latency [[{IDS['target']}]]."}]
    c = web_client(kb)
    r = c.post("/api/ask", json={"question": "What does triage do?", "about": "pull-request-triage"})
    assert r.status_code == 200
    events = stream_events(c, r.json()["id"])
    types = [e["type"] for e in events]
    assert types[0] == "text" and "tool_use" in types and "tool_result" in types and types[-2:] == ["final", "result"]
    assert events[-1]["model"] == "claude-opus-5-5" and events[-1]["turns"] == 2
    # The scoped question reaches the model, with the concept's label.
    first_user = server.requests[0]["body"]["messages"][1]["content"]
    assert first_user.startswith("What does triage do?") and "(Scope: focus on pull-request-triage" in first_user
    assert server.requests[0]["body"]["messages"][0]["content"] == kb.load_prompt("ask")
    saved = wait_for_asks(c)[0]
    assert saved["question"] == "What does triage do?" and saved["about"] == "pull-request-triage"
    assert saved["answer"] == f"Triage halves latency [[{IDS['target']}]]."
    assert [t["type"] for t in saved["tools"]] == ["tool_use", "tool_result"]
    assert saved["result"]["engine"] == "harness, openai-compatible" and saved["result"]["cost_usd"] > 0


def test_the_page_gets_a_400_for_an_engine_that_cannot_work(golden_kb):
    kb = configure(golden_kb, kind="claude-cli", web={"ask_engine": "harness"})
    r = web_client(kb).post("/api/ask", json={"question": "hi"})
    assert r.status_code == 400 and "anthropic-sdk" in r.json()["error"]
    assert web_client(golden_kb).post("/api/ask", json={"question": "  "}).json()["error"] == "empty question"


def test_an_endpoint_failure_reaches_the_page_as_an_error_event_and_is_not_saved(golden_kb, server):
    kb = openai_kb(golden_kb, server)
    server.force_status = 401
    c = web_client(kb)
    sid = c.post("/api/ask", json={"question": "hi"}).json()["id"]
    events = stream_events(c, sid)
    assert events[-1]["type"] == "error" and "refused the credentials" in events[-1]["text"]
    assert c.get("/api/asks").json() == []


def test_the_page_asks_through_the_anthropic_harness(golden_kb, monkeypatch):
    kb = configure(golden_kb, kind="anthropic-sdk")
    client = fa.install(monkeypatch, [fa.turn(fa.thinking(), fa.text("Answer from Opus"))])
    c = web_client(kb)
    events = stream_events(c, c.post("/api/ask", json={"question": "hi"}).json()["id"])
    assert events[-1]["engine"] == "harness, anthropic-sdk" and client.calls[0]["model"] == "claude-opus-5-5"
    assert wait_for_asks(c)[0]["answer"] == "Answer from Opus"


FAKE_CLAUDE = '''#!{python}
import json, sys
def out(o): print(json.dumps(o), flush=True)
out({{"type": "stream_event", "event": {{"delta": {{"type": "text_delta", "text": "Partial "}}}}}})
out({{"type": "assistant", "message": {{"content": [{{"type": "tool_use", "id": "t1", "name": "mcp__acadus-kb__search", "input": {{"query": "x"}}}}]}}}})
out({{"type": "user", "message": {{"content": [{{"type": "tool_result", "tool_use_id": "t1", "content": [{{"type": "text", "text": "{{\\"results\\": [1, 2]}}"}}]}}]}}}})
out({{"type": "result", "result": "Final answer", "num_turns": 2, "duration_ms": 1234, "total_cost_usd": 0.0421, "is_error": False, "subtype": "success"}})
'''


@pytest.fixture
def fake_claude(tmp_path):
    exe = tmp_path / "claude"
    exe.write_text(FAKE_CLAUDE.format(python=sys.executable))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    return exe


def test_the_claude_cli_engine_translates_events_as_before(golden_kb, fake_claude):
    kb = configure(golden_kb, claude_bin=str(fake_claude))
    c = web_client(kb)
    events = stream_events(c, c.post("/api/ask", json={"question": "hi"}).json()["id"])
    assert events == [
        {"type": "text", "delta": "Partial "},
        {"type": "tool_use", "name": "search", "input": {"query": "x"}},
        {"type": "tool_result", "name": "search", "summary": "2 results", "ms": events[2]["ms"]},
        {"type": "final", "text": "Final answer"},
        {"type": "result", "model": kb.config.get("provider.model_synth"), "turns": 2, "duration_ms": 1234, "cost_usd": 0.0421,
         "is_error": False, "subtype": "success", "engine": "claude -p"}]
    saved = wait_for_asks(c)[0]
    assert saved["answer"] == "Final answer" and saved["result"]["cost_usd"] == 0.0421


def test_the_claude_cli_arguments_are_unchanged(golden_kb, tmp_path):
    args = ask_mod.ask_args(golden_kb, "Q?", str(tmp_path))
    flags = dict(zip(args[2:], args[3:]))
    assert flags["--model"] == golden_kb.config.get("provider.model_synth") and flags["--effort"] == "medium" and flags["--max-turns"] == "16"
    assert flags["--max-budget-usd"] == "1.00" and args[-1] == "Q?"
    assert flags["--allowedTools"] == ",".join(f"mcp__acadus-kb__{t}" for t in ask_mod.ASK_TOOLS)
    from acadus_kb import web
    assert web.ask_args is ask_mod.ask_args and web.ASK_TOOLS is ask_mod.ASK_TOOLS


def test_an_explicit_claude_cli_engine_runs_claude_whatever_the_provider(golden_kb, server, fake_claude):
    kb = openai_kb(golden_kb, server, claude_bin=str(fake_claude), web={"ask_engine": "claude-cli"})
    c = web_client(kb)
    events = stream_events(c, c.post("/api/ask", json={"question": "hi"}).json()["id"])
    assert events[-1]["engine"] == "claude -p" and server.requests == []


# The command ------------------------------------------------------------------------------------

def run_cli(capsys, kb, *argv):
    code = main(["--kb", str(kb.root), *argv])
    cap = capsys.readouterr()
    return code, cap.out, cap.err


def test_ask_prints_the_answer_and_the_tool_calls(golden_kb, server, capsys):
    kb = openai_kb(golden_kb, server)
    server.chat_turns = [{"tool_calls": [{"name": "get", "arguments": {"id": IDS["target"]}}]}, {"text": "The answer."}]
    code, out, err = run_cli(capsys, kb, "ask", "What is it?")
    assert code == 0 and "The answer." in out
    assert f'tool: get(id="{IDS["target"]}")' in err and f"paper {IDS['target']}" in err
    last = json.loads(out.strip().splitlines()[-1])
    assert last["status"] == "success" and last["answer"] == "The answer." and last["turns"] == 2
    assert last["tools"] == [{"name": "get", "input": {"id": IDS["target"]}, "summary": f"paper {IDS['target']}",
                              "ms": last["tools"][0]["ms"]}]
    assert last["engine"] == "harness, openai-compatible" and last["model"] == "claude-opus-5-5"


def test_ask_json_prints_one_line(golden_kb, server, capsys):
    kb = openai_kb(golden_kb, server)
    server.chat_turns = [{"text": "Short."}]
    code, out, err = run_cli(capsys, kb, "ask", "Q", "--json", "--about", "pull-request-triage")
    assert code == 0 and err == "" and len(out.strip().splitlines()) == 1
    assert json.loads(out)["about"] == "pull-request-triage"


def test_ask_with_a_partial_run_exits_nonzero_and_says_why(golden_kb, server, capsys):
    kb = openai_kb(golden_kb, server, web={"ask_max_turns": 1})
    server.chat_turns = [{"text": "so far", "tool_calls": [{"name": "queue", "arguments": {}}]}]
    code, out, err = run_cli(capsys, kb, "ask", "Q", "--json")
    res = json.loads(out)
    assert code == 1 and res["status"] == "partial" and "model turns" in res["reason"] and res["answer"] == "so far"


def test_ask_reports_engine_and_endpoint_failures_as_failures(golden_kb, server, capsys):
    kb = configure(golden_kb, kind="claude-cli", web={"ask_engine": "harness"})
    code, out, _ = run_cli(capsys, kb, "ask", "Q")
    assert code == 1 and json.loads(out.strip().splitlines()[-1])["status"] == "failure"
    server.force_status = 401
    code, out, _ = run_cli(capsys, openai_kb(golden_kb, server), "ask", "Q", "--json")
    assert code == 1 and "refused the credentials" in json.loads(out)["reason"]
    code, out, _ = run_cli(capsys, golden_kb, "ask", "   ")
    assert code == 1 and "empty question" in json.loads(out.strip().splitlines()[-1])["reason"]


def test_ask_for_a_person_in_a_shared_kb_sees_their_reading_state(golden_kb, server, capsys):
    assert main(["-q", "--kb", str(golden_kb.root), "kind", "set", "shared", "--owner", "ann@example.com"]) == 0
    capsys.readouterr()
    kb = openai_kb(KB(golden_kb.root), server)
    main(["-q", "--kb", str(kb.root), "mark", IDS["target"], "read", "--user", "bob@example.com"])
    capsys.readouterr()
    server.chat_turns = [{"tool_calls": [{"name": "get", "arguments": {"id": IDS["target"]}}]}, {"text": "ok"}]
    code, out, err = run_cli(capsys, kb, "ask", "Q", "--json", "--user", "bob@example.com")
    assert code == 0, (out, err)
    seen = json.loads(next(m["content"] for m in server.requests[1]["body"]["messages"] if m["role"] == "tool"))
    assert seen["frontmatter"]["reading"]["status"] == "read"
