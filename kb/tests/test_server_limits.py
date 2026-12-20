"""Server-forced settings (`server.toml`): a hosted KB cannot add headers to the
server's model endpoint, and `[limits]` ceilings cap the KB's own Ask limits."""
import pytest
from fake_openai import FakeOpenAI
from server_support import build_org, make_cfg
from test_golden_personal import IDS, golden_kb  # noqa: F401
from test_server_web import BOB, hosted_org, stream

from acadus_kb.server import config as C, kbweb


def test_ceilings_are_the_smaller_of_the_two_values(golden_kb):  # noqa: F811
    cfg = C.from_dict({"limits": {"ask_max_turns": 4, "ask_budget_usd": 0.25, "ask_timeout_s": 90}})
    golden_kb.config.set("web.ask_max_turns", 16)
    golden_kb.config.set("web.ask_budget_usd", 0.10)     # lower than the ceiling: the KB's value stays
    golden_kb.config.set("web.ask_timeout_s", 600)
    kbweb.force_provider(cfg, golden_kb)
    assert golden_kb.config.get("web.ask_max_turns") == 4
    assert golden_kb.config.get("web.ask_budget_usd") == pytest.approx(0.10)
    assert golden_kb.config.get("web.ask_timeout_s") == 90


def test_no_ceiling_leaves_the_kbs_values_alone(golden_kb):  # noqa: F811
    golden_kb.config.set("web.ask_max_turns", 99)
    kbweb.force_provider(C.from_dict({}), golden_kb)
    assert golden_kb.config.get("web.ask_max_turns") == 99


def test_a_ceiling_applies_when_the_kb_sets_nothing(golden_kb):  # noqa: F811
    golden_kb.config.data.get("web", {}).clear()
    kbweb.force_provider(C.from_dict({"limits": {"ask_max_turns": 3}}), golden_kb)
    assert golden_kb.config.get("web.ask_max_turns") == 3


def test_limits_and_headers_are_validated():
    with pytest.raises(C.KBError, match="limits.ask_budget_usd"):
        C.from_dict({"limits": {"ask_budget_usd": 0}})
    with pytest.raises(C.KBError, match="extra_headers"):
        C.from_dict({"provider": {"extra_headers": ["x"]}})


def test_the_template_parses_with_the_new_tables(tmp_path):
    C.write_template(tmp_path / "server.toml")
    cfg = C.load(tmp_path / "server.toml")
    assert cfg.limit_ask_max_turns is None and cfg.provider.extra_headers == {}


def test_the_servers_headers_replace_the_kbs_and_the_kb_cannot_add_its_own(tmp_path, db_url, server_env, golden_kb,  # noqa: F811
                                                                              monkeypatch):
    good = FakeOpenAI().start()
    monkeypatch.setenv("ACADUS_MODEL_KEY", "server-model-key-123456")
    cfg = make_cfg(tmp_path, db_url, provider={"kind": "openai-compatible", "base_url": good.url,
                                               "extra_headers": {"x-server-route": "research"}},
                   limits={"ask_max_turns": 1})
    o = hosted_org(build_org(cfg), golden_kb)
    try:
        toml = o.folder("hall") / "acadus-kb.toml"
        toml.write_text(toml.read_text().replace('kind = "claude-cli"', 'kind = "openai-compatible"', 1)
                        + '\n[provider.extra_headers]\nx-kb-route = "elsewhere"\nx-server-route = "overridden"\n'
                          '\n[web]\nask_max_turns = 40\n')
        good.chat_turns = [{"tool_calls": [{"name": "get", "arguments": {"id": IDS["target"]}}]},
                           {"tool_calls": [{"name": "get", "arguments": {"id": IDS["target"]}}]},
                           {"text": "Never reached."}]
        bob = o.as_user(BOB)
        r = bob.post("/kb/hall/api/ask", json={"question": "What is the target about?"})
        assert r.status_code == 200, r.text
        events = stream(bob, f"/kb/hall/api/stream/{r.json()['id']}")
        headers = good.requests[0]["headers"]
        assert headers["x-server-route"] == "research" and "x-kb-route" not in headers
        # The KB asked for 40 turns; the server's ceiling of 1 stopped the question.
        assert len(good.requests) == 1
        result = events[-1]
        assert result["subtype"] == "error_max_turns" and result["turns"] == 1
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()
        good.stop()
