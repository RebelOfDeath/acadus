"""A recap of a session: a short "where we are", written on request over a session's turns and the ideas accepted
from it, and stored as an assistant turn with `kind: "recap"`.

One structured call (stage `ideation.recap`, prompt `prompts/recap.md`, schema `schema/recap.schema.json`). The text
cites turns as `[[turn:N]]`; code drops a citation of a turn that does not exist, so the page never links to nothing.
A recap is never automatic: a person (or an agent acting for one) asks for it, it costs one model call, and
`[ideation] recap_budget_usd` caps it (held to the server's ceiling on a hosted KB). It takes the session's turn lock,
so it never runs beside a turn, and a closed session takes none. The model never writes a record: code stores the text
through the session writers, after the validation gate."""
from __future__ import annotations

import json
import re

from acadus_kb import extensions, index
from acadus_kb.kb import KB, KBError, LockBusy, Store

from . import converse, ops, sessions

STAGE = "ideation.recap"
DEFAULT_BUDGET_USD = 0.10
DEFAULT_TURNS = 20
CITE_RE = re.compile(r"(\s?)\[\[turn:([^\]\n]*)\]\]")


def _number(cfg: dict, key: str, default, cast=float):
    """`converse._num` with a clear refusal of a value that is not a number or is negative."""
    try:
        value = converse._num(cfg, key, default, cast)
    except (TypeError, ValueError):
        raise KBError(f"[ideation] {key} must be a number, not {cfg.get(key)!r}") from None
    if value < 0:
        raise KBError(f"[ideation] {key} must be 0 or more, not {value}")
    return value


def settings(kb) -> dict:
    """`[ideation] recap_budget_usd` (held to the server's ceiling on a hosted KB) and how many turns the recap reads:
    `context_turns`, or the last 20 when that is 0. A value that is not a number is a KBError that names the key."""
    cfg = extensions.ext_config(kb, extensions.installed()["ideation"])
    turns = _number(cfg, "context_turns", DEFAULT_TURNS, int)
    return {"budget": extensions.capped_budget(kb, extensions.config_budget(cfg, "recap_budget_usd", DEFAULT_BUDGET_USD),
                                               "[ideation] recap_budget_usd"),
            "timeout_s": max(1.0, _number(cfg, "recap_timeout_s", 300)),
            "turns": turns or DEFAULT_TURNS, "lock_wait_s": converse.settings(kb)["reply_lock_wait_s"]}


def clean_citations(text: str, existing: set[int]) -> tuple[str, list[int], list[str]]:
    """The recap text with every citation of a turn outside `existing` removed (with the space before it). A combined
    citation, `[[turn:3, 4]]`, becomes one link per turn (`[[turn:3]] [[turn:4]]`), keeping the turns that exist.
    Returns the text, the numbers cited (in order, without repeats), and what was removed, as written."""
    kept: list[int] = []
    dropped: list[str] = []

    def fix(m: re.Match) -> str:
        good = []
        for part in [p for p in re.split(r"[,;\s]+", m.group(2).strip()) if p]:
            if part.isdigit() and int(part) in existing:
                good.append(int(part))
                if int(part) not in kept:
                    kept.append(int(part))
            else:
                dropped.append(f"[[turn:{part}]]")
        if not m.group(2).strip():
            dropped.append("[[turn:]]")
        return m.group(1) + " ".join(f"[[turn:{n}]]" for n in dict.fromkeys(good)) if good else ""
    return CITE_RE.sub(fix, text).strip(), kept, dropped


def build_input(fm: dict, ideas: list[dict], limit: int) -> dict:
    """What the model reads: the last `limit` turns that are not recaps, the text of the last recap when it is older
    than those, and the ideas accepted from the session."""
    cut = converse._cut
    plain = [t for t in fm["turns"] if t.get("kind") != sessions.RECAP]
    shown = plain[-limit:]
    recaps = [t for t in fm["turns"] if t.get("kind") == sessions.RECAP]
    earlier = recaps[-1]["text"] if recaps else None
    return {"session": fm["title"],
            "turns": [{"n": t["n"], "speaker": t["speaker"], "text": cut(t["text"], converse.TURN_CHARS)} for t in shown],
            "earlier_recap": cut(earlier, converse.TURN_CHARS) if earlier else None, "ideas": ideas}


def _prepare(kb: KB, session_id: str) -> tuple[dict, dict, dict]:
    store = Store(kb)
    fm, _ = sessions.load(store, session_id)
    converse.check_open(store, session_id, recap=True)
    cfg = settings(kb)
    data = build_input(fm, converse.session_ideas(store, session_id), cfg["turns"])
    if not data["turns"]:
        raise KBError(f"{session_id} has no turns yet, so there is nothing to recap")
    return fm, cfg, data


def plan(kb: KB, session_id: str, user=None) -> dict:
    """What a recap would read and cost, with no model call and nothing stored."""
    from acadus_kb import llm
    from acadus_kb.llm import BUDGET_HEADROOM
    ops.who(kb, user)
    fm, cfg, data = _prepare(kb, session_id)
    text = json.dumps(data, ensure_ascii=False, indent=1)
    est = llm.estimate_cost(kb, STAGE, text)           # what `Runner.call` will weigh against the budget
    return {"status": "success", "plan": True, "session": session_id, "model": llm.stage_model(kb, STAGE)[0],
            "turns_read": len(data["turns"]), "ideas": len(data["ideas"]), "earlier_recap": bool(data["earlier_recap"]),
            "input_chars": len(text), "estimate_usd": round(est, 4), "recap_budget_usd": cfg["budget"],
            "within_budget": est * BUDGET_HEADROOM <= cfg["budget"]}


def recap(kb: KB, session_id: str, user=None, *, role: str | None = None) -> dict:
    """Writes a recap turn into the session. Never raises: a failure is a result with `status: failure` and the
    reason, and nothing is stored."""
    try:
        return _recap(kb, session_id, user)
    except KBError as e:
        return {"status": "failure", "session": session_id, "error": str(e)}
    except Exception as e:      # a provider fault must not take the command or the MCP server down
        return {"status": "failure", "session": session_id, "error": f"{type(e).__name__}: {e}"}


def _recap(kb: KB, session_id: str, user) -> dict:
    from acadus_kb.llm import BudgetExhausted, Runner
    from acadus_kb.providers import ProviderError
    who = ops.who(kb, user)
    _prepare(kb, session_id)                          # refuses a missing, closed, or empty session before the lock
    with converse.TurnLock(kb, session_id, who, "recap"):
        converse.flush(kb, session_id)                # a reply an earlier turn could not write is part of what was said
        fm, cfg, data = _prepare(kb, session_id)
        log = converse._run_log(kb, "ideation recap")
        spent = 0.0
        out: dict = {"status": "success", "session": session_id, "notes": []}
        try:
            runner = Runner(kb, converse.bounded_provider(kb, cfg["timeout_s"]), log, budget_usd=cfg["budget"])
            try:
                answer = runner.call(STAGE, json.dumps(data, ensure_ascii=False, indent=1),
                                     "Write the recap of this conversation. The JSON follows.", label=f"{session_id}#recap")
            except BudgetExhausted as e:
                raise KBError(f"the recap was not run: {e} (`[ideation] recap_budget_usd`)")
            except ProviderError as e:
                raise KBError(f"the recap failed: {e}")
            finally:
                spent = runner.spent
            text, cited, removed = clean_citations(str(answer.get("text") or ""), {t["n"] for t in data["turns"]})
            if not text:
                raise KBError("the model returned an empty recap; nothing was stored")
            try:
                stored = converse._write(kb, "ideation recap", lambda s: sessions.append_turn(
                    s, session_id, sessions.ASSISTANT, text, kind=sessions.RECAP), wait_s=cfg["lock_wait_s"], sid=session_id)
            except LockBusy:
                raise KBError(f"the recap was paid for (${spent:.3f}) but another writer held the lock for "
                              f"{cfg['lock_wait_s']:.0f} s, so it was not stored; ask again")
            out.update(turn=stored["n"], text=text, cited=cited, kind=sessions.RECAP)
            if removed:
                out["dropped_citations"] = removed
                out["notes"].append(f"{len(removed)} citation{'' if len(removed) == 1 else 's'} of turns that do not exist "
                                    f"{'was' if len(removed) == 1 else 'were'} removed from the text")
            if not cited:
                out["notes"].append("the recap cites no turn")
            try:
                index.update(kb)
            except Exception as e:
                out["notes"].append(f"the index was not refreshed: {e}")
            out["cost_usd"] = round(spent, 6)
            out["budget_usd"] = cfg["budget"]
            return out
        except KBError as e:
            out.update(status="failure", error=str(e), cost_usd=round(spent, 6))
            return out
        finally:
            log.finish({"session": session_id, "recap": True, "cost_usd": round(spent, 6)})
            out["run_log"] = str(log.path.relative_to(kb.root))
