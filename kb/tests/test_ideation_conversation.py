"""Ideation sessions, a turn of a conversation, the extraction as suggestions, and the re-check on new papers
(src/acadus_kb/ideation/converse.py, sessions.py, recheck.py).

No test reaches a model. The reply runs through the real Ask harness against `ChatScript`, a provider that plays
scripted tool-calling turns and answers structured calls from a callable; `providers.get_provider` is replaced by it."""
import asyncio
import json
import re
import sys
import threading

import pytest
from test_ask import configure
from test_ideation_records import CLAIM, ME, PAPER, QUOTE, rows, tool_names

from acadus_kb import ask, index, providers, tools, upstreams
from acadus_kb.ideation import converse, recheck, sessions
from acadus_kb.kb import KB, Lock, Store, load_run_logs
from acadus_kb.mcp_server import build_server
from acadus_kb.markdown import split_doc
from acadus_kb.pipeline import sync
from acadus_kb.proposals import open_proposals, resolved_proposals
from acadus_kb.providers import ChatTurn, Provider, ProviderError, ToolCall, Usage
from acadus_kb.tools import Ctx, ToolError
from acadus_kb.validate import Validator

SAID = "I think bots that triage pull requests cut review latency, and I assume reviewers trust the bots."
INVENTED = "Bots made every review slower for everyone in every team."


class ChatScript(Provider):
    """Scripted chat turns for the harness and a callable for structured calls. A turn is `{"text", "tools"}` where
    `tools` is a list of `(name, arguments)`, or a callable returning one. `cost` is what each reply turn bills."""
    name = "chat-script"
    supports_chat = True

    def __init__(self, turns=(), extract=None, cost: float = 0.01, call_cost: float = 0.01):
        self.turns = list(turns)
        self.extract = extract
        self.cost = cost
        self.call_cost = call_cost
        self.chats: list[dict] = []
        self.calls: list[dict] = []
        self.tool_results: list[str] = []

    def version(self):
        return "chat-script"

    def chat(self, messages, tools, model, effort, system=None, on_text=None, max_tokens=None):
        self.chats.append({"messages": list(messages), "tools": [t["name"] for t in tools], "system": system,
                           "model": model, "effort": effort})
        spec = self.turns.pop(0)
        if callable(spec):
            spec = spec()
        if isinstance(spec, Exception):
            raise spec
        calls = [ToolCall(f"t{len(self.chats)}-{i}", n, a) for i, (n, a) in enumerate(spec.get("tools") or [])]
        text = spec.get("text", "")
        if on_text and text:
            on_text(text)
        message = {"role": "assistant", "content": text,
                   "tool_calls": [{"id": c.id, "name": c.name, "arguments": c.arguments} for c in calls]}
        return ChatTurn(text, calls, "tool_use" if calls else "end", Usage(total_cost_usd=self.cost, provider=self.name), message)

    def tool_result_messages(self, results):
        self.tool_results += [r.content for r in results]
        return [{"role": "tool", "tool_call_id": r.call.id, "content": r.content} for r in results]

    def complete_structured(self, system_prompt, user_text, schema, model, effort, budget_usd, anchor):
        stage = (schema.get("$id") or "").replace(".schema.json", "")
        self.calls.append({"stage": stage, "user": json.loads(user_text), "model": model, "effort": effort, "budget": budget_usd})
        if self.extract is None:
            raise ProviderError("no scripted answer")
        import jsonschema
        out = self.extract(stage, json.loads(user_text))
        jsonschema.validate(out, schema)
        return out, Usage(total_cost_usd=self.call_cost, provider=self.name, session_id=f"cs-{len(self.calls)}")


@pytest.fixture
def ikb(golden_kb, run, monkeypatch):
    """The golden KB (six papers) with ideation enabled and ACADUS_USER set."""
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


@pytest.fixture
def use(monkeypatch):
    """Makes `get_provider` return the given script and the KB's engine the harness."""
    def install(script):
        monkeypatch.setattr(providers, "get_provider", lambda kb: script)
        return script
    return install


def harness(kb) -> KB:
    return configure(kb, kind="openai-compatible", base_url="http://127.0.0.1:9", retry_backoff_s=0)


def items(*specs):
    return lambda stage, pack: {"items": list(specs)}


def item(type="hypothesis", label="Bots cut review latency", statement="Triage bots cut review latency.", turns=(1,), grounding=()):
    return {"type": type, "label": label, "statement": statement, "turns": list(turns), "grounding": list(grounding)}


def ground(target=CLAIM, quote=QUOTE, relation="supports", layer="local", kind="claim"):
    return {"target": target, "layer": layer, "kind": kind, "relation": relation, "quote": quote}


def start(run, title="Review thoughts"):
    res = run("ideation", "session", "new", "--title", title)
    assert res["status"] == "success", res
    return res["session"]


def say(run, sid, text=SAID, *more):
    return run("ideation", "say", sid, text, *more)


def front(kb, sid):
    return split_doc((kb.root / "sessions" / f"{sid}.md").read_text(encoding="utf-8"))[0]


def validate(kb):
    return Validator(kb).run(Store(kb))


REPLY = f"Triage bots are supported by [[{CLAIM}]]. What would count as trust here?"


def full_script(**kw):
    return ChatScript([{"tools": [("search", {"query": "triage"}), ("get", {"id": CLAIM})]}, {"text": REPLY}],
                      extract=items(
                          item(grounding=[ground()]),
                          item("assumption", "Reviewers trust bots", "Reviewers trust the bots.", grounding=[ground(relation="contests", quote=INVENTED)]),
                          item("question", "Which teams", "Which teams benefit?", grounding=[ground(target="nobody2020nothing-aaaaaa#c1")]),
                          item("idea", "Cites the assistant", "Cites the reply.", turns=(2,)),
                          item("idea", "Cites a turn that is not there", "Nowhere.", turns=(9,)),
                      ), **kw)


# Sessions ----------------------------------------------------------------------------------

def test_a_session_is_a_record_with_a_rendered_transcript(ikb, run):
    sid = start(run)
    assert re.fullmatch(r"session-\d{8}-[a-z2-7]{6}", sid)
    fm = front(ikb, sid)
    assert fm["kind"] == "chat" and fm["participants"] == [{"id": ME}] and fm["turns"] == [] and fm["suggested"] == []
    text = (ikb.root / "sessions" / f"{sid}.md").read_text()
    assert "_No turns yet._" in text and text.rstrip().endswith("## Notes")
    assert validate(ikb) == []
    listed = run("ideation", "session", "list")["sessions"]
    assert [s["id"] for s in listed] == [sid] and listed[0]["turns"] == 0
    assert run("ideation", "session", "show", sid)["status"] == "success"
    assert run("get", sid)["kind"] == "session" if False else tools.call(ikb, Ctx(), "get", {"id": sid})["kind"] == "session"


def test_a_session_title_is_one_line_and_a_shared_kb_says_who_can_read_it(ikb, run, capsys):
    assert run("ideation", "session", "new", "--title", "two\nlines")["status"] == "failure"
    assert "visibility" not in run("ideation", "session", "new")
    run("kind", "set", "shared", "--owner", ME)
    res = run("ideation", "session", "new", "--title", "Shared one")
    assert res["visibility"] == "visible to every reader of this knowledge base"


def test_turns_are_append_only_numbered_from_one_and_suggested_only_grows(ikb, run, use):
    use(ChatScript([{"text": "ok"}], extract=items()))
    kb = harness(ikb)
    sid = start(run)
    assert say(run, sid, "First thought about trust.")["status"] == "success"
    path = kb.root / "sessions" / f"{sid}.md"
    original = path.read_text()
    fm = split_doc(original)[0]
    assert validate(kb) == []
    t1, t2 = fm["turns"]

    def gate(**changes):
        """A write of a correct render of `fm` with the changes, through the Store and the validation gate; the
        errors, or [] when it went in."""
        store = Store(KB(kb.root))
        sessions.put(store, {**split_doc(path.read_text())[0], **changes})
        res = store.commit(Validator(KB(kb.root)))
        return res["errors"] if res["status"] != "success" else []

    assert any("an earlier turn was changed" in e for e in gate(turns=[{**t1, "text": "Something else entirely."}, t2]))
    assert any("an earlier turn was changed" in e for e in gate(turns=[t1]))                           # a removed turn
    assert any("turn numbers must run 1 to 2" in e for e in gate(turns=[{**t1, "n": 2}, t2]))
    assert any("turn numbers must run" in e for e in gate(turns=[t1, {**t2, "n": 3}]))                 # a gap
    assert any("created_at cannot change" in e for e in gate(created_at="2020-01-01T00:00:00Z"))
    assert path.read_text() == original                                                                # nothing landed
    assert gate(suggested=["2026-10-19-ideation-suggest-aaaaaa"]) == []                                # growing is fine
    assert any("suggested only grows" in e for e in gate(suggested=[]))
    assert any("suggested only grows" in e for e in gate(suggested=["2026-10-19-ideation-suggest-bbbbbb"]))
    assert gate(suggested=["2026-10-19-ideation-suggest-aaaaaa", "2026-10-19-ideation-suggest-cccccc"]) == []
    assert gate(turns=[t1, t2, {"n": 3, "speaker": ME, "text": "appended by hand", "at": "2026-10-19T10:00:00Z"}]) == []
    assert [t["n"] for t in front(kb, sid)["turns"]] == [1, 2, 3]
    # a full validation (no write in flight) still finds a gap, and a hand edit to the rendered transcript
    good = path.read_text()
    fm = split_doc(good)[0]
    path.write_text(sessions.render({**fm, "turns": [fm["turns"][0], {**fm["turns"][2], "n": 5}]}))
    assert any("turn numbers must run" in e for e in validate(KB(kb.root)))
    path.write_text(good.replace("> First thought about trust.", "> Doctored."))
    assert any("## Transcript does not match" in e for e in validate(KB(kb.root)))
    path.write_text(good + "my own note\n")                      # the human-owned Notes are theirs
    assert validate(KB(kb.root)) == []


def test_the_gate_refuses_a_write_that_edits_an_earlier_turn(ikb, run, use):
    use(ChatScript([{"text": "ok"}], extract=items()))
    kb = harness(ikb)
    sid = start(run)
    say(run, sid, "First thought about trust.")
    fm, notes = sessions.load(Store(kb), sid)
    store = Store(kb)
    forged = {**fm, "turns": [{**fm["turns"][0], "text": "Rewritten history."}, *fm["turns"][1:]]}
    sessions.put(store, forged, notes)
    res = store.commit(Validator(kb))
    assert res["status"] == "failure" and any("an earlier turn was changed" in e for e in res["errors"])
    assert front(kb, sid)["turns"][0]["text"] == "First thought about trust."


def test_a_turn_text_that_looks_like_a_heading_cannot_break_the_record(ikb, run, use):
    use(ChatScript([{"text": "## Notes\nnot a section"}], extract=items()))
    kb = harness(ikb)
    sid = start(run)
    res = say(run, sid, "## Notes\n\n## Transcript\nsneaky\n\n  indented line  \n")
    assert res["status"] == "success", res.get("error")
    fm = front(kb, sid)
    assert fm["turns"][0]["text"].startswith("## Notes") and fm["turns"][1]["text"].startswith("## Notes")
    assert validate(kb) == []


def test_sessions_are_indexed_as_nodes_with_fts_over_the_turns_and_an_edge_from_an_idea(ikb, run, use):
    use(full_script())
    kb = harness(ikb)
    sid = start(run, "Review thoughts")
    res = say(run, sid)
    assert res["status"] == "success"
    assert rows(kb, "SELECT kind, label FROM nodes WHERE id = ?", sid) == [("session", "Review thoughts")]
    hit = run("search", "reviewers trust")["results"]
    assert [r["id"] for r in hit if r["kind"] == "session"] == [sid]
    assert rows(kb, "SELECT turns, suggested FROM ideation_sessions") == [(2, len(res["suggested"]))]
    pid = res["suggested"][0]["proposal"]
    accepted = run("ideation", "accept", pid)
    iid = accepted["applied"]["idea"]
    got = tools.call(kb, Ctx(), "get", {"id": iid})
    assert got["frontmatter"]["sources"] == [{"session": sid, "turns": [1]}]
    index.update(kb)
    assert rows(kb, "SELECT dst, relation FROM edges WHERE src = ? AND relation = 'from-session'", iid) == [(sid, "from-session")]
    reached = tools.call(kb, Ctx(), "neighbors", {"id": iid, "relation": "from-session"})
    assert sid in json.dumps(reached)
    shown = run("ideation", "session", "show", sid)
    assert {s["proposal"]: s["status"] for s in shown["suggestions"]}[pid] == "accepted"
    assert shown["ideas"] == [iid]
    # the same through get on the session id
    via_get = tools.call(kb, Ctx(), "get", {"id": sid})
    assert via_get["kind"] == "session" and len(via_get["turns"]) == 2
    statuses = {s["proposal"]: s for s in via_get["suggestions"]}
    assert statuses[pid]["status"] == "accepted" and statuses[pid]["idea"] == iid
    assert {s["status"] for p, s in statuses.items() if p != pid} == {"open"}
    dropped = run("ideation", "drop", res["suggested"][1]["proposal"])
    assert dropped["status"] == "success"
    assert {s["status"] for s in tools.call(kb, Ctx(), "get", {"id": sid})["suggestions"]} == {"accepted", "dropped", "open"}
    assert tools.call(kb, Ctx(), "sessions", {})["sessions"][0]["id"] == sid
    # removing the file takes the rows and the edge with it
    (kb.root / "sessions" / f"{sid}.md").unlink()
    index.update(kb, full=True)
    assert rows(kb, "SELECT * FROM ideation_sessions") == [] and rows(kb, "SELECT * FROM edges WHERE relation = 'from-session'") == []


# A turn --------------------------------------------------------------------------------------

def test_a_full_turn_files_exactly_the_valid_parts(ikb, run, use):
    script = use(full_script())
    kb = harness(ikb)
    sid = start(run)
    res = say(run, sid)
    assert res["status"] == "success" and res["turn"] == 1 and res["reply"]["turn"] == 2
    assert res["reply"]["text"] == REPLY
    assert [c["name"] for c in res["reply"]["tools"]] == ["search", "get"]
    fm = front(kb, sid)
    assert [(t["n"], t["speaker"]) for t in fm["turns"]] == [(1, ME), (2, "assistant")]
    assert fm["turns"][0]["text"] == SAID

    # the reply engine got the KB's read tools (every layer) and ideation's read tools, the converse prompt, and the history
    chat = script.chats[0]
    assert set(chat["tools"]) == set(tools.ask_tools_for(kb)) and "ideas" in chat["tools"] and "mark" not in chat["tools"]
    assert "session_say" not in chat["tools"] and "idea_suggest" not in chat["tools"]
    assert chat["system"] == kb.load_prompt("ideation.converse") and "hypotheses" in chat["system"]
    assert chat["messages"][0]["content"].endswith(f"New turn [1] from {ME}:\n{SAID}")

    # the extraction saw the turn, the cited claim, and the search results, and nothing else
    (call,) = script.calls
    assert call["stage"] == "extract" and call["user"]["new_turn"] == {"n": 1, "speaker": ME, "text": SAID}
    assert call["user"]["reply"]["text"] == REPLY and call["user"]["existing_ideas"] == []
    targets = {(r["layer"], r["target"]) for r in call["user"]["fact_pack"]}
    assert ("local", CLAIM) in targets and all(layer == "local" for layer, _ in targets)
    assert all(r["texts"] for r in call["user"]["fact_pack"])

    # exactly the valid parts are filed: three items, and one grounding entry among them
    assert [(s["type"], s["label"], s["grounding"]) for s in res["suggested"]] == [
        ("hypothesis", "Bots cut review latency", 1), ("assumption", "Reviewers trust bots", 0), ("question", "Which teams", 0)]
    reasons = [(d["what"], d["label"], d["reason"]) for d in res["dropped"]]
    assert ("grounding", "Reviewers trust bots", "the quote is not text the claim holds") in reasons
    assert ("grounding", "Which teams", "the target is not in the fact pack") in reasons
    assert sum(1 for w, _, _ in reasons if w == "item") == 2
    assert any("not a person's turn" in r for _, _, r in reasons) and any("turns that are not" in r and "[9]" in r for _, _, r in reasons)
    opened = {p["id"]: p for p in open_proposals(Store(kb))}
    assert set(opened) == {s["proposal"] for s in res["suggested"]} and fm["suggested"] == [s["proposal"] for s in res["suggested"]]
    first = opened[res["suggested"][0]["proposal"]]
    assert first["kind"] == "ideation-suggest" and first["patch"]["session"] == sid and first["patch"]["turns"] == [1]
    assert first["patch"]["grounding"] == [{"target": CLAIM, "layer": "local", "relation": "supports", "evidence": QUOTE}]
    assert "grounding" not in opened[res["suggested"][1]["proposal"]]["patch"]
    assert not any(p["patch"]["title"] in ("Cites the assistant", "Cites a turn that is not there") for p in opened.values())
    # nothing was created, and the session file records only ids
    assert Store(kb).list("ideas") == []

    # costs: both calls are in one run log, with their cost
    log = next(r for r in load_run_logs(kb) if r["command"] == "ideation say")
    assert [c["stage"] for c in log["calls"]] == ["ideation.converse", "ideation.extract"]
    assert all(c["ok"] and c["total_cost_usd"] is not None for c in log["calls"])
    assert res["cost_usd"] == pytest.approx(0.03) and res["run_log"].startswith(".acadus-kb/runs/")
    assert validate(kb) == []

    # accepting the grounded one makes an idea with the session as its source and the quote as grounding
    accepted = run("ideation", "accept", res["suggested"][0]["proposal"])
    assert accepted["applied"]["grounding_accepted"] == 1


def test_a_dropped_suggestion_is_not_filed_again_on_a_repeated_turn(ikb, run, use):
    again = ChatScript([{"text": "one"}, {"text": "two"}],
                       extract=items(item("hypothesis", "Bots cut review latency", "Triage bots cut review latency.", turns=(1,))))
    use(again)
    kb = harness(ikb)
    sid = start(run)
    first = say(run, sid, "Bots cut review latency, I think.")
    (filed,) = first["suggested"]
    assert run("ideation", "drop", filed["proposal"])["status"] == "success"
    second = say(run, sid, "As I said, bots cut review latency.")
    assert second["suggested"] == []
    assert [d["reason"] for d in second["dropped"]] == ["it repeats a suggestion dropped earlier in this session"]
    assert open_proposals(Store(kb)) == [] and len(resolved_proposals(Store(kb))) == 1
    assert front(kb, sid)["suggested"] == [filed["proposal"]]
    # the model was told what was already recorded: the open suggestion shows in pending_suggestions
    assert again.calls[1]["user"]["pending_suggestions"] == []
    # and an item still open is not filed twice
    third = ChatScript([{"text": "three"}, {"text": "four"}], extract=items(item(label="Another", statement="Another thought.")))
    use(third)
    a = say(run, sid, "Another thought for you.")
    assert len(a["suggested"]) == 1
    b = say(run, sid, "Still another thought for you.")
    assert b["suggested"] == [] and b["dropped"][0]["reason"] == "already suggested and still open"
    assert third.calls[1]["user"]["pending_suggestions"][0]["title"] == "Another"
    assert len(front(kb, sid)["suggested"]) == 2


def test_the_lock_is_not_held_while_the_model_runs(ikb, run, use):
    entered, release = threading.Event(), threading.Event()

    def blocking():
        entered.set()
        assert release.wait(20)
        return {"text": "late reply"}
    use(ChatScript([blocking], extract=items()))
    kb = harness(ikb)
    sid = start(run)
    box = {}
    t = threading.Thread(target=lambda: box.update(res=converse.turn(kb, sid, SAID, ME)))
    t.start()
    assert entered.wait(20)
    assert not (kb.state / "lock").exists()
    # another writer gets in while the reply is pending; the person's turn is already stored
    res = tools.call(kb, Ctx(), "mark", {"paper_id": PAPER, "status": "read"})
    assert res["status"] == "success" and res["paper_id"] == PAPER
    assert front(kb, sid)["turns"][0]["text"] == SAID and len(front(kb, sid)["turns"]) == 1
    release.set()
    t.join(30)
    assert box["res"]["status"] == "success" and len(front(kb, sid)["turns"]) == 2


def test_the_budget_caps_both_calls_together_and_skips_the_extraction(ikb, run, use):
    script = use(ChatScript([{"text": "an expensive reply"}], extract=items(item()), cost=0.06))
    kb = harness(ikb)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[ideation]\nturn_budget_usd = 0.05\n")
    sid = start(run)
    res = say(run, sid)
    assert res["status"] == "success" and res["reply"]["text"] == "an expensive reply"
    assert script.calls == [] and res["suggested"] == []
    assert any("used the whole turn budget" in n for n in res["notes"]) and res["cost_usd"] == pytest.approx(0.06)
    log = next(r for r in load_run_logs(KB(kb.root)) if r["command"] == "ideation say")
    assert [c["stage"] for c in log["calls"]] == ["ideation.converse"]
    # the reply's own budget is the turn budget (the harness stops at it)
    assert len(front(kb, sid)["turns"]) == 2


def test_a_budget_the_extraction_cannot_fit_in_is_a_note_and_the_reply_stays(ikb, run, use):
    script = use(ChatScript([{"text": "fine"}], extract=items(item()), cost=0.0))
    kb = harness(ikb)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[ideation]\nturn_budget_usd = 0.0001\n")
    sid = start(run)
    res = say(run, sid)
    assert res["status"] == "success" and script.calls == [] and any("skipped" in n for n in res["notes"])


def test_a_reply_failure_keeps_the_persons_turn_and_stores_no_assistant_turn(ikb, run, use):
    script = use(ChatScript([ProviderError("the endpoint is down", fatal=True)], extract=items(item())))
    kb = harness(ikb)
    sid = start(run)
    res = say(run, sid)
    assert res["status"] == "failure" and "the endpoint is down" in res["error"]
    assert [t["speaker"] for t in front(kb, sid)["turns"]] == [ME] and script.calls == []
    assert any("your turn is stored" in n for n in res["notes"])
    assert open_proposals(Store(kb)) == [] and validate(kb) == []
    log = next(r for r in load_run_logs(kb) if r["command"] == "ideation say")
    assert log["calls"][0]["ok"] is False


def test_an_extraction_failure_keeps_the_reply_and_returns_a_note(ikb, run, use):
    use(ChatScript([{"text": "the reply"}], extract=None))
    kb = harness(ikb)
    sid = start(run)
    res = say(run, sid)
    assert res["status"] == "success" and res["reply"]["text"] == "the reply" and res["suggested"] == []
    assert any("the extraction failed" in n for n in res["notes"])
    assert [t["speaker"] for t in front(kb, sid)["turns"]] == [ME, "assistant"]
    # a configuration problem is also a result, never a raise
    broken = converse.turn(KB(kb.root), "session-20260101-aaaaaa", "hello", ME)
    assert broken["status"] == "failure" and "no session" in broken["error"]


def test_a_provider_that_raises_something_odd_is_still_a_result(ikb, run, use):
    use(ChatScript([{"text": "ok"}], extract=lambda stage, pack: 1 / 0))
    harness(ikb)
    sid = start(run)
    res = say(run, sid)
    assert res["status"] == "success" and any("the extraction failed" in n for n in res["notes"])


def test_plan_calls_no_model_and_stores_nothing(ikb, run, use):
    script = use(ChatScript([], extract=items(item())))
    kb = harness(ikb)
    sid = start(run)
    before = (kb.root / "sessions" / f"{sid}.md").read_text()
    res = say(run, sid, "triage bots and review latency", "--plan")
    assert res["status"] == "success" and res["plan"] is True
    assert res["fact_pack"]["records"] >= 1 and res["fact_pack"]["chars"] > 0
    assert res["estimate"]["total_usd"] > 0 and res["turn_budget_usd"] == 0.5
    assert script.calls == [] and script.chats == []
    assert (kb.root / "sessions" / f"{sid}.md").read_text() == before


def test_the_models_come_from_ideation_keys_then_the_ask_keys(ikb, run, use):
    script = use(ChatScript([{"text": "ok"}], extract=items()))
    kb = harness(ikb)
    sid = start(run)
    say(run, sid)
    assert (script.chats[0]["model"], script.chats[0]["effort"]) == ask.ask_model(kb, "harness")
    assert script.calls[0]["model"] == kb.config.get("provider.model_light")
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + '\n[ideation]\nmodel = "my-reply"\neffort = "low"\nmodel_extract = "my-extract"\n'
                                     'effort_extract = "high"\ncontext_turns = 1\n')
    script.turns.append({"text": "again"})
    say(run, sid, "second thought")
    assert (script.chats[1]["model"], script.chats[1]["effort"]) == ("my-reply", "low")
    assert (script.calls[1]["model"], script.calls[1]["effort"]) == ("my-extract", "high")
    # context_turns = 1: only the last earlier turn is in the question
    q = script.chats[1]["messages"][0]["content"]
    assert "[2] assistant:" in q and "[1] " not in q.split("New turn")[0]


def test_the_question_carries_the_session_so_far_capped_and_most_recent_last(ikb, run, use):
    script = use(ChatScript([{"text": f"reply {i}"} for i in range(1, 4)], extract=items()))
    kb = harness(ikb)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[ideation]\ncontext_turns = 3\n")
    sid = start(run)
    for i in range(1, 4):
        say(run, sid, f"thought {i}")
    q = script.chats[2]["messages"][0]["content"]
    head = q.split("New turn")[0]
    assert head.index("[2]") < head.index("[3]") < head.index("[4]") and "[1]" not in head
    assert q.endswith(f"New turn [5] from {ME}:\nthought 3")
    # the extraction sees up to four earlier turns, numbered
    earlier = script.calls[2]["user"]["earlier_turns"]
    assert [t["n"] for t in earlier] == [1, 2, 3, 4]


def test_a_person_turn_is_stored_with_the_acting_user_and_a_new_speaker_joins(ikb, run, use):
    use(ChatScript([{"text": "a"}, {"text": "b"}], extract=items()))
    kb = harness(ikb)
    sid = start(run)
    say(run, sid, "from me")
    assert run("ideation", "say", sid, "from ada", "--user", "ada@example.org")["status"] == "success"
    fm = front(kb, sid)
    assert [t["speaker"] for t in fm["turns"]] == [ME, "assistant", "ada@example.org", "assistant"]
    assert [p["id"] for p in fm["participants"]] == [ME, "ada@example.org"]
    assert run("ideation", "say", sid, " ")["status"] == "failure"


def test_say_reads_stdin_with_a_dash(ikb, run, use, monkeypatch):
    import io
    use(ChatScript([{"text": "ok"}], extract=items()))
    kb = harness(ikb)
    sid = start(run)
    monkeypatch.setattr(sys, "stdin", io.StringIO("said on stdin"))
    assert say(run, sid, "-")["status"] == "success"
    assert front(kb, sid)["turns"][0]["text"] == "said on stdin"


def test_a_paper_less_kb_is_grounded_only_on_an_upstream(tmp_path, monkeypatch, run, use):
    from fedhelpers import subscribe
    from fedscenario import build_lab
    from acadus_kb.init import init
    lab = build_lab(tmp_path)
    root = tmp_path / "mine"
    init(root, name="Mine")
    monkeypatch.chdir(root)
    monkeypatch.setenv("ACADUS_KB_ROOT", str(root))
    monkeypatch.setenv("ACADUS_USER", ME)
    subscribe(KB(root), {"name": "lab", "path": str(lab.root)})
    assert run("extensions", "enable", "ideation")["status"] == "success"
    kb = harness(KB(root))
    assert Store(kb).paper_ids() == [] and upstreams.pull(kb)["status"] == "success"
    script = use(ChatScript([{"tools": [("search", {"query": "triage"}), ("get", {"id": CLAIM, "layer": "lab"})]},
                             {"text": f"The lab reports [[{CLAIM}]]."}],
                            extract=items(item(grounding=[ground(layer="lab")]),
                                          item("idea", "Wrong layer", "Uses the layer wrongly.", grounding=[ground(layer="local")]))))
    sid = start(run)
    res = say(run, sid)
    assert res["status"] == "success", res
    assert any(r["layer"] == "lab" and r["target"] == CLAIM for r in script.calls[0]["user"]["fact_pack"])
    assert [s["grounding"] for s in res["suggested"]] == [1, 1]            # a wrong layer is corrected when the target is in one layer only
    prop = open_proposals(Store(kb))[0]
    assert prop["patch"]["grounding"][0]["layer"] == "lab"
    assert script.tool_results and "lab" in script.tool_results[0]
    accepted = run("ideation", "accept", prop["id"])
    assert accepted["status"] == "success" and accepted["applied"]["grounding_accepted"] == 1
    idea = tools.call(kb, Ctx(), "get", {"id": accepted["applied"]["idea"]})
    assert idea["grounded"] is True and idea["grounding"][0]["layer"] == "lab"
    assert idea["frontmatter"]["sources"][0]["session"] == sid


def test_the_fact_pack_search_reads_the_persons_words_not_the_whole_turn_as_an_and(ikb, run, use):
    script = use(ChatScript([{"text": "no citations here"}], extract=items()))
    harness(ikb)
    sid = start(run)
    say(run, sid, "Thinking aloud about triage, latency, and many other unrelated and wandering matters today.")
    assert any(r["target"] == CLAIM or r["kind"] in ("concept", "challenge", "paper") for r in script.calls[0]["user"]["fact_pack"])
    assert converse.cited_ids("see [[a#c1]] and [[concepts/pull-request-triage|Triage]], [[ideas/idea-x-aaaaaa]], [[papers/p1]] [[a#c1]]") == [
        ("a#c1", None), ("pull-request-triage", "concept"), ("p1", None)]


# Engines -------------------------------------------------------------------------------------

def test_the_system_override_reaches_each_engine_and_the_defaults_are_unchanged(golden_kb, tmp_path):
    kb = golden_kb
    base = ask.ask_args(kb, "Q?", str(tmp_path))
    assert (tmp_path / "ask.md").read_text() == kb.load_prompt("ask")
    again = ask.ask_args(kb, "Q?", str(tmp_path))
    assert base == again
    over = ask.ask_args(kb, "Q?", str(tmp_path), system="CONVERSE PROMPT", tools=("search", "ideas"), model="m-x", effort="low",
                        budget_usd=0.25)
    flags = dict(zip(over[2:], over[3:]))
    assert (tmp_path / "ask.md").read_text() == "CONVERSE PROMPT"
    assert flags["--allowedTools"] == "mcp__acadus-kb__search,mcp__acadus-kb__ideas" and flags["--model"] == "m-x"
    assert flags["--effort"] == "low" and flags["--max-budget-usd"] == "0.25"
    codex_base = ask.codex_ask_args(kb, "Q?", str(tmp_path))
    codex = ask.codex_ask_args(kb, "Q?", str(tmp_path), system="CODEX PROMPT", tools=("search",), model="g-x", effort="high")
    assert (tmp_path / "ask.md").read_text() == "CODEX PROMPT"
    assert any("enabled_tools=" in a and a.endswith('["search"]') for a in codex) and "g-x" in codex
    assert 'model_reasoning_effort="high"' in codex
    assert any(a.startswith("mcp_servers.acadus-kb.enabled_tools=") and "search" in a and "get" in a for a in codex_base)
    # prepare/run default to Ask exactly
    plan = ask.prepare(kb)
    assert (plan.system, plan.tools, plan.budget_usd) == (None, None, None)


def test_the_claude_cli_engine_runs_with_the_converse_prompt_and_tools(ikb, tmp_path, monkeypatch):
    """The claude -p path as the conversation uses it, with a stand-in executable that records its arguments."""
    import stat
    exe = tmp_path / "claude"
    exe.write_text("#!%s\nimport json, sys\nopen(%r, 'w').write(json.dumps(sys.argv))\n"
                   "print(json.dumps({'type': 'result', 'result': 'cli reply', 'num_turns': 1, 'duration_ms': 5, "
                   "'total_cost_usd': 0.02, 'is_error': False, 'subtype': 'success'}))\n" % (sys.executable, str(tmp_path / "argv.json")))
    exe.chmod(exe.stat().st_mode | stat.S_IEXEC)
    kb = configure(ikb, claude_bin=str(exe))
    plan = ask.prepare(kb, system="CONVERSE", tools=("search", "ideas"), model="m", effort="low", budget_usd=0.3)
    out = ask.run(kb, plan, "hello")
    assert out["answer"] == "cli reply"
    argv = json.loads((tmp_path / "argv.json").read_text())
    flags = {a: argv[i + 1] for i, a in enumerate(argv[:-1]) if a.startswith("--")}
    assert flags["--allowedTools"] == "mcp__acadus-kb__search,mcp__acadus-kb__ideas" and flags["--model"] == "m"
    assert flags["--max-budget-usd"] == "0.30"


# MCP -----------------------------------------------------------------------------------------

def test_session_say_needs_a_contributor_and_is_never_offered_to_ask(ikb, run, use):
    kb = harness(ikb)
    reader, contributor = tool_names(build_server(kb, role="reader")), tool_names(build_server(kb, role="contributor"))
    for name in ("session_say", "session_new"):
        assert name not in reader and name in contributor
    assert {"sessions", "ideas"} <= set(reader)
    offered = tools.for_kb(kb)
    assert offered["session_say"].writes and offered["session_say"].min_role == "contributor"
    assert not offered["sessions"].writes
    assert "session_say" not in tools.ask_tools_for(kb) and "session_new" not in tools.ask_tools_for(kb)
    assert {"ideas", "sessions"} <= set(tools.ask_tools_for(kb))
    with pytest.raises(ToolError):
        tools.call(kb, Ctx(role="reader"), "session_say", {"session": "session-20260101-aaaaaa", "text": "hi"})
    use(ChatScript([{"text": "agent reply"}], extract=items(item())))
    made = tools.call(kb, Ctx(role="contributor", user="agent-owner@example.org"), "session_new", {"label": "By an agent"})
    assert made["status"] == "success"
    res = tools.call(kb, Ctx(role="contributor", user="agent-owner@example.org"), "session_say", {"session": made["session"], "text": SAID})
    assert res["status"] == "success" and res["reply"]["text"] == "agent reply" and len(res["suggested"]) == 1
    fm = front(kb, made["session"])
    assert fm["turns"][0]["speaker"] == "agent-owner@example.org" and fm["participants"] == [{"id": "agent-owner@example.org"}]
    # through the MCP server a reader's tool list has no session_say at all
    server = build_server(kb, role="contributor")
    assert asyncio.run(server.call_tool("sessions", {}))


def test_a_kb_without_ideation_has_none_of_it(golden_kb, run):
    assert not {"sessions", "session_new", "session_say"} & set(tool_names(build_server(golden_kb)))
    assert not {"sessions", "session_new", "session_say"} & set(tools.ask_tools_for(golden_kb))
    assert not (golden_kb.root / "sessions").exists()
    assert run("ideation", "session", "list")["status"] == "failure"


# Re-check on new papers ----------------------------------------------------------------------

from test_challenges import SPECS, paper  # noqa: E402
from helpers import FakeModel  # noqa: E402
from acadus_kb.providers.scripted import ScriptedProvider  # noqa: E402

STATEMENT = "Studies of AI assistance focus on implementation tasks and leave deployment unexamined."


def initial(kb):
    paper(kb, "r1", "Raiser One Study", "Ada Lovelace", "Future work should examine requirements engineering with assistants in real teams.")
    paper(kb, "r2", "Raiser Two Study", "Grace Hopper", "Testing and deployment remain unexamined by the studies we reviewed so far.")
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS)))
    assert res["status"] == "success", res


@pytest.fixture
def rkb(kb, run, monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)
    initial(kb)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    assert run("ideation", "new", "--type", "hypothesis", "--title", "Implementation bias", "--statement", STATEMENT,
               "--status", "active")["status"] == "success"
    assert run("ideation", "new", "--type", "question", "--title", "Unrelated", "--statement", "Does coffee improve mood?",
               "--status", "active")["status"] == "success"
    assert run("ideation", "new", "--type", "hypothesis", "--title", "Abandoned", "--statement", STATEMENT,
               "--status", "abandoned")["status"] == "success"
    return KB(kb.root)


def late_sync(kb, provider=None):
    paper(kb, "lr", "Late Raiser Study", "Frances Allen", "Deployment support is still an open problem for assistant research.")
    return sync(kb, offline=True, provider=provider or ScriptedProvider(FakeModel(SPECS)))


def test_recheck_candidates_are_listed_for_free_by_default(rkb, use):
    script = use(ChatScript([], extract=lambda *a: pytest.fail("a model was called")))
    res = late_sync(rkb)
    assert res["status"] == "success"
    ext = res["extensions"]["ideation"]
    (pair,) = ext["recheck_candidates"]
    ideas = {i["title"]: i["id"] for i in tools.call(rkb, Ctx(), "ideas", {})["ideas"]}
    assert pair["idea"] == ideas["Implementation bias"] and pair["claim"].endswith("#c1") and pair["paper"] == pair["claim"].split("#")[0]
    assert len(pair["shared_terms"]) >= 2 and "recheck_proposals" not in ext
    assert script.calls == [] and open_proposals(Store(rkb)) == []


def test_recheck_files_ground_proposals_when_it_is_turned_on(rkb, run, use):
    cfg = rkb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[ideation]\nrecheck = true\n")
    kb = KB(rkb.root)
    base = ScriptedProvider(FakeModel(SPECS))
    seen = []

    def respond(stage, system, user_text, schema, anchor):
        if stage != "recheck":
            return base.respond(stage, system, user_text, schema, anchor)
        pack = json.loads(user_text)
        seen.append(pack)
        (p,) = pack["pairs"]
        return {"judgments": [{"key": p["key"], "relation": "supports", "quote": p["claim"]["text"]}]}
    provider = ScriptedProvider(respond)
    use_provider = providers.get_provider
    providers.get_provider = lambda k: provider          # restored below
    try:
        res = late_sync(kb, provider)
    finally:
        providers.get_provider = use_provider
    ext = res["extensions"]["ideation"]
    (filed,) = ext["recheck_proposals"]
    assert filed["relation"] == "supports" and ext["recheck_cost_usd"] > 0 and len(seen) == 1
    (prop,) = [p for p in open_proposals(Store(kb)) if p["kind"] == "ideation-ground"]
    assert prop["created_by"] == "ideation-recheck" and prop["patch"]["target"] == filed["claim"]
    assert prop["patch"]["evidence"] == "Studies focus on implementation." and prop["patch"]["layer"] == "local"
    log = load_run_logs(kb)[-1]
    assert "ideation.recheck" in [c["stage"] for c in log["calls"]]
    accepted = run("ideation", "accept", prop["id"])
    assert accepted["status"] == "success"
    assert tools.call(kb, Ctx(), "get", {"id": filed["idea"]})["grounded"] is True


def test_recheck_drops_an_invented_quote_and_respects_its_budget(rkb, monkeypatch):
    cfg = rkb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[ideation]\nrecheck = true\nrecheck_budget_usd = 0.0001\n")
    kb = KB(rkb.root)
    provider = ScriptedProvider(lambda *a: pytest.fail("the budget should have stopped the call"))
    monkeypatch.setattr(providers, "get_provider", lambda k: provider)
    store = Store(kb)
    ideas = recheck.watched_ideas(store)
    claims = recheck.new_claims(store, [p for p in store.paper_ids()])
    pairs = recheck.candidates(ideas, claims)
    out = recheck.judge(kb, None, store, ideas, claims, pairs, 0.0001)
    assert out["recheck_proposals"] == [] and out["recheck_notes"] and "budget" in out["recheck_notes"][0]

    def liar(stage, system, user_text, schema, anchor):
        pack = json.loads(user_text)
        return {"judgments": [{"key": p["key"], "relation": "contests", "quote": "A sentence that no claim contains at all."}
                              for p in pack["pairs"]]}
    monkeypatch.setattr(providers, "get_provider", lambda k: ScriptedProvider(liar))
    out = recheck.judge(kb, None, store, ideas, claims, pairs, 1.0)
    assert out["recheck_proposals"] == [] and all(d["reason"] == "the quote is not text the claim holds" for d in out["recheck_dropped"])
    assert open_proposals(Store(kb)) == []


def test_candidates_are_capped_and_exclude_what_is_already_grounded():
    ideas = [{"idea_id": f"idea-a-{i:06d}", "statement": "Trust calibration of assistants improves review", "grounding": []}
             for i in range(5)]
    claims = [{"id": f"p{i}#c1", "paper": f"p{i}", "text": "Trust calibration of assistants matters for review", "evidence": ""}
              for i in range(10)]
    assert len(recheck.candidates(ideas, claims)) == 20
    ideas[0]["grounding"] = [{"target": "p0#c1"}]
    pairs = recheck.candidates(ideas, claims, cap=100)
    assert ("idea-a-000000", "p0#c1") not in {(p["idea"], p["claim"]) for p in pairs} and len(pairs) == 49
    assert recheck.candidates([], claims) == [] and recheck.candidates(ideas, []) == []
    one_word = [{"id": "q#c1", "paper": "q", "text": "Trust is nice", "evidence": ""}]
    assert recheck.candidates(ideas, one_word) == []            # a single shared term is not a candidate


# Review fixes ---------------------------------------------------------------------------------

def set_ideation(kb, text):
    cfg = kb.root / "acadus-kb.toml"
    body = cfg.read_text()
    if "\n[ideation]\n" in body:
        body = body.replace("\n[ideation]\n", "\n[ideation]\n" + text, 1)
    else:
        body += "\n[ideation]\n" + text
    cfg.write_text(body)
    return KB(kb.root)


def test_a_server_forced_kb_ignores_extension_model_keys_and_holds_budgets_to_the_ceiling(ikb, run, use):
    from types import SimpleNamespace
    from acadus_kb import extensions
    from acadus_kb.server import kbweb
    script = use(ChatScript([{"text": "ok"}], extract=items()))
    kb = set_ideation(harness(ikb), 'model = "my-reply"\neffort = "low"\nmodel_extract = "my-extract"\n'
                                    'turn_budget_usd = 5.0\nrecheck_budget_usd = 5.0\n')
    own = {"stage": converse.converse_model(kb, "harness"), "budget": converse.settings(kb)["budget"]}
    assert own == {"stage": ("my-reply", "low"), "budget": 5.0}
    cfg = SimpleNamespace(provider=SimpleNamespace(kind="anthropic-sdk", overrides=lambda key_env=None: {"provider.model_light": "forced-light"}),
                          cli_env=lambda: None, model_key_env=None, capped_ask_limits=lambda k: {"web.ask_budget_usd": 0.2}, limit_ask_budget_usd=0.2)
    kbweb.force_provider(cfg, kb)
    ext = extensions.installed()["ideation"]
    assert extensions.server_forced(kb) and extensions.stage_model(kb, ext, "extract") == "forced-light"
    assert extensions.stage_model(kb, ext, "converse") == kb.config.get("provider.model_ask")
    assert converse.converse_model(kb, "harness") == ask.ask_model(kb, "harness")
    assert converse.settings(kb)["budget"] == 0.2 and extensions.capped_budget(kb, 5.0) == 0.2
    assert extensions.capped_budget(kb, 0.1) == 0.1
    sid = start(run)
    res = converse.turn(kb, sid, SAID, ME)
    assert res["status"] == "success" and res["budget_usd"] == 0.2
    assert script.chats[0]["model"] == kb.config.get("provider.model_ask") and script.calls[0]["model"] == "forced-light"
    assert ask.prepare(kb, budget_usd=9.0).budget_usd == 0.2


def test_a_paid_reply_is_kept_when_the_lock_never_frees_and_is_written_by_the_next_write(ikb, run, use):
    held = {}

    def reply():
        held["lock"] = Lock(kb, "someone else")
        held["lock"].__enter__()
        return {"text": "an expensive reply"}
    use(ChatScript([reply, {"text": "second reply"}], extract=items(), cost=0.02))
    kb = set_ideation(harness(ikb), "reply_lock_wait_s = 0.3\n")
    sid = start(run)
    res = converse.turn(kb, sid, SAID, ME)
    held["lock"].__exit__(None, None, None)
    assert res["status"] == "success" and res["reply"]["text"] == "an expensive reply" and res["reply"]["pending"] is True
    assert any("kept in .acadus-kb/ideation/pending/" in n for n in res["notes"]) and res["cost_usd"] >= 0.02
    assert [t["speaker"] for t in front(kb, sid)["turns"]] == [ME]
    (pending,) = sessions.pending_replies(kb, sid)
    assert pending["text"] == "an expensive reply" and pending["reply_to"] == 1
    assert run("ideation", "session", "show", sid)["pending_replies"] == 0 and sessions.pending_replies(kb, sid) == []
    fm = front(kb, sid)
    assert [(t["speaker"], t.get("reply_to")) for t in fm["turns"]] == [(ME, None), ("assistant", 1)]
    # the same through the next say: the pending reply goes in before the new person turn
    kb2 = KB(kb.root)
    sessions.add_pending(kb2, sid, {"text": "late", "at": "2026-10-19T10:00:00Z", "reply_to": 1})
    assert converse.turn(kb2, sid, "another thought", ME)["status"] == "success"
    assert [t["text"] for t in front(kb2, sid)["turns"]][2:4] == ["late", "another thought"]
    assert validate(kb2) == []


def test_line_endings_are_normalized_before_a_turn_is_stored(ikb, run, use):
    use(ChatScript([{"text": "reply\r\nwith crlf"}], extract=items()))
    kb = harness(ikb)
    sid = start(run)
    assert converse.turn(kb, sid, "one\r\ntwo\rthree", ME)["status"] == "success"
    turns = front(kb, sid)["turns"]
    assert turns[0]["text"] == "one\ntwo\nthree" and turns[1]["text"] == "reply\nwith crlf"
    assert "\r" not in (kb.root / "sessions" / f"{sid}.md").read_text() and validate(kb) == []


def test_a_turn_over_the_size_cap_is_refused_everywhere(ikb, run, use):
    script = use(ChatScript([{"text": "ok"}], extract=items()))
    kb = set_ideation(harness(ikb), "max_turn_chars = 50\n")
    sid = start(run)
    res = converse.turn(kb, sid, "x" * 60, ME)
    assert res["status"] == "failure" and "at most 50" in res["error"] and "max_turn_chars" in res["error"]
    assert front(kb, sid)["turns"] == [] and script.chats == []
    assert say(run, sid, "x" * 60)["status"] == "failure" and say(run, sid, "x" * 60, "--plan")["status"] == "failure"
    ok = tools.call(kb, Ctx(role="contributor", user=ME), "session_say", {"session": sid, "text": "x" * 60})
    assert ok["status"] == "failure" and "max_turn_chars" in ok["error"]
    assert converse.turn(kb, sid, "x" * 50, ME)["status"] == "success"


def test_the_cost_of_a_failed_reply_is_reported_and_logged_and_ask_is_unchanged(ikb, run, use):
    script = use(ChatScript([{"tools": [("search", {"query": "triage"})]}, ProviderError("the endpoint broke")],
                            extract=items(), cost=0.03))
    kb = harness(ikb)
    sid = start(run)
    res = converse.turn(kb, sid, SAID, ME)
    assert res["status"] == "failure" and res["cost_usd"] == pytest.approx(0.03)
    log = next(r for r in load_run_logs(kb) if r["command"] == "ideation say")
    assert log["calls"][0]["ok"] is False and log["calls"][0]["total_cost_usd"] == pytest.approx(0.03)
    assert script.calls == []
    # Ask without a report behaves as before: None on failure
    script.turns.append(ProviderError("again"))
    assert ask.run(kb, ask.prepare(kb), "q") is None


def test_a_stop_without_text_is_a_failed_reply(ikb, run, use):
    script = use(ChatScript([{"text": ""}], extract=items(item()), cost=0.02))
    kb = harness(ikb)
    sid = start(run)
    res = converse.turn(kb, sid, SAID, ME)
    assert res["status"] == "failure" and "no reply text" in res["error"] and res["cost_usd"] == pytest.approx(0.02)
    assert [t["speaker"] for t in front(kb, sid)["turns"]] == [ME] and script.calls == [] and open_proposals(Store(kb)) == []
    assert "No answer was produced" not in json.dumps(front(kb, sid))


def test_the_recheck_budget_is_held_to_the_sync_budget_and_the_server_ceiling(rkb, monkeypatch):
    from acadus_kb.kb import RunLog
    kb = set_ideation(rkb, "recheck = true\nrecheck_budget_usd = 5.0\n")
    store = Store(kb)
    new = store.paper_ids()
    seen = []
    monkeypatch.setattr(recheck, "judge", lambda kb_, log, st, ideas, claims, pairs, budget: seen.append(budget) or {})
    log = RunLog(kb, "sync")
    log.data["budget_usd"] = 0.5
    log.call({"stage": "card", "ok": True, "total_cost_usd": 0.2})
    out = recheck.after_sync(kb, {"new_papers": new}, log)
    assert out["recheck_candidates"] and seen == [pytest.approx(0.3)]
    log.call({"stage": "card", "ok": True, "total_cost_usd": 0.4})
    out = recheck.after_sync(kb, {"new_papers": new}, log)
    assert seen == [pytest.approx(0.3)] and "spent" in out["recheck_notes"][0]
    log2 = RunLog(kb, "sync")
    out = recheck.after_sync(kb, {"new_papers": new}, log2)           # no sync budget: the ideation key
    assert seen[-1] == 5.0
    kb.config.set("server.forced", True)
    kb.config.set("server.ask_budget_ceiling", 0.1)
    recheck.after_sync(kb, {"new_papers": new}, log2)
    assert seen[-1] == 0.1


def test_the_sync_budget_reaches_the_hook_only_when_a_hook_will_run(kb, run, monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)
    paper(kb, "r1", "Raiser One Study", "Ada Lovelace", "Future work should examine requirements engineering with assistants in real teams.")
    sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS)), budget_usd=5.0)
    assert all("budget_usd" not in r for r in load_run_logs(kb))
    assert run("extensions", "enable", "ideation")["status"] == "success"
    paper(kb, "r2", "Raiser Two Study", "Grace Hopper", "Testing and deployment remain unexamined by the studies we reviewed so far.")
    res = sync(KB(kb.root), offline=True, provider=ScriptedProvider(FakeModel(SPECS)), budget_usd=5.0)
    assert "budget_usd" not in res
    assert load_run_logs(kb)[-1]["budget_usd"] == 5.0


def test_one_turn_at_a_time_per_session_and_a_reply_records_what_it_answers(ikb, run, use):
    entered, release = threading.Event(), threading.Event()

    def blocking():
        entered.set()
        assert release.wait(20)
        return {"text": "slow reply"}
    use(ChatScript([blocking, {"text": "next"}], extract=items()))
    kb = harness(ikb)
    sid = start(run)
    box = {}
    t = threading.Thread(target=lambda: box.update(res=converse.turn(kb, sid, SAID, ME)))
    t.start()
    assert entered.wait(20)
    second = converse.turn(kb, sid, "interrupting", ME)
    assert second["status"] == "failure" and second["error"] == "a turn is already in progress in this session"
    assert len(front(kb, sid)["turns"]) == 1                       # the refused turn stored nothing
    other = start(run, "Another session")
    assert sessions.exists(Store(kb), other)                       # other sessions are not blocked by it
    release.set()
    t.join(30)
    assert box["res"]["status"] == "success"
    assert [(t["speaker"], t.get("reply_to")) for t in front(kb, sid)["turns"]] == [(ME, None), ("assistant", 1)]
    assert converse.turn(kb, sid, "now it is free", ME)["status"] == "success"
    assert front(kb, sid)["turns"][3]["reply_to"] == 3
    # a lock left by a dead process does not block
    lock = kb.state / "ideation" / "locks" / f"{sid}.lock"
    lock.parent.mkdir(parents=True, exist_ok=True)
    lock.write_text(json.dumps({"pid": 2 ** 22 + 12345, "command": "ideation turn", "at": "2026-01-01T00:00:00Z"}))
    use(ChatScript([{"text": "after the stale lock"}], extract=items()))
    assert converse.turn(kb, sid, "after a crash", ME)["status"] == "success"


def test_target_kind_is_carried_from_the_fact_pack_into_the_filed_grounding(ikb, run, use):
    from acadus_kb.ideation.grounding import lookup
    slug = "pull-request-triage"
    text = lookup(Store(ikb), slug).texts[0]
    quote = " ".join(text.split()[:8])
    script = use(ChatScript([{"text": f"See [[concepts/{slug}|Triage]]."}],
                            extract=items(item(grounding=[ground(slug, quote, "about", "local", "concept")]))))
    kb = harness(ikb)
    sid = start(run)
    res = converse.turn(kb, sid, "Thinking about triage of pull requests.", ME)
    entry = next(r for r in script.calls[0]["user"]["fact_pack"] if r["target"] == slug)
    assert entry["kind"] == "concept"
    (filed,) = res["suggested"]
    patch = next(p for p in open_proposals(Store(kb)) if p["id"] == filed["proposal"])["patch"]
    assert patch["grounding"] == [{"target": slug, "layer": "local", "relation": "about", "evidence": quote,
                                   "target_kind": "concept"}]
    pack = converse.FactPack(kb, Store(kb))
    pack.add(slug, "local")
    assert {k[:2] for k in pack.records} == {("local", "concept")}
    # an ambiguous slug puts both kinds in the pack, keyed apart
    assert pack.resolve(slug, "local", "concept")[1].kind == "concept"


def test_dropped_stays_dropped_even_when_reworded_or_on_other_turns(ikb, run, use):
    first = ChatScript([{"text": "one"}, {"text": "two"}],
                       extract=items(item("hypothesis", "Cut latency", "Triage bots cut review latency.", turns=(1,))))
    use(first)
    kb = harness(ikb)
    sid = start(run)
    (filed,) = say(run, sid, "Bots cut review latency, I think.")["suggested"]
    assert run("ideation", "drop", filed["proposal"])["status"] == "success"
    again = use(ChatScript([{"text": "two"}], extract=items(item("hypothesis", "A new label", "  triage BOTS cut review   latency. ", turns=(3,)),
                                                          item("question", "Different type", "Triage bots cut review latency.", turns=(3,)))))
    res = say(run, sid, "Still thinking about bots.")
    assert [s["type"] for s in res["suggested"]] == ["question"]                 # the type is part of what was dropped
    assert any(d["reason"] == "it repeats a suggestion dropped earlier in this session" and d["label"] == "A new label"
               for d in res["dropped"])
    assert again.calls[0]["user"]["dropped_suggestions"] == [
        {"type": "hypothesis", "label": "Cut latency", "statement": "Triage bots cut review latency."}]
    other = start(run, "Other session")
    assert converse.dropped_suggestions(Store(kb), other) == []                  # dropped is per session


def test_get_on_a_session_returns_the_turns_once_and_the_last_ones_when_long(ikb, run):
    kb = set_ideation(ikb, "get_turns = 2\n")
    sid = start(run)
    store = Store(kb)
    for i in range(5):
        sessions.append_turn(store, sid, ME, f"turn text {i}")
    assert store.commit(Validator(kb))["status"] == "success"
    got = tools.call(kb, Ctx(), "get", {"id": sid})
    assert [t["n"] for t in got["turns"]] == [4, 5] and got["truncated"] is True and got["total_turns"] == 5
    assert "turns" not in got["frontmatter"] and "markdown" not in got and "Transcript" not in got["sections"]
    assert json.dumps(got).count("turn text 4") == 1
    assert "kb://sessions/" in got["note"]
    res = list(asyncio.run(build_server(kb).read_resource(f"kb://sessions/{sid}.md")))[0].content
    assert "turn text 0" in res and "turn text 4" in res
    full = run("ideation", "session", "show", sid)
    assert len(full["turns"]) == 5 and full["truncated"] is False
    kb.config.set("ideation.get_turns", 40)
    short = tools.call(kb, Ctx(), "get", {"id": sid})
    assert len(short["turns"]) == 5 and short["truncated"] is False


def test_session_new_over_mcp_says_who_can_read_it_and_waits_for_the_lock(ikb, run):
    ctx = Ctx(role="contributor", user=ME)
    assert "visibility" not in tools.call(ikb, ctx, "session_new", {"label": "Mine"})
    run("kind", "set", "shared", "--owner", ME)
    kb = KB(ikb.root)
    held = Lock(kb, "busy")
    held.__enter__()
    threading.Timer(0.6, lambda: held.__exit__(None, None, None)).start()
    res = tools.call(kb, ctx, "session_new", {"label": "Shared"})
    assert res["status"] == "success" and res["visibility"] == "every reader of this knowledge base can read this session"


def test_a_failing_layer_search_is_a_note_naming_the_layer_and_local_still_contributes(ikb, run, use):
    from fedhelpers import subscribe
    script = use(ChatScript([{"text": "no citations"}], extract=items()))
    kb = harness(subscribe(ikb, {"name": "lab", "path": str(ikb.root.parent / "no-such-lab")}))
    sid = start(run)
    res = converse.turn(kb, sid, "Thinking aloud about triage and pull requests.", ME)
    assert res["status"] == "success"
    assert any("search of layer lab failed" in n for n in res["notes"])
    assert any(r["layer"] == "local" for r in script.calls[0]["user"]["fact_pack"])
    plan = converse.plan(kb, sid, "triage pull requests", ME)
    assert any("layer lab" in n for n in plan["notes"]) and plan["fact_pack"]["records"] >= 1
