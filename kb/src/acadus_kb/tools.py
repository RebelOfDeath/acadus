"""The tool registry: one definition of every tool the MCP server offers and
the Ask agent harness calls. A tool is a typed function `(kb, ctx, **args)`
registered with `@tool(...)`; its name, description, JSON input schema,
handler, whether it writes, and the minimum role that may call it all live
here, so the two front ends cannot drift apart.

The input schema is derived from the handler's signature, which is also what
the MCP server advertises, so a signature is the one place to change an
argument. Annotations are real objects (no `from __future__ import
annotations`) because the MCP framework reads them at registration.

`Ctx` carries who is acting. `user` is the person whose reading state and
notes a shared KB shows and changes; `role` is their role on this KB (None
means a local KB, where nothing is withheld); `layers` is the layer selection
a call falls back on when it names none (Ask sets it, see layered.py);
`source` names the front end (`mcp` or `ask`) in what the tool records.

Most read tools take a `layer` argument (`local`, an upstream name, or `all`).
It is advertised, in the MCP tool list and to the Ask harness, only when the
KB has `[[upstreams]]`, so a KB without them offers exactly the tools it
always did."""
import inspect
import json
import re
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Annotated, Any, Callable

from pydantic import Field

from .kb import KBError, Lock, Store

ROLES = ("reader", "contributor", "maintainer", "owner")
# What Ask may call: the read tools. `mark` and `propose` change state and stay out.
ASK_TOOLS = ("search", "get", "neighbors", "path", "challenges", "contradictions", "timeline", "queue", "sql")
MAX_RESULT_CHARS = 60_000


class ToolError(KBError):
    """A call the registry refuses: an unknown tool, arguments that do not
    fit the schema, or a role that is too low."""


@dataclass(frozen=True)
class Ctx:
    user: Any = None
    role: str | None = None
    layers: tuple = field(default_factory=tuple)
    source: str = "mcp"          # who files a proposal: `created_by` on it


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    input_schema: dict
    handler: Callable
    writes: bool = False
    min_role: str = "reader"
    paid: bool = False           # calls a model: a hosting server gates it as it gates Ask (a slot, the server's key)

    def params(self) -> list[inspect.Parameter]:
        """The handler's parameters after `kb` and `ctx`."""
        return list(inspect.signature(self.handler).parameters.values())[2:]


REGISTRY: dict[str, Tool] = {}


# Schema ---------------------------------------------------------------------------------

def _tidy(node):
    """Drops pydantic's `title`s and collapses `X | None` to X, which models
    handle better; an optional argument is simply left out."""
    if isinstance(node, list):
        return [_tidy(x) for x in node]
    if not isinstance(node, dict):
        return node
    node = {k: _tidy(v) for k, v in node.items() if k != "title"}
    options = node.get("anyOf")
    if isinstance(options, list) and len(options) == 2 and {"type": "null"} in options:
        inner = next(o for o in options if o != {"type": "null"})
        rest = {k: v for k, v in node.items() if k not in ("anyOf", "default")}
        return {**inner, **rest}
    return node


def schema_from_signature(fn) -> dict:
    """A JSON schema for the parameters of `fn` after `kb` and `ctx`."""
    from pydantic import create_model
    fields = {}
    for p in list(inspect.signature(fn).parameters.values())[2:]:
        fields[p.name] = (p.annotation, ... if p.default is inspect.Parameter.empty else p.default)
    schema = _tidy(create_model(f"{fn.__name__}_args", **fields).model_json_schema())
    schema.setdefault("properties", {})
    schema.setdefault("required", [])
    return {"type": "object", "properties": schema["properties"], "required": schema["required"]}


# Layers --------------------------------------------------------------------------------

LayerArg = Annotated[str | None, Field(description=(
    "Which knowledge base layers to read: `local` (this one), the name of an upstream, a comma list, or `all` "
    "(the default). Rows carry the `layer` they came from."))]
LAYER_NOTE = (" Reads this knowledge base and its subscribed upstreams; pass `layer` to pick one (`local`, an "
              "upstream name, or `all`); each row says which layer it came from.")


def federated(kb) -> bool:
    from .upstreams import has_upstreams
    return has_upstreams(kb)


def advertised_params(kb, t: "Tool") -> list[inspect.Parameter]:
    """The handler's parameters as shown to a client: without `layer` unless
    the KB has upstreams, so its tool list is unchanged otherwise."""
    return [p for p in t.params() if p.name != "layer" or federated(kb)]


def advertised_description(kb, t: "Tool") -> str:
    has_layer = any(p.name == "layer" for p in t.params())
    return t.description + (LAYER_NOTE if has_layer and federated(kb) else "")


def advertised_schema(kb, t: "Tool") -> dict:
    if federated(kb):
        return t.input_schema
    props = {k: v for k, v in t.input_schema["properties"].items() if k != "layer"}
    return {**t.input_schema, "properties": props, "required": [r for r in t.input_schema["required"] if r != "layer"]}


def tool(description: str, writes: bool = False, min_role: str = "reader"):
    """Registers a handler under its function name."""
    assert min_role in ROLES, min_role

    def register(fn):
        REGISTRY[fn.__name__] = Tool(fn.__name__, description, schema_from_signature(fn), fn, writes, min_role)
        return fn
    return register


def ext_tool(description: str, writes: bool = False, min_role: str = "reader", paid: bool = False):
    """Builds a `Tool` for an extension without touching `REGISTRY`: the
    decorated name becomes the `Tool` (its function is `.handler`), which the
    extension lists in `Extension.tools`. `for_kb` offers it only to a KB that
    enables the extension. As in the core, the module that uses it must not
    have `from __future__ import annotations`: the input schema is read from
    real annotations."""
    assert min_role in ROLES, min_role

    def build(fn):
        return Tool(fn.__name__, description, schema_from_signature(fn), fn, writes, min_role, paid)
    return build


PROPOSE_EXTENSION_NOTE = " Enabled extensions add these kinds: {kinds}."


def for_kb(kb=None) -> dict[str, Tool]:
    """The tools of one KB: the core registry, then the tools of each enabled
    extension in the order `extensions.enabled` lists them. A name that is
    already taken (by a core tool or an earlier extension) is reported in
    `extensions.problems()` and the later tool is dropped. For a KB that
    enables nothing this is a copy of the registry, so its tool list is unchanged."""
    out = dict(REGISTRY)
    if kb is None:
        return out
    from . import extensions
    exts = extensions.enabled(kb)
    if not exts:
        return out
    for ext in exts:
        for t in ext.tools:
            if t.name in out:
                extensions.report(ext.name, f"tool {t.name!r} is already taken and was dropped", kind="tool", kb=kb)
                continue
            out[t.name] = t
    kinds = [k for k, pk in extensions.proposal_kinds(kb).items() if pk.agent_may_file]
    if kinds and "propose" in out:
        out["propose"] = replace(out["propose"], description=out["propose"].description
                                 + PROPOSE_EXTENSION_NOTE.format(kinds=", ".join(kinds)))
    return out


def ask_tools_for(kb) -> tuple[str, ...]:
    """What Ask may call on this KB: `ASK_TOOLS` plus the tools its enabled
    extensions name, when they exist and are read-only tools any reader may
    call. Ask never writes, so a named tool that is not is reported and left out."""
    from . import extensions
    extra = []
    offered = for_kb(kb)
    for ext in extensions.enabled(kb):
        for n in ext.ask_tools:
            t = offered.get(n)
            if t is None or n in ASK_TOOLS or n in extra:
                continue
            if t.writes or t.min_role != "reader":
                extensions.report(ext.name, f"ask tool {n!r} writes or needs a role above reader; Ask does not offer it",
                                  kind="ask-tool", kb=kb)
                continue
            extra.append(n)
    return ASK_TOOLS + tuple(extra) if extra else ASK_TOOLS


def allowed(role: str | None, minimum: str) -> bool:
    """True when `role` may use a tool that needs `minimum`. None is a local
    KB with no roles: everything is allowed."""
    return role is None or ROLES.index(role) >= ROLES.index(minimum)


def select(names=None, role: str | None = None, writes: bool = True, kb=None) -> list[Tool]:
    """Tools in registration order, optionally limited to `names`, to those
    `role` may call, and to read-only ones. With a `kb`, its enabled
    extensions' tools follow the core's."""
    out = []
    for t in (for_kb(kb) if kb is not None else REGISTRY).values():
        if names is not None and t.name not in names:
            continue
        if not allowed(role, t.min_role) or (t.writes and not writes):
            continue
        out.append(t)
    return out


# Calling ----------------------------------------------------------------------------------

def call(kb, ctx: Ctx, name: str, args: dict | None) -> Any:
    """Runs a tool for the harness: arguments are checked against the schema
    first. The MCP server calls handlers through its own validation instead,
    so its behaviour is unchanged. Raises ToolError for a bad call and lets a
    handler's own KBError through."""
    import jsonschema
    known = for_kb(kb)
    t = known.get(name)
    if t is None:
        raise ToolError(f"no tool named {name!r}; the tools are {', '.join(known)}")
    if not allowed(ctx.role, t.min_role):
        raise ToolError(f"{name} needs the {t.min_role} role")
    if not isinstance(args, dict):
        raise ToolError(f"the arguments of {name} must be a JSON object")
    try:
        jsonschema.validate(args, {**t.input_schema, "additionalProperties": False})
    except jsonschema.ValidationError as e:
        where = ".".join(str(p) for p in e.absolute_path)
        raise ToolError(f"bad arguments for {name}{' at ' + where if where else ''}: {e.message}")
    return t.handler(kb, ctx, **args)


def render_result(result: Any) -> str:
    """A tool result as text for a model: JSON with non-ASCII text kept, cut
    at MAX_RESULT_CHARS with a note."""
    text = json.dumps(result, ensure_ascii=False, default=str)
    if len(text) > MAX_RESULT_CHARS:
        text = text[:MAX_RESULT_CHARS] + f"\n[truncated: {len(text) - MAX_RESULT_CHARS} more characters; narrow the request]"
    return text


def summarize_result(content: Any, is_error: bool = False) -> str:
    """The one-line summary the Ask page shows for a tool result."""
    content = str(content or "")
    try:
        data = json.loads(content)
        if isinstance(data, dict):
            for key in ("results", "challenges", "contradictions", "events", "queue", "rows", "nodes", "edges"):
                if isinstance(data.get(key), list):
                    return f"{len(data[key])} {key}"
            if data.get("kind"):
                return f"{data['kind']} {data.get('id', '')}".strip()
    except ValueError:
        pass
    return ("error: " if is_error else "") + re.sub(r"\s+", " ", content)[:90]


# The tools -------------------------------------------------------------------------------

@tool("Lexical FTS5 search with registry alias expansion over papers, concepts, challenges, "
      "claims, and full-text chunks. Returns ids, labels, snippets, scores, and the section of a full-text hit.")
def search(kb, ctx, query: str, kind: str | None = None, limit: int = 20, layer: LayerArg = None) -> dict:
    from . import layered
    return layered.search(kb, query, kind=kind, limit=limit, layer=layer, ctx_layers=ctx.layers)


@tool("The full record for a paper id, concept or challenge slug, or claim id: frontmatter, "
      "rendered sections, and the human-owned Notes or Discussion.")
def get(kb, ctx, id: str, layer: LayerArg = None) -> dict:
    from . import layered
    res = layered.get(kb, id, user=ctx.user, layer=layer, ctx_layers=ctx.layers)
    res.pop("markdown", None)
    return res


@tool("Typed traversal from a node with evidence on each hop. direction is out, in, or both; "
      "depth is 1 to 6; relation filters to one relation type.")
def neighbors(kb, ctx, id: str, relation: str | None = None, direction: str = "both", depth: int = 1,
              layer: LayerArg = None) -> dict:
    from . import layered
    return layered.neighbors(kb, id, relation=relation, direction=direction, depth=depth, layer=layer, ctx_layers=ctx.layers)


@tool("Shortest path between two nodes (edges treated as undirected), with the relation, "
      "direction, and evidence of every hop.")
def path(kb, ctx, a: str, b: str, max_depth: int = 4, layer: LayerArg = None) -> dict:
    from . import layered
    return layered.path(kb, a, b, max_depth=max_depth, layer=layer, ctx_layers=ctx.layers)


@tool("Challenges with status, raised and addressed counts, last movement, and the paper that "
      "last moved each. Filter by status and by a concept slug (includes its sub-concepts).")
def challenges(kb, ctx, status: str | None = None, about: str | None = None, layer: LayerArg = None) -> dict:
    from . import layered
    return {"challenges": layered.challenges(kb, status=status, about=about, layer=layer, ctx_layers=ctx.layers)}


@tool("Claim pairs joined by contradicts edges, with both claims' texts and quotes; filter "
      "by a concept slug and its sub-concepts.")
def contradictions(kb, ctx, about: str | None = None, layer: LayerArg = None) -> dict:
    from . import layered
    return {"contradictions": layered.contradictions(kb, about=about, layer=layer, ctx_layers=ctx.layers)}


@tool("Dated events for a concept or challenge: every paper edge into it and every approved "
      "proposal that changed it.")
def timeline(kb, ctx, slug: str, layer: LayerArg = None) -> dict:
    from . import layered
    return {"slug": slug, "events": layered.timeline(kb, slug, layer=layer, ctx_layers=ctx.layers)}


@tool("The reading queue: unread papers (and papers read ones cite but the KB lacks), each "
      "with its score breakdown and a plain-language why.")
def queue(kb, ctx, n: int = 20, layer: LayerArg = None) -> dict:
    from .queue import reading_queue
    return {"queue": reading_queue(kb, n=n, user=ctx.user, layer=layer, ctx_layers=ctx.layers)}


@tool("Read-only SQL (SELECT or WITH) against the index, row-capped at 200. Tables: nodes, "
      "edges, claims, authors, paper_authors, venues, external_refs, chunks, nodes_fts, chunks_fts, meta.")
def sql(kb, ctx, query: str, layer: LayerArg = None) -> dict:
    from . import layered
    return layered.sql(kb, query, limit=200, layer=layer, ctx_layers=ctx.layers)


@tool("Check a BibTeX bibliography against Crossref, arXiv, and OpenAlex. `bib` is a .bib file (an absolute path, or "
      "relative to the project or the knowledge base folder) or the BibTeX text itself. Each entry comes back as "
      "verified, mismatch (with the differing fields and both values), not_found, or skipped (with the reason), and "
      "says whether its paper is in this knowledge base and under which paper id. Reads only; the lookups go over "
      "the network unless `offline` is set, which uses the knowledge base and the cache of earlier lookups.")
def cite_check(kb, ctx, bib: Annotated[str, Field(description="Path to a .bib file, or the BibTeX text")],
               offline: bool = False,
               only: Annotated[list[str] | None, Field(description="Check only the entries with these citation keys")] = None,
               timeout: float = 20.0) -> dict:
    from . import citecheck
    try:
        if citecheck.looks_like_bibtex(bib):
            text, source = bib, None
        elif ctx.role is not None:
            raise KBError("this server checks BibTeX text; send the text of the file, not a path")
        else:
            path = citecheck.locate_bib(kb, bib)
            text, source = citecheck.read_bib(path), str(path)
        return citecheck.run(text, kb, source=source, offline=offline, timeout=timeout, only=only)
    except KBError as e:       # the caller can act on these (a wrong path, an unknown key), so they come back as the answer
        return {"status": "failure", "reason": str(e)}


@tool("Check a manuscript against a venue's rules before submitting: page limit, margins and style file measured in the "
      "compiled PDF, anonymity, leftovers, required sections and references. Each finding names the rule with its link "
      "and is wrong, looks_wrong or could_not_verify. It never compiles or changes the manuscript, so compile first.")
def submit_check(kb, ctx, tex: Annotated[str, Field(description="Path to the manuscript's main .tex file")],
                 venue: Annotated[str | None, Field(description="neurips, icml, iclr, acl or acl-short, or a venue id such "
                                                                "as icml-2027 (default: guessed from the style file)")] = None,
                 pdf: Annotated[str | None, Field(description="The compiled PDF, when it is not next to the .tex file")] = None,
                 offline: Annotated[bool, Field(description="Use only the cache of earlier lookups for the references; "
                                                            "no network")] = False) -> dict:
    from . import submitcheck
    try:
        if ctx.role is not None:
            raise KBError("this server does not read files of your machine; run `acadus-kb submit-check` there")
        path = Path(tex).expanduser()
        if not path.is_absolute() and not path.is_file():
            path = kb.root.parent / path
        return submitcheck.run(path, venue, pdf=pdf, offline=offline)
    except KBError as e:       # a wrong path or venue: the caller can act on it
        return {"status": "failure", "reason": str(e)}


@tool("Set a paper's reading status (unread, skimmed, reading, read). The one write tool; "
      "same path as `acadus-kb mark`.", writes=True, min_role="reader")
def mark(kb, ctx, paper_id: str, status: str, layer: LayerArg = None) -> dict:
    from . import layered
    return layered.mark(kb, paper_id, status, user=ctx.user, layer=layer, ctx_layers=ctx.layers)


@tool("File a proposal (merge-concepts, split-concept, add-alias, reparent, merge-challenges, "
      "challenge-status, dedupe-papers, retire-pending, promote-challenge) for a human to review. Never applies it.",
      writes=True, min_role="contributor")
def propose(kb, ctx, kind: str, patch: dict, rationale: str, evidence: list[dict] | None = None) -> dict:
    return file_external_proposal(kb, kind, patch, rationale, evidence or [], created_by=ctx.source, actor=ctx.user)


REQUIRED_PATCH_KEYS = {
    "merge-concepts": ("from", "into"), "merge-challenges": ("from", "into"), "split-concept": ("slug", "children"),
    "add-alias": ("kind", "pending_key", "slug", "aliases"), "reparent": ("slug", "parents"),
    "challenge-status": ("slug", "status"), "dedupe-papers": ("keep", "drop"), "retire-pending": ("kind", "key"),
    "promote-challenge": ("pending_key", "about"),
    "map-concept": ("upstream", "subject_type", "subject_id", "predicate_id", "object_id"),
    "remap": ("upstream", "subject_type", "subject_id", "old_object_id"),
}


def file_external_proposal(kb, kind: str, patch: dict, rationale: str, evidence: list[dict], created_by: str = "mcp",
                           actor=None) -> dict:
    from . import extensions
    from .proposals import CONTRIBUTION_KINDS, KINDS, file_proposal
    from .validate import Validator
    ext_kinds = extensions.proposal_kinds(kb)
    if kind in CONTRIBUTION_KINDS:
        # Their payload is checked and stripped on the way in; a hand-written patch would skip that.
        raise KBError(f"{kind} proposals are filed by `acadus-kb contribute`, not by hand")
    if kind in ext_kinds:
        if not ext_kinds[kind].agent_may_file:
            raise KBError(f"{kind} proposals are not filed through propose; the extension files them itself")
        required = ext_kinds[kind].required_keys
        if ext_kinds[kind].check is not None:
            why = ext_kinds[kind].check(patch or {}) if all(k in (patch or {}) for k in required) else None
            if why:
                raise KBError(why)
    elif kind not in KINDS:
        fileable = [k for k in KINDS if k not in CONTRIBUTION_KINDS] + [k for k, pk in ext_kinds.items() if pk.agent_may_file]
        raise KBError(f"kind must be one of {', '.join(fileable)}")
    else:
        required = REQUIRED_PATCH_KEYS[kind]
    missing = [k for k in required if k not in (patch or {})]
    if missing:
        raise KBError(f"a {kind} patch needs {', '.join(missing)}")
    if kind == "challenge-status" and patch["status"] not in ("addressed", "contested", "retired"):
        raise KBError("challenge-status proposals move a challenge to addressed, contested, or retired")
    with Lock(kb, "propose"):
        store = Store(kb)
        p = file_proposal(store, kind, summary=f"{kind}: {json.dumps(patch, ensure_ascii=False)[:120]}",
                          rationale=rationale, evidence=evidence, patch=patch, created_by=created_by)
        if ext_kinds.get(kind) is not None and ext_kinds[kind].on_file is not None:
            ext_kinds[kind].on_file(kb, store, p, actor)
        res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {"status": "failure", "errors": res["errors"]}
    return {"status": "success", "proposal": p["id"], "note": "Filed for human review; nothing was applied."}
