"""Near hits: a cached card for another text of the same work. arXiv
versions, preprints and journal versions, reports that keep a title; the
policies; the reuse-card proposal; and a paper's own card when its text changes."""
import json

import pytest
from cachehelpers import (EXTRA, METHOD, RESULTS, RESULTS_V2, SPECS, TITLE, AUTHORS, card_calls, card_record,
                          edited_text, intake_only, make_kb, only_paper, paper_pdf, proposals, provider, replace_text,
                          run_sync, sections)
from helpers import make_pdf

from acadus_kb import cli
from acadus_kb.cli import main
from acadus_kb.kb import KB, Store
from acadus_kb.pipeline import sync
from acadus_kb.plan import make_plan
from acadus_kb.sources import Candidate


def cli_json(capsys, *argv):
    code = main(["-q", *argv])
    out = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    out["_exit"] = code
    return out


def v1_cached(tmp_path, near_hit="ask", name="a"):
    cache = tmp_path / "cache"
    a = make_kb(tmp_path, name, cache, near_hit=near_hit)
    paper_pdf(a.root / "inbox", "p")
    res, p = run_sync(a)
    assert card_calls(p) == 1
    return cache, a


def v2_kb(tmp_path, cache, near_hit, name="b", **pdf):
    b = make_kb(tmp_path, name, cache, near_hit=near_hit)
    paper_pdf(b.root / "inbox", "p", arxiv="2401.00001v2", **pdf)
    return b


def validate(kb):
    assert main(["-q", "--kb", str(kb.root), "validate"]) == 0


# arXiv versions ----------------------------------------------------------------------------

def test_a_v2_with_an_added_section_is_a_near_hit_with_both_versions_and_high_survival(tmp_path):
    cache, _ = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "verify", extra=EXTRA)
    intake_only(b)
    plan = make_plan(b, offline=True)["plan"]
    [hit] = plan["near_hits"]
    assert hit["relation"] == "arxiv-version" and hit["identity"] == ["arxiv"]
    assert hit["versions"] == {"cached": "v1", "local": "v2"}
    assert hit["jaccard"] >= 0.8 and hit["survival"] == 1.0 and hit["quotes_found"] == hit["quotes_total"] == 3
    assert hit["title_similarity"] == 1.0 and hit["decision"] == "reuse" and hit["saving_usd"] == 0.01
    assert hit["cached"]["title"] == TITLE and hit["local"]["source_ids"] == {"arxiv": "2401.00001"}
    assert plan["cards_reused"] == 1 and plan["estimated_saving_usd"] == 0.01 and plan["cards_deferred"] == 0


def test_verify_reuses_a_v2_whose_quotes_survive_with_zero_model_calls(tmp_path):
    cache, _ = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "verify", extra=EXTRA)
    res, p = run_sync(b)
    assert card_calls(p) == 0 and res["card"]["written"] == 1 and not proposals(b)
    st = card_record(b)
    assert st["reused"]["kind"] == "near" and st["reused"]["relation"] == "arxiv-version" and st["reused"]["survival"] == 1.0
    assert res["card"]["cache"]["saved_usd"] == 0.01 and res["card"]["cache"]["published"] == 0
    assert len(list((cache / "records").rglob("*.json"))) == 1  # a reused card is not published
    validate(b)


def test_ask_files_a_proposal_and_defers_the_paper_without_spending(tmp_path):
    cache, _ = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "ask", extra=EXTRA)
    intake_only(b)
    assert make_plan(b, offline=True)["plan"]["near_hits"][0]["decision"] == "ask"
    res, p = run_sync(b)
    assert card_calls(p) == 0 and res["card"]["written"] == 0 and res["cost_usd"] == 0
    [prop] = proposals(b)
    assert prop["kind"] == "reuse-card" and prop["patch"]["source"] == "cache" and prop["created_by"] == "cache"
    assert "arxiv version" in prop["rationale"] and "v1 cached" not in prop["rationale"] and "3 of 3" in prop["rationale"]
    [d] = res["card"]["cache"]["deferred"]
    assert d["paper_id"] == only_paper(b)[0] and d["proposal"] == prop["id"] and d["relation"] == "arxiv-version"
    assert "card" not in (only_paper(b)[1]["extraction"]["stages"])
    # Another sync neither pays nor files a second proposal.
    res2, p2 = run_sync(b)
    assert card_calls(p2) == 0 and len(proposals(b)) == 1 and len(res2["card"]["cache"]["deferred"]) == 1
    validate(b)


def test_approving_the_proposal_reuses_the_card(tmp_path, capsys):
    cache, a = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "ask", extra=EXTRA)
    run_sync(b)
    [prop] = proposals(b)
    res = cli_json(capsys, "--kb", str(b.root), "proposals", "approve", prop["id"])
    assert res["status"] == "success" and res["applied"]["dropped_items"] == 0, res
    st = card_record(b)
    assert st["reused"]["kind"] == "near" and st["reused"]["approved"] == prop["id"]
    assert [c["text"] for c in only_paper(b)[1]["claims"]] == [c["text"] for c in only_paper(a)[1]["claims"]]
    validate(b)
    from acadus_kb.ledger import ledger
    # Read before another run in this process: run logs are named by second and process id.
    assert ledger(b)["total"]["cards_reused"] == 1 and ledger(b)["total"]["saved_usd"] == 0.01
    res2, p = run_sync(b)
    assert card_calls(p) == 0 and res2["card"]["planned"] == 0


def test_a_v2_that_rewrites_the_results_files_a_proposal_even_under_verify(tmp_path):
    cache, _ = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "verify", results=RESULTS_V2)
    intake_only(b)
    [hit] = make_plan(b, offline=True)["plan"]["near_hits"]
    assert hit["survival"] == pytest.approx(2 / 3, abs=0.001) and hit["quotes_found"] == 2 and hit["decision"] == "ask"
    res, p = run_sync(b)
    assert card_calls(p) == 0 and len(res["card"]["cache"]["deferred"]) == 1
    [prop] = proposals(b)
    assert "2 of 3" in prop["rationale"]


def test_approving_a_low_survival_hit_drops_the_quotes_that_are_gone(tmp_path, capsys):
    cache, a = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "verify", results=RESULTS_V2)
    run_sync(b)
    [prop] = proposals(b)
    res = cli_json(capsys, "--kb", str(b.root), "proposals", "approve", prop["id"])
    assert res["status"] == "success" and res["applied"]["dropped_items"] == 1
    claims = only_paper(b)[1]["claims"]
    assert len(claims) == 1 and "twelve" in claims[0]["text"] and len(only_paper(a)[1]["claims"]) == 2
    validate(b)


def test_rejecting_the_proposal_cards_the_paper_on_the_next_sync_and_is_not_filed_again(tmp_path, capsys):
    cache, _ = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "ask", extra=EXTRA)
    run_sync(b)
    [prop] = proposals(b)
    assert cli_json(capsys, "--kb", str(b.root), "proposals", "reject", prop["id"])["status"] == "success"
    res, p = run_sync(b)
    assert card_calls(p) == 1 and res["card"]["written"] == 1 and not proposals(b)
    assert "reused" not in card_record(b)
    assert res["card"]["cache"]["published"] == 1  # a paid card is published under the new text
    assert len(list((cache / "records").rglob("*.json"))) == 2
    validate(b)


def test_the_run_summary_names_the_deferred_papers(tmp_path, capsys):
    cache, _ = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "ask", extra=EXTRA)
    res, _ = run_sync(b)
    cli.QUIET = False
    try:
        cli._say_cache_run(res)
    finally:
        cli.QUIET = True
    out = capsys.readouterr().out
    pid = only_paper(b)[0]
    assert "Waiting for your decision (1)" in out and pid in out and "No card was paid" in out


def test_a_reused_cards_page_references_are_checked_against_the_new_text(tmp_path):
    specs = {"Calibration": {**SPECS["Calibration"], "claims": [
        {**SPECS["Calibration"]["claims"][0], "location": "p. 99"}, SPECS["Calibration"]["claims"][1]]}}
    cache = tmp_path / "cache"
    a = make_kb(tmp_path, "a", cache)
    paper_pdf(a.root / "inbox", "p")
    run_sync(a, provider(specs))
    assert {c["location"] for c in only_paper(a)[1]["claims"]} >= {"p. 99"}  # the producer's own record keeps it
    b = v2_kb(tmp_path, cache, "verify", extra=EXTRA)
    res, p = run_sync(b)
    assert card_calls(p) == 0
    for c in only_paper(b)[1]["claims"]:
        assert c["location"] != "p. 99" and c["location"]
    validate(b)


def test_a_cached_card_without_quotes_is_never_reused_by_itself(tmp_path):
    cache = tmp_path / "cache"
    a = make_kb(tmp_path, "a", cache)
    paper_pdf(a.root / "inbox", "p")
    run_sync(a, provider({"Calibration": {}}))
    b = v2_kb(tmp_path, cache, "verify", extra=EXTRA)
    res, p = run_sync(b)
    assert card_calls(p) == 0 and len(res["card"]["cache"]["deferred"]) == 1
    [prop] = proposals(b)
    assert prop["kind"] == "reuse-card"


def test_policy_off_ignores_near_hits(tmp_path):
    cache, _ = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "off", extra=EXTRA)
    intake_only(b)
    assert make_plan(b, offline=True)["plan"]["near_hits"] == []
    res, p = run_sync(b)
    assert card_calls(p) == 1 and not res["card"]["cache"]["deferred"]


# Preprints, journal versions, reports --------------------------------------------------------

def candidate(folder, name, ids, year=2024, title=TITLE, authors=None, sec=None, doi=None):
    pdf = make_pdf(folder / f"{name}.pdf", title, authors or AUTHORS, sec or sections(), doi=doi)
    return Candidate(source="test", origin=str(pdf), title=title, authors=authors or AUTHORS, year=year,
                     source_ids=ids, pdf_path=pdf)


def sync_with(kb, cand, p=None):
    p = p or provider()
    res = sync(kb, offline=True, provider=p, extra_candidates=[cand], include_sources=False)
    assert res["status"] == "success", res
    return res, p


@pytest.mark.parametrize("key, value", [("openalex", "W123"), ("s2", "5a1c9f0e")])
def test_a_journal_version_is_a_near_hit_of_the_preprint_through_a_shared_work_id(tmp_path, key, value):
    cache = tmp_path / "cache"
    a = make_kb(tmp_path, "a", cache)
    sync_with(a, candidate(tmp_path / "pdfs", "pre", {"arxiv": "2401.00001", key: value}))
    b = make_kb(tmp_path, "b", cache, near_hit="verify")
    sec = sections()
    sec["Abstract"] = "Published version. " + sec["Abstract"]
    res, p = sync_with(b, candidate(tmp_path / "pdfs", "pub", {"doi": "10.1145/3000001", key: value}, sec=sec))
    assert card_calls(p) == 0
    st = card_record(b)
    assert st["reused"]["relation"] == "preprint-published" and st["reused"]["survival"] == 1.0
    validate(b)


def test_a_journal_version_is_found_by_title_and_authors_when_no_id_is_shared(tmp_path):
    cache = tmp_path / "cache"
    a = make_kb(tmp_path, "a", cache)
    sync_with(a, candidate(tmp_path / "pdfs", "pre", {"arxiv": "2401.00001"}))
    b = make_kb(tmp_path, "b", cache, near_hit="verify")
    sec = sections()
    sec["Abstract"] = "Published version. " + sec["Abstract"]
    res, p = sync_with(b, candidate(tmp_path / "pdfs", "pub", {"doi": "10.1145/3000001"}, sec=sec))
    # No shared id, so verify does not reuse by itself: a person decides.
    assert card_calls(p) == 0 and len(res["card"]["cache"]["deferred"]) == 1
    d = res["card"]["cache"]["deferred"][0]
    assert d["relation"] == "preprint-published" and d["survival"] == 1.0
    [prop] = proposals(b)
    assert "preprint published" in prop["rationale"]


def report_sections(adoption, spending):
    return {"Abstract": "The annual report on the state of the field. " + sections()["Abstract"],
            "1 Adoption": f"{adoption} " + sections()["1 Introduction"],
            "2 Spending": f"{spending} " + sections()["2 Method"]}


def test_a_yearly_report_that_keeps_its_title_is_never_reused_by_itself(tmp_path):
    title = "Annual State of AI Report"
    cache = tmp_path / "cache"
    a = make_kb(tmp_path, "a", cache)
    old = report_sections("Adoption grew in every region of the survey.", "Spending doubled across the industry.")
    sync_with(a, candidate(tmp_path / "pdfs", "r23", {}, year=2023, title=title, sec=old, authors=["Grace Hopper"]),
              provider({"Annual": {"claims": [
                  {"text": "Adoption grew.", "needle": "Adoption grew in every region", "words": 6},
                  {"text": "Spending doubled.", "needle": "Spending doubled across", "words": 5}]}}))
    # The next year's report rewrites both findings: survival is low.
    b = make_kb(tmp_path, "b", cache, near_hit="verify")
    new = report_sections("Adoption stalled in most regions of the survey.", "Spending fell across the industry.")
    cand = candidate(tmp_path / "pdfs", "r24", {}, year=2024, title=title, sec=new, authors=["Grace Hopper"])
    res, p = sync_with(b, cand)
    assert card_calls(p) == 0 and len(res["card"]["cache"]["deferred"]) == 1
    d = res["card"]["cache"]["deferred"][0]
    assert d["survival"] == 0.0 and d["relation"] == "similar-text"
    # Even a report whose quotes all survive has no shared id, so verify still asks.
    c = make_kb(tmp_path, "c", cache, near_hit="verify")
    kept = {**old, "3 Outlook": "Next year looks much like this one for the field."}
    res_c, p_c = sync_with(c, candidate(tmp_path / "pdfs", "r24b", {}, year=2024, title=title, sec=kept,
                                        authors=["Grace Hopper"]))
    assert card_calls(p_c) == 0 and res_c["card"]["cache"]["deferred"][0]["survival"] == 1.0


# Plans before the text is local -----------------------------------------------------------------

def test_a_plan_before_acquire_lists_identity_hits_and_says_survival_comes_after(tmp_path):
    cache, _ = v1_cached(tmp_path)
    b = make_kb(tmp_path, "b", cache)
    cand = Candidate(source="test", origin="arxiv:2401.00001v2", title=TITLE, authors=AUTHORS, year=2024,
                     source_ids={"arxiv": "2401.00001"})
    plan = sync(b, plan=True, offline=True, extra_candidates=[cand], include_sources=False)["plan"]
    [hit] = plan["near_hits"]
    assert hit["origin"] == "arxiv:2401.00001v2" and hit["relation"] == "arxiv-version"
    assert hit["jaccard"] is None and hit["survival"] is None and hit["survival_note"] == "after acquire"
    assert plan["cards_reused"] == 0 and plan["intake"] == 1


def test_the_plan_lines_name_each_near_hit(tmp_path, capsys):
    cache, _ = v1_cached(tmp_path)
    b = v2_kb(tmp_path, cache, "ask", extra=EXTRA)
    intake_only(b)
    plan = make_plan(b, offline=True)["plan"]
    cli.QUIET = False
    try:
        cli._say_cache_plan(plan)
    finally:
        cli.QUIET = True
    out = capsys.readouterr().out
    assert "near hit" in out and "arxiv-version" in out and "v1 cached, v2 here" in out and "3 of 3 quotes found" in out
    assert "Cards awaiting a decision: 1" in out


# A paper's own card when its text changes --------------------------------------------------------

def carded_alone(tmp_path, on_text_change=None, cache=True, near_hit="ask"):
    kb = make_kb(tmp_path, "solo", (tmp_path / "cache") if cache else None, near_hit=near_hit,
                 on_text_change=on_text_change)
    paper_pdf(kb.root / "inbox", "p")
    run_sync(kb)
    pid, _ = only_paper(kb)
    return KB(kb.root), pid


def with_section(kb, pid):
    return edited_text(kb, pid, METHOD, METHOD) + " " + EXTRA


def test_verify_keeps_the_card_when_a_new_version_adds_a_section(tmp_path):
    kb, pid = carded_alone(tmp_path)  # on_text_change defaults to verify
    th = replace_text(kb, pid, with_section(kb, pid))
    res, p = run_sync(kb)
    assert card_calls(p) == 0 and res["card"]["planned"] == 1 and res["card"]["written"] == 1
    st = card_record(kb)
    assert st["input"] == th and st["note"] == "text changed; 3 of 3 quotes survived"
    assert st["retained"]["survival"] == 1.0 and st["retained"]["saving_estimated"] is True
    assert res["card"]["cache"]["retained"][0]["quotes_found"] == 3
    validate(kb)
    res2, _ = run_sync(kb)
    assert res2["card"]["planned"] == 0


def test_a_kept_card_needs_no_cache_backend(tmp_path):
    kb, pid = carded_alone(tmp_path, cache=False)
    replace_text(kb, pid, with_section(kb, pid))
    res, p = run_sync(kb)
    assert card_calls(p) == 0 and res["card"]["written"] == 1
    assert res["card"]["cache"]["retained"][0]["survival"] == 1.0 and "backend" not in res["card"]["cache"]
    assert card_record(kb)["note"] == "text changed; 3 of 3 quotes survived"
    validate(kb)


def test_verify_cards_again_when_too_few_quotes_survive(tmp_path):
    kb, pid = carded_alone(tmp_path)
    replace_text(kb, pid, edited_text(kb, pid, RESULTS, RESULTS_V2))
    res, p = run_sync(kb)
    # The model is called (the scripted one cannot quote the rewritten sentence, so the call fails).
    assert card_calls(p) == 1 and not proposals(kb) and not res["card"]["cache"]["retained"]


def test_ask_files_a_proposal_for_a_changed_text_and_approving_keeps_the_supported_items(tmp_path, capsys):
    kb, pid = carded_alone(tmp_path, "ask", cache=False)
    replace_text(kb, pid, edited_text(kb, pid, RESULTS, RESULTS_V2))
    res, p = run_sync(kb)
    assert card_calls(p) == 0 and res["card"]["written"] == 0
    [prop] = proposals(kb)
    assert prop["patch"]["source"] == "self" and "2 of 3" in prop["rationale"]
    assert "stale" in prop["rationale"]
    assert len(res["card"]["cache"]["deferred"]) == 1
    res2, p2 = run_sync(kb)
    assert card_calls(p2) == 0 and len(proposals(kb)) == 1
    out = cli_json(capsys, "--kb", str(kb.root), "proposals", "approve", prop["id"])
    assert out["status"] == "success" and out["applied"]["dropped"] == 1, out
    fm = only_paper(kb)[1]
    live = [c for c in fm["claims"] if not c.get("superseded")]
    assert len(live) == 1 and len(fm["claims"]) == 2
    assert "2 of 3" in card_record(kb)["note"]
    validate(kb)
    assert run_sync(kb)[0]["card"]["planned"] == 0


def test_rejecting_a_keep_proposal_cards_the_paper_again(tmp_path, capsys):
    kb, pid = carded_alone(tmp_path, "ask")
    replace_text(kb, pid, with_section(kb, pid))
    res, p = run_sync(kb)
    assert card_calls(p) == 0 and len(proposals(kb)) == 1  # ask never keeps by itself
    [prop] = proposals(kb)
    cli_json(capsys, "--kb", str(kb.root), "proposals", "reject", prop["id"])
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and not proposals(kb)
    validate(kb)


def test_recard_mode_cards_a_changed_text_as_before(tmp_path):
    kb, pid = carded_alone(tmp_path, "recard")
    replace_text(kb, pid, with_section(kb, pid))
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and not proposals(kb) and "retained" not in card_record(kb)


def test_near_hit_policy_off_does_not_stop_a_card_being_kept(tmp_path):
    kb, pid = carded_alone(tmp_path, near_hit="off")
    replace_text(kb, pid, with_section(kb, pid))
    res, p = run_sync(kb)
    assert card_calls(p) == 0 and res["card"]["written"] == 1


def test_an_unknown_on_text_change_warns_and_uses_verify(tmp_path):
    kb, pid = carded_alone(tmp_path, "sometimes")
    replace_text(kb, pid, with_section(kb, pid))
    res, p = run_sync(kb)
    assert card_calls(p) == 0 and any("on_text_change" in w for w in res["card"]["cache"]["warnings"])


def test_a_card_made_from_the_abstract_alone_is_not_kept_for_the_full_text(tmp_path):
    kb, pid = carded_alone(tmp_path)
    from acadus_kb.acquire import text_path
    new = with_section(kb, pid)
    old_hash = Store(kb).doc(Store(kb).paper_rel(pid))[0]["extraction"]["text_hash"]
    # As if the card had been made when only the abstract was found.
    text_path(kb, old_hash).write_text("# Title\n\n## Abstract\n\nShort.\n", encoding="utf-8")
    replace_text(kb, pid, new)
    res, p = run_sync(kb)
    assert card_calls(p) == 1 and not proposals(kb)


def test_plan_reports_a_card_that_would_be_kept(tmp_path):
    kb, pid = carded_alone(tmp_path, cache=False)
    replace_text(kb, pid, with_section(kb, pid))
    plan = make_plan(kb, offline=True)["plan"]
    assert plan["cards_stale"] == 1 and plan["cards_reused"] == 1 and plan["estimated_saving_usd"] > 0
    [hit] = plan["near_hits"]
    assert hit["source"] == "self" and hit["relation"] == "text-changed" and hit["survival"] == 1.0
    assert hit["jaccard"] is not None and hit["jaccard"] > 0.8
    assert hit["decision"] == "reuse"
