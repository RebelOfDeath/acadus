"""Concept state, challenge narratives and status proposals, briefs,
contradictions. Every id a synthesis cites must come from its fact pack."""

from helpers import FakeModel
from test_challenges import SPECS, paper

from acadus_kb.ids import paper_id_pattern
from acadus_kb.kb import Store, load_run_logs
from acadus_kb.markdown import get_block, split_doc
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider
from acadus_kb.synth import brief, synth_command

SLUG = "evaluating-ai-assistance-beyond-the-implementation-stage"


def setup(kb):
    paper(kb, "r1", "Raiser One Study", "Ada Lovelace", "Future work should examine requirements engineering with assistants in real teams.")
    paper(kb, "r2", "Raiser Two Study", "Grace Hopper", "Testing and deployment remain unexamined by the studies we reviewed so far.")
    paper(kb, "ad", "Addresser Study", "Barbara Liskov", "We evaluate assistance during testing with forty professional testers in two companies.")
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS)))
    assert res["status"] == "success", res
    store = Store(kb)
    return {fm["title"].split()[0] + fm["title"].split()[1]: fm for _, fm, _ in store.papers()}


def test_concept_synthesis_cites_only_the_fact_pack(kb, run):
    papers = setup(kb)
    ids = sorted(fm["paper_id"] for fm in papers.values())
    claim = papers["RaiserOne"]["claims"][0]["id"]

    def synth(stage, pack):
        assert stage == "synth_concept"
        assert {p["paper_id"] for p in pack["papers"]} == set(ids)
        return {"established": [{"text": f"All three papers study reliance, see {ids[0]}.", "papers": ids, "claims": [claim]}],
                "contested": [], "recent_shifts": [{"text": "Testing is now studied.", "papers": [papers["AddresserStudy"]["paper_id"]], "claims": []}]}
    res = synth_command(kb, "concept", "trust-calibration", stale=False, provider=ScriptedProvider(FakeModel(SPECS, synth=synth)))
    assert res["status"] == "success" and res["written"] == ["concept:trust-calibration"], res
    text = kb.path("concepts/trust-calibration.md").read_text()
    block = get_block(text, "synthesis")
    assert "### Established" in block and f"[[papers/{ids[0]}]]" in block and f"`{claim}`" in block
    fm, _ = split_doc(text)
    assert fm["synthesis"]["paper_count"] == 3 and fm["synthesis"]["input_hash"].startswith("sha256:")
    assert run("validate")["status"] == "success"
    assert run("sync", "--plan", "--offline")["plan"]["synth_stale"] == 0


def test_synthesis_with_foreign_id_is_rejected(kb):
    setup(kb)

    def synth(stage, pack):
        return {"established": [{"text": "Invented.", "papers": ["madeup2020paper-zzzzzz"], "claims": []}],
                "contested": [], "recent_shifts": []}
    provider = ScriptedProvider(FakeModel(SPECS, synth=synth))
    res = synth_command(kb, "concept", "trust-calibration", stale=False, provider=provider)
    assert res["written"] == []
    assert len(provider.calls) == 2  # rejected, retried once with the bad ids, rejected again
    assert "_No synthesis yet" in get_block(kb.path("concepts/trust-calibration.md").read_text(), "synthesis")
    rejected = [r for log in load_run_logs(kb) for r in log["rejected_items"]]
    assert any("madeup2020paper-zzzzzz" in r["reason"] for r in rejected)


def test_challenge_status_proposal_lists_exactly_the_justifying_papers(kb, run):
    papers = setup(kb)
    addresser = papers["AddresserStudy"]["paper_id"]
    raiser = papers["RaiserOne"]["paper_id"]

    def synth(stage, pack):
        assert stage == "synth_challenge" and pack["challenge"]["status"] == "active"
        return {"narrative": f"{addresser} addresses what {raiser} raised.", "papers": [addresser, raiser],
                "status_proposal": {"status": "addressed", "rationale": "The testing study covers it.", "papers": [addresser, raiser]}}
    res = synth_command(kb, "challenge", SLUG, stale=False, provider=ScriptedProvider(FakeModel(SPECS, synth=synth)))
    assert res["status"] == "success" and len(res["proposals"]) == 1, res
    props = run("proposals", "list")["proposals"]
    prop = run("proposals", "show", props[0]["id"])["proposal"]
    assert prop["kind"] == "challenge-status"
    assert prop["patch"] == {"slug": SLUG, "status": "addressed", "papers": [addresser]}
    assert [e["paper_id"] for e in prop["evidence"]] == [addresser] and prop["evidence"][0]["stance"] == "addresses"
    narrative = get_block(kb.path(f"challenges/{SLUG}.md").read_text(), "synthesis")
    assert f"[[papers/{addresser}]]" in narrative
    assert run("validate")["status"] == "success"


def test_brief_ids_resolve_to_its_fact_pack(kb):
    papers = setup(kb)
    some = papers["RaiserOne"]["paper_id"]

    def synth(stage, pack):
        assert stage == "brief"
        assert pack["concepts"]["created"] and pack["challenges"]["moved"]
        return {"opening": f"Three papers arrived, including {some}.", "new_papers": "Grouped by concept below.",
                "concepts": "Two concepts are new.", "challenges": "One challenge moved.", "contradictions": "", "queue": ""}
    res = brief(kb, since="2000-01-01", provider=ScriptedProvider(FakeModel(SPECS, synth=synth)))
    assert res["status"] == "success" and res["prose"] is True
    text = kb.path(res["path"]).read_text()
    fm, body = split_doc(text)
    assert fm["human_owned"] is True and set(fm["papers"]) == {p["paper_id"] for p in papers.values()}
    store = Store(kb)
    known = set(store.paper_ids()) | {c["id"] for _, p, _ in store.papers() for c in p["claims"]}
    cited = {m.group(0) for m in paper_id_pattern().finditer(body)}
    assert cited and cited <= known
    assert f"[[papers/{some}]]" in body and "## Challenges" in body and "## Reading queue" in body
    # A second brief never overwrites the first: briefs are human-owned once written.
    res2 = brief(kb, since="2000-01-01", offline=True)
    assert res2["path"] != res["path"] and kb.path(res["path"]).read_text() == text


def test_auto_synthesis_on_threshold(kb):
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace("concept_threshold_step = 5", "concept_threshold_step = 2"))
    from acadus_kb.kb import KB
    kb = KB(kb.root)
    calls = []

    def synth(stage, pack):
        calls.append(stage)
        if stage == "synth_concept":
            return {"established": [], "contested": [], "recent_shifts": []}
        return {"narrative": "Raised.", "papers": [], "status_proposal": {"status": "none", "rationale": "", "papers": []}}
    paper(kb, "r1", "Raiser One Study", "Ada Lovelace", "Future work should examine requirements engineering with assistants in real teams.")
    paper(kb, "r2", "Raiser Two Study", "Grace Hopper", "Testing and deployment remain unexamined by the studies we reviewed so far.")
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS, synth=synth)))
    assert "concept:trust-calibration" in res["synth"]["written"], res["synth"]
    n = len(calls)
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS, synth=synth)))
    assert len(calls) == n
