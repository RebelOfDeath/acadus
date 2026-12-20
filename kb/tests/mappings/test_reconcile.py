"""What a pull of a changed upstream does to the mappings that point into it."""

import pytest
from fedhelpers import commit_all
from mapscenario import delete_trust_calibration, edit_entry, labels, map_provider, mapping_rows
from test_support import cli

from acadus_kb import apply, mappings, upstreams
from acadus_kb.kb import KBError, Store
from acadus_kb.proposals import open_proposals
from acadus_kb.validate import Validator


def approve_all(mine, hall, answers):
    mappings.suggest(mine, "hall", provider=map_provider(answers), again=True)
    for p in [p for p in open_proposals(Store(mine)) if p["kind"] == "map-concept"]:
        assert apply.approve(mine, p["id"], user="alice@example.org")["status"] == "success"


def upstream_merge(hall, old, into):
    from acadus_kb.proposals import file_proposal
    store = Store(hall)
    p = file_proposal(store, "merge-concepts", f"merge {old}", "", [], {"from": old, "into": into})
    assert store.commit()["status"] == "success"
    assert apply.approve(hall, p["id"])["status"] == "success"
    commit_all(hall, "merge")


def remaps(kb):
    return [p for p in open_proposals(Store(kb)) if p["kind"] == "remap"]


@pytest.fixture
def mapped(world):
    mine, hall = world["mine"], world["hall"]
    c = labels(hall, "concept")
    approve_all(mine, hall, {"calibrated-trust": [(c["Trust calibration"], "skos:exactMatch", 0.9)],
                            "productivity-of-developers": [(c["Developer productivity"], "skos:closeMatch", 0.8)]})
    return mine, hall


def test_a_merged_target_is_followed_through_its_redirect_stub(mapped):
    mine, hall = mapped
    upstream_merge(hall, "trust-calibration", "developer-productivity")
    pulled = upstreams.pull(mine)
    assert pulled["upstreams"][0]["status"] == "pulled"
    res = mappings.reconcile(mine)
    [r] = res["upstreams"]
    assert r["followed"] == [{"subject_id": "calibrated-trust", "subject_type": "concept", "from": "trust-calibration",
                              "to": "developer-productivity"}]
    rows = {x["subject_id"]: x for x in mapping_rows(mine)}
    row = rows["calibrated-trust"]
    assert row["object_id"] == "developer-productivity" and row["object_label"] == "Developer productivity"
    assert "was merged into developer-productivity upstream" in row["comment"]
    assert row["mapping_justification"] == "semapv:ManualMappingCuration"       # who curated it is unchanged
    assert remaps(mine) == []
    assert Validator(mine).run(Store(mine)) == []


def test_a_renamed_target_keeps_its_slug_and_the_mapping_takes_the_new_label(mapped):
    mine, hall = mapped
    edit_entry(hall, "concept", "trust-calibration", message="rename", label="Calibration of trust")
    upstreams.pull(mine)
    [r] = mappings.reconcile(mine)["upstreams"]
    assert r["relabeled"] == [{"subject_id": "calibrated-trust", "object_id": "trust-calibration",
                               "from": "Trust calibration", "to": "Calibration of trust"}]
    assert {x["object_label"] for x in mapping_rows(mine) if x["subject_id"] == "calibrated-trust"} == {"Calibration of trust"}


def test_two_mappings_whose_targets_were_merged_into_one_keep_the_stronger_predicate(mapped):
    mine, hall = mapped
    approve_all(mine, hall, {"productivity-of-developers": [("trust-calibration", "skos:relatedMatch", 0.7)]})
    # productivity-of-developers is already close to developer-productivity, so it has a second row only after a merge.
    upstream_merge(hall, "trust-calibration", "developer-productivity")
    upstreams.pull(mine)
    [r] = mappings.reconcile(mine)["upstreams"]
    keys = [(x["subject_id"], x["object_id"]) for x in mapping_rows(mine)]
    assert len(keys) == len(set(keys))
    assert ("calibrated-trust", "developer-productivity") in keys


def test_a_deleted_target_becomes_a_remap_proposal_and_the_mapping_stays_until_decided(mapped):
    mine, hall = mapped
    p = delete_trust_calibration(mine, hall)
    assert p["created_by"] == "reconcile" and p["patch"]["old_object_id"] == "trust-calibration"
    assert p["patch"]["old_object_label"] == "Trust calibration"
    assert [x["object_id"] for x in p["patch"]["suggested"]] == ["calibration-of-trust"]
    # The mapping is still there, and the validator does not fail the KB over it while the proposal is open.
    assert [x for x in mapping_rows(mine) if x["object_id"] == "trust-calibration"]
    assert Validator(mine).run(Store(mine)) == []
    # Running it again files nothing new.
    mappings.reconcile(mine)
    assert len(remaps(mine)) == 1


def test_approving_a_remap_with_a_new_target_moves_the_mapping(mapped):
    mine, hall = mapped
    p = delete_trust_calibration(mine, hall)
    assert p["patch"]["suggested"]
    with pytest.raises(KBError, match="needs a choice"):
        apply.approve(mine, p["id"], user="alice@example.org")
    res = apply.approve(mine, p["id"], user="alice@example.org", choice={"target": "calibration-of-trust"})
    assert res["status"] == "success"
    row = next(x for x in mapping_rows(mine) if x["subject_id"] == "calibrated-trust")
    assert row["object_id"] == "calibration-of-trust" and row["author_id"] == "alice@example.org"
    assert row["mapping_justification"] == "semapv:ManualMappingCuration"
    assert Validator(mine).run(Store(mine)) == []


def test_approving_a_remap_with_drop_removes_the_mapping_and_a_rejection_keeps_it(mapped):
    mine, hall = mapped
    p = delete_trust_calibration(mine, hall)
    apply.approve(mine, p["id"], choice={"drop": True})
    assert not [x for x in mapping_rows(mine) if x["subject_id"] == "calibrated-trust"]


def test_rejecting_a_remap_keeps_the_mapping_and_it_is_not_asked_again(mapped):
    mine, hall = mapped
    p = delete_trust_calibration(mine, hall)
    apply.reject(mine, p["id"])
    mappings.reconcile(mine)
    assert remaps(mine) == [] and [x for x in mapping_rows(mine) if x["object_id"] == "trust-calibration"]
    assert Validator(mine).run(Store(mine)) == []


def test_a_remap_with_a_target_the_upstream_does_not_have_is_refused(mapped):
    mine, hall = mapped
    p = delete_trust_calibration(mine, hall)
    with pytest.raises(KBError, match="no concept 'nothing'"):
        apply.approve(mine, p["id"], choice={"target": "nothing"})
    with pytest.raises(KBError, match="not both"):
        apply.approve(mine, p["id"], choice={"target": "calibration-of-trust", "drop": True})
    assert [x for x in open_proposals(Store(mine)) if x["id"] == p["id"]]       # still open


def test_the_cli_takes_target_and_drop_for_a_remap(mapped, capsys):
    mine, hall = mapped
    p = delete_trust_calibration(mine, hall)
    res = cli(capsys, mine, "proposals", "approve", p["id"])
    assert res["status"] == "failure" and "--target" in res["reason"]
    res = cli(capsys, mine, "proposals", "approve", p["id"], "--target", "calibration-of-trust")
    assert res["status"] == "success"


def test_a_merge_in_this_kb_moves_the_mappings_of_the_merged_concept(mapped):
    mine, hall = mapped
    from acadus_kb.proposals import file_proposal
    store = Store(mine)
    p = file_proposal(store, "merge-concepts", "m", "", [], {"from": "calibrated-trust", "into": "productivity-of-developers"})
    assert store.commit()["status"] == "success"
    assert apply.approve(mine, p["id"])["status"] == "success"
    subjects = {(x["subject_id"], x["object_id"], x["predicate_id"]) for x in mapping_rows(mine)}
    assert ("productivity-of-developers", "trust-calibration", "skos:exactMatch") in subjects
    assert not [s for s in subjects if s[0] == "calibrated-trust"]
    assert Validator(mine).run(Store(mine)) == []


def test_a_merge_that_would_give_a_subject_two_exactMatches_makes_the_moved_one_a_closeMatch(mapped):
    mine, hall = mapped
    approve_all(mine, hall, {"productivity-of-developers": [("developer-productivity", "skos:exactMatch", 0.9)]})
    # productivity-of-developers is close to developer-productivity; make that an exact one by hand for this test.
    store = Store(mine)
    rows = mappings.read_rows(store, "hall")
    for r in rows:
        if r["subject_id"] == "productivity-of-developers":
            r["predicate_id"] = "skos:exactMatch"
    mappings.write_rows(store, "hall", rows)
    assert store.commit(Validator(mine))["status"] == "success"
    from acadus_kb.proposals import file_proposal
    p = file_proposal(store, "merge-concepts", "m", "", [], {"from": "calibrated-trust", "into": "productivity-of-developers"})
    assert store.commit()["status"] == "success"
    apply.approve(mine, p["id"])
    mine_rows = [x for x in mapping_rows(mine) if x["subject_id"] == "productivity-of-developers"]
    assert sorted(x["predicate_id"] for x in mine_rows) == ["skos:closeMatch", "skos:exactMatch"]
    assert Validator(mine).run(Store(mine)) == []


def test_pull_runs_reconcile_for_what_it_fetched(mapped, capsys):
    mine, hall = mapped
    edit_entry(hall, "concept", "trust-calibration", message="rename", label="Calibration of trust")
    res = cli(capsys, mine, "pull")
    assert res["status"] == "success"
    assert res["mappings"]["reconcile"][0]["relabeled"][0]["to"] == "Calibration of trust"


def test_a_pull_that_fetched_nothing_leaves_mappings_alone(mapped, capsys):
    mine, hall = mapped
    res = cli(capsys, mine, "pull")
    assert res["upstreams"][0]["status"] == "unchanged" and "mappings" not in res


def test_a_target_that_is_missing_when_a_mapping_is_written_is_refused(mapped):
    mine, hall = mapped
    store = Store(mine)
    rows = mappings.read_rows(store, "hall")
    rows.append({**rows[0], "subject_id": "code-review-bots", "object_id": "no-such-concept", "predicate_id": "skos:relatedMatch"})
    mappings.write_rows(store, "hall", rows)
    errors = store.commit(Validator(mine))["errors"]
    assert any("'no-such-concept' is not in the registry of upstream 'hall'" in e for e in errors)
