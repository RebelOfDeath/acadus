"""`mappings suggest`: lexical matches are written, the model's matches become
proposals, shared papers are evidence, a rerun costs nothing, and a rejection
holds until the evidence changes."""
import json

import pytest
from mapscenario import add_entries, edit_entry, labels, map_provider, mapping_rows

from acadus_kb import apply, mappings, upstreams
from acadus_kb.kb import KBError, Store
from acadus_kb.llm import CODE_VERSIONS, STAGE_MODEL, stage_version
from acadus_kb.proposals import open_proposals, resolved_proposals


def stages(p):
    return [c["stage"] for c in p.calls]


def proposals(kb, kind="map-concept"):
    return [p for p in open_proposals(Store(kb)) if p["kind"] == kind]


def test_a_label_in_both_vocabularies_becomes_an_exactMatch_without_a_model_call(world):
    mine = world["mine"]
    p = map_provider()
    res = mappings.suggest(mine, "hall", provider=p)
    assert res["status"] == "success"
    [row] = [r for r in mapping_rows(mine) if r["subject_id"] == "human-ai-interaction"]
    assert row == {"subject_id": "human-ai-interaction", "predicate_id": "skos:exactMatch", "object_id": "human-ai-interaction",
                   "object_label": "Human-AI interaction", "confidence": 1.0, "mapping_justification": "semapv:LexicalMatching",
                   "mapping_date": row["mapping_date"], "subject_type": "concept"}
    assert "author_id" not in row


def test_the_model_is_called_once_per_batch_and_each_match_becomes_a_proposal(world):
    mine = world["mine"]
    hall_concepts = labels(world["hall"], "concept")
    trust = hall_concepts["Trust calibration"]
    p = map_provider({"calibrated-trust": [(trust, "skos:exactMatch", 0.9)]})
    res = mappings.suggest(mine, "hall", provider=p)
    assert stages(p).count("map") == 2          # one batch of concepts, one of challenges
    [prop] = proposals(mine)
    assert prop["created_by"] == "map"
    assert prop["patch"]["predicate_id"] == "skos:exactMatch" and prop["patch"]["object_id"] == trust
    assert prop["patch"]["confidence"] == 0.9
    assert prop["patch"]["mapping_justification"] == "semapv:SemanticSimilarityThresholdMatching"
    assert prop["patch"]["subject_definition"] and prop["patch"]["object_definition"]
    assert res["upstreams"][0]["proposals"] == [prop["id"]]
    assert not [r for r in mapping_rows(mine) if r["subject_id"] == "calibrated-trust"]     # nothing written until approved


def test_the_same_work_linked_to_both_entries_is_reported_in_the_prompt_and_the_proposal(world):
    mine, hall = world["mine"], world["hall"]
    trust = labels(hall, "concept")["Trust calibration"]
    p = map_provider({"calibrated-trust": [(trust, "skos:exactMatch", 0.9)]})
    mappings.suggest(mine, "hall", provider=p)
    [call] = [c for c in p.calls if c["stage"] == "map" and "calibrated-trust" in c["user_text"]]
    pack = json.loads(call["user_text"])
    entry = next(e for e in pack["entries"] if e["key"] == "calibrated-trust")
    cand = next(c for c in entry["candidates"] if c["object"] == trust)
    assert cand["shared_paper_count"] == 1
    assert [w["title"] for w in cand["shared_papers"]] == ["Trust Calibration in Code Assistants"]
    other = next(c for c in entry["candidates"] if c["object"] != trust)
    assert other["shared_paper_count"] == 0
    [prop] = proposals(mine)
    [ev] = prop["evidence"]
    assert ev["upstream"] == "hall" and ev["upstream_paper_id"] and ev["quote"]
    assert prop["patch"]["shared_papers"] == 1
    assert "linked to both" in prop["rationale"]


def test_the_stage_uses_the_light_model_and_a_version_of_its_own(world, kb):
    mine = world["mine"]
    p = map_provider()
    mappings.suggest(mine, "hall", provider=p)
    calls = [c for c in p.calls if c["stage"] == "map"]
    assert calls and {c["model"] for c in calls} == {mine.config.get("provider.model_light")}
    assert {c["effort"] for c in calls} == {mine.config.get("provider.effort_light")}
    assert STAGE_MODEL["map"] == ("model_light", "effort_light") and CODE_VERSIONS["map"] == "1"
    assert stage_version(mine, "map").startswith("map-")


def test_no_more_than_thirty_entries_go_in_a_batch_and_eight_candidates_with_each(world):
    mine = world["mine"]
    add_entries(mine, "concept", [{"slug": f"trust-calibration-variant-{i}", "label": f"Trust calibration variant {i}",
                                   "definition": f"A variant {i}."} for i in range(65)])
    plan = mappings.suggest(mine, "hall", plan=True)["plan"]["upstreams"][0]
    assert plan["model_entries"] >= 65 + 1 and plan["model_calls"] >= 3
    p = map_provider()
    mappings.suggest(mine, "hall", provider=p)
    sizes = [len(json.loads(c["user_text"])["entries"]) for c in p.calls if c["stage"] == "map"]
    assert max(sizes) == 30 and sum(sizes) == plan["model_entries"]
    for c in p.calls:
        for e in json.loads(c["user_text"])["entries"]:
            assert len(e["candidates"]) <= 8


def test_plan_shows_the_cost_without_calling_the_model_or_writing(world):
    mine = world["mine"]
    before = sorted(p.name for p in (mine.root / "registry").rglob("*") if p.is_file())
    res = mappings.suggest(mine, "hall", plan=True)
    plan = res["plan"]
    [u] = plan["upstreams"]
    assert u["lexical_matches"] >= 1 and u["model_entries"] >= 2 and u["model_calls"] == 2
    assert plan["estimated_cost_usd"] > 0 and u["estimated_cost_usd"] == plan["estimated_cost_usd"]
    assert before == sorted(p.name for p in (mine.root / "registry").rglob("*") if p.is_file())
    assert proposals(mine) == []


def test_budget_caps_the_run(world):
    mine = world["mine"]
    p = map_provider()
    res = mappings.suggest(mine, "hall", provider=p, budget_usd=0.0001)
    assert res["upstreams"][0]["calls"] == 0 and "budget" in res["upstreams"][0]["failed"]
    assert "map" not in stages(p)


def test_a_second_run_with_nothing_changed_makes_no_call(world):
    mine = world["mine"]
    trust = labels(world["hall"], "concept")["Trust calibration"]
    p = map_provider({"calibrated-trust": [(trust, "skos:exactMatch", 0.9)]})
    mappings.suggest(mine, "hall", provider=p)
    n = len(p.calls)
    res = mappings.suggest(mine, "hall", provider=p)
    assert len(p.calls) == n and res["upstreams"][0]["skipped"]["already_asked"] >= 2
    again = mappings.suggest(mine, "hall", provider=p, again=True)
    assert len(p.calls) > n and len(proposals(mine)) == 1       # asked again; the open proposal is not duplicated
    assert again["status"] == "success"


def test_matches_the_code_cannot_use_are_dropped(world):
    mine = world["mine"]
    trust = labels(world["hall"], "concept")["Trust calibration"]
    prod = labels(world["hall"], "concept")["Developer productivity"]

    def respond(pack):
        out = []
        for e in pack["entries"]:
            matches = []
            if e["key"] == "calibrated-trust":
                matches = [
                    {"object": "not-in-the-pack", "predicate": "skos:exactMatch", "confidence": 0.99, "reason": "invented"},
                    {"object": trust, "predicate": "skos:exactMatch", "confidence": 0.9, "reason": "good"},
                    {"object": prod, "predicate": "skos:exactMatch", "confidence": 0.9, "reason": "a second exactMatch"},
                    {"object": "human-ai-interaction", "predicate": "skos:broadMatch", "confidence": 0.2, "reason": "weak"},
                ]
            out.append({"key": e["key"], "matches": matches})
        out.append({"key": "never-asked", "matches": []})
        return {"decisions": out}
    from helpers import FakeModel
    from acadus_kb.providers.scripted import ScriptedProvider
    res = mappings.suggest(mine, "hall", provider=ScriptedProvider(FakeModel({}, mapper=respond)))
    [prop] = proposals(mine)
    assert prop["patch"]["object_id"] == trust
    assert res["upstreams"][0]["dropped_answers"] >= 4


def test_approving_writes_the_mapping_as_a_manual_curation_by_the_approver(world):
    mine = world["mine"]
    trust = labels(world["hall"], "concept")["Trust calibration"]
    mappings.suggest(mine, "hall", provider=map_provider({"calibrated-trust": [(trust, "skos:closeMatch", 0.8)]}))
    [prop] = proposals(mine)
    res = apply.approve(mine, prop["id"], user="alice@example.org")
    assert res["status"] == "success"
    [row] = [r for r in mapping_rows(mine) if r["subject_id"] == "calibrated-trust"]
    assert row["predicate_id"] == "skos:closeMatch" and row["object_id"] == trust
    assert row["mapping_justification"] == "semapv:ManualMappingCuration"
    assert row["author_id"] == "alice@example.org" and row["confidence"] == 0.8
    assert row["object_label"] == "Trust calibration" and row["subject_type"] == "concept"
    assert [p["id"] for p in resolved_proposals(Store(mine))] and not proposals(mine)


def test_approving_through_the_cli_records_the_user_option(world, capsys):
    from test_support import cli
    mine = world["mine"]
    trust = labels(world["hall"], "concept")["Trust calibration"]
    mappings.suggest(mine, "hall", provider=map_provider({"calibrated-trust": [(trust, "skos:exactMatch", 0.8)]}))
    [prop] = proposals(mine)
    res = cli(capsys, mine, "proposals", "approve", prop["id"], "--user", "Bob@Example.org")
    assert res["status"] == "success"
    assert [r for r in mapping_rows(mine) if r["subject_id"] == "calibrated-trust"][0]["author_id"] == "bob@example.org"


def test_a_rejected_proposal_is_not_filed_again_from_the_same_evidence(world):
    mine, hall = world["mine"], world["hall"]
    trust = labels(hall, "concept")["Trust calibration"]
    p = map_provider({"calibrated-trust": [(trust, "skos:exactMatch", 0.9)]})
    mappings.suggest(mine, "hall", provider=p)
    [prop] = proposals(mine)
    apply.reject(mine, prop["id"], note="no")
    mappings.suggest(mine, "hall", provider=p, again=True)
    assert proposals(mine) == []
    # A different predicate for the same pair and evidence is not new evidence either.
    mappings.suggest(mine, "hall", provider=map_provider({"calibrated-trust": [(trust, "skos:closeMatch", 0.9)]}), again=True)
    assert proposals(mine) == []


def test_a_rejected_proposal_comes_back_when_the_evidence_changes(world):
    mine, hall = world["mine"], world["hall"]
    trust = labels(hall, "concept")["Trust calibration"]
    p = map_provider({"calibrated-trust": [(trust, "skos:exactMatch", 0.9)]})
    mappings.suggest(mine, "hall", provider=p)
    apply.reject(mine, proposals(mine)[0]["id"])
    # Upstream rewrites its definition and the next pull brings it.
    edit_entry(hall, "concept", trust, message="new definition",
               definition="A new definition that says something else about reliance.")
    assert upstreams.pull(mine)["upstreams"][0]["status"] == "pulled"
    mappings.suggest(mine, "hall", provider=p, again=True)
    [prop] = proposals(mine)
    assert prop["patch"]["object_id"] == trust


def test_two_local_concepts_may_map_to_one_upstream_concept_but_a_subject_keeps_one_exactMatch(world):
    mine = world["mine"]
    hall = labels(world["hall"], "concept")
    trust = hall["Trust calibration"]
    add_entries(mine, "concept", [{"slug": "trust-in-assistants", "label": "Trust in assistants", "definition": "People trusting AI assistants."}])
    for subject, predicate in (("calibrated-trust", "skos:closeMatch"), ("trust-in-assistants", "skos:broadMatch")):
        mappings.suggest(mine, "hall", provider=map_provider({subject: [(trust, predicate, 0.9)]}), again=True)
        [p] = [p for p in proposals(mine) if p["patch"]["subject_id"] == subject]
        assert apply.approve(mine, p["id"])["status"] == "success"
    assert {r["subject_id"] for r in mapping_rows(mine) if r["object_id"] == trust} == {"calibrated-trust", "trust-in-assistants"}
    # A second exactMatch from one subject is refused when it is written by hand, ...
    from acadus_kb.validate import Validator
    store = Store(mine)
    rows = mappings.read_rows(store, "hall")
    base = next(r for r in rows if r["subject_id"] == "human-ai-interaction")
    rows.append({**base, "object_id": hall["Developer productivity"], "object_label": "Developer productivity"})
    mappings.write_rows(store, "hall", rows)
    errors = store.commit(Validator(mine))["errors"]
    assert any("has an exactMatch to both" in e for e in errors)


def test_an_exactMatch_proposal_for_a_subject_that_already_has_one_is_obsolete(world):
    mine = world["mine"]
    hall = labels(world["hall"], "concept")
    mappings.suggest(mine, "hall", provider=map_provider({"human-ai-interaction": [(hall["Trust calibration"], "skos:exactMatch", 0.9)]}),
                     again=True)
    # The root is mapped lexically already, so the model is never asked about it.
    assert [p for p in proposals(mine) if p["patch"]["subject_id"] == "human-ai-interaction"] == []


def test_a_local_alias_equal_to_an_upstream_label_is_a_lexical_match(world):
    mine = world["mine"]
    edit_entry(mine, "concept", "code-review-bots", aliases=["Developer productivity"])
    mappings.suggest(mine, "hall", provider=map_provider())
    [row] = [r for r in mapping_rows(mine) if r["subject_id"] == "code-review-bots"]
    assert row["object_id"] == "developer-productivity" and row["mapping_justification"] == "semapv:LexicalMatching"


def test_a_label_match_beats_an_alias_match_on_another_entry(world):
    mine, hall = world["mine"], world["hall"]
    add_entries(hall, "concept", [{"slug": "trust-in-ai", "label": "Trust in AI", "aliases": ["Human-AI interaction"],
                                  "definition": "Trust people place in AI."}], message="alias clash")
    upstreams.pull(mine)
    p = map_provider()
    mappings.suggest(mine, "hall", provider=p)
    # The root's label equals one entry's label and another entry's alias; the label match wins, so there is one exactMatch.
    rows = [r for r in mapping_rows(mine) if r["subject_id"] == "human-ai-interaction"]
    assert [r["object_id"] for r in rows] == ["human-ai-interaction"]


def test_challenges_are_mapped_the_same_way(world):
    mine, hall = world["mine"], world["hall"]
    over = labels(hall, "challenge")["Over-reliance on assistants"]
    p = map_provider({"reliance-on-suggestions": [(over, "skos:closeMatch", 0.85)]})
    mappings.suggest(mine, "hall", provider=p)
    [prop] = [x for x in proposals(mine) if x["patch"]["subject_type"] == "challenge"]
    assert prop["patch"]["object_id"] == over and prop["evidence"]
    apply.approve(mine, prop["id"], user="alice@example.org")
    [row] = [r for r in mapping_rows(mine) if r["subject_type"] == "challenge"]
    assert row["subject_id"] == "reliance-on-suggestions" and row["object_id"] == over
    # A concept is never offered as the target of a challenge.
    packs = [json.loads(c["user_text"]) for c in p.calls if c["stage"] == "map"]
    assert {pk["kind"] for pk in packs} == {"concept", "challenge"}


def test_an_unpulled_or_unknown_upstream_is_an_error(world, tmp_path):
    mine = world["mine"]
    with pytest.raises(KBError, match="no upstream named"):
        mappings.suggest(mine, "nope", plan=True)
    import shutil
    shutil.rmtree(mine.state / "upstreams" / "hall")
    with pytest.raises(KBError, match="not been pulled"):
        mappings.suggest(mine, "hall", plan=True)


def test_a_kb_without_upstreams_has_nothing_to_map(kb):
    with pytest.raises(KBError, match="no \\[\\[upstreams\\]\\]"):
        mappings.suggest(kb, None, plan=True)


def test_without_a_name_an_unpulled_upstream_is_skipped_and_with_one_it_is_an_error(world, tmp_path):
    from fedhelpers import subscribe
    mine = subscribe(world["mine"], {"name": "later", "path": str(tmp_path / "hall")})
    plan = mappings.suggest(mine, None, plan=True)["plan"]["upstreams"]
    assert [u["upstream"] for u in plan] == ["hall", "later"] and "not been pulled" in plan[1]["skipped"]
    res = mappings.suggest(mine, None, provider=map_provider())
    assert res["upstreams"][1]["failed"] and res["upstreams"][0]["lexical"]
    with pytest.raises(KBError, match="not been pulled"):
        mappings.suggest(mine, "later", plan=True)


def test_a_provider_that_cannot_start_still_leaves_the_lexical_matches(world, monkeypatch):
    mine = world["mine"]
    from acadus_kb import providers

    def boom(kb):
        raise KBError("no key for the provider")
    monkeypatch.setattr(providers, "get_provider", boom)
    res = mappings.suggest(mine, "hall")
    assert res["upstreams"][0]["failed"] == "no key for the provider" and res["upstreams"][0]["calls"] == 0
    assert [r["subject_id"] for r in mapping_rows(mine)] == ["human-ai-interaction"]
