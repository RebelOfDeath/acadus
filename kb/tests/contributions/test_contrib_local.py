"""Contributions to a local folder upstream (M8): what a contribution carries
and never carries, `--plan`, filing under the upstream's lock, approving
through intake, the card, and the validation gate, attribution, dedupe
against the shared KB's papers, a card from another card prompt, a PDF,
non-ASCII text, concepts and challenges with the mapping on the next pull,
refusals of tampered payloads, and the `contributions` list."""
import copy
import json

import pytest
from cachehelpers import paper_pdf, provider
from contribscenario import (ALICE, MAINT, PRIORITY, READ_ADDED, SECRET_NOTE, UNICODE_TITLE, everything_under,
                             leaks, pid_by_title, proposals_of)
from fedhelpers import commit_all

from acadus_kb import apply, upstreams
from acadus_kb.contribute import contribute, contributions, paper_payload, read_log
from acadus_kb.contributions import ContributionError, receive, sanitize
from acadus_kb.kb import KBError, Lock, Store
from acadus_kb.markdown import split_doc
from acadus_kb.pipeline import sync
from acadus_kb.render import split_paper_body
from acadus_kb.validate import Validator


def trust(kb):
    return pid_by_title(kb, "Trust Calibration")


def record(kb, pid):
    store = Store(kb)
    return store.doc(store.paper_rel(pid))


def only(props, kind="contribute-paper"):
    got = [p for p in props if p["kind"] == kind]
    assert len(got) == 1, [p["kind"] for p in props]
    return got[0]


def approve(kb, pid, **kw):
    res = apply.approve(kb, pid, user=MAINT, **kw)
    assert res["status"] == "success", res
    return res


def valid(kb):
    errors = Validator(kb).run(Store(kb))
    assert errors == [], errors


# What is sent -------------------------------------------------------------------------------

def test_the_plan_shows_exactly_what_is_sent_and_no_personal_state(world):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    fm, body = record(mine, pid)
    assert fm["reading"]["priority"] == PRIORITY and SECRET_NOTE in body, "the scenario's private state is in place"
    res = contribute(mine, "paper", pid, "hall", plan=True)
    plan = res["plan"]
    assert res["status"] == "success" and res["transport"] == "path" and plan["contributor"] == ALICE
    sent = json.dumps(plan["payload"], ensure_ascii=False)
    assert leaks(sent) == [] and "reading" not in sent and '"tags"' not in sent and "file_sha256" not in sent
    assert plan["team_notes"] is None and plan["pdf"] is None and plan["card"] == "sent"
    assert set(plan["payload"]["paper"]["fields"]) == {"source_ids", "title", "authors", "year", "venue", "url", "abstract"}
    assert proposals_of(hall) == [], "a plan sends nothing"
    contribute(mine, "paper", pid, "hall")
    p = only(proposals_of(hall))
    assert {k: v for k, v in p["patch"].items() if k != "contributor"} == plan["payload"]["paper"], \
        "what is filed is what the plan showed"
    assert p["patch"]["contributor"] == ALICE and p["created_by"] == ALICE


def test_the_zotero_key_tags_and_file_hash_stay_home(world):
    mine = world["mine"]
    pid = trust(mine)
    path = mine.root / Store(mine).paper_rel(pid)
    text = path.read_text().replace("source_ids:\n", "source_ids:\n  zotero: ZKEY1234\n", 1).replace("tags: []", "tags:\n- to-read-urgently")
    path.write_text(text)
    payload, _ = paper_payload(mine, pid)
    blob = json.dumps(payload)
    assert "ZKEY1234" not in blob and "to-read-urgently" not in blob and "file_sha256" not in blob


def test_team_notes_only_with_the_flag_and_shown_in_the_plan(world):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    plan = contribute(mine, "paper", pid, "hall", team_notes=True, plan=True)["plan"]
    assert plan["team_notes"] == SECRET_NOTE, "the person sees the exact text before sending"
    contribute(mine, "paper", pid, "hall", team_notes=True)
    approve(hall, only(proposals_of(hall))["id"])
    _, body = record(hall, pid)
    assert split_paper_body(body)["Notes"].strip() == SECRET_NOTE
    valid(hall)


# Filing and approving -----------------------------------------------------------------------

def test_a_contribution_is_filed_and_approved_through_the_normal_writers(world):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    res = contribute(mine, "paper", pid, "hall")
    assert res["status"] == "success" and res["state"] == "open" and "contribute-paper" in res["proposal"]
    p = only(proposals_of(hall))
    assert "contributes" in p["summary"] and ALICE in p["summary"] and "no cost" in p["rationale"]
    out = approve(hall, p["id"])["applied"]
    assert out["card"] == "contributed" and out["paper_id"] == pid
    fm, body = record(hall, pid)
    assert fm["contributed_by"] == ALICE and fm["contributed_at"] == p["created_at"]
    assert "reading" not in fm and fm["added_at"] != READ_ADDED, "a shared record holds the date it arrived here"
    ex = fm["extraction"]
    assert ex["text_source"] == "contributed" and ex["status"] == "full"
    assert ex["stages"]["card"]["reused"]["trusted_quotes"] is True and ex["stages"]["card"]["reused"]["from"] == ALICE
    assert len(fm["claims"]) == 2 and split_paper_body(body)["Notes"].strip() == ""
    assert {c["slug"] for c in fm["concepts"]} == {"calibrated-trust"}, "resolved against the shared registry"
    assert only(proposals_of(hall, "resolved"))["decision"]["outcome"] == "approved"
    valid(hall)
    assert leaks(everything_under(hall.root)) == []


def test_the_next_sync_never_pays_for_a_contributed_card(world):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    contribute(mine, "paper", pid, "hall")
    approve(hall, only(proposals_of(hall))["id"])
    before = record(hall, pid)[0]["extraction"]["stages"]["card"]
    p = provider({})
    res = sync(hall, offline=True, provider=p)
    assert res["status"] == "success", res
    assert not [c for c in p.calls if c["stage"] == "card"], "no card is bought for a contributed paper"
    fm = record(hall, pid)[0]
    assert fm["extraction"]["stages"]["card"] == before and fm["extraction"]["text_source"] == "contributed"


def test_contributing_the_same_paper_twice_reports_the_open_proposal(world):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    first = contribute(mine, "paper", pid, "hall")
    again = contribute(mine, "paper", pid, "hall", team_notes=True)
    assert again["status"] == "no-op" and again["proposal"] == first["proposal"] and "already waiting" in again["reason"]
    assert len(proposals_of(hall)) == 1


def test_a_rejected_contribution_is_not_filed_again_unchanged(world):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    first = contribute(mine, "paper", pid, "hall")
    assert apply.reject(hall, first["proposal"], note="out of scope")["status"] == "success"
    again = contribute(mine, "paper", pid, "hall")
    assert again["status"] == "no-op" and again["state"] == "rejected" and proposals_of(hall) == []
    changed = contribute(mine, "paper", pid, "hall", team_notes=True)
    assert changed["status"] == "success" and changed["proposal"] != first["proposal"], "a changed contribution is new"
    rows = contributions(mine)["contributions"]
    assert {(r["proposal"], r["status"]) for r in rows} == {(first["proposal"], "rejected"), (changed["proposal"], "open")}
    assert next(r for r in rows if r["status"] == "rejected")["note"] == "out of scope"


def test_a_paper_the_shared_kb_has_merges_and_is_never_a_duplicate(world):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    paper_pdf(hall.root / "inbox", "a", arxiv="2401.00001v1")
    res = sync(hall, offline=True, provider=provider({}))
    assert res["status"] == "success", res
    have = pid_by_title(hall, "Trust Calibration")
    count = len(Store(hall).paper_ids())
    plain = contribute(mine, "paper", pid, "hall")
    assert plain["status"] == "no-op" and plain["existing"] == have and "already has the paper" in plain["reason"]
    filed = contribute(mine, "paper", pid, "hall", team_notes=True)
    p = only(proposals_of(hall))
    assert "already here as" in p["summary"] and p["evidence"] == []
    out = approve(hall, filed["proposal"])["applied"]
    assert out["merged_into"] == have and len(Store(hall).paper_ids()) == count
    fm, body = record(hall, have)
    assert "contributed_by" not in fm, "a paper that was already here did not arrive by contribution"
    assert SECRET_NOTE in split_paper_body(body)["Notes"]
    valid(hall)


def test_the_upstream_copy_deleted_between_plan_and_send(world):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    paper_pdf(hall.root / "inbox", "a", arxiv="2401.00001v1")
    assert sync(hall, offline=True, provider=provider({}))["status"] == "success"
    have = pid_by_title(hall, "Trust Calibration")
    assert contribute(mine, "paper", pid, "hall", team_notes=True, plan=True)["plan"]["upstream_has"] == have
    store = Store(hall)
    store.delete(store.paper_rel(have))
    assert store.commit(Validator(hall))["status"] == "success"
    filed = contribute(mine, "paper", pid, "hall", team_notes=True)
    assert filed["status"] == "success" and "already here" not in only(proposals_of(hall))["summary"]
    out = approve(hall, filed["proposal"])["applied"]
    assert out["paper_id"] == pid and "merged_into" not in out
    valid(hall)


def test_a_paper_deleted_after_filing_as_a_merge_is_added_new_on_approval(world):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    paper_pdf(hall.root / "inbox", "a", arxiv="2401.00001v1")
    assert sync(hall, offline=True, provider=provider({}))["status"] == "success"
    have = pid_by_title(hall, "Trust Calibration")
    filed = contribute(mine, "paper", pid, "hall", team_notes=True)
    store = Store(hall)
    store.delete(store.paper_rel(have))
    assert store.commit(Validator(hall))["status"] == "success"
    out = approve(hall, filed["proposal"])["applied"]
    assert out["paper_id"] == pid and out["card"] == "contributed"
    valid(hall)


def test_a_local_paper_gone_before_send_is_an_error(world):
    mine = world["mine"]
    pid = trust(mine)
    contribute(mine, "paper", pid, "hall", plan=True)
    (mine.root / Store(mine).paper_rel(pid)).unlink()
    with pytest.raises(KBError, match="no paper"):
        contribute(mine, "paper", pid, "hall")


def test_a_card_from_another_card_prompt_is_not_reused_and_the_cost_is_shown(world):
    mine, hall = world["mine"], world["hall"]
    prompt = hall.root / "prompts" / "card.md"
    prompt.write_text(prompt.read_text() + "\nQuote more carefully.\n")
    pid = trust(mine)
    contribute(mine, "paper", pid, "hall")
    from acadus_kb.web import proposals as web_proposals
    p = only(web_proposals(type(hall)(hall.root))["open"])
    c = p["contribution"]["card"]
    assert c["action"] == "pay" and c["estimate_usd"] > 0 and "another card prompt" in c["reason"]
    assert "$" in p["rationale"] and "next sync cards it" in p["rationale"]
    out = approve(hall, p["id"])["applied"]
    assert out["card"] == "pending" and out["estimate_usd"] > 0
    fm = record(hall, pid)[0]
    assert not fm["extraction"]["stages"].get("card") and fm["contributed_by"] == ALICE
    valid(hall)


def test_with_the_pdf_the_quotes_are_checked_against_the_shared_kbs_own_text(world, tmp_path):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    pdf = paper_pdf(tmp_path / "mine-pdf", "a", arxiv="2401.00001v2")
    plan = contribute(mine, "paper", pid, "hall", pdf=str(pdf), plan=True)["plan"]
    assert plan["pdf"]["bytes"] == pdf.stat().st_size
    contribute(mine, "paper", pid, "hall", pdf=str(pdf))
    assert (hall.pdf_cache / f"{plan['pdf']['sha256']}.pdf").is_file(), "the PDF waits in the cache, outside git"
    out = approve(hall, only(proposals_of(hall))["id"])["applied"]
    assert out["card"] == "reused" and out["quotes_checked"] >= 3
    fm = record(hall, pid)[0]
    assert fm["extraction"]["text_source"] == "local-pdf" and fm["extraction"]["stages"]["card"]["reused"]["quotes_checked"] >= 3
    valid(hall)


def test_non_ascii_titles_and_quotes(world):
    mine, hall = world["mine"], world["hall"]
    pid = pid_by_title(mine, "Vertrauen")
    contribute(mine, "paper", pid, "hall")
    p = only(proposals_of(hall))
    assert UNICODE_TITLE in p["summary"]
    assert "Prozent" in (hall.root / "proposals" / "open" / f"{p['id']}.json").read_text(encoding="utf-8")
    out = approve(hall, p["id"])["applied"]
    fm, _ = record(hall, out["paper_id"])
    assert fm["title"] == UNICODE_TITLE and fm["authors"] == ["Jürgen Müller", "李 小龍"]
    assert "Vorschlägen" in fm["claims"][0]["evidence"] and "ü" in fm["source_ids"]["doi"]
    valid(hall)


# Concepts and challenges --------------------------------------------------------------------

def test_a_concept_is_added_with_its_definition_and_mapped_on_the_next_pull(world, run):
    mine, hall = world["mine"], world["hall"]
    plan = contribute(mine, "concept", "calibrated-trust", "hall", plan=True)["plan"]["payload"]["entry"]
    assert plan["parents"] == [{"label": "Human-AI interaction", "upstream": None}]
    filed = contribute(mine, "concept", "calibrated-trust", "hall")
    assert filed["status"] == "success"
    out = approve(hall, filed["proposal"])["applied"]
    slug = out["slug"]
    entry = next(e for e in Store(hall).registry("concept") if e["slug"] == slug)
    assert entry["label"] == "Calibrated trust" and entry["parents"] == ["human-ai-interaction"]
    assert entry["definition"].startswith("How well a person's reliance")
    cfm, _ = split_doc((hall.root / "concepts" / f"{slug}.md").read_text())
    assert cfm["contributed_by"] == ALICE and cfm["contributed_at"] == filed_at(hall, filed["proposal"])
    valid(hall)
    commit_all(hall, "approved")
    res = run("--kb", str(mine.root), "pull")
    assert res["_exit"] == 0 and res["contributions"]["mapped"][0]["object_id"] == slug, res
    rows = json.loads((mine.root / "registry" / "mappings" / "hall.json").read_text())
    row = next(r for r in rows if r["subject_id"] == "calibrated-trust")
    assert row["predicate_id"] == "skos:exactMatch" and row["mapping_justification"] == "semapv:ManualMappingCuration"
    assert row["author_id"] == ALICE and row["object_id"] == slug
    valid(mine)
    again = run("--kb", str(mine.root), "pull")
    assert "contributions" not in again and len(json.loads((mine.root / "registry" / "mappings" / "hall.json").read_text())) == len(rows)


def filed_at(kb, pid):
    return Store(kb).read_json(f"proposals/resolved/{pid}.json")["created_at"]


def test_a_challenge_goes_through_the_concepts_mapping(world):
    mine, hall = world["mine"], world["hall"]
    approve(hall, contribute(mine, "concept", "calibrated-trust", "hall")["proposal"])
    commit_all(hall, "concept")
    upstreams.pull(mine)
    from acadus_kb.contribute import after_pull
    after_pull(mine, {"upstreams": [{"name": "hall", "status": "pulled"}]})
    payload = contribute(mine, "challenge", "reliance-on-suggestions", "hall", plan=True)["plan"]["payload"]["entry"]
    assert payload["about"] == [{"label": "Calibrated trust", "upstream": "calibrated-trust"}]
    out = approve(hall, contribute(mine, "challenge", "reliance-on-suggestions", "hall")["proposal"])["applied"]
    entry = next(e for e in Store(hall).registry("challenge") if e["slug"] == out["slug"])
    assert entry["about"] == ["calibrated-trust"]
    valid(hall)


def test_a_concept_whose_parents_are_unknown_needs_a_choice(world):
    mine, hall = world["mine"], world["hall"]
    store = Store(mine)
    reg = store.registry("concept")
    reg.append({"slug": "review-bots", "label": "Review bots", "aliases": [], "definition": "Bots that review code.",
                "parents": ["calibrated-trust"], "related": [], "first_seen": "2026-10-16"})
    store.save_registry("concept", reg)
    from acadus_kb.records import refresh_vocabulary
    refresh_vocabulary(store)
    assert store.commit(Validator(mine))["status"] == "success"
    filed = contribute(mine, "concept", "review-bots", "hall")
    assert "approving needs one chosen" in only(proposals_of(hall), "contribute-concept")["rationale"]
    with pytest.raises(KBError, match="--target"):
        apply.approve(hall, filed["proposal"], user=MAINT)
    out = approve(hall, filed["proposal"], choice={"target": "human-ai-interaction"})["applied"]
    assert out["parents"] == ["human-ai-interaction"]
    valid(hall)


def test_a_concept_the_shared_kb_has_is_a_no_op(world):
    mine, hall = world["mine"], world["hall"]
    store = Store(mine)
    assert "human-ai-interaction" in {e["slug"] for e in store.registry("concept")}
    with pytest.raises(KBError, match="has no parents"):
        contribute(mine, "concept", "human-ai-interaction", "hall")
    approve(hall, contribute(mine, "concept", "calibrated-trust", "hall")["proposal"])
    again = contribute(mine, "concept", "calibrated-trust", "hall")
    assert again["status"] == "no-op" and again["existing"] == "calibrated-trust"


# Refusals -----------------------------------------------------------------------------------

@pytest.fixture
def good(world):
    payload, _ = paper_payload(world["mine"], trust(world["mine"]))
    return sanitize(payload)


TAMPER = {
    "a reading block": lambda p: p["paper"]["fields"].__setitem__("reading", {"status": "read"}),
    "a reading block in the card": lambda p: p["paper"]["card"]["metadata"].__setitem__("reading", {"status": "read"}),
    "a reading block in a claim": lambda p: p["paper"]["card"]["claims"][0].__setitem__("reading", {"priority": 1}),
    "a reading block as text": lambda p: p["paper"]["card"].__setitem__("summary", "Fine.\nreading:\n  status: read\n"),
    "notes as text": lambda p: p["paper"]["card"].__setitem__("conclusions", "x\n## Notes\nmy private thoughts"),
    "personal notes": lambda p: p["paper"].__setitem__("personal_notes", "mine"),
    "an added_at date": lambda p: p["paper"]["fields"].__setitem__("added_at", "2019-03-14"),
    "an extra field": lambda p: p.__setitem__("extra", 1),
    "an extra nested field": lambda p: p["paper"]["fields"]["source_ids"].__setitem__("zotero", "ZK"),
    "an extra card field": lambda p: p["paper"]["card"]["claims"][0].__setitem__("secret", "x"),
    "a path-like id": lambda p: p["paper"].__setitem__("paper_id", "../../etc/passwd"),
    "a slashed id": lambda p: p["paper"].__setitem__("paper_id", "a/b-abcdef"),
    "a huge title": lambda p: p["paper"]["fields"].__setitem__("title", "x" * 5000),
    "too many claims": lambda p: p["paper"]["card"].__setitem__("claims", p["paper"]["card"]["claims"] * 400),
    "a wrong format": lambda p: p.__setitem__("format", 2),
    "a card without its meta": lambda p: p["paper"].__setitem__("card_meta", None),
}


@pytest.mark.parametrize("what", sorted(TAMPER))
def test_tampered_payloads_are_refused(good, what, world):
    bad = copy.deepcopy(good)
    TAMPER[what](bad)
    with pytest.raises(ContributionError) as e:
        receive(world["hall"], bad, ALICE)
    assert e.value.status in (400, 413)
    assert proposals_of(world["hall"]) == []


def test_a_long_text_anywhere_is_413(good):
    bad = copy.deepcopy(good)
    bad["paper"]["card"]["claims"][0]["evidence"] = "q" * 20_001
    with pytest.raises(ContributionError) as e:
        sanitize(bad)
    assert e.value.status == 413 and "claims[0].evidence" in str(e.value)


def test_personal_state_is_named_in_the_refusal(good, world):
    bad = copy.deepcopy(good)
    bad["paper"]["card"]["claims"][0]["reading"] = {"status": "read"}
    with pytest.raises(ContributionError, match="personal state.*reading.*claims"):
        sanitize(bad)


def test_an_oversized_payload_is_413(good):
    bad = copy.deepcopy(good)
    bad["paper"]["team_notes"] = "y" * 99_000
    bad["paper"]["fields"]["abstract"] = "z" * 19_000
    bad["paper"]["card"]["claims"] = [dict(bad["paper"]["card"]["claims"][0], text="w" * 19_000) for _ in range(60)]
    with pytest.raises(ContributionError) as e:
        sanitize(bad)
    assert e.value.status == 413


def test_a_pdf_must_match_its_entry(world, tmp_path, good):
    hall = world["hall"]
    bad = copy.deepcopy(good)
    real = paper_pdf(tmp_path / "p", "a", arxiv="2401.00001v2")
    bad["paper"]["pdf"] = {"sha256": "0" * 64, "bytes": real.stat().st_size}
    with pytest.raises(ContributionError, match="does not match"):
        receive(hall, bad, ALICE, real)
    fake = tmp_path / "fake.pdf"
    fake.write_bytes(b"#!/bin/sh\necho no\n")
    import hashlib
    bad["paper"]["pdf"] = {"sha256": hashlib.sha256(fake.read_bytes()).hexdigest(), "bytes": fake.stat().st_size}
    with pytest.raises(ContributionError, match="not a PDF"):
        receive(hall, bad, ALICE, fake)
    with pytest.raises(ContributionError, match="did not arrive"):
        receive(hall, bad, ALICE, None)


def test_a_hand_edited_proposal_is_checked_again_before_it_is_applied(world):
    mine, hall = world["mine"], world["hall"]
    filed = contribute(mine, "paper", trust(mine), "hall")
    path = hall.root / "proposals" / "open" / f"{filed['proposal']}.json"
    data = json.loads(path.read_text())
    data["patch"]["fields"]["reading"] = {"status": "read", "priority": 9}
    path.write_text(json.dumps(data))
    res = apply.approve(hall, filed["proposal"], user=MAINT)
    assert res["outcome"] == "obsolete" and trust(mine) not in Store(hall).paper_ids()


def test_the_propose_tool_cannot_file_a_contribution(world):
    from acadus_kb.tools import file_external_proposal
    with pytest.raises(KBError, match="acadus-kb contribute"):
        file_external_proposal(world["hall"], "contribute-paper", {"contributor": "x@example.org"}, "r", [])


def test_a_busy_folder_upstream_says_so_and_files_nothing(world):
    mine, hall = world["mine"], world["hall"]
    with Lock(hall, "sync"):
        with pytest.raises(KBError, match="another acadus-kb writer"):
            contribute(mine, "paper", trust(mine), "hall")
    assert proposals_of(hall) == []


# The commands -------------------------------------------------------------------------------

def test_the_commands_print_json(world, run):
    mine, hall = world["mine"], world["hall"]
    pid = trust(mine)
    plan = run("--kb", str(mine.root), "contribute", "paper", pid, "--to", "hall", "--plan")
    assert plan["_exit"] == 0 and plan["plan"]["payload"]["kind"] == "paper"
    sent = run("--kb", str(mine.root), "contribute", "paper", pid, "--to", "hall")
    assert sent["_exit"] == 0 and sent["state"] == "open"
    listed = run("--kb", str(mine.root), "contributions")
    assert [(r["upstream"], r["kind"], r["item"], r["status"]) for r in listed["contributions"]] == [("hall", "paper", pid, "open")]
    approve(hall, sent["proposal"])
    listed = run("--kb", str(mine.root), "contributions", "--to", "hall")
    assert listed["contributions"][0]["status"] == "approved" and listed["contributions"][0]["result"] == {"paper_id": pid}
    assert read_log(mine)[0]["status"] == "approved"
    bad = run("--kb", str(mine.root), "contribute", "paper", "nope-abcdef", "--to", "hall")
    assert bad["_exit"] == 1 and "no paper" in bad["reason"]
    bad = run("--kb", str(mine.root), "contribute", "concept", "x", "--to", "nowhere")
    assert bad["_exit"] == 1 and "no upstream named" in bad["reason"]


def test_who_contributes_to_a_folder(world, monkeypatch):
    mine = world["mine"]
    monkeypatch.setenv("ACADUS_USER", "Carol@Example.org")
    res = contribute(mine, "paper", trust(mine), "hall", plan=True)
    assert res["plan"]["contributor"] == "carol@example.org"
    assert contribute(mine, "paper", trust(mine), "hall", user="dave@example.org", plan=True)["plan"]["contributor"] == "dave@example.org"
    monkeypatch.delenv("ACADUS_USER")
    from fedhelpers import git
    git(mine.root, "config", "user.email", "acadus-kb@localhost")
    with pytest.raises(KBError, match="say who is contributing"):
        contribute(mine, "paper", trust(mine), "hall", plan=True)


def test_the_card_is_published_to_the_paper_cache_before_it_is_sent(world, tmp_path):
    from acadus_kb.kb import KB
    from acadus_kb.llm import stage_version
    from acadus_kb.papercache import FolderBackend
    mine, hall = world["mine"], world["hall"]
    cache = tmp_path / "cache"
    for k in (mine, hall):
        cfg = k.root / "acadus-kb.toml"
        cfg.write_text(cfg.read_text() + f'\n[cache]\nbackend = "folder"\npath = "{cache}"\n')
    mine, hall = KB(mine.root), KB(hall.root)
    pid = trust(mine)
    plan = contribute(mine, "paper", pid, "hall", plan=True)["plan"]
    assert plan["cache_publish"] is True and not cache.exists(), "a plan publishes nothing"
    res = contribute(mine, "paper", pid, "hall")
    assert res["cache"] == {"status": "published"}
    fm, _ = record(mine, pid)
    rec = FolderBackend(cache).lookup_exact(fm["extraction"]["text_hash"], stage_version(mine, "card"))
    assert rec["producer"] == ALICE and len(rec["card"]["claims"]) == 2
    assert leaks(json.dumps(rec)) == [], "the cache record holds no personal state either"
    assert contribute(mine, "paper", pid, "hall", team_notes=True)["cache"] == {"status": "already-cached"}


def test_with_another_card_prompt_the_next_sync_cards_the_contributed_pdf(world, tmp_path):
    mine, hall = world["mine"], world["hall"]
    prompt = hall.root / "prompts" / "card.md"
    prompt.write_text(prompt.read_text() + "\nQuote more carefully.\n")
    pid = trust(mine)
    pdf = paper_pdf(tmp_path / "p", "a", arxiv="2401.00001v2")
    contribute(mine, "paper", pid, "hall", pdf=str(pdf))
    out = approve(hall, only(proposals_of(hall))["id"])["applied"]
    assert out["card"] == "pending"
    from contribscenario import MINE_SPECS
    p = provider(MINE_SPECS)
    res = sync(hall, offline=True, provider=p)
    assert res["status"] == "success", res
    assert len([c for c in p.calls if c["stage"] == "card" and "Trust Calibration" in c["anchor"]]) == 1, \
        "this knowledge base pays for its own card (its own paper is stale under the new prompt too)"
    fm = record(hall, pid)[0]
    assert fm["extraction"]["text_source"] == "local-pdf" and "reused" not in fm["extraction"]["stages"]["card"]
    assert fm["contributed_by"] == ALICE
