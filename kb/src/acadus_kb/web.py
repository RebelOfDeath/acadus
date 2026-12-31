"""`acadus-kb serve web`: the static frontend in assets/web plus a JSON API
over the same library the CLI and the MCP server use. Anything that writes
(add, heal, promote, a retry of failed papers) runs as an `acadus-kb`
subprocess whose progress streams to the page; questions are `claude -p`
runs with this knowledge base's MCP server attached, read-only.

Guards: requests must carry the session token (cookie or header) and a
loopback Host, so other pages open in the browser cannot drive the server."""
from __future__ import annotations

import json
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import uuid
from importlib import resources
from pathlib import Path

from . import __version__
from . import ask as ask_mod
from .ask import ASK_TOOLS, _tool_summary, _user_args, ask_args  # noqa: F401  (ASK_TOOLS, _tool_summary, ask_args: names this module has always had)
from .kb import KBError, Store, load_run_logs
from .upstreams import has_upstreams

UPLOAD_MAX = 80 * 1024 * 1024
TEXT_STATUSES = ("full", "abstract-only", "failed", "pending")
LOOPBACK = {"127.0.0.1", "localhost", "[::1]", "::1"}
STAGE_NAMES = {"intake", "acquire", "card", "resolve", "link", "delta", "synthesize", "index"}


def _web_dir():
    return resources.files("acadus_kb").joinpath("assets/web")


LOGIN_PAGE = """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>acadus-kb</title>
<body style="font:16px/1.5 system-ui;padding:clamp(22px,6vw,48px);max-width:560px;background:#f2efe7;color:#121211">
<h1 style="font:900 44px/1 system-ui;letter-spacing:-.02em;margin:0 0 18px">ACADUS<span style="color:#f2431b">.</span></h1>
<p>This browser has no access token yet. Paste it once; a cookie keeps you signed in for a year.</p>
<form method="get" action="/" style="display:flex;gap:8px;margin:18px 0">
<input name="token" autofocus placeholder="access token" style="flex:1;min-width:0;font:16px ui-monospace,monospace;padding:10px;border:2px solid #121211;background:transparent">
<button style="font:700 14px system-ui;padding:10px 16px;border:0;background:#121211;color:#f2efe7">OPEN</button></form>
<p style="color:#4d4b46;font-size:14px">The token is <code>ACADUS_WEB_TOKEN</code> in the knowledge base's <code>.env</code>,
or the URL that <code>acadus-kb serve web</code> printed at start (<code>docker logs</code> for a container).</p></body>"""


def cookie_name(request) -> str:
    """The session cookie, named per port: browsers share cookies across
    ports on one host, so two servers on 127.0.0.1 would otherwise overwrite
    each other's token. `acadus_token` is still read, for older cookies."""
    port = request.url.port
    return f"acadus_token_{port}" if port else "acadus_token"


NOTES_MAX = 100_000        # the longest notes text any notes route takes
RESERVED_META = ("id", "events", "done", "owner", "kb_id", "kind", "at")      # what a run's own `meta` may not set


def check_meta(meta: dict) -> None:
    bad = [k for k in meta if k in RESERVED_META]
    if bad:
        raise KBError(f"start_run: {', '.join(bad)} cannot be passed as meta; the server sets them")


class Hub:
    """In-memory event logs for jobs and asks; a client replays from the
    start, so reconnecting or opening the page late loses nothing. An item
    is done at a `done`, `result`, or `error` event, or at one with
    `final: true` (a run whose own events include those types before its end)."""

    def __init__(self):
        self.items: dict[str, dict] = {}
        self.lock = threading.Lock()

    def new(self, kind: str, **meta) -> dict:
        item = {**meta, "id": uuid.uuid4().hex[:12], "kind": kind, "events": [], "done": False}
        with self.lock:
            self.items[item["id"]] = item
        return item

    def push(self, item: dict, event: dict) -> None:
        with self.lock:
            item["events"].append(event)
            if event.get("type") in ("done", "result", "error") or event.get("final") is True:
                item["done"] = True


# Read models ----------------------------------------------------------------

def overview(kb, user=None, display: dict | None = None) -> dict:
    """The Today page's numbers. `display` replaces the KB's identity fields
    (root, provider, model, claude) for a server, which neither runs the
    Claude CLI nor shows its own paths."""
    from . import index, personal, query
    from .proposals import open_proposals
    from .heal import card_estimate
    from .providers.claude_cli import ClaudeCLI
    con = index.open_read(kb)
    try:
        kinds = {r[0]: r[1] for r in con.execute("SELECT kind, count(*) FROM nodes GROUP BY kind")}
        reading = personal.for_kb(kb, user).reading_counts(con)
        stubs = con.execute("SELECT count(*) FROM nodes WHERE kind = 'concept' AND status = 'stub'").fetchone()[0]
        open_ch = con.execute("SELECT count(*) FROM nodes WHERE kind = 'challenge' AND status = 'open'").fetchone()[0]
        thin = con.execute("SELECT count(*) FROM nodes WHERE kind = 'paper' AND json_extract(json, '$.extraction.status') "
                           "IN ('abstract-only', 'failed')").fetchone()[0]
    finally:
        con.close()
    store = Store(kb)
    pending = store.read_json("registry/pending.json") or {}
    runs = []
    for r in reversed(load_run_logs(kb)[-12:]):
        s = r.get("summary") or {}
        calls = r.get("calls") or []
        runs.append({"at": r.get("started_at"), "command": r.get("command"), "papers": len(s.get("new_papers") or []),
                     "calls": len(calls), "cost_usd": round(sum(c.get("total_cost_usd") or 0 for c in calls), 4),
                     "duration_s": _duration(r), "rejected_items": len(r.get("rejected_items") or []),
                     "notes": [f"{s.get('status')}: {s.get('reason')}"] if s.get("status") not in (None, "success") else []})
    if display is None:
        cli = ClaudeCLI(kb.config)
        info = {"name": kb.config.get("kb.name") or kb.root.name, "root": os.environ.get("ACADUS_DISPLAY_ROOT") or str(kb.root),
                "version": __version__, "provider": kb.config.get("provider.kind"), "model": kb.config.get("provider.model_card"),
                "claude": (cli.version() or "missing").split(" ")[0], "card_usd": card_estimate(kb)}
    else:
        info = {"name": kb.config.get("kb.name") or kb.root.name, "version": __version__, "card_usd": card_estimate(kb), **display}
    out = {
        "kb": info,
        "counts": {"papers": kinds.get("paper", 0), "unread": reading.get("unread", 0), "reading": reading.get("reading", 0),
                   "concepts": kinds.get("concept", 0) - stubs, "challenges": kinds.get("challenge", 0), "open": open_ch,
                   "contradictions": len(query.contradictions(kb)), "proposals": len(open_proposals(store)),
                   "pending": sum(len(v) for v in pending.values() if isinstance(v, dict)),
                   "attention": thin, "ready": _ready_count(kb, pending)},
        "runs": runs, "busy": None,
    }
    if has_upstreams(kb):
        try:
            out["upstreams"] = upstream_statuses(kb)
        except KBError as e:   # a bad [[upstreams]] entry must not take the whole page down
            out["upstreams"], out["upstreams_error"] = [], str(e)
    from . import extensions
    if exts := extensions.enabled(kb):
        out["extensions"] = [{"name": e.name, "version": e.version, "nav": [{"path": p, "label": w} for p, w in e.nav]}
                             for e in exts]
    return out


def upstream_statuses(kb) -> list[dict]:
    """The subscribed upstreams for the layer filter and the pull button: name,
    source, whether and when each was pulled, and whether access was lost."""
    from . import upstreams
    return [{k: st[k] for k in ("name", "source", "pulled", "pulled_at", "checked_at", "head", "stale", "stale_since",
                                "stale_reason", "last_error", "papers", "concepts", "hosted")}
            for st in upstreams.statuses(kb)]


def _ready_count(kb, pending: dict) -> int:
    n = int(kb.config.get("promotion.min_papers") or 2)
    return sum(1 for bucket in ("concepts", "challenges") for e in (pending.get(bucket) or {}).values()
               if len({p.get("text_hash") or p.get("paper_id") for p in e.get("papers") or []}) >= n)


def _duration(r: dict) -> int | None:
    from datetime import datetime
    try:
        a, b = (datetime.fromisoformat(r[k].replace("Z", "+00:00")) for k in ("started_at", "finished_at"))
        return int((b - a).total_seconds())
    except (KeyError, TypeError, ValueError, AttributeError):
        return None


def nodes(kb) -> list[dict]:
    from . import index
    con = index.open_read(kb)
    try:
        out = [dict(r) for r in con.execute("SELECT id, kind, label, status, year FROM nodes WHERE status IS NULL OR status != 'stub'")]
        out += [{"id": r[0], "kind": "claim", "label": r[1], "status": None, "year": None}
                for r in con.execute("SELECT id, text FROM claims WHERE superseded = 0 OR superseded IS NULL")]
        return out
    finally:
        con.close()


def _visible_nodes(env, rows: list[dict]) -> list[dict]:
    """A layer's nodes without the kinds of extensions this KB does not enable (`layered.hidden_kinds`)."""
    from . import layered
    hidden = layered.hidden_kinds(env.kb)
    return [n for n in rows if n["kind"] not in hidden] if hidden else rows


def _local_papers(kb, status: str | None, text: str | None, user) -> list[dict]:
    from . import index, personal
    state = personal.for_kb(kb, user)
    con = index.open_read(kb)
    try:
        rows = [json.loads(r[0]) for r in con.execute("SELECT json FROM nodes WHERE kind = 'paper'")]
    finally:
        con.close()
    out = []
    for fm in rows:
        reading = state.reading_for(fm) or {"status": "unread", "added_at": ""}
        ex = fm.get("extraction") or {}
        if status and reading.get("status") != status:
            continue
        if text and (ex.get("status") or "pending") != text and not (text == "attention" and ex.get("status") in ("abstract-only", "failed")):
            continue
        out.append({"id": fm["paper_id"], "title": fm.get("title"), "authors": fm.get("authors") or [], "year": fm.get("year"),
                    "venue": fm.get("venue") or "", "reading": reading, "concepts": [c["slug"] for c in fm.get("concepts") or []],
                    "extraction": {"status": ex.get("status") or "pending", "source": ex.get("text_source")},
                    "claims": len(fm.get("claims") or []), "delta": (fm.get("delta") or {}).get("headline")})
    return out


def papers(kb, status: str | None, sort: str, text: str | None = None, user=None, layer: str | None = None) -> list[dict]:
    """The Papers view's rows. With upstreams each row carries its `layer`
    (and `also_in` when another layer holds the same work); `layer` limits
    the rows to one layer, or to `all` of them (the default)."""
    if has_upstreams(kb):
        from . import layered
        out, _ = layered.paper_rows(kb, status, text, user, layer=layer)
    else:
        out = _local_papers(kb, status, text, user)
    keys = {"added": lambda p: (p["reading"].get("added_at") or "", p["id"]), "year": lambda p: (p["year"] or 0, p["title"] or ""),
            "title": lambda p: (p["title"] or "").lower()}
    return sorted(out, key=keys.get(sort, keys["added"]), reverse=sort in ("added", "year"))


def concepts(kb) -> dict:
    from . import index
    store = Store(kb)
    con = index.open_read(kb)
    try:
        counts = {r[0]: json.loads(r[1]).get("paper_count", 0) for r in con.execute("SELECT id, json FROM nodes WHERE kind = 'concept'")}
    finally:
        con.close()
    reg = [{"slug": e["slug"], "label": e["label"], "aliases": e.get("aliases") or [], "parents": e.get("parents") or [],
            "paper_count": counts.get(e["slug"], 0), "root": bool(e.get("root")), "definition": e.get("definition") or ""}
           for e in store.registry("concept") if not e.get("merged_into")]
    return {"concepts": reg, "pending": pending_rows(kb, store), "min_papers": int(kb.config.get("promotion.min_papers") or 2)}


def pending_rows(kb, store) -> list[dict]:
    """Every pending candidate with its distinct paper count and what keeps
    it from promoting. `ready` rows have enough papers and are blocked only
    by something completion or a review can fix."""
    from .proposals import open_proposals
    from .resolve import Vocabulary
    vocab = Vocabulary(store, kb.config)
    reviews = {(p["patch"].get("pending_key")): p["id"] for p in open_proposals(store) if p["kind"] == "promote-challenge"}
    out = []
    for bucket, kind in (("concepts", "concept"), ("challenges", "challenge")):
        for key, e in vocab.pending[bucket].items():
            pids = list(dict.fromkeys(p["paper_id"] for p in e.get("papers") or []))
            n = vocab.distinct_papers(e)
            out.append({"kind": kind, "key": key, "label": e.get("label") or key, "papers": pids, "distinct": n,
                        "ready": n >= vocab.min_papers, "blockers": vocab.blockers(kind, e),
                        "definition": e.get("definition") or "", "near_miss": e.get("near_miss"),
                        "possible_alias_of": e.get("possible_alias_of"),
                        "review": reviews.get(key) if kind == "challenge" else None, "first_seen": e.get("first_seen"),
                        "tried": bool(e.get("completion"))})
    out.sort(key=lambda p: (not p["ready"], -p["distinct"], p["label"].lower()))
    return out


def source_info(kb, pid: str) -> dict:
    from .acquire import load_attempts
    from .heal import card_estimate
    store = Store(kb)
    rel = store.paper_rel(pid)
    if rel is None:
        raise KBError(f"no paper {pid!r}")
    fm, _ = store.doc(rel)
    ex = fm.get("extraction") or {}
    return {"paper_id": pid, "status": ex.get("status"), "source": ex.get("text_source"),
            "human_reviewed": bool(fm.get("human_reviewed")), "ids": fm.get("source_ids") or {},
            "log": load_attempts(kb, pid), "estimate_usd": card_estimate(kb)}


def proposals(kb) -> dict:
    """Open and recently decided proposals. A contribution also gets
    `contribution`: what approving it would do (contributions.preview)."""
    from .proposals import CONTRIBUTION_KINDS, open_proposals, resolved_proposals
    store = Store(kb)
    resolved = sorted(resolved_proposals(store), key=lambda p: (p.get("decision") or {}).get("at") or "", reverse=True)
    pending = sorted(open_proposals(store), key=lambda p: p.get("created_at") or "")
    for p in pending:
        if p.get("kind") in CONTRIBUTION_KINDS:
            from .contributions import preview
            try:
                p["contribution"] = preview(kb, p)
            except (KBError, KeyError, TypeError, ValueError) as e:
                p["contribution"] = {"error": str(e)[:200]}
    return {"open": pending, "resolved": resolved[:50]}


# Jobs: `acadus-kb add` as a subprocess ------------------------------------------

def _cli_args(kb) -> list[str]:
    return [sys.executable, "-m", "acadus_kb", "--kb", str(kb.root)]


def start_add(kb, hub: Hub, items: list[dict], decisions: dict | None = None, user=None) -> dict:
    args = []
    for it in items:
        if it.get("path"):
            p = (kb.root / it["path"]).resolve()
            if kb.root.resolve() / "inbox" not in p.parents or not p.is_file():
                raise KBError(f"not a staged inbox file: {it['path']}")
            args.append(str(p))
        elif it.get("label"):
            args.append(it["label"])
    if not args:
        raise KBError("nothing to add")
    # The page asked about every likely duplicate in the plan step, so the
    # subprocess must not stop to ask again.
    extra = ["--on-duplicate", "add", *_user_args(kb, user)]
    if decisions:
        extra = ["--decisions", json.dumps({str(k): str(v) for k, v in decisions.items()})] + extra
    return start_job(kb, hub, ["add", *args, *extra], f"acadus-kb add {len(args)} item{'s' if len(args) != 1 else ''}",
                     items=len(items))


def start_pull(kb, hub: Hub, name: str | None = None) -> dict:
    """`acadus-kb pull [NAME]` as a job: the mirrors refresh, and the page learns what changed."""
    from . import upstreams
    if name:
        upstreams.get_upstream(kb, name)
    return start_job(kb, hub, ["pull", *([name] if name else [])], f"acadus-kb pull{' ' + name if name else ''}")


def start_copy(kb, hub: Hub, ref: str, user=None) -> dict:
    """`acadus-kb copy UPSTREAM:ID` as a job (a card from the upstream costs nothing; the stages after it may make light calls)."""
    from .mirrorcards import parse_ref
    layer, pid = parse_ref(kb, ref)
    return start_job(kb, hub, ["copy", f"{layer}:{pid}", *_user_args(kb, user)], f"acadus-kb copy {layer}:{pid}",
                     upstream=layer, paper_id=pid)


def copy_plan(kb, ref: str) -> dict:
    """What copying would do, for the confirm step: is the card available from the upstream, is the paper already here."""
    from .mirrorcards import copy_paper
    res = copy_paper(kb, ref, plan=True, offline=True)
    p = res.get("plan") or {}
    return {"status": res.get("status"), "reason": res.get("reason"), "paper_id": res.get("paper_id"),
            "upstream": res.get("upstream") or res.get("layer"), "upstream_id": res.get("upstream_id"),
            "card_from_upstream": res.get("card_from_upstream"), "card_note": res.get("card_note"),
            "est_usd": p.get("estimated_cost_usd"), "near_hits": p.get("near_hits") or []}


def start_job(kb, hub: Hub, argv: list[str], title: str, **meta) -> dict:
    """Runs `acadus-kb <argv>` and streams its stage events and model calls;
    the final event carries the command's JSON summary."""
    job = hub.new("job", **meta)

    def run():
        started = time.time()
        env = {**os.environ, "ACADUS_PROGRESS": "1"}
        hub.push(job, {"type": "log", "text": title})
        try:
            proc = subprocess.Popen(_cli_args(kb) + argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    text=True, env=env, cwd=str(kb.root), stdin=subprocess.DEVNULL)
        except OSError as e:
            hub.push(job, {"type": "error", "text": str(e)})
            return
        out_lines: list[str] = []
        reader = threading.Thread(target=lambda: out_lines.extend(proc.stdout), daemon=True)
        reader.start()
        for line in proc.stderr:
            ev = _progress_event(line)
            if ev:
                hub.push(job, ev)
        proc.wait()
        reader.join(timeout=5)
        summary = {}
        for line in reversed(out_lines):
            try:
                summary = json.loads(line)
                break
            except ValueError:
                continue
        created = [p for p in summary.get("new_papers") or [] if Store(kb).paper_rel(p)]
        heads = {}
        for pid in created:
            try:
                fm, _ = Store(kb).doc(Store(kb).paper_rel(pid))
                heads[pid] = {"title": fm.get("title"), "delta": (fm.get("delta") or {}).get("headline")}
            except (TypeError, ValueError, KeyError, FileNotFoundError):
                heads[pid] = {"title": pid, "delta": None}
        run_log = {}
        if summary.get("run_log"):
            try:
                run_log = json.loads((kb.root / summary["run_log"]).read_text(encoding="utf-8"))
            except (OSError, ValueError):
                pass
        hub.push(job, {"type": "done", "run": {
            "status": summary.get("status", "failure" if proc.returncode else "success"), "reason": summary.get("reason"),
            "papers": len(created), "calls": len(run_log.get("calls") or []), "cost_usd": summary.get("cost_usd") or 0.0,
            "duration_s": int(time.time() - started), "rejected_items": len(run_log.get("rejected_items") or []),
            "created": created, "papers_info": heads, "summary": _small(summary)}})

    threading.Thread(target=run, daemon=True).start()
    return job


def _small(summary: dict) -> dict:
    keep = ("paper_id", "text", "carded", "attempts", "duplicate_of", "merged_into", "promoted", "review_proposals",
            "complete", "proposals", "reason", "upstreams", "pruned", "upstream", "upstream_id", "card_from_upstream",
            "card_note", "mappings")
    out = {k: summary[k] for k in keep if k in summary}
    cache = (summary.get("card") or {}).get("cache")
    if isinstance(cache, dict):
        out["cache"] = {"reused": len(cache.get("reused") or []), "retained": len(cache.get("retained") or []),
                        "deferred": len(cache.get("deferred") or []), "saved_usd": cache.get("saved_usd") or 0.0,
                        "warnings": cache.get("warnings") or []}
    return out


def _uploads(kb) -> Path:
    d = kb.state / "uploads"
    d.mkdir(parents=True, exist_ok=True)
    return d


def start_heal(kb, hub: Hub, body: dict) -> dict:
    pid = str(body.get("paper_id") or "")
    if Store(kb).paper_rel(pid) is None:
        raise KBError(f"no paper {pid!r}")
    action, value = body.get("action") or "retry", str(body.get("value") or "").strip()
    argv = ["heal", pid]
    if action in ("doi", "arxiv", "url"):
        if not value:
            raise KBError(f"no {action} given")
        argv += [f"--{action}", value]
    elif action == "text":
        f = _uploads(kb) / f"{pid}-{uuid.uuid4().hex[:6]}.txt"
        f.write_text(value, encoding="utf-8")
        argv += ["--text", str(f)]
    elif action == "pdf":
        p = (_uploads(kb) / Path(value).name).resolve()
        if not p.is_file() or p.suffix.lower() != ".pdf":
            raise KBError("upload the PDF first")
        argv += ["--pdf", str(p)]
    elif action != "retry":
        raise KBError(f"unknown heal action {action!r}")
    return start_job(kb, hub, argv, f"acadus-kb heal {pid} ({action})", paper_id=pid)


def plan_duplicates(kb, items: list[dict]) -> list[dict]:
    """For the Drop page: each staged item with the papers it may duplicate,
    keyed by the origin `add` will see, so a decision made on the page
    reaches the right candidate."""
    from .intake import check_duplicates
    from .net import Net
    from .sources import candidates_from_arguments
    found = []
    for i, it in enumerate(items):
        arg = str((kb.root / it["path"]).resolve()) if it.get("path") else it.get("label")
        if not arg:
            continue
        try:
            found += [(i, c) for c in candidates_from_arguments([arg])]
        except ValueError:
            continue
    out = []
    # One call for the whole page, so the metadata lookups go out together.
    checked = check_duplicates(kb, Store(kb), [c for _, c in found], Net(kb.config))
    for (i, _), c in zip(found, checked):
        matches = [m for m in c["matches"] if m["paper_id"] != c["merges_into"]]
        if c["merges_into"] or matches:
            out.append({"item": i, "origin": c["origin"], "title": c["title"], "merges_into": c["merges_into"],
                        "merge_reason": c["merge_reason"], "matches": matches})
    return out


def _progress_event(line: str) -> dict | None:
    line = line.strip()
    if not line.startswith("{"):
        return {"type": "log", "text": line[:300]} if line else None
    try:
        rec = json.loads(line)
    except ValueError:
        return {"type": "log", "text": line[:300]}
    if rec.get("type") == "event" and rec.get("event") == "stage" and rec.get("stage") in STAGE_NAMES:
        return {"type": "stage", "item": "*", "stage": rec["stage"], "state": "running" if rec.get("state") == "start" else "done"}
    if rec.get("type") == "call":
        cost = rec.get("total_cost_usd")
        text = f"{rec.get('label')}: {'ok' if rec.get('ok') else 'failed'}"
        if isinstance(cost, (int, float)):
            text += f", ${cost:.3f}"
        if rec.get("duration_s"):
            text += f", {rec['duration_s']} s"
        return {"type": "log", "text": text}
    if rec.get("type") == "event":
        extra = {k: v for k, v in rec.items() if k not in ("type", "event")}
        return {"type": "log", "text": f"{rec['event']} {json.dumps(extra, ensure_ascii=False)[:200]}"}
    return None


# Ask: the engine (claude -p or the harness) lives in ask.py --------------------------

def start_ask(kb, hub: Hub, question: str, about: str | None, user=None, layer: str | None = None) -> dict:
    from .upstreams import select_layers
    question = question.strip()
    if not question:
        raise KBError("empty question")
    plan = ask_mod.prepare(kb)  # a configuration problem is an error here, before any work
    layers = tuple(select_layers(kb, layer).names) if layer else ()
    item = hub.new("ask", question=question, about=about)
    full = ask_mod.scoped_question(kb, question, about, user)

    def run():
        try:
            out = ask_mod.run(kb, plan, full, user, lambda ev: hub.push(item, ev), layers=layers)
        except Exception as e:  # the page must always get an end event
            hub.push(item, {"type": "error", "text": f"{type(e).__name__}: {e}"})
            return
        if out is not None:
            _save_ask(kb, {"question": question, "about": about, "asked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                           "answer": out["answer"], "tools": out["tools"], "result": out["result"]})

    threading.Thread(target=run, daemon=True).start()
    return item


def _asks_dir(kb) -> Path:
    return kb.root / ".acadus-kb" / "asks"


def _save_ask(kb, record: dict) -> None:
    d = _asks_dir(kb)
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{time.strftime('%Y%m%dT%H%M%S', time.gmtime())}-{uuid.uuid4().hex[:6]}.json").write_text(
        json.dumps(record, ensure_ascii=False, indent=1), encoding="utf-8")


def asks(kb) -> list[dict]:
    d = _asks_dir(kb)
    out = []
    for p in sorted(d.glob("*.json"), reverse=True)[:40] if d.exists() else []:
        try:
            r = json.loads(p.read_text(encoding="utf-8"))
            out.append({"question": r["question"], "asked_at": r["asked_at"], "result": r.get("result") or {"cost_usd": 0},
                        "answer": r.get("answer"), "tools": r.get("tools") or [], "about": r.get("about")})
        except (OSError, ValueError, KeyError):
            continue
    return out


# The routes ------------------------------------------------------------------------------
#
# One table serves two front ends. `build_app` below is `acadus-kb serve web`
# for one local KB, behind the access token and the loopback-Host guard. The
# org server (server/kbweb.py) mounts the same table under /kb/<slug>/, opens
# the KB per request with the acting person's overlay, gives every route a
# minimum role, and runs jobs and Ask its own way. A route function is
# `fn(env, request, body)`; `env` carries the KB, the person acting
# (`env.who(request)`), and how runs start.

class LocalEnv:
    """`serve web`'s environment: one KB, jobs as plain `acadus-kb`
    subprocesses, Ask as `ask.run` in a thread, history in .acadus-kb/asks/."""

    def __init__(self, kb, hub: Hub, user=None):
        self.kb = kb
        self.hub = hub
        self.user = user

    def who(self, request):
        return self.user(request) if callable(self.user) else self.user

    def start_add(self, request, items, decisions):
        return {"id": start_add(self.kb, self.hub, items, decisions, user=self.who(request))["id"]}

    def start_heal(self, request, body):
        return {"id": start_heal(self.kb, self.hub, body)["id"]}

    def start_promote(self, request, kind, key):
        argv = ["promote"] + (["--kind", kind, "--key", key] if key else [])
        return {"id": start_job(self.kb, self.hub, argv, "acadus-kb " + " ".join(argv))["id"]}

    def start_retry_failed(self, request):
        return {"id": start_job(self.kb, self.hub, ["sync", "--retry-failed"], "acadus-kb sync --retry-failed")["id"]}

    def start_ask(self, request, question, about, layer=None):
        return {"id": start_ask(self.kb, self.hub, question, about, user=self.who(request), layer=layer)["id"]}

    def start_pull(self, request, name):
        return {"id": start_pull(self.kb, self.hub, name)["id"]}

    def start_copy(self, request, ref):
        return {"id": start_copy(self.kb, self.hub, ref, user=self.who(request))["id"]}

    def asks(self, request):
        return asks(self.kb)

    def contribute_extension(self, request, extension, kind, ref, to, plan=False) -> dict:
        """An extension's contribution (`contribute.contribute_extension`) for the person acting."""
        from .contribute import contribute_extension
        return contribute_extension(self.kb, extension, kind, ref, to, plan=plan, user=self.who(request))

    def start_run(self, request, kind: str, run, **meta) -> dict:
        """Runs `run(emit)` in a background thread and streams the events it emits, as Ask is streamed (the page
        reads `/api/stream/<id>`). For an extension's routes: the run must end with an event that has `final: true`
        (or `done`, `result`, `error`); a run that raises ends with an `error` event."""
        check_meta(meta)
        item = self.hub.new(kind, **meta)
        return {"id": _spawn(self.hub, item, run)}

    def wrote(self, request, message: str, **audit) -> None:
        """Called after an in-process write. Nothing to do locally; the org server commits the change."""


def _spawn(hub: Hub, item: dict, run, after=None) -> str:
    def go():
        try:
            run(lambda ev: hub.push(item, ev))
        except Exception as e:  # the page must always get an end event
            hub.push(item, {"type": "error", "text": f"{type(e).__name__}: {e}"})
        finally:
            if after:
                after()

    threading.Thread(target=go, daemon=True).start()
    return item["id"]


class WebRoute:
    """One route of the table. `kind`: `json` (fn(env, request, body)),
    `upload` (fn(env, request, form)), `stream`, `page`, `static`, `health`.

    An extension declares its routes with a `path` relative to
    `/api/x/<extension>` and the `role` the org server requires on the KB
    (`reader`, `contributor`, `maintainer`, or `owner`); a route without a
    role is refused there. `ext` is set on the routes `ext_routes` returns,
    whose paths are absolute."""

    def __init__(self, path: str, kind: str = "json", fn=None, method: str = "GET", role: str | None = None):
        self.path, self.kind, self.fn, self.method, self.role = path, kind, fn, method, role
        self.ext: str | None = None


def _q(r, k, d=None):
    return r.query_params.get(k) or d


def upload_inbox(env, request, form) -> dict:
    kb = env.kb
    up = form.get("file")
    if up is None or not getattr(up, "filename", None):
        raise KBError("no file")
    name = re.sub(r"[^A-Za-z0-9._ -]+", "_", Path(up.filename).name).strip() or "upload.pdf"
    if not name.lower().endswith((".pdf", ".bib")):
        raise KBError("only .pdf and .bib files")
    dest = kb.root / "inbox" / name
    stem, n = dest.stem, 1
    while dest.exists():
        dest = dest.with_name(f"{stem}-{n}{dest.suffix}")
        n += 1
    data = up.file.read(UPLOAD_MAX + 1)
    if len(data) > UPLOAD_MAX:
        raise KBError("file too large")
    dest.write_bytes(data)
    return {"kind": dest.suffix[1:].lower(), "label": dest.name, "title": dest.stem.replace("_", " "), "size": len(data),
            "path": f"inbox/{dest.name}"}


def upload_heal_pdf(env, request, form) -> dict:
    up = form.get("file")
    if up is None or not str(getattr(up, "filename", "")).lower().endswith(".pdf"):
        raise KBError("only a .pdf file")
    data = up.file.read(UPLOAD_MAX + 1)
    if len(data) > UPLOAD_MAX:
        raise KBError("file too large")
    name = f"{uuid.uuid4().hex[:10]}.pdf"
    (_uploads(env.kb) / name).write_bytes(data)
    return {"path": name, "size": len(data)}


def promote_args(body: dict) -> tuple[str | None, str | None]:
    if body.get("key"):
        if body.get("kind") not in ("concept", "challenge"):
            raise KBError("kind must be concept or challenge")
        return body["kind"], str(body["key"])
    return None, None


def unstage(env, request, body) -> dict:
    kb = env.kb
    p = (kb.root / str(body.get("path") or "")).resolve()
    if kb.root.resolve() / "inbox" in p.parents and p.is_file():
        p.unlink()
    return {"status": "success"}


def _item_origins(kb, items: list[dict]) -> dict[str, int]:
    """The origin `add` will see for each staged item (the resolved path of a
    file, the normalized id of a DOI or arXiv label), mapped to its position."""
    from .sources import classify_argument
    out = {}
    for i, it in enumerate(items):
        arg = str((kb.root / it["path"]).resolve()) if it.get("path") else it.get("label")
        try:
            out[classify_argument(arg)[1]] = i
        except (ValueError, TypeError):
            continue
    return out


def plan_near_hits(kb, hits: list[dict], items: list[dict]) -> list[dict]:
    """The plan's near hits for the Drop page: each keyed by the origin that a
    choice (`near:<origin>` in the add decisions) refers to, with the staged
    item it belongs to. Hits of papers already in the knowledge base are not
    part of a drop."""
    origins = _item_origins(kb, items)
    out = []
    for h in hits:
        origin = h.get("origin")
        if origin is None:
            continue
        if Path(origin).exists():
            origin = str(Path(origin).resolve())
        if origin in origins:
            out.append({**h, "origin": origin, "item": origins[origin]})
    return out


def plan(env, request, body) -> dict:
    from .pipeline import sync
    from .sources import candidates_from_arguments
    kb = env.kb
    items = body.get("items") or []
    ids = [i["label"] for i in items if not i.get("path") and i.get("label")]
    cands = candidates_from_arguments(ids) if ids else []
    res = sync(kb, plan=True, extra_candidates=cands, include_sources=True)
    p = res.get("plan") or {}
    return {"duplicates": plan_duplicates(kb, items), "papers": p.get("intake", 0), "calls": {"card": p.get("cards_planned", 0), "light": 1 if p.get("intake") else 0,
            "synth": p.get("synth_stale", 0), "delta": p.get("intake", 0)}, "model": kb.config.get("provider.model_card"),
            "est_usd": round((p.get("estimated_cost_usd") or 0) * 1.25, 2), "est_s": 30 + 45 * max(1, p.get("intake", 0)),
            "near_hits": plan_near_hits(kb, p.get("near_hits") or [], items), "cache_warnings": p.get("cache_warnings") or []}


def near_hits(env, request, body) -> dict:
    from .reuse import near_hits_for
    return near_hits_for(env.kb, request.path_params["id"], user=env.who(request))


def decide_near(env, request, body) -> dict:
    from .reuse import decide_near as decide_hit
    return decide_hit(env.kb, request.path_params["id"], str(body.get("key") or ""), str(body.get("choice") or ""),
                      user=env.who(request), note=body.get("note"))


def decide(env, request, body) -> dict:
    from .apply import approve, reject
    pid, outcome = request.path_params["id"], request.path_params["outcome"]
    if outcome == "approve":
        return approve(env.kb, pid, body.get("note"), user=env.who(request), choice=body.get("choice"))
    return reject(env.kb, pid, body.get("note"))


def _layer(r):
    """The `layer` a request names, or None."""
    return _q(r, "layer")


def _view_layer(r):
    """The layer of a view that shows one KB's graph at a time (neighbors,
    challenges, contradictions, timelines): the one asked for, else this KB."""
    return _layer(r) or "local"


def _one_kb(env, r):
    """The KB a view of one layer reads: this one, or an upstream's mirror
    (`all` and nothing mean this one; those views have no merged form)."""
    from . import upstreams
    name = _layer(r)
    return env.kb if name in (None, "", "local", "all") else upstreams.layer_kb(env.kb, name)


def _get_record(env, r):
    from . import layered
    res = layered.get(env.kb, r.path_params["id"], user=env.who(r), layer=_layer(r))
    return {k: v for k, v in res.items() if k != "markdown"}


def _copy(env, r, b):
    ref = str(b.get("ref") or "")
    return copy_plan(env.kb, ref) if b.get("plan") else env.start_copy(r, ref)


def _routes() -> list[WebRoute]:
    from . import layered
    from .queue import reading_queue
    R = WebRoute
    return [
        R("/", "page"),
        R("/healthz", "health"),
        R("/api/overview", fn=lambda e, r, b: overview(e.kb, user=e.who(r))),
        R("/api/nodes", fn=lambda e, r, b: _visible_nodes(e, nodes(_one_kb(e, r)))),
        R("/api/papers", fn=lambda e, r, b: papers(e.kb, _q(r, "status"), _q(r, "sort", "added"), _q(r, "text"), user=e.who(r),
                                                   layer=_layer(r))),
        R("/api/source/{id:path}", fn=lambda e, r, b: source_info(_one_kb(e, r), r.path_params["id"])),
        R("/api/search", fn=lambda e, r, b: layered.search(e.kb, _q(r, "q", ""), kind=_q(r, "kind"), limit=int(_q(r, "limit", 20)),
                                                           layer=_layer(r))),
        R("/api/get/{id:path}", fn=lambda e, r, b: _get_record(e, r)),
        R("/api/neighbors/{id:path}", fn=lambda e, r, b: layered.neighbors(e.kb, r.path_params["id"], relation=_q(r, "relation"),
                                                                             direction=_q(r, "direction", "both"),
                                                                             depth=int(_q(r, "depth", 1)), layer=_view_layer(r))),
        R("/api/concepts", fn=lambda e, r, b: concepts(_one_kb(e, r))),
        R("/api/challenges", fn=lambda e, r, b: layered.challenges(e.kb, status=_q(r, "status"), about=_q(r, "about"),
                                                                   layer=_view_layer(r))),
        R("/api/contradictions", fn=lambda e, r, b: layered.contradictions(e.kb, about=_q(r, "about"), layer=_view_layer(r))),
        R("/api/timeline/{target:path}", fn=lambda e, r, b: layered.timeline(e.kb, r.path_params["target"], layer=_view_layer(r))),
        R("/api/queue", fn=lambda e, r, b: reading_queue(e.kb, n=int(_q(r, "n", 20)), user=e.who(r), layer=_layer(r))),
        R("/api/upstreams", fn=lambda e, r, b: {"upstreams": upstream_statuses(e.kb) if has_upstreams(e.kb) else []}),
        R("/api/pull", fn=lambda e, r, b: e.start_pull(r, b.get("name")), method="POST"),
        R("/api/copy", fn=_copy, method="POST"),
        R("/api/proposals", fn=lambda e, r, b: proposals(e.kb)),
        R("/api/proposals/{id}/{outcome:str}", fn=decide, method="POST"),
        R("/api/near-hits/{id:path}", fn=near_hits),
        R("/api/near-hits/{id:path}", fn=decide_near, method="POST"),
        R("/api/mark", fn=lambda e, r, b: layered.mark(e.kb, b["paper_id"], b["status"], user=e.who(r), layer=b.get("layer")),
          method="POST"),
        R("/api/inbox", "upload", upload_inbox, method="POST"),
        R("/api/unstage", fn=unstage, method="POST"),
        R("/api/plan", fn=plan, method="POST"),
        R("/api/jobs", fn=lambda e, r, b: e.start_add(r, b.get("items") or [], b.get("decisions")), method="POST"),
        R("/api/heal", fn=lambda e, r, b: e.start_heal(r, b), method="POST"),
        R("/api/heal-upload", "upload", upload_heal_pdf, method="POST"),
        R("/api/retry-failed", fn=lambda e, r, b: e.start_retry_failed(r), method="POST"),
        R("/api/promote", fn=lambda e, r, b: e.start_promote(r, *promote_args(b)), method="POST"),
        R("/api/ask", fn=lambda e, r, b: e.start_ask(r, b.get("question") or "", b.get("about"), b.get("layer")), method="POST"),
        R("/api/asks", fn=lambda e, r, b: e.asks(r)),
        R("/api/stream/{id}", "stream"),
        R("/{name}", "static"),
    ]


ROUTES = _routes()


# Extensions ---------------------------------------------------------------------------------

def ext_routes(ext) -> list[WebRoute]:
    """An extension's routes with their paths made absolute: `/api/x/<name><path>`."""
    out = []
    for r in ext.web_routes:
        wr = WebRoute(f"/api/x/{ext.name}{r.path}", r.kind, r.fn, r.method, r.role)
        wr.ext = ext.name
        out.append(wr)
    return out


def ext_asset(ext, name: str):
    """A file of the extension's `web_assets_package` by name, or None. The name is checked as `read_asset`
    checks one, so nothing a request sends becomes a path."""
    if not ext.web_assets_package or not re.fullmatch(r"[a-z0-9_.-]+\.(js|css|woff2|svg|png)", name):
        return None
    try:
        f = resources.files(ext.web_assets_package).joinpath(name)
        return f if f.is_file() else None
    except Exception:   # importing the package may run any code
        return None


def index_html(exts) -> str:
    """The page, with each enabled extension's scripts loaded after api.js and before app.js: they call
    `AcadusExt.register`, which api.js defines and app.js drains before its first render. Without
    extensions the page is the packaged file, byte for byte."""
    html = _web_dir().joinpath("index.html").read_text(encoding="utf-8")
    tags = "".join(f'  <script src="x/{e.name}/{f}"></script>\n' for e in exts for f in e.web_scripts)
    return html.replace('  <script src="app.js">', tags + '  <script src="app.js">', 1) if tags else html


def read_asset(name: str):
    """A static asset of the web UI by file name, or None. Names are checked
    against a pattern, so nothing a request sends becomes a path."""
    if not re.fullmatch(r"[a-z0-9_.-]+\.(js|css|woff2|svg|png|webmanifest)", name):
        return None
    f = _web_dir().joinpath(name)
    return f if f.is_file() else None


def sse_events(request, item: dict):
    """The SSE generator for a Hub item: every event from the start, then
    `end` once the item is done."""
    async def gen():
        import anyio
        i = 0
        while True:
            while i < len(item["events"]):
                yield {"data": json.dumps(item["events"][i], ensure_ascii=False, default=str)}
                i += 1
            if item["done"] and i >= len(item["events"]):
                yield {"event": "end", "data": "{}"}
                return
            if await request.is_disconnected():
                return
            await anyio.sleep(0.25)
    return gen()


# The local app -----------------------------------------------------------------------------

def build_app(kb, token: str, user=None):
    """`user` is the person whose reading state and notes a shared KB shows
    and changes: an email, or a function of the request that returns one (a
    server resolves it from its login). A personal KB ignores it."""
    from sse_starlette.sse import EventSourceResponse
    from starlette.applications import Starlette
    from starlette.requests import Request
    from starlette.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
    from starlette.routing import Route

    from . import extensions
    hub = Hub()
    env = LocalEnv(kb, hub, user)

    def authed(request: Request) -> bool:
        host = (request.headers.get("host") or "").rsplit(":", 1)[0]
        if host not in LOOPBACK:
            return False
        # Any one credential that matches is enough: a stale cookie from another
        # knowledge base must not hide a valid header, or the other way round.
        supplied = [request.cookies.get(cookie_name(request)), request.cookies.get("acadus_token"),
                    request.headers.get("x-acadus-token")]
        return any(s and secrets.compare_digest(s, token) for s in supplied)

    # Only the extensions this KB enables when the server starts get routes, so a KB that enables nothing has exactly
    # `ROUTES`. `live` then follows the config for those: an extension disabled while the server runs answers 404 and
    # loads no script; one enabled meanwhile has no routes until the server restarts, so it is not loaded either.
    have = extensions.enabled(kb)
    mounted = {e.name for e in have}
    stamp = [None]

    def live() -> None:
        """Reads `acadus-kb.toml` again when it changed since the last request, but only for a KB that enabled an
        extension at start (a plain KB's config is read once, as ever). The routes are mounted at start: disabling an
        extension while `serve web` runs stops its routes and its script at once, and enabling one needs a restart."""
        if not mounted:
            return
        from .config import CONFIG_NAME, Config
        path = kb.root / CONFIG_NAME
        try:
            m = path.stat().st_mtime_ns
        except OSError:
            return
        if stamp[0] is None:
            stamp[0] = m
        elif m != stamp[0]:
            stamp[0] = m
            kb.config = Config.load(path)

    def api(fn, ext=None):
        async def handler(request: Request):
            if not authed(request):
                return JSONResponse({"error": "unauthorized"}, status_code=401)
            if ext is None:         # a core route answers exactly as it always did
                live()          # a KB that enabled an extension at start sees a disable at once (nothing happens for a plain KB)
                try:
                    body = await request.json() if request.method == "POST" and \
                        request.headers.get("content-type", "").startswith("application/json") else {}
                    import anyio
                    res = await anyio.to_thread.run_sync(lambda: fn(env, request, body))
                    return res if isinstance(res, Response) else JSONResponse(res)
                except KBError as e:
                    return JSONResponse({"error": str(e)}, status_code=400)
            live()
            if ext not in {e.name for e in extensions.enabled(kb)}:
                return PlainTextResponse("Not Found", status_code=404)
            try:
                body = {}
                if request.method in ("POST", "PUT", "PATCH", "DELETE") and \
                        request.headers.get("content-type", "").startswith("application/json"):
                    try:
                        body = await request.json() if await request.body() else {}
                    except ValueError:
                        return JSONResponse({"error": "the body is not valid JSON"}, status_code=400)
                    if not isinstance(body, dict):
                        return JSONResponse({"error": "the body must be a JSON object"}, status_code=400)
                import anyio
                res = await anyio.to_thread.run_sync(lambda: fn(env, request, body))
                return res if isinstance(res, Response) else JSONResponse(res)
            except KBError as e:
                return JSONResponse({"error": str(e)}, status_code=400)
            except (KeyError, TypeError, ValueError) as e:     # a body missing a field, as the org server answers
                return JSONResponse({"error": f"bad request: {type(e).__name__}: {e}"}, status_code=400)
        return handler

    def upload(fn, ext=None):
        async def handler(request: Request):
            if not authed(request):
                return JSONResponse({"error": "unauthorized"}, status_code=401)
            if ext is not None:
                live()
                if ext not in {e.name for e in extensions.enabled(kb)}:
                    return PlainTextResponse("Not Found", status_code=404)
            form = await request.form(max_part_size=UPLOAD_MAX)
            try:
                import anyio
                return JSONResponse(await anyio.to_thread.run_sync(lambda: fn(env, request, form)))
            except KBError as e:
                return JSONResponse({"error": str(e)}, status_code=400)
        return handler

    async def index_page(request: Request):
        host = (request.headers.get("host") or "").rsplit(":", 1)[0]
        if host not in LOOPBACK:
            return PlainTextResponse("acadus-kb only answers on a loopback address", status_code=403)
        live()
        given = request.query_params.get("token")
        if given is not None:
            if not secrets.compare_digest(given, token):
                return PlainTextResponse("wrong token", status_code=401)
            resp = RedirectResponse("/", status_code=303)
            resp.set_cookie(cookie_name(request), token, max_age=365 * 86400, httponly=True, samesite="strict")
            return resp
        if not authed(request):
            return HTMLResponse(LOGIN_PAGE, status_code=401)
        return HTMLResponse(index_html([e for e in extensions.enabled(kb) if e.name in mounted]), headers={"Cache-Control": "no-store"})

    async def static(request: Request):
        f = read_asset(request.path_params["name"])
        if f is None:
            return PlainTextResponse("not found", status_code=404)
        with resources.as_file(f) as path:
            return FileResponse(path, headers={"Cache-Control": "no-cache"})

    async def ext_static(request: Request):
        live()
        ext = next((e for e in extensions.enabled(kb) if e.name in mounted and e.name == request.path_params["ext"]), None)
        f = ext_asset(ext, request.path_params["name"]) if ext else None
        if f is None:
            return PlainTextResponse("not found", status_code=404)
        with resources.as_file(f) as path:
            return FileResponse(path, headers={"Cache-Control": "no-cache"})

    async def events(request: Request):
        if not authed(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        item = hub.items.get(request.path_params["id"])
        if item is None:
            return JSONResponse({"error": "no such stream"}, status_code=404)
        return EventSourceResponse(sse_events(request, item))

    async def healthz(request: Request):
        return PlainTextResponse("ok")

    special = {"page": index_page, "static": static, "stream": events, "health": healthz}
    table = ROUTES if not have else [*ROUTES[:-1], *(wr for e in have for wr in ext_routes(e)),
                                     WebRoute("/x/{ext}/{name}", "ext-static"), ROUTES[-1]]
    special["ext-static"] = ext_static
    routes = []
    for r in table:
        endpoint = api(r.fn, r.ext) if r.kind == "json" else upload(r.fn, r.ext) if r.kind == "upload" else special[r.kind]
        routes.append(Route(r.path, endpoint, methods=[r.method]) if r.method != "GET" else Route(r.path, endpoint))
    return Starlette(routes=routes)


def serve(kb, host: str = "127.0.0.1", port: int = 8421, open_browser: bool = False,
          token: str | None = None, user=None) -> None:
    import uvicorn
    from . import index
    if not (kb.root / ".acadus-kb" / "index.sqlite").exists():
        index.update(kb, full=True)
    token = token or os.environ.get("ACADUS_WEB_TOKEN") or secrets.token_urlsafe(18)
    url = f"http://127.0.0.1:{port}/?token={token}"
    print(f"acadus-kb web for {kb.config.get('kb.name') or kb.root.name}: {url}", flush=True)
    if open_browser:
        import webbrowser
        webbrowser.open(url)
    uvicorn.run(build_app(kb, token, user=user), host=host, port=port, log_level="warning")
