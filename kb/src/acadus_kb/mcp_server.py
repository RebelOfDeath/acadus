"""`acadus-kb serve mcp`: the index and the files for any MCP
client, over stdio. Thin by design: every tool is argument parsing plus a
call into the library the CLI also uses."""
from __future__ import annotations

import json

from . import __version__
from .kb import KBError, Lock, Store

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


def _load_server_class():
    try:
        from mcp.server.mcpserver import MCPServer
        return MCPServer, True
    except ImportError:
        from mcp.server.fastmcp import FastMCP
        return FastMCP, False


def build_server(kb, user=None):
    """`user` is the person whose reading state and notes `get`, `queue`, and
    `mark` use in a shared KB: an email, or a function returning the current
    one (a server resolves it per request). A personal KB ignores it."""
    from . import graph, search as search_mod
    from . import query as q
    from .queue import reading_queue
    from .reading import mark as mark_paper

    def who():
        return user() if callable(user) else user

    Server, v2 = _load_server_class()
    kwargs = {"name": "acadus-kb", "instructions": INSTRUCTIONS}
    if v2:
        kwargs["version"] = __version__
    server = Server(**kwargs)

    @server.tool(description="Lexical FTS5 search with registry alias expansion over papers, concepts, challenges, "
                             "claims, and full-text chunks. Returns ids, labels, snippets, scores, and the section of a full-text hit.")
    def search(query: str, kind: str | None = None, limit: int = 20) -> dict:
        return search_mod.search(kb, query, kind=kind, limit=limit)

    @server.tool(description="The full record for a paper id, concept or challenge slug, or claim id: frontmatter, "
                             "rendered sections, and the human-owned Notes or Discussion.")
    def get(id: str) -> dict:
        res = q.get(kb, id, user=who())
        res.pop("markdown", None)
        return res

    @server.tool(description="Typed traversal from a node with evidence on each hop. direction is out, in, or both; "
                             "depth is 1 to 6; relation filters to one relation type.")
    def neighbors(id: str, relation: str | None = None, direction: str = "both", depth: int = 1) -> dict:
        return graph.neighbors(kb, id, relation=relation, direction=direction, depth=depth)

    @server.tool(description="Shortest path between two nodes (edges treated as undirected), with the relation, "
                             "direction, and evidence of every hop.")
    def path(a: str, b: str, max_depth: int = 4) -> dict:
        return graph.path(kb, a, b, max_depth=max_depth)

    @server.tool(description="Challenges with status, raised and addressed counts, last movement, and the paper that "
                             "last moved each. Filter by status and by a concept slug (includes its sub-concepts).")
    def challenges(status: str | None = None, about: str | None = None) -> dict:
        return {"challenges": q.challenges(kb, status=status, about=about)}

    @server.tool(description="Claim pairs joined by contradicts edges, with both claims' texts and quotes; filter "
                             "by a concept slug and its sub-concepts.")
    def contradictions(about: str | None = None) -> dict:
        return {"contradictions": q.contradictions(kb, about=about)}

    @server.tool(description="Dated events for a concept or challenge: every paper edge into it and every approved "
                             "proposal that changed it.")
    def timeline(slug: str) -> dict:
        return {"slug": slug, "events": q.timeline(kb, slug)}

    @server.tool(description="The reading queue: unread papers (and papers read ones cite but the KB lacks), each "
                             "with its score breakdown and a plain-language why.")
    def queue(n: int = 20) -> dict:
        return {"queue": reading_queue(kb, n=n, user=who())}

    @server.tool(description="Read-only SQL (SELECT or WITH) against the index, row-capped at 200. Tables: nodes, "
                             "edges, claims, authors, paper_authors, venues, external_refs, chunks, nodes_fts, chunks_fts, meta.")
    def sql(query: str) -> dict:
        return q.sql(kb, query, limit=200)

    @server.tool(description="Set a paper's reading status (unread, skimmed, reading, read). The one write tool; "
                             "same path as `acadus-kb mark`.")
    def mark(paper_id: str, status: str) -> dict:
        return mark_paper(kb, paper_id, status, user=who())

    @server.tool(description="File a proposal (merge-concepts, split-concept, add-alias, reparent, merge-challenges, "
                             "challenge-status, dedupe-papers, retire-pending, promote-challenge) for a human to review. Never applies it.")
    def propose(kind: str, patch: dict, rationale: str, evidence: list[dict] | None = None) -> dict:
        return file_external_proposal(kb, kind, patch, rationale, evidence or [])

    _register_resources(server, kb, v2)
    return server


def _read_rel(kb, rel: str) -> str:
    rel = rel.lstrip("/")
    top = rel.split("/", 1)[0]
    target = (kb.root / rel).resolve()
    root = kb.root.resolve()
    # The resolved path, not the one asked for, must sit in an allowed folder:
    # `papers/../overlay/personal.sqlite` starts in `papers`.
    allowed = RESOURCE_DIRS + ("registry",)
    inside = target.relative_to(root).parts[0] in allowed if root in target.parents else False
    if top not in allowed or not inside or not target.is_file():
        raise KBError(f"no knowledge base file {rel!r}")
    return target.read_text(encoding="utf-8")


def _register_resources(server, kb, v2: bool) -> None:
    store = Store(kb)
    rels = [r for d in RESOURCE_DIRS for r in store.list(d)] + store.list("registry", ".json")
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
        for d in RESOURCE_DIRS:
            def make(d=d):
                @server.resource(f"kb://{d}/{{name}}", name=f"{d} record", mime_type="text/markdown")
                def read(name: str) -> str:
                    return _read_rel(kb, f"{d}/{name}")
            make()

        @server.resource("kb://registry/{name}", name="registry file", mime_type="application/json")
        def read_registry(name: str) -> str:
            return _read_rel(kb, f"registry/{name}")


REQUIRED_PATCH_KEYS = {
    "merge-concepts": ("from", "into"), "merge-challenges": ("from", "into"), "split-concept": ("slug", "children"),
    "add-alias": ("kind", "pending_key", "slug", "aliases"), "reparent": ("slug", "parents"),
    "challenge-status": ("slug", "status"), "dedupe-papers": ("keep", "drop"), "retire-pending": ("kind", "key"),
    "promote-challenge": ("pending_key", "about"),
}


def file_external_proposal(kb, kind: str, patch: dict, rationale: str, evidence: list[dict]) -> dict:
    from .proposals import KINDS, file_proposal
    from .validate import Validator
    if kind not in KINDS:
        raise KBError(f"kind must be one of {', '.join(KINDS)}")
    missing = [k for k in REQUIRED_PATCH_KEYS[kind] if k not in (patch or {})]
    if missing:
        raise KBError(f"a {kind} patch needs {', '.join(missing)}")
    if kind == "challenge-status" and patch["status"] not in ("addressed", "contested", "retired"):
        raise KBError("challenge-status proposals move a challenge to addressed, contested, or retired")
    with Lock(kb, "propose"):
        store = Store(kb)
        p = file_proposal(store, kind, summary=f"{kind}: {json.dumps(patch, ensure_ascii=False)[:120]}",
                          rationale=rationale, evidence=evidence, patch=patch, created_by="mcp")
        res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {"status": "failure", "errors": res["errors"]}
    return {"status": "success", "proposal": p["id"], "note": "Filed for human review; nothing was applied."}


def serve(kb, user=None) -> None:
    build_server(kb, user=user).run("stdio")
