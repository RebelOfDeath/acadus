"""Mappings in the web API: the record views carry them, and the review view's
approve and reject go through the same proposals flow, with the approver as author."""
from mapscenario import delete_trust_calibration, labels, map_provider, mapping_rows
from starlette.testclient import TestClient

from acadus_kb import mappings
from acadus_kb.proposals import open_proposals
from acadus_kb.kb import Store
from acadus_kb.web import build_app

TOKEN = "map-web-token"


def client(kb, user=None):
    return TestClient(build_app(kb, TOKEN, user=user), base_url="http://127.0.0.1", headers={"x-acadus-token": TOKEN})


def test_a_map_concept_proposal_is_listed_and_approved_with_the_web_user_as_author(world):
    mine = world["mine"]
    trust = labels(world["hall"], "concept")["Trust calibration"]
    mappings.suggest(mine, "hall", provider=map_provider({"calibrated-trust": [(trust, "skos:exactMatch", 0.9)]}))
    c = client(mine, user="Carol@Example.org")
    [p] = [p for p in c.get("/api/proposals").json()["open"] if p["kind"] == "map-concept"]
    assert p["patch"]["subject_definition"] and p["evidence"][0]["upstream"] == "hall"
    res = c.post(f"/api/proposals/{p['id']}/approve", json={"note": "yes"}).json()
    assert res["status"] == "success"
    row = next(r for r in mapping_rows(mine) if r["subject_id"] == "calibrated-trust")
    assert row["author_id"] == "carol@example.org" and row["mapping_justification"] == "semapv:ManualMappingCuration"
    page = c.get("/api/get/calibrated-trust").json()
    assert page["mappings"][0]["words"] == "same as" and page["mappings"][0]["other"]["label"] == "Trust calibration"


def test_rejecting_through_the_web_files_nothing(world):
    mine = world["mine"]
    trust = labels(world["hall"], "concept")["Trust calibration"]
    mappings.suggest(mine, "hall", provider=map_provider({"calibrated-trust": [(trust, "skos:exactMatch", 0.9)]}))
    c = client(mine)
    [p] = [p for p in open_proposals(Store(mine)) if p["kind"] == "map-concept"]
    assert c.post(f"/api/proposals/{p['id']}/reject", json={}).json()["outcome"] == "rejected"
    assert [r["subject_id"] for r in mapping_rows(mine)] == ["human-ai-interaction"]


def test_a_remap_is_decided_with_a_choice_from_the_page(world):
    mine, hall = world["mine"], world["hall"]
    trust = labels(hall, "concept")["Trust calibration"]
    mappings.suggest(mine, "hall", provider=map_provider({"calibrated-trust": [(trust, "skos:exactMatch", 0.9)]}))
    from acadus_kb import apply
    [prop] = [p for p in open_proposals(Store(mine)) if p["kind"] == "map-concept"]
    apply.approve(mine, prop["id"])
    p = delete_trust_calibration(mine, hall)
    c = client(mine)
    bad = c.post(f"/api/proposals/{p['id']}/approve", json={})
    assert bad.status_code == 400 and "needs a choice" in bad.json()["error"]
    assert [x for x in open_proposals(Store(mine)) if x["id"] == p["id"]]
    ok = c.post(f"/api/proposals/{p['id']}/approve", json={"choice": {"target": "calibration-of-trust"}}).json()
    assert ok["status"] == "success"
    assert next(r for r in mapping_rows(mine) if r["subject_id"] == "calibrated-trust")["object_id"] == "calibration-of-trust"
