"""The Ask agent harness: a tool-calling loop over a provider's `chat()` for
setups without the Claude CLI (`anthropic-sdk` and `openai-compatible`).

The model gets the registry's tools (tools.py) and runs them in process. A
turn that makes several tool calls has all of them answered before the next
model call. A tool that fails, a call to a tool that does not exist, and
arguments that are not a JSON object each come back to the model as an error
result, so the model can correct itself and the loop never crashes.

Caps: `max_turns` model calls, `budget_usd` of spend (checked after each
turn, so one turn can overshoot), and `timeout_s` of wall-clock time (also
checked while text streams). A cap that stops the run returns whatever text
the model had written, with a note.

Events go to `emit` in the shapes the Ask page already reads from Claude
Code's stream (web.start_ask): `text` (a delta), `tool_use`, `tool_result`,
`notice`, `final`, and `result`. The history is append-only: each turn's
assistant message is added exactly as the provider returned it (an Anthropic
thinking block must come back untouched), followed by the tool results."""
from __future__ import annotations

import time

from .kb import KBError
from .providers import ProviderError, ToolCall, ToolResult
from .tools import (ASK_TOOLS, Ctx, ask_tools_for, advertised_description, advertised_schema, call as call_tool, render_result, select,
                    summarize_result)

NO_ANSWER = "(No answer was produced."      # the start of the placeholder answer of a run that ended with no text

STOP_SUBTYPES = {
    "end": "success", "max_turns": "error_max_turns", "budget": "error_max_budget_usd", "timeout": "error_timeout",
    "refusal": "error_refusal", "max_tokens": "error_max_tokens",
}


class _Deadline(Exception):
    """Raised from the text callback to abandon a stream that ran out of time."""


def tool_specs(names=ASK_TOOLS, role=None, kb=None) -> list[dict]:
    """The tools in the neutral form `Provider.chat` takes. With a `kb`, a
    tool's `layer` argument appears only when that KB has upstreams."""
    if kb is None:
        return [{"name": t.name, "description": t.description, "input_schema": t.input_schema}
                for t in select(names=names, role=role)]
    return [{"name": t.name, "description": advertised_description(kb, t), "input_schema": advertised_schema(kb, t)}
            for t in select(names=names, role=role, kb=kb)]


def _notes(stop: str, turns: int, max_turns: int, budget: float | None, spent: float, timeout_s: float) -> str | None:
    return {
        "max_turns": f"Stopped after {turns} model turns (web.ask_max_turns = {max_turns}) before the model finished; "
                     "this is a partial answer. Raise the limit or narrow the question.",
        "budget": f"Stopped at ${spent:.2f} spent (web.ask_budget_usd = {budget:.2f}); this is a partial answer.",
        "timeout": f"Stopped after {timeout_s:.0f} seconds (web.ask_timeout_s); this is a partial answer.",
        "refusal": "The model declined to answer this question.",
        "max_tokens": "The reply hit the output token limit (provider.max_output_tokens) and was cut off.",
    }.get(stop)


def run_agent(kb, provider, question: str, *, system: str, model: str, effort: str | None, ctx: Ctx,
              emit=lambda event: None, tool_names=None, max_turns: int = 16, budget_usd: float | None = 1.0,
              timeout_s: float = 600.0, clock=time.monotonic) -> dict:
    """Runs the loop and returns {answer, stop, turns, cost_usd, duration_ms, tools, result}.
    `result` is the dict of the final `result` event. Raises ProviderError
    only when the model call itself fails; everything else is an event."""
    started = clock()
    deadline = started + timeout_s
    specs = tool_specs(ask_tools_for(kb) if tool_names is None else tool_names, ctx.role, kb)
    offered = {s["name"] for s in specs}
    history = [provider.user_message(question)]
    texts: list[str] = []
    tools_used: list[dict] = []
    spent, turns, stop, error = 0.0, 0, "end", None

    while True:
        if turns >= max_turns:
            stop = "max_turns"
            break
        if clock() >= deadline:
            stop = "timeout"
            break
        turns += 1
        streamed: list[str] = []

        def on_text(piece: str) -> None:
            streamed.append(piece)
            emit({"type": "text", "delta": piece})
            if clock() >= deadline:
                raise _Deadline()

        try:
            turn = provider.chat(history, specs, model, effort, system=system, on_text=on_text)
        except _Deadline:
            texts.append("".join(streamed))
            stop = "timeout"
            break
        except ProviderError as e:
            error = str(e)
            break
        except Exception as e:  # a malformed reply or a bug in a provider must still end the question cleanly
            error = getattr(provider, "_redact", str)(f"{type(e).__name__}: {e}")
            break
        spent += turn.usage.total_cost_usd or 0.0
        history.append(turn.message)
        texts.append(turn.text)
        if turn.stop in ("refusal", "max_tokens"):
            # Tool calls in a truncated or refused turn are not run: their
            # arguments may be incomplete.
            stop = turn.stop
            break
        if turn.stop != "tool_use":
            stop = "end"
            break
        for tc in turn.tool_calls:
            emit({"type": "tool_use", "name": tc.name, "input": tc.arguments or {}})
        results = [_run_one(kb, ctx, tc, emit, tools_used, offered) for tc in turn.tool_calls]
        history.extend(provider.tool_result_messages(results))
        if budget_usd is not None and spent >= budget_usd:
            stop = "budget"
            break

    if error is not None:
        emit({"type": "error", "text": error})
        return {"answer": "", "stop": "error", "turns": turns, "cost_usd": spent, "tools": tools_used, "error": error,
                "duration_ms": int((clock() - started) * 1000), "result": None}

    spoken = [t for t in texts if t.strip()]
    note = _notes(stop, turns, max_turns, budget_usd, spent, timeout_s)
    if note:
        emit({"type": "notice", "text": note})
    # claude -p reports the last message as the answer; a run cut short has
    # no last message, so everything the model wrote is kept.
    if stop == "end" and spoken:
        answer = spoken[-1]
    else:
        answer = "\n\n".join(t.strip() for t in spoken)
    if not answer.strip():
        answer = f"{NO_ANSWER} {note or 'The model returned no text.'})"
    emit({"type": "final", "text": answer})
    duration_ms = int((clock() - started) * 1000)
    result = {"model": model, "turns": turns, "duration_ms": duration_ms, "cost_usd": round(spent, 6),
              "is_error": stop != "end", "subtype": STOP_SUBTYPES[stop], "engine": f"harness, {provider.name}"}
    emit({"type": "result", **result})
    return {"answer": answer, "stop": stop, "turns": turns, "cost_usd": spent, "tools": tools_used,
            "duration_ms": duration_ms, "note": note, "result": result}


def _run_one(kb, ctx: Ctx, tc: ToolCall, emit, tools_used: list, offered: set) -> ToolResult:
    """One tool call to a result the model can read. Never raises. A tool
    that exists but was not offered to this model (a write tool in a
    read-only Ask) is refused like an unknown one."""
    t0 = time.monotonic()
    is_error = False
    try:
        if tc.error:
            raise KBError(f"{tc.error}; send the arguments of {tc.name} as one JSON object")
        if tc.name not in offered:
            raise KBError(f"no tool named {tc.name!r}; the tools are {', '.join(sorted(offered))}")
        content = render_result(call_tool(kb, ctx, tc.name, tc.arguments))
    except KBError as e:
        content, is_error = f"error: {e}", True
    except Exception as e:  # a bug in a tool must not end the question
        content, is_error = f"error: {type(e).__name__}: {e}", True
    ms = int((time.monotonic() - t0) * 1000)
    summary = summarize_result(content, is_error)
    emit({"type": "tool_result", "name": tc.name, "summary": summary, "ms": ms})
    tools_used.append({"name": tc.name, "input": tc.arguments or {}, "summary": summary, "ms": ms, "is_error": is_error})
    return ToolResult(tc, content, is_error)
