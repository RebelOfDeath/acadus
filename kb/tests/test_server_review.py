"""The fixes for the M4a security review (notes/m4a-review.md), one test or
more per finding, each failing without its fix: export remotes and the
export token, symlinks in an imported commit, a fresh history on import,
the server's provider over a KB's, bounded emails, single identity headers,
the job environment, concurrent creation of one slug, audited admin reads,
the snapshot cache, the sign-in rate limit, header-mode transactions, the
token cap, the job timeout, the migration re-check, SSH host keys, and the
purge of deleted KB folders."""
import json
import os
import subprocess
import sys
import textwrap
import threading
import time

import pytest
import test_personal_state as m3
from server_support import ADMIN, PROXY_SECRET, build_org, git, make_cfg, open_db
from test_golden_personal import IDS, golden_kb  # noqa: F401

from acadus_kb.kb import KBError
from acadus_kb.server import db as D, export, hosting, jobs as J
from acadus_kb.server.admin import OpError, check_export_remote

ALICE, BOB = "alice@example.org", "bob@example.org"


def org_with(tmp_path, db_url, worker_command=None, **sections):
    return build_org(make_cfg(tmp_path, db_url, **sections), worker_command=worker_command)


@pytest.fixture
def close():
    made = []
    yield made.append
    for o in made:
        o.worker.shutdown(timeout=10)
        o.db.dispose()


# 1. Export remotes ---------------------------------------------------------------------------

def test_1_only_admins_set_the_export_remote(org):
    org.kb("hall", owner=ALICE)
    r = org.as_user(ALICE).put("/kb/hall/api/export", json={"remote": "https://github.com/org/hall.git"})
    assert r.status_code == 403
    assert org.root().put("/kb/hall/api/export", json={"remote": "https://github.com/org/hall.git"}).status_code == 200


def test_1_remotes_outside_the_allowed_prefixes_are_refused(tmp_path, db_url, server_env, close):
    o = org_with(tmp_path, db_url, export={"allowed_remote_prefixes": ["https://github.com/RebelOfDeath/"]})
    close(o)
    o.kb("hall")
    for bad in ("https://evil.example.net/x.git", "https://github.com/RebelOfDeath-evil/x.git",
                "https://github.com/RebelOfDeath/../evil/x.git", "https://github.com/RebelOfDeath/%2e%2e/evil/x.git",
                "https://github.com.evil.net/RebelOfDeath/x.git", "git@github.com:RebelOfDeath/x.git"):
        r = o.root().put("/kb/hall/api/export", json={"remote": bad})
        assert r.status_code == 400, (bad, r.text)
    assert o.root().put("/kb/hall/api/export", json={"remote": "https://github.com/RebelOfDeath/hall-kb.git"}).status_code == 200


def test_1_a_saved_remote_is_checked_again_at_push_time(org, monkeypatch):
    """A remote saved before the allowlist narrowed never receives the token."""
    org.kb("hall")
    monkeypatch.setenv("ACADUS_EXPORT_TOKEN", "export-token-secret")
    with org.db.tx() as con:
        con.execute(D.kbs.update().where(D.kbs.c.slug == "hall").values(export_remote="https://evil.example.net/x.git"))
    called = []
    monkeypatch.setattr(export.subprocess, "run", lambda *a, **k: called.append(a))
    res = export.push(org.cfg, org.folder("hall"), "https://evil.example.net/x.git", None)
    assert res["status"] == "failed" and "refused" in res["error"] and called == []


def test_1_no_prefixes_means_no_export(tmp_path, db_url, server_env, close):
    o = org_with(tmp_path, db_url, export={"allowed_remote_prefixes": []})
    close(o)
    o.kb("hall")
    r = o.root().put("/kb/hall/api/export", json={"remote": "https://github.com/org/hall.git"})
    assert r.status_code == 400 and "allowed_remote_prefixes" in r.json()["error"]


def test_1_prefixes_must_end_in_a_slash(tmp_path, db_url):
    for bad in ("https://github.com", "https://github.com/RebelOfDeath", "ftp://x/", "https:///x/"):
        with pytest.raises(KBError):
            make_cfg(tmp_path, db_url, export={"allowed_remote_prefixes": [bad]})


# SSH export ----------------------------------------------------------------------------------

def test_ssh_remotes_need_pinned_host_keys_or_an_explicit_choice(tmp_path, db_url, server_env, close, monkeypatch):
    prefixes = ["git@github.com:org/", "ssh://git@github.com/org/"]
    o = org_with(tmp_path, db_url, export={"allowed_remote_prefixes": prefixes})
    close(o)
    for remote in ("git@github.com:org/kb.git", "ssh://git@github.com/org/kb.git"):
        with pytest.raises(OpError, match="known_hosts_file"):
            check_export_remote(remote, o.cfg)
    seen = {}
    monkeypatch.setattr(export.subprocess, "run", lambda argv, **kw: seen.update(env=kw["env"]) or
                        subprocess.CompletedProcess(argv, 0, "", ""))
    o.cfg.export_ssh_accept_new = True
    assert export.push(o.cfg, tmp_path, "git@github.com:org/kb.git", None)["status"] == "pushed"
    assert "StrictHostKeyChecking=accept-new" in seen["env"]["GIT_SSH_COMMAND"]
    o.cfg.export_ssh_accept_new = False
    o.cfg.export_known_hosts_file = str(tmp_path / "known_hosts")
    assert export.push(o.cfg, tmp_path, "git@github.com:org/kb.git", None)["status"] == "pushed"
    assert "StrictHostKeyChecking=yes" in seen["env"]["GIT_SSH_COMMAND"] and "accept-new" not in seen["env"]["GIT_SSH_COMMAND"]


# 2. Symlinks in an imported commit -----------------------------------------------------------

def test_2_an_import_whose_commit_holds_a_symlink_is_refused(org, golden_kb):  # noqa: F811
    m3.git_init(golden_kb.root)
    link = golden_kb.root / "papers" / "secrets.md"
    link.symlink_to("/etc/passwd")
    git(golden_kb.root, "add", "-A")
    git(golden_kb.root, "commit", "-qm", "a link")
    link.unlink()                      # gone from the working tree, still in the commit
    with pytest.raises(KBError, match="symbolic links"):
        org.admin.create_kb("test", None, "hall", "HALL", "shared", ALICE, str(golden_kb.root))
    assert not org.folder("hall").exists() and org.admin.list_kbs() == []


# 3. History ----------------------------------------------------------------------------------

def personal_with_history(golden):
    m3.git_init(golden.root)          # the golden KB's papers carry reading blocks and notes
    rec = golden.root / "papers" / f"{IDS['target']}.md"
    rec.write_text(rec.read_text() + "\nMore of my own notes.\n")
    git(golden.root, "commit", "-qam", "more notes")
    return golden


def test_3_an_import_starts_a_fresh_history(org, golden_kb):  # noqa: F811
    src = personal_with_history(golden_kb)
    old = git(src.root, "rev-parse", "HEAD~1:papers/" + f"{IDS['target']}.md").strip()
    info = org.admin.create_kb("test", None, "hall", "HALL", "shared", ALICE, str(src.root))["import"]
    dest = org.folder("hall")
    assert info["history"] == "fresh"
    assert git(dest, "rev-list", "--all", "--count").strip() == "1"
    assert subprocess.run(["git", "-C", str(dest), "cat-file", "-e", old], capture_output=True).returncode != 0, \
        "the old record versions are gone"
    log = git(dest, "log", "--all", "-p")
    assert "More of my own notes." not in log and "reading:" not in log


def test_3_keep_history_is_refused_when_it_holds_personal_state(org, golden_kb):  # noqa: F811
    src = personal_with_history(golden_kb)
    with pytest.raises(KBError, match="reading block"):
        org.admin.create_kb("test", None, "hall", "HALL", "shared", ALICE, str(src.root), keep_history=True)
    assert org.admin.list_kbs() == [] and not org.folder("hall").exists()
    with pytest.raises(OpError, match="keep-history"):
        org.admin.create_kb("test", None, "hall", "HALL", "shared", ALICE, str(src.root), api=True, keep_history=True)


def test_3_keep_history_is_refused_after_a_committed_env_file(org, tmp_path):
    from acadus_kb.init import init
    root = tmp_path / "clean"
    init(root, name="Clean", git=True, kind="shared")
    git(root, "config", "user.email", "t@example.org")
    git(root, "config", "user.name", "t")
    (root / ".env").write_text("ANTHROPIC_API_KEY=sk-oops\n")
    git(root, "add", "-f", ".env")
    git(root, "commit", "-qm", "oops")
    git(root, "rm", "-q", "--cached", ".env")
    git(root, "commit", "-qm", "remove")
    with pytest.raises(KBError, match=r"\.env"):
        org.admin.create_kb("test", None, "clean", "Clean", "shared", None, str(root), keep_history=True)


def test_3_keep_history_keeps_a_clean_shared_history(org, tmp_path):
    from acadus_kb.init import init
    root = tmp_path / "clean"
    init(root, name="Clean", git=True, kind="shared")
    git(root, "config", "user.email", "t@example.org")
    git(root, "config", "user.name", "t")
    (root / "briefs" / "a.md").write_text("# A brief\n")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "a brief")
    n = git(root, "rev-list", "--count", "HEAD").strip()
    info = org.admin.create_kb("test", None, "clean", "Clean", "shared", None, str(root), keep_history=True)["import"]
    assert info["history"] == "kept" and git(org.folder("clean"), "rev-list", "--count", "HEAD").strip() >= n


# 5. Emails -----------------------------------------------------------------------------------

def header_org(tmp_path, db_url, close):
    o = org_with(tmp_path, db_url, auth={"mode": "header"})
    close(o)
    return o


def hdr(email, secret=PROXY_SECRET):
    return {"X-Auth-Request-Email": email, "X-Acadus-Proxy-Secret": secret}


def test_5_long_or_malformed_identities_are_a_clean_error(tmp_path, db_url, server_env, close):
    o = header_org(tmp_path, db_url, close)
    long = "a" * 400 + "@example.org"
    for email in (long, "nobody", "a@@example.org"):
        r = o.client().get("/api/me", headers=hdr(email))
        assert r.status_code == 400, (email, r.status_code)
        page = o.client().get("/", headers=hdr(email))
        assert page.status_code == 400, (email, page.status_code)
    from acadus_kb.server.auth import AuthError, normalize_email
    with pytest.raises(AuthError):
        normalize_email("b" * 330 + "@example.org")


# 6. Duplicate headers ------------------------------------------------------------------------

def test_6_two_identity_or_secret_headers_are_refused(tmp_path, db_url, server_env, close):
    o = header_org(tmp_path, db_url, close)
    c = o.client()
    two_ids = [("X-Auth-Request-Email", "mallory@example.org"), ("X-Auth-Request-Email", ADMIN),
               ("X-Acadus-Proxy-Secret", PROXY_SECRET)]
    two_secrets = [("X-Auth-Request-Email", ALICE), ("X-Acadus-Proxy-Secret", PROXY_SECRET), ("X-Acadus-Proxy-Secret", "x")]
    for headers in (two_ids, two_secrets):
        r = c.request("GET", "/api/me", headers=headers)
        assert r.status_code == 400 and "more than one" in r.json()["error"]
    two_auth = [("Authorization", "Bearer a"), ("Authorization", "Bearer b")]
    assert o.client().request("GET", "/api/me", headers=two_auth).status_code == 400
    assert c.get("/api/me", headers=hdr(ALICE)).json()["email"] == ALICE


# 7. Job environment --------------------------------------------------------------------------

ENV_JOB = textwrap.dedent("""
    import json, os
    print(json.dumps({"status": "success", "env": sorted(os.environ)}))
""")


def test_7_jobs_get_an_allowlisted_environment(tmp_path, db_url, server_env, close, monkeypatch):
    script = tmp_path / "env_job.py"
    script.write_text(ENV_JOB)
    restricted = f"sqlite:///{tmp_path / 'restricted.sqlite'}"
    monkeypatch.setenv("SOME_UNRELATED_SECRET", "s3cret")
    monkeypatch.setenv("HTTPS_PROXY", "http://proxy.example.org:3128")
    monkeypatch.setenv("ACADUS_MODEL_KEY", "model-key-xyz-0123456789")
    o = org_with(tmp_path, db_url, worker_command=[sys.executable, str(script)], jobs={"pass_env": ["HTTPS_PROXY"]},
                 server={"job_database_url": restricted})
    close(o)
    o.kb("hall", owner=ALICE)
    job = o.as_user(ALICE).post("/kb/hall/api/jobs", json={"kind": "validate"}).json()
    assert o.worker.wait_idle(30)
    log = o.worker.log(o.worker.get(job["id"]))
    env = set(json.loads(log.strip().splitlines()[-1])["env"])
    assert "SOME_UNRELATED_SECRET" not in env and "ACADUS_SESSION_SECRET" not in env and "ACADUS_MODEL_KEY" not in env
    assert {"PATH", "HTTPS_PROXY", "ANTHROPIC_API_KEY", "ACADUS_SERVER_DB_URL", "ACADUS_SERVER_PROVIDER"} <= env
    kb = o.admin.get_kb("hall")
    run_env, _ = o.worker._env(hosting.open_kb(o.cfg, o.db, kb), kb)
    assert run_env["ACADUS_SERVER_DB_URL"] == restricted and set(run_env) <= {
        "PATH", "HOME", "LANG", "TZ", "HTTPS_PROXY", "ANTHROPIC_API_KEY", "ACADUS_PROGRESS", "ACADUS_SERVER_KB_ID",
        "ACADUS_SERVER_KB_ROOT", "ACADUS_SERVER_DB_URL", "ACADUS_SERVER_PROVIDER", "PYTHONUNBUFFERED",
        "ACADUS_SERVER_KB_SLUG", "ACADUS_SERVER_ACTOR", "ACADUS_SERVER_CACHE_MAX"}


# 8. Concurrent creation of one slug --------------------------------------------------------------

def test_8_two_creators_of_one_slug_leave_the_winners_folder(org, monkeypatch):
    real = hosting.create_folder
    barrier = threading.Barrier(2)

    def slow(*a, **kw):
        try:
            barrier.wait(timeout=1)     # with the row registered first, only one creator gets here
        except threading.BrokenBarrierError:
            pass
        return real(*a, **kw)
    monkeypatch.setattr(hosting, "create_folder", slow)
    results = []

    def go():
        try:
            results.append(org.admin.create_kb("test", None, "hall", "HALL"))
        except OpError as e:
            results.append(e.status)
    threads = [threading.Thread(target=go) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(type(r).__name__ for r in results) == ["dict", "int"] and 409 in results
    assert (org.folder("hall") / "acadus-kb.toml").is_file(), "the loser must not remove the winner's folder"
    assert [k["slug"] for k in org.admin.list_kbs()] == ["hall"]


# 9. Admin reads ------------------------------------------------------------------------------

def test_9_admin_reads_without_a_grant_are_audited(org):
    org.kb("hall", owner=ALICE)
    root = org.root()
    for _ in range(3):
        assert root.get("/kb/hall/api/papers").status_code == 200
    rows = [a for a in org.admin.list_audit() if a["action"] == "admin.read"]
    assert len(rows) == 1 and rows[0]["target"] == "hall" and rows[0]["detail"]["route"] == "/kb/{slug}/api/papers"
    root.get("/kb/hall/api/info")
    assert len([a for a in org.admin.list_audit() if a["action"] == "admin.read"]) == 2
    org.admin.add_grant("test", "hall", "user", "admin@localhost", "reader")
    root.get("/kb/hall/api/concepts")
    assert len([a for a in org.admin.list_audit() if a["action"] == "admin.read"]) == 2, "no row with an own grant"
    org.as_user(ALICE).get("/kb/hall/api/papers")
    assert len([a for a in org.admin.list_audit() if a["action"] == "admin.read"]) == 2


# 10. Limits ----------------------------------------------------------------------------------

def test_10_the_snapshot_is_built_once_per_commit(org, monkeypatch):
    org.kb("hall", owner=ALICE)
    calls = []
    real = hosting.snapshot
    monkeypatch.setattr(hosting, "snapshot", lambda *a, **k: calls.append(1) or real(*a, **k))
    a = org.as_user(ALICE).get("/kb/hall/api/snapshot")
    b = org.as_user(ALICE).get("/kb/hall/api/snapshot")
    assert a.status_code == b.status_code == 200 and a.content == b.content and len(calls) == 1
    sha = git(org.folder("hall"), "rev-parse", "HEAD").strip()
    assert [p.name for p in (org.cfg.snapshots_dir / "hall").iterdir()] == [f"{sha}.tar.gz"]
    (org.folder("hall") / "briefs" / "b.md").write_text("# B\n")
    git(org.folder("hall"), "add", "-A")
    git(org.folder("hall"), "commit", "-qm", "b")
    org.as_user(ALICE).get("/kb/hall/api/snapshot")
    assert len(calls) == 2 and len(list((org.cfg.snapshots_dir / "hall").iterdir())) == 1, "older snapshots are removed"
    org.admin.delete_kb("test", "hall")
    assert not (org.cfg.snapshots_dir / "hall").exists()


def test_10_sign_in_is_rate_limited_per_address(tmp_path, db_url, server_env, close):
    o = org_with(tmp_path, db_url, auth={"login_rate_per_minute": 3})
    close(o)
    c = o.client()
    codes = [c.get("/auth/login").status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]
    assert c.post("/auth/login", data={"token": "x"}).status_code == 429


def test_10_header_mode_writes_at_most_once_a_minute(tmp_path, db_url, server_env, close, monkeypatch):
    o = header_org(tmp_path, db_url, close)
    c = o.client()
    assert c.get("/api/me", headers=hdr(ALICE)).status_code == 200
    writes = []
    real = o.db.tx
    monkeypatch.setattr(o.db, "tx", lambda: writes.append(1) or real())
    for _ in range(5):
        assert c.get("/api/me", headers=hdr(ALICE)).status_code == 200
    assert writes == []
    with real() as con:
        con.execute(D.users.update().where(D.users.c.email == ALICE).values(last_login_at="2000-01-01T00:00:00Z"))
    c.get("/api/me", headers=hdr(ALICE))
    assert len(writes) == 1


def test_10_tokens_per_person_are_capped(tmp_path, db_url, server_env, close):
    o = org_with(tmp_path, db_url, auth={"pat_max_per_user": 2})
    close(o)
    o.admin.add_user("test", ALICE)
    a = o.admin.create_token("test", ALICE, "a")
    o.admin.create_token("test", ALICE, "b")
    with pytest.raises(OpError, match="pat_max_per_user"):
        o.admin.create_token("test", ALICE, "c")
    o.admin.revoke_token("test", a["id"])
    assert o.admin.create_token("test", ALICE, "c")["token"]


SLEEPY = "import time; time.sleep(60)\n"


def test_10_a_job_past_its_timeout_is_killed(tmp_path, db_url, server_env, close):
    script = tmp_path / "sleepy.py"
    script.write_text(SLEEPY)
    o = org_with(tmp_path, db_url, worker_command=[sys.executable, str(script)], jobs={"timeout_s": 1})
    close(o)
    o.kb("hall", owner=ALICE)
    t0 = time.time()
    job = o.as_user(ALICE).post("/kb/hall/api/jobs", json={"kind": "validate"}).json()
    assert o.worker.wait_idle(55) and time.time() - t0 < 50      # the script sleeps 60 s: only the kill ends it sooner
    row = o.worker.get(job["id"])
    assert row["status"] == "timed-out" and "timeout_s" in o.worker.log(row)
    assert any(a["action"] == "job.timed-out" for a in o.admin.list_audit())


# 11. Migrations ------------------------------------------------------------------------------

def test_11_a_migration_another_process_applied_is_not_run_again(tmp_path, db_url, monkeypatch):
    first = open_db(db_url)
    second = D.DB(db_url)
    monkeypatch.setattr(second, "_applied", lambda: set())   # a stale first look, as when two servers start together
    assert second.migrate() == []
    assert second.version() == len(D.MIGRATIONS)
    first.dispose()
    second.dispose()


# Deleted KBs --------------------------------------------------------------------------------

def test_purge_removes_old_deleted_folders(org, capsys, tmp_path):
    org.kb("old")
    org.kb("new")
    org.admin.delete_kb("test", "old")
    org.admin.delete_kb("test", "new")
    folders = sorted(org.cfg.deleted_dir.iterdir())
    aged = folders[0] if folders[0].name.startswith("old") else folders[1]
    stamp = time.strftime("%Y%m%dT%H%M%S", time.gmtime(time.time() - 40 * 86400))
    aged.rename(aged.with_name(f"old-{stamp}-abcdef"))
    res = org.admin.purge_deleted("test", 30)
    assert res["removed"] == [f"old-{stamp}-abcdef"]
    assert [p.name.split("-")[0] for p in org.cfg.deleted_dir.iterdir()] == ["new"]
    assert org.admin.purge_deleted("test")["removed"][0].startswith("new-")
    assert any(a["action"] == "kb.purge" for a in org.admin.list_audit())
    with pytest.raises(OpError):
        org.admin.purge_deleted("test", -1)


def test_purge_from_the_cli(tmp_path, db_url, server_env, capsys):
    from acadus_kb.cli import main
    from acadus_kb.server import config as C
    path = tmp_path / "server.toml"
    C.write_template(path, data_dir=str(tmp_path / "data"))
    path.write_text(path.read_text().replace('database_url = ""', f'database_url = "{db_url}"', 1))
    for argv in (["server", "init"], ["server", "kb", "create", "gone"], ["server", "kb", "delete", "gone"],
                 ["server", "kb", "purge", "--older-than", "0"]):
        assert main(["-q", *argv, "--config", str(path)]) == 0
    out = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert out["status"] == "success" and out["removed"][0].startswith("gone-")
    assert list((tmp_path / "data" / "deleted").iterdir()) == []


def test_job_kinds_for_the_ui_are_checked():
    assert J.build_argv("add", {"items": ["inbox/a b.pdf", "10.1145/1234.5678", "2401.01234v2", "https://x.org/p.pdf"]})[:5] == \
        ["add", "inbox/a b.pdf", "10.1145/1234.5678", "2401.01234v2", "https://x.org/p.pdf"]
    for bad in ({"items": ["/etc/passwd"]}, {"items": ["inbox/../x.pdf"]}, {"items": ["--kb=/x"]}, {"items": []},
                {"items": ["10.1/x"], "decisions": {"a": "rm -rf"}}):
        with pytest.raises(KBError):
            J.build_argv("add", bad)
    assert J.build_argv("heal", {"paper_id": "a2020x-abc", "action": "pdf", "value": "abc.pdf"})[2:] == \
        ["--pdf", ".acadus-kb/uploads/abc.pdf"]
    for bad in ({"paper_id": "a2020x-abc", "action": "pdf", "value": "../x.pdf"},
                {"paper_id": "a2020x-abc", "action": "url", "value": "-x"}, {"paper_id": "a2020x-abc", "action": "rm"}):
        with pytest.raises(KBError):
            J.build_argv("heal", bad)
    assert J.min_role("add") == "contributor" and J.min_role("sync") == "maintainer"
    assert os.path.basename(sys.executable)
