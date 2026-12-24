"""The tool registry: one definition behind the MCP server and the Ask
harness. The MCP outputs themselves are frozen in test_golden_mcp.py."""
import asyncio
import json

import pytest
from test_golden_mcp import IDS

from acadus_kb import tools
from acadus_kb.kb import KBError
from acadus_kb.mcp_server import build_server
from acadus_kb.tools import REGISTRY, Ctx, ToolError

NAMES = ["search", "get", "neighbors", "path", "challenges", "contradictions", "timeline", "queue", "sql", "cite_check", "submit_check", "mark", "propose"]


def test_the_registry_holds_every_tool_with_its_flags():
    assert list(REGISTRY) == NAMES
    assert [t.name for t in tools.select(writes=False)] == [n for n in NAMES if n not in ("mark", "propose")]
    assert {t.name for t in REGISTRY.values() if t.writes} == {"mark", "propose"}
    assert REGISTRY["mark"].min_role == "reader" and REGISTRY["propose"].min_role == "contributor"
    # Ask answers from the knowledge base; the citation check goes to the network, so it is a tool for clients only.
    assert tools.ASK_TOOLS == tuple(t.name for t in tools.select(writes=False) if t.name not in ("cite_check", "submit_check"))


def test_the_mcp_server_advertises_what_the_registry_holds(golden_kb):
    # The `layer` argument is advertised only for a KB with upstreams (test_federation.py), so a KB
    # without them is compared with the registry minus that one property.
    listed = {t.name: t for t in asyncio.run(build_server(golden_kb).list_tools())}
    assert list(listed) == NAMES
    for name, t in REGISTRY.items():
        assert listed[name].description == t.description
        advertised = listed[name].input_schema
        expected = tools.advertised_schema(golden_kb, t)
        assert "layer" not in expected["properties"]
        # The registry drops pydantic's titles and collapses `X | None`; the rest must agree.
        assert set(advertised["properties"]) == set(expected["properties"])
        assert advertised.get("required", []) == expected["required"]
        for prop, schema in expected["properties"].items():
            theirs = advertised["properties"][prop]
            kinds = {o.get("type") for o in theirs["anyOf"]} - {"null"} if "anyOf" in theirs else {theirs.get("type")}
            assert schema.get("type") in kinds, (name, prop)


def test_schemas_are_plain_objects_a_model_can_read():
    s = REGISTRY["neighbors"].input_schema
    assert s["required"] == ["id"] and s["properties"]["depth"] == {"default": 1, "type": "integer"}
    assert s["properties"]["relation"] == {"type": "string"}
    assert "title" not in str(s) and "anyOf" not in str(s)
    assert REGISTRY["propose"].input_schema["properties"]["evidence"]["type"] == "array"


def test_a_role_below_the_minimum_is_refused_and_hidden(golden_kb):
    assert [t.name for t in tools.select(role="reader")] == [n for n in NAMES if n != "propose"]
    assert [t.name for t in tools.select(role="contributor")] == NAMES
    with pytest.raises(ToolError, match="contributor"):
        tools.call(golden_kb, Ctx(role="reader"), "propose", {"kind": "reparent", "patch": {}, "rationale": "x"})
    hidden = {t.name for t in asyncio.run(build_server(golden_kb, role="reader").list_tools())}
    assert "propose" not in hidden and "mark" in hidden
    only = {t.name for t in asyncio.run(build_server(golden_kb, tools=["get", "sql"]).list_tools())}
    assert only == {"get", "sql"}


def test_call_validates_arguments_against_the_schema(golden_kb):
    ctx = Ctx()
    for name, args, expect in (("get", {}, "id"), ("get", {"id": 3}, "id"), ("get", {"id": "x", "extra": 1}, "extra"),
                               ("search", {"query": "x", "limit": "many"}, "limit"), ("nope", {}, "no tool named"),
                               ("get", ["not", "an", "object"], "JSON object"), ("get", None, "JSON object")):
        with pytest.raises(ToolError, match=expect):
            tools.call(golden_kb, ctx, name, args)
    assert tools.call(golden_kb, ctx, "get", {"id": IDS["target"]})["kind"] == "paper"
    with pytest.raises(KBError):  # a handler's own error passes through untouched
        tools.call(golden_kb, ctx, "get", {"id": "no-such-record"})


def test_results_render_as_json_with_non_ascii_kept_and_long_ones_cut():
    text = tools.render_result({"title": "Zürich · naïve 研究"})
    assert "研究" in text and "\\u" not in text
    long = tools.render_result({"x": "a" * (tools.MAX_RESULT_CHARS + 50)})
    assert long.endswith("narrow the request]") and len(long) < tools.MAX_RESULT_CHARS + 200


def test_summaries_match_what_the_page_has_always_shown():
    assert tools.summarize_result('{"results": [1, 2, 3]}') == "3 results"
    assert tools.summarize_result('{"kind": "paper", "id": "p1"}') == "paper p1"
    assert tools.summarize_result("plain   text\nhere", True) == "error: plain text here"


def test_handlers_receive_the_user_so_personal_reads_work_through_both_front_ends(golden_kb):
    """In a shared KB the reading status belongs to a person; the ctx carries it."""
    from acadus_kb.cli import main
    assert main(["-q", "--kb", str(golden_kb.root), "kind", "set", "shared", "--owner", "ann@example.com"]) == 0
    from acadus_kb.kb import KB
    shared = KB(golden_kb.root)
    with pytest.raises(KBError, match="shared"):
        tools.call(shared, Ctx(), "mark", {"paper_id": IDS["target"], "status": "read"})
    out = tools.call(shared, Ctx(user="bob@example.com"), "mark", {"paper_id": IDS["target"], "status": "read"})
    assert out["status"] == "success"
    bob = tools.call(shared, Ctx(user="bob@example.com"), "get", {"id": IDS["target"]})
    ann = tools.call(shared, Ctx(user="ann@example.com"), "get", {"id": IDS["target"]})
    assert bob["frontmatter"]["reading"]["status"] == "read" and ann["frontmatter"]["reading"]["status"] == "unread"
    # The MCP server resolves the user per call, with the same result.
    server = build_server(shared, user=lambda: "bob@example.com")
    res = asyncio.run(server.call_tool("get", {"id": IDS["target"]}))
    assert json.loads(res.content[0].text)["frontmatter"]["reading"]["status"] == "read"
