"""Model changes and stale results: a model change alone never marks a stage
result stale, old-style versions (model inside the hash) stay current, a prompt
change still makes cards stale, and `recard` re-runs cards on purpose."""
import json
import re
from types import SimpleNamespace

import pytest
from helpers import FakeModel
from test_cards import SPECS, add_papers

from acadus_kb import llm, metadata
from acadus_kb.card import build_input, card_status, older_model_cards, paper_text
from acadus_kb.config import DEFAULTS, TEMPLATE, Config
from acadus_kb.kb import KB, KBError, Store
from acadus_kb.llm import CODE_VERSIONS, calibration, estimate_cost, stage_model
from acadus_kb.markdown import join_doc, split_doc
from acadus_kb.net import Net, Offline
from acadus_kb.pipeline import sync
from acadus_kb.plan import make_plan
from acadus_kb.providers.scripted import ScriptedProvider
from acadus_kb.recard import recard
from acadus_kb.util import hex_hash

OLD_DEFAULT = "claude-sonnet-5"
NEW_DEFAULT = "claude-sonnet-5-5"


def old_style_version(kb, stage: str, model: str, prefix: str | None = None) -> str:
    """The version string releases before the model-free rule wrote, computed
    with the old formula and not with acadus_kb.llm."""
    prompt = (kb.root / "prompts" / f"{stage}.md").read_text()
    schema = json.dumps(json.loads((kb.root / "schema" / f"{stage}.schema.json").read_text()), sort_keys=True)
    return f"{prefix or stage}-{hex_hash(prompt, schema, model, CODE_VERSIONS[stage])}"


def edit_card_records(kb, fn) -> None:
    for rel, _fm, _ in Store(kb).papers():
        path = kb.root / rel
        fm, body = split_doc(path.read_text())
        fn(fm["extraction"]["stages"]["card"])
        path.write_text(join_doc(fm, body))


def set_model(kb, **models) -> KB:
    cfg = kb.root / "acadus-kb.toml"
    text = cfg.read_text()
    for key, model in models.items():
        text = text.replace(f'{key} = "{NEW_DEFAULT}"', f'{key} = "{model}"')
    cfg.write_text(text)
    return KB(kb.root)


def carded(kb, tmp_path, keys=("calib", "reliance")):
    add_papers(kb, tmp_path, list(keys))
    provider = ScriptedProvider(FakeModel(SPECS))
    res = sync(kb, offline=True, provider=provider)
    assert res["status"] == "success" and res["card"]["written"] == len(keys), res
    return provider


def card_calls(provider) -> int:
    return sum(1 for c in provider.calls if c["stage"] == "card")


def plan(kb) -> dict:
    return make_plan(kb, offline=True)["plan"]


# Stage records ---------------------------------------------------------------------------

def test_card_records_store_the_model_and_a_model_free_version(kb, tmp_path):
    carded(kb, tmp_path)
    prompt = (kb.root / "prompts" / "card.md").read_text()
    schema = json.dumps(json.loads((kb.root / "schema" / "card.schema.json").read_text()), sort_keys=True)
    for _, fm, _ in Store(kb).papers():
        st = fm["extraction"]["stages"]["card"]
        assert st["model"] == NEW_DEFAULT
        assert st["version"] == f"card-{hex_hash(prompt, schema, CODE_VERSIONS['card'])}"


# Old-style versions stay current ----------------------------------------------------------

@pytest.mark.parametrize("old_model, configured", [
    (OLD_DEFAULT, None),                    # the previous default, which is in the pricing table
    ("claude-opus-5-5", None),              # another priced model
    ("vendor/custom", "vendor/custom"),     # an unpriced model that is the configured one
])
def test_an_old_style_card_version_counts_as_current(kb, tmp_path, old_model, configured):
    provider = carded(kb, tmp_path)

    def to_old(st):
        st["version"] = old_style_version(kb, "card", old_model)
        st.pop("model")
    edit_card_records(kb, to_old)
    kb = set_model(kb, model_card=configured) if configured else KB(kb.root)
    for _, fm, _ in Store(kb).papers():
        assert card_status(kb, fm) is None
    p = plan(kb)
    assert p["cards_stale"] == 0 and p["cards_new"] == 0 and p["cards_planned"] == 0
    calls = card_calls(provider)
    res = sync(kb, offline=True, provider=provider)
    assert res["card"]["planned"] == 0 and card_calls(provider) == calls


def test_an_old_style_version_with_a_recorded_model_is_checked_against_that_model(kb, tmp_path):
    carded(kb, tmp_path)

    def recorded(st):
        st["version"] = old_style_version(kb, "card", "claude-opus-5-5")
        st["model"] = "claude-opus-5-5"
    edit_card_records(kb, recorded)
    assert plan(KB(kb.root))["cards_stale"] == 0

    def mismatched(st):
        st["model"] = OLD_DEFAULT  # the version was computed with opus, the record says sonnet
    edit_card_records(kb, mismatched)
    assert plan(KB(kb.root))["cards_stale"] == 2


def test_an_old_style_version_for_an_unknown_model_is_stale(kb, tmp_path):
    carded(kb, tmp_path)

    def to_old(st):
        st["version"] = old_style_version(kb, "card", "a-model-nobody-listed")
        st.pop("model")
    edit_card_records(kb, to_old)
    assert plan(KB(kb.root))["cards_stale"] == 2


def test_changing_model_card_yields_zero_stale_cards(kb, tmp_path):
    provider = carded(kb, tmp_path)
    for model in ("claude-opus-5-5", "vendor/never-seen"):
        kb = _replace_card_model(kb, model)
        p = plan(kb)
        assert p["cards_stale"] == 0 and p["cards_new"] == 0 and p["cards_planned"] == 0, model
        res = sync(kb, offline=True, provider=provider)
        assert res["card"]["planned"] == 0
    assert card_calls(provider) == 2


def _replace_card_model(kb, model):
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(re.sub(r'model_card = "[^"]+"', f'model_card = "{model}"', cfg.read_text()))
    return KB(kb.root)


def test_changing_the_card_prompt_makes_cards_stale(kb, tmp_path):
    provider = carded(kb, tmp_path)
    prompt = kb.root / "prompts" / "card.md"
    prompt.write_text(prompt.read_text() + "\nQuote the shortest sufficient passage.\n")
    kb = KB(kb.root)
    assert plan(kb)["cards_stale"] == 2
    calls = card_calls(provider)
    res = sync(kb, offline=True, provider=provider)
    assert res["card"]["stale"] == 2 and card_calls(provider) == calls + 2
    assert plan(kb)["cards_stale"] == 0


def test_changing_the_card_schema_or_code_version_makes_cards_stale(kb, tmp_path, monkeypatch):
    carded(kb, tmp_path)
    monkeypatch.setitem(llm.CODE_VERSIONS, "card", "4")
    assert plan(KB(kb.root))["cards_stale"] == 2
    monkeypatch.setitem(llm.CODE_VERSIONS, "card", "3")
    assert plan(KB(kb.root))["cards_stale"] == 0
    schema = kb.root / "schema" / "card.schema.json"
    data = json.loads(schema.read_text())
    data["properties"]["summary"]["description"] = "One paragraph."
    schema.write_text(json.dumps(data))
    assert plan(KB(kb.root))["cards_stale"] == 2


def test_old_style_claim_pair_keys_do_not_trigger_pairing_again(kb, tmp_path, monkeypatch):
    from test_links import PAPERS, X_DOI, claim_links
    from test_links import SPECS as LINK_SPECS

    from acadus_kb.link import _claims_pack
    from helpers import LOREM, make_pdf
    for key, (title, author, doi, sentence) in PAPERS.items():
        make_pdf(kb.root / "inbox" / f"{key}.pdf", title, [author], {
            "Abstract": f"{title}. " + LOREM, "1 Introduction": sentence + " " + LOREM}, doi=doi)

    def refuse(self, url, **kw):
        raise Offline(url)
    monkeypatch.setattr(Net, "request", refuse)
    refs = {"10.5555/r1": [{"doi": X_DOI}], "10.5555/r2": [{"doi": X_DOI}], "10.5555/r3": [{"title": "Target study of review latency"}]}
    monkeypatch.setattr(metadata, "openalex_references",
                        lambda net, ids: ([{"arxiv": None, "openalex": None, "s2": None, "year": None, "title": None, **r}
                                           for r in refs.get(ids.get("doi"), [])], 7) if ids.get("doi") else (None, None))
    provider = ScriptedProvider(FakeModel(LINK_SPECS, claim_links=claim_links))
    res = sync(kb, offline=False, provider=provider)
    assert res["link"]["claim_pairs_called"] == 1

    store = Store(kb)
    papers = {fm["paper_id"]: (rel, fm) for rel, fm, _ in store.papers()}
    rewritten = 0
    for rel, fm in papers.values():
        record = fm["extraction"]["stages"].get("claimlinks")
        if not record:
            continue
        assert record["model"] == NEW_DEFAULT
        for dst_pid in list(record["pairs"]):
            relation = next(r["relation"] for r in fm["related_work"] if r["paper_id"] == dst_pid)
            old_version = old_style_version(kb, "claim_links", OLD_DEFAULT, prefix="claims")
            record["pairs"][dst_pid] = hex_hash(old_version, relation, json.dumps(_claims_pack(fm)),
                                                json.dumps(_claims_pack(papers[dst_pid][1])), n=12)
            rewritten += 1
        path = kb.root / rel
        _, body = split_doc(path.read_text())
        path.write_text(join_doc(fm, body))
    assert rewritten == 1
    kb = set_model(kb, model_light=NEW_DEFAULT)
    res2 = sync(kb, offline=False, provider=provider)
    assert res2["link"]["claim_pairs_called"] == 0


# Which cards came from another model --------------------------------------------------------

def test_plan_reports_cards_from_an_older_model_with_the_models(kb, tmp_path):
    carded(kb, tmp_path)
    assert plan(kb)["cards_older_model"] == {"count": 0, "models": {}}
    kb = _replace_card_model(kb, "claude-opus-5-5")
    p = plan(kb)
    assert p["cards_older_model"] == {"count": 2, "models": {NEW_DEFAULT: 2}}
    assert p["cards_stale"] == 0


def test_the_model_of_an_old_style_card_is_inferred_from_its_version(kb, tmp_path):
    carded(kb, tmp_path)

    def to_old(st):
        st["version"] = old_style_version(kb, "card", OLD_DEFAULT)
        st.pop("model")
    edit_card_records(kb, to_old)
    kb = KB(kb.root)
    assert set(older_model_cards(kb, Store(kb)).values()) == {OLD_DEFAULT}
    assert plan(kb)["cards_older_model"] == {"count": 2, "models": {OLD_DEFAULT: 2}}


def test_a_card_with_an_unknowable_model_is_not_counted_as_older(kb, tmp_path):
    carded(kb, tmp_path)
    edit_card_records(kb, lambda st: st.pop("model"))
    assert plan(KB(kb.root))["cards_older_model"]["count"] == 0


def test_cli_plan_prints_the_older_model_line(kb, run, tmp_path, capsys):
    carded(kb, tmp_path)
    _replace_card_model(kb, "claude-opus-5-5")
    from acadus_kb.cli import main
    assert main(["sync", "--plan", "--offline"]) == 0
    out = capsys.readouterr().out
    assert "Cards from other models: 2" in out and f"{NEW_DEFAULT}: 2" in out and "recard" in out


# recard ------------------------------------------------------------------------------------

def test_recard_needs_a_scope_and_known_ids(kb, tmp_path):
    carded(kb, tmp_path)
    with pytest.raises(KBError, match="--older-than-model, --only"):
        recard(kb)
    with pytest.raises(KBError, match="no such paper: nope"):
        recard(kb, ids=["nope"])


def test_recard_older_than_model_redoes_exactly_the_older_cards(kb, tmp_path):
    provider = carded(kb, tmp_path)
    res = recard(kb, older_than_model=True, provider=provider)
    assert res["status"] == "nothing-to-do" and card_calls(provider) == 2
    kb = _replace_card_model(kb, "claude-opus-5-5")
    res = recard(kb, older_than_model=True, provider=provider)
    assert res["status"] == "success", res
    assert res["card"]["written"] == 2 and card_calls(provider) == 4
    assert res["recard"]["count"] == 2 and res["recard"]["target_model"] == "claude-opus-5-5"
    assert {c["model"] for c in provider.calls if c["stage"] == "card"} == {NEW_DEFAULT, "claude-opus-5-5"}
    for _, fm, _ in Store(kb).papers():
        assert fm["extraction"]["stages"]["card"]["model"] == "claude-opus-5-5"
    assert recard(kb, older_than_model=True, provider=provider)["status"] == "nothing-to-do"
    assert plan(kb)["cards_older_model"]["count"] == 0


def test_recard_only_touches_the_named_paper(kb, tmp_path):
    provider = carded(kb, tmp_path)
    kb = _replace_card_model(kb, "claude-opus-5-5")
    pids = sorted(fm["paper_id"] for _, fm, _ in Store(kb).papers())
    res = recard(kb, ids=[pids[0]], provider=provider)
    assert res["card"]["written"] == 1 and card_calls(provider) == 3
    models = {fm["paper_id"]: fm["extraction"]["stages"]["card"]["model"] for _, fm, _ in Store(kb).papers()}
    assert models == {pids[0]: "claude-opus-5-5", pids[1]: NEW_DEFAULT}
    # --only together with --older-than-model is the intersection.
    res = recard(kb, ids=pids, older_than_model=True, provider=provider)
    assert res["recard"]["papers"] == [pids[1]]


def test_recard_skips_human_reviewed_cards(kb, tmp_path):
    provider = carded(kb, tmp_path)
    rel = next(rel for rel, _fm, _ in Store(kb).papers())
    fm, body = split_doc((kb.root / rel).read_text())
    fm["human_reviewed"] = True
    (kb.root / rel).write_text(join_doc(fm, body))
    kb.git("add", "-A")
    kb.git("commit", "-qm", "review by hand")
    res = recard(kb, everything=True, provider=provider)
    assert res["recard"]["count"] == 1 and res["recard"]["skipped"]["human_reviewed"] == [fm["paper_id"]]
    assert card_calls(provider) == 3


def test_recard_plan_cost_equals_the_sync_plan_estimate(kb, tmp_path):
    provider = carded(kb, tmp_path)
    prompt = kb.root / "prompts" / "card.md"
    prompt.write_text(prompt.read_text() + "\nMore care.\n")
    kb = KB(kb.root)
    via_sync = make_plan(kb, offline=True)["plan"]
    via_recard = recard(kb, everything=True, plan=True, offline=True, provider=provider)
    assert via_sync["cards_stale"] == 2
    assert via_recard["status"] == "success"
    assert via_recard["plan"]["estimated_cost_usd"] == via_sync["estimated_cost_usd"]
    assert via_recard["plan"]["cards_planned"] == 2 == via_recard["recard"]["count"]
    assert card_calls(provider) == 2  # a plan makes no calls


def test_recard_plan_cost_is_the_per_card_estimate_plus_one_adjudication(kb, tmp_path):
    provider = carded(kb, tmp_path)
    store = Store(kb)
    rel, fm, _ = next(iter(store.papers()))
    res = recard(kb, ids=[fm["paper_id"]], plan=True, offline=True, provider=provider)
    text, _ = paper_text(kb, fm)
    expected = estimate_cost(kb, "card", build_input(kb, fm, text)[0]) + estimate_cost(kb, "adjudicate", "x" * 20_000, output_tokens=1500)
    factor = calibration(kb)
    if factor:
        expected *= factor
    assert res["plan"]["estimated_cost_usd"] == round(expected, 4)
    assert res["plan"]["cards_planned"] == 1 and res["plan"]["cards_new"] == 0 and res["plan"]["cards_stale"] == 1


def test_recard_respects_the_budget(kb, tmp_path):
    provider = carded(kb, tmp_path)
    res = recard(kb, everything=True, budget_usd=0.00001, provider=provider)
    assert res["card"]["budget_stopped"] is True and res["card"]["written"] == 0 and card_calls(provider) == 2


def test_recard_command_line(kb, run, tmp_path):
    carded(kb, tmp_path)
    res = run("recard")
    assert res["status"] == "failure" and "--older-than-model" in res["reason"]
    res = run("recard", "--all", "--plan", "--offline")
    assert res["status"] == "success" and res["recard"]["count"] == 2 and res["plan"]["cards_planned"] == 2
    assert run("recard", "--older-than-model", "--plan")["status"] == "nothing-to-do"


# Config: models, effort, pricing -----------------------------------------------------------

def fake_kb(**provider):
    return SimpleNamespace(config=Config({"provider": provider} if provider else {}))


def test_new_kbs_get_the_new_defaults():
    kb = fake_kb()
    assert [stage_model(kb, s) for s in ("card", "adjudicate", "synth_concept", "delta", "brief")] == [
        (NEW_DEFAULT, "high"), (NEW_DEFAULT, "low"), (NEW_DEFAULT, "medium"), (NEW_DEFAULT, "medium"), (NEW_DEFAULT, "medium")]
    assert kb.config.get("provider.model_ask") == "claude-opus-5-5" and kb.config.get("provider.effort_ask") == "high"


def test_the_init_template_carries_the_new_defaults_and_no_legacy_effort_key(kb):
    cfg = Config.load(kb.root / "acadus-kb.toml")
    assert cfg.get("provider.model_card") == NEW_DEFAULT and cfg.get("provider.model_ask") == "claude-opus-5-5"
    assert [cfg.get(f"provider.effort_{k}") for k in ("card", "light", "synth", "ask")] == ["high", "low", "medium", "high"]
    assert "\neffort = " not in TEMPLATE and cfg.get("provider.kind") == "claude-cli"


def test_a_config_with_only_the_old_effort_key_keeps_its_meaning():
    kb = fake_kb(effort="medium")
    assert stage_model(kb, "card")[1] == "medium" and stage_model(kb, "synth_concept")[1] == "medium"
    assert stage_model(kb, "adjudicate")[1] == "low"  # effort_light never fell back to effort
    kb = fake_kb(effort="xhigh", effort_light="medium")
    assert stage_model(kb, "card")[1] == "xhigh" and stage_model(kb, "brief")[1] == "xhigh"
    assert stage_model(kb, "claim_links")[1] == "medium"
    # A per-stage key wins over the old one.
    kb = fake_kb(effort="low", effort_card="max")
    assert stage_model(kb, "card")[1] == "max" and stage_model(kb, "delta")[1] == "low"


def test_existing_kbs_keep_the_models_they_pin(kb):
    cfg = kb.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace(NEW_DEFAULT, OLD_DEFAULT))
    pinned = KB(kb.root)
    assert stage_model(pinned, "card")[0] == OLD_DEFAULT and stage_model(pinned, "synth_concept")[0] == OLD_DEFAULT


def test_pricing_table_has_the_current_models_and_keeps_the_old_entries():
    p = DEFAULTS["pricing"]
    assert p["claude-sonnet-5-5"] == {"input": 2.0, "output": 10.0}
    assert p["claude-opus-5-5"] == {"input": 4.0, "output": 20.0}
    assert p["claude-haiku-5-5"] == {"input": 0.10, "output": 0.50}
    assert {"claude-sonnet-5", "claude-opus-5", "claude-haiku-4-5-20251001"} <= set(p)
    kb = fake_kb()
    kb.config.data["pricing"]["my/model"] = {"input": 0.3, "output": 0.6}
    assert llm.listed_price(kb, "my/model") == {"input": 0.3, "output": 0.6} and llm.listed_price(kb, "other") is None


def test_estimates_cover_the_effort_level(kb):
    est = {}
    for effort in ("low", "medium", "high", "xhigh", "max"):
        kb.config.set("provider.effort_card", effort)
        est[effort] = estimate_cost(kb, "card", "x" * 40_000)
    assert est["low"] < est["medium"] < est["high"] < est["xhigh"] < est["max"]
    price = llm.price(kb, NEW_DEFAULT)
    allowance = llm.THINKING_ALLOWANCE["high"] * price["output"] / 1e6
    assert est["high"] - est["medium"] == pytest.approx((llm.THINKING_ALLOWANCE["high"] - llm.THINKING_ALLOWANCE["medium"])
                                                        * price["output"] / 1e6)
    assert allowance > 0
