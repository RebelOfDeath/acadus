"""Where the providers reach their API: `base_url`, `base_url_env`, and
`api_key_env` on anthropic-sdk, `base_url_env` on openai-compatible, and that
a base URL with a secret path segment (a JetBrains Central gateway URL has
one) never appears in doctor output, errors, run logs, attempt records, or
the capability cache. Only scheme, host, and port may be shown."""
import json
import socket

import fake_anthropic as fa
import pytest
from fake_openai import FakeOpenAI
from helpers import FakeModel
from test_cards import SPECS, add_papers
from test_openai_compat import responder_for

from acadus_kb.config import Config
from acadus_kb.doctor import check, smoke
from acadus_kb.kb import KB
from acadus_kb.pipeline import sync
from acadus_kb.providers import ProviderError, public_endpoint, scrub_url
from acadus_kb.providers.anthropic_sdk import AnthropicSDK
from acadus_kb.providers.openai_compat import OpenAICompatible

SECRET = "s3cr3tPathSegment9z"
KEY = "sk-endpoint-secret-9876543210"


def secret_url(base: str, tail: str = "/agent/route") -> str:
    return f"{base}/wire/{SECRET}{tail}"


def dead_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def server(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    fake = FakeOpenAI().start()
    yield fake
    fake.stop()


def base_of(server) -> str:
    return server.url.removesuffix("/v1")


def set_provider(kb, **values):
    cfg = kb.root / "acadus-kb.toml"
    lines = "\n".join(f"{k} = {json.dumps(v)}" for k, v in values.items())
    text = cfg.read_text().replace('kind = "claude-cli"', lines).replace("concurrency = 4", "concurrency = 1")
    cfg.write_text(text)
    return KB(kb.root)


# The helpers --------------------------------------------------------------------------------

def test_public_endpoint_shows_scheme_host_and_port_only():
    assert public_endpoint(f"https://central.example.com:8443/wire/{SECRET}/a/b?token=zzz") == "https://central.example.com:8443"
    assert public_endpoint("http://user:pw@127.0.0.1:9/x") == "http://127.0.0.1:9"
    assert public_endpoint("http://[::1]:80/x") == "http://[::1]:80"
    assert public_endpoint("") == "(no endpoint)" and public_endpoint("not a url") == "(no endpoint)"


def test_scrub_url_removes_the_url_its_segments_and_its_query():
    url = f"https://c.example.com/wire/{SECRET}/agent/route?key=queryS3cret"
    text = f"POST {url}/chat/completions failed; path /wire/{SECRET}/agent/route/chat/completions; q=queryS3cret"
    out = scrub_url(text, url)
    assert SECRET not in out and "queryS3cret" not in out and "https://c.example.com" in out
    assert scrub_url("plain text", "") == "plain text"


# openai-compatible ------------------------------------------------------------------------------

def test_base_url_env_supplies_the_url_and_a_missing_variable_is_named(monkeypatch, server):
    monkeypatch.setenv("CENTRAL_URL", secret_url(base_of(server)))
    p = OpenAICompatible(Config({"provider": {"base_url_env": "CENTRAL_URL"}}))
    assert p.base_url.endswith(f"/wire/{SECRET}/agent/route") and p.version().endswith("127.0.0.1:" + str(server.url.rsplit(":")[-1].split("/")[0]))
    monkeypatch.delenv("CENTRAL_URL")
    with pytest.raises(ProviderError, match=r"base_url_env names \$CENTRAL_URL") as e:
        OpenAICompatible(Config({"provider": {"base_url_env": "CENTRAL_URL"}}))
    assert e.value.fatal
    # A literal base_url is the fallback when the variable is empty.
    p = OpenAICompatible(Config({"provider": {"base_url_env": "CENTRAL_URL", "base_url": server.url}}))
    assert p.base_url == server.url


def test_a_request_goes_to_the_secret_path_but_nothing_shows_it(kb, server, monkeypatch, tmp_path):
    monkeypatch.setenv("CENTRAL_URL", secret_url(base_of(server)))
    server.responder = responder_for(FakeModel(SPECS))
    kb = set_provider(kb, kind="openai-compatible", base_url_env="CENTRAL_URL", retry_backoff_s=0)
    add_papers(kb, tmp_path, ["calib"])
    res = sync(kb, offline=True)
    assert res["status"] == "success"
    assert server.requests[0]["path"] == f"/wire/{SECRET}/agent/route/chat/completions"
    blob = json.dumps(res, default=str) + "".join(p.read_text() for p in kb.runs.glob("*.json"))
    blob += "".join(p.read_text() for p in (kb.state / "cache").glob("*.json"))
    assert SECRET not in blob and KEY not in blob
    assert "provider-capabilities" in "".join(p.name for p in (kb.state / "cache").glob("*.json"))


def test_doctor_never_prints_the_secret_for_a_reachable_or_an_unreachable_endpoint(kb, server, monkeypatch):
    monkeypatch.setenv("CENTRAL_URL", secret_url(base_of(server)))
    kb = set_provider(kb, kind="openai-compatible", base_url_env="CENTRAL_URL")
    res = check(kb)
    text = json.dumps(res)
    assert SECRET not in text and "agent/route" not in text and res["endpoint"] == base_of(server)
    assert next(c for c in res["checks"] if c["check"] == "base_url")["detail"].startswith(base_of(server) + " answered HTTP 200")
    server.stop()
    res = check(kb)
    assert res["status"] == "failure" and SECRET not in json.dumps(res) and "agent/route" not in json.dumps(res)
    assert "not reachable" in next(c for c in res["checks"] if c["check"] == "base_url")["detail"]


def test_a_literal_base_url_is_also_kept_out_of_doctor_and_smoke(kb, server):
    kb = set_provider(kb, kind="openai-compatible", base_url=secret_url(base_of(server)))
    server.answer = {"answer": "hello", "count": 3}
    assert SECRET not in json.dumps(check(kb)) and SECRET not in json.dumps(smoke(kb))


def test_errors_and_attempt_records_from_a_dead_gateway_hide_the_url(kb, monkeypatch):
    dead = f"http://127.0.0.1:{dead_port()}"
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    p = OpenAICompatible(Config({"provider": {"base_url": secret_url(dead), "retries": 2, "retry_backoff_s": 0}}),
                         sleep=lambda s: None)
    with pytest.raises(ProviderError) as e:
        p.complete_structured("S", "T", {"type": "object", "properties": {"a": {"type": "string"}}}, "m", "low", 0.5, "A")
    assert SECRET not in str(e.value) and SECRET not in json.dumps(e.value.attempts)
    assert e.value.attempts  # the connection errors were recorded, scrubbed
    with pytest.raises(ProviderError) as e:
        p.chat([{"role": "user", "content": "hi"}], [], "m", None)
    assert SECRET not in str(e.value) and SECRET not in json.dumps(e.value.attempts)


def test_a_rejected_key_error_names_the_host_not_the_path(server, monkeypatch):
    monkeypatch.setenv("CENTRAL_URL", secret_url(base_of(server)))
    server.force_status = 401
    p = OpenAICompatible(Config({"provider": {"base_url_env": "CENTRAL_URL", "retry_backoff_s": 0}}))
    with pytest.raises(ProviderError) as e:
        p.complete_structured("S", "T", {"type": "object"}, "m", "low", 0.5, "A")
    assert base_of(server) in str(e.value) and SECRET not in str(e.value) and e.value.fatal


def test_the_capability_cache_key_has_no_path_and_tells_gateways_apart(tmp_path, server):
    one = OpenAICompatible(Config({"provider": {"base_url": secret_url(base_of(server), "/one")}}))
    two = OpenAICompatible(Config({"provider": {"base_url": secret_url(base_of(server), "/two")}}))
    assert SECRET not in one._caps_key("m") and one._caps_key("m") != two._caps_key("m")
    assert one._caps_key("m").startswith(base_of(server))


# anthropic-sdk ------------------------------------------------------------------------------------

def test_anthropic_defaults_leave_the_sdk_to_read_its_own_environment(monkeypatch):
    client = fa.install(monkeypatch, [])
    AnthropicSDK(Config({}))
    assert client.ctor == {"max_retries": 3}


def test_anthropic_base_url_and_api_key_env_reach_the_client_constructor(monkeypatch):
    client = fa.install(monkeypatch, [], GATEWAY_KEY="gateway-key-123456")
    p = AnthropicSDK(Config({"provider": {"base_url": "https://gw.example.com/anthropic", "api_key_env": "GATEWAY_KEY",
                                          "retries": 5}}))
    assert client.ctor == {"max_retries": 5, "base_url": "https://gw.example.com/anthropic", "api_key": "gateway-key-123456"}
    assert p.endpoint_id() == "https://gw.example.com"


def test_anthropic_base_url_env(monkeypatch):
    client = fa.install(monkeypatch, [], CENTRAL_ANTHROPIC=secret_url("https://central.example.com"))
    AnthropicSDK(Config({"provider": {"base_url_env": "CENTRAL_ANTHROPIC"}}))
    assert client.ctor["base_url"] == f"https://central.example.com/wire/{SECRET}/agent/route"
    monkeypatch.delenv("CENTRAL_ANTHROPIC")
    with pytest.raises(ProviderError, match=r"base_url_env names \$CENTRAL_ANTHROPIC") as e:
        AnthropicSDK(Config({"provider": {"base_url_env": "CENTRAL_ANTHROPIC"}}))
    assert e.value.fatal


def test_anthropic_key_variables_are_checked_and_named(monkeypatch):
    fa.install(monkeypatch, [])
    with pytest.raises(ProviderError, match=r"api_key_env names \$NOPE_KEY"):
        AnthropicSDK(Config({"provider": {"api_key_env": "NOPE_KEY"}}))
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    with pytest.raises(ProviderError, match="ANTHROPIC_API_KEY"):
        AnthropicSDK(Config({}))
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "token-123456")  # the SDK's own alternative
    AnthropicSDK(Config({}))
    # With api_key_env set, the standard variable is not consulted.
    monkeypatch.setenv("OTHER_KEY", "k-123456")
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN")
    AnthropicSDK(Config({"provider": {"api_key_env": "OTHER_KEY"}}))


def test_anthropic_errors_never_show_the_url_or_the_key(monkeypatch):
    client = fa.install(monkeypatch, [], GATEWAY_KEY="gateway-key-123456")
    p = AnthropicSDK(Config({"provider": {"base_url": secret_url("https://central.example.com"), "api_key_env": "GATEWAY_KEY"}}))
    leak = f"Connection error to https://central.example.com/wire/{SECRET}/agent/route/v1/messages with key gateway-key-123456"
    for call in (lambda: p.complete_structured("S", "T", {"type": "object"}, "m", "low", 0.5, "A"),
                 lambda: p.chat([{"role": "user", "content": "x"}], [], "m", None)):
        client.turns = [client.module.APIError(leak)]
        with pytest.raises(ProviderError) as e:
            call()
        assert SECRET not in str(e.value) and "gateway-key-123456" not in str(e.value)
        assert "https://central.example.com" in str(e.value)


def test_anthropic_doctor_shows_host_only_and_checks_the_named_key(kb, server, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setenv("CENTRAL_ANTHROPIC", secret_url(base_of(server)))
    monkeypatch.setenv("GATEWAY_KEY", "gateway-key-123456")
    kb = set_provider(kb, kind="anthropic-sdk", base_url_env="CENTRAL_ANTHROPIC", api_key_env="GATEWAY_KEY")
    res = check(kb)
    text = json.dumps(res)
    assert SECRET not in text and "gateway-key-123456" not in text and res["endpoint"] == base_of(server)
    by = {c["check"]: c for c in res["checks"]}
    assert by["base_url"]["ok"] and "HTTP 200" in by["base_url"]["detail"] and by["GATEWAY_KEY"]["ok"]
    monkeypatch.delenv("GATEWAY_KEY")
    assert not {c["check"]: c for c in check(kb)["checks"]}["GATEWAY_KEY"]["ok"]
    server.stop()
    res = check(kb)
    assert SECRET not in json.dumps(res) and not {c["check"]: c for c in res["checks"]}["base_url"]["ok"]


# provider.timeout_s reaches every provider's calls (the ideation turn lock's bound depends on it) -----------------------

def test_the_configured_timeout_reaches_every_provider_kind(monkeypatch):
    from acadus_kb.providers.claude_cli import ClaudeCLI
    from acadus_kb.providers.codex_cli import CodexCLI
    from acadus_kb.providers.openai_compat import OpenAICompatible
    cfg = Config({"provider": {"timeout_s": 77, "base_url": "https://gw.example.com/v1"}})
    assert ClaudeCLI(cfg).timeout == 77 and CodexCLI(cfg).timeout == 77
    monkeypatch.setenv("OPENAI_API_KEY", "k-123456")
    assert OpenAICompatible(cfg).timeout == 77
    client = fa.install(monkeypatch, [])
    AnthropicSDK(cfg)
    assert client.ctor["timeout"] == 77.0
    client = fa.install(monkeypatch, [])
    AnthropicSDK(Config({}))
    assert "timeout" not in client.ctor, "at the default: the SDK's own, as before"


def test_bounded_provider_hands_each_kind_the_explicit_timeout(golden_kb, monkeypatch):
    from acadus_kb.ideation import converse
    monkeypatch.setenv("OPENAI_API_KEY", "k-123456")
    for kind, extra in (("claude-cli", {}), ("codex-cli", {}), ("openai-compatible", {"base_url": "https://gw.example.com/v1"})):
        golden_kb.config.set("provider.kind", kind)
        for k, v in extra.items():
            golden_kb.config.set(f"provider.{k}", v)
        assert converse.bounded_provider(golden_kb, 42).timeout == 42, kind
    golden_kb.config.set("provider.kind", "anthropic-sdk")
    client = fa.install(monkeypatch, [])
    converse.bounded_provider(golden_kb, 42)
    assert client.ctor["timeout"] == 42.0
