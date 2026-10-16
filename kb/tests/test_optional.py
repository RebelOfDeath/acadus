"""Optional parts: the Quartz renderer, the Message Batches card path,
and the anthropic-sdk provider against a stand-in `anthropic` module."""
import sys
import types
from types import SimpleNamespace

import pytest
from helpers import FakeModel

from acadus_kb.kb import KB
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider
from test_cards import SPECS, add_papers


def test_quartz_export(kb, run, tmp_path):
    add_papers(kb, tmp_path, ["calib", "reliance"])
    sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS)))
    out = tmp_path / "quartz"
    res = run("quartz", "export", str(out))
    assert res["status"] == "success" and res["wrote_config"] is True
    assert (out / "content" / "concepts" / "trust-calibration.md").exists()
    home = (out / "content" / "index.md").read_text()
    assert "[[concepts/trust-calibration|" in home
    assert 'pageTitle: "Test KB"' in (out / "quartz.config.yaml").read_text()
    (out / "quartz.config.yaml").write_text("mine")
    assert run("quartz", "export", str(out))["wrote_config"] is False
    assert (out / "quartz.config.yaml").read_text() == "mine"


class BatchScripted(ScriptedProvider):
    supports_batch = True

    def __init__(self, respond):
        super().__init__(respond)
        self.batches = []

    def complete_structured_batch(self, requests):
        self.batches.append([r["custom_id"] for r in requests])
        out = {}
        for r in requests:
            parsed, usage = self.complete_structured(r["system_prompt"], r["user_text"], r["schema"], r["model"], "medium",
                                                     1.0, r["anchor"])
            out[r["custom_id"]] = (parsed, usage, None)
        return out


def test_cards_through_message_batches(kb, tmp_path):
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('isolation = "auto"', 'isolation = "auto"\nbatch = true\nbatch_min = 2'))
    kb = KB(kb.root)
    add_papers(kb, tmp_path, ["calib", "reliance", "bogus"])
    provider = BatchScripted(FakeModel(SPECS))
    res = sync(kb, offline=True, provider=provider)
    assert res["status"] == "success", res
    assert len(provider.batches[0]) == 3 and len(provider.batches[1]) == 1  # the bogus card is retried in a second batch
    assert res["card"]["written"] == 2 and res["card"]["retried"] == 1 and len(res["card"]["failed"]) == 1
    assert "trust-calibration" in res["resolve"]["promoted_concepts"]


@pytest.fixture
def fake_anthropic(monkeypatch):
    sent = {}

    class Messages:
        def create(self, **params):
            sent["params"] = params
            block = SimpleNamespace(type="text", text='{"answer": "ok"}')
            usage = SimpleNamespace(input_tokens=1_000_000, output_tokens=100_000, cache_read_input_tokens=0,
                                    cache_creation_input_tokens=0)
            return SimpleNamespace(content=[block], usage=usage, id="msg_1", stop_reason="end_turn")

        def stream(self, **params):
            # The provider streams above the SDK's non-streaming limit, which the new 64000 default is.
            message = self.create(**params)

            class Stream:
                def __enter__(self):
                    return self

                def __exit__(self, *exc):
                    return False

                def get_final_message(self):
                    return message
            return Stream()

    class Anthropic:
        def __init__(self, **kw):
            self.messages = Messages()

    mod = types.ModuleType("anthropic")
    mod.Anthropic = Anthropic
    mod.APIError = type("APIError", (Exception,), {})
    mod.AuthenticationError = type("AuthenticationError", (mod.APIError,), {})
    mod.__version__ = "fake"
    monkeypatch.setitem(sys.modules, "anthropic", mod)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    return sent


SDK_SCHEMA = {"$id": "t.schema.json", "$schema": "x", "type": "object", "additionalProperties": False,
              "required": ["answer"], "properties": {"answer": {"type": "string"}}}


def test_anthropic_sdk_provider_request_and_parse(fake_anthropic):
    from acadus_kb.config import Config
    from acadus_kb.providers.anthropic_sdk import AnthropicSDK
    p = AnthropicSDK(Config({}))
    parsed, usage = p.complete_structured("SYS", "TEXT", SDK_SCHEMA, "claude-sonnet-5-5", "high", 0.5, "ANCHOR")
    params = fake_anthropic["params"]
    assert parsed == {"answer": "ok"}
    assert params["model"] == "claude-sonnet-5-5" and params["system"] == "SYS"
    # Sonnet 5.5 and Opus 5.5 reject a forced tool_choice and Opus 5.5 rejects thinking: disabled.
    assert "tool_choice" not in params and "tools" not in params and "thinking" not in params
    fmt = params["output_config"]["format"]
    assert fmt["type"] == "json_schema" and "$id" not in fmt["schema"] and "$schema" not in fmt["schema"]
    assert fmt["schema"]["properties"] == {"answer": {"type": "string"}}
    assert params["output_config"]["effort"] == "high"
    assert params["messages"][0]["content"].startswith("ANCHOR\n\nTEXT")
    assert usage.total_cost_usd == pytest.approx(2.0 + 1.0)  # 1M input at $2 plus 100k output at $10


def test_anthropic_sdk_leaves_effort_out_when_it_is_not_a_level_or_is_turned_off(fake_anthropic):
    from acadus_kb.config import Config
    from acadus_kb.providers.anthropic_sdk import AnthropicSDK
    AnthropicSDK(Config({})).complete_structured("S", "T", SDK_SCHEMA, "claude-sonnet-5-5", "turbo", 0.5, "A")
    assert "effort" not in fake_anthropic["params"]["output_config"]
    AnthropicSDK(Config({"provider": {"send_effort": False}})).complete_structured(
        "S", "T", SDK_SCHEMA, "claude-sonnet-5-5", "high", 0.5, "A")
    assert "effort" not in fake_anthropic["params"]["output_config"]


def test_anthropic_sdk_cost_is_none_for_an_unlisted_model(fake_anthropic):
    from acadus_kb.config import Config
    from acadus_kb.providers.anthropic_sdk import AnthropicSDK
    _, usage = AnthropicSDK(Config({})).complete_structured("S", "T", SDK_SCHEMA, "claude-future-9", "low", 0.5, "A")
    assert usage.total_cost_usd is None


def test_anthropic_sdk_refusal_and_non_json_are_failed_calls(fake_anthropic, monkeypatch):
    from acadus_kb.config import Config
    from acadus_kb.providers import ProviderError
    from acadus_kb.providers.anthropic_sdk import AnthropicSDK
    p = AnthropicSDK(Config({}))
    usage = SimpleNamespace(input_tokens=1, output_tokens=1, cache_read_input_tokens=0, cache_creation_input_tokens=0)

    def reply(text, stop):
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=text)], usage=usage, id="m", stop_reason=stop)

    for text, stop, expect in (("", "refusal", "declined"), ("{", "end_turn", "not JSON"), ('{"answer": 3}', "end_turn", "schema"),
                               ('{"answer": "x"', "max_tokens", "cut off")):
        monkeypatch.setattr(p.client.messages, "create", lambda **kw: reply(text, stop))
        with pytest.raises(ProviderError, match=expect):
            p.complete_structured("S", "T", SDK_SCHEMA, "claude-sonnet-5-5", "low", 0.5, "A")
