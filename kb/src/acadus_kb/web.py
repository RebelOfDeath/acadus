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


LOGIN_PAGE = """<!doctype html><meta charset="utf-8"><title>acadus-kb</title>
<body style="font:16px/1.5 system-ui;padding:48px;max-width:560px;background:#f2efe7;color:#121211">
<h1 style="font:900 44px/1 system-ui;letter-spacing:-.02em;margin:0 0 18px">ACADUS<span style="color:#f2431b">.</span></h1>
<p>This browser has no access token yet. Paste it once; a cookie keeps you signed in for a year.</p>
<form method="get" action="/" style="display:flex;gap:8px;margin:18px 0">
<input name="token" autofocus placeholder="access token" style="flex:1;font:15px ui-monospace,monospace;padding:10px;border:2px solid #121211;background:transparent">
<button style="font:700 14px system-ui;padding:10px 16px;border:0;background:#121211;color:#f2efe7">OPEN</button></form>
<p style="color:#4d4b46;font-size:14px">The token is <code>ACADUS_WEB_TOKEN</code> in the knowledge base's <code>.env</code>,
or the URL that <code>acadus-kb serve web</code> printed at start (<code>docker logs</code> for a container).</p></body>"""


def cookie_name(request) -> str:
    """The session cookie, named per port: browsers share cookies across
    ports on one host, so two servers on 127.0.0.1 would otherwise overwrite
    each other's token. `acadus_token` is still read, for older cookies."""
    port = request.url.port
    return f"acadus_token_{port}" if port else "acadus_token"


class Hub:
    """In-memory event logs for jobs and asks; a client replays from the
    start, so reconnecting or opening the page late loses nothing."""

    def __init__(self):
        self.items: dict[str, dict] = {}
        self.lock = threading.Lock()

    def new(self, kind: str, **meta) -> dict:
        item = {"id": uuid.uuid4().hex[:12], "kind": kind, "events": [], "done": False, **meta}
        with self.lock:
            self.items[item["id"]] = item
        return item

    def push(self, item: dict, event: dict) -> None:
        with self.lock:
            item["events"].append(event)
            if event.get("type") in ("done", "result", "error"):
                item["done"] = True


# Read models ----------------------------------------------------------------

def overview(kb, user=None) -> dict:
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
    cli = ClaudeCLI(kb.config)
    out = {
        "kb": {"name": kb.config.get("kb.name") or kb.root.name, "root": os.environ.get("ACADUS_DISPLAY_ROOT") or str(kb.root),
               "version": __version__, "provider": kb.config.get("provider.kind"), "model": kb.config.get("provider.model_card"),
               "claude": (cli.version() or "missing").split(" ")[0], "card_usd": card_estimate(kb)},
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
    from .proposals import open_proposals, resolved_proposals
    store = Store(kb)
    resolved = sorted(resolved_proposals(store), key=lambda p: (p.get("decision") or {}).get("at") or "", reverse=True)
    return {"open": sorted(open_proposals(store), key=lambda p: p.get("created_at") or ""), "resolved": resolved[:50]}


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
            "card_note")
    return {k: summary[k] for k in keep if k in summary}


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
    out = []
    for i, it in enumerate(items):
        arg = str((kb.root / it["path"]).resolve()) if it.get("path") else it.get("label")
        if not arg:
            continue
        try:
            cands = candidates_from_arguments([arg])
        except ValueError:
            continue
        for c in check_duplicates(kb, Store(kb), cands, Net(kb.config)):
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


# The app --------------------------------------------------------------------------------

def build_app(kb, token: str, user=None):
    """`user` is the person whose reading state and notes a shared KB shows
    and changes: an email, or a function of the request that returns one (a
    server resolves it from its login). A personal KB ignores it."""
    from sse_starlette.sse import EventSourceResponse
    from starlette.applications import Starlette
    from starlette.requests import Request
    from starlette.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
    from starlette.routing import Route

    from . import layered
    from .apply import approve, reject
    from .queue import reading_queue

    hub = Hub()
    web = _web_dir()

    def who(request):
        return user(request) if callable(user) else user

    def authed(request: Request) -> bool:
        host = (request.headers.get("host") or "").rsplit(":", 1)[0]
        if host not in LOOPBACK:
            return False
        # Any one credential that matches is enough: a stale cookie from another
        # knowledge base must not hide a valid header, or the other way round.
        supplied = [request.cookies.get(cookie_name(request)), request.cookies.get("acadus_token"),
                    request.headers.get("x-acadus-token")]
        return any(s and secrets.compare_digest(s, token) for s in supplied)

    def api(fn):
        async def handler(request: Request):
            if not authed(request):
                return JSONResponse({"error": "unauthorized"}, status_code=401)
            try:
                body = await request.json() if request.method == "POST" and \
                    request.headers.get("content-type", "").startswith("application/json") else {}
                import anyio
                res = await anyio.to_thread.run_sync(lambda: fn(request, body))
                return res if isinstance(res, Response) else JSONResponse(res)
            except KBError as e:
                return JSONResponse({"error": str(e)}, status_code=400)
        return handler

    q = lambda r, k, d=None: r.query_params.get(k) or d  # noqa: E731

    def layer_of(r):
        """The `layer` a request names, or None."""
        return q(r, "layer")

    def view_layer(r):
        """The layer of a view that shows one KB's graph at a time (neighbors,
        challenges, contradictions, timelines): the one asked for, else this KB."""
        return layer_of(r) or "local"

    def one_kb(r):
        """The KB a view of one layer reads: this one, or an upstream's mirror
        (`all` and nothing mean this one; those views have no merged form)."""
        from . import upstreams
        name = layer_of(r)
        return kb if name in (None, "", "local", "all") else upstreams.layer_kb(kb, name)

    def get_record(r):
        from . import layered
        res = layered.get(kb, r.path_params["id"], user=who(r), layer=layer_of(r))
        return {k: v for k, v in res.items() if k != "markdown"}

    async def index_page(request: Request):
        host = (request.headers.get("host") or "").rsplit(":", 1)[0]
        if host not in LOOPBACK:
            return PlainTextResponse("acadus-kb only answers on a loopback address", status_code=403)
        given = request.query_params.get("token")
        if given is not None:
            if not secrets.compare_digest(given, token):
                return PlainTextResponse("wrong token", status_code=401)
            resp = RedirectResponse("/", status_code=303)
            resp.set_cookie(cookie_name(request), token, max_age=365 * 86400, httponly=True, samesite="strict")
            return resp
        if not authed(request):
            return HTMLResponse(LOGIN_PAGE, status_code=401)
        html = web.joinpath("index.html").read_text(encoding="utf-8")
        return HTMLResponse(html, headers={"Cache-Control": "no-store"})

    async def static(request: Request):
        name = request.path_params["name"]
        if not re.fullmatch(r"[a-z0-9_.-]+\.(js|css|woff2|svg|png)", name):
            return PlainTextResponse("not found", status_code=404)
        f = web.joinpath(name)
        if not f.is_file():
            return PlainTextResponse("not found", status_code=404)
        with resources.as_file(f) as path:
            return FileResponse(path, headers={"Cache-Control": "no-cache"})

    def upload_sync(request, form):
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

    async def upload(request: Request):
        if not authed(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        form = await request.form(max_part_size=UPLOAD_MAX)
        try:
            import anyio
            return JSONResponse(await anyio.to_thread.run_sync(lambda: upload_sync(request, form)))
        except KBError as e:
            return JSONResponse({"error": str(e)}, status_code=400)

    async def heal_upload(request: Request):
        if not authed(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        form = await request.form(max_part_size=UPLOAD_MAX)
        up = form.get("file")
        if up is None or not str(getattr(up, "filename", "")).lower().endswith(".pdf"):
            return JSONResponse({"error": "only a .pdf file"}, status_code=400)
        data = await up.read()
        if len(data) > UPLOAD_MAX:
            return JSONResponse({"error": "file too large"}, status_code=400)
        name = f"{uuid.uuid4().hex[:10]}.pdf"
        (_uploads(kb) / name).write_bytes(data)
        return JSONResponse({"path": name, "size": len(data)})

    def promote(request, body):
        argv = ["promote"]
        if body.get("key"):
            if body.get("kind") not in ("concept", "challenge"):
                raise KBError("kind must be concept or challenge")
            argv += ["--kind", body["kind"], "--key", str(body["key"])]
        return {"id": start_job(kb, hub, argv, "acadus-kb " + " ".join(argv))["id"]}

    def unstage(request, body):
        p = (kb.root / str(body.get("path") or "")).resolve()
        if kb.root.resolve() / "inbox" in p.parents and p.is_file():
            p.unlink()
        return {"status": "success"}

    def plan(request, body):
        from .pipeline import sync
        from .sources import candidates_from_arguments
        ids = [i["label"] for i in body.get("items") or [] if not i.get("path") and i.get("label")]
        cands = candidates_from_arguments(ids) if ids else []
        res = sync(kb, plan=True, extra_candidates=cands, include_sources=True)
        p = res.get("plan") or {}
        return {"duplicates": plan_duplicates(kb, body.get("items") or []), "papers": p.get("intake", 0), "calls": {"card": p.get("cards_planned", 0), "light": 1 if p.get("intake") else 0,
                "synth": p.get("synth_stale", 0), "delta": p.get("intake", 0)}, "model": kb.config.get("provider.model_card"),
                "est_usd": round((p.get("estimated_cost_usd") or 0) * 1.25, 2), "est_s": 30 + 45 * max(1, p.get("intake", 0))}

    async def events(request: Request):
        if not authed(request):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        item = hub.items.get(request.path_params["id"])
        if item is None:
            return JSONResponse({"error": "no such stream"}, status_code=404)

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
        return EventSourceResponse(gen())

    def decide(request, body):
        pid, outcome = request.path_params["id"], request.path_params["outcome"]
        res = approve(kb, pid, body.get("note")) if outcome == "approve" else reject(kb, pid, body.get("note"))
        return res

    async def healthz(request: Request):
        return PlainTextResponse("ok")

    routes = [
        Route("/", index_page),
        Route("/healthz", healthz),
        Route("/api/overview", api(lambda r, b: overview(kb, user=who(r)))),
        Route("/api/nodes", api(lambda r, b: nodes(one_kb(r)))),
        Route("/api/papers", api(lambda r, b: papers(kb, q(r, "status"), q(r, "sort", "added"), q(r, "text"), user=who(r), layer=layer_of(r)))),
        Route("/api/source/{id:path}", api(lambda r, b: source_info(one_kb(r), r.path_params["id"]))),
        Route("/api/search", api(lambda r, b: layered.search(kb, q(r, "q", ""), kind=q(r, "kind"), limit=int(q(r, "limit", 20)), layer=layer_of(r)))),
        Route("/api/get/{id:path}", api(lambda r, b: get_record(r))),
        Route("/api/neighbors/{id:path}", api(lambda r, b: layered.neighbors(kb, r.path_params["id"], relation=q(r, "relation"),
                                                                               direction=q(r, "direction", "both"), depth=int(q(r, "depth", 1)),
                                                                               layer=view_layer(r)))),
        Route("/api/concepts", api(lambda r, b: concepts(one_kb(r)))),
        Route("/api/challenges", api(lambda r, b: layered.challenges(kb, status=q(r, "status"), about=q(r, "about"), layer=view_layer(r)))),
        Route("/api/contradictions", api(lambda r, b: layered.contradictions(kb, about=q(r, "about"), layer=view_layer(r)))),
        Route("/api/timeline/{slug:path}", api(lambda r, b: layered.timeline(kb, r.path_params["slug"], layer=view_layer(r)))),
        Route("/api/queue", api(lambda r, b: reading_queue(kb, n=int(q(r, "n", 20)), user=who(r), layer=layer_of(r)))),
        Route("/api/upstreams", api(lambda r, b: {"upstreams": upstream_statuses(kb) if has_upstreams(kb) else []})),
        Route("/api/pull", api(lambda r, b: {"id": start_pull(kb, hub, b.get("name"))["id"]}), methods=["POST"]),
        Route("/api/copy", api(lambda r, b: copy_plan(kb, str(b.get("ref") or "")) if b.get("plan")
                               else {"id": start_copy(kb, hub, str(b.get("ref") or ""), user=who(r))["id"]}), methods=["POST"]),
        Route("/api/proposals", api(lambda r, b: proposals(kb))),
        Route("/api/proposals/{id}/{outcome:str}", api(decide), methods=["POST"]),
        Route("/api/mark", api(lambda r, b: layered.mark(kb, b["paper_id"], b["status"], user=who(r), layer=b.get("layer"))), methods=["POST"]),
        Route("/api/inbox", upload, methods=["POST"]),
        Route("/api/unstage", api(unstage), methods=["POST"]),
        Route("/api/plan", api(plan), methods=["POST"]),
        Route("/api/jobs", api(lambda r, b: {"id": start_add(kb, hub, b.get("items") or [], b.get("decisions"), user=who(r))["id"]}),
              methods=["POST"]),
        Route("/api/heal", api(lambda r, b: {"id": start_heal(kb, hub, b)["id"]}), methods=["POST"]),
        Route("/api/heal-upload", heal_upload, methods=["POST"]),
        Route("/api/retry-failed", api(lambda r, b: {"id": start_job(kb, hub, ["sync", "--retry-failed"],
                                                                     "acadus-kb sync --retry-failed")["id"]}), methods=["POST"]),
        Route("/api/promote", api(promote), methods=["POST"]),
        Route("/api/ask", api(lambda r, b: {"id": start_ask(kb, hub, b.get("question") or "", b.get("about"), user=who(r),
                                                            layer=b.get("layer"))["id"]}), methods=["POST"]),
        Route("/api/asks", api(lambda r, b: asks(kb))),
        Route("/api/stream/{id}", events),
        Route("/{name}", static),
    ]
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
