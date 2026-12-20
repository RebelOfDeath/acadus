"""Mappings in reads: search expands across exactMatch and closeMatch into
upstream layers, `get` lists mappings both ways, `neighbors` and `path` cross
layers through mappings, and a KB without mappings reads as before."""
import json

import pytest
from mapscenario import add_entries

from acadus_kb import layered, mappings
from acadus_kb.kb import KBError, Store
from acadus_kb.tools import Ctx, call
from acadus_kb.validate import Validator


def put(mine, *rows, upstream="hall"):
    """Writes mapping rows through the Store and the gate, as an approval would."""
    store = Store(mine)
    full = [{"mapping_justification": "semapv:ManualMappingCuration", "mapping_date": "2026-10-16", "subject_type": "concept",
             "object_label": r["object_id"], **r} for r in rows]
    mappings.write_rows(store, upstream, [*mappings.read_rows(store, upstream), *full])
    res = store.commit(Validator(mine))
    assert res["status"] == "success", res


def row(subject, predicate, obj, **kw):
    return {"subject_id": subject, "predicate_id": f"skos:{predicate}", "object_id": obj, **kw}


def with_odd_label(mine):
    """A local concept whose words appear nowhere upstream, so only a mapping can connect a search for it."""
    add_entries(mine, "concept", [{"slug": "zorblax-warning", "label": "Zorblax warning", "aliases": ["zorblax alert"],
                                   "definition": "A warning shown when reliance drifts."}])


def pid(kb, title):
    return {fm["title"]: fm["paper_id"] for _, fm, _ in Store(kb).papers()}[title]


# Search -------------------------------------------------------------------------------

def test_search_finds_upstream_records_through_an_exact_or_close_mapping(world):
    mine = world["mine"]
    with_odd_label(mine)
    assert layered.search(mine, "zorblax warning", layer="hall")["results"] == []
    put(mine, row("zorblax-warning", "closeMatch", "trust-calibration"))
    res = layered.search(mine, "zorblax warning", layer="hall")["results"]
    assert res and {r["layer"] for r in res} == {"hall"}
    concept = next(r for r in res if r["id"] == "trust-calibration")
    assert concept["via_mapping"] == {"subject_id": "zorblax-warning", "predicate_id": "skos:closeMatch",
                                      "object_id": "trust-calibration", "upstream": "hall"}
    everything = layered.search(mine, "zorblax warning")["results"]
    assert {"local", "hall"} <= {r["layer"] for r in everything}
    assert all("via_mapping" not in r for r in everything if r["layer"] == "local")


def test_rows_an_upstream_search_finds_without_the_mapping_do_not_carry_via_mapping(world):
    mine = world["mine"]
    put(mine, row("calibrated-trust", "exactMatch", "trust-calibration"))
    res = layered.search(mine, "trust calibration", layer="hall")["results"]
    assert res and all("via_mapping" not in r for r in res)      # the upstream's own words need no mapping


@pytest.mark.parametrize("predicate", ["broadMatch", "narrowMatch", "relatedMatch"])
def test_search_does_not_expand_across_the_other_predicates(world, predicate):
    mine = world["mine"]
    with_odd_label(mine)
    put(mine, row("zorblax-warning", predicate, "trust-calibration"))
    assert layered.search(mine, "zorblax warning", layer="hall")["results"] == []


def test_search_expands_a_local_alias_too(world):
    mine = world["mine"]
    with_odd_label(mine)
    put(mine, row("zorblax-warning", "exactMatch", "trust-calibration"))
    assert layered.search(mine, "zorblax alert", layer="hall")["results"]


def test_a_mapping_to_an_upstream_removed_from_the_config_is_ignored(world):
    mine = world["mine"]
    with_odd_label(mine)
    put(mine, row("zorblax-warning", "exactMatch", "trust-calibration"))
    cfg = mine.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().split("[[upstreams]]")[0])
    from acadus_kb.kb import KB
    reopened = KB(mine.root)
    assert mappings.active(reopened) == {}
    res = layered.search(reopened, "zorblax warning")
    assert "layers" not in res and all("layer" not in r and "via_mapping" not in r for r in res["results"])
    assert "mappings" not in layered.get(reopened, "zorblax-warning")


def test_raw_queries_are_not_expanded(world):
    mine = world["mine"]
    put(mine, row("calibrated-trust", "exactMatch", "trust-calibration"))
    with_odd_label(mine)
    put(mine, row("zorblax-warning", "exactMatch", "trust-calibration"))
    assert layered.search(mine, '"zorblax warning"', layer="hall", raw=True)["results"] == []


# Get --------------------------------------------------------------------------------------

def test_get_lists_a_concepts_mappings_and_an_upstream_concepts_incoming_ones(world):
    mine = world["mine"]
    put(mine, row("calibrated-trust", "exactMatch", "trust-calibration", confidence=0.9, author_id="a@example.org"),
        row("calibrated-trust", "broadMatch", "human-ai-interaction", object_label="Human-AI interaction"))
    out = layered.get(mine, "calibrated-trust")["mappings"]
    assert [(m["direction"], m["predicate_id"], m["words"], m["other"]["id"], m["upstream"]) for m in out] == [
        ("out", "skos:exactMatch", "same as", "trust-calibration", "hall"),
        ("out", "skos:broadMatch", "broader than", "human-ai-interaction", "hall")]
    assert out[0]["confidence"] == 0.9 and out[0]["author_id"] == "a@example.org" and out[0]["other"]["layer"] == "hall"
    inc = layered.get(mine, "trust-calibration", layer="hall")["mappings"]
    assert inc == [{"direction": "in", "upstream": "hall", "predicate_id": "skos:exactMatch", "words": "same as",
                    "other": {"layer": "local", "id": "calibrated-trust", "label": "Calibrated trust"},
                    "confidence": 0.9, "mapping_justification": "semapv:ManualMappingCuration", "author_id": "a@example.org",
                    "mapping_date": "2026-10-16"}]
    # Seen from the upstream's broader concept, the local one is narrower.
    [hi] = layered.get(mine, "human-ai-interaction", layer="hall")["mappings"]
    assert hi["predicate_id"] == "skos:broadMatch" and hi["words"] == "narrower than"


def test_get_on_a_challenge_lists_its_mappings(world):
    mine = world["mine"]
    put(mine, {**row("reliance-on-suggestions", "closeMatch", "over-reliance-on-assistants"), "subject_type": "challenge"})
    [m] = layered.get(mine, "reliance-on-suggestions")["mappings"]
    assert m["other"]["id"] == "over-reliance-on-assistants" and m["words"] == "close to"


def test_the_mcp_get_tool_and_the_web_api_carry_the_mappings(world):
    mine = world["mine"]
    put(mine, row("calibrated-trust", "exactMatch", "trust-calibration"))
    res = call(mine, Ctx(), "get", {"id": "calibrated-trust"})
    assert res["mappings"][0]["other"]["id"] == "trust-calibration"
    from starlette.testclient import TestClient
    from acadus_kb.web import build_app
    c = TestClient(build_app(mine, "t"), base_url="http://127.0.0.1", headers={"x-acadus-token": "t"})
    assert c.get("/api/get/calibrated-trust").json()["mappings"][0]["upstream"] == "hall"
    assert c.get("/api/get/trust-calibration?layer=hall").json()["mappings"][0]["direction"] == "in"


def test_without_mappings_nothing_changes_in_what_a_subscribing_kb_returns(world):
    mine = world["mine"]
    assert "mappings" not in layered.get(mine, "calibrated-trust")
    assert "mappings" not in layered.get(mine, "trust-calibration", layer="hall")
    a = pid(mine, "Trust Calibration in Code Assistants")
    before = (layered.neighbors(mine, a, depth=2), layered.search(mine, "calibration"))
    put(mine, row("code-review-bots", "relatedMatch", "developer-productivity"))
    after = (layered.neighbors(mine, a, depth=2), layered.search(mine, "calibration"))
    assert json.dumps(before, sort_keys=True) == json.dumps(after, sort_keys=True)
    # A path that stays in one layer has the same hops; with mappings present each hop and node also names its layer.
    plain = layered.path(mine, a, "human-ai-interaction", layer="local")
    mapped = layered.path(mine, a, "human-ai-interaction")
    strip = lambda p: [{k: v for k, v in h.items() if k != "layer"} for h in p["hops"]]   # noqa: E731
    assert strip(mapped) == strip(plain) and [n["id"] for n in mapped["nodes"]] == [n["id"] for n in plain["nodes"]]


# Neighbors and path ---------------------------------------------------------------------------

def test_neighbors_cross_into_the_upstream_through_a_mapping(world):
    mine = world["mine"]
    put(mine, row("calibrated-trust", "closeMatch", "trust-calibration"))
    res = layered.neighbors(mine, "calibrated-trust", depth=1)
    cross = [e for e in res["edges"] if e["relation"] == "skos:closeMatch"]
    assert len(cross) == 1
    e = cross[0]
    assert (e["src"], e["dst"], e["src_layer"], e["dst_layer"], e["direction"]) == (
        "calibrated-trust", "trust-calibration", "local", "hall", "out")
    assert e["mapping_justification"] == "semapv:ManualMappingCuration"
    assert any(n["id"] == "trust-calibration" and n["layer"] == "hall" and n["depth"] == 1 for n in res["nodes"])
    deeper = layered.neighbors(mine, "calibrated-trust", depth=2)
    assert any(n["layer"] == "hall" and n["kind"] == "paper" for n in deeper["nodes"])
    # From the upstream concept the way back leads to the local one.
    back = layered.neighbors(mine, "trust-calibration", layer="local,hall", direction="in")
    assert any(n["layer"] == "local" and n["id"] == "calibrated-trust" for n in back["nodes"])


def test_a_broadMatch_climbs_into_the_upstream_hierarchy(world):
    mine = world["mine"]
    put(mine, row("code-review-bots", "broadMatch", "human-ai-interaction"))
    res = layered.neighbors(mine, "code-review-bots", depth=2)
    hall_nodes = {n["id"] for n in res["nodes"] if n["layer"] == "hall"}
    assert {"human-ai-interaction", "trust-calibration", "developer-productivity"} <= hall_nodes
    p = layered.path(mine, "code-review-bots", "developer-productivity", max_depth=3)
    assert p["found"] and p["length"] == 2 and p["layer"] == "local"
    first, second = p["hops"]
    assert first["relation"] == "skos:broadMatch" and (first["from_layer"], first["to_layer"]) == ("local", "hall")
    assert second["relation"] == "parent-of" and second["layer"] == "hall"
    assert [(n["layer"], n["id"]) for n in p["nodes"]] == [("local", "code-review-bots"), ("hall", "human-ai-interaction"),
                                                            ("hall", "developer-productivity")]


def test_neighbors_and_path_filter_mapping_edges_by_relation(world):
    mine = world["mine"]
    put(mine, row("calibrated-trust", "closeMatch", "trust-calibration"))
    only = layered.neighbors(mine, "calibrated-trust", relation="skos:closeMatch")
    assert {e["relation"] for e in only["edges"]} == {"skos:closeMatch"}
    short = layered.neighbors(mine, "calibrated-trust", relation="closeMatch")
    assert {e["relation"] for e in short["edges"]} == {"skos:closeMatch"}
    none = layered.neighbors(mine, "calibrated-trust", relation="builds-on")
    assert none["edges"] == []


def test_layer_local_keeps_the_graph_inside_this_kb(world):
    mine = world["mine"]
    put(mine, row("calibrated-trust", "closeMatch", "trust-calibration"))
    res = layered.neighbors(mine, "calibrated-trust", layer="local")
    assert {n["layer"] for n in res["nodes"]} == {"local"} and not any("dst_layer" in e for e in res["edges"])
    with pytest.raises(KBError, match="no node 'trust-calibration'"):
        layered.path(mine, "calibrated-trust", "trust-calibration", layer="local")
    assert layered.path(mine, "calibrated-trust", "trust-calibration", layer="local,hall")["found"]


def test_a_path_that_needs_no_mapping_is_the_same_with_one_present(world):
    mine = world["mine"]
    a = pid(mine, "Trust Calibration in Code Assistants")
    put(mine, row("calibrated-trust", "closeMatch", "trust-calibration"))
    p = layered.path(mine, a, "human-ai-interaction")
    assert p["found"] and p["length"] == 2 and all(h.get("layer") == "local" for h in p["hops"])


def test_a_mapping_whose_target_is_gone_from_the_mirror_is_skipped_not_followed(world):
    mine = world["mine"]
    store = Store(mine)
    mappings.write_rows(store, "hall", [{"subject_id": "calibrated-trust", "predicate_id": "skos:closeMatch", "object_id": "gone",
                                        "object_label": "Gone", "mapping_justification": "semapv:ManualMappingCuration",
                                        "mapping_date": "2026-10-16", "subject_type": "concept"}])
    # Written behind the gate, as a pull that deleted the target leaves it.
    (mine.root / "registry" / "mappings").mkdir(parents=True, exist_ok=True)
    (mine.root / "registry" / "mappings" / "hall.json").write_text(json.dumps(mappings.read_rows(store, "hall")))
    res = layered.neighbors(mine, "calibrated-trust")
    assert not any(e["relation"].startswith("skos:") for e in res["edges"])
