"""The delta stage: a paper added to a knowledge base that already has papers
gets a breakdown of what it changes, citing only its fact pack; papers from
the initial population do not, and their files render as before."""

from helpers import FakeModel
from test_challenges import SPECS, paper

from acadus_kb.delta import delta_command
from acadus_kb.kb import Store, load_run_logs
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider
from acadus_kb.render import DELTA, split_paper_body


def initial(kb):
    paper(kb, "r1", "Raiser One Study", "Ada Lovelace", "Future work should examine requirements engineering with assistants in real teams.")
    paper(kb, "r2", "Raiser Two Study", "Grace Hopper", "Testing and deployment remain unexamined by the studies we reviewed so far.")
    paper(kb, "ad", "Addresser Study", "Barbara Liskov", "We evaluate assistance during testing with forty professional testers in two companies.")
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS)))
    assert res["status"] == "success" and "delta" not in res, res


def delta_answer(seen):
    def synth(stage, pack):
        if stage != "delta":
            return {"established": [], "contested": [], "recent_shifts": []} if stage == "synth_concept" else \
                {"narrative": "", "status_proposal": None}
        seen.append(pack)
        near = [n["paper_id"] for n in pack["neighbours"]]
        claim = pack["neighbours"][0]["claims"][0]["id"]
        return {"headline": "It is the first to study deployment.",
                "method": [{"text": f"Unlike {near[0]}, it follows teams in deployment.", "papers": near[:1], "claims": []}],
                "results": [{"text": "Consistent with the earlier gap finding.", "relation": "agrees", "papers": near[:1], "claims": [claim]}],
                "takeaways": [{"text": "Deployment is now evidenced, not only raised.", "papers": [], "claims": []}],
                "already_known": []}
    return synth


def test_new_paper_after_initialisation_gets_a_delta(kb, run):
    initial(kb)
    before = {rel: kb.path(rel).read_text() for rel, _, _ in Store(kb).papers()}
    paper(kb, "lr", "Late Raiser Study", "Frances Allen", "Deployment support is still an open problem for assistant research.")
    seen = []
    res = sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS, synth=delta_answer(seen))))
    assert res["status"] == "success", res
    assert len(res["delta"]["written"]) == 1 and len(seen) == 1
    new_id = res["delta"]["written"][0]
    assert seen[0]["new_paper"]["paper_id"] == new_id
    assert {n["paper_id"] for n in seen[0]["neighbours"]} and new_id not in {n["paper_id"] for n in seen[0]["neighbours"]}

    store = Store(kb)
    fm, body = store.doc(store.paper_rel(new_id))
    assert fm["delta"]["headline"].startswith("It is the first")
    assert fm["delta"]["results"][0]["relation"] == "agrees" and fm["delta"]["compared"]
    section = split_paper_body(body)[DELTA]
    assert "### How the method differs" in section and "*agrees*" in section and "[[papers/" in section
    # The initial papers have no breakdown, and their files are unchanged apart from the rendered links.
    for rel, text in before.items():
        assert f"## {DELTA}" not in kb.path(rel).read_text()
    assert run("validate")["status"] == "success"


def test_delta_with_foreign_id_is_rejected_and_command_backfills(kb):
    initial(kb)

    def bad(stage, pack):
        return {"headline": "x", "method": [{"text": "Invented.", "papers": ["madeup2020paper-zzzzzz"], "claims": []}],
                "results": [], "takeaways": [], "already_known": []}
    target = next(fm["paper_id"] for _, fm, _ in Store(kb).papers())
    res = delta_command(kb, [target], provider=ScriptedProvider(FakeModel(SPECS, synth=bad)))
    assert res["written"] == [] and res["skipped"] == [target]
    assert any("madeup2020paper-zzzzzz" in r["reason"] for log in load_run_logs(kb) for r in log["rejected_items"])

    seen = []
    res = delta_command(kb, [], missing=True, provider=ScriptedProvider(FakeModel(SPECS, synth=delta_answer(seen))))
    assert res["status"] == "success" and len(res["written"]) == 3
