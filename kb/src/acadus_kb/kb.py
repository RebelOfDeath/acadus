"""The knowledge base on disk: layout, the staged-write store,
the writer lock, and run logs."""
from __future__ import annotations

import json
import os
import shutil
import sys
import subprocess
import time
from pathlib import Path

from .config import CONFIG_NAME, Config
from .markdown import split_doc
from .util import atomic_write, dump_json, now_utc

STATE_DIR = ".acadus-kb"
KINDS = ("paper", "concept", "challenge")
KB_KINDS = ("personal", "shared")
KIND_DIRS = {"paper": "papers", "concept": "concepts", "challenge": "challenges"}


class KBError(RuntimeError):
    """An error with a message meant for the user, printed as the JSON status line."""


class LockBusy(KBError):
    """Another writer holds the KB's lock. The message names the lock file,
    the holder's pid, and its command, which helps on a laptop; the org
    server answers 409 with `public` instead, since none of that is the
    caller's to see (the path is the server's disk)."""
    public = "a job or another change is writing to this knowledge base; try again when it finishes"


def _nested_kbs(d: Path) -> list[str]:
    """The names of `d`'s immediate subfolders that are knowledge bases (hold a config), sorted.
    A folder that cannot be listed has none."""
    try:
        return sorted(c.name for c in d.iterdir()
                      if not c.name.startswith(".") and c.is_dir() and (c / CONFIG_NAME).exists())
    except OSError:
        return []


class KB:
    # A process that hosts KBs (the org server's job runner) sets this to a
    # function of the KB returning its `OverlayBackend`, so every KB the CLI
    # opens in that process keeps personal state in the server's database.
    backend_factory = None

    def __init__(self, root: Path):
        self.root = Path(root).resolve()
        self.config = Config.load(self.root / CONFIG_NAME)
        # A server sets this to a function `(upstream) -> KB | None` that opens
        # an upstream it hosts itself (for the acting user, or None when they
        # cannot read it); None means every upstream is read from its mirror
        # under .acadus-kb/upstreams/. Set before backend_factory runs, which
        # may set it (the server's job runner does).
        self.upstream_resolver = None
        # What starts the MCP server a CLI Ask attaches, set by the org server: a function
        # (user, role, layers, tools) -> {"command", "args", "env"}. None: `acadus-kb serve mcp` on this folder.
        self.mcp_launcher = None
        # A server sets this to its own store for personal state (an
        # `OverlayBackend`); None means the SQLite file under overlay/.
        self.personal_backend = KB.backend_factory(self) if KB.backend_factory else None

    @classmethod
    def find(cls, start: Path | None = None) -> "KB":
        env = os.environ.get("ACADUS_KB_ROOT")
        if env:
            start = Path(env)
        given = Path(start or Path.cwd())
        here = given.resolve()
        for d in [here, *here.parents]:
            if (d / CONFIG_NAME).exists():
                return cls(d)
        # Name the path as it was passed (a symlink, a relative path), so the error matches the config
        # that named it, and the real directory too when that differs.
        where = str(given) if str(given) == str(here) else f"{given} (which resolves to {here})"
        nested = _nested_kbs(here)
        if nested:
            raise KBError(f"no {CONFIG_NAME} found in {where} or any parent, but its subfolders hold knowledge bases; "
                          f"did you mean one of: {', '.join(nested)}? Pass --kb {given / nested[0]}, for example")
        raise KBError(f"no {CONFIG_NAME} found in {where} or any parent; run `acadus-kb init` first")

    @property
    def kind(self) -> str:
        """`personal` (reading state and notes live in the record files) or
        `shared` (they live in a per-user overlay and never touch the files)."""
        kind = self.config.get("kb.kind") or "personal"
        if kind not in KB_KINDS:
            raise KBError(f"kb.kind must be one of {', '.join(KB_KINDS)}, not {kind!r}")
        return kind

    @property
    def is_shared(self) -> bool:
        return self.kind == "shared"

    # Layout -----------------------------------------------------------------
    @property
    def state(self) -> Path:
        return self.root / STATE_DIR

    def path(self, rel: str) -> Path:
        return self.root / rel

    @property
    def index_path(self) -> Path:
        return self.state / "index.sqlite"

    @property
    def text_cache(self) -> Path:
        return self.state / "cache" / "text"

    @property
    def pdf_cache(self) -> Path:
        return self.state / "cache" / "pdf"

    @property
    def refs_cache(self) -> Path:
        return self.state / "cache" / "refs"

    @property
    def meta_cache(self) -> Path:
        return self.state / "cache" / "meta"

    @property
    def staging(self) -> Path:
        return self.state / "staging"

    @property
    def runs(self) -> Path:
        return self.state / "runs"

    def prompt_path(self, stage: str) -> Path:
        return self.root / "prompts" / f"{stage}.md"

    def schema_path(self, name: str) -> Path:
        return self.root / "schema" / f"{name}.schema.json"

    def load_schema(self, name: str) -> dict:
        if "." in name:       # `<extension>.<stage>`: the extension's own schema (extensions.py)
            from .extensions import load_stage_schema
            return load_stage_schema(self, name)
        p = self.schema_path(name)
        if not p.exists():
            from .assets import asset_text
            return json.loads(asset_text(f"schema/{name}.schema.json"))
        return json.loads(p.read_text(encoding="utf-8"))

    def load_prompt(self, stage: str) -> str:
        if "." in stage:      # `<extension>.<stage>`: the extension's own prompt
            from .extensions import load_prompt
            return load_prompt(self, stage)
        p = self.prompt_path(stage)
        if not p.exists():
            from .assets import asset_text
            return asset_text(f"prompts/{stage}.md")
        return p.read_text(encoding="utf-8")

    def paper_rel(self, paper_id: str, year: int | None = None) -> str:
        if self.config.get("kb.shard_papers_by_year"):
            return f"papers/{year or 'nd'}/{paper_id}.md"
        return f"papers/{paper_id}.md"

    def is_git(self) -> bool:
        return (self.root / ".git").exists()

    def git(self, *args: str, check: bool = True) -> subprocess.CompletedProcess:
        return subprocess.run(["git", "-C", str(self.root), *args], capture_output=True, text=True, check=check)


class Store:
    """A copy-on-write view of the knowledge base. Writers stage text here;
    reads see staged text first. `commit` spills the staged set to
    .acadus-kb/staging/, runs the validation gate over the overlay, and only
    then moves files into place, so an interrupted or rejected run leaves the
    committed files untouched."""

    def __init__(self, kb: KB):
        self.kb = kb
        self._staged: dict[str, str | None] = {}
        self._docs: dict[str, tuple[dict, str]] = {}
        self._listing: dict[str, list[str]] = {}
        self._paper_index: dict[str, str] | None = None
        self._after_commit: list = []

    def after_commit(self, fn) -> None:
        """Runs `fn` once this store's staged files have landed. Side effects
        that live outside the files (the overlay rows of a merged or renamed
        paper) wait here, so a rejected run leaves them untouched."""
        self._after_commit.append(fn)

    # Raw access ---------------------------------------------------------------
    def read(self, rel: str) -> str | None:
        if rel in self._staged:
            return self._staged[rel]
        p = self.kb.path(rel)
        return p.read_text(encoding="utf-8") if p.exists() else None

    def read_committed(self, rel: str) -> str | None:
        p = self.kb.path(rel)
        return p.read_text(encoding="utf-8") if p.exists() else None

    def exists(self, rel: str) -> bool:
        return self.read(rel) is not None

    def write(self, rel: str, text: str) -> bool:
        if self.read(rel) == text:
            return False
        new = not self.exists(rel)
        self._staged[rel] = text
        self._docs.pop(rel, None)
        if new:
            self._invalidate_listing(rel)
        return True

    def delete(self, rel: str) -> bool:
        if not self.exists(rel):
            return False
        self._staged[rel] = None
        self._docs.pop(rel, None)
        self._invalidate_listing(rel)
        return True

    def _invalidate_listing(self, rel: str) -> None:
        self._listing.clear()
        if rel.startswith("papers/"):
            self._paper_index = None

    def list(self, prefix: str, suffix: str = ".md") -> list[str]:
        key = f"{prefix}|{suffix}"
        if key in self._listing:
            return self._listing[key]
        base = self.kb.path(prefix)
        found = set()
        if base.exists():
            for p in base.rglob(f"*{suffix}"):
                if p.is_file():
                    found.add(p.relative_to(self.kb.root).as_posix())
        for rel, text in self._staged.items():
            if rel.startswith(prefix.rstrip("/") + "/") and rel.endswith(suffix):
                (found.add if text is not None else found.discard)(rel)
        out = sorted(found)
        self._listing[key] = out
        return out

    def doc(self, rel: str) -> tuple[dict, str]:
        if rel not in self._docs:
            text = self.read(rel)
            if text is None:
                raise KBError(f"{rel} does not exist")
            self._docs[rel] = split_doc(text)
        fm, body = self._docs[rel]
        return json.loads(json.dumps(fm)), body

    def read_json(self, rel: str, default=None):
        text = self.read(rel)
        return json.loads(text) if text is not None else default

    def write_json(self, rel: str, data) -> bool:
        return self.write(rel, dump_json(data))

    # Typed access -------------------------------------------------------------
    def paper_index(self) -> dict[str, str]:
        if self._paper_index is None:
            self._paper_index = {Path(rel).stem: rel for rel in self.list("papers")}
        return self._paper_index

    def paper_rel(self, paper_id: str) -> str | None:
        return self.paper_index().get(paper_id)

    def paper_ids(self) -> list[str]:
        return sorted(self.paper_index())

    def papers(self):
        """Yields (rel, fm, body) for every paper record."""
        for pid in self.paper_ids():
            rel = self.paper_index()[pid]
            fm, body = self.doc(rel)
            yield rel, fm, body

    def node_rel(self, kind: str, key: str) -> str:
        if kind == "paper":
            return self.paper_rel(key) or self.kb.paper_rel(key)
        return f"{KIND_DIRS[kind]}/{key}.md"

    def registry(self, kind: str) -> list[dict]:
        return self.read_json(f"registry/{kind}s.json", [])

    def save_registry(self, kind: str, entries: list[dict]) -> bool:
        return self.write_json(f"registry/{kind}s.json", sorted(entries, key=lambda e: e["slug"]))

    def pending(self) -> dict:
        data = self.read_json("registry/pending.json", {}) or {}
        data.setdefault("concepts", {})
        data.setdefault("challenges", {})
        return data

    def save_pending(self, data: dict) -> bool:
        return self.write_json("registry/pending.json", {
            "concepts": dict(sorted(data.get("concepts", {}).items())),
            "challenges": dict(sorted(data.get("challenges", {}).items())),
        })

    # Commit -------------------------------------------------------------------
    def _run_after_commit(self) -> None:
        hooks, self._after_commit = self._after_commit, []
        for fn in hooks:
            fn()

    def changed(self) -> list[str]:
        return sorted(rel for rel, text in self._staged.items() if text != self.read_committed(rel))

    def discard(self) -> None:
        self._after_commit.clear()
        self._staged.clear()
        self._docs.clear()
        self._listing.clear()
        self._paper_index = None

    def spill(self) -> Path:
        """Writes the staged set to .acadus-kb/staging/ with a manifest."""
        staging = self.kb.staging
        if staging.exists():
            shutil.rmtree(staging)
        files = staging / "files"
        deletions = []
        for rel in self.changed():
            text = self._staged[rel]
            if text is None:
                deletions.append(rel)
            else:
                atomic_write(files / rel, text)
        atomic_write(staging / "manifest.json", dump_json({
            "created_at": now_utc(), "write": [r for r in self.changed() if self._staged[r] is not None],
            "delete": deletions,
        }))
        return staging

    def commit(self, validate=None) -> dict:
        """Validates the overlay (if a validator is given) and moves staged
        files into place. Returns {"status", "written", "deleted", "errors"}."""
        changed = self.changed()
        if not changed:
            self._run_after_commit()
            return {"status": "success", "written": [], "deleted": [], "errors": []}
        staging = self.spill()
        if validate is not None:
            errors = validate(self, changed)
            if errors:
                return {"status": "failure", "written": [], "deleted": [], "errors": errors,
                        "staging": str(staging.relative_to(self.kb.root))}
        written, deleted = [], []
        for rel in changed:
            text = self._staged[rel]
            dest = self.kb.path(rel)
            if text is None:
                if dest.exists():
                    dest.unlink()
                deleted.append(rel)
            else:
                src = staging / "files" / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                os.replace(src, dest)
                written.append(rel)
        shutil.rmtree(staging, ignore_errors=True)
        self._staged.clear()
        self._docs.clear()
        self._listing.clear()
        self._paper_index = None
        self._run_after_commit()
        return {"status": "success", "written": written, "deleted": deleted, "errors": []}


class Lock:
    """.acadus-kb/lock, taken by every writing command."""

    def __init__(self, kb: KB, command: str):
        self.path = kb.state / "lock"
        self.command = command
        self.held = False

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        for _ in range(2):
            try:
                fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            except FileExistsError:
                if self._stale():
                    self.path.unlink(missing_ok=True)
                    continue
                info = self._info()
                raise LockBusy(
                    f"another acadus-kb writer holds {self.path} (pid {info.get('pid')}, "
                    f"`{info.get('command')}` since {info.get('at')}); wait for it or remove the lock if it is dead"
                )
            with os.fdopen(fd, "w") as f:
                json.dump({"pid": os.getpid(), "command": self.command, "at": now_utc(), **getattr(self, "extra", {})}, f)
            self.held = True
            return self
        raise KBError(f"could not take {self.path}")

    def _info(self) -> dict:
        try:
            return json.loads(self.path.read_text())
        except (OSError, ValueError):
            return {}

    def _stale(self) -> bool:
        pid = self._info().get("pid")
        if not isinstance(pid, int):
            return True
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        except PermissionError:
            return False
        return False

    def __exit__(self, *exc):
        if self.held:
            self.path.unlink(missing_ok=True)
            self.held = False


class RunLog:
    """.acadus-kb/runs/<timestamp>.json: every model call's cost and usage,
    rejected evidence items, and the run's summary. Saved after every event
    so a crash still leaves a readable log."""

    def __init__(self, kb: KB, command: str):
        self.kb = kb
        stamp = time.strftime("%Y%m%dT%H%M%S", time.gmtime())
        self.path = kb.runs / f"{stamp}-{os.getpid()}.json"
        self.data = {
            "command": command, "started_at": now_utc(), "finished_at": None,
            "claude_version": None, "calls": [], "rejected_items": [], "events": [], "summary": {},
        }

    def _progress(self, record: dict) -> None:
        if os.environ.get("ACADUS_PROGRESS"):
            print(json.dumps(record, ensure_ascii=False, default=str), file=sys.stderr, flush=True)

    def call(self, entry: dict) -> None:
        self.data["calls"].append(entry)
        self._progress({"type": "call", **{k: entry.get(k) for k in ("stage", "label", "ok", "total_cost_usd", "duration_s")}})
        self.save()

    def rejected(self, entry: dict) -> None:
        self.data["rejected_items"].append(entry)

    def event(self, event: str, **fields) -> None:
        self.data["events"].append({"event": event, "at": now_utc(), **fields})
        self._progress({"type": "event", "event": event, **fields})

    def total_cost(self) -> float:
        return round(sum(c.get("total_cost_usd") or 0.0 for c in self.data["calls"]), 6)

    def finish(self, summary: dict) -> None:
        self.data["finished_at"] = now_utc()
        self.data["summary"] = summary
        self.save()

    def save(self) -> None:
        atomic_write(self.path, dump_json(self.data))


def load_run_logs(kb: KB) -> list[dict]:
    out = []
    if kb.runs.exists():
        for p in sorted(kb.runs.glob("*.json")):
            try:
                out.append(json.loads(p.read_text(encoding="utf-8")))
            except ValueError:
                continue
    return out
