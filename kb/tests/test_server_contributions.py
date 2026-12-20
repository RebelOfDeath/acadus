"""Contributions on the org server (M8): `POST /kb/<slug>/api/contributions`
with a PAT, roles (a reader gets 403, a contributor files, a maintainer
decides), the server's own checks of the payload, the queue while a job holds
the KB (with the worker), a restart, a PDF, the Review page's preview, the
contributor's list, a hosted personal KB contributing to a shared one and
getting the mapping on its next pull, the audit log, the CLI over HTTP, and
the full leak audit. Runs on SQLite and Postgres."""
import io
import json
import shutil
import subprocess
import sys
import tarfile
import textwrap
import threading
import time

import pytest
from cachehelpers import paper_pdf
from contribscenario import ALICE, MAINT, SECRET_NOTE, build_hall, build_mine, leaks, pid_by_title
from helpers import assert_unchanged, tree_state
from server_support import build_org, git, make_cfg, sa
from test_server_web import stream

from acadus_kb.contribute import paper_payload
from acadus_kb.contributions import sanitize
from acadus_kb.kb import KB, Lock, Store
from acadus_kb.server import db as D, export

BOB, CAROL, ERIN = "bob@example.org", "carol@example.org", "erin@example.org"
BASE = "https://kb.example.org"


@pytest.fixture(scope="session")
def built(tmp_path_factory):
    """Built once per session (per xdist worker); `world` copies it for each test."""
    mp = pytest.MonkeyPatch()
    mp.delenv("ACADUS_USER", raising=False)
    base = tmp_path_factory.mktemp("srvcontrib")
    hall, mine = build_hall(base), build_mine(base)
    mp.undo()
    before = tree_state(base)
    yield hall, mine
    assert_unchanged(base, before)


@pytest.fixture
def world(built, tmp_path, db_url, server_env, monkeypatch):
    """`hall` (shared, maint maintainer, alice contributor, bob reader), a local
    personal `mine` for alice, and the org."""
    hall, mine = built
    shutil.copytree(hall.root, tmp_path / "src-hall", symlinks=True)
    shutil.copytree(mine.root, tmp_path / "mine", symlinks=True)
    script = tmp_path / "fake.py"
    script.write_text(FAKE)
    monkeypatch.setenv("FAKE_GATE", str(tmp_path / "gate"))
    o = build_org(make_cfg(tmp_path, db_url, jobs={"pass_env": ["FAKE_GATE"]}, server={"public_base_url": BASE}),
                  worker_command=[sys.executable, str(script)])
    o.admin.create_kb("test", None, "hall", "HALL", "shared", MAINT, str(tmp_path / "src-hall"))
    for email, role in ((ALICE, "contributor"), (BOB, "reader")):
        o.admin.add_user("test", email)
        o.admin.add_grant("test", "hall", "user", email, role)
    o.admin.add_user("test", ERIN)
    o.mine = KB(tmp_path / "mine")
    o.gate = tmp_path / "gate"
    yield o
    o.gate.write_text("go")
    o.worker.shutdown(timeout=10)
    o.db.dispose()


FAKE = textwrap.dedent("""
    import json, os, sys, time
    gate = os.environ["FAKE_GATE"]
    while not os.path.exists(gate):
        time.sleep(0.05)
    print(json.dumps({"status": "success", "new_papers": []}))
""")


def trust(o):
    return pid_by_title(o.mine, "Trust Calibration")


def payload(o, **kw):
    p, _ = paper_payload(o.mine, trust(o), **kw)
    return sanitize(p)


def rows(o):
    with o.db.read() as con:
        return [D.row_dict(r) for r in con.execute(sa.select(D.contributions).order_by(D.contributions.c.id))]


def open_props(o):
    return o.as_user(MAINT).get("/kb/hall/api/proposals").json()["open"]


def audit(o, prefix="contribution."):
    return [a for a in o.admin.list_audit(limit=500) if a["action"].startswith(prefix)]


# Roles and the API --------------------------------------------------------------------------

def test_roles_on_the_contributions_api(world):
    o = world
    body = payload(o)
    assert o.as_user(BOB).post("/kb/hall/api/contributions", json=body).status_code == 403, "a reader cannot contribute"
    assert o.as_user(BOB).get("/kb/hall/api/contributions").status_code == 403
    assert o.as_user(ERIN).post("/kb/hall/api/contributions", json=body).status_code == 404, "no role, no KB"
    assert o.as_user(ALICE, read_only=True).post("/kb/hall/api/contributions", json=body).status_code == 403
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", json=body)
    assert r.status_code == 201, r.text
    res = r.json()
    assert res["state"] == "open" and res["proposal"].startswith("20")
    assert o.as_user(ALICE).post(f"/kb/hall/api/proposals/{res['proposal']}/approve", json={}).status_code == 403, \
        "a contributor cannot approve"
    assert o.as_user(ALICE).get("/kb/hall/api/contributions", params={"all": 1}).status_code == 403
    everyone = o.as_user(MAINT).get("/kb/hall/api/contributions", params={"all": 1}).json()["contributions"]
    assert everyone[0]["contributor"] == ALICE
    r = o.as_user(MAINT).post(f"/kb/hall/api/proposals/{res['proposal']}/approve", json={})
    assert r.status_code == 200 and r.json()["outcome"] == "approved", r.text
    mine = o.as_user(ALICE).get("/kb/hall/api/contributions").json()["contributions"]
    assert [(m["status"], m["result"]) for m in mine] == [("approved", {"paper_id": trust(o)})] and "contributor" not in mine[0]
    fm, _ = Store(KB(o.folder("hall"))).doc(f"papers/{fm_rel(o)}")
    assert fm["contributed_by"] == ALICE
    assert git(o.folder("hall"), "status", "--porcelain").strip() == "", "the filing and the decision are committed"


def fm_rel(o):
    store = Store(KB(o.folder("hall")))
    return store.paper_rel(trust(o)).removeprefix("papers/")


def test_a_session_needs_csrf_and_a_token_does_not(world):
    o = world
    from server_support import TOKEN
    from starlette.testclient import TestClient
    c = TestClient(o.app, base_url="https://testserver", follow_redirects=False)
    assert c.post("/auth/login", data={"token": TOKEN, "next": "/"}).status_code == 303
    assert c.post("/kb/hall/api/contributions", json=payload(o)).status_code == 403, "an ambient session needs the CSRF token"
    assert o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o)).status_code == 201, "a PAT is CSRF exempt"


def test_the_server_refuses_personal_state_and_strangers_and_audits_only_ids(world):
    o = world
    good = payload(o)
    cases = []
    bad = json.loads(json.dumps(good))
    bad["paper"]["fields"]["reading"] = {"status": "read", "priority": 7}
    cases.append((bad, 400, "personal state"))
    bad = json.loads(json.dumps(good))
    bad["paper"]["card"]["claims"][0]["notes"] = SECRET_NOTE
    cases.append((bad, 400, "personal state"))
    bad = json.loads(json.dumps(good))
    bad["paper"]["card"]["summary"] = f"ok\n## Notes\n{SECRET_NOTE}"
    cases.append((bad, 400, "notes section"))
    bad = json.loads(json.dumps(good))
    bad["paper"]["fields"]["shoe_size"] = 44
    cases.append((bad, 400, "not a contribution"))
    bad = json.loads(json.dumps(good))
    bad["paper"]["paper_id"] = "../../../etc/passwd"
    cases.append((bad, 400, "not a contribution"))
    for body, status, words in cases:
        r = o.as_user(ALICE).post("/kb/hall/api/contributions", json=body)
        assert r.status_code == status and words in r.json()["error"], (r.status_code, r.text)
    big = b'{"format": 1, "kind": "paper", "pad": "' + b"x" * (1024 * 1024 + 10) + b'"}'
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", content=big, headers={"content-type": "application/json"})
    assert r.status_code == 413
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", content=b"<x/>", headers={"content-type": "text/xml"})
    assert r.status_code == 415
    assert rows(o) == [] and open_props(o) == []
    refused = audit(o)
    assert len(refused) == 5 and {a["action"] for a in refused} == {"contribution.refused"}
    assert all(set(a["detail"]) <= {"kind", "status"} for a in refused)
    assert SECRET_NOTE not in json.dumps(refused)


def test_the_same_paper_twice_and_a_rejected_one_again(world):
    o = world
    first = o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o)).json()
    again = o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o, team_notes=True))
    assert again.status_code == 200 and again.json()["status"] == "no-op" and again.json()["proposal"] == first["proposal"]
    r = o.as_user(MAINT).post(f"/kb/hall/api/proposals/{first['proposal']}/reject", json={"note": "not our topic"})
    assert r.status_code == 200
    same = o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o)).json()
    assert same["status"] == "no-op" and same["state"] == "rejected"
    mine = o.as_user(ALICE).get("/kb/hall/api/contributions").json()["contributions"]
    assert mine[0]["status"] == "rejected" and mine[0]["note"] == "not our topic"
    changed = o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o, team_notes=True))
    assert changed.status_code == 201
    actions = [a["action"] for a in audit(o)]
    assert actions.count("contribution.received") == 2 and "contribution.rejected" in actions


# Queued while the KB is busy ----------------------------------------------------------------

def test_a_contribution_during_a_job_is_queued_and_filed_when_it_ends(world):
    o = world
    job = o.as_user(MAINT).post("/kb/hall/api/jobs", json={"kind": "reindex"})
    assert job.status_code == 202
    end = time.time() + 10
    while time.time() < end and o.worker.get(job.json()["id"])["status"] != "running":
        time.sleep(0.05)
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o))
    assert r.status_code == 202 and r.json()["state"] == "queued" and r.json()["proposal"] is None, r.text
    assert open_props(o) == [], "nothing is written while the job holds the KB"
    assert rows(o)[0]["payload"] is not None
    o.gate.write_text("go")
    assert o.worker.wait_idle(30)
    end = time.time() + 10
    while time.time() < end and rows(o)[0]["status"] == "queued":
        time.sleep(0.05)
    row = rows(o)[0]
    assert row["status"] == "open" and row["proposal"] and row["payload"] is None, "filed, and the payload left the row"
    assert [p["id"] for p in open_props(o)] == [row["proposal"]]


def test_a_held_lock_queues_and_the_next_listing_files_it(world):
    o = world
    kb = KB(o.folder("hall"))
    with Lock(kb, "sync"):
        r = o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o))
        assert r.status_code == 202 and r.json()["state"] == "queued"
    listed = o.as_user(ALICE).get("/kb/hall/api/contributions").json()["contributions"]
    assert listed[0]["status"] == "open" and listed[0]["proposal"]


def test_a_queued_contribution_survives_a_restart(world):
    o = world
    kb = KB(o.folder("hall"))
    with Lock(kb, "sync"):
        assert o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o)).json()["state"] == "queued"
        o.worker.shutdown(timeout=5)
    again = build_org(o.cfg)
    try:
        assert rows(again)[0]["status"] == "open", "the new process files what it found queued"
        assert len(open_props(again)) == 1
    finally:
        again.worker.shutdown(timeout=5)


# With a PDF ---------------------------------------------------------------------------------

def test_a_contribution_with_its_pdf(world, tmp_path):
    o = world
    pdf = paper_pdf(tmp_path / "p", "a", arxiv="2401.00001v2")
    body = payload(o, pdf=str(pdf))
    files = {"payload": (None, json.dumps(body), "application/json"), "pdf": ("a.pdf", pdf.read_bytes(), "application/pdf")}
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", files=files)
    assert r.status_code == 201, r.text
    assert list((o.cfg.data_dir / "contributions").glob("*.pdf")) == [], "the PDF moved into the KB's cache"
    [p] = open_props(o)
    assert p["contribution"]["card"]["action"] == "reuse" and p["contribution"]["has_pdf"] is True
    r = o.as_user(MAINT).post(f"/kb/hall/api/proposals/{p['id']}/approve", json={})
    assert r.status_code == 200 and r.json()["applied"]["card"] == "reused", r.text
    files["pdf"] = ("a.pdf", b"%PDF-1.4 not the same file", "application/pdf")
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", files=files)
    assert r.status_code == 400 and "does not match" in r.json()["error"]
    r = o.as_user(ALICE).post("/kb/hall/api/contributions", files={"payload": (None, json.dumps(payload(o)), "application/json"),
                                                                   "pdf": ("a.pdf", pdf.read_bytes(), "application/pdf")})
    assert r.status_code == 400


# The Review page ----------------------------------------------------------------------------

def test_the_review_page_shows_contributor_record_quotes_and_the_card_cost(world):
    o = world
    prompt = o.folder("hall") / "prompts" / "card.md"
    prompt.write_text(prompt.read_text() + "\nAn edited prompt.\n")
    o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o))
    [p] = open_props(o)
    c = p["contribution"]
    assert c["contributor"] == ALICE and c["kind"] == "paper" and c["existing"] is None
    assert c["card"]["action"] == "pay" and c["card"]["estimate_usd"] > 0
    assert c["claims"][0]["evidence"].startswith("Developers over-relied") and c["concepts"] == ["Calibrated trust"]
    assert p["patch"]["fields"]["title"] == "Trust Calibration in Code Assistants"


# A hosted personal KB -----------------------------------------------------------------------

@pytest.fixture
def hosted(world, tmp_path):
    o = world
    src = tmp_path / "alice-src"
    shutil.copytree(o.mine.root, src, symlinks=True)
    o.admin.create_kb("test", None, "u-alice", "Alice", "personal", ALICE, str(src))
    toml = o.folder("u-alice") / "acadus-kb.toml"
    toml.write_text(toml.read_text() + f'\n[[upstreams]]\nname = "hall"\nurl = "{BASE}/kb/hall"\n')
    o.admin.create_kb("test", None, "u-carol", "Carol", "personal", CAROL, str(src))
    toml = o.folder("u-carol") / "acadus-kb.toml"
    toml.write_text(toml.read_text() + f'\n[[upstreams]]\nname = "hall"\nurl = "{BASE}/kb/hall"\n')
    for slug in ("u-alice", "u-carol"):
        git(o.folder(slug), "commit", "-qam", "subscribe to hall")
    return o


def test_a_hosted_personal_kb_contributes_to_a_shared_kb_its_owner_contributes_to(hosted):
    o = hosted
    pid = trust(o)
    plan = o.as_user(ALICE).post("/kb/u-alice/api/contribute", json={"kind": "paper", "id": pid, "to": "hall", "plan": True})
    assert plan.status_code == 200 and leaks(plan.text) == [] and plan.json()["plan"]["team_notes"] is None
    r = o.as_user(ALICE).post("/kb/u-alice/api/contribute", json={"kind": "paper", "id": pid, "to": "hall"})
    assert r.status_code == 200 and r.json()["state"] == "open", r.text
    assert rows(o)[0]["source_kb_id"] == o.admin.get_kb("u-alice")["id"]
    r = o.as_user(CAROL).post("/kb/u-carol/api/contribute", json={"kind": "paper", "id": pid, "to": "hall"})
    assert r.status_code == 404, "carol cannot read hall, so it does not exist for her"
    o.admin.add_grant("test", "hall", "user", CAROL, "reader")
    r = o.as_user(CAROL).post("/kb/u-carol/api/contribute", json={"kind": "paper", "id": pid, "to": "hall"})
    assert r.status_code == 403 and "contributor" in r.json()["error"]
    scoped = o.as_user(ALICE, kb="u-alice")
    r = scoped.post("/kb/u-alice/api/contribute", json={"kind": "paper", "id": pid, "to": "hall"})
    assert r.status_code == 404, "a token scoped to u-alice does not reach hall"
    assert o.as_user(BOB).post("/kb/u-alice/api/contribute", json={"kind": "paper", "id": pid, "to": "hall"}).status_code == 404


def test_an_accepted_concept_is_mapped_on_the_hosted_kbs_next_pull(hosted):
    o = hosted
    r = o.as_user(ALICE).post("/kb/u-alice/api/contribute", json={"kind": "concept", "id": "calibrated-trust", "to": "hall"})
    assert r.status_code == 200, r.text
    pid = r.json()["proposal"]
    r = o.as_user(MAINT).post(f"/kb/hall/api/proposals/{pid}/approve", json={})
    assert r.status_code == 200, r.text
    slug = r.json()["applied"]["slug"]
    pull = o.as_user(ALICE).post("/kb/u-alice/api/pull", json={})
    events = stream(o.as_user(ALICE), f"/kb/u-alice/api/stream/{pull.json()['id']}")
    mapped = events[-1]["run"]["summary"]["contributions"]
    assert mapped[0]["status"] == "mapped" and mapped[0]["object_id"] == slug, mapped
    row = json.loads((o.folder("u-alice") / "registry" / "mappings" / "hall.json").read_text())[0]
    assert row["mapping_justification"] == "semapv:ManualMappingCuration" and row["author_id"] == ALICE
    assert git(o.folder("u-alice"), "status", "--porcelain").strip() == ""
    cfm = (o.folder("hall") / "concepts" / f"{slug}.md").read_text()
    assert f"contributed_by: {ALICE}" in cfm


# The CLI over HTTP, and the full leak audit -------------------------------------------------

def serve(o):
    import uvicorn
    from test_mcp_http import free_port
    port = free_port()
    server = uvicorn.Server(uvicorn.Config(o.app, host="127.0.0.1", port=port, log_level="error"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    end = time.time() + 10
    while not server.started and time.time() < end:
        time.sleep(0.02)
    server.thread = thread
    return server, port


def run_cli(*argv, env=None):
    import os
    r = subprocess.run([sys.executable, "-m", "acadus_kb", "-q", *argv], capture_output=True, text=True,
                       env={**os.environ, **(env or {})})
    return json.loads(r.stdout.strip().splitlines()[-1])


def everything_in_db(o) -> str:
    out = []
    with o.db.read() as con:
        for table in D.metadata.sorted_tables:
            for row in con.execute(sa.select(table)):
                out.append(json.dumps(dict(row._mapping), default=str, ensure_ascii=False))
    return "\n".join(out)


def git_everything(root) -> str:
    log = git(root, "log", "-p", "--all", "--format=%H %an %ae %s%n%b")
    objects = git(root, "rev-list", "--objects", "--all")
    shas = "\n".join(line.split(" ")[0] for line in objects.splitlines()) + "\n"
    blobs = subprocess.run(["git", "-C", str(root), "cat-file", "--batch"], input=shas.encode(), capture_output=True).stdout
    return log + "\n" + blobs.decode("utf-8", "replace")


def everything_in(root) -> str:
    return "\n".join(p.read_bytes().decode("utf-8", "replace") for p in sorted(root.rglob("*")) if p.is_file())


def test_full_leak_audit_contribution_without_team_notes(world, tmp_path):
    """alice's KB has her notes and reading state on the paper she contributes
    (without --team-notes). Neither appears anywhere on the server: every
    table of the control-plane DB, the shared KB's folder, its git history,
    the snapshot, the git export, the audit log, and the job logs."""
    o = world
    pid = trust(o)
    mine_text = (o.mine.root / Store(o.mine).paper_rel(pid)).read_text()
    assert SECRET_NOTE in mine_text and len(leaks(mine_text)) == 5, "her state is in her own KB"
    o.gate.write_text("go")
    server, port = serve(o)
    try:
        toml = o.mine.root / "acadus-kb.toml"
        toml.write_text(toml.read_text() + f'\n[[upstreams]]\nname = "hall"\nurl = "http://127.0.0.1:{port}/kb/hall"\n'
                                           'token_env = "HALL_PAT"\n')
        env = {"HALL_PAT": o.pat(ALICE)}
        plan = run_cli("--kb", str(o.mine.root), "contribute", "paper", pid, "--to", "hall", "--plan", env=env)
        assert plan["status"] == "success" and leaks(json.dumps(plan)) == []
        sent = run_cli("--kb", str(o.mine.root), "contribute", "paper", pid, "--to", "hall", env=env)
        assert sent["status"] == "success" and sent["state"] == "open", sent
        listed = run_cli("--kb", str(o.mine.root), "contributions", env=env)
        assert listed["contributions"][0]["status"] == "open"
        bad = run_cli("--kb", str(o.mine.root), "contribute", "paper", pid, "--to", "hall", env={"HALL_PAT": "acadus_pat_wrong"})
        assert bad["status"] == "failure" and "did not accept the token" in bad["reason"]
        r = o.as_user(MAINT).post(f"/kb/hall/api/proposals/{sent['proposal']}/approve", json={})
        assert r.status_code == 200, r.text
        o.worker.command = [sys.executable, "-m", "acadus_kb.server.jobrun"]     # real jobs, for real job logs
        for kind in ("reindex", "validate"):
            assert o.as_user(MAINT).post("/kb/hall/api/jobs", json={"kind": kind}).status_code == 202
        assert o.worker.wait_idle(60)
        logs = [o.worker.log(j) for j in (o.worker.get(i) for i in (1, 2))]
        assert all(log.startswith("$ acadus-kb") and '"status"' in log for log in logs), logs
        remote = tmp_path / "export.git"
        subprocess.run(["git", "init", "-q", "--bare", str(remote)], check=True)
        assert export.push(o.cfg, o.folder("hall"), f"file://{remote}", None)["status"] == "pushed"
        snap = o.as_user(BOB).get("/kb/hall/api/snapshot")
        assert snap.status_code == 200
        with tarfile.open(fileobj=io.BytesIO(snap.content), mode="r:gz") as tar:
            snapshot = "\n".join(tar.extractfile(m).read().decode("utf-8", "replace") for m in tar if m.isfile())
        audit_api = o.root().get("/api/admin/audit", params={"limit": 1000}).text
        places = {
            "database": everything_in_db(o),
            "shared folder": everything_in(o.folder("hall")),
            "git history": git_everything(o.folder("hall")),
            "snapshot": snapshot,
            "export": git_everything(remote),
            "audit log": audit_api,
            "job logs": everything_in(o.cfg.jobs_dir),
            "data dir": everything_in(o.cfg.data_dir),
        }
        assert pid in places["snapshot"] and "contributed_by: alice@example.org" in places["export"], "the paper did arrive"
    finally:
        server.should_exit = True     # the app's shutdown stops the worker, so it comes last
        server.thread.join(15)
    for where, text in places.items():
        assert leaks(text) == [], (where, leaks(text))


# The ledger -------------------------------------------------------------------------------------

def test_approving_a_contributed_card_is_a_ledger_reuse_with_the_contributor_as_producer(world):
    o = world
    assert o.as_user(ALICE).post("/kb/hall/api/contributions", json=payload(o)).status_code == 201
    [p] = open_props(o)
    r = o.as_user(MAINT).post(f"/kb/hall/api/proposals/{p['id']}/approve", json={})
    assert r.status_code == 200 and r.json()["applied"]["card"] in ("contributed", "reused"), r.text
    saving = r.json()["applied"]["saving_usd"]
    assert saving > 0
    with o.db.read() as con:
        ledger_rows = [D.row_dict(x) for x in con.execute(sa.select(D.ledger))]
    [row] = ledger_rows
    assert (row["event"], row["kb_slug"], row["user"], row["producer"]) == ("reused", "hall", MAINT, ALICE)
    assert row["saving_usd"] == pytest.approx(saving) and row["paper_id"] == r.json()["applied"]["paper_id"]
    # The approver's KB shows the saving, and grouping by producer credits the contributor.
    by_kb = o.as_user(MAINT).get("/api/ledger", params={"by": "kb"}).json()
    assert by_kb["rows"][0]["key"] == "hall" and by_kb["rows"][0]["cards_reused"] == 1
    assert by_kb["rows"][0]["saved_usd"] == pytest.approx(saving, abs=1e-4)
    by_producer = o.as_user(MAINT).get("/api/ledger", params={"by": "producer"}).json()
    assert [(x["key"], x["cards_reused"]) for x in by_producer["rows"]] == [(ALICE, 1)]
