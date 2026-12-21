"""Provenance for ideation (unit 8): the KB id, links between plugin runs and ideas, result records, the status
proposals results file, and the trajectory of an idea. No test here calls a model."""
import asyncio
import copy
import json
import re
import shutil
import sqlite3
import subprocess

import pytest

from acadus_kb import doctor, extensions, index, kbid, tools, upstreams
from acadus_kb.ideation import model, ops, refs, results, sessions
from acadus_kb.init import init
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.markdown import split_doc
from acadus_kb.mcp_server import build_server
from acadus_kb.proposals import open_proposals
from acadus_kb.tools import Ctx, ToolError
from acadus_kb.validate import Validator

CONCEPT = "pull-request-triage"
PAPER = "lovelace2025targetreview-c5skct"
CLAIM = f"{PAPER}#c1"
QUOTE = "Review latency dropped by half when bots triaged pull requests in our field deployment."
ME = "roham@example.org"
COMMIT = "3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19"


@pytest.fixture(autouse=True)
def _acting_user(monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)


@pytest.fixture
def ikb(golden_kb, run, monkeypatch):
    """The golden KB (six papers) with ideation enabled."""
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


@pytest.fixture
def plain(tmp_path, monkeypatch):
    """A fresh knowledge base made by `init`, with nothing enabled."""
    root = tmp_path / "plain"
    init(root, name="Plain")
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    return KB(root)


def new(run, title="Trust calibration probe", statement="Visible uncertainty improves trust calibration.", type="hypothesis"):
    res = run("ideation", "new", "--type", type, "--title", title, "--statement", statement)
    assert res["status"] == "success", res
    return res["idea"]["id"]


def rows(kb, sql, *params):
    con = sqlite3.connect(kb.index_path)
    try:
        return con.execute(sql, params).fetchall()
    finally:
        con.close()


def errors(kb):
    return Validator(kb).run(Store(kb))


def export(tmp_path, name="run.json", *, kb=None, idea=None, version=None, run_id="calibration-2026-10-19T09-14-22-481",
           commit=COMMIT, dirty=False, in_git=None, **more):
    """A realistic run export, as the plugin writes it for a producer `calibration` of the project `trust-study`:
    the producer's declaration, one run record, and the camelCase fingerprint of its `graph.json`."""
    data = {
        "format": "acadus-run/1",
        "project": "trust-study",
        "producer": {
            "id": "calibration", "script": "scripts/calibration.py", "inputs": ["data/sessions.csv"],
            "artifacts": [{"id": "calibration-error", "kind": "value", "path": "out/calibration.json", "selector": "$.error"},
                          {"id": "calibration-plot", "kind": "figure", "path": "out/calibration.png"}]},
        "run": {"run_id": run_id, "exit_code": 0, "timestamp": "2026-10-19T09:14:22.481Z", "duration_ms": 8120,
                "env_signature": {"python_version": "3.12.4", "interpreter_path": "/home/ana/.venv/bin/python",
                                  "deps_hash": "c0ffee11d00d"}},
        "fingerprint": {"producerId": "calibration", "inputsHash": "9f2b7c1e04a8d3f6",
                        "outputsHash": {"calibration-error": "41d0a9c2b7e8f351", "calibration-plot": "77aa10be5c29d4e0"},
                        "producedAtCommit": commit, "producedAtIso": "2026-10-19T09:14:30.002Z", "producedDirty": dirty},
        "tests": [],
    }
    if in_git is not None:
        data["run"]["in_git"] = in_git
    if idea:
        data["tests"] = [{"kb": kb, "idea": idea, "version": version}]
    data.update(more)
    path = tmp_path / name
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return path


def add(run, iid, path, *more, outcome="supports", statement="Calibration error fell by a third when uncertainty was shown.",
        version=1):
    return run("ideation", "result", "add", "--tests", f"{iid}@{version}", "--outcome", outcome, "--statement", statement,
               "--run", str(path), *more)


# The KB id ---------------------------------------------------------------------------------

def test_the_id_is_kb_and_26_crockford_characters_from_128_bits():
    seen = {kbid.generate() for _ in range(300)}
    assert len(seen) == 300
    for value in seen:
        assert re.fullmatch(r"kb-[0-9a-hjkmnp-tv-z]{26}", value) and kbid.valid(value)
        assert value[3] in "01234567"                     # 26 x 5 = 130 bits: the first character carries 3 of them
    for bad in ("", "kb-", "kb-" + "a" * 25, "kb-" + "a" * 27, "kb-" + "A" * 26, "kb-" + "i" * 26, "kb-" + "u" * 26,
                "x-" + "a" * 26, None, 5):
        assert not kbid.valid(bad)
    assert kbid.valid("kb-01jb3k9x4q8m2r7t5v6w0y1z2a")


def test_id_create_keeps_the_config_byte_identical_except_the_new_line(plain, run):
    cfg = plain.root / "acadus-kb.toml"
    before = cfg.read_text(encoding="utf-8")
    asked = run("id")
    assert asked["status"] == "success" and asked["id"] is None and "--create" in asked["hint"]
    assert cfg.read_text(encoding="utf-8") == before                 # asking never writes
    res = run("id", "--create")
    assert res["status"] == "success" and res["created"] is True and kbid.valid(res["id"])
    after = cfg.read_text(encoding="utf-8")
    new_line = f'id = "{res["id"]}"'
    assert after.count(new_line) == 1
    assert after.replace(new_line + "\n", "", 1) == before
    assert after.index("[kb]") < after.index(new_line) < after.index("[provider]")
    assert run("id")["id"] == res["id"] == KB(plain.root).config.get("kb.id")
    again = run("id", "--create")
    assert again["id"] == res["id"] and again["created"] is False and cfg.read_text(encoding="utf-8") == after


def test_id_reset_gives_a_new_one_and_create_and_reset_do_not_mix(plain, run):
    first = run("id", "--create")["id"]
    cfg = plain.root / "acadus-kb.toml"
    text = cfg.read_text(encoding="utf-8")
    res = run("id", "--reset")
    assert res["status"] == "success" and res["id"] != first and res["previous"] == first and kbid.valid(res["id"])
    assert cfg.read_text(encoding="utf-8") == text.replace(first, res["id"])
    assert run("id", "--create", "--reset")["status"] == "failure"
    cfg.write_text(text.replace(first, "not-an-id"), encoding="utf-8")
    shown = run("id")
    assert shown["id"] == "not-an-id" and "not a well-formed" in shown["warning"]
    assert run("id", "--create")["status"] == "failure"                # a malformed id is never silently replaced
    assert kbid.valid(run("id", "--reset")["id"])


def test_a_kb_without_a_config_section_gets_one_and_a_kb_that_never_needs_an_id_has_none(tmp_path, golden_kb, run):
    assert run("id")["id"] is None
    root = tmp_path / "bare"
    root.mkdir()
    (root / "acadus-kb.toml").write_text("# my notes\n[provider]\nkind = \"claude-cli\"\n", encoding="utf-8")
    kb = KB(root)
    value = kbid.ensure(kb)
    text = (root / "acadus-kb.toml").read_text(encoding="utf-8")
    assert text.startswith("# my notes\n[provider]\nkind = \"claude-cli\"\n") and f'[kb]\nid = "{value}"' in text
    assert KB(root).config.get("kb.id") == value


def test_init_writes_no_id_and_enabling_ideation_creates_one(plain, run):
    cfg = plain.root / "acadus-kb.toml"
    assert "id =" not in re.sub(r"(?m)^\s*#.*$", "", cfg.read_text(encoding="utf-8")).split("[provider]")[0]
    assert kbid.get(KB(plain.root)) is None
    before = cfg.read_text(encoding="utf-8")
    res = run("extensions", "enable", "ideation")
    assert res["status"] == "success" and res["on_enable"]["kb_id_created"] is True
    value = kbid.get(KB(plain.root))
    assert kbid.valid(value) and res["on_enable"]["kb_id"] == value
    after = cfg.read_text(encoding="utf-8")
    gone = after.replace(f'id = "{value}"\n', "", 1)
    assert gone.replace('[extensions]\nenabled = ["ideation"]\n', "") .rstrip("\n") == before.rstrip("\n")
    # an existing id is kept, and disabling and enabling again does not change it
    run("extensions", "disable", "ideation")
    again = run("extensions", "enable", "ideation")
    assert kbid.get(KB(plain.root)) == value and again["on_enable"]["kb_id_created"] is False


def test_an_extension_without_the_hook_enables_as_before_and_a_failing_hook_does_not_undo_the_enable(plain, run, monkeypatch):
    ext = extensions.installed()["ideation"]

    def boom(kb):
        raise RuntimeError("boom")
    broken = extensions.Extension(**{**ext.__dict__, "on_enable": boom})
    monkeypatch.setitem(extensions._extra, "ideation", broken)
    res = run("extensions", "enable", "ideation")
    assert res["status"] == "success" and "boom" in res["on_enable"]["error"]
    assert "ideation" in extensions.enabled_names(KB(plain.root))
    assert not extensions.invalid(extensions.Extension(name="demo", version="1.0", requires=">=3.0,<4"))
    assert "callable" in extensions.invalid(extensions.Extension(name="demo", version="1.0", requires=">=3.0,<4", on_enable=5))


def test_a_kb_that_enables_nothing_and_has_no_id_sees_no_upstream_id(tmp_path, monkeypatch, run):
    from fedhelpers import commit_all, subscribe
    from fedscenario import build_lab
    lab = build_lab(tmp_path)
    kbid.ensure(KB(lab.root))
    commit_all(KB(lab.root), "give the lab an id")
    root = tmp_path / "plain-reader"
    init(root, name="Plain")
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    subscribe(KB(root), {"name": "lab", "path": str(lab.root)})
    assert upstreams.pull(KB(root))["status"] == "success"
    assert "id" not in run("upstreams")["upstreams"][0], "output as before ids existed"
    assert not [c for c in doctor.check(KB(root))["checks"] if c["check"] == "kb id"]


def test_a_mirror_keeps_its_upstream_id_and_upstreams_lists_it_only_when_present(tmp_path, monkeypatch, run):
    from fedhelpers import commit_all, subscribe
    from fedscenario import build_lab
    lab = build_lab(tmp_path)
    root = tmp_path / "mine"
    init(root, name="Mine")
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    assert run("extensions", "enable", "ideation")["status"] == "success"        # a KB that enables an extension is shown ids
    subscribe(KB(root), {"name": "lab", "path": str(lab.root)})
    assert upstreams.pull(KB(root))["status"] == "success"
    plain_rows = run("upstreams")["upstreams"]
    assert "id" not in plain_rows[0]                                   # unchanged for an upstream without an id
    assert not [c for c in doctor.check(KB(root))["checks"] if c["check"] == "kb id"]
    lab_id = kbid.ensure(KB(lab.root))
    commit_all(KB(lab.root), "give the lab an id")
    assert upstreams.pull(KB(root))["status"] == "success"
    listed = run("upstreams")["upstreams"]
    assert listed[0]["id"] == lab_id
    again = upstreams.pull(KB(root))                                   # an unchanged pull still shows it: the mirror keeps its config
    assert again["upstreams"][0]["status"] == "unchanged" and run("upstreams")["upstreams"][0]["id"] == lab_id
    assert not [c for c in doctor.check(KB(root))["checks"] if c["check"] == "kb id"]


def test_doctor_warns_when_an_upstream_and_this_kb_or_two_upstreams_share_an_id(tmp_path, monkeypatch, run):
    from fedhelpers import commit_all, subscribe
    from fedscenario import build_lab
    lab = build_lab(tmp_path)
    lab_id = kbid.ensure(KB(lab.root))
    commit_all(KB(lab.root), "id")
    copy_root = tmp_path / "lab-copy"
    shutil.copytree(lab.root, copy_root)                               # a copied folder carries the same id
    root = tmp_path / "mine"
    init(root, name="Mine")
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    assert run("extensions", "enable", "ideation")["status"] == "success"
    subscribe(KB(root), {"name": "lab", "path": str(lab.root)}, {"name": "copy", "path": str(copy_root)})
    assert upstreams.pull(KB(root))["status"] == "success"
    found = [c for c in doctor.check(KB(root))["checks"] if c["check"] == "kb id"]
    assert len(found) == 1 and found[0]["level"] == "warning" and "upstream lab and upstream copy" in found[0]["detail"]
    # this KB with the same id as an upstream
    cfg = root / "acadus-kb.toml"
    from acadus_kb import tomledit
    cfg.write_text(tomledit.set_value(cfg.read_text(), "kb", "id", lab_id))
    found = [c for c in doctor.check(KB(root))["checks"] if c["check"] == "kb id"]
    assert len(found) == 1 and "this knowledge base and upstream lab and upstream copy" in found[0]["detail"]
    run("id", "--reset")
    found = [c for c in doctor.check(KB(root))["checks"] if c["check"] == "kb id"]
    assert len(found) == 1 and "this knowledge base" not in found[0]["detail"]


# Links -------------------------------------------------------------------------------------

def test_the_link_formats_render_and_parse():
    iid = "idea-trust-calibration-probe-k3x5q2"
    kid = "kb-01jb3k9x4q8m2r7t5v6w0y1z2a"
    assert refs.idea_ref(iid, 2) == f"{iid}@2"
    assert refs.idea_ref(iid, 2, kid) == f"acadus-kb:{kid}/{iid}@2"
    assert refs.parse_idea_ref(f"{iid}@2") == (None, iid, 2)
    assert refs.parse_idea_ref(f"acadus-kb:{kid}/{iid}@12") == (kid, iid, 12)
    for bad in (iid, f"{iid}@0", f"{iid}@x", f"acadus-kb:kb-short/{iid}@1", "lovelace2025targetreview-c5skct@1", ""):
        with pytest.raises(ValueError):
            refs.parse_idea_ref(bad)
    ref = refs.run_ref("trust-study", "calibration", "calibration-2026-10-19T09-14-22-481")
    assert ref == "acadus:trust-study/calibration/calibration-2026-10-19T09-14-22-481"
    assert refs.parse_run_ref(ref) == ("trust-study", "calibration", "calibration-2026-10-19T09-14-22-481")
    for bad in ("acadus:a/b", "acadus:a/b/c/d", "a/b/c", "acadus:/b/c"):
        with pytest.raises(ValueError):
            refs.parse_run_ref(bad)


def test_get_on_an_idea_has_its_ref_short_without_an_id_and_long_with_one(plain, run):
    assert run("extensions", "enable", "ideation")["status"] == "success"
    iid = new(run)
    kid = kbid.get(KB(plain.root))
    got = tools.call(KB(plain.root), Ctx(), "get", {"id": iid})
    assert got["ref"] == f"acadus-kb:{kid}/{iid}@1" and got["results"] == []
    cfg = plain.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace(f'id = "{kid}"\n', ""))
    assert tools.call(KB(plain.root), Ctx(), "get", {"id": iid})["ref"] == f"{iid}@1"


# The run export ----------------------------------------------------------------------------

def test_a_run_export_maps_to_the_results_names_in_one_place(tmp_path):
    data = json.loads(export(tmp_path, kb="kb-01jb3k9x4q8m2r7t5v6w0y1z2a", idea="idea-x-aaaaaa", version=2).read_text())
    entry, named = results.run_from_export(data)
    assert named == [{"kb": "kb-01jb3k9x4q8m2r7t5v6w0y1z2a", "idea": "idea-x-aaaaaa", "version": 2}]
    assert entry == {
        "ref": "acadus:trust-study/calibration/calibration-2026-10-19T09-14-22-481", "project": "trust-study",
        "producer_id": "calibration", "script": "scripts/calibration.py", "inputs": ["data/sessions.csv"],
        "run_id": "calibration-2026-10-19T09-14-22-481", "exit_code": 0,
        "at": "2026-10-19T09:14:22.481Z", "duration_ms": 8120,
        "artifacts": [{"id": "calibration-error", "kind": "value", "path": "out/calibration.json"},
                      {"id": "calibration-plot", "kind": "figure", "path": "out/calibration.png"}],
        "fingerprint": {"inputs_hash": "9f2b7c1e04a8d3f6",
                        "outputs_hash": {"calibration-error": "41d0a9c2b7e8f351", "calibration-plot": "77aa10be5c29d4e0"},
                        "produced_at_commit": COMMIT, "produced_at": "2026-10-19T09:14:30.002Z", "produced_dirty": False},
        "env": {"python_version": "3.12.4", "deps_hash": "c0ffee11d00d"}}                  # the interpreter path stays home


def test_the_example_in_the_docs_is_a_valid_run_export():
    from pathlib import Path
    text = (Path(__file__).parents[2] / "docs" / "agents" / "kb" / "ideation.md").read_text(encoding="utf-8")
    block = re.search(r'### The run export format.*?```json\n(.*?)\n```', text, re.S).group(1)
    entry, named = results.run_from_export(json.loads(block))
    assert entry["ref"] == "acadus:trust-study/calibration/calibration-2026-10-19T09-14-22-481"
    assert named == [{"kb": "kb-01jb3k9x4q8m2r7t5v6w0y1z2a", "idea": "idea-trust-calibration-probe-k3x5q2", "version": 2}]
    assert kbid.valid(named[0]["kb"]) and model.is_idea_id(named[0]["idea"])


@pytest.mark.parametrize("mutate,needle", [
    (lambda d: d.update(format="acadus-run/3"), "unknown run export format 'acadus-run/3'"),
    (lambda d: d.pop("format"), "unknown run export format None"),
    (lambda d: d.update(project=""), "project '' does not match"),
    (lambda d: d["producer"].pop("id"), "producer.id is required"),
    (lambda d: d["run"].pop("run_id"), "run.run_id is required"),
    (lambda d: d["fingerprint"].pop("inputsHash"), "fingerprint.inputsHash is required"),
    (lambda d: d["fingerprint"].pop("producedAtCommit"), "producedAtCommit is required"),
    (lambda d: d["fingerprint"].update(producedAtCommit=None), "a null commit needs"),
    (lambda d: d["fingerprint"].update(producerId="other"), "is not producer.id"),
    (lambda d: d["fingerprint"].update(outputsHash=["x"]), "fingerprint.outputsHash"),
    (lambda d: d["run"].update(exit_code="0"), "run.exit_code"),
    (lambda d: (d["producer"].update(id="a/b"), d["fingerprint"].update(producerId="a/b")), "producer.id 'a/b' does not match"),
    (lambda d: d.update(tests=[{"idea": "idea-x-aaaaaa"}]), "tests.0.version is required"),
    (lambda d: d.update(tests="x"), "tests: 'x' is not of type"),
])
def test_a_run_export_is_checked(tmp_path, mutate, needle):
    data = json.loads(export(tmp_path).read_text())
    mutate(data)
    with pytest.raises(KBError) as e:
        results.run_from_export(data, "run export 1")
    assert needle in str(e.value) and "run export 1" in str(e.value)
    with pytest.raises(KBError):
        results.run_from_export([data])


def test_dirty_and_commitless_runs_are_accepted_when_they_say_why(tmp_path):
    dirty = json.loads(export(tmp_path, commit=None, dirty=True).read_text())
    entry, _ = results.run_from_export(dirty)
    assert entry["fingerprint"]["produced_at_commit"] is None
    assert "not reproducible from a commit" in results.reproducibility(entry)["note"].lower()
    assert "uncommitted" in results.reproducibility(entry)["note"]
    outside = json.loads(export(tmp_path, commit=None, in_git=False).read_text())
    entry, _ = results.run_from_export(outside)
    assert entry["in_git"] is False and "not under git" in results.reproducibility(entry)["note"]
    on_top = json.loads(export(tmp_path, dirty=True).read_text())
    entry, _ = results.run_from_export(on_top)
    note = results.reproducibility(entry)
    assert note["reproducible"] is False and note["commit"] == COMMIT and "uncommitted changes on top of commit" in note["note"]
    clean, _ = results.run_from_export(json.loads(export(tmp_path).read_text()))
    assert results.reproducibility(clean)["reproducible"] is True


# Results -----------------------------------------------------------------------------------

def test_a_result_from_a_run_export_is_a_record_the_validator_accepts(ikb, run, tmp_path):
    iid = new(run)
    kid = kbid.get(ikb)
    res = add(run, iid, export(tmp_path, kb=kid, idea=iid, version=1))
    assert res["status"] == "success", res
    r = res["result"]
    assert re.fullmatch(r"result-calibration-error-fell-[a-z2-7]{6}", r["id"]) or re.fullmatch(r"result-[a-z0-9-]+-[a-z2-7]{6}", r["id"])
    assert r["tests"] == f"{iid}@1" and r["tests_ref"] == f"acadus-kb:{kid}/{iid}@1" and r["runs"] == 1
    path = ikb.root / "results" / f"{r['id']}.md"
    fm, body = split_doc(path.read_text())
    assert list(fm)[:5] == ["result_id", "tests", "outcome", "statement", "runs"]
    assert fm["authors"] == [{"id": ME}] and fm["created_by"] == ME and fm["outcome"] == "supports"
    assert fm["runs"][0]["fingerprint"]["produced_at_commit"] == COMMIT
    assert f"[[ideas/{iid}]]" in path.read_text() and "## Notes" in body and "## Runs" in body
    assert errors(ikb) == []
    assert (ikb.root / "schema" / "ideation" / "result.schema.json").exists()
    assert run("validate")["status"] == "success"
    # a person's notes survive, and the same run can back a second result
    path.write_text(path.read_text().rstrip("\n") + "\nNoticed the seed was fixed.\n")
    again = add(run, iid, export(tmp_path, kb=kid, idea=iid, version=1), statement="A second reading of the same run.",
                outcome="mixed")
    assert again["status"] == "success" and again["result"]["id"] != r["id"] and "Noticed the seed" in path.read_text()


def test_a_result_with_several_runs_and_runs_without_a_commit(ikb, run, tmp_path):
    iid = new(run)
    a = export(tmp_path, "a.json", run_id="calibration-2026-10-19T09-14-22-481")
    b = export(tmp_path, "b.json", run_id="calibration-2026-10-19T10-01-00-007", commit=None, dirty=True)
    c = export(tmp_path, "c.json", run_id="calibration-2026-10-19T11-00-00-000", commit=None, in_git=False)
    res = add(run, iid, a, "--run", str(b), "--run", str(c))
    assert res["status"] == "success" and res["result"]["runs"] == 3
    shown = run("ideation", "result", "show", res["result"]["id"])
    notes = {r["run_id"]: r["reproducibility"] for r in shown["runs"]}
    assert notes["calibration-2026-10-19T09-14-22-481"]["reproducible"] is True
    assert "uncommitted" in notes["calibration-2026-10-19T10-01-00-007"]["note"]
    assert "not under git" in notes["calibration-2026-10-19T11-00-00-000"]["note"]
    assert all(not n["reproducible"] and n["note"].startswith("Not reproducible from a commit") for k, n in notes.items() if k != "calibration-2026-10-19T09-14-22-481")
    dup = add(run, iid, a, "--run", str(a))
    assert dup["status"] == "failure" and "given twice" in dup["reason"]


def test_tests_may_come_from_the_export_when_it_names_exactly_one_idea_version(ikb, run, tmp_path):
    iid, other = new(run), new(run, title="Another")
    kid = kbid.get(ikb)
    res = run("ideation", "result", "add", "--outcome", "supports", "--statement", "It held.", "--run",
              str(export(tmp_path, kb=kid, idea=iid, version=1)))
    assert res["status"] == "success" and res["result"]["tests"] == f"{iid}@1"
    none = run("ideation", "result", "add", "--outcome", "supports", "--statement", "It held.", "--run", str(export(tmp_path, "n.json")))
    assert none["status"] == "failure" and "pass --tests" in none["reason"]
    two = export(tmp_path, "two.json", kb=kid, idea=iid, version=1)
    data = json.loads(two.read_text())
    data["tests"].append({"kb": kid, "idea": other, "version": 1})
    two.write_text(json.dumps(data))
    several = run("ideation", "result", "add", "--outcome", "supports", "--statement", "It held.", "--run", str(two))
    assert several["status"] == "failure" and "name several" in several["reason"]
    chosen = add(run, other, two, statement="Chosen by --tests.")
    assert chosen["status"] == "success" and chosen["result"]["tests"] == f"{other}@1"
    # an export that names an idea version must match --tests
    wrong = add(run, other, export(tmp_path, "w.json", kb=kid, idea=iid, version=1), statement="Mismatch.")
    assert wrong["status"] == "failure" and "which is not" in wrong["reason"]


def test_a_kb_id_in_the_export_must_be_this_kbs(ikb, run, tmp_path):
    iid = new(run)
    kid = kbid.get(ikb)
    other = kbid.generate()
    res = add(run, iid, export(tmp_path, kb=other, idea=iid, version=1))
    assert res["status"] == "failure" and other in res["reason"] and kid in res["reason"]
    assert errors(ikb) == [] and not (ikb.root / "results").exists()
    # --tests with another KB's id is refused the same way
    long_form = run("ideation", "result", "add", "--tests", f"acadus-kb:{other}/{iid}@1", "--outcome", "supports",
                    "--statement", "x", "--run", str(export(tmp_path, "ok.json")))
    assert long_form["status"] == "failure" and other in long_form["reason"] and kid in long_form["reason"]
    ok = run("ideation", "result", "add", "--tests", f"acadus-kb:{kid}/{iid}@1", "--outcome", "supports",
             "--statement", "The long form of --tests is accepted.", "--run", str(export(tmp_path, "ok2.json")))
    assert ok["status"] == "success"
    # a KB without an id refuses an export that names one, and says it has none
    cfg = ikb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace(f'id = "{kid}"\n', ""))
    res = add(run, iid, export(tmp_path, "named.json", kb=kid, idea=iid, version=1), statement="No id here.")
    assert res["status"] == "failure" and kid in res["reason"] and "without an id" in res["reason"]
    assert add(run, iid, export(tmp_path, "unnamed.json"), statement="No kb named in the export.")["status"] == "success"
    # an export that lists this KB among others is recorded; the other entries are not this KB's business
    from acadus_kb import tomledit
    cfg.write_text(tomledit.set_value(cfg.read_text(), "kb", "id", kid))
    many = export(tmp_path, "many.json", kb=other, idea="idea-elsewhere-aaaaaa", version=3)
    data = json.loads(many.read_text())
    data["tests"].append({"kb": kid, "idea": iid, "version": 1})
    many.write_text(json.dumps(data))
    assert add(run, iid, many, statement="Listed among several knowledge bases.")["status"] == "success"


def test_every_validation_rule_for_results(ikb, run, tmp_path):
    iid = new(run)
    rid = add(run, iid, export(tmp_path))["result"]["id"]

    def put(mutate):
        from acadus_kb.markdown import join_doc, render_sections
        s = Store(ikb)
        original, notes = results.load(s, rid)
        fm = copy.deepcopy(original)
        mutate(fm)
        try:
            text = results.render(fm, notes)
        except (KeyError, TypeError):          # a record too broken to render: keep the old body, the schema says why
            text = join_doc(results.order(fm), render_sections({**results.derived_sections(original), "Notes": notes},
                                                               results.SECTIONS, tail="Notes"))
        s.write(results.rel_of(rid), text)
        return s.commit(Validator(ikb))

    def refused(mutate, needle):
        res = put(mutate)
        assert res["status"] == "failure" and needle in " ".join(res["errors"]), (needle, res)

    refused(lambda fm: fm.update(outcome="great"), "is not one of")
    refused(lambda fm: fm.update(tests="idea-nothing-aaaaaa@1"), "no idea 'idea-nothing-aaaaaa'")
    refused(lambda fm: fm.update(tests=f"{iid}@3"), "has no version 3")
    refused(lambda fm: fm.update(tests="not-a-ref"), "does not match")
    refused(lambda fm: fm.update(statement=" "), "")
    refused(lambda fm: fm.update(statement="fine\n## Notes\nsmuggled"), "## ")
    refused(lambda fm: fm.update(runs=[]), "should be non-empty")
    refused(lambda fm: fm["runs"][0].pop("ref"), "'ref' is a required property")
    refused(lambda fm: fm["runs"][0].update(ref="acadus:other/calibration/x"), "does not match the run's")
    refused(lambda fm: fm["runs"][0].update(ref="acadus:trust-study"), "does not match")
    refused(lambda fm: fm["runs"][0].pop("producer_id"), "'producer_id' is a required property")
    refused(lambda fm: fm["runs"][0].pop("run_id"), "'run_id' is a required property")
    refused(lambda fm: fm["runs"][0].pop("fingerprint"), "'fingerprint' is a required property")
    refused(lambda fm: fm["runs"][0]["fingerprint"].pop("inputs_hash"), "'inputs_hash' is a required property")
    refused(lambda fm: fm["runs"][0]["fingerprint"].pop("produced_at_commit"), "'produced_at_commit' is a required property")
    refused(lambda fm: fm["runs"][0]["fingerprint"].update(produced_at_commit=None), "a null commit needs")
    refused(lambda fm: fm.update(runs=[fm["runs"][0], fm["runs"][0]]), "cited twice")
    refused(lambda fm: fm["runs"][0]["artifacts"].append(fm["runs"][0]["artifacts"][0]), "duplicate artifact ids")
    refused(lambda fm: fm.update(authors=[]), "should be non-empty")
    # a null commit is fine for a dirty run and for a project outside git
    assert put(lambda fm: fm["runs"][0]["fingerprint"].update(produced_at_commit=None, produced_dirty=True))["status"] == "success"
    assert put(lambda fm: (fm["runs"][0]["fingerprint"].update(produced_at_commit=None, produced_dirty=False),
                           fm["runs"][0].update(in_git=False)))["status"] == "success"
    # a body that was edited by hand is caught
    p = ikb.root / "results" / f"{rid}.md"
    p.write_text(p.read_text().replace("## Runs\n", "## Runs\n\nHand-added line.\n", 1))
    assert any("## Runs does not match a fresh render" in e for e in errors(ikb))


def test_the_file_name_must_be_the_result_id_and_a_removed_notes_section_is_caught(ikb, run, tmp_path):
    iid = new(run)
    rid = add(run, iid, export(tmp_path))["result"]["id"]
    src = ikb.root / "results" / f"{rid}.md"
    text = src.read_text()
    wrong = ikb.root / "results" / "result-another-name-aaaaaa.md"
    wrong.write_text(text)
    assert any("file name does not match result_id" in e for e in errors(ikb))
    wrong.unlink()
    src.write_text(text.replace("## Notes", "## Remarks"))
    assert any("Notes" in e for e in errors(ikb))


def test_a_result_whose_idea_disappears_is_orphaned_on_read_and_never_invalid(ikb, run, tmp_path):
    iid = new(run)
    rid = add(run, iid, export(tmp_path))["result"]["id"]
    assert run("ideation", "result", "list")["results"][0]["orphaned"] is False
    (ikb.root / "ideas" / f"{iid}.md").unlink()
    index.update(ikb)
    assert errors(ikb) == [] and run("validate")["status"] == "success"
    listed = run("ideation", "result", "list")["results"]
    assert listed[0]["id"] == rid and listed[0]["orphaned"] is True
    shown = run("ideation", "result", "show", rid)
    assert shown["orphaned"] is True and shown["idea"] is None and "Orphaned" in shown["note"]
    got = tools.call(ikb, Ctx(), "get", {"id": rid})
    assert got["kind"] == "result" and got["orphaned"] is True and got["runs"][0]["reproducibility"]["reproducible"] is True
    # no edge once the idea is gone, the node stays
    assert rows(ikb, "SELECT count(*) FROM edges WHERE source_paper = ?", f"ideation:{rid}") == [(0,)]
    assert rows(ikb, "SELECT kind FROM nodes WHERE id = ?", rid) == [("result",)]
    # a result that tests a version the idea no longer lists is orphaned the same way
    other = new(run, title="Other idea")
    r2 = add(run, other, export(tmp_path, "o.json"), statement="Tests the other idea.")["result"]["id"]
    fm, notes = ops.load(Store(ikb), other)
    fm["version"], fm["versions"] = 1, []
    p = ikb.root / "results" / f"{r2}.md"
    p.write_text(p.read_text().replace(f"{other}@1", f"{other}@7").replace("version 1.", "version 7."))
    row = [r for r in run("ideation", "result", "list", "--idea", other)["results"] if r["id"] == r2][0]
    assert row["orphaned"] is True
    assert run("ideation", "result", "list", "--idea", "nope")["status"] == "failure"


def test_the_gate_checks_a_changed_result_but_not_an_unchanged_one_whose_idea_went(ikb, run, tmp_path):
    iid = new(run)
    rid = add(run, iid, export(tmp_path))["result"]["id"]
    (ikb.root / "ideas" / f"{iid}.md").unlink()
    store = Store(ikb)
    fm, notes = results.load(store, rid)
    store.write(results.rel_of(rid), results.render({**fm, "outcome": "mixed"}, notes))
    res = store.commit(Validator(ikb))
    assert res["status"] == "failure" and "no idea" in " ".join(res["errors"])


# Status proposals --------------------------------------------------------------------------

def proposals_of(kb, kind="ideation-status"):
    return [p for p in open_proposals(Store(kb)) if p["kind"] == kind]


def test_a_result_files_a_status_proposal_by_the_rules_and_never_sets_the_status(ikb, run, tmp_path):
    iid = new(run)
    assert run("ideation", "status", iid, "active")["status"] == "success"
    res = add(run, iid, export(tmp_path))
    prop = res["status_proposal"]
    assert prop["status"] == "tested" and prop["previous"] == "active" and prop["filed"] is True
    (p,) = proposals_of(ikb)
    assert p["patch"] == {"idea_id": iid, "status": "tested", "result": res["result"]["id"]} and p["created_by"] == "ideation-result"
    assert res["result"]["id"] in p["rationale"] and p["evidence"][0]["paper_id"] == res["result"]["id"]
    assert p["evidence"][0]["quote"] == "Calibration error fell by a third when uncertainty was shown."
    assert errors(ikb) == []
    assert ops.load(Store(ikb), iid)[0]["status"] == "active"           # never applied by the machine
    assert run("ideation", "suggestions")["suggestions"][0]["id"] == p["id"]
    # a second result has its own proposal; once the first is approved, the second is obsolete
    again = add(run, iid, export(tmp_path, "b.json", run_id="calibration-2"), statement="Another run agrees.")
    assert again["status_proposal"]["proposal"] != p["id"] and again["status_proposal"]["filed"] is True
    assert len(proposals_of(ikb)) == 2
    assert run("ideation", "accept", p["id"])["status"] == "success"
    assert ops.load(Store(ikb), iid)[0]["status"] == "tested"
    late = run("ideation", "accept", again["status_proposal"]["proposal"])
    assert late["status"] == "obsolete"
    assert proposals_of(ikb) == []
    supports = add(run, iid, export(tmp_path, "c.json", run_id="calibration-3"), statement="Once more, as expected.")
    assert supports["status_proposal"] is None and proposals_of(ikb) == []
    mixed = add(run, iid, export(tmp_path, "d.json", run_id="calibration-4"), outcome="mixed", statement="Mixed picture.")
    assert mixed["status_proposal"] is None
    against = add(run, iid, export(tmp_path, "e.json", run_id="calibration-5"), outcome="contradicts",
                  statement="With novices the error doubled.")
    assert against["status_proposal"]["status"] == "revised" and against["status_proposal"]["previous"] == "tested"
    assert ops.load(Store(ikb), iid)[0]["status"] == "tested"
    # revised, abandoned, and draft-to-tested for every outcome
    for status in ("revised", "abandoned"):
        other = new(run, title=f"Idea {status}")
        run("ideation", "status", other, status)
        assert add(run, other, export(tmp_path, f"{status}.json", run_id=f"r-{status}"),
                   outcome="contradicts", statement=f"Result for {status}.")["status_proposal"] is None
    for outcome in ("supports", "contradicts", "mixed", "inconclusive"):
        other = new(run, title=f"Draft {outcome}")
        got = add(run, other, export(tmp_path, f"{outcome}.json", run_id=f"d-{outcome}"), outcome=outcome,
                  statement=f"A {outcome} result.")["status_proposal"]
        assert got["status"] == "tested" and got["previous"] == "draft"


def test_rejecting_one_results_proposal_never_suppresses_another_results(ikb, run, tmp_path):
    iid = new(run)
    first = add(run, iid, export(tmp_path))["status_proposal"]
    assert first["filed"] is True and run("ideation", "drop", first["proposal"])["status"] == "success"
    second = add(run, iid, export(tmp_path, "b.json", run_id="calibration-2"), statement="Another run.")["status_proposal"]
    assert second["filed"] is True and second["proposal"] != first["proposal"]
    assert [p["id"] for p in proposals_of(ikb)] == [second["proposal"]]
    assert run("ideation", "accept", second["proposal"])["status"] == "success"
    assert ops.load(Store(ikb), iid)[0]["status"] == "tested"


# Index and get -----------------------------------------------------------------------------

def test_results_are_nodes_with_fts_an_edge_to_the_idea_and_their_own_table(ikb, run, tmp_path):
    iid = new(run)
    rid = add(run, iid, export(tmp_path), statement="Glimmerwort shrank the calibration error by a third.")["result"]["id"]
    index.update(ikb)
    assert rows(ikb, "SELECT kind, label, status FROM nodes WHERE id = ?", rid) == [
        ("result", "Glimmerwort shrank the calibration error by a third.", "supports")]
    assert rows(ikb, "SELECT idea_id, version, outcome, runs FROM ideation_results") == [(iid, 1, "supports", 1)]
    assert rows(ikb, "SELECT src, dst, relation, source_paper FROM edges WHERE src = ?", rid) == [
        (rid, iid, "tests", f"ideation:{rid}")]
    hits = tools.call(ikb, Ctx(), "search", {"query": "glimmerwort"})["results"]
    assert [(h["id"], h["kind"]) for h in hits] == [(rid, "result")]
    assert [h["id"] for h in tools.call(ikb, Ctx(), "search", {"query": "calibration", "kind": "result"})["results"]] == [rid]
    near = tools.call(ikb, Ctx(), "neighbors", {"id": iid})
    assert rid in {n["id"] for n in near["nodes"]}
    back = tools.call(ikb, Ctx(), "neighbors", {"id": rid, "relation": "tests", "direction": "out"})
    assert iid in {n["id"] for n in back["nodes"]}
    walk = tools.call(ikb, Ctx(), "path", {"a": rid, "b": iid})
    assert walk["found"] and walk["hops"][0]["relation"] == "tests"
    # edits reindex that result only, and removing the file drops every row
    p = ikb.root / "results" / f"{rid}.md"
    p.write_text(p.read_text().rstrip("\n") + "\nZyxwaldo note.\n")
    assert [h["id"] for h in tools.call(ikb, Ctx(), "search", {"query": "zyxwaldo"})["results"]] == [rid]
    p.unlink()
    index.update(ikb)
    assert rows(ikb, "SELECT count(*) FROM ideation_results") == [(0,)] and rows(ikb, "SELECT count(*) FROM nodes WHERE id = ?", rid) == [(0,)]
    assert rows(ikb, "SELECT count(*) FROM edges WHERE source_paper = ?", f"ideation:{rid}") == [(0,)]


def test_one_malformed_result_does_not_stop_the_others(ikb, run, tmp_path):
    iid = new(run)
    good = add(run, iid, export(tmp_path))["result"]["id"]
    (ikb.root / "results" / "result-broken-aaaaaa.md").write_text("---\nresult_id: [\n---\n")
    index.update(ikb, full=True)
    assert rows(ikb, "SELECT id FROM ideation_results") == [(good,)]
    assert any("result-broken-aaaaaa.md is not indexed" in p["reason"] for p in extensions.problems(ikb))


def test_get_on_an_idea_lists_its_results_and_get_on_a_result_returns_it_with_notes(ikb, run, tmp_path):
    iid = new(run)
    run("ideation", "edit", iid, "--statement", "Visible uncertainty improves trust calibration for novices.")
    r1 = add(run, iid, export(tmp_path), statement="Version one held up.", version=1)["result"]["id"]
    r2 = add(run, iid, export(tmp_path, "b.json", run_id="b", commit=None, dirty=True), "--run", str(export(tmp_path, "c.json", run_id="c")),
             outcome="mixed", statement="Version two is mixed.", version=2)["result"]["id"]
    idea = tools.call(ikb, Ctx(), "get", {"id": iid})
    assert [(r["id"], r["outcome"], r["version"], r["runs"], r["orphaned"]) for r in idea["results"]] == [
        (r1, "supports", 1, 1, False), (r2, "mixed", 2, 2, False)]
    assert idea["results"][0]["statement"] == "Version one held up."
    got = tools.call(ikb, Ctx(), "get", {"id": r2})
    assert got["kind"] == "result" and got["outcome"] == "mixed" and got["orphaned"] is False
    assert got["idea"]["id"] == iid and got["idea"]["current_version"] == 2 and got["tests_ref"].endswith(f"{iid}@2")
    notes = [r["reproducibility"]["reproducible"] for r in got["runs"]]
    assert notes == [False, True] and got["runs"][0]["reproducibility"]["note"].startswith("Not reproducible from a commit")
    first = tools.call(ikb, Ctx(), "get", {"id": r1})
    assert first["idea"]["statement_tested"] == "Visible uncertainty improves trust calibration."
    assert run("ideation", "show", iid)["results"][0]["id"] == r1
    assert run("ideation", "result", "show", r1)["status"] == "success"
    assert run("ideation", "result", "show", "result-nope-aaaaaa")["status"] == "failure"
    assert [r["id"] for r in run("ideation", "result", "list")["results"]] == [r2, r1] or {r["id"] for r in run("ideation", "result", "list")["results"]} == {r1, r2}
    assert [r["id"] for r in run("ideation", "result", "list", "--idea", iid)["results"]] and run("ideation", "result", "list", "--limit", "1")["total"] == 2


def test_result_add_refuses_what_it_should(ikb, run, tmp_path):
    iid = new(run)
    ok = export(tmp_path)
    for argv, needle in (
            (["--tests", f"{iid}@9"], "has no version 9"),
            (["--tests", "idea-ghost-aaaaaa@1"], "no idea 'idea-ghost-aaaaaa'"),
            (["--tests", "garbage"], "not an idea version reference"),
            (["--tests", f"{iid}@1", "--statement", "## Heading"], "## "),
    ):
        args = {"--statement": "x", **dict(zip(argv[::2], argv[1::2]))}
        res = run("ideation", "result", "add", "--tests", args.get("--tests", f"{iid}@1"), "--outcome", "supports",
                  "--statement", args["--statement"], "--run", str(ok))
        assert res["status"] == "failure" and needle in res["reason"], (argv, res)
    bad_format = export(tmp_path, "f.json", format="acadus-run/9")
    res = add(run, iid, bad_format)
    assert res["status"] == "failure" and "unknown run export format 'acadus-run/9'" in res["reason"]
    (tmp_path / "junk.json").write_text("not json")
    assert add(run, iid, tmp_path / "junk.json")["status"] == "failure"
    assert add(run, iid, tmp_path / "missing.json")["status"] == "failure"
    assert not (ikb.root / "results").exists() or not list((ikb.root / "results").glob("*.md"))
    assert proposals_of(ikb) == []


# MCP ---------------------------------------------------------------------------------------

def test_mcp_result_tools_and_roles(ikb, run, tmp_path):
    names = lambda role: [t.name for t in asyncio.run(build_server(ikb, role=role).list_tools())]
    assert {"results", "trajectory"} <= set(names("reader")) and "result_record" not in names("reader")
    assert "result_record" in names("contributor")
    offered = tools.for_kb(ikb)
    assert offered["result_record"].writes and offered["result_record"].min_role == "contributor"
    assert not offered["results"].writes and not offered["trajectory"].writes
    assert {"results", "trajectory"} <= set(tools.ask_tools_for(ikb)) and "result_record" not in tools.ask_tools_for(ikb)
    iid = new(run)
    kid = kbid.get(ikb)
    data = json.loads(export(tmp_path, kb=kid, idea=iid, version=1).read_text())
    with pytest.raises(ToolError):
        tools.call(ikb, Ctx(role="reader"), "result_record", {"tests": f"{iid}@1", "outcome": "supports", "statement": "s", "runs": [data]})
    res = tools.call(ikb, Ctx(role="contributor"), "result_record", {"tests": "", "outcome": "supports",
                                                                      "statement": "Recorded by an agent.", "runs": [data]})
    assert res["status"] == "success" and res["result"]["tests"] == f"{iid}@1" and res["status_proposal"]["status"] == "tested"
    bad = tools.call(ikb, Ctx(role="contributor"), "result_record", {"tests": f"{iid}@1", "outcome": "supports",
                                                                      "statement": "s", "runs": [{**data, "format": "x"}]})
    assert bad["status"] == "failure" and "unknown run export format" in bad["error"]
    listed = tools.call(ikb, Ctx(), "results", {})
    assert listed["total"] == 1 and listed["results"][0]["id"] == res["result"]["id"]
    assert tools.call(ikb, Ctx(), "results", {"idea": iid})["total"] == 1
    assert tools.call(ikb, Ctx(), "results", {"idea": "idea-other-aaaaaa"})["total"] == 0
    assert tools.call(ikb, Ctx(), "trajectory", {"idea": iid})["idea"]["id"] == iid
    # a KB that does not enable ideation has none of it
    run("extensions", "disable", "ideation")
    plain_kb = KB(ikb.root)
    assert not {"results", "trajectory", "result_record"} & set(tools.for_kb(plain_kb))
    assert not {"results", "trajectory"} & set(tools.ask_tools_for(plain_kb))


# The trajectory ----------------------------------------------------------------------------

def test_the_trajectory_of_an_idea_with_a_fork_two_versions_a_session_grounding_and_a_result(ikb, run, tmp_path):
    kb = ikb
    store = Store(kb)
    sess = sessions.create(store, title="Review latency", who=ME, now="2026-10-01T09:00:00Z")
    sid = sess["session_id"]
    sessions.append_turn(store, sid, ME, "I think triage bots cut review latency.", now="2026-10-01T09:01:00Z")
    sessions.append_turn(store, sid, "assistant", "The KB has a claim on that.", now="2026-10-01T09:02:00Z", reply_to=1)
    assert store.commit(Validator(kb))["status"] == "success"
    filed = tools.call(kb, Ctx(role="contributor", source="agent"), "idea_suggest", {
        "type": "hypothesis", "label": "Triage cuts latency", "statement": "Triage bots cut review latency.",
        "rationale": "said in session", "session": sid, "turns": [1],
        "grounding": [{"target": CLAIM, "relation": "supports", "evidence": QUOTE}]})
    iid = run("ideation", "accept", filed["proposal"])["applied"]["idea"]
    run("ideation", "edit", iid, "--statement", "Triage bots cut review latency in field deployments.")
    fork = run("ideation", "fork", iid, "--title", "Triage cuts latency for novices")["idea"]["id"]
    grand = run("ideation", "fork", fork, "--title", "Triage for novice reviewers")["idea"]["id"]
    chain = [grand]
    for n in range(4):                                                    # a chain longer than the depth of 3
        chain.append(run("ideation", "fork", chain[-1], "--title", f"Further step {n} of the chain")["idea"]["id"])
    parent = new(run, title="Where it started", statement="Review latency is a problem worth a study.")
    assert run("ideation", "link", iid, parent, "--relation", "refines")["status"] == "success"
    newer = new(run, title="A replacement", statement="Triage bots with risk scores replace plain triage.")
    assert run("ideation", "link", newer, iid, "--relation", "supersedes")["status"] == "success"
    assert run("ideation", "link", newer, iid, "--relation", "depends-on")["status"] == "success"      # not followed
    r1 = add(run, iid, export(tmp_path), statement="Version two held in the field.", version=2)
    pid = r1["status_proposal"]["proposal"]
    assert run("ideation", "accept", pid, "--note", "agreed")["status"] == "success"
    r2 = add(run, iid, export(tmp_path, "b.json", run_id="calibration-2", commit=None, dirty=True), outcome="contradicts",
             statement="With novices it did not.", version=2)
    assert r2["status_proposal"]["status"] == "revised"
    assert run("ideation", "drop", r2["status_proposal"]["proposal"])["status"] == "success"

    res = run("ideation", "trajectory", iid)
    assert res["status"] == "success" and res["idea"]["id"] == iid and res["idea"]["version"] == 2
    events = res["events"]
    assert events == sorted(events, key=lambda e: e["at"]) or [e["at"] for e in events] == sorted(e["at"] for e in events)
    assert all({"at", "kind"} <= set(e) for e in events)
    by = lambda kind: [e for e in events if e["kind"] == kind]
    assert [(e["version"], e["statement"]) for e in by("version")] == [
        (1, "Triage bots cut review latency."), (2, "Triage bots cut review latency in field deployments.")]
    (g,) = by("grounding")
    assert (g["target"], g["layer"], g["relation"], g["by"]) == (CLAIM, "local", "supports", ME) and g["evidence"] == QUOTE
    (s,) = by("session")
    assert s["session"] == sid and s["title"] == "Review latency" and [t["n"] for t in s["turns"]] == [1] and s["at"] == "2026-10-01T09:01:00Z"
    related = {(e["direction"], e["idea"]): e for e in by("related-idea")}
    assert related[("ancestor", parent)]["relations"] == ["refines"] and related[("ancestor", parent)]["depth"] == 1
    assert related[("descendant", fork)]["relations"] == ["derived-from"] and related[("descendant", fork)]["version"] == 2
    assert related[("descendant", grand)]["depth"] == 2 and related[("descendant", chain[1])]["depth"] == 3
    assert ("descendant", chain[2]) not in related and ("descendant", chain[3]) not in related      # depth 3, no more
    assert related[("descendant", newer)]["relations"] == ["supersedes"] and len([k for k in related if k[1] == newer]) == 1
    results_ = by("result")
    assert sorted((e["outcome"], len(e["runs"])) for e in results_) == [("contradicts", 1), ("supports", 1)]
    by_outcome = {e["outcome"]: e for e in results_}
    assert by_outcome["supports"]["runs"][0]["ref"].startswith("acadus:trust-study/calibration/")
    assert by_outcome["supports"]["runs"][0]["reproducible"] is True and by_outcome["contradicts"]["runs"][0]["reproducible"] is False
    assert by_outcome["supports"]["version"] == 2 and by_outcome["supports"]["orphaned"] is False
    statuses = by("status")
    assert {(e["outcome"], e["status"]) for e in statuses} == {("approved", "tested"), ("rejected", "revised")}
    approved = [e for e in statuses if e["outcome"] == "approved"][0]
    assert approved["previous"] == "draft" and approved["note"] == "agreed" and approved["proposal"] == pid
    assert "note" not in res                                              # grounded: no "No grounding yet."
    # the same through the tool, and from the other end of the fork
    assert tools.call(kb, Ctx(), "trajectory", {"idea": iid})["events"] == events
    back = run("ideation", "trajectory", fork)
    anc = [e for e in back["events"] if e["kind"] == "related-idea" and e["direction"] == "ancestor"]
    assert [(e["idea"], e["depth"]) for e in anc] == [(iid, 1), (parent, 2)]
    assert back["note"] == model.NO_GROUNDING
    assert run("ideation", "trajectory", "idea-ghost-aaaaaa")["status"] == "failure"
    # read-only: nothing changed on disk
    before = {p: p.read_bytes() for p in kb.root.rglob("*") if p.is_file() and ".acadus-kb" not in p.parts and ".git" not in p.parts}
    run("ideation", "trajectory", iid)
    assert before == {p: p.read_bytes() for p in kb.root.rglob("*") if p.is_file() and ".acadus-kb" not in p.parts and ".git" not in p.parts}


def test_the_trajectory_survives_a_cycle_a_missing_session_and_a_missing_link_target(ikb, run):
    a, b = new(run, title="Alpha"), new(run, title="Beta")
    run("ideation", "link", a, b, "--relation", "refines")
    store = Store(ikb)
    fm, notes = ops.load(store, b)
    fm["links"] = [{"idea": a, "relation": "refines"}]                     # a cycle, written past the gate on purpose
    fm["sources"] = [{"session": "session-20260101-aaaaaa", "turns": [1]}]
    ops.put(store, fm, notes)
    store.commit(Validator(ikb))
    res = run("ideation", "trajectory", a)
    assert res["status"] == "success"
    assert [(e["idea"], e["direction"]) for e in res["events"] if e["kind"] == "related-idea"] == [(b, "ancestor")] or \
        {(e["idea"], e["direction"]) for e in res["events"] if e["kind"] == "related-idea"} == {(b, "ancestor"), (b, "descendant")}
    res = run("ideation", "trajectory", b)
    assert [e["missing"] for e in res["events"] if e["kind"] == "session"] == [True]


# Packaging ---------------------------------------------------------------------------------

def test_the_extension_declares_results_and_its_hook():
    ext = extensions.installed()["ideation"]
    assert "results" in ext.record_dirs and "result" in ext.schemas and callable(ext.on_enable)
    assert "result" in ext.node_kinds and extensions.problems() == []
    assert set(ext.ask_tools) >= {"results", "trajectory"}
    assert json.loads(extensions.packaged_text(ext, "schema/result.schema.json"))["$id"] == "result.schema.json"


def test_a_kb_that_never_enables_ideation_gets_no_id_no_folder_and_unchanged_upstreams_output(golden_kb, run):
    before = (golden_kb.root / "acadus-kb.toml").read_bytes()
    assert run("id")["id"] is None and run("upstreams")["upstreams"] == []
    assert run("validate")["status"] == "success" and run("doctor")["status"] in ("success", "failure")
    assert (golden_kb.root / "acadus-kb.toml").read_bytes() == before
    assert not (golden_kb.root / "results").exists()
    assert not any(c["check"] == "kb id" for c in doctor.check(golden_kb)["checks"])


# Review fixes ------------------------------------------------------------------------------

def last_commit(root):
    out = subprocess.run(["git", "-C", str(root), "show", "--name-only", "--format=%s", "HEAD"], capture_output=True, text=True).stdout
    lines = [l for l in out.splitlines() if l]
    return lines[0], lines[1:]


def git_log(root):
    return subprocess.run(["git", "-C", str(root), "log", "--format=%s", "--name-only"], capture_output=True, text=True).stdout


def test_evidence_kinds_are_owned_by_extensions_and_any_other_kind_is_an_error(golden_kb, run, tmp_path, monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)
    from acadus_kb.proposals import file_proposal

    def file(kb, evidence):
        store = Store(kb)
        file_proposal(store, "add-alias", "s", "r", evidence, {"slug": CONCEPT, "alias": "pr triage"})
        return store.commit(Validator(kb))

    # a core-only KB: evidence without a kind is looked up as a paper, exactly as before; any kind is an error
    res = file(golden_kb, [{"paper_id": "nothing-aaaaaa", "quote": "q"}])
    assert res["status"] == "failure" and "evidence names unknown paper 'nothing-aaaaaa'" in " ".join(res["errors"])
    for p in (golden_kb.root / "proposals" / "open").glob("*.json"):
        p.unlink()
    res = file(golden_kb, [{"paper_id": "result-x-aaaaaa", "kind": "result", "quote": "q"}])
    assert res["status"] == "failure" and "evidence has unknown kind 'result'" in " ".join(res["errors"])
    for p in (golden_kb.root / "proposals" / "open").glob("*.json"):
        p.unlink()
    res = file(golden_kb, [{"paper_id": "nothing-aaaaaa", "kind": "paper", "quote": "q"}])
    assert res["status"] == "failure" and "unknown paper" in " ".join(res["errors"])
    for p in (golden_kb.root / "proposals" / "open").glob("*.json"):
        p.unlink()
    # ideation owns `result`: an existing result passes, a missing one and any other kind do not
    run("extensions", "enable", "ideation")
    kb = KB(golden_kb.root)
    iid = new(run)
    rid = add(run, iid, export(tmp_path))["result"]["id"]
    for p in (kb.root / "proposals" / "open").glob("*.json"):
        p.unlink()
    assert file(kb, [{"paper_id": rid, "kind": "result", "quote": "q"}])["status"] == "success"
    for p in (kb.root / "proposals" / "open").glob("*.json"):
        p.unlink()
    res = file(kb, [{"paper_id": "result-ghost-aaaaaa", "kind": "result", "quote": "q"}])
    assert res["status"] == "failure" and "unknown result 'result-ghost-aaaaaa'" in " ".join(res["errors"])
    for p in (kb.root / "proposals" / "open").glob("*.json"):
        p.unlink()
    res = file(kb, [{"paper_id": "x", "kind": "bogus", "quote": "q"}])
    assert res["status"] == "failure" and "unknown kind 'bogus'" in " ".join(res["errors"])


def test_failed_runs_are_refused_unless_allowed_and_then_file_no_status_proposal(ikb, run, tmp_path):
    iid = new(run)
    for name, patch, needle in (("code", {"exit_code": 2}, "exited with code 2"),
                                ("timeout", {"timed_out": True}, "timed out"),
                                ("cancel", {"cancelled": True}, "was cancelled")):
        data = json.loads(export(tmp_path, f"{name}.json", run_id=f"r-{name}").read_text())
        data["run"].update(patch)
        path = tmp_path / f"{name}.json"
        path.write_text(json.dumps(data))
        res = add(run, iid, path)
        assert res["status"] == "failure" and needle in res["reason"] and "--allow-failed-runs" in res["reason"]
    assert not (ikb.root / "results").exists() and proposals_of(ikb) == []
    path = tmp_path / "code.json"
    ok = add(run, iid, path, "--allow-failed-runs")
    assert ok["status"] == "success" and ok["status_proposal"] is None and proposals_of(ikb) == []
    shown = run("ideation", "result", "show", ok["result"]["id"])
    (r,) = shown["runs"]
    assert r["failed"] is True and r["exit_code"] == 2 and r["reproducibility"]["failed"] is True
    assert r["reproducibility"]["note"].startswith("This run failed (exited with code 2).") and "FAILED" in (ikb.root / "results" / f"{ok['result']['id']}.md").read_text()
    assert errors(ikb) == []
    # one failed run among good ones is enough to file nothing; the tool has the same switch
    good = json.loads(export(tmp_path, "good.json", run_id="r-good").read_text())
    bad = json.loads(path.read_text())
    ctx = Ctx(role="contributor")
    res = tools.call(ikb, ctx, "result_record", {"tests": f"{iid}@1", "outcome": "supports", "statement": "s", "runs": [good, bad]})
    assert res["status"] == "failure" and "exited with code 2" in res["error"]
    res = tools.call(ikb, ctx, "result_record", {"tests": f"{iid}@1", "outcome": "supports", "statement": "Mixed runs.",
                                                  "runs": [good, bad], "allow_failed_runs": True})
    assert res["status"] == "success" and res["status_proposal"] is None
    # the validator keeps `failed` honest
    rid = res["result"]["id"]
    store = Store(ikb)
    fm, notes = results.load(store, rid)
    fm["runs"][1].pop("failed")
    store.write(results.rel_of(rid), results.render(fm, notes))
    refused = store.commit(Validator(ikb))
    assert refused["status"] == "failure" and "`failed` must be true" in " ".join(refused["errors"])


def test_a_commit_is_a_full_object_id_and_a_project_outside_git_has_none(ikb, run, tmp_path):
    iid = new(run)
    for commit in ("3f1c9a7", "3F1C9A7B52E04D8A6C1F90B3E7D2A4C58B6E0F19", COMMIT[:-1], COMMIT + "0"):
        res = add(run, iid, export(tmp_path, commit=commit))
        assert res["status"] == "failure" and "producedAtCommit" in res["reason"], commit
    sha256 = "a" * 64
    assert add(run, iid, export(tmp_path, "s.json", commit=sha256, run_id="r-sha256"))["status"] == "success"
    res = add(run, iid, export(tmp_path, "g.json", in_git=False, run_id="r-ingit"), statement="Contradiction.")
    assert res["status"] == "failure" and "`in_git: false` and a commit contradict" in res["reason"]
    # a hand edit that shortens the commit is refused by the gate
    rid = [r for r in run("ideation", "result", "list")["results"]][0]["id"]
    store = Store(ikb)
    fm, notes = results.load(store, rid)
    fm["runs"][0]["fingerprint"]["produced_at_commit"] = "3f1c9a7"
    store.write(results.rel_of(rid), results.render(fm, notes))
    assert store.commit(Validator(ikb))["status"] == "failure"


def test_the_id_reaches_git_when_the_config_has_no_other_change(plain, run):
    root = plain.root
    assert subprocess.run(["git", "-C", str(root), "status", "--porcelain"], capture_output=True, text=True).stdout == ""
    res = run("id", "--create")
    assert res["git"]["committed"] is True
    assert last_commit(root) == ("Give this knowledge base a stable id", ["acadus-kb.toml"])
    assert subprocess.run(["git", "-C", str(root), "status", "--porcelain", "--", "acadus-kb.toml"],
                          capture_output=True, text=True).stdout == ""
    res = run("id", "--reset")
    assert res["git"]["committed"] is True and last_commit(root) == ("Give this knowledge base a new stable id", ["acadus-kb.toml"])
    assert run("id", "--create")["created"] is False
    # another uncommitted change in the config: nothing is committed, and the output says what to do
    cfg = root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[web]\nport = 8123\n")
    head = git_log(root)
    res = run("id", "--reset")
    assert res["git"]["committed"] is False and "commit it so that mirrors, the org server, and clones see the id" in res["git"]["note"]
    assert git_log(root) == head


def test_enabling_ideation_commits_the_config_when_it_was_clean(plain, run):
    root = plain.root
    assert subprocess.run(["git", "-C", str(root), "status", "--porcelain"], capture_output=True, text=True).stdout == ""
    res = run("extensions", "enable", "ideation")
    assert res["on_enable"]["git"]["committed"] is True
    assert last_commit(root) == ("Give this knowledge base a stable id", ["acadus-kb.toml"])
    assert subprocess.run(["git", "-C", str(root), "show", "HEAD:acadus-kb.toml"], capture_output=True, text=True).stdout.count("kb-") == 1


def test_a_kb_outside_git_says_nothing_about_committing(tmp_path, monkeypatch, run):
    root = tmp_path / "nogit"
    init(root, name="No git", git=False)
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    assert not (root / ".git").exists()
    res = run("id", "--create")
    assert res["git"] == {"committed": False}


def test_a_trajectory_finds_a_result_whose_file_name_does_not_match(ikb, run, tmp_path):
    iid = new(run)
    rid = add(run, iid, export(tmp_path))["result"]["id"]
    (ikb.root / "results" / f"{rid}.md").rename(ikb.root / "results" / "result-renamed-aaaaaa.md")
    events = run("ideation", "trajectory", iid)["events"]
    assert [e["result"] for e in events if e["kind"] == "result"] == [rid]
    assert run("get", iid)["results"][0]["id"] == rid


def test_export_paths_and_hashes_are_sane_and_each_output_hash_is_kept_once(ikb, run, tmp_path):
    iid = new(run)

    def attempt(mutate, needle):
        data = json.loads(export(tmp_path).read_text())
        mutate(data)
        with pytest.raises(KBError) as e:
            results.run_from_export(data)
        assert needle in str(e.value), (needle, str(e.value))
    attempt(lambda d: d["producer"]["artifacts"][0].update(path="/etc/passwd"), "is absolute")
    attempt(lambda d: d["producer"]["artifacts"][0].update(path="C:/data/out.json"), "is absolute")
    attempt(lambda d: d["producer"]["artifacts"][0].update(path="../out.json"), "leaves the project")
    attempt(lambda d: d["producer"]["artifacts"][0].update(path="out/../../x"), "leaves the project")
    attempt(lambda d: d["producer"]["artifacts"][0].update(path="out\\x.json"), "backslash")
    attempt(lambda d: d["producer"].update(script="/bin/sh"), "script '/bin/sh' is absolute")
    attempt(lambda d: d["producer"].update(inputs=["data/a.csv", "../secret"]), "inputs[1] '../secret' leaves")
    attempt(lambda d: d["fingerprint"]["outputsHash"].update(ghost="abc"), "does not declare: ghost")
    entry, _ = results.run_from_export(json.loads(export(tmp_path).read_text()))
    assert all("outputs_hash" not in a for a in entry["artifacts"])
    assert entry["fingerprint"]["outputs_hash"]["calibration-error"] == "41d0a9c2b7e8f351"
    rid = add(run, iid, export(tmp_path))["result"]["id"]
    text = (ikb.root / "results" / f"{rid}.md").read_text()
    assert text.count("41d0a9c2b7e8f351") == 1 and "41d0a9c2b7e8" in text          # once in the frontmatter, short in the table
    # a hand edit with a path that leaves the project, or a hash for an undeclared artifact, is refused
    store = Store(ikb)
    fm, notes = results.load(store, rid)
    fm["runs"][0]["artifacts"][0]["path"] = "../x"
    fm["runs"][0]["fingerprint"]["outputs_hash"]["ghost"] = "abc"
    store.write(results.rel_of(rid), results.render(fm, notes))
    res = store.commit(Validator(ikb))
    assert res["status"] == "failure" and "leaves the project" in " ".join(res["errors"]) and "ghost" in " ".join(res["errors"])


def test_script_and_inputs_are_kept_in_each_run_entry(ikb, run, tmp_path):
    iid = new(run)
    rid = add(run, iid, export(tmp_path))["result"]["id"]
    (r,) = results.load(Store(ikb), rid)[0]["runs"]
    assert r["script"] == "scripts/calibration.py" and r["inputs"] == ["data/sessions.csv"]
    assert run("ideation", "result", "show", rid)["runs"][0]["script"] == "scripts/calibration.py"


def test_the_export_schema_names_the_field_and_caps_the_size(ikb, run, tmp_path):
    from pathlib import Path
    schema = json.loads((Path(results.__file__).parent / "schema" / "run-export.schema.json").read_text())
    assert schema["$id"] == "run-export.schema.json" and schema["properties"]["producer"]["properties"]["artifacts"]["items"]["properties"]["kind"]["enum"] == ["figure", "value"]
    assert (ikb.root / "schema" / "ideation" / "run-export.schema.json").exists()

    def refused(mutate, needle):
        data = json.loads(export(tmp_path).read_text())
        mutate(data)
        with pytest.raises(KBError) as e:
            results.run_from_export(data, "export A")
        assert str(e.value).startswith("export A: ") and needle in str(e.value), str(e.value)
    refused(lambda d: d["producer"]["artifacts"][1].update(kind="chart"), "producer.artifacts.1.kind")
    refused(lambda d: d["producer"]["artifacts"][0].pop("path"), "producer.artifacts.0.path is required")
    refused(lambda d: d["run"].update(run_id="has space"), "run.run_id 'has space' does not match")
    refused(lambda d: d["fingerprint"].update(producedDirty="no"), "fingerprint.producedDirty")
    refused(lambda d: d.update(tests=[{"kb": "kb-x", "idea": "idea-a-aaaaaa", "version": 1}]), "tests.0.kb")
    refused(lambda d: d["run"].update(duration_ms=-1), "run.duration_ms")
    # null is allowed where the plugin writes it, and absent keys mean the Kotlin defaults
    data = json.loads(export(tmp_path).read_text())
    data["run"].update(timestamp=None, duration_ms=None, env_signature=None)
    data["fingerprint"].update(producedAtIso=None)
    data["run"].pop("exit_code")
    data["fingerprint"].pop("producedDirty", None)
    entry, _ = results.run_from_export(data)
    assert entry["exit_code"] == 0 and entry["fingerprint"]["produced_dirty"] is False and "failed" not in entry
    big = tmp_path / "big.json"
    data = json.loads(export(tmp_path).read_text())
    data["producer"]["script"] = "x" * 10
    data["extra"] = "y" * 1_100_000
    big.write_text(json.dumps(data))
    res = add(run, new(run, title="Big"), big)
    assert res["status"] == "failure" and "over 1000 KB" in res["reason"]
    res = tools.call(ikb, Ctx(role="contributor"), "result_record", {"tests": "", "outcome": "supports", "statement": "s",
                                                                      "runs": [data]})
    assert res["status"] == "failure" and "over 1000 KB" in res["error"]


def test_list_says_why_a_result_is_orphaned(ikb, run, tmp_path):
    iid = new(run)
    add(run, iid, export(tmp_path))
    (ikb.root / "ideas" / f"{iid}.md").unlink()
    (row,) = run("ideation", "result", "list")["results"]
    assert row["orphaned"] is True and row["orphaned_reason"] == f"no idea {iid!r} in this knowledge base"
    assert tools.call(ikb, Ctx(), "results", {})["results"][0]["orphaned_reason"] == row["orphaned_reason"]
    other = new(run, title="Other")
    rid = add(run, other, export(tmp_path, "o.json"), statement="Other idea.")["result"]["id"]
    p = ikb.root / "results" / f"{rid}.md"
    p.write_text(p.read_text().replace(f"{other}@1", f"{other}@4"))
    row = [r for r in run("ideation", "result", "list", "--idea", other)["results"]][0]
    assert row["orphaned_reason"] == f"{other} has no version 4 (it is at version 1)"


def test_related_ideas_appear_once_with_every_relation(ikb, run):
    a, b, c = new(run, title="Alpha"), new(run, title="Beta"), new(run, title="Gamma")
    run("ideation", "link", a, b, "--relation", "refines")
    run("ideation", "link", a, b, "--relation", "derived-from")
    run("ideation", "link", b, a, "--relation", "supersedes")            # a cycle: b is an ancestor and a descendant
    run("ideation", "link", c, a, "--relation", "derived-from")
    events = [e for e in run("ideation", "trajectory", a)["events"] if e["kind"] == "related-idea"]
    assert sorted(e["idea"] for e in events) == sorted([b, c])
    (eb,) = [e for e in events if e["idea"] == b]
    assert eb["direction"] == "ancestor" and sorted(eb["relations"]) == ["derived-from", "refines", "supersedes"]
    (ec,) = [e for e in events if e["idea"] == c]
    assert ec["direction"] == "descendant" and ec["relations"] == ["derived-from"]


def test_tomledit_keeps_crlf_and_refuses_forms_it_cannot_edit(tmp_path):
    from acadus_kb import tomledit
    crlf = '# notes\r\n[kb]\r\nname = "X"\r\n\r\n[provider]\r\nkind = "claude-cli"\r\n'
    out = tomledit.set_value(crlf, "kb", "id", "kb-abc")
    assert out == crlf.replace('name = "X"\r\n', 'name = "X"\r\nid = "kb-abc"\r\n') and "\n" not in out.replace("\r\n", "")
    assert tomledit.set_value('[kb]\r\nid = "old"\r\n', "kb", "id", "new") == '[kb]\r\nid = "new"\r\n'
    assert tomledit.set_value('[p]\r\na = 1\r\n', "kb", "id", "v") == '[p]\r\na = 1\r\n\r\n[kb]\r\nid = "v"\r\n'
    assert tomledit.set_value("[p]\na = 1\n", "kb", "id", "v") == '[p]\na = 1\n\n[kb]\nid = "v"\n'
    root = tmp_path / "k"
    root.mkdir()
    cfg = root / "acadus-kb.toml"
    cfg.write_bytes(crlf.encode())
    value = kbid.ensure(KB(root))
    assert cfg.read_bytes() == crlf.replace('name = "X"\r\n', f'name = "X"\r\nid = "{value}"\r\n').encode()
    for form in ('kb = { name = "X" }\n', 'kb.name = "X"\n[provider]\nkind = "claude-cli"\n', '[ kb ]\nname = "X"\n', '["kb"]\nname = "X"\n'):
        cfg.write_text(form)
        with pytest.raises(KBError) as e:
            kbid.ensure(KB(root))
        message = str(e.value)
        assert 'id = "kb-' in message and "by hand" in message and cfg.read_text() == form, form
        with pytest.raises(tomledit.UnsafeEdit):
            tomledit.set_value(form, "kb", "id", "v")


# kind set moves every record's notes ---------------------------------------------------------

def _kb_with_notes(ikb, run, tmp_path):
    from acadus_kb.ideation import sessions
    from acadus_kb.ideation.cli import _write
    iid = new(run)
    res = add(run, iid, export(tmp_path, kb=kbid.get(ikb), idea=iid, version=1))
    rid = res["result"]["id"]
    rpath = ikb.root / "results" / f"{rid}.md"
    rpath.write_text(rpath.read_text().rstrip("\n") + "\nresult-note-needle-1.\n")
    _write(ikb, "n", lambda s: ops.set_notes(s, iid, "idea-note-needle-2"))
    sid = run("ideation", "session", "new", "--title", "Mine")["session"]
    _write(ikb, "n", lambda s: sessions.set_notes(s, sid, "session-note-needle-3"))
    paths = {k: ikb.root / d / f"{i}.md" for k, d, i in (("idea", "ideas", iid), ("result", "results", rid), ("session", "sessions", sid))}
    return iid, rid, sid, paths


def test_kind_set_moves_ideas_and_results_notes_like_sessions_and_restores_them_byte_for_byte(ikb, run, tmp_path):
    from acadus_kb import personal
    iid, rid, sid, paths = _kb_with_notes(ikb, run, tmp_path)
    before = {k: p.read_bytes() for k, p in paths.items()}
    plain_notes = run("kind", "set", "shared", "--owner", ME)
    assert plain_notes["status"] == "success", plain_notes
    for p in paths.values():
        assert "needle" not in p.read_text(), "every record's Notes are emptied"
    backend = personal.for_kb(KB(ikb.root), ME)
    assert "idea-note-needle-2" in backend.get_notes(iid) and "result-note-needle-1" in backend.get_notes(rid)
    assert "session-note-needle-3" in backend.get_notes(sid)
    ext = plain_notes["extensions"]["ideation"]
    assert (ext["session_notes_moved"], ext["idea_notes_moved"], ext["result_notes_moved"]) == (1, 1, 1)
    back = run("kind", "set", "personal", "--from-user", ME)
    assert back["status"] == "success", back
    assert {k: p.read_bytes() for k, p in paths.items()} == before
    assert back["notes_restored"] == 2, "papers' notes only, as on main (the golden KB has two)"
    assert back["extensions"]["ideation"]["idea_notes_restored"] == 1


def test_keep_notes_as_team_notes_keeps_every_records_notes(ikb, run, tmp_path):
    iid, rid, sid, paths = _kb_with_notes(ikb, run, tmp_path)
    res = run("kind", "set", "shared", "--owner", ME, "--keep-notes-as-team-notes")
    assert res["status"] == "success", res
    assert "extensions" not in res
    assert "idea-note-needle-2" in paths["idea"].read_text() and "result-note-needle-1" in paths["result"].read_text()
    assert "session-note-needle-3" in paths["session"].read_text()


def test_dash_q_works_after_any_nested_ideation_subcommand(ikb, capsys):
    from acadus_kb.cli import main
    for argv in (["ideation", "session", "new", "--title", "X", "-q"], ["ideation", "session", "list", "-q"],
                 ["ideation", "result", "list", "-q"], ["ideation", "authors", "map", "a@x.org", "b@x.org", "-q"],
                 ["ideation", "transcript", "list", "-q"], ["ideation", "list", "-q"]):
        code = main(argv)
        out = capsys.readouterr().out.strip().splitlines()
        assert code == 0 and len(out) == 1 and json.loads(out[0])["status"] == "success", (argv, out)
