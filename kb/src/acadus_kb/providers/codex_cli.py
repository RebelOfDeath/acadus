"""The `codex-cli` provider: the OpenAI Codex CLI in exec mode, one
subprocess per model call, so a ChatGPT subscription can run the pipeline.

Each call is `codex exec --json --output-schema <file>` from a fresh temporary
directory outside any repository: the system prompt replaces Codex's own
instructions (`model_instructions_file`), the anchor is the positional prompt,
and the paper text arrives on stdin. `config.toml`, exec-policy rules, project
docs, hooks, the shell, web search, and the other agent features are off, and
the sandbox is read-only. Codex still adds `$CODEX_HOME/AGENTS.md` to every
call; `provider.codex_home` points calls at a separate Codex home (log in there
once with `CODEX_HOME=<dir> codex login`) for full isolation.

`--output-schema` takes only OpenAI strict schemas, so the schema goes through
`strictify` and the nulls it adds are removed before validation. Codex reports
tokens and no cost: cost comes from `[pricing]` when the model is listed. With
a ChatGPT login, calls count against the plan's usage limits instead."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import time

import jsonschema

from . import Provider, ProviderError, Usage, add_usage
from .openai_compat import clean_schema, json_candidates, strictify, strip_added_nulls

# The oldest release with every flag below (checked on 0.157.1).
MIN_VERSION = (0, 157, 0)
FATAL_PATTERNS = re.compile(r"401 unauthorized|not logged in|codex login|invalid api key|usage limit|"
                            r"invalid_json_schema|model is not supported|model_not_found", re.IGNORECASE)
# Features that would give a call tools, context, or side effects. `-c
# features.<name>=false` is ignored by a release that does not know the name.
DISABLED_FEATURES = ("shell_tool", "code_mode_host", "apps", "browser_use", "computer_use", "in_app_browser",
                     "multi_agent", "image_generation", "goals", "hooks", "memories")


def parse_version(text: str) -> tuple[int, ...] | None:
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", text or "")
    return tuple(int(x) for x in m.groups()) if m else None


def toml_value(value) -> str:
    """A `-c key=value` value: JSON strings, lists, and booleans are TOML too."""
    return json.dumps(value)


class CodexCLI(Provider):
    name = "codex-cli"
    reports_cost = False

    def __init__(self, config):
        self.bin = config.get("provider.codex_bin") or "codex"
        self.codex_home = (config.get("provider.codex_home") or "").strip()
        self.retries = int(config.get("provider.retries") or 3)
        self.timeout = int(config.get("provider.timeout_s") or 600)
        self.backoff = float(config.get("provider.retry_backoff_s", 2.0))
        self.pricing = config.get("pricing") or {}
        self._version = None

    # Environment ----------------------------------------------------------------
    def binary(self) -> str | None:
        return shutil.which(self.bin) or (self.bin if os.path.isfile(self.bin) else None)

    def env(self) -> dict:
        env = os.environ.copy()
        if self.codex_home:
            env["CODEX_HOME"] = os.path.expanduser(self.codex_home)
        return env

    def home(self) -> str:
        """The Codex home the calls use: its auth.json and AGENTS.md."""
        return self.env().get("CODEX_HOME") or os.path.expanduser("~/.codex")

    def version(self) -> str | None:
        if self._version is None:
            exe = self.binary()
            if not exe:
                return None
            try:
                out = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=30, env=self.env())
                self._version = out.stdout.strip() or out.stderr.strip()
            except (OSError, subprocess.TimeoutExpired):
                self._version = ""
        return self._version or None

    def login_status(self) -> tuple[bool | None, str]:
        """(logged in, what `codex login status` said)."""
        exe = self.binary()
        if not exe:
            return False, "codex binary not found"
        try:
            out = subprocess.run([exe, "login", "status"], capture_output=True, text=True, timeout=30, env=self.env())
        except (OSError, subprocess.TimeoutExpired) as e:
            return None, str(e)
        text = (out.stdout.strip() or out.stderr.strip()).splitlines()
        return out.returncode == 0, (text[-1] if text else f"exit {out.returncode}")

    # Invocation -----------------------------------------------------------------
    def base_args(self, model: str, effort: str | None, instructions_file: str, mcp: bool = False) -> list[str]:
        """`codex exec` with every user customization and built-in tool off.
        `mcp` keeps code mode on: current models reach MCP tools through it."""
        args = [self.binary() or self.bin, "exec", "--json", "--ephemeral", "--skip-git-repo-check",
                "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only", "--model", model,
                "-c", f"model_instructions_file={toml_value(instructions_file)}",
                "-c", "project_doc_max_bytes=0", "-c", 'web_search="disabled"',
                "-c", "include_environment_context=false", "-c", "include_permissions_instructions=false",
                "-c", "include_apps_instructions=false", "-c", "include_collaboration_mode_instructions=false"]
        if effort:
            args += ["-c", f"model_reasoning_effort={toml_value(effort)}"]
        for feature in DISABLED_FEATURES:
            if not (mcp and feature == "code_mode_host"):
                args += ["-c", f"features.{feature}=false"]
        return args

    def build_args(self, system_prompt_file: str, schema_file: str | None, model: str, effort: str,
                   anchor: str) -> list[str]:
        args = self.base_args(model, effort, system_prompt_file)
        if schema_file:
            args += ["--output-schema", schema_file]
        return [*args, anchor]

    def complete_structured(self, system_prompt, user_text, schema, model, effort, budget_usd, anchor):
        strict = strictify(schema)
        if strict is None:
            # No strict form: the schema goes in the prompt and the reply is parsed as text.
            system_prompt += ("\n\nReply with one JSON object, and nothing else, that satisfies this JSON Schema:\n"
                              + json.dumps(clean_schema(schema), indent=1))
        attempts = []
        billed: Usage | None = None
        for attempt in range(1, self.retries + 1):
            workdir = tempfile.mkdtemp(prefix="acadus-kb-call-")
            try:
                sp = os.path.join(workdir, "system-prompt.md")
                with open(sp, "w", encoding="utf-8") as f:
                    f.write(system_prompt)
                schema_file = None
                if strict is not None:
                    schema_file = os.path.join(workdir, "schema.json")
                    with open(schema_file, "w", encoding="utf-8") as f:
                        json.dump(strict, f)
                args = self.build_args(sp, schema_file, model, effort, anchor)
                started = time.time()
                try:
                    proc = subprocess.run(args, input=user_text, capture_output=True, text=True, cwd=workdir,
                                          timeout=self.timeout, env=self.env())
                except subprocess.TimeoutExpired:
                    attempts.append({"attempt": attempt, "error": f"timeout after {self.timeout}s"})
                    time.sleep(min(self.backoff * 2 ** (attempt - 1), 30))
                    continue
                except OSError as e:
                    raise ProviderError(f"could not run {args[0]}: {e}", attempts, fatal=True)
                parsed, usage, error = self._read(proc, schema, model, strict is not None,
                                                  int((time.time() - started) * 1000))
                if error is None:
                    usage.attempts = attempt
                    return parsed, add_usage(usage, billed)
                billed = add_usage(billed, usage)
                attempts.append({"attempt": attempt, "exit_code": proc.returncode, "error": error,
                                 "stderr": _tail(proc.stderr),
                                 "total_cost_usd": usage.total_cost_usd if usage else None})
                if FATAL_PATTERNS.search(error):
                    raise ProviderError(f"codex exec cannot run this call: {error}", attempts, fatal=True, usage=billed)
                time.sleep(min(self.backoff * 2 ** (attempt - 1), 30))
            finally:
                shutil.rmtree(workdir, ignore_errors=True)
        raise ProviderError(f"codex exec failed after {len(attempts)} attempts: "
                            f"{attempts[-1]['error'] if attempts else 'unknown'}", attempts, usage=billed)

    def usage_of(self, usage: dict, model: str, thread_id: str | None, elapsed_ms: int) -> Usage:
        """A `turn.completed` usage block as a Usage; `input_tokens` there includes the cached ones."""
        prompt = int(usage.get("input_tokens") or 0)
        cached = int(usage.get("cached_input_tokens") or 0)
        out = int(usage.get("output_tokens") or 0)
        cost, source = None, "unknown"
        p = self.pricing.get(model)
        if isinstance(p, dict) and "input" in p and "output" in p:
            cost = round((prompt * p["input"] + out * p["output"]) / 1_000_000, 6)
            source = "computed from [pricing]"
        return Usage(input_tokens=max(prompt - cached, 0), output_tokens=out, cache_read_input_tokens=cached,
                     total_cost_usd=cost, session_id=thread_id, duration_ms=elapsed_ms, provider=self.name,
                     model_usage={"cost_source": source,
                                  "reasoning_output_tokens": int(usage.get("reasoning_output_tokens") or 0)})

    def _read(self, proc, schema, model, strict_used, elapsed_ms) -> tuple[dict | None, Usage | None, str | None]:
        events = read_events(proc.stdout)
        thread = next((e.get("thread_id") for e in events if e.get("type") == "thread.started"), None)
        done = next((e for e in reversed(events) if e.get("type") == "turn.completed"), None)
        usage = self.usage_of(done.get("usage") or {}, model, thread, elapsed_ms) if done else None
        failed = next((e for e in reversed(events) if e.get("type") in ("turn.failed", "error")), None)
        if done is None:
            message = (failed or {}).get("message") or ((failed or {}).get("error") or {}).get("message")
            return None, usage, f"exit {proc.returncode}: {error_text(message) or _tail(proc.stderr, 500) or 'no turn.completed event'}"
        text = last_message(events)
        if text is None:
            return None, usage, "no agent message in the reply"
        error = None
        for cand in json_candidates(text):
            data = strip_added_nulls(cand, schema, schema) if strict_used else cand
            try:
                jsonschema.validate(data, schema)
                return data, usage, None
            except jsonschema.ValidationError as e:
                error = error or f"the reply fails the schema: {e.message[:400]}"
        return None, usage, error or f"no JSON object in the reply: {_tail(text, 300)}"


def read_events(stdout: str | None) -> list[dict]:
    events = []
    for line in (stdout or "").splitlines():
        try:
            ev = json.loads(line)
        except ValueError:
            continue
        if isinstance(ev, dict):
            events.append(ev)
    return events


def last_message(events: list[dict]) -> str | None:
    for ev in reversed(events):
        item = ev.get("item") or {}
        if ev.get("type") == "item.completed" and item.get("type") == "agent_message":
            return item.get("text") or ""
    return None


def error_text(message) -> str:
    """The message inside an API error that Codex passes on as a JSON string."""
    if not message:
        return ""
    try:
        data = json.loads(message)
        inner = data.get("error") if isinstance(data, dict) else None
        if isinstance(inner, dict) and inner.get("message"):
            return f"{inner.get('code') or inner.get('type') or 'error'}: {inner['message']}"
    except (ValueError, TypeError):
        pass
    return str(message)[-500:]


def _tail(text: str | None, n: int = 2000) -> str:
    return (text or "")[-n:]
