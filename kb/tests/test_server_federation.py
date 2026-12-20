"""Federation on the org server (M4b with M6): a hosted KB whose upstream is
another KB on the same server reads it in place through
`kb.upstream_resolver`, with the acting person's role there; no mirror and
nothing to pull. Someone who cannot read the upstream gets the "not
available" path; someone who can sees its layer, keeps their own state on
its papers, and (as a contributor here) copies a paper as a server job.
Runs on SQLite and Postgres."""
import json
import sys
import textwrap

import pytest
import test_personal_state as m3
from server_support import build_org, make_cfg
from test_golden_personal import IDS, golden_kb  # noqa: F401
from test_server_web import mcp_call, mcp_tool, stream

from acadus_kb.kb import KB
from acadus_kb.server import hosting
from acadus_kb.server.overlay import DbOverlayBackend

ALICE, BOB, CAROL, DAVE = (f"{n}@example.org" for n in ("alice", "bob", "carol", "dave"))

FAKE = textwrap.dedent("""
    import json, os, sys
    with open(os.environ["FAKE_JOB_OUT"], "a") as f:
        f.write(json.dumps({"argv": sys.argv[1:], "upstreams": os.environ.get("ACADUS_SERVER_UPSTREAMS")}) + "\\n")
    print(json.dumps({"status": "success", "new_papers": []}))
""")


@pytest.fixture
def fed(tmp_path, db_url, server_env, golden_kb, monkeypatch):  # noqa: F811
    """`commons` (the golden papers, alice owner), `hall` subscribed to it.
    bob reads both, dave contributes to hall and reads commons, carol
    contributes to hall and cannot read commons."""
    script = tmp_path / "fake.py"
    script.write_text(FAKE)
    monkeypatch.setenv("FAKE_JOB_OUT", str(tmp_path / "jobs.jsonl"))
    o = build_org(make_cfg(tmp_path, db_url, jobs={"pass_env": ["FAKE_JOB_OUT"]}, server={"public_base_url": "https://kb.example.org"}), worker_command=[sys.executable, str(script)])
    m3.git_init(golden_kb.root)
    o.admin.create_kb("test", None, "commons", "Commons", "shared", ALICE, str(golden_kb.root))
    o.kb("hall", owner=ALICE)
    toml = o.folder("hall") / "acadus-kb.toml"
    toml.write_text(toml.read_text() + '\n[[upstreams]]\nname = "commons"\nurl = "https://kb.example.org/kb/commons"\n')
    for email, kb, role in ((BOB, "hall", "reader"), (BOB, "commons", "reader"), (DAVE, "hall", "contributor"),
                            (DAVE, "commons", "reader"), (CAROL, "hall", "contributor")):
        o.admin.add_user("test", email) if email not in [u["email"] for u in o.admin.list_users()] else None
        o.admin.add_grant("test", kb, "user", email, role)
    o.jobs_out = tmp_path / "jobs.jsonl"
    yield o
    o.worker.shutdown(timeout=10)
    o.db.dispose()


def test_the_resolver_follows_the_acting_persons_role(fed):
    from acadus_kb.upstreams import get_upstream
    row = fed.admin.get_kb("hall")
    up = get_upstream(hosting.open_kb(fed.cfg, fed.db, row), "commons")
    assert hosting.open_kb(fed.cfg, fed.db, row, user=BOB).upstream_resolver(up).root == fed.folder("commons")
    assert hosting.open_kb(fed.cfg, fed.db, row, user=CAROL).upstream_resolver(up) is None
    assert hosting.open_kb(fed.cfg, fed.db, row).upstream_resolver(up) is None, "no person, nothing resolves"
    commons = fed.admin.get_kb("commons")
    assert hosting.open_kb(fed.cfg, fed.db, row, user=BOB, kb_scope=row["id"]).upstream_resolver(up) is None, \
        "a token scoped to hall does not reach commons"
    assert hosting.open_kb(fed.cfg, fed.db, row, user=BOB, kb_scope=commons["id"]).upstream_resolver(up) is not None
    other = type(up)(name="x", url="https://elsewhere.example.net/kb/commons")
    assert hosting.open_kb(fed.cfg, fed.db, row, user=BOB).upstream_resolver(other) is None, "another server's KB"


def test_a_reader_of_the_upstream_sees_its_layer_and_others_do_not(fed):
    bob = fed.as_user(BOB).get("/kb/hall/api/papers", params={"layer": "commons"})
    assert bob.status_code == 200 and {p["id"] for p in bob.json()} >= {IDS["target"]}
    assert all(p["layer"] == "commons" for p in bob.json())
    r = fed.as_user(CAROL).get("/kb/hall/api/papers", params={"layer": "commons"})
    assert IDS["target"] not in r.text and (r.status_code == 400 and "not available" in r.json()["error"]
                                              or r.json() == [])
    r = fed.as_user(CAROL).get(f"/kb/hall/api/get/{IDS['target']}", params={"layer": "commons"})
    assert r.status_code == 400 and "not available" in r.json()["error"]
    ups = fed.as_user(BOB).get("/kb/hall/api/upstreams").json()["upstreams"]
    assert ups[0]["name"] == "commons" and ups[0]["hosted"] is True
    assert not (fed.folder("hall") / ".acadus-kb" / "upstreams").exists(), "no mirror on the server"
    # MCP: the same rule through the layer argument.
    assert mcp_tool(fed, BOB, "/kb/hall/mcp", "get", {"id": IDS["target"], "layer": "commons"})["id"] == IDS["target"]
    assert mcp_call(fed, CAROL, "/kb/hall/mcp", "get", {"id": IDS["target"], "layer": "commons"}).get("isError")


def test_an_upstream_someone_cannot_read_is_skipped_in_the_default_layers(fed):
    """carol reads hall but not commons. With no layer named (`all`), every
    view of hall works for her and leaves the commons layer out with a note;
    before, the first view that touched the layer failed as a whole."""
    carol = fed.as_user(CAROL)
    for path in ("/kb/hall/api/papers", "/kb/hall/api/queue", "/kb/hall/api/overview", "/kb/hall/api/challenges",
                 "/kb/hall/api/contradictions"):
        r = carol.get(path)
        assert r.status_code == 200, (path, r.text)
        assert IDS["target"] not in r.text, path
    res = carol.get("/kb/hall/api/search", params={"q": "review latency"}).json()
    assert all(row.get("layer") != "commons" for row in res["results"])
    assert "upstream commons is not available to you" in res.get("warnings", []), res
    assert mcp_tool(fed, CAROL, "/kb/hall/mcp", "search", {"query": "review latency"})["results"] == res["results"]
    bob = {r["layer"] for r in fed.as_user(BOB).get("/kb/hall/api/search", params={"q": "review latency"}).json()["results"]}
    assert "commons" in bob, "a reader of commons still gets its layer"


def test_state_on_upstream_papers_is_per_person_in_the_database(fed):
    r = fed.as_user(BOB).post("/kb/hall/api/mark", json={"paper_id": IDS["target"], "status": "read", "layer": "commons"})
    assert r.status_code == 200, r.text
    hall = fed.admin.get_kb("hall")
    assert DbOverlayBackend(fed.db, hall["id"]).get_reading(BOB, f"commons/{IDS['target']}")["status"] == "read"
    assert DbOverlayBackend(fed.db, hall["id"]).get_reading(DAVE, f"commons/{IDS['target']}") is None
    rows = {p["id"]: p for p in fed.as_user(DAVE).get("/kb/hall/api/papers", params={"layer": "commons"}).json()}
    assert rows[IDS["target"]]["reading"]["status"] != "read"
    assert not (fed.folder("hall") / "overlay").exists() and not (fed.folder("commons") / "overlay").exists()


def test_pull_is_a_no_op_that_reports_hosted(fed):
    r = fed.as_user(BOB).post("/kb/hall/api/pull", json={})
    assert r.status_code == 200
    events = stream(fed.as_user(BOB), f"/kb/hall/api/stream/{r.json()['id']}")
    assert events[-1]["type"] == "done" and events[-1]["run"]["summary"]["upstreams"][0]["status"] == "hosted"
    assert fed.as_user(CAROL).get(f"/kb/hall/api/stream/{r.json()['id']}").status_code == 404
    assert fed.worker.wait_idle(60) and not fed.jobs_out.exists(), "no job ran"


def test_copy_needs_contributor_here_and_reader_on_the_upstream(fed):
    ref = {"ref": f"commons:{IDS['target']}"}
    assert fed.as_user(BOB).post("/kb/hall/api/copy", json=ref).status_code == 403, "bob only reads hall"
    r = fed.as_user(CAROL).post("/kb/hall/api/copy", json=ref)
    assert r.status_code in (400, 404) and "not available" in r.json()["error"], "carol cannot read commons"
    r = fed.as_user(DAVE).post("/kb/hall/api/copy", json=ref)
    assert r.status_code == 200 and r.json()["id"].startswith("job-"), r.text
    assert fed.worker.wait_idle(30)
    run = json.loads(fed.jobs_out.read_text().splitlines()[-1])
    assert run["argv"] == ["copy", f"commons:{IDS['target']}", "--user", DAVE]
    assert json.loads(run["upstreams"]) == {"commons": {"root": str(fed.folder("commons")), "kb_id": fed.admin.get_kb("commons")["id"]}}
    plan = fed.as_user(DAVE).post("/kb/hall/api/copy", json={**ref, "plan": True})
    assert plan.status_code == 200 and plan.json()["upstream"] == "commons"


def test_jobrun_opens_only_the_upstreams_the_server_checked(fed, monkeypatch):
    from acadus_kb.server import jobrun
    from acadus_kb import upstreams
    hall = fed.admin.get_kb("hall")
    env, _ = fed.worker._env(hosting.open_kb(fed.cfg, fed.db, hall), hall)
    for k, v in env.items():
        if k.startswith("ACADUS_SERVER_"):
            monkeypatch.setenv(k, v)
    seen = {}

    def fake_cli(argv):
        k = KB(fed.folder("hall"))
        try:
            upstreams.layer_kb(k, "commons")
        except Exception as e:
            seen["without"] = str(e)
        return 0
    monkeypatch.setattr("acadus_kb.cli.main", fake_cli)
    assert jobrun.main(["validate"]) == 0
    assert "not available" in seen["without"]
    for k, v in env.items():
        if k.startswith("ACADUS_SERVER_"):
            monkeypatch.setenv(k, v)
    monkeypatch.setenv("ACADUS_SERVER_UPSTREAMS", json.dumps({"commons": {"root": str(fed.folder("commons")),
                                                                        "kb_id": fed.admin.get_kb("commons")["id"]}}))

    def fake_cli2(argv):
        seen["with"] = upstreams.layer_kb(KB(fed.folder("hall")), "commons").root
        return 0
    monkeypatch.setattr("acadus_kb.cli.main", fake_cli2)
    assert jobrun.main(["validate"]) == 0
    KB.backend_factory = None
    assert seen["with"] == fed.folder("commons")
