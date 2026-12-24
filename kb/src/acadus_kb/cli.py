"""The `acadus-kb` command. Every command prints one machine-readable JSON
line as the last line of its output, so a shell script and an agent can
both drive it."""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from .kb import KB, KBError
from .util import budget_arg

QUIET = False


def say(text: str = "") -> None:
    if not QUIET:
        print(text)


def emit(result: dict, stream=None) -> int:
    print(json.dumps(result, ensure_ascii=False, default=str), file=stream or sys.stdout, flush=True)
    return 0 if result.get("status") in ("success", "ok", "no-op", "nothing-to-do") else 1


def _kb(args) -> KB:
    return KB.find(Path(args.kb) if getattr(args, "kb", None) else None)


def _user(args) -> str | None:
    """The person on whose behalf a command reads or writes personal state:
    `--user`, else ACADUS_USER. A personal KB ignores it. `serve mcp --no-user` (which a run that must carry no
    identity starts its server with) disables the fallback to the environment."""
    if getattr(args, "no_user", False):
        return None
    return getattr(args, "user", None) or os.environ.get("ACADUS_USER") or None


def _layer(args) -> str | None:
    """`--layer`: local, an upstream name, a comma list, or all."""
    return getattr(args, "layer", None) or None


def _layers(kb, args) -> tuple[str, ...]:
    """The explicit layer selection of `ask` and `serve mcp` as upstream names
    (checked now, so a typo is an error before any work starts); () means the default."""
    from .upstreams import select_layers
    layer = _layer(args)
    return tuple(select_layers(kb, layer).names) if layer else ()


def _layer_option(parser, what: str = "read") -> None:
    parser.add_argument("--layer", metavar="LAYER",
                        help=f"which layers to {what}: local, an upstream's name, a comma list, or all "
                             "(default: all when the knowledge base has [[upstreams]], else local)")


def _table(rows: list[list], headers: list[str]) -> None:
    if QUIET or not rows:
        return
    widths = [max(len(str(h)), *(len(str(r[i])) for r in rows)) for i, h in enumerate(headers)]
    widths = [min(w, 60) for w in widths]
    fmt = "  ".join(f"{{:<{w}}}" for w in widths)
    say(fmt.format(*headers))
    for r in rows:
        say(fmt.format(*[str(v)[:60] for v in r]))


# Commands --------------------------------------------------------------------------

def cmd_init(args) -> dict:
    from .init import init
    res = init(Path(args.path or "."), name=args.name, git=not args.no_git, kind=args.kind, provider=args.provider)
    say(f"Initialized acadus-kb at {res['root']} ({len(res['created'])} items created, git {res['git']}).")
    return res


def cmd_doctor(args) -> dict:
    from .doctor import check, smoke
    kb = _kb(args)
    res = check(kb)
    for c in res["checks"]:
        mark = {"ok": "ok  ", "warning": "warn", "error": "FAIL"}[c["level"]]
        say(f"[{mark}] {c['check']}: {c['detail']}")
    if args.smoke:
        s = smoke(kb)
        for r in s["smoke"]:
            say(f"[{'ok  ' if r['ok'] else 'FAIL'}] {r['check']}: {r['detail']}")
        res["smoke"] = s["smoke"]
        if s["status"] != "success":
            res["status"] = "failure"
    return res


def _ask_duplicate(item: dict, likely: list[dict]) -> str:
    say(f"\n{item['title'] or item['origin']} ({item.get('year') or 'n.d.'}) may already be in the knowledge base:")
    for i, m in enumerate(likely, 1):
        say(f"  {i}. {m['paper_id']}: {m['title']} ({m.get('year') or 'n.d.'}); {', '.join(m['reasons'])}")
    while True:
        answer = input("  [s]kip, [a]ttach to 1, attach to [2-9], or add [n]ew anyway? ").strip().lower() or "s"
        if answer in ("s", "skip"):
            return "skip"
        if answer in ("n", "new", "add"):
            return "add"
        if answer in ("a", "attach"):
            return f"attach:{likely[0]['paper_id']}"
        if answer.isdigit() and 1 <= int(answer) <= len(likely):
            return f"attach:{likely[int(answer) - 1]['paper_id']}"


def _say_cache_plan(p: dict) -> None:
    """The paper cache lines of a plan: reuse, savings, and the near hits a person decides."""
    if p.get("cards_reused"):
        say(f"Cards from the cache:  {p['cards_reused']} (saves about ${p['estimated_saving_usd']:.2f})")
    if p.get("cards_deferred"):
        say(f"Cards awaiting a decision: {p['cards_deferred']} (about ${p['deferred_cost_usd']:.2f} if carded fresh)")
    for h in p.get("near_hits") or []:
        who = h.get("paper_id") or h.get("origin")
        versions = h.get("versions")
        bits = [h["relation"]]
        if versions:
            bits.append(f"{versions['cached'] or '?'} cached, {versions['local'] or '?'} here")
        if h.get("jaccard") is not None:
            bits.append(f"text {round(h['jaccard'] * 100)}% similar")
        if h.get("survival") is not None:
            bits.append(f"{h['quotes_found']} of {h['quotes_total']} quotes found")
        elif h.get("survival_note"):
            bits.append(f"quotes: {h['survival_note']}")
        if h.get("year_diff"):
            bits.append(f"years differ by {h['year_diff']}")
        say(f"  near hit  {who}: {'; '.join(bits)}; {h['decision']}")
    for w in p.get("cache_warnings") or []:
        say(f"cache warning: {w}")


def _say_cache_run(res: dict) -> None:
    cache = (res.get("card") or {}).get("cache") or {}
    reused, retained = cache.get("reused") or [], cache.get("retained") or []
    if reused or retained:
        say(f"Reused {len(reused)} cards from the cache and kept {len(retained)} after a text change; "
            f"saved about ${cache.get('saved_usd', 0):.2f}.")
    if cache.get("deferred"):
        say(f"Waiting for your decision ({len(cache['deferred'])}): one reuse-card proposal per paper, "
            "see `acadus-kb proposals`. No card was paid for these:")
        for d in cache["deferred"]:
            say(f"  {d['paper_id']}: {d['proposal']}")
    for w in cache.get("warnings") or []:
        say(f"cache warning: {w}")


def cmd_add(args) -> dict:
    from .intake import check_duplicates
    from .reuse import NEAR_CHOICES
    from .kb import Store
    from .net import Net
    from .pipeline import sync
    from .sources import candidates_from_arguments
    kb = _kb(args)
    try:
        cands = candidates_from_arguments(args.items)
    except ValueError as e:
        raise KBError(str(e))
    inbox = (kb.root / "inbox").resolve()
    for c in cands:
        if args.status:
            c.reading_status = args.status
        if c.pdf_path and inbox in Path(c.pdf_path).resolve().parents:
            c.consume = [Path(c.pdf_path)]
    decisions = json.loads(args.decisions) if args.decisions else {}
    # `near:<origin>` keys carry a choice about a cached card (reuse, fresh, different), not about a duplicate.
    near_choices = {k[5:]: v for k, v in decisions.items() if k.startswith("near:") and v in NEAR_CHOICES}
    decisions = {k: v for k, v in decisions.items() if not k.startswith("near:")}
    checked = check_duplicates(kb, Store(kb), cands, Net(kb.config, offline=args.offline))
    unresolved = []
    for item in checked:
        cand = item["candidate"]
        if item["origin"] in decisions:
            cand.decision = decisions[item["origin"]]
            continue
        likely = [m for m in item["matches"] if m["level"] in ("same", "likely") and m["paper_id"] != item["merges_into"]]
        if item["merges_into"] or not likely:
            for m in item["matches"]:
                if m["level"] == "possible":
                    say(f"note: {item['title'] or item['origin']} resembles {m['paper_id']} ({', '.join(m['reasons'])})")
            continue
        if args.on_duplicate == "ask" and sys.stdin.isatty() and not QUIET:
            cand.decision = _ask_duplicate(item, likely)
        elif args.on_duplicate in ("skip", "add"):
            cand.decision = args.on_duplicate
        elif args.on_duplicate == "attach":
            cand.decision = f"attach:{likely[0]['paper_id']}"
        else:
            unresolved.append({k: v for k, v in item.items() if k != "candidate"} | {"matches": likely})
    if unresolved:
        for u in unresolved:
            say(f"{u['title'] or u['origin']} may duplicate " + ", ".join(m["paper_id"] for m in u["matches"]))
        say("Nothing was added. Rerun with --on-duplicate skip, attach, or add.")
        return {"status": "duplicates", "duplicates": unresolved}
    cands = [item["candidate"] for item in checked]
    if args.plan:
        res = sync(kb, plan=True, offline=args.offline, extra_candidates=cands, include_sources=False)
        res["plan"] = {**res["plan"], "candidates": len(cands)}
        say(f"Papers to add:         {res['plan']['intake']} new of {len(cands)} items")
        say(f"Estimated cost:        ${res['plan']['estimated_cost_usd']:.2f}")
        _say_cache_plan(res["plan"])
        return res
    res = sync(kb, budget_usd=args.budget_usd, offline=args.offline, extra_candidates=cands, only=set(),
               include_sources=False, command="add", user=_user(args), near_choices=near_choices)
    say(f"Added {len(res.get('new_papers') or [])} new papers; merged {res.get('intake', {}).get('merged', 0)} into existing records.")
    _say_cache_run(res)
    return res


def cmd_heal(args) -> dict:
    from .heal import heal, needs_healing
    kb = _kb(args)
    if args.list or not args.paper_id:
        rows = needs_healing(kb)
        _table([[r["paper_id"], r["status"], (r["title"] or "")[:60]] for r in rows], ["paper", "text", "title"])
        return {"status": "success", "papers": rows}
    text = None
    if args.text:
        text = sys.stdin.read() if args.text == "-" else Path(args.text).expanduser().read_text(encoding="utf-8")
    res = heal(kb, args.paper_id, pdf=args.pdf, text=text, doi=args.doi, arxiv=args.arxiv, url=args.url,
               budget_usd=args.budget_usd, offline=args.offline)
    if res.get("status") == "duplicate":
        say(f"Not healed: {res['reason']}. A dedupe proposal is open: acadus-kb proposals")
    elif res.get("text"):
        say(f"{args.paper_id}: text {res['text']['status']} from {res['text']['source']}"
            f"{', carded' if res.get('carded') else ''}; cost ${res.get('cost_usd', 0):.4f}")
        for a in res.get("attempts") or []:
            say(f"  {a['source']}: {a['outcome']}{' (' + a['detail'] + ')' if a.get('detail') else ''}")
    return res


def cmd_promote(args) -> dict:
    from .complete import promote_command
    kb = _kb(args)
    keys = {("concepts" if args.kind == "concept" else "challenges", k) for k in args.key} if args.key else None
    if args.key and not args.kind:
        raise KBError("--key needs --kind concept or --kind challenge")
    res = promote_command(kb, keys=keys, budget_usd=args.budget_usd)
    p = res.get("promoted") or {}
    say(f"Promoted {len(p.get('concept') or [])} concepts and {len(p.get('challenge') or [])} challenges; "
        f"{len(res.get('review_proposals') or [])} challenges wait for review.")
    return res


def cmd_dedupe(args) -> dict:
    from . import dedupe
    from .kb import Lock, Store
    kb = _kb(args)
    with Lock(kb, "dedupe"):
        store = Store(kb)
        pairs = dedupe.scan(store)
        filed = [] if args.dry_run else dedupe.file_proposals(
            store, pairs, levels=("same", "likely", "possible") if args.include_possible else ("same", "likely"))
        store.commit()
    _table([[p["level"], p["a"], p["b"], "; ".join(p["reasons"])] for p in pairs], ["level", "paper", "paper", "why"])
    say(f"{len(pairs)} pairs; filed {len(filed)} dedupe proposals.")
    return {"status": "success", "pairs": pairs, "proposals": filed}


def cmd_agent(args) -> dict:
    from .agents import install, uninstall
    kb = None
    if not args.docker:
        kb = _kb(args)
    fn = install if args.action == "install" else uninstall
    extra = {"read_only": True} if args.read_only else {}
    if extra and args.action != "install":
        raise KBError("--read-only belongs to `agent install`")
    res = fn(args.agent, scope=args.scope, kb=kb, docker=args.docker, name=args.name, dry_run=args.dry_run, **extra)
    for step in res["steps"]:
        say(f"{'would ' if args.dry_run else ''}{step}")
    return res


def cmd_sync(args) -> dict:
    from .pipeline import sync
    kb = _kb(args)
    res = sync(kb, plan=args.plan, stale_limit=args.stale_limit, budget_usd=args.budget_usd, offline=args.offline,
               pr=args.pr, retry_failed=args.retry_failed, user=_user(args))
    if args.plan and res.get("status") == "success":
        p = res["plan"]
        say(f"Papers to intake:      {p['intake']}")
        say(f"Texts to acquire:      {p['acquire']}")
        say(f"Cards to compute:      {p['cards_new']} new, {p['cards_stale']} stale ({p['cards_planned']} this run)")
        say(f"Links to fetch:        {p['links_to_fetch']}")
        say(f"Syntheses stale:       {p['synth_stale']}")
        older = p.get("cards_older_model") or {}
        if older.get("count"):
            models = ", ".join(f"{m}: {n}" for m, n in sorted(older["models"].items()))
            say(f"Cards from other models: {older['count']} ({models}); they stay current. "
                "`acadus-kb recard --older-than-model --plan` prices a redo")
        if p.get("unpriced_models"):
            say(f"Models without a [pricing] entry: {', '.join(p['unpriced_models'])}; estimates use the Sonnet 5.5 price")
        say(f"Estimated cost:        ${p['estimated_cost_usd']:.2f}" +
            (f" (calibrated x{p['calibration']})" if p.get("calibration") else " (list price, uncalibrated)"))
        _say_cache_plan(p)
    elif res.get("status") == "success":
        say(f"Sync finished: {len(res.get('new_papers') or [])} new papers, cost ${res.get('cost_usd', 0):.4f}. "
            f"Run log: {res.get('run_log')}")
        _say_cache_run(res)
    return res


def _ledger_from_server(args, kb) -> dict:
    """`ledger --server`: the org server's ledger for the person whose token `cache.token_env` names."""
    from .cacheclient import ServerBackend
    from .papercache import CacheError
    by = args.by if args.by in ("user", "kb", "day", "producer") else "kb"
    if args.by == "model":
        raise KBError("the server's ledger groups by user, kb, day, or producer")
    try:
        res = ServerBackend.from_config(kb).get_json("/api/ledger", {"by": by, "kb": args.hosted, "days": args.days})
    except CacheError as e:
        raise KBError(f"could not read the server's ledger: {e}")
    _table([[r["key"], r["cards_paid"], f"${r['card_usd']:.2f}", r["cards_reused"], r["cards_retained"], f"${r['saved_usd']:.2f}"]
            for r in res["rows"]], [by, "cards paid", "card cost", "reused", "kept", "saved"])
    scope = {"own": "your own cards", "maintained": "the KBs you maintain", "all": "everything on the server"}[res["scope"]]
    t, m = res["total"], res["mine"]
    say(f"Shown: {scope}. Total: {t['cards_paid']} cards paid (${t['card_usd']:.2f}), {t['cards_reused']} reused and "
        f"{t['cards_retained']} kept, saved about ${t['saved_usd']:.2f}.")
    say(f"You: {m['cards_paid']} cards paid (${m['card_usd']:.2f}), {m['cards_reused']} reused, saved about ${m['saved_usd']:.2f}.")
    return res


def cmd_ledger(args) -> dict:
    from .ledger import ledger
    kb = _kb(args)
    if args.server:
        return _ledger_from_server(args, kb)
    if args.hosted or args.days:
        raise KBError("--hosted and --days apply to --server")
    res = ledger(kb, by=args.by)
    _table([[r["key"], r["cards_paid"], f"${r['card_usd']:.2f}", f"${r['other_usd']:.2f}", r["cards_reused"],
             r["cards_retained"], f"${r['saved_usd']:.2f}"] for r in res["rows"]],
           [args.by, "cards paid", "card cost", "other cost", "reused", "kept", "saved"])
    t = res["total"]
    say(f"Total: {t['cards_paid']} cards paid (${t['card_usd']:.2f}), {t['cards_reused']} reused and "
        f"{t['cards_retained']} kept after a text change, saved about ${t['saved_usd']:.2f}.")
    return res


def cmd_recard(args) -> dict:
    from .recard import recard
    kb = _kb(args)
    res = recard(kb, ids=args.only, older_than_model=args.older_than_model, everything=args.all, plan=args.plan,
                 budget_usd=args.budget_usd, offline=args.offline)
    info = res.get("recard") or {}
    if res.get("status") == "nothing-to-do":
        say("No card matches.")
    elif args.plan and res.get("status") == "success":
        p = res["plan"]
        say(f"Cards to redo:         {info.get('count', 0)} with {info.get('target_model')}")
        say(f"Estimated cost:        ${p['estimated_cost_usd']:.2f}" +
            (f" (calibrated x{p['calibration']})" if p.get("calibration") else " (list price, uncalibrated)"))
    elif res.get("status") == "success":
        say(f"Re-carded {res.get('card', {}).get('written', 0)} of {info.get('count', 0)} papers, "
            f"cost ${res.get('cost_usd', 0):.4f}. Run log: {res.get('run_log')}")
    return res


def cmd_mark(args) -> dict:
    from .layered import mark
    kb = _kb(args)
    res = mark(kb, args.paper_id, args.status, args.priority, user=_user(args), layer=_layer(args))
    say(f"{args.paper_id}{' (' + res['layer'] + ')' if res.get('layer') else ''}: {res.get('reading', {}).get('status')}")
    return res


def cmd_cite_check(args) -> int:
    """Prints its own report and returns the exit code: 0 when every entry is
    verified or skipped, 1 when one is a mismatch or not_found, 2 for a
    usage error (a missing file, an unknown key, no entries)."""
    from . import citecheck
    path = Path(args.file).expanduser()

    def usage(message: str) -> int:
        print(f"acadus-kb cite-check: {message}", file=sys.stderr)
        return 2

    if not path.is_file():
        return usage(f"no such file: {args.file}")
    try:
        kb = _kb(args)
    except KBError as e:
        if getattr(args, "kb", None):
            return usage(str(e))
        try:                       # not under the working folder: try the folder that holds the .bib
            kb = KB.find(path.resolve().parent) if not os.environ.get("ACADUS_KB_ROOT") else None
        except KBError:
            kb = None
    try:
        report = citecheck.run(citecheck.read_bib(path), kb, source=str(args.file), offline=args.offline,
                               timeout=args.timeout, only=args.only)
    except KBError as e:
        return usage(str(e))
    if args.json or QUIET:
        print(json.dumps(report, ensure_ascii=False, default=str), flush=True)
    else:
        print("\n".join(citecheck.render_human(report)), flush=True)
    return citecheck.exit_code(report)


def cmd_submit_check(args) -> int:
    """Prints its own report and returns the exit code: 0 without findings, 1
    with findings, 2 for a usage error."""
    from . import submitcheck

    def usage(message: str) -> int:
        print(f"acadus-kb submit-check: {message}", file=sys.stderr)
        return 2

    try:
        if args.venues:
            guess = submitcheck.guess_venue(args.file) if args.file else None
            res = {"status": "success", "venues": submitcheck.rules.listing(), "guess": guess and guess["id"]}
            if args.json or QUIET:
                print(json.dumps(res, ensure_ascii=False), flush=True)
            else:
                for v in res["venues"]:
                    print(f"{v['id']:<20}{v['name']} (rules read {v['read']}){' may be old' if v['old'] else ''}"
                          f"{' [matches the manuscript]' if v['id'] == res['guess'] else ''}")
            return 0
        if not args.file:
            return usage("give the manuscript's main .tex file, or --venues")
        report = submitcheck.run(args.file, args.venue, pdf=args.pdf, offline=args.offline, references=not args.no_references,
                                 timeout=args.timeout)
    except KBError as e:
        return usage(str(e))
    if args.json or QUIET:
        print(json.dumps(report, ensure_ascii=False, default=str), flush=True)
    else:
        print("\n".join(submitcheck.render_human(report)), flush=True)
    return submitcheck.exit_code(report)


def cmd_validate(args) -> dict:
    from .kb import Store
    from .validate import Validator, reset_attempts
    kb = _kb(args)
    errors = Validator(kb).run(Store(kb))
    for e in errors[:200]:
        say(e)
    if errors:
        return {"status": "failure", "errors": errors[:500], "error_count": len(errors)}
    reset_attempts(kb)
    store = Store(kb)
    say("Valid.")
    return {"status": "success", "papers_validated": len(store.paper_ids()),
            "concepts_validated": len(store.list("concepts")), "challenges_validated": len(store.list("challenges"))}


def cmd_reindex(args) -> dict:
    from . import index
    kb = _kb(args)
    res = index.update(kb, full=True)
    say(f"Reindexed: {res['nodes']} nodes, {res['edges']} edges, {res['claims']} claims, {res['chunks']} chunks.")
    return {"status": "success", **res}


def cmd_search(args) -> dict:
    from .layered import search
    kb = _kb(args)
    if args.kind and args.kind not in ("paper", "concept", "challenge", "claim"):
        from . import extensions
        if not extensions.enabled(kb):          # a KB that enables nothing answers as the parser always did
            parser = next(a for a in build_parser(with_extensions=False)._actions if isinstance(a, argparse._SubParsersAction)).choices["search"]
            for action in parser._actions:
                if action.dest == "kind":
                    action.choices = ("paper", "concept", "challenge", "claim")
            parser.parse_args(["--kind", args.kind, args.query])
        if not any(args.kind in e.node_kinds for e in extensions.enabled(kb)):
            raise KBError(f"--kind {args.kind!r} is not a kind of this knowledge base; its kinds are paper, concept, "
                          f"challenge, claim, and those of its enabled extensions")
    res = search(kb, args.query, kind=args.kind, limit=args.limit, raw=args.raw, layer=_layer(args))
    layered = "layers" in res
    _table([([r["layer"]] if layered else []) + [r["kind"], r["id"], (r["label"] or "")[:50], r.get("section") or "",
             r["snippet"][:80].replace("\n", " ")] for r in res["results"]],
           (["layer"] if layered else []) + ["kind", "id", "label", "section", "snippet"])
    for w in res.get("warnings") or []:
        say(f"note: {w}")
    return {"status": "success", **res}


def cmd_get(args) -> dict:
    from .layered import get
    kb = _kb(args)
    res = get(kb, args.id, user=_user(args), layer=_layer(args))
    if args.format == "md":
        say(res.get("markdown", ""))
    else:
        say(json.dumps({k: v for k, v in res.items() if k != "markdown"}, indent=2, ensure_ascii=False, default=str))
    return {"status": "success", **({k: v for k, v in res.items() if k != "markdown"} if args.format == "md" else res)}


def cmd_graph(args) -> dict:
    from . import graph
    kb = _kb(args)
    if args.id == "export":
        res = graph.export(kb, fmt=args.format if args.format != "table" else "graphml", out=args.out)
        say(f"Wrote {res['path']} ({res['nodes']} nodes, {res['edges']} edges).")
        return {"status": "success", **res}
    from .layered import neighbors
    res = neighbors(kb, args.id, relation=args.relation, direction=args.direction, depth=args.depth, layer=_layer(args))
    if args.format == "graphml":
        text = graph.to_graphml(res["nodes"], res["edges"])
        if args.out:
            Path(args.out).write_text(text, encoding="utf-8")
        else:
            say(text)
    elif args.format == "json":
        say(json.dumps(res, indent=2, ensure_ascii=False))
    else:
        layered = any("layer" in e for e in res["edges"])
        _table([([e["layer"]] if layered else []) + [e["depth"], e["src"], e["relation"], e["dst"], (e.get("evidence") or "")[:60]]
                for e in res["edges"]], (["layer"] if layered else []) + ["hop", "src", "relation", "dst", "evidence"])
    return {"status": "success", "id": args.id, "nodes": len(res["nodes"]), "edges": len(res["edges"]),
            **({"result": res} if args.format == "table" else {})}


def cmd_challenges(args) -> dict:
    from .layered import challenges
    kb = _kb(args)
    rows = challenges(kb, status=args.status, about=args.about, layer=_layer(args))
    layered = any("layer" in r for r in rows)
    _table([([r["layer"]] if layered else []) + [r["slug"], r["status"], r["raised_by_count"], r["addressed_by_count"],
             r.get("last_movement") or "", ",".join(r.get("about") or [])] for r in rows],
           (["layer"] if layered else []) + ["challenge", "status", "raised", "addressed", "last movement", "about"])
    return {"status": "success", "challenges": rows}


def cmd_contradictions(args) -> dict:
    from .layered import contradictions
    kb = _kb(args)
    rows = contradictions(kb, about=args.about, layer=_layer(args))
    for r in rows:
        say(f"{('[' + r['layer'] + '] ') if 'layer' in r else ''}{r['src_claim'] or r['src_paper']}  contradicts  "
            f"{r['dst_claim'] or r['dst_paper']}")
        if r.get("src_text"):
            say(f"    {r['src_text']}\n    vs {r['dst_text']}")
    return {"status": "success", "contradictions": rows}


def cmd_queue(args) -> dict:
    from .queue import reading_queue
    kb = _kb(args)
    rows = reading_queue(kb, n=args.n, user=_user(args), layer=_layer(args))
    layered = any("layer" in r for r in rows)
    _table([[i + 1] + ([r["layer"]] if layered else []) + [r["id"], (r.get("title") or "")[:50], f"{r['score']:.2f}", r["why"]]
            for i, r in enumerate(rows)], ["#"] + (["layer"] if layered else []) + ["paper", "title", "score", "why"])
    return {"status": "success", "queue": rows}


def cmd_brief(args) -> dict:
    from .synth import brief
    kb = _kb(args)
    res = brief(kb, since=args.since, out=args.out, budget_usd=args.budget_usd, offline=args.offline)
    say(f"Wrote {res.get('path')}.") if res.get("path") else None
    return res


def cmd_synth(args) -> dict:
    from .synth import synth_command
    kb = _kb(args)
    if not args.stale and (not args.kind or not args.slug):
        raise KBError("usage: acadus-kb synth <concept|challenge> <slug> | --stale")
    res = synth_command(kb, kind=args.kind, slug=args.slug, stale=args.stale, budget_usd=args.budget_usd)
    say(f"Synthesized {len(res.get('written') or [])} records.")
    return res


def cmd_delta(args) -> dict:
    from .delta import delta_command
    kb = _kb(args)
    if not args.ids and not args.missing:
        raise KBError("usage: acadus-kb delta <paper_id>... | --missing")
    res = delta_command(kb, args.ids, missing=args.missing, budget_usd=args.budget_usd)
    say(f"Wrote {len(res.get('written') or [])} breakdowns; skipped {len(res.get('skipped') or [])}.")
    return res


def cmd_hygiene(args) -> dict:
    from .hygiene import hygiene
    kb = _kb(args)
    res = hygiene(kb, budget_usd=args.budget_usd, offline=args.offline, no_model=args.no_model)
    say(f"Hygiene filed {len(res.get('proposals') or [])} proposals.")
    return res


def cmd_proposals(args) -> dict:
    from . import apply
    kb = _kb(args)
    action = args.action or "list"
    if action == "list":
        rows = apply.list_open(kb)
        _table([[p["id"], p["kind"], p["summary"][:80]] for p in rows], ["id", "kind", "summary"])
        return {"status": "success", "proposals": rows}
    if not args.id:
        raise KBError(f"usage: acadus-kb proposals {action} <id>")
    if action == "show":
        res = apply.show(kb, args.id)
        say(json.dumps(res, indent=2, ensure_ascii=False))
        return {"status": "success", "proposal": res}
    if action == "approve":
        choice = {"target": args.target} if args.target else {"drop": True} if args.drop else None
        res = apply.approve(kb, args.id, note=args.note, user=_user(args), choice=choice)
        say(f"Approved {args.id}.") if res.get("status") == "success" else None
        return res
    if action == "reject":
        res = apply.reject(kb, args.id, note=args.note)
        say(f"Rejected {args.id}.") if res.get("status") == "success" else None
        return res
    raise KBError(f"unknown proposals action {action!r}")


def cmd_serve(args) -> dict:
    if args.what == "mcp":
        if args.http:
            from .mcp_server import serve_http
            serve_http(_kb(args), host=args.host, port=args.port or 8422, token=args.token, user=_user(args),
                       layers=_layers(_kb(args), args), read_only=args.read_only)
        else:
            from .mcp_server import serve
            serve(_kb(args), user=_user(args), layers=_layers(_kb(args), args), read_only=args.read_only)
    elif args.what == "web":
        if args.http:
            raise KBError("--http belongs to `serve mcp`; the web UI is already HTTP")
        from .web import serve
        serve(_kb(args), host=args.host, port=args.port or 8421, open_browser=args.open,
              token=args.token, user=_user(args))
    elif args.what == "server":
        from .server.cli import serve
        serve(args)
    else:
        raise KBError("usage: acadus-kb serve mcp | serve web | serve server")
    return {"status": "success"}


def cmd_ask(args) -> dict:
    """Answers a question with the engine the web page uses, printing the
    tool calls as they run (to stderr) and then the answer."""
    from . import ask as ask_mod
    global QUIET
    kb, user = _kb(args), _user(args)
    if args.json:
        QUIET = True
    plan = ask_mod.prepare(kb)
    layers = _layers(kb, args)
    question = args.question.strip()
    if not question:
        raise KBError("empty question")
    full = ask_mod.scoped_question(kb, question, args.about, user)
    errors: list[str] = []

    def emit_event(ev: dict) -> None:
        if ev["type"] == "error":
            errors.append(ev["text"])
        if QUIET:
            return
        if ev["type"] == "tool_use":
            args_text = ", ".join(f"{k}={json.dumps(v, ensure_ascii=False)}" for k, v in (ev.get("input") or {}).items())
            print(f"  tool: {ev['name']}({args_text[:160]})", file=sys.stderr, flush=True)
        elif ev["type"] == "tool_result":
            print(f"    -> {ev['summary']} ({ev['ms']} ms)", file=sys.stderr, flush=True)
        elif ev["type"] == "notice":
            print(f"  note: {ev['text']}", file=sys.stderr, flush=True)

    out = ask_mod.run(kb, plan, full, user, emit_event, layers=layers)
    if out is None:
        return {"status": "failure", "reason": errors[-1] if errors else "the question was not answered",
                "engine": plan.engine, "question": question}
    result = out["result"]
    say(out["answer"])
    say(f"\n[{result.get('engine')}, {result.get('model')}: {result.get('turns')} turns, {len(out['calls'])} tool calls, "
        f"${(result.get('cost_usd') or 0):.3f}]")
    res = {"status": "partial" if result.get("is_error") else "success", "question": question, "about": args.about,
           "answer": out["answer"], "tools": out["calls"], "engine": result.get("engine"), "model": result.get("model"),
           "turns": result.get("turns"), "cost_usd": result.get("cost_usd"), "duration_ms": result.get("duration_ms")}
    notice = next((e["text"] for e in out["events"] if e["type"] == "notice"), None)
    if res["status"] == "partial":
        res["reason"] = notice or result.get("subtype") or "the run did not finish"
    return res


def cmd_pull(args) -> dict:
    from . import upstreams
    kb = _kb(args)
    res = upstreams.pull(kb, args.name, force=args.force, offline=args.offline)
    for r in res["upstreams"]:
        if r["status"] == "pulled":
            say(f"{r['name']}: pulled {r['papers']} papers and {r['concepts']} concepts (head {(r.get('head') or '?')[:10]})")
        elif r["status"] == "unchanged":
            say(f"{r['name']}: up to date (head {(r.get('head') or '?')[:10]})")
        elif r["status"] == "hosted":
            say(f"{r['name']}: {r['reason']}")
        else:
            say(f"{r['name']}: {r['status']}: {r.get('reason')}")
    for name in res.get("pruned") or []:
        say(f"removed the mirror of {name}, which is no longer in the config")
    if res["status"] == "nothing-to-do":
        say(res["reason"])
    # Accepted contributions first: their exactMatch is a person's curation, which the lexical
    # suggestions that follow then leave alone.
    from .contribute import after_pull as contributions_after_pull
    got = contributions_after_pull(kb, res, user=_user(args), offline=args.offline)
    if got:
        res["contributions"] = got
        for m in got.get("mapped") or []:
            say(f"{m['upstream']} accepted your {m['subject_type']} {m['subject_id']} as {m['object_id']}: mapped as the same")
        for m in got.get("waiting") or []:
            say(f"{m['upstream']} accepted {m['subject_id']}; the mapping waits: {m['reason']}")
        for m in got.get("linked") or []:
            say(f"{m['upstream']} accepted your {m['subject_type']} {m['subject_id']} as {m['object_id']}: linked")
        for m in got.get("link_waiting") or []:
            say(f"{m['upstream']} accepted {m['subject_id']}; the link waits: {m['reason']}")
        for w in got.get("warnings") or []:
            say(f"contributions: {w}")
    from .mappings import after_pull
    extra = after_pull(kb, res, offline=args.offline)
    if extra:
        res["mappings"] = extra
        _say_after_pull(extra)
    return res


def _say_after_pull(extra: dict) -> None:
    rec = extra.get("reconcile")
    for r in rec if isinstance(rec, list) else []:
        bits = [f"{len(r[k])} {label}" for k, label in (("followed", "followed a redirect"), ("relabeled", "renamed"),
                                                        ("remap_proposals", "to remap or drop")) if r.get(k)]
        say(f"mappings to {r['upstream']}: " + (", ".join(bits) or r.get("skipped", "")))
    if isinstance(rec, dict):
        say(f"mappings: reconcile failed: {rec['reason']}")
    for r in extra.get("suggest") or []:
        if r.get("status") == "failure":
            say(f"mappings to {r['upstream']}: suggest failed: {r['reason']}")
        else:
            say(f"mappings to {r['upstream']}: {len(r['lexical'])} written, {len(r['proposals'])} proposed" +
                (f" (stopped: {r['failed']})" if r.get("failed") else ""))


def cmd_mappings(args) -> dict:
    from . import mappings
    kb = _kb(args)
    if args.action == "suggest":
        res = mappings.suggest(kb, args.upstream, plan=args.plan, budget_usd=args.budget_usd, again=args.again,
                               user=_user(args))
        if args.plan:
            p = res["plan"]
            for u in p["upstreams"]:
                if u.get("skipped") and "local_entries" not in u:
                    say(f"{u['upstream']}: skipped: {u['skipped']}")
                    continue
                say(f"{u['upstream']}: {u['local_entries']} local entries, {u['lexical_matches']} lexical matches (free), "
                    f"{u['model_entries']} for the model in {u['model_calls']} calls, about ${u['estimated_cost_usd']:.2f}")
                sk = u["skipped"]
                say(f"  left out: {sk['already_mapped']} already mapped, {sk['open_proposal']} with an open proposal, "
                    f"{sk['already_asked']} asked before with the same input, {sk['no_candidates']} with no candidate")
            say(f"Estimated cost:        ${p['estimated_cost_usd']:.2f}")
        else:
            for u in res["upstreams"]:
                say(f"{u['upstream']}: wrote {len(u['lexical'])} lexical exactMatches, filed {len(u['proposals'])} proposals "
                    f"in {u['calls']} calls" + (f"; stopped: {u['failed']}" if u["failed"] else ""))
            say(f"Cost ${res['cost_usd']:.4f}. Run log: {res['run_log']}")
        return res
    if args.action == "list":
        rows = mappings.list_rows(kb, args.upstream, subject=args.subject)
        _table([[r["upstream"], r["subject_type"], r["subject_id"], r["words"], r["object_id"],
                 r["mapping_justification"].split(":")[-1], r.get("confidence", ""), r.get("author_id", ""), r["mapping_date"],
                 "target missing" if r.get("target_missing") else ""] for r in rows],
               ["upstream", "type", "subject", "is", "object", "justification", "conf", "author", "date", "note"])
        if not rows:
            say("No mappings.")
        return {"status": "success", "mappings": rows}
    if args.action == "export":
        res = mappings.export(kb, args.upstream, out=args.out)
        for f in res["files"]:
            say(f"Wrote {f['mappings']} mappings to {f['path']}.")
        return res
    res = mappings.reconcile(kb, args.upstream, user=_user(args))
    for r in res["upstreams"]:
        say(f"{r['upstream']}: {len(r.get('followed') or [])} followed a redirect, {len(r.get('relabeled') or [])} renamed, "
            f"{len(r.get('remap_proposals') or [])} to remap or drop" if "skipped" not in r else f"{r['upstream']}: {r['skipped']}")
    return res


def cmd_upstreams(args) -> dict:
    from . import upstreams
    kb = _kb(args)
    rows = upstreams.statuses(kb)
    _table([[r["name"], r["source"], "yes" if r["pulled"] else "no", upstreams.age_text(r["pulled_at"]),
             (r["head"] or "")[:10], "stale: " + (r["stale_reason"] or "") if r["stale"] else ""] for r in rows],
           ["name", "source", "pulled", "when", "head", "note"])
    for r in rows:
        if r.get("id"):
            say(f"{r['name']} is {r['id']}")
    if not rows:
        say("No [[upstreams]] in acadus-kb.toml.")
    return {"status": "success", "upstreams": rows}


def cmd_copy(args) -> dict:
    from .mirrorcards import copy_paper
    kb = _kb(args)
    res = copy_paper(kb, args.ref, plan=args.plan, budget_usd=args.budget_usd, offline=args.offline, user=_user(args),
                     pdf=args.pdf)
    if res.get("status") == "no-op":
        say(res["reason"])
    elif args.plan and res.get("status") == "success":
        p = res["plan"]
        say(f"Copy {res['upstream']}:{res['upstream_id']}")
        say(f"Card from the upstream: {'available (no model call if its text matches)' if res['card_from_upstream'] else res.get('card_note')}")
        say(f"Estimated cost:        ${p['estimated_cost_usd']:.2f} (if the card has to be made here)")
        _say_cache_plan(p)
    elif res.get("status") == "success":
        say(f"Copied {res['upstream']}:{res['upstream_id']}: {len(res.get('new_papers') or [])} new paper, cost ${res.get('cost_usd', 0):.4f}.")
        _say_cache_run(res)
    return res


def cmd_contribute(args) -> dict:
    from .contribute import contribute
    kb = _kb(args)
    res = contribute(kb, args.what, args.ref, args.to, team_notes=getattr(args, "team_notes", False),
                     pdf=getattr(args, "pdf", None), plan=args.plan, user=_user(args))
    if args.plan:
        p = res["plan"]
        say(f"Would send {args.what} {args.ref} to {res['to']} ({res['transport']}) as {p['contributor']}.")
        say(json.dumps(p["payload"], indent=2, ensure_ascii=False))
        if args.what == "paper":
            if p["team_notes"]:
                say("These notes of yours become team notes there, visible to everyone who reads it:")
                say(p["team_notes"])
            say(f"PDF: {p['pdf']['file']} ({p['pdf']['bytes']} bytes)" if p["pdf"] else
                "PDF: none (the upstream fetches the text itself)")
            if p["upstream_has"]:
                say(f"{res['to']} already has this paper as {p['upstream_has']}: approving adds ids and team notes to it.")
            say("Not sent: " + "; ".join(p["not_sent"]) + ".")
        return res
    if res["status"] == "no-op":
        say(res.get("reason") or "Nothing was sent.")
    else:
        where = f"proposal {res['proposal']}" if res.get("proposal") else "the server's queue (it is filed when the running job ends)"
        say(f"Sent {args.what} {args.ref} to {res['to']}: {where}.")
    if res.get("note"):
        say(res["note"])
    return res


def cmd_contributions(args) -> dict:
    from .contribute import contributions
    kb = _kb(args)
    res = contributions(kb, args.to, user=_user(args), offline=args.offline)
    _table([[r["upstream"], r["kind"], r["item"], (r.get("title") or "")[:50], r["status"] + (" (last known)" if r.get("known") else ""),
             (r.get("sent_at") or "")[:10], (r.get("result") or {}).get("paper_id") or (r.get("result") or {}).get("slug") or (r.get("result") or {}).get("idea") or ""]
            for r in res["contributions"]], ["upstream", "kind", "item", "title", "status", "sent", "became"])
    if not res["contributions"]:
        say("No contributions.")
    for w in res["warnings"]:
        say(f"warning: {w}")
    return res


def cmd_sql(args) -> dict:
    from .layered import sql
    kb = _kb(args)
    res = sql(kb, args.query, limit=args.limit, layer=_layer(args))
    _table([list(r.values()) for r in res["rows"]], res["columns"]) if res["rows"] else None
    return {"status": "success", **res}


def cmd_quartz(args) -> dict:
    from .quartz import export
    kb = _kb(args)
    res = export(kb, Path(args.out))
    say(f"Exported {res['files']} files to {res['content']}.")
    return res


def cmd_kind(args) -> dict:
    from . import convert
    kb = _kb(args)
    if args.action == "show":
        say(kb.kind)
        return {"status": "success", "kind": kb.kind}
    if args.value is None:
        raise KBError("usage: acadus-kb kind set personal --from-user EMAIL | kind set shared --owner EMAIL")
    if args.value == "shared":
        if args.from_user:
            raise KBError("--from-user belongs to `kind set personal`; use --owner EMAIL here")
        res = convert.to_shared(kb, args.owner, keep_notes_as_team_notes=args.keep_notes_as_team_notes)
        say(f"Converted to a shared knowledge base: moved {res['reading_moved']} reading blocks and {res['notes_moved']} notes "
            f"of {res['owner']} into {res['overlay']}.")
    else:
        if args.owner or args.keep_notes_as_team_notes:
            raise KBError("--owner and --keep-notes-as-team-notes belong to `kind set shared`; use --from-user EMAIL here")
        res = convert.to_personal(kb, args.from_user)
        say(f"Converted to a personal knowledge base: restored {res['reading_restored']} reading blocks and "
            f"{res['notes_restored']} notes of {res['from_user']}.")
    return res


def cmd_id(args) -> dict:
    from . import kbid
    from .kb import Lock
    kb = _kb(args)
    if args.create and args.reset:
        raise KBError("use --create or --reset, not both")
    if args.create or args.reset:
        with Lock(kb, "id"):
            before = kbid.get(kb)
            clean = kbid.config_clean(kb)
            if args.reset:
                value, created = kbid.reset(kb), True
            else:
                value, created = kbid.ensure(kb), before is None
            git = kbid.commit_config(
                kb, "Give this knowledge base a new stable id" if args.reset else "Give this knowledge base a stable id",
                clean) if created else {"committed": False}
        say(f"{value}" + ("" if created else " (already set; nothing changed)"))
        if git.get("note"):
            say(f"note: {git['note']}")
        out = {"status": "success", "id": value, "created": created, **({"git": git} if created else {})}
        if args.reset and before:
            out["previous"] = before
        return out
    value = kbid.get(kb)
    if value is None:
        say("This knowledge base has no id. `acadus-kb id --create` writes one to acadus-kb.toml.")
        return {"status": "success", "id": None, "hint": "run `acadus-kb id --create`, or enable an extension that needs one (ideation)"}
    say(value)
    out = {"status": "success", "id": value}
    if not kbid.valid(value):
        out["warning"] = "this is not a well-formed knowledge base id; `acadus-kb id --reset` writes a new one"
        say(f"warning: {out['warning']}")
    return out


def cmd_focus(args) -> dict:
    from . import personal
    from .kb import Store
    kb = _kb(args)
    state = personal.for_kb(kb, _user(args))
    if args.action == "show":
        pass
    elif args.action == "clear":
        state.set_focus_concepts([])
    else:
        if not args.slugs:
            raise KBError("usage: acadus-kb focus set SLUG...")
        known = {e["slug"] for e in Store(kb).registry("concept")}
        unknown = [s for s in args.slugs if s not in known]
        if unknown:
            raise KBError(f"not concepts in this knowledge base: {', '.join(unknown)}")
        state.set_focus_concepts(list(dict.fromkeys(args.slugs)))
    focus = state.focus_concepts()
    say(", ".join(focus) if focus else "No focus concepts.")
    return {"status": "success", "focus": focus}


def cmd_update_assets(args) -> dict:
    from .init import update_assets
    kb = _kb(args)
    written = update_assets(kb.root, force=args.force)
    say(f"Wrote {len(written)} prompt and schema files.")
    return {"status": "success", "written": written}


def _extension_rows(kb) -> dict:
    from . import extensions
    from . import __version__
    on = set(extensions.enabled_names(kb)) if kb else set()
    rows = [{"name": e.name, "version": e.version, "requires": e.requires, "compatible": extensions.compatible(e),
             "enabled": e.name in on, "description": e.description}
            for e in extensions.installed().values()]
    return {"acadus_kb": __version__, "extensions": rows, "missing": extensions.missing(kb) if kb else [],
            "problems": extensions.problems(kb)}


def _set_enabled(kb, names: list[str]) -> None:
    from . import tomledit
    from .config import CONFIG_NAME
    path = kb.root / CONFIG_NAME
    text = path.read_bytes().decode("utf-8") if path.exists() else ""
    try:
        edited = tomledit.set_value(text, "extensions", "enabled", names)
    except tomledit.UnsafeEdit as e:
        raise KBError(f"acadus-kb.toml cannot be edited safely ({e}); set `enabled = {tomledit.literal(names)}` under [extensions] by hand")
    path.write_bytes(edited.encode("utf-8"))


def cmd_extensions(args) -> dict:
    from . import extensions, index
    from .init import copy_extension_assets
    from .kb import Lock, Store
    from .proposals import open_proposals
    action = args.action or "list"
    if action == "list":
        try:
            kb = _kb(args)
        except KBError:
            kb = None
        res = _extension_rows(kb)
        _table([[e["name"], e["version"], e["requires"], "yes" if e["compatible"] else "NO", "yes" if e["enabled"] else "no",
                 e["description"][:50]] for e in res["extensions"]],
               ["name", "version", "requires", "compatible", "enabled", "description"])
        for m in res["missing"]:
            say(f"missing: {m['name']} ({m['reason']})")
        for p in res["problems"]:
            say(f"problem: {p['name']}: {p['reason']}")
        return {"status": "success", **res}
    if not args.name:
        raise KBError(f"usage: acadus-kb extensions {action} NAME")
    kb = _kb(args)
    have = extensions.installed()
    current = extensions.enabled_names(kb)
    if action == "enable":
        ext = have.get(args.name)
        if ext is None:
            raise KBError(f"no extension named {args.name!r} is installed; installed: {', '.join(have) or 'none'}")
        if not extensions.compatible(ext):
            from . import __version__
            raise KBError(f"extension {ext.name} needs acadus-kb {ext.requires}; this is {__version__}")
        if args.name in current:
            return {"status": "no-op", "enabled": current, "reason": f"{args.name} is already enabled"}
        with Lock(kb, f"extensions enable {args.name}"):
            from . import kbid
            clean = kbid.config_clean(kb)           # before the edit: an extension that commits its own config change needs it
            _set_enabled(kb, current + [args.name])
            kb = KB(kb.root)
            kb.config_clean_before_enable = clean
            written = copy_extension_assets(kb.root, ext)
            ignored = extensions.ignore_private(kb, ext)
            hook = extensions.run_on_enable(kb, ext)
            res = index.update(kb, full=True)
        say(f"Enabled {args.name}: {len(written)} schema and prompt files copied.")
        return {"status": "success", "enabled": extensions.enabled_names(kb), "written": written, "index": res,
                **({"gitignored": ignored} if ignored else {}), **({"on_enable": hook} if hook else {})}
    if action == "disable":
        if args.name not in current:
            return {"status": "no-op", "enabled": current, "reason": f"{args.name} is not enabled"}
        with Lock(kb, f"extensions disable {args.name}"):
            ext = have.get(args.name)
            _set_enabled(kb, [n for n in current if n != args.name])
            kb = KB(kb.root)
            res = index.update(kb, full=True)
        out = {"status": "success", "enabled": extensions.enabled_names(kb), "index": res,
               "note": "its record folders and schema copies stay on disk"}
        left = [p["id"] for p in open_proposals(Store(kb)) if ext and p["kind"] in ext.proposal_kinds]
        if left:
            out["warning"] = f"{len(left)} open {args.name} proposals remain; `acadus-kb validate` fails on them until the extension is enabled again or they are rejected or removed (resolved ones are not re-checked)"
            out["open_proposals"] = left
        say(f"Disabled {args.name}.")
        return out
    raise KBError(f"unknown extensions action {action!r}")


def _require_extension(args) -> None:
    """A command that belongs to an extension runs only in a KB that enables it."""
    from . import extensions
    name = getattr(args, "command", None)
    if name in _CORE_NAMES:       # a core command never involves an extension (and needs no discovery)
        return
    if name in extensions.installed():
        kb = _kb(args)
        if name not in {e.name for e in extensions.enabled(kb)}:
            broken = next((m for m in extensions.missing(kb) if m["name"] == name), None)
            if broken:
                raise KBError(f"the {name} extension is enabled but cannot be used: {broken['reason']}")
            raise KBError(f"the {name} extension is not enabled in this knowledge base; "
                          f"run `acadus-kb extensions enable {name}`")


# Parser ------------------------------------------------------------------------------

def _user_option(parser, what: str) -> None:
    parser.add_argument("--user", metavar="EMAIL", help=f"{what} (default: ACADUS_USER; a personal KB ignores it)")


_CORE_NAMES: list[str] | None = None


def _subcommand_names(parser) -> list[str]:
    for action in parser._actions:
        if isinstance(action, argparse._SubParsersAction):
            return list(action.choices)
    return []


def core_command_names() -> list[str]:
    """The core's commands, without any extension's. Built once per process."""
    global _CORE_NAMES
    if _CORE_NAMES is None:
        build_parser(with_extensions=False)
    return list(_CORE_NAMES or [])


class _SearchKinds(tuple):
    """The kinds `search --kind` offers in `--help` (the core's), which also
    accepts a node kind an installed extension declares; `cmd_search` then
    checks it against the KB's enabled extensions."""

    def __contains__(self, item) -> bool:
        if tuple.__contains__(self, item):
            return True
        from . import extensions
        return any(item in e.node_kinds for e in extensions.installed().values())


def build_parser(with_extensions: bool = True) -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="acadus-kb", description="Turn the papers you read into a maintained knowledge graph.")
    p.add_argument("--kb", help="knowledge base root (default: nearest directory with acadus-kb.toml)")
    p.add_argument("-q", "--quiet", action="store_true", help="print only the final JSON line")
    p.add_argument("--version", action="version", version=f"acadus-kb {__import__('acadus_kb').__version__}")
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--kb", default=argparse.SUPPRESS, help=argparse.SUPPRESS)
    common.add_argument("-q", "--quiet", action="store_true", default=argparse.SUPPRESS, help="print only the final JSON line")
    sub = p.add_subparsers(dest="command", required=True)
    _add = sub.add_parser

    def add_parser(name, **kw):
        return _add(name, parents=[common], **kw)

    sub.add_parser = add_parser

    s = sub.add_parser("init", help="create acadus-kb.toml, folders, schemas, git repo")
    s.add_argument("path", nargs="?")
    s.add_argument("--name")
    s.add_argument("--no-git", action="store_true")
    s.add_argument("--kind", choices=["personal", "shared"], default="personal",
                   help="shared: reading state and notes live in per-person overlays that git ignores")
    s.add_argument("--provider", choices=["claude-cli", "codex-cli", "anthropic-sdk", "openai-compatible"],
                   default="claude-cli", help="provider.kind to write; codex-cli also writes the Codex models")
    s.set_defaults(func=cmd_init)

    s = sub.add_parser("doctor", help="check the provider (claude or codex CLI, API key, or endpoint), dependencies, Zotero paths")
    s.add_argument("--smoke", action="store_true",
                   help="make real, cheap model calls: the claude or codex CLI contract checks, or one structured call that records the working mode")
    s.set_defaults(func=cmd_doctor)

    s = sub.add_parser("add", help="intake PDFs, DOIs, arXiv ids, URLs, or .bib files, then run the pipeline for them")
    s.add_argument("items", nargs="+")
    s.add_argument("--status", choices=["unread", "skimmed", "reading", "read"])
    s.add_argument("--on-duplicate", choices=["ask", "skip", "attach", "add"], default="ask",
                   help="what to do with an item that likely duplicates a paper (default: ask in a terminal, else stop)")
    s.add_argument("--decisions", help=argparse.SUPPRESS)
    s.add_argument("--budget-usd", type=budget_arg)
    s.add_argument("--offline", action="store_true")
    s.add_argument("--plan", action="store_true", help="print how many papers would be added and the estimated cost, then stop")
    _user_option(s, "shared KB: the person who receives --status and .bib reading statuses")
    s.set_defaults(func=cmd_add)

    s = sub.add_parser("heal", help="give a paper without full text another source, then rerun its pipeline")
    s.add_argument("paper_id", nargs="?")
    s.add_argument("--list", action="store_true", help="list the papers that are abstract-only or failed")
    s.add_argument("--retry", action="store_true", help="run the acquire ladder again (the default without a source)")
    s.add_argument("--pdf", help="a PDF of the paper")
    s.add_argument("--text", help="a file with the paper's text, or - for stdin")
    s.add_argument("--doi")
    s.add_argument("--arxiv")
    s.add_argument("--url", help="a URL that serves the paper's PDF")
    s.add_argument("--budget-usd", type=budget_arg)
    s.add_argument("--offline", action="store_true")
    s.set_defaults(func=cmd_heal)

    s = sub.add_parser("promote", help="complete candidates at the promotion threshold and promote them now")
    s.add_argument("--kind", choices=["concept", "challenge"])
    s.add_argument("--key", action="append", help="a pending key (repeatable); completes it even if tried before")
    s.add_argument("--budget-usd", type=budget_arg)
    s.set_defaults(func=cmd_promote)

    s = sub.add_parser("dedupe", help="find papers that duplicate each other and file merge proposals")
    s.add_argument("--dry-run", action="store_true", help="report only")
    s.add_argument("--include-possible", action="store_true", help="also file proposals for possible duplicates")
    s.set_defaults(func=cmd_dedupe)

    s = sub.add_parser("sync", help="run every stage over whatever is missing or stale")
    s.add_argument("--plan", action="store_true", help="print what would run and its estimated cost, then stop")
    s.add_argument("--stale-limit", type=int, help="cap re-extraction of stale cards per run")
    s.add_argument("--budget-usd", type=budget_arg, help="stop starting model calls once this much is spent")
    s.add_argument("--offline", action="store_true")
    s.add_argument("--pr", action="store_true", help="push a branch and open a PR (team mode)")
    s.add_argument("--retry-failed", action="store_true", help="run the acquire ladder again for every paper without full text")
    _user_option(s, "shared KB: the person who receives reading statuses that sources set on new papers")
    s.set_defaults(func=cmd_sync)

    s = sub.add_parser("ledger", help="what cards cost this knowledge base and what the paper cache saved")
    s.add_argument("--by", choices=["kb", "model", "day", "user", "producer"], default="kb",
                   help="group the sums (default: kb; model for this knowledge base only, user and producer for --server only)")
    s.add_argument("--server", action="store_true",
                   help="read the org server's ledger instead: your cards and savings, plus those of the KBs you maintain "
                        "(needs cache.url and the token in cache.token_env)")
    s.add_argument("--hosted", metavar="SLUG", help="with --server: only this hosted KB")
    s.add_argument("--days", type=int, metavar="N", help="with --server: only the last N days")
    s.set_defaults(func=cmd_ledger)

    s = sub.add_parser("recard", help="run the card stage again for current cards, for example after a model change")
    s.add_argument("--older-than-model", action="store_true",
                   help="cards whose recorded model differs from provider.model_card")
    s.add_argument("--only", nargs="+", metavar="ID", help="these paper ids")
    s.add_argument("--all", action="store_true", help="every card (needed when neither of the others is given)")
    s.add_argument("--plan", action="store_true", help="print how many cards would be redone and the estimated cost, then stop")
    s.add_argument("--budget-usd", type=budget_arg, help="stop starting model calls once this much is spent")
    s.add_argument("--offline", action="store_true")
    s.set_defaults(func=cmd_recard)

    s = sub.add_parser("mark", help="set a paper's reading status")
    s.add_argument("paper_id")
    s.add_argument("status", choices=["unread", "skimmed", "reading", "read"])
    s.add_argument("--priority", type=float)
    s.add_argument("--layer", metavar="UPSTREAM",
                   help="the upstream whose paper this is (default: this knowledge base's own paper, else the upstream that has it)")
    _user_option(s, "shared KB: whose reading status this is")
    s.set_defaults(func=cmd_mark)

    s = sub.add_parser("cite-check", help="check that the entries of a .bib file are real papers with the right title, year, authors, and venue",
                       description="Looks every entry up in Crossref, arXiv, and OpenAlex and reports verified, mismatch, not_found, or "
                                   "skipped. Inside a knowledge base it also says which papers are in it. Exit code 0: all entries verified "
                                   "or skipped; 1: a mismatch or not_found; 2: usage error. Set ACADUS_KB_MAILTO (or sources.email) to "
                                   "send a contact address to the services.")
    s.add_argument("file", help="the .bib file")
    s.add_argument("--json", action="store_true", help="print the full report as one JSON line instead of one line per problem")
    s.add_argument("--offline", action="store_true", help="use only the knowledge base and the cache of earlier lookups; no network")
    s.add_argument("--timeout", type=float, default=20.0, metavar="S", help="seconds to wait for each request (default: 20)")
    s.add_argument("--only", nargs="+", metavar="KEY", help="check only the entries with these citation keys")
    s.set_defaults(func=cmd_cite_check)

    s = sub.add_parser("submit-check", help="check a manuscript against a venue's rules before submitting",
                       description="Checks the .tex files, the .bib files and the compiled PDF against a venue's rules: page limit, "
                                   "margins, style file, anonymity, leftovers, required sections and references. It never compiles "
                                   "and never changes the manuscript. Needs no knowledge base and no model. Exit code 0: no findings; "
                                   "1: findings; 2: usage error.")
    s.add_argument("file", nargs="?", help="the manuscript's main .tex file")
    s.add_argument("--venue", metavar="ID", help="the venue, such as icml-2027 or icml (default: guessed from the style file)")
    s.add_argument("--venues", action="store_true", help="list the venues, with the guess for FILE if one is given")
    s.add_argument("--pdf", metavar="FILE", help="the compiled PDF (default: next to the .tex file or in build/ or out/)")
    s.add_argument("--json", action="store_true", help="print the full report as one JSON line")
    s.add_argument("--offline", action="store_true", help="look references up in the cache of earlier lookups only; no network")
    s.add_argument("--no-references", action="store_true", help="do not look the references up")
    s.add_argument("--timeout", type=float, default=20.0, metavar="S", help="seconds to wait for each request (default: 20)")
    s.set_defaults(func=cmd_submit_check)

    sub.add_parser("validate", help="run the validation gate over every file").set_defaults(func=cmd_validate)
    sub.add_parser("reindex", help="rebuild .acadus-kb/index.sqlite from the files").set_defaults(func=cmd_reindex)

    s = sub.add_parser("search", help="lexical search with alias expansion")
    s.add_argument("query")
    s.add_argument("--kind", choices=_SearchKinds(["paper", "concept", "challenge", "claim"]))
    s.add_argument("--limit", type=int, default=20)
    s.add_argument("--raw", action="store_true", help="pass the query to FTS5 unchanged")
    _layer_option(s)
    s.set_defaults(func=cmd_search)

    s = sub.add_parser("get", help="the full record for a paper, concept, challenge, or claim id")
    s.add_argument("id")
    s.add_argument("--format", choices=["json", "md"], default="json")
    _layer_option(s)
    _user_option(s, "shared KB: add this person's reading block and notes to a paper")
    s.set_defaults(func=cmd_get)

    s = sub.add_parser("graph", help="typed traversal from a node, or `graph export`")
    s.add_argument("id")
    s.add_argument("--relation")
    s.add_argument("--direction", choices=["out", "in", "both"], default="both")
    s.add_argument("--depth", type=int, default=1)
    s.add_argument("--format", choices=["table", "json", "graphml"], default="table")
    s.add_argument("--out")
    _layer_option(s)
    s.set_defaults(func=cmd_graph)

    s = sub.add_parser("challenges", help="challenges with status and counts")
    s.add_argument("--status", choices=["open", "active", "addressed", "contested", "retired"])
    s.add_argument("--about")
    _layer_option(s)
    s.set_defaults(func=cmd_challenges)

    s = sub.add_parser("contradictions", help="claim pairs joined by contradicts edges")
    s.add_argument("--about")
    _layer_option(s)
    s.set_defaults(func=cmd_contradictions)

    s = sub.add_parser("queue", help="the reading queue with its score breakdown")
    s.add_argument("--n", type=int, default=20)
    _layer_option(s)
    _user_option(s, "shared KB: whose reading state ranks the queue")
    s.set_defaults(func=cmd_queue)

    s = sub.add_parser("brief", help="write briefs/<date>.md: what moved since a date")
    s.add_argument("--since")
    s.add_argument("--out")
    s.add_argument("--budget-usd", type=budget_arg)
    s.add_argument("--offline", action="store_true", help="write the computed skeleton without model prose")
    s.set_defaults(func=cmd_brief)

    s = sub.add_parser("synth", help="regenerate concept state or challenge narratives")
    s.add_argument("kind", nargs="?", choices=["concept", "challenge"])
    s.add_argument("slug", nargs="?")
    s.add_argument("--stale", action="store_true")
    s.add_argument("--budget-usd", type=budget_arg)
    s.set_defaults(func=cmd_synth)

    s = sub.add_parser("delta", help="what a paper changes relative to the rest of the knowledge base")
    s.add_argument("ids", nargs="*")
    s.add_argument("--missing", action="store_true", help="every carded paper without a breakdown")
    s.add_argument("--budget-usd", type=budget_arg)
    s.set_defaults(func=cmd_delta)

    s = sub.add_parser("hygiene", help="run the vocabulary checks and file proposals")
    s.add_argument("--budget-usd", type=budget_arg)
    s.add_argument("--offline", action="store_true")
    s.add_argument("--no-model", action="store_true", help="deterministic checks only")
    s.set_defaults(func=cmd_hygiene)

    s = sub.add_parser("proposals", help="list, show, approve, or reject proposals")
    s.add_argument("action", nargs="?", choices=["list", "show", "approve", "reject"])
    s.add_argument("id", nargs="?")
    s.add_argument("--note")
    s.add_argument("--target", metavar="SLUG", help="approve a remap proposal: the entry of the upstream the mapping should point to")
    s.add_argument("--drop", action="store_true", help="approve a remap proposal: remove the mapping")
    _user_option(s, "whose name a mapping you approve is recorded under (default: ACADUS_USER, else this repository's git email)")
    s.set_defaults(func=cmd_proposals)

    s = sub.add_parser("serve", help="serve mcp: the MCP server on stdio (or HTTP with --http); serve web: the local web UI; "
                                     "serve server: the org server")
    s.add_argument("what", choices=["mcp", "web", "server"])
    s.add_argument("--http", action="store_true", help="mcp: streamable HTTP at /mcp instead of stdio, behind an access token")
    s.add_argument("--host", default="127.0.0.1", help="web, mcp --http, server: bind address (0.0.0.0 only inside a container or on a trusted network)")
    s.add_argument("--port", type=int, default=None, help="web: port (default 8421); mcp --http: port (default 8422); server: port (default 8480)")
    s.add_argument("--config", help="server: server.toml (default: $ACADUS_SERVER_CONFIG, else ./server.toml)")
    s.add_argument("--token", help="web: API token; default is a random one, or ACADUS_WEB_TOKEN. "
                                   "mcp --http: access token; default is a random one, or ACADUS_MCP_TOKEN")
    s.add_argument("--open", action="store_true", help="web: open the browser")
    s.add_argument("--layer", metavar="LAYER", help="mcp: the layers a tool reads when its call names none (default: all)")
    s.add_argument("--read-only", action="store_true",
                   help="mcp: offer only the tools that neither write nor call a model; the rest are not listed and a call is refused")
    _user_option(s, "shared KB: whose reading state and notes the server shows and changes")
    s.add_argument("--no-user", action="store_true", help=argparse.SUPPRESS)     # no identity, not even ACADUS_USER (a reply with no user)
    s.set_defaults(func=cmd_serve)

    s = sub.add_parser("ask", help="answer a question from the knowledge base and print the tool calls it made")
    s.add_argument("question")
    s.add_argument("--about", metavar="ID", help="focus on a paper, concept, or challenge")
    s.add_argument("--json", action="store_true", help="print only the JSON result")
    _layer_option(s, "answer from")
    _user_option(s, "shared KB: whose reading state and notes the answer can see")
    s.set_defaults(func=cmd_ask)

    s = sub.add_parser("kind", help="show the knowledge base kind, or convert it: personal (state in the records) or shared (per-person overlay)")
    s.add_argument("action", choices=["show", "set"])
    s.add_argument("value", nargs="?", choices=["personal", "shared"])
    s.add_argument("--owner", metavar="EMAIL", help="set shared: the person whose reading state and notes move into the overlay")
    s.add_argument("--from-user", metavar="EMAIL", help="set personal: the person whose overlay becomes the reading state in the records")
    s.add_argument("--keep-notes-as-team-notes", action="store_true",
                   help="set shared: leave each paper's ## Notes in the record as team notes instead of moving it to the owner")
    s.set_defaults(func=cmd_kind)

    s = sub.add_parser("focus", help="show, set, or clear the concepts the reading queue favours")
    s.add_argument("action", choices=["show", "set", "clear"])
    s.add_argument("slugs", nargs="*", metavar="SLUG")
    _user_option(s, "shared KB: whose focus concepts these are")
    s.set_defaults(func=cmd_focus)

    s = sub.add_parser("agent", help="install the acadus-kb skill and MCP server into Claude Code or Codex")
    s.add_argument("action", choices=["install", "uninstall"])
    s.add_argument("agent", choices=["claude", "codex"])
    s.add_argument("--scope", choices=["user", "project", "local"], default="user",
                   help="claude: user config, ./.mcp.json, or this directory in your own config (local)")
    s.add_argument("--docker", metavar="CONTAINER", help="reach the MCP server with docker exec in this container")
    s.add_argument("--name", default="acadus-kb", help="the MCP server's name, to register more than one knowledge base")
    s.add_argument("--read-only", action="store_true",
                   help="install: register the server as `serve mcp --read-only`, so the agent can read the knowledge base and cannot write to it")
    s.add_argument("--dry-run", action="store_true")
    s.set_defaults(func=cmd_agent)

    s = sub.add_parser("sql", help="read-only, row-capped SQL against the index; upstream mirrors are attached as up_<name>")
    s.add_argument("query")
    s.add_argument("--limit", type=int, default=200)
    s.add_argument("--layer", metavar="LAYER", help="which upstream mirrors to attach: an upstream's name, a comma list, "
                   "or all (default: all); the local index is always main")
    s.set_defaults(func=cmd_sql)

    s = sub.add_parser("pull", help="fetch the snapshot of each upstream (or one) into .acadus-kb/upstreams/ and index it")
    s.add_argument("name", nargs="?", help="an upstream's name (default: every upstream; also removes mirrors of upstreams no longer configured)")
    s.add_argument("--force", action="store_true", help="download again even when the upstream has not changed")
    s.add_argument("--offline", action="store_true", help="do not touch the network (local-folder upstreams still pull)")
    s.set_defaults(func=cmd_pull)

    s = sub.add_parser("mappings", help="vocabulary mappings to upstreams: suggest new ones, list them, export SSSOM, or reconcile after a pull")
    s.add_argument("action", choices=["suggest", "list", "export", "reconcile"])
    s.add_argument("upstream", nargs="?", help="an upstream's name (default: every upstream)")
    s.add_argument("--plan", action="store_true", help="suggest: show how many entries go to the model and what it would cost, then stop")
    s.add_argument("--budget-usd", type=budget_arg, help="suggest: stop calling the model when this much is spent")
    s.add_argument("--again", action="store_true", help="suggest: ask the model again about entries it already saw with the same input")
    s.add_argument("--subject", metavar="SLUG", help="list: only the mappings of this local concept or challenge")
    s.add_argument("--sssom", action="store_true", help="export: write SSSOM TSV (the only format)")
    s.add_argument("--out", metavar="FILE", help="export: where to write (default: .acadus-kb/exports/)")
    _user_option(s, "the person recorded on what reconcile and suggest write (default: ACADUS_USER)")
    s.set_defaults(func=cmd_mappings)

    s = sub.add_parser("upstreams", help="list the subscribed upstreams and when each was last pulled")
    s.set_defaults(func=cmd_upstreams)

    s = sub.add_parser("copy", help="import a paper of an upstream into this knowledge base, taking its card from the mirror when possible")
    s.add_argument("ref", metavar="UPSTREAM:PAPER_ID", help="the upstream and the paper's id there (the upstream may be left out when only one holds it)")
    s.add_argument("--pdf", metavar="FILE", help="your own copy of the paper, used for its text instead of fetching it")
    s.add_argument("--plan", action="store_true", help="say whether the card can come from the upstream and what a fresh card would cost, then stop")
    s.add_argument("--budget-usd", type=budget_arg)
    s.add_argument("--offline", action="store_true")
    _user_option(s, "shared KB: the person who receives the copy's reading status")
    s.set_defaults(func=cmd_copy)

    s = sub.add_parser("contribute", help="send a paper, concept, or challenge of this knowledge base to an upstream, for its maintainers to review")
    what = s.add_subparsers(dest="what", required=True)
    for name, ref, extra in (("paper", "ID", "a paper of this knowledge base"), ("concept", "SLUG", "a concept"),
                             ("challenge", "SLUG", "a challenge")):
        w = what.add_parser(name, parents=[common], help=f"contribute {extra}")
        w.add_argument("ref", metavar=ref)
        w.add_argument("--to", required=True, metavar="UPSTREAM", help="the upstream's name in [[upstreams]]")
        if name == "paper":
            w.add_argument("--team-notes", action="store_true",
                           help="send your notes on the paper as team notes, which everyone who reads the upstream sees "
                                "(shown in --plan first; without it no notes are sent)")
            w.add_argument("--pdf", metavar="FILE", help="send your copy of the PDF too (default: none; the upstream fetches the text)")
        w.add_argument("--plan", action="store_true", help="show exactly what would be sent, then stop")
        w.add_argument("--user", metavar="EMAIL", help="who contributes to a folder upstream (default: ACADUS_USER, then "
                                                       "git config user.email; a server uses the token's account)")
        w.set_defaults(func=cmd_contribute)

    s = sub.add_parser("contributions", help="what you contributed to your upstreams and what became of it")
    s.add_argument("--to", metavar="UPSTREAM", help="only this upstream")
    s.add_argument("--offline", action="store_true", help="do not ask the servers; show the last known status")
    s.add_argument("--user", metavar="EMAIL", help="whose contributions to list in a folder upstream (default: ACADUS_USER, "
                                                   "then git config user.email)")
    s.set_defaults(func=cmd_contributions)

    s = sub.add_parser("quartz", help="export the knowledge base as a Quartz content folder")
    s.add_argument("action", choices=["export"])
    s.add_argument("out")
    s.set_defaults(func=cmd_quartz)

    s = sub.add_parser("update-assets", help="copy packaged prompts and schemas into the knowledge base")
    s.add_argument("--force", action="store_true", help="overwrite local edits")
    s.set_defaults(func=cmd_update_assets)

    s = sub.add_parser("id", help="print this knowledge base's id (kb-...), or write one with --create")
    s.add_argument("--create", action="store_true", help="write an id to acadus-kb.toml when there is none")
    s.add_argument("--reset", action="store_true", help="write a new id (for a copy that became its own knowledge base)")
    s.set_defaults(func=cmd_id)

    s = sub.add_parser("extensions", help="list the installed extensions, or enable or disable one in this knowledge base")
    s.add_argument("action", nargs="?", choices=["list", "enable", "disable"])
    s.add_argument("name", nargs="?", help="the extension, for enable and disable")
    s.set_defaults(func=cmd_extensions)

    from .server.cli import add_parser as add_server_parser, cmd_server
    add_server_parser(sub, cmd_server)
    if with_extensions:
        from . import extensions
        for name, ext in extensions.installed().items():
            if ext.cli is None:
                continue
            s = sub.add_parser(name, help=ext.description or f"the {name} extension")
            inner = s.add_subparsers(dest=f"{name}_command", required=True)
            plain = inner.add_parser

            def with_common(add):
                """`add` (a subparsers action's `add_parser`) made to give each parser it adds the `--kb` and `-q`
                options, and the same to the subparsers that parser makes, so `-q` works after any nested command."""
                def add_with(cmd, **kw):
                    parser = add(cmd, **{**kw, "parents": [*kw.get("parents", []), common]})
                    make = parser.add_subparsers

                    def nested(**skw):
                        action = make(**skw)
                        action.add_parser = with_common(action.add_parser)
                        return action
                    parser.add_subparsers = nested
                    return parser
                return add_with
            inner.add_parser = with_common(plain)
            try:
                ext.cli(inner)
            except Exception as e:      # a broken extension loses its command, nothing else
                sub._name_parser_map.pop(name, None)
                sub._choices_actions[:] = [a for a in sub._choices_actions if a.dest != name]
                extensions.report(name, f"its CLI hook raised {extensions.describe(e)}", kind="cli")
    else:
        global _CORE_NAMES
        _CORE_NAMES = _subcommand_names(p)
    return p


def _command_word(argv: list[str]) -> str | None:
    """The first non-option word of the command line, which names the command."""
    skip = False
    for tok in argv:
        if skip:
            skip = False
        elif tok == "--kb":
            skip = True
        elif not tok.startswith("-"):
            return tok
    return None


def main(argv: list[str] | None = None) -> int:
    global QUIET
    words = list(sys.argv[1:] if argv is None else argv)
    # A core command never needs the installed extensions, so discovery (which imports them) is skipped.
    parser = build_parser(with_extensions=False)
    if _command_word(words) not in _CORE_NAMES:
        parser = build_parser()
    args = parser.parse_args(argv)
    QUIET = args.quiet
    # `serve mcp` on stdio speaks the protocol on stdout, so its status line (above all a startup failure)
    # goes to stderr, where an MCP client logs it, and only the exit code says how it ended.
    out = sys.stderr if _is_stdio_mcp(args) else None
    try:
        _require_extension(args)
        result = args.func(args)
        if isinstance(result, int):       # a command that prints its own report and picks its exit code (cite-check)
            return result
    except KBError as e:
        return emit({"status": "failure", "reason": str(e)}, out)
    except KeyboardInterrupt:
        return emit({"status": "failure", "reason": "interrupted"}, out)
    return emit(result if isinstance(result, dict) else {"status": "success"}, out)


def _is_stdio_mcp(args) -> bool:
    return (getattr(args, "func", None) is cmd_serve and getattr(args, "what", None) == "mcp"
            and not getattr(args, "http", False))


if __name__ == "__main__":
    sys.exit(main())
