"""The default output limit and when the anthropic-sdk provider streams. The SDK
refuses a non-streaming request whose max_tokens could run past ten minutes, and
thinking tokens count against max_tokens, so the 64000 default needs streaming."""
import json

import fake_anthropic as fa
import pytest
from fake_openai import FakeOpenAI

from acadus_kb.config import Config
from acadus_kb.providers import ProviderError
from acadus_kb.providers.anthropic_sdk import AnthropicSDK
from acadus_kb.providers.openai_compat import OpenAICompatible

SCHEMA = {"$id": "t.schema.json", "type": "object", "additionalProperties": False, "required": ["answer"],
          "properties": {"answer": {"type": "string"}}}
OK = '{"answer": "ok"}'


def sdk(monkeypatch, turns, **provider):
    client = fa.install(monkeypatch, turns)
    return AnthropicSDK(Config({"provider": provider})), client


def structured(p, model="claude-sonnet-5-5"):
    return p.complete_structured("SYS", "TEXT", SCHEMA, model, "high", 0.5, "ANCHOR")


def test_default_output_limit_is_64000_for_both_providers(monkeypatch):
    p, _ = sdk(monkeypatch, [])
    assert p.max_tokens == 64000
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret-1234567890")
    assert OpenAICompatible(Config({"provider": {"base_url": "http://127.0.0.1:9"}})).max_tokens == 64000


def test_structured_call_above_the_non_streaming_limit_streams(monkeypatch):
    p, client = sdk(monkeypatch, [fa.turn(fa.text(OK), usage=(1000, 50))])
    parsed, usage = structured(p)
    assert parsed == {"answer": "ok"} and usage.output_tokens == 50
    assert client.streamed == [True]                      # the stream helper, not messages.create
    assert client.calls[0]["max_tokens"] == 64000


def test_structured_call_below_the_limit_uses_a_plain_request(monkeypatch):
    p, client = sdk(monkeypatch, [fa.turn(fa.text(OK))], max_output_tokens=16000)
    structured(p)
    assert client.streamed == [False] and client.calls[0]["max_tokens"] == 16000


def test_the_threshold_is_the_sdks_ten_minute_rule(monkeypatch):
    p, client = sdk(monkeypatch, [fa.turn(fa.text(OK)), fa.turn(fa.text(OK))], max_output_tokens=21333)
    structured(p)
    p.max_tokens = 21334
    structured(p)
    assert client.streamed == [False, True]


def test_a_model_with_a_lower_sdk_limit_streams_sooner(monkeypatch):
    p, client = sdk(monkeypatch, [fa.turn(fa.text(OK))], max_output_tokens=10000)
    p.anthropic._constants = type("C", (), {"MODEL_NONSTREAMING_TOKENS": {"claude-small": 8192}})
    structured(p, model="claude-small")
    assert client.streamed == [True]


def test_streamed_cut_off_still_names_the_key(monkeypatch):
    p, _ = sdk(monkeypatch, [fa.turn(fa.text('{"answer": "x'), stop="max_tokens")])
    with pytest.raises(ProviderError, match="provider.max_output_tokens"):
        structured(p)


def test_real_sdk_streams_a_structured_request_over_the_wire(monkeypatch):
    """The installed SDK itself: a 64000-token request must not raise its
    'Streaming is required' error, and the reply parses from the stream."""
    pytest.importorskip("anthropic")
    wire = fa.FakeAnthropicWire([{"blocks": [{"type": "text", "text": OK}]}]).start()
    try:
        monkeypatch.setenv("WIRE_KEY", "sk-wire")
        p = AnthropicSDK(Config({"provider": {"base_url": wire.base, "api_key_env": "WIRE_KEY", "retries": 0}}))
        parsed, _ = structured(p)
        assert parsed == {"answer": "ok"} and wire.requests[0]["body"]["stream"] is True
        assert wire.requests[0]["body"]["max_tokens"] == 64000
    finally:
        wire.stop()


def test_openai_compatible_sends_the_default_and_keeps_the_max_completion_tokens_rename(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret-1234567890")
    server = FakeOpenAI().start()
    try:
        p = OpenAICompatible(Config({"provider": {"base_url": server.url, "retry_backoff_s": 0}}), sleep=lambda s: None)
        p.complete_structured("S", "T", SCHEMA, "gpt-x", "high", 0.5, "A")
        assert server.requests[0]["body"]["max_tokens"] == 64000
        orig = server.handle

        def handle(path, headers, body):
            if "max_tokens" in body:
                server.requests.append({"path": path, "headers": headers, "body": body})
                return 400, {"error": {"message": "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens'."}}, {}
            return orig(path, headers, body)
        server.handle = handle
        p.complete_structured("S", "T", SCHEMA, "gpt-y", "high", 0.5, "A")
        assert server.requests[-1]["body"]["max_completion_tokens"] == 64000
        server.finish_reason = "length"
        server.handle = orig
        with pytest.raises(ProviderError, match="provider.max_output_tokens"):
            p.complete_structured("S", "T", SCHEMA, "gpt-x", "high", 0.5, "A")
        assert "64000" in json.dumps(server.requests[-1]["body"])
    finally:
        server.stop()
