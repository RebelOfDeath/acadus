"""`acadus-kb ideation ...`: what a person does with ideas. Every writing command takes the KB's lock, stages its
change on a `Store`, and lets the validation gate decide before anything lands; like `proposals approve`, it
leaves the git commit to the person (or to the next sync)."""
from __future__ import annotations

import json
import sys
from pathlib import Path

from acadus_kb import apply, cli as core_cli, index
from acadus_kb.kb import KB, KBError, Lock, Store
from acadus_kb.proposals import open_proposals
from acadus_kb.tools import Ctx
from acadus_kb.validate import Validator

from . import converse, model, ops, recap, sessions, sharing, tools as itools, view
from . import results as rres
from . import trajectory as traj
from .grounding import Grounder, entry_of
from .proposals import KINDS_REQUIRED

say = core_cli.say


def _kb(args) -> KB:
    return KB.find(Path(args.kb) if getattr(args, "kb", None) else None)


def _user(args) -> str | None:
    return getattr(args, "user", None) or None


def _may(kb: KB, who: str, action: str, **what) -> None:
    """The CLI runs on a folder and knows no role, so the person acting counts as a maintainer (docs/agents/kb/ideation.md,
    "Sharing and roles"); the check is here so every write path asks `sharing.may` the same way."""
    sharing.check(kb, who, None, action, **what)


def _write(kb: KB, label: str, fn) -> dict:
    """Runs `fn(store)` under the lock, commits it through the validator, and refreshes the index. `fn` returns
    the result dict; a validation failure is a failure result with the errors."""
    with Lock(kb, f"ideation {label}"):
        store = Store(kb)
        result = fn(store)
        res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {"status": "failure", "errors": res["errors"][:50], "staging": res.get("staging")}
    index.update(kb)
    return {"status": "success", **result}


def _table(rows: list[list], headers: list[str]) -> None:
    if not rows:
        return
    widths = [min(60, max(len(str(h)), *(len(str(r[i])) for r in rows))) for i, h in enumerate(headers)]
    for r in [headers, *rows]:
        say("  ".join(str(v)[:w].ljust(w) for v, w in zip(r, widths)).rstrip())


def _brief(fm: dict) -> dict:
    return {"id": fm["idea_id"], "type": fm["type"], "status": fm["status"], "version": fm["version"], "title": fm["title"]}


def cmd_new(args) -> dict:
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "create_idea")
    res = _write(kb, "new", lambda s: {"idea": _brief(ops.create(
        s, type=args.type, title=args.title, statement=args.statement, who=who, status=args.status))})
    if res["status"] == "success":
        say(f"Created {res['idea']['id']} ({res['idea']['type']}, {res['idea']['status']}). {model.NO_GROUNDING}")
    return res


def cmd_list(args) -> dict:
    kb = _kb(args)
    res = view.list_ideas(kb, type=args.type, status=args.status, author=args.author, about=args.about,
                          stale=True if args.stale else None, limit=args.limit, layer=core_cli._layer(args))
    layered = "layers" in res
    _table([[*([i["layer"]] if layered else []), i["id"], i["type"], i["status"], f"v{i['version']}", i["title"],
             i["accepted_grounding"]] for i in res["ideas"]],
           [*(["layer"] if layered else []), "id", "type", "status", "version", "title", "grounding"])
    for w in res.get("warnings") or []:
        say(f"warning: {w}")
    return {"status": "success", **res}


def cmd_show(args) -> dict:
    kb = _kb(args)
    res = view.idea_view(kb, args.id, layer=core_cli._layer(args))
    say(res["markdown"].rstrip())
    if res.get("note"):
        say(f"\n{res['note']}")
    stale = [e for e in res["grounding"] if e.get("stale")]
    for e in stale:
        say(f"stale: {e['target']} ({e['layer']}): {e['reason']}")
    return {"status": "success", **{k: v for k, v in res.items() if k != "markdown"}}


def cmd_edit(args) -> dict:
    kb = _kb(args)
    if args.statement is None and args.type is None and args.title is None:
        raise KBError("nothing to change: give --statement, --type, or --title")
    who = ops.who(kb, _user(args))
    _may(kb, who, "edit", idea=args.id)
    res = _write(kb, "edit", lambda s: ops.edit(s, args.id, who=who, statement=args.statement, type=args.type,
                                                  title=args.title))
    if res["status"] != "success":
        return res
    fm = res.pop("frontmatter")
    res["idea"] = _brief(fm)
    if not res["changed"]:
        res["status"] = "no-op"
        say(f"{args.id}: nothing changed.")
    elif res["version_moved"]:
        say(f"{args.id}: version {res['previous_version']} to {fm['version']}.")
    else:
        say(f"{args.id}: changed; the version stays {fm['version']}.")
    return res


def cmd_status(args) -> dict:
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "status", idea=args.id)
    res = _write(kb, "status", lambda s: ops.set_status(s, args.id, args.value, who))
    if res["status"] == "success":
        fm = res.pop("frontmatter")
        res["idea"] = _brief(fm)
        say(f"{args.id}: {res['previous']} to {fm['status']}.")
    return res


def cmd_link(args) -> dict:
    kb = _kb(args)
    _may(kb, ops.who(kb, _user(args)), "link", idea=args.id)       # a person acts: an unidentified call is refused
    if args.remove:
        res = _write(kb, "link", lambda s: ops.remove_link(s, args.id, args.target, args.relation, args.layer))
    else:
        if not args.relation:
            raise KBError(f"--relation is required: one of {', '.join(model.LINK_RELATIONS)}")
        res = _write(kb, "link", lambda s: ops.add_link(s, args.id, args.target, args.relation, args.version, args.layer))
    if res["status"] == "success":
        fm = res.pop("frontmatter")
        res["idea"] = _brief(fm)
        res["links"] = fm["links"]
        say(f"{args.id}: {len(fm['links'])} link(s).")
    return res


def cmd_ground(args) -> dict:
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "ground", idea=args.id)
    entry = entry_of(args.target, args.relation, args.evidence, args.layer or model.LOCAL, args.location,
                     target_kind=args.target_kind, by=who, at=model.stamp())

    def run(store):
        out = ops.ground(store, Grounder(kb, store), args.id, entry, replace=args.replace)
        res = {"idea": _brief(out["frontmatter"]), "changed": out["changed"]}
        if out["warning"]:
            res["warnings"] = [out["warning"]]
        if out["replaced"]:
            res["replaced"] = {"by": who, "entry": out["replaced"]}
        return res
    res = _write(kb, "ground", run)
    if res["status"] == "success":
        say(f"{args.id}: grounded on {args.target} ({args.relation}).")
        for w in res.get("warnings") or []:
            say(f"warning: {w}")
    return res


def cmd_unground(args) -> dict:
    kb = _kb(args)
    _may(kb, ops.who(kb, _user(args)), "unground", idea=args.id)

    def run(store):
        out = ops.unground(store, args.id, args.target, args.layer, args.relation)
        return {"idea": _brief(out["frontmatter"]), "removed": out["removed"]}
    res = _write(kb, "unground", run)
    if res["status"] == "success":
        say(f"{args.id}: removed {res['removed']} grounding entr{'y' if res['removed'] == 1 else 'ies'}.")
    return res


def cmd_fork(args) -> dict:
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "create_idea")

    def run(store):
        old, _ = ops.load(store, args.id)
        fm = ops.create(store, type=args.type or old["type"], title=args.title or old["title"],
                        statement=args.statement or old["statement"], who=who,
                        links=[{"idea": args.id, "relation": "derived-from", "version": old["version"]}])
        return {"idea": _brief(fm), "derived_from": {"idea": args.id, "version": old["version"]}}
    res = _write(kb, "fork", run)
    if res["status"] == "success":
        say(f"Forked {args.id}@{res['derived_from']['version']} into {res['idea']['id']}. {model.NO_GROUNDING}")
    return res


def cmd_check(args) -> dict:
    """Re-checks every accepted grounding entry against its target now. Free and read-only."""
    kb = _kb(args)
    store = Store(kb)
    ids = [args.id] if args.id else ops.ids(store)
    grounder, problems, checked = Grounder(kb, store), [], 0
    for iid in ids:
        fm, _ = ops.load(store, iid)
        for e in fm["grounding"]:
            if e["state"] != "accepted":
                continue
            checked += 1
            res = grounder.check(e, strict=False)
            if res.status != "ok":
                problems.append({"idea": iid, "target": e["target"], "layer": e["layer"], "relation": e["relation"],
                                 "problem": {"missing": "stale: the target is gone", "mismatch": "stale: the quote does not hold",
                                             "unavailable": "unverified: the layer cannot be read"}[res.status],
                                 "reason": res.message})
    for p in problems:
        say(f"{p['idea']}: {p['target']} ({p['layer']}, {p['relation']}): {p['problem']}; {p['reason']}")
    say(f"Checked {checked} accepted entries in {len(ids)} ideas: {len(problems)} do not hold.")
    return {"status": "success", "ideas": len(ids), "checked": checked, "problems": problems}


def _ideation_proposals(kb) -> list[dict]:
    return sorted((p for p in open_proposals(Store(kb)) if p["kind"] in KINDS_REQUIRED), key=lambda p: p["created_at"])


def cmd_suggestions(args) -> dict:
    kb = _kb(args)
    rows = [{"id": p["id"], "kind": p["kind"], "summary": p["summary"], "created_by": p.get("created_by"),
             "created_at": p["created_at"], "rationale": p["rationale"], "patch": p["patch"]}
            for p in _ideation_proposals(kb)]
    _table([[p["id"], p["kind"], p["summary"]] for p in rows], ["id", "kind", "summary"])
    return {"status": "success", "suggestions": rows}


def _ideation_proposal(kb, pid: str) -> dict:
    p = apply.show(kb, pid)
    if p["kind"] not in KINDS_REQUIRED:
        raise KBError(f"{pid} is a {p['kind']} proposal, not an ideation one; use `acadus-kb proposals`")
    return p


def cmd_accept(args) -> dict:
    kb = _kb(args)
    p = _ideation_proposal(kb, args.id)
    edits = {}
    for flag, key in (("label", "title"), ("statement", "statement"), ("type", "type")):
        value = getattr(args, flag)
        if value is not None:
            if p["kind"] != "ideation-suggest":
                raise KBError(f"--{flag} edits an ideation-suggest proposal; {args.id} is {p['kind']}")
            edits[key] = value
    who = ops.who(kb, _user(args))
    _may(kb, who, "accept", proposal=p)
    res = apply.approve(kb, args.id, note=args.note, user=who, edits=edits or None)
    if res.get("status") == "success":
        idea = (res.get("applied") or {}).get("idea")
        say(f"Accepted {args.id}" + (f": {idea}." if idea else "."))
    return res


def cmd_drop(args) -> dict:
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    p = _ideation_proposal(kb, args.id)
    _may(kb, who, "drop", proposal=p)
    res = apply.reject(kb, args.id, note=sharing.drop_note(p, who, args.note))
    if res.get("status") == "success":
        say(f"{'Withdrew' if sharing.drop_note(p, who, None).startswith('withdrawn') else 'Dropped'} {args.id}.")
    return res


# Filing proposals ------------------------------------------------------------------------

def _filed(res: dict) -> dict:
    """Says which proposal a filing command made (the proposal id is also `proposal` in the JSON result)."""
    if res.get("status") == "success":
        say(f"Filed {res['proposal']} for a person to accept or drop; nothing was applied." if res.get("filed")
            else f"{res['proposal']}: {res.get('note', 'not filed again')}")
        for e in res.get("unverified_grounding") or []:
            say(f"warning: the evidence for {e['target']} does not check today: {e['reason']}")
    return res


def _file(args, name: str, **given) -> dict:
    """Runs an MCP tool's handler for the person acting. The filer is recorded by name, as `ideation edit` over MCP
    records its person, so the filer can withdraw the proposal; the validation, the patch, and the result are the
    tool's own."""
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "create_idea")        # a folder knows no role: the person acting may file (a hosted KB checks the role)
    return _filed(getattr(itools, name).handler(kb, Ctx(user=who, role=None, source=who), **given))


def _json_arg(text: str | None, what: str):
    """`--grounding` takes JSON, or `@FILE` to read it from a file, or `@-` for stdin."""
    if text is None:
        return None
    if text.startswith("@"):
        text = sys.stdin.read() if text == "@-" else Path(text[1:]).read_text(encoding="utf-8")
    try:
        return json.loads(text)
    except ValueError as e:
        raise KBError(f"{what} is not valid JSON: {e}")


def _links(values: list[str] | None, flag: str, remove: bool) -> list[dict] | None:
    out = []
    for v in values or []:
        idea, _, rest = v.partition(":")
        if remove:
            out.append({"idea": idea, **({"relation": rest} if rest else {})})
            continue
        relation, _, version = rest.partition(":")
        if not relation:
            raise KBError(f"{flag} takes IDEA:RELATION or IDEA:RELATION:VERSION, not {v!r}")
        try:
            out.append({"idea": idea, "relation": relation, **({"version": int(version)} if version else {})})
        except ValueError:
            raise KBError(f"{flag} version must be a number, not {version!r}")
    return out or None


def cmd_suggest(args) -> dict:
    return _file(args, "idea_suggest", type=args.type, label=args.title, statement=args.statement,
                 rationale=args.rationale, grounding=_json_arg(args.grounding, "--grounding"),
                 session=args.session, turns=args.turns)


def cmd_propose_edit(args) -> dict:
    return _file(args, "idea_edit", idea_id=args.id, rationale=args.rationale, label=args.title,
                 statement=args.statement, type=args.type, status=args.status,
                 add_links=_links(args.add_link, "--add-link", False),
                 remove_links=_links(args.remove_link, "--remove-link", True))


def cmd_propose_ground(args) -> dict:
    return _file(args, "idea_ground", idea_id=args.id, target=args.target, relation=args.relation,
                 evidence=args.evidence, rationale=args.rationale, layer=args.layer, location=args.location,
                 target_kind=args.target_kind)


# Sessions --------------------------------------------------------------------------------

def _seed_arg(text: str | None) -> str | None:
    """`--seed` takes the text, or `@FILE` to read it from a file, or `@-` for stdin."""
    if text is None or not text.startswith("@"):
        return text
    try:
        return sys.stdin.read() if text == "@-" else Path(text[1:]).read_text(encoding="utf-8")
    except OSError as e:
        raise KBError(f"cannot read the seed: {e}")


def cmd_session_new(args) -> dict:
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "create_session")
    seed, source = _seed_arg(getattr(args, "seed", None)), getattr(args, "seed_source", None)
    title = args.title or f"Conversation of {model.stamp()[:10]}"
    kind = "group" if getattr(args, "group", False) else "chat"
    if kind == "group" and not kb.is_shared:
        raise KBError(sessions.NOT_SHARED)
    res = _write(kb, "session new", lambda s: {"session": sessions.create(
        s, title=title, who=who, kind=kind, seed=seed, source=source, seed_limit=converse.settings(kb)["max_seed_chars"])})
    if res["status"] != "success":
        return res
    fm = res.pop("session")
    res.update(session=fm["session_id"], title=fm["title"], kind=fm["kind"])
    if fm.get("seed"):
        res["seeded"] = True
    say(f"Started {'group session ' if kind == 'group' else ''}{fm['session_id']}: {fm['title']}."
        + (" It opens with the seed you gave; no model was called." if fm.get("seed") else ""))
    if kb.is_shared:
        res["visibility"] = "visible to every reader of this knowledge base"
        say(f"This knowledge base is shared: the session is {res['visibility']}. "
            "Keep private thinking in a personal knowledge base that subscribes to it.")
    say(f"Talk with: acadus-kb ideation say {fm['session_id']} \"...\"")
    return res


def cmd_session_list(args) -> dict:
    res = view.list_sessions(_kb(args), limit=args.limit)
    _table([[s["id"], s["kind"], s["status"], s["turns"], s["suggested"], s["title"]] for s in res["sessions"]],
           ["id", "kind", "status", "turns", "suggested", "title"])
    return {"status": "success", **res}


def cmd_session_show(args) -> dict:
    kb = _kb(args)
    if sessions.exists(Store(kb), args.id):
        converse.flush(kb, args.id)         # a reply an earlier turn could not write goes in first
    try:
        me = ops.who(kb, _user(args)) if kb.is_shared else None        # to show your own private notes; no identity is no notes
    except KBError:
        me = None
    res = view.session_view(kb, args.id, user=me)
    if res.get("my_notes"):
        say(f"Your private notes on this session:\n{res['my_notes'].strip()}\n")
    if res["closed"]:
        say(f"{args.id} is closed: it takes no new turns.\n")
    seed = res["frontmatter"].get("seed")
    if seed:
        say(f"Context ({seed['by']}, {seed['at']}{', from ' + seed['source'] if seed.get('source') else ''})\n{seed['text']}\n")
    state = converse.turn_state(kb, args.id)
    if state:
        say(f"{state.get('by') or 'someone'} is speaking here now (since {state['since']}).\n")
    for t in res["turns"]:
        say(f"[{t['n']}] {t['speaker']}{' (recap)' if t.get('kind') == sessions.RECAP else ''} ({t['at']})\n{t['text']}\n")
    for s in res["suggestions"]:
        say(f"suggestion {s['proposal']}: {s['status']}" + (f" ({s['idea']})" if s.get("idea") else "")
            + (f": {s['summary']}" if s.get("summary") else ""))
    return {"status": "success", **{k: v for k, v in res.items() if k != "sections"}}


def cmd_session_recap(args) -> dict:
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "recap")
    if args.plan:
        res = recap.plan(kb, args.id, who)
        say(f"Plan for a recap of {args.id}: {res['model']} would read {res['turns_read']} turns"
            f"{' and the last recap' if res['earlier_recap'] else ''} and {res['ideas']} accepted ideas "
            f"({res['input_chars']} characters).")
        say(f"Estimated cost ${res['estimate_usd']:.3f}; the recap budget is ${res['recap_budget_usd']:.2f}"
            f"{'' if res['within_budget'] else ' (the estimate is over it, so the call would be refused)'}. "
            "No model was called and nothing was stored.")
        return res
    res = recap.recap(kb, args.id, who)
    if res["status"] != "success":
        say(f"Failed: {res.get('error')}")
        return res
    say(f"[{res['turn']}] recap\n{res['text']}\n")
    for n in res["notes"]:
        say(f"note: {n}")
    say(f"[${res['cost_usd']:.3f} of ${res['budget_usd']:.2f}]")
    return res


def _cmd_session_status(args, status: str) -> dict:
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "close", session=args.id)
    with converse.exclusive(kb, args.id, who):
        res = _write(kb, f"session {status}", lambda s: sessions.set_status(s, args.id, status))
    if res["status"] != "success":
        return res
    fm = res.pop("session")
    res.update(session=args.id, closed=sessions.status_of(fm) == "closed")
    verb = "Closed" if status == "closed" else "Reopened"
    say(f"{verb} {args.id}." if res["changed"] else f"{args.id} is already {'closed' if status == 'closed' else 'open'}.")
    return res


def cmd_session_close(args) -> dict:
    return _cmd_session_status(args, "closed")


def cmd_session_reopen(args) -> dict:
    return _cmd_session_status(args, "open")


def cmd_say(args) -> dict:
    kb = _kb(args)
    _may(kb, ops.who(kb, _user(args)), "say", session=args.session)
    text = sys.stdin.read() if args.text == "-" else args.text
    if args.plan:
        res = converse.plan(kb, args.session, text, _user(args))
        say(f"Plan for {args.session}: reply by {res['reply_model']} through {res['engine']}, extraction by "
            f"{res['extract_model']}.")
        say(f"The model would read {res['context_turns']} earlier turns and a fact pack of {res['fact_pack']['records']} "
            f"records ({res['fact_pack']['chars']} characters; {res['fact_pack']['note']}).")
        e = res["estimate"]
        say(f"Estimated cost ${e['total_usd']:.3f} (reply ${e['reply_usd']:.3f}, extraction ${e['extract_usd']:.3f}); "
            f"the turn budget is ${res['turn_budget_usd']:.2f}. No model was called and nothing was stored.")
        return res

    def tap(ev: dict) -> None:
        if core_cli.QUIET:
            return
        if ev["type"] == "tool_use":
            print(f"  tool: {ev['name']}({', '.join(f'{k}={v!r}' for k, v in (ev.get('input') or {}).items())[:160]})",
                  file=sys.stderr, flush=True)
    res = converse.turn(kb, args.session, text, _user(args), emit=tap)      # appends any pending reply first
    if res["status"] != "success":
        say(f"Failed: {res.get('error')}")
        for n in res.get("notes") or []:
            say(n)
        return res
    say(f"[{res['reply']['turn']}] assistant\n{res['reply']['text']}\n")
    for f in res["suggested"]:
        say(f"suggested {f['proposal']}: {f['type']}, {f['label']} ({f['grounding']} grounding)")
    for d in res["dropped"]:
        say(f"not filed ({d['what']}): {d['label']}" + (f" on {d['target']}" if d.get("target") else "") + f": {d['reason']}")
    for n in res["notes"]:
        say(f"note: {n}")
    if res["suggested"]:
        say("See them with `acadus-kb ideation suggestions`; accept or drop each by its id.")
    say(f"[${res['cost_usd']:.3f} of ${res['budget_usd']:.2f}]")
    return res


# Author ids ----------------------------------------------------------------------------------

def cmd_authors_map(args) -> dict:
    """Rewrites one recorded person id into another everywhere ideation records people (see `authors.map_ids`)."""
    from . import authors
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "map-authors")
    old, new = args.old.strip(), args.new.strip()
    if not old or not new:
        raise KBError("give the id to replace and the id that replaces it")
    if args.plan:
        counts = authors.map_ids(Store(kb), old, new)
        counts["transcripts"] = authors.map_transcripts(kb, old, new, write=False)
        say(f"Would rewrite {sum(counts.values())} place(s) from {old} to {new}: "
            + (", ".join(f"{n} in {k}" for k, n in counts.items() if n) or "nothing found") + ". Nothing was written.")
        return {"status": "success", "plan": True, "old": old, "new": new, "counts": counts}
    res = _write(kb, "authors map", lambda s: {"counts": authors.map_ids(s, old, new)})
    if res["status"] == "success":
        res["counts"]["transcripts"] = authors.map_transcripts(kb, old, new)
        say(f"Rewrote {sum(res['counts'].values())} place(s) from {old} to {new}: "
            + (", ".join(f"{n} in {k}" for k, n in res["counts"].items() if n) or "nothing found") + ".")
    return {**res, "old": old, "new": new}


# Results and the trajectory ----------------------------------------------------------------

def cmd_result_add(args) -> dict:
    kb = _kb(args)
    who = ops.who(kb, _user(args))
    _may(kb, who, "record-result")
    exports = [rres.load_export(f) for f in args.run]
    bundle = rres.load_bundle(args.experiment) if args.experiment else None
    res = rres.record(kb, tests=args.tests, outcome=args.outcome, statement=args.statement, exports=exports, who=who,
                       allow_failed=args.allow_failed_runs, experiment=bundle)
    if res["status"] != "success":
        return res
    r, prop = res["result"], res["status_proposal"]
    say(f"Recorded {r['id']}: {r['outcome']} for {r['tests_ref']} ({r['runs']} run{'s' if r['runs'] != 1 else ''}"
        + (f", experiment {r['experiment']}" if r.get("experiment") else "") + ").")
    if prop and prop["filed"]:
        say(f"Filed {prop['proposal']}: {prop['previous']} to {prop['status']} for a person to approve.")
    elif prop:
        say(f"No new proposal: the same status proposal was already {prop['already']}.")
    return res


def cmd_result_list(args) -> dict:
    res = view.list_results(_kb(args), idea=args.idea, limit=args.limit)
    _table([[r["id"], r["idea"], f"v{r['version']}", r["outcome"], r["runs"], "orphaned" if r["orphaned"] else "",
             " ".join(r["statement"].split())] for r in res["results"]],
           ["id", "idea", "version", "outcome", "runs", "note", "statement"])
    return {"status": "success", **res}


def cmd_result_show(args) -> dict:
    res = view.result_view(_kb(args), args.id)
    say(res["markdown"].rstrip())
    for r in res["runs"]:
        say(f"{r['ref']}: {r['reproducibility']['note']}")
    if res.get("note"):
        say(f"\n{res['note']}")
    return {"status": "success", **{k: v for k, v in res.items() if k != "markdown"}}


def cmd_contribute(args) -> dict:
    from acadus_kb.contribute import contribute_extension
    kb = _kb(args)
    if not args.plan:
        _may(kb, ops.who(kb, _user(args)), "contribute", idea=args.id)
    res = contribute_extension(kb, "ideation", "idea", args.id, args.to, plan=args.plan, user=_user(args))
    if args.plan:
        p = res["plan"]
        say(f"Would send {args.id} (version {p['version']}) to {res['to']} ({res['transport']}) as {p['contributor']}.")
        say(json.dumps(p["payload"], indent=2, ensure_ascii=False))
        say(f"Grounding sent: {p['grounding_sent']}.")
        for e in p["left_out"]:
            say(f"Left out: {e['target']} ({e['layer']}, {e['relation']}): {e['reason']}.")
        if p.get("conversation_note"):
            say(f"Instead of the conversation it came from, the idea says it was {p['conversation_note']}.")
        say("Not sent: " + "; ".join(p["not_sent"]) + ".")
        return res
    if res["status"] == "no-op":
        say(res.get("reason") or "Nothing was sent.")
    else:
        where = f"proposal {res['proposal']}" if res.get("proposal") else "the server's queue (it is filed when the running job ends)"
        say(f"Sent {args.id} to {res['to']}: {where}.")
    return res


def cmd_trajectory(args) -> dict:
    res = traj.trajectory(_kb(args), args.id)
    say(f"{res['idea']['id']}: {res['idea']['title']} ({res['idea']['status']}, version {res['idea']['version']})")
    for e in res["events"]:
        detail = {"version": lambda: f"version {e['version']} ({e['type']}) by {e['by']}: {' '.join(e['statement'].split())[:100]}",
                  "grounding": lambda: f"grounded {e['relation']} {e['target']} ({e['layer']})",
                  "session": lambda: f"came from {e['session']}" + (f" turns {', '.join(str(t['n']) for t in e['turns'])}" if e["turns"] else "")
                            + (f" (seeded from {e['seed_source']})" if e.get("seed_source") else ""),
                  "related-idea": lambda: f"{e['direction']}: {', '.join(e['relations'])} {e['idea']} ({e.get('title')})",
                  "code": lambda: (f"implementation {e['implementation']} (plan {e['plan']}), commits {e['base_commit'][:12]}..{e['head_commit'][:12]}, "
                                   f"{e['run_count']} run(s) in {', '.join(e['results'])}"),
                  "result": lambda: (f"{e['result']}: {e['outcome']}, {len(e['runs'])} run(s)" + (f", experiment {e['experiment']['id']}" if e.get("experiment") else "")
                                     + (", orphaned" if e["orphaned"] else "")),
                  "status": lambda: f"status {e.get('previous') or '?'} to {e['status']} proposed, {e['outcome']} ({e['proposal']})"}[e["kind"]]()
        say(f"{e['at']}  {e['kind']:<12} {detail}")
        for r in e.get("runs", []) if e["kind"] == "result" else []:
            more = "; ".join(f"{k} {r[k]}" for k in ("experiment_id", "environment", "target", "seed") if r.get(k) is not None)
            if r.get("implementation"):
                more += ("; " if more else "") + f"implementation {r['implementation']['id']}"
            if r.get("params"):
                more += ("; " if more else "") + "params " + json.dumps(r["params"], sort_keys=True, separators=(",", ":"))[:120]
            if more:
                say(f"{'':<27}{r['ref']}: {more}")
    if res.get("note"):
        say(res["note"])
    return res


def register(sub) -> None:
    def user(s):
        s.add_argument("--user", metavar="EMAIL", help="who is acting (default: ACADUS_USER, then the KB repository's git user.email)")

    s = sub.add_parser("new", help="record a question, idea, hypothesis, assumption, or decision")
    s.add_argument("--type", required=True, choices=model.TYPES)
    s.add_argument("--title", required=True, help="a short title (one line)")
    s.add_argument("--statement", required=True, help="the full statement")
    s.add_argument("--status", choices=model.STATUSES, default="draft")
    user(s)
    s.set_defaults(func=cmd_new)

    s = sub.add_parser("list", help="list ideas")
    s.add_argument("--type", choices=model.TYPES)
    s.add_argument("--status", choices=model.STATUSES)
    s.add_argument("--author", help="an author's email or name")
    s.add_argument("--about", metavar="CONCEPT", help="ideas grounded as about this concept or a sub-concept")
    s.add_argument("--stale", action="store_true", help="only ideas with a stale accepted grounding entry")
    s.add_argument("--limit", type=int, default=50)
    core_cli._layer_option(s, "list")
    s.set_defaults(func=cmd_list)

    s = sub.add_parser("show", help="show an idea with its versions, grounding, and links")
    s.add_argument("id")
    s.add_argument("--layer", metavar="LAYER", help="read the idea from an upstream's mirror (default: this knowledge base)")
    s.set_defaults(func=cmd_show)

    s = sub.add_parser("edit", help="change an idea's statement, type, or title; says whether the version moved")
    s.add_argument("id")
    s.add_argument("--statement")
    s.add_argument("--type", choices=model.TYPES)
    s.add_argument("--title")
    user(s)
    s.set_defaults(func=cmd_edit)

    s = sub.add_parser("status", help="set an idea's status")
    s.add_argument("id")
    s.add_argument("value", choices=model.STATUSES)
    user(s)
    s.set_defaults(func=cmd_status)

    s = sub.add_parser("link", help="link an idea to another idea (or remove a link)")
    user(s)
    s.add_argument("id")
    s.add_argument("target", help="the other idea's id")
    s.add_argument("--relation", choices=model.LINK_RELATIONS)
    s.add_argument("--version", type=int, help="the version of the other idea this link is about")
    s.add_argument("--layer", metavar="UPSTREAM", help="the other idea lives in this upstream (default: this knowledge base)")
    s.add_argument("--remove", action="store_true", help="remove the link(s) to the target (with --relation, only that one)")
    s.set_defaults(func=cmd_link)

    s = sub.add_parser("ground", help="add accepted grounding: a claim, paper, concept, or challenge, with a verbatim quote")
    s.add_argument("id")
    s.add_argument("target", help="a claim id, paper id, concept slug, or challenge slug")
    s.add_argument("--relation", required=True, choices=model.RELATIONS)
    s.add_argument("--evidence", required=True, help="a verbatim quote from the target's record")
    s.add_argument("--layer", metavar="LAYER", help="local (default) or an upstream's name")
    s.add_argument("--location", help="where in the target the quote is")
    s.add_argument("--target-kind", choices=["concept", "challenge"], help="when the slug is both a concept and a challenge")
    s.add_argument("--replace", action="store_true", help="change an accepted entry for the same target and relation")
    user(s)
    s.set_defaults(func=cmd_ground)

    s = sub.add_parser("unground", help="remove grounding entries for a target")
    s.add_argument("id")
    s.add_argument("target")
    s.add_argument("--layer", metavar="LAYER")
    s.add_argument("--relation", choices=model.RELATIONS)
    user(s)
    s.set_defaults(func=cmd_unground)

    s = sub.add_parser("fork", help="a new idea derived from this one at its current version")
    s.add_argument("id")
    s.add_argument("--title")
    s.add_argument("--statement")
    s.add_argument("--type", choices=model.TYPES)
    user(s)
    s.set_defaults(func=cmd_fork)

    s = sub.add_parser("contribute", help="send an idea to an upstream knowledge base for its maintainers to approve")
    s.add_argument("id", metavar="IDEA")
    s.add_argument("--to", required=True, metavar="UPSTREAM", help="the name of an upstream in [[upstreams]]")
    s.add_argument("--plan", action="store_true", help="print exactly what would be sent, and send nothing")
    user(s)
    s.set_defaults(func=cmd_contribute)

    s = sub.add_parser("suggest", help="file a suggestion for a question, idea, hypothesis, assumption, or decision (an ideation-suggest proposal; creates nothing)")
    s.add_argument("--type", required=True, choices=model.TYPES)
    s.add_argument("--title", required=True, help="a short title (one line)")
    s.add_argument("--statement", required=True, help="the full statement")
    s.add_argument("--rationale", required=True, help="why it is worth recording")
    s.add_argument("--grounding", metavar="JSON", help='a JSON list of {"target", "relation", "evidence", "layer"?, "location"?, "target_kind"?}, or @FILE, or @- for stdin')
    s.add_argument("--session", metavar="ID", help="the session it came from")
    s.add_argument("--turns", type=int, nargs="+", metavar="N", help="the turns of that session it came from")
    user(s)
    s.set_defaults(func=cmd_suggest)

    s = sub.add_parser("propose-edit", help="file a change to an idea for its authors to accept or drop (an ideation-edit proposal; changes nothing)")
    s.add_argument("id", metavar="IDEA")
    s.add_argument("--rationale", required=True, help="why the change")
    s.add_argument("--title")
    s.add_argument("--statement")
    s.add_argument("--type", choices=model.TYPES)
    s.add_argument("--status", choices=model.STATUSES)
    s.add_argument("--add-link", action="append", metavar="IDEA:RELATION[:VERSION]", help="link to another idea; repeatable")
    s.add_argument("--remove-link", action="append", metavar="IDEA[:RELATION]", help="remove a link; repeatable")
    user(s)
    s.set_defaults(func=cmd_propose_edit)

    s = sub.add_parser("propose-ground", help="file a grounding for an idea (an ideation-ground proposal; grounds nothing)")
    s.add_argument("id", metavar="IDEA")
    s.add_argument("target", help="a claim id, paper id, concept slug, or challenge slug")
    s.add_argument("--relation", required=True, choices=model.RELATIONS)
    s.add_argument("--evidence", required=True, help="a verbatim quote from the target's record")
    s.add_argument("--rationale", required=True, help="why this grounds the idea")
    s.add_argument("--layer", metavar="LAYER", help="local (default) or an upstream's name")
    s.add_argument("--location", help="where in the target the quote is")
    s.add_argument("--target-kind", choices=["concept", "challenge"], help="when the slug is both a concept and a challenge")
    user(s)
    s.set_defaults(func=cmd_propose_ground)

    s = sub.add_parser("suggestions", help="list the open ideation proposals")
    s.set_defaults(func=cmd_suggestions)

    s = sub.add_parser("accept", help="accept an ideation proposal, optionally editing it first")
    s.add_argument("id", help="the proposal id")
    s.add_argument("--label", help="a new title for a suggested idea")
    s.add_argument("--statement", help="a new statement for a suggested idea")
    s.add_argument("--type", choices=model.TYPES, help="a new type for a suggested idea")
    s.add_argument("--note")
    user(s)
    s.set_defaults(func=cmd_accept)

    s = sub.add_parser("session", help="conversation sessions: new, list, show, recap, close, reopen")
    ss = s.add_subparsers(dest="session_command", required=True)
    n = ss.add_parser("new", help="start a conversation session")
    n.add_argument("--title", help="a short title (default: the date)")
    n.add_argument("--group", action="store_true",
                   help="a group session: any contributor speaks in it, one turn at a time (needs a shared knowledge base)")
    n.add_argument("--seed", metavar="TEXT|@FILE|@-",
                   help="opening context for the session, stored with it and shown to the model on every later turn; "
                        "no model is called (TEXT, @FILE reads a file, @- reads stdin; at most [ideation] max_seed_chars)")
    n.add_argument("--seed-source", metavar="REF", help="where the seed came from, for example a result id (needs --seed)")
    user(n)
    n.set_defaults(func=cmd_session_new)
    n = ss.add_parser("list", help="list sessions, newest first")
    n.add_argument("--limit", type=int, default=20)
    n.set_defaults(func=cmd_session_list)
    n = ss.add_parser("show", help="show a session's turns and the status of each suggestion drawn from it")
    n.add_argument("id")
    user(n)
    n.set_defaults(func=cmd_session_show)
    n = ss.add_parser("recap", help="write a short \"where we are\" into the session (one model call, only when asked)")
    n.add_argument("id")
    n.add_argument("--plan", action="store_true", help="print the estimated cost and what would be read; call no model and store nothing")
    user(n)
    n.set_defaults(func=cmd_session_recap)
    n = ss.add_parser("close", help="close a session: it takes no new turns (a maintainer, or the person who started it or spoke first)")
    n.add_argument("id")
    user(n)
    n.set_defaults(func=cmd_session_close)
    n = ss.add_parser("reopen", help="reopen a closed session")
    n.add_argument("id")
    user(n)
    n.set_defaults(func=cmd_session_reopen)

    s = sub.add_parser("say", help="say something in a session: stores the turn, prints the reply, files suggestions")
    s.add_argument("session", help="the session id")
    s.add_argument("text", help="what you say, or - to read it from stdin")
    s.add_argument("--plan", action="store_true", help="print the estimated cost and the fact pack size; call no model and store nothing")
    user(s)
    s.set_defaults(func=cmd_say)

    s = sub.add_parser("result", help="results: what runs showed about an idea version (add, list, show)")
    rs = s.add_subparsers(dest="result_command", required=True)
    n = rs.add_parser("add", help="record a result from one or more run exports (and an experiment's bundle manifest); files the status proposal it earns")
    n.add_argument("--tests", metavar="IDEA@N", help="the idea version tested (default: the one the run exports name, when exactly one)")
    n.add_argument("--outcome", required=True, choices=rres.OUTCOMES)
    n.add_argument("--statement", required=True, help="what the result shows, in your words")
    n.add_argument("--allow-failed-runs", action="store_true",
                   help="accept runs that exited nonzero, timed out, or were cancelled (stored as failed; no status proposal)")
    n.add_argument("--run", action="append", required=True, metavar="FILE", help="a run export (acadus-run/1 or acadus-run/2 JSON); repeat for several runs")
    n.add_argument("--experiment", metavar="FILE",
                   help="the bundle manifest of the experiment the runs belong to (acadus-experiment-bundle/1, `bundle.json` from `acadus-exp experiment export`); "
                        "the result keeps the experiment id and its aggregate, and every cited run must carry that experiment id")
    user(n)
    n.set_defaults(func=cmd_result_add)
    n = rs.add_parser("list", help="list results, newest first")
    n.add_argument("--idea", metavar="ID", help="only the results of this idea")
    n.add_argument("--limit", type=int, default=50)
    n.set_defaults(func=cmd_result_list)
    n = rs.add_parser("show", help="show a result with each run's reproducibility note")
    n.add_argument("id")
    n.set_defaults(func=cmd_result_show)

    s = sub.add_parser("trajectory", help="an idea's versions, grounding, sessions, related ideas, results, and decided status proposals in time order")
    s.add_argument("id", metavar="IDEA")
    s.set_defaults(func=cmd_trajectory)

    s = sub.add_parser("check", help="re-check every accepted grounding entry against its target (free, read-only)")
    s.add_argument("id", nargs="?", help="one idea (default: all)")
    s.set_defaults(func=cmd_check)

    s = sub.add_parser("authors", help="author ids: map one id to another (for a folder knowledge base about to be hosted)")
    au = s.add_subparsers(dest="authors_command", required=True)
    n = au.add_parser("map", help="rewrite author ids, version authors, accepters, session speakers, and proposal filers from OLD to NEW")
    n.add_argument("old", metavar="OLD")
    n.add_argument("new", metavar="NEW")
    n.add_argument("--plan", action="store_true", help="count what would change and write nothing")
    user(n)
    n.set_defaults(func=cmd_authors_map)

    s = sub.add_parser("drop", help="drop an ideation proposal")
    s.add_argument("id", help="the proposal id")
    s.add_argument("--note")
    user(s)
    s.set_defaults(func=cmd_drop)

    from . import transcript_cli
    transcript_cli.register(sub, user)
