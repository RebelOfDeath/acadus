"""What the web UI's API gives the pages that show near hits: the Drop page's plan with the item each hit
belongs to, the choices an `add` honours, and the Source panel's hits and decisions (`serve web`)."""
import json

import pytest
from cachehelpers import EXTRA, card_calls, card_record, make_kb, only_paper, paper_pdf, proposals, provider, run_sync
from starlette.testclient import TestClient

from acadus_kb import web
from acadus_kb.cli import main
from acadus_kb.kb import KB

H = {"x-acadus-token": "tok"}


def v1_cached(tmp_path):
    cache = tmp_path / "cache"
    a = make_kb(tmp_path, "a", cache)
    paper_pdf(a.root / "inbox", "p")
    res, p = run_sync(a)
    assert card_calls(p) == 1
    return cache


def offline_kb(tmp_path, cache, name="b", near_hit="ask"):
    """A knowledge base that never reaches the network (the plan looks papers up by id otherwise)."""
    b = make_kb(tmp_path, name, cache, near_hit=near_hit)
    cfg = b.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text() + "\n[network]\noffline = true\n")
    return KB(b.root)


def client(kb):
    return TestClient(web.build_app(kb, "tok"), base_url="http://127.0.0.1", headers=H)


def cli_json(capsys, *argv):
    code = main(["-q", *argv])
    out = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    out["_exit"] = code
    return out


# The Drop page's plan --------------------------------------------------------------------------

def test_the_plan_returns_each_near_hit_with_its_item_and_origin(tmp_path):
    cache = v1_cached(tmp_path)
    b = offline_kb(tmp_path, cache)
    paper_pdf(b.root / "inbox", "p", arxiv="2401.00001v2", extra=EXTRA)
    c = client(b)
    plan = c.post("/api/plan", json={"items": [{"kind": "pdf", "path": "inbox/p.pdf"}]}).json()
    [hit] = plan["near_hits"]
    assert hit["item"] == 0 and hit["origin"] == str((b.root / "inbox" / "p.pdf").resolve())
    assert hit["relation"] == "arxiv-version" and hit["versions"] == {"cached": "v1", "local": "v2"}
    assert hit["survival"] is None and hit["survival_note"] == "after acquire" and hit["jaccard"] is None
    assert hit["cached"]["title"] and hit["cached"]["producer"] and hit["saving_usd"] == 0.01
    assert plan["cache_warnings"] == []
    labels = c.post("/api/plan", json={"items": [{"kind": "arxiv", "label": "2999.00009"},
                                                 {"kind": "arxiv", "label": "arXiv:2401.00001v3"}]}).json()
    [lh] = [h for h in labels["near_hits"] if h["origin"] == "2401.00001"]
    assert lh["item"] == 1 and lh["versions"] == {"cached": "v1", "local": "v3"}
    assert all(h["item"] == 1 for h in labels["near_hits"])


def test_a_plan_without_a_cache_has_no_near_hits(tmp_path):
    kb = offline_kb(tmp_path, None, "solo")
    paper_pdf(kb.root / "inbox", "p")
    plan = client(kb).post("/api/plan", json={"items": [{"kind": "pdf", "path": "inbox/p.pdf"}]}).json()
    assert plan["near_hits"] == [] and plan["cache_warnings"] == []


# Choices made on the plan -----------------------------------------------------------------------

@pytest.fixture
def add_with(tmp_path, monkeypatch, capsys):
    """`add` on a staged v2 with a decision, with the scripted model in place of a real one."""
    def go(choice, near_hit="ask"):
        cache = v1_cached(tmp_path)
        b = offline_kb(tmp_path, cache, near_hit=near_hit)
        pdf = paper_pdf(b.root / "inbox", "p", arxiv="2401.00001v2", extra=EXTRA)
        prov = provider()
        monkeypatch.setattr("acadus_kb.providers.get_provider", lambda kb: prov)
        decisions = {f"near:{pdf.resolve()}": choice} if choice else {}
        out = cli_json(capsys, "--kb", str(b.root), "add", str(pdf), "--offline", "--on-duplicate", "add",
                       "--decisions", json.dumps(decisions))
        assert out["status"] == "success", out
        return b, prov, out
    return go


def test_reuse_chosen_on_the_plan_reuses_the_card_with_no_model_call_and_no_proposal(add_with):
    b, prov, out = add_with("reuse")
    assert card_calls(prov) == 0 and not proposals(b)
    st = card_record(b)
    assert st["reused"]["kind"] == "near" and st["reused"]["chosen"] == "plan" and st["reused"]["relation"] == "arxiv-version"
    assert out["card"]["cache"]["reused"][0]["saving_usd"] == 0.01
    assert main(["-q", "--kb", str(b.root), "validate"]) == 0


@pytest.mark.parametrize("choice", ["fresh", "different"])
def test_fresh_or_different_chosen_on_the_plan_cards_the_paper_and_files_nothing(add_with, choice):
    b, prov, out = add_with(choice)
    assert card_calls(prov) == 1 and not proposals(b) and "reused" not in card_record(b)
    assert out["card"]["cache"]["deferred"] == [] and out["card"]["cache"]["published"] == 1
    assert main(["-q", "--kb", str(b.root), "validate"]) == 0


def test_no_choice_leaves_the_policy_in_charge(add_with):
    b, prov, out = add_with(None)
    assert card_calls(prov) == 0 and len(proposals(b)) == 1 and len(out["card"]["cache"]["deferred"]) == 1


def test_a_choice_for_an_item_that_is_not_new_is_ignored(add_with, tmp_path, monkeypatch, capsys):
    b, prov, _ = add_with("fresh")
    again = paper_pdf(b.root / "inbox", "again", arxiv="2401.00001v2", extra=EXTRA)
    out = cli_json(capsys, "--kb", str(b.root), "add", str(again), "--offline", "--on-duplicate", "add",
                   "--decisions", json.dumps({f"near:{again.resolve()}": "reuse", "near:/nowhere": "reuse", "near:x": "bogus"}))
    assert out["status"] == "success"


# The Source panel -------------------------------------------------------------------------------

def deferred(tmp_path, near_hit="ask", **kw):
    cache = v1_cached(tmp_path)
    b = offline_kb(tmp_path, cache, near_hit=near_hit)
    paper_pdf(b.root / "inbox", "p", arxiv="2401.00001v2", **{"extra": EXTRA, **kw})
    run_sync(b)
    return b, only_paper(b)[0]


def test_the_source_panel_lists_the_hit_with_its_proposal(tmp_path):
    b, pid = deferred(tmp_path)
    body = client(b).get(f"/api/near-hits/{pid}").json()
    [hit] = body["hits"]
    [prop] = proposals(b)
    assert hit["proposal"] == prop["id"] and hit["outcome"] is None and hit["jaccard"] >= 0.8 and hit["quotes_found"] == 3
    assert body["policy"] == "ask" and body["configured"] and body["card"] == "new" and [p["id"] for p in body["proposals"]] == [prop["id"]]
    assert prop["patch"]["near"]["versions"] == {"cached": "v1", "local": "v2"}


def test_choosing_reuse_in_the_panel_approves_the_proposal_in_one_step(tmp_path):
    b, pid = deferred(tmp_path)
    c = client(b)
    [hit] = c.get(f"/api/near-hits/{pid}").json()["hits"]
    r = c.post(f"/api/near-hits/{pid}", json={"key": hit["key"], "choice": "reuse"})
    assert r.status_code == 200 and r.json()["outcome"] == "approved", r.text
    assert card_record(b)["reused"]["kind"] == "near" and not proposals(b)
    assert main(["-q", "--kb", str(b.root), "validate"]) == 0
    # The panel for a paper that has its card now offers nothing more to do.
    assert c.post(f"/api/near-hits/{pid}", json={"key": hit["key"], "choice": "fresh"}).json()["already_decided"] is True


def test_choosing_fresh_rejects_the_proposal_and_the_next_sync_cards(tmp_path):
    b, pid = deferred(tmp_path)
    c = client(b)
    [hit] = c.get(f"/api/near-hits/{pid}").json()["hits"]
    assert c.post(f"/api/near-hits/{pid}", json={"key": hit["key"], "choice": "fresh"}).json()["outcome"] == "rejected"
    assert [h["outcome"] for h in c.get(f"/api/near-hits/{pid}").json()["hits"]] == ["rejected"]
    res, p = run_sync(b)
    assert card_calls(p) == 1 and res["card"]["written"] == 1


def test_a_bad_choice_a_missing_paper_and_a_policy_that_is_off_are_clear_errors(tmp_path):
    b, pid = deferred(tmp_path)
    c = client(b)
    [hit] = c.get(f"/api/near-hits/{pid}").json()["hits"]
    assert c.post(f"/api/near-hits/{pid}", json={"key": hit["key"], "choice": "maybe"}).status_code == 400
    assert c.post(f"/api/near-hits/{pid}", json={"key": "nope", "choice": "reuse"}).status_code == 400
    assert c.get("/api/near-hits/no-such-paper").status_code == 400
    cfg = b.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('near_hit = "ask"', 'near_hit = "off"'))
    off = client(KB(b.root))
    body = off.get(f"/api/near-hits/{pid}").json()
    assert body["hits"] == [] and len(body["proposals"]) == 1, "no lookups, but the open proposal is still listed"
    # An open proposal can still be decided; a paper with no proposal and no policy has nothing to choose from.
    assert off.post(f"/api/near-hits/{pid}", json={"key": hit["key"], "choice": "fresh"}).json()["outcome"] == "rejected"
    assert "not in use" in off.post(f"/api/near-hits/{pid}", json={"key": "0" * 64, "choice": "fresh"}).json()["error"]


def test_a_kb_with_no_cache_shows_nothing(tmp_path):
    kb = make_kb(tmp_path, "solo", None)
    paper_pdf(kb.root / "inbox", "p")
    run_sync(kb)
    body = client(kb).get(f"/api/near-hits/{only_paper(kb)[0]}").json()
    assert body["configured"] is False and body["hits"] == [] and body["proposals"] == []


def test_the_text_changed_proposal_of_a_papers_own_card_is_listed_with_its_numbers(tmp_path):
    from cachehelpers import RESULTS, RESULTS_V2, edited_text, replace_text
    kb = make_kb(tmp_path, "solo", None, on_text_change="ask")
    paper_pdf(kb.root / "inbox", "p")
    run_sync(kb)
    pid, _ = only_paper(kb)
    replace_text(kb, pid, edited_text(kb, pid, RESULTS, RESULTS_V2))
    run_sync(kb)
    body = client(kb).get(f"/api/near-hits/{pid}").json()
    [prop] = body["proposals"]
    near = prop["patch"]["near"]
    assert near["relation"] == "text-changed" and near["quotes_total"] == 3 and near["quotes_found"] == 2
    assert prop["patch"]["source"] == "self"
