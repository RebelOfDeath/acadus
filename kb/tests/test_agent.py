"""The Ask harness: the tool-calling loop over scripted conversations, on the
OpenAI wire (a local fake endpoint) and on the Anthropic wire (a stand-in for
the SDK client). No test reaches a network or a real model."""
import json

import fake_anthropic as fa
import pytest
from fake_openai import FakeOpenAI
from test_golden_mcp import IDS

from acadus_kb.agent import run_agent
from acadus_kb.config import Config
from acadus_kb.providers import ProviderError
from acadus_kb.providers.anthropic_sdk import AnthropicSDK
from acadus_kb.providers.openai_compat import OpenAICompatible
from acadus_kb.tools import ASK_TOOLS, Ctx

QUESTION = "What does the target paper say?"
SQL_ALL = "SELECT id, status FROM nodes WHERE kind = 'paper' ORDER BY id"


@pytest.fixture
def server(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret-1234567890")
    fake = FakeOpenAI().start()
    fake.chat_turns = []
    yield fake
    fake.stop()


def oa_provider(server, tmp_path=None, **over):
    cfg = {"base_url": server.url, "retries": 2, "retry_backoff_s": 0, **over}
    return OpenAICompatible(Config({"provider": cfg}), capabilities_path=(tmp_path / "caps.json") if tmp_path else None,
                            sleep=lambda s: None)


def ask(kb, provider, tool_names=ASK_TOOLS, ctx=None, **kw):
    events: list[dict] = []
    opts = {"system": "SYS", "model": "gpt-x", "effort": "high", "ctx": ctx or Ctx(), "emit": events.append,
            "tool_names": tool_names, "max_turns": 8, "budget_usd": 5.0, "timeout_s": 60.0, **kw}
    out = run_agent(kb, provider, QUESTION, **opts)
    return out, events


def kinds(events):
    return [e["type"] for e in events]


def tool_messages(body):
    return [m for m in body["messages"] if m["role"] == "tool"]


# The loop on the OpenAI wire ------------------------------------------------------------

def test_a_tool_call_then_an_answer_emit_the_events_the_page_reads(golden_kb, server):
    server.chat_turns = [
        {"text": "Let me look. ", "tool_calls": [{"name": "get", "arguments": {"id": IDS["target"]}}]},
        {"text": "The target paper reports latency halved [[" + IDS["target"] + "]]."},
    ]
    out, events = ask(golden_kb, oa_provider(server))
    assert out["stop"] == "end" and out["turns"] == 2
    assert out["answer"] == "The target paper reports latency halved [[" + IDS["target"] + "]]."
    # Text arrives as deltas; the tool trace follows the page's shapes; `final` replaces the streamed text.
    texts = [e["delta"] for e in events if e["type"] == "text"]
    assert len(texts) >= 3 and "".join(texts).startswith("Let me look. ")
    use = next(e for e in events if e["type"] == "tool_use")
    res = next(e for e in events if e["type"] == "tool_result")
    assert use == {"type": "tool_use", "name": "get", "input": {"id": IDS["target"]}}
    assert res["name"] == "get" and res["summary"] == f"paper {IDS['target']}" and isinstance(res["ms"], int)
    assert kinds(events)[-2:] == ["final", "result"]
    result = events[-1]
    assert result["turns"] == 2 and result["model"] == "gpt-x" and result["subtype"] == "success"
    assert result["engine"] == "harness, openai-compatible" and result["is_error"] is False
    # The wire: tools with tool_choice auto, streaming, and the tool message answers the call by id.
    first, second = server.requests[0]["body"], server.requests[1]["body"]
    assert first["tool_choice"] == "auto" and first["stream"] is True and first["messages"][0] == {"role": "system", "content": "SYS"}
    assert {t["function"]["name"] for t in first["tools"]} == set(ASK_TOOLS)
    assistant = second["messages"][2]
    assert assistant["role"] == "assistant" and assistant["tool_calls"][0]["function"]["name"] == "get"
    tool = tool_messages(second)[0]
    assert tool["tool_call_id"] == assistant["tool_calls"][0]["id"] and json.loads(tool["content"])["id"] == IDS["target"]


def test_the_history_only_grows(golden_kb, server):
    server.chat_turns = [{"tool_calls": [{"name": "search", "arguments": {"query": "triage"}}]},
                         {"tool_calls": [{"name": "timeline", "arguments": {"slug": "pull-request-triage"}}]},
                         {"text": "done"}]
    ask(golden_kb, oa_provider(server))
    seen = [r["body"]["messages"] for r in server.requests]
    assert len(seen) == 3
    for earlier, later in zip(seen, seen[1:]):
        assert later[:len(earlier)] == earlier and len(later) > len(earlier)


def test_a_tool_error_mid_loop_goes_back_to_the_model_and_the_loop_continues(golden_kb, server):
    server.chat_turns = [{"tool_calls": [{"name": "sql", "arguments": {"query": "DELETE FROM nodes"}}]},
                         {"tool_calls": [{"name": "get", "arguments": {"id": "no-such-record"}}]},
                         {"text": "I could not run that."}]
    out, events = ask(golden_kb, oa_provider(server))
    assert out["stop"] == "end" and out["answer"] == "I could not run that."
    results = [e for e in events if e["type"] == "tool_result"]
    assert [r["summary"].startswith("error: ") for r in results] == [True, True]
    seen = tool_messages(server.requests[1]["body"])[0]["content"]
    assert seen.startswith("error: ")
    assert [t["is_error"] for t in out["tools"]] == [True, True]


def test_an_unknown_tool_and_a_tool_that_was_not_offered_are_errors_the_model_sees(golden_kb, server):
    server.chat_turns = [{"tool_calls": [{"name": "delete_everything", "arguments": {}},
                                         {"name": "mark", "arguments": {"paper_id": IDS["target"], "status": "read"}}]},
                         {"text": "ok"}]
    out, events = ask(golden_kb, oa_provider(server))
    msgs = tool_messages(server.requests[1]["body"])
    assert "no tool named 'delete_everything'" in msgs[0]["content"]
    assert "no tool named 'mark'" in msgs[1]["content"] and "search" in msgs[1]["content"]
    # The read-only Ask never marked anything.
    assert "reading:\n  status: read" not in (golden_kb.root / "papers" / f"{IDS['target']}.md").read_text()


def test_malformed_arguments_are_an_error_result_and_replayed_as_an_empty_object(golden_kb, server):
    server.chat_turns = [{"tool_calls": [{"name": "search", "arguments": "{not json"}]},
                         {"tool_calls": [{"name": "search", "arguments": '["a list"]'}]},
                         {"tool_calls": [{"name": "search", "arguments": {"query": "triage", "limit": "many"}}]},
                         {"text": "gave up"}]
    out, events = ask(golden_kb, oa_provider(server))
    assert out["stop"] == "end"
    bodies = [r["body"] for r in server.requests]
    first = tool_messages(bodies[1])[0]["content"]
    assert "not valid JSON" in first and "one JSON object" in first
    assert "not a JSON object" in tool_messages(bodies[2])[-1]["content"]
    assert "bad arguments for search at limit" in tool_messages(bodies[3])[-1]["content"]
    # Endpoints that translate the history to another wire reject text that is not JSON.
    replayed = bodies[1]["messages"][2]["tool_calls"][0]["function"]["arguments"]
    assert replayed == "{}"
    assert [e["input"] for e in events if e["type"] == "tool_use"][:2] == [{}, {}]


def test_two_parallel_tool_calls_are_both_answered_before_the_next_model_call(golden_kb, server):
    server.chat_turns = [{"tool_calls": [{"name": "get", "arguments": {"id": IDS["r1"]}, "id": "call_a"},
                                         {"name": "queue", "arguments": {"n": 2}, "id": "call_b"}]},
                         {"text": "both done"}]
    out, events = ask(golden_kb, oa_provider(server))
    assert [e["name"] for e in events if e["type"] == "tool_use"] == ["get", "queue"]
    assert len(server.requests) == 2
    msgs = tool_messages(server.requests[1]["body"])
    assert [m["tool_call_id"] for m in msgs] == ["call_a", "call_b"]
    assert out["turns"] == 2 and len(out["tools"]) == 2


def test_the_turn_cap_returns_a_partial_answer_with_a_note(golden_kb, server):
    server.chat_turns = [{"text": f"step {i}. ", "tool_calls": [{"name": "queue", "arguments": {}}]} for i in range(5)]
    out, events = ask(golden_kb, oa_provider(server), max_turns=2)
    assert out["stop"] == "max_turns" and out["turns"] == 2 and len(server.requests) == 2
    notice = next(e for e in events if e["type"] == "notice")
    assert "2 model turns" in notice["text"] and "web.ask_max_turns" in notice["text"]
    assert out["answer"] == "step 0.\n\nstep 1."
    assert events[-1]["subtype"] == "error_max_turns" and events[-1]["is_error"] is True


def test_a_turn_cap_with_no_text_still_says_why(golden_kb, server):
    server.chat_turns = [{"tool_calls": [{"name": "queue", "arguments": {}}]}] * 3
    out, events = ask(golden_kb, oa_provider(server), max_turns=1)
    assert out["answer"].startswith("(No answer was produced. Stopped after 1 model turns")
    assert next(e for e in events if e["type"] == "final")["text"] == out["answer"]


def test_the_budget_cap_stops_after_the_turn_that_crossed_it(golden_kb, server):
    pricing = {"gpt-x": {"input": 10.0, "output": 50.0}}   # one turn is 1000*10 + 100*50 = $0.015
    server.chat_turns = [{"text": "a", "tool_calls": [{"name": "queue", "arguments": {}}]}] * 4
    provider = OpenAICompatible(Config({"provider": {"base_url": server.url, "retry_backoff_s": 0}, "pricing": pricing}))
    out, events = ask(golden_kb, provider, budget_usd=0.02)
    assert out["stop"] == "budget" and out["turns"] == 2 and len(server.requests) == 2
    assert out["cost_usd"] == pytest.approx(0.03)
    assert "web.ask_budget_usd" in next(e for e in events if e["type"] == "notice")["text"]
    assert events[-1]["subtype"] == "error_max_budget_usd" and events[-1]["cost_usd"] == pytest.approx(0.03)


def test_the_wall_clock_cap(golden_kb, server):
    server.chat_turns = [{"text": "partial words", "tool_calls": [{"name": "queue", "arguments": {}}]}] * 3
    ticks = iter(range(0, 1000, 40))
    out, events = ask(golden_kb, oa_provider(server), timeout_s=100, clock=lambda: next(ticks))
    assert out["stop"] == "timeout"
    assert "web.ask_timeout_s" in next(e for e in events if e["type"] == "notice")["text"]
    assert events[-1]["subtype"] == "error_timeout"


def test_the_write_tools_work_through_the_harness_when_offered(golden_kb, server):
    server.chat_turns = [{"tool_calls": [{"name": "mark", "arguments": {"paper_id": IDS["target"], "status": "read"}},
                                         {"name": "propose", "arguments": {
                                             "kind": "add-alias", "rationale": "harness",
                                             "patch": {"kind": "concept", "pending_key": "k", "slug": "code-review", "aliases": ["cr"]}}}]},
                         {"text": "marked and proposed"}]
    out, events = ask(golden_kb, oa_provider(server), tool_names=("mark", "propose"), ctx=Ctx(source="ask"))
    assert out["stop"] == "end"
    results = [json.loads(m["content"]) for m in tool_messages(server.requests[1]["body"])]
    assert results[0]["status"] == "success" and results[1]["status"] == "success"
    assert "status: read" in (golden_kb.root / "papers" / f"{IDS['target']}.md").read_text()
    proposal = json.loads(next((golden_kb.root / "proposals" / "open").glob("*.json")).read_text())
    assert proposal["created_by"] == "ask" and proposal["kind"] == "add-alias"
    # They are advertised only when offered.
    assert {t["function"]["name"] for t in server.requests[0]["body"]["tools"]} == {"mark", "propose"}


def test_a_tool_result_with_non_ascii_text_reaches_the_model_and_the_page_intact(golden_kb, server):
    text = "Zürich · naïve 研究 🙂"
    server.chat_turns = [{"tool_calls": [{"name": "sql", "arguments": {"query": f"SELECT '{text}' AS s"}}]},
                         {"text": f"Found {text}"}]
    out, events = ask(golden_kb, oa_provider(server))
    content = tool_messages(server.requests[1]["body"])[0]["content"]
    assert text in content and "\\u" not in content
    assert out["answer"] == f"Found {text}"
    assert "".join(e["delta"] for e in events if e["type"] == "text") == f"Found {text}"


def test_a_huge_tool_result_is_cut_with_a_note(golden_kb, server, monkeypatch):
    monkeypatch.setattr("acadus_kb.tools.MAX_RESULT_CHARS", 300)
    server.chat_turns = [{"tool_calls": [{"name": "get", "arguments": {"id": IDS["target"]}}]}, {"text": "ok"}]
    ask(golden_kb, oa_provider(server))
    assert "[truncated:" in tool_messages(server.requests[1]["body"])[0]["content"]


def test_refusal_and_a_cut_off_tool_call_run_no_tools(golden_kb, server):
    server.chat_turns = [{"text": "I cannot help.", "finish": "content_filter"}]
    out, events = ask(golden_kb, oa_provider(server))
    assert out["stop"] == "refusal" and "declined" in next(e for e in events if e["type"] == "notice")["text"]
    assert events[-1]["subtype"] == "error_refusal"
    # max_tokens in the middle of a tool call: the arguments may be incomplete, so nothing runs.
    server.requests.clear()
    server.chat_turns = [{"text": "Searching", "tool_calls": [{"name": "search", "arguments": {"query": "tri"}}], "finish": "length"}]
    out, events = ask(golden_kb, oa_provider(server))
    assert out["stop"] == "max_tokens" and "tool_use" not in kinds(events) and len(server.requests) == 1
    assert "output token limit" in next(e for e in events if e["type"] == "notice")["text"]
    assert out["answer"] == "Searching"


def test_an_endpoint_error_is_an_error_event_and_no_result(golden_kb, server):
    server.force_status = 401
    out, events = ask(golden_kb, oa_provider(server))
    assert out["result"] is None and out["stop"] == "error"
    assert kinds(events) == ["error"] and "refused the credentials" in events[0]["text"]
    assert "sk-test-secret-1234567890" not in events[0]["text"]


# Streaming fallbacks on the OpenAI wire --------------------------------------------------

def test_an_endpoint_that_rejects_streaming_gets_plain_requests_and_it_is_remembered(golden_kb, server, tmp_path):
    server.stream_mode = "reject"
    server.chat_turns = [{"text": "pre ", "tool_calls": [{"name": "queue", "arguments": {}}]}, {"text": "answer"}]
    provider = oa_provider(server, tmp_path)
    out, events = ask(golden_kb, provider)
    assert out["answer"] == "answer"
    bodies = [r["body"] for r in server.requests]
    assert bodies[0].get("stream") is True and "stream" not in bodies[1] and "stream" not in bodies[2]
    assert provider.capabilities("gpt-x")["stream"] == "off"
    # The whole text still reaches the page, as one piece per turn.
    assert [e["delta"] for e in events if e["type"] == "text"] == ["pre ", "answer"]
    # A new provider reads the memory and does not try streaming again.
    server.requests.clear()
    server.chat_turns = [{"text": "again"}]
    ask(golden_kb, oa_provider(server, tmp_path))
    assert "stream" not in server.requests[0]["body"]


def test_an_endpoint_that_rejects_stream_options_still_streams(golden_kb, server):
    server.stream_mode = "reject_options"
    server.chat_turns = [{"text": "hello there"}]
    out, events = ask(golden_kb, oa_provider(server))
    bodies = [r["body"] for r in server.requests]
    assert bodies[0]["stream_options"] and bodies[1]["stream"] is True and "stream_options" not in bodies[1]
    assert len([e for e in events if e["type"] == "text"]) >= 2 and out["answer"] == "hello there"


def test_an_endpoint_that_ignores_the_stream_flag_and_answers_json_works(golden_kb, server):
    server.stream_mode = "json"
    server.chat_turns = [{"tool_calls": [{"name": "queue", "arguments": {"n": 1}}]}, {"text": "fine"}]
    out, events = ask(golden_kb, oa_provider(server))
    assert out["answer"] == "fine" and out["turns"] == 2


def test_streaming_can_be_turned_off_in_the_config(golden_kb, server):
    server.chat_turns = [{"text": "x"}]
    ask(golden_kb, oa_provider(server, stream=False))
    assert "stream" not in server.requests[0]["body"]


def test_an_endpoint_that_rejects_tools_is_a_clear_fatal_error(golden_kb, server):
    server.chat_turns = None
    server.reject_tools = True
    out, events = ask(golden_kb, oa_provider(server))
    assert out["stop"] == "error" and "rejected tools" in events[0]["text"]


def test_reasoning_effort_is_dropped_when_the_endpoint_rejects_it_and_the_choice_is_remembered(golden_kb, server, tmp_path):
    server.reject_fields = {"reasoning_effort"}
    server.chat_turns = [{"text": "ok"}, {"text": "again"}]
    provider = oa_provider(server, tmp_path)
    out, _ = ask(golden_kb, provider)
    bodies = [r["body"] for r in server.requests]
    assert out["answer"] == "ok" and "reasoning_effort" in bodies[0] and "reasoning_effort" not in bodies[1]
    assert provider.capabilities("gpt-x")["effort"] == "drop"
    ask(golden_kb, oa_provider(server, tmp_path))
    assert "reasoning_effort" not in server.requests[2]["body"]


# The loop on the Anthropic wire ------------------------------------------------------------

def sdk(monkeypatch, turns, **cfg):
    client = fa.install(monkeypatch, turns)
    provider = AnthropicSDK(Config({"provider": cfg}))
    return provider, client


def test_anthropic_chat_request_shape(golden_kb, monkeypatch):
    provider, client = sdk(monkeypatch, [fa.turn(fa.thinking(), fa.text("Hello"))], max_output_tokens=4000)
    out, events = ask(golden_kb, provider, model="claude-opus-5-5", effort="high")
    params = client.calls[0]
    assert client.streamed == [True]
    # Thinking is always on for Opus 5.5 and Sonnet 5.5: no `thinking` parameter, and no forced tool_choice.
    assert "thinking" not in params and params["tool_choice"] == {"type": "auto"}
    assert params["output_config"] == {"effort": "high"} and params["system"] == "SYS" and params["max_tokens"] == 4000
    assert {t["name"] for t in params["tools"]} == set(ASK_TOOLS)
    assert all(set(t) == {"name", "description", "input_schema"} for t in params["tools"])
    assert params["messages"] == [{"role": "user", "content": QUESTION}]
    assert out["answer"] == "Hello" and events[-1]["engine"] == "harness, anthropic-sdk"
    assert [e["delta"] for e in events if e["type"] == "text"] == ["He", "llo"]
    assert events[-1]["cost_usd"] == pytest.approx((1000 * 4.0 + 100 * 20.0) / 1e6)


def test_thinking_blocks_come_back_unchanged_in_an_append_only_history(golden_kb, monkeypatch):
    think = fa.thinking("secret reasoning", "sig-123")
    first = fa.turn(think, fa.text("Searching. "), fa.tool_use("search", {"query": "triage"}, "toolu_1"))
    second = fa.turn(fa.thinking("more", "sig-456"), fa.tool_use("queue", {"n": 1}, "toolu_2"))
    provider, client = sdk(monkeypatch, [first, second, fa.turn(fa.text("Done."))])
    out, _ = ask(golden_kb, provider, model="claude-opus-5-5")
    assert out["answer"] == "Done."
    h1, h2, h3 = (c["messages"] for c in client.calls)
    # The assistant message holds the very blocks the SDK returned: same objects, same order, signature intact.
    assistant = h2[1]
    assert assistant["role"] == "assistant" and assistant["content"] is first.content
    assert assistant["content"][0] is think and think.signature == "sig-123" and think.thinking == "secret reasoning"
    assert [b.type for b in assistant["content"]] == ["thinking", "text", "tool_use"]
    assert h3[3]["content"] is second.content
    # Each call's history extends the previous one without changing any earlier entry.
    assert h2[:len(h1)] == h1 and h3[:len(h2)] == h2
    assert all(a is b for a, b in zip(h2, h3))


def test_parallel_tool_results_go_back_in_one_user_message(golden_kb, monkeypatch):
    first = fa.turn(fa.tool_use("get", {"id": IDS["r1"]}, "toolu_a"), fa.tool_use("queue", {"n": 1}, "toolu_b"),
                    fa.tool_use("sql", {"query": "DELETE FROM nodes"}, "toolu_c"))
    provider, client = sdk(monkeypatch, [first, fa.turn(fa.text("ok"))])
    ask(golden_kb, provider, model="claude-opus-5-5")
    history = client.calls[1]["messages"]
    assert [m["role"] for m in history] == ["user", "assistant", "user"]
    blocks = history[2]["content"]
    assert [b["tool_use_id"] for b in blocks] == ["toolu_a", "toolu_b", "toolu_c"]
    assert all(b["type"] == "tool_result" for b in blocks)
    assert "is_error" not in blocks[0] and blocks[2]["is_error"] is True and blocks[2]["content"].startswith("error: ")
    assert json.loads(blocks[0]["content"])["id"] == IDS["r1"]


def test_anthropic_refusal_and_max_tokens_stop_before_any_tool_runs(golden_kb, monkeypatch):
    refused = fa.turn(fa.text("No."), fa.tool_use("queue", {}, "toolu_1"), stop="refusal")
    provider, client = sdk(monkeypatch, [refused])
    out, events = ask(golden_kb, provider, model="claude-opus-5-5")
    assert out["stop"] == "refusal" and "tool_use" not in kinds(events) and len(client.calls) == 1
    cut = fa.turn(fa.text("Let me"), fa.tool_use("search", {"query": "tri"}, "toolu_1"), stop="max_tokens")
    provider, client = sdk(monkeypatch, [cut])
    out, events = ask(golden_kb, provider, model="claude-opus-5-5")
    assert out["stop"] == "max_tokens" and "tool_use" not in kinds(events) and out["answer"] == "Let me"
    assert "output token limit" in next(e for e in events if e["type"] == "notice")["text"]


def test_a_tool_input_that_is_not_an_object_is_an_error_result(golden_kb, monkeypatch):
    first = fa.turn(fa.tool_use("search", '{"query": "str"}', "toolu_1"))
    provider, client = sdk(monkeypatch, [first, fa.turn(fa.text("ok"))])
    ask(golden_kb, provider, model="claude-opus-5-5")
    block = client.calls[1]["messages"][2]["content"][0]
    assert block["is_error"] and "not a JSON object" in block["content"]


def test_anthropic_falls_back_to_plain_requests_when_streaming_is_rejected(golden_kb, monkeypatch):
    provider, client = sdk(monkeypatch, [fa.turn(fa.text("Whole reply")), fa.turn(fa.text("again"))])
    client.stream_enabled = False
    out, events = ask(golden_kb, provider, model="claude-opus-5-5")
    assert out["answer"] == "Whole reply" and [e["delta"] for e in events if e["type"] == "text"] == ["Whole reply"]
    assert client.streamed == [True, False]
    ask(golden_kb, provider, model="claude-opus-5-5")
    assert client.streamed == [True, False, False]  # remembered for this provider


def test_an_sdk_error_is_a_provider_error_and_an_error_event(golden_kb, monkeypatch):
    provider, client = sdk(monkeypatch, [fa.turn(fa.text("x"))])
    client.turns = []
    client.turns.append(client.module.AuthenticationError("invalid x-api-key"))
    out, events = ask(golden_kb, provider, model="claude-opus-5-5")
    assert out["stop"] == "error" and events[0] == {"type": "error", "text": "invalid x-api-key"}
    with pytest.raises(ProviderError) as e:
        client.turns.append(client.module.AuthenticationError("bad"))
        provider.chat([{"role": "user", "content": "hi"}], [], "m", None)
    assert e.value.fatal


def test_chat_is_not_available_on_the_claude_cli_provider():
    from acadus_kb.providers.claude_cli import ClaudeCLI
    with pytest.raises(ProviderError, match="no chat"):
        ClaudeCLI(Config({})).chat([], [], "m", None)


# The real anthropic SDK against a local fake of the Messages API ----------------------------------

@pytest.fixture
def wire(monkeypatch):
    pytest.importorskip("anthropic")
    monkeypatch.setenv("WIRE_KEY", "wire-key-1234567")
    fake = fa.FakeAnthropicWire().start()
    yield fake
    fake.stop()


def test_the_real_sdk_streams_and_sends_thinking_blocks_back_unchanged(golden_kb, wire):
    wire.turns = [
        {"blocks": [{"type": "thinking", "thinking": "Considering Zürich 研究", "signature": "sig-xyz"},
                    {"type": "text", "text": "Searching now. "},
                    {"type": "tool_use", "id": "toolu_a", "name": "search", "input": {"query": "triage"}},
                    {"type": "tool_use", "id": "toolu_b", "name": "queue", "input": {"n": 1}}]},
        {"blocks": [{"type": "text", "text": "Triage helps [[x]]."}]},
    ]
    provider = AnthropicSDK(Config({"provider": {"base_url": wire.base + "/wire/pathSecret123/agent/route",
                                                 "api_key_env": "WIRE_KEY", "max_output_tokens": 5000, "retries": 0}}))
    out, events = ask(golden_kb, provider, model="claude-opus-5-5", effort="high")
    assert out["answer"] == "Triage helps [[x]]." and out["turns"] == 2
    assert [e["delta"] for e in events if e["type"] == "text"] == ["Searchi", "ng now. ", "Triage he", "lps [[x]]."]
    first, second = wire.requests
    assert first["path"] == "/wire/pathSecret123/agent/route/v1/messages"
    # SDK 1.x sends the key as `x-api-key`; SDK 2.x sends `Authorization: Bearer <key>`. Both are accepted.
    sent_key = first["headers"].get("x-api-key") or first["headers"].get("authorization", "").removeprefix("Bearer ")
    assert sent_key == "wire-key-1234567"
    body = first["body"]
    assert body["stream"] is True and body["tool_choice"] == {"type": "auto"} and "thinking" not in body
    assert body["output_config"] == {"effort": "high"} and body["max_tokens"] == 5000
    # The second request carries the assistant turn as returned (thinking first, signature intact)
    # and ONE user message with both tool results.
    msgs = second["body"]["messages"]
    assert [m["role"] for m in msgs] == ["user", "assistant", "user"]
    assistant = msgs[1]["content"]
    assert [b["type"] for b in assistant] == ["thinking", "text", "tool_use", "tool_use"]
    assert assistant[0]["thinking"] == "Considering Zürich 研究" and assistant[0]["signature"] == "sig-xyz"
    assert assistant[2]["input"] == {"query": "triage"} and assistant[3]["input"] == {"n": 1}
    results = msgs[2]["content"]
    assert [r["tool_use_id"] for r in results] == ["toolu_a", "toolu_b"] and all(r["type"] == "tool_result" for r in results)


def test_the_real_sdk_surfaces_refusal_and_max_tokens(golden_kb, wire):
    provider = AnthropicSDK(Config({"provider": {"base_url": wire.base, "api_key_env": "WIRE_KEY", "retries": 0}}))
    wire.turns = [{"blocks": [{"type": "text", "text": "No."}], "stop": "refusal"}]
    out, _ = ask(golden_kb, provider, model="claude-opus-5-5")
    assert out["stop"] == "refusal"
    wire.turns = [{"blocks": [{"type": "text", "text": "Hmm"}, {"type": "tool_use", "id": "t", "name": "search", "input": {"query": "a"}}],
                   "stop": "max_tokens"}]
    out, events = ask(golden_kb, provider, model="claude-opus-5-5")
    assert out["stop"] == "max_tokens" and "tool_use" not in kinds(events)


def test_an_unexpected_provider_failure_ends_the_question_with_an_error_event(golden_kb, server):
    class Broken(OpenAICompatible):
        def chat(self, *a, **kw):
            raise RuntimeError("boom with sk-test-secret-1234567890")

    out, events = ask(golden_kb, Broken(Config({"provider": {"base_url": server.url}})))
    assert out["stop"] == "error" and out["result"] is None
    assert events == [{"type": "error", "text": "RuntimeError: boom with [redacted]"}]
