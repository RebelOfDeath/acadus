"""The two model passes over meeting transcripts.

`extract` runs the extraction stage (`ideation.extract`, no reply calls) over batches of a published transcript session's
turns and files `ideation-suggest` proposals that cite their turns, through the checks a conversation turn's extraction
goes through (`converse.vet` and `converse.file_items`): grounding comes from a fact pack built by searching each batch's
text, and a quote is kept only when the record holds it. A suggestion a person dropped is never filed again. The
speakers of external and unknown turns can be cited and never become authors (`sharing.speakers_of`).

`suggest_redactions` runs the light model (`ideation.redact`) over an unpublished transcript and adds suggestions to its
review file; it applies none, and it runs only when `[ideation] transcript_redact_model` is true. Both have a plan form
that prints the batches and the estimated cost and calls nothing."""
from __future__ import annotations

import json

from acadus_kb import extensions, index
from acadus_kb.kb import KB, KBError, LockBusy, Store
from acadus_kb.llm import BudgetExhausted, Runner
from acadus_kb.providers import ProviderError
from acadus_kb.util import now_utc

from . import converse, sessions, sharing, transcripts
from . import transcript_redact as red
from .model import TYPES

STAGE_EXTRACT, STAGE_REDACT = converse.STAGE_EXTRACT, "ideation.redact"
CREATED_BY = "ideation-extract"
OVERLAP = 3
NOTE = ("external-1, external-2, and unknown are people who are not part of the research group: what they said may be "
        "recorded, and they are never the author of an item")
TASK = ("This is not a conversation turn: `batch` is a stretch of a recorded meeting with several people, and there is no "
        "`new_turn` or `reply`. Find the questions, ideas, hypotheses, assumptions, and decisions the participants stated in "
        "`batch.turns`, with the fields and rules you already have. `turns` are numbers of turns of `batch.turns`. The first "
        "turns repeat the end of the previous stretch, so skip what `existing_ideas`, `pending_suggestions`, or "
        "`dropped_suggestions` already hold. Skip small talk and scheduling.")


def batches(turns: list, size: int, overlap: int = OVERLAP) -> list[list]:
    """Windows of `size` turns, each starting `size - overlap` after the one before, so the last turns of a window
    open the next (an idea that straddles two windows is seen whole in one)."""
    size = max(1, size)
    step = max(1, size - min(overlap, size - 1))
    out, i = [], 0
    while i < len(turns):
        out.append(turns[i:i + size])
        if i + size >= len(turns):
            break
        i += step
    return out


def _budget(kb: KB, given: float | None) -> float:
    """What one call may spend: the smaller of `given`, `[ideation] transcript_budget_usd`, and the server's ceiling."""
    return extensions.effective_budget(kb, transcripts.settings(kb)["own_budget"], given, "budget_usd")


def _transcript_session(store, session_id: str) -> dict:
    if not sessions.exists(store, session_id):
        raise KBError(f"no session {session_id!r}")
    fm, _ = sessions.load(store, session_id)
    if fm.get("kind") != "transcript":
        raise KBError(f"{session_id} is a {fm.get('kind')} session; `transcript extract` takes a published meeting transcript")
    if sessions.status_of(fm) == "closed":
        raise KBError(sessions.closed_message(session_id))
    return fm


def meeting_turns(fm: dict) -> list[dict]:
    """The turns of the meeting itself: a recap added to a transcript session is the assistant's summary, not something
    a participant said, so no batch ever carries one."""
    return [t for t in fm["turns"] if t.get("kind") != sessions.RECAP]


def batch_input(fm: dict, batch: list[dict], store, pack, dropped: list[dict]) -> dict:
    return {"session": fm["session_id"], "task": TASK,
            "batch": {"from": batch[0]["n"], "to": batch[-1]["n"], "note": NOTE,
                      "turns": [{"n": t["n"], "speaker": t["speaker"], "text": converse._cut(t["text"], converse.TURN_CHARS)}
                                for t in batch]},
            "existing_ideas": converse.session_ideas(store, fm["session_id"]),
            "pending_suggestions": converse.pending(store, fm), "dropped_suggestions": dropped,
            "fact_pack": pack.entries()}


def serialize(data: dict) -> str:
    """The text a batch is sent as, the same for the estimate and for the call."""
    return json.dumps(data, ensure_ascii=False, indent=1)


def gate(estimates: list[float], budget: float) -> int | None:
    """The index of the first call the budget cannot cover, or None. This is the rule `Runner.call` applies before every
    call (what is left must be at least the estimate times `BUDGET_HEADROOM`), run over the estimates as if each call cost
    exactly its estimate."""
    from acadus_kb.llm import BUDGET_HEADROOM
    left = budget
    for i, est in enumerate(estimates):
        if not (left > 0 and left >= est * BUDGET_HEADROOM):          # written so that NaN does not fit
            return i
        left -= est
    return None


def plan(kb: KB, session_id: str, *, who: str, role=None, budget_usd: float | None = None) -> dict:
    """The batches and the estimated cost, with no model call and nothing stored."""
    sharing.check(kb, who, role, "transcript-extract")
    from acadus_kb import llm
    store = Store(kb)
    fm = _transcript_session(store, session_id)
    size = transcripts.settings(kb)["batch_turns"]
    rows, total = [], 0.0
    dropped = converse.dropped_suggestions(store, session_id)
    for b in batches(meeting_turns(fm), size):
        pack = converse.FactPack(kb, store)
        pack.add_search(" ".join(t["text"] for t in b))
        data = serialize(batch_input(fm, b, store, pack, dropped))
        cost = llm.estimate_cost(kb, STAGE_EXTRACT, data)           # the estimator Runner.call gates on, with its defaults
        total += cost
        rows.append({"from": b[0]["n"], "to": b[-1]["n"], "turns": len(b), "input_chars": len(data),
                     "estimate_usd": round(cost, 4)})
    budget = _budget(kb, budget_usd)
    stop = gate([r["estimate_usd"] for r in rows], budget)
    return {"status": "success", "plan": True, "session": session_id, "turns": len(meeting_turns(fm)), "batch_turns": size,
            "overlap": OVERLAP, "batches": rows, "model": llm.stage_model(kb, STAGE_EXTRACT)[0],
            "estimate_usd": round(total, 4), "budget_usd": budget,
            "fits_budget": stop is None, **({"stops_before_batch": stop + 1} if stop is not None else {}),
            "note": "the estimate is the one the budget gate uses (input and output tokens at the configured prices); "
                    "a batch the rest of the budget cannot cover (with the gate's headroom) is not started, so a run stops "
                    "early and stays inside the budget"}


def extract(kb: KB, session_id: str, *, who: str, role=None, budget_usd: float | None = None, emit=None) -> dict:
    """Runs the extraction over every batch of the session's turns inside the budget, files what survives the checks as
    `ideation-suggest` proposals (listed on the session's `suggested`), and returns the filed and dropped items."""
    sharing.check(kb, who, role, "transcript-extract")
    emit = emit or (lambda ev: None)
    store = Store(kb)
    fm = _transcript_session(store, session_id)
    budget = _budget(kb, budget_usd)
    size = transcripts.settings(kb)["batch_turns"]
    windows = batches(meeting_turns(fm), size)
    # The session's turn lock for the whole run: a turn or a recap in progress refuses it with the usual message, and
    # two extractions cannot both pay for the same batches.
    with converse.TurnLock(kb, session_id, who, "extract", batches=len(windows)):
        fm = _transcript_session(Store(kb), session_id)          # under the lock: a close either came first or waits
        windows = batches(meeting_turns(fm), size)
        return _extract_locked(kb, session_id, windows, budget, emit)


def _extract_locked(kb: KB, session_id: str, windows: list, budget: float, emit) -> dict:
    log = converse._run_log(kb, "ideation transcript extract")
    out: dict = {"status": "success", "session": session_id, "batches": len(windows), "ran": 0, "failed": 0,
                 "suggested": [], "dropped": [], "notes": [], "budget_usd": budget}
    provider = converse.bounded_provider(kb, converse.settings(kb)["extract_timeout_s"])
    runner = Runner(kb, provider, log, budget_usd=budget)
    try:
        for k, window in enumerate(windows, start=1):
            store = Store(kb)
            fm, _ = sessions.load(store, session_id)
            dropped_before = converse.dropped_suggestions(store, session_id)       # a person may decide while the run goes on
            pack = converse.FactPack(kb, store)
            pack.add_search(" ".join(t["text"] for t in window))
            out["notes"] += pack.notes
            data = batch_input(fm, window, store, pack, dropped_before)
            try:
                answer = runner.call(STAGE_EXTRACT, serialize(data),
                                     "Draw the questions, ideas, hypotheses, assumptions, and decisions out of this stretch "
                                     "of a meeting. The JSON follows.", label=f"{session_id}#b{k}")
            except BudgetExhausted as e:
                out["notes"].append(f"stopped after {out['ran']} of {len(windows)} batches: {e}")
                break
            except ProviderError as e:
                out["failed"] += 1
                out["notes"].append(f"batch {k} ({window[0]['n']} to {window[-1]['n']}) failed: {e}")
                if e.fatal:
                    break
                continue
            out["ran"] += 1
            items = [i for i in answer.get("items") or [] if isinstance(i, dict) and i.get("type") in TYPES]
            patches, dropped = converse.vet(items, fm, pack, dropped_before)
            filed, skipped, ids = [], [], []
            if patches:
                def put(s, patches=patches):
                    f, sk, i = converse.file_items(s, patches, session_id, created_by=CREATED_BY)
                    filed.extend(f)
                    skipped.extend(sk)
                    ids.extend(i)
                    sessions.add_suggested(s, session_id, i)
                try:
                    converse._write(kb, "ideation transcript extract", put)
                except LockBusy:
                    out["notes"].append(f"batch {k}: another writer held the lock, so its suggestions were not filed")
                    continue
            out["suggested"] += filed
            out["dropped"] += dropped + skipped
            emit({"type": "batch", "batch": k, "of": len(windows), "filed": len(filed), "cost_usd": round(runner.spent, 6)})
    finally:
        out["cost_usd"] = round(runner.spent, 6)
        log.finish({"session": session_id, "batches": out["ran"], "cost_usd": out["cost_usd"]})
        out["run_log"] = str(log.path.relative_to(kb.root))
        try:
            index.update(kb)
        except Exception as e:
            out["notes"].append(f"the index was not refreshed: {e}")
    if out["failed"] and not out["ran"]:
        out["status"] = "failure"
        out["error"] = "no batch ran"
    return out


# Redaction suggestions from the light model ------------------------------------------------------------

def _redact_input(review: dict, window: list[dict], spans: dict) -> dict:
    return {"turns": [{"n": t["n"], "label": t["label"], "text": red.apply_spans(t["text"], spans.get(t["n"], []))}
                      for t in window],
            "already_redacted": "email addresses, phone numbers, URLs with credentials, names of external speakers, "
                                "and everything shown as [redacted]"}


def suggest_redactions(kb: KB, tid: str, *, who: str, role=None, plan: bool = False, budget_usd: float | None = None) -> dict:
    """Asks the light model for further spans to redact and adds them to the transcript's suggestions. Never applies
    one, and refuses unless `[ideation] transcript_redact_model` is true: the text goes to the model provider, with the
    accepted redactions applied and the dropped turns left out."""
    cfg = transcripts.settings(kb)
    if not cfg["redact_model"]:
        raise KBError("the model pass is off: it sends the transcript to the model provider (with the redactions you have "
                      "accepted applied and dropped turns left out), so it runs only when `[ideation] transcript_redact_model = true` is set in acadus-kb.toml")
    review = transcripts.load(kb, tid)
    transcripts.check(kb, who, role, "transcript-review", review)
    if review.get("published"):
        raise KBError(f"{tid} is published")
    dropped = {r["turn"] for r in review["redactions"] if r["kind"] == "drop-turn"}
    spans: dict[int, list] = {}
    for r in review["redactions"]:
        if r["kind"] == "span":
            spans.setdefault(r["turn"], []).append((r["start"], r["end"]))
    live = [t for t in review["turns"] if t["n"] not in dropped]
    windows = [live[i:i + cfg["batch_turns"]] for i in range(0, len(live), cfg["batch_turns"])]
    from acadus_kb import llm
    estimates = [llm.estimate_cost(kb, STAGE_REDACT, serialize(_redact_input(review, w, spans))) for w in windows]
    budget = _budget(kb, budget_usd)
    stop = gate(estimates, budget)
    base = {"transcript": tid, "batches": len(windows), "model": llm.stage_model(kb, STAGE_REDACT)[0],
            "estimate_usd": round(sum(estimates), 4), "budget_usd": budget, "fits_budget": stop is None}
    if plan:
        return {"status": "success", "plan": True, **base}
    log = converse._run_log(kb, "ideation transcript redact")
    runner = Runner(kb, converse.bounded_provider(kb, converse.settings(kb)["extract_timeout_s"]), log, budget_usd=budget)
    found, notes, ran = [], [], 0
    try:
        for k, w in enumerate(windows, start=1):
            try:
                answer = runner.call(STAGE_REDACT, serialize(_redact_input(review, w, spans)),
                                     "List spans that may need redacting. The JSON follows.", label=f"{tid}#b{k}")
            except BudgetExhausted as e:
                notes.append(f"stopped after {ran} of {len(windows)} batches: {e}")
                break
            except ProviderError as e:
                notes.append(f"batch {k} failed: {e}")
                if e.fatal:
                    break
                continue
            ran += 1
            by_n = {t["n"]: t for t in w}
            for s in answer.get("suggestions") or []:
                t = by_n.get(s.get("turn"))
                if t is not None:
                    found += red.locate(t, s.get("text") or "", (s.get("why") or "model suggestion").strip()[:120])
    finally:
        log.finish({"transcript": tid, "batches": ran, "cost_usd": round(runner.spent, 6)})
    with transcripts.locked(kb, tid, "ideation transcript suggest"):
        review = transcripts.load(kb, tid)           # the person may have reviewed meanwhile; only suggestions are added
        have = {s["id"] for s in review.get("model_suggestions", [])}
        fresh = [s for s in found if s["id"] not in have]
        review["model_suggestions"] = [*review.get("model_suggestions", []), *fresh]
        review["model_ran_at"] = now_utc()
        transcripts.save(kb, review)
    return {"status": "success", **base, "ran": ran, "added": len(fresh), "cost_usd": round(runner.spent, 6), "notes": notes,
            "note": "suggestions only: nothing was redacted; accept the ones you want"}
