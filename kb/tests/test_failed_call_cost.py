"""A call that reached the model and failed is billed: its tokens and cost are
recorded in the run log, added to the run's spend, and counted by budgets."""
import json
import stat
import sys

import fake_anthropic as fa
import pytest
from fake_openai import FakeOpenAI
from test_cards import add_papers
from test_provider import FAKE, SCHEMA as CLI_SCHEMA

from acadus_kb.config import Config
from acadus_kb.llm import BudgetExhausted, Runner, estimate_cost
from acadus_kb.pipeline import sync
from acadus_kb.providers import ProviderError
from acadus_kb.providers.anthropic_sdk import AnthropicSDK
from acadus_kb.providers.claude_cli import ClaudeCLI
from acadus_kb.providers.openai_compat import OpenAICompatible
from acadus_kb.providers.scripted import ScriptedProvider

SCHEMA = {"$id": "t.schema.json", "type": "object", "additionalProperties": False, "required": ["answer"],
          "properties": {"answer": {"type": "string"}}}
PRICING = {"claude-sonnet-5-5": {"input": 2.0, "output": 10.0}, "gpt-x": {"input": 1.0, "output": 2.0}}


def sdk(monkeypatch, turns):
    fa.install(monkeypatch, turns)
    return AnthropicSDK(Config({"pricing": PRICING}))


def call(p, model="claude-sonnet-5-5"):
    return p.complete_structured("SYS", "TEXT", SCHEMA, model, "high", 0.5, "ANCHOR")


@pytest.mark.parametrize("blocks, stop, expect", [
    ([fa.text('{"answer": "x')], "max_tokens", "cut off"),
    ([fa.text("")], "refusal", "declined"),
    ([fa.text("not json")], "end_turn", "not JSON"),
    ([fa.text('{"answer": 3}')], "end_turn", "schema"),
])
def test_anthropic_sdk_failures_carry_their_usage_and_cost(monkeypatch, blocks, stop, expect):
    p = sdk(monkeypatch, [fa.turn(*blocks, stop=stop, usage=(2000, 500))])
    with pytest.raises(ProviderError, match=expect) as e:
        call(p)
    u = e.value.usage
    assert (u.input_tokens, u.output_tokens) == (2000, 500)
    assert u.total_cost_usd == pytest.approx((2000 * 2.0 + 500 * 10.0) / 1e6)
    assert sum(a["total_cost_usd"] for a in e.value.attempts) == pytest.approx(u.total_cost_usd)


def test_anthropic_sdk_unlisted_model_failure_has_tokens_and_no_cost(monkeypatch):
    p = sdk(monkeypatch, [fa.turn(fa.text("x"), stop="max_tokens", usage=(10, 20))])
    with pytest.raises(ProviderError) as e:
        call(p, model="claude-future-9")
    assert e.value.usage.output_tokens == 20 and e.value.usage.total_cost_usd is None


def test_openai_invalid_after_repair_carries_the_summed_usage(monkeypatch):
    server = FakeOpenAI().start()
    try:
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret-1234567890")
        server.invalid_first = 5
        p = OpenAICompatible(Config({"provider": {"base_url": server.url, "structured": "text", "retry_backoff_s": 0},
                                     "pricing": PRICING}), sleep=lambda s: None)
        with pytest.raises(ProviderError) as e:
            call(p, model="gpt-x")
        u = e.value.usage
        assert (u.input_tokens, u.output_tokens) == (2000, 200)
        assert u.total_cost_usd == pytest.approx(2 * (1000 * 1.0 + 100 * 2.0) / 1e6)
    finally:
        server.stop()


def test_openai_cut_off_carries_usage(monkeypatch):
    server = FakeOpenAI().start()
    try:
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret-1234567890")
        server.finish_reason = "length"
        p = OpenAICompatible(Config({"provider": {"base_url": server.url, "retry_backoff_s": 0}, "pricing": PRICING}),
                             sleep=lambda s: None)
        with pytest.raises(ProviderError, match="cut off") as e:
            call(p, model="gpt-x")
        assert e.value.usage.output_tokens == 100 and e.value.usage.total_cost_usd == pytest.approx(0.0012)
    finally:
        server.stop()


@pytest.fixture
def fake_claude(tmp_path):
    exe = tmp_path / "claude"
    exe.write_text(FAKE.format(python=sys.executable, log=str(tmp_path / "calls.jsonl")))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    return exe


def cli(exe):
    return ClaudeCLI(Config({"provider": {"claude_bin": str(exe), "retries": 3, "retry_backoff_s": 0}}))


def test_claude_cli_failed_attempts_are_billed_to_the_call_that_failed(fake_claude, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "bad")     # every attempt reports $0.001 and an invalid answer
    with pytest.raises(ProviderError) as e:
        cli(fake_claude).complete_structured("S", "T", CLI_SCHEMA, "claude-sonnet-5", "low", 0.5, "A")
    assert e.value.usage.total_cost_usd == pytest.approx(0.003)


def test_claude_cli_retry_that_succeeds_still_pays_for_the_failed_attempt(fake_claude, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "turns")   # error_max_turns ($0.1), then success ($0.0123)
    _, usage = cli(fake_claude).complete_structured("S", "T", CLI_SCHEMA, "claude-sonnet-5", "low", 0.5, "A")
    assert usage.total_cost_usd == pytest.approx(0.1123) and usage.attempts == 2


class MemoryLog:
    def __init__(self):
        self.data = {}
        self.calls = []

    def call(self, entry):
        self.calls.append(entry)


def failing(cost, tokens=(1000, 300)):
    from acadus_kb.providers import Usage

    def respond(stage, system, user, schema, anchor):
        raise ProviderError("the reply was cut off", [], usage=Usage(
            input_tokens=tokens[0], output_tokens=tokens[1], total_cost_usd=cost, provider="test"))
    return ScriptedProvider(respond)


def test_runner_logs_the_billed_usage_of_a_failed_call_and_adds_it_to_the_spend(kb):
    log = MemoryLog()
    runner = Runner(kb, failing(0.07), log)
    with pytest.raises(ProviderError):
        runner.call("card", "text", "anchor", "card:x")
    (entry,) = log.calls
    assert entry["ok"] is False and entry["total_cost_usd"] == 0.07
    assert entry["usage"]["input_tokens"] == 1000 and entry["usage"]["output_tokens"] == 300
    assert runner.spent == pytest.approx(0.07)


def test_a_failed_calls_cost_counts_against_the_run_budget(kb):
    est = estimate_cost(kb, "card", "text")
    runner = Runner(kb, failing(0.07), MemoryLog(), budget_usd=est * 1.5 + 0.05)
    with pytest.raises(ProviderError):
        runner.call("card", "text", "anchor", "card:x")
    with pytest.raises(BudgetExhausted):
        runner.call("card", "text", "anchor", "card:y")


def test_a_failed_call_without_usage_still_logs_zero(kb):
    log = MemoryLog()
    runner = Runner(kb, ScriptedProvider(lambda *a: (_ for _ in ()).throw(ProviderError("down", []))), log)
    with pytest.raises(ProviderError):
        runner.call("card", "text", "anchor", "card:x")
    assert log.calls[0]["total_cost_usd"] == 0 and "usage" not in log.calls[0]


def test_the_runs_total_includes_failed_calls(kb, tmp_path):
    from acadus_kb.providers import Usage

    def respond(stage, system, user, schema, anchor):
        raise ProviderError("the reply is not JSON", [], usage=Usage(input_tokens=900, output_tokens=100,
                                                                      total_cost_usd=0.05, provider="test"))
    add_papers(kb, tmp_path, ["calib"])
    res = sync(kb, offline=True, provider=ScriptedProvider(respond))
    assert res["card"]["failed"] and res["cost_usd"] >= 0.05
    run = json.loads(next(kb.runs.glob("*.json")).read_text())
    assert any(c["ok"] is False and c["usage"]["output_tokens"] == 100 for c in run["calls"])
