"""`serve mcp --http`: the MCP server over streamable HTTP behind the access
token, against a real uvicorn server on a free local port."""
import asyncio
import json
import socket
import threading
import time

import httpx2
import pytest
import uvicorn
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from test_golden_mcp import IDS

from acadus_kb.cli import main
from acadus_kb.mcp_server import TokenGate, http_app

TOKEN = "mcp-http-token-123"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def serve_http(golden_kb):
    servers = []

    def start(**kw):
        port = free_port()
        app = http_app(golden_kb, kw.pop("token", TOKEN), host="127.0.0.1", **kw)
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
        threading.Thread(target=server.run, daemon=True).start()
        end = time.time() + 10
        while not server.started and time.time() < end:
            time.sleep(0.02)
        assert server.started
        servers.append(server)
        return f"http://127.0.0.1:{port}/mcp"

    yield start
    for s in servers:
        s.should_exit = True


def session_call(url, headers, fn):
    async def go():
        async with httpx2.AsyncClient(headers=headers, timeout=30) as http:
            async with streamable_http_client(url, http_client=http) as (read, write):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    return await fn(session)
    return asyncio.run(go())


def test_a_client_with_the_token_lists_and_calls_tools_over_http(serve_http):
    url = serve_http()

    async def use(session):
        tools = {t.name for t in (await session.list_tools()).tools}
        result = await session.call_tool("get", {"id": IDS["target"]})
        return tools, json.loads(result.content[0].text)

    for headers in ({"Authorization": f"Bearer {TOKEN}"}, {"X-Acadus-Token": TOKEN}):
        tools, record = session_call(url, headers, use)
        assert {"search", "get", "mark", "propose"} <= tools and record["id"] == IDS["target"]


def test_requests_without_or_with_a_wrong_token_are_refused(serve_http):
    url = serve_http()
    body = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}}
    accept = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}
    for extra in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": TOKEN}, {"X-Acadus-Token": TOKEN[:-1]},
                  {"Authorization": "Bearer x"}, {"X-Acadus-Token": ""}):
        r = httpx2.post(url, json=body, headers={**accept, **extra})
        assert r.status_code == 401 and r.headers["www-authenticate"] == "Bearer", extra
        assert r.json() == {"error": "unauthorized"}
    assert httpx2.post(url, json=body, headers={**accept, "Authorization": f"Bearer {TOKEN}"}).status_code == 200
    assert httpx2.get(url).status_code == 401


def test_the_role_limits_the_tools_over_http(serve_http):
    url = serve_http(role="reader")

    async def names(session):
        return {t.name for t in (await session.list_tools()).tools}

    got = session_call(url, {"Authorization": f"Bearer {TOKEN}"}, names)
    assert "propose" not in got and "get" in got


def test_an_empty_token_is_refused_at_construction(golden_kb):
    from acadus_kb.kb import KBError
    with pytest.raises(KBError, match="needs an access token"):
        http_app(golden_kb, "")


def test_the_gate_lets_lifespan_through_and_only_guards_http():
    seen = []

    async def inner(scope, receive, send):
        seen.append(scope["type"])

    gate = TokenGate(inner, "t")
    asyncio.run(gate({"type": "lifespan"}, None, None))
    assert seen == ["lifespan"]


def test_http_belongs_to_serve_mcp(golden_kb, capsys):
    code = main(["--kb", str(golden_kb.root), "serve", "web", "--http"])
    assert code == 1 and "belongs to `serve mcp`" in capsys.readouterr().out


def test_the_command_serves_http_with_the_given_token(golden_kb):
    import subprocess
    import sys
    port = free_port()
    proc = subprocess.Popen([sys.executable, "-m", "acadus_kb", "--kb", str(golden_kb.root), "serve", "mcp", "--http",
                             "--port", str(port), "--token", TOKEN], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        end = time.time() + 20
        while time.time() < end:
            try:
                assert httpx2.get(f"http://127.0.0.1:{port}/mcp").status_code == 401
                break
            except httpx2.TransportError:
                time.sleep(0.1)
        else:
            raise AssertionError("the server did not start")

        async def names(session):
            return {t.name for t in (await session.list_tools()).tools}

        assert "search" in session_call(f"http://127.0.0.1:{port}/mcp", {"Authorization": f"Bearer {TOKEN}"}, names)
    finally:
        proc.terminate()
        proc.wait(timeout=10)
