"""Hosted KB folders: creation, import from a folder (personal into shared,
with the owner's state moving into the database), deletion, the snapshot
tarball, and the overlay of a hosted KB through `open_kb`."""
import io
import json
import os
import tarfile

import pytest
import test_personal_state as m3
from server_support import git, sa
from test_golden_personal import IDS, golden_kb  # noqa: F401

from acadus_kb import personal
from acadus_kb.kb import KB, KBError
from acadus_kb.server import db as D, hosting

ALICE, BOB = "alice@example.org", "bob@example.org"
NOTE = m3.NOTE


def members(data: bytes) -> dict[str, bytes]:
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as t:
        return {m.name: (t.extractfile(m).read() if m.isfile() else b"") for m in t.getmembers()}


# Creating and deleting -------------------------------------------------------------------------

def test_create_a_shared_kb(org):
    res = org.root().post("/api/admin/kbs", json={"slug": "hall", "name": "HALL", "owner": ALICE})
    assert res.status_code == 201 and res.json()["kind"] == "shared"
    root = org.folder("hall")
    kb = KB(root)
    assert kb.kind == "shared" and kb.config.get("kb.name") == "HALL"
    assert "overlay/" in (root / ".gitignore").read_text().splitlines()
    assert git(root, "status", "--porcelain") == "" and git(root, "log", "--oneline").strip()
    assert org.admin.list_grants("hall")[0]["principal"] == ALICE
    assert org.root().post("/api/admin/kbs", json={"slug": "hall"}).status_code == 409
    assert org.root().post("/api/admin/kbs", json={"slug": "../hall"}).status_code == 400


def test_open_kb_keeps_each_persons_overlay_in_the_database(org):
    org.kb("hall", owner=ALICE)
    org.admin.add_user("test", BOB)
    row = org.admin.get_kb("hall")
    a = hosting.open_kb(org.cfg, org.db, row, user=ALICE)
    b = hosting.open_kb(org.cfg, org.db, row, user=BOB)
    personal.for_kb(a, ALICE).set_notes("p1", "alice only")
    personal.for_kb(b, BOB).set_notes("p1", "bob only")
    assert personal.for_kb(a, ALICE).get_notes("p1") == "alice only"
    assert personal.for_kb(b, BOB).get_notes("p1") == "bob only"
    with pytest.raises(KBError, match="another person"):
        personal.for_kb(a, BOB).get_notes("p1")
    assert not personal.overlay_path(a).exists()


def test_delete_moves_the_folder_and_removes_rows(org):
    org.kb("hall", owner=ALICE)
    scoped = org.as_user(ALICE, kb="hall")
    row = org.admin.get_kb("hall")
    from acadus_kb.server.overlay import DbOverlayBackend
    DbOverlayBackend(org.db, row["id"]).set_notes(ALICE, "p", "x")
    r = org.as_user(ALICE).delete("/kb/hall/api/kb")
    assert r.status_code == 200
    moved = r.json()["folder_moved_to"]
    assert moved and (org.cfg.data_dir / "deleted") in [p for p in __import__("pathlib").Path(moved).parents]
    assert not org.folder("hall").exists()
    assert scoped.get("/api/me").status_code == 401, "KB-scoped tokens go with the KB"
    with org.db.read() as con:
        for t in (D.grants, D.overlays, D.kbs):
            assert con.execute(sa.select(sa.func.count()).select_from(t)).scalar() == 0
    assert org.as_user(ALICE).get("/kb/hall/api/info").status_code == 404
    org.kb("hall", owner=ALICE)   # the slug is free again


def test_hosted_personal_kb(org):
    res = org.kb("u-alice", owner=ALICE, kind="personal")
    assert res["kind"] == "personal" and KB(org.folder("u-alice")).kind == "personal"
    with pytest.raises(KBError, match="owner"):
        org.admin.create_kb("test", None, "u-nobody", kind="personal")


# Importing -------------------------------------------------------------------------------------

@pytest.fixture
def personal_folder(golden_kb):  # noqa: F811
    m3.git_init(golden_kb.root)
    return golden_kb.root


def test_import_a_personal_kb_as_shared(org, personal_folder):
    src_before = m3.tree(personal_folder)
    (personal_folder / ".env").write_text("ANTHROPIC_API_KEY=sk-should-never-travel\n")
    hook = personal_folder / ".git" / "hooks" / "post-checkout"
    hook.write_text("#!/bin/sh\ntouch \"$GIT_DIR/../hook-ran\"\n")
    hook.chmod(0o755)
    (personal_folder / "scratch.md").write_text("uncommitted")
    res = org.admin.create_kb("test", None, "hall", "HALL", "shared", ALICE, str(personal_folder))
    info = res["import"]
    assert info["converted"] == {"reading_moved": 6, "notes_moved": 2, "focus_concepts_moved": 0}
    assert info["overlay_moved"] == {ALICE: {"reading": 6, "notes": 2, "focus": 0}}
    assert "scratch.md" in info["not_imported_uncommitted"]
    dest = org.folder("hall")
    kb = KB(dest)
    assert kb.kind == "shared"
    assert not personal.overlay_path(kb).exists() and not (dest / "overlay").exists()
    assert not (dest / ".env").exists() and not (dest / "scratch.md").exists() and not (dest / "hook-ran").exists()
    assert not (personal_folder / "hook-ran").exists()
    assert git(dest, "remote") == "", "the clone keeps no link to the source folder"
    for pid in IDS.values():
        text = (dest / "papers" / f"{pid}.md").read_text()
        assert "\nreading:" not in text and NOTE not in text
    assert git(dest, "status", "--porcelain") == ""
    hosted = hosting.open_kb(org.cfg, org.db, org.admin.get_kb("hall"), user=ALICE)
    state = personal.for_kb(hosted, ALICE)
    assert state.get_reading(IDS["r1"])["status"] == "read" and NOTE in state.get_notes(IDS["r1"])
    org.admin.add_user("test", BOB)
    assert personal.for_kb(hosting.open_kb(org.cfg, org.db, org.admin.get_kb("hall"), user=BOB), BOB).list_reading() == {}
    src_after = m3.tree(personal_folder)
    src_after.pop(".env")
    src_after.pop("scratch.md")
    assert src_after == src_before, "the source folder is never changed"
    snap = members(org.as_user(ALICE).get("/kb/hall/api/snapshot").content)
    blob = b"".join(snap.values())
    assert NOTE.encode() not in blob and b"sk-should-never-travel" not in blob


def test_import_runs_nothing_from_the_source_repository(org, personal_folder, tmp_path):
    """A source repository's config can name commands (filters, fsmonitor);
    the import must not run any git command inside the source."""
    marker = tmp_path / "pwned"
    git(personal_folder, "config", "core.fsmonitor", f"touch {marker}; false")
    git(personal_folder, "config", "filter.evil.clean", f"touch {marker}; cat")
    git(personal_folder, "config", "filter.evil.smudge", f"touch {marker}; cat")
    (personal_folder / ".gitattributes").write_text("*.md filter=evil\n")
    if marker.exists():
        marker.unlink()
    res = org.admin.create_kb("test", None, "hall", "HALL", "shared", ALICE, str(personal_folder))
    assert not marker.exists(), "a command from the source repository ran"
    assert ".gitattributes" in res["import"]["not_imported_uncommitted"]


def test_import_a_shared_folder_brings_known_peoples_rows(org, personal_folder, capsys):
    assert m3.cli(capsys, "kind", "set", "shared", "--owner", ALICE)["status"] == "success"
    src = KB(personal_folder)
    personal.for_kb(src, "zed@example.org").set_notes(IDS["r1"], "zed's note")
    org.admin.add_user("test", ALICE)
    info = org.admin.create_kb("test", None, "team", "Team", "shared", None, str(personal_folder))["import"]
    assert list(info["overlay_moved"]) == [ALICE] and info["overlay_not_imported"] == ["zed@example.org"]
    assert not (org.folder("team") / "overlay").exists()
    assert (personal_folder / "overlay" / "personal.sqlite").exists(), "the source keeps its file"


def test_import_refusals(org, personal_folder, tmp_path, capsys):
    with pytest.raises(KBError, match="--owner"):
        org.admin.create_kb("test", None, "a", kind="shared", from_folder=str(personal_folder))
    with pytest.raises(KBError, match="not an acadus-kb folder"):
        org.admin.create_kb("test", None, "b", from_folder=str(tmp_path))
    link = personal_folder / "papers" / "evil.md"
    os.symlink("/etc/hosts", link)
    with pytest.raises(KBError, match="symbolic links"):
        org.admin.create_kb("test", None, "c", owner=ALICE, from_folder=str(personal_folder))
    link.unlink()
    assert m3.cli(capsys, "kind", "set", "shared", "--owner", ALICE)["status"] == "success"
    with pytest.raises(KBError, match="shared KB"):
        org.admin.create_kb("test", None, "d", kind="personal", owner=ALICE, from_folder=str(personal_folder))
    assert org.admin.list_kbs() == [] and sorted(p.name for p in org.cfg.kbs_dir.iterdir()) == []


def test_import_without_git_copies_and_commits(org, tmp_path):
    from acadus_kb.init import init
    src = tmp_path / "plain"
    init(src, name="Plain", git=False)
    (src / ".env").write_text("SECRET=1\n")
    (src / ".acadus-kb" / "cache" / "text").mkdir(parents=True)
    (src / ".acadus-kb" / "cache" / "text" / "x.txt").write_text("cached text")
    org.admin.create_kb("test", None, "plain", kind="personal", owner=ALICE, from_folder=str(src))
    dest = org.folder("plain")
    assert not (dest / ".env").exists() and (dest / ".acadus-kb" / "cache" / "text" / "x.txt").exists()
    assert git(dest, "status", "--porcelain") == "" and git(dest, "log", "--oneline").strip()


def test_api_imports_only_from_import_dirs(org, personal_folder):
    r = org.root().post("/api/admin/kbs", json={"slug": "hall", "owner": ALICE, "from_folder": str(personal_folder)})
    assert r.status_code == 403 and "import_dirs" in r.json()["error"]
    org.cfg.import_dirs = [personal_folder.parent.resolve()]
    r = org.root().post("/api/admin/kbs", json={"slug": "hall", "owner": ALICE, "from_folder": str(personal_folder)})
    assert r.status_code == 201 and r.json()["import"]["converted"]["reading_moved"] == 6
    assert any(a["action"] == "kb.import" for a in org.admin.list_audit())


# Snapshot ------------------------------------------------------------------------------------

def test_snapshot_etag_and_304(org):
    org.kb("hall", owner=ALICE)
    c = org.as_user(ALICE)
    r = c.get("/kb/hall/api/snapshot")
    head = git(org.folder("hall"), "rev-parse", "HEAD").strip()
    assert r.status_code == 200 and r.headers["etag"] == f'"{head}"' and r.headers["content-type"] == "application/gzip"
    assert "acadus-kb.toml" in members(r.content)
    assert c.get("/kb/hall/api/snapshot").content == r.content, "the archive is deterministic"
    for given in (f'"{head}"', f'W/"{head}"', f'"other", "{head}"', "*"):
        r2 = c.get("/kb/hall/api/snapshot", headers={"If-None-Match": given})
        assert r2.status_code == 304 and r2.content == b"" and r2.headers["etag"] == f'"{head}"', given
    assert c.get("/kb/hall/api/snapshot", headers={"If-None-Match": '"stale"'}).status_code == 200
    (org.folder("hall") / "papers" / "x.md").write_text("uncommitted")
    assert "papers/x.md" not in members(c.get("/kb/hall/api/snapshot").content), "only committed content"
    git(org.folder("hall"), "add", "-A")
    git(org.folder("hall"), "commit", "-qm", "x")
    r3 = c.get("/kb/hall/api/snapshot", headers={"If-None-Match": f'"{head}"'})
    assert r3.status_code == 200 and r3.headers["etag"] != f'"{head}"' and "papers/x.md" in members(r3.content)


def test_snapshot_excludes_private_files_even_when_committed(org):
    org.kb("hall", owner=ALICE)
    root = org.folder("hall")
    (root / "overlay").mkdir()
    (root / "overlay" / "personal.sqlite").write_bytes(b"alice private overlay")
    (root / ".env").write_text("ANTHROPIC_API_KEY=sk-secret\n")
    (root / "papers" / ".env.local").write_text("TOKEN=x\n")
    (root / ".acadus-kb" / "index.sqlite").write_bytes(b"index")
    os.symlink("/etc/hosts", root / "papers" / "link.md")
    git(root, "add", "-f", "overlay/personal.sqlite", ".env", "papers/.env.local", ".acadus-kb/index.sqlite", "papers/link.md")
    git(root, "commit", "-qm", "oops")
    got = members(org.as_user(ALICE).get("/kb/hall/api/snapshot").content)
    names = set(got)
    assert not any(n.startswith(("overlay", ".acadus-kb")) or n.endswith((".env", ".env.local")) for n in names), names
    assert "papers/link.md" not in names
    assert b"alice private overlay" not in b"".join(got.values()) and b"sk-secret" not in b"".join(got.values())
    assert "README.md" in names


@pytest.mark.parametrize("name,excluded", [("overlay/personal.sqlite", True), ("./overlay/x", True), (".acadus-kb/index", True),
                                           (".env", True), ("papers/.env", True), ("a/.env.prod", True), ("papers/x.md", False),
                                           ("overlayish/x", False), ("papers/overlay/x.md", False), ("../x", True)])
def test_snapshot_exclusion_rule(name, excluded):
    assert hosting.snapshot_excluded(name) is excluded


def test_snapshot_for_readers_only(org):
    org.kb("hall", owner=ALICE)
    org.admin.add_user("test", BOB)
    assert org.as_user(BOB).get("/kb/hall/api/snapshot").status_code == 404
    org.admin.add_grant("test", "hall", "user", BOB, "reader")
    assert org.as_user(BOB).get("/kb/hall/api/snapshot").status_code == 200
    assert json.loads(org.client().get("/kb/hall/api/snapshot").text) == {"error": "sign in first"}
