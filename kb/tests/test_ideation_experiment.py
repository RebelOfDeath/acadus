"""The link from a result to the implementation and the experiment behind it (src/acadus_kb/ideation/results.py,
trajectory.py). The exports and the bundle manifest are what acadus-exp writes. No test here calls a model."""
import asyncio
import copy
import json
from pathlib import Path

import pytest

from acadus_kb import tools
from acadus_kb.ideation import results
from acadus_kb.ideation import tools as itools
from acadus_kb.ideation import trajectory as traj
from acadus_kb.kb import KB, Store
from acadus_kb.mcp_server import build_server
from acadus_kb.tools import Ctx
from acadus_kb.validate import Validator

DATA = Path(__file__).parent / "data"
EXPORTS = json.loads((DATA / "run-format-2-exports.json").read_text(encoding="utf-8"))["exports"]
ME = "roham@example.org"
BASE, HEAD = "a" * 40, "b" * 40
IMPL = {"id": "impl-probe-abc123", "plan": "plan-probe-k3x9q2", "idea": "idea-trust-calibration-probe-k3x5q2@1",
        "base_commit": BASE, "head_commit": HEAD}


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


def run_export(idea, n, *, seed=0, config="a", impl=IMPL, experiment="sweep", **run_changes):
    data = copy.deepcopy(EXPORTS["v2-remote"])
    data["tests"] = [{"idea": idea, "version": 1}]
    data["run"].update({"run_id": f"train-2026-10-31T10-00-0{n}-001", "timestamp": f"2026-10-31T10:00:0{n}.001Z",
                        "experiment_id": experiment, "seed": seed, "params": {"cfg": config}, **run_changes})
    if impl is None:
        data["run"].pop("implementation", None)
    else:
        data["run"]["implementation"] = dict(impl, idea=impl["idea"].replace("idea-trust-calibration-probe-k3x5q2", idea))
    return data


def stats(mean):
    return {"n": 2, "mean": mean, "std": 0.5, "min": mean - 0.5, "max": mean + 0.5}


def bundle(runs, experiment="sweep"):
    """The manifest `acadus-exp experiment export` writes for exports `runs`, split over two configurations."""
    ids = [r["run"]["run_id"] for r in runs]
    half = len(ids) // 2
    return {"format": "acadus-experiment-bundle/1", "experiment_id": experiment, "project": "demo", "producer": "train",
            "tests": [], "target": None, "commit": BASE, "run_format": "acadus-run/2",
            "runs": [{"run_id": i, "file": f"{i}.json"} for i in ids], "excluded": [],
            "aggregate": {"path": ".acadus/experiments/sweep/aggregate.json", "run_id": "sweep-aggregate-2026-10-31T11-00-00-001",
                          "export": "sweep-aggregate.json", "metrics": ["acc", "loss"],
                          "configurations": [{"id": "cfg_a", "key": "cfg=a", "params": {"cfg": "a"}, "run_ids": ids[:half],
                                              "metrics": {"acc": stats(3.5), "loss": stats(0.5)}},
                                             {"id": "cfg_b", "key": "cfg=b", "params": {"cfg": "b"}, "run_ids": ids[half:],
                                              "metrics": {"acc": stats(4.5), "loss": {"n": 2, "mean": 0.25, "std": None, "min": 0.25, "max": 0.25}}}]},
            "total_bytes": 1000, "limits": {}, "kb_command": "acadus-kb ..."}


def write(tmp_path, data, name):
    path = tmp_path / name
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def paths(tmp_path, runs):
    return [write(tmp_path, r, f"r{i}.json") for i, r in enumerate(runs)]


def add(run, idea, exports, manifest=None, *flags):
    argv = ["ideation", "result", "add", "--tests", f"{idea}@1", "--outcome", "supports", "--statement", "Cfg b beat cfg a.",
            *[x for p in exports for x in ("--run", str(p))], *flags]
    if manifest is not None:
        argv += ["--experiment", str(manifest)]
    return run(*argv)


@pytest.fixture
def four(idea):
    return [run_export(idea, 1, seed=0, config="a"), run_export(idea, 2, seed=1, config="a"),
            run_export(idea, 3, seed=0, config="b"), run_export(idea, 4, seed=1, config="b")]


def errors(kb):
    return Validator(kb).run(Store(kb))


def stored(ikb, res):
    return results.load(Store(ikb), res["result"]["id"])[0]


def body(ikb, res):
    return (ikb.root / "results" / f"{res['result']['id']}.md").read_text(encoding="utf-8")


# The schema copies ----------------------------------------------------------------------------

def test_the_schema_copies_name_their_source_and_are_copied_into_the_kb(ikb):
    schemas = Path(results.__file__).parent / "schema"
    for name, src in (("run-export-2.schema.json", "acadus-run-2.schema.json"), ("experiment-bundle.schema.json", "acadus-experiment-bundle-1.schema.json")):
        schema = json.loads((schemas / name).read_text(encoding="utf-8"))
        assert src in schema["$comment"] and "acadus-exp" in schema["$comment"]
        assert len(schema["$comment"].split("commit ")[1].split(".")[0]) == 40
        assert (ikb.root / "schema" / "ideation" / name).exists()
    assert json.loads((schemas / "experiment-bundle.schema.json").read_text())["properties"]["format"] == {"const": "acadus-experiment-bundle/1"}


# run.implementation -----------------------------------------------------------------------------

def test_the_implementation_is_stored_in_the_run_entry_and_shown_everywhere(ikb, idea, run, tmp_path):
    res = add(run, idea, paths(tmp_path, [run_export(idea, 1)]))
    assert res["status"] == "success", res
    (entry,) = stored(ikb, res)["runs"]
    assert entry["implementation"] == dict(IMPL, idea=f"{idea}@1")
    assert list(entry)[-1] == "implementation"
    assert errors(ikb) == []
    text = body(ikb, res)
    line = [x for x in text.splitlines() if x.startswith("- `acadus:")]
    assert len(line) == 1 and f"implementation impl-probe-abc123 (plan plan-probe-k3x9q2, {idea}@1, {'a' * 12}..{'b' * 12})" in line[0]
    shown = run("ideation", "result", "show", res["result"]["id"])
    assert shown["runs"][0]["implementation"]["head_commit"] == HEAD
    got = itools.get_result(ikb, res["result"]["id"], None)
    assert got["runs"][0]["implementation"]["id"] == "impl-probe-abc123"


def test_a_v2_export_without_it_stores_and_renders_as_before(ikb, idea, run, tmp_path):
    res = add(run, idea, paths(tmp_path, [run_export(idea, 1, impl=None)]))
    (entry,) = stored(ikb, res)["runs"]
    assert "implementation" not in entry and "experiment" not in stored(ikb, res)
    assert "implementation" not in body(ikb, res) and "Experiment" not in body(ikb, res)
    assert "experiment" not in res["result"]


@pytest.mark.parametrize("change,field", [
    ({"head_commit": "abc123"}, "head_commit"),
    ({"base_commit": "A" * 40}, "base_commit"),
    ({"id": "impl-Bad-abc123"}, "id"),
    ({"id": "probe-abc123"}, "id"),
    ({"idea": "idea-x@0"}, "idea"),
    ({"plan": "not a plan"}, "plan"),
])
def test_a_malformed_implementation_is_refused_naming_the_field(change, field, ikb, idea, run, tmp_path):
    data = run_export(idea, 1)
    data["run"]["implementation"].update(change)
    res = add(run, idea, [write(tmp_path, data, "bad.json")])
    assert res["status"] == "failure" and f"run.implementation.{field}" in res["reason"]


def test_an_implementation_missing_a_field_is_refused(ikb, idea, run, tmp_path):
    data = run_export(idea, 1)
    del data["run"]["implementation"]["plan"]
    res = add(run, idea, [write(tmp_path, data, "bad.json")])
    assert res["status"] == "failure" and "run.implementation.plan is required" in res["reason"]


def test_the_validator_checks_a_stored_implementation(ikb, idea, run, tmp_path):
    res = add(run, idea, paths(tmp_path, [run_export(idea, 1)]))
    path = ikb.root / "results" / f"{res['result']['id']}.md"
    path.write_text(path.read_text(encoding="utf-8").replace(f"head_commit: {HEAD}", "head_commit: short", 1), encoding="utf-8")
    assert any("head_commit" in e for e in errors(ikb)), errors(ikb)


# The experiment block -----------------------------------------------------------------------------

def test_the_experiment_block_keeps_the_id_and_the_aggregate(ikb, idea, run, tmp_path, four):
    res = add(run, idea, paths(tmp_path, four), write(tmp_path, bundle(four), "bundle.json"))
    assert res["status"] == "success", res
    assert res["result"]["experiment"] == "sweep"
    fm = stored(ikb, res)
    exp = fm["experiment"]
    assert list(fm)[list(fm).index("runs") + 1] == "experiment" and list(exp) == ["id", "producer", "aggregate"]
    assert exp["id"] == "sweep" and exp["producer"] == "train" and exp["aggregate"]["metrics"] == ["acc", "loss"]
    a, b = exp["aggregate"]["configurations"]
    assert a["key"] == "cfg=a" and a["run_ids"] == [r["run"]["run_id"] for r in four[:2]]
    assert a["metrics"]["acc"] == {"n": 2, "mean": 3.5, "std": 0.5, "min": 3.0, "max": 4.0}
    assert b["metrics"]["loss"]["std"] is None
    assert "run_ids" in a and "aggregate" in exp and "path" not in exp["aggregate"]
    assert errors(ikb) == []


def test_the_body_renders_a_small_aggregate_table(ikb, idea, run, tmp_path, four):
    res = add(run, idea, paths(tmp_path, four), write(tmp_path, bundle(four), "bundle.json"))
    text = body(ikb, res)
    section = text.split("## Runs", 1)[1].split("## Notes", 1)[0]
    assert "Experiment `sweep`: aggregate over 4 runs in 2 configurations." in section
    assert "| Configuration | Metric | n | Mean | Std | Min | Max |" in section
    assert "| cfg=a | acc | 2 | 3.5 | 0.5 | 3 | 4 |" in section
    assert "| cfg=b | loss | 2 | 0.25 |  | 0.25 | 0.25 |" in section
    assert len([x for x in section.splitlines() if x.startswith("| cfg=")]) == 4
    assert results.drift(*results.parse(text)) == []


def test_a_large_aggregate_is_cut_in_the_body_and_whole_in_the_record(ikb, idea):
    configs = [{"id": f"c{i}", "key": f"i={i}", "run_ids": ["r"], "metrics": {"acc": stats(1.0), "loss": stats(2.0)}} for i in range(30)]
    fm = {"result_id": "result-x-aaaaaa", "tests": f"{idea}@1", "outcome": "supports", "statement": "s", "runs": [],
          "experiment": {"id": "sweep", "aggregate": {"metrics": ["acc", "loss"], "configurations": configs}}}
    sec = results.derived_sections({**fm, "authors": []})["Runs"]
    assert len([x for x in sec.splitlines() if x.startswith("| i=")]) == results.TABLE_ROWS
    assert "20 more rows are in the frontmatter." in sec


def test_a_bundle_without_an_aggregate_stores_the_id_only(ikb, idea, run, tmp_path, four):
    manifest = bundle(four)
    manifest["aggregate"] = None
    res = add(run, idea, paths(tmp_path, four), write(tmp_path, manifest, "bundle.json"))
    assert stored(ikb, res)["experiment"] == {"id": "sweep", "producer": "train"}
    assert "Experiment `sweep`." in body(ikb, res) and errors(ikb) == []


def test_a_run_of_another_experiment_is_refused(ikb, idea, run, tmp_path, four):
    four[3] = run_export(idea, 4, seed=1, config="b", experiment="other")
    res = add(run, idea, paths(tmp_path, four), write(tmp_path, bundle(four), "bundle.json"))
    assert res["status"] == "failure" and "carries experiment_id 'other'" in res["reason"] and "'sweep'" in res["reason"]
    assert not (ikb.root / "results").exists() or not list((ikb.root / "results").glob("*.md"))


def test_a_run_without_an_experiment_id_is_refused(ikb, idea, run, tmp_path, four):
    four[0]["run"].pop("experiment_id")
    res = add(run, idea, paths(tmp_path, four), write(tmp_path, bundle(four), "bundle.json"))
    assert res["status"] == "failure" and "carries no experiment_id" in res["reason"]


def test_an_aggregate_over_other_runs_than_the_cited_ones_is_refused(ikb, idea, run, tmp_path, four):
    res = add(run, idea, paths(tmp_path, four[:3]), write(tmp_path, bundle(four), "bundle.json"))
    assert res["status"] == "failure" and "does not match the cited runs" in res["reason"] and four[3]["run"]["run_id"] in res["reason"]


@pytest.mark.parametrize("mutate,text", [
    (lambda b: b.update(format="acadus-experiment-bundle/2"), "unknown experiment bundle format"),
    (lambda b: b.pop("experiment_id"), "experiment_id is required"),
    (lambda b: b["aggregate"]["configurations"][0]["metrics"]["acc"].update(n=-1), "n"),
    (lambda b: b["aggregate"].update(configurations=b["aggregate"]["configurations"] * 30), "configurations"),
    (lambda b: b["aggregate"]["metrics"].append("bad metric"), "metrics"),
])
def test_an_invalid_manifest_is_refused_naming_the_field(mutate, text, ikb, idea, run, tmp_path, four):
    manifest = bundle(four)
    mutate(manifest)
    res = add(run, idea, paths(tmp_path, four), write(tmp_path, manifest, "bundle.json"))
    assert res["status"] == "failure" and text in res["reason"]


def test_an_oversize_manifest_is_refused(ikb, idea, run, tmp_path, four):
    manifest = bundle(four)
    manifest["padding"] = "x" * 210_000
    res = add(run, idea, paths(tmp_path, four), write(tmp_path, manifest, "bundle.json"))
    assert res["status"] == "failure" and "200 KB" in res["reason"]


def test_a_manifest_that_is_not_json_is_refused(ikb, idea, run, tmp_path, four):
    bad = tmp_path / "bundle.json"
    bad.write_text("{", encoding="utf-8")
    res = add(run, idea, paths(tmp_path, four), bad)
    assert res["status"] == "failure" and "cannot read the experiment bundle manifest" in res["reason"]


def test_the_validator_checks_the_stored_experiment(ikb, idea, run, tmp_path, four):
    res = add(run, idea, paths(tmp_path, four), write(tmp_path, bundle(four), "bundle.json"))
    path = ikb.root / "results" / f"{res['result']['id']}.md"
    text = path.read_text(encoding="utf-8")
    path.write_text(text.replace("id: sweep\n  producer", "id: other\n  producer", 1), encoding="utf-8")
    assert any("not the result's experiment 'other'" in e for e in errors(ikb))


def test_without_the_flag_a_result_of_experiment_runs_has_no_block(ikb, idea, run, tmp_path, four):
    res = add(run, idea, paths(tmp_path, four))
    assert res["status"] == "success" and "experiment" not in stored(ikb, res) and "Experiment `" not in body(ikb, res)


def test_the_mcp_tool_takes_the_manifest_as_an_argument(ikb, idea, tmp_path, four):
    args = {"tests": f"{idea}@1", "outcome": "supports", "statement": "Cfg b beat cfg a.", "runs": four, "experiment": bundle(four)}
    res = tools.call(ikb, Ctx(role="contributor"), "result_record", args)
    assert res["status"] == "success" and res["result"]["experiment"] == "sweep"
    assert stored(ikb, res)["experiment"]["aggregate"]["metrics"] == ["acc", "loss"]
    bad = dict(args, runs=four[:3], statement="Another.")
    refused = tools.call(ikb, Ctx(role="contributor"), "result_record", bad)
    assert refused["status"] == "failure" and "does not match the cited runs" in refused["error"]
    listed = {t.name: t for t in asyncio.run(build_server(ikb, role="contributor").list_tools())}["result_record"]
    assert "experiment" in listed.input_schema["properties"] and "experiment" not in listed.input_schema.get("required", [])


# The trajectory -----------------------------------------------------------------------------------

def test_the_trajectory_has_a_code_event_and_the_result_shows_experiment_and_implementation(ikb, idea, run, tmp_path, four):
    res = add(run, idea, paths(tmp_path, four), write(tmp_path, bundle(four), "bundle.json"))
    t = run("ideation", "trajectory", idea)
    kinds = [e["kind"] for e in t["events"]]
    assert kinds.index("code") < kinds.index("result")
    (code,) = [e for e in t["events"] if e["kind"] == "code"]
    assert code["implementation"] == "impl-probe-abc123" and code["plan"] == "plan-probe-k3x9q2"
    assert code["base_commit"] == BASE and code["head_commit"] == HEAD and code["idea_ref"] == f"{idea}@1"
    assert code["results"] == [res["result"]["id"]] and code["run_count"] == 4
    assert code["at"] == "2026-10-31T10:00:01.001Z"                       # the earliest run's own time
    (result,) = [e for e in t["events"] if e["kind"] == "result"]
    assert result["experiment"] == {"id": "sweep", "configurations": 2, "metrics": ["acc", "loss"]}
    assert all(r["implementation"]["id"] == "impl-probe-abc123" and r["experiment_id"] == "sweep" for r in result["runs"])


def test_the_code_event_is_dated_at_the_result_when_no_run_has_a_time(ikb, idea, run, tmp_path):
    data = run_export(idea, 1)
    del data["run"]["timestamp"]
    res = add(run, idea, [write(tmp_path, data, "r.json")])
    events = run("ideation", "trajectory", idea)["events"]
    (code,) = [e for e in events if e["kind"] == "code"]
    assert code["at"] == stored(ikb, res)["created_at"]


def test_one_code_event_per_implementation_across_results(ikb, idea, run, tmp_path):
    other = dict(IMPL, id="impl-second-def456", head_commit="c" * 40)
    run(*["ideation", "result", "add", "--tests", f"{idea}@1", "--outcome", "mixed", "--statement", "Second.",
          "--run", str(write(tmp_path, run_export(idea, 5, impl=other), "x.json"))])
    add(run, idea, [write(tmp_path, run_export(idea, 1), "a.json")])
    add(run, idea, [write(tmp_path, run_export(idea, 2), "b.json")])
    codes = [e for e in run("ideation", "trajectory", idea)["events"] if e["kind"] == "code"]
    assert sorted((e["implementation"], e["run_count"], len(e["results"])) for e in codes) == [("impl-probe-abc123", 2, 2), ("impl-second-def456", 1, 1)]
    ordered = [e["implementation"] for e in codes]
    assert ordered == ["impl-probe-abc123", "impl-second-def456"]          # by time


def test_a_trajectory_without_implementations_has_no_code_event_and_is_unchanged(ikb, idea, run, tmp_path):
    add(run, idea, [write(tmp_path, run_export(idea, 1, impl=None, experiment="sweep"), "r.json")])
    events = run("ideation", "trajectory", idea)["events"]
    assert not any(e["kind"] == "code" for e in events)
    (result,) = [e for e in events if e["kind"] == "result"]
    assert "experiment" not in result and "implementation" not in result["runs"][0]


def test_the_cli_prints_the_code_event_and_the_experiment(ikb, idea, run, tmp_path, four, capsys):
    add(run, idea, paths(tmp_path, four), write(tmp_path, bundle(four), "bundle.json"))
    import contextlib
    import io
    from acadus_kb.cli import main
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        main(["--kb", str(ikb.root), "ideation", "trajectory", idea])
    out = buf.getvalue()
    assert "code" in out and "implementation impl-probe-abc123 (plan plan-probe-k3x9q2), commits aaaaaaaaaaaa..bbbbbbbbbbbb, 4 run(s)" in out
    assert "experiment sweep" in out


def test_the_trajectory_function_ranks_code_before_result_at_the_same_time():
    assert traj._RANK["code"] < traj._RANK["result"] < traj._RANK["status"]


def test_events_are_ordered_by_instant_not_by_string():
    assert "2026-10-31T16:21:09.875Z" < "2026-10-31T16:21:09Z"                       # the string order is wrong
    assert traj.instant("2026-10-31T16:21:09Z") < traj.instant("2026-10-31T16:21:09.875Z")
    assert traj.instant("2026-10-31T16:21:09+02:00") < traj.instant("2026-10-31T15:21:09Z")
    assert traj.instant(None) <= traj.instant("garbage") < traj.instant("2026-01-01T00:00:00Z")


def test_the_trajectory_puts_a_millisecond_run_after_a_whole_second_version(ikb, idea, run, tmp_path):
    version_at = [e for e in run("ideation", "trajectory", idea)["events"] if e["kind"] == "version"][0]["at"]
    stamp = version_at.rstrip("Z").split(".")[0] + ".875Z"
    add(run, idea, [write(tmp_path, run_export(idea, 1, timestamp=stamp), "r.json")])
    kinds = [e["kind"] for e in run("ideation", "trajectory", idea)["events"]]
    assert kinds.index("version") < kinds.index("code")
