"""`serve mcp --read-only`: the server lists and accepts only the tools that neither write nor call a model."""
import asyncio

import pytest

from acadus_kb import tools
from acadus_kb.agents import install, server_command
from acadus_kb.kb import KB
from acadus_kb.mcp_server import build_server

CORE_READ = {"search", "get", "neighbors", "path", "challenges", "contradictions", "timeline", "queue", "sql", "cite_check", "submit_check"}
CORE_ALL = CORE_READ | {"mark", "propose"}
IDEATION_READ = {"ideas", "sessions", "results", "trajectory", "transcripts"}
IDEATION_WRITE = {"idea_suggest", "idea_ground", "idea_edit", "session_new", "session_say", "session_recap",
                  "result_record", "idea_contribute", "transcript_extract"}
PAID = {"session_say", "session_recap", "transcript_extract"}


@pytest.fixture
def ikb(golden_kb, run):
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


def listed(server):
    return {t.name: t for t in asyncio.run(server.list_tools())}


def refused(server, name, args):
    try:
        result = asyncio.run(server.call_tool(name, args))
    except Exception as e:      # the framework raises for an unknown tool
        return str(e)
    assert result.is_error, result
    return result.content[0].text


def test_a_plain_kb_lists_only_the_read_tools(golden_kb):
    server = build_server(golden_kb, read_only=True)
    assert set(listed(server)) == CORE_READ
    assert "This server is read-only" in server.instructions
    assert "This server is read-only" not in build_server(golden_kb).instructions


def test_a_plain_kb_keeps_its_full_tool_list_without_the_flag(golden_kb):
    assert set(listed(build_server(golden_kb))) == CORE_ALL
    assert set(listed(build_server(golden_kb, read_only=False))) == CORE_ALL


def test_an_ideation_kb_lists_its_read_tools_and_none_that_write_or_pay(ikb):
    names = set(listed(build_server(ikb, read_only=True)))
    assert names == CORE_READ | IDEATION_READ
    registry = tools.for_kb(ikb)
    assert all(not registry[n].writes and not registry[n].paid for n in names)
    assert not names & PAID


def test_an_ideation_kb_keeps_its_full_tool_list_without_the_flag(ikb):
    assert set(listed(build_server(ikb))) == CORE_ALL | IDEATION_READ | IDEATION_WRITE


@pytest.mark.parametrize("kb_fixture", ["golden_kb", "ikb"])
def test_every_listed_tool_has_writes_false_and_no_paid_tool(kb_fixture, request):
    kb = request.getfixturevalue(kb_fixture)
    registry = tools.for_kb(kb)
    for name in listed(build_server(kb, read_only=True)):
        assert registry[name].writes is False and registry[name].paid is False


@pytest.mark.parametrize("name,args", [
    ("mark", {"paper_id": "x", "status": "read"}),
    ("propose", {"kind": "tag", "patch": {}, "rationale": "r"}),
    ("idea_suggest", {"statement": "s"}),
    ("result_record", {"tests": "idea-x@1", "outcome": "supports", "statement": "s", "runs": []}),
    ("session_say", {"session": "session-x", "text": "hi"}),
])
def test_a_call_to_a_write_tool_is_refused_and_changes_nothing(ikb, name, args):
    before = sorted(p.name for p in ikb.root.rglob("*") if p.is_file() and ".git" not in p.parts and "index" not in p.name)
    msg = refused(build_server(ikb, read_only=True), name, args)
    assert name in msg or "nknown" in msg
    after = sorted(p.name for p in ikb.root.rglob("*") if p.is_file() and ".git" not in p.parts and "index" not in p.name)
    assert before == after


def test_a_read_tool_still_answers_in_read_only_mode(ikb):
    result = asyncio.run(build_server(ikb, read_only=True).call_tool("search", {"query": "triage"}))
    assert not result.is_error


def test_read_only_does_not_widen_a_role(golden_kb):
    assert set(listed(build_server(golden_kb, role="reader", read_only=True))) == CORE_READ


def test_the_command_flag_reaches_the_server(golden_kb, monkeypatch):
    from acadus_kb import cli, mcp_server
    seen = {}
    monkeypatch.setattr(mcp_server, "serve", lambda kb, **kw: seen.update(kw))
    assert cli.main(["-q", "serve", "mcp", "--read-only"]) == 0
    assert seen["read_only"] is True
    assert cli.main(["-q", "serve", "mcp"]) == 0
    assert seen["read_only"] is False


def test_agent_install_passes_the_flag_into_the_registered_command(golden_kb):
    assert server_command(golden_kb)[-2:] == ["serve", "mcp"]
    assert server_command(golden_kb, read_only=True)[-3:] == ["serve", "mcp", "--read-only"]
    assert server_command(None, docker="c", read_only=True)[-1] == "--read-only"
    res = install("codex", kb=golden_kb, dry_run=True, read_only=True)
    assert res["command"][-1] == "--read-only"
    assert any("--read-only" in step for step in res["steps"])
