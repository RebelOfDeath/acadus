"""The optional `anthropic-sdk` provider: the Anthropic Python SDK with an
API key, for backfills large enough that the Message Batches discount
matters. Install with `pip install acadus-kb[sdk]` and set
`provider.kind = "anthropic-sdk"`.

Structured output uses the API's native structured outputs:
`output_config.format` carries the stage schema as a JSON schema and the
reply is a JSON text block. Sonnet 5.5 and Opus 5.5 reject a forced
`tool_choice`, which an earlier version of this provider sent, so no tool is
declared. The stage effort goes in `output_config.effort`. No `thinking`
parameter is sent, because Opus 5.5 rejects `thinking: {type: "disabled"}`.
The reply is validated again with jsonschema. The SDK reports tokens but not
cost, so `total_cost_usd` is computed from the [pricing] table (halved for
batch requests) and is None for a model that is not listed there."""
from __future__ import annotations

import json
import os
import time

import jsonschema

from . import Provider, ProviderError, Usage

EFFORTS = ("low", "medium", "high", "xhigh", "max")


def _output_schema(anthropic, schema: dict) -> dict:
    """The stage schema as the API accepts it. The SDK's own transform moves
    constraints the API does not support into descriptions."""
    plain = {k: v for k, v in schema.items() if k not in ("$schema", "$id", "title")}
    transform = getattr(anthropic, "transform_schema", None)
    if transform is not None:
        try:
            return transform(plain)
        except Exception:
            return plain
    return plain


class AnthropicSDK(Provider):
    name = "anthropic-sdk"
    supports_batch = True
    reports_cost = False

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
        self.send_effort = config.get("provider.send_effort", True) is not False
        self.max_tokens = int(config.get("provider.max_output_tokens") or 16000)
        self.poll_s = float(config.get("provider.batch_poll_s") or 30)

    def version(self) -> str:
        return f"anthropic-sdk {getattr(self.anthropic, '__version__', '?')}"

    def _params(self, system_prompt, user_text, schema, model, anchor, effort=None) -> dict:
        output_config: dict = {"format": {"type": "json_schema", "schema": _output_schema(self.anthropic, schema)}}
        if self.send_effort and effort in EFFORTS:
            output_config["effort"] = effort
        return {
            "model": model, "max_tokens": self.max_tokens, "system": system_prompt,
            "messages": [{"role": "user", "content": f"{anchor}\n\n{user_text}"}],
            "output_config": output_config,
        }

    def _cost(self, model: str, u, discount: float = 1.0) -> float | None:
        p = self.pricing.get(model)
        if not isinstance(p, dict) or "input" not in p or "output" not in p:
            return None
        tokens_in = (u.input_tokens or 0) + (getattr(u, "cache_creation_input_tokens", 0) or 0) * 1.25 \
            + (getattr(u, "cache_read_input_tokens", 0) or 0) * 0.1
        return round(discount * (tokens_in * p["input"] + (u.output_tokens or 0) * p["output"]) / 1_000_000, 6)

    def _parse(self, message, schema, model, discount=1.0, request_id=None) -> tuple[dict, Usage]:
        if getattr(message, "stop_reason", None) == "refusal":
            raise ProviderError("the model declined to answer (stop_reason refusal)")
        if getattr(message, "stop_reason", None) == "max_tokens":
            raise ProviderError(f"the reply was cut off at {self.max_tokens} tokens; raise provider.max_output_tokens")
        block = next((b for b in message.content if getattr(b, "type", None) == "text"), None)
        if block is None:
            raise ProviderError(f"no text block in the response (stop_reason {message.stop_reason})")
        try:
            parsed = json.loads(block.text)
        except ValueError as e:
            raise ProviderError(f"the reply is not JSON: {e}")
        try:
            jsonschema.validate(parsed, schema)
        except jsonschema.ValidationError as e:
            raise ProviderError(f"the reply fails the schema: {e.message}")
        u = message.usage
        return parsed, Usage(
            input_tokens=u.input_tokens or 0, output_tokens=u.output_tokens or 0,
            cache_read_input_tokens=getattr(u, "cache_read_input_tokens", 0) or 0,
            cache_creation_input_tokens=getattr(u, "cache_creation_input_tokens", 0) or 0,
            total_cost_usd=self._cost(model, u, discount), session_id=request_id or message.id,
            model_usage={"cost_source": "computed from [pricing]" if self._cost(model, u) is not None else "unknown",
                         "batch": discount != 1.0}, provider=self.name)

    def complete_structured(self, system_prompt, user_text, schema, model, effort, budget_usd, anchor):
        try:
            message = self.client.messages.create(
                **self._params(system_prompt, user_text, schema, model, anchor, effort))
        except self.anthropic.AuthenticationError as e:
            raise ProviderError(str(e), fatal=True)
        except self.anthropic.APIError as e:
            raise ProviderError(str(e))
        return self._parse(message, schema, model)

    def complete_structured_batch(self, requests: list[dict]) -> dict[str, tuple]:
        """requests: [{custom_id, system_prompt, user_text, schema, model, anchor, effort?}].
        Returns custom_id -> (parsed, usage, error)."""
        batch = self.client.messages.batches.create(requests=[
            {"custom_id": r["custom_id"], "params": self._params(r["system_prompt"], r["user_text"], r["schema"],
                                                                 r["model"], r["anchor"], r.get("effort"))}
            for r in requests])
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
