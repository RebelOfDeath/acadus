"""Meeting transcripts: import into a private folder, review (speaker mapping and redaction), publish as a session.

A transcript lives in `transcripts/<id>/` until a person publishes it: `raw.<ext>` (the file as given) and
`review.json` (the parsed turns, the speaker mapping, the redactions, the suggestions). `transcripts/` is a private
folder of the extension, so git ignores it, no index row or snapshot or MCP resource holds it, and importing publishes
nothing. Publishing writes a session of kind `transcript` from the reviewed turns, through the sessions writers
(lock, store, validation gate), and deletes the folder unless asked to keep it.

Every operation takes `who` and `role` and asks `sharing.check`, so the importer-or-maintainer rule holds for every
caller (the CLI, the web routes, the MCP tools). Nothing here calls a model."""
from __future__ import annotations

import json
import os
import re
import shutil
import time

from acadus_kb import extensions, index
from acadus_kb.kb import KB, KBError, Lock, LockBusy, Store
from acadus_kb.util import atomic_write, now_utc, short_hash, today
from acadus_kb.validate import Validator

from . import sessions, sharing
from . import transcript_parse as parse
from . import transcript_redact as red

DIR = "transcripts"
ID_RE = re.compile(r"^transcript-\d{8}-[a-z2-7]{6}$")
EXTERNAL, UNKNOWN = "external", "unknown"
ANON_RE = re.compile(r"^(external-\d+|unknown)$", re.IGNORECASE)
REVIEW_FILE = "review.json"
MEGABYTE = 1024 * 1024
LOCK_TRIES = 8


def settings(kb: KB) -> dict:
    cfg = extensions.ext_config(kb, extensions.installed()["ideation"])

    def num(key, default, cast):
        v = cfg.get(key)
        return cast(default if v is None or v == "" else v)
    own = extensions.config_budget(cfg, "transcript_budget_usd", 2.0)
    return {"max_bytes": int(max(0.001, num("transcript_max_mb", 5, float)) * MEGABYTE),
            "max_mb": max(0.001, num("transcript_max_mb", 5, float)),
            "max_turns": max(1, num("transcript_max_turns", 5000, int)),
            "max_turn_chars": max(100, num("transcript_max_turn_chars", 20000, int)),
            "redact_model": extensions.config_flag(cfg, "transcript_redact_model"),
            "batch_turns": max(1, num("transcript_batch_turns", 30, int)),
            "own_budget": own, "budget": extensions.capped_budget(kb, own, "[ideation] transcript_budget_usd")}


def is_id(value: str) -> bool:
    return bool(ID_RE.match(value or ""))


def folder(kb: KB, tid: str):
    if not is_id(tid):
        raise KBError(f"no transcript {tid!r}")
    return kb.root / DIR / tid


def ids(kb: KB) -> list[str]:
    root = kb.root / DIR
    if not root.is_dir():
        return []
    return sorted(p.name for p in root.iterdir() if p.is_dir() and is_id(p.name) and (p / REVIEW_FILE).is_file())


class TranscriptLock(Lock):
    """One writer per transcript, so a review in the web page does not wait for a sync that holds the KB's lock."""

    def __init__(self, kb: KB, tid: str, command: str):
        super().__init__(kb, command)
        self.path = kb.state / "ideation" / "locks" / f"{tid}.review.lock"


def locked(kb: KB, tid: str, command: str):
    """A context manager for the transcript's lock that waits a moment for another review step to finish."""
    class Waiting:
        def __enter__(self):
            for i in range(LOCK_TRIES):
                self.lock = TranscriptLock(kb, tid, command)
                try:
                    return self.lock.__enter__()
                except LockBusy:
                    if i == LOCK_TRIES - 1:
                        raise KBError(f"{tid} is being changed by someone else; try again in a moment") from None
                    time.sleep(0.25)

        def __exit__(self, *exc):
            return self.lock.__exit__(*exc)
    return Waiting()


def load(kb: KB, tid: str) -> dict:
    path = folder(kb, tid) / REVIEW_FILE
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise KBError(f"no transcript {tid!r}") from None
    except (OSError, ValueError) as e:
        raise KBError(f"{DIR}/{tid}/{REVIEW_FILE} cannot be read: {e}")
    if not isinstance(data, dict) or not isinstance(data.get("turns"), list):
        raise KBError(f"{DIR}/{tid}/{REVIEW_FILE} is not a transcript review file")
    return data


def save(kb: KB, review: dict) -> None:
    path = folder(kb, review["id"]) / REVIEW_FILE
    atomic_write(path, json.dumps(review, ensure_ascii=False, indent=1) + "\n")
    os.chmod(path, 0o600)


def _same(a, b) -> bool:
    return bool(a) and bool(b) and str(a).strip().lower() == str(b).strip().lower()


def check(kb: KB, who: str, role, action: str, review: dict | None = None) -> None:
    sharing.check(kb, who, role, action, transcript=review)


def may(kb: KB, who: str, role, action: str, review: dict | None = None) -> tuple[bool, str]:
    return sharing.may(kb, who, role, action, transcript=review)


# Import ------------------------------------------------------------------------------------------------

def _title(title: str | None) -> str:
    """The session title: what was given, on one line; "Meeting on <date of import>" when nothing was. Never the file's
    name, which often names a person or a customer."""
    title = " ".join((title or "").split())[:200] or f"Meeting on {today()}"
    bad = sessions.check_title(title)
    if bad:
        raise KBError(bad)
    return title


def suggestion_input(review: dict) -> list[dict]:
    """What the suggestions are computed over: the title as turn 0, then the turns."""
    return [{"n": 0, "label": "Title", "text": review["title"]}, *review["turns"]]


def refresh_suggestions(review: dict) -> None:
    review["suggestions"] = red.suggest(suggestion_input(review), external_labels(review))


def labels_of(turns: list[dict]) -> list[str]:
    """The speaker labels in order of first appearance."""
    return list(dict.fromkeys(t["label"] for t in turns))


def import_bytes(kb: KB, data: bytes, name: str, *, who: str, role=None, title: str | None = None,
                 fmt: str | None = None) -> dict:
    """Parses `data` (a file called `name`) and writes `transcripts/<id>/raw.<ext>` and `review.json`. Refuses a file
    over `[ideation] transcript_max_mb`, text that is not UTF-8, a format that yields no turn, and more turns than
    `transcript_max_turns`."""
    check(kb, who, role, "transcript-import")
    cfg = settings(kb)
    if len(data) > cfg["max_bytes"]:
        raise KBError(f"the file is {len(data) / MEGABYTE:.1f} MB and the limit is {cfg['max_mb']:g} MB "
                      "([ideation] transcript_max_mb); split it or raise the limit")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise KBError("the file is not UTF-8 text") from None
    fmt = (fmt or parse.detect(name, text)).lower()
    notes: list[str] = []
    turns = parse.parse(text, fmt, notes, cfg["max_turn_chars"])
    if len(turns) > cfg["max_turns"]:
        raise KBError(f"the transcript has {len(turns)} turns and the limit is {cfg['max_turns']} "
                      "([ideation] transcript_max_turns)")
    now = now_utc()
    seed = f"{now}|{who}|{short_hash(text)}"
    taken = set(ids(kb))
    n = 0
    while True:
        tid = f"transcript-{today().replace('-', '')}-{short_hash(name, seed, str(n))}"
        if tid not in taken and not folder(kb, tid).exists():
            break
        n += 1
    ext = extensions.installed()["ideation"]
    ignored = extensions.ignore_private(kb, ext)           # the folder is private: git must never see it
    review = {"id": tid, "title": _title(title), "format": fmt, "raw": f"raw.{fmt}",
              "imported_by": who, "imported_at": now, "bytes": len(data), "turns": turns, "labels": labels_of(turns),
              "mapping": {}, "redactions": [], "ignored": [], "suggestions": [], "model_suggestions": [], "published": None,
              "next_redaction": 1}
    refresh_suggestions(review)
    root = folder(kb, tid)
    root.mkdir(parents=True, exist_ok=True)
    os.chmod(root, 0o700)
    raw = root / review["raw"]
    raw.write_bytes(data)
    os.chmod(raw, 0o600)
    save(kb, review)
    out = {"status": "success", "transcript": tid, "title": review["title"], "format": fmt, "turns": len(turns),
           "labels": [{"label": lab, "turns": sum(1 for t in turns if t["label"] == lab)} for lab in review["labels"]],
           "suggestions": len(review["suggestions"]), "path": f"{DIR}/{tid}"}
    if ignored:
        out["gitignored"] = ignored
    if notes:
        out["notes"] = notes
    return out


# Reading -----------------------------------------------------------------------------------------------

def person_id(value: str) -> str:
    value = value.strip()
    return value.lower() if "@" in value else value


def dropped_turns(review: dict) -> set[int]:
    return {r["turn"] for r in review["redactions"] if r["kind"] == "drop-turn"}


def speaker_names(review: dict) -> dict[str, str]:
    """The public speaker of each label: a person's id, `external-N`, or `unknown`. External speakers are numbered by
    first appearance among the turns that are not dropped, recomputed on every call, so the review page and the
    published session always agree; a label with no turn left, and a label not mapped yet, are absent."""
    out, k, dropped = {}, 0, dropped_turns(review)
    for t in review["turns"]:
        label = t["label"]
        if t["n"] in dropped or label in out:
            continue
        to = review["mapping"].get(label)
        if to is None:
            continue
        if to == EXTERNAL:
            k += 1
            out[label] = f"external-{k}"
        else:
            out[label] = to
    return out


def unmapped(review: dict) -> list[str]:
    return [l for l in review["labels"] if l not in review["mapping"]]


def external_labels(review: dict) -> list[str]:
    return [l for l in review["labels"] if review["mapping"].get(l) == EXTERNAL]


def spans_by_turn(review: dict) -> dict[int, list[tuple[int, int]]]:
    spans: dict[int, list[tuple[int, int]]] = {}
    for r in review["redactions"]:
        if r["kind"] == "span":
            spans.setdefault(r["turn"], []).append((r["start"], r["end"]))
    return spans


def all_suggestions(review: dict) -> list[dict]:
    """The deterministic suggestions and the model's, each with its state: `pending`, `accepted` (the union of the
    accepted spans of its turn covers it, or its turn is dropped), or `ignored`. Ids that collide stay distinct."""
    spans, dropped = spans_by_turn(review), dropped_turns(review)
    out = []
    for s in red.unique_ids([*review["suggestions"], *review.get("model_suggestions", [])]):
        state = "accepted" if (red.covered(spans.get(s["turn"], []), s["start"], s["end"]) or s["turn"] in dropped) \
            else "ignored" if s["id"] in review["ignored"] else "pending"
        out.append({**s, "state": state})
    return sorted(out, key=lambda s: (s["turn"], s["start"]))


def pending(review: dict) -> list[dict]:
    return [s for s in all_suggestions(review) if s["state"] == "pending"]


def status_of(review: dict) -> str:
    if review.get("published"):
        return "published"
    return "unmapped" if unmapped(review) else "ready"


def row(review: dict) -> dict:
    """What a list shows: counts and the transcript's `state`, never text. (`status` is the result of a command.)"""
    sugg = all_suggestions(review)
    return {"id": review["id"], "title": review["title"], "format": review["format"], "state": status_of(review),
            "turns": len(review["turns"]), "labels": len(review["labels"]), "unmapped": len(unmapped(review)),
            "redactions": sum(1 for r in review["redactions"] if r["kind"] == "span"),
            "dropped_turns": sum(1 for r in review["redactions"] if r["kind"] == "drop-turn"),
            "suggestions_pending": sum(1 for s in sugg if s["state"] == "pending"),
            "imported_by": review["imported_by"], "imported_at": review["imported_at"],
            **({"published": review["published"]} if review.get("published") else {})}


def list_rows(kb: KB, who: str | None = None, role=None) -> list[dict]:
    """The transcripts `who` may review, newest first (all of them with no role: a folder or a personal KB)."""
    out = []
    for tid in ids(kb):
        try:
            review = load(kb, tid)
        except KBError:
            continue
        if who is not None and not may(kb, who, role, "transcript-review", review)[0]:
            continue
        out.append(row(review))
    return sorted(out, key=lambda r: (r["imported_at"], r["id"]), reverse=True)


def view(kb: KB, tid: str, *, who: str, role=None) -> dict:
    """A transcript for its reviewer: every turn with its raw text, its preview (redactions applied), and what was done
    to it; the labels with their mapping; the redactions; the suggestions with their state."""
    review = load(kb, tid)
    check(kb, who, role, "transcript-review", review)
    by_turn: dict[int, list[str]] = {}
    for r in review["redactions"]:
        by_turn.setdefault(r["turn"], []).append(r["id"])
    spans, dropped = spans_by_turn(review), dropped_turns(review)
    names = speaker_names(review)
    turns = [{**t, "preview": red.apply_spans(t["text"], spans.get(t["n"], [])), "dropped": t["n"] in dropped,
              "redactions": by_turn.get(t["n"], []), "speaker": names.get(t["label"])} for t in review["turns"]]
    counts = {}
    for t in review["turns"]:
        counts[t["label"]] = counts.get(t["label"], 0) + 1
    labels = [{"label": l, "turns": counts.get(l, 0), "mapped": review["mapping"].get(l), "speaker": names.get(l)}
              for l in review["labels"]]
    title = {"n": 0, "label": "Title", "text": review["title"], "preview": red.apply_spans(review["title"], spans.get(0, [])),
             "dropped": False, "redactions": by_turn.get(0, []), "speaker": None}
    return {**row(review), "transcript": tid, "title_turn": title, "turn_list": turns, "label_list": labels, "mapping": review["mapping"],
            "redaction_list": review["redactions"], "suggestion_list": all_suggestions(review),
            "unmapped_labels": unmapped(review), "pending_suggestions": len(pending(review)), "model_ran_at": review.get("model_ran_at"),
            "redact_model_enabled": settings(kb)["redact_model"]}


def show_text(kb: KB, tid: str, *, who: str, role=None, limit: int = 0) -> tuple[list[str], dict]:
    """The lines `transcript show` prints, and the view."""
    v = view(kb, tid, who=who, role=role)
    lines = [f"Title: {v['title_turn']['preview']} ({tid}, {v['format']}, {v['state']}), imported by {v['imported_by']} at {v['imported_at']}",
             "Speakers:"]
    for l in v["label_list"]:
        lines.append(f"  {l['label']}: {l['turns']} turn(s), " + (f"mapped to {l['mapped']}" if l["mapped"] else "not mapped yet"))
    turns = v["turn_list"][:limit] if limit else v["turn_list"]
    for t in turns:
        clock = parse.clock(t.get("start"))
        who_ = f"{t['label']} -> {t['speaker']}" if t["speaker"] else f"{t['label']} (not mapped)"
        mark = " [turn dropped]" if t["dropped"] else ""
        lines.append(f"[{t['n']}] {who_}{' ' + clock if clock else ''}{mark}\n    {t['preview']}")
    if limit and len(v["turn_list"]) > limit:
        lines.append(f"... {len(v['turn_list']) - limit} more turn(s); drop --limit to see all")
    waiting = [s for s in v["suggestion_list"] if s["state"] == "pending"]
    if waiting:
        lines.append("Suggested redactions to decide before publishing (turn 0 is the title; `transcript redact TID --accept ID`, "
                     "`--ignore ID`, `--accept-all-like ID`, `--ignore-all-like ID`):")
        for s in waiting:
            lines.append(f"  {s['id']}: turn {s['turn']}, {s['start']}:{s['end']} {s['text']!r}: {s['why']}")
    return lines, v


# Review steps ------------------------------------------------------------------------------------------

def _resolve_label(review: dict, label: str) -> str:
    if label in review["labels"]:
        return label
    hits = [l for l in review["labels"] if l.lower() == label.strip().lower()]
    if len(hits) == 1:
        return hits[0]
    raise KBError(f"no speaker label {label!r} in {review['id']}; the labels are: " + ", ".join(repr(l) for l in review["labels"]))


def map_label(kb: KB, tid: str, label: str, to: str, *, who: str, role=None) -> dict:
    """Maps one speaker label to a person (an email, or a name given explicitly), `external`, or `unknown`. The
    suggested redactions are recomputed, since the names of external speakers are among them."""
    to = (to or "").strip()
    if not to:
        raise KBError("map the label to an email, a name, `external`, or `unknown`")
    with locked(kb, tid, "ideation transcript map"):
        review = load(kb, tid)
        check(kb, who, role, "transcript-review", review)
        if review.get("published"):
            raise KBError(f"{tid} is published")
        label = _resolve_label(review, label)
        if to.lower() in (EXTERNAL, UNKNOWN):
            value = to.lower()
        elif ANON_RE.match(to):
            raise KBError(f"{to!r} is the name the published session gives an external or unknown speaker; "
                          "map the label to `external` or `unknown` instead")
        else:
            value = person_id(to)
        review["mapping"][label] = value
        refresh_suggestions(review)
        save(kb, review)
    return {"status": "success", "transcript": tid, "label": label, "to": value, "unmapped": unmapped(review),
            "suggestions": len(review["suggestions"])}


def _redaction(review: dict, who: str, kind: str, turn: int, start=None, end=None, source="manual") -> dict:
    r = {"id": f"r{review['next_redaction']}", "kind": kind, "turn": turn, "by": who, "at": now_utc(), "source": source}
    if kind == "span":
        r.update(start=start, end=end)
    review["next_redaction"] += 1
    review["redactions"].append(r)
    return r


def _turn(review: dict, n: int, title_ok: bool = False) -> dict:
    """Turn `n` of the transcript; with `title_ok`, turn 0 is the title (which has no label or time)."""
    if title_ok and n == 0 and not isinstance(n, bool):
        return {"n": 0, "text": review["title"]}
    if not isinstance(n, int) or isinstance(n, bool) or not 1 <= n <= len(review["turns"]):
        raise KBError(f"{review['id']} has turns 1 to {len(review['turns'])}"
                      + (" (turn 0 is the title)" if title_ok else "") + f", not {n!r}")
    return review["turns"][n - 1]


def parse_span(span: str | None, length: int) -> tuple[int, int]:
    if not span:
        return 0, length
    m = re.fullmatch(r"\s*(\d+)\s*:\s*(\d+)\s*", span)
    if not m:
        raise KBError("a span is START:END, two character offsets into the turn's text (for example 12:30)")
    return int(m.group(1)), int(m.group(2))


def _decide_like(review: dict, who: str, sid_: str, accept: bool) -> dict:
    """Accepts or ignores every pending suggestion with the same text and kind as suggestion `sid_` (occurrences of one
    name, one address): one decision for all of them."""
    sugg = all_suggestions(review)
    found = next((s for s in sugg if s["id"] == sid_), None)
    if found is None:
        raise KBError(f"no suggestion {sid_!r} in {review['id']}; `transcript show` lists them")
    like = [s for s in sugg if s["state"] == "pending" and s["kind"] == found["kind"] and s["text"] == found["text"]]
    if not like:
        raise KBError(f"nothing pending is like {sid_}: it is already {found['state']}")
    for s in like:
        if accept:
            review["ignored"] = [i for i in review["ignored"] if i != s["id"]]
            _redaction(review, who, "span", s["turn"], s["start"], s["end"], source=s["id"])
        elif s["id"] not in review["ignored"]:
            review["ignored"].append(s["id"])
    return {"decided": [s["id"] for s in like], "text_kind": found["kind"]}


def redact(kb: KB, tid: str, *, who: str, role=None, turn: int | None = None, span=None, accept: str | None = None,
           drop_turn: int | None = None, undo: str | None = None, ignore: str | None = None,
           accept_all_like: str | None = None, ignore_all_like: str | None = None) -> dict:
    """One redaction step: `turn` with `span` (START:END offsets; the whole turn's text without one; turn 0 is the title)
    replaces text with `[redacted]`; `accept` turns a suggestion into a redaction; `drop_turn` removes a turn from the
    published session; `undo` takes a redaction (or the redactions an accepted suggestion made) back; `ignore` hides a
    suggestion; `accept_all_like` and `ignore_all_like` do that for every pending suggestion with the same text and kind."""
    given = [x for x in (turn, accept, drop_turn, undo, ignore, accept_all_like, ignore_all_like) if x is not None]
    if len(given) != 1:
        raise KBError("give exactly one of --turn (with --span), --accept, --ignore, --accept-all-like, --ignore-all-like, "
                      "--drop-turn, or --undo")
    if span is not None and turn is None:
        raise KBError("--span goes with --turn")
    with locked(kb, tid, "ideation transcript redact"):
        review = load(kb, tid)
        check(kb, who, role, "transcript-review", review)
        if review.get("published"):
            raise KBError(f"{tid} is published")
        out: dict = {"status": "success", "transcript": tid}
        if turn is not None:
            t = _turn(review, turn, title_ok=True)
            start, end = parse_span(span, len(t["text"]))
            if not 0 <= start < end <= len(t["text"]):
                raise KBError(f"turn {turn} has {len(t['text'])} characters; a span must satisfy 0 <= START < END <= {len(t['text'])}")
            out["redaction"] = _redaction(review, who, "span", turn, start, end)
        elif accept is not None:
            found = next((s for s in all_suggestions(review) if s["id"] == accept), None)
            if found is None:
                raise KBError(f"no suggestion {accept!r} in {tid}; `transcript show` lists them")
            if found["state"] == "accepted":
                raise KBError(f"{accept} is already accepted")
            review["ignored"] = [i for i in review["ignored"] if i != accept]
            out["redaction"] = _redaction(review, who, "span", found["turn"], found["start"], found["end"], source=accept)
        elif accept_all_like is not None:
            out.update(_decide_like(review, who, accept_all_like, True))
        elif ignore_all_like is not None:
            out.update(_decide_like(review, who, ignore_all_like, False))
        elif drop_turn is not None:
            _turn(review, drop_turn)
            if any(r["kind"] == "drop-turn" and r["turn"] == drop_turn for r in review["redactions"]):
                raise KBError(f"turn {drop_turn} is already dropped")
            out["redaction"] = _redaction(review, who, "drop-turn", drop_turn)
        elif undo is not None:
            keep = [r for r in review["redactions"] if r["id"] != undo and r.get("source") != undo]
            if len(keep) == len(review["redactions"]):
                raise KBError(f"no redaction or accepted suggestion {undo!r} in {tid}")
            out["undone"] = len(review["redactions"]) - len(keep)
            review["redactions"] = keep
        else:
            if not any(s["id"] == ignore for s in all_suggestions(review)):
                raise KBError(f"no suggestion {ignore!r} in {tid}")
            if ignore not in review["ignored"]:
                review["ignored"].append(ignore)
            out["ignored"] = ignore
        save(kb, review)
    out.update(redactions=sum(1 for r in review["redactions"] if r["kind"] == "span"),
               dropped_turns=sum(1 for r in review["redactions"] if r["kind"] == "drop-turn"),
               pending=len(pending(review)))
    return out


# Publish and discard -----------------------------------------------------------------------------------

def build_turns(review: dict, now: str) -> tuple[list[dict], list[str]]:
    """The turns of the session and its participants. Redactions are applied (dropped turns gone, the rest numbered from
    1), speakers come from the mapping, and each turn keeps its `start`. Never the raw text, never the label of an
    external speaker."""
    reviewed = red.apply(review["turns"], review["redactions"])
    names = speaker_names(review)
    turns = []
    for t in reviewed:
        row = {"n": t["n"], "speaker": names[t["label"]], "text": sessions.normalize_text(t["text"]), "at": now}
        if t.get("start") is not None:
            row["start"] = t["start"]
        turns.append(row)
    people = [p for p in dict.fromkeys(names.values()) if not ANON_RE.match(p)]
    # one participant per person even when two labels map to the same id with different letter case
    seen, participants = set(), []
    for p in people:
        if p.lower() not in seen:
            seen.add(p.lower())
            participants.append(p)
    return turns, participants


def publish(kb: KB, tid: str, *, who: str, role=None, agreed: bool = False, keep_raw: bool = False,
            title: str | None = None) -> dict:
    """Writes the session. Refuses without `agreed` (the person publishing says the people in the meeting agreed; the
    session records who said it), and while a label is not mapped, naming the labels."""
    with locked(kb, tid, "ideation transcript publish"):
        review = load(kb, tid)
        check(kb, who, role, "transcript-publish", review)
        if review.get("published"):
            raise KBError(f"{tid} is already published as {review['published']['session']}")
        left = unmapped(review)
        if left:
            raise KBError("map every speaker before publishing; not mapped yet: " + ", ".join(repr(l) for l in left))
        if title is not None and _title(title) != review["title"]:      # a new title is reviewed like the first
            review["title"] = _title(title)
            review["redactions"] = [r for r in review["redactions"] if r["turn"] != 0]
            refresh_suggestions(review)
            save(kb, review)
        waiting = pending(review)
        if waiting:
            first = ", ".join(s["id"] for s in waiting[:3])
            raise KBError(f"{len(waiting)} suggested redaction(s) are still pending (first: {first}); accept or ignore each "
                          f"(`transcript redact {tid} --accept ID`, `--ignore ID`, or `--accept-all-like ID` and "
                          "`--ignore-all-like ID` for every occurrence of the same text)")
        if not agreed:
            raise KBError("publishing needs --participants-agreed: it says that the people in the meeting agreed to this "
                          "transcript being kept in this knowledge base" + (" (every reader of it can read the session)" if kb.is_shared else ""))
        title = _title(red.apply_spans(review["title"], spans_by_turn(review).get(0, [])))
        now = now_utc()
        turns, participants = build_turns(review, now)
        if not turns:
            raise KBError("every turn was dropped; there is nothing to publish (discard the transcript instead)")
        spans = sum(1 for r in review["redactions"] if r["kind"] == "span")
        dropped = sum(1 for r in review["redactions"] if r["kind"] == "drop-turn")
        with Lock(kb, "ideation transcript publish"):
            store = Store(kb)
            sid = sessions.new_id(title, f"{now}|{who}|{tid}", taken=set(sessions.ids(store)))
            fm = sessions.blank(sid, title=title, who=who, now=now, kind="transcript")
            fm.update(participants=[{"id": p} for p in participants], turns=turns,
                      consent={"by": who, "at": now},
                      source={"format": review["format"], "imported_at": review["imported_at"],
                              "imported_by": review["imported_by"], "mapped_by": review["imported_by"],
                              "redactions": spans, "dropped_turns": dropped})
            sessions.put(store, fm)
            res = store.commit(Validator(kb))
        if res["status"] != "success":
            return {"status": "failure", "errors": res["errors"][:50], "staging": res.get("staging")}
        try:
            index.update(kb)
        except Exception as e:
            note = f"the index was not refreshed: {e}"
        else:
            note = None
        if keep_raw:
            review["published"] = {"session": sid, "at": now, "by": who}
            save(kb, review)
        else:
            shutil.rmtree(folder(kb, tid), ignore_errors=True)
    out = {"status": "success", "transcript": tid, "session": sid, "title": title, "turns": len(turns),
           "participants": participants, "redactions": spans, "dropped_turns": dropped,
           "raw": "kept" if keep_raw else "deleted", "consent": {"by": who, "at": now}}
    if note:
        out["note"] = note
    return out


def discard(kb: KB, tid: str, *, who: str, role=None) -> dict:
    """Deletes the transcript's folder (the raw file and the review). A published session is not touched."""
    with locked(kb, tid, "ideation transcript discard"):
        review = load(kb, tid)
        check(kb, who, role, "transcript-discard", review)
        shutil.rmtree(folder(kb, tid), ignore_errors=True)
    return {"status": "success", "transcript": tid, "discarded": True}
