"""The hosted MCP endpoint builds its server once per (KB, role, user, token
scope) and reuses it until the KB's HEAD or index changes; the cache is bounded."""
import os

import pytest
from server_support import build_org, git, make_cfg
from test_golden_personal import IDS, golden_kb  # noqa: F401
from test_server_web import BOB, CAROL, DAVE, hosted_org, mcp_tool, mcp_tools

URL = "/kb/hall/mcp"
PROPOSAL = {"kind": "add-alias", "rationale": "same thing",
            "patch": {"kind": "concept", "pending_key": "x", "slug": "pull-request-triage", "aliases": ["PR triage"]}}


def cache_of(o):
    route = next(r for r in o.app.routes if getattr(r, "path", "") == "/kb/{slug}/mcp")
    return route.endpoint.cache


@pytest.fixture
def h(tmp_path, db_url, server_env, golden_kb):  # noqa: F811
    o = hosted_org(build_org(make_cfg(tmp_path, db_url, server={"mcp_cache_size": 2})), golden_kb)
    yield o
    o.worker.shutdown(timeout=5)
    o.db.dispose()


def test_a_second_request_does_not_rebuild_the_server(h):
    cache = cache_of(h)
    assert "search" in mcp_tools(h, BOB, URL)
    assert cache.builds == 1
    assert "search" in mcp_tools(h, BOB, URL)
    assert cache.builds == 1, "the same caller, role, and tools reuse the built server"
    res = mcp_tool(h, BOB, URL, "get", {"id": IDS["target"]})
    assert res and cache.builds == 1


def test_another_user_or_scope_gets_its_own_server(h):
    cache = cache_of(h)
    mcp_tools(h, BOB, URL)
    mcp_tools(h, CAROL, URL)
    assert cache.builds == 2
    mcp_tools(h, BOB, URL, read_only=True)
    assert cache.builds == 3, "a read-only token offers other tools, so it is another key"


def test_a_commit_invalidates_the_cached_server(h):
    cache = cache_of(h)
    mcp_tools(h, CAROL, URL)
    mcp_tools(h, CAROL, URL)
    assert cache.builds == 1
    head = git(h.folder("hall"), "rev-parse", "HEAD").strip()
    mcp_tool(h, CAROL, URL, "propose", PROPOSAL)      # files a proposal and commits it
    assert git(h.folder("hall"), "rev-parse", "HEAD").strip() != head
    builds = cache.builds
    mcp_tools(h, CAROL, URL)
    assert cache.builds == builds + 1, "HEAD moved, so the server is rebuilt"
    mcp_tools(h, CAROL, URL)
    assert cache.builds == builds + 1
    assert "propose" in mcp_tools(h, CAROL, URL)


def test_an_index_update_invalidates_the_cached_server(h):
    cache = cache_of(h)
    mcp_tools(h, BOB, URL)
    index = h.folder("hall") / ".acadus-kb" / "index.sqlite"
    index.parent.mkdir(parents=True, exist_ok=True)
    index.touch()
    mcp_tools(h, BOB, URL)
    builds = cache.builds
    os.utime(index, ns=(index.stat().st_atime_ns, index.stat().st_mtime_ns + 5_000_000_000))
    mcp_tools(h, BOB, URL)
    assert cache.builds == builds + 1


def test_the_cache_is_bounded(h):
    cache = cache_of(h)
    for who in (BOB, CAROL, DAVE):
        mcp_tools(h, who, URL)
    assert len(cache.items) == 2 and cache.builds == 3
    mcp_tools(h, BOB, URL)       # the oldest entry was dropped, so Bob's server is built again
    assert cache.builds == 4 and len(cache.items) == 2


def test_a_role_change_does_not_serve_the_old_servers_tools(h):
    assert "propose" not in mcp_tools(h, BOB, URL)
    h.admin.add_grant("test", "hall", "user", BOB, "contributor")
    assert "propose" in mcp_tools(h, BOB, URL)
