"""Model provider interface. One operation:

    complete_structured(system_prompt, user_text, schema, model, effort, budget_usd, anchor)
        -> (parsed_json, usage)

The parsed object has already been validated against `schema` by the
provider; callers validate it again with their own semantic checks."""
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

    def complete_structured(self, system_prompt: str, user_text: str, schema: dict, model: str, effort: str,
                            budget_usd: float, anchor: str) -> tuple[dict, Usage]:
        raise NotImplementedError

    def version(self) -> str | None:
        return None


def get_provider(kb) -> Provider:
    kind = kb.config.get("provider.kind") or "claude-cli"
    if kind == "claude-cli":
        from .claude_cli import ClaudeCLI
        return ClaudeCLI(kb.config)
    if kind == "anthropic-sdk":
        from .anthropic_sdk import AnthropicSDK
        return AnthropicSDK(kb.config)
    raise ValueError(f"unknown provider.kind {kind!r}; v1 ships claude-cli and the optional anthropic-sdk")
