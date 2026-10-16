"""Ask: answering a question over the knowledge base, shared by the web page
and `acadus-kb ask`. Two engines produce the same events:

- `claude-cli`: `claude -p` with this KB's MCP server attached, read-only
  (the engine until now);
- `harness`: the tool-calling loop in agent.py over the configured provider,
  for `anthropic-sdk` and `openai-compatible`, with no Claude CLI.

`web.ask_engine` picks one: `auto` (default) uses the harness when
`provider.kind` is not `claude-cli`; `claude-cli` forces Claude Code (which
then needs its own login, whatever `provider.kind` says); `harness` forces
the loop and is an error with the `claude-cli` provider, which has no chat.
The harness uses `provider.model_ask` and `provider.effort_ask`; `claude -p`
keeps `provider.model_synth` and `provider.effort`, as before."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

from .kb import KBError
from .tools import ASK_TOOLS, summarize_result

ENGINES = ("auto", "claude-cli", "harness")


def engine_for(kb) -> str:
    """The engine Ask will use: `claude-cli` or `harness`. Raises KBError
    for a setting that cannot work."""
    setting = (kb.config.get("web.ask_engine") or "auto").strip()
    kind = kb.config.get("provider.kind") or "claude-cli"
    if setting not in ENGINES:
        raise KBError(f"web.ask_engine must be one of {', '.join(ENGINES)}, not {setting!r}")
    if setting == "auto":
        return "claude-cli" if kind == "claude-cli" else "harness"
    if setting == "harness" and kind == "claude-cli":
        raise KBError("web.ask_engine = \"harness\" needs provider.kind = \"anthropic-sdk\" or \"openai-compatible\": "
                      "the claude-cli provider has no chat API. Use web.ask_engine = \"auto\" or \"claude-cli\" "
                      "to ask through Claude Code")
    return setting


def ask_model(kb, engine: str) -> tuple[str, str]:
    """(model, effort) for an engine. The harness uses `model_ask` and
    `effort_ask`. `claude -p` keeps what it has always used, `model_synth`
    and `effort`, so a local KB's Ask costs what it did before."""
    if engine == "claude-cli":
        return kb.config.get("provider.model_synth"), kb.config.get("provider.effort") or "medium"
    from .llm import stage_effort
    return kb.config.get("provider.model_ask"), stage_effort(kb, "effort_ask")


def limits(kb) -> tuple[int, float]:
    return (int(kb.config.get("web.ask_max_turns") or 16), float(kb.config.get("web.ask_budget_usd") or 1.0))


def scoped_question(kb, question: str, about: str | None, user=None) -> str:
    """The question with its scope sentence, as the model sees it."""
    if not about:
        return question
    from .query import get
    try:
        rec = get(kb, about, user=user)
        label = (rec.get("frontmatter") or {}).get("title") or (rec.get("frontmatter") or {}).get("label") or about
    except KBError:
        label = about
    return f"{question}\n\n(Scope: focus on {about}, \"{label}\", and what connects to it.)"


@dataclass
class Plan:
    engine: str
    model: str
    effort: str
    provider: object = None


def prepare(kb) -> Plan:
    """Chooses the engine and builds what it needs, so a configuration
    problem (a missing key, an unpriced model) is a clear error before any
    work starts."""
    from .llm import listed_price
    from .providers import ProviderError, get_provider
    engine = engine_for(kb)
    model, effort = ask_model(kb, engine)
    if engine == "claude-cli":
        return Plan(engine, model, effort)
    try:
        provider = get_provider(kb)
    except (ProviderError, ValueError) as e:
        raise KBError(str(e)) from e
    if not getattr(provider, "supports_chat", False):
        raise KBError(f"provider {provider.name} cannot run the Ask harness")
    if not getattr(provider, "reports_cost", True) and listed_price(kb, model) is None:
        raise KBError(f"Ask through the harness caps spending with web.ask_budget_usd, which needs a price for the model, "
                      f"and {model!r} is not in [pricing]. Add it to acadus-kb.toml, for example:\n\n"
                      f"[pricing.\"{model}\"]\ninput = 1.0   # USD per million input tokens\n"
                      f"output = 5.0  # USD per million output tokens")
    return Plan(engine, model, effort, provider)


def run(kb, plan: Plan, question: str, user=None, emit=lambda event: None, layers=(), role: str | None = None) -> dict | None:
    """Answers `question` (already scoped), emitting events. `layers` is the
    layer selection its tool calls use when they name none (a KB with
    upstreams answers from all of them by default). Returns
    {answer, tools, result} for a finished run, or None when the run failed
    (an `error` event was emitted). `role` is the asker's role on a hosted
    KB, which limits the tools the harness offers."""
    events: list[dict] = []

    def tap(event: dict) -> None:
        events.append(event)
        emit(event)

    if plan.engine == "harness":
        from .agent import run_agent
        from .tools import Ctx
        out = run_agent(kb, plan.provider, question, system=kb.load_prompt("ask"), model=plan.model, effort=plan.effort,
                        ctx=Ctx(user=user, role=role, source="ask", layers=tuple(layers or ())), emit=tap,
                        max_turns=limits(kb)[0], budget_usd=limits(kb)[1],
                        timeout_s=float(kb.config.get("web.ask_timeout_s") or 600))
        if out["result"] is None:
            return None
        return _record(out["answer"], events, out["result"])
    return _run_claude_cli(kb, plan, question, user, tap, events, layers)


def merge_calls(events: list[dict]) -> list[dict]:
    """One entry per tool call, {name, input, summary, ms}, from the
    `tool_use` and `tool_result` events in order."""
    calls: list[dict] = []
    for e in events:
        if e["type"] == "tool_use":
            calls.append({"name": e["name"], "input": e.get("input") or {}, "summary": None, "ms": None})
        elif e["type"] == "tool_result":
            slot = next((c for c in calls if c["name"] == e["name"] and c["summary"] is None), None)
            if slot:
                slot.update(summary=e["summary"], ms=e["ms"])
    return calls


def _record(answer: str, events: list[dict], result: dict) -> dict:
    """What a finished run returns: the answer, the trace events the page
    saves, the merged call list, every event, and the result."""
    return {"answer": answer, "tools": [e for e in events if e["type"] in ("tool_use", "tool_result")],
            "calls": merge_calls(events), "events": events, "result": result}


# claude -p with the MCP server --------------------------------------------------------

def _user_args(kb, user) -> list[str]:
    """`--user EMAIL` for a subprocess, only where the KB is shared."""
    from .personal import user_email
    email = user_email(user) if kb.is_shared else None
    return ["--user", email] if email else []


def _layer_args(layers) -> list[str]:
    """`--layer a,b` for the MCP server a `claude -p` run starts."""
    return ["--layer", ",".join(layers)] if layers else []


def ask_args(kb, question: str, workdir: str, user=None, layers=()) -> list[str]:
    from .providers.claude_cli import ClaudeCLI
    cli = ClaudeCLI(kb.config)
    mcp = {"mcpServers": {"acadus-kb": {"command": sys.executable,
                                        "args": ["-m", "acadus_kb", "--kb", str(kb.root), "serve", "mcp",
                                                 *_user_args(kb, user), *_layer_args(layers)]}}}
    cfg = Path(workdir) / "mcp.json"
    cfg.write_text(json.dumps(mcp), encoding="utf-8")
    prompt = Path(workdir) / "ask.md"
    prompt.write_text(kb.load_prompt("ask"), encoding="utf-8")
    model, effort = ask_model(kb, "claude-cli")
    max_turns, budget = limits(kb)
    # --safe-mode drops every MCP server, --mcp-config included (checked on
    # CLI 2.1.274), so Ask runs bare with an API key and unflagged otherwise;
    # the container has no user settings or CLAUDE.md to pick up.
    iso = ["--bare"] if cli.isolation() == "bare" else []
    return [cli.binary() or cli.bin, "-p", *iso,
            "--model", model, "--effort", effort,
            "--output-format", "stream-json", "--verbose", "--include-partial-messages",
            "--mcp-config", str(cfg), "--strict-mcp-config", "--tools", "",
            "--allowedTools", ",".join(f"mcp__acadus-kb__{t}" for t in ASK_TOOLS),
            "--system-prompt-file", str(prompt), "--max-turns", str(max_turns),
            "--max-budget-usd", f"{budget:.2f}", "--no-session-persistence",
            question]


def _tool_summary(block: dict) -> str:
    content = block.get("content")
    if isinstance(content, list):
        content = " ".join(c.get("text", "") for c in content if isinstance(c, dict))
    return summarize_result(content, bool(block.get("is_error")))


def _run_claude_cli(kb, plan: Plan, question: str, user, emit, events: list, layers=()) -> dict | None:
    workdir = tempfile.mkdtemp(prefix="acadus-kb-ask-")
    tools: dict[str, dict] = {}
    text, final, result = "", None, None
    try:
        proc = subprocess.Popen(ask_args(kb, question, workdir, user, layers), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, cwd=workdir, env=os.environ.copy())
        for line in proc.stdout:
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            t = ev.get("type")
            if t == "stream_event":
                d = (ev.get("event") or {}).get("delta") or {}
                if d.get("type") == "text_delta":
                    text += d.get("text", "")
                    emit({"type": "text", "delta": d.get("text", "")})
            elif t == "assistant":
                for block in (ev.get("message") or {}).get("content") or []:
                    if block.get("type") == "tool_use":
                        name = block.get("name", "").replace("mcp__acadus-kb__", "")
                        tools[block.get("id")] = {"name": name, "t": time.time()}
                        emit({"type": "tool_use", "name": name, "input": block.get("input") or {}})
            elif t == "user":
                for block in (ev.get("message") or {}).get("content") or []:
                    if isinstance(block, dict) and block.get("type") == "tool_result":
                        meta = tools.get(block.get("tool_use_id")) or {"name": "tool", "t": time.time()}
                        emit({"type": "tool_result", "name": meta["name"], "summary": _tool_summary(block),
                              "ms": int((time.time() - meta["t"]) * 1000)})
            elif t == "result":
                final = ev.get("result")
                result = {"model": plan.model, "turns": ev.get("num_turns"),
                          "duration_ms": ev.get("duration_ms"), "cost_usd": ev.get("total_cost_usd") or 0.0,
                          "is_error": ev.get("is_error"), "subtype": ev.get("subtype"), "engine": "claude -p"}
        proc.wait()
        if result is None:
            err = (proc.stderr.read() or "")[-500:]
            emit({"type": "error", "text": f"claude -p exited {proc.returncode}: {err}"})
            return None
        if final and final.strip():
            emit({"type": "final", "text": final})
            text = final
        emit({"type": "result", **result})
        return _record(text, events, result)
    except OSError as e:
        emit({"type": "error", "text": str(e)})
        return None
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
