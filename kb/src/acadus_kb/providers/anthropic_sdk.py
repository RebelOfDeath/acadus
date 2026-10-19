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
The reply is validated again with jsonschema. A request whose `max_tokens`
is above the SDK's non-streaming limit (21333, or a model's own lower limit)
is streamed with `client.messages.stream` and read with `get_final_message()`;
`provider.max_output_tokens` defaults to 64000 because thinking tokens count
against it. A call that reached the model and still failed (cut off, refused,
invalid reply) raises a `ProviderError` that carries its usage and computed
cost, since the API billed it. The SDK reports tokens but not
cost, so `total_cost_usd` is computed from the [pricing] table (halved for
batch requests) and is None for a model that is not listed there.

Where the API is reached. By default the SDK reads its own environment
(`ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`).
`provider.base_url` (or `provider.base_url_env`, which names a variable that
holds the URL) and `provider.api_key_env` override that, for a gateway such
as JetBrains Central's Anthropic wire. A gateway URL can carry a secret path
segment, so nothing this module raises or records shows more than the URL's
scheme, host, and port.

`chat()` is one turn of the Ask harness's loop. Opus 5.5 and Sonnet 5.5 think
on every call, so no `thinking` parameter is sent; effort goes in
`output_config.effort`; `tool_choice` is `auto` because a forced choice is a
400; and the reply's content blocks, thinking blocks included, are returned
as the SDK gave them so the history can carry them back untouched. The reply
is streamed (`client.messages.stream`) so a long answer does not time out and
text reaches the page as it is written."""
from __future__ import annotations

import json
import os
import time

import jsonschema

from . import (DEFAULT_MAX_OUTPUT_TOKENS, CapabilityStore, ChatTurn, Provider, ProviderError, ToolCall, ToolResult,
               Usage, names_token_limit, public_endpoint, reduced_limit, scrub_url)

EFFORTS = ("low", "medium", "high", "xhigh", "max")

# The SDK refuses a non-streaming request whose max_tokens could run past ten
# minutes (3600 s * max_tokens / 128000 > 600 s, so above 21333 tokens), and
# some models have a lower limit of their own (`anthropic._constants`).
NONSTREAMING_MAX_TOKENS = 21333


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

    def __init__(self, config, capabilities_path=None):
        try:
            import anthropic
        except ImportError as e:
            raise ProviderError("provider.kind = anthropic-sdk needs `pip install acadus-kb[sdk]`", fatal=True) from e
        url_env = (config.get("provider.base_url_env") or "").strip()
        self.base_url = ((os.environ.get(url_env) if url_env else None) or config.get("provider.base_url") or "").strip()
        if url_env and not self.base_url:
            raise ProviderError(f"provider.base_url_env names ${url_env}, which is not set (and provider.base_url is "
                                "empty)", fatal=True)
        key_env = (config.get("provider.api_key_env") or "").strip()
        self.api_key = os.environ.get(key_env, "") if key_env else ""
        if key_env and not self.api_key:
            raise ProviderError(f"provider.api_key_env names ${key_env}, which is not set", fatal=True)
        if not key_env and not (os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")):
            raise ProviderError("the anthropic-sdk provider reads ANTHROPIC_API_KEY (or the variable named by "
                                "provider.api_key_env), which is not set", fatal=True)
        self.anthropic = anthropic
        client_args: dict = {"max_retries": int(config.get("provider.retries") or 3)}
        timeout = float(config.get("provider.timeout_s") or 600)
        if timeout != 600:             # each request is bounded by it, as the other providers' calls are (600 is the SDK's own default)
            client_args["timeout"] = timeout
        if self.base_url:
            client_args["base_url"] = self.base_url
        if self.api_key:
            client_args["api_key"] = self.api_key
        self.client = anthropic.Anthropic(**client_args)
        self.stream_chat = config.get("provider.stream", True) is not False
        self._secrets = [self.api_key] if len(self.api_key) >= 6 else []
        self.pricing = config.get("pricing") or {}
        self.send_effort = config.get("provider.send_effort", True) is not False
        self.max_tokens = int(config.get("provider.max_output_tokens") or DEFAULT_MAX_OUTPUT_TOKENS)
        self.poll_s = float(config.get("provider.batch_poll_s") or 30)
        self.capabilities = CapabilityStore(capabilities_path, self.base_url, self.endpoint_id().split(" (")[0])
        self._bad_request = getattr(anthropic, "BadRequestError", ())

    def version(self) -> str:
        return f"anthropic-sdk {getattr(self.anthropic, '__version__', '?')}"

    def _redact(self, text) -> str:
        text = str(text)
        for secret in self._secrets:
            text = text.replace(secret, "[redacted]")
        return scrub_url(text, self.base_url)

    def endpoint_id(self) -> str:
        """What may be shown of the endpoint: scheme, host, and port, or the
        SDK's default when no URL is configured."""
        return public_endpoint(self.base_url) if self.base_url else "the SDK default (ANTHROPIC_BASE_URL or api.anthropic.com)"

    def _limit(self, model: str, wanted: int | None = None) -> int:
        """The output-token limit for a call: the configured (or asked-for) value, held to the limit this
        endpoint was found to accept for this model."""
        value = wanted or self.max_tokens
        learned = self.capabilities.get(model).get("max_tokens")
        return min(value, int(learned)) if learned else value

    def _shrink(self, params: dict, error) -> int | None:
        """After a 400 about the output-token value: lowers `max_tokens` in `params` (to the limit the
        message states, else half) and returns it; None when the error is about something else."""
        text = str(error)
        if not names_token_limit(text, "max_tokens"):
            return None
        new = reduced_limit(text, int(params["max_tokens"]))
        if new >= int(params["max_tokens"]):
            return None
        params["max_tokens"] = new
        return new

    def _params(self, system_prompt, user_text, schema, model, anchor, effort=None) -> dict:
        output_config: dict = {"format": {"type": "json_schema", "schema": _output_schema(self.anthropic, schema)}}
        if self.send_effort and effort in EFFORTS:
            output_config["effort"] = effort
        return {
            "model": model, "max_tokens": self._limit(model), "system": system_prompt,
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

    def _usage(self, message, model, discount=1.0, request_id=None) -> Usage:
        u = message.usage
        cost = self._cost(model, u, discount)
        return Usage(
            input_tokens=u.input_tokens or 0, output_tokens=u.output_tokens or 0,
            cache_read_input_tokens=getattr(u, "cache_read_input_tokens", 0) or 0,
            cache_creation_input_tokens=getattr(u, "cache_creation_input_tokens", 0) or 0,
            total_cost_usd=cost, session_id=request_id or message.id,
            model_usage={"cost_source": "computed from [pricing]" if cost is not None else "unknown",
                         "batch": discount != 1.0}, provider=self.name)

    def _parse(self, message, schema, model, discount=1.0, request_id=None) -> tuple[dict, Usage]:
        usage = self._usage(message, model, discount, request_id)

        def fail(text: str) -> ProviderError:
            # The call ran, so it was billed: the error carries its usage and cost.
            return ProviderError(text, [{"attempt": 1, "error": text, "total_cost_usd": usage.total_cost_usd}],
                                 usage=usage)

        if getattr(message, "stop_reason", None) == "refusal":
            raise fail("the model declined to answer (stop_reason refusal)")
        if getattr(message, "stop_reason", None) == "max_tokens":
            raise fail(f"the reply was cut off at {self.max_tokens} tokens; raise provider.max_output_tokens")
        block = next((b for b in message.content if getattr(b, "type", None) == "text"), None)
        if block is None:
            raise fail(f"no text block in the response (stop_reason {message.stop_reason})")
        try:
            parsed = json.loads(block.text)
        except ValueError as e:
            raise fail(f"the reply is not JSON: {e}")
        try:
            jsonschema.validate(parsed, schema)
        except jsonschema.ValidationError as e:
            raise fail(f"the reply fails the schema: {e.message}")
        return parsed, usage

    def _nonstreaming_limit(self, model: str) -> int:
        consts = getattr(self.anthropic, "_constants", None)
        per_model = getattr(consts, "MODEL_NONSTREAMING_TOKENS", None) or {}
        return min(NONSTREAMING_MAX_TOKENS, per_model.get(model) or NONSTREAMING_MAX_TOKENS)

    def _message(self, params: dict):
        """The final message for `params`. A request whose max_tokens is above
        the SDK's non-streaming limit must stream, so it goes through
        `client.messages.stream` and `get_final_message()`; the result is the
        same Message object `create` would return. A 400 that says max_tokens
        is over the model's limit is retried once with the limit it states
        (else half, never below 4096), and the value that works is remembered
        for this endpoint and model."""
        params = dict(params)
        try:
            message = self._dispatch(params)
        except self._bad_request as e:
            new = self._shrink(params, e)
            if new is None:
                raise
            message = self._dispatch(params)
            self.capabilities.remember(params["model"], max_tokens=new)
        return message

    def _dispatch(self, params: dict):
        if (params.get("max_tokens") or 0) > self._nonstreaming_limit(params["model"]):
            with self.client.messages.stream(**params) as stream:
                return stream.get_final_message()
        return self.client.messages.create(**params)

    def complete_structured(self, system_prompt, user_text, schema, model, effort, budget_usd, anchor):
        try:
            message = self._message(self._params(system_prompt, user_text, schema, model, anchor, effort))
        except self.anthropic.AuthenticationError as e:
            raise ProviderError(self._redact(e), fatal=True)
        except self.anthropic.APIError as e:
            raise ProviderError(self._redact(e))
        except ValueError as e:   # the SDK's own refusal to send a long request without streaming
            raise ProviderError(self._redact(e))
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
                out[entry.custom_id] = (None, e.usage, str(e))
        for cid in by_id:
            out.setdefault(cid, (None, None, "missing from batch results"))
        return out

    # Chat (the Ask harness) -----------------------------------------------------------------
    supports_chat = True

    def tool_result_messages(self, results: list[ToolResult]) -> list[dict]:
        """All results of one assistant turn in ONE user message, as the API
        requires for parallel tool calls; the tool_result blocks come first."""
        blocks = []
        for r in results:
            block = {"type": "tool_result", "tool_use_id": r.call.id, "content": r.content}
            if r.is_error:
                block["is_error"] = True
            blocks.append(block)
        return [{"role": "user", "content": blocks}]

    def _chat_params(self, messages, tools, model, effort, system, max_tokens) -> dict:
        params: dict = {"model": model, "max_tokens": self._limit(model, max_tokens), "messages": messages}
        if system:
            params["system"] = system
        if tools:
            params["tools"] = [{"name": t["name"], "description": t["description"], "input_schema": t["input_schema"]}
                               for t in tools]
            params["tool_choice"] = {"type": "auto"}
        if self.send_effort and effort in EFFORTS:
            params["output_config"] = {"effort": effort}
        return params

    def chat(self, messages, tools, model, effort, system=None, on_text=None, max_tokens=None) -> ChatTurn:
        params = self._chat_params(messages, tools, model, effort, system, max_tokens)
        try:
            message = None
            shrunk = None
            for _ in range(2):
                try:
                    if self.stream_chat:
                        try:
                            with self.client.messages.stream(**params) as stream:
                                for piece in stream.text_stream:
                                    if on_text and piece:
                                        on_text(piece)
                                message = stream.get_final_message()
                        except self._bad_request as e:
                            if "stream" not in str(e).lower():
                                raise
                            self.stream_chat = False  # the endpoint does not stream; plain requests from now on
                    if message is None:
                        message = self.client.messages.create(**params)
                        text = "".join(b.text for b in message.content if getattr(b, "type", None) == "text")
                        if text and on_text:
                            on_text(text)
                    break
                except self._bad_request as e:
                    if shrunk is not None or (shrunk := self._shrink(params, e)) is None:
                        raise    # once: the limit the endpoint stated, else half
            if shrunk is not None and message is not None:
                self.capabilities.remember(model, max_tokens=shrunk)
        except self.anthropic.AuthenticationError as e:
            raise ProviderError(self._redact(e), fatal=True)
        except self.anthropic.APIError as e:
            raise ProviderError(self._redact(e))
        except ValueError as e:   # a request this long must stream, and this endpoint does not
            raise ProviderError(self._redact(e) + "; lower provider.max_output_tokens or use an endpoint that streams")
        return self._turn(message, model)

    def _turn(self, message, model: str) -> ChatTurn:
        blocks = list(message.content)
        calls = []
        for b in blocks:
            if getattr(b, "type", None) != "tool_use":
                continue
            args = getattr(b, "input", None)
            ok = isinstance(args, dict)
            calls.append(ToolCall(b.id, b.name, args if ok else None, None if ok else "the tool input was not a JSON object"))
        reason = getattr(message, "stop_reason", None)
        if reason == "refusal":
            stop = "refusal"
        elif reason in ("max_tokens", "model_context_window_exceeded"):
            stop = "max_tokens"
        elif reason == "tool_use" and calls:
            stop = "tool_use"
        else:
            stop = "end"
        u = message.usage
        cost = self._cost(model, u)
        usage = Usage(
            input_tokens=getattr(u, "input_tokens", 0) or 0, output_tokens=getattr(u, "output_tokens", 0) or 0,
            cache_read_input_tokens=getattr(u, "cache_read_input_tokens", 0) or 0,
            cache_creation_input_tokens=getattr(u, "cache_creation_input_tokens", 0) or 0,
            total_cost_usd=cost, session_id=getattr(message, "id", None),
            model_usage={"cost_source": "computed from [pricing]" if cost is not None else "unknown", "stop_reason": reason},
            provider=self.name)
        text = "".join(b.text for b in blocks if getattr(b, "type", None) == "text")
        # The blocks go back into the history exactly as returned: thinking
        # blocks carry a signature and must not be edited, dropped, or reordered.
        return ChatTurn(text=text, tool_calls=calls, stop=stop, usage=usage,
                        message={"role": "assistant", "content": message.content})
