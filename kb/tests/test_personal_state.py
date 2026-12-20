"""Personal state behind one interface: the file backend (a personal KB), the
overlay backend (a shared KB), kind conversion, and every reader and writer
that touches reading status, notes, or focus concepts. Output of a personal
KB against the pre-multi-tenancy code is pinned in test_golden_personal.py."""
import asyncio
import json
import subprocess
from pathlib import Path

import pytest
from helpers import LOREM, FakeModel
from test_golden_personal import IDS, TOKEN, cli, golden_kb, mcp_call, papers_bytes  # noqa: F401

from acadus_kb import personal, recordtext
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider

ALICE = "alice@example.org"
BOB = "bob@example.org"
NOTE = "My private reading notes on r1."


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=True).stdout


def git_init(root):
    git(root, "init", "-q")
    git(root, "config", "user.email", "t@example.org")
    git(root, "config", "user.name", "t")
    (root / ".gitignore").write_text(".acadus-kb/\ninbox/*\n")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "base")


def tree(root: Path) -> dict[str, bytes]:
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in sorted(root.rglob("*"))
            if p.is_file() and ".git/" not in p.as_posix() and ".acadus-kb/" not in p.as_posix()}


@pytest.fixture
def gkb(golden_kb):  # noqa: F811
    """The frozen fixture KB in a git repo."""
    git_init(golden_kb.root)
    return golden_kb


@pytest.fixture
def shared(gkb, capsys):
    """The fixture KB converted to shared, alice as owner."""
    res = cli(capsys, "kind", "set", "shared", "--owner", ALICE)
    assert res["status"] == "success", res
    return KB(gkb.root)


def mark_as(kb, user, pid, status, priority=None):
    return personal.for_kb(kb, user).mark(pid, status, priority)


def sections_notes(kb, pid):
    return recordtext.split_notes((kb.root / Store(kb).paper_rel(pid)).read_text())[1]


# Conversion -------------------------------------------------------------------------

@pytest.mark.parametrize("form", ['[ kb ]\nname = "Golden KB"\n', 'kb = { name = "Golden KB" }\n'])
def test_kind_set_refuses_a_config_it_cannot_edit_before_writing_anything(gkb, capsys, form):
    cfg = gkb.root / "acadus-kb.toml"
    cfg.write_text(form + cfg.read_text().split("shard_papers_by_year = false\n", 1)[1].replace("[provider]", "[provider]", 1)
                   if form.startswith("[") else form + "[provider]\nkind = \"claude-cli\"\nclaude_bin = \"/nonexistent/claude\"\n")
    git(gkb.root, "add", "-A")
    git(gkb.root, "commit", "-qm", "odd config")
    before = tree(gkb.root)
    with pytest.raises(KBError, match="cannot be edited safely"):
        from acadus_kb import convert
        convert.to_shared(KB(gkb.root), ALICE)
    assert tree(gkb.root) == before and git(gkb.root, "status", "--porcelain").strip() == ""
    assert not (gkb.root / "overlay").exists()


def test_kind_set_personal_refuses_an_uneditable_config_with_the_overlay_and_records_untouched(shared):
    from acadus_kb import convert
    mark_as(shared, ALICE, IDS["r2"], "read")
    cfg = shared.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace("[kb]", "[ kb ]", 1))
    git(shared.root, "add", "-A")
    git(shared.root, "commit", "-qm", "odd config")
    before = tree(shared.root)
    overlay_before = personal.for_kb(KB(shared.root), ALICE).get_notes(IDS["r1"])
    with pytest.raises(KBError, match="cannot be edited safely"):
        convert.to_personal(KB(shared.root), ALICE)
    assert tree(shared.root) == before and personal.for_kb(KB(shared.root), ALICE).get_notes(IDS["r1"]) == overlay_before
    assert ALICE in personal.backend_for(KB(shared.root)).users()


def test_round_trip_restores_every_byte(gkb, capsys):
    before = tree(gkb.root)
    assert "human_reviewed: true" in before[f"papers/{IDS['r3']}.md"].decode()
    assert NOTE.encode() in before[f"papers/{IDS['r1']}.md"]
    res = cli(capsys, "kind", "set", "shared", "--owner", ALICE.upper())
    assert res["status"] == "success" and res["owner"] == ALICE
    assert res["reading_moved"] == 6 and res["notes_moved"] == 2 and res["commit"]
    mid = tree(gkb.root)
    for pid in IDS.values():
        text = mid[f"papers/{pid}.md"].decode()
        assert "\nreading:" not in text and "\nadded_at: 2026-01-" in text
    assert NOTE.encode() not in mid[f"papers/{IDS['r1']}.md"]
    assert "overlay/personal.sqlite" in mid
    assert cli(capsys, "validate")["status"] == "success"
    assert git(gkb.root, "status", "--porcelain") == ""

    res = cli(capsys, "kind", "set", "personal", "--from-user", ALICE)
    assert res["status"] == "success" and res["reading_restored"] == 6 and res["notes_restored"] == 2
    after = tree(gkb.root)
    assert not any(k.startswith("overlay/") for k in after)
    config_before, config_after = before.pop("acadus-kb.toml").decode(), after.pop("acadus-kb.toml").decode()
    assert config_after.replace('kind = "personal"\n', "") == config_before.replace('kind = "personal"\n', "")
    assert after == before
    assert cli(capsys, "validate")["status"] == "success"
    assert git(gkb.root, "status", "--porcelain") == ""


def test_conversion_keeps_the_index_free_of_personal_state(shared, capsys):
    assert shared.kind == "shared"
    rows = cli(capsys, "sql", "SELECT id, status, json FROM nodes WHERE kind = 'paper'")["rows"]
    assert len(rows) == 6
    for r in rows:
        assert r["status"] is None and "reading" not in json.loads(r["json"])
    assert cli(capsys, "search", "private reading notes")["results"] == []
    blob = shared.index_path.read_bytes()
    assert NOTE.encode() not in blob
    for f in shared.index_path.parent.glob("index.sqlite-*"):
        assert NOTE.encode() not in f.read_bytes()


def test_keep_notes_as_team_notes(gkb, capsys):
    before = tree(gkb.root)
    res = cli(capsys, "kind", "set", "shared", "--owner", ALICE, "--keep-notes-as-team-notes")
    assert res["notes_moved"] == 0 and res["notes_kept_as_team_notes"] == 2
    kb = KB(gkb.root)
    assert NOTE in sections_notes(kb, IDS["r1"])
    got = cli(capsys, "get", IDS["r1"], "--user", BOB)
    assert NOTE in got["sections"]["Notes"] and got["personal_notes"] == ""
    assert personal.for_kb(kb, ALICE).get_notes(IDS["r1"]) is None
    cli(capsys, "kind", "set", "personal", "--from-user", ALICE)
    after = tree(gkb.root)
    for k in before:
        if k != "acadus-kb.toml":
            assert after[k] == before[k], k


def test_conversion_refuses_on_a_dirty_tree(gkb, capsys):
    before = tree(gkb.root)
    (gkb.root / "scratch.txt").write_text("x")
    res = cli(capsys, "kind", "set", "shared", "--owner", ALICE)
    assert res["status"] == "failure" and "uncommitted changes" in res["reason"] and "scratch.txt" in res["reason"]
    (gkb.root / "scratch.txt").unlink()
    p = gkb.root / "papers" / f"{IDS['r1']}.md"
    p.write_text(p.read_text() + "edit\n")
    res = cli(capsys, "kind", "set", "shared", "--owner", ALICE)
    assert res["status"] == "failure" and "uncommitted changes" in res["reason"]
    p.write_bytes(before[f"papers/{IDS['r1']}.md"])
    assert tree(gkb.root) == before and KB(gkb.root).kind == "personal"


def test_conversion_back_refuses_on_a_dirty_tree(shared, capsys):
    (shared.root / "scratch.txt").write_text("x")
    res = cli(capsys, "kind", "set", "personal", "--from-user", ALICE)
    assert res["status"] == "failure" and "uncommitted changes" in res["reason"]
    assert KB(shared.root).kind == "shared"


def test_conversion_argument_errors(gkb, capsys):
    assert "--owner" in cli(capsys, "kind", "set", "shared")["reason"]
    assert "already personal" in cli(capsys, "kind", "set", "personal", "--from-user", ALICE)["reason"]
    assert "--from-user" in cli(capsys, "kind", "set", "shared", "--owner", ALICE, "--from-user", BOB)["reason"]
    assert cli(capsys, "kind", "show")["kind"] == "personal"
    cli(capsys, "kind", "set", "shared", "--owner", ALICE)
    assert cli(capsys, "kind", "show")["kind"] == "shared"
    assert "already shared" in cli(capsys, "kind", "set", "shared", "--owner", ALICE)["reason"]
    res = cli(capsys, "kind", "set", "personal", "--from-user", BOB)
    assert res["status"] == "failure" and ALICE in res["reason"]
    assert "not 'bob'" in cli(capsys, "kind", "set", "personal", "--from-user", "bob")["reason"]


def test_a_record_that_cannot_round_trip_stops_the_conversion(gkb, capsys):
    p = gkb.root / "papers" / f"{IDS['other']}.md"
    text = p.read_text()
    flow = text.replace("reading:\n  status: reading\n  added_at: 2026-01-09\n  read_at: null\n  priority: 3\n",
                        "reading: {status: reading, added_at: 2026-01-09, read_at: null, priority: 3}\n")
    assert flow != text
    p.write_text(flow)
    git(gkb.root, "commit", "-qam", "flow style")
    before = tree(gkb.root)
    res = cli(capsys, "kind", "set", "shared", "--owner", ALICE)
    assert res["status"] == "failure" and "without changing bytes" in res["reason"] and IDS["other"] in res["reason"]
    assert tree(gkb.root) == before and KB(gkb.root).kind == "personal"
    assert git(gkb.root, "status", "--porcelain") == ""


def test_focus_concepts_move_with_the_owner(gkb, capsys):
    cfg = gkb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace("concepts = []", 'concepts = ["pull-request-triage"]'))
    git(gkb.root, "commit", "-qam", "focus")
    cli(capsys, "kind", "set", "shared", "--owner", ALICE)
    kb = KB(gkb.root)
    assert kb.config.get("focus.concepts") == []
    assert personal.for_kb(kb, ALICE).focus_concepts() == ["pull-request-triage"]
    assert personal.for_kb(kb, BOB).focus_concepts() == []
    assert personal.for_kb(kb, None).focus_concepts() == []
    mine = {r["id"]: r for r in cli(capsys, "queue", "--user", ALICE)["queue"]}
    theirs = {r["id"]: r for r in cli(capsys, "queue", "--user", BOB)["queue"]}
    assert mine[IDS["target"]]["focus_concepts"] == ["pull-request-triage"]
    assert theirs[IDS["target"]]["focus_concepts"] == []
    cli(capsys, "kind", "set", "personal", "--from-user", ALICE)
    assert KB(gkb.root).config.get("focus.concepts") == ["pull-request-triage"]


# Two users on one shared KB ------------------------------------------------------------------

def test_two_users_each_see_only_their_own_state(shared, capsys):
    target = IDS["target"]
    assert mark_as(shared, BOB, target, "read")["reading"]["status"] == "read"
    assert mark_as(shared, ALICE, target, "skimmed", 2)["reading"]["priority"] == 2
    files_before = papers_bytes(shared)

    for user, status in ((ALICE, "skimmed"), (BOB, "read")):
        got = cli(capsys, "get", target, "--user", user)
        assert got["frontmatter"]["reading"]["status"] == status
        assert list(got["frontmatter"]).index("reading") > list(got["frontmatter"]).index("added_at")
    anon = cli(capsys, "get", target)
    assert "reading" not in anon["frontmatter"] and "personal_notes" not in anon
    # The queue: bob has read the target, so it is out of his queue; alice's still lists the other unread papers.
    q_bob = [r["id"] for r in cli(capsys, "queue", "--user", BOB)["queue"]]
    q_alice = [r["id"] for r in cli(capsys, "queue", "--user", ALICE)["queue"]]
    assert target not in q_bob and target not in q_alice
    assert IDS["sixth"] in q_alice and IDS["r1"] in q_bob and IDS["r1"] not in q_alice

    c = web_client_for(shared)
    for user, status in ((ALICE, "skimmed"), (BOB, "read")):
        h = {"x-test-user": user}
        rows = {p["id"]: p["reading"]["status"] for p in c.get("/api/papers", headers=h).json()}
        assert rows[target] == status
        read = [p["id"] for p in c.get("/api/papers?status=read", headers=h).json()]
        assert read == ([IDS["r2"], IDS["r1"]] if user == ALICE else [target])
        assert c.get(f"/api/get/{target}", headers=h).json()["frontmatter"]["reading"]["status"] == status
    ov_a = c.get("/api/overview", headers={"x-test-user": ALICE}).json()["counts"]
    ov_b = c.get("/api/overview", headers={"x-test-user": BOB}).json()["counts"]
    assert (ov_a["unread"], ov_a["reading"]) == (1, 1) and (ov_b["unread"], ov_b["reading"]) == (5, 0)
    assert ov_a["papers"] == ov_b["papers"] == 6

    holder = {"user": ALICE}
    from acadus_kb.mcp_server import build_server
    server = build_server(shared, user=lambda: holder["user"])
    assert mcp_call(server, "get", {"id": target})["frontmatter"]["reading"]["status"] == "skimmed"
    holder["user"] = BOB
    assert mcp_call(server, "get", {"id": target})["frontmatter"]["reading"]["status"] == "read"
    assert mcp_call(server, "mark", {"paper_id": IDS["other"], "status": "read"})["reading"]["status"] == "read"
    assert [r["id"] for r in mcp_call(server, "queue", {})["queue"]][0] != IDS["other"]
    holder["user"] = ALICE
    assert mcp_call(server, "get", {"id": IDS["other"]})["frontmatter"]["reading"]["status"] == "reading"
    assert papers_bytes(shared) == files_before, "marking must not write any record file"


def web_client_for(kb):
    from starlette.testclient import TestClient
    from acadus_kb.web import build_app
    app = build_app(kb, TOKEN, user=lambda request: request.headers.get("x-test-user"))
    return TestClient(app, base_url="http://127.0.0.1", headers={"x-acadus-token": TOKEN})


def test_queue_weights_follow_the_asking_users_read_papers(shared, capsys):
    """Alice read r1 and r2, which cite the target; bob read nothing."""
    alice = {r["id"]: r for r in cli(capsys, "queue", "--user", ALICE)["queue"]}
    bob = {r["id"]: r for r in cli(capsys, "queue", "--user", BOB)["queue"]}
    assert alice[IDS["target"]]["breakdown"]["cited_by_read"] == 2
    assert bob[IDS["target"]]["breakdown"]["cited_by_read"] == 0
    assert alice[IDS["target"]]["score"] > bob[IDS["target"]]["score"]
    mark_as(shared, BOB, IDS["r3"], "read")
    bob = {r["id"]: r for r in cli(capsys, "queue", "--user", BOB)["queue"]}
    assert bob[IDS["target"]]["breakdown"]["cited_by_read"] == 1
    assert [r["priority"] for r in cli(capsys, "queue", "--user", ALICE)["queue"] if r["id"] == IDS["sixth"]] == [1.5]
    assert [r["priority"] for r in cli(capsys, "queue", "--user", BOB)["queue"] if r["id"] == IDS["sixth"]] == [None]


def test_mark_without_a_user_fails_clearly(shared, capsys, monkeypatch):
    res = cli(capsys, "mark", IDS["target"], "read")
    assert res["status"] == "failure" and "shared" in res["reason"] and "--user EMAIL" in res["reason"]
    c = web_client_for(shared)
    r = c.post("/api/mark", json={"paper_id": IDS["target"], "status": "read"})
    assert r.status_code == 400 and "shared" in r.json()["error"]
    from acadus_kb.mcp_server import build_server
    with pytest.raises(Exception) as raised:
        asyncio.run(build_server(shared).call_tool("mark", {"paper_id": IDS["target"], "status": "read"}))
    assert "shared" in str(raised.value.__cause__)
    assert personal.for_kb(shared, None).list_reading() == {}
    # An unknown paper and a bad status are still reported as such.
    assert "no paper" in cli(capsys, "mark", "nobody2000nothing-aaaaaa", "read", "--user", BOB)["reason"]
    # ACADUS_USER stands in for --user.
    monkeypatch.setenv("ACADUS_USER", BOB)
    assert cli(capsys, "mark", IDS["target"], "reading")["reading"]["status"] == "reading"
    assert personal.for_kb(shared, BOB).get_reading(IDS["target"])["status"] == "reading"


def test_reads_without_a_user_see_everything_unread(shared, capsys):
    rows = cli(capsys, "queue")["queue"]
    assert len(rows) == 6 and all(r["breakdown"]["cited_by_read"] == 0 for r in rows)
    c = web_client_for(shared)
    assert {p["reading"]["status"] for p in c.get("/api/papers").json()} == {"unread"}
    assert c.get("/api/overview").json()["counts"]["unread"] == 6


def test_user_context_forms(shared):
    class Ctx:
        email = "  Carol@Example.ORG "
    assert personal.user_email(Ctx()) == "carol@example.org"
    assert personal.user_email(None) is None and personal.user_email("  ") is None
    mark_as(shared, Ctx(), IDS["target"], "read")
    assert personal.for_kb(shared, "carol@example.org").get_reading(IDS["target"])["status"] == "read"
    with pytest.raises(KBError, match="email"):
        personal.user_email("carol")


def test_sql_search_and_resources_expose_nobodys_state(shared, capsys):
    mark_as(shared, BOB, IDS["target"], "read")
    personal.for_kb(shared, BOB).set_notes(IDS["target"], "\nbob secret note zebra\n")
    for sqltext in ("SELECT * FROM nodes", "SELECT * FROM nodes_fts", "SELECT text FROM chunks", "SELECT * FROM meta",
                    "SELECT path FROM files"):
        dump = json.dumps(cli(capsys, "sql", sqltext, "--limit", "500")["rows"])
        assert "zebra" not in dump and NOTE not in dump and '"read_at"' not in dump and "reading:" not in dump, sqltext
    assert cli(capsys, "sql", "SELECT count(*) AS n FROM nodes WHERE kind = 'paper' AND status IS NOT NULL")["rows"][0]["n"] == 0
    assert "overlay" not in json.dumps(cli(capsys, "sql", "SELECT path FROM files")["rows"])
    assert "no such table" in cli(capsys, "sql", "SELECT * FROM overlay")["reason"]
    assert cli(capsys, "sql", "ATTACH 'overlay/personal.sqlite' AS o")["status"] == "failure"
    for term in ("zebra", "private reading notes"):
        assert cli(capsys, "search", term)["results"] == []
    from acadus_kb.mcp_server import build_server
    server = build_server(shared)
    assert mcp_call(server, "search", {"query": "zebra"})["results"] == []
    text = list(asyncio.run(server.read_resource(f"kb://papers/{IDS['target']}.md")))[0].content
    assert "zebra" not in text and "reading:" not in text
    with pytest.raises(Exception):
        list(asyncio.run(server.read_resource("kb://overlay/personal.sqlite")))
    # The raw files hold none of it either.
    for p in shared.root.rglob("*"):
        if p.is_file() and ".git/" not in p.as_posix() and p.parent.name != "overlay" and ".acadus-kb" not in p.as_posix():
            assert b"zebra" not in p.read_bytes(), p


def test_team_notes_are_the_notes_section(shared, capsys):
    rel = Store(shared).paper_rel(IDS["r1"])
    p = shared.root / rel
    p.write_text(p.read_text() + "\nTeam note: the baseline is unfair.\n")
    for user in (ALICE, BOB, None):
        argv = ["get", IDS["r1"]] + (["--user", user] if user else [])
        got = cli(capsys, *argv)
        assert "baseline is unfair" in got["sections"]["Notes"]
    assert cli(capsys, "get", IDS["r1"], "--user", ALICE)["personal_notes"] == f"\n{NOTE}\n\nSecond paragraph.\n"
    assert cli(capsys, "get", IDS["r1"], "--user", BOB)["personal_notes"] == ""
    assert [h["id"] for h in cli(capsys, "search", "baseline unfair")["results"]] == [IDS["r1"]]
    personal.for_kb(shared, BOB).set_notes(IDS["r1"], "bob only")
    assert cli(capsys, "get", IDS["r1"], "--user", ALICE)["personal_notes"].startswith(f"\n{NOTE}")
    assert cli(capsys, "validate")["status"] == "success"


def test_validator_rejects_a_reading_block_in_a_shared_kb(shared, capsys):
    p = shared.root / "papers" / f"{IDS['target']}.md"
    p.write_text(p.read_text().replace("added_at: 2026-01-05\n", "reading:\n  status: read\n  added_at: 2026-01-05\n"))
    res = cli(capsys, "validate")
    assert res["status"] == "failure"
    assert any("shared knowledge base keeps no `reading` block" in e and IDS["target"] in e for e in res["errors"])
    # Through the gate: a writer that adds one is stopped.
    from acadus_kb.records import update_paper
    from acadus_kb.render import Labels
    from acadus_kb.validate import Validator
    p.write_text(p.read_text().replace("reading:\n  status: read\n  added_at: 2026-01-05\n", "added_at: 2026-01-05\n"))
    store = Store(shared)
    update_paper(store, IDS["target"], lambda fm: fm.update(reading={"status": "read", "added_at": "2026-01-05"}), Labels.from_store(store),
                 machine=False)
    assert store.commit(Validator(shared))["status"] == "failure"
    assert "reading:" not in p.read_text()


def test_a_personal_record_still_needs_its_reading_block(gkb, capsys):
    p = gkb.root / "papers" / f"{IDS['target']}.md"
    p.write_text(p.read_text().replace("reading:\n  status: unread\n  added_at: 2026-01-05\n  read_at: null\n  priority: null\n", ""))
    res = cli(capsys, "validate")
    assert res["status"] == "failure" and any("reading" in e for e in res["errors"])


def test_a_converted_record_re_renders_to_the_same_bytes(shared):
    """`added_at` sits where `reading` stood, so the writers keep the layout."""
    from acadus_kb.records import update_paper
    from acadus_kb.render import Labels
    store = Store(shared)
    for pid in IDS.values():
        update_paper(store, pid, lambda fm: None, Labels.from_store(store), machine=False)
    assert store.changed() == []


def test_a_shared_kb_never_commits_its_overlay(shared, capsys):
    assert git(shared.root, "ls-files", "overlay") == ""
    assert "overlay/" in (shared.root / ".gitignore").read_text().splitlines()
    mark_as(shared, BOB, IDS["target"], "read")
    assert (shared.root / "overlay" / "personal.sqlite").exists()
    assert git(shared.root, "status", "--porcelain") == ""
    from acadus_kb.team import finish_run, owned_paths
    assert "overlay" not in owned_paths(shared)
    assert finish_run(shared, {})["status"] == "nothing-to-commit"
    # Even a sync that changes records and auto-commits leaves it out.
    p = shared.root / "papers" / f"{IDS['target']}.md"
    p.write_text(p.read_text() + "team note\n")
    assert finish_run(shared, {})["status"] == "committed"
    assert git(shared.root, "ls-files", "overlay") == ""
    assert cli(capsys, "validate")["status"] == "success"


def test_a_personal_kb_still_commits_its_overlay(gkb):
    personal.SqliteOverlayBackend(personal.overlay_path(gkb)).set_notes(ALICE, IDS["r1"], "n")
    from acadus_kb.team import finish_run, owned_paths
    assert "overlay" in owned_paths(gkb)
    assert finish_run(gkb, {})["status"] == "committed"
    assert git(gkb.root, "ls-files", "overlay").strip() == "overlay/personal.sqlite"


def test_conversion_untracks_an_overlay_that_was_tracked(gkb, capsys):
    personal.SqliteOverlayBackend(personal.overlay_path(gkb)).set_notes(BOB, IDS["r1"], "bob")
    git(gkb.root, "add", "-A")
    git(gkb.root, "commit", "-qm", "overlay tracked")
    assert git(gkb.root, "ls-files", "overlay").strip()
    assert cli(capsys, "kind", "set", "shared", "--owner", ALICE)["status"] == "success"
    assert git(gkb.root, "ls-files", "overlay") == "" and git(gkb.root, "status", "--porcelain") == ""
    assert personal.for_kb(KB(gkb.root), BOB).get_notes(IDS["r1"]) == "bob"
    # Bob's row remains, so going personal keeps the ignore line.
    res = cli(capsys, "kind", "set", "personal", "--from-user", ALICE)
    assert res["left_in_overlay"] == [BOB]
    assert "overlay/" in (gkb.root / ".gitignore").read_text().splitlines()
    assert git(gkb.root, "ls-files", "overlay") == ""


def test_validate_reports_a_tracked_overlay_in_a_shared_kb(shared, capsys):
    mark_as(shared, BOB, IDS["target"], "read")
    git(shared.root, "add", "-f", "overlay/personal.sqlite")
    res = cli(capsys, "validate")
    assert res["status"] == "failure"
    assert any(e.startswith("overlay/personal.sqlite: tracked by git") for e in res["errors"])
    git(shared.root, "rm", "--cached", "-q", "overlay/personal.sqlite")
    assert cli(capsys, "validate")["status"] == "success"


def test_init_of_a_shared_kb_ignores_the_overlay(tmp_path):
    from acadus_kb.init import init
    root = tmp_path / "team"
    init(root, kind="shared")
    kb = KB(root)
    assert kb.kind == "shared" and "overlay/" in (root / ".gitignore").read_text().splitlines()
    mark_as_new = personal.for_kb(kb, ALICE)
    assert mark_as_new.focus_concepts() == []
    assert 'kind = "shared"' in (root / "acadus-kb.toml").read_text()
    personal.SqliteOverlayBackend(personal.overlay_path(kb)).set_focus(ALICE, ["x"])
    assert git(root, "status", "--porcelain") == ""


def test_focus_command_in_a_personal_kb_edits_the_config(gkb, capsys):
    assert cli(capsys, "focus", "show")["focus"] == []
    assert cli(capsys, "focus", "set", "pull-request-triage", "code-review")["focus"] == ["pull-request-triage", "code-review"]
    assert 'concepts = ["pull-request-triage", "code-review"]' in (gkb.root / "acadus-kb.toml").read_text()
    assert any(r["focus_concepts"] for r in cli(capsys, "queue")["queue"])
    assert "not concepts" in cli(capsys, "focus", "set", "nonsense")["reason"]
    assert "usage" in cli(capsys, "focus", "set")["reason"]
    assert cli(capsys, "focus", "clear")["focus"] == []
    assert "concepts = []" in (gkb.root / "acadus-kb.toml").read_text()


def test_focus_command_in_a_shared_kb_is_per_user(shared, capsys):
    cfg_before = (shared.root / "acadus-kb.toml").read_text()
    assert cli(capsys, "focus", "set", "code-review", "--user", BOB)["focus"] == ["code-review"]
    assert cli(capsys, "focus", "show", "--user", BOB)["focus"] == ["code-review"]
    assert cli(capsys, "focus", "show", "--user", ALICE)["focus"] == []
    assert cli(capsys, "focus", "show")["focus"] == []
    assert "shared" in cli(capsys, "focus", "set", "code-review")["reason"]
    assert (shared.root / "acadus-kb.toml").read_text() == cfg_before
    bob = {r["id"]: r for r in cli(capsys, "queue", "--user", BOB)["queue"]}
    assert bob[IDS["target"]]["focus_concepts"] == ["pull-request-triage"]  # a child of code-review
    alice = {r["id"]: r for r in cli(capsys, "queue", "--user", ALICE)["queue"]}
    assert alice[IDS["target"]]["focus_concepts"] == []
    assert cli(capsys, "focus", "clear", "--user", BOB)["focus"] == []


def test_invalid_kind_is_an_error(kb):
    cfg = kb.root / "acadus-kb.toml"
    assert KB(kb.root).kind == "personal"
    cfg.write_text(cfg.read_text().replace('kind = "personal"', 'kind = "group"'))
    with pytest.raises(KBError, match="personal, shared"):
        KB(kb.root).kind


def test_new_kb_template_names_the_kind(tmp_path):
    from acadus_kb.init import init
    init(tmp_path / "fresh", git=False)
    assert 'kind = "personal"' in (tmp_path / "fresh" / "acadus-kb.toml").read_text()


# Pipeline edge cases in a shared KB --------------------------------------------------------------

@pytest.fixture
def shared_empty(kb):
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('kind = "personal"', 'kind = "shared"'))
    return KB(kb.root)


def _bib(kb, name="r.bib", status="read"):
    (kb.root / "inbox" / name).write_text(
        f"@article{{a, title={{Alpha Study of Flaky Tests}}, author={{Knuth, Donald}}, year={{2021}}, doi={{10.5555/a.1}}, readstatus={{{status}}}}}\n"
        "@article{b, title={Beta Study of Slow Builds}, author={Hopper, Grace}, year={2022}, doi={10.5555/b.1}}\n")


def test_bibtex_reading_status_goes_to_the_syncing_user(shared_empty, run):
    kb = shared_empty
    _bib(kb)
    res = run("sync", "--offline", "--user", BOB)
    assert len(res["new_papers"]) == 2 and res["intake"]["reading_marked"] == 1
    store = Store(kb)
    for _, fm, _ in store.papers():
        assert "reading" not in fm and fm["added_at"]
    flaky = next(fm["paper_id"] for _, fm, _ in store.papers() if "Flaky" in fm["title"])
    assert personal.for_kb(kb, BOB).get_reading(flaky)["status"] == "read"
    assert personal.for_kb(kb, ALICE).get_reading(flaky) is None
    assert run("validate")["status"] == "success"


def test_bibtex_reading_status_without_a_user_is_dropped_and_reported(shared_empty, run):
    kb = shared_empty
    _bib(kb)
    res = run("sync", "--offline")
    assert res["intake"]["reading_status_dropped"] == 1 and "reading_marked" not in res["intake"]
    assert all("reading" not in fm for _, fm, _ in Store(kb).papers())
    assert personal.SqliteOverlayBackend(personal.overlay_path(kb)).users() == []
    assert not (kb.root / "overlay").exists()
    from acadus_kb.kb import load_run_logs
    assert any(e["event"] == "reading-status-dropped" for e in load_run_logs(kb)[-1]["events"])


def test_add_status_flag_uses_the_user(shared_empty, run, tmp_path):
    kb = shared_empty
    bib = tmp_path / "one.bib"
    bib.write_text("@article{z, title={Gamma Study of Merge Conflicts}, author={Lamport, Leslie}, year={2020}, doi={10.5555/g.1}}\n")
    res = run("add", str(bib), "--offline", "--status", "skimmed", "--user", ALICE)
    pid = res["new_papers"][0]
    assert personal.for_kb(kb, ALICE).get_reading(pid)["status"] == "skimmed"
    assert personal.for_kb(kb, BOB).get_reading(pid) is None
    fm, _ = Store(kb).doc(Store(kb).paper_rel(pid))
    assert "reading" not in fm


def test_zotero_candidate_creates_a_record_without_reading(shared_empty):
    from acadus_kb.sources import Candidate
    kb = shared_empty
    cand = Candidate(source="zotero", origin="zotero:ABCD1234", title="Delta Study of Code Search", authors=["Ada Lovelace"], year=2019,
                     source_ids={"zotero": "ABCD1234", "doi": "10.5555/z.1"})
    res = sync(kb, offline=True, include_sources=False, extra_candidates=[cand], provider=ScriptedProvider(FakeModel({})))
    assert len(res["new_papers"]) == 1
    fm, _ = Store(kb).doc(Store(kb).paper_rel(res["new_papers"][0]))
    assert "reading" not in fm and fm["added_at"]
    assert "reading_status_dropped" not in res["intake"]
    assert personal.for_kb(kb, BOB).reading_for(fm)["status"] == "unread"


def test_heal_in_a_shared_kb_never_adds_a_reading_block(shared_empty, run):
    from acadus_kb.heal import heal
    kb = shared_empty
    pid = run("add", "10.5555/heal.9", "--offline")["new_papers"][0]
    text = (LOREM * 12).strip()
    res = heal(kb, pid, text=text, offline=True, provider=ScriptedProvider(FakeModel({})))
    assert res["status"] in ("success", "partial"), res
    fm, _ = Store(kb).doc(Store(kb).paper_rel(pid))
    assert "reading" not in fm and fm["added_at"]
    assert run("validate")["status"] == "success"


def test_brief_of_a_shared_kb_has_no_reading_queue(shared, capsys):
    res = cli(capsys, "brief", "--offline", "--since", "2026-01-01")
    brief = (shared.root / res["path"]).read_text()
    assert "## Reading queue" not in brief and "## New papers" in brief
    assert f"[[papers/{IDS['target']}]]" in brief


def test_added_at_feeds_dates_in_a_shared_kb(shared, capsys):
    from acadus_kb import query
    events = query.timeline(shared, "pull-request-triage")
    assert sorted(e["date"] for e in events if e.get("paper_id")) == ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08",
                                                                     "2026-01-09", "2026-01-10"]
    c = web_client_for(shared)
    added = [p["reading"]["added_at"] for p in c.get("/api/papers", headers={"x-test-user": BOB}).json()]
    assert added[0] == "2026-01-10" and added[-1] == "2026-01-05"


# dedupe, rename, rollback -------------------------------------------------------------------------

def _approve_merge(shared, capsys, keep, drop):
    from acadus_kb.mcp_server import file_external_proposal
    out = file_external_proposal(shared, "dedupe-papers", {"keep": keep, "drop": drop}, "same paper", [])
    assert out["status"] == "success", out
    res = cli(capsys, "proposals", "approve", out["proposal"])
    assert res["status"] == "success", res


def test_merging_two_papers_folds_each_users_state_separately(shared, capsys):
    keep, drop = IDS["target"], IDS["r1"]
    # alice (owner) has r1 read and the target unread; bob marks them the other way round.
    mark_as(shared, BOB, keep, "read")
    mark_as(shared, BOB, drop, "skimmed")
    mark_as(shared, ALICE, keep, "reading", 4)
    personal.for_kb(shared, BOB).set_notes(drop, "bob note on the dropped paper")
    personal.for_kb(shared, BOB).set_notes(keep, "bob note on the kept paper")
    _approve_merge(shared, capsys, keep, drop)
    alice, bob = personal.for_kb(shared, ALICE), personal.for_kb(shared, BOB)
    assert alice.get_reading(keep)["status"] == "read"
    assert alice.get_reading(keep)["priority"] == 4
    assert alice.get_reading(drop) is None
    assert bob.get_reading(keep)["status"] == "read" and bob.get_reading(drop) is None
    assert bob.get_notes(keep) == "bob note on the kept paper\n\nbob note on the dropped paper"
    assert alice.get_notes(keep) == f"\n{NOTE}\n\nSecond paragraph.\n"
    assert alice.get_notes(drop) is None
    backend = personal.backend_for(shared)
    assert all(drop not in backend.list_reading(u) and drop not in backend.list_notes(u) for u in backend.users())
    fm, _ = Store(shared).doc(Store(shared).paper_rel(keep))
    assert "reading" not in fm and fm["added_at"] == "2026-01-05"
    assert cli(capsys, "validate")["status"] == "success"


def test_merge_moves_state_when_only_the_dropped_paper_had_any(shared, capsys):
    keep, drop = IDS["sixth"], IDS["other"]
    mark_as(shared, BOB, drop, "reading", 2)
    _approve_merge(shared, capsys, keep, drop)
    block = personal.for_kb(shared, BOB).get_reading(keep)
    assert block["status"] == "reading" and block["priority"] == 2
    # Alice had a row on both: the further-along status wins, the kept paper's priority stays.
    mine = personal.for_kb(shared, ALICE).get_reading(keep)
    assert mine["status"] == "reading" and mine["priority"] == 1.5


def test_a_rejected_merge_leaves_the_overlay_alone(shared):
    from acadus_kb.ops import merge_papers
    from acadus_kb.render import Labels
    keep, drop = IDS["target"], IDS["r1"]
    mark_as(shared, BOB, drop, "read")
    store = Store(shared)
    merge_papers(store, keep, drop, Labels.from_store(store))
    res = store.commit(lambda s, changed: ["rejected for the test"])
    assert res["status"] == "failure"
    assert personal.for_kb(shared, BOB).get_reading(drop)["status"] == "read"
    assert personal.for_kb(shared, BOB).get_reading(keep) is None
    store.discard()
    assert Store(shared).paper_rel(drop)


def test_renaming_a_paper_renames_its_overlay_rows(shared):
    from acadus_kb.ops import rename_paper
    from acadus_kb.render import Labels
    old, new = IDS["other"], "knuth2021renamed-aaaaaa"
    mark_as(shared, BOB, old, "read")
    store = Store(shared)
    rename_paper(store, old, new, Labels.from_store(store))
    assert store.commit()["status"] == "success"
    assert personal.for_kb(shared, BOB).get_reading(new)["status"] == "read"
    assert personal.for_kb(shared, ALICE).get_reading(new)["status"] == "reading"
    assert personal.for_kb(shared, BOB).get_reading(old) is None


def test_merge_in_a_personal_kb_still_combines_the_reading_blocks(gkb):
    from acadus_kb.ops import merge_papers
    from acadus_kb.render import Labels
    store = Store(gkb)
    merge_papers(store, IDS["other"], IDS["r1"], Labels.from_store(store))
    assert store.commit()["status"] == "success"
    fm, _ = Store(gkb).doc(Store(gkb).paper_rel(IDS["other"]))
    assert fm["reading"] == {"status": "read", "added_at": "2026-01-06", "read_at": "2026-02-02", "priority": 3}


# strip_personal ----------------------------------------------------------------------------------

def test_strip_personal_removes_only_personal_state(gkb):
    text = (gkb.root / "papers" / f"{IDS['r1']}.md").read_text()
    stripped = personal.strip_personal(text)
    assert "reading:" not in stripped and NOTE not in stripped and stripped.rstrip().endswith("## Notes")
    assert stripped.count("\n") < text.count("\n")
    keep = [l for l in text.splitlines() if l not in ("reading:", "  status: read", "  added_at: 2026-01-06", "  read_at: 2026-02-02",
                                                     "  priority: null") and NOTE not in l and "Second paragraph" not in l]
    assert [l for l in stripped.splitlines() if l.strip()] == [l for l in keep if l.strip()]
    kept = personal.strip_personal(text, keep_team_notes=True)
    assert NOTE in kept and "reading:" not in kept
    assert personal.strip_personal(personal.strip_personal(text)) == stripped


def test_strip_personal_on_a_shared_record_drops_added_at(shared):
    text = (shared.root / "papers" / f"{IDS['r1']}.md").read_text()
    assert "\nadded_at: 2026-01-06\n" in text
    assert "added_at" not in personal.strip_personal(text)
    fm = {"paper_id": "x", "reading": {"status": "read"}, "added_at": "2026-01-01", "title": "T"}
    assert personal.strip_personal_frontmatter(fm) == {"paper_id": "x", "title": "T"}
    assert "reading" in fm


# The backends themselves ------------------------------------------------------------------------

def test_sqlite_backend_reads_never_create_the_file(tmp_path):
    path = tmp_path / "overlay" / "personal.sqlite"
    b = personal.SqliteOverlayBackend(path)
    assert b.get_reading(ALICE, "p") is None and b.list_reading(ALICE) == {} and b.users() == [] and b.get_focus(ALICE) == []
    b.merge_papers("a", "b")
    b.rename_paper("a", "b")
    assert not path.parent.exists()
    assert b.remove_if_empty() is False


def test_sqlite_backend_round_trip_and_cleanup(tmp_path):
    path = tmp_path / "overlay" / "personal.sqlite"
    b = personal.SqliteOverlayBackend(path)
    block = {"status": "read", "added_at": "2026-01-01", "read_at": None, "priority": 2.5}
    b.set_reading(ALICE, "p", block)
    b.set_notes(ALICE, "p", "\nnote\n")
    b.set_reading(BOB, "p", None)
    assert b.get_reading(ALICE, "p") == block and list(b.get_reading(ALICE, "p")) == list(block)
    assert b.get_notes(ALICE, "p") == "\nnote\n" and b.get_notes(BOB, "p") is None
    b.set_reading(ALICE, "p", None)
    assert b.get_notes(ALICE, "p") == "\nnote\n" and b.get_reading(ALICE, "p") is None
    assert b.update_reading(BOB, "q", lambda old: {"status": "read" if old is None else "x"})["status"] == "read"
    b.set_focus(ALICE, ["a", "b"])
    assert b.users() == [ALICE, BOB] and b.get_focus(ALICE) == ["a", "b"]
    assert list(path.parent.iterdir()) == [path], "one file, no journal left behind"
    b.delete_user(ALICE)
    assert b.users() == [BOB] and b.remove_if_empty() is False
    b.delete_user(BOB)
    assert b.remove_if_empty() is True and not path.parent.exists()


def test_file_state_round_trips_through_the_interface(gkb):
    state = personal.for_kb(gkb, "anyone@example.org")
    assert state.kind == "file"
    assert state.get_reading(IDS["r1"])["status"] == "read" and state.get_reading("missing") is None
    assert state.list_reading()[IDS["other"]]["priority"] == 3
    assert state.get_notes(IDS["other"]) == "\nSkim again before citing.\n"
    assert IDS["target"] not in state.list_notes()
    state.set_notes(IDS["target"], "\nnew note\n")
    assert state.get_notes(IDS["target"]) == "\nnew note\n"
    block = {"status": "reading", "added_at": "2026-01-05", "read_at": None, "priority": 7}
    assert state.set_reading(IDS["target"], block) == block
    assert state.get_reading(IDS["target"]) == block
    state.set_focus_concepts(["code-review"])
    assert KB(gkb.root).config.get("focus.concepts") == ["code-review"] and state.focus_concepts() == ["code-review"]
    with pytest.raises(KBError):
        state.set_notes("missing", "x")


def test_overlay_in_a_personal_kb_changes_nothing(gkb, capsys):
    before = {k: cli(capsys, *a) for k, a in {"queue": ("queue",), "get": ("get", IDS["r1"])}.items()}
    b = personal.SqliteOverlayBackend(personal.overlay_path(gkb))
    b.set_reading(ALICE, IDS["target"], {"status": "read", "added_at": "x", "read_at": None, "priority": None})
    b.set_notes(ALICE, IDS["r1"], "other note")
    assert {k: cli(capsys, *a) for k, a in {"queue": ("queue",), "get": ("get", IDS["r1"])}.items()} == before
    assert cli(capsys, "validate")["status"] == "success"
    assert cli(capsys, "reindex")["status"] == "success"


def test_a_server_backend_can_replace_the_sqlite_file(shared):
    """The interface is all `OverlayBackend` needs: a dict-backed stand-in
    serves a KB through `kb.personal_backend`, and nothing touches overlay/."""
    class Memory(personal.OverlayBackend):
        def __init__(self):
            self.r, self.n, self.f = {}, {}, {}
        def get_reading(self, user, node_id): return self.r.get((user, node_id))
        def list_reading(self, user): return {k[1]: v for k, v in self.r.items() if k[0] == user}
        def set_reading(self, user, node_id, reading): self.r[(user, node_id)] = reading
        def update_reading(self, user, node_id, fn):
            self.r[(user, node_id)] = new = fn(self.r.get((user, node_id)))
            return new
        def get_notes(self, user, node_id): return self.n.get((user, node_id))
        def list_notes(self, user): return {k[1]: v for k, v in self.n.items() if k[0] == user}
        def set_notes(self, user, node_id, text): self.n[(user, node_id)] = text
        def get_focus(self, user): return self.f.get(user, [])
        def set_focus(self, user, slugs): self.f[user] = slugs
        def users(self): return sorted({k[0] for k in self.r})
        def delete_user(self, user): self.r = {k: v for k, v in self.r.items() if k[0] != user}
        def merge_papers(self, keep, drop): pass
        def rename_paper(self, old, new): pass
    overlay_before = (shared.root / "overlay" / "personal.sqlite").read_bytes()
    shared.personal_backend = mem = Memory()
    mark_as(shared, "dan@example.org", IDS["target"], "read")
    assert mem.get_reading("dan@example.org", IDS["target"])["status"] == "read"
    from acadus_kb.queue import reading_queue
    assert IDS["target"] not in [r["id"] for r in reading_queue(shared, user="dan@example.org")]
    assert IDS["r1"] in [r["id"] for r in reading_queue(shared, user="dan@example.org")]
    assert (shared.root / "overlay" / "personal.sqlite").read_bytes() == overlay_before
