"""What a hosted MCP tool call says when it fails. An error written for a
person (`KBError` and its subclasses) reaches the client with its message;
anything else stays `Error executing tool <name>`, with no path, trace, or
secret in the reply."""
import dataclasses
import functools
import json

from test_server_web import BOB, h, mcp_call  # noqa: F401, F811  (h is a fixture)

from acadus_kb import tools
from acadus_kb.kb import KBError, LockBusy

URL = "/kb/hall/mcp"


def error_text(res) -> str:
    assert res.get("isError"), res
    return " ".join(block.get("text", "") for block in res["content"])


def replace_handler(monkeypatch, name, raiser):
    """Swap one registry tool's handler for one that raises, keeping its signature."""
    original = tools.REGISTRY[name]
    failing = functools.wraps(original.handler)(lambda kb, ctx, **kw: raiser(kb))
    monkeypatch.setitem(tools.REGISTRY, name, dataclasses.replace(original, handler=failing))


def test_a_user_facing_error_reaches_the_client_with_its_message(h):  # noqa: F811
    text = error_text(mcp_call(h, BOB, URL, "get", {"id": "no-such-record"}))
    assert "no paper, concept, challenge, or claim with id 'no-such-record'" in text
    text = error_text(mcp_call(h, BOB, URL, "mark", {"paper_id": "no-such-paper", "status": "read"}))
    assert "no-such-paper" in text
    text = error_text(mcp_call(h, BOB, URL, "sql", {"query": "DELETE FROM nodes"}))
    assert "only SELECT" in text


def test_an_unexpected_exception_stays_generic(h, monkeypatch):  # noqa: F811
    secret = "sk-ant-SECRET-1234"

    def boom(kb):
        raise RuntimeError(f"cannot read {kb.root}/.env, key {secret}")

    replace_handler(monkeypatch, "search", boom)
    res = mcp_call(h, BOB, URL, "search", {"query": "trust"})
    text = error_text(res)
    assert text.strip() == "Error executing tool search"
    assert secret not in json.dumps(res) and str(h.folder("hall")) not in json.dumps(res) and "Traceback" not in json.dumps(res)


def test_a_lock_error_does_not_name_the_lock_file_the_pid_or_the_command(h, monkeypatch):  # noqa: F811
    def busy(kb):
        raise LockBusy(f"{kb.root}/.acadus-kb/lock is held by pid 4242 (acadus-kb sync --user alice@example.org)")

    replace_handler(monkeypatch, "search", busy)
    text = error_text(mcp_call(h, BOB, URL, "search", {"query": "trust"}))
    assert LockBusy.public in text
    assert "4242" not in text and "alice@example.org" not in text and str(h.folder("hall")) not in text


def test_the_knowledge_base_folder_is_scrubbed_from_a_user_facing_error(h, monkeypatch):  # noqa: F811
    def failing(kb):
        raise KBError(f"could not read {kb.root}/registry/concepts.json")

    replace_handler(monkeypatch, "search", failing)
    text = error_text(mcp_call(h, BOB, URL, "search", {"query": "trust"}))
    assert "could not read" in text and "registry/concepts.json" in text
    assert str(h.folder("hall")) not in text
