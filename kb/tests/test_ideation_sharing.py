"""Unit 5a: who edits a shared idea, several authors, and edit proposals (src/acadus_kb/ideation/sharing.py).

The rules are checked on a shared KB through `sharing.may`, through `tools.call` with roles, through the local web app
(which knows no role, so everything is allowed there), and through the org server's routes and MCP with real roles."""
import json

import pytest
from server_support import git
from starlette.testclient import TestClient
from test_ideation_records import CLAIM, ME, QUOTE, frontmatter
from test_ideation_web import B, PREFIX, local, make_idea
from test_server_web import BOB, CAROL, DAVE, ERIN, hosted_org, mcp_call, mcp_tool

from acadus_kb import apply, tools, web
from acadus_kb.ideation import cli, ops, sessions, sharing
from acadus_kb.ideation.proposals import PROPOSAL_KINDS
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.proposals import file_proposal, find, open_proposals, resolved_proposals
from acadus_kb.tools import Ctx, ToolError
from acadus_kb.validate import Validator

ADA, BEN, CAT, DEE = (f"{n}@example.org" for n in ("ada", "ben", "cat", "dee"))
STATEMENT = "Visible uncertainty improves trust calibration."


@pytest.fixture
def ikb(golden_kb, run, monkeypatch):
    """The golden KB (six papers) with ideation enabled."""
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


@pytest.fixture
def hx(org, golden_kb, run, monkeypatch):
    """The org server's `hall` KB (shared; carol contributor, dave maintainer, bob reader) with ideation enabled."""
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    monkeypatch.delenv("ACADUS_USER")
    return hosted_org(org, golden_kb)


@pytest.fixture
def skb(ikb, run):
    """The golden KB with ideation, as a shared KB with no role in play (a folder)."""
    assert run("kind", "set", "shared", "--owner", ME)["status"] == "success"
    return KB(ikb.root)


def new_idea(run, who, title="Trust calibration probe", **more):
    argv = ["ideation", "new", "--type", "hypothesis", "--title", title, "--statement", STATEMENT, "--user", who]
    for k, v in more.items():
        argv += [f"--{k}", v]
    res = run(*argv)
    assert res["status"] == "success", res
    return res["idea"]["id"]


def session_with(kb, turns, who=ADA):
    """A session holding `turns`, a list of (speaker, text); returns its id."""
    def go(store):
        fm = sessions.create(store, title="Group thinking", who=who)
        for speaker, text in turns:
            sessions.append_turn(store, fm["session_id"], speaker, text)
        return {"id": fm["session_id"]}
    return cli._write(kb, "test session", go)["id"]


def file_suggest(kb, label="Triage by risk", **more):
    """Files a suggestion the way a turn's extraction does: from the machine source `ideation-extract`, and listed on
    the session it names."""
    patch = {"type": "idea", "title": label, "statement": "Triage pull requests by estimated risk.", **more}

    def go(store):
        p = file_proposal(store, "ideation-suggest", "Suggest idea: " + label, "Seen in two papers.", [], patch,
                          created_by="ideation-extract")
        if patch.get("session"):
            sessions.add_suggested(store, patch["session"], [p["id"]])
        return {"id": p["id"]}
    return cli._write(kb, "test suggestion", go)["id"]


def open_one(kb, pid):
    return find(Store(kb), pid)[1]


# The permission function ----------------------------------------------------------------------------------------

def test_a_personal_kb_and_a_local_kb_with_no_role_allow_everything(ikb, skb, run):
    iid = new_idea(run, ADA)
    fm = ops.load(Store(ikb), iid)[0]
    for action in sharing.ACTIONS:
        if action in sharing.PROPOSAL:
            continue
        assert sharing.may(skb, ERIN, None, action, idea=fm) == (True, "")      # a folder: no role, the person decides
    personal = KB(ikb.root)
    personal.config.set("kb.kind", "personal")
    for role in ("reader", "contributor"):
        assert sharing.may(personal, ERIN, role, "edit", idea=fm) == (True, "")


def test_readers_write_nothing_and_maintainers_and_owners_do_everything(skb, run):
    iid = new_idea(run, ADA)
    fm = ops.load(Store(skb), iid)[0]
    for action in (*sharing.CREATE, *sharing.EDIT):
        ok, why = sharing.may(skb, ERIN, "reader", action, idea=fm)
        assert not ok and "readers" in why, action
        for role in ("maintainer", "owner"):
            assert sharing.may(skb, ERIN, role, action, idea=fm) == (True, ""), (role, action)
    pid = file_suggest(skb)
    assert sharing.may(skb, ERIN, "reader", "accept", proposal=open_one(skb, pid))[0] is False
    assert sharing.may(skb, ERIN, "maintainer", "accept", proposal=open_one(skb, pid))[0] is True
    assert sharing.may(skb, ERIN, "owner", "drop", proposal=pid)[0] is True


def test_a_contributor_creates_and_speaks_but_edits_only_their_own_ideas(skb, run):
    mine, theirs = new_idea(run, ADA), new_idea(run, BEN, title="Another probe")
    store = Store(skb)
    for action in sharing.CREATE:
        assert sharing.may(skb, ADA, "contributor", action)[0] is True
    for action in sharing.EDIT:
        assert sharing.may(skb, ADA, "contributor", action, idea=mine) == (True, ""), action
        ok, why = sharing.may(skb, ADA, "contributor", action, idea=theirs)
        assert not ok and theirs in why and ("proposal" in why) == (action in sharing.FILEABLE), action
    # an idea can be given by its id, and authors are compared without regard to case
    assert sharing.may(skb, ADA.upper(), "contributor", "edit", idea=mine)[0] is True
    assert sharing.may(skb, ADA, "contributor", "edit", idea="idea-nothing-aaaaaa")[0] is False
    with pytest.raises(KBError, match="not an author"):
        sharing.check(skb, ADA, "contributor", "edit", idea=ops.load(store, theirs)[0])


def test_who_decides_a_suggestion_a_grounding_an_edit_and_a_status(skb, run):
    iid = new_idea(run, ADA)
    sid = session_with(skb, [(ADA, "What if we showed uncertainty?"), ("assistant", "Maybe."), (BEN, "Yes, as a bar.")])
    from_session = file_suggest(skb, session=sid, turns=[1])
    no_session = file_suggest(skb, label="Loose idea")
    store = Store(skb)
    ground = file_proposal(store, "ideation-ground", "g", "r", [], {
        "idea_id": iid, "target": CLAIM, "relation": "supports", "evidence": QUOTE}, created_by=BEN)
    status = file_proposal(store, "ideation-status", "s", "r", [], {"idea_id": iid, "status": "active"}, created_by=BEN)
    assert store.commit(Validator(skb))["status"] == "success"
    edit = sharing.file_edit(skb, BEN, iid, {"title": "A better title"})["proposal"]
    # a suggestion with a session: whoever spoke in it (the assistant does not count), or a maintainer
    p = open_one(skb, from_session)
    assert sharing.may(skb, ADA, "contributor", "accept", proposal=p)[0] is True
    assert sharing.may(skb, BEN, "contributor", "drop", proposal=p)[0] is False, "BEN spoke after the cited turn"
    late = open_one(skb, file_suggest(skb, label="Later", session=sid, turns=[3]))
    assert sharing.may(skb, ADA, "contributor", "accept", proposal=late)[0] is True, "ADA was in the conversation by then"
    assert sharing.may(skb, BEN, "contributor", "accept", proposal=late)[0] is True
    ok, why = sharing.may(skb, CAT, "contributor", "accept", proposal=p)
    assert not ok and sid in why
    assert sharing.may(skb, CAT, "contributor", "accept", proposal=from_session)[0] is False, "a proposal id works too"
    assert sharing.may(skb, CAT, "maintainer", "accept", proposal=p)[0] is True
    # a suggestion with no session: a maintainer
    q = open_one(skb, no_session)
    assert sharing.may(skb, ADA, "contributor", "accept", proposal=q)[0] is False
    assert sharing.may(skb, ADA, "maintainer", "drop", proposal=q)[0] is True
    # grounding, edits, and status proposals: the idea's authors, or a maintainer
    for pid in (ground["id"], edit, status["id"]):
        pr = open_one(skb, pid)
        assert sharing.may(skb, ADA, "contributor", "accept", proposal=pr)[0] is True, pr["kind"]
        assert sharing.may(skb, ADA, "contributor", "drop", proposal=pr)[0] is True, pr["kind"]
        ok, why = sharing.may(skb, BEN, "contributor", "accept", proposal=pr)
        assert not ok and iid in why, pr["kind"]
        assert sharing.may(skb, BEN, "maintainer", "drop", proposal=pr)[0] is True
    # a kind this unit does not know is a maintainer's
    foreign = {"kind": "ideation-contribute", "patch": {}}
    assert sharing.may(skb, ADA, "contributor", "accept", proposal=foreign)[0] is False
    with pytest.raises(ValueError):
        sharing.may(skb, ADA, "owner", "delete")


# Authors ---------------------------------------------------------------------------------------------------------

def test_authors_carry_since_and_how_and_old_entries_stay_valid(skb, run):
    iid = new_idea(run, ADA)
    (a,) = frontmatter(skb, iid)["authors"]
    assert a["id"] == ADA and a["how"] == "created" and a["since"].startswith("20")
    store = Store(skb)
    fm, notes = ops.load(store, iid)
    ops.put(store, {**fm, "authors": [{"id": ADA}, {"id": BEN, "name": "Ben"}]}, notes)       # an entry as v1 wrote it
    assert store.commit(Validator(skb))["status"] == "success"
    # a person who edits the statement joins, once, with how = edited; one who already is an author is kept as is
    assert run("ideation", "edit", iid, "--statement", "Uncertainty shown as a bar helps.", "--user", CAT)["status"] == "success"
    assert run("ideation", "edit", iid, "--statement", "Uncertainty shown as a bar helps a lot.", "--user", CAT)["status"] == "success"
    assert run("ideation", "edit", iid, "--statement", "Uncertainty shown as a bar helps most.", "--user", ADA)["status"] == "success"
    authors = frontmatter(skb, iid)["authors"]
    assert [x["id"] for x in authors] == [ADA, BEN, CAT]
    assert authors[0] == {"id": ADA} and authors[2]["how"] == "edited"


def test_the_validator_keeps_authors_unique_by_id(skb, run):
    iid = new_idea(run, ADA)
    store = Store(skb)
    fm, notes = ops.load(store, iid)
    ops.put(store, {**fm, "authors": [*fm["authors"], {"id": ADA.upper().lower(), "how": "edited"}]}, notes)
    res = store.commit(Validator(skb))
    assert res["status"] == "failure" and "listed more than once" in " ".join(res["errors"])
    store = Store(skb)
    ops.put(store, {**fm, "authors": [*fm["authors"], {"id": BEN, "how": "teleported"}]}, notes)
    assert store.commit(Validator(skb))["status"] == "failure", "how is one of the five words"


def test_accepting_a_suggestion_makes_the_acceptor_and_the_cited_speakers_authors(skb, run):
    sid = session_with(skb, [(ADA, "What if we showed uncertainty?"), ("assistant", "A bar, perhaps."),
                             (BEN, "As a bar, yes."), (CAT, "I was only listening.")])
    pid = file_suggest(skb, session=sid, turns=[1, 2, 3])
    res = run("ideation", "accept", pid, "--user", DEE)
    assert res["status"] == "success", res
    fm = frontmatter(skb, res["applied"]["idea"])
    assert [(a["id"], a["how"]) for a in fm["authors"]] == [(DEE, "accepted"), (ADA, "spoke"), (BEN, "spoke")]
    assert fm["created_by"] == DEE and "assistant" not in json.dumps(fm["authors"])
    # someone who spoke a cited turn and accepts is an author as a speaker, once
    pid = file_suggest(skb, label="Second one", session=sid, turns=[3])
    fm = frontmatter(skb, run("ideation", "accept", pid, "--user", BEN)["applied"]["idea"])
    assert [(a["id"], a["how"]) for a in fm["authors"]] == [(BEN, "spoke")]
    # a suggestion that cites no turns has only the acceptor
    pid = file_suggest(skb, label="Third one", session=sid)
    fm = frontmatter(skb, run("ideation", "accept", pid, "--user", DEE)["applied"]["idea"])
    assert [(a["id"], a["how"]) for a in fm["authors"]] == [(DEE, "accepted")]


# The edit proposal -----------------------------------------------------------------------------------------------

def test_the_edit_tool_files_a_proposal_for_a_person_and_checks_the_patch(skb, run):
    iid = new_idea(run, ADA)
    ctx = Ctx(user=BEN, role="contributor", source=BEN)
    res = tools.call(skb, ctx, "idea_edit", {"idea_id": iid, "rationale": "Clearer.", "label": "A clearer title",
                                             "status": "active"})
    assert res["status"] == "success" and res["filed"] is True and "a maintainer to accept or drop" in res["note"]
    p = open_one(skb, res["proposal"])
    assert p["kind"] == "ideation-edit" and p["created_by"] == BEN and p["rationale"] == "Clearer."
    assert p["patch"] == {"idea_id": iid, "base_version": 1, "base": {"title": "Trust calibration probe", "status": "draft"},
                          "changes": {"title": "A clearer title", "status": "active"}}
    assert frontmatter(skb, iid)["title"] == "Trust calibration probe", "the tool never edits"
    again = tools.call(skb, ctx, "idea_edit", {"idea_id": iid, "rationale": "Clearer.", "label": "A clearer title",
                                               "status": "active"})
    assert again["proposal"] == res["proposal"] and len(open_proposals(Store(skb))) == 1, "the same change is not filed twice"
    with pytest.raises(ToolError, match="needs the contributor role"):
        tools.call(skb, Ctx(user=BEN, role="reader"), "idea_edit", {"idea_id": iid, "rationale": "r", "label": "x"})
    with pytest.raises(KBError, match="nothing to change"):
        tools.call(skb, ctx, "idea_edit", {"idea_id": iid, "rationale": "r"})
    assert tools.call(skb, ctx, "idea_edit", {"idea_id": "idea-gone-aaaaaa", "rationale": "r", "label": "x"})["status"] == "failure"
    bad = tools.call(skb, ctx, "idea_edit", {"idea_id": iid, "rationale": "r", "statement": "ok\n## heading"})
    assert bad["status"] == "failure" and "## " in bad["error"]
    assert PROPOSAL_KINDS["ideation-edit"].agent_may_file is True
    # a tool call with a role needs an identity on a shared KB; one with no role does not
    assert tools.call(skb, Ctx(role="contributor", source="mcp"), "idea_suggest",
                      {"type": "idea", "label": "Triage", "statement": "s", "rationale": "r"})["filed"] is True


def test_a_contributors_edit_is_accepted_by_an_author_and_the_proposer_becomes_one(skb, run):
    iid = new_idea(run, ADA)
    pid = sharing.file_edit(skb, BEN, iid, {"statement": "Uncertainty shown as a bar helps.", "title": "Bar of doubt",
                                            "status": "active"}, "A bar is easier to read.")["proposal"]
    res = run("ideation", "accept", pid, "--user", ADA)
    assert res["status"] == "success" and res["applied"] == {"idea": iid, "version": 2, "proposer": BEN}
    fm = frontmatter(skb, iid)
    assert (fm["version"], fm["statement"], fm["title"], fm["status"]) == (2, "Uncertainty shown as a bar helps.", "Bar of doubt", "active")
    assert fm["version_by"] == BEN and fm["versions"][0]["by"] == ADA and fm["versions"][0]["statement"] == STATEMENT
    assert [(a["id"], a["how"]) for a in fm["authors"]] == [(ADA, "created"), (BEN, "edited")]
    assert resolved_proposals(Store(skb))[0]["decision"]["outcome"] == "approved"
    # a title or status change leaves the version alone, and the proposer is an author all the same
    other = new_idea(run, ADA, title="Second probe")
    pid = sharing.file_edit(skb, CAT, other, {"title": "Renamed", "add_links": [{"idea": iid, "relation": "depends-on"}]})["proposal"]
    assert run("ideation", "accept", pid, "--user", ADA)["status"] == "success"
    fm = frontmatter(skb, other)
    assert fm["version"] == 1 and fm["title"] == "Renamed" and fm["links"] == [{"idea": iid, "relation": "depends-on"}]
    assert [a["id"] for a in fm["authors"]] == [ADA, CAT]
    pid = sharing.file_edit(skb, CAT, other, {"remove_links": [{"idea": iid}]})["proposal"]
    assert run("ideation", "accept", pid, "--user", ADA)["status"] == "success" and frontmatter(skb, other)["links"] == []
    # the page's list and the CLI's both show it while open
    pid = sharing.file_edit(skb, DEE, other, {"title": "Third name"})["proposal"]
    assert pid in [s["id"] for s in run("ideation", "suggestions")["suggestions"]]
    assert run("ideation", "drop", pid, "--user", ADA)["status"] == "success"
    assert frontmatter(skb, other)["title"] == "Renamed"


def test_a_stale_base_version_makes_a_change_to_the_statement_obsolete(skb, run):
    iid = new_idea(run, ADA)
    on_statement = sharing.file_edit(skb, BEN, iid, {"statement": "Uncertainty shown as a bar helps."})["proposal"]
    on_title = sharing.file_edit(skb, BEN, iid, {"title": "Only a title"})["proposal"]
    on_type = sharing.file_edit(skb, BEN, iid, {"type": "question"})["proposal"]
    assert run("ideation", "edit", iid, "--statement", "Something else entirely.", "--user", ADA)["status"] == "success"
    res = run("ideation", "accept", on_statement, "--user", ADA)
    assert res["status"] == "obsolete" and "statement changed" in resolved_proposals(Store(skb))[0]["decision"]["note"]
    assert run("ideation", "accept", on_type, "--user", ADA)["status"] == "obsolete"
    assert frontmatter(skb, iid)["statement"] == "Something else entirely." and frontmatter(skb, iid)["version"] == 2
    # a change that does not touch the statement still applies, and so does one that is already true
    assert run("ideation", "accept", on_title, "--user", ADA)["status"] == "success"
    with pytest.raises(KBError, match="already has every change"):
        sharing.file_edit(skb, CAT, iid, {"title": "Only a title"})
    assert [a["id"] for a in frontmatter(skb, iid)["authors"]] == [ADA, BEN], "an obsolete edit makes nobody an author"
    # an idea that is gone
    gone = sharing.file_edit(skb, BEN, iid, {"title": "Soon gone"})["proposal"]
    (skb.root / "ideas" / f"{iid}.md").unlink()
    assert apply.approve(skb, gone, user=ADA)["status"] == "obsolete"


def test_the_patch_of_an_edit_is_checked_when_it_is_filed():
    from acadus_kb.ideation.proposals import patch_problem
    iid = "idea-trust-calibration-probe-k3x7q2"
    assert patch_problem("ideation-edit", {"idea_id": iid, "base_version": 1, "changes": {"title": "x", "add_links": [
        {"idea": iid, "relation": "refines", "version": 2}], "remove_links": [{"idea": iid}]}}) is None
    for patch in ({"idea_id": iid, "base_version": 1, "changes": {}},
                  {"idea_id": iid, "base_version": 0, "changes": {"title": "x"}},
                  {"idea_id": iid, "base_version": 1, "changes": {"colour": "red"}},
                  {"idea_id": "nope", "base_version": 1, "changes": {"title": "x"}},
                  {"idea_id": iid, "base_version": 1, "changes": {"status": "finished"}},
                  {"idea_id": iid, "base_version": 1, "changes": {"add_links": [{"idea": iid, "relation": "owns"}]}},
                  {"idea_id": iid, "changes": {"title": "x"}},
                  {"idea_id": iid, "base_version": 1, "changes": {"statement": "a\n## b"}}):
        assert patch_problem("ideation-edit", patch), patch


# Through the web ---------------------------------------------------------------------------------------------

def test_the_local_web_app_knows_no_role_so_the_person_acting_may_do_everything(skb, run):
    app = web.build_app(skb, "tok", user=lambda request: request.headers.get("x-user"))
    c = TestClient(app, base_url="http://127.0.0.1", headers={"x-acadus-token": "tok"})
    as_ = lambda who: {"x-user": who}                                      # noqa: E731
    iid = c.post(f"{PREFIX}/ideas", json={"type": "idea", "title": "Probe", "statement": STATEMENT}, headers=as_(ADA)).json()["idea"]["id"]
    got = c.get(f"{PREFIX}/ideas/{iid}", headers=as_(BEN)).json()
    assert all(v["allowed"] for v in got["can"].values()) and got["proposed_changes"] == []
    r = c.put(f"{PREFIX}/ideas/{iid}", json={"statement": "Bars help."}, headers=as_(BEN))
    assert r.status_code == 200 and r.json()["version_moved"] is True, "no role: the acting person edits directly"
    assert [(a["id"], a["how"]) for a in frontmatter(skb, iid)["authors"]] == [(ADA, "created"), (BEN, "edited")]
    # speakers become authors through the route too, and the acceptor comes first
    sid = session_with(skb, [(ADA, "Show the uncertainty."), ("assistant", "How?"), (CAT, "As a bar.")])
    pid = file_suggest(skb, session=sid, turns=[1, 2, 3])
    sug = c.get(f"{PREFIX}/sessions/{sid}", headers=as_(DEE)).json()["suggestions"][0]
    assert sug["can"]["accept"]["allowed"] is True
    res = c.post(f"{PREFIX}/suggestions/{pid}/accept", json={}, headers=as_(DEE)).json()
    fm = frontmatter(skb, res["applied"]["idea"])
    assert [(a["id"], a["how"]) for a in fm["authors"]] == [(DEE, "accepted"), (ADA, "spoke"), (CAT, "spoke")]
    # the idea page lists them with how each became one
    page = c.get(f"{PREFIX}/ideas/{res['applied']['idea']}", headers=as_(ADA)).json()
    assert [a["how"] for a in page["frontmatter"]["authors"]] == ["accepted", "spoke", "spoke"]


def test_a_personal_kb_through_the_web_is_unchanged(ikb, run):
    c = local(ikb)
    iid = make_idea(c)
    got = c.get(f"{PREFIX}/ideas/{iid}").json()
    assert all(v["allowed"] for v in got["can"].values())
    assert c.put(f"{PREFIX}/ideas/{iid}", json={"title": "New title"}).json()["changed"] is True
    assert c.put(f"{PREFIX}/ideas/{iid}/notes", json={"text": "n"}).status_code == 200


def test_on_the_server_a_contributor_edits_their_own_idea_and_proposes_to_others(hx):
    hx.admin.add_grant("test", "hall", "user", ERIN, "contributor")
    carol, erin, dave, bob = (hx.as_user(u) for u in (CAROL, ERIN, DAVE, BOB))
    iid = make_idea(carol, B)
    # the author edits directly, the reason says nothing
    r = carol.put(f"{B}{PREFIX}/ideas/{iid}", json={"title": "Carol's title"})
    assert r.status_code == 200 and r.json()["changed"] is True
    got = erin.get(f"{B}{PREFIX}/ideas/{iid}").json()
    assert got["can"]["edit"]["allowed"] is False and iid in got["can"]["edit"]["reason"]
    assert carol.get(f"{B}{PREFIX}/ideas/{iid}").json()["can"]["edit"] == {"allowed": True, "reason": ""}
    # Erin is not an author: her edit, status, and link changes are filed, never applied
    r = erin.put(f"{B}{PREFIX}/ideas/{iid}", json={"statement": "Uncertainty as a bar helps.", "rationale": "Clearer."})
    assert r.status_code == 200 and r.json()["status"] == "filed" and "ideation-edit proposal was filed" in r.json()["note"]
    filed = r.json()["proposal"]
    r = erin.put(f"{B}{PREFIX}/ideas/{iid}/status", json={"status": "active"})
    assert r.json()["status"] == "filed"
    friend = make_idea(carol, B, title="Friend idea")
    r = erin.post(f"{B}{PREFIX}/ideas/{iid}/link", json={"target": friend, "relation": "refines"})
    assert r.json()["status"] == "filed"
    assert frontmatter(KB(hx.folder("hall")), iid)["statement"] == "Visible uncertainty improves trust calibration."
    # what she may not even propose is refused with the reason
    for method, path, body in (("post", f"/ideas/{iid}/ground", {"target": "x", "relation": "supports", "evidence": "y" * 30}),
                               ("post", f"/ideas/{iid}/unground", {"target": "x"}), ("put", f"/ideas/{iid}/notes", {"text": "n"})):
        r = getattr(erin, method)(f"{B}{PREFIX}{path}", json=body)
        assert r.status_code == 400 and "only the authors" in r.json()["error"], path
    # a fork is a new idea of hers, and a session is open to her
    assert erin.post(f"{B}{PREFIX}/ideas/{iid}/fork", json={}).status_code == 200
    assert erin.post(f"{B}{PREFIX}/sessions", json={"title": "Mine"}).status_code == 200
    # the proposals show on the idea page with who may decide them
    page = carol.get(f"{B}{PREFIX}/ideas/{iid}").json()
    assert {c["id"] for c in page["proposed_changes"]} >= {filed}
    change = next(c for c in page["proposed_changes"] if c["id"] == filed)
    assert change["created_by"] == ERIN and change["stale"] is False and change["patch"]["base_version"] == 1
    assert change["can"]["accept"]["allowed"] is True and change["can"]["drop"]["allowed"] is True
    theirs = next(c for c in erin.get(f"{B}{PREFIX}/ideas/{iid}").json()["proposed_changes"] if c["id"] == filed)
    assert theirs["can"]["accept"]["allowed"] is False and "authors" in theirs["can"]["accept"]["reason"]
    # Erin cannot decide her own proposal, Bob (a reader) cannot, an author can
    r = erin.post(f"{B}{PREFIX}/suggestions/{filed}/accept", json={})
    assert r.status_code == 400 and "authors of" in r.json()["error"]
    withdraw = erin.put(f"{B}{PREFIX}/ideas/{iid}", json={"title": "Withdraw me"}).json()["proposal"]
    assert carol.post(f"{B}{PREFIX}/suggestions/{withdraw}/drop", json={}).status_code == 200      # an author drops it
    withdraw = erin.put(f"{B}{PREFIX}/ideas/{iid}", json={"title": "Withdraw me too"}).json()["proposal"]
    assert erin.post(f"{B}{PREFIX}/suggestions/{withdraw}/drop", json={}).status_code == 200       # the filer takes it back
    notes = [p["decision"]["note"] for p in resolved_proposals(Store(KB(hx.folder("hall")))) if p["id"] == withdraw]
    assert notes == [f"withdrawn by {ERIN}"]
    assert bob.post(f"{B}{PREFIX}/suggestions/{filed}/accept", json={}).status_code == 403
    assert filed in [s["id"] for s in bob.get(f"{B}{PREFIX}/suggestions").json()["suggestions"]]
    done = carol.post(f"{B}{PREFIX}/suggestions/{filed}/accept", json={})
    assert done.status_code == 200 and done.json()["applied"]["proposer"] == ERIN
    fm = frontmatter(KB(hx.folder("hall")), iid)
    assert fm["version"] == 2 and fm["statement"] == "Uncertainty as a bar helps." and fm["version_by"] == ERIN
    assert [(a["id"], a["how"]) for a in fm["authors"]] == [(CAROL, "created"), (ERIN, "edited")]
    # now Erin is an author, so her next edit is direct
    assert erin.put(f"{B}{PREFIX}/ideas/{iid}", json={"title": "Erin's title"}).json()["changed"] is True
    # the status proposal she filed is still open, and a maintainer decides it
    status_id = next(s["id"] for s in dave.get(f"{B}{PREFIX}/suggestions").json()["suggestions"] if s["patch"].get("changes", {}).get("status"))
    assert dave.post(f"{B}{PREFIX}/suggestions/{status_id}/accept", json={}).status_code == 200
    assert frontmatter(KB(hx.folder("hall")), iid)["status"] == "active"
    assert "proposals/" in git(hx.folder("hall"), "show", "--stat", "HEAD~1") or "ideas/" in git(hx.folder("hall"), "show", "--stat", "HEAD")


def test_on_the_server_a_stale_edit_is_obsolete_and_a_maintainer_edits_directly(hx):
    hx.admin.add_grant("test", "hall", "user", ERIN, "contributor")
    carol, erin, dave = (hx.as_user(u) for u in (CAROL, ERIN, DAVE))
    iid = make_idea(carol, B)
    filed = erin.put(f"{B}{PREFIX}/ideas/{iid}", json={"statement": "Erin's wording."}).json()["proposal"]
    assert carol.put(f"{B}{PREFIX}/ideas/{iid}", json={"statement": "Carol's new wording."}).json()["version_moved"] is True
    page = carol.get(f"{B}{PREFIX}/ideas/{iid}").json()
    assert page["proposed_changes"][0]["stale"] is True
    res = carol.post(f"{B}{PREFIX}/suggestions/{filed}/accept", json={}).json()
    assert res["status"] == "obsolete"
    assert frontmatter(KB(hx.folder("hall")), iid)["statement"] == "Carol's new wording."
    # a maintainer edits an idea they do not author directly, and becomes an author by it
    r = dave.put(f"{B}{PREFIX}/ideas/{iid}", json={"statement": "Dave's wording."})
    assert r.status_code == 200 and r.json()["version_moved"] is True
    assert [(a["id"], a["how"]) for a in frontmatter(KB(hx.folder("hall")), iid)["authors"]][-1] == (DAVE, "edited")


def test_on_the_server_who_decides_a_session_suggestion(hx):
    hx.admin.add_grant("test", "hall", "user", ERIN, "contributor")
    carol, erin, dave = (hx.as_user(u) for u in (CAROL, ERIN, DAVE))
    kb = KB(hx.folder("hall"))
    sid = session_with(kb, [(CAROL, "What if we showed uncertainty?"), ("assistant", "A bar."), (DAVE, "Yes.")], who=CAROL)
    pid = file_suggest(kb, session=sid, turns=[1])
    loose = file_suggest(kb, label="Loose idea")
    sess = erin.get(f"{B}{PREFIX}/sessions/{sid}").json()
    row = next(s for s in sess["suggestions"] if s["proposal"] == pid)
    assert row["can"]["accept"]["allowed"] is False and sid in row["can"]["accept"]["reason"]
    assert carol.get(f"{B}{PREFIX}/sessions/{sid}").json()["suggestions"][0]["can"]["accept"]["allowed"] is True
    assert erin.post(f"{B}{PREFIX}/suggestions/{pid}/accept", json={}).status_code == 400
    assert erin.post(f"{B}{PREFIX}/suggestions/{pid}/drop", json={}).status_code == 400
    listed = {s["id"]: s["can"] for s in erin.get(f"{B}{PREFIX}/suggestions").json()["suggestions"]}
    assert listed[pid]["accept"]["allowed"] is False and listed[loose]["drop"]["allowed"] is False
    # the speaker accepts, and the speakers of the cited turn become authors
    res = carol.post(f"{B}{PREFIX}/suggestions/{pid}/accept", json={})
    assert res.status_code == 200
    fm = frontmatter(kb, res.json()["applied"]["idea"])
    assert [(a["id"], a["how"]) for a in fm["authors"]] == [(CAROL, "spoke")]
    # a suggestion with no session: a contributor who is not a maintainer cannot, a maintainer can
    assert carol.post(f"{B}{PREFIX}/suggestions/{loose}/drop", json={}).status_code == 400
    assert dave.post(f"{B}{PREFIX}/suggestions/{loose}/drop", json={}).status_code == 200


def test_the_core_review_routes_stay_maintainer_only(hx):
    hx.admin.add_grant("test", "hall", "user", ERIN, "contributor")
    kb = KB(hx.folder("hall"))
    iid = make_idea(hx.as_user(CAROL), B)
    pid = sharing.file_edit(kb, ERIN, iid, {"title": "Changed"})["proposal"]
    for who, code in ((BOB, 403), (CAROL, 403), (ERIN, 403)):
        assert hx.as_user(who).post(f"{B}/api/proposals/{pid}/approve", json={}).status_code == code, who
        assert hx.as_user(who).post(f"{B}/api/proposals/{pid}/reject", json={}).status_code == code, who
    assert hx.as_user(DAVE).post(f"{B}/api/proposals/{pid}/approve", json={}).status_code == 200


def test_over_hosted_mcp_a_contributors_edit_is_a_proposal_and_a_reader_has_no_tool(hx):
    hx.admin.add_grant("test", "hall", "user", ERIN, "contributor")
    iid = make_idea(hx.as_user(CAROL), B)
    url = f"{B}/mcp"
    out = mcp_tool(hx, ERIN, url, "idea_edit", {"idea_id": iid, "rationale": "Better.", "label": "Erin's title"})
    assert out["filed"] is True
    p = open_one(KB(hx.folder("hall")), out["proposal"])
    assert p["created_by"] == ERIN and p["kind"] == "ideation-edit"
    assert frontmatter(KB(hx.folder("hall")), iid)["title"] == "Trust calibration probe"
    assert mcp_call(hx, BOB, url, "idea_edit", {"idea_id": iid, "rationale": "r", "label": "x"}).get("isError")
    assert mcp_call(hx, BOB, url, "session_new", {"label": "x"}).get("isError")
    # an agent never applies: even the author's `idea_edit` only files
    mine = mcp_tool(hx, CAROL, url, "idea_edit", {"idea_id": iid, "rationale": "Mine.", "label": "Carol's agent title"})
    assert mine["filed"] is True and frontmatter(KB(hx.folder("hall")), iid)["title"] == "Trust calibration probe"
    assert len(open_proposals(Store(KB(hx.folder("hall"))))) == 2


# Review fixes ----------------------------------------------------------------------------------------------------

def test_a_suggestion_the_session_does_not_list_is_treated_as_having_no_session(skb, run):
    sid = session_with(skb, [(ADA, "What if we showed uncertainty?"), (BEN, "As a bar.")])
    store = Store(skb)
    p = file_proposal(store, "ideation-suggest", "s", "r", [], {"type": "idea", "title": "Unlisted", "statement": "Text.",
                                                                "session": sid, "turns": [1]}, created_by="mcp")
    assert store.commit(Validator(skb))["status"] == "success"
    ok, why = sharing.may(skb, ADA, "contributor", "accept", proposal=p)
    assert not ok and "no session" in why, "a speaker cannot decide a suggestion the session never listed"
    assert sharing.may(skb, ADA, "maintainer", "accept", proposal=p)[0] is True
    res = run("ideation", "accept", p["id"], "--user", DEE)
    fm = frontmatter(skb, res["applied"]["idea"])
    assert [(a["id"], a["how"]) for a in fm["authors"]] == [(DEE, "accepted")], "no speaker becomes an author"


def test_a_tool_may_cite_only_the_acting_persons_own_turns_and_the_suggestion_is_then_listed(skb, run):
    sid = session_with(skb, [(ADA, "What if we showed uncertainty?"), (BEN, "As a bar."), (ADA, "Or a number.")])
    body = {"type": "idea", "label": "Show it", "statement": "Show the uncertainty.", "rationale": "r", "session": sid}
    with pytest.raises(KBError, match="did not speak turn 2"):
        tools.call(skb, Ctx(user=ADA, role="contributor", source=ADA), "idea_suggest", {**body, "turns": [1, 2]})
    with pytest.raises(KBError, match="names the turns"):
        tools.call(skb, Ctx(user=ADA, role="contributor", source=ADA), "idea_suggest", body)
    with pytest.raises(KBError, match="no session"):
        tools.call(skb, Ctx(user=ADA, role="contributor", source=ADA), "idea_suggest", {**body, "session": "session-20200101-aaaaaa", "turns": [1]})
    assert open_proposals(Store(skb)) == []
    pid = tools.call(skb, Ctx(user=ADA, role="contributor", source=ADA), "idea_suggest", {**body, "turns": [1, 3]})["proposal"]
    assert pid in sessions.load(Store(skb), sid)[0]["suggested"]
    # `propose` of the same kind is held to the same rule
    patch = {"type": "idea", "title": "Via propose", "statement": "Text.", "session": sid, "turns": [2]}
    with pytest.raises(KBError, match="did not speak turn 2"):
        tools.call(skb, Ctx(user=ADA, role="contributor", source=ADA), "propose", {"kind": "ideation-suggest", "patch": patch, "rationale": "r"})
    out = tools.call(skb, Ctx(user=BEN, role="contributor", source=BEN), "propose",
                     {"kind": "ideation-suggest", "patch": patch, "rationale": "r"})
    assert out["proposal"] in sessions.load(Store(skb), sid)[0]["suggested"]


def test_a_machine_filer_is_never_an_author_the_acceptor_is(skb, run):
    iid = new_idea(run, ADA)
    out = tools.call(skb, Ctx(user=BEN, role="contributor", source="mcp"), "propose", {
        "kind": "ideation-edit", "rationale": "r",
        "patch": {"idea_id": iid, "base_version": 1, "changes": {"statement": "A machine's wording."}}})
    res = run("ideation", "accept", out["proposal"], "--user", DEE)
    assert res["status"] == "success" and res["applied"]["proposer"] is None and res["applied"]["proposed_by"] == "mcp"
    fm = frontmatter(skb, iid)
    assert fm["version_by"] == DEE and [(a["id"], a["how"]) for a in fm["authors"]] == [(ADA, "created"), (DEE, "edited")]
    assert "mcp" not in json.dumps(fm["authors"])
    # an edit that moves nothing in the version still makes the acceptor the author
    out = tools.call(skb, Ctx(user=BEN, role="contributor", source="mcp"), "propose", {
        "kind": "ideation-edit", "rationale": "r", "patch": {"idea_id": iid, "base_version": 2, "changes": {"title": "Renamed"}}})
    other = new_idea(run, CAT, title="Cat's idea")
    out = tools.call(skb, Ctx(user=BEN, role="contributor", source="mcp"), "propose", {
        "kind": "ideation-edit", "rationale": "r", "patch": {"idea_id": other, "base_version": 1, "changes": {"title": "Renamed"}}})
    run("ideation", "accept", out["proposal"], "--user", DEE)
    assert [(a["id"], a["how"]) for a in frontmatter(skb, other)["authors"]] == [(CAT, "created"), (DEE, "accepted")]


def test_an_edit_is_checked_when_filed_as_the_applier_would_check_it(skb, run):
    iid, other = new_idea(run, ADA), new_idea(run, ADA, title="Other probe")
    for changes, text in (({"add_links": [{"idea": "idea-gone-aaaaaa", "relation": "refines"}]}, "no idea"),
                          ({"add_links": [{"idea": iid, "relation": "refines"}]}, "itself"),
                          ({"remove_links": [{"idea": other}]}, "has no link"),
                          ({"title": "Trust calibration probe"}, "already has"),
                          ({"status": "draft", "type": "hypothesis"}, "already has")):
        with pytest.raises(KBError, match=text):
            sharing.file_edit(skb, BEN, iid, changes)
    assert open_proposals(Store(skb)) == []
    p = open_one(skb, sharing.file_edit(skb, BEN, iid, {"title": "Trust calibration probe", "status": "active"})["proposal"])
    assert p["patch"]["changes"] == {"status": "active"} and p["patch"]["base"] == {"status": "draft"}, "only what differs"


def test_any_moved_base_field_makes_an_edit_obsolete_and_the_page_says_which(skb, run):
    iid = new_idea(run, ADA)
    pid = sharing.file_edit(skb, BEN, iid, {"title": "Ben's title", "status": "active"})["proposal"]
    c = TestClient(web.build_app(skb, "tok", user=lambda request: ADA), base_url="http://127.0.0.1",
                   headers={"x-acadus-token": "tok"})
    row = c.get(f"{PREFIX}/ideas/{iid}").json()["proposed_changes"][0]
    assert row["stale"] is False and row["moved"] == []
    assert run("ideation", "edit", iid, "--title", "Ada's title", "--user", ADA)["status"] == "success"      # no version move
    row = c.get(f"{PREFIX}/ideas/{iid}").json()["proposed_changes"][0]
    assert row["stale"] is True and row["moved"] == ["title"]
    res = c.post(f"{PREFIX}/suggestions/{pid}/accept", json={}).json()
    assert res["status"] == "obsolete" and "title" in res["note"], "the answer carries the reason for the page"
    assert frontmatter(skb, iid)["status"] == "draft"
    # links count too
    other = new_idea(run, ADA, title="Other probe")
    pid = sharing.file_edit(skb, BEN, iid, {"add_links": [{"idea": other, "relation": "refines"}]})["proposal"]
    assert run("ideation", "link", iid, other, "--relation", "depends-on", "--user", ADA)["status"] == "success"
    res = run("ideation", "accept", pid, "--user", ADA)
    assert res["status"] == "obsolete"
    assert resolved_proposals(Store(skb))[0]["decision"]["outcome"] == "obsolete"


def test_result_and_session_notes_actions(skb, run):
    sid = session_with(skb, [(ADA, "Hello"), (BEN, "Hi")])
    iid = new_idea(run, ADA)
    assert sharing.may(skb, CAT, "contributor", "record-result", idea=iid) == (True, "")
    assert sharing.may(skb, CAT, "reader", "record-result")[0] is False
    assert sharing.may(skb, BEN, "contributor", "session-notes", session=sid)[0] is True
    ok, why = sharing.may(skb, CAT, "contributor", "session-notes", session=sid)
    assert not ok and sid in why
    assert sharing.may(skb, CAT, "maintainer", "session-notes", session=sid)[0] is True
    assert sharing.may(skb, CAT, "contributor", "map-authors")[0] is False
    assert sharing.may(skb, CAT, "owner", "map-authors")[0] is True
    ok, why = sharing.may(skb, BEN, "contributor", "ground", idea=iid)
    assert "grounding" in why and "idea_ground" in why
    assert "notes" in sharing.may(skb, BEN, "contributor", "notes", idea=iid)[1]
    assert "idea_ground" not in sharing.may(skb, BEN, "contributor", "unground", idea=iid)[1]
    with pytest.raises(ToolError, match="needs the contributor role"):
        tools.call(skb, Ctx(user=BEN, role="reader"), "result_record", {"tests": "", "outcome": "supports", "statement": "s", "runs": []})


def test_the_filer_withdraws_their_own_suggestion_or_edit_and_the_decision_says_so(skb, run):
    iid = new_idea(run, ADA)
    pid = sharing.file_edit(skb, BEN, iid, {"title": "Ben's title"})["proposal"]
    p = open_one(skb, pid)
    assert sharing.may(skb, BEN, "contributor", "drop", proposal=p)[0] is True
    assert sharing.may(skb, BEN, "contributor", "accept", proposal=p)[0] is False, "withdrawing is not accepting"
    assert sharing.may(skb, CAT, "contributor", "drop", proposal=p)[0] is False
    assert run("ideation", "drop", pid, "--user", BEN)["status"] == "success"
    note = [r for r in resolved_proposals(Store(skb)) if r["id"] == pid][0]["decision"]["note"]
    assert note == f"withdrawn by {BEN}"
    # a grounding proposal is not the filer's to take back
    g = file_proposal(Store(skb), "ideation-ground", "g", "r", [], {"idea_id": iid, "target": CLAIM, "relation": "supports",
                                                                   "evidence": QUOTE}, created_by=BEN)
    assert sharing.may(skb, BEN, "contributor", "drop", proposal=g)[0] is False


def test_authors_map_rewrites_every_place_a_person_is_recorded(skb, run):
    iid = new_idea(run, "ada")
    assert run("ideation", "edit", iid, "--statement", "Uncertainty as a bar helps.", "--user", "ada")["status"] == "success"
    assert run("ideation", "edit", iid, "--statement", "Uncertainty as a bar helps a lot.", "--user", BEN)["status"] == "success"
    sid = session_with(skb, [("ada", "What if?"), ("assistant", "A bar."), (BEN, "Yes.")], who="ada")
    pid = sharing.file_edit(skb, "ada", iid, {"title": "Ada's title"})["proposal"]
    plan = run("ideation", "authors", "map", "ada", ADA, "--plan", "--user", ME)
    assert plan["plan"] is True and plan["counts"]["ideas"] == 1 and plan["counts"]["sessions"] == 1
    assert plan["counts"]["proposals"] == 1
    assert frontmatter(skb, iid)["authors"][0]["id"] == "ada", "a plan writes nothing"
    res = run("ideation", "authors", "map", "ada", ADA, "--user", ME)
    assert res["status"] == "success", res
    fm = frontmatter(skb, iid)
    assert [a["id"] for a in fm["authors"]] == [ADA, BEN] and fm["created_by"] == ADA
    assert [v["by"] for v in fm["versions"]] == [ADA, ADA] and fm["version_by"] == BEN
    assert fm["authors"][0]["how"] == "created", "how and since are kept"
    sfm = sessions.load(Store(skb), sid)[0]
    assert [t["speaker"] for t in sfm["turns"]] == [ADA, "assistant", BEN] and [p["id"] for p in sfm["participants"]] == [ADA, BEN]
    assert open_one(skb, pid)["created_by"] == ADA
    # mapping onto an id that is already there keeps one entry
    assert run("ideation", "authors", "map", BEN, ADA, "--user", ME)["status"] == "success"
    assert [a["id"] for a in frontmatter(skb, iid)["authors"]] == [ADA]
    # a maintainer's job
    assert sharing.may(skb, ADA, "contributor", "map-authors")[0] is False


def test_on_the_server_session_notes_belong_to_the_speakers_and_maintainers(hx):
    hx.admin.add_grant("test", "hall", "user", ERIN, "contributor")
    carol, erin, dave = (hx.as_user(u) for u in (CAROL, ERIN, DAVE))
    sid = session_with(KB(hx.folder("hall")), [(CAROL, "Thinking aloud.")], who=CAROL)
    url = f"{B}{PREFIX}/sessions/{sid}/notes"
    assert carol.put(url, json={"text": "ours"}).status_code == 200
    r = erin.put(url, json={"text": "mine"})
    assert r.status_code == 400 and sid in r.json()["error"]
    assert dave.put(url, json={"text": "maintained"}).status_code == 200


def test_only_authors_map_may_change_who_an_earlier_version_or_turn_names(skb, run):
    iid = new_idea(run, ADA)
    assert run("ideation", "edit", iid, "--statement", "Second wording.", "--user", ADA)["status"] == "success"
    sid = session_with(skb, [(ADA, "Hello"), ("assistant", "Hi")])
    # a normal write that changes an earlier version's `by`, or version_by, fails
    store = Store(skb)
    fm, notes = ops.load(store, iid)
    ops.put(store, {**fm, "versions": [{**fm["versions"][0], "by": BEN}]}, notes)
    res = store.commit(Validator(skb))
    assert res["status"] == "failure" and "versions are only appended to" in " ".join(res["errors"])
    store = Store(skb)
    ops.put(store, {**fm, "version_by": BEN}, notes)
    assert store.commit(Validator(skb))["status"] == "failure"
    # and so does a changed speaker of an earlier turn
    store = Store(skb)
    sfm, snotes = sessions.load(store, sid)
    sessions.put(store, {**sfm, "turns": [{**sfm["turns"][0], "speaker": BEN}, *sfm["turns"][1:]]}, snotes)
    res = store.commit(Validator(skb))
    assert res["status"] == "failure" and "earlier turn" in " ".join(res["errors"])
    # the same rewrite through `authors map` is accepted
    assert run("ideation", "authors", "map", ADA, BEN, "--user", ME)["status"] == "success"
    assert ops.load(Store(skb), iid)[0]["versions"][0]["by"] == BEN
    assert sessions.load(Store(skb), sid)[0]["turns"][0]["speaker"] == BEN
    # the switch does not outlive it: the next ordinary write is strict again
    store = Store(skb)
    fm, notes = ops.load(store, iid)
    ops.put(store, {**fm, "versions": [{**fm["versions"][0], "by": CAT}]}, notes)
    assert store.commit(Validator(skb))["status"] == "failure"
    # and changing what a turn said is refused as before
    store = Store(skb)
    sfm, snotes = sessions.load(store, sid)
    sessions.put(store, {**sfm, "turns": [{**sfm["turns"][0], "text": "Changed"}, *sfm["turns"][1:]]}, snotes)
    assert store.commit(Validator(skb))["status"] == "failure"


def test_a_transcripts_speakers_have_no_say_over_what_came_out_of_it(skb, run):
    """Being named in a published transcript grants nothing: the publisher (`consent.by`) and the maintainers decide its
    suggestions, and `session-notes` is the maintainers'. A mapped speaker still becomes an author on accept."""
    now = "2026-10-19T10:00:00Z"

    def publish_like(store):
        sid_ = sessions.new_id("Meeting", "seed", taken=set())
        fm = sessions.blank(sid_, title="Meeting", who=CAT, now=now, kind="transcript")
        fm.update(participants=[{"id": ADA}, {"id": BEN}],
                  turns=[{"n": 1, "speaker": ADA, "text": "Triage by risk could cut latency.", "at": now},
                         {"n": 2, "speaker": BEN, "text": "Try it on one team.", "at": now}],
                  consent={"by": CAT, "at": now},
                  source={"format": "vtt", "imported_at": now, "imported_by": CAT, "mapped_by": CAT, "redactions": 0, "dropped_turns": 0})
        sessions.put(store, fm)
        return {"id": sid_}
    done = cli._write(skb, "a published transcript", publish_like)
    assert done["status"] == "success", done
    sid = done["id"]
    pid = file_suggest(skb, "From the meeting", session=sid, turns=[1, 2])
    p = open_one(skb, pid)
    assert sharing.spoke_in(Store(skb), sid, ADA) is False
    for who in (ADA, BEN):
        ok, why = sharing.may(skb, who, "contributor", "accept", proposal=p)
        assert not ok and "published transcript" in why, who
        assert sharing.may(skb, who, "contributor", "session-notes", session=sid)[0] is False
    assert sharing.may(skb, CAT, "contributor", "accept", proposal=p) == (True, ""), "the publisher decides"
    assert sharing.may(skb, "maint@example.org", "maintainer", "accept", proposal=p)[0] is True
    assert sharing.speakers_of(Store(skb), sid, [1, 2], pid) == [ADA, BEN], "attribution is the point: mapped speakers become authors"


def test_on_a_shared_kb_only_a_chats_starter_may_say_in_it_and_a_group_is_open(skb, run):
    chat = session_with(skb, [(ADA, "Hello")])                                      # started by ADA
    grp = cli._write(skb, "g", lambda s: {"id": sessions.create(s, title="Team", who=ADA, kind="group")["session_id"]})["id"]
    assert sharing.may(skb, ADA, "contributor", "say", session=chat) == (True, "")
    ok, why = sharing.may(skb, BEN, "contributor", "say", session=chat)
    assert not ok and "chat" in why and chat in why
    assert sharing.may(skb, "maint@example.org", "maintainer", "say", session=chat)[0] is True
    assert sharing.may(skb, BEN, "contributor", "say", session=grp) == (True, "")
    assert sharing.may(skb, BEN, "contributor", "say", session="session-20260101-aaaaaa")[0] is True, "no such session: the turn says so"
    with pytest.raises(KBError, match="chat"):
        tools.call(skb, Ctx(user=BEN, role="contributor"), "session_say", {"session": chat, "text": "hi"})
    assert sharing.may(skb, BEN, "reader", "say", session=grp)[0] is False


def test_authors_map_also_rewrites_consent_importer_contributor_pending_transcripts_and_decisions(skb, run, tmp_path):
    from acadus_kb.ideation import authors, transcripts
    now = "2026-10-19T10:00:00Z"

    def publish_like(store):
        sid_ = sessions.new_id("Meeting", "seed", taken=set())
        fm = sessions.blank(sid_, title="Meeting", who="ada", now=now, kind="transcript")
        fm.update(participants=[{"id": ADA}], turns=[{"n": 1, "speaker": ADA, "text": "A thought.", "at": now}],
                  consent={"by": "ada", "at": now},
                  source={"format": "vtt", "imported_at": now, "imported_by": "ada", "mapped_by": "ada", "redactions": 0, "dropped_turns": 0})
        sessions.put(store, fm)
        return {"id": sid_}
    sid = cli._write(skb, "published", publish_like)["id"]
    iid = new_idea(run, "ada")
    path = skb.root / "ideas" / f"{iid}.md"
    path.write_text(path.read_text().replace("created_by: ada", "created_by: ada\ncontributed_by: ada", 1))
    pid = sharing.file_edit(skb, "ada", iid, {"title": "Ada's title"})["proposal"]
    prop = skb.root / "proposals" / "open" / f"{pid}.json"
    data = json.loads(prop.read_text())
    resolved = skb.root / "proposals" / "resolved"
    resolved.mkdir(parents=True, exist_ok=True)
    (resolved / f"{pid}.json").write_text(json.dumps({**data, "decision": {"outcome": "approved", "by": "ada", "at": now}}))
    prop.unlink()
    # a pending transcript in the private folder
    imp = tmp_path / "m.txt"
    imp.write_text("Ada: hello there\n")
    tid = run("ideation", "transcript", "import", str(imp), "--user", "ada")["transcript"]
    review = transcripts.load(skb, tid)
    review["mapping"] = {"Ada": "ada", "Ben": "external"}
    review["redactions"] = [{"id": "r1", "kind": "drop-turn", "turn": 1, "by": "ada", "at": now, "source": None}]
    transcripts.save(skb, review)
    plan = run("ideation", "authors", "map", "ada", ADA, "--plan", "--user", ME)
    assert plan["counts"]["transcripts"] == 1 and transcripts.load(skb, tid)["imported_by"] == "ada", "a plan writes nothing"
    res = run("ideation", "authors", "map", "ada", ADA, "--user", ME)
    assert res["status"] == "success" and res["counts"]["transcripts"] == 1, res
    sfm = sessions.load(Store(skb), sid)[0]
    assert sfm["consent"]["by"] == ADA and sfm["source"]["imported_by"] == ADA and sfm["source"]["mapped_by"] == ADA
    assert frontmatter(skb, iid)["contributed_by"] == ADA
    decision = json.loads((resolved / f"{pid}.json").read_text())
    assert decision["decision"]["by"] == ADA and decision["created_by"] == ADA
    after = transcripts.load(skb, tid)
    assert after["imported_by"] == ADA and after["redactions"][0]["by"] == ADA
    assert after["mapping"] == {"Ada": ADA, "Ben": "external"}
    listed = " ".join(f for fields in authors.FIELDS.values() for f in fields)
    for field in ("consent.by", "source.imported_by", "contributed_by", "imported_by", "decision.by"):
        assert field in listed


def test_an_ideation_edit_filed_through_propose_gets_its_base_completed_at_filing(skb, run):
    from acadus_kb.proposals import find
    iid = new_idea(run, ADA)
    fm = ops.load(Store(skb), iid)[0]
    out = tools.call(skb, Ctx(user=BEN, role="contributor", source=BEN), "propose",
                     {"kind": "ideation-edit", "rationale": "clearer",
                      "patch": {"idea_id": iid, "base_version": 99, "base": {"title": "a lie about what it was written against"},
                                "changes": {"title": "A clearer title", "statement": "Uncertainty displayed as a bar helps."}}})
    assert out["status"] == "success", out
    patch = find(Store(skb), out["proposal"])[1]["patch"]
    assert patch["base_version"] == fm["version"], "the version is the idea's, not the caller's claim"
    assert patch["base"] == {"title": fm["title"], "statement": fm["statement"]}, "base values come from the idea now"
    # stale-field detection works on it: the title moves, so the proposal is out of date
    ok = run("ideation", "edit", iid, "--title", "Someone else's title", "--user", ADA)
    assert ok["status"] == "success"
    assert sharing.moved_fields(ops.load(Store(skb), iid)[0], patch) == ["title"]
    # a patch with no base at all is completed too
    out2 = tools.call(skb, Ctx(user=BEN, role="contributor", source=BEN), "propose",
                      {"kind": "ideation-edit", "rationale": "r",
                       "patch": {"idea_id": iid, "base_version": 1, "changes": {"status": "active"}}})
    assert find(Store(skb), out2["proposal"])[1]["patch"]["base"] == {"status": ops.load(Store(skb), iid)[0]["status"]}
