"""The claude-cli provider against a fake `claude` executable: the argument
list, stdin delivery, the working directory, and result parsing."""
import json
import os
import stat
import sys

import pytest

from acadus_kb.config import Config
from acadus_kb.providers import ProviderError
from acadus_kb.providers.claude_cli import ClaudeCLI

FAKE = r'''#!{python}
import json, os, sys
args = sys.argv[1:]
if args == ["--version"]:
    print("2.1.274 (Claude Code)"); sys.exit(0)
stdin = sys.stdin.read()
record = {{"args": args, "cwd": os.getcwd(), "stdin_len": len(stdin), "stdin_tail": stdin[-20:]}}
open({log!r}, "a").write(json.dumps(record) + "\n")
mode = os.environ.get("FAKE_MODE", "ok")
if mode == "nologin":
    print(json.dumps({{"type": "result", "is_error": True, "result": "Not logged in · Please run /login"}})); sys.exit(1)
if mode == "turns" and args[args.index("--max-turns") + 1] != "3":
    print(json.dumps({{"type": "result", "subtype": "error_max_turns", "is_error": True, "stop_reason": "tool_use",
                      "total_cost_usd": 0.1}})); sys.exit(1)
if mode == "bad":
    print(json.dumps({{"type": "result", "is_error": False, "structured_output": {{"answer": 3}}, "total_cost_usd": 0.001}})); sys.exit(0)
schema = json.loads(args[args.index("--json-schema") + 1])
print(json.dumps({{"type": "result", "subtype": "success", "is_error": False, "result": "",
    "structured_output": {{"answer": "ok"}}, "total_cost_usd": 0.0123, "session_id": "s-1", "num_turns": 1,
    "usage": {{"input_tokens": 1000, "output_tokens": 50, "cache_read_input_tokens": 900}},
    "modelUsage": {{"claude-sonnet-5": {{"inputTokens": 1000}}}}}}))
'''

SCHEMA = {"$id": "t.schema.json", "type": "object", "additionalProperties": False, "required": ["answer"],
          "properties": {"answer": {"type": "string"}}}


@pytest.fixture
def fake_claude(tmp_path):
    log = tmp_path / "calls.jsonl"
    exe = tmp_path / "claude"
    exe.write_text(FAKE.format(python=sys.executable, log=str(log)))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    return exe, log


def provider(exe, **over):
    return ClaudeCLI(Config({"provider": {"claude_bin": str(exe), "retries": 2, "retry_backoff_s": 0, **over}}))


def test_invocation_shape_and_parsing(fake_claude, monkeypatch):
    exe, log = fake_claude
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    p = provider(exe)
    assert p.isolation() == "safe-mode"
    text = "x" * 300_000 + "END-OF-TEXT"
    parsed, usage = p.complete_structured("SYSTEM PROMPT", text, SCHEMA, "claude-sonnet-5", "medium", 0.5,
                                          "Extract the PaperCard for: T (A, 2026). The paper text follows.")
    assert parsed == {"answer": "ok"}
    assert usage.total_cost_usd == 0.0123 and usage.cache_read_input_tokens == 900 and usage.session_id == "s-1"
    call = json.loads(log.read_text().splitlines()[0])
    a = call["args"]
    assert a[0] == "-p" and a[1] == "--safe-mode"
    assert a[a.index("--model") + 1] == "claude-sonnet-5"
    assert a[a.index("--effort") + 1] == "medium"
    assert a[a.index("--tools") + 1] == ""
    assert "--strict-mcp-config" in a and "--no-session-persistence" in a
    assert a[a.index("--max-turns") + 1] == "2"
    assert a[a.index("--max-budget-usd") + 1] == "0.50"
    assert a[a.index("--output-format") + 1] == "json"
    assert "--fallback-model" not in a and "--mcp-config" not in a
    assert json.loads(a[a.index("--json-schema") + 1]) == SCHEMA
    assert a[-1].startswith("Extract the PaperCard for:")
    assert call["stdin_len"] == len(text) and call["stdin_tail"].endswith("END-OF-TEXT")
    assert "acadus-kb-call-" in call["cwd"] and not os.path.exists(call["cwd"])


def test_bare_when_api_key_set(fake_claude, monkeypatch):
    exe, log = fake_claude
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    provider(exe).complete_structured("S", "u", SCHEMA, "claude-sonnet-5", "low", 0.1, "anchor")
    assert json.loads(log.read_text().splitlines()[0])["args"][1] == "--bare"


def test_schema_invalid_output_is_a_failed_call(fake_claude, monkeypatch):
    exe, log = fake_claude
    monkeypatch.setenv("FAKE_MODE", "bad")
    with pytest.raises(ProviderError) as e:
        provider(exe, retries=2).complete_structured("S", "u", SCHEMA, "m", "low", 0.1, "a")
    assert len(e.value.attempts) == 2 and "schema" in e.value.attempts[0]["error"]


def test_not_logged_in_is_fatal_without_retries(fake_claude, monkeypatch):
    exe, log = fake_claude
    monkeypatch.setenv("FAKE_MODE", "nologin")
    with pytest.raises(ProviderError) as e:
        provider(exe, retries=3).complete_structured("S", "u", SCHEMA, "m", "low", 0.1, "a")
    assert e.value.fatal and len(log.read_text().splitlines()) == 1


def test_max_turns_error_raises_the_limit_instead_of_repeating(fake_claude, monkeypatch):
    exe, log = fake_claude
    monkeypatch.setenv("FAKE_MODE", "turns")
    cli = ClaudeCLI(Config({"provider": {"claude_bin": str(exe), "retries": 3, "retry_backoff_s": 0}}))
    parsed, usage = cli.complete_structured("sys", "text", SCHEMA, "claude-sonnet-5", "medium", 0.5, "anchor")
    assert parsed == {"answer": "ok"}
    turns = [c["args"][c["args"].index("--max-turns") + 1] for c in map(json.loads, log.read_text().splitlines())]
    assert turns == ["2", "3"] and usage.attempts == 2
