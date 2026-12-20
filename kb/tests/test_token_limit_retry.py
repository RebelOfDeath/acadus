"""A 400 that says max_tokens is over the model's limit is retried once with the
limit the error states (else half, never below 4096), and the working value is
remembered per (endpoint, model) in the provider capabilities file."""
import json

import fake_anthropic as fa
import pytest
from fake_openai import FakeOpenAI

from acadus_kb.config import Config
from acadus_kb.providers import ProviderError, names_token_limit, reduced_limit
from acadus_kb.providers.anthropic_sdk import AnthropicSDK
from acadus_kb.providers.openai_compat import OpenAICompatible

SCHEMA = {"$id": "t.schema.json", "type": "object", "additionalProperties": False, "required": ["answer"],
          "properties": {"answer": {"type": "string"}}}
OK = '{"answer": "ok"}'


def test_the_limit_comes_from_the_message_else_half_with_a_floor():
    assert reduced_limit("max_tokens is too large: 64000. This model supports at most 8192 completion tokens, "
                         "whereas you provided 64000.", 64000) == 8192
    assert reduced_limit("max_tokens: 64000 > 32000, which is the maximum allowed", 64000) == 32000
    assert reduced_limit("max_tokens is too large", 64000) == 32000
    assert reduced_limit("max_tokens is too large", 6000) == 4096
    assert reduced_limit("at most 1024 tokens", 64000) == 32000, "a stated limit under the floor is not used"
    assert names_token_limit("max_completion_tokens exceeds the model limit", "max_tokens", "max_completion_tokens")
    assert not names_token_limit("Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens'.", "max_tokens")
    assert not names_token_limit("reasoning_effort is not supported", "max_tokens")


# openai-compatible -----------------------------------------------------------------------------

@pytest.fixture
def server(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret-1234567890")
    fake = FakeOpenAI().start()
    yield fake
    fake.stop()


def limited(server, ceiling, message):
    """The endpoint rejects any output limit above `ceiling` with a 400 saying `message`."""
    orig = server.handle

    def handle(path, headers, body):
        value = body.get("max_tokens") or body.get("max_completion_tokens") or 0
        if value > ceiling:
            server.requests.append({"path": path, "headers": headers, "body": body})
            return 400, {"error": {"message": message.format(value=value)}}, {}
        return orig(path, headers, body)
    server.handle = handle


def make(server, tmp_path, **over):
    return OpenAICompatible(Config({"provider": {"base_url": server.url, "retry_backoff_s": 0, **over}}),
                            capabilities_path=tmp_path / "caps.json", sleep=lambda s: None)


def sent(server):
    return [r["body"].get("max_tokens") or r["body"].get("max_completion_tokens") for r in server.requests]


def caps(tmp_path):
    return list(json.loads((tmp_path / "caps.json").read_text()).values())[0]


def call(p, model="gpt-x"):
    return p.complete_structured("S", "T", SCHEMA, model, "high", 0.5, "A")


def test_openai_retries_once_with_the_limit_the_endpoint_states_and_remembers_it(server, tmp_path):
    limited(server, 8192, "max_tokens is too large: {value}. This model supports at most 8192 completion tokens.")
    parsed, _ = call(make(server, tmp_path))
    assert parsed == {"answer": "ok"} and sent(server) == [64000, 8192]
    assert caps(tmp_path)["max_tokens"] == 8192
    call(make(server, tmp_path))      # a later process starts from what worked
    assert sent(server) == [64000, 8192, 8192]
    call(make(server, tmp_path), model="gpt-other")    # another model is not held to it
    assert sent(server)[-2:] == [64000, 8192], "the other model learns its own limit"
    assert len(json.loads((tmp_path / "caps.json").read_text())) == 2


def test_openai_halves_when_the_error_states_no_limit(server, tmp_path):
    limited(server, 40000, "max_tokens exceeds the maximum for this model")
    call(make(server, tmp_path))
    assert sent(server) == [64000, 32000] and caps(tmp_path)["max_tokens"] == 32000


def test_openai_floor_is_4096(server, tmp_path):
    limited(server, 5000, "max_tokens is too large")
    call(make(server, tmp_path, max_output_tokens=6000))
    assert sent(server) == [6000, 4096]


def test_openai_retries_only_once_and_remembers_nothing_on_failure(server, tmp_path):
    limited(server, 1000, "max_tokens is too large")
    with pytest.raises(ProviderError):
        call(make(server, tmp_path, structured="text"))
    assert sent(server) == [64000, 32000]
    assert not (tmp_path / "caps.json").exists() or "max_tokens" not in caps(tmp_path)


def test_openai_other_400s_are_not_taken_for_a_limit(server, tmp_path):
    server.script = [(400, {})]
    with pytest.raises(ProviderError):
        call(make(server, tmp_path, structured="text"))
    assert len(server.requests) == 1


def test_openai_chat_shrinks_the_same_way(server, tmp_path):
    server.chat_turns = [{"text": "Hello"}]
    limited(server, 8192, "max_tokens too large, the model allows at most 8192")
    p = make(server, tmp_path)
    turn = p.chat([p.user_message("hi")], [], "gpt-x", None)
    assert turn.text == "Hello" and sent(server)[:2] == [64000, 8192]
    assert caps(tmp_path)["max_tokens"] == 8192


# anthropic-sdk ----------------------------------------------------------------------------------

def sdk(monkeypatch, tmp_path, turns_for):
    client = fa.install(monkeypatch, [])
    client.turns = turns_for(client.module)
    return AnthropicSDK(Config({}), capabilities_path=tmp_path / "caps.json"), client


def test_sdk_retries_with_the_stated_limit_and_remembers_it(monkeypatch, tmp_path):
    p, client = sdk(monkeypatch, tmp_path, lambda m: [
        m.BadRequestError("max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for x"),
        fa.turn(fa.text(OK))])
    parsed, _ = p.complete_structured("S", "T", SCHEMA, "claude-sonnet-5-5", "high", 0.5, "A")
    assert parsed == {"answer": "ok"} and [c["max_tokens"] for c in client.calls] == [64000, 32000]
    assert caps(tmp_path)["max_tokens"] == 32000
    p2, client2 = sdk(monkeypatch, tmp_path, lambda m: [fa.turn(fa.text(OK))])
    p2.complete_structured("S", "T", SCHEMA, "claude-sonnet-5-5", "high", 0.5, "A")
    assert [c["max_tokens"] for c in client2.calls] == [32000]


def test_sdk_halves_when_no_limit_is_stated_and_retries_once(monkeypatch, tmp_path):
    p, client = sdk(monkeypatch, tmp_path, lambda m: [m.BadRequestError("max_tokens is too large"),
                                                      fa.turn(fa.text(OK))])
    p.complete_structured("S", "T", SCHEMA, "claude-sonnet-5-5", "high", 0.5, "A")
    assert [c["max_tokens"] for c in client.calls] == [64000, 32000]
    p, client = sdk(monkeypatch, tmp_path / "again", lambda m: [m.BadRequestError("max_tokens is too large"),
                                                                m.BadRequestError("max_tokens is too large")])
    with pytest.raises(ProviderError):
        p.complete_structured("S", "T", SCHEMA, "claude-sonnet-5-5", "high", 0.5, "A")
    assert [c["max_tokens"] for c in client.calls] == [64000, 32000]


def test_sdk_other_400s_are_not_retried(monkeypatch, tmp_path):
    p, client = sdk(monkeypatch, tmp_path, lambda m: [m.BadRequestError("output_config.effort is not supported")])
    with pytest.raises(ProviderError):
        p.complete_structured("S", "T", SCHEMA, "claude-sonnet-5-5", "high", 0.5, "A")
    assert len(client.calls) == 1


def test_sdk_chat_shrinks_the_same_way(monkeypatch, tmp_path):
    p, client = sdk(monkeypatch, tmp_path, lambda m: [
        m.BadRequestError("max_tokens: 64000 > 20000, which is the maximum allowed"), fa.turn(fa.text("Hi"))])
    turn = p.chat([p.user_message("hi")], [], "claude-opus-5-5", None)
    assert turn.text == "Hi" and [c["max_tokens"] for c in client.calls] == [64000, 20000]
    assert caps(tmp_path)["max_tokens"] == 20000
