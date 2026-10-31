"""`acadus-kb serve mcp`: the index and the files for any MCP client, over
stdio or streamable HTTP. The tools themselves live in the registry
(tools.py), which the Ask harness also uses; this module registers them with
the MCP framework and serves the KB's files as resources."""
from __future__ import annotations

import inspect

from . import __version__, extensions
from .kb import KBError, LockBusy, Store
from .tools import (REQUIRED_PATCH_KEYS, Ctx, Tool, advertised_description, advertised_params,  # noqa: F401  (re-exported)
                    federated, file_external_proposal, select)

RESOURCE_DIRS = ("papers", "concepts", "challenges", "briefs")

INSTRUCTIONS = """\
acadus-kb: a knowledge graph built from the papers a researcher has read.

Nodes: papers (id like `lovelace2024trust-5nqmw5`), concepts and challenges
(kebab-case slugs), and claims (`<paper_id>#c<N>`). Edges:
paper->concept (introduces, evaluates, applies, critiques, assumes, surveys),
paper->challenge (raises, addresses, partially-addresses, reframes, evidences),
paper->paper (cites; builds-on, contradicts, replicates, extends, compares-against),
claim->claim (supports, contradicts, refines), concept->concept (parent-of,
related-to), challenge->concept (about). Every extracted edge carries a verbatim
quote and a location. Challenge status is open, active, addressed, contested,
or retired.

Start with `search`, then `get` or `neighbors`. `challenges`, `contradictions`,
`timeline`, and `queue` answer the common questions directly; `sql` runs
read-only SQL against the documented schema. Records are also readable as
resources at kb://papers/<id>.md and so on, including the human-owned
## Notes and ## Discussion sections.

`mark` is the one write tool. `propose` files a proposal for a human to
review and never applies it. For semantic search over the PDFs themselves,
use zotero-mcp; each paper's `source_ids.zotero` is the item key there."""

READ_ONLY_INSTRUCTIONS = """\

This server is read-only. It offers only the tools that read the knowledge
base: no tool that writes (`mark`, `propose`, and the like) and no tool that
calls a model is listed or accepted. Ignore any mention of such a tool above."""


LAYER_INSTRUCTIONS = """

This knowledge base subscribes to other knowledge bases (its upstreams). Read
tools take a `layer` argument: `local` for this one, an upstream's name, or
`all` (the default). Every row says which layer it came from, and a paper
that is in several layers is shown once with `also_in`. The `sql` tool has
the local index as `main` and each pulled upstream attached read-only as
`up_<name>`. `mark` works on an upstream's papers too; the reading state is
kept in this knowledge base's own overlay."""


def _load_server_class():
    try:
        from mcp.server.mcpserver import MCPServer
        return MCPServer, True
    except ImportError:
        from mcp.server.fastmcp import FastMCP
        return FastMCP, False


def _tool_error_class():
    try:
        from mcp.server.mcpserver.exceptions import ToolError
    except ImportError:
        from mcp.server.fastmcp.exceptions import ToolError
    return ToolError


def user_facing_error(kb, e: KBError) -> str:
    """The text of a `KBError` for the client of an MCP tool. These errors are
    written for people ("no paper 'x'", "status must be one of ..."), so the
    caller gets them. The one that names a lock file, a pid, and a command
    line gets the fixed public sentence instead, and the KB's folder is never
    shown (on the org server it is the server's disk)."""
    if isinstance(e, LockBusy):
        return LockBusy.public
    text = str(e)
    for root in {str(kb.root), str(kb.root.resolve())}:
        text = text.replace(root, "<knowledge base>")
    return text


def _wrap(kb, t: Tool, who, layers=(), role=None, source: str = "mcp", explain_errors: bool = False, paid_gate=None):
    """The MCP function for a registry tool: the handler's own signature
    minus `kb` and `ctx` (and minus `layer` for a KB without upstreams), so
    the framework derives the input schema the registry advertises, and each
    call builds a Ctx for the current user. With `explain_errors` a `KBError`
    reaches the client with its message; every other exception stays generic
    (the framework answers `Error executing tool <name>` and logs the
    traceback). Without it, as on a local stdio server, every failure is
    generic, as it always was."""
    def fn(**kwargs):
        try:
            if t.paid and paid_gate is not None and not kwargs.get("plan"):       # a plan calls no model
                with paid_gate():
                    return t.handler(kb, Ctx(user=who(), role=role, layers=layers, source=source), **kwargs)
            return t.handler(kb, Ctx(user=who(), role=role, layers=layers, source=source), **kwargs)
        except KBError as e:
            if not explain_errors:
                raise
            raise _tool_error_class()(user_facing_error(kb, e)) from None

    sig = inspect.signature(t.handler)
    params = advertised_params(kb, t)
    fn.__name__ = t.name
    fn.__signature__ = sig.replace(parameters=params)
    fn.__annotations__ = {p.name: p.annotation for p in params} | {"return": sig.return_annotation}
    return fn


def build_server(kb, user=None, role=None, tools=None, layers=(), source: str = "mcp", explain_errors: bool = False,
                 paid_gate=None, read_only: bool = False):
    """`user` is the person whose reading state and notes `get`, `queue`, and
    `mark` use in a shared KB: an email, or a function returning the current
    one (a server resolves it per request). A personal KB ignores it.
    `read_only` offers only the tools that do not write and do not call a
    model (`paid`), whatever the role, and says so in the instructions; a
    tool left out is not listed and a call to it is refused as unknown.
    `role` limits the tools to those that role may call (None: all, as on a
    local KB); `tools` names the ones to offer (None: all). `layers` is the
    layer selection a call uses when it names none (see layered.py); it
    matters only for a KB with upstreams. `source` is who a filed proposal
    says it came from (the org server passes the email). `explain_errors`
    makes a tool's `KBError` reach the client with its message (the org server
    sets it); the default keeps the local server's replies as they were. `paid_gate`, when given, is a function returning
    a context manager that a call of a `paid` tool (one that calls a model) runs inside; the org server uses it to hold
    such a call to its model key and its concurrent-run slots."""
    def who():
        return user() if callable(user) else user

    Server, v2 = _load_server_class()
    kwargs = {"name": "acadus-kb", "instructions": INSTRUCTIONS + (LAYER_INSTRUCTIONS if federated(kb) else "")
              + "".join("\n\n" + e.mcp_instructions for e in extensions.enabled(kb) if e.mcp_instructions)
              + (READ_ONLY_INSTRUCTIONS if read_only else "")}
    if v2:
        kwargs["version"] = __version__
    server = Server(**kwargs)
    for t in select(names=tools, role=role, writes=not read_only, kb=kb):
        if read_only and (t.writes or t.paid):
            continue
        server.tool(description=advertised_description(kb, t))(_wrap(kb, t, who, tuple(layers or ()), role, source, explain_errors, paid_gate))
    _register_resources(server, kb, v2)
    return server


def _read_rel(kb, rel: str) -> str:
    rel = rel.lstrip("/")
    top = rel.split("/", 1)[0]
    target = (kb.root / rel).resolve()
    root = kb.root.resolve()
    # The resolved path, not the one asked for, must sit in an allowed folder:
    # `papers/../overlay/personal.sqlite` starts in `papers`.
    allowed = RESOURCE_DIRS + extensions.public_record_dirs(kb) + ("registry",)
    inside = target.relative_to(root).parts[0] in allowed if root in target.parents else False
    if top not in allowed or not inside or not target.is_file():
        raise KBError(f"no knowledge base file {rel!r}")
    return target.read_text(encoding="utf-8")


def _register_resources(server, kb, v2: bool) -> None:
    store = Store(kb)
    dirs = RESOURCE_DIRS + extensions.public_record_dirs(kb)     # not an extension's private folders
    rels = [r for d in dirs for r in store.list(d)] + store.list("registry", ".json")
    if v2:
        from mcp.server.mcpserver.resources import FunctionResource, ResourceSecurity
        for rel in rels:
            server.add_resource(FunctionResource(
                uri=f"kb://{rel}", name=rel, mime_type="application/json" if rel.endswith(".json") else "text/markdown",
                fn=lambda rel=rel: _read_rel(kb, rel)))

        @server.resource("kb://{+path}", name="knowledge base file", mime_type="text/markdown",
                         security=ResourceSecurity(exempt_params={"path"}))
        def read_file(path: str) -> str:
            return _read_rel(kb, path)
    else:
        for d in dirs:
            def make(d=d):
                @server.resource(f"kb://{d}/{{name}}", name=f"{d} record", mime_type="text/markdown")
                def read(name: str) -> str:
                    return _read_rel(kb, f"{d}/{name}")
            make()

        @server.resource("kb://registry/{name}", name="registry file", mime_type="application/json")
        def read_registry(name: str) -> str:
            return _read_rel(kb, f"registry/{name}")


def serve(kb, user=None, layers=(), read_only: bool = False) -> None:
    build_server(kb, user=user, layers=layers, read_only=read_only).run("stdio")


LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "::1")


class TokenGate:
    """ASGI middleware: every HTTP request must carry the access token, as
    `Authorization: Bearer <token>` or `X-Acadus-Token: <token>`. The compare
    is constant-time; the token is the only guard, so it is required even on
    loopback."""

    def __init__(self, app, token: str):
        self.app = app
        self.token = token

    def _ok(self, headers: dict) -> bool:
        import secrets
        supplied = [headers.get("x-acadus-token", "")]
        auth = headers.get("authorization", "")
        if auth.lower().startswith("bearer "):
            supplied.append(auth[7:].strip())
        return any(s and secrets.compare_digest(s.encode(), self.token.encode()) for s in supplied)

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
            if not self._ok(headers):
                body = b'{"error": "unauthorized"}'
                await send({"type": "http.response.start", "status": 401, "headers": [
                    (b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()),
                    (b"www-authenticate", b"Bearer")]})
                await send({"type": "http.response.body", "body": body})
                return
        await self.app(scope, receive, send)


def http_app(kb, token: str, user=None, role=None, host: str = "127.0.0.1", path: str = "/mcp", layers=(),
             read_only: bool = False):
    """The MCP server as a streamable-HTTP ASGI app behind the token check.
    On a non-loopback bind the framework's Host-header allow-list (a defence
    against DNS rebinding in a browser) is off, since a remote client names
    the server by whatever host it reaches it at; the token still guards
    every request."""
    from mcp.server.transport_security import TransportSecuritySettings
    if not token:
        raise KBError("the HTTP transport needs an access token")
    security = None if host in LOOPBACK_HOSTS else TransportSecuritySettings(enable_dns_rebinding_protection=False)
    app = build_server(kb, user=user, role=role, layers=layers, read_only=read_only).streamable_http_app(
        streamable_http_path=path, host=host, transport_security=security)
    return TokenGate(app, token)


def serve_http(kb, host: str = "127.0.0.1", port: int = 8422, token: str | None = None, user=None, layers=(),
               read_only: bool = False) -> None:
    import os
    import secrets

    import uvicorn
    token = token or os.environ.get("ACADUS_MCP_TOKEN") or secrets.token_urlsafe(24)
    print(f"acadus-kb MCP over HTTP for {kb.config.get('kb.name') or kb.root.name}: http://{host}:{port}/mcp", flush=True)
    print(f"send the token as 'Authorization: Bearer {token}'", flush=True)
    uvicorn.run(http_app(kb, token, user=user, host=host, layers=layers, read_only=read_only), host=host, port=port, log_level="warning")
