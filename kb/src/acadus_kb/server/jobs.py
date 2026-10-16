"""Server-run pipeline jobs.

A job is one `acadus-kb` command run as a subprocess on a hosted KB, the way
the local web UI runs `start_job`, through `jobrun` so personal state goes
to the database. The worker runs at most one job per KB at a time (a second
one waits as `queued`; the KB's file lock would refuse it anyway) and at most
`jobs.max_concurrent` across KBs. Rows in `jobs` record each run; a job that
was queued or running when the server stopped is marked `interrupted` at the
next start and is not rerun.

Only the commands in `KINDS` can run, each with typed, checked arguments,
and argv is a list (no shell), so nothing a request sends becomes a flag or
a path. The subprocess gets the server's model key (`jobs.model_key_env`)
under the name the KB's provider reads, and none of the server's own
secrets. The key is removed from every line before the log is written.

After a job, if HEAD moved and the KB has an export remote, the worker
pushes (`export.push`); the outcome goes on the job row."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time

import sqlalchemy as sa

from ..kb import KBError
from ..util import now_utc
from . import db as D, export, hosting

ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,199}")
ACTIVE = ("queued", "running")


def _bool(args: dict, key: str) -> bool:
    v = args.get(key, False)
    if not isinstance(v, bool):
        raise KBError(f"{key} must be true or false")
    return v


def _num(args: dict, key: str, cast=float, low: float = 0) -> list[str]:
    if args.get(key) is None:
        return []
    v = args[key]
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v < low:
        raise KBError(f"{key} must be a number of at least {low}")
    return [f"--{key.replace('_', '-')}", str(cast(v))]


def _ids(args: dict, key: str) -> list[str]:
    v = args.get(key) or []
    if not isinstance(v, list) or not all(isinstance(i, str) and ID_RE.fullmatch(i) for i in v) or len(v) > 500:
        raise KBError(f"{key} must be a list of record ids")
    return v


def _sync(a):
    return ["sync", *(["--retry-failed"] if _bool(a, "retry_failed") else []), *_num(a, "stale_limit", int),
            *_num(a, "budget_usd")]


def _recard(a):
    only = _ids(a, "only")
    argv = ["recard", *(["--older-than-model"] if _bool(a, "older_than_model") else []),
            *(["--all"] if _bool(a, "all") else []), *_num(a, "budget_usd")]
    return argv + (["--only", *only] if only else [])


def _heal(a):
    pid = a.get("paper_id")
    if not isinstance(pid, str) or not ID_RE.fullmatch(pid):
        raise KBError("heal needs a paper_id")
    return ["heal", pid, "--retry", *_num(a, "budget_usd")]


KINDS = {
    "sync": _sync,
    "recard": _recard,
    "promote": lambda a: ["promote", *_num(a, "budget_usd")],
    "heal": _heal,
    "hygiene": lambda a: ["hygiene", *(["--no-model"] if _bool(a, "no_model") else []), *_num(a, "budget_usd")],
    "dedupe": lambda a: ["dedupe"],
    "synth": lambda a: ["synth", "--stale", *_num(a, "budget_usd")],
    "reindex": lambda a: ["reindex"],
    "validate": lambda a: ["validate"],
}
ARG_KEYS = {"sync": {"retry_failed", "stale_limit", "budget_usd"}, "recard": {"older_than_model", "all", "only", "budget_usd"},
            "promote": {"budget_usd"}, "heal": {"paper_id", "budget_usd"}, "hygiene": {"no_model", "budget_usd"},
            "dedupe": set(), "synth": {"budget_usd"}, "reindex": set(), "validate": set()}


def build_argv(kind: str, args: dict | None) -> list[str]:
    if kind not in KINDS:
        raise KBError(f"a job is one of {', '.join(sorted(KINDS))}")
    args = {} if args is None else args
    if not isinstance(args, dict):
        raise KBError("args must be an object")
    unknown = set(args) - ARG_KEYS[kind]
    if unknown:
        raise KBError(f"{kind} takes no {', '.join(sorted(unknown))}")
    return KINDS[kind](args)


def provider_key_env(kb) -> str:
    if kb.config.get("provider.kind") == "openai-compatible":
        return kb.config.get("provider.api_key_env") or "OPENAI_API_KEY"
    return "ANTHROPIC_API_KEY"


def job_public(row: dict, slug: str | None = None, maintainer: bool = True) -> dict:
    out = {"id": row["id"], "kb": slug, "kind": row["kind"], "argv": json.loads(row["argv"]), "status": row["status"],
           "actor": row["actor"], "created_at": row["created_at"], "started_at": row["started_at"],
           "finished_at": row["finished_at"], "exit_code": row["exit_code"], "cost_usd": row["cost_usd"],
           "committed": bool(row["head_after"] and row["head_after"] != row["head_before"]),
           "export_status": row["export_status"]}
    if maintainer:
        out["export_error"] = row["export_error"]
    return out


class Worker:
    def __init__(self, cfg, db: D.DB, command: list[str] | None = None):
        self.cfg = cfg
        self.db = db
        # Tests replace this with a script; the server always runs jobrun.
        self.command = command or [sys.executable, "-m", "acadus_kb.server.jobrun"]
        self.lock = threading.Lock()
        self.running: dict[int, dict] = {}          # kb_id -> {"job": id, "proc": Popen | None}
        self.threads: list[threading.Thread] = []
        self.stopping = False

    # Lifecycle ---------------------------------------------------------------------------------
    def recover(self) -> int:
        """Marks jobs a previous process left queued or running as interrupted."""
        with self.db.tx() as con:
            n = con.execute(D.jobs.update().where(D.jobs.c.status.in_(ACTIVE)).values(
                status="interrupted", finished_at=now_utc())).rowcount
            if n:
                D.audit_row(con, "system", "job.interrupted", "", count=n)
        return n

    def shutdown(self, timeout: float = 10) -> None:
        self.stopping = True
        with self.lock:
            procs = [r["proc"] for r in self.running.values() if r.get("proc")]
        for p in procs:
            try:
                p.terminate()
            except OSError:
                pass
        for t in list(self.threads):
            t.join(timeout)
        with self.db.tx() as con:
            con.execute(D.jobs.update().where(D.jobs.c.status.in_(ACTIVE)).values(status="interrupted", finished_at=now_utc()))

    def wait_idle(self, timeout: float = 60) -> bool:
        end = time.time() + timeout
        while time.time() < end:
            with self.lock:
                busy = bool(self.running)
            if not busy:
                with self.db.read() as con:
                    if not con.execute(sa.select(D.jobs.c.id).where(D.jobs.c.status.in_(ACTIVE))).first():
                        return True
            time.sleep(0.05)
        return False

    # Submitting -------------------------------------------------------------------------------
    def submit(self, kb_row: dict, kind: str, args: dict | None, actor: str) -> dict:
        if self.stopping:
            raise KBError("the server is shutting down")
        argv = build_argv(kind, args)
        kb = hosting.open_kb(self.cfg, self.db, kb_row)
        if kind == "sync" and kb.is_shared and "@" in actor:
            argv += ["--user", actor]   # reading statuses a source sets on new papers go to the person who ran it
        with self.db.tx() as con:
            job_id = con.execute(D.jobs.insert().values(kb_id=kb_row["id"], kind=kind, argv=json.dumps(argv), status="queued",
                                                        actor=actor, created_at=now_utc()).returning(D.jobs.c.id)).scalar()
            D.audit_row(con, actor, "job.start", kb_row["slug"], job=job_id, kind=kind, argv=argv)
        self._dispatch()
        return self.get(job_id)

    def get(self, job_id: int) -> dict | None:
        with self.db.read() as con:
            return D.row_dict(con.execute(sa.select(D.jobs).where(D.jobs.c.id == job_id)).first())

    def _dispatch(self) -> None:
        with self.lock:
            if self.stopping:
                return
            with self.db.tx() as con:
                queued = [D.row_dict(r) for r in con.execute(
                    sa.select(D.jobs).where(D.jobs.c.status == "queued").order_by(D.jobs.c.id))]
                for job in queued:
                    if len(self.running) >= self.cfg.max_concurrent:
                        break
                    if job["kb_id"] in self.running:
                        continue
                    kb_row = D.row_dict(con.execute(sa.select(D.kbs).where(D.kbs.c.id == job["kb_id"])).first())
                    if kb_row is None:
                        continue
                    con.execute(D.jobs.update().where(D.jobs.c.id == job["id"]).values(status="running", started_at=now_utc()))
                    self.running[job["kb_id"]] = {"job": job["id"], "proc": None}
                    t = threading.Thread(target=self._run, args=(job, kb_row), daemon=True, name=f"job-{job['id']}")
                    self.threads = [x for x in self.threads if x.is_alive()] + [t]
                    t.start()

    # Running ----------------------------------------------------------------------------------
    def _env(self, kb, kb_row: dict) -> tuple[dict, list[str]]:
        drop = set(self.cfg.secret_env_names()) | {"ACADUS_USER", "ACADUS_KB_ROOT", "ACADUS_WEB_TOKEN"}
        env = {k: v for k, v in os.environ.items() if k not in drop}
        env.update({"ACADUS_PROGRESS": "1", "ACADUS_SERVER_KB_ID": str(kb_row["id"]), "ACADUS_SERVER_KB_ROOT": str(kb.root),
                    "ACADUS_SERVER_DB_URL": self.cfg.db_url(), "PYTHONUNBUFFERED": "1"})
        hidden = []
        key = self.cfg.secret(self.cfg.model_key_env)
        if key:
            env[provider_key_env(kb)] = key
            hidden.append(key)
        for name in self.cfg.secret_env_names():
            v = os.environ.get(name)
            if v:
                hidden.append(v)
        if "@" in env["ACADUS_SERVER_DB_URL"]:
            hidden.append(env["ACADUS_SERVER_DB_URL"])   # it may carry a password
        return env, hidden

    def _run(self, job: dict, kb_row: dict) -> None:
        try:
            self._run_job(job, kb_row)
        except Exception as e:  # the row must not stay `running`
            with self.db.tx() as con:
                con.execute(D.jobs.update().where(D.jobs.c.id == job["id"]).values(
                    status="failure", finished_at=now_utc(), export_error=f"server error: {type(e).__name__}"))
        finally:
            with self.lock:
                self.running.pop(kb_row["id"], None)
            self._dispatch()

    def _run_job(self, job: dict, kb_row: dict) -> None:
        kb = hosting.open_kb(self.cfg, self.db, kb_row)
        self.cfg.jobs_dir.mkdir(parents=True, exist_ok=True)
        log_rel = f"jobs/{job['id']}.log"
        log_path = self.cfg.data_dir / log_rel
        before = hosting.head(kb.root)
        env, hidden = self._env(kb, kb_row)
        values: dict = {"log_path": log_rel, "head_before": before}
        out_lines: list[str] = []
        code = None
        try:
            with open(log_path, "w", encoding="utf-8") as log:
                log.write(f"$ acadus-kb {' '.join(json.loads(job['argv']))}\n")
                log.flush()
                try:
                    proc = subprocess.Popen([*self.command, *json.loads(job["argv"])], stdout=subprocess.PIPE,
                                            stderr=subprocess.STDOUT, text=True, env=env, cwd=str(kb.root),
                                            stdin=subprocess.DEVNULL, errors="replace")
                except OSError as e:
                    log.write(f"could not start: {e}\n")
                    raise
                with self.lock:
                    self.running[kb_row["id"]]["proc"] = proc
                for line in proc.stdout:
                    line = export.redact(line, hidden)
                    out_lines.append(line)
                    del out_lines[:-50]
                    log.write(line)
                    log.flush()
                code = proc.wait()
        except OSError:
            code = -1
        summary = {}
        for line in reversed(out_lines):
            try:
                summary = json.loads(line)
                if isinstance(summary, dict):
                    break
            except ValueError:
                continue
        if not isinstance(summary, dict):
            summary = {}
        after = hosting.head(kb.root)
        status = "interrupted" if self.stopping and code not in (0, None) else (
            "success" if code == 0 and summary.get("status", "success") in ("success", "ok", "no-op", "nothing-to-do")
            else "failure")
        cost = summary.get("cost_usd")
        values.update(status=status, exit_code=code, finished_at=now_utc(), head_after=after,
                      cost_usd=float(cost) if isinstance(cost, (int, float)) else None)
        if after and after != before:
            remote = kb_row.get("export_remote")
            if remote:
                res = export.push(self.cfg, kb.root, remote, kb_row.get("export_branch"))
                values.update(export_status=res["status"], export_error=res.get("error"))
            else:
                values["export_status"] = "none"
        with self.db.tx() as con:
            con.execute(D.jobs.update().where(D.jobs.c.id == job["id"]).values(**values))
            if values.get("export_status") == "failed":
                D.audit_row(con, "system", "job.export.failed", kb_row["slug"], job=job["id"])

    def log(self, job: dict) -> str:
        if not job.get("log_path"):
            return ""
        path = (self.cfg.data_dir / job["log_path"]).resolve()
        if path.parent != self.cfg.jobs_dir.resolve() or not path.is_file():
            return ""
        return path.read_text(encoding="utf-8", errors="replace")[-200_000:]
