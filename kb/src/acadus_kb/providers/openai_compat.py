"""The `openai-compatible` provider: any endpoint that speaks the OpenAI
chat-completions wire, such as OpenAI itself, a LiteLLM proxy, vLLM, or the
JetBrains Central gateway. It is built on `requests`.

Structured output goes down a ladder, from the strongest guarantee to the
weakest, and the first rung an (endpoint, model) pair accepts is remembered in
`.acadus-kb/cache/provider-capabilities.json`:

1. `json_schema`: `response_format: {type: json_schema, strict: true}`.
2. `tool`: one function whose parameters are the schema, with
   `tool_choice: "auto"` and an instruction to call it. A forced
   `tool_choice` is rejected by current Claude models, and proxies pass it
   through, so it is never sent.
3. `text`: the schema in the system prompt and JSON in the reply, extracted
   from fences or surrounding prose.

Whatever the rung, the result is validated against the original schema, and
one repair turn follows an invalid reply. The API key is read from the
environment, sent only in the Authorization header, and removed from every
message this module raises or logs.

`chat()` is one turn of the Ask harness's tool-calling loop: `tools` with
`tool_choice: "auto"`, and `stream: true` with the reply read as server-sent
events so text reaches the page as it is written. An endpoint that rejects
streaming gets a plain request instead, and that is remembered.

The base URL may hold a secret (a gateway puts one in the path). It can come
from an environment variable (`provider.base_url_env`), and nothing this
module raises, logs, or stores shows more than its scheme, host, and port."""
from __future__ import annotations

import copy
import email.utils
import hashlib
import json
import os
import re
import threading
import time

import jsonschema
import requests

from . import (DEFAULT_MAX_OUTPUT_TOKENS, ChatTurn, names_token_limit, reduced_limit, Provider, ProviderError, ToolCall, ToolResult, Usage, public_endpoint, scrub_url)

RUNGS = ("json_schema", "tool", "text")
MODES = ("auto", *RUNGS)
TOOL = "emit_result"
COST_HEADER = "x-litellm-response-cost"
MAX_WAIT_S = 120.0
_META_KEYS = ("$schema", "$id", "title")
_SCHEMA_MAPS = ("properties", "definitions", "$defs", "patternProperties")
_SCHEMA_LISTS = ("anyOf", "oneOf", "allOf", "prefixItems")
_SCHEMA_ONE = ("items", "not", "if", "then", "else", "additionalProperties", "contains")


# JSON Schema helpers -----------------------------------------------------------------

def _rebuild(node: dict, fn) -> dict:
    """A copy of a schema node with fn applied to every direct subschema."""
    out = dict(node)
    for key in _SCHEMA_MAPS:
        if isinstance(out.get(key), dict):
            out[key] = {name: fn(sub) if isinstance(sub, dict) else sub for name, sub in out[key].items()}
    for key in _SCHEMA_LISTS:
        if isinstance(out.get(key), list):
            out[key] = [fn(sub) if isinstance(sub, dict) else sub for sub in out[key]]
    for key in _SCHEMA_ONE:
        if isinstance(out.get(key), dict):
            out[key] = fn(out[key])
    return out


def clean_schema(schema: dict) -> dict:
    """The schema without the root's `$schema`, `$id`, and `title`, which
    several endpoints reject."""
    return {k: copy.deepcopy(v) for k, v in schema.items() if k not in _META_KEYS}


def _allows_null(node, root: dict) -> bool:
    node = _deref(node, root)
    if not isinstance(node, dict):
        return True
    t = node.get("type")
    if t == "null" or (isinstance(t, list) and "null" in t):
        return True
    if isinstance(node.get("enum"), list) and None in node["enum"]:
        return True
    return any(_allows_null(b, root) for key in ("anyOf", "oneOf") for b in node.get(key) or [])


def _nullable(node: dict) -> dict:
    if _allows_null(node, node):
        return node
    out = dict(node)
    t = out.get("type")
    plain = isinstance(t, (str, list)) and not any(k in out for k in ("anyOf", "oneOf", "allOf", "$ref"))
    if plain:
        out["type"] = [*t, "null"] if isinstance(t, list) else [t, "null"]
        if isinstance(out.get("enum"), list):
            out["enum"] = [*out["enum"], None]
        return out
    return {"anyOf": [node, {"type": "null"}]}


def _with_enum_type(node: dict) -> dict:
    """Strict mode wants a type next to `enum` and `const`."""
    if "type" in node or "$ref" in node:
        return node
    values = node.get("enum") if isinstance(node.get("enum"), list) else ([node["const"]] if "const" in node else None)
    if not values:
        return node
    kinds = {"string" if isinstance(v, str) else "boolean" if isinstance(v, bool) else "integer" if isinstance(v, int)
             else "number" if isinstance(v, float) else None for v in values}
    if len(kinds) == 1 and None not in kinds:
        return {**node, "type": kinds.pop()}
    return node


def strictify(schema: dict) -> dict | None:
    """A copy that satisfies OpenAI strict mode (`additionalProperties:
    false`, every property required, optional ones made nullable), or None
    when the schema has an object that cannot be expressed that way."""
    ok = True

    def fix(node: dict) -> dict:
        nonlocal ok
        node = _with_enum_type(_rebuild(node, fix))
        t = node.get("type")
        if t == "object" or (isinstance(t, list) and "object" in t) or "properties" in node:
            ap = node.get("additionalProperties")
            props = node.get("properties")
            if ap is True or isinstance(ap, dict) or (props is None and ap is not False):
                ok = False
                return node
            props = dict(props or {})
            required = set(node.get("required") or [])
            node["properties"] = {name: (sub if name in required else _nullable(sub)) for name, sub in props.items()}
            node["required"] = list(props)
            node["additionalProperties"] = False
        return node

    out = fix(clean_schema(schema))
    return out if ok else None


def _deref(node, root: dict):
    seen = 0
    while isinstance(node, dict) and isinstance(node.get("$ref"), str) and seen < 20:
        ref = node["$ref"]
        if not ref.startswith("#/"):
            return node
        target = root
        for part in ref[2:].split("/"):
            target = target.get(part.replace("~1", "/").replace("~0", "~")) if isinstance(target, dict) else None
        node = target
        seen += 1
    return node


def _object_view(node, root: dict) -> tuple[dict, set]:
    """The properties and required names of an object schema, folding in
    anyOf, oneOf, and allOf branches."""
    node = _deref(node, root)
    props: dict = {}
    required: set = set()
    if not isinstance(node, dict):
        return props, required
    props.update(node.get("properties") or {})
    required |= set(node.get("required") or [])
    for key in ("allOf", "anyOf", "oneOf"):
        for branch in node.get(key) or []:
            p, r = _object_view(branch, root)
            for name, sub in p.items():
                props.setdefault(name, sub)
            if key == "allOf":
                required |= r
    return props, required


def strip_added_nulls(data, schema, root: dict):
    """Removes `null` from optional properties that the original schema does
    not allow to be null: the nulls strictify() introduced."""
    schema = _deref(schema, root)
    if isinstance(data, dict):
        props, required = _object_view(schema, root)
        out = {}
        for key, value in data.items():
            sub = props.get(key)
            if sub is None:
                out[key] = value
            elif value is None and key not in required and not _allows_null(sub, root):
                continue
            else:
                out[key] = strip_added_nulls(value, sub, root)
        return out
    if isinstance(data, list) and isinstance(schema, dict):
        items = _deref(schema.get("items"), root)
        if isinstance(items, dict):
            return [strip_added_nulls(x, items, root) for x in data]
    return data


def json_candidates(text: str) -> list:
    """Every JSON object in a reply, in order: the whole text, fenced
    blocks, then objects found in surrounding prose."""
    text = (text or "").strip()
    found: list = []

    def add(value) -> None:
        if isinstance(value, dict) and value not in found:
            found.append(value)

    try:
        add(json.loads(text))
    except ValueError:
        pass
    for m in re.finditer(r"```[A-Za-z0-9_-]*\s*\n(.*?)```", text, re.DOTALL):
        try:
            add(json.loads(m.group(1).strip()))
        except ValueError:
            pass
    decoder = json.JSONDecoder()
    pos = text.find("{")
    while pos != -1:
        try:
            value, end = decoder.raw_decode(text, pos)
            add(value)
            pos = text.find("{", end)
        except ValueError:
            pos = text.find("{", pos + 1)
    return found


def _first_valid(candidates: list, schema: dict, strict_copy_used: bool) -> tuple[dict | None, str | None]:
    """(object, None) for the first candidate that satisfies the original
    schema, else (None, the first candidate's validation error)."""
    error = None
    for cand in candidates:
        data = strip_added_nulls(cand, schema, schema) if strict_copy_used else cand
        try:
            jsonschema.validate(data, schema)
            return data, None
        except jsonschema.ValidationError as e:
            error = error or e.message[:400]
    return None, error or "no JSON object found in the reply"


# The provider -------------------------------------------------------------------------

class _Rejected(Exception):
    """The endpoint answered 400 or 422: it does not accept the request as built."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


class OpenAICompatible(Provider):
    name = "openai-compatible"
    reports_cost = False

    def __init__(self, config, capabilities_path=None, sleep=time.sleep):
        url_env = (config.get("provider.base_url_env") or "").strip()
        base = ((os.environ.get(url_env) if url_env else None) or config.get("provider.base_url") or "").strip()
        if not base:
            if url_env:
                raise ProviderError(f"provider.base_url_env names ${url_env}, which is not set (and provider.base_url "
                                    "is empty)", fatal=True)
            raise ProviderError("provider.kind = openai-compatible needs provider.base_url (or provider.base_url_env), "
                                "for example \"https://api.openai.com/v1\"", fatal=True)
        mode = config.get("provider.structured") or "auto"
        if mode not in MODES:
            raise ProviderError(f"provider.structured must be one of {', '.join(MODES)}, not {mode!r}", fatal=True)
        self.base_url = base.rstrip("/")
        self.endpoint = self.base_url if self.base_url.endswith("/chat/completions") \
            else self.base_url + "/chat/completions"
        self.mode = mode
        self.key_env = config.get("provider.api_key_env") or "OPENAI_API_KEY"
        self.api_key = os.environ.get(self.key_env) or ""
        self.extra_headers = {str(k): str(v) for k, v in (config.get("provider.extra_headers") or {}).items()}
        self.timeout = float(config.get("provider.timeout_s") or 600)
        self.retries = max(1, int(config.get("provider.retries") or 3))
        self.backoff = float(config.get("provider.retry_backoff_s", 2.0))
        self.max_tokens = int(config.get("provider.max_output_tokens") or DEFAULT_MAX_OUTPUT_TOKENS)
        self.send_effort = config.get("provider.send_effort", True) is not False
        self.stream_chat = config.get("provider.stream", True) is not False
        self.pricing = config.get("pricing") or {}
        self.capabilities_path = capabilities_path
        self._sleep = sleep
        self._memory: dict = {}
        self._lock = threading.Lock()
        self._secrets = [s for s in [self.api_key, *self.extra_headers.values()] if len(s) >= 6]

    # Errors and secrets ----------------------------------------------------------------
    def _redact(self, text: str) -> str:
        for secret in self._secrets:
            text = text.replace(secret, "[redacted]")
        text = scrub_url(text, self.base_url, self.endpoint)
        return re.sub(r"sk-[A-Za-z0-9_\-]{8,}", "sk-[redacted]", text)

    def _endpoint_id(self) -> str:
        """What may be shown of the endpoint: scheme, host, and port."""
        return public_endpoint(self.base_url)

    def version(self) -> str:
        return f"openai-compatible {public_endpoint(self.base_url).split('://', 1)[-1]}"

    def has_key(self) -> bool:
        return bool(self.api_key)

    def check_reachable(self) -> tuple[bool, str]:
        """Any HTTP answer from the base URL counts as reachable; the status
        is reported so a 401 or 404 is visible."""
        try:
            r = requests.get(self.base_url + "/models", headers=self._headers(), timeout=min(self.timeout, 15))
        except requests.RequestException as e:
            return False, self._redact(f"{self._endpoint_id()} is not reachable: {type(e).__name__}")
        return True, f"{self._endpoint_id()} answered HTTP {r.status_code}"

    # Capability memory -----------------------------------------------------------------
    def _caps_key(self, model: str) -> str:
        # The URL's hash tells two gateways on one host apart without storing its path.
        return f"{self._endpoint_id()}#{hashlib.sha256(self.base_url.encode()).hexdigest()[:10]}|{model}"

    def _read_caps(self) -> dict:
        if not self.capabilities_path:
            return self._memory
        try:
            with open(self.capabilities_path, encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def capabilities(self, model: str) -> dict:
        with self._lock:
            return dict(self._read_caps().get(self._caps_key(model)) or {})

    def _remember(self, model: str, **values) -> None:
        with self._lock:
            data = self._read_caps()
            entry = dict(data.get(self._caps_key(model)) or {})
            if all(entry.get(k) == v for k, v in values.items()):
                return
            entry.update(values)
            data[self._caps_key(model)] = entry
            if not self.capabilities_path:
                self._memory = data
                return
            try:
                os.makedirs(os.path.dirname(self.capabilities_path), exist_ok=True)
                tmp = f"{self.capabilities_path}.{os.getpid()}.tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2, sort_keys=True)
                os.replace(tmp, self.capabilities_path)
            except OSError:
                pass  # the memory is an optimization

    def reset_capabilities(self, model: str) -> None:
        """Forget what is remembered for a model, so the next call probes from the top."""
        with self._lock:
            data = self._read_caps()
            if data.pop(self._caps_key(model), None) is None:
                return
            if not self.capabilities_path:
                self._memory = data
                return
            try:
                with open(self.capabilities_path, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2, sort_keys=True)
            except OSError:
                pass

    def _limit(self, model: str, wanted: int | None = None) -> int:
        """The output-token limit for a call: the configured (or asked-for) value, held to the limit this
        endpoint was found to accept for this model."""
        value = wanted or self.max_tokens
        learned = self.capabilities(model).get("max_tokens")
        return min(value, int(learned)) if learned else value

    @staticmethod
    def _token_key(body: dict) -> str:
        return "max_completion_tokens" if "max_completion_tokens" in body else "max_tokens"

    def _shrink(self, body: dict, message: str) -> int | None:
        """After a 400 that complains about the output-token value: lowers it in `body` (to the limit
        the message states, else half) and returns the new value; None when the message is about
        something else."""
        key = self._token_key(body)
        if not names_token_limit(message, "max_tokens", "max_completion_tokens"):
            return None
        new = reduced_limit(message, int(body[key]))
        if new >= int(body[key]):
            return None
        body[key] = new
        return new

    # HTTP --------------------------------------------------------------------------------
    def _headers(self) -> dict:
        headers = {"Content-Type": "application/json", **self.extra_headers}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    def _error_message(self, resp) -> str:
        try:
            body = resp.json()
            err = body.get("error") if isinstance(body, dict) else None
            msg = err.get("message") if isinstance(err, dict) else (err if isinstance(err, str) else None)
            msg = msg or (body.get("message") if isinstance(body, dict) else None) or resp.text
        except ValueError:
            msg = resp.text
        return self._redact(str(msg or "")[:400].strip())

    @staticmethod
    def _retry_after(resp) -> float | None:
        value = resp.headers.get("retry-after")
        if not value:
            return None
        try:
            return max(0.0, float(value))
        except ValueError:
            pass
        try:
            return max(0.0, email.utils.parsedate_to_datetime(value).timestamp() - time.time())
        except (TypeError, ValueError):
            return None

    def _post(self, body: dict, attempts: list, stream: bool = False) -> tuple:
        """One request with retries for 429, 5xx, and network errors.
        Returns (JSON body, response headers), or (the open response,
        headers) when `stream` is set. Raises _Rejected for 400 and 422, and
        ProviderError for everything else."""
        last = "no attempt was made"
        for n in range(1, self.retries + 1):
            wait = None
            try:
                resp = requests.post(self.endpoint, headers=self._headers(), json=body, stream=stream,
                                     timeout=(min(self.timeout, 30), self.timeout))
            except requests.RequestException as e:
                last = self._redact(f"{type(e).__name__}: {e}")[:300]
                attempts.append({"attempt": len(attempts) + 1, "error": last})
            else:
                status = resp.status_code
                if status == 200 and stream:
                    return resp, {k.lower(): v for k, v in resp.headers.items()}
                if status == 200:
                    try:
                        return resp.json(), {k.lower(): v for k, v in resp.headers.items()}
                    except ValueError:
                        last = "the response is not JSON"
                        attempts.append({"attempt": len(attempts) + 1, "error": last})
                else:
                    last = f"HTTP {status}: {self._error_message(resp)}"
                    if status in (401, 403):
                        raise ProviderError(
                            f"the endpoint refused the credentials ({last}); check that ${self.key_env} holds a "
                            f"valid key for {self._endpoint_id()}", attempts + [{"error": last}], fatal=True)
                    if status in (400, 422):
                        raise _Rejected(status, self._error_message(resp))
                    attempts.append({"attempt": len(attempts) + 1, "error": last})
                    if status == 429 or status >= 500:
                        wait = self._retry_after(resp)
                    else:
                        raise ProviderError(last, attempts)
            if n < self.retries:
                delay = wait if wait is not None else self.backoff * 2 ** (n - 1)
                self._sleep(min(delay, MAX_WAIT_S))
        raise ProviderError(f"{last} (after {self.retries} attempts)", attempts)

    # Cost --------------------------------------------------------------------------------
    def _usage_of(self, resp: dict, headers: dict, model: str) -> Usage:
        u = resp.get("usage") or {}
        prompt = int(u.get("prompt_tokens") or 0)
        cached = int(((u.get("prompt_tokens_details") or {}).get("cached_tokens")) or 0)
        out = int(u.get("completion_tokens") or 0)
        cost, source = None, "unknown"
        p = self.pricing.get(model)
        if isinstance(p, dict) and "input" in p and "output" in p:
            cost = round((prompt * p["input"] + out * p["output"]) / 1_000_000, 6)
            source = "computed from [pricing]"
        elif headers.get(COST_HEADER) not in (None, ""):
            try:
                cost, source = float(headers[COST_HEADER]), f"{COST_HEADER} header"
            except ValueError:
                pass
        return Usage(input_tokens=max(prompt - cached, 0), output_tokens=out, cache_read_input_tokens=cached,
                     total_cost_usd=cost, session_id=resp.get("id"), model_usage={"cost_source": source},
                     provider=self.name)

    @staticmethod
    def _add(total: Usage | None, u: Usage) -> Usage:
        if total is None:
            return u
        total.input_tokens += u.input_tokens
        total.output_tokens += u.output_tokens
        total.cache_read_input_tokens += u.cache_read_input_tokens
        if u.total_cost_usd is not None:
            total.total_cost_usd = (total.total_cost_usd or 0.0) + u.total_cost_usd
        return total

    # Calls -------------------------------------------------------------------------------
    def _rungs(self, model: str, strict: dict | None) -> list[str]:
        if self.mode != "auto":
            return [self.mode]
        remembered = self.capabilities(model).get("structured")
        rungs = list(RUNGS[RUNGS.index(remembered):]) if remembered in RUNGS else list(RUNGS)
        if strict is None and "json_schema" in rungs:
            rungs.remove("json_schema")
        return rungs

    def _body(self, rung: str, system_prompt: str, user: str, schema: dict, strict: dict | None, model: str,
              effort: str | None, token_param: str) -> dict:
        body: dict = {"model": model, token_param: self._limit(model)}
        if effort:
            body["reasoning_effort"] = effort
        system = system_prompt
        if rung == "json_schema":
            body["response_format"] = {"type": "json_schema", "json_schema": {
                "name": "result", "strict": strict is not None, "schema": strict or clean_schema(schema)}}
        elif rung == "tool":
            body["tools"] = [{"type": "function", "function": {
                "name": TOOL, "description": "Return the result in exactly this structure.",
                "parameters": clean_schema(schema)}}]
            body["tool_choice"] = "auto"
            system += f"\n\nReturn your answer by calling the `{TOOL}` function exactly once, with the result as its arguments."
        else:
            system += ("\n\nReply with a single JSON object and nothing else. It must satisfy this JSON Schema:\n"
                       + json.dumps(clean_schema(schema)))
        body["messages"] = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        return body

    @staticmethod
    def _reply_text(resp: dict, rung: str) -> tuple[list, str]:
        """(candidate objects, the raw text of the reply)."""
        choice = (resp.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        raw = ""
        if rung == "tool":
            for call in message.get("tool_calls") or []:
                fn = call.get("function") or {}
                if fn.get("name") == TOOL or len(message["tool_calls"]) == 1:
                    raw = fn.get("arguments") or ""
                    break
        raw = raw or message.get("content") or ""
        if isinstance(raw, list):
            raw = "".join(part.get("text", "") for part in raw if isinstance(part, dict))
        return json_candidates(raw), raw

    def _attempt_rung(self, rung: str, system_prompt: str, user: str, schema: dict, strict: dict | None, model: str,
                      effort: str, attempts: list, total: list) -> dict:
        """Runs one rung, with the effort and token-parameter adjustments and
        one repair turn. Raises _Rejected when the endpoint does not accept
        this rung, and ProviderError for any other failure."""
        caps = self.capabilities(model)
        send = effort if (self.send_effort and effort and caps.get("effort") != "drop") else None
        token_param = caps.get("token_param") or "max_tokens"
        body = self._body(rung, system_prompt, user, schema, strict if rung == "json_schema" else None, model, send,
                          token_param)
        shrunk = None
        for _ in range(4):
            try:
                resp, headers = self._post(body, attempts)
                break
            except _Rejected as e:
                text = e.message.lower()
                if "reasoning_effort" in body and "reasoning_effort" in text:
                    del body["reasoning_effort"]
                    self._remember(model, effort="drop")
                    continue
                if token_param == "max_tokens" and "max_completion_tokens" in text:
                    body["max_completion_tokens"] = body.pop("max_tokens")
                    token_param = "max_completion_tokens"
                    self._remember(model, token_param=token_param)
                    continue
                if shrunk is None and (shrunk := self._shrink(body, e.message)) is not None:
                    continue    # once: the limit the endpoint stated, else half
                raise
        else:
            raise ProviderError("the endpoint kept rejecting the request after adjusting it", attempts)
        if shrunk is not None:
            self._remember(model, max_tokens=shrunk)    # it worked: keep it for this endpoint and model
        usage = self._usage_of(resp, headers, model)
        total[0] = self._add(total[0], usage)
        used_strict = rung == "json_schema" and strict is not None
        choice = (resp.get("choices") or [{}])[0]
        if choice.get("finish_reason") == "length":
            attempts.append({"attempt": len(attempts) + 1, "rung": rung, "error": "output cut off by max_tokens",
                             "total_cost_usd": usage.total_cost_usd})
            raise ProviderError(f"the reply was cut off at {body[self._token_key(body)]} tokens; raise provider.max_output_tokens",
                                attempts)
        candidates, raw = self._reply_text(resp, rung)
        parsed, error = _first_valid(candidates, schema, used_strict)
        if parsed is None:
            attempts.append({"attempt": len(attempts) + 1, "rung": rung, "error": f"invalid reply: {error}",
                             "total_cost_usd": usage.total_cost_usd})
            repair = dict(body)
            repair["messages"] = body["messages"] + [
                {"role": "assistant", "content": raw or "(no content)"},
                {"role": "user", "content": f"That reply did not match the required structure: {error}. "
                                            "Reply again with only the corrected JSON object."}]
            repair.pop("tools", None)
            repair.pop("tool_choice", None)
            try:
                resp, headers = self._post(repair, attempts)
            except _Rejected as e:
                raise ProviderError(f"the repair request was rejected: {e.message}", attempts)
            usage = self._usage_of(resp, headers, model)
            total[0] = self._add(total[0], usage)
            candidates, raw = self._reply_text(resp, "text")
            parsed, error = _first_valid(candidates, schema, used_strict)
            if parsed is None:
                attempts.append({"attempt": len(attempts) + 1, "rung": rung, "error": f"invalid after repair: {error}",
                                 "total_cost_usd": usage.total_cost_usd})
                raise ProviderError(f"the reply does not match the schema after one repair turn: {error}", attempts)
        return parsed

    def complete_structured(self, system_prompt, user_text, schema, model, effort, budget_usd, anchor):
        user = f"{anchor}\n\n{user_text}"
        strict = strictify(schema)
        attempts: list = []
        total: list = [None]
        rungs = self._rungs(model, strict)
        remembered = self.capabilities(model).get("structured")
        rejected = False
        started = time.time()
        for i, rung in enumerate(rungs):
            try:
                parsed = self._attempt_rung(rung, system_prompt, user, schema, strict, model, effort, attempts, total)
            except _Rejected as e:
                rejected = True
                attempts.append({"attempt": len(attempts) + 1, "rung": rung, "error": f"HTTP {e.status}: {e.message}"})
                if i + 1 < len(rungs):
                    continue
                raise ProviderError(f"the endpoint rejected the request in {rung} mode: {e.message}", attempts,
                                    usage=total[0])
            except ProviderError as e:
                # A reply that was cut off or invalid after repair was billed: carry what it cost.
                e.usage = e.usage or total[0]
                raise
            # A rung is remembered when the endpoint rejected a stronger one, or when
            # the top rung worked. A schema that merely cannot use strict mode skips
            # the top rung without saying anything about the endpoint.
            if self.mode == "auto" and (rejected or rung == "json_schema" or rung == remembered):
                self._remember(model, structured=rung)
            usage = total[0] or Usage(provider=self.name)
            usage.attempts = len(attempts) + 1
            usage.duration_ms = int((time.time() - started) * 1000)
            usage.model_usage = {**usage.model_usage, "structured": rung}
            return parsed, usage
        raise ProviderError("no structured-output mode is available for this schema", attempts, usage=total[0])

    # Chat (the Ask harness) -----------------------------------------------------------------
    supports_chat = True

    def tool_result_messages(self, results: list[ToolResult]) -> list[dict]:
        """One `tool` message per call, in the order the model made them; the
        wire has no way to put several results in one message."""
        return [{"role": "tool", "tool_call_id": r.call.id, "content": r.content} for r in results]

    def _chat_body(self, messages, tools, model, effort, system, max_tokens, caps: dict) -> dict:
        body: dict = {"model": model, caps.get("token_param") or "max_tokens": self._limit(model, max_tokens),
                      "messages": ([{"role": "system", "content": system}] if system else []) + list(messages)}
        if tools:
            body["tools"] = [{"type": "function", "function": {"name": t["name"], "description": t["description"],
                                                               "parameters": t["input_schema"]}} for t in tools]
            body["tool_choice"] = "auto"
        if self.send_effort and effort and caps.get("effort") != "drop":
            body["reasoning_effort"] = effort
        if self.stream_chat and caps.get("stream") != "off":
            body["stream"] = True
            body["stream_options"] = {"include_usage": True}
        return body

    def chat(self, messages, tools, model, effort, system=None, on_text=None, max_tokens=None) -> ChatTurn:
        caps = self.capabilities(model)
        body = self._chat_body(messages, tools, model, effort, system, max_tokens, caps)
        attempts: list = []
        shrunk = None
        for _ in range(7):
            try:
                resp, headers = self._post(body, attempts, stream=bool(body.get("stream")))
                break
            except _Rejected as e:
                text = e.message.lower()
                if "reasoning_effort" in body and "reasoning_effort" in text:
                    del body["reasoning_effort"]
                    self._remember(model, effort="drop")
                elif "max_tokens" in body and "max_completion_tokens" in text:
                    body["max_completion_tokens"] = body.pop("max_tokens")
                    self._remember(model, token_param="max_completion_tokens")
                elif shrunk is None and (shrunk := self._shrink(body, e.message)) is not None:
                    pass    # once: the limit the endpoint stated, else half
                elif "stream_options" in body and "stream_options" in text:
                    del body["stream_options"]
                elif body.get("stream") and "stream" in text:
                    body.pop("stream", None)
                    body.pop("stream_options", None)
                    self._remember(model, stream="off")
                elif "tool_choice" in body and "tool_choice" in text:
                    del body["tool_choice"]
                elif "tools" in body and ("tool" in text or "function" in text):
                    raise ProviderError(f"the endpoint rejected tools ({e.message}); Ask through the harness needs a "
                                        "model that supports tool calls", attempts, fatal=True)
                else:
                    raise ProviderError(f"the endpoint rejected the request: {e.message}", attempts)
        else:
            raise ProviderError("the endpoint kept rejecting the request after adjusting it", attempts)
        if shrunk is not None:
            self._remember(model, max_tokens=shrunk)
        if body.get("stream") and "event-stream" in (headers.get("content-type") or "").lower():
            data = self._read_stream(resp, on_text)
        else:
            data = resp.json() if body.get("stream") else resp
            data = self._read_plain(data, on_text)
        usage = self._usage_of({"usage": data["usage"], "id": data["id"]}, headers, model)
        return self._turn(data, usage)

    def _read_plain(self, resp: dict, on_text) -> dict:
        choice = (resp.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        content = message.get("content") or ""
        if isinstance(content, list):
            content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
        if content and on_text:
            on_text(content)
        calls = [{"id": c.get("id") or "", "name": (c.get("function") or {}).get("name") or "",
                  "arguments": (c.get("function") or {}).get("arguments") or ""} for c in message.get("tool_calls") or []]
        return {"text": content, "calls": calls, "finish": choice.get("finish_reason"), "refusal": message.get("refusal"),
                "usage": resp.get("usage") or {}, "id": resp.get("id")}

    def _read_stream(self, resp, on_text) -> dict:
        """Accumulates server-sent chat-completion chunks: text, tool calls
        by index, the finish reason, and the usage chunk."""
        text: list[str] = []
        calls: dict[int, dict] = {}
        out = {"finish": None, "refusal": None, "usage": {}, "id": None}
        try:
            for raw in resp.iter_lines():
                line = raw.decode("utf-8", errors="replace").strip() if isinstance(raw, bytes) else str(raw).strip()
                if not line.startswith("data:"):
                    continue
                payload = line[5:].strip()
                if payload == "[DONE]":
                    break
                try:
                    chunk = json.loads(payload)
                except ValueError:
                    continue
                if not isinstance(chunk, dict):
                    continue
                if chunk.get("error"):
                    err = chunk["error"]
                    msg = err.get("message") if isinstance(err, dict) else str(err)
                    raise ProviderError(f"the stream failed: {self._redact(str(msg))[:300]}")
                out["id"] = out["id"] or chunk.get("id")
                if chunk.get("usage"):
                    out["usage"] = chunk["usage"]
                for choice in chunk.get("choices") or []:
                    delta = choice.get("delta") or {}
                    piece = delta.get("content")
                    if piece:
                        text.append(piece)
                        if on_text:
                            on_text(piece)
                    if delta.get("refusal"):
                        out["refusal"] = (out["refusal"] or "") + delta["refusal"]
                    for tc in delta.get("tool_calls") or []:
                        slot = calls.setdefault(int(tc.get("index") or 0), {"id": "", "name": "", "arguments": ""})
                        fn = tc.get("function") or {}
                        slot["id"] = tc.get("id") or slot["id"]
                        slot["name"] = fn.get("name") or slot["name"]
                        slot["arguments"] += fn.get("arguments") or ""
                    if choice.get("finish_reason"):
                        out["finish"] = choice["finish_reason"]
        except requests.RequestException as e:
            raise ProviderError(self._redact(f"the stream broke: {type(e).__name__}: {e}")[:300])
        finally:
            resp.close()
        out["text"] = "".join(text)
        out["calls"] = [calls[i] for i in sorted(calls)]
        return out

    def _turn(self, data: dict, usage: Usage) -> ChatTurn:
        tool_calls, wire_calls = [], []
        for n, c in enumerate(data["calls"], 1):
            cid = c["id"] or f"call_{n}"
            arguments, error = None, None
            raw = c["arguments"] or "{}"
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    arguments = parsed
                else:
                    error = "the arguments were not a JSON object"
            except ValueError as e:
                error = f"the arguments were not valid JSON ({e})"
            tool_calls.append(ToolCall(cid, c["name"], arguments, error))
            # A malformed argument string is replayed as {}: endpoints that
            # translate the history to another wire reject text that is not JSON.
            wire_calls.append({"id": cid, "type": "function", "function": {
                "name": c["name"], "arguments": raw if arguments is not None else "{}"}})
        finish = data["finish"]
        if data.get("refusal") or finish == "content_filter":
            stop = "refusal"
        elif finish == "length":
            stop = "max_tokens"
        elif tool_calls:
            stop = "tool_use"
        elif finish is None and not data["text"]:
            raise ProviderError("the stream ended without any content or a finish reason")
        else:
            stop = "end"
        message: dict = {"role": "assistant", "content": data["text"] or (None if wire_calls else "")}
        if wire_calls:
            message["tool_calls"] = wire_calls
        usage.model_usage = {**usage.model_usage, "finish_reason": finish}
        return ChatTurn(text=data["text"], tool_calls=tool_calls, stop=stop, usage=usage, message=message)
