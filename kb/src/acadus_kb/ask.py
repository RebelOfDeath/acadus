"""Ask: answering a question over the knowledge base, shared by the web page
and `acadus-kb ask`. Three engines produce the same events:

- `claude-cli`: `claude -p` with this KB's MCP server attached, read-only
  (the engine until now);
- `codex-cli`: `codex exec` with the same MCP server, for the `codex-cli`
  provider;
- `harness`: the tool-calling loop in agent.py over the configured provider,
  for `anthropic-sdk` and `openai-compatible`, with no CLI.

`web.ask_engine` picks one: `auto` (default) uses the CLI that matches
`provider.kind` and the harness for the API providers; `claude-cli` and
`codex-cli` force that CLI (which then needs its own login, whatever
`provider.kind` says); `harness` forces the loop and is an error with a CLI
provider, which has no chat. The harness and `codex exec` use
`provider.model_ask` and `provider.effort_ask`; `claude -p` keeps
`provider.model_synth` and `provider.effort`, as before, except on an org
server, whose `[provider]` table names a `model_ask`."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from .kb import KBError
from .tools import ASK_TOOLS, ask_tools_for, summarize_result  # noqa: F401  (ASK_TOOLS: re-exported, web.py imports it from here)

ENGINES = ("auto", "claude-cli", "codex-cli", "harness")
CLI_KINDS = ("claude-cli", "codex-cli")


def engine_for(kb) -> str:
    """The engine Ask will use: `claude-cli` or `harness`. Raises KBError
    for a setting that cannot work."""
    setting = (kb.config.get("web.ask_engine") or "auto").strip()
    kind = kb.config.get("provider.kind") or "claude-cli"
    if setting not in ENGINES:
        raise KBError(f"web.ask_engine must be one of {', '.join(ENGINES)}, not {setting!r}")
    if setting == "auto":
        return kind if kind in CLI_KINDS else "harness"
    if setting == "harness" and kind in CLI_KINDS:
        raise KBError(f"web.ask_engine = \"harness\" needs provider.kind = \"anthropic-sdk\" or \"openai-compatible\": "
                      f"the {kind} provider has no chat API. Use web.ask_engine = \"auto\" or \"{kind}\" "
                      f"to ask through the {'Claude Code' if kind == 'claude-cli' else 'Codex'} CLI")
    return setting


def ask_model(kb, engine: str) -> tuple[str, str]:
    """(model, effort) for an engine. The harness and `codex exec` use
    `model_ask` and `effort_ask`. `claude -p` keeps what it has always used, `model_synth`
    and `effort`, so a local KB's Ask costs what it did before; on an org server it uses `model_ask` too."""
    from .extensions import server_forced
    if engine == "claude-cli" and not server_forced(kb):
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
    """What `prepare` chose. `system` (the prompt text), `tools` (tool names), and `budget_usd` are an extension's
    overrides of Ask's own; None keeps what Ask has always used (the `ask` prompt, `ask_tools_for`, and
    `web.ask_budget_usd`)."""
    engine: str
    model: str
    effort: str
    provider: object = None
    system: str | None = None
    tools: tuple | None = None
    budget_usd: float | None = None


def prepare(kb, system: str | None = None, tools=None, model: str | None = None, effort: str | None = None,
            budget_usd: float | None = None) -> Plan:
    """Chooses the engine and builds what it needs, so a configuration
    problem (a missing key, an unpriced model) is a clear error before any
    work starts. An extension that runs its own conversation through the same
    engines passes its `system` prompt, its `tools` (names), its `model` and
    `effort`, and a `budget_usd`; with none of them this is Ask exactly."""
    from .llm import listed_price
    from .providers import ProviderError, get_provider
    engine = engine_for(kb)
    default_model, default_effort = ask_model(kb, engine)
    model, effort = model or default_model, effort or default_effort
    from .extensions import server_forced
    if budget_usd is not None and server_forced(kb):      # a hosted KB's turn never spends more than the server's Ask cap
        budget_usd = min(budget_usd, limits(kb)[1])
    extra = {"system": system, "tools": tuple(tools) if tools is not None else None, "budget_usd": budget_usd}
    if engine in CLI_KINDS:
        return Plan(engine, model, effort, **extra)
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
    return Plan(engine, model, effort, provider, **extra)


def run(kb, plan: Plan, question: str, user=None, emit=lambda event: None, layers=(), role: str | None = None,
        system: str | None = None, tools=None, report: dict | None = None, anonymous: bool = False) -> dict | None:
    """Answers `question` (already scoped), emitting events. `layers` is the
    layer selection its tool calls use when they name none (a KB with
    upstreams answers from all of them by default). Returns
    {answer, tools, result} for a finished run, or None when the run failed
    (an `error` event was emitted). `role` is the asker's role on a hosted
    KB, which limits the tools the model is offered. `system` and `tools`
    override the plan's (and Ask's own) prompt text and tool names. `report`,
    when given, is filled in (Ask passes none): `cost_usd` spent so far, even by
    a run that failed (the harness knows it; a CLI that died reports none), and
    `spoken`, whether the model wrote any text. `anonymous` makes the MCP server a CLI engine starts carry no identity
    at all when `user` is None (no ACADUS_USER fallback), for a reply written into a record every reader sees."""
    events: list[dict] = []
    system = system if system is not None else plan.system
    tools = tuple(tools) if tools is not None else plan.tools
    budget = plan.budget_usd

    def tap(event: dict) -> None:
        events.append(event)
        emit(event)

    if plan.engine == "harness":
        from .agent import run_agent
        from .tools import Ctx
        out = run_agent(kb, plan.provider, question, system=system if system is not None else kb.load_prompt("ask"),
                        model=plan.model, effort=plan.effort, tool_names=tools,
                        ctx=Ctx(user=user, role=role, source="ask", layers=tuple(layers or ())), emit=tap,
                        max_turns=limits(kb)[0], budget_usd=limits(kb)[1] if budget is None else budget,
                        timeout_s=float(kb.config.get("web.ask_timeout_s") or 600))
        if report is not None:
            from .agent import NO_ANSWER
            report.update(cost_usd=float(out.get("cost_usd") or 0.0), stop=out.get("stop"),
                          spoken=not (out["answer"] or "").startswith(NO_ANSWER))
        if out["result"] is None:
            return None
        return _record(out["answer"], events, out["result"])
    if plan.engine == "codex-cli":
        return _run_codex_cli(kb, plan, question, user, tap, events, layers, system, tools, anonymous)
    return _run_claude_cli(kb, plan, question, user, tap, events, layers, system, tools, anonymous, role)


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

def _user_args(kb, user, anonymous: bool = False) -> list[str]:
    """`--user EMAIL` for a subprocess, only where the KB is shared. `anonymous` (a run that must carry no identity,
    such as an extension's reply that is written into a record every reader sees) adds `--no-user` when there is no
    user, so the server it starts does not fall back to ACADUS_USER or any other identity of the environment."""
    from .personal import user_email
    email = user_email(user) if kb.is_shared else None
    if email:
        return ["--user", email]
    return ["--no-user"] if anonymous and kb.is_shared else []


def _layer_args(layers) -> list[str]:
    """`--layer a,b` for the MCP server a `claude -p` run starts."""
    return ["--layer", ",".join(layers)] if layers else []


def _mcp_command(kb, user, layers, anonymous: bool = False) -> tuple[str, list[str]]:
    """The command that starts this KB's MCP server, read-only, for one asker."""
    return sys.executable, ["-m", "acadus_kb", "--kb", str(kb.root), "serve", "mcp", *_user_args(kb, user, anonymous),
                            *_layer_args(layers)]


def ask_args(kb, question: str, workdir: str, user=None, layers=(), system: str | None = None, tools=None,
             model: str | None = None, effort: str | None = None, budget_usd: float | None = None,
             anonymous: bool = False, role: str | None = None) -> list[str]:
    """The `claude -p` command line. `system`, `tools`, `model`, `effort`, and `budget_usd` are an extension's
    overrides; left out, the arguments are Ask's own."""
    from .providers.claude_cli import ClaudeCLI
    cli = ClaudeCLI(kb.config)
    offered = list(ask_tools_for(kb) if tools is None else tools)
    if kb.mcp_launcher is not None:
        server = kb.mcp_launcher(user=user, role=role, layers=tuple(layers or ()), tools=offered)
    else:
        command, args = _mcp_command(kb, user, layers, anonymous)
        server = {"command": command, "args": args}
    mcp = {"mcpServers": {"acadus-kb": server}}
    cfg = Path(workdir) / "mcp.json"       # in a folder only this user can read (mkdtemp): a hosted server's env is in it
    cfg.write_text(json.dumps(mcp), encoding="utf-8")
    prompt = Path(workdir) / "ask.md"
    prompt.write_text(system if system is not None else kb.load_prompt("ask"), encoding="utf-8")
    default_model, default_effort = ask_model(kb, "claude-cli")
    model, effort = model or default_model, effort or default_effort
    max_turns, budget = limits(kb)
    budget = budget if budget_usd is None else budget_usd
    # --safe-mode drops every MCP server, --mcp-config included (checked on
    # CLI 2.1.274), so Ask runs bare with an API key and unflagged otherwise;
    # the container has no user settings or CLAUDE.md to pick up.
    iso = ["--bare"] if cli.isolation() == "bare" else []
    return [cli.binary() or cli.bin, "-p", *iso,
            "--model", model, "--effort", effort,
            "--output-format", "stream-json", "--verbose", "--include-partial-messages",
            "--mcp-config", str(cfg), "--strict-mcp-config", "--tools", "",
            "--allowedTools", ",".join(f"mcp__acadus-kb__{t}" for t in offered),
            "--system-prompt-file", str(prompt), "--max-turns", str(max_turns),
            "--max-budget-usd", f"{budget:.2f}", "--no-session-persistence",
            question]


def _tool_summary(block: dict) -> str:
    content = block.get("content")
    if isinstance(content, list):
        content = " ".join(c.get("text", "") for c in content if isinstance(c, dict))
    return summarize_result(content, bool(block.get("is_error")))


def _run_claude_cli(kb, plan: Plan, question: str, user, emit, events: list, layers=(), system=None,
                    offered=None, anonymous: bool = False, role: str | None = None) -> dict | None:
    from .extensions import server_forced
    from .providers.claude_cli import ClaudeCLI
    workdir = tempfile.mkdtemp(prefix="acadus-kb-ask-")
    tools: dict[str, dict] = {}
    text, final, result = "", None, None
    timer, timed_out = None, threading.Event()
    try:
        proc = subprocess.Popen(ask_args(kb, question, workdir, user, layers, system, offered, plan.model, plan.effort,
                                                 plan.budget_usd, anonymous, role),
                                stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, cwd=workdir,
                                env=ClaudeCLI(kb.config).env())
        if server_forced(kb):       # a hosted question holds one of the server's slots, so it must end
            seconds = float(kb.config.get("web.ask_timeout_s") or 600)

            def stop():
                timed_out.set()
                proc.kill()
            timer = threading.Timer(seconds, stop)
            timer.daemon = True
            timer.start()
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
            err = f"timed out after {seconds:g}s (web.ask_timeout_s)" if timed_out.is_set() else (proc.stderr.read() or "")[-500:]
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
        if timer is not None:
            timer.cancel()
        shutil.rmtree(workdir, ignore_errors=True)


# codex exec with the MCP server -------------------------------------------------------

def codex_ask_args(kb, question: str, workdir: str, user=None, layers=(), system: str | None = None, tools=None,
                   model: str | None = None, effort: str | None = None, anonymous: bool = False) -> list[str]:
    """`codex exec` with Codex's own tools off and the Ask tools of this KB's
    MCP server approved, so a run never stops to ask for permission. `system`,
    `tools`, `model`, and `effort` are an extension's overrides."""
    from .providers.codex_cli import CodexCLI, toml_value
    prompt = Path(workdir) / "ask.md"
    prompt.write_text(system if system is not None else kb.load_prompt("ask"), encoding="utf-8")
    default_model, default_effort = ask_model(kb, "codex-cli")
    model, effort = model or default_model, effort or default_effort
    command, args = _mcp_command(kb, user, layers, anonymous)
    server = "mcp_servers.acadus-kb"
    return [*CodexCLI(kb.config).base_args(model, effort, str(prompt), mcp=True),
            "-c", f"{server}.command={toml_value(command)}", "-c", f"{server}.args={toml_value(args)}",
            "-c", f"{server}.enabled_tools={toml_value(list(ask_tools_for(kb) if tools is None else tools))}",
            "-c", f'{server}.default_tools_approval_mode="approve"',
            question]


def _mcp_summary(item: dict) -> str:
    if item.get("error"):
        return summarize_result((item["error"] or {}).get("message") or "error", True)
    content = (item.get("result") or {}).get("content") or []
    return summarize_result(" ".join(c.get("text", "") for c in content if isinstance(c, dict)), False)


def _run_codex_cli(kb, plan: Plan, question: str, user, emit, events: list, layers=(), system=None,
                   offered=None, anonymous: bool = False) -> dict | None:
    """Translates `codex exec --json` events into Ask events. Codex has no
    turn or budget limit of its own: the run stops after `web.ask_max_turns`
    tool calls or `web.ask_timeout_s` seconds."""
    from .providers.codex_cli import CodexCLI, error_text
    workdir = tempfile.mkdtemp(prefix="acadus-kb-ask-")
    cli = CodexCLI(kb.config)
    max_calls, _ = limits(kb)
    deadline = time.time() + float(kb.config.get("web.ask_timeout_s") or 600)
    started, calls, tools = time.time(), 0, {}
    text, final, failure, usage = "", None, None, None
    try:
        proc = subprocess.Popen(codex_ask_args(kb, question, workdir, user, layers, system, offered, plan.model, plan.effort, anonymous),
                                stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, cwd=workdir, env=cli.env())
        timer = threading.Timer(max(deadline - time.time(), 1), proc.kill)
        timer.start()
        try:
            for line in proc.stdout:
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                t, item = ev.get("type"), ev.get("item") or {}
                if item.get("type") == "mcp_tool_call" and t == "item.started":
                    tools[item.get("id")] = time.time()
                    emit({"type": "tool_use", "name": item.get("tool", "tool"), "input": item.get("arguments") or {}})
                elif item.get("type") == "mcp_tool_call" and t == "item.completed":
                    began = tools.pop(item.get("id"), time.time())
                    emit({"type": "tool_result", "name": item.get("tool", "tool"), "summary": _mcp_summary(item),
                          "ms": int((time.time() - began) * 1000)})
                    calls += 1
                    if calls >= max_calls:
                        failure = f"stopped after {calls} tool calls (web.ask_max_turns)"
                        proc.kill()
                        break
                elif item.get("type") == "agent_message" and t == "item.completed":
                    piece = item.get("text") or ""
                    if piece:
                        emit({"type": "text", "delta": piece if not text else "\n\n" + piece})
                        text += piece if not text else "\n\n" + piece
                        final = piece
                elif t == "turn.completed":
                    usage = cli.usage_of(ev.get("usage") or {}, plan.model, None, int((time.time() - started) * 1000))
                elif t == "turn.failed":
                    failure = error_text((ev.get("error") or {}).get("message"))
            proc.wait()
        finally:
            timer.cancel()
        if usage is None:
            if failure is None and time.time() >= deadline:
                failure = f"timed out after {kb.config.get('web.ask_timeout_s') or 600}s (web.ask_timeout_s)"
            err = failure or (proc.stderr.read() or "")[-500:]
            emit({"type": "error", "text": f"codex exec exited {proc.returncode}: {err}"})
            return None
        result = {"model": plan.model, "turns": calls + 1, "duration_ms": usage.duration_ms,
                  "cost_usd": usage.total_cost_usd or 0.0, "is_error": False, "subtype": "success",
                  "engine": "codex exec"}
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
