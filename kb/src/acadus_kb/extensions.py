"""Extensions: optional parts of a knowledge base that live outside the core.

An extension is one `Extension` object: a name, a version, the acadus-kb
versions it supports, and any of: record folders, schemas, validator checks,
an index hook, tools, proposal kinds, contribution kinds, a CLI command, sync
hooks, and model stages. Every core seam reads that one object, so a reader learns everything
an extension adds in one place.

Discovery is through the entry point group `acadus_kb.extensions`; an entry
names an `Extension` or a function that returns one. A KB turns an extension
on with `[extensions] enabled = ["name"]` in acadus-kb.toml, and only then
does any seam see it. A KB that enables nothing has no extra files, tools,
index rows, proposal kinds, or checks; the core's output for it is unchanged.

A broken package must not stop a KB from opening: an entry point that fails
to import, returns the wrong type, or declares something invalid is reported
by `problems()` (which `doctor` and `acadus-kb extensions` print) and is
otherwise skipped."""
from __future__ import annotations

import copy
import importlib.metadata
import importlib.resources
import json
import re
import threading
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Callable

from . import __version__

GROUP = "acadus_kb.extensions"
NAME_RE = re.compile(r"^[a-z][a-z0-9-]{0,39}$")
RESERVED_NAMES = frozenset({"local", "all", "x", "api", "extensions"})
CORE_NODE_KINDS = frozenset({"paper", "concept", "challenge", "claim"})
CONTRIBUTION_CORE_KINDS = frozenset({"paper", "concept", "challenge"})
MAX_RUNTIME_PROBLEMS = 50
# Folders the core owns; an extension cannot claim them as its record folders.
CORE_DIRS = frozenset({"papers", "concepts", "challenges", "briefs", "registry", "proposals", "overlay", "schema",
                       "prompts", "inbox", "skills"})
HOOK_NAMES = ("after_index", "after_sync")
WEB_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")
WEB_ROLES = ("reader", "contributor", "maintainer", "owner")
JOB_ROLES = ("contributor", "maintainer", "owner")
ASSET_RE = re.compile(r"^[a-z0-9_.-]+\.(js|css|woff2|svg|png)$")
JOBS_KIND_COLUMN = 32      # the width of jobs.kind in the control-plane database


# The declaration ------------------------------------------------------------------------

@dataclass(frozen=True)
class ProposalKind:
    """A proposal kind an extension adds. `applier(ctx, patch, data)` is
    called like a core applier (it may raise `apply.Obsolete`);
    `agent_may_file` lets the `propose` tool (and so an agent) file it, after `check(patch)` (when given) finds nothing wrong."""
    required_keys: tuple
    applier: Callable
    agent_may_file: bool = False
    check: Callable | None = None       # patch -> why it cannot be applied, or None; run when `propose` files the kind
    on_file: Callable | None = None     # (kb, store, proposal, actor) while `propose` files it, in the lock; may raise KBError


@dataclass(frozen=True)
class ContributionKind:
    """A kind of contribution an extension adds to `acadus-kb contribute` and to the server's
    `/api/contributions`, named by the key it has in `Extension.contribution_kinds` (`idea`).

    - `build(kb, ref, upstream, plan)` runs on the sender's side. It returns `(body, info)`: the extension's
      payload body (plain JSON) and, for `--plan`, whatever else the person should see (what is left out and why).
    - `sanitize(body)` runs on the receiving side after the core's own refusal of personal state and size caps.
      It returns the checked body or raises `contributions.ContributionError` (a `KBError` is taken as one).
    - `file(kb, store, patch, contributor)` files the proposal (`proposals.file_proposal` with `kind`) and returns
      it, or returns `{"status": "no-op", "reason": ..., "state": ...}` when there is nothing to file. `patch` is
      `{contributor, extension, contribution, body}`; the caller holds the lock and commits.
    - `kind` is the proposal kind it files, one of the extension's `proposal_kinds` (never agent-fileable).
    - `item(body)` is the id in the contributor's KB and `title(body)` a short label, for lists.
    - `followup(kb, upstream, entry, result)` is optional: called after a pull for a contribution the upstream
      approved (`result` is what the approving applier reported), it returns a dict with `status` `linked` or
      `waiting` (with a `reason`) and is called again until it links.
    - `may(kb, actor, role, ref)` is optional: `(allowed, reason)` for sending `ref` from this KB. Every sending
      path of the core (the CLI, the local web page, MCP, and the hosted route) asks it before it builds anything
      but a plan, with `role` the actor's role on this KB (None on a local one), so the extension's own
      permissions hold wherever the contribution starts."""
    build: Callable
    sanitize: Callable
    file: Callable
    kind: str
    item: Callable
    title: Callable
    followup: Callable | None = None
    may: Callable | None = None


@dataclass(frozen=True)
class Stage:
    """A model stage of an extension. `[<ext>] <model_key>` names its model,
    else the core provider key `provider.<fallback_model>` applies; the same
    for effort. `code_version` is bumped like `llm.CODE_VERSIONS` when the
    code that builds the stage's prompt changes."""
    model_key: str
    effort_key: str
    fallback_model: str
    fallback_effort: str
    code_version: str = "1"


@dataclass(frozen=True)
class IndexHook:
    """What an extension adds to the index.

    `schema_sql` creates its tables, which must be named `<name with _>_...`
    and be created with IF NOT EXISTS (it runs on every update). `version` is
    recorded in `meta` as `ext:<name>:schema_version`; when it differs from
    the recorded one, the extension's rows are deleted and `update` is called
    with `full=True`. `update(kb, con, store, full)` brings the extension's
    rows in line with its files and returns whether it changed anything; it
    runs inside the index's transaction and must not commit. Edges it writes
    use `source_paper = '<name>:<record id>'`, which is how a rebuild finds
    them; nodes and `nodes_fts` rows use one of the extension's `node_kinds`."""
    version: str
    schema_sql: str
    update: Callable


@dataclass(frozen=True)
class JobKind:
    """A server job an extension adds, named `<extension>.<kind>`. `argv(args)`
    checks the request's `args` (any `arg_keys` outside the set are refused
    before it is called) and returns the command line, which must start with
    the extension's own name: a job runs `acadus-kb <extension> ...` and
    nothing else. `min_role` is the role on the KB that may start it."""
    argv: Callable
    arg_keys: frozenset = frozenset()
    min_role: str = "maintainer"


@dataclass(frozen=True, eq=False)
class Extension:
    name: str
    version: str
    requires: str
    description: str = ""
    record_dirs: tuple = ()
    schemas: tuple = ()
    schema_package: str = ""
    defaults: dict = field(default_factory=dict)
    validators: tuple = ()
    index: IndexHook | None = None
    tools: tuple = ()
    ask_tools: tuple = ()
    mcp_instructions: str = ""
    proposal_kinds: dict = field(default_factory=dict)
    cli: Callable | None = None
    hooks: dict = field(default_factory=dict)
    stages: dict = field(default_factory=dict)
    node_kinds: dict = field(default_factory=dict)
    node_kind_of: Callable | None = None
    # The web UI, the org server, and jobs. `web_routes` are `web.WebRoute`s (kind `json` or `upload`) whose
    # paths are relative to `/api/x/<name>`; each carries its minimum role on the org server (`role=`).
    # `web_assets_package` is a package whose files are served at `/x/<name>/<file>`, and `web_scripts` names
    # the `.js` files among them the page loads. `nav` is `(path, label)` pairs, listed in `/api/overview`;
    # the script's own `AcadusExt.register` draws the rail. `server_routes` is declared for routes outside
    # a KB and nothing reads it yet. `jobs` is `{kind: JobKind}`. `migrations` is `(version, fn(con))`, numbered
    # per extension. `server_tables` is `fn(metadata)` that defines the extension's `x_<name>_...` tables on
    # the metadata it is given (the core's tables are already there, to point foreign keys at).
    web_routes: tuple = ()
    web_assets_package: str = ""
    web_scripts: tuple = ()
    nav: tuple = ()
    server_routes: tuple = ()
    jobs: dict = field(default_factory=dict)
    migrations: tuple = ()
    server_tables: Callable | None = None
    # Record folders (a subset of `record_dirs`) whose files are never served as MCP `kb://` resources and
    # never enter an org server snapshot, for records only some people may read.
    private_dirs: tuple = ()
    # `on_enable(kb)` runs once when `extensions enable` turns the extension on, after the config edit and the
    # copy of its assets, inside the same lock. It returns a dict to report (or None) and must not raise for
    # anything a person could fix; a hook that raises is reported and does not undo the enable.
    on_enable: Callable | None = None
    # Kinds of proposal evidence the extension owns: `{kind: check(kb, store, item) -> error text or None}`. The
    # validator looks up an evidence item without a `kind` (or `paper`) as a paper, hands an item of a registered
    # kind to its checker, and rejects any other kind.
    evidence_kinds: dict = field(default_factory=dict)
    # `on_convert(kb, direction, user, store)` runs inside `kind set`, in both directions, after the core has moved the
    # papers' state and before anything is committed. `direction` is `shared` or `personal`; `user` is the owner (to
    # shared) or `--from-user` (to personal), an email; `store` stages record changes the conversion validates and
    # commits with its own. It returns a dict to report under `extensions.<name>` (or None). Going shared it may
    # include `notes`, `{node id: text}` rows the conversion writes into the owner's overlay and takes back out if
    # the conversion fails; going personal it reads that user's overlay itself (the conversion deletes it after) and may
    # include `overlay_keys`, the overlay note keys that are its own, which the core then leaves out of `notes_restored`
    # (that count is the papers', as ever). A hook that declares a `keep_notes` parameter is told whether
    # `--keep-notes-as-team-notes` was given. A KBError stops the whole conversion with nothing written.
    on_convert: Callable | None = None
    # Kinds of contribution the extension adds to the core's contribution path: `{name: ContributionKind}`.
    contribution_kinds: dict = field(default_factory=dict)
    # `strip_personal(rel, text) -> str | None`: what a mirror of a personal KB keeps of one file of the extension's
    # record folders (`rel` is the KB-relative path). Text with the owner's private content removed, the same text
    # when there is none, or None to remove the file. A mirror of a shared KB is not touched.
    strip_personal: Callable | None = None

    @property
    def table_prefix(self) -> str:
        return self.name.replace("-", "_") + "_"

    @property
    def server_table_prefix(self) -> str:
        """What the names of this extension's control-plane tables start with."""
        return "x_" + self.table_prefix


# Versions -------------------------------------------------------------------------------

_CLAUSE_RE = re.compile(r"^(>=|<=|==|!=|>|<)\s*(\d+(?:\.\d+)*)")
_VERSION_RE = re.compile(r"^\s*(\d+(?:\.\d+)*)")


def parse_version(text: str) -> tuple[int, ...]:
    """The numeric part of a dotted version; a pre-release suffix is ignored."""
    m = _VERSION_RE.match(str(text))
    if not m:
        raise ValueError(f"not a version: {text!r}")
    return tuple(int(p) for p in m.group(1).split("."))


def _pad(a: tuple, b: tuple) -> tuple[tuple, tuple]:
    n = max(len(a), len(b))
    return a + (0,) * (n - len(a)), b + (0,) * (n - len(b))


def satisfies(version: str, spec: str) -> bool:
    """True when `version` meets every clause of `spec`, a comma-joined list
    of `>=`, `>`, `<=`, `<`, `==`, `!=` over dotted integers (`>=2.1,<3`).
    Raises ValueError for a clause it cannot read."""
    have = parse_version(version)
    clauses = [c.strip() for c in str(spec).split(",") if c.strip()]
    if not clauses:
        raise ValueError("an empty version range")
    for clause in clauses:
        m = _CLAUSE_RE.match(clause)
        if not m or m.end() != len(clause):
            raise ValueError(f"not a version clause: {clause!r}")
        a, b = _pad(have, parse_version(m.group(2)))
        ok = {">=": a >= b, ">": a > b, "<=": a <= b, "<": a < b, "==": a == b, "!=": a != b}[m.group(1)]
        if not ok:
            return False
    return True


def compatible(ext: Extension) -> bool:
    try:
        return satisfies(__version__, ext.requires)
    except ValueError:
        return False


# Discovery ------------------------------------------------------------------------------

_lock = threading.RLock()
_found: tuple[dict[str, Extension], list[dict]] | None = None
_extra: dict[str, Extension] = {}
_extra_problems: list[dict] = []
_process_problems: list[dict] = []          # about packages, not a KB: a parser hook that raised, an unreadable package
_runtime: dict[str, list[dict]] = {}        # by KB root: what went wrong while serving that KB
_unavailable: dict[str, str] = {}           # name -> why: an extension whose server migration failed in this process
_core_commands: frozenset | None = None
_core_tables: frozenset | None = None


def core_commands() -> frozenset:
    """The names of the core's CLI commands (cached; an extension cannot take one)."""
    global _core_commands
    if _core_commands is None:
        from . import cli
        _core_commands = frozenset(cli.core_command_names())
    return _core_commands


def core_table_names() -> frozenset:
    """Every table and index name of the core's index schema, FTS shadow tables included."""
    global _core_tables
    if _core_tables is None:
        import sqlite3
        from . import index
        con = sqlite3.connect(":memory:")
        try:
            con.executescript(index.SCHEMA)
            _core_tables = frozenset(r[0] for r in con.execute("SELECT name FROM sqlite_master"))
        finally:
            con.close()
    return _core_tables


def describe(e: BaseException) -> str:
    return f"{type(e).__name__}: {e}"


def report(name: str, reason: str, kind: str = "runtime", kb=None) -> None:
    """Notes a problem found while serving: a tool name clash, a hook that
    raised. With a `kb` it belongs to that KB (keyed by its root, the root
    replaced by `<knowledge base>` in the text, the newest 50 kept); without
    one it is about a package and is process-wide. Repeats are kept once."""
    with _lock:
        if kb is None:
            entry = {"name": name, "kind": kind, "reason": reason}
            if entry not in _process_problems:
                _process_problems.append(entry)
            return
        for root in {str(kb.root), str(kb.root.resolve())}:
            reason = reason.replace(root, "<knowledge base>")
        entry = {"name": name, "kind": kind, "reason": reason}
        mine = _runtime.setdefault(str(kb.root), [])
        if entry in mine:
            mine.remove(entry)
        mine.append(entry)
        del mine[:-MAX_RUNTIME_PROBLEMS]


def invalid(ext: Any) -> str | None:
    """Why `ext` cannot be an extension, or None."""
    if not isinstance(ext, Extension):
        return f"expected an acadus_kb.extensions.Extension, got {type(ext).__name__}"
    name = ext.name
    if not isinstance(name, str) or not NAME_RE.match(name):
        return f"name {name!r} must match {NAME_RE.pattern}"
    if name in RESERVED_NAMES or name in core_commands():
        return f"name {name!r} is a core command or reserved word"
    prefix = ext.table_prefix
    if prefix.startswith("sqlite") or any(t.startswith(prefix) for t in core_table_names()):
        return f"name {name!r} would give its tables names the core's index already uses ({prefix}...)"
    if not isinstance(ext.version, str) or not ext.version:
        return "version must be a non-empty string"
    try:
        parse_version(ext.version)
        satisfies(__version__, ext.requires)
    except ValueError as e:
        return f"bad version or `requires`: {e}"
    from .proposals import KINDS
    for kind in ext.proposal_kinds:
        if not kind.startswith(name + "-") or kind in KINDS:
            return f"proposal kind {kind!r} must start with {name + '-'!r} and not be a core kind"
        if not isinstance(ext.proposal_kinds[kind], ProposalKind):
            return f"proposal kind {kind!r} must be a ProposalKind"
    for cname, ck in ext.contribution_kinds.items():
        if not isinstance(cname, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,15}", cname) or cname in CONTRIBUTION_CORE_KINDS:
            return f"contribution kind {cname!r} must be lower-case letters, digits, and hyphens (at most 16) and not a core kind"
        if not isinstance(ck, ContributionKind) or not all(callable(f) for f in (ck.build, ck.sanitize, ck.file, ck.item, ck.title)) \
                or not (ck.followup is None or callable(ck.followup)):
            return f"contribution kind {cname!r} must be a ContributionKind with callable build, sanitize, file, item, and title"
        pk = ext.proposal_kinds.get(ck.kind)
        if pk is None or ck.kind in KINDS:
            return f"contribution kind {cname!r} files the proposal kind {ck.kind!r}, which must be one of the extension's proposal_kinds"
        if pk.agent_may_file:
            return f"proposal kind {ck.kind!r} takes contributions, so it must not be fileable through propose (agent_may_file)"
    for d in ext.record_dirs:
        if not isinstance(d, str) or not re.match(r"^[a-z][a-z0-9_-]*$", d) or d in CORE_DIRS:
            return f"record folder {d!r} must be a plain lower-case name and not one of the core's folders"
    for key in ext.hooks:
        if key not in HOOK_NAMES:
            return f"unknown hook {key!r}; the hooks are {', '.join(HOOK_NAMES)}"
    for stage, st in ext.stages.items():
        if not isinstance(st, Stage) or not re.match(r"^[a-z][a-z0-9_]*$", stage):
            return f"stage {stage!r} must be a Stage with a name of lower-case letters, digits, and underscores"
    for kind in ext.node_kinds:
        if not isinstance(kind, str) or not kind or kind in CORE_NODE_KINDS:
            return f"node kind {kind!r} must be a non-empty string and not a core kind"
    bad = _bad_shape(ext) or _bad_web(ext) or _bad_server(ext)
    if bad:
        return bad
    if ext.index is not None:
        return _bad_index_sql(ext)
    return None


def _bad_shape(ext: Extension) -> str | None:
    """Wrong types in the parts the core will call or read, found before any of it is used."""
    from .tools import Tool
    for t in ext.tools:
        if not isinstance(t, Tool):
            return f"tools must be Tool objects (build them with acadus_kb.tools.ext_tool), got {type(t).__name__}"
    for label, items in (("validators", ext.validators), ("hooks", ext.hooks.values()),
                         ("node_kinds", ext.node_kinds.values())):
        if not all(callable(f) for f in items):
            return f"every entry of {label} must be callable"
    if ext.node_kind_of is not None and not callable(ext.node_kind_of):
        return "node_kind_of must be callable"
    if ext.cli is not None and not callable(ext.cli):
        return "cli must be callable"
    if not isinstance(ext.evidence_kinds, dict) or not all(
            isinstance(k, str) and k != "paper" and callable(f) for k, f in ext.evidence_kinds.items()):
        return "evidence_kinds must map kind names (not 'paper') to callables"
    if ext.on_enable is not None and not callable(ext.on_enable):
        return "on_enable must be callable"
    if ext.on_convert is not None and not callable(ext.on_convert):
        return "on_convert must be callable"
    if ext.strip_personal is not None and not callable(ext.strip_personal):
        return "strip_personal must be callable"
    for kind, pk in ext.proposal_kinds.items():
        if not callable(pk.applier) or not isinstance(pk.required_keys, (tuple, list)):
            return f"proposal kind {kind!r} needs a callable applier and a tuple of required keys"
    if not all(isinstance(n, str) for n in ext.ask_tools):
        return "ask_tools must be tool names"
    return None


def _bad_web(ext: Extension) -> str | None:
    seen = set()
    for r in ext.web_routes:
        path, method = getattr(r, "path", None), getattr(r, "method", None)
        if not isinstance(path, str) or not re.fullmatch(r"/[A-Za-z0-9_{}:./-]*", path) or ".." in path:
            return f"web route path {path!r} must start with / and be relative to /api/x/{ext.name}"
        if method not in WEB_METHODS or getattr(r, "kind", None) not in ("json", "upload") or not callable(getattr(r, "fn", None)):
            return f"web route {method} {path} must be a json or upload route with a function and one of {', '.join(WEB_METHODS)}"
        if getattr(r, "role", None) not in (None, *WEB_ROLES):
            return f"web route {method} {path}: role must be one of {', '.join(WEB_ROLES)}"
        if (method, path) in seen:
            return f"web route {method} {path} is declared twice"
        seen.add((method, path))
    if not isinstance(ext.web_assets_package, str) or not isinstance(ext.web_scripts, (tuple, list)):
        return "web_assets_package must be a package name and web_scripts a tuple of file names"
    for f in ext.web_scripts:
        if not isinstance(f, str) or not ASSET_RE.fullmatch(f) or not f.endswith(".js") or not ext.web_assets_package:
            return f"web script {f!r} must be a .js file name (lower-case letters, digits, _ . -) of web_assets_package"
    for pair in ext.nav:
        if not (isinstance(pair, (tuple, list)) and len(pair) == 2 and all(isinstance(x, str) for x in pair)):
            return "nav entries must be (path, label) pairs of strings"
    for d in ext.private_dirs:
        if d not in ext.record_dirs:
            return f"private folder {d!r} must be one of the extension's record_dirs"
    return None


def _bad_server(ext: Extension) -> str | None:
    for kind, jk in ext.jobs.items():
        if not isinstance(kind, str) or not re.fullmatch(r"[a-z][a-z0-9_-]*", kind) or not isinstance(jk, JobKind):
            return f"job {kind!r} must be a JobKind named with lower-case letters, digits, _ and -"
        if len(f"{ext.name}.{kind}") > JOBS_KIND_COLUMN:
            return f"job kind {ext.name}.{kind} is longer than {JOBS_KIND_COLUMN} characters"
        if not callable(jk.argv) or jk.min_role not in JOB_ROLES or not isinstance(jk.arg_keys, (set, frozenset)):
            return f"job {kind!r} needs a callable argv, a set of arg_keys, and a min_role of {', '.join(JOB_ROLES)}"
    versions = []
    for m in ext.migrations:
        if not (isinstance(m, (tuple, list)) and len(m) == 2 and isinstance(m[0], int) and not isinstance(m[0], bool)
                and m[0] >= 1 and callable(m[1])):
            return "migrations must be (version, fn) pairs with a positive integer version"
        versions.append(m[0])
    if len(set(versions)) != len(versions):
        return "migration versions must be unique"
    if ext.server_tables is not None:
        if not callable(ext.server_tables):
            return "server_tables must be a function of a sqlalchemy MetaData"
        try:
            names = server_table_names(ext)
        except ImportError:      # the server extra is not installed: its tables cannot be used here either
            return None
        except Exception as e:
            return f"server_tables raised {describe(e)}"
        for n in names:
            if not n.startswith(ext.server_table_prefix):
                return f"server table {n!r} must be named {ext.server_table_prefix}..."
    return None


def server_table_names(ext: Extension) -> list[str]:
    """The tables `server_tables` defines, found by running it on a copy of the core's metadata."""
    from .server import db as D
    md = D.scratch_metadata()
    before = set(md.tables)
    ext.server_tables(md)
    return sorted(set(md.tables) - before)


def _clash(ext: Extension, others) -> str | None:
    """A record folder, node kind, or table prefix an extension found earlier already claims."""
    for other in others:
        if other.name == ext.name:
            continue
        a, b = ext.table_prefix, other.table_prefix
        if a.startswith(b) or b.startswith(a):       # `a_` would own `a_b_...`, so one of them would drop the other's rows
            return f"its table prefix {a!r} overlaps {b!r} of {other.name}"
        dirs = set(ext.record_dirs) & set(other.record_dirs)
        kinds = set(ext.node_kinds) & set(other.node_kinds)
        if dirs or kinds:
            return f"{'record folder' if dirs else 'node kind'} {sorted(dirs or kinds)[0]!r} is already claimed by {other.name}"
    return None


_CREATE_RE = re.compile(r"^\s*CREATE\s+(?:VIRTUAL\s+)?(TABLE|INDEX)\s+(IF\s+NOT\s+EXISTS\s+)?[\"`\[]?(\w+)",
                        re.IGNORECASE)
_ON_RE = re.compile(r"\bON\s+[\"`\[]?(\w+)", re.IGNORECASE)


def index_statements(sql: str) -> list[str]:
    import sqlite3
    out, buf = [], ""
    for line in sql.splitlines(keepends=True):
        buf += line
        if sqlite3.complete_statement(buf):
            if buf.strip().rstrip(";").strip():
                out.append(buf.strip())
            buf = ""
    if buf.strip():
        out.append(buf.strip())
    return out


def index_tables(ext: Extension) -> list[str]:
    """The tables an extension's `schema_sql` creates."""
    tables = []
    for stmt in index_statements(ext.index.schema_sql):
        m = _CREATE_RE.match(stmt)
        if m and m.group(1).upper() == "TABLE":
            tables.append(m.group(3))
    return tables


def _bad_index_sql(ext: Extension) -> str | None:
    hook = ext.index
    if not isinstance(hook, IndexHook) or not hook.version or not callable(hook.update):
        return "index must be an IndexHook with a version and an update function"
    for stmt in index_statements(hook.schema_sql):
        m = _CREATE_RE.match(stmt)
        if not m:
            return f"index schema_sql may only contain CREATE TABLE and CREATE INDEX statements, not {stmt[:40]!r}"
        if not m.group(2):
            return f"index statement for {m.group(3)!r} must use IF NOT EXISTS, since it runs on every update"
        if not m.group(3).startswith(ext.table_prefix):
            return f"index object {m.group(3)!r} must be named {ext.table_prefix}..."
        if m.group(1).upper() == "INDEX":
            on = _ON_RE.search(stmt)
            if not on or not on.group(1).startswith(ext.table_prefix):
                return f"index {m.group(3)!r} must be on one of the extension's own tables"
    return None


def _discover() -> tuple[dict[str, Extension], list[dict]]:
    found: dict[str, Extension] = {}
    problems: list[dict] = []
    for ep in importlib.metadata.entry_points(group=GROUP):
        try:
            obj = ep.load()
            if not isinstance(obj, Extension) and callable(obj):
                obj = obj()
        except Exception as e:  # a broken third-party package must not stop the core
            problems.append({"name": ep.name, "kind": "entry-point", "reason": f"could not load: {type(e).__name__}: {e}"})
            continue
        try:
            why = invalid(obj) or _clash(obj, found.values())
        except Exception as e:  # a malformed declaration must not stop discovery
            why = f"could not be checked: {describe(e)}"
        if why:
            problems.append({"name": ep.name, "kind": "entry-point", "reason": why})
        elif obj.name in found:
            problems.append({"name": obj.name, "kind": "entry-point", "reason": "another entry point already provides this name"})
        else:
            found[obj.name] = obj
    return found, problems


def _cached() -> tuple[dict[str, Extension], list[dict]]:
    global _found
    with _lock:
        if _found is None:
            _found = _discover()
        return _found


def installed() -> dict[str, Extension]:
    """Every usable extension of this process, by name (cached)."""
    return {**_cached()[0], **_extra}


def problems(kb=None) -> list[dict]:
    """What went wrong, as `{name, kind, reason}`: discovery and package
    problems for the whole process, and with a `kb` also what went wrong
    while serving that KB."""
    with _lock:
        mine = _runtime.get(str(kb.root), []) if kb is not None else []
        return [*_cached()[1], *_extra_problems, *_process_problems, *mine]


def _reset_for_tests() -> None:
    global _found
    with _lock:
        _found = None
        _extra.clear()
        _extra_problems.clear()
        _process_problems.clear()
        _runtime.clear()
        _unavailable.clear()
    importlib.invalidate_caches()


@contextmanager
def registered(ext):
    """Makes `ext` installed for the duration of a `with` block without an
    entry point, for tests. An invalid one lands in `problems()`."""
    try:
        why = invalid(ext) or _clash(ext, installed().values())
    except Exception as e:
        why = f"could not be checked: {describe(e)}"
    name = getattr(ext, "name", repr(ext))
    with _lock:
        if why:
            _extra_problems.append({"name": name, "kind": "registered", "reason": why})
        else:
            _extra[name] = ext
    try:
        yield ext
    finally:
        with _lock:
            _extra.pop(name, None)
            _extra_problems[:] = [p for p in _extra_problems if not (p["name"] == name and p["kind"] == "registered")]


# What a KB enables -----------------------------------------------------------------------

def enabled_names(kb) -> list[str]:
    """The names `[extensions] enabled` lists, in order, whether or not they are usable."""
    raw = kb.config.get("extensions.enabled")
    if not isinstance(raw, list):
        return []
    return list(dict.fromkeys(n for n in raw if isinstance(n, str)))


def enabled(kb) -> list[Extension]:
    """The extensions this KB enables that are installed and compatible, in
    the order the config lists them. Read from the config on every call, so a
    reloaded config is noticed."""
    names = enabled_names(kb)
    limit = getattr(kb, "extensions_limit", None)
    if limit is not None:        # a mirror: only what the KB that pulled it enables, whatever its own toml says
        names = [n for n in names if n in limit]
    if not names:
        return []
    have = installed()
    return [have[n] for n in names if n in have and compatible(have[n]) and n not in _unavailable]


def missing(kb) -> list[dict]:
    """The names listed but not usable here, each with the reason."""
    have = installed()
    out = []
    for n in enabled_names(kb):
        if n not in have:
            out.append({"name": n, "reason": "not installed"})
        elif not compatible(have[n]):
            out.append({"name": n, "reason": f"needs acadus-kb {have[n].requires}; this is {__version__}"})
        elif n in _unavailable:
            out.append({"name": n, "reason": _unavailable[n]})
    return out


def mark_unavailable(name: str, reason: str) -> None:
    """An extension the org server cannot use in this process (a migration of its failed): no KB sees it as
    enabled, its routes answer 404, its jobs are refused, and `missing()` says why. Also a process-wide problem."""
    with _lock:
        _unavailable[name] = reason
    report(name, reason, kind="migration")


def clear_unavailable(name: str) -> None:
    with _lock:
        _unavailable.pop(name, None)


def ext_config(kb, ext: Extension) -> dict:
    """The extension's defaults with the KB's `[<name>]` table laid over them."""
    from .config import _merge
    own = kb.config.get(ext.name)
    return _merge(copy.deepcopy(ext.defaults), own if isinstance(own, dict) else {})


def record_dirs(kb) -> tuple[str, ...]:
    return tuple(d for e in enabled(kb) for d in e.record_dirs)


def public_record_dirs(kb) -> tuple[str, ...]:
    """The enabled extensions' record folders that may be served as MCP resources."""
    return tuple(d for e in enabled(kb) for d in e.record_dirs if d not in e.private_dirs)


def private_dirs(kb) -> tuple[str, ...]:
    """The private folders of the extensions this KB enables."""
    return tuple(d for e in enabled(kb) for d in e.private_dirs)


class HiddenStore:
    """A `Store` that does not see some top-level folders: `list` returns nothing under them, `read` returns
    None, `exists` is False. What an index hook is handed, so nothing in a private folder can reach a row of
    the index. Everything else (writes, `doc`, `registry`) is the store's own."""

    def __init__(self, store, hidden):
        self._store, self._hidden = store, frozenset(hidden)

    def _hid(self, rel: str) -> bool:
        return rel.lstrip("/").split("/", 1)[0] in self._hidden

    def read(self, rel):
        return None if self._hid(rel) else self._store.read(rel)

    def read_committed(self, rel):
        return None if self._hid(rel) else self._store.read_committed(rel)

    def exists(self, rel):
        return False if self._hid(rel) else self._store.exists(rel)

    def list(self, prefix, suffix=".md"):
        if self._hid(prefix):
            return []
        return [r for r in self._store.list(prefix, suffix) if not self._hid(r)]

    def doc(self, rel):
        if self._hid(rel):
            from .kb import KBError
            raise KBError(f"{rel} does not exist")
        return self._store.doc(rel)

    def read_json(self, rel, default=None):
        return default if self._hid(rel) else self._store.read_json(rel, default)

    def __getattr__(self, name):
        return getattr(self._store, name)


def ignored_folders(kb) -> set[str]:
    """The top-level folders `.gitignore` names, with `name`, `name/`, `/name`, and `/name/` taken as one line."""
    path = kb.root / ".gitignore"
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    return {l.strip().strip("/") for l in lines if l.strip() and not l.lstrip().startswith("#")}


def ignore_private(kb, ext: Extension) -> list[str]:
    """Adds `<folder>/` for each private folder of `ext` to the KB's .gitignore, once each. Disabling leaves
    the lines, as `kind set` leaves `overlay/`. Returns the lines added."""
    path = kb.root / ".gitignore"
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    have = ignored_folders(kb)
    add = [f"{d}/" for d in ext.private_dirs if d not in have]
    if add:
        path.write_text(text + ("" if not text or text.endswith("\n") else "\n") + "\n".join(add) + "\n", encoding="utf-8")
    return add


def tracked_private_files(kb) -> list[str]:
    """Files of the enabled extensions' private folders that git tracks (there should be none)."""
    dirs = private_dirs(kb)
    if not dirs or not kb.is_git():
        return []
    r = kb.git("ls-files", "--", *dirs, check=False)
    return [l for l in r.stdout.splitlines() if l.strip()] if r.returncode == 0 else []


def installed_private_dirs() -> tuple[str, ...]:
    """The private folders of every installed extension, enabled here or not:
    disabling an extension leaves its files on disk, and they stay private."""
    return tuple(sorted({d for e in installed().values() for d in e.private_dirs}))


def proposal_kinds(kb) -> dict[str, ProposalKind]:
    return {k: pk for e in enabled(kb) for k, pk in e.proposal_kinds.items()}


def applier(kb, kind: str):
    pk = proposal_kinds(kb).get(kind)
    return pk.applier if pk else None


def contribution_kind(kb, kind: str, extension: str | None = None) -> tuple[Extension, ContributionKind] | None:
    """The `(extension, ContributionKind)` of an enabled extension that takes contributions named `kind`, or
    None. `extension` picks one when two extensions use the same name."""
    for e in enabled(kb):
        if extension not in (None, e.name):
            continue
        ck = e.contribution_kinds.get(kind)
        if ck is not None:
            return e, ck
    return None


def installed_contribution(name: str, kind: str) -> ContributionKind | None:
    """The `ContributionKind` an installed extension (enabled here or not) declares, for reading a contribution
    that is already filed."""
    ext = installed().get(name)
    return ext.contribution_kinds.get(kind) if ext else None


def contribution_proposal_kinds() -> frozenset:
    """The proposal kinds that installed extensions file contributions as."""
    return frozenset(ck.kind for e in installed().values() for ck in e.contribution_kinds.values())


def node_getter(kb, node_id: str):
    """`(extension, getter)` of the enabled extension that claims `node_id`, or None.
    An extension whose `node_kind_of` raises is reported and passed over."""
    for e in enabled(kb):
        if e.node_kind_of is None:
            continue
        try:
            kind = e.node_kind_of(node_id)
        except Exception as ex:
            report(e.name, f"node_kind_of raised {describe(ex)}", kind="node-kind", kb=kb)
            continue
        if kind and kind in e.node_kinds:
            return e, e.node_kinds[kind]
    return None


def touches(kb, store, ext: Extension, changed) -> bool:
    """True when a validation run has something of this extension to check:
    a full run, a changed file in one of its record folders, or a changed
    proposal of one of its kinds."""
    if changed is None:
        return True
    for rel in changed:
        if any(rel.startswith(d + "/") for d in ext.record_dirs):
            return True
        if rel.startswith("proposals/") and ext.proposal_kinds:
            try:
                data = store.read_json(rel)
            except Exception:
                continue
            if isinstance(data, dict) and data.get("kind") in ext.proposal_kinds:
                return True
    return False


# Stages ---------------------------------------------------------------------------------

def split_stage(stage: str) -> tuple[Extension, str, Stage]:
    """`ideation.converse` to its extension, short name, and `Stage`."""
    name, _, short = stage.partition(".")
    ext = installed().get(name)
    st = ext.stages.get(short) if ext else None
    if st is None:
        raise KeyError(stage)
    return ext, short, st


def server_forced(kb) -> bool:
    """True when an org server has forced its provider on this KB (`server.forced`, set by `server/kbweb.force_provider`
    and by the job runner). A hosted KB then picks neither models nor spend of its own."""
    return bool(kb.config.get("server.forced"))


def config_flag(cfg: dict, key: str, label: str = "[ideation]") -> bool:
    """A boolean key of an extension's table, read strictly: a TOML `true` or `false`, or absent (false). A string
    or a number is a KBError that names the key, so `"false"` never switches a paid or private step on."""
    from .kb import KBError
    value = cfg.get(key)
    if value is None:
        return False
    if not isinstance(value, bool):
        raise KBError(f"{label} {key} must be true or false (a TOML boolean), not {value!r}")
    return value


def config_budget(cfg: dict, key: str, default: float, label: str = "[ideation]") -> float:
    """A budget key of an extension's table, parsed by `util.parse_budget`: the default when absent or empty, else a
    finite number of 0 or more, else a KBError that names the key."""
    from .util import parse_budget
    value = cfg.get(key)
    return float(default) if value is None or value == "" else parse_budget(value, f"{label} {key}")


def capped_budget(kb, value, field: str = "budget") -> float:
    """`value` (an extension's own budget key) held to the server's `limits.ask_budget_usd` on a forced KB, the
    smaller of the two. Anywhere else it is `value`. A value that is not a finite number of 0 or more is a KBError
    naming `field` (`util.parse_budget`), so NaN never reads as a budget that fits."""
    from .util import parse_budget
    value = parse_budget(value, field)
    ceiling = kb.config.get("server.ask_budget_ceiling") if server_forced(kb) else None
    return min(value, parse_budget(ceiling, "server.ask_budget_ceiling")) if ceiling else value


def effective_budget(kb, own, given=None, field: str = "budget_usd") -> float:
    """The most one call may spend: the smaller of what the caller gave (`given`, a route body, a tool argument, or
    a flag; None when it gave none), the KB's own budget key (`own`), and the server's ceiling. A caller may lower
    the KB's budget and never raise it."""
    from .util import parse_budget
    base = capped_budget(kb, own, field)
    return base if given is None else min(base, parse_budget(given, field))


def stage_model(kb, ext: Extension, stage: str) -> str | None:
    """The stage's model: the extension's own key, else the core fallback. On a KB the server forced, the extension's
    own key is ignored (the server forces the core keys), so a hosted KB cannot choose a model."""
    st = ext.stages[stage]
    own = None if server_forced(kb) else ext_config(kb, ext).get(st.model_key)
    return own or kb.config.get(f"provider.{st.fallback_model}")


def stage_effort(kb, ext: Extension, stage: str) -> str:
    from . import llm
    st = ext.stages[stage]
    own = None if server_forced(kb) else ext_config(kb, ext).get(st.effort_key)
    return own or llm.stage_effort(kb, st.fallback_effort)


# Packaged files ---------------------------------------------------------------------------

def packaged_text(ext: Extension, rel: str) -> str | None:
    """A file of the extension's package (its `schema/` or `prompts/` folder), or None."""
    if not ext.schema_package:
        return None
    try:
        return importlib.resources.files(ext.schema_package).joinpath(rel).read_text(encoding="utf-8")
    except (FileNotFoundError, NotADirectoryError):
        return None
    except Exception as e:  # importing the package may run any code
        report(ext.name, f"its package {ext.schema_package!r} cannot be read: {describe(e)}", kind="package")
        return None


def load_schema(kb, ext: Extension, name: str) -> dict:
    """The KB's copy of one of the extension's schemas, else the packaged one."""
    p = kb.root / "schema" / ext.name / f"{name}.schema.json"
    if p.exists():
        return json.loads(p.read_text(encoding="utf-8"))
    text = packaged_text(ext, f"schema/{name}.schema.json")
    if text is None:
        raise FileNotFoundError(f"extension {ext.name} has no schema {name!r}")
    return json.loads(text)


def load_prompt(kb, stage: str) -> str:
    """The prompt of an extension stage: `prompts/<ext>/<stage>.md` in the
    KB, else the one packaged next to the extension's schemas."""
    ext, short, _ = split_stage(stage)
    p = kb.root / "prompts" / ext.name / f"{short}.md"
    if p.exists():
        return p.read_text(encoding="utf-8")
    text = packaged_text(ext, f"prompts/{short}.md")
    if text is None:
        raise FileNotFoundError(f"extension {ext.name} has no prompt for stage {short!r}")
    return text


def load_stage_schema(kb, stage: str) -> dict:
    ext, short, _ = split_stage(stage)
    return load_schema(kb, ext, short)


def packaged_files(ext: Extension) -> dict[str, str]:
    """KB-relative path -> text for everything the extension packages: its
    schemas as `schema/<ext>/<name>.schema.json` and the prompts of its
    stages as `prompts/<ext>/<stage>.md`."""
    out = {}
    for name in ext.schemas:
        text = packaged_text(ext, f"schema/{name}.schema.json")
        if text is not None:
            out[f"schema/{ext.name}/{name}.schema.json"] = text
    for short in ext.stages:
        text = packaged_text(ext, f"prompts/{short}.md")
        if text is not None:
            out[f"prompts/{ext.name}/{short}.md"] = text
    return out


# Hooks ----------------------------------------------------------------------------------

def run_on_enable(kb, ext: Extension) -> dict | None:
    """Calls the extension's `on_enable(kb)` hook, if it has one. A hook that raises is reported (to `doctor`) and
    its error is returned; it never undoes the enable."""
    if ext.on_enable is None:
        return None
    try:
        out = ext.on_enable(kb)
    except Exception as e:
        report(ext.name, f"on_enable raised {describe(e)}", kind="hook", kb=kb)
        return {"error": describe(e)}
    return out if isinstance(out, dict) and out else None


def has_hook(kb, key: str) -> bool:
    return any(e.hooks.get(key) for e in enabled(kb))


def run_hook(kb, key: str, *args) -> dict[str, Any]:
    """Calls each enabled extension's hook `key` and collects the non-None
    results by name. A hook that raises is reported, not propagated: a
    broken extension must not break a sync or a read."""
    out = {}
    for e in enabled(kb):
        fn = e.hooks.get(key)
        if fn is None:
            continue
        try:
            res = fn(kb, *args)
        except Exception as ex:
            report(e.name, f"{key} raised {describe(ex)}", kind="hook", kb=kb)
            res = {"status": "failure", "error": f"{type(ex).__name__}: {ex}"} if key == "after_sync" else None
        if res is not None:
            out[e.name] = res
    return out


def signature(exts) -> str:
    return ",".join(sorted(e.name for e in exts))
