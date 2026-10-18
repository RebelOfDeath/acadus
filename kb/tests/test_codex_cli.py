"""The codex-cli provider against a fake `codex` executable: the argument
list, stdin delivery, strict schemas, event parsing, and fatal errors; the
Codex model defaults and `init --provider`; doctor; and the `codex exec` Ask
engine's event translation."""
import json
import os
import stat
import sys

import pytest
from test_ask import configure, stream_events, wait_for_asks, web_client

from acadus_kb import ask as ask_mod
from acadus_kb.config import CODEX_MODELS, Config
from acadus_kb.doctor import check
from acadus_kb.init import init
from acadus_kb.kb import KB, KBError
from acadus_kb.providers import ProviderError, get_provider
from acadus_kb.providers.codex_cli import CodexCLI

FAKE = r'''#!{python}
import json, os, sys
args = sys.argv[1:]
if args == ["--version"]:
    print("codex-cli 0.157.1"); sys.exit(0)
if args[:2] == ["login", "status"]:
    print("Logged in using ChatGPT"); sys.exit(0)
stdin = sys.stdin.read()
schema = json.load(open(args[args.index("--output-schema") + 1])) if "--output-schema" in args else None
instructions = [a for a in args if a.startswith("model_instructions_file=")][0].split("=", 1)[1]
record = {{"args": args, "cwd": os.getcwd(), "stdin_len": len(stdin), "stdin_tail": stdin[-20:], "schema": schema,
           "instructions": open(json.loads(instructions)).read(), "codex_home": os.environ.get("CODEX_HOME")}}
open({log!r}, "a").write(json.dumps(record) + "\n")
def out(o): print(json.dumps(o), flush=True)
mode = os.environ.get("FAKE_MODE", "ok")
out({{"type": "thread.started", "thread_id": "th-1"}})
out({{"type": "turn.started"}})
if mode == "unauthorized":
    out({{"type": "turn.failed", "error": {{"message": "unexpected status 401 Unauthorized: Missing bearer"}}}}); sys.exit(1)
if mode == "claude":
    msg = json.dumps({{"type": "error", "status": 400, "error": {{"type": "invalid_request_error",
        "message": "The 'claude-sonnet-5-5' model is not supported when using Codex with a ChatGPT account."}}}})
    out({{"type": "turn.failed", "error": {{"message": msg}}}}); sys.exit(1)
if mode == "flaky" and not os.path.exists({log!r} + ".seen"):
    open({log!r} + ".seen", "w").write("1")
    out({{"type": "turn.failed", "error": {{"message": "stream disconnected before completion"}}}}); sys.exit(1)
reply = {{"answer": "ok", "note": None}} if mode != "bad" else {{"answer": 3, "note": None}}
if mode == "text":
    reply = "Here it is: ```json\n" + json.dumps({{"answer": "ok"}}) + "\n```"
out({{"type": "item.completed", "item": {{"id": "item_0", "type": "agent_message",
     "text": reply if isinstance(reply, str) else json.dumps(reply)}}}})
out({{"type": "turn.completed", "usage": {{"input_tokens": 1000, "cached_input_tokens": 900, "output_tokens": 50,
     "reasoning_output_tokens": 20}}}})
'''

SCHEMA = {"$id": "t.schema.json", "type": "object", "additionalProperties": False, "required": ["answer"],
          "properties": {"answer": {"type": "string"}, "note": {"type": "string"}}}


@pytest.fixture
def fake_codex(tmp_path, monkeypatch):
    log = tmp_path / "calls.jsonl"
    exe = tmp_path / "codex"
    exe.write_text(FAKE.format(python=sys.executable, log=str(log)))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    monkeypatch.delenv("FAKE_MODE", raising=False)
    return exe, log


def provider(exe, **over):
    return CodexCLI(Config({"provider": {"kind": "codex-cli", "codex_bin": str(exe), "retries": 2,
                                         "retry_backoff_s": 0, **over}}))


def calls(log):
    return [json.loads(line) for line in log.read_text().splitlines()]


def test_invocation_shape_and_parsing(fake_codex):
    exe, log = fake_codex
    text = "x" * 300_000 + "END-OF-TEXT"
    parsed, usage = provider(exe).complete_structured("SYSTEM PROMPT", text, SCHEMA, "gpt-6-sol", "high", 0.5,
                                                      "Extract the PaperCard for: T (A, 2026). The paper text follows.")
    assert parsed == {"answer": "ok"}   # the null strict mode added for the optional `note` is gone
    assert usage.input_tokens == 100 and usage.cache_read_input_tokens == 900 and usage.output_tokens == 50
    assert usage.session_id == "th-1" and usage.total_cost_usd is None and usage.provider == "codex-cli"
    call = calls(log)[0]
    a = call["args"]
    assert a[0] == "exec" and "--json" in a and "--ephemeral" in a and "--skip-git-repo-check" in a
    assert "--ignore-user-config" in a and "--ignore-rules" in a
    assert a[a.index("--sandbox") + 1] == "read-only" and a[a.index("--model") + 1] == "gpt-6-sol"
    settings = [a[i + 1] for i, x in enumerate(a) if x == "-c"]
    assert 'model_reasoning_effort="high"' in settings and "project_doc_max_bytes=0" in settings
    assert 'web_search="disabled"' in settings and "features.shell_tool=false" in settings and "features.code_mode_host=false" in settings
    assert call["instructions"] == "SYSTEM PROMPT"
    assert call["schema"]["required"] == ["answer", "note"] and call["schema"]["properties"]["note"]["type"] == ["string", "null"]
    assert "$id" not in call["schema"]
    assert a[-1].startswith("Extract the PaperCard for:")
    assert call["stdin_len"] == len(text) and call["stdin_tail"].endswith("END-OF-TEXT")
    assert "acadus-kb-call-" in call["cwd"] and not os.path.exists(call["cwd"])
    assert call["codex_home"] == os.environ.get("CODEX_HOME")


def test_cost_comes_from_pricing_and_codex_home_is_passed(fake_codex, tmp_path):
    exe, log = fake_codex
    p = CodexCLI(Config({"provider": {"codex_bin": str(exe), "codex_home": str(tmp_path / "home")},
                         "pricing": {"gpt-6-sol": {"input": 1.0, "output": 10.0}}}))
    _, usage = p.complete_structured("S", "u", SCHEMA, "gpt-6-sol", "low", 0.1, "anchor")
    assert usage.total_cost_usd == pytest.approx((1000 * 1.0 + 50 * 10.0) / 1e6)
    assert calls(log)[0]["codex_home"] == str(tmp_path / "home")


def test_a_reply_that_fails_the_schema_is_retried_then_fails(fake_codex, monkeypatch):
    exe, log = fake_codex
    monkeypatch.setenv("FAKE_MODE", "bad")
    with pytest.raises(ProviderError) as e:
        provider(exe).complete_structured("S", "u", SCHEMA, "gpt-6-sol", "low", 0.1, "anchor")
    assert not e.value.fatal and len(calls(log)) == 2 and "fails the schema" in str(e.value)


def test_a_transient_failure_is_retried(fake_codex, monkeypatch):
    exe, _ = fake_codex
    monkeypatch.setenv("FAKE_MODE", "flaky")
    parsed, usage = provider(exe).complete_structured("S", "u", SCHEMA, "gpt-6-sol", "low", 0.1, "anchor")
    assert parsed == {"answer": "ok"} and usage.attempts == 2


@pytest.mark.parametrize("mode,words", [("unauthorized", "401 Unauthorized"), ("claude", "not supported")])
def test_auth_and_model_errors_are_fatal_without_retries(fake_codex, monkeypatch, mode, words):
    exe, log = fake_codex
    monkeypatch.setenv("FAKE_MODE", mode)
    with pytest.raises(ProviderError) as e:
        provider(exe).complete_structured("S", "u", SCHEMA, "gpt-6-sol", "low", 0.1, "anchor")
    assert e.value.fatal and len(calls(log)) == 1 and words in str(e.value)


def test_a_schema_with_no_strict_form_goes_in_the_prompt(fake_codex, monkeypatch):
    exe, log = fake_codex
    monkeypatch.setenv("FAKE_MODE", "text")
    loose = {"type": "object", "required": ["answer"], "properties": {"answer": {"type": "string"}},
             "additionalProperties": True}
    parsed, _ = provider(exe).complete_structured("S", "u", loose, "gpt-6-sol", "low", 0.1, "anchor")
    call = calls(log)[0]
    assert parsed == {"answer": "ok"} and "--output-schema" not in call["args"]
    assert call["instructions"].startswith("S\n\nReply with one JSON object") and '"answer"' in call["instructions"]


# Configuration --------------------------------------------------------------------------------

def test_codex_cli_defaults_to_codex_models_unless_the_file_names_one():
    cfg = Config({"provider": {"kind": "codex-cli", "model_card": "gpt-5.6-sol"}})
    assert cfg.get("provider.model_card") == "gpt-5.6-sol"
    for key in ("model_light", "model_synth", "model_ask"):
        assert cfg.get(f"provider.{key}") == CODEX_MODELS[key]
    assert Config({}).get("provider.model_card") == "claude-sonnet-5-5"


def test_init_with_the_codex_provider_writes_codex_models(tmp_path):
    init(tmp_path / "kb", name="T", git=False, provider="codex-cli")
    kb = KB(tmp_path / "kb")
    assert kb.config.get("provider.kind") == "codex-cli" and kb.config.get("provider.codex_bin") == "codex"
    assert {k: kb.config.get(f"provider.{k}") for k in CODEX_MODELS} == CODEX_MODELS
    assert isinstance(get_provider(kb), CodexCLI)


def test_doctor_checks_the_codex_cli(fake_codex, tmp_path, monkeypatch):
    exe, _ = fake_codex
    home = tmp_path / "home"
    home.mkdir()
    init(tmp_path / "kb", name="T", git=False, provider="codex-cli")
    cfg = tmp_path / "kb" / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('codex_bin = "codex"', f'codex_bin = "{exe}"\ncodex_home = "{home}"'))
    c = {x["check"]: x for x in check(KB(tmp_path / "kb"))["checks"]}
    assert c["provider"]["ok"] and c["codex binary"]["ok"] and c["codex version"]["ok"] and c["auth"]["ok"]
    assert c["context isolation"]["ok"] and "models" not in c
    assert c["ask engine"]["detail"].startswith("codex-cli")
    (home / "AGENTS.md").write_text("Always answer in French.\n")
    cfg.write_text(cfg.read_text().replace('model_card = "gpt-6-sol"', 'model_card = "claude-sonnet-5-5"'))
    c = {x["check"]: x for x in check(KB(tmp_path / "kb"))["checks"]}
    assert c["context isolation"]["level"] == "warning" and "AGENTS.md" in c["context isolation"]["detail"]
    assert c["models"]["level"] == "error" and "claude-sonnet-5-5" in c["models"]["detail"]


# Ask through codex exec -----------------------------------------------------------------------

FAKE_ASK = '''#!{python}
import json, os, sys
open({log!r}, "w").write(json.dumps(sys.argv[1:]))
def out(o): print(json.dumps(o), flush=True)
out({{"type": "thread.started", "thread_id": "th-2"}})
out({{"type": "turn.started"}})
out({{"type": "item.completed", "item": {{"id": "i0", "type": "agent_message", "text": "Looking."}}}})
for n in range(int(os.environ.get("FAKE_CALLS", "1"))):
    call = {{"id": f"t{{n}}", "type": "mcp_tool_call", "server": "acadus-kb", "tool": "search", "arguments": {{"query": "x"}}}}
    out({{"type": "item.started", "item": {{**call, "status": "in_progress"}}}})
    out({{"type": "item.completed", "item": {{**call, "status": "completed",
         "result": {{"content": [{{"type": "text", "text": "{{\\"results\\": [1, 2]}}"}}]}}}}}})
out({{"type": "item.completed", "item": {{"id": "i9", "type": "agent_message", "text": "Final answer"}}}})
out({{"type": "turn.completed", "usage": {{"input_tokens": 500, "cached_input_tokens": 0, "output_tokens": 40}}}})
'''


@pytest.fixture
def fake_codex_ask(tmp_path, monkeypatch):
    log = tmp_path / "ask-args.json"
    exe = tmp_path / "codex-ask"
    exe.write_text(FAKE_ASK.format(python=sys.executable, log=str(log)))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    monkeypatch.delenv("FAKE_CALLS", raising=False)
    return exe, log


@pytest.mark.parametrize("engine,expected", [("auto", "codex-cli"), ("codex-cli", "codex-cli"),
                                             ("claude-cli", "claude-cli")])
def test_the_engine_for_the_codex_provider(golden_kb, engine, expected):
    assert ask_mod.engine_for(configure(golden_kb, kind="codex-cli", web={"ask_engine": engine})) == expected


def test_the_harness_is_refused_for_the_codex_provider(golden_kb):
    with pytest.raises(KBError, match="codex-cli provider has no chat API"):
        ask_mod.engine_for(configure(golden_kb, kind="codex-cli", web={"ask_engine": "harness"}))


def test_the_codex_engine_translates_events(golden_kb, fake_codex_ask):
    exe, log = fake_codex_ask
    kb = configure(golden_kb, kind="codex-cli", codex_bin=str(exe), model_ask="gpt-6-astra")
    c = web_client(kb)
    events = stream_events(c, c.post("/api/ask", json={"question": "hi"}).json()["id"])
    assert [e["type"] for e in events] == ["text", "tool_use", "tool_result", "text", "final", "result"]
    assert events[1] == {"type": "tool_use", "name": "search", "input": {"query": "x"}}
    assert events[2]["summary"] == "2 results" and events[4] == {"type": "final", "text": "Final answer"}
    assert events[-1]["engine"] == "codex exec" and events[-1]["model"] == "gpt-6-astra" and events[-1]["turns"] == 2
    assert wait_for_asks(c)[0]["answer"] == "Final answer"
    a = json.loads(log.read_text())
    settings = [a[i + 1] for i, x in enumerate(a) if x == "-c"]
    assert f"mcp_servers.acadus-kb.enabled_tools={json.dumps(list(ask_mod.ASK_TOOLS))}" in settings
    assert 'mcp_servers.acadus-kb.default_tools_approval_mode="approve"' in settings
    assert "features.shell_tool=false" in settings and "features.code_mode_host=false" not in settings
    assert any(s.startswith("mcp_servers.acadus-kb.args=") and '"serve", "mcp"' in s for s in settings)
    assert a[a.index("--model") + 1] == "gpt-6-astra" and a[-1] == "hi"


def test_the_codex_engine_stops_at_the_tool_call_limit(golden_kb, fake_codex_ask, monkeypatch):
    exe, _ = fake_codex_ask
    monkeypatch.setenv("FAKE_CALLS", "5")
    kb = configure(golden_kb, kind="codex-cli", codex_bin=str(exe), web={"ask_max_turns": 3})
    seen = []
    plan = ask_mod.prepare(kb)
    assert ask_mod.run(kb, plan, "hi", emit=seen.append) is None
    assert sum(e["type"] == "tool_result" for e in seen) == 3
    assert seen[-1]["type"] == "error" and "stopped after 3 tool calls" in seen[-1]["text"]


@pytest.mark.parametrize("text,ok", [
    ("They leave restricted attention for long sequences to future work (4 Why Self-Attention).", True),
    ("Averaging reduces effective resolution (2 Background).", True),
    ("A small sample (A.1 Extra data).", True),
    ("Long runs are slow (Section 6).", True),
    ("It was trained on 8 GPUs (8 P100).", False),
    ("We use (5 runs) only.", False),
])
def test_a_numbered_heading_in_parentheses_is_a_limitations_location(text, ok):
    from acadus_kb.validate import is_valid_limitations
    assert is_valid_limitations(text) is ok
