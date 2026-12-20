"""Git export after commits made in the server process (proposal decisions, team
notes, MCP proposals): debounced, with a final push after the last change, to a
local bare repository standing in for the remote."""
import subprocess
import threading
import time
import types

import pytest
from server_support import build_org, git, make_cfg
from test_golden_personal import IDS, golden_kb  # noqa: F401
from test_server_web import CAROL, DAVE, hosted_org, mcp_tool

from acadus_kb.server import export as E


def bare(tmp_path):
    path = tmp_path / "remote.git"
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(path)], check=True)
    return path


def remote_head(path):
    r = subprocess.run(["git", "--git-dir", str(path), "rev-parse", "--verify", "-q", "refs/heads/main"],
                       capture_output=True, text=True)
    return r.stdout.strip() or None


def hosted(tmp_path, db_url, golden_kb, debounce, remote):  # noqa: F811
    cfg = make_cfg(tmp_path, db_url, export={"debounce_s": debounce})
    o = hosted_org(build_org(cfg), golden_kb)
    # Importing the KB notifies the exporter; let that timer fire (with no remote yet, so it pushes
    # nothing) before the remote is set, or a loaded machine fires it afterwards and pushes an extra time.
    assert o.srv.exporter.wait_idle(10)
    o.admin.update_kb("test", "hall", export_remote=f"file://{remote}")
    return o


def team_note(o, text):
    r = o.as_user(DAVE).put(f"/kb/hall/api/team-notes/{IDS['target']}", json={"text": text})
    assert r.status_code == 200, r.text


@pytest.fixture
def pushes(monkeypatch):
    log = []
    real = E.push

    def spy(cfg, root, remote, branch):
        log.append(time.monotonic())
        return real(cfg, root, remote, branch)
    monkeypatch.setattr(E, "push", spy)
    return log


class ManualTimers:
    """Stands in for `threading.Timer` inside the exporter: a timer is recorded, never started, and
    the test fires it. The window's length is then a number the test reads, not a race against how
    long three requests take on a busy machine."""

    def __init__(self, monkeypatch):
        self.armed = []
        timers = self

        class Timer:
            daemon = True

            def __init__(self, wait, fn, args=()):
                self.wait, self.fn, self.args, self.live = wait, fn, args, True

            def start(self):
                timers.armed.append(self)

            def cancel(self):
                self.live = False
        monkeypatch.setattr(E, "threading", types.SimpleNamespace(Lock=threading.Lock, Timer=Timer))

    def fire(self):
        [t] = [t for t in self.armed if t.live]
        t.live = False
        t.fn(*t.args)
        return t.wait


def test_a_team_notes_edit_reaches_the_remote_and_changes_inside_the_window_wait_for_it(
        tmp_path, db_url, server_env, golden_kb, pushes, monkeypatch):  # noqa: F811
    remote = bare(tmp_path)
    o = hosted(tmp_path, db_url, golden_kb, 1.0, remote)
    timers = ManualTimers(monkeypatch)
    now = time.monotonic()
    o.srv.exporter.clock = lambda: now          # a clock that stands still: the window never runs out by itself
    try:
        team_note(o, "first")
        assert timers.fire() <= 1.0, "the first change is pushed without waiting out more than one window"
        assert len(pushes) == 1
        assert remote_head(remote) == git(o.folder("hall"), "rev-parse", "HEAD").strip()
        for text in ("second", "third", "fourth"):
            team_note(o, text)
        assert len(pushes) == 1, "changes inside export.debounce_s do not push at once"
        assert len([t for t in timers.armed if t.live]) == 1, "the three edits share one timer"
        assert timers.fire() == 1.0, "that timer waits out the window"
        assert len(pushes) == 2, "one push covers the three edits"
        local = git(o.folder("hall"), "rev-parse", "HEAD").strip()
        assert remote_head(remote) == local, "the last change is on the remote"
        assert "fourth" in subprocess.run(["git", "--git-dir", str(remote), "log", "-p", "-1", "main"],
                                          capture_output=True, text=True).stdout
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_an_mcp_proposal_and_a_decision_export_too(tmp_path, db_url, server_env, golden_kb, pushes):  # noqa: F811
    remote = bare(tmp_path)
    o = hosted(tmp_path, db_url, golden_kb, 0.2, remote)
    try:
        res = mcp_tool(o, CAROL, "/kb/hall/mcp", "propose", {
            "kind": "add-alias", "rationale": "same thing",
            "patch": {"kind": "concept", "pending_key": "x", "slug": "pull-request-triage", "aliases": ["PR triage"]}})
        assert o.srv.exporter.wait_idle(10)
        assert remote_head(remote) == git(o.folder("hall"), "rev-parse", "HEAD").strip()
        r = o.as_user(DAVE).post(f"/kb/hall/api/proposals/{res['proposal']}/reject", json={"note": "no"})
        assert r.status_code == 200, r.text
        assert o.srv.exporter.wait_idle(10)
        local = git(o.folder("hall"), "rev-parse", "HEAD").strip()
        assert remote_head(remote) == local
        assert "reject" in git(o.folder("hall"), "log", "-1", "--format=%s")
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_a_kb_without_a_remote_does_nothing(tmp_path, db_url, server_env, golden_kb, pushes):  # noqa: F811
    o = hosted_org(build_org(make_cfg(tmp_path, db_url, export={"debounce_s": 0})), golden_kb)
    try:
        team_note(o, "local only")
        assert o.srv.exporter.wait_idle(10) and pushes == []
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_a_failed_push_is_audited_and_never_fails_the_request(tmp_path, db_url, server_env, golden_kb, pushes):  # noqa: F811
    o = hosted(tmp_path, db_url, golden_kb, 0, tmp_path / "missing.git")
    try:
        team_note(o, "will not push")
        assert o.srv.exporter.wait_idle(10)
        assert o.srv.exporter.last["hall"]["status"] == "failed"
        failed = [a for a in o.admin.list_audit() if a["action"] == "export.failed"]
        assert failed and failed[0]["target"] == "hall"
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_shutdown_pushes_a_change_still_waiting_out_the_window(tmp_path, db_url, server_env, golden_kb, pushes):  # noqa: F811
    remote = bare(tmp_path)
    o = hosted(tmp_path, db_url, golden_kb, 600, remote)
    try:
        team_note(o, "one")
        assert o.srv.exporter.wait_idle(10) and len(pushes) == 1
        team_note(o, "two")
        assert len(pushes) == 1 and remote_head(remote) != git(o.folder("hall"), "rev-parse", "HEAD").strip()
        o.srv.exporter.flush()
        assert remote_head(remote) == git(o.folder("hall"), "rev-parse", "HEAD").strip()
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()
