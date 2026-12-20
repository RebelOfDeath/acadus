"""The extension mechanism (acadus_kb.extensions): discovery, enabling, and every seam an extension plugs
into, proved with the small extension in tests/extfixture. The last tests show that a KB which does not
enable an extension is byte for byte what it is without one installed."""
import asyncio
import json
import re
import shutil
import sqlite3
import sys
from dataclasses import replace
from pathlib import Path

import pytest
from test_challenges import SPECS, paper

FIXTURE_DIR = Path(__file__).parent / "extfixture"
sys.path.insert(0, str(FIXTURE_DIR))

import acadus_kb_testext as testext  # noqa: E402

from acadus_kb import __version__, extensions, index, team, tools  # noqa: E402
from acadus_kb.doctor import check  # noqa: E402
from acadus_kb.init import init  # noqa: E402
from acadus_kb.kb import KB, KBError, Store  # noqa: E402
from acadus_kb.markdown import join_doc, split_doc  # noqa: E402
from acadus_kb.mcp_server import build_server  # noqa: E402
from acadus_kb.pipeline import sync  # noqa: E402
from acadus_kb.providers.scripted import ScriptedProvider  # noqa: E402
from acadus_kb.tools import Ctx, ToolError  # noqa: E402
from acadus_kb.validate import Validator  # noqa: E402

EXT = testext.EXTENSION
CONCEPT = "pull-request-triage"          # a concept of tests/golden/kb
PAPER = "lovelace2025targetreview-c5skct"


@pytest.fixture(autouse=True)
def fresh_extensions():
    extensions._reset_for_tests()
    testext.INDEXED.clear()
    testext.UPDATES.clear()
    yield
    extensions._reset_for_tests()


@pytest.fixture
def installed():
    with extensions.registered(EXT):
        yield EXT


@pytest.fixture
def ekb(golden_kb, installed, run):
    """The golden KB with the test extension installed and enabled."""
    assert run("extensions", "enable", "testext")["status"] == "success"
    return KB(golden_kb.root)


def memo(kb, mid="memo-a", concept=CONCEPT, title="Triage by risk", text="Reviewers should triage pull requests by risk.",
         reindex=True):
    res = tools.call(kb, Ctx(role="contributor"), "memo_add", {"id": mid, "label": title, "concept": concept, "text": text})
    assert res["status"] == "success", res
    if reindex:
        index.update(kb)
    return mid


def rows(kb, sql, *params):
    con = sqlite3.connect(kb.index_path)
    try:
        return con.execute(sql, params).fetchall()
    finally:
        con.close()


def mcp(kb, **kw):
    return build_server(kb, **kw)


def tool_names(server):
    return [t.name for t in asyncio.run(server.list_tools())]


# Versions and discovery -------------------------------------------------------------------

def test_version_ranges():
    sat = extensions.satisfies
    assert sat("2.1.0", ">=2.1,<3") and sat("2.0.0", ">=2,<3") and not sat("3.0.0", ">=2.1,<3")
    assert sat("2.0.0", "==2.0") and sat("2.0.1", "!=2.0.0") and not sat("2.0.0", ">2.0")
    assert sat("2.1.0rc1", ">=2.1") and sat("2.0", "<=2.0.0")
    for bad in ("", "2.1", ">=", ">=x", "~=2.1"):
        with pytest.raises(ValueError):
            sat("2.0.0", bad)


def write_dist(site: Path, dist: str, entries: dict[str, str]):
    d = site / f"{dist}-0.1.dist-info"
    d.mkdir(parents=True)
    (d / "METADATA").write_text(f"Metadata-Version: 2.1\nName: {dist}\nVersion: 0.1\n")
    (d / "entry_points.txt").write_text("[acadus_kb.extensions]\n" + "".join(f"{k} = {v}\n" for k, v in entries.items()))


def test_discovery_through_a_real_entry_point(tmp_path, monkeypatch):
    site = tmp_path / "site"
    write_dist(site, "acadus_kb_testext", {"testext": "acadus_kb_testext:EXTENSION"})
    monkeypatch.syspath_prepend(str(site))
    monkeypatch.syspath_prepend(str(FIXTURE_DIR))
    extensions._reset_for_tests()
    assert extensions.installed()["testext"] is EXT and extensions.problems() == []


def test_a_broken_entry_point_is_reported_and_skipped(tmp_path, monkeypatch):
    site = tmp_path / "site"
    write_dist(site, "acadus_kb_good", {"testext": "acadus_kb_testext:EXTENSION"})
    write_dist(site, "acadus_kb_broken", {"gone": "no_such_module_anywhere:EXTENSION"})
    write_dist(site, "acadus_kb_wrong", {"wrong": "acadus_kb_testext:INDEXED"})
    monkeypatch.syspath_prepend(str(site))
    monkeypatch.syspath_prepend(str(FIXTURE_DIR))
    extensions._reset_for_tests()
    # `ideation` is installed for real in the test environment (its entry point); it is not what this test is about.
    assert [n for n in extensions.installed() if n != "ideation"] == ["testext"]
    by_name = {p["name"]: p["reason"] for p in extensions.problems()}
    assert "could not load" in by_name["gone"] and "no_such_module_anywhere" in by_name["gone"]
    assert "expected" in by_name["wrong"]


def test_an_entry_point_may_be_a_function_returning_the_extension(tmp_path, monkeypatch):
    site = tmp_path / "site"
    write_dist(site, "acadus_kb_factory", {"testext": "acadus_kb_testext:make"})
    monkeypatch.syspath_prepend(str(site))
    monkeypatch.syspath_prepend(str(FIXTURE_DIR))
    monkeypatch.setattr(testext, "make", lambda: EXT, raising=False)
    extensions._reset_for_tests()
    assert extensions.installed()["testext"] is EXT


@pytest.mark.parametrize("name", ["Bad", "1st", "has_underscore", "a" * 41, "", "init", "sync", "extensions", "all", "local", "x", "api",
                                  "nodes", "paper"])
def test_a_bad_name_is_a_problem_and_is_not_installed(name):
    with extensions.registered(replace(EXT, name=name)):
        assert name not in extensions.installed()
        assert [p for p in extensions.problems() if p["name"] == name]


def test_a_proposal_kind_must_carry_the_extension_name_and_not_be_a_core_kind():
    for kind in ("retire", "merge-concepts", "other-retire"):
        with extensions.registered(replace(EXT, proposal_kinds={kind: EXT.proposal_kinds["testext-retire"]})):
            assert "testext" not in extensions.installed()
            assert "proposal kind" in extensions.problems()[-1]["reason"]


def test_index_sql_may_only_create_the_extensions_own_tables():
    from acadus_kb.extensions import IndexHook
    ok = EXT.index
    for sql in ("CREATE TABLE IF NOT EXISTS nodes_extra(x)", "DROP TABLE nodes", "CREATE TABLE testext_x(a)",
                "CREATE INDEX IF NOT EXISTS testext_i ON nodes(id)"):
        with extensions.registered(replace(EXT, index=IndexHook(ok.version, sql, ok.update))):
            assert "testext" not in extensions.installed(), sql


def test_an_incompatible_extension_is_installed_but_not_enabled(golden_kb):
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["testext"]\n')
    kb = KB(golden_kb.root)
    with extensions.registered(replace(EXT, requires=">=9")):
        assert extensions.enabled(kb) == []
        assert extensions.missing(kb) == [{"name": "testext", "reason": f"needs acadus-kb >=9; this is {__version__}"}]
    assert extensions.missing(kb) == [{"name": "testext", "reason": "not installed"}]
    with extensions.registered(EXT):
        assert extensions.enabled(kb) == [EXT] and extensions.missing(kb) == []


def test_a_tool_that_clashes_with_a_core_tool_or_an_earlier_extension_is_dropped(golden_kb):
    @tools.ext_tool("a clashing tool")
    def search(kb, ctx, query: str) -> dict:
        return {}

    @tools.ext_tool("a tool of the second extension")
    def memo_list(kb, ctx) -> dict:
        return {}

    @tools.ext_tool("the second extension's own tool")
    def other(kb, ctx) -> dict:
        return {"other": True}

    second = replace(EXT, name="second", record_dirs=(), schemas=(), index=None, proposal_kinds={}, hooks={}, stages={}, cli=None,
                     node_kinds={}, node_kind_of=None, validators=(), tools=(memo_list, other), ask_tools=())
    clashing = replace(EXT, name="clash", record_dirs=(), schemas=(), index=None, proposal_kinds={}, hooks={}, stages={}, cli=None,
                       node_kinds={}, node_kind_of=None, validators=(), tools=(search,), ask_tools=())
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["testext", "second", "clash"]\n')
    kb = KB(golden_kb.root)
    with extensions.registered(EXT), extensions.registered(second), extensions.registered(clashing):
        offered = tools.for_kb(kb)
        assert offered["search"] is tools.REGISTRY["search"]
        assert offered["memo_list"] is testext.memo_list and "other" in offered
        reasons = [p["reason"] for p in extensions.problems(kb) if p["kind"] == "tool"]
        assert any("'search'" in r for r in reasons) and any("'memo_list'" in r for r in reasons)
        assert list(offered)[:len(tools.REGISTRY)] == list(tools.REGISTRY)


# Enabling and disabling ---------------------------------------------------------------------

def test_enable_and_disable_edit_only_the_extensions_line(golden_kb, installed, run):
    cfg = golden_kb.root / "acadus-kb.toml"
    before = cfg.read_text()
    res = run("extensions", "enable", "testext")
    assert res["status"] == "success" and res["enabled"] == ["testext"]
    after = cfg.read_text()
    assert after.startswith(before) and after[len(before):].strip() == '[extensions]\nenabled = ["testext"]'
    assert (golden_kb.root / "schema/testext/memo.schema.json").exists()
    assert (golden_kb.root / "prompts/testext/reply.md").exists()
    assert run("extensions", "enable", "testext")["status"] == "no-op"
    res = run("extensions", "disable", "testext")
    assert res["status"] == "success" and res["enabled"] == []
    assert cfg.read_text() == before + after[len(before):].replace('["testext"]', "[]")
    assert (golden_kb.root / "schema/testext/memo.schema.json").exists()      # disabling deletes nothing
    assert run("extensions", "disable", "testext")["status"] == "no-op"


def test_enable_keeps_comments_and_neighbouring_tables(golden_kb, installed, run):
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n# my notes\n[extensions]\n# keep this comment\nenabled = [\n  "other",   # an old one\n]\nextra = 1\n\n[tail]\nk = 1\n')
    before = cfg.read_text().split("\n")
    assert run("extensions", "enable", "testext")["status"] == "success"
    after = cfg.read_text().split("\n")
    removed = [l for l in before if l not in after]
    added = [l for l in after if l not in before]
    assert added == ['enabled = ["other", "testext"]']
    assert removed == ['enabled = [', '  "other",   # an old one', ']']
    assert "# keep this comment" in after and "extra = 1" in after and "[tail]" in after


def test_enable_refuses_what_is_not_installed_or_not_compatible(golden_kb, run):
    res = run("extensions", "enable", "testext")
    assert res["status"] == "failure" and "no extension named 'testext'" in res["reason"]
    with extensions.registered(replace(EXT, requires=">=9")):
        res = run("extensions", "enable", "testext")
        assert res["status"] == "failure" and "needs acadus-kb >=9" in res["reason"]
    assert "[extensions]" not in (golden_kb.root / "acadus-kb.toml").read_text()


def test_list_shows_installed_missing_and_problems(golden_kb, installed, run):
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["ghost"]\n')
    res = run("extensions")
    (row,) = [r for r in res["extensions"] if r["name"] != "ideation"]       # `ideation` is installed for real
    assert row == {"name": "testext", "version": "0.1.0", "requires": ">=2.0,<3", "compatible": True, "enabled": False,
                   "description": "Memos for the tests"}
    assert res["missing"] == [{"name": "ghost", "reason": "not installed"}] and res["problems"] == []
    assert run("extensions", "list")["extensions"] == res["extensions"]
    assert {r["name"]: r["enabled"] for r in res["extensions"]} == {"testext": False, "ideation": False}


def test_disable_warns_about_open_proposals_of_the_extension(ekb, run):
    mid = memo(ekb)
    tools.call(ekb, Ctx(role="contributor"), "propose", {"kind": "testext-retire", "patch": {"memo": mid}, "rationale": "old"})
    res = run("extensions", "disable", "testext")
    assert res["status"] == "success" and len(res["open_proposals"]) == 1 and "warning" in res


def test_config_defaults_merge_with_the_kbs_own_table(ekb):
    assert extensions.ext_config(ekb, EXT) == {"greeting": "hello", "model": ""}
    cfg = ekb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[testext]\ngreeting = "hi"\nmore = 2\n')
    assert extensions.ext_config(KB(ekb.root), EXT) == {"greeting": "hi", "model": "", "more": 2}
    assert EXT.defaults == {"greeting": "hello", "model": ""}


# Tools, MCP, Ask --------------------------------------------------------------------------

def test_an_enabled_extensions_tools_reach_mcp_ask_and_call(ekb):
    names = tool_names(mcp(ekb))
    assert names == list(tools.REGISTRY) + ["memo_list", "memo_add"]
    assert tool_names(mcp(ekb, role="reader")) == [n for n in tools.REGISTRY if n != "propose"] + ["memo_list"]
    assert tool_names(mcp(ekb, role="contributor", tools=["memo_add", "search"])) == ["search", "memo_add"]
    assert tools.ask_tools_for(ekb) == tools.ASK_TOOLS + ("memo_list",)
    from acadus_kb.agent import tool_specs
    assert [s["name"] for s in tool_specs(tools.ask_tools_for(ekb), None, ekb)] == list(tools.ASK_TOOLS) + ["memo_list"]
    assert tools.call(ekb, Ctx(), "memo_list", {}) == {"memos": []}
    with pytest.raises(ToolError, match="needs the contributor role"):
        tools.call(ekb, Ctx(role="reader"), "memo_add", {"id": "memo-z", "label": "t", "concept": CONCEPT})
    with pytest.raises(ToolError, match="bad arguments"):
        tools.call(ekb, Ctx(), "memo_list", {"nope": 1})


def test_an_mcp_client_can_call_an_extension_tool(ekb):
    server = mcp(ekb, role="contributor")
    memo(ekb)
    result = asyncio.run(server.call_tool("memo_list", {}))
    assert not result.is_error
    data = result.structured_content or json.loads(result.content[0].text)
    assert data.get("result", data)["memos"][0]["id"] == "memo-a"


def test_the_extension_is_absent_where_it_is_not_enabled(golden_kb, installed):
    assert tool_names(mcp(golden_kb)) == list(tools.REGISTRY)
    assert tools.ask_tools_for(golden_kb) == tools.ASK_TOOLS
    with pytest.raises(ToolError, match="no tool named 'memo_list'"):
        tools.call(golden_kb, Ctx(), "memo_list", {})
    assert "testext" not in mcp(golden_kb).instructions


def test_mcp_instructions_follow_the_core_and_layer_text(ekb):
    from acadus_kb.mcp_server import INSTRUCTIONS
    text = mcp(ekb).instructions
    assert text == INSTRUCTIONS + "\n\n" + EXT.mcp_instructions
    cfg = ekb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[[upstreams]]\nname = "u"\npath = "."\n')
    from acadus_kb.mcp_server import LAYER_INSTRUCTIONS
    assert mcp(KB(ekb.root)).instructions == INSTRUCTIONS + LAYER_INSTRUCTIONS + "\n\n" + EXT.mcp_instructions


def test_record_folders_are_resources_only_when_enabled(ekb, golden_kb):
    from acadus_kb.mcp_server import _read_rel
    memo(ekb)
    uris = {str(r.uri) for r in asyncio.run(mcp(ekb).list_resources())}
    assert "kb://memos/memo-a.md" in uris
    assert "Reviewers should triage" in _read_rel(ekb, "memos/memo-a.md")
    # The same files in a KB that does not enable the extension are not readable.
    cfg = ekb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('enabled = ["testext"]', "enabled = []"))
    plain = KB(ekb.root)
    assert "kb://memos/memo-a.md" not in {str(r.uri) for r in asyncio.run(mcp(plain).list_resources())}
    with pytest.raises(KBError, match="no knowledge base file"):
        _read_rel(plain, "memos/memo-a.md")
    with pytest.raises(KBError):
        _read_rel(ekb, "memos/../overlay/x")


def test_propose_accepts_an_extension_kind_an_agent_may_file(ekb):
    ctx = Ctx(role="contributor", source="agent@example.org")
    desc = tools.for_kb(ekb)["propose"].description
    assert desc.startswith(tools.REGISTRY["propose"].description) and "testext-retire" in desc and "testext-purge" not in desc
    res = tools.call(ekb, ctx, "propose", {"kind": "testext-retire", "patch": {"memo": "memo-a"}, "rationale": "stale"})
    assert res["status"] == "success"
    (p,) = [p for p in Store(ekb).list("proposals/open", ".json")]
    assert json.loads(Store(ekb).read(p))["kind"] == "testext-retire"
    with pytest.raises(KBError, match="not filed through propose"):
        tools.call(ekb, ctx, "propose", {"kind": "testext-purge", "patch": {"memo": "memo-a"}, "rationale": "x"})
    with pytest.raises(KBError, match="a testext-retire patch needs memo"):
        tools.call(ekb, ctx, "propose", {"kind": "testext-retire", "patch": {}, "rationale": "x"})
    with pytest.raises(KBError, match="kind must be one of .*testext-retire"):
        tools.call(ekb, ctx, "propose", {"kind": "nonsense", "patch": {}, "rationale": "x"})


def test_propose_refuses_an_extension_kind_where_it_is_not_enabled(golden_kb, installed):
    with pytest.raises(KBError, match="kind must be one of") as e:
        tools.call(golden_kb, Ctx(role="contributor"), "propose",
                   {"kind": "testext-retire", "patch": {"memo": "m"}, "rationale": "x"})
    assert "testext" not in str(e.value)
    assert tools.for_kb(golden_kb)["propose"] is tools.REGISTRY["propose"]


def test_approving_an_extension_proposal_runs_its_applier(ekb, run):
    mid = memo(ekb)
    pid = tools.call(ekb, Ctx(role="contributor"), "propose",
                     {"kind": "testext-retire", "patch": {"memo": mid}, "rationale": "stale"})["proposal"]
    assert run("proposals")["proposals"][0]["kind"] == "testext-retire"
    res = run("proposals", "approve", pid)
    assert res["status"] == "success" and res["applied"] == {"retired": mid}
    fm, _ = split_doc((ekb.root / f"memos/{mid}.md").read_text())
    assert fm["status"] == "retired"
    assert (ekb.root / f"proposals/resolved/{pid}.json").exists()
    assert rows(ekb, "SELECT status FROM testext_memos") == [("retired",)]
    # An applier may call a proposal obsolete.
    (ekb.root / f"memos/{mid}.md").unlink()
    pid2 = tools.call(ekb, Ctx(role="contributor"), "propose",
                      {"kind": "testext-retire", "patch": {"memo": "memo-gone"}, "rationale": "x"})["proposal"]
    assert run("proposals", "approve", pid2)["outcome"] == "obsolete"


def test_an_extension_proposal_cannot_be_approved_after_the_extension_is_disabled(ekb, run):
    mid = memo(ekb)
    pid = tools.call(ekb, Ctx(role="contributor"), "propose",
                     {"kind": "testext-retire", "patch": {"memo": mid}, "rationale": "x"})["proposal"]
    run("extensions", "disable", "testext")
    res = run("proposals", "approve", pid)
    assert res["status"] == "failure" and "no applier" in res["reason"]


# Records, validation, index ---------------------------------------------------------------

def test_the_validator_checks_memos_of_an_enabled_extension(ekb):
    res = tools.call(ekb, Ctx(role="contributor"), "memo_add", {"id": "memo-x", "label": "t", "concept": "no-such-concept"})
    assert res["status"] == "failure" and "concept 'no-such-concept' is not in the registry" in res["errors"][0]
    assert not (ekb.root / "memos/memo-x.md").exists()
    res = tools.call(ekb, Ctx(role="contributor"), "memo_add", {"id": "bad id", "label": "t", "concept": CONCEPT})
    assert res["status"] == "failure" and "does not match" in res["errors"][0]
    memo(ekb)
    assert Validator(ekb).run(Store(ekb)) == []
    (ekb.root / "memos/memo-b.md").write_text(join_doc({"memo_id": "memo-c", "title": "t", "status": "weird", "concept": CONCEPT}, "x"))
    errors = Validator(ekb).run(Store(ekb))
    assert errors == ["memos/memo-b.md: 'weird' is not one of ['open', 'retired']"]


def test_the_validator_ignores_memos_when_the_extension_is_disabled(golden_kb, installed):
    (golden_kb.root / "memos").mkdir()
    (golden_kb.root / "memos/memo-b.md").write_text("not even frontmatter")
    assert Validator(golden_kb).run(Store(golden_kb)) == []


def test_the_proposal_schema_gains_the_kinds_for_this_kb_only(ekb, golden_kb):
    enum = Validator(ekb).schemas["proposal"]["properties"]["kind"]["enum"]
    assert "testext-retire" in enum and "testext-purge" in enum
    cfg = ekb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('enabled = ["testext"]', "enabled = []"))
    assert "testext-retire" not in Validator(KB(ekb.root)).schemas["proposal"]["properties"]["kind"]["enum"]


def test_a_schema_copy_in_the_kb_gets_packaged_additions_merged_in(ekb):
    p = ekb.root / "schema/testext/memo.schema.json"
    old = json.loads(p.read_text())
    del old["properties"]["concept"]
    old["properties"]["status"] = {"enum": ["open"]}
    p.write_text(json.dumps(old))
    schemas = Validator(KB(ekb.root)).ext_schemas["testext"]
    assert "concept" in schemas["memo"]["properties"] and schemas["memo"]["properties"]["status"]["enum"] == ["open", "retired"]
    assert json.loads(p.read_text()) == old       # the KB's copy on disk is untouched


def test_memos_enter_the_index_and_the_shared_graph(ekb):
    mid = memo(ekb)
    assert rows(ekb, "SELECT id, title, status, concept FROM testext_memos") == [(mid, "Triage by risk", "open", CONCEPT)]
    assert rows(ekb, "SELECT kind, label, status FROM nodes WHERE id = ?", mid) == [("memo", "Triage by risk", "open")]
    assert rows(ekb, "SELECT src, dst, relation, source_paper FROM edges WHERE src = ?", mid) == [
        (mid, CONCEPT, "discusses", f"testext:{mid}")]
    from acadus_kb import graph, query, search
    hit = search.search(ekb, "triage pull requests by risk")["results"][0]
    assert (hit["id"], hit["kind"]) == (mid, "memo")
    assert search.search(ekb, "triage", kind="memo")["results"][0]["id"] == mid
    hood = graph.neighbors(ekb, mid)
    assert {n["id"] for n in hood["nodes"]} == {mid, CONCEPT} and hood["edges"][0]["relation"] == "discusses"
    back = graph.neighbors(ekb, CONCEPT, relation="discusses", direction="in")
    assert [e["src"] for e in back["edges"]] == [mid]
    found = graph.path(ekb, mid, PAPER)
    assert found["found"] and found["hops"][0]["to"] == CONCEPT and found["nodes"][0]["kind"] == "memo"
    got = query.get(ekb, mid)
    assert got["kind"] == "memo" and got["frontmatter"]["title"] == "Triage by risk"
    via_tool = tools.call(ekb, Ctx(), "get", {"id": mid})
    assert via_tool["kind"] == "memo" and "markdown" not in via_tool
    with pytest.raises(KBError, match="no paper, concept, challenge, or claim with id 'memo-nope'|no memo"):
        query.get(ekb, "memo-nope")
    with pytest.raises(KBError, match="no paper, concept, challenge, or claim with id 'zzz'"):
        query.get(ekb, "zzz")


def test_get_does_not_know_memos_where_the_extension_is_not_enabled(golden_kb, installed):
    from acadus_kb import query
    (golden_kb.root / "memos").mkdir()
    (golden_kb.root / "memos/memo-a.md").write_text(join_doc({"memo_id": "memo-a"}, "x"))
    with pytest.raises(KBError, match="no paper, concept, challenge, or claim with id 'memo-a'"):
        query.get(golden_kb, "memo-a")


def test_an_edited_and_a_deleted_memo_update_the_index_incrementally(ekb):
    mid = memo(ekb)
    testext.UPDATES.clear()
    p = ekb.root / f"memos/{mid}.md"
    fm, body = split_doc(p.read_text())
    p.write_text(join_doc({**fm, "title": "Renamed"}, body))
    index.update(ekb)
    assert rows(ekb, "SELECT title FROM testext_memos") == [("Renamed",)] and testext.UPDATES == [False]
    p.unlink()
    index.update(ekb)
    assert rows(ekb, "SELECT * FROM testext_memos") == [] and rows(ekb, "SELECT id FROM nodes WHERE kind = 'memo'") == []
    assert rows(ekb, "SELECT * FROM edges WHERE source_paper LIKE 'testext:%'") == []


def test_a_new_hook_version_rebuilds_only_the_extensions_rows(ekb):
    mid = memo(ekb)
    con = sqlite3.connect(ekb.index_path)
    con.execute("INSERT INTO nodes VALUES ('other-1', 'other', 'Other', NULL, NULL, '{}')")
    con.execute("INSERT INTO edges VALUES ('other-1', ?, 'rel', 'other:1', NULL, NULL)", (CONCEPT,))
    con.execute("INSERT INTO testext_memos VALUES ('stale', 't', 'open', 'c')")
    con.commit()
    papers_before = con.execute("SELECT * FROM nodes WHERE kind = 'paper' ORDER BY id").fetchall()
    con.close()
    testext.UPDATES.clear()
    index.update(ekb)
    assert testext.UPDATES == [False]                 # an incremental call, not a rebuild
    testext.UPDATES.clear()
    bumped = replace(EXT, index=replace(EXT.index, version="2"))
    with extensions.registered(bumped):
        res = index.update(ekb)
    assert res["updated_papers"] == 0
    assert testext.UPDATES == [True]
    assert rows(ekb, "SELECT id FROM testext_memos") == [(mid,)]                 # the stale row went with the rebuild
    assert rows(ekb, "SELECT value FROM meta WHERE key = 'ext:testext:schema_version'") == [("2",)]
    assert rows(ekb, "SELECT id FROM nodes WHERE kind = 'other'") == [("other-1",)]
    assert rows(ekb, "SELECT src FROM edges WHERE source_paper = 'other:1'") == [("other-1",)]
    con = sqlite3.connect(ekb.index_path)
    assert con.execute("SELECT * FROM nodes WHERE kind = 'paper' ORDER BY id").fetchall() == papers_before
    con.close()


def test_a_core_rebuild_rebuilds_the_extension_too(ekb):
    mid = memo(ekb)
    testext.UPDATES.clear()
    index.update(ekb, full=True)
    assert testext.UPDATES == [True]
    assert rows(ekb, "SELECT id FROM nodes WHERE kind = 'memo'") == [(mid,)]


def logical_dump(kb) -> dict:
    """Every table of the index except FTS5's internal shadow tables, whose bytes depend on history."""
    return {k: v for k, v in index_dump(kb).items() if not re.search(r"_fts_(data|idx|content|docsize|config)$", k)}


def test_disabling_removes_every_row_the_extension_owned(golden_kb, installed, run):
    index.update(golden_kb, full=True)
    pristine = logical_dump(golden_kb)
    run("extensions", "enable", "testext")
    kb = KB(golden_kb.root)
    memo(kb)
    assert rows(kb, "SELECT value FROM meta WHERE key = 'extensions'") == [("testext",)]
    # Disabled by editing the file, then an ordinary incremental update (no rebuild).
    from acadus_kb import tomledit
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(tomledit.set_value(cfg.read_text(), "extensions", "enabled", []))
    index.update(KB(kb.root))
    assert logical_dump(kb) == pristine
    assert rows(kb, "SELECT * FROM nodes_fts WHERE kind = 'memo'") == []
    assert rows(kb, "SELECT * FROM files WHERE path LIKE 'memos/%'") == []


def test_an_extension_that_is_no_longer_installed_is_dropped_from_the_index(ekb):
    memo(ekb)
    extensions._extra.clear()                          # as if the package were uninstalled
    index.update(ekb)
    assert rows(ekb, "SELECT * FROM nodes WHERE kind = 'memo'") == []
    assert rows(ekb, "SELECT name FROM sqlite_master WHERE name = 'testext_memos'") == []


def test_after_index_runs_when_the_index_changed_and_not_otherwise(ekb):
    testext.INDEXED.clear()
    index.update(ekb)
    assert testext.INDEXED == []
    memo(ekb, reindex=False)
    index.update(ekb)
    assert len(testext.INDEXED) == 1 and {"nodes", "edges", "updated_papers"} <= set(testext.INDEXED[0])
    index.update(ekb)
    assert len(testext.INDEXED) == 1


# CLI and sync -----------------------------------------------------------------------------

def test_the_extensions_command_works_only_where_it_is_enabled(golden_kb, installed, run):
    res = run("testext", "list")
    assert res["status"] == "failure"
    assert res["reason"] == ("the testext extension is not enabled in this knowledge base; "
                             "run `acadus-kb extensions enable testext`")
    run("extensions", "enable", "testext")
    memo(KB(golden_kb.root))
    res = run("testext", "list")
    assert res["status"] == "success" and [m["id"] for m in res["memos"]] == ["memo-a"]


def test_an_extension_without_cli_adds_no_command(golden_kb):
    from acadus_kb.cli import build_parser
    with extensions.registered(replace(EXT, cli=None)):
        assert "testext" not in build_parser()._subparsers._group_actions[0].choices
    with extensions.registered(EXT):
        assert "testext" in build_parser()._subparsers._group_actions[0].choices
    assert "testext" not in build_parser()._subparsers._group_actions[0].choices


def test_sync_reports_each_enabled_extension_under_extensions(ekb):
    memo(ekb)
    res = sync(ekb, offline=True, provider=ScriptedProvider(lambda *a: {}))
    assert res["status"] == "success" and res["extensions"] == {"testext": {"memos": 1}}


def test_sync_has_no_extensions_key_when_nothing_is_enabled(golden_kb, installed):
    res = sync(golden_kb, offline=True, provider=ScriptedProvider(lambda *a: {}))
    assert "extensions" not in res


def test_a_hook_that_raises_does_not_break_the_sync(ekb):
    def boom(kb, summary, log):
        raise RuntimeError("nope")
    with extensions.registered(replace(EXT, hooks={"after_sync": boom})):
        res = sync(ekb, offline=True, provider=ScriptedProvider(lambda *a: {}))
    assert res["status"] == "success" and res["extensions"]["testext"]["status"] == "failure"
    assert any(p["kind"] == "hook" for p in extensions.problems(ekb))


def test_record_folders_are_owned_paths_only_when_enabled(ekb, golden_kb):
    assert team.owned_paths(ekb) == team.OWNED + ["memos", "overlay"]
    cfg = ekb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('enabled = ["testext"]', "enabled = []"))
    assert team.owned_paths(KB(ekb.root)) == team.OWNED + ["overlay"]


def test_update_assets_copies_the_schemas_of_enabled_extensions(ekb, run):
    shutil.rmtree(ekb.root / "schema/testext")
    shutil.rmtree(ekb.root / "prompts/testext")
    res = run("update-assets")
    assert "schema/testext/memo.schema.json" in res["written"] and "prompts/testext/reply.md" in res["written"]


# Stages -----------------------------------------------------------------------------------

def test_an_extension_stage_resolves_its_model_effort_and_version(ekb):
    from acadus_kb import llm
    from acadus_kb.llm import Runner
    cfg = ekb.root / "acadus-kb.toml"
    provider = ScriptedProvider(lambda *a: {"text": "ok"})
    out = Runner(ekb, provider, None).call("testext.reply", "hello", "anchor", "label")
    assert out == {"text": "ok"}
    assert llm.stage_model(ekb, "testext.reply") == (ekb.config.get("provider.model_synth"), llm.stage_effort(ekb, "effort_synth"))
    assert (provider.calls[0]["model"], provider.calls[0]["effort"]) == llm.stage_model(ekb, "testext.reply")
    v1 = llm.stage_version(ekb, "testext.reply")
    assert v1.startswith("testext.reply-") and llm.version_is_current(ekb, "testext.reply", {"version": v1})
    cfg.write_text(cfg.read_text() + '\n[testext]\nmodel = "own-model"\neffort = "max"\n')
    assert llm.stage_model(KB(ekb.root), "testext.reply") == ("own-model", "max")
    assert llm.stage_version(KB(ekb.root), "testext.reply") == v1               # a model change does not stale it
    bumped = replace(EXT, stages={"reply": replace(EXT.stages["reply"], code_version="8")})
    with extensions.registered(bumped):
        assert llm.stage_version(ekb, "testext.reply") != v1
    assert llm.code_version("card") == llm.CODE_VERSIONS["card"]
    assert llm.stage_model(ekb, "card") == (ekb.config.get("provider.model_card"), llm.stage_effort(ekb, "effort_card"))


# Doctor -----------------------------------------------------------------------------------

def checks(kb):
    return {c["check"]: c for c in check(kb)["checks"]}


def test_doctor_reports_a_listed_extension_that_is_missing(golden_kb):
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["testext"]\n')
    c = checks(KB(golden_kb.root))["extension: testext"]
    assert not c["ok"] and c["level"] == "error" and "not installed" in c["detail"]
    assert check(KB(golden_kb.root))["status"] == "failure"


def test_doctor_reports_version_and_schema_copies(ekb):
    c = checks(ekb)
    assert c["extension: testext"]["ok"] and c["extension: testext version"]["ok"] and c["extension: testext schemas"]["ok"]
    shutil.rmtree(ekb.root / "schema/testext")
    assert not checks(ekb)["extension: testext schemas"]["ok"]
    with extensions.registered(replace(EXT, requires=">=9")):
        # registered over the installed one replaces it for the block
        c = checks(ekb)["extension: testext version"]
        assert not c["ok"] and c["level"] == "error" and ">=9" in c["detail"]


def test_doctor_turns_discovery_problems_into_warnings(golden_kb):
    with extensions.registered(replace(EXT, name="Bad Name")):
        c = checks(golden_kb)["extension problem: Bad Name"]
    assert not c["ok"] and c["level"] == "warning"


# A KB that enables nothing is what it is without any extension ---------------------------------

@pytest.fixture(scope="module")
def synced_template(tmp_path_factory):
    root = tmp_path_factory.mktemp("synced") / "kb"
    init(root, name="Proof KB")
    cfg = root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('claude_bin = "claude"', 'claude_bin = "/nonexistent/claude"'))
    kb = KB(root)
    paper(kb, "r1", "Raiser One Study", "Ada Lovelace", "Future work should examine requirements engineering with assistants in real teams.")
    paper(kb, "r2", "Raiser Two Study", "Grace Hopper", "Testing and deployment remain unexamined by the studies we reviewed so far.")
    paper(kb, "ad", "Addresser Study", "Barbara Liskov", "We evaluate assistance during testing with forty professional testers in two companies.")
    from helpers import FakeModel
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS)))
    assert res["status"] == "success", res
    return root


def build_copy(template: Path, dest: Path) -> KB:
    shutil.copytree(template, dest)
    return KB(dest)


def index_dump(kb) -> dict:
    con = sqlite3.connect(kb.index_path)
    try:
        out = {}
        for (name,) in con.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").fetchall():
            cols = [c[1] for c in con.execute(f'PRAGMA table_info("{name}")') if c[1] not in ("mtime_ns",)]
            out[name] = con.execute(f'SELECT {", ".join(chr(34) + c + chr(34) for c in cols)} FROM "{name}" ORDER BY {", ".join(str(i + 1) for i in range(len(cols)))}').fetchall()
        # `vocab_fp` hashes file mtimes, which differ between two copies of the same tree.
        out["meta"] = [r for r in out["meta"] if r[0] != "vocab_fp"]
        out["schema"] = con.execute("SELECT type, name, sql FROM sqlite_master ORDER BY name").fetchall()
        return out
    finally:
        con.close()


@pytest.fixture
def frozen_now(monkeypatch):
    """`util.now_utc` returns one instant everywhere (see helpers.freeze_today), so two arms write the same bytes."""
    import pkgutil
    import acadus_kb
    from acadus_kb import util
    from helpers import freeze_today
    freeze_today(monkeypatch, "2026-10-19")           # imports every submodule first
    real = util.now_utc
    for name, mod in list(sys.modules.items()):
        if name.startswith("acadus_kb") and mod is not None:
            for attr, value in list(vars(mod).items()):
                if value is real:
                    monkeypatch.setattr(mod, attr, lambda: "2026-10-19T00:00:00Z")
    del pkgutil, acadus_kb


@pytest.fixture
def late_pdf(tmp_path):
    """One generated paper that every arm of a comparison syncs (a PDF carries its creation time)."""
    from helpers import LOREM, make_pdf
    path = tmp_path / "late.pdf"
    make_pdf(path, "Late Raiser Study", ["Alan Turing"], {
        "Abstract": "Late Raiser Study. " + LOREM,
        "1 Introduction": "Trust calibration describes how well reliance on an assistant matches its reliability. " + LOREM,
        "5 Discussion": "Deployment support is still an open problem for assistants everywhere. " + LOREM})
    return path


def observe(kb, late_pdf) -> dict:
    """Everything a KB shows to a client, as plain data."""
    server = build_server(kb)
    out = {"instructions": server.instructions}
    out["tools"] = [{"name": t.name, "description": t.description, "input": t.input_schema,
                     "output": getattr(t, "output_schema", None)} for t in asyncio.run(server.list_tools())]
    out["resources"] = sorted(str(r.uri) for r in asyncio.run(server.list_resources()))
    ids = [r["id"] for r in tools.call(kb, Ctx(), "search", {"query": "trust"})["results"]][:3]
    paper_id = next(r["id"] for r in tools.call(kb, Ctx(), "search", {"query": "trust", "kind": "paper"})["results"])
    reads = [("search", {"query": "trust calibration"}), ("search", {"query": "testing", "kind": "concept"}),
             ("get", {"id": paper_id}), ("get", {"id": "trust-calibration"}), ("get", {"id": "memo-a"}),
             ("neighbors", {"id": paper_id, "depth": 2}), ("neighbors", {"id": "trust-calibration", "direction": "in"}),
             ("path", {"a": ids[0], "b": "trust-calibration"}), ("challenges", {}), ("contradictions", {}),
             ("timeline", {"slug": "trust-calibration"}), ("queue", {}),
             ("sql", {"query": "SELECT id, kind FROM nodes ORDER BY id"}), ("sql", {"query": "SELECT key, value FROM meta ORDER BY key"})]
    for name, args in reads:
        try:
            out[f"{name} {json.dumps(args, sort_keys=True)}"] = json.loads(tools.render_result(tools.call(kb, Ctx(), name, args)))
        except KBError as e:
            out[f"{name} {json.dumps(args, sort_keys=True)}"] = f"error: {e}"
    # A real sync of a new paper, then the index as the incremental path left it (no rebuild first).
    shutil.copy(late_pdf, kb.root / "inbox" / "late.pdf")
    from helpers import FakeModel
    first = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS)))
    out["first sync"] = _volatile(first)
    for kind in ("testext-retire", "add-alias"):
        try:
            tools.call(kb, Ctx(role="contributor"), "propose", {"kind": kind, "patch": {}, "rationale": "x"})
        except KBError as e:
            out[f"propose {kind}"] = str(e)
    out["index"] = index_dump(kb)
    out["validate"] = Validator(kb).run(Store(kb))
    out["doctor"] = check(kb)
    out["owned_paths"] = team.owned_paths(kb)
    out["sync"] = _volatile(sync(kb, offline=True, provider=ScriptedProvider(lambda *a: {})))
    out["files"] = sorted(str(p.relative_to(kb.root)) for p in kb.root.rglob("*")
                          if p.is_file() and ".acadus-kb" not in p.parts and ".git" not in p.parts)
    text = re.sub(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?", "T", json.dumps(out, default=str, sort_keys=True))
    return json.loads(text)


def _volatile(summary: dict) -> dict:
    summary = {k: v for k, v in summary.items() if k not in ("run_log", "cost_usd")}
    if isinstance(summary.get("git"), dict):
        summary["git"] = {k: v for k, v in summary["git"].items() if k != "commit"}
    return summary


def test_an_installed_but_disabled_extension_changes_nothing(synced_template, tmp_path, late_pdf, frozen_now):
    plain = observe(build_copy(synced_template, tmp_path / "plain"), late_pdf)
    with extensions.registered(EXT):
        shadowed = observe(build_copy(synced_template, tmp_path / "shadowed"), late_pdf)
    assert shadowed == plain
    assert "extensions" not in plain["sync"] and "testext_memos" not in plain["index"]
    assert [t["name"] for t in plain["tools"]] == list(tools.REGISTRY)


def test_ideation_installed_but_not_enabled_changes_nothing(synced_template, tmp_path, monkeypatch, late_pdf, frozen_now):
    """The real `ideation` extension is installed through its entry point; a KB that does not enable it must be
    byte for byte what it is with ideation left out of discovery."""
    extensions._reset_for_tests()
    found, problems = extensions._cached()
    monkeypatch.setattr(extensions, "_found", ({k: v for k, v in found.items() if k != "ideation"}, problems))
    assert "ideation" not in extensions.installed()
    without = observe(build_copy(synced_template, tmp_path / "without"), late_pdf)
    extensions._reset_for_tests()
    assert "ideation" in extensions.installed()
    installed = observe(build_copy(synced_template, tmp_path / "installed"), late_pdf)
    assert installed == without
    assert not any(t["name"].startswith("idea") for t in installed["tools"])
    assert "ideation" not in json.dumps(installed["index"])


def test_an_extension_installed_through_an_entry_point_changes_nothing_either(synced_template, tmp_path, monkeypatch, late_pdf, frozen_now):
    plain = observe(build_copy(synced_template, tmp_path / "plain"), late_pdf)
    site = tmp_path / "site"
    write_dist(site, "acadus_kb_testext", {"testext": "acadus_kb_testext:EXTENSION"})
    monkeypatch.syspath_prepend(str(site))
    extensions._reset_for_tests()
    monkeypatch.setattr(extensions, "_core_commands", None)
    assert "testext" in extensions.installed()          # found through the dist-info, so invalid() and core_commands() ran
    assert observe(build_copy(synced_template, tmp_path / "ep"), late_pdf) == plain


def test_enabling_the_extension_does_change_them(synced_template, tmp_path, monkeypatch, run, late_pdf, frozen_now):
    plain = observe(build_copy(synced_template, tmp_path / "plain"), late_pdf)
    with extensions.registered(EXT):
        kb = build_copy(synced_template, tmp_path / "on")
        monkeypatch.setenv("ACADUS_KB_ROOT", str(kb.root))
        assert run("extensions", "enable", "testext")["status"] == "success"
        kb = KB(kb.root)
        memo(kb, concept="trust-calibration")
        on = observe(kb, late_pdf)
    for key in ("instructions", "tools", "resources", "index", "owned_paths", "sync", "files", "propose testext-retire"):
        assert on[key] != plain[key], key
    assert on["get {\"id\": \"memo-a\"}"]["kind"] == "memo"
    assert on["owned_paths"] == plain["owned_paths"][:-1] + ["memos", "overlay"]
    assert "testext_memos" in on["index"] and "extensions" in on["sync"]
    assert on["get {\"id\": \"trust-calibration\"}"] == plain["get {\"id\": \"trust-calibration\"}"]


# A broken extension never stops a KB from opening, reading, or writing core records ---------------

def listing(kb, *names):
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + f'\n[extensions]\nenabled = {json.dumps(list(names))}\n')
    return KB(kb.root)


def test_an_index_hook_that_raises_is_rolled_back_alone(golden_kb):
    from acadus_kb.extensions import IndexHook

    def boom(kb, con, store, full):
        con.execute("INSERT INTO testext_memos VALUES ('half', 't', 'open', 'c')")
        con.execute("INSERT INTO nodes VALUES ('memo-half', 'memo', 'Half', NULL, NULL, '{}')")
        raise RuntimeError(f"broke at {kb.root}")
    broken = replace(EXT, index=IndexHook("1", testext.SCHEMA_SQL, boom))
    other = replace(EXT, name="other", record_dirs=(), schemas=(), proposal_kinds={}, hooks={}, stages={}, cli=None, tools=(),
                    ask_tools=(), node_kinds={"thing": testext._get_memo}, node_kind_of=None, validators=(),
                    index=IndexHook("1", "CREATE TABLE IF NOT EXISTS other_t(x)",
                                    lambda kb, con, store, full: con.execute("INSERT INTO other_t VALUES (1)") and True))
    kb = listing(golden_kb, "testext", "other")
    with extensions.registered(broken), extensions.registered(other):
        res = index.update(kb, full=True)
        assert res["nodes"] > 0 and res["updated_papers"] > 0
        assert rows(kb, "SELECT name FROM sqlite_master WHERE name = 'testext_memos'") == []        # its DDL went too
        assert rows(kb, "SELECT * FROM nodes WHERE kind = 'memo'") == []
        assert rows(kb, "SELECT value FROM meta WHERE key LIKE 'ext:testext:%'") == []
        assert rows(kb, "SELECT value FROM meta WHERE key = 'extensions'") == [("other",)]
        assert rows(kb, "SELECT x FROM other_t") == [(1,)]                                            # the other one stands
        (p,) = [p for p in extensions.problems(kb) if p["kind"] == "index"]
        assert p["name"] == "testext" and "RuntimeError" in p["reason"] and str(kb.root) not in p["reason"]
        from acadus_kb import query, search
        assert search.search(kb, "triage")["results"] and query.get(kb, PAPER)["kind"] == "paper"
        assert tools.call(kb, Ctx(), "get", {"id": PAPER})["kind"] == "paper"
        index.update(kb)                                    # and the next update works (it retries the extension)
        res = sync(kb, offline=True, provider=ScriptedProvider(lambda *a: {}))
        assert res["status"] == "success"


def test_an_extension_whose_cli_hook_raises_loses_only_its_command(golden_kb, run):
    def bad_cli(sub):
        sub.add_parser("half")
        raise RuntimeError("no parser for you")
    with extensions.registered(replace(EXT, cli=bad_cli)):
        kb = listing(golden_kb, "testext")
        from acadus_kb.cli import build_parser
        assert "testext" not in build_parser()._subparsers._group_actions[0].choices
        assert run("validate")["status"] == "success"
        assert run("extensions")["status"] == "success"
        assert any(p["kind"] == "cli" and p["name"] == "testext" for p in extensions.problems())
        assert run("extensions", "disable", "testext")["status"] == "success"
        assert extensions.enabled_names(KB(kb.root)) == []


def declared(**changes):
    return replace(EXT, **changes)


@pytest.mark.parametrize("changes", [
    {"tools": ("memo_list",)}, {"tools": (lambda kb, ctx: {},)}, {"validators": (1,)}, {"hooks": {"after_sync": 3}},
    {"node_kinds": {"memo": 5}}, {"node_kind_of": 5}, {"proposal_kinds": {"testext-x": "nope"}},
    {"proposal_kinds": {"testext-x": testext.ProposalKind(("a",), 5)}}, {"stages": {"reply": "nope"}}, {"cli": "nope"},
    {"node_kinds": {"paper": testext._get_memo}}, {"node_kinds": {"claim": testext._get_memo}},
    {"name": "nodes-fts"}, {"name": "chunks"}, {"name": "sqlite-x"}, {"name": "paper"}, {"name": "external"},
])
def test_a_badly_shaped_declaration_is_a_problem_and_is_skipped(changes):
    ext = declared(**changes)
    with extensions.registered(ext):
        assert ext.name not in extensions.installed()
        assert extensions.problems()


def test_the_later_extension_that_claims_the_same_folder_or_node_kind_is_skipped():
    rival = declared(name="rival", proposal_kinds={}, index=None, tools=(), hooks={}, stages={}, cli=None, schemas=())
    with extensions.registered(EXT), extensions.registered(rival):
        assert "rival" not in extensions.installed()
        assert "already claimed by testext" in extensions.problems()[-1]["reason"]


def test_a_node_kind_probe_or_getter_that_raises_falls_back_to_the_unknown_id_error(ekb):
    from acadus_kb import query

    def probe(node_id):
        raise RuntimeError("probe broke")

    def getter(kb, node_id, user):
        raise RuntimeError("getter broke")
    for changes in ({"node_kind_of": probe}, {"node_kinds": {"memo": getter}}):
        with extensions.registered(declared(**changes)):
            with pytest.raises(KBError, match="no paper, concept, challenge, or claim with id 'memo-a'"):
                query.get(ekb, "memo-a")
            assert tools.call(ekb, Ctx(), "get", {"id": PAPER})["kind"] == "paper"
    assert {p["kind"] for p in extensions.problems(ekb)} >= {"node-kind"}


def test_a_broken_validator_runs_only_when_its_records_are_involved(ekb, run):
    def boom(kb, store, changed, schemas):
        raise RuntimeError("validator broke")
    with extensions.registered(declared(validators=(boom,))):
        assert run("mark", PAPER, "read")["status"] == "success"            # a core write is not blocked
        pid = tools.call(ekb, Ctx(role="contributor"), "propose",
                         {"kind": "add-alias", "patch": {"kind": "concept", "pending_key": "x", "slug": CONCEPT, "aliases": ["z"]},
                          "rationale": "r"})
        assert pid["status"] == "success"
        v = Validator(ekb)
        assert v.run(Store(ekb), ["papers/anything.md"]) == [] or all("extension" not in e for e in v.run(Store(ekb), ["papers/anything.md"]))
        errors = v.run(Store(ekb))                                          # a full run does run it
        assert any("validator raised RuntimeError" in e for e in errors)
        errors = v.run(Store(ekb), ["memos/memo-a.md"])
        assert any("validator raised RuntimeError" in e for e in errors)
        assert any(p["kind"] == "validator" for p in extensions.problems(ekb))


def test_a_proposal_of_the_extensions_kind_also_involves_its_validator(ekb):
    calls = []
    with extensions.registered(declared(validators=(lambda kb, store, changed, schemas: calls.append(changed) or [],))):
        tools.call(ekb, Ctx(role="contributor"), "propose", {"kind": "testext-retire", "patch": {"memo": "m"}, "rationale": "r"})
        assert calls and any(r.startswith("proposals/open/") for r in calls[-1])


def test_a_package_that_cannot_be_imported_is_reported_not_raised(golden_kb, tmp_path, monkeypatch):
    pkg = tmp_path / "pk" / "explodes_on_import"
    pkg.mkdir(parents=True)
    (pkg / "__init__.py").write_text("raise RuntimeError('boom at import')\n")
    monkeypatch.syspath_prepend(str(tmp_path / "pk"))
    ext = declared(schema_package="explodes_on_import")
    assert extensions.packaged_text(ext, "schema/memo.schema.json") is None
    assert any(p["kind"] == "package" and "boom at import" in p["reason"] for p in extensions.problems())
    kb = listing(golden_kb, "testext")
    with extensions.registered(ext):
        Validator(kb)                                                        # the gate still opens


def test_ask_offers_only_read_only_reader_tools_of_an_extension(ekb):
    with extensions.registered(declared(ask_tools=("memo_list", "memo_add", "search"))):
        assert tools.ask_tools_for(ekb) == tools.ASK_TOOLS + ("memo_list",)
        assert any(p["kind"] == "ask-tool" and "memo_add" in p["reason"] for p in extensions.problems(ekb))


def test_a_core_command_runs_without_discovery_and_the_parser_is_built_once(golden_kb, monkeypatch, capsys):
    import acadus_kb.cli as cli

    def no_discovery():
        raise AssertionError("discovery ran")
    monkeypatch.setattr(extensions, "_discover", no_discovery)
    monkeypatch.setattr(cli, "_CORE_NAMES", None)
    built = []
    real = cli.build_parser
    monkeypatch.setattr(cli, "build_parser", lambda with_extensions=True: built.append(with_extensions) or real(with_extensions))
    assert cli.main(["-q", "validate"]) == 0
    assert built == [False]
    assert cli.main(["-q", "--kb", str(golden_kb.root), "search", "triage"]) == 0
    assert built == [False, False]


def test_discovery_runs_for_help_no_command_and_an_extension_word(golden_kb, installed, monkeypatch, capsys):
    import acadus_kb.cli as cli
    built = []
    real = cli.build_parser
    monkeypatch.setattr(cli, "build_parser", lambda with_extensions=True: built.append(with_extensions) or real(with_extensions))
    with pytest.raises(SystemExit):
        cli.main(["--help"])
    assert built[-1] is True
    built.clear()
    cli.main(["-q", "testext", "list"])
    assert built == [False, True]


def test_core_commands_is_cached():
    import acadus_kb.cli as cli
    extensions._core_commands = None
    first = extensions.core_commands()
    assert cli._CORE_NAMES is not None and extensions.core_commands() is first


def test_a_resolved_proposal_of_a_kind_that_is_no_longer_known_does_not_fail_validation(ekb, run):
    mid = memo(ekb)
    done = tools.call(ekb, Ctx(role="contributor"), "propose", {"kind": "testext-retire", "patch": {"memo": mid}, "rationale": "r"})
    assert run("proposals", "approve", done["proposal"])["status"] == "success"
    open_one = tools.call(ekb, Ctx(role="contributor"), "propose",
                          {"kind": "testext-retire", "patch": {"memo": "memo-other"}, "rationale": "r"})["proposal"]
    run("extensions", "disable", "testext")
    errors = Validator(KB(ekb.root)).run(Store(KB(ekb.root)))
    assert [e for e in errors if done["proposal"] in e] == []                # history is not re-validated
    assert any(open_one in e for e in errors)                                # an open one still fails


def test_files_hash_follows_an_extension_change_on_the_early_return_path(ekb):
    import hashlib
    mid = memo(ekb)
    p = ekb.root / f"memos/{mid}.md"
    fm, body = split_doc(p.read_text())
    p.write_text(join_doc({**fm, "title": "Changed"}, body))
    index.update(ekb)
    got = rows(ekb, "SELECT value FROM meta WHERE key = 'files_hash'")[0][0]
    listed = rows(ekb, "SELECT path, hash FROM files ORDER BY path")
    assert got == "sha256:" + hashlib.sha256("\n".join(f"{a}:{b}" for a, b in listed).encode()).hexdigest() or \
        got == __import__("acadus_kb.util", fromlist=["x"]).sha256_bytes("\n".join(f"{a}:{b}" for a, b in listed).encode())


def test_runtime_problems_belong_to_one_kb_and_are_capped_and_scrubbed(golden_kb, tmp_path):
    other = tmp_path / "other"
    shutil.copytree(golden_kb.root, other)
    a, b = KB(golden_kb.root), KB(other)
    extensions.report("testext", f"failed at {a.root}/memos/x.md", kind="hook", kb=a)
    assert extensions.problems(b) == [] and extensions.problems() == []
    assert extensions.problems(a)[0]["reason"] == "failed at <knowledge base>/memos/x.md"
    for i in range(80):
        extensions.report("testext", f"n{i}", kind="hook", kb=a)
    mine = extensions.problems(a)
    assert len(mine) == 50 and mine[-1]["reason"] == "n79" and mine[0]["reason"] == "n30"
    extensions.report("pkg", "process wide", kind="package")
    assert extensions.problems(b)[-1]["reason"] == "process wide"


def test_a_listed_extension_that_cannot_be_used_says_why(golden_kb, run):
    listing(golden_kb, "testext")
    with extensions.registered(declared(requires=">=9")):
        res = run("testext", "list")
    assert res["status"] == "failure" and res["reason"] == f"the testext extension is enabled but cannot be used: needs acadus-kb >=9; this is {__version__}"


def test_search_kind_accepts_a_node_kind_of_an_enabled_extension(ekb, run, capsys):
    memo(ekb)
    res = run("search", "triage", "--kind", "memo")
    assert res["status"] == "success" and res["results"][0]["id"] == "memo-a"
    cfg = ekb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('enabled = ["testext"]', "enabled = []"))
    with pytest.raises(SystemExit) as e:                      # nothing enabled: the parser's own error, as on main
        run("search", "triage", "--kind", "memo")
    assert e.value.code == 2 and "invalid choice: 'memo'" in capsys.readouterr().err
    with pytest.raises(SystemExit):
        run("search", "triage", "--kind", "zzz")
    err = capsys.readouterr().err
    assert "invalid choice: 'zzz'" in err
    assert all(kind in err for kind in ("paper", "concept", "challenge", "claim"))


# The local web UI: routes, assets, the page, and the overview ---------------------------------------------

def local_client(kb):
    from starlette.testclient import TestClient

    from acadus_kb import web
    return TestClient(web.build_app(kb, "tok"), base_url="http://127.0.0.1", headers={"x-acadus-token": "tok"})


def route_list(kb):
    from acadus_kb import web
    return [(r.path, sorted(r.methods or [])) for r in web.build_app(kb, "tok").routes]


def test_a_kb_without_extensions_installed_gets_exactly_the_core_routes(golden_kb):
    from acadus_kb import web
    assert [p for p, _ in route_list(golden_kb)] == [r.path for r in web.ROUTES]


def test_a_kb_that_enables_nothing_gets_core_routes_even_with_an_extension_installed(golden_kb, installed):
    from acadus_kb import web
    assert [p for p, _ in route_list(golden_kb)] == [r.path for r in web.ROUTES]
    assert local_client(golden_kb).get("/api/x/testext/memos").status_code == 404


def test_enabling_then_restarting_serves_the_routes_and_disabling_while_running_answers_404(golden_kb, installed, run):
    assert run("extensions", "enable", "testext")["status"] == "success"
    c = local_client(KB(golden_kb.root))                                 # a new build_app on a fresh KB, as after a restart
    assert c.get("/api/x/testext/memos").json() == {"memos": []}
    assert 'src="x/testext/testext.js"' in c.get("/").text and c.get("/x/testext/testext.js").status_code == 200
    assert "extensions" in c.get("/api/overview").json()
    assert run("extensions", "disable", "testext")["status"] == "success"
    for r in (c.get("/api/x/testext/memos"), c.post("/api/x/testext/memos", json={}), c.get("/x/testext/testext.js")):
        assert r.status_code == 404


def test_the_local_app_reads_json_bodies_of_every_writing_method_and_answers_a_bad_one_with_400(golden_kb):
    from acadus_kb.web import WebRoute
    echo = replace(EXT, web_routes=(WebRoute("/p", fn=lambda e, r, b: {"got": b["a"]}, method="PUT", role="reader"),
                                    WebRoute("/d", fn=lambda e, r, b: {"got": b}, method="DELETE", role="reader"),
                                    *EXT.web_routes))
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["testext"]\n')
    with extensions.registered(echo):
        c = local_client(KB(golden_kb.root))
        assert c.put("/api/x/testext/p", json={"a": 1}).json() == {"got": 1}
        assert c.request("DELETE", "/api/x/testext/d", json={"z": 2}).json() == {"got": {"z": 2}}
        for r in (c.put("/api/x/testext/p", json={}), c.post("/api/x/testext/memos", json={})):
            assert r.status_code == 400 and "bad request: KeyError" in r.json()["error"]
        bad = c.put("/api/x/testext/p", content=b"{not json", headers={"content-type": "application/json"})
        assert bad.status_code == 400 and "not valid JSON" in bad.json()["error"]
        arr = c.put("/api/x/testext/p", json=[1])
        assert arr.status_code == 400 and "JSON object" in arr.json()["error"]


def test_a_core_route_answers_errors_and_bodies_exactly_as_on_main(golden_kb, monkeypatch):
    """A handler's KeyError, TypeError, or ValueError is a 500 on a core route, a bad JSON body is a 500, a PUT body is
    not read; only a KBError is a 400. The 400 mapping and the other methods' bodies belong to extension routes."""
    from starlette.testclient import TestClient

    from acadus_kb import web
    seen = {}

    def boom(kind):
        def fn(e, r, b):
            seen["body"] = b
            raise kind("x")
        return fn
    table = [web.WebRoute("/api/boom-key", fn=boom(KeyError), method="POST"), web.WebRoute("/api/boom-type", fn=boom(TypeError), method="POST"),
             web.WebRoute("/api/boom-value", fn=boom(ValueError), method="POST"), web.WebRoute("/api/boom-kb", fn=boom(KBError), method="POST"),
             web.WebRoute("/api/echo", fn=lambda e, r, b: {"body": b}, method="PUT"), *web.ROUTES]
    monkeypatch.setattr(web, "ROUTES", table)
    c = TestClient(web.build_app(golden_kb, "tok"), base_url="http://127.0.0.1", headers={"x-acadus-token": "tok"}, raise_server_exceptions=False)
    for name in ("key", "type", "value"):
        assert c.post(f"/api/boom-{name}", json={}).status_code == 500
    assert c.post("/api/boom-kb", json={}).status_code == 400
    bad = c.post("/api/boom-kb", content=b"{not json", headers={"content-type": "application/json"})
    assert bad.status_code == 500
    assert c.put("/api/echo", json={"a": 1}).json() == {"body": {}}, "the body of a PUT is not read on a core route"


def test_an_enabled_extension_adds_its_routes_and_an_asset_route(ekb):
    paths = route_list(ekb)
    assert ("/api/x/testext/memos", ["GET", "HEAD"]) in paths and ("/api/x/testext/memos", ["POST"]) in paths
    assert ("/x/{ext}/{name}", ["GET", "HEAD"]) in paths


def test_extension_json_routes_read_and_write_through_the_extension(ekb):
    c = local_client(ekb)
    assert c.get("/api/x/testext/memos").json() == {"memos": []}
    body = {"id": "memo-w", "label": "Written over HTTP", "concept": CONCEPT, "text": "A body."}
    assert c.post("/api/x/testext/memos", json=body).json() == {"status": "success", "id": "memo-w"}
    index.update(ekb)
    assert [m["id"] for m in c.get("/api/x/testext/memos").json()["memos"]] == ["memo-w"]
    assert c.get("/api/x/testext/memos", params={"status": "retired"}).json() == {"memos": []}


def test_extension_routes_need_the_session_token(ekb):
    from starlette.testclient import TestClient

    from acadus_kb import web
    c = TestClient(web.build_app(ekb, "tok"), base_url="http://127.0.0.1")
    assert c.get("/api/x/testext/memos").status_code == 401 and c.post("/api/x/testext/memos", json={}).status_code == 401


def test_extension_assets_are_served_only_for_files_of_the_package(ekb):
    c = local_client(ekb)
    r = c.get("/x/testext/testext.js")
    assert r.status_code == 200 and "AcadusExt.register" in r.text
    for bad in ("/x/testext/nope.js", "/x/testext/__init__.py", "/x/testext/..%2f__init__.py", "/x/other/testext.js", "/x/testext/TESTEXT.js"):
        assert c.get(bad).status_code == 404, bad


def test_extension_assets_are_404_where_it_is_not_enabled(tmp_path, golden_kb, installed):
    copy = tmp_path / "plain"
    shutil.copytree(golden_kb.root, copy)
    c = local_client(KB(copy))
    assert c.get("/x/testext/testext.js").status_code == 404
    assert c.get("/api/x/testext/memos").status_code == 404


def test_the_page_loads_an_enabled_extensions_script_between_api_js_and_app_js(ekb):
    html = local_client(ekb).get("/").text
    order = [html.index(s) for s in ('src="api.js"', 'src="x/testext/testext.js"', 'src="app.js"')]
    assert order == sorted(order)


def test_the_page_is_byte_for_byte_the_packaged_file_without_extensions(tmp_path, golden_kb, installed):
    from acadus_kb import web
    plain = (web._web_dir().joinpath("index.html")).read_bytes()
    assert local_client(golden_kb).get("/").content == plain
    assert web.index_html([]) == plain.decode()


def test_overview_lists_the_enabled_extensions_and_is_otherwise_unchanged(golden_kb, installed, run):
    from acadus_kb import web
    plain = web.overview(golden_kb)
    assert run("extensions", "enable", "testext")["status"] == "success"
    on = web.overview(KB(golden_kb.root))
    assert on["extensions"] == [{"name": "testext", "version": "0.1.0", "nav": [{"path": "memos", "label": "Memos"}]}]
    assert "extensions" not in plain
    assert {k: v for k, v in on.items() if k not in ("extensions",)} == plain


def test_overview_is_identical_with_the_extension_installed_but_not_enabled(tmp_path, golden_kb):
    from acadus_kb import web
    plain = web.overview(golden_kb)
    with extensions.registered(EXT):
        assert web.overview(golden_kb) == plain and "extensions" not in plain
        assert route_list(golden_kb) == route_list(KB(golden_kb.root))


def test_the_page_script_survives_a_broken_extension():
    """app.js in a stubbed browser (tests/page_harness.js), with extension scripts that throw, return nothing, carry
    malformed nav and views, a `__proto__` key, and a nav label with markup."""
    import subprocess
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    from acadus_kb import web
    res = subprocess.run([node, str(Path(__file__).parent / "page_harness.js"), str(web._web_dir())], capture_output=True, text=True)
    assert res.returncode == 0, res.stderr
    out = json.loads(res.stdout)
    assert out["sameObject"]                                             # the stub is the live object
    rail = out["rail"]
    assert "Today" in rail and "Review" in rail and "Good" in rail and "Q" in rail      # core entries and valid extension ones
    assert "&lt;b&gt;Bad&lt;/b&gt;" in rail and "<b>Bad</b>" not in rail                # labels are escaped
    assert 'href="#/x/bad/5"' not in rail                                               # malformed entries are dropped
    assert "could not show this page: boom" in out["throwing"]
    assert out["nullView"] == '<div class="page"></div>'
    assert "<i>s</i>" in out["mountThrows"]
    assert "Nothing at" in out["notAFunction"] and "Nothing at" in out["protoKey"]
    assert "memos a" in out["prefix"] and "good front" in out["front"]
    assert "<i>memo p0</i>" in out["review"] and out["review"].count('<article class="prop">') == 8     # an extension's view of its own kind
    assert "result-x-aaaaaa" not in out["review"] and 'href="#/paper/pap1"' in out["review"]   # evidence of kind result is left to the extension
    # the ideation page script's renderers: values are escaped, a result is shown by id and quote and never linked
    assert "T &lt;i&gt;1&lt;/i&gt;" in out["review"] and "<b>hypothesis</b>" not in out["review"] and "T <i>1</i>" not in out["review"]
    assert 'href="#/x/ideation/idea/idea-a-aaaaaa"' in out["review"] and 'href="#/x/ideation/session/session-20261019-aaaaaa?turn=2"' in out["review"]
    assert "<code>result-y-bbbbbb</code>" in out["review"] and "the result says so" in out["review"] and "#/paper/result-y-bbbbbb" not in out["review"]
    # a kind that does not start with the extension's name is not rendered, and a core kind's evidence is listed as ever
    assert "<i>other</i>" not in out["review"] and 'href="#/paper/result-z-cccccc"' in out["review"]
    # a hostile grounding target is inert text on the Review page and on the session page (HTML injection)
    for page in (out["review"], out["session"]):
        assert '<button data-action="decide" data-outcome="approved" data-id="ZZZ">' not in page and "INJECTED</button>" not in page
    assert "%22%3E%3Cbutton" in out["session"] and "Grounding dropped: the quote is not text the claim holds" in out["session"]
    assert "Every reader of this knowledge base can read this session and its suggestions." in out["session"]
    assert out["lost"]["lost"] is True and out["lost"]["seen"] == []        # a stream that closes without its end event is reported
    assert "sum 1" in out["review"] and "sum 2" in out["review"] and "<i>memo p1</i>" not in out["review"]   # a throwing or absent one costs nothing else
    assert "Every paper" in out["core"] and out["coreRailAfter"]
    assert "Nothing at" in out["before"] and "late view" in out["afterRegister"] and out["lateRail"]


def test_a_claim_link_opens_its_paper_with_the_claim_highlighted_and_core_links_are_main_s():
    """href() for core ids equals main's, and a claim link's value is the id of the claim's element on the paper page."""
    import subprocess
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    from acadus_kb import web
    res = subprocess.run([node, str(Path(__file__).parent / "page_harness.js"), str(web._web_dir())], capture_output=True, text=True)
    assert res.returncode == 0, res.stderr
    out = json.loads(res.stdout)
    assert out["claimHref"] == "#/paper/pap-claim?claim=c3"
    assert out["claimHrefLayer"] == "#/paper/pap-claim?claim=c3&layer=hall"
    assert out["hrefDiffs"] == []
    assert 'id="claim-c3"' in out["claimPage"]
    assert out["claimEl"] == {"classes": ["hl"], "scrolled": True}
    # a hostile claim id never reaches the markup unencoded
    assert '"' not in out["claimHrefHostile"] and "<" not in out["claimHrefHostile"]


def test_a_bad_web_declaration_is_a_problem_and_is_skipped():
    from acadus_kb.web import WebRoute
    good = WebRoute("/ok", fn=lambda e, r, b: {}, role="reader")
    for changes in ({"web_routes": (WebRoute("memos", fn=len),)}, {"web_routes": (WebRoute("/a/../b", fn=len),)},
                    {"web_routes": (WebRoute("/a", kind="stream", fn=len),)}, {"web_routes": (WebRoute("/a", fn=len, role="admin"),)},
                    {"web_routes": (good, good)}, {"web_routes": (WebRoute("/a", fn=None),)},
                    {"web_scripts": ("../app.js",)}, {"web_scripts": ("testext.css",)}, {"web_assets_package": "", "web_scripts": ("t.js",)},
                    {"nav": (("only-one",),)}, {"private_dirs": ("elsewhere",)},
                    {"jobs": {"Bad": extensions.JobKind(len)}}, {"jobs": {"x" * 40: extensions.JobKind(len)}},
                    {"jobs": {"ok": extensions.JobKind(len, min_role="reader")}},
                    {"migrations": ((0, len),)}, {"migrations": ((1, len), (1, len))}, {"server_tables": 5},
                    {"server_tables": lambda md: 1 / 0}):
        ext = replace(EXT, **changes)
        with extensions.registered(ext):
            assert "testext" not in extensions.installed(), changes
            assert extensions.problems(), changes


def test_server_tables_must_be_named_for_the_extension():
    import sqlalchemy as sa

    def wrong(md):
        sa.Table("memos_extra", md, sa.Column("id", sa.Integer, primary_key=True))

    def right(md):
        sa.Table("x_testext_a", md, sa.Column("id", sa.Integer, primary_key=True))
    with extensions.registered(replace(EXT, server_tables=wrong)):
        assert "testext" not in extensions.installed()
        assert any("x_testext_" in p["reason"] for p in extensions.problems())
    with extensions.registered(replace(EXT, server_tables=right)):
        assert "testext" in extensions.installed()


def test_the_page_script_parses():
    import subprocess
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    from acadus_kb import web
    for f in (web._web_dir().joinpath("app.js"), web._web_dir().joinpath("api.js"), FIXTURE_DIR / "acadus_kb_testext/web/testext.js"):
        res = subprocess.run([node, "--check", str(f)], capture_output=True, text=True)
        assert res.returncode == 0, res.stderr


def test_private_dirs_are_not_served_as_mcp_resources(golden_kb):
    ext = replace(EXT, record_dirs=("memos", "vault"), private_dirs=("vault",))
    (golden_kb.root / "vault").mkdir()
    (golden_kb.root / "vault" / "t1.md").write_text("---\n---\nsecret transcript\n")
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["testext"]\n')
    kb = KB(golden_kb.root)
    from acadus_kb import mcp_server
    with extensions.registered(ext):
        assert extensions.record_dirs(kb) == ("memos", "vault") and extensions.public_record_dirs(kb) == ("memos",)
        server = mcp(kb)
        uris = {str(r.uri) for r in asyncio.run(server.list_resources())}
        assert not any("vault" in u for u in uris)
        with pytest.raises(KBError):
            mcp_server._read_rel(kb, "vault/t1.md")


# Private folders: never committed, never indexed, never served ----------------------------------------------

def vault_ext(spy=None):
    """The test extension with a `vault` folder that is private, and an index hook that reports what its store shows."""
    hook = extensions.IndexHook("1", testext.SCHEMA_SQL, spy) if spy else EXT.index
    return replace(EXT, record_dirs=("memos", "vault"), private_dirs=("vault",), index=hook)


def test_private_folders_are_not_owned_paths_but_their_siblings_are(golden_kb):
    from acadus_kb import team
    cfg = golden_kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["testext"]\n')
    with extensions.registered(vault_ext()):
        owned = team.owned_paths(KB(golden_kb.root))
        assert "memos" in owned and "vault" not in owned


def test_enabling_adds_private_folders_to_gitignore_once_and_disabling_leaves_them(golden_kb, run):
    with extensions.registered(vault_ext()):
        res = run("extensions", "enable", "testext")
        assert res["gitignored"] == ["vault/"]
        ignore = (golden_kb.root / ".gitignore").read_text().splitlines()
        assert ignore.count("vault/") == 1
        run("extensions", "disable", "testext")
        assert run("extensions", "enable", "testext").get("gitignored") is None
        run("extensions", "disable", "testext")
        assert (golden_kb.root / ".gitignore").read_text().splitlines().count("vault/") == 1


def test_validate_fails_when_git_tracks_a_private_file(golden_kb, run):
    import subprocess
    with extensions.registered(vault_ext()):
        run("extensions", "enable", "testext")
        root = golden_kb.root
        (root / "vault").mkdir()
        (root / "vault" / "t1.md").write_text("raw transcript\n")
        git = lambda *a: subprocess.run(["git", "-C", str(root), *a], capture_output=True, text=True, check=True)
        git("init", "-q"); git("config", "user.email", "t@e.org"); git("config", "user.name", "t")
        git("add", "-f", "vault/t1.md"); git("commit", "-qm", "oops")
        res = run("validate")
        assert res["status"] == "failure" and any("vault/t1.md" in e and "private folder" in e for e in res["errors"]), res
        git("rm", "-q", "--cached", "vault/t1.md"); git("commit", "-qm", "fix")
        assert not any("private folder" in e for e in run("validate").get("errors", []))


def test_an_index_hook_never_sees_a_private_folder(golden_kb, run):
    seen = {}

    def spy(kb, con, store, full):
        seen["list"] = store.list("vault")
        seen["all"] = [r for r in store.list("") if r.startswith("vault/")]
        seen["read"] = store.read("vault/t1.md")
        seen["exists"] = store.exists("vault/t1.md")
        seen["memos"] = store.list("memos")
        return False
    (golden_kb.root / "vault").mkdir()
    (golden_kb.root / "vault" / "t1.md").write_text("---\nx: 1\n---\nraw transcript\n")
    (golden_kb.root / "memos").mkdir(exist_ok=True)
    (golden_kb.root / "memos" / "m1.md").write_text("---\nx: 1\n---\nbody\n")
    with extensions.registered(vault_ext(spy)):
        run("extensions", "enable", "testext")
        index.update(KB(golden_kb.root), full=True)
    assert seen["list"] == [] and seen["all"] == [] and seen["read"] is None and seen["exists"] is False
    assert seen["memos"] == ["memos/m1.md"]


def test_extensions_whose_table_prefixes_overlap_are_not_both_installed():
    a = replace(EXT, name="notes", record_dirs=(), schemas=(), index=None, proposal_kinds={}, hooks={}, stages={}, cli=None,
                node_kinds={}, node_kind_of=None, validators=(), tools=(), ask_tools=(), web_routes=(), jobs={}, migrations=())
    b = replace(a, name="notes-extra")
    with extensions.registered(a), extensions.registered(b):
        assert "notes" in extensions.installed() and "notes-extra" not in extensions.installed()
        assert any("overlaps" in p["reason"] for p in extensions.problems())
    c = replace(a, name="memo")           # `memo_` is not a prefix of `notes_`
    with extensions.registered(a), extensions.registered(c):
        assert {"notes", "memo"} <= set(extensions.installed())


def test_the_trajectory_and_result_views_escape_every_value_and_link_what_they_name():
    import subprocess
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    from acadus_kb import web
    res = subprocess.run([node, str(Path(__file__).parent / "page_harness.js"), str(web._web_dir())], capture_output=True, text=True)
    assert res.returncode == 0, res.stderr
    out = json.loads(res.stdout)
    t, r = out["trajectory"], out["resultPage"]
    for page in (t, r):
        assert "<img" not in page and "&lt;img src=x onerror=alert(1)&gt;" in page, "values are escaped"
    # the trajectory: a time-ordered list whose names are links
    assert t.index("2026") < t.index("derived from") < t.index("status") and "Trajectory" in t
    assert 'href="#/paper/p1?claim=c3"' in t, "a claim target opens its paper at the claim"
    assert 'href="#/x/ideation/session/session-20260103-aaaaaa"' in t and 'href="#/x/ideation/session/session-20260103-aaaaaa?turn=2"' in t
    assert 'href="#/x/ideation/idea/idea-base-bbbbbb"' in t and 'href="#/x/ideation/result/result-r-cccccc"' in t
    assert "tag ix-warn\">failed" in t and ">dirty<" in t and "missing" in t
    assert 'href="#/x/ideation/idea/idea-t-aaaaaa"' in t, "back to the idea"
    # a result: the statement, outcome, version tested, and each run with its reproducibility note
    assert "contradicts" in r and "tested version 2" in r and "Did not hold" in r and "now at version 3" in r
    assert "Produced with uncommitted changes" in r and ">dirty<" in r and "failed" in r and "train.py" in r and "commit abcdef012345" in r
    assert 'href="#/x/ideation/idea/idea-t-aaaaaa"' in r and 'href="#/x/ideation/idea/idea-t-aaaaaa/trajectory"' in r


def test_the_idea_page_links_each_result_and_has_a_trajectory_button():
    from acadus_kb import web
    js = (Path(web.__file__).parent / "ideation" / "pages" / "ideation.js").read_text()
    assert "data-ix-trajectory" in js and 'href="${resultHref(r.id)}"' in js
    assert "result: viewResult" in js


def test_search_kind_of_an_extension_is_the_parsers_own_error_for_a_kb_that_enables_nothing(golden_kb, capsys):
    """Ideation is installed here, so the parser takes `--kind idea`; a KB that enables nothing still gets main's answer:
    the usage and `invalid choice` on stderr, exit 2, nothing on stdout."""
    from acadus_kb.cli import main
    with pytest.raises(SystemExit) as e:
        main(["--kb", str(golden_kb.root), "search", "--kind", "idea", "trust"])
    out = capsys.readouterr()
    assert e.value.code == 2 and out.out == ""
    assert "invalid choice: 'idea'" in out.err and "usage: acadus-kb search" in out.err


def test_the_transcript_page_follows_the_model_pass_through_its_stream():
    from acadus_kb import web
    js = (Path(web.__file__).parent / "ideation" / "pages" / "transcripts.js").read_text()
    block = js[js.index("model: async (el)"):js.index("discard: async")]
    assert "api.stream(start.id" in block and "ev.added" in block and "ev.status" in block and 'ev.type === "error"' in block
    assert block.index("api.stream") < block.index("ui().reload()"), "the page reloads only after the end event"
    assert "out.added" not in block


def test_budget_usd_flags_refuse_nan_infinity_and_negatives(golden_kb, capsys):
    from acadus_kb.cli import main
    for argv in (["sync"], ["promote"], ["brief"], ["hygiene"], ["synth"], ["ideation", "transcript", "extract", "s"]):
        for bad in ("nan", "inf", "-1"):
            with pytest.raises(SystemExit) as e:
                main(["--kb", str(golden_kb.root), *argv, "--budget-usd", bad])
            assert e.value.code == 2 and "--budget-usd must be a finite number" in capsys.readouterr().err, (argv, bad)


def test_the_batch_gate_does_not_read_nan_as_fitting(monkeypatch):
    import acadus_kb.llm as llm
    from acadus_kb.llm import BudgetExhausted, Runner
    kb = type("K", (), {"load_prompt": lambda self, st: "p", "load_schema": lambda self, st: {}})()
    runner = Runner.__new__(Runner)
    runner.kb, runner.budget, runner.spent, runner.provider = kb, float("nan"), 0.0, object()
    monkeypatch.setattr(llm, "estimate_cost", lambda *a, **k: 0.01)
    monkeypatch.setattr(llm, "stage_model", lambda *a, **k: ("m", "e"))
    monkeypatch.setattr(llm, "stage_version", lambda *a, **k: "1")
    with pytest.raises(BudgetExhausted):
        runner.call_batch("ideation.extract", [{"custom_id": "a", "user_text": "x", "anchor": "a", "label": "a"}])


def test_core_routes_see_a_disable_while_the_app_runs(ekb):
    from acadus_kb import layered
    c = local_client(ekb)
    assert "memo" not in layered.hidden_kinds(ekb)
    assert c.get("/api/overview").status_code == 200
    cfg = ekb.root / "acadus-kb.toml"
    import os, time
    cfg.write_text(cfg.read_text().replace('enabled = ["testext"]', "enabled = []"))
    os.utime(cfg, (time.time() + 5, time.time() + 5))             # a different mtime, however fast the test is
    assert c.get("/api/overview").status_code == 200              # a core route: the next request reads the config as it is now
    assert "memo" in layered.hidden_kinds(ekb)
    assert 'src="x/testext/testext.js"' not in c.get("/").text
