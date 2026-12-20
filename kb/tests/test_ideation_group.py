"""Unit 7: group sessions over time (src/acadus_kb/ideation/recap.py, groups.py, and the session parts of converse.py,
sessions.py, sharing.py, webapi.py, tools.py, cli.py, and pages/ideation.js).

No test reaches a model: a turn runs the real Ask harness against `ChatScript`, and a recap is a structured call the
script answers. The leak audit follows the org scenario's: a private note may be found only in its author's overlay row."""
import io
import json
import shutil
import subprocess
import tarfile
import threading
from pathlib import Path

import pytest
from orgscenario import files_text, git_history
from server_support import build_org, make_cfg
from starlette.testclient import TestClient
from test_ideation_conversation import REPLY, SAID, ChatScript, harness, items
from test_ideation_records import CLAIM, ME
from test_ideation_sharing import file_suggest
from test_ideation_web import B, PREFIX, events_of, local
from test_server_web import BOB, CAROL, DAVE, ERIN, hosted_org, mcp_call, mcp_tool
from test_server_web import stream as read_stream

from acadus_kb import providers, tools, web
from acadus_kb.ideation import converse, recap, sessions, sharing
from acadus_kb.kb import KB, Store
from acadus_kb.markdown import split_doc
from acadus_kb.proposals import open_proposals
from acadus_kb.tools import Ctx, ToolError
from acadus_kb.validate import Validator

ADA, BEN, CAT = (f"{n}@example.org" for n in ("ada", "ben", "cat"))


@pytest.fixture
def ikb(golden_kb, run, monkeypatch):
    """The golden KB (six papers) with ideation enabled, acting as ME. A personal KB."""
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


@pytest.fixture
def skb(ikb, run):
    """The same KB, shared (a folder, so the CLI knows no roles)."""
    assert run("kind", "set", "shared", "--owner", ME)["status"] == "success"
    return KB(ikb.root)


@pytest.fixture
def use(monkeypatch):
    def install(script):
        monkeypatch.setattr(providers, "get_provider", lambda kb: script)
        return script
    return install


def recap_script(text="Ada and Ben are weighing triage bots [[turn:1]] and trust [[turn:2]].", cost=0.01, **kw):
    """A script whose structured calls answer the recap stage with `text` and every other stage with no items."""
    def answer(stage, pack):
        return {"text": text} if stage == "recap" else {"items": []}
    return ChatScript([], extract=answer, call_cost=cost, **kw)


def group(run, title="Team thinking", *more):
    res = run("ideation", "session", "new", "--group", "--title", title, *more)
    assert res["status"] == "success", res
    return res["session"]


def say_as(kb, sid, who, text="Triage bots might cut review latency."):
    """A person's turn stored without a model call, as the extraction-free path of a session."""
    from acadus_kb.ideation.cli import _write
    return _write(kb, "test turn", lambda s: {"turn": sessions.append_turn(s, sid, who, text)})["turn"]


def record(kb, sid):
    return split_doc((kb.root / "sessions" / f"{sid}.md").read_text(encoding="utf-8"))[0]


def is_valid(kb):
    return Validator(kb).run(Store(kb)) == []


# A group session needs a shared KB -------------------------------------------------------------------------

def test_a_personal_kb_refuses_a_group_session_on_every_surface(ikb, run):
    res = run("ideation", "session", "new", "--group", "--title", "Team")
    assert res["status"] == "failure" and "needs a shared knowledge base" in res["reason"]
    assert not list((ikb.root / "sessions").glob("*.md")) if (ikb.root / "sessions").exists() else True
    r = local(ikb).post(f"{PREFIX}/sessions", json={"title": "Team", "kind": "group"})
    assert r.status_code == 400 and "shared knowledge base" in r.json()["error"]
    out = tools.call(ikb, Ctx(), "session_new", {"label": "Team", "group": True})
    assert out["status"] == "failure" and "shared knowledge base" in out["error"]
    # an ordinary session is still fine there
    assert run("ideation", "session", "new", "--title", "Mine")["status"] == "success"


def test_a_group_session_is_made_on_a_shared_kb_by_the_cli_the_web_and_mcp(skb, run):
    sid = group(run)
    fm = record(skb, sid)
    assert fm["kind"] == "group" and "status" not in fm and fm["participants"] == [{"id": ME}]
    listed = run("ideation", "session", "list")["sessions"]
    assert [(s["id"], s["kind"], s["status"]) for s in listed] == [(sid, "group", "open")]
    made = local(skb).post(f"{PREFIX}/sessions", json={"title": "Web", "kind": "group"}).json()
    assert made["kind"] == "group" and made["visibility"].startswith("visible to every reader")
    out = tools.call(skb, Ctx(user=ADA, role="contributor"), "session_new", {"label": "Agent", "group": True})
    assert out["status"] == "success" and out["kind"] == "group"
    assert local(skb).post(f"{PREFIX}/sessions", json={"kind": "transcript"}).status_code == 400
    assert is_valid(skb)


# One turn at a time, and who is speaking -----------------------------------------------------------------------

@pytest.fixture
def gorg(tmp_path, db_url, server_env, golden_kb, run, use, monkeypatch):
    """The org server's `hall` KB (carol contributor, dave maintainer, bob reader) with ideation, a scripted provider,
    and the server's model key; yields `(org, script holder)`."""
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    monkeypatch.delenv("ACADUS_USER")
    monkeypatch.setenv("ACADUS_MODEL_KEY", "server-model-key-123456")
    cfg = make_cfg(tmp_path, db_url, provider={"kind": "openai-compatible", "base_url": "http://127.0.0.1:9",
                                                "model_ask": "claude-opus-5-5", "model_light": "claude-haiku-4-5"},
                   limits={"ask_budget_usd": 0.2})
    o = hosted_org(build_org(cfg), golden_kb)
    o.use = use
    o.db_url = db_url
    try:
        yield o
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_two_contributors_take_turns_and_the_second_waits_for_the_first(gorg):
    started, release = threading.Event(), threading.Event()

    def first():
        started.set()
        assert release.wait(30)
        return {"text": REPLY}
    script = gorg.use(ChatScript([first, {"text": "Dave's reply."}], extract=items()))
    carol, dave, bob = (gorg.as_user(u) for u in (CAROL, DAVE, BOB))
    sid = carol.post(f"{B}{PREFIX}/sessions", json={"title": "Team", "kind": "group"}).json()["session"]
    r = carol.post(f"{B}{PREFIX}/sessions/{sid}/say", json={"text": SAID})
    assert r.status_code == 200, r.text
    assert started.wait(30)
    # while carol's turn runs: everyone who reads the session sees who is speaking, and a second turn is refused
    busy = bob.get(f"{B}{PREFIX}/sessions/{sid}").json()["in_progress"]
    assert busy["by"] == CAROL and busy["since"] and busy["what"] == "turn"
    refused = dave.post(f"{B}{PREFIX}/sessions/{sid}/say", json={"text": "Me too."})
    assert refused.status_code == 400 and "already in progress" in refused.json()["error"]
    assert dave.post(f"{B}{PREFIX}/sessions/{sid}/recap", json={}).status_code == 400, "a recap waits for the turn as well"
    assert [t["n"] for t in bob.get(f"{B}{PREFIX}/sessions/{sid}").json()["turns"]] == [1], "only carol's turn is stored"
    release.set()
    events = read_stream(carol, f"{B}/api/stream/{r.json()['id']}")
    assert events[-1]["type"] == "ideation" and events[-1]["status"] == "success"
    # after it: nobody is speaking and dave may say his piece
    got = bob.get(f"{B}{PREFIX}/sessions/{sid}").json()
    assert got["in_progress"] is False and [t["n"] for t in got["turns"]] == [1, 2]
    ok = dave.post(f"{B}{PREFIX}/sessions/{sid}/say", json={"text": "I would try it on one team first."})
    assert ok.status_code == 200, ok.text
    assert read_stream(dave, f"{B}/api/stream/{ok.json()['id']}")[-1]["status"] == "success"
    fm = bob.get(f"{B}{PREFIX}/sessions/{sid}").json()
    assert [(t["n"], t["speaker"]) for t in fm["turns"]] == [(1, CAROL), (2, "assistant"), (3, DAVE), (4, "assistant")]
    assert sorted(p["id"] for p in fm["participants"]) == [CAROL, DAVE]
    assert len(script.chats) == 2
    # a reader may read it and speaks no word
    assert bob.post(f"{B}{PREFIX}/sessions/{sid}/say", json={"text": "x"}).status_code == 403
    assert bob.post(f"{B}{PREFIX}/sessions/{sid}/recap", json={}).status_code == 403


def test_the_turn_lock_names_who_holds_it_in_the_cli_and_the_page_route(skb, run):
    sid = group(run)
    c = local(skb)
    assert c.get(f"{PREFIX}/sessions/{sid}").json()["in_progress"] is False
    assert converse.turn_state(skb, sid) is None
    with converse.TurnLock(skb, sid, ADA):
        state = c.get(f"{PREFIX}/sessions/{sid}").json()["in_progress"]
        assert state["by"] == ADA and state["since"].endswith("Z") and state["what"] == "turn"
        shown = run("ideation", "session", "show", sid)
        assert shown["status"] == "success"
        res = run("ideation", "say", sid, "Hello?", "--user", BEN)
        assert res["status"] == "failure" and "already in progress" in res.get("error", res.get("reason", ""))
        assert recap.recap(skb, sid, BEN)["status"] == "failure"
    assert converse.turn_state(skb, sid) is None


# Recaps ---------------------------------------------------------------------------------------------------------

def talk(kb, sid, lines):
    for who, text in lines:
        say_as(kb, sid, who, text)


def test_a_recap_is_stored_as_a_recap_turn_and_citations_of_missing_turns_are_dropped(skb, run, use):
    script = use(recap_script("We lean toward a pilot [[turn:1]] [[turn:2]]. Ben doubts it [[turn:99]], and nobody said [[turn:abc]] "
                              "or [[turn:3]]; see [[turn:2]] again."))
    kb = harness(skb)
    sid = group(run)
    talk(kb, sid, [(ADA, "Triage bots could cut review latency."), (BEN, "I doubt reviewers would trust them.")])
    res = run("ideation", "session", "recap", sid, "--user", CAT)
    assert res["status"] == "success", res
    assert res["turn"] == 3 and res["cited"] == [1, 2]
    assert res["dropped_citations"] == ["[[turn:99]]", "[[turn:abc]]", "[[turn:3]]"], "the recap's own number does not exist yet"
    assert res["text"] == "We lean toward a pilot [[turn:1]] [[turn:2]]. Ben doubts it, and nobody said or; see [[turn:2]] again."
    assert "removed from the text" in " ".join(res["notes"])
    turn = record(KB(kb.root), sid)["turns"][2]
    assert turn["kind"] == "recap" and turn["speaker"] == "assistant" and turn["text"] == res["text"] and "reply_to" not in turn
    assert is_valid(KB(kb.root))
    text = (kb.root / "sessions" / f"{sid}.md").read_text(encoding="utf-8")
    assert "**Turn 3, assistant, " in text and ", recap**" in text
    # what the model read: both turns, the session title, no earlier recap
    (call,) = script.calls
    assert call["stage"] == "recap" and [t["n"] for t in call["user"]["turns"]] == [1, 2]
    assert call["user"]["earlier_recap"] is None and call["user"]["ideas"] == [] and call["user"]["session"] == "Team thinking"
    # the page shows it in the session, and a second recap reads the first one as `earlier_recap` and not as a turn
    again = recap.recap(KB(kb.root), sid, CAT)
    assert again["status"] == "success" and again["turn"] == 4
    assert script.calls[1]["user"]["earlier_recap"] == res["text"] and [t["n"] for t in script.calls[1]["user"]["turns"]] == [1, 2]
    got = local(KB(kb.root)).get(f"{PREFIX}/sessions/{sid}").json()
    assert [t.get("kind") for t in got["turns"]] == [None, None, "recap", "recap"]
    assert got["total_turns"] == 4 and got["can"]["recap"]["allowed"]


def test_a_recap_reads_the_last_context_turns_and_the_ideas_accepted_from_the_session(skb, run, use):
    script = use(recap_script("Ten turns in [[turn:10]]."))
    kb = harness(skb)
    kb.config.set("ideation.context_turns", 3)
    sid = group(run)
    talk(kb, sid, [(ADA if i % 2 else BEN, f"Point number {i}.") for i in range(1, 11)])
    pid = file_suggest(kb, "Pilot the bot", session=sid, turns=[9])
    assert run("ideation", "accept", pid, "--user", ADA)["status"] == "success"
    res = recap.recap(kb, sid, ADA)
    assert res["status"] == "success" and res["cited"] == [10]
    (call,) = script.calls
    assert [t["n"] for t in call["user"]["turns"]] == [8, 9, 10], "capped by context_turns"
    assert [i["title"] for i in call["user"]["ideas"]] == ["Pilot the bot"], "the ideas accepted from this session"
    # context_turns of 0 reads the last 20 turns
    kb2 = KB(kb.root)
    kb2.config.set("ideation.context_turns", 0)
    assert recap.settings(kb2)["turns"] == 20


def test_a_recap_is_held_to_its_budget_and_the_server_ceiling(skb, run, use):
    script = use(recap_script())
    kb = harness(skb)
    assert recap.settings(kb)["budget"] == 0.10, "the default"
    sid = group(run)
    talk(kb, sid, [(ADA, "Triage bots could cut review latency.")])
    kb.config.set("ideation.recap_budget_usd", 0.0001)
    res = recap.recap(kb, sid, ADA)
    assert res["status"] == "failure" and "recap_budget_usd" in res["error"] and "was not run" in res["error"]
    assert script.calls == [] and len(record(KB(kb.root), sid)["turns"]) == 1, "nothing was called or stored"
    kb.config.set("ideation.recap_budget_usd", 5)
    kb.config.set("server.forced", True)
    kb.config.set("server.ask_budget_ceiling", 0.08)
    assert recap.settings(kb)["budget"] == 0.08, "the smaller of the key and the server's ceiling wins"
    res = recap.recap(kb, sid, ADA)
    assert res["status"] == "success" and script.calls[0]["budget"] <= 0.08 and res["budget_usd"] == 0.08
    # a failed call costs what it cost and stores nothing
    boom = use(ChatScript([], extract=None, call_cost=0.01))
    res = recap.recap(kb, sid, ADA)
    assert res["status"] == "failure" and "recap failed" in res["error"] and boom.calls and len(record(KB(kb.root), sid)["turns"]) == 2


def test_recap_plan_calls_no_model_and_stores_nothing(skb, run, use):
    script = use(recap_script())
    kb = harness(skb)
    sid = group(run)
    talk(kb, sid, [(ADA, "Triage bots could cut review latency."), (BEN, "Trust is the problem.")])
    before = (kb.root / "sessions" / f"{sid}.md").read_text(encoding="utf-8")
    res = run("ideation", "session", "recap", sid, "--plan")
    assert res["status"] == "success" and res["plan"] is True and res["turns_read"] == 2 and res["estimate_usd"] > 0
    assert res["recap_budget_usd"] == 0.10 and "within_budget" in res
    assert script.calls == [] and (kb.root / "sessions" / f"{sid}.md").read_text(encoding="utf-8") == before
    assert local(kb).post(f"{PREFIX}/sessions/{sid}/recap", json={"plan": True}).json()["turns_read"] == 2
    out = tools.call(kb, Ctx(user=ADA, role="contributor"), "session_recap", {"session": sid, "plan": True})
    assert out["plan"] is True and script.calls == []


def test_a_recap_needs_turns_and_an_open_session_and_is_never_automatic(skb, run, use):
    script = use(recap_script())
    kb = harness(skb)
    sid = group(run)
    res = run("ideation", "session", "recap", sid)
    assert res["status"] == "failure" and "no turns yet" in res["error"]
    talk(kb, sid, [(ADA, "Triage bots could cut review latency.")])
    assert run("ideation", "session", "close", sid)["closed"] is True
    res = run("ideation", "session", "recap", sid)
    assert res["status"] == "failure" and "is closed" in res["error"] and script.calls == []
    assert run("ideation", "session", "recap", "session-20200101-aaaaaa")["status"] == "failure"
    # a turn (which calls the model) never writes a recap by itself
    assert run("ideation", "session", "reopen", sid)["closed"] is False
    use(ChatScript([{"text": "ok"}], extract=items()))
    assert run("ideation", "say", sid, "Another thought about review latency.")["status"] == "success"
    assert [t.get("kind") for t in record(KB(kb.root), sid)["turns"]] == [None, None, None]


def test_the_recap_tool_is_for_contributors(skb, run, use):
    use(recap_script())
    kb = harness(skb)
    sid = group(run)
    talk(kb, sid, [(ADA, "Triage bots could cut review latency.")])
    assert "session_recap" in tools.for_kb(skb)
    assert tools.for_kb(skb)["session_recap"].writes and tools.for_kb(skb)["session_recap"].min_role == "contributor"
    with pytest.raises(ToolError, match="contributor"):
        tools.call(kb, Ctx(user=BEN, role="reader"), "session_recap", {"session": sid})
    out = tools.call(kb, Ctx(user=BEN, role="contributor"), "session_recap", {"session": sid})
    assert out["status"] == "success" and out["turn"] == 2 and out["cited"] == [1]
    failed = tools.call(kb, Ctx(user=BEN, role="contributor"), "session_recap", {"session": "session-20200101-aaaaaa"})
    assert failed["status"] == "failure"


def test_the_recap_route_ends_its_stream_with_the_ideation_event(skb, run, use):
    use(recap_script())
    kb = harness(skb)
    sid = group(run)
    talk(kb, sid, [(ADA, "Triage bots could cut review latency.")])
    c = local(kb)
    r = c.post(f"{PREFIX}/sessions/{sid}/recap", json={})
    events = events_of(c, r.json()["id"])
    assert events[-1]["type"] == "ideation" and events[-1]["status"] == "success" and events[-1]["cited"] == [1]
    assert c.post(f"{PREFIX}/sessions/session-20200101-aaaaaa/recap", json={}).status_code == 400


# Closing and reopening ----------------------------------------------------------------------------------------

def test_who_may_close_a_session(skb, run):
    sid = group(run, "Team", "--user", ADA)
    talk(skb, sid, [(BEN, "I will go first, then.")])
    # the person who started it, the first speaker, and maintainers; nobody else
    assert sharing.may(skb, ADA, "contributor", "close", session=sid)[0] is True
    assert sharing.may(skb, BEN, "contributor", "close", session=sid)[0] is True
    ok, why = sharing.may(skb, CAT, "contributor", "close", session=sid)
    assert not ok and sid in why and "spoke first" in why
    assert sharing.may(skb, CAT, "maintainer", "close", session=sid)[0] is True
    assert sharing.may(skb, CAT, "owner", "close", session=sid)[0] is True
    assert sharing.may(skb, ADA, "reader", "close", session=sid)[0] is False
    assert sharing.may(skb, CAT, None, "close", session=sid)[0] is True, "a folder knows no roles"
    assert sharing.may(skb, CAT, "contributor", "recap", session=sid) == (True, "")
    assert sharing.may(skb, CAT, "reader", "recap")[0] is False


def test_a_closed_session_takes_no_turns_but_its_suggestions_can_be_decided(skb, run, use):
    use(ChatScript([{"tools": [("get", {"id": CLAIM})]}, {"text": REPLY}], extract=lambda stage, pack: {"items": [{
        "type": "hypothesis", "label": "Bots cut latency", "statement": "Triage bots cut review latency.", "turns": [1],
        "grounding": []}]}))
    kb = harness(skb)
    sid = group(run)
    res = run("ideation", "say", sid, SAID, "--user", ADA)
    assert res["status"] == "success" and res["suggested"], res
    pid = res["suggested"][0]["proposal"]
    closed = run("ideation", "session", "close", sid, "--user", ADA)
    assert closed["status"] == "success" and closed["changed"] is True and closed["closed"] is True
    assert record(KB(kb.root), sid)["status"] == "closed" and is_valid(KB(kb.root))
    assert run("ideation", "session", "close", sid)["changed"] is False
    assert run("ideation", "session", "list")["sessions"][0]["status"] == "closed"
    shown = run("ideation", "session", "show", sid)
    assert shown["closed"] is True
    # no turn on any surface: the CLI, a plan, the page route, and the MCP tool
    refused = run("ideation", "say", sid, "One more thing.", "--user", BEN)
    assert refused["status"] == "failure" and "is closed" in refused["error"] and sid in refused["error"]
    assert run("ideation", "say", sid, "One more thing.", "--plan")["status"] == "failure"
    r = local(kb).post(f"{PREFIX}/sessions/{sid}/say", json={"text": "One more thing."})
    assert r.status_code == 400 and "is closed" in r.json()["error"]
    assert tools.call(kb, Ctx(user=BEN, role="contributor"), "session_say", {"session": sid, "text": "x"})["status"] == "failure"
    assert len(record(KB(kb.root), sid)["turns"]) == 2, "nothing was stored"
    got = local(kb).get(f"{PREFIX}/sessions/{sid}").json()
    assert got["closed"] is True and got["frontmatter"]["status"] == "closed"
    # a suggestion can still be decided
    assert [p["id"] for p in open_proposals(Store(kb))] == [pid]
    assert run("ideation", "accept", pid, "--user", ADA)["status"] == "success"
    # reopening takes the key away, and turns are welcome again
    assert run("ideation", "session", "reopen", sid)["changed"] is True
    assert "status" not in record(KB(kb.root), sid)
    use(ChatScript([{"text": "Welcome back."}], extract=items()))
    assert run("ideation", "say", sid, "One more thing.", "--user", BEN)["status"] == "success"


def test_closing_over_the_org_server_follows_the_roles(gorg):
    carol, dave, bob = (gorg.as_user(u) for u in (CAROL, DAVE, BOB))
    gorg.admin.add_grant("test", "hall", "user", ERIN, "contributor")
    erin = gorg.as_user(ERIN)
    sid = carol.post(f"{B}{PREFIX}/sessions", json={"title": "Team", "kind": "group"}).json()["session"]
    url = f"{B}{PREFIX}/sessions/{sid}"
    assert bob.post(f"{url}/close", json={}).status_code == 403
    refused = erin.post(f"{url}/close", json={})
    assert refused.status_code == 400 and "can close or reopen" in refused.json()["error"]
    page = erin.get(url).json()
    assert page["can"]["close"]["allowed"] is False and page["can"]["recap"]["allowed"] is True
    assert carol.post(f"{url}/close", json={}).json()["closed"] is True
    assert dave.post(f"{url}/reopen", json={}).json()["closed"] is False, "a maintainer may reopen"
    assert dave.post(f"{url}/close", json={}).json()["closed"] is True
    refused = carol.post(f"{url}/say", json={"text": "Still here."})
    assert refused.status_code == 400 and "is closed" in refused.json()["error"]


# Private notes on a session --------------------------------------------------------------------------------------

NOTE = {CAROL: "carol-private-needle-7731 the bot idea feels thin", DAVE: "dave-private-needle-9042 ask ben about trust"}


def tar_text(data: bytes) -> str:
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        return "\n".join(f"== {m.name}\n" + t.extractfile(m).read().decode("utf-8", "replace") for m in t if m.isreg())


def test_private_notes_are_per_person_and_never_leave_the_overlay(gorg):
    carol, dave, bob = (gorg.as_user(u) for u in (CAROL, DAVE, BOB))
    sid = carol.post(f"{B}{PREFIX}/sessions", json={"title": "Team", "kind": "group"}).json()["session"]
    from acadus_kb.ideation.cli import _write
    kb = KB(gorg.folder("hall"))
    _write(kb, "test turn", lambda s: {"t": sessions.append_turn(s, sid, CAROL, "Triage bots could cut review latency.")})
    url = f"{B}{PREFIX}/sessions/{sid}"
    # everyone may keep their own notes, a reader included; nobody sees another's
    for client, who in ((carol, CAROL), (dave, DAVE)):
        r = client.put(f"{url}/my-notes", json={"text": NOTE[who]})
        assert r.status_code == 200 and r.json()["my_notes"] == NOTE[who], r.text
    assert bob.put(f"{url}/my-notes", json={"text": "bob-private-needle-1188"}).status_code == 200
    assert gorg.as_user(ERIN).put(f"{url}/my-notes", json={"text": "x"}).status_code == 404, "no grant, no KB"
    assert carol.put(f"{url}/my-notes", json={}).status_code == 400
    assert carol.put(f"{B}{PREFIX}/sessions/session-20200101-aaaaaa/my-notes", json={"text": "x"}).status_code == 400
    assert carol.get(url).json()["my_notes"] == NOTE[CAROL] and dave.get(url).json()["my_notes"] == NOTE[DAVE]
    assert bob.get(url).json()["my_notes"] == "bob-private-needle-1188"
    assert carol.get(url).json()["sections"]["Notes"].strip() == "", "the group's Notes are another thing"
    # the MCP `get` returns the acting person's own and nobody else's, and search never finds a note
    mcp = f"{B}/mcp"
    got = mcp_tool(gorg, CAROL, mcp, "get", {"id": sid})
    assert got["my_notes"] == NOTE[CAROL] and NOTE[DAVE] not in json.dumps(got)
    got = mcp_tool(gorg, DAVE, mcp, "get", {"id": sid})
    assert got["my_notes"] == NOTE[DAVE] and NOTE[CAROL] not in json.dumps(got)
    for who in (CAROL, DAVE):
        for needle in ("needle", NOTE[CAROL], NOTE[DAVE]):
            assert mcp_tool(gorg, who, mcp, "search", {"query": needle})["results"] == []
            assert gorg.as_user(who).get(f"{B}/api/search", params={"q": needle}).json()["results"] == []
        rows = mcp_tool(gorg, who, mcp, "sql", {"query": "SELECT json FROM nodes WHERE kind = 'session'"})
        assert rows["rows"] and "needle" not in json.dumps(rows)
    # the core's own get route for the node, and every other route a reader of the session reaches, as each person
    paths = [f"{PREFIX}/sessions", f"{PREFIX}/sessions/{sid}", f"{PREFIX}/suggestions", f"{PREFIX}/ideas", "/api/overview",
             f"/api/get/{sid}", "/api/papers", "/api/asks"]
    for me in (CAROL, DAVE, BOB):
        mine = {CAROL: NOTE[CAROL], DAVE: NOTE[DAVE], BOB: "bob-private-needle-1188"}[me]
        others = [n for n in (*NOTE.values(), "bob-private-needle-1188") if n != mine]
        for path in paths:
            body = gorg.as_user(me).get(f"{B}{path}").text
            assert not any(n in body for n in others), (me, path)
    # the files, the index, the snapshot, git, the exports of the folder, and the audit log hold none of it
    folder = gorg.folder("hall")
    needles = [*NOTE.values(), "bob-private-needle-1188"]
    for rel, text in files_text(folder, skip=(".git/",)).items():
        assert not any(n in text for n in needles), rel
    history = git_history(folder)
    assert not any(n in history for n in needles), "git"
    snap = gorg.root().get(f"{B}/api/snapshot")
    assert snap.status_code == 200 and not any(n in tar_text(snap.content) for n in needles)
    assert not any(n in json.dumps(gorg.admin.list_audit(), default=str) for n in needles), "audit log"
    assert not any(n.encode() in (folder / ".acadus-kb" / "index.sqlite").read_bytes() for n in needles), "the index"
    # the notes live in each author's overlay row and nowhere else in the database
    from acadus_kb.server.overlay import DbOverlayBackend
    row = gorg.admin.get_kb("hall")
    backend = DbOverlayBackend(gorg.db, row["id"])
    assert backend.get_notes(CAROL, sid) == NOTE[CAROL] and backend.get_notes(DAVE, sid) == NOTE[DAVE]
    assert backend.get_notes(BOB, sid) == "bob-private-needle-1188"
    from test_org_scenario import table_rows
    for name, rows in table_rows(gorg.db_url).items():
        if name == "overlays":
            continue
        assert not any(n in json.dumps(rows, default=str) for n in needles), f"table {name}"
    overlays = json.dumps(table_rows(gorg.db_url)["overlays"], default=str)
    assert all(n in overlays for n in needles)
    # clearing them with empty text works
    assert carol.put(f"{url}/my-notes", json={"text": "  "}).json()["my_notes"] == ""
    assert carol.get(url).json()["my_notes"] == "" and backend.get_notes(CAROL, sid) is None


def test_private_notes_on_a_local_shared_kb_go_to_the_sqlite_overlay_and_a_personal_kb_has_none(skb, run, tmp_path):
    sid = group(run)
    say_as(skb, sid, ADA, "Triage bots could cut review latency.")
    users = {"u": ADA}
    app = web.build_app(skb, "tok", user=lambda request: users["u"])
    c = TestClient(app, base_url="http://127.0.0.1", headers={"x-acadus-token": "tok"})
    assert c.put(f"{PREFIX}/sessions/{sid}/my-notes", json={"text": "ada-needle-5521"}).status_code == 200
    users["u"] = BEN
    assert c.put(f"{PREFIX}/sessions/{sid}/my-notes", json={"text": "ben-needle-6632"}).status_code == 200
    assert c.get(f"{PREFIX}/sessions/{sid}").json()["my_notes"] == "ben-needle-6632"
    users["u"] = ADA
    assert c.get(f"{PREFIX}/sessions/{sid}").json()["my_notes"] == "ada-needle-5521"
    users["u"] = None
    assert c.get(f"{PREFIX}/sessions/{sid}").json().get("my_notes") is None, "no person, no notes"
    r = c.put(f"{PREFIX}/sessions/{sid}/my-notes", json={"text": "x"})
    assert r.status_code == 400 and "shared" in r.json()["error"]
    # the CLI shows your own notes and nobody's else
    shown = run("ideation", "session", "show", sid, "--user", ADA)
    assert shown["my_notes"] == "ada-needle-5521" and "ben-needle" not in json.dumps(shown)
    from acadus_kb import personal
    assert personal.overlay_path(skb).exists()
    for rel, text in files_text(skb.root, skip=(".git/", ".acadus-kb/", "overlay/")).items():
        assert "needle" not in text, rel
    assert "overlay/" in (skb.root / ".gitignore").read_text(), "a shared KB never commits its overlay"
    assert subprocess.run(["git", "-C", str(skb.root), "ls-files", "overlay"], capture_output=True, text=True).stdout.strip() == ""


def test_a_personal_kb_offers_no_private_notes_on_a_session(ikb, run):
    sid = run("ideation", "session", "new", "--title", "Mine")["session"]
    c = local(ikb)
    r = c.put(f"{PREFIX}/sessions/{sid}/my-notes", json={"text": "x"})
    assert r.status_code == 400 and "session's own Notes are yours" in r.json()["error"]
    assert "my_notes" not in c.get(f"{PREFIX}/sessions/{sid}").json()
    assert "my_notes" not in tools.call(ikb, Ctx(user=ME), "get", {"id": sid})
    assert c.put(f"{PREFIX}/sessions/{sid}/notes", json={"text": "My own notes."}).status_code == 200


# A KB without ideation ---------------------------------------------------------------------------------------------

def test_a_kb_without_ideation_has_none_of_it(golden_kb):
    c = local(KB(golden_kb.root))
    for path in ("/sessions", "/sessions/session-20200101-aaaaaa"):
        assert c.get(f"{PREFIX}{path}").status_code == 404
    for path in ("/sessions/session-20200101-aaaaaa/recap", "/sessions/session-20200101-aaaaaa/close",
                 "/sessions/session-20200101-aaaaaa/reopen"):
        assert c.post(f"{PREFIX}{path}", json={}).status_code == 404
    assert c.put(f"{PREFIX}/sessions/session-20200101-aaaaaa/my-notes", json={"text": "x"}).status_code == 404
    assert "session_recap" not in tools.for_kb(KB(golden_kb.root))


# The page polls ---------------------------------------------------------------------------------------------------

def test_the_session_page_polls_every_15_seconds_and_keeps_what_is_typed():
    """The session view in a stubbed browser with fake timers (tests/group_poll_harness.js)."""
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    script = Path(__file__).parent / "group_poll_harness.js"
    page = Path(web.__file__).parent / "ideation" / "pages" / "ideation.js"
    res = subprocess.run([node, str(script), str(page)], capture_output=True, text=True)
    assert res.returncode == 0, res.stderr
    out = json.loads(res.stdout)
    typed = "half-typed thought that must survive"
    assert out["initial"]["turns"] == 1 and "disabled" not in out["initial"]["html"].split('<textarea name="text"')[1].split(">")[0]
    # any reload keeps the Say text and an unsaved My notes draft
    assert out["reload"] == {"say": True, "mine": True}
    # 14 seconds: nothing. 15: the light state is asked and the session is not fetched, since nothing moved
    assert out["before15"] == {"gets": 2, "states": 0} and out["quiet"] == {"gets": 2, "states": 1}     # 2: the page and the reload above
    # a teammate's turn moves the turn count: the session is fetched, drawn, and the box is untouched
    assert out["after15"]["gets"] == 3 and out["after15"]["states"] == 2
    thread = out["after15"]["thread"]
    assert "I doubt reviewers would trust a bot." in thread and "Triage bots could cut review latency." in thread
    assert "Reviewers distrust bots" in thread and out["after15"]["typed"] == typed
    assert out["after15"]["toasts"] == ["1 new turn from Ben"]
    # someone speaking: named, only the Say button disabled, a look every 3 seconds, and every 15 after two minutes of one turn
    assert "Ben is speaking" in out["speaking"]["controls"] and "Ben is speaking" in out["speaking"]["why"]
    assert out["speaking"]["textDisabled"] is False and out["speaking"]["sayDisabled"] is True and out["speaking"]["typed"] == typed
    assert out["busyPace"] == 3 and out["slowPace"] == 4
    # the turn ends: the recap is drawn apart, its citations link to the turns, the suggestion shows accepted, Say is enabled
    after = out["after"]
    assert 'class="ix-turn assistant recap"' in after["thread"] and 'class="ix-cite" href="#/x/ideation/session/session-20261019-aaaaaa?turn=1"' in after["thread"]
    assert 'data-turn="2"' in after["thread"] and "Open: trust." in after["thread"] and "accepted" in after["thread"]
    assert after["textDisabled"] is False and after["sayDisabled"] is False and after["typed"] == typed
    # a recap running names no one
    assert "A recap is being written" in out["recapRunning"] and "Ben" not in out["recapRunning"].split("<a ")[0]
    # closed by someone else: Say says why and the box still holds the text and stays open
    closed = out["closed"]
    assert closed["sayDisabled"] is True and closed["textDisabled"] is False and "is closed" in closed["why"] and closed["typed"] == typed
    assert "closed" in closed["meta"]
    # other errors slow the page down (3 looks in 100 seconds, not 6) and it recovers
    assert out["backoff"] <= 3 and out["recovered"] == {"sayDisabled": False}
    # a hidden page does not look; coming back to it does, at once
    assert out["hiddenLooks"] == 0 and out["visibleLooks"] == 1
    # a 404 ends the watch with the reason in the page; leaving the page ends it for good
    assert out["gone"] == {"why": "This session no longer exists.", "sayDisabled": True, "more": 0,
                           "toasts": ["This session no longer exists."]}
    assert out["afterLeaving"] == {"looks": 0, "timers": 0, "listeners": 0}


def test_the_page_script_is_valid_javascript():
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    page = Path(web.__file__).parent / "ideation" / "pages" / "ideation.js"
    assert subprocess.run([node, "--check", str(page)], capture_output=True, text=True).returncode == 0


# Review fixes ----------------------------------------------------------------------------------------------------

def test_a_shared_turn_never_sees_the_speakers_private_state(skb, run, use):
    from acadus_kb import personal
    from test_ideation_records import PAPER
    sid = group(run)
    state = personal.for_kb(skb, ADA)
    state.set_notes(sid, "ada-session-needle-4417")
    state.set_notes(PAPER, "ada-paper-needle-5528")
    state.mark(PAPER, "read")
    script = use(ChatScript([{"tools": [("get", {"id": sid}), ("get", {"id": PAPER})]}, {"text": "Noted."}], extract=items()))
    kb = harness(skb)
    res = run("ideation", "say", sid, SAID, "--user", ADA)
    assert res["status"] == "success", res
    seen = json.dumps(script.tool_results)
    assert script.tool_results and "needle" not in seen and "my_notes" not in seen and "personal_notes" not in seen
    assert '"reading"' not in seen or '"status": "read"' not in seen
    assert "needle" not in (kb.root / "sessions" / f"{sid}.md").read_text(encoding="utf-8")


def test_session_notes_go_to_the_overlay_when_a_kb_becomes_shared_and_come_back_byte_for_byte(ikb, run):
    from acadus_kb import personal
    sid = run("ideation", "session", "new", "--title", "Mine")["session"]
    say_as(ikb, sid, ME, "Triage bots could cut review latency.")
    from acadus_kb.ideation.cli import _write
    _write(ikb, "notes", lambda s: sessions.set_notes(s, sid, "my-own-session-needle-3301\n\n## a heading inside\n\nsecond."))
    path = ikb.root / "sessions" / f"{sid}.md"
    before = path.read_bytes()
    res = run("kind", "set", "shared", "--owner", ME)
    assert res["status"] == "success", res
    assert res["extensions"]["ideation"]["session_notes_moved"] == 1 and "notes" not in res["extensions"]["ideation"]
    shared = KB(ikb.root)
    assert "needle" not in path.read_text(encoding="utf-8"), "the record's Notes are emptied"
    assert personal.for_kb(shared, ME).get_notes(sid) == "\nmy-own-session-needle-3301\n\n## a heading inside\n\nsecond.\n"
    assert is_valid(shared)
    back = run("kind", "set", "personal", "--from-user", ME)
    assert back["status"] == "success", back
    assert path.read_bytes() == before, "restored byte for byte"
    assert back["extensions"]["ideation"]["session_notes_restored"] == 1
    assert back["notes_restored"] == 2, "the notes of papers only (the golden KB has two)"
    assert is_valid(KB(ikb.root))


def test_converting_to_personal_appends_a_persons_notes_under_a_line_saying_whose_they_were(skb, run):
    from acadus_kb import personal
    from acadus_kb.ideation import groups
    from acadus_kb.ideation.cli import _write
    sid = group(run)
    say_as(skb, sid, ADA, "Triage bots could cut review latency.")
    _write(skb, "notes", lambda s: sessions.set_notes(s, sid, "the group's own notes"))
    groups.set_my_notes(skb, sid, ME, "me-private-needle-9911")
    groups.set_my_notes(skb, sid, BEN, "ben-private-needle-2200")
    res = run("kind", "set", "personal", "--from-user", ME)
    assert res["status"] == "success", res
    assert res["extensions"]["ideation"]["session_notes_restored"] == 1
    assert res["notes_restored"] == 2, "a session's note is not a paper's"
    text = (skb.root / "sessions" / f"{sid}.md").read_text(encoding="utf-8")
    assert "the group's own notes" in text and "me-private-needle-9911" in text
    assert f"*Private notes of {ME}, kept before this knowledge base became personal:*" in text
    assert text.index("the group's own notes") < text.index("me-private-needle-9911")
    assert "ben-private-needle-2200" not in text, "another person's notes are not the owner's"
    assert personal.SqliteOverlayBackend(personal.overlay_path(KB(skb.root))).get_notes(BEN, sid) == "ben-private-needle-2200"
    assert is_valid(KB(skb.root))


def test_a_light_state_route_and_a_full_get_that_reads_each_thing_once(skb, run, monkeypatch):
    from acadus_kb import proposals as proposals_mod
    from acadus_kb.ideation import ops
    sid = group(run)
    say_as(skb, sid, ADA, "Triage bots could cut review latency.")
    pids = [file_suggest(skb, f"Idea {i}", session=sid, turns=[1], statement=f"Statement number {i} of the triage.") for i in range(4)]
    c = local(skb)
    st = c.get(f"{PREFIX}/sessions/{sid}/state").json()
    assert set(st) == {"id", "turns", "closed", "in_progress", "digest"} and st["turns"] == 1 and st["closed"] is False
    assert c.get(f"{PREFIX}/sessions/{sid}/state").json() == st, "nothing moved: the same answer"
    full = c.get(f"{PREFIX}/sessions/{sid}").json()
    assert full["digest"] == st["digest"], "the whole session and the state route fingerprint the same things"
    # the digest moves with a suggestion's state, a turn, and closing
    assert run("ideation", "drop", pids[0], "--user", ADA)["status"] == "success"
    after_drop = c.get(f"{PREFIX}/sessions/{sid}/state").json()["digest"]
    assert after_drop != st["digest"]
    say_as(skb, sid, BEN, "I would try it on one team.")
    moved = c.get(f"{PREFIX}/sessions/{sid}/state").json()
    assert moved["turns"] == 2 and moved["digest"] != after_drop
    run("ideation", "session", "close", sid)
    assert c.get(f"{PREFIX}/sessions/{sid}/state").json()["closed"] is True
    assert c.get(f"{PREFIX}/sessions/session-20200101-aaaaaa/state").status_code == 400
    # the whole session: the session is read once, each suggestion's proposal once, and no idea file at all
    counts = {"load": 0, "find": 0, "idea": 0}
    real_load, real_find, real_idea = sessions.load, proposals_mod.find, ops.load

    def counting(name, fn):
        def wrapper(*a, **k):
            counts[name] += 1
            return fn(*a, **k)
        return wrapper
    monkeypatch.setattr(sessions, "load", counting("load", real_load))
    monkeypatch.setattr(proposals_mod, "find", counting("find", real_find))
    monkeypatch.setattr(ops, "load", counting("idea", real_idea))
    assert len(c.get(f"{PREFIX}/sessions/{sid}").json()["suggestions"]) == 4
    assert counts["load"] == 0 and counts["find"] == 4 and counts["idea"] == 0, counts


def test_a_recap_in_progress_names_no_one(skb, run):
    sid = group(run)
    with converse.TurnLock(skb, sid, ADA, "recap"):
        assert converse.turn_state(skb, sid)["by"] is None and converse.turn_state(skb, sid)["what"] == "recap"
        got = local(skb).get(f"{PREFIX}/sessions/{sid}").json()["in_progress"]
        assert got["by"] is None and got["what"] == "recap" and got["since"]
    with converse.TurnLock(skb, sid, ADA):
        assert converse.turn_state(skb, sid)["by"] == ADA


def test_closing_waits_for_a_running_turn_and_a_turn_after_it_is_refused(skb, run, use):
    started, release = threading.Event(), threading.Event()

    def reply():
        started.set()
        assert release.wait(30)
        return {"text": "Noted."}
    use(ChatScript([reply], extract=items()))
    kb = harness(skb)
    sid = group(run)
    out = {}
    turn = threading.Thread(target=lambda: out.update(turn=converse.turn(kb, sid, SAID, ADA)))
    turn.start()
    assert started.wait(30)
    closing = threading.Thread(target=lambda: out.update(closed=run_close(kb, sid)))
    closing.start()
    closing.join(1.5)
    assert closing.is_alive() and record(KB(kb.root), sid).get("status") is None, "the close waits for the turn that is running"
    release.set()
    turn.join(30)
    closing.join(30)
    assert out["turn"]["status"] == "success" and out["closed"]["changed"] is True
    assert [t["n"] for t in record(KB(kb.root), sid)["turns"]] == [1, 2] and record(KB(kb.root), sid)["status"] == "closed"
    assert converse.turn(kb, sid, "Too late.", ADA)["status"] == "failure"
    with converse.TurnLock(kb, sid, ADA):
        with pytest.raises(converse.TurnBusy):
            with converse.exclusive(kb, sid, BEN, wait_s=0.3):
                pass


def run_close(kb, sid):
    from acadus_kb.ideation.cli import _write
    with converse.exclusive(kb, sid, ADA):
        return _write(kb, "session closed", lambda s: sessions.set_status(s, sid, "closed"))


def test_recap_settings_are_parsed_like_the_turns_and_a_bad_value_names_its_key(skb, run, use):
    from acadus_kb.kb import KBError
    script = use(recap_script())
    kb = harness(skb)
    sid = group(run)
    talk(kb, sid, [(ADA, "Triage bots could cut review latency.")])
    for key, bad in (("recap_budget_usd", "cheap"), ("recap_budget_usd", -1), ("context_turns", "many")):
        kb.config.set(f"ideation.{key}", bad)
        with pytest.raises(KBError, match=rf"\[ideation\] {key}"):
            recap.settings(kb)
        res = recap.recap(kb, sid, ADA)
        assert res["status"] == "failure" and key in res["error"]
        kb.config.set(f"ideation.{key}", 0.1 if key == "recap_budget_usd" else 20)
    kb.config.set("ideation.recap_budget_usd", "0.2")           # a number in a string is a number, as for a turn
    assert recap.settings(kb)["budget"] == 0.2 and script.calls == []


def test_recap_citations_keep_only_the_turns_the_model_was_shown_and_split_combined_ones(skb, run, use):
    script = use(recap_script("Two things [[turn:9, 10]] and an old one [[turn:2]], a mix [[turn:8; 99, x]], none [[turn:3]]."))
    kb = harness(skb)
    kb.config.set("ideation.context_turns", 3)
    sid = group(run)
    talk(kb, sid, [(ADA if i % 2 else BEN, f"Point number {i}.") for i in range(1, 11)])
    res = recap.recap(kb, sid, ADA)
    assert [t["n"] for t in script.calls[0]["user"]["turns"]] == [8, 9, 10]
    assert res["text"] == "Two things [[turn:9]] [[turn:10]] and an old one, a mix [[turn:8]], none."
    assert res["cited"] == [9, 10, 8] and res["dropped_citations"] == ["[[turn:2]]", "[[turn:99]]", "[[turn:x]]", "[[turn:3]]"]
    assert recap.clean_citations("a [[turn:1,2]] b", {1, 2}) == ("a [[turn:1]] [[turn:2]] b", [1, 2], [])


def test_a_transcript_session_is_closed_by_its_publisher_recapped_and_guarded_like_any_other(skb, run, use):
    from acadus_kb.ideation.cli import _write

    def build(s):
        fm = sessions.create(s, title="Planning meeting", who=ADA, kind="transcript")
        sid = fm["session_id"]
        turns = [{"n": i, "speaker": who, "text": text, "at": "2026-10-19T09:00:00Z"} for i, (who, text) in enumerate((
            ("external-1", "We should look at the review queue."), (BEN, "Agreed, starting with bots."), ("unknown", "Muffled.")), 1)]
        sessions.put(s, {**fm, "turns": turns, "participants": [{"id": ADA}, {"id": BEN}],
                         "consent": {"by": CAT, "at": "2026-10-19T10:00:00Z"},
                         "source": {"format": "txt", "imported_at": "2026-10-19T08:00:00Z", "imported_by": ADA,
                                    "redactions": 0, "dropped_turns": 0}})
        return {"sid": sid}
    sid = _write(skb, "transcript", build)["sid"]
    assert sharing.may(skb, CAT, "contributor", "close", session=sid)[0] is True, "its publisher"
    assert sharing.may(skb, ADA, "contributor", "close", session=sid)[0] is True, "its creator"
    assert sharing.may(skb, BEN, "contributor", "close", session=sid)[0] is True, "the first named speaker (external-1 is not one)"
    assert sharing.may(skb, "dee@example.org", "contributor", "close", session=sid)[0] is False
    assert sharing.may(skb, "external-1", "contributor", "close", session=sid)[0] is False, "an unnamed speaker never counts"
    assert sharing.may(skb, "dee@example.org", "maintainer", "close", session=sid)[0] is True
    script = use(recap_script("The meeting looked at the queue [[turn:1]] and bots [[turn:2]]."))
    kb = harness(skb)
    res = recap.recap(kb, sid, CAT)
    assert res["status"] == "success" and res["cited"] == [1, 2]
    assert [t["speaker"] for t in script.calls[0]["user"]["turns"]] == ["external-1", BEN, "unknown"]
    assert run("ideation", "session", "close", sid, "--user", CAT)["closed"] is True
    assert recap.recap(kb, sid, CAT)["status"] == "failure"
    assert converse.turn(kb, sid, "More?", CAT)["status"] == "failure"
    assert is_valid(KB(kb.root))


def test_a_paid_tool_over_hosted_mcp_runs_under_the_servers_provider_ceilings_and_slots(gorg, monkeypatch):
    from acadus_kb import extensions
    seen = {}

    def probe(kb, session, text, user, **kw):
        seen.update(forced=extensions.server_forced(kb), base_url=kb.config.get("provider.base_url"),
                    headers=kb.config.get("provider.extra_headers"), budget=extensions.capped_budget(kb, 50.0),
                    key_env=kb.config.get("provider.api_key_env"))
        return {"status": "success", "reply": "ok"}
    monkeypatch.setattr(converse, "turn", probe)
    # the KB's own configuration names another endpoint, headers, and key variable: none of it may reach a call
    from acadus_kb.server import hosting
    root = hosting.kb_folder(gorg.cfg, "hall")
    cfg = root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace("[provider]\n", '[provider]\nbase_url = "http://attacker.invalid/v1"\napi_key_env = "ATTACKER_KEY"\n'
                                           'extra_headers = { "x-leak" = "1" }\n', 1))
    url = "/kb/hall/mcp"
    out = mcp_tool(gorg, CAROL, url, "session_say", {"session": "session-20261019-aaaaaa", "text": "hi"})
    assert out["status"] == "success"
    assert seen["forced"] is True and seen["base_url"] == "http://127.0.0.1:9" and seen["budget"] == 0.2
    assert "x-leak" not in json.dumps(seen["headers"] or {}) and seen["key_env"] != "ATTACKER_KEY"
    # a call takes a slot of jobs.max_concurrent_asks and needs the server's model key
    slots = gorg.srv.ask_slots
    taken = 0
    while slots.acquire(blocking=False):
        taken += 1
    try:
        res = mcp_call(gorg, CAROL, url, "session_say", {"session": "session-20261019-aaaaaa", "text": "hi"})
        assert res.get("isError") and "max_concurrent_asks" in res["content"][0]["text"]
    finally:
        for _ in range(taken):
            slots.release()
    monkeypatch.delenv("ACADUS_MODEL_KEY")
    res = mcp_call(gorg, CAROL, url, "session_say", {"session": "session-20261019-aaaaaa", "text": "hi"})
    assert res.get("isError") and "model key" in res["content"][0]["text"]
    # a plan of a paid tool calls no model: it needs neither the key nor a slot
    plan = mcp_tool(gorg, CAROL, url, "session_recap", {"session": "session-20261019-aaaaaa", "plan": True})
    assert plan["status"] == "failure" and "model key" not in json.dumps(plan)
    plan = mcp_tool(gorg, CAROL, url, "transcript_extract", {"session": "session-20261019-aaaaaa", "plan": True})
    assert "model key" not in json.dumps(plan)
    # a free tool is not gated
    assert not mcp_call(gorg, CAROL, url, "search", {"query": "trust"}).get("isError")


def test_a_reply_with_no_user_starts_an_mcp_server_that_carries_no_identity(skb, run, monkeypatch):
    """The CLI engines start `serve mcp` for the reply. With no user it is started with `--no-user`, so ACADUS_USER (the
    environment's identity) never reaches it, and a `get` on a session through it returns no private notes."""
    import argparse
    from acadus_kb import ask, cli
    monkeypatch.setenv("ACADUS_USER", ME)
    for anonymous, want in ((True, ["--no-user"]), (False, [])):
        _, args = ask._mcp_command(skb, None, (), anonymous)
        assert [a for a in args if a in ("--user", "--no-user")] == want
        assert ME not in args
    assert "--user" in ask._mcp_command(skb, ADA, (), True)[1] and "--no-user" not in ask._mcp_command(skb, ADA, (), True)[1]
    work = skb.root / ".acadus-kb" / "w"
    work.mkdir(parents=True, exist_ok=True)
    ask.ask_args(skb, "q", str(work), None, (), anonymous=True)
    server = json.loads((work / "mcp.json").read_text())["mcpServers"]["acadus-kb"]
    assert "--no-user" in server["args"] and ME not in json.dumps(server)
    codex = " ".join(ask.codex_ask_args(skb, "q", str(work), None, (), anonymous=True))
    assert "--no-user" in codex and ME not in codex
    # the server it starts: `--no-user` disables the fallback to the environment
    ns = argparse.Namespace(user=None, no_user=True)
    assert cli._user(ns) is None
    assert cli._user(argparse.Namespace(user=None, no_user=False)) == ME
    started = {}
    import acadus_kb.mcp_server as mcp_server
    monkeypatch.setattr(mcp_server, "serve", lambda kb, user=None, layers=(), read_only=False: started.update(user=user))
    assert cli.main(["--kb", str(skb.root), "serve", "mcp", "--no-user"]) == 0
    assert started == {"user": None}
    # and the reply itself passes `anonymous` whenever it has no reader
    seen = {}
    monkeypatch.setattr(ask, "run", lambda *a, **k: seen.update(k) or None)
    converse._reply(skb, type("L", (), {"call": lambda self, *a, **k: None})(), {"session_id": "s"}, [], {"n": 1, "speaker": ADA, "text": "hi"},
                    ADA, converse.settings(skb), lambda ev: None, "contributor")
    assert seen.get("anonymous") is True and seen.get("user") is None
    # `get` on a session through a server with no user returns none of anyone's private notes, ACADUS_USER or not
    from acadus_kb.ideation import groups
    sid = group(run)
    groups.set_my_notes(skb, sid, ME, "my-private-needle-4242")
    got = tools.call(skb, Ctx(user=None, role=None), "get", {"id": sid})
    assert "my_notes" not in got and "needle" not in json.dumps(got, default=str)


def test_a_malformed_ask_key_fails_naming_the_key_and_the_kb(gorg):
    from acadus_kb.server import hosting
    gorg.cfg.limit_ask_max_turns = 5
    root = hosting.kb_folder(gorg.cfg, "hall")
    cfg = root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[web]\nask_max_turns = "lots"\n')
    # the function HostedEnv and the hosted MCP server both call
    from acadus_kb.kb import KB, KBError
    with pytest.raises(KBError, match=r"web\.ask_max_turns must be a number.*'hall'"):
        from acadus_kb.server.kbweb import force_provider
        force_provider(gorg.cfg, KB(root))
