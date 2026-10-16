"""Model provider interface. Two operations:

    complete_structured(system_prompt, user_text, schema, model, effort, budget_usd, anchor)
        -> (parsed_json, usage)
    chat(messages, tools, model, effort, system=None, on_text=None, max_tokens=None)
        -> ChatTurn

`complete_structured` is what the pipeline uses: the parsed object has
already been validated against `schema` by the provider; callers validate it
again with their own semantic checks. `chat` is one turn of a tool-calling
conversation for the Ask harness (agent.py); `claude-cli` has no `chat`
because Claude Code runs its own loop. Providers: claude-cli (Claude Code in print mode), anthropic-sdk (the
Anthropic API), openai-compatible (any chat-completions endpoint)."""
from __future__ import annotations

import re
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


class ProviderError(RuntimeError):
    """A failed call. `fatal` marks errors no retry can fix (no binary, no
    login, a bad key), so a stage stops starting new calls."""

    def __init__(self, message: str, attempts: list[dict] | None = None, fatal: bool = False):
        super().__init__(message)
        self.attempts = attempts or []
        self.fatal = fatal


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
KINDS = {"claude-cli": True, "anthropic-sdk": False, "openai-compatible": False}


def reports_cost(kind: str) -> bool:
    return KINDS.get(kind, True)


def get_provider(kb) -> Provider:
    kind = kb.config.get("provider.kind") or "claude-cli"
    if kind == "claude-cli":
        from .claude_cli import ClaudeCLI
        return ClaudeCLI(kb.config)
    if kind == "anthropic-sdk":
        from .anthropic_sdk import AnthropicSDK
        return AnthropicSDK(kb.config)
    if kind == "openai-compatible":
        from .openai_compat import OpenAICompatible
        return OpenAICompatible(kb.config, capabilities_path=kb.state / "cache" / "provider-capabilities.json")
    raise ValueError(f"unknown provider.kind {kind!r}; use one of {', '.join(KINDS)}")
