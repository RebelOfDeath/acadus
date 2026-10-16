"""A local stand-in for an OpenAI-compatible chat-completions endpoint, on the
standard library's HTTP server in a thread. Tests set flags to make it reject
`response_format`, reject tools, fence its JSON, answer invalid JSON first,
return 429 with Retry-After, or return 401, and read back every request it got.

It also scripts tool-calling conversations for the Ask harness. Set
`chat_turns` to a list with one entry per model turn:

    {"text": "...", "tool_calls": [{"name": "search", "arguments": {...}}], "finish": "stop"}

`arguments` may be a dict or a raw string (to send malformed JSON). A
request with `stream: true` is answered as server-sent events, with the text
and each call's arguments split across chunks and the usage in a last chunk;
`stream_mode` can be `reject` (400 naming `stream`), `reject_options` (400
naming `stream_options`), or `json` (ignores the flag and answers plain
JSON). `chat_usage` sets the (prompt, completion) tokens of each turn."""
from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class SSE(list):
    """A reply to send as server-sent events: one chunk object per entry."""


class FakeOpenAI:
    def __init__(self, answer=None, responder=None):
        self.answer = {"answer": "ok"} if answer is None else answer
        self.responder = responder          # responder(body) -> dict, overrides `answer`
        self.requests: list[dict] = []      # {"path", "headers", "body"}
        self.reject_response_format = False
        self.reject_tools = False
        self.reject_fields: set[str] = set()
        self.style = "plain"                # plain | fenced | prose
        self.invalid_first = 0              # replies with an invalid object before the valid one
        self.script: list[tuple[int, dict]] = []   # (status, headers) answered before anything else
        self.force_status: int | None = None
        self.echo_auth = False              # error bodies echo the Authorization header
        self.cost_header: str | None = None
        self.ignore_tools = False           # answers a tools request with plain text
        self.finish_reason = "stop"
        self.chat_turns: list | None = None  # scripted tool-calling turns (see the module docstring)
        self.stream_mode = "ok"              # ok | reject | reject_options | json
        self.chat_usage = (1000, 100)
        self._lock = threading.Lock()
        self._server: ThreadingHTTPServer | None = None

    # Lifecycle -------------------------------------------------------------------------
    def start(self) -> "FakeOpenAI":
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"data": []}')

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length) or b"{}")
                headers = {k.lower(): v for k, v in self.headers.items()}
                status, out, extra = fake.handle(self.path, headers, body)
                if isinstance(out, SSE):
                    self.send_response(status)
                    self.send_header("Content-Type", "text/event-stream")
                    self.end_headers()
                    try:
                        for chunk in out:
                            self.wfile.write(b"data: " + json.dumps(chunk, ensure_ascii=False).encode() + b"\n\n")
                            self.wfile.flush()
                        self.wfile.write(b"data: [DONE]\n\n")
                    except (BrokenPipeError, ConnectionResetError):
                        pass  # the client stopped reading, as the harness does at its time limit
                    return
                payload = json.dumps(out).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                for k, v in extra.items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(payload)

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self._server.serve_forever, daemon=True).start()
        return self

    def stop(self) -> None:
        if self._server:
            self._server.shutdown()
            self._server.server_close()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self._server.server_address[1]}/v1"

    # Behaviour -------------------------------------------------------------------------
    def _error(self, status: int, message: str, headers: dict, extra: dict | None = None):
        if self.echo_auth:
            message += f" (received {headers.get('authorization')})"
        return status, {"error": {"message": message, "type": "invalid_request_error"}}, extra or {}

    def handle(self, path: str, headers: dict, body: dict):
        with self._lock:
            self.requests.append({"path": path, "headers": headers, "body": body})
            n = len(self.requests)
            scripted = self.script.pop(0) if self.script else None
        if scripted:
            status, extra = scripted
            return self._error(status, f"scripted {status}", headers, extra)
        if self.force_status:
            return self._error(self.force_status, "Incorrect API key provided", headers)
        if self.chat_turns is not None:
            return self._chat(n, headers, body)
        if self.reject_response_format and "response_format" in body:
            return self._error(400, "Unsupported parameter: 'response_format' is not available for this model", headers)
        if self.reject_tools and "tools" in body:
            return self._error(400, "This model does not support tools", headers)
        for field in self.reject_fields:
            if field in body:
                return self._error(400, f"Unrecognized request argument supplied: {field}", headers)
        answer = self.responder(body) if self.responder else self.answer
        if self.invalid_first and n <= self.invalid_first:
            answer = {"answer": 3}
        text = json.dumps(answer)
        message: dict = {"role": "assistant", "content": text}
        if self.style == "fenced":
            message["content"] = f"```json\n{text}\n```"
        elif self.style == "prose":
            message["content"] = f"Here is the result you asked for:\n{text}\nLet me know if you need more."
        if "tools" in body and not self.ignore_tools and not (self.invalid_first and n <= self.invalid_first):
            message = {"role": "assistant", "content": None, "tool_calls": [
                {"id": "call_1", "type": "function", "function": {"name": body["tools"][0]["function"]["name"],
                                                                  "arguments": text}}]}
        extra = {"x-litellm-response-cost": self.cost_header} if self.cost_header else {}
        return 200, {"id": f"chatcmpl-{n}", "choices": [{"index": 0, "message": message, "finish_reason": self.finish_reason}],
                     "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "total_tokens": 1100}}, extra

    # Scripted conversations ------------------------------------------------------------
    def _chat(self, n: int, headers: dict, body: dict):
        for field in self.reject_fields:
            if field in body:
                return self._error(400, f"Unrecognized request argument supplied: {field}", headers)
        if body.get("stream") and self.stream_mode == "reject":
            return self._error(400, "Unsupported parameter: 'stream' is not supported for this model", headers)
        if body.get("stream_options") and self.stream_mode == "reject_options":
            return self._error(400, "Unknown parameter: 'stream_options'", headers)
        with self._lock:
            turn = self.chat_turns.pop(0) if self.chat_turns else None
        if turn is None:
            return self._error(500, "the scripted conversation has no turn left", headers)
        if callable(turn):
            turn = turn(body)
        text = turn.get("text") or ""
        calls = []
        for i, c in enumerate(turn.get("tool_calls") or []):
            args = c.get("arguments", {})
            calls.append({"id": c.get("id") or f"call_{n}_{i}", "name": c["name"],
                          "arguments": args if isinstance(args, str) else json.dumps(args, ensure_ascii=False)})
        finish = turn.get("finish") or ("tool_calls" if calls else "stop")
        usage = {"prompt_tokens": self.chat_usage[0], "completion_tokens": self.chat_usage[1],
                 "total_tokens": sum(self.chat_usage)}
        if body.get("stream") and self.stream_mode != "json":
            return 200, self._chunks(n, text, calls, finish, usage, bool(body.get("stream_options"))), {}
        message: dict = {"role": "assistant", "content": text or None}
        if calls:
            message["tool_calls"] = [{"id": c["id"], "type": "function", "function": {"name": c["name"], "arguments": c["arguments"]}}
                                     for c in calls]
        return 200, {"id": f"chatcmpl-{n}", "choices": [{"index": 0, "message": message, "finish_reason": finish}],
                     "usage": usage}, {}

    @staticmethod
    def _chunks(n: int, text: str, calls: list, finish: str, usage: dict, with_usage: bool) -> SSE:
        def chunk(delta=None, finish_reason=None):
            return {"id": f"chatcmpl-{n}", "choices": [{"index": 0, "delta": delta or {}, "finish_reason": finish_reason}]}

        out = SSE([chunk({"role": "assistant", "content": ""})])
        half = max(1, len(text) // 2)
        for piece in (text[:half], text[half:]):
            if piece:
                out.append(chunk({"content": piece}))
        for i, c in enumerate(calls):
            cut = max(1, len(c["arguments"]) // 2)
            out.append(chunk({"tool_calls": [{"index": i, "id": c["id"], "type": "function",
                                              "function": {"name": c["name"], "arguments": c["arguments"][:cut]}}]}))
            out.append(chunk({"tool_calls": [{"index": i, "function": {"arguments": c["arguments"][cut:]}}]}))
        out.append(chunk({}, finish))
        if with_usage:
            out.append({"id": f"chatcmpl-{n}", "choices": [], "usage": usage})
        return out
