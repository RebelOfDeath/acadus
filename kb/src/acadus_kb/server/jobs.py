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
a path. `add` is the one kind a contributor may start; the rest need a
maintainer.

The subprocess gets an explicit environment: PATH, HOME, LANG, TZ, the
variables named in `jobs.pass_env`, the server's model key
(`jobs.model_key_env`) under the name `[provider]` in server.toml chooses,
and the database URL (`server.job_database_url` when set, a role limited to
the overlay tables). Nothing else from the server's environment reaches it.
The `[provider]` table also replaces the KB's own provider kind, endpoint,
key variable, and models (jobrun applies it), so a KB's config cannot send
the key elsewhere. The key is removed from every line before the log is
written. A job still running after `jobs.timeout_s` is killed and marked
`timed-out`.

After a job, if HEAD moved and the KB has an export remote, the worker
pushes (`export.push`); the outcome goes on the job row."""
from __future__ import annotations

import json
import os
import re
import signal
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
CONTRIBUTOR_KINDS = ("add", "copy")
FREE_KINDS = ("dedupe", "reindex", "validate")   # these never call a model
REF_RE = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}:[A-Za-z0-9][A-Za-z0-9._:-]{0,199}")
# What `add` accepts: a staged inbox file, a DOI, an arXiv id, or a web address. Anything else could
# name a file on the server, which `add` would read.
INBOX_RE = re.compile(r"inbox/[A-Za-z0-9._ -]{1,200}\.(pdf|bib)", re.I)
LABEL_RE = re.compile(r"(10\.\d{4,9}/\S{1,300}|(arxiv:)?\d{4}\.\d{4,5}(v\d+)?|https?://\S{1,500})", re.I)
UPLOAD_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(txt|pdf)")
DECISION_RE = re.compile(r"skip|add|attach:[A-Za-z0-9][A-Za-z0-9._:-]{0,199}")
NEAR_RE = re.compile(r"reuse|fresh|different")   # the value of a `near:<origin>` decision about a cached card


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


def _plain(value, what: str, limit: int = 500) -> str:
    if not isinstance(value, str) or not value or len(value) > limit or value.startswith("-") or \
            any(c.isspace() or ord(c) < 32 for c in value):
        raise KBError(f"{what} must be one word of at most {limit} characters, not starting with -")
    return value


def _heal(a):
    pid = a.get("paper_id")
    if not isinstance(pid, str) or not ID_RE.fullmatch(pid):
        raise KBError("heal needs a paper_id")
    action = a.get("action") or "retry"
    if action == "retry":
        return ["heal", pid, "--retry", *_num(a, "budget_usd")]
    if action in ("doi", "arxiv", "url"):
        return ["heal", pid, f"--{action}", _plain(a.get("value"), action), *_num(a, "budget_usd")]
    if action in ("text", "pdf"):
        name = a.get("value")
        if not isinstance(name, str) or not UPLOAD_RE.fullmatch(name) or not name.endswith(".txt" if action == "text" else ".pdf"):
            raise KBError(f"heal with {action} needs the name of an uploaded file")
        return ["heal", pid, f"--{action}", f".acadus-kb/uploads/{name}", *_num(a, "budget_usd")]
    raise KBError("heal action is retry, doi, arxiv, url, text, or pdf")


def _add(a):
    items = a.get("items")
    if not isinstance(items, list) or not items or len(items) > 200:
        raise KBError("add needs items: 1 to 200 staged inbox files, DOIs, arXiv ids, or URLs")
    for it in items:
        if not isinstance(it, str) or not (INBOX_RE.fullmatch(it) and ".." not in it or LABEL_RE.fullmatch(it)):
            raise KBError(f"not a staged inbox file, DOI, arXiv id, or URL: {str(it)[:80]!r}")
    decisions = a.get("decisions") or {}
    if not isinstance(decisions, dict) or len(decisions) > 200 or not all(
            isinstance(k, str) and len(k) <= 600 and isinstance(v, str)
            and (NEAR_RE if k.startswith("near:") else DECISION_RE).fullmatch(v) for k, v in decisions.items()):
        raise KBError("decisions map each item to skip, add, or attach:<paper id>, and near:<item> to reuse, fresh, or different")
    argv = ["add", *items]
    if decisions:
        argv += ["--decisions", json.dumps(decisions, ensure_ascii=False, sort_keys=True)]
    return argv + ["--on-duplicate", "add", *_num(a, "budget_usd")]


def _copy(a):
    ref = a.get("ref")
    if not isinstance(ref, str) or not REF_RE.fullmatch(ref):
        raise KBError("copy needs ref, UPSTREAM:PAPER_ID")
    return ["copy", ref, *_num(a, "budget_usd")]


def _promote(a):
    argv = ["promote", *_num(a, "budget_usd")]
    if a.get("key") is not None:
        if a.get("kind") not in ("concept", "challenge"):
            raise KBError("kind must be concept or challenge")
        argv += ["--kind", a["kind"], "--key", _plain(a["key"], "key", 300)]
    return argv


KINDS = {
    "sync": _sync,
    "recard": _recard,
    "promote": _promote,
    "heal": _heal,
    "add": _add,
    "copy": _copy,
    "hygiene": lambda a: ["hygiene", *(["--no-model"] if _bool(a, "no_model") else []), *_num(a, "budget_usd")],
    "dedupe": lambda a: ["dedupe"],
    "synth": lambda a: ["synth", "--stale", *_num(a, "budget_usd")],
    "reindex": lambda a: ["reindex"],
    "validate": lambda a: ["validate"],
}
ARG_KEYS = {"sync": {"retry_failed", "stale_limit", "budget_usd"}, "recard": {"older_than_model", "all", "only", "budget_usd"},
            "promote": {"budget_usd", "kind", "key"}, "heal": {"paper_id", "action", "value", "budget_usd"},
            "add": {"items", "decisions", "budget_usd"}, "copy": {"ref", "budget_usd"}, "hygiene": {"no_model", "budget_usd"},
            "dedupe": set(), "synth": {"budget_usd"}, "reindex": set(), "validate": set()}


def is_kb_flag(token: str) -> bool:
    """`--kb`, `--kb=...`, or an abbreviation argparse would read as it: the one option that names which KB a
    command runs on, which only the server may choose."""
    head = token.split("=", 1)[0]
    return len(head) >= 3 and "--kb".startswith(head) and head.startswith("--")


def ext_kind(kind: str, kb=None):
    """The `JobKind` an extension declares for `<extension>.<kind>`, or None when `kind` is not one, the
    extension is not installed, or the opened `kb` (none given counts as not enabled) does not enable it. A caller answers None
    as it answers any unknown kind."""
    from .. import extensions
    name, dot, short = kind.partition(".")
    ext = extensions.installed().get(name) if dot else None
    if ext is None or short not in ext.jobs:
        return None
    if kb is None or ext not in extensions.enabled(kb):
        return None
    return ext.jobs[short]


def build_argv(kind: str, args: dict | None, kb=None) -> list[str]:
    """The command line for a job. A kind of an extension needs the opened `kb`: only a KB that enables
    the extension may run it, and a refusal reads as for any unknown kind."""
    jk = ext_kind(kind, kb) if "." in kind else None
    if kind not in KINDS and jk is None:
        raise KBError(f"a job is one of {', '.join(sorted(KINDS))}")
    args = {} if args is None else args
    if not isinstance(args, dict):
        raise KBError("args must be an object")
    unknown = set(args) - (ARG_KEYS[kind] if jk is None else set(jk.arg_keys))
    if unknown:
        raise KBError(f"{kind} takes no {', '.join(sorted(unknown))}")
    argv = (KINDS[kind] if jk is None else jk.argv)(args)
    if jk is not None:
        name = kind.partition(".")[0]
        if not isinstance(argv, list) or not argv or not all(isinstance(a, str) for a in argv) or argv[0] != name:
            raise KBError(f"{kind} must run `acadus-kb {name} ...`")
        if any(is_kb_flag(a) for a in argv[1:]):
            raise KBError(f"{kind} may not choose the knowledge base")
    return argv


def min_role(kind: str, kb=None) -> str:
    jk = ext_kind(kind, kb) if "." in kind else None
    if jk is not None:
        return jk.min_role
    return "contributor" if kind in CONTRIBUTOR_KINDS else "maintainer"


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
        self.job_upstreams: dict[int, dict] = {}
        # Called with the KB id when a job on it ends, before the next one starts (the server files
        # the contributions that arrived while the job held the KB).
        self.after_job = None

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
            n = con.execute(D.jobs.update().where(D.jobs.c.status.in_(ACTIVE)).values(
                status="interrupted", finished_at=now_utc())).rowcount
            if n:
                D.audit_row(con, "system", "job.interrupted", "", count=n)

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
    def submit(self, kb_row: dict, kind: str, args: dict | None, actor: str, upstreams: dict | None = None) -> dict:
        """`upstreams` maps the upstream names a `copy` reads to the hosted
        KBs the caller was allowed to read ({name: {root, kb_id}}), checked
        by the caller; jobrun opens only those."""
        if self.stopping:
            raise KBError("the server is shutting down")
        kb = hosting.open_kb(self.cfg, self.db, kb_row)
        argv = build_argv(kind, args, kb)
        if kind not in FREE_KINDS and not (kind == "hygiene" and "--no-model" in argv):
            self.cfg.check_payer(actor)
        if kind == "add":
            # Staged files go in as absolute paths, as `serve web` passes them, so the
            # duplicate decisions the Drop page made (keyed by that path) still match.
            inbox = (kb.root / "inbox").resolve()
            out = []
            for a in argv:
                if INBOX_RE.fullmatch(a):
                    f = (kb.root / a).resolve()
                    if f.parent != inbox or not f.is_file():
                        raise KBError(f"not a staged inbox file: {a}")
                    a = str(f)
                out.append(a)
            argv = out
        if kind in ("sync", "add", "copy") and kb.is_shared and "@" in actor:
            argv += ["--user", actor]   # reading statuses a source sets on new papers go to the person who ran it
        with self.db.tx() as con:
            job_id = con.execute(D.jobs.insert().values(kb_id=kb_row["id"], kind=kind, argv=json.dumps(argv), status="queued",
                                                        actor=actor, created_at=now_utc()).returning(D.jobs.c.id)).scalar()
            D.audit_row(con, actor, "job.start", kb_row["slug"], job=job_id, kind=kind, argv=argv)
        if upstreams:
            self.job_upstreams[job_id] = upstreams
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
    def _env(self, kb, kb_row: dict, job_id: int | None = None, actor: str | None = None) -> tuple[dict, list[str]]:
        """(the job's environment, values to remove from its output). Built
        from an allowlist: nothing else from the server's environment
        reaches the job."""
        env = {**self.cfg.base_env(), **(self.cfg.cli_env() or {})}
        prov = self.cfg.provider
        env.update({"ACADUS_PROGRESS": "1", "ACADUS_SERVER_KB_ID": str(kb_row["id"]), "ACADUS_SERVER_KB_ROOT": str(kb.root),
                    "ACADUS_SERVER_KB_SLUG": kb_row["slug"], "ACADUS_SERVER_ACTOR": actor or "",
                    "ACADUS_SERVER_CACHE_MAX": str(self.cfg.cache_max_record_kb * 1024),
                    "ACADUS_SERVER_DB_URL": self.cfg.job_db_url(), "PYTHONUNBUFFERED": "1",
                    "ACADUS_SERVER_PROVIDER": json.dumps({**prov.overrides(), "server.forced": True,
                                                          **({"server.ask_budget_ceiling": self.cfg.limit_ask_budget_usd}
                                                             if self.cfg.limit_ask_budget_usd is not None else {})})})
        if job_id in self.job_upstreams:
            env["ACADUS_SERVER_UPSTREAMS"] = json.dumps(self.job_upstreams.pop(job_id))
        hidden = []
        if prov.base_url_env and os.environ.get(prov.base_url_env):
            env[prov.base_url_env] = os.environ[prov.base_url_env]
            hidden.append(os.environ[prov.base_url_env])   # a gateway URL can carry a secret path segment
        hidden.extend(v for v in prov.extra_headers.values() if len(v) >= 6)   # header values may carry a token
        key = self.cfg.secret(self.cfg.model_key_env)
        if key:
            env[prov.key_env()] = key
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
            if self.after_job is not None and not self.stopping:
                try:
                    self.after_job(kb_row["id"])
                except Exception:
                    pass
            self._dispatch()

    def _run_job(self, job: dict, kb_row: dict) -> None:
        kb = hosting.open_kb(self.cfg, self.db, kb_row)
        self.cfg.jobs_dir.mkdir(parents=True, exist_ok=True)
        log_rel = f"jobs/{job['id']}.log"
        log_path = self.cfg.data_dir / log_rel
        before = hosting.head(kb.root)
        env, hidden = self._env(kb, kb_row, job["id"], job["actor"])
        values: dict = {"log_path": log_rel, "head_before": before}
        timed_out = threading.Event()
        out_lines: list[str] = []
        code = None
        try:
            with open(log_path, "w", encoding="utf-8") as log:
                log.write(f"$ acadus-kb {' '.join(json.loads(job['argv']))}\n")
                log.flush()
                try:
                    proc = subprocess.Popen([*self.command, *json.loads(job["argv"])], stdout=subprocess.PIPE,
                                            stderr=subprocess.STDOUT, text=True, env=env, cwd=str(kb.root),
                                            stdin=subprocess.DEVNULL, errors="replace", start_new_session=True)
                except OSError as e:
                    log.write(f"could not start: {e}\n")
                    raise
                with self.lock:
                    self.running[kb_row["id"]]["proc"] = proc
                timer = threading.Timer(self.cfg.job_timeout_s, self._time_out, args=(proc, timed_out))
                timer.daemon = True
                timer.start()
                try:
                    for line in proc.stdout:
                        line = export.redact(line, hidden)
                        out_lines.append(line)
                        del out_lines[:-50]
                        log.write(line)
                        log.flush()
                    code = proc.wait()
                finally:
                    timer.cancel()
                if timed_out.is_set():
                    log.write(f"stopped after jobs.timeout_s = {self.cfg.job_timeout_s:g} seconds\n")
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
        status = "timed-out" if timed_out.is_set() else "interrupted" if self.stopping and code not in (0, None) else (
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
            if status == "timed-out":
                D.audit_row(con, "system", "job.timed-out", kb_row["slug"], job=job["id"], timeout_s=self.cfg.job_timeout_s)
            if status == "interrupted":     # the server is stopping; `recover` audits the ones a crash left
                D.audit_row(con, "system", "job.interrupted", kb_row["slug"], job=job["id"])

    @staticmethod
    def _time_out(proc, flag: threading.Event) -> None:
        """Kills the job and everything it started (its own process group)."""
        flag.set()
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (OSError, AttributeError):
            try:
                proc.kill()
            except OSError:
                pass

    def log(self, job: dict) -> str:
        if not job.get("log_path"):
            return ""
        path = (self.cfg.data_dir / job["log_path"]).resolve()
        if path.parent != self.cfg.jobs_dir.resolve() or not path.is_file():
            return ""
        return path.read_text(encoding="utf-8", errors="replace")[-200_000:]
