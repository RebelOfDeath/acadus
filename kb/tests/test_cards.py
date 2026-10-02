"""The card stage with evidence validation; registry, pending queue,
promotion; alias adjudication and add-alias proposals; idempotent sync;
validate; sync --plan with a cost estimate."""
import json

from helpers import LOREM, FakeModel, make_pdf

from acadus_kb.kb import Store, load_run_logs
from acadus_kb.pipeline import sync
from acadus_kb.providers.scripted import ScriptedProvider

TEXTS = {
    "calib": ("Trust Calibration in Code Assistants", ["Ada Lovelace"], {
        "Abstract": "We examine trust in assistants. " + LOREM,
        "1 Introduction": "Trust calibration describes how well reliance on an assistant matches its actual reliability. " + LOREM * 2,
        "2 Results": "Developers over-relied on suggestions in 41 percent of observed sessions across both teams. " + LOREM * 2,
        "3 Limitations": "The sample of twelve developers limits generalization. " + LOREM,
    }),
    "reliance": ("Measuring Reliance on Generated Code", ["Grace Hopper"], {
        "Abstract": "We measure reliance. " + LOREM,
        "1 Introduction": "We measure trust calibration by comparing acceptance with correctness of the suggestions. " + LOREM * 2,
        "2 Results": "Acceptance rates exceeded correctness rates for novice developers in every condition we tested. " + LOREM * 2,
    }),
    "onboard": ("Onboarding Newcomers With Chat Assistants", ["Barbara Liskov"], {
        "Abstract": "We study onboarding. " + LOREM,
        "1 Introduction": "Newcomers calibrated their reliance on the chat assistant after a week of onboarding tasks. " + LOREM * 2,
    }),
    "bogus": ("Bogus Extraction Target Paper", ["Nobody Known"], {
        "Abstract": "Nothing here matches. " + LOREM,
    }),
}

TRUST_DEF = "How well a person's reliance on an AI system matches the system's actual reliability."

SPECS = {
    "Calibration": {
        "concepts": [
            {"label": "Trust calibration", "needle": "Trust calibration describes", "relation": "introduces",
             "definition": TRUST_DEF, "parents": ["Human-AI interaction"]},
            {"label": "Invented concept", "evidence": "this sentence does not appear anywhere in the paper text at all"},
        ],
        "claims": [{"text": "Developers over-relied on suggestions in 41% of sessions.", "needle": "Developers over-relied",
                    "strength": "reported-statistic"}],
    },
    "Reliance": {
        "concepts": [{"label": "trust calibration", "needle": "We measure trust calibration", "relation": "evaluates",
                      "definition": TRUST_DEF, "parents": ["Human-AI interaction"]}],
        "claims": [{"text": "Acceptance exceeded correctness for novices.", "needle": "Acceptance rates exceeded"}],
    },
    "Onboarding": {
        "concepts": [{"label": "Calibrated reliance", "needle": "Newcomers calibrated their reliance",
                      "definition": "Reliance adjusted to the assistant's reliability.", "parents": ["Human-AI interaction"]}],
    },
    "Bogus": {
        "concepts": [{"label": f"Fake {i}", "evidence": f"fabricated quote number {i} that is nowhere in the paper"} for i in range(3)],
    },
}


def add_papers(kb, tmp_path, keys):
    for k in keys:
        title, authors, sections = TEXTS[k]
        make_pdf(kb.root / "inbox" / f"{k}.pdf", title, authors, sections)


def test_cards_promotion_and_idempotency(kb, run, tmp_path):
    add_papers(kb, tmp_path, ["calib", "reliance"])
    model = FakeModel(SPECS)
    provider = ScriptedProvider(model)
    res = sync(kb, offline=True, provider=provider)
    assert res["status"] == "success", res
    assert res["card"]["written"] == 2
    assert res["resolve"]["promoted_concepts"] == ["human-ai-interaction", "trust-calibration"]

    store = Store(kb)
    reg = {e["slug"]: e for e in store.registry("concept")}
    assert reg["trust-calibration"]["parents"] == ["human-ai-interaction"]
    assert reg["human-ai-interaction"].get("root") is True
    linked = {fm["paper_id"]: [c["slug"] for c in fm["concepts"]] for _, fm, _ in store.papers()}
    assert all(v == ["trust-calibration"] for v in linked.values()), linked
    cfm, _ = store.doc("concepts/trust-calibration.md")
    assert cfm["paper_count"] == 2

    # Claims got stable ids and the paper id followed the firmed-up metadata.
    fm = next(fm for _, fm, _ in store.papers() if fm["title"].startswith("Trust Calibration"))
    assert fm["claims"][0]["id"] == fm["paper_id"] + "#c1"
    assert fm["paper_id"].startswith("lovelace")

    # The fabricated item was dropped and is visible in the run log.
    rejected = [r for log in load_run_logs(kb) for r in log["rejected_items"]]
    assert any(r["key"] == "Invented concept" for r in rejected)
    assert not any("Invented concept" in c["slug"] for c in store.registry("concept"))
    assert run("validate")["status"] == "success"

    # Running sync twice does nothing the second time.
    calls = len(provider.calls)
    head = kb.git("rev-parse", "HEAD").stdout
    res2 = sync(kb, offline=True, provider=provider)
    assert res2["status"] == "success"
    assert len(provider.calls) == calls
    assert res2["card"]["planned"] == 0
    assert res2["git"]["status"] == "nothing-to-commit"
    assert kb.git("rev-parse", "HEAD").stdout == head
    plan = run("sync", "--plan", "--offline")
    assert plan["plan"]["cards_new"] == 0 and plan["plan"]["cards_stale"] == 0


def test_adjudication_files_add_alias_and_approval_links(kb, run, tmp_path):
    add_papers(kb, tmp_path, ["calib", "reliance"])
    sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS)))
    add_papers(kb, tmp_path, ["onboard"])

    def adjudicate(pack):
        out = []
        for c in pack["candidates"]:
            assert any(n["slug"] == "trust-calibration" for n in c["nearest_registry"])
            out.append({"key": c["key"], "same_as_registry": "trust-calibration" if "calibrated" in c["key"] else "nonexistent-slug",
                        "same_as_pending": None, "reason": "same idea"})
        return {"decisions": out}

    provider = ScriptedProvider(FakeModel(SPECS, adjudicate=adjudicate))
    res = sync(kb, offline=True, provider=provider)
    assert res["status"] == "success", res
    assert len(res["adjudicate"]["proposals"]) == 1
    store = Store(kb)
    entry = store.pending()["concepts"]["calibrated reliance"]
    assert entry["possible_alias_of"] == "trust-calibration"
    props = run("proposals", "list")["proposals"]
    assert [p["kind"] for p in props] == ["add-alias"]

    res = run("proposals", "approve", props[0]["id"])
    assert res["status"] == "success", res
    store = Store(kb)
    assert "calibrated reliance" not in store.pending()["concepts"]
    reg = {e["slug"]: e for e in store.registry("concept")}
    assert "Calibrated reliance" in reg["trust-calibration"]["aliases"]
    onboard = next(fm for _, fm, _ in store.papers() if fm["title"].startswith("Onboarding"))
    assert [c["slug"] for c in onboard["concepts"]] == ["trust-calibration"]
    assert store.list("proposals/resolved", ".json")
    assert run("validate")["status"] == "success"
    # The alias now expands searches.
    hits = run("search", "calibrated reliance", "--kind", "concept")["results"]
    assert hits and hits[0]["id"] == "trust-calibration"


def test_rejected_card_is_retried_once_then_left_for_next_sync(kb, tmp_path):
    add_papers(kb, tmp_path, ["bogus"])
    provider = ScriptedProvider(FakeModel(SPECS))
    res = sync(kb, offline=True, provider=provider)
    assert res["card"]["retried"] == 1 and len(res["card"]["failed"]) == 1
    assert sum(1 for c in provider.calls if c["stage"] == "card") == 2
    assert "rejected" in provider.calls[1]["user_text"].split("=== PAPER TEXT ===")[0]
    fm = next(fm for _, fm, _ in Store(kb).papers())
    assert "card" not in fm["extraction"]["stages"]
    rejected = [r for log in load_run_logs(kb) for r in log["rejected_items"]]
    assert sum(1 for r in rejected if r["card_rejected"]) == 6


def test_prompt_change_marks_cards_stale_and_stale_limit_caps(kb, run, tmp_path):
    add_papers(kb, tmp_path, ["calib", "reliance"])
    provider = ScriptedProvider(FakeModel(SPECS))
    sync(kb, offline=True, provider=provider)
    prompt = kb.root / "prompts" / "card.md"
    prompt.write_text(prompt.read_text() + "\nBe concise.\n")
    plan = run("sync", "--plan", "--offline")["plan"]
    assert plan["cards_stale"] == 2 and plan["estimated_cost_usd"] > 0
    res = sync(kb, offline=True, provider=provider, stale_limit=1)
    assert res["card"]["written"] == 1 and res["card"]["stale_deferred"] == 1
    # Claim ids are stable across the re-extraction.
    for _, fm, _ in Store(kb).papers():
        assert [c["id"] for c in fm["claims"]] == [fm["paper_id"] + "#c1"]


def test_run_log_records_cost_and_calibrates_plan(kb, run, tmp_path):
    add_papers(kb, tmp_path, ["calib"])
    sync(kb, offline=True, provider=ScriptedProvider(FakeModel(SPECS), cost_per_call=0.05))
    logs = load_run_logs(kb)
    calls = [c for log in logs for c in log["calls"]]
    assert calls and all(c["total_cost_usd"] == 0.05 and c["estimated_cost_usd"] > 0 for c in calls)
    add_papers(kb, tmp_path, ["reliance"])
    plan = run("sync", "--plan", "--offline")["plan"]
    assert plan["calibration"] is not None
    assert json.dumps(plan)
