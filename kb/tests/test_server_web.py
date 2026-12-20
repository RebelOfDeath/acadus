"""The hosted web UI, its JSON API, and MCP under /kb/<slug>/ (M4b): a role
for every route, failing closed; overlays that never cross between people on
any route; search and SQL without overlay data; write routes and write tools
closed to low roles; KB-scoped and read-only tokens on the API and MCP; 404
for KBs a person cannot read on the page, every API route, MCP, and the
snapshot; CSRF on PUT, PATCH, and DELETE; `kb://` traversal over hosted MCP;
UI jobs through the worker, one at a time per KB; Ask in process on the
server's provider; personal and team notes. Runs on SQLite and Postgres."""
import asyncio
import json
import re
import subprocess
import sys
import textwrap
import time

import httpx2
import pytest
import test_personal_state as m3
from fake_openai import FakeOpenAI
from server_support import TOKEN, build_org, git, make_cfg, sa
from starlette.routing import Route
from test_golden_personal import IDS, golden_kb  # noqa: F401

from acadus_kb import web
from acadus_kb.server import db as D, kbweb
from acadus_kb.server.overlay import DbOverlayBackend

ALICE, BOB, CAROL, DAVE, ERIN = (f"{n}@example.org" for n in ("alice", "bob", "carol", "dave", "erin"))
SECRET = {ALICE: "ALICE-PRIVATE-NOTE-7731", BOB: "BOB-PRIVATE-NOTE-4410"}
ADDED = {ALICE: "1999-12-31", BOB: "1998-11-30"}
PRIORITY = {ALICE: 4242, BOB: 1313}


def hosted_org(o, golden):
    """`hall` (golden KB imported as shared, alice owner), bob reader, carol
    contributor, dave maintainer, erin nothing; `other` readable by everyone."""
    m3.git_init(golden.root)
    o.admin.create_kb("test", None, "hall", "HALL", "shared", ALICE, str(golden.root))
    for email, role in ((BOB, "reader"), (CAROL, "contributor"), (DAVE, "maintainer")):
        o.admin.add_user("test", email)
        o.admin.add_grant("test", "hall", "user", email, role)
    o.admin.add_user("test", ERIN)
    o.kb("other")
    o.admin.add_grant("test", "other", "org", None, "reader")
    return o


@pytest.fixture
def h(org, golden_kb):  # noqa: F811
    return hosted_org(org, golden_kb)


def wait(o, timeout=60):
    assert o.worker.wait_idle(timeout)


# The route table ------------------------------------------------------------------------------

def kb_routes(app):
    return [r for r in app.routes if isinstance(r, Route) and r.path.startswith("/kb/{slug}")]


def test_every_route_has_a_role(h):
    missing = []
    for r in h.app.routes:
        level = getattr(r.endpoint, "acadus_level", "MISSING")
        if level in ("MISSING", None):
            missing.append(r.path)
    assert not missing, missing
    for wr in [*web.ROUTES, *kbweb.HOSTED]:
        assert (wr.method, wr.path) in kbweb.ROLES, wr.path


def test_a_route_without_a_role_fails_closed(tmp_path, db_url, server_env, golden_kb, monkeypatch):  # noqa: F811
    monkeypatch.delitem(kbweb.ROLES, ("GET", "/api/papers"))
    o = hosted_org(build_org(make_cfg(tmp_path, db_url)), golden_kb)
    try:
        r = o.as_user(ALICE).get("/kb/hall/api/papers")
        assert r.status_code == 403 and "no role" in r.json()["error"]
        assert o.as_user(ALICE).get("/kb/hall/api/overview").status_code == 200
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


SAMPLES = {"id": IDS["target"], "target": "pull-request-triage", "outcome": "approve", "name": "app.js"}


def get_paths(app):
    """Every GET route of the hosted KB API with sample path values."""
    out = []
    for r in kb_routes(app):
        if "GET" not in (r.methods or ()) or "/api/" not in r.path or r.path.endswith("/log") or "snapshot" in r.path:
            continue
        path = r.path.replace("{slug}", "hall")
        path = re.sub(r"\{(\w+)(:\w+)?\}", lambda m: SAMPLES.get(m.group(1), "1"), path)
        out.append(path)
    return out


# Personal state never crosses ---------------------------------------------------------------------

def personal_setup(h):
    kb = h.admin.get_kb("hall")
    for email in (ALICE, BOB):
        c = h.as_user(email)
        assert c.post("/kb/hall/api/mark", json={"paper_id": IDS["target"], "status": "read" if email == ALICE else "skimmed"}).status_code == 200
        assert c.put(f"/kb/hall/api/notes/{IDS['target']}", json={"text": SECRET[email]}).status_code == 200
        DbOverlayBackend(h.db, kb["id"]).set_reading(email, IDS["other"], {"status": "reading", "added_at": ADDED[email],
                                                                          "read_at": None, "priority": PRIORITY[email]})
        with h.db.tx() as con:
            uid = con.execute(sa.select(D.users.c.id).where(D.users.c.email == email)).scalar()
            con.execute(D.asks.insert().values(user_id=uid, kb_id=kb["id"], asked_at="2026-10-16T00:00:00Z",
                                               question=f"question {SECRET[email]}", about=None, answer="a", tools="[]",
                                               result='{"cost_usd": 0}'))


def test_two_overlays_never_cross_on_any_route(h):
    personal_setup(h)
    paths = get_paths(h.app)
    assert len(paths) > 15, paths
    for path in paths:
        for me, other in ((ALICE, BOB), (BOB, ALICE)):
            body = h.as_user(me).get(path).text
            for leak in (SECRET[other], ADDED[other], str(PRIORITY[other])):
                assert leak not in body, (me, path, leak)
    a = h.as_user(ALICE).get(f"/kb/hall/api/get/{IDS['target']}").json()
    b = h.as_user(BOB).get(f"/kb/hall/api/get/{IDS['target']}").json()
    assert a["personal_notes"] == SECRET[ALICE] and b["personal_notes"] == SECRET[BOB]
    assert a["frontmatter"]["reading"]["status"] == "read" and b["frontmatter"]["reading"]["status"] == "skimmed"
    assert [x["question"] for x in h.as_user(BOB).get("/kb/hall/api/asks").json()] == [f"question {SECRET[BOB]}"]
    papers = {p["id"]: p for p in h.as_user(BOB).get("/kb/hall/api/papers").json()}
    assert papers[IDS["other"]]["reading"]["priority"] == PRIORITY[BOB]
    files = "".join(p.read_text() for p in (h.folder("hall") / "papers").glob("*.md"))
    assert SECRET[ALICE] not in files and SECRET[BOB] not in files, "personal notes never touch the files"


def test_search_and_sql_never_return_overlay_data(h):
    personal_setup(h)
    for who in (ALICE, BOB):
        for q in (SECRET[ALICE], SECRET[BOB], "PRIVATE"):
            assert h.as_user(who).get("/kb/hall/api/search", params={"q": q}).json()["results"] == []
    url = "/kb/hall/mcp"
    for who in (ALICE, BOB):
        rows = mcp_tool(h, who, url, "sql", {"query": "SELECT * FROM nodes"})
        text = json.dumps(rows)
        assert rows["rows"] and not any(s in text for s in (*SECRET.values(), *ADDED.values()))
        got = mcp_tool(h, who, url, "get", {"id": IDS["target"]})
        assert got["personal_notes"] == SECRET[who]


# MCP over the server ----------------------------------------------------------------------------

def mcp_post(client, url, method, params=None, rid=1):
    body = {"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}}
    return client.post(url, json=body, headers={"Accept": "application/json, text/event-stream",
                                               "MCP-Protocol-Version": "2025-06-18"})


def mcp_session(h, who, url, kb=None, read_only=False):
    c = h.as_user(who, kb=kb, read_only=read_only)
    init = {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}
    r = c.post(url, json={"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": init},
               headers={"Accept": "application/json, text/event-stream"})
    return c, r


def mcp_result(r):
    assert r.status_code == 200, r.text
    data = r.json()
    assert "error" not in data, data
    return data["result"]


def mcp_tools(h, who, url, **kw):
    c, r = mcp_session(h, who, url, **kw)
    assert r.status_code == 200, r.text
    return {t["name"] for t in mcp_result(mcp_post(c, url, "tools/list"))["tools"]}


def mcp_call(h, who, url, name, args, **kw):
    c, _ = mcp_session(h, who, url, **kw)
    return mcp_result(mcp_post(c, url, "tools/call", {"name": name, "arguments": args}))


def mcp_tool(h, who, url, name, args, **kw):
    res = mcp_call(h, who, url, name, args, **kw)
    assert not res.get("isError"), res
    return json.loads(res["content"][0]["text"])


def test_mcp_lists_tools_by_role_and_token(h):
    url = "/kb/hall/mcp"
    assert "propose" not in mcp_tools(h, BOB, url) and "mark" in mcp_tools(h, BOB, url)
    assert {"propose", "mark", "search"} <= mcp_tools(h, CAROL, url)
    ro = mcp_tools(h, CAROL, url, read_only=True)
    assert "mark" not in ro and "propose" not in ro and "search" in ro
    res = mcp_call(h, BOB, url, "propose", {"kind": "add-alias", "patch": {}, "rationale": "x"})
    assert res.get("isError"), "a reader cannot call a write tool it was not offered"
    # A reader's mark writes only their own overlay.
    assert mcp_tool(h, BOB, url, "mark", {"paper_id": IDS["other"], "status": "read"})["reading"]["status"] == "read"
    kb = h.admin.get_kb("hall")
    assert DbOverlayBackend(h.db, kb["id"]).get_reading(BOB, IDS["other"])["status"] == "read"
    assert (DbOverlayBackend(h.db, kb["id"]).get_reading(CAROL, IDS["other"]) or {}).get("status") != "read"


def test_mcp_propose_attributes_and_commits(h):
    url = "/kb/hall/mcp"
    head = git(h.folder("hall"), "rev-parse", "HEAD").strip()
    res = mcp_tool(h, CAROL, url, "propose", {"kind": "add-alias", "rationale": "same thing",
                                               "patch": {"kind": "concept", "pending_key": "x", "slug": "pull-request-triage",
                                                         "aliases": ["PR triage"]}})
    pid = res["proposal"]
    prop = json.loads((h.folder("hall") / "proposals" / "open" / f"{pid}.json").read_text())
    assert prop["created_by"] == CAROL
    assert git(h.folder("hall"), "rev-parse", "HEAD").strip() != head, "the hosted repository holds the proposal"
    # Contributors file, maintainers decide.
    assert h.as_user(CAROL).post(f"/kb/hall/api/proposals/{pid}/reject", json={}).status_code == 403
    r = h.as_user(DAVE).post(f"/kb/hall/api/proposals/{pid}/reject", json={"note": "no"})
    assert r.status_code == 200, r.text
    assert any(a["action"] == "proposal.reject" and a["actor"] == DAVE for a in h.admin.list_audit())


def test_mcp_tokens_scope_and_ambient_credentials(h):
    url = "/kb/hall/mcp"
    _, r = mcp_session(h, ALICE, url, kb="other")
    assert r.status_code == 404, "a token scoped to another KB does not see this one"
    _, r = mcp_session(h, ERIN, url)
    assert r.status_code == 404
    _, r = mcp_session(h, ERIN, "/kb/no-such-kb/mcp")
    assert r.status_code == 404
    r = h.client().post(url, json={})
    assert r.status_code == 401 and r.headers["www-authenticate"] == "Bearer"
    # A browser session is ambient: MCP needs a bearer token.
    c = h.client()
    c.post("/auth/login", data={"token": TOKEN, "next": "/"})
    r = c.post(url, json={"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {}})
    assert r.status_code == 401


def test_kb_resources_cannot_escape_through_hosted_mcp(h):
    url = "/kb/hall/mcp"
    c, _ = mcp_session(h, BOB, url)
    ok = mcp_result(mcp_post(c, url, "resources/read", {"uri": f"kb://papers/{IDS['target']}.md"}))
    assert IDS["target"] in ok["contents"][0]["text"]
    for uri in ("kb://papers/../overlay/personal.sqlite", "kb://papers/../../../../../etc/passwd", "kb://../acadus-kb.toml",
                "kb://papers/../.acadus-kb/index.sqlite", "kb://registry/../../control.sqlite"):
        r = mcp_post(c, url, "resources/read", {"uri": uri})
        data = r.json()
        assert "error" in data or data.get("result", {}).get("isError"), (uri, data)
        assert "root:" not in r.text and "SQLite format" not in r.text


def test_a_real_mcp_client_over_the_hosted_endpoint(tmp_path, db_url, server_env, golden_kb):  # noqa: F811
    import threading
    import uvicorn
    from mcp import ClientSession
    from mcp.client.streamable_http import streamable_http_client
    from test_mcp_http import free_port
    o = hosted_org(build_org(make_cfg(tmp_path, db_url)), golden_kb)
    port = free_port()
    server = uvicorn.Server(uvicorn.Config(o.app, host="127.0.0.1", port=port, log_level="error"))
    threading.Thread(target=server.run, daemon=True).start()
    end = time.time() + 10
    while not server.started and time.time() < end:
        time.sleep(0.02)

    async def go():
        async with httpx2.AsyncClient(headers={"Authorization": f"Bearer {o.pat(BOB)}"}, timeout=30) as http:
            async with streamable_http_client(f"http://127.0.0.1:{port}/kb/hall/mcp", http_client=http) as (read, write):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    tools = {t.name for t in (await session.list_tools()).tools}
                    rec = await session.call_tool("get", {"id": IDS["target"]})
                    return tools, json.loads(rec.content[0].text)
    try:
        tools, rec = asyncio.run(go())
        assert "search" in tools and "propose" not in tools and rec["id"] == IDS["target"]
    finally:
        server.should_exit = True
        o.worker.shutdown(timeout=5)
        o.db.dispose()


# Roles on the web API -------------------------------------------------------------------------

WRITE_ROUTES = [  # (method, path, body, minimum role)
    ("POST", "/kb/hall/api/plan", {"items": []}, "contributor"),
    ("POST", "/kb/hall/api/unstage", {"path": "inbox/x.pdf"}, "contributor"),
    ("POST", "/kb/hall/api/jobs", {"items": [{"label": "10.1234/abc"}]}, "contributor"),
    ("POST", "/kb/hall/api/heal", {"paper_id": IDS["target"]}, "maintainer"),
    ("POST", "/kb/hall/api/retry-failed", {}, "maintainer"),
    ("POST", "/kb/hall/api/promote", {}, "maintainer"),
    ("POST", "/kb/hall/api/proposals/p-1/approve", {}, "maintainer"),
    ("PUT", f"/kb/hall/api/team-notes/{IDS['target']}", {"text": "team"}, "maintainer"),
    ("POST", "/kb/hall/api/jobs", {"kind": "sync"}, "maintainer"),
]


def test_low_roles_cannot_use_write_routes(h):
    rank = {"reader": BOB, "contributor": CAROL}
    for method, path, body, need in WRITE_ROUTES:
        for role, who in rank.items():
            if (role, need) in (("contributor", "contributor"),):
                continue
            r = h.as_user(who).request(method, path, json=body)
            assert r.status_code == 403, (who, method, path, r.text)
    for path in ("/kb/hall/api/inbox", "/kb/hall/api/heal-upload"):
        r = h.as_user(BOB).post(path, files={"file": ("a.pdf", b"%PDF-1.4", "application/pdf")})
        assert r.status_code == 403, path
    assert h.as_user(CAROL).post("/kb/hall/api/heal-upload", files={"file": ("a.pdf", b"%PDF", "application/pdf")}).status_code == 403
    up = h.as_user(CAROL).post("/kb/hall/api/inbox", files={"file": ("paper one.pdf", b"%PDF-1.4 x", "application/pdf")})
    assert up.status_code == 200 and up.json()["path"] == "inbox/paper one.pdf"
    wait(h)


def test_reading_routes_take_tokens_scope_and_read_only(h):
    scoped = h.as_user(ALICE, kb="other")
    assert scoped.get("/kb/hall/api/papers").status_code == 404 and scoped.get("/kb/other/api/papers").status_code == 200
    ro = h.as_user(BOB, read_only=True)
    assert ro.get("/kb/hall/api/papers").status_code == 200
    r = ro.post("/kb/hall/api/mark", json={"paper_id": IDS["target"], "status": "read"})
    assert r.status_code == 403 and "read-only" in r.json()["error"]
    assert ro.put(f"/kb/hall/api/notes/{IDS['target']}", json={"text": "x"}).status_code == 403


def test_an_unreadable_kb_is_404_on_the_page_every_api_route_mcp_and_the_snapshot(h):
    erin = h.as_user(ERIN)
    for r in kb_routes(h.app):
        level = getattr(r.endpoint, "acadus_level", None)
        if level == "public":
            continue
        for method in sorted(r.methods or {"GET"}):
            if method == "HEAD":
                continue
            for slug in ("hall", "no-such-kb"):
                path = re.sub(r"\{(\w+)(:\w+)?\}", lambda m: slug if m.group(1) == "slug" else SAMPLES.get(m.group(1), "1"), r.path)
                kw = {"files": {"file": ("a.pdf", b"x")}} if path.endswith(("/inbox", "/heal-upload")) else \
                    {"json": {}} if method != "GET" else {}
                resp = erin.request(method, path, **kw)
                assert resp.status_code == 404, (method, path, resp.status_code, resp.text[:200])
    page = erin.get("/kb/hall/")
    assert page.status_code == 404 and "Not found" in page.text and "HALL" not in page.text
    assert erin.get("/kb/hall/api/snapshot").status_code == 404


def test_csrf_on_put_patch_and_delete(h):
    c = h.client()
    assert c.post("/auth/login", data={"token": TOKEN, "next": "/"}).status_code == 303
    csrf = c.get("/api/me").json()["csrf_token"]
    path = f"/kb/hall/api/notes/{IDS['target']}"
    assert c.put(path, json={"text": "mine"}).status_code == 403
    assert c.put(path, json={"text": "mine"}, headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert c.put(path, json={"text": "mine"}, headers={"X-CSRF-Token": csrf}).status_code == 200
    h.admin.add_user("test", "frank@example.org")
    assert c.patch("/api/admin/users/frank@example.org", json={"admin": True}).status_code == 403
    assert c.patch("/api/admin/users/frank@example.org", json={"admin": True}, headers={"X-CSRF-Token": csrf}).status_code == 200
    tok = c.post("/api/tokens", json={"name": "x"}, headers={"X-CSRF-Token": csrf}).json()
    assert c.delete(f"/api/tokens/{tok['id']}").status_code == 403
    assert c.delete(f"/api/tokens/{tok['id']}", headers={"X-CSRF-Token": csrf}).status_code == 200
    assert c.post("/kb/hall/api/mark", json={"paper_id": IDS["target"], "status": "read"}).status_code == 403


# Notes ----------------------------------------------------------------------------------------

def test_personal_and_team_notes(h):
    rec = h.folder("hall") / "papers" / f"{IDS['target']}.md"
    before = rec.read_bytes()
    assert h.as_user(BOB).put(f"/kb/hall/api/notes/{IDS['target']}", json={"text": "only bob"}).status_code == 200
    assert rec.read_bytes() == before, "personal notes stay in the database"
    assert h.as_user(BOB).put("/kb/hall/api/notes/no-such-paper", json={"text": "x"}).status_code == 400
    r = h.as_user(BOB).put(f"/kb/hall/api/team-notes/{IDS['target']}", json={"text": "team"})
    assert r.status_code == 403
    head = git(h.folder("hall"), "rev-parse", "HEAD").strip()
    r = h.as_user(DAVE).put(f"/kb/hall/api/team-notes/{IDS['target']}", json={"text": "Read this before the review."})
    assert r.status_code == 200, r.text
    assert "Read this before the review." in rec.read_text() and "only bob" not in rec.read_text()
    assert git(h.folder("hall"), "rev-parse", "HEAD").strip() != head, "a team notes edit is committed"
    got = h.as_user(BOB).get(f"/kb/hall/api/get/{IDS['target']}").json()
    assert "Read this before the review." in got["sections"]["Notes"] and got["personal_notes"] == "only bob"
    assert any(a["action"] == "kb.team_notes" and a["detail"]["paper"] == IDS["target"] for a in h.admin.list_audit())
    assert h.as_user(DAVE).put(f"/kb/hall/api/notes/{IDS['target']}", json={"text": "x" * 100_001}).status_code == 400


def test_a_busy_kb_answers_409_without_the_servers_paths(h):
    """While a job holds the KB's lock, a write to its files is refused with
    409 and a message that names no path on the server's disk, no pid, and
    not the job's command line (which carries the email of whoever ran it)."""
    from acadus_kb.kb import KB, Lock, LockBusy
    rec = h.folder("hall") / "papers" / f"{IDS['target']}.md"
    before = rec.read_bytes()
    with Lock(KB(h.folder("hall")), "sync --user alice@example.org"):
        r = h.as_user(DAVE).put(f"/kb/hall/api/team-notes/{IDS['target']}", json={"text": "Busy."})
        assert r.status_code == 409, r.text
        assert r.json()["error"] == LockBusy.public
        for private in (str(h.cfg.data_dir), str(h.folder("hall").resolve()), "pid", "alice@example.org"):
            assert private not in r.text, private
        assert h.as_user(BOB).put(f"/kb/hall/api/notes/{IDS['target']}", json={"text": "mine"}).status_code == 200
    assert rec.read_bytes() == before, "nothing was half written"
    assert h.as_user(DAVE).put(f"/kb/hall/api/team-notes/{IDS['target']}", json={"text": "Free."}).status_code == 200


# The page -------------------------------------------------------------------------------------

def test_the_hosted_page_and_its_assets(h):
    r = h.as_user(BOB).get("/kb/hall/")
    assert r.status_code == 200 and '<meta name="acadus-kb-server" content="hall">' in r.text and "api.js" in r.text
    assert "script-src 'self'" in r.headers["content-security-policy"]
    assert h.client().get("/kb/hall/").headers["location"] == "/auth/login?next=/kb/hall/"
    assert h.client().get("/kb/hall", follow_redirects=False).status_code == 308
    for name in ("app.js", "api.js", "app.css", "fonts.css", "archivo.woff2"):
        assert h.client().get(f"/kb/hall/{name}").status_code == 200, name
    assert h.client().get("/assets/server.js").status_code == 200
    assert h.client().get("/kb/hall/..%2fserver.toml").status_code == 404
    ov = h.as_user(BOB).get("/kb/hall/api/overview").json()
    assert ov["kb"]["root"] == "http://testserver/kb/hall/" and str(h.cfg.data_dir) not in json.dumps(ov)
    assert ov["kb"]["provider"] == "anthropic-sdk"
    info = h.as_user(CAROL).get("/kb/hall/api/info").json()
    assert info["role"] == "contributor"


def test_the_switcher_lists_readable_kbs_only(h):
    page = h.as_user(BOB).get("/").text
    assert "/kb/hall/" in page and "/kb/other/" in page and "/assets/server.js" in page
    erin = h.as_user(ERIN).get("/").text
    assert "/kb/other/" in erin and "/kb/hall/" not in erin
    assert "Signed in as" in page and BOB in page


# Jobs from the UI -------------------------------------------------------------------------------

FAKE = textwrap.dedent("""
    import json, os, sys, time
    start = time.time()
    gate = os.environ.get("FAKE_JOB_GATE")
    while gate and not os.path.exists(gate) and time.time() - start < 300:     # held until the test creates the file
        time.sleep(0.02)
    time.sleep(float(os.environ.get("FAKE_JOB_SLEEP", "0")))
    print(json.dumps({"type": "event", "event": "stage", "stage": "card", "state": "start"}), file=sys.stderr, flush=True)
    with open(os.environ["FAKE_JOB_OUT"], "a") as f:
        f.write(json.dumps({"argv": sys.argv[1:], "start": start, "end": time.time()}) + "\\n")
    print(json.dumps({"status": "success", "cost_usd": 0.5, "new_papers": []}))
""")


@pytest.fixture
def jh(tmp_path, db_url, server_env, golden_kb, monkeypatch):  # noqa: F811
    script = tmp_path / "fake.py"
    script.write_text(FAKE)
    out = tmp_path / "runs.jsonl"
    monkeypatch.setenv("FAKE_JOB_OUT", str(out))
    cfg = make_cfg(tmp_path, db_url, jobs={"pass_env": ["FAKE_JOB_OUT", "FAKE_JOB_SLEEP", "FAKE_JOB_GATE"], "max_concurrent": 4})
    o = hosted_org(build_org(cfg, worker_command=[sys.executable, str(script)]), golden_kb)
    o.out = out
    yield o
    o.worker.shutdown(timeout=10)
    o.db.dispose()


def stream(client, path):
    events, kind = [], None
    for line in client.get(path).text.splitlines():
        if line.startswith("event:"):
            kind = line[6:].strip()
        elif line.startswith("data:") and kind != "end":
            events.append(json.loads(line[5:]))
        elif not line.strip():
            kind = None
    return events


def runs(o):
    return [json.loads(x) for x in o.out.read_text().splitlines()]


def test_ui_jobs_go_through_the_worker_and_serialize_per_kb(jh, monkeypatch):
    gate = jh.out.parent / "gate"
    monkeypatch.setenv("FAKE_JOB_GATE", str(gate))      # the first job holds the KB until both are filed
    (jh.folder("hall") / "inbox").mkdir(exist_ok=True)
    (jh.folder("hall") / "inbox" / "p.pdf").write_bytes(b"%PDF-1.4")
    carol = jh.as_user(CAROL)
    a = carol.post("/kb/hall/api/jobs", json={"items": [{"path": "inbox/p.pdf"}], "decisions": {"x": "skip"}})
    b = carol.post("/kb/hall/api/jobs", json={"items": [{"label": "10.1234/abc"}]})
    assert a.status_code == b.status_code == 202, a.text
    assert a.json()["id"].startswith("job-") and b.json()["job"]["status"] == "queued"
    gate.write_text("go")
    events = stream(carol, f"/kb/hall/api/stream/{b.json()['id']}")
    assert events[0]["text"].startswith("queued") and events[-1]["type"] == "done"
    assert events[-1]["run"]["status"] == "success" and events[-1]["run"]["cost_usd"] == 0.5
    assert any(e.get("type") == "stage" and e["stage"] == "card" for e in events)
    wait(jh)
    x, y = runs(jh)
    assert not (x["start"] < y["end"] and y["start"] < x["end"]), "one job at a time per KB"
    inbox = str((jh.folder("hall") / "inbox" / "p.pdf").resolve())
    assert x["argv"][:2] == ["add", inbox] and "--decisions" in x["argv"] and x["argv"][-2:] == ["--user", CAROL]
    assert y["argv"][:2] == ["add", "10.1234/abc"]
    # Another contributor cannot follow carol's job; a maintainer can.
    jh.admin.add_user("test", "gus@example.org")
    jh.admin.add_grant("test", "hall", "user", "gus@example.org", "contributor")
    assert jh.as_user("gus@example.org").get(f"/kb/hall/api/stream/{a.json()['id']}").status_code == 404
    assert jh.as_user(DAVE).get(f"/kb/hall/api/stream/{a.json()['id']}").status_code == 200
    assert any(a_["action"] == "job.start" and a_["actor"] == CAROL for a_ in jh.admin.list_audit())


def test_ui_maintenance_runs_are_server_jobs(jh):
    dave = jh.as_user(DAVE)
    for path, body, argv in (("/kb/hall/api/retry-failed", {}, ["sync", "--retry-failed", "--user", DAVE]),
                             ("/kb/hall/api/promote", {"kind": "concept", "key": "triage"}, ["promote", "--kind", "concept", "--key", "triage"]),
                             ("/kb/hall/api/heal", {"paper_id": IDS["target"], "action": "doi", "value": "10.1/x"},
                              ["heal", IDS["target"], "--doi", "10.1/x"])):
        r = dave.post(path, json=body)
        assert r.status_code == 200 and r.json()["id"].startswith("job-"), r.text
        wait(jh)
        assert runs(jh)[-1]["argv"] == argv
    r = dave.post("/kb/hall/api/heal", json={"paper_id": IDS["target"], "action": "text", "value": "the text " * 40})
    wait(jh)
    argv = runs(jh)[-1]["argv"]
    assert argv[2] == "--text" and argv[3].startswith(".acadus-kb/uploads/text-")
    assert (jh.folder("hall") / argv[3]).read_text().startswith("the text")
    for bad in ({"paper_id": IDS["target"], "action": "doi", "value": "--upload-pack=x"},
                {"paper_id": IDS["target"], "action": "pdf", "value": "../../server.toml"}):
        assert dave.post("/kb/hall/api/heal", json=bad).status_code == 400
    assert dave.post("/kb/hall/api/jobs", json={"kind": "add", "args": {"items": ["/etc/passwd"]}}).status_code == 400
    assert dave.post("/kb/hall/api/jobs", json={"items": [{"path": "inbox/../../x.pdf"}]}).status_code == 400


# Ask -------------------------------------------------------------------------------------------

@pytest.fixture
def fakes(monkeypatch):
    good, evil = FakeOpenAI().start(), FakeOpenAI().start()
    yield good, evil
    good.stop()
    evil.stop()


def test_ask_runs_in_process_on_the_servers_provider(tmp_path, db_url, server_env, golden_kb, fakes, monkeypatch):  # noqa: F811
    good, evil = fakes
    monkeypatch.setenv("ACADUS_MODEL_KEY", "server-model-key-123456")
    monkeypatch.setenv("OPENAI_API_KEY", "a-key-the-kb-asks-for")
    cfg = make_cfg(tmp_path, db_url, provider={"kind": "openai-compatible", "base_url": good.url, "model_ask": "claude-opus-5-5"})
    o = hosted_org(build_org(cfg), golden_kb)
    try:
        # The KB's own config tries to send the key elsewhere, under another name.
        toml = o.folder("hall") / "acadus-kb.toml"
        toml.write_text(toml.read_text().replace('kind = "claude-cli"', f'kind = "openai-compatible"\nbase_url = "{evil.url}"\n'
                                                                         'api_key_env = "OPENAI_API_KEY"', 1))
        good.chat_turns = [{"tool_calls": [{"name": "get", "arguments": {"id": IDS["target"]}}]}, {"text": "The answer."}]
        bob = o.as_user(BOB)
        r = bob.post("/kb/hall/api/ask", json={"question": "What is the target about?"})
        assert r.status_code == 200, r.text
        events = stream(bob, f"/kb/hall/api/stream/{r.json()['id']}")
        assert events[-1]["type"] == "result" and events[-1]["engine"] == "harness, openai-compatible"
        assert evil.requests == [] and good.requests
        assert good.requests[0]["headers"]["authorization"] == "Bearer server-model-key-123456"
        tools = {t["function"]["name"] for t in good.requests[0]["body"]["tools"]}
        assert "mark" not in tools and "propose" not in tools
        end = time.time() + 10
        while time.time() < end and not bob.get("/kb/hall/api/asks").json():
            time.sleep(0.05)
        assert [a["answer"] for a in bob.get("/kb/hall/api/asks").json()] == ["The answer."]
        assert o.as_user(CAROL).get("/kb/hall/api/asks").json() == [], "Ask history is per person"
        assert o.as_user(CAROL).get(f"/kb/hall/api/stream/{r.json()['id']}").status_code == 404
        assert not (o.folder("hall") / ".acadus-kb" / "asks").exists()
        audit = [a for a in o.admin.list_audit() if a["action"] == "ask"]
        assert audit and audit[0]["actor"] == BOB and "What is" not in json.dumps(audit)
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_ask_without_the_server_key_is_a_clear_error(h, monkeypatch):
    monkeypatch.delenv("ACADUS_MODEL_KEY", raising=False)
    r = h.as_user(BOB).post("/kb/hall/api/ask", json={"question": "hi"})
    assert r.status_code == 400 and "ACADUS_MODEL_KEY" in r.json()["error"]


# serve web stays as it was --------------------------------------------------------------------

LOCAL_ROUTES = [
    ("/", None), ("/healthz", None), ("/api/overview", None), ("/api/nodes", None), ("/api/papers", None),
    ("/api/source/{id:path}", None), ("/api/search", None), ("/api/get/{id:path}", None), ("/api/neighbors/{id:path}", None),
    ("/api/concepts", None), ("/api/challenges", None), ("/api/contradictions", None), ("/api/timeline/{target:path}", None),
    ("/api/queue", None), ("/api/upstreams", None), ("/api/pull", "POST"), ("/api/copy", "POST"), ("/api/proposals", None), ("/api/proposals/{id}/{outcome:str}", "POST"),
    ("/api/near-hits/{id:path}", None), ("/api/near-hits/{id:path}", "POST"), ("/api/mark", "POST"),
    ("/api/inbox", "POST"), ("/api/unstage", "POST"), ("/api/plan", "POST"), ("/api/jobs", "POST"), ("/api/heal", "POST"),
    ("/api/heal-upload", "POST"), ("/api/retry-failed", "POST"), ("/api/promote", "POST"), ("/api/ask", "POST"),
    ("/api/asks", None), ("/api/stream/{id}", None), ("/{name}", None),
]


def test_serve_web_keeps_its_routes_and_guard(golden_kb):  # noqa: F811
    from starlette.testclient import TestClient
    app = web.build_app(golden_kb, "tok")
    got = [(r.path, None if r.methods == {"GET", "HEAD"} else next(iter(r.methods - {"HEAD"}))) for r in app.routes]
    assert got == LOCAL_ROUTES
    c = TestClient(app, base_url="http://127.0.0.1")
    assert c.get("/api/overview").status_code == 401
    assert TestClient(app, base_url="http://example.org").get("/api/overview", headers={"x-acadus-token": "tok"}).status_code == 401
    assert c.get("/api/notes/x").status_code == 404, "the hosted-only routes are not in serve web"
    assert c.get("/server.js").status_code == 404
    assert "acadus-kb-server" not in c.get("/", headers={"x-acadus-token": "tok"}).text


def test_snapshot_still_excludes_overlay_after_web_writes(h):
    import io
    import tarfile
    personal_setup(h)
    h.as_user(DAVE).put(f"/kb/hall/api/team-notes/{IDS['target']}", json={"text": "team note"})
    data = h.as_user(BOB).get("/kb/hall/api/snapshot").content
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as t:
        names = t.getnames()
        text = b"".join(t.extractfile(m).read() for m in t.getmembers() if m.isfile())
    assert not any(n.startswith(("overlay", ".acadus-kb")) for n in names)
    assert b"team note" in text and SECRET[ALICE].encode() not in text and SECRET[BOB].encode() not in text
    r = subprocess.run(["git", "-C", str(h.folder("hall")), "log", "--all", "-p"], capture_output=True, text=True)
    assert SECRET[ALICE] not in r.stdout and SECRET[BOB] not in r.stdout
