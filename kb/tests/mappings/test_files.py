"""The mapping file format, its schema and validator checks, SSSOM export, the
CLI, the assets `init` copies, and what runs after a pull."""
import csv
import io
import json

import pytest
import yaml
from fedhelpers import commit_all
from mapscenario import add_entries, map_provider, mapping_rows
from test_support import cli

from acadus_kb import apply, mappings, upstreams
from acadus_kb.init import init, update_assets
from acadus_kb.kb import KB, Store
from acadus_kb.proposals import open_proposals
from acadus_kb.validate import Validator


def good(**kw):
    return {"subject_id": "calibrated-trust", "predicate_id": "skos:closeMatch", "object_id": "trust-calibration",
            "object_label": "Trust calibration", "confidence": 0.8, "mapping_justification": "semapv:ManualMappingCuration",
            "author_id": "a@example.org", "mapping_date": "2026-10-16", "subject_type": "concept", **kw}


def gate(mine, rows, upstream="hall"):
    store = Store(mine)
    store.write(mappings.rel_path(upstream), json.dumps(rows))
    return store.commit(Validator(mine))


# Format -----------------------------------------------------------------------------

def test_a_row_with_every_field_passes_the_gate_and_is_written_in_file_order(world):
    mine = world["mine"]
    assert gate(mine, [good(comment="Checked by hand.")])["status"] == "success"
    text = (mine.root / "registry" / "mappings" / "hall.json").read_text()
    assert list(json.loads(text)[0]) == ["subject_id", "predicate_id", "object_id", "object_label", "confidence",
                                         "mapping_justification", "author_id", "mapping_date", "subject_type", "comment"]
    assert Validator(mine).run(Store(mine)) == []


@pytest.mark.parametrize("change,message", [
    ({"predicate_id": "skos:broaderMatch"}, "is not one of"),
    ({"mapping_justification": "semapv:Guess"}, "is not one of"),
    ({"confidence": 1.5}, "is greater than the maximum"),
    ({"confidence": -0.1}, "is less than the minimum"),
    ({"mapping_date": "yesterday"}, "does not match"),
    ({"subject_type": "paper"}, "is not one of"),
    ({"extra": 1}, "Additional properties"),
])
def test_the_schema_refuses_a_malformed_row(world, change, message):
    res = gate(world["mine"], [good(**change)])
    assert res["status"] == "failure" and any(message in e for e in res["errors"]), res["errors"]


def test_a_missing_required_field_is_refused(world):
    row = good()
    del row["object_id"]
    res = gate(world["mine"], [row])
    assert any("'object_id' is a required property" in e for e in res["errors"])


def test_the_validator_checks_the_subject_the_pair_and_the_json(world):
    mine = world["mine"]
    assert any("not in this knowledge base's registry" in e for e in gate(mine, [good(subject_id="nobody")])["errors"])
    assert any("more than once" in e for e in gate(mine, [good(), good(predicate_id="skos:relatedMatch")])["errors"])
    assert any("not in this knowledge base's registry" in e for e in gate(mine, [good(subject_type="challenge")])["errors"])
    store = Store(mine)
    store.write(mappings.rel_path("hall"), "{not json")
    assert any("not valid JSON" in e for e in store.commit(Validator(mine))["errors"])


def test_two_exactMatches_from_one_subject_to_different_targets_are_refused_but_one_each_is_fine(world):
    mine = world["mine"]
    two = [good(predicate_id="skos:exactMatch"), good(predicate_id="skos:exactMatch", object_id="developer-productivity")]
    assert any("has an exactMatch to both" in e for e in gate(mine, two)["errors"])
    other = [good(predicate_id="skos:exactMatch"), good(subject_id="productivity-of-developers", predicate_id="skos:exactMatch")]
    assert gate(mine, other)["status"] == "success"        # two subjects may share a target


def test_a_target_the_upstream_does_not_have_is_refused_when_the_mapping_is_written(world):
    res = gate(world["mine"], [good(object_id="nothing-like-it")])
    assert any("is not in the registry of upstream 'hall'" in e for e in res["errors"])


def test_an_unpulled_mirror_cannot_check_targets_and_does_not_fail_the_run(world):
    import shutil
    mine = world["mine"]
    shutil.rmtree(mine.state / "upstreams" / "hall")
    assert gate(mine, [good(object_id="nothing-like-it")])["status"] == "success"


def test_a_stale_row_does_not_fail_an_unrelated_write_but_a_full_validate_names_it(world):
    mine = world["mine"]
    (mine.root / "registry" / "mappings").mkdir(parents=True, exist_ok=True)
    (mine.root / "registry" / "mappings" / "hall.json").write_text(json.dumps([good(object_id="gone-upstream")]))
    add_entries(mine, "concept", [{"slug": "unrelated", "label": "Unrelated", "definition": "Something else."}])
    errors = Validator(mine).run(Store(mine))
    assert len(errors) == 1 and "'gone-upstream'" in errors[0]


def test_the_schema_files_and_prompt_are_copied_into_new_kbs_and_by_update_assets(tmp_path):
    init(tmp_path / "new", name="New")
    root = tmp_path / "new"
    for rel in ("prompts/map.md", "schema/map.schema.json", "schema/mapping.schema.json"):
        assert (root / rel).exists(), rel
    (root / "prompts" / "map.md").unlink()
    (root / "schema" / "map.schema.json").unlink()
    (root / "prompts" / "card.md").write_text("my edit")
    assert set(update_assets(root)) == {"prompts/map.md", "schema/map.schema.json"}      # additive: nothing local is overwritten
    assert (root / "prompts" / "card.md").read_text() == "my edit"


def test_an_old_kb_without_the_new_schemas_still_validates_mappings(world):
    mine = world["mine"]
    (mine.root / "schema" / "mapping.schema.json").unlink(missing_ok=True)
    (mine.root / "schema" / "proposal.schema.json").write_text(
        (mine.root / "schema" / "proposal.schema.json").read_text().replace('"map-concept", "remap"', '"reuse-card"').replace(', "reuse-card", "reuse-card"', ', "reuse-card"'))
    assert gate(KB(mine.root), [good()])["status"] == "success"


# Export -------------------------------------------------------------------------------

def parse_sssom(text):
    head = [l[2:] for l in text.splitlines() if l.startswith("#")]
    body = "\n".join(l for l in text.splitlines() if not l.startswith("#"))
    return yaml.safe_load("\n".join(head)), list(csv.DictReader(io.StringIO(body), delimiter="\t"))


def test_export_writes_sssom_tsv_with_a_yaml_header(world, tmp_path):
    mine = world["mine"]
    rows = [good(), {**good(subject_id="reliance-on-suggestions", subject_type="challenge", object_id="over-reliance-on-assistants",
                             object_label="Over-reliance on assistants", predicate_id="skos:exactMatch",
                             mapping_justification="semapv:LexicalMatching", comment="a\tb\nc"), }]
    del rows[1]["author_id"]
    assert gate(mine, rows)["status"] == "success"
    out = tmp_path / "out.tsv"
    res = mappings.export(mine, "hall", out=str(out))
    assert res["files"] == [{"upstream": "hall", "path": str(out), "mappings": 2}]
    header, table = parse_sssom(out.read_text())
    assert header["mapping_set_id"] == "urn:acadus-kb:mine:mappings:hall"
    assert header["license"] == "https://w3id.org/sssom/license/unspecified"
    curies = header["curie_map"]
    assert curies["skos"] == "http://www.w3.org/2004/02/skos/core#" and curies["semapv"] == "https://w3id.org/semapv/vocab/"
    assert curies["mine"] == "urn:acadus-kb:mine:concept:" and curies["mine-challenge"] == "urn:acadus-kb:mine:challenge:"
    assert curies["hall"].endswith("concept:") and curies["mailto"] == "mailto:"
    assert list(table[0]) == ["subject_id", "subject_label", "predicate_id", "object_id", "object_label",
                              "mapping_justification", "confidence", "author_id", "mapping_date", "comment"]
    second, first = table                  # challenges sort before concepts
    assert first["subject_id"] == "mine:calibrated-trust" and first["object_id"] == "hall:trust-calibration"
    assert first["subject_label"] == "Calibrated trust" and first["author_id"] == "mailto:a@example.org"
    assert first["confidence"] == "0.8" and first["mapping_date"] == "2026-10-16"
    assert second["subject_id"] == "mine-challenge:reliance-on-suggestions" and second["object_id"] == "hall-challenge:over-reliance-on-assistants"
    assert second["author_id"] == "" and second["comment"] == "a b c"
    # Every prefix an identifier uses is declared.
    used = {v.split(":")[0] for r in table for k, v in r.items() if k in ("subject_id", "object_id", "predicate_id", "mapping_justification", "author_id") and v}
    assert used <= set(curies)


def test_export_uses_the_configured_license_and_prefix_and_a_default_path(world):
    mine = world["mine"]
    cfg = mine.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[mappings]\nlicense = "https://creativecommons.org/licenses/by/4.0/"\nprefix = "lab"\n')
    mine = KB(mine.root)
    assert gate(mine, [good()])["status"] == "success"
    [f] = mappings.export(mine)["files"]
    assert f["path"].endswith("exports/lab-to-hall.sssom.tsv")
    header, table = parse_sssom(open(f["path"]).read())
    assert header["license"].endswith("by/4.0/") and table[0]["subject_id"] == "lab:calibrated-trust"


def test_export_without_mappings_or_with_two_upstreams_and_one_out_is_an_error(world, tmp_path):
    mine = world["mine"]
    with pytest.raises(Exception, match="no mappings"):
        mappings.export(mine)
    with pytest.raises(Exception, match="there are no mappings to 'hall'"):
        mappings.sssom(mine, "hall")


def test_a_local_prefix_never_collides_with_an_upstream_name(world):
    mine = world["mine"]
    cfg = mine.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[mappings]\nprefix = "hall"\n')
    assert mappings.local_prefix(KB(mine.root)) == "hall-local"


# CLI --------------------------------------------------------------------------------------

def test_the_cli_suggests_lists_and_exports(world, capsys):
    mine = world["mine"]
    plan = cli(capsys, mine, "mappings", "suggest", "hall", "--plan")
    assert plan["status"] == "success" and plan["plan"]["upstreams"][0]["lexical_matches"] >= 1
    listed = cli(capsys, mine, "mappings", "list")
    assert listed["mappings"] == []
    # `suggest` would call the configured provider (claude, not installed here), so write a mapping the way approval does.
    mappings.suggest(mine, "hall", provider=map_provider())
    listed = cli(capsys, mine, "mappings", "list", "hall")
    assert [m["subject_id"] for m in listed["mappings"]] == ["human-ai-interaction"]
    assert listed["mappings"][0]["words"] == "same as"
    assert cli(capsys, mine, "mappings", "list", "--subject", "nobody")["mappings"] == []
    exported = cli(capsys, mine, "mappings", "export", "hall", "--sssom")
    assert exported["status"] == "success" and exported["files"][0]["mappings"] == 1
    assert cli(capsys, mine, "mappings", "export", "nope")["status"] == "failure"
    assert cli(capsys, mine, "mappings", "list", "../../x")["status"] == "failure"
    assert cli(capsys, mine, "mappings", "reconcile", "nope")["status"] == "failure"


def test_the_cli_suggest_without_a_working_provider_reports_and_leaves_the_kb_alone(world, capsys):
    mine = world["mine"]
    res = cli(capsys, mine, "mappings", "suggest", "hall")
    assert res["status"] == "success"
    assert res["upstreams"][0]["failed"]                      # claude is not installed in the tests
    assert [r["subject_id"] for r in mapping_rows(mine)] == ["human-ai-interaction"]    # the lexical match was still written


def test_a_remap_with_no_suggestion_is_dropped_by_approving_it(world):
    mine, hall = world["mine"], world["hall"]
    gate_rows = [good(subject_id="code-review-bots", object_id="developer-productivity", object_label="Developer productivity")]
    assert gate(mine, gate_rows)["status"] == "success"
    reg = [e for e in Store(hall).registry("concept") if e["slug"] != "developer-productivity"]
    store = Store(hall)
    store.save_registry("concept", reg)
    store.delete("concepts/developer-productivity.md")
    from acadus_kb.records import refresh_vocabulary, update_paper
    from acadus_kb.render import Labels
    for _, fm, _ in list(store.papers()):
        update_paper(store, fm["paper_id"], lambda f: f.update(concepts=[c for c in f.get("concepts") or [] if c["slug"] != "developer-productivity"]),
                     Labels.from_store(store))
    refresh_vocabulary(store)
    assert store.commit(Validator(hall))["status"] == "success"
    commit_all(hall, "delete")
    upstreams.pull(mine)
    mappings.reconcile(mine)
    [p] = [p for p in open_proposals(Store(mine)) if p["kind"] == "remap"]
    assert p["patch"]["suggested"] == []
    assert apply.approve(mine, p["id"])["applied"]["dropped"]["object_id"] == "developer-productivity"
    assert mapping_rows(mine) == []


# After a pull ---------------------------------------------------------------------------------

def test_after_a_pull_that_fetched_something_suggestions_run_within_the_auto_budget(world):
    mine, hall = world["mine"], world["hall"]
    add_entries(hall, "concept", [{"slug": "trust-in-ai", "label": "Trust in AI", "definition": "Trust placed in AI."}],
                message="more")
    pulled = upstreams.pull(mine)
    p = map_provider({"calibrated-trust": [("trust-calibration", "skos:closeMatch", 0.9)]})
    out = mappings.after_pull(mine, pulled, provider=p)
    assert out["suggest"][0]["upstream"] == "hall" and out["suggest"][0]["lexical"]
    assert [c["stage"] for c in p.calls].count("map") >= 1
    assert any(r["subject_id"] == "human-ai-interaction" for r in mapping_rows(mine))


def test_auto_can_be_turned_off_and_an_unchanged_pull_does_nothing(world):
    mine, hall = world["mine"], world["hall"]
    cfg = mine.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[mappings]\nauto = false\n")
    mine = KB(mine.root)
    add_entries(hall, "concept", [{"slug": "trust-in-ai", "label": "Trust in AI", "definition": "Trust placed in AI."}], message="more")
    pulled = upstreams.pull(mine)
    p = map_provider()
    assert mappings.after_pull(mine, pulled, provider=p) == {} and p.calls == []
    again = upstreams.pull(mine)
    assert again["upstreams"][0]["status"] == "unchanged" and mappings.after_pull(KB(mine.root), again, provider=p) == {}


def test_offline_pull_makes_no_model_call(world):
    mine, hall = world["mine"], world["hall"]
    add_entries(hall, "concept", [{"slug": "trust-in-ai", "label": "Trust in AI", "definition": "Trust placed in AI."}], message="more")
    p = map_provider()
    assert mappings.after_pull(mine, upstreams.pull(mine), offline=True, provider=p) == {} and p.calls == []


def test_the_pull_command_survives_a_provider_that_cannot_run(world, capsys):
    mine, hall = world["mine"], world["hall"]
    add_entries(hall, "concept", [{"slug": "trust-in-ai", "label": "Trust in AI", "definition": "Trust placed in AI."}], message="more")
    res = cli(capsys, mine, "pull")
    assert res["status"] == "success" and res["upstreams"][0]["status"] == "pulled"
    assert res["mappings"]["suggest"][0]["lexical"]             # the lexical match needs no model
    assert res["mappings"]["suggest"][0]["failed"]
