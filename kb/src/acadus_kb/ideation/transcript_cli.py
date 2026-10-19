"""`acadus-kb ideation transcript ...`: import a meeting transcript, review it, publish it as a session, and draw ideas out
of it. Importing, mapping, redacting, and publishing are person actions with no MCP tool (an agent never reads or
cuts raw transcript text). The commands run on a folder and know no role; the same operations enforce the importer
and maintainer rule when the org server calls them."""
from __future__ import annotations

import sys
from pathlib import Path

from acadus_kb import cli as core_cli
from acadus_kb.kb import KB, KBError
from acadus_kb.util import budget_arg

from . import ops, transcript_extract as tx, transcripts
from . import transcript_parse as parse

say = core_cli.say


def _kb(args) -> KB:
    return KB.find(Path(args.kb) if getattr(args, "kb", None) else None)


def _who(kb: KB, args) -> str:
    return ops.who(kb, getattr(args, "user", None) or None)


def cmd_import(args) -> dict:
    kb = _kb(args)
    who = _who(kb, args)
    path = Path(args.file).expanduser()
    if not path.is_file():
        raise KBError(f"no file {args.file!r}")
    cap = transcripts.settings(kb)
    if path.stat().st_size > cap["max_bytes"]:
        raise KBError(f"the file is {path.stat().st_size / transcripts.MEGABYTE:.1f} MB and the limit is {cap['max_mb']:g} MB "
                      "([ideation] transcript_max_mb); split it or raise the limit")
    res = transcripts.import_bytes(kb, path.read_bytes(), path.name, who=who, title=args.title, fmt=args.format)
    say(f"Imported {res['transcript']}: {res['turns']} turns, {len(res['labels'])} speaker label(s), read as {res['format']}.")
    for l in res["labels"]:
        say(f"  {l['label']}: {l['turns']} turn(s)")
    for n in res.get("notes") or []:
        say(f"note: {n}")
    say(f"The title is {res['title']!r}; change it with --title at import or publish. It is reviewed like the turns.")
    say(f"It is kept in {res['path']}/, which git ignores; nothing is published yet.")
    say(f"Next: `acadus-kb ideation transcript map {res['transcript']} LABEL EMAIL|NAME|external|unknown` for each label, "
        "then review the suggested redactions with `transcript show`.")
    return res


def cmd_list(args) -> dict:
    kb = _kb(args)
    rows = transcripts.list_rows(kb)
    core_cli._table([[r["id"], r["state"], r["turns"], r["unmapped"], r["suggestions_pending"], r["title"]] for r in rows],
                    ["id", "state", "turns", "unmapped", "suggestions", "title"])
    return {"status": "success", "transcripts": rows}


def cmd_show(args) -> dict:
    kb = _kb(args)
    lines, v = transcripts.show_text(kb, args.id, who=_who(kb, args), limit=args.limit or 0)
    for line in lines:
        say(line)
    return {**v, "status": "success"}


def cmd_map(args) -> dict:
    kb = _kb(args)
    res = transcripts.map_label(kb, args.id, args.label, args.to, who=_who(kb, args))
    say(f"{res['label']!r} is mapped to {res['to']}." + (f" Not mapped yet: {', '.join(res['unmapped'])}." if res["unmapped"] else
                                                        " Every speaker is mapped."))
    return res


def cmd_redact(args) -> dict:
    kb = _kb(args)
    res = transcripts.redact(kb, args.id, who=_who(kb, args), turn=args.turn, span=args.span, accept=args.accept,
                             drop_turn=args.drop_turn, undo=args.undo, ignore=args.ignore,
                             accept_all_like=args.accept_all_like, ignore_all_like=args.ignore_all_like)
    r = res.get("redaction")
    if r:
        say(f"Dropped turn {r['turn']} ({r['id']})." if r["kind"] == "drop-turn"
            else f"Redacted turn {r['turn']}, {r['start']}:{r['end']} ({r['id']}).")
    elif "decided" in res:
        say(f"{'Redacted' if args.accept_all_like else 'Kept'} {len(res['decided'])} occurrence(s) ({', '.join(res['decided'][:5])}"
            + (", ..." if len(res["decided"]) > 5 else "") + ").")
    elif "undone" in res:
        say(f"Took back {res['undone']} redaction(s).")
    else:
        say(f"Ignored {res['ignored']}.")
    return res


def cmd_suggest(args) -> dict:
    kb = _kb(args)
    who = _who(kb, args)
    if not args.model:
        lines, v = transcripts.show_text(kb, args.id, who=who, limit=1)
        pending = [s for s in v["suggestion_list"] if s["state"] == "pending"]
        for s in pending:
            say(f"{s['id']}: turn {s['turn']}, {s['start']}:{s['end']} {s['text']!r}: {s['why']}")
        say(f"{len(pending)} pending suggestion(s). Add `--model` for the model's (it needs "
            "`[ideation] transcript_redact_model = true`).")
        return {"status": "success", "transcript": args.id, "suggestions": pending}
    res = tx.suggest_redactions(kb, args.id, who=who, plan=args.plan, budget_usd=args.budget_usd)
    if args.plan:
        say(f"Plan: {res['batches']} batch(es) by {res['model']}, estimated ${res['estimate_usd']:.3f} "
            f"(budget ${res['budget_usd']:.2f}). No model was called. The text would be sent to the model provider with your accepted redactions applied and dropped turns left out.")
    else:
        say(f"The model added {res['added']} suggestion(s) in {res['ran']} of {res['batches']} batch(es) "
            f"for ${res['cost_usd']:.3f}. Nothing was redacted; accept the ones you want.")
        for n in res["notes"]:
            say(f"note: {n}")
    return res


def cmd_publish(args) -> dict:
    kb = _kb(args)
    res = transcripts.publish(kb, args.id, who=_who(kb, args), agreed=args.participants_agreed, keep_raw=args.keep_raw,
                              title=args.title)
    if res["status"] != "success":
        for e in res.get("errors") or []:
            say(f"refused: {e}")
        return res
    say(f"Published {res['session']}: {res['turns']} turns, {res['redactions']} redaction(s), {res['dropped_turns']} dropped turn(s). "
        f"The raw transcript was {res['raw']}. Consent recorded for {res['consent']['by']}.")
    say(f"Draw ideas out of it with `acadus-kb ideation transcript extract {res['session']} --plan`.")
    return res


def cmd_discard(args) -> dict:
    kb = _kb(args)
    res = transcripts.discard(kb, args.id, who=_who(kb, args))
    say(f"Discarded {args.id}; its folder is deleted.")
    return res


def cmd_extract(args) -> dict:
    kb = _kb(args)
    who = _who(kb, args)
    if args.plan:
        res = tx.plan(kb, args.session, who=who, budget_usd=args.budget_usd)
        say(f"Plan for {args.session}: {res['turns']} turns in {len(res['batches'])} batch(es) of up to {res['batch_turns']} "
            f"(overlap {res['overlap']}) by {res['model']}.")
        for b in res["batches"]:
            say(f"  turns {b['from']} to {b['to']}: about ${b['estimate_usd']:.3f}")
        say(f"Estimated ${res['estimate_usd']:.3f}; the budget is ${res['budget_usd']:.2f}"
            + ("" if res["fits_budget"] else " and the run would stop early") + ". No model was called and nothing was stored.")
        return res

    def tap(ev: dict) -> None:
        if ev["type"] == "batch" and not core_cli.QUIET:
            print(f"  batch {ev['batch']} of {ev['of']}: {ev['filed']} suggestion(s), ${ev['cost_usd']:.3f} so far",
                  file=sys.stderr, flush=True)
    res = tx.extract(kb, args.session, who=who, budget_usd=args.budget_usd, emit=tap)
    for f in res["suggested"]:
        say(f"suggested {f['proposal']}: {f['type']}, {f['label']} ({f['grounding']} grounding)")
    for d in res["dropped"]:
        say(f"not filed ({d['what']}): {d['label']}" + (f" on {d['target']}" if d.get("target") else "") + f": {d['reason']}")
    for n in res["notes"]:
        say(f"note: {n}")
    say(f"{res['ran']} of {res['batches']} batch(es) ran, {len(res['suggested'])} suggestion(s) filed [${res['cost_usd']:.3f} of ${res['budget_usd']:.2f}]. "
        "See them with `acadus-kb ideation suggestions`.")
    return res


def register(sub, user) -> None:
    s = sub.add_parser("transcript", help="meeting transcripts: import, map speakers, redact, publish as a session, extract ideas")
    ts = s.add_subparsers(dest="transcript_command", required=True)

    n = ts.add_parser("import", help="read a transcript file into the private transcripts/ folder (nothing is published)")
    n.add_argument("file", metavar="FILE")
    n.add_argument("--title", help="the session's title (default: Meeting on <date of import>)")
    n.add_argument("--format", choices=parse.FORMATS, help="vtt, srt, txt, or json (default: from the file)")
    user(n)
    n.set_defaults(func=cmd_import)

    n = ts.add_parser("list", help="list the unpublished transcripts, with their status")
    n.set_defaults(func=cmd_list)

    n = ts.add_parser("show", help="show a transcript's turns with labels and redactions applied, and the suggested redactions")
    n.add_argument("id", metavar="TRANSCRIPT")
    n.add_argument("--limit", type=int, help="show only the first N turns")
    user(n)
    n.set_defaults(func=cmd_show)

    n = ts.add_parser("map", help="map a speaker label to a person (email or name), external, or unknown")
    n.add_argument("id", metavar="TRANSCRIPT")
    n.add_argument("label", metavar="LABEL")
    n.add_argument("to", metavar="EMAIL|NAME|external|unknown")
    user(n)
    n.set_defaults(func=cmd_map)

    n = ts.add_parser("redact", help="redact a span, accept a suggestion, drop a turn, or undo one of these")
    n.add_argument("id", metavar="TRANSCRIPT")
    n.add_argument("--turn", type=int, metavar="N", help="redact turn N (all of its text without --span); turn 0 is the title")
    n.add_argument("--span", metavar="START:END", help="character offsets into the turn's text")
    n.add_argument("--accept", metavar="SUGGESTION_ID", help="turn a suggested redaction into a redaction")
    n.add_argument("--ignore", metavar="SUGGESTION_ID", help="hide a suggested redaction")
    n.add_argument("--accept-all-like", metavar="SUGGESTION_ID", help="accept every pending suggestion with the same text and kind")
    n.add_argument("--ignore-all-like", metavar="SUGGESTION_ID", help="ignore every pending suggestion with the same text and kind")
    n.add_argument("--drop-turn", type=int, metavar="N", help="remove turn N from the published session")
    n.add_argument("--undo", metavar="ID", help="take back a redaction (or the ones an accepted suggestion made)")
    user(n)
    n.set_defaults(func=cmd_redact)

    n = ts.add_parser("suggest-redactions", help="list the suggested redactions; with --model, ask the light model for more")
    n.add_argument("id", metavar="TRANSCRIPT")
    n.add_argument("--model", action="store_true", help="run the model pass (needs [ideation] transcript_redact_model = true)")
    n.add_argument("--plan", action="store_true", help="with --model: print the batches and the estimated cost, call no model")
    n.add_argument("--budget-usd", type=budget_arg, metavar="USD", help="with --model: the most to spend (default [ideation] transcript_budget_usd)")
    user(n)
    n.set_defaults(func=cmd_suggest)

    n = ts.add_parser("publish", help="write the reviewed transcript as a session of kind transcript")
    n.add_argument("id", metavar="TRANSCRIPT")
    n.add_argument("--participants-agreed", action="store_true",
                   help="say that the people in the meeting agreed to this transcript being kept here (recorded as consent)")
    n.add_argument("--keep-raw", action="store_true", help="keep the transcripts/ folder (default: delete it after publishing)")
    n.add_argument("--title", help="the session's title (default: the import's)")
    user(n)
    n.set_defaults(func=cmd_publish)

    n = ts.add_parser("discard", help="delete an unpublished transcript's folder")
    n.add_argument("id", metavar="TRANSCRIPT")
    user(n)
    n.set_defaults(func=cmd_discard)

    n = ts.add_parser("extract", help="draw ideas out of a published transcript session, in batches of turns")
    n.add_argument("session", metavar="SESSION")
    n.add_argument("--plan", action="store_true", help="print the batches and the estimated cost; call no model")
    n.add_argument("--budget-usd", type=budget_arg, metavar="USD", help="the most to spend (default [ideation] transcript_budget_usd)")
    user(n)
    n.set_defaults(func=cmd_extract)
