"""Session seeding: an opening context for a session that costs nothing (no model call), stored in the record as
`seed`, shown at the top of the session, and read by the model on every later turn
(src/acadus_kb/ideation/sessions.py, converse.py, cli.py, tools.py, webapi.py, trajectory.py)."""
import io
import sys

import pytest
from test_ideation_conversation import SAID, ChatScript, front, harness, items, start, validate
from test_ideation_records import ME
from test_ideation_web import PREFIX, local

from acadus_kb import providers, tools
from acadus_kb.ideation import sessions
from acadus_kb.ideation import trajectory as traj
from acadus_kb.kb import KB, Store
from acadus_kb.tools import Ctx

SEED = "This session is about result-triage-cut-latency-q7m2xa (idea-triage-bots-k3x9q2@2): it contradicted the idea."
SOURCE = "result-triage-cut-latency-q7m2xa"


@pytest.fixture
def ikb(golden_kb, run, monkeypatch):
    monkeypatch.setenv("ACADUS_USER", ME)
    assert run("extensions", "enable", "ideation")["status"] == "success"
    return KB(golden_kb.root)


@pytest.fixture
def use(monkeypatch):
    def install(script):
        monkeypatch.setattr(providers, "get_provider", lambda kb: script)
        return script
    return install


@pytest.fixture
def skb(ikb, run):
    assert run("kind", "set", "shared", "--owner", ME)["status"] == "success"
    return KB(ikb.root)


def seeded(run, *extra, title="Discuss"):
    res = run("ideation", "session", "new", "--title", title, *extra)
    assert res["status"] == "success", res
    return res["session"]


def test_a_session_without_a_seed_is_byte_for_byte_what_it_was(ikb, run):
    sid = start(run)
    text = (ikb.root / "sessions" / f"{sid}.md").read_text(encoding="utf-8")
    assert "seed" not in front(ikb, sid)
    assert "Context" not in text
    assert text.split("## Transcript\n", 1)[1] == "_No turns yet._\n\n## Notes\n"
    assert validate(ikb) == []


def test_seeding_by_cli_stores_the_context_and_calls_no_model(ikb, run, use):
    script = use(ChatScript([], extract=items()))
    sid = seeded(run, "--seed", SEED, "--seed-source", SOURCE)
    assert script.calls == [] and script.chats == []
    fm = front(ikb, sid)
    assert fm["seed"]["text"] == SEED and fm["seed"]["source"] == SOURCE and fm["seed"]["by"] == ME
    assert fm["turns"] == [] and fm["participants"] == [{"id": ME}]
    text = (ikb.root / "sessions" / f"{sid}.md").read_text(encoding="utf-8")
    body = text.split("## Transcript\n", 1)[1]
    assert body.index(f"**Context, {ME}") < body.index("_No turns yet._")
    assert f"from {SOURCE}" in body and f"> {SEED}" in body
    assert validate(ikb) == []
    assert run("ideation", "session", "list")["sessions"][0]["turns"] == 0
    shown = run("ideation", "session", "show", sid)
    assert shown["frontmatter"]["seed"]["text"] == SEED
    got = tools.call(ikb, Ctx(), "get", {"id": sid})
    assert got["frontmatter"]["seed"]["source"] == SOURCE and got["turns"] == []


def test_the_seed_reads_from_a_file_and_from_stdin(ikb, run, tmp_path, monkeypatch):
    f = tmp_path / "seed.txt"
    f.write_text("From a file.\r\nSecond line.\n", encoding="utf-8")
    assert front(ikb, seeded(run, "--seed", f"@{f}"))["seed"]["text"] == "From a file.\nSecond line."
    monkeypatch.setattr(sys, "stdin", io.StringIO("From stdin."))
    assert front(ikb, seeded(run, "--seed", "@-"))["seed"]["text"] == "From stdin."
    assert run("ideation", "session", "new", "--seed", f"@{tmp_path / 'missing.txt'}")["status"] == "failure"


def test_the_seed_is_refused_when_empty_too_long_or_with_a_heading(ikb, run):
    before = len(list((ikb.root / "sessions").glob("*.md"))) if (ikb.root / "sessions").exists() else 0
    for args in (("--seed", "   "), ("--seed", "fine\n## Notes\nbreak"), ("--seed", "x" * 8001),
                 ("--seed-source", SOURCE), ("--seed", "ok", "--seed-source", "two\nlines"),
                 ("--seed", "ok", "--seed-source", "y" * 201)):
        res = run("ideation", "session", "new", *args)
        assert res["status"] == "failure", args
    assert "8000" in run("ideation", "session", "new", "--seed", "x" * 8001)["reason"]
    assert "## " in run("ideation", "session", "new", "--seed", "a\n## b")["reason"]
    after = len(list((ikb.root / "sessions").glob("*.md"))) if (ikb.root / "sessions").exists() else 0
    assert after == before
    assert len(front(ikb, seeded(run, "--seed", "x" * 8000))["seed"]["text"]) == 8000


def test_the_limit_is_a_setting(ikb, run):
    cfg = ikb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[ideation]\nmax_seed_chars = 50\n")
    assert run("ideation", "session", "new", "--seed", "x" * 51)["status"] == "failure"
    assert run("ideation", "session", "new", "--seed", "x" * 50)["status"] == "success"


def test_the_seed_tool_and_the_web_route(ikb, run, use):
    script = use(ChatScript([], extract=items()))
    out = tools.call(ikb, Ctx(role="contributor", user=ME), "session_new",
                     {"label": "By an agent", "seed": SEED, "seed_source": SOURCE})
    assert out["status"] == "success" and out["seeded"] is True and script.calls == [] and script.chats == []
    fm = front(ikb, out["session"])
    assert fm["seed"]["text"] == SEED and fm["seed"]["source"] == SOURCE
    bad = tools.call(ikb, Ctx(role="contributor", user=ME), "session_new", {"label": "x", "seed": "## no"})
    assert bad["status"] == "failure" and "## " in bad["error"]
    assert "seeded" not in tools.call(ikb, Ctx(role="contributor", user=ME), "session_new", {"label": "plain"})
    made = local(ikb).post(f"{PREFIX}/sessions", json={"title": "Web", "seed": SEED}).json()
    assert front(ikb, made["session"])["seed"] == {"text": SEED, "by": ME, "at": front(ikb, made["session"])["seed"]["at"]}
    assert local(ikb).post(f"{PREFIX}/sessions", json={"seed": "## no"}).status_code == 400
    assert validate(ikb) == []


def test_the_seed_is_in_the_prompt_of_every_later_turn_whatever_the_context_window(ikb, run, use):
    script = use(ChatScript([{"text": f"reply {i}"} for i in range(1, 4)], extract=items()))
    harness(ikb)
    cfg = ikb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[ideation]\ncontext_turns = 1\n")
    sid = seeded(run, "--seed", SEED, "--seed-source", SOURCE)
    run("ideation", "say", sid, SAID)
    first = script.chats[0]["messages"][0]["content"]
    assert first.startswith(f"Context this session was started with (from {SOURCE}), written by {ME}:\n{SEED}\n")
    assert first.endswith(f"New turn [1] from {ME}:\n{SAID}")
    run("ideation", "say", sid, "second")
    run("ideation", "say", sid, "third")
    last = script.chats[2]["messages"][0]["content"]
    assert SEED in last and "[1]" not in last.split("New turn")[0]          # the window dropped turn 1, not the seed
    assert script.calls[0]["user"]["session_context"] == SEED
    plan = run("ideation", "say", sid, "more", "--plan")
    assert plan["question_chars"] > len(SEED)
    assert front(ikb, sid)["seed"]["text"] == SEED and validate(ikb) == []


def test_a_session_without_a_seed_sends_the_same_prompt_as_before(ikb, run, use):
    script = use(ChatScript([{"text": "r"}], extract=items()))
    harness(ikb)
    sid = start(run)
    run("ideation", "say", sid, SAID)
    assert script.chats[0]["messages"][0]["content"] == f"New turn [1] from {ME}:\n{SAID}"
    assert "session_context" not in script.calls[0]["user"]


def test_group_and_shared_sessions_seed_the_same_way(skb, run, use):
    script = use(ChatScript([{"text": "r"}], extract=items()))
    harness(skb)
    sid = seeded(run, "--group", "--seed", SEED, "--seed-source", SOURCE)
    fm = front(skb, sid)
    assert fm["kind"] == "group" and fm["seed"]["text"] == SEED and fm["turns"] == []
    assert script.calls == [] and script.chats == []
    run("ideation", "say", sid, SAID)
    assert SEED in script.chats[0]["messages"][0]["content"]
    assert front(skb, seeded(run, "--seed", SEED))["seed"]["text"] == SEED        # a plain chat on a shared KB
    assert validate(skb) == []


def test_the_seed_cannot_change_after_the_session_is_made(ikb, run):
    sid = seeded(run, "--seed", SEED)
    old = front(ikb, sid)
    for changed in ({**old, "seed": {**old["seed"], "text": "other"}},
                    {k: v for k, v in old.items() if k != "seed"}):
        assert any("seed cannot change" in p for p in sessions.history_problems(old, changed))
    assert sessions.history_problems(old, {**old, "turns": [{"n": 1, "speaker": ME, "text": "hi", "at": "t"}]}) == []
    # a hand-edited record that adds a heading or empties the seed is caught by the validator
    path = ikb.root / "sessions" / f"{sid}.md"
    path.write_text(path.read_text().replace(SEED, "x\n## Notes\ny", 1), encoding="utf-8")
    assert validate(ikb)


def test_the_trajectory_names_where_a_seeded_session_came_from(ikb, run):
    sid = seeded(run, "--seed", SEED, "--seed-source", SOURCE)
    plain = start(run, "Plain")
    store = Store(ikb)
    fm = {"created_at": "2026-01-01T00:00:00Z", "sources": [{"session": sid, "turns": []}, {"session": plain, "turns": []}]}
    seeded_ev, plain_ev = traj._session_events(store, fm)
    assert seeded_ev["seed_source"] == SOURCE and "seed_source" not in plain_ev
