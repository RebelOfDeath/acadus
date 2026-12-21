"""The ideation extension's idea records, index rows, tools, proposals, and CLI (src/acadus_kb/ideation).

The extension is installed for real through its entry point, so these tests enable it in a KB the way a person
would. No test here calls a model."""
import asyncio
import json
import re
import sqlite3
import subprocess

import pytest

from acadus_kb import extensions, index, tools, upstreams
from acadus_kb.ideation import model, ops
from acadus_kb.init import init
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.markdown import join_doc, split_doc
from acadus_kb.mcp_server import build_server
from acadus_kb.proposals import open_proposals, resolved_proposals
from acadus_kb.records import update_paper
from acadus_kb.render import Labels
from acadus_kb.tools import Ctx, ToolError
from acadus_kb.validate import Validator

CONCEPT = "pull-request-triage"
PAPER = "lovelace2025targetreview-c5skct"
CLAIM = f"{PAPER}#c1"
QUOTE = "Review latency dropped by half when bots triaged pull requests in our field deployment."
ME = "roham@example.org"


@pytest.fixture(autouse=True)
def _acting_user(monkeypatch):
    """Every test acts as ME, so none depends on the machine's git identity (tests about identity delenv it)."""
    monkeypatch.setenv("ACADUS_USER", ME)


@pytest.fixture
def ikb(golden_kb, run, monkeypatch):
    """The golden KB (six papers) with ideation enabled, and ACADUS_USER set (the fixture clears it)."""
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


@pytest.fixture
def bare(tmp_path, monkeypatch, run):
    """A fresh knowledge base with no papers, concepts, or challenges, with ideation enabled."""
    root = tmp_path / "bare"
    init(root, name="Bare")
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(root)


def new(run, title="Trust calibration probe", statement="Visible uncertainty improves trust calibration.",
        type="hypothesis", **more):
    argv = ["ideation", "new", "--type", type, "--title", title, "--statement", statement]
    for k, v in more.items():
        argv += [f"--{k}", v]
    res = run(*argv)
    assert res["status"] == "success", res
    return res["idea"]["id"]


def frontmatter(kb, idea_id):
    return split_doc((kb.root / "ideas" / f"{idea_id}.md").read_text(encoding="utf-8"))[0]


def rows(kb, sql, *params):
    con = sqlite3.connect(kb.index_path)
    try:
        return con.execute(sql, params).fetchall()
    finally:
        con.close()


def tool_names(server):
    return [t.name for t in asyncio.run(server.list_tools())]


def errors(kb):
    return Validator(kb).run(Store(kb))


# Ids and versions -------------------------------------------------------------------------

def test_the_id_has_a_slug_and_a_six_character_hash_and_survives_a_retitle(ikb, run):
    iid = new(run, title="Does trust calibration shift under time pressure in practice?")
    assert re.fullmatch(r"idea-does-trust-calibration-shift-under-[a-z2-7]{6}", iid)
    assert model.is_idea_id(iid) and not model.is_idea_id("lovelace2025targetreview-c5skct")
    res = run("ideation", "edit", iid, "--title", "A completely different title")
    assert res["status"] == "success" and res["version_moved"] is False
    assert frontmatter(ikb, iid)["idea_id"] == iid and (ikb.root / "ideas" / f"{iid}.md").exists()
    assert [p.name for p in (ikb.root / "ideas").iterdir()] == [f"{iid}.md"]


def test_two_ideas_with_one_title_get_different_ids(ikb, run):
    assert new(run) != new(run)


def test_statement_and_type_make_a_new_version_and_nothing_else_does(ikb, run):
    iid = new(run, statement="First wording.", type="question")
    assert frontmatter(ikb, iid)["version"] == 1
    for argv in (["--title", "Retitled"], ):
        res = run("ideation", "edit", iid, *argv)
        assert res["version_moved"] is False and res["idea"]["version"] == 1
    assert run("ideation", "status", iid, "active")["idea"]["status"] == "active"
    other = new(run, title="Other")
    assert run("ideation", "link", iid, other, "--relation", "refines")["status"] == "success"
    assert frontmatter(ikb, iid)["version"] == 1
    res = run("ideation", "edit", iid, "--statement", "Second wording.")
    assert res["version_moved"] is True and res["previous_version"] == 1 and res["idea"]["version"] == 2
    res = run("ideation", "edit", iid, "--type", "hypothesis")
    assert res["version_moved"] is True and res["idea"]["version"] == 3
    fm = frontmatter(ikb, iid)
    assert [(v["version"], v["type"], v["statement"]) for v in fm["versions"]] == [
        (1, "question", "First wording."), (2, "question", "Second wording.")]
    assert fm["statement"] == "Second wording." and fm["type"] == "hypothesis"
    assert all(v["at"] and v["by"] == ME for v in fm["versions"])
    assert run("ideation", "edit", iid, "--statement", "Second wording.")["status"] == "no-op"
    assert errors(ikb) == []


def test_an_editor_who_changes_the_statement_becomes_an_author(ikb, run):
    iid = new(run)
    run("ideation", "edit", iid, "--statement", "Changed by someone else.", "--user", "ada@example.org")
    fm = frontmatter(ikb, iid)
    assert [a["id"] for a in fm["authors"]] == [ME, "ada@example.org"] and fm["version_by"] == "ada@example.org"
    assert fm["versions"][0]["by"] == ME


def test_the_author_comes_from_user_then_the_environment_then_git(ikb, run, monkeypatch):
    assert frontmatter(ikb, new(run, title="One", **{"user": "ada@example.org"}))["created_by"] == "ada@example.org"
    assert frontmatter(ikb, new(run, title="Two"))["created_by"] == ME
    monkeypatch.delenv("ACADUS_USER")
    git = lambda *a: subprocess.run(["git", "-C", str(ikb.root), *a], capture_output=True, text=True, check=True)
    git("init", "-q")
    git("config", "user.email", "acadus-kb@localhost")          # what `init` writes on a machine with no identity
    with pytest.raises(KBError, match="--user EMAIL or set ACADUS_USER"):
        ops.who(ikb)                                             # never the placeholder, never the login name
    assert run("ideation", "new", "--type", "idea", "--title", "x", "--statement", "y")["status"] == "failure"
    git("config", "user.email", "Real.Person@Example.org")
    assert ops.who(ikb) == "real.person@example.org"
    assert ops.who(ikb, "plain name given by hand") == "plain name given by hand"


# Validation -------------------------------------------------------------------------------

def put(kb, iid, mutate):
    """Rewrites an idea's frontmatter (and renders it fresh) through the Store and the validator."""
    store = Store(kb)
    fm, notes = ops.load(store, iid)
    mutate(fm)
    ops.put(store, fm, notes)
    return store.commit(Validator(kb))


def test_the_validator_rejects_a_bad_type_status_link_and_id(ikb, run):
    iid = new(run)
    for key, value, needle in (("type", "dream", "is not one of"), ("status", "done", "is not one of"),
                               ("version", 0, "minimum")):
        res = put(ikb, iid, lambda fm: fm.__setitem__(key, value))
        assert res["status"] == "failure" and needle in " ".join(res["errors"]), (key, res)
    res = put(ikb, iid, lambda fm: fm["links"].append({"idea": "idea-nothing-aaaaaa", "relation": "refines"}))
    assert res["status"] == "failure" and "unknown idea" in res["errors"][0]
    res = put(ikb, iid, lambda fm: fm["links"].append({"idea": iid, "relation": "refines"}))
    assert res["status"] == "failure" and "itself" in " ".join(res["errors"])
    res = put(ikb, iid, lambda fm: fm.__setitem__("versions", [{"version": 5, "type": "idea", "statement": "x", "at": "t", "by": "b"}]))
    assert res["status"] == "failure" and "versions must hold every earlier version" in " ".join(res["errors"])
    assert frontmatter(ikb, iid)["type"] == "hypothesis" and errors(ikb) == []


def test_a_hand_edit_that_breaks_the_render_is_caught(ikb, run):
    iid = new(run)
    p = ikb.root / "ideas" / f"{iid}.md"
    p.write_text(p.read_text().replace("\n\nVisible uncertainty", "\n\nHand-edited text"))
    assert any("## Statement does not match a fresh render" in e for e in errors(ikb))
    p.write_text(p.read_text().replace("## Notes\n", ""))
    assert any("missing the human-owned ## Notes" in e for e in errors(ikb))


def test_notes_are_the_persons_and_survive_every_command(ikb, run):
    iid = new(run)
    p = ikb.root / "ideas" / f"{iid}.md"
    p.write_text(p.read_text().rstrip("\n") + "\nMy own note, with a ## heading inside.\n")
    run("ideation", "edit", iid, "--statement", "Reworded.")
    run("ideation", "status", iid, "active")
    assert p.read_text().endswith("My own note, with a ## heading inside.\n") and errors(ikb) == []
    assert "My own note" in ops.load(Store(ikb), iid)[1]


def test_a_statement_cannot_break_the_body(ikb, run):
    res = run("ideation", "new", "--type", "idea", "--title", "Bad", "--statement", "fine\n## Grounding\nsneaky")
    assert res["status"] == "failure" and "'## '" in res["reason"]


def test_evidence_must_be_text_the_target_holds(ikb, run):
    iid = new(run)
    res = run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE)
    assert res["status"] == "success", res
    res = run("ideation", "ground", iid, CLAIM, "--relation", "contests", "--evidence", "Reviewers loved the bots in every single deployment.")
    assert res["status"] == "failure" and "not text the claim" in res["reason"]
    res = run("ideation", "ground", iid, "no-such-concept", "--relation", "about", "--evidence", QUOTE)
    assert res["status"] == "failure" and "is not a claim, paper, concept, or challenge" in res["reason"]
    assert [(e["target"], e["relation"]) for e in frontmatter(ikb, iid)["grounding"]] == [(CLAIM, "supports")]
    # the validator rejects the same thing written by hand
    res = put(ikb, iid, lambda fm: fm["grounding"].append(
        {"target": CLAIM, "layer": "local", "relation": "extends", "evidence": "Made up words that no record holds at all.", "state": "accepted"}))
    assert res["status"] == "failure" and "grounding on" in res["errors"][0]


def test_each_kind_of_target_is_checked_against_its_own_text(ikb, run):
    iid = new(run)
    ok = [
        (PAPER, "supports", "The paper studies AI assistance for developers."),                     # the summary
        (PAPER, "extends", QUOTE),                                                                    # a claim quote
        (CONCEPT, "about", "Sorting pull requests before review."),                                   # the definition
        (CONCEPT, "supports", "Contrary to Lovelace we found review latency unchanged after bot triage."),  # an edge quote into it
        (CLAIM, "supports", QUOTE),
    ]
    for target, relation, quote in ok:
        res = run("ideation", "ground", iid, target, "--relation", relation, "--evidence", quote)
        assert res["status"] == "success", (target, res)
    res = run("ideation", "ground", iid, CONCEPT, "--relation", "contests", "--evidence", "Typesetting is unrelated to code review quality entirely.")
    assert res["status"] == "failure"
    shown = run("ideation", "show", iid)
    labels = {(e["target"], e["relation"]): (e["kind"], e["label"]) for e in shown["grounding"]}
    assert labels[(CONCEPT, "about")] == ("concept", "Pull request triage")
    assert labels[(PAPER, "supports")] == ("paper", "Target Study of Review Latency")
    assert labels[(CLAIM, "supports")][0] == "claim"
    assert shown["grounded"] is True and "note" not in shown and all(e["layer"] == "local" for e in shown["grounding"])


def test_grounding_replaces_an_entry_for_the_same_target_and_relation_and_unground_removes_it(ikb, run):
    iid = new(run)
    run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE)
    run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE, "--location", "Results", "--replace")
    assert [e.get("location") for e in frontmatter(ikb, iid)["grounding"]] == ["Results"]
    assert run("ideation", "unground", iid, CLAIM)["removed"] == 1
    assert run("ideation", "unground", iid, CLAIM)["status"] == "failure"
    assert frontmatter(ikb, iid)["grounding"] == []


def test_a_claim_that_disappears_makes_its_grounding_stale_not_invalid(ikb, run):
    """A re-card can drop or reword a claim an idea rests on. That must not fail `validate` or block a core write."""
    iid = new(run)
    other = new(run, title="Never grounded")
    assert run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE)["status"] == "success"
    assert run("ideation", "ground", iid, CONCEPT, "--relation", "about", "--evidence", "Sorting pull requests before review.")["status"] == "success"
    assert run("ideation", "show", iid)["grounded"] is True
    assert run("ideation", "list", "--stale")["ideas"] == []

    store = Store(ikb)
    update_paper(store, PAPER, lambda fm: fm.__setitem__("claims", []), Labels.from_store(store), machine=False)
    res = store.commit(Validator(ikb))
    assert res["status"] == "success", res
    assert errors(ikb) == [] and run("validate")["status"] == "success"

    shown = run("ideation", "show", iid)
    by_target = {e["target"]: e for e in shown["grounding"]}
    assert by_target[CLAIM]["stale"] is True and "not a claim, paper, concept, or challenge" in by_target[CLAIM]["reason"]
    assert by_target[CONCEPT]["stale"] is False
    assert shown["grounded"] is True                       # the concept entry still holds
    assert [i["id"] for i in run("ideation", "list", "--stale")["ideas"]] == [iid]
    assert tools.call(ikb, Ctx(), "ideas", {"stale": True})["ideas"][0]["id"] == iid
    assert [i["id"] for i in tools.call(ikb, Ctx(), "ideas", {"stale": False})["ideas"]] == [other]
    # the file is untouched and still renders the same, so staleness never reaches the record
    assert [e["target"] for e in frontmatter(ikb, iid)["grounding"]] == [CLAIM, CONCEPT]
    # a later edit of the idea does not re-check the entries it already held
    assert run("ideation", "edit", iid, "--statement", "A reworded claim about triage.")["status"] == "success"
    assert run("ideation", "unground", iid, CONCEPT)["status"] == "success"
    shown = run("ideation", "show", iid)
    assert shown["grounded"] is False and shown["note"] == model.ALL_STALE


# No grounding --------------------------------------------------------------------------------

def test_an_idea_with_no_grounding_says_so_everywhere(ikb, run):
    iid = new(run)
    shown = run("ideation", "show", iid)
    assert shown["grounding"] == [] and shown["grounded"] is False and shown["note"] == "No grounding yet."
    assert "No grounding yet." in (ikb.root / "ideas" / f"{iid}.md").read_text()
    got = tools.call(ikb, Ctx(), "get", {"id": iid})
    assert got["grounding"] == [] and got["grounded"] is False and got["note"] == model.NO_GROUNDING
    assert run("get", iid)["grounded"] is False


# Index ---------------------------------------------------------------------------------------

def test_index_rows_search_neighbors_and_path(ikb, run):
    iid = new(run, title="Triage by risk", statement="Reviewers should triage pull requests by estimated risk of regression.")
    run("ideation", "ground", iid, CONCEPT, "--relation", "about", "--evidence", "Sorting pull requests before review.")
    run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE)
    other = new(run, title="Second idea", statement="Something else entirely about typesetting.")
    run("ideation", "link", iid, other, "--relation", "depends-on")
    index.update(ikb)
    assert rows(ikb, "SELECT id, type, status, version, title FROM ideation_ideas ORDER BY id") == sorted([
        (iid, "hypothesis", "draft", 1, "Triage by risk"), (other, "hypothesis", "draft", 1, "Second idea")])
    assert rows(ikb, "SELECT kind, label, status FROM nodes WHERE id = ?", iid) == [("idea", "Triage by risk", "draft")]
    assert rows(ikb, "SELECT version FROM ideation_versions WHERE idea_id = ?", iid) == [(1,)]
    edges = set(rows(ikb, "SELECT dst, relation, source_paper FROM edges WHERE src = ?", iid))
    assert edges == {(CONCEPT, "about", f"ideation:{iid}"), (CLAIM, "supports", f"ideation:{iid}"),
                     (other, "depends-on", f"ideation:{iid}")}

    hits = tools.call(ikb, Ctx(), "search", {"query": "estimated risk regression"})["results"]
    assert (iid, "idea") in [(h["id"], h["kind"]) for h in hits]
    assert [h["id"] for h in tools.call(ikb, Ctx(), "search", {"query": "risk", "kind": "idea"})["results"]] == [iid]
    near = tools.call(ikb, Ctx(), "neighbors", {"id": iid})
    assert {n["id"] for n in near["nodes"]} >= {iid, CONCEPT, CLAIM, other}
    walk = tools.call(ikb, Ctx(), "path", {"a": iid, "b": CONCEPT})
    assert walk["found"] and walk["length"] == 1 and walk["hops"][0]["relation"] == "about"
    assert walk["hops"][0]["evidence"] == "Sorting pull requests before review."
    back = tools.call(ikb, Ctx(), "neighbors", {"id": CONCEPT, "relation": "about", "direction": "in"})
    assert iid in {e["src"] for e in back["edges"]}

    # notes are searchable too, and an edit reindexes only that idea
    p = ikb.root / "ideas" / f"{other}.md"
    p.write_text(p.read_text().rstrip("\n") + "\nGlimmerwort observation.\n")
    assert [h["id"] for h in tools.call(ikb, Ctx(), "search", {"query": "glimmerwort"})["results"]] == [other]


def test_suggested_grounding_is_not_an_edge_and_an_upstream_target_is_not_either(ikb, run):
    iid = new(run)
    store = Store(ikb)
    fm, notes = ops.load(store, iid)
    fm["grounding"] = [{"target": CONCEPT, "layer": "local", "relation": "about", "evidence": "Sorting pull requests before review.",
                        "state": "suggested"}]
    ops.put(store, fm, notes)
    assert store.commit(Validator(ikb))["status"] == "success"
    index.update(ikb)
    assert rows(ikb, "SELECT * FROM edges WHERE source_paper = ?", f"ideation:{iid}") == []
    assert rows(ikb, "SELECT state FROM ideation_grounding WHERE idea_id = ?", iid) == [("suggested",)]
    shown = run("ideation", "show", iid)
    assert shown["grounding"] == [] and len(shown["suggested_grounding"]) == 1 and shown["grounded"] is False
    assert not walk_found(ikb, iid, CONCEPT)


def walk_found(kb, a, b):
    return tools.call(kb, Ctx(), "path", {"a": a, "b": b})["found"]


def test_the_index_follows_edits_and_deletes(ikb, run):
    iid = new(run)
    index.update(ikb)
    run("ideation", "edit", iid, "--title", "Renamed")
    assert rows(ikb, "SELECT title FROM ideation_ideas") == [("Renamed",)]
    (ikb.root / "ideas" / f"{iid}.md").unlink()
    index.update(ikb)
    assert rows(ikb, "SELECT * FROM ideation_ideas") == [] and rows(ikb, "SELECT * FROM nodes WHERE kind = 'idea'") == []
    assert rows(ikb, "SELECT * FROM files WHERE path LIKE 'ideas/%'") == []


# get ------------------------------------------------------------------------------------------

def test_get_returns_versions_grounding_labels_links_and_the_flag(ikb, run):
    iid = new(run, statement="v1 text", type="question")
    run("ideation", "edit", iid, "--statement", "v2 text")
    run("ideation", "ground", iid, CONCEPT, "--relation", "about", "--evidence", "Sorting pull requests before review.")
    parent = new(run, title="Parent")
    run("ideation", "link", iid, parent, "--relation", "refines", "--version", "1")
    got = tools.call(ikb, Ctx(), "get", {"id": iid})
    assert got["kind"] == "idea" and got["id"] == iid and got["frontmatter"]["version"] == 2
    assert got["current"]["statement"] == "v2 text" and got["current"]["version"] == 2
    assert [(v["version"], v["statement"]) for v in got["versions"]] == [(1, "v1 text")]
    (g,) = got["grounding"]
    assert (g["target"], g["layer"], g["label"], g["kind"], g["stale"]) == (CONCEPT, "local", "Pull request triage", "concept", False)
    (l,) = got["links"]
    assert l["idea"] == parent and l["title"] == "Parent" and l["exists"] and l["version"] == 1
    assert got["grounded"] is True and "markdown" not in got and "note" not in got
    assert got["sections"]["Statement"].endswith("v2 text")
    assert run("get", iid, "--format", "md")["id"] == iid
    with pytest.raises(KBError):
        tools.call(ikb, Ctx(), "get", {"id": "idea-nothing-here-aaaaaa"})


# Tools ----------------------------------------------------------------------------------------

def test_tools_are_offered_only_when_enabled_and_by_role(ikb, golden_kb, run):
    server = build_server(ikb)
    names = tool_names(server)
    assert names[-14:] == ["ideas", "idea_suggest", "idea_ground", "idea_edit", "sessions", "session_new", "session_say", "session_recap",
                           "results", "result_record", "trajectory", "idea_contribute", "transcripts", "transcript_extract"]
    assert server.instructions.endswith("\n\n" + extensions.installed()["ideation"].mcp_instructions)
    reader = tool_names(build_server(ikb, role="reader"))
    assert {"ideas", "sessions"} <= set(reader) and not {"idea_suggest", "idea_ground", "idea_edit", "session_new", "session_say", "session_recap", "idea_contribute"} & set(reader)
    assert {"idea_suggest", "idea_ground", "session_new", "session_say"} <= set(tool_names(build_server(ikb, role="contributor")))
    offered = tools.for_kb(ikb)
    for name in ("idea_suggest", "idea_ground"):
        assert offered[name].writes and offered[name].min_role == "contributor"
        assert "title" not in offered[name].input_schema["properties"]
    assert "label" in offered["idea_suggest"].input_schema["properties"]
    assert not offered["ideas"].writes and offered["ideas"].min_role == "reader"
    with pytest.raises(ToolError):
        tools.call(ikb, Ctx(role="reader"), "idea_suggest",
                   {"type": "idea", "label": "x", "statement": "y", "rationale": "z"})
    assert "ideas" in tools.ask_tools_for(ikb) and "idea_suggest" not in tools.ask_tools_for(ikb)
    # a KB that does not enable it has none of this
    run("extensions", "disable", "ideation")
    plain = KB(golden_kb.root)
    assert not {"ideas", "idea_suggest", "idea_ground"} & set(tool_names(build_server(plain)))
    assert "ideas" not in tools.ask_tools_for(plain)


def test_the_ideas_tool_filters(ikb, run):
    a = new(run, title="Alpha", type="question", **{"user": "ada@example.org"})
    b = new(run, title="Beta", type="decision")
    run("ideation", "status", b, "active")
    run("ideation", "ground", a, CONCEPT, "--relation", "about", "--evidence", "Sorting pull requests before review.")
    call = lambda **kw: [i["id"] for i in tools.call(ikb, Ctx(role="reader"), "ideas", kw)["ideas"]]
    assert sorted(call()) == sorted([a, b])
    assert call(type="question") == [a] and call(status="active") == [b] and call(author="ADA@example.org") == [a]
    assert call(about=CONCEPT) == [a] and call(about="code-review") == [a]       # a sub-concept's idea shows under its parent
    assert call(about="unrelated-concept") == []
    assert len(tools.call(ikb, Ctx(), "ideas", {"limit": 1})["ideas"]) == 1
    with pytest.raises(KBError):
        tools.call(ikb, Ctx(), "ideas", {"status": "bogus"})
    rowset = tools.call(ikb, Ctx(), "ideas", {"type": "question"})["ideas"][0]
    assert rowset["accepted_grounding"] == 1 and rowset["authors"] == ["ada@example.org"] and rowset["version"] == 1


# Suggestions as proposals --------------------------------------------------------------------

def my_session(kb, turns=4):
    """A session of ME's own turns, so a suggestion can cite some of them (a tool refuses another person's turns)."""
    from acadus_kb.ideation import sessions
    from acadus_kb.ideation.cli import _write
    def go(store):
        fm = sessions.create(store, title="Mine", who=ME)
        for i in range(turns):
            sessions.append_turn(store, fm["session_id"], ME, f"turn {i + 1}")
        return {"id": fm["session_id"]}
    return _write(kb, "test", go)["id"]


def suggest(kb, label="Triage by risk", **more):
    args = {"type": "hypothesis", "label": label, "statement": "Triage pull requests by estimated risk.", "rationale": "Seen in two papers."}
    args.update(more)
    return tools.call(kb, Ctx(role="contributor", source="mcp"), "idea_suggest", args)


def test_a_suggestion_is_a_proposal_and_never_an_idea(ikb, run):
    res = suggest(ikb, grounding=[{"target": CLAIM, "relation": "supports", "evidence": QUOTE}], session=my_session(ikb), turns=[3, 4])
    assert res["status"] == "success" and res["filed"] is True and "nothing was applied" in res["note"]
    assert not (ikb.root / "ideas").exists() or not list((ikb.root / "ideas").iterdir())
    (p,) = open_proposals(Store(ikb))
    assert p["kind"] == "ideation-suggest" and p["created_by"] == "mcp" and p["id"] == res["proposal"]
    assert p["patch"]["title"] == "Triage by risk" and "state" not in p["patch"]["grounding"][0]
    listed = run("ideation", "suggestions")["suggestions"]
    assert [s["id"] for s in listed] == [p["id"]] and run("proposals")["proposals"][0]["kind"] == "ideation-suggest"
    # `propose` offers the kind too, and says which ones an agent may file
    assert "ideation-suggest" in tools.for_kb(ikb)["propose"].description


def test_suggest_then_accept_with_edits_then_drop_another_and_refiling_stays_rejected(ikb, run):
    first = suggest(ikb, grounding=[
        {"target": CLAIM, "relation": "supports", "evidence": QUOTE},
        {"target": CLAIM, "relation": "contests", "evidence": "Invented words which the claim never contained anywhere."},
        {"target": "nonexistent-slug", "relation": "about", "evidence": "words that no record anywhere holds at all"}],
        session=(sess := my_session(ikb)), turns=[2])
    assert first["unverified_grounding"] and len(first["unverified_grounding"]) == 2
    second = suggest(ikb, label="A weaker idea", statement="Do something vague.")
    res = run("ideation", "accept", first["proposal"], "--label", "Risk based triage", "--statement", "Edited statement on risk.",
              "--type", "idea", "--user", "ada@example.org")
    assert res["status"] == "success", res
    iid = res["applied"]["idea"]
    assert res["applied"]["grounding_accepted"] == 1 and len(res["applied"]["grounding_dropped"]) == 2
    assert res["applied"]["edits"] == {"title": "Risk based triage", "statement": "Edited statement on risk.", "type": "idea"}
    fm = frontmatter(ikb, iid)
    assert (fm["title"], fm["statement"], fm["type"], fm["version"]) == ("Risk based triage", "Edited statement on risk.", "idea", 1)
    assert [(a["id"], a["how"]) for a in fm["authors"]] == [("ada@example.org", "accepted"), (ME, "spoke")] and fm["suggested_by"] == "mcp" and fm["created_by"] == "ada@example.org"
    assert [(e["target"], e["relation"], e["state"]) for e in fm["grounding"]] == [(CLAIM, "supports", "accepted")]
    assert fm["sources"] == [{"session": sess, "turns": [2]}]
    decided = {p["id"]: p for p in resolved_proposals(Store(ikb))}[first["proposal"]]
    assert decided["decision"]["outcome"] == "approved" and decided["decision"]["applied"]["edits"]["title"] == "Risk based triage"
    assert decided["patch"]["title"] == "Triage by risk"          # the proposal itself is as it was filed

    res = run("ideation", "drop", second["proposal"], "--note", "too vague")
    assert res["status"] == "success" and res["outcome"] == "rejected"
    assert not [i for i in run("ideation", "list")["ideas"] if i["title"] == "A weaker idea"]
    again = suggest(ikb, label="A weaker idea", statement="Do something vague.")
    assert again["filed"] is False and "already rejected" in again["note"] and open_proposals(Store(ikb)) == []
    assert errors(ikb) == []


def test_the_core_proposals_commands_work_on_ideation_proposals(ikb, run):
    a = suggest(ikb, label="One")["proposal"]
    b = suggest(ikb, label="Two", statement="Second statement.")["proposal"]
    res = run("proposals", "approve", a)
    assert res["status"] == "success" and res["applied"]["idea"].startswith("idea-one-")
    assert run("proposals", "reject", b)["outcome"] == "rejected"
    assert frontmatter(ikb, res["applied"]["idea"])["created_by"] == ME
    assert run("ideation", "accept", "no-such")["status"] == "failure"


def test_ideation_commands_refuse_other_proposal_kinds(ikb, run):
    from acadus_kb.proposals import file_proposal
    store = Store(ikb)
    p = file_proposal(store, "reparent", "move it", "because", [], {"slug": CONCEPT, "parents": []})
    store.commit()
    for verb in ("accept", "drop"):
        res = run("ideation", verb, p["id"])
        assert res["status"] == "failure" and "not an ideation one" in res["reason"]


def test_ground_and_status_proposals(ikb, run):
    iid = new(run)
    res = tools.call(ikb, Ctx(role="contributor"), "idea_ground", {
        "idea_id": iid, "target": CONCEPT, "relation": "about", "evidence": "Sorting pull requests before review.",
        "rationale": "the concept is the subject"})
    assert res["filed"] is True and not res.get("unverified_grounding")
    bad = tools.call(ikb, Ctx(role="contributor"), "idea_ground", {
        "idea_id": iid, "target": CONCEPT, "relation": "supports", "evidence": "Words the concept record never says anywhere.",
        "rationale": "r"})
    assert bad["unverified_grounding"]
    with pytest.raises(KBError):
        tools.call(ikb, Ctx(role="contributor"), "idea_ground", {
            "idea_id": "idea-nothing-aaaaaa", "target": CONCEPT, "relation": "about", "evidence": "x", "rationale": "r"})
    assert run("ideation", "accept", res["proposal"])["status"] == "success"
    assert [(e["target"], e["state"]) for e in frontmatter(ikb, iid)["grounding"]] == [(CONCEPT, "accepted")]
    # a grounding whose quote does not hold when accepted makes the proposal obsolete
    res = run("ideation", "accept", bad["proposal"])
    assert res["status"] == "obsolete" and len(frontmatter(ikb, iid)["grounding"]) == 1
    # a status proposal cannot be filed by an agent, but a person (or unit 8) can file one and approve it
    with pytest.raises(KBError):
        tools.file_external_proposal(ikb, "ideation-status", {"idea_id": iid, "status": "tested"}, "r", [])
    from acadus_kb.proposals import file_proposal
    store = Store(ikb)
    p = file_proposal(store, "ideation-status", "tested", "a result says so", [], {"idea_id": iid, "status": "tested"}, created_by="results")
    assert store.commit(Validator(ikb))["status"] == "success"
    res = run("ideation", "accept", p["id"])
    assert res["status"] == "success" and frontmatter(ikb, iid)["status"] == "tested" and res["applied"]["previous"] == "draft"
    assert run("ideation", "accept", p["id"])["status"] == "failure"


def test_an_open_proposal_with_a_bad_patch_fails_validation(ikb):
    from acadus_kb.proposals import file_proposal
    store = Store(ikb)
    file_proposal(store, "ideation-suggest", "s", "r", [], {"type": "dream", "title": "t", "statement": "s"})
    res = store.commit(Validator(ikb))
    assert res["status"] == "failure" and "'dream' is not one of" in res["errors"][0]


# Fork and links --------------------------------------------------------------------------------

def test_fork_derives_from_the_current_version(ikb, run):
    iid = new(run, statement="One.")
    run("ideation", "edit", iid, "--statement", "Two.")
    run("ideation", "ground", iid, CONCEPT, "--relation", "about", "--evidence", "Sorting pull requests before review.")
    res = run("ideation", "fork", iid, "--title", "Forked path", "--type", "idea")
    assert res["status"] == "success" and res["derived_from"] == {"idea": iid, "version": 2}
    fm = frontmatter(ikb, res["idea"]["id"])
    assert fm["links"] == [{"idea": iid, "relation": "derived-from", "version": 2}]
    assert (fm["statement"], fm["type"], fm["version"], fm["grounding"]) == ("Two.", "idea", 1, [])
    edges = rows(ikb, "SELECT dst, relation FROM edges WHERE src = ?", res["idea"]["id"])
    assert edges == [(iid, "derived-from")]
    assert run("ideation", "fork", "idea-gone-aaaaaa")["status"] == "failure"


def test_links_need_an_existing_idea_and_version_and_can_be_removed(ikb, run):
    a, b = new(run, title="A"), new(run, title="B")
    assert run("ideation", "link", a, "idea-gone-aaaaaa", "--relation", "refines")["status"] == "failure"
    assert run("ideation", "link", a, b, "--relation", "refines", "--version", "4")["status"] == "failure"
    assert run("ideation", "link", a, a, "--relation", "refines")["status"] == "failure"
    assert run("ideation", "link", a, b)["status"] == "failure"                       # a relation is required
    assert run("ideation", "link", a, b, "--relation", "supersedes", "--version", "1")["links"] == [{"idea": b, "relation": "supersedes", "version": 1}]
    assert run("ideation", "link", a, b, "--relation", "supersedes", "--version", "1")["links"][0]["idea"] == b
    assert len(frontmatter(ikb, a)["links"]) == 1
    assert run("ideation", "link", a, b, "--remove")["links"] == []
    assert run("ideation", "link", a, b, "--remove")["status"] == "failure"
    assert "idea-" not in " ".join(run("ideation", "show", a)["sections"]["Links"].split("[[")[0:1])


def test_status_values(ikb, run):
    iid = new(run)
    for status in ("active", "tested", "revised", "abandoned", "draft"):
        assert run("ideation", "status", iid, status)["idea"]["status"] == status
    assert frontmatter(ikb, iid)["version"] == 1
    with pytest.raises(SystemExit):
        run("ideation", "status", iid, "finished")


# Without papers ---------------------------------------------------------------------------------

def test_every_command_works_with_no_papers_concepts_or_challenges(bare, run):
    assert Store(bare).paper_ids() == [] and Store(bare).registry("concept") == []
    iid = new(run, title="A question with no literature behind it", type="question", statement="What would we need to know?")
    assert run("ideation", "show", iid)["note"] == "No grounding yet."
    assert run("ideation", "edit", iid, "--statement", "What exactly would we need to know?")["version_moved"] is True
    other = new(run, title="Second")
    assert run("ideation", "link", iid, other, "--relation", "depends-on")["status"] == "success"
    assert run("ideation", "status", iid, "active")["status"] == "success"
    res = run("ideation", "ground", iid, "nothing-here", "--relation", "about", "--evidence", "some quote that nothing holds")
    assert res["status"] == "failure" and "is not a claim, paper, concept, or challenge of local" in res["reason"]
    assert run("ideation", "unground", iid, "nothing-here")["status"] == "failure"
    fork = run("ideation", "fork", iid)
    assert fork["status"] == "success"
    assert len(run("ideation", "list")["ideas"]) == 3 and run("ideation", "list", "--stale")["ideas"] == []
    assert run("ideation", "list", "--about", "anything")["ideas"] == []
    s = suggest(bare)
    assert s["filed"] and run("ideation", "suggestions")["suggestions"][0]["id"] == s["proposal"]
    assert run("ideation", "accept", s["proposal"])["status"] == "success"
    assert run("ideation", "drop", suggest(bare, label="Other")["proposal"])["status"] == "success"
    assert {r["kind"] for r in run("search", "calibrate")["results"]} == {"idea"}
    assert tools.call(bare, Ctx(), "ideas", {})["total"] == 4
    assert run("validate")["status"] == "success" and run("reindex")["status"] == "success"
    assert tools.call(bare, Ctx(), "get", {"id": iid})["grounded"] is False


def test_grounding_on_an_upstream_checks_its_mirror(tmp_path, monkeypatch, run):
    from fedscenario import build_lab
    from fedhelpers import subscribe
    lab = build_lab(tmp_path)
    root = tmp_path / "mine"
    init(root, name="Mine")
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    kb = subscribe(KB(root), {"name": "lab", "path": str(lab.root)})
    assert run("extensions", "enable", "ideation")["status"] == "success"
    assert Store(kb).paper_ids() == []
    iid = new(run)

    # never pulled: the entry is kept, with a warning, and reads as unverified (not stale)
    res = run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE, "--layer", "lab")
    assert res["status"] == "success" and "not verified" in res["warnings"][0] and "has not been pulled" in res["warnings"][0]
    assert run("ideation", "show", iid)["grounding"][0]["verified"] is False
    assert run("ideation", "unground", iid, CLAIM)["removed"] == 1
    assert run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE, "--layer", "nope")["status"] == "failure"

    assert upstreams.pull(KB(root))["status"] == "success"
    ok = run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE, "--layer", "lab")
    assert ok["status"] == "success" and "warnings" not in ok
    bad = run("ideation", "ground", iid, CLAIM, "--relation", "contests", "--layer", "lab",
              "--evidence", "Review latency doubled whenever people did anything with pull requests.")
    assert bad["status"] == "failure" and "not text the claim" in bad["reason"]
    gone = run("ideation", "ground", iid, "lovelace2099nothing-aaaaaa", "--relation", "about", "--layer", "lab", "--evidence", QUOTE)
    assert gone["status"] == "failure" and "is not a claim, paper, concept, or challenge of lab" in gone["reason"]

    shown = run("ideation", "show", iid)
    (g,) = shown["grounding"]
    assert g["layer"] == "lab" and g["label"] == QUOTE and g["kind"] == "claim" and g["stale"] is False and shown["grounded"] is True
    index.update(KB(root))
    assert rows(KB(root), "SELECT dst FROM edges WHERE source_paper = ?", f"ideation:{iid}") == []     # not a node here
    assert rows(KB(root), "SELECT layer, target FROM ideation_grounding") == [("lab", CLAIM)]
    # the same through the tool, and a suggestion with an upstream target
    s = tools.call(KB(root), Ctx(role="contributor"), "idea_suggest", {
        "type": "idea", "label": "From upstream", "statement": "Uses the lab's claim.", "rationale": "r",
        "grounding": [{"target": CLAIM, "layer": "lab", "relation": "supports", "evidence": QUOTE}]})
    assert "unverified_grounding" not in s
    accepted = run("ideation", "accept", s["proposal"])
    assert accepted["applied"]["grounding_accepted"] == 1 and "grounding_dropped" not in accepted["applied"]
    # the upstream changes: the claim is gone from the mirror, so the entry is stale and nothing fails
    (root / ".acadus-kb" / "upstreams" / "lab" / "papers" / f"{PAPER}.md").unlink()
    shown = run("ideation", "show", iid)
    assert shown["grounding"][0]["stale"] is True and shown["grounded"] is False
    assert run("validate")["status"] == "success"


# Disabling ----------------------------------------------------------------------------------------

def test_disabling_leaves_files_drops_rows_and_the_core_still_validates(ikb, run):
    iid = new(run)
    run("ideation", "ground", iid, CONCEPT, "--relation", "about", "--evidence", "Sorting pull requests before review.")
    index.update(ikb)
    assert rows(ikb, "SELECT COUNT(*) FROM ideation_ideas") == [(1,)]
    res = run("extensions", "disable", "ideation")
    assert res["status"] == "success"
    plain = KB(ikb.root)
    assert (plain.root / "ideas" / f"{iid}.md").exists()
    con = sqlite3.connect(plain.index_path)
    try:
        assert con.execute("SELECT COUNT(*) FROM nodes WHERE kind = 'idea'").fetchone() == (0,)
        assert con.execute("SELECT COUNT(*) FROM edges WHERE source_paper LIKE 'ideation:%'").fetchone() == (0,)
        assert con.execute("SELECT name FROM sqlite_master WHERE name LIKE 'ideation_%'").fetchall() == []
    finally:
        con.close()
    assert run("validate")["status"] == "success"
    assert run("ideation", "list")["status"] == "failure"
    assert run("get", iid)["status"] == "failure"
    assert run("extensions", "enable", "ideation")["status"] == "success"
    assert run("ideation", "list")["total"] == 1 and run("get", iid)["id"] == iid


def test_the_command_fails_in_a_kb_that_does_not_enable_ideation(golden_kb, run):
    res = run("ideation", "list")
    assert res["status"] == "failure" and "extensions enable ideation" in res["reason"]


def test_the_extension_declaration(ikb):
    ext = extensions.installed()["ideation"]
    assert (ext.name, ext.version, ext.requires, ext.record_dirs, ext.schemas) == ("ideation", "0.1.0", ">=3.0,<4", ("ideas", "sessions", "results", "transcripts"), ("idea", "session", "result", "run-export", "run-export-2", "experiment-bundle", "extract", "recheck", "redact", "recap"))
    assert ext.private_dirs == ("transcripts",)
    assert extensions.problems() == []
    assert set(ext.proposal_kinds) == {"ideation-suggest", "ideation-ground", "ideation-status", "ideation-edit", "ideation-contribute"}
    assert [k for k, v in ext.proposal_kinds.items() if v.agent_may_file] == ["ideation-suggest", "ideation-ground", "ideation-edit"]
    assert (ikb.root / "schema" / "ideation" / "idea.schema.json").exists()
    from acadus_kb import team
    assert "ideas" in team.owned_paths(ikb)
    store = Store(ikb)
    assert json.loads(extensions.packaged_text(ext, "schema/idea.schema.json"))["$id"] == "idea.schema.json"
    assert store.list("ideas") == []


# Review fixes: version history, exact evidence, index robustness, layers, identity -------------------------------

def test_the_version_history_is_enforced_by_the_gate(ikb, run):
    iid = new(run, statement="First wording.")
    run("ideation", "edit", iid, "--statement", "Second wording.")
    bad = {
        "a version that moves with no new statement": lambda fm: fm.__setitem__("version", 3),
        "a new statement with no new version": lambda fm: fm.__setitem__("statement", "Sneaked in."),
        "a version that goes down": lambda fm: fm.update(version=1, versions=[]),
        "an earlier entry that changed": lambda fm: fm["versions"][0].__setitem__("statement", "Rewritten history."),
        "an earlier entry that was dropped": lambda fm: fm.update(version=3, statement="Third.", versions=[]),
        "duplicate version numbers": lambda fm: fm.update(version=3, versions=[fm["versions"][0], dict(fm["versions"][0])]),
        "no authors": lambda fm: fm.__setitem__("authors", []),
        "a bumped version whose old values are not appended":
            lambda fm: fm.update(version=3, statement="Third.", versions=[*fm["versions"], {**fm["versions"][0], "version": 2, "statement": "Not it."}]),
    }
    for name, mutate in bad.items():
        res = put(ikb, iid, mutate)
        assert res["status"] == "failure", name
    assert frontmatter(ikb, iid)["version"] == 2 and errors(ikb) == []
    # the honest path still works, and so does a hand edit that is itself consistent
    assert run("ideation", "edit", iid, "--statement", "Third wording.")["idea"]["version"] == 3
    res = put(ikb, iid, lambda fm: fm.update(version=4, versions=[*fm["versions"], {
        "version": 3, "type": fm["type"], "statement": fm["statement"], "at": fm["version_at"], "by": fm["version_by"]}],
        statement="Fourth wording."))
    assert res["status"] == "success", res


def test_evidence_means_the_target_holds_this_text(ikb, run):
    from acadus_kb.ideation.grounding import holds, quote_problem
    assert holds("gamma delta epsilon zeta", ["alpha beta gamma delta epsilon zeta eta"])
    assert not holds("gamma delta epsilon zeta", ["alpha beta gamma delta", "epsilon zeta eta theta"])      # never a join
    assert quote_problem("Review latency") and quote_problem("a b c d") and not quote_problem("one two three four five")
    assert holds("REVIEW  latency dropped by “half” when bots", ["Review latency dropped by \"half\" when bots triaged"])
    iid = new(run)
    ground = lambda quote, target=CLAIM: run("ideation", "ground", iid, target, "--relation", "supports", "--evidence", quote)
    assert ground("Review latency dropped by half")["status"] == "success"                 # contained, 5 words
    assert ground("Review latency dropping by half when bots triaged pull requests")["status"] == "failure"     # near, not contained
    assert ground("Review latency")["status"] == "failure"                                  # too short
    assert ground(QUOTE + " It was remarkable.")["status"] == "failure"                    # longer than the text


def test_a_renamed_idea_file_stays_indexed(ikb, run):
    iid = new(run)
    index.update(ikb)
    src, dst = ikb.root / "ideas" / f"{iid}.md", ikb.root / "ideas" / "archive" / f"{iid}.md"
    dst.parent.mkdir()
    src.rename(dst)
    index.update(ikb)
    assert rows(ikb, "SELECT id FROM ideation_ideas") == [(iid,)] and rows(ikb, "SELECT id FROM nodes WHERE kind = 'idea'") == [(iid,)]
    dst.rename(src)
    index.update(ikb)
    assert rows(ikb, "SELECT id FROM ideation_ideas") == [(iid,)] and rows(ikb, "SELECT path FROM files WHERE path LIKE 'ideas/%'") == [(f"ideas/{iid}.md",)]


def test_one_malformed_idea_does_not_stop_the_others(ikb, run):
    good = new(run, title="Good one")
    bad = new(run, title="Bad one")
    p = ikb.root / "ideas" / f"{bad}.md"
    fm, body = split_doc(p.read_text())
    fm.update(version=3, versions=[{"version": 1, "type": "idea", "statement": "x", "at": "t", "by": "b"}] * 2)
    p.write_text(join_doc(fm, body))
    index.update(ikb, full=True)
    assert rows(ikb, "SELECT id FROM ideation_ideas") == [(good,)]
    assert any(bad in p["reason"] for p in extensions.problems(ikb))
    assert [i["id"] for i in tools.call(ikb, Ctx(), "ideas", {})["ideas"]] == [good]
    assert any(bad in e for e in errors(ikb))


@pytest.fixture
def lab_kb(tmp_path, monkeypatch, run):
    """A KB with no papers that subscribes to a pulled `lab`, with one idea grounded on a lab claim."""
    from fedhelpers import subscribe
    from fedscenario import build_lab
    lab = build_lab(tmp_path)
    root = tmp_path / "mine"
    init(root, name="Mine")
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    monkeypatch.setenv("ACADUS_USER", ME)
    subscribe(KB(root), {"name": "lab", "path": str(lab.root)})
    assert run("extensions", "enable", "ideation")["status"] == "success"
    assert upstreams.pull(KB(root))["status"] == "success"
    iid = new(run)
    assert run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE, "--layer", "lab")["status"] == "success"
    return KB(root), iid


def test_reads_never_raise_for_a_layer(lab_kb, run):
    kb, iid = lab_kb
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(re.sub(r'\[\[upstreams\]\]\nname = "lab"\npath = "[^"]*"\n', "", cfg.read_text()))                # the upstream is no longer configured
    kb = KB(kb.root)
    shown = run("ideation", "show", iid)
    assert shown["status"] == "success" and shown["grounding"][0]["verified"] is False and "lab" in shown["grounding"][0]["reason"]
    assert shown["grounding"][0]["stale"] is False
    assert run("ideation", "list", "--stale")["status"] == "success"
    assert tools.call(kb, Ctx(), "ideas", {"stale": False})["total"] == 1
    assert tools.call(kb, Ctx(), "get", {"id": iid})["grounding"][0]["verified"] is False
    assert run("ideation", "check")["problems"][0]["problem"].startswith("unverified")
    # only a write refuses an upstream that is not configured
    res = run("ideation", "ground", iid, CLAIM, "--relation", "extends", "--evidence", QUOTE, "--layer", "lab")
    assert res["status"] == "failure" and "no upstream named" in res["reason"]


def test_edges_need_their_target_and_check_lists_what_no_longer_holds(ikb, run):
    iid = new(run)
    run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE)
    run("ideation", "ground", iid, CONCEPT, "--relation", "about", "--evidence", "Sorting pull requests before review.")
    index.update(ikb)
    assert len(rows(ikb, "SELECT dst FROM edges WHERE source_paper = ?", f"ideation:{iid}")) == 2
    assert run("ideation", "check")["problems"] == [] and run("ideation", "check", iid)["checked"] == 2
    store = Store(ikb)
    update_paper(store, PAPER, lambda fm: fm.__setitem__("claims", []), Labels.from_store(store), machine=False)
    assert store.commit(Validator(ikb))["status"] == "success"
    index.update(ikb)
    assert rows(ikb, "SELECT dst FROM edges WHERE source_paper = ?", f"ideation:{iid}") == [(CONCEPT,)]
    res = run("ideation", "check")
    assert [(p["idea"], p["target"]) for p in res["problems"]] == [(iid, CLAIM)] and res["problems"][0]["problem"].startswith("stale")
    before = (ikb.root / "ideas" / f"{iid}.md").read_text()
    assert run("ideation", "check", iid)["status"] == "success" and (ikb.root / "ideas" / f"{iid}.md").read_text() == before


def test_an_edge_appears_when_the_paper_it_points_at_arrives(ikb, run):
    iid = new(run)
    run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE)
    p = ikb.root / "papers" / f"{PAPER}.md"
    text = p.read_text()
    p.unlink()
    index.update(ikb)
    assert rows(ikb, "SELECT dst FROM edges WHERE source_paper = ?", f"ideation:{iid}") == []
    p.write_text(text)
    index.update(ikb)
    assert rows(ikb, "SELECT dst FROM edges WHERE source_paper = ?", f"ideation:{iid}") == [(CLAIM,)]


def test_people_are_recorded_and_the_placeholder_is_not(ikb, run, monkeypatch):
    iid = new(run)
    run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE, "--user", "ada@example.org")
    (e,) = frontmatter(ikb, iid)["grounding"]
    assert e["accepted_by"] == "ada@example.org" and re.match(r"\d{4}-\d\d-\d\dT", e["accepted_at"])
    other = new(run, title="Another")
    for argv in (["link", iid, other, "--relation", "refines"], ["unground", iid, CLAIM], ["status", iid, "active"]):
        assert run("ideation", *argv, "--user", "ada@example.org")["status"] == "success", argv
    s = suggest(ikb)["proposal"]
    assert run("ideation", "drop", s, "--user", "ada@example.org", "--note", "no")["status"] == "success"
    assert "dropped by ada@example.org: no" in [p for p in resolved_proposals(Store(ikb)) if p["id"] == s][0]["decision"]["note"]
    monkeypatch.delenv("ACADUS_USER")
    subprocess.run(["git", "-C", str(ikb.root), "init", "-q"], check=True)
    subprocess.run(["git", "-C", str(ikb.root), "config", "user.email", "acadus-kb@localhost"], check=True)
    for argv in (["ground", iid, CLAIM, "--relation", "supports", "--evidence", QUOTE], ["status", iid, "tested"],
                 ["drop", suggest(ikb, label="Again")["proposal"]]):
        assert run("ideation", *argv)["status"] == "failure", argv


def test_layers_are_checked_at_filing_and_an_unreadable_one_leaves_the_proposal_open(tmp_path, monkeypatch, run):
    from fedhelpers import subscribe
    from fedscenario import build_lab
    lab = build_lab(tmp_path)
    root = tmp_path / "mine"
    init(root, name="Mine")
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    monkeypatch.setenv("ACADUS_USER", ME)
    kb = subscribe(KB(root), {"name": "lab", "path": str(lab.root)})
    assert run("extensions", "enable", "ideation")["status"] == "success"
    kb = KB(root)
    iid = new(run)
    ctx = Ctx(role="contributor")
    entry = {"target": CLAIM, "relation": "supports", "evidence": QUOTE}
    with pytest.raises(KBError, match="is not local or an upstream"):
        tools.call(kb, ctx, "idea_suggest", {"type": "idea", "label": "x", "statement": "y", "rationale": "r",
                                             "grounding": [{**entry, "layer": "nope"}]})
    with pytest.raises(KBError, match="is not local or an upstream"):
        tools.call(kb, ctx, "idea_ground", {"idea_id": iid, "rationale": "r", "layer": "nope", **entry})
    assert open_proposals(Store(kb)) == []
    # `lab` is configured but was never pulled: filing works, accepting says why not, and the proposal stays open
    s = tools.call(kb, ctx, "idea_suggest", {"type": "idea", "label": "From lab", "statement": "Uses lab.", "rationale": "r",
                                             "grounding": [{**entry, "layer": "lab"}]})
    g = tools.call(kb, ctx, "idea_ground", {"idea_id": iid, "rationale": "r", "layer": "lab", **entry})
    for pid in (s["proposal"], g["proposal"]):
        res = run("ideation", "accept", pid)
        assert res["status"] == "failure" and "cannot be read now" in res["reason"]
    assert {p["id"] for p in open_proposals(Store(kb))} == {s["proposal"], g["proposal"]} and resolved_proposals(Store(kb)) == []
    assert upstreams.pull(KB(root))["status"] == "success"
    assert run("ideation", "accept", g["proposal"])["status"] == "success"
    assert run("ideation", "accept", s["proposal"])["applied"]["grounding_accepted"] == 1


def test_a_patch_is_checked_whole_before_it_is_filed(ikb):
    ctx = Ctx(role="contributor")
    base = {"type": "idea", "label": "x", "statement": "y", "rationale": "r"}
    for extra in ({"turns": [-1], "session": "s"}, {"label": "L" * 400}, {"grounding": [{"target": "t", "relation": "supports", "evidence": "short"}]},
                  {"grounding": [{"target": "t", "relation": "loves", "evidence": "a long enough quote to pass the length"}]}):
        with pytest.raises(KBError):
            tools.call(ikb, ctx, "idea_suggest", {**base, **extra})
    assert open_proposals(Store(ikb)) == []
    from acadus_kb.ideation.proposals import patch_problem
    assert patch_problem("ideation-suggest", {"type": "idea", "title": "t", "statement": "s", "session": 5})
    assert patch_problem("ideation-ground", {"idea_id": "bad id", "target": "t", "relation": "about", "evidence": "x" * 30})
    assert patch_problem("ideation-status", {"idea_id": "idea-a-aaaaaa", "status": "nope"})
    assert patch_problem("ideation-suggest", {"type": "idea", "title": "t", "statement": "s", "extra": 1})


def test_a_link_whose_target_disappears_is_not_an_error(ikb, run):
    a, b = new(run, title="A"), new(run, title="B")
    run("ideation", "link", a, b, "--relation", "depends-on")
    (ikb.root / "ideas" / f"{b}.md").unlink()
    assert errors(ikb) == [] and run("validate")["status"] == "success"
    assert run("ideation", "edit", a, "--title", "A renamed")["status"] == "success"
    assert run("ideation", "edit", a, "--statement", "A new statement.")["status"] == "success"
    shown = run("ideation", "show", a)
    assert shown["links"][0]["missing"] is True and shown["links"][0]["exists"] is False
    index.update(ikb)
    assert rows(ikb, "SELECT * FROM edges WHERE source_paper = ?", f"ideation:{a}") == []
    # a new link to a missing idea is still refused
    assert run("ideation", "link", a, "idea-gone-aaaaaa", "--relation", "refines")["status"] == "failure"
    res = put(ikb, a, lambda fm: fm["links"].append({"idea": "idea-gone-aaaaaa", "relation": "refines"}))
    assert res["status"] == "failure" and "unknown idea" in res["errors"][0]


def test_an_accepted_entry_is_replaced_only_on_purpose_and_never_by_an_agent(ikb, run):
    iid = new(run)
    first = "Review latency dropped by half when bots triaged"
    assert run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", first, "--user", "ada@example.org")["status"] == "success"
    same = run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", first)
    assert same["status"] == "success" and same["changed"] is False
    other = "dropped by half when bots triaged pull requests"
    res = run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", other)
    assert res["status"] == "failure" and "already grounded" in res["reason"] and "ada@example.org" in res["reason"]
    res = run("ideation", "ground", iid, CLAIM, "--relation", "supports", "--evidence", other, "--replace", "--user", "bo@example.org")
    assert res["status"] == "success" and res["replaced"]["by"] == "bo@example.org" and res["replaced"]["entry"]["accepted_by"] == "ada@example.org"
    (e,) = frontmatter(ikb, iid)["grounding"]
    assert e["evidence"] == other and e["accepted_by"] == "bo@example.org"
    ctx = Ctx(role="contributor")
    ident = tools.call(ikb, ctx, "idea_ground", {"idea_id": iid, "target": CLAIM, "relation": "supports", "evidence": other, "rationale": "r"})
    diff = tools.call(ikb, ctx, "idea_ground", {"idea_id": iid, "target": CLAIM, "relation": "supports", "evidence": first, "rationale": "r"})
    assert run("ideation", "accept", ident["proposal"])["status"] == "obsolete"
    res = run("ideation", "accept", diff["proposal"])
    assert res["status"] == "failure" and "already grounded" in res["reason"]
    assert diff["proposal"] in {p["id"] for p in open_proposals(Store(ikb))}
    assert frontmatter(ikb, iid)["grounding"][0]["evidence"] == other


def test_a_slug_that_is_both_a_concept_and_a_challenge_needs_a_kind(ikb, run, monkeypatch):
    from acadus_kb.ideation import grounding
    both = lambda store, kind, slug: grounding.Target(kind, slug, f"a {kind}", [f"This text belongs to the {kind} of this name."])
    store = Store(ikb)
    with monkeypatch.context() as m:
        m.setattr(grounding, "_vocab_target", both)
        with pytest.raises(grounding.Ambiguous):
            grounding.lookup(store, "shared-slug")
        assert grounding.lookup(store, "shared-slug", "challenge").kind == "challenge"
        g = grounding.Grounder(ikb, store)
        quote = "This text belongs to the concept of this name."
        res = g.check(grounding.entry_of("shared-slug", "about", quote))
        assert res.status == "missing" and "target_kind" in res.message
        assert g.check(grounding.entry_of("shared-slug", "about", quote, target_kind="concept")).status == "ok"
        assert g.check(grounding.entry_of("shared-slug", "about", quote, target_kind="challenge")).status == "mismatch"
    # through the command, on a real concept
    iid = new(run)
    assert run("ideation", "ground", iid, CONCEPT, "--relation", "about", "--evidence", "Sorting pull requests before review.",
               "--target-kind", "concept")["status"] == "success"
    assert run("ideation", "ground", iid, CONCEPT, "--relation", "extends", "--evidence", "Sorting pull requests before review.",
               "--target-kind", "challenge")["status"] == "failure"
    assert frontmatter(ikb, iid)["grounding"][0]["target_kind"] == "concept"
