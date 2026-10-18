"""Model provider interface. Two operations:

    complete_structured(system_prompt, user_text, schema, model, effort, budget_usd, anchor)
        -> (parsed_json, usage)
    chat(messages, tools, model, effort, system=None, on_text=None, max_tokens=None)
        -> ChatTurn

`complete_structured` is what the pipeline uses: the parsed object has
already been validated against `schema` by the provider; callers validate it
again with their own semantic checks. `chat` is one turn of a tool-calling
conversation for the Ask harness (agent.py); `claude-cli` and `codex-cli`
have no `chat` because the CLI runs its own loop. Providers: claude-cli (Claude Code in print mode), codex-cli
(the Codex CLI in exec mode), anthropic-sdk (the Anthropic API), openai-compatible (any chat-completions
endpoint)."""
from __future__ import annotations

import hashlib
import json
import os
import re
import threading
from dataclasses import dataclass, field
from urllib.parse import parse_qsl, urlsplit


# Endpoint URLs can carry a secret (a gateway's path segment, a token in the
# query), so no message, log, or record shows more than scheme, host, and port.
_PLAIN_SEGMENT = re.compile(r"^(v\d+(beta\d*)?|openai|anthropic|api|chat|completions|messages|models)$", re.I)


def public_endpoint(url: str) -> str:
    """`scheme://host[:port]` of a URL: the only part safe to show."""
    parts = urlsplit((url or "").strip())
    if not parts.scheme or not parts.hostname:
        return "(no endpoint)"
    host = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
    return f"{parts.scheme}://{host}" + (f":{parts.port}" if parts.port else "")


def scrub_url(text: str, *urls: str) -> str:
    """`text` with every given URL, its path segments, query, and password
    replaced, so an error that quotes a request URL cannot leak the secret."""
    text = str(text)
    for url in urls:
        url = (url or "").strip()
        if not url:
            continue
        parts = urlsplit(url)
        pieces = [url, url.rstrip("/")]
        pieces += [seg for seg in parts.path.split("/") if len(seg) >= 4 and not _PLAIN_SEGMENT.match(seg)]
        pieces += [parts.query] if len(parts.query) >= 4 else []
        pieces += [v for _, v in parse_qsl(parts.query) if len(v) >= 4]
        pieces += [parts.password] if parts.password and len(parts.password) >= 4 else []
        for piece in sorted({p for p in pieces if p}, key=len, reverse=True):
            text = text.replace(piece, public_endpoint(url) if piece.rstrip("/") == url.rstrip("/") else "[redacted]")
    return text


# Thinking tokens count against `max_tokens`, so the default leaves room for a
# card written at `effort_card = "high"`.
DEFAULT_MAX_OUTPUT_TOKENS = 64000


MIN_OUTPUT_TOKENS = 4096
_LIMIT_WORDS = re.compile(r"exceed|too large|too high|too many|greater than|larger than|less than|at most|maximum|"
                          r"must be <=|not more than|upper limit|limit", re.I)


def names_token_limit(message: str, *params: str) -> bool:
    """True when a 400 message complains about an output-token parameter's value (it names one of
    `params`, such as max_tokens, and says the value is over a limit)."""
    text = (message or "").lower()
    return any(p in text for p in params) and bool(_LIMIT_WORDS.search(text))


def reduced_limit(message: str, current: int) -> int:
    """The limit to retry with after a 400 about the output-token value: the limit the message states
    (the largest number in it below `current`, so the rejected value itself is skipped), else half of
    `current`, and never below MIN_OUTPUT_TOKENS (nor above `current`)."""
    stated = [int(n.replace(",", "")) for n in re.findall(r"\d[\d,]*", message or "") if n.replace(",", "").isdigit()]
    below = [n for n in stated if MIN_OUTPUT_TOKENS <= n < current]
    new = max(below) if below else current // 2
    return min(current, max(new, MIN_OUTPUT_TOKENS))


class CapabilityStore:
    """What an endpoint taught us about a model, kept per (endpoint, model) in the provider capabilities
    file (the same file and key format `openai-compatible` uses for its ladder rung)."""

    def __init__(self, path, base_url: str, endpoint_id: str):
        self.path = path
        self.key_prefix = f"{endpoint_id}#{hashlib.sha256((base_url or '').encode()).hexdigest()[:10]}"
        self.memory: dict = {}
        self.lock = threading.Lock()

    def _read(self) -> dict:
        if not self.path:
            return self.memory
        try:
            with open(self.path, encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def get(self, model: str) -> dict:
        with self.lock:
            return dict(self._read().get(f"{self.key_prefix}|{model}") or {})

    def remember(self, model: str, **values) -> None:
        with self.lock:
            data = self._read()
            entry = dict(data.get(f"{self.key_prefix}|{model}") or {})
            if all(entry.get(k) == v for k, v in values.items()):
                return
            entry.update(values)
            data[f"{self.key_prefix}|{model}"] = entry
            if not self.path:
                self.memory = data
                return
            try:
                os.makedirs(os.path.dirname(self.path), exist_ok=True)
                tmp = f"{self.path}.{os.getpid()}.tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2, sort_keys=True)
                os.replace(tmp, self.path)
            except OSError:
                pass  # the memory is an optimization


class ProviderError(RuntimeError):
    """A failed call. `fatal` marks errors no retry can fix (no binary, no
    login, a bad key), so a stage stops starting new calls. `usage` is what
    the failed call was billed for, when it reached the model (a reply cut
    off, refused, or invalid after repair is still billed): tokens and, when
    known, cost, summed over every attempt that was billed."""

    def __init__(self, message: str, attempts: list[dict] | None = None, fatal: bool = False,
                 usage: "Usage | None" = None):
        super().__init__(message)
        self.attempts = attempts or []
        self.fatal = fatal
        self.usage = usage


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_input_tokens: int = 0
    cache_creation_input_tokens: int = 0
    total_cost_usd: float | None = None
    session_id: str | None = None
    model_usage: dict = field(default_factory=dict)
    num_turns: int | None = None
    duration_ms: int | None = None
    attempts: int = 1
    provider: str = ""

    def as_dict(self) -> dict:
        return dict(self.__dict__)


def add_usage(total: Usage | None, u: Usage | None) -> Usage | None:
    """`total` plus `u`, in place; cost stays None until some attempt has one."""
    if u is None:
        return total
    if total is None:
        return u
    total.input_tokens += u.input_tokens
    total.output_tokens += u.output_tokens
    total.cache_read_input_tokens += u.cache_read_input_tokens
    total.cache_creation_input_tokens += u.cache_creation_input_tokens
    if u.total_cost_usd is not None:
        total.total_cost_usd = (total.total_cost_usd or 0.0) + u.total_cost_usd
    return total


@dataclass
class ToolCall:
    """A tool call a model made. `arguments` is the parsed JSON object, or
    None with `error` set when the model's arguments were not one."""
    id: str
    name: str
    arguments: dict | None
    error: str | None = None


@dataclass
class ToolResult:
    call: ToolCall
    content: str
    is_error: bool = False


@dataclass
class ChatTurn:
    """One model turn. `message` is the assistant message in the provider's
    own format, to append to the history exactly as returned. `stop` is
    `end`, `tool_use`, `max_tokens`, or `refusal`."""
    text: str
    tool_calls: list[ToolCall]
    stop: str
    usage: Usage
    message: dict


class Provider:
    name = "abstract"
    supports_chat = False
    # False when the provider computes cost from the [pricing] table, so a
    # run with a budget needs every model it uses to be listed there.
    reports_cost = True

    def complete_structured(self, system_prompt: str, user_text: str, schema: dict, model: str, effort: str,
                            budget_usd: float, anchor: str) -> tuple[dict, Usage]:
        raise NotImplementedError

    def chat(self, messages: list, tools: list[dict], model: str, effort: str | None, system: str | None = None,
             on_text=None, max_tokens: int | None = None) -> ChatTurn:
        """One turn of a tool-calling conversation. `messages` is the
        history in this provider's own format (built with `user_message`
        and `tool_result_messages`, and the `message` of earlier turns);
        `tools` is a list of {name, description, input_schema}; `on_text` is
        called with each piece of text as it arrives."""
        raise ProviderError(f"provider {self.name} has no chat(); Ask through the harness needs anthropic-sdk or "
                            "openai-compatible", fatal=True)

    def user_message(self, text: str) -> dict:
        return {"role": "user", "content": text}

    def tool_result_messages(self, results: list[ToolResult]) -> list[dict]:
        raise NotImplementedError

    def version(self) -> str | None:
        return None


# provider.kind -> whether the backend reports each call's cost itself.
KINDS = {"claude-cli": True, "codex-cli": False, "anthropic-sdk": False, "openai-compatible": False}


def reports_cost(kind: str) -> bool:
    return KINDS.get(kind, True)


def get_provider(kb) -> Provider:
    kind = kb.config.get("provider.kind") or "claude-cli"
    if kind == "claude-cli":
        from .claude_cli import ClaudeCLI
        return ClaudeCLI(kb.config)
    if kind == "codex-cli":
        from .codex_cli import CodexCLI
        return CodexCLI(kb.config)
    if kind == "anthropic-sdk":
        from .anthropic_sdk import AnthropicSDK
        return AnthropicSDK(kb.config, capabilities_path=kb.state / "cache" / "provider-capabilities.json")
    if kind == "openai-compatible":
        from .openai_compat import OpenAICompatible
        return OpenAICompatible(kb.config, capabilities_path=kb.state / "cache" / "provider-capabilities.json")
    raise ValueError(f"unknown provider.kind {kind!r}; use one of {', '.join(KINDS)}")
