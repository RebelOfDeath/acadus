"""Copy into my KB: an upstream's paper is imported using the card in the
mirror, with no card call when the local text matches."""
import json

import pytest
from cachehelpers import proposals
from fedhelpers import provider
from fedscenario import SPECS

from acadus_kb.cli import main
from acadus_kb.kb import KBError, Store
from acadus_kb.mirrorcards import MirrorCards, card_from_record, copy_paper, parse_ref
from acadus_kb.validate import Validator

CAL = "Calibration Under Time Pressure"
ANNUAL = "Annual State of AI Report"


def ids_of(kb):
    return {fm["title"]: fm["paper_id"] for _, fm, _ in Store(kb).papers()}


def card_calls(p):
    return sum(1 for c in p.calls if c["stage"] == "card")


def paper(kb, title):
    store = Store(kb)
    return store.doc(store.paper_rel(ids_of(kb)[title]))[0]


def pdf_of(world, name):
    return str(world["hall"].root.parent / "pdfs" / f"{name}.pdf")


def copy(world, title, **kw):
    ref = f"hall:{ids_of(world['hall'])[title]}"
    p = provider(SPECS)
    return copy_paper(world["mine"], ref, offline=True, provider=p, **kw), p


def test_the_card_comes_from_the_mirror_without_a_model_call(world):
    mine = world["mine"]
    up_fm = paper(world["hall"], CAL)
    # The text comes from the person's own copy of the PDF, as it would from arXiv or the publisher.
    res, p = copy(world, CAL, pdf=pdf_of(world, "b"))
    assert res["status"] == "success" and res["card_from_upstream"] is True and res["upstream"] == "hall"
    assert card_calls(p) == 0 and res["card"]["written"] == 1 and res["cost_usd"] == 0
    fm = paper(mine, CAL)
    st = fm["extraction"]["stages"]["card"]
    assert st["reused"]["from"] == "upstream hall" and st["reused"]["kind"] == "exact"
    assert [c["text"] for c in fm["claims"]] == [c["text"] for c in up_fm["claims"]]
    assert fm["extraction"]["text_hash"] == up_fm["extraction"]["text_hash"]
    # Concepts resolve against this KB's registry, not the upstream's records.
    assert [c["slug"] for c in fm["concepts"]] == ["trust-calibration"]
    assert fm["reading"]["status"] == "unread"
    assert "zotero" not in (fm["source_ids"] or {}) and fm["source_ids"].get("doi") == "10.1000/hall.3"
    assert Validator(mine).run(Store(mine)) == []


def test_the_copy_is_this_kbs_own_record_with_none_of_the_upstreams_state(world):
    mine = world["mine"]
    copy(world, CAL, pdf=pdf_of(world, "b"))
    fm = paper(mine, CAL)
    up_fm = paper(world["hall"], CAL)
    assert fm["paper_id"] == up_fm["paper_id"] or fm["paper_id"] not in json.dumps(up_fm)
    assert fm["claim_links"] == [] and fm["related_work"] == [] and fm["cites"] == []
    assert fm["reading"] != up_fm["reading"] or fm["reading"]["status"] == "unread"


def test_a_paper_this_kb_already_holds_is_reported_and_left_alone(world):
    mine = world["mine"]
    before = {p: p.read_bytes() for p in (mine.root / "papers").glob("*.md")}
    res, p = copy(world, "Trust Calibration in Code Assistants")
    assert res["status"] == "no-op" and "already has it" in res["reason"]
    assert res["paper_id"] == ids_of(mine)["Trust Calibration in Code Assistants"]
    assert {q: q.read_bytes() for q in (mine.root / "papers").glob("*.md")} == before and card_calls(p) == 0


def test_a_plan_says_where_the_card_would_come_from_and_writes_nothing(world):
    mine = world["mine"]
    res, p = copy(world, ANNUAL, plan=True)
    assert res["status"] == "success" and res["card_from_upstream"] is True and res["plan"]["intake"] == 1
    assert ANNUAL not in ids_of(mine) and card_calls(p) == 0


def test_a_card_made_with_another_prompt_is_not_offered(world):
    prompt = world["mine"].root / "prompts" / "card.md"
    prompt.write_text(prompt.read_text() + "\nAlso report the study's sample size.\n")
    res, _ = copy(world, ANNUAL, plan=True)
    assert res["card_from_upstream"] is False and "different card prompt" in res["card_note"]


def test_offline_without_a_pdf_the_paper_is_added_with_no_text_and_nothing_is_carded(world):
    mine = world["mine"]
    res, p = copy(world, ANNUAL)
    assert res["status"] == "success" and card_calls(p) == 0 and res["new_papers"]
    assert paper(mine, ANNUAL)["extraction"]["status"] == "failed" and proposals(mine) == []


def test_another_version_of_the_text_reuses_the_card_when_its_quotes_survive(world, tmp_path):
    from cachehelpers import EXTRA, paper_pdf
    paper_pdf(tmp_path / "v2", "b", title=CAL, authors=["Grace Hopper"], arxiv=None, doi="10.1000/hall.3", extra=EXTRA)
    res, p = copy(world, CAL, pdf=str(tmp_path / "v2" / "b.pdf"))
    assert card_calls(p) == 0
    fm = paper(world["mine"], CAL)
    assert fm["extraction"]["text_hash"] != paper(world["hall"], CAL)["extraction"]["text_hash"]
    assert fm["extraction"]["stages"]["card"]["reused"]["kind"] == "near" and fm["claims"]


def test_a_text_whose_quotes_are_gone_waits_for_a_decision_and_costs_nothing(world, tmp_path):
    from cachehelpers import RESULTS_V2, paper_pdf
    paper_pdf(tmp_path / "other", "b", title=CAL, authors=["Grace Hopper"], arxiv=None, doi="10.1000/hall.3", results=RESULTS_V2)
    res, p = copy(world, CAL, pdf=str(tmp_path / "other" / "b.pdf"))
    assert card_calls(p) == 0 and len(res["card"]["cache"]["deferred"]) == 1
    [prop] = proposals(world["mine"])
    assert prop["kind"] == "reuse-card"


def test_a_missing_pdf_is_an_error(world):
    with pytest.raises(KBError, match="no such file"):
        copy(world, ANNUAL, pdf="/nonexistent/paper.pdf")


def test_the_mirror_backend_is_read_only_and_keyed_by_the_upstreams_text(world):
    hall = world["hall"]
    backend = MirrorCards(world["mine"], "hall", ids_of(hall)[ANNUAL])
    assert backend.usable and backend.lookup_exact("sha256:nothing", backend.version) is None
    rec = backend.lookup_exact(paper(hall, ANNUAL)["extraction"]["text_hash"], backend.version)
    assert rec["producer"] == "upstream hall" and rec["card"]["claims"] and backend.publish(rec) is False


def test_the_rebuilt_card_has_the_shape_the_model_answers_in(world):
    import jsonschema
    hall = world["hall"]
    store = Store(hall)
    fm, body = store.doc(store.paper_rel(ids_of(hall)[CAL]))
    card = card_from_record(fm, body, store)
    jsonschema.validate(card, world["mine"].load_schema("card"))
    assert card["claims"][0]["evidence"] == fm["claims"][0]["evidence"]
    assert card["concept_candidates"][0]["label"] == "Trust calibration"
    assert card["concept_candidates"][0]["parents"] == ["Human-AI interaction"] and card["concept_candidates"][0]["definition"]
    assert card["challenge_candidates"][0]["about"] == ["Trust calibration"] and card["challenge_candidates"][0]["statement"]
    assert card["summary"] and card["method"] and card["conclusions"] and card["limitations"]


def test_a_reference_names_the_upstream_or_infers_it(world):
    mine, hall, lab = world["mine"], world["hall"], world["lab"]
    pid, target = ids_of(hall)[ANNUAL], ids_of(lab)["Target Study of Review Latency"]
    assert parse_ref(mine, f"hall:{pid}") == ("hall", pid) and parse_ref(mine, pid) == ("hall", pid)
    assert parse_ref(mine, target) == ("lab", target)
    with pytest.raises(KBError, match="no upstream holds"):
        parse_ref(mine, "nobody2000nothing-aaaaaa")
    with pytest.raises(KBError, match="no upstream named"):
        parse_ref(mine, "nope:x")
    with pytest.raises(KBError, match="no paper"):
        copy_paper(mine, "hall:nobody2000nothing-aaaaaa")


def test_copying_needs_an_upstream(tmp_path):
    from cachehelpers import make_kb
    with pytest.raises(KBError, match="no \\[\\[upstreams\\]\\]"):
        parse_ref(make_kb(tmp_path, "bare", None), "x:y")


def test_the_cli_copies_with_a_plan_first(world, capsys):
    mine = world["mine"]
    ref = f"hall:{ids_of(world['hall'])[CAL]}"
    assert main(["-q", "--kb", str(mine.root), "copy", ref, "--plan", "--offline"]) == 0
    plan = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert plan["card_from_upstream"] is True and CAL not in ids_of(mine)
    assert main(["--kb", str(mine.root), "copy", ref, "--plan", "--offline"]) == 0
    assert "Card from the upstream: available" in capsys.readouterr().out
    assert main(["-q", "--kb", str(mine.root), "copy", "nope:x"]) == 1
