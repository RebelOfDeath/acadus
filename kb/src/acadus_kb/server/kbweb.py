"""The per-KB web UI, its JSON API, and MCP, hosted under `/kb/<slug>/`.

The routes are `web.ROUTES`, the table `acadus-kb serve web` serves, with
three differences:

- the gate is the server's `require(role)` in place of the access token and
  the loopback-Host check. `ROLES` gives every route its minimum role on the
  KB; a route missing from it answers 403 (fail closed), and a test checks
  that none is missing;
- the KB is opened for each request with `hosting.open_kb(..., user=email)`,
  so reading state and notes come from the acting person's rows in the
  database and no route can reach anyone else's;
- runs go through the server: add, heal, promote, and retry are jobs on the
  `Worker` (one at a time per KB, the database overlay, the server's model
  key, an audit row); Ask runs in process through the agent harness with the
  person's role, on the provider `[provider]` in server.toml names, and its
  history is kept per person in the database.

Writes made in process (a proposal decision, team notes, a proposal filed
over MCP, notes in a hosted personal KB) are committed to the KB's git
repository so the snapshot and the export carry them.

`/kb/<slug>/mcp` is MCP over streamable HTTP for personal access tokens: the
tools the caller's role allows (read-only tokens get no write tools), with
the caller as the acting user."""
from __future__ import annotations

import json
import threading
import time
import uuid
from collections import OrderedDict

import sqlalchemy as sa
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
from starlette.routing import Route

from .. import ask as ask_mod, extensions, personal, web
from ..kb import KBError, Store
from ..util import now_utc
from . import authz, db as D, hosting
from .admin import OpError
from .auth import AuthError
from .jobs import ACTIVE, job_public, min_role

NOTES_MAX = web.NOTES_MAX
HUB_KEEP_S = 3600
PAGE_CSP = ("default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; "
            "connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")

# (method, path in web.ROUTES or HOSTED) -> the minimum role on the KB. "public" needs no sign-in.
ROLES = {
    ("GET", "/"): "reader",
    ("GET", "/healthz"): "public",
    ("GET", "/api/overview"): "reader",
    ("GET", "/api/nodes"): "reader",
    ("GET", "/api/papers"): "reader",
    ("GET", "/api/source/{id:path}"): "reader",
    ("GET", "/api/search"): "reader",
    ("GET", "/api/get/{id:path}"): "reader",
    ("GET", "/api/neighbors/{id:path}"): "reader",
    ("GET", "/api/concepts"): "reader",
    ("GET", "/api/challenges"): "reader",
    ("GET", "/api/contradictions"): "reader",
    ("GET", "/api/timeline/{target:path}"): "reader",
    ("GET", "/api/queue"): "reader",
    ("GET", "/api/proposals"): "reader",
    ("POST", "/api/proposals/{id}/{outcome:str}"): "maintainer",
    ("GET", "/api/near-hits/{id:path}"): "reader",     # cached cards for this paper, with who made them and when
    ("POST", "/api/near-hits/{id:path}"): "maintainer",  # reuse or decline one: approves or rejects its reuse-card proposal
    ("POST", "/api/mark"): "reader",                 # the person's own overlay only
    ("POST", "/api/inbox"): "contributor",
    ("POST", "/api/unstage"): "contributor",
    ("POST", "/api/plan"): "contributor",
    ("POST", "/api/jobs"): "contributor",            # served by the app's job route: add is contributor, the rest maintainer
    ("POST", "/api/heal"): "maintainer",
    ("POST", "/api/heal-upload"): "maintainer",
    ("POST", "/api/retry-failed"): "maintainer",
    ("POST", "/api/promote"): "maintainer",
    ("POST", "/api/ask"): "reader",
    ("GET", "/api/asks"): "reader",                  # the person's own questions only
    ("GET", "/api/stream/{id}"): "reader",           # the person's own runs; maintainers see every job
    ("GET", "/{name}"): "public",
    ("GET", "/api/upstreams"): "reader",
    ("POST", "/api/pull"): "reader",                 # a no-op on the server: hosted upstreams are read in place
    ("POST", "/api/copy"): "contributor",            # and reader on the upstream (the resolver checks it)
    ("PUT", "/api/notes/{id:path}"): "reader",       # personal notes, the person's own overlay
    ("PUT", "/api/team-notes/{id:path}"): "maintainer",
}
# Routes of web.ROUTES that the app serves with its own handler at the same address.
SERVED_BY_APP = {("POST", "/api/jobs")}


def server_display(cfg, slug: str) -> dict:
    p = cfg.provider
    return {"root": f"{cfg.public_base_url}/kb/{slug}/", "provider": p.kind, "model": p.model_card,
            "claude": "code" if p.kind == "claude-cli" else "none"}


def force_provider(cfg, kb, kb_row: dict | None = None) -> None:
    """The server's `[provider]` in place of the KB's own (headers included),
    with the key read in this process from `jobs.model_key_env`, and the
    KB's Ask limits held to the server's `[limits]` ceilings. With the
    `claude-cli` kind, `claude` gets the environment `cfg.cli_env` builds, and
    Ask's MCP server is `mcprun`, which opens the hosted KB of `kb_row`."""
    for key, value in cfg.provider.overrides(key_env=cfg.model_key_env).items():
        kb.config.set(key, value)
    kb.config.set("web.ask_engine", "claude-cli" if cfg.provider.kind == "claude-cli" else "harness")
    kb.config.cli_env = cfg.cli_env()
    if kb_row is not None and cfg.provider.kind == "claude-cli":
        from .mcprun import launcher
        kb.mcp_launcher = launcher(cfg, kb, kb_row)
    for key, value in cfg.capped_ask_limits(kb).items():
        kb.config.set(key, value)
    mark_forced(kb, cfg.limit_ask_budget_usd)


def mark_forced(kb, budget_ceiling) -> None:
    """Tells the core (and every extension through it) that this KB runs under the server's provider: an
    extension's own model keys are ignored and its budgets are held to `limits.ask_budget_usd` (see
    `extensions.server_forced` and `extensions.capped_budget`)."""
    kb.config.set("server.forced", True)
    if budget_ceiling is not None:
        kb.config.set("server.ask_budget_ceiling", float(budget_ceiling))


def claim_run_slot(srv, email: str | None = None):
    """What every paid run an extension starts on the server goes through, a streamed route and an MCP tool alike:
    `email` must be someone the server's model key may serve, the key must be set, and a slot of `jobs.max_concurrent_asks` must be free. Returns the function
    that gives the slot back; raises a `KBError` (an `OpError` 429 when the slots are taken) otherwise."""
    srv.cfg.check_model(email)
    if not srv.ask_slots.acquire(blocking=False):
        raise OpError(429, "the server is answering as many questions as jobs.max_concurrent_asks allows; try again shortly")
    return srv.ask_slots.release


def paid_gate(srv, email: str | None = None):
    """The `paid_gate` of a hosted MCP server: a context manager that holds a slot for the length of one call."""
    import contextlib

    @contextlib.contextmanager
    def gate():
        release = claim_run_slot(srv, email)
        try:
            yield
        finally:
            release()
    return gate


class HostedEnv:
    """One request's environment: the KB opened for the acting person."""

    def __init__(self, srv, kb_row: dict, ctx):
        self.srv = srv
        self.cfg = srv.cfg
        self.kb_row = kb_row
        self.ident = ctx.ident
        self.email = ctx.ident.email
        self.role = ctx.role
        self.kb = hosting.open_kb(srv.cfg, srv.db, kb_row, user=self.email, kb_scope=ctx.ident.kb_scope)
        force_provider(srv.cfg, self.kb, kb_row)

    def who(self, request):
        return self.email

    # Jobs ---------------------------------------------------------------------------------------
    def job(self, kind: str, args: dict) -> dict:
        need = min_role(kind, self.kb)
        if not authz.at_least(self.role, need):
            raise AuthError(403, f"this needs the {need} role on this KB")
        job = self.srv.worker.submit(self.kb_row, kind, args, self.email)
        return {"id": f"job-{job['id']}", "job": job_public(job, self.kb_row["slug"])}

    def start_add(self, request, items, decisions):
        args = []
        for it in items if isinstance(items, list) else []:
            if isinstance(it, dict) and it.get("path"):
                args.append(str(it["path"]))
            elif isinstance(it, dict) and it.get("label"):
                args.append(str(it["label"]).strip())
        if not args:
            raise KBError("nothing to add")
        extra = {"decisions": {str(k): str(v) for k, v in decisions.items()}} if isinstance(decisions, dict) and decisions else {}
        return self.job("add", {"items": args, **extra})

    def start_heal(self, request, body):
        pid = str(body.get("paper_id") or "")
        if Store(self.kb).paper_rel(pid) is None:
            raise KBError(f"no paper {pid!r}")
        action, value = body.get("action") or "retry", str(body.get("value") or "").strip()
        args = {"paper_id": pid, "action": action}
        if action in ("doi", "arxiv", "url"):
            if not value:
                raise KBError(f"no {action} given")
            args["value"] = value
        elif action == "text":
            name = f"text-{uuid.uuid4().hex[:12]}.txt"
            (web._uploads(self.kb) / name).write_text(value, encoding="utf-8")
            args["value"] = name
        elif action == "pdf":
            from pathlib import Path
            name = Path(value).name
            f = web._uploads(self.kb) / name
            if not name.lower().endswith(".pdf") or not f.is_file():
                raise KBError("upload the PDF first")
            args["value"] = name
        elif action != "retry":
            raise KBError(f"unknown heal action {action!r}")
        return self.job("heal", args)

    def start_promote(self, request, kind, key):
        return self.job("promote", {"kind": kind, "key": key} if key else {})

    def start_retry_failed(self, request):
        return self.job("sync", {"retry_failed": True})

    # Upstreams ----------------------------------------------------------------------------------
    def start_pull(self, request, name):
        """Nothing to pull: a hosted KB reads its upstreams on this server in
        place. The stream reports that, as `acadus-kb pull` would."""
        from .. import upstreams
        ups = [upstreams.get_upstream(self.kb, name)] if name else upstreams.upstream_list(self.kb)
        results = [{"name": u.name, "status": "hosted",
                    "reason": "this server reads the upstream directly; there is nothing to pull"} for u in ups]
        from . import contrib
        mapped = contrib.hosted_mappings(self.srv, self.kb_row, self.kb, self.email)
        item = self.srv.hub.new("pull", owner=self.email, kb_id=self.kb_row["id"], at=time.time())
        run = {"status": "success", "reason": None, "papers": 0, "calls": 0, "cost_usd": 0.0, "duration_s": 0,
               "rejected_items": 0, "created": [], "papers_info": {}, "summary": {"upstreams": results, "pruned": [],
                                                                                   **({"contributions": mapped} if mapped else {})}}
        self.srv.hub.push(item, {"type": "log", "text": "hosted: nothing to pull"})
        self.srv.hub.push(item, {"type": "done", "run": run})
        return {"id": item["id"]}

    def start_copy(self, request, ref):
        """`copy` as a server job: contributor here (checked by the route and
        the job), and reader on the upstream (the resolver opens it only then)."""
        from .. import upstreams
        from ..mirrorcards import parse_ref
        layer, pid = parse_ref(self.kb, ref)
        up = upstreams.get_upstream(self.kb, layer)
        source = self.kb.upstream_resolver(up) if self.kb.upstream_resolver else None
        if source is None:
            raise OpError(404, f"upstream {layer!r} is not available to you")
        row = hosting.upstream_row(self.cfg, self.srv.db, up)
        need = min_role("copy")
        if not authz.at_least(self.role, need):
            raise AuthError(403, f"this needs the {need} role on this KB")
        job = self.srv.worker.submit(self.kb_row, "copy", {"ref": f"{layer}:{pid}"}, self.email,
                                     upstreams={layer: {"root": str(source.root), "kb_id": row["id"]}})
        return {"id": f"job-{job['id']}", "job": job_public(job, self.kb_row["slug"])}

    def contribute_extension(self, request, extension, kind, ref, to, plan=False) -> dict:
        """An extension's contribution to an upstream on this server (`contrib.from_hosted`)."""
        from types import SimpleNamespace
        from . import contrib
        return contrib.from_hosted(self.srv, SimpleNamespace(ident=self.ident, kb=self.kb_row, role=self.role),
                                   {"kind": kind, "extension": extension, "id": ref, "to": to, "plan": bool(plan)})

    # Ask ----------------------------------------------------------------------------------------
    def start_ask(self, request, question, about, layer=None):
        from ..upstreams import select_layers
        question = (question or "").strip()
        if not question:
            raise KBError("empty question")
        self.cfg.check_model(self.email, "Ask")
        plan = ask_mod.prepare(self.kb)
        layers = tuple(select_layers(self.kb, layer).names) if layer else ()
        srv = self.srv
        if not srv.ask_slots.acquire(blocking=False):
            raise OpError(429, "the server is answering as many questions as jobs.max_concurrent_asks allows; ask again shortly")
        _prune(srv.hub)
        item = srv.hub.new("ask", question=question, about=about, owner=self.email, kb_id=self.kb_row["id"], at=time.time())
        full = ask_mod.scoped_question(self.kb, question, about, self.email)
        kb, email, role, kb_row, user_id = self.kb, self.email, self.role, self.kb_row, self.ident.user["id"]

        def run():
            out = None
            try:
                out = ask_mod.run(kb, plan, full, email, lambda ev: srv.hub.push(item, ev), layers=layers, role=role)
            except Exception as e:  # the page must always get an end event
                srv.hub.push(item, {"type": "error", "text": f"{type(e).__name__}: {e}"})
            finally:
                srv.ask_slots.release()
            if out is None:
                return
            res = out["result"]
            with srv.db.tx() as con:
                con.execute(D.asks.insert().values(
                    user_id=user_id, kb_id=kb_row["id"], asked_at=now_utc(), question=question, about=about,
                    answer=out["answer"], tools=json.dumps(out["tools"], ensure_ascii=False, default=str),
                    result=json.dumps(res, ensure_ascii=False, default=str)))
                # Who asked and what it cost; never the question, which can say what a person is reading.
                D.audit_row(con, email, "ask", kb_row["slug"], model=res.get("model"), cost_usd=res.get("cost_usd"),
                            turns=res.get("turns"))

        threading.Thread(target=run, daemon=True, name=f"ask-{item['id']}").start()
        return {"id": item["id"]}

    def start_run(self, request, kind: str, run, **meta) -> dict:
        """What an extension's route uses to stream a model run, as Ask is streamed: a slot of
        `jobs.max_concurrent_asks`, the server's model key required, and a stream only this person can read."""
        web.check_meta(meta)
        release = claim_run_slot(self.srv, self.email)
        try:
            _prune(self.srv.hub)
            item = self.srv.hub.new(kind, owner=self.email, kb_id=self.kb_row["id"], at=time.time(), **meta)
            return {"id": web._spawn(self.srv.hub, item, run, after=release)}
        except BaseException:
            release()
            raise

    def wrote(self, request, message: str, **audit) -> None:
        """Commits what an in-process write changed in the record folders, and audits it (who and what, never text)."""
        hosting.commit_changes(self.kb, f"acadus-kb server: {message} ({self.email})")
        with self.srv.db.tx() as con:
            D.audit_row(con, self.email, "ext.write", self.kb_row["slug"], what=message, **audit)

    def asks(self, request):
        with self.srv.db.read() as con:
            rows = con.execute(sa.select(D.asks).where(D.asks.c.user_id == self.ident.user["id"],
                                                       D.asks.c.kb_id == self.kb_row["id"])
                               .order_by(D.asks.c.id.desc()).limit(40))
            return [{"question": r.question, "asked_at": r.asked_at, "result": json.loads(r.result) or {"cost_usd": 0},
                     "answer": r.answer, "tools": json.loads(r.tools) or [], "about": r.about} for r in rows]


def _prune(hub) -> None:
    """Finished Ask streams are kept an hour for a page that reconnects."""
    cutoff = time.time() - HUB_KEEP_S
    with hub.lock:
        for key in [k for k, v in hub.items.items() if v.get("done") and v.get("at", 0) < cutoff]:
            del hub.items[key]


# Hosted-only routes ---------------------------------------------------------------------------

def _notes_text(body: dict) -> str:
    text = body.get("text")
    if not isinstance(text, str) or len(text) > NOTES_MAX:
        raise KBError(f"send {{\"text\": ...}} with at most {NOTES_MAX} characters")
    return text


def _paper(env, request) -> str:
    pid = request.path_params["id"]
    if Store(env.kb).paper_rel(pid) is None:
        raise KBError(f"no paper {pid!r}")
    return pid


def put_notes(env, request, body) -> dict:
    """The acting person's own notes on a paper: the overlay in a shared KB,
    the record's `## Notes` in a hosted personal KB (its owner's)."""
    pid, text = _paper(env, request), _notes_text(body)
    if env.kb.is_shared:
        personal.for_kb(env.kb, env.email).set_notes(pid, text if text.strip() else None)
    else:
        personal.FilePersonalState(env.kb).set_notes(pid, "\n" + text.strip() + "\n" if text.strip() else "")
        hosting.commit_changes(env.kb, f"acadus-kb server: notes on {pid}")
    return {"status": "success", "paper_id": pid, "notes": text}


def put_team_notes(env, request, body) -> dict:
    """A shared KB's team notes: the `## Notes` section every reader sees."""
    if not env.kb.is_shared:
        raise KBError("this KB is personal: its notes belong to its owner (PUT api/notes)")
    pid, text = _paper(env, request), _notes_text(body)
    personal.FilePersonalState(env.kb).set_notes(pid, "\n" + text.strip() + "\n" if text.strip() else "")
    hosting.commit_changes(env.kb, f"acadus-kb server: team notes on {pid} ({env.email})")
    with env.srv.db.tx() as con:
        D.audit_row(con, env.email, "kb.team_notes", env.kb_row["slug"], paper=pid)
    return {"status": "success", "paper_id": pid, "notes": text}


def hosted_decide(env, request, body) -> dict:
    from . import contrib
    res = web.decide(env, request, body)
    outcome = request.path_params["outcome"]
    pid = request.path_params["id"]
    hosting.commit_changes(env.kb, f"acadus-kb server: {outcome} {pid} ({env.email})")
    with env.srv.db.tx() as con:
        D.audit_row(con, env.email, f"proposal.{outcome}", env.kb_row["slug"], proposal=pid)
    contrib.on_decision(env.srv, env.kb_row, pid, env.email)
    return res


def hosted_near(env, request, body) -> dict:
    res = web.decide_near(env, request, body)
    pid = request.path_params["id"]
    hosting.commit_changes(env.kb, f"acadus-kb server: cached card for {pid}: {body.get('choice')} ({env.email})")
    with env.srv.db.tx() as con:
        D.audit_row(con, env.email, "proposal.near-hit", env.kb_row["slug"], paper=pid, choice=str(body.get("choice")))
    return res


HOSTED = [web.WebRoute("/api/notes/{id:path}", fn=put_notes, method="PUT"),
          web.WebRoute("/api/team-notes/{id:path}", fn=put_team_notes, method="PUT")]
OVERRIDES = {("POST", "/api/proposals/{id}/{outcome:str}"): hosted_decide,
             ("POST", "/api/near-hits/{id:path}"): hosted_near,
             ("GET", "/api/overview"): lambda e, r, b: web.overview(e.kb, user=e.email,
                                                                   display=server_display(e.cfg, e.kb_row["slug"]))}


# Job streams ----------------------------------------------------------------------------------

def _summary(lines: list[str]) -> dict:
    for line in reversed(lines):
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if isinstance(rec, dict) and rec.get("type") not in ("event", "call"):
            return rec
    return {}


def job_done(kb, job: dict, log_text: str) -> dict:
    """The `done` event the Drop page and task slots read, built from the
    job row and the command's JSON summary, as `web.start_job` builds it."""
    summary = _summary(log_text.splitlines())
    store = Store(kb)
    created = [p for p in summary.get("new_papers") or [] if isinstance(p, str) and store.paper_rel(p)]
    heads = {}
    for pid in created:
        try:
            fm, _ = store.doc(store.paper_rel(pid))
            heads[pid] = {"title": fm.get("title"), "delta": (fm.get("delta") or {}).get("headline")}
        except (TypeError, ValueError, KeyError, FileNotFoundError):
            heads[pid] = {"title": pid, "delta": None}
    run_log = {}
    rel = summary.get("run_log")
    if isinstance(rel, str):
        path = (kb.root / rel).resolve()
        if path.parent == kb.runs.resolve() and path.is_file():
            try:
                run_log = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                pass
    status = job["status"] if job["status"] in ("interrupted", "timed-out") else summary.get("status") or job["status"]
    started, finished = job.get("started_at"), job.get("finished_at")
    return {"status": status, "reason": summary.get("reason"), "papers": len(created),
            "calls": len(run_log.get("calls") or []), "cost_usd": job.get("cost_usd") or summary.get("cost_usd") or 0.0,
            "duration_s": web._duration({"started_at": started, "finished_at": finished}) or 0,
            "rejected_items": len(run_log.get("rejected_items") or []), "created": created, "papers_info": heads,
            "summary": web._small(summary)}


def job_events(srv, request, kb, job_id: int):
    """Server-sent events for one job: its log as it grows, then `done`."""
    async def gen():
        import anyio
        pos, buf, said_queued = 0, b"", False
        while True:
            job = await run_in_threadpool(srv.worker.get, job_id)
            if job is None:
                yield {"data": json.dumps({"type": "error", "text": "the job is gone"})}
                yield {"event": "end", "data": "{}"}
                return
            if job["status"] == "queued" and not said_queued:
                said_queued = True
                yield {"data": json.dumps({"type": "log", "text": "queued: another job on this KB runs first"})}
            chunk = await run_in_threadpool(_read_from, srv.cfg, job, pos)
            pos += len(chunk)
            buf += chunk
            *lines, buf = buf.split(b"\n")
            for line in lines:
                ev = web._progress_event(line.decode("utf-8", "replace"))
                if ev:
                    yield {"data": json.dumps(ev, ensure_ascii=False, default=str)}
            if job["status"] not in ACTIVE and not chunk:
                log = await run_in_threadpool(srv.worker.log, job)
                done = await run_in_threadpool(job_done, kb, job, log)
                yield {"data": json.dumps({"type": "done", "run": done}, ensure_ascii=False, default=str)}
                yield {"event": "end", "data": "{}"}
                return
            if await request.is_disconnected():
                return
            await anyio.sleep(0.3)
    return gen()


def _read_from(cfg, job: dict, pos: int) -> bytes:
    if not job.get("log_path"):
        return b""
    path = (cfg.data_dir / job["log_path"]).resolve()
    if path.parent != cfg.jobs_dir.resolve() or not path.is_file():
        return b""
    with open(path, "rb") as f:
        f.seek(pos)
        return f.read(1_000_000)


# Mounting -------------------------------------------------------------------------------------

def routes(srv, require, resolve_kb) -> list:
    """The /kb/{slug}/... routes for every entry of web.ROUTES and HOSTED,
    each behind its role, plus the MCP endpoint."""
    from sse_starlette.sse import EventSourceResponse
    cfg = srv.cfg
    async def to_slash(request):
        return RedirectResponse(f"/kb/{request.path_params['slug']}/", status_code=308)
    to_slash.acadus_level = "public"
    out: list = [Route("/kb/{slug}", to_slash)]

    def fail_closed(path):
        async def handler(request):
            return JSONResponse({"error": f"no role is set for {path}; refused"}, status_code=403)
        handler.acadus_level = None
        return handler

    def not_enabled(wr, env):
        """A route of an extension this KB does not enable is as absent as any unknown route. Checked after the
        role, so a KB the caller cannot read still answers as it always does."""
        return wr.ext is not None and wr.ext not in {e.name for e in extensions.enabled(env.kb)}

    def json_route(wr, level):
        fn = OVERRIDES.get((wr.method, wr.path), wr.fn)

        @require(level)
        def handler(request, ctx):
            env = HostedEnv(srv, ctx.kb, ctx)
            if not_enabled(wr, env):
                return PlainTextResponse("Not Found", status_code=404)
            try:
                return fn(env, request, ctx.body)
            except (KeyError, TypeError, ValueError) as e:
                raise OpError(400, f"bad request: {type(e).__name__}: {e}")
        return handler

    def upload_route(wr, level):
        @require(level, body=False)
        async def handler(request, ctx):
            form = await request.form(max_part_size=web.UPLOAD_MAX)
            env = await run_in_threadpool(HostedEnv, srv, ctx.kb, ctx)
            if not_enabled(wr, env):
                return PlainTextResponse("Not Found", status_code=404)
            (env.kb.root / "inbox").mkdir(exist_ok=True)   # git keeps no empty folder, so an imported KB may lack it
            return await run_in_threadpool(wr.fn, env, request, form)
        return handler

    @require("reader")
    async def stream(request, ctx):
        sid = request.path_params["id"]
        if sid.startswith("job-") and sid[4:].isdigit():
            job = await run_in_threadpool(srv.worker.get, int(sid[4:]))
            if job is None or job["kb_id"] != ctx.kb["id"] or not (
                    job["actor"] == ctx.ident.email or authz.at_least(ctx.role, "maintainer")):
                raise OpError(404, "no such stream")
            kb = await run_in_threadpool(hosting.open_kb, cfg, srv.db, ctx.kb, ctx.ident.email)
            return EventSourceResponse(job_events(srv, request, kb, job["id"]))
        item = srv.hub.items.get(sid)
        if item is None or item.get("owner") != ctx.ident.email or item.get("kb_id") != ctx.kb["id"]:
            raise OpError(404, "no such stream")
        return EventSourceResponse(web.sse_events(request, item))

    async def page(request: Request):
        slug = request.path_params["slug"]
        try:
            ident = await run_in_threadpool(srv.auth.identify, request)
            kb_row, _ = await run_in_threadpool(resolve_kb, ident, slug)
        except (AuthError, KBError) as e:
            status = getattr(e, "status", 400)
            if status == 401 and cfg.mode != "header":
                return RedirectResponse(f"/auth/login?next=/kb/{slug}/", status_code=302)
            return HTMLResponse(error_page(status, getattr(e, "message", str(e))), status_code=status,
                                headers={"content-security-policy": PAGE_CSP})
        exts = []
        if extensions.installed():      # open the KB only when there is an extension that it could enable
            try:
                kb = await run_in_threadpool(hosting.open_kb, cfg, srv.db, kb_row, ident.email)
                exts = extensions.enabled(kb)
            except Exception:           # a KB whose config cannot be read gets the page it always got
                exts = []
        html = web.index_html(exts)
        meta = f'<meta name="acadus-kb-server" content="{_attr(kb_row["slug"])}">\n'
        return HTMLResponse(html.replace("<head>\n", "<head>\n  " + meta, 1),
                            headers={"content-security-policy": PAGE_CSP, "cache-control": "no-store"})
    page.acadus_level = "reader"

    async def static(request: Request):
        try:
            hosting.check_slug(request.path_params["slug"])
        except KBError:
            return PlainTextResponse("not found", status_code=404)
        return asset_response(request.path_params["name"])
    static.acadus_level = "public"

    async def healthz(request: Request):
        return PlainTextResponse("ok")
    healthz.acadus_level = "public"

    async def ext_static(request: Request):
        """An installed extension's asset. Public like the core's, and not tied to a KB: the page that loads
        it is the one that checks the KB enables the extension, and a lookup here would tell anyone which
        KBs exist and what they enable."""
        try:
            hosting.check_slug(request.path_params["slug"])
        except KBError:
            return PlainTextResponse("not found", status_code=404)
        ext = extensions.installed().get(request.path_params["ext"])
        f = web.ext_asset(ext, request.path_params["name"]) if ext else None
        if f is None:
            return PlainTextResponse("not found", status_code=404)
        from importlib import resources
        with resources.as_file(f) as path:
            return FileResponse(path, headers={"cache-control": "no-cache"})
    ext_static.acadus_level = "public"

    ext_wrs = [wr for e in extensions.installed().values() for wr in web.ext_routes(e)]
    roles = {**ROLES, **ext_role_entries(ext_wrs)}
    table = [*web.ROUTES, *HOSTED, *ext_wrs]
    if extensions.installed():
        out.append(Route("/kb/{slug}/x/{ext}/{name}", ext_static))
    for wr in table:
        key = (wr.method, wr.path)
        if key in SERVED_BY_APP:
            continue
        path = "/kb/{slug}" + wr.path
        level = roles.get(key)
        if wr.kind == "static":
            out.append(Route("/kb/{slug}/mcp", HostedMCP(srv, resolve_kb), methods=["GET", "POST", "DELETE"]))
        if level is None:
            endpoint = fail_closed(wr.path)
        elif wr.kind == "json":
            endpoint = json_route(wr, level)
        elif wr.kind == "upload":
            endpoint = upload_route(wr, level)
        else:
            endpoint = {"stream": stream, "page": page, "static": static, "health": healthz}[wr.kind]
        out.append(Route(path, endpoint, methods=[wr.method]))
    return out


def ext_role_entries(wrs) -> dict:
    """The `ROLES` entries of extension routes, each from the role declared next to the route. A route
    declared without one has no entry, and so is refused."""
    return {(wr.method, wr.path): wr.role for wr in wrs if wr.role}


def _attr(text: str) -> str:
    import html
    return html.escape(text, quote=True)


def asset_response(name: str) -> Response:
    """A file of the web UI or the server pages, by name."""
    f = web.read_asset(name) or server_asset(name)
    if f is None:
        return PlainTextResponse("not found", status_code=404)
    from importlib import resources
    with resources.as_file(f) as path:
        return FileResponse(path, headers={"cache-control": "no-cache"})


def server_asset(name: str):
    import re
    from importlib import resources
    if not re.fullmatch(r"[a-z0-9_.-]+\.(js|css)", name):
        return None
    f = resources.files("acadus_kb").joinpath("assets/server").joinpath(name)
    return f if f.is_file() else None


def error_page(status: int, message: str) -> str:
    import html
    title = {404: "Not found", 403: "Not allowed", 401: "Sign in"}.get(status, "Error")
    return (f"<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">"
            f"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{title}</title>"
            "<link rel=\"stylesheet\" href=\"/assets/fonts.css\"><link rel=\"stylesheet\" href=\"/assets/app.css\">"
            "<link rel=\"stylesheet\" href=\"/assets/phone.css\" media=\"(max-width: 820px)\"></head>"
            "<body class=\"server\"><main><div class=\"page\"><div class=\"eyebrow\"><b>acadus-kb</b>"
            f"<span>{status}</span></div><h1 class=\"title\">{title}</h1><p class=\"lede\">{html.escape(message)}</p>"
            "<a class=\"btn\" href=\"/\">All knowledge bases</a></div></main></body></html>")


# MCP ------------------------------------------------------------------------------------------

class McpCache:
    """Built MCP servers, so a request does not rebuild the server and list
    every file of the KB. An entry is keyed by what shapes the server (KB,
    role, user, layer selection, the tools offered, the token's scope) and is
    valid while its stamp (the KB's HEAD, the index file's mtime, the config
    file's mtime) is unchanged. Least recently used entries go first once
    `size` is reached."""

    def __init__(self, size: int = 64):
        self.size = max(1, int(size))
        self.items: "OrderedDict[tuple, tuple]" = OrderedDict()
        self.lock = threading.Lock()
        self.builds = 0     # how many times a server was built, for tests and diagnostics

    def get(self, key: tuple, stamp: tuple, build):
        with self.lock:
            hit = self.items.get(key)
            if hit is not None and hit[0] == stamp:
                self.items.move_to_end(key)
                return hit[1]
        value = build()
        with self.lock:
            self.builds += 1
            self.items[key] = (stamp, value)
            self.items.move_to_end(key)
            while len(self.items) > self.size:
                self.items.popitem(last=False)
        return value


def kb_stamp(root) -> tuple:
    """(HEAD, index mtime, config mtime) of a KB folder: changes when a
    commit, an index update, or a config edit makes a built MCP server out
    of date."""
    from ..config import CONFIG_NAME
    from ..kb import STATE_DIR

    def mtime(path):
        try:
            return path.stat().st_mtime_ns
        except OSError:
            return None
    return (hosting.head(root), mtime(root / STATE_DIR / "index.sqlite"), mtime(root / CONFIG_NAME))


class HostedMCP:
    """`/kb/<slug>/mcp`: the KB's MCP server over streamable HTTP for the
    caller (stateless mode: no server-side session to hijack). The built
    server is cached per (KB, role, user, layer selection, tools, token
    scope) until the KB's HEAD or index changes (`McpCache`); each request
    still gets its own transport. Only a bearer token authenticates here:
    cookies and the proxy's identity header are ambient, and a cross-site
    page could send them."""

    def __init__(self, srv, resolve_kb):
        self.srv = srv
        self.resolve_kb = resolve_kb
        self.acadus_level = "reader"
        self.cache = McpCache(srv.cfg.mcp_cache_size)

    async def __call__(self, scope, receive, send):
        from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
        from mcp.server.transport_security import TransportSecuritySettings

        from .. import tools as T
        from ..mcp_server import build_server
        srv = self.srv
        request = Request(scope, receive)
        try:
            ident = await run_in_threadpool(srv.auth.identify, request)
            if ident.via not in ("pat", "token"):
                raise AuthError(401, "MCP needs a personal access token: Authorization: Bearer acadus_pat_...")
            kb_row, role = await run_in_threadpool(self.resolve_kb, ident, scope["path_params"]["slug"])
        except AuthError as e:
            headers = {"www-authenticate": "Bearer"} if e.status == 401 else None
            return await JSONResponse({"error": e.message}, status_code=e.status, headers=headers)(scope, receive, send)
        names = [t.name for t in T.select(role=role, writes=not ident.read_only)]
        layers: tuple = ()      # the hosted endpoint takes no layer selection of its own
        key = (kb_row["id"], role, ident.email, layers, tuple(names), ident.kb_scope)

        def build():
            kb = hosting.open_kb(srv.cfg, srv.db, kb_row, user=ident.email, kb_scope=ident.kb_scope)
            force_provider(srv.cfg, kb, kb_row)       # the server's provider and ceilings, as on every other hosted path
            # The extension tools of this KB follow the core's; `names` was chosen before the KB was open.
            offered = names + [t.name for t in T.select(role=role, writes=not ident.read_only, kb=kb) if t.name not in T.REGISTRY]
            server = build_server(kb, user=ident.email, role=role, tools=offered, layers=layers, source=ident.email,
                                  explain_errors=True, paid_gate=paid_gate(srv, ident.email))
            return kb, getattr(server, "_lowlevel_server", None) or getattr(server, "_mcp_server")

        def cached():
            stamp = kb_stamp(hosting.kb_folder(srv.cfg, kb_row["slug"]))
            return self.cache.get(key, stamp, build)

        kb, low = await run_in_threadpool(cached)
        manager = StreamableHTTPSessionManager(app=low, stateless=True, json_response=True,
                                               security_settings=TransportSecuritySettings(enable_dns_rebinding_protection=False))
        async with manager.run():
            await manager.handle_request(scope, receive, send)
        if request.method == "POST" and not ident.read_only and authz.at_least(role, "contributor"):
            await run_in_threadpool(hosting.commit_changes, kb, f"acadus-kb server: changes over MCP ({ident.email})")
