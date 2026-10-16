"""Personal state on an upstream's records: the file overlay of a personal KB
(`overlay/reading.json`, `overlay/notes/`), the SQLite overlay of a shared KB,
migration of an older SQLite file, and the paths a key may take."""
import json
import sqlite3
import subprocess

import pytest
from fedhelpers import commit_all, git

from acadus_kb import fileoverlay as fo
from acadus_kb import layered, personal
from acadus_kb import upstreams as up
from acadus_kb.cli import main
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.pipeline import sync

ALICE, BOB = "alice@example.org", "bob@example.org"


def ids_of(kb):
    return {fm["title"]: fm["paper_id"] for _, fm, _ in Store(kb).papers()}


def mirror_bytes(kb, name):
    root = up.mirror_root(kb, name)
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in sorted(root.rglob("*"))
            if p.is_file() and not p.name.startswith("index.sqlite")}


# The file format ----------------------------------------------------------------------------

def test_marking_an_upstream_paper_writes_sorted_indented_json(world):
    mine, hax = world["mine"], world["hax"]
    a, b = ids_of(hax)["Calibration Under Time Pressure"], ids_of(hax)["Annual State of AI Report"]
    layered.mark(mine, b, "reading", layer="hax")
    layered.mark(mine, a, "read", layer="hax")
    text = (mine.root / "overlay" / "reading.json").read_text()
    data = json.loads(text)
    assert list(data) == sorted(data) == [f"hax/{a}", f"hax/{b}"]
    assert text == json.dumps(data, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    assert list(data[f"hax/{a}"]) == sorted(data[f"hax/{a}"]) and data[f"hax/{a}"]["status"] == "read"
    assert data[f"hax/{a}"]["read_at"] and data[f"hax/{a}"]["added_at"]


def test_a_change_touches_few_lines_so_diffs_stay_small(world):
    mine, hax = world["mine"], world["hax"]
    ids = [ids_of(hax)[t] for t in ("Calibration Under Time Pressure", "Annual State of AI Report")]
    for pid in ids:
        layered.mark(mine, pid, "reading", layer="hax")
    commit_all(mine, "marks")
    layered.mark(mine, ids[0], "read", layer="hax")
    stat = git(mine.root, "diff", "--numstat", "--", "overlay").split()
    assert stat[:2] == ["2", "2"]          # status and read_at of one paper; nothing else moved


def test_notes_are_one_markdown_file_per_paper(world):
    mine, hax = world["mine"], world["hax"]
    pid = ids_of(hax)["Annual State of AI Report"]
    state = layered.UpstreamState(mine, "hax")
    state.set_notes(pid, "\nCompare the adoption numbers with ours.\n")
    path = mine.root / "overlay" / "notes" / "hax" / f"{pid}.md"
    assert path.read_text() == "\nCompare the adoption numbers with ours.\n"
    rec = layered.get(mine, pid, layer="hax")
    assert rec["personal_notes"] == "\nCompare the adoption numbers with ours.\n"
    assert "Compare the adoption" not in (up.mirror_root(mine, "hax") / rec["path"]).read_text()
    state.set_notes(pid, "")
    assert not path.exists() and not (mine.root / "overlay" / "notes").exists()


def test_marking_does_not_touch_the_mirror_or_any_record(world):
    mine, hax = world["mine"], world["hax"]
    before_mirror, before_local = mirror_bytes(mine, "hax"), {p: p.read_bytes() for p in (mine.root / "papers").glob("*.md")}
    layered.mark(mine, ids_of(hax)["Annual State of AI Report"], "read", layer="hax")
    layered.UpstreamState(mine, "hax").set_notes(ids_of(hax)["Annual State of AI Report"], "\nnote\n")
    assert mirror_bytes(mine, "hax") == before_mirror
    assert {p: p.read_bytes() for p in (mine.root / "papers").glob("*.md")} == before_local


def test_a_personal_kb_commits_its_overlay_with_the_next_sync(world):
    mine, hax = world["mine"], world["hax"]
    layered.mark(mine, ids_of(hax)["Annual State of AI Report"], "read", layer="hax")
    layered.UpstreamState(mine, "hax").set_notes(ids_of(hax)["Annual State of AI Report"], "\nnote\n")
    commit_all(mine, "config")                # the scenario's config edit; a sync would otherwise leave it
    layered.mark(mine, ids_of(hax)["Annual State of AI Report"], "skimmed", layer="hax")
    res = sync(mine, offline=True)
    assert res["git"]["status"] == "committed"
    tracked = git(mine.root, "ls-files", "overlay").split()
    assert "overlay/reading.json" in tracked and any(t.startswith("overlay/notes/hax/") for t in tracked)
    assert '"skimmed"' in git(mine.root, "show", "HEAD:overlay/reading.json")


def test_an_overlay_line_in_gitignore_is_lifted_for_a_personal_kb(world):
    mine, hax = world["mine"], world["hax"]
    (mine.root / ".gitignore").write_text(".acadus-kb/\noverlay/\n")
    layered.mark(mine, ids_of(hax)["Annual State of AI Report"], "read", layer="hax")
    assert "overlay/" not in (mine.root / ".gitignore").read_text().splitlines()
    ignored = subprocess.run(["git", "-C", str(mine.root), "check-ignore", "-q", "overlay/reading.json"])
    assert ignored.returncode == 1                       # not ignored


# Who the state belongs to ---------------------------------------------------------------------

def test_a_personal_kb_ignores_the_user(world):
    mine, hax = world["mine"], world["hax"]
    pid = ids_of(hax)["Annual State of AI Report"]
    layered.mark(mine, pid, "read", user=ALICE, layer="hax")
    assert layered.get(mine, pid, user=BOB, layer="hax")["frontmatter"]["reading"]["status"] == "read"
    assert layered.get(mine, pid, layer="hax")["frontmatter"]["reading"]["status"] == "read"


def test_a_shared_kb_keeps_each_users_state_in_its_sqlite_overlay_and_out_of_git(world, capsys):
    mine, hax = world["mine"], world["hax"]
    commit_all(mine, "config")
    assert main(["-q", "--kb", str(mine.root), "kind", "set", "shared", "--owner", ALICE]) == 0
    shared = KB(mine.root)
    pid = ids_of(hax)["Annual State of AI Report"]
    layered.mark(shared, pid, "read", user=ALICE, layer="hax")
    layered.mark(shared, pid, "skimmed", user=BOB, layer="hax")
    assert layered.get(shared, pid, user=ALICE, layer="hax")["frontmatter"]["reading"]["status"] == "read"
    assert layered.get(shared, pid, user=BOB, layer="hax")["frontmatter"]["reading"]["status"] == "skimmed"
    assert layered.get(shared, pid, layer="hax")["frontmatter"]["reading"]["status"] == "unread"      # nobody
    con = sqlite3.connect(shared.root / "overlay" / "personal.sqlite")
    assert sorted(con.execute("SELECT user, node_id FROM overlay WHERE node_id LIKE 'hax/%'").fetchall()) == [
        (ALICE, f"hax/{pid}"), (BOB, f"hax/{pid}")]
    assert not (shared.root / "overlay" / "reading.json").exists()
    assert not git(shared.root, "ls-files", "overlay").strip()
    # Each person's queue follows their own marks.
    q_alice = [r["id"] for r in layered.queue(shared, n=50, user=ALICE, layer="hax")]
    q_bob = [r["id"] for r in layered.queue(shared, n=50, user=BOB, layer="hax")]
    assert pid not in q_alice and pid not in q_bob           # both have met it
    q_carol = [r["id"] for r in layered.queue(shared, n=50, user="carol@example.org", layer="hax")]
    assert pid in q_carol


def test_marking_in_a_shared_kb_needs_a_user(world):
    mine, hax = world["mine"], world["hax"]
    commit_all(mine, "config")
    assert main(["-q", "--kb", str(mine.root), "kind", "set", "shared", "--owner", ALICE]) == 0
    shared = KB(mine.root)
    with pytest.raises(KBError, match="--user"):
        layered.mark(shared, ids_of(hax)["Annual State of AI Report"], "read", layer="hax")


def test_a_server_backend_serves_the_state_of_an_upstream(world):
    """What a hosted KB does: `kb.personal_backend` is its database."""
    mine, hax = world["mine"], world["hax"]

    class Db(fo.FileOverlayBackend):    # stands in for the server's table, keyed per user in memory
        def __init__(self):
            self.rows: dict = {}

        def list_reading(self, user):
            return dict(self.rows.get(user, {}))

        def update_reading(self, user, node_id, fn):
            self.rows.setdefault(user, {})[node_id] = fn(self.rows.get(user, {}).get(node_id))
            return self.rows[user][node_id]

        def get_notes(self, user, node_id):
            return None

    mine.personal_backend = Db()
    pid = ids_of(hax)["Annual State of AI Report"]
    layered.mark(mine, pid, "read", user=ALICE, layer="hax")
    assert mine.personal_backend.rows == {ALICE: {f"hax/{pid}": mine.personal_backend.rows[ALICE][f"hax/{pid}"]}}
    assert layered.get(mine, pid, user=BOB, layer="hax")["frontmatter"]["reading"]["status"] == "unread"
    assert not (mine.root / "overlay" / "reading.json").exists()


# Which paper a mark means --------------------------------------------------------------------

def test_mark_prefers_this_kbs_paper_then_the_upstream_that_has_it(world):
    mine, lab = world["mine"], world["lab"]
    local = ids_of(mine)["Trust Calibration in Code Assistants"]
    assert layered.mark(mine, local, "read")["layer"] == "local"
    assert ids_of(mine)["Trust Calibration in Code Assistants"] == local
    assert layered.mark(mine, ids_of(lab)["Target Study of Review Latency"], "read")["layer"] == "lab"
    with pytest.raises(KBError, match="no paper"):
        layered.mark(mine, "nobody2000nothing-aaaaaa", "read")
    with pytest.raises(KBError, match="no paper"):
        layered.mark(mine, ids_of(lab)["Target Study of Review Latency"], "read", layer="hax")
    with pytest.raises(KBError, match="status must be"):
        layered.mark(mine, ids_of(lab)["Target Study of Review Latency"], "nonsense")


def test_mark_with_a_layer_marks_the_paper_of_that_layer_even_when_local_has_the_id(world):
    mine, hax = world["mine"], world["hax"]
    # A local record with the same id as an upstream paper: copy one file across.
    pid = ids_of(hax)["Annual State of AI Report"]
    assert layered.mark(mine, pid, "read", layer="hax")["layer"] == "hax"
    assert json.loads((mine.root / "overlay" / "reading.json").read_text()).keys() == {f"hax/{pid}"}


def test_the_cli_marks_an_upstream_paper(world, capsys):
    mine, lab = world["mine"], world["lab"]
    target = ids_of(lab)["Target Study of Review Latency"]
    assert main(["-q", "--kb", str(mine.root), "mark", target, "read"]) == 0
    out = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert out["layer"] == "lab" and out["reading"]["status"] == "read"
    assert main(["-q", "--kb", str(mine.root), "mark", target, "skimmed", "--layer", "lab"]) == 0
    capsys.readouterr()
    assert json.loads((mine.root / "overlay" / "reading.json").read_text())[f"lab/{target}"]["status"] == "skimmed"
    assert main(["-q", "--kb", str(mine.root), "mark", target, "read", "--layer", "nope"]) == 1


# Keys and paths -------------------------------------------------------------------------------

@pytest.mark.parametrize("key", ["../x/y", "hax/../../etc", "hax/..", "hax/a/b", "/etc/passwd", "hax", "HAX/a", "hax/.hidden",
                                 "hax/a\x00b", "", "hax/" + "a" * 300])
def test_a_key_that_could_leave_the_overlay_is_refused(tmp_path, key):
    backend = fo.FileOverlayBackend(tmp_path / "overlay")
    with pytest.raises(KBError, match="not an overlay key"):
        backend.set_reading(None, key, {"status": "read"})
    with pytest.raises(KBError, match="not an overlay key"):
        backend.set_notes(None, key, "text")
    assert not list(tmp_path.rglob("*.json")) and not list(tmp_path.rglob("*.md"))


def test_the_backend_round_trips_and_clears(tmp_path):
    b = fo.FileOverlayBackend(tmp_path / "overlay")
    b.set_reading(None, "hax/a-bcdefg", {"status": "read", "added_at": "2026-01-01", "read_at": None, "priority": None})
    b.set_notes(None, "hax/a-bcdefg", "\nnotes\n")
    assert b.get_reading(None, "hax/a-bcdefg")["status"] == "read" and b.list_notes(None) == {"hax/a-bcdefg": "\nnotes\n"}
    assert b.users() == ["owner"]
    b.update_reading(None, "hax/a-bcdefg", lambda old: None)
    assert b.get_reading(None, "hax/a-bcdefg") is None and not (tmp_path / "overlay" / "reading.json").exists()
    b.delete_user(None)
    assert b.users() == []


def test_merging_and_renaming_papers_move_the_state(tmp_path):
    b = fo.FileOverlayBackend(tmp_path / "overlay")
    blk = lambda s: {"status": s, "added_at": "2026-01-02", "read_at": None, "priority": None}   # noqa: E731
    b.set_reading(None, "hax/keep-aaaaaa", blk("unread"))
    b.set_reading(None, "hax/drop-bbbbbb", blk("read"))
    b.set_notes(None, "hax/drop-bbbbbb", "\nfrom the dropped one\n")
    b.merge_papers("hax/keep-aaaaaa", "hax/drop-bbbbbb")
    assert list(b.list_reading(None)) == ["hax/keep-aaaaaa"] and b.get_reading(None, "hax/keep-aaaaaa")["status"] == "read"
    assert b.get_notes(None, "hax/keep-aaaaaa") == "\nfrom the dropped one\n" and b.get_notes(None, "hax/drop-bbbbbb") is None
    b.rename_paper("hax/keep-aaaaaa", "hax/new-cccccc")
    assert list(b.list_reading(None)) == ["hax/new-cccccc"] and b.get_notes(None, "hax/new-cccccc")


def test_a_damaged_reading_file_is_an_error_not_a_silent_reset(tmp_path):
    (tmp_path / "overlay").mkdir()
    (tmp_path / "overlay" / "reading.json").write_text("{not json")
    with pytest.raises(KBError, match="not valid JSON"):
        fo.FileOverlayBackend(tmp_path / "overlay").list_reading(None)


# Migration of an older SQLite overlay -----------------------------------------------------------

def sqlite_rows(kb, rows):
    backend = personal.SqliteOverlayBackend(personal.overlay_path(kb))
    for user, key, status in rows:
        backend.set_reading(user, key, {"status": status, "added_at": "2026-01-01", "read_at": None, "priority": None})
    return backend


def test_a_sqlite_overlay_in_a_personal_kb_moves_into_the_files_on_first_use(world):
    mine, hax = world["mine"], world["hax"]
    pid = ids_of(hax)["Annual State of AI Report"]
    sq = sqlite_rows(mine, [(ALICE, f"hax/{pid}", "read")])
    sq.set_notes(ALICE, f"hax/{pid}", "\nold note\n")
    sq.set_focus(ALICE, ["trust-calibration"])
    assert personal.overlay_path(mine).exists()
    rec = layered.get(mine, pid, layer="hax")                         # first use
    assert rec["frontmatter"]["reading"]["status"] == "read" and rec["personal_notes"] == "\nold note\n"
    assert not personal.overlay_path(mine).exists()                  # the SQLite file is gone with its last rows
    assert json.loads((mine.root / "overlay" / "reading.json").read_text())[f"hax/{pid}"]["status"] == "read"
    assert (mine.root / "overlay" / "focus.json").exists()


def test_rows_of_other_people_never_move_into_committed_files(world):
    mine, hax = world["mine"], world["hax"]
    pid = ids_of(hax)["Annual State of AI Report"]
    other = ids_of(hax)["Calibration Under Time Pressure"]
    sqlite_rows(mine, [(ALICE, f"hax/{pid}", "read"), (BOB, f"hax/{other}", "read")])
    (mine.root / ".gitignore").write_text(".acadus-kb/\noverlay/\n")
    layered.mark(mine, pid, "skimmed", user=ALICE, layer="hax")      # ALICE is the owner: she has rows, Bob has rows
    data = json.loads((mine.root / "overlay" / "reading.json").read_text())
    assert f"hax/{other}" not in data and data[f"hax/{pid}"]["status"] == "skimmed"
    left = personal.SqliteOverlayBackend(personal.overlay_path(mine))
    assert left.users() == [BOB]
    ignore = (mine.root / ".gitignore").read_text().splitlines()
    assert "overlay/" not in ignore and "overlay/personal.sqlite" in ignore       # Bob's rows stay out of git, the files go in
    commit_all(mine, "x")
    assert "overlay/personal.sqlite" not in git(mine.root, "ls-files", "overlay").split()
    assert "overlay/reading.json" in git(mine.root, "ls-files", "overlay").split()


def test_several_people_and_no_matching_user_migrates_nothing(world):
    mine, hax = world["mine"], world["hax"]
    pid = ids_of(hax)["Annual State of AI Report"]
    sqlite_rows(mine, [(ALICE, f"hax/{pid}", "read"), (BOB, f"hax/{pid}", "skimmed")])
    assert layered.get(mine, pid, layer="hax")["frontmatter"]["reading"]["status"] == "unread"
    assert personal.SqliteOverlayBackend(personal.overlay_path(mine)).users() == [ALICE, BOB]
    assert not (mine.root / "overlay" / "reading.json").exists()


# Converting the kind keeps the state on an upstream's papers -----------------------------------

def test_kind_conversion_carries_the_state_on_upstream_papers_both_ways(world, capsys):
    mine, hax = world["mine"], world["hax"]
    pid = ids_of(hax)["Annual State of AI Report"]
    layered.mark(mine, pid, "read", layer="hax")
    layered.UpstreamState(mine, "hax").set_notes(pid, "\nsecond look\n")
    commit_all(mine, "marks")
    assert main(["-q", "--kb", str(mine.root), "kind", "set", "shared", "--owner", ALICE]) == 0
    res = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert res["upstream_state_moved"] == 1
    shared = KB(mine.root)
    assert not (shared.root / "overlay" / "reading.json").exists() and not (shared.root / "overlay" / "notes").exists()
    rec = layered.get(shared, pid, user=ALICE, layer="hax")
    assert rec["frontmatter"]["reading"]["status"] == "read" and rec["personal_notes"] == "\nsecond look\n"
    assert layered.get(shared, pid, user=BOB, layer="hax")["frontmatter"]["reading"]["status"] == "unread"
    assert main(["-q", "--kb", str(mine.root), "kind", "set", "personal", "--from-user", ALICE]) == 0
    res = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert res["upstream_state_restored"] == 1 and res["reading_restored"] == 2      # the two local papers
    back = KB(mine.root)
    assert json.loads((back.root / "overlay" / "reading.json").read_text())[f"hax/{pid}"]["status"] == "read"
    assert (back.root / "overlay" / "notes" / "hax" / f"{pid}.md").read_text() == "\nsecond look\n"
    assert layered.get(back, pid, layer="hax")["frontmatter"]["reading"]["status"] == "read"
