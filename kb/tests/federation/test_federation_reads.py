"""Reading across layers: search, get, neighbors, path, challenges,
contradictions, timeline, queue, and sql over a KB that subscribes to a hosted
`hall` KB and a local-folder `lab` KB (tests/fedscenario.py). The no-upstream
case is pinned byte for byte by test_golden_mcp.py and test_golden_personal.py;
the checks here add the properties of a KB that has upstreams."""
import asyncio
import json
import shutil

import pytest

from acadus_kb import layered
from acadus_kb import upstreams as up
from acadus_kb.cli import main
from acadus_kb.kb import KBError, Store
from acadus_kb.mcp_server import build_server
from acadus_kb.tools import REGISTRY, Ctx, call


def ids_of(kb):
    return {fm["title"]: fm["paper_id"] for _, fm, _ in Store(kb).papers()}


def cli(capsys, kb, *argv):
    code = main(["-q", "--kb", str(kb.root), *argv])
    out = capsys.readouterr().out.strip().splitlines()
    return {**json.loads(out[-1]), "_exit": code}


def layers_of(rows):
    return {r["layer"] for r in rows}


# Search ---------------------------------------------------------------------------------

def test_search_reads_every_layer_and_each_row_says_where_it_came_from(world):
    res = layered.search(world["mine"], "calibration")
    assert layers_of(res["results"]) == {"local", "hall"}
    assert [l["layer"] for l in res["layers"]] == ["local", "hall", "lab"]
    only = layered.search(world["mine"], "triage")["results"]
    assert only and layers_of(only) == {"lab"}


def test_search_can_be_limited_to_one_layer(world):
    mine = world["mine"]
    assert layers_of(layered.search(mine, "calibration", layer="hall")["results"]) == {"hall"}
    assert layers_of(layered.search(mine, "calibration", layer="local")["results"]) == {"local"}
    assert layers_of(layered.search(mine, "calibration", layer="local,hall")["results"]) == {"local", "hall"}
    assert layered.search(mine, "triage", layer="local")["results"] == []


def test_the_same_paper_in_two_layers_is_one_result_even_when_their_ids_differ(world):
    mine, hall = world["mine"], world["hall"]
    local_twin = ids_of(mine)["Trust Calibration in Code Assistants"]
    hall_twin = ids_of(hall)["Trust Calibration in Code Assistants"]
    assert local_twin != hall_twin
    papers = [r for r in layered.search(mine, "Trust Calibration in Code Assistants", kind="paper")["results"]]
    twins = [r for r in papers if r["id"] in (local_twin, hall_twin)]
    assert len(twins) == 1 and twins[0]["layer"] == "local" and twins[0]["id"] == local_twin
    assert twins[0]["also_in"] == [{"layer": "hall", "id": hall_twin}]
    # Asking for the upstream alone keeps its row and points back at the local copy.
    [row] = [r for r in layered.search(mine, "Trust Calibration in Code Assistants", kind="paper", layer="hall")["results"]
             if r["id"] == hall_twin]
    assert row["also_in"] == [{"layer": "local", "id": local_twin}]


def test_a_paper_that_only_an_upstream_has_has_no_also_in(world):
    rows = layered.search(world["mine"], "annual state", kind="paper")["results"]
    assert [r["layer"] for r in rows] == ["hall"] and "also_in" not in rows[0]


def test_records_with_the_same_slug_in_two_layers_stay_two_rows(world):
    rows = [r for r in layered.search(world["mine"], "trust calibration", kind="concept")["results"] if r["id"] == "trust-calibration"]
    assert sorted(r["layer"] for r in rows) == ["hall", "local"]


def test_search_limit_applies_after_merging(world):
    assert len(layered.search(world["mine"], "calibration", limit=3)["results"]) == 3


def test_a_layer_that_was_never_pulled_is_skipped_with_a_note_unless_asked_for(world, tmp_path):
    mine = world["mine"]
    shutil.rmtree(up.mirror_root(mine, "hall"))
    res = layered.search(mine, "calibration")
    assert layers_of(res["results"]) == {"local"} and "has not been pulled" in res["warnings"][0]
    with pytest.raises(KBError, match="not been pulled"):
        layered.search(mine, "calibration", layer="hall")


def test_an_upstream_removed_from_the_config_leaves_no_results(world):
    mine = world["mine"]
    cfg = mine.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().split("[[upstreams]]")[0])
    from acadus_kb.kb import KB
    bare = KB(mine.root)
    assert up.mirror_root(bare, "hall").exists()            # the mirror is still on disk
    res = layered.search(bare, "calibration")
    assert "layers" not in res and all("layer" not in r for r in res["results"])
    assert layered.search(bare, "triage")["results"] == []
    with pytest.raises(KBError, match="no upstream named 'hall'"):
        layered.search(bare, "calibration", layer="hall")


def test_a_stale_mirror_still_answers_and_says_it_is_stale(world):
    world["hub"].tokens.clear()
    up.pull(world["mine"], "hall")
    res = layered.search(world["mine"], "calibration", layer="hall")
    assert res["results"] and "access was lost" in res["warnings"][0]
    assert res["layers"][0]["stale"] is True


# Records ----------------------------------------------------------------------------------

def test_get_finds_a_record_in_the_first_layer_that_has_it(world):
    mine, lab = world["mine"], world["lab"]
    target = ids_of(lab)["Target Study of Review Latency"]
    rec = layered.get(mine, target)
    assert rec["layer"] == "lab" and rec["kind"] == "paper" and rec["frontmatter"]["title"].startswith("Target Study")
    assert layered.get(mine, "pull-request-triage")["layer"] == "lab"
    with pytest.raises(KBError, match="no paper, concept"):
        layered.get(mine, "nothing-here")


def test_get_with_a_layer_picks_that_layers_record_for_a_shared_slug(world):
    mine = world["mine"]
    assert layered.get(mine, "trust-calibration")["layer"] == "local"
    assert layered.get(mine, "trust-calibration", layer="hall")["layer"] == "hall"
    with pytest.raises(KBError):
        layered.get(mine, "pull-request-triage", layer="hall")


def test_get_of_a_twin_lists_the_other_layer(world):
    mine, hall = world["mine"], world["hall"]
    local_twin = ids_of(mine)["Trust Calibration in Code Assistants"]
    rec = layered.get(mine, local_twin)
    assert rec["layer"] == "local" and rec["also_in"] == [{"layer": "hall", "id": ids_of(hall)["Trust Calibration in Code Assistants"]}]


def test_an_upstream_paper_shows_this_readers_state_not_the_upstreams(world):
    mine, hall = world["mine"], world["hall"]
    pid = ids_of(hall)["Calibration Under Time Pressure"]
    rec = layered.get(mine, pid, layer="hall")
    assert rec["frontmatter"]["reading"]["status"] == "unread" and rec["personal_notes"] == ""
    assert "reading:" not in (up.mirror_root(mine, "hall") / rec["path"]).read_text()


def test_get_resolves_claims_in_an_upstream(world):
    hall = world["hall"]
    pid = ids_of(hall)["Calibration Under Time Pressure"]
    rec = layered.get(world["mine"], f"{pid}#c1", layer="hall")
    assert rec["kind"] == "claim" and rec["layer"] == "hall"


# Graph ------------------------------------------------------------------------------------

def test_neighbors_of_a_slug_in_two_layers_comes_from_both(world):
    res = layered.neighbors(world["mine"], "trust-calibration")
    assert {n["layer"] for n in res["nodes"]} == {"local", "hall"} and {e["layer"] for e in res["edges"]} == {"local", "hall"}
    one = layered.neighbors(world["mine"], "trust-calibration", layer="hall")
    assert {n["layer"] for n in one["nodes"]} == {"hall"} and len(one["nodes"]) < len(res["nodes"])
    with pytest.raises(KBError, match="no node"):
        layered.neighbors(world["mine"], "nope")


def test_path_runs_inside_the_layer_that_holds_both_nodes(world):
    hall = world["hall"]
    a = ids_of(hall)["Calibration Under Time Pressure"]
    res = layered.path(world["mine"], a, "trust-calibration")
    assert res["found"] and res["layer"] == "hall"
    # A node that exists in no layer is an error; two nodes in different layers are never connected.
    with pytest.raises(KBError):
        layered.path(world["mine"], a, "no-such-node")
    other = ids_of(world["lab"])["Target Study of Review Latency"]
    with pytest.raises(KBError):
        layered.path(world["mine"], a, other)


def test_challenges_timeline_and_contradictions_carry_their_layer(world):
    mine = world["mine"]
    rows = layered.challenges(mine)
    assert sorted((r["layer"], r["slug"]) for r in rows if r["slug"] == "over-reliance-on-assistants") == [
        ("hall", "over-reliance-on-assistants"), ("local", "over-reliance-on-assistants")]
    assert {r["layer"] for r in layered.challenges(mine, layer="local")} == {"local"}
    events = layered.timeline(mine, "trust-calibration")
    assert {e["layer"] for e in events} == {"local", "hall"} and events == sorted(
        events, key=lambda e: (e.get("date") or "", e.get("paper_id") or "", e["layer"]))
    assert all(e["date"] for e in events)       # a personal upstream's records keep their added date in the mirror
    with pytest.raises(KBError):
        layered.timeline(mine, "no-such-slug")
    [c] = layered.contradictions(mine)
    assert c["layer"] == "lab" and c["src_paper"].startswith("liskov2023")
    assert layered.contradictions(mine, layer="hall") == []


# Queue -------------------------------------------------------------------------------------

def test_the_queue_lists_unread_papers_of_every_layer_once(world):
    mine = world["mine"]
    rows = layered.queue(mine, n=50)
    assert layers_of(rows) == {"local", "hall", "lab"}
    titles = [r["title"] for r in rows]
    assert titles.count("Trust Calibration in Code Assistants") == 1
    twin = next(r for r in rows if r["title"] == "Trust Calibration in Code Assistants")
    assert twin["layer"] == "local" and twin["also_in"][0]["layer"] == "hall"
    assert all(r["why"] for r in rows)
    assert layers_of(layered.queue(mine, n=50, layer="lab")) == {"lab"}


def test_an_upstream_paper_marked_read_leaves_the_queue_and_counts_as_read(world):
    mine, lab = world["mine"], world["lab"]
    target = ids_of(lab)["Target Study of Review Latency"]
    first = layered.queue(mine, n=50, layer="lab")
    assert target in [r["id"] for r in first]
    layered.mark(mine, target, "read")
    after = layered.queue(mine, n=50, layer="lab")
    assert target not in [r["id"] for r in after]
    # Reading it feeds the weights of what it is cited by or mentioned in, as a local read paper would.
    assert len(after) == len(first) - 1


def test_a_paper_read_in_one_layer_is_not_queued_from_its_twin(world):
    mine, hall = world["mine"], world["hall"]
    twin = ids_of(hall)["Trust Calibration in Code Assistants"]
    layered.mark(mine, twin, "skimmed", layer="hall")
    titles = [r["title"] for r in layered.queue(mine, n=50)]
    assert "Trust Calibration in Code Assistants" not in titles


def test_queue_priority_set_on_an_upstream_paper_sorts_it_first(world):
    mine, hall = world["mine"], world["hall"]
    pid = ids_of(hall)["Annual State of AI Report"]
    layered.mark(mine, pid, "unread", layer="hall")
    UP = layered.UpstreamState(mine, "hall")
    UP.mark(pid, "unread", priority=5)
    rows = layered.queue(mine, n=5)
    assert rows[0]["id"] == pid and rows[0]["priority"] == 5


# SQL ---------------------------------------------------------------------------------------

def test_sql_attaches_each_mirror_read_only_under_its_alias(world):
    mine = world["mine"]
    res = layered.sql(mine, "SELECT (SELECT count(*) FROM main.nodes WHERE kind = 'paper') AS local, "
                            "(SELECT count(*) FROM up_hall.nodes WHERE kind = 'paper') AS hall, "
                            "(SELECT count(*) FROM up_lab.nodes WHERE kind = 'paper') AS lab")
    assert res["rows"] == [{"local": 2, "hall": 3, "lab": 6}] and res["attached"] == ["up_hall", "up_lab"]
    only = layered.sql(mine, "SELECT count(*) AS n FROM nodes WHERE kind = 'paper'", layer="local")
    assert only["rows"] == [{"n": 2}] and only["attached"] == []
    with pytest.raises(KBError, match="not authorized|no such table"):
        layered.sql(mine, "SELECT count(*) FROM up_hall.nodes", layer="local")
    with pytest.raises(KBError, match="not authorized|no such table"):
        layered.sql(mine, "SELECT count(*) FROM up_lab.nodes", layer="hall")


def test_sql_joins_across_a_mirror_and_the_local_index(world):
    res = layered.sql(world["mine"], "SELECT l.id AS local_id, h.id AS hall_id FROM main.nodes l JOIN up_hall.nodes h "
                                     "ON json_extract(l.json, '$.source_ids.arxiv') = json_extract(h.json, '$.source_ids.arxiv') "
                                     "WHERE l.kind = 'paper' AND h.kind = 'paper'")
    assert len(res["rows"]) == 1 and res["rows"][0]["local_id"] != res["rows"][0]["hall_id"]


@pytest.mark.parametrize("statement", [
    "INSERT INTO up_hall.nodes(id) VALUES ('x')", "DELETE FROM up_hall.nodes", "UPDATE up_hall.nodes SET label = 'x'",
    "DROP TABLE up_hall.nodes", "ATTACH DATABASE '/tmp/other.db' AS other", "DETACH DATABASE up_hall",
    "PRAGMA writable_schema = 1", "CREATE TABLE up_hall.t(x)", "SELECT 1; DROP TABLE nodes",
    "WITH x AS (SELECT 1) INSERT INTO up_hall.nodes(id) SELECT * FROM x",
])
def test_the_read_only_guard_holds_across_attached_databases(world, statement):
    before = layered.sql(world["mine"], "SELECT count(*) AS n FROM up_hall.nodes")["rows"]
    with pytest.raises(KBError):
        layered.sql(world["mine"], statement)
    assert layered.sql(world["mine"], "SELECT count(*) AS n FROM up_hall.nodes")["rows"] == before


def test_the_mirrors_are_not_modified_by_queries_or_attach(world):
    mine = world["mine"]
    before = {p: p.read_bytes() for p in up.mirror_root(mine, "hall").rglob("*.md")}
    layered.sql(mine, "SELECT count(*) FROM up_hall.nodes")
    layered.search(mine, "calibration")
    assert {p: p.read_bytes() for p in up.mirror_root(mine, "hall").rglob("*.md")} == before


def test_attaching_an_upstream_whose_mirror_is_missing_is_skipped_with_a_note(world):
    mine = world["mine"]
    shutil.rmtree(up.mirror_root(mine, "lab"))
    res = layered.sql(mine, "SELECT count(*) AS n FROM up_hall.nodes")
    assert res["attached"] == ["up_hall"] and "lab has not been pulled" in res["warnings"][0]


def test_a_hyphenated_name_attaches_with_underscores(tmp_path, monkeypatch):
    from fedscenario import build_hall, build_mine
    from fedhelpers import subscribe
    hall = build_hall(tmp_path)
    mine = subscribe(build_mine(tmp_path), {"name": "hall-team", "path": str(hall.root)})
    up.pull(mine)
    assert layered.sql(mine, "SELECT count(*) AS n FROM up_hall_team.nodes")["rows"][0]["n"] > 0


# Tools and the MCP server ----------------------------------------------------------------------

LAYER_TOOLS = ["search", "get", "neighbors", "path", "challenges", "contradictions", "timeline", "queue", "sql", "mark"]


def mcp(server, name, args):
    out = asyncio.run(server.call_tool(name, args))
    assert not out.is_error, out
    return out.structured_content if out.structured_content is not None else json.loads(out.content[0].text)


def advertised(kb):
    return {t.name: t for t in asyncio.run(build_server(kb).list_tools())}


def test_the_layer_argument_is_advertised_only_when_upstreams_exist(world, tmp_path):
    listed = advertised(world["mine"])
    for name in LAYER_TOOLS:
        assert "layer" in listed[name].input_schema["properties"], name
        assert "layer" not in listed[name].input_schema.get("required", [])
        assert "upstream" in listed[name].description
    assert "layer" not in listed["propose"].input_schema["properties"]
    # Without upstreams the same server advertises no layer argument at all.
    from cachehelpers import make_kb
    bare = advertised(make_kb(tmp_path, "bare", None))
    assert all("layer" not in t.input_schema["properties"] for t in bare.values())
    assert all("upstream" not in t.description for t in bare.values())


def test_the_mcp_tools_take_a_layer_and_return_it_on_each_row(world):
    server = build_server(world["mine"])
    rows = mcp(server, "search", {"query": "calibration", "layer": "hall"})["results"]
    assert rows and {r["layer"] for r in rows} == {"hall"}
    assert all("layer" in r for r in mcp(server, "queue", {"n": 3})["queue"])


def test_a_tool_context_layer_applies_when_a_call_names_none(world):
    mine = world["mine"]
    ctx = Ctx(layers=("hall",))
    rows = call(mine, ctx, "search", {"query": "calibration"})["results"]
    assert {r["layer"] for r in rows} == {"hall"}
    rows = call(mine, ctx, "search", {"query": "calibration", "layer": "local"})["results"]
    assert {r["layer"] for r in rows} == {"local"}
    server = build_server(mine, layers=("lab",))
    assert {r["layer"] for r in mcp(server, "search", {"query": "triage"})["results"]} == {"lab"}


def test_the_registry_accepts_layer_whether_or_not_it_is_advertised(tmp_path):
    from cachehelpers import make_kb
    kb = make_kb(tmp_path, "bare", None)
    assert call(kb, Ctx(), "search", {"query": "x", "layer": "all"})["results"] == []
    with pytest.raises(KBError, match="no upstream named"):
        call(kb, Ctx(), "search", {"query": "x", "layer": "hall"})


def test_mark_through_the_mcp_tool_works_on_an_upstream_paper(world):
    mine, lab = world["mine"], world["lab"]
    target = ids_of(lab)["Target Study of Review Latency"]
    out = mcp(build_server(mine), "mark", {"paper_id": target, "status": "reading"})
    assert out["layer"] == "lab" and out["reading"]["status"] == "reading"
    again = mcp(build_server(mine), "get", {"id": target})
    assert again["frontmatter"]["reading"]["status"] == "reading"


def test_the_harness_offers_layer_only_with_upstreams(world, tmp_path):
    from acadus_kb.agent import tool_specs
    from cachehelpers import make_kb
    specs = {s["name"]: s for s in tool_specs(kb=world["mine"])}
    assert "layer" in specs["search"]["input_schema"]["properties"]
    bare = {s["name"]: s for s in tool_specs(kb=make_kb(tmp_path, "bare", None))}
    assert "layer" not in bare["search"]["input_schema"]["properties"]
    assert bare["search"]["description"] == REGISTRY["search"].description


# The command line ---------------------------------------------------------------------------

def test_cli_reads_take_a_layer(world, capsys):
    mine = world["mine"]
    res = cli(capsys, mine, "search", "calibration", "--layer", "hall")
    assert {r["layer"] for r in res["results"]} == {"hall"}
    res = cli(capsys, mine, "queue", "--layer", "lab", "--n", "3")
    assert {r["layer"] for r in res["queue"]} == {"lab"}
    res = cli(capsys, mine, "sql", "SELECT count(*) AS n FROM up_lab.nodes WHERE kind = 'paper'")
    assert res["rows"] == [{"n": 6}]
    res = cli(capsys, mine, "challenges", "--layer", "hall")
    assert {r["layer"] for r in res["challenges"]} == {"hall"}
    res = cli(capsys, mine, "contradictions")
    assert res["contradictions"][0]["layer"] == "lab"
    res = cli(capsys, mine, "search", "calibration", "--layer", "nope")
    assert res["status"] == "failure" and "no layer named" in res["reason"]
    res = cli(capsys, mine, "get", "trust-calibration", "--layer", "hall")
    assert res["layer"] == "hall"
    res = cli(capsys, mine, "graph", "trust-calibration", "--layer", "hall", "--format", "json")
    assert res["status"] == "success"


def test_cli_search_prints_a_layer_column_only_with_upstreams(world, capsys, tmp_path):
    main(["--kb", str(world["mine"].root), "search", "calibration"])
    assert "layer" in capsys.readouterr().out.splitlines()[0]
    from cachehelpers import make_kb
    bare = make_kb(tmp_path, "bare", None)
    main(["--kb", str(bare.root), "search", "calibration"])
    assert "layer" not in capsys.readouterr().out


# The recipes in docs/agents/kb/queries.md --------------------------------------------------------------

def recipe_blocks():
    import re
    from pathlib import Path
    text = (Path(__file__).parents[3] / "docs" / "agents" / "kb" / "queries.md").read_text()
    section = text[text.index("## Querying upstreams"):]
    section = section[:section.index("For anything SQL does not express")]
    return re.findall(r"```sql\n(.*?)```", section, flags=re.S)


def test_the_upstream_recipes_in_the_docs_run(tmp_path, monkeypatch):
    from fedhelpers import subscribe
    from fedscenario import build_hall, build_lab, build_mine
    hall, lab = build_hall(tmp_path), build_lab(tmp_path)
    mine = subscribe(build_mine(tmp_path), {"name": "hall", "path": str(hall.root)}, {"name": "research-commons", "path": str(lab.root)})
    up.pull(mine)
    blocks = recipe_blocks()
    assert len(blocks) == 6
    for sql in blocks:
        res = layered.sql(mine, sql)
        assert res["attached"] == ["up_hall", "up_research_commons"], sql
    rows = layered.sql(mine, blocks[0])["rows"]
    assert {r["layer"]: r["papers"] for r in rows} == {"local": 2, "hall": 3, "research-commons": 6}
    missing = layered.sql(mine, blocks[1])["rows"]
    assert len(missing) == 2 and "Trust Calibration in Code Assistants" not in [r["label"] for r in missing]
    assert len(layered.sql(mine, blocks[2])["rows"]) == 1
    assert layered.sql(mine, blocks[4].replace("rationale", "calibration"))["rows"]
