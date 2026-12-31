"""The `claude-cli` provider: Claude Code in print mode, one
subprocess per model call, no shell, no tools, no MCP servers, no CLAUDE.md,
from a fresh temporary directory outside any repository."""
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

MIN_VERSION = (2, 1, 217)
MAX_TURNS_CEILING = 4
FATAL_PATTERNS = re.compile(r"not logged in|please run /login|invalid api key|authentication|unauthorized|credit balance",
                            re.IGNORECASE)


def parse_version(text: str) -> tuple[int, ...] | None:
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", text or "")
    return tuple(int(x) for x in m.groups()) if m else None


class ClaudeCLI(Provider):
    name = "claude-cli"

    def __init__(self, config):
        self.bin = config.get("provider.claude_bin") or "claude"
        self.retries = int(config.get("provider.retries") or 3)
        self.isolation_setting = config.get("provider.isolation") or "auto"
        self.max_turns = int(config.get("provider.max_turns") or 2)
        self.timeout = int(config.get("provider.timeout_s") or 600)
        self.backoff = float(config.get("provider.retry_backoff_s", 2.0))
        self.cli_env = getattr(config, "cli_env", None)
        self._version = None

    # Environment ----------------------------------------------------------------
    def env(self) -> dict:
        """What `claude` runs with: the org server's own small set when it gave one, else this process's."""
        return dict(os.environ if self.cli_env is None else self.cli_env)

    def binary(self) -> str | None:
        return shutil.which(self.bin) or (self.bin if os.path.isfile(self.bin) else None)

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

    def isolation(self) -> str:
        """auto: bare when ANTHROPIC_API_KEY is set (bare never reads OAuth
        credentials), else safe-mode so a subscription login works."""
        if self.isolation_setting in ("bare", "safe-mode"):
            return self.isolation_setting
        return "bare" if self.env().get("ANTHROPIC_API_KEY") else "safe-mode"

    def auth_status(self) -> dict:
        exe = self.binary()
        if not exe:
            return {"loggedIn": False, "error": "claude binary not found"}
        try:
            out = subprocess.run([exe, "auth", "status"], capture_output=True, text=True, timeout=30, env=self.env())
            return json.loads(out.stdout)
        except (OSError, ValueError, subprocess.TimeoutExpired) as e:
            return {"loggedIn": None, "error": str(e)}

    # Invocation -----------------------------------------------------------------
    def build_args(self, system_prompt_file: str, schema: dict, model: str, effort: str, budget_usd: float,
                   anchor: str, max_turns: int | None = None) -> list[str]:
        exe = self.binary() or self.bin
        iso = "--bare" if self.isolation() == "bare" else "--safe-mode"
        return [
            exe, "-p", iso,
            "--model", model,
            "--effort", effort,
            "--system-prompt-file", system_prompt_file,
            "--json-schema", json.dumps(schema, separators=(",", ":")),
            "--output-format", "json",
            "--tools", "",
            "--strict-mcp-config",
            "--max-turns", str(max_turns or self.max_turns),
            "--max-budget-usd", f"{max(budget_usd, 0.01):.2f}",
            "--no-session-persistence",
            anchor,
        ]

    def complete_structured(self, system_prompt, user_text, schema, model, effort, budget_usd, anchor):
        attempts = []
        billed: Usage | None = None   # what the failed attempts cost, as `claude -p` reported it
        turns = self.max_turns
        for attempt in range(1, self.retries + 1):
            workdir = tempfile.mkdtemp(prefix="acadus-kb-call-")
            try:
                sp = os.path.join(workdir, "system-prompt.md")
                with open(sp, "w", encoding="utf-8") as f:
                    f.write(system_prompt)
                args = self.build_args(sp, schema, model, effort, budget_usd, anchor, max_turns=turns)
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
                elapsed = int((time.time() - started) * 1000)
                parsed, usage, error = self._read(proc, schema, elapsed)
                if error is None:
                    usage.attempts = attempt
                    return parsed, add_usage(usage, billed)   # a retry pays for the attempts before it
                billed = add_usage(billed, usage)
                attempts.append({"attempt": attempt, "exit_code": proc.returncode, "error": error,
                                 "result": _tail(proc.stdout), "stderr": _tail(proc.stderr),
                                 "total_cost_usd": usage.total_cost_usd if usage else None})
                if FATAL_PATTERNS.search(error + (proc.stdout or "")[-2000:] + (proc.stderr or "")[-2000:]):
                    raise ProviderError(f"claude -p cannot authenticate: {error}", attempts, fatal=True, usage=billed)
                if "error_max_budget_usd" in error or ("budget" in error.lower() and "exceed" in error.lower()):
                    break
                if "error_max_turns" in error:
                    # The structured answer arrives as a tool call that needs
                    # one more turn; repeating the same limit cannot succeed.
                    if turns >= MAX_TURNS_CEILING:
                        break
                    turns += 1
                    continue
                time.sleep(min(self.backoff * 2 ** (attempt - 1), 30))
            finally:
                shutil.rmtree(workdir, ignore_errors=True)
        raise ProviderError(f"claude -p failed after {len(attempts)} attempts: {attempts[-1]['error'] if attempts else 'unknown'}",
                            attempts, usage=billed)

    def _read(self, proc, schema, elapsed_ms) -> tuple[dict | None, Usage | None, str | None]:
        try:
            out = json.loads(proc.stdout)
        except ValueError:
            return None, None, f"exit {proc.returncode}; stdout is not JSON: {_tail(proc.stderr) or _tail(proc.stdout)}"
        if isinstance(out, list):
            out = next((o for o in reversed(out) if isinstance(o, dict) and o.get("type") == "result"), {})
        u = out.get("usage") or {}
        usage = Usage(
            input_tokens=int(u.get("input_tokens") or 0), output_tokens=int(u.get("output_tokens") or 0),
            cache_read_input_tokens=int(u.get("cache_read_input_tokens") or 0),
            cache_creation_input_tokens=int(u.get("cache_creation_input_tokens") or 0),
            total_cost_usd=out.get("total_cost_usd"), session_id=out.get("session_id"),
            model_usage=out.get("modelUsage") or {}, num_turns=out.get("num_turns"),
            duration_ms=out.get("duration_ms") or elapsed_ms, provider=self.name,
        )
        if proc.returncode != 0 or out.get("is_error"):
            return None, usage, f"exit {proc.returncode}, is_error={out.get('is_error')}, subtype={out.get('subtype')}: {_tail(str(out.get('result')))}"
        parsed = out.get("structured_output")
        if parsed is None:
            return None, usage, "no structured_output in the result"
        try:
            jsonschema.validate(parsed, schema)
        except jsonschema.ValidationError as e:
            return None, usage, f"structured_output fails the schema: {e.message}"
        return parsed, usage, None


def _tail(text: str | None, n: int = 2000) -> str:
    return (text or "")[-n:]
