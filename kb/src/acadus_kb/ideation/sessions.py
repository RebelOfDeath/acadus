"""Session records: a conversation as `sessions/<id>.md`.

The frontmatter holds the turns (`{n, speaker, text, at}`), the participants, and `suggested`, the ids of the
proposals filed from the session. The body is rendered from it (the transcript, each turn quoted so no line of a
turn can start a `## ` heading), followed by the human-owned `## Notes`. Turns are append-only and numbered from 1,
so an item that cites turn 3 keeps pointing at the same words; the validator compares a changed file with the file
on disk to hold that. Nothing here touches a model."""
from __future__ import annotations

import re

from acadus_kb.kb import KBError
from acadus_kb.markdown import join_doc, render_sections, split_doc, split_sections
from acadus_kb.util import now_utc, short_hash, today

DIR = "sessions"
ID_RE = re.compile(r"^session-\d{8}-[a-z2-7]{6}$")
KINDS = ("chat", "transcript", "group")
ASSISTANT = "assistant"
SECTIONS = ["Transcript", "Notes"]
DERIVED = ["Transcript"]
KEY_ORDER = ["session_id", "title", "kind", "status", "participants", "created_at", "consent", "source", "seed", "turns", "suggested"]
STATUSES = ("open", "closed")
RECAP = "recap"                  # the `kind` of an assistant turn that sums up where a session stands
ANONYMOUS_RE = re.compile(r"^(external-\d+|unknown)$")        # the speakers of a transcript no one can name: never authors
NO_TURNS = "_No turns yet._"
SEED_SOURCE_CHARS = 200
NOT_SHARED = ("a group session needs a shared knowledge base, and this one is personal; a personal knowledge base keeps "
              "its owner's own conversations (`acadus-kb kind set shared` makes it a group's)")


def rel_of(session_id: str) -> str:
    return f"{DIR}/{session_id}.md"


def id_of(rel: str) -> str:
    return rel.rsplit("/", 1)[-1][:-3]


def is_session_id(node_id: str) -> bool:
    return bool(ID_RE.match(node_id or ""))


def new_id(title: str, seed: str, taken: set[str]) -> str:
    day = today().replace("-", "")
    n = 0
    while True:
        sid = f"session-{day}-{short_hash(title, seed, str(n))}"
        if sid not in taken:
            return sid
        n += 1


def order(fm: dict) -> dict:
    out = {k: fm[k] for k in KEY_ORDER if k in fm}
    out.update({k: v for k, v in fm.items() if k not in out})
    return out


def blank(session_id: str, *, title: str, who: str, now: str, kind: str = "chat", seed: dict | None = None) -> dict:
    fm = {"session_id": session_id, "title": title.strip(), "kind": kind, "participants": [{"id": who}],
          "created_at": now, "turns": [], "suggested": []}
    if seed:
        fm["seed"] = seed
    return order(fm)


def check_seed(text: str, source: str | None = None, limit: int | None = None) -> str | None:
    """Why a seed (the opening context of a session) cannot be stored, or None. The text is not empty, is at most
    `limit` characters when a limit is given, and has no line that starts with `## `, as a statement has none; the
    source is one line of at most 200 characters."""
    if not isinstance(text, str) or not text.strip():
        return "a seed cannot be empty"
    if limit is not None and len(normalize_text(text)) > limit:
        return (f"this seed is {len(normalize_text(text))} characters and a seed is at most {limit} "
                "([ideation] max_seed_chars); shorten it, and cite ids so the model can look the rest up")
    if any(line.startswith("## ") for line in text.splitlines()):
        return "a seed cannot contain a line that starts with '## '"
    if source is not None:
        if not isinstance(source, str) or not source.strip() or "\n" in source.strip():
            return "a seed source is one non-empty line"
        if len(source.strip()) > SEED_SOURCE_CHARS:
            return f"a seed source is at most {SEED_SOURCE_CHARS} characters"
    return None


def make_seed(text: str, source: str | None, who: str, now: str) -> dict:
    out = {"text": normalize_text(text)}
    if source is not None:
        out["source"] = source.strip()
    out.update(by=who, at=now)
    return out


def check_title(title: str) -> str | None:
    if not title.strip() or "\n" in title.strip():
        return "a title is one non-empty line"
    return None


def normalize_text(text: str) -> str:
    """A turn's text as it is stored: line endings are `\\n` (a `\\r\\n` or `\\r` would not survive the YAML round trip,
    and the rendered transcript would not match the frontmatter), and the ends are trimmed."""
    return str(text or "").replace("\r\n", "\n").replace("\r", "\n").strip()


def check_turn_text(text: str) -> str | None:
    if not isinstance(text, str) or not text.strip():
        return "a turn cannot be empty"
    return None


def is_person(turn: dict) -> bool:
    return turn.get("speaker") != ASSISTANT


def is_anonymous(speaker: str) -> bool:
    """`external-1`, `external-2`, and `unknown`: speakers of a published meeting transcript who are not people of this
    knowledge base. They can be cited, but they never become authors of an idea."""
    return bool(ANONYMOUS_RE.match(speaker or ""))


# Rendering -------------------------------------------------------------------------

def _quote(text: str) -> str:
    return "\n".join(f"> {line}".rstrip() for line in text.strip().split("\n"))


def _clock(seconds: float) -> str:
    s = int(seconds)
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}"


def derived_sections(fm: dict) -> dict[str, str]:
    turns = fm.get("turns") or []
    seed = fm.get("seed")
    lead = ""
    if seed:           # the opening context comes first and is not a turn: it has no number and nothing cites it
        src = f", from {seed['source']}" if seed.get("source") else ""
        lead = f"**Context, {seed['by']}, {seed['at']}{src}**\n\n{_quote(seed['text'])}"
    if not turns:
        return {"Transcript": f"{lead}\n\n{NO_TURNS}" if lead else NO_TURNS}
    def head(t):        # a transcript turn also says how far into the meeting it was said; a recap says so
        into = f", {_clock(t['start'])} into the meeting" if isinstance(t.get("start"), (int, float)) else ""
        recap = ", recap" if t.get("kind") == RECAP else ""
        return f"**Turn {t['n']}, {t['speaker']}, {t['at']}{into}{recap}**"
    blocks = [f"{head(t)}\n\n{_quote(t['text'])}" for t in turns]
    return {"Transcript": "\n\n".join([lead, *blocks] if lead else blocks)}


def render(fm: dict, notes: str = "") -> str:
    fm = order(fm)
    return join_doc(fm, render_sections({**derived_sections(fm), "Notes": notes}, SECTIONS, tail="Notes"))


def parse(text: str) -> tuple[dict, dict[str, str]]:
    fm, body = split_doc(text)
    return fm, split_sections(body, SECTIONS, tail="Notes")


def drift(fm: dict, sections: dict[str, str]) -> list[str]:
    fresh = derived_sections(fm)
    return [n for n in DERIVED if sections.get(n, "").strip() != fresh[n].strip()]


def history_problems(old: dict, new: dict, renaming: bool = False) -> list[str]:
    """How `new` breaks the append-only rules against `old`, the file as it is on disk now: earlier turns are
    unchanged, new turns are only appended, and `suggested` only grows."""
    out = []
    ot, nt = old.get("turns"), new.get("turns")
    def words(turns):           # `renaming` (only `ideation authors map`) compares what a turn said, not who said it
        return [{k: v for k, v in t.items() if k != "speaker"} if renaming and isinstance(t, dict) else t for t in turns]
    if isinstance(ot, list) and isinstance(nt, list) and words(nt[:len(ot)]) != words(ot):
        out.append("an earlier turn was changed or removed; turns are only appended to (a correction is a new turn)")
    if old.get("kind") == "transcript" and isinstance(ot, list) and isinstance(nt, list):
        # the meeting is fixed when it is published; the only thing a later write adds is a recap of it
        added = nt[len(ot):]
        if len(nt) < len(ot) or any(not isinstance(t, dict) or t.get("kind") != RECAP for t in added):
            out.append("a transcript session's turns are fixed when it is published; only a recap is appended to it")
    os_, ns = old.get("suggested"), new.get("suggested")
    if isinstance(os_, list) and isinstance(ns, list) and ns[:len(os_)] != os_:
        out.append("suggested only grows: an earlier entry was changed or removed")
    for key in ("session_id", "kind", "created_at", "seed"):
        if old.get(key) != new.get(key):
            out.append(f"{key} cannot change after the session is created")
    return out


def kind_problems(fm: dict) -> list[str]:
    """What the session's kind requires: a transcript says who agreed (`consent`) and where it came from (`source`),
    and no other kind has either."""
    if fm.get("kind") == "transcript":
        return [f"a transcript session needs {k}" for k in ("consent", "source") if k not in fm]
    return [f"only a transcript session has {k}" for k in ("consent", "source") if k in fm]


def seed_problems(fm: dict) -> list[str]:
    """What a stored seed must satisfy (the size limit is a setting, so it is checked when the seed is written)."""
    seed = fm.get("seed")
    if seed is None:
        return []
    if fm.get("kind") == "transcript":
        return ["a transcript session has no seed: it records a meeting as it was published"]
    bad = check_seed(seed.get("text"), seed.get("source"))
    return [f"seed: {bad}"] if bad else []


def turn_problems(turns: list[dict]) -> list[str]:
    out = []
    for i, t in enumerate(turns, start=1):
        if t.get("n") != i:
            out.append(f"turn numbers must run 1 to {len(turns)} without gaps; the turn at position {i} is numbered {t.get('n')}")
            break
    persons = {t.get("n") for t in turns if is_person(t)}
    for t in turns:
        bad = check_turn_text(t.get("text"))
        if bad:
            out.append(f"turn {t.get('n')}: {bad}")
        if t.get("kind") == RECAP and is_person(t):
            out.append(f"turn {t.get('n')}: only an assistant turn can be a recap")
        if "reply_to" in t and (t["reply_to"] not in persons or t["reply_to"] >= t.get("n", 0) or is_person(t)):
            out.append(f"turn {t.get('n')}: reply_to must name an earlier turn of a person, and only an assistant turn has one")
    return out


# Writers (onto a Store, so the validation gate sees every change) -----------------------------

def ids(store) -> list[str]:
    return [id_of(r) for r in store.list(DIR)]


def exists(store, session_id: str) -> bool:
    return is_session_id(session_id) and store.exists(rel_of(session_id))


def load(store, session_id: str) -> tuple[dict, str]:
    text = store.read(rel_of(session_id)) if is_session_id(session_id) else None
    if text is None:
        raise KBError(f"no session {session_id!r}")
    try:
        fm, sections = parse(text)
    except ValueError as e:
        raise KBError(f"{rel_of(session_id)}: {e}")
    return fm, sections.get("Notes", "")


def put(store, fm: dict, notes: str = "") -> bool:
    return store.write(rel_of(fm["session_id"]), render(fm, notes))


def create(store, *, title: str, who: str, kind: str = "chat", now: str | None = None,
           seed: str | None = None, source: str | None = None, seed_limit: int | None = None) -> dict:
    """Starts a session. `seed` is the opening context (no model is called): it is stored in the record as
    `seed: {text, source?, by, at}` and cannot change afterwards."""
    bad = check_title(title)
    if bad:
        raise KBError(bad)
    if seed is None and source is not None:
        raise KBError("a seed source needs a seed")
    if seed is not None:
        bad = check_seed(seed, source, seed_limit)
        if bad:
            raise KBError(bad)
    if kind not in KINDS:
        raise KBError(f"kind must be one of {', '.join(KINDS)}")
    if kind == "group" and not store.kb.is_shared:
        raise KBError(NOT_SHARED)
    now = now or now_utc()
    sid = new_id(title, f"{now}|{who}", taken=set(ids(store)))
    fm = blank(sid, title=title, who=who, now=now, kind=kind,
               seed=make_seed(seed, source, who, now) if seed is not None else None)
    put(store, fm)
    return fm


def append_turn(store, session_id: str, speaker: str, text: str, now: str | None = None,
                reply_to: int | None = None, kind: str | None = None) -> dict:
    """Appends one turn and returns it. A new speaker joins the participants (the assistant does not). An assistant
    turn records `reply_to`, the number of the person turn it answers; a recap (`kind="recap"`) answers none."""
    bad = check_turn_text(text)
    if bad:
        raise KBError(bad)
    fm, notes = load(store, session_id)
    if fm.get("kind") == "transcript" and kind != RECAP:
        raise KBError("a transcript session takes no new turns: it records a meeting as it was published")
    turn = {"n": len(fm["turns"]) + 1, "speaker": speaker, "text": normalize_text(text), "at": now or now_utc()}
    if reply_to is not None:
        turn["reply_to"] = reply_to
    if kind is not None:
        turn["kind"] = kind
    fm = {**fm, "turns": [*fm["turns"], turn]}
    if speaker != ASSISTANT and speaker not in {p["id"] for p in fm["participants"]}:
        fm["participants"] = [*fm["participants"], {"id": speaker}]
    put(store, fm, notes)
    return turn


def set_notes(store, session_id: str, text: str) -> dict:
    """Replaces the human-owned `## Notes` of a session; the turns and everything else stay as they are."""
    fm, notes = load(store, session_id)
    text = text.replace("\r\n", "\n").strip()
    changed = text != notes.strip()
    if changed:
        put(store, fm, f"\n{text}\n" if text else "")
    return {"session": fm, "changed": changed}


def status_of(fm: dict) -> str:
    return fm.get("status") or "open"


def set_status(store, session_id: str, status: str) -> dict:
    """Closes or reopens a session (`status` is `closed` or `open`). A reopened session drops the key, so a record that
    was never closed and one that was reopened read the same. Returns `{session, changed}`."""
    if status not in STATUSES:
        raise KBError(f"status must be one of {', '.join(STATUSES)}")
    fm, notes = load(store, session_id)
    changed = status_of(fm) != status
    if changed:
        fm = {k: v for k, v in fm.items() if k != "status"}
        if status == "closed":
            fm["status"] = "closed"
        put(store, fm, notes)
    return {"session": fm, "changed": changed}


def closed_message(session_id: str) -> str:
    return (f"{session_id} is closed, so it takes no new turns; reopen it first "
            f"(`acadus-kb ideation session reopen {session_id}`). Its suggestions can still be decided")


def add_suggested(store, session_id: str, proposal_ids: list[str]) -> list[str]:
    """Adds proposal ids that are not there yet, at the end. Returns the ones added."""
    fm, notes = load(store, session_id)
    fresh = [p for p in dict.fromkeys(proposal_ids) if p not in fm["suggested"]]
    if fresh:
        put(store, {**fm, "suggested": [*fm["suggested"], *fresh]}, notes)
    return fresh


# Replies that could not be written yet ----------------------------------------------------------

def pending_path(kb, session_id: str):
    return kb.state / "ideation" / "pending" / f"{session_id}.json"


def pending_replies(kb, session_id: str) -> list[dict]:
    import json
    p = pending_path(kb, session_id)
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [d for d in data if isinstance(d, dict) and d.get("text")] if isinstance(data, list) else []


def add_pending(kb, session_id: str, reply: dict) -> None:
    """Keeps a paid reply that the lock kept from being written. Derived state under `.acadus-kb/`, outside git."""
    import json
    from acadus_kb.util import atomic_write
    p = pending_path(kb, session_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    atomic_write(p, json.dumps([*pending_replies(kb, session_id), reply], ensure_ascii=False, indent=1))


def flush_pending(store, session_id: str) -> int:
    """Appends the pending replies of a session, in order, to the staged store (the caller holds the lock and
    commits, then calls `clear_pending`). Returns how many."""
    items = pending_replies(store.kb, session_id)
    for d in items:
        append_turn(store, session_id, ASSISTANT, d["text"], now=d.get("at"), reply_to=d.get("reply_to"))
    return len(items)


def clear_pending(kb, session_id: str) -> None:
    pending_path(kb, session_id).unlink(missing_ok=True)


# What each turn did with its extraction ----------------------------------------------------------------------

def turns_path(kb, session_id: str):
    return kb.state / "ideation" / "turns" / f"{session_id}.json"


def turn_records(kb, session_id: str) -> dict[int, dict]:
    """What each turn's extraction dropped, skipped, and noted, by the number of the person turn: `{filed, dropped,
    cost_usd}`. Derived state under `.acadus-kb/`, outside git, so a turn made on another machine has none."""
    import json
    try:
        data = json.loads(turns_path(kb, session_id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {int(k): v for k, v in data.items() if isinstance(v, dict)} if isinstance(data, dict) else {}


def record_turn(kb, session_id: str, turn: int, result: dict) -> None:
    """Keeps the drop reasons and notes of a turn so a page can show them later; the stream carries them live."""
    import json
    from acadus_kb.util import atomic_write
    # Only what every reader of a shared KB may see: what was filed and what was dropped or skipped, with the
    # reasons code wrote. Notes and errors can carry a provider's or a layer's exception text, so they stay in the live
    # event for the person who ran the turn.
    keep = {"filed": [{k: f.get(k) for k in ("proposal", "type", "label", "grounding")} for f in result.get("suggested") or []],
            "dropped": [{k: d.get(k) for k in ("what", "label", "target", "reason", "proposal") if d.get(k) is not None}
                        for d in result.get("dropped") or []],
            "cost_usd": result.get("cost_usd"), "at": now_utc()}
    p = turns_path(kb, session_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    atomic_write(p, json.dumps({**{str(k): v for k, v in turn_records(kb, session_id).items()}, str(turn): keep},
                               ensure_ascii=False, indent=1))
