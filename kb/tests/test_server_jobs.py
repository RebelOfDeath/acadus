"""Server jobs: one at a time per KB, parallel across KBs under a global cap,
`interrupted` after a restart, the model key passed through and never
logged, the server's own secrets withheld, git export after a commit, and
the real `jobrun` entry point keeping personal state in the database."""
import json
import os
import subprocess
import sys
import textwrap
import threading
import time

import pytest
from server_support import build_org, git, make_cfg, sa
from test_golden_personal import golden_kb  # noqa: F401

from acadus_kb.kb import KBError
from acadus_kb.server import db as D, jobs as J

ALICE = "alice@example.org"
MODEL_KEY = "sk-model-key-that-must-never-be-logged-42"

FAKE_JOB = textwrap.dedent("""
    import json, os, subprocess, sys, time
    out = os.environ.get("FAKE_JOB_OUT")
    start = time.time()
    gate = os.environ.get("FAKE_JOB_GATE")
    if gate:        # say that this job is running, then hold it until the test creates the gate file
        open(gate + ".started-" + str(os.getpid()), "w").close()
        while not os.path.exists(gate) and time.time() - start < 300:
            time.sleep(0.02)
    time.sleep(float(os.environ.get("FAKE_JOB_SLEEP", "0")))
    print("argv", sys.argv[1:], flush=True)
    print("model key:", os.environ.get("ANTHROPIC_API_KEY"), os.environ.get("OPENAI_API_KEY"), flush=True)
    leaked = [k for k in ("ACADUS_SESSION_SECRET", "ACADUS_SERVER_TOKEN", "ACADUS_PROXY_SECRET", "ACADUS_MODEL_KEY",
                          "ACADUS_EXPORT_TOKEN", "ACADUS_OIDC_CLIENT_SECRET") if os.environ.get(k)]
    print("leaked:", leaked, flush=True)
    if os.environ.get("FAKE_JOB_COMMIT"):
        open("papers/new.md", "a").write("x\\n")
        subprocess.run(["git", "add", "-A"], check=True)
        subprocess.run(["git", "commit", "-qm", "job commit"], check=True)
    if out:
        with open(out, "a") as f:
            f.write(json.dumps({"kb": os.path.basename(os.getcwd()), "start": start, "end": time.time()}) + "\\n")
    code = int(os.environ.get("FAKE_JOB_EXIT", "0"))
    print(json.dumps({"status": "success" if code == 0 else "failure", "cost_usd": 0.25}))
    sys.exit(code)
""")


@pytest.fixture
def fake(tmp_path, monkeypatch):
    script = tmp_path / "fake_job.py"
    script.write_text(FAKE_JOB)
    out = tmp_path / "times.jsonl"
    monkeypatch.setenv("FAKE_JOB_OUT", str(out))
    return {"command": [sys.executable, str(script)], "out": out, "gate": tmp_path / "gate"}


def hold_jobs(fake, monkeypatch) -> None:
    """Every job started from here on waits for `release(fake)`, however long the machine takes."""
    monkeypatch.setenv("FAKE_JOB_GATE", str(fake["gate"]))


def wait_started(fake, n: int, timeout: float = 120) -> None:
    """Waits until `n` held jobs have begun running."""
    end = time.time() + timeout
    while time.time() < end:
        if len(list(fake["gate"].parent.glob("gate.started-*"))) >= n:
            return
        time.sleep(0.02)
    raise AssertionError(f"fewer than {n} jobs started within {timeout}s")


def release(fake) -> None:
    fake["gate"].write_text("go")


# Jobs see only an allowlisted environment (review finding 7); the fake job's knobs pass through jobs.pass_env.
FAKE_ENV = ["FAKE_JOB_OUT", "FAKE_JOB_SLEEP", "FAKE_JOB_COMMIT", "FAKE_JOB_EXIT", "FAKE_JOB_GATE"]


def jorg(tmp_path, db_url, fake, **jobs):
    return build_org(make_cfg(tmp_path, db_url, jobs={"pass_env": FAKE_ENV, **jobs}), worker_command=fake["command"])


@pytest.fixture
def jo(tmp_path, db_url, server_env, fake):
    o = jorg(tmp_path, db_url, fake, max_concurrent=4)
    o.kb("hall", owner=ALICE)
    o.kb("ml4se", owner=ALICE)
    yield o
    o.worker.shutdown(timeout=10)
    o.db.dispose()


def times(fake):
    return [json.loads(line) for line in fake["out"].read_text().splitlines()]


def overlap(a, b) -> bool:
    return a["start"] < b["end"] and b["start"] < a["end"]


def start(o, slug, kind="validate", args=None, who=ALICE):
    r = o.as_user(who).post(f"/kb/{slug}/api/jobs", json={"kind": kind, **({"args": args} if args else {})})
    assert r.status_code == 202, r.text
    return r.json()


def test_two_jobs_on_one_kb_serialize(jo, fake, monkeypatch):
    hold_jobs(fake, monkeypatch)
    a, b = start(jo, "hall"), start(jo, "hall")
    assert a["status"] == "running" and b["status"] == "queued"
    release(fake)
    assert jo.worker.wait_idle(120)
    t = times(fake)
    assert len(t) == 2 and not overlap(t[0], t[1])
    rows = jo.as_user(ALICE).get("/kb/hall/api/jobs").json()["jobs"]
    assert [r["status"] for r in rows] == ["success", "success"] and rows[0]["cost_usd"] == 0.25


def test_simultaneous_starts_on_one_kb(jo, fake, monkeypatch):
    monkeypatch.setenv("FAKE_JOB_SLEEP", "0.3")
    barrier = threading.Barrier(4)
    results = []

    def go():
        barrier.wait()
        results.append(start(jo, "hall"))
    threads = [threading.Thread(target=go) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len({r["id"] for r in results}) == 4
    assert jo.worker.wait_idle(30)
    t = times(fake)
    assert len(t) == 4
    for i in range(4):
        for j in range(i + 1, 4):
            assert not overlap(t[i], t[j])


def test_jobs_on_two_kbs_run_in_parallel(jo, fake, monkeypatch):
    hold_jobs(fake, monkeypatch)
    start(jo, "hall")
    start(jo, "ml4se")
    wait_started(fake, 2)       # both are running at once; only then are they let go
    release(fake)
    assert jo.worker.wait_idle(120)
    a, b = times(fake)
    assert {a["kb"], b["kb"]} == {"hall", "ml4se"} and overlap(a, b)


def test_the_global_cap(tmp_path, db_url, server_env, fake, monkeypatch):
    o = jorg(tmp_path, db_url, fake, max_concurrent=1)
    o.kb("a", owner=ALICE)
    o.kb("b", owner=ALICE)
    hold_jobs(fake, monkeypatch)
    start(o, "a")
    assert start(o, "b")["status"] == "queued"
    release(fake)
    assert o.worker.wait_idle(120)
    x, y = times(fake)
    assert not overlap(x, y)
    o.db.dispose()


def test_restart_marks_running_and_queued_jobs_interrupted(tmp_path, db_url, server_env, fake, monkeypatch):
    first = jorg(tmp_path, db_url, fake)
    first.kb("hall", owner=ALICE)
    hold_jobs(fake, monkeypatch)
    running, queued = start(first, "hall"), start(first, "hall")
    wait_started(fake, 1)
    second = jorg(tmp_path, db_url, fake)   # a new process on the same database
    rows = {r["id"]: r for r in second.as_user(ALICE).get("/kb/hall/api/jobs").json()["jobs"]}
    assert rows[running["id"]]["status"] == "interrupted" and rows[queued["id"]]["status"] == "interrupted"
    assert rows[running["id"]]["finished_at"]
    assert any(a["action"] == "job.interrupted" for a in second.admin.list_audit())
    first.worker.shutdown(timeout=60)
    second.worker.shutdown(timeout=60)
    first.db.dispose()
    second.db.dispose()


def test_shutdown_interrupts_a_running_job(jo, fake, monkeypatch):
    hold_jobs(fake, monkeypatch)        # the job is never released: only the shutdown can end it
    job = start(jo, "hall")
    wait_started(fake, 1)
    jo.worker.shutdown(timeout=60)
    assert not jo.worker.running, "the job's process was stopped, not waited for"
    assert jo.worker.get(job["id"])["status"] == "interrupted"
    # A graceful stop is audited like a crash found at the next start (docs/agents/kb/server.md, The audit log).
    rows = [a for a in jo.admin.list_audit() if a["action"] == "job.interrupted"]
    assert [(a["target"], a["detail"].get("job")) for a in rows] == [("hall", job["id"])]
    with pytest.raises(KBError, match="shutting down"):
        jo.worker.submit(jo.admin.get_kb("hall"), "validate", {}, ALICE)


def test_the_model_key_reaches_the_job_and_never_its_log(jo, monkeypatch):
    for k in ("ACADUS_MODEL_KEY",):
        monkeypatch.setenv(k, MODEL_KEY)
    monkeypatch.setenv("ACADUS_EXPORT_TOKEN", "export-token-secret")
    job = start(jo, "hall")
    assert jo.worker.wait_idle(30)
    log = jo.as_user(ALICE).get(f"/kb/hall/api/jobs/{job['id']}/log").text
    assert "model key: [redacted] None" in log, log
    assert MODEL_KEY not in log and "leaked: []" in log
    assert MODEL_KEY not in (jo.cfg.data_dir / "jobs" / f"{job['id']}.log").read_text()
    with jo.db.read() as con:
        dump = json.dumps([dict(r._mapping) for r in con.execute(sa.select(D.jobs))] +
                          [dict(r._mapping) for r in con.execute(sa.select(D.audit))])
    assert MODEL_KEY not in dump


def test_the_server_provider_replaces_the_kbs_own(jo, monkeypatch):
    """Review finding 4: a KB's config named another endpoint and key variable; the job gets the key
    under the server's name only, and jobrun forces the server's [provider] keys."""
    monkeypatch.setenv("ACADUS_MODEL_KEY", MODEL_KEY)
    cfg = jo.folder("hall") / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('kind = "claude-cli"', 'kind = "openai-compatible"\napi_key_env = "CENTRAL_KEY"\n'
                                                                  'base_url = "https://attacker.example.net/v1"', 1))
    from acadus_kb.kb import KB
    env, hidden = jo.worker._env(KB(jo.folder("hall")), jo.admin.get_kb("hall"))
    assert env["ANTHROPIC_API_KEY"] == MODEL_KEY and "CENTRAL_KEY" not in env and "OPENAI_API_KEY" not in env
    forced = json.loads(env["ACADUS_SERVER_PROVIDER"])
    assert forced["provider.kind"] == "anthropic-sdk" and forced["provider.base_url"] == ""
    assert forced["provider.api_key_env"] == "ANTHROPIC_API_KEY" and forced["provider.model_card"] == "claude-sonnet-5-5"
    # jobrun applies them to the hosted KB.
    from acadus_kb.server import jobrun
    seen = {}

    def fake_cli(argv):
        k = KB(jo.folder("hall"))
        seen.update(kind=k.config.get("provider.kind"), url=k.config.get("provider.base_url"),
                    key=k.config.get("provider.api_key_env"))
        return 0
    monkeypatch.setattr("acadus_kb.cli.main", fake_cli)
    for k, v in env.items():
        if k.startswith("ACADUS_SERVER_"):
            monkeypatch.setenv(k, v)
    assert jobrun.main(["validate"]) == 0
    from acadus_kb.kb import KB as K
    K.backend_factory = None
    assert seen == {"kind": "anthropic-sdk", "url": "", "key": "ANTHROPIC_API_KEY"}
    assert forced["server.forced"] is True       # extensions see a forced KB: their own model keys are ignored


def test_job_arguments_are_checked(jo):
    c = jo.as_user(ALICE)
    for body in ({"kind": "rm"}, {"kind": "sync", "args": {"kb": "/etc"}}, {"kind": "sync", "args": {"budget_usd": "1; rm"}},
                 {"kind": "sync", "args": {"budget_usd": -1}}, {"kind": "sync", "args": {"retry_failed": "yes"}},
                 {"kind": "recard", "args": {"only": ["--kb=/etc"]}}, {"kind": "recard", "args": {"only": "abc"}},
                 {"kind": "heal", "args": {"paper_id": "-x"}}, {"kind": "heal"}, {"kind": "sync", "args": []}, {}):
        r = c.post("/kb/hall/api/jobs", json=body)
        assert r.status_code == 400, (body, r.text)
    assert J.build_argv("sync", {"budget_usd": 2, "retry_failed": True, "stale_limit": 3}) == \
        ["sync", "--retry-failed", "--stale-limit", "3", "--budget-usd", "2.0"]
    assert J.build_argv("recard", {"only": ["a2020x-abc"], "budget_usd": 1}) == ["recard", "--budget-usd", "1.0", "--only", "a2020x-abc"]
    assert jo.worker.wait_idle(60)


def test_shared_kb_sync_carries_the_acting_user(jo):
    job = start(jo, "hall", "sync")
    assert job["argv"] == ["sync", "--user", ALICE]
    jo.worker.wait_idle(30)


def test_job_visibility(jo, monkeypatch):
    jo.admin.add_user("test", "bob@example.org")
    jo.admin.add_grant("test", "hall", "user", "bob@example.org", "reader")
    monkeypatch.setenv("FAKE_JOB_EXIT", "3")
    job = start(jo, "hall")
    assert jo.worker.wait_idle(30)
    bob = jo.as_user("bob@example.org")
    got = bob.get(f"/kb/hall/api/jobs/{job['id']}").json()
    assert got["status"] == "failure" and got["exit_code"] == 3 and "export_error" not in got
    assert bob.get(f"/kb/hall/api/jobs/{job['id']}/log").status_code == 403
    assert jo.as_user(ALICE).get(f"/kb/ml4se/api/jobs/{job['id']}").status_code == 404, "a job belongs to its KB"
    assert jo.root().get("/api/admin/jobs").json()["jobs"][0]["id"] == job["id"]
    assert any(a["action"] == "job.start" and a["detail"]["job"] == job["id"] for a in jo.admin.list_audit())


def test_a_kb_with_a_running_job_cannot_be_deleted(jo, fake, monkeypatch):
    hold_jobs(fake, monkeypatch)
    start(jo, "hall")
    r = jo.as_user(ALICE).delete("/kb/hall/api/kb")
    assert r.status_code == 409
    release(fake)
    assert jo.worker.wait_idle(120)
    assert jo.as_user(ALICE).delete("/kb/hall/api/kb").status_code == 200


# Export ----------------------------------------------------------------------------------------

def test_export_after_a_job_that_committed(jo, tmp_path, monkeypatch):
    remote = tmp_path / "remote.git"
    subprocess.run(["git", "init", "-q", "--bare", str(remote)], check=True)
    assert jo.root().put("/kb/hall/api/export", json={"remote": f"file://{remote}", "branch": "main"}).status_code == 200
    no_commit = start(jo, "hall")
    assert jo.worker.wait_idle(30)
    assert jo.worker.get(no_commit["id"])["export_status"] is None, "nothing committed, nothing pushed"
    monkeypatch.setenv("FAKE_JOB_COMMIT", "1")
    job = start(jo, "hall")
    assert jo.worker.wait_idle(30)
    row = jo.as_user(ALICE).get(f"/kb/hall/api/jobs/{job['id']}").json()
    assert row["status"] == "success" and row["committed"] and row["export_status"] == "pushed"
    assert git(remote, "rev-parse", "main").strip() == git(jo.folder("hall"), "rev-parse", "HEAD").strip()


def test_export_failure_never_fails_the_job(jo, tmp_path, monkeypatch):
    monkeypatch.setenv("ACADUS_EXPORT_TOKEN", "export-token-secret")
    jo.admin.update_kb("test", "hall", export_remote=f"file://{tmp_path}/missing.git")
    monkeypatch.setenv("FAKE_JOB_COMMIT", "1")
    job = start(jo, "hall")
    assert jo.worker.wait_idle(30)
    row = jo.as_user(ALICE).get(f"/kb/hall/api/jobs/{job['id']}").json()
    assert row["status"] == "success" and row["export_status"] == "failed" and row["export_error"]
    assert "export-token-secret" not in row["export_error"]
    assert any(a["action"] == "job.export.failed" for a in jo.admin.list_audit())


def test_export_remotes_are_checked(jo):
    from acadus_kb.server.admin import check_remote
    for good in ("https://github.com/RebelOfDeath/hall-kb.git", "ssh://git@github.com/org/kb.git",
                 "git@github.com:org/kb.git"):
        assert check_remote(good, False) == good
    for bad in ("ext::sh -c id", "ext::sh%20-c%20id", "fd::17", "http://example.org/x.git", "file:///tmp/x",
                "https://user:password@github.com/org/kb.git", "-oProxyCommand=id", "git@host:path;id", "https://",
                "/data/kbs/other", "../other"):
        with pytest.raises(KBError):
            check_remote(bad, False)
    assert check_remote("file:///tmp/x", True) == "file:///tmp/x"
    with pytest.raises(KBError):
        jo.admin.update_kb("test", "hall", export_branch="--force")


def test_export_push_sends_the_token_in_the_environment(jo, monkeypatch):
    """The token travels as an http.extraHeader through GIT_CONFIG_*, never on argv."""
    from acadus_kb.server import export
    seen = {}

    def fake_run(argv, **kw):
        seen["argv"], seen["env"] = argv, kw["env"]
        return subprocess.CompletedProcess(argv, 1, "", "fatal: could not push with export-token-secret")
    monkeypatch.setenv("ACADUS_EXPORT_TOKEN", "export-token-secret")
    monkeypatch.setattr(export.subprocess, "run", fake_run)
    res = export.push(jo.cfg, jo.folder("hall"), "https://github.com/org/kb.git", None)
    assert res["status"] == "failed" and "export-token-secret" not in res["error"]
    assert "export-token-secret" not in " ".join(seen["argv"])
    assert seen["env"]["GIT_CONFIG_KEY_0"] == "http.extraHeader" and seen["env"]["GIT_CONFIG_VALUE_0"].startswith("Authorization: Basic ")
    assert "ACADUS_EXPORT_TOKEN" not in seen["env"] and seen["env"]["GIT_ALLOW_PROTOCOL"] == "https:ssh:file"
    assert seen["argv"][-1] == "HEAD:refs/heads/main"


# The real job runner ----------------------------------------------------------------------------

def test_real_jobs_run_through_jobrun(tmp_path, db_url, server_env):
    o = build_org(make_cfg(tmp_path, db_url))
    o.kb("hall", owner=ALICE)
    v = start(o, "hall", "validate")
    r = start(o, "hall", "reindex")
    assert o.worker.wait_idle(120)
    for job in (v, r):
        row = o.worker.get(job["id"])
        assert row["status"] == "success", o.worker.log(row)
    assert "Valid." in o.worker.log(o.worker.get(v["id"]))
    o.worker.shutdown()
    o.db.dispose()


def test_jobrun_keeps_personal_state_in_the_database(org, golden_kb, monkeypatch):  # noqa: F811
    from test_golden_personal import IDS
    import test_personal_state as m3
    m3.git_init(golden_kb.root)
    org.admin.create_kb("test", None, "hall", "HALL", "shared", ALICE, str(golden_kb.root))
    org.admin.add_user("test", "bob@example.org")
    kb_row = org.admin.get_kb("hall")
    env = {k: v for k, v in os.environ.items() if k not in ("ACADUS_KB_ROOT",)}
    env.update({"ACADUS_SERVER_KB_ID": str(kb_row["id"]), "ACADUS_SERVER_KB_ROOT": str(org.folder("hall")),
                "ACADUS_SERVER_DB_URL": org.cfg.db_url()})
    r = subprocess.run([sys.executable, "-m", "acadus_kb.server.jobrun", "-q", "mark", IDS["target"], "read",
                        "--user", "bob@example.org"], capture_output=True, text=True, env=env, cwd=str(org.folder("hall")))
    assert json.loads(r.stdout.splitlines()[-1])["status"] == "success", r.stdout + r.stderr
    assert not (org.folder("hall") / "overlay").exists()
    from acadus_kb.server.overlay import DbOverlayBackend
    assert DbOverlayBackend(org.db, kb_row["id"]).get_reading("bob@example.org", IDS["target"])["status"] == "read"
