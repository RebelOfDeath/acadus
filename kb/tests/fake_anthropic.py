"""A stand-in for the `anthropic` package, as tests/test_optional.py uses for
structured calls, extended to script tool-calling conversations for the Ask
harness. Nothing here reaches a network.

    fake = install(monkeypatch, [turn(text("hi"))])
    ... AnthropicSDK(config).chat(...) ...
    fake.calls[0]["messages"]      # a copy of the history at the time of call 1

A turn is a list of content blocks (`thinking`, `text`, `tool_use`) plus a
stop reason. The client answers `messages.stream(...)` (a context manager
whose `text_stream` yields the text blocks in two pieces and whose
`get_final_message()` returns the message) and `messages.create(...)`. A turn
that is an exception instance is raised instead."""
from __future__ import annotations

import sys
import types
from types import SimpleNamespace


def thinking(body: str = "reasoning", signature: str = "sig-abc") -> SimpleNamespace:
    return SimpleNamespace(type="thinking", thinking=body, signature=signature)


def text(body: str) -> SimpleNamespace:
    return SimpleNamespace(type="text", text=body)


def tool_use(name: str, input, id: str = "toolu_1") -> SimpleNamespace:
    return SimpleNamespace(type="tool_use", id=id, name=name, input=input)


def turn(*blocks, stop: str | None = None, usage=(1_000, 100)):
    """A scripted reply. The stop reason defaults from the blocks."""
    kinds = {b.type for b in blocks}
    return SimpleNamespace(
        content=list(blocks), stop_reason=stop or ("tool_use" if "tool_use" in kinds else "end_turn"),
        usage=SimpleNamespace(input_tokens=usage[0], output_tokens=usage[1], cache_read_input_tokens=0,
                              cache_creation_input_tokens=0),
        id="msg_scripted")


class _Stream:
    def __init__(self, message):
        self.message = message

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    @property
    def text_stream(self):
        for b in self.message.content:
            if b.type == "text":
                half = max(1, len(b.text) // 2)
                for piece in (b.text[:half], b.text[half:]):
                    if piece:
                        yield piece

    def get_final_message(self):
        return self.message


class FakeClient:
    def __init__(self, turns: list, **ctor):
        self.turns = list(turns)
        self.module = None
        self.ctor = ctor                   # what the provider passed to anthropic.Anthropic(...)
        self.calls: list[dict] = []        # every request: params, with `messages` copied at call time
        self.streamed: list[bool] = []
        self.stream_enabled = True
        self.messages = SimpleNamespace(stream=self._stream, create=self._create)

    def _next(self, kind: str, params: dict):
        self.calls.append({**params, "messages": list(params["messages"])})
        self.streamed.append(kind == "stream")
        nxt = self.turns.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return nxt

    def _stream(self, **params):
        if not self.stream_enabled:
            self.calls.append({**params, "messages": list(params["messages"])})
            self.streamed.append(True)
            raise self.module.BadRequestError("streaming is not supported by this endpoint")
        return _Stream(self._next("stream", params))

    def _create(self, **params):
        return self._next("create", params)


def install(monkeypatch, turns: list, key: str = "sk-test", **env) -> FakeClient:
    """Puts a stand-in `anthropic` module in sys.modules whose client replays
    `turns`, and sets ANTHROPIC_API_KEY. Returns the client, so a test can
    read `calls` and `ctor` after the provider has built it."""
    client = FakeClient(turns)
    mod = types.ModuleType("anthropic")

    def make_client(**kw):
        client.ctor = kw
        return client

    mod.Anthropic = make_client
    mod.APIError = type("APIError", (Exception,), {})
    mod.AuthenticationError = type("AuthenticationError", (mod.APIError,), {})
    mod.BadRequestError = type("BadRequestError", (mod.APIError,), {})
    mod.__version__ = "fake"
    client.module = mod
    monkeypatch.setitem(sys.modules, "anthropic", mod)
    for name in ("ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"):
        monkeypatch.delenv(name, raising=False)   # a developer's own gateway settings must not leak into tests
    monkeypatch.setenv("ANTHROPIC_API_KEY", key)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    return client


# The Anthropic wire, for the real SDK -----------------------------------------------------------

class FakeAnthropicWire:
    """A local HTTP server speaking the Messages API, so the real `anthropic`
    SDK (installed with the `sdk` extra) can be pointed at it with `base_url`.
    `turns` is a list of dicts: {"blocks": [{"type": "thinking", "thinking":
    ..., "signature": ...} | {"type": "text", "text": ...} | {"type":
    "tool_use", "id": ..., "name": ..., "input": {...}}], "stop": "end_turn"}.
    A request with `stream: true` is answered as server-sent events, with
    text and tool input split across deltas."""

    def __init__(self, turns=None):
        import threading
        self.turns = list(turns or [])
        self.requests: list[dict] = []
        self._lock = threading.Lock()
        self._server = None

    def start(self):
        import json
        import threading
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                with fake._lock:
                    fake.requests.append({"path": self.path, "headers": {k.lower(): v for k, v in self.headers.items()},
                                          "body": body})
                    turn = fake.turns.pop(0)
                if body.get("stream"):
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.end_headers()
                    for name, data in fake._events(turn):
                        self.wfile.write(f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode())
                        self.wfile.flush()
                    return
                payload = json.dumps(fake._message(turn), ensure_ascii=False).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self._server.serve_forever, daemon=True).start()
        return self

    def stop(self):
        if self._server:
            self._server.shutdown()
            self._server.server_close()

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self._server.server_address[1]}"

    @staticmethod
    def _stop(turn):
        return turn.get("stop") or ("tool_use" if any(b["type"] == "tool_use" for b in turn["blocks"]) else "end_turn")

    def _message(self, turn, content=None):
        return {"id": "msg_wire", "type": "message", "role": "assistant", "model": "claude-opus-5-5",
                "content": turn["blocks"] if content is None else content, "stop_reason": self._stop(turn),
                "stop_sequence": None, "usage": {"input_tokens": 1000, "output_tokens": 100}}

    def _events(self, turn):
        import json
        empty = {"thinking": {"type": "thinking", "thinking": "", "signature": ""}, "text": {"type": "text", "text": ""}}
        yield "message_start", {"type": "message_start", "message": self._message(turn, content=[])}
        for i, b in enumerate(turn["blocks"]):
            start = ({"type": "tool_use", "id": b["id"], "name": b["name"], "input": {}} if b["type"] == "tool_use"
                     else empty[b["type"]])
            yield "content_block_start", {"type": "content_block_start", "index": i, "content_block": start}
            if b["type"] == "text":
                half = max(1, len(b["text"]) // 2)
                for piece in (b["text"][:half], b["text"][half:]):
                    yield "content_block_delta", {"type": "content_block_delta", "index": i,
                                                  "delta": {"type": "text_delta", "text": piece}}
            elif b["type"] == "thinking":
                yield "content_block_delta", {"type": "content_block_delta", "index": i,
                                              "delta": {"type": "thinking_delta", "thinking": b["thinking"]}}
                yield "content_block_delta", {"type": "content_block_delta", "index": i,
                                              "delta": {"type": "signature_delta", "signature": b["signature"]}}
            else:
                raw = json.dumps(b["input"], ensure_ascii=False)
                cut = max(1, len(raw) // 2)
                for piece in (raw[:cut], raw[cut:]):
                    yield "content_block_delta", {"type": "content_block_delta", "index": i,
                                                  "delta": {"type": "input_json_delta", "partial_json": piece}}
            yield "content_block_stop", {"type": "content_block_stop", "index": i}
        yield "message_delta", {"type": "message_delta", "delta": {"stop_reason": self._stop(turn), "stop_sequence": None},
                                "usage": {"output_tokens": 100}}
        yield "message_stop", {"type": "message_stop"}
