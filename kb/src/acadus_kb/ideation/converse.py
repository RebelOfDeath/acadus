"""A turn of a conversation: the person's words stored, a reply through the Ask engines, and ideas drawn out of the
turn as suggestions a person accepts or drops.

Four steps (design/ideation.md, "A turn, step by step"):

1. The person's turn is stored first, under the writer lock, and the lock is released before any model call.
2. The reply comes from the same engines as Ask (`claude -p`, `codex exec`, or the harness) with the KB's read tools
   over every layer and `ideas`; it is stored as an `assistant` turn under a second, short hold of the lock.
3. The extraction is a structured call over the new turn, a few turns before it, the session's ideas, and a fact
   pack. The fact pack does not depend on the engine: the records the reply cites, and the top results of a search
   over the person's words. Code drops grounding whose target is not in the fact pack or whose quote the target does
   not hold, and items that cite turns that are not the person's, then files what is left as `ideation-suggest`
   proposals. The model never writes a record.
4. Both calls together stay inside `[ideation] turn_budget_usd`; both are in a run log with their cost.

Nothing raises past `turn`: a failure is a result with `status: failure`, and the person's turn stays."""
from __future__ import annotations

import contextlib
import json
import os
import re
import time
import uuid
from datetime import datetime, timezone

from acadus_kb import ask, extensions, index, providers, upstreams
from acadus_kb.kb import KB, KBError, Lock, LockBusy, RunLog, Store
from acadus_kb.proposals import file_proposal, resolved_proposals, same_patch_open
from acadus_kb.search import STOPWORDS
from acadus_kb.tools import ask_tools_for
from acadus_kb.util import estimate_tokens, normalize_for_match
from acadus_kb.validate import Validator

from . import ops, sessions
from .grounding import Ambiguous, Grounder, holds
from .model import LOCAL, TYPES
from .proposals import patch_problem

STAGE_CONVERSE, STAGE_EXTRACT = "ideation.converse", "ideation.extract"
CREATED_BY = "ideation-converse"
SEARCH_LIMIT, CITED_LIMIT, EARLIER_TURNS = 8, 16, 4
TEXTS_PER_RECORD, TEXT_CHARS, TURN_CHARS = 6, 700, 2000
CITE_RE = re.compile(r"\[\[([^\]\n]+)\]\]")
PREFIXES = {"papers/": None, "claims/": None, "concepts/": "concept", "challenges/": "challenge"}
LOCK_TRIES = 8


def _num(cfg: dict, key: str, default, cast=float):
    value = cfg.get(key)
    return cast(default if value is None or value == "" else value)


def settings(kb) -> dict:
    """The `[ideation]` limits. The turn budget is held to the server's Ask ceiling on a hosted KB."""
    cfg = extensions.ext_config(kb, extensions.installed()["ideation"])
    own = extensions.config_budget(cfg, "turn_budget_usd", 0.5)
    return {"context_turns": max(0, _num(cfg, "context_turns", 20, int)),
            "own_budget": own, "budget": extensions.capped_budget(kb, own, "[ideation] turn_budget_usd"),
            "extract_timeout_s": max(1.0, _num(cfg, "extract_timeout_s", 300)),
            "reply_lock_wait_s": max(0.0, _num(cfg, "reply_lock_wait_s", 120)),
            "max_turn_chars": max(1, _num(cfg, "max_turn_chars", 8000, int)),
            "max_seed_chars": max(1, _num(cfg, "max_seed_chars", 8000, int)),
            "get_turns": max(1, _num(cfg, "get_turns", 40, int))}


def converse_model(kb, engine: str) -> tuple[str, str]:
    """The model and effort of the reply: `[ideation] model` and `effort` when set, else what Ask uses on the engine
    (so a conversation costs what an Ask costs until a person sets its own). A KB the server forced ignores its own
    keys: the server picks the models."""
    model, effort = ask.ask_model(kb, engine)
    if extensions.server_forced(kb):
        return model, effort
    cfg = extensions.ext_config(kb, extensions.installed()["ideation"])
    return cfg.get("model") or model, cfg.get("effort") or effort


# Locking ---------------------------------------------------------------------------------

def _write(kb: KB, label: str, fn, wait_s: float = 2.0, sid: str | None = None):
    """Runs `fn(store)` under the lock and commits it through the validator. The lock is held for the write only.
    A lock another writer holds is waited for up to `wait_s` seconds (a turn must not fail because a `mark` is
    mid-write). With `sid`, replies that an earlier turn could not write are appended first, under the same lock."""
    deadline = time.monotonic() + wait_s
    while True:
        try:
            with Lock(kb, label):
                store = Store(kb)
                flushed = sessions.flush_pending(store, sid) if sid else 0
                out = fn(store)
                res = store.commit(Validator(kb))
            if res["status"] != "success":
                raise KBError("validation refused the write: " + "; ".join(res["errors"][:5]))
            if flushed:
                sessions.clear_pending(kb, sid)
            return out
        except LockBusy:
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.25)


PROCESS_TOKEN = uuid.uuid4().hex        # names this process; a lock file from the same pid with another token is a restart's leftover
LOCK_MARGIN_S = 60


def bounded_provider(kb: KB, timeout_s: float):
    """The KB's provider with each attempt of a call held to `timeout_s` (`provider.timeout_s`), on a copy of the
    configuration, so a call that hangs ends and the turn lock's time bound holds."""
    import copy
    view = copy.copy(kb)
    view.config = copy.deepcopy(kb.config)
    view.config.set("provider.timeout_s", max(1, int(timeout_s)))
    return providers.get_provider(view)


def _attempts(kb: KB) -> int:
    try:
        return max(1, int(kb.config.get("provider.retries") or 3))
    except (TypeError, ValueError):
        return 3


def time_bound_s(kb: KB, what: str, batches: int = 1) -> float:
    """How long a holder of the session's turn lock may take, in seconds, by what it does: a turn is the reply
    (`web.ask_timeout_s`) plus the extraction (`[ideation] extract_timeout_s` for each attempt of the call), a recap is
    its own call (`recap_timeout_s`), an extraction over a transcript is that call once per batch, and a close takes
    the longest of them. The lock is stale only after this and a margin."""
    ask = _num({"x": kb.config.get("web.ask_timeout_s")}, "x", 600, float)
    cfg = extensions.ext_config(kb, extensions.installed()["ideation"])
    extract = max(1.0, _num(cfg, "extract_timeout_s", 300)) * _attempts(kb)
    recap = max(1.0, _num(cfg, "recap_timeout_s", 300)) * _attempts(kb)
    if what == "recap":
        return recap + LOCK_MARGIN_S
    if what == "extract":
        return extract * max(1, batches) + LOCK_MARGIN_S
    if what == "close":
        return max(ask + extract, recap) + LOCK_MARGIN_S
    return ask + extract + LOCK_MARGIN_S


class TurnLock(Lock):
    """One turn at a time in a session: a lock file per session under `.acadus-kb/ideation/locks/`. Held for the
    whole turn, model calls included, which is why it is not the writer lock. The lock is stale when its process is
    gone, when the same pid has another start token (a restart reused the pid), or when it is older than the bound
    its holder wrote into it (`time_bound_s`: the whole turn's time limit plus a margin), so a hung or killed turn
    never locks a session for good and a live one is never cut short. Only the holder whose token is in the file
    releases it: a holder whose lock went stale and was taken over never deletes the new holder's file."""

    def __init__(self, kb: KB, session_id: str, who: str | None = None, what: str = "turn", batches: int = 1):
        super().__init__(kb, f"ideation {what}")
        self.path = kb.state / "ideation" / "locks" / f"{session_id}.lock"
        self.holder = uuid.uuid4().hex
        self.limit_s = time_bound_s(kb, what, batches)
        self.extra = {"token": PROCESS_TOKEN, "holder": self.holder, "limit_s": self.limit_s,
                      **({"by": who} if who else {}), "what": what}
        self.kb = kb

    def _stale(self) -> bool:
        if super()._stale():
            return True
        info = self._info()
        if info.get("pid") == os.getpid() and info.get("token") not in (None, PROCESS_TOKEN):
            return True
        try:
            started = datetime.fromisoformat(str(info.get("at")).replace("Z", "+00:00"))
        except ValueError:
            return True
        limit = info.get("limit_s")
        if not isinstance(limit, (int, float)) or not limit > 0:
            limit = time_bound_s(self.kb, str(info.get("what") or "turn"))
        return (datetime.now(timezone.utc) - started).total_seconds() > limit

    def __enter__(self):
        try:
            return super().__enter__()
        except LockBusy:
            raise TurnBusy("a turn is already in progress in this session") from None

    def __exit__(self, *exc):
        if self.held:
            if self._info().get("holder") in (None, self.holder):       # None: a lock file written before holders had tokens
                self.path.unlink(missing_ok=True)
            self.held = False


class TurnBusy(KBError):
    """Another turn (or a recap) holds the session's turn lock."""


@contextlib.contextmanager
def exclusive(kb: KB, session_id: str, who: str | None, what: str = "close", wait_s: float | None = None):
    """The session's turn lock for a change that must not interleave with a turn (closing or reopening). A turn
    that holds it is waited for, up to `reply_lock_wait_s`, so a turn either started before the change and finishes
    first, or starts after it and sees it."""
    deadline = time.monotonic() + (settings(kb)["reply_lock_wait_s"] if wait_s is None else wait_s)
    while True:
        try:
            lock = TurnLock(kb, session_id, who, what)
            lock.__enter__()
            break
        except TurnBusy:
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.25)
    try:
        yield
    finally:
        lock.__exit__(None, None, None)


def turn_in_progress(kb: KB, session_id: str) -> bool:
    """Whether a live process is in the middle of a turn of this session (its lock file names a process that exists)."""
    lock = TurnLock(kb, session_id)
    return lock.path.exists() and not lock._stale()


def turn_state(kb: KB, session_id: str) -> dict | None:
    """Who is speaking in a session right now: `{by, since, what}` (`what` is `turn`, `recap`, or `extract`; `by` is absent for a
    turn that was started with no name), or None when no live process holds the session's turn lock."""
    lock = TurnLock(kb, session_id)
    if not lock.path.exists() or lock._stale():
        return None
    info = lock._info()
    what = info.get("what") or "turn"
    if what == "close":
        return None             # a status change holds the lock for a moment; nobody is speaking
    return {"by": info.get("by") if what in ("turn", "extract") else None, "since": info.get("at"), "what": what}


def check_open(store: Store, session_id: str, recap: bool = False) -> None:
    """Raises a KBError when nothing may be added to the session: it is closed (its suggestions can still be decided),
    or it is a published transcript, which takes a recap and nothing else. Every path that adds a turn calls this
    under the session's turn lock."""
    fm, _ = sessions.load(store, session_id)
    if sessions.status_of(fm) == "closed":
        raise KBError(sessions.closed_message(session_id))
    if fm.get("kind") == "transcript" and not recap:
        raise KBError("a transcript session takes no new turns: it records a meeting as it was published (a recap can be added)")


def flush(kb: KB, session_id: str) -> int:
    """Writes the replies a turn could not (see `reply_lock_wait_s`) into the session, under the lock. Returns how many."""
    n = len(sessions.pending_replies(kb, session_id))
    if n:
        _write(kb, "ideation pending replies", lambda s: None, sid=session_id)
    return n


def _run_log(kb: KB, name: str) -> RunLog:
    """A run log whose file is its own even when another turn started in the same second."""
    log = RunLog(kb, name)
    base, n = log.path, 1
    while log.path.exists():
        log.path = base.with_name(f"{base.stem}-{n}{base.suffix}")
        n += 1
    return log


# What the model sees ---------------------------------------------------------------------

def _cut(text: str, limit: int) -> str:
    text = text.strip()
    return text if len(text) <= limit else text[:limit].rstrip() + " [cut]"


def render_seed(seed: dict | None) -> list[str]:
    """The session's opening context as prompt lines (none for a session without one). It is always included, whatever
    `context_turns` says, since it is how the conversation began."""
    if not seed:
        return []
    src = f" (from {seed['source']})" if seed.get("source") else ""
    return [f"Context this session was started with{src}, written by {seed['by']}:", seed["text"].strip(), ""]


def render_question(prior: list[dict], person: dict, seed: dict | None = None) -> str:
    """The session's opening context, if it has one, then the session so far, compactly and most recent last, then the
    person's new turn."""
    lines = render_seed(seed)
    if prior:
        lines.append("Conversation so far (most recent last):")
        lines += [f"[{t['n']}] {t['speaker']}: {_cut(t['text'], TURN_CHARS)}" for t in prior]
        lines.append("")
    lines.append(f"New turn [{person['n']}] from {person['speaker']}:")
    lines.append(person["text"].strip())
    return "\n".join(lines)


def cited_ids(reply: str) -> list[tuple[str, str | None]]:
    """The record ids a reply cites in the KB's `[[...]]` style, with a kind hint for `concepts/` and `challenges/`
    links, in order and without repeats. Links to ideas and sessions are not records of the literature."""
    out: dict[tuple[str, str | None], None] = {}
    for raw in CITE_RE.findall(reply or ""):
        target, hint = raw.split("|", 1)[0].strip(), None
        for prefix, kind in PREFIXES.items():
            if target.startswith(prefix):
                target, hint = target[len(prefix):], kind
                break
        if not target or target.startswith(("ideas/", "sessions/")) or "/" in target:
            continue
        out[(target, hint)] = None
    return list(out)


def _terms(text: str, n: int = 8) -> list[str]:
    seen: dict[str, int] = {}
    for w in re.findall(r"[A-Za-z][A-Za-z0-9'-]{3,}", (text or "").lower()):
        if w not in STOPWORDS:
            seen[w] = seen.get(w, 0) + 1
    ranked = sorted(seen, key=lambda w: (-seen[w], -len(w), w))
    return ranked[:n]


def layer_names(kb) -> list[str]:
    return [LOCAL, *(u.name for u in upstreams.upstream_list(kb))] if upstreams.has_upstreams(kb) else [LOCAL]


class FactPack:
    """The records the extraction may ground on, keyed by `(layer, kind, target)`, each with the texts a quote may
    come from. Built from the KB, never from what a model says it read. `notes` collects what could not be read."""

    def __init__(self, kb: KB, store: Store):
        self.grounder = Grounder(kb, store)
        self.kb = kb
        self.layers = layer_names(kb)
        self.records: dict[tuple[str, str, str], object] = {}
        self.notes: list[str] = []

    def add(self, target: str, layer: str, hint: str | None = None) -> bool:
        try:
            found = self.grounder.target(layer, target, hint, strict=False)
        except Ambiguous:                       # a slug that is a concept and a challenge: both are in the pack, by kind
            return any([self.add(target, layer, "concept"), self.add(target, layer, "challenge")])
        if not found:
            return False
        self.records[(layer, found.kind, found.id)] = found
        return True

    def add_cited(self, reply: str) -> int:
        n = 0
        for target, hint in cited_ids(reply)[:CITED_LIMIT]:
            for layer in self.layers:
                n += self.add(target, layer, hint)
        return n

    def add_search(self, text: str) -> int:
        """The best `SEARCH_LIMIT` results of a search over the person's words, across layers. A layer whose search
        fails is skipped with a note that names it; the others still contribute."""
        terms = _terms(text)
        if not terms:
            return 0
        from acadus_kb import layered
        expr = " OR ".join(f'"{t}"' for t in terms)
        hits = []
        for layer in self.layers:
            try:
                res = layered.search(self.kb, expr, limit=SEARCH_LIMIT * 3, raw=True, layer=layer)
            except Exception as e:
                self.notes.append(f"the search of layer {layer} failed ({e}); that layer adds only the records the reply cites")
                continue
            hits += [(r["score"], layer, r) for r in res["results"]]
        hits.sort(key=lambda h: -h[0])
        n = 0
        for _, layer, r in hits:
            if n >= SEARCH_LIMIT:
                break
            if r["kind"] not in ("paper", "claim", "concept", "challenge"):
                continue
            n += self.add(r["id"], layer, r["kind"] if r["kind"] in ("concept", "challenge") else None)
        return n

    def entries(self) -> list[dict]:
        return [{"target": t.id, "layer": layer, "kind": t.kind, "label": t.label,
                 "texts": [_cut(x, TEXT_CHARS) for x in t.texts[:TEXTS_PER_RECORD]]}
                for (layer, _, _), t in self.records.items()]

    def resolve(self, target: str, layer: str | None, kind: str | None = None):
        """The `(layer, Target)` a grounding entry names, or None. A wrong layer is corrected when the target is in
        the pack in exactly one layer; a slug that is a concept and a challenge needs its `kind`."""
        cands = [(lay, t) for (lay, _, tid), t in self.records.items() if tid == target]
        pool = [c for c in cands if c[0] == layer] or (cands if len({c[0] for c in cands}) == 1 else [])
        if len(pool) > 1 and kind:
            pool = [c for c in pool if c[1].kind == kind]
        return pool[0] if len(pool) == 1 else None


def session_ideas(store: Store, session_id: str) -> list[dict]:
    out = []
    for iid in ops.ids(store):
        fm, _ = ops.load(store, iid)
        if any(s.get("session") == session_id for s in fm.get("sources") or []):
            out.append({"id": iid, "type": fm["type"], "title": fm["title"], "statement": fm["statement"]})
    return out


def pending(store: Store, fm: dict) -> list[dict]:
    from acadus_kb.proposals import open_proposals
    ids = set(fm.get("suggested") or [])
    return [{"type": p["patch"]["type"], "title": p["patch"]["title"], "statement": p["patch"]["statement"]}
            for p in open_proposals(store) if p["id"] in ids and p["kind"] == "ideation-suggest"]


def dropped_suggestions(store: Store, session_id: str) -> list[dict]:
    """The suggestions of this session that a person dropped (rejected proposals), so they are not suggested again."""
    return [{"type": p["patch"]["type"], "label": p["patch"]["title"], "statement": p["patch"]["statement"]}
            for p in resolved_proposals(store)
            if p["kind"] == "ideation-suggest" and (p.get("decision") or {}).get("outcome") == "rejected"
            and p["patch"].get("session") == session_id]


def extraction_input(fm: dict, person: dict, reply: dict | None, ideas: list[dict], suggestions: list[dict],
                     dropped: list[dict], pack: FactPack) -> dict:
    earlier = [t for t in fm["turns"] if t["n"] < person["n"]][-EARLIER_TURNS:]
    seed = {"session_context": _cut(fm["seed"]["text"], TURN_CHARS)} if fm.get("seed") else {}
    return {"session": fm["session_id"], **seed,
            "new_turn": {"n": person["n"], "speaker": person["speaker"], "text": person["text"]},
            "earlier_turns": [{"n": t["n"], "speaker": t["speaker"], "text": _cut(t["text"], TURN_CHARS)} for t in earlier],
            "reply": {"n": reply["n"], "text": _cut(reply["text"], TURN_CHARS)} if reply else None,
            "existing_ideas": ideas, "pending_suggestions": suggestions, "dropped_suggestions": dropped,
            "fact_pack": pack.entries()}


# What code checks ----------------------------------------------------------------------------

def _statement_key(item_type: str, statement: str) -> tuple[str, str]:
    return item_type, normalize_for_match(statement)


def vet(items: list[dict], fm: dict, pack: FactPack, dropped_before: list[dict] = ()) -> tuple[list[dict], list[dict]]:
    """The items that may be filed, as `ideation-suggest` patches, and what was dropped and why. Grounding is
    dropped entry by entry; an item is dropped whole when it cites a turn that is not one of this session's
    person turns, cites none, equals a suggestion a person dropped earlier in this session (same type and
    normalized statement), or cannot make a valid patch."""
    person_turns = {t["n"] for t in fm["turns"] if sessions.is_person(t)}
    refused = {_statement_key(d["type"], d["statement"]) for d in dropped_before}
    keep, dropped = [], []
    for item in items:
        label = (item.get("label") or "").strip() or "(no label)"
        turns = sorted({n for n in item.get("turns") or [] if isinstance(n, int)})
        if not turns or any(n not in person_turns for n in turns):
            dropped.append({"what": "item", "label": label,
                            "reason": "it cites " + ("no turn" if not turns else
                                                     f"turns that are not a person's turn of this session ({item.get('turns')})")})
            continue
        if _statement_key(item["type"], item["statement"]) in refused:
            dropped.append({"what": "item", "label": label, "reason": "it repeats a suggestion dropped earlier in this session"})
            continue
        entries = []
        for g in item.get("grounding") or []:
            found = pack.resolve(g["target"], g.get("layer"), g.get("kind"))
            if found is None:
                dropped.append({"what": "grounding", "label": label, "target": g["target"],
                                "reason": "the target is not in the fact pack"})
                continue
            layer, target = found
            if not holds(g["quote"], target.texts):
                dropped.append({"what": "grounding", "label": label, "target": g["target"],
                                "reason": f"the quote is not text the {target.kind} holds"})
                continue
            entry = {"target": target.id, "layer": layer, "relation": g["relation"], "evidence": g["quote"].strip()}
            if target.kind in ("concept", "challenge"):
                entry["target_kind"] = target.kind
            if all((e["target"], e["layer"], e["relation"], e.get("target_kind")) !=
                   (entry["target"], layer, entry["relation"], entry.get("target_kind")) for e in entries):
                entries.append(entry)
        patch = {"type": item["type"], "title": item["label"].strip(), "statement": item["statement"].strip(),
                 "session": fm["session_id"], "turns": turns}
        if entries:
            patch["grounding"] = entries
        why = patch_problem("ideation-suggest", patch)
        if why:
            dropped.append({"what": "item", "label": label, "reason": why})
            continue
        keep.append(patch)
    return keep, dropped


def file_items(store: Store, patches: list[dict], session_id: str,
               created_by: str = CREATED_BY) -> tuple[list[dict], list[dict], list[str]]:
    """Files each patch as a proposal. Returns what was filed, what was not (and why), and the ids to add to the
    session's `suggested`. A suggestion a person dropped before is not filed again (the proposal machinery keeps a
    rejected proposal for the same patch), one already accepted is not either, and one still open is not duplicated."""
    approved = {json.dumps(p["patch"], sort_keys=True): p for p in resolved_proposals(store)
                if p["kind"] == "ideation-suggest" and (p.get("decision") or {}).get("outcome") == "approved"}
    filed, skipped, ids = [], [], []
    for patch in patches:
        label = patch["title"]
        done = approved.get(json.dumps(patch, sort_keys=True))
        if done:
            skipped.append({"what": "item", "label": label, "reason": "accepted before as "
                            f"{(done['decision'].get('applied') or {}).get('idea', 'an idea')}", "proposal": done["id"]})
            continue
        was_open = same_patch_open(store, "ideation-suggest", patch)
        p = file_proposal(store, "ideation-suggest", summary=f"Suggest {patch['type']}: {label[:100]}",
                          rationale=f"Drawn from turn {', '.join(map(str, patch['turns']))} of {session_id}.",
                          evidence=[], patch=patch, created_by=created_by)
        if p.get("decision"):
            skipped.append({"what": "item", "label": label, "reason": "dropped before, so it is not suggested again",
                            "proposal": p["id"]})
            continue
        ids.append(p["id"])
        if was_open:
            skipped.append({"what": "item", "label": label, "reason": "already suggested and still open",
                            "proposal": p["id"]})
            continue
        filed.append({"proposal": p["id"], "type": patch["type"], "label": label,
                      "grounding": len(patch.get("grounding") or [])})
    return filed, skipped, ids


# The turn ------------------------------------------------------------------------------------

def _estimate(kb: KB, engine: str, question: str, pack_chars: int) -> dict:
    from acadus_kb import llm
    model, effort = converse_model(kb, engine)
    p = llm.price(kb, model)
    reply_in = estimate_tokens(kb.load_prompt(STAGE_CONVERSE)) + estimate_tokens(question) + 6000
    reply = (reply_in * p["input"] + (900 + llm.THINKING_ALLOWANCE.get(effort, 3000)) * p["output"]) / 1_000_000
    extract = llm.estimate_cost(kb, STAGE_EXTRACT, question + "x" * pack_chars, output_tokens=600)
    return {"reply_usd": round(reply, 4), "extract_usd": round(extract, 4), "total_usd": round(reply + extract, 4)}


def check_text(kb: KB, text: str) -> str:
    """The text as it will be stored, or a KBError: not empty, and no longer than `[ideation] max_turn_chars`."""
    text = sessions.normalize_text(text)
    if not text:
        raise KBError("say what? the text is empty")
    limit = settings(kb)["max_turn_chars"]
    if len(text) > limit:
        raise KBError(f"this turn is {len(text)} characters and a turn is at most {limit} ([ideation] max_turn_chars); "
                      "say it in parts. Whole meeting transcripts come with a later release")
    return text


def plan(kb: KB, session_id: str, text: str, user=None) -> dict:
    """What a turn would cost and read, with no model call and nothing stored. The fact pack here is the search
    part only; the records the reply will cite are added after the reply."""
    who = ops.who(kb, user)
    text = check_text(kb, text)
    store = Store(kb)
    fm, _ = sessions.load(store, session_id)
    check_open(store, session_id)
    prior = fm["turns"][-settings(kb)["context_turns"]:] if settings(kb)["context_turns"] else []
    person = {"n": len(fm["turns"]) + 1, "speaker": who, "text": text}
    question = render_question(prior, person, fm.get("seed"))
    pack = FactPack(kb, store)
    pack.add_search(text)
    chars = len(json.dumps(pack.entries(), ensure_ascii=False))
    from acadus_kb import llm
    engine = ask.engine_for(kb)
    return {"status": "success", "plan": True, "session": session_id, "engine": engine,
            "reply_model": converse_model(kb, engine)[0], "extract_model": llm.stage_model(kb, STAGE_EXTRACT)[0],
            "context_turns": len(prior), "question_chars": len(question), "notes": pack.notes,
            "fact_pack": {"records": len(pack.records), "chars": chars,
                          "note": "the search results only; the records the reply cites are added after it"},
            "estimate": _estimate(kb, engine, question, chars), "turn_budget_usd": settings(kb)["budget"]}


def turn(kb: KB, session_id: str, text: str, user=None, *, emit=None, role: str | None = None) -> dict:
    """Runs one turn for the person `user` (see `ops.who`). Never raises. A failure says in `stored` whether the
    person's turn was written, so a page knows whether to keep what it showed."""
    state = {"stored": False}
    try:
        return _turn(kb, session_id, text, user, emit or (lambda ev: None), role, state)
    except KBError as e:
        return {"status": "failure", "session": session_id, "error": str(e), "stored": state["stored"]}
    except Exception as e:      # a bug or a provider fault must not take the command or the MCP server down
        return {"status": "failure", "session": session_id, "error": f"{type(e).__name__}: {e}", "stored": state["stored"]}


def _turn(kb: KB, session_id: str, text: str, user, emit, role, state: dict) -> dict:
    who = ops.who(kb, user)
    cfg = settings(kb)
    text = check_text(kb, text)
    if not sessions.exists(Store(kb), session_id):
        raise KBError(f"no session {session_id!r}")
    with TurnLock(kb, session_id, who):
        check_open(Store(kb), session_id)           # under the lock: a close either came before this turn or waits for it
        return _locked_turn(kb, session_id, text, who, cfg, emit, role, state)


def _locked_turn(kb: KB, session_id: str, text: str, who: str, cfg: dict, emit, role, state: dict) -> dict:
    # 1. Store the person's turn (after any reply an earlier turn could not write); the lock is gone before any model call.
    person = _write(kb, "ideation say", lambda s: sessions.append_turn(s, session_id, who, text), sid=session_id)
    state["stored"] = True
    out: dict = {"status": "success", "session": session_id, "turn": person["n"], "notes": [], "stored": True}
    log = _run_log(kb, "ideation say")
    spent = 0.0
    try:
        # 2. The reply.
        fm, _ = sessions.load(Store(kb), session_id)
        prior = [t for t in fm["turns"] if t["n"] < person["n"]]
        prior = prior[-cfg["context_turns"]:] if cfg["context_turns"] else []
        reply = _reply(kb, log, fm, prior, person, who, cfg, emit, role)
        spent += reply.get("cost_usd") or 0.0
        if reply.get("error"):
            out.update(status="failure", error=reply["error"], cost_usd=round(spent, 6))
            out["notes"].append("your turn is stored; the reply failed, so no assistant turn was added")
            return out
        reply_turn = {"text": reply["text"], "at": _now(), "reply_to": person["n"]}
        try:
            stored = _write(kb, "ideation say", lambda s: sessions.append_turn(
                s, session_id, sessions.ASSISTANT, reply_turn["text"], now=reply_turn["at"], reply_to=person["n"]),
                wait_s=cfg["reply_lock_wait_s"], sid=session_id)
            number = stored["n"]
        except LockBusy:
            sessions.add_pending(kb, session_id, reply_turn)
            number = None
            out["notes"].append("the reply was paid for but another writer held the lock for "
                                f"{cfg['reply_lock_wait_s']:.0f} s; it is kept in {sessions.pending_path(kb, session_id).relative_to(kb.root)} "
                                "and is added to the session at the next write to it")
        out["reply"] = {"turn": number, "text": reply["text"], "cost_usd": round(reply["cost_usd"], 6),
                        "tools": reply["calls"], **({"pending": True} if number is None else {})}
        if reply.get("note"):
            out["notes"].append(reply["note"])
        # 3 and 4. The extraction, inside what is left of the budget.
        out.update(suggested=[], dropped=[])
        try:
            spent += _extract(kb, log, session_id, person, {"n": number or person["n"] + 1, "text": reply["text"]},
                              cfg["budget"] - spent, out)
        except LockBusy:
            out["notes"].append("the extraction could not file its suggestions: another writer held the lock")
        except Exception as e:      # the reply stays, and so does everything stored so far
            out["notes"].append(f"the extraction failed ({type(e).__name__}: {e}); the reply is kept")
        out["cost_usd"] = round(spent, 6)
        out["budget_usd"] = cfg["budget"]
        return out
    finally:
        log.finish({"session": session_id, "turn": person["n"], "cost_usd": round(spent, 6)})
        out["run_log"] = str(log.path.relative_to(kb.root))
        try:
            sessions.record_turn(kb, session_id, person["n"], out)
        except OSError:
            pass            # derived state: a page that cannot show the reasons later still has the stream
        try:
            index.update(kb)
        except Exception as e:
            out["notes"].append(f"the index was not refreshed: {e}")


def _now() -> str:
    from acadus_kb.util import now_utc
    return now_utc()


def _reply(kb, log, fm, prior, person, who, cfg, emit, role) -> dict:
    started = time.time()
    entry = {"stage": STAGE_CONVERSE, "label": fm["session_id"], "started_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    errors: list[str] = []
    report: dict = {}

    def tap(event: dict) -> None:
        if event["type"] == "error":
            errors.append(event["text"])
        emit(event)

    def failed(why: str) -> dict:
        cost = float(report.get("cost_usd") or 0.0)      # a failed run is billed for what it did
        log.call({**entry, "ok": False, "error": why, "total_cost_usd": cost, "duration_s": round(time.time() - started, 2)})
        return {"error": why, "cost_usd": cost}

    try:
        engine = ask.engine_for(kb)
        model, effort = converse_model(kb, engine)
        from acadus_kb import llm
        entry.update(model=model, effort=effort, version=llm.stage_version(kb, STAGE_CONVERSE), engine=engine)
        plan = ask.prepare(kb, system=kb.load_prompt(STAGE_CONVERSE), tools=ask_tools_for(kb), model=model, effort=effort,
                           budget_usd=cfg["budget"])
        # In a shared KB the reply runs with no user: what it reads is written into a record every reader sees, so it
        # must not see the speaker's private notes or reading state. A personal KB's owner's state may inform it.
        reader = who if "@" in who and not kb.is_shared else None
        result = ask.run(kb, plan, render_question(prior, person, fm.get("seed")), user=reader, emit=tap, role=role, report=report,
                         anonymous=reader is None)
    except Exception as e:
        return failed(str(e) if isinstance(e, KBError) else f"{type(e).__name__}: {e}")
    if result is None:
        return failed(errors[-1] if errors else "the reply was not produced")
    res = result["result"]
    cost = float(res.get("cost_usd") or 0.0)
    text = (result["answer"] or "").strip()
    if not text or report.get("spoken") is False:
        why = next((e["text"] for e in result["events"] if e["type"] == "notice"), None) or res.get("subtype") or "no text"
        report["cost_usd"] = cost
        return failed(f"the model produced no reply text ({why})")
    log.call({**entry, "ok": True, "total_cost_usd": cost, "duration_s": round(time.time() - started, 2),
              "turns": res.get("turns"), "subtype": res.get("subtype")})
    note = None
    if res.get("is_error"):
        note = next((e["text"] for e in result["events"] if e["type"] == "notice"), None) or \
            f"the reply did not finish ({res.get('subtype')})"
    return {"text": text, "cost_usd": cost, "calls": result["calls"], "note": note}


def _extract(kb, log, session_id: str, person: dict, reply: dict, remaining: float, out: dict) -> float:
    """The extraction call and what code does with its answer. Returns what the call cost; adds `suggested`,
    `dropped`, and notes to `out`."""
    from acadus_kb.llm import BudgetExhausted, Runner
    from acadus_kb.providers import ProviderError
    if remaining <= 0:
        out["notes"].append("the extraction was skipped: the reply used the whole turn budget "
                            "(`[ideation] turn_budget_usd`)")
        return 0.0
    store = Store(kb)
    fm, _ = sessions.load(store, session_id)
    pack = FactPack(kb, store)
    pack.add_cited(reply["text"])
    pack.add_search(person["text"])
    out["notes"] += pack.notes
    dropped_before = dropped_suggestions(store, session_id)
    data = extraction_input(fm, person, reply, session_ideas(store, session_id), pending(store, fm), dropped_before, pack)
    provider = bounded_provider(kb, settings(kb)["extract_timeout_s"])
    runner = Runner(kb, provider, log, budget_usd=remaining)
    try:
        answer = runner.call(STAGE_EXTRACT, json.dumps(data, ensure_ascii=False, indent=1),
                             "Draw the questions, ideas, hypotheses, assumptions, and decisions out of the researcher's new "
                             "turn. The JSON follows.", label=f"{session_id}#t{person['n']}")
    except BudgetExhausted as e:
        out["notes"].append(f"the extraction was skipped: {e}")
        return runner.spent
    except ProviderError as e:
        out["notes"].append(f"the extraction failed ({e}); the reply is kept")
        return runner.spent
    items = [i for i in answer.get("items") or [] if isinstance(i, dict) and i.get("type") in TYPES]
    patches, dropped = vet(items, fm, pack, dropped_before)
    filed, skipped, ids = [], [], []
    if patches:
        def put(s):
            f, k, i = file_items(s, patches, session_id)
            filed.extend(f)
            skipped.extend(k)
            ids.extend(i)
            sessions.add_suggested(s, session_id, i)
        _write(kb, "ideation say", put)
    out["suggested"], out["dropped"] = filed, dropped + skipped
    return runner.spent
