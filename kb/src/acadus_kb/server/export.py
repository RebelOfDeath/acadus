"""Git export: after a job that committed, push the hosted KB to its export
remote. A failed push is recorded on the job and never fails the job.

Credentials come from the environment, never from the remote URL or the
command line (which other processes on the machine can read): an HTTPS
token goes in as an `http.extraHeader` through GIT_CONFIG_* variables, an
SSH deploy key through GIT_SSH_COMMAND. GIT_ALLOW_PROTOCOL limits git to
https and ssh (plus file with `export.allow_local`), and the remote was
checked when it was saved and is checked again here
(`admin.check_export_remote`): no transport helper can run a command, and
the token only goes to a remote under `export.allowed_remote_prefixes`. An
SSH host key is checked against `export.known_hosts_file`, or accepted on
first use only with `export.ssh_accept_new`. Error text has the token
removed before it is stored.

The push sends the hosted KB's whole history (`HEAD`), so everything ever
committed in it reaches the remote; an import starts a fresh history by
default for that reason (hosting.import_folder).

Commits made in the server process (a proposal decision, team notes, a
proposal filed over MCP) export too, through `Exporter`: the push is
debounced, at most one per KB per `export.debounce_s`, and a change made
inside the window is pushed when the window ends, so the last change always
reaches the remote."""
from __future__ import annotations

import base64
import logging
import os
import shlex
import subprocess
import threading
import time
from pathlib import Path

PUSH_TIMEOUT_S = 300
log = logging.getLogger(__name__)


def redact(text: str, secrets_: list[str]) -> str:
    for s in secrets_:
        if s:
            text = text.replace(s, "[redacted]")
    return text


def push(cfg, root: Path, remote: str, branch: str | None) -> dict:
    """{"status": "pushed" | "failed", "error"?}."""
    from .admin import OpError, check_export_remote, is_ssh_remote
    branch = branch or cfg.export_branch or "main"
    try:
        check_export_remote(remote, cfg)
    except OpError as e:
        return {"status": "failed", "error": f"refused: {e}"}
    env = {k: v for k, v in os.environ.items() if k not in cfg.secret_env_names()}
    env.update({"GIT_TERMINAL_PROMPT": "0", "GIT_ALLOW_PROTOCOL": "https:ssh" + (":file" if cfg.export_allow_local else ""),
                "GIT_CONFIG_NOSYSTEM": "1"})
    token = cfg.secret(cfg.export_token_env)
    hidden = [token] if token else []
    if token and remote.startswith("https://"):
        basic = base64.b64encode(f"{cfg.export_token_user}:{token}".encode()).decode()
        hidden.append(basic)
        env.update({"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "http.extraHeader",
                    "GIT_CONFIG_VALUE_0": f"Authorization: Basic {basic}"})
    if is_ssh_remote(remote):
        ssh = ["ssh", "-o", "BatchMode=yes"]
        if cfg.export_ssh_key_file:
            ssh += ["-i", cfg.export_ssh_key_file, "-o", "IdentitiesOnly=yes"]
        if cfg.export_known_hosts_file:
            ssh += ["-o", f"UserKnownHostsFile={cfg.export_known_hosts_file}", "-o", "StrictHostKeyChecking=yes"]
        else:
            ssh += ["-o", "StrictHostKeyChecking=accept-new"]
        env["GIT_SSH_COMMAND"] = " ".join(shlex.quote(a) for a in ssh)
    try:
        r = subprocess.run(["git", "-C", str(root), "push", "--porcelain", "--", remote, f"HEAD:refs/heads/{branch}"],
                           capture_output=True, text=True, env=env, timeout=PUSH_TIMEOUT_S, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired) as e:
        return {"status": "failed", "error": redact(f"{type(e).__name__}: {e}", hidden)[:2000]}
    if r.returncode != 0:
        return {"status": "failed", "error": redact((r.stderr or r.stdout).strip(), hidden)[:2000]}
    return {"status": "pushed"}


class Exporter:
    """Debounced pushes for commits made in the server process. `notify(slug)`
    marks a KB changed. The first change after a quiet period pushes at once
    (on a timer thread, so the request does not wait); changes inside
    `export.debounce_s` of the last push are pushed together when the window
    ends. A failed push is written to the audit log as `export.failed` (the
    same record a failing job export makes), kept in `last`, and never
    raises into the request. `flush()` pushes whatever is waiting, for
    shutdown."""

    def __init__(self, cfg, db, clock=time.monotonic):
        self.cfg = cfg
        self.db = db
        self.clock = clock
        self.lock = threading.Lock()
        self.state: dict[str, dict] = {}
        self.last: dict[str, dict] = {}        # slug -> the outcome of its latest push
        self.pushes: list[tuple[str, str]] = []   # (slug, head) of every push attempted, for tests and diagnostics
        self.closed = False

    def notify(self, slug: str) -> None:
        with self.lock:
            if self.closed:
                return
            st = self.state.setdefault(slug, {"last_at": None, "timer": None, "dirty": False, "running": False})
            st["dirty"] = True
            if st["timer"] is None and not st["running"]:
                self._arm(slug, st)

    def _arm(self, slug: str, st: dict) -> None:
        wait = 0.0 if st["last_at"] is None else max(0.0, st["last_at"] + self.cfg.export_debounce_s - self.clock())
        timer = threading.Timer(wait, self._run, args=(slug,))
        timer.daemon = True
        st["timer"] = timer
        timer.start()

    def _run(self, slug: str) -> None:
        with self.lock:
            st = self.state[slug]
            st["timer"] = None
            if not st["dirty"] or st["running"]:
                return
            st["dirty"], st["running"] = False, True
        try:
            self._push(slug)
        finally:
            with self.lock:
                st["running"], st["last_at"] = False, self.clock()
                if st["dirty"] and st["timer"] is None and not self.closed:
                    self._arm(slug, st)

    def _push(self, slug: str) -> None:
        from . import db as D, hosting
        try:
            with self.db.read() as con:
                row = D.row_dict(con.execute(D.kbs.select().where(D.kbs.c.slug == slug)).first())
            if not row or not row.get("export_remote"):
                return
            root = hosting.kb_folder(self.cfg, slug)
            head = hosting.head(root)
            if head is None or self.last.get(slug, {}).get("head") == head:
                return
            self.pushes.append((slug, head))
            res = push(self.cfg, root, row["export_remote"], row.get("export_branch"))
        except Exception as e:   # the export must never break a request or a thread
            res = {"status": "failed", "error": f"server error: {type(e).__name__}"}
            head = None
        self.last[slug] = {**res, "head": head if res["status"] == "pushed" else None}
        if res["status"] == "pushed":
            log.debug("exported %s at %s", slug, (head or "")[:12])   # successes are not audited
        if res["status"] == "failed":
            try:
                with self.db.tx() as con:
                    from . import db as D
                    D.audit_row(con, "system", "export.failed", slug, error=res.get("error"), source="web-commit")
            except Exception:   # a database that is gone (shutdown) has nowhere to record it
                pass

    def flush(self) -> None:
        """Cancels the timers and pushes every KB that changed since its last push."""
        with self.lock:
            pending = []
            for slug, st in self.state.items():
                if st["timer"] is not None:
                    st["timer"].cancel()
                    st["timer"] = None
                if st["dirty"] and not st["running"]:
                    st["dirty"] = False
                    pending.append(slug)
            self.closed = True
        for slug in pending:
            self._push(slug)

    def wait_idle(self, timeout: float = 30) -> bool:
        """Tests: true once no timer is armed and no push is running."""
        end = time.time() + timeout
        while time.time() < end:
            with self.lock:
                if all(st["timer"] is None and not st["running"] for st in self.state.values()):
                    return True
            time.sleep(0.02)
        return False


def exporter(cfg, db) -> Exporter:
    """The one Exporter for a database handle, made on first use."""
    if getattr(db, "exporter", None) is None:
        db.exporter = Exporter(cfg, db)
    return db.exporter
