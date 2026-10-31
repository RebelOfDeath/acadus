"""`acadus-run/2` exports next to `acadus-run/1` (src/acadus_kb/ideation/results.py). The positive exports are the
`expect.export` of acadus-exp's cases (tests/data/run-format-2-exports.json, with its source and commit noted in the
file), so these tests do not need a sibling checkout. No test here calls a model."""
import copy
import json
from pathlib import Path

import pytest

from acadus_kb import kbid
from acadus_kb.ideation import results
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.validate import Validator

DATA = Path(__file__).parent / "data"
EXPORTS = json.loads((DATA / "run-format-2-exports.json").read_text(encoding="utf-8"))["exports"]
ME = "roham@example.org"
V2_ONLY = ("runner", "state", "experiment_id", "environment_identity", "target", "params", "seed")


@pytest.fixture(autouse=True)
def _acting_user(monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)


@pytest.fixture
def ikb(golden_kb, run, monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


@pytest.fixture
def idea(ikb, run):
    res = run("ideation", "new", "--type", "hypothesis", "--title", "Trust calibration probe",
              "--statement", "Visible uncertainty improves trust calibration.")
    assert res["status"] == "success", res
    return res["idea"]["id"]


def write(tmp_path, export, name="run.json"):
    path = tmp_path / name
    path.write_text(json.dumps(export), encoding="utf-8")
    return path


def fixture_export(name, idea, **run_changes):
    data = copy.deepcopy(EXPORTS[name])
    data["tests"] = [{"idea": idea, "version": 1}]
    data["run"].update(run_changes)
    return data


def add(run, idea, *paths, flags=()):
    return run("ideation", "result", "add", "--tests", f"{idea}@1", "--outcome", "supports", "--statement",
               "The runs agree with the idea.", *[x for p in paths for x in ("--run", str(p))], *flags)


def stored_run(ikb, res):
    fm, _ = results.load(Store(ikb), res["result"]["id"])
    return fm["runs"]


def errors(kb):
    return Validator(kb).run(Store(kb))


# The packaged schema ------------------------------------------------------------------------

def test_the_v2_schema_is_a_copy_that_names_its_source_and_is_copied_into_the_kb(ikb):
    text = (Path(results.__file__).parent / "schema" / "run-export-2.schema.json").read_text(encoding="utf-8")
    schema = json.loads(text)
    assert schema["$id"] == "acadus-run-2.schema.json" and schema["properties"]["format"] == {"const": "acadus-run/2"}
    assert "acadus-exp" in schema["$comment"] and "bcba9de57e4b11017d477c3c472ff0deb496f1f7" in schema["$comment"]
    assert (ikb.root / "schema" / "ideation" / "run-export-2.schema.json").exists()
    assert (ikb.root / "schema" / "ideation" / "run-export.schema.json").exists()


# Every positive export of acadus-exp ---------------------------------------------------------

@pytest.mark.parametrize("name", sorted(EXPORTS))
def test_every_positive_export_is_recorded_and_the_entry_is_asserted(name, ikb, idea, run, tmp_path):
    export = fixture_export(name, idea)
    failed = export["run"]["exit_code"] != 0
    res = add(run, idea, write(tmp_path, export), flags=["--allow-failed-runs"] if failed else [])
    assert res["status"] == "success", res
    (entry,) = stored_run(ikb, res)
    r, fp, src = export["run"], export["fingerprint"], export
    assert entry["ref"] == f"acadus:{src['project']}/{src['producer']['id']}/{r['run_id']}"
    assert entry["runner"] == r["runner"] and entry["state"] == r["state"]
    for key in ("experiment_id", "seed", "params", "environment_identity", "target"):   # target: name and kinds only
        assert entry.get(key) == (r.get(key) or None), key
    assert entry["fingerprint"]["inputs_hash"] == fp["inputsHash"]
    assert entry["fingerprint"]["produced_at_commit"] == fp["producedAtCommit"]
    assert entry["fingerprint"]["produced_dirty"] == fp["producedDirty"]
    assert entry["fingerprint"].get("fingerprint_version") == fp.get("fingerprintVersion")
    assert entry["fingerprint"].get("patch_hash") == fp.get("patchHash")
    assert ("patch_hash" in entry["fingerprint"]) == ("patchHash" in fp)
    assert entry.get("failed", False) == failed and entry["exit_code"] == r["exit_code"]
    assert entry.get("in_git", True) == r["in_git"]
    assert not any(k in json.dumps(entry) for k in ("alias", "partition", "image\":", "details"))
    assert errors(ikb) == []
    shown = run("ideation", "result", "show", res["result"]["id"])
    assert shown["status"] == "success" and shown["runs"][0].get("environment_identity") == r.get("environment_identity")
    if r.get("environment_identity"):
        assert r["environment_identity"]["identity"] in (ikb.root / "results" / f"{res['result']['id']}.md").read_text(encoding="utf-8")
    if failed:
        assert res["status_proposal"] is None


def test_a_failed_v2_run_is_refused_unless_allowed(ikb, idea, run, tmp_path):
    res = add(run, idea, write(tmp_path, fixture_export("v2-failed", idea)))
    assert res["status"] == "failure" and "exited with code 1" in res["reason"]


def test_the_dirty_run_keeps_its_patch_hash_and_the_note_says_what_it_identifies(ikb, idea, run, tmp_path):
    res = add(run, idea, write(tmp_path, fixture_export("v2-dirty", idea)))
    (entry,) = stored_run(ikb, res)
    note = results.reproducibility(entry)
    assert not note["reproducible"] and note["dirty"]
    assert "patch hash sha256:9999" in note["note"] and "identifies the uncommitted changes" in note["note"]
    assert "Environment: apptainer image=sha256:dddd" in note["note"]
    assert "Produced with uncommitted changes on top of commit 0123456789ab" in note["note"]   # the v1 wording is kept
    assert note["patch_hash"] == entry["fingerprint"]["patch_hash"]
    clean = results.reproducibility(stored_run(ikb, add(run, idea, write(tmp_path, fixture_export("v2-remote", idea), "b.json")))[0])
    assert "patch hash" not in clean["note"] and clean["note"].startswith("Produced from a clean tree at commit 0123456789ab;")


def test_the_body_shows_one_compact_line_per_v2_run_and_the_table_is_unchanged(ikb, idea, run, tmp_path):
    res = add(run, idea, write(tmp_path, fixture_export("v2-dirty", idea)))
    text = (ikb.root / "results" / f"{res['result']['id']}.md").read_text(encoding="utf-8")
    body = text.split("## Runs", 1)[1].split("## Notes", 1)[0]
    assert "| Run | Producer | Exit | At | Commit | Dirty | Artifacts |" in body
    line = [x for x in body.splitlines() if x.startswith("- `acadus:")]
    assert len(line) == 1
    for part in ("experiment exp-lr-sweep", "environment apptainer image=sha256:dddd", "target cluster (host ssh, scheduler slurm, environment apptainer)",
                 'params {"lr":0.1}', "seed 7"):
        assert part in line[0]
    assert "delftblue" not in text and "gpu-a100" not in text and "login1" not in text      # nothing beyond name and kinds


def test_trajectory_and_get_show_the_new_fields(ikb, idea, run, tmp_path):
    res = add(run, idea, write(tmp_path, fixture_export("v2-dirty", idea)))
    events = [e for e in run("ideation", "trajectory", idea)["events"] if e["kind"] == "result"]
    (r,) = events[0]["runs"]
    assert r["seed"] == 7 and r["experiment_id"] == "exp-lr-sweep" and r["params"] == {"lr": 0.1}
    assert r["environment"].startswith("apptainer image=sha256:dddd") and r["target"].startswith("cluster (host ssh")
    assert r["patch_hash"].startswith("sha256:9999")
    got = run("ideation", "result", "show", res["result"]["id"])
    assert got["runs"][0]["environment_identity"]["kind"] == "apptainer"
    assert "patch hash" in got["runs"][0]["reproducibility"]["note"]


# v1 stays as it was ---------------------------------------------------------------------------

def test_a_v1_result_renders_and_validates_byte_for_byte_as_before():
    """`tests/data/v1-result-golden.md` and `v1-reproducibility-golden.json` were produced by the code before this
    change, from three acadus-run/1 runs (clean, failed and dirty, and outside git)."""
    golden = (DATA / "v1-result-golden.md").read_text(encoding="utf-8")
    fm, sections = results.parse(golden)
    assert results.render(fm, sections["Notes"]) == golden
    assert results.drift(fm, sections) == []
    assert [results.reproducibility(r) for r in fm["runs"]] == json.loads((DATA / "v1-reproducibility-golden.json").read_text())
    assert not any(k in r for r in fm["runs"] for k in V2_ONLY)
    assert not any(k in r["fingerprint"] for r in fm["runs"] for k in ("fingerprint_version", "patch_hash"))


def test_v1_exports_map_without_any_v2_key(tmp_path):
    from test_ideation_provenance import export  # the repository's own v1 export builder
    data = json.loads(export(tmp_path).read_text())
    entry, _ = results.run_from_export(data)
    assert not any(k in entry for k in V2_ONLY) and set(entry["fingerprint"]) == {"inputs_hash", "outputs_hash", "produced_at_commit", "produced_at", "produced_dirty"}
    assert results.run_details(entry) == ""


# Mixed, refusals, and checks ---------------------------------------------------------------------

def test_v1_and_v2_runs_in_one_result(ikb, idea, run, tmp_path):
    from test_ideation_provenance import export
    v1 = export(tmp_path, "v1.json", idea=idea, version=1)
    v2 = write(tmp_path, fixture_export("v2-remote", idea), "v2.json")
    res = add(run, idea, v1, v2)
    assert res["status"] == "success", res
    a, b = stored_run(ikb, res)
    assert "environment_identity" not in a and b["environment_identity"]["kind"] == "apptainer"
    assert errors(ikb) == []
    text = (ikb.root / "results" / f"{res['result']['id']}.md").read_text(encoding="utf-8")
    assert len([x for x in text.splitlines() if x.startswith("- `acadus:")]) == 1                # only the v2 run has a line


def test_a_v2_export_that_names_another_kb_is_refused(ikb, idea, run, tmp_path):
    export = fixture_export("v2-remote", idea)
    export["tests"] = [{"kb": "kb-00000000000000000000000000", "idea": idea, "version": 1}]
    res = add(run, idea, write(tmp_path, export))
    assert res["status"] == "failure" and "kb-00000000000000000000000000" in res["reason"] and kbid.get(ikb) in res["reason"]


def test_an_oversize_v2_export_is_refused(ikb, idea, run, tmp_path):
    export = fixture_export("v2-remote", idea)
    export["extra"] = "y" * 1_100_000
    res = add(run, idea, write(tmp_path, export))
    assert res["status"] == "failure" and "over 1000 KB" in res["reason"]


def test_an_unknown_format_is_refused_and_both_known_ones_are_named(ikb, idea, run, tmp_path):
    res = add(run, idea, write(tmp_path, {**fixture_export("v2-remote", idea), "format": "acadus-run/3"}))
    assert res["status"] == "failure" and "unknown run export format 'acadus-run/3'" in res["reason"]
    assert "'acadus-run/1'" in res["reason"] and "'acadus-run/2'" in res["reason"]
    assert not (ikb.root / "results").exists() or not list((ikb.root / "results").glob("*.md"))


@pytest.mark.parametrize("mutate,field", [
    (lambda d: d["run"].update(state="queued"), "run.state"),
    (lambda d: d["run"].update(runner="other"), "run.runner"),
    (lambda d: d["run"].update(seed="7"), "run.seed"),
    (lambda d: d["run"]["environment_identity"].update(kind="vm"), "run.environment_identity.kind"),
    (lambda d: d["run"]["environment_identity"].pop("identity"), "run.environment_identity.identity"),
    (lambda d: d["run"]["environment_identity"].update(identity=""), "run.environment_identity.identity"),
    (lambda d: d["run"]["target"]["host"].pop("kind"), "run.target.host.kind"),
    (lambda d: d["run"].update(experiment_id="e" * 129), "run.experiment_id"),
    (lambda d: d["run"].update(params=[1]), "run.params"),
    (lambda d: d["fingerprint"].update(fingerprintVersion=3), "fingerprint.fingerprintVersion"),
    (lambda d: d["fingerprint"].update(patchHash=5), "fingerprint.patchHash"),
])
def test_v2_schema_errors_name_the_field(mutate, field):
    data = copy.deepcopy(EXPORTS["v2-dirty"])
    mutate(data)
    with pytest.raises(KBError) as e:
        results.run_from_export(data, "run export 1")
    assert field in str(e.value) and str(e.value).startswith("run export 1: ")


def test_a_state_that_disagrees_with_the_failed_rule_is_refused_naming_both_fields():
    for changes, state in (({"exit_code": 1}, "finished"), ({"timed_out": True}, "finished"), ({"cancelled": True}, "finished"),
                           ({}, "failed"), ({}, "cancelled")):
        data = copy.deepcopy(EXPORTS["v2-remote"])
        data["run"].update(changes, state=state)
        for allow in (False, True):                       # allowing failed runs never settles a disagreement
            with pytest.raises(KBError) as e:
                results.run_from_export(data, "run export 1", allow_failed=allow)
            msg = str(e.value)
            assert "state" in msg and "exit_code" in msg and f"state is {state!r}" in msg and "disagree" in msg, msg
    ok = copy.deepcopy(EXPORTS["v2-remote"])
    ok["run"].update(state="cancelled", cancelled=True)
    entry, _ = results.run_from_export(ok, allow_failed=True)
    assert entry["failed"] and entry["state"] == "cancelled" and entry["cancelled"]


def test_the_validator_checks_the_stored_v2_fields(ikb, idea, run, tmp_path):
    res = add(run, idea, write(tmp_path, fixture_export("v2-dirty", idea)))
    rid = res["result"]["id"]
    original = results.load(Store(ikb), rid)

    def broken(mutate):
        store = Store(ikb)
        fm, notes = copy.deepcopy(original[0]), original[1]
        mutate(fm["runs"][0])
        store.write(results.rel_of(rid), results.render(fm, notes))
        out = store.commit(Validator(ikb))
        assert out["status"] == "failure"
        return " ".join(out["errors"])

    assert "state is 'finished'" in broken(lambda r: r.update(exit_code=3, failed=True))
    assert "patch_hash" in broken(lambda r: r["fingerprint"].update(produced_dirty=False))
    assert "environment_identity" in broken(lambda r: r["environment_identity"].update(kind="vm"))
    assert "params are over" in broken(lambda r: r.update(params={"x": "y" * 21_000}))
    assert "target" in broken(lambda r: r["target"]["host"].update(alias="delftblue"))
