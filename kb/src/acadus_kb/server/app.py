"""The org server's HTTP app (Starlette, as the local web UI).

Every route goes through `require(level)`, which identifies the caller
(`auth.Authenticator`), enforces CSRF on ambient credentials, keeps
read-only tokens to safe methods, keeps KB-scoped tokens to their KB, and
checks the level:

- `"user"`: any signed-in person;
- `"admin"`: a server admin;
- a role (`"reader"` ... `"owner"`): the caller's role on the KB named by
  the route's `{slug}`, from `authz.role_for`. A KB the caller cannot read
  is a 404, exactly like a KB that does not exist, so a URL never reveals
  that a KB exists; a role too low for the route is a 403.

The per-KB web UI, its JSON API, and MCP are mounted under `/kb/<slug>/`
behind the same helper (kbweb.py). Every handler carries the level it was
built with (`acadus_level`), so a test can check that no route is left
without one.

An admin reading a KB they hold no grant on is audited (`admin.read`, at
most once per KB and route every ten minutes), since admins are owner of
every KB."""
from __future__ import annotations

import contextlib
import html
import inspect
import ipaddress
import json
import secrets
import threading
import time
from collections import deque
from dataclasses import dataclass, field

import sqlalchemy as sa
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
from starlette.routing import Route

from .. import __version__, web
from ..kb import KBError, LockBusy
from .. import fingerprint as fp, papercache as pc
from . import authz, config as C, db as D, hosting, kbweb
from .cachestore import ID_KINDS, TEXT_HASH_RE, VERSION_RE, CacheStore, ledger_report
from .pages import landing_page
from .admin import Admin, OpError
from .auth import AuthError, Authenticator, Identity, Signer, check_csrf, create_session, end_session, ensure_user, \
    purge_expired, same, session_cookie_name
from .jobs import Worker, job_public, min_role
from .oidc import FLOW_COOKIE, FLOW_SECONDS, OIDC, safe_next

BODY_MAX = 1024 * 1024
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")
SECURITY_HEADERS = [(b"x-content-type-options", b"nosniff"), (b"x-frame-options", b"DENY"),
                    (b"referrer-policy", b"no-referrer"), (b"cross-origin-opener-policy", b"same-origin")]
HTML_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
ADMIN_READ_EVERY_S = 600


class RateLimit:
    """At most `per_minute` hits per key (a client address) in any minute,
    in memory: enough to stop a loop replaying sign-in callbacks."""

    def __init__(self, per_minute: int):
        self.per_minute = per_minute
        self.hits: dict[str, deque] = {}
        self.lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self.lock:
            if len(self.hits) > 10_000:
                self.hits = {k: v for k, v in self.hits.items() if v and v[-1] > now - 60}
            q = self.hits.setdefault(key, deque())
            while q and q[0] <= now - 60:
                q.popleft()
            if len(q) >= self.per_minute:
                return False
            q.append(now)
            return True


def client_address(request, networks: list) -> str:
    """The address a request's rate limit keys on. The immediate peer, unless
    it is inside one of the trusted proxy networks: then the right-most
    address of `X-Forwarded-For` that is not itself a trusted proxy (each
    proxy appends the address it received from, so the right-most untrusted
    one is the first hop nobody on our side vouches for). An untrusted peer's
    header is ignored, so a client cannot choose its own key; so is a header
    whose address does not parse."""
    peer = request.client.host if request.client else "?"
    if not networks:
        return peer
    try:
        ip = ipaddress.ip_address(peer)
    except ValueError:
        return peer
    if not any(ip in n for n in networks):
        return peer
    hops = [h.strip() for value in request.headers.getlist("x-forwarded-for") for h in value.split(",") if h.strip()]
    for hop in reversed(hops):
        try:
            addr = ipaddress.ip_address(hop)
        except ValueError:
            return peer
        if not any(addr in n for n in networks):
            return str(addr)
    return peer


@dataclass
class Ctx:
    ident: Identity
    body: dict = field(default_factory=dict)
    kb: dict | None = None
    role: str | None = None


class Server:
    """Everything a request needs: the config, the database, and the parts
    built from them. One per process."""

    def __init__(self, cfg, db: D.DB | None = None, worker_command: list[str] | None = None):
        self.cfg = cfg
        self.warnings = C.check_secrets(cfg)
        self.db = db or D.open_db(cfg)
        cfg.kbs_dir.mkdir(parents=True, exist_ok=True)
        key = cfg.secret(cfg.session_secret_env)
        self.signer = Signer(key.encode() if key else secrets.token_bytes(32))
        self.auth = Authenticator(cfg, self.db, self.signer)
        self.admin = Admin(cfg, self.db)
        self.cache = CacheStore(self.db, cfg.cache_max_record_kb * 1024)
        self.oidc = OIDC(cfg, self.db, self.signer) if cfg.mode == "oidc" else None
        self.worker = Worker(cfg, self.db, worker_command)
        self.worker.recover()
        from .export import exporter
        self.exporter = exporter(cfg, self.db)
        from . import contrib
        self.worker.after_job = lambda kb_id: contrib.after_job(self, kb_id)
        self.hub = web.Hub()                                   # Ask streams
        self.ask_slots = threading.BoundedSemaphore(cfg.max_concurrent_asks)
        self.login_limit = RateLimit(cfg.login_rate_per_minute)
        self.trusted_networks = cfg.trusted_networks()
        self._admin_reads: dict[tuple, float] = {}
        self._admin_lock = threading.Lock()
        with self.db.tx() as con:
            purge_expired(con)
        contrib.file_all(self)    # what a previous process received while a job held a KB

    def audit_admin_read(self, con, ident, kb: dict, path: str) -> None:
        key = (ident.email, kb["id"], path)
        now = time.monotonic()
        with self._admin_lock:
            if now - self._admin_reads.get(key, -1e9) < ADMIN_READ_EVERY_S:
                return
            self._admin_reads[key] = now
        D.audit_row(con, ident.email, "admin.read", kb["slug"], route=path, via=ident.via)


class SecurityHeaders:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def wrapped(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                have = {k.lower() for k, _ in headers}
                headers += [(k, v) for k, v in SECURITY_HEADERS if k not in have]
                if b"cache-control" not in have:
                    headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": headers}
            await send(message)
        await self.app(scope, receive, wrapped)


def _err(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


async def _body(request: Request) -> tuple[dict, str | None]:
    """(JSON object or form fields, the form's csrf field). Bodies over 1 MB are refused."""
    if request.method in SAFE_METHODS:
        return {}, None
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > BODY_MAX:
        raise AuthError(413, "request body too large")
    raw = b""
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > BODY_MAX:
            raise AuthError(413, "request body too large")
    ctype = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if not raw:
        return {}, None
    if ctype == "application/json":
        try:
            data = json.loads(raw)
        except ValueError:
            raise AuthError(400, "the body is not valid JSON")
        if not isinstance(data, dict):
            raise AuthError(400, "the body must be a JSON object")
        return data, None
    if ctype == "application/x-www-form-urlencoded":
        from urllib.parse import parse_qs
        form = {k: v[0] for k, v in parse_qs(raw.decode("utf-8", "replace")).items()}
        return form, form.get("csrf")
    raise AuthError(415, "send application/json")


def build_app(cfg, db: D.DB | None = None, worker_command: list[str] | None = None) -> Starlette:
    srv = Server(cfg, db, worker_command)
    A, W = srv.admin, srv.worker

    # The one gate --------------------------------------------------------------------------------
    def resolve_kb(ident: Identity, slug: str, path: str = "") -> tuple[dict, str]:
        try:
            hosting.check_slug(slug)
        except KBError:
            raise AuthError(404, "not found")
        with srv.db.read() as con:
            kb = D.row_dict(con.execute(sa.select(D.kbs).where(D.kbs.c.slug == slug)).first())
            role = authz.role_for(con, ident.user, kb["id"], ident.admin) if kb else None
            own = authz.role_for(con, ident.user, kb["id"], False) if kb and ident.admin else role
        if kb is None or role is None or (ident.kb_scope is not None and ident.kb_scope != kb["id"]):
            raise AuthError(404, "not found")
        if ident.admin and own is None:
            with srv.db.tx() as con:
                srv.audit_admin_read(con, ident, kb, path or "/kb/{slug}/")
        return kb, role

    def require(level: str = "user", allow_scoped: bool = False, body: bool = True):
        """`body=False` leaves the request body to the handler (an upload);
        CSRF then comes from the header only. An async `fn` is awaited, a
        plain one runs in the thread pool."""
        def deco(fn):
            is_async = inspect.iscoroutinefunction(fn)

            async def handler(request: Request):
                try:
                    ident = await run_in_threadpool(srv.auth.identify, request)
                    data, form_csrf = await _body(request) if body else ({}, None)
                    check_csrf(ident, request, form_csrf)
                    if ident.read_only and request.method not in SAFE_METHODS:
                        raise AuthError(403, "this token is read-only")
                    ctx = Ctx(ident=ident, body=data)
                    if level in authz.RANK:
                        route = request.scope.get("route")
                        ctx.kb, ctx.role = await run_in_threadpool(resolve_kb, ident, request.path_params["slug"],
                                                                   getattr(route, "path", ""))
                        if not authz.at_least(ctx.role, level):
                            raise AuthError(403, f"this needs the {level} role on this KB")
                    else:
                        if ident.kb_scope is not None and not allow_scoped:
                            raise AuthError(403, "this token is limited to one KB")
                        if level == "admin" and not ident.admin:
                            raise AuthError(403, "this needs a server admin")
                    res = await fn(request, ctx) if is_async else await run_in_threadpool(fn, request, ctx)
                    return res if isinstance(res, Response) else JSONResponse(res)
                except AuthError as e:
                    return _err(e.status, e.message)
                except OpError as e:
                    return _err(e.status, str(e))
                except LockBusy:
                    return _err(409, LockBusy.public)
                except KBError as e:
                    return _err(400, str(e))
            handler.acadus_level = level
            return handler
        return deco

    def actor(ctx: Ctx) -> str:
        return ctx.ident.email

    def p(request, key):
        return request.path_params[key]

    def need(body: dict, key: str, kind=str):
        v = body.get(key)
        if not isinstance(v, kind) or (kind is str and not v):
            raise OpError(400, f"{key} is required")
        return v

    def cookie(resp: Response, name: str, value: str, max_age: int, path: str = "/") -> None:
        resp.set_cookie(name, value, max_age=max_age, path=path, httponly=True, samesite="lax", secure=cfg.secure_cookies)

    def start_session(request: Request, user: dict, next_path: str, how: str) -> Response:
        name = session_cookie_name(cfg)
        with srv.db.tx() as con:
            # A session id the browser brought along is dropped, never promoted (no session fixation).
            end_session(con, srv.signer, request.cookies.get(name))
            purge_expired(con)
            value, _ = create_session(con, cfg, srv.signer, user)
            D.audit_row(con, user["email"], "login", user["email"], via=how)
        resp = RedirectResponse(next_path, status_code=303)
        cookie(resp, name, value, int(cfg.session_hours * 3600))
        return resp

    # Public ------------------------------------------------------------------------------------
    async def healthz(request: Request):
        def check():
            with srv.db.read() as con:
                con.execute(sa.text("SELECT 1"))
        try:
            await run_in_threadpool(check)
        except sa.exc.SQLAlchemyError:
            return PlainTextResponse("database unavailable", status_code=503)
        return PlainTextResponse("ok")

    async def livez(request: Request):
        # The process answers: no database, so an outage there never restarts the pod.
        return PlainTextResponse("ok")

    def limited(request: Request) -> Response | None:
        if srv.login_limit.allow(client_address(request, srv.trusted_networks)):
            return None
        return _err(429, "too many sign-in requests from this address; wait a minute")

    async def login(request: Request):
        if (r := limited(request)) is not None:
            return r
        nxt = safe_next(request.query_params.get("next"))
        if cfg.mode == "oidc":
            try:
                url, flow = await run_in_threadpool(srv.oidc.start, nxt)
            except AuthError as e:
                return _err(e.status, e.message)
            resp = RedirectResponse(url, status_code=302)
            cookie(resp, FLOW_COOKIE, flow, FLOW_SECONDS, path=cfg.oidc.redirect_path)
            return resp
        if cfg.mode == "header":
            return RedirectResponse(nxt, status_code=302)
        if request.method == "POST":
            try:
                form, _ = await _body(request)
            except AuthError as e:
                return _err(e.status, e.message)
            if not same(str(form.get("token") or ""), srv.auth.bootstrap):
                return HTMLResponse(_page("Sign in", "<p>That token is wrong.</p>" + TOKEN_FORM.format(next=html.escape(nxt))),
                                    status_code=401, headers={"content-security-policy": HTML_CSP})

            def go():
                with srv.db.tx() as con:
                    user = ensure_user(con, cfg.token_user, "bootstrap admin", actor="system")
                return start_session(request, user, safe_next(str(form.get("next") or "/")), "token")
            return await run_in_threadpool(go)
        return HTMLResponse(_page("Sign in", TOKEN_FORM.format(next=html.escape(nxt))),
                            headers={"content-security-policy": HTML_CSP})

    async def callback(request: Request):
        if (r := limited(request)) is not None:
            return r

        def go():
            res = srv.oidc.finish(dict(request.query_params), request.cookies.get(FLOW_COOKIE))
            with srv.db.tx() as con:
                user = ensure_user(con, res["email"], res["name"], actor=res["email"], login=True)
            return start_session(request, user, res["next"], "oidc")
        try:
            resp = await run_in_threadpool(go)
        except AuthError as e:
            resp = HTMLResponse(_page("Sign-in failed", f"<p>{html.escape(e.message)}</p><p><a href=\"/auth/login\">Try again</a></p>"),
                                status_code=e.status, headers={"content-security-policy": HTML_CSP})
        # The flow cookie is single use whatever the outcome.
        resp.delete_cookie(FLOW_COOKIE, path=cfg.oidc.redirect_path, secure=cfg.secure_cookies, httponly=True, samesite="lax")
        return resp

    @require("user", allow_scoped=True)
    def logout(request, ctx):
        name = session_cookie_name(cfg)
        with srv.db.tx() as con:
            if ctx.ident.via == "session":
                end_session(con, srv.signer, request.cookies.get(name))
            D.audit_row(con, actor(ctx), "logout", actor(ctx), via=ctx.ident.via)
        if request.headers.get("content-type", "").startswith("application/x-www-form-urlencoded"):
            resp = RedirectResponse("/auth/login" if cfg.mode != "header" else "/", status_code=303)
        else:
            resp = JSONResponse({"status": "signed out"})
        resp.delete_cookie(name, path="/", secure=cfg.secure_cookies, httponly=True, samesite="lax")
        return resp

    # Signed in -----------------------------------------------------------------------------------
    def readable(ctx: Ctx) -> list[dict]:
        with srv.db.read() as con:
            roles = authz.roles_by_kb(con, ctx.ident.user, ctx.ident.admin)
            if ctx.ident.kb_scope is not None:
                roles = {k: v for k, v in roles.items() if k == ctx.ident.kb_scope}
            rows = [D.row_dict(r) for r in con.execute(sa.select(D.kbs).where(D.kbs.c.id.in_(list(roles))).order_by(D.kbs.c.slug))]
            return [A.kb_public(con, kb, role=roles[kb["id"]]) for kb in rows]

    async def landing(request: Request):
        try:
            ident = await run_in_threadpool(srv.auth.identify, request)
        except (AuthError, KBError) as e:
            status = getattr(e, "status", 400)
            if status == 401 and cfg.mode != "header":
                return RedirectResponse("/auth/login", status_code=302)
            return HTMLResponse(_page("acadus-kb", f"<p>{html.escape(getattr(e, 'message', str(e)))}</p>"), status_code=status,
                                headers={"content-security-policy": HTML_CSP})
        kbs = await run_in_threadpool(readable, Ctx(ident=ident))
        return HTMLResponse(landing_page(ident, kbs), headers={"content-security-policy": kbweb.PAGE_CSP})

    async def assets(request: Request):
        return kbweb.asset_response(request.path_params["name"])

    @require("user", allow_scoped=True)
    def me(request, ctx):
        u = ctx.ident.user
        return {"email": u["email"], "name": u["name"], "admin": ctx.ident.admin, "via": ctx.ident.via,
                "csrf_token": ctx.ident.csrf, "mode": cfg.mode, "version": __version__,
                "token": {"kb_scoped": ctx.ident.kb_scope is not None, "read_only": ctx.ident.read_only}
                if ctx.ident.token else None, "kbs": readable(ctx)}

    @require("user", allow_scoped=True)
    def kbs_list(request, ctx):
        return {"kbs": readable(ctx)}

    # Tokens: everyone manages their own ---------------------------------------------------------
    @require("user")
    def tokens_list(request, ctx):
        if request.query_params.get("all") and ctx.ident.admin:
            return {"tokens": A.list_tokens()}
        return {"tokens": A.list_tokens(ctx.ident.email)}

    @require("user")
    def tokens_create(request, ctx):
        if ctx.ident.via == "pat":
            raise AuthError(403, "a token cannot create tokens; sign in, or use `acadus-kb server token create`")
        b = ctx.body
        days = b.get("expires_days")
        if days is not None and (isinstance(days, bool) or not isinstance(days, int)):
            raise OpError(400, "expires_days must be a whole number")
        res = A.create_token(actor(ctx), ctx.ident.email, str(b.get("name") or ""), b.get("kb") or None,
                             bool(b.get("read_only", False)), days)
        return JSONResponse(res, status_code=201)

    @require("user")
    def tokens_revoke(request, ctx):
        return A.revoke_token(actor(ctx), p(request, "id"), None if ctx.ident.admin else ctx.ident.email)

    # The paper cache and the ledger -------------------------------------------------------------
    # Any signed-in person may look records up, with a token limited to one KB too: the cache belongs to
    # the server, not to a KB. Publishing needs a token that is not limited to one KB, and a user.
    # A lookup is counted per day and leaves nothing else behind (cachestore.py).
    @require("user", allow_scoped=True)
    def cache_record(request, ctx):
        version, text_hash = p(request, "version"), p(request, "text_hash")
        if not (VERSION_RE.fullmatch(version) and TEXT_HASH_RE.fullmatch(text_hash)):
            raise OpError(404, "no such record")
        rec = srv.cache.get(version, text_hash)
        if rec is None:
            raise OpError(404, "no such record")
        return rec

    def _number(q, key, cast, default, low, high):
        raw = q.get(key)
        if raw in (None, ""):
            return default
        try:
            return min(high, max(low, cast(raw)))
        except ValueError:
            raise OpError(400, f"{key} must be a number")

    @require("user", allow_scoped=True)
    def cache_candidates(request, ctx):
        q = request.query_params
        version = q.get("card_version") or ""
        if not VERSION_RE.fullmatch(version):
            raise OpError(400, "card_version is required")
        work = pc.work_ids({k: q.get(k) for k in ID_KINDS if q.get(k)})
        fingerprint = {"kind": q.get("fp_kind"), "signature": q.get("fp")} if q.get("fp") else None
        if fp.decode(fingerprint) is None:
            fingerprint = None
        year = _number(q, "year", int, None, 1000, 2200)
        entries = srv.cache.candidates(
            version, work, fingerprint, (q.get("title") or "")[:400] or None, [a[:100] for a in q.getlist("author")[:10]],
            year, _number(q, "jaccard_min", float, 0.8, 0.3, 1.0), _number(q, "limit", int, pc.CANDIDATE_LIMIT, 1, 50))
        return {"entries": entries}

    @require("user", body=False)
    async def cache_publish(request, ctx):
        cap = cfg.cache_max_record_kb * 1024 + 4096
        declared = request.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > cap:
            raise OpError(400, f"the record is larger than cache.max_record_kb ({cfg.cache_max_record_kb} kB)")
        raw = b""
        async for chunk in request.stream():
            raw += chunk
            if len(raw) > cap:
                raise OpError(400, f"the record is larger than cache.max_record_kb ({cfg.cache_max_record_kb} kB)")
        try:
            record = json.loads(raw)
        except ValueError:
            raise OpError(400, "the body is not valid JSON")

        def store():
            wrote = srv.cache.publish(record, ctx.ident.email)
            if wrote:
                srv.cache.record_event(ctx.ident.email, "paid", None, cost_usd=record.get("cost_usd") or 0.0,
                                       model=record.get("model") if isinstance(record.get("model"), str) else None)
            return wrote
        wrote = await run_in_threadpool(store)
        return JSONResponse({"stored": wrote, "key": record["key"]}, status_code=201 if wrote else 200)

    @require("user", allow_scoped=True)
    def cache_stats(request, ctx):
        return srv.cache.stats()

    @require("user")
    def ledger_get(request, ctx):
        q = request.query_params
        try:
            days = int(q["days"]) if q.get("days") else None
        except ValueError:
            raise OpError(400, "days is a number")
        with srv.db.read() as con:
            roles = authz.roles_by_kb(con, ctx.ident.user, ctx.ident.admin)
        maintained = [k for k, r in roles.items() if authz.at_least(r, "maintainer")]
        return ledger_report(srv.db, ctx.ident.email, ctx.ident.admin, maintained, q.get("by") or "user",
                             q.get("kb") or None, days)

    # Admin --------------------------------------------------------------------------------------
    @require("admin")
    def users_list(request, ctx):
        return {"users": A.list_users()}

    @require("admin")
    def users_create(request, ctx):
        u = A.add_user(actor(ctx), need(ctx.body, "email"), str(ctx.body.get("name") or ""), bool(ctx.body.get("admin")))
        return JSONResponse({"id": u["id"], "email": u["email"]}, status_code=201)

    @require("admin")
    def users_update(request, ctx):
        if "admin" not in ctx.body or not isinstance(ctx.body["admin"], bool):
            raise OpError(400, "send {\"admin\": true|false}")
        u = A.set_admin(ctx.ident.user, actor(ctx), p(request, "email"), ctx.body["admin"])
        return {"email": u["email"], "admin_flag": u["admin"]}

    @require("admin")
    def users_delete(request, ctx):
        return A.delete_user(ctx.ident.user, actor(ctx), p(request, "email"))

    @require("admin")
    def groups_list(request, ctx):
        return {"groups": A.list_groups()}

    @require("admin")
    def groups_create(request, ctx):
        g = A.add_group(actor(ctx), need(ctx.body, "name"), ctx.body.get("parent") or None, str(ctx.body.get("description") or ""))
        return JSONResponse({"id": g["id"], "name": g["name"]}, status_code=201)

    @require("admin")
    def groups_update(request, ctx):
        if "parent" not in ctx.body:
            raise OpError(400, "send {\"parent\": NAME or null}")
        A.set_parent(actor(ctx), p(request, "name"), ctx.body["parent"] or None)
        return {"name": p(request, "name"), "parent": ctx.body["parent"] or None}

    @require("admin")
    def groups_delete(request, ctx):
        return A.delete_group(actor(ctx), p(request, "name"))

    @require("admin")
    def members_add(request, ctx):
        return JSONResponse(A.add_member(actor(ctx), p(request, "name"), need(ctx.body, "email")), status_code=201)

    @require("admin")
    def members_remove(request, ctx):
        return A.remove_member(actor(ctx), p(request, "name"), p(request, "email"))

    @require("admin")
    def admin_kbs_list(request, ctx):
        return {"kbs": A.list_kbs()}

    @require("admin")
    def admin_kbs_create(request, ctx):
        b = ctx.body
        res = A.create_kb(actor(ctx), ctx.ident.user, need(b, "slug"), str(b.get("name") or ""), str(b.get("kind") or "shared"),
                          b.get("owner") or None, b.get("from_folder") or None, api=True)
        return JSONResponse(res, status_code=201)

    @require("admin")
    def admin_kbs_update(request, ctx):
        return A.update_kb(actor(ctx), p(request, "slug"), ctx.body.get("name"), ctx.body.get("export_remote", ...),
                           ctx.body.get("export_branch", ...))

    @require("admin")
    def admin_kbs_delete(request, ctx):
        return A.delete_kb(actor(ctx), p(request, "slug"))

    @require("admin")
    def grants_list(request, ctx):
        return {"grants": A.list_grants(request.query_params.get("kb") or None)}

    @require("admin")
    def grants_create(request, ctx):
        b = ctx.body
        return JSONResponse(A.add_grant(actor(ctx), need(b, "kb"), need(b, "principal_type"), b.get("principal"),
                                        need(b, "role")), status_code=201)

    @require("admin")
    def grants_delete(request, ctx):
        with srv.db.read() as con:
            slug = con.execute(sa.select(D.kbs.c.slug).join(D.grants, D.grants.c.kb_id == D.kbs.c.id).where(
                D.grants.c.id == p(request, "id"))).scalar()
        if slug is None:
            raise OpError(404, "no such grant")
        return A.remove_grant(actor(ctx), slug, p(request, "id"))

    @require("admin")
    def audit_list(request, ctx):
        q = request.query_params
        try:
            limit, before = int(q.get("limit") or 100), int(q.get("before") or 0) or None
        except ValueError:
            raise OpError(400, "limit and before are numbers")
        return {"audit": A.list_audit(limit, before, q.get("actor"), q.get("action"), q.get("target"))}

    @require("admin")
    def admin_jobs(request, ctx):
        with srv.db.read() as con:
            rows = con.execute(sa.select(D.jobs, D.kbs.c.slug).join(D.kbs, D.kbs.c.id == D.jobs.c.kb_id)
                               .order_by(D.jobs.c.id.desc()).limit(200))
            return {"jobs": [job_public(D.row_dict(r), r.slug) for r in rows]}

    # One KB -------------------------------------------------------------------------------------
    @require("reader")
    def kb_info(request, ctx):
        return {**A.kb_public(None, ctx.kb, role=ctx.role), "head": hosting.head(hosting.kb_folder(cfg, ctx.kb["slug"]))}

    @require("reader")
    def snapshot(request, ctx):
        root = hosting.kb_folder(cfg, ctx.kb["slug"])
        sha = hosting.head(root)
        if sha is None:
            raise OpError(409, "this KB has no commits yet")
        etag = f'"{sha}{hosting.snapshot_tag(root, sha)}"'
        wanted = [t.strip().removeprefix("W/") for t in (request.headers.get("if-none-match") or "").split(",")]
        if etag in wanted or "*" in wanted:
            return Response(status_code=304, headers={"etag": etag, "cache-control": "private, no-cache"})
        sha, path = hosting.cached_snapshot(cfg, ctx.kb["slug"], root)
        return FileResponse(path, media_type="application/gzip", headers={
            "etag": f'"{sha}{hosting.snapshot_tag(root, sha)}"', "cache-control": "private, no-cache",
            "content-disposition": f'attachment; filename="{ctx.kb["slug"]}-{sha[:12]}.tar.gz"'})

    @require("reader")
    def jobs_list(request, ctx):
        maint = authz.at_least(ctx.role, "maintainer")
        with srv.db.read() as con:
            rows = con.execute(sa.select(D.jobs).where(D.jobs.c.kb_id == ctx.kb["id"]).order_by(D.jobs.c.id.desc()).limit(100))
            return {"jobs": [job_public(D.row_dict(r), ctx.kb["slug"], maint) for r in rows]}

    @require("contributor")
    def jobs_start(request, ctx):
        """`{kind, args}` starts a job (`add` needs contributor, the rest
        maintainer). A body without `kind` is the web UI's Drop page,
        `{items, decisions}`, which starts an `add`."""
        if "kind" not in ctx.body and "items" in ctx.body:
            return JSONResponse(kbweb.HostedEnv(srv, ctx.kb, ctx).start_add(request, ctx.body.get("items"),
                                                                              ctx.body.get("decisions")), status_code=202)
        kind = need(ctx.body, "kind")
        # A kind of an extension is known only for a KB that enables it, so that KB is opened to ask.
        floor = min_role(kind, hosting.open_kb(cfg, srv.db, ctx.kb) if "." in kind else None)
        if not authz.at_least(ctx.role, floor):
            raise AuthError(403, f"this needs the {floor} role on this KB")
        job = W.submit(ctx.kb, kind, ctx.body.get("args"), actor(ctx))
        return JSONResponse(job_public(job, ctx.kb["slug"]), status_code=202)

    def _job(ctx: Ctx, job_id: int) -> dict:
        job = W.get(job_id)
        if job is None or job["kb_id"] != ctx.kb["id"]:
            raise OpError(404, "no such job")
        return job

    @require("reader")
    def jobs_get(request, ctx):
        return job_public(_job(ctx, p(request, "id")), ctx.kb["slug"], authz.at_least(ctx.role, "maintainer"))

    @require("maintainer")
    def jobs_log(request, ctx):
        return PlainTextResponse(W.log(_job(ctx, p(request, "id"))))

    @require("contributor", body=False)
    async def contributions_post(request, ctx):
        """A contribution: a JSON payload, or multipart with a `payload` part
        (JSON) and a `pdf` part."""
        from .. import contributions as CT
        from . import contrib
        ctype = request.headers.get("content-type", "").split(";")[0].strip().lower()
        declared = request.headers.get("content-length")
        cap = CT.MAX_PAYLOAD_BYTES + (CT.PDF_MAX + 65536 if ctype == "multipart/form-data" else 0)
        if declared and declared.isdigit() and int(declared) > cap:
            raise AuthError(413, "the contribution is too large")
        pdf = None
        if ctype == "application/json":
            raw = b""
            async for chunk in request.stream():
                raw += chunk
                if len(raw) > CT.MAX_PAYLOAD_BYTES:
                    raise AuthError(413, f"the payload is above the {CT.MAX_PAYLOAD_BYTES} byte cap")
            try:
                payload = json.loads(raw or b"null")
            except ValueError:
                raise AuthError(400, "the body is not valid JSON")
        elif ctype == "multipart/form-data":
            form = await request.form(max_files=1, max_fields=1, max_part_size=CT.MAX_PAYLOAD_BYTES)
            part, up = form.get("payload"), form.get("pdf")
            if not isinstance(part, str):
                raise AuthError(400, "a multipart contribution has a `payload` part (JSON) and an optional `pdf` part")
            try:
                payload = json.loads(part)
            except ValueError:
                raise AuthError(400, "the payload part is not valid JSON")
            if up is not None:
                if isinstance(up, str):
                    raise AuthError(400, "the pdf part must be a file")
                pdf = await up.read(CT.PDF_MAX + 1)
                if len(pdf) > CT.PDF_MAX:
                    raise AuthError(413, f"the PDF is larger than {CT.PDF_MAX // (1 << 20)} MB")
        else:
            raise AuthError(415, "send application/json, or multipart/form-data with a PDF")
        res = await run_in_threadpool(contrib.receive, srv, ctx.kb, ctx.ident.user, payload, pdf)
        return JSONResponse(res, status_code=202 if res["state"] == "queued" else 201 if res["status"] == "success" else 200)

    @require("contributor")
    def contributions_get(request, ctx):
        from . import contrib
        everyone = bool(request.query_params.get("all"))
        if everyone and not authz.at_least(ctx.role, "maintainer"):
            raise AuthError(403, "everyone's contributions are for maintainers")
        return {"contributions": contrib.listing(srv, ctx.kb, ctx.ident.user, everyone)}

    @require("contributor")
    def contribute_from(request, ctx):
        from . import contrib
        res = contrib.from_hosted(srv, ctx, ctx.body)
        return JSONResponse(res, status_code=202 if res.get("state") == "queued" else 200)

    @require("owner")
    def kb_grants_list(request, ctx):
        return {"grants": A.list_grants(ctx.kb["slug"])}

    @require("owner")
    def kb_grants_create(request, ctx):
        b = ctx.body
        return JSONResponse(A.add_grant(actor(ctx), ctx.kb["slug"], need(b, "principal_type"), b.get("principal"),
                                        need(b, "role")), status_code=201)

    @require("owner")
    def kb_grants_delete(request, ctx):
        return A.remove_grant(actor(ctx), ctx.kb["slug"], p(request, "id"), keep_an_owner=not ctx.ident.admin)

    @require("owner")
    def kb_export(request, ctx):
        # The export token goes to this remote, so only an admin sets it (an owner who could would
        # receive the server's token at a host of their choice).
        if not ctx.ident.admin:
            raise AuthError(403, "only a server admin configures the export remote")
        return A.update_kb(actor(ctx), ctx.kb["slug"], export_remote=ctx.body.get("remote") or None,
                           export_branch=ctx.body.get("branch") or None)

    @require("owner")
    def kb_delete(request, ctx):
        return A.delete_kb(actor(ctx), ctx.kb["slug"])

    routes = [
        Route("/healthz", healthz),
        Route("/livez", livez),
        Route("/", landing),
        Route("/auth/login", login, methods=["GET", "POST"]),
        Route("/auth/logout", logout, methods=["POST"]),
        Route("/api/me", me),
        Route("/api/kbs", kbs_list),
        Route("/api/cache/records/{version}/{text_hash}", cache_record, methods=["GET"]),
        Route("/api/cache/records", cache_publish, methods=["POST"]),
        Route("/api/cache/candidates", cache_candidates, methods=["GET"]),
        Route("/api/cache/stats", cache_stats, methods=["GET"]),
        Route("/api/ledger", ledger_get, methods=["GET"]),
        Route("/api/tokens", tokens_list, methods=["GET"]),
        Route("/api/tokens", tokens_create, methods=["POST"]),
        Route("/api/tokens/{id:int}", tokens_revoke, methods=["DELETE"]),
        Route("/api/admin/users", users_list, methods=["GET"]),
        Route("/api/admin/users", users_create, methods=["POST"]),
        Route("/api/admin/users/{email}", users_update, methods=["PATCH"]),
        Route("/api/admin/users/{email}", users_delete, methods=["DELETE"]),
        Route("/api/admin/groups", groups_list, methods=["GET"]),
        Route("/api/admin/groups", groups_create, methods=["POST"]),
        Route("/api/admin/groups/{name}", groups_update, methods=["PATCH"]),
        Route("/api/admin/groups/{name}", groups_delete, methods=["DELETE"]),
        Route("/api/admin/groups/{name}/members", members_add, methods=["POST"]),
        Route("/api/admin/groups/{name}/members/{email}", members_remove, methods=["DELETE"]),
        Route("/api/admin/kbs", admin_kbs_list, methods=["GET"]),
        Route("/api/admin/kbs", admin_kbs_create, methods=["POST"]),
        Route("/api/admin/kbs/{slug}", admin_kbs_update, methods=["PATCH"]),
        Route("/api/admin/kbs/{slug}", admin_kbs_delete, methods=["DELETE"]),
        Route("/api/admin/grants", grants_list, methods=["GET"]),
        Route("/api/admin/grants", grants_create, methods=["POST"]),
        Route("/api/admin/grants/{id:int}", grants_delete, methods=["DELETE"]),
        Route("/api/admin/tokens", require("admin")(lambda r, c: {"tokens": A.list_tokens()})),
        Route("/api/admin/audit", audit_list),
        Route("/api/admin/jobs", admin_jobs),
        Route("/kb/{slug}/api/info", kb_info),
        Route("/kb/{slug}/api/snapshot", snapshot),
        Route("/kb/{slug}/api/jobs", jobs_list, methods=["GET"]),
        Route("/kb/{slug}/api/jobs", jobs_start, methods=["POST"]),
        Route("/kb/{slug}/api/jobs/{id:int}", jobs_get),
        Route("/kb/{slug}/api/jobs/{id:int}/log", jobs_log),
        Route("/kb/{slug}/api/contributions", contributions_post, methods=["POST"]),
        Route("/kb/{slug}/api/contributions", contributions_get, methods=["GET"]),
        Route("/kb/{slug}/api/contribute", contribute_from, methods=["POST"]),
        Route("/kb/{slug}/api/grants", kb_grants_list, methods=["GET"]),
        Route("/kb/{slug}/api/grants", kb_grants_create, methods=["POST"]),
        Route("/kb/{slug}/api/grants/{id:int}", kb_grants_delete, methods=["DELETE"]),
        Route("/kb/{slug}/api/export", kb_export, methods=["PUT"]),
        Route("/kb/{slug}/api/kb", kb_delete, methods=["DELETE"]),
        Route("/assets/{name}", assets),
        *kbweb.routes(srv, require, resolve_kb),
    ]
    for public in (healthz, livez, landing, login, callback, assets):
        public.acadus_level = "public"
    if cfg.mode == "oidc":
        routes.insert(2, Route(cfg.oidc.redirect_path, callback))

    @contextlib.asynccontextmanager
    async def lifespan(app):
        yield
        await run_in_threadpool(W.shutdown)
        await run_in_threadpool(srv.exporter.flush)   # the last change before a stop still reaches the remote

    app = Starlette(routes=routes, lifespan=lifespan)
    app.state.server = srv
    app.add_middleware(SecurityHeaders)
    return app


TOKEN_FORM = """<p>This server runs in token mode. Paste the bootstrap token (its environment variable is named
in <code>server.toml</code>, <code>auth.token_env</code>).</p>
<form method="post" action="/auth/login"><input type="hidden" name="next" value="{next}">
<input name="token" type="password" autofocus autocomplete="current-password" placeholder="token" aria-label="Token"
style="font:16px ui-monospace,monospace;padding:12px;width:100%;box-sizing:border-box;border:2px solid #121211;border-radius:0;background:transparent;color:#121211">
<button style="font:700 16px system-ui;padding:14px 22px;margin-top:12px;border:0;background:#121211;color:#f2efe7">Sign in</button></form>"""


def _page(title: str, body: str) -> str:
    return (f"<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{html.escape(title)}</title>"
            "<body style=\"font:16px/1.5 system-ui;padding:clamp(22px,6vw,48px);max-width:560px;background:#f2efe7;color:#121211\">"
            "<h1 style=\"font:900 40px/1 system-ui;letter-spacing:-.02em;margin:0 0 18px\">ACADUS"
            "<span style=\"color:#f2431b\">.</span></h1>" + body + "</body>")


def serve(cfg, host: str = "127.0.0.1", port: int = 8480) -> None:
    import uvicorn
    app = build_app(cfg)
    srv = app.state.server
    for w in srv.warnings:
        print(f"warning: {w}", flush=True)
    print(f"acadus-kb server ({cfg.mode} mode) on http://{host}:{port}, public URL {cfg.public_base_url}", flush=True)
    uvicorn.run(app, host=host, port=port, log_level="warning", proxy_headers=False)
