"""Model provider interface. One operation:

    complete_structured(system_prompt, user_text, schema, model, effort, budget_usd, anchor)
        -> (parsed_json, usage)

The parsed object has already been validated against `schema` by the
provider; callers validate it again with their own semantic checks.
Providers: claude-cli (Claude Code in print mode), anthropic-sdk (the
Anthropic API), openai-compatible (any chat-completions endpoint)."""
from __future__ import annotations

from dataclasses import dataclass, field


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


class Provider:
    name = "abstract"
    # False when the provider computes cost from the [pricing] table, so a
    # run with a budget needs every model it uses to be listed there.
    reports_cost = True

    def complete_structured(self, system_prompt: str, user_text: str, schema: dict, model: str, effort: str,
                            budget_usd: float, anchor: str) -> tuple[dict, Usage]:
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
