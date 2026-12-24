"""Full index schema, alias-expanded FTS, read-only sql, and the MCP
server, in process and over a real stdio connection."""
import asyncio
import json
import sys

import pytest

from test_challenges import CH, SPECS, paper

from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider

SLUG = "evaluating-ai-assistance-beyond-the-implementation-stage"


@pytest.fixture
def populated(kb):
    paper(kb, "r1", "Raiser One Study", "Ada Lovelace", "Future work should examine requirements engineering with assistants in real teams.")
    paper(kb, "r2", "Raiser Two Study", "Grace Hopper", "Testing and deployment remain unexamined by the studies we reviewed so far.")
    paper(kb, "ad", "Addresser Study", "Barbara Liskov", "We evaluate assistance during testing with forty professional testers in two companies.")
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModelWithAlias()))
    assert res["status"] == "success", res
    return kb


def FakeModelWithAlias():
    from helpers import FakeModel
    specs = dict(SPECS)
    specs["Raiser Two"] = {**SPECS["Raiser Two"], "concepts": [dict(SPECS["Raiser Two"]["concepts"][0], label="Calibrated trust")]}
    return FakeModel(specs)


def test_sql_is_read_only_and_capped(populated, run):
    res = run("sql", "SELECT id, kind FROM nodes ORDER BY id", "--limit", "2")
    assert res["row_count"] == 2 and res["truncated"] is True
    assert run("sql", "DELETE FROM nodes")["status"] == "failure"
    assert run("sql", "SELECT 1; DROP TABLE nodes")["status"] == "failure"
    bad = run("sql", "WITH x AS (SELECT 1) SELECT * FROM x")
    assert bad["status"] == "success"
    # A recursive CTE over the concept hierarchy (docs/agents/kb/queries.md example 1).
    res = run("sql", "WITH RECURSIVE sub(slug) AS (SELECT 'human-ai-interaction' UNION "
                     "SELECT e.dst FROM edges e JOIN sub ON e.src = sub.slug WHERE e.relation = 'parent-of') "
                     "SELECT slug FROM sub ORDER BY slug")
    assert [r["slug"] for r in res["rows"]] == ["human-ai-interaction", "trust-calibration"]


def test_alias_expanded_search(populated, run):
    from acadus_kb.search import expand_query
    hits = run("search", "trust calibration", "--kind", "concept")["results"]
    assert hits[0]["id"] == "trust-calibration"
    fts = expand_query("calibrated trust in teams", [["Trust calibration", "calibrated trust"]])
    assert fts == '("Trust calibration" OR "calibrated trust") AND "teams"'
    assert expand_query('"exact phrase" word', []) == '"exact phrase" AND "word"'


def call(server, name, args):
    result = asyncio.run(server.call_tool(name, args))
    assert not result.is_error, result
    if result.structured_content is not None:
        return result.structured_content.get("result", result.structured_content)
    return json.loads(result.content[0].text)


def test_mcp_tools_in_process(populated):
    from acadus_kb.mcp_server import build_server
    server = build_server(populated)
    tools = {t.name for t in asyncio.run(server.list_tools())}
    assert tools == {"search", "get", "neighbors", "path", "challenges", "contradictions", "timeline", "queue", "sql",
                     "cite_check", "submit_check", "mark", "propose"}
    # "What is still open in trust calibration, and who last moved it?"
    rows = call(server, "challenges", {"about": "trust-calibration"})["challenges"]
    assert rows[0]["slug"] == SLUG and rows[0]["status"] == "active"
    assert rows[0]["last_moved_by"]["stance"] in ("raises", "addresses")
    got = call(server, "get", {"id": SLUG})
    assert got["frontmatter"]["label"] == CH
    tl = call(server, "timeline", {"slug": SLUG})["events"]
    assert len(tl) == 3
    hood = call(server, "neighbors", {"id": "trust-calibration", "direction": "in"})
    assert any(e["relation"] == "about" for e in hood["edges"])
    p = call(server, "path", {"a": rows[0]["last_moved_by"]["paper_id"], "b": "human-ai-interaction"})
    assert p["found"] and p["length"] <= 3
    res = call(server, "sql", {"query": "SELECT COUNT(*) AS n FROM claims"})
    assert res["rows"][0]["n"] == 3
    prop = call(server, "propose", {"kind": "reparent", "patch": {"slug": "trust-calibration", "parents": ["human-ai-interaction"]},
                                    "rationale": "testing"})
    assert prop["status"] == "success"
    resources = asyncio.run(server.list_resources())
    uris = {str(r.uri) for r in resources}
    assert f"kb://challenges/{SLUG}.md" in uris and "kb://registry/concepts.json" in uris
    content = list(asyncio.run(server.read_resource(f"kb://challenges/{SLUG}.md")))
    assert "## Discussion" in content[0].content


def test_mcp_over_stdio(populated):
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client

    async def go():
        params = StdioServerParameters(command=sys.executable, args=["-m", "acadus_kb", "--kb", str(populated.root), "serve", "mcp"])
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools = await session.list_tools()
                result = await session.call_tool("challenges", {"status": "active"})
                return {t.name for t in tools.tools}, result
    names, result = asyncio.run(go())
    assert "search" in names
    payload = result.structured_content or json.loads(result.content[0].text)
    payload = payload.get("result", payload)
    assert payload["challenges"][0]["slug"] == SLUG


def test_documented_queries_run(populated, run):
    import re
    from pathlib import Path
    doc = (Path(__file__).parents[2] / "docs" / "agents" / "kb" / "queries.md").read_text()
    # The recipes for upstreams need a mirror to attach; tests/federation runs them.
    doc = doc.split("## Querying upstreams")[0]
    blocks = re.findall(r"```sql\n(.*?)```", doc, re.S)
    assert len(blocks) >= 10
    for sql in blocks:
        res = run("sql", sql.strip())
        assert res["status"] == "success", (sql, res)
    measured = run("sql", blocks[9].strip())
    assert measured["rows"] and measured["rows"][0]["section"]


def test_resources_cannot_escape_their_folders(populated):
    """`papers/../.env` starts in an allowed folder but resolves outside it."""
    from acadus_kb.kb import KBError
    from acadus_kb.mcp_server import _read_rel
    (populated.root / ".env").write_text("SECRET=1\n")
    (populated.root / "overlay").mkdir()
    (populated.root / "overlay" / "personal.sqlite").write_bytes(b"x")
    for rel in (".env", "papers/../.env", "overlay/personal.sqlite", "papers/../overlay/personal.sqlite",
                "../" + populated.root.name + "/.env", "registry/../acadus-kb.toml"):
        with pytest.raises(KBError):
            _read_rel(populated, rel)
    assert "trust-calibration" in _read_rel(populated, "registry/concepts.json")
