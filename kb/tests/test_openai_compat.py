"""The openai-compatible provider against a local fake endpoint: the
structured-output ladder, repair turns, retries, fatal errors, effort and
cost handling, and that the API key never appears in anything raised."""
import json

import pytest
from fake_openai import FakeOpenAI
from helpers import FakeModel
from test_cards import SPECS, add_papers

from acadus_kb.config import Config
from acadus_kb.kb import KB
from acadus_kb.llm import Runner, UnpricedModel
from acadus_kb.pipeline import sync
from acadus_kb.providers import ProviderError, get_provider
from acadus_kb.providers.openai_compat import (OpenAICompatible, json_candidates, strictify, strip_added_nulls)

KEY = "sk-test-secret-1234567890"
SCHEMA = {"$id": "t.schema.json", "$schema": "http://json-schema.org/draft-07/schema#", "title": "T", "type": "object",
          "additionalProperties": False, "required": ["answer"], "properties": {"answer": {"type": "string"}}}


@pytest.fixture
def server(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    fake = FakeOpenAI().start()
    yield fake
    fake.stop()


def make(server, tmp_path=None, sleeps=None, **over):
    cfg = {"base_url": server.url, "retries": 3, "retry_backoff_s": 0, **over}
    path = (tmp_path / "caps.json") if tmp_path else None
    return OpenAICompatible(Config({"provider": cfg}), capabilities_path=path,
                            sleep=(sleeps.append if sleeps is not None else (lambda s: None)))


def call(p, model="gpt-x", effort="high", schema=SCHEMA):
    return p.complete_structured("SYSTEM", "TEXT", schema, model, effort, 0.5, "ANCHOR")


def caps(tmp_path):
    return json.loads((tmp_path / "caps.json").read_text())


# The ladder ----------------------------------------------------------------------------

def test_json_schema_rung_request_shape_and_memory(server, tmp_path):
    p = make(server, tmp_path)
    parsed, usage = call(p)
    assert parsed == {"answer": "ok"}
    req = server.requests[0]
    assert req["path"] == "/v1/chat/completions"
    assert req["headers"]["authorization"] == f"Bearer {KEY}"
    body = req["body"]
    rf = body["response_format"]
    assert rf["type"] == "json_schema" and rf["json_schema"]["strict"] is True
    assert "$id" not in rf["json_schema"]["schema"] and "$schema" not in rf["json_schema"]["schema"]
    assert "tools" not in body and "tool_choice" not in body
    assert body["messages"][0] == {"role": "system", "content": "SYSTEM"}
    assert body["messages"][1] == {"role": "user", "content": "ANCHOR\n\nTEXT"}
    assert body["reasoning_effort"] == "high"
    assert usage.input_tokens == 1000 and usage.output_tokens == 100 and usage.session_id == "chatcmpl-1"
    assert usage.model_usage["structured"] == "json_schema"
    assert list(caps(tmp_path).values()) == [{"structured": "json_schema"}]
    # The key names the host and port and a hash of the URL; the path may hold a secret.
    key = next(iter(caps(tmp_path)))
    assert server.url.replace("http://", "").removesuffix("/v1") in key and "/v1" not in key


def test_endpoint_rejects_response_format_falls_back_to_a_tool_and_remembers(server, tmp_path):
    server.reject_response_format = True
    p = make(server, tmp_path)
    parsed, usage = call(p)
    assert parsed == {"answer": "ok"} and usage.model_usage["structured"] == "tool"
    assert len(server.requests) == 2
    tool_req = server.requests[1]["body"]
    assert tool_req["tool_choice"] == "auto"  # a forced tool_choice is rejected by current Claude models
    assert tool_req["tools"][0]["function"]["name"] == "emit_result"
    assert tool_req["tools"][0]["function"]["parameters"]["required"] == ["answer"]
    assert "emit_result" in tool_req["messages"][0]["content"]
    assert "response_format" not in tool_req
    assert list(caps(tmp_path).values())[0]["structured"] == "tool"
    # The next call, from a fresh provider object, starts at the remembered rung.
    call(make(server, tmp_path))
    assert len(server.requests) == 3 and "tools" in server.requests[2]["body"]
    assert "response_format" not in server.requests[2]["body"]


def test_endpoint_rejects_tools_too_falls_back_to_text(server, tmp_path):
    server.reject_response_format = True
    server.reject_tools = True
    p = make(server, tmp_path)
    parsed, usage = call(p)
    assert parsed == {"answer": "ok"} and usage.model_usage["structured"] == "text"
    assert [("response_format" in r["body"], "tools" in r["body"]) for r in server.requests] == \
        [(True, False), (False, True), (False, False)]
    assert '"required": ["answer"]' in server.requests[2]["body"]["messages"][0]["content"]
    assert list(caps(tmp_path).values())[0]["structured"] == "text"


def test_a_tool_endpoint_that_answers_in_text_still_works(server):
    server.reject_response_format = True
    server.ignore_tools = True
    parsed, usage = call(make(server))
    assert parsed == {"answer": "ok"} and usage.model_usage["structured"] == "tool"


@pytest.mark.parametrize("style", ["fenced", "prose"])
def test_text_mode_extracts_fenced_json_and_json_inside_prose(server, style):
    server.style = style
    parsed, _ = call(make(server, structured="text"))
    assert parsed == {"answer": "ok"}
    assert "response_format" not in server.requests[0]["body"] and "tools" not in server.requests[0]["body"]


def test_invalid_once_then_valid_uses_one_repair_turn(server):
    server.invalid_first = 1
    p = make(server, structured="text")
    parsed, usage = call(p)
    assert parsed == {"answer": "ok"}
    assert len(server.requests) == 2
    repair = server.requests[1]["body"]["messages"]
    assert repair[2]["role"] == "assistant" and repair[3]["role"] == "user"
    assert "did not match the required structure" in repair[3]["content"]
    assert usage.input_tokens == 2000 and usage.output_tokens == 200  # both replies are billed


def test_invalid_twice_fails_after_one_repair_and_reports_the_spend(server):
    server.invalid_first = 5
    p = make(server, structured="text")
    p.pricing = {"gpt-x": {"input": 1.0, "output": 2.0}}
    with pytest.raises(ProviderError) as e:
        call(p)
    assert len(server.requests) == 2 and not e.value.fatal
    assert "after one repair turn" in str(e.value)
    spent = sum(a.get("total_cost_usd") or 0 for a in e.value.attempts)
    assert spent == pytest.approx(2 * (1000 * 1.0 + 100 * 2.0) / 1e6)


def test_explicit_mode_does_not_fall_back(server):
    server.reject_response_format = True
    with pytest.raises(ProviderError, match="json_schema mode"):
        call(make(server, structured="json_schema"))
    assert len(server.requests) == 1
    with pytest.raises(ProviderError, match="structured must be one of"):
        make(server, structured="bogus")


def test_optional_fields_in_strict_mode_are_made_nullable_and_the_nulls_stripped(server):
    schema = {"$id": "o.schema.json", "type": "object", "additionalProperties": False, "required": ["answer"],
              "properties": {"answer": {"type": "string"}, "note": {"type": "string"},
                             "kind": {"enum": ["a", "b"]},
                             "inner": {"type": "object", "additionalProperties": False, "properties": {"x": {"type": "integer"}}},
                             "maybe": {"type": ["string", "null"]}}}
    server.answer = {"answer": "x", "note": None, "kind": None, "inner": {"x": None}, "maybe": None}
    parsed, _ = call(make(server), schema=schema)
    sent = server.requests[0]["body"]["response_format"]["json_schema"]["schema"]
    assert sent["required"] == ["answer", "note", "kind", "inner", "maybe"]
    assert sent["properties"]["note"]["type"] == ["string", "null"]
    assert None in sent["properties"]["kind"]["enum"] and sent["properties"]["kind"]["type"] == ["string", "null"]
    assert sent["properties"]["inner"]["required"] == ["x"] and sent["properties"]["inner"]["additionalProperties"] is False
    assert sent["properties"]["maybe"] == {"type": ["string", "null"]}
    # Nulls the original schema does not allow are removed; a null it allows stays.
    assert parsed == {"answer": "x", "inner": {}, "maybe": None}


def test_a_non_strict_schema_skips_the_json_schema_rung_in_auto_mode(server):
    schema = {"$id": "f.schema.json", "type": "object", "required": ["answer"],
              "properties": {"answer": {"type": "string"}, "extra": {"type": "object"}}}
    assert strictify(schema) is None
    parsed, usage = call(make(server), schema=schema)
    assert parsed == {"answer": "ok"} and usage.model_usage["structured"] == "tool"
    assert "response_format" not in server.requests[0]["body"]


def test_a_schema_that_skips_strict_mode_does_not_overwrite_what_is_remembered(server, tmp_path):
    p = make(server, tmp_path)
    call(p)
    free_form = {"$id": "f.schema.json", "type": "object", "required": ["answer"],
                 "properties": {"answer": {"type": "string"}, "extra": {"type": "object"}}}
    call(p, schema=free_form)
    assert "tools" in server.requests[1]["body"]
    assert list(caps(tmp_path).values()) == [{"structured": "json_schema"}]


def test_strictify_and_null_stripping_handle_refs_and_arrays():
    schema = {"type": "object", "required": ["items"], "properties": {"items": {"type": "array", "items": {"$ref": "#/definitions/item"}}},
              "definitions": {"item": {"type": "object", "required": ["id"],
                                       "properties": {"id": {"type": "string"}, "label": {"type": "string"}}}}}
    strict = strictify(schema)
    assert strict["definitions"]["item"]["required"] == ["id", "label"]
    assert strict["definitions"]["item"]["additionalProperties"] is False
    data = {"items": [{"id": "a", "label": None}, {"id": "b", "label": "x"}]}
    assert strip_added_nulls(data, schema, schema) == {"items": [{"id": "a"}, {"id": "b", "label": "x"}]}


def test_json_candidates():
    assert json_candidates('{"a": 1}') == [{"a": 1}]
    assert json_candidates('x ```json\n{"a": 1}\n``` y') == [{"a": 1}]
    assert json_candidates('before {"a": {"b": 2}} after {"c": 3}') == [{"a": {"b": 2}}, {"c": 3}]
    assert json_candidates("no json here") == []
    assert json_candidates("[1, 2]") == []


# Retries and errors --------------------------------------------------------------------

def test_429_honours_retry_after_then_succeeds(server):
    server.script = [(429, {"Retry-After": "7"}), (503, {})]
    sleeps = []
    parsed, _ = call(make(server, sleeps=sleeps))
    assert parsed == {"answer": "ok"} and len(server.requests) == 3
    assert sleeps[0] == 7.0 and sleeps[1] == 0  # Retry-After, then the (zero) backoff for the 503


def test_429_exhausts_retries_without_being_fatal(server):
    server.script = [(429, {"Retry-After": "1"})] * 5
    sleeps = []
    with pytest.raises(ProviderError) as e:
        call(make(server, sleeps=sleeps, retries=2))
    assert not e.value.fatal and "429" in str(e.value) and len(server.requests) == 2 and sleeps == [1.0]


def test_a_very_long_retry_after_is_capped(server):
    server.script = [(429, {"Retry-After": "86400"})]
    sleeps = []
    call(make(server, sleeps=sleeps))
    assert sleeps == [120.0]


def test_401_is_fatal_immediately_and_the_key_is_never_in_the_error(server):
    server.force_status = 401
    server.echo_auth = True
    with pytest.raises(ProviderError) as e:
        call(make(server))
    assert e.value.fatal and len(server.requests) == 1
    text = str(e.value) + json.dumps(e.value.attempts)
    assert KEY not in text and "$OPENAI_API_KEY" in text


def test_network_failure_retries_then_fails_without_the_key(server):
    server.stop()
    with pytest.raises(ProviderError) as e:
        call(make(server, retries=2))
    assert not e.value.fatal and KEY not in str(e.value) + json.dumps(e.value.attempts)


def test_truncated_reply_names_the_setting(server):
    server.finish_reason = "length"
    with pytest.raises(ProviderError, match="max_output_tokens"):
        call(make(server))


def test_other_client_errors_are_not_retried_and_not_fatal(server):
    server.script = [(404, {})]
    with pytest.raises(ProviderError) as e:
        call(make(server))
    assert not e.value.fatal and len(server.requests) == 1


def test_missing_base_url_is_a_fatal_configuration_error():
    with pytest.raises(ProviderError, match="base_url") as e:
        OpenAICompatible(Config({}))
    assert e.value.fatal


# Effort, tokens, headers ---------------------------------------------------------------

def test_effort_rejected_is_dropped_retried_once_and_remembered(server, tmp_path):
    server.reject_fields = {"reasoning_effort"}
    parsed, _ = call(make(server, tmp_path))
    assert parsed == {"answer": "ok"} and len(server.requests) == 2
    assert "reasoning_effort" in server.requests[0]["body"] and "reasoning_effort" not in server.requests[1]["body"]
    assert list(caps(tmp_path).values())[0]["effort"] == "drop"
    call(make(server, tmp_path))
    assert len(server.requests) == 3 and "reasoning_effort" not in server.requests[2]["body"]


def test_effort_is_not_sent_when_turned_off(server):
    call(make(server, send_effort=False))
    assert "reasoning_effort" not in server.requests[0]["body"]


def test_max_tokens_is_renamed_when_the_endpoint_asks_for_max_completion_tokens(server, tmp_path):
    server.reject_fields = {"max_tokens"}
    orig = server.handle

    def handle(path, headers, body):
        if "max_tokens" in body:
            server.requests.append({"path": path, "headers": headers, "body": body})
            return 400, {"error": {"message": "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead."}}, {}
        return orig(path, headers, body)
    server.handle = handle
    call(make(server, tmp_path, max_output_tokens=777))
    assert server.requests[-1]["body"]["max_completion_tokens"] == 777 and "max_tokens" not in server.requests[-1]["body"]
    assert list(caps(tmp_path).values())[0]["token_param"] == "max_completion_tokens"


def test_extra_headers_are_sent_and_their_values_are_redacted(server):
    server.force_status = 500
    server.echo_auth = False
    p = make(server, extra_headers={"x-gateway-token": "gw-secret-token-abc"}, retries=1)
    with pytest.raises(ProviderError):
        call(p)
    assert server.requests[0]["headers"]["x-gateway-token"] == "gw-secret-token-abc"
    assert p._redact("oops gw-secret-token-abc and sk-abcdefghijkl") == "oops [redacted] and sk-[redacted]"


def test_no_key_means_no_authorization_header(server, monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY")
    call(make(server))
    assert "authorization" not in server.requests[0]["headers"]


def test_api_key_env_is_configurable(server, monkeypatch):
    monkeypatch.setenv("MY_GATEWAY_KEY", "gateway-key-0987654321")
    call(make(server, api_key_env="MY_GATEWAY_KEY"))
    assert server.requests[0]["headers"]["authorization"] == "Bearer gateway-key-0987654321"


# Cost ------------------------------------------------------------------------------------

def test_cost_comes_from_pricing_then_the_litellm_header_then_none(server):
    server.cost_header = "0.123"
    p = make(server)
    p.pricing = {"priced": {"input": 2.0, "output": 10.0}}
    _, usage = call(p, model="priced")
    assert usage.total_cost_usd == pytest.approx((1000 * 2.0 + 100 * 10.0) / 1e6)
    assert usage.model_usage["cost_source"] == "computed from [pricing]"
    _, usage = call(p, model="unlisted")
    assert usage.total_cost_usd == 0.123 and "header" in usage.model_usage["cost_source"]
    server.cost_header = None
    _, usage = call(p, model="unlisted")
    assert usage.total_cost_usd is None and usage.model_usage["cost_source"] == "unknown"


# Through the pipeline --------------------------------------------------------------------

def stage_of(schema: dict) -> str:
    props = schema.get("properties") or {}
    for key, stage in (("claims", "card"), ("decisions", "adjudicate"), ("completions", "complete"), ("links", "claim_links"),
                       ("established", "synth_concept"), ("narrative", "synth_challenge"), ("opening", "brief")):
        if key in props:
            return stage
    raise AssertionError(f"unknown schema {sorted(props)}")


def responder_for(model: FakeModel):
    def respond(body):
        if "response_format" in body:
            schema = body["response_format"]["json_schema"]["schema"]
        else:
            schema = body["tools"][0]["function"]["parameters"]
        anchor, _, user = body["messages"][1]["content"].partition("\n\n")
        return model(stage_of(schema), body["messages"][0]["content"], user, schema, anchor)
    return respond


def use_endpoint(kb, url, **extra):
    cfg = kb.root / "acadus-kb.toml"
    lines = [f'base_url = "{url}"', "retry_backoff_s = 0"] + [f"{k} = {json.dumps(v)}" for k, v in extra.items()]
    text = cfg.read_text().replace("concurrency = 4", "concurrency = 1")
    text = text.replace('kind = "claude-cli"', 'kind = "openai-compatible"\n' + "\n".join(lines))
    cfg.write_text(text)
    return KB(kb.root)


def test_a_sync_through_the_endpoint_cards_papers_and_records_the_model(kb, server, tmp_path):
    server.responder = responder_for(FakeModel(SPECS))
    kb = use_endpoint(kb, server.url)
    add_papers(kb, tmp_path, ["calib", "reliance"])
    res = sync(kb, offline=True)
    assert res["status"] == "success", res
    assert res["card"]["written"] == 2 and res["cost_usd"] > 0
    from acadus_kb.kb import Store
    stages = [fm["extraction"]["stages"]["card"] for _, fm, _ in Store(kb).papers()]
    assert {s["model"] for s in stages} == {"claude-sonnet-5-5"}
    assert (kb.state / "cache" / "provider-capabilities.json").exists()
    log = json.dumps([json.loads(p.read_text()) for p in kb.runs.glob("*.json")])
    assert KEY not in log and '"provider": "openai-compatible"' in log


def test_401_stops_the_stage_and_the_run_is_partial(kb, server, tmp_path):
    server.force_status = 401
    server.echo_auth = True
    kb = use_endpoint(kb, server.url)
    add_papers(kb, tmp_path, ["calib", "reliance", "onboard"])
    res = sync(kb, offline=True)
    assert res["status"] == "partial" and "refused the credentials" in res["reason"]
    assert len(server.requests) == 1  # nothing is started after the fatal error
    assert KEY not in json.dumps(res, default=str)
    assert KEY not in "".join(p.read_text() for p in kb.runs.glob("*.json"))


def test_unpriced_model_without_a_budget_runs_and_with_a_budget_refuses(kb, server, tmp_path):
    server.responder = responder_for(FakeModel(SPECS))
    kb = use_endpoint(kb, server.url)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('"claude-sonnet-5-5"', '"vendor/custom-model"'))
    kb = KB(kb.root)
    add_papers(kb, tmp_path, ["calib"])
    with pytest.raises(UnpricedModel) as e:
        sync(kb, offline=True, budget_usd=1.0)
    assert 'vendor/custom-model' in str(e.value) and '[pricing."vendor/custom-model"]' in str(e.value)
    assert server.requests == []
    res = sync(kb, offline=True)
    assert res["status"] == "success" and res["card"]["written"] == 1 and res["cost_usd"] == 0
    # Listing the model in [pricing] makes the budget available.
    cfg.write_text(cfg.read_text() + '\n[pricing."vendor/custom-model"]\ninput = 1.0\noutput = 4.0\n')
    kb = KB(kb.root)
    add_papers(kb, tmp_path, ["reliance"])
    before = len(server.requests)
    res = sync(kb, offline=True, budget_usd=5.0)
    calls = len(server.requests) - before
    assert res["status"] == "success" and calls > 0
    assert res["cost_usd"] == pytest.approx(calls * (1000 * 1.0 + 100 * 4.0) / 1e6)


def test_cli_refuses_a_budget_for_an_unpriced_model(kb, run, server):
    kb = use_endpoint(kb, server.url)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('model_card = "claude-sonnet-5-5"', 'model_card = "mystery-1"'))
    res = run("sync", "--budget-usd", "2")
    assert res["status"] == "failure" and "mystery-1" in res["reason"] and "[pricing" in res["reason"]
    # The Claude CLI reports its own costs, so an unlisted model does not block a budget there.
    from acadus_kb.llm import require_priced
    cfg.write_text(cfg.read_text().replace('kind = "openai-compatible"', 'kind = "claude-cli"'))
    require_priced(KB(kb.root), 2.0)


def test_get_provider_builds_it_with_the_capabilities_path(kb, server):
    kb = use_endpoint(kb, server.url)
    p = get_provider(kb)
    assert isinstance(p, OpenAICompatible)
    call(p)
    assert (kb.root / ".acadus-kb" / "cache" / "provider-capabilities.json").exists()


def test_runner_with_a_fatal_provider_error_refuses_later_calls_without_a_request(kb, server):
    server.force_status = 401
    kb = use_endpoint(kb, server.url)
    runner = Runner(kb, get_provider(kb), None)
    for _ in range(2):
        with pytest.raises(ProviderError) as e:
            runner.call("adjudicate", '{"candidates": []}', "anchor", "t")
        assert e.value.fatal
    assert len(server.requests) == 1
