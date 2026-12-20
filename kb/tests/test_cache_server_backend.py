"""The `server` cache backend end to end: knowledge bases that card, publish, and reuse through a
running org server over HTTP, and what happens when the server is gone, refuses the token, or only
allows lookups. Servers are the real app on a local socket; models are the scripted provider."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from cachehelpers import (EXTRA, RESULTS_V2, card_calls, card_record, filler, intake_only, only_paper, paper_pdf, proposals,
                          run_sync)
from helpers import make_pdf
from cacheserver import Live, closed_port_url, server_kb
from server_support import build_org, make_cfg, sa

from acadus_kb import papercache as pc
from acadus_kb.cli import main
from acadus_kb.kb import KB
from acadus_kb.plan import make_plan
from acadus_kb.server import db as D

ALICE, BOB, CAROL = "alice@example.org", "bob@example.org", "carol@example.org"


@pytest.fixture
def cs(tmp_path, db_url, server_env, monkeypatch):
    """A running org server; `cs.use(email)` points TEST_CACHE_TOKEN at that person's token."""
    o = build_org(make_cfg(tmp_path / "srv", db_url))
    with Live(o.app) as live:
        o.live = live
        o.use = lambda email, kb=None, read_only=False: monkeypatch.setenv("TEST_CACHE_TOKEN", o.pat(email, kb, read_only))
        yield o
    o.worker.shutdown(timeout=5)
    o.db.dispose()


def other_pdf(folder, name="q", title="Latency Budgets for Completion Engines", seed=40):
    """A paper that shares nothing with the standard one: another title and unrelated text."""
    return make_pdf(folder / f"{name}.pdf", title, ["Grace Hopper"],
                    {"Abstract": filler(seed, 120), "1 Introduction": filler(seed + 1, 300), "2 Method": filler(seed + 2, 300)})


def entries(o):
    with o.db.read() as con:
        return [dict(r._mapping) for r in con.execute(sa.select(D.cache_entries))]


def carded(cs, tmp_path, name="a", who=ALICE, **kw):
    cs.use(who)
    kb = server_kb(tmp_path, name, cs.live.url, **kw)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and res["card"]["cache"]["published"] == 1, res["card"]["cache"]
    return kb


def cli(capsys, *argv):
    code = main(["-q", *argv])
    out = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    out["_exit"] = code
    return out


# Reuse through the server ----------------------------------------------------------------------

def test_a_card_published_through_the_server_is_reused_by_another_kb_with_no_model_call(cs, tmp_path):
    carded(cs, tmp_path)
    [row] = entries(cs)
    assert row["producer"] == ALICE and row["cost_usd"] == 0.01
    cs.use(BOB)
    b = server_kb(tmp_path, "b", cs.live.url)
    paper_pdf(b.root / "inbox", "p")
    res, p = run_sync(b)
    assert card_calls(p) == 0 and res["card"]["cache"]["published"] == 0 and len(entries(cs)) == 1
    st = card_record(b)
    assert st["reused"]["kind"] == "exact" and st["reused"]["from"] == ALICE and st["reused"]["saving_usd"] == 0.01
    assert res["card"]["cache"]["saved_usd"] == 0.01 and not res["card"]["cache"]["warnings"]
    assert main(["-q", "--kb", str(b.root), "validate"]) == 0
    # The server counted two lookups and one publish, and nothing about who or what.
    stats = cs.as_user(ALICE).get("/api/cache/stats").json()
    day = next(iter(stats["lookups_by_day"].values()))
    assert day["published"] == 1 and day["exact_lookups"] >= 2 and day["exact_hits"] >= 1


def test_the_server_ledger_counts_a_laptop_publish_for_its_producer(cs, tmp_path):
    carded(cs, tmp_path)
    rows = cs.as_user(ALICE).get("/api/ledger", params={"by": "kb"}).json()["rows"]
    assert [(r["key"], r["cards_paid"], r["card_usd"]) for r in rows] == [("(a laptop)", 1, 0.01)]
    assert cs.as_user(BOB).get("/api/ledger").json()["rows"] == []


def test_an_arxiv_v2_is_a_near_hit_through_the_server_and_approving_reuses_the_card(cs, tmp_path, capsys):
    carded(cs, tmp_path)
    cs.use(BOB)
    b = server_kb(tmp_path, "b", cs.live.url, near_hit="ask")
    paper_pdf(b.root / "inbox", "p", arxiv="2401.00001v2", extra=EXTRA)
    intake_only(b)
    [hit] = make_plan(b, offline=True)["plan"]["near_hits"]
    assert hit["relation"] == "arxiv-version" and hit["versions"] == {"cached": "v1", "local": "v2"}
    assert hit["survival"] == 1.0 and hit["cached"]["producer"] == ALICE and hit["decision"] == "ask"
    res, p = run_sync(b)
    assert card_calls(p) == 0 and len(res["card"]["cache"]["deferred"]) == 1
    [prop] = proposals(b)
    assert prop["patch"]["near"]["cached"]["producer"] == ALICE and prop["patch"]["near"]["quotes_total"] == 3
    out = cli(capsys, "--kb", str(b.root), "proposals", "approve", prop["id"])
    assert out["status"] == "success", out
    assert card_record(b)["reused"]["approved"] == prop["id"]


def test_a_rewritten_v2_is_a_proposal_even_under_verify(cs, tmp_path):
    carded(cs, tmp_path)
    cs.use(BOB)
    b = server_kb(tmp_path, "b", cs.live.url, near_hit="verify")
    paper_pdf(b.root / "inbox", "p", arxiv="2401.00001v2", results=RESULTS_V2)
    res, p = run_sync(b)
    assert card_calls(p) == 0 and len(res["card"]["cache"]["deferred"]) == 1
    [prop] = proposals(b)
    assert prop["patch"]["near"]["quotes_found"] == 2 and prop["patch"]["near"]["quotes_total"] == 3


def test_rejecting_a_proposal_cards_the_paper_and_publishes_the_new_card(cs, tmp_path, capsys):
    carded(cs, tmp_path)
    cs.use(BOB)
    b = server_kb(tmp_path, "b", cs.live.url, near_hit="ask")
    paper_pdf(b.root / "inbox", "p", arxiv="2401.00001v2", extra=EXTRA)
    run_sync(b)
    [prop] = proposals(b)
    cli(capsys, "--kb", str(b.root), "proposals", "reject", prop["id"])
    res, p = run_sync(b)
    assert card_calls(p) == 1 and res["card"]["written"] == 1 and not proposals(b)
    assert res["card"]["cache"]["published"] == 1 and len(entries(cs)) == 2
    assert {r["producer"] for r in entries(cs)} == {ALICE, BOB}


# The server is away, refuses, or limits ---------------------------------------------------------

def test_an_unreachable_server_cards_normally_with_one_warning(tmp_path, monkeypatch):
    monkeypatch.setenv("TEST_CACHE_TOKEN", "acadus_pat_000000000000_" + "x" * 40)
    kb = server_kb(tmp_path, "a", closed_port_url())
    for i, name in enumerate(("p", "q", "r")):
        paper_pdf(kb.root / "inbox", name, title=f"Trust Calibration in Code Assistants, Part {i}", arxiv=f"2401.0000{i + 1}v1")
    res, p = run_sync(kb)
    assert card_calls(p) == 3 and res["card"]["written"] == 3
    warnings = res["card"]["cache"]["warnings"]
    assert len(warnings) == 1 and "unavailable" in warnings[0] and "cannot reach" in warnings[0]
    assert res["card"]["cache"]["published"] == 0 and res["status"] == "success"
    assert main(["-q", "--kb", str(kb.root), "validate"]) == 0


class Counting:
    """A server that answers every request with one status and counts the requests."""

    def __init__(self, status: int):
        outer = self
        self.status, self.hits = status, []

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def handle_any(self):
                outer.hits.append((self.command, self.path.split("?")[0]))
                body = b'{"error": "nope"}'
                self.send_response(outer.status)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            do_GET = do_POST = handle_any

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.mark.parametrize("status,words", [(401, "refused the token (401)"), (503, "answered 503"), (500, "answered 500")])
def test_a_server_that_refuses_or_fails_is_asked_once_and_the_run_carries_on(tmp_path, monkeypatch, status, words):
    monkeypatch.setenv("TEST_CACHE_TOKEN", "acadus_pat_000000000000_" + "x" * 40)
    srv = Counting(status)
    try:
        kb = server_kb(tmp_path, "a", srv.url)
        for i, name in enumerate(("p", "q")):
            paper_pdf(kb.root / "inbox", name, title=f"Trust Calibration in Code Assistants, Part {i}", arxiv=f"2401.0000{i + 1}v1")
        res, p = run_sync(kb)
    finally:
        srv.stop()
    assert card_calls(p) == 2 and res["card"]["written"] == 2
    [warning] = res["card"]["cache"]["warnings"]
    assert words in warning and "acadus_pat_" not in warning, "the warning names the variable, never the token"
    assert ("$TEST_CACHE_TOKEN" in warning) == (status == 401)
    assert len(srv.hits) == 1, srv.hits   # one request, then the backend is given up for the run


def test_a_wrong_token_against_the_real_server_warns_once_and_cards(cs, tmp_path, monkeypatch):
    monkeypatch.setenv("TEST_CACHE_TOKEN", "acadus_pat_000000000000_" + "y" * 40)
    kb = server_kb(tmp_path, "a", cs.live.url)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and len(res["card"]["cache"]["warnings"]) == 1
    assert "refused the token (401)" in res["card"]["cache"]["warnings"][0] and entries(cs) == []


def test_a_missing_token_variable_is_one_warning_naming_the_variable_not_a_value(cs, tmp_path, monkeypatch):
    monkeypatch.delenv("TEST_CACHE_TOKEN", raising=False)
    kb = server_kb(tmp_path, "a", cs.live.url)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert card_calls(p) == 1
    [w] = res["card"]["cache"]["warnings"]
    assert "TEST_CACHE_TOKEN is not set" in w


def test_a_kb_scoped_token_reuses_cards_and_keeps_its_own_when_publishing_is_refused(cs, tmp_path):
    carded(cs, tmp_path)
    cs.admin.create_kb("test", None, "hall", "Hall", "shared", ALICE)
    cs.admin.add_grant("test", "hall", "user", BOB, "reader")
    cs.use(BOB, kb="hall")
    b = server_kb(tmp_path, "b", cs.live.url)
    paper_pdf(b.root / "inbox", "p")
    res, p = run_sync(b)
    assert card_calls(p) == 0 and card_record(b)["reused"]["kind"] == "exact", "a scoped token may look up"
    c = server_kb(tmp_path, "c", cs.live.url)
    other_pdf(c.root / "inbox")
    res2, p2 = run_sync(c)
    assert card_calls(p2) == 1 and res2["card"]["written"] == 1, "its own card is kept"
    [w] = res2["card"]["cache"]["warnings"]
    assert "refused the token (403)" in w and len(entries(cs)) == 1, "but a scoped token publishes nothing"


def test_a_read_only_token_reuses_and_never_publishes(cs, tmp_path):
    carded(cs, tmp_path)
    cs.use(BOB, read_only=True)
    c = server_kb(tmp_path, "c", cs.live.url)
    other_pdf(c.root / "inbox")
    res, p = run_sync(c)
    assert card_calls(p) == 1 and len(entries(cs)) == 1 and len(res["card"]["cache"]["warnings"]) == 1


def test_publish_false_reads_without_adding(cs, tmp_path):
    carded(cs, tmp_path)
    cs.use(BOB)
    c = server_kb(tmp_path, "c", cs.live.url, publish=False)
    other_pdf(c.root / "inbox")
    res, p = run_sync(c)
    assert card_calls(p) == 1 and len(entries(cs)) == 1 and not res["card"]["cache"]["warnings"]


def test_network_offline_never_contacts_the_server(cs, tmp_path):
    cs.use(ALICE)
    kb = server_kb(tmp_path, "a", cs.live.url)
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[network]\noffline = true\n")
    kb = KB(kb.root)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and entries(cs) == []
    assert "network.offline" in res["card"]["cache"]["warnings"][0]


@pytest.mark.parametrize("url,words", [("ftp://kb.example.org", "http or https"), ("http://kb.example.org", "plain http"),
                                       ("https://user:pw@kb.example.org", "credentials"), ("", "needs cache.url")])
def test_an_unsafe_or_missing_url_is_one_warning(tmp_path, monkeypatch, url, words):
    monkeypatch.setenv("TEST_CACHE_TOKEN", "acadus_pat_000000000000_" + "x" * 40)
    kb = server_kb(tmp_path, "a", url)
    paper_pdf(kb.root / "inbox", "p")
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and words in res["card"]["cache"]["warnings"][0]


def test_cache_url_may_name_a_hosted_kb_and_a_token_may_not_be_pasted_in_the_config(tmp_path):
    from acadus_kb.cacheclient import server_root
    assert server_root("https://kb.example.org/kb/hall/") == "https://kb.example.org"
    assert server_root("https://kb.example.org/base/kb/hall") == "https://kb.example.org/base"
    assert server_root("http://127.0.0.1:8480") == "http://127.0.0.1:8480"
    kb = server_kb(tmp_path, "a", "https://kb.example.org", token_env="acadus_pat_abc.def")
    session = pc.CacheSession(kb)
    assert not session.enabled and "environment variable" in session.warnings[0]


# Privacy --------------------------------------------------------------------------------------

def test_the_cache_never_holds_reading_state_notes_or_paths_from_a_personal_kb(cs, tmp_path):
    from acadus_kb import personal
    cs.use(ALICE)
    kb = server_kb(tmp_path, "my-private-kb", cs.live.url)
    paper_pdf(kb.root / "inbox", "p")
    intake_only(kb)
    pid, _ = only_paper(kb)
    state = personal.for_kb(kb, ALICE)
    state.mark(pid, "reading", priority=3)
    state.set_notes(pid, "\nSECRET NOTE: ask Dana about the reliance numbers before the review.\n")
    state.set_focus_concepts(["secret-focus-concept"])
    res, p = run_sync(kb)
    assert res["card"]["cache"]["published"] == 1
    [row] = entries(cs)
    stored = json.dumps(row)
    for needle in ("SECRET NOTE", "Dana", "secret-focus-concept", '"reading"', "priority", "my-private-kb", str(tmp_path),
                   "added_at", "read_at", "overlay", "file_sha256", "zotero"):
        assert needle not in stored, needle
    meta = json.loads(row["meta"])
    assert set(meta) == {"source_ids", "title", "authors", "year", "venue", "abstract", "arxiv_version", "text_source"}
    with cs.db.read() as con:
        index = " ".join(f"{r.kind}:{r.value}" for r in con.execute(sa.select(D.cache_index)))
    assert "SECRET" not in index and "reading" not in index
    with cs.db.read() as con:
        ledger = json.dumps([dict(r._mapping) for r in con.execute(sa.select(D.ledger))])
    assert "SECRET" not in ledger and "my-private-kb" not in ledger



# Commands ---------------------------------------------------------------------------------------

def test_ledger_server_reads_the_servers_ledger_for_the_token_holder(cs, tmp_path, capsys):
    a = carded(cs, tmp_path)
    out = cli(capsys, "--kb", str(a.root), "ledger", "--server")
    assert out["_exit"] == 0 and out["scope"] == "own" and out["rows"][0]["key"] == "(a laptop)"
    assert out["mine"]["cards_paid"] == 1 and out["mine"]["card_usd"] == 0.01 and out["total"]["saved_usd"] == 0
    assert main(["--kb", str(a.root), "ledger", "--server", "--by", "user", "--days", "7"]) == 0
    printed = capsys.readouterr().out
    assert "alice@example.org" in printed and "Shown: your own cards" in printed and "You: 1 cards paid" in printed
    cs.use(BOB)
    assert cli(capsys, "--kb", str(a.root), "ledger", "--server")["rows"] == []


def test_ledger_server_refuses_what_it_cannot_do_with_a_clear_message(cs, tmp_path, capsys, monkeypatch):
    a = carded(cs, tmp_path)
    assert cli(capsys, "--kb", str(a.root), "ledger", "--server", "--by", "model")["_exit"] != 0
    assert cli(capsys, "--kb", str(a.root), "ledger", "--hosted", "hall")["_exit"] != 0
    monkeypatch.setenv("TEST_CACHE_TOKEN", "acadus_pat_000000000000_" + "z" * 40)
    out = cli(capsys, "--kb", str(a.root), "ledger", "--server")
    assert out["_exit"] != 0 and "refused the token" in json.dumps(out)
    b = server_kb(tmp_path, "nourl", "")
    assert cli(capsys, "--kb", str(b.root), "ledger", "--server")["_exit"] != 0


def test_approving_while_the_server_is_away_keeps_the_proposal_open(tmp_path, db_url, server_env, monkeypatch, capsys):
    o = build_org(make_cfg(tmp_path / "srv", db_url))
    try:
        monkeypatch.setenv("TEST_CACHE_TOKEN", o.pat(ALICE))
        with Live(o.app) as live:
            a = server_kb(tmp_path, "a", live.url)
            paper_pdf(a.root / "inbox", "p")
            run_sync(a)
            b = server_kb(tmp_path, "b", live.url)
            paper_pdf(b.root / "inbox", "p", arxiv="2401.00001v2", extra=EXTRA)
            run_sync(b)
            [prop] = proposals(b)
        out = cli(capsys, "--kb", str(b.root), "proposals", "approve", prop["id"])
        assert out["_exit"] != 0
        assert [p["id"] for p in proposals(b)] == [prop["id"]] and not proposals(b, "resolved")
        assert "stays open" in json.dumps(out) or "unavailable" in json.dumps(out)
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()
