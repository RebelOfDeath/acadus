"""`acadus-kb sync --plan`: what a sync would do and what the
model-backed parts would cost, without doing any of it.

The estimate multiplies token counts by the configured model's list price
and, when earlier run logs exist, is calibrated against the total_cost_usd
values they recorded. It ignores prompt caching; hits are savings."""
from __future__ import annotations

from .acquire import needs_acquire
from .card import build_input, card_status, older_model_cards, paper_text
from .intake import DedupeIndex
from .kb import Store
from .llm import calibration, estimate_cost, unpriced_models
from .net import Net

TYPICAL_PAPER_CHARS = 60_000


def make_plan(kb, offline: bool = False, stale_limit: int | None = None, extra_candidates=None,
              include_sources: bool = True, provider=None, only: set[str] | None = None,
              recard: set[str] | None = None) -> dict:
    """`only` restricts the paper loop to those ids, and `recard` marks their
    current cards for re-running, which is how `recard --plan` shares this
    estimate."""
    store = Store(kb)
    cands = list(extra_candidates or [])
    if include_sources:
        from .sources import folder
        cands += folder.discover(kb)
        if kb.config.get("sources.zotero.enabled") and not offline:
            from .sources import zotero
            try:
                zc, _ = zotero.discover(kb, store, Net(kb.config, offline=offline))
                cands += zc
            except Exception:
                pass
    index = DedupeIndex(store)
    new_intake = sum(1 for c in cands if index.match(c.ids(), c.title, c.authors, c.year)[0] is None)
    acquire = new_intake
    cards_new = new_intake
    cards_stale = 0
    cost = new_intake * estimate_cost(kb, "card", "x" * TYPICAL_PAPER_CHARS)
    stale_costs = []
    links = 0
    for rel, fm, _ in store.papers():
        if only is not None and fm["paper_id"] not in only:
            continue
        if needs_acquire(kb, fm):
            acquire += 1
            cards_new += 1
            cost += estimate_cost(kb, "card", "x" * TYPICAL_PAPER_CHARS)
            continue
        status = card_status(kb, fm, recard=fm["paper_id"] in (recard or ()))
        if status:
            text, _ = paper_text(kb, fm)
            est = estimate_cost(kb, "card", build_input(kb, fm, text)[0] if text else "x" * TYPICAL_PAPER_CHARS)
            if status == "new":
                cards_new += 1
                cost += est
            else:
                cards_stale += 1
                stale_costs.append(est)
        from .link import needs_citations
        if needs_citations(kb, fm):
            links += 1
    planned_stale = stale_costs if stale_limit is None else stale_costs[:stale_limit]
    cost += sum(planned_stale)
    if cards_new or planned_stale:
        cost += estimate_cost(kb, "adjudicate", "x" * 20_000, output_tokens=1500)
    from .synth import stale_syntheses
    stale = stale_syntheses(kb, store)
    for kind, _slug in stale:
        cost += estimate_cost(kb, "synth_concept" if kind == "concept" else "synth_challenge", "x" * 30_000, output_tokens=1500)
    factor = calibration(kb)
    if factor:
        cost *= factor
    older = older_model_cards(kb, store)
    older_models: dict[str, int] = {}
    for model in older.values():
        older_models[model] = older_models.get(model, 0) + 1
    return {"status": "success", "plan": {
        "intake": new_intake, "acquire": acquire, "cards_new": cards_new, "cards_stale": cards_stale,
        "cards_planned": cards_new + len(planned_stale), "links_to_fetch": 0 if offline else links,
        "synth_stale": len(stale), "estimated_cost_usd": round(cost, 4), "calibration": factor,
        "cards_older_model": {"count": len(older), "models": older_models},
        "unpriced_models": unpriced_models(kb),
        "pricing": {m: kb.config.get("pricing").get(m) for m in {kb.config.get("provider.model_card"),
                                                                  kb.config.get("provider.model_light"),
                                                                  kb.config.get("provider.model_synth")}},
    }}
