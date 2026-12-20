"""Hosted KBs and the server's paper cache: server-run jobs use it with no setting, publish as the
person who started the job, credit the ledger, and two teams reuse each other's cards through their own
registries. The web side of near hits (the plan, the Source panel's choice) runs through the real routes."""
import json
import sys
import textwrap
from pathlib import Path

import pytest
from cachehelpers import EXTRA, DEF, card_calls, paper_pdf, provider
from server_support import build_org, git, make_cfg, sa

from acadus_kb import papercache as pc
from acadus_kb.kb import KB, Store
from acadus_kb.server import db as D, hosting, jobrun
from acadus_kb.server.cachestore import CacheStore

ALICE, BOB, CAROL, DAVE = "alice@example.org", "bob@example.org", "carol@example.org", "dave@example.org"
TESTS = str(Path(__file__).parent)

WRAPPER = textwrap.dedent("""
    import os, sys
    sys.path.insert(0, {tests!r})
    from cachehelpers import provider
    import acadus_kb.providers as P
    prov = provider()
    P.get_provider = lambda kb: prov
    from acadus_kb.server import jobrun
    code = jobrun.main(sys.argv[1:])
    with open(os.environ["CALLS_OUT"], "a") as f:
        f.write(str(sum(1 for c in prov.calls if c["stage"] == "card")) + "\\n")
    sys.exit(code)
""")


@pytest.fixture
def hc(tmp_path, db_url, server_env, monkeypatch):
    script = tmp_path / "wrapper.py"
    script.write_text(WRAPPER.format(tests=TESTS))
    out = tmp_path / "calls.txt"
    monkeypatch.setenv("CALLS_OUT", str(out))
    o = build_org(make_cfg(tmp_path, db_url, jobs={"pass_env": ["CALLS_OUT"], "max_concurrent": 4}),
                  worker_command=[sys.executable, str(script)])
    o.calls_out = out
    o.mp = monkeypatch
    for slug, owner in (("hall", ALICE), ("ml4se", CAROL)):
        o.kb(slug, owner=owner)
        cfg = o.folder(slug) / "acadus-kb.toml"
        cfg.write_text(cfg.read_text() + "\n[network]\noffline = true\n")
        (o.folder(slug) / "inbox").mkdir(exist_ok=True)
    o.admin.add_user("test", BOB)
    o.admin.add_grant("test", "hall", "user", BOB, "reader")
    yield o
    o.worker.shutdown(timeout=10)
    o.db.dispose()


def run_job(o, slug, actor, *argv, prov=None, capsys=None):
    """What the worker does for a job, in this process: `jobrun` on the hosted KB for `actor`, with the scripted model."""
    row = o.admin.get_kb(slug)
    prov = prov or provider()
    for k, v in {"ACADUS_SERVER_KB_ID": str(row["id"]), "ACADUS_SERVER_KB_ROOT": str(o.folder(slug)),
                 "ACADUS_SERVER_DB_URL": o.cfg.db_url(), "ACADUS_SERVER_ACTOR": actor, "ACADUS_SERVER_KB_SLUG": slug}.items():
        o.mp.setenv(k, v)
    o.mp.setattr("acadus_kb.providers.get_provider", lambda kb: prov)
    try:
        code = jobrun.main(["-q", *argv])
    finally:
        KB.backend_factory = None
    assert code == 0
    return prov


def cache_rows(o):
    with o.db.read() as con:
        return [dict(r._mapping) for r in con.execute(sa.select(D.cache_entries))]


def ledger_rows(o):
    with o.db.read() as con:
        return [dict(r._mapping) for r in con.execute(sa.select(D.ledger).order_by(D.ledger.c.id))]


def only_paper(o, slug):
    papers = [(fm["paper_id"], fm) for _, fm, _ in Store(KB(o.folder(slug))).papers()]
    assert len(papers) == 1
    return papers[0]


def card_stage(o, slug):
    return only_paper(o, slug)[1]["extraction"]["stages"]["card"]


def sync(o, slug, actor, **kw):
    return run_job(o, slug, actor, "sync", "--offline", "--user", actor, **kw)


# Jobs publish as the person who started them ------------------------------------------------------

def test_a_server_run_job_publishes_as_its_actor_and_another_team_reuses_the_card(hc, tmp_path):
    paper_pdf(hc.folder("hall") / "inbox", "p")
    p1 = sync(hc, "hall", ALICE)
    assert card_calls(p1) == 1
    [row] = cache_rows(hc)
    assert row["producer"] == ALICE and row["cost_usd"] == 0.01 and row["card_version"].startswith("card-")
    assert [(r["user"], r["kb_slug"], r["event"], r["cost_usd"]) for r in ledger_rows(hc)] == [(ALICE, "hall", "paid", 0.01)]

    # Another team, another registry: it already has a concept the card's candidate resolves to.
    from acadus_kb.resolve import Vocabulary, write_new_records
    from acadus_kb.validate import Validator
    kb = KB(hc.folder("ml4se"))
    store = Store(kb)
    vocab = Vocabulary(store, kb.config)
    vocab._create("concept", "Reliance calibration", ["Trust calibration"], DEF, {"parents": [], "related": []}, root=True)
    vocab.save()
    write_new_records(store, vocab)
    assert store.commit(Validator(kb))["status"] == "success"
    paper_pdf(hc.folder("ml4se") / "inbox", "p")
    p2 = sync(hc, "ml4se", CAROL)
    assert card_calls(p2) == 0, "the second team pays nothing"
    st = card_stage(hc, "ml4se")
    assert st["reused"]["kind"] == "exact" and st["reused"]["from"] == ALICE and st["reused"]["saving_usd"] == 0.01
    assert len(cache_rows(hc)) == 1
    assert [c["slug"] for c in only_paper(hc, "ml4se")[1]["concepts"]] == ["reliance-calibration"]
    assert only_paper(hc, "hall")[1]["concepts"] == [], "hall has no such concept: its candidate waits in pending"
    assert Store(KB(hc.folder("hall"))).registry("concept") == []
    reused = [r for r in ledger_rows(hc) if r["event"] == "reused"]
    assert [(r["user"], r["kb_slug"], r["saving_usd"]) for r in reused] == [(CAROL, "ml4se", 0.01)]

    # Who sees what.
    alice = hc.as_user(ALICE).get("/api/ledger", params={"by": "kb"}).json()
    assert alice["scope"] == "maintained" and [r["key"] for r in alice["rows"]] == ["hall"]
    assert alice["rows"][0]["cards_paid"] == 1 and alice["rows"][0]["cards_reused"] == 0
    carol = hc.as_user(CAROL).get("/api/ledger", params={"by": "kb"}).json()
    assert [(r["key"], r["cards_paid"], r["cards_reused"], r["saved_usd"]) for r in carol["rows"]] == [("ml4se", 0, 1, 0.01)]
    assert hc.as_user(BOB).get("/api/ledger").json()["rows"] == []
    both = hc.root().get("/api/ledger", params={"by": "kb"}).json()
    assert sorted(r["key"] for r in both["rows"]) == ["hall", "ml4se"] and both["total"]["saved_usd"] == 0.01


def test_a_hosted_kbs_own_cache_settings_cannot_point_the_server_elsewhere(hc, tmp_path):
    cfg = hc.folder("hall") / "acadus-kb.toml"
    elsewhere = tmp_path / "elsewhere"
    cfg.write_text(cfg.read_text() + f'\n[cache]\nbackend = "folder"\npath = "{elsewhere}"\n')
    kb = hosting.open_kb(hc.cfg, hc.db, hc.admin.get_kb("hall"), user=ALICE)
    session = pc.CacheSession(kb)
    assert session.backend.name == "hosted" and not session.warnings
    paper_pdf(hc.folder("hall") / "inbox", "p")
    sync(hc, "hall", ALICE)
    assert not elsewhere.exists() and len(cache_rows(hc)) == 1


def test_publish_false_keeps_a_teams_cards_off_the_server_but_the_ledger_still_counts_them(hc):
    cfg = hc.folder("hall") / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[cache]\npublish = false\n")
    paper_pdf(hc.folder("hall") / "inbox", "p")
    p = sync(hc, "hall", ALICE)
    assert card_calls(p) == 1 and cache_rows(hc) == []
    assert [(r["event"], r["kb_slug"]) for r in ledger_rows(hc)] == [("paid", "hall")]


def test_a_hosted_kb_outside_the_server_has_no_hosted_cache(tmp_path):
    from acadus_kb.init import init
    init(tmp_path / "k", name="k")
    kb = KB(tmp_path / "k")
    kb.config.set("cache.backend", "hosted")
    session = pc.CacheSession(kb)
    assert not session.enabled and "hosted" in session.warnings[0]


# The Source panel ------------------------------------------------------------------------------

def v1_in_ml4se(hc):
    paper_pdf(hc.folder("ml4se") / "inbox", "p")
    sync(hc, "ml4se", CAROL)
    assert len(cache_rows(hc)) == 1


def v2_in_hall(hc, **pdf):
    paper_pdf(hc.folder("hall") / "inbox", "p", arxiv="2401.00001v2", **{"extra": EXTRA, **pdf})
    return sync(hc, "hall", ALICE)


def test_the_source_panel_lists_the_hit_and_choosing_reuse_approves_the_proposal(hc):
    v1_in_ml4se(hc)
    p = v2_in_hall(hc)
    assert card_calls(p) == 0, "under the default policy the paper waits for a person"
    pid, fm = only_paper(hc, "hall")
    assert "card" not in fm["extraction"]["stages"]
    reader = hc.as_user(BOB)
    got = reader.get(f"/kb/hall/api/near-hits/{pid}")
    assert got.status_code == 200
    body = got.json()
    [hit] = body["hits"]
    assert hit["relation"] == "arxiv-version" and hit["versions"] == {"cached": "v1", "local": "v2"}
    assert hit["quotes_found"] == hit["quotes_total"] == 3 and hit["cached"]["producer"] == CAROL and hit["proposal"]
    assert body["policy"] == "ask" and [pr["id"] for pr in body["proposals"]] == [hit["proposal"]]
    assert not {"card", "claims", "summary"} & set(hit), "no card content in the hit, only facts about it"
    # A reader sees it and may not choose.
    assert reader.post(f"/kb/hall/api/near-hits/{pid}", json={"key": hit["key"], "choice": "reuse"}).status_code == 403
    alice = hc.as_user(ALICE)
    assert alice.post(f"/kb/hall/api/near-hits/{pid}", json={"key": hit["key"], "choice": "maybe"}).status_code == 400
    assert alice.post(f"/kb/hall/api/near-hits/{pid}", json={"key": "0" * 64, "choice": "reuse"}).status_code == 400
    r = alice.post(f"/kb/hall/api/near-hits/{pid}", json={"key": hit["key"], "choice": "reuse"})
    assert r.status_code == 200 and r.json()["outcome"] == "approved", r.text
    st = card_stage(hc, "hall")
    assert st["reused"]["kind"] == "near" and st["reused"]["from"] == CAROL and st["reused"]["approved"] == hit["proposal"]
    assert any(a["action"] == "proposal.near-hit" and a["actor"] == ALICE for a in hc.admin.list_audit())
    assert "cached card for" in git(hc.folder("hall"), "log", "-1", "--format=%s")
    credited = [r for r in ledger_rows(hc) if r["event"] == "reused"]
    assert [(r["user"], r["kb_slug"], r["saving_usd"]) for r in credited] == [(ALICE, "hall", 0.01)]
    again = alice.post(f"/kb/hall/api/near-hits/{pid}", json={"key": hit["key"], "choice": "reuse"})
    assert again.status_code == 200 and again.json()["already_decided"] is True


@pytest.mark.parametrize("choice,note", [("fresh", "card it fresh"), ("different", "a different paper")])
def test_declining_a_card_files_and_rejects_the_proposal_and_the_next_sync_cards_the_paper(hc, choice, note):
    v1_in_ml4se(hc)
    v2_in_hall(hc)
    pid, _ = only_paper(hc, "hall")
    alice = hc.as_user(ALICE)
    [hit] = alice.get(f"/kb/hall/api/near-hits/{pid}").json()["hits"]
    r = alice.post(f"/kb/hall/api/near-hits/{pid}", json={"key": hit["key"], "choice": choice})
    assert r.status_code == 200 and r.json()["outcome"] == "rejected", r.text
    resolved = (hc.folder("hall") / "proposals" / "resolved").glob("*reuse-card*.json")
    [data] = [json.loads(p.read_text()) for p in resolved]
    assert data["decision"]["outcome"] == "rejected" and data["decision"]["note"] == note
    assert not list((hc.folder("hall") / "proposals" / "open").glob("*.json"))
    seen = alice.get(f"/kb/hall/api/near-hits/{pid}").json()["hits"][0]
    assert seen["outcome"] == "rejected"
    refused = alice.post(f"/kb/hall/api/near-hits/{pid}", json={"key": hit["key"], "choice": "reuse"})
    assert refused.status_code == 400 and "declined" in refused.json()["error"]
    p = sync(hc, "hall", ALICE)
    assert card_calls(p) == 1 and "reused" not in card_stage(hc, "hall")
    assert len(cache_rows(hc)) == 2 and {r["producer"] for r in cache_rows(hc)} == {CAROL, ALICE}


def test_a_choice_before_the_sync_has_filed_anything_files_the_proposal_itself(hc):
    """The sync would have filed it; choosing first must leave the same record."""
    v1_in_ml4se(hc)
    v2_in_hall(hc)
    opened = list((hc.folder("hall") / "proposals" / "open").glob("*reuse-card*.json"))
    assert len(opened) == 1
    before = json.loads(opened[0].read_text())
    opened[0].unlink()
    pid, _ = only_paper(hc, "hall")
    alice = hc.as_user(ALICE)
    [hit] = alice.get(f"/kb/hall/api/near-hits/{pid}").json()["hits"]
    assert hit["proposal"] is None and hit["outcome"] is None
    r = alice.post(f"/kb/hall/api/near-hits/{pid}", json={"key": hit["key"], "choice": "reuse"})
    assert r.status_code == 200 and r.json()["outcome"] == "approved", r.text
    resolved = json.loads(next((hc.folder("hall") / "proposals" / "resolved").glob("*reuse-card*.json")).read_text())
    assert resolved["id"] == before["id"] and resolved["patch"] == before["patch"] and resolved["created_by"] == ALICE


def test_the_source_panel_is_quiet_when_there_is_nothing_to_choose(hc):
    paper_pdf(hc.folder("hall") / "inbox", "p")
    sync(hc, "hall", ALICE)
    pid, _ = only_paper(hc, "hall")
    body = hc.as_user(ALICE).get(f"/kb/hall/api/near-hits/{pid}").json()
    assert body["hits"] == [] and body["proposals"] == [] and body["configured"] is True
    assert hc.as_user(ALICE).get("/kb/hall/api/near-hits/nope").status_code == 400
    assert hc.as_user(BOB).get(f"/kb/ml4se/api/near-hits/{pid}").status_code == 404


# The Drop page ---------------------------------------------------------------------------------

def drop_plan(hc, items):
    r = hc.as_user(ALICE).post("/kb/hall/api/plan", json={"items": items})
    assert r.status_code == 200, r.text
    return r.json()


def wait_job(hc, started):
    assert hc.worker.wait_idle(120)
    row = hc.worker.get(int(started["id"].split("-")[1]))
    assert row["status"] == "success", hc.worker.log(row)
    return row


def test_the_drop_plan_shows_the_near_hit_before_anything_is_paid(hc):
    v1_in_ml4se(hc)
    paper_pdf(hc.folder("hall") / "inbox", "p", arxiv="2401.00001v2", extra=EXTRA)
    plan = drop_plan(hc, [{"kind": "pdf", "path": "inbox/p.pdf"}])
    [hit] = plan["near_hits"]
    assert hit["item"] == 0 and hit["origin"] == str((hc.folder("hall") / "inbox" / "p.pdf").resolve())
    assert hit["relation"] == "arxiv-version" and hit["versions"] == {"cached": "v1", "local": "v2"}
    assert hit["survival"] is None and hit["survival_note"] == "after acquire" and hit["saving_usd"] == 0.01
    assert hit["cached"]["producer"] == CAROL and hit["cached"]["model"] == "claude-sonnet-5-5"
    assert plan["cache_warnings"] == []
    # A label with a version names it, and one with another id has no hit.
    labels = drop_plan(hc, [{"kind": "arxiv", "label": "arxiv:2401.00001v3"}, {"kind": "arxiv", "label": "2999.00009"}])
    [lh] = labels["near_hits"]
    assert lh["item"] == 0 and lh["origin"] == "2401.00001" and lh["versions"] == {"cached": "v1", "local": "v3"}


@pytest.mark.parametrize("choice,cards,reused", [("reuse", 0, True), ("fresh", 1, False), ("different", 1, False)])
def test_a_choice_made_on_the_drop_page_decides_the_cards_of_the_add_job(hc, choice, cards, reused):
    v1_in_ml4se(hc)
    paper_pdf(hc.folder("hall") / "inbox", "p", arxiv="2401.00001v2", extra=EXTRA)
    plan = drop_plan(hc, [{"kind": "pdf", "path": "inbox/p.pdf"}])
    origin = plan["near_hits"][0]["origin"]
    r = hc.as_user(ALICE).post("/kb/hall/api/jobs", json={"items": [{"path": "inbox/p.pdf"}], "decisions": {f"near:{origin}": choice}})
    assert r.status_code == 202, r.text
    wait_job(hc, r.json())
    assert hc.calls_out.read_text().split() == [str(cards)]
    st = card_stage(hc, "hall")
    assert ("reused" in st) is reused
    if reused:
        assert st["reused"]["kind"] == "near" and st["reused"]["chosen"] == "plan" and st["reused"]["from"] == CAROL
    assert not list((hc.folder("hall") / "proposals" / "open").glob("*.json")), "a choice made up front leaves nothing to review"
    assert len(cache_rows(hc)) == (1 if reused else 2)


def test_without_a_choice_the_add_job_files_the_proposal(hc):
    v1_in_ml4se(hc)
    paper_pdf(hc.folder("hall") / "inbox", "p", arxiv="2401.00001v2", extra=EXTRA)
    r = hc.as_user(ALICE).post("/kb/hall/api/jobs", json={"items": [{"path": "inbox/p.pdf"}], "decisions": {}})
    wait_job(hc, r.json())
    assert hc.calls_out.read_text().split() == ["0"]
    assert len(list((hc.folder("hall") / "proposals" / "open").glob("*reuse-card*.json"))) == 1


def test_job_decisions_are_checked(hc):
    c = hc.as_user(ALICE)
    for decisions in ({"near:/x": "skip"}, {"/x": "reuse"}, {"near:/x": "attach:abc"}, {"near:/x": 1}):
        r = c.post("/kb/hall/api/jobs", json={"kind": "add", "args": {"items": ["2401.00001"], "decisions": decisions}})
        assert r.status_code == 400, decisions
    ok = c.post("/kb/hall/api/jobs", json={"kind": "add", "args": {"items": ["2401.00001"], "decisions": {"near:2401.00001": "fresh"}}})
    assert ok.status_code == 202
    hc.worker.wait_idle(60)


def test_a_reader_may_not_start_an_add_with_choices(hc):
    r = hc.as_user(BOB).post("/kb/hall/api/jobs", json={"items": [{"label": "2401.00001"}], "decisions": {"near:2401.00001": "reuse"}})
    assert r.status_code == 403


def test_a_hosted_server_that_loses_its_cache_tables_does_not_break_cards(hc):
    """A cache that cannot answer is a warning: the card stage cards as it would without one."""
    paper_pdf(hc.folder("hall") / "inbox", "p")
    with hc.db.tx() as con:
        con.execute(sa.text("DROP TABLE ledger"))
        con.execute(sa.text("DROP TABLE cache_index"))
        con.execute(sa.text("DROP TABLE cache_entries"))
    p = sync(hc, "hall", ALICE)
    assert card_calls(p) == 1
    [pid] = [pid for pid, _ in [only_paper(hc, "hall")]]
    assert "card" in only_paper(hc, "hall")[1]["extraction"]["stages"] and pid


def test_the_store_gives_every_hosted_kb_the_same_records(hc):
    store = CacheStore(hc.db)
    rec = pc.build_record({"source_ids": {"arxiv": "2401.00001"}, "title": "T", "authors": [], "year": 2024, "venue": None,
                           "abstract": None, "extraction": {}}, "some text " * 50, "sha256:" + "a" * 64, "card-x", {"claims": []},
                          "m", "high", "p", 0.1)
    rec["text_hash"] = "sha256:" + "a" * 64
    rec["key"] = pc.key_digest(rec["text_hash"], "card-x")
    assert store.publish(rec, ALICE) is True
    a = hosting.open_kb(hc.cfg, hc.db, hc.admin.get_kb("hall"), user=ALICE).hosted_cache
    b = hosting.open_kb(hc.cfg, hc.db, hc.admin.get_kb("ml4se"), user=CAROL).hosted_cache
    assert a.lookup_exact(rec["text_hash"], "card-x")["producer"] == b.lookup_exact(rec["text_hash"], "card-x")["producer"] == ALICE
