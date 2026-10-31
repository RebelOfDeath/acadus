"""`ideation suggest`, `propose-edit`, and `propose-ground`: the command line files the same proposals the MCP tools do."""
import shutil

import pytest
from test_ideation_records import CLAIM, ME, QUOTE

from acadus_kb import tools
from acadus_kb.ideation import ops
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.proposals import open_proposals
from acadus_kb.tools import Ctx

ADA, BEN = "ada@example.org", "ben@example.org"
STATEMENT = "Visible uncertainty improves trust calibration."


@pytest.fixture
def ikb(golden_kb, run, monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


@pytest.fixture
def skb(ikb, run):
    assert run("kind", "set", "shared", "--owner", ME)["status"] == "success"
    return KB(ikb.root)


def new_idea(run, title="Trust calibration probe", who=ADA):
    res = run("ideation", "new", "--type", "hypothesis", "--title", title, "--statement", STATEMENT, "--user", who)
    assert res["status"] == "success", res
    return res["idea"]["id"]


def message(res):
    """Why a call failed: the CLI reports a refusal as `reason`, a tool's own failure as `error` or `errors`."""
    return res.get("reason") or res.get("error") or res.get("errors")


def proposal_files(kb):
    """Each proposal file's text, with the fields that differ between two filings dropped."""
    out = {}
    for path in sorted((kb.root / "proposals").rglob("*")):
        if path.is_file():
            out[path.name] = path.read_text(encoding="utf-8")
    return out


def twin(kb, tmp_path):
    """A copy of the knowledge base, so the same filing can be made once through the tool and once through the CLI."""
    dst = tmp_path / "twin"
    shutil.copytree(kb.root, dst, ignore=shutil.ignore_patterns(".git", ".testmondata"))
    return KB(dst)


def file_texts(kb):
    return sorted(p["id"] for p in open_proposals(Store(kb)))


def test_suggest_files_a_proposal_and_creates_no_idea(ikb, run):
    before = ops.ids(Store(ikb))
    res = run("ideation", "suggest", "--type", "idea", "--title", "Triage by risk", "--statement",
              "Triage pull requests by estimated risk.", "--rationale", "Seen in two papers.")
    assert res["status"] == "success" and res["filed"] is True and res["_exit"] == 0
    assert ops.ids(Store(ikb)) == before
    (p,) = [p for p in open_proposals(Store(ikb)) if p["id"] == res["proposal"]]
    assert p["kind"] == "ideation-suggest" and p["created_by"] == ME
    assert p["patch"] == {"type": "idea", "title": "Triage by risk", "statement": "Triage pull requests by estimated risk."}
    again = run("ideation", "suggest", "--type", "idea", "--title", "Triage by risk", "--statement",
                "Triage pull requests by estimated risk.", "--rationale", "Seen in two papers.")
    assert again["proposal"] == res["proposal"]


def test_suggest_takes_grounding_inline_or_from_a_file(ikb, run, tmp_path):
    grounding = [{"target": CLAIM, "relation": "supports", "evidence": QUOTE}]
    f = tmp_path / "g.json"
    f.write_text(__import__("json").dumps(grounding))
    res = run("ideation", "suggest", "--type", "idea", "--title", "Grounded", "--statement", "A grounded idea.",
              "--rationale", "r", "--grounding", f"@{f}")
    assert res["status"] == "success"
    (p,) = [p for p in open_proposals(Store(ikb)) if p["id"] == res["proposal"]]
    assert p["patch"]["grounding"][0]["target"] == CLAIM
    bad = run("ideation", "suggest", "--type", "idea", "--title", "x", "--statement", "y", "--rationale", "r",
              "--grounding", "{nope")
    assert bad["status"] == "failure" and "not valid JSON" in message(bad)


def test_propose_edit_files_against_the_current_version(ikb, run):
    iid = new_idea(run)
    res = run("ideation", "propose-edit", iid, "--rationale", "Clearer.", "--title", "A clearer title",
              "--add-link", f"{iid}x:refines", "--user", BEN)
    assert res["status"] == "failure"                      # a link to a missing idea is the tool's refusal
    other = new_idea(run, "Another idea")
    res = run("ideation", "propose-edit", iid, "--rationale", "Clearer.", "--title", "A clearer title",
              "--statement", "Visible uncertainty improves calibration.", "--add-link", f"{other}:refines", "--user", BEN)
    assert res["status"] == "success" and res["filed"] is True
    (p,) = [p for p in open_proposals(Store(ikb)) if p["id"] == res["proposal"]]
    assert p["kind"] == "ideation-edit" and p["created_by"] == BEN
    assert p["patch"]["base_version"] == 1
    assert p["patch"]["changes"]["add_links"] == [{"idea": other, "relation": "refines"}]
    fm, _ = ops.load(Store(ikb), iid)
    assert fm["title"] == "Trust calibration probe" and fm["version"] == 1       # nothing applied


def test_propose_ground_files_and_grounds_nothing(ikb, run):
    iid = new_idea(run)
    res = run("ideation", "propose-ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE,
              "--rationale", "The claim says so.")
    assert res["status"] == "success" and res["filed"] is True
    (p,) = [p for p in open_proposals(Store(ikb)) if p["id"] == res["proposal"]]
    assert p["kind"] == "ideation-ground" and p["patch"]["idea_id"] == iid
    assert ops.load(Store(ikb), iid)[0]["grounding"] == []


def test_validation_errors_match_the_tools(ikb, run):
    iid = new_idea(run)
    ctx = Ctx(user=ME, role="contributor", source=ME)
    cases = [
        ("idea_suggest", {"type": "idea", "label": "x", "statement": "ok\n## heading", "rationale": "r"},
         ["ideation", "suggest", "--type", "idea", "--title", "x", "--statement", "ok\n## heading", "--rationale", "r"]),
        ("idea_suggest", {"type": "idea", "label": "x", "statement": "y", "rationale": "r",
                          "grounding": [{"target": CLAIM, "relation": "supports", "evidence": "too short"}]},
         ["ideation", "suggest", "--type", "idea", "--title", "x", "--statement", "y", "--rationale", "r", "--grounding",
          '[{"target": "%s", "relation": "supports", "evidence": "too short"}]' % CLAIM]),
        ("idea_ground", {"idea_id": "idea-gone-aaaaaa", "target": CLAIM, "relation": "supports", "evidence": QUOTE,
                         "rationale": "r"},
         ["ideation", "propose-ground", "idea-gone-aaaaaa", CLAIM, "--relation", "supports", "--evidence", QUOTE,
          "--rationale", "r"]),
        ("idea_edit", {"idea_id": "idea-gone-aaaaaa", "rationale": "r", "label": "x"},
         ["ideation", "propose-edit", "idea-gone-aaaaaa", "--rationale", "r", "--title", "x"]),
        ("idea_edit", {"idea_id": iid, "rationale": "r", "statement": "ok\n## heading"},
         ["ideation", "propose-edit", iid, "--rationale", "r", "--statement", "ok\n## heading"]),
    ]
    for name, args, argv in cases:
        try:
            expected = tools.call(ikb, ctx, name, args)
        except KBError as e:
            expected = {"status": "failure", "error": str(e)}
        try:
            got = run(*argv)
        except KBError as e:
            got = {"status": "failure", "error": str(e)}
        assert got["status"] == "failure" == expected["status"], (name, got, expected)
        assert message(got) == message(expected), name
    nothing = run("ideation", "propose-edit", iid, "--rationale", "r", "--user", BEN)
    assert nothing["status"] == "failure" and "nothing to change" in message(nothing)


def test_the_proposal_file_is_the_one_the_tool_writes(ikb, run, tmp_path):
    iid = new_idea(run)
    other = new_idea(run, "Another idea")
    copy = twin(ikb, tmp_path)
    ctx = Ctx(user=ME, role="contributor", source=ME)
    grounding = [{"target": CLAIM, "relation": "supports", "evidence": QUOTE}]
    tools.call(copy, ctx, "idea_suggest", {"type": "idea", "label": "Triage", "statement": "Triage by risk.",
                                           "rationale": "r", "grounding": grounding})
    tools.call(copy, ctx, "idea_edit", {"idea_id": iid, "rationale": "r", "label": "New title",
                                        "add_links": [{"idea": other, "relation": "refines"}]})
    tools.call(copy, ctx, "idea_ground", {"idea_id": iid, "target": CLAIM, "relation": "supports", "evidence": QUOTE,
                                          "rationale": "r"})
    import json
    assert run("ideation", "suggest", "--type", "idea", "--title", "Triage", "--statement", "Triage by risk.",
               "--rationale", "r", "--grounding", json.dumps(grounding))["status"] == "success"
    assert run("ideation", "propose-edit", iid, "--rationale", "r", "--title", "New title",
               "--add-link", f"{other}:refines")["status"] == "success"
    assert run("ideation", "propose-ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE,
               "--rationale", "r")["status"] == "success"
    mine, theirs = proposal_files(ikb), proposal_files(copy)
    assert len(mine) == len(theirs) >= 3
    strip = lambda text: "\n".join(l for l in text.splitlines() if not l.lstrip().startswith('"created_at"'))
    assert {k: strip(v) for k, v in mine.items()} == {k: strip(v) for k, v in theirs.items()}


def test_filing_on_a_shared_kb_records_the_person_and_applies_nothing(skb, run):
    iid = new_idea(run)
    res = run("ideation", "propose-edit", iid, "--rationale", "Clearer.", "--title", "Another title", "--user", BEN)
    assert res["status"] == "success" and res["filed"] is True        # a folder knows no role: the person acting may file
    assert ops.load(Store(skb), iid)[0]["title"] == "Trust calibration probe"
    res = run("ideation", "suggest", "--type", "question", "--title", "Why?", "--statement", "Why does it work?",
              "--rationale", "r", "--user", BEN)
    assert res["status"] == "success"
    (p,) = [p for p in open_proposals(Store(skb)) if p["id"] == res["proposal"]]
    assert p["created_by"] == BEN
