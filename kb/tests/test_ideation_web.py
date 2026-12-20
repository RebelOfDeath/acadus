"""The ideation page's JSON routes and the turn stream (src/acadus_kb/ideation/webapi.py), through the local app and
through the org server. No test reaches a model: `say` runs the real Ask harness against `ChatScript`."""
import json

import pytest
from server_support import build_org, make_cfg
from starlette.testclient import TestClient
from test_ideation_conversation import REPLY, SAID, ChatScript, full_script, harness, items
from test_ideation_records import CLAIM, ME, QUOTE, frontmatter
from test_server_web import BOB, CAROL, DAVE, ERIN, hosted_org, stream as read_stream

from acadus_kb import providers, web
from acadus_kb.ideation import converse
from acadus_kb.kb import KB
from acadus_kb.providers import ProviderError

PREFIX = "/api/x/ideation"
STATEMENT = "Visible uncertainty improves trust calibration."


@pytest.fixture
def ikb(golden_kb, run, monkeypatch):
    """The golden KB (six papers) with ideation enabled, acting as ME."""
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


@pytest.fixture
def use(monkeypatch):
    def install(script):
        monkeypatch.setattr(providers, "get_provider", lambda kb: script)
        return script
    return install


def local(kb):
    return TestClient(web.build_app(kb, "tok"), base_url="http://127.0.0.1", headers={"x-acadus-token": "tok"})


def events_of(client, stream_id, base=""):
    out, kind = [], None
    for line in client.get(f"{base}/api/stream/{stream_id}").text.splitlines():
        if line.startswith("event:"):
            kind = line[6:].strip()
        elif line.startswith("data:") and kind != "end":
            out.append(json.loads(line[5:]))
        elif not line.strip():
            kind = None
    return out


def make_idea(c, base="", **more):
    r = c.post(f"{base}{PREFIX}/ideas", json={"type": "hypothesis", "title": "Trust calibration probe", "statement": STATEMENT, **more})
    assert r.status_code == 200, r.text
    return r.json()["idea"]["id"]


# Reading and writing ideas ----------------------------------------------------------------------------------

def test_an_idea_is_created_read_edited_and_filtered_through_the_routes(ikb):
    c = local(ikb)
    iid = make_idea(c)
    assert c.get(f"{PREFIX}/ideas").json()["ideas"][0]["id"] == iid
    got = c.get(f"{PREFIX}/ideas/{iid}").json()
    assert got["grounded"] is False and got["note"] == "No grounding yet." and got["grounding"] == [] and "markdown" not in got
    assert got["current"]["version"] == 1 and [a["id"] for a in got["frontmatter"]["authors"]] == [ME]
    assert [i["id"] for i in c.get(f"{PREFIX}/ideas?type=question").json()["ideas"]] == []
    assert [i["id"] for i in c.get(f"{PREFIX}/ideas?status=draft&author={ME}").json()["ideas"]] == [iid]
    # a title edit keeps the version, a statement edit moves it, and the answer says which
    r = c.put(f"{PREFIX}/ideas/{iid}", json={"title": "A better title"}).json()
    assert r["changed"] and r["version_moved"] is False and r["idea"]["version"] == 1
    r = c.put(f"{PREFIX}/ideas/{iid}", json={"statement": "Visible uncertainty hurts trust calibration."}).json()
    assert r["version_moved"] is True and r["previous_version"] == 1 and r["idea"]["version"] == 2
    got = c.get(f"{PREFIX}/ideas/{iid}").json()
    assert [v["version"] for v in got["versions"]] == [1] and got["versions"][0]["statement"] == STATEMENT
    assert c.put(f"{PREFIX}/ideas/{iid}", json={}).status_code == 400
    assert c.put(f"{PREFIX}/ideas/{iid}/status", json={"status": "active"}).json()["previous"] == "draft"
    bad = c.put(f"{PREFIX}/ideas/{iid}/status", json={"status": "nope"})
    assert bad.status_code == 400 and "status must be one of" in bad.json()["error"]
    assert c.get(f"{PREFIX}/ideas/idea-nothing-aaaaaa").status_code == 400


def test_ground_unground_link_fork_and_notes(ikb):
    c = local(ikb)
    iid = make_idea(c)
    body = {"target": CLAIM, "relation": "supports", "evidence": QUOTE}
    r = c.post(f"{PREFIX}/ideas/{iid}/ground", json=body).json()
    assert r["status"] == "success" and r["changed"] is True
    got = c.get(f"{PREFIX}/ideas/{iid}").json()
    assert got["grounded"] and got["grounding"][0]["target"] == CLAIM and got["grounding"][0]["accepted_by"] == ME
    assert c.get(f"{PREFIX}/ideas").json()["ideas"][0]["accepted_grounding"] == 1
    assert c.post(f"{PREFIX}/ideas/{iid}/ground", json={**body, "evidence": "A quote the claim does not hold at all."}).status_code == 400
    again = c.post(f"{PREFIX}/ideas/{iid}/ground", json={**body, "relation": "supports", "evidence": QUOTE.upper(), "replace": True})
    assert again.status_code == 200
    assert c.post(f"{PREFIX}/ideas/{iid}/unground", json={"target": CLAIM}).json()["removed"] == 1
    assert c.post(f"{PREFIX}/ideas/{iid}/unground", json={"target": CLAIM}).status_code == 400
    fork = c.post(f"{PREFIX}/ideas/{iid}/fork", json={"title": "A fork"}).json()
    assert fork["derived_from"] == {"idea": iid, "version": 1}
    other = fork["idea"]["id"]
    link = c.post(f"{PREFIX}/ideas/{iid}/link", json={"target": other, "relation": "refines"}).json()
    assert link["links"] == [{"idea": other, "relation": "refines"}]
    assert c.post(f"{PREFIX}/ideas/{iid}/link", json={"target": "idea-x-aaaaaa", "relation": "refines"}).status_code == 400
    assert c.post(f"{PREFIX}/ideas/{iid}/link", json={"target": other, "relation": "refines", "remove": True}).json()["links"] == []
    notes = "First line.\n\n## A heading inside my notes\n\nSecond."
    assert c.put(f"{PREFIX}/ideas/{iid}/notes", json={"text": notes}).json()["changed"] is True
    assert c.get(f"{PREFIX}/ideas/{iid}").json()["sections"]["Notes"].strip() == notes
    assert frontmatter(ikb, iid)["version"] == 1
    assert c.put(f"{PREFIX}/ideas/{iid}/notes", json={"text": ""}).status_code == 200
    assert c.get(f"{PREFIX}/ideas/{iid}").json()["sections"]["Notes"].strip() == ""
    assert c.put(f"{PREFIX}/ideas/{iid}/notes", json={}).status_code == 400


# Sessions, the turn stream, and suggestions ------------------------------------------------------------------

def test_a_turn_streams_the_reply_then_ends_with_the_ideation_event(ikb, run, use):
    use(full_script())
    kb = harness(ikb)
    c = local(kb)
    sid = c.post(f"{PREFIX}/sessions", json={"title": "Review thoughts"}).json()["session"]
    assert c.get(f"{PREFIX}/sessions").json()["sessions"][0]["id"] == sid
    started = c.post(f"{PREFIX}/sessions/{sid}/say", json={"text": SAID})
    assert started.status_code == 200, started.text
    events = events_of(c, started.json()["id"])
    types = [e["type"] for e in events]
    assert "tool_use" in types and "tool_result" in types and "text" in types and "reply_result" in types
    assert types[-1] == "ideation" and types.count("ideation") == 1 and "result" not in types and "error" not in types
    last = events[-1]
    assert last["status"] == "success" and last["reply"]["text"] == REPLY and last["cost_usd"] > 0
    assert [s["label"] for s in last["suggested"]] and [d["what"] for d in last["dropped"]]
    # the session as the page reads it: turns, suggestions under their turn, and why parts were dropped
    got = c.get(f"{PREFIX}/sessions/{sid}").json()
    assert [t["n"] for t in got["turns"]] == [1, 2] and got["in_progress"] is False and got["shared"] is False
    assert len(got["suggestions"]) == len(last["suggested"])
    assert all(s["status"] == "open" and s["turns"] == [1] and s["patch"]["title"] for s in got["suggestions"])
    record = got["turn_records"]["1"]
    assert record["dropped"] == last["dropped"] and record["cost_usd"] == last["cost_usd"]
    # open suggestions, accept with edits, drop
    open_ = c.get(f"{PREFIX}/suggestions").json()["suggestions"]
    assert {s["id"] for s in open_} == {s["proposal"] for s in last["suggested"]}
    first, second = open_[0]["id"], open_[1]["id"]
    done = c.post(f"{PREFIX}/suggestions/{first}/accept", json={"label": "Edited label", "type": "question", "statement": "Is it so?"})
    assert done.status_code == 200, done.text
    iid = done.json()["applied"]["idea"]
    assert c.get(f"{PREFIX}/ideas/{iid}").json()["frontmatter"]["title"] == "Edited label"
    assert c.get(f"{PREFIX}/ideas/{iid}").json()["source_sessions"] == {sid: "Review thoughts"}
    assert c.post(f"{PREFIX}/suggestions/{second}/drop", json={"note": "no"}).json()["status"] == "success"
    assert c.post(f"{PREFIX}/suggestions/{second}/drop", json={}).status_code == 400
    states = {s["proposal"]: s["status"] for s in c.get(f"{PREFIX}/sessions/{sid}").json()["suggestions"]}
    assert states[first] == "accepted" and states[second] == "dropped"
    assert c.post(f"{PREFIX}/suggestions/{first}/accept", json={}).status_code == 400
    # session notes
    assert c.put(f"{PREFIX}/sessions/{sid}/notes", json={"text": "My notes."}).json()["changed"] is True
    assert c.get(f"{PREFIX}/sessions/{sid}").json()["sections"]["Notes"].strip() == "My notes."
    assert [t["n"] for t in c.get(f"{PREFIX}/sessions/{sid}").json()["turns"]] == [1, 2]


def test_a_turn_that_cannot_start_is_a_400_and_a_failed_reply_still_ends_the_stream(ikb, use):
    use(ChatScript([ProviderError("boom")], extract=items()))
    c = local(harness(ikb))
    sid = c.post(f"{PREFIX}/sessions", json={"title": "x"}).json()["session"]
    assert c.post(f"{PREFIX}/sessions/{sid}/say", json={"text": "  "}).status_code == 400
    assert c.post(f"{PREFIX}/sessions/{sid}/say", json={}).status_code == 400
    assert c.post(f"{PREFIX}/sessions/session-20200101-aaaaaa/say", json={"text": "hi"}).status_code == 400
    r = c.post(f"{PREFIX}/sessions/{sid}/say", json={"text": SAID})
    events = events_of(c, r.json()["id"])
    assert events[-1]["type"] == "ideation" and events[-1]["status"] == "failure" and "boom" in events[-1]["error"]
    assert "reply_error" in [e["type"] for e in events]
    assert [t["n"] for t in c.get(f"{PREFIX}/sessions/{sid}").json()["turns"]] == [1]       # the person's turn is kept


def test_a_second_turn_while_one_runs_is_refused(ikb, use):
    use(ChatScript([{"text": "ok"}], extract=items()))
    kb = harness(ikb)
    c = local(kb)
    sid = c.post(f"{PREFIX}/sessions", json={"title": "x"}).json()["session"]
    with converse.TurnLock(kb, sid):
        busy = c.get(f"{PREFIX}/sessions/{sid}").json()["in_progress"]
        assert busy["by"] is None and busy["since"] and busy["what"] == "turn"
        r = c.post(f"{PREFIX}/sessions/{sid}/say", json={"text": SAID})
        assert r.status_code == 400 and "already in progress" in r.json()["error"]


def test_the_routes_are_absent_without_ideation(golden_kb):
    c = local(golden_kb)
    assert c.get(f"{PREFIX}/ideas").status_code == 404
    assert c.get("/x/ideation/ideation.js").status_code == 404
    assert "ideation.js" not in c.get("/").text


def test_the_local_routes_need_the_token(ikb):
    assert TestClient(web.build_app(ikb, "tok"), base_url="http://127.0.0.1").get(f"{PREFIX}/ideas").status_code == 401


def test_the_page_loads_the_script_and_serves_it_where_ideation_is_on(ikb):
    c = local(ikb)
    assert 'src="x/ideation/ideation.js"' in c.get("/").text
    js = c.get("/x/ideation/ideation.js")
    assert js.status_code == 200 and "AcadusExt.register" in js.text
    assert c.get("/x/ideation/ideation.css").status_code == 200


# The org server --------------------------------------------------------------------------------------------

@pytest.fixture
def hx(org, golden_kb, run, monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    monkeypatch.delenv("ACADUS_USER")
    return hosted_org(org, golden_kb)


B = "/kb/hall"


def test_roles_on_the_server_reader_reads_contributor_writes(hx):
    reader, contrib = hx.as_user(BOB), hx.as_user(CAROL)
    assert reader.get(f"{B}{PREFIX}/ideas").json()["ideas"] == []
    assert reader.post(f"{B}{PREFIX}/ideas", json={"type": "idea", "title": "t", "statement": "s"}).status_code == 403
    iid = make_idea(contrib, B)
    got = reader.get(f"{B}{PREFIX}/ideas/{iid}").json()
    assert [a["id"] for a in got["frontmatter"]["authors"]] == [CAROL], "the acting person is the signed-in one"
    for method, path, body in (("put", f"/ideas/{iid}", {"title": "x"}), ("put", f"/ideas/{iid}/status", {"status": "active"}),
                               ("post", f"/ideas/{iid}/ground", {}), ("post", f"/ideas/{iid}/unground", {}),
                               ("post", f"/ideas/{iid}/link", {}), ("post", f"/ideas/{iid}/fork", {}),
                               ("put", f"/ideas/{iid}/notes", {"text": "x"}), ("post", "/sessions", {}),
                               ("post", "/sessions/session-20200101-aaaaaa/say", {"text": "x"}),
                               ("put", "/sessions/session-20200101-aaaaaa/notes", {"text": "x"}),
                               ("post", "/suggestions/x/accept", {}), ("post", "/suggestions/x/drop", {})):
        assert getattr(reader, method)(f"{B}{PREFIX}{path}", json=body).status_code == 403, path
    assert reader.get(f"{B}{PREFIX}/sessions").status_code == 200 and reader.get(f"{B}{PREFIX}/suggestions").status_code == 200
    assert hx.as_user(ERIN).get(f"{B}{PREFIX}/ideas").status_code == 404
    assert hx.as_user(CAROL, read_only=True).post(f"{B}{PREFIX}/ideas", json={}).status_code == 403
    # the change was committed by the server, as every in-process write is
    from server_support import git
    assert "ideas/" in git(hx.folder("hall"), "show", "--stat", "HEAD")
    audit = [a for a in hx.admin.list_audit() if a["action"] == "ext.write"]
    assert audit and audit[0]["actor"] == CAROL and "statement" not in json.dumps(audit)


def test_a_kb_without_ideation_answers_404_and_cookie_writes_need_the_csrf_token(hx):
    hx.admin.add_grant("test", "other", "user", CAROL, "contributor")
    assert hx.as_user(CAROL).get(f"/kb/other{PREFIX}/ideas").status_code == 404
    assert hx.as_user(CAROL).post(f"/kb/other{PREFIX}/ideas", json={"type": "idea", "title": "t", "statement": "s"}).status_code == 404
    from server_support import TOKEN
    c = hx.client()
    assert c.post("/auth/login", data={"token": TOKEN, "next": "/"}).status_code == 303
    csrf = c.get("/api/me").json()["csrf_token"]
    body = {"type": "idea", "title": "t", "statement": "s"}
    assert c.post(f"{B}{PREFIX}/ideas", json=body).status_code == 403
    assert c.post(f"{B}{PREFIX}/ideas", json=body, headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert c.post(f"{B}{PREFIX}/ideas", json=body, headers={"X-CSRF-Token": csrf}).status_code == 200
    assert c.get(f"{B}/x/ideation/ideation.js").status_code == 200


def test_the_server_page_loads_the_ideation_script_only_where_it_is_enabled(hx):
    hx.admin.add_grant("test", "other", "user", CAROL, "contributor")
    assert "x/ideation/ideation.js" in hx.as_user(BOB).get(f"{B}/").text
    assert "ideation.js" not in hx.as_user(CAROL).get("/kb/other/").text


def test_a_turn_on_the_server_streams_to_its_owner_only(tmp_path, db_url, server_env, golden_kb, run, use, monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    monkeypatch.delenv("ACADUS_USER")
    monkeypatch.setenv("ACADUS_MODEL_KEY", "server-model-key-123456")
    use(full_script())
    cfg = make_cfg(tmp_path, db_url, provider={"kind": "openai-compatible", "base_url": "http://127.0.0.1:9", "model_ask": "claude-opus-5-5"})
    o = hosted_org(build_org(cfg), golden_kb)
    try:
        carol, dave = o.as_user(CAROL), o.as_user(DAVE)
        sid = carol.post(f"{B}{PREFIX}/sessions", json={"title": "Shared thinking"}).json()
        assert sid["visibility"] == "visible to every reader of this knowledge base"
        sid = sid["session"]
        r = carol.post(f"{B}{PREFIX}/sessions/{sid}/say", json={"text": SAID})
        assert r.status_code == 200, r.text
        events = read_stream(carol, f"{B}/api/stream/{r.json()['id']}")
        assert events[-1]["type"] == "ideation" and events[-1]["status"] == "success" and events[-1]["suggested"]
        assert o.as_user(BOB).get(f"{B}/api/stream/{r.json()['id']}").status_code == 404
        assert dave.get(f"{B}/api/stream/{r.json()['id']}").status_code == 404, "not even a maintainer reads another person's turn"
        # every reader sees the session and its suggestions
        seen = o.as_user(BOB).get(f"{B}{PREFIX}/sessions/{sid}").json()
        assert seen["shared"] is True and [t["n"] for t in seen["turns"]] == [1, 2] and seen["suggestions"]
        assert frontmatter_of(o, sid)["turns"][0]["speaker"] == CAROL
        pid = seen["suggestions"][0]["proposal"]
        assert o.as_user(BOB).post(f"{B}{PREFIX}/suggestions/{pid}/accept", json={}).status_code == 403
        done = dave.post(f"{B}{PREFIX}/suggestions/{pid}/accept", json={})
        assert done.status_code == 200, done.text
        idea = o.as_user(BOB).get(f"{B}{PREFIX}/ideas/{done.json()['applied']['idea']}").json()
        # the acceptor, then the speaker of the cited turn
        assert [(a["id"], a["how"]) for a in idea["frontmatter"]["authors"]] == [(DAVE, "accepted"), (CAROL, "spoke")]
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def frontmatter_of(o, sid):
    from acadus_kb.markdown import split_doc
    return split_doc((o.folder("hall") / "sessions" / f"{sid}.md").read_text(encoding="utf-8"))[0]


def test_a_turn_on_the_server_needs_the_model_key(hx, monkeypatch):
    monkeypatch.delenv("ACADUS_MODEL_KEY", raising=False)
    sid = hx.as_user(CAROL).post(f"{B}{PREFIX}/sessions", json={"title": "x"}).json()["session"]
    r = hx.as_user(CAROL).post(f"{B}{PREFIX}/sessions/{sid}/say", json={"text": SAID})
    assert r.status_code == 400 and "ACADUS_MODEL_KEY" in r.json()["error"]


# Review fixes ---------------------------------------------------------------------------------------------

HOSTILE = 'x#"><button data-action="decide" data-outcome="approved" data-id="ZZZ">INJECTED</button>#c1'


def test_a_hostile_grounding_target_is_refused_at_filing(ikb):
    from acadus_kb import tools
    from acadus_kb.kb import KBError
    from acadus_kb.tools import Ctx, ToolError
    entry = {"target": HOSTILE, "relation": "supports", "evidence": "Review latency dropped by half when bots triaged."}
    for call in (lambda: tools.call(ikb, Ctx(), "propose", {"kind": "ideation-suggest", "rationale": "r",
                                                            "patch": {"type": "idea", "title": "t", "statement": "s", "grounding": [entry]}}),
                 lambda: tools.call(ikb, Ctx(), "propose", {"kind": "ideation-ground", "rationale": "r",
                                                            "patch": {"idea_id": "idea-a-aaaaaa", **entry}}),
                 lambda: tools.call(ikb, Ctx(), "idea_suggest", {"type": "idea", "label": "t", "statement": "s", "rationale": "r",
                                                                 "grounding": [entry]})):
        with pytest.raises((KBError, ToolError)):
            call()
    ok = {**entry, "target": CLAIM}
    assert tools.call(ikb, Ctx(), "propose", {"kind": "ideation-suggest", "rationale": "r", "patch": {
        "type": "idea", "title": "t", "statement": "s", "grounding": [{**ok, "evidence": QUOTE}]}})["status"] == "success"


def test_the_turn_lock_is_stale_after_a_restart_or_a_hung_turn(ikb):
    import os
    from datetime import datetime, timedelta, timezone
    kb = ikb
    lock = converse.TurnLock(kb, "session-20200101-aaaaaa")
    lock.path.parent.mkdir(parents=True, exist_ok=True)

    def write(**info):
        stamp = datetime.now(timezone.utc) - timedelta(seconds=info.pop("age", 0))
        lock.path.write_text(json.dumps({"pid": os.getpid(), "command": "x", "at": stamp.strftime("%Y-%m-%dT%H:%M:%SZ"), **info}))
        return lock._stale()
    assert write(token=converse.PROCESS_TOKEN) is False             # this process, this start: a turn in progress
    assert write(token="from-before-the-restart") is True            # the same pid by another start
    assert write(token=converse.PROCESS_TOKEN, age=3600) is True      # older than the time limit plus the margin
    lock.path.write_text(json.dumps({"pid": 2 ** 22 + 12345, "at": "2026-01-01T00:00:00Z"}))
    assert lock._stale() is True                                      # its process is gone
    assert converse.turn_in_progress(kb, "session-20200101-aaaaaa") is False
    lock.path.unlink()
    with lock:
        assert json.loads(lock.path.read_text())["token"] == converse.PROCESS_TOKEN


def test_the_ideas_list_marks_stale_grounding_on_every_row(ikb):
    c = local(ikb)
    iid = make_idea(c)
    other = make_idea(c, title="Another")
    assert c.post(f"{PREFIX}/ideas/{iid}/ground", json={"target": PAPER_ID, "relation": "extends",
                                                        "evidence": "The paper studies AI assistance for developers."}).status_code == 200
    rows = {r["id"]: r for r in c.get(f"{PREFIX}/ideas").json()["ideas"]}
    assert rows[iid]["stale"] is False and rows[other]["stale"] is False
    paper = ikb.root / "papers" / f"{PAPER_ID}.md"
    paper.write_text(paper.read_text().replace("The paper studies AI assistance for developers.", "The paper studies something else."))
    rows = {r["id"]: r for r in c.get(f"{PREFIX}/ideas").json()["ideas"]}
    assert rows[iid]["stale"] is True and rows[other]["stale"] is False


PAPER_ID = "lovelace2025targetreview-c5skct"


def test_start_run_refuses_reserved_meta_and_meta_cannot_override_the_item(ikb):
    from acadus_kb.kb import KBError
    from acadus_kb.web import Hub, LocalEnv
    env = LocalEnv(ikb, Hub())
    for key in ("id", "events", "done", "owner", "kb_id", "at"):
        with pytest.raises(KBError, match="cannot be passed"):
            env.start_run(None, "x", lambda emit: emit({"type": "done", "final": True}), **{key: "evil"})
    assert Hub().new("k", id="evil", events="evil", done="evil")["id"] != "evil"
    assert env.start_run(None, "x", lambda emit: emit({"type": "x", "final": True}), session="s")["id"]


def test_a_failed_turn_says_whether_the_persons_turn_was_stored_and_the_file_keeps_nothing_private(ikb, use):
    use(ChatScript([ProviderError("boom: secret provider text")], extract=items()))
    kb = harness(ikb)
    c = local(kb)
    sid = c.post(f"{PREFIX}/sessions", json={"title": "x"}).json()["session"]
    res = converse.turn(kb, sid, "  ")
    assert res["status"] == "failure" and res["stored"] is False
    assert converse.turn(kb, "session-20200101-aaaaaa", "hi")["stored"] is False
    r = c.post(f"{PREFIX}/sessions/{sid}/say", json={"text": SAID})
    last = events_of(c, r.json()["id"])[-1]
    assert last["status"] == "failure" and last["stored"] is True and "secret provider text" in last["error"]
    record = (kb.state / "ideation" / "turns" / f"{sid}.json").read_text()
    assert "secret provider text" not in record and "notes" not in record and "error" not in record
    assert set(json.loads(record)["1"]) == {"filed", "dropped", "cost_usd", "at"}


def test_notes_are_capped_like_the_core_notes_routes(ikb):
    from acadus_kb.web import NOTES_MAX
    c = local(ikb)
    iid = make_idea(c)
    sid = c.post(f"{PREFIX}/sessions", json={"title": "x"}).json()["session"]
    for path in (f"/ideas/{iid}/notes", f"/sessions/{sid}/notes"):
        r = c.put(f"{PREFIX}{path}", json={"text": "x" * (NOTES_MAX + 1)})
        assert r.status_code == 400 and str(NOTES_MAX) in r.json()["error"]
        assert c.put(f"{PREFIX}{path}", json={"text": "fine"}).status_code == 200


def test_a_hosted_turn_audits_the_model_and_cost_never_the_text(tmp_path, db_url, server_env, golden_kb, run, use, monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    monkeypatch.delenv("ACADUS_USER")
    monkeypatch.setenv("ACADUS_MODEL_KEY", "server-model-key-123456")
    use(full_script())
    cfg = make_cfg(tmp_path, db_url, provider={"kind": "openai-compatible", "base_url": "http://127.0.0.1:9", "model_ask": "claude-opus-5-5"})
    o = hosted_org(build_org(cfg), golden_kb)
    try:
        carol = o.as_user(CAROL)
        sid = carol.post(f"{B}{PREFIX}/sessions", json={"title": "t"}).json()["session"]
        r = carol.post(f"{B}{PREFIX}/sessions/{sid}/say", json={"text": SAID})
        read_stream(carol, f"{B}/api/stream/{r.json()['id']}")
        turns = [a for a in o.admin.list_audit() if a["action"] == "ext.write" and "turn in" in json.dumps(a)]
        assert turns, o.admin.list_audit()
        detail = json.dumps(turns[0])
        assert "claude-opus-5-5" in detail and "cost_usd" in detail and "triage pull requests" not in detail
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_an_idea_lists_its_results_and_one_result_is_readable(ikb, run, tmp_path):
    from test_ideation_provenance import add, export
    c = local(ikb)
    iid = make_idea(c)
    res = add(run, iid, export(tmp_path, idea=iid, version=1))
    assert res["status"] == "success", res
    rid = res["result"]["id"]
    got = c.get(f"{PREFIX}/ideas/{iid}").json()
    assert [(r["id"], r["outcome"], r["version"], r["runs"], r["orphaned"]) for r in got["results"]] == [(rid, "supports", 1, 1, False)]
    assert got["ref"] and "markdown" not in got
    one = c.get(f"{PREFIX}/results/{rid}").json()
    assert one["id"] == rid and one["orphaned"] is False and one["idea"]["id"] == iid and "markdown" not in one
    assert [r["id"] for r in c.get(f"{PREFIX}/results?idea={iid}").json()["results"]] == [rid]
    assert c.get(f"{PREFIX}/results/result-nothing-aaaaaa").status_code == 400
    traj = c.get(f"{PREFIX}/ideas/{iid}/trajectory")
    assert traj.status_code == 200, traj.text
    t = traj.json()
    assert t["idea"]["id"] == iid and [e["kind"] for e in t["events"]] == ["version", "result"] or "result" in {e["kind"] for e in t["events"]}
    assert [e["result"] for e in t["events"] if e["kind"] == "result"] == [rid] and t["total"] == len(t["events"])
    assert c.get(f"{PREFIX}/ideas/idea-nothing-aaaaaa/trajectory").status_code == 400
    # the page script draws the Results section from `results` (see tests/page_harness.js); the idea page itself needs a browser
    assert "ix-results" in c.get("/x/ideation/ideation.js").text
