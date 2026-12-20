"""Contributing an idea to a group knowledge base and reading a group's ideas (ideation unit 5b): the core's seam for an
extension's contribution kinds, the plan, a folder upstream round trip (approve, the sender's status, the follow-up
link), the org server (roles, the refusals, hosted personal KBs, the full leak audit), and what a mirror keeps and how
the layers read. No test reaches a model."""
import json
import shutil
import sqlite3
import sys
import textwrap

import pytest
from contribscenario import ALICE, MAINT, everything_under, pid_by_title, proposals_of, scenario
from fedhelpers import commit_all, git, subscribe, tar_of
from helpers import assert_unchanged, tree_state
from server_support import build_org, make_cfg
from test_server_contributions import everything_in, everything_in_db, git_everything, run_cli, serve

from acadus_kb import apply, extensions, layered, tools, upstreams, web
from acadus_kb.cli import main
from acadus_kb.contribute import after_pull, contribute_extension, contributions, read_log
from acadus_kb.contributions import ContributionError, receive, sanitize
from acadus_kb.extensions import ContributionKind, Extension, ProposalKind
from acadus_kb.init import init
from acadus_kb.ideation import cli as icli, model, ops, sessions, view
from acadus_kb.ideation.grounding import Grounder, entry_of
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.tools import Ctx
from acadus_kb.validate import Validator

TURN = "TURN-SECRET-77120: I suspect the reviewers simply do not trust the bots."
NOTE = "IDEA-NOTE-SECRET-44019: do not tell the group about the failed pilot."
SUGGESTED = "SUGGESTED-QUOTE-SECRET-5531 appears nowhere in any record of the group"
SESSION_TITLE = "SESSION-TITLE-SECRET-9021"
MARKS = {"turn": "TURN-SECRET-77120", "note": "IDEA-NOTE-SECRET-44019", "suggested": "SUGGESTED-QUOTE-SECRET-5531",
         "session title": "SESSION-TITLE-SECRET-9021"}
CONCEPT = "developer-productivity"
BASE = "https://kb.example.org"
S1 = "Visible uncertainty improves trust calibration."
S2 = "Visible uncertainty improves trust calibration when reviewers see it next to every suggestion."


def leaked(text: str) -> list[str]:
    return [k for k, v in MARKS.items() if v in text]


def enable(kb: KB) -> KB:
    assert main(["-q", "--kb", str(kb.root), "extensions", "enable", "ideation"]) == 0
    return KB(kb.root)


def write(kb, label, fn):
    res = icli._write(kb, label, fn)
    assert res["status"] == "success", res
    return res


def evidence_of(kb: KB, field: str, key: str, value: str) -> str:
    for _, fm, _ in Store(kb).papers():
        for item in fm.get(field) or []:
            if item.get(key) == value:
                return item["evidence"]
    raise AssertionError(f"no {field} item with {key}={value}")


def build_idea(mine: KB, hall: KB) -> str:
    """The idea the tests send: three versions, accepted grounding on a record of mine (local), of hall, and of a lab
    upstream that was never pulled, a suggested entry, a session it came from, and notes."""
    store = Store(mine)
    pid = pid_by_title(mine, "Trust Calibration")
    claim = f"{pid}#c1"
    claim_quote = evidence_of(mine, "claims", "id", claim)
    concept_quote = evidence_of(hall, "concepts", "slug", CONCEPT)
    grounder = Grounder(mine, store)
    now = model.stamp()

    def create(s):
        return {"idea": ops.create(s, type="hypothesis", title="Visible uncertainty and trust", statement=S1, who=ALICE,
                                   now="2026-10-01T09:00:00Z")}
    iid = write(mine, "t", create)["idea"]["idea_id"]
    write(mine, "t", lambda s: ops.edit(s, iid, who=ALICE, statement=S2))
    write(mine, "t", lambda s: ops.edit(s, iid, who="bob@example.org", type="idea"))
    for entry in (entry_of(claim, "supports", claim_quote, "local", by=ALICE, at=now),
                  entry_of(CONCEPT, "supports", concept_quote, "hall", by=ALICE, at=now),
                  entry_of("lab-record", "about", "A quote about the lab record that is long enough", "lab", by=ALICE, at=now),
                  entry_of(CONCEPT, "contests", SUGGESTED, "hall", state="suggested")):
        write(mine, "t", lambda s, e=entry: ops.ground(s, Grounder(mine, s), iid, e, allow_unverified=True) and {})
    sid = write(mine, "t", lambda s: {"session": sessions.create(s, title=SESSION_TITLE, who=ALICE)})["session"]["session_id"]
    write(mine, "t", lambda s: sessions.append_turn(s, sid, ALICE, TURN) and {})

    def source(s):
        fm, notes = ops.load(s, iid)
        ops.put(s, {**fm, "sources": [{"session": sid, "turns": [1]}]}, notes)
        ops.set_notes(s, iid, NOTE)
        return {}
    write(mine, "t", source)
    assert grounder and ops.load(Store(mine), iid)[0]["version"] == 3
    return iid


@pytest.fixture(scope="session")
def template(tmp_path_factory):
    """Built once per worker: `hall` (shared, ideation on, an idea of its own), `plain` (hall without ideation), and `mine`
    (personal, ideation on, subscribed to hall and to an unpulled `lab`, with the idea above). Tests copy it."""
    mp = pytest.MonkeyPatch()
    mp.delenv("ACADUS_USER", raising=False)
    base = tmp_path_factory.mktemp("ideacontrib")
    try:
        hall, mine = scenario(base)
        shutil.copytree(hall.root, base / "hall-plain", symlinks=True)
        hall = enable(hall)
        write(hall, "t", lambda s: {"idea": ops.create(s, type="question", title="What slows reviews down",
                                                      statement="Which part of a review costs the most time?", who=MAINT)})
        commit_all(hall, "ideation")
        mine = enable(subscribe(mine, {"name": "lab", "path": str(base / "lab")}))
        commit_all(mine, "lab")
        assert upstreams.pull(mine, "hall")["status"] == "success"
        iid = build_idea(mine, hall)
        commit_all(mine, "an idea")
        mp.undo()
        before = tree_state(base)
        yield hall, mine, iid, KB(base / "hall-plain")
    finally:
        mp.undo()
    assert_unchanged(base, before)


@pytest.fixture
def world(template, tmp_path, monkeypatch):
    monkeypatch.delenv("ACADUS_USER", raising=False)
    hall, mine, iid, plain = template
    for name, kb in (("hall", hall), ("mine", mine), ("plain", plain)):
        shutil.copytree(kb.root, tmp_path / name, symlinks=True)
    cfg = tmp_path / "mine" / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace(str(hall.root), str(tmp_path / "hall")).replace(str(hall.root.parent / "lab"), str(tmp_path / "lab")))
    return {"hall": KB(tmp_path / "hall"), "mine": KB(tmp_path / "mine"), "plain": KB(tmp_path / "plain"), "iid": iid,
            "tmp": tmp_path}


def sent(w, **kw):
    return contribute_extension(w["mine"], "ideation", "idea", w["iid"], "hall", **kw)


def only_contribution(hall):
    got = [p for p in proposals_of(hall) if p["kind"] == "ideation-contribute"]
    assert len(got) == 1, [p["kind"] for p in proposals_of(hall)]
    return got[0]


def approve(kb, pid, **kw):
    res = apply.approve(kb, pid, user=MAINT, **kw)
    assert res["status"] == "success", res
    return res


# The plan --------------------------------------------------------------------------------------------------

def test_the_plan_shows_what_is_sent_and_what_is_left_out_and_sends_nothing(world):
    mine, hall = world["mine"], world["hall"]
    res = sent(world, plan=True)
    plan = res["plan"]
    assert res["status"] == "success" and res["transport"] == "path" and plan["contributor"] == ALICE
    body = plan["payload"]["body"]
    assert plan["payload"]["extension"] == "ideation" and plan["payload"]["kind"] == "idea"
    assert (body["type"], body["title"], body["statement"], body["version"]) == ("idea", "Visible uncertainty and trust", S2, 3)
    assert [(v["version"], v["type"], v["statement"], v["by"]) for v in body["versions"]] == [
        (1, "hypothesis", S1, ALICE), (2, "hypothesis", S2, ALICE)]
    assert (body["at"], body["by"]) == (ops.load(Store(mine), world["iid"])[0]["version_at"], "bob@example.org")
    assert body["authors"] == [ALICE, "bob@example.org"]
    assert [(g["target"], g["relation"]) for g in body["grounding"]] == [(CONCEPT, "supports")], \
        "only accepted grounding on the upstream's own records is sent, and without a layer"
    assert "layer" not in body["grounding"][0]
    assert body["origin"] == {"kb": index_id(mine), "idea": world["iid"], "version": 3} and body["conversation"] is True
    reasons = {(e["target"], e["layer"]): e["reason"] for e in plan["left_out"]}
    assert set(reasons) == {(f"{pid_by_title(mine, 'Trust Calibration')}#c1", "local"), ("lab-record", "lab"), (CONCEPT, "hall")}
    assert "does not have" in reasons[(f"{pid_by_title(mine, 'Trust Calibration')}#c1", "local")]
    assert "not of hall" in reasons[("lab-record", "lab")] and "no one accepted" in reasons[(CONCEPT, "hall")]
    assert plan["conversation_note"] == "drawn from a conversation in the contributor's knowledge base"
    assert leaked(json.dumps(res, ensure_ascii=False)) == [], "no session, turn text, note, or suggested quote is in the plan"
    assert "sources" not in json.dumps(body) and proposals_of(hall) == [] and read_log(mine) == [], "a plan sends nothing"
    sent(world)
    assert only_contribution(hall)["patch"]["body"] == body, "what is filed is what the plan showed"


def index_id(kb):
    from acadus_kb import kbid
    return kbid.get(kb)


def test_the_tool_and_the_cli_plan_the_same_payload(world, run):
    mine = world["mine"]
    ctx = Ctx(role="contributor", user=ALICE)
    out = tools.call(mine, ctx, "idea_contribute", {"idea_id": world["iid"], "to": "hall", "plan": True})
    assert out["plan"]["payload"] == sent(world, plan=True)["plan"]["payload"]
    cli = run("--kb", str(mine.root), "ideation", "contribute", world["iid"], "--to", "hall", "--plan")
    assert cli["status"] == "success" and cli["plan"]["payload"] == out["plan"]["payload"]
    assert proposals_of(world["hall"]) == []
    with pytest.raises(tools.ToolError, match="role"):
        tools.call(mine, Ctx(role="reader", user=ALICE), "idea_contribute", {"idea_id": world["iid"], "to": "hall", "plan": True})


# A folder upstream, end to end ---------------------------------------------------------------------------

def test_a_contributed_idea_is_approved_into_a_new_idea_and_the_sender_is_linked_after_the_next_pull(world):
    mine, hall, iid = world["mine"], world["hall"], world["iid"]
    res = sent(world)
    assert res["status"] == "success" and res["state"] == "open" and res["proposal"]
    p = only_contribution(hall)
    assert p["kind"] == "ideation-contribute" and p["created_by"] == ALICE and p["patch"]["contributor"] == ALICE
    assert p["id"] == res["proposal"] and "Approving creates a new idea" in p["rationale"]
    [row] = contributions(mine)["contributions"]
    assert (row["kind"], row["item"], row["status"], row["title"]) == ("idea", iid, "open", "Visible uncertainty and trust")
    again = sent(world)
    assert again["status"] == "no-op" and again["state"] == "open", "an open contribution of the same idea is not filed twice"
    # The maintainer adds an entry that cannot hold here (a hand edit of the proposal file).
    rel = f"proposals/open/{p['id']}.json"
    data = json.loads((hall.root / rel).read_text())
    data["patch"]["body"]["grounding"].append({"target": CONCEPT, "relation": "contests",
                                               "evidence": "this sentence is certainly not in the concept's record"})
    (hall.root / rel).write_text(json.dumps(data, indent=2))
    done = approve(hall, p["id"])
    applied = done["applied"]
    new = applied["idea"]
    assert new != iid and applied["version"] == 3 and applied["grounding_accepted"] == 1
    assert [d["target"] for d in applied["grounding_dropped"]] == [CONCEPT] and "not text" in applied["grounding_dropped"][0]["reason"]
    fm, notes = ops.load(Store(hall), new)
    mine_fm, _ = ops.load(Store(mine), iid)
    assert (fm["version"], fm["versions"], fm["statement"], fm["type"]) == (3, mine_fm["versions"], S2, "idea")
    assert (fm["version_at"], fm["version_by"]) == (mine_fm["version_at"], mine_fm["version_by"])
    assert fm["contributed_by"] == ALICE and fm["contributed_at"] and fm["status"] == "draft"
    assert fm["contributed_from"] == f"acadus-kb:{index_id(mine)}/{iid}@3"
    assert [a["id"] for a in fm["authors"]] == [ALICE, "bob@example.org"] and fm["sources"] == []
    assert [(g["target"], g["layer"], g["relation"], g["accepted_by"]) for g in fm["grounding"]] == [(CONCEPT, "local", "supports", MAINT)]
    assert "drawn from a conversation in the contributor's knowledge base" in notes and MARKS["note"] not in notes
    assert Validator(hall).run(Store(hall)) == [] and view.idea_view(hall, new)["grounded"] is True
    # The sender sees the decision, and the follow-up waits for a pull.
    [row] = contributions(mine)["contributions"]
    assert row["status"] == "approved" and row["result"]["idea"] == new
    assert ops.load(Store(mine), iid)[0]["links"] == []
    waiting = after_pull(mine, upstreams.pull(mine))
    assert waiting["link_waiting"][0]["object_id"] == new and "pull again later" in waiting["link_waiting"][0]["reason"], \
        "the maintainer has not committed the approval, so the snapshot does not hold the idea yet"
    commit_all(hall, "approved")
    got = after_pull(mine, upstreams.pull(mine))
    assert got["linked"][0]["object_id"] == new and got["linked"][0]["layer"] == "hall", got
    link = {"idea": new, "relation": "contributed-as", "layer": "hall", "version": 3}
    after, _ = ops.load(Store(mine), iid)
    assert after["links"] == [link] and Validator(mine).run(Store(mine)) == []
    assert f"`hall:{new}`" in (mine.root / "ideas" / f"{iid}.md").read_text(), "a link to an upstream's idea is not a wikilink"
    assert after_pull(mine, upstreams.pull(mine)) == {}, "once linked, nothing more happens on the next pull"
    shown = view.idea_view(mine, iid)
    assert shown["links"][0]["layer"] == "hall" and shown["links"][0]["exists"] is True and shown["links"][0]["title"] == fm["title"]
    # The same version again is a no-op; a newer version is a new contribution.
    assert sent(world)["status"] == "no-op"
    write(mine, "t", lambda s: ops.edit(s, iid, who=ALICE, statement=S2 + " Even when the model is wrong.") and {})
    assert sent(world)["status"] == "success"


def test_a_rejected_contribution_is_not_filed_again_unchanged(world):
    hall = world["hall"]
    sent(world)
    p = only_contribution(hall)
    assert apply.reject(hall, p["id"], note="not now")["outcome"] == "rejected"
    [row] = contributions(world["mine"])["contributions"]
    assert row["status"] == "rejected" and row["note"] == "not now"
    again = sent(world)
    assert again["status"] == "no-op" and again["state"] == "rejected"


def test_the_cli_pull_says_what_it_linked(world, run, capsys):
    mine, hall = world["mine"], world["hall"]
    run("--kb", str(mine.root), "ideation", "contribute", world["iid"], "--to", "hall")
    approve(hall, only_contribution(hall)["id"])
    commit_all(hall, "approved")
    out = run("--kb", str(mine.root), "pull")
    assert out["contributions"]["linked"][0]["subject_type"] == "idea"
    listed = run("--kb", str(mine.root), "contributions")
    assert listed["contributions"][0]["status"] == "approved"


# What a receiver refuses -----------------------------------------------------------------------------------

def body_of(world) -> dict:
    return sent(world, plan=True)["plan"]["payload"]


def test_the_cores_privacy_refusal_applies_before_the_extensions_own_check(world):
    hall = world["hall"]
    payload = body_of(world)
    heading = json.loads(json.dumps(payload))
    heading["body"]["statement"] = "A statement that goes on.\n\n## Notes\n\nthe contributor's private thoughts"
    with pytest.raises(ContributionError, match="personal state"):
        receive(hall, heading, ALICE)
    keyed = json.loads(json.dumps(payload))
    keyed["body"]["notes"] = "my notes"
    with pytest.raises(ContributionError, match="personal state"):
        receive(hall, keyed, ALICE)
    big = json.loads(json.dumps(payload))
    big["body"]["statement"] = "x " * 15_000
    with pytest.raises(ContributionError, match="longer than"):
        receive(hall, big, ALICE)
    other = json.loads(json.dumps(payload))
    other["body"]["statement"] = "A statement.\n## Not a notes heading but a heading all the same"
    with pytest.raises(ContributionError, match="'## '"):
        receive(hall, other, ALICE)
    assert proposals_of(hall) == []


def test_the_extensions_own_check_refuses_a_body_that_is_not_an_idea(world):
    hall = world["hall"]
    payload = body_of(world)
    for mutate, message in ((lambda b: b.update(version=7), "earlier versions"),
                            (lambda b: b.update(type="rumour"), "not an idea"),
                            (lambda b: b.update(extra=1), "not an idea"),
                            (lambda b: b["grounding"][0].update(evidence="too short"), "not an idea"),
                            (lambda b: b["origin"].update(version=2), "origin.version")):
        bad = json.loads(json.dumps(payload))
        mutate(bad["body"])
        with pytest.raises(ContributionError, match=message):
            receive(hall, bad, ALICE)
    unknown = json.loads(json.dumps(payload))
    unknown["kind"] = "paper"
    with pytest.raises(ContributionError, match="core kind"):
        receive(hall, unknown, ALICE)
    assert proposals_of(hall) == []


def test_a_kb_without_the_extension_refuses_the_kind(world):
    plain = world["plain"]
    with pytest.raises(ContributionError, match="does not take idea contributions"):
        receive(plain, body_of(world), ALICE)
    assert proposals_of(plain) == []
    with pytest.raises(ContributionError, match="not enabled"):
        sanitize(body_of(world))
    with pytest.raises(ContributionError, match="not enabled"):
        sanitize(body_of(world), plain)


def test_contribution_kinds_are_checked_when_an_extension_is_declared():
    def kind(proposal="demo-take", **kw):
        fn = lambda *a, **k: None  # noqa: E731
        return ContributionKind(build=fn, sanitize=fn, file=fn, kind=proposal, item=fn, title=fn, **kw)

    def ext(contribution_kinds, agent=False):
        return Extension(name="demo", version="1.0", requires=">=2.0,<3", record_dirs=("demos",),
                         proposal_kinds={"demo-take": ProposalKind(("x",), lambda *a: {}, agent_may_file=agent)},
                         contribution_kinds=contribution_kinds)
    assert extensions.invalid(ext({"thing": kind()})) is None
    assert "core kind" in extensions.invalid(ext({"paper": kind()}))
    assert "proposal_kinds" in extensions.invalid(ext({"thing": kind("demo-other")}))
    assert "propose" in extensions.invalid(ext({"thing": kind()}, agent=True))
    assert "ContributionKind" in extensions.invalid(ext({"thing": "nope"}))
    assert "at most 16" in extensions.invalid(ext({"x" * 17: kind()}))


def test_nothing_of_a_conversation_reaches_the_receiving_kb_or_its_history(world):
    hall = world["hall"]
    sent(world)
    approve(hall, only_contribution(hall)["id"])
    assert leaked(everything_under(hall.root)) == [] and leaked(git_everything(hall.root)) == []
    assert not (hall.root / "sessions").exists() or leaked(everything_under(hall.root / "sessions")) == []


# The web route --------------------------------------------------------------------------------------------

def test_the_web_route_plans_and_sends_through_the_same_path(world):
    from starlette.testclient import TestClient
    mine, hall = world["mine"], world["hall"]
    c = TestClient(web.build_app(mine, "tok"), base_url="http://127.0.0.1", headers={"x-acadus-token": "tok"})
    url = f"/api/x/ideation/ideas/{world['iid']}/contribute"
    r = c.post(url, json={"to": "hall", "plan": True})
    assert r.status_code == 200, r.text
    assert r.json()["plan"]["payload"] == sent(world, plan=True)["plan"]["payload"] and leaked(r.text) == []
    assert c.post(url, json={"plan": True}).status_code == 400, "an upstream is required"
    assert c.post(url, json={"to": "nowhere"}).status_code == 400
    r = c.post(url, json={"to": "hall"})
    assert r.status_code == 200 and r.json()["state"] == "open", r.text
    assert only_contribution(hall)["id"] == r.json()["proposal"]


# What a mirror keeps and how the layers read --------------------------------------------------------------

def test_a_mirror_keeps_the_ideas_of_an_installed_extension_and_indexes_them(world):
    mine, hall = world["mine"], world["hall"]
    hall_ideas = ops.ids(Store(hall))
    assert len(hall_ideas) == 1
    mirror = upstreams.mirror_kb(mine, "hall")
    assert ops.ids(Store(mirror)) == hall_ideas, "the snapshot's ideas/ are in the mirror"
    con = sqlite3.connect(mirror.index_path)
    try:
        assert [r[0] for r in con.execute("SELECT id FROM ideation_ideas")] == hall_ideas
        assert con.execute("SELECT kind FROM nodes WHERE id = ?", (hall_ideas[0],)).fetchone()[0] == "idea"
    finally:
        con.close()


def test_a_kb_that_does_not_enable_ideation_keeps_none_of_the_mirrors_ideas_and_never_refetches(world, tmp_path):
    hall = world["hall"]
    reader = init(tmp_path / "reader", name="Reader")
    kb = subscribe(KB(reader["root"]), {"name": "hall", "path": str(hall.root)})
    assert upstreams.pull(kb)["status"] == "success"
    mirror_root = upstreams.mirror_root(kb, "hall")
    assert not (mirror_root / "ideas").exists() and not (mirror_root / "sessions").exists()
    assert "keep" not in upstreams.read_meta(kb, "hall") and upstreams.keep_signature(kb) == ""
    assert upstreams.pull(kb)["upstreams"][0]["status"] == "unchanged", "an upgrade alone never refetches"
    assert not (kb.root / "ideas").exists()
    # enabling the extension later changes the signature, so the next pull fetches again and keeps the ideas
    enable(kb)
    kb = KB(kb.root)
    assert upstreams.pull(kb)["upstreams"][0]["status"] == "pulled"
    assert (upstreams.mirror_root(kb, "hall") / "ideas").is_dir() and upstreams.read_meta(kb, "hall")["keep"]


def test_a_plain_kbs_mirror_index_has_no_extension_tables_or_meta_rows(world, tmp_path):
    hall = world["hall"]
    reader = init(tmp_path / "reader", name="Reader")
    kb = subscribe(KB(reader["root"]), {"name": "hall", "path": str(hall.root)})
    assert upstreams.pull(kb)["status"] == "success"
    mirror = upstreams.mirror_kb(kb, "hall")
    assert "ideation" in (mirror.root / "acadus-kb.toml").read_text(), "the mirror's own toml is kept as written"
    assert not extensions.enabled(mirror)
    con = sqlite3.connect(mirror.index_path)
    try:
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        keys = {r[0] for r in con.execute("SELECT key FROM meta")}
    finally:
        con.close()
    assert not [t for t in tables if t.startswith("ideation")] and "extensions" not in keys
    assert not [k for k in keys if k.startswith("ext:")]
    # a KB that enables ideation gets them
    on = enable(subscribe(KB(init(tmp_path / "reader2", name="Reader2")["root"]), {"name": "hall", "path": str(hall.root)}))
    assert upstreams.pull(on)["status"] == "success"
    con = sqlite3.connect(upstreams.mirror_kb(on, "hall").index_path)
    try:
        assert "ideation_ideas" in {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    finally:
        con.close()


def test_layered_reads_of_a_kb_that_does_not_enable_ideation_never_return_its_node_kinds(world, tmp_path):
    """A mirror pulled earlier (or a hosted upstream) may hold ideas; the reading KB, which does not enable ideation,
    does not see them in search, get, neighbors, path, or the node list."""
    hall = world["hall"]
    [hid] = ops.ids(Store(hall))
    reader = init(tmp_path / "reader", name="Reader")
    enabling = enable(subscribe(KB(reader["root"]), {"name": "hall", "path": str(hall.root)}))
    assert upstreams.pull(enabling)["status"] == "success"
    # the same mirror, read by a KB that enables nothing
    plain = init(tmp_path / "plain", name="Plain")
    kb = subscribe(KB(plain["root"]), {"name": "hall", "path": str(hall.root)})
    shutil.copytree(upstreams.upstreams_dir(enabling), upstreams.upstreams_dir(kb), dirs_exist_ok=True)
    assert (upstreams.mirror_root(kb, "hall") / "ideas").is_dir()
    found = layered.search(kb, "slows reviews", kind="idea", layer="hall")
    assert found["results"] == []
    assert hid not in {r["id"] for r in layered.search(kb, "slows reviews", layer="hall")["results"]}
    with pytest.raises(KBError):
        layered.get(kb, hid, layer="hall")
    with pytest.raises(KBError):
        layered.neighbors(kb, hid, layer="hall")
    near = layered.neighbors(kb, CONCEPT, layer="hall")
    assert hid not in {n["id"] for n in near["nodes"]} and all(hid not in (e["src"], e["dst"]) for e in near["edges"])
    try:
        assert not layered.path(kb, hid, CONCEPT, layer="hall")["found"]
    except KBError:
        pass                                    # the node is not there for this KB at all
    from acadus_kb import web
    from starlette.testclient import TestClient
    c = TestClient(web.build_app(kb, "tok"), base_url="http://127.0.0.1", headers={"x-acadus-token": "tok"})
    assert hid not in {n["id"] for n in c.get("/api/nodes?layer=hall").json()}
    assert hid in {r["id"] for r in layered.search(enabling, "slows reviews", layer="hall")["results"]}, "an enabling KB still sees it"


def test_a_kb_without_a_git_folder_snapshot_keeps_them_too_when_it_enables_ideation(world, tmp_path):
    shutil.rmtree(world["hall"].root / ".git")
    reader = init(tmp_path / "reader", name="Reader")
    kb = enable(subscribe(KB(reader["root"]), {"name": "hall", "path": str(world["hall"].root)}))
    assert upstreams.pull(kb)["status"] == "success"
    assert len(ops.ids(Store(upstreams.mirror_kb(kb, "hall")))) == 1


def test_a_paperless_ideation_kb_lists_the_groups_ideas_and_reads_one_by_id(world, tmp_path, run):
    hall = world["hall"]
    reader = init(tmp_path / "reader", name="Reader")
    kb = enable(subscribe(KB(reader["root"]), {"name": "hall", "path": str(hall.root)}))
    assert upstreams.pull(kb)["status"] == "success"
    [hid] = ops.ids(Store(hall))
    write(kb, "t", lambda s: {"idea": ops.create(s, type="idea", title="A thought of my own", statement="Reviews need slack.", who=ALICE)})
    listing = view.list_ideas(kb)
    assert {(r["id"], r["layer"]) for r in listing["ideas"]} == {(hid, "hall"), (ops.ids(Store(kb))[0], "local")}
    assert listing["layers"] == [{"layer": "local"}, {"layer": "hall", "pulled_at": listing["layers"][1]["pulled_at"], "stale": False}]
    assert [r["id"] for r in view.list_ideas(kb, layer="hall")["ideas"]] == [hid]
    assert [r["layer"] for r in view.list_ideas(kb, layer="local")["ideas"]] == ["local"]
    assert [r["id"] for r in tools.call(kb, Ctx(), "ideas", {"layer": "hall"})["ideas"]] == [hid]
    got = layered.get(kb, hid)
    assert got["kind"] == "idea" and got["layer"] == "hall" and got["current"]["version"] == 1
    assert tools.call(kb, Ctx(), "get", {"id": hid, "layer": "hall"})["layer"] == "hall"
    cli = run("--kb", str(kb.root), "ideation", "list")
    assert {i["layer"] for i in cli["ideas"]} == {"local", "hall"}
    assert run("--kb", str(kb.root), "ideation", "show", hid, "--layer", "hall")["layer"] == "hall"
    found = tools.call(kb, Ctx(), "search", {"query": "slows reviews", "layer": "hall"})
    assert hid in {r["id"] for r in found["results"]}, "search reaches an upstream's idea through the mirror's index"


def test_an_upstream_ideas_grounding_on_its_own_records_shows_that_upstream_as_the_layer(world):
    mine, hall = world["mine"], world["hall"]
    sent(world)
    approve(hall, only_contribution(hall)["id"])
    commit_all(hall, "approved")
    upstreams.pull(mine)
    new = [i for i in ops.ids(Store(hall)) if ops.load(Store(hall), i)[0].get("contributed_by")][0]
    got = layered.get(mine, new, layer="hall")
    assert got["layer"] == "hall" and [(g["target"], g["layer"], g["stale"]) for g in got["grounding"]] == [(CONCEPT, "hall", False)]
    inside = view.idea_view(hall, new)
    assert inside["grounding"][0]["layer"] == "local", "read in its own KB the entry is local"
    via = view.idea_view(mine, new, layer="hall")
    assert via["layer"] == "hall" and via["grounding"][0]["layer"] == "hall" and via["frontmatter"]["contributed_by"] == ALICE
    rows = {r["id"]: r for r in view.list_ideas(mine)["ideas"]}
    assert rows[new]["layer"] == "hall" and rows[world["iid"]]["layer"] == "local"


def test_the_web_list_and_page_take_a_layer(world):
    from starlette.testclient import TestClient
    mine, hall = world["mine"], world["hall"]
    sent(world)
    approve(hall, only_contribution(hall)["id"])
    commit_all(hall, "approved")
    upstreams.pull(mine)
    c = TestClient(web.build_app(mine, "tok"), base_url="http://127.0.0.1", headers={"x-acadus-token": "tok"})
    everything = c.get("/api/x/ideation/ideas").json()["ideas"]
    assert {r["layer"] for r in everything} == {"local", "hall"}
    assert {r["layer"] for r in c.get("/api/x/ideation/ideas?layer=hall").json()["ideas"]} == {"hall"}
    hid = next(r["id"] for r in everything if r["layer"] == "hall")
    page = c.get(f"/api/x/ideation/ideas/{hid}?layer=hall").json()
    assert page["layer"] == "hall" and page["source_sessions"] == {}
    assert c.get(f"/api/x/ideation/ideas/{hid}").status_code == 400, "an upstream's idea is not a local one"


def test_private_folders_are_never_kept_and_a_new_extension_makes_the_next_pull_fetch_again(tmp_path):
    scribe = Extension(name="scribe", version="1.0", requires=">=2.0,<3", record_dirs=("pubrecs", "privrecs"),
                       private_dirs=("privrecs",))
    up = init(tmp_path / "up", name="Up")
    root = tmp_path / "up"
    for rel in ("pubrecs/a.md", "privrecs/b.md"):
        (root / rel).parent.mkdir(exist_ok=True)
        (root / rel).write_text(f"# {rel}\n")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "records, one of them committed by mistake into a private folder")
    reader = subscribe(KB(init(tmp_path / "reader", name="Reader")["root"]), {"name": "up", "path": str(root)})
    first = upstreams.pull(reader)["upstreams"][0]
    assert first["status"] == "pulled"
    mirror = upstreams.mirror_root(reader, "up")
    assert not (mirror / "pubrecs").exists(), "no enabled extension names the folder yet"
    assert upstreams.pull(reader)["upstreams"][0]["status"] == "unchanged"
    with extensions.registered(scribe):
        assert upstreams.pull(reader)["upstreams"][0]["status"] == "unchanged", "installed is not enough"
        assert not (mirror / "pubrecs").exists()
        cfg = reader.root / "acadus-kb.toml"
        cfg.write_text(cfg.read_text() + '\n[extensions]\nenabled = ["scribe"]\n')
        reader = KB(reader.root)
        assert upstreams.pull(reader)["upstreams"][0]["status"] == "pulled", "enabling an extension changes what is kept"
        assert (mirror / "pubrecs" / "a.md").is_file() and not (mirror / "privrecs").exists()
        assert upstreams.pull(reader)["upstreams"][0]["status"] == "unchanged"
        tar = tmp_path / "s.tar"
        tar.write_bytes(tar_of([("pubrecs/c.md", b"x"), ("privrecs/d.md", b"y"), ("acadus-kb.toml", b"")]))
        stats = upstreams.extract_snapshot(tar, tmp_path / "out", 1 << 20, reader)
        assert stats["files"] == 2 and not (tmp_path / "out" / "privrecs").exists()
    assert up["status"] == "success"


# The org server -----------------------------------------------------------------------------------------

FAKE = textwrap.dedent("""
    import json, os, sys, time
    gate = os.environ["FAKE_GATE"]
    while not os.path.exists(gate):
        time.sleep(0.05)
    print(json.dumps({"status": "success", "new_papers": []}))
""")
BOB, CAROL = "bob@example.org", "carol@example.org"


@pytest.fixture
def org(world, db_url, server_env, monkeypatch):
    """`hall` (ideation on) and `plain` (without it) on the org: maint maintains both, alice contributes to both, bob reads."""
    tmp = world["tmp"]
    script = tmp / "fake.py"
    script.write_text(FAKE)
    monkeypatch.setenv("FAKE_GATE", str(tmp / "gate"))
    o = build_org(make_cfg(tmp, db_url, jobs={"pass_env": ["FAKE_GATE"]}, server={"public_base_url": BASE}),
                  worker_command=[sys.executable, str(script)])
    o.admin.create_kb("test", None, "hall", "HALL", "shared", MAINT, str(world["hall"].root))
    o.admin.create_kb("test", None, "plain", "Plain", "shared", MAINT, str(world["plain"].root))
    for email, role in ((ALICE, "contributor"), (BOB, "reader")):
        o.admin.add_user("test", email)
        for slug in ("hall", "plain"):
            o.admin.add_grant("test", slug, "user", email, role)
    o.mine, o.iid, o.tmp = world["mine"], world["iid"], tmp
    o.gate = tmp / "gate"
    yield o
    o.gate.write_text("go")
    o.worker.shutdown(timeout=10)
    o.db.dispose()


def payload(o):
    return contribute_extension(o.mine, "ideation", "idea", o.iid, "hall", plan=True)["plan"]["payload"]


def rows(o):
    import sqlalchemy as sa
    from acadus_kb.server import db as D
    with o.db.read() as con:
        return [D.row_dict(r) for r in con.execute(sa.select(D.contributions).order_by(D.contributions.c.id))]


def audit(o):
    return [a for a in o.admin.list_audit(limit=500) if a["action"].startswith("contribution.")]


def test_an_idea_is_contributed_to_the_server_filed_listed_and_approved(org):
    o = org
    body = payload(o)
    assert o.as_user(BOB).post("/kb/hall/api/contributions", json=body).status_code == 403, "a reader cannot contribute"
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", json=body)
    assert r.status_code == 201 and r.json()["state"] == "open", r.text
    pid = r.json()["proposal"]
    [row] = rows(o)
    assert (row["kind"], row["item"], row["status"], row["title"], row["payload"]) == (
        "idea", o.iid, "open", "Visible uncertainty and trust", None), "once filed, the payload leaves the row"
    props = o.as_user(MAINT).get("/kb/hall/api/proposals").json()["open"]
    assert [p["kind"] for p in props] == ["ideation-contribute"] and props[0]["patch"]["body"] == body["body"]
    assert o.as_user(ALICE).post(f"/kb/hall/api/proposals/{pid}/approve", json={}).status_code == 403
    again = o.as_user(ALICE).post("/kb/hall/api/contributions", json=body)
    assert again.json()["status"] == "no-op" and again.json()["state"] == "open"
    r = o.as_user(MAINT).post(f"/kb/hall/api/proposals/{pid}/approve", json={})
    assert r.status_code == 200 and r.json()["applied"]["version"] == 3, r.text
    new = r.json()["applied"]["idea"]
    mine = o.as_user(ALICE).get("/kb/hall/api/contributions").json()["contributions"]
    assert [(c["kind"], c["status"], c["result"]) for c in mine] == [("idea", "approved", {"idea": new, "version": 3})]
    everyone = o.as_user(MAINT).get("/kb/hall/api/contributions", params={"all": 1}).json()["contributions"]
    assert everyone[0]["contributor"] == ALICE
    assert [a["action"] for a in audit(o)][::-1] == ["contribution.received", "contribution.filed", "contribution.approved"]
    assert all(MARKS["turn"] not in json.dumps(a, default=str) for a in audit(o))
    page = o.as_user(BOB).get(f"/kb/hall/api/x/ideation/ideas/{new}").json()
    assert page["frontmatter"]["contributed_by"] == ALICE and page["grounded"] is True


def test_the_server_refuses_what_the_core_refuses_and_a_kb_without_the_extension(org):
    o = org
    body = payload(o)
    heading = json.loads(json.dumps(body))
    heading["body"]["statement"] = "A statement.\n\n## Notes\n\nprivate thoughts"
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", json=heading)
    assert r.status_code == 400 and "personal state" in r.json()["error"]
    keyed = json.loads(json.dumps(body))
    keyed["body"]["notes"] = "mine"
    assert o.as_user(ALICE).post("/kb/hall/api/contributions", json=keyed).status_code == 400
    r = o.as_user(ALICE).post("/kb/plain/api/contributions", json=body)
    assert r.status_code == 400 and "does not take idea contributions" in r.json()["error"], r.text
    assert rows(o) == []
    refused = [a for a in audit(o) if a["action"] == "contribution.refused"]
    assert len(refused) == 3 and {a["detail"].get("kind") if isinstance(a["detail"], dict) else None for a in refused} <= {"idea", None}
    nobody = json.loads(json.dumps(body))
    nobody["extension"] = "nosuch"
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", json=nobody)
    assert r.status_code == 400 and "nosuch" in r.json()["error"]
    assert all("nosuch" not in json.dumps(a, default=str) for a in audit(o)), "an unknown kind is not echoed into the audit log"


@pytest.fixture
def hosted(org, tmp_path):
    o = org
    src = tmp_path / "alice-src"
    shutil.copytree(o.mine.root, src, symlinks=True)
    cfg = src / "acadus-kb.toml"
    text = cfg.read_text()
    for name in ("hall", "lab"):
        text = text.replace(f'name = "{name}"\npath = "{o.tmp / name}"', f'name = "{name}"\nurl = "{BASE}/kb/{name}"')
    cfg.write_text(text)
    git(src, "commit", "-qam", "subscribe to hall by url")
    o.admin.create_kb("test", None, "u-alice", "Alice", "personal", ALICE, str(src))
    return o


def test_a_hosted_personal_kb_contributes_an_idea_to_a_shared_kb(hosted):
    o = hosted
    plan = o.as_user(ALICE).post("/kb/u-alice/api/contribute", json={"kind": "idea", "id": o.iid, "to": "hall", "plan": True})
    assert plan.status_code == 200, plan.text
    assert leaked(plan.text) == [] and plan.json()["plan"]["payload"]["body"]["grounding"][0]["target"] == CONCEPT
    assert plan.json()["plan"]["left_out"], "the plan says what it leaves out"
    r = o.as_user(ALICE).post("/kb/u-alice/api/contribute", json={"kind": "idea", "id": o.iid, "to": "hall"})
    assert r.status_code == 200 and r.json()["state"] == "open", r.text
    assert rows(o)[0]["source_kb_id"] == o.admin.get_kb("u-alice")["id"] and rows(o)[0]["kind"] == "idea"
    assert o.as_user(BOB).post("/kb/u-alice/api/contribute", json={"kind": "idea", "id": o.iid, "to": "hall"}).status_code == 404
    bad = o.as_user(ALICE).post("/kb/u-alice/api/contribute", json={"kind": "theory", "id": o.iid, "to": "hall"})
    assert bad.status_code == 400
    page = o.as_user(ALICE).post(f"/kb/u-alice/api/x/ideation/ideas/{o.iid}/contribute", json={"to": "hall", "plan": True})
    assert page.status_code == 200 and page.json()["plan"]["payload"] == plan.json()["plan"]["payload"]
    # The hosted KB reads the group's ideas through its upstream, with the layer.
    o.as_user(MAINT).post(f"/kb/hall/api/proposals/{r.json()['proposal']}/approve", json={})
    listing = o.as_user(ALICE).get("/kb/u-alice/api/x/ideation/ideas").json()
    assert {x["layer"] for x in listing["ideas"]} == {"local", "hall"}, listing


def test_the_core_contribute_routes_ask_the_extensions_own_permission(hosted, monkeypatch):
    """`ContributionKind.may` is asked by the hosted core route, the local core function, and the page route alike; a
    plan is a read and is not asked."""
    import dataclasses
    from acadus_kb import contribute as core
    ext = extensions.installed()["ideation"]
    asked = []

    def deny(kb, actor, role, ref):
        asked.append((actor, role, ref))
        return False, f"{actor} may not send {ref}"
    monkeypatch.setitem(ext.contribution_kinds, "idea", dataclasses.replace(ext.contribution_kinds["idea"], may=deny))
    o = hosted
    url = "/kb/u-alice/api/contribute"
    r = o.as_user(ALICE).post(url, json={"kind": "idea", "id": o.iid, "to": "hall"})
    assert r.status_code == 403 and f"{ALICE} may not send {o.iid}" in r.json()["error"], r.text
    assert asked == [(ALICE, "owner", o.iid)]
    assert o.as_user(ALICE).post(url, json={"kind": "idea", "id": o.iid, "to": "hall", "plan": True}).status_code == 200
    assert len(asked) == 1, "a plan is not asked"
    with pytest.raises(KBError, match="may not send"):
        core.contribute_extension(o.mine, "ideation", "idea", o.iid, "hall", user=ALICE)
    assert rows(o) == [], "nothing was filed"


def test_ideations_may_lets_authors_and_maintainers_send_and_not_other_contributors(world, tmp_path, monkeypatch):
    from acadus_kb.ideation import contribute as icon
    hall = world["hall"]
    kb = KB(hall.root)
    monkeypatch.setattr(type(kb), "kind", property(lambda self: "shared"))
    [iid] = ops.ids(Store(hall))
    fm, _ = ops.load(Store(hall), iid)
    author = fm["authors"][0]["id"]
    assert icon.may(kb, author, "contributor", iid)[0] is True
    ok, why = icon.may(kb, "other@example.org", "contributor", iid)
    assert not ok and iid in why
    assert icon.may(kb, "other@example.org", "maintainer", iid)[0] is True
    assert icon.may(kb, None, None, iid)[0] is True, "no role: a folder or a personal KB"


def test_nothing_of_a_conversation_reaches_the_server_anywhere(org, tmp_path):
    """The idea's session, its turn text, its notes, and the suggested grounding appear nowhere on the server: the
    database, the shared KB's folder and history, the snapshot, the audit log, the job logs, the data folder; the
    CLI sends over HTTP, and a pull reads the group's ideas back."""
    o = org
    mine = o.mine
    own = (mine.root / "ideas" / f"{o.iid}.md").read_text()
    assert MARKS["note"] in own and leaked(everything_under(mine.root / "sessions")) == ["turn", "session title"]
    o.gate.write_text("go")
    server, port = serve(o)
    try:
        toml = mine.root / "acadus-kb.toml"
        toml.write_text(toml.read_text().replace(f'path = "{o.tmp / "hall"}"', f'url = "http://127.0.0.1:{port}/kb/hall"\ntoken_env = "HALL_PAT"'))
        env = {"HALL_PAT": o.pat(ALICE)}
        plan = run_cli("--kb", str(mine.root), "ideation", "contribute", o.iid, "--to", "hall", "--plan", env=env)
        assert plan["status"] == "success" and leaked(json.dumps(plan)) == [] and plan["transport"] == "url"
        done = run_cli("--kb", str(mine.root), "ideation", "contribute", o.iid, "--to", "hall", env=env)
        assert done["status"] == "success" and done["state"] == "open", done
        listed = run_cli("--kb", str(mine.root), "contributions", "--to", "hall", env=env)
        assert listed["contributions"][0]["kind"] == "idea" and listed["contributions"][0]["status"] == "open"
        bad = run_cli("--kb", str(mine.root), "ideation", "contribute", o.iid, "--to", "hall", env={"HALL_PAT": "acadus_pat_wrong"})
        assert bad["status"] == "failure" and "did not accept the token" in bad["reason"]
        r = o.as_user(MAINT).post(f"/kb/hall/api/proposals/{done['proposal']}/approve", json={})
        assert r.status_code == 200, r.text
        new = r.json()["applied"]["idea"]
        o.worker.command = [sys.executable, "-m", "acadus_kb.server.jobrun"]
        for kind in ("reindex", "validate"):
            assert o.as_user(MAINT).post("/kb/hall/api/jobs", json={"kind": kind}).status_code == 202
        assert o.worker.wait_idle(60)
        pulled = run_cli("--kb", str(mine.root), "pull", env=env)
        assert pulled["upstreams"][0]["status"] == "pulled", pulled
        assert pulled["contributions"]["linked"][0]["object_id"] == new, pulled
        mirror = upstreams.mirror_kb(KB(mine.root), "hall")
        assert (mirror.root / "ideas" / f"{new}.md").is_file(), "the server's snapshot carries ideas/"
        snap = o.as_user(BOB).get("/kb/hall/api/snapshot")
        import io
        import tarfile
        with tarfile.open(fileobj=io.BytesIO(snap.content), mode="r:gz") as tar:
            names = [m.name for m in tar if m.isfile()]
            snapshot = "\n".join(tar.extractfile(m).read().decode("utf-8", "replace") for m in tar if m.isfile())
        assert f"ideas/{new}.md" in names
        places = {"database": everything_in_db(o), "shared folder": everything_in(o.folder("hall")),
                  "git history": git_everything(o.folder("hall")), "snapshot": snapshot,
                  "audit log": o.root().get("/api/admin/audit", params={"limit": 1000}).text,
                  "job logs": everything_in(o.cfg.jobs_dir), "data dir": everything_in(o.cfg.data_dir),
                  "mirror": everything_under(mirror.root)}
        assert new in places["git history"] and f"contributed_by: {ALICE}" in places["shared folder"], "the idea did arrive"
    finally:
        server.should_exit = True
        server.thread.join(15)
    for where, text in places.items():
        assert leaked(text) == [], (where, leaked(text))
    mine_fm = ops.load(Store(KB(mine.root)), o.iid)[0]
    assert mine_fm["links"][-1] == {"idea": new, "relation": "contributed-as", "layer": "hall", "version": 3}
    assert Validator(KB(mine.root)).run(Store(KB(mine.root))) == []


# Review fixes ---------------------------------------------------------------------------------------------

def approved_and_committed(w):
    sent(w)
    done = approve(w["hall"], only_contribution(w["hall"])["id"])
    commit_all(w["hall"], "approved")
    return done["applied"]["idea"]


def test_a_mirror_of_a_personal_kb_holds_no_sessions_notes_or_suggestions(world, tmp_path):
    """`mine` is personal: its idea has notes, a suggested grounding entry, and a session. A reader who subscribes to it
    gets the idea and its accepted grounding, and nothing the owner kept to themselves."""
    mine = world["mine"]
    reader = init(tmp_path / "reader", name="Reader")
    kb = enable(subscribe(KB(reader["root"]), {"name": "mine", "path": str(mine.root)}))
    assert upstreams.pull(kb)["status"] == "success"
    mirror = upstreams.mirror_kb(kb, "mine")
    assert not (mirror.root / "sessions").exists() or list((mirror.root / "sessions").iterdir()) == []
    fm, notes = ops.load(Store(mirror), world["iid"])
    assert notes.strip() == "" and {e["state"] for e in fm["grounding"]} == {"accepted"} and fm["version"] == 3
    assert leaked(everything_under(mirror.root)) == []
    assert [e for e in Validator(mirror).run(Store(mirror)) if e.startswith("ideas/")] == [], "the idea is still a valid record"
    from acadus_kb.ideation.contribute import strip_personal
    assert strip_personal("results/result-x-aaaaaa.md", "---\nresult_id: x\n---\n\n# R\n\n## Notes\n\nmine\n") == "---\nresult_id: x\n---\n\n# R\n\n## Notes\n"
    assert strip_personal("sessions/session-x-aaaaaa.md", "turns") is None


def test_a_mirror_of_a_personal_kb_drops_results_notes_ideas_sources_and_conversational_resolved_proposals(world, tmp_path):
    root = tmp_path / "personal-copy"
    shutil.copytree(world["mine"].root, root, symlinks=True)
    idea_path = root / "ideas" / f"{world['iid']}.md"
    assert ops.load(Store(KB(root)), world["iid"])[0]["sources"], "the idea came from a session"
    (root / "results").mkdir(exist_ok=True)
    result = root / "results" / "result-x-aaaaaa.md"
    result.write_text("---\nresult_id: result-x-aaaaaa\n---\n\n# R\n\nbody stays\n\n## Notes\n\nRESULT-NOTE-SECRET\n")
    resolved = root / "proposals" / "resolved"
    resolved.mkdir(parents=True, exist_ok=True)
    for kind in ("ideation-suggest", "ideation-edit", "ideation-ground", "ideation-status", "add-alias"):
        (resolved / f"p-{kind}.json").write_text(json.dumps({"id": f"p-{kind}", "kind": kind, "patch": {"statement": "CONVERSATION-QUOTE-SECRET"}}))
    upstreams._strip_personal_state(root)
    text = result.read_text()
    assert "RESULT-NOTE-SECRET" not in text and "body stays" in text and "## Notes" in text
    assert ops.load(Store(KB(root)), world["iid"])[0]["sources"] == []
    left = sorted(p.name for p in resolved.glob("*.json"))
    assert left == ["p-add-alias.json", "p-ideation-status.json"], left
    assert "IDEA-NOTE-SECRET" not in idea_path.read_text()


def test_a_shared_upstreams_ideas_are_kept_as_written(world, tmp_path):
    reader = init(tmp_path / "reader", name="Reader")
    kb = enable(subscribe(KB(reader["root"]), {"name": "hall", "path": str(world["hall"].root)}))
    upstreams.pull(kb)
    [hid] = ops.ids(Store(world["hall"]))
    assert (upstreams.mirror_root(kb, "hall") / "ideas" / f"{hid}.md").read_text() == \
        (world["hall"].root / "ideas" / f"{hid}.md").read_text()


def test_a_hook_that_cannot_read_a_file_removes_it(tmp_path):
    def hook(rel, text):
        raise ValueError("cannot read")
    odd = Extension(name="oddity", version="1.0", requires=">=2.0,<3", record_dirs=("oddities",), strip_personal=hook)
    root = tmp_path / "up"
    init(root, name="Up")
    (root / "oddities").mkdir()
    (root / "oddities" / "a.md").write_text("private\n")
    with extensions.registered(odd):
        assert upstreams._strip_personal_state(root) == 1
    assert not (root / "oddities" / "a.md").exists()


def test_the_follow_up_counts_an_existing_link_and_adds_its_version(world):
    mine, hall, iid = world["mine"], world["hall"], world["iid"]
    new = approved_and_committed(world)
    write(mine, "t", lambda s: ops.add_link(s, iid, new, "contributed-as", None, layer="hall") and {})
    got = after_pull(mine, upstreams.pull(mine))
    assert got["linked"][0]["object_id"] == new, got
    links = ops.load(Store(mine), iid)[0]["links"]
    assert links == [{"idea": new, "relation": "contributed-as", "layer": "hall", "version": 3}]
    assert Validator(mine).run(Store(mine)) == []
    assert hall and ops.link_contributed(Store(mine), iid, new, "hall", 3)["changed"] is False


def test_only_a_contributed_as_link_names_a_layer(world):
    mine, iid = world["mine"], world["iid"]
    store = Store(mine)
    with pytest.raises(KBError, match="only a contributed-as link names a layer"):
        ops.add_link(store, iid, "idea-other-aaaaaa", "refines", layer="hall")
    fm, notes = ops.load(store, iid)
    ops.put(store, {**fm, "links": [{"idea": "idea-other-aaaaaa", "relation": "refines", "layer": "hall"}]}, notes)
    errors = Validator(mine).run(store)
    assert any("only a contributed-as link names a layer" in e for e in errors), errors
    store.discard()


def test_an_id_longer_than_the_servers_column_is_refused_before_anything_is_stored(world):
    long_id = "idea-" + "a" * 240 + "-abcdef"
    bad = body_of(world)
    bad["body"]["origin"]["idea"] = long_id
    with pytest.raises(ContributionError, match="longer than 200"):
        receive(world["hall"], bad, ALICE)
    huge = body_of(world)
    huge["body"]["origin"]["idea"] = "idea-" + "a" * 400 + "-abcdef"
    with pytest.raises(ContributionError, match="not an idea"):
        receive(world["hall"], huge, ALICE)
    assert proposals_of(world["hall"]) == []


def test_the_server_refuses_an_id_longer_than_its_column(org):
    bad = payload(org)
    bad["body"]["origin"]["idea"] = "idea-" + "a" * 240 + "-abcdef"
    r = org.as_user(ALICE).post("/kb/hall/api/contributions", json=bad)
    assert r.status_code == 400 and "longer than 200" in r.json()["error"], r.text
    assert rows(org) == []


def test_the_local_pull_button_links_the_contributors_idea(world):
    from starlette.testclient import TestClient
    from test_ideation_web import events_of
    mine, iid = world["mine"], world["iid"]
    new = approved_and_committed(world)
    c = TestClient(web.build_app(mine, "tok"), base_url="http://127.0.0.1", headers={"x-acadus-token": "tok"})
    job = c.post("/api/pull", json={"name": "hall"})
    assert job.status_code == 200, job.text
    events = events_of(c, job.json()["id"])
    assert events[-1]["type"] == "done" or events[-1].get("run"), events[-1]
    assert ops.load(Store(KB(mine.root)), iid)[0]["links"] == [{"idea": new, "relation": "contributed-as", "layer": "hall", "version": 3}]


def test_a_hosted_kbs_pull_links_its_idea(hosted):
    from test_server_web import stream
    o = hosted
    r = o.as_user(ALICE).post("/kb/u-alice/api/contribute", json={"kind": "idea", "id": o.iid, "to": "hall"})
    assert r.status_code == 200, r.text
    done = o.as_user(MAINT).post(f"/kb/hall/api/proposals/{r.json()['proposal']}/approve", json={})
    new = done.json()["applied"]["idea"]
    pull = o.as_user(ALICE).post("/kb/u-alice/api/pull", json={})
    events = stream(o.as_user(ALICE), f"/kb/u-alice/api/stream/{pull.json()['id']}")
    linked = [m for m in events[-1]["run"]["summary"]["contributions"] if m["status"] == "linked"]
    assert linked[0]["object_id"] == new and linked[0]["subject_type"] == "idea", events[-1]["run"]["summary"]
    fm = ops.load(Store(KB(o.folder("u-alice"))), o.iid)[0]
    assert fm["links"][-1] == {"idea": new, "relation": "contributed-as", "layer": "hall", "version": 3}
    assert git(o.folder("u-alice"), "status", "--porcelain").strip() == ""
    again = o.as_user(ALICE).post("/kb/u-alice/api/pull", json={})
    events = stream(o.as_user(ALICE), f"/kb/u-alice/api/stream/{again.json()['id']}")
    assert len(ops.load(Store(KB(o.folder("u-alice"))), o.iid)[0]["links"]) == len(fm["links"])


def test_the_page_of_an_upstream_idea_names_no_session_and_links_no_third_layer(tmp_path):
    import shutil as sh
    import subprocess
    if sh.which("node") is None:
        pytest.skip("node is not installed")
    res = subprocess.run([sh.which("node"), str(__import__("pathlib").Path(__file__).parent / "page_harness.js"),
                          str(web._web_dir())], capture_output=True, text=True)
    assert res.returncode == 0, res.stderr
    html = json.loads(res.stdout)["upstreamIdea"]
    assert "a conversation in hall" in html and "/session/" not in html and "session-20261001-zzzzzz" not in html
    assert 'href="#/x/ideation/idea/idea-base-bbbbbb?layer=hall"' in html and 'title="upstream hall">hall</span><a href="#/x/ideation/idea/idea-base' in html
    assert "Third one" in html and 'href="#/concept/t-third' not in html and "hall/lab" in html
    assert 'href="#/concept/t-local?layer=hall"' in html


def test_contributing_an_idea_asks_sharing_may_like_every_other_write(world):
    from acadus_kb.ideation import sharing
    hall = world["hall"]
    [hid] = ops.ids(Store(hall))
    assert [a["id"] for a in ops.load(Store(hall), hid)[0]["authors"]] == [MAINT]
    assert sharing.may(hall, MAINT, "contributor", "contribute", idea=hid) == (True, "")
    ok, why = sharing.may(hall, ALICE, "contributor", "contribute", idea=hid)
    assert ok is False and "only the authors" in why and "another knowledge base" in why
    assert sharing.may(hall, ALICE, "maintainer", "contribute", idea=hid)[0] is True
    assert sharing.may(hall, ALICE, "reader", "contribute", idea=hid)[0] is False
    assert sharing.may(hall, ALICE, None, "contribute", idea=hid)[0] is True, "a folder or the local app has no role"
    with pytest.raises(KBError, match="only the authors"):
        tools.call(hall, Ctx(role="contributor", user=ALICE), "idea_contribute", {"idea_id": hid, "to": "x"})
