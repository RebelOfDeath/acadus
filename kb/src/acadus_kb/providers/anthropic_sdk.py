"""The optional `anthropic-sdk` provider: the
Anthropic Python SDK with an API key, for backfills large enough that the
Message Batches discount matters. Install with `pip install acadus-kb[sdk]`
and set `provider.kind = "anthropic-sdk"`.

Structured output uses a single forced tool whose input schema is the
stage schema; the tool input is validated again with jsonschema. The SDK
reports tokens but not cost, so `total_cost_usd` is computed from the
[pricing] table (halved for batch requests) and marked as computed in the
run log. `provider.effort` is not sent by this provider."""
from __future__ import annotations

import os
import time

import jsonschema

from . import Provider, ProviderError, Usage

TOOL = "emit_result"


def _tool_schema(schema: dict) -> dict:
    return {k: v for k, v in schema.items() if k not in ("$schema", "$id", "title")}


class AnthropicSDK(Provider):
    name = "anthropic-sdk"
    supports_batch = True

    def __init__(self, config):
        try:
            import anthropic
        except ImportError as e:
            raise ProviderError("provider.kind = anthropic-sdk needs `pip install acadus-kb[sdk]`", fatal=True) from e
        if not os.environ.get("ANTHROPIC_API_KEY"):
            raise ProviderError("the anthropic-sdk provider reads ANTHROPIC_API_KEY, which is not set", fatal=True)
        self.anthropic = anthropic
        self.client = anthropic.Anthropic(max_retries=int(config.get("provider.retries") or 3))
        self.pricing = config.get("pricing") or {}
        self.max_tokens = int(config.get("provider.max_output_tokens") or 16000)
        self.poll_s = float(config.get("provider.batch_poll_s") or 30)

    def version(self) -> str:
        return f"anthropic-sdk {getattr(self.anthropic, '__version__', '?')}"

    def _params(self, system_prompt, user_text, schema, model, anchor) -> dict:
        return {
            "model": model, "max_tokens": self.max_tokens, "system": system_prompt,
            "messages": [{"role": "user", "content": f"{anchor}\n\n{user_text}"}],
            "tools": [{"name": TOOL, "description": "Return the result in exactly this structure.",
                       "input_schema": _tool_schema(schema)}],
            "tool_choice": {"type": "tool", "name": TOOL},
        }

    def _cost(self, model: str, u, discount: float = 1.0) -> float:
        p = self.pricing.get(model) or {"input": 2.0, "output": 10.0}
        tokens_in = (u.input_tokens or 0) + (getattr(u, "cache_creation_input_tokens", 0) or 0) * 1.25 \
            + (getattr(u, "cache_read_input_tokens", 0) or 0) * 0.1
        return round(discount * (tokens_in * p["input"] + (u.output_tokens or 0) * p["output"]) / 1_000_000, 6)

    def _parse(self, message, schema, model, discount=1.0, request_id=None) -> tuple[dict, Usage]:
        block = next((b for b in message.content if getattr(b, "type", None) == "tool_use" and b.name == TOOL), None)
        if block is None:
            raise ProviderError(f"no {TOOL} tool call in the response (stop_reason {message.stop_reason})")
        try:
            jsonschema.validate(block.input, schema)
        except jsonschema.ValidationError as e:
            raise ProviderError(f"tool input fails the schema: {e.message}")
        u = message.usage
        return block.input, Usage(
            input_tokens=u.input_tokens or 0, output_tokens=u.output_tokens or 0,
            cache_read_input_tokens=getattr(u, "cache_read_input_tokens", 0) or 0,
            cache_creation_input_tokens=getattr(u, "cache_creation_input_tokens", 0) or 0,
            total_cost_usd=self._cost(model, u, discount), session_id=request_id or message.id,
            model_usage={"cost_source": "computed from [pricing]", "batch": discount != 1.0}, provider=self.name)

    def complete_structured(self, system_prompt, user_text, schema, model, effort, budget_usd, anchor):
        try:
            message = self.client.messages.create(**self._params(system_prompt, user_text, schema, model, anchor))
        except self.anthropic.AuthenticationError as e:
            raise ProviderError(str(e), fatal=True)
        except self.anthropic.APIError as e:
            raise ProviderError(str(e))
        return self._parse(message, schema, model)

    def complete_structured_batch(self, requests: list[dict]) -> dict[str, tuple]:
        """requests: [{custom_id, system_prompt, user_text, schema, model, anchor}].
        Returns custom_id -> (parsed, usage, error)."""
        batch = self.client.messages.batches.create(requests=[
            {"custom_id": r["custom_id"], "params": self._params(r["system_prompt"], r["user_text"], r["schema"],
                                                                 r["model"], r["anchor"])} for r in requests])
        while True:
            batch = self.client.messages.batches.retrieve(batch.id)
            if batch.processing_status == "ended":
                break
            time.sleep(self.poll_s)
        by_id = {r["custom_id"]: r for r in requests}
        out = {}
        for entry in self.client.messages.batches.results(batch.id):
            req = by_id.get(entry.custom_id)
            if req is None:
                continue
            if entry.result.type != "succeeded":
                out[entry.custom_id] = (None, None, f"batch result {entry.result.type}")
                continue
            try:
                parsed, usage = self._parse(entry.result.message, req["schema"], req["model"], discount=0.5,
                                            request_id=f"{batch.id}:{entry.custom_id}")
                out[entry.custom_id] = (parsed, usage, None)
            except ProviderError as e:
                out[entry.custom_id] = (None, None, str(e))
        for cid in by_id:
            out.setdefault(cid, (None, None, "missing from batch results"))
        return out
