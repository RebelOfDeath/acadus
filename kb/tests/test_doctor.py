"""`doctor` for each provider kind, and the Docker image's Claude CLI argument."""
import json
from pathlib import Path

import pytest
from fake_openai import FakeOpenAI

from acadus_kb.doctor import check, smoke
from acadus_kb.kb import KB

KEY = "sk-doctor-secret-1234567"


@pytest.fixture
def server(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    fake = FakeOpenAI().start()
    yield fake
    fake.stop()


def use_endpoint(kb, url, **extra):
    cfg = kb.root / "acadus-kb.toml"
    lines = [f'base_url = "{url}"'] + [f"{k} = {json.dumps(v)}" for k, v in extra.items()]
    cfg.write_text(cfg.read_text().replace('kind = "claude-cli"', 'kind = "openai-compatible"\n' + "\n".join(lines)))
    return KB(kb.root)


def names(res):
    return {c["check"]: c for c in res["checks"]}


def test_claude_cli_provider_still_reports_the_cli(kb):
    res = check(kb)
    assert res["provider"] == "claude-cli" and "claude binary" in names(res) and "isolation" in res
    assert names(res)["provider"]["detail"] == "claude-cli"


def test_openai_compatible_does_not_report_the_cli_as_missing(kb, server):
    kb = use_endpoint(kb, server.url)
    res = check(kb)
    c = names(res)
    assert "claude binary" not in c and "claude version" not in c and "auth" not in c
    assert c["provider"]["detail"] == "openai-compatible"
    assert c["base_url"]["ok"] and "HTTP 200" in c["base_url"]["detail"]
    assert c["api key"]["ok"] and KEY not in json.dumps(res)
    assert res["status"] == "success"


def test_a_missing_key_is_a_warning_not_a_failure(kb, server, monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY")
    res = check(use_endpoint(kb, server.url))
    c = names(res)["api key"]
    assert not c["ok"] and c["level"] == "warning" and "$OPENAI_API_KEY is not set" in c["detail"]
    assert res["status"] == "success"


def test_an_unreachable_endpoint_fails_the_check_without_printing_the_key(kb, server):
    server.stop()
    res = check(use_endpoint(kb, server.url))
    assert res["status"] == "failure" and not names(res)["base_url"]["ok"] and KEY not in json.dumps(res)


def test_a_missing_base_url_is_reported(kb):
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('kind = "claude-cli"', 'kind = "openai-compatible"'))
    res = check(KB(kb.root))
    assert res["status"] == "failure" and "base_url" in names(res)["base_url"]["detail"]


def test_unlisted_models_are_a_warning(kb, server):
    kb = use_endpoint(kb, server.url)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('model_card = "claude-sonnet-5-5"', 'model_card = "vendor/x"'))
    c = names(check(KB(kb.root)))["pricing: vendor/x"]
    assert c["level"] == "warning" and "--budget-usd" in c["detail"]


def test_unknown_provider_kind_is_an_error(kb):
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('kind = "claude-cli"', 'kind = "carrier-pigeon"'))
    res = check(KB(kb.root))
    assert res["status"] == "failure" and not names(res)["provider"]["ok"]


def test_smoke_runs_the_ladder_from_the_top_and_records_the_rung(kb, server):
    server.reject_response_format = True
    server.answer = {"answer": "hello", "count": 3}
    kb = use_endpoint(kb, server.url)
    caps = kb.state / "cache" / "provider-capabilities.json"
    caps.parent.mkdir(parents=True, exist_ok=True)
    from acadus_kb.providers.openai_compat import OpenAICompatible
    key = OpenAICompatible(kb.config)._caps_key("claude-sonnet-5-5")
    caps.write_text(json.dumps({key: {"structured": "text"}}))
    res = smoke(kb)
    assert res["status"] == "success", res
    assert "through the tool rung" in res["smoke"][0]["detail"] and KEY not in json.dumps(res)
    assert json.loads(caps.read_text())[key]["structured"] == "tool"


def test_smoke_reports_a_failing_endpoint(kb, server):
    server.force_status = 401
    res = smoke(use_endpoint(kb, server.url))
    assert res["status"] == "failure" and not res["smoke"][0]["ok"] and KEY not in json.dumps(res)


def test_doctor_command_with_smoke(kb, server, run):
    server.answer = {"answer": "hello", "count": 3}
    use_endpoint(kb, server.url)
    res = run("doctor", "--smoke")
    assert res["status"] == "success" and res["smoke"][0]["ok"]


def test_dockerfile_makes_the_claude_cli_a_build_argument_that_defaults_on():
    docker = Path(__file__).parent.parent / "docker"
    text = (docker / "Dockerfile").read_text()
    server, local = text.split("FROM base AS server")[1].split("FROM base AS local")
    install = 'RUN if [ "$WITH_CLAUDE_CLI" = "1" ]; then install-claude-cli "$CLAUDE_CODE_VERSION"; fi'
    assert "ARG WITH_CLAUDE_CLI=1" in local and install in local
    assert "ARG WITH_CLAUDE_CLI=0" in server and install in server      # the org server's image leaves it out
    assert "npm install -g" in (docker / "install-claude-cli.sh").read_text() and "npm install" not in text


def test_doctor_reports_the_ask_engine(kb, server):
    from acadus_kb.doctor import check
    c = names(check(kb))["ask engine"]
    assert c["ok"] and c["detail"].startswith("claude-cli") and "Claude CLI login" in c["detail"]
    kb = use_endpoint(kb, server.url)
    res = check(kb)
    assert names(res)["ask engine"]["detail"].startswith("harness") and "model_ask" in names(res)["ask engine"]["detail"]
    # The harness needs a price for model_ask, which is not listed here.
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('model_ask = "claude-opus-5-5"', 'model_ask = "vendor/ask-model"'))
    c = names(check(KB(kb.root)))["pricing: vendor/ask-model"]
    assert c["level"] == "warning" and "--budget-usd" in c["detail"]
    cfg.write_text(cfg.read_text() + '\n[web]\nask_engine = "claude-cli"\n')
    assert names(check(KB(kb.root)))["ask engine"]["detail"].startswith("claude-cli")


def test_doctor_flags_an_ask_engine_that_cannot_work(kb):
    from acadus_kb.doctor import check
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[web]\nask_engine = "harness"\n')
    res = check(KB(kb.root))
    c = names(res)["ask engine"]
    assert not c["ok"] and "anthropic-sdk" in c["detail"] and res["status"] == "failure"
